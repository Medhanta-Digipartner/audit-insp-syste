// Gap assessment (owner 27 Dec 2026, D59): "a summary of gaps in our company through internal and external audits and
// CAPAs raised against them, and their tracking and owner". One read-only list the dashboard groups and counts:
//  - internal audits: every point of a CLOSED internal audit answered Not / Partially / Conditionally compliant (results
//    are final at closing; open audits stay need-to-know), its department (the area's auditee department, else the GMP
//    area), classification from its grade, CAPA from QMS by the CAPA CLEAR sent (capa_sends);
//    (an audit the HoD left out of the reports, e.g. a test audit, is skipped: D62);
//  - external audits: every observation, with its CAPA (QMS when sent, else the compliance report's owner and TCD; a QMS
//    CAPA not planned yet has no owner: "Being planned in QMS", D62);
//  - vendor audits (own tab): the observations given to suppliers after issue, the supplier's target date as TCD.
// Repeat gaps: internal + external gaps of different audits with the same department or GMP area and alike words.
import { sectionRights, qmsCapas, capaView, findRepeats, today, dayStr, leftOutAudits } from './external.js';

export function gapsApi(ctx) {
  const { sql, links, HttpErr, ConnectionOff, DATA, auditLines, assigneeOf, NOT_MET, lineTitle, AREA_NAMES, capaLink } = ctx;
  const gradeClass = (v) => (['critical', 'major'].includes(v.grade) ? v.grade : v.grade === 'other' ? 'other' : v.a === 'Not compliant' ? 'major' : 'minor');

  async function items() {
    const now = today(); const out = [];
    // internal audits (closed)
    // audits the HoD left out of the reports (test audits, D62) are skipped
    const skip = await leftOutAudits(sql);
    const audits = (await sql`select id, name, audit_date, config, answers, flow, updated from audits where flow is not null and status = 'closed' order by id`).filter((a) => !skip.has(Number(a.id)));
    const sends = await sql`select distinct on (audit_id, line_key) audit_id, line_key, ref, sent_at, sent_by from capa_sends order by audit_id, line_key, attempt desc`;
    const sendBy = new Map(sends.map((s) => [`${s.audit_id}|${s.line_key}`, s]));
    const extSends = await sql`select distinct on (s.obs_id) s.obs_id, s.ref, s.sent_at, s.sent_by from ext_capa_sends s order by s.obs_id, s.attempt desc`;
    const q = await qmsCapas(links, [...sends.map((s) => s.ref), ...extSends.map((s) => s.ref)], ConnectionOff);
    for (const a of audits) {
      const ans = a.answers || {}; const d = dayStr(a.updated);
      for (const l of auditLines(DATA, a.config)) {
        const v = ans[l.key]; if (!v || !NOT_MET.has(v.a)) continue;
        const s = sendBy.get(`${a.id}|${l.key}`); const qq = s ? q.map.get(s.ref) : null;
        const capa = capaView(s, qq, q.off, { owner: '', tcd: null, open: true }, capaLink, now);
        const dept = assigneeOf(a.flow, l)?.dept || '';
        out.push({ key: `I:${a.id}:${l.key}`, source: 'internal', audit_id: Number(a.id), audit: a.name, date: dayStr(a.audit_date) || d, dept: dept || AREA_NAMES[l.area] || l.area,
          area: l.area, topic: AREA_NAMES[l.area] || l.area, text: (lineTitle(l) + (v.note ? ' — ' + v.note : '')).slice(0, 1500), finding: v.a, classification: gradeClass(v),
          status: capa.state === 'closed' ? 'closed' : 'open', overdue: capa.overdue, capa, link: `#/closing/${a.id}` });
      }
    }
    // external audits
    const eo = await sql`select o.*, a.title, a.agency, a.date_from from ext_observations o join ext_audits a on a.id = o.audit_id order by a.date_from, o.no`;
    const eSend = new Map(extSends.map((s) => [Number(s.obs_id), s]));
    for (const o of eo) {
      const s = eSend.get(Number(o.id)); const capa = capaView(s, s ? q.map.get(s.ref) : null, q.off, { owner: o.owner_name, tcd: dayStr(o.tcd), open: o.status === 'open' }, capaLink, now);
      out.push({ key: `E:${o.id}`, source: 'external', audit_id: Number(o.audit_id), audit: `${o.title} (${o.agency})`, date: dayStr(o.date_from), dept: o.department || AREA_NAMES[o.area] || '',
        area: o.area, topic: AREA_NAMES[o.area] || 'Not classified', text: o.text.slice(0, 1500), finding: `Observation ${o.no}`, classification: o.classification,
        status: o.status, overdue: o.status === 'open' && capa.overdue, capa, link: `#/external/${o.audit_id}` });
    }
    const rep = findRepeats(out.map((x) => ({ key: x.key, group: x.source + x.audit_id, dept: x.dept, area: x.area, text: x.text, date: x.date, audit: x.audit, finding: x.finding })));
    for (const x of out) x.repeat = (rep.get(x.key) || []).map((y) => ({ audit: y.audit, finding: y.finding, date: y.date }));
    // vendor audits (issued or closed)
    const vo = await sql`select o.*, a.title, a.done_date, a.status as astatus, s.name as supplier from vendor_observations o join vendor_audits a on a.id = o.audit_id join suppliers s on s.id = a.supplier_id
      where a.status <> 'planned' order by a.done_date, o.no`;
    for (const o of vo) {
      const tcd = dayStr(o.supplier_tcd);
      const overdue = o.status === 'open' && ((o.review !== 'accepted' && o.response_due && dayStr(o.response_due) < now) || (o.review === 'accepted' && tcd && tcd < now));
      out.push({ key: `V:${o.id}`, source: 'vendor', audit_id: Number(o.audit_id), audit: o.title, date: dayStr(o.done_date), dept: o.supplier, area: '', topic: o.topic || 'Not classified',
        text: o.text.slice(0, 1500), finding: `Observation ${o.no}`, classification: o.classification, status: o.status, overdue,
        capa: { state: o.review === 'accepted' ? 'open' : 'unsent', owner: o.supplier, tcd, from_qms: false, overdue, supplier: true }, repeat: [], link: `#/vaudit/${o.audit_id}` });
    }
    return { items: out, qms: { linked: q.linked, off: q.off }, today: now };
  }

  return async function route(req, res, p, m, u) {
    if (!sectionRights(u).gaps) throw new HttpErr(403, 'Gap assessment is not part of your role.');
    if (p === '/api/gaps' && m === 'GET') return items();
    throw new HttpErr(404, 'Not found');
  };
}
