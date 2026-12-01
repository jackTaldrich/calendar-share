// Shared URL codec for calendar-share.
//
// Version 2 (current, one or more weeks):
//   [0] 2
//   [1] flags: bit1 = show weekend
//   [2] window start, in half-hours after midnight (8 AM = 16)
//   [3] slot count per day (8 AM-5 PM in 30-min slots = 18)
//   [4] number of weeks
//   then per week: weeks since 2020-01-05 (a Sunday) as 2 bytes big-endian (0xFFFF = undated),
//                  followed by the busy bits: 7 days x slotCount, Sunday first, MSB first
//
// Version 1 (older single-week links, still decoded):
//   [0] 1, [1] flags (bit0 dated, bit1 weekend), [2] start, [3] slots, [4..5] week if dated, then bits.
(function (root) {
  const SLOT_MIN = 30;
  const SOURCE_TZ = 'America/Denver';
  const EPOCH_SUNDAY = Date.UTC(2020, 0, 5);
  const WEEK_MS = 7 * 86400000;
  const UNDATED = 0xffff;

  function b64urlEncode(bytes) {
    let s = '';
    for (const b of bytes) s += String.fromCharCode(b);
    return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
  }
  function b64urlDecode(str) {
    const s = str.replace(/-/g, '+').replace(/_/g, '/');
    const bin = atob(s + '==='.slice((s.length + 3) % 4));
    return Uint8Array.from(bin, (c) => c.charCodeAt(0));
  }
  const weekIndex = (w) => Math.round((Date.UTC(w.y, w.m - 1, w.d) - EPOCH_SUNDAY) / WEEK_MS);
  const weekFromIndex = (i) => {
    const dt = new Date(EPOCH_SUNDAY + i * WEEK_MS);
    return { y: dt.getUTCFullYear(), m: dt.getUTCMonth() + 1, d: dt.getUTCDate() };
  };
  function packBits(busy, slots) {
    const bits = new Uint8Array(Math.ceil((7 * slots) / 8));
    let i = 0;
    for (let d = 0; d < 7; d++) for (let s = 0; s < slots; s++, i++) if (busy[d][s]) bits[i >> 3] |= 128 >> (i & 7);
    return bits;
  }
  function unpackBits(b, p, slots) {
    const busy = [];
    let i = 0;
    for (let d = 0; d < 7; d++) {
      busy.push([]);
      for (let s = 0; s < slots; s++, i++) busy[d].push(!!(b[p + (i >> 3)] & (128 >> (i & 7))));
    }
    return busy;
  }

  // data: { startMin, slots, weekend, weeks: [{ week: {y, m, d} | null, busy: bool[7][slots] }] }
  // (Also accepts the old single-week shape { busy, week }.)
  function encode(data) {
    const weeks = data.weeks || [{ week: data.week || null, busy: data.busy }];
    const bytes = [2, data.weekend ? 2 : 0, Math.round(data.startMin / SLOT_MIN), data.slots, weeks.length];
    for (const w of weeks) {
      const idx = w.week ? weekIndex(w.week) : UNDATED;
      bytes.push((idx >> 8) & 255, idx & 255, ...packBits(w.busy, data.slots));
    }
    return b64urlEncode(Uint8Array.from(bytes));
  }

  // Returns { startMin, slots, slotMin, weekend, sourceTz, weeks: [{ week, busy }] }, weeks sorted by date.
  function decode(code) {
    code = String(code || '').trim();
    // Reject anything that isn't a plausible link before decoding (crafted or mangled links).
    if (!code || code.length > 4096 || !/^[A-Za-z0-9_-]+$/.test(code)) throw new Error('Unrecognized calendar code');
    const b = b64urlDecode(code);
    if (b.length < 5) throw new Error('Unrecognized calendar code');
    const startMin = b[2] * SLOT_MIN, slots = b[3];
    if (slots < 1 || slots > 48 || startMin + slots * SLOT_MIN > 1440) throw new Error('Calendar code has an invalid time window');
    const validWeek = (idx) => idx < 100 * 53; // within ~100 years of 2020
    const nBits = Math.ceil((7 * slots) / 8);
    const weeks = [];
    let weekend;
    if (b[0] === 1) {
      weekend = !!(b[1] & 2);
      let p = 4, week = null;
      if (b[1] & 1) {
        const idx = (b[4] << 8) | b[5];
        if (!validWeek(idx)) throw new Error('Calendar code has an invalid date');
        week = weekFromIndex(idx); p = 6;
      }
      if (b.length < p + nBits) throw new Error('Calendar code is truncated');
      weeks.push({ week, busy: unpackBits(b, p, slots) });
    } else if (b[0] === 2) {
      weekend = !!(b[1] & 2);
      const n = b[4];
      if (n > 60) throw new Error('Calendar code has too many weeks');
      let p = 5;
      for (let k = 0; k < n; k++) {
        if (b.length < p + 2 + nBits) throw new Error('Calendar code is truncated');
        const idx = (b[p] << 8) | b[p + 1];
        if (idx !== UNDATED && !validWeek(idx)) throw new Error('Calendar code has an invalid date');
        weeks.push({ week: idx === UNDATED ? null : weekFromIndex(idx), busy: unpackBits(b, p + 2, slots) });
        p += 2 + nBits;
      }
      if (!weeks.length) throw new Error('Calendar code has no weeks');
    } else throw new Error('Unrecognized calendar code');
    weeks.sort((a, c) => (a.week && c.week ? weekIndex(a.week) - weekIndex(c.week) : 0));
    return { startMin, slots, slotMin: SLOT_MIN, weekend, sourceTz: SOURCE_TZ, weeks };
  }

  const api = { encode, decode, SLOT_MIN, SOURCE_TZ };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.CalCodec = api;
})(typeof self !== 'undefined' ? self : this);
