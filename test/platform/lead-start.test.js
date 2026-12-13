// Owner 13 Dec 2026: the HoD only picks the LEAD AUDITOR of an audit (plus template shells, changing the lead and
// re-opening, as before). The lead auditor of THAT audit assigns the team (areas and single points: auditor, verifier,
// re-verifier) and STARTS the audit; until then the audit team does not see it. Another lead auditor, the HoD, the final
// approver and members cannot assign or start. Audits made before this change (no "planned" flag; possibly assigned by
// the HoD or led by a HoD) keep working. Throwaway DB.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { startPlatform } from './harness.js';
import { readyTemplate } from './_tpl.js';
const { auditLines, canAssign, isStarted } = await import('../../public/select.js');
const DATA = JSON.parse(fs.readFileSync(new URL('../../data/items.json', import.meta.url)));
const P = await startPlatform('ls-'); const db = P.auditSu;
const U = {}; const C = {};
for (const [k, role] of [['hod', 'qa'], ['h2', 'qa'], ['two', ['audit.template.setup', 'audit.template.finalise']], ['lead', 'lead'], ['lead2', 'lead'],
  ['m1', 'member'], ['m2', 'member'], ['m3', 'member'], ['m4', 'member'], ['ap', 'approver']]) { const b = await P.person(k, role); U[k] = b.sub; C[k] = P.as(b); }
test.after(() => P.close());
const tid = await readyTemplate(C.hod, C.lead, U.lead, { name: 'LS', config: { markets: ['india'], plants: [] } });
const post = (who, aid, sub, body = {}) => C[who]('POST', `/api/audits/${aid}${sub}`, body);

test('select.js: canAssign = the lead auditor of that audit only; isStarted', () => {
  const f = { lead: 'L1' };
  assert.equal(canAssign({ role: 'lead', id: 'L1' }, f), true);
  assert.equal(canAssign({ role: 'lead', id: 'L2' }, f), false, 'another lead auditor');
  assert.equal(canAssign({ role: 'qa', id: 'L1' }, f), false, 'the HoD, even when named as lead');
  assert.equal(canAssign({ role: 'lead', id: 'L1' }, null), false);
  assert.equal(canAssign({ role: 'lead', id: undefined }, {}), false, 'no lead on the audit');
  assert.equal(isStarted({ planned: true }), false); assert.equal(isStarted({ areas: {} }), true, 'older audits count as started'); assert.equal(isStarted(null), false);
});

test('HoD creates the audit and picks the lead; only that lead assigns and starts it', async () => {
  // the HoD creates: a lead auditor is required and must hold the Lead auditor right (not a HoD, not a member)
  for (const who of ['h2', 'two', 'm1']) assert.equal((await C.hod('POST', '/api/audits', { template_id: tid, flow: true, lead: U[who] })).status, 400, who + ' as lead');
  assert.equal((await C.lead('POST', '/api/audits', { template_id: tid, flow: true, lead: U.lead })).status, 403, 'a lead auditor does not create audits');
  const aid = (await C.hod('POST', '/api/audits', { template_id: tid, name: 'LS 1', flow: true })).j.id; // the template's lead comes with it
  const a = (await C.hod('GET', '/api/audits/' + aid)).j;
  assert.equal(a.flow.lead, U.lead); assert.equal(a.planned, true); assert.equal(a.hod_view, true);
  const lines = auditLines(DATA, a.config); const qs = lines.filter((l) => l.area === 'QS'); const [k1, k2] = [qs[0].key, qs[1].key];
  const created = (await db`select to_state, detail from audit_trail where object_type = 'audit' and object_id = ${aid} and action = 'audit created'`)[0];
  assert.equal(created.to_state, 'not started'); assert.equal(created.detail['lead auditor'], 'User lead');

  // nobody but the audit's lead assigns or starts: HoD (also one with the finalise right) 403, another lead 404 (need to
  // know), final approver 403, a member 404 (not on it)
  const areas = { QS: { answerer: U.m1, verifier: U.m2 } };
  for (const [who, want] of [['hod', 403], ['two', 403], ['lead2', 404], ['ap', 403], ['m1', 404]]) {
    assert.equal((await post(who, aid, '/assign', { areas })).status, want, who + ' assign');
    assert.equal((await post(who, aid, '/start')).status, want, who + ' start');
  }
  assert.equal((await post('lead', aid, '/start')).status, 400, 'nothing assigned yet: no start');
  let r = await post('lead', aid, '/assign', { areas, lines: { [k2]: { answerer: U.m3 } } });
  assert.equal(r.status, 200); assert.equal(r.j.flow.lines[k2].answerer, U.m3, 'the lead assigns single points too'); assert.equal(r.j.flow.planned, true);

  // not started: the audit team does not see it (list, page, actions)
  assert.equal((await C.m1('GET', '/api/audits/' + aid)).status, 404);
  assert.ok(!(await C.m1('GET', '/api/audits')).j.some((x) => x.id === aid));
  assert.equal((await post('m1', aid, '/line', { key: k1, action: 'answer', a: 'Compliant' })).status, 404);
  assert.equal((await C.hod('GET', '/api/audits')).j.find((x) => x.id === aid).planned, true, 'HoD list: not started');
  assert.equal((await C.lead('GET', '/api/audits')).j.find((x) => x.id === aid).planned, true, 'lead list: not started');

  // the lead starts it (once); the trail says who and what is still missing
  r = await post('lead', aid, '/start');
  assert.equal(r.status, 200); assert.equal(r.j.flow.started.id, U.lead); assert.equal(r.j.flow.planned, undefined);
  assert.equal((await post('lead', aid, '/start')).status, 409, 'already started');
  const st = (await C.ap('GET', `/api/audits/${aid}/trail`)).j.find((t) => t.action === 'audit started');
  assert.equal(st.from_state, 'not started'); assert.equal(st.to_state, 'open'); assert.equal(st.detail['started by'], 'User lead');
  assert.equal(st.detail['points without an auditor'], lines.length - qs.length);
  assert.equal((await C.hod('GET', '/api/audits/' + aid)).j.planned, false);

  // the team works now
  assert.equal((await C.m1('GET', '/api/audits/' + aid)).status, 200);
  assert.equal((await post('m1', aid, '/line', { key: k1, action: 'answer', a: 'Compliant' })).status, 200);
  assert.equal((await post('m3', aid, '/line', { key: k2, action: 'answer', a: 'Compliant' })).status, 200);
  // after the start: the lead may still change the team; the HoD still may not
  assert.equal((await post('lead', aid, '/assign', { areas: { QS: { answerer: U.m1, verifier: U.m2, reverifier: U.m4 } }, lines: { [k2]: { answerer: U.m3 } } })).status, 200);
  assert.equal((await post('hod', aid, '/assign', { areas })).status, 403);

  // the HoD changes the lead (a lead auditor only): the new lead assigns, the old lead is off the audit
  assert.equal((await C.hod('PUT', '/api/audits/' + aid, { lead: U.h2 })).status, 400, 'a HoD is not an audit\'s lead auditor');
  assert.equal((await C.hod('PUT', '/api/audits/' + aid, { lead: U.lead2 })).status, 200);
  assert.equal((await post('lead', aid, '/assign', { areas })).status, 404, 'no longer his audit');
  assert.equal((await post('lead2', aid, '/assign', { areas: { QS: { answerer: U.m1, verifier: U.m2, reverifier: U.m4 } }, lines: { [k2]: { answerer: U.m3 } } })).status, 200);

  // re-open stays the HoD's
  await db`update audits set status = 'closed' where id = ${aid}`;
  assert.equal((await post('lead2', aid, '/reopen', { reason: 'x' })).status, 403);
  assert.equal((await post('hod', aid, '/reopen', { reason: 'Lead-start test' })).status, 200);
});

test('audits made before 13 Dec keep working (no planned flag; HoD-made assignment; HoD or nobody as lead)', async () => {
  const mk = async (name, flow) => { const id = (await C.hod('POST', '/api/audits', { template_id: tid, name, flow: true, lead: U.lead })).j.id;
    await db`update audits set flow = ${db.json(flow)} where id = ${id}`; return id; }; // the flow as stored before (throwaway DB)
  const cfg = (await C.hod('GET', '/api/templates/' + tid)).j.config;
  const k = auditLines(DATA, { ...cfg, removed: {}, company_items: [] }).find((l) => l.area === 'QS').key;
  // assigned by the HoD before the change, lead = a lead auditor: the team works on, the lead keeps assigning, Start is done
  const a1 = await mk('Old 1', { areas: { QS: { answerer: U.m1, verifier: U.m2 } }, lines: {}, names: { [U.lead]: 'User lead', [U.m1]: 'User m1', [U.m2]: 'User m2' }, lead: U.lead });
  assert.equal((await C.hod('GET', '/api/audits/' + a1)).j.planned, false);
  assert.equal((await post('m1', a1, '/line', { key: k, action: 'answer', a: 'Compliant' })).status, 200);
  assert.equal((await post('m2', a1, '/line', { key: k, action: 'verify' })).status, 200);
  assert.equal((await post('lead', a1, '/start')).status, 409, 'counts as started');
  assert.equal((await post('lead', a1, '/assign', { areas: { QS: { answerer: U.m1, verifier: U.m2, reverifier: U.m3 } } })).status, 200);
  assert.equal((await post('m3', a1, '/line', { key: k, action: 'reverify' })).status, 200);
  assert.equal((await post('hod', a1, '/assign', { areas: { QS: { answerer: U.m1 } } })).status, 403);
  // led by a HoD (allowed before): nobody assigns until the HoD picks a lead auditor; then that lead does
  const a2 = await mk('Old 2', { areas: {}, lines: {}, names: { [U.hod]: 'User hod' }, lead: U.hod });
  assert.equal((await post('hod', a2, '/assign', { areas: { QS: { answerer: U.m1 } } })).status, 403);
  assert.equal((await C.hod('PUT', '/api/audits/' + a2, { lead: U.lead2 })).status, 200);
  assert.equal((await post('lead2', a2, '/assign', { areas: { QS: { answerer: U.m1 } } })).status, 200);
  // no lead at all: the same
  const a3 = await mk('Old 3', { areas: {}, lines: {} });
  assert.equal((await post('lead', a3, '/assign', { areas: { QS: { answerer: U.m1 } } })).status, 404, 'not his audit');
  assert.equal((await C.hod('PUT', '/api/audits/' + a3, { lead: U.lead })).status, 200);
  assert.equal((await post('lead', a3, '/assign', { areas: { QS: { answerer: U.m1 } } })).status, 200);
});
