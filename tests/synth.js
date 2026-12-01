// Draws a synthetic Apple Calendar week view (modeled on the calibration screenshot)
// so the parser can be tested at different scroll positions without real screenshots.
const zlib = require('zlib');

const C = {
  red: { fill: [251, 222, 226], bar: [255, 59, 48], text: [196, 32, 52] },
  green: { fill: [234, 246, 224], bar: [101, 196, 62], text: [62, 140, 40] },
  blue: { fill: [219, 234, 252], bar: [10, 122, 255], text: [20, 80, 170] },
  teal: { fill: [212, 234, 238], bar: [48, 150, 200], text: [20, 90, 130] },
  yellow: { fill: [254, 247, 212], bar: [255, 204, 0], text: [150, 120, 0] },
};

// [day, startMin, endMin, color, x0frac, x1frac]
const EVENTS = [
  [0, 795, 1005, 'blue', 0, 1],
  [1, 510, 540, 'blue', 0, 0.45],
  [1, 540, 590, 'red', 0, 1], [1, 600, 650, 'red', 0, 1], [1, 660, 710, 'red', 0, 1], [1, 720, 770, 'red', 0, 1],
  [1, 780, 960, 'green', 0, 1], [1, 990, 1065, 'red', 0, 1], [1, 1140, 1230, 'blue', 0, 1],
  [2, 510, 540, 'blue', 0, 1], [2, 540, 660, 'green', 0, 1], [2, 600, 630, 'teal', 0.07, 1],
  [2, 660, 765, 'red', 0, 0.48], [2, 915, 960, 'yellow', 0, 0.48], [2, 1020, 1190, 'red', 0, 1],
  [3, 510, 540, 'blue', 0, 0.45], [3, 540, 590, 'red', 0, 1], [3, 600, 650, 'red', 0, 1], [3, 660, 710, 'red', 0, 1],
  [3, 780, 960, 'green', 0, 0.48], [3, 780, 810, 'blue', 0.5, 1], [3, 810, 840, 'green', 0.07, 1],
  [3, 960, 1140, 'blue', 0, 0.48], [3, 990, 1065, 'red', 0.5, 1],
  [4, 510, 540, 'blue', 0, 1], [4, 540, 1020, 'green', 0, 1], [4, 960, 1020, 'teal', 0.07, 1], [4, 1020, 1140, 'yellow', 0, 1],
  [5, 510, 540, 'blue', 0, 1], [5, 540, 590, 'red', 0, 1], [5, 600, 650, 'red', 0, 1], [5, 660, 710, 'red', 0, 1],
  [5, 780, 1020, 'green', 0, 0.48], [5, 770, 810, 'green', 0.5, 1],
];
// Reminders: gray chips with an orange ring. [day, startMin, x0frac, x1frac]
const REMINDERS = [[0, 600, 0, 1], [2, 690, 0.5, 1], [2, 870, 0, 1], [2, 945, 0.07, 1], [2, 1005, 0, 1], [1, 945, 0.07, 1]];

function draw({ top8 = 127, S = 81, W = 1718, H = 1128, lineW = 1, colX0 = 18, colW = 242, nowLine = true } = {}) {
  const px = new Uint8ClampedArray(W * H * 4).fill(255);
  const rect = (x0, y0, x1, y1, c, clipTop = 0) => {
    x0 = Math.max(0, Math.round(x0)); x1 = Math.min(W, Math.round(x1));
    y0 = Math.max(clipTop, Math.round(y0)); y1 = Math.min(H, Math.round(y1));
    for (let y = y0; y < y1; y++) for (let x = x0; x < x1; x++) { const i = (y * W + x) * 4; px[i] = c[0]; px[i + 1] = c[1]; px[i + 2] = c[2]; }
  };
  const gridTop = 130;
  const yOf = (min) => top8 + ((min - 480) / 60) * S;
  // hour lines
  for (let h = -10; h < 30; h++) { const y = top8 + h * S; if (y >= gridTop) rect(0, y, W, y + lineW, [226, 226, 226], gridTop); }
  // column separators
  for (let k = 0; k <= 7; k++) rect(colX0 + k * colW, 0, colX0 + k * colW + 1, H, [224, 224, 224]);
  const colX = (d, f) => colX0 + d * colW + 3 + f * (colW - 6);
  const textBlob = (x, y, w, c, clip) => { for (let k = 0; k < w; k += 14) rect(x + k, y, x + k + 9, y + 14, c, clip); };
  for (const [d, s, e, col, f0, f1] of EVENTS) {
    const c = C[col], x0 = colX(d, f0), x1 = colX(d, f1), y0 = yOf(s) + 1, y1 = yOf(e) - 1;
    rect(x0, y0, x1, y1, c.fill, gridTop);
    rect(x0, y0, x0 + 4, y1, c.bar, gridTop);
    textBlob(x0 + 12, y0 + 10, Math.min(120, x1 - x0 - 30), c.text, gridTop);
    if (y1 - y0 > 50) textBlob(x0 + 12, y0 + 42, 80, c.text, gridTop);
  }
  for (const [d, s, f0, f1] of REMINDERS) {
    const x0 = colX(d, f0), x1 = colX(d, f1), y0 = yOf(s) + 2, y1 = y0 + 34;
    rect(x0, y0, x1, y1, [247, 247, 247], gridTop);
    const cx = x0 + 18, cy = y0 + 17;
    for (let y = y0; y < y1; y++) for (let x = x0; x < x0 + 36; x++) {
      const r = Math.hypot(x - cx, y - cy);
      if (r >= 9 && r <= 12) rect(x, y, x + 1, y + 1, [244, 125, 40], gridTop);
    }
    textBlob(x0 + 40, y0 + 10, Math.min(110, x1 - x0 - 50), [150, 150, 150], gridTop);
  }
  if (nowLine) { const y = yOf(700); rect(colX0 + colW, y, colX0 + 2 * colW, y + 2, [255, 59, 48], gridTop); rect(colX0 + colW, y - 5, colX0 + colW + 10, y + 6, [255, 59, 48], gridTop); }
  // header (day names as blobs), all-day row, separator bar + shadow
  rect(0, 0, W, gridTop, [255, 255, 255]);
  for (let k = 0; k < 7; k++) { rect(colX0 + k * colW, 0, colX0 + k * colW + 1, 80, [224, 224, 224]); textBlob(colX0 + k * colW + 80, 36, 90, [60, 60, 60]); }
  rect(colX0 + 1, 86, colX0 + colW - 3, 118, [245, 245, 245]);
  rect(0, 122, W, 126, [214, 214, 214]);
  rect(0, 126, W, 128, [232, 232, 234]);
  rect(0, 128, W, 130, [244, 244, 246]);
  return { width: W, height: H, data: px };
}

function truth(startMin = 480, endMin = 1020, slotMin = 30) {
  const n = (endMin - startMin) / slotMin;
  const busy = Array.from({ length: 7 }, () => new Array(n).fill(false));
  for (const [d, s, e, col] of EVENTS) {
    if (col === 'green') continue;
    for (let i = 0; i < n; i++) { const ss = startMin + i * slotMin; if (s < ss + slotMin && e > ss) busy[d][i] = true; }
  }
  return busy;
}

function png({ width, height, data }) {
  const raw = Buffer.alloc((width * 4 + 1) * height);
  for (let y = 0; y < height; y++) { raw[y * (width * 4 + 1)] = 0; Buffer.from(data.buffer, y * width * 4, width * 4).copy(raw, y * (width * 4 + 1) + 1); }
  const crcTable = Array.from({ length: 256 }, (_, n) => { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; return c >>> 0; });
  const crc = (b) => { let c = 0xffffffff; for (const x of b) c = crcTable[(c ^ x) & 255] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; };
  const chunk = (type, d) => { const len = Buffer.alloc(4); len.writeUInt32BE(d.length); const td = Buffer.concat([Buffer.from(type), d]); const c = Buffer.alloc(4); c.writeUInt32BE(crc(td)); return Buffer.concat([len, td, c]); };
  const ihdr = Buffer.alloc(13); ihdr.writeUInt32BE(width, 0); ihdr.writeUInt32BE(height, 4); ihdr[8] = 8; ihdr[9] = 6;
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', ihdr), chunk('IDAT', zlib.deflateSync(raw)), chunk('IEND', Buffer.alloc(0))]);
}

// Saved-class list matching the synthetic week (generic names): its red events, plus the 8:30 blue
// weekday event as a "fill" entry. Used by the synthetic tests in place of the private real list.
const FIXTURE = EVENTS.filter(([d, s, e, col]) => col === 'red' || (col === 'blue' && s === 510 && d >= 1 && d <= 5))
  .map(([day, start, end, col], i) => Object.assign({ day, cls: col === 'red' ? 2 : 5, start, dur: end - start, name: `Class ${i + 1}` }, col === 'blue' ? { fill: true } : {}));

module.exports = { draw, truth, png, FIXTURE };
