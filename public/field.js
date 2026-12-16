// Field mode (owner 16 Dec 2026): Medhanta CLEAR on a phone at /field (the Android app and the iPhone home-screen web app
// open this address). Only the floor work: the auditor answers his points, the verifier / re-verifier accepts or sends back,
// the final approver approves or rejects the closure. "Just refurbish and use": the same answer form, verifier form,
// attachments and closing page as full CLEAR (flow.js lineKit, viewClosing), the same API and the same server rules.
// Nothing here decides who may do what: it shows the person's own work, by his rights, and the server checks every step.
// Templates, assigning, reports, exports, CAPA set-up and the AI features stay in full CLEAR (link at the top).
import { AREA_NAMES, stateOf, flowCan, auditLines } from './select.js';
import { h, add, call, DATA, BYID, ME, pointBody, otherBody } from './app.js';
import { lineKit, viewClosing } from './flow.js';
import { pill, backLink } from './ui.js';

const $app = () => document.getElementById('app');
const show = (...kids) => $app().replaceChildren(...kids.flat(9).filter(Boolean)); // empty parts (null) are left out
const has = (code) => (ME.permissions || []).includes(code);
// the three steps of the audit team; right = the Medhanta right the step needs (as on the server), st = the point states
// that wait for this step, act = the flow action (select.js flowCan, the server's rule)
export const TASKS = {
  answer: { right: 'audit.audit.perform', st: ['', 'returned'], act: 'answer', title: 'Points to answer', btn: (n) => `Answer ${n} point${n === 1 ? '' : 's'}` },
  verify: { right: 'audit.audit.verify', st: ['answered'], act: 'verify', title: 'Points to verify', btn: (n) => `Verify ${n} point${n === 1 ? '' : 's'}` },
  reverify: { right: 'audit.audit.verify', st: ['verified'], act: 'reverify', title: 'Points to re-verify', btn: (n) => `Re-verify ${n} point${n === 1 ? '' : 's'}` },
};
const ROLE_TEXT = () => ME.role === 'approver' ? 'Final approver'
  : [has('audit.audit.perform') && 'Auditor', has('audit.audit.verify') && 'Verifier / re-verifier'].filter(Boolean).join(' · ') || 'Audit team';
const fullLink = (label = 'Open full CLEAR') => h('a', { class: 'btn fbtn', href: '/' }, label);
const head = (title, sub) => h('div', { class: 'fhead' }, h('h1', {}, title), sub ? h('p', { class: 'muted' }, sub) : null);

export async function fieldRoute(view, id) {
  if (view === 'closing' && id && ME.role === 'approver') return viewClosing(id);
  if (TASKS[view] && id && ME.role === 'member') return viewFieldPoints(view, id);
  if (view) { location.hash = '#/'; return; }
  return viewFieldHome();
}

// ---------- my work ----------
async function viewFieldHome() {
  const refresh = h('button', { class: 'btn fbtn', type: 'button', onclick: () => viewFieldHome() }, 'Refresh');
  if (ME.role !== 'member' && ME.role !== 'approver') {
    show(head('My work', ME.name),
      h('div', { class: 'panel' }, h('p', {}, 'The phone screens are for the audit team (auditors, verifiers, re-verifiers) and the final approver. Your work is in full CLEAR.'), fullLink()));
    return;
  }
  const audits = (await call('GET', '/api/audits')).filter((a) => a.flow && a.status === 'open' && !a.planned);
  const meta = (a) => [a.site, a.audit_date].filter(Boolean).join(' · ');
  const out = [];
  if (ME.role === 'approver') {
    const ready = audits.filter((a) => a.ready); const busy = audits.filter((a) => !a.ready);
    out.push(h('h2', {}, 'Ready for your approval', h('span', { class: 'count' }, String(ready.length))));
    out.push(...(ready.length ? ready.map((a) => h('div', { class: 'fcard todo' }, h('div', { class: 'ftitle' }, a.name), h('div', { class: 'small muted' }, meta(a)),
      h('div', { class: 'small' }, `Every point decided (${a.total}).`), h('a', { class: 'btn pri fbtn', href: '#/closing/' + a.id }, 'Review and approve')))
      : [h('p', { class: 'muted' }, 'No audit is ready for closing right now.')]));
    if (busy.length) out.push(h('h2', {}, 'Still being audited', h('span', { class: 'count' }, String(busy.length))),
      ...busy.map((a) => h('div', { class: 'fcard' }, h('div', { class: 'ftitle' }, a.name), h('div', { class: 'small muted' }, meta(a)),
        h('div', { class: 'small' }, `${a.fs?.reverified ?? 0} of ${a.total} points decided (re-verified). You approve when every point is decided.`))));
  } else {
    let any = 0;
    for (const a of audits) {
      const btns = Object.entries(TASKS).filter(([k, t]) => has(t.right) && a.mine?.[k] > 0).map(([k, t]) => h('a', { class: 'btn pri fbtn', href: `#/${k}/${a.id}` }, t.btn(a.mine[k])));
      if (!btns.length) continue; any++;
      out.push(h('div', { class: 'fcard todo' }, h('div', { class: 'ftitle' }, a.name), h('div', { class: 'small muted' }, meta(a)), btns));
    }
    if (!any) out.push(h('div', { class: 'panel' }, h('p', {}, 'Nothing is waiting for you right now.'),
      h('p', { class: 'small muted' }, 'Points come here when the lead auditor starts an audit and assigns them to you, or when a point is ready for your check.')));
    const idle = audits.length - any; if (idle > 0) out.push(h('p', { class: 'small muted' }, `${idle} other open audit${idle === 1 ? '' : 's'} with nothing waiting for you.`));
  }
  show(head('My work', `${ME.name} · ${ROLE_TEXT()}`), ...out, h('div', { class: 'frow' }, refresh));
}

// ---------- one point at a time: answer / verify / re-verify ----------
// The queue = this person's points that wait for this step now (same rule as the server: flowCan). After a save the point
// leaves the queue and the next one shows; Previous / Next skip without saving.
async function viewFieldPoints(task, id, pos = 0, saved = '') {
  const T = TASKS[task];
  if (!has(T.right)) { show(backLink('#/', 'My work'), head(T.title), h('p', { class: 'err' }, task === 'answer' ? 'You have no right to answer audit points.' : 'You have no right to verify audit points.')); return; }
  const a = await call('GET', '/api/audits/' + id);
  const own = new Set(a.own_keys || []);
  const lines = a.member_view ? auditLines(DATA, a.config).filter((l) => own.has(l.key)) : [];
  let i = pos; let note = saved;
  const kit = lineKit(a, { field: true, changed: () => { note = 'Saved ✓'; draw(); } });
  const waiting = () => lines.filter((l) => T.st.includes(stateOf(a.answers[l.key])) && !flowCan(T.act, kit.ctx(l)));
  function body(l) {
    if (l.kind === 'point') return pointBody(l.point);
    if (l.kind === 'other') return otherBody(l.other);
    if (l.kind === 'company') return [h('div', { class: 'chead' }, h('span', { class: 'badge co' }, 'Company item'), l.company.ref ? h('span', { class: 'ref' }, l.company.ref) : null),
      l.company.title ? h('div', { class: 'ctitle' }, l.company.title) : null, h('div', { class: 'text' }, l.text)];
    const it = BYID.get(l.item.id) || l.item;
    return [h('div', { class: 'chead' }, h('span', { class: 'ref' }, `${it.ref} (${l.n})`), h('span', { class: 'badge' }, it.reg)), h('div', { class: 'text' }, l.text)];
  }
  function draw() {
    const q = waiting(); if (i >= q.length) i = Math.max(0, q.length - 1);
    const top = [backLink('#/', 'My work'), head(T.title, a.name)];
    const flash = note ? h('p', { class: 'fsaved', role: 'status' }, note) : null; note = '';
    if (!q.length) {
      show(...top, flash, h('div', { class: 'panel fdone' }, h('h2', {}, 'All done'), h('p', {}, 'Nothing more is waiting for you in this audit.'), h('a', { class: 'btn pri fbtn', href: '#/' }, 'Back to my work')));
      return;
    }
    const l = q[i];
    const prev = h('button', { class: 'btn fbtn', type: 'button', disabled: i === 0, onclick: () => { i--; draw(); } }, '← Previous');
    const next = h('button', { class: 'btn fbtn', type: 'button', disabled: i >= q.length - 1, onclick: () => { i++; draw(); } }, 'Next →');
    show(...top, flash,
      h('div', { class: 'fprog' }, h('span', {}, `Point ${i + 1} of ${q.length}`), pill(AREA_NAMES[l.area] || l.area, 'muted'),
        h('span', { class: 'minibar', 'aria-hidden': 'true' }, h('i', { style: `width:${Math.round(100 * (i + 1) / q.length)}%` }))),
      add(h('div', { class: 'card point fpoint' }), body(l), kit.flowBox(l, l.point?.grade_hint)),
      h('div', { class: 'frow fnav' }, prev, next));
    window.scrollTo(0, 0);
  }
  if (a.status !== 'open') { show(backLink('#/', 'My work'), head(T.title, a.name), h('p', { class: 'muted' }, 'This audit is closed.')); return; }
  draw();
}
