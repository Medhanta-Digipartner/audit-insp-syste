// Shared set-up of the platform tests (run by scripts/test-platform.sh against a throwaway postgres:17): a stand-in core
// OIDC provider over HTTP, the audit migrations, the links switched on as apply does (identity employee_v1 +
// permission_grant_v1; master_data room / equipment / product), the app started like the platform runs it, and
// person(): a core employee with this product's codes (identity stand-in + the token's claim), signed in through core.
// Every test file runs in its own process with its own login prefix, so people of different files never mix.
import assert from 'node:assert/strict';
import http from 'node:http';
import crypto from 'node:crypto';
import postgres from 'postgres';
import { migrate } from '../../db/migrate.js';
import { ROLE_CODES } from '../../public/select.js';

export const SU = process.env.PGTEST_SU, APP = process.env.PGTEST_APP;
if (!SU || !APP) throw new Error('run scripts/test-platform.sh');
export const su = (db) => postgres(`${SU}/${db}`, { max: 1, onnotice: () => {} });
export const appDb = (db) => postgres(`${APP}/${db}`, { max: 1, onnotice: () => {} });
export const sqlstate = async (q) => { try { await q; return 'ok'; } catch (e) { return e.code; } };
const listen = (srv) => new Promise((r) => srv.listen(0, '127.0.0.1', () => r(`http://127.0.0.1:${srv.address().port}`)));
// The codes of each role (select.js ROLE_CODES): the audit team gets both of its codes.
export const CODES = { qa: ROLE_CODES.qa, lead: ROLE_CODES.lead, member: ROLE_CODES.member, approver: ROLE_CODES.approver, viewer: ROLE_CODES.viewer };

// ---------- stand-in core: OIDC code flow + PKCE, /me with the permissions claim, refresh, JWKS, session end ----------
const { privateKey, publicKey } = crypto.generateKeyPairSync('rsa', { modulusLength: 2048 });
const jwk = { ...publicKey.export({ format: 'jwk' }), kid: 'k1', use: 'sig', alg: 'RS256' };
const b64 = (o) => Buffer.from(JSON.stringify(o)).toString('base64url');
export const jwt = (payload, key = privateKey, kid = 'k1') => {
  const h = b64({ alg: 'RS256', kid, typ: 'JWT' }), p = b64(payload);
  return `${h}.${p}.${crypto.sign('sha256', Buffer.from(`${h}.${p}`), key).toString('base64url')}`;
};
export const core = { people: new Map(), current: null, codes: new Map(), tokens: new Map(), refresh: new Map(), secret: 's3cret', redirect: '' };
const coreSrv = http.createServer(async (req, res) => {
  const u = new URL(req.url, 'http://x');
  const body = await new Promise((ok) => { let s = ''; req.on('data', (c) => { s += c; }); req.on('end', () => ok(new URLSearchParams(s))); });
  const json = (code, o) => { res.writeHead(code, { 'content-type': 'application/json' }); res.end(JSON.stringify(o)); };
  if (u.pathname === '/oidc/auth') {
    const q = u.searchParams; const who = core.people.get(core.current);
    assert.equal(q.get('scope'), 'openid profile permissions'); assert.equal(q.get('code_challenge_method'), 'S256'); assert.equal(q.get('client_id'), 'audit');
    if (!who) { res.writeHead(200); return res.end('sign in'); }
    const code = crypto.randomBytes(8).toString('hex');
    core.codes.set(code, { sub: who.sub, challenge: q.get('code_challenge'), redirect: q.get('redirect_uri') });
    res.writeHead(302, { location: `${q.get('redirect_uri')}?${new URLSearchParams({ code, state: q.get('state') })}` }); return res.end();
  }
  const issue = (sub) => {
    const at = crypto.randomBytes(8).toString('hex'), rt = crypto.randomBytes(8).toString('hex');
    core.tokens.set(at, sub); core.refresh.set(rt, sub);
    return { access_token: at, refresh_token: rt, id_token: jwt({ iss: core.issuer, sub, aud: 'audit', auth_time: Math.floor(Date.now() / 1000) }) };
  };
  if (u.pathname === '/oidc/token') {
    if (req.headers.authorization !== 'Basic ' + Buffer.from('audit:' + core.secret).toString('base64')) return json(401, { error: 'invalid_client' });
    if (body.get('grant_type') === 'authorization_code') {
      const c = core.codes.get(body.get('code')); core.codes.delete(body.get('code'));
      const ok = c && crypto.createHash('sha256').update(body.get('code_verifier') || '').digest('base64url') === c.challenge && c.redirect === body.get('redirect_uri');
      return ok ? json(200, issue(c.sub)) : json(400, { error: 'invalid_grant' });
    }
    if (body.get('grant_type') === 'refresh_token') {
      const sub = core.refresh.get(body.get('refresh_token')); const p = [...core.people.values()].find((x) => x.sub === sub);
      // core refuses a renewal for a deactivated person or one with no permission left in the product
      if (!p || !p.active || !p.permissions.length) return json(400, { error: 'invalid_grant' });
      return json(200, issue(sub));
    }
  }
  if (u.pathname === '/oidc/me') {
    const sub = core.tokens.get((req.headers.authorization || '').replace('Bearer ', ''));
    const p = [...core.people.values()].find((x) => x.sub === sub);
    return p ? json(200, { sub, name: p.name, preferred_username: p.login, permissions: p.permissions }) : json(401, {});
  }
  if (u.pathname === '/oidc/jwks') return json(200, { keys: [jwk] });
  json(404, {});
});

/**
 * Starts everything for one test file. prefix: this file's login prefix. Returns { base, deps, server, idSu, mdSu, auditSu,
 * applied (migrations applied by this start), ids (employee / item ids by key), person, browser, as, close }.
 */
export async function startPlatform(prefix) {
  core.issuer = (await listen(coreSrv)) + '/oidc';
  const applied = await migrate(`${SU}/audit`, { role: 'audit_owner' });
  const idSu = su('identity'), mdSu = su('master_data'), auditSu = su('audit');
  // What apply does for a licensed product: its links switched on through the platform's own function.
  await idSu`select platform.set_link('audit_app', array['employee_v1', 'permission_grant_v1'], true, 'CC-A1', 'audit reads employees and their audit rights')`;
  await mdSu`select platform.set_link('audit_app', array['room_v1', 'equipment_v1', 'product_v1'], true, 'CC-A2', 'audit reads master data')`;
  // round 2: the SOP finder's pool = the QMS documents in force (manifest read qms document_text_v1)
  const qmsSu = su('qms');
  await qmsSu`select platform.set_link('audit_app', array['document_text_v1'], true, 'CC-A3', 'audit reads the QMS documents in force (SOP finder)')`;
  // owner 14 Dec 2026: the QMS CAPAs filed from the CAPAs CLEAR sent (manifest read qms capa_v1)
  await qmsSu`select platform.set_link('audit_app', array['capa_v1'], true, 'CC-A4', 'audit reads the QMS CAPAs of its audits')`;
  // owner 27 Dec 2026 (D60): auditor qualification reads TIDE's training records (manifest read recruitment training_v1)
  const tideSu = su('recruitment');
  await tideSu`select platform.set_link('audit_app', array['training_v1'], true, 'CC-A7', 'audit reads TIDE training records (auditor qualification)')`;
  Object.assign(process.env, { AUDIT_DATABASE_URL: `${APP}/audit`, IDENTITY_DATABASE_URL: `${APP}/identity`, MASTER_DATA_DATABASE_URL: `${APP}/master_data`, QMS_DATABASE_URL: `${APP}/qms`, RECRUITMENT_DATABASE_URL: `${APP}/recruitment`,
    OIDC_ISSUER: core.issuer, OIDC_CLIENT_SECRET: core.secret, OIDC_REDIRECT_URI: 'http://placeholder/cb', COOKIE_SECURE: 'false', SITE_NAME: 'Pune plant' });
  // the redirect URI needs the port: start, then point the client at it
  const { start } = await import('../../server.js');
  const pre = http.createServer(); const base = await listen(pre); pre.close();
  process.env.OIDC_REDIRECT_URI = `${base}/cb`;
  const { server, deps, app } = await start();
  // a busy test server (load ~90): keep idle sockets longer than the slowest step, so a kept-alive socket is never closed
  // under a request that is just being sent ("fetch failed")
  server.keepAliveTimeout = 120_000; server.headersTimeout = 125_000;
  await new Promise((r) => server.listen(Number(new URL(base).port), '127.0.0.1', r));
  const ids = {};

  /** A browser: cookie jar per origin; follows redirects through the stand-in core. */
  function browser() {
    const jars = new Map();
    async function go(url, init = {}) {
      const o = new URL(url).origin; const jar = jars.get(o) || new Map(); jars.set(o, jar);
      const r = await fetch(url, { ...init, redirect: 'manual', headers: { ...(init.headers || {}), cookie: [...jar].map(([k, v]) => `${k}=${v}`).join('; ') } });
      for (const c of r.headers.getSetCookie()) { const [kv] = c.split(';'); const i = kv.indexOf('='); const k = kv.slice(0, i), v = kv.slice(i + 1); if (!v || /Max-Age=0/i.test(c)) jar.delete(k); else jar.set(k, v); }
      return r;
    }
    async function signIn() {
      let r = await go(`${base}/login`);
      for (let i = 0; i < 5 && r.headers.get('location'); i++) r = await go(new URL(r.headers.get('location'), base).href);
      return { status: r.status, body: await r.text(), url: r.url };
    }
    const api = async (method, p, body) => {
      const r = await go(base + p, { method, headers: { 'X-Requested-With': 'mac', 'content-type': 'application/json' }, body: body ? JSON.stringify(body) : undefined });
      return { status: r.status, json: r.headers.get('content-type')?.includes('json') ? await r.json() : null, r };
    };
    return { signIn, api, go, jars };
  }
  // core grants: the identity stand-in (what the app reads for pickers and write-time checks) + the token's claim
  async function grant(id, permissions) {
    await idSu`delete from permission_grant where employee_id = ${id}`;
    for (const c of permissions) await idSu`insert into permission_grant (employee_id, product, code) values (${id}, ${c.split('.')[0]}, ${c})`;
  }
  /** A core employee "<prefix><key>" with these codes (or a role name), signed in. Returns the browser (b.sub = employee id). */
  async function person(key, permissions, name = 'User ' + key) {
    if (typeof permissions === 'string') permissions = CODES[permissions];
    const login = prefix + key;
    let id = ids[key];
    if (!id) {
      const [r] = await idSu`insert into employee (login, full_name, active) values (${login}, ${name}, true)
        on conflict (login) do update set full_name = excluded.full_name, active = true returning id::text`;
      id = ids[key] = r.id;
    }
    await grant(id, permissions);
    core.people.set(login, { sub: id, login, name, permissions, active: true });
    core.current = login;
    const b = browser(); const r = await b.signIn(); b.first = r; b.sub = id;
    return b;
  }
  /** The short call style of the CLEAR web tests: C(method, url, body, raw) -> Response with r.j (JSON or null). */
  const as = (b) => async (m, u, body, raw) => {
    const r = await b.go(base + u, { method: m, headers: { 'X-Requested-With': 'mac', ...(raw ? {} : { 'content-type': 'application/json' }) }, body: raw ?? (body ? JSON.stringify(body) : undefined) });
    // the body is read here (sockets are freed); a file reply stays readable through arrayBuffer() / text()
    if (r.headers.get('content-type')?.includes('json')) r.j = await r.json();
    else { const buf = await r.arrayBuffer(); r.j = null; r.arrayBuffer = async () => buf; r.text = async () => Buffer.from(buf).toString(); }
    return r;
  };
  /** Deactivate (false) or reactivate (true) an employee in core: identity + core's renewal. */
  async function setActive(key, active) {
    await idSu`update employee set active = ${active} where id = ${ids[key]}`;
    const p = core.people.get(prefix + key); if (p) p.active = active;
  }
  /** The final approver C sends the audit's CAPAs; QMS (stand-in) files each and QA accepts it (status, default in_progress). */
  let qn = 0;
  async function qmsAccept(C, aid, status = 'in_progress') {
    const r = await C('POST', `/api/audits/${aid}/capas`, {}); if (r.status !== 200) throw new Error('send: ' + JSON.stringify(r.j));
    const refs = (await auditSu`select ref from capa_sends where audit_id = ${aid}`).map((x) => x.ref);
    for (const ref of refs) await qmsSu`insert into qcapa (capa_number, status, status_text, source_ref) values (${`QCAPA-2026-${String(++qn).padStart(4, '0')}-${prefix}`}, ${status}, 'Being implemented', ${ref})
      on conflict do nothing`;
    return refs;
  }
  async function close() {
    app?.auto?.stopWatcher(); server?.close(); coreSrv.close();
    await idSu.end(); await mdSu.end(); await auditSu.end(); await qmsSu.end(); await tideSu.end();
  }
  return { base, deps, server, app, idSu, mdSu, auditSu, qmsSu, tideSu, applied, ids, person, browser, as, grant, setActive, qmsAccept, close };
}
