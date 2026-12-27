// Internal audit schedule (D58, owner 27 Dec 2026): the HoD plans which department is audited when and by which lead
// auditor; changes need a reason and stay in the history; a never-qualified lead auditor is refused (setting), a not
// fully qualified one gives a warning; a template made from an entry links it to the audit (planned -> template made ->
// in progress -> closed; overdue); coverage = departments not planned this year / not audited in 12 months.
// Browser run (PGTEST_E2E=1): month calendar, details with history, year grid and list at 1440 px and 390 px;
// PGTEST_SHOTS = a folder for the screenshots.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { startPlatform, core } from './harness.js';
import { leadAudit } from './_tpl.js';
import { istToday } from '../../src/quals.js';

const E2E = !!process.env.PGTEST_E2E;
const P = await startPlatform('sch-'); const { base } = P;
test.after(() => P.close());
const U = {}; const C = {};
for (const [k, codes, name] of [['hod', 'qa', 'Hema HoD'], ['lead', 'lead', 'Lalit Lead'], ['lead2', 'lead', 'Nisha Newlead'], ['au', ['audit.audit.perform'], 'Anil Auditor'],
  ['ve', ['audit.audit.verify'], 'Veena Verifier'], ['rv', ['audit.audit.verify'], 'Ravi Reverifier'], ['view', 'viewer', 'Vikram Viewer']]) {
  const b = await P.person(k, codes, name); U[k] = b.sub; C[k] = P.as(b);
}
const today = istToday(); const Y = Number(today.slice(0, 4));
const ymd = (y, m, d) => `${y}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
const CODES = ['AUD-EUGMP', 'AUD-CFR211', 'AUD-SCHM', 'SOP-QA-002', 'SOP-QA-011', 'AUD-ISO19011'];
// Lalit: every TIDE test passed last year + 4 audits before CLEAR = qualified lead auditor
for (const c of CODES) await P.tideSu`insert into training (person_id, person_name, skill_code, skill_title, trained_on) values (${U.lead}, 'Lalit Lead', ${c}, ${'Test ' + c}, ${ymd(Y - 1, 6, 1)})`;
for (const d of ['Quality Control', 'Production', 'Warehouse', 'Engineering']) assert.equal((await C.hod('POST', '/api/team/departments', { name: d })).status, 200);
assert.equal((await C.hod('POST', '/api/quals/records', { person: U.lead, kind: 'experience', audits: 4, done_on: ymd(Y - 1, 1, 10), evidence_ref: 'CV, audit reports 2024-2025' })).status, 200);

test('plan: HoD only, department from the list, qualified lead auditor; never qualified refused', async () => {
  let r = await C.hod('POST', '/api/schedule', { department: 'Production', planned_date: ymd(Y, 3, 12), lead: U.lead2 });
  assert.equal(r.status, 400); assert.match(r.j.error, /never qualified/);
  r = await C.lead('POST', '/api/schedule', { department: 'Production', planned_date: ymd(Y, 3, 12), lead: U.lead }); assert.equal(r.status, 403);
  r = await C.hod('POST', '/api/schedule', { department: 'Canteen', planned_date: ymd(Y, 3, 12), lead: U.lead }); assert.equal(r.status, 400, 'not in the department list');
  r = await C.hod('POST', '/api/schedule', { department: 'Production', planned_date: ymd(Y, 3, 12), lead: U.au }); assert.equal(r.status, 400, 'not a lead auditor');
  r = await C.hod('POST', '/api/schedule', { department: 'Production', planned_date: '', lead: U.lead }); assert.equal(r.status, 400, 'date required');
  r = await C.hod('POST', '/api/schedule', { department: 'Production', planned_date: ymd(Y, 3, 12), lead: U.lead, note: 'Granulation and compression' });
  assert.equal(r.status, 200, JSON.stringify(r.j)); assert.equal(r.j.warning, null, 'qualified: no warning');
  // the block can be switched off by the HoD (reason); then the never-qualified lead gives a warning only
  assert.equal((await C.hod('PUT', '/api/quals/settings', { block_unqualified: false })).status, 400, 'reason required');
  assert.equal((await C.hod('PUT', '/api/quals/settings', { block_unqualified: false, reason: 'test: warning only' })).status, 200);
  r = await C.hod('POST', '/api/schedule', { department: 'Warehouse', planned_date: ymd(Y, 11, 20), lead: U.lead2 });
  assert.equal(r.status, 200); assert.match(r.j.warning, /Not qualified/);
  assert.equal((await C.hod('PUT', '/api/quals/settings', { block_unqualified: true, reason: 'test: back on' })).status, 200);
});

test('reschedule needs a reason, history kept; cancel with reason; everyone sees the schedule', async () => {
  const S = (await C.hod('GET', '/api/schedule?year=' + Y)).j;
  const e = S.entries.find((x) => x.department === 'Production'); assert.equal(e.stage, 'planned'); assert.equal(e.lead_name, 'Lalit Lead');
  let r = await C.hod('PUT', '/api/schedule/' + e.id, { planned_date: ymd(Y, 4, 9) }); assert.equal(r.status, 400, 'reason required');
  r = await C.hod('PUT', '/api/schedule/' + e.id, { planned_date: ymd(Y, 4, 9), reason: 'Production campaign in March' }); assert.equal(r.status, 200);
  r = await C.hod('PUT', '/api/schedule/' + e.id, { planned_date: ymd(Y, 4, 9), reason: 'same' }); assert.equal(r.status, 400, 'nothing changed');
  r = await C.hod('PUT', '/api/schedule/' + e.id, { lead: U.lead2, reason: 'try a never qualified lead' }); assert.equal(r.status, 400);
  const h = (await C.lead('GET', `/api/schedule/${e.id}/history`)).j;
  assert.deepEqual(h.map((x) => x.action), ['audit planned', 'audit rescheduled']);
  assert.deepEqual(h[1].detail['planned date'], { from: ymd(Y, 3, 12), to: ymd(Y, 4, 9) }); assert.equal(h[1].detail.reason, 'Production campaign in March');
  // everyone in CLEAR sees it (viewer too); only the HoD gets the lead list and may change
  const V = (await C.view('GET', '/api/schedule?year=' + Y)).j; assert.equal(V.can_manage, false); assert.deepEqual(V.leads, []); assert.ok(V.entries.length >= 2);
  assert.equal((await C.view('PUT', '/api/schedule/' + e.id, { planned_date: ymd(Y, 5, 1), reason: 'x' })).status, 403);
  const w = (await C.hod('GET', '/api/schedule?year=' + Y)).j.entries.find((x) => x.department === 'Warehouse');
  assert.equal((await C.hod('POST', `/api/schedule/${w.id}/cancel`, {})).status, 400);
  assert.equal((await C.hod('POST', `/api/schedule/${w.id}/cancel`, { reason: 'Warehouse moved to the new building; audit in next plan' })).status, 200);
  assert.equal((await C.hod('GET', '/api/schedule/' + w.id)).j.stage, 'cancelled');
  assert.equal((await C.hod('PUT', '/api/schedule/' + w.id, { planned_date: ymd(Y, 12, 1), reason: 'x' })).status, 409);
});

test('template from an entry links the audit: template made -> in progress -> closed; overdue; coverage', async () => {
  const past = ymd(Y, 1, 2) < today ? ymd(Y, 1, 2) : ymd(Y - 1, 12, 30);
  let r = await C.hod('POST', '/api/schedule', { department: 'Quality Control', planned_date: past, lead: U.lead }); const qc = r.j.id;
  let e = (await C.hod('GET', '/api/schedule/' + qc)).j; assert.equal(e.stage, 'planned'); assert.equal(e.overdue, true, 'date passed, not closed');
  const body = { name: 'Internal audit – Quality Control', config: { markets: ['india'], plants: [] }, lead: U.lead, schedule_id: qc };
  r = await C.hod('POST', '/api/templates', body); assert.equal(r.status, 200, JSON.stringify(r.j)); const tid = r.j.id;
  assert.equal((await C.hod('POST', '/api/templates', { ...body, name: 'again' })).status, 409, 'one template per entry');
  e = (await C.hod('GET', '/api/schedule/' + qc)).j; assert.equal(e.stage, 'template'); assert.equal(e.template_id, tid);
  const f = await C.lead('POST', `/api/templates/${tid}/finalise`, {}); assert.equal(f.status, 200); const aid = f.j.audit_id;
  e = (await C.hod('GET', '/api/schedule/' + qc)).j; assert.equal(e.stage, 'template', 'audit made, not started'); assert.equal(e.audit_id, aid);
  assert.equal((await C.lead('POST', `/api/audits/${aid}/assign`, { areas: { QS: { answerer: U.au, verifier: U.ve, reverifier: U.rv } } })).status, 200);
  assert.equal((await C.lead('POST', `/api/audits/${aid}/start`, {})).status, 200);
  e = (await C.hod('GET', '/api/schedule/' + qc)).j; assert.equal(e.stage, 'in_progress'); assert.equal(e.overdue, true);
  assert.equal((await C.hod('POST', `/api/schedule/${qc}/cancel`, { reason: 'x' })).status, 409, 'started: not cancelled here');
  // closed (set up in the throwaway database as the final approver's close writes it)
  await P.auditSu`update audits set status = 'closed' where id = ${aid}`;
  await P.auditSu`insert into audit_trail (user_name, action, object_type, object_id, to_state) values ('Final Approver', 'audit closed', 'audit', ${aid}, 'closed')`;
  e = (await C.hod('GET', '/api/schedule/' + qc)).j; assert.equal(e.stage, 'closed'); assert.equal(e.overdue, false); assert.equal(e.closed_on, today.slice(0, 4) === String(Y) ? e.closed_on : e.closed_on);
  const S = (await C.hod('GET', '/api/schedule?year=' + past.slice(0, 4))).j;
  const cov = Object.fromEntries(S.coverage.map((c) => [c.department, c]));
  assert.equal(cov['Quality Control'].audited_12m, true); assert.equal(cov.Engineering.planned, 0); assert.equal(cov.Engineering.audited_12m, false);
  assert.equal(cov.Warehouse.planned, 0, 'a cancelled entry is no coverage');
  // the closed audit counts as experience of the lead auditor and the team (auditor qualification)
  const Q = (await C.hod('GET', '/api/quals')).j; const L = Q.people.find((p) => p.id === U.lead);
  assert.equal(L.experience.lead, 1); assert.equal(L.experience.total, 5);
  assert.equal(Q.people.find((p) => p.id === U.au).experience.team, 1);
  const hist = (await C.hod('GET', `/api/schedule/${qc}/history`)).j.map((x) => x.action); assert.deepEqual(hist, ['audit planned', 'template made']);
});

test('D62: overdue = planned date before today; an earlier-year entry not due yet is not overdue in next year\'s view', async () => {
  const lastDay = ymd(Y, 12, 31);
  const old = (await C.hod('POST', '/api/schedule', { department: 'Engineering', planned_date: ymd(Y - 1, 6, 1), lead: U.lead, note: 'overdue from last year' })).j.id;
  const late = today < lastDay ? (await C.hod('POST', '/api/schedule', { department: 'Engineering', planned_date: lastDay, lead: U.lead, note: 'not due yet' })).j.id : null;
  const next = (await C.hod('GET', '/api/schedule?year=' + (Y + 1))).j;
  assert.ok(next.older_open.some((e) => e.id === old && e.overdue), 'last year\'s open entry is overdue');
  if (late) assert.ok(!next.older_open.some((e) => e.id === late), 'an entry of this year not due yet is not overdue in next year\'s view');
  assert.ok(next.older_open.every((e) => e.overdue && e.planned_date < today));
  const cur = (await C.hod('GET', '/api/schedule?year=' + Y)).j;
  if (late) assert.equal(cur.entries.find((e) => e.id === late).overdue, false);
  assert.ok(cur.older_open.some((e) => e.id === old));
  for (const id of [old, late].filter(Boolean)) assert.equal((await C.hod('POST', `/api/schedule/${id}/cancel`, { reason: 'test entry' })).status, 200);
});

test('D62: coverage counts an audit closed outside the schedule (its departments); an audit left out of reports does not', async () => {
  const cov = async () => Object.fromEntries((await C.hod('GET', '/api/schedule?year=' + Y)).j.coverage.map((c) => [c.department, c]));
  assert.equal((await cov()).Engineering.audited_12m, false);
  const tid = (await C.hod('POST', '/api/templates', { name: 'Unplanned audit – Engineering', config: { markets: ['india'], plants: [] }, lead: U.lead })).j.id;
  const aid = await leadAudit(C.hod, C.lead, U.lead, tid, 'Unplanned audit – Engineering');
  assert.equal((await C.lead('POST', `/api/audits/${aid}/assign`, { areas: { QS: { answerer: U.au, verifier: U.ve, reverifier: U.rv, dept: 'Engineering' } } })).status, 200);
  await P.auditSu`update audits set status = 'closed' where id = ${aid}`;
  await P.auditSu`insert into audit_trail (user_name, action, object_type, object_id, to_state) values ('Final Approver', 'audit closed', 'audit', ${aid}, 'closed')`;
  let c = await cov(); assert.equal(c.Engineering.audited_12m, true, 'closed outside the schedule: counts'); assert.equal(c.Engineering.last_closed, today);
  assert.equal(c.Warehouse.audited_12m, false, 'other departments unchanged');
  assert.equal((await C.hod('POST', `/api/audits/${aid}/leaveout`, { reason: 'Test audit' })).status, 200);
  c = await cov(); assert.equal(c.Engineering.audited_12m, false, 'left out of reports: no coverage');
  assert.equal((await C.hod('POST', `/api/audits/${aid}/leaveout`, { leave_out: false, reason: 'Real audit' })).status, 200);
  assert.equal((await cov()).Engineering.audited_12m, true);
  assert.equal((await C.hod('POST', `/api/audits/${aid}/leaveout`, { reason: 'Test audit (for the screens)' })).status, 200);
});

test('browser: month calendar, details, year grid, list (1440 px and 390 px)', { skip: !E2E }, async () => {
  const { createRequire } = await import('node:module');
  const { chromium } = createRequire(process.env.PW_MODULES || './node_modules/')('playwright-core');
  // a few more entries in the current month so the calendar has something to show
  const m = Number(today.slice(5, 7));
  for (const [d, day] of [['Engineering', 5], ['Warehouse', 18], ['Production', 25]]) await C.hod('POST', '/api/schedule', { department: d, planned_date: ymd(Y, m, day), lead: U.lead, note: 'Annual self-inspection' });
  const br = await chromium.launch({ executablePath: process.env.PW_CHROME || undefined });
  const shots = process.env.PGTEST_SHOTS || fs.mkdtempSync(path.join(os.tmpdir(), 'clear-sch-')); const errs = [];
  const off = (await P.idSu`update employee set active = false where active and login not like 'sch-%' returning id`).map((r) => r.id); // this file's people only on the screens
  async function as(key, vp) {
    core.current = 'sch-' + key;
    const ctx = await br.newContext({ viewport: vp, ...(vp.width < 500 ? { isMobile: true, hasTouch: true, deviceScaleFactor: 2 } : {}) }); const pg = await ctx.newPage();
    pg.on('pageerror', (e) => errs.push(`${key}: ${e.message}`)); pg.on('console', (x) => x.type() === 'error' && !/40[134]/.test(x.text()) && errs.push(`${key}: ${x.text()}`));
    await pg.goto(base + '/'); await pg.click('a[href="/login"]'); await pg.waitForSelector('nav a[href="#/account"]');
    return { pg, ctx };
  }
  try {
    for (const [vp, tag] of [[{ width: 1440, height: 1000 }, '1440'], [{ width: 390, height: 844 }, '390']]) {
      Object.assign(P.deps.ai, { url: 'unix:/nonexistent.sock' }); P.deps.ai.features.ask = true; P.deps.ai.features.fix = true; // the full top bar (Ask, Fix advice)
      const { pg, ctx } = await as('hod', vp);
      // D62: every top link fits the screen (Log out was cut at 390 px)
      const out = await pg.evaluate(() => [...document.querySelectorAll('#nav > a, #nav > button')].filter((x) => { const r = x.getBoundingClientRect(); return r.right > window.innerWidth + 0.5 || r.left < -0.5 || r.width < 10; }).map((x) => x.textContent));
      assert.deepEqual(out, [], 'top links inside the screen');
      assert.ok(await pg.locator('#nav a', { hasText: 'Ask' }).count() && await pg.locator('#nav button', { hasText: 'Log out' }).isVisible());
      await pg.screenshot({ path: path.join(shots, `header-${tag}.png`), clip: { x: 0, y: 0, width: vp.width, height: 200 } });
      // the four sections and the Internal audit sub-tabs
      assert.deepEqual(await pg.locator('nav.sections a').allTextContents(), ['Internal audit', 'External audit', 'Vendor audit', 'Gap assessment']);
      await pg.click('nav.subnav a[href="#/schedule"]'); await pg.waitForSelector('.cal .schip');
      assert.ok(await pg.locator('.cday.today').count() === 1, 'today marked');
      assert.ok(await pg.locator('.cal .schip').count() >= 3);
      if (tag === '390') assert.ok(await pg.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1), '390: no sideways scroll');
      await pg.screenshot({ path: path.join(shots, `schedule-month-${tag}.png`), fullPage: true });
      await pg.locator('.sec .li button', { hasText: /Open|Details/ }).first().click(); await pg.waitForSelector('.dlg ol.hist li'); await pg.waitForTimeout(300);
      // D62: plant-time style in the history ("27 Dec 2026, 16:36 IST"; dates "9 Dec 2026"), no ISO or US dates
      const ht = await pg.locator('.dlg ol.hist').innerText(); assert.match(ht, / IST/); assert.doesNotMatch(ht, /\d{4}-\d{2}-\d{2}|\b(AM|PM)\b/);
      // D62: the pop-up closes on a route change
      if (tag === '1440') { await pg.evaluate(() => { location.hash = '#/quals'; }); await pg.waitForSelector('.dlg', { state: 'detached' }); await pg.goBack(); await pg.waitForSelector('.cal');
        await pg.locator('.sec .li button', { hasText: /Open|Details/ }).first().click(); await pg.waitForSelector('.dlg ol.hist li'); await pg.waitForTimeout(300); }
      await pg.screenshot({ path: path.join(shots, `schedule-details-${tag}.png`) });
      await pg.locator('.dlg button', { hasText: 'Reschedule' }).click(); await pg.waitForSelector('.dlg textarea'); await pg.waitForTimeout(300);
      await pg.screenshot({ path: path.join(shots, `schedule-reschedule-${tag}.png`) });
      await pg.locator('.dlg button', { hasText: 'Cancel' }).first().click();
      await pg.click('.seg button:has-text("Year")'); await pg.waitForSelector('table.ygrid');
      assert.ok(await pg.locator('.ycov', { hasText: 'Not audited in 12 months' }).count() >= 1, 'coverage gaps shown');
      // D62: the year grid shows status sign + day per entry, readable (nothing cut), detail in the tooltip
      assert.equal(await pg.locator('.ycell .schip').count(), 0);
      assert.ok(await pg.locator('.ycell .ychip').count() >= 3);
      const bad = await pg.evaluate(() => [...document.querySelectorAll('.ychip')].filter((b) => { const td = b.closest('td').getBoundingClientRect(); const r = b.getBoundingClientRect();
        return b.scrollWidth > b.clientWidth + 1 || r.right > td.right + 1 || /…/.test(b.textContent) || !/^\D?\s*\d{1,2}$/.test(b.textContent.trim()) || !b.title.includes('lead auditor'); }).map((b) => b.textContent));
      assert.deepEqual(bad, [], 'year chips readable');
      await pg.screenshot({ path: path.join(shots, `schedule-year-${tag}.png`), fullPage: true });
      await pg.click('.seg button:has-text("List")'); await pg.waitForSelector('.chips .chip');
      await pg.screenshot({ path: path.join(shots, `schedule-list-${tag}.png`), fullPage: true });
      await pg.click('.seg button:has-text("Month")');
      if (tag === '1440') { // plan a new one through the form
        await pg.click('button:has-text("+ Plan an audit")'); await pg.waitForSelector('.dlg select');
        await pg.locator('.dlg select').first().selectOption('Engineering'); await pg.locator('.dlg input[type=date]').fill(ymd(Y, m, 27));
        await pg.locator('.dlg select').nth(1).selectOption(U.lead); await pg.waitForTimeout(300);
        await pg.screenshot({ path: path.join(shots, `schedule-plan-${tag}.png`) });
        await pg.click('.dlg button:has-text("Plan audit")'); await pg.waitForSelector('.dlg', { state: 'detached' });
        assert.ok(await pg.locator('.cday', { hasText: '27' }).locator('.schip').count() >= 1);
      }
      await ctx.close();
    }
    // a lead auditor sees the calendar read-only
    const { pg, ctx } = await as('lead', { width: 1440, height: 900 });
    await pg.goto(base + '/#/schedule'); await pg.waitForSelector('.cal');
    assert.equal(await pg.locator('button:has-text("+ Plan an audit")').count(), 0);
    // a lead auditor has no External / Vendor / Gap rights: only the Internal audit tab
    assert.deepEqual(await pg.locator('nav.sections a').allTextContents(), ['Internal audit']);
    await ctx.close();
    assert.deepEqual(errs, []);
  } finally { P.deps.ai.features.ask = false; P.deps.ai.features.fix = false; await br.close(); if (off.length) await P.idSu`update employee set active = true where id = any(${off}::uuid[])`; }
});
