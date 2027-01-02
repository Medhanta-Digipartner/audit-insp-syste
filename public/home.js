// The home of each role (D64, owner 2 Jan 2027: a new home per role, "an impressive hero with the audit programme at a
// glance (upcoming audits this month, overdue, open findings by grade, responses due, coverage gaps), tasks first"). Reads
// only what the person may already read (the schedule: everyone in CLEAR; the gap list and external audits: only with
// those rights, ME.sections), through the same endpoints as the pages. The page's task cards and lists follow unchanged.
import { h, call, ME } from './app.js';
import { serverNow, fmtDay } from './clock.js';
import { hero, kpis, gradeBars, flowSteps, dataFlow } from './kit.js';

const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
const soft = (p) => p.catch(() => null); // a part the person may not read simply stays out
const hello = () => { const hh = new Date(serverNow().getTime() + 5.5 * 3600e3).getUTCHours(); return hh < 12 ? 'Good morning' : hh < 17 ? 'Good afternoon' : 'Good evening'; };
const first = () => String(ME?.name || ME?.login || '').split(/\s+/)[0] || '';
const plural = (n, one, many = one + 's') => `${n} ${n === 1 ? one : many}`;
const clip = (s, n = 90) => (s && s.length > n ? s.slice(0, n - 1) + '…' : s || '');

/** Everything the programme figures need, read in parallel. */
export async function programme() {
  const S = ME?.sections || {};
  const [sch, gaps, ext] = await Promise.all([ME?.role ? soft(call('GET', '/api/schedule')) : null, S.gaps ? soft(call('GET', '/api/gaps')) : null, S.external ? soft(call('GET', '/api/external')) : null]);
  const out = { sch, gaps, ext };
  if (sch) {
    const live = sch.entries.filter((e) => e.stage !== 'cancelled'); const mo = Number(sch.today.slice(5, 7)) - 1; const yr = Number(sch.today.slice(0, 4));
    out.month = { name: MONTHS[mo], list: live.filter((e) => Number(e.planned_date.slice(5, 7)) - 1 === mo && Number(e.planned_date.slice(0, 4)) === yr) };
    out.overdue = [...live.filter((e) => e.overdue), ...(sch.older_open || []).filter((e) => e.overdue)].sort((a, b) => (a.planned_date < b.planned_date ? -1 : 1));
    out.notPlanned = sch.coverage.filter((c) => !c.planned); out.notAudited = sch.coverage.filter((c) => !c.audited_12m);
    out.gapDepts = [...new Set([...out.notPlanned, ...out.notAudited].map((c) => c.department))];
    out.next = live.filter((e) => e.planned_date >= sch.today && !['closed'].includes(e.stage)).sort((a, b) => (a.planned_date < b.planned_date ? -1 : 1))[0] || null;
  }
  if (gaps) {
    const open = gaps.items.filter((x) => x.status === 'open' && x.source !== 'vendor');
    out.grades = { critical: 0, major: 0, minor: 0, other: 0 }; for (const x of open) out.grades[x.classification] = (out.grades[x.classification] || 0) + 1;
    out.openGaps = open; out.worst = [...open].sort((a, b) => ['critical', 'major', 'minor', 'other'].indexOf(a.classification) - ['critical', 'major', 'minor', 'other'].indexOf(b.classification) || Number(b.overdue) - Number(a.overdue))[0] || null;
    out.capa = gaps.items.find((x) => x.status === 'open' && x.capa?.qms_number) || null;
    out.supplierWaiting = gaps.items.filter((x) => x.source === 'vendor' && x.status === 'open' && x.capa?.state !== 'open').length;
  }
  if (ext) {
    out.responses = ext.audits.filter((a) => a.status === 'open' && a.report?.status !== 'submitted' && a.response_due).sort((a, b) => (a.response_due < b.response_due ? -1 : 1));
  }
  return out;
}

/** The hero + the programme figures for this role. todo = the role's own open tasks; cards = extra hero cards. */
export function homeTop(P, { todo = 0, todoText = [], actions = [], cards = [], accent = '' } = {}) {
  const kicker = { qa: 'Medhanta CLEAR · Audit programme', lead: 'Medhanta CLEAR · Lead auditor', approver: 'Medhanta CLEAR · Final approval', viewer: 'Medhanta CLEAR · Read only' }[ME.role] || 'Medhanta CLEAR · Audit team';
  const bullets = [...todoText];
  if (P.month) bullets.push([plural(P.month.list.length, 'audit') + ' planned', `in ${P.month.name}${P.month.list.length ? ': ' + P.month.list.slice(0, 3).map((e) => `${e.department} ${fmtDay(e.planned_date).replace(/ \d{4}$/, '')}`).join(', ') : ''}`]);
  if (P.overdue?.length) bullets.push([plural(P.overdue.length, 'planned audit') + ' overdue', `oldest: ${P.overdue[0].department}, ${fmtDay(P.overdue[0].planned_date)}`]);
  if (P.grades) { const n = Object.values(P.grades).reduce((a, b) => a + b, 0); if (n) bullets.push([plural(n, 'open finding'), `${P.grades.critical} critical · ${P.grades.major} major · ${P.grades.minor} minor`]); }
  const hcards = [...cards];
  if (P.next) hcards.push({ kind: 'Schedule · ' + fmtDay(P.next.planned_date), code: P.next.department, text: 'Lead auditor ' + P.next.lead_name + (P.next.note ? ' · ' + clip(P.next.note, 50) : ''), tag: P.next.stage === 'template' ? 'Template made' : P.next.stage === 'in_progress' ? 'In progress' : 'Planned', tone: 'teal', href: '#/schedule', peek: 'dept:' + P.next.department });
  if (P.worst) hcards.push({ kind: 'Finding · ' + ({ critical: 'Critical', major: 'Major', minor: 'Minor' }[P.worst.classification] || 'Other'), code: clip(P.worst.audit, 38), text: clip(P.worst.text, 80), tag: P.worst.overdue ? 'Overdue' : 'Open', tone: P.worst.classification === 'critical' ? 'bad' : 'warn', href: P.worst.link });
  if (P.capa) hcards.push({ kind: 'ASSURE · CAPA', code: P.capa.capa.qms_number, text: [P.capa.capa.owner_text || P.capa.capa.owner, P.capa.capa.tcd && 'TCD ' + fmtDay(P.capa.capa.tcd)].filter(Boolean).join(' · ') || P.capa.capa.qms_status, tag: P.capa.capa.qms_status || 'In ASSURE', tone: 'plum', href: P.capa.link });
  const top = hero({
    kicker, hello: `${hello()}, ${first()}.`, accent: accent || (todo ? `${plural(todo, 'thing needs', 'things need')} you.` : 'Nothing waits for you right now.'),
    lead: ME.role === 'qa' ? 'Plan the year, follow every audit to closing and see each gap with its CAPA, owner and target date.' : ME.role === 'lead' ? 'Set the points of your templates, assign your team and start the audit.'
      : ME.role === 'approver' ? 'Decide on the audits whose points are all re-verified; their CAPAs go to ASSURE.' : ME.role === 'viewer' ? 'The results of every closed audit: summary, report and exports.' : 'Answer, verify and re-verify your audit points, on the floor or at the desk.',
    bullets: bullets.slice(0, 4), actions, cards: hcards.slice(0, 3), cardsLabel: 'Records in focus',
    foot: 'One programme, one login: the schedule, the audits, their findings and the CAPAs in ASSURE tell the same story.',
  });
  const K = [];
  if (P.month) K.push({ label: `Planned in ${P.month.name}`, n: P.month.list.length, sub: `${P.month.list.filter((e) => e.stage === 'closed').length} closed · ${P.month.list.filter((e) => e.stage === 'in_progress').length} in progress`, icon: 'calendar', tone: 'gold', href: '#/schedule', tip: 'Internal audits planned this month (plant time). Opens the schedule.' });
  if (P.overdue) K.push({ label: 'Overdue audits', n: P.overdue.length, sub: P.overdue.length ? P.overdue.slice(0, 2).map((e) => e.department).join(', ') : 'none: every planned audit is on time', icon: 'alert', tone: P.overdue.length ? 'bad' : 'ok', href: '#/schedule', tip: 'Planned date passed and the audit is not closed.' });
  if (P.grades) K.push({ label: 'Open findings by grade', body: gradeBars(P.grades), icon: 'flag', tone: 'warn', href: '#/gaps', tip: 'Not-met points of closed internal audits and external observations that are still open. Opens the gap assessment.' });
  if (P.responses) K.push({ label: 'Responses due', n: P.responses.length + (P.supplierWaiting || 0), sub: P.responses.length ? `next: ${clip(P.responses[0].title, 30)}, ${fmtDay(P.responses[0].response_due)}` : P.supplierWaiting ? `${P.supplierWaiting} waiting for suppliers` : 'no answer due', icon: 'reply', tone: P.responses.length ? 'warn' : 'ok', href: '#/external', tip: 'External audits whose compliance report is not submitted yet, and supplier responses still open.' });
  if (P.gapDepts) K.push({ label: 'Coverage gaps', n: P.gapDepts.length, sub: P.gapDepts.length ? clip(P.gapDepts.join(', '), 60) : 'every department covered', icon: 'grid', tone: P.gapDepts.length ? 'warn' : 'ok', href: '#/schedule', tip: 'Departments not planned this year or not audited in the last 12 months (EU GMP Chapter 9, Schedule M).' });
  return [top, K.length ? kpis(K) : null].filter(Boolean);
}

/** The step diagram of an internal audit with the numbers at each step now (schedule + audits the person sees). */
export function internalFlow(P, audits) {
  const live = P.sch ? P.sch.entries.filter((e) => e.stage !== 'cancelled' && Number(e.planned_date.slice(0, 4)) === Number(P.sch.today.slice(0, 4))) : [];
  const open = audits.filter((a) => a.status === 'open' && a.flow !== false);
  const ready = (a) => a.ready ?? (a.total > 0 && a.fs?.reverified === a.total);
  return flowSteps('How an internal audit runs', [
    { label: 'Planned', n: P.sch ? live.filter((e) => e.stage === 'planned').length : null, tip: 'The HoD planned the department, the date and the responsible lead auditor on the schedule.' },
    { label: 'Template made', n: P.sch ? live.filter((e) => e.stage === 'template').length : null, tip: 'The HoD made the template shell; the lead auditor sets its points and finalises it (that creates the audit).' },
    { label: 'Team assigned', n: open.filter((a) => a.planned).length, tip: 'The lead auditor assigns the auditor, verifier and re-verifier of each area, then presses Start.' },
    { label: 'Being audited', n: open.filter((a) => !a.planned && !ready(a)).length, tip: 'The team answers each point on the floor; the verifier and re-verifier check every answer.' },
    { label: 'Ready for closing', n: open.filter(ready).length, tip: 'Every point is re-verified: the final approver reviews the closing summary and decides.' },
    { label: 'Closed · CAPAs to ASSURE', n: audits.filter((a) => a.status === 'closed').length, tip: 'The audit is closed; each finding\u2019s CAPA request goes to ASSURE, whose owner and TCD then show here.' }],
  { note: 'audits at each step now' });
}

/** What CLEAR reads from the other Medhanta products (pulls, with a link to the source page) and what it sends (pushes). */
export function connections() {
  const L = ME?.links || {}; const host = /^[a-z0-9.-]+$/.test(ME?.products_host || '') ? ME.products_host : '';
  const at = (sub, path) => (host ? `https://${sub ? sub + '.' : ''}${host}/${path}` : null);
  return dataFlow([
    { dir: 'pull', key: 'core', name: 'Medhanta core', initials: 'MC', what: 'people and their CLEAR rights', href: at('', ''), tip: 'Open Medhanta core: people and rights (new tab)', status: L.identity ? 'ok' : 'off' },
    { dir: 'pull', key: 'master', name: 'Master data', initials: 'MD', what: 'rooms, equipment, products, suppliers', href: at('', ''), tip: 'Open Medhanta core: master data (new tab)', status: L.master_data ? 'ok' : 'off' },
    { dir: 'pull', key: 'qms', name: 'ASSURE', initials: 'AS', what: 'SOPs in force, CAPA owner and TCD, supplier approval', href: at('qms', '#page=list&kind=document'), tip: 'Open ASSURE: documents in force (new tab)', status: L.qms ? 'ok' : 'off' },
    { dir: 'pull', key: 'tide', name: 'TIDE', initials: 'TI', what: 'auditor training records', href: at('recruitment', '#training'), tip: 'Open TIDE: training records (new tab)', status: ME?.tide_linked ? 'ok' : 'off' },
    { dir: 'push', key: 'qms', name: 'ASSURE', initials: 'AS', what: 'CAPA requests of the findings', facts: 'sent when the findings are decided' },
    { dir: 'push', key: 'core', name: 'Other products', initials: '↗', what: 'audits, findings and the plan (report views)', facts: 'published read-only views' },
  ], { note: 'Pulls are read-only: CLEAR reads each product through its published report views and changes nothing there; each source opens in a new tab, where that product checks its own access. Pushes have no link: the CAPA requests are sent by a person\u2019s action here, and the audits, findings and plan are published as read-only views other products may read.' });
}
