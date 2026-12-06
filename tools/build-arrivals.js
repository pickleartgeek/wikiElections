#!/usr/bin/env node
/* Builds data/arrivals.json: how long after the first ballot every real ballot arrived (hours), pooled over the replay timelines
   in data/timelines/. The simulator draws its ballot arrival times from this. Run after adding or changing timelines:
     node tools/build-arrivals.js
   Only ballot-level timelines count (git-history snapshots are batched). A timeline whose ballot times are identical to an
   earlier one is a duplicate and is skipped. */
const fs = require('fs'), path = require('path');
const dir = path.join(__dirname, '..', 'data', 'timelines'), seen = new Map(), hours = [], used = [], skipped = [];
for (const f of fs.readdirSync(dir).filter(f => /^class.*\.json$/.test(f)).sort()) {
  const d = JSON.parse(fs.readFileSync(path.join(dir, f), 'utf8'));
  if (!Array.isArray(d.ballots) || d.ballots.length < 5) { skipped.push(`${d.id}: not ballot-level`); continue; }
  const ts = d.ballots.map(b => Date.parse(b.t)).filter(Number.isFinite).sort((a, b) => a - b), key = ts.join(',');
  if (seen.has(key)) { skipped.push(`${d.id}: same ballot times as ${seen.get(key)}`); continue; }
  seen.set(key, d.id); used.push({ id: d.id, ballots: ts.length, spanHours: +((ts[ts.length - 1] - ts[0]) / 36e5).toFixed(1) });
  ts.forEach(t => hours.push(+((t - ts[0]) / 36e5).toFixed(2)));
}
hours.sort((a, b) => a - b);
const q = p => hours[Math.min(hours.length - 1, Math.floor(p * hours.length))];
const out = { note: 'Hours after the first ballot, pooled over real replay timelines. Built by tools/build-arrivals.js.', n: hours.length, max: hours[hours.length - 1], quantiles: { p25: q(.25), p50: q(.5), p75: q(.75), p90: q(.9) }, elections: used, skipped, hours };
fs.writeFileSync(path.join(__dirname, '..', 'data', 'arrivals.json'), JSON.stringify(out));
console.log(`arrivals: ${hours.length} ballots from ${used.length} elections; median ${out.quantiles.p50}h, p90 ${out.quantiles.p90}h, max ${out.max}h`); skipped.forEach(s => console.log('  skipped', s));
