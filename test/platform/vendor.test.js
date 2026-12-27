// Vendor audit (owner 27 Dec 2026, D61): the supplier list (picked from master data, risk questionnaire -> risk class and
// audit frequency, last audit / next due, qualification status from QMS supplier approvals when linked), the vendor audit
// (plan with auditors from Medhanta people, checklist, observations, issue to the supplier), the supplier's compliance
// report entered by our QA, our review (accept / ask again), CAPA deadline overdue flags, closure. Browser run
// (PGTEST_E2E=1): the supplier list, a supplier, a vendor audit at 1440 px and 390 px.
import test from 'node:test';
import assert from 'node:assert/strict';
import { startPlatform, core } from './harness.js';

const P = await startPlatform('ven-'); const db = P.auditSu;
await P.qmsSu`select platform.set_link('audit_app', array['supplier_approval_v1'], true, 'CC-B2', 'audit reads the QMS supplier approvals')`;
await P.mdSu`select platform.set_link('audit_app', array['supplier_v1'], true, 'CC-B3', 'audit reads the master data suppliers')`;
test.after(async () => { await P.close(); });
const U = {}; const C = {};
for (const [k, codes, name] of [['hod', 'qa', 'Hema HoD'], ['vq', ['audit.vendor.manage'], 'Vani Vendor QA'], ['au', ['audit.audit.perform'], 'Anil Auditor'], ['vw', 'viewer', 'Vikram Viewer'],
  ['xq', ['audit.external.manage'], 'Xavier External']]) { const b = await P.person(k, codes, name); U[k] = b.sub; C[k] = P.as(b); }
const md = {};
for (const [k, code, name] of [['api', 'SUP-001', 'Sunrise APIs Pvt Ltd'], ['pkg', 'SUP-002', 'Clearpack Films'], ['old', 'SUP-009', 'Gone Ltd']]) {
  md[k] = (await P.mdSu`insert into item (kind, code, name, active) values ('supplier', ${code}, ${name}, ${k !== 'old'}) returning id::text`)[0].id;
}
const HIGH = { criticality: 'high', history: 'some', regulatory: 'local' }; // 3 + 2 + 2 = 7 -> high, every 12 months
const LOW = { criticality: 'low', history: 'good', regulatory: 'strict' }; // 3 -> low, every 36 months

let sApi, sPkg, aid, o1, o2;
test('supplier list: picked from master data, risk class + frequency from the questionnaire, QMS qualification', async () => {
  assert.equal((await C.au('GET', '/api/vendor')).status, 403, 'audit team: not part of the role');
  assert.equal((await C.vw('GET', '/api/vendor')).status, 200);
  assert.equal((await C.xq('POST', '/api/vendor/suppliers', { md_id: md.api, category: 'API (active ingredient)', risk: HIGH })).status, 403, 'external right is not the vendor right');
  const pick = (await C.vq('GET', '/api/vendor/pick?q=Sun')).j; assert.equal(pick.linked, true); assert.equal(pick.list[0].name, 'Sunrise APIs Pvt Ltd');
  assert.equal((await C.vq('POST', '/api/vendor/suppliers', { md_id: md.old, category: 'Excipient', risk: LOW })).status, 400, 'inactive master data supplier');
  assert.equal((await C.vq('POST', '/api/vendor/suppliers', { md_id: md.api, category: 'API (active ingredient)', risk: { criticality: 'high' } })).status, 400, 'all three answers');
  sApi = (await C.vq('POST', '/api/vendor/suppliers', { md_id: md.api, category: 'API (active ingredient)', materials: 'Paracetamol IP', risk: HIGH })).j.id;
  assert.equal((await C.vq('POST', '/api/vendor/suppliers', { md_id: md.api, category: 'API (active ingredient)', risk: HIGH })).status, 409, 'once');
  sPkg = (await C.vq('POST', '/api/vendor/suppliers', { md_id: md.pkg, category: 'Secondary packaging', risk: LOW, qual_status: 'approved' })).j.id;
  await P.qmsSu`insert into qsupplier (supplier_id, status, approved_until, record_number) values (${md.api}, 'conditional', '2027-06-30', 'SUP-2026-0004'), (${md.api}, 'approved', '2027-09-30', 'SUP-2026-0007')`;
  const v = (await C.vq('GET', '/api/vendor')).j;
  const a = v.suppliers.find((s) => s.id === sApi), k = v.suppliers.find((s) => s.id === sPkg);
  assert.equal(a.name, 'Sunrise APIs Pvt Ltd'); assert.equal(a.code, 'SUP-001'); assert.equal(a.risk_class, 'high'); assert.equal(a.frequency_months, 12);
  assert.deepEqual(a.qual, { status: 'conditional', until: '2027-06-30', records: ['SUP-2026-0004', 'SUP-2026-0007'], from: 'QMS' }, 'worst status of its materials, from QMS');
  assert.equal(a.due, 'never audited');
  assert.equal(k.risk_class, 'low'); assert.equal(k.frequency_months, 36); assert.deepEqual(k.qual, { status: 'approved', from: 'CLEAR' });
  // a high-criticality material is never low risk
  const t = (await C.vq('POST', '/api/vendor/suppliers', { name: 'Typed Excipients', category: 'Excipient', risk: { criticality: 'high', history: 'good', regulatory: 'strict' } }));
  assert.equal(t.status, 200); assert.equal((await C.vq('GET', '/api/vendor/suppliers/' + t.j.id)).j.supplier.risk_class, 'medium');
  // a change needs a reason; the trail keeps it
  assert.equal((await C.vq('PUT', '/api/vendor/suppliers/' + sPkg, { md_id: md.pkg, category: 'Printed packaging', risk: LOW })).status, 400);
  assert.equal((await C.vq('PUT', '/api/vendor/suppliers/' + sPkg, { md_id: md.pkg, category: 'Printed packaging', risk: { ...LOW, criticality: 'medium' }, reason: 'Now supplies printed cartons' })).status, 200);
  const s = (await C.vq('GET', '/api/vendor/suppliers/' + sPkg)).j;
  assert.equal(s.supplier.category, 'Printed packaging'); assert.equal(s.trail.at(-1).detail.reason, 'Now supplies printed cartons');
});

test('vendor audit: plan, checklist, observations, issue, supplier response, ask again, accept, overdue, close', async () => {
  assert.equal((await C.vq('POST', '/api/vendor/audits', { supplier_id: sApi, planned_date: '2026-12-01', auditors: [{ name: 'Typed Person' }] })).status, 400, 'auditors from Medhanta people');
  aid = (await C.vq('POST', '/api/vendor/audits', { supplier_id: sApi, planned_date: '2026-12-01', auditors: [U.au, U.hod], scope: 'API manufacturing block B' })).j.id;
  let a = (await C.vq('GET', '/api/vendor/audits/' + aid)).j;
  assert.equal(a.status, 'planned'); assert.deepEqual(a.auditors.map((x) => x.name), ['Anil Auditor', 'Hema HoD']); assert.equal(a.checklist.length, 10);
  assert.match(a.title, /Sunrise APIs Pvt Ltd – on-site audit 2026-12/);
  const cl = a.checklist.map((x, i) => ({ ...x, result: i === 3 ? 'obs' : 'ok' }));
  assert.equal((await C.vq('PUT', '/api/vendor/audits/' + aid, { checklist: cl, done_date: '2026-12-02' })).status, 200);
  o1 = (await C.vq('POST', `/api/vendor/audits/${aid}/observations`, { text: 'Batch records of the last API campaign were filled in after the step (back-dating seen).', classification: 'critical', topic: 'Documentation and records (data integrity)' })).j.id;
  o2 = (await C.vq('POST', `/api/vendor/audits/${aid}/observations`, { text: 'Reference standard log not kept up to date.', classification: 'minor', topic: 'QC laboratory and testing' })).j.id;
  assert.equal((await C.vq('PUT', `/api/vendor/audits/${aid}/observations/${o1}`, { response: 'x', capa: 'y', supplier_tcd: '2027-01-01' })).status, 200, 'before issue: our words (nothing to change here)');
  assert.equal((await C.vq('POST', `/api/vendor/audits/${aid}/issue`, { response_due: '2026-12-20' })).status, 200);
  assert.equal((await C.vq('POST', `/api/vendor/audits/${aid}/observations`, { text: 'late', classification: 'minor' })).status, 409, 'issued: no new observations');
  // the supplier's compliance report, entered by our QA
  assert.equal((await C.vq('PUT', `/api/vendor/audits/${aid}/observations/${o1}`, { response: 'Retrained staff' })).status, 400, 'response + CAPA + target date');
  assert.equal((await C.vq('POST', `/api/vendor/audits/${aid}/observations/${o1}/review`, { decision: 'accepted' })).status, 409, 'nothing to review yet');
  assert.equal((await C.vq('PUT', `/api/vendor/audits/${aid}/observations/${o1}`, { response: 'Retrained staff on GDP', capa: 'GDP training; QA review of every record', supplier_tcd: '2027-01-31', evidence: 'Training attendance sheet' })).status, 200);
  assert.equal((await C.vq('POST', `/api/vendor/audits/${aid}/observations/${o1}/review`, { decision: 'ask again' })).status, 400, 'say what to add');
  assert.equal((await C.vq('POST', `/api/vendor/audits/${aid}/observations/${o1}/review`, { decision: 'ask again', note: 'Root cause missing; add a review of all records of the campaign.' })).status, 200);
  a = (await C.vq('GET', '/api/vendor/audits/' + aid)).j; assert.equal(a.observations[0].stage, 'again');
  assert.equal((await C.vq('PUT', `/api/vendor/audits/${aid}/observations/${o1}`, { response: 'Root cause: no contemporaneous recording culture. All 12 records reviewed.', capa: 'GDP training; QA review of every record; electronic batch records by Q2', supplier_tcd: '2026-12-15', evidence: 'Review report RR-12' })).status, 200);
  assert.equal((await C.vq('POST', `/api/vendor/audits/${aid}/observations/${o1}/review`, { decision: 'accepted' })).status, 200);
  a = (await C.vq('GET', '/api/vendor/audits/' + aid)).j;
  assert.equal(a.observations[0].stage, 'capa'); assert.equal(a.observations[0].overdue, true, 'the supplier\'s target date has passed');
  assert.equal(a.observations[1].stage, 'waiting'); assert.equal(a.observations[1].overdue, true, 'no response by the response date');
  const v = (await C.vq('GET', '/api/vendor')).j; const s = v.suppliers.find((x) => x.id === sApi);
  assert.equal(s.last_audit, '2026-12-02'); assert.equal(s.next_due, '2027-12-02'); assert.equal(s.open_obs, 2); assert.equal(s.overdue_obs, 2);
  assert.equal(v.audits.find((x) => x.id === aid).counts.overdue, 2);
  // closure
  assert.equal((await C.vq('POST', `/api/vendor/audits/${aid}/close`, { outcome: 'acceptable with CAPA' })).status, 409, 'observations open');
  assert.equal((await C.vq('POST', `/api/vendor/audits/${aid}/observations/${o2}/close`, { note: 'x' })).status, 409, 'accept first');
  assert.equal((await C.vq('POST', `/api/vendor/audits/${aid}/observations/${o1}/close`, {})).status, 400, 'how it was checked');
  assert.equal((await C.vq('POST', `/api/vendor/audits/${aid}/observations/${o1}/close`, { note: 'Saw the review report and 3 new records' })).status, 200);
  assert.equal((await C.vq('PUT', `/api/vendor/audits/${aid}/observations/${o2}`, { response: 'Log updated', capa: 'Monthly check by QC head', supplier_tcd: '2027-01-10' })).status, 200);
  assert.equal((await C.vq('POST', `/api/vendor/audits/${aid}/observations/${o2}/review`, { decision: 'accepted' })).status, 200);
  assert.equal((await C.vq('POST', `/api/vendor/audits/${aid}/observations/${o2}/close`, { note: 'Log copy received' })).status, 200);
  assert.equal((await C.vq('POST', `/api/vendor/audits/${aid}/close`, {})).status, 400, 'outcome');
  assert.equal((await C.vq('POST', `/api/vendor/audits/${aid}/close`, { outcome: 'acceptable with CAPA' })).status, 200);
  assert.equal((await C.vq('PUT', '/api/vendor/audits/' + aid, { scope: 'x' })).status, 409, 'closed');
  const tr = (await C.vq('GET', '/api/vendor/audits/' + aid)).j.trail.map((t) => t.action);
  assert.ok(tr.includes('supplier asked again') && tr.includes('vendor audit closed'));
});

test('browser: supplier list, supplier page, vendor audit page (1440 px and 390 px)', { skip: !process.env.PGTEST_E2E }, async () => {
  const { createRequire } = await import('node:module');
  const { chromium } = createRequire(process.env.PW_MODULES || './node_modules/')('playwright-core');
  const shots = process.env.PGTEST_SHOTS; const errs = [];
  const a2 = (await C.vq('POST', '/api/vendor/audits', { supplier_id: sPkg, planned_date: '2027-01-12', auditors: [U.au], mode: 'remote' })).j.id;
  await C.vq('POST', `/api/vendor/audits/${a2}/observations`, { text: 'Artwork approval record missing for carton version 4.', classification: 'major', topic: 'Documentation and records (data integrity)' });
  const br = await chromium.launch({ executablePath: process.env.PW_CHROME || undefined });
  try {
    for (const [w, hgt, tag] of [[1440, 900, '1440'], [390, 844, '390']]) {
      core.current = 'ven-vq';
      const ctx = await br.newContext({ viewport: { width: w, height: hgt } }); const pg = await ctx.newPage();
      pg.on('pageerror', (e) => errs.push(`${tag}: ${e.message}`)); pg.on('console', (m) => m.type() === 'error' && !/40[134]/.test(m.text()) && errs.push(`${tag}: ${m.text()}`));
      await pg.goto(P.base + '/'); await pg.waitForSelector('a[href="/login"]'); await pg.click('a[href="/login"]');
      await pg.waitForSelector('nav a[href="#/account"]');
      // a person with only the vendor right lands on Vendor audit
      await pg.waitForSelector('.ven-list');
      // the section tabs show only the sections this person may open (no Internal audit role)
      assert.deepEqual(await pg.locator('nav.sections a').allTextContents(), ['External audit', 'Vendor audit', 'Gap assessment']);
      assert.equal(await pg.locator('nav.sections a.on').innerText(), 'Vendor audit');
      assert.ok(await pg.locator('.ven-list', { hasText: 'Sunrise APIs Pvt Ltd' }).count());
      if (shots) await pg.screenshot({ path: `${shots}/vendor-list-${tag}.png`, fullPage: true });
      if (tag === '1440') { // add a supplier on the screen: pick from master data, answer the questionnaire
        await pg.locator('button', { hasText: '+ Add supplier' }).click(); await pg.waitForSelector('.sup-form');
        await pg.locator('.sup-form input[type=search]').fill('pack'); await pg.waitForSelector('.sup-form .pickres button:has-text("Clearpack")');
        await pg.locator('.sup-form select[name=category]').selectOption('Excipient');
        if (shots) await pg.screenshot({ path: `${shots}/vendor-add-${tag}.png`, fullPage: true });
        await pg.locator('.sup-form button', { hasText: 'Cancel' }).click();
      }
      await pg.goto(P.base + '/#/supplier/' + sApi); await pg.waitForSelector('.sup-page');
      assert.equal(await pg.locator('nav.sections a.on').innerText(), 'Vendor audit', 'a supplier page is in Vendor audit');
      if (shots) await pg.screenshot({ path: `${shots}/vendor-supplier-${tag}.png`, fullPage: true });
      await pg.goto(P.base + '/#/vaudit/' + aid); await pg.waitForSelector('.vobs');
      assert.equal(await pg.locator('nav.sections a.on').innerText(), 'Vendor audit', 'a vendor audit page is in Vendor audit');
      if (shots) await pg.screenshot({ path: `${shots}/vendor-audit-closed-${tag}.png`, fullPage: true });
      await pg.goto(P.base + '/#/vaudit/' + a2); await pg.waitForSelector('.vobs');
      if (tag === '1440') {
        await pg.locator('button', { hasText: 'Issue to supplier' }).click();
        await pg.waitForSelector('.dlg'); await pg.locator('.dlg button', { hasText: 'Issue' }).click();
        await pg.waitForSelector('.vobs button:has-text("Enter supplier response")');
        await pg.locator('.vobs button', { hasText: 'Enter supplier response' }).first().click();
        await pg.locator('.vobs textarea[name=response]').fill('Artwork approval form signed retrospectively; procedure revised.');
        await pg.locator('.vobs textarea[name=capa]').fill('Artwork SOP revised; QA sign-off before printing.');
        await pg.locator('.vobs input[name=supplier_tcd]').fill('2027-02-15');
        await pg.locator('.vobs button', { hasText: 'Save response' }).click();
        await pg.waitForSelector('.vobs button:has-text("Accept")');
      }
      if (shots) await pg.screenshot({ path: `${shots}/vendor-audit-${tag}.png`, fullPage: true });
      await ctx.close();
    }
    assert.deepEqual(errs, []);
  } finally { await br.close(); }
});
