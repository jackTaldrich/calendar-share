(function () {
  if (document.documentElement.dataset.mode !== 'make') return;
  document.title = 'Make Availability Link';
  const $ = (id) => document.getElementById(id);
  // Text reader (dates only). Every file it loads is pinned to an exact version; the main script is also
  // checked against its hash (Subresource Integrity).
  const TESS = {
    src: 'https://cdn.jsdelivr.net/npm/tesseract.js@5.1.1/dist/tesseract.min.js',
    integrity: 'sha384-GJqSu7vueQ9qN0E9yLPb3Wtpd7OrgK8KmYzC8T1IysG1bcvxvIO4qtYR/D3A991F',
    workerPath: 'https://cdn.jsdelivr.net/npm/tesseract.js@5.1.1/dist/worker.min.js',
    corePath: 'https://cdn.jsdelivr.net/npm/tesseract.js-core@5.1.1',
    langPath: 'https://cdn.jsdelivr.net/npm/@tesseract.js-data/eng@1.0.0/4.0.0_best_int',
  };
  const WD = ['sun', 'mon', 'tue', 'wed', 'thu', 'fri', 'sat'];
  const store = {
    get(k) { try { return localStorage.getItem(k); } catch (_) { return null; } },
    set(k, v) { try { localStorage.setItem(k, v); } catch (_) {} },
  };

  const drop = $('drop'), file = $('file'), status = $('status');
  const reviewToggle = $('reviewToggle');
  reviewToggle.checked = store.get('cs.review') === '1';
  reviewToggle.addEventListener('change', () => store.set('cs.review', reviewToggle.checked ? '1' : '0'));
  const weekendToggle = $('weekendToggle');
  weekendToggle.checked = store.get('cs.weekend') === '1';
  weekendToggle.addEventListener('change', () => store.set('cs.weekend', weekendToggle.checked ? '1' : '0'));

  // Every uploaded screenshot is one week. `state` is the week shown in the review panel.
  let weeks = []; // { img, canvas, result, week, confirmed, cacheAsked, needsConfirm, n }
  let state = null;
  let uploads = 0;
  let countdown = null;

  // ---- Saved classes (cache). Lives in this browser. The starting list is published only in encrypted
  // form (js/fingerprint.enc.js); it is unlocked once with a passphrase and kept in this browser.
  const validList = (c) => Array.isArray(c) && c.length && c.every((e) => [e.day, e.cls, e.start].every(Number.isFinite));
  function readList(key) {
    try { const c = JSON.parse(store.get(key)); if (validList(c)) return c; } catch (_) {}
    return null;
  }
  const loadCache = () => readList('cs.cache.v2') || readList('cs.fp.base') || CalParse.FINGERPRINT;
  const saveCache = (c) => store.set('cs.cache.v2', JSON.stringify(c));
  let unlockSkipped = false;

  async function decryptFingerprint(pass) {
    const e = window.CAL_FP_ENC, s = crypto.subtle;
    const b = (x) => Uint8Array.from(atob(x), (c) => c.charCodeAt(0));
    const base = await s.importKey('raw', new TextEncoder().encode(pass), 'PBKDF2', false, ['deriveKey']);
    const key = await s.deriveKey({ name: 'PBKDF2', salt: b(e.salt), iterations: e.iter, hash: 'SHA-256' }, base, { name: 'AES-GCM', length: 256 }, false, ['decrypt']);
    return JSON.parse(new TextDecoder().decode(await s.decrypt({ name: 'AES-GCM', iv: b(e.iv) }, key, b(e.data))));
  }
  // Ask for the passphrase the first time (only if this browser has no saved classes yet).
  function ensureCache() {
    if (readList('cs.cache.v2') || readList('cs.fp.base') || unlockSkipped || !window.CAL_FP_ENC || !window.crypto || !crypto.subtle) return Promise.resolve();
    const dlg = $('passDlg'), input = $('passInput'), st = $('passStatus');
    st.textContent = ''; input.value = '';
    return new Promise((resolve) => {
      const done = () => { dlg.classList.add('closing'); setTimeout(() => { dlg.classList.remove('closing'); dlg.close(); }, 140); resolve(); };
      $('passForm').onsubmit = async (ev) => {
        ev.preventDefault();
        st.textContent = 'Unlocking…'; st.className = 'reqstatus';
        try {
          const list = await decryptFingerprint(input.value.trim());
          if (!validList(list)) throw new Error('bad list');
          store.set('cs.fp.base', JSON.stringify(list));
          done();
        } catch (_) { st.textContent = 'That passphrase didn’t work.'; st.className = 'reqstatus err'; input.select(); }
      };
      $('passSkip').onclick = () => { unlockSkipped = true; done(); };
      dlg.oncancel = (ev) => { ev.preventDefault(); unlockSkipped = true; done(); };
      dlg.showModal();
      input.focus();
    });
  }

  // ---- Screenshot taken in another time zone ---------------------------------------------------
  const MT = 'America/Denver';
  const tzToggle = $('tzToggle'), tzSelect = $('tzSelect');
  const offsetMin = (tz, t) => {
    const p = {};
    for (const x of new Intl.DateTimeFormat('en-US', { timeZone: tz, hourCycle: 'h23', year: 'numeric', month: 'numeric', day: 'numeric', hour: 'numeric', minute: 'numeric' }).formatToParts(t)) p[x.type] = +x.value;
    return Math.round((Date.UTC(p.year, p.month - 1, p.day, p.hour % 24, p.minute) - Math.floor(t / 60000) * 60000) / 60000);
  };
  const gmt = (m) => `GMT${m < 0 ? '−' : '+'}${Math.floor(Math.abs(m) / 60)}${Math.abs(m) % 60 ? ':' + String(Math.abs(m) % 60).padStart(2, '0') : ''}`;
  (function buildTzList() {
    const now = Date.now();
    const US = [['America/New_York', 'Eastern'], ['America/Chicago', 'Central'], ['America/Denver', 'Mountain'], ['America/Phoenix', 'Arizona'], ['America/Los_Angeles', 'Pacific'], ['America/Anchorage', 'Alaska'], ['Pacific/Honolulu', 'Hawaii']];
    const g1 = document.createElement('optgroup'); g1.label = 'United States';
    for (const [z, n] of US) g1.append(new Option(`${n} (${gmt(offsetMin(z, now))})`, z));
    const g2 = document.createElement('optgroup'); g2.label = 'Other time zones';
    let all = [];
    try { all = Intl.supportedValuesOf('timeZone'); } catch (_) {}
    all.filter((z) => !US.some(([u]) => u === z)).map((z) => [z, offsetMin(z, now)]).sort((a, b) => a[1] - b[1] || a[0].localeCompare(b[0]))
      .forEach(([z, o]) => g2.append(new Option(`${z.replace(/_/g, ' ')} (${gmt(o)})`, z)));
    tzSelect.append(g1, g2);
    const here = Intl.DateTimeFormat().resolvedOptions().timeZone;
    const saved = store.get('cs.tz');
    tzSelect.value = saved || (here && here !== MT ? here : 'America/Los_Angeles');
    if (!tzSelect.value) tzSelect.value = 'America/Los_Angeles';
    tzToggle.checked = store.get('cs.tzOn') === '1';
    $('tzRow').classList.toggle('hidden', !tzToggle.checked);
  })();
  // Minutes the screenshot's clock is ahead of Mountain Time during that week (handles DST).
  function tzShiftFor(entry) {
    if (!tzToggle.checked) return 0;
    const t = entry && entry.week ? Date.UTC(entry.week.y, entry.week.m - 1, entry.week.d + 3, 19) : Date.now();
    return offsetMin(tzSelect.value, t) - offsetMin(MT, t);
  }
  function updateTzNote() {
    const sh = tzShiftFor(state);
    const h = Math.abs(sh) / 60;
    $('tzNote').textContent = !sh ? 'Same as Mountain Time right now.' : `${h} hour${h === 1 ? '' : 's'} ${sh > 0 ? 'ahead of' : 'behind'} Mountain Time. 8–5 MT is read from the matching hours.`;
  }
  async function onTzChange() {
    store.set('cs.tzOn', tzToggle.checked ? '1' : '0');
    store.set('cs.tz', tzSelect.value);
    $('tzRow').classList.toggle('hidden', !tzToggle.checked);
    updateTzNote();
    if (!weeks.length) return;
    cancelCountdown();
    for (const w of weeks) { w.result = reparse(w, {}); w.confirmed = false; w.cacheAsked = false; await checkEntry(w); }
    refresh(false);
  }
  tzToggle.addEventListener('change', onTzChange);
  tzSelect.addEventListener('change', onTzChange);
  updateTzNote();

  const reparse = (entry, extra) => CalParse.parse(entry.img, Object.assign({ fingerprint: loadCache(), tzShift: tzShiftFor(entry) }, extra));

  const setStatus = (msg, err) => { status.textContent = msg; status.className = 'status' + (err ? ' err' : ''); };

  drop.addEventListener('click', () => file.click());
  drop.addEventListener('keydown', (e) => { if (e.key === 'Enter' || e.key === ' ') file.click(); });
  file.addEventListener('change', () => { handleFiles([...file.files]); file.value = ''; });
  ['dragenter', 'dragover'].forEach((t) => drop.addEventListener(t, (e) => { e.preventDefault(); drop.classList.add('over'); }));
  ['dragleave', 'drop'].forEach((t) => drop.addEventListener(t, (e) => { e.preventDefault(); drop.classList.remove('over'); }));
  // Drops anywhere on the page (including the drop zone) bubble up to here.
  window.addEventListener('dragover', (e) => e.preventDefault());
  window.addEventListener('drop', (e) => { e.preventDefault(); if (e.dataTransfer) handleFiles([...e.dataTransfer.files]); });
  window.addEventListener('paste', (e) => {
    const files = [...((e.clipboardData || {}).items || [])].filter((i) => i.type.startsWith('image/')).map((i) => i.getAsFile());
    if (files.length) handleFiles(files);
  });
  $('addWeek').addEventListener('click', () => { cancelCountdown(); setStatus('Drop, paste (⌘V), or choose the next screenshot.'); file.click(); });

  const wkey = (w) => (w ? Date.UTC(w.y, w.m - 1, w.d) : null);
  const label = (entry) => {
    if (!entry.week) return `Screenshot ${entry.n} · no dates`;
    const a = new Date(wkey(entry.week) + 86400000), b = new Date(wkey(entry.week) + 5 * 86400000); // Mon–Fri
    const M = (d) => d.toLocaleString('en-US', { month: 'short', timeZone: 'UTC' });
    return `${M(a)} ${a.getUTCDate()} – ${M(b) === M(a) ? '' : M(b) + ' '}${b.getUTCDate()}`;
  };
  const sortWeeks = () => weeks.sort((a, b) => (a.week && b.week ? wkey(a.week) - wkey(b.week) : a.week ? -1 : b.week ? 1 : a.n - b.n));

  async function handleFiles(files) {
    files = files.filter((f) => f && f.type && f.type.startsWith('image/'));
    if (!files.length) return setStatus('That isn’t an image.', true);
    cancelCountdown();
    await ensureCache();
    files.sort((a, b) => (a.lastModified || 0) - (b.lastModified || 0));
    const notes = [];
    for (const f of files) {
      setStatus(files.length > 1 ? `Reading screenshot ${files.indexOf(f) + 1} of ${files.length}…` : 'Reading screenshot…');
      const note = await addWeek(f);
      if (note) notes.push(note);
    }
    refresh(true, notes);
  }

  async function addWeek(f) {
    const bmp = await createImageBitmap(f);
    const canvas = document.createElement('canvas');
    canvas.width = bmp.width; canvas.height = bmp.height;
    const ctx = canvas.getContext('2d', { willReadFrequently: true });
    ctx.drawImage(bmp, 0, 0);
    const img = ctx.getImageData(0, 0, canvas.width, canvas.height);
    await new Promise((r) => setTimeout(r, 0));
    const entry = { img, canvas, result: null, week: null, confirmed: false, cacheAsked: false, needsConfirm: false, n: ++uploads };
    entry.result = reparse(entry, {});
    if (!entry.result.ok) return `Screenshot ${entry.n}: ${entry.result.error}`;
    // Week dates: if today's red circle is in the header, this is the current week (no text reading needed).
    entry.week = weekFromToday(entry.result.todayCol, [f.lastModified, Date.now()]);
    if (!entry.week && entry.result.headerBand) {
      setStatus('Reading dates from the header…');
      try { entry.week = await withTimeout(readWeek(canvas, entry.result), 20000); } catch (e) { console.warn('Date reading failed:', e); }
    }
    if (entry.week && tzShiftFor(entry) !== entry.result.tzShift) entry.result = reparse(entry, {}); // DST for that week
    await checkEntry(entry);
    let note = null;
    if (entry.week) {
      const dup = weeks.findIndex((w) => w.week && wkey(w.week) === wkey(entry.week));
      if (dup >= 0) { weeks.splice(dup, 1); note = `Replaced the earlier screenshot of ${label(entry)} with the new one.`; }
    }
    weeks.push(entry);
    sortWeeks();
    state = entry;
    return note;
  }

  // Is the time alignment trustworthy, and did the classes change? (Asks the cache question once per screenshot.)
  async function checkEntry(entry) {
    const r = entry.result;
    entry.needsConfirm = r.score < 4 && !entry.confirmed; // too few saved classes visible to be sure of the hours
    if (entry.needsConfirm || entry.cacheAsked) return;
    const cache = loadCache();
    const diff = CalParse.compareRed(cache, r);
    if (diff.added.length || diff.removed.length) {
      entry.cacheAsked = true;
      if (await askCache(diff)) {
        saveCache(CalParse.updatedCache(cache, diff));
        entry.result = reparse(entry, { forceH0: r.h0 });
      }
    }
  }

  const DAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
  const hm = (m, ap) => { const h = Math.floor(m / 60) % 24; return `${((h + 11) % 12) + 1}:${String(m % 60).padStart(2, '0')}${ap ? (h < 12 ? ' AM' : ' PM') : ''}`; };
  const evText = (day, a, b, cut) => `${DAYS[day]} ${hm(a, false)}–${hm(b, true)}${cut ? ' (partly off-screen)' : ''}`;

  function askCache(diff) {
    const dlg = $('cacheDlg');
    const list = (el, items) => {
      el.innerHTML = '';
      for (const t of items) { const li = document.createElement('li'); li.textContent = t; el.append(li); }
      el.parentElement.classList.toggle('hidden', !items.length);
    };
    list($('dlgAdded'), diff.added.map((d) => evText(d.day, d.start, d.end, d.cTop || d.cBot)));
    list($('dlgRemoved'), diff.removed.map((c) => `${c.name} · ${evText(c.day, c.start, c.start + c.dur)}`));
    return new Promise((resolve) => {
      const done = (v) => {
        dlg.classList.add('closing');
        setTimeout(() => { dlg.classList.remove('closing'); dlg.close(); }, 140);
        resolve(v);
      };
      $('dlgYes').onclick = () => done(true);
      $('dlgNo').onclick = () => done(false);
      dlg.oncancel = (e) => { e.preventDefault(); done(false); };
      dlg.showModal();
    });
  }

  // Today's circle is in column `col` (0 = Sunday). Use the screenshot's time (or now) if its weekday agrees.
  function weekFromToday(col, times) {
    if (col == null) return null;
    for (const t of times) {
      if (!t) continue;
      const d = new Date(t);
      if (d.getDay() !== col) continue;
      const sun = new Date(d.getFullYear(), d.getMonth(), d.getDate() - col);
      return { y: sun.getFullYear(), m: sun.getMonth() + 1, d: sun.getDate() };
    }
    return null;
  }

  function buildUrl() {
    const r0 = weeks[0].result;
    const code = CalCodec.encode({
      startMin: r0.startMin, slots: r0.slots, weekend: weekendToggle.checked,
      weeks: weeks.map((w) => ({ week: w.week, busy: effBusy(w) })),
    });
    return location.href.split('#')[0] + '#' + code;
  }

  // What still needs attention before the link can be used.
  function blockers() {
    const out = [];
    const conf = weeks.find((w) => w.needsConfirm);
    if (conf) out.push({ entry: conf, msg: `Screenshot ${conf.n}: I couldn’t match enough of your saved classes to be sure of the times. Check the hour labels on the preview below, then press “Times look right”.` });
    if (weeks.length > 1)
      for (const w of weeks.filter((x) => !x.week))
        out.push({ entry: w, msg: `Screenshot ${w.n} has no dates. You probably left the day header out of the screenshot. Redo it with the dates showing, or pick its week below.` });
    return out;
  }

  // Redraw the week list, warnings, link and review panel. `auto` = may copy and open on its own.
  function refresh(auto, notes = []) {
    $('weeksBox').classList.toggle('hidden', !weeks.length);
    renderWeekList();
    if (!weeks.length) { resetOutput(); setStatus(notes.join(' '), true); return; }
    const warns = [...notes];
    for (const w of weeks) for (const x of w.result.warnings) warns.push(weeks.length > 1 ? `${label(w)}: ${x}` : x);
    if (weeks.length === 1 && !weeks[0].week)
      warns.push('No dates found in this screenshot. You probably left the day header out; redo it with the dates showing, or pick the week in the review panel.');
    const blocks = blockers();
    showWarnings([...blocks.map((b) => b.msg), ...warns]);
    const url = buildUrl();
    $('link').value = url;
    $('linkRow').classList.remove('hidden');
    $('openBtn').disabled = blocks.length > 0;
    $('copyBtn').disabled = blocks.length > 0;
    if (blocks.length) state = blocks[0].entry;
    const review = reviewToggle.checked || !auto || blocks.length > 0 || (weeks.length === 1 && !weeks[0].week);
    $('review').classList.toggle('hidden', !review);
    $('confirmRow').classList.toggle('hidden', !state.needsConfirm);
    drawDebug();
    renderEditor();
    renderWeekList();
    const n = weeks.length;
    const summary = `${n} week${n > 1 ? 's' : ''}: ${weeks.map(label).join(', ')}.`;
    if (blocks.length) { setStatus('Almost there — see the note above.', true); return; }
    if (review) { setStatus(`Link ready. ${summary}`); return; }
    copy(url).then((ok) => {
      if (!ok) { setStatus(`Link ready. ${summary} Press “Done” to copy it and open the calendar.`); return; }
      startCountdown(url, `Link copied. ${summary}`);
    });
  }

  // Give a moment to add another week before opening.
  function startCountdown(url, msg) {
    cancelCountdown();
    let left = 3;
    const tick = () => {
      if (left <= 0) { cancelCountdown(); goTo(url); return; }
      setStatus(`${msg} Opening in ${left}… (or add another week)`);
      left--;
    };
    tick();
    countdown = setInterval(tick, 1000);
  }
  function cancelCountdown() { if (countdown) { clearInterval(countdown); countdown = null; } }

  function renderWeekList() {
    const list = $('weekList');
    list.innerHTML = '';
    for (const w of weeks) {
      const row = document.createElement('div');
      row.className = 'weekitem' + (w === state && !$('review').classList.contains('hidden') ? ' active' : '') + (!w.week || w.needsConfirm ? ' bad' : '');
      const lab = document.createElement('span');
      lab.className = 'wlabel';
      lab.textContent = label(w);
      row.append(lab);
      if (!w.week) {
        const pick = document.createElement('input');
        pick.type = 'date';
        pick.title = 'Pick any day in this week';
        pick.addEventListener('change', () => { setWeek(w, pick.value); });
        row.append(pick);
      } else if (w.needsConfirm) {
        const m = document.createElement('span'); m.className = 'wmeta'; m.textContent = 'check times'; row.append(m);
      }
      const rev = document.createElement('button');
      rev.type = 'button'; rev.className = 'ghost'; rev.textContent = 'Review';
      rev.addEventListener('click', () => { cancelCountdown(); state = w; refresh(false); });
      const del = document.createElement('button');
      del.type = 'button'; del.className = 'ghost'; del.textContent = 'Remove'; del.setAttribute('aria-label', `Remove ${label(w)}`);
      del.addEventListener('click', () => {
        cancelCountdown();
        weeks = weeks.filter((x) => x !== w);
        if (state === w) state = weeks[0] || null;
        refresh(false);
      });
      row.append(rev, del);
      list.append(row);
    }
  }

  function setWeek(entry, value) {
    cancelCountdown();
    if (!value) { entry.week = null; }
    else {
      const [y, m, d] = value.split('-').map(Number);
      const dt = new Date(Date.UTC(y, m - 1, d));
      dt.setUTCDate(dt.getUTCDate() - dt.getUTCDay()); // snap to Sunday
      entry.week = { y: dt.getUTCFullYear(), m: dt.getUTCMonth() + 1, d: dt.getUTCDate() };
      const dup = weeks.find((w) => w !== entry && w.week && wkey(w.week) === wkey(entry.week));
      if (dup) weeks = weeks.filter((w) => w !== dup);
    }
    if (entry.result && entry.result.ok && tzShiftFor(entry) !== entry.result.tzShift) entry.result = reparse(entry, {}); // DST differs by week
    sortWeeks();
    refresh(false);
  }

  async function copy(text) {
    try { await navigator.clipboard.writeText(text); return true; } catch (_) {}
    try {
      const ta = $('link'); ta.focus(); ta.select();
      return document.execCommand('copy');
    } catch (_) { return false; }
  }

  $('copyBtn').addEventListener('click', async () => { cancelCountdown(); if (await copy($('link').value)) setStatus('Link copied.'); });
  $('openBtn').addEventListener('click', async () => { cancelCountdown(); await copy($('link').value); goTo($('link').value); });
  // Going from the maker to the calendar is instant (the calendar skips its entrance animation).
  function goTo(url) {
    try { sessionStorage.setItem('cs.fromMaker', '1'); } catch (_) {}
    location.href = url;
  }

  function resetOutput() {
    $('linkRow').classList.add('hidden');
    $('review').classList.add('hidden');
    $('warns').innerHTML = '';
  }
  function showWarnings(ws) {
    $('warns').innerHTML = '';
    for (const w of ws || []) { const d = document.createElement('div'); d.className = 'warn'; d.textContent = w; $('warns').append(d); }
  }
  const withTimeout = (p, ms) => Promise.race([p, new Promise((_, rej) => setTimeout(() => rej(new Error('timeout')), ms))]);

  // ---- Review panel (applies to `state`, the week being reviewed) ---------
  $('align').addEventListener('change', async () => {
    cancelCountdown();
    state.result = reparse(state, { forceH0: +$('align').value });
    state.confirmed = true;
    state.cacheAsked = false;
    await checkEntry(state);
    refresh(false);
  });
  $('confirmBtn').addEventListener('click', async () => {
    state.confirmed = true;
    await checkEntry(state);
    refresh(!reviewToggle.checked);
  });
  $('resetCache').addEventListener('click', async () => {
    cancelCountdown();
    try { localStorage.removeItem('cs.cache.v2'); } catch (_) {} // back to the unlocked starting list
    for (const w of weeks) { w.result = reparse(w, {}); w.confirmed = false; w.cacheAsked = false; await checkEntry(w); }
    refresh(false);
  });
  $('week').addEventListener('change', () => setWeek(state, $('week').value));
  weekendToggle.addEventListener('change', () => { if (weeks.length) { $('link').value = buildUrl(); renderEditor(); } });

  // ---- Manual edits: block off or free up time on top of what the screenshot showed ----------
  // entry.edits[d][s] is true (blocked), false (freed) or null (use the screenshot).
  const effBusy = (entry) => entry.result.busy.map((row, d) => row.map((b, s) => {
    const e = entry.edits && entry.edits[d][s];
    return e == null ? b : e;
  }));
  const ensureEdits = (entry) => entry.edits || (entry.edits = entry.result.busy.map((row) => row.map(() => null)));
  function setCell(entry, d, s, busy) {
    ensureEdits(entry)[d][s] = busy === entry.result.busy[d][s] ? null : busy;
  }
  const fmtSlot = (m) => { const h = Math.floor(m / 60); return `${((h + 11) % 12) + 1}${h < 12 ? ' AM' : ' PM'}`; };

  function renderEditor() {
    const grid = $('edGrid');
    if (!state || !state.result || !state.result.ok) { grid.innerHTML = ''; return; }
    const r = state.result, eff = effBusy(state);
    const days = weekendToggle.checked ? [0, 1, 2, 3, 4, 5, 6] : [1, 2, 3, 4, 5];
    grid.innerHTML = '';
    grid.style.gridTemplateColumns = `52px repeat(${days.length}, minmax(0, 1fr))`;
    grid.style.gridTemplateRows = `auto repeat(${r.slots}, 14px)`;
    grid.append(document.createElement('div'));
    days.forEach((d, i) => {
      const h = document.createElement('button');
      h.type = 'button';
      h.className = 'edday';
      let txt = DAYS[d];
      if (state.week) { const dt = new Date(Date.UTC(state.week.y, state.week.m - 1, state.week.d + d)); txt += ` ${dt.getUTCMonth() + 1}/${dt.getUTCDate()}`; }
      h.textContent = txt;
      h.title = 'Block or free the whole day';
      h.style.gridColumn = i + 2; h.style.gridRow = 1;
      h.addEventListener('click', () => {
        const allBusy = eff[d].every(Boolean);
        for (let s = 0; s < r.slots; s++) setCell(state, d, s, !allBusy);
        afterEdit();
      });
      grid.append(h);
    });
    for (let s = 0; s < r.slots; s++) {
      const m = r.startMin + s * 30;
      if (m % 60 === 0) {
        const l = document.createElement('div');
        l.className = 'edtime'; l.textContent = fmtSlot(m);
        l.style.gridColumn = 1; l.style.gridRow = `${s + 2} / span 2`;
        grid.append(l);
      }
      days.forEach((d, i) => {
        const c = document.createElement('div');
        const edited = state.edits && state.edits[d][s] != null;
        c.className = 'edcell ' + (eff[d][s] ? 'busy' : 'free') + (edited ? ' edited' : '') + (m % 60 === 0 ? ' hour' : '');
        c.dataset.d = d; c.dataset.s = s;
        c.style.gridColumn = i + 2; c.style.gridRow = s + 2;
        grid.append(c);
      });
    }
  }

  // Drag across cells to paint a rectangle: blocked, or freed if the drag started on a busy cell.
  let paint = null; // { d0, s0, busy, before }
  const cellAt = (ev) => { const el = document.elementFromPoint(ev.clientX, ev.clientY); return el && el.classList && el.classList.contains('edcell') ? el : null; };
  $('edGrid').addEventListener('pointerdown', (ev) => {
    const c = ev.target.closest('.edcell');
    if (!c || !state) return;
    ev.preventDefault();
    $('edGrid').setPointerCapture(ev.pointerId);
    const d = +c.dataset.d, s = +c.dataset.s;
    paint = { d0: d, s0: s, busy: !effBusy(state)[d][s], before: ensureEdits(state).map((row) => row.slice()) };
    paintTo(d, s);
  });
  $('edGrid').addEventListener('pointermove', (ev) => {
    if (!paint) return;
    const c = cellAt(ev);
    if (c) paintTo(+c.dataset.d, +c.dataset.s);
  });
  const endPaint = () => { if (paint) { paint = null; afterEdit(); } };
  $('edGrid').addEventListener('pointerup', endPaint);
  $('edGrid').addEventListener('pointercancel', endPaint);
  function paintTo(d1, s1) {
    state.edits = paint.before.map((row) => row.slice());
    const days = weekendToggle.checked ? [0, 1, 2, 3, 4, 5, 6] : [1, 2, 3, 4, 5];
    const i0 = days.indexOf(paint.d0), i1 = days.indexOf(d1);
    for (const d of days.slice(Math.min(i0, i1), Math.max(i0, i1) + 1))
      for (let s = Math.min(paint.s0, s1); s <= Math.max(paint.s0, s1); s++) setCell(state, d, s, paint.busy);
    renderEditor();
  }
  function afterEdit() {
    cancelCountdown();
    renderEditor();
    if (weeks.length) $('link').value = buildUrl();
    const n = state.edits ? state.edits.flat().filter((e) => e != null).length : 0;
    setStatus(n ? `Link updated with ${n} edited slot${n === 1 ? '' : 's'}.` : 'Link ready.');
  }
  $('edReset').addEventListener('click', () => { if (state) { state.edits = null; afterEdit(); } });

  const fmt = (m) => { m = Math.round(m); const h = Math.floor(m / 60), mm = ((m % 60) + 60) % 60; return `${((((h % 24) + 24) % 24 + 11) % 12) + 1}${mm ? ':' + String(mm).padStart(2, '0') : ''}${((h % 24) + 24) % 24 < 12 ? 'a' : 'p'}`; };

  function drawDebug() {
    const r = state.result, src = state.canvas;
    const sel = $('align');
    sel.innerHTML = '';
    for (const c of r.candidates) {
      const o = new Option(`Top line = ${fmt(c.h0 * 60)}${c.score ? ` (match ${c.score})` : ''}`, c.h0);
      if (c.h0 === r.h0) o.selected = true;
      sel.append(o);
    }
    $('week').value = state.week ? `${state.week.y}-${String(state.week.m).padStart(2, '0')}-${String(state.week.d).padStart(2, '0')}` : '';
    const nRed = loadCache().filter((c) => c.cls === CalParse.RED).length;
    $('meta').textContent = `Hour spacing ${r.hourSpacing.toFixed(1)}px · ${nRed} saved red classes · matched: ${r.matched.length ? r.matched.join(', ') : 'nothing'}`;

    const cv = $('dbg');
    cv.width = src.width; cv.height = src.height;
    const g = cv.getContext('2d');
    g.drawImage(src, 0, 0);
    g.fillStyle = 'rgba(255,255,255,0.35)';
    g.fillRect(0, 0, cv.width, cv.height);
    const sc = Math.max(1, src.width / 1400);
    // grid top
    g.fillStyle = 'rgba(140,60,220,0.25)';
    g.fillRect(0, 0, cv.width, r.gridTop);
    // hour lines with labels
    g.font = `${12 * sc}px -apple-system, system-ui, sans-serif`;
    g.lineWidth = sc;
    r.lines.forEach((y) => {
      g.strokeStyle = 'rgba(30,90,220,0.8)';
      g.beginPath(); g.moveTo(0, y); g.lineTo(cv.width, y); g.stroke();
      if (y > r.gridTop + 4) { g.fillStyle = 'rgba(30,90,220,1)'; g.fillText(fmt(r.timeAt(y)), 4 * sc, y - 3 * sc); }
    });
    // columns + resulting slots
    r.columns.forEach((c, i) => {
      g.strokeStyle = 'rgba(0,160,120,0.9)'; g.lineWidth = 2 * sc;
      g.strokeRect(c.x0 + 1, r.gridTop, c.x1 - c.x0 - 2, cv.height - r.gridTop - 1);
      const yOf = (min) => r.anchorY + ((min + (r.tzShift || 0) - r.h0 * 60) / 60) * r.hourSpacing; // slots are MT
      const bw = 10 * sc;
      for (let s = 0; s < r.slots; s++) {
        const m = r.startMin + s * 30;
        g.fillStyle = r.busy[i][s] ? 'rgba(229,83,75,0.95)' : 'rgba(63,166,107,0.95)';
        g.fillRect(c.x1 - bw - 3 * sc, yOf(m) + 1, bw, r.hourSpacing / 2 - 2);
      }
      g.fillStyle = 'rgba(229,83,75,0.25)';
      for (const [s, e] of r.busyRuns[i]) g.fillRect(c.x0 + 2, s, 6 * sc, e - s);
    });
  }

  // ---- Optional date reading (OCR of the day-name header only) -----------
  function loadScript(src, integrity) {
    return new Promise((res, rej) => {
      if (window.Tesseract) return res();
      const s = document.createElement('script');
      s.src = src; s.integrity = integrity; s.crossOrigin = 'anonymous';
      s.onload = res; s.onerror = () => rej(new Error('load failed'));
      document.head.append(s);
    });
  }

  async function readWeek(canvas, r) {
    await loadScript(TESS.src, TESS.integrity);
    const worker = await Tesseract.createWorker('eng', 1, { workerPath: TESS.workerPath, corePath: TESS.corePath, langPath: TESS.langPath });
    try {
      await worker.setParameters({ tessedit_pageseg_mode: '7' });
      const { y0, y1 } = r.headerBand;
      const found = [];
      const src = canvas.getContext('2d').getImageData(0, 0, canvas.width, canvas.height);
      for (let i = 0; i < r.columns.length; i++) {
        const c = r.columns[i];
        const w = c.x1 - c.x0, h = y1 - y0;
        const scale = Math.max(1, Math.min(4, 64 / h));
        const tmp = document.createElement('canvas');
        tmp.width = Math.round(w * scale) + 40; tmp.height = Math.round(h * scale) + 40;
        const tg = tmp.getContext('2d');
        const crop = new ImageData(w, h);
        for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
          const si = ((y0 + y) * src.width + c.x0 + x) * 4, di = (y * w + x) * 4;
          const R = src.data[si], G = src.data[si + 1], B = src.data[si + 2];
          const l = 0.299 * R + 0.587 * G + 0.114 * B;
          const redBadge = R > 180 && R - Math.max(G, B) > 80; // today's red circle
          const ink = l < 205 && !redBadge;
          const v = ink ? 0 : 255;
          crop.data[di] = crop.data[di + 1] = crop.data[di + 2] = v; crop.data[di + 3] = 255;
        }
        const cc = document.createElement('canvas'); cc.width = w; cc.height = h;
        cc.getContext('2d').putImageData(crop, 0, 0);
        tg.fillStyle = '#fff'; tg.fillRect(0, 0, tmp.width, tmp.height);
        tg.imageSmoothingEnabled = true;
        tg.drawImage(cc, 20, 20, w * scale, h * scale);
        const { data } = await worker.recognize(tmp);
        const m = data.text.toLowerCase().match(/(sun|mon|tue|wed|thu|fri|sat)[a-z]*\.?\s*(\d{1,2})\b/);
        if (m && WD.indexOf(m[1]) === i) found.push({ col: i, day: +m[2] });
      }
      return inferWeek(found);
    } finally {
      worker.terminate();
    }
  }

  // Given (column, day-of-month) pairs, find the nearest Sunday that fits them all.
  function inferWeek(found) {
    if (!found.length) return null;
    const now = new Date();
    const votes = new Map();
    for (const { col, day } of found) {
      for (let off = -6; off <= 12; off++) {
        const dt = new Date(Date.UTC(now.getFullYear(), now.getMonth() + off, day));
        if (dt.getUTCDate() !== day || dt.getUTCDay() !== col) continue;
        const sun = dt.getTime() - col * 86400000;
        votes.set(sun, (votes.get(sun) || 0) + 1);
      }
    }
    let best = null;
    for (const [sun, n] of votes) {
      if (!best || n > best.n || (n === best.n && Math.abs(sun - now) < Math.abs(best.sun - now))) best = { sun, n };
    }
    if (!best) return null;
    const s = new Date(best.sun);
    return { y: s.getUTCFullYear(), m: s.getUTCMonth() + 1, d: s.getUTCDate() };
  }
})();
