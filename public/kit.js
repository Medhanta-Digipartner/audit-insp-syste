// The visual kit of the Black & Gold redesign (D64, owner 2 Jan 2027: "redesign clear with golden color theme", "the same
// way" as ASSURE / DIVE / TrueBatch, "visual very good"): the home hero, the programme figures, the step diagrams of each
// audit type, the DataFlow diagram (what CLEAR reads from the other products and what it sends), small charts, count-ups
// and the replay control. Front end only: nothing here calls the server. All text goes in via textContent (h()).
// Motion rules (owner's chart-replay spec): real data only, the same data gives the same animation, once per view,
// `prefers-reduced-motion` = no motion (the final state at once), ease-out entries, 30-60 ms stagger, print = static.
import { h } from './app.js';
import { playState } from './timeline.js';

export const reduced = () => typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches;
const IO = typeof IntersectionObserver === 'function';
/** Run fn once, when el is a quarter in view (at once without IntersectionObserver). */
export function inView(el, fn, threshold = 0.25) {
  if (!IO) { requestAnimationFrame(() => fn()); return; }
  const o = new IntersectionObserver((es) => { if (es.some((e) => e.isIntersecting)) { o.disconnect(); fn(); } }, { threshold });
  requestAnimationFrame(() => o.observe(el));
}
/** Mark el to play its CSS entrance (class "play") once it is in view; children get --i for the stagger. */
export function playOnView(el, kids = null) {
  el.classList.add('will-play');
  (kids ? el.querySelectorAll(kids) : []).forEach((k, i) => k.style.setProperty('--i', String(i)));
  if (reduced()) { el.classList.add('play', 'played'); return el; }
  inView(el, () => { el.classList.add('play'); setTimeout(() => el.classList.add('played'), 1600); });
  return el;
}
const easeOut = (t) => 1 - Math.pow(1 - t, 3);
/** A number that counts up from 0 the first time it is seen (the final text at once when motion is reduced). */
export function countUp(n, { dur = 900, cls = '' } = {}) {
  const el = h('span', { class: 'cup ' + cls }, String(n));
  if (reduced() || !Number.isFinite(n) || n <= 0) return el;
  el.textContent = '0';
  inView(el, () => {
    const t0 = performance.now();
    const step = (t) => { const p = Math.min(1, (t - t0) / dur); el.textContent = String(Math.round(n * easeOut(p))); if (p < 1) requestAnimationFrame(step); };
    requestAnimationFrame(step);
  });
  return el;
}
const svgNS = 'http://www.w3.org/2000/svg';
export function svg(tag, attrs = {}, ...kids) {
  const e = document.createElementNS(svgNS, tag);
  for (const [k, v] of Object.entries(attrs)) if (v != null && v !== false) e.setAttribute(k, String(v));
  for (const k of kids.flat(9)) if (k != null && k !== false) e.append(k instanceof Node ? k : document.createTextNode(String(k)));
  return e;
}

// ---------- icons (one stroke set, 24 px grid, round caps) ----------
const ICONS = {
  calendar: 'M7 3v3M17 3v3M4 9h16M5 5h14a1 1 0 0 1 1 1v13a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V6a1 1 0 0 1 1-1Z',
  alert: 'M12 8v5M12 16.5v.5M10.3 4.2 2.9 17a2 2 0 0 0 1.7 3h14.8a2 2 0 0 0 1.7-3L13.7 4.2a2 2 0 0 0-3.4 0Z',
  flag: 'M5 21V4M5 4h11l-2 4 2 4H5',
  reply: 'M9 10 4 15l5 5M4 15h10a6 6 0 0 0 6-6V5',
  grid: 'M4 4h6v6H4zM14 4h6v6h-6zM4 14h6v6H4zM14 14h6v6h-6z',
  check: 'M5 12.5 10 17l9-10',
  user: 'M12 12a4 4 0 1 0 0-8 4 4 0 0 0 0 8ZM4 20a8 8 0 0 1 16 0',
  doc: 'M7 3h7l5 5v12a1 1 0 0 1-1 1H7a1 1 0 0 1-1-1V4a1 1 0 0 1 1-1ZM14 3v5h5M9 13h6M9 17h6',
  play: 'M8 5v14l11-7Z', pause: 'M8 5v14M16 5v14', skip: 'M6 5l9 7-9 7ZM18 5v14',
  arrow: 'M5 12h14M13 6l6 6-6 6', shield: 'M12 3 5 6v6c0 4.4 3 7.6 7 9 4-1.4 7-4.6 7-9V6Z M9 12l2 2 4-4',
};
export const icon = (name, cls = '') => svg('svg', { class: 'ic ' + cls, viewBox: '0 0 24 24', width: 20, height: 20, 'aria-hidden': 'true', fill: 'none', stroke: 'currentColor', 'stroke-width': 1.9, 'stroke-linecap': 'round', 'stroke-linejoin': 'round' },
  svg('path', { d: ICONS[name] || ICONS.doc }));

// ---------- the home hero (dark espresso band, gold accents, a 3D stack of real records) ----------
// o = { kicker, hello, line: [text or Node...], bullets: [[bold, rest]], actions: [Node], cards: [{ kind, code, text, tag, tone, href }], foot }
export function hero(o) {
  const cards = (o.cards || []).filter(Boolean).slice(0, 3);
  const stage = h('div', { class: 'hero-stage', 'aria-hidden': cards.length ? null : 'true' },
    h('div', { class: 'hero-seal', 'aria-hidden': 'true' }, seal()),
    cards.length ? h('ol', { class: 'hero-cards', 'aria-label': o.cardsLabel || 'Records in focus' }, cards.map((c, i) => h('li', { class: `hcard hc-${i} tone-${c.tone || 'gold'}`, style: `--i:${i}` },
      h(c.href ? 'a' : 'div', { class: 'hcard-in', ...(c.href ? { href: c.href } : {}), ...(c.peek ? { 'data-peek': c.peek } : {}) },
        h('span', { class: 'hcard-k' }, c.kind), h('b', { class: 'hcard-c' }, c.code), c.text ? h('span', { class: 'hcard-t' }, c.text) : null,
        c.tag ? h('span', { class: 'hcard-tag' }, c.tag) : null)))) : null);
  const el = h('section', { class: 'hero', 'aria-label': o.kicker || 'Home' },
    h('div', { class: 'hero-bg', 'aria-hidden': 'true' }, h('i', { class: 'hero-glow' }), h('i', { class: 'hero-grid' })),
    h('div', { class: 'hero-in' },
      h('div', { class: 'hero-copy' },
        o.kicker ? h('p', { class: 'hero-k' }, o.kicker) : null,
        h('h1', { class: 'hero-t' }, o.hello, o.accent ? [h('br'), h('span', { class: 'hero-acc' }, o.accent)] : null),
        o.lead ? h('p', { class: 'hero-lead' }, o.lead) : null,
        o.bullets?.length ? h('ul', { class: 'hero-list' }, o.bullets.filter(Boolean).map(([b, rest]) => h('li', {}, h('b', {}, b), rest ? [' ', rest] : null))) : null,
        o.actions?.length ? h('div', { class: 'hero-a' }, o.actions.filter(Boolean)) : null),
      stage),
    o.foot ? h('p', { class: 'hero-foot' }, o.foot) : null);
  playOnView(el, '.hcard');
  return el;
}
// a slowly turning gold audit seal behind the cards (pure decoration, hidden from assistive tech, still when motion is reduced)
function seal() {
  const ticks = []; for (let i = 0; i < 60; i++) { const a = (i / 60) * Math.PI * 2; const r1 = i % 5 ? 132 : 126; ticks.push(svg('line', { x1: 150 + Math.cos(a) * r1, y1: 150 + Math.sin(a) * r1, x2: 150 + Math.cos(a) * 138, y2: 150 + Math.sin(a) * 138 })); }
  return svg('svg', { viewBox: '0 0 300 300', class: 'seal-svg' },
    svg('defs', {}, svg('linearGradient', { id: 'sealg', x1: 0, y1: 0, x2: 1, y2: 1 }, svg('stop', { offset: 0, 'stop-color': '#ffcf5a' }), svg('stop', { offset: 0.5, 'stop-color': '#c9a227' }), svg('stop', { offset: 1, 'stop-color': '#7a5a12' }))),
    svg('circle', { cx: 150, cy: 150, r: 144, class: 'seal-o' }), svg('g', { class: 'seal-t' }, ticks), svg('circle', { cx: 150, cy: 150, r: 112, class: 'seal-i' }),
    svg('circle', { cx: 150, cy: 150, r: 70, class: 'seal-c' }));
}
// ---------- programme figures under the hero ----------
// list of { label, n, sub, tone ('gold'|'bad'|'warn'|'ok'|'info'), icon, href?/onclick?, body? (Node: a small chart) }
export function kpis(list) {
  const el = h('div', { class: 'kpis' }, list.filter(Boolean).map((k, i) => {
    const tag = k.href ? 'a' : k.onclick ? 'button' : 'div';
    return h(tag, { class: `kpi tone-${k.tone || 'gold'}${k.body ? ' kpi-wide' : ''}`, style: `--i:${i}`, ...(k.href ? { href: k.href } : {}), ...(k.onclick ? { type: 'button', onclick: k.onclick } : {}), ...(k.tip ? { 'data-tip': k.tip } : {}) },
      h('span', { class: 'kpi-h' }, k.icon ? icon(k.icon) : null, h('span', { class: 'kpi-l' }, k.label)),
      k.body || h('span', { class: 'kpi-n' }, countUp(k.n)),
      k.sub ? h('span', { class: 'kpi-s' }, k.sub) : null);
  }));
  return playOnView(el, '.kpi');
}

// ---------- findings by grade: stacked bars that grow once ----------
export const GRADES = [['critical', 'Critical', 'bad', '✕'], ['major', 'Major', 'warn', '!'], ['minor', 'Minor', 'info', '–'], ['other', 'Other', 'muted', '·']];
export function gradeBars(counts, { empty = 'No open findings.' } = {}) {
  const total = GRADES.reduce((n, [k]) => n + (counts[k] || 0), 0); const top = Math.max(1, ...GRADES.map(([k]) => counts[k] || 0));
  if (!total) return h('p', { class: 'gb-empty' }, icon('check'), ' ', empty);
  const el = h('div', { class: 'gbars', role: 'img', 'aria-label': 'Open findings by grade: ' + GRADES.map(([k, l]) => `${l} ${counts[k] || 0}`).join(', ') },
    GRADES.map(([k, l, tone, sign], i) => h('div', { class: 'gb-row', style: `--i:${i}` }, h('span', { class: 'gb-l' }, h('i', { class: 'gb-s tone-' + tone, 'aria-hidden': 'true' }, sign), l),
      h('span', { class: 'gb-track' }, h('i', { class: 'gb-fill tone-' + tone, style: `--w:${(100 * (counts[k] || 0)) / top}%` })), h('b', { class: 'gb-n' }, String(counts[k] || 0)))));
  return playOnView(el, '.gb-row');
}

// ---------- step diagram of an audit type: the stages with their counts (real data), hover = what happens there ----------
// stages = [{ label, n, tip, tone? }]; at = index of the current stage of ONE record (record pages), or null (a pipeline)
export function flowSteps(title, stages, { at = null, note = '', label = '' } = {}) {
  const el = h('figure', { class: 'fsteps' + (at != null ? ' fs-record' : ''), role: 'group', 'aria-label': label || title },
    title ? h('figcaption', { class: 'fs-h' }, icon('arrow'), h('span', {}, title), note ? h('span', { class: 'fs-note' }, note) : null) : null,
    h('ol', { class: 'fs-list' }, stages.map((s, i) => {
      const st = at == null ? (s.n ? 'on' : 'off') : i < at ? 'done' : i === at ? 'now' : 'todo';
      return h('li', { class: `fs-st fs-${st}${s.tone ? ' tone-' + s.tone : ''}`, style: `--i:${i}`, tabindex: s.tip ? '0' : null, 'data-tip': s.tip || null, ...(st === 'now' ? { 'aria-current': 'step' } : {}) },
        h('span', { class: 'fs-dot', 'aria-hidden': 'true' }, st === 'done' ? '✓' : String(i + 1)),
        h('span', { class: 'fs-l' }, s.label), s.n != null ? h('b', { class: 'fs-n' }, String(s.n)) : null);
    })));
  return playOnView(el, '.fs-st');
}

// ---------- DataFlow: what CLEAR reads (pull, read-only, linked to the source page) and sends (push, no link) ----------
// flows = [{ from: { name, key }, what, dir: 'pull'|'push', href?, tip?, status: 'ok'|'off' }]
export const PRODUCT_TINT = { core: ['#efe3c4', '#5a420c'], master: ['#e1efe2', '#1d5a2e'], qms: ['#efe2ee', '#6b2461'], tide: ['#e5e8ee', '#34415a'], clear: ['#2b2014', '#ffcf5a'] };
export function dataFlow(flows, { title = 'How CLEAR connects', note = '' } = {}) {
  const pulls = flows.filter((f) => f.dir === 'pull'); const pushes = flows.filter((f) => f.dir === 'push');
  const tile = (f, side) => {
    const [bg, ink] = PRODUCT_TINT[f.key] || PRODUCT_TINT.core; const off = f.status === 'off';
    const inner = [h('i', { class: 'df-ico', style: `background:${bg};color:${ink}`, 'aria-hidden': 'true' }, f.initials || f.name.slice(0, 2)), h('span', { class: 'df-name' }, f.name, off ? h('span', { class: 'df-off' }, 'not linked here') : null)];
    return f.href && side === 'pull' && !off ? h('a', { class: 'df-tile link', href: f.href, target: '_blank', rel: 'noopener noreferrer', 'data-tip': f.tip || `Open ${f.name} (new tab)`, 'aria-label': `${f.name}: ${f.tip || 'open'} (opens in a new tab)` }, inner, h('span', { class: 'df-out', 'aria-hidden': 'true' }, '↗'))
      : h('span', { class: 'df-tile' + (off ? ' off' : '') }, inner);
  };
  const arrow = (f) => h('span', { class: `df-arrow ${f.dir}${f.status === 'off' ? ' off' : ''}` }, h('span', { class: 'df-what' }, f.what), h('span', { class: 'df-line', 'aria-hidden': 'true' }, h('i'), h('i'), h('i')),
    h('span', { class: 'df-facts' }, f.dir === 'pull' ? (f.status === 'off' ? 'not linked here' : 'read-only · through its report views') : (f.facts || 'sent by a person\u2019s action')));
  const el = h('figure', { class: 'dflow', role: 'group', 'aria-label': `${title}: reads ${pulls.map((f) => `${f.what} from ${f.name}`).join('; ')}; sends ${pushes.map((f) => `${f.what} to ${f.name}`).join('; ')}` },
    h('figcaption', { class: 'fs-h' }, icon('grid'), h('span', {}, title)),
    h('div', { class: 'df-grid' },
      h('ol', { class: 'df-col df-pulls' }, pulls.map((f, i) => h('li', { style: `--i:${i}` }, tile(f, 'pull'), arrow(f)))),
      h('div', { class: 'df-hub' }, h('span', { class: 'df-tile hub' }, h('img', { src: '/brand/clear-mark-gold.svg', alt: '', width: 34, height: 34 }), h('span', { class: 'df-name' }, 'Medhanta CLEAR'))),
      h('ol', { class: 'df-col df-pushes' }, pushes.map((f, i) => h('li', { style: `--i:${i + pulls.length}` }, arrow(f), tile(f, 'push'))))),
    h('p', { class: 'df-note' }, note || 'Pulls are read-only: CLEAR reads each product through its published report views and changes nothing there; each source opens in a new tab (that product checks its own access). Pushes are sent by a person\u2019s action here; they have no link back.'));
  return playOnView(el, '.df-col li');
}

// ---------- replay: play real data through time, then rest on the final (static) state ----------
// frames: ordered list (by date); draw(k): show the state after frame k-1 (k = 0..frames.length); caption(k) -> text.
// Keyboard: the buttons and the slider. Reduced motion: no autoplay (the slider only). Print: the final state.
export function replay({ frames, draw, caption, label = 'Replay', autoplay = true }) {
  const N = frames.length; let k = N, timer = null, speed = 1;
  const cap = h('span', { class: 'rp-cap', role: 'status', 'aria-live': 'polite' });
  const range = h('input', { type: 'range', min: 0, max: N, step: 1, value: N, class: 'rp-range', 'aria-label': label + ': time' });
  const playB = h('button', { type: 'button', class: 'btn sm rp-play' });
  // The visible word and the aria-label come from the same state, so a screen reader hears what the button shows.
  const setPlay = (playing) => { const s = playState(playing, k, N); playB.replaceChildren(icon(playing ? 'pause' : 'play'), h('span', {}, s)); playB.setAttribute('aria-label', s); };
  const spdB = h('button', { type: 'button', class: 'btn sm ghost rp-spd', 'aria-label': 'Speed' }, '1×');
  const endB = h('button', { type: 'button', class: 'btn sm ghost rp-end', 'aria-label': 'Skip to end' }, icon('skip'));
  const show = (x) => { k = Math.max(0, Math.min(N, x)); range.value = String(k); draw(k); cap.textContent = caption(k); if (!timer) setPlay(false); };
  const stop = () => { clearTimeout(timer); timer = null; setPlay(false); el.classList.remove('playing'); };
  const tick = () => { if (k >= N) { stop(); return; } show(k + 1); if (k >= N) { stop(); return; } timer = setTimeout(tick, 700 / speed); };
  const play = () => { if (timer) { stop(); return; } if (k >= N) show(0); el.classList.add('playing'); timer = setTimeout(tick, 350 / speed); setPlay(true); };
  playB.onclick = play; endB.onclick = () => { stop(); show(N); };
  spdB.onclick = () => { speed = speed === 1 ? 2 : speed === 2 ? 4 : 1; spdB.textContent = speed + '×'; };
  range.addEventListener('input', () => { stop(); show(Number(range.value)); });
  const el = h('div', { class: 'replay noprint', role: 'group', 'aria-label': label }, playB, range, spdB, endB, cap);
  if (!N) { el.hidden = true; return el; }
  show(N);
  if (autoplay && !reduced() && !replay.seen.has(label)) { replay.seen.add(label); inView(el, () => { if (el.isConnected && !timer) play(); }, 0.6); }
  return el;
}
replay.seen = new Set(); // never autoplay more than once per page load
