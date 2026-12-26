// Text boxes grow with their text (D56, owner 26 Dec 2026): on the audit point page the risk table's "Potential risks" and
// "Potential remediation" boxes cut a long AI suggestion off after about three lines. Browser run (PGTEST_E2E=1): an
// Audit Assistant draft with long suggested rows (the same rows the "Suggest risks and fixes" button fills in) shows every
// text box in full (no inner scroll: scrollHeight <= clientHeight) at 1280 px and at 390 px, after the window narrows,
// and while typing a long text into a new row. PGTEST_SHOTS = a folder for the screenshots.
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
const P = await startPlatform('grow-'); const { base } = P;
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'clear-grow-'));
test.after(() => { P.close(); fs.rmSync(tmp, { recursive: true }); });
const U = {}; const C = {};
for (const [k, codes, name] of [['hod', 'qa', 'Hema HoD'], ['lead', 'lead', 'Lalit Lead'], ['au', ['audit.audit.perform'], 'Anil Auditor'],
  ['ve', ['audit.audit.verify'], 'Veena Verifier'], ['rv', ['audit.audit.verify'], 'Ravi Reverifier']]) {
  const b = await P.person(k, codes, name); U[k] = b.sub; C[k] = P.as(b);
}
const LONG_RISK = 'Unverified incoming components may be used in production: a wrong, contaminated or sub-potent material can enter the batch '
  + 'without being detected, leading to out-of-specification product, recalls and possible patient harm, because the supplier certificates of '
  + 'analysis are accepted without any periodic check of their reliability and no identity test is done on each container received.';
const LONG_FIX = 'Introduce an identity test on every incoming container before release; qualify suppliers with a documented audit and periodic '
  + 'full testing to confirm the certificates of analysis; update the receipt SOP, train the stores and QC staff, and review the last twelve '
  + 'months of receipts to find any material that was used without an identity test. Track the CAPA to closure and check its effect.';
const TYPED = 'Typed by the auditor: ' + 'the line clearance record of the previous batch was not signed by the second person, so the room may still hold labels of the other product. '.repeat(3);

test('browser: long risk table texts show in full at 1280 px and 390 px, after narrowing and while typing', { skip: !E2E }, async () => {
  const { createRequire } = await import('node:module');
  const { chromium } = createRequire(process.env.PW_MODULES || './node_modules/')('playwright-core');
  const tid = (await C.hod('POST', '/api/templates', { name: 'Grow', config: { markets: ['india'], plants: [] }, lead: U.lead })).j.id;
  const aid = await leadAudit(C.hod, C.lead, U.lead, tid, 'Grow audit');
  assert.equal((await C.lead('POST', `/api/audits/${aid}/assign`, { areas: { QS: { answerer: U.au, verifier: U.ve, reverifier: U.rv } } })).status, 200);
  assert.equal((await C.lead('POST', `/api/audits/${aid}/start`, {})).status, 200);
  // every line but one decided already (set-up in the throwaway database); the last one holds an Audit Assistant draft
  // with long suggested risk rows, as the engine writes it
  const lines = auditLines(DATA, (await C.au('GET', '/api/audits/' + aid)).j.config); const k = lines.find((l) => l.area === 'QS').key;
  const all = Object.fromEntries(lines.filter((l) => l.key !== k).map((l) => [l.key, { a: 'Compliant', st: 'reverified' }]));
  const sug = { risks: [{ risk: LONG_RISK, level: 'High', mitigation: LONG_FIX, why: 'patient safety', basis: 'Schedule M' }, { risk: 'Short risk', level: 'Low', mitigation: 'Short fix' }],
    overall: { level: 'High', reason: 'Materials of unknown identity can reach the patient.' }, now: ['Quarantine the received lots'], at: new Date().toISOString() };
  all[k] = { auto: { a: 'Not compliant', note: 'Supplier certificates are accepted without verifying their reliability; no identity test per container.', ev: 'Receipt records of the last month', at: new Date().toISOString(), sug } };
  await P.auditSu`update audits set answers = ${P.auditSu.json(all)} where id = ${aid}`;

  const br = await chromium.launch({ executablePath: process.env.PW_CHROME || undefined });
  const errs = []; const shots = process.env.PGTEST_SHOTS || tmp;
  // every text box of the answer form: its whole text visible (no inner scroll), the long ones grown past three lines
  const boxes = (pg) => pg.evaluate(() => [...document.querySelectorAll('.aform textarea')].filter((t) => t.offsetParent)
    .map((t) => ({ cls: t.className, len: t.value.length, sh: t.scrollHeight, ch: t.clientHeight, oy: getComputedStyle(t).overflowY })));
  const allShown = async (pg, what) => {
    await pg.waitForTimeout(150); const b = await boxes(pg);
    assert.ok(b.length >= 4, what + ': risk boxes on the page ' + JSON.stringify(b));
    for (const x of b) assert.ok(x.sh <= x.ch + 1, `${what}: ${x.cls} (${x.len} chars) cut off: scrollHeight ${x.sh} > clientHeight ${x.ch}`);
    const long = b.filter((x) => x.len > 300); assert.ok(long.length >= 2, what + ': long boxes');
    for (const x of long) assert.ok(x.ch > 80, `${what}: long box grew (${x.ch} px)`);
    return b;
  };
  async function as(key, vp) {
    core.current = 'grow-' + key;
    const ctx = await br.newContext({ viewport: vp, ...(vp.width < 500 ? { isMobile: true, hasTouch: true, deviceScaleFactor: 2 } : {}) }); const pg = await ctx.newPage();
    pg.on('pageerror', (e) => errs.push(`${key}: ${e.message}`)); pg.on('console', (m) => m.type() === 'error' && !/40[134]/.test(m.text()) && errs.push(`${key}: ${m.text()}`));
    await pg.goto(base + '/'); await pg.click('a[href="/login"]'); await pg.waitForSelector('nav a[href="#/account"]');
    return { pg, ctx };
  }
  const openPoint = async (pg) => {
    await pg.goto(base + '/#/audit/' + aid);
    await pg.waitForSelector('.aform textarea.rk', { state: 'attached', timeout: 20000 }).catch(async () => { await pg.locator('details.area summary').first().click(); });
    await pg.locator('.aform textarea.rk').first().scrollIntoViewIfNeeded(); await pg.waitForSelector('.aform textarea.rk');
  };
  const shot = async (pg, name) => { await pg.locator('.riskbox').first().screenshot({ path: path.join(shots, name), style: '.sticky { position: static !important; }' }); }; // the sticky filter bar would cover a tall shot
  try {
    // desktop, full CLEAR: the draft's rows fill the risk table
    let { pg, ctx } = await as('au', { width: 1280, height: 900 });
    await openPoint(pg);
    assert.equal(await pg.locator('.aform textarea.rk').first().inputValue(), LONG_RISK);
    const b = await allShown(pg, '1280 render'); assert.ok(b.every((x) => x.oy === 'hidden'), 'no inner scrollbar');
    await shot(pg, 'desktop-1280-risk-table.png');
    // narrowing the window re-fits the boxes (the text wraps into more lines)
    await pg.setViewportSize({ width: 390, height: 844 }); await allShown(pg, 'narrowed to 390');
    await pg.setViewportSize({ width: 1280, height: 900 }); await allShown(pg, 'back to 1280');
    // typing: a new row grows while the auditor types; emptying it shrinks it back to the small size
    await pg.locator('.riskbox button', { hasText: '+ Add row' }).click();
    const nb = pg.locator('.aform textarea.rk').last(); const h0 = await nb.evaluate((t) => t.clientHeight);
    await nb.click(); await nb.pressSequentially(TYPED.slice(0, 120)); await nb.fill(TYPED);
    await allShown(pg, '1280 typing'); const h1 = await nb.evaluate((t) => t.clientHeight); assert.ok(h1 > h0 + 30, `typed box grew ${h0} -> ${h1}`);
    await shot(pg, 'desktop-1280-typing.png');
    await nb.fill(''); await pg.waitForTimeout(100); assert.equal(await nb.evaluate((t) => t.clientHeight), h0, 'emptied box back to its small size');
    await ctx.close();
    // phone, full CLEAR at 390 px
    ({ pg, ctx } = await as('au', { width: 390, height: 844 }));
    await openPoint(pg); await allShown(pg, '390');
    assert.ok(await pg.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1), '390: no sideways scroll');
    await shot(pg, 'phone-390-risk-table.png');
    await ctx.close();
    assert.deepEqual(errs, []);
  } finally { await br.close(); }
});
