// D57 (26 Dec 2026): a page the person already left never draws over the page they moved to. The bug: the lead auditor's
// home list answer (/api/audits) was still being read when they opened a template; the answer came back to the home page,
// whose next call (/api/templates) then counted as the template page's, and the home list replaced the template page.
// Browser run (PGTEST_E2E=1): reading that answer's body is held back for 1.5 s, the template is opened meanwhile, and the
// template page must stay (with its "Edit template" button) until well after the held answer came back.
import test from 'node:test';
import assert from 'node:assert/strict';
import { startPlatform, core } from './harness.js';
const E2E = !!process.env.PGTEST_E2E;
const P = await startPlatform('race-');
test.after(() => P.close());
const U = {}; const C = {};
for (const [k, codes, name] of [['hod', 'qa', 'Hema HoD'], ['lead', 'lead', 'Lalit Lead']]) { const b = await P.person(k, codes, name); U[k] = b.sub; C[k] = P.as(b); }

test('browser: a late home-list answer does not draw the home page over the template the lead already opened', { skip: !E2E }, async () => {
  const { createRequire } = await import('node:module');
  const { chromium } = createRequire(process.env.PW_MODULES || './node_modules/')('playwright-core');
  const tid = (await C.hod('POST', '/api/templates', { name: 'Race', config: { markets: ['india'], plants: [] }, lead: U.lead })).j.id;
  const br = await chromium.launch({ executablePath: process.env.PW_CHROME || undefined });
  const errs = [];
  try {
    core.current = 'race-lead';
    const ctx = await br.newContext({ viewport: { width: 1200, height: 900 } }); const pg = await ctx.newPage();
    pg.on('pageerror', (e) => errs.push(e.message)); pg.on('console', (m) => m.type() === 'error' && !/40[134]/.test(m.text()) && errs.push(m.text()));
    await pg.goto(P.base + '/'); await pg.click('a[href="/login"]'); await pg.waitForSelector('nav a[href="#/account"]');
    await pg.waitForSelector('text=My audits (lead auditor)');
    // from now on, reading the body of the next /api/audits answer waits 1.5 s (the headers arrive at once)
    await pg.evaluate(() => {
      const json = Response.prototype.json;
      window.__held = 0;
      Response.prototype.json = function () {
        if (!window.__held && new URL(this.url).pathname === '/api/audits') { window.__held = 1; return new Promise((ok) => setTimeout(ok, 1500)).then(() => { window.__held = 2; return json.call(this); }); }
        return json.call(this);
      };
    });
    await pg.evaluate(() => { location.hash = '#/account'; }); await pg.waitForSelector('text=Login');
    await pg.evaluate(() => { location.hash = '#/'; }); // home again: its /api/audits body is held
    await pg.waitForFunction(() => window.__held === 1);
    await pg.evaluate((id) => { location.hash = '#/template/' + id; }, tid); // the lead opens the template meanwhile
    await pg.waitForSelector('main button:has-text("Edit template")');
    await pg.waitForFunction(() => window.__held === 2); await pg.waitForTimeout(1500); // the held answer is back; give the old page time
    assert.equal(await pg.locator('main button', { hasText: 'Edit template' }).count(), 1, 'the template page is still shown');
    assert.equal(await pg.locator('text=My audits (lead auditor)').count(), 0, 'the home list did not draw over it');
    assert.match(await pg.evaluate(() => location.hash), new RegExp('#/template/' + tid + '$'));
    await ctx.close();
    assert.deepEqual(errs, []);
  } finally { await br.close(); }
});
