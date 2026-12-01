// node tests/run.js  — parses synthetic screenshots at several scroll positions and compares to ground truth.
const fs = require('fs');
const path = require('path');
const P = require('../js/parse.js');
const codec = require('../js/codec.js');
const { draw, truth, png, FIXTURE } = require('./synth.js');
const parse = (img, o) => P.parse(img, Object.assign({ fingerprint: FIXTURE }, o));

const cases = [
  { name: 'calibration scroll', top8: 127 },
  { name: 'scrolled down 1h (8AM hidden)', top8: 127 - 81 },
  { name: 'scrolled down 1.6h', top8: 127 - 130 },
  { name: 'scrolled up 2h', top8: 127 + 162 },
  { name: 'odd offset, 2px lines', top8: 127 - 37, lineW: 2 },
  { name: 'retina-ish scale', top8: 127 * 1.3, S: 81 * 1.3, W: 2234, H: 1466, colX0: 23, colW: 315 },
];

const out = path.join(__dirname, 'out');
fs.mkdirSync(out, { recursive: true });
const fmt = (m) => `${Math.floor(m / 60)}:${String(Math.round(m % 60)).padStart(2, '0')}`;
let fails = 0;
for (const c of cases) {
  const img = draw(c);
  fs.writeFileSync(path.join(out, c.name.replace(/\W+/g, '_') + '.png'), png(img));
  const r = parse(img);
  if (!r.ok) { console.log(`FAIL ${c.name}: ${r.error}`); fails++; continue; }
  const exp = truth();
  const diffs = [];
  for (let d = 0; d < 7; d++) for (let s = 0; s < r.slots; s++)
    if (exp[d][s] !== r.busy[d][s]) diffs.push(`${'SMTWRFA'[d]}@${fmt(480 + s * 30)} exp ${exp[d][s] ? 'busy' : 'free'}`);
  // Hidden-at-top area is expected to differ; count only visible slots.
  const visTop = r.timeAt(r.gridTop);
  const real = diffs.filter((x) => { const m = x.match(/@(\d+):(\d+)/); return +m[1] * 60 + +m[2] + 30 > visTop + 1; });
  const ok = real.length === 0;
  if (!ok) fails++;
  const code = codec.encode({ startMin: r.startMin, slots: r.slots, busy: r.busy, week: { y: 2026, m: 11, d: 29 } });
  const back = codec.decode(code);
  const rt = JSON.stringify(back.weeks[0].busy) === JSON.stringify(r.busy) && back.weeks[0].week.d === 29;
  console.log(`${ok && rt ? 'PASS' : 'FAIL'} ${c.name}: S=${r.hourSpacing.toFixed(2)} h0=${r.h0} score=${r.score} cols=${r.columns.length} gridTop=${r.gridTop} code=${code} (${code.length} chars)${rt ? '' : ' CODEC MISMATCH'}`);
  if (r.warnings.length) console.log('   warnings:', r.warnings.join(' | '));
  if (real.length) console.log('   diffs:', real.join(', '));
}

// ---- Real screenshots: private (reference/ is gitignored), so they only run where they exist.
const realPath = path.join(__dirname, '..', 'reference', 'real.test.js');
if (fs.existsSync(realPath)) {
  const fpPath = path.join(__dirname, '..', 'reference', 'fingerprint.json');
  const real = JSON.parse(fs.readFileSync(fpPath, 'utf8'));
  fails += require(realPath)({ parse: (img, o) => P.parse(img, Object.assign({ fingerprint: real }, o)), codec, FINGERPRINT: real, P });
} else console.log('(skipping real-screenshot tests: reference/ not present)');
process.exit(fails ? 1 : 0);
