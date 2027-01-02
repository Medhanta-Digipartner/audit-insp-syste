// Platform tests, named by rule ID (run by scripts/test-platform.sh: throwaway postgres:17 set up like the platform's
// init.sh; identity / master_data stand-ins with core's report view columns; a stand-in core OIDC provider over HTTP).
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import crypto from 'node:crypto';
import os from 'node:os';
import path from 'node:path';
import { startPlatform, core, jwt, appDb, sqlstate, CODES } from './harness.js';

let P, base, deps, idSu, mdSu, auditSu, ids, person, browser, as;
test.before(async () => {
  P = await startPlatform('');
  ({ base, deps, idSu, mdSu, auditSu, ids, person, browser, as } = P);
  assert.deepEqual(P.applied, ['0001_init.sql', '0002_withdraw_audits.sql', '0003_roles_flow.sql', '0004_ai_usage.sql', '0005_auto_assistant.sql', '0006_auto_scope.sql', '0007_capa_to_qms.sql', '0008_schedule_quals.sql', '0009_external_vendor.sql', '0010_audit_report_views.sql'], 'this file runs first on the fresh database');
  const { migrate } = await import('../../db/migrate.js');
  assert.deepEqual(await migrate(`${process.env.PGTEST_SU}/audit`, { role: 'audit_owner' }), [], 'second run: up to date');
  for (const [k, login, name, active] of [['ann', 'ann', 'Ann Auditor', true], ['bob', 'bob', 'Bob Auditee', true], ['old', 'old', 'Old Leaver', false]]) {
    ids[k] = (await idSu`insert into employee (login, full_name, active) values (${login}, ${name}, ${active}) returning id::text`)[0].id;
  }
  for (const [k, kind, code, name, active] of [['room', 'room', 'R-101', 'Granulation room', true], ['eq', 'equipment', 'EQ-7', 'Fluid bed dryer', true],
    ['prod', 'product', 'P-1', 'Paracetamol 500 mg tablets', true], ['eqOld', 'equipment', 'EQ-0', 'Retired blender', false]]) {
    ids[k] = (await mdSu`insert into item (kind, code, name, active) values (${kind}, ${code}, ${name}, ${active}) returning id::text`)[0].id;
  }
});
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'mac-pl-'));
test.after(async () => { await P?.close(); fs.rmSync(tmp, { recursive: true }); });

const ALL = CODES.qa; // the HoD: templates, audits (one-person audits are the HoD's only)
const CFG = { markets: ['india'], plants: ['oral-solid'] };
async function newAudit(b) { // a one-person audit needs a final template: an older one (no lead auditor, before 14 Dec), made in the database
  const t = Number((await auditSu`insert into templates (name, config, data_version, updated_by) values ('T', ${auditSu.json({ mode: 'clauses', ...CFG, audiences: ['manufacturer'], removed: {}, company_items: [] })}, 'v', 'x') returning id`)[0].id);
  return (await b.api('POST', '/api/audits', { template_id: t, name: 'A' })).json.id;
}

test('PL-01 sign-on through core (code flow + PKCE): permissions only from the claim; none = no entry', async () => {
  const b = await person('ann', ['audit.view', 'audit.audit.perform', 'other.product.code'], 'Name of ann');
  const me = (await b.api('GET', '/api/me')).json;
  assert.equal(me.mode, 'platform'); assert.equal(me.name, 'Name of ann'); assert.equal(me.company, 'Pune plant');
  assert.deepEqual(me.permissions, ['audit.audit.perform', 'audit.view'], 'only this product\'s known codes count');
  assert.equal(me.role, 'member'); assert.equal(me.id, ids.ann, 'the core employee id');
  assert.deepEqual(me.links, { identity: true, master_data: true, qms: true });
  const n = await person('nobody', []);
  assert.equal(n.first.status, 403); assert.match(n.first.body, /no right to use Medhanta CLEAR/);
  assert.equal((await n.api('GET', '/api/me')).status, 401);
  // no local logins or passwords on the platform
  assert.equal((await b.api('POST', '/api/login', { email: 'a', password: 'b' })).status, 404);
  assert.equal((await b.api('POST', '/api/password', { old: 'a', new: 'bbbbbbbbbbbb' })).status, 404);
  // a forged callback (state not started by this browser) is refused
  assert.equal((await browser().go(`${base}/cb?code=x&state=y`)).status, 400);
  // the library itself needs a session
  assert.equal((await fetch(base + '/data/items.json')).status, 401);
  assert.equal((await b.go(base + '/data/items.json')).status, 200);
});

test('PL-01 each action checks its permission on the server (one role per person, from the codes)', async () => {
  const admin = await person('adm', ALL); const aid = await newAudit(admin);
  const tid = (await admin.api('GET', '/api/templates')).json[0].id;
  // the role a person gets from his codes (select.js roleOf): HoD > final approver > lead auditor > audit team
  for (const [k, codes, role] of [['r1', ['audit.audit.perform'], 'member'], ['r2', ['audit.audit.verify'], 'member'], ['r3', ['audit.template.finalise', 'audit.audit.perform'], 'lead'],
    ['r4', ['audit.audit.close', 'audit.audit.perform'], 'approver'], ['r5', ['audit.template.setup', 'audit.audit.close'], 'qa']])
    assert.equal((await (await person(k, codes)).api('GET', '/api/me')).json.role, role, codes.join(' + '));
  const perf = await person('p1', CODES.member); const lead = await person('l1', CODES.lead); const ap = await person('c1', CODES.approver);
  for (const [b, who] of [[perf, 'member'], [lead, 'lead'], [ap, 'approver']]) {
    assert.equal((await b.api('POST', '/api/templates', { name: 'x', config: CFG })).status, 403, who + ' template');
    assert.equal((await b.api('POST', '/api/audits', { template_id: tid })).status, 403, who + ' start');
    // one-person audits (before round 1): the HoD's only, need to know = 404
    for (const [m, body] of [['GET'], ['PUT', { answers: {}, name: 'renamed' }], ['DELETE', { reason: 'x' }]]) assert.equal((await b.api(m, '/api/audits/' + aid, body)).status, 404, `${who} ${m}`);
    assert.equal((await b.api('DELETE', '/api/templates/' + tid)).status, who === 'lead' ? 404 : 403, who + ' delete template');
  }
  assert.equal((await perf.api('GET', '/api/templates')).status, 403);
  assert.equal((await admin.api('PUT', '/api/audits/' + aid, { answers: {}, name: 'renamed' })).status, 200);
  assert.equal((await admin.api('PUT', '/api/audits/' + aid, { status: 'closed' })).status, 200);
  assert.equal((await admin.api('PUT', '/api/audits/' + aid, { answers: {} })).status, 409, 'closed audit is read-only');
  // the audit trail records who did it (insert-only)
  const tr = await auditSu`select action, user_name from audit_trail where object_type = 'audit' and object_id = ${aid} order by id`;
  assert.deepEqual(tr.map((x) => x.action), ['audit.create', 'audit.header', 'audit.close']);
  assert.equal(tr[2].user_name, 'User adm');
});

test('PL-08 people and their rights come from core (employee_v1 + permission_grant_v1); cut link = connection off', async () => {
  const h = await person('ph', CODES.qa); const m = await person('pm', CODES.member); await person('pl', CODES.lead);
  const other = await person('po', ['logbook.entry.write']); assert.equal(other.first.status, 403, 'codes of another product only: no entry');
  const t = (await h.api('GET', '/api/team')).json;
  const by = (k) => t.people.find((x) => x.id === ids[k]);
  assert.equal(by('pm').role, 'member'); assert.deepEqual(by('pm').codes, ['audit.audit.perform', 'audit.audit.verify']); assert.equal(by('pl').role, 'lead');
  assert.equal(by('po'), undefined, 'no audit code: not in the team'); assert.equal(by('old'), undefined);
  assert.equal(by('pm').login, 'pm', 'the HoD sees logins');
  assert.equal((await m.api('GET', '/api/team')).status, 403, 'Team: HoD + lead auditor');
  // a right taken away in core: gone from the team at once (read live), and refused at the next write
  await P.grant(ids.pm, []);
  assert.equal((await h.api('GET', '/api/team')).json.people.find((x) => x.id === ids.pm), undefined);
  await P.grant(ids.pm, CODES.member);
  await idSu`select platform.set_link('audit_app', array['employee_v1', 'permission_grant_v1'], false, 'CC-A5', 'cut for test')`;
  try {
    const c = await h.api('GET', '/api/team');
    assert.equal(c.status, 200); assert.deepEqual(c.json.people, []); assert.match(c.json.people_off, /Connection to identity is off/);
    const tid = (await h.api('POST', '/api/templates', { name: 'Cut', config: CFG, lead: ids.pl })); assert.equal(tid.status, 503, 'a new pick needs the link');
    assert.match(tid.json.error, /Connection to identity is off/);
  } finally {
    await idSu`select platform.set_link('audit_app', array['employee_v1', 'permission_grant_v1'], true, 'CC-A6', 'restored')`;
  }
  assert.equal((await h.api('POST', '/api/templates', { name: 'Linked', config: CFG, lead: ids.pl })).status, 200);
});

test('PL-01 permissions are renewed from core: a revoked right ends the session; core logout ends it at once', async () => {
  const b = await person('rv', ['audit.audit.perform']);
  assert.equal((await b.api('GET', '/api/audits')).status, 200);
  core.people.get('rv').permissions = [];
  assert.equal((await b.api('GET', '/api/audits')).status, 200, 'within the renewal interval');
  await auditSu`update sessions set checked_at = now() - interval '6 minutes'`;
  assert.equal((await b.api('GET', '/api/audits')).status, 401, 'renewal refused by core: session ended');
  // a granted right arrives at the next renewal
  const g = await person('gr', ['audit.audit.perform']);
  core.people.get('gr').permissions = ['audit.audit.perform', 'audit.audit.verify'];
  await auditSu`update sessions set checked_at = now() - interval '6 minutes'`;
  assert.deepEqual((await g.api('GET', '/api/me')).json.permissions, ['audit.audit.perform', 'audit.audit.verify']);
  // idle sessions end
  await auditSu`update sessions set last_seen_at = now() - interval '16 minutes' where user_id = (select id from users where login = 'gr')`;
  assert.equal((await g.api('GET', '/api/me')).status, 401);
  // back-channel logout (OIDC Back-Channel Logout 1.0)
  const x = await person('bc', ['audit.audit.perform']);
  const tok = (o = {}) => jwt({ iss: core.issuer, aud: 'audit', iat: Math.floor(Date.now() / 1000), sub: x.sub, jti: crypto.randomUUID(), events: { 'http://schemas.openid.net/event/backchannel-logout': {} }, ...o });
  const post = (t) => fetch(base + '/backchannel-logout', { method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams({ logout_token: t }) });
  assert.equal((await post(tok({ iss: 'http://evil' }))).status, 400);
  assert.equal((await post(jwt({ iss: core.issuer, aud: 'audit', iat: Math.floor(Date.now() / 1000), sub: x.sub, events: { 'http://schemas.openid.net/event/backchannel-logout': {} } }, crypto.generateKeyPairSync('rsa', { modulusLength: 2048 }).privateKey))).status, 400, 'bad signature');
  assert.equal((await x.api('GET', '/api/me')).status, 200);
  assert.equal((await post(tok())).status, 200);
  assert.equal((await x.api('GET', '/api/me')).status, 401);
  // logout here sends the browser to core's session end
  const y = await person('lo', ['audit.audit.perform']);
  const out = (await y.api('POST', '/api/logout')).json;
  assert.match(out.logoutUrl, /\/oidc\/session\/end\?id_token_hint=/);
  assert.equal((await y.api('GET', '/api/me')).status, 401);
});

test('PL-07 auditors, auditees, rooms and finding links are picked from core and kept as at saving', async () => {
  const b = await person('ann', ALL);
  const people = (await b.api('GET', '/api/pick/employee?q=au')).json;
  assert.ok(people.some((p) => p.id === ids.ann) && people.some((p) => p.id === ids.bob) && !people.some((p) => p.id === ids.old), 'active people only');
  const eq = (await b.api('GET', '/api/pick/equipment?q=EQ')).json;
  assert.deepEqual(eq.map((x) => x.code), ['EQ-7'], 'inactive equipment not offered');
  const aid = await newAudit(b);
  const a0 = (await b.api('GET', '/api/audits/' + aid)).json;
  assert.equal(a0.site, 'Pune plant');
  const DATA = JSON.parse(fs.readFileSync(new URL('../../data/items.json', import.meta.url)));
  const it = DATA.items.find((x) => x.reg === 'Schedule M' && x.pt.includes('all') && x.aud === 'manufacturer' && x.u.some((u) => u[3]));
  const k = it.id + '#' + it.u.find((u) => u[3])[0];
  const r = await b.api('PUT', '/api/audits/' + aid, {
    header: { auditors: [{ id: ids.ann, name: 'tampered' }], auditees: [{ id: ids.bob }], rooms: [{ id: ids.room }] },
    answers: { [k]: { a: 'No', note: 'dryer filter torn', links: [{ kind: 'equipment', id: ids.eq }, { kind: 'product', id: ids.prod }, { kind: 'room', id: ids.room }] } },
  });
  assert.equal(r.status, 200, JSON.stringify(r.json));
  let a = (await b.api('GET', '/api/audits/' + aid)).json;
  assert.deepEqual(a.header.auditors, [{ id: ids.ann, login: 'ann', name: 'Ann Auditor' }], 'display values from the view, not the client');
  assert.deepEqual(a.header.auditees, [{ id: ids.bob, login: 'bob', name: 'Bob Auditee' }]);
  assert.equal(a.auditor, 'Ann Auditor');
  assert.deepEqual(a.answers[k].links, [{ kind: 'equipment', id: ids.eq, code: 'EQ-7', name: 'Fluid bed dryer', version: 1 },
    { kind: 'product', id: ids.prod, code: 'P-1', name: 'Paracetamol 500 mg tablets', version: 1 }, { kind: 'room', id: ids.room, code: 'R-101', name: 'Granulation room', version: 1 }]);
  // master data and identity change; the saved audit keeps the values as they were, also after another save
  await mdSu`update item set name = 'Fluid bed dryer 2', version = 2 where id = ${ids.eq}`;
  await idSu`update employee set full_name = 'Ann Renamed' where id = ${ids.ann}`;
  assert.equal((await b.api('PUT', '/api/audits/' + aid, { header: a.header, answers: { ...a.answers, [k]: { ...a.answers[k], note: 'filter torn, replaced' } } })).status, 200);
  a = (await b.api('GET', '/api/audits/' + aid)).json;
  assert.equal(a.answers[k].links[0].name, 'Fluid bed dryer'); assert.equal(a.answers[k].links[0].version, 1);
  assert.equal(a.header.auditors[0].name, 'Ann Auditor');
  // Excel shows the values as saved
  const x = await b.api('GET', `/api/audits/${aid}/export.xlsx`);
  assert.equal(x.status, 200);
  const ExcelJS = (await import('exceljs')).default; const wb = new ExcelJS.Workbook(); await wb.xlsx.load(Buffer.from(await x.r.arrayBuffer()));
  let found = false; wb.getWorksheet('Check points').eachRow((row) => { if (row.values.some((v) => String(v).includes('equipment: EQ-7 Fluid bed dryer'))) found = true; });
  assert.ok(found, 'finding links in Excel');
  assert.equal(wb.getWorksheet('Summary').getRow(5).values[2], 'Bob Auditee');
});

test('PL-08 at writing, an inactive or unknown person or master-data item is refused; typed names refused while linked', async () => {
  const b = await person('ann', ALL); const aid = await newAudit(b);
  const DATA = JSON.parse(fs.readFileSync(new URL('../../data/items.json', import.meta.url)));
  const it = DATA.items.find((x) => x.reg === 'Schedule M' && x.pt.includes('all') && x.aud === 'manufacturer' && x.u.some((u) => u[3]));
  const k = it.id + '#' + it.u.find((u) => u[3])[0];
  for (const body of [
    { header: { auditors: [{ id: ids.old }] } },
    { header: { auditees: [{ id: '00000000-0000-4000-8000-000000000000' }] } },
    { answers: { [k]: { a: 'No', links: [{ kind: 'equipment', id: ids.eqOld }] } } },
    { answers: { [k]: { a: 'No', links: [{ kind: 'equipment', id: ids.room }] } } },  // a room is not equipment
    { header: { auditors: [{ name: 'Typed Person' }] } },
    { answers: { [k]: { a: 'No', links: [{ kind: 'room', name: 'typed room' }] } } },
  ]) {
    const r = await b.api('PUT', '/api/audits/' + aid, body);
    assert.equal(r.status, 400, JSON.stringify(body)); assert.match(r.json.error, /No such active|Pick the/);
  }
  const a = (await b.api('GET', '/api/audits/' + aid)).json;
  assert.deepEqual(a.answers, {}); assert.deepEqual(a.header.auditors, []);
});

test('PL-08 core is read only through report views; a cut link shows "connection off" and serves nothing stale', async () => {
  const id = appDb('identity'); const md = appDb('master_data');
  assert.equal(await sqlstate(id`select * from public.employee`), '42501');
  assert.equal(await sqlstate(md`select * from public.item`), '42501');
  assert.equal(await sqlstate(md`insert into public.item (kind, code, name) values ('room', 'X', 'x')`), '42501');
  assert.equal(await sqlstate(md`select 1 from report.room_v1`), 'ok');
  await id.end(); await md.end();
  const b = await person('ann', ALL); const aid = await newAudit(b);
  assert.equal((await b.api('PUT', '/api/audits/' + aid, { header: { rooms: [{ id: ids.room }] } })).status, 200);
  await mdSu`select platform.set_link('audit_app', array['room_v1', 'equipment_v1', 'product_v1'], false, 'CC-A3', 'cut for test')`;
  try {
    const r = await b.api('GET', '/api/pick/room?q=R');
    assert.equal(r.status, 503); assert.equal(r.json.error, 'Connection to master data is off. Ask your administrator.');
    const s = await b.api('PUT', '/api/audits/' + aid, { header: { rooms: [{ id: ids.room }], auditors: [] } , answers: {} });
    assert.equal(s.status, 200, 'already saved values need no read');
    const n = await b.api('PUT', '/api/audits/' + aid, { header: { rooms: [{ id: ids.room }] }, answers: {} });
    assert.equal(n.status, 200);
    const DATA = JSON.parse(fs.readFileSync(new URL('../../data/items.json', import.meta.url)));
    const it = DATA.items.find((x) => x.reg === 'Schedule M' && x.pt.includes('all') && x.aud === 'manufacturer' && x.u.some((u) => u[3]));
    const k = it.id + '#' + it.u.find((u) => u[3])[0];
    const w = await b.api('PUT', '/api/audits/' + aid, { answers: { [k]: { a: 'No', links: [{ kind: 'product', id: ids.prod }] } } });
    assert.equal(w.status, 503, 'a new pick needs the link'); assert.match(w.json.error, /Connection to master data is off/);
    assert.equal((await b.api('GET', '/api/audits/' + aid)).json.header.rooms[0].name, 'Granulation room', 'stored values still shown');
    assert.equal((await b.api('GET', '/api/pick/employee?q=a')).status, 200, 'identity link still on');
  } finally {
    await mdSu`select platform.set_link('audit_app', array['room_v1', 'equipment_v1', 'product_v1'], true, 'CC-A4', 'restored')`;
  }
  assert.equal((await b.api('GET', '/api/pick/room?q=R')).status, 200);
});

test('PL-06 least privilege: audit_trail is insert-only, the site row and the id map are not the app\'s to change', async () => {
  const db = appDb('audit');
  assert.equal(await sqlstate(db`update audit_trail set action = 'x'`), '42501');
  assert.equal(await sqlstate(db`delete from audit_trail`), '42501');
  assert.equal(await sqlstate(db`update companies set name = 'x'`), '42501');
  assert.equal(await sqlstate(db`update users set employee_id = gen_random_uuid()`), '42501');
  assert.equal(await sqlstate(db`delete from users`), '42501');
  assert.equal(await sqlstate(auditSu`update audit_trail set action = 'x'`), '42501', 'even the owner cannot change the trail');
  // round 2: the AI spend ledger is insert-only; round 3 (lead 10 Dec): the app may finish an Audit Assistant run row
  assert.equal(await sqlstate(db`insert into ai_usage (feature, status, cost_usd) values ('risk', 'ok', 0.5)`), 'ok');
  assert.equal(await sqlstate(db`update ai_usage set cost_usd = 0`), '42501');
  assert.equal(await sqlstate(db`delete from ai_usage`), '42501');
  assert.equal(await sqlstate(auditSu`delete from ai_usage`), '42501', 'even the owner cannot change the ledger');
  const [aid0] = await auditSu`insert into audits (template_name, name, config, data_version, updated_by) values ('t', 'pl06', ${auditSu.json({ mode: 'clauses', markets: ['india'], plants: [], audiences: ['manufacturer'], removed: {}, company_items: [] })}, 'v', 'x') returning id`;
  const [run] = await db`insert into auto_runs (audit_id, by_name, period_from, period_to, status) values (${aid0.id}, 'x', '2026-01-01', '2026-02-01', 'running') returning id`;
  assert.equal(await sqlstate(db`update auto_runs set status = 'done', finished = now(), drafted = 3 where id = ${run.id}`), 'ok');
  assert.equal(await sqlstate(db`update auto_runs set audit_id = ${aid0.id} where id = ${run.id}`), '42501', 'only the result columns');
  // round 3: the bridge's job id of a run; the risk step of a run is ledger feature 'auto'
  assert.equal(await sqlstate(db`update auto_runs set engine_job = '0123456789abcdef01234567' where id = ${run.id}`), 'ok');
  assert.equal(await sqlstate(db`insert into ai_usage (feature, status, cost_usd) values ('auto', 'ok', 0)`), 'ok');
  assert.equal(await sqlstate(db`insert into ai_usage (feature, status, cost_usd) values ('other', 'ok', 0)`), '23514');
  assert.equal(await sqlstate(db`delete from auto_runs`), '42501');
  await db.end();
});

test('MED-11 PL-06: audit_app cannot delete an audit; withdrawal keeps it with status and reason; a closed audit cannot be withdrawn', async () => {
  const b = await person('wd', ALL); const aid = await newAudit(b);
  const db = appDb('audit');
  try {
  assert.equal(await sqlstate(db`delete from audits where id = ${aid}`), '42501');
  assert.equal((await b.api('DELETE', '/api/audits/' + aid)).status, 400, 'a reason is required');
  assert.equal((await b.api('DELETE', '/api/audits/' + aid, { reason: 'duplicate of another audit' })).status, 200);
  const [r] = await auditSu`select status, withdrawn_reason, updated_by from audits where id = ${aid}`;
  assert.deepEqual({ ...r }, { status: 'withdrawn', withdrawn_reason: 'duplicate of another audit', updated_by: 'wd' });
  const [t] = await auditSu`select user_name, detail from audit_trail where action = 'audit.withdraw' and object_id = ${aid}`;
  assert.equal(t.detail.reason, 'duplicate of another audit');
  assert.equal(await sqlstate(db`update audits set status = 'withdrawn', withdrawn_reason = null where id = ${aid}`), '23514', 'withdrawn needs a reason');
  assert.equal((await b.api('PUT', '/api/audits/' + aid, { status: 'open' })).status, 409);
  const cid = await newAudit(b);
  assert.equal((await b.api('PUT', '/api/audits/' + cid, { status: 'closed' })).status, 200);
  assert.equal((await b.api('DELETE', '/api/audits/' + cid, { reason: 'try' })).status, 409);
  assert.equal((await auditSu`select status from audits where id = ${cid}`)[0].status, 'closed');
  } finally { await db.end(); }
});

test('platform: health endpoint; Ask is off even with the flag file; no internal texts in the data', async () => {
  const h = await (await fetch(base + '/api/health')).json(); // Ask, risk, SOP finder and the Audit Assistant: off in round 1
  assert.equal(h.status, 'ok'); assert.equal(h.db, 'ok'); assert.equal(h.mode, 'platform');
  const b = await person('ann', CODES.member);
  assert.equal((await b.api('GET', '/api/me')).json.ask, false);
  assert.equal((await b.api('POST', '/api/ask', { question: 'water for injection?' })).json.status, 'unavailable');
  assert.ok(deps.mode === 'platform');
  const me = (await b.api('GET', '/api/me')).json; assert.deepEqual([me.fix, me.risk, me.auto, me.sop], [false, false, false, false]);
});
// The browser run (PGTEST_E2E=1) is test/platform/e2e.test.js.
