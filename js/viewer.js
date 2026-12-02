(function () {
  if (document.documentElement.dataset.mode !== 'view') return;
  const $ = (id) => document.getElementById(id);
  const DAY = 86400000;
  const WD = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
  const MON = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  // US zones listed first; every other zone follows in its own group.
  const ZONES = [
    ['America/New_York', 'Eastern (ET)'],
    ['America/Chicago', 'Central (CT)'],
    ['America/Denver', 'Mountain (MT)'],
    ['America/Phoenix', 'Arizona (MST)'],
    ['America/Los_Angeles', 'Pacific (PT)'],
    ['America/Anchorage', 'Alaska (AKT)'],
    ['Pacific/Honolulu', 'Hawaii (HT)'],
  ];

  const fmts = {};
  function parts(tz, t) {
    const f = fmts[tz] || (fmts[tz] = new Intl.DateTimeFormat('en-US', {
      timeZone: tz, hourCycle: 'h23', year: 'numeric', month: 'numeric', day: 'numeric', hour: 'numeric', minute: 'numeric',
    }));
    const p = {};
    for (const x of f.formatToParts(new Date(t))) p[x.type] = x.value;
    return { y: +p.year, m: +p.month, d: +p.day, h: +p.hour % 24, min: +p.minute };
  }
  function offsetMin(tz, t) {
    const p = parts(tz, t);
    return (Date.UTC(p.y, p.m - 1, p.d, p.h, p.min) - Math.floor(t / 60000) * 60000) / 60000;
  }
  function zonedToUtc(y, m, d, mins, tz) {
    const guess = Date.UTC(y, m - 1, d, 0, mins);
    const off = offsetMin(tz, guess);
    let t = guess - off * 60000;
    const off2 = offsetMin(tz, t);
    if (off2 !== off) t = guess - off2 * 60000;
    return t;
  }
  const fmtTime = (m, ampm = true) => {
    m = ((m % 1440) + 1440) % 1440;
    const h = Math.floor(m / 60), mm = m % 60;
    return `${((h + 11) % 12) + 1}${mm ? ':' + String(mm).padStart(2, '0') : ''}${ampm ? (h < 12 ? ' AM' : ' PM') : ''}`;
  };
  const half = (m) => Math.floor((((m % 1440) + 1440) % 1440) / 720);
  const fmtRange = (a, b) => (half(a) === half(b) ? `${fmtTime(a, false)}–${fmtTime(b)}` : `${fmtTime(a)}–${fmtTime(b)}`);

  let data;
  try {
    data = CalCodec.decode(decodeURIComponent(location.hash.replace(/^#\/?/, '')));
  } catch (e) {
    $('card').innerHTML = '<div class="empty">This calendar link is broken or incomplete.</div>';
    $('controls').classList.add('hidden');
    return;
  }

  const days = data.weekend ? [0, 1, 2, 3, 4, 5, 6] : [1, 2, 3, 4, 5];
  // Sunday of the current week in the source zone.
  const thisSunday = (() => {
    const p = parts(data.sourceTz, Date.now());
    const wd = new Date(Date.UTC(p.y, p.m - 1, p.d)).getUTCDay();
    return Date.UTC(p.y, p.m - 1, p.d) - wd * DAY;
  })();
  const sundayMs = (w) => Date.UTC(w.y, w.m - 1, w.d);

  // The week being shown. Each link can hold several weeks; ‹ › switch between them.
  let wi = 0, base, baseUtcDate, hasDate, slots;
  function setWeek(i) {
    wi = i;
    const w = data.weeks[i];
    hasDate = !!w.week;
    if (hasDate) base = w.week;
    else { const s = new Date(thisSunday); base = { y: s.getUTCFullYear(), m: s.getUTCMonth() + 1, d: s.getUTCDate() }; }
    baseUtcDate = Date.UTC(base.y, base.m - 1, base.d);
    if (hasDate) {
      const first = new Date(baseUtcDate + days[0] * DAY), last = new Date(baseUtcDate + days[days.length - 1] * DAY);
      const a = `${MON[first.getUTCMonth()]} ${first.getUTCDate()}`;
      const b = last.getUTCMonth() === first.getUTCMonth() ? last.getUTCDate() : `${MON[last.getUTCMonth()]} ${last.getUTCDate()}`;
      $('sub').textContent = `${a} – ${b}, ${last.getUTCFullYear()}`;
    } else $('sub').textContent = data.weeks.length > 1 ? `Week ${i + 1}` : 'Weekly availability';
    // Absolute instants for every shown slot.
    slots = [];
    for (const d of days) {
      const dt = new Date(baseUtcDate + d * DAY);
      for (let s = 0; s < data.slots; s++) {
        const t0 = zonedToUtc(dt.getUTCFullYear(), dt.getUTCMonth() + 1, dt.getUTCDate(), data.startMin + s * data.slotMin, data.sourceTz);
        slots.push({ t0, busy: w.busy[d][s] });
      }
    }
    const multi = data.weeks.length > 1;
    $('prevWeek').classList.toggle('hidden', !multi);
    $('nextWeek').classList.toggle('hidden', !multi);
    $('prevWeek').disabled = i === 0;
    $('nextWeek').disabled = i === data.weeks.length - 1;
  }
  // Open on the week containing today, else the next upcoming one, else the last week.
  let startIdx = data.weeks.findIndex((w) => w.week && sundayMs(w.week) === thisSunday);
  if (startIdx < 0) startIdx = data.weeks.findIndex((w) => w.week && sundayMs(w.week) > thisSunday);
  if (startIdx < 0) startIdx = data.weeks.some((w) => w.week) ? data.weeks.length - 1 : 0;
  setWeek(startIdx);

  // Time zone dropdown.
  const sel = $('tz');
  // GMT offsets as of the week being shown (so daylight saving time is accounted for).
  const refT = zonedToUtc(base.y, base.m, base.d + 3, 12 * 60, data.sourceTz);
  const gmt = (tz) => {
    const o = offsetMin(tz, refT);
    const h = Math.floor(Math.abs(o) / 60), m = Math.abs(o) % 60;
    return `GMT${o < 0 ? '−' : '+'}${h}${m ? ':' + String(m).padStart(2, '0') : ''}`;
  };
  const usGroup = document.createElement('optgroup');
  usGroup.label = 'United States';
  for (const [v, l] of ZONES) usGroup.append(new Option(`${l} · ${gmt(v)}`, v));
  sel.append(usGroup);
  try {
    const us = new Set(ZONES.map((z) => z[0]));
    const others = Intl.supportedValuesOf('timeZone')
      .filter((z) => !us.has(z))
      .map((z) => ({ z, o: offsetMin(z, refT) }))
      .sort((a, b) => a.o - b.o || a.z.localeCompare(b.z));
    const divider = new Option('──────────────', '');
    divider.disabled = true;
    sel.append(divider);
    const otherGroup = document.createElement('optgroup');
    otherGroup.label = 'Other time zones';
    for (const { z } of others) otherGroup.append(new Option(`${z.replace(/_/g, ' ')} · ${gmt(z)}`, z));
    sel.append(otherGroup);
  } catch (_) {}
  sel.value = 'America/Denver';
  sel.addEventListener('change', () => {
    render(sel.value);
    const cal = $('cal');
    cal.classList.remove('swap');
    void cal.offsetWidth; // restart the fade
    cal.classList.add('swap');
  });

  const tip = $('tip');
  const SLOT_MS = data.slotMin * 60000;
  // Current drag selection, kept as absolute instants so it survives a time zone change.
  let selection = null; // { t0, t1, valid }
  let currentTz = 'America/Denver';
  let positionBubble = () => {}; // set by render(); places the small "Request this time?" bubble
  let updatePast = () => {}; // set by render(); greys out time that has already passed
  const isPast = (it) => hasDate && it.t0 < Date.now(); // a slot that has started can't be booked

  function render(tz) {
    currentTz = tz;
    const zoneName = (ZONES.find((z) => z[0] === tz) || [tz, tz.replace(/_/g, ' ')])[1];
    $('tzNote').textContent = `Times shown in ${zoneName}.`;
    const items = slots.map((s) => {
      const p = parts(tz, s.t0);
      const rel = Math.round((Date.UTC(p.y, p.m - 1, p.d) - baseUtcDate) / DAY);
      return { rel, start: p.h * 60 + p.min, busy: s.busy, t0: s.t0 };
    });
    const rels = [...new Set(items.map((i) => i.rel))].sort((a, b) => a - b);
    // Only the shared window: from the earliest slot to the end of the latest one.
    const lo = Math.min(...items.map((i) => i.start));
    const hi = Math.max(...items.map((i) => Math.min(1440, i.start + data.slotMin)));

    const cal = $('cal');
    cal.innerHTML = '';
    cal.style.gridTemplateColumns = `64px repeat(${rels.length}, minmax(0, 1fr))`;
    const place = (el, row, col) => { el.style.gridRow = row; el.style.gridColumn = col; cal.append(el); return el; };

    const cols = rels.map((rel, i) => {
      const dt = new Date(baseUtcDate + rel * DAY);
      const head = document.createElement('div');
      head.className = 'head';
      head.innerHTML = `<b>${WD[dt.getUTCDay()]}</b>${hasDate ? ` <span class="d">${dt.getUTCMonth() + 1}/${dt.getUTCDate()}</span>` : ''}`;
      place(head, 1, i + 2);
      return { rel, dt, head, items: items.filter((it) => it.rel === rel).sort((a, b) => a.start - b.start) };
    });

    // Fit the whole window on screen: scale the grid to the card's height (the page never scrolls).
    const card = $('card'), cs = getComputedStyle(card);
    const headH = (cal.querySelector('.head') || {}).offsetHeight || 28;
    const avail = card.clientHeight - (parseFloat(cs.paddingTop) || 0) - (parseFloat(cs.paddingBottom) || 0) - headH - 12;
    const ppm = Math.max(0.35, avail / (hi - lo) || 0);
    const H = (hi - lo) * ppm;

    const gutter = document.createElement('div');
    gutter.className = 'gutter';
    gutter.style.height = H + 'px';
    for (let m = Math.ceil(lo / 60) * 60; m <= hi; m += 60) {
      const s = document.createElement('span');
      s.style.top = (m - lo) * ppm + 'px';
      s.textContent = fmtTime(m);
      gutter.append(s);
    }
    const pill = document.createElement('div'); // shows the exact time under the cursor
    pill.className = 'timepill';
    gutter.append(pill);
    place(gutter, 2, 1);

    cols.forEach((c, i) => {
      const el = document.createElement('div');
      el.className = 'col';
      el.style.height = H + 'px';
      let run = null;
      const flush = () => {
        if (!run) return;
        const b = document.createElement('div');
        b.className = 'blk ' + (run.busy ? 'busy' : 'free');
        b.style.top = (run.start - lo) * ppm + 'px';
        b.style.height = (run.end - run.start) * ppm + 'px';
        el.append(b);
      };
      for (const it of c.items) {
        const end = Math.min(1440, it.start + data.slotMin);
        if (run && run.busy === it.busy && run.end === it.start) run.end = end;
        else { flush(); run = { start: it.start, end, busy: it.busy }; }
      }
      flush();
      c.el = el;
      // Grey layer over time that has already passed (grows every minute).
      c.past = document.createElement('div');
      c.past.className = 'past';
      el.append(c.past);
      place(el, 2, i + 2);
    });

    // One overlay across all day columns, so hour lines and the hover line run unbroken.
    const overlay = document.createElement('div');
    overlay.className = 'overlay';
    overlay.style.height = H + 'px';
    for (let m = Math.ceil(lo / 60) * 60; m < hi; m += 60) {
      if (m === lo) continue;
      const l = document.createElement('div');
      l.className = 'hr';
      l.style.top = (m - lo) * ppm + 'px';
      overlay.append(l);
    }
    const hl = document.createElement('div');
    hl.className = 'hoverline';
    overlay.append(hl);
    place(overlay, 2, `2 / ${rels.length + 2}`);

    const hide = () => { tip.style.display = 'none'; hl.style.display = 'none'; pill.style.display = 'none'; };

    // Past days are fully grey; today is grey in whole 30-minute slots: a slot greys out once it has started.
    updatePast = () => {
      if (!hasDate) return;
      const now = Date.now();
      for (const c of cols) {
        const started = c.items.filter((it) => it.t0 <= now);
        const h = started.length ? Math.min(H, (started[started.length - 1].start + data.slotMin - lo) * ppm) : 0;
        c.past.style.height = h + 'px';
        if (c.head) c.head.classList.toggle('pastday', started.length === c.items.length);
      }
    };
    updatePast();

    // ---- Drag to select a time range (one column, whole slots, highlighted in blue).
    const box = document.createElement('div');
    box.className = 'selbox';
    let selGeom = null; // { c, top, bottom } in px within the grid body
    const drawSelection = () => {
      box.remove();
      selGeom = null;
      if (!selection) return;
      for (const c of cols) {
        const first = c.items.find((i) => i.t0 === selection.t0);
        const last = c.items.find((i) => i.t0 === selection.t1 - SLOT_MS);
        if (!first || !last) continue;
        box.classList.toggle('bad', !selection.valid);
        box.style.top = (first.start - lo) * ppm + 'px';
        box.style.height = (last.start + data.slotMin - first.start) * ppm + 'px';
        c.el.append(box);
        selGeom = { c, top: (first.start - lo) * ppm, bottom: (last.start + data.slotMin - lo) * ppm };
        return;
      }
    };
    let drag = null; // { c, anchor }
    const itemAt = (c, ev) => {
      const r = c.el.getBoundingClientRect();
      const minute = lo + Math.max(0, Math.min(r.height - 1, ev.clientY - r.top)) / ppm;
      let k = c.items.findIndex((i) => minute >= i.start && minute < i.start + data.slotMin);
      if (k < 0) k = minute < c.items[0].start ? 0 : c.items.length - 1;
      return k;
    };
    const setRange = (c, a, b) => {
      const [i0, i1] = a <= b ? [a, b] : [b, a];
      const range = c.items.slice(i0, i1 + 1);
      // Valid only if every slot is free and they're back to back.
      const contiguous = range.every((it, k) => k === 0 || it.t0 === range[k - 1].t0 + SLOT_MS);
      const past = range.some(isPast);
      const valid = contiguous && !past && range.every((it) => !it.busy);
      selection = { t0: range[0].t0, t1: range[range.length - 1].t0 + SLOT_MS, valid, past };
      drawSelection();
    };
    // Small bubble next to the selection; it lives in the overlay so it isn't clipped by the column.
    const bubble = document.createElement('div');
    bubble.className = 'bubble';
    overlay.append(bubble);
    positionBubble = (dragging) => {
      if (!selection || dragging || !selGeom) { bubble.style.display = 'none'; return; }
      bubble.innerHTML = '';
      if (selection.valid) {
        const b = document.createElement('button');
        b.type = 'button';
        b.textContent = 'Request this time';
        b.addEventListener('click', openRequest);
        bubble.append(b);
        bubble.classList.remove('bad');
      } else {
        const t = document.createElement('span');
        t.textContent = selection.past ? 'That time has passed' : 'Includes busy time';
        bubble.append(t);
        bubble.classList.add('bad');
      }
      bubble.style.display = 'block';
      const cx = selGeom.c.el.offsetLeft - overlay.offsetLeft + selGeom.c.el.offsetWidth / 2;
      const half = bubble.offsetWidth / 2;
      bubble.style.left = Math.max(half, Math.min(overlay.offsetWidth - half, cx)) + 'px';
      const below = selGeom.bottom + 8 + bubble.offsetHeight <= H;
      bubble.style.top = (below ? selGeom.bottom + 8 : selGeom.top - 8) + 'px';
      bubble.classList.toggle('above', !below);
    };
    drawSelection();
    updateRequest();

    for (const c of cols) {
      c.el.addEventListener('pointerdown', (ev) => {
        if (ev.button !== 0) return;
        ev.preventDefault();
        c.el.setPointerCapture(ev.pointerId);
        const k = itemAt(c, ev);
        drag = { c, anchor: k };
        setRange(c, k, k); // a new selection replaces the old one
        updateRequest(true);
      });
      c.el.addEventListener('pointermove', (ev) => {
        if (drag && drag.c === c) { setRange(c, drag.anchor, itemAt(c, ev)); updateRequest(true); }
      });
      const end = () => {
        if (!drag || drag.c !== c) return;
        drag = null;
        updateRequest();
      };
      c.el.addEventListener('pointerup', end);
      c.el.addEventListener('pointercancel', end);
    }

    for (const c of cols) {
      const show = (ev) => {
        const r = c.el.getBoundingClientRect();
        const y = Math.max(0, Math.min(r.height - 1, ev.clientY - r.top));
        const minute = lo + y / ppm;
        const hit = c.items.find((i) => minute >= i.start && minute < i.start + data.slotMin);
        if (!hit) return hide();
        // The line and pill follow the cursor exactly (mouse only, not touch); the tooltip's range snaps to the slot.
        const mouse = ev.pointerType === 'mouse';
        hl.style.top = y + 'px';
        pill.style.top = y + 'px';
        pill.textContent = fmtTime(Math.floor(minute));
        pill.style.display = mouse ? 'block' : 'none';
        const dayLabel = hasDate ? `${WD[c.dt.getUTCDay()]}, ${MON[c.dt.getUTCMonth()]} ${c.dt.getUTCDate()} · ` : '';
        if (drag && selection) {
          const a = c.items.find((i) => i.t0 === selection.t0), b = c.items.find((i) => i.t0 === selection.t1 - SLOT_MS);
          const ok = selection.valid;
          const why = selection.past ? 'Already passed' : 'Includes busy time';
          tip.innerHTML = `${dayLabel}${fmtRange(a.start, b.start + data.slotMin)}<span class="st ${ok ? 'free' : 'busy'}">${ok ? 'Available' : why}</span>`;
        } else {
          const st = isPast(hit) ? ['past', 'Past'] : hit.busy ? ['busy', 'Busy'] : ['free', 'Available'];
          tip.innerHTML = `${dayLabel}${fmtRange(hit.start, hit.start + data.slotMin)}<span class="st ${st[0]}">${st[1]}</span>`;
        }
        hl.style.display = mouse ? 'block' : 'none';
        tip.style.display = 'block';
        const tw = tip.offsetWidth, th = tip.offsetHeight;
        let tx = ev.clientX + 14, ty = ev.clientY - th - 10;
        if (tx + tw > window.innerWidth - 8) tx = ev.clientX - tw - 14;
        if (ty < 8) ty = ev.clientY + 16;
        tip.style.left = Math.max(8, tx) + 'px';
        tip.style.top = ty + 'px';
      };
      c.el.addEventListener('pointermove', show);
      c.el.addEventListener('pointerdown', show);
      c.el.addEventListener('pointerleave', () => { if (!drag) hide(); });
      c.el.addEventListener('pointerup', (ev) => { if (ev.pointerType !== 'mouse') hide(); });
    }
  }

  // ---- Request panel: describe the selection and send it to Jack (through the relay Worker).
  const cfg = window.CAL_CONFIG || {};
  const store = {
    get(k) { try { return localStorage.getItem(k); } catch (_) { return null; } },
    set(k, v) { try { localStorage.setItem(k, v); } catch (_) {} },
  };
  const absLabel = (t0, t1, tz, withDay) => {
    const a = parts(tz, t0), b = parts(tz, t1);
    const ma = a.h * 60 + a.min, mb = b.h * 60 + b.min;
    const dow = WD[new Date(Date.UTC(a.y, a.m - 1, a.d)).getUTCDay()];
    const day = withDay ? (hasDate ? `${dow}, ${MON[a.m - 1]} ${a.d} · ` : `${dow} · `) : '';
    return day + fmtRange(ma, mb);
  };
  const tzAbbr = (tz, t) => {
    try { return new Intl.DateTimeFormat('en-US', { timeZone: tz, timeZoneName: 'short' }).formatToParts(new Date(t)).find((x) => x.type === 'timeZoneName').value; }
    catch (_) { return tz; }
  };
  $('reqName').value = store.get('cs.name') || '';
  $('reqContact').value = store.get('cs.contact') || '';
  let sentFor = null;

  function updateRequest(dragging) {
    positionBubble(dragging);
  }

  function openRequest() {
    if (!selection || !selection.valid) return;
    const label = absLabel(selection.t0, selection.t1, currentTz, true);
    const jacks = currentTz === data.sourceTz ? '' : ` (${cfg.ownerName || 'Jack'}’s time: ${absLabel(selection.t0, selection.t1, data.sourceTz, false)} ${tzAbbr(data.sourceTz, selection.t0)})`;
    $('reqWhen').textContent = `${label} ${tzAbbr(currentTz, selection.t0)}${jacks}`;
    const key = selection.t0 + '-' + selection.t1;
    const st = $('reqStatus');
    if (sentFor === key) { st.textContent = 'Already sent for this time.'; st.className = 'reqstatus ok'; }
    else { st.textContent = cfg.relayUrl ? '' : 'Requests aren’t set up yet.'; st.className = 'reqstatus' + (cfg.relayUrl ? '' : ' err'); }
    $('reqSend').disabled = sentFor === key || !cfg.relayUrl;
    $('reqSend').textContent = 'Send request';
    tip.style.display = 'none';
    $('reqDlg').showModal();
    if (!$('reqName').value) $('reqName').focus();
  }
  // Close with a short fade/scale-out, then actually close the dialog.
  const closeDlg = (d) => {
    if (!d.open || d.classList.contains('closing')) return;
    d.classList.add('closing');
    setTimeout(() => { d.classList.remove('closing'); d.close(); }, 140);
  };
  $('reqCancel').addEventListener('click', () => closeDlg($('reqDlg')));
  $('reqDlg').addEventListener('cancel', (e) => { e.preventDefault(); closeDlg($('reqDlg')); });
  $('reqDlg').addEventListener('click', (e) => { if (e.target === $('reqDlg')) closeDlg($('reqDlg')); }); // backdrop click

  $('reqForm').addEventListener('submit', async (e) => {
    e.preventDefault();
    if (!selection || !selection.valid) return;
    const name = $('reqName').value.trim();
    const note = $('reqNote').value.trim();
    const contact = $('reqContact').value.trim();
    if (!name) { $('reqName').focus(); return; }
    const st0 = $('reqStatus');
    if (contact && !/^\S+@\S+\.\S+$/.test(contact) && (contact.match(/\d/g) || []).length < 7) {
      st0.textContent = 'That doesn’t look like a phone number or email.';
      st0.className = 'reqstatus err';
      $('reqContact').focus();
      return;
    }
    store.set('cs.name', name);
    store.set('cs.contact', contact);
    const st = $('reqStatus');
    const key = selection.t0 + '-' + selection.t1;
    const when = `${absLabel(selection.t0, selection.t1, data.sourceTz, true)} ${tzAbbr(data.sourceTz, selection.t0)}`;
    const theirs = currentTz === data.sourceTz ? '' : `${absLabel(selection.t0, selection.t1, currentTz, true)} ${tzAbbr(currentTz, selection.t0)}`;
    $('reqSend').disabled = true;
    st.textContent = 'Sending…';
    st.className = 'reqstatus';
    try {
      const res = await fetch(cfg.relayUrl, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ name, contact, note, when, theirs, start: selection.t0, end: selection.t1 }),
        signal: AbortSignal.timeout(20000),
      });
      if (!res.ok) throw new Error('HTTP ' + res.status);
      sentFor = key;
      st.textContent = `Sent! ${cfg.ownerName || 'Jack'} will get back to you.`;
      st.className = 'reqstatus ok';
      setTimeout(() => { closeDlg($('reqDlg')); selection = null; render(currentTz); }, 1600);
    } catch (err) {
      st.textContent = 'Couldn’t send the request. Please try again, or contact Jack directly.';
      st.className = 'reqstatus err';
      $('reqSend').disabled = false;
    }
  });
  // Clicking anywhere off the calendar (and not in the bubble or the request popup) clears the selection.
  document.addEventListener('pointerdown', (e) => {
    if (!selection || $('reqDlg').open) return;
    if (e.target.closest && e.target.closest('.col, .bubble, dialog')) return;
    selection = null;
    render(currentTz);
  });
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && selection && !$('reqDlg').open) { selection = null; render(currentTz); }
  });

  function goWeek(delta) {
    const i = wi + delta;
    if (i < 0 || i >= data.weeks.length) return;
    selection = null;
    setWeek(i);
    render(currentTz);
    for (const el of [$('cal'), $('sub')]) {
      el.classList.remove('slide-next', 'slide-prev');
      void el.offsetWidth; // restart the animation
      el.classList.add(delta > 0 ? 'slide-next' : 'slide-prev');
    }
  }
  $('prevWeek').addEventListener('click', () => goWeek(-1));
  $('nextWeek').addEventListener('click', () => goWeek(1));
  document.addEventListener('keydown', (e) => {
    if ($('reqDlg').open || /^(INPUT|SELECT|TEXTAREA)$/.test(document.activeElement.tagName)) return;
    if (e.key === 'ArrowLeft') goWeek(-1);
    if (e.key === 'ArrowRight') goWeek(1);
  });

  render(sel.value);
  setInterval(() => updatePast(), 60000); // checks each minute; the grey only moves at slot boundaries
  document.addEventListener('visibilitychange', () => { if (!document.hidden) updatePast(); });
  let rw;
  window.addEventListener('resize', () => { clearTimeout(rw); rw = setTimeout(() => render(sel.value), 150); });
})();
