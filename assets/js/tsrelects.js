/**
 * TSRElects data helpers.
 * ------------------------
 * Works directly against the real TSR Elects results.json schema:
 * an array of elections, each with first_round / runoff_round, each
 * round holding one or more named races (group -> candidateKey ->
 * votes), plus optional race_calls keyed by race name.
 */

function TSR_normalizeKey(k) {
  return String(k).toLowerCase().replace(/\d+$/, '');
}

function TSR_candidate(registry, key) {
  return (registry.candidates && registry.candidates[key]) || { name: key, color: '#888888', party: null };
}
/** Candidate photo path (silhouette when none). `base` is the relative path back to the site root: '' on the homepage, '../' in subfolders. */
function TSR_candidatePhoto(registry, key, base = '') {
  const c = registry && registry.candidates && registry.candidates[key];
  return base + (c && c.photo ? 'assets/img/candidates/' + c.photo : 'assets/img/bust-silhouette.svg');
}
function TSR_candidateName(registry, key) { return TSR_candidate(registry, key).name; }
function TSR_candidateColor(registry, key) { return TSR_candidate(registry, key).color; }
function TSR_candidateParty(registry, key) { return TSR_candidate(registry, key).party; }
function TSR_party(registry, partyKey) {
  return (registry.parties && registry.parties[partyKey]) || null;
}

function TSR_electionType(e) {
  if (e.type) return e.type;
  if (e.party === 'Special' || e.party === 'Regular') return e.party;
  return 'Regular';
}

/**
 * One short line of context for an election. A hand-written `description` on the election wins; otherwise a plain
 * summary built only from the data ("Regular election · 23 Oct 2026 · 1 race · 22 votes"), so nothing is invented.
 * Returns { text, hand }.
 */
function TSR_describe(e) {
  if (!e) return { text: '', hand: false };
  const d = typeof e.description === 'string' ? e.description.trim() : '';
  if (d) return { text: d, hand: true };
  const parts = [TSR_electionType(e) + ' election'], t = Date.parse(e.date);
  if (isFinite(t)) parts.push(new Date(t).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' }));
  const rd = TSR_getRoundData(e, 'first_round'), races = rd ? Object.keys(TSR_getRaces(rd)) : [], votes = rd ? TSR_roundVoteSum(rd) : 0;
  if (races.length > 1) parts.push(races.length + ' races');
  if (votes) parts.push(votes.toLocaleString('en-US') + ' vote' + (votes === 1 ? '' : 's'));
  if (e.runoff_round && TSR_roundVoteSum(e.runoff_round) > 0) parts.push('went to a runoff');
  return { text: parts.join(' · '), hand: false };
}

/** Sum of every vote in a round object (used to tell if a runoff round has actually been held yet). */
function TSR_roundVoteSum(roundData) {
  if (!roundData) return 0;
  const races = roundData.races || {};
  let sum = 0;
  Object.values(races).forEach(raceData => {
    Object.values(raceData).forEach(groupVotes => {
      Object.values(groupVotes).forEach(v => { sum += v; });
    });
  });
  return sum;
}

/** Pick a sensible default round: the runoff if it's actually been held, otherwise the first round. */
function TSR_defaultRoundKey(election) {
  if (election.runoff_round && TSR_roundVoteSum(election.runoff_round) > 0) return 'runoff_round';
  return 'first_round';
}

function TSR_getRoundData(election, roundKey) {
  if (roundKey === 'runoff_round') return election.runoff_round;
  return election.first_round || election; // legacy fallback: races live at election root
}

function TSR_getRaces(roundData) {
  return (roundData && (roundData.races || roundData)) || {};
}

/**
 * The day before voting opens (`preview_hours`, default 24; 0 turns it off) the Wall can already stand in for Elects:
 * an empty map, a countdown and the pre-election forecast. Needs `opens` and `closes`, like TSR_isOpen.
 */
function TSR_isPreview(e, now) {
  if (!e) return false; const t = now == null ? Date.now() : now, o = Date.parse(e.opens);
  if (!isFinite(o) || !isFinite(Date.parse(e.closes))) return false;
  const h = e.preview_hours == null ? 24 : Number(e.preview_hours);
  return isFinite(h) && h > 0 && t < o && t >= o - h * 36e5;
}

/** True once every race in the first round has a call (a winner, or advancing to a runoff). */
function TSR_allCalled(e) {
  const rd = e && TSR_getRoundData(e, 'first_round'), races = rd ? Object.keys(TSR_getRaces(rd)) : [];
  return races.length > 0 && races.every(r => !!TSR_getRaceCall(rd, r));
}

/**
 * An election may carry `opens` and `closes` (ISO 8601 with offset). From `opens` it is live, with no config flip needed.
 * Polls closing is when the counting gets interesting, so it stays live after `closes` until every race is called,
 * capped at `grace_hours` after closing (default 2) so a race that is never called cannot hold it forever.
 * After the last call it lingers `linger_minutes` (default 15, 0 to disable) when the calls carry a `calledAt` stamp.
 * Both `opens` and `closes` are required: a lone one is ignored so a half-filled record never sticks an election in live mode.
 */
/** When the most recent first-round call went up (ms), from the admin-stamped `calledAt`; 0 when none is stamped. */
function TSR_lastCallAt(e) {
  const rd = e && TSR_getRoundData(e, 'first_round'); if (!rd) return 0;
  return Object.keys(TSR_getRaces(rd)).reduce((m, r) => { const c = TSR_getRaceCall(rd, r), t = c && c.calledAt ? Date.parse(c.calledAt) : 0; return isFinite(t) && t > m ? t : m; }, 0);
}

function TSR_isOpen(e, now) {
  if (!e) return false; const t = now == null ? Date.now() : now, o = Date.parse(e.opens), c = Date.parse(e.closes);
  if (!isFinite(o) || !isFinite(c) || t < o) return false;
  if (t < c) return true;
  const g = e.grace_hours == null ? 2 : Number(e.grace_hours);
  if (isFinite(g) && t < c + g * 36e5 && !TSR_allCalled(e)) return true;
  // once the last race is called it lingers for `linger_minutes` (default 15) so viewers see the result land
  // instead of the page dropping out of live mode the instant it does; needs a stamped `calledAt`
  const l = e.linger_minutes == null ? 15 : Number(e.linger_minutes), last = TSR_lastCallAt(e);
  return isFinite(l) && l > 0 && last > 0 && TSR_allCalled(e) && t < last + l * 6e4;
}

function TSR_getRaceCall(roundData, raceName) {
  if (!roundData) return null;
  const calls = roundData.race_calls || roundData.calls || null;
  return (calls && calls[raceName]) || null;
}

/**
 * Race calls used to support exactly one "winner" id. A runoff call can
 * legitimately advance more than one candidate (e.g. a multi-seat runoff,
 * or a close race where two candidates are both called through), so this
 * normalizes a call's advancing candidate(s) into an array regardless of
 * whether the data uses the newer `winners: [...]` array or the older
 * single `winner: "id"` string -- callers should always use this instead
 * of reading `call.winner` directly.
 */
function TSR_callWinners(call) {
  if (!call) return [];
  if (Array.isArray(call.winners)) return call.winners.filter(Boolean);
  if (call.winner) return [call.winner];
  return [];
}

/** Totals per candidate across every group for one race. */
function TSR_raceTotals(raceData) {
  const totals = {};
  Object.values(raceData || {}).forEach(groupVotes => {
    Object.entries(groupVotes).forEach(([k, v]) => { totals[k] = (totals[k] || 0) + v; });
  });
  return totals;
}

function TSR_darkenHex(hex, t) {
  let r = parseInt(hex.slice(1, 3), 16), g = parseInt(hex.slice(3, 5), 16), b = parseInt(hex.slice(5, 7), 16);
  return `rgb(${Math.round(r * (1 - t))},${Math.round(g * (1 - t))},${Math.round(b * (1 - t))})`;
}
function TSR_lightenHex(hex, t) {
  let r = parseInt(hex.slice(1, 3), 16), g = parseInt(hex.slice(3, 5), 16), b = parseInt(hex.slice(5, 7), 16);
  return `rgb(${Math.round(r + (255 - r) * t)},${Math.round(g + (255 - g) * t)},${Math.round(b + (255 - b) * t)})`;
}

/** Map fill color for a group: blends toward white for close margins, darkens for blowouts. */
function TSR_marginColor(registry, groupVotes) {
  if (!groupVotes) return '#e5e4dc';
  const total = Object.values(groupVotes).reduce((a, b) => a + b, 0);
  if (!total) return '#e5e4dc';
  const sorted = Object.entries(groupVotes).sort((a, b) => b[1] - a[1]);
  const margin = (sorted[0][1] - (sorted[1] ? sorted[1][1] : 0)) / total;
  const base = TSR_candidateColor(registry, sorted[0][0]);
  const MID = 0.35;
  return margin < MID
    ? TSR_lightenHex(base, (1 - margin / MID) * 0.45)
    : TSR_darkenHex(base, ((margin - MID) / (1 - MID)) * 0.30);
}

/** Reporting % and a rough "estimated total votes" from precincts reporting / total. */
function TSR_estimateVotes(roundData, election, votesInSoFar) {
  const reporting = roundData?.precincts_reporting ?? election.precincts_reporting ?? null;
  const total = roundData?.precincts_total ?? election.precincts_total ?? null;
  const reportingPct = (reporting != null && total) ? (reporting / total) * 100 : reporting;
  const estTotal = (reportingPct && reportingPct > 0) ? Math.round(votesInSoFar / (reportingPct / 100)) : votesInSoFar;
  return { reportingPct, estTotal };
}

/* ---------- Shift maps: change in vote share (percentage points) between two elections ---------- */
// Candidates whose ids differ only by a trailing number (nzb / nzb1) are the same candidate.
const TSR_canonId = id => String(id).toLowerCase().replace(/\d+$/, '');
const TSR_fmtShift = d => d == null ? '—' : (d >= 0 ? '+' : '-') + Math.abs(d).toFixed(2);

/** mode: 'candidate' | 'party'. newRace/oldRace: { groupId: { candidateId: votes } }.
 *  Returns { buckets, rep, groups: {gid: {nn, on, d: {bucket: {n, o, d}}}}, state: {nn, on, d} } where n/o are share % and d = n - o. */
function TSR_shift(registry, mode, newRace, oldRace, partyOf) {
  const key = (id, po) => mode === 'party' ? ((po && po(id)) || (registry.candidates[id] || {}).party || 'ua') : TSR_canonId(id);
  const agg = (race, po) => {
    const g = {}, st = {}, rep = {}; let sn = 0;
    Object.entries(race || {}).forEach(([gid, votes]) => {
      const gg = g[gid] = { n: 0, v: {} };
      Object.entries(votes).forEach(([id, v]) => { const k = key(id, po); gg.v[k] = (gg.v[k] || 0) + v; gg.n += v; st[k] = (st[k] || 0) + v; sn += v; rep[k] = rep[k] || id; });
    });
    return { g, st, sn, rep };
  };
  const N = agg(newRace, partyOf), O = agg(oldRace), rep = Object.assign({}, O.rep, N.rep);
  const buckets = [...new Set([...Object.keys(N.st), ...Object.keys(O.st)])].sort((a, b) => (N.st[b] || 0) - (N.st[a] || 0));
  const cell = (nv, nn, ov, on) => { const n = nn ? nv / nn * 100 : null, o = on ? ov / on * 100 : null; return { n, o, d: n != null && o != null ? n - o : null }; };
  const groups = {};
  new Set([...Object.keys(N.g), ...Object.keys(O.g)]).forEach(gid => {
    const a = N.g[gid] || { n: 0, v: {} }, b = O.g[gid] || { n: 0, v: {} }, d = {};
    buckets.forEach(k => { d[k] = cell(a.v[k] || 0, a.n, b.v[k] || 0, b.n); });
    groups[gid] = { nn: a.n, on: b.n, d };
  });
  const sd = {}; buckets.forEach(k => { sd[k] = cell(N.st[k] || 0, N.sn, O.st[k] || 0, O.sn); });
  return { buckets, rep, groups, state: { nn: N.sn, on: O.sn, d: sd } };
}
