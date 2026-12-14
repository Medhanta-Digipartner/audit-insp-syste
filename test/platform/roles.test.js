// Owner UI request 9 Dec 2026: roles (HoD / Lead auditor / auditor / verifier / re-verifier / final approver), the Lead
// auditor sees no point content, three department columns, accept / reject per point AND per risk row (with comments),
// closing summary + approval (all points decided), attachments, Conditionally compliant. Throwaway DB.
// Ported to the platform (round 1, 10 Dec 2026): roles = permission codes from core (select.js ROLE_CODES); people,
// their rights and deactivation are core's (Team page: read-only people + the department list); one site per installation.
import test from 'node:test';
import assert from 'node:assert/strict';
import { leadAudit } from './_tpl.js';
import { startPlatform } from './harness.js';
import fs from 'node:fs';
const { auditLines, FLOW_ANSWERS, NOT_MET, ROLES } = await import('../../public/select.js');
const DATA = JSON.parse(fs.readFileSync(new URL('../../data/items.json', import.meta.url)));
const P = await startPlatform('ro-'); const db = P.auditSu;
const U = {}; const CC = {}; const B = {};
for (const [k, role] of [['hod', 'qa'], ['lead', 'lead'], ['lead2', 'lead'], ['m1', 'member'], ['m2', 'member'], ['m3', 'member'], ['ap', 'approver']]) {
  const b = await P.person(k, role); U[k] = b.sub; CC[k] = P.as(b); B[k] = b;
}
async function login(k) { return CC[k]; }
const raw = (k, m, u, body) => B[k].go(P.base + u, { method: m, headers: { 'X-Requested-With': 'mac' }, body });
test.after(() => P.close());

test('answer set: Conditionally compliant listed and not met', () => {
  assert.deepEqual(FLOW_ANSWERS.set, ['Compliant', 'Conditionally compliant', 'Partially compliant', 'Not compliant', 'N/A']);
  assert.ok(NOT_MET.has('Conditionally compliant') && NOT_MET.has('Partially compliant') && NOT_MET.has('Not compliant') && !NOT_MET.has('Compliant'));
  for (const r of ['qa', 'lead', 'member', 'approver']) assert.ok(ROLES[r], r);
});

test('roles, lead auditor blind, three departments, risk-row decisions, closing', async () => {
  const H = await login('hod'), L = await login('lead'), L2 = await login('lead2'), M1 = await login('m1'), M2 = await login('m2'), M3 = await login('m3'), AP = await login('ap');
  // team: roles are set in Medhanta (codes); the site is the platform's; the HoD keeps the department list
  assert.equal((await H('PUT', '/api/team/users/' + U.m3, { role: 'member' })).status, 404, 'rights are managed in Medhanta');
  for (const d of ['QA', 'QC', 'Production', 'Engineering']) assert.equal((await H('POST', '/api/team/departments', { name: d })).status, 200);
  assert.equal((await H('POST', '/api/team/sites', { name: 'Unit 1 Pune' })).status, 404);
  assert.deepEqual((await H('GET', '/api/team')).j.sites, ['Pune plant']);
  assert.equal((await M1('POST', '/api/team/sites', { name: 'X' })).status, 403);

  const tid = (await H('POST', '/api/templates', { name: 'T', config: { markets: ['india'], plants: [] }, lead: U.lead })).j.id;
  assert.equal((await L('POST', '/api/templates', { name: 'T', config: { markets: ['india'], plants: [] } })).status, 403, 'lead cannot make templates');
  assert.equal((await L('POST', '/api/audits', { template_id: tid, flow: true, lead: U.lead })).status, 403, 'lead cannot create audits');
  assert.equal((await H('POST', '/api/audits', { template_id: tid, flow: true, lead: U.lead })).status, 403, 'owner 13 Dec: the HoD does not create internal audits');
  const aid = await leadAudit(H, CC.lead, U.lead, tid, 'Roles 1');
  let a = (await H('GET', '/api/audits/' + aid)).j; assert.equal(a.flow.lead, U.lead); assert.equal(a.auditor, 'User lead');
  const lines = auditLines(DATA, a.config); const qs = lines.filter((l) => l.area === 'QS' && l.kind === 'unit');
  const [k1, k2] = [qs[0].key, qs[1].key];

  // assignment (owner 13 Dec): only the audit's lead auditor; not the HoD, not another lead, not a member; lead role cannot be an auditor
  const areas = { QS: { dept: 'Production', answerer: U.m1, verifier: U.m2, vdept: 'QC', reverifier: U.m3, rdept: 'Engineering' } };
  assert.equal((await M1('POST', `/api/audits/${aid}/assign`, { areas })).status, 404, 'not on the audit yet: need to know');
  assert.equal((await L2('POST', `/api/audits/${aid}/assign`, { areas })).status, 404, 'not the lead of this audit (need to know: 404)');
  assert.equal((await L('POST', `/api/audits/${aid}/assign`, { areas: { QS: { answerer: U.lead2 } } })).status, 400, 'a lead auditor cannot answer points');
  let r = await L('POST', `/api/audits/${aid}/assign`, { areas }); // single points by the lead: test/template-lead.test.js
  assert.equal(r.status, 200); assert.deepEqual(r.j.flow.areas.QS, areas.QS); assert.deepEqual(r.j.flow.lines, {}); assert.equal(r.j.flow.lead, U.lead, 'lead kept');
  assert.equal((await L('POST', `/api/audits/${aid}/assign`, { areas: { QS: { ...areas.QS, vdept: 'Nope' } } })).status, 400, 'departments from the list');
  assert.equal((await H('POST', `/api/audits/${aid}/assign`, { areas })).status, 403, 'the HoD does not assign');
  assert.equal((await H('POST', `/api/audits/${aid}/start`, {})).status, 403, 'the HoD does not start');
  assert.equal((await L('POST', `/api/audits/${aid}/start`, {})).status, 200, 'the lead starts');

  // auditor answers Conditionally compliant with two risk rows
  const line = (C, b) => C('POST', `/api/audits/${aid}/line`, b);
  const risks = [{ risk: 'Wrong batch released', level: 'High', mitigation: 'Interim QA check' }, { risk: 'Late SOP', level: 'Low', mitigation: 'Track' }];
  r = await line(M1, { key: k1, action: 'answer', a: 'Conditionally compliant', cond: 'SOP by 15 Dec', note: 'Draft SOP seen', risks });
  assert.equal(r.status, 200); assert.equal(r.j.v.st, 'answered');
  assert.equal((await AP('GET', '/api/audits')).j.find((x) => x.id === aid).cond, 1, 'counted as conditionally compliant');

  // the lead auditor sees no point content
  a = (await L('GET', '/api/audits/' + aid)).j;
  assert.deepEqual(a.answers, {}); assert.equal(a.lead_view, true); assert.ok(!JSON.stringify(a).includes('Draft SOP seen'));
  for (const u of ['/export.xlsx', '/export.pdf', '/trail', '/closing', '/runs']) assert.equal((await L('GET', `/api/audits/${aid}${u}`)).status, 403, u);
  assert.ok(!JSON.stringify((await L('GET', '/api/audits')).j).includes('Draft SOP seen'));

  // verifier: accept / reject each risk row; a rejected row needs a comment and sends the point back
  assert.equal((await line(M2, { key: k1, action: 'verify' })).status, 400, 'decide each risk row');
  assert.equal((await line(M2, { key: k1, action: 'verify', rd: [{ ok: true }, { ok: false, c: 'too low' }] })).status, 400, 'accept with a rejected row');
  assert.equal((await line(M2, { key: k1, action: 'return', reason: 'fix', rd: [{ ok: true }, { ok: false }] })).status, 400, 'rejected row needs a comment');
  assert.equal((await line(M3, { key: k1, action: 'return', reason: 'x', rd: [{ ok: true }, { ok: true }] })).status, 403, 'only the verifier at this step');
  r = await line(M2, { key: k1, action: 'return', reason: 'Level of R2 too low', rd: [{ ok: true }, { ok: false, c: 'Should be Medium' }] });
  assert.equal(r.status, 200); assert.equal(r.j.v.st, 'returned'); assert.equal(r.j.v.back.rd[1].c, 'Should be Medium'); assert.equal(r.j.v.back.rd[1].ok, false);
  await line(M1, { key: k1, action: 'answer', a: 'Conditionally compliant', cond: 'SOP by 15 Dec', note: 'Draft SOP seen', risks: [risks[0], { ...risks[1], level: 'Medium' }] });
  r = await line(M2, { key: k1, action: 'verify', comment: 'ok', rd: [{ ok: true, c: 'agreed' }, { ok: true }] });
  assert.equal(r.j.v.st, 'verified'); assert.equal(r.j.v.ver.rd[0].c, 'agreed');
  r = await line(M3, { key: k1, action: 'reverify', comment: 'fine', rd: [{ ok: true }, { ok: true, c: 'now right' }] });
  assert.equal(r.j.v.st, 'reverified'); assert.equal(r.j.v.rev.rd[1].c, 'now right');
  const tr = (await AP('GET', `/api/audits/${aid}/trail`)).j.filter((t) => t.line_key === k1);
  assert.ok(tr.some((t) => t.action === 'sent back' && /R2 rejected: Should be Medium/.test(t.detail['risk rows'])));

  // exports: three department columns, renamed role columns
  r = await AP('GET', `/api/audits/${aid}/export.xlsx`); assert.equal(r.status, 200);
  const ExcelJS = (await import('exceljs')).default; const wb = new ExcelJS.Workbook(); await wb.xlsx.load(Buffer.from(await r.arrayBuffer()));
  const hdr = wb.getWorksheet('Check points').getRow(1).values;
  for (const c of ['Auditor', 'Auditor dept', 'Verifier', 'Verifier dept', 'Re-verifier', 'Re-verifier dept']) assert.ok(hdr.includes(c), c);
  let seen = false; wb.getWorksheet('Check points').eachRow((row) => { const v = row.values.join('|'); if (v.includes('SOP by 15 Dec')) { seen = true; assert.ok(v.includes('Production') && v.includes('Engineering') && v.includes('User m2')); } });
  assert.ok(seen);

  // closing: summary of not-met points with risk rows and decisions + counts
  const c = (await AP('GET', `/api/audits/${aid}/closing`)).j;
  assert.equal(c.total, lines.length); assert.equal(c.counts['Conditionally compliant'], 1); assert.equal(c.counts['Not answered'], lines.length - 1);
  assert.equal(c.ready, false); assert.equal(c.not_met.length, 1); assert.equal(c.not_met[0].key, k1);
  assert.equal(c.not_met[0].risks.length, 2); assert.equal(c.not_met[0].ver.rd[0].c, 'agreed'); assert.equal(c.not_met[0].auditor_dept, 'Production');
  // approve needs every point decided (re-verified); members and the lead cannot close
  assert.equal((await M1('POST', `/api/audits/${aid}/close`, {})).status, 403);
  assert.equal((await L('POST', `/api/audits/${aid}/close`, {})).status, 403);
  assert.equal((await AP('POST', `/api/audits/${aid}/close`, { reason: 'please' })).status, 400, 'all points must be decided');
  assert.equal((await AP('POST', `/api/audits/${aid}/close`, { decision: 'reject' })).status, 400, 'rejection needs a comment');
  assert.equal((await AP('POST', `/api/audits/${aid}/close`, { decision: 'reject', comment: 'Finish the points first' })).status, 409, 'owner 14 Dec (1.28.61 rule): the CAPA is not sent to QMS yet');
  const all = (await db`select answers from audits where id = ${aid}`)[0].answers;
  for (const l of lines) if (!all[l.key]) all[l.key] = { a: 'Compliant', st: 'reverified' };
  await db`update audits set answers = ${db.json(all)} where id = ${aid}`;
  assert.equal((await AP('GET', `/api/audits/${aid}/closing`)).j.ready, true);
  await P.qmsAccept(AP, aid);
  assert.equal((await AP('POST', `/api/audits/${aid}/close`, { decision: 'reject', comment: 'Finish the points first' })).status, 200);
  assert.equal((await AP('POST', `/api/audits/${aid}/close`, { comment: 'Approved' })).status, 200);
  assert.equal((await H('GET', '/api/audits/' + aid)).j.status, 'closed');
  const acts = (await AP('GET', `/api/audits/${aid}/trail`)).j.map((t) => t.action);
  assert.ok(acts.includes('closure rejected') && acts.includes('audit closed'));
  assert.equal((await L2('GET', `/api/audits/${aid}/closing`)).status, 404, 'not his audit');
});

test('attachments: only the answerer adds, lead auditor cannot read, kept on the line', async () => {
  const H = await login('hod'), AP = await login('ap'); await login('lead'); await login('m1'); await login('m2');
  const tid = (await H('POST', '/api/templates', { name: 'A', config: { markets: ['india'], plants: [] }, lead: U.lead })).j.id;
  const aid = await leadAudit(H, CC.lead, U.lead, tid, 'Files');
  const k = auditLines(DATA, (await H('GET', '/api/audits/' + aid)).j.config).find((l) => l.area === 'QS').key;
  await (await login('lead'))('POST', `/api/audits/${aid}/assign`, { areas: { QS: { answerer: U.m1, verifier: U.m2 } } });
  await (await login('lead'))('POST', `/api/audits/${aid}/start`, {});
  const q = (name) => `/api/audits/${aid}/files?key=${encodeURIComponent(k)}&name=${encodeURIComponent(name)}`;
  assert.equal((await raw('m2', 'POST', q('a.pdf'), Buffer.from('%PDF-1.4 x'))).status, 403, 'not the answerer');
  assert.equal((await raw('m1', 'POST', q('evil.exe'), Buffer.from('MZ'))).status, 400, 'file type');
  let r = await raw('m1', 'POST', q('record 1.pdf'), Buffer.from('%PDF-1.4 hello')); assert.equal(r.status, 200); const fid = (await r.json()).id;
  const a = (await AP('GET', '/api/audits/' + aid)).j; assert.equal(a.files.length, 1); assert.equal(a.files[0].key, k); assert.equal(a.files[0].name, 'record 1.pdf');
  r = await raw('m2', 'GET', `/api/audits/${aid}/files/${fid}`); assert.equal(r.status, 200); assert.equal(await r.text(), '%PDF-1.4 hello');
  assert.match(r.headers.get('content-disposition'), /attachment/);
  assert.equal((await raw('lead', 'GET', `/api/audits/${aid}/files/${fid}`)).status, 403);
  assert.deepEqual((await (await raw('lead', 'GET', '/api/audits/' + aid)).json()).files, []);
  assert.equal((await raw('m2', 'DELETE', `/api/audits/${aid}/files/${fid}`)).status, 403);
  assert.equal((await raw('m1', 'DELETE', `/api/audits/${aid}/files/${fid}`)).status, 200);
  assert.equal((await AP('GET', '/api/audits/' + aid)).j.files.length, 0);
  const acts = (await AP('GET', `/api/audits/${aid}/trail`)).j.map((t) => t.action);
  assert.ok(acts.includes('attachment added') && acts.includes('attachment removed'));
});

test('connected products: none in round 1 (the panel comes with the Audit Assistant)', async () => {
  const M1 = await login('m1');
  assert.deepEqual((await M1('GET', '/api/products')).j.products, []);
});

test('role access (owner 9 Dec, live click-through): templates + create audits = HoD; Team = HoD + lead; menus per role; own work only', async () => {
  const H = await login('hod'), L = await login('lead'), L2 = await login('lead2'), M1 = await login('m1'), M3 = await login('m3'), AP = await login('ap');
  const { ROLE_PAGES, canUse } = await import('../../public/select.js');
  const tid = (await H('POST', '/api/templates', { name: 'Acc', config: { markets: ['india'], plants: [] }, lead: U.lead2 })).j.id;
  // owner 9 Dec: a lead auditor sees only the templates handed to him (none here: it is lead2's)
  assert.ok(!(await L('GET', '/api/templates')).j.some((x) => x.id === tid)); assert.equal((await L('GET', '/api/templates/' + tid)).status, 404);
  for (const [C, who] of [[M1, 'member'], [L, 'lead'], [AP, 'approver']]) {
    if (who !== 'lead') assert.equal((await C('GET', '/api/templates')).status, 403, who + ' template list');
    if (who !== 'lead') assert.equal((await C('GET', '/api/templates/' + tid)).status, 403, who + ' template');
    assert.equal((await C('POST', '/api/audits', { template_id: tid })).status, 403, who + ' cannot start a one-person audit');
    assert.equal((await C('POST', '/api/audits', { template_id: tid, flow: true })).status, 403, who + ' cannot start an internal audit');
  }
  assert.equal((await H('GET', '/api/templates/' + tid)).status, 200);
  // Team: HoD + lead auditor only
  assert.equal((await M1('GET', '/api/team')).status, 403); assert.equal((await AP('GET', '/api/team')).status, 403);
  assert.equal((await L('GET', '/api/team')).status, 200); assert.equal((await L('POST', '/api/team/departments', { name: 'Z' })).status, 403, 'lead reads the team only');
  // other pages: server refuses what the menu hides
  assert.equal((await L('POST', '/api/ask', { question: 'what is GMP?' })).status, 403);
  assert.equal((await L('POST', '/api/fix', { observation: 'x'.repeat(40) })).status, 403);
  assert.equal((await AP('POST', '/api/fix', { observation: 'x'.repeat(40) })).status, 403);
  assert.equal((await L('GET', '/api/sops')).status, 403);
  assert.equal((await M1('GET', '/api/sops')).status, 403, 'owner 9 Dec: no SOPs page; the SOP library API is for the HoD');
  // the menu / router rule (same function in the browser)
  assert.deepEqual((await M1('GET', '/api/me')).j.pages, ROLE_PAGES.member);
  for (const r of ['member', 'approver']) assert.ok(!canUse({ role: r }, 'templates'), r);
  assert.ok(canUse({ role: 'qa' }, 'templates') && canUse({ role: 'lead' }, 'team') && !canUse({ role: 'member' }, 'team') && !canUse({ role: 'approver' }, 'team'));
  assert.ok(!canUse({ role: 'lead' }, 'ask') && !canUse({ role: 'approver' }, 'fix') && canUse({ role: 'member' }, 'fix'));
  // the audit page gets its people inside the audit response (no Team call needed), without e-mails
  const aid = await leadAudit(H, CC.lead, U.lead, tid, 'Acc 1');
  await L('POST', `/api/audits/${aid}/assign`, { areas: { QS: { answerer: U.m1, verifier: U.m2 } } });
  assert.ok(!(await M1('GET', '/api/audits')).j.some((x) => x.id === aid), 'not started: the team does not see it yet');
  assert.equal((await L('POST', `/api/audits/${aid}/start`, {})).status, 200);
  const a = (await M1('GET', '/api/audits/' + aid)).j;
  assert.ok(a.people.some((p) => p.id === U.m2 && p.name === 'User m2')); assert.ok(!JSON.stringify(a.people).includes('@')); assert.ok(Array.isArray(a.departments));
  // home lists only the person's own audits
  const ids = async (C) => (await C('GET', '/api/audits')).j.map((x) => x.id);
  assert.ok((await ids(M1)).includes(aid)); assert.ok(!(await ids(M3)).includes(aid), 'not assigned');
  assert.ok((await ids(L)).includes(aid)); assert.ok(!(await ids(L2)).includes(aid), 'not his audit');
  assert.ok((await ids(AP)).includes(aid));
  assert.ok((await ids(H)).includes(aid));
});

test('deactivated in core: session ends at the next renewal; hidden from Team and pickers, name kept; existing slot may stay', async () => {
  const D = P.as(await P.person('d1', 'member')); U.d1 = P.ids.d1; await P.person('h2', 'qa'); U.h2 = P.ids.h2;
  const H = await login('hod'), L = await login('lead');
  const tid = (await H('POST', '/api/templates', { name: 'Deact', config: { markets: ['india'], plants: [] }, lead: U.lead })).j.id;
  const aid = await leadAudit(H, CC.lead, U.lead, tid, 'Deact 1');
  assert.equal((await L('POST', `/api/audits/${aid}/assign`, { areas: { QS: { answerer: U.d1, verifier: U.m2 } } })).status, 200);
  assert.equal((await L('POST', `/api/audits/${aid}/start`, {})).status, 200);
  const k = auditLines(DATA, (await H('GET', '/api/audits/' + aid)).j.config).find((l) => l.area === 'QS').key;
  assert.equal((await D('POST', `/api/audits/${aid}/line`, { key: k, action: 'answer', a: 'Compliant' })).status, 200);
  await P.setActive('d1', false);
  await db`update sessions set checked_at = now() - interval '6 minutes' where user_id = (select id from users where employee_id = ${U.d1})`;
  assert.equal((await D('GET', '/api/me')).status, 401, 'core refused the renewal: session ended');
  assert.ok(!(await H('GET', '/api/team')).j.people.some((p) => p.id === U.d1), 'not in the team');
  const a = (await H('GET', '/api/audits/' + aid)).j; const p = a.people.find((x) => x.id === U.d1);
  assert.equal(p.name, 'User d1'); assert.equal(p.active, false);
  assert.equal((await (await login('ap'))('GET', '/api/audits/' + aid)).j.answers[k].ans.name, 'User d1'); // HoD: no answers while open
  assert.equal((await L('POST', `/api/audits/${aid}/assign`, { areas: { QS: { answerer: U.d1, verifier: U.m2 } } })).status, 200, 'an existing assignment can stay');
  assert.equal((await L('POST', `/api/audits/${aid}/assign`, { areas: { QS: { answerer: U.m1, verifier: U.d1 } } })).status, 400, 'not newly assignable');
  assert.equal((await H('PUT', '/api/audits/' + aid, { lead: U.h2 })).status, 400, 'owner 13 Dec: a HoD is not the lead auditor of an audit');
  await P.setActive('d1', true);
  assert.equal((await P.person('d1', 'member')).first.status, 200, 'reactivated in core: signs in again');
});

test('template name is mandatory (owner 9 Dec, section 8 item 5)', async () => {
  const H = await login('hod'); const cfg = { markets: ['india'], plants: [] };
  for (const name of [undefined, '', '   ']) assert.equal((await H('POST', '/api/templates', { name, config: cfg, lead: U.lead })).status, 400, JSON.stringify(name));
  const t = await H('POST', '/api/templates', { name: 'Named', config: cfg, lead: U.lead }); assert.equal(t.status, 200);
  assert.equal((await H('PUT', '/api/templates/' + t.j.id, { name: ' ', config: cfg, lead: U.lead })).status, 400);
  assert.equal((await H('PUT', '/api/templates/' + t.j.id, { name: 'Renamed', config: cfg, lead: U.lead })).status, 200);
  assert.equal((await H('GET', '/api/templates/' + t.j.id)).j.name, 'Renamed');
});
