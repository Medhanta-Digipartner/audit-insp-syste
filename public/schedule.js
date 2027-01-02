// Internal audit schedule (owner 27 Dec 2026, D58): "a calendar view of audit schedules: when which department will be
// audited and who will audit (lead auditor responsible for it), and it can be changed". Month calendar (default), year
// coverage grid (departments x months; gaps = not planned / not audited in 12 months) and a list. The HoD plans, changes
// (reason required, history kept) and makes the template from an entry; everyone in CLEAR sees it. All text via h().
import { h, add, call, ME, qa } from './app.js';
import { pageHead, taskCards, pill, tell, listRow, section } from './ui.js';
import { fmtDay, fmtWhen, fmtAny } from './clock.js';
import { replay } from './kit.js';
import { visibleAt } from './timeline.js'; // D64: the year grid replays the programme month by month

const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
const DOW = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];
export const STAGE = { planned: ['Planned', 'muted', '○'], template: ['Template made', 'info', '◐'], in_progress: ['In progress', 'warn', '●'], closed: ['Closed', 'ok', '✓'], cancelled: ['Cancelled', 'muted', '–'] };
const st = { mode: 'month', year: null, month: null, filter: 'all' }; // remembered while the page is open
export { fmtDay } from './clock.js'; // plant-time dates, one style everywhere (D62)
const initials = (n) => (n || '?').split(/\s+/).filter(Boolean).slice(0, 2).map((w) => w[0].toUpperCase()).join('');
const QTONE = { qualified: 'ok', due: 'warn', expired: 'bad', not_qualified: 'bad', unknown: 'muted' };
export const qualPill = (q) => (q ? pill(q.status_text, QTONE[q.status] || 'muted') : null);
export const stagePill = (e) => (e.overdue ? pill('Overdue', 'bad') : pill(STAGE[e.stage][0], STAGE[e.stage][1]));

// ---------- a small modal (same look as ui.js dialogs) with any content; returns { close, box } ----------
export function modal(title, ...kids) {
  const prev = document.activeElement;
  const box = h('div', { class: 'dlg dlg-wide', role: 'dialog', 'aria-modal': 'true', 'aria-label': title }, h('h2', { class: 'dlg-t' }, title), kids);
  const back = h('div', { class: 'dlg-back' }, box);
  const key = (e) => { if (e.key === 'Escape') { e.preventDefault(); close(); } };
  // D62: a route change (hash navigation, back button) closes it: it is never left over the next page
  const close = () => { if (!back.isConnected) return; back.remove(); document.removeEventListener('keydown', key, true); window.removeEventListener('hashchange', close); prev?.focus?.(); };
  back.addEventListener('mousedown', (e) => { if (e.target === back) close(); });
  document.addEventListener('keydown', key, true); window.addEventListener('hashchange', close); document.body.append(back);
  requestAnimationFrame(() => box.querySelector('input, select, textarea, button')?.focus());
  return { close, box };
}
const field = (label, input, required) => h('label', { class: 'f' }, h('span', {}, label, required ? h('span', { class: 'req', 'aria-hidden': 'true' }, ' *') : null), input);

// department colours: soft tints with dark text of the same hue (every pair >= 4.5:1), stable by the department's place in the list
const DCOL = [['#f6ecd2', '#6b4f0f'], ['#fdf0d5', '#6e4400'], ['#e3efe0', '#2c5a27'], ['#e1ecf5', '#234a68'], ['#eee5f3', '#57306d'], ['#f9e0e4', '#85212f'], ['#dff0ed', '#1d5a53'], ['#efe9e1', '#56432f']];
const colOf = (deps, d) => { const i = Math.max(0, deps.indexOf(d)); return DCOL[i % DCOL.length]; };

export async function viewSchedule() {
  const $app = document.getElementById('app');
  const first = st.year == null; // the first view opens the plant's current month (server clock, IST)
  const S = await call('GET', '/api/schedule' + (first ? '' : '?year=' + st.year));
  if (first) { st.year = S.year; st.month = Number(S.today.slice(5, 7)) - 1; }
  const deps = S.departments; const all = S.entries; const live = all.filter((e) => e.stage !== 'cancelled');
  const reload = () => viewSchedule();
  const tip = (e) => `${e.department} · ${fmtDay(e.planned_date)} · lead auditor ${e.lead_name} · ${e.overdue ? 'Overdue' : STAGE[e.stage][0]}`;
  // year grid (D62): the row is the department, so a cell shows only the status sign (coloured) and the day; the full
  // detail is in the tooltip and a tap opens the details
  const ychip = (e) => {
    const k = e.overdue ? 'over' : e.stage;
    return h('button', { type: 'button', class: 'ychip ys-' + k, title: tip(e), 'aria-label': tip(e), onclick: () => details(e) },
      h('span', { class: 'ychip-i', 'aria-hidden': 'true' }, e.overdue ? '!' : STAGE[e.stage][2]), h('span', { class: 'ychip-d', 'aria-hidden': 'true' }, String(Number(e.planned_date.slice(8, 10)))));
  };
  const chip = (e) => {
    const [bg, fg] = colOf(deps, e.department);
    return h('button', { type: 'button', class: 'schip' + (e.overdue ? ' over' : '') + (e.stage === 'cancelled' ? ' cxl' : ''), style: `background:${bg};color:${fg};border-left-color:${fg}`,
      title: tip(e), onclick: () => details(e) },
    h('span', { class: 'schip-i', 'aria-hidden': 'true' }, e.overdue ? '!' : STAGE[e.stage][2]), h('span', { class: 'schip-t' }, `${e.department} · ${initials(e.lead_name)}`));
  };

  // ---------- details of one planned audit ----------
  async function details(e) {
    const hist = h('div', { class: 'small muted' }, 'Loading history…');
    const acts = [];
    if (S.can_manage && !['closed', 'cancelled'].includes(e.stage)) {
      if (!e.template_id) acts.push(h('a', { class: 'btn pri', href: '#/template/new?s=' + e.id, onclick: () => m.close() }, 'Make template'));
      if (e.stage !== 'in_progress') acts.push(h('button', { type: 'button', class: 'btn', onclick: () => { m.close(); edit(e); } }, 'Reschedule'));
      else acts.push(h('button', { type: 'button', class: 'btn', onclick: () => { m.close(); edit(e); } }, 'Change'));
      if (['planned', 'template'].includes(e.stage)) acts.push(h('button', { type: 'button', class: 'btn danger', onclick: () => { m.close(); cancel(e); } }, 'Cancel audit'));
    }
    if (e.template_id && (qa() || ME.role === 'lead')) acts.push(h('a', { class: 'btn', href: '#/template/' + e.template_id, onclick: () => m.close() }, 'Open template'));
    if (e.audit_id) acts.push(h('a', { class: 'btn', href: '#/audit/' + e.audit_id, onclick: () => m.close() }, 'Open audit'));
    const m = modal(`${e.department} – internal audit`,
      h('dl', { class: 'kv' }, h('dt', {}, 'Planned'), h('dd', {}, fmtDay(e.planned_date)),
        h('dt', {}, 'Lead auditor'), h('dd', {}, e.lead_name, ' ', qualPill(e.lead_qual)),
        h('dt', {}, 'Status'), h('dd', {}, stagePill(e), e.overdue ? h('span', { class: 'small muted' }, ` (${STAGE[e.stage][0].toLowerCase()})`) : null, e.closed_on ? h('span', { class: 'small muted' }, ' on ' + fmtDay(e.closed_on)) : null),
        e.template_name ? [h('dt', {}, 'Template'), h('dd', {}, e.template_name)] : null,
        e.note ? [h('dt', {}, 'Scope / note'), h('dd', {}, e.note)] : null,
        e.cancel_reason ? [h('dt', {}, 'Cancelled'), h('dd', {}, e.cancel_reason)] : null),
      e.lead_qual && e.lead_qual.status !== 'qualified' ? h('p', { class: 'notice small' }, 'Lead auditor qualification: ', e.lead_qual.reasons.join('; ') || e.lead_qual.status_text) : null,
      h('h3', { class: 'small-h' }, 'History'), hist,
      h('div', { class: 'dlg-b' }, h('button', { type: 'button', class: 'btn', onclick: () => m.close() }, 'Close'), acts));
    try {
      const rows = await call('GET', `/api/schedule/${e.id}/history`);
      hist.replaceChildren(h('ol', { class: 'hist' }, rows.map((r) => h('li', {}, h('b', {}, r.action), ' · ', fmtWhen(r.at), ' · ', r.user_name,
        h('div', { class: 'small muted' }, Object.entries(r.detail || {}).map(([k, v]) => `${k}: ${v && typeof v === 'object' ? `${fmtAny(v.from) ?? '—'} → ${fmtAny(v.to) ?? '—'}` : fmtAny(v)}`).join(' · '))))));
    } catch (x) { hist.textContent = x.message; }
  }

  // ---------- plan / reschedule ----------
  const leadSel = (cur) => h('select', { required: true }, h('option', { value: '', disabled: true, selected: !cur }, S.leads.length ? 'Choose the lead auditor…' : 'No lead auditor yet (give someone the Lead auditor right)'),
    S.leads.map((p) => h('option', { value: p.id, selected: p.id === cur, disabled: !!p.qual?.block && p.id !== cur },
      p.name + (p.qual ? ` – ${p.qual.block ? 'never qualified' : p.qual.status_text}` : ''))));
  function form(e) {
    const isNew = !e; const err = h('div', { class: 'err small', role: 'alert' });
    const dep = h('select', { required: true, disabled: !isNew }, h('option', { value: '', disabled: true, selected: isNew }, deps.length ? 'Choose the department…' : 'No departments yet: add them on the Team page'),
      deps.map((d) => h('option', { value: d, selected: e?.department === d }, d)));
    const day = h('input', { type: 'date', value: e?.planned_date || `${st.year}-${String((st.month ?? 0) + 1).padStart(2, '0')}-15`, required: true });
    const lead = leadSel(e?.lead_id); const note = h('input', { type: 'text', value: e?.note || '', maxlength: 500, placeholder: 'e.g. focus on cleaning validation and line clearance' });
    const reason = h('textarea', { rows: 2, placeholder: 'Why is it changed?' });
    const warnLine = h('p', { class: 'notice small', hidden: true });
    const showQ = () => { const p = S.leads.find((x) => x.id === lead.value); const q = p?.qual; warnLine.hidden = !q || q.status === 'qualified';
      warnLine.textContent = q && q.status !== 'qualified' ? `${p.name}: ${q.status_text}${q.reasons.length ? ' – ' + q.reasons.join('; ') : ''}${q.block ? '. Never qualified: cannot lead an audit.' : ''}` : ''; };
    lead.addEventListener('change', showQ); showQ();
    const save = h('button', { type: 'button', class: 'btn pri', onclick: async () => {
      err.textContent = '';
      try {
        const r = isNew ? await call('POST', '/api/schedule', { department: dep.value, planned_date: day.value, lead: lead.value, note: note.value })
          : await call('PUT', '/api/schedule/' + e.id, { planned_date: day.value, lead: lead.value, note: note.value, reason: reason.value });
        m.close(); const d = new Date(day.value + 'T00:00:00'); st.year = d.getFullYear(); st.month = d.getMonth();
        await reload(); if (r.warning) tell('Saved. Please note: ' + r.warning, { title: 'Lead auditor qualification' });
      } catch (x) { err.textContent = x.message; }
    } }, isNew ? 'Plan audit' : 'Save change');
    const m = modal(isNew ? 'Plan an internal audit' : `Change: ${e.department}`,
      h('div', { class: 'fieldgrid one' }, field('Department', dep, true), field('Planned date', day, true), field('Lead auditor (responsible)', lead, true), field('Scope / note', note),
        isNew ? null : field('Reason for the change', reason, true)), warnLine, err,
      h('div', { class: 'dlg-b' }, h('button', { type: 'button', class: 'btn', onclick: () => m.close() }, 'Cancel'), save));
  }
  const edit = (e) => form(e);
  function cancel(e) {
    const reason = h('textarea', { rows: 2, placeholder: 'Why is this audit not done as planned?' }); const err = h('div', { class: 'err small', role: 'alert' });
    const m = modal(`Cancel the planned audit of ${e.department}?`, h('p', { class: 'small muted' }, `Planned ${fmtDay(e.planned_date)}, lead auditor ${e.lead_name}. The entry stays in the history.`), field('Reason', reason, true), err,
      h('div', { class: 'dlg-b' }, h('button', { type: 'button', class: 'btn', onclick: () => m.close() }, 'Keep it'), h('button', { type: 'button', class: 'btn dangerpri', onclick: async () => {
        try { await call('POST', `/api/schedule/${e.id}/cancel`, { reason: reason.value }); m.close(); reload(); } catch (x) { err.textContent = x.message; } } }, 'Cancel audit')));
  }

  // ---------- views ----------
  const notPlanned = S.coverage.filter((c) => !c.planned);
  const notAudited = S.coverage.filter((c) => !c.audited_12m);
  const mine = ME.role === 'lead' ? live.filter((e) => e.lead_id === ME.id && !['closed'].includes(e.stage)).length : null;
  const setMode = (x) => { st.mode = x; reload(); };
  const seg = h('div', { class: 'seg', role: 'tablist', 'aria-label': 'Schedule view' }, [['month', 'Month'], ['year', 'Year'], ['list', 'List']].map(([k, l]) =>
    h('button', { type: 'button', role: 'tab', 'aria-selected': String(st.mode === k), class: st.mode === k ? 'on' : '', onclick: () => setMode(k) }, l)));
  const go = (dm) => { let y = st.year, mo = st.month + dm; if (st.mode !== 'month') { y += dm; mo = st.month; } if (mo < 0) { mo = 11; y--; } if (mo > 11) { mo = 0; y++; } st.year = y; st.month = mo; reload(); };
  const label = st.mode === 'month' ? `${MONTHS[st.month]} ${st.year}` : String(st.year);
  const nav = h('div', { class: 'pnav' }, h('button', { type: 'button', class: 'btn sm', 'aria-label': 'Previous', onclick: () => go(-1) }, '‹'), h('b', { class: 'pnav-l' }, label),
    h('button', { type: 'button', class: 'btn sm', 'aria-label': 'Next', onclick: () => go(1) }, '›'),
    h('button', { type: 'button', class: 'btn sm ghost', onclick: () => { st.year = Number(S.today.slice(0, 4)); st.month = Number(S.today.slice(5, 7)) - 1; reload(); } }, 'Today'));
  let body;
  if (st.mode === 'month') {
    const first = new Date(Date.UTC(st.year, st.month, 1)); const lead0 = (first.getUTCDay() + 6) % 7; const days = new Date(Date.UTC(st.year, st.month + 1, 0)).getUTCDate();
    const cells = [];
    for (let i = 0; i < lead0; i++) cells.push(h('div', { class: 'cday out', 'aria-hidden': 'true' }));
    const inMonth = all.filter((e) => Number(e.planned_date.slice(5, 7)) - 1 === st.month);
    for (let d = 1; d <= days; d++) {
      const ds = `${st.year}-${String(st.month + 1).padStart(2, '0')}-${String(d).padStart(2, '0')}`; const es = inMonth.filter((e) => e.planned_date === ds);
      const wk = (lead0 + d - 1) % 7 >= 5;
      cells.push(h('div', { class: 'cday' + (ds === S.today ? ' today' : '') + (wk ? ' wkend' : '') + (es.length ? ' has' : ''), ...(ds === S.today ? { 'aria-current': 'date' } : {}) },
        h('span', { class: 'cnum' }, String(d), ds === S.today ? h('span', { class: 'ctoday' }, 'Today') : null), es.map((e) => chip(e))));
    }
    while (cells.length % 7) cells.push(h('div', { class: 'cday out', 'aria-hidden': 'true' }));
    const listM = inMonth.length ? inMonth.map((e) => row(e)) : [];
    body = [h('div', { class: 'cal', role: 'grid', 'aria-label': `${MONTHS[st.month]} ${st.year}` }, DOW.map((x) => h('div', { class: 'cdow', role: 'columnheader' }, x)), cells),
      section(`Planned in ${MONTHS[st.month]}`, inMonth.length, listM, S.can_manage ? 'Nothing planned this month. Press "+ Plan an audit".' : 'Nothing planned this month.')];
  } else if (st.mode === 'year') {
    const head = h('tr', {}, h('th', { scope: 'col', class: 'ydep' }, 'Department'), MONTHS.map((mn, i) => h('th', { scope: 'col' }, h('button', { type: 'button', class: 'ymon', title: `Open ${mn}`, onclick: () => { st.mode = 'month'; st.month = i; reload(); } }, mn.slice(0, 3)))), h('th', { scope: 'col' }, 'Coverage'));
    const rows = deps.map((d) => {
      const c = S.coverage.find((x) => x.department === d);
      return h('tr', {}, h('th', { scope: 'row', class: 'ydep' }, h('span', { 'data-peek': 'dept:' + d, tabindex: '0' }, d)), MONTHS.map((mn, i) => {
        const es = all.filter((e) => e.department === d && Number(e.planned_date.slice(5, 7)) - 1 === i);
        return h('td', { class: 'ycell' + (Number(S.today.slice(5, 7)) - 1 === i && Number(S.today.slice(0, 4)) === st.year ? ' ynow' : ''), 'data-label': mn }, es.length ? h('div', { class: 'ychips' }, es.map((e) => ychip(e))) : null);
      }), h('td', { class: 'ycov', 'data-label': 'Coverage' }, c.planned ? pill(`${c.planned} planned`, 'info') : pill('Not planned this year', 'bad'), ' ',
        c.audited_12m ? pill('Audited ' + fmtDay(c.last_closed), 'ok') : pill('Not audited in 12 months', 'warn')));
    });
    // D64 replay: the year's plan fills in month by month (real entries, by planned date), then rests on the full grid
    const grid = h('div', { class: 'ywrap' });
    const rp = replay({ label: 'Replay of the ' + st.year + ' programme', frames: MONTHS,
      draw: (k) => { grid.classList.toggle('rp-on', k < 12); for (const c of grid.querySelectorAll('td.ycell')) { const m = MONTHS.indexOf(c.dataset.label); c.classList.toggle('rp-hide', !visibleAt(m, k)); c.classList.toggle('rp-now', m === k - 1 && k < 12); } },
      caption: (k) => { if (k >= 12) return `${st.year}: ${live.length} planned · ${live.filter((e) => e.stage === 'closed').length} closed · ${notPlanned.length} department${notPlanned.length === 1 ? '' : 's'} not planned`;
        if (k === 0) return `${st.year}: before January`; const es = all.filter((e) => Number(e.planned_date.slice(0, 4)) === st.year && Number(e.planned_date.slice(5, 7)) === k && e.stage !== 'cancelled');
        return `${MONTHS[k - 1]}: ${es.length ? es.map((e) => `${e.department} ${Number(e.planned_date.slice(8, 10))} ${MONTHS[k - 1].slice(0, 3)} (${e.overdue ? 'overdue' : STAGE[e.stage][0].toLowerCase()})`).join(' · ') : 'nothing planned'}`; } });
    body = [rp, add(grid, h('table', { class: 'ygrid' }, h('colgroup', {}, h('col', { class: 'ydc' }), MONTHS.map(() => h('col', {})), h('col', { class: 'ycc' })), h('thead', {}, head), h('tbody', {}, rows.length ? rows : h('tr', {}, h('td', { colspan: 14, class: 'muted' }, 'No departments yet: add them on the Team page.')))))];
  } else {
    const F = { all: () => true, open: (e) => !['closed', 'cancelled'].includes(e.stage), overdue: (e) => e.overdue, closed: (e) => e.stage === 'closed', cancelled: (e) => e.stage === 'cancelled' };
    const fl = h('div', { class: 'chips' }, [['all', 'All'], ['open', 'Open'], ['overdue', 'Overdue'], ['closed', 'Closed'], ['cancelled', 'Cancelled']].map(([k, l]) =>
      h('button', { type: 'button', class: 'chip' + (st.filter === k ? ' on' : ''), 'aria-pressed': String(st.filter === k), onclick: () => { st.filter = k; reload(); } }, `${l} (${all.filter(F[k]).length})`)));
    const list = all.filter(F[st.filter]);
    body = [fl, section(`Planned audits ${st.year}`, list.length, list.map((e) => row(e)), 'None.')];
  }
  function row(e) {
    const [bg, fg] = colOf(deps, e.department);
    return listRow({ title: h('span', { 'data-peek': 'dept:' + e.department, tabindex: '0' }, e.department), tone: e.overdue ? 'todo' : '', badges: [stagePill(e), qualPill(e.lead_qual && e.lead_qual.status !== 'qualified' ? e.lead_qual : null)],
      lines: [h('div', { class: 'small muted' }, h('span', { class: 'dot', style: `background:${fg}`, 'aria-hidden': 'true' }), ` ${fmtDay(e.planned_date)} · lead auditor `, h('span', { 'data-peek': 'auditor:' + e.lead_id, class: 'pk-name' }, e.lead_name), e.note ? ' · ' + e.note : '', e.closed_on ? ' · closed ' + fmtDay(e.closed_on) : '')],
      actions: [h('button', { type: 'button', class: 'btn sm' + (S.can_manage && e.stage === 'planned' ? ' pri' : ''), style: `--dc:${bg}`, onclick: () => details(e) }, S.can_manage && e.stage === 'planned' ? 'Open' : 'Details')] });
  }
  const olderOver = S.older_open.filter((e) => e.overdue); // D62: only earlier-year entries really overdue (date before today)
  const older = olderOver.length ? h('div', { class: 'panel warnbox' }, h('b', {}, `${olderOver.length} planned audit${olderOver.length > 1 ? 's' : ''} from earlier years overdue`),
    h('div', { class: 'list' }, olderOver.map((e) => row(e)))) : null;
  const legend = h('div', { class: 'slegend small muted' + (st.mode === 'year' ? ' ylegend' : '') }, Object.entries(STAGE).map(([k, [l, , i]]) => h('span', {}, h('b', { class: 'ys-' + k, 'aria-hidden': 'true' }, i), ' ', l)), h('span', {}, h('b', { class: 'over-i ys-over', 'aria-hidden': 'true' }, '!'), ' Overdue'));
  add($app.replaceChildren() || $app,
    pageHead('Audit schedule', 'Internal audits planned per department: when, and which lead auditor is responsible. Every department at least once a year (self-inspection: EU GMP Chapter 9, Schedule M).',
      S.can_manage ? h('button', { type: 'button', class: 'btn pri', onclick: () => form(null) }, '+ Plan an audit') : null),
    taskCards([
      mine != null ? { n: mine, label: 'Planned audits you lead', hint: 'Lead auditor: you', tone: 'info', onclick: () => { st.mode = 'list'; st.filter = 'open'; reload(); } } : null,
      { n: live.length, label: `Planned in ${st.year}`, hint: `${live.filter((e) => e.stage === 'closed').length} closed`, tone: 'info', onclick: () => { st.mode = 'list'; st.filter = 'all'; reload(); } },
      { n: live.filter((e) => e.overdue).length + S.older_open.filter((e) => e.overdue).length, label: 'Overdue', hint: 'Planned date passed, audit not closed', tone: 'todo', onclick: () => { st.mode = 'list'; st.filter = 'overdue'; reload(); } },
      { n: notPlanned.length, label: 'Departments not planned', hint: notPlanned.length ? notPlanned.map((c) => c.department).join(', ') : `Every department is planned in ${st.year}`, tone: 'todo', onclick: () => setMode('year') },
      { n: notAudited.length, label: 'Not audited in 12 months', hint: notAudited.length ? notAudited.map((c) => c.department).join(', ') : 'All departments covered', tone: 'todo', onclick: () => setMode('year') }]),
    older,
    h('div', { class: 'stool' }, seg, nav, legend),
    body);
}
