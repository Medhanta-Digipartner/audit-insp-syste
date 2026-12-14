// Owner 14 Dec 2026: the final approver sends all CAPAs of an audit to QMS with one button; QMS files and accepts them
// (stand-in: qms.sql qcapa / report.capa_v1); approve and reject open only when every CAPA is accepted in QMS. Tests:
// idempotent send, server gate on approve / reject (close), status read from QMS, re-send of a cancelled CAPA, the
// published view report.capa_request_v1, who may send / read, no CAPA = no wait, QMS link cut.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { leadAudit } from './_tpl.js';
import { startPlatform, sqlstate, SU, APP } from './harness.js';
import postgres from 'postgres';
const { auditLines } = await import('../../public/select.js');
const DATA = JSON.parse(fs.readFileSync(new URL('../../data/items.json', import.meta.url)));
const P = await startPlatform('cq-'); const db = P.auditSu; const qms = P.qmsSu;
const U = {}; const C = {};
for (const [k, role] of [['hod', 'qa'], ['lead', 'lead'], ['m1', 'member'], ['m2', 'member'], ['m3', 'member'], ['ap', 'approver'], ['vw', 'viewer']]) {
  const b = await P.person(k, role, 'User ' + k); U[k] = b.sub; C[k] = P.as(b);
}
test.after(() => P.close());

// an audit with every point decided: k1 Not compliant (2 risk rows), k2 Partially compliant, the rest Compliant
async function decidedAudit(name, notMet = true) {
  const tid = (await C.hod('POST', '/api/templates', { name, config: { markets: ['india'], plants: [] }, lead: U.lead })).j.id;
  const aid = await leadAudit(C.hod, C.lead, U.lead, tid, name);
  assert.equal((await C.lead('POST', `/api/audits/${aid}/assign`, { areas: { QS: { answerer: U.m1, verifier: U.m2, reverifier: U.m3 } } })).status, 200);
  assert.equal((await C.lead('POST', `/api/audits/${aid}/start`, {})).status, 200);
  const a = (await C.ap('GET', '/api/audits/' + aid)).j; const lines = auditLines(DATA, a.config);
  const qs = lines.filter((l) => l.area === 'QS'); const [k1, k2] = [qs[0].key, qs[1].key];
  const line = (X, b) => X('POST', `/api/audits/${aid}/line`, b);
  if (notMet) {
    const risks = [{ risk: 'Wrong batch released', level: 'High', mitigation: 'Interim QA check of every release' }, { risk: 'Late SOP', level: 'Low', mitigation: 'Track the SOP' }];
    assert.equal((await line(C.m1, { key: k1, action: 'answer', a: 'Not compliant', note: 'No release SOP in force', ev: 'SOP list', grade: 'major', risks })).status, 200);
    assert.equal((await line(C.m2, { key: k1, action: 'verify', rd: [{ ok: true }, { ok: true }] })).status, 200);
    assert.equal((await line(C.m3, { key: k1, action: 'reverify', rd: [{ ok: true }, { ok: true }] })).status, 200);
  }
  return { aid, lines, k1, k2, line };
}
const finish = async (aid, lines, extra = {}) => {
  const all = (await db`select answers from audits where id = ${aid}`)[0].answers;
  for (const l of lines) if (!all[l.key]) all[l.key] = { a: 'Compliant', st: 'reverified' };
  Object.assign(all, extra);
  await db`update audits set answers = ${db.json(all)} where id = ${aid}`;
};

test('send all CAPAs: idempotent, published for QMS, status read back, server gate on approve and reject', async () => {
  const { aid, lines, k1, k2 } = await decidedAudit('CAPA audit 1');
  // not every point decided: the CAPAs wait
  let r = await C.ap('POST', `/api/audits/${aid}/capas`, {}); assert.equal(r.status, 400, 'every point decided first');
  await finish(aid, lines, { [k2]: { a: 'Partially compliant', note: 'Two PQRs unsigned', st: 'reverified' } });
  // read: the two CAPAs, nothing sent; approve and reject both refused (409), with the plain reason
  let cs = (await C.ap('GET', `/api/audits/${aid}/capas`)).j;
  assert.equal(cs.total, 2); assert.equal(cs.sendable, 2); assert.equal(cs.all_accepted, false); assert.deepEqual(cs.items.map((i) => i.state), ['unsent', 'unsent']);
  r = await C.ap('POST', `/api/audits/${aid}/close`, { comment: 'ok' }); assert.equal(r.status, 409); assert.match(r.j.error, /2 of 2 CAPAs are not accepted in QMS/);
  r = await C.ap('POST', `/api/audits/${aid}/close`, { decision: 'reject', comment: 'no' }); assert.equal(r.status, 409, 'reject waits too');
  // who may send: only the final approver
  for (const k of ['hod', 'lead', 'm1', 'vw']) assert.ok([403, 404].includes((await C[k]('POST', `/api/audits/${aid}/capas`, {})).status), k);
  // send: two rows, references CLEAR-<audit>-<n>; a second click sends nothing
  r = await C.ap('POST', `/api/audits/${aid}/capas`, {}); assert.equal(r.status, 200); assert.equal(r.j.sent, 2);
  assert.deepEqual(r.j.items.map((i) => i.state), ['waiting', 'waiting']);
  r = await C.ap('POST', `/api/audits/${aid}/capas`, {}); assert.equal(r.status, 200); assert.equal(r.j.sent, 0, 'idempotent');
  const sends = await db`select * from capa_sends where audit_id = ${aid} order by id`;
  assert.equal(sends.length, 2); assert.deepEqual(sends.map((s) => s.ref), [`CLEAR-${aid}-1`, `CLEAR-${aid}-2`]);
  assert.equal(await sqlstate(db`update capa_sends set ref = 'x' where audit_id = ${aid}`), '42501', 'insert-only');
  assert.equal(await sqlstate(db`delete from capa_sends where audit_id = ${aid}`), '42501', 'insert-only');
  // what QMS reads: report.capa_request_v1 with the words as at sending (QMS's link; here as the owner)
  const pub = await db`select * from report.capa_request_v1 where audit_id = ${aid} order by ref`;
  const p1 = pub.find((x) => x.point_key === k1);
  assert.equal(p1.audit_name, 'CAPA audit 1'); assert.equal(p1.finding, 'Not compliant'); assert.equal(p1.grade, 'major'); assert.equal(p1.observation, 'No release SOP in force');
  assert.equal(p1.risks[0].mitigation, 'Interim QA check of every release'); assert.equal(p1.sent_by, 'User ap'); assert.equal(p1.site, 'Pune plant'); assert.ok(p1.clauses.length > 0, 'clause refs');
  assert.ok(p1.read_at && p1.data_as_of);
  const trail = (await C.ap('GET', `/api/audits/${aid}/trail`)).j.filter((t) => t.action === 'CAPA sent to QMS');
  assert.equal(trail.length, 2); assert.equal(trail[0].detail.reference, `CLEAR-${aid}-1`);
  // QMS files them (status open: waiting for QA) -> still refused
  await qms`insert into qcapa (capa_number, status, status_text, source_ref) values ('QCAPA-2026-0101', 'open', 'Waiting for QA approval of the plan', ${sends[0].ref}),
    ('QCAPA-2026-0102', 'open', 'Being planned', ${sends[1].ref})`;
  cs = (await C.ap('GET', `/api/audits/${aid}/capas`)).j;
  const byRef = (ref) => cs.items.find((i) => i.ref === ref);
  assert.equal(byRef(sends[0].ref).qms_number, 'QCAPA-2026-0101'); assert.equal(byRef(sends[1].ref).qms_number, 'QCAPA-2026-0102');
  assert.deepEqual(cs.items.map((i) => i.state), ['open', 'open']);
  assert.equal(cs.items.find((i) => i.ref === sends[0].ref).qms_status, 'Waiting for QA approval of the plan');
  assert.equal((await C.ap('POST', `/api/audits/${aid}/close`, { comment: 'ok' })).status, 409);
  // QA approves one plan; the other is rejected (cancelled) -> a click sends only that one again, with a new reference
  await qms`update qcapa set status = 'in_progress', status_text = 'Being implemented' where capa_number = 'QCAPA-2026-0101'`;
  await qms`update qcapa set status = 'cancelled', status_text = 'Rejected' where capa_number = 'QCAPA-2026-0102'`;
  cs = (await C.ap('GET', `/api/audits/${aid}/capas`)).j; assert.equal(cs.accepted, 1); assert.equal(cs.sendable, 1);
  r = await C.ap('POST', `/api/audits/${aid}/capas`, {}); assert.equal(r.j.sent, 1);
  const again = (await db`select * from capa_sends where audit_id = ${aid} order by id`).at(-1);
  assert.equal(again.ref, `CLEAR-${aid}-3`); assert.equal(again.attempt, 2); assert.equal(again.line_key, sends[1].line_key);
  assert.equal((await C.ap('POST', `/api/audits/${aid}/close`, { comment: 'ok' })).status, 409);
  await qms`insert into qcapa (capa_number, status, status_text, source_ref) values ('QCAPA-2026-0103', 'closed', 'Closed', ${again.ref})`;
  cs = (await C.ap('GET', `/api/audits/${aid}/capas`)).j; assert.equal(cs.all_accepted, true); assert.equal(cs.sendable, 0);
  // now reject and approve work; the closed audit's CAPAs stay readable (HoD after closing, viewer) but nothing more is sent
  assert.equal((await C.ap('POST', `/api/audits/${aid}/close`, { decision: 'reject', comment: 'One more look' })).status, 200);
  assert.equal((await C.ap('POST', `/api/audits/${aid}/close`, { comment: 'Approved' })).status, 200);
  assert.equal((await C.hod('GET', '/api/audits/' + aid)).j.status, 'closed');
  for (const k of ['hod', 'vw', 'ap']) assert.equal((await C[k]('GET', `/api/audits/${aid}/capas`)).j.all_accepted, true, k);
  assert.equal((await C.ap('POST', `/api/audits/${aid}/capas`, {})).status, 409, 'closed');
});

test('who reads the CAPA list; no CAPA = approve directly; QMS link cut = approval waits', async () => {
  const { aid, lines } = await decidedAudit('CAPA audit 2');
  // the HoD while open, the lead and the audit team do not see it
  assert.equal((await C.hod('GET', `/api/audits/${aid}/capas`)).status, 403);
  assert.equal((await C.lead('GET', `/api/audits/${aid}/capas`)).status, 403);
  assert.equal((await C.m1('GET', `/api/audits/${aid}/capas`)).status, 403);
  await finish(aid, lines);
  // QMS link cut: the list says so, sending and approval are refused with "Connection to QMS is off"
  await qms`select platform.set_link('audit_app', array['capa_v1'], false, 'CC-CUT', 'test cut')`;
  try {
    let r = await C.ap('POST', `/api/audits/${aid}/capas`, {}); assert.equal(r.status, 200, 'nothing sent yet: no QMS read needed'); assert.equal(r.j.sent, 1);
    const cs = (await C.ap('GET', `/api/audits/${aid}/capas`)).j; assert.match(cs.off, /Connection to QMS is off/); assert.equal(cs.items[0].state, 'unknown');
    r = await C.ap('POST', `/api/audits/${aid}/close`, { comment: 'ok' }); assert.equal(r.status, 409); assert.match(r.j.error, /Connection to QMS is off/);
  } finally { await qms`select platform.set_link('audit_app', array['capa_v1'], true, 'CC-ON', 'test back on')`; }
  const ref = (await db`select ref from capa_sends where audit_id = ${aid}`)[0].ref;
  await qms`insert into qcapa (capa_number, status, status_text, source_ref) values ('QCAPA-2026-0201', 'effectiveness_check', 'Waiting', ${ref})`;
  assert.equal((await C.ap('POST', `/api/audits/${aid}/close`, { comment: 'ok' })).status, 200);
  // an audit with no CAPA (every point Compliant): approve works directly, no QMS read
  const b = await decidedAudit('CAPA audit 3', false); await finish(b.aid, b.lines);
  const cs = (await C.ap('GET', `/api/audits/${b.aid}/capas`)).j; assert.equal(cs.total, 0); assert.equal(cs.all_accepted, true);
  assert.equal((await C.ap('POST', `/api/audits/${b.aid}/capas`, {})).j.sent, 0);
  assert.equal((await C.ap('POST', `/api/audits/${b.aid}/close`, { comment: 'All compliant' })).status, 200);
});

test('report.capa_request_v1 is not readable without the link (PL-08)', async () => {
  const app = postgres(`${APP}/audit`, { max: 1, onnotice: () => {} });
  try {
    // audit_app is the app's own login: it reads its own table, the published view is for linked readers (qms_app)
    const su = postgres(`${SU}/audit`, { max: 1, onnotice: () => {} });
    try {
      const priv = await su`select has_table_privilege('qms_app', 'report.capa_request_v1', 'select') as q, has_table_privilege('public', 'report.capa_request_v1', 'select') as p`;
      assert.equal(priv[0].q, false, 'no grant in the migration'); assert.equal(priv[0].p, false);
      await su`select platform.set_link('qms_app', array['capa_request_v1'], true, 'CC-Q1', 'qms reads the CAPAs sent from CLEAR')`;
      assert.equal((await su`select has_table_privilege('qms_app', 'report.capa_request_v1', 'select') as q`)[0].q, true, 'the link switch grants it');
      await su`select platform.set_link('qms_app', array['capa_request_v1'], false, 'CC-Q2', 'cleanup')`;
    } finally { await su.end(); }
  } finally { await app.end(); }
});
