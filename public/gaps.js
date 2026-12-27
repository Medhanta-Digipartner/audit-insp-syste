// Gap assessment screen (owner 27 Dec 2026, D59): one dashboard of the gaps found by internal audits (closed ones) and
// external audits, the CAPAs raised against them, their owner, TCD and status (QMS when sent), overdue and repeat gaps.
// Filters (source, department, status, dates) in one row; counts as tiles; simple bars by department, by GMP area and by
// month; the top recurring topics; the gap table (drill down to the audit); CSV export and print. Vendor observations on
// their own tab. Colours: status only (overdue red, open amber, closed green), always with a word next to them.
import { h, call } from './app.js';
import { pageHead, pill } from './ui.js';
import { classPill, fmtDay, sel, opts } from './external.js';

// the page: nulls and lists are flattened by h() (replaceChildren would print them as text)
const $app = () => ({ replaceChildren: (...k) => document.getElementById('app').replaceChildren(h('div', { class: 'modb' }, ...k)) });
const SRC = { internal: 'Internal audit', external: 'External audit', vendor: 'Vendor audit' };
const MON = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

export async function viewGaps() {
  const d = await call('GET', '/api/gaps');
  const F = { tab: 'audits', source: '', dept: '', status: '', from: '', to: '' };
  const root = h('div', { class: 'gap-dash' }); const body = h('div');
  const tabs = h('div', { class: 'gap-tabs noprint', role: 'tablist' });
  const filters = h('div', { class: 'gap-filters noprint' });
  const drawTabs = () => tabs.replaceChildren(...[['audits', 'Internal + external'], ['vendor', 'Vendor']].map(([k, l]) =>
    h('button', { type: 'button', role: 'tab', class: 'chip' + (F.tab === k ? ' on' : ''), 'aria-selected': String(F.tab === k), onclick: () => { F.tab = k; F.source = ''; F.dept = ''; drawTabs(); drawFilters(); draw(); } }, l)));
  const pool = () => d.items.filter((x) => (F.tab === 'vendor' ? x.source === 'vendor' : x.source !== 'vendor'));
  const drawFilters = () => {
    const depts = [...new Set(pool().map((x) => x.dept).filter(Boolean))].sort();
    const s = sel('source', { '': 'All sources', internal: 'Internal audits', external: 'External audits' }, F.source, { 'aria-label': 'Source' });
    const dp = sel('dept', opts(depts, F.tab === 'vendor' ? 'All suppliers' : 'All departments'), F.dept, { 'aria-label': F.tab === 'vendor' ? 'Supplier' : 'Department' });
    const st = sel('status', { '': 'Open and closed', open: 'Open', overdue: 'Overdue', closed: 'Closed', repeat: 'Repeat gaps' }, F.status, { 'aria-label': 'Status' });
    const fr = h('input', { type: 'date', name: 'from', value: F.from, 'aria-label': 'From date' }); const to = h('input', { type: 'date', name: 'to', value: F.to, 'aria-label': 'To date' });
    for (const [el, k] of [[s, 'source'], [dp, 'dept'], [st, 'status'], [fr, 'from'], [to, 'to']]) el.onchange = () => { F[k] = el.value; draw(); };
    filters.replaceChildren(...[F.tab === 'vendor' ? null : s, dp, st, h('span', { class: 'small muted' }, 'From'), fr, h('span', { class: 'small muted' }, 'to'), to].filter(Boolean));
  };
  const shown = () => pool().filter((x) => (!F.source || x.source === F.source) && (!F.dept || x.dept === F.dept) && (!F.from || (x.date || '') >= F.from) && (!F.to || (x.date || '') <= F.to)
    && (!F.status || (F.status === 'overdue' ? x.overdue : F.status === 'repeat' ? x.repeat?.length : x.status === F.status)));
  function draw() {
    const L = shown(); const n = (f) => L.filter(f).length;
    const tiles = [['Gaps', L.length, 't-all'], ['Open', n((x) => x.status === 'open'), 't-open'], ['Overdue', n((x) => x.overdue), 't-late'], ['Closed', n((x) => x.status === 'closed'), 't-done'],
      ['Critical', n((x) => x.classification === 'critical'), 't-n'], ['Major', n((x) => x.classification === 'major'), 't-n'], ['Minor', n((x) => x.classification === 'minor'), 't-n'],
      ...(F.tab === 'vendor' ? [] : [['Repeat gaps', n((x) => x.repeat?.length), 't-n'], ['CAPA not raised', n((x) => x.status === 'open' && x.capa.state === 'unsent'), 't-n']])];
    body.replaceChildren(
      h('div', { class: 'gap-tiles tiles' }, tiles.map(([l, v, c]) => h('div', { class: 'tile ' + c }, h('span', { class: 'tn' }, String(v)), h('span', { class: 'tl' }, l)))),
      L.length ? h('div', { class: 'gap-charts' },
        chart(F.tab === 'vendor' ? 'By supplier' : 'By department', group(L, (x) => x.dept || '—'), 8),
        chart(F.tab === 'vendor' ? 'By topic' : 'By GMP area / topic', group(L, (x) => x.topic || '—'), 8),
        chart('By month found', group(L, (x) => (x.date ? x.date.slice(0, 7) : '—')).sort((a, b) => (a.k < b.k ? -1 : 1)).map((r) => ({ ...r, label: r.k === '—' ? '—' : `${MON[Number(r.k.slice(5)) - 1]} ${r.k.slice(0, 4)}` })), 12, false),
        F.tab === 'vendor' ? null : chart('Top recurring topics (repeat gaps)', group(L.filter((x) => x.repeat?.length), (x) => x.topic || '—'), 6, true, 'No repeat gaps.'))
        : h('p', { class: 'empty panel' }, 'No gaps for these filters.'),
      h('div', { class: 'legend noprint' }, h('span', { class: 'lg lg-late' }), ' Overdue  ', h('span', { class: 'lg lg-open' }), ' Open (not overdue)  ', h('span', { class: 'lg lg-done' }), ' Closed'),
      table(L));
  }
  // counts per group: open (not overdue), overdue, closed
  function group(L, key) {
    const m = new Map();
    for (const x of L) { const k = key(x); const g = m.get(k) || { k, label: k, open: 0, late: 0, done: 0, n: 0 }; g.n++; if (x.status === 'closed') g.done++; else if (x.overdue) g.late++; else g.open++; m.set(k, g); }
    return [...m.values()].sort((a, b) => b.n - a.n);
  }
  function chart(title, rows, max, sorted = true, empty = 'Nothing yet.') {
    const list = sorted ? rows.slice(0, max) : rows.slice(-max); const top = Math.max(1, ...list.map((r) => r.n));
    return h('section', { class: 'panel gap-chart' }, h('h3', {}, title), list.length ? h('div', { class: 'chart' }, list.map((r) => {
      const seg = (v, c, w) => (v ? h('span', { class: 'cfill ' + c, style: `width:${(100 * v) / top}%`, title: `${r.label}: ${v} ${w}` }) : null);
      return h('div', { class: 'crow gap-crow' }, h('span', { class: 'clabel', title: r.label }, r.label),
        h('span', { class: 'ctrack gap-track', role: 'img', 'aria-label': `${r.label}: ${r.n} gaps, ${r.late} overdue, ${r.open} open, ${r.done} closed` }, seg(r.late, 'g-late', 'overdue'), seg(r.open, 'g-open', 'open'), seg(r.done, 'g-done', 'closed')),
        h('span', { class: 'cval' }, `${r.n}${r.late ? ` · ${r.late} overdue` : ''}`));
    }), rows.length > list.length ? h('div', { class: 'small muted' }, `+ ${rows.length - list.length} more`) : null) : h('p', { class: 'small muted' }, empty));
  }
  function table(L) {
    const rows = [...L].sort((a, b) => Number(b.overdue) - Number(a.overdue) || (a.status === 'open' ? -1 : 1) - (b.status === 'open' ? -1 : 1) || String(b.date).localeCompare(String(a.date)));
    return h('section', { class: 'sec' }, h('div', { class: 'sec-h' }, h('h2', {}, 'Gaps', h('span', { class: 'count' }, String(L.length)))),
      h('div', { class: 'panel modb-tw' }, h('table', { class: 'modb-table gap-table stack' },
        h('thead', {}, h('tr', {}, ['Gap', 'Source', F.tab === 'vendor' ? 'Supplier' : 'Department', 'Class', 'CAPA', 'Owner', 'TCD', 'Status'].map((x) => h('th', {}, x)))),
        h('tbody', {}, rows.map((x) => h('tr', { class: x.overdue ? 'gap-late' : '' },
          h('td', { 'data-label': 'Gap', class: 'gap-text' }, h('a', { href: x.link }, x.audit), h('span', { class: 'small muted' }, ` · ${x.finding} · ${fmtDay(x.date)}`), h('div', {}, x.text),
            x.repeat?.length ? h('div', { class: 'small' }, pill('Repeat', 'warn'), ' seen in ', x.repeat.map((r) => `${r.audit} (${fmtDay(r.date)})`).join('; ')) : null,
            h('div', { class: 'small muted' }, x.topic)),
          h('td', { 'data-label': 'Source' }, SRC[x.source]), h('td', { 'data-label': F.tab === 'vendor' ? 'Supplier' : 'Department' }, x.dept || '—'), h('td', { 'data-label': 'Class' }, classPill(x.classification)),
          h('td', { 'data-label': 'CAPA' }, capaText(x)), h('td', { 'data-label': 'Owner' }, x.capa.owner_text || x.capa.owner || '—'), h('td', { 'data-label': 'TCD' }, fmtDay(x.capa.tcd) || '—'),
          h('td', { 'data-label': 'Status' }, x.status === 'closed' ? pill('Closed', 'ok') : x.overdue ? pill('Overdue', 'bad') : pill('Open', 'warn'))))))));
  }
  const capaText = (x) => (x.capa.supplier ? (x.capa.state === 'open' ? 'Supplier CAPA accepted' : 'Waiting for the supplier')
    : x.capa.qms_number ? [x.capa.qms_link ? h('a', { href: x.capa.qms_link, target: '_blank', rel: 'noopener' }, x.capa.qms_number) : x.capa.qms_number, h('div', { class: 'small muted' }, x.capa.qms_status)]
      : { unsent: x.source === 'external' && x.capa.owner ? 'In the compliance report' : 'Not raised', waiting: 'Sent – waiting for QMS', unknown: 'QMS not readable', cancelled: 'Cancelled in QMS' }[x.capa.state] || x.capa.state);
  function csv() {
    const L = shown(); const q = (v) => `"${String(v ?? '').replace(/"/g, '""')}"`;
    const head = ['Source', 'Audit', 'Date', F.tab === 'vendor' ? 'Supplier' : 'Department', 'GMP area / topic', 'Finding', 'Gap', 'Classification', 'Status', 'Overdue', 'Repeat', 'CAPA', 'CAPA status', 'Owner', 'TCD'];
    const lines = L.map((x) => [SRC[x.source], x.audit, x.date, x.dept, x.topic, x.finding, x.text, x.classification, x.status, x.overdue ? 'yes' : '', x.repeat?.length ? 'yes' : '', x.capa.qms_number || '', x.capa.qms_status || x.capa.state, x.capa.owner_text || x.capa.owner || '', x.capa.tcd || ''].map(q).join(','));
    const blob = new Blob([head.join(',') + '\n' + lines.join('\n') + '\n'], { type: 'text/csv' });
    const a = h('a', { href: URL.createObjectURL(blob), download: `gap-assessment-${d.today}.csv` }); document.body.append(a); a.click(); setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 1000);
  }
  drawTabs(); drawFilters(); draw();
  root.append(...[pageHead('Gap assessment', 'The gaps found by internal audits (closed) and external audits, the CAPAs raised against them, their owner, target date and status.',
    h('button', { class: 'btn', type: 'button', onclick: csv }, 'Export CSV'), h('button', { class: 'btn', type: 'button', onclick: () => window.print() }, 'Print')),
  d.qms.off ? h('p', { class: 'notice' }, d.qms.off) : !d.qms.linked ? h('p', { class: 'small muted' }, 'QMS is not connected: CAPA owner and TCD come from the compliance reports.') : null,
  tabs, filters, body].filter(Boolean));
  $app().replaceChildren(root);
}
