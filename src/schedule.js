// Internal audit schedule (owner 27 Dec 2026, D58): the annual plan of internal audits (self-inspection, EU GMP Ch. 9,
// Schedule M): which department, when, and its lead auditor. The HoD (audit.template.setup) plans and changes it; a date
// or lead auditor change and a cancel need a reason (audit_trail, object_type 'schedule'); everyone in CLEAR sees it.
// From an entry the HoD makes the template (the existing template editor, pre-filled); the template links the entry to
// the real audit, so its status follows: planned -> template made -> in progress -> closed; overdue = date passed and not
// closed (planned date before today, plant date; D62). The lead auditor must be qualified (src/quals.js): never qualified = refused (setting), otherwise a warning.
import { isUuid, ConnectionOff } from './core-links.js';
import { roleOf } from '../public/select.js';
import { istToday } from './quals.js';
import { leftOutAudits } from './external.js';

const dstr = (v) => (v instanceof Date ? v.toISOString().slice(0, 10) : v ? String(v).slice(0, 10) : null);

export function scheduleApi({ sql, holders, quals, depts, HttpErr, str }) {
  const log = (db, u, id, action, detail) => db`insert into audit_trail (user_id, user_name, user_login, action, object_type, object_id, detail)
    values (${u.dbId}, ${u.name}, ${u.login}, ${action}, 'schedule', ${id}, ${sql.json(detail)})`;
  const date = (v) => { const s = str(v, 10); if (!/^\d{4}-\d{2}-\d{2}$/.test(s) || isNaN(Date.parse(s))) throw new HttpErr(400, 'Planned date required: choose a date.'); return s; };

  // the lead auditor: an active core employee with the Lead auditor right, qualified (never qualified = refused when the
  // setting says so); returns { id, name, warning }
  async function leadCheck(id) {
    if (!isUuid(id)) throw new HttpErr(400, 'Lead auditor required: choose the lead auditor.');
    const p = (await holders({ ids: [id], activeOnly: false }))[0];
    if (!p || !p.active) throw new HttpErr(400, `${p ? p.name + "'s login is inactive" : 'Unknown person'}: choose another lead auditor.`);
    if (roleOf(p.codes) !== 'lead') throw new HttpErr(400, `${p.name} has no Lead auditor right: choose a lead auditor.`);
    const q = (await quals.check([id])).get(id);
    if (q?.block) throw new HttpErr(400, `${p.name} has never qualified as lead auditor (${q.reasons.join('; ')}). Choose a qualified lead auditor, or record the qualification first (Auditor qualification).`);
    return { id: p.id, name: p.name, warning: q && q.status !== 'qualified' ? `${p.name}: ${q.status_text}${q.reasons.length ? ' – ' + q.reasons.join('; ') : ''}` : null };
  }
  async function deptCheck(v) {
    const d = str(v, 80); if (!d) throw new HttpErr(400, 'Department required: choose the department to audit.');
    const list = await depts(); if (!list.includes(d)) throw new HttpErr(400, `Department "${d}" is not in the list (Team page).`);
    return d;
  }
  // entries with their template / audit and status
  async function entries(where) {
    const rows = await sql`select e.*, t.name as template_name, t.status as template_status, a.id as audit_id, a.status as audit_status, a.flow->>'planned' as audit_planned,
        (select max(at) from audit_trail x where x.object_type = 'audit' and x.object_id = a.id and x.action = 'audit closed') as closed_at
      from schedule_entries e left join templates t on t.id = e.template_id
      left join lateral (select id, status, flow from audits where e.template_id is not null and template_id = e.template_id and status <> 'withdrawn' and flow is not null order by id desc limit 1) a on true
      where ${where} order by e.planned_date, e.department, e.id`;
    const today = istToday();
    return rows.map((r) => {
      const planned = dstr(r.planned_date);
      const stage = r.cancelled_at ? 'cancelled' : r.audit_status === 'closed' ? 'closed' : r.audit_id && r.audit_planned !== 'true' ? 'in_progress' : r.template_id ? 'template' : 'planned';
      return { id: Number(r.id), department: r.department, planned_date: planned, lead_id: r.lead_id, lead_name: r.lead_name, note: r.note, stage,
        overdue: !['closed', 'cancelled'].includes(stage) && planned < today, template_id: r.template_id == null ? null : Number(r.template_id), template_name: r.template_name || null,
        audit_id: r.audit_id == null ? null : Number(r.audit_id), closed_on: r.audit_status === 'closed' && r.closed_at ? new Date(r.closed_at.getTime() + 5.5 * 3600e3).toISOString().slice(0, 10) : null,
        cancel_reason: r.cancel_reason || null, created_by: r.created_by };
    });
  }

  // The last closing date (plant date) per department of the CLOSED internal audits (D62): an audit counts for a department
  // when its schedule entry is that department, or when the audit's own departments include it (the auditee department
  // the lead auditor gave an area or a point: flow.areas / flow.lines). So an audit closed outside the schedule counts
  // too. Audits the HoD left out of the reports (test audits) do not count.
  async function lastClosedByDept() {
    const rows = await sql`select a.id, a.flow, (select max(at) from audit_trail x where x.object_type = 'audit' and x.object_id = a.id and x.action = 'audit closed') as closed_at,
        (select array_agg(e.department) from schedule_entries e where e.template_id = a.template_id and e.cancelled_at is null) as sched
      from audits a where a.status = 'closed' and a.flow is not null`;
    const skip = await leftOutAudits(sql);
    const out = new Map();
    for (const r of rows) {
      if (!r.closed_at || skip.has(Number(r.id))) continue;
      const day = new Date(r.closed_at.getTime() + 5.5 * 3600e3).toISOString().slice(0, 10);
      const f = r.flow || {}; const ds = new Set(r.sched || []);
      for (const g of [...Object.values(f.areas || {}), ...Object.values(f.lines || {})]) if (g && typeof g.dept === 'string' && g.dept) ds.add(g.dept);
      for (const d of ds) if (!out.has(d) || out.get(d) < day) out.set(d, day);
    }
    return out;
  }

  async function route(p, m, u, body, url) {
    const qaOnly = () => { if (u.role !== 'qa') throw new HttpErr(403, 'Only the HoD (QA head) plans and changes the audit schedule.'); };
    if (p === '/api/schedule' && m === 'GET') {
      const today = istToday();
      const year = Number(url.searchParams.get('year')) || Number(today.slice(0, 4));
      if (year < 2000 || year > 2100) throw new HttpErr(400, 'Year out of range.');
      // entries of earlier years still open AND overdue (planned date before today, plant date): shown in an extra box
      // and counted as overdue. An earlier-year entry not due yet (viewing next year in late December) is not overdue (D62).
      const list = await entries(sql`(extract(year from e.planned_date) = ${year} or (e.cancelled_at is null and e.planned_date < ${`${year}-01-01`} and e.planned_date < ${today}))`);
      const inYear = list.filter((e) => e.planned_date.startsWith(String(year)));
      const late = list.filter((e) => !e.planned_date.startsWith(String(year)) && e.overdue);
      // coverage (EU GMP Ch. 9 / Schedule M: every department at least once a year): planned this year, and the last
      // closed internal audit of the department in the last 12 months
      const yearAgo = new Date(Date.parse(today + 'T00:00:00Z') - 365 * 86400e3).toISOString().slice(0, 10);
      const lastBy = await lastClosedByDept();
      const deps = await depts();
      const coverage = deps.map((d) => {
        const mine = inYear.filter((e) => e.department === d && e.stage !== 'cancelled');
        const last = lastBy.get(d) || null;
        return { department: d, planned: mine.length, closed: mine.filter((e) => e.stage === 'closed').length, last_closed: last, audited_12m: !!last && last >= yearAgo };
      });
      let leads = [];
      if (u.role === 'qa') {
        try {
          const ls = (await holders()).filter((x) => roleOf(x.codes) === 'lead');
          const q = await quals.check(ls.map((x) => x.id));
          leads = ls.map((x) => ({ id: x.id, name: x.name, qual: q.get(x.id) || null }));
        } catch (e) { if (!(e instanceof ConnectionOff)) throw e; }
      }
      // a warning chip per entry: the lead auditor's qualification now (open entries only)
      let qmap = new Map();
      try { const open = [...new Set(list.filter((e) => !['closed', 'cancelled'].includes(e.stage)).map((e) => e.lead_id))]; if (open.length) qmap = await quals.check(open); }
      catch (e) { if (!(e instanceof ConnectionOff)) throw e; }
      const withQ = (e) => ({ ...e, lead_qual: ['closed', 'cancelled'].includes(e.stage) ? null : qmap.get(e.lead_id) || null });
      return { year, today, entries: inYear.map(withQ), older_open: late.map(withQ), departments: deps, coverage, leads, can_manage: u.role === 'qa' };
    }
    if (p === '/api/schedule' && m === 'POST') {
      qaOnly(); const b = await body();
      const department = await deptCheck(b.department); const planned = date(b.planned_date); const lead = await leadCheck(b.lead); const note = str(b.note, 500);
      const id = await sql.begin(async (tx) => {
        const [r] = await tx`insert into schedule_entries (department, planned_date, lead_id, lead_name, note, created_by) values (${department}, ${planned}, ${lead.id}, ${lead.name}, ${note}, ${u.login}) returning id`;
        await log(tx, u, Number(r.id), 'audit planned', { department, 'planned date': planned, 'lead auditor': lead.name, ...(note ? { note } : {}), ...(lead.warning ? { warning: lead.warning } : {}) });
        return Number(r.id);
      });
      return { ok: true, id, warning: lead.warning };
    }
    const mm = p.match(/^\/api\/schedule\/(\d+)(\/cancel|\/history)?$/);
    if (!mm) throw new HttpErr(404, 'Not found');
    const id = +mm[1]; const sub = mm[2] || '';
    const [e] = await entries(sql`e.id = ${id}`);
    if (!e) throw new HttpErr(404, 'Schedule entry not found');
    if (sub === '' && m === 'GET') return e;
    if (sub === '/history' && m === 'GET') {
      return (await sql`select at, user_name, action, detail from audit_trail where object_type = 'schedule' and object_id = ${id} order by id`).map((r) => ({ ...r, at: r.at.toISOString() }));
    }
    qaOnly();
    if (sub === '' && m === 'PUT') { // reschedule: date and / or lead auditor (and the note), reason required
      const b = await body();
      if (e.stage === 'cancelled') throw new HttpErr(409, 'This planned audit is cancelled.');
      if (e.stage === 'closed') throw new HttpErr(409, 'This audit is closed: its schedule entry stays as it was.');
      const reason = str(b.reason, 500); if (!reason) throw new HttpErr(400, 'A reason is required to change the schedule.');
      const planned = b.planned_date === undefined ? e.planned_date : date(b.planned_date);
      const lead = b.lead === undefined || b.lead === e.lead_id ? { id: e.lead_id, name: e.lead_name, warning: null } : await leadCheck(b.lead);
      const note = b.note === undefined ? e.note : str(b.note, 500);
      const changes = {};
      if (planned !== e.planned_date) changes['planned date'] = { from: e.planned_date, to: planned };
      if (lead.id !== e.lead_id) changes['lead auditor'] = { from: e.lead_name, to: lead.name };
      if (note !== e.note) changes.note = { from: e.note, to: note };
      if (!Object.keys(changes).length) throw new HttpErr(400, 'Nothing changed.');
      await sql.begin(async (tx) => {
        await tx`update schedule_entries set planned_date = ${planned}, lead_id = ${lead.id}, lead_name = ${lead.name}, note = ${note}, updated_at = now() where id = ${id}`;
        await log(tx, u, id, 'audit rescheduled', { department: e.department, ...changes, reason, ...(lead.warning ? { warning: lead.warning } : {}) });
      });
      return { ok: true, warning: lead.warning };
    }
    if (sub === '/cancel' && m === 'POST') {
      const b = await body(); const reason = str(b.reason, 500); if (!reason) throw new HttpErr(400, 'A reason is required to cancel a planned audit.');
      if (e.stage === 'cancelled') throw new HttpErr(409, 'Already cancelled.');
      if (e.stage === 'closed' || e.stage === 'in_progress') throw new HttpErr(409, 'The audit has started: it cannot be cancelled here (withdraw the audit instead).');
      await sql.begin(async (tx) => {
        await tx`update schedule_entries set cancelled_at = now(), cancel_reason = ${reason}, updated_at = now() where id = ${id}`;
        await log(tx, u, id, 'planned audit cancelled', { department: e.department, 'planned date': e.planned_date, reason });
      });
      return { ok: true };
    }
    throw new HttpErr(404, 'Not found');
  }

  /** Hook of the template editor (POST /api/templates with schedule_id): links the new template to its entry, same transaction. */
  async function linkTemplate(tx, scheduleId, templateId, lead, u) {
    const sid = Number(scheduleId); if (!Number.isInteger(sid) || sid < 1) throw new HttpErr(400, 'Unknown schedule entry.');
    const [e] = await tx`select id, department, template_id, cancelled_at, lead_id, lead_name from schedule_entries where id = ${sid} for update`;
    if (!e) throw new HttpErr(404, 'Schedule entry not found');
    if (e.cancelled_at) throw new HttpErr(409, 'This planned audit is cancelled.');
    if (e.template_id) throw new HttpErr(409, 'A template is already made for this planned audit.');
    await tx`update schedule_entries set template_id = ${templateId}, updated_at = now() ${lead && lead.id !== e.lead_id ? tx`, lead_id = ${lead.id}, lead_name = ${lead.name}` : tx``} where id = ${sid}`;
    await log(tx, u, sid, 'template made', { department: e.department, template: templateId, ...(lead && lead.id !== e.lead_id ? { 'lead auditor': { from: e.lead_name, to: lead.name }, reason: 'lead auditor chosen in the template' } : {}) });
  }
  return { route, linkTemplate };
}
