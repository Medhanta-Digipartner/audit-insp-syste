// Hover / tap help on every term (D64, owner's standing UI rule: "hover/tap help on every term, plain 'use it when'
// lines"). One glossary: the words CLEAR uses, in plain English, each with when to use it. decorate() marks the first
// time a term appears in a page's headings, labels and table heads (never inside buttons, links, fields or dialogs);
// hovering, focusing or tapping it shows the help. Any element with data-tip gets the same help box. The glossary page
// (#/glossary) lists them all. Front end only; text via textContent.
import { h } from './app.js';
import { pageHead } from './ui.js';

export const GLOSSARY = [
  ['Internal audit', 'An audit of our own plant by our own trained auditors (self-inspection).', 'Every department at least once a year (EU GMP Chapter 9, Schedule M).', 'Sections'],
  ['External audit', 'An inspection of our plant by a regulator, a customer or a certification body.', 'After an inspection: record their observations and answer them in a compliance report.', 'Sections'],
  ['Vendor audit', 'An audit we do at one of our suppliers.', 'Before approving a supplier, and again at the interval its risk class gives.', 'Sections'],
  ['Gap assessment', 'One list of every gap found by internal, external and vendor audits, with its CAPA, owner and target date.', 'To see where the plant stands before an inspection, or for the management review.', 'Sections'],
  ['Self-inspection', 'The GMP name for an internal audit.', 'Same as Internal audit.', 'Sections'],
  ['Audit programme', 'The plan of all audits of the year: which department, when and who leads.', 'To check every department is covered once a year.', 'Planning'],
  ['Schedule', 'The calendar of planned internal audits, per department, with the responsible lead auditor.', 'To plan, move or cancel an audit (a reason is kept for every change).', 'Planning'],
  ['Coverage', 'Whether each department is planned this year and was audited in the last 12 months.', 'To find departments nobody has audited.', 'Planning'],
  ['Overdue', 'The planned or due date has passed and the item is not closed.', 'Look at these first.', 'Planning'],
  ['Template', 'The list of audit points an audit uses: markets, plant types and what was removed or added.', 'The HoD makes the shell; the lead auditor sets the points and finalises it.', 'Internal audit'],
  ['Audit point', 'One thing to check, in our own words, with the evidence to look at and the regulation clauses behind it.', 'The auditor answers each point on the floor.', 'Internal audit'],
  ['Lead auditor', 'The person responsible for one audit: sets the points, assigns the team and starts it.', 'Needs the lead auditor qualification.', 'Roles'],
  ['Auditor', 'The audit team member who answers the points.', 'Works on the floor, tablet in hand.', 'Roles'],
  ['Verifier', 'Checks each answer of the auditor: accepts it or sends it back with a reason.', 'After the auditor answered.', 'Roles'],
  ['Re-verifier', 'The last check of each point before the audit can close.', 'After the verifier accepted.', 'Roles'],
  ['Final approver', 'Reviews the closing summary and approves or rejects the closing of the audit.', 'When every point is re-verified.', 'Roles'],
  ['HoD', 'Head of department (QA): makes templates, plans the schedule and manages the audit programme.', 'Owns the programme.', 'Roles'],
  ['Finding', 'A point that was not met, with what was seen.', 'Each finding gets a grade and, when needed, a CAPA.', 'Findings'],
  ['Observation', 'A finding written by an inspector or by our vendor auditor.', 'Answer it in the compliance report (external) or ask the supplier for a response (vendor).', 'Findings'],
  ['Critical', 'A finding that could harm patients or shows a serious GMP failure.', 'Act at once; it needs a CAPA.', 'Findings'],
  ['Major', 'A significant deviation from GMP that is not critical.', 'Needs a CAPA with a target date.', 'Findings'],
  ['Minor', 'A small deviation from GMP.', 'Correct it; a CAPA when it repeats.', 'Findings'],
  ['Repeat', 'A finding that was also seen in an earlier audit (same department or area, alike words).', 'A repeat shows the earlier CAPA did not work.', 'Findings'],
  ['Not compliant', 'The requirement is not met.', 'Give the grade and what was seen.', 'Findings'],
  ['Partially compliant', 'The requirement is only partly met.', 'Say what is missing.', 'Findings'],
  ['CAPA', 'Corrective and preventive action: what is done so the problem does not happen again.', 'For every finding that needs more than a quick correction.', 'CAPA'],
  ['CAPA request', 'What CLEAR sends to ASSURE (QMS) so the CAPA is raised and followed there.', 'The final approver (internal) or the HoD (external) sends them once the findings are decided.', 'CAPA'],
  ['TCD', 'Target completion date: the date the CAPA must be done by.', 'Set it in the compliance report or in QMS.', 'CAPA'],
  ['Root cause', 'Why the problem happened (not what happened).', 'Write it yourself; the AI gives no root cause.', 'CAPA'],
  ['Correction', 'What was done at once to fix this case.', 'Before the CAPA.', 'CAPA'],
  ['Corrective action', 'What removes the cause of this problem.', 'Part of the CAPA.', 'CAPA'],
  ['Preventive action', 'What stops the same problem elsewhere or in the future.', 'Part of the CAPA.', 'CAPA'],
  ['Compliance report', 'Our answer to the observations of an external audit: root cause, actions, TCD and owner per observation.', 'Reviewed, then approved and signed by another person, then submitted.', 'External audit'],
  ['Form 483', 'The list of observations the US FDA gives at the end of an inspection.', 'The response is due 15 working days after the last day.', 'External audit'],
  ['Response due', 'The date our answer must reach the inspector, customer or supplier.', 'Watch it: overdue answers are a finding themselves.', 'External audit'],
  ['Supplier', 'A company we buy materials or services from.', 'Picked from master data when linked.', 'Vendor audit'],
  ['Risk class', 'High, medium or low, from three questions: material criticality, quality history and regulatory status.', 'It sets how often the supplier is audited (1, 2 or 3 years).', 'Vendor audit'],
  ['Qualification', 'Whether a supplier is approved, conditional or disqualified (from ASSURE when linked).', 'Check it before buying.', 'Vendor audit'],
  ['Auditor qualification', 'The trainings, tests and audit experience an auditor needs, and until when they are valid.', 'Before choosing a lead auditor or team.', 'Auditors'],
  ['Requalification', 'Passing the required items again before their validity ends.', 'Due within 30 days: plan the test now.', 'Auditors'],
  ['ALCOA+', 'Data integrity: records are Attributable, Legible, Contemporaneous, Original, Accurate, plus complete, consistent, enduring and available.', 'A required item for every auditor.', 'Auditors'],
  ['ISO 19011', 'The international guide to auditing management systems.', 'A required item for lead auditors.', 'Auditors'],
  ['Schedule M', 'India\u2019s GMP rules (Revised Schedule M, 2023).', 'For Indian plants and their inspections.', 'Regulations'],
  ['EU GMP', 'The EU\u2019s GMP guide (EudraLex Volume 4).', 'For plants that export to the EU.', 'Regulations'],
  ['21 CFR', 'The US FDA\u2019s GMP rules (Parts 210, 211 and 11).', 'For plants that export to the US.', 'Regulations'],
  ['Audit Assistant', 'Checks the plant data of the connected products and fills drafts; people still answer, verify and re-verify.', 'Before or during an audit, to find what to look at.', 'AI'],
  ['Evidence', 'What was seen: SOPs, records, observations on the floor, photos.', 'Name it in every answer.', 'Findings'],
  ['Closing summary', 'Everything the final approver needs before closing: results, findings, CAPAs.', 'At the end of an internal audit.', 'Internal audit'],
];
const BY = new Map(GLOSSARY.map(([t, d, u]) => [t.toLowerCase(), { t, d, u }]));
export const define = (term) => BY.get(String(term).toLowerCase()) || null;
// longest first, so "CAPA request" wins over "CAPA"
const TERMS = [...GLOSSARY.map(([t]) => t)].sort((a, b) => b.length - a.length);
const esc = (s) => s.replace(/[.*+?^${}()|[\]\\/]/g, '\\$&');
const RX = new RegExp(`(^|[^A-Za-z0-9])(${TERMS.map(esc).join('|')})(?![A-Za-z0-9])`, 'i');

/** A term with its help: hover, focus or tap shows the plain meaning and when to use it. */
export function tip(word, term = word) {
  const g = define(term); if (!g) return word;
  return h('span', { class: 'tip', tabindex: '0', role: 'button', 'data-tip': `${g.d} Use it when: ${g.u}`, 'aria-label': `${word}: ${g.d} Use it when: ${g.u}` }, word);
}

// where terms are marked (headings, labels, table heads, tiles); never in controls, links, dialogs or the hero
const WHERE = '.phead-s, .task-l, .task-h, .kpi-l, .tl, .sec-h h2, .modb-h2, .modb-head h2, .gap-chart h3, table thead th, .kv dt, label.f > span:first-child, .qlegend, .slegend';
const SKIP = 'a, button, select, option, input, textarea, .tip, [data-peek], .dlg, .hero, .noprint.replay, summary';
let used = new Set();
export function resetTips() { used = new Set(); }
/** Mark the first appearance of each glossary term inside root (once per page). */
export function decorate(root) {
  if (!root || document.body.classList.contains('field')) return;
  for (const el of root.querySelectorAll(WHERE)) {
    if (el.closest(SKIP) || el.dataset.tipped) continue;
    el.dataset.tipped = '1';
    const walker = document.createTreeWalker(el, NodeFilter.SHOW_TEXT, { acceptNode: (n) => (n.parentElement.closest(SKIP) ? NodeFilter.FILTER_REJECT : NodeFilter.FILTER_ACCEPT) });
    const nodes = []; for (let n = walker.nextNode(); n; n = walker.nextNode()) nodes.push(n);
    for (const n of nodes) {
      const m = RX.exec(n.nodeValue); if (!m) continue;
      const key = m[2].toLowerCase(); if (used.has(key)) continue;
      used.add(key);
      const at = m.index + m[1].length; const word = n.nodeValue.slice(at, at + m[2].length);
      const rest = n.splitText(at); rest.nodeValue = rest.nodeValue.slice(word.length);
      n.parentNode.insertBefore(tip(word, key), rest);
      break; // one term per element keeps headings calm
    }
  }
}

// ---------- the help box: one for the page, next to the element being hovered, focused or tapped ----------
let box = null, cur = null;
function ensure() { if (!box) { box = h('div', { class: 'tipbox', role: 'tooltip', id: 'tipbox', hidden: true }); document.body.append(box); } return box; }
function showTip(el) {
  const text = el.getAttribute('data-tip'); if (!text) return;
  const b = ensure(); cur = el; b.textContent = '';
  const [main, use] = text.split(' Use it when: ');
  b.append(...[h('span', { class: 'tipbox-t' }, main), use ? h('span', { class: 'tipbox-u' }, h('b', {}, 'Use it when: '), use) : null].filter(Boolean)); // append(null) would print "null"
  b.hidden = false; el.setAttribute('aria-describedby', 'tipbox');
  const r = el.getBoundingClientRect(); const bw = Math.min(320, window.innerWidth - 16); b.style.maxWidth = bw + 'px';
  const bh = b.offsetHeight; const above = r.top > bh + 14;
  const left = Math.max(8, Math.min(window.innerWidth - b.offsetWidth - 8, r.left + r.width / 2 - b.offsetWidth / 2));
  b.style.left = left + window.scrollX + 'px'; b.style.top = (above ? r.top - bh - 10 : r.bottom + 10) + window.scrollY + 'px';
  b.classList.toggle('below', !above); b.style.setProperty('--ax', `${Math.max(12, Math.min(b.offsetWidth - 12, r.left + r.width / 2 - left))}px`);
}
function hideTip() { if (box) box.hidden = true; cur?.removeAttribute('aria-describedby'); cur = null; }
let installed = false;
export function installTips() {
  if (installed) return; installed = true;
  const target = (e) => e.target instanceof Element ? e.target.closest('[data-tip]') : null;
  document.addEventListener('mouseover', (e) => { const t = target(e); if (t && t !== cur) showTip(t); else if (!t && cur && !box?.contains(e.target)) hideTip(); });
  document.addEventListener('focusin', (e) => { const t = target(e); if (t) showTip(t); else hideTip(); });
  document.addEventListener('click', (e) => { const t = e.target instanceof Element ? e.target.closest('.tip') : null; if (t) { e.preventDefault(); if (cur === t && !box.hidden) hideTip(); else showTip(t); } });
  document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && cur) hideTip(); if ((e.key === 'Enter' || e.key === ' ') && e.target instanceof Element && e.target.matches('.tip')) { e.preventDefault(); showTip(e.target); } });
  window.addEventListener('scroll', () => cur && hideTip(), { passive: true });
  window.addEventListener('hashchange', hideTip);
}

// ---------- the glossary page ----------
export function viewGlossary() {
  const $app = document.getElementById('app');
  const groups = [...new Set(GLOSSARY.map((g) => g[3]))];
  const q = h('input', { type: 'search', placeholder: 'Find a word…', 'aria-label': 'Find a word', class: 'lfilter' });
  const list = h('div', { class: 'gl-groups' }, groups.map((g) => h('section', { class: 'gl-group' }, h('h2', {}, g),
    h('dl', { class: 'gl-list' }, GLOSSARY.filter((x) => x[3] === g).map(([t, d, u]) => h('div', { class: 'gl-item' }, h('dt', {}, t), h('dd', {}, d, h('span', { class: 'gl-use' }, h('b', {}, 'Use it when: '), u))))))));
  q.addEventListener('input', () => { const s = q.value.trim().toLowerCase();
    for (const it of list.querySelectorAll('.gl-item')) it.hidden = !!s && !it.textContent.toLowerCase().includes(s);
    for (const g of list.querySelectorAll('.gl-group')) g.hidden = ![...g.querySelectorAll('.gl-item')].some((x) => !x.hidden); });
  $app.replaceChildren(pageHead('Glossary', 'Every word CLEAR uses, in plain English, with when to use it. The same help shows when you hover or tap a dotted word anywhere.'),
    h('div', { class: 'gl-find' }, q), list);
}
