// Sleek City Online - accounts, cloud saves, server-authoritative wallet, developer mode (Cloudflare Worker + D1).
// Money is stored as INTEGER CENTS (1 currency = 100 cents) so there are never floating-point errors.
// Nothing here trusts the client for balances: prices, rewards and ownership are all decided in this file.
import { CARS } from './cars.js';

const enc = new TextEncoder();
const JSONH = { 'content-type': 'application/json', 'cache-control': 'no-store' };
const out = (o, status = 200, extra = {}) => new Response(JSON.stringify(o), { status, headers: { ...JSONH, ...extra } });
const err = (code, status = 400, msg = '') => out({ error: code, message: msg }, status);
const MODP = { pri: 25000, sec: 20000, rim: 15000, plate: 10000 };           // cents
const FUEL = { petrol: 89, diesel: 82, ev: 35 };                              // cents per unit
const RESERVED = /^(admin|administrator|moderator|mod|staff|support|system|server|developer|dev|owner|official|sleekcity|sleekop|root|null|undefined|guest)$/i;
export const fmtMoney = c => (c / 100).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });

// ---------------------------------------------------------------- schema (repeatable: CREATE ... IF NOT EXISTS, runs once per Worker start)
const SCHEMA = [
  `CREATE TABLE IF NOT EXISTS users (id TEXT PRIMARY KEY, username TEXT NOT NULL, username_lc TEXT NOT NULL UNIQUE, email TEXT, email_lc TEXT UNIQUE, pass_hash TEXT, pass_salt TEXT, type TEXT NOT NULL DEFAULT 'guest', role TEXT NOT NULL DEFAULT 'player', badge TEXT, created_at INTEGER NOT NULL, last_name_change INTEGER NOT NULL DEFAULT 0)`,
  `CREATE TABLE IF NOT EXISTS identities (provider TEXT NOT NULL, subject TEXT NOT NULL, user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE, PRIMARY KEY (provider, subject))`,
  `CREATE TABLE IF NOT EXISTS sessions (token_hash TEXT PRIMARY KEY, user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE, expires_at INTEGER NOT NULL, dev_until INTEGER NOT NULL DEFAULT 0, created_at INTEGER NOT NULL)`,
  `CREATE INDEX IF NOT EXISTS idx_sessions_user ON sessions(user_id)`,
  `CREATE TABLE IF NOT EXISTS wallets (user_id TEXT PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE, cents INTEGER NOT NULL DEFAULT 0 CHECK (cents >= 0), last_tick INTEGER NOT NULL DEFAULT 0, last_seq INTEGER NOT NULL DEFAULT 0)`,
  `CREATE TABLE IF NOT EXISTS profiles (user_id TEXT PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE, data TEXT NOT NULL DEFAULT '{}', version INTEGER NOT NULL DEFAULT 0, updated_at INTEGER NOT NULL DEFAULT 0)`,
  `CREATE TABLE IF NOT EXISTS vehicles (user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE, car_id INTEGER NOT NULL, ref TEXT, acquired_at INTEGER NOT NULL, PRIMARY KEY (user_id, car_id))`,
  `CREATE TABLE IF NOT EXISTS vehicle_mods (user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE, car_id INTEGER NOT NULL, pri INTEGER, sec INTEGER, rim INTEGER, plate TEXT NOT NULL DEFAULT '', PRIMARY KEY (user_id, car_id))`,
  `CREATE TABLE IF NOT EXISTS transactions (id TEXT PRIMARY KEY, user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE, kind TEXT NOT NULL, amount_cents INTEGER NOT NULL, balance_after INTEGER, ref TEXT UNIQUE, created_at INTEGER NOT NULL)`,
  `CREATE INDEX IF NOT EXISTS idx_tx_user ON transactions(user_id, created_at)`,
  `CREATE TABLE IF NOT EXISTS stats (user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE, k TEXT NOT NULL, v INTEGER NOT NULL DEFAULT 0, PRIMARY KEY (user_id, k))`,
  `CREATE TABLE IF NOT EXISTS achievements (user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE, key TEXT NOT NULL, unlocked_at INTEGER NOT NULL, PRIMARY KEY (user_id, key))`,
  `CREATE TABLE IF NOT EXISTS badges (user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE, key TEXT NOT NULL, unlocked_at INTEGER NOT NULL, PRIMARY KEY (user_id, key))`,
  `CREATE TABLE IF NOT EXISTS developer_records (user_id TEXT PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE, reward_claimed_at INTEGER)`,
  `CREATE TABLE IF NOT EXISTS developer_gifts (id TEXT PRIMARY KEY, developer_id TEXT NOT NULL, recipient_id TEXT NOT NULL, car_id INTEGER NOT NULL, created_at INTEGER NOT NULL)`,
  `CREATE TABLE IF NOT EXISTS rate_limits (k TEXT PRIMARY KEY, n INTEGER NOT NULL, reset_at INTEGER NOT NULL)`,
  `CREATE TABLE IF NOT EXISTS resets (token_hash TEXT PRIMARY KEY, user_id TEXT NOT NULL, expires_at INTEGER NOT NULL)`,
];
let schemaReady = null;
export function ensureSchema(env) { if (!schemaReady) schemaReady = env.DB.batch(SCHEMA.map(s => env.DB.prepare(s))).catch(e => { schemaReady = null; throw e; }); return schemaReady; }

// ---------------------------------------------------------------- helpers
const hex = b => [...new Uint8Array(b)].map(x => x.toString(16).padStart(2, '0')).join('');
const b64u = b => btoa(String.fromCharCode(...new Uint8Array(b))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
const rnd = n => crypto.getRandomValues(new Uint8Array(n));
const sha = async s => hex(await crypto.subtle.digest('SHA-256', enc.encode(s)));
async function safeEq(a, b) { const x = new Uint8Array(await crypto.subtle.digest('SHA-256', enc.encode(String(a)))), y = new Uint8Array(await crypto.subtle.digest('SHA-256', enc.encode(String(b)))); let d = 0; for (let i = 0; i < x.length; i++) d |= x[i] ^ y[i]; return d === 0; }
async function hashPw(pw, saltHex) {
  const salt = saltHex ? Uint8Array.from(saltHex.match(/../g).map(h => parseInt(h, 16))) : rnd(16);
  const key = await crypto.subtle.importKey('raw', enc.encode(pw), 'PBKDF2', false, ['deriveBits']);
  const bits = await crypto.subtle.deriveBits({ name: 'PBKDF2', hash: 'SHA-256', salt, iterations: 100000 }, key, 256);
  return { hash: hex(bits), salt: hex(salt) };
}
const cookie = (req, name) => { const m = (req.headers.get('cookie') || '').match(new RegExp('(?:^|; )' + name + '=([^;]*)')); return m ? decodeURIComponent(m[1]) : null; };
const setCookie = (url, name, v, maxAge) => `${name}=${encodeURIComponent(v)}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${maxAge}` + (url.protocol === 'https:' ? '; Secure' : '');
async function rate(env, key, max, windowSec) {
  const now = Date.now(), r = await env.DB.prepare('SELECT n, reset_at FROM rate_limits WHERE k=?').bind(key).first();
  if (!r || r.reset_at < now) { await env.DB.prepare('INSERT OR REPLACE INTO rate_limits(k,n,reset_at) VALUES(?,?,?)').bind(key, 1, now + windowSec * 1000).run(); return true; }
  if (r.n >= max) return false; await env.DB.prepare('UPDATE rate_limits SET n=n+1 WHERE k=?').bind(key).run(); return true;
}
const clientIp = req => req.headers.get('cf-connecting-ip') || 'local';
const newId = p => p + '_' + hex(rnd(8));
const cleanUser = u => String(u || '').trim();
const validUser = u => /^[A-Za-z0-9_]{3,16}$/.test(u) && !RESERVED.test(u);

export async function sessionUser(env, request) {
  if (!env.DB) return null; await ensureSchema(env);
  const tok = cookie(request, 'sc_session'); if (!tok) return null;
  const row = await env.DB.prepare('SELECT s.token_hash, s.dev_until, u.* FROM sessions s JOIN users u ON u.id = s.user_id WHERE s.token_hash=? AND s.expires_at>?').bind(await sha(tok), Date.now()).first();
  if (!row) return null;
  return { user: row, dev: row.dev_until > Date.now() && !!env.DEVELOPER_USER_ID && row.id === env.DEVELOPER_USER_ID, th: row.token_hash };
}
async function startSession(env, url, uid) {
  const tok = b64u(rnd(32)), now = Date.now();
  await env.DB.prepare('INSERT INTO sessions(token_hash,user_id,expires_at,created_at) VALUES(?,?,?,?)').bind(await sha(tok), uid, now + 30 * 86400e3, now).run();
  return setCookie(url, 'sc_session', tok, 30 * 86400);
}
async function newUserRows(env, { id, username, email, hash, salt, type }) {
  const now = Date.now();
  return [
    env.DB.prepare('INSERT INTO users(id,username,username_lc,email,email_lc,pass_hash,pass_salt,type,role,created_at) VALUES(?,?,?,?,?,?,?,?,?,?)').bind(id, username, username.toLowerCase(), email || null, email ? email.toLowerCase() : null, hash || null, salt || null, type, 'player', now),
    env.DB.prepare('INSERT INTO wallets(user_id,cents) VALUES(?,0)').bind(id),
    env.DB.prepare('INSERT INTO profiles(user_id) VALUES(?)').bind(id),
    env.DB.prepare('INSERT INTO vehicles(user_id,car_id,ref,acquired_at) VALUES(?,0,?,?)').bind(id, 'starter', now),   // everybody starts with the Sleek City hatchback
  ];
}
async function uniqueGuestName(env) { for (let i = 0; i < 8; i++) { const n = 'Guest_' + b64u(rnd(4)).replace(/[-_]/g, 'x').slice(0, 5); if (!(await env.DB.prepare('SELECT 1 FROM users WHERE username_lc=?').bind(n.toLowerCase()).first())) return n; } return 'Guest_' + Date.now().toString(36); }

// ---------------------------------------------------------------- full player state sent to the game
async function state(env, user, sess) {
  const uid = user.id;
  const [w, v, m, a, b, p, st] = await env.DB.batch([
    env.DB.prepare('SELECT cents FROM wallets WHERE user_id=?').bind(uid), env.DB.prepare('SELECT car_id FROM vehicles WHERE user_id=? ORDER BY car_id').bind(uid),
    env.DB.prepare('SELECT car_id,pri,sec,rim,plate FROM vehicle_mods WHERE user_id=?').bind(uid), env.DB.prepare('SELECT key,unlocked_at FROM achievements WHERE user_id=?').bind(uid),
    env.DB.prepare('SELECT key FROM badges WHERE user_id=?').bind(uid), env.DB.prepare('SELECT data,version FROM profiles WHERE user_id=?').bind(uid), env.DB.prepare('SELECT k,v FROM stats WHERE user_id=?').bind(uid)]);
  const mods = {}; for (const r of m.results) mods[r.car_id] = { pri: r.pri, sec: r.sec, rim: r.rim, plate: r.plate || '' };
  const cents = w.results[0] ? w.results[0].cents : 0, stats = {}; for (const r of st.results) stats[r.k] = r.v;
  return { user: { id: uid, username: user.username, type: user.type, role: user.role, badge: user.badge || null, email: user.email || null },
    isDeveloperAccount: !!env.DEVELOPER_USER_ID && uid === env.DEVELOPER_USER_ID, devActive: !!(sess && sess.dev),
    wallet: cents, walletText: fmtMoney(cents), owned: v.results.map(r => r.car_id), mods, achievements: a.results.map(r => r.key), badges: b.results.map(r => r.key),
    stats, profile: { data: JSON.parse(p.results[0] ? p.results[0].data : '{}'), version: p.results[0] ? p.results[0].version : 0 } };
}

// ---------------------------------------------------------------- achievements + badges (decided from server data only)
export const ACH = {
  first_car: { name: 'First Ride', desc: 'Buy your first car', badge: '\u{1F698}' },
  collector5: { name: 'Collector', desc: 'Own 5 vehicles', badge: '\u{1F3C1}' },
  all_cars: { name: 'Full Garage', desc: 'Own every vehicle', badge: '\u{1F451}' },
  custom_full: { name: 'Fully Customised', desc: 'Set primary, secondary, rim colour and a plate on one car', badge: '\u{1F3A8}' },
  earn_10k: { name: 'Getting Paid', desc: 'Earn 10,000.00 in total', badge: '\u{1F4B5}' },
  spend_100k: { name: 'Big Spender', desc: 'Spend 100,000.00 in total', badge: '\u{1F4B8}' },
  earn_1m: { name: 'Millionaire', desc: 'Earn 1,000,000.00 in total', badge: '\u{1F48E}' },
  job_value_50k: { name: 'Delivery Pro', desc: 'Deliver goods worth 50,000.00', badge: '\u{1F4E6}' },
};
async function checkAch(env, uid) {
  const [v, m, s, a] = await env.DB.batch([env.DB.prepare('SELECT COUNT(*) c FROM vehicles WHERE user_id=?').bind(uid), env.DB.prepare('SELECT COUNT(*) c FROM vehicle_mods WHERE user_id=? AND pri IS NOT NULL AND sec IS NOT NULL AND rim IS NOT NULL AND plate<>\'\'').bind(uid), env.DB.prepare('SELECT k,v FROM stats WHERE user_id=?').bind(uid), env.DB.prepare('SELECT key FROM achievements WHERE user_id=?').bind(uid)]);
  const st = {}; for (const r of s.results) st[r.k] = r.v; const have = new Set(a.results.map(r => r.key)), cars = v.results[0].c, want = [];
  if (cars >= 2) want.push('first_car'); if (cars >= 5) want.push('collector5'); if (cars >= CARS.length) want.push('all_cars'); if (m.results[0].c > 0) want.push('custom_full');
  if ((st.earned || 0) >= 1000000) want.push('earn_10k'); if ((st.spent || 0) >= 10000000) want.push('spend_100k'); if ((st.earned || 0) >= 100000000) want.push('earn_1m'); if ((st.job_value || 0) >= 5000000) want.push('job_value_50k');
  const fresh = want.filter(k => !have.has(k)); if (!fresh.length) return [];
  const now = Date.now(); await env.DB.batch(fresh.flatMap(k => [env.DB.prepare('INSERT OR IGNORE INTO achievements(user_id,key,unlocked_at) VALUES(?,?,?)').bind(uid, k, now), env.DB.prepare('INSERT OR IGNORE INTO badges(user_id,key,unlocked_at) VALUES(?,?,?)').bind(uid, k, now)]));
  return fresh;
}

// ---------------------------------------------------------------- money: every change is one atomic batch, guarded so it can never run twice or overdraw
const bump = (env, uid, k, v) => env.DB.prepare('INSERT INTO stats(user_id,k,v) VALUES(?,?,?) ON CONFLICT(user_id,k) DO UPDATE SET v=v+excluded.v').bind(uid, k, v);
/** credit: idempotent by ref (a repeated ref changes nothing) */
export async function creditUser(env, uid, cents, kind, ref, statKey = 'earned') {
  if (!env.DB || !uid || !(cents > 0)) return null; await ensureSchema(env);
  const txid = newId('tx'), now = Date.now();
  const r = await env.DB.batch([
    env.DB.prepare('INSERT OR IGNORE INTO transactions(id,user_id,kind,amount_cents,ref,created_at) VALUES(?,?,?,?,?,?)').bind(txid, uid, kind, cents, ref, now),
    env.DB.prepare('UPDATE wallets SET cents=cents+? WHERE user_id=? AND EXISTS(SELECT 1 FROM transactions WHERE id=?)').bind(cents, uid, txid),
    env.DB.prepare('UPDATE transactions SET balance_after=(SELECT cents FROM wallets WHERE user_id=?) WHERE id=?').bind(uid, txid),
    env.DB.prepare('INSERT INTO stats(user_id,k,v) SELECT ?,?,? WHERE EXISTS(SELECT 1 FROM transactions WHERE id=?) ON CONFLICT(user_id,k) DO UPDATE SET v=v+excluded.v').bind(uid, statKey, cents, txid)]);
  if (!r[0].meta.changes) return null;   // duplicate ref: nothing happened
  if (kind === 'job') await bump(env, uid, 'job_value', cents).run();
  await checkAch(env, uid); const w = await env.DB.prepare('SELECT cents FROM wallets WHERE user_id=?').bind(uid).first(); return w ? w.cents : null;
}
/** spend: charges only if the balance covers it; effect statements run in the same batch and only if the charge happened */
async function spendUser(env, uid, cents, kind, ref, effects) {
  const txid = newId('tx'), now = Date.now(), g = 'EXISTS(SELECT 1 FROM transactions WHERE id=?)';
  const stmts = [
    env.DB.prepare('INSERT INTO transactions(id,user_id,kind,amount_cents,ref,created_at) SELECT ?,?,?,?,?,? WHERE (SELECT cents FROM wallets WHERE user_id=?)>=?').bind(txid, uid, kind, -cents, ref || null, now, uid, cents),
    env.DB.prepare('UPDATE wallets SET cents=cents-? WHERE user_id=? AND ' + g).bind(cents, uid, txid),
    env.DB.prepare('UPDATE transactions SET balance_after=(SELECT cents FROM wallets WHERE user_id=?) WHERE id=?').bind(uid, txid),
    env.DB.prepare('INSERT INTO stats(user_id,k,v) SELECT ?,\'spent\',? WHERE ' + g + ' ON CONFLICT(user_id,k) DO UPDATE SET v=v+excluded.v').bind(uid, cents, txid)];
  for (const e of effects(g, txid)) stmts.push(e);
  const r = await env.DB.batch(stmts); return r[0].meta.changes === 1;
}
const gHold = (sql, binds, txid) => ({ sql: sql + ' AND EXISTS(SELECT 1 FROM transactions WHERE id=?)', binds: [...binds, txid] });

// ---------------------------------------------------------------- router
export async function handleApi(request, env, url) {
  const path = url.pathname, method = request.method;
  if (!path.startsWith('/api/') || !(/^\/api\/(auth|me|save|buy-car|mods|earn|spend-fuel|fine|reward|badge|username|achievements|dev)/.test(path))) return null;
  if (!env.DB) return err('no_database', 503, 'Cloud saves are not configured (D1 database missing).');
  await ensureSchema(env);
  if (method === 'POST') { const o = request.headers.get('origin'); if (o && new URL(o).host !== url.host) return err('bad_origin', 403); }
  let body = {}; if (method === 'POST') { try { body = await request.json(); } catch (e) { body = {}; } }
  const ip = clientIp(request), now = Date.now();

  // ---- auth
  if (path === '/api/auth/guest' && method === 'POST') {
    if (!(await rate(env, 'guest:' + ip, 20, 3600))) return err('rate_limited', 429);
    const existing = await sessionUser(env, request); if (existing) return out(await state(env, existing.user, existing));
    const id = newId('user'), name = await uniqueGuestName(env); await env.DB.batch(await newUserRows(env, { id, username: name, type: 'guest' }));
    const ck = await startSession(env, url, id); return out(await state(env, { id, username: name, type: 'guest', role: 'player' }), 200, { 'set-cookie': ck });
  }
  if (path === '/api/auth/register' && method === 'POST') {
    if (!(await rate(env, 'reg:' + ip, 10, 3600))) return err('rate_limited', 429);
    const username = cleanUser(body.username), email = String(body.email || '').trim(), pw = String(body.password || '');
    if (!validUser(username)) return err('bad_username', 400, 'Username: 3-16 letters, numbers or _ (some names are reserved).');
    if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email) || email.length > 120) return err('bad_email', 400, 'Enter a valid email address.');
    if (pw.length < 8 || pw.length > 100) return err('bad_password', 400, 'Password must be 8 to 100 characters.');
    if (pw !== String(body.confirm || '')) return err('password_mismatch', 400, 'Passwords do not match.');
    if (await env.DB.prepare('SELECT 1 FROM users WHERE username_lc=?').bind(username.toLowerCase()).first()) return err('username_taken', 409, 'That username is taken.');
    if (await env.DB.prepare('SELECT 1 FROM users WHERE email_lc=?').bind(email.toLowerCase()).first()) return err('email_taken', 409, 'An account with that email already exists.');
    const { hash, salt } = await hashPw(pw), cur = await sessionUser(env, request);
    try {
      if (cur && cur.user.type === 'guest') {   // guest -> registered: the SAME account, so all progress is kept (no duplicate progress / currency)
        await env.DB.prepare('UPDATE users SET username=?,username_lc=?,email=?,email_lc=?,pass_hash=?,pass_salt=?,type=\'registered\' WHERE id=? AND type=\'guest\'').bind(username, username.toLowerCase(), email, email.toLowerCase(), hash, salt, cur.user.id).run();
        const u = await env.DB.prepare('SELECT * FROM users WHERE id=?').bind(cur.user.id).first(); return out(await state(env, u, cur));
      }
      const id = newId('user'); await env.DB.batch(await newUserRows(env, { id, username, email, hash, salt, type: 'registered' }));
      const ck = await startSession(env, url, id), u = await env.DB.prepare('SELECT * FROM users WHERE id=?').bind(id).first(); return out(await state(env, u, null), 200, { 'set-cookie': ck });
    } catch (e) { return err('conflict', 409, 'That username or email was just taken.'); }
  }
  if (path === '/api/auth/login' && method === 'POST') {
    const who = String(body.login || '').trim().toLowerCase(), pw = String(body.password || '');
    if (!(await rate(env, 'login:' + ip, 20, 600)) || !(await rate(env, 'loginu:' + who, 10, 600))) return err('rate_limited', 429, 'Too many attempts. Try again in a few minutes.');
    const u = await env.DB.prepare('SELECT * FROM users WHERE (username_lc=? OR email_lc=?) AND pass_hash IS NOT NULL').bind(who, who).first();
    const dummy = '00'.repeat(16); const h = await hashPw(pw, u ? u.pass_salt : dummy);   // same work either way (no user enumeration by timing)
    if (!u || !(await safeEq(h.hash, u.pass_hash))) return err('bad_login', 401, 'Wrong username / email or password.');
    const ck = await startSession(env, url, u.id); return out(await state(env, u, null), 200, { 'set-cookie': ck });
  }
  if (path === '/api/auth/logout' && method === 'POST') {
    const s = await sessionUser(env, request); if (s) await env.DB.prepare('DELETE FROM sessions WHERE token_hash=?').bind(s.th).run();   // also revokes developer privileges
    return out({ ok: true }, 200, { 'set-cookie': setCookie(url, 'sc_session', '', 0) });
  }
  if (path === '/api/auth/google' && method === 'GET') {
    if (!env.GOOGLE_CLIENT_ID || !env.GOOGLE_CLIENT_SECRET) return err('google_not_configured', 501, 'Google sign-in is not configured on this server.');
    const st = b64u(rnd(16)), redirect = url.origin + '/api/auth/google/callback';
    const g = new URL('https://accounts.google.com/o/oauth2/v2/auth'); g.search = new URLSearchParams({ client_id: env.GOOGLE_CLIENT_ID, redirect_uri: redirect, response_type: 'code', scope: 'openid email profile', state: st, prompt: 'select_account' });
    return new Response(null, { status: 302, headers: { location: g.toString(), 'set-cookie': setCookie(url, 'sc_oauth', st, 600) } });
  }
  if (path === '/api/auth/google/callback' && method === 'GET') {
    if (!env.GOOGLE_CLIENT_ID || !env.GOOGLE_CLIENT_SECRET) return err('google_not_configured', 501);
    const st = url.searchParams.get('state'), code = url.searchParams.get('code'); if (!st || !code || st !== cookie(request, 'sc_oauth')) return err('bad_state', 400, 'Sign-in expired. Please try again.');
    const tr = await fetch('https://oauth2.googleapis.com/token', { method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams({ code, client_id: env.GOOGLE_CLIENT_ID, client_secret: env.GOOGLE_CLIENT_SECRET, redirect_uri: url.origin + '/api/auth/google/callback', grant_type: 'authorization_code' }) });
    const tj = await tr.json().catch(() => ({})); if (!tj.id_token) return err('google_failed', 400, 'Google did not return a sign-in token.');
    const ti = await (await fetch('https://oauth2.googleapis.com/tokeninfo?id_token=' + encodeURIComponent(tj.id_token))).json().catch(() => ({}));
    if (ti.aud !== env.GOOGLE_CLIENT_ID || !ti.sub || ti.email_verified !== 'true') return err('google_invalid', 400, 'Google sign-in could not be verified.');
    let idn = await env.DB.prepare('SELECT user_id FROM identities WHERE provider=\'google\' AND subject=?').bind(ti.sub).first(), uid, ck;
    if (idn) { uid = idn.user_id; ck = await startSession(env, url, uid); }
    else {
      const cur = await sessionUser(env, request), email = String(ti.email || '').toLowerCase();
      if (cur && cur.user.type === 'guest') { uid = cur.user.id; await env.DB.batch([env.DB.prepare('UPDATE users SET type=\'registered\', email=COALESCE(email,?), email_lc=COALESCE(email_lc,?) WHERE id=?').bind(email, email, uid), env.DB.prepare('INSERT INTO identities(provider,subject,user_id) VALUES(\'google\',?,?)').bind(ti.sub, uid)]); ck = await startSession(env, url, uid); }
      else {
        const em = await env.DB.prepare('SELECT id FROM users WHERE email_lc=?').bind(email).first();
        if (em) { uid = em.id; await env.DB.prepare('INSERT OR IGNORE INTO identities(provider,subject,user_id) VALUES(\'google\',?,?)').bind(ti.sub, uid).run(); }
        else { uid = newId('user'); let base = (String(ti.given_name || email.split('@')[0]).replace(/[^A-Za-z0-9_]/g, '').slice(0, 11) || 'Player'), name = base, i = 0; while (!validUser(name) || await env.DB.prepare('SELECT 1 FROM users WHERE username_lc=?').bind(name.toLowerCase()).first()) name = base + (++i * 7 + Math.floor(Math.random() * 90)); await env.DB.batch([...(await newUserRows(env, { id: uid, username: name.slice(0, 16), email, type: 'registered' })), env.DB.prepare('INSERT INTO identities(provider,subject,user_id) VALUES(\'google\',?,?)').bind(ti.sub, uid)]); }
        ck = await startSession(env, url, uid);
      }
    }
    return new Response(null, { status: 302, headers: { location: '/', 'set-cookie': ck } });
  }
  if (path === '/api/auth/reset-request' && method === 'POST') {
    if (!env.RESEND_API_KEY || !env.RESET_FROM) return err('email_not_configured', 501, 'Password reset needs an email provider (see README). Not configured on this server.');
    if (!(await rate(env, 'rreq:' + ip, 5, 3600))) return err('rate_limited', 429);
    const email = String(body.email || '').trim().toLowerCase(), u = await env.DB.prepare('SELECT id,username FROM users WHERE email_lc=?').bind(email).first();
    if (u) { const tok = b64u(rnd(24)); await env.DB.prepare('INSERT INTO resets(token_hash,user_id,expires_at) VALUES(?,?,?)').bind(await sha(tok), u.id, now + 3600e3).run();
      await fetch('https://api.resend.com/emails', { method: 'POST', headers: { authorization: 'Bearer ' + env.RESEND_API_KEY, 'content-type': 'application/json' }, body: JSON.stringify({ from: env.RESET_FROM, to: email, subject: 'Reset your Sleek City password', html: '<p>Hi ' + u.username + ',</p><p><a href="' + url.origin + '/?reset=' + tok + '">Choose a new password</a> (valid for 1 hour).</p><p>If this was not you, ignore this email.</p>' }) }).catch(() => {}); }
    return out({ ok: true });   // same answer whether or not the email exists
  }
  if (path === '/api/auth/reset' && method === 'POST') {
    const pw = String(body.password || ''); if (pw.length < 8) return err('bad_password', 400, 'Password must be at least 8 characters.');
    const r = await env.DB.prepare('SELECT user_id FROM resets WHERE token_hash=? AND expires_at>?').bind(await sha(String(body.token || '')), now).first(); if (!r) return err('bad_token', 400, 'This reset link is invalid or expired.');
    const { hash, salt } = await hashPw(pw); await env.DB.batch([env.DB.prepare('UPDATE users SET pass_hash=?,pass_salt=? WHERE id=?').bind(hash, salt, r.user_id), env.DB.prepare('DELETE FROM resets WHERE user_id=?').bind(r.user_id), env.DB.prepare('DELETE FROM sessions WHERE user_id=?').bind(r.user_id)]); return out({ ok: true });
  }

  // ---- everything below needs a session
  const s = await sessionUser(env, request); if (!s) return err('unauthenticated', 401);
  const uid = s.user.id;
  if (path === '/api/me') return out(await state(env, s.user, s));
  if (path === '/api/save' && method === 'POST') {   // settings / look / friends only: the wallet, cars, mods and achievements can NOT be set from here
    const data = body.data && typeof body.data === 'object' ? body.data : {}; const str = JSON.stringify(data); if (str.length > 20000) return err('too_big', 413);
    const r = await env.DB.prepare('UPDATE profiles SET data=?, version=version+1, updated_at=? WHERE user_id=? AND version=?').bind(str, now, uid, Number(body.version) || 0).run();
    const p = await env.DB.prepare('SELECT data,version FROM profiles WHERE user_id=?').bind(uid).first();
    if (!r.meta.changes) return out({ error: 'stale', message: 'A newer save from another device exists.', profile: { data: JSON.parse(p.data), version: p.version } }, 409);
    return out({ ok: true, version: p.version });
  }
  if (path === '/api/username' && method === 'POST') {
    const u = cleanUser(body.username); if (!validUser(u)) return err('bad_username', 400, 'Username: 3-16 letters, numbers or _ (some names are reserved).');
    if (now - s.user.last_name_change < 60000) return err('too_fast', 429, 'Wait a minute before changing your name again.');
    try { const r = await env.DB.prepare('UPDATE users SET username=?, username_lc=?, last_name_change=? WHERE id=?').bind(u, u.toLowerCase(), now, uid).run(); return out({ ok: true, username: u }); } catch (e) { return err('username_taken', 409, 'That username is taken.'); }
  }
  if (path === '/api/buy-car' && method === 'POST') {
    const car = Number(body.car); if (!Number.isInteger(car) || car < 0 || car >= CARS.length) return err('bad_car', 400);
    if (await env.DB.prepare('SELECT 1 FROM vehicles WHERE user_id=? AND car_id=?').bind(uid, car).first()) return err('owned', 409, 'You already own this car.');
    const price = CARS[car].pr * 100, ok = await spendUser(env, uid, price, 'car', null, (g, txid) => [env.DB.prepare('INSERT OR IGNORE INTO vehicles(user_id,car_id,ref,acquired_at) SELECT ?,?,?,? WHERE ' + g).bind(uid, car, txid, now, txid)]);
    if (!ok) return err('insufficient', 402, 'Not enough credits.'); await checkAch(env, uid); return out(await state(env, s.user, s));
  }
  if (path === '/api/mods' && method === 'POST') {
    const car = Number(body.car); if (!Number.isInteger(car) || car < 0 || car >= CARS.length) return err('bad_car', 400);
    if (!(await env.DB.prepare('SELECT 1 FROM vehicles WHERE user_id=? AND car_id=?').bind(uid, car).first())) return err('not_owned', 403, 'You do not own this car.');
    const col = v => (v === null || v === undefined || v === -1) ? null : (Number.isInteger(v) && v >= 0 && v <= 0xffffff ? v : undefined);
    const nw = { pri: col(body.pri), sec: col(body.sec), rim: col(body.rim), plate: String(body.plate || '').toUpperCase().replace(/[^A-Z0-9 -]/g, '').slice(0, 8) };
    if (nw.pri === undefined || nw.sec === undefined || nw.rim === undefined) return err('bad_color', 400);
    const old = (await env.DB.prepare('SELECT pri,sec,rim,plate FROM vehicle_mods WHERE user_id=? AND car_id=?').bind(uid, car).first()) || { pri: null, sec: null, rim: null, plate: '' };
    let price = 0; for (const k of ['pri', 'sec', 'rim']) if (nw[k] !== null && nw[k] !== old[k]) price += MODP[k]; if (nw.plate && nw.plate !== old.plate) price += MODP.plate;
    const up = (g, txid) => [env.DB.prepare('INSERT INTO vehicle_mods(user_id,car_id,pri,sec,rim,plate) SELECT ?,?,?,?,?,? WHERE ' + (price ? g : '1=1') + ' ON CONFLICT(user_id,car_id) DO UPDATE SET pri=excluded.pri, sec=excluded.sec, rim=excluded.rim, plate=excluded.plate').bind(uid, car, nw.pri, nw.sec, nw.rim, nw.plate, ...(price ? [txid] : []))];
    if (price) { if (!(await spendUser(env, uid, price, 'mods', null, up))) return err('insufficient', 402, 'Not enough credits.'); } else await env.DB.batch(up('', ''));
    await checkAch(env, uid); return out(await state(env, s.user, s));
  }
  if (path === '/api/earn' && method === 'POST') {   // 0.10 per second of real driving: the SERVER counts the time, the client only reports distance
    const w = await env.DB.prepare('SELECT last_tick,last_seq FROM wallets WHERE user_id=?').bind(uid).first(), seq = Number(body.seq) || 0, dist = Math.max(0, Math.min(5000, Number(body.dist) || 0));
    if (seq <= w.last_seq) return err('replay', 409); const gap = w.last_tick ? Math.min(20, (now - w.last_tick) / 1000) : 0;
    await env.DB.prepare('UPDATE wallets SET last_tick=?, last_seq=? WHERE user_id=?').bind(now, seq, uid).run();
    const active = Math.min(gap, Math.max(0, Number(body.ds) || 0)), speed = active > 0 ? dist / active : 0;   // seconds really driven (never more than the server-measured gap)
    if (active < 3 || speed < 1.5 || speed > 140 || body.paused || body.hidden) return out({ credited: 0, wallet: (await env.DB.prepare('SELECT cents FROM wallets WHERE user_id=?').bind(uid).first()).cents });
    const cents = Math.round(active * 10), bal = await creditUser(env, uid, cents, 'driving', 'drive:' + uid + ':' + seq);
    return out({ credited: cents, wallet: bal, walletText: fmtMoney(bal) });
  }
  if (path === '/api/fine' && method === 'POST') {   // crash fines in single-player pickup mode: capped, never below zero
    const cents = Math.min(20000, Math.round(Number(body.amount) * 100) || 0); if (cents <= 0) return err('bad_amount', 400); if (!(await rate(env, 'fine:' + uid, 12, 60))) return err('rate_limited', 429);
    await env.DB.batch([env.DB.prepare('UPDATE wallets SET cents=MAX(0,cents-?) WHERE user_id=?').bind(cents, uid), env.DB.prepare('INSERT INTO transactions(id,user_id,kind,amount_cents,balance_after,created_at) SELECT ?,?,\'fine\',?,cents,? FROM wallets WHERE user_id=?').bind(newId('tx'), uid, -cents, now, uid)]);
    const bal = (await env.DB.prepare('SELECT cents FROM wallets WHERE user_id=?').bind(uid).first()).cents; return out({ wallet: bal, walletText: fmtMoney(bal) });
  }
  if (path === '/api/spend-fuel' && method === 'POST') {
    const kind = String(body.kind), units = Math.max(0, Math.min(80, Number(body.units) || 0)); if (!FUEL[kind] || !units) return err('bad_request', 400);
    const cents = Math.round(units * FUEL[kind]), ok = cents === 0 || await spendUser(env, uid, cents, 'fuel', null, () => []); const bal = (await env.DB.prepare('SELECT cents FROM wallets WHERE user_id=?').bind(uid).first()).cents;
    return out({ ok, wallet: bal, walletText: fmtMoney(bal) }, ok ? 200 : 402);
  }
  if (path === '/api/reward' && method === 'POST') {   // single-player pickup-mode drop-offs: amount and rate are capped (online job rewards are paid by the game server itself)
    const cents = Math.round(Number(body.amount) * 100); if (!(cents > 0) || cents > 30000) return err('bad_amount', 400);
    if (!(await rate(env, 'rw:' + uid, 8, 60))) return err('rate_limited', 429);
    const bal = await creditUser(env, uid, cents, 'pickup', 'pickup:' + uid + ':' + String(body.nonce || now)); return out({ wallet: bal, walletText: fmtMoney(bal || 0) });
  }
  if (path === '/api/badge' && method === 'POST') {
    const key = body.key ? String(body.key) : null; if (key && !(await env.DB.prepare('SELECT 1 FROM badges WHERE user_id=? AND key=?').bind(uid, key).first())) return err('not_unlocked', 403);
    await env.DB.prepare('UPDATE users SET badge=? WHERE id=?').bind(key, uid).run(); return out({ ok: true });
  }
  if (path === '/api/achievements') return out({ list: ACH });

  // ---- developer mode (every check is server-side; the account id AND the secret code are both required)
  if (path === '/api/dev/check' && method === 'POST') {
    // Only the configured developer account is ever compared with the secret. Everybody else just gets match:false and nothing is sent anywhere else.
    if (!env.DEVELOPER_USER_ID || !env.DEVELOPER_SECRET || uid !== env.DEVELOPER_USER_ID) return out({ match: false });
    if (!(await rate(env, 'dev:' + uid, 10, 300))) return err('rate_limited', 429);
    if (!(await safeEq(String(body.text || '').trim(), env.DEVELOPER_SECRET))) return out({ match: false });
    await env.DB.batch([env.DB.prepare('UPDATE sessions SET dev_until=? WHERE token_hash=?').bind(now + 8 * 3600e3, s.th), env.DB.prepare('INSERT OR IGNORE INTO developer_records(user_id) VALUES(?)').bind(uid), env.DB.prepare('UPDATE users SET role=\'developer\' WHERE id=?').bind(uid)]);
    let reward = false; const rec = await env.DB.prepare('SELECT reward_claimed_at FROM developer_records WHERE user_id=?').bind(uid).first();
    if (!rec.reward_claimed_at) { const r = await creditUser(env, uid, 500000000, 'developer_reward', 'dev-reward:' + uid, 'dev_reward'); if (r !== null) { await env.DB.prepare('UPDATE developer_records SET reward_claimed_at=? WHERE user_id=?').bind(now, uid).run(); reward = true; } }
    return out({ match: true, reward, ...(await state(env, { ...s.user, role: 'developer' }, { dev: true })) });
  }
  if (path === '/api/dev/gift' && method === 'POST') {
    if (!s.dev) return err('forbidden', 403);
    if (!(await rate(env, 'gift:' + uid, 30, 600))) return err('rate_limited', 429);
    const car = Number(body.car), name = cleanUser(body.username).toLowerCase(); if (!Number.isInteger(car) || car < 0 || car >= CARS.length) return err('bad_car', 400);
    const rc = await env.DB.prepare('SELECT id,username FROM users WHERE username_lc=?').bind(name).first(); if (!rc) return err('no_player', 404, 'No player with that username.');
    const gid = newId('gift'), r = await env.DB.batch([env.DB.prepare('INSERT OR IGNORE INTO vehicles(user_id,car_id,ref,acquired_at) VALUES(?,?,?,?)').bind(rc.id, car, gid, now), env.DB.prepare('INSERT INTO developer_gifts(id,developer_id,recipient_id,car_id,created_at) SELECT ?,?,?,?,? WHERE EXISTS(SELECT 1 FROM vehicles WHERE user_id=? AND car_id=? AND ref=?)').bind(gid, uid, rc.id, car, now, rc.id, car, gid)]);
    if (!r[0].meta.changes) return err('already_owned', 409, rc.username + ' already owns this car.');
    await checkAch(env, rc.id); return out({ ok: true, gift: { id: gid, ci: car, recipient: rc.username, car: CARS[car].n, developer: s.user.username }, announce: { room: String(body.room || '') } });
  }
  return err('not_found', 404);
}
