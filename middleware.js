// Password gate for the whole site (pages + data). Fails closed.
const COOKIE = 'dash_auth';
const MAX_AGE = 2592000;
const enc = new TextEncoder();

async function hmac(secret, msg) {
  const key = await crypto.subtle.importKey('raw', enc.encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  return new Uint8Array(await crypto.subtle.sign('HMAC', key, enc.encode(msg)));
}
function toHex(b) { return Array.from(b, (x) => x.toString(16).padStart(2, '0')).join(''); }
function safeEqual(a, b) {
  if (a.length !== b.length) return false;
  let d = 0;
  for (let i = 0; i < a.length; i++) d |= a[i] ^ b[i];
  return d === 0;
}
async function makeToken(secret) {
  const exp = Math.floor(Date.now() / 1000) + MAX_AGE;
  return exp + '.' + toHex(await hmac(secret, 'session:' + exp));
}
async function validToken(secret, token) {
  if (!token) return false;
  const i = token.indexOf('.');
  if (i < 1) return false;
  const exp = token.slice(0, i);
  if (!/^\d+$/.test(exp) || Number(exp) < Date.now() / 1000) return false;
  const want = await hmac(secret, 'session:' + exp);
  return safeEqual(enc.encode(toHex(want)), enc.encode(token.slice(i + 1)));
}
function getCookie(request, name) {
  const raw = request.headers.get('cookie') || '';
  for (const part of raw.split(';')) {
    const p = part.trim();
    if (p.startsWith(name + '=')) return p.slice(name.length + 1);
  }
  return '';
}
const NOSTORE = { 'Cache-Control': 'no-store, private' };

function loginPage(error) {
  const msg = error ? '<p class="err">Incorrect password</p>' : '';
  const html = '<!doctype html><html lang="en"><head><meta charset="utf-8">' +
    '<meta name="viewport" content="width=device-width,initial-scale=1,viewport-fit=cover">' +
    '<meta name="robots" content="noindex,nofollow"><meta name="theme-color" content="#000000">' +
    '<title>Portfolio</title><style>' +
    '*{box-sizing:border-box}html,body{height:100%;margin:0}' +
    'body{background:#000;color:#fff;font-family:-apple-system,BlinkMacSystemFont,"SF Pro Text","Helvetica Neue",Arial,sans-serif;display:flex;align-items:center;justify-content:center;padding:24px}' +
    'form{width:100%;max-width:340px;background:#1c1c1e;border-radius:16px;padding:28px 22px;box-shadow:0 8px 30px rgba(0,0,0,.5)}' +
    'h1{font-size:22px;font-weight:700;margin:0 0 4px}p.sub{color:#8e8e93;font-size:14px;margin:0 0 20px}' +
    'input{width:100%;background:#2c2c2e;border:1px solid #3a3a3c;border-radius:10px;color:#fff;font-size:17px;padding:13px 14px;outline:none}' +
    'input:focus{border-color:#30d158}' +
    'button{width:100%;margin-top:14px;background:#30d158;color:#000;border:0;border-radius:10px;font-size:17px;font-weight:600;padding:13px;cursor:pointer}' +
    'button:active{opacity:.8}.err{color:#ff453a;font-size:14px;margin:10px 0 0}' +
    '</style></head><body>' +
    '<form method="POST" action="/__auth/login"><h1>Portfolio</h1><p class="sub">Enter your password to continue.</p>' +
    '<input type="password" name="password" placeholder="Password" autocomplete="current-password" autofocus required>' +
    msg + '<button type="submit">Unlock</button></form></body></html>';
  return new Response(html, { status: 401, headers: { 'Content-Type': 'text/html; charset=utf-8', ...NOSTORE } });
}

export default async function middleware(request) {
  const secret = process.env.DASHBOARD_PASSWORD;
  if (!secret) {
    return new Response('Service unavailable', { status: 503, headers: NOSTORE });
  }
  const url = new URL(request.url);
  const path = url.pathname;

  if (path === '/__auth/login') {
    if (request.method !== 'POST') return Response.redirect(new URL('/', url), 303);
    let supplied = '';
    try {
      const form = new URLSearchParams(await request.text());
      supplied = form.get('password') || '';
    } catch (e) { supplied = ''; }
    const a = await hmac(secret, 'login:' + supplied);
    const b = await hmac(secret, 'login:' + secret);
    if (!safeEqual(a, b)) return loginPage(true);
    const token = await makeToken(secret);
    return new Response(null, {
      status: 303,
      headers: {
        Location: '/',
        'Set-Cookie': COOKIE + '=' + token + '; HttpOnly; Secure; SameSite=Lax; Path=/; Max-Age=' + MAX_AGE,
        ...NOSTORE,
      },
    });
  }

  if (path === '/__auth/logout') {
    return new Response(null, {
      status: 303,
      headers: {
        Location: '/',
        'Set-Cookie': COOKIE + '=; HttpOnly; Secure; SameSite=Lax; Path=/; Max-Age=0',
        ...NOSTORE,
      },
    });
  }

  if (await validToken(secret, getCookie(request, COOKIE))) {
    return new Response(null, { headers: { 'x-middleware-next': '1' } });
  }

  const accept = request.headers.get('accept') || '';
  const isDoc = request.method === 'GET' && accept.includes('text/html') &&
    !path.startsWith('/data/') && path !== '/sw.js' && !accept.includes('application/json');
  if (isDoc) return loginPage(false);
  return new Response('Unauthorized', { status: 401, headers: { 'Content-Type': 'text/plain', ...NOSTORE } });
}

export const config = { matcher: '/(.*)' };
