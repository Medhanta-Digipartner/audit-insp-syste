// Auditor qualification (D60, owner 27 Dec 2026): auditors x required items; results from TIDE training records when
// linked (local test entries for those items refused), else recorded in CLEAR; certificates may count for an item;
// experience = closed CLEAR audits + audits before CLEAR; statuses Qualified / Due / Expired / Not qualified (Unknown
// while the TIDE link is cut). HoD only changes; reasons; withdraw keeps the record. Browser run (PGTEST_E2E=1): the
// matrix, a person's details, the record form and the team-assignment warning at 1440 px and 390 px.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { startPlatform, core } from './harness.js';
import { evaluate, istToday } from '../../src/quals.js';

const E2E = !!process.env.PGTEST_E2E;
const P = await startPlatform('qul-'); const { base } = P;
test.after(() => P.close());
const U = {}; const C = {};
for (const [k, codes, name] of [['hod', 'qa', 'Hema HoD'], ['lead', 'lead', 'Lalit Lead'], ['lead2', 'lead', 'Kiran Kulkarni'], ['au', ['audit.audit.perform'], 'Anil Auditor'],
  ['au2', ['audit.audit.perform', 'audit.audit.verify'], 'Divya Desai'], ['au3', ['audit.audit.verify'], 'Farhan Shaikh'], ['view', 'viewer', 'Vikram Viewer']]) {
  const b = await P.person(k, codes, name); U[k] = b.sub; C[k] = P.as(b);
}
const today = istToday(); const add = (n) => new Date(Date.parse(today + 'T00:00:00Z') + n * 86400e3).toISOString().slice(0, 10);
const AUD = ['AUD-EUGMP', 'AUD-CFR211', 'AUD-SCHM', 'SOP-QA-002', 'SOP-QA-011'];
const tide = (who, name, code, trained, until = null, result = 'qualified') => P.tideSu`insert into training (person_id, person_name, skill_code, skill_title, trained_on, valid_until, result)
  values (${U[who]}, ${name}, ${code}, ${'Test ' + code}, ${trained}, ${until}, ${result}) on conflict (person_id, skill_code) do update set trained_on = excluded.trained_on, valid_until = excluded.valid_until, result = excluded.result`;
for (const c of [...AUD, 'AUD-ISO19011']) await tide('lead', 'Lalit Lead', c, add(-100));
for (const c of AUD) await tide('lead2', 'Kiran Kulkarni', c, add(-100));
await tide('lead2', 'Kiran Kulkarni', 'AUD-EUGMP', add(-800)); // 24-month requalification: expired
for (const c of AUD) await tide('au', 'Anil Auditor', c, add(-30));
for (const c of AUD) await tide('au2', 'Divya Desai', c, add(-30));
await tide('au2', 'Divya Desai', 'AUD-SCHM', add(-300), add(12)); // its own end date in 12 days: due
for (const c of AUD.slice(1)) await tide('au3', 'Farhan Shaikh', c, add(-30));
await tide('au3', 'Farhan Shaikh', 'AUD-EUGMP', add(-5), null, 'not_qualified'); // failed the EU GMP test
const get = async () => (await C.hod('GET', '/api/quals')).j;
const byId = (Q) => Object.fromEntries(Q.people.map((p) => [p.id, p]));

test('matrix: statuses from TIDE records, levels and experience', async () => {
  assert.equal((await C.hod('POST', '/api/quals/records', { person: U.lead, kind: 'experience', audits: 6, done_on: add(-400), evidence_ref: 'Audit reports 2023-2025' })).status, 200);
  const Q = await get(); const p = byId(Q);
  assert.equal(Q.tide.linked, true); assert.equal(Q.items.length, 6);
  const mine = Q.people.filter((x) => Object.values(U).includes(x.id)); // other test files' people share the identity stand-in
  assert.deepEqual(mine.map((x) => x.name).sort(), ['Anil Auditor', 'Divya Desai', 'Farhan Shaikh', 'Kiran Kulkarni', 'Lalit Lead'], 'auditors and lead auditors only');
  assert.equal(p[U.lead].status, 'qualified', JSON.stringify(p[U.lead].reasons)); assert.equal(p[U.lead].level, 'lead'); assert.equal(p[U.lead].experience.total, 6);
  assert.equal(p[U.lead].cells.EUGMP.best.source, 'TIDE'); assert.ok(p[U.lead].cells.EUGMP.best.valid_until > add(600), 'trained 100 days ago + 24 months');
  assert.equal(p[U.lead2].status, 'not_qualified', 'ISO 19011 missing for a lead'); assert.equal(p[U.lead2].never, true); assert.equal(p[U.lead2].block, true);
  assert.equal(p[U.lead2].cells.EUGMP.state, 'expired');
  assert.equal(p[U.au].status, 'qualified', 'an auditor does not need the lead-only item'); assert.equal(p[U.au].cells.ISO19011.required, false);
  assert.equal(p[U.au2].status, 'due'); assert.equal(p[U.au2].cells.SCHM.state, 'due');
  assert.equal(p[U.au3].status, 'not_qualified'); assert.equal(p[U.au3].cells.EUGMP.state, 'failed');
  // everyone in CLEAR sees the matrix; only the HoD changes it
  const V = (await C.view('GET', '/api/quals')).j; assert.equal(V.can_manage, false); assert.equal(V.people.length, Q.people.length);
  assert.equal((await C.lead('POST', '/api/quals/records', { person: U.au, kind: 'experience', audits: 1, done_on: today, evidence_ref: 'x' })).status, 403);
  const st = (await C.lead('GET', '/api/quals/status')).j; assert.equal(st[U.au2].status, 'due'); assert.equal(st[U.au2].name, 'Divya Desai');
});

test('records: linked TIDE item refuses a local test; certificate counts; local item; withdraw; settings', async () => {
  let r = await C.hod('POST', '/api/quals/records', { person: U.lead2, kind: 'test', item: 'ISO19011', done_on: today, score: 80, evidence_ref: 'paper test' });
  assert.equal(r.status, 409); assert.match(r.j.error, /TIDE/);
  r = await C.hod('POST', '/api/quals/records', { person: U.lead2, kind: 'certificate', item: 'ISO19011', done_on: add(-60), evidence_ref: 'IRCA-12345' }); assert.equal(r.status, 400, 'certificate name');
  r = await C.hod('POST', '/api/quals/records', { person: U.lead2, kind: 'certificate', item: 'ISO19011', title: 'ISO 19011 lead auditor course', done_on: add(-60), valid_until: add(1000), evidence_ref: '' }); assert.equal(r.status, 400, 'evidence');
  r = await C.hod('POST', '/api/quals/records', { person: U.lead2, kind: 'certificate', item: 'ISO19011', title: 'ISO 19011 lead auditor course', done_on: add(-60), valid_until: add(1000), evidence_ref: 'Cert LA-2026-118' });
  assert.equal(r.status, 200); const cert = r.j.id;
  r = await C.hod('POST', '/api/quals/records', { person: U.lead2, kind: 'test', item: 'ISO19011', done_on: add(5), evidence_ref: 'x' }); assert.equal(r.status, 409);
  let k = byId(await get())[U.lead2]; assert.equal(k.cells.ISO19011.state, 'ok'); assert.equal(k.cells.ISO19011.best.source, 'Certificate'); assert.equal(k.status, 'expired', 'EU GMP expired now decides');
  // an item without TIDE codes is recorded in CLEAR, with a score
  assert.equal((await C.hod('PUT', '/api/quals/items', { items: [...(await get()).all_items, { code: 'AUDREP', title: 'Audit report writing', level: 'lead', tide_codes: [], sop_number: 'SOP-QA-011' }] })).status, 400, 'reason');
  r = await C.hod('PUT', '/api/quals/items', { items: [...(await get()).all_items, { code: 'AUDREP', title: 'Audit report writing', level: 'lead', tide_codes: [], sop_number: 'SOP-QA-011' }], reason: 'Plant SOP asks for report writing' });
  assert.equal(r.status, 200, JSON.stringify(r.j));
  assert.equal(byId(await get())[U.lead].status, 'not_qualified', 'new lead item not passed yet');
  r = await C.hod('POST', '/api/quals/records', { person: U.lead, kind: 'test', item: 'AUDREP', done_on: add(-1), score: 86, passed: true, evidence_ref: 'Test sheet QA/AT/07' }); assert.equal(r.status, 200);
  const L = byId(await get())[U.lead]; assert.equal(L.status, 'qualified'); assert.equal(L.cells.AUDREP.best.score, 86); assert.equal(L.cells.AUDREP.best.source, 'CLEAR');
  // withdraw: reason, then no longer counts; deactivating the item (not deleted) brings Lalit back
  assert.equal((await C.hod('POST', `/api/quals/records/${cert}/withdraw`, {})).status, 400);
  assert.equal((await C.hod('POST', `/api/quals/records/${cert}/withdraw`, { reason: 'Wrong person' })).status, 200);
  assert.equal((await C.hod('POST', `/api/quals/records/${cert}/withdraw`, { reason: 'again' })).status, 404);
  k = byId(await get())[U.lead2]; assert.equal(k.cells.ISO19011.state, 'missing');
  const items = (await get()).all_items.map((x) => (x.code === 'AUDREP' ? { ...x, active: false } : x));
  assert.equal((await C.hod('PUT', '/api/quals/items', { items, reason: 'Merged into the self-inspection SOP' })).status, 200);
  const Q = await get(); assert.equal(Q.items.length, 6); assert.equal(Q.all_items.length, 7);
  // settings: a 36-month period makes Kiran's EU GMP valid again (expired -> not expired)
  assert.equal((await C.hod('PUT', '/api/quals/settings', { requal_months: 36, reason: 'Plant SOP: 3 years' })).status, 200);
  assert.equal(byId(await get())[U.lead2].cells.EUGMP.state, 'ok');
  assert.equal((await C.hod('PUT', '/api/quals/settings', { requal_months: 24, reason: 'back' })).status, 200);
  const log = (await C.hod('GET', '/api/quals/log')).j.map((x) => x.action);
  for (const a of ['qualification recorded', 'qualification record withdrawn', 'qualification items changed', 'qualification settings changed']) assert.ok(log.includes(a), a);
  assert.equal((await C.lead('GET', '/api/quals/log')).status, 403);
});

test('TIDE link cut: status unknown, the reason shown, nothing stale; standalone rule (unit)', async () => {
  await P.tideSu`select platform.set_link('audit_app', array['training_v1'], false, 'CC-Q1', 'cut for test')`;
  try {
    const Q = await get(); assert.match(Q.tide.off, /Connection to TIDE is off/);
    assert.ok(Q.people.every((p) => p.status === 'unknown'));
    // the schedule then warns (cannot tell) and does not block
    assert.equal((await C.hod('POST', '/api/team/departments', { name: 'Quality Assurance' })).status, 200);
    const r = await C.hod('POST', '/api/schedule', { department: 'Quality Assurance', planned_date: today, lead: U.lead2 }); assert.equal(r.status, 200, JSON.stringify(r.j)); assert.match(r.j.warning, /Unknown/);
  } finally { await P.tideSu`select platform.set_link('audit_app', array['training_v1'], true, 'CC-Q2', 'restored')`; }
  assert.equal(byId(await get())[U.lead].status, 'qualified');
  // standalone (no TIDE): local tests decide
  const items = [{ code: 'A', title: 'A', level: 'auditor', tide_codes: ['X'] }, { code: 'B', title: 'B', level: 'lead', tide_codes: [] }];
  const S = { requal_months: 24, due_days: 30, lead_min_audits: 2 };
  const ev = (records, role = 'member', exp = null) => evaluate({ person: { id: 'p', role }, items, settings: S, tide: [], tideOn: false, records, exp, today: '2026-12-27' });
  assert.equal(ev([]).status, 'not_qualified');
  const t = (code, done, extra = {}) => ({ kind: 'test', item_code: code, done_on: done, passed: true, score: 90, evidence_ref: 'r', ...extra });
  assert.equal(ev([t('A', '2026-01-10')]).status, 'qualified');
  assert.equal(ev([t('A', '2025-01-10')]).status, 'due', 'valid to 2027-01-10: within 30 days');
  assert.equal(ev([t('A', '2024-12-20')]).status, 'expired', 'valid to 2026-12-20');
  assert.equal(ev([t('A', '2026-01-10', { passed: false })]).status, 'not_qualified', 'failed');
  assert.equal(ev([t('A', '2026-01-10'), { kind: 'certificate', item_code: 'B', title: 'ISO 19011 LA', done_on: '2026-02-01', evidence_ref: 'c' }], 'lead').status, 'not_qualified', 'lead: audits missing');
  const lead = ev([t('A', '2026-01-10'), { kind: 'certificate', item_code: 'B', title: 'ISO 19011 LA', done_on: '2026-02-01', evidence_ref: 'c' }, { kind: 'experience', audits: 2, done_on: '2026-01-01' }], 'lead');
  assert.equal(lead.status, 'qualified'); assert.equal(lead.never, false);
});

test('browser: matrix, details, record form, items; team assignment warns about an unqualified auditor (1440 px and 390 px)', { skip: !E2E }, async () => {
  const { createRequire } = await import('node:module');
  const { chromium } = createRequire(process.env.PW_MODULES || './node_modules/')('playwright-core');
  const br = await chromium.launch({ executablePath: process.env.PW_CHROME || undefined });
  const shots = process.env.PGTEST_SHOTS || fs.mkdtempSync(path.join(os.tmpdir(), 'clear-qul-')); const errs = [];
  // the screens show this file's people only: other files' people in the shared identity stand-in are off for this run
  const off = (await P.idSu`update employee set active = false where active and login not like 'qul-%' returning id`).map((r) => r.id);
  async function as(key, vp) {
    core.current = 'qul-' + key;
    const ctx = await br.newContext({ viewport: vp, ...(vp.width < 500 ? { isMobile: true, hasTouch: true, deviceScaleFactor: 2 } : {}) }); const pg = await ctx.newPage();
    pg.on('pageerror', (e) => errs.push(`${key}: ${e.message}`)); pg.on('console', (x) => x.type() === 'error' && !/40[134]/.test(x.text()) && errs.push(`${key}: ${x.text()}`));
    await pg.goto(base + '/'); await pg.click('a[href="/login"]'); await pg.waitForSelector('nav a[href="#/account"]');
    return { pg, ctx };
  }
  try {
    for (const [vp, tag] of [[{ width: 1440, height: 1000 }, '1440'], [{ width: 390, height: 844 }, '390']]) {
      const { pg, ctx } = await as('hod', vp);
      await pg.click('nav.subnav a[href="#/quals"]'); await pg.waitForSelector('table.qmatrix');
      assert.equal(await pg.locator('tr.qrow').count(), 5);
      assert.ok(await pg.locator('tr.qrow', { hasText: 'Divya Desai' }).locator('.pill', { hasText: 'Due for requalification' }).count() === 1);
      if (tag === '390') assert.ok(await pg.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1), '390: no sideways scroll');
      // D62: "Audits done" is never cut: each cell's text fits its cell, and the matrix fits its card (or the card scrolls)
      const clip = await pg.evaluate(() => [...document.querySelectorAll('td.qexp')].filter((td) => {
        const w = td.closest('.qwrap'); const r = td.getBoundingClientRect(); const wr = w.getBoundingClientRect();
        const cut = [...td.querySelectorAll('.qexp-d, b')].some((x) => x.scrollWidth > x.clientWidth + 1 || x.getBoundingClientRect().right > r.right + 1);
        return cut || (r.right > wr.right + 1 && w.scrollWidth <= w.clientWidth + 1);
      }).length);
      assert.equal(clip, 0, 'Audits done not clipped');
      if (tag === '1440') assert.ok(await pg.evaluate(() => { const w = document.querySelector('.qwrap'); return w.scrollWidth <= w.clientWidth + 1; }), '1440: the matrix fits the card');
      assert.ok(await pg.locator('td.qexp', { hasText: 'before CLEAR' }).count() >= 1);
      await pg.screenshot({ path: path.join(shots, `quals-matrix-${tag}.png`), fullPage: true });
      await pg.locator('tr.qrow', { hasText: 'Kiran Kulkarni' }).locator('button.qwho').click(); await pg.waitForSelector('.qdetail');
      await pg.locator('.qdetail').scrollIntoViewIfNeeded();
      await pg.screenshot({ path: path.join(shots, `quals-person-${tag}.png`), fullPage: tag === '1440' });
      await pg.click('button:has-text("+ Record result")'); await pg.waitForSelector('.dlg select');
      await pg.locator('.dlg select').nth(1).selectOption('certificate'); await pg.waitForTimeout(300);
      await pg.screenshot({ path: path.join(shots, `quals-record-${tag}.png`) });
      await pg.locator('.dlg button', { hasText: 'Cancel' }).click();
      await pg.locator('details.panel summary', { hasText: 'Required items' }).click();
      await pg.locator('details.panel', { hasText: 'Required items' }).scrollIntoViewIfNeeded();
      await pg.screenshot({ path: path.join(shots, `quals-items-${tag}.png`), fullPage: tag === '1440' });
      if (tag === '1440') { await pg.click('button:has-text("Edit items")'); await pg.waitForSelector('.dlg table.qedit'); await pg.waitForTimeout(300); await pg.screenshot({ path: path.join(shots, 'quals-edit-items-1440.png') }); await pg.locator('.dlg button', { hasText: 'Cancel' }).click(); }
      await ctx.close();
    }
    // the lead auditor assigns an auditor who failed a test: a warning line under the table (not a block)
    const tid = (await C.hod('POST', '/api/templates', { name: 'Warn', config: { markets: ['india'], plants: [] }, lead: U.lead })).j.id;
    const aid = (await C.lead('POST', `/api/templates/${tid}/finalise`, {})).j.audit_id;
    const { pg, ctx } = await as('lead', { width: 1440, height: 1000 });
    await pg.goto(base + '/#/audit/' + aid); await pg.waitForSelector('table.asg');
    const sel = pg.locator('table.asg tbody tr').first().locator('select').first();
    await sel.selectOption(U.au3);
    await pg.waitForSelector('.qualwarn .notice'); assert.match(await pg.locator('.qualwarn').textContent(), /Farhan Shaikh – Not qualified/);
    await pg.locator('.qualwarn').scrollIntoViewIfNeeded();
    await pg.screenshot({ path: path.join(shots, 'assign-qual-warning-1440.png') });
    await ctx.close();
    assert.deepEqual(errs, []);
  } finally { await br.close(); if (off.length) await P.idSu`update employee set active = true where id = any(${off}::uuid[])`; }
});
