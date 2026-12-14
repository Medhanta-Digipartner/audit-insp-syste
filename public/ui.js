// Shared screen parts of the UI revamp (owner 13 Dec 2026: "more user friendly and good looking; same functions"):
// in-page dialogs in place of the browser's confirm / alert / prompt (same texts, same outcomes), the page head, the
// steps bar (owner 14 Dec: Template finalised → Audit points finalised → Team finalised → Audit started → Auditor points
// answered → Verifier points verified → Re-verifier verified → Audit closed), task cards and status
// badges. Front end only: nothing here calls the server. All text goes in via textContent (h()).
import { h, add } from './app.js';

// ---------- dialogs ----------
// dialog({ title, text, input, ok, cancel, danger }) -> Promise: true / false (confirm), the typed text / null (prompt).
// The browser's own dialogs blocked the page and looked foreign; these keep the wording and the result.
let openDlg = null;
export function dialog({ title = '', text = '', input = null, ok = 'OK', cancel = 'Cancel', danger = false, required = false } = {}) {
  if (openDlg) openDlg.close(false);
  return new Promise((resolve) => {
    const prev = document.activeElement;
    const field = input ? h(input.multiline ? 'textarea' : 'input', { type: 'text', class: 'dlg-in', 'aria-label': input.label || title || 'Answer', placeholder: input.placeholder || '' }) : null;
    if (field) field.value = input.value || '';
    const err = h('div', { class: 'err small dlg-err', role: 'alert' });
    const okB = h('button', { type: 'button', class: 'btn ' + (danger ? 'dangerpri' : 'pri') }, ok);
    const noB = cancel ? h('button', { type: 'button', class: 'btn' }, cancel) : null;
    const id = 'dlg' + Math.random().toString(36).slice(2, 8);
    const box = h('div', { class: 'dlg', role: 'dialog', 'aria-modal': 'true', 'aria-labelledby': id + 't' },
      title ? h('h2', { id: id + 't', class: 'dlg-t' }, title) : null,
      String(text).split('\n\n').filter(Boolean).map((p) => h('p', { class: 'dlg-p' }, p)),
      field ? h('label', { class: 'f' }, input.label ? h('span', {}, input.label, required ? h('span', { class: 'req', 'aria-hidden': 'true' }, ' *') : null) : null, field) : null, err,
      h('div', { class: 'dlg-b' }, noB, okB));
    const back = h('div', { class: 'dlg-back' }, box);
    const close = (v) => { if (!back.isConnected) return; back.remove(); openDlg = null; document.removeEventListener('keydown', key, true); prev?.focus?.(); resolve(v); };
    const accept = () => {
      if (!field) return close(true);
      if (required && !field.value.trim()) { err.textContent = 'Required: type it first.'; field.setAttribute('aria-invalid', 'true'); field.focus(); return; }
      close(field.value);
    };
    const key = (e) => {
      if (e.key === 'Escape') { e.preventDefault(); close(field ? null : false); }
      else if (e.key === 'Enter' && field && !input.multiline) { e.preventDefault(); accept(); }
      else if (e.key === 'Tab') { // keep the focus inside the dialog
        const f = [...box.querySelectorAll('button, input, textarea')]; const i = f.indexOf(document.activeElement);
        if (e.shiftKey && i <= 0) { e.preventDefault(); f[f.length - 1].focus(); } else if (!e.shiftKey && i === f.length - 1) { e.preventDefault(); f[0].focus(); }
      }
    };
    okB.onclick = accept; if (noB) noB.onclick = () => close(field ? null : false);
    back.addEventListener('mousedown', (e) => { if (e.target === back && cancel) close(field ? null : false); });
    document.addEventListener('keydown', key, true);
    document.body.append(back); openDlg = { close };
    (field || okB).focus();
  });
}
export const askConfirm = (text, o = {}) => dialog({ text, ok: 'OK', ...o });
export const tell = (text, o = {}) => dialog({ text, ok: 'OK', cancel: null, ...o });
export const askText = (text, value = '', o = {}) => dialog({ text, input: { value, ...(o.input || {}) }, ...o });

// ---------- page head: title, a short line, the actions (the primary one first) ----------
export function pageHead(title, sub, ...actions) {
  const acts = actions.flat(9).filter(Boolean);
  return h('div', { class: 'phead' }, h('div', { class: 'phead-t' }, h('h1', {}, title), sub ? h('p', { class: 'phead-s' }, sub) : null),
    acts.length ? h('div', { class: 'phead-a' }, acts) : null);
}

// ---------- steps bar ----------
// owner 14 Dec 2026: the 8 labels, each a milestone; the current step is the one being worked towards
export const STEPS = ['Template finalised', 'Audit points finalised', 'Team finalised', 'Audit started', 'Auditor points answered', 'Verifier points verified', 'Re-verifier verified', 'Audit closed'];
// at = index of the current step (0-7) = the next milestone, not reached yet; every step before it is done. done = true marks step "at" done too.
export function stepper(at, done = false) {
  const ol = stepList(at, done);
  // a narrow screen scrolls the bar: bring the current step into view once it is on the page
  requestAnimationFrame(() => requestAnimationFrame(() => { const n = ol.querySelector('[aria-current]'); if (n && ol.scrollWidth > ol.clientWidth) ol.scrollLeft = n.offsetLeft - ol.clientWidth / 2 + n.clientWidth / 2; }));
  return ol;
}
function stepList(at, done) {
  return h('ol', { class: 'steps', 'aria-label': 'Where this audit is' }, STEPS.map((s, i) => {
    const st = i < at || (done && i === at) ? 'done' : i === at ? 'now' : 'todo';
    // 1.28.61 (tester 14 Dec): the current step is the NEXT one, not reached yet: a hollow circle and a "Next" caption
    // (a filled one read as done, e.g. "Audit closed" while the audit is still open)
    return h('li', { class: 'step-' + st, ...(st === 'now' ? { 'aria-current': 'step' } : {}) }, h('span', { class: 'step-n', 'aria-hidden': 'true' }, st === 'done' ? '✓' : String(i + 1)), h('span', { class: 'step-l' }, s),
      st === 'now' ? h('span', { class: 'step-next' }, 'Next') : null);
  }));
}
// where an audit is, from what the page knows: planned (not started: the team is being set), lines answered / verified
// (verified or re-verified) / re-verified of the total, status. Closed audits: stepper(7, true).
export function auditStep({ status, planned, total = 0, answered = 0, verified, reverified = 0 }) {
  if (status && status !== 'open') return 7;
  if (planned) return 2;
  if (total && reverified >= total) return 7;
  if (total && (verified ?? reverified) >= total) return 6;
  if (total && answered >= total) return 5;
  return 4;
}

// ---------- task cards: "what do I need to do now" ----------
// list of { n, label, hint, tone ('todo' | 'ok' | 'info'), href? / onclick? }; zero counts look calm
export function taskCards(list) {
  return h('div', { class: 'tasks' }, list.filter(Boolean).map((t) => {
    const tag = t.href ? 'a' : t.onclick ? 'button' : 'div';
    return h(tag, { class: 'task tone-' + (t.n ? t.tone || 'todo' : 'zero'), ...(t.href ? { href: t.href } : {}), ...(t.onclick ? { type: 'button', onclick: t.onclick } : {}) },
      h('span', { class: 'task-n' }, String(t.n)), h('span', { class: 'task-l' }, t.label), t.hint ? h('span', { class: 'task-h' }, t.hint) : null);
  }));
}
// a list section: title with a count, then its rows (or the empty text)
export function section(title, count, rows, empty, extra) {
  return h('section', { class: 'sec' }, h('div', { class: 'sec-h' }, h('h2', {}, title, count != null ? h('span', { class: 'count' }, String(count)) : null), extra || null),
    h('div', { class: 'panel list' }, rows.length ? rows : h('p', { class: 'empty' }, empty)));
}
// one list row: main part (title + badges, lines) and the actions (primary first)
export function listRow({ title, badges = [], lines = [], extra = null, actions = [], tone = '' }) {
  return h('div', { class: 'li' + (tone ? ' li-' + tone : '') }, h('div', { class: 'li-m' }, h('div', { class: 'ctitle' }, h('span', { class: 'li-name' }, title), badges.filter(Boolean)),
    lines.filter(Boolean).map((l) => (l instanceof Node ? l : h('div', { class: 'small muted' }, l))), extra),
  h('div', { class: 'row li-a' }, actions));
}
// status badge: tone = ok / bad / warn / info / brand / muted
export const pill = (text, tone = 'muted') => h('span', { class: 'pill pill-' + tone }, text);
// "← Back to audit" style link above a page title
export const backLink = (href, label) => h('a', { class: 'back noprint', href }, '← ', label);
// secondary actions of a row folded into one "More" menu (the primary action stays visible next to it)
export function moreMenu(items, label = 'More') {
  const list = items.flat(9).filter(Boolean); if (!list.length) return null;
  const d = h('details', { class: 'more' }, h('summary', { class: 'btn sm', 'aria-label': label + ' actions' }, label, ' ▾'), h('div', { class: 'more-m', role: 'menu' }, list));
  d.addEventListener('click', (e) => { if (e.target.closest('.more-m > *')) d.open = false; });
  return d;
}
// one listener for every menu: a click outside an open menu closes it
document.addEventListener('click', (e) => { for (const d of document.querySelectorAll('details.more[open]')) if (!d.contains(e.target)) d.open = false; });
export const req = () => h('span', { class: 'req', title: 'required' }, ' *');
export { add };
