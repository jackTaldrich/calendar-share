// Request relay: receives "request a time" submissions from the calendar page and forwards them to
// Jack's Telegram as a bot message. The bot token and chat id are Worker secrets, so they never
// appear in the public site or repo, and visitors' names and contact details can't be read by anyone else.
//
// The message's "Add to Calendar" button opens GET /event.ics on this Worker, which returns the
// requested meeting as a calendar file (iOS offers to add it to Apple Calendar). The event details
// travel in the link itself, signed with an HMAC so the endpoint can't be used to make arbitrary files.
//
// Secrets:  TELEGRAM_BOT_TOKEN, TELEGRAM_CHAT_ID (both required; the bot token also keys the HMAC)
// Vars:     SITE_ORIGIN, SITE_PATH (see wrangler.jsonc)

const LIMITS = { name: 120, contact: 120, note: 300, when: 200, theirs: 200 };
const MAX_EVENT_MS = 24 * 60 * 60 * 1000;

const enc = new TextEncoder();
const b64url = (bytes) => btoa(String.fromCharCode(...bytes)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
const unb64url = (s) => Uint8Array.from(atob(s.replace(/-/g, '+').replace(/_/g, '/')), (c) => c.charCodeAt(0));

async function sign(secret, data) {
  const key = await crypto.subtle.importKey('raw', enc.encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  return b64url(new Uint8Array(await crypto.subtle.sign('HMAC', key, enc.encode(data))));
}

// RFC 5545 text escaping and line folding (75 octets per line).
const icsText = (s) => s.replace(/\\/g, '\\\\').replace(/;/g, '\\;').replace(/,/g, '\\,').replace(/\r?\n/g, '\\n');
const icsTime = (ms) => new Date(ms).toISOString().replace(/[-:]/g, '').replace(/\.\d{3}/, '');
function fold(line) {
  const out = [];
  let cur = '', len = 0;
  for (const ch of line) {
    const n = enc.encode(ch).length;
    if (len + n > (out.length ? 74 : 75)) { out.push(cur); cur = ''; len = 0; }
    cur += ch; len += n;
  }
  out.push(cur);
  return out.join('\r\n ');
}

function buildIcs(ev, uid, siteUrl) {
  const desc = [ev.c && `Contact: ${ev.c}`, ev.o && `“${ev.o}”`, 'Requested through Calendar Share'].filter(Boolean).join('\n');
  return [
    'BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//calendar-share//relay//EN', 'CALSCALE:GREGORIAN', 'METHOD:PUBLISH',
    'BEGIN:VEVENT',
    `UID:${uid}@calendar-share`,
    `DTSTAMP:${icsTime(Date.now())}`,
    `DTSTART:${icsTime(ev.s)}`,
    `DTEND:${icsTime(ev.e)}`,
    `SUMMARY:${icsText(`Meeting with ${ev.n}`)}`,
    `DESCRIPTION:${icsText(desc)}`,
    `URL:${siteUrl}`,
    'END:VEVENT', 'END:VCALENDAR', '',
  ].map(fold).join('\r\n');
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);

    if (request.method === 'GET' && url.pathname === '/event.ics') {
      const d = url.searchParams.get('d') || '', sig = url.searchParams.get('s') || '';
      if (!env.TELEGRAM_BOT_TOKEN || !d || d.length > 2000 || sig !== await sign(env.TELEGRAM_BOT_TOKEN, d)) {
        return new Response('Invalid or expired link.', { status: 404 });
      }
      const ev = JSON.parse(new TextDecoder().decode(unb64url(d)));
      return new Response(buildIcs(ev, sig.slice(0, 22), env.SITE_ORIGIN + env.SITE_PATH), {
        headers: { 'Content-Type': 'text/calendar; charset=utf-8', 'Content-Disposition': 'inline; filename="meeting.ics"', 'Cache-Control': 'private, no-store' },
      });
    }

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
    if (request.method !== 'POST' || url.pathname !== '/request') return reply(404, { error: 'not found' });
    if (!allowed) return reply(403, { error: 'origin not allowed' });
    if (!env.TELEGRAM_BOT_TOKEN || !env.TELEGRAM_CHAT_ID) return reply(500, { error: 'relay not configured' });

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

    // Exact start/end (epoch ms) for the calendar file. Pages loaded before this was added don't send them;
    // those messages just go out without the button.
    const { start, end } = body;
    const hasTimes = Number.isSafeInteger(start) && Number.isSafeInteger(end) && end > start && end - start <= MAX_EVENT_MS;
    let button;
    if (hasTimes) {
      const d = b64url(enc.encode(JSON.stringify({ s: start, e: end, n: f.name, c: f.contact, o: f.note })));
      const s = await sign(env.TELEGRAM_BOT_TOKEN, d);
      button = { text: 'Add to Calendar', url: `${url.origin}/event.ics?d=${d}&s=${s}` };
    }

    const text = `📅 Time request from ${f.name}\n\n${f.name}${f.contact ? ` (${f.contact})` : ''} requested ${f.when}${f.theirs ? `\n(${f.theirs} for them)` : ''}${f.note ? `\n\n“${f.note}”` : ''}`;
    const send = (withButton) => fetch(`https://api.telegram.org/bot${env.TELEGRAM_BOT_TOKEN}/sendMessage`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        chat_id: env.TELEGRAM_CHAT_ID,
        text, // plain text, no parse_mode, so visitor input can't break formatting
        link_preview_options: { is_disabled: true },
        ...(withButton ? { reply_markup: { inline_keyboard: [[button]] } } : {}),
      }),
      signal: AbortSignal.timeout(10000), // don't leave the visitor waiting if Telegram hangs
    });
    let res;
    try {
      res = await send(!!button);
      // If Telegram ever rejects the button, still deliver the request without it.
      if (button && res.status === 400) { console.log('telegram 400 with button', (await res.text()).slice(0, 300)); res = await send(false); }
    } catch (err) {
      console.log('telegram unreachable', String(err));
      return reply(504, { error: 'notification service timed out' });
    }
    if (!res.ok) { console.log('telegram error', res.status, (await res.text()).slice(0, 300)); return reply(502, { error: 'notification service error', status: res.status }); }
    return reply(200, { ok: true });
  },
};
