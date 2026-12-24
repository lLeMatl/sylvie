const PLACEHOLDER = '0:relay';
const responseHeaders = { 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' };

function answer(status, message) {
  return new Response(JSON.stringify({ ok: false, description: message }), {
    status, headers: { ...responseHeaders, 'Content-Type': 'application/json' },
  });
}

async function authorized(header, expected) {
  if (!expected || expected.length < 32 || !header?.startsWith('Bearer ')) return false;
  const enc = new TextEncoder();
  const [a, b] = await Promise.all([
    crypto.subtle.digest('SHA-256', enc.encode(header.slice(7))),
    crypto.subtle.digest('SHA-256', enc.encode(expected)),
  ]);
  const x = new Uint8Array(a), y = new Uint8Array(b);
  let diff = 0;
  for (let i = 0; i < x.length; i++) diff |= x[i] ^ y[i];
  return diff === 0;
}

function targetPath(pathname, token) {
  try {
    const segments = pathname.slice(1).split('/').map(decodeURIComponent);
    if (segments.some(s => !s || s === '.' || s === '..' || /[\/\\\x00-\x1f\x7f]/.test(s))) return null;
    if (segments.length === 2 && segments[0] === `bot${PLACEHOLDER}` && /^[A-Za-z][A-Za-z0-9]{0,63}$/.test(segments[1])) {
      return { path: `/bot${token}/${segments[1]}`, method: segments[1] };
    }
    if (segments.length >= 3 && segments[0] === 'file' && segments[1] === `bot${PLACEHOLDER}`) {
      return { path: `/file/bot${token}/${segments.slice(2).map(encodeURIComponent).join('/')}`, method: null };
    }
    return null;
  } catch { return null; }
}

export async function handle(request, env, upstreamFetch = fetch) {
  const url = new URL(request.url);
  if (url.pathname === '/health' && request.method === 'GET') {
    return new Response('{"ok":true}', { headers: { ...responseHeaders, 'Content-Type': 'application/json' } });
  }
  if (!await authorized(request.headers.get('Authorization'), env.RELAY_SECRET)) return answer(401, 'Unauthorized');
  if (!env.TELEGRAM_BOT_TOKEN || !/^\d+:[A-Za-z0-9_-]+$/.test(env.TELEGRAM_BOT_TOKEN)) return answer(503, 'Relay not configured');
  const ready = url.pathname === '/ready' && request.method === 'GET';
  const target = ready ? { path: `/bot${env.TELEGRAM_BOT_TOKEN}/getMe`, method: 'getMe' } : targetPath(url.pathname, env.TELEGRAM_BOT_TOKEN);
  if (!target) return answer(404, 'Not found');
  if (!['GET', 'POST'].includes(request.method) || (target.method === null && request.method !== 'GET')) return answer(405, 'Method not allowed');
  if (target.method === null && url.search) return answer(400, 'Invalid file request');
  const headers = new Headers();
  for (const name of ['content-type', 'accept', 'accept-language']) {
    if (request.headers.has(name)) headers.set(name, request.headers.get(name));
  }
  const targetUrl = `https://api.telegram.org${target.path}${ready ? '' : url.search}`;
  try {
    const options = { method: request.method, headers, redirect: 'manual', signal: AbortSignal.timeout(target.method === 'getUpdates' ? 70000 : 180000) };
    if (request.method === 'POST') options.body = request.body;
    const upstream = await upstreamFetch(targetUrl, options);
    if (upstream.status >= 300 && upstream.status < 400) return answer(502, 'Unexpected upstream redirect');
    if (ready) {
      // Discard bot details and any upstream error body.
      if (!upstream.ok || !(await upstream.json()).ok) return answer(502, 'Telegram unavailable');
      return new Response('{"ok":true}', { headers: { ...responseHeaders, 'Content-Type': 'application/json' } });
    }
    const out = new Headers(responseHeaders);
    for (const name of ['content-type', 'retry-after', 'content-disposition']) {
      if (upstream.headers.has(name)) out.set(name, upstream.headers.get(name));
    }
    return new Response(upstream.body, { status: upstream.status, headers: out });
  } catch {
    // Neither errors nor upstream URLs are logged: those URLs contain the bot token.
    return answer(502, 'Telegram upstream unavailable');
  }
}

export default { fetch: (request, env) => handle(request, env) };
