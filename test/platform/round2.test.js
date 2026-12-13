// Round 2 TODO (lead decisions after the round-1 review, 10 Dec 2026): 1. the gap warning counts only people holding
// audit.audit.verify; 2. Team page note on people with codes of two roles; 3. withdrawn = like closed (the HoD sees the
// content; list and page agree); 4. adding / removing a department is in the trail; 5. the site's name comes from the
// setting SITE_NAME (core and master data publish none), never the placeholder "Site". (6. auto_runs grant: platform.test.js PL-06.)
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { startPlatform } from './harness.js';
import { readyTemplate } from './_tpl.js';
const { auditLines } = await import('../../public/select.js');
const DATA = JSON.parse(fs.readFileSync(new URL('../../data/items.json', import.meta.url)));
const P = await startPlatform('r2-'); const db = P.auditSu;
const U = {}; const C = {};
for (const [k, role] of [['hod', 'qa'], ['ld', 'lead'], ['m1', 'member'], ['m2', 'member'], ['m3', 'member'], ['po', ['audit.audit.perform']], ['ap', 'approver'],
  ['two', ['audit.template.setup', 'audit.audit.close']], ['three', ['audit.audit.close', 'audit.template.finalise', 'audit.audit.verify']]]) { const b = await P.person(k, role); U[k] = b.sub; C[k] = P.as(b); }
test.after(() => P.close());
const tid = await readyTemplate(C.hod, C.ld, U.ld, { name: 'R2', config: { mode: 'points', markets: ['india'], plants: [] } });
const newAudit = async (name) => (await C.hod('POST', '/api/audits', { template_id: tid, name, flow: true })).j.id;

test('1. gap warning: only people holding the verify right count as verifier / re-verifier', async () => {
  const aid = await newAudit('Gaps'); const lines = auditLines(DATA, (await C.hod('GET', '/api/audits/' + aid)).j.config);
  const qs = lines.filter((l) => l.area === 'QS');
  // QS: auditor m1, verifier m2, no re-verifier; one point to "po" (auditor right only). Without the rule po would count
  // as the re-verifier of m1's points; he cannot verify (no right), so the QS points of m1 have no re-verifier.
  let r = await C.ld('POST', `/api/audits/${aid}/assign`, { areas: { QS: { answerer: U.m1, verifier: U.m2 } }, lines: { [qs[0].key]: { answerer: U.po } } });
  assert.equal(r.status, 200, JSON.stringify(r.j));
  const g = r.j.gaps.find((x) => x.area === 'QS'); assert.ok(g, JSON.stringify(r.j.gaps));
  assert.deepEqual([g.verify, g.reverify], [0, qs.length - 1], 'po\'s own point: m2 verifies, m1 re-verifies; the others: nobody re-verifies');
  assert.deepEqual((await C.hod('GET', '/api/audits/' + aid)).j.gaps.find((x) => x.area === 'QS'), g, 'the audit page says the same');
  const tr = (await C.ap('GET', `/api/audits/${aid}/trail`)).j.filter((t) => t.action === 'assigned with gaps');
  assert.equal(tr.length, 1); assert.match(tr[0].detail['areas lacking re-verifier'], /Quality/);
  // with a re-verifier slot: no gap; the re-verifier loses the verify right in core -> the gap is back
  r = await C.ld('POST', `/api/audits/${aid}/assign`, { areas: { QS: { answerer: U.m1, verifier: U.m2, reverifier: U.m3 } }, lines: { [qs[0].key]: { answerer: U.po } } });
  assert.deepEqual(r.j.gaps, []);
  await P.grant(U.m3, ['audit.audit.perform']);
  const g2 = (await C.hod('GET', '/api/audits/' + aid)).j.gaps.find((x) => x.area === 'QS');
  assert.deepEqual([g2.verify, g2.reverify], [0, qs.length], 'm3 cannot re-verify any more');
  assert.equal((await C.ap('GET', `/api/audits/${aid}/closing`)).j.gaps.length, 1, 'closing page too');
  await P.grant(U.m3, ['audit.audit.perform', 'audit.audit.verify']);
});

test('2. Team page: a person with codes of two roles gets a note; one role per person', async () => {
  const T = (await C.hod('GET', '/api/team')).j;
  const two = T.people.find((p) => p.id === U.two), three = T.people.find((p) => p.id === U.three), m1 = T.people.find((p) => p.id === U.m1);
  assert.equal(two.role, 'qa'); assert.equal(two.role_note, 'Has rights of 2 roles (HoD, final approver): only HoD is used here.');
  assert.equal(three.role, 'approver'); assert.equal(three.role_note, 'Has rights of 3 roles (final approver, lead auditor, audit team): only final approver is used here.');
  assert.equal(m1.role_note, undefined, 'auditor + verifier are one role (audit team)');
  assert.equal((await C.two('GET', '/api/me')).j.role, 'qa');
});

test('3. withdrawn = like closed: the HoD sees the content; the list and the page agree', async () => {
  const aid = await newAudit('Withdrawn'); const k = auditLines(DATA, (await C.hod('GET', '/api/audits/' + aid)).j.config).find((l) => l.area === 'QS').key;
  await C.ld('POST', `/api/audits/${aid}/assign`, { areas: { QS: { answerer: U.m1, verifier: U.m2, reverifier: U.m3 } } });
  await C.ld('POST', `/api/audits/${aid}/start`, {});
  assert.equal((await C.m1('POST', `/api/audits/${aid}/line`, { key: k, action: 'answer', a: 'Compliant', note: 'WD-SECRET' })).status, 200);
  const row = async () => (await C.hod('GET', '/api/audits')).j.find((x) => x.id === aid);
  assert.equal((await row()).hod_view, true, 'open: the HoD sees progress only');
  assert.equal((await C.hod('GET', `/api/audits/${aid}/trail`)).status, 403);
  assert.equal((await C.hod('DELETE', '/api/audits/' + aid, { reason: 'Started twice' })).status, 200);
  const li = await row(); assert.equal(li.status, 'withdrawn'); assert.ok(!li.hod_view, 'list: no HoD progress view'); assert.equal(li.ready, false);
  const pg = (await C.hod('GET', '/api/audits/' + aid)).j; assert.ok(!pg.hod_view, 'page: no HoD progress view'); assert.equal(pg.answers[k].note, 'WD-SECRET');
  for (const sub of ['/trail', '/export.xlsx', '/export.pdf', '/closing']) assert.equal((await C.hod('GET', `/api/audits/${aid}${sub}`)).status, 200, sub);
  assert.ok(!(await C.hod('GET', `/api/audits/${aid}/closing`)).j.hod_view);
  // nothing can change on it
  assert.equal((await C.m1('POST', `/api/audits/${aid}/line`, { key: k, action: 'answer', a: 'Compliant' })).status, 403);
  assert.equal((await C.hod('POST', `/api/audits/${aid}/reopen`, { reason: 'x' })).status, 409);
  assert.equal((await C.ap('POST', `/api/audits/${aid}/close`, {})).status, 409);
});

test('4. adding and removing a department is in the audit trail (HoD only)', async () => {
  assert.equal((await C.hod('POST', '/api/team/departments', { name: 'Stores R2' })).status, 200);
  assert.equal((await C.hod('POST', '/api/team/departments', { name: 'Stores R2' })).status, 200, 'already there: no second entry');
  assert.equal((await C.m1('DELETE', '/api/team/departments', { name: 'Stores R2' })).status, 403);
  assert.equal((await C.hod('DELETE', '/api/team/departments', { name: 'Stores R2' })).status, 200);
  assert.equal((await C.hod('DELETE', '/api/team/departments', { name: 'Stores R2' })).status, 200, 'gone already: no entry');
  const tr = await db`select action, user_name, user_login, detail from audit_trail where object_type = 'department' and detail->>'name' = 'Stores R2' order by id`;
  assert.deepEqual(tr.map((t) => t.action), ['department added', 'department removed']);
  assert.equal(tr[1].user_name, 'User hod'); assert.equal(tr[1].user_login, 'r2-hod');
});

test('5. the site name is the setting SITE_NAME, never the placeholder "Site"', async () => {
  const aid = await newAudit('Site');
  assert.equal((await C.hod('GET', '/api/audits/' + aid)).j.site, 'Pune plant');
  // an audit / template saved before with the database placeholder shows the setting
  await db`update audits set site = 'Site' where id = ${aid}`; await db`update templates set site = 'Site' where id = ${tid}`;
  assert.equal((await C.hod('GET', '/api/audits/' + aid)).j.site, 'Pune plant');
  assert.equal((await C.hod('GET', '/api/audits')).j.find((x) => x.id === aid).site, 'Pune plant');
  assert.equal((await C.hod('GET', '/api/templates/' + tid)).j.site, 'Pune plant');
  assert.deepEqual((await C.hod('GET', '/api/team')).j.sites, ['Pune plant']);
  assert.equal((await C.m1('GET', '/api/me')).j.company, 'Pune plant');
});

test('5b. one site: an empty stored site shows the one site everywhere; the site list has exactly that one entry', async () => {
  const aid = await newAudit('No site');
  await db`update audits set site = null where id = ${aid}`; await db`update templates set site = '' where id = ${tid}`;
  assert.equal((await C.hod('GET', '/api/audits/' + aid)).j.site, 'Pune plant');
  assert.deepEqual((await C.hod('GET', '/api/audits/' + aid)).j.sites, ['Pune plant']); // one entry: the screen pre-selects it
  assert.equal((await C.hod('GET', '/api/audits')).j.find((x) => x.id === aid).site, 'Pune plant');
  assert.equal((await C.hod('GET', '/api/templates/' + tid)).j.site, 'Pune plant');
  assert.equal((await C.hod('GET', '/api/templates')).j.find((x) => x.id === tid).site, 'Pune plant');
  assert.deepEqual((await C.hod('GET', '/api/team')).j.sites, ['Pune plant']);
  // a new audit stores the one site itself (the server sets it; the screen's choice cannot change it)
  const a2 = await newAudit('Stored site');
  assert.equal((await db`select site from audits where id = ${a2}`)[0].site, 'Pune plant');
  // the screens: one site -> no empty choice; headers fall back to the user's site
  const app = fs.readFileSync(new URL('../../public/app.js', import.meta.url), 'utf8');
  assert.match(app, /if \(opts\.length === 1\) return h\('select', \{\}, h\('option', \{ value: opts\[0\], selected: true \}/);
  assert.match(app, /const x = site \|\| ME\?\.company/);
});

test('(a) an auditor whose points are all answered keeps his audit listed, with the state of his points', async () => {
  const aid = await newAudit('Done list'); const k = auditLines(DATA, (await C.hod('GET', '/api/audits/' + aid)).j.config).find((l) => l.area === 'QS').key;
  await C.ld('POST', `/api/audits/${aid}/assign`, { areas: { QS: { answerer: U.m1, verifier: U.m2, reverifier: U.m3 } }, lines: { [k]: { answerer: U.po } } });
  await C.ld('POST', `/api/audits/${aid}/start`, {});
  let row = (await C.po('GET', '/api/audits')).j.find((x) => x.id === aid);
  assert.deepEqual([row.mine.answer, row.own_total, row.own_states.open], [1, 1, 1]);
  assert.equal((await C.po('POST', `/api/audits/${aid}/line`, { key: k, action: 'answer', a: 'Compliant' })).status, 200);
  row = (await C.po('GET', '/api/audits')).j.find((x) => x.id === aid);
  assert.ok(row, 'still listed'); assert.deepEqual([row.mine.answer + row.mine.verify + row.mine.reverify, row.own_total], [0, 1]);
  assert.deepEqual(row.own_states, { answered: 1 }, 'the page says "Done: 1 waiting for verify"');
});
