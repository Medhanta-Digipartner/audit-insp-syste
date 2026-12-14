// Browser run (PGTEST_E2E=1; Playwright + Chromium already on the server, read-only: PW_MODULES = a node_modules folder
// holding playwright-core, PLAYWRIGHT_BROWSERS_PATH as usual). Every role signs in through core and sees its own pages;
// the HoD's one-person audit picks people / equipment from Medhanta; no JavaScript error on any page.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { leadAudit } from './_tpl.js';
import { startPlatform, core } from './harness.js';
const { auditLines } = await import('../../public/select.js');
const DATA = JSON.parse(fs.readFileSync(new URL('../../data/items.json', import.meta.url)));
const E2E = !!process.env.PGTEST_E2E;
const P = await startPlatform('e2e-'); const { base } = P;
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'mac-e2e-'));
test.after(() => { P.close(); fs.rmSync(tmp, { recursive: true }); });

// live bug 1.28.48 (lead 10 Dec): a fresh page load of #/login threw "Cannot access 'endedLine' before initialization"
// (the router ran before the rest of app.js was evaluated) instead of showing the sign-in box
test('browser: a fresh load of #/login (and of a deep link while signed out) shows the sign-in box, no script error', { skip: !E2E }, async () => {
  const { createRequire } = await import('node:module');
  const { chromium } = createRequire(process.env.PW_MODULES || './node_modules/')('playwright-core');
  const br = await chromium.launch({ executablePath: process.env.PW_CHROME || undefined });
  try {
    for (const hash of ['#/login', '#/audit/1']) {
      const ctx = await br.newContext(); const pg = await ctx.newPage(); const errs = [];
      pg.on('pageerror', (e) => errs.push(e.message));
      await pg.goto(base + '/' + hash); await pg.waitForSelector('a[href="/login"]', { timeout: 15000 });
      assert.equal(await pg.locator('text=Sign in with your Medhanta login.').count(), 1, hash);
      assert.deepEqual(errs, [], hash); await ctx.close();
    }
  } finally { await br.close(); }
});

test('browser: each role signs in through core and sees its pages; HoD sees no points of an open audit', { skip: !E2E }, async () => {
  const { createRequire } = await import('node:module');
  const { chromium } = createRequire(process.env.PW_MODULES || './node_modules/')('playwright-core');
  const U = {}; const C = {};
  for (const [k, role, name] of [['hod', 'qa', 'Hema HoD'], ['lead', 'lead', 'Lalit Lead'], ['m1', 'member', 'Mira Auditor'], ['m2', 'member', 'Mohan Verifier'], ['ap', 'approver', 'Asha Approver']]) {
    const b = await P.person(k, role, name); U[k] = b.sub; C[k] = P.as(b);
  }
  const room = (await P.mdSu`insert into item (kind, code, name, active) values ('equipment', 'EQ-E2E', 'Tablet press E2E', true) returning id::text`)[0].id;
  await C.hod('POST', '/api/team/departments', { name: 'Production' });
  const tid = (await C.hod('POST', '/api/templates', { name: 'E2E', config: { markets: ['india'], plants: [] }, lead: U.lead })).j.id;
  const aid = await leadAudit(C.hod, C.lead, U.lead, tid, 'Internal E2E');
  const oid = (await C.hod('POST', '/api/audits', { template_id: tid, name: 'One-person E2E' })).j.id;
  const cfg = (await C.ap('GET', '/api/audits/' + aid)).j.config; const k = auditLines(DATA, cfg).find((l) => l.area === 'QS').key;
  assert.equal((await C.lead('POST', `/api/audits/${aid}/assign`, { areas: { QS: { answerer: U.m1, dept: 'Production', verifier: U.m2 } } })).status, 200);
  assert.equal((await C.lead('POST', `/api/audits/${aid}/start`, {})).status, 200);
  // owner 13 Dec: a second audit the lead starts on the screen (HoD created it and picked the lead)
  const aid2 = await leadAudit(C.hod, C.lead, U.lead, tid, 'Planned E2E');
  assert.equal((await C.lead('POST', `/api/audits/${aid2}/assign`, { areas: { QS: { answerer: U.m1, verifier: U.m2 } } })).status, 200);
  assert.equal((await C.m1('POST', `/api/audits/${aid}/line`, { key: k, action: 'answer', a: 'Compliant', note: 'E2E-SECRET-NOTE' })).status, 200);

  const br = await chromium.launch({ executablePath: process.env.PW_CHROME || undefined });
  const errs = []; const shots = process.env.PGTEST_SHOTS || tmp;
  async function as(key) {
    core.current = 'e2e-' + key;
    const ctx = await br.newContext({ viewport: { width: 1200, height: 900 } }); const pg = await ctx.newPage();
    pg.on('pageerror', (e) => errs.push(`${key}: ${e.message}`)); pg.on('console', (m) => m.type() === 'error' && !/40[134]/.test(m.text()) && errs.push(`${key}: ${m.text()}`));
    await pg.goto(base + '/'); await pg.waitForSelector('a[href="/login"]'); await pg.click('a[href="/login"]');
    await pg.waitForSelector('nav a[href="#/account"]');
    return { pg, ctx };
  }
  try {
    // HoD: home, one-person audit with pickers, the internal audit without points, Team
    let { pg, ctx } = await as('hod');
    await pg.waitForSelector('text=Templates & audits');
    assert.equal(await pg.locator('nav a[href="#/ask"]').count(), 0, 'no Ask on the platform');
    await pg.goto(base + '/#/audit/' + oid); await pg.waitForSelector('.hdrpick');
    await pg.locator('.hdrpick input[type=search]').nth(0).fill('Mira'); await pg.locator('.pickres button', { hasText: 'Mira' }).first().click();
    await pg.locator('details.area summary').first().click();
    await pg.locator('.linkbtn').first().click();
    await pg.locator('.links select').first().selectOption('equipment');
    await pg.locator('.links input[type=search]').first().fill('E2E'); await pg.locator('.links .pickres button', { hasText: 'EQ-E2E' }).click();
    await pg.locator('.ans button.No').first().click();
    await pg.waitForSelector('text=Saved ✓', { timeout: 20000 });
    const one = (await C.hod('GET', '/api/audits/' + oid)).j;
    assert.equal(one.header.auditors[0].id, U.m1); assert.ok(Object.values(one.answers).some((v) => v.links?.some((l) => l.id === room)));
    await pg.screenshot({ path: path.join(shots, 'clear-hod-one-person.png') });
    await pg.goto(base + '/#/audit/' + aid); await pg.waitForSelector('text=Progress per area');
    assert.ok(!(await pg.content()).includes('E2E-SECRET-NOTE'), 'the HoD sees no answers of an open audit');
    await pg.screenshot({ path: path.join(shots, 'clear-hod-open-audit.png') });
    await pg.goto(base + '/#/closing/' + aid); await pg.waitForSelector('text=Closing readiness');
    await pg.goto(base + '/#/team'); await pg.waitForSelector('text=Rights in Medhanta'); await pg.waitForSelector('text=Mira Auditor');
    await pg.screenshot({ path: path.join(shots, 'clear-hod-team.png') });
    await ctx.close();
    // lead auditor: assignment only; he starts the planned audit (owner 13 Dec)
    ({ pg, ctx } = await as('lead'));
    await pg.goto(base + '/#/audit/' + aid); await pg.waitForSelector('text=Internal audit – lead auditor');
    assert.ok(!(await pg.content()).includes('E2E-SECRET-NOTE'));
    assert.equal(await pg.locator('button', { hasText: 'Start audit' }).count(), 0, 'already started: no Start button');
    await pg.screenshot({ path: path.join(shots, 'clear-lead-audit.png') });
    await pg.goto(base + '/#/'); await pg.waitForSelector('text=Assign and start');
    await pg.goto(base + '/#/audit/' + aid2); await pg.waitForSelector('text=Start the audit');
    await pg.screenshot({ path: path.join(shots, 'clear-lead-start.png') });
    // UI revamp (13 Dec): the confirmation is an in-page dialog with the same text; its button starts the audit
    await pg.locator('main button', { hasText: 'Start audit' }).click();
    await pg.waitForSelector('.dlg >> text=Start the audit now?');
    await pg.locator('.dlg button', { hasText: 'Start audit' }).click();
    await pg.waitForFunction(() => !document.body.innerText.includes('Start the audit'), null, { timeout: 20000 });
    assert.ok((await C.lead('GET', '/api/audits/' + aid2)).j.flow.started, 'started from the screen');
    await ctx.close();
    // audit team: his work, the point card
    ({ pg, ctx } = await as('m2'));
    await pg.waitForSelector('text=Open my points'); await pg.click('text=Open my points');
    await pg.waitForSelector('text=E2E-SECRET-NOTE', { state: 'attached', timeout: 20000 }).catch(async () => { await pg.locator('details.area summary').first().click(); await pg.waitForSelector('text=E2E-SECRET-NOTE', { state: 'attached' }); });
    await pg.screenshot({ path: path.join(shots, 'clear-member-audit.png') }); await ctx.close();
    // final approver: closing summary
    ({ pg, ctx } = await as('ap'));
    await pg.waitForSelector('text=Audits to close'); await pg.goto(base + '/#/closing/' + aid); await pg.waitForSelector('text=Closing summary');
    await pg.screenshot({ path: path.join(shots, 'clear-approver-closing.png') }); await ctx.close();
    assert.deepEqual(errs, []);
  } finally { await br.close(); }
});
