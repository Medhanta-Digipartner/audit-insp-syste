// Auditor qualification (owner 27 Dec 2026, D60): a matrix of auditors x required items (EU GMP, US FDA, Schedule M,
// ALCOA+, the plant's self-inspection SOP, ISO 19011 ...), each cell passed / date / valid until (from TIDE training
// records when linked; else entered here), external certificates, experience (closed CLEAR audits + audits before CLEAR)
// and a status: Qualified / Due for requalification / Expired / Not qualified. The HoD records results, keeps the item list
// and the settings (reason required, history kept). qualNote(): the warning line of the team assignment. All text via h().
import { h, add, call } from './app.js';
import { pageHead, taskCards, pill } from './ui.js';
import { modal, qualPill } from './schedule.js';
import { fmtDay, fmtWhen } from './clock.js';

const CELL = { ok: ['✓', 'ok', 'Valid'], due: ['!', 'warn', 'Due'], expired: ['✕', 'bad', 'Expired'], missing: ['—', 'none', 'Not passed'], failed: ['✕', 'bad', 'Failed'], unknown: ['?', 'none', 'TIDE off'] };
const field = (label, input, required, hint) => h('label', { class: 'f' }, h('span', {}, label, required ? h('span', { class: 'req', 'aria-hidden': 'true' }, ' *') : null), input, hint ? h('span', { class: 'small muted' }, hint) : null);
const LEVEL = { lead: 'Lead auditor', auditor: 'Auditor' };
const M3 = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const dshort = (d) => (d ? `${Number(d.slice(8, 10))} ${M3[Number(d.slice(5, 7)) - 1]} ${d.slice(0, 4)}` : ''); // 18 Sep 2028 (matrix cells)
let openId = null; // the person whose details are open

// ---------- warning line for the team assignment (flow.js): people picked who are not qualified ----------
let cache = { at: 0, p: null };
export async function qualNote(el, ids) {
  const want = [...new Set(ids.filter(Boolean))];
  if (!want.length) { el.replaceChildren(); return; }
  if (!cache.p || Date.now() - cache.at > 60e3) { cache = { at: Date.now(), p: call('GET', '/api/quals/status').catch(() => null) }; }
  const map = await cache.p; if (!map) { el.replaceChildren(); return; }
  const bad = want.map((id) => map[id]).filter((q) => q && q.status !== 'qualified');
  el.replaceChildren(...(bad.length ? [h('p', { class: 'notice small' }, h('b', {}, 'Auditor qualification: '), bad.map((q) => `${q.name} – ${q.status_text}${q.reasons.length ? ' (' + q.reasons.join('; ') + ')' : ''}`).join(' · '),
    ' ', h('a', { href: '#/quals' }, 'See auditor qualification'))] : []));
}

export async function viewQuals() {
  const $app = document.getElementById('app');
  const Q = await call('GET', '/api/quals');
  const reload = () => viewQuals();
  const I = Q.items; const P = Q.people; const sop = (n) => (n && Q.sops ? Q.sops[n] : null);
  const count = (s) => P.filter((p) => p.status === s).length;

  const cell = (p, it) => {
    const c = p.cells[it.code];
    if (!c.required && c.state === 'missing') return h('td', { class: 'qc qc-na', 'data-label': it.title }, h('span', { class: 'small muted' }, 'lead only'));
    const [sym, tone, word] = CELL[c.state] || CELL.missing; const b = c.best;
    return h('td', { class: 'qc qc-' + tone + (c.state === 'expired' ? ' qc-x' : ''), 'data-label': it.title, title: `${it.title}: ${word}${b ? ` · ${b.source} · ${fmtDay(b.date)}${b.valid_until ? ' · valid until ' + fmtDay(b.valid_until) : ''}` : ''}` },
      h('span', { class: 'qsym', 'aria-hidden': 'true' }, sym), h('span', { class: 'qtxt' }, b && b.passed ? [c.state === 'expired' ? 'Expired ' : '', h('span', { class: 'qd' }, dshort(b.valid_until))] : word),
      b?.score != null ? h('span', { class: 'qscore' }, `${b.score}%`) : null);
  };
  const head = h('tr', {}, h('th', { scope: 'col', class: 'qname' }, 'Auditor'), h('th', { scope: 'col' }, 'Status'), I.map((it) => h('th', { scope: 'col', class: 'qh' }, it.title, it.level === 'lead' ? h('span', { class: 'qh-l' }, 'lead auditors') : null,
    it.sop_number ? h('span', { class: 'qh-s' }, it.sop_number) : null)), h('th', { scope: 'col' }, 'Audits done'));
  const rows = P.flatMap((p) => {
    const tr = h('tr', { class: 'qrow' + (openId === p.id ? ' open' : '') },
      h('th', { scope: 'row', class: 'qname' }, h('button', { type: 'button', class: 'qwho', 'aria-expanded': String(openId === p.id), onclick: () => { openId = openId === p.id ? null : p.id; reload(); } },
        h('span', { class: 'qn' }, p.name), h('span', { class: 'small muted' }, LEVEL[p.level]))),
      h('td', { class: 'qst', 'data-label': 'Status' }, qualPill(p), p.status === 'qualified' && p.valid_until ? h('div', { class: 'small muted' }, 'until ' + dshort(p.valid_until)) : null),
      I.map((it) => cell(p, it)),
      h('td', { class: 'qexp', 'data-label': 'Audits done' }, h('b', {}, String(p.experience.total)), h('span', { class: 'qexp-d' }, `lead\u00a0${p.experience.lead} · team\u00a0${p.experience.team}`), // D62: short lines that wrap, never cut
        p.experience.before ? h('span', { class: 'qexp-d' }, `+${p.experience.before}\u00a0before CLEAR`) : null),
    );
    return openId === p.id ? [tr, h('tr', { class: 'qdet' }, h('td', { colspan: I.length + 3 }, detail(p)))] : [tr];
  });

  function detail(p) {
    const recs = p.records;
    const line = (r) => h('li', {}, h('b', {}, r.kind === 'test' ? 'Test' : r.kind === 'certificate' ? 'Certificate' : 'Audits before CLEAR'), ' · ',
      r.kind === 'experience' ? `${r.audits} audits` : [r.title || (I.find((i) => i.code === r.item_code)?.title ?? r.item_code), r.item_code && r.kind === 'certificate' ? ` (counts for ${I.find((i) => i.code === r.item_code)?.title || r.item_code})` : ''],
      ' · ', fmtDay(r.done_on), r.score != null ? ` · score ${r.score}%` : '', r.kind === 'test' ? (r.passed ? ' · passed' : ' · failed') : '', r.valid_until ? ' · valid until ' + fmtDay(r.valid_until) : '', ' · ref ', r.evidence_ref,
      Q.can_manage ? [' ', h('button', { type: 'button', class: 'btn sm ghost', onclick: () => withdraw(r, p) }, 'Withdraw')] : null);
    return h('div', { class: 'qdetail' },
      p.reasons.length ? h('p', { class: 'notice small' }, p.reasons.join(' · ')) : h('p', { class: 'small ok' }, `Qualified as ${LEVEL[p.level].toLowerCase()}.`),
      h('div', { class: 'qitems' }, I.map((it) => { const c = p.cells[it.code]; const b = c.best;
        return h('div', { class: 'qitem' }, h('b', {}, it.title), c.required ? null : h('span', { class: 'small muted' }, ' (lead auditors only)'),
          h('div', { class: 'small' }, b ? `${b.source}${b.ref ? ' · ' + b.ref : ''}${b.title ? ' · ' + b.title : ''} · ${fmtDay(b.date)}${b.score != null ? ' · score ' + b.score + '%' : ''} · ${b.passed ? 'passed' : 'not passed'}${b.valid_until ? ' · valid until ' + fmtDay(b.valid_until) : ''}` : (c.source === 'TIDE' ? 'No training record in TIDE' : 'No result recorded'))); })),
      h('h3', { class: 'small-h' }, 'Recorded in CLEAR'), recs.length ? h('ul', { class: 'hist' }, recs.map(line)) : h('p', { class: 'small muted' }, 'Nothing recorded here.'),
      Q.can_manage ? h('div', { class: 'row' }, h('button', { type: 'button', class: 'btn sm', onclick: () => record(p.id) }, '+ Record for ' + p.name)) : null);
  }

  // ---------- HoD: record a result ----------
  function record(personId) {
    const err = h('div', { class: 'err small', role: 'alert' });
    const kind = h('select', {}, [['test', 'Test result'], ['certificate', 'External certificate'], ['experience', 'Audits done before CLEAR']].map(([v, l]) => h('option', { value: v }, l)));
    const who = h('select', {}, h('option', { value: '', disabled: true, selected: !personId }, 'Choose the auditor…'), P.map((p) => h('option', { value: p.id, selected: p.id === personId }, `${p.name} (${LEVEL[p.level]})`)));
    const local = (it) => !(Q.tide.linked && it.tide_codes.length);
    const item = h('select', {}); const title = h('input', { type: 'text', maxlength: 200, placeholder: 'e.g. ISO 19011 lead auditor course (5 days)' });
    const day = h('input', { type: 'date', value: Q.today, max: Q.today }); const until = h('input', { type: 'date' });
    const score = h('input', { type: 'number', min: 0, max: 100, step: '0.5', placeholder: '0–100' }); const passed = h('select', {}, h('option', { value: 'yes' }, 'Passed'), h('option', { value: 'no' }, 'Failed'));
    const audits = h('input', { type: 'number', min: 1, max: 500, step: 1 }); const ref = h('input', { type: 'text', maxlength: 200, placeholder: 'Certificate no., test record or file reference' });
    const fItem = field('Qualification item', item, true), fTitle = field('Certificate name', title, true), fScore = field('Score (%)', score), fPass = field('Result', passed), fUntil = field('Valid until', until, false, `Empty = ${Q.settings.requal_months} months from the date`), fAud = field('Number of audits', audits, true);
    const note = h('p', { class: 'small muted' });
    const sync = () => {
      const k = kind.value;
      add(item.replaceChildren() || item, k === 'certificate' ? h('option', { value: '' }, 'Does not count for an item') : null,
        I.filter((it) => k !== 'test' || local(it)).map((it) => h('option', { value: it.code }, it.title)));
      fItem.hidden = k === 'experience'; fTitle.hidden = k !== 'certificate'; fScore.hidden = fPass.hidden = k !== 'test'; fUntil.hidden = k === 'experience'; fAud.hidden = k !== 'experience';
      note.textContent = k === 'test' && Q.tide.linked ? `Items with TIDE codes take their results from TIDE training records: record those tests in TIDE.${I.some(local) ? '' : ' All items come from TIDE.'}` : '';
    };
    kind.addEventListener('change', sync); sync();
    const save = h('button', { type: 'button', class: 'btn pri', onclick: async () => {
      err.textContent = '';
      try {
        await call('POST', '/api/quals/records', { person: who.value, kind: kind.value, item: fItem.hidden ? null : item.value || null, title: title.value, done_on: day.value, valid_until: fUntil.hidden ? null : until.value || null,
          score: fScore.hidden ? null : score.value, passed: passed.value === 'yes', audits: fAud.hidden ? null : Number(audits.value), evidence_ref: ref.value });
        m.close(); openId = who.value; reload();
      } catch (x) { err.textContent = x.message; }
    } }, 'Save');
    const m = modal('Record a qualification', h('div', { class: 'fieldgrid one' }, field('Auditor', who, true), field('What', kind, true), fItem, fTitle, field('Date', day, true), fScore, fPass, fUntil, fAud, field('Evidence reference', ref, true)), note, err,
      h('div', { class: 'dlg-b' }, h('button', { type: 'button', class: 'btn', onclick: () => m.close() }, 'Cancel'), save));
  }
  function withdraw(r, p) {
    const reason = h('textarea', { rows: 2 }); const err = h('div', { class: 'err small', role: 'alert' });
    const m = modal('Withdraw this record?', h('p', { class: 'small muted' }, `${p.name}: it stays in the history and no longer counts.`), field('Reason', reason, true), err,
      h('div', { class: 'dlg-b' }, h('button', { type: 'button', class: 'btn', onclick: () => m.close() }, 'Keep it'), h('button', { type: 'button', class: 'btn dangerpri', onclick: async () => {
        try { await call('POST', `/api/quals/records/${r.id}/withdraw`, { reason: reason.value }); m.close(); reload(); } catch (x) { err.textContent = x.message; } } }, 'Withdraw')));
  }
  // ---------- HoD: required items and settings ----------
  function editItems() {
    const list = (Q.all_items || I).map((x) => ({ ...x, tide_codes: x.tide_codes.join(', ') }));
    const err = h('div', { class: 'err small', role: 'alert' }); const tb = h('tbody'); const reason = h('textarea', { rows: 2, placeholder: 'Why are the items changed?' });
    const draw = () => tb.replaceChildren(...list.map((x, i) => {
      const inp = (k, ph, w) => { const e = h('input', { type: 'text', value: x[k], placeholder: ph, style: w ? `width:${w}` : '' }); e.oninput = () => { x[k] = e.value; }; return e; };
      const lv = h('select', {}, h('option', { value: 'auditor', selected: x.level === 'auditor' }, 'All auditors'), h('option', { value: 'lead', selected: x.level === 'lead' }, 'Lead auditors')); lv.onchange = () => { x.level = lv.value; };
      const on = h('input', { type: 'checkbox', checked: x.active !== false, 'aria-label': 'Active' }); on.onchange = () => { x.active = on.checked; };
      return h('tr', {}, h('td', { 'data-label': 'Code' }, x.isNew ? inp('code', 'CODE', '90px') : h('b', {}, x.code)), h('td', { 'data-label': 'Title' }, inp('title', 'Title')), h('td', { 'data-label': 'Needed by' }, lv),
        h('td', { 'data-label': 'TIDE skill codes' }, inp('tide_codes', 'e.g. AUD-EUGMP')), h('td', { 'data-label': 'QMS SOP' }, inp('sop_number', 'SOP number', '120px')), h('td', { 'data-label': 'Active' }, on));
    }));
    draw();
    const m = modal('Required qualification items', h('p', { class: 'small muted' }, 'TIDE skill codes: a qualified, valid TIDE training record of any of these codes counts. QMS SOP: the SOP the item is based on (shown with its revision in force).'),
      h('div', { class: 'asgwrap' }, h('table', { class: 'qedit stack' }, h('thead', {}, h('tr', {}, ['Code', 'Title', 'Needed by', 'TIDE skill codes', 'QMS SOP', 'Active'].map((x) => h('th', { scope: 'col' }, x)))), tb)),
      h('div', { class: 'row' }, h('button', { type: 'button', class: 'btn sm', onclick: () => { list.push({ isNew: true, code: '', title: '', level: 'auditor', tide_codes: '', sop_number: '', active: true }); draw(); } }, '+ Add item')),
      field('Reason for the change', reason, true), err,
      h('div', { class: 'dlg-b' }, h('button', { type: 'button', class: 'btn', onclick: () => m.close() }, 'Cancel'), h('button', { type: 'button', class: 'btn pri', onclick: async () => {
        try { await call('PUT', '/api/quals/items', { items: list.map(({ isNew, ...x }) => x), reason: reason.value }); m.close(); reload(); } catch (x) { err.textContent = x.message; } } }, 'Save items')));
    m.box.classList.add('dlg-xl');
  }
  function editSettings() {
    const s = Q.settings; const err = h('div', { class: 'err small', role: 'alert' });
    const num = (v, lo, hi) => h('input', { type: 'number', value: v, min: lo, max: hi, step: 1 });
    const rq = num(s.requal_months, 1, 120), dd = num(s.due_days, 0, 365), la = num(s.lead_min_audits, 0, 50);
    const bl = h('input', { type: 'checkbox', checked: s.block_unqualified }); const reason = h('textarea', { rows: 2 });
    const m = modal('Qualification settings', h('div', { class: 'fieldgrid one' }, field('Requalification period (months)', rq, true, 'A result without its own end date is valid this long.'),
      field('Warn "due" this many days before', dd, true), field('Audits a lead auditor needs', la, true, 'Closed CLEAR audits (as lead or on the team) plus audits done before CLEAR.'),
      h('label', { class: 'f checkf' }, h('span', {}, bl, ' A lead auditor who never qualified cannot be put on the schedule')), field('Reason for the change', reason, true)), err,
      h('div', { class: 'dlg-b' }, h('button', { type: 'button', class: 'btn', onclick: () => m.close() }, 'Cancel'), h('button', { type: 'button', class: 'btn pri', onclick: async () => {
        try { await call('PUT', '/api/quals/settings', { requal_months: Number(rq.value), due_days: Number(dd.value), lead_min_audits: Number(la.value), block_unqualified: bl.checked, reason: reason.value }); m.close(); reload(); }
        catch (x) { err.textContent = x.message; } } }, 'Save settings')));
  }
  async function history() {
    const box = h('div', { class: 'small muted' }, 'Loading…');
    const m = modal('Qualification history', box, h('div', { class: 'dlg-b' }, h('button', { type: 'button', class: 'btn', onclick: () => m.close() }, 'Close')));
    try {
      const rows = await call('GET', '/api/quals/log');
      box.replaceChildren(rows.length ? h('ol', { class: 'hist' }, rows.map((r) => h('li', {}, h('b', {}, r.action), ' · ', fmtWhen(r.at), ' · ', r.user_name,
        h('div', { class: 'small muted' }, Object.entries(r.detail || {}).map(([k, v]) => `${k}: ${v && typeof v === 'object' ? JSON.stringify(v) : v}`).join(' · '))))) : 'No changes yet.');
    } catch (x) { box.textContent = x.message; }
  }

  const src = Q.tide.off ? h('p', { class: 'notice small', role: 'alert' }, Q.tide.off, ' Results from TIDE cannot be shown now.')
    : h('p', { class: 'srcline small' }, Q.tide.linked ? [pill('TIDE linked', 'ok'), ' Test results come from TIDE training records (trainer and approval in TIDE). Certificates and audits before CLEAR are recorded here.']
      : [pill('TIDE not linked', 'muted'), ' Test results, certificates and audits before CLEAR are recorded here.']);
  const itemsPanel = h('details', { class: 'panel' }, h('summary', {}, h('b', {}, 'Required items'), h('span', { class: 'small muted' }, ` ${I.length} · requalification every ${Q.settings.requal_months} months · lead auditors need ${Q.settings.lead_min_audits} audits`)),
    h('ul', { class: 'qreq' }, I.map((it) => { const d = sop(it.sop_number);
      return h('li', {}, h('b', {}, it.title), ' ', pill(it.level === 'lead' ? 'Lead auditors' : 'All auditors', it.level === 'lead' ? 'brand' : 'info'),
        h('div', { class: 'small muted' }, it.tide_codes.length ? 'TIDE: ' + it.tide_codes.join(', ') : 'Recorded in CLEAR',
          it.sop_number ? [' · QMS SOP: ', it.sop_number, d ? ` rev ${d.revision} – ${d.title}` : Q.sops ? ' (not found in QMS)' : ''] : '')); })),
    Q.can_manage ? h('div', { class: 'row' }, h('button', { type: 'button', class: 'btn sm', onclick: editItems }, 'Edit items'), h('button', { type: 'button', class: 'btn sm', onclick: editSettings }, 'Settings'), h('button', { type: 'button', class: 'btn sm ghost', onclick: history }, 'History')) : null);

  add($app.replaceChildren() || $app,
    pageHead('Auditor qualification', 'Who may audit: tests on EU GMP, US FDA, Revised Schedule M, ALCOA+ and ISO 19011, the plant\'s audit SOP, certificates and audit experience. Lead auditors also need audits done.',
      Q.can_manage ? h('button', { type: 'button', class: 'btn pri', onclick: () => record(null) }, '+ Record result') : null),
    taskCards([{ n: count('qualified'), label: 'Qualified', hint: 'All required items valid', tone: 'ok' }, { n: count('due'), label: 'Due for requalification', hint: `Within ${Q.settings.due_days} days`, tone: 'info' },
      { n: count('expired'), label: 'Expired', hint: 'Requalify before the next audit', tone: 'todo' }, { n: count('not_qualified'), label: 'Not qualified', hint: 'Missing items or audits', tone: 'todo' }]),
    src, Q.people_off ? h('p', { class: 'err' }, Q.people_off) : null,
    h('div', { class: 'panel qpanel' }, P.length ? h('div', { class: 'qwrap' }, h('table', { class: 'qmatrix stack' }, h('thead', {}, head), h('tbody', {}, rows)))
      : h('p', { class: 'empty' }, 'No auditors yet: give people the Lead auditor or audit team right in Medhanta.')),
    h('div', { class: 'qlegend small muted' }, Object.entries({ ok: 'valid', due: 'due soon', expired: 'expired', missing: 'not passed' }).map(([k, l]) => h('span', { class: 'qc-' + CELL[k][1] }, h('b', { class: 'qsym' }, CELL[k][0]), ' ', l))),
    itemsPanel);
}
