// External audit (owner 27 Dec 2026, D59): the plant is audited by a regulator (USFDA, EU / MHRA, WHO, CDSCO / state
// FDA), a customer or a certification body. CLEAR keeps each audit with its observations, prepares the compliance
// report (root cause, correction, corrective and preventive action, target completion date (TCD), owner, evidence per
// observation; "Draft with AI" uses the same CAPA / risk expert as "Suggest risks and fixes"), takes it through
// draft -> reviewed -> approved (signed) -> submitted, and sends each observation's CAPA to QMS through the published
// view capa_request_v1 (as internal audits do, D-34 in QMS). Once sent, owner, TCD, status and due-date extensions come
// from QMS (capa_v1, capa_extension_v1) read only; without QMS a simple local owner + TCD is kept.
// Also the helpers the Vendor audit and Gap assessment sections share: section rights, QMS CAPA reading, repeat finding.

// ---------- shared helpers ----------
export const CLASSES = ['critical', 'major', 'minor', 'other'];
export const CLASS_LABEL = { critical: 'Critical', major: 'Major', minor: 'Minor', other: 'Other / recommendation' };
export const AGENCIES = ['USFDA', 'EU / EMA', 'MHRA (UK)', 'WHO PQ', 'CDSCO', 'State FDA', 'PIC/S authority', 'Customer', 'Certification body', 'Other'];
export const TYPES = { regulatory: 'Regulatory inspection', customer: 'Customer audit', certification: 'Certification audit' };
export const OUTCOMES = ['Form 483', 'NAI (no action indicated)', 'VAI (voluntary action indicated)', 'OAI (official action indicated)', 'Warning letter',
  'Compliant / GMP certificate', 'Compliant with observations', 'Non-compliant', 'Awaiting report'];
export const REPORT_STEPS = ['draft', 'reviewed', 'approved', 'submitted'];

/** What the person may do in the three part-B sections (one rule for the screens and the server). The HoD (template
 *  setup) has both manage rights; the final approver and approvers sign the compliance report. */
export function sectionRights(u) {
  const has = (c) => (u?.permissions || []).includes(c);
  const qa = u?.role === 'qa';
  const ext = qa || has('audit.external.manage'); const ven = qa || has('audit.vendor.manage');
  const approve = has('audit.audit.close') || has('audit.template.setup');
  const look = ext || ven || approve || u?.role === 'viewer' || has('audit.gaps.view');
  return { external: look, external_manage: ext, vendor: look, vendor_manage: ven, gaps: look, approve };
}

/** Today in plant time (IST), YYYY-MM-DD. */
export const today = () => new Date(Date.now() + 5.5 * 3600e3).toISOString().slice(0, 10);
export const dayStr = (d) => (d instanceof Date ? d.toISOString().slice(0, 10) : d ? String(d).slice(0, 10) : null);
export const isoStr = (d) => (d instanceof Date ? d.toISOString() : d ?? null);

// Repeat finding (owner: "observations are maintained across different audits"): two observations are the same gap when
// they share a department or GMP area AND their words overlap (at least 3 key words, overlap >= 40 % of the shorter one).
const STOP = new Set('with that this from were have been there their which when where what about into than then them they also only other each such were shall should could would must more most some very upon after before during while being found noted observed observation observations not did does done the and for are was has had per any all its our your'.split(' '));
export function words(t) {
  const out = new Set();
  for (let w of String(t || '').toLowerCase().split(/[^a-z0-9]+/)) {
    if (w.length < 4 || STOP.has(w) || /^\d+$/.test(w)) continue;
    w = w.replace(/(ings|ing|ied|ies|ed|es|s)$/, (m) => (m === 'ies' || m === 'ied' ? 'y' : '')); if (w.length >= 4) out.add(w);
  }
  return out;
}
export function alike(a, b) {
  if (!a.size || !b.size) return false;
  let n = 0; for (const w of a) if (b.has(w)) n++;
  return n >= 3 && n / Math.min(a.size, b.size) >= 0.4;
}
/** For each gap {key, group, dept, area, text, date}: the earlier gaps of OTHER groups (audits) it repeats. */
export function findRepeats(list) {
  const W = list.map((x) => words(x.text)); const out = new Map();
  list.forEach((x, i) => {
    const hits = [];
    list.forEach((y, j) => {
      if (i === j || x.group === y.group) return;
      const same = (x.dept && y.dept && x.dept.toLowerCase() === y.dept.toLowerCase()) || (x.area && y.area && x.area === y.area);
      if (same && alike(W[i], W[j]) && String(y.date || '') <= String(x.date || '')) hits.push(y);
    });
    if (hits.length) out.set(x.key, hits);
  });
  return out;
}

// "Leave out of reports" (fix 27 Dec 2026, D62): the HoD marks a CLOSED internal audit (e.g. a test audit made while
// setting up) as left out of the reports, with a reason; "Include again" takes it back. Both are audit_trail rows
// (insert-only); the latest one decides. The audit itself stays as it was. Gap assessment and the schedule's coverage
// skip audits left out. Returns Map(audit id -> { reason, by, at }) of the audits left out now.
export const LEFT_OUT = 'left out of reports', INCLUDED = 'included in reports again';
export async function leftOutAudits(db, ids = null) {
  const rows = await db`select distinct on (object_id) object_id, action, user_name, at, detail from audit_trail
    where object_type = 'audit' and action in (${LEFT_OUT}, ${INCLUDED}) ${ids ? db`and object_id = any(${ids}::bigint[])` : db``} order by object_id, id desc`;
  return new Map(rows.filter((r) => r.action === LEFT_OUT).map((r) => [Number(r.object_id), { reason: r.detail?.reason || '', by: r.user_name, at: isoStr(r.at) }]));
}

// QMS CAPAs by CLEAR reference (qms report.capa_v1: number, status, owner = the plan's CAPA owner else the raiser, TCD =
// the plan's CAPA due date; capa_extension_v1: the due-date moves). Never throws for a missing / cut link: off = why.
const CAPA_RANK = { closed: 4, effectiveness_check: 4, in_progress: 4, open: 2, cancelled: 1 };
export async function qmsCapas(links, refs, ConnectionOff) {
  const map = new Map(); const linked = !!links?.linked('qms');
  if (!linked) return { map, linked, off: '' };
  if (!refs.length) return { map, linked, off: '' };
  try {
    // owner = the CAPA plan's owner only: before QMS plans the CAPA its owner_name is the raiser (for a CAPA CLEAR sent,
    // "Medhanta CLEAR (automatic)"), which is nobody's task: shown as "Being planned in QMS" (fix 27 Dec 2026, D62)
    const rows = await links.raw('QMS', (q) => q`select capa_number, status, status_text, source_ref, plan_owner_name as owner,
        coalesce(capa_due_date, due_date)::text as tcd, closed_at from report.capa_v1 where source_ref = any(${refs}::text[]) order by capa_number`);
    for (const r of rows) { const o = map.get(r.source_ref); if (!o || (CAPA_RANK[r.status] || 0) >= (CAPA_RANK[o.status] || 0)) map.set(r.source_ref, { ...r, closed_at: isoStr(r.closed_at), ext: [] }); }
  } catch (e) { if (e instanceof ConnectionOff) return { map, linked, off: e.message }; throw e; }
  const nums = [...map.values()].map((x) => x.capa_number);
  if (nums.length) {
    try {
      const ex = await links.raw('QMS', (q) => q`select capa_number, old_due_date::text as old_due, new_due_date::text as new_due, reason, changed_by, changed_at
        from report.capa_extension_v1 where capa_number = any(${nums}::text[]) and due_kind = 'capa_due' order by changed_at`);
      const byNum = new Map([...map.values()].map((x) => [x.capa_number, x]));
      for (const e of ex) byNum.get(e.capa_number)?.ext.push({ old_due: e.old_due, new_due: e.new_due, reason: e.reason || '', by: e.changed_by || '', at: isoStr(e.changed_at) });
    } catch (e) { if (!(e instanceof ConnectionOff)) throw e; } // extensions are extra: a link not switched on shows none
  }
  return { map, linked, off: '' };
}
export const OWNER_PENDING = 'Being planned in QMS';
export const capaOpen = (q) => q && !['closed', 'cancelled'].includes(q.status);

/** One CAPA's state for the screens: sent / QMS number, status, owner, TCD, extensions, overdue. local = the CLEAR values. */
export function capaView(send, q, off, local, capaLink, now = today()) {
  const state = !send ? 'unsent' : off ? 'unknown' : !q ? 'waiting' : q.status === 'cancelled' ? 'cancelled' : q.status === 'closed' ? 'closed' : 'open';
  const fromQms = !!q && q.status !== 'cancelled';
  const owner = fromQms ? q.owner || '' : local.owner || ''; const tcd = fromQms ? q.tcd || null : local.tcd || null;
  const open = fromQms ? capaOpen(q) : local.open;
  // a QMS CAPA with no plan owner yet: QMS is still planning it (no owner to show; never the raiser's name)
  const ownerPending = fromQms && !q.owner && capaOpen(q);
  return { state, ref: send?.ref || '', sent_at: send ? isoStr(send.sent_at) : null, sent_by: send?.sent_by || '',
    qms_number: q?.capa_number || '', qms_status: q?.status_text || '', qms_link: q?.capa_number && capaLink ? capaLink(q.capa_number) : '',
    owner, owner_pending: ownerPending, owner_text: owner || (ownerPending ? OWNER_PENDING : ''), tcd, from_qms: fromQms, extensions: q?.ext || [], overdue: !!(open && tcd && tcd < now) };
}

// ---------- External audit routes ----------
export function externalApi(ctx) {
  const { sql, links, HttpErr, ConnectionOff, readBody, str, aiOn, aiGate, aiStart, aiPost, riskShape, AI, siteName, capaLink, productsHost } = ctx;
  const date = (v, label) => { if (v == null || v === '') return null; const s = String(v); if (!/^\d{4}-\d{2}-\d{2}$/.test(s) || Number.isNaN(Date.parse(s))) throw new HttpErr(400, `${label}: not a date.`); return s; };
  const trail = (db, u, id, action, detail = {}) => db`insert into audit_trail (user_id, user_name, user_login, action, object_type, object_id, detail)
    values (${u.dbId ?? null}, ${u.name || u.login}, ${u.login || ''}, ${action}, 'external', ${id}, ${sql.json(detail)})`;
  const depts = async () => (await sql`select name from departments order by name`).map((r) => r.name);
  const need = (ok, msg) => { if (!ok) throw new HttpErr(403, msg); };

  async function cleanHeader(b) {
    const agency = str(b.agency, 120); if (!agency) throw new HttpErr(400, 'Choose who audited (agency or customer).');
    const audit_type = TYPES[b.audit_type] ? b.audit_type : null; if (!audit_type) throw new HttpErr(400, 'Choose the type of audit.');
    const title = str(b.title, 200) || `${str(b.body_name, 200) || agency} – ${TYPES[audit_type].toLowerCase()}`;
    const date_from = date(b.date_from, 'From date'), date_to = date(b.date_to, 'To date') || date_from;
    if (!date_from) throw new HttpErr(400, 'Give the audit dates.');
    if (date_to < date_from) throw new HttpErr(400, 'The audit cannot end before it starts.');
    const known = await depts();
    const departments = [...new Set((Array.isArray(b.departments) ? b.departments : []).map((d) => str(d, 80)).filter(Boolean))].slice(0, 40);
    if (known.length) for (const d of departments) if (!known.includes(d)) throw new HttpErr(400, `Department "${d}" is not in the list (Team page).`);
    const counts = {}; for (const k of CLASSES) { const n = Number(b.counts?.[k]); if (Number.isInteger(n) && n >= 0 && n < 1000) counts[k] = n; }
    return { agency, audit_type, title, body_name: str(b.body_name, 200), date_from, date_to, departments, auditors: str(b.auditors, 500), outcome: str(b.outcome, 120),
      counts, response_due: date(b.response_due, 'Response due'), attachments: str(b.attachments, 2000) };
  }
  const OBS_FACTS = ['text', 'classification', 'department', 'area', 'sop_ref', 'response_due'];
  async function cleanObs(b) {
    const text = str(b.text, 6000); if (!text) throw new HttpErr(400, 'Write the observation as the auditor gave it.');
    const classification = CLASSES.includes(b.classification) ? b.classification : null; if (!classification) throw new HttpErr(400, 'Choose the classification.');
    const department = str(b.department, 80); const known = await depts();
    if (department && known.length && !known.includes(department)) throw new HttpErr(400, `Department "${department}" is not in the list (Team page).`);
    return { text, classification, department, area: str(b.area, 20), sop_ref: str(b.sop_ref, 300), response_due: date(b.response_due, 'Response due') };
  }
  // owner: a core employee picked from the list (id checked live, PL-08), or a typed name when identity is not linked
  async function cleanOwner(o, old) {
    if (!o || (!o.id && !str(o.name, 200))) return { owner_id: null, owner_name: '' };
    if (o.id) {
      if (old.owner_id && o.id === old.owner_id) return { owner_id: old.owner_id, owner_name: old.owner_name };
      if (!links?.linked('employee')) throw new HttpErr(400, 'Type the owner\'s name.');
      const [p] = await links.byIds('employee', [String(o.id)]).catch((e) => { if (e instanceof ConnectionOff) throw e; throw new HttpErr(400, 'Unknown person.'); });
      if (!p || !p.active) throw new HttpErr(400, 'Pick an active person as owner.');
      return { owner_id: p.id, owner_name: p.name };
    }
    if (links?.linked('employee')) throw new HttpErr(400, 'Pick the owner from the list (Medhanta people).');
    return { owner_id: null, owner_name: str(o.name, 200) };
  }

  const loadAudit = async (db, id, lock) => {
    const [a] = lock ? await db`select * from ext_audits where id = ${id} for update` : await db`select * from ext_audits where id = ${id}`;
    if (!a) throw new HttpErr(404, 'External audit not found');
    return a;
  };
  const sendsOf = async (db, obsIds) => (obsIds.length ? await db`select distinct on (obs_id) obs_id, ref, attempt, sent_at, sent_by from ext_capa_sends
    where obs_id = any(${obsIds}::bigint[]) order by obs_id, attempt desc` : []);

  // every observation of these audits with its CAPA (QMS or local), overdue and repeat flags
  async function observations(auditIds) {
    if (!auditIds.length) return { obs: [], off: '', linked: !!links?.linked('qms') };
    const rows = await sql`select o.*, a.title as audit_title, a.date_from from ext_observations o join ext_audits a on a.id = o.audit_id
      where o.audit_id = any(${auditIds}::bigint[]) order by o.audit_id, o.no`;
    const sends = new Map((await sendsOf(sql, rows.map((r) => r.id))).map((s) => [Number(s.obs_id), s]));
    const q = await qmsCapas(links, [...sends.values()].map((s) => s.ref), ConnectionOff);
    const now = today();
    // repeats against every other external audit's observations
    const all = await sql`select o.id, o.audit_id, o.no, o.text, o.department, o.area, a.title, a.date_from from ext_observations o join ext_audits a on a.id = o.audit_id`;
    const rep = findRepeats(all.map((r) => ({ key: Number(r.id), group: Number(r.audit_id), dept: r.department, area: r.area, text: r.text, date: dayStr(r.date_from), title: r.title, no: r.no })));
    const obs = rows.map((r) => {
      const id = Number(r.id); const s = sends.get(id);
      const capa = capaView(s, s ? q.map.get(s.ref) : null, q.off, { owner: r.owner_name, tcd: dayStr(r.tcd), open: r.status === 'open' }, capaLink, now);
      const respLate = r.status === 'open' && r.response_due && dayStr(r.response_due) < now && !r.corrective;
      return { id, audit_id: Number(r.audit_id), audit_title: r.audit_title, no: r.no, text: r.text, classification: r.classification, department: r.department, area: r.area, sop_ref: r.sop_ref,
        response_due: dayStr(r.response_due), root_cause: r.root_cause, correction: r.correction, corrective: r.corrective, preventive: r.preventive, tcd: dayStr(r.tcd),
        owner_id: r.owner_id, owner_name: r.owner_name, evidence: r.evidence, ai_draft: r.ai_draft, status: r.status, closed_at: isoStr(r.closed_at), closed_by: r.closed_by,
        closure_evidence: r.closure_evidence, updated_at: isoStr(r.updated_at), updated_by: r.updated_by, capa, overdue: capa.overdue || !!respLate, response_late: !!respLate,
        repeat: (rep.get(id) || []).map((y) => ({ audit_id: y.group, title: y.title, no: y.no, date: y.date })) };
    });
    return { obs, off: q.off, linked: q.linked };
  }
  const auditOut = (a) => ({ id: Number(a.id), agency: a.agency, audit_type: a.audit_type, type_label: TYPES[a.audit_type], title: a.title, body_name: a.body_name,
    date_from: dayStr(a.date_from), date_to: dayStr(a.date_to), departments: a.departments || [], auditors: a.auditors, outcome: a.outcome, counts: a.counts || {},
    response_due: dayStr(a.response_due), attachments: a.attachments, status: a.status, report: a.report || { status: 'draft' },
    created_at: isoStr(a.created_at), created_by: a.created_by, updated_at: isoStr(a.updated_at), updated_by: a.updated_by });
  const summary = (list) => {
    const s = { total: list.length, open: 0, closed: 0, overdue: 0, critical: 0, major: 0, minor: 0, other: 0, sent: 0, repeat: 0 };
    for (const o of list) { s[o.status]++; if (o.overdue) s.overdue++; s[o.classification]++; if (o.capa.state !== 'unsent') s.sent++; if (o.repeat.length) s.repeat++; }
    return s;
  };

  async function draftJob(u, a, o) {
    if (!aiOn('risk')) return { status: 'unavailable', message: 'AI drafting is not switched on (it uses the risk and fix suggestions).' };
    await aiGate('risk', u);
    const names = [siteName || 'the plant', ...String(a.auditors || '').split(/[,;]/).map((x) => x.trim()).filter(Boolean)].slice(0, 20);
    const input = { question: o.text.slice(0, 1500), clauses: o.sop_ref ? [{ ref: o.sop_ref, text: `${TYPES[a.audit_type]} by ${a.agency}: ${o.text}`.slice(0, 3000) }] : [],
      status: 'Not', observation: `${CLASS_LABEL[o.classification]} observation of an external ${TYPES[a.audit_type].toLowerCase()} (${a.agency}): ${o.text}`.slice(0, 4000),
      evidence: '', grade: o.classification === 'critical' ? 'critical' : o.classification === 'major' ? 'major' : 'other', plant_types: [], names };
    // The risk engine (fixadvice/risk/live) answers risks (what could go wrong, its level and the reason for the level),
    // "do now" actions and fixes per risk: it gives NO root cause. A risk statement is not a cause, so it is never put in
    // "Root cause" (fix 27 Dec 2026, D62): an engine cause (root_cause, or a cause per risk) is used when there is one,
    // else the box stays empty with a hint and the people fill it in (the report cannot be reviewed without it).
    const txt = (x) => (typeof x === 'string' ? x.trim() : '');
    const shape = (r) => {
      const s = riskShape(r); if (s.status !== 'ok') return s;
      const risks = s.risks;
      const causes = [txt(r.root_cause), ...(Array.isArray(r.risks) ? r.risks : []).map((x) => txt(x?.root_cause) || txt(x?.cause))].filter(Boolean);
      const root = [...new Set(causes)].slice(0, 3).join('\n').slice(0, 4000);
      return { status: 'ok', kind: 'compliance', level: s.overall?.level || risks[0]?.level || '', note: 'AI draft – check it',
        draft: { root_cause: root,
          correction: s.now.map((x) => '• ' + x).join('\n').slice(0, 4000), corrective: (risks[0]?.mitigation || '').slice(0, 4000),
          preventive: risks.slice(1).map((x) => x.mitigation).filter(Boolean).join('\n').slice(0, 4000) },
        ...(root ? {} : { root_cause_hint: `AI gave no root cause — fill it in. The risks it saw (not causes): ${risks.slice(0, 2).map((x) => x.risk).join(' ')}`.slice(0, 1200) }) };
    };
    return aiStart('risk', u, { audit: null, key: 'E:' + o.id }, () => aiPost(AI, '/risk', input, 20 * 60_000), shape);
  }

  // the QMS request words of one observation (QMS files it as a QMS CAPA: title, problem, corrective actions)
  function capaWords(a, o) {
    const lvl = o.classification === 'critical' ? 'High' : o.classification === 'major' ? 'Medium' : 'Low';
    const risks = [o.corrective && { risk: 'Corrective action (compliance report)', level: lvl, mitigation: o.corrective },
      o.preventive && { risk: 'Preventive action (compliance report)', level: lvl, mitigation: o.preventive }].filter(Boolean);
    const observation = [o.text, o.root_cause && `Root cause (compliance report): ${o.root_cause}`, o.correction && `Correction: ${o.correction}`,
      o.tcd && `Target completion date: ${dayStr(o.tcd)}`, o.owner_name && `Owner: ${o.owner_name}`].filter(Boolean).join('\n\n');
    return { audit_name: `${a.title} (external audit, ${a.agency})`.slice(0, 300), point_title: `Observation ${o.no}: ${o.text}`.slice(0, 2000), area: o.department || o.area || '',
      finding: `${CLASS_LABEL[o.classification]} observation`, observation: observation.slice(0, 20000), evidence: o.evidence || '', risks, clauses: o.sop_ref || '' };
  }

  async function detail(id, u) {
    const a = await loadAudit(sql, id, false);
    const { obs, off, linked } = await observations([id]);
    const tr = (await sql`select action, user_name, at, detail from audit_trail where object_type = 'external' and object_id = ${id} order by id`)
      .map((t) => ({ action: t.action, by: t.user_name, at: isoStr(t.at), detail: t.detail || {} }));
    return { ...auditOut(a), observations: obs, summary: summary(obs), qms: { linked, off }, trail: tr, rights: sectionRights(u), ai: aiOn('risk'), all_departments: await depts(), // the audit's own departments stay in departments (fix D62)
      people_linked: !!links?.linked('employee') };
  }

  return async function route(req, res, p, m, u, url) {
    const R = sectionRights(u);
    need(R.external, 'External audits are not part of your role.');
    if (p === '/api/external/options' && m === 'GET') {
      return { agencies: AGENCIES, types: TYPES, outcomes: OUTCOMES, classes: CLASS_LABEL, departments: await depts(), people_linked: !!links?.linked('employee'), qms_linked: !!links?.linked('qms'), rights: R, ai: aiOn('risk') };
    }
    if (p === '/api/external/people' && m === 'GET') { // owners: Medhanta people (live), for the compliance report
      need(R.external_manage || R.vendor_manage, 'Not part of your role.');
      if (!links?.linked('employee')) return [];
      return (await links.search('employee', str(url.searchParams.get('q') || '', 60))).map((x) => ({ id: x.id, name: x.name }));
    }
    if (p === '/api/external' && m === 'GET') {
      const rows = await sql`select * from ext_audits order by coalesce(date_from, created_at::date) desc, id desc`;
      const { obs, off, linked } = await observations(rows.map((r) => Number(r.id)));
      return { audits: rows.map((a) => { const list = obs.filter((o) => o.audit_id === Number(a.id)); return { ...auditOut(a), summary: summary(list) }; }),
        summary: summary(obs), qms: { linked, off }, rights: R };
    }
    if (p === '/api/external' && m === 'POST') {
      need(R.external_manage, 'Only people with the External audit right record external audits.');
      const h = await cleanHeader(await readBody(req, 100_000));
      const id = await sql.begin(async (tx) => {
        const [r] = await tx`insert into ext_audits (agency, audit_type, title, body_name, date_from, date_to, departments, auditors, outcome, counts, response_due, attachments, created_by, updated_by)
          values (${h.agency}, ${h.audit_type}, ${h.title}, ${h.body_name}, ${h.date_from}, ${h.date_to}, ${h.departments}::text[], ${h.auditors}, ${h.outcome}, ${sql.json(h.counts)},
            ${h.response_due}, ${h.attachments}, ${u.name}, ${u.name}) returning id`;
        await trail(tx, u, Number(r.id), 'external audit recorded', { title: h.title, agency: h.agency, dates: `${h.date_from} to ${h.date_to}` });
        return Number(r.id);
      });
      return { id };
    }
    let mm = p.match(/^\/api\/external\/(\d+)(?:\/(observations|report|capas)(?:\/(\d+)(?:\/(draft|checked|close))?)?)?$/);
    if (!mm) throw new HttpErr(404, 'Not found');
    const id = Number(mm[1]); const sub = mm[2] || ''; const oid = mm[3] ? Number(mm[3]) : null; const act = mm[4] || '';
    if (!sub && m === 'GET') return detail(id, u);
    if (m === 'GET') throw new HttpErr(404, 'Not found');
    const b = await readBody(req, 200_000);
    // the AI draft starts a job (no row lock while the engine works)
    if (sub === 'observations' && oid && act === 'draft') {
      need(R.external_manage, 'Only people with the External audit right prepare the compliance report.');
      const a = await loadAudit(sql, id, false); const [o] = await sql`select * from ext_observations where id = ${oid} and audit_id = ${id}`;
      if (!o) throw new HttpErr(404, 'Observation not found');
      return draftJob(u, a, o);
    }
    if (sub === 'report' && b.action === 'approve') need(R.approve, 'Only an approver (final approver or HoD) signs the compliance report.');
    else if (sub === 'report' && b.action === 'reopen') need(R.approve || R.external_manage, 'Not part of your role.');
    else need(R.external_manage, 'Only people with the External audit right change external audits.');
    const out = await sql.begin(async (tx) => {
      const a = await loadAudit(tx, id, true); const rep = a.report || { status: 'draft' };
      const locked = rep.status !== 'draft';
      if (!sub && m === 'PUT') { // the audit's facts: a reason for every change after recording
        const reason = str(b.reason, 1000); if (!reason) throw new HttpErr(400, 'Give the reason for the change.');
        const h = await cleanHeader(b); const before = auditOut(a); const changed = {};
        for (const k of Object.keys(h)) if (JSON.stringify(h[k] ?? null) !== JSON.stringify(before[k] ?? null)) changed[k] = { from: before[k] ?? null, to: h[k] ?? null };
        if (!Object.keys(changed).length) return { ok: true, unchanged: true };
        await tx`update ext_audits set agency = ${h.agency}, audit_type = ${h.audit_type}, title = ${h.title}, body_name = ${h.body_name}, date_from = ${h.date_from}, date_to = ${h.date_to},
          departments = ${h.departments}::text[], auditors = ${h.auditors}, outcome = ${h.outcome}, counts = ${sql.json(h.counts)}, response_due = ${h.response_due}, attachments = ${h.attachments},
          updated_at = now(), updated_by = ${u.name} where id = ${id}`;
        await trail(tx, u, id, 'external audit changed', { reason, changes: changed });
        return { ok: true };
      }
      if (sub === 'observations' && !oid && m === 'POST') {
        if (a.status === 'closed') throw new HttpErr(409, 'This external audit is closed.');
        if (locked) throw new HttpErr(409, 'The compliance report is past draft: re-open it to add observations.');
        const o = await cleanObs(b);
        const [{ n }] = await tx`select coalesce(max(no), 0)::int + 1 as n from ext_observations where audit_id = ${id}`;
        const [r] = await tx`insert into ext_observations (audit_id, no, text, classification, department, area, sop_ref, response_due, updated_by)
          values (${id}, ${n}, ${o.text}, ${o.classification}, ${o.department}, ${o.area}, ${o.sop_ref}, ${o.response_due || dayStr(a.response_due)}, ${u.name}) returning id`;
        await trail(tx, u, id, 'observation added', { observation: n, classification: o.classification, text: o.text.slice(0, 300) });
        return { id: Number(r.id), no: n };
      }
      if (sub === 'observations' && oid) {
        const [o] = await tx`select * from ext_observations where id = ${oid} and audit_id = ${id} for update`;
        if (!o) throw new HttpErr(404, 'Observation not found');
        const [sent] = await tx`select ref from ext_capa_sends where obs_id = ${oid} order by attempt desc limit 1`;
        if (m === 'DELETE') {
          const reason = str(b.reason, 1000); if (!reason) throw new HttpErr(400, 'Give the reason for removing the observation.');
          if (locked || sent) throw new HttpErr(409, 'Only an observation of a draft report with no CAPA sent can be removed.');
          await tx`delete from ext_observations where id = ${oid}`;
          await trail(tx, u, id, 'observation removed', { observation: o.no, reason, text: o.text.slice(0, 1000) });
          return { ok: true };
        }
        if (act === 'checked' && m === 'POST') {
          if (!o.ai_draft) return { ok: true };
          await tx`update ext_observations set ai_draft = false, updated_at = now(), updated_by = ${u.name} where id = ${oid}`;
          await trail(tx, u, id, 'AI draft checked', { observation: o.no });
          return { ok: true };
        }
        if (act === 'close' && m === 'POST') {
          if (o.status === 'closed') throw new HttpErr(409, 'Already closed.');
          const ev = str(b.evidence, 4000); if (!ev) throw new HttpErr(400, 'Give the closure evidence (what shows the CAPA is done).');
          if (sent) {
            const q = await qmsCapas(links, [sent.ref], ConnectionOff); const c = q.map.get(sent.ref);
            if (q.off) throw new HttpErr(503, q.off);
            if (!c || c.status !== 'closed') throw new HttpErr(409, `The QMS CAPA ${c?.capa_number || '(not filed yet)'} is not closed in QMS yet. Close it in QMS first.`);
          }
          await tx`update ext_observations set status = 'closed', closed_at = now(), closed_by = ${u.name}, closure_evidence = ${ev}, updated_at = now(), updated_by = ${u.name} where id = ${oid}`;
          await trail(tx, u, id, 'observation closed', { observation: o.no, evidence: ev });
          return { ok: true };
        }
        if (m !== 'PUT' || act) throw new HttpErr(404, 'Not found');
        if (o.status === 'closed') throw new HttpErr(409, 'This observation is closed.');
        const changes = {}; const set = {};
        if (OBS_FACTS.some((k) => k in b)) { // the observation's own facts: a reason
          const f = await cleanObs({ ...o, response_due: dayStr(o.response_due), ...Object.fromEntries(OBS_FACTS.filter((k) => k in b).map((k) => [k, b[k]])) });
          for (const k of OBS_FACTS) { const was = k === 'response_due' ? dayStr(o.response_due) : o[k]; if ((f[k] ?? null) !== (was ?? null)) { changes[k] = { from: was ?? null, to: f[k] ?? null }; set[k] = f[k]; } }
          if (Object.keys(set).length && !str(b.reason, 1000)) throw new HttpErr(400, 'Give the reason for changing the observation.');
          if (Object.keys(set).length && locked) throw new HttpErr(409, 'The compliance report is past draft: re-open it to change observations.');
        }
        const RESP = ['root_cause', 'correction', 'corrective', 'preventive', 'evidence'];
        if (RESP.some((k) => k in b) || 'tcd' in b || 'owner' in b) { // the compliance report's answer
          if (locked) throw new HttpErr(409, `The compliance report is ${rep.status}: re-open it to change the answers.`);
          for (const k of RESP) if (k in b) { const v = str(b[k], 6000); if (v !== o[k]) { changes[k] = { from: o[k], to: v }; set[k] = v; } }
          if ('tcd' in b) { const v = date(b.tcd, 'Target completion date'); if (v !== dayStr(o.tcd)) { changes.tcd = { from: dayStr(o.tcd), to: v }; set.tcd = v; } }
          if ('owner' in b) { const w = await cleanOwner(b.owner, o); if (w.owner_name !== o.owner_name || w.owner_id !== o.owner_id) { changes.owner = { from: o.owner_name, to: w.owner_name }; Object.assign(set, w); } }
          const ai = b.ai_draft === true; if (ai !== o.ai_draft && Object.keys(set).length) { set.ai_draft = ai; if (ai) changes['AI draft'] = 'filled from the AI suggestion'; }
        }
        if (!Object.keys(set).length) return { ok: true, unchanged: true };
        await tx`update ext_observations set ${tx(set)}, updated_at = now(), updated_by = ${u.name} where id = ${oid}`;
        await trail(tx, u, id, 'observation updated', { observation: o.no, ...(b.reason ? { reason: str(b.reason, 1000) } : {}), changes });
        return { ok: true };
      }
      if (sub === 'report' && m === 'POST') {
        const obs = await tx`select * from ext_observations where audit_id = ${id} order by no`;
        const st = rep.status; const who = { id: u.id, name: u.name, at: new Date().toISOString() };
        if (b.action === 'review') {
          if (st !== 'draft') throw new HttpErr(409, `The report is ${st} already.`);
          if (!obs.length) throw new HttpErr(400, 'Add the observations first.');
          const missing = obs.filter((o) => !o.root_cause || !o.corrective || !o.tcd || !o.owner_name).map((o) => o.no);
          if (missing.length) throw new HttpErr(400, `Fill root cause, corrective action, TCD and owner for observation ${missing.join(', ')} first.`);
          const ai = obs.filter((o) => o.ai_draft).map((o) => o.no);
          if (ai.length) throw new HttpErr(400, `Observation ${ai.join(', ')}: the AI draft is not checked yet. Read it, edit it and press "Mark as checked".`);
          await tx`update ext_audits set report = ${sql.json({ status: 'reviewed', reviewed: who })}, updated_at = now(), updated_by = ${u.name} where id = ${id}`;
          await trail(tx, u, id, 'compliance report reviewed', { observations: obs.length });
          return { ok: true };
        }
        if (b.action === 'approve') {
          if (st !== 'reviewed') throw new HttpErr(409, 'The report must be reviewed before it is approved.');
          if (rep.reviewed?.id === u.id) throw new HttpErr(403, 'You reviewed this report: another person approves it.');
          const meaning = 'Approved: this compliance report is correct and complete.';
          await tx`update ext_audits set report = ${sql.json({ ...rep, status: 'approved', approved: { ...who, meaning } })}, updated_at = now(), updated_by = ${u.name} where id = ${id}`;
          await trail(tx, u, id, 'compliance report approved (signed)', { meaning, signed_by: u.name });
          return { ok: true };
        }
        if (b.action === 'submit') {
          if (st !== 'approved') throw new HttpErr(409, 'Only an approved report is submitted.');
          const d = date(b.date, 'Submitted on') || today();
          if (d > today()) throw new HttpErr(400, 'The submission date cannot be in the future.');
          if (d < rep.approved.at.slice(0, 10)) throw new HttpErr(400, 'The report cannot be submitted before it was approved.');
          await tx`update ext_audits set report = ${sql.json({ ...rep, status: 'submitted', submitted: { date: d, note: str(b.note, 1000), ...who } })}, updated_at = now(), updated_by = ${u.name} where id = ${id}`;
          await trail(tx, u, id, 'compliance report submitted', { date: d, ...(b.note ? { note: str(b.note, 1000) } : {}) });
          return { ok: true };
        }
        if (b.action === 'reopen') {
          if (st === 'draft') throw new HttpErr(409, 'The report is a draft already.');
          if (a.status === 'closed') throw new HttpErr(409, 'This external audit is closed.');
          const reason = str(b.reason, 1000); if (!reason) throw new HttpErr(400, 'Give the reason for re-opening the report.');
          await tx`update ext_audits set report = ${sql.json({ status: 'draft', reopened: { ...who, reason, was: st } })}, updated_at = now(), updated_by = ${u.name} where id = ${id}`;
          await trail(tx, u, id, 'compliance report re-opened', { reason, was: st });
          return { ok: true };
        }
        if (b.action === 'close') {
          if (a.status === 'closed') throw new HttpErr(409, 'Already closed.');
          if (st !== 'submitted') throw new HttpErr(409, 'Submit the compliance report first.');
          const open = obs.filter((o) => o.status !== 'closed').map((o) => o.no);
          if (open.length) throw new HttpErr(409, `Observation ${open.join(', ')} still open: close each with its evidence first.`);
          await tx`update ext_audits set status = 'closed', updated_at = now(), updated_by = ${u.name} where id = ${id}`;
          await trail(tx, u, id, 'external audit closed', {});
          return { ok: true };
        }
        throw new HttpErr(400, 'Unknown action');
      }
      if (sub === 'capas' && m === 'POST') { // "Send CAPAs to QMS": one QMS CAPA per observation with a corrective or preventive action
        if (!['approved', 'submitted'].includes(rep.status)) throw new HttpErr(409, 'Approve the compliance report first; then its CAPAs go to QMS.');
        if (!links?.linked('qms')) throw new HttpErr(409, 'QMS is not connected to CLEAR: keep the owner and TCD here. Ask your administrator to link QMS.');
        const obs = await tx`select * from ext_observations where audit_id = ${id} and status = 'open' and (corrective <> '' or preventive <> '') order by no`;
        const sends = new Map((await sendsOf(tx, obs.map((o) => o.id))).map((s) => [Number(s.obs_id), s]));
        const q = await qmsCapas(links, [...sends.values()].map((s) => s.ref), ConnectionOff);
        if (q.off) throw new HttpErr(503, q.off);
        const todo = obs.filter((o) => { const s = sends.get(Number(o.id)); return !s || q.map.get(s.ref)?.status === 'cancelled'; });
        const [{ n: n0 }] = await tx`select count(*)::int as n from ext_capa_sends s join ext_observations o on o.id = s.obs_id where o.audit_id = ${id}`; let n = n0;
        const urlA = productsHost ? `https://audit.${productsHost}/#/external/${id}` : '';
        for (const o of todo) {
          const w = capaWords(a, o); const ref = `CLEAR-${9000000 + id}-${++n}`; const attempt = (sends.get(Number(o.id))?.attempt || 0) + 1;
          await tx`insert into ext_capa_sends (obs_id, attempt, ref, audit_name, site, audit_url, point_title, area, finding, grade, condition, observation, evidence, risks, clauses, sent_by_id, sent_by)
            values (${o.id}, ${attempt}, ${ref}, ${w.audit_name}, ${siteName || ''}, ${urlA}, ${w.point_title}, ${w.area}, ${w.finding}, ${o.classification}, '', ${w.observation}, ${w.evidence},
              ${sql.json(w.risks)}, ${w.clauses}, ${u.id}, ${u.name})`;
          await trail(tx, u, id, 'CAPA sent to QMS', { observation: o.no, reference: ref, ...(attempt > 1 ? { 'sent again': 'the QMS CAPA was cancelled' } : {}) });
        }
        return { ok: true, sent: todo.length };
      }
      throw new HttpErr(404, 'Not found');
    });
    return out;
  };
}
