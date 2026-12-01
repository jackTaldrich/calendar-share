// Screenshot parser for an Apple Calendar week view. Pure pixel math, no AI and no DOM,
// so it runs in the browser and in Node tests.
//
// Steps:
//  1. Find the sticky all-day separator bar. Everything above it is the header and all-day row.
//  2. Find the vertical day separators (7 evenly spaced columns, Sunday leftmost).
//  3. Find the horizontal hour lines (evenly spaced, one per hour).
//  4. Measure colored event blocks per column. Gray/white (reminders, empty) are ignored.
//  5. Decide which hour each line is by matching red blocks against the recurring classes
//     recorded from the calibration screenshot (e.g. a class at 9:00 on M/W/F).
//  6. Turn non-green blocks into 30-minute busy slots between 8 AM and 5 PM.
(function (root) {
  const NONE = 0, GREEN = 1, RED = 2, ORANGE = 3, YELLOW = 4, BLUE = 5, PURPLE = 6;
  const CLASS_NAMES = ['none', 'green', 'red', 'orange', 'yellow', 'blue', 'purple'];

  // Saved recurring classes ("fingerprint"), used to work out which hour line is which and to fill in
  // scrolled-off times. Entries: { day (0 = Sun), cls (RED, BLUE...), start (minutes, MT), dur, name, fill? }.
  // The real list is private: it is passed in via opts.fingerprint (decrypted on the upload page from
  // js/fingerprint.enc.js; the plain copy lives in the gitignored reference/fingerprint.json).
  const FINGERPRINT = [];

  const DEFAULTS = { startMin: 8 * 60, endMin: 17 * 60, slotMin: 30 };

  function classify(r, g, b) {
    const max = Math.max(r, g, b), min = Math.min(r, g, b);
    if (max < 90) return NONE; // dark text / black
    const d = max - min;
    if (d / max < 0.06) return NONE; // white, grays, reminder chips
    let h;
    if (max === r) h = ((g - b) / d) % 6;
    else if (max === g) h = (b - r) / d + 2;
    else h = (r - g) / d + 4;
    h *= 60;
    if (h < 0) h += 360;
    if (h >= 335 || h < 18) return RED;
    if (h < 42) return ORANGE;
    if (h < 68) return YELLOW;
    if (h < 170) return GREEN;
    if (h < 255) return BLUE;
    return PURPLE;
  }

  // Find evenly spaced lines in a 1-D profile. Returns { d, a, peaks } where line k is at a + k*d.
  function fitComb(profile, lo, hi, dMin, dMax, minTeeth) {
    const q = new Float32Array(profile.length);
    for (let i = 1; i < profile.length - 1; i++) q[i] = Math.max(profile[i - 1], profile[i], profile[i + 1]);
    let maxQ = 0;
    for (let i = lo; i < hi; i++) maxQ = Math.max(maxQ, q[i]);
    if (maxQ <= 0) return null;
    const peaks = [];
    for (let i = Math.max(lo, 1); i < Math.min(hi, profile.length - 1); i++) {
      const v = profile[i];
      if (v >= 0.3 * maxQ && v >= profile[i - 1] && v > profile[i + 1]) {
        if (peaks.length && i - peaks[peaks.length - 1] <= 3) {
          if (v > profile[peaks[peaks.length - 1]]) peaks[peaks.length - 1] = i;
        } else peaks.push(i);
      }
    }
    if (peaks.length < 2) return null;
    let best = null;
    for (let d = dMin; d <= dMax; d += 0.25) {
      const tol = Math.max(2, d * 0.03);
      for (const p0 of peaks) {
        const a = lo + ((((p0 - lo) % d) + d) % d);
        const teeth = Math.floor((hi - 1 - a) / d) + 1;
        if (teeth < minTeeth) continue;
        let matched = 0;
        for (const p of peaks) {
          const k = Math.round((p - a) / d);
          if (Math.abs(p - (a + k * d)) <= tol) matched++;
        }
        const score = matched - 0.35 * Math.max(0, teeth - matched);
        if (!best || score > best.score + 1e-9) best = { d, a, score, matched, teeth };
      }
    }
    if (!best || best.matched < 2) return null;
    // Least-squares refine of spacing and offset on matched peaks.
    const tol = Math.max(2, best.d * 0.03);
    const pts = [];
    for (const p of peaks) {
      const k = Math.round((p - best.a) / best.d);
      if (Math.abs(p - (best.a + k * best.d)) <= tol) pts.push([k, p]);
    }
    if (pts.length >= 2) {
      const n = pts.length;
      let sk = 0, sp = 0, skk = 0, skp = 0;
      for (const [k, p] of pts) { sk += k; sp += p; skk += k * k; skp += k * p; }
      const den = n * skk - sk * sk;
      if (den > 0) {
        const d = (n * skp - sk * sp) / den;
        const a = (sp - d * sk) / n;
        if (d > 0) { best.d = d; best.a = a; }
      }
    }
    best.peaks = peaks;
    return best;
  }

  function runs(pred, y0, y1, minLen) {
    const out = [];
    let s = -1;
    for (let y = y0; y <= y1; y++) {
      const on = y < y1 && pred(y);
      if (on && s < 0) s = y;
      else if (!on && s >= 0) {
        if (y - s >= minLen) out.push([s, y]);
        s = -1;
      }
    }
    return out;
  }

  function parse(img, opts) {
    opts = Object.assign({}, DEFAULTS, opts || {});
    // tzShift: the screenshot was taken in another time zone, local = MT + tzShift minutes. Work in the
    // screenshot's local time (shift the window and the saved classes), then report slots and events in MT.
    const shift = Math.round((opts.tzShift || 0) / 5) * 5;
    const mtStart = opts.startMin;
    if (shift) { opts.startMin += shift; opts.endMin += shift; }
    const FP = (opts.fingerprint || FINGERPRINT).map((f) => (shift ? Object.assign({}, f, { start: f.start + shift }) : f));
    const { width: W, height: H, data } = img;
    const N = W * H;
    const lum = new Uint8Array(N);
    const cls = new Uint8Array(N);
    const gray = new Uint8Array(N);
    for (let i = 0, j = 0; i < N; i++, j += 4) {
      const r = data[j], g = data[j + 1], b = data[j + 2];
      const l = (r * 299 + g * 587 + b * 114) / 1000;
      lum[i] = l;
      cls[i] = classify(r, g, b);
      const mx = Math.max(r, g, b);
      gray[i] = mx > 0 && (mx - Math.min(r, g, b)) / mx < 0.08 && l >= 140 && l <= 243 ? 1 : 0;
    }
    const warnings = [];

    // 1. All-day separator: a band of uniform gray rows near the top.
    const bands = [];
    let bandStart = -1;
    const hist = new Uint32Array(256);
    for (let y = 0; y < Math.floor(H * 0.45); y++) {
      hist.fill(0);
      let n = 0;
      for (let x = 0; x < W; x += 2) { hist[lum[y * W + x]]++; n++; }
      let acc = 0, med = 0;
      for (; med < 256; med++) { acc += hist[med]; if (acc * 2 >= n) break; }
      let close = 0;
      for (let x = 0; x < W; x += 2) {
        const i = y * W + x;
        if (gray[i] && Math.abs(lum[i] - med) <= 12) close++;
      }
      const uniform = med >= 140 && med <= 238 && close / n >= 0.9;
      if (uniform && bandStart < 0) bandStart = y;
      if (!uniform && bandStart >= 0) { bands.push([bandStart, y]); bandStart = -1; }
    }
    let sep = null;
    const thick = bands.filter((b) => b[1] - b[0] >= 3);
    if (thick.length) sep = thick.reduce((a, b) => (b[1] - b[0] >= a[1] - a[0] ? b : a));
    else { const two = bands.filter((b) => b[1] - b[0] >= 2); if (two.length) sep = two[0]; }
    let gridTop = 0;
    if (sep) {
      gridTop = sep[1];
      // Skip the soft shadow under the bar.
      while (gridTop < H - 1) {
        let g = 0;
        for (let x = 0; x < W; x += 4) if (lum[gridTop * W + x] < 250 && gray[gridTop * W + x]) g++;
        if (g / (W / 4) < 0.8) break;
        gridTop++;
      }
      gridTop += 1;
    } else warnings.push('Could not find the all-day bar; treating the whole image as the time grid.');

    // 2. Vertical day separators.
    const pv = new Float32Array(W);
    for (let y = gridTop; y < H; y++) {
      const row = y * W;
      for (let x = 3; x < W - 3; x++) {
        const i = row + x;
        if (gray[i] && lum[i - 3] >= lum[i] + 5 && lum[i + 3] >= lum[i] + 5) pv[x]++;
      }
    }
    const colFit = fitComb(pv, 2, W - 2, W / 8.2, W / 6.4, 5);
    let columns = [];
    if (colFit) {
      const xs = [0];
      for (let x = colFit.a; x < W; x += colFit.d) if (x > 5 && x < W - 5) xs.push(Math.round(x));
      xs.push(W);
      for (let k = 0; k + 1 < xs.length; k++)
        if (xs[k + 1] - xs[k] >= 0.6 * colFit.d) columns.push({ x0: xs[k], x1: xs[k + 1] });
    }
    if (columns.length < 7) {
      if (columns.length) warnings.push(`Found ${columns.length} day columns; expected 7. Splitting evenly instead.`);
      else warnings.push('Could not find day separators; splitting the width evenly into 7 days.');
      columns = [];
      for (let k = 0; k < 7; k++) columns.push({ x0: Math.round((k * W) / 7), x1: Math.round(((k + 1) * W) / 7) });
    }
    columns = columns.slice(0, 7);

    // 3. Hour lines.
    const ph = new Float32Array(H);
    for (let y = Math.max(gridTop, 3); y < H - 3; y++) {
      const row = y * W;
      for (const c of columns)
        for (let x = c.x0 + 4; x < c.x1 - 4; x++) {
          const i = row + x;
          if (gray[i] && lum[i - 3 * W] >= lum[i] + 5 && lum[i + 3 * W] >= lum[i] + 5) ph[y]++;
        }
    }
    const rowFit = fitComb(ph, gridTop, H, 18, Math.max(19, Math.min(400, (H - gridTop) / 1.5)), 2);
    if (!rowFit) return { ok: false, error: 'Could not find the hour lines in this image.', warnings };
    const S = rowFit.d; // pixels per hour
    // Anchor line: the line at or just above the top of the grid (it may be hidden under the bar).
    const a = rowFit.a - Math.ceil((rowFit.a - gridTop) / S) * S;
    const lines = [];
    for (let y = a; y < H; y += S) lines.push(y);

    // 4. Per-column color counts per row.
    const counts = columns.map((c) => {
      const arr = new Uint16Array(H * 7);
      for (let y = gridTop; y < H; y++) {
        const row = y * W;
        for (let x = c.x0 + 4; x < c.x1 - 4; x++) arr[y * 7 + cls[row + x]]++;
      }
      return arr;
    });
    const busyRuns = [];
    const classRuns = [];
    columns.forEach((c, ci) => {
      const thr = Math.max(6, 0.18 * (c.x1 - c.x0 - 8));
      const arr = counts[ci];
      const busyCount = (y) => arr[y * 7 + RED] + arr[y * 7 + ORANGE] + arr[y * 7 + YELLOW] + arr[y * 7 + BLUE] + arr[y * 7 + PURPLE];
      busyRuns.push(runs((y) => busyCount(y) >= thr, gridTop, H, Math.max(3, Math.round(S / 15))));
      const byCls = {};
      for (const k of [RED, ORANGE, YELLOW, BLUE, PURPLE, GREEN])
        byCls[k] = runs((y) => arr[y * 7 + k] >= thr, gridTop, H, Math.max(4, Math.round(S / 6)));
      classRuns.push(byCls);
    });

    // 5. Which hour is the anchor line?
    const tAt = (h0, y) => h0 * 60 + ((y - a) / S) * 60;
    let bestH = null;
    const candidates = [];
    for (let h0 = -24; h0 <= 24; h0++) {
      const tTop = tAt(h0, gridTop), tBot = tAt(h0, H);
      if (tTop < -30 || tBot > 1470) continue;
      let score = 0;
      const matched = [];
      const used = new Set();
      classRuns.forEach((byCls, day) => {
        for (const k in byCls)
          for (const [s, e] of byCls[k]) {
            if (s <= gridTop + 2) continue; // top edge is hidden, not a real start
            const ts = tAt(h0, s);
            const fi = FP.findIndex((f, idx) => !used.has(idx) && f.day === day && f.cls === +k && Math.abs(f.start - ts) <= 8);
            if (fi < 0) continue;
            used.add(fi);
            const f = FP[fi];
            let pts = 2;
            if (f.dur && e < H - 2 && Math.abs(((e - s) / S) * 60 - f.dur) <= 10) pts += 1;
            score += pts;
            matched.push(f);
          }
      });
      const coverage = Math.max(0, Math.min(tBot, opts.endMin) - Math.max(tTop, opts.startMin));
      const cand = { h0, score, matched, coverage, tTop, tBot };
      candidates.push(cand);
      const better = !bestH || score > bestH.score ||
        (score === bestH.score && (coverage > bestH.coverage + 1 ||
          (Math.abs(coverage - bestH.coverage) <= 1 && Math.abs(tTop - 450 - shift) < Math.abs(bestH.tTop - 450 - shift))));
      if (better) bestH = cand;
    }
    if (!bestH) return { ok: false, error: 'Hour spacing does not fit a 24-hour day.', warnings };
    let chosen = bestH;
    if (opts.forceH0 != null) chosen = candidates.find((c) => c.h0 === opts.forceH0) || bestH;
    if (chosen.score === 0)
      warnings.push('No recognizable class was visible, so the times are a guess. Check the preview, or scroll so one of your saved classes is on screen.');
    const h0 = chosen.h0;
    const t = (y) => tAt(h0, y);

    // 6. Busy slots.
    const nSlots = Math.round((opts.endMin - opts.startMin) / opts.slotMin);
    const snap = (m) => Math.round(m / 5) * 5;
    const busy = busyRuns.map((rs) => {
      const slots = new Array(nSlots).fill(false);
      for (const [s, e] of rs) {
        // Event fills begin a few px below their true start (measured ~3 min on the reference).
        const ms = snap(t(s) - 2), me = snap(t(e));
        for (let i = 0; i < nSlots; i++) {
          const ss = opts.startMin + i * opts.slotMin, se = ss + opts.slotMin;
          if (ms < se && me > ss) slots[i] = true;
        }
      }
      return slots;
    });
    // Red events as seen in the screenshot (used to notice schedule changes).
    const redEvents = [];
    classRuns.forEach((byCls, day) => {
      for (const [s0, e0] of byCls[RED]) {
        // Near an edge = possibly cut off (the bottom often has a strip of reminder chips over it).
        const cTop = s0 <= gridTop + S / 4, cBot = e0 >= H - S / 4;
        redEvents.push({ day, start: snap(t(s0) - 2) - shift, end: snap(t(e0)) - shift, cTop, cBot });
      }
    });

    // Parts of 8-5 scrolled out of view: fall back to the cached red classes, which repeat every week.
    // Visible parts always come from the screenshot.
    const visTop = t(gridTop), visBot = t(H);
    let filled = 0;
    if (visTop > opts.startMin + 5 || visBot < opts.endMin - 5) {
      const hiddenParts = [[-Infinity, visTop], [visBot, Infinity]];
      for (const f of FP) {
        if ((f.cls !== RED && !f.fill) || !f.dur) continue;
        for (const [ha, hb] of hiddenParts) {
          const a = Math.max(f.start, ha), b = Math.min(f.start + f.dur, hb);
          if (b <= a) continue;
          for (let i = 0; i < nSlots; i++) {
            const ss = opts.startMin + i * opts.slotMin, se = ss + opts.slotMin;
            if (a < se && b > ss && !busy[f.day][i]) { busy[f.day][i] = true; filled++; }
          }
        }
      }
      const fmt = (m) => { m = Math.max(0, Math.round(m / 15) * 15); const h = Math.floor(m / 60) % 24, mm = m % 60; return `${((h + 11) % 12) + 1}:${String(mm).padStart(2, '0')} ${h < 12 ? 'AM' : 'PM'}`; };
      warnings.push(`Only ${fmt(visTop)}–${fmt(visBot)} is visible. Hidden times use your saved recurring events (${filled} slot${filled === 1 ? '' : 's'} filled in); anything else hidden is shown as available.`);
    }

    // Header band (day names) for optional date reading. The area above the all-day bar can also hold
    // the month title and Today buttons, so pick the text band that spans most of the day columns.
    let headerBand = null, todayCol = null;
    if (sep) {
      const isInk = (i) => lum[i] < 200 || cls[i] !== NONE;
      const perCol = []; // perCol[y][c] = ink pixels
      for (let y = 0; y < sep[0]; y++) {
        perCol.push(columns.map((c) => { let n = 0; for (let x = c.x0 + 4; x < c.x1 - 4; x++) if (isInk(y * W + x)) n++; return n; }));
      }
      // Rows touched by long vertical lines have constant ink; subtract each column's quietest row.
      const base = columns.map((_, c) => Math.min(...perCol.map((r) => r[c])));
      const rowInk = (y) => perCol[y].some((n, c) => n > base[c] + 1);
      const bands = [];
      let s = -1, last = -1;
      for (let y = 0; y <= sep[0]; y++) {
        if (y < sep[0] && rowInk(y)) { if (s < 0) s = y; last = y; }
        else if (s >= 0 && (y === sep[0] || y - last > 3)) { if (last - s >= 5) bands.push([s, last]); s = -1; }
      }
      for (const [b0, b1] of bands) {
        let colsWithInk = 0;
        for (let c = 0; c < columns.length; c++) {
          let n = 0;
          for (let y = b0; y <= b1; y++) n += Math.max(0, perCol[y][c] - base[c]);
          if (n >= 20) colsWithInk++;
        }
        if (colsWithInk >= 5) { headerBand = { y0: Math.max(0, b0 - 4), y1: Math.min(sep[0], b1 + 5) }; break; }
      }
      // Today's date sits in a solid red circle.
      if (headerBand) {
        const reds = columns.map((c) => {
          let n = 0;
          for (let y = headerBand.y0; y < headerBand.y1; y++)
            for (let x = c.x0; x < c.x1; x++) { const j = (y * W + x) * 4; if (data[j] > 200 && data[j + 1] < 110 && data[j + 2] < 110) n++; }
          return n;
        });
        const mx = Math.max(...reds);
        if (mx > 150 && reds.filter((n) => n > mx / 4).length === 1) todayCol = reds.indexOf(mx);
      }
    }

    return {
      ok: true,
      warnings,
      startMin: mtStart,
      tzShift: shift,
      slots: nSlots,
      busy,
      columns,
      gridTop,
      separator: sep,
      hourSpacing: S,
      lines,
      anchorY: a,
      h0,
      score: chosen.score,
      matched: chosen.matched.map((f) => `${f.name} (${['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'][f.day]})`),
      candidates: candidates.filter((c) => c.coverage > 0).map((c) => ({ h0: c.h0, score: c.score, tTop: c.tTop })),
      busyRuns,
      headerBand,
      todayCol,
      timeAt: t,
      visTop: visTop - shift, // MT, like redEvents (compared against the saved classes)
      visBot: visBot - shift,
      redEvents,
    };
  }

  // Compare red events in the screenshot against the saved cache, within the visible time range.
  // Returns { added: [detected events not in cache], removed: [cached events missing on screen], matched: [cached] }.
  function compareRed(cache, r) {
    const vT = r.visTop, vB = r.visBot;
    const cachedRed = cache.filter((c) => c.cls === RED && c.dur);
    const visible = cachedRed.filter((c) => c.start + c.dur > vT + 5 && c.start < vB - 5);
    const matches = (c, d) => c.day === d.day &&
      (d.cTop ? c.start <= d.start + 7 : Math.abs(c.start - d.start) <= 7) &&
      (d.cBot ? c.start + c.dur >= d.end - 7 : Math.abs(c.start + c.dur - d.end) <= 10);
    const added = r.redEvents.filter((d) => d.end - d.start >= 15 && !visible.some((c) => matches(c, d)));
    const removed = visible.filter((c) => !r.redEvents.some((d) => matches(c, d)));
    const matched = visible.filter((c) => !removed.includes(c));
    return { added, removed, matched };
  }

  // New cache after the user accepts: drop removed red classes, add the new ones,
  // keep everything else (including red classes that weren't visible and couldn't be checked).
  function updatedCache(cache, diff) {
    const kept = cache.filter((c) => !diff.removed.includes(c));
    const fmt = (m) => `${((Math.floor(m / 60) + 11) % 12) + 1}:${String(m % 60).padStart(2, '0')}`;
    const DAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
    for (const d of diff.added)
      kept.push({ day: d.day, cls: RED, start: d.start, dur: d.end - d.start, name: `Class ${DAYS[d.day]} ${fmt(d.start)}` });
    return kept;
  }

  const api = { parse, classify, compareRed, updatedCache, FINGERPRINT, CLASS_NAMES, RED };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.CalParse = api;
})(typeof self !== 'undefined' ? self : this);
