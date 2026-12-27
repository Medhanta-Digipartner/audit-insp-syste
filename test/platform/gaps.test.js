// Gap assessment (owner 27 Dec 2026, D59): one list of the gaps from closed internal audits (not-met points), external
// audit observations and (own tab) vendor audit observations, with the CAPA from QMS (owner, TCD, status, overdue) and
// repeat gaps across internal + external audits. Browser run (PGTEST_E2E=1): the dashboard at 1440 px and 390 px,
// filters, the CSV export.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { startPlatform, core } from './harness.js';
import { leadAudit } from './_tpl.js';
const { auditLines } = await import('../../public/select.js');
const DATA = JSON.parse(fs.readFileSync(new URL('../../data/items.json', import.meta.url)));

const P = await startPlatform('gap-'); const db = P.auditSu;
await P.qmsSu`select platform.set_link('audit_app', array['capa_extension_v1'], true, 'CC-B1', 'audit reads the due-date extensions')`;
test.after(async () => { await P.close(); });
const U = {}; const C = {};
for (const [k, codes, name] of [['hod', 'qa', 'Hema HoD'], ['lead', 'lead', 'Lalit Lead'], ['ap', 'approver', 'Asha Approver'], ['gv', ['audit.gaps.view'], 'Gita Gaps'],
  ['au', ['audit.audit.perform'], 'Anil Auditor'], ['ve', ['audit.audit.verify'], 'Veena Verifier'], ['rv', ['audit.audit.verify'], 'Ravi Reverifier']]) {
  const b = await P.person(k, codes, name); U[k] = b.sub; C[k] = P.as(b);
}
await db`insert into departments (name) values ('Granulation') on conflict do nothing`;

let aid, eid;
test('gaps from a closed internal audit + external observations, CAPA from QMS, repeats, rights', async () => {
  // an internal audit, closed, with two not-met points (set up in the throwaway database) and one CAPA sent to QMS
  const tid = (await C.hod('POST', '/api/templates', { name: 'Gaps', config: { mode: 'points', markets: ['india'], plants: ['oral-solid'] }, lead: U.lead })).j.id;
  aid = await leadAudit(C.hod, C.lead, U.lead, tid, 'Self-inspection Q4');
  assert.equal((await C.lead('POST', `/api/audits/${aid}/assign`, { areas: { VAL: { answerer: U.au, verifier: U.ve, reverifier: U.rv, dept: 'Granulation' } } })).status, 200);
  const lines = auditLines(DATA, (await C.hod('GET', '/api/audits/' + aid)).j.config).filter((l) => l.area === 'VAL').slice(0, 2);
  const ans = { [lines[0].key]: { a: 'Not compliant', grade: 'critical', note: 'Cleaning validation of the granulation blender lacks worst-case product residue limits.', st: 'reverified' },
    [lines[1].key]: { a: 'Partially compliant', note: 'Requalification of the HVAC system is overdue.', st: 'reverified' } };
  await db`update audits set answers = ${db.json(ans)}, status = 'closed', audit_date = '2026-10-15' where id = ${aid}`;
  await db`insert into capa_sends (audit_id, line_key, ref, audit_name, point_title, finding, sent_by) values (${aid}, ${lines[0].key}, ${`CLEAR-${aid}-1`}, 'Self-inspection Q4', 'p', 'Not compliant', 'Asha Approver')`;
  await P.qmsSu`insert into qcapa (capa_number, status, status_text, source_ref, plan_owner_name, capa_due_date) values ('QCAPA-2026-0100', 'in_progress', 'Being implemented', ${`CLEAR-${aid}-1`}, 'Pooja Production', '2026-11-30')`;
  // an external audit with an alike observation in the same department (= repeat of the internal gap)
  eid = (await C.hod('POST', '/api/external', { agency: 'CDSCO', audit_type: 'regulatory', date_from: '2026-12-08', departments: ['Granulation'] })).j.id;
  await C.hod('POST', `/api/external/${eid}/observations`, { text: 'Cleaning validation for the granulation blender does not define worst-case product residue limits.', classification: 'major', department: 'Granulation', area: 'VAL' });
  await C.hod('POST', `/api/external/${eid}/observations`, { text: 'Gowning procedure not followed at the entry of the dispensing booth.', classification: 'minor', department: 'Granulation', area: 'PER' });

  assert.equal((await C.au('GET', '/api/gaps')).status, 403, 'audit team: not part of the role');
  const g = (await C.gv('GET', '/api/gaps')).j;
  // the database is shared by every test file: only this file's audits count here
  const int = g.items.filter((x) => x.source === 'internal' && x.audit_id === aid), ext = g.items.filter((x) => x.source === 'external' && x.audit_id === eid);
  assert.equal(int.length, 2); assert.equal(ext.length, 2);
  const i0 = int.find((x) => x.classification === 'critical');
  assert.equal(i0.dept, 'Granulation'); assert.equal(i0.topic, 'Qualification and validation'); assert.equal(i0.date, '2026-10-15');
  assert.equal(i0.capa.qms_number, 'QCAPA-2026-0100'); assert.equal(i0.capa.owner, 'Pooja Production'); assert.equal(i0.capa.tcd, '2026-11-30'); assert.equal(i0.overdue, true);
  assert.equal(int.find((x) => x !== i0).classification, 'minor', 'partially compliant without grade = minor');
  assert.equal(int.find((x) => x !== i0).capa.state, 'unsent');
  const e0 = ext.find((x) => x.classification === 'major');
  assert.ok(e0.repeat.some((r) => r.audit === 'Self-inspection Q4'), 'the external observation repeats the internal gap');
  assert.ok(!i0.repeat.some((r) => /CDSCO/.test(r.audit)), 'the earlier one does not repeat the later one');
  assert.equal(ext.find((x) => x !== e0).repeat.length, 0, 'other words: no repeat');
  assert.equal(e0.link, `#/external/${eid}`); assert.equal(i0.link, `#/closing/${aid}`);
  // QMS closes the CAPA: the internal gap is closed
  await P.qmsSu`update qcapa set status = 'closed', status_text = 'Closed' where capa_number = 'QCAPA-2026-0100'`;
  const g2 = (await C.ap('GET', '/api/gaps')).j;
  assert.equal(g2.items.find((x) => x.key === i0.key).status, 'closed'); assert.equal(g2.items.find((x) => x.key === i0.key).overdue, false);
});

test('D62: a QMS CAPA not planned yet has no owner ("Being planned in QMS"), never the raiser', async () => {
  await P.qmsSu`update qcapa set plan_owner_name = null, owner_name = 'Medhanta CLEAR (automatic)', status = 'open', status_text = 'Open' where capa_number = 'QCAPA-2026-0100'`;
  const x = (await C.hod('GET', '/api/gaps')).j.items.find((y) => y.source === 'internal' && y.audit_id === aid && y.capa.qms_number);
  assert.equal(x.capa.owner, ''); assert.equal(x.capa.owner_pending, true); assert.equal(x.capa.owner_text, 'Being planned in QMS');
  await P.qmsSu`update qcapa set plan_owner_name = 'Pooja Production', status = 'closed', status_text = 'Closed' where capa_number = 'QCAPA-2026-0100'`;
});

test('D62: the HoD leaves a closed test audit out of the reports (reason, trail, reversible); gaps skip it', async () => {
  const lo = (b, who = C.hod) => who('POST', `/api/audits/${aid}/leaveout`, b);
  assert.ok([403, 404].includes((await lo({ reason: 'test' }, C.lead)).status), 'only the HoD');
  assert.equal((await lo({ reason: 'test' }, C.ap)).status, 403, 'not the final approver');
  assert.equal((await lo({})).status, 400, 'reason required');
  assert.equal((await lo({ reason: 'Test audit made while setting up CLEAR' })).status, 200);
  assert.equal((await lo({ reason: 'again' })).status, 409, 'already left out');
  let g = (await C.gv('GET', '/api/gaps')).j;
  assert.equal(g.items.filter((x) => x.source === 'internal' && x.audit_id === aid).length, 0, 'gap assessment skips it');
  assert.equal(g.items.filter((x) => x.source === 'external' && x.audit_id === eid).length, 2, 'external gaps stay');
  // the record stays; whoever sees the audit sees the note
  const a = (await C.hod('GET', '/api/audits/' + aid)).j; assert.equal(a.status, 'closed'); assert.equal(a.left_out.reason, 'Test audit made while setting up CLEAR'); assert.equal(a.left_out.by, 'Hema HoD');
  assert.equal((await C.ap('GET', `/api/audits/${aid}/closing`)).j.left_out.reason, 'Test audit made while setting up CLEAR');
  assert.equal((await lo({ leave_out: false })).status, 400, 'reason required to include again');
  assert.equal((await lo({ leave_out: false, reason: 'Was a real audit after all' })).status, 200);
  g = (await C.gv('GET', '/api/gaps')).j; assert.equal(g.items.filter((x) => x.source === 'internal' && x.audit_id === aid).length, 2, 'included again');
  assert.equal((await C.hod('GET', '/api/audits/' + aid)).j.left_out, null);
  const tr = await db`select action, detail->>'reason' as reason from audit_trail where object_type = 'audit' and object_id = ${aid} and action like '%reports%' order by id`;
  assert.deepEqual(tr.map((t) => t.action), ['left out of reports', 'included in reports again']);
  // only a closed audit
  const tid2 = (await C.hod('POST', '/api/templates', { name: 'Gaps open', config: { mode: 'points', markets: ['india'], plants: ['oral-solid'] }, lead: U.lead })).j.id;
  const open = await leadAudit(C.hod, C.lead, U.lead, tid2, 'Open one');
  assert.equal((await C.hod('POST', `/api/audits/${open}/leaveout`, { reason: 'x' })).status, 409);
});

test('vendor observations (issued audits only) are their own source', async () => {
  const sid = (await C.hod('POST', '/api/vendor/suppliers', { name: 'Typed Supplier', category: 'Excipient', risk: { criticality: 'medium', history: 'good', regulatory: 'local' } })).j.id;
  const va = (await C.hod('POST', '/api/vendor/audits', { supplier_id: sid, planned_date: '2026-12-01', auditors: [U.au] })).j.id;
  await C.hod('POST', `/api/vendor/audits/${va}/observations`, { text: 'No pest control records.', classification: 'major', topic: 'Premises' });
  assert.equal((await C.hod('GET', '/api/gaps')).j.items.filter((x) => x.source === 'vendor' && x.audit_id === va).length, 0, 'planned: not issued yet');
  await C.hod('POST', `/api/vendor/audits/${va}/issue`, { done_date: '2026-12-02', response_due: '2026-12-10' });
  const v = (await C.hod('GET', '/api/gaps')).j.items.filter((x) => x.source === 'vendor' && x.audit_id === va);
  assert.equal(v.length, 1); assert.equal(v[0].dept, 'Typed Supplier'); assert.equal(v[0].overdue, true, 'no response by the response date');
});

test('browser: gap dashboard, filters, CSV (1440 px and 390 px)', { skip: !process.env.PGTEST_E2E }, async () => {
  const { createRequire } = await import('node:module');
  const { chromium } = createRequire(process.env.PW_MODULES || './node_modules/')('playwright-core');
  const shots = process.env.PGTEST_SHOTS; const errs = [];
  const br = await chromium.launch({ executablePath: process.env.PW_CHROME || undefined });
  try {
    for (const [w, hgt, tag] of [[1440, 900, '1440'], [390, 844, '390']]) {
      core.current = 'gap-gv';
      const ctx = await br.newContext({ viewport: { width: w, height: hgt }, acceptDownloads: true }); const pg = await ctx.newPage();
      pg.on('pageerror', (e) => errs.push(`${tag}: ${e.message}`)); pg.on('console', (m) => m.type() === 'error' && !/40[134]/.test(m.text()) && errs.push(`${tag}: ${m.text()}`));
      await pg.goto(P.base + '/'); await pg.waitForSelector('a[href="/login"]'); await pg.click('a[href="/login"]');
      await pg.waitForSelector('nav a[href="#/account"]');
      await pg.waitForSelector('.gap-dash'); // a person with only the gaps right lands here
      assert.equal(await pg.locator('nav.sections a.on').innerText(), 'Gap assessment');
      assert.ok(!(await pg.locator('nav.sections a', { hasText: 'Internal audit' }).count()), 'no Internal audit tab without an internal audit role');
      await pg.locator('.gap-filters select[name=dept]').selectOption('Granulation');
      assert.equal(await pg.locator('.gap-tiles .tile').first().locator('.tn').innerText(), '4', 'internal + external gaps of this department');
      if (shots) await pg.screenshot({ path: `${shots}/gaps-${tag}.png`, fullPage: true });
      await pg.locator('.gap-filters select[name=source]').selectOption('external');
      await pg.waitForSelector('.gap-tiles .tile .tn:text-is("2")');
      await pg.locator('.gap-filters select[name=source]').selectOption('');
      await pg.locator('.gap-tabs button', { hasText: 'Vendor' }).click();
      await pg.waitForSelector('.gap-table', { hasText: 'Typed Supplier' });
      if (shots) await pg.screenshot({ path: `${shots}/gaps-vendor-${tag}.png`, fullPage: true });
      if (tag === '1440') {
        const [dl] = await Promise.all([pg.waitForEvent('download'), pg.locator('button', { hasText: 'Export CSV' }).click()]);
        const csv = fs.readFileSync(await dl.path(), 'utf8'); assert.match(csv, /^Source,/); assert.match(csv, /Typed Supplier/);
      }
      await ctx.close();
    }
    assert.deepEqual(errs, []);
  } finally { await br.close(); }
});
