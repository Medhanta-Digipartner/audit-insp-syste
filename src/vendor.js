// Vendor audit (owner 27 Dec 2026, D61): we audit our suppliers. The supplier list (picked from master data when linked,
// else typed) with a simple risk-based questionnaire (material criticality, quality history, regulatory status) that
// sets the risk class and the audit frequency (high 1 year, medium 2 years, low 3 years); last audit and next due from
// the audits; the qualification status from QMS's supplier approvals when linked (read only), else kept here.
// A vendor audit: plan (date, auditors from Medhanta people), a short checklist, observations with classification and
// the supplier's response due date; issue them to the supplier; our QA enters the supplier's compliance report for him
// (response, CAPA, supplier's target date, evidence; no supplier login); we accept it or ask again; CAPA deadlines are
// tracked with overdue flags; each observation is closed when its CAPA is done; then the audit is closed.
import { CLASSES, CLASS_LABEL, sectionRights, today, dayStr, isoStr } from './external.js';

export const CATEGORIES = ['API (active ingredient)', 'Excipient', 'Primary packaging', 'Printed packaging', 'Secondary packaging', 'Contract lab / service', 'Contract manufacturer', 'Other'];
// risk questionnaire: answer -> points; total >= 7 high, 5-6 medium, <= 4 low; a high-criticality material is never low
export const RISK_Q = {
  criticality: { label: 'Material criticality', options: { high: 'High: API, sterile or product-contact material', medium: 'Medium: excipient or printed packaging', low: 'Low: secondary packaging or general service' }, pts: { high: 3, medium: 2, low: 1 } },
  history: { label: 'Quality history (rejections, complaints, OOS)', options: { good: 'Good: no issues in the last 2 years', some: 'Some issues: minor rejections or late documents', poor: 'Poor: repeated rejections or a recall' }, pts: { good: 1, some: 2, poor: 3 } },
  regulatory: { label: 'Regulatory status of the supplier', options: { strict: 'Inspected by a strict authority (USFDA, EU, WHO PQ)', local: 'Local GMP licence only', none: 'No GMP inspection known' }, pts: { strict: 1, local: 2, none: 3 } },
};
export const FREQUENCY = { high: 12, medium: 24, low: 36 };
export function riskOf(r) {
  const ans = {}; let pts = 0;
  for (const [k, q] of Object.entries(RISK_Q)) { if (!(r?.[k] in q.pts)) return null; ans[k] = r[k]; pts += q.pts[r[k]]; }
  let cls = pts >= 7 ? 'high' : pts >= 5 ? 'medium' : 'low';
  if (ans.criticality === 'high' && cls === 'low') cls = 'medium';
  return { answers: ans, points: pts, risk_class: cls, frequency_months: FREQUENCY[cls] };
}
export const CHECKLIST = ['Quality management system and quality manual', 'Personnel, training and hygiene', 'Premises, equipment and maintenance', 'Documentation and records (data integrity)',
  'Production and process controls', 'QC laboratory and testing', 'Change control, deviations and CAPA', 'Complaints, returns and recalls', 'Storage, labelling and dispatch', 'Their own supplier control'];
const QUAL = ['approved', 'conditional', 'disqualified', 'pending'];
export const addMonths = (d, n) => { const x = new Date(d + 'T00:00:00Z'); x.setUTCMonth(x.getUTCMonth() + n); return x.toISOString().slice(0, 10); };

export function vendorApi(ctx) {
  const { sql, links, HttpErr, ConnectionOff, readBody, str } = ctx;
  const date = (v, label) => { if (v == null || v === '') return null; const s = String(v); if (!/^\d{4}-\d{2}-\d{2}$/.test(s) || Number.isNaN(Date.parse(s))) throw new HttpErr(400, `${label}: not a date.`); return s; };
  const trail = (db, u, type, id, action, detail = {}) => db`insert into audit_trail (user_id, user_name, user_login, action, object_type, object_id, detail)
    values (${u.dbId ?? null}, ${u.name || u.login}, ${u.login || ''}, ${action}, ${type}, ${id}, ${sql.json(detail)})`;
  const need = (ok, msg) => { if (!ok) throw new HttpErr(403, msg); };
  const mdLinked = () => !!links?.linked('room'); // the master data pool (supplier_v1 is read on it)

  // master data suppliers (report.supplier_v1); a link not switched on = ConnectionOff (typed names then)
  const mdSuppliers = (q = '', ids = null) => links.raw('master data', (s) => {
    const like = '%' + String(q).slice(0, 60).replace(/[\\%_]/g, (x) => '\\' + x) + '%';
    return s`select id::text, code, name, active, address from report.supplier_v1 where ${ids ? s`id = any(${ids}::uuid[])` : s`(code ilike ${like} or name ilike ${like}) and active`} order by name limit 30`;
  });
  // QMS supplier approvals (report.supplier_approval_v1) per master data supplier id: one status for the supplier
  // (disqualified > not approved > conditional > approved over its materials), earliest re-evaluation date, records
  async function qmsQual(mdIds) {
    const out = new Map(); if (!links?.linked('qms') || !mdIds.length) return { map: out, off: '' };
    try {
      const rows = await links.raw('QMS', (s) => s`select supplier_id::text, status, approved_until::text, record_number from report.supplier_approval_v1 where supplier_id = any(${mdIds}::uuid[])`);
      const RANK = { disqualified: 4, not_approved: 3, conditional: 2, approved: 1 };
      for (const r of rows) {
        const o = out.get(r.supplier_id) || { status: 'approved', until: null, records: [] };
        if ((RANK[r.status] || 0) > (RANK[o.status] || 0)) o.status = r.status;
        if (r.approved_until && (!o.until || r.approved_until < o.until)) o.until = r.approved_until;
        if (r.record_number && !o.records.includes(r.record_number)) o.records.push(r.record_number);
        out.set(r.supplier_id, o);
      }
      return { map: out, off: '' };
    } catch (e) { if (e instanceof ConnectionOff) return { map: out, off: 'Supplier approvals: ' + e.message }; throw e; }
  }

  async function suppliersOut() {
    const rows = await sql`select * from suppliers order by active desc, name`;
    const audits = await sql`select id, supplier_id, title, planned_date, done_date, status, outcome from vendor_audits order by planned_date`;
    const obs = await sql`select o.audit_id, o.status, o.response, o.review, o.response_due, o.supplier_tcd from vendor_observations o`;
    const q = await qmsQual(rows.filter((r) => r.md_id).map((r) => r.md_id));
    const now = today();
    const byAudit = new Map(); for (const o of obs) { const l = byAudit.get(Number(o.audit_id)) || []; l.push(o); byAudit.set(Number(o.audit_id), l); }
    const list = rows.map((r) => {
      const mine = audits.filter((a) => Number(a.supplier_id) === Number(r.id));
      const done = mine.filter((a) => a.done_date).map((a) => dayStr(a.done_date)).sort();
      const last = done.at(-1) || null;
      const planned = mine.filter((a) => a.status === 'planned' && !a.done_date).map((a) => dayStr(a.planned_date)).sort()[0] || null;
      const next = last ? addMonths(last, r.frequency_months) : null;
      const o = mine.flatMap((a) => byAudit.get(Number(a.id)) || []);
      const openObs = o.filter((x) => x.status === 'open'); const overdue = openObs.filter((x) => overdueObs(x, now)).length;
      const qq = r.md_id ? q.map.get(r.md_id) : null;
      return { id: Number(r.id), name: r.name, code: r.code, md_id: r.md_id, address: r.address, category: r.category, materials: r.materials, risk: r.risk, risk_class: r.risk_class,
        frequency_months: r.frequency_months, qual_status: r.qual_status, qual: qq ? { status: qq.status, until: qq.until, records: qq.records, from: 'QMS' } : { status: r.qual_status, from: 'CLEAR' },
        active: r.active, last_audit: last, planned, next_due: next, due: !next ? 'never audited' : next < now ? 'overdue' : next <= addMonths(now, 2) ? 'due soon' : 'ok',
        audits: mine.length, open_obs: openObs.length, overdue_obs: overdue, updated_at: isoStr(r.updated_at), updated_by: r.updated_by };
    });
    return { list, off: q.off };
  }
  // an observation is overdue: no accepted response by its response date, or an accepted CAPA past the supplier's date
  const overdueObs = (o, now) => o.status === 'open' && ((o.review !== 'accepted' && o.response_due && dayStr(o.response_due) < now) || (o.review === 'accepted' && o.supplier_tcd && dayStr(o.supplier_tcd) < now));

  async function cleanSupplier(b, old = null) {
    const category = CATEGORIES.includes(b.category) ? b.category : null; if (!category) throw new HttpErr(400, 'Choose the material category.');
    const rk = riskOf(b.risk); if (!rk) throw new HttpErr(400, 'Answer the three risk questions.');
    const qual_status = QUAL.includes(b.qual_status) ? b.qual_status : old?.qual_status || 'pending';
    let name = str(b.name, 200), code = str(b.code, 60), md_id = null, address = str(b.address, 500);
    if (b.md_id) { // picked from master data: name / code as at saving; a new id is read and must be active (PL-08)
      if (old?.md_id && old.md_id === b.md_id) { name = old.name; code = old.code; md_id = old.md_id; address = old.address; }
      else {
        const [r] = await mdSuppliers('', [String(b.md_id)]).catch((e) => { if (e instanceof ConnectionOff) throw e; throw new HttpErr(400, 'Unknown supplier.'); });
        if (!r || !r.active) throw new HttpErr(400, 'Pick an active supplier from master data.');
        name = r.name; code = r.code || ''; md_id = r.id; address = r.address || '';
      }
    }
    if (!name) throw new HttpErr(400, 'Give the supplier\'s name.');
    return { name, code, md_id, address, category, materials: str(b.materials, 1000), risk: rk.answers, risk_class: rk.risk_class, frequency_months: rk.frequency_months, qual_status };
  }
  async function cleanAuditors(list, old = []) {
    const out = [];
    for (const v of (Array.isArray(list) ? list : []).slice(0, 10)) {
      const id = typeof v === 'string' ? v : v?.id;
      if (id) {
        const kept = old.find((o) => o.id === id); if (kept) { out.push(kept); continue; }
        if (!links?.linked('employee')) throw new HttpErr(400, 'Type the auditors\' names.');
        const [p] = await links.byIds('employee', [String(id)]).catch((e) => { if (e instanceof ConnectionOff) throw e; throw new HttpErr(400, 'Unknown person.'); });
        if (!p || !p.active) throw new HttpErr(400, 'Pick active people as auditors.');
        out.push({ id: p.id, name: p.name });
      } else if (str(v?.name, 200)) {
        if (links?.linked('employee') && !old.some((o) => !o.id && o.name === str(v.name, 200))) throw new HttpErr(400, 'Pick the auditors from the list (Medhanta people).');
        out.push({ name: str(v.name, 200) });
      }
    }
    return out.filter((x, i, a) => a.findIndex((y) => (y.id ? y.id === x.id : y.name === x.name)) === i);
  }
  const cleanChecklist = (c) => (Array.isArray(c) ? c : []).slice(0, 40).map((x) => ({ topic: str(x?.topic, 200), result: ['ok', 'obs', 'na'].includes(x?.result) ? x.result : '', note: str(x?.note, 2000) })).filter((x) => x.topic);

  const auditOut = (a, sup) => ({ id: Number(a.id), supplier_id: Number(a.supplier_id), supplier: sup?.name || '', supplier_code: sup?.code || '', title: a.title, mode: a.mode,
    planned_date: dayStr(a.planned_date), done_date: dayStr(a.done_date), auditors: a.auditors || [], scope: a.scope, checklist: a.checklist || [], outcome: a.outcome,
    response_due: dayStr(a.response_due), status: a.status, closed_at: isoStr(a.closed_at), closed_by: a.closed_by, updated_at: isoStr(a.updated_at), updated_by: a.updated_by });
  const obsOut = (o, now) => ({ id: Number(o.id), audit_id: Number(o.audit_id), no: o.no, text: o.text, classification: o.classification, topic: o.topic, response_due: dayStr(o.response_due),
    response: o.response, capa: o.capa, supplier_tcd: dayStr(o.supplier_tcd), evidence: o.evidence, responded_at: isoStr(o.responded_at), responded_by: o.responded_by,
    review: o.review, review_note: o.review_note, reviewed_at: isoStr(o.reviewed_at), reviewed_by: o.reviewed_by, status: o.status, closed_at: isoStr(o.closed_at), closed_by: o.closed_by,
    closure_note: o.closure_note, overdue: overdueObs(o, now),
    stage: o.status === 'closed' ? 'closed' : o.review === 'accepted' ? 'capa' : o.response && o.review !== 'ask again' ? 'review' : o.review === 'ask again' ? 'again' : 'waiting' });
  const trailOf = async (type, id) => (await sql`select action, user_name, at, detail from audit_trail where object_type = ${type} and object_id = ${id} order by id`)
    .map((t) => ({ action: t.action, by: t.user_name, at: isoStr(t.at), detail: t.detail || {} }));

  async function auditsOut(where = null) {
    const rows = where ? await sql`select a.*, s.name as sname, s.code as scode from vendor_audits a join suppliers s on s.id = a.supplier_id where a.supplier_id = ${where} order by a.planned_date desc`
      : await sql`select a.*, s.name as sname, s.code as scode from vendor_audits a join suppliers s on s.id = a.supplier_id order by a.planned_date desc`;
    const obs = rows.length ? await sql`select * from vendor_observations where audit_id = any(${rows.map((r) => r.id)}::bigint[])` : [];
    const now = today();
    return rows.map((a) => {
      const o = obs.filter((x) => Number(x.audit_id) === Number(a.id)).map((x) => obsOut(x, now));
      const c = { total: o.length, open: o.filter((x) => x.status === 'open').length, overdue: o.filter((x) => x.overdue).length, waiting: o.filter((x) => x.stage === 'waiting' || x.stage === 'again').length,
        review: o.filter((x) => x.stage === 'review').length, capa: o.filter((x) => x.stage === 'capa').length };
      for (const k of CLASSES) c[k] = o.filter((x) => x.classification === k).length;
      return { ...auditOut(a, { name: a.sname, code: a.scode }), counts: c };
    });
  }

  return async function route(req, res, p, m, u, url) {
    const R = sectionRights(u);
    need(R.vendor, 'Vendor audits are not part of your role.');
    if (p === '/api/vendor' && m === 'GET') {
      const s = await suppliersOut();
      return { suppliers: s.list, audits: await auditsOut(), off: s.off, rights: R, categories: CATEGORIES, risk_questions: RISK_Q, frequency: FREQUENCY, checklist: CHECKLIST,
        classes: CLASS_LABEL, md_linked: mdLinked(), qms_linked: !!links?.linked('qms'), people_linked: !!links?.linked('employee') };
    }
    if (p === '/api/vendor/pick' && m === 'GET') { // master data suppliers
      need(R.vendor_manage, 'Not part of your role.');
      if (!mdLinked()) return { linked: false, list: [] };
      try { return { linked: true, list: (await mdSuppliers(str(url.searchParams.get('q') || '', 60))).map((r) => ({ id: r.id, code: r.code, name: r.name, address: r.address || '' })) }; }
      catch (e) { if (e instanceof ConnectionOff) return { linked: false, list: [], off: 'Master data suppliers are not linked to CLEAR: type the supplier.' }; throw e; }
    }
    if (p === '/api/vendor/suppliers' && m === 'POST') {
      need(R.vendor_manage, 'Only people with the Vendor audit right keep the supplier list.');
      const s = await cleanSupplier(await readBody(req, 50_000));
      const id = await sql.begin(async (tx) => {
        if (s.md_id) { const [d] = await tx`select id from suppliers where md_id = ${s.md_id}`; if (d) throw new HttpErr(409, `${s.name} is in the list already.`); }
        const [r] = await tx`insert into suppliers (name, code, md_id, address, category, materials, risk, risk_class, frequency_months, qual_status, created_by, updated_by)
          values (${s.name}, ${s.code}, ${s.md_id}, ${s.address}, ${s.category}, ${s.materials}, ${sql.json(s.risk)}, ${s.risk_class}, ${s.frequency_months}, ${s.qual_status}, ${u.name}, ${u.name}) returning id`;
        await trail(tx, u, 'supplier', Number(r.id), 'supplier added', { name: s.name, risk: s.risk_class, 'audit every': `${s.frequency_months} months` });
        return Number(r.id);
      });
      return { id };
    }
    let mm = p.match(/^\/api\/vendor\/suppliers\/(\d+)$/);
    if (mm) {
      const sid = Number(mm[1]);
      if (m === 'GET') {
        const s = (await suppliersOut()).list.find((x) => x.id === sid); if (!s) throw new HttpErr(404, 'Supplier not found');
        return { supplier: s, audits: await auditsOut(sid), trail: await trailOf('supplier', sid), rights: R };
      }
      if (m !== 'PUT') throw new HttpErr(404, 'Not found');
      need(R.vendor_manage, 'Only people with the Vendor audit right keep the supplier list.');
      const b = await readBody(req, 50_000);
      return sql.begin(async (tx) => {
        const [old] = await tx`select * from suppliers where id = ${sid} for update`; if (!old) throw new HttpErr(404, 'Supplier not found');
        const reason = str(b.reason, 1000); if (!reason) throw new HttpErr(400, 'Give the reason for the change.');
        const s = await cleanSupplier(b, old); const active = b.active === undefined ? old.active : !!b.active;
        const changes = {};
        for (const k of ['name', 'code', 'address', 'category', 'materials', 'risk_class', 'frequency_months', 'qual_status']) if (s[k] !== old[k]) changes[k] = { from: old[k], to: s[k] };
        if (JSON.stringify(s.risk) !== JSON.stringify(old.risk)) changes.risk = { from: old.risk, to: s.risk };
        if (active !== old.active) changes.active = { from: old.active, to: active };
        if (!Object.keys(changes).length) return { ok: true, unchanged: true };
        await tx`update suppliers set name = ${s.name}, code = ${s.code}, md_id = ${s.md_id}, address = ${s.address}, category = ${s.category}, materials = ${s.materials}, risk = ${sql.json(s.risk)},
          risk_class = ${s.risk_class}, frequency_months = ${s.frequency_months}, qual_status = ${s.qual_status}, active = ${active}, updated_at = now(), updated_by = ${u.name} where id = ${sid}`;
        await trail(tx, u, 'supplier', sid, 'supplier changed', { reason, changes });
        return { ok: true };
      });
    }
    if (p === '/api/vendor/audits' && m === 'POST') {
      need(R.vendor_manage, 'Only people with the Vendor audit right plan vendor audits.');
      const b = await readBody(req, 50_000);
      const [s] = await sql`select * from suppliers where id = ${Number(b.supplier_id) || 0}`; if (!s) throw new HttpErr(400, 'Choose the supplier.');
      if (!s.active) throw new HttpErr(400, 'This supplier is not active.');
      const planned = date(b.planned_date, 'Planned date'); if (!planned) throw new HttpErr(400, 'Give the planned date.');
      const auditors = await cleanAuditors(b.auditors);
      const mode = ['on-site', 'remote', 'questionnaire'].includes(b.mode) ? b.mode : 'on-site';
      const title = str(b.title, 200) || `${s.name} – ${mode} audit ${planned.slice(0, 7)}`;
      const checklist = CHECKLIST.map((topic) => ({ topic, result: '', note: '' }));
      const id = await sql.begin(async (tx) => {
        const [r] = await tx`insert into vendor_audits (supplier_id, title, mode, planned_date, auditors, scope, checklist, created_by, updated_by)
          values (${s.id}, ${title}, ${mode}, ${planned}, ${sql.json(auditors)}, ${str(b.scope, 2000)}, ${sql.json(checklist)}, ${u.name}, ${u.name}) returning id`;
        await trail(tx, u, 'vendor_audit', Number(r.id), 'vendor audit planned', { supplier: s.name, date: planned, auditors: auditors.map((x) => x.name).join(', ') });
        await trail(tx, u, 'supplier', Number(s.id), 'vendor audit planned', { audit: title, date: planned });
        return Number(r.id);
      });
      return { id };
    }
    mm = p.match(/^\/api\/vendor\/audits\/(\d+)(?:\/(observations|issue|close)(?:\/(\d+)(?:\/(review|close))?)?)?$/);
    if (!mm) throw new HttpErr(404, 'Not found');
    const aid = Number(mm[1]); const sub = mm[2] || ''; const oid = mm[3] ? Number(mm[3]) : null; const act = mm[4] || '';
    if (!sub && m === 'GET') {
      const [a] = await sql`select * from vendor_audits where id = ${aid}`; if (!a) throw new HttpErr(404, 'Vendor audit not found');
      const s = (await suppliersOut()).list.find((x) => x.id === Number(a.supplier_id));
      const now = today();
      const obs = (await sql`select * from vendor_observations where audit_id = ${aid} order by no`).map((o) => obsOut(o, now));
      return { ...auditOut(a, s), supplier_info: s, observations: obs, trail: await trailOf('vendor_audit', aid), rights: R, classes: CLASS_LABEL, people_linked: !!links?.linked('employee') };
    }
    if (m === 'GET') throw new HttpErr(404, 'Not found');
    need(R.vendor_manage, 'Only people with the Vendor audit right change vendor audits.');
    const b = await readBody(req, 100_000);
    return sql.begin(async (tx) => {
      const [a] = await tx`select * from vendor_audits where id = ${aid} for update`; if (!a) throw new HttpErr(404, 'Vendor audit not found');
      if (a.status === 'closed') throw new HttpErr(409, 'This vendor audit is closed.');
      const T = (action, detail) => trail(tx, u, 'vendor_audit', aid, action, detail);
      if (!sub && m === 'PUT') {
        const ch = {}; const set = {};
        if ('planned_date' in b) { const v = date(b.planned_date, 'Planned date'); if (!v) throw new HttpErr(400, 'Give the planned date.'); if (v !== dayStr(a.planned_date)) { ch.planned_date = { from: dayStr(a.planned_date), to: v }; set.planned_date = v; } }
        if ('done_date' in b) { const v = date(b.done_date, 'Audit done on'); if (v && v > today()) throw new HttpErr(400, 'The audit date cannot be in the future.'); if (v !== dayStr(a.done_date)) { ch.done_date = { from: dayStr(a.done_date), to: v }; set.done_date = v; } }
        if ('response_due' in b) { const v = date(b.response_due, 'Response due'); if (v !== dayStr(a.response_due)) { ch.response_due = { from: dayStr(a.response_due), to: v }; set.response_due = v; } }
        if ('auditors' in b) { const v = await cleanAuditors(b.auditors, a.auditors || []); if (JSON.stringify(v) !== JSON.stringify(a.auditors)) { ch.auditors = { from: (a.auditors || []).map((x) => x.name).join(', '), to: v.map((x) => x.name).join(', ') }; set.auditors = sql.json(v); } }
        if ('scope' in b) { const v = str(b.scope, 2000); if (v !== a.scope) { ch.scope = { from: a.scope, to: v }; set.scope = v; } }
        if ('title' in b) { const v = str(b.title, 200); if (v && v !== a.title) { ch.title = { from: a.title, to: v }; set.title = v; } }
        if ('checklist' in b) { const v = cleanChecklist(b.checklist); if (JSON.stringify(v) !== JSON.stringify(a.checklist)) { ch.checklist = `${v.filter((x) => x.result).length} of ${v.length} topics answered`; set.checklist = sql.json(v); } }
        if (!Object.keys(set).length) return { ok: true, unchanged: true };
        // planning changes once the audit was issued need a reason
        if (a.status !== 'planned' && ['planned_date', 'done_date', 'auditors', 'title'].some((k) => k in set) && !str(b.reason, 1000)) throw new HttpErr(400, 'Give the reason for the change.');
        await tx`update vendor_audits set ${tx(set)}, updated_at = now(), updated_by = ${u.name} where id = ${aid}`;
        await T('vendor audit updated', { ...(b.reason ? { reason: str(b.reason, 1000) } : {}), changes: ch });
        return { ok: true };
      }
      if (sub === 'observations' && !oid && m === 'POST') {
        if (a.status !== 'planned') throw new HttpErr(409, 'The observations were issued to the supplier already.');
        const text = str(b.text, 6000); if (!text) throw new HttpErr(400, 'Write the observation.');
        const cl = CLASSES.includes(b.classification) ? b.classification : null; if (!cl) throw new HttpErr(400, 'Choose the classification.');
        const [{ n }] = await tx`select coalesce(max(no), 0)::int + 1 as n from vendor_observations where audit_id = ${aid}`;
        const [r] = await tx`insert into vendor_observations (audit_id, no, text, classification, topic, response_due, updated_by)
          values (${aid}, ${n}, ${text}, ${cl}, ${str(b.topic, 200)}, ${date(b.response_due, 'Response due') || dayStr(a.response_due)}, ${u.name}) returning id`;
        await T('observation added', { observation: n, classification: cl, text: text.slice(0, 300) });
        return { id: Number(r.id), no: n };
      }
      if (sub === 'issue' && m === 'POST') { // the observations go to the supplier
        if (a.status !== 'planned') throw new HttpErr(409, 'Issued already.');
        const done = date(b.done_date, 'Audit done on') || dayStr(a.done_date); if (!done) throw new HttpErr(400, 'Give the date the audit was done.');
        if (done > today()) throw new HttpErr(400, 'The audit date cannot be in the future.');
        const due = date(b.response_due, 'Response due') || dayStr(a.response_due) || addMonths(done, 1);
        const [{ n }] = await tx`select count(*)::int as n from vendor_observations where audit_id = ${aid}`;
        await tx`update vendor_audits set status = 'issued', done_date = ${done}, response_due = ${due}, updated_at = now(), updated_by = ${u.name} where id = ${aid}`;
        await tx`update vendor_observations set response_due = ${due} where audit_id = ${aid} and response_due is null`;
        await T('observations issued to the supplier', { observations: n, 'audit done on': done, 'response due': due });
        return { ok: true };
      }
      if (sub === 'close' && m === 'POST') {
        if (a.status !== 'issued') throw new HttpErr(409, 'Issue the observations first.');
        const outcome = ['acceptable', 'acceptable with CAPA', 'not acceptable'].includes(b.outcome) ? b.outcome : null; if (!outcome) throw new HttpErr(400, 'Choose the audit outcome.');
        const open = (await tx`select no from vendor_observations where audit_id = ${aid} and status = 'open' order by no`).map((r) => r.no);
        if (open.length) throw new HttpErr(409, `Observation ${open.join(', ')} still open: close each when its CAPA is done.`);
        await tx`update vendor_audits set status = 'closed', outcome = ${outcome}, closed_at = now(), closed_by = ${u.name}, updated_at = now(), updated_by = ${u.name} where id = ${aid}`;
        await T('vendor audit closed', { outcome });
        await trail(tx, u, 'supplier', Number(a.supplier_id), 'vendor audit closed', { audit: a.title, outcome });
        return { ok: true };
      }
      if (sub === 'observations' && oid) {
        const [o] = await tx`select * from vendor_observations where id = ${oid} and audit_id = ${aid} for update`; if (!o) throw new HttpErr(404, 'Observation not found');
        if (o.status === 'closed') throw new HttpErr(409, 'This observation is closed.');
        if (!act && m === 'PUT') { // the supplier's compliance report for this observation, entered by our QA
          if (a.status === 'planned') {
            // before issue: our own words may be corrected
            const set = {}; const ch = {};
            if ('text' in b) { const v = str(b.text, 6000); if (!v) throw new HttpErr(400, 'Write the observation.'); if (v !== o.text) { set.text = v; ch.text = { from: o.text, to: v }; } }
            if ('classification' in b) { if (!CLASSES.includes(b.classification)) throw new HttpErr(400, 'Choose the classification.'); if (b.classification !== o.classification) { set.classification = b.classification; ch.classification = { from: o.classification, to: b.classification }; } }
            if ('topic' in b) { const v = str(b.topic, 200); if (v !== o.topic) { set.topic = v; ch.topic = { from: o.topic, to: v }; } }
            if (!Object.keys(set).length) return { ok: true, unchanged: true };
            await tx`update vendor_observations set ${tx(set)}, updated_at = now(), updated_by = ${u.name} where id = ${oid}`;
            await T('observation changed', { observation: o.no, changes: ch });
            return { ok: true };
          }
          if (o.review === 'accepted') throw new HttpErr(409, 'The response was accepted already.');
          const response = str(b.response, 6000), capa = str(b.capa, 6000), tcd = date(b.supplier_tcd, 'Supplier\'s target date');
          if (!response || !capa || !tcd) throw new HttpErr(400, 'Enter the supplier\'s response, the CAPA and the supplier\'s target date.');
          await tx`update vendor_observations set response = ${response}, capa = ${capa}, supplier_tcd = ${tcd}, evidence = ${str(b.evidence, 4000)}, responded_at = now(), responded_by = ${u.name},
            review = '', review_note = '', updated_at = now(), updated_by = ${u.name} where id = ${oid}`;
          await T('supplier response entered', { observation: o.no, 'target date': tcd, ...(o.review === 'ask again' ? { again: 'after "ask again"' } : {}) });
          return { ok: true };
        }
        if (act === 'review' && m === 'POST') {
          if (!o.response) throw new HttpErr(409, 'Enter the supplier\'s response first.');
          if (o.review === 'accepted') throw new HttpErr(409, 'Accepted already.');
          const decision = ['accepted', 'ask again'].includes(b.decision) ? b.decision : null; if (!decision) throw new HttpErr(400, 'Accept the response or ask again.');
          const note = str(b.note, 2000); if (decision === 'ask again' && !note) throw new HttpErr(400, 'Write what the supplier must add or change.');
          await tx`update vendor_observations set review = ${decision}, review_note = ${note}, reviewed_at = now(), reviewed_by = ${u.name}, updated_at = now(), updated_by = ${u.name} where id = ${oid}`;
          await T(decision === 'accepted' ? 'supplier response accepted' : 'supplier asked again', { observation: o.no, ...(note ? { note } : {}) });
          return { ok: true };
        }
        if (act === 'close' && m === 'POST') {
          if (o.review !== 'accepted') throw new HttpErr(409, 'Accept the supplier\'s response first.');
          const note = str(b.note, 2000); if (!note) throw new HttpErr(400, 'Write how the CAPA was checked (evidence seen).');
          await tx`update vendor_observations set status = 'closed', closed_at = now(), closed_by = ${u.name}, closure_note = ${note}, updated_at = now(), updated_by = ${u.name} where id = ${oid}`;
          await T('observation closed', { observation: o.no, evidence: note });
          return { ok: true };
        }
      }
      throw new HttpErr(404, 'Not found');
    });
  };
}
