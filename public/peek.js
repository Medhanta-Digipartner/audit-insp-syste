// Hover previews (D64, "the same way" as ASSURE's record peek): hovering (or focusing) a record in CLEAR shows a small
// card with its facts: an internal audit, an external audit, a vendor audit, a supplier, a department (its schedule and
// coverage) or an auditor (qualification). Marked by data-peek="<kind>:<id>" or found from the link itself (#/audit/<id>,
// #/closing/<id>, #/external/<id>, #/vaudit/<id>, #/supplier/<id>). The data comes from the SAME read endpoints the pages
// use, so a person sees only what the page would show them (no new API, no new right); a refused read shows no card.
// Front end only; text via textContent.
import { h, ME } from './app.js';
import { fmtDay } from './clock.js';
import { pill } from './ui.js';

const cache = new Map(); // url -> Promise (per page view: cleared on every route change)
const get = (url) => {
  if (!cache.has(url)) cache.set(url, fetch(url, { headers: { 'X-Requested-With': 'mac' } }).then((r) => (r.ok ? r.json() : null)).catch(() => null));
  return cache.get(url);
};
export function clearPeek() { cache.clear(); hide(); }
const LINKS = [[/^#\/(?:audit|closing)\/(\d+)$/, 'audit'], [/^#\/external\/(\d+)$/, 'ext'], [/^#\/vaudit\/(\d+)$/, 'vaudit'], [/^#\/supplier\/(\d+)$/, 'supplier']];
function keyOf(el) {
  if (el.dataset.peek) return el.dataset.peek;
  const href = el.getAttribute('href') || '';
  for (const [rx, kind] of LINKS) { const m = rx.exec(href); if (m) return `${kind}:${m[1]}`; }
  return null;
}
const facts = (pairs) => h('dl', { class: 'pk-kv' }, pairs.filter(([, v]) => v != null && v !== '').map(([k, v]) => [h('dt', {}, k), h('dd', {}, v)]));
const bar = (parts, total) => h('span', { class: 'pk-bar', 'aria-hidden': 'true' }, parts.map(([n, c]) => (n ? h('i', { class: c, style: `width:${(100 * n) / Math.max(1, total)}%` }) : null)));
const card = (kind, title, tags, body) => h('div', { class: 'pk-in' }, h('span', { class: 'pk-k' }, kind), h('b', { class: 'pk-t' }, title), tags?.length ? h('span', { class: 'pk-tags' }, tags.filter(Boolean)) : null, body);

const BUILD = {
  async audit(id) {
    if (!ME?.role) return null;
    const list = await get('/api/audits'); const a = list?.find((x) => String(x.id) === String(id)); if (!a) return null;
    const st = a.status === 'withdrawn' ? pill('Withdrawn', 'muted') : a.status !== 'open' ? pill('Closed', 'muted') : a.planned ? pill('Not started', 'warn') : a.ready ? pill('Ready for closing', 'ok') : pill('In progress', 'info');
    const notMet = (a.no || 0) + (a.partial || 0) + (a.cond || 0);
    return card('Internal audit', a.name, [st], [facts([['Lead auditor', a.auditor], ['Date', fmtDay(a.audit_date)], ['Template', a.template_name], ['Site', a.site]]),
      a.total ? h('div', { class: 'pk-prog' }, bar([[a.yes, 'y'], [a.no, 'n'], [a.na, 'na']], a.total), h('span', {}, a.hod_view ? `${a.done}/${a.total} answered · results after closing` : `${a.done}/${a.total} answered${a.flow ? ` · not met: ${notMet}` : ''}`)) : null]);
  },
  async ext(id) {
    const a = await get('/api/external/' + id); if (!a) return null; const s = a.summary || {};
    return card('External audit', a.title, [pill(a.type_label, 'brand'), a.outcome ? pill(a.outcome, 'muted') : null, s.overdue ? pill(`${s.overdue} overdue`, 'bad') : null],
      [facts([['Audited by', [a.agency, a.body_name].filter(Boolean).join(' – ')], ['Dates', `${fmtDay(a.date_from)}${a.date_to && a.date_to !== a.date_from ? ' – ' + fmtDay(a.date_to) : ''}`], ['Report', a.report?.status], ['Response due', fmtDay(a.response_due)]]),
        h('div', { class: 'pk-line' }, `${s.total ?? a.observations?.length ?? 0} observations · ${s.open ?? 0} open · ${s.closed ?? 0} closed`)]);
  },
  async vaudit(id) {
    const a = await get('/api/vendor/audits/' + id); if (!a) return null; const c = a.counts || {};
    return card('Vendor audit', a.title || a.supplier, [pill({ planned: 'Planned', issued: 'Observations issued', closed: 'Closed' }[a.status] || a.status, a.status === 'closed' ? 'ok' : 'info'), c.overdue ? pill(`${c.overdue} overdue`, 'bad') : null],
      [facts([['Supplier', a.supplier || a.supplier_info?.name], ['Planned', fmtDay(a.planned_date)], ['Done', fmtDay(a.done_date)], ['Response due', fmtDay(a.response_due)]]),
        c.total != null ? h('div', { class: 'pk-line' }, `${c.total} observations · ${c.open ?? 0} open · ${c.waiting ?? 0} waiting for the supplier`) : null]);
  },
  async supplier(id) {
    const x = await get('/api/vendor/suppliers/' + id); const s = x?.supplier; if (!s) return null;
    return card('Supplier', s.name, [pill({ high: 'High risk', medium: 'Medium risk', low: 'Low risk' }[s.risk_class] || s.risk_class, { high: 'bad', medium: 'warn', low: 'ok' }[s.risk_class] || 'muted')],
      facts([['Code', s.code], ['Category', s.category], ['Last audit', fmtDay(s.last_audit) || 'never'], ['Next due', fmtDay(s.next_due)], ['Qualification', s.qual?.status]]));
  },
  async dept(name) {
    if (!ME?.role) return null;
    const S = await get('/api/schedule'); if (!S) return null;
    const c = S.coverage?.find((x) => x.department === name);
    const es = (S.entries || []).filter((e) => e.department === name && e.stage !== 'cancelled').sort((a, b) => (a.planned_date < b.planned_date ? -1 : 1));
    const next = es.find((e) => !['closed'].includes(e.stage));
    return card('Department', name, [c ? (c.planned ? pill(`${c.planned} planned in ${S.year}`, 'info') : pill('Not planned this year', 'bad')) : null, c ? (c.audited_12m ? pill('Audited in 12 months', 'ok') : pill('Not audited in 12 months', 'warn')) : null],
      facts([['Next audit', next ? `${fmtDay(next.planned_date)} · ${next.lead_name}${next.overdue ? ' · overdue' : ''}` : 'none planned'], ['Last closed', c?.last_closed ? fmtDay(c.last_closed) : '—']]));
  },
  async auditor(id) {
    if (!ME?.role) return null;
    const Q = await get('/api/quals'); const p = Q?.people?.find((x) => x.id === id); if (!p) return null;
    const tone = { qualified: 'ok', due: 'warn', expired: 'bad', not_qualified: 'bad' }[p.status] || 'muted';
    return card('Auditor', p.name, [pill(p.status_text || p.status, tone)],
      facts([['Level', { lead: 'Lead auditor', auditor: 'Auditor' }[p.level] || p.level], ['Valid until', fmtDay(p.valid_until)], ['Audits done', `${p.experience?.total ?? 0} (lead ${p.experience?.lead ?? 0} · team ${p.experience?.team ?? 0})`]]));
  },
};

let box = null, cur = null, timer = null, seq = 0;
function hide() { clearTimeout(timer); if (box) box.hidden = true; cur = null; }
async function show(el) {
  const key = keyOf(el); if (!key) return; const i = key.indexOf(':'); const kind = key.slice(0, i), id = key.slice(i + 1);
  if (!BUILD[kind]) return;
  const my = ++seq; cur = el;
  const body = await BUILD[kind](id).catch(() => null);
  if (my !== seq || cur !== el || !el.isConnected || !body) return;
  if (!box) { box = h('div', { class: 'peek', role: 'tooltip', hidden: true }); document.body.append(box); box.addEventListener('mouseleave', hide); }
  box.replaceChildren(body); box.hidden = false;
  const r = el.getBoundingClientRect(); const w = box.offsetWidth, bh = box.offsetHeight;
  const below = r.bottom + bh + 12 < window.innerHeight || r.top < bh + 12;
  box.style.left = Math.max(8, Math.min(window.innerWidth - w - 8, r.left)) + window.scrollX + 'px';
  box.style.top = (below ? r.bottom + 8 : r.top - bh - 8) + window.scrollY + 'px';
  box.classList.remove('in'); void box.offsetWidth; box.classList.add('in');
}
let installed = false;
export function installPeek() {
  if (installed) return; installed = true;
  const find = (t) => (t instanceof Element ? t.closest('[data-peek], a[href^="#/audit/"], a[href^="#/closing/"], a[href^="#/external/"], a[href^="#/vaudit/"], a[href^="#/supplier/"]') : null);
  document.addEventListener('mouseover', (e) => {
    if (box && box.contains(e.target)) { clearTimeout(timer); return; }
    const el = find(e.target);
    if (!el) { if (cur) { clearTimeout(timer); timer = setTimeout(hide, 180); } return; }
    if (el === cur) { clearTimeout(timer); return; }
    clearTimeout(timer); timer = setTimeout(() => show(el), 260);
  });
  document.addEventListener('focusin', (e) => { const el = find(e.target); if (el && el.matches('[data-peek]')) { clearTimeout(timer); timer = setTimeout(() => show(el), 260); } });
  document.addEventListener('keydown', (e) => { if (e.key === 'Escape') hide(); });
  window.addEventListener('scroll', () => cur && hide(), { passive: true });
  window.addEventListener('hashchange', clearPeek);
}
