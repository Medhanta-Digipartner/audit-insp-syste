// Owner 26 Dec 2026: in the lead auditor's template editor (finalising it creates the audit) the lead ticks several
// areas (departments) and removes them together: one request, one transaction, the same rule as "Remove whole area"
// per area, one insert-only trail entry per area. Not removable (nothing in scope / already removed) = nothing removed.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { startPlatform } from './harness.js';
const { selectItems, selectPoints, selectOthers, otherKey, auditLines } = await import('../../public/select.js');
const DATA = JSON.parse(fs.readFileSync(new URL('../../data/items.json', import.meta.url)));
const P = await startPlatform('ma-'); const db = P.auditSu;
const U = {}; const C = {}; const B = {};
for (const [k, role] of [['hod', 'qa'], ['lead', 'lead'], ['lead2', 'lead'], ['m1', 'member']]) {
  const b = await P.person(k, role); U[k] = b.sub; C[k] = P.as(b); B[k] = b;
}
test.after(() => P.close());

const CFG = { mode: 'clauses', markets: ['india'], plants: [] };
// the editor's grouping: every candidate key per area (removed ones included)
const keysOf = (cfg) => {
  const g = new Map(); const put = (a, k) => { if (!g.has(a)) g.set(a, []); g.get(a).push(k); };
  if (cfg.mode === 'points') {
    for (const p of selectPoints(DATA, cfg, { keepRemoved: true })) put(p.area, 'P:' + p.id);
    for (const o of selectOthers(DATA, cfg, { keepRemoved: true })) put(o.area, otherKey(o));
  } else for (const it of selectItems(DATA.items, cfg, { keepRemoved: true })) put(it.area, it.id);
  return g;
};
const shell = async (name, config = CFG) => (await C.hod('POST', '/api/templates', { name, config, lead: U.lead })).j.id;
const areaLog = async (tid) => (await C.hod('GET', `/api/templates/${tid}/log`)).j.filter((x) => x.action === 'area removed');

test('the lead removes 2+ areas together: one request, every key of each area, one trail entry per area', async () => {
  const tid = await shell('Multi 1');
  const g = keysOf({ ...CFG, removed: {} }); const [a1, a2, a3] = [...g.keys()].filter((a) => g.get(a).length > 1);
  assert.ok(a1 && a2 && a3, 'three areas with items');
  // one point of a3 removed by hand first: the area stays removable; its other keys get the new reason, that one keeps its own
  const own = g.get(a3)[0];
  assert.equal((await C.lead('PUT', `/api/templates/${tid}/points`, { removed: { [own]: 'own reason' } })).status, 200);
  const r = await C.lead('POST', `/api/templates/${tid}/remove-areas`, { areas: [a1, a2, a3, a1], reason: 'Not at this site' });
  assert.equal(r.status, 200, JSON.stringify(r.j));
  assert.deepEqual(r.j.areas.map((x) => [x.area, x.n]), [[a1, g.get(a1).length], [a2, g.get(a2).length], [a3, g.get(a3).length - 1]], 'duplicates ignored; counts = keys newly removed');
  const t = (await C.lead('GET', '/api/templates/' + tid)).j;
  for (const a of [a1, a2]) for (const k of g.get(a)) assert.equal(t.config.removed[k], 'Not at this site');
  assert.equal(t.config.removed[own], 'own reason');
  assert.deepEqual(r.j.removed, t.config.removed, 'the screen gets the saved list back');
  const other = [...g.keys()].find((a) => ![a1, a2, a3].includes(a));
  assert.ok(g.get(other).every((k) => !(k in t.config.removed)), 'other areas untouched');
  const log = await areaLog(tid);
  assert.equal(log.length, 3, 'one trail entry per area');
  assert.deepEqual(log.map((x) => x.detail.reason), ['Not at this site', 'Not at this site', 'Not at this site']);
  assert.deepEqual(log.map((x) => x.user_name), ['User lead', 'User lead', 'User lead']);
  assert.ok(log.every((x) => x.detail.area && x.detail['points removed'] > 0));
  // stored as trail rows (audit_trail is insert-only for every role: platform.test.js PL-06)
  const n = (await db`select count(*)::int as n from audit_trail where object_type = 'template' and object_id = ${tid} and action = 'area removed'`)[0].n;
  assert.equal(n, 3);
  // finalise: the audit has no line of the removed areas
  const f = await C.lead('POST', `/api/templates/${tid}/finalise`, {}); assert.equal(f.status, 200);
  const a = (await C.hod('GET', '/api/audits/' + f.j.audit_id)).j;
  const areas = new Set(auditLines(DATA, a.config).map((l) => l.area));
  for (const x of [a1, a2, a3]) assert.ok(!areas.has(x), x + ' gone from the audit');
  assert.ok(areas.has(other));
  // finalised: no more removals (same rule as point edits)
  const late = await C.lead('POST', `/api/templates/${tid}/remove-areas`, { areas: [other], reason: 'late' });
  assert.equal(late.status, 409); assert.match(late.j.error, /finalised/);
});

test('refused for anyone but the template\'s lead auditor (server checks the role again)', async () => {
  const tid = await shell('Multi 2');
  const g = keysOf({ ...CFG, removed: {} }); const [a1, a2] = [...g.keys()].filter((a) => g.get(a).length);
  const body = { areas: [a1, a2], reason: 'x' };
  assert.equal((await C.hod('POST', `/api/templates/${tid}/remove-areas`, body)).status, 403, 'HoD');
  assert.equal((await C.lead2('POST', `/api/templates/${tid}/remove-areas`, body)).status, 404, 'another lead');
  assert.equal((await C.m1('POST', `/api/templates/${tid}/remove-areas`, body)).status, 403, 'audit team member');
  // CSRF: a write without the app's request header is refused
  const raw = await B.lead.go(P.base + `/api/templates/${tid}/remove-areas`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
  assert.equal(raw.status, 403); await raw.text();
  assert.equal((await C.lead('GET', '/api/templates/' + tid)).j.points_removed, 0);
  assert.equal((await areaLog(tid)).length, 0);
});

test('one area not removable (already removed / nothing in scope): refused with its name, NOTHING removed', async () => {
  const tid = await shell('Multi 3');
  const g = keysOf({ ...CFG, removed: {} }); const [a1, a2] = [...g.keys()].filter((a) => g.get(a).length);
  const empty = DATA.areas.find((a) => !g.get(a)?.length);
  assert.ok(empty, 'India-only clauses template has an area with nothing in scope');
  assert.equal((await C.lead('POST', `/api/templates/${tid}/remove-areas`, { areas: [a1], reason: 'first' })).status, 200);
  const before = (await C.lead('GET', '/api/templates/' + tid)).j.config.removed;
  let r = await C.lead('POST', `/api/templates/${tid}/remove-areas`, { areas: [a2, a1], reason: 'again' });
  assert.equal(r.status, 409); assert.match(r.j.error, /Nothing was removed/); assert.match(r.j.error, /already removed/);
  r = await C.lead('POST', `/api/templates/${tid}/remove-areas`, { areas: [a2, empty], reason: 'again' });
  assert.equal(r.status, 409); assert.match(r.j.error, /nothing in scope/);
  assert.deepEqual((await C.lead('GET', '/api/templates/' + tid)).j.config.removed, before, 'a2 not removed either');
  assert.equal((await areaLog(tid)).length, 1, 'no trail entry for the refused request');
  // input checks
  assert.equal((await C.lead('POST', `/api/templates/${tid}/remove-areas`, { areas: [a2], reason: '  ' })).status, 400, 'reason required');
  assert.equal((await C.lead('POST', `/api/templates/${tid}/remove-areas`, { areas: [], reason: 'x' })).status, 400, 'no area');
  assert.equal((await C.lead('POST', `/api/templates/${tid}/remove-areas`, { areas: ['NOPE'], reason: 'x' })).status, 400, 'unknown area');
});

test('audit points templates: points and other requirements of the areas are removed', async () => {
  const cfg = { mode: 'points', markets: ['india'], plants: [] };
  const tid = await shell('Multi 4', cfg);
  const g = keysOf({ ...cfg, removed: {} }); const two = [...g.keys()].filter((a) => g.get(a).some((k) => k.startsWith('O:'))).slice(0, 2);
  assert.equal(two.length, 2);
  const r = await C.lead('POST', `/api/templates/${tid}/remove-areas`, { areas: two, reason: 'Contract site does this' });
  assert.equal(r.status, 200, JSON.stringify(r.j));
  for (const a of two) for (const k of g.get(a)) assert.equal(r.j.removed[k], 'Contract site does this');
  const t = (await C.lead('GET', '/api/templates/' + tid)).j;
  assert.ok(!auditLines(DATA, t.config).some((l) => two.includes(l.area)));
});

// Browser run (PGTEST_E2E=1, like e2e.test.js): the lead ticks two areas, sees one confirm listing them, gives one reason;
// both are removed by one request. Desktop and phone width; no script error. Screenshots to PGTEST_SHOTS when set.
test('browser: lead ticks areas, "Remove selected (N)", one confirm, removed together (desktop + phone)', { skip: !process.env.PGTEST_E2E }, async () => {
  const { createRequire } = await import('node:module');
  const { core } = await import('./harness.js');
  const { chromium } = createRequire(process.env.PW_MODULES || './node_modules/')('playwright-core');
  const shots = process.env.PGTEST_SHOTS; const errs = [];
  const br = await chromium.launch({ executablePath: process.env.PW_CHROME || undefined });
  try {
    for (const [w, hgt, tag] of [[1200, 900, 'desktop'], [390, 844, 'phone']]) {
      const tid = await shell('Unit 1 – oral solids (' + tag + ')');
      core.current = 'ma-lead';
      const ctx = await br.newContext({ viewport: { width: w, height: hgt } }); const pg = await ctx.newPage(); const reqs = [];
      pg.on('pageerror', (e) => errs.push(`${tag}: ${e.message}`)); pg.on('console', (m) => m.type() === 'error' && !/40[134]/.test(m.text()) && errs.push(`${tag}: ${m.text()}`)); // the signed-out /api/me before login (as e2e.test.js)
      pg.on('request', (r) => r.method() !== 'GET' && reqs.push(r.method() + ' ' + new URL(r.url()).pathname));
      await pg.goto(P.base + '/'); await pg.waitForSelector('a[href="/login"]'); await pg.click('a[href="/login"]');
      await pg.waitForSelector('nav a[href="#/account"]');
      await pg.goto(P.base + '/#/template/' + tid); await pg.locator('main button', { hasText: 'Edit template' }).click();
      await pg.waitForSelector('.multisel');
      assert.ok(await pg.locator('.multisel button', { hasText: 'Remove selected (0)' }).isDisabled());
      const boxes = pg.locator('details.area > summary input.areasel');
      const names = [await boxes.nth(0).getAttribute('aria-label'), await boxes.nth(1).getAttribute('aria-label')].map((x) => x.replace(/^Select /, ''));
      await boxes.nth(0).check(); await boxes.nth(1).check();
      assert.equal(await pg.locator('details.area[open]').count(), 0, 'ticking does not open the area');
      await pg.waitForSelector('.multisel button:has-text("Remove selected (2)")');
      // select all, then untick all again: back to the two
      await pg.locator('.multisel input.selall').check(); const all = await boxes.count();
      await pg.waitForSelector(`.multisel button:has-text("Remove selected (${all})")`);
      await pg.locator('.multisel input.selall').uncheck(); await boxes.nth(0).check(); await boxes.nth(1).check();
      if (shots) await pg.screenshot({ path: `${shots}/1-ticked-${tag}.png` });
      await pg.locator('.multisel button', { hasText: 'Remove selected (2)' }).click();
      await pg.waitForSelector('.dlg >> text=Remove these 2 areas from the template?');
      for (const n of names) assert.ok(await pg.locator('.dlg', { hasText: n }).count(), n + ' listed in the confirm');
      await pg.locator('.dlg input').fill('No such department at this site');
      if (shots) { await pg.waitForTimeout(400); await pg.screenshot({ path: `${shots}/2-confirm-${tag}.png` }); } // after the dialog's fade-in
      await pg.locator('.dlg button', { hasText: 'Remove 2 areas' }).click();
      await pg.waitForSelector('text=Removed 2 areas ✓');
      if (shots) await pg.screenshot({ path: `${shots}/3-removed-${tag}.png`, fullPage: tag === 'desktop' });
      assert.deepEqual(reqs, [`POST /api/templates/${tid}/remove-areas`], 'one request');
      assert.equal((await areaLog(tid)).length, 2);
      assert.equal(await pg.locator('details.area > summary', { hasText: 'Put back whole area' }).count(), 2);
      await ctx.close();
    }
    assert.deepEqual(errs, []);
  } finally { await br.close(); }
});
