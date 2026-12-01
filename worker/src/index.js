// Request relay: receives "request a time" submissions from the calendar page and forwards them to
// ntfy. The ntfy topic (and optional access token) are Worker secrets, so they never appear in the
// public site or repo, and visitors' names and contact details can't be read by anyone else.
//
// Secrets:  NTFY_TOPIC (required), NTFY_TOKEN (optional, for a reserved/protected topic)
// Vars:     SITE_ORIGIN, SITE_PATH (see wrangler.jsonc)

const LIMITS = { name: 120, contact: 120, note: 300, when: 200, theirs: 200 };

export default {
  async fetch(request, env) {
    const origin = request.headers.get('Origin') || '';
    const allowed = origin === env.SITE_ORIGIN;
    const cors = {
      'Access-Control-Allow-Origin': env.SITE_ORIGIN,
      'Access-Control-Allow-Methods': 'POST, OPTIONS',
      'Access-Control-Allow-Headers': 'Content-Type',
      'Access-Control-Max-Age': '86400',
      Vary: 'Origin',
    };
    const reply = (status, body) => new Response(JSON.stringify(body), { status, headers: { ...cors, 'Content-Type': 'application/json' } });

    if (request.method === 'OPTIONS') return new Response(null, { status: allowed ? 204 : 403, headers: cors });
    if (request.method !== 'POST' || new URL(request.url).pathname !== '/request') return reply(404, { error: 'not found' });
    if (!allowed) return reply(403, { error: 'origin not allowed' });
    if (!env.NTFY_TOPIC) return reply(500, { error: 'relay not configured' });

    // Generous per-visitor limit (enough to request several times), just to stop floods.
    if (env.LIMITER) {
      const ip = request.headers.get('CF-Connecting-IP') || 'unknown';
      const { success } = await env.LIMITER.limit({ key: ip });
      if (!success) return reply(429, { error: 'too many requests, try again in a minute' });
    }

    let body;
    try {
      if ((request.headers.get('Content-Length') | 0) > 4096) throw new Error('too large');
      body = JSON.parse(await request.text());
    } catch {
      return reply(400, { error: 'bad request' });
    }
    const f = {};
    for (const [k, max] of Object.entries(LIMITS)) {
      const v = typeof body[k] === 'string' ? body[k].replace(/[\u0000-\u0009\u000B-\u001F\u007F]/g, '').trim() : '';
      if (v.length > max) return reply(400, { error: `${k} is too long` });
      f[k] = v;
    }
    if (!f.name || !f.when) return reply(400, { error: 'name and time are required' });

    // Tapping the notification may only open this site's own calendar links.
    const base = env.SITE_ORIGIN + env.SITE_PATH;
    const link = typeof body.link === 'string' && body.link.length < 4200 && body.link.startsWith(base + '#') && /^#[A-Za-z0-9_-]+$/.test(body.link.slice(base.length))
      ? body.link : base;

    const message = `${f.name}${f.contact ? ` (${f.contact})` : ''} requested ${f.when}${f.theirs ? `\n(${f.theirs} for them)` : ''}${f.note ? `\n\n“${f.note}”` : ''}`;
    const headers = { 'Content-Type': 'application/json' };
    if (env.NTFY_TOKEN) headers.Authorization = `Bearer ${env.NTFY_TOKEN}`;
    const res = await fetch(env.NTFY_SERVER || 'https://ntfy.sh', {
      method: 'POST',
      headers,
      body: JSON.stringify({ topic: env.NTFY_TOPIC, title: `Time request from ${f.name}`, message, tags: ['calendar'], click: link }),
    });
    if (!res.ok) { console.log('ntfy error', res.status, (await res.text()).slice(0, 300)); return reply(502, { error: 'notification service error', status: res.status }); }
    return reply(200, { ok: true });
  },
};
