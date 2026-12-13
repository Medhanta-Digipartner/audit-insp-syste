// Owner 13 Dec 2026: the HoD only picks the LEAD AUDITOR of an audit (plus template shells, changing the lead and
// re-opening, as before). The lead auditor of THAT audit assigns the team (areas and single points: auditor, verifier,
// re-verifier) and STARTS the audit; until then the audit team does not see it. Another lead auditor, the HoD, the final
// approver and members cannot assign or start. Audits made before this change (no "planned" flag; possibly assigned by
// the HoD or led by a HoD) keep working. Throwaway DB.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { startPlatform } from './harness.js';
import { readyTemplate, leadAudit } from './_tpl.js';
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
  assert.equal((await C.hod('POST', '/api/audits', { template_id: tid, flow: true, lead: U.lead })).status, 403, 'the HoD does not create internal audits');
  assert.equal((await C.lead('POST', '/api/audits', { template_id: tid, flow: true })).status, 403);
  const aid = await leadAudit(C.hod, C.lead, U.lead, tid, 'LS 1'); // the template's lead comes with it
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
  const mk = async (name, flow) => { const id = await leadAudit(C.hod, C.lead, U.lead, tid, name);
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

test('owner 13 Dec (2nd rule): Finalise by the lead creates the audit; re-open keeps a not-started one; "Create audit" for stuck templates', async () => {
  const H = C.hod, L = C.lead; const rid = DATA.items.find((x) => x.id.startsWith('SchM-I-')).id;
  const t = (await H('POST', '/api/templates', { name: 'Fin', config: { markets: ['india'], plants: [] }, lead: U.lead })).j.id;
  assert.equal((await H('POST', `/api/templates/${t}/finalise`, {})).status, 403, 'not the HoD');
  let r = await L('POST', `/api/templates/${t}/finalise`, {});
  assert.equal(r.status, 200); const a1 = r.j.audit_id; assert.ok(a1, 'finalise returns the new audit');
  let a = (await L('GET', '/api/audits/' + a1)).j;
  assert.equal(a.lead_view, true); assert.equal(a.planned, true); assert.equal(a.flow.lead, U.lead); assert.equal(a.site, 'Pune plant'); assert.equal(a.template_id, t);
  assert.equal((await L('POST', `/api/templates/${t}/finalise`, {})).status, 409, 'finalise twice: refused, no second audit');
  const count = async () => (await db`select count(*)::int n from audits where template_id = ${t}`)[0].n;
  assert.equal(await count(), 1);
  assert.equal((await L('GET', '/api/templates')).j.find((x) => x.id === t).audit_id, a1, 'the lead\'s template row links its open audit');
  // re-open + change points + finalise: the not-started audit takes the new points (same audit)
  assert.equal((await L('POST', `/api/templates/${t}/reopen`, { reason: 'drop a clause' })).status, 200);
  assert.equal((await L('PUT', `/api/templates/${t}/points`, { removed: { [rid]: 'not made here' } })).status, 200);
  r = await L('POST', `/api/templates/${t}/finalise`, {}); assert.equal(r.j.audit_id, a1); assert.equal(await count(), 1);
  assert.equal((await db`select config from audits where id = ${a1}`)[0].config.removed[rid], 'not made here');
  // once started, a re-open + finalise makes a NEW audit; the started one stays as it was
  assert.equal((await post('lead', a1, '/assign', { areas: { QS: { answerer: U.m1, verifier: U.m2 } } })).status, 200);
  assert.equal((await post('lead', a1, '/start')).status, 200);
  assert.equal((await L('POST', `/api/templates/${t}/reopen`, { reason: 'next cycle' })).status, 200);
  r = await L('POST', `/api/templates/${t}/finalise`, {}); assert.notEqual(r.j.audit_id, a1); assert.equal(await count(), 2);
  // a finalised template without an audit (finalised before this rule): only its lead gets "Create audit"
  const old = Number((await db`insert into templates (name, config, data_version, updated_by, lead_id, lead_name, status)
    values ('Stuck', ${db.json({ markets: ['india'], plants: [] })}, 'v', 'x', ${U.lead}, 'User lead', 'final') returning id`)[0].id);
  assert.equal((await L('GET', '/api/templates')).j.find((x) => x.id === old).audit_id, null);
  assert.equal((await H('POST', `/api/templates/${old}/audit`, {})).status, 403, 'not the HoD');
  assert.equal((await C.lead2('POST', `/api/templates/${old}/audit`, {})).status, 404, 'not his template');
  r = await L('POST', `/api/templates/${old}/audit`, {}); assert.equal(r.status, 200);
  a = (await L('GET', '/api/audits/' + r.j.audit_id)).j; assert.equal(a.planned, true); assert.equal(a.flow.lead, U.lead);
  assert.equal((await L('GET', '/api/templates')).j.find((x) => x.id === old).audit_id, r.j.audit_id);
});

test('owner 13 Dec: the lead removes a whole area with one reason; the finalised audit has none of its points', async () => {
  const { selectPoints, selectOthers, otherKey } = await import('../../public/select.js');
  const H = C.hod, L = C.lead; const cfg0 = { mode: 'points', markets: ['india'], plants: [] };
  const t = (await H('POST', '/api/templates', { name: 'Area', config: cfg0, lead: U.lead })).j.id;
  const cfg = (await L('GET', '/api/templates/' + t)).j.config;
  // the same keys the screen uses (selectPoints / selectOthers with removed kept), every key of one area
  const keys = [...selectPoints(DATA, cfg, { keepRemoved: true }).map((p) => ({ key: 'P:' + p.id, area: p.area })),
    ...selectOthers(DATA, cfg, { keepRemoved: true }).map((o) => ({ key: otherKey(o), area: o.area }))];
  const before = auditLines(DATA, cfg); const area = before.map((l) => l.area).find((a) => a !== 'QS');
  const inArea = keys.filter((x) => x.area === area).map((x) => x.key); assert.ok(inArea.length > 1);
  const removed = Object.fromEntries(inArea.map((k) => [k, 'No such area at this site']));
  assert.equal((await L('PUT', `/api/templates/${t}/points`, { removed })).status, 200);
  const tl = (await L('GET', '/api/templates/' + t)).j;
  assert.equal(tl.points_removed, inArea.length, 'every key of the area stored'); assert.deepEqual(Object.keys(tl.config.removed).sort(), [...inArea].sort());
  const aid = (await L('POST', `/api/templates/${t}/finalise`, {})).j.audit_id;
  const lines = auditLines(DATA, (await L('GET', '/api/audits/' + aid)).j.config);
  assert.ok(before.some((l) => l.area === area)); assert.ok(!lines.some((l) => l.area === area), 'the area is gone from the audit');
  assert.equal(lines.length, before.filter((l) => l.area !== area).length, 'the other areas are untouched');
  // put back: deleting those keys brings the area back (re-open + finalise: the not-started audit takes it)
  assert.equal((await L('POST', `/api/templates/${t}/reopen`, { reason: 'area is back' })).status, 200);
  assert.equal((await L('PUT', `/api/templates/${t}/points`, { removed: {} })).status, 200);
  assert.equal((await L('POST', `/api/templates/${t}/finalise`, {})).j.audit_id, aid);
  assert.equal(auditLines(DATA, (await L('GET', '/api/audits/' + aid)).j.config).length, before.length);
});
