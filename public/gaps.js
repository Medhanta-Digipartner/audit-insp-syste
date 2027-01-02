// Gap assessment screen (owner 27 Dec 2026, D59): one dashboard of the gaps found by internal audits (closed ones) and
// external audits, the CAPAs raised against them, their owner, TCD and status (QMS when sent), overdue and repeat gaps.
// Filters (source, department, status, dates) in one row; counts as tiles; simple bars by department, by GMP area and by
// month; the top recurring topics; the gap table (drill down to the audit); CSV export and print. Vendor observations on
// their own tab. Colours: status only (overdue red, open amber, closed green), always with a word next to them.
import { h, call } from './app.js';
import { pageHead, pill } from './ui.js';
import { classPill, fmtDay, sel, opts } from './external.js';
import { gradeBars, replay, svg, flowSteps, GRADES } from './kit.js'; // Black & Gold (D64): grades, the month-by-month replay, the gap steps
import { byMonth, visibleAt } from './timeline.js';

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
      L.length ? h('div', { class: 'gap-over' }, h('section', { class: 'panel gap-chart gap-grades' }, h('h3', {}, 'Open findings by grade'), gradeBars(grades(L.filter((x) => x.status === 'open')), { empty: 'No open gaps for these filters.' })),
        monthReplay(L)) : null,
      L.length ? h('div', { class: 'gap-charts' },
        chart(F.tab === 'vendor' ? 'By supplier' : 'By department', group(L, (x) => x.dept || '—'), 8),
        chart(F.tab === 'vendor' ? 'By topic' : 'By GMP area / topic', group(L, (x) => x.topic || '—'), 8),
        chart('By month found', group(L, (x) => (x.date ? x.date.slice(0, 7) : '—')).sort((a, b) => (a.k < b.k ? -1 : 1)).map((r) => ({ ...r, label: r.k === '—' ? '—' : `${MON[Number(r.k.slice(5)) - 1]} ${r.k.slice(0, 4)}` })), 12, false),
        F.tab === 'vendor' ? null : chart('Top recurring topics (repeat gaps)', group(L.filter((x) => x.repeat?.length), (x) => x.topic || '—'), 6, true, 'No repeat gaps.'))
        : h('p', { class: 'empty panel' }, 'No gaps for these filters.'),
      h('div', { class: 'legend noprint' }, h('span', { class: 'lg lg-late' }), ' Overdue  ', h('span', { class: 'lg lg-open' }), ' Open (not overdue)  ', h('span', { class: 'lg lg-done' }), ' Closed'),
      table(L));
  }
  function grades(L) { const g = { critical: 0, major: 0, minor: 0, other: 0 }; for (const x of L) g[g[x.classification] != null ? x.classification : 'other']++; return g; }
  // D64 replay: the gaps as they were found, month by month (real dates, in time order); the last frame = every gap shown
  function monthReplay(L) {
    const months = byMonth(L, (x) => x.date); const N = months.length;
    const W = 640, H = 210, pl = 30, pr = 34, pt = 14, pb = 30; const iw = W - pl - pr, ih = H - pt - pb;
    const top = Math.max(1, ...months.map((m) => m.items.length)); const total = months.reduce((n, m) => n + m.items.length, 0);
    const bw = Math.min(44, (iw / Math.max(1, N)) * 0.62); const x = (i) => pl + (iw * (i + 0.5)) / Math.max(1, N);
    const cols = months.map((m, i) => {
      const g = grades(m.items); let y = pt + ih;
      const segs = GRADES.map(([k, , tone]) => { if (!g[k]) return null; const hh = (ih * g[k]) / top; y -= hh; return svg('rect', { x: x(i) - bw / 2, y, width: bw, height: Math.max(0, hh - 1), rx: 3, class: 'mr-seg tone-' + tone }); });
      const [yy, mm] = m.month.split('-');
      return svg('g', { class: 'mr-col', style: `--i:${i}` }, svg('title', {}, `${MON[Number(mm) - 1]} ${yy}: ${m.items.length} gap${m.items.length === 1 ? '' : 's'}`), segs,
        svg('text', { x: x(i), y: H - 10, class: 'mr-x', 'text-anchor': 'middle' }, N > 14 && i % 2 ? '' : `${MON[Number(mm) - 1]}${N > 8 ? '' : ' ' + yy.slice(2)}`),
        svg('text', { x: x(i), y: y - 5, class: 'mr-v', 'text-anchor': 'middle' }, String(m.items.length)));
    });
    let run = 0; const cum = months.map((m, i) => [x(i), pt + ih - (ih * (run += m.items.length)) / Math.max(1, total)]);
    const line = svg('polyline', { class: 'mr-line', points: cum.map((p) => p.join(',')).join(' '), fill: 'none' });
    const dots = cum.map(([cx, cy], i) => svg('circle', { class: 'mr-dot', cx, cy, r: 3.2, style: `--i:${i}` }));
    const axis = [svg('line', { x1: pl, x2: W - pr, y1: pt + ih, y2: pt + ih, class: 'mr-axis' }), svg('text', { x: W - pr + 4, y: pt + 4, class: 'mr-r' }, String(total)), svg('text', { x: W - pr + 4, y: pt + 16, class: 'mr-r' }, 'total')];
    const chartSvg = svg('svg', { viewBox: `0 0 ${W} ${H}`, class: 'mr-svg', role: 'img', 'aria-label': `Gaps found per month: ${months.map((m) => `${m.month} ${m.items.length}`).join(', ')}; ${total} in total` }, axis, cols, line, dots);
    const rp = replay({ label: 'Replay of the gaps found', frames: months,
      draw: (k) => { chartSvg.classList.toggle('rp-on', k < N); cols.forEach((c, i) => { c.classList.toggle('rp-hide', !visibleAt(i, k)); c.classList.toggle('rp-now', i === k - 1 && k < N); }); dots.forEach((d, i) => d.classList.toggle('rp-hide', !visibleAt(i, k)));
        line.setAttribute('points', cum.slice(0, Math.max(1, k)).map((p) => p.join(',')).join(' ')); line.classList.toggle('rp-hide', k === 0); },
      caption: (k) => { if (k >= N) return `${total} gap${total === 1 ? '' : 's'} over ${N} month${N === 1 ? '' : 's'}`; if (k === 0) return 'Before the first gap'; const m = months[k - 1]; const g = grades(m.items); const [yy, mm] = m.month.split('-');
        return `${MON[Number(mm) - 1]} ${yy}: ${m.items.length} found (${GRADES.filter(([q]) => g[q]).map(([q, l]) => `${g[q]} ${l.toLowerCase()}`).join(', ')}) · ${months.slice(0, k).reduce((n, q) => n + q.items.length, 0)} so far`; } });
    return h('section', { class: 'panel gap-chart gap-month' }, h('h3', {}, 'Gaps found, month by month'), h('div', { class: 'mr-legend small' }, GRADES.map(([, l, tone, sign]) => h('span', {}, h('i', { class: 'gb-s tone-' + tone, 'aria-hidden': 'true' }, sign), l)), h('span', {}, h('i', { class: 'mr-key-line', 'aria-hidden': 'true' }), 'Running total')), chartSvg, rp);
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
  flowSteps('How a gap is closed', [
    { label: 'Found', n: d.items.filter((x) => x.source !== 'vendor').length, tip: 'A not-met point of a closed internal audit, or an observation of an external audit.' },
    { label: 'CAPA not raised', n: d.items.filter((x) => x.source !== 'vendor' && x.status === 'open' && x.capa.state === 'unsent').length, tip: 'Open, with no CAPA request sent yet.', tone: 'warn' },
    { label: 'CAPA in ASSURE', n: d.items.filter((x) => x.source !== 'vendor' && x.status === 'open' && (x.capa.qms_number || x.capa.state === 'waiting')).length, tip: 'The CAPA request was sent; its owner, TCD and status come from ASSURE.' },
    { label: 'Overdue', n: d.items.filter((x) => x.source !== 'vendor' && x.overdue).length, tip: 'The target date has passed and the gap is open.', tone: 'bad' },
    { label: 'Closed', n: d.items.filter((x) => x.source !== 'vendor' && x.status === 'closed').length, tip: 'The CAPA is closed (or the observation closed with its evidence).', tone: 'ok' }], { note: 'internal + external gaps now' }),
  d.qms.off ? h('p', { class: 'notice' }, d.qms.off) : !d.qms.linked ? h('p', { class: 'small muted' }, 'QMS is not connected: CAPA owner and TCD come from the compliance reports.') : null,
  tabs, filters, body].filter(Boolean));
  $app().replaceChildren(root);
}
