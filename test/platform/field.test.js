// Field mode (owner 16 Dec 2026): CLEAR's phone screens at /field (Android app shell, iPhone home-screen web app). The same
// answer / verify / closing screens, API and server rules as full CLEAR. Tests: the page and its web-app manifest (scope
// /field, standalone, icons), sign-in comes back to /field (and only there), and in the browser (PGTEST_E2E=1) at 390 x 844
// one point answered with a camera photo -> verified -> re-verified -> the audit approved and closed, each person on /field.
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
const P = await startPlatform('fld-'); const { base } = P;
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'mac-field-'));
test.after(() => { P.close(); fs.rmSync(tmp, { recursive: true }); });
const U = {}; const C = {};
for (const [k, codes, name] of [['hod', 'qa', 'Hema HoD'], ['lead', 'lead', 'Lalit Lead'], ['au', ['audit.audit.perform'], 'Anil Auditor'],
  ['ve', ['audit.audit.verify'], 'Veena Verifier'], ['rv', ['audit.audit.verify'], 'Ravi Reverifier'], ['ap', 'approver', 'Asha Approver']]) {
  const b = await P.person(k, codes, name); U[k] = b.sub; C[k] = P.as(b);
}

test('/field: the phone page with its web-app manifest (scope /field, standalone, icons) and the iPhone tags', async () => {
  for (const p of ['/field', '/field/']) {
    const r = await fetch(base + p); assert.equal(r.status, 200, p); const t = await r.text();
    assert.match(t, /<body class="field">/); assert.match(t, /<link rel="manifest" href="\/field\.webmanifest">/);
    assert.match(t, /name="apple-mobile-web-app-capable" content="yes"/); assert.match(t, /name="apple-mobile-web-app-status-bar-style"/);
    assert.match(t, /rel="apple-touch-icon"[^>]*href="\/brand\/clear-180\.png"/); assert.match(t, /viewport-fit=cover/);
  }
  assert.doesNotMatch(await (await fetch(base + '/')).text(), /class="field"/, 'full CLEAR unchanged');
  const r = await fetch(base + '/field.webmanifest'); assert.equal(r.status, 200); assert.match(r.headers.get('content-type'), /application\/manifest\+json/);
  const m = await r.json();
  assert.equal(m.scope, '/field'); assert.equal(m.start_url, '/field'); assert.equal(m.display, 'standalone');
  for (const ic of m.icons) { const x = await fetch(base + ic.src); assert.equal(x.status, 200, ic.src); assert.equal(x.headers.get('content-type'), 'image/png'); }
  assert.ok(m.icons.some((i) => i.sizes === '512x512' && i.purpose === 'maskable') && m.icons.some((i) => i.sizes === '192x192'));
});

test('sign-in from /field comes back to /field; any other "to" goes to the full app', async () => {
  const land = async (q) => {
    const b = P.browser(); core.current = 'fld-au'; let r = await b.go(`${base}/login${q}`); let last = null;
    for (let i = 0; i < 6 && r.headers.get('location'); i++) { const u = new URL(r.headers.get('location'), base); if (u.pathname === '/cb') { r = await b.go(u.href); last = r.headers.get('location'); break; } r = await b.go(u.href); }
    return last;
  };
  assert.equal(await land('?to=field'), '/field');
  assert.equal(await land(''), '/');
  assert.equal(await land('?to=https://example.org/x'), '/');
});

test('browser 390 x 844: auditor answers with a camera photo, verifier and re-verifier accept, final approver closes; all on /field', { skip: !E2E }, async () => {
  const { createRequire } = await import('node:module');
  const { chromium } = createRequire(process.env.PW_MODULES || './node_modules/')('playwright-core');
  const tid = (await C.hod('POST', '/api/templates', { name: 'Field', config: { markets: ['india'], plants: [] }, lead: U.lead })).j.id;
  const aid = await leadAudit(C.hod, C.lead, U.lead, tid, 'Field audit');
  assert.equal((await C.lead('POST', `/api/audits/${aid}/assign`, { areas: { QS: { answerer: U.au, verifier: U.ve, reverifier: U.rv } } })).status, 200);
  assert.equal((await C.lead('POST', `/api/audits/${aid}/start`, {})).status, 200);
  // every line but one decided already (set-up in the throwaway database); the last one goes through the phone screens
  const lines = auditLines(DATA, (await C.ap('GET', '/api/audits/' + aid)).j.config); const k = lines.find((l) => l.area === 'QS').key;
  const all = Object.fromEntries(lines.filter((l) => l.key !== k).map((l) => [l.key, { a: 'Compliant', st: 'reverified' }]));
  await P.auditSu`update audits set answers = ${P.auditSu.json(all)} where id = ${aid}`;

  const br = await chromium.launch({ executablePath: process.env.PW_CHROME || undefined });
  const errs = []; const shots = process.env.PGTEST_SHOTS || tmp;
  async function as(key) {
    core.current = 'fld-' + key;
    const ctx = await br.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, deviceScaleFactor: 2 }); const pg = await ctx.newPage();
    pg.on('pageerror', (e) => errs.push(`${key}: ${e.message}`)); pg.on('console', (m) => m.type() === 'error' && !/40[134]/.test(m.text()) && errs.push(`${key}: ${m.text()}`));
    await pg.goto(base + '/field'); await pg.waitForSelector('a[href="/login?to=field"]'); await pg.click('a[href="/login?to=field"]');
    await pg.waitForSelector('nav >> text=Full CLEAR'); assert.equal(new URL(pg.url()).pathname, '/field', key + ' back on /field');
    return { pg, ctx };
  }
  const noSideScroll = async (pg, what) => assert.ok(await pg.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1), what + ': no sideways scroll');
  try {
    // HoD: not a field role
    let { pg, ctx } = await as('hod'); await pg.waitForSelector('text=The phone screens are for the audit team'); await ctx.close();
    // auditor (perform only): Answer 1 point -> photo from the camera input -> Compliant -> Submit -> All done
    ({ pg, ctx } = await as('au'));
    await pg.waitForSelector('text=Answer 1 point'); assert.equal(await pg.locator('text=/^Verify /').count(), 0, 'no verify button without the right');
    await noSideScroll(pg, 'auditor home'); await pg.screenshot({ path: path.join(shots, 'field-auditor-home.png') });
    await pg.click('text=Answer 1 point'); await pg.waitForSelector('text=Point 1 of 1');
    assert.doesNotMatch(await pg.locator('main').innerText(), /\bnull\b|\bundefined\b/, 'no stray null / undefined text');
    const cam = pg.locator('input[type=file][capture=environment]');
    assert.equal(await cam.count(), 1); assert.equal(await cam.getAttribute('accept'), 'image/*');
    assert.equal(await pg.locator('text=Pull corresponding SOPs').count(), 0, 'no AI buttons in field mode');
    const jpg = Buffer.from('/9j/4AAQSkZJRgABAQEASABIAAD/2wBDAP//////////////////////////////////////////////////////////////////////////////////////wAALCAABAAEBAREA/8QAFAABAAAAAAAAAAAAAAAAAAAACf/EABQQAQAAAAAAAAAAAAAAAAAAAAD/2gAIAQEAAD8AKp//2Q==', 'base64');
    await cam.setInputFiles({ name: 'image.jpg', mimeType: 'image/jpeg', buffer: jpg });
    await pg.waitForSelector('.files .chip >> text=/^Photo .*\\.jpg$/');
    await pg.locator('label.f', { hasText: 'Observation' }).locator('textarea').fill('Field check: the quality manual is in force and signed.');
    await pg.locator('.ans.st5 button', { hasText: /^Compliant$/ }).click();
    await noSideScroll(pg, 'answer form'); await pg.screenshot({ path: path.join(shots, 'field-auditor-answer.png'), fullPage: true });
    await pg.click('text=Submit answer'); await pg.waitForSelector('text=All done');
    let a = (await C.ap('GET', '/api/audits/' + aid)).j; assert.equal(a.answers[k].st, 'answered'); assert.equal(a.answers[k].a, 'Compliant');
    assert.ok(a.files.some((f) => f.key === k && /^Photo .*\.jpg$/.test(f.name)), 'photo attached to the point');
    await ctx.close();
    // verifier: Verify 1 point -> Accept
    ({ pg, ctx } = await as('ve'));
    await pg.click('text=Verify 1 point'); await pg.waitForSelector('text=Field check: the quality manual');
    await noSideScroll(pg, 'verify'); await pg.screenshot({ path: path.join(shots, 'field-verifier.png'), fullPage: true });
    await pg.locator('.sform button', { hasText: /^Accept$/ }).click(); await pg.waitForSelector('text=All done'); await ctx.close();
    // re-verifier: Re-verify 1 point -> Accept
    ({ pg, ctx } = await as('rv'));
    await pg.click('text=Re-verify 1 point'); await pg.locator('.sform button', { hasText: /^Accept$/ }).click(); await pg.waitForSelector('text=All done'); await ctx.close();
    assert.equal((await C.ap('GET', '/api/audits/' + aid)).j.answers[k].st, 'reverified');
    // final approver: Review and approve -> Approve and close (no CAPA: every point Compliant)
    ({ pg, ctx } = await as('ap'));
    await pg.click('text=Review and approve'); await pg.waitForSelector('text=Final approval');
    await noSideScroll(pg, 'closing'); await pg.screenshot({ path: path.join(shots, 'field-approver.png'), fullPage: true });
    await pg.locator('label.f', { hasText: 'Comment' }).locator('input').fill('Approved on the phone');
    await pg.click('text=Approve and close'); await pg.waitForSelector('text=Status: closed');
    a = (await C.ap('GET', '/api/audits/' + aid)).j; assert.equal(a.status, 'closed');
    await ctx.close();
    assert.deepEqual(errs, []);
  } finally { await br.close(); }
});
