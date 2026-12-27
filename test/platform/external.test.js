// External audit (owner 27 Dec 2026, D59): we get audited; the observations are kept across audits (repeat badge), the
// compliance report is drafted (AI: the same CAPA / risk expert, through the bridge with the fake engines), reviewed,
// approved (signed by another person), submitted; the CAPAs go to QMS through capa_request_v1; afterwards owner, TCD,
// status and due-date extensions come from QMS read only; overdue is flagged; closure needs evidence and a closed QMS
// CAPA. Browser run (PGTEST_E2E=1): the list, the audit page, Draft with AI, the print view at 1440 px and 390 px.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { startPlatform, core } from './harness.js';
import { startBridge, bridgeConfig } from '../../ops/ai-bridge/bridge.mjs';

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'clear-ext-'));
const F = (f) => new URL('./fakes/' + f, import.meta.url).pathname;
process.env.FAKE_OUT = tmp;
const sock = path.join(tmp, 'ai.sock'), tok = path.join(tmp, 'token');
fs.writeFileSync(tok, 'tok-' + Math.random().toString(36).slice(2) + '\n', { mode: 0o600 });
const bridge = startBridge(bridgeConfig({ BRIDGE_SOCKET: sock, BRIDGE_SOCKET_GID: '', BRIDGE_TOKEN_FILE: tok, BRIDGE_STATE: path.join(tmp, 'state'),
  BRIDGE_RISK_CMD: F('risk.py'), BRIDGE_SOP_CMD: F('sop.py'), BRIDGE_ASK_CMD: F('ask.py'), BRIDGE_FIX_CMD: F('fix.py'), BRIDGE_POOL_BUILD: F('build.py'), BRIDGE_FINDER: F('finder.py'),
  BRIDGE_SOP_SPEND: path.join(tmp, 'spend.json') }));
await new Promise((r) => bridge.on('listening', r));
const P = await startPlatform('ext-'); const db = P.auditSu; const AI = P.deps.ai;
await P.qmsSu`select platform.set_link('audit_app', array['capa_extension_v1'], true, 'CC-B1', 'audit reads the due-date extensions of its QMS CAPAs')`;
test.after(async () => { bridge.close(); await P.close(); fs.rmSync(tmp, { recursive: true, force: true }); });
const sleep = (ms) => new Promise((ok) => setTimeout(ok, ms));
const U = {}; const C = {};
for (const [k, codes, name] of [['hod', 'qa', 'Hema HoD'], ['qa2', ['audit.external.manage'], 'Kiran QA'], ['ap', 'approver', 'Asha Approver'], ['vw', 'viewer', 'Vikram Viewer'],
  ['mem', 'member', 'Mohan Member'], ['own', ['audit.view'], 'Omkar Owner']]) { const b = await P.person(k, codes, name); U[k] = b.sub; C[k] = P.as(b); }
await db`insert into departments (name) values ('Production'), ('Quality Control'), ('Warehouse') on conflict do nothing`;
const wait = async (Cx, job) => { for (let i = 0; i < 200; i++) { const r = await Cx('GET', `/api/risk/${job}`); if (r.j?.status !== 'running') return r.j; await sleep(100); } throw new Error('timeout'); };
const FDA = { agency: 'USFDA', audit_type: 'regulatory', title: 'USFDA pre-approval inspection', date_from: '2026-11-02', date_to: '2026-11-06', departments: ['Production', 'Quality Control'],
  auditors: 'J. Inspector, R. Chemist', outcome: 'Form 483', counts: { major: 2, minor: 1 }, response_due: '2026-11-27' };

test('rights: who sees and who changes external audits', async () => {
  assert.equal((await C.mem('GET', '/api/external')).status, 403, 'audit team: not part of the role');
  assert.equal((await C.vw('GET', '/api/external')).status, 200, 'viewer reads');
  assert.equal((await C.vw('POST', '/api/external', FDA)).status, 403, 'viewer does not record');
  assert.equal((await C.ap('POST', '/api/external', FDA)).status, 403, 'approver does not record');
  const me = (await C.qa2('GET', '/api/me')).j;
  assert.deepEqual(me.permissions, ['audit.external.manage']);
  assert.equal(me.sections.external_manage, true); assert.equal(me.sections.vendor_manage, false); assert.equal(me.sections.gaps, true);
  // only part-B rights: no internal audit role, so no internal audit page (schedule, qualification, templates, Ask)
  assert.equal(me.role, null); assert.deepEqual(me.pages, ['account']);
  for (const pth of ['/api/schedule', '/api/quals', '/api/templates']) assert.equal((await C.qa2('GET', pth)).status, 403, pth);
  assert.equal((await C.hod('GET', '/api/me')).j.sections.approve, true);
  assert.equal((await C.qa2('POST', '/api/external', { ...FDA, agency: '' })).status, 400);
  assert.equal((await C.qa2('POST', '/api/external', { ...FDA, departments: ['Nowhere'] })).status, 400, 'departments from the list');
  assert.equal((await C.qa2('POST', '/api/external', { ...FDA, date_to: '2026-10-01' })).status, 400, 'end before start');
});

let fda, obs;
test('record an audit, observations, repeats across audits; changes need a reason', async () => {
  const old = (await C.qa2('POST', '/api/external', { ...FDA, title: 'USFDA routine inspection 2024', date_from: '2024-03-04', date_to: '2024-03-08', outcome: 'Form 483' })).j.id;
  await C.qa2('POST', `/api/external/${old}/observations`, { text: 'Cleaning validation of the granulation equipment did not cover the worst-case product residue limits for the blender.', classification: 'major', department: 'Production', area: 'VAL' });
  fda = (await C.qa2('POST', '/api/external', FDA)).j.id;
  const texts = [['Cleaning validation for the granulation blender does not include worst-case product residue limits.', 'major', 'Production', 'VAL', '21 CFR 211.67'],
    ['Audit trail of the HPLC data system was not reviewed before batch release.', 'major', 'Quality Control', 'CSV', 'SOP QC-045'],
    ['Pallets stored directly on the warehouse floor near the dock door.', 'minor', 'Warehouse', 'WH', '']];
  obs = [];
  for (const [text, classification, department, area, sop_ref] of texts) {
    const r = await C.qa2('POST', `/api/external/${fda}/observations`, { text, classification, department, area, sop_ref });
    assert.equal(r.status, 200, JSON.stringify(r.j)); obs.push(r.j.id);
  }
  const d = (await C.vw('GET', '/api/external/' + fda)).j;
  // D62: the audit's own departments (the print view and "Edit details" use them); the whole list is all_departments
  assert.deepEqual(d.departments, ['Production', 'Quality Control']); assert.ok(d.all_departments.includes('Warehouse'));
  assert.equal(d.observations.length, 3); assert.deepEqual(d.observations.map((o) => o.no), [1, 2, 3]);
  assert.equal(d.observations[0].response_due, '2026-11-27', 'the audit\'s response date by default');
  assert.equal(d.observations[0].repeat.length, 1, 'same department + alike words in the 2024 audit = repeat');
  assert.match(d.observations[0].repeat[0].title, /2024/);
  assert.equal(d.observations[1].repeat.length, 0); assert.equal(d.summary.major, 2); assert.equal(d.summary.repeat, 1);
  assert.equal(d.report.status, 'draft');
  // the facts: a reason for every change
  assert.equal((await C.qa2('PUT', `/api/external/${fda}/observations/${obs[2]}`, { classification: 'other' })).status, 400);
  assert.equal((await C.qa2('PUT', `/api/external/${fda}/observations/${obs[2]}`, { classification: 'other', reason: 'Agency letter classifies it as a recommendation' })).status, 200);
  assert.equal((await C.qa2('PUT', `/api/external/${fda}`, { ...FDA, outcome: 'VAI (voluntary action indicated)' })).status, 400, 'header change needs a reason');
  assert.equal((await C.qa2('PUT', `/api/external/${fda}`, { ...FDA, outcome: 'VAI (voluntary action indicated)', reason: 'EIR received' })).status, 200);
  const tr = (await C.hod('GET', '/api/external/' + fda)).j.trail;
  assert.deepEqual(tr.map((t) => t.action).slice(-2), ['observation updated', 'external audit changed']);
  assert.equal(tr.at(-1).detail.reason, 'EIR received');
  const list = (await C.hod('GET', '/api/external')).j;
  assert.equal(list.audits.length, 2); assert.equal(list.audits[0].id, fda, 'newest first'); assert.equal(list.audits[0].summary.total, 3);
});

test('Draft with AI (the same CAPA expert), check, review, approve by another person, submit', async () => {
  assert.equal((await C.qa2('POST', `/api/external/${fda}/observations/${obs[0]}/draft`, {})).j.status, 'unavailable', 'off unless the risk feature is on');
  Object.assign(AI, { url: 'unix:' + sock, tokenFile: tok }); AI.features.risk = true;
  assert.equal((await C.vw('POST', `/api/external/${fda}/observations/${obs[0]}/draft`, {})).status, 403);
  const st = (await C.qa2('POST', `/api/external/${fda}/observations/${obs[0]}/draft`, {})).j; assert.equal(st.status, 'running');
  const r = await wait(C.qa2, st.job);
  assert.equal(r.status, 'ok'); assert.equal(r.kind, 'compliance'); assert.equal(r.note, 'AI draft – check it');
  assert.match(r.draft.corrective, /Lock all labels/); assert.match(r.draft.preventive, /issue log/); assert.match(r.draft.correction, /Quarantine/);
  // D62: the engine gives no root cause: never its risk statements in "Root cause"; an empty box and a hint instead
  assert.equal(r.draft.root_cause, ''); assert.match(r.root_cause_hint, /^AI gave no root cause — fill it in/); assert.match(r.root_cause_hint, /Loose labels/);
  r.draft.root_cause = 'Label store was not controlled (no issue log).';
  const [u] = await db`select feature, line_key from ai_usage order by id desc limit 1`; assert.deepEqual({ ...u }, { feature: 'risk', line_key: 'E:' + obs[0] }, 'spend on the risk ledger');
  const people = (await C.qa2('GET', '/api/external/people?q=Omkar')).j; assert.equal(people[0].id, U.own);
  // the AI text saved as it came: an AI draft until a person marks it checked
  assert.equal((await C.qa2('PUT', `/api/external/${fda}/observations/${obs[0]}`, { ...r.draft, tcd: '2027-01-31', owner: { id: U.own }, ai_draft: true })).status, 200);
  assert.equal((await C.qa2('PUT', `/api/external/${fda}/observations/${obs[0]}`, { owner: { name: 'Typed Name' } })).status, 400, 'identity linked: pick the owner');
  for (const [i, tcd] of [[1, '2026-12-20'], [2, '2027-02-28']]) assert.equal((await C.qa2('PUT', `/api/external/${fda}/observations/${obs[i]}`, { root_cause: 'Procedure gap', correction: 'Done at once',
    corrective: 'Revise the SOP and retrain', preventive: 'Add to the self-inspection checklist', tcd, owner: { id: U.own }, evidence: 'Training record TR-1' })).status, 200);
  let e = await C.qa2('POST', `/api/external/${fda}/report`, { action: 'review' });
  assert.equal(e.status, 400); assert.match(e.j.error, /AI draft is not checked/);
  assert.equal((await C.qa2('POST', `/api/external/${fda}/observations/${obs[0]}/checked`, {})).status, 200);
  assert.equal((await C.qa2('POST', `/api/external/${fda}/report`, { action: 'review' })).status, 200);
  assert.equal((await C.qa2('PUT', `/api/external/${fda}/observations/${obs[0]}`, { correction: 'x' })).status, 409, 'reviewed: answers locked');
  assert.equal((await C.qa2('POST', `/api/external/${fda}/report`, { action: 'approve' })).status, 403, 'not an approver');
  assert.equal((await C.ap('POST', `/api/external/${fda}/capas`, {})).status, 403);
  assert.equal((await C.hod('POST', `/api/external/${fda}/capas`, {})).status, 409, 'approve first');
  assert.equal((await C.ap('POST', `/api/external/${fda}/report`, { action: 'approve' })).status, 200);
  const d = (await C.hod('GET', '/api/external/' + fda)).j;
  assert.equal(d.report.status, 'approved'); assert.equal(d.report.approved.name, 'Asha Approver'); assert.match(d.report.approved.meaning, /correct and complete/);
  assert.equal((await C.qa2('POST', `/api/external/${fda}/report`, { action: 'submit', date: '2099-01-01' })).status, 400);
  assert.equal((await C.qa2('POST', `/api/external/${fda}/report`, { action: 'submit', note: 'Emailed to the district office' })).status, 200);
  assert.equal((await C.hod('GET', '/api/external/' + fda)).j.report.status, 'submitted');
  AI.features.risk = false;
});

test('Send CAPAs to QMS; owner, TCD, status and extensions from QMS; overdue; closure', async () => {
  const s = await C.qa2('POST', `/api/external/${fda}/capas`, {}); assert.equal(s.status, 200, JSON.stringify(s.j)); assert.equal(s.j.sent, 3);
  assert.equal((await C.qa2('POST', `/api/external/${fda}/capas`, {})).j.sent, 0, 'each once');
  const v = await db`select ref, audit_name, point_title, area, finding, risks, source_kind from report.capa_request_v1 where source_kind = 'external' order by ref`;
  assert.equal(v.length, 3); assert.match(v[0].ref, new RegExp(`^CLEAR-${9000000 + fda}-1$`)); assert.match(v[0].audit_name, /external audit, USFDA/);
  assert.match(v[0].point_title, /^Observation 1: /); assert.equal(v[0].area, 'Production'); assert.equal(v[0].finding, 'Major observation');
  assert.equal(v[0].risks.length, 2, 'corrective + preventive action'); assert.match(v[0].risks[0].risk, /Corrective action/);
  let d = (await C.hod('GET', '/api/external/' + fda)).j;
  assert.equal(d.observations[0].capa.state, 'waiting'); assert.equal(d.observations[0].capa.owner, 'Omkar Owner', 'local owner until QMS files it');
  // QMS files them (stand-in): plan owner + CAPA due date; one moved later
  for (const [i, ref] of v.map((x) => x.ref).entries()) await P.qmsSu`insert into qcapa (capa_number, status, status_text, source_ref, plan_owner_name, owner_name, capa_due_date)
    values (${'QCAPA-2026-09' + i}, 'in_progress', 'Being implemented', ${ref}, ${'QMS Owner ' + i}, 'clear.auto', ${i === 1 ? '2026-12-01' : '2027-03-31'})`;
  await P.qmsSu`insert into qcapa_ext (capa_number, old_due_date, new_due_date, reason, changed_by) values ('QCAPA-2026-091', '2026-11-20', '2026-12-01', 'Vendor delay for the new software version', 'QMS Owner 1')`;
  d = (await C.hod('GET', '/api/external/' + fda)).j;
  // D62: before QMS plans a CAPA its owner_name is the raiser (CLEAR itself): no owner, "Being planned in QMS"
  await P.qmsSu`update qcapa set plan_owner_name = null, owner_name = 'Medhanta CLEAR (automatic)' where capa_number = 'QCAPA-2026-092'`;
  d = (await C.hod('GET', '/api/external/' + fda)).j;
  const c2 = d.observations[2].capa;
  assert.equal(c2.state, 'open'); assert.equal(c2.owner, ''); assert.equal(c2.owner_pending, true); assert.equal(c2.owner_text, 'Being planned in QMS');
  const g2 = (await C.hod('GET', '/api/gaps')).j.items.find((x) => x.key === 'E:' + obs[2]);
  assert.equal(g2.capa.owner, ''); assert.equal(g2.capa.owner_text, 'Being planned in QMS', 'gap assessment: same rule');
  await P.qmsSu`update qcapa set plan_owner_name = 'QMS Owner 2' where capa_number = 'QCAPA-2026-092'`;
  d = (await C.hod('GET', '/api/external/' + fda)).j;
  assert.equal(d.observations[2].capa.owner_text, 'QMS Owner 2'); assert.equal(d.observations[2].capa.owner_pending, false);
  const c0 = d.observations[0].capa, c1 = d.observations[1].capa;
  assert.equal(c0.state, 'open'); assert.equal(c0.qms_number, 'QCAPA-2026-090'); assert.equal(c0.owner, 'QMS Owner 0'); assert.equal(c0.tcd, '2027-03-31'); assert.equal(c0.from_qms, true);
  assert.equal(c1.tcd, '2026-12-01'); assert.equal(c1.overdue, true, 'QMS TCD passed'); assert.equal(d.observations[1].overdue, true);
  assert.equal(c1.extensions.length, 1); assert.equal(c1.extensions[0].reason, 'Vendor delay for the new software version');
  assert.equal(d.summary.overdue, 1); assert.equal(d.summary.sent, 3);
  // closure: evidence, and the QMS CAPA closed first
  assert.equal((await C.qa2('POST', `/api/external/${fda}/observations/${obs[1]}/close`, {})).status, 400);
  const e = await C.qa2('POST', `/api/external/${fda}/observations/${obs[1]}/close`, { evidence: 'Audit trail review SOP effective' }); assert.equal(e.status, 409); assert.match(e.j.error, /not closed in QMS/);
  await P.qmsSu`update qcapa set status = 'closed', status_text = 'Closed', closed_at = now() where capa_number = 'QCAPA-2026-091'`;
  assert.equal((await C.qa2('POST', `/api/external/${fda}/observations/${obs[1]}/close`, { evidence: 'Audit trail review SOP effective' })).status, 200);
  assert.equal((await C.qa2('POST', `/api/external/${fda}/report`, { action: 'close' })).status, 409, 'other observations open');
  d = (await C.hod('GET', '/api/external/' + fda)).j;
  assert.equal(d.observations[1].status, 'closed'); assert.equal(d.observations[1].overdue, false); assert.equal(d.summary.closed, 1);
  // insert-only sends
  assert.equal(await (async () => { try { await db`update ext_capa_sends set sent_by = 'x'`; return 'ok'; } catch (x) { return x.code; } })(), '42501');
  // re-open needs a reason; approver may re-open
  assert.equal((await C.ap('POST', `/api/external/${fda}/report`, { action: 'reopen' })).status, 400);
});

test('standalone: no QMS link = local owner + TCD, no sending', async () => {
  await P.qmsSu`select platform.set_link('audit_app', array['capa_v1'], false, 'CC-B9', 'test: QMS cut')`;
  const w = (await C.hod('POST', '/api/external', { agency: 'Customer', audit_type: 'customer', body_name: 'Example Pharma GmbH', date_from: '2026-12-10' })).j.id;
  const o = (await C.hod('POST', `/api/external/${w}/observations`, { text: 'Line clearance checklist not signed by QA for batch B123.', classification: 'minor', department: 'Production', area: 'PACK' })).j.id;
  const d = (await C.hod('GET', '/api/external/' + w)).j;
  assert.equal(d.title, 'Example Pharma GmbH – customer audit'); assert.equal(d.observations[0].capa.state, 'unsent');
  await P.qmsSu`select platform.set_link('audit_app', array['capa_v1'], true, 'CC-B9', 'test: QMS back')`;
  assert.ok(o);
});

test('browser: list, audit page with Draft with AI, report print view (1440 px and 390 px)', { skip: !process.env.PGTEST_E2E }, async () => {
  const { createRequire } = await import('node:module');
  const { chromium } = createRequire(process.env.PW_MODULES || './node_modules/')('playwright-core');
  const shots = process.env.PGTEST_SHOTS; const errs = [];
  Object.assign(AI, { url: 'unix:' + sock, tokenFile: tok }); AI.features.risk = true;
  const who = (await C.hod('POST', '/api/external', { agency: 'WHO PQ', audit_type: 'regulatory', title: 'WHO prequalification inspection', date_from: '2026-12-14', date_to: '2026-12-16', departments: ['Quality Control'], auditors: 'Dr. A. Expert', outcome: 'Compliant with observations' })).j.id;
  const br = await chromium.launch({ executablePath: process.env.PW_CHROME || undefined });
  try {
    for (const [w, hgt, tag] of [[1440, 900, '1440'], [390, 844, '390']]) {
      core.current = 'ext-qa2';
      const ctx = await br.newContext({ viewport: { width: w, height: hgt } }); const pg = await ctx.newPage();
      pg.on('pageerror', (e) => errs.push(`${tag}: ${e.message}`)); pg.on('console', (m) => m.type() === 'error' && !/40[134]/.test(m.text()) && errs.push(`${tag}: ${m.text()}`));
      await pg.goto(P.base + '/'); await pg.waitForSelector('a[href="/login"]'); await pg.click('a[href="/login"]');
      await pg.waitForSelector('nav a[href="#/account"]');
      await pg.goto(P.base + '/#/external'); await pg.waitForSelector('.ext-list');
      assert.ok(await pg.locator('.ext-list', { hasText: 'USFDA pre-approval inspection' }).count());
      if (shots) await pg.screenshot({ path: `${shots}/external-list-${tag}.png`, fullPage: true });
      await pg.goto(P.base + '/#/external/' + who); await pg.waitForSelector('.obs-add');
      if (tag === '1440') try {
        await pg.locator('.obs-add textarea').fill('Out-of-specification investigation for assay of batch QC-889 closed without a documented root cause and without CAPA.');
        await pg.locator('.obs-add select[name=classification]').selectOption('major');
        await pg.locator('.obs-add select[name=department]').selectOption('Quality Control');
        await pg.locator('.obs-add button', { hasText: 'Add observation' }).click();
        await pg.waitForSelector('.obs-card');
        await pg.locator('.obs-card button', { hasText: 'Draft with AI' }).first().click();
        await pg.waitForSelector('.obs-card .pill:has-text("AI draft – check it")');
        assert.match(await pg.locator('.obs-card textarea[name=corrective]').first().inputValue(), /Lock all labels/);
        assert.match(await pg.locator('.obs-card .aihint').first().innerText(), /AI gave no root cause/, 'D62: hint, root cause left empty');
        assert.equal(await pg.locator('.obs-card textarea[name=root_cause]').first().inputValue(), '');
        await pg.locator('.obs-card input[name=tcd]').first().fill('2027-01-15');
        await pg.locator('.obs-card input[type=search]').first().fill('Omkar');
        await pg.locator('.obs-card .pickres button', { hasText: 'Omkar Owner' }).first().click();
        await pg.locator('.obs-card button', { hasText: 'Save answer' }).first().click();
        await pg.waitForSelector('.obs-card button:has-text("Mark as checked")');
      } catch (e) { if (shots) await pg.screenshot({ path: `${shots}/FAIL-external.png`, fullPage: true }); throw new Error(e.message + ' | page errors: ' + errs.join('; ')); }
      if (shots) await pg.screenshot({ path: `${shots}/external-audit-${tag}.png`, fullPage: true });
      await pg.goto(P.base + '/#/external/' + fda); await pg.waitForSelector('h1:has-text("USFDA pre-approval inspection")'); await pg.waitForSelector('.obs-card');
      assert.equal(await pg.locator('nav.sections a.on').innerText(), 'External audit', 'an external audit page is in External audit');
      assert.ok(await pg.locator('.obs-card .pill', { hasText: 'Repeat' }).count(), 'repeat badge');
      assert.ok(await pg.locator('.obs-card', { hasText: 'QCAPA-2026-090' }).count(), 'QMS number');
      if (shots) await pg.screenshot({ path: `${shots}/external-fda-${tag}.png`, fullPage: true });
      await pg.goto(P.base + '/#/extreport/' + fda); await pg.waitForSelector('.extrep');
      assert.ok(await pg.locator('.extrep', { hasText: 'Asha Approver' }).count(), 'signature block');
      // D62: plant-time dates, one style ("27 Dec 2026, 16:36 IST"), never the browser's US style
      const rtext = await pg.locator('.extrep').innerText();
      assert.match(rtext, /\d{1,2} [A-Z][a-z]{2} \d{4}, \d{2}:\d{2} IST/); assert.doesNotMatch(rtext, /\b(AM|PM)\b|[A-Z][a-z]{2} \d{1,2}, \d{4}/);
      assert.equal(await pg.locator('.extrep tr', { hasText: 'Departments' }).locator('td').innerText(), 'Production, Quality Control', 'D62: the audit\'s own departments');
      if (shots) await pg.screenshot({ path: `${shots}/external-report-${tag}.png`, fullPage: true });
      await ctx.close();
    }
    assert.deepEqual(errs, []);
  } finally { await br.close(); AI.features.risk = false; }
});
