// Vendor audit screens (owner 27 Dec 2026, D61): the supplier list (risk class from three questions, audit every 1 / 2 /
// 3 years, last audit, next due, qualification status: QMS's supplier approval when linked), one supplier, one vendor
// audit (plan, checklist, observations, issue to the supplier, the supplier's response entered by our QA, accept / ask
// again, CAPA date tracking with overdue flags, closure). All text via textContent (h()).
import { h, call, ME } from './app.js';
import { pageHead, taskCards, section, listRow, pill, backLink, askConfirm, tell, askText } from './ui.js';
import { classPill, fmtDay, fmtWhen, today, field, sel, opts, kv, msgLine, err, ok, miniSteps, trailBox, personPicker } from './external.js';
import { flowSteps } from './kit.js'; // Black & Gold (D64): the step diagram of a vendor audit
const VSTEP_TIPS = ['Planned at the interval of the supplier\u2019s risk class (high 1, medium 2, low 3 years).', 'The audit was done on site, remotely or by questionnaire.',
  'Our observations were issued to the supplier with a response date.', 'Every supplier response reviewed and every CAPA closed with its evidence.'];

// the page: nulls and lists are flattened by h() (replaceChildren would print them as text)
const $app = () => ({ replaceChildren: (...k) => document.getElementById('app').replaceChildren(h('div', { class: 'modb' }, ...k)) });
const RISK_TONE = { high: 'bad', medium: 'warn', low: 'ok' };
const riskPill = (r) => pill({ high: 'High risk', medium: 'Medium risk', low: 'Low risk' }[r] || r, RISK_TONE[r]);
const QUAL = { approved: ['Approved', 'ok'], conditional: ['Conditional', 'warn'], disqualified: ['Disqualified', 'bad'], not_approved: ['Not approved', 'bad'], pending: ['Pending', 'muted'] };
const qualPill = (q) => { const [t, tone] = QUAL[q.status] || [q.status, 'muted']; return pill(t + (q.from === 'QMS' ? ' (QMS)' : ''), tone); };
const duePill = (s) => (s.due === 'overdue' ? pill('Audit overdue', 'bad') : s.due === 'due soon' ? pill('Due soon', 'warn') : s.due === 'never audited' ? pill('Never audited', 'warn') : null);
const STAGE = { waiting: ['Waiting for supplier', 'muted'], again: ['Asked again', 'warn'], review: ['Response to review', 'info'], capa: ['CAPA in progress', 'info'], closed: ['Closed', 'ok'] };
const MODES = { 'on-site': 'On-site audit', remote: 'Remote audit', questionnaire: 'Questionnaire' };
const STATUS = { planned: ['Planned', 'info'], issued: ['Observations issued', 'warn'], closed: ['Closed', 'ok'] };
const addMonths = (d, n) => { const x = new Date(d + 'T00:00:00Z'); x.setUTCMonth(x.getUTCMonth() + n); return x.toISOString().slice(0, 10); };

export async function viewVendor() {
  const d = await call('GET', '/api/vendor'); const R = d.rights;
  const formBox = h('div');
  const due = d.suppliers.filter((s) => s.active && ['overdue', 'never audited'].includes(s.due)).length;
  const waiting = d.audits.reduce((n, a) => n + a.counts.waiting + a.counts.review, 0); const overdue = d.audits.reduce((n, a) => n + a.counts.overdue, 0);
  const rows = d.suppliers.map((s) => h('tr', { class: s.active ? '' : 'muted' },
    h('td', { 'data-label': 'Supplier' }, h('a', { href: '#/supplier/' + s.id, class: 'li-name' }, s.name), s.code ? h('div', { class: 'small muted' }, s.code) : null),
    h('td', { 'data-label': 'Category' }, s.category, s.materials ? h('div', { class: 'small muted' }, s.materials) : null),
    h('td', { 'data-label': 'Risk' }, riskPill(s.risk_class), h('div', { class: 'small muted' }, `audit every ${s.frequency_months / 12} yr`)),
    h('td', { 'data-label': 'Qualification' }, qualPill(s.qual)),
    h('td', { 'data-label': 'Last audit' }, fmtDay(s.last_audit) || '—'),
    h('td', { 'data-label': 'Next due' }, s.planned ? h('div', {}, 'Planned ' + fmtDay(s.planned)) : null, fmtDay(s.next_due) || '', ' ', duePill(s)),
    h('td', { 'data-label': 'Open observations', class: 'num' }, String(s.open_obs), s.overdue_obs ? [' ', pill(`${s.overdue_obs} overdue`, 'bad')] : null)));
  const aRows = d.audits.map((a) => listRow({ title: a.title, tone: a.counts.overdue ? 'todo' : '',
    badges: [pill(...STATUS[a.status]), a.outcome ? pill(a.outcome, a.outcome === 'not acceptable' ? 'bad' : 'ok') : null, a.counts.overdue ? pill(`${a.counts.overdue} overdue`, 'bad') : null],
    lines: [[a.supplier, MODES[a.mode], a.done_date ? 'done ' + fmtDay(a.done_date) : 'planned ' + fmtDay(a.planned_date), a.auditors.map((x) => x.name).join(', ')].filter(Boolean).join(' · '),
      a.counts.total ? `${a.counts.total} observation${a.counts.total === 1 ? '' : 's'} · ${a.counts.open} open · ${a.counts.waiting} waiting for the supplier · ${a.counts.review} to review` : 'No observations yet'],
    actions: [h('a', { class: 'btn sm pri', href: '#/vaudit/' + a.id }, 'Open')] }));
  $app().replaceChildren(
    pageHead('Vendor audits', 'Our suppliers, their risk class and audit plan; the audits we do at suppliers, their responses and CAPAs.',
      R.vendor_manage ? h('button', { class: 'btn pri', type: 'button', onclick: () => { formBox.replaceChildren(supplierForm(d, null, async (b) => { const r = await call('POST', '/api/vendor/suppliers', b); location.hash = '#/supplier/' + r.id; }, () => formBox.replaceChildren())); } }, '+ Add supplier') : null,
      R.vendor_manage && d.suppliers.length ? h('button', { class: 'btn', type: 'button', onclick: () => formBox.replaceChildren(planForm(d, null, () => formBox.replaceChildren())) }, '+ Plan vendor audit') : null),
    flowSteps('How a vendor audit runs', [
      { label: 'Risk-classed', n: d.suppliers.filter((x) => x.active).length, tip: 'Three questions (criticality, quality history, regulatory status) give the risk class and the audit interval.' },
      { label: 'Planned', n: d.audits.filter((a) => a.status === 'planned').length, tip: VSTEP_TIPS[0] },
      { label: 'Observations issued', n: d.audits.filter((a) => a.status === 'issued').length, tip: VSTEP_TIPS[2] },
      { label: 'Supplier responses', n: waiting, tip: 'Waiting for the supplier, or its response waits for our review.' },
      { label: 'Closed', n: d.audits.filter((a) => a.status === 'closed').length, tip: VSTEP_TIPS[3], tone: 'ok' }], { note: 'suppliers and audits now' }),
    taskCards([{ n: due, label: 'Suppliers due for audit', hint: 'overdue or never audited', tone: 'todo' }, { n: d.audits.filter((a) => a.status === 'planned').length, label: 'Audits planned', tone: 'info' },
      { n: waiting, label: 'Supplier responses open', hint: 'waiting or to review', tone: 'info' }, { n: overdue, label: 'Overdue', hint: 'response or CAPA date passed', tone: 'todo' }]),
    d.off ? h('p', { class: 'notice' }, d.off) : null,
    formBox,
    h('section', { class: 'sec ven-list' }, h('div', { class: 'sec-h' }, h('h2', {}, 'Suppliers', h('span', { class: 'count' }, String(d.suppliers.length)))),
      h('div', { class: 'panel' }, d.suppliers.length ? h('div', { class: 'modb-tw' }, h('table', { class: 'modb-table stack' }, h('thead', {}, h('tr', {}, ['Supplier', 'Category', 'Risk', 'Qualification', 'Last audit', 'Next due', 'Open obs.'].map((x) => h('th', {}, x)))), h('tbody', {}, rows)))
        : h('p', { class: 'empty' }, 'No suppliers yet. Add your critical suppliers first (API, primary packaging).'))),
    section('Vendor audits', d.audits.length, aRows, 'No vendor audits yet.'));
}

function riskBox(d, v = {}) {
  const Q = d.risk_questions; const vals = { ...(v || {}) };
  const out = h('div', { class: 'small' });
  const show = () => {
    const pts = Object.entries(Q).reduce((n, [k, q]) => n + (q.pts[vals[k]] || 0), 0);
    if (Object.keys(Q).some((k) => !vals[k])) { out.replaceChildren('Answer the three questions: the risk class and audit frequency follow.'); return; }
    let c = pts >= 7 ? 'high' : pts >= 5 ? 'medium' : 'low'; if (vals.criticality === 'high' && c === 'low') c = 'medium';
    out.replaceChildren('Result: ', riskPill(c), ` · audit every ${d.frequency[c] / 12} year${d.frequency[c] > 12 ? 's' : ''}${c === 'low' ? ' (a questionnaire audit is enough)' : ''}`);
  };
  const box = h('fieldset', { class: 'modb-risk' }, h('legend', {}, 'Risk assessment'), Object.entries(Q).map(([k, q]) => field(q.label, (() => { const s = sel('risk_' + k, { '': 'Choose…', ...q.options }, vals[k]); s.onchange = () => { vals[k] = s.value; show(); }; return s; })(), { required: true })), out);
  show();
  return { box, value: () => vals };
}
function supplierForm(d, s, save, cancel) {
  const v = s || {}; let pick = v.md_id ? { id: v.md_id, name: v.name, code: v.code } : null;
  const name = h('input', { type: 'text', name: 'name', value: v.name || '' }); const code = h('input', { type: 'text', name: 'code', value: v.code || '' });
  const chosen = h('div', { class: 'chips' }); const res = h('div', { class: 'pickres' });
  const find = h('input', { type: 'search', placeholder: 'Find the supplier in master data…', 'aria-label': 'Find the supplier' });
  const drawPick = () => chosen.replaceChildren(pick ? h('span', { class: 'chip fixed' }, (pick.code ? pick.code + ' ' : '') + pick.name, s ? null : h('button', { type: 'button', class: 'x', 'aria-label': 'Remove', onclick: () => { pick = null; drawPick(); } }, '×')) : '');
  let t = null; let typed = !d.md_linked || (!!s && !s.md_id);
  find.addEventListener('input', () => { clearTimeout(t); t = setTimeout(async () => {
    try {
      const r = await call('GET', '/api/vendor/pick?q=' + encodeURIComponent(find.value.trim()));
      if (!r.linked) { typed = true; who.replaceChildren(...typedFields()); if (r.off) tell(r.off); return; }
      res.replaceChildren(...(r.list.length ? r.list.map((x) => h('button', { type: 'button', class: 'btn sm', onclick: () => { pick = x; drawPick(); res.replaceChildren(); find.value = ''; } }, (x.code ? x.code + ' ' : '') + x.name)) : [h('span', { class: 'small muted' }, 'Nothing found.')]));
    } catch (e) { res.replaceChildren(h('span', { class: 'err small' }, e.message)); }
  }, 250); });
  const typedFields = () => [field('Supplier name', name, { required: true }), field('Code', code)];
  const who = h('div', { class: 'fieldgrid' }, ...(typed && !pick ? typedFields() : [h('div', { class: 'f wide' }, h('span', {}, 'Supplier (from master data)'), chosen, s ? null : find, res)]));
  drawPick();
  const category = sel('category', opts(d.categories, 'Choose…'), v.category); const materials = h('input', { type: 'text', name: 'materials', value: v.materials || '', placeholder: 'e.g. Paracetamol IP, Microcrystalline cellulose' });
  const qual = sel('qual_status', { pending: 'Pending', approved: 'Approved', conditional: 'Conditional', disqualified: 'Disqualified' }, v.qual_status || 'pending');
  const rb = riskBox(d, v.risk);
  const m = msgLine(); const go = h('button', { class: 'btn pri', type: 'button' }, s ? 'Save changes' : 'Add supplier');
  go.onclick = async () => {
    const b = { category: category.value, materials: materials.value, risk: rb.value(), qual_status: qual.value, ...(pick ? { md_id: pick.id } : { name: name.value, code: code.value }) };
    if (s) { const r = await askText('Why are you changing the supplier?', '', { title: 'Reason for the change', ok: 'Save', required: true, input: { label: 'Reason' } }); if (r == null) return; b.reason = r; }
    go.disabled = true; try { await save(b); } catch (e) { err(m, e); } finally { go.disabled = false; }
  };
  return h('div', { class: 'panel sup-form' }, h('h2', {}, s ? 'Edit supplier' : 'Add a supplier'), who,
    h('div', { class: 'fieldgrid modb-gap' }, field('Material category', category, { required: true }), field('Materials supplied', materials, { wide: true }),
      !s?.qual || s.qual.from !== 'QMS' ? field('Qualification status', qual, { hint: d.qms_linked ? 'Shown from QMS once QMS approves the supplier' : '' }) : null),
    rb.box, h('div', { class: 'row modb-gap' }, go, h('button', { class: 'btn', type: 'button', onclick: cancel }, 'Cancel'), m));
}
function planForm(d, sid, cancel) {
  const sup = sel('supplier_id', Object.fromEntries([['', 'Choose…'], ...d.suppliers.filter((s) => s.active).map((s) => [String(s.id), `${s.name} (${s.risk_class} risk)`])]), sid ? String(sid) : '');
  const date = h('input', { type: 'date', name: 'planned_date', value: '' }); const mode = sel('mode', MODES, 'on-site');
  const scope = h('input', { type: 'text', name: 'scope', placeholder: 'e.g. API block B, QC lab, warehouse' }); const auditors = [];
  const m = msgLine(); const go = h('button', { class: 'btn pri', type: 'button' }, 'Plan audit');
  go.onclick = async () => { go.disabled = true; try { const r = await call('POST', '/api/vendor/audits', { supplier_id: Number(sup.value), planned_date: date.value, mode: mode.value, scope: scope.value, auditors }); location.hash = '#/vaudit/' + r.id; } catch (e) { err(m, e); go.disabled = false; } };
  return h('div', { class: 'panel' }, h('h2', {}, 'Plan a vendor audit'),
    h('div', { class: 'fieldgrid' }, field('Supplier', sup, { required: true }), field('Planned date', date, { required: true }), field('Kind', mode), field('Scope', scope, { wide: true }),
      h('div', { class: 'f wide' }, h('span', {}, 'Auditors'), personPicker({ list: auditors, linked: d.people_linked, label: 'Find an auditor…' }))),
    h('div', { class: 'row modb-gap' }, go, h('button', { class: 'btn', type: 'button', onclick: cancel }, 'Cancel'), m));
}

export async function viewSupplier(id) {
  const [x, d] = await Promise.all([call('GET', '/api/vendor/suppliers/' + id), call('GET', '/api/vendor')]); const s = x.supplier; const R = x.rights;
  const box = h('div'); const Q = d.risk_questions;
  $app().replaceChildren(h('div', { class: 'sup-page' },
    backLink('#/vendor', 'Vendor audits'),
    pageHead(s.name, [s.code, s.category, s.active ? '' : 'not active'].filter(Boolean).join(' · '),
      R.vendor_manage && s.active ? h('button', { class: 'btn pri', type: 'button', onclick: () => box.replaceChildren(planForm(d, s.id, () => box.replaceChildren())) }, '+ Plan vendor audit') : null,
      R.vendor_manage ? h('button', { class: 'btn', type: 'button', onclick: () => box.replaceChildren(supplierForm(d, s, async (b) => { await call('PUT', '/api/vendor/suppliers/' + id, b); viewSupplier(id); }, () => box.replaceChildren())) }, 'Edit') : null),
    box,
    h('div', { class: 'panel' }, h('div', { class: 'row modb-head' }, riskPill(s.risk_class), qualPill(s.qual), duePill(s), s.overdue_obs ? pill(`${s.overdue_obs} overdue`, 'bad') : null),
      kv([['Materials', s.materials], ['Address', s.address], ['Audit frequency', `every ${s.frequency_months} months (risk class ${s.risk_class})`], ['Last audit', fmtDay(s.last_audit) || 'never'],
        ['Next due', fmtDay(s.next_due) || 'now (never audited)'], ['Planned', fmtDay(s.planned)],
        ['Qualification', s.qual.from === 'QMS' ? `${s.qual.status}${s.qual.until ? ', re-evaluate by ' + fmtDay(s.qual.until) : ''} (QMS ${s.qual.records.join(', ')})` : `${s.qual.status} (kept in CLEAR)`],
        ...Object.entries(Q).map(([k, q]) => [q.label, q.options[s.risk[k]] || '—']), ['Last change', `${s.updated_by}, ${fmtWhen(s.updated_at)}`]])),
    section('Audits of this supplier', x.audits.length, x.audits.map((a) => listRow({ title: a.title, badges: [pill(...STATUS[a.status]), a.outcome ? pill(a.outcome, a.outcome === 'not acceptable' ? 'bad' : 'ok') : null],
      lines: [`${MODES[a.mode]} · ${a.done_date ? 'done ' + fmtDay(a.done_date) : 'planned ' + fmtDay(a.planned_date)} · ${a.counts.total} observations, ${a.counts.open} open`], actions: [h('a', { class: 'btn sm pri', href: '#/vaudit/' + a.id }, 'Open')] })), 'No audits yet.'),
    trailBox(x.trail)));
}

export async function viewVendorAudit(id) {
  const a = await call('GET', '/api/vendor/audits/' + id); const R = a.rights; const s = a.supplier_info;
  const edit = R.vendor_manage && a.status !== 'closed'; const reload = () => viewVendorAudit(id);
  const post = async (url, body) => { try { await call('POST', url, body); reload(); } catch (e) { tell(e.message); } };
  // planning
  const f = { planned_date: h('input', { type: 'date', name: 'planned_date', value: a.planned_date || '', disabled: !edit }), done_date: h('input', { type: 'date', name: 'done_date', value: a.done_date || '', disabled: !edit }),
    response_due: h('input', { type: 'date', name: 'response_due', value: a.response_due || '', disabled: !edit }), scope: h('input', { type: 'text', name: 'scope', value: a.scope, disabled: !edit }) };
  const auditors = [...a.auditors]; const pm = msgLine();
  const savePlan = h('button', { class: 'btn sm pri', type: 'button' }, 'Save plan');
  savePlan.onclick = async () => {
    const b = { ...Object.fromEntries(Object.entries(f).map(([k, x]) => [k, x.value])), auditors };
    if (a.status !== 'planned' && (b.planned_date !== a.planned_date || b.done_date !== (a.done_date || '') || JSON.stringify(auditors) !== JSON.stringify(a.auditors))) {
      const r = await askText('Why are you changing the plan after the observations were issued?', '', { title: 'Reason', ok: 'Save', required: true, input: { label: 'Reason' } }); if (r == null) return; b.reason = r;
    }
    try { await call('PUT', '/api/vendor/audits/' + id, b); ok(pm); } catch (e) { err(pm, e); }
  };
  // checklist
  const cl = a.checklist.map((c) => ({ ...c })); const cm = msgLine();
  const clRows = cl.map((c) => h('tr', {}, h('td', { 'data-label': 'Topic' }, c.topic),
    h('td', { 'data-label': 'Result' }, (() => { const x = sel('result', { '': '—', ok: 'Satisfactory', obs: 'Observation', na: 'Not applicable' }, c.result, { disabled: !edit, 'aria-label': 'Result: ' + c.topic }); x.onchange = () => { c.result = x.value; }; return x; })()),
    h('td', { 'data-label': 'Note' }, (() => { const x = h('input', { type: 'text', value: c.note, disabled: !edit, 'aria-label': 'Note: ' + c.topic }); x.oninput = () => { c.note = x.value; }; return x; })())));
  const saveCl = h('button', { class: 'btn sm', type: 'button', onclick: async () => { try { await call('PUT', '/api/vendor/audits/' + id, { checklist: cl }); ok(cm); } catch (e) { err(cm, e); } } }, 'Save checklist');
  const counts = { done: cl.filter((c) => c.result).length };
  // actions
  const acts = [];
  if (R.vendor_manage && a.status === 'planned') acts.push(h('button', { class: 'btn pri', type: 'button', onclick: async () => {
    const done = f.done_date.value || today(); const due = f.response_due.value || addMonths(done, 1);
    if (await askConfirm(`Issue ${a.observations.length} observation${a.observations.length === 1 ? '' : 's'} to ${a.supplier}?\n\nAudit done on ${fmtDay(done)}; the supplier's response is due by ${fmtDay(due)}. After this no observation can be added.`, { title: 'Issue to supplier', ok: 'Issue' }))
      post(`/api/vendor/audits/${id}/issue`, { done_date: done, response_due: due });
  } }, 'Issue to supplier'));
  const closeBox = h('span');
  if (R.vendor_manage && a.status === 'issued' && a.observations.every((o) => o.status === 'closed')) {
    const oc = sel('outcome', { '': 'Outcome…', acceptable: 'Acceptable', 'acceptable with CAPA': 'Acceptable with CAPA', 'not acceptable': 'Not acceptable' }, '', { 'aria-label': 'Audit outcome' });
    closeBox.replaceChildren(oc, ' ', h('button', { class: 'btn pri', type: 'button', onclick: () => post(`/api/vendor/audits/${id}/close`, { outcome: oc.value }) }, 'Close audit'));
  }
  const at = a.status === 'planned' ? (a.done_date ? 1 : 0) : a.status === 'issued' ? 2 : 3;
  $app().replaceChildren(
    backLink('#/supplier/' + a.supplier_id, a.supplier),
    pageHead(a.title, [a.supplier, MODES[a.mode], s ? `${s.risk_class} risk` : ''].filter(Boolean).join(' · ')),
    miniSteps(['Planned', 'Audit done', 'Observations issued', 'Responses and CAPAs closed'], at, a.status === 'closed', VSTEP_TIPS),
    h('div', { class: 'panel' }, h('div', { class: 'row modb-head' }, h('h2', {}, 'Plan'), pill(...STATUS[a.status]), a.outcome ? pill('Outcome: ' + a.outcome, a.outcome === 'not acceptable' ? 'bad' : 'ok') : null),
      h('div', { class: 'fieldgrid' }, field('Planned date', f.planned_date), field('Audit done on', f.done_date), field('Supplier response due', f.response_due), field('Scope', f.scope, { wide: true }),
        h('div', { class: 'f wide' }, h('span', {}, 'Auditors'), personPicker({ list: auditors, linked: a.people_linked, label: 'Find an auditor…', disabled: !edit }))),
      edit ? h('div', { class: 'row modb-gap' }, savePlan, pm) : null,
      acts.length || closeBox.childNodes.length ? h('div', { class: 'row modb-gap' }, acts, closeBox) : null),
    h('details', { class: 'panel', ...(a.status === 'planned' ? { open: true } : {}) }, h('summary', {}, `Checklist (${counts.done} of ${cl.length} topics answered)`),
      h('div', { class: 'modb-tw' }, h('table', { class: 'modb-table stack' }, h('thead', {}, h('tr', {}, h('th', {}, 'Topic'), h('th', {}, 'Result'), h('th', {}, 'Note'))), h('tbody', {}, clRows))),
      edit ? h('div', { class: 'row modb-gap' }, saveCl, cm) : null),
    h('h2', { class: 'modb-h2' }, `Observations (${a.observations.length})`),
    h('div', { class: 'vobs' }, a.observations.length ? a.observations.map((o) => vObsCard(a, o, reload)) : h('p', { class: 'muted' }, 'No observations.'),
      R.vendor_manage && a.status === 'planned' ? vAddObs(a, reload) : null),
    trailBox(a.trail));
}

function vObsCard(a, o, reload) {
  const R = a.rights; const id = a.id; const can = R.vendor_manage && a.status === 'issued' && o.status === 'open';
  const body = h('div');
  const respForm = () => {
    const resp = h('textarea', { name: 'response', rows: 3 }, o.response); const capa = h('textarea', { name: 'capa', rows: 2 }, o.capa);
    const tcd = h('input', { type: 'date', name: 'supplier_tcd', value: o.supplier_tcd || '' }); const ev = h('input', { type: 'text', name: 'evidence', value: o.evidence, placeholder: 'e.g. report RR-12, photos, training record' });
    const m = msgLine(); const go = h('button', { class: 'btn pri sm', type: 'button' }, 'Save response');
    go.onclick = async () => { go.disabled = true; try { await call('PUT', `/api/vendor/audits/${id}/observations/${o.id}`, { response: resp.value, capa: capa.value, supplier_tcd: tcd.value, evidence: ev.value }); reload(); } catch (e) { err(m, e); go.disabled = false; } };
    body.replaceChildren(h('div', { class: 'fieldgrid modb-gap' }, field('Supplier\'s response (root cause and correction)', resp, { wide: true, required: true }), field('Supplier\'s CAPA', capa, { wide: true, required: true }),
      field('Supplier\'s target date', tcd, { required: true }), field('Evidence', ev, { wide: true })), h('div', { class: 'row modb-gap' }, go, h('button', { class: 'btn sm', type: 'button', onclick: () => body.replaceChildren() }, 'Cancel'), m));
  };
  const btns = [];
  if (can && ['waiting', 'again', 'review'].includes(o.stage)) btns.push(h('button', { class: 'btn sm' + (o.stage === 'review' ? '' : ' pri'), type: 'button', onclick: respForm }, o.response ? 'Edit supplier response' : 'Enter supplier response'));
  if (can && o.stage === 'review') {
    btns.push(h('button', { class: 'btn sm pri', type: 'button', onclick: async () => { if (await askConfirm('Accept the supplier\'s response and CAPA? The CAPA target date is then tracked.', { ok: 'Accept' })) { try { await call('POST', `/api/vendor/audits/${id}/observations/${o.id}/review`, { decision: 'accepted' }); reload(); } catch (e) { tell(e.message); } } } }, 'Accept'));
    btns.push(h('button', { class: 'btn sm', type: 'button', onclick: async () => { const n = await askText('What must the supplier add or change?', '', { title: 'Ask again', ok: 'Ask again', required: true, input: { label: 'Note to the supplier', multiline: true } }); if (n != null) { try { await call('POST', `/api/vendor/audits/${id}/observations/${o.id}/review`, { decision: 'ask again', note: n }); reload(); } catch (e) { tell(e.message); } } } }, 'Ask again'));
  }
  if (can && o.stage === 'capa') btns.push(h('button', { class: 'btn sm', type: 'button', onclick: async () => { const n = await askText('How did you check the CAPA is done? (evidence seen)', '', { title: `Close observation ${o.no}`, ok: 'Close', required: true, input: { label: 'Evidence seen', multiline: true } }); if (n != null) { try { await call('POST', `/api/vendor/audits/${id}/observations/${o.id}/close`, { note: n }); reload(); } catch (e) { tell(e.message); } } } }, 'Close (CAPA done)'));
  const [st, tone] = STAGE[o.stage];
  return h('article', { class: 'panel obs-card' + (o.overdue ? ' obs-late' : '') + (o.status === 'closed' ? ' obs-done' : '') },
    h('div', { class: 'row obs-h' }, h('h3', {}, `Observation ${o.no}`), classPill(o.classification), a.status !== 'planned' ? pill(st, tone) : null, o.overdue ? pill('Overdue', 'bad') : null),
    h('p', { class: 'obs-text' }, o.text),
    h('div', { class: 'small muted' }, [o.topic, o.response_due && a.status !== 'planned' && 'Response due ' + fmtDay(o.response_due)].filter(Boolean).join(' · ')),
    o.response ? h('div', { class: 'vresp' }, kv([['Supplier\'s response', o.response], ['CAPA', o.capa], ['Target date', fmtDay(o.supplier_tcd)], ['Evidence', o.evidence], ['Entered', `${o.responded_by}, ${fmtWhen(o.responded_at)}`],
      ['Our review', o.review ? `${o.review === 'accepted' ? 'Accepted' : 'Asked again'} by ${o.reviewed_by}, ${fmtWhen(o.reviewed_at)}${o.review_note ? ': ' + o.review_note : ''}` : '']])) : null,
    o.status === 'closed' ? h('p', { class: 'small' }, `Closed by ${o.closed_by}, ${fmtWhen(o.closed_at)}: ${o.closure_note}`) : null,
    btns.length ? h('div', { class: 'row modb-gap' }, btns) : null, body);
}
function vAddObs(a, reload) {
  const text = h('textarea', { name: 'text', rows: 3 }); const cls = sel('classification', { '': 'Choose…', ...a.classes }, '');
  const topic = sel('topic', opts(a.checklist.map((c) => c.topic), '—'), ''); const m = msgLine();
  const go = h('button', { class: 'btn pri', type: 'button' }, 'Add observation');
  go.onclick = async () => { go.disabled = true; try { await call('POST', `/api/vendor/audits/${a.id}/observations`, { text: text.value, classification: cls.value, topic: topic.value }); reload(); } catch (e) { err(m, e); go.disabled = false; } };
  return h('div', { class: 'panel obs-add' }, h('h3', {}, 'Add an observation for the supplier'),
    h('div', { class: 'fieldgrid' }, field('Observation', text, { wide: true, required: true }), field('Classification', cls, { required: true }), field('Topic', topic)), h('div', { class: 'row modb-gap' }, go, m));
}
