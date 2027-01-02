// External audit screens (owner 27 Dec 2026, D59): the list of external audits (regulators, customers, certification
// bodies), one audit with its observations and the compliance report per observation ("Draft with AI" = the same CAPA /
// risk expert as "Suggest risks and fixes"), the report steps draft -> reviewed -> approved (signed) -> submitted, "Send
// CAPAs to QMS" and the CAPA's owner, TCD, status and extensions from QMS; the print view of the compliance report.
// Also the small screen parts the Vendor audit and Gap assessment screens share. All text via textContent (h()).
import { h, call, ME } from './app.js';
import { fmtDay, fmtWhen, fmtAny } from './clock.js';
import { AREA_NAMES as AREA_NAMES_B } from './select.js';
import { pageHead, taskCards, section, listRow, pill, backLink, askConfirm, tell, askText, dialog, req, aiNotice } from './ui.js';
import { playOnView, flowSteps } from './kit.js'; // Black & Gold (D64)

// the page: nulls and lists are flattened by h() (replaceChildren would print them as text)
const $app = () => ({ replaceChildren: (...k) => document.getElementById('app').replaceChildren(h('div', { class: 'modb' }, ...k)) });
export const CLASS_LABEL = { critical: 'Critical', major: 'Major', minor: 'Minor', other: 'Other / recommendation' };
const CLASS_TONE = { critical: 'bad', major: 'warn', minor: 'info', other: 'muted' };
export const classPill = (c) => pill(CLASS_LABEL[c] || c, CLASS_TONE[c] || 'muted');
// dates in plant time, one style on every screen (D62): "5 Nov 2026", "27 Dec 2026, 16:36 IST"
export { fmtDay, fmtWhen } from './clock.js';
export const today = () => new Date(Date.now() + 5.5 * 3600e3).toISOString().slice(0, 10);
export const rights = () => ME?.sections || {};
// add n working days (Mon-Fri) to a date: a Form 483 response is due 15 working days after the close-out
export function workDays(d, n) { const x = new Date(d + 'T00:00:00Z'); let k = 0; while (k < n) { x.setUTCDate(x.getUTCDate() + 1); const w = x.getUTCDay(); if (w && w < 6) k++; } return x.toISOString().slice(0, 10); }
export const field = (label, input, { wide = false, required = false, hint = '' } = {}) => h('label', { class: 'f' + (wide ? ' wide' : '') }, h('span', {}, label, required ? req() : null), input, hint ? h('span', { class: 'small muted' }, hint) : null);
export const sel = (name, options, value, attrs = {}) => h('select', { name, ...attrs }, Object.entries(options).map(([v, l]) => h('option', { value: v, ...(v === (value ?? '') ? { selected: true } : {}) }, l)));
export const opts = (list, blank) => Object.fromEntries([...(blank != null ? [['', blank]] : []), ...list.map((x) => [x, x])]);
export const kv = (pairs) => h('dl', { class: 'kv' }, pairs.filter(([, v]) => v != null && v !== '' && !(Array.isArray(v) && !v.length)).map(([k, v]) => [h('dt', {}, k), h('dd', {}, v)]));
export const msgLine = () => h('span', { class: 'small', role: 'status', 'aria-live': 'polite' });
export const err = (box, e) => { box.className = 'err small'; box.textContent = e.message || String(e); };
export const ok = (box, t = 'Saved ✓') => { box.className = 'saved small'; box.textContent = t; };
// a row of steps (same look as the audit steps bar): labels, index of the current one, all done?
export function miniSteps(labels, at, done = false, tips = []) {
  return playOnView(h('ol', { class: 'steps modb-steps', 'aria-label': 'Where this is' }, labels.map((s, i) => {
    const st = i < at || (done && i === at) ? 'done' : i === at ? 'now' : 'todo';
    return h('li', { class: 'step-' + st, ...(tips[i] ? { tabindex: '0', 'data-tip': tips[i] } : {}), ...(st === 'now' ? { 'aria-current': 'step' } : {}) }, h('span', { class: 'step-n', 'aria-hidden': 'true' }, st === 'done' ? '✓' : String(i + 1)), h('span', { class: 'step-l' }, s),
      st === 'now' ? h('span', { class: 'step-next' }, 'Next') : null);
  })), 'li');
}
// the trail of one record, newest last, folded
export function trailBox(list) {
  const show = (x) => { const y = fmtAny(x); return typeof y === 'string' ? y : JSON.stringify(y); };
  const fmt = (d) => Object.entries(d || {}).map(([k, v]) => `${k}: ${typeof v === 'object' && v ? (v.from !== undefined ? `${show(v.from)} → ${show(v.to)}` : Object.entries(v).map(([a, b]) => `${a} (${typeof b === 'object' && b ? `${show(b.from ?? '')} → ${show(b.to ?? '')}` : show(b)})`).join('; ')) : show(v)}`).join(' · ');
  return h('details', { class: 'panel modb-trail noprint' }, h('summary', {}, `History (${list.length})`),
    h('ol', { class: 'modb-tl' }, list.map((t) => h('li', {}, h('b', {}, t.action), ' — ', t.by, ', ', fmtWhen(t.at), fmt(t.detail) ? h('div', { class: 'small muted' }, fmt(t.detail)) : null))));
}
/** Pick people from Medhanta (live search) or type a name when people are not linked. one = a single person. */
export function personPicker({ list = [], one = false, linked = true, onChange = () => {}, label = 'Find a person…', disabled = false }) {
  const box = h('div', { class: 'picker' }); const chips = h('span', { class: 'chips' }); const res = h('div', { class: 'pickres' });
  const inp = h('input', { type: 'search', placeholder: linked ? label : 'Type the name, then Enter', autocomplete: 'off', disabled, 'aria-label': label });
  const draw = () => chips.replaceChildren(...list.map((x, i) => h('span', { class: 'chip fixed', title: x.id ? 'from Medhanta' : 'typed' }, x.name,
    disabled ? null : h('button', { type: 'button', class: 'x', title: 'Remove', 'aria-label': 'Remove ' + x.name, onclick: () => { list.splice(i, 1); draw(); onChange(list); } }, '×'))));
  const put = (x) => { if (one) list.splice(0, list.length); if (!list.some((y) => (x.id ? y.id === x.id : y.name === x.name))) list.push(x); draw(); onChange(list); inp.value = ''; res.replaceChildren(); };
  let t = null;
  inp.addEventListener('input', () => {
    if (!linked) return; clearTimeout(t);
    t = setTimeout(async () => {
      try {
        const rows = await call('GET', '/api/external/people?q=' + encodeURIComponent(inp.value.trim()));
        res.replaceChildren(...(rows.length ? rows.slice(0, 12).map((r) => h('button', { type: 'button', class: 'btn sm', onclick: () => put(r) }, r.name)) : [h('span', { class: 'small muted' }, 'Nothing found.')]));
      } catch (e) { res.replaceChildren(h('span', { class: 'err small' }, e.message)); }
    }, 250);
  });
  inp.addEventListener('keydown', (e) => { if (e.key !== 'Enter' || linked) return; e.preventDefault(); const n = inp.value.trim(); if (n) put({ name: n }); });
  draw();
  return h('div', {}, box, chips, disabled ? null : inp, res);
}
// a CAPA's state in words: QMS number (link), status, owner, TCD, extensions, overdue
export function capaBlock(c, { local = false } = {}) {
  if (!c) return null;
  const st = { unsent: local ? 'Tracked here (not sent to QMS)' : 'Not sent to QMS yet', waiting: 'Sent – waiting for QMS to file it', unknown: 'QMS cannot be read now', cancelled: 'Cancelled in QMS – send again', closed: 'Closed in QMS', open: 'Open in QMS' }[c.state] || c.state;
  const tone = c.state === 'closed' ? 'ok' : c.state === 'cancelled' || c.state === 'unknown' ? 'warn' : c.state === 'unsent' ? 'muted' : 'info';
  return h('div', { class: 'capa-box' },
    h('div', { class: 'row' }, h('b', {}, 'CAPA'), pill(st, tone), c.overdue ? pill('Overdue', 'bad') : null,
      c.qms_number ? (c.qms_link ? h('a', { href: c.qms_link, target: '_blank', rel: 'noopener' }, c.qms_number) : h('span', {}, c.qms_number)) : null,
      c.qms_status ? h('span', { class: 'small muted' }, c.qms_status) : null),
    h('div', { class: 'small' }, 'Owner: ', h('b', {}, c.owner_text || c.owner || '—'), ' · TCD: ', h('b', {}, fmtDay(c.tcd) || '—'), c.from_qms ? h('span', { class: 'muted' }, ' (from QMS, read only)') : null),
    c.extensions?.length ? h('div', { class: 'small muted' }, 'Due date moved: ', c.extensions.map((x) => `${fmtDay(x.old_due)} → ${fmtDay(x.new_due)} (${x.reason || 'no reason'}, ${x.by})`).join('; ')) : null);
}

// ---------- list ----------
export async function viewExternal(id) {
  if (id) return viewExternalAudit(id);
  const [d, o] = await Promise.all([call('GET', '/api/external'), call('GET', '/api/external/options')]);
  const R = d.rights; const s = d.summary;
  const formBox = h('div');
  const rows = d.audits.map((a) => {
    const c = a.summary;
    return listRow({ title: a.title, tone: c.overdue ? 'todo' : '',
      badges: [pill(a.type_label, 'brand'), a.outcome ? pill(a.outcome, /483|OAI|Warning|Non/.test(a.outcome) ? 'warn' : 'muted') : null, reportPill(a), a.status === 'closed' ? pill('Closed', 'ok') : null],
      lines: [[a.agency, a.body_name, `${fmtDay(a.date_from)}${a.date_to && a.date_to !== a.date_from ? ' – ' + fmtDay(a.date_to) : ''}`, a.departments.join(', ')].filter(Boolean).join(' · '),
        h('div', { class: 'row small' }, `${c.total} observation${c.total === 1 ? '' : 's'} · ${c.open} open · ${c.closed} closed`,
          ['critical', 'major', 'minor', 'other'].filter((k) => c[k]).map((k) => pill(`${CLASS_LABEL[k].split(' ')[0]} ×${c[k]}`, CLASS_TONE[k])), c.overdue ? pill(`${c.overdue} overdue`, 'bad') : null, c.repeat ? pill(`${c.repeat} repeat`, 'warn') : null,
          a.response_due && a.report.status === 'draft' ? `· response due ${fmtDay(a.response_due)}` : null)],
      actions: [h('a', { class: 'btn sm pri', href: '#/external/' + a.id }, 'Open'), h('a', { class: 'btn sm', href: '#/extreport/' + a.id }, 'Report')] });
  });
  $app().replaceChildren(
    pageHead('External audits', 'Inspections of our plant by regulators, customers and certification bodies: their observations, our compliance report and the CAPAs.',
      R.external_manage ? h('button', { class: 'btn pri', type: 'button', onclick: () => { formBox.replaceChildren(auditForm(o, null, async (b) => { const r = await call('POST', '/api/external', b); location.hash = '#/external/' + r.id; }, () => formBox.replaceChildren())); formBox.scrollIntoView({ behavior: 'smooth' }); } }, '+ Record external audit') : null),
    taskCards([{ n: s.open, label: 'Open observations', tone: 'todo' }, { n: s.overdue, label: 'Overdue', hint: 'response or CAPA date passed', tone: 'todo' },
      { n: s.repeat, label: 'Repeat observations', hint: 'seen in an earlier audit', tone: 'info' }, { n: s.sent, label: 'CAPAs sent to QMS', tone: 'ok' }]),
    flowSteps('How an external audit runs', [
      { label: 'Recorded', n: d.audits.filter((a) => !a.summary.total && a.status === 'open').length, tip: 'The inspection is recorded: who audited, when, which departments, the outcome (e.g. Form 483).' },
      { label: 'Observations answered', n: d.audits.filter((a) => a.summary.total && a.report.status === 'draft' && a.status === 'open').length, tip: STEP_TIPS[0] },
      { label: 'Reviewed', n: d.audits.filter((a) => a.report.status === 'reviewed' && a.status === 'open').length, tip: STEP_TIPS[1] },
      { label: 'Approved (signed)', n: d.audits.filter((a) => a.report.status === 'approved' && a.status === 'open').length, tip: STEP_TIPS[2] },
      { label: 'Submitted · CAPAs', n: d.audits.filter((a) => a.report.status === 'submitted' && a.status === 'open').length, tip: STEP_TIPS[3] },
      { label: 'Closed', n: d.audits.filter((a) => a.status === 'closed').length, tip: 'Every observation is closed with its evidence (and its CAPA closed in ASSURE).' }],
    { note: 'audits at each step now' }),
    d.qms.off ? h('p', { class: 'notice' }, d.qms.off) : null,
    formBox,
    h('div', { class: 'ext-list' }, section('Audits', d.audits.length, rows, R.external_manage ? 'No external audits yet. Press "+ Record external audit" after an inspection.' : 'No external audits yet.')));
}
export const reportPill = (a) => {
  const st = a.report?.status || 'draft';
  return pill({ draft: 'Report: draft', reviewed: 'Report: reviewed', approved: 'Report: approved', submitted: 'Report: submitted' }[st], { draft: 'muted', reviewed: 'info', approved: 'ok', submitted: 'ok' }[st]);
};

// the audit's facts (new or edit)
function auditForm(o, a, save, cancel) {
  const v = a || { audit_type: 'regulatory', departments: [], counts: {} };
  const f = {
    agency: sel('agency', opts(o.agencies, 'Choose…'), v.agency), audit_type: sel('audit_type', o.types, v.audit_type), title: h('input', { type: 'text', name: 'title', value: v.title || '', placeholder: 'e.g. USFDA pre-approval inspection' }),
    body_name: h('input', { type: 'text', name: 'body_name', value: v.body_name || '', placeholder: 'Customer or certification body, if any' }),
    date_from: h('input', { type: 'date', name: 'date_from', value: v.date_from || '' }), date_to: h('input', { type: 'date', name: 'date_to', value: v.date_to || '' }),
    auditors: h('input', { type: 'text', name: 'auditors', value: v.auditors || '', placeholder: 'Names of the inspectors / auditors' }),
    outcome: sel('outcome', opts(o.outcomes, '—'), v.outcome), response_due: h('input', { type: 'date', name: 'response_due', value: v.response_due || '' }),
    attachments: h('input', { type: 'text', name: 'attachments', value: v.attachments || '', placeholder: 'e.g. Form 483 scan in DMS: QA/EXT/2026/14' }),
  };
  const cnt = Object.fromEntries(['critical', 'major', 'minor'].map((k) => [k, h('input', { type: 'number', min: '0', max: '999', name: 'count_' + k, value: v.counts?.[k] ?? '', class: 'num' })]));
  const deps = new Set(v.departments || []);
  const chips = h('div', { class: 'chips' }, o.departments.map((d) => { const c = h('button', { type: 'button', class: 'chip' + (deps.has(d) ? ' on' : ''), 'aria-pressed': String(deps.has(d)) }, d); c.onclick = () => { deps.has(d) ? deps.delete(d) : deps.add(d); c.classList.toggle('on'); c.setAttribute('aria-pressed', String(deps.has(d))); }; return c; }));
  // a Form 483 answer is due in 15 working days after the last inspection day
  const autoDue = () => { if (!f.response_due.value && f.outcome.value === 'Form 483' && (f.date_to.value || f.date_from.value)) f.response_due.value = workDays(f.date_to.value || f.date_from.value, 15); };
  f.outcome.onchange = autoDue; f.date_to.onchange = autoDue;
  const m = msgLine();
  const go = h('button', { class: 'btn pri', type: 'button' }, a ? 'Save changes' : 'Record audit');
  go.onclick = async () => {
    const b = { ...Object.fromEntries(Object.entries(f).map(([k, x]) => [k, x.value])), departments: [...deps], counts: Object.fromEntries(Object.entries(cnt).filter(([, x]) => x.value !== '').map(([k, x]) => [k, Number(x.value)])) };
    if (a) { const r = await askText('Why are you changing the audit details?', '', { title: 'Reason for the change', ok: 'Save', required: true, input: { label: 'Reason' } }); if (r == null) return; b.reason = r; }
    go.disabled = true; try { await save(b); } catch (e) { err(m, e); } finally { go.disabled = false; }
  };
  return h('div', { class: 'panel ext-form' }, h('h2', {}, a ? 'Edit audit details' : 'Record an external audit'),
    h('div', { class: 'fieldgrid' }, field('Audited by', f.agency, { required: true }), field('Type', f.audit_type, { required: true }), field('Title', f.title, { wide: true }),
      field('Customer / body', f.body_name), field('From', f.date_from, { required: true }), field('To', f.date_to), field('Inspectors / auditors', f.auditors, { wide: true }),
      field('Outcome', f.outcome), field('Response due', f.response_due, { hint: 'Form 483: 15 working days, filled in for you' }),
      field('Critical (count)', cnt.critical), field('Major (count)', cnt.major), field('Minor (count)', cnt.minor), field('Documents (references)', f.attachments, { wide: true })),
    h('div', { class: 'f modb-gap' }, h('span', {}, 'Departments audited'), o.departments.length ? chips : h('span', { class: 'small muted' }, 'No departments in the list yet (Team page).')),
    h('div', { class: 'row modb-gap' }, go, h('button', { class: 'btn', type: 'button', onclick: cancel }, 'Cancel'), m));
}

// ---------- one audit ----------
const STEP_L = ['Draft', 'Reviewed', 'Approved (signed)', 'Submitted'];
const STEP_K = ['draft', 'reviewed', 'approved', 'submitted'];
const STEP_TIPS = ['Each observation is answered: root cause, correction, corrective and preventive action, TCD and owner.', 'A person checked that every answer is complete; the answers lock.',
  'Another person (an approver) signed it: correct and complete.', 'Sent to the agency or customer; the CAPAs go to ASSURE and their owner and TCD show here.'];
async function viewExternalAudit(id) {
  const [a, o] = await Promise.all([call('GET', '/api/external/' + id), call('GET', '/api/external/options')]);
  const R = a.rights; const st = a.report.status; const edit = R.external_manage && st === 'draft' && a.status === 'open';
  const reload = () => viewExternalAudit(id);
  const act = async (body, confirmText, opt = {}) => {
    if (confirmText && !(await askConfirm(confirmText, opt))) return;
    try { await call('POST', `/api/external/${id}/report`, body); reload(); } catch (e) { tell(e.message); }
  };
  const actions = [];
  if (R.external_manage && st === 'draft' && a.observations.length) actions.push(h('button', { class: 'btn pri', type: 'button', onclick: () => act({ action: 'review' }, 'Mark the compliance report as reviewed? The answers are then locked until it is re-opened.', { ok: 'Mark reviewed' }) }, 'Mark reviewed'));
  if (R.approve && st === 'reviewed') actions.push(h('button', { class: 'btn pri', type: 'button', onclick: () => act({ action: 'approve' }, `You sign as ${ME.name}, now.\n\nMeaning: "Approved: this compliance report is correct and complete."`, { title: 'Approve and sign', ok: 'Approve and sign' }) }, 'Approve and sign'));
  if (R.external_manage && st === 'approved') actions.push(h('button', { class: 'btn pri', type: 'button', onclick: async () => {
    const d = await askText('Date the report was sent to the agency or customer (YYYY-MM-DD):', today(), { title: 'Mark submitted', ok: 'Mark submitted', required: true, input: { label: 'Submitted on' } }); if (d == null) return;
    const n = await askText('How was it sent? (optional)', '', { title: 'Mark submitted', ok: 'Save', input: { label: 'Note' } }); if (n == null) return;
    act({ action: 'submit', date: d.trim(), note: n });
  } }, 'Mark submitted'));
  const toSend = a.observations.filter((x) => x.status === 'open' && (x.corrective || x.preventive) && ['unsent', 'cancelled'].includes(x.capa.state)).length;
  if (R.external_manage && ['approved', 'submitted'].includes(st) && a.qms.linked && toSend) actions.push(h('button', { class: 'btn pri', type: 'button', onclick: async () => {
    if (!(await askConfirm(`Send ${toSend} CAPA${toSend === 1 ? '' : 's'} to QMS? QMS files each as a QMS CAPA; its owner, TCD and status then show here.`, { ok: 'Send to QMS' }))) return;
    try { const r = await call('POST', `/api/external/${id}/capas`, {}); await tell(`${r.sent} CAPA${r.sent === 1 ? '' : 's'} sent to QMS.`); reload(); } catch (e) { tell(e.message); }
  } }, `Send CAPAs to QMS (${toSend})`));
  if ((R.approve || R.external_manage) && st !== 'draft' && a.status === 'open') actions.push(h('button', { class: 'btn', type: 'button', onclick: async () => {
    const r = await askText('Why re-open the compliance report? It goes back to draft; the history keeps every step.', '', { title: 'Re-open report', ok: 'Re-open', required: true, input: { label: 'Reason' } });
    if (r != null) act({ action: 'reopen', reason: r });
  } }, 'Re-open'));
  if (R.external_manage && st === 'submitted' && a.status === 'open' && a.observations.every((x) => x.status === 'closed')) actions.push(h('button', { class: 'btn pri', type: 'button', onclick: () => act({ action: 'close' }, 'Close this external audit? Every observation is closed with its evidence.', { ok: 'Close audit' }) }, 'Close audit'));
  const editBox = h('div');
  const s = a.summary;
  const rep = a.report;
  const signs = [rep.reviewed && `Reviewed by ${rep.reviewed.name}, ${fmtWhen(rep.reviewed.at)}`, rep.approved && `Approved (signed) by ${rep.approved.name}, ${fmtWhen(rep.approved.at)}`,
    rep.submitted && `Submitted ${fmtDay(rep.submitted.date)}${rep.submitted.note ? ' – ' + rep.submitted.note : ''}`, rep.reopened && st === 'draft' && `Re-opened by ${rep.reopened.name}: ${rep.reopened.reason}`].filter(Boolean);
  $app().replaceChildren(
    backLink('#/external', 'External audits'),
    pageHead(a.title, [a.type_label, a.agency, a.body_name, `${fmtDay(a.date_from)}${a.date_to && a.date_to !== a.date_from ? ' – ' + fmtDay(a.date_to) : ''}`].filter(Boolean).join(' · '),
      h('a', { class: 'btn', href: '#/extreport/' + id }, 'Print report'),
      R.external_manage && a.status === 'open' ? h('button', { class: 'btn', type: 'button', onclick: () => editBox.replaceChildren(auditForm(o, a, async (b) => { await call('PUT', '/api/external/' + id, b); reload(); }, () => editBox.replaceChildren())) }, 'Edit details') : null),
    miniSteps(STEP_L, a.status === 'closed' ? 3 : STEP_K.indexOf(st) + (st === 'submitted' ? 0 : 1), st === 'submitted', STEP_TIPS),
    h('div', { class: 'panel' }, h('div', { class: 'row modb-head' }, h('h2', {}, 'Compliance report'), reportPill(a), a.status === 'closed' ? pill('Audit closed', 'ok') : null,
      s.overdue ? pill(`${s.overdue} overdue`, 'bad') : null, s.repeat ? pill(`${s.repeat} repeat`, 'warn') : null),
      signs.length ? h('ul', { class: 'small modb-signs' }, signs.map((x) => h('li', {}, x))) : h('p', { class: 'small muted' }, 'Answer each observation below (root cause, actions, TCD, owner), then mark the report reviewed. Another person approves and signs it.'),
      actions.length ? h('div', { class: 'row' }, actions) : null,
      a.qms.off ? h('p', { class: 'notice' }, a.qms.off) : !a.qms.linked ? h('p', { class: 'small muted' }, 'QMS is not connected: owner and TCD are kept here.') : null),
    editBox,
    h('details', { class: 'panel' }, h('summary', {}, 'Audit details'), kv([['Audited by', a.agency], ['Type', a.type_label], ['Customer / body', a.body_name], ['Dates', `${fmtDay(a.date_from)} – ${fmtDay(a.date_to)}`],
      ['Departments', a.departments.join(', ')], ['Inspectors', a.auditors], ['Outcome', a.outcome], ['Counts given', ['critical', 'major', 'minor'].filter((k) => a.counts[k] != null).map((k) => `${CLASS_LABEL[k]} ${a.counts[k]}`).join(' · ')],
      ['Response due', fmtDay(a.response_due)], ['Documents', a.attachments], ['Recorded', `${a.created_by}, ${fmtWhen(a.created_at)}`]])),
    h('h2', { class: 'modb-h2' }, `Observations (${a.observations.length})`),
    a.observations.length ? a.observations.map((x) => obsCard(a, x, o, edit, reload)) : h('p', { class: 'muted' }, 'No observations yet.'),
    edit ? addObsForm(a, o, reload) : null,
    trailBox(a.trail));
}

function obsCard(a, x, o, edit, reload) {
  const R = a.rights; const id = a.id;
  const T = (name, label, v) => field(label, h('textarea', { name, rows: 2, disabled: !edit }, v || ''), { wide: true });
  const boxes = { root_cause: T('root_cause', 'Root cause', x.root_cause), correction: T('correction', 'Correction (done at once)', x.correction), corrective: T('corrective', 'Corrective action', x.corrective),
    preventive: T('preventive', 'Preventive action', x.preventive), evidence: T('evidence', 'Evidence (references)', x.evidence) };
  const val = (k) => boxes[k].querySelector('textarea').value;
  const tcd = h('input', { type: 'date', name: 'tcd', value: x.tcd || '', disabled: !edit });
  const owner = x.owner_name ? [{ id: x.owner_id, name: x.owner_name }] : [];
  let aiFilled = x.ai_draft;
  const m = msgLine(); const aiTag = h('span', { class: 'aitag' });
  const rcHint = h('span', { class: 'small aihint', role: 'note', hidden: true }); boxes.root_cause.append(rcHint); // D62: the AI gives no root cause
  if (edit && x.ai_draft && !x.root_cause) { rcHint.hidden = false; rcHint.textContent = 'AI gave no root cause — fill it in.'; }
  const showAi = () => aiTag.replaceChildren(...(aiFilled ? [pill('AI draft – check it', 'warn'), aiNotice()] : [])); // D64: the owner's AI notice on every AI draft
  showAi();
  const save = h('button', { class: 'btn pri sm', type: 'button' }, 'Save answer');
  save.onclick = async () => {
    save.disabled = true;
    try { await call('PUT', `/api/external/${id}/observations/${x.id}`, { root_cause: val('root_cause'), correction: val('correction'), corrective: val('corrective'), preventive: val('preventive'), evidence: val('evidence'), tcd: tcd.value, owner: owner[0] || null, ai_draft: aiFilled }); ok(m); setTimeout(reload, 500); }
    catch (e) { err(m, e); } finally { save.disabled = false; }
  };
  const draft = h('button', { class: 'btn sm aibtn', type: 'button' }, 'Draft with AI');
  draft.onclick = async () => {
    if ((val('root_cause') || val('corrective')) && !(await askConfirm('Replace the words in the boxes with the AI draft?', { ok: 'Replace' }))) return;
    draft.disabled = true; m.className = 'small aiload'; m.replaceChildren(h('span', { class: 'spin', 'aria-hidden': 'true' }), ' The AI expert is drafting… (about a minute)');
    try {
      let r = await call('POST', `/api/external/${id}/observations/${x.id}/draft`, {});
      while (r.status === 'running') { await new Promise((ok2) => setTimeout(ok2, 1500)); r = await call('GET', '/api/risk/' + r.job); }
      if (r.status !== 'ok') throw new Error(r.message || 'No draft could be made.');
      for (const k of ['root_cause', 'correction', 'corrective', 'preventive']) { const t = boxes[k].querySelector('textarea'); t.value = r.draft[k] || ''; t.dispatchEvent(new Event('input')); }
      rcHint.hidden = !r.root_cause_hint; rcHint.textContent = r.root_cause_hint || '';
      boxes.root_cause.querySelector('textarea').placeholder = r.root_cause_hint ? 'AI gave no root cause — fill it in' : '';
      aiFilled = true; showAi(); m.className = 'small'; m.textContent = r.root_cause_hint ? 'AI draft filled in: write the root cause yourself (the AI gave none), read and edit the rest, add the TCD and owner, then save.'
        : 'AI draft filled in: read and edit it, add the TCD and owner, then save.';
    } catch (e) { err(m, e); } finally { draft.disabled = false; }
  };
  const checked = x.ai_draft && edit ? h('button', { class: 'btn sm', type: 'button', onclick: async () => { try { await call('POST', `/api/external/${id}/observations/${x.id}/checked`, {}); reload(); } catch (e) { err(m, e); } } }, 'Mark as checked') : null;
  const more = [];
  if (edit) more.push(h('button', { class: 'linkbtn small', type: 'button', onclick: async () => {
    const r = await askText(`Remove observation ${x.no}? Give the reason (the history keeps its words).`, '', { title: 'Remove observation', ok: 'Remove', danger: true, required: true, input: { label: 'Reason' } }); if (r == null) return;
    try { await call('DELETE', `/api/external/${id}/observations/${x.id}`, { reason: r }); reload(); } catch (e) { tell(e.message); }
  } }, 'Remove'), h('button', { class: 'linkbtn small', type: 'button', onclick: () => editFacts(a, x, o, reload) }, 'Edit observation'));
  if (R.external_manage && x.status === 'open' && a.report.status !== 'draft') more.push(h('button', { class: 'btn sm', type: 'button', onclick: async () => {
    const ev = await askText(`Close observation ${x.no}: what shows the CAPA is done and effective?`, '', { title: 'Close observation', ok: 'Close', required: true, input: { label: 'Closure evidence', multiline: true } }); if (ev == null) return;
    try { await call('POST', `/api/external/${id}/observations/${x.id}/close`, { evidence: ev }); reload(); } catch (e) { tell(e.message); }
  } }, 'Close observation'));
  return h('article', { class: 'panel obs-card' + (x.overdue ? ' obs-late' : '') + (x.status === 'closed' ? ' obs-done' : '') },
    h('div', { class: 'row obs-h' }, h('h3', {}, `Observation ${x.no}`), classPill(x.classification), x.repeat.length ? pill('Repeat', 'warn') : null,
      x.status === 'closed' ? pill('Closed', 'ok') : x.overdue ? pill('Overdue', 'bad') : pill('Open', 'info'), aiTag, h('span', { class: 'grow1' }), more),
    h('p', { class: 'obs-text' }, x.text),
    h('div', { class: 'small muted' }, [x.department && 'Department: ' + x.department, x.area && 'GMP area: ' + (AREA_NAMES_B[x.area] || x.area), x.sop_ref && 'SOP / reference: ' + x.sop_ref,
      x.response_due && 'Response due: ' + fmtDay(x.response_due)].filter(Boolean).join(' · ')),
    x.repeat.length ? h('div', { class: 'small modb-repeat' }, 'Seen before: ', x.repeat.map((r, i) => [i ? '; ' : '', h('a', { href: '#/external/' + r.audit_id }, `${r.title} (obs. ${r.no}, ${fmtDay(r.date)})`)])) : null,
    !edit ? h('div', { class: 'obs-resp obs-ro' }, kv([['Root cause', x.root_cause], ['Correction', x.correction], ['Corrective action', x.corrective], ['Preventive action', x.preventive],
      ['TCD in the report', fmtDay(x.tcd)], ['Owner in the report', x.owner_name], ['Evidence', x.evidence]]), !x.root_cause && !x.corrective ? h('p', { class: 'small muted' }, 'Not answered yet.') : null) :
    h('div', { class: 'fieldgrid obs-resp' }, boxes.root_cause, boxes.correction, boxes.corrective, boxes.preventive,
      field('Target completion date (TCD)', tcd), h('div', { class: 'f' }, h('span', {}, 'Owner'), personPicker({ list: owner, one: true, linked: a.people_linked, label: 'Find the owner…', disabled: !edit })), boxes.evidence),
    edit ? h('div', { class: 'row modb-gap' }, a.ai ? draft : null, save, checked, m) : null,
    capaBlock(x.capa),
    x.status === 'closed' ? h('p', { class: 'small' }, `Closed by ${x.closed_by}, ${fmtWhen(x.closed_at)}: ${x.closure_evidence}`) : null);
}

function obsFields(o, v = {}) {
  return {
    text: h('textarea', { name: 'text', rows: 3 }, v.text || ''), classification: sel('classification', { '': 'Choose…', ...o.classes }, v.classification),
    department: sel('department', opts(o.departments, '—'), v.department), area: sel('area', { '': '—', ...AREA_NAMES_B }, v.area),
    sop_ref: h('input', { type: 'text', name: 'sop_ref', value: v.sop_ref || '', placeholder: 'e.g. 21 CFR 211.67, SOP QA-012' }), response_due: h('input', { type: 'date', name: 'response_due', value: v.response_due || '' }),
  };
}
const obsGrid = (f) => h('div', { class: 'fieldgrid' }, field('Observation (as the auditor wrote it)', f.text, { wide: true, required: true }), field('Classification', f.classification, { required: true }),
  field('Department', f.department), field('GMP area', f.area), field('SOP / regulation reference', f.sop_ref), field('Response due', f.response_due));
function addObsForm(a, o, reload) {
  const f = obsFields(o); const m = msgLine();
  const go = h('button', { class: 'btn pri', type: 'button' }, 'Add observation');
  go.onclick = async () => { go.disabled = true; try { await call('POST', `/api/external/${a.id}/observations`, Object.fromEntries(Object.entries(f).map(([k, x]) => [k, x.value]))); reload(); } catch (e) { err(m, e); go.disabled = false; } };
  return h('div', { class: 'panel obs-add' }, h('h3', {}, 'Add an observation'), obsGrid(f), h('div', { class: 'row modb-gap' }, go, m));
}
async function editFacts(a, x, o, reload) {
  const f = obsFields(o, x); const m = msgLine();
  const box = h('div', { class: 'panel obs-add' }, h('h3', {}, `Edit observation ${x.no}`), obsGrid(f));
  const go = h('button', { class: 'btn pri', type: 'button' }, 'Save');
  go.onclick = async () => {
    const r = await askText('Why are you changing the observation?', '', { title: 'Reason for the change', ok: 'Save', required: true, input: { label: 'Reason' } }); if (r == null) return;
    try { await call('PUT', `/api/external/${a.id}/observations/${x.id}`, { ...Object.fromEntries(Object.entries(f).map(([k, y]) => [k, y.value])), reason: r }); reload(); } catch (e) { err(m, e); }
  };
  box.append(h('div', { class: 'row modb-gap' }, go, h('button', { class: 'btn', type: 'button', onclick: () => box.remove() }, 'Cancel'), m));
  document.querySelector('.modb-h2').before(box); box.scrollIntoView({ behavior: 'smooth' });
}

// ---------- the compliance report, print view ----------
export async function viewExtReport(id) {
  const a = await call('GET', '/api/external/' + id); const rep = a.report;
  const cell = (t) => h('td', {}, t || '—');
  $app().replaceChildren(
    h('div', { class: 'row noprint' }, backLink('#/external/' + id, 'Back to the audit'), h('span', { class: 'grow1' }), h('button', { class: 'btn pri', type: 'button', onclick: () => window.print() }, 'Print / save as PDF')),
    h('div', { class: 'extrep rep' },
      h('div', { class: 'row extrep-h' }, h('img', { src: '/brand/clear-logo-gold-light.svg', alt: 'Medhanta CLEAR', class: 'extrep-logo' }), h('div', {}, h('h1', {}, 'Compliance report'), h('div', { class: 'small' }, a.title))),
      rep.status === 'draft' ? h('p', { class: 'notice' }, 'DRAFT – not reviewed or approved yet.') : null,
      h('table', {}, h('tbody', {}, [['Audited by', a.agency + (a.body_name ? ' – ' + a.body_name : '')], ['Type', a.type_label], ['Dates', `${fmtDay(a.date_from)} – ${fmtDay(a.date_to)}`], ['Site', ME?.company || ''],
        ['Departments', a.departments.join(', ')], ['Inspectors', a.auditors], ['Outcome', a.outcome], ['Response due', fmtDay(a.response_due)], ['Observations', String(a.observations.length)]]
        .map(([k, v]) => h('tr', {}, h('th', {}, k), cell(v))))),
      a.observations.map((x) => h('section', { class: 'extrep-obs' }, h('h2', {}, `Observation ${x.no} – ${CLASS_LABEL[x.classification]}`),
        h('table', {}, h('tbody', {}, [['Observation', x.text], ['Department / area', [x.department, AREA_NAMES_B[x.area]].filter(Boolean).join(' / ')], ['Reference', x.sop_ref],
          ['Root cause', x.root_cause], ['Correction', x.correction], ['Corrective action', x.corrective], ['Preventive action', x.preventive],
          ['Target completion date', fmtDay(x.capa.tcd || x.tcd)], ['Responsible owner', x.capa.owner || x.owner_name], ['Evidence', x.evidence],
          ['CAPA', x.capa.qms_number ? `${x.capa.qms_number} (${x.capa.qms_status})` : ''], ['Status', x.status === 'closed' ? `Closed ${fmtDay(x.closed_at)} – ${x.closure_evidence}` : 'Open']]
          .map(([k, v]) => h('tr', {}, h('th', {}, k), h('td', { class: 'pre' }, v || '—'))))))),
      h('h2', {}, 'Signatures'),
      h('table', {}, h('thead', {}, h('tr', {}, h('th', {}, 'Step'), h('th', {}, 'Name'), h('th', {}, 'Date and time'), h('th', {}, 'Meaning'))),
        h('tbody', {}, [['Reviewed', rep.reviewed, 'Reviewed: the answers are complete'], ['Approved (signed)', rep.approved, rep.approved?.meaning || 'Approved: this compliance report is correct and complete.']]
          .map(([k, s, mean]) => h('tr', {}, h('td', {}, k), cell(s?.name), cell(s ? fmtWhen(s.at) : ''), cell(s ? mean : ''))),
        h('tr', {}, h('td', {}, 'Submitted'), cell(rep.submitted?.name), cell(rep.submitted ? fmtDay(rep.submitted.date) : ''), cell(rep.submitted?.note)))),
      h('p', { class: 'small muted' }, `Printed from Medhanta CLEAR by ${ME?.name || ''}, ${fmtWhen(new Date().toISOString())}.`)));
}
