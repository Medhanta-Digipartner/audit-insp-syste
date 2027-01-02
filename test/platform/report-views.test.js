// D63 (owner 2 Jan 2027): the report views other products read (ASSURE's APQR / PQR first): report.audit_v1,
// report.audit_finding_v1, report.audit_plan_v1. Tests: the columns (the _v1 contract), the rows from fixtures of the
// three audit kinds and the schedule, nothing unpublished (open / withdrawn / left-out internal audits, a planned vendor
// audit's draft observations, the compliance report's answers, a draft report's target date), and that a linked reader
// reads only while its link is on and never a table.
import test from 'node:test';
import assert from 'node:assert/strict';
import { startPlatform, sqlstate } from './harness.js';
import { AREA_NAMES } from '../../public/select.js';

const P = await startPlatform('rv-'); const db = P.auditSu;
test.after(() => P.close());

const LEAD = '00000000-0000-4000-8000-0000000000a1', M1 = '00000000-0000-4000-8000-0000000000a2';
const cfg = { mode: 'points', markets: ['india'], plants: [], audiences: ['manufacturer'], removed: {}, company_items: [] };
const flow = (planned = false) => ({ lead: LEAD, names: { [LEAD]: 'Lena Lead', [M1]: 'Max Member' }, areas: { QS: { answerer: M1, dept: 'Quality Assurance' }, QC: { answerer: M1, dept: 'Quality Control' } },
  lines: { 'P:X-2': { answerer: M1, dept: 'Stores' } }, ...(planned ? { planned: 'true' } : { started: { id: LEAD, name: 'Lena Lead', at: '2026-11-03T04:00:00Z' } }) });
const answers = { 'P:X-1': { a: 'Not compliant', grade: 'critical', note: 'Release SOP not in force', st: 'reverified' },
  'P:X-2': { a: 'Partially compliant', note: 'Two PQRs unsigned', st: 'reverified' }, 'P:X-3': { a: 'Compliant', st: 'reverified' },
  'P:X-4': { a: 'Not compliant', note: 'No calibration label', st: 'reverified' }, 'P:X-5': { a: 'N/A', st: 'reverified' } };
const trail = (type, id, action, detail = {}) => db`insert into audit_trail (user_name, action, object_type, object_id, detail) values ('Tester', ${action}, ${type}, ${id}, ${db.json(detail)})`;
async function internal(name, status, f = flow(), tid = null) {
  const [a] = await db`insert into audits (template_id, template_name, name, site, audit_date, status, config, answers, data_version, updated_by, flow, withdrawn_reason)
    values (${tid}, 'T', ${name}, 'Site', '2026-11-03', ${status}, ${db.json(cfg)}, ${db.json(answers)}, 'v', 'x', ${db.json(f)}, ${status === 'withdrawn' ? 'made by mistake' : null}) returning id`;
  const id = Number(a.id); if (status === 'closed') await trail('audit', id, 'audit closed', { 'approved by': 'Ada Approver' });
  return id;
}

// fixtures: internal audits (closed + one CAPA sent, open, withdrawn, closed but left out, left out then included again)
const iClosed = await internal('Self-inspection QA and QC Nov 2026', 'closed');
await db`insert into capa_sends (audit_id, line_key, ref, audit_name, point_title, area, finding, grade, observation, clauses, sent_by)
  values (${iClosed}, 'P:X-1', ${`CLEAR-${iClosed}-1`}, 'Self-inspection QA and QC Nov 2026', 'Is a release SOP in force?', 'Quality system', 'Not compliant', 'critical', 'Release SOP not in force', 'Schedule M 1.1', 'Ada Approver')`;
const iOpen = await internal('Open audit', 'open');
const iWithdrawn = await internal('Withdrawn audit', 'withdrawn');
const iLeftOut = await internal('Test audit from setting up', 'closed'); await trail('audit', iLeftOut, 'left out of reports', { reason: 'test audit' });
const iBack = await internal('Left out then included', 'closed'); await trail('audit', iBack, 'left out of reports', { reason: 'x' }); await trail('audit', iBack, 'included in reports again', { reason: 'real audit' });

// external audit: submitted compliance report, closed; 2 observations (one with a CAPA sent) + one draft-report audit
const [e1] = await db`insert into ext_audits (agency, audit_type, title, body_name, date_from, date_to, departments, auditors, outcome, counts, response_due, status, report, created_by, updated_by)
  values ('USFDA', 'regulatory', 'USFDA pre-approval inspection', 'US FDA', '2026-09-14', '2026-09-18', '{Production,"Quality Control"}', 'Inspector One, Inspector Two', 'Form 483',
    '{"major": 1, "minor": 1}', '2026-10-09', 'closed', ${db.json({ status: 'submitted', submitted: { date: '2026-10-05' } })}, 'x', 'x') returning id`;
const E1 = Number(e1.id); await trail('external', E1, 'external audit closed');
const [o1] = await db`insert into ext_observations (audit_id, no, text, classification, department, area, sop_ref, response_due, root_cause, corrective, tcd, owner_name, evidence, status, closed_at, updated_by)
  values (${E1}, 1, 'Cleaning validation of the granulator did not cover the worst-case product.', 'major', 'Production', 'VAL', '21 CFR 211.67', '2026-10-09',
    'SECRET ROOT CAUSE', 'SECRET CORRECTIVE', '2026-12-15', 'SECRET OWNER', 'SECRET EVIDENCE', 'closed', '2026-12-10T10:00:00Z', 'x') returning id`;
await db`insert into ext_observations (audit_id, no, text, classification, department, status, updated_by) values (${E1}, 2, 'Logbook entries written in pencil.', 'minor', 'Quality Control', 'closed', 'x')`;
await db`insert into ext_capa_sends (obs_id, ref, audit_name, point_title, finding, grade, observation, sent_by) values (${o1.id}, ${`CLEAR-${9000000 + E1}-1`}, 'x', 'x', 'x', 'major', 'x', 'x')`;
const [e2] = await db`insert into ext_audits (agency, audit_type, title, date_from, created_by, updated_by) values ('Customer', 'customer', 'Customer audit Acme', '2026-12-01', 'x', 'x') returning id`;
const E2 = Number(e2.id);
await db`insert into ext_observations (audit_id, no, text, classification, area, tcd, updated_by) values (${E2}, 1, 'Pest control map out of date.', 'other', 'WH', '2027-01-31', 'x')`;

// vendor audits: issued (observation accepted with a supplier date) and planned (a draft observation: never published)
const [sup] = await db`insert into suppliers (name, code, md_id, category, risk_class, frequency_months, created_by, updated_by)
  values ('Acme Excipients', 'SUP-014', '00000000-0000-4000-8000-0000000000b1', 'Excipient', 'medium', 24, 'x', 'x') returning id`;
const [v1] = await db`insert into vendor_audits (supplier_id, title, planned_date, done_date, auditors, scope, outcome, response_due, status, created_by, updated_by)
  values (${sup.id}, 'Acme Excipients audit 2026', '2026-08-10', '2026-08-12', ${db.json([{ id: LEAD, name: 'Lena Lead' }, { id: M1, name: 'Max Member' }])}, 'Warehouse and QC', 'acceptable with CAPA', '2026-09-12', 'issued', 'x', 'x') returning id`;
const V1 = Number(v1.id);
await db`insert into vendor_observations (audit_id, no, text, classification, topic, response_due, supplier_tcd, review, updated_by)
  values (${V1}, 1, 'No retained samples of incoming lots.', 'major', 'QC laboratory and testing', '2026-09-12', '2026-11-30', 'accepted', 'x')`;
const [v2] = await db`insert into vendor_audits (supplier_id, title, planned_date, status, created_by, updated_by) values (${sup.id}, 'Acme Excipients follow-up', '2027-03-01', 'planned', 'x', 'x') returning id`;
const V2 = Number(v2.id);
await db`insert into vendor_observations (audit_id, no, text, classification, updated_by) values (${V2}, 1, 'DRAFT OBSERVATION', 'minor', 'x')`;

// schedule: planned (overdue), rescheduled + cancelled, one whose template's audit is closed
const [t1] = await db`insert into templates (name, config, data_version, updated_by) values ('Planned QA audit', ${db.json(cfg)}, 'v', 'x') returning id`;
const iPlanned = await internal('Planned QA audit', 'closed', flow(), Number(t1.id));
const plan = async (dept, date, extra = {}) => {
  const [r] = await db`insert into schedule_entries (department, planned_date, lead_id, lead_name, created_by, template_id, cancelled_at, cancel_reason)
    values (${dept}, ${date}, ${LEAD}, 'Lena Lead', 'x', ${extra.template ?? null}, ${extra.cancel ? db`now()` : null}, ${extra.cancel ?? null}) returning id`;
  await trail('schedule', Number(r.id), 'audit planned', { department: dept, 'planned date': extra.first || date }); return Number(r.id);
};
const sLate = await plan('Stores', '2026-02-10');
const sCancel = await plan('Engineering', '2026-07-20', { first: '2026-06-15', cancel: 'Plant shutdown in July' });
await trail('schedule', sCancel, 'audit rescheduled', { 'planned date': { from: '2026-06-15', to: '2026-07-20' }, reason: 'Auditor on leave' });
const sDone = await plan('Quality Assurance', '2026-11-01', { template: Number(t1.id) });

const cols = async (v) => (await db`select column_name from information_schema.columns where table_schema = 'report' and table_name = ${v} order by ordinal_position`).map((r) => r.column_name);

test('D63 the three views exist with their _v1 columns (security barrier, read_at + data_as_of)', async () => {
  assert.deepEqual(await cols('audit_v1'), ['audit_ref', 'audit_id', 'kind', 'audit_type', 'title', 'agency', 'body_name', 'supplier_code', 'supplier_name', 'supplier_md_id',
    'auditors', 'departments', 'areas', 'scope', 'date_from', 'date_to', 'status', 'outcome', 'finding_count', 'critical_count', 'major_count', 'minor_count', 'other_count',
    'open_count', 'reported_counts', 'report_status', 'report_submitted_on', 'response_due', 'closed_at', 'read_at', 'data_as_of']);
  assert.deepEqual(await cols('audit_finding_v1'), ['audit_ref', 'audit_id', 'kind', 'finding_no', 'grade', 'finding_type', 'regulation_ref', 'area_code', 'area_name', 'process',
    'supplier_code', 'supplier_name', 'supplier_md_id', 'text', 'status', 'capa_request_ref', 'response_due', 'target_date', 'closed_at', 'read_at', 'data_as_of']);
  assert.deepEqual(await cols('audit_plan_v1'), ['plan_id', 'plan_year', 'department', 'planned_date', 'planned_month', 'first_planned_date', 'lead_auditor', 'stage', 'overdue',
    'audit_ref', 'audit_closed_at', 'cancelled_at', 'cancel_reason', 'reschedule_reason', 'read_at', 'data_as_of']);
  const opts = await db`select c.relname, c.reloptions from pg_class c join pg_namespace n on n.oid = c.relnamespace where n.nspname = 'report' and c.relname in ('audit_v1', 'audit_finding_v1', 'audit_plan_v1') order by 1`;
  for (const o of opts) assert.ok((o.reloptions || []).includes('security_barrier=true'), o.relname);
  // the area list inside the database is the checklist's own
  assert.deepEqual(Object.fromEntries((await db`select code, name from gmp_area_names`).map((r) => [r.code, r.name])), AREA_NAMES);
});

test('D63 audit_v1: closed internal audits, every external audit, vendor audits; counts from the published findings', async () => {
  const rows = await db`select * from report.audit_v1 where audit_id = any(${[iClosed, iOpen, iWithdrawn, iLeftOut, iBack, 9000000 + E1, 9000000 + E2, 8000000 + V1, 8000000 + V2]}::bigint[]) order by audit_id`;
  assert.deepEqual(rows.map((r) => r.audit_ref), [`CLEAR-${iClosed}`, `CLEAR-${iBack}`, `CLEAR-${8000000 + V1}`, `CLEAR-${8000000 + V2}`, `CLEAR-${9000000 + E1}`, `CLEAR-${9000000 + E2}`],
    'no open, withdrawn or left-out internal audit');
  const i = rows.find((r) => r.audit_id == iClosed);
  assert.equal(i.kind, 'internal'); assert.equal(i.audit_type, 'self-inspection'); assert.equal(i.auditors, 'Lena Lead'); assert.equal(i.status, 'closed');
  assert.deepEqual(i.departments, ['Quality Assurance', 'Quality Control', 'Stores']); assert.deepEqual(i.areas, ['QC', 'QS']);
  assert.equal(i.date_from.toISOString().slice(0, 10), '2026-11-03'); assert.ok(i.closed_at);
  // X-1 critical, X-2 partially = minor, X-4 not compliant without grade = major
  assert.deepEqual([i.finding_count, i.critical_count, i.major_count, i.minor_count, i.other_count, i.open_count].map(Number), [3, 1, 1, 1, 0, 0]);
  const e = rows.find((r) => r.audit_id == 9000000 + E1);
  assert.equal(e.kind, 'external'); assert.equal(e.audit_type, 'regulatory'); assert.equal(e.agency, 'USFDA'); assert.equal(e.body_name, 'US FDA'); assert.equal(e.outcome, 'Form 483');
  assert.equal(e.auditors, null, 'outside inspectors are not published'); assert.deepEqual(e.departments, ['Production', 'Quality Control']);
  assert.deepEqual(e.reported_counts, { major: 1, minor: 1 }); assert.equal(e.report_status, 'submitted'); assert.equal(e.report_submitted_on.toISOString().slice(0, 10), '2026-10-05');
  assert.deepEqual([e.finding_count, e.major_count, e.minor_count, e.open_count].map(Number), [2, 1, 1, 0]); assert.ok(e.closed_at); assert.ok(e.read_at && e.data_as_of);
  const e2r = rows.find((r) => r.audit_id == 9000000 + E2); assert.equal(e2r.status, 'open'); assert.equal(e2r.closed_at, null); assert.equal(Number(e2r.open_count), 1);
  const v = rows.find((r) => r.audit_id == 8000000 + V1);
  assert.equal(v.kind, 'vendor'); assert.equal(v.audit_type, 'supplier'); assert.equal(v.supplier_code, 'SUP-014'); assert.equal(v.supplier_md_id, '00000000-0000-4000-8000-0000000000b1');
  assert.equal(v.auditors, 'Lena Lead, Max Member'); assert.equal(v.scope, 'Warehouse and QC'); assert.equal(v.outcome, 'acceptable with CAPA'); assert.equal(Number(v.major_count), 1);
  const vp = rows.find((r) => r.audit_id == 8000000 + V2); assert.equal(vp.status, 'planned'); assert.equal(Number(vp.finding_count), 0, 'draft observations not counted');
});

test('D63 audit_finding_v1: the findings with grade, reference, area, CAPA request; no compliance report answers or drafts', async () => {
  const rows = await db`select * from report.audit_finding_v1 where audit_id = any(${[iClosed, iOpen, iWithdrawn, iLeftOut, 9000000 + E1, 9000000 + E2, 8000000 + V1, 8000000 + V2]}::bigint[]) order by audit_id, finding_no`;
  const i = rows.filter((r) => r.audit_id == iClosed);
  assert.deepEqual(i.map((r) => [r.finding_no, r.grade, r.finding_type]), [['P:X-1', 'critical', 'Not compliant'], ['P:X-2', 'minor', 'Partially compliant'], ['P:X-4', 'major', 'Not compliant']]);
  const x1 = i[0];
  assert.equal(x1.capa_request_ref, `CLEAR-${iClosed}-1`); assert.equal(x1.regulation_ref, 'Schedule M 1.1'); assert.equal(x1.area_code, 'QS'); assert.equal(x1.area_name, 'Quality system');
  assert.equal(x1.process, 'Quality Assurance'); assert.equal(x1.text, 'Release SOP not in force'); assert.equal(x1.status, null);
  assert.equal(i[1].process, 'Stores', 'the point\'s own department'); assert.equal(i[1].capa_request_ref, null);
  assert.ok(x1.capa_request_ref.startsWith(x1.audit_ref + '-'), 'a CAPA request ref starts with its audit_ref');
  assert.equal(rows.filter((r) => [iOpen, iWithdrawn, iLeftOut].includes(Number(r.audit_id))).length, 0, 'unpublished internal audits have no findings here');
  const e = rows.filter((r) => r.audit_id == 9000000 + E1);
  assert.deepEqual(e.map((r) => [r.finding_no, r.grade, r.status, r.process]), [['1', 'major', 'closed', 'Production'], ['2', 'minor', 'closed', 'Quality Control']]);
  assert.equal(e[0].regulation_ref, '21 CFR 211.67'); assert.equal(e[0].area_code, 'VAL'); assert.equal(e[0].area_name, 'Qualification and validation');
  assert.equal(e[0].capa_request_ref, `CLEAR-${9000000 + E1}-1`); assert.equal(e[0].target_date.toISOString().slice(0, 10), '2026-12-15', 'report submitted: its TCD');
  assert.equal(e[0].response_due.toISOString().slice(0, 10), '2026-10-09'); assert.ok(e[0].closed_at);
  const d = rows.find((r) => r.audit_id == 9000000 + E2); assert.equal(d.grade, 'other'); assert.equal(d.area_name, 'Warehouse'); assert.equal(d.target_date, null, 'draft report: no TCD');
  const v = rows.filter((r) => r.audit_id == 8000000 + V1);
  assert.equal(v.length, 1); assert.equal(v[0].supplier_code, 'SUP-014'); assert.equal(v[0].process, 'QC laboratory and testing'); assert.equal(v[0].target_date.toISOString().slice(0, 10), '2026-11-30');
  assert.equal(rows.filter((r) => r.audit_id == 8000000 + V2).length, 0, 'a planned vendor audit\'s observations are drafts');
  const all = JSON.stringify(await db`select * from report.audit_finding_v1`) + JSON.stringify(await db`select * from report.audit_v1`);
  for (const s of ['SECRET', 'DRAFT OBSERVATION', 'Inspector One']) assert.ok(!all.includes(s), s + ' must not be published');
});

test('D63 audit_plan_v1: the schedule with stage, overdue, linked audit, reasons', async () => {
  const rows = await db`select * from report.audit_plan_v1 where plan_id = any(${[sLate, sCancel, sDone]}::bigint[]) order by plan_id`;
  const [late, cancel, done] = rows;
  assert.equal(late.stage, 'planned'); assert.equal(late.overdue, true); assert.equal(late.plan_year, 2026); assert.equal(late.planned_month, '2026-02'); assert.equal(late.lead_auditor, 'Lena Lead');
  assert.equal(late.audit_ref, null);
  assert.equal(cancel.stage, 'cancelled'); assert.equal(cancel.overdue, false); assert.equal(cancel.cancel_reason, 'Plant shutdown in July'); assert.equal(cancel.reschedule_reason, 'Auditor on leave');
  assert.equal(cancel.first_planned_date.toISOString().slice(0, 10), '2026-06-15'); assert.equal(cancel.planned_date.toISOString().slice(0, 10), '2026-07-20');
  assert.equal(done.stage, 'closed'); assert.equal(done.overdue, false); assert.equal(done.audit_ref, `CLEAR-${iPlanned}`); assert.ok(done.audit_closed_at); assert.ok(done.read_at && done.data_as_of);
});

test('PL-08 D63 a linked reader reads the views only while its link is on, and never a table', async () => {
  const asQms = (q) => db.begin(async (tx) => { await tx`set local role qms_app`; return q(tx); });
  for (const v of ['audit_v1', 'audit_finding_v1', 'audit_plan_v1']) assert.equal(await sqlstate(asQms((tx) => tx`select * from ${tx('report.' + v)} limit 1`)), '42501', v + ' before the link');
  await db`select platform.set_link('qms_app', array['capa_request_v1', 'audit_v1', 'audit_finding_v1', 'audit_plan_v1'], true, 'CC-T63', 'ASSURE reads CLEAR audits for the APQR')`;
  try {
    for (const v of ['audit_v1', 'audit_finding_v1', 'audit_plan_v1']) assert.equal(await sqlstate(asQms((tx) => tx`select * from ${tx('report.' + v)}`)), 'ok', v + ' with the link');
    assert.ok((await asQms((tx) => tx`select audit_ref from report.audit_v1 where audit_id = ${9000000 + E1}`)).length === 1);
    for (const t of ['ext_audits', 'ext_observations', 'audits', 'vendor_observations', 'schedule_entries', 'gmp_area_names', 'audit_findings_all'])
      assert.equal(await sqlstate(asQms((tx) => tx`select 1 from ${tx('public.' + t)} limit 1`)), '42501', t);
  } finally {
    await db`select platform.set_link('qms_app', array['capa_request_v1', 'audit_v1', 'audit_finding_v1', 'audit_plan_v1'], false, 'CC-T63', 'test over')`;
  }
  assert.equal(await sqlstate(asQms((tx) => tx`select * from report.audit_v1 limit 1`)), '42501', 'link cut');
});
