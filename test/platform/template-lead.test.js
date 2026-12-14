// Owner 9 Dec (decision + answers a-c): the HoD makes the template SHELL (name, style, markets, plant types, who is audited, site,
// lead auditor) and hands it to the lead; only that lead sees / edits the template's points (remove with reason, company points)
// and finalises it; audits start only from a finalised template; re-opening needs a reason (log). Existing templates = final.
// Ported to the platform (round 1, 10 Dec 2026): the site is the platform's (SITE_NAME), people are core employees.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { leadAudit } from './_tpl.js';
import { startPlatform } from './harness.js';
const { auditLines } = await import('../../public/select.js');
const DATA = JSON.parse(fs.readFileSync(new URL('../../data/items.json', import.meta.url)));
const P = await startPlatform('tl-'); const db = P.auditSu;
const U = {}; const C = {};
for (const [k, role] of [['hod', 'qa'], ['lead', 'lead'], ['lead2', 'lead'], ['m1', 'member'], ['m2', 'member'], ['m3', 'member']]) {
  const b = await P.person(k, role); U[k] = b.sub; C[k] = P.as(b);
}
const login = async (k) => C[k];
test.after(() => P.close());

test('template shell by the HoD, points + finalise by its lead, audit only from a final template', async () => {
  const H = await login('hod'), L = await login('lead'), L2 = await login('lead2'), M = await login('m1');
  const rid = DATA.items.find((x) => x.id.startsWith('SchM-I-')).id;
  const cfg = { markets: ['india'], plants: [], removed: { [rid]: 'HoD may not' }, company_items: [{ area: 'QS', text: 'HoD may not' }] };
  // the HoD's shell: name mandatory, point edits ignored, handed to the lead
  assert.equal((await H('POST', '/api/templates', { name: '', config: cfg, lead: U.lead })).status, 400);
  assert.equal((await H('POST', '/api/templates', { name: 'S', config: cfg, lead: U.m1 })).status, 400, 'lead must have the lead role');
  const tid = (await H('POST', '/api/templates', { name: 'Shell', config: cfg, site: 'Unit 1', lead: U.lead })).j.id;
  let t = (await H('GET', '/api/templates/' + tid)).j;
  assert.equal(t.status, 'with_lead'); assert.equal(t.site, 'Pune plant', 'the platform site'); assert.equal(t.lead_id, U.lead); assert.equal(t.lead_name, 'User lead');
  assert.equal(t.config.removed, undefined, 'the HoD gets no point edits'); assert.equal(t.config.company_items, undefined);
  assert.equal(t.points_removed, 0); assert.equal(t.company_points, 0);
  assert.equal((await H('POST', '/api/audits', { template_id: tid, flow: true })).status, 403, 'owner 13 Dec: no HoD internal audit');
  assert.equal((await L('POST', `/api/templates/${tid}/audit`, {})).status, 409, 'not finalised yet');
  // who sees the template
  assert.equal((await L2('GET', '/api/templates/' + tid)).status, 404, 'another lead');
  assert.equal((await M('GET', '/api/templates/' + tid)).status, 403);
  assert.deepEqual((await L('GET', '/api/templates')).j.map((x) => x.id), [tid]); assert.deepEqual((await L2('GET', '/api/templates')).j, []);
  // the lead edits the points (reason required) and finalises
  assert.equal((await H('PUT', `/api/templates/${tid}/points`, { removed: { [rid]: 'x' } })).status, 403, 'the HoD cannot edit points');
  assert.equal((await L2('PUT', `/api/templates/${tid}/points`, { removed: { [rid]: 'x' } })).status, 404);
  assert.equal((await L('PUT', `/api/templates/${tid}/points`, { removed: { [rid]: '' } })).status, 400, 'reason required');
  assert.equal((await L('PUT', `/api/templates/${tid}/points`, { removed: { [rid]: 'not made here' }, company_items: [{ area: 'QS', text: 'QA head signs every PQR.' }] })).status, 200);
  t = (await L('GET', '/api/templates/' + tid)).j; assert.equal(t.config.removed[rid], 'not made here'); assert.equal(t.config.company_items.length, 1);
  // the HoD may still change the shell while it is with the lead; the lead's point edits stay
  assert.equal((await H('PUT', '/api/templates/' + tid, { name: 'Shell 2', config: { markets: ['india', 'eu'], plants: [] }, site: 'Unit 1', lead: U.lead })).status, 200);
  t = (await L('GET', '/api/templates/' + tid)).j; assert.equal(t.name, 'Shell 2'); assert.deepEqual(t.config.markets, ['india', 'eu']); assert.equal(t.config.removed[rid], 'not made here');
  assert.equal((await H('GET', '/api/templates/' + tid)).j.points_removed, 1);
  assert.equal((await H('POST', `/api/templates/${tid}/finalise`, {})).status, 403, 'only the lead finalises');
  assert.equal((await L('POST', `/api/templates/${tid}/finalise`, {})).status, 200);
  assert.equal((await L('PUT', `/api/templates/${tid}/points`, { removed: {} })).status, 409, 'final: no point edits');
  assert.equal((await H('PUT', '/api/templates/' + tid, { name: 'X', config: { markets: ['india'], plants: [] }, lead: U.lead })).status, 409, 'final: no shell edits');
  // re-open needs a reason
  assert.equal((await L('POST', `/api/templates/${tid}/reopen`, { reason: ' ' })).status, 400);
  assert.equal((await L('POST', `/api/templates/${tid}/reopen`, { reason: 'Add sterile points' })).status, 200);
  assert.equal((await H('GET', '/api/templates/' + tid)).j.status, 'with_lead');
  assert.equal((await L('POST', `/api/templates/${tid}/finalise`, {})).status, 200);
  const log = (await H('GET', `/api/templates/${tid}/log`)).j.map((x) => x.action + (x.detail.reason ? ': ' + x.detail.reason : ''));
  assert.deepEqual(log.filter((x) => /finalised|re-opened/.test(x)), ['template finalised', 'template re-opened: Add sterile points', 'template finalised']);
  // audit from the final template: its points, site and lead come with it
  const aid = await leadAudit(H, L, U.lead, tid, 'A1');
  const a = (await H('GET', '/api/audits/' + aid)).j; assert.equal(a.site, 'Pune plant'); assert.equal(a.flow.lead, U.lead); assert.equal(a.flow.names[U.lead], 'User lead', 'name as at saving'); assert.equal(a.config.removed[rid], 'not made here');
  // single points are assigned by the lead; the HoD cannot assign at all (owner 13 Dec)
  const k = auditLines(DATA, a.config).find((l) => l.area === 'QS').key;
  assert.equal((await L('POST', `/api/audits/${aid}/assign`, { areas: { QS: { answerer: U.m1, verifier: U.m2 } }, lines: { [k]: { answerer: U.m3 } } })).status, 200);
  assert.equal((await H('POST', `/api/audits/${aid}/assign`, { areas: { QS: { answerer: U.m1, verifier: U.m2 } }, lines: {} })).status, 403);
  assert.equal((await L('GET', '/api/audits/' + aid)).j.flow.lines[k].answerer, U.m3, 'HoD cannot change single-point assignments');
  assert.deepEqual((await L('GET', '/api/audits/' + aid)).j.answers, {}, 'the lead still sees no answers');
  // existing templates (before this change) count as final
  const old = Number((await db`insert into templates (name, config, data_version, updated_by) values ('Old', ${db.json({ markets: ['india'], plants: [] })}, 'v', 'x') returning id`)[0].id);
  assert.ok(await leadAudit(H, L2, U.lead2, old), 'no lead on it: the HoD names one, that lead finalises = audit');
  // owner 14 Dec 2026: no template without a lead auditor any more
  assert.equal((await H('POST', '/api/templates', { name: 'No lead', config: cfg })).status, 400);
});

test('owner 14 Dec: the lead auditor is mandatory (template create and shell save; an audit lead is changed, never cleared)', async () => {
  const H = await login('hod'), L = await login('lead');
  const cfg = { markets: ['india'], plants: [] };
  for (const lead of [undefined, null, '']) {
    const r = await H('POST', '/api/templates', { name: 'No lead', config: cfg, lead });
    assert.equal(r.status, 400, String(lead)); assert.match(r.j.error, /Lead auditor required/);
  }
  const tid = (await H('POST', '/api/templates', { name: 'With lead', config: cfg, lead: U.lead })).j.id;
  for (const lead of [undefined, null, '']) assert.equal((await H('PUT', '/api/templates/' + tid, { name: 'With lead', config: cfg, lead })).status, 400, 'shell save without a lead: ' + lead);
  assert.equal((await H('GET', '/api/templates/' + tid)).j.lead_id, U.lead, 'the lead is kept');
  // an older template without a lead (before 14 Dec): the HoD's shell save must name one
  const old = Number((await db`insert into templates (name, config, data_version, updated_by) values ('Old no lead', ${db.json(cfg)}, 'v', 'x') returning id`)[0].id);
  assert.equal((await H('GET', '/api/templates/' + old)).j.lead_id, null, 'shown (with the "Lead auditor missing" prompt), not an error');
  assert.equal((await H('PUT', '/api/templates/' + old, { name: 'Old no lead', config: cfg })).status, 400);
  assert.equal((await H('PUT', '/api/templates/' + old, { name: 'Old no lead', config: cfg, lead: U.lead2 })).status, 200);
  assert.equal((await H('GET', '/api/templates/' + old)).j.status, 'with_lead');
  // the audit: the HoD changes its lead, never clears it
  const aid = await leadAudit(H, L, U.lead, tid, 'Lead test');
  for (const lead of [null, '']) {
    const r = await H('PUT', '/api/audits/' + aid, { name: 'Lead test', lead }); assert.equal(r.status, 400, 'clear: ' + lead); assert.match(r.j.error, /needs a lead auditor/);
  }
  assert.equal((await H('GET', '/api/audits/' + aid)).j.flow.lead, U.lead);
  assert.equal((await H('PUT', '/api/audits/' + aid, { name: 'Lead test 2' })).status, 200, 'no lead in the body: kept');
  assert.equal((await H('PUT', '/api/audits/' + aid, { name: 'Lead test 2', lead: U.lead2 })).status, 200, 'changed');
  assert.equal((await H('GET', '/api/audits/' + aid)).j.flow.lead, U.lead2);
  // an older audit without a lead: a save must name one
  await db`update audits set flow = flow - 'lead' where id = ${aid}`;
  const r = await H('PUT', '/api/audits/' + aid, { name: 'Lead test 3' }); assert.equal(r.status, 400); assert.match(r.j.error, /Lead auditor missing/);
  assert.equal((await H('PUT', '/api/audits/' + aid, { name: 'Lead test 3', lead: U.lead })).status, 200);
  assert.equal((await H('GET', '/api/audits/' + aid)).j.flow.lead, U.lead);
});
