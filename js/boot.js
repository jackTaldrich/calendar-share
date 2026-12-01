// Runs first, in <head>. Picks the page mode and refuses to run inside another site's frame.
(function () {
  if (window.top !== window.self) {
    // Clickjacking guard (GitHub Pages can't send X-Frame-Options / frame-ancestors headers).
    document.documentElement.style.display = 'none';
    try { window.top.location = window.self.location.href; } catch (_) {}
    return;
  }
  document.documentElement.dataset.mode = location.hash.length > 1 ? 'view' : 'make';
  // Coming straight from the link maker: show the calendar instantly (no entrance animation).
  try { if (sessionStorage.getItem('cs.fromMaker')) { sessionStorage.removeItem('cs.fromMaker'); document.documentElement.dataset.noenter = ''; } } catch (_) {}
  window.addEventListener('hashchange', () => location.reload());
})();
