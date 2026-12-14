// Internal audit flow (owner 29 Nov 2026): roles, assign, answer -> verify -> re-verify, send back, four-eyes rule in code,
// insert-only audit trail, close rules, company items in the flow, Excel + PDF new fields. Throwaway DB.
// Ported to the platform (round 1, 10 Dec 2026): people are core employees with this product's codes; "another
// company" = a core employee without any audit code; delete = withdraw (MED-11); risk suggestions are not switched on.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { leadAudit } from './_tpl.js';
import { startPlatform, sqlstate } from './harness.js';
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'macf-'));
const { auditLines } = await import('../../public/select.js');
const DATA = JSON.parse(fs.readFileSync(new URL('../../data/items.json', import.meta.url)));
const P = await startPlatform('fl-'); const db = P.auditSu;
const U = {}; const CC = {};
for (const [k, role] of [['qa', 'qa'], ['ld', 'lead'], ['m1', 'member'], ['m2', 'member'], ['m3', 'member'], ['m4', 'member'], ['ap', 'approver'], ['x', ['logbook.entry.write']]]) {
  const b = await P.person(k, role); U[k] = b.sub; CC[k] = P.as(b);
}
async function login(k) { return CC[k]; }
test.after(() => { P.close(); if (!process.env.KEEP) fs.rmSync(tmp, { recursive: true }); });

test('internal audit flow end to end', async () => {
  const Q = await login('qa'), AP = await login('ap'), LD = await login('ld'), M1 = await login('m1'), M2 = await login('m2'), M3 = await login('m3'), M4 = await login('m4');
  const cfg = { markets: ['india'], plants: [] };
  assert.equal((await M1('POST', '/api/templates', { name: 'T', config: cfg })).status, 403, 'member cannot make templates');
  // owner 9 Dec: HoD shell -> the lead adds the company point and finalises
  const { readyTemplate } = await import('./_tpl.js');
  const tid = await readyTemplate(Q, LD, U.ld, { name: 'T', config: cfg }, { company_items: [{ area: 'QS', title: 'Own', ref: 'SOP-QA-9', text: 'QA head signs every PQR.' }] });
  assert.equal((await M1('POST', '/api/audits', { template_id: tid, flow: true })).status, 403, 'member cannot start an internal audit');
  const aid = await leadAudit(Q, LD, U.ld, tid, 'Flow 1');
  const a0 = (await Q('GET', '/api/audits/' + aid)).j; assert.deepEqual(a0.flow, { areas: {}, lines: {}, names: { [U.ld]: 'User ld' }, lead: U.ld }, 'the template lead comes with it'); assert.equal(a0.planned, true, 'not started');
  const lines = auditLines(DATA, a0.config); const qs = lines.filter((l) => l.area === 'QS');
  const k1 = qs.find((l) => l.kind === 'unit').key, k2 = qs.filter((l) => l.kind === 'unit')[1].key, kc = qs.find((l) => l.kind === 'company').key;
  const line = (C, b) => C('POST', `/api/audits/${aid}/line`, b);

  // assign: four-eyes in the assignment too (departments come from the HoD's list; other test files share the database)
  assert.equal((await Q('POST', '/api/team/departments', { name: 'QA' })).status, 200);
  let r = await LD('POST', `/api/audits/${aid}/assign`, { areas: { QS: { answerer: U.m1, verifier: U.m1 } } }); assert.equal(r.status, 400);
  assert.equal((await M1('POST', `/api/audits/${aid}/assign`, { areas: { QS: { answerer: U.m1 } } })).status, 404, 'only the lead assigns (not on the audit yet: 404)');
  assert.equal((await Q('POST', `/api/audits/${aid}/assign`, { areas: { QS: { answerer: U.m1 } } })).status, 403, 'owner 13 Dec: not the HoD');
  assert.equal((await LD('POST', `/api/audits/${aid}/assign`, { areas: { QS: { answerer: U.x } } })).status, 400, 'a core employee without audit rights');
  r = await LD('POST', `/api/audits/${aid}/assign`, { areas: { QS: { dept: 'QA', answerer: U.m1, verifier: U.m2, reverifier: U.m3 } } }); assert.equal(r.status, 200);
  r = await LD('POST', `/api/audits/${aid}/assign`, { areas: { QS: { dept: 'QA', answerer: U.m1, verifier: U.m2, reverifier: U.m3 } }, lines: { [k2]: { answerer: U.m4 } } }); assert.equal(r.status, 200, 'single points: the lead (members only, ACL 9 Dec)');
  assert.equal((await LD('POST', `/api/audits/${aid}/assign`, { areas: { QS: { answerer: U.m1, verifier: U.m2 } }, lines: { [k2]: { answerer: U.m2 } } })).status, 400, 'line answerer = area verifier');
  assert.equal((await LD('POST', `/api/audits/${aid}/start`, {})).status, 200);

  // answer: only the assigned person; conditionally needs a condition; risks need a level
  assert.equal((await line(M2, { key: k1, action: 'answer', a: 'Compliant' })).status, 403);
  assert.equal((await line(M1, { key: k1, action: 'answer', a: 'Maybe' })).status, 400);
  assert.equal((await line(M1, { key: k1, action: 'answer', a: 'Conditionally compliant' })).status, 400, 'condition text required');
  assert.equal((await line(M1, { key: k1, action: 'answer', a: 'Conditionally compliant', cond: 'x', risks: [{ risk: 'mix-up' }] })).status, 400, 'risk level required');
  r = await line(M1, { key: k1, action: 'answer', a: 'Conditionally compliant', cond: 'New SOP effective by 15 Dec', ev: 'SOP-QA-001 v3', note: 'Draft SOP seen', grade: 'major',
    risks: [{ risk: 'Wrong batch released', level: 'High', mitigation: 'Interim QA check' }] });
  assert.equal(r.status, 200); assert.equal(r.j.v.st, 'answered'); assert.equal(r.j.v.ans.id, U.m1); assert.equal(r.j.v.risks[0].src, 'manual');
  assert.equal((await line(M1, { key: k1, action: 'answer', a: 'Compliant', risks: [{ risk: 'r', level: 'Low' }] })).j.v.risks, undefined, 'no risks when met');
  await line(M1, { key: k1, action: 'answer', a: 'Conditionally compliant', cond: 'New SOP effective by 15 Dec', ev: 'SOP-QA-001 v3', grade: 'major', risks: [{ risk: 'Wrong batch released', level: 'High', mitigation: 'Interim QA check' }] });
  assert.equal((await line(Q, { key: k1, action: 'answer', a: 'Compliant' })).status, 403, 'QA is not the assignee');
  // PUT of the answers blob cannot bypass the flow
  assert.equal((await M1('PUT', '/api/audits/' + aid, { answers: { [k1]: { a: 'Compliant', st: 'reverified' } } })).status, 403);
  await Q('PUT', '/api/audits/' + aid, { answers: { [k1]: { a: 'Compliant', st: 'reverified' } }, audit_date: '2026-12-10' });
  assert.equal((await AP('GET', '/api/audits/' + aid)).j.answers[k1].st, 'answered', 'answers ignored in PUT');

  // verify: four-eyes
  assert.equal((await line(M1, { key: k1, action: 'verify' })).status, 403, 'answerer cannot verify');
  assert.equal((await line(M3, { key: k1, action: 'verify' })).status, 403, 'only the assigned verifier');
  assert.equal((await line(M2, { key: k1, action: 'reverify' })).status, 403);
  assert.equal((await line(M2, { key: k1, action: 'verify', comment: 'SOP draft checked', rd: [{ ok: true }] })).j.v.st, 'verified');
  assert.equal((await line(M1, { key: k1, action: 'answer', a: 'Compliant' })).status, 403, 'locked after verify');
  assert.equal((await line(M2, { key: k1, action: 'reverify' })).status, 403, 'verifier cannot re-verify');
  assert.equal((await line(M1, { key: k1, action: 'reverify' })).status, 403, 'answerer cannot re-verify');
  // re-verifier sends back -> returned to the answerer, verify cleared
  assert.equal((await line(M3, { key: k1, action: 'return' })).status, 400, 'reason required');
  r = await line(M3, { key: k1, action: 'return', reason: 'Attach the training record', rd: [{ ok: true }] }); assert.equal(r.j.v.st, 'returned'); assert.equal(r.j.v.ver, undefined);
  await line(M1, { key: k1, action: 'answer', a: 'Conditionally compliant', cond: 'New SOP effective by 15 Dec', ev: 'SOP-QA-001 v3; TR-22', grade: 'major', risks: [{ risk: 'Wrong batch released', level: 'High', mitigation: 'Interim QA check' }] });
  await line(M2, { key: k1, action: 'verify', comment: 'ok', rd: [{ ok: true }] });
  assert.equal((await line(M3, { key: k1, action: 'reverify', comment: 'ok now', rd: [{ ok: true }] })).j.v.st, 'reverified');

  // line-level assignment: m4 answers k2; company item goes through the same flow
  assert.equal((await line(M1, { key: k2, action: 'answer', a: 'N/A' })).status, 403, 'line reassigned to m4');
  assert.equal((await line(M4, { key: k2, action: 'answer', a: 'N/A' })).status, 200);
  assert.equal((await line(M1, { key: kc, action: 'answer', a: 'Partially compliant', note: 'two PQRs unsigned' })).status, 200);
  assert.equal((await line(M2, { key: kc, action: 'verify' })).status, 200);

  // lists + my work
  const l2 = (await M3('GET', '/api/audits')).j.find((x) => x.id === aid);
  assert.equal(l2.flow, true); assert.equal(l2.mine.reverify, 1); assert.equal(l2.fs, undefined, 'members get no whole-audit counts (ACL 9 Dec)');
  const lq = (await AP('GET', '/api/audits')).j.find((x) => x.id === aid); assert.equal(lq.fs.reverified, 1); assert.equal(lq.cond, 1); assert.equal(lq.partial, 1);

  // trail: every step, insert-only
  const tr = (await AP('GET', `/api/audits/${aid}/trail`)).j; // the full trail: HoD + final approver (ACL 9 Dec); members get their points' rows
  const acts = tr.map((t) => t.action);
  for (const w of ['audit created', 'assigned', 'audit started', 'answered', 'verified', 'sent back', 're-verified', 'details changed']) assert.ok(acts.includes(w), w);
  assert.ok(tr.find((t) => t.action === 'sent back').detail.reason === 'Attach the training record');
  assert.equal(await sqlstate(db`update audit_trail set action = 'x' where object_id = ${aid}`), '42501', 'insert-only');
  assert.equal(await sqlstate(db`delete from audit_trail where object_id = ${aid}`), '42501', 'insert-only');

  // exports
  r = await AP('GET', `/api/audits/${aid}/export.xlsx`); assert.equal(r.status, 200);
  const ExcelJS = (await import('exceljs')).default; const wb = new ExcelJS.Workbook(); await wb.xlsx.load(Buffer.from(await r.arrayBuffer()));
  const ws = wb.getWorksheet('Check points'); const hdr = ws.getRow(1).values;
  for (const c of ['Status', 'Condition', 'Evidence seen', 'Risk assessment', 'Answered by', 'Verified by', 'Re-verified by', 'Auditor dept', 'Verifier dept', 'Re-verifier dept', 'Auditor']) assert.ok(hdr.includes(c), c);
  let found = false; ws.eachRow((row) => { const v = row.values.join('|'); if (v.includes('New SOP effective by 15 Dec')) { found = true; assert.ok(v.includes('[High] Wrong batch released') && v.includes('User m3') && v.includes('Conditionally compliant')); } });
  assert.ok(found); assert.ok(wb.getWorksheet('Audit trail').rowCount >= tr.length + 1);
  r = await AP('GET', `/api/audits/${aid}/export.pdf`); assert.equal(r.status, 200);
  fs.writeFileSync(path.join(tmp, 'f.pdf'), Buffer.from(await r.arrayBuffer()));
  const txt = execFileSync('pdftotext', ['-layout', path.join(tmp, 'f.pdf'), '-']).toString().replace(/\s+/g, ' ');
  for (const w of ['Internal audit', 'Condition:', 'New SOP effective', 'Wrong batch released', 'Re-verified: User m3', 'Audit trail', 'Attach the training record']) assert.ok(txt.includes(w), w);

  // close: QA only, reason needed while lines are not re-verified; closed = no answers; re-open needs a reason
  assert.equal((await M1('POST', `/api/audits/${aid}/close`, {})).status, 403);
  assert.equal((await Q('POST', `/api/audits/${aid}/close`, {})).status, 403, 'lead 10 Dec: only the final approver closes');
  assert.equal((await AP('POST', `/api/audits/${aid}/close`, {})).status, 400);
  assert.equal((await AP('POST', `/api/audits/${aid}/close`, { reason: 'Scope limited to QS this round' })).status, 400, 'owner 9 Dec: every point decided first');
  const all = (await db`select answers from audits where id = ${aid}`)[0].answers;
  for (const l of lines) all[l.key] = { a: 'Compliant', ...all[l.key], st: 'reverified' };
  await db`update audits set answers = ${db.json(all)} where id = ${aid}`;
  assert.equal((await Q('POST', `/api/audits/${aid}/close`, { comment: 'Approved' })).status, 403, 'HoD: readiness only, even when every point is decided');
  assert.equal((await AP('POST', `/api/audits/${aid}/close`, { comment: 'Approved' })).status, 409, 'owner 14 Dec (1.28.61 rule): its CAPAs must be sent to QMS first');
  await P.qmsAccept(AP, aid);
  assert.equal((await AP('POST', `/api/audits/${aid}/close`, { comment: 'Approved' })).status, 200);
  assert.equal((await line(M1, { key: k2, action: 'answer', a: 'Compliant' })).status, 403);
  assert.equal((await Q('POST', `/api/audits/${aid}/reopen`, {})).status, 400);
  assert.equal((await Q('POST', `/api/audits/${aid}/reopen`, { reason: 'More areas' })).status, 200);
  // delete = withdraw with a reason (MED-11): the audit and its trail stay
  const n = tr.length;
  assert.equal((await M1('DELETE', '/api/audits/' + aid, { reason: 'x' })).status, 403);
  assert.equal((await Q('DELETE', '/api/audits/' + aid, { reason: 'Planned again for January' })).status, 200);
  assert.equal((await Q('GET', '/api/audits/' + aid)).j.status, 'withdrawn');
  assert.ok((await db`select count(*)::int n from audit_trail where object_type = 'audit' and object_id = ${aid}`)[0].n >= n + 3);
});

test('team (platform): people and rights from core; the HoD keeps the department list; members have no Team', async () => {
  const Q = await login('qa'), M1 = await login('m1'), LD = await login('ld');
  assert.equal((await M1('POST', '/api/team/users', { email: 'n@f.test', name: 'N' })).status, 403);
  assert.equal((await Q('POST', '/api/team/users', { email: 'n@f.test', name: 'New One', dept: 'QC' })).status, 404, 'logins are made in Medhanta');
  assert.equal((await Q('POST', '/api/team/departments', { name: 'Production' })).status, 200);
  assert.equal((await LD('POST', '/api/team/departments', { name: 'Z' })).status, 403, 'the lead reads the team only');
  assert.equal((await M1('GET', '/api/team')).status, 403, 'Team = HoD + lead auditor only');
  const t = (await Q('GET', '/api/team')).j; assert.ok(t.departments.includes('Production')); assert.equal(t.people.find((x) => x.id === U.m1).role, 'member');
  assert.equal(t.people.find((x) => x.id === U.x), undefined, 'no audit code: not in the team');
  assert.equal((await Q('DELETE', '/api/team/departments', { name: 'Production' })).status, 200);
  assert.ok(!(await Q('GET', '/api/team')).j.departments.includes('Production'));
  const me = (await M1('GET', '/api/me')).j; assert.equal(me.role, 'member'); assert.equal(me.id, U.m1);
});

test('AI parts are not switched on: risk suggestions answer "unavailable" with the same access rule', async () => {
  const Q = await login('qa'), M1 = await login('m1'), M2 = await login('m2');
  const tid = (await Q('POST', '/api/templates', { name: 'R', config: { markets: ['india'], plants: [] }, lead: U.ld })).j.id;
  const LD = await login('ld');
  const aid = await leadAudit(Q, LD, U.ld, tid, 'Risk 1');
  const k = auditLines(DATA, (await Q('GET', '/api/audits/' + aid)).j.config).find((l) => l.area === 'QS').key;
  await LD('POST', `/api/audits/${aid}/assign`, { areas: { QS: { answerer: U.m1, verifier: U.m2 } } });
  await LD('POST', `/api/audits/${aid}/start`, {});
  const ask = (C) => C('POST', `/api/audits/${aid}/risk`, { key: k, a: 'Not compliant', note: 'Five loose pre-printed labels were found in the product fridge.' });
  assert.equal((await ask(M1)).j.status, 'unavailable'); assert.equal((await M1('GET', '/api/me')).j.risk, false);
  assert.equal((await ask(M2)).status, 403, 'only whoever may answer the line');
  assert.equal((await M1('POST', `/api/audits/${aid}/sop`, { key: k })).status, 400, 'not an audit point (clause audit)');
  assert.equal((await Q('POST', `/api/audits/${aid}/auto`, {})).status, 200); assert.equal((await Q('GET', `/api/audits/${aid}/auto`)).j.status, 'none');
});
