// Internal audit flow (owner 29 Nov 2026): audit page for audits with a "flow" object, the audit trail page and the Team page.
// Platform (round 1, 10 Dec 2026): people are core employees (ids = uuid text); the Team page shows them read-only with
// the role from their Medhanta rights; the HoD keeps the department list here.
// The audit's lead auditor assigns areas (department, answerer, verifier, re-verifier) and single lines, then starts the
// audit (owner 13 Dec 2026: the HoD only picks the lead auditor); the assigned person answers (5 statuses,
// condition, evidence, observation, grade + risk assessment when not met); a second person verifies; a third re-verifies;
// either can send it back with a reason. The server enforces every rule (select.js flowCan); the page only shows what the
// same rule allows. All data text goes in via textContent (h()).
import { AREA_NAMES, GRADES, FLOW_ANSWERS, NOT_MET, PART, POS, NEG, STATES, ROLES, RISK_LEVELS, RISK_NOTE, riskOverall, auditLines, lineStats, flowStats, assigneeOf, flowCan, assignGaps, gapText,
  stateOf, otherKey, modeOf, selectItems, selectPoints, selectOthers, MARKETS, trailDetail, trailMove, canAssign, canClose, rdText } from './select.js';
import { h, add, call, fmtDate, serverNow, DATA, BYID, ME, qa, cardHead, paint, edLayer, edLegend, renderTables, alsoLine, pointBody, otherBody, otherSrc, askAbout,
  byArea, matches, pointMatches, otherHeader, isBeta, betaNote, resetLic, siteSelect, siteLine, FIELD } from './app.js';
import { askConfirm, askText, tell, pageHead, stepper, auditStep, backLink, pill, moreMenu, req, AI_CHECK } from './ui.js'; // UI revamp (owner 13 Dec 2026)
import { qualNote } from './quals.js'; // auditor qualification warning in the team assignment (D60)

const STATUS_CLS = (v) => (POS.has(v) ? 'Yes' : NEG.has(v) ? 'No' : PART.has(v) ? 'Part' : v === 'N/A' ? 'NA' : '');
const SHORT = { 'Partially compliant': 'Partially', 'Conditionally compliant': 'Conditionally', 'Not compliant': 'Not compliant', Compliant: 'Compliant', 'N/A': 'N/A' };
async function team() { return call('GET', '/api/team'); }
// deactivated logins (owner 9 Dec) are not offered, except where already chosen (the old assignment keeps the name)
const pickable = (p, sel) => p.active !== false || sel === p.id; // ids: core employee ids (uuid text)
const personOpts = (people, sel, none = '—') => [h('option', { value: '' }, none), ...people.filter((p) => pickable(p, sel)).map((p) => h('option', { value: p.id, selected: sel === p.id }, p.name + (p.dept ? ' · ' + p.dept : '') + (p.active === false ? ' (deactivated)' : '')))];

// ---------- AI area of the auditor screen (owner 9 Dec 2026: clean, separate sections) ----------
// 1. a highlighted AI disclaimer; 2. "What can potentially go wrong" = the engine's overall scenario (overall.reason) with its
// overall level, and the "Do now" containment list; 3. a clean table Potential risks | Potential criticality | Potential
// remediation. Mapping of the engine fields: risk -> Potential risks, level (High / Medium / Low, set by the engine's code)
// -> Potential criticality, actions (mitigation) -> Potential remediation; why / basis -> "Why this criticality" (folded).
// The auditor types the rows, or presses "Suggest risks and fixes" (engine fixadvice/risk/live/api.py, web/risk-enabled): the
// rows are prefilled as a SUGGESTION that the auditor confirms or edits; the server compares (cleanRisks, audit trail).
export const AI_NOTE = 'These suggestions are generated with AI. Please validate them before use; use at your own discretion.';
export const aiNote = () => h('div', { class: 'aidisc', role: 'note' }, h('b', {}, AI_CHECK), ' ', AI_NOTE); // D64: the owner's words first (2 Jan 2027)
const lineTitle = (l) => (l.kind === 'point' ? l.point.question : l.kind === 'company' ? (l.company.title ? l.company.title + ': ' : '') + l.text : l.kind === 'other' ? l.item.ref + ': ' + l.text : `${l.item.ref} (${l.n}): ${l.text}`);
const critBadge = (lv) => h('span', { class: 'badge lv-' + lv }, lv);
const RISK_HEAD = ['Potential risks', 'Potential criticality', 'Potential remediation'];
// form() -> the answer form's current {a, note, ev, cond}; v = the saved answer (its risks and kept suggestion).
function riskBlock(v, ctx) {
  let sug = v.sug || (!v.risks?.length ? v.auto?.sug : null) || null; let job = null;
  const body = h('div', { class: 'tbl' }); const tb = h('table', { class: 'risktbl edit' }, h('thead', {}, h('tr', {}, RISK_HEAD.map((x) => h('th', {}, x)), h('th', {}, ''))));
  body.append(tb);
  const ovEl = h('div', { class: 'small riskov' });
  const overall = () => {
    const rs = read(); const o = riskOverall(rs.filter((r) => RISK_LEVELS.includes(r.level)).map((r) => ({ ...r, why: r.si != null && sug?.risks[r.si]?.level === r.level ? sug.risks[r.si].why : '' })));
    ovEl.replaceChildren(...(o ? [h('b', {}, 'Overall criticality (highest row): '), critBadge(o.level)] : []));
  };
  const addRow = (r = {}, si = null) => {
    const risk = h('textarea', { class: 'rk', placeholder: 'What can go wrong in the plant (impact)' }); risk.value = r.risk || '';
    const level = h('select', { class: 'rl' }, h('option', { value: '' }, 'Choose…'), RISK_LEVELS.map((x) => h('option', { value: x, selected: r.level === x }, x)));
    const mit = h('textarea', { class: 'rm', placeholder: 'Remediation / CAPA' }); mit.value = r.mitigation || '';
    const tag = h('div', { class: 'rtag small' });
    const grp = h('tbody', { class: 'rrow' });
    grp.append(h('tr', {}, h('td', {}, risk), h('td', {}, level), h('td', {}, mit), h('td', {}, h('button', { type: 'button', class: 'btn sm', title: 'Remove this row', onclick: () => { grp.remove(); overall(); } }, '✕'))),
      h('tr', { class: 'tagrow' }, h('td', { colspan: 4 }, tag)));
    if (si != null) grp.dataset.si = si; if (r.src) grp.dataset.saved = r.src;
    const mark = () => {
      tag.replaceChildren();
      if (grp.dataset.si != null) {
        const s = sug?.risks[+grp.dataset.si]; const same = s && risk.value.trim() === s.risk && level.value === s.level && mit.value.trim() === s.mitigation;
        tag.append(h('span', { class: same ? 'sg' : 'ed' }, same ? (grp.dataset.saved === 'suggested' ? 'AI suggestion – confirmed' : 'AI suggestion – check it, then submit to confirm') : 'AI suggestion, changed by you' + (s && level.value !== s.level ? ` (suggested: ${s.level})` : '')));
        if (s?.why || s?.basis) tag.append(h('details', { class: 'why' }, h('summary', {}, 'Why this criticality'), h('div', { class: 'muted' }, 'Suggested ' + s.level + (s.why ? ' ' + s.why : '') + (s.basis ? '. ' + s.basis : ''))));
      }
      overall();
    };
    for (const x of [risk, level, mit]) x.addEventListener('input', mark);
    tb.append(grp); mark();
  };
  const fill = (list) => { tb.querySelectorAll('tbody').forEach((x) => x.remove()); (list?.length ? list : [{}]).forEach((r) => addRow(r, r.si ?? null)); overall(); };
  fill(v.risks?.length ? v.risks : sug && sug === v.auto?.sug ? sug.risks.map((x, i) => ({ ...x, si: i })) : v.risks);
  const scen = h('div');
  const showSug = () => scen.replaceChildren(...(!sug ? [] : [aiNote(), h('div', { class: 'aisec' }, h('h4', {}, 'What can potentially go wrong'),
    sug.overall ? h('p', { class: 'small' }, h('b', {}, 'Potential criticality: '), critBadge(sug.overall.level), ' ', sug.overall.reason || '') : null,
    sug.now?.length ? h('div', { class: 'small' }, h('b', {}, 'Do now (contain):'), h('ul', {}, sug.now.map((x) => h('li', {}, x)))) : null)]));
  showSug();
  const msg = h('div', { class: 'small' });
  const btn = ME.risk && !ctx.noAi ? h('button', { type: 'button', class: 'btn sm aibtn', onclick: async () => {
    const f = ctx.form(); msg.className = 'small'; msg.textContent = '';
    if (!NOT_MET.has(f.a)) { msg.textContent = 'Choose Not / Partially / Conditionally compliant first.'; return; }
    if ((f.note + ' ' + f.ev).trim().length < 20) { msg.className = 'small err'; msg.textContent = 'First write the observation (at least a sentence): the suggestion is built from it.'; return; }
    if (read().length && !(await askConfirm('Replace the rows typed here with the AI suggestion?', { ok: 'Replace' }))) return;
    btn.disabled = true; const t0 = Date.now();
    const tick = () => { msg.className = 'small aiload'; msg.setAttribute('role', 'status'); msg.replaceChildren(h('span', { class: 'spin', 'aria-hidden': 'true' }), `Working on the suggestion… this can take a few minutes (${Math.round((Date.now() - t0) / 1000)} s). You can keep filling the form.`); };
    try {
      let r = await call('POST', `/api/audits/${ctx.id}/risk`, { key: ctx.key, ...f }); const j = r.job; tick();
      while (r.status === 'running') { await new Promise((ok) => setTimeout(ok, 5000)); tick(); r = await call('GET', '/api/risk/' + j); }
      if (r.status !== 'ok') { msg.className = 'small err'; msg.textContent = r.message || 'No suggestion could be made.'; return; }
      job = j; sug = { risks: r.risks, overall: r.overall, now: r.now };
      fill(r.risks.map((x, i) => ({ ...x, si: i }))); showSug();
      msg.className = 'small'; msg.textContent = 'Suggestion filled in below. Check each row and criticality, change what is wrong, then submit the answer.';
    } catch (x) { msg.className = 'small err'; msg.textContent = x.message; } finally { btn.disabled = false; }
  } }, 'Suggest risks and fixes (AI)') : null;
  const el = h('div', { class: 'riskbox' }, h('div', { class: 'row', style: 'justify-content:space-between' }, h('b', {}, 'Risk assessment'), btn), msg, scen,
    h('div', { class: 'aisec' }, h('h4', {}, 'Risk assessment table'), body, ovEl, h('button', { type: 'button', class: 'btn sm', onclick: () => addRow() }, '+ Add row')));
  function read() {
    return [...tb.querySelectorAll('tbody.rrow')].map((r) => ({ risk: r.querySelector('.rk').value, level: r.querySelector('.rl').value, mitigation: r.querySelector('.rm').value,
      ...(r.dataset.si != null ? { si: +r.dataset.si } : {}) })).filter((r) => r.risk.trim() || r.mitigation.trim());
  }
  return { el, get: read, job: () => job };
}
const SRC_TAG = { suggested: 'AI suggestion, confirmed', edited: 'AI suggestion, edited' };
const decCell = (d) => (!d ? h('td', { class: 'muted' }, '–') : h('td', {}, h('span', { class: 'sbadge ' + (d.ok ? 's-Yes' : 's-No') }, d.ok ? 'Accepted' : 'Rejected'), d.c ? h('div', { class: 'small' }, d.c) : null));
// read-only risk table; with the verifier / re-verifier decision columns when they exist (dec: [[label, rd], ...])
function riskView(v, dec = []) {
  const risks = v.risks; if (!risks?.length) return null; const o = riskOverall(risks); const cols = dec.filter(([, rd]) => rd?.length);
  const tb = h('table', { class: 'risktbl stack' }, h('tr', { class: 'hd' }, RISK_HEAD.map((x) => h('th', {}, x)), cols.map(([l]) => h('th', {}, l))),
    risks.map((r, i) => h('tr', {}, h('td', { 'data-label': RISK_HEAD[0] }, r.risk, SRC_TAG[r.src] ? h('div', { class: 'small muted' }, SRC_TAG[r.src] + (r.sl ? ', suggested ' + r.sl : '')) : null),
      h('td', { 'data-label': RISK_HEAD[1] }, critBadge(r.level)), h('td', { class: 'pre', 'data-label': RISK_HEAD[2] }, r.mitigation || ''), cols.map(([l, rd]) => { const c = decCell(rd[i]); c.dataset.label = l; return c; }))));
  return h('div', { class: 'riskbox' }, risks.some((r) => r.src !== 'manual') ? aiNote() : null,
    v.sug?.overall?.reason ? h('div', { class: 'aisec' }, h('h4', {}, 'What can potentially go wrong'), h('p', { class: 'small' }, v.sug.overall.reason)) : null,
    h('div', { class: 'aisec' }, h('h4', {}, 'Risk assessment table'), h('div', { class: 'tbl' }, tb), h('div', { class: 'small' }, h('b', {}, 'Overall criticality (highest row): '), critBadge(o.level))));
}

// ---------- "Pull corresponding SOPs" (owner 9 Dec): the SOP finder for one point; shown in the AI area with the disclaimer.
// The suggestion fills the compliance choice only when the auditor clicks "Use this suggestion"; it is never set by itself.
const SOP_SUGGEST = { COVERED: 'Compliant', GAP: 'Partially compliant', MISSING: 'Not compliant' };
const SOP_HEAD = { COVERED: 'Your SOP covers this', GAP: 'Your SOP has a gap', MISSING: 'SOP not found' };
// UI revamp (owner 14 Dec): a verdict header in a semantic colour (covers = green, gap = amber, not found = red), one card per
// governing SOP section, a tidy list of the gaps, the suggested-SOP box and the suggestion as a secondary button. Same texts.
const SOP_TONE = { COVERED: ['ok', '✓'], GAP: ['warn', '!'], MISSING: ['bad', '✕'] };
export const sopLoading = () => h('div', { class: 'aiload small', role: 'status', 'aria-live': 'polite' }, h('span', { class: 'spin', 'aria-hidden': 'true' }), 'Searching the SOP library… this can take a minute or two.');
export function sopResult(r, use) {
  if (r.status !== 'answered') return h('div', { class: 'notice small', role: 'status' }, r.message || 'The SOP finder is not available right now. Please try again later.');
  const card = (g) => h('div', { class: 'sopcard' }, h('div', { class: 'sopcard-h' }, h('span', { class: 'sopno' }, g.sop), g.title ? h('span', { class: 'soptitle' }, g.title) : '',
      g.section ? h('span', { class: 'pill pill-muted sopsec' }, 'section ' + g.section) : ''),
    g.says ? h('blockquote', { class: 'small' }, g.says) : '');
  const sug = SOP_SUGGEST[r.verdict]; const [tone, icon] = SOP_TONE[r.verdict] || ['muted', '?'];
  const searched = r.pool_label || r.label; // which SOP library was searched: "Plant SOPs (QMS)" or the sample pool
  return h('div', { class: 'aibox sopres' }, aiNote(),
    h('div', { class: 'sopv sopv-' + tone }, h('span', { class: 'sopv-i', 'aria-hidden': 'true' }, icon),
      h('div', { class: 'sopv-t' }, h('h4', {}, SOP_HEAD[r.verdict] || String(r.verdict || '')), r.summary ? h('p', { class: 'small' }, r.summary) : ''),
      searched ? h('span', { class: 'badge info sopv-s' }, 'Searched: ' + searched) : ''),
    r.verdict !== 'MISSING' && r.governing?.length ? h('div', { class: 'aisec' }, h('h4', {}, 'Governing SOP sections'), h('div', { class: 'sopcards' }, r.governing.map(card))) : '',
    r.verdict === 'GAP' && r.missing?.length ? h('div', { class: 'aisec' }, h('h4', {}, 'What the SOP lacks'),
      h('ul', { class: 'soplacks small' }, r.missing.map((m) => h('li', {}, h('span', { class: 'sopno' }, m.sop), m.title ? ' ' + m.title : '', ': ', m.lacks)))) : '',
    r.verdict === 'MISSING' && r.suggested_sop?.title ? h('div', { class: 'aisec sopnew' }, h('h4', {}, 'Suggested SOP: ' + r.suggested_sop.title),
      h('ol', { class: 'small' }, (r.suggested_sop.contents || []).map((c) => h('li', {}, typeof c === 'string' ? c : c.line || '')))) : '',
    sug ? h('div', { class: 'row sopuse' }, h('span', { class: 'small' }, 'Suggested status: ', h('b', {}, sug)),
      h('button', { class: 'btn sm', type: 'button', onclick: () => use(sug) }, 'Use this suggestion')) : '');
}

// ---------- Audit Assistant (owner go 5 Dec 2026; renamed + run history + reports + connected products 9 Dec) ----------
const AUTO_KIND = { compliant: 'Compliant', partial: 'Partially compliant', conditional: 'Conditionally compliant', not_compliant: 'Not compliant', needs_person: 'Needs a person on site', cannot_check: 'Cannot check from data' };
// the draft's banner + its evidence pack (records checked, which check failed, record ids)
function autoNote(d, draft) {
  const p = d.pack || {};
  const det = h('details', { class: 'small' }, h('summary', {}, 'How it was checked'),
    p.method ? h('div', {}, p.method) : null,
    p.coverage ? h('div', {}, `Checked: ${p.coverage.says}: ${p.coverage.count}`) : null,
    p.population != null ? h('div', {}, `Records in the period: ${p.population}; sampled: ${p.sample?.size ?? 0} (always included major/critical: ${p.sample?.always_included ?? 0})`) : null,
    p.rules?.length ? h('ul', {}, p.rules.map((r) => h('li', {}, `${r.says}: ${r.count} found (allowed ${r.max_count})`, r.records?.length ? h('span', { class: 'muted' }, ' – ' + r.records.slice(0, 15).join(', ') + (r.records.length > 15 ? ' …' : '')) : null))) : null,
    p.attributes?.length ? h('ul', {}, p.attributes.map((x) => h('li', {}, `${x.ask}: ${x.failed.length ? 'no on ' + x.failed.join(', ') : 'yes on all sampled'}`, x.for_person?.length ? h('span', { class: 'muted' }, ` (a person must read ${x.for_person.length} record(s))`) : null))) : null,
    p.blocked_by?.length ? h('div', { class: 'muted' }, 'Not checked (data not published yet): ' + p.blocked_by.join('; ')) : null,
    p.error ? h('div', { class: 'err' }, 'Could not check: ' + p.error) : null,
    h('div', { class: 'muted' }, `Data views: ${(p.views || []).join(', ') || '—'} · test card v${p.card_version ?? '?'} · card set ${d.card_set} · ${d.rule_version} · period ${d.period}`));
  return h('div', { class: 'autonote' }, h('div', { class: 'small' }, h('span', { class: 'badge auto' }, 'Audit Assistant ' + (draft ? 'draft' : 'check')), ' ',
    h('b', {}, AUTO_KIND[d.kind] || d.kind), d.why ? h('span', { class: 'muted' }, ' – ' + d.why) : null,
    draft ? h('div', { class: 'aicheck' }, AI_CHECK) : null, // D64: the owner's AI notice on every Audit Assistant draft
    draft ? h('div', { class: 'muted' }, d.a ? 'Prefilled below from the plant data. Check it, change what is wrong, then submit the answer.' : 'Not answered by the Audit Assistant: check it yourself.') : null), det);
}
function autoPanel(id, onDone, mine = false) { // mine (owner 14 Dec): an auditor's run on his own points only
  const box = h('div', { class: 'panel runbox' }); const from = h('input', { type: 'date' }), to = h('input', { type: 'date' });
  const y = serverNow(); to.value = y.toISOString().slice(0, 10); y.setFullYear(y.getFullYear() - 1); from.value = y.toISOString().slice(0, 10);
  const out = h('div', { class: 'small' }); let timer = null; let sawRunning = false;
  const show = (j) => {
    if (!j || j.status === 'none') { out.replaceChildren(); return; }
    if (j.status === 'unavailable' || j.status === 'failed') { out.replaceChildren(h('span', { class: 'err' }, j.message)); go.disabled = !ME.auto; return; }
    const pct = j.phase === 'checks' ? (j.checks_total ? Math.max(5, Math.round(10 * j.checks_done / j.checks_total)) : 5) : j.risk_total ? 10 + Math.round(90 * j.risk_done / j.risk_total) : 100;
    const sm = Object.entries(j.summary || {}).map(([k, n]) => `${AUTO_KIND[k] || k} ${n}`).join(' · ');
    out.replaceChildren(h('div', { class: 'bar' }, h('span', { style: `width:${pct}%` })),
      h('div', {}, j.phase === 'checks' ? (j.checks_total ? `Checking the plant data… ${j.checks_done} of ${j.checks_total} checks done. This can take a few hours; you can leave this page and come back.` : 'Checking the plant data…') : j.phase === 'risks' ? `Drafts filled: ${j.drafted}. Risk assessment: ${j.risk_done} of ${j.risk_total} done (US$${j.spent} of US$${j.cap} cap).`
        : `Done. Drafts filled: ${j.drafted}${j.skipped ? ` (${j.skipped} already answered, left alone)` : ''}. Risk suggestions: ${j.risk_done}${j.risk_reused ? ` (${j.risk_reused} reused)` : ''}. Cost US$${j.spent}.`),
      ...[sm ? h('div', { class: 'muted' }, sm) : null, j.message ? h('div', { class: 'muted' }, j.message) : null].filter(Boolean));
    if (j.status === 'running') { sawRunning = true; go.disabled = true; clearTimeout(timer); timer = setTimeout(poll, 4000); }
    else { go.disabled = !ME.auto; if (j.status === 'done' && sawRunning && onDone) { sawRunning = false; onDone(); } }
  };
  const poll = async () => { if (!document.body.contains(box)) return; try { show(await call('GET', `/api/audits/${id}/auto`)); } catch (x) { out.replaceChildren(h('span', { class: 'err' }, x.message)); } };
  const go = h('button', { class: 'btn pri big', disabled: !ME.auto, onclick: async () => {
    if (!(await askConfirm(mine ? 'Run the Audit Assistant on your points? It reads the plant data (read-only), fills drafts on YOUR audit points that are not answered yet (nobody else\'s), and then suggests risks and fixes for the points not met.\n\nA run can take a while. It runs in the background: you can leave the page and come back.'
      : 'Run the Audit Assistant? It reads the plant data (read-only), fills drafts on points nobody has answered yet, and then suggests risks and fixes for the points not met.\n\nA full run can take a few hours. It runs in the background: you can leave the page and come back.', { title: mine ? 'Run the Audit Assistant on my points' : 'Run the Audit Assistant', ok: mine ? 'Run on my points' : 'Run Audit Assistant' }))) return;
    go.disabled = true; try { show(await call('POST', `/api/audits/${id}/auto`, { period_from: from.value, period_to: to.value })); } catch (x) { go.disabled = false; out.replaceChildren(h('span', { class: 'err' }, x.message)); }
  } }, mine ? '▶ Run on my points' : '▶ Run Audit Assistant');
  add(box, h('h3', {}, mine ? 'Run the Audit Assistant on my points' : 'Run the Audit Assistant'),
    h('p', { class: 'small muted' }, mine ? 'It checks the plant data of the connected products with fixed test cards and fills each of YOUR unanswered points as a draft. You still check and submit each answer; it is verified and re-verified as usual.'
      : 'It checks the plant data of the connected products with fixed test cards and fills each point as a draft. People still answer, verify and re-verify.'),
    ME.auto ? null : h('p', { class: 'small err' }, 'The Audit Assistant is not switched on for this site yet (no plant connection).'),
    h('div', { class: 'row', style: 'margin-top:6px' }, h('label', { class: 'small' }, 'Period from ', from), h('label', { class: 'small' }, 'to ', to), go), out);
  poll(); return box;
}
const initials = (name) => name.replace(/[^A-Za-z0-9 ]/g, ' ').split(/\s+/).filter(Boolean).slice(0, 2).map((w) => w[0].toUpperCase()).join('') || '?';
function productsPanel(list) {
  const card = (p) => {
    const badge = h('span', { class: 'pinit' }, initials(p.name));
    const img = p.logo ? h('img', { src: p.logo, alt: '', loading: 'lazy', onerror: (e) => e.target.replaceWith(badge) }) : badge;
    return h('a', { class: 'pcard', href: p.url, target: '_blank', rel: 'noopener', title: 'Open ' + p.name + ' (new tab)' }, h('span', { class: 'plogo' }, img), h('span', { class: 'pname' }, p.name), h('span', { class: 'pgo' }, 'Open ↗'));
  };
  return h('div', { class: 'panel' }, h('h3', {}, 'Connected products'), h('p', { class: 'small muted' }, 'The Audit Assistant reads the records of these products for this plant (read-only). Click one to open it.'),
    list.length ? h('div', { class: 'pgrid' }, list.map(card)) : h('p', { class: 'small muted' }, 'No product is connected yet.'));
}
const countsText = (c) => RUN_ORDER_UI.filter((k) => c?.[k]).map((k) => `${k} ${c[k]}`).join(' · ');
const NO_CHECK = 'No automated check'; // a point with no check in the card set: a person must audit it (neutral, round 3c)
const RUN_ORDER_UI = ['Not compliant', 'Partially compliant', 'Conditionally compliant', 'Needs a person on site', 'Cannot check from data', NO_CHECK, 'Compliant', 'N/A'];
// owner 14 Dec 2026: an auditor (audit team, auditor right) of points in a started audit may run the Assistant on them
const myAuditorPoints = (a) => { if (ME.role !== 'member' || !(ME.permissions || []).includes('audit.audit.perform') || a.planned || !a.flow) return 0;
  const all = auditLines(DATA, a.config); return all.filter((l) => l.kind === 'point' && assigneeOf(a.flow, l, all).answerer === ME.id).length; };
export async function viewAssistant(id) {
  const [a, runs, pr] = await Promise.all([call('GET', '/api/audits/' + id), call('GET', `/api/audits/${id}/runs`), call('GET', '/api/products')]);
  const tb = h('table', {}, h('tr', {}, ['Started', 'By', 'Period', 'Status', 'Result', ''].map((x) => h('th', {}, x))),
    runs.map((r) => h('tr', {}, h('td', {}, fmtDate(r.started)), h('td', {}, r.by), h('td', {}, r.period), h('td', {}, r.status + (r.source === 'command line' ? ' (command line)' : '')), h('td', { class: 'small' }, countsText(r.counts) || '–'),
      h('td', {}, r.status === 'running' ? h('span', { class: 'muted small' }, 'running…') : h('a', { class: 'btn sm', href: `#/run/${id}/${r.id}` }, 'Open report')))));
  add($app().replaceChildren() || $app(), backLink('#/audit/' + id, 'Back to audit'),
    pageHead('Audit Assistant: ' + a.name, 'Checks the plant data of the connected products and fills drafts. People still answer, verify and re-verify.'), aiNote(),
    a.status === 'open' && modeOf(a.config) === 'points' && (qa() || myAuditorPoints(a) > 0) ? autoPanel(id, () => viewAssistant(id), !qa()) : null,
    h('div', { class: 'panel' }, h('h3', {}, 'Reports (runs of this audit)'), runs.length ? h('div', { class: 'rep tbl' }, tb) : h('p', { class: 'small muted' }, 'No run yet.')),
    productsPanel(pr.products));
}
// Audit Assistant report (owner 9 Dec, section 7): header card, status tiles + chart, one card per point (plain sentence, record
// chips, AI risk suggestions, "How it was checked" folded), Compliant / cannot-check folded, print + Excel, technical footer.
// Sections render their cards only when opened (about 800 points per run).
const TILE = [['Not compliant', 'c-no'], ['Partially compliant', 'c-part'], ['Conditionally compliant', 'c-cond'], ['Needs a person on site', 'c-np'], ['Cannot check from data', 'c-cc'], [NO_CHECK, 'c-nc'], ['Compliant', 'c-yes'], ['N/A', 'c-na']];
const OPEN_FIRST = new Set(['Not compliant', 'Partially compliant', 'Conditionally compliant']);
const CRIT = { critical: 'High', major: 'Medium', minor: 'Low' };
const dayFmt = (d, y = true) => new Date(d + 'T00:00:00Z').toLocaleDateString('en-GB', { day: 'numeric', month: 'short', ...(y ? { year: 'numeric' } : {}), timeZone: 'UTC' });
const periodText = (a, b) => (a && b ? `${dayFmt(a, a.slice(0, 4) !== b.slice(0, 4))} – ${dayFmt(b)}` : '');
function recChips(rec, n) {
  const box = h('div', { class: 'recs' }); const draw = (all) => { box.replaceChildren(...(all ? rec : rec.slice(0, 8)).map((x) => h('span', { class: 'rchip' }, x)));
    if (!all && rec.length > 8) box.append(h('button', { class: 'btn sm', onclick: () => draw(true) }, `Show all ${n}`));
    else if (n > rec.length) box.append(h('span', { class: 'small muted' }, ` … ${n - rec.length} more in the Excel export`)); };
  draw(false); return box;
}
function sugBlock(sug) {
  if (!sug?.risks?.length) return null;
  return h('div', { class: 'riskbox' }, aiNote(), sug.overall?.reason ? h('div', { class: 'aisec' }, h('h4', {}, 'What can potentially go wrong'), h('p', { class: 'small' }, sug.overall.reason)) : null,
    h('div', { class: 'tbl' }, h('table', { class: 'risktbl' }, h('tr', {}, RISK_HEAD.map((x) => h('th', {}, x))),
      sug.risks.map((r) => h('tr', {}, h('td', {}, r.risk), h('td', {}, critBadge(r.level)), h('td', { class: 'pre' }, r.mitigation || ''))))));
}
function runCard(f, id, period) {
  const d = f.d || {}; const crit = CRIT[f.grade];
  const how = h('details', { class: 'how' }, h('summary', {}, 'How it was checked'), h('ul', { class: 'small' },
    (d.checks || []).map((c) => h('li', {}, c.n > c.max ? h('span', { class: 'err' }, `✗ ${c.n} found (allowed ${c.max})`) : h('span', { class: 'ok' }, '✓ passed'), ' ', c.says)),
    (d.not_run || []).map((c) => h('li', { class: 'muted' }, '– not run: ', c.says, c.why ? ` (${c.why})` : ''))),
    h('div', { class: 'small muted' }, [period && 'Data period: ' + period, d.cover?.n ? `Records in scope: ${d.cover.n}` : '', d.products?.length ? 'Data read from: ' + d.products.join(', ') : ''].filter(Boolean).join(' · ')),
    !d.checks && f.evidence ? h('div', { class: 'small muted' }, f.evidence) : null);
  return h('div', { class: 'card point rcard' },
    h('div', { class: 'chead' }, h('span', { class: 'sbadge s-' + (STATUS_CLS(f.status) || 'Other') }, f.status), h('span', { class: 'badge' }, AREA_NAMES[f.area] || f.area),
      crit ? h('span', { class: 'badge lv-' + crit }, 'Criticality: ' + crit) : null, h('span', { class: 'small muted pref' }, f.key.replace(/^P:/, ''))),
    h('div', { class: 'ctitle' }, f.point),
    f.summary || f.observation ? h('div', { class: 'found' }, h('b', {}, 'What we found: '), f.summary || f.observation) : null,
    (d.found || []).length ? h('div', {}, d.found.map((x, i) => h('div', { class: 'fitem' }, d.found.length > 1 || i ? h('div', { class: 'small' }, x.sev ? h('span', { class: 'badge lv-' + CRIT[x.sev] }, CRIT[x.sev]) : null, ' ', x.what, ` (${x.n})`) : null,
      x.rec.length ? recChips(x.rec, x.n) : null))) : null,
    sugBlock(f.sug),
    (f.status === 'Compliant' && !d.checks?.length) || f.status === NO_CHECK ? null : how,
    h('div', { class: 'row noprint' }, h('button', { class: 'btn sm', onclick: () => { sessionStorage.setItem('mac_focus', f.point); location.hash = '#/audit/' + id; } }, 'Open this point in the audit')));
}
export async function viewRun(id) {
  const rid = (location.hash.match(/^#\/run\/\d+\/(\d+)/) || [])[1];
  const r = await call('GET', `/api/audits/${id}/runs/${rid}`);
  const known = new Set(TILE.map(([k]) => k)); const total = r.findings.length; const period = periodText(r.period_from, r.period_to);
  const groups = [...TILE.map(([k, cls]) => [k, cls, r.findings.filter((f) => f.status === k)]), ['Other', 'c-na', r.findings.filter((f) => !known.has(f.status))]].filter(([, , l]) => l.length);
  const secs = new Map();
  const sec = ([k, cls, list]) => {
    const body = h('div', { class: 'areabody' }); let done = false; const fill = () => { if (done) return; done = true; add(body, list.map((f) => runCard(f, id, period))); };
    const det = h('details', { class: 'area rsec', id: 'sec-' + cls }, h('summary', {}, h('span', {}, h('span', { class: 'dot ' + cls }), k), h('span', { class: 'c' }, String(list.length))), body);
    det.addEventListener('toggle', () => det.open && fill()); if (OPEN_FIRST.has(k)) { det.open = true; fill(); }
    secs.set(k, det); return det;
  };
  const sections = groups.map(sec);
  const tiles = h('div', { class: 'tiles' }, TILE.filter(([k]) => r.counts?.[k]).map(([k, cls]) => h('button', { class: 'tile ' + cls, onclick: () => { const d = secs.get(k); if (d) { d.open = true; d.scrollIntoView({ behavior: 'smooth' }); } } },
    h('span', { class: 'tn' }, String(r.counts[k])), h('span', { class: 'tl' }, k))));
  const chart = h('div', { class: 'chart', role: 'img', 'aria-label': TILE.map(([k]) => `${k} ${r.counts?.[k] || 0}`).join(', ') },
    TILE.filter(([k]) => r.counts?.[k]).map(([k, cls]) => { const n = r.counts[k]; const pct = total ? Math.round(1000 * n / total) / 10 : 0;
      return h('div', { class: 'crow' }, h('span', { class: 'clbl' }, k), h('span', { class: 'ctrack' }, h('span', { class: 'cfill ' + cls, style: `width:${pct}%` })), h('span', { class: 'cval' }, `${n} (${pct}%)`)); }));
  const runOn = r.started ? fmtDate(r.started) : ''; // plant time (D62)
  add($app().replaceChildren() || $app(),
    h('div', { class: 'row noprint', style: 'margin-bottom:12px' }, h('a', { class: 'back', href: '#/assistant/' + id }, '← Audit Assistant'), h('a', { class: 'btn sm', href: '#/audit/' + id }, 'Audit'),
      h('span', { style: 'flex:1' }), h('button', { class: 'btn sm', onclick: () => window.print() }, 'Print / PDF'),
      h('a', { class: 'btn sm', href: `/api/audits/${id}/runs/${r.id}/export.xlsx` }, 'Excel')),
    h('div', { class: 'panel rhead' }, h('h1', {}, 'Audit Assistant report'),
      h('div', { class: 'rtitle' }, r.audit?.name || '', r.audit?.site ? h('span', { class: 'muted' }, ' · ' + r.audit.site) : null),
      h('div', { class: 'small' }, period ? [h('b', {}, 'Data period: '), period, ' · '] : null, `Run on ${runOn} by ${r.by}`, ` · ${total} audit points`),
      r.status === 'incomplete' || r.status === 'interrupted' || r.status === 'failed' ? h('div', { class: 'notice small' }, h('b', {}, r.status === 'incomplete' ? 'Incomplete run: ' : 'Run stopped: '), r.message || '') :
        r.message ? h('div', { class: 'small muted' }, r.message) : null),
    aiNote(),
    h('div', { class: 'panel' }, tiles, chart),
    sections,
    h('details', { class: 'small muted rfoot' }, h('summary', {}, 'Technical details'),
      h('div', {}, `Run ${r.id} · ${r.source === 'command line' ? 'imported from the command line' : 'run from the website'} · status ${r.status} · card set ${r.card_set || '–'} · rules ${r.rule_version || '–'} · drafts filled ${r.drafted}${r.skipped ? `, left alone ${r.skipped}` : ''} · risk suggestions ${r.risk_done}`),
      r.report ? h('details', {}, h('summary', {}, 'Run report (text)'), h('pre', { class: 'small', style: 'white-space:pre-wrap;overflow-x:auto' }, r.report)) : null));
}

// ---------- audit page ----------
// One audit line's flow box (state, answer, sign-offs and the actions this person may take now), with its answer form, the
// verifier / re-verifier form and the attachments. Used by the audit page and by field mode (phone route /field, owner
// 16 Dec 2026: the same screens, toned down). opt: flow() = the audit's flow now (the lead auditor may re-assign on the
// page), changed() = after each save, field = phone mode (no AI buttons; a camera button next to "Add file").
const PHOTO_EXT = { 'image/jpeg': 'jpg', 'image/png': 'png', 'image/webp': 'webp', 'image/gif': 'gif' };
export function lineKit(a, opt = {}) {
  const id = a.id; const answers = a.answers; const files = a.files || []; const field = !!opt.field;
  const flowNow = () => (opt.flow ? opt.flow() : a.flow);
  const pname = Object.fromEntries((a.people || []).map((p) => [p.id, p.name]));
  const allLines = auditLines(DATA, a.config); // the area team needs every line of the audit, not only the member's own
  const ctx = (l) => ({ user: ME, open: a.status === 'open', v: answers[l.key], asg: assigneeOf(flowNow(), l, allLines) });
  const counts = () => opt.changed?.();
  // one line's flow box: who, state, the answer, sign-offs and the actions this user may take
  function flowBox(l, hint) {
    const box = h('div', { class: 'flow' });
    const draw = () => {
      box.replaceChildren(); const v = answers[l.key] || {}; const st = stateOf(v); const asg = assigneeOf(flowNow(), l, allLines); const c = ctx(l);
      box.className = 'flow st-' + (st || 'open');
      const lineAsg = null; // owner 9 Dec: single points are given out by the lead auditor (lead view), not on the HoD's screen
      const dp = (d) => (d ? ` (${d})` : '');
      add(box, h('div', { class: 'flowhead small' }, h('span', { class: 'badge stb' }, STATES[st]),
        h('span', {}, 'Auditor: ', h('b', {}, pname[asg.answerer] || 'not assigned'), dp(asg.dept)),
        asg.verifier ? h('span', { class: 'muted' }, 'Verifier: ' + pname[asg.verifier] + dp(asg.vdept)) : null, asg.reverifier ? h('span', { class: 'muted' }, 'Re-verifier: ' + pname[asg.reverifier] + dp(asg.rdept)) : null,
        lineAsg ? h('label', { class: 'muted' }, 'Point to: ', lineAsg) : null));
      if (v.back && st === 'returned') box.append(h('div', { class: 'backnote small' }, h('b', {}, `Rejected by ${v.back.name} (${v.back.step}): `), v.back.reason,
        v.back.rd?.some((d) => !d.ok) ? h('div', {}, h('b', {}, 'Risk rows: '), rdText(v.back.rd)) : null));
      const canAnswer = !flowCan('answer', c);
      if (v.a && !canAnswer) {
        add(box, h('div', { class: 'answer' }, h('span', { class: 'sbadge s-' + STATUS_CLS(v.a) }, v.a), v.grade ? h('span', { class: 'badge' }, 'grade: ' + v.grade) : null,
          v.cond ? h('div', { class: 'small' }, h('b', {}, 'Condition: '), v.cond) : null, v.ev ? h('div', { class: 'small' }, h('b', {}, 'Evidence seen: '), v.ev) : null,
          v.note ? h('div', { class: 'small' }, h('b', {}, 'Observation: '), v.note) : null, fileList(l.key, false)), v.auto ? autoNote(v.auto, false) : null,
        riskView(v, [['Verifier', v.ver?.rd], ['Re-verifier', v.rev?.rd]]),
        h('div', { class: 'signs small muted' }, v.ans ? `Answered by ${v.ans.name}, ${fmtDate(v.ans.at)}` : '', v.ver ? h('div', {}, `Accepted by the verifier ${v.ver.name}, ${fmtDate(v.ver.at)}${v.ver.c ? ': ' + v.ver.c : ''}`) : null,
          v.rev ? h('div', {}, `Accepted by the re-verifier ${v.rev.name}, ${fmtDate(v.rev.at)}${v.rev.c ? ': ' + v.rev.c : ''}`) : null));
      }
      if (canAnswer) box.append(answerForm(l, v, hint, draw));
      for (const [act, label] of [['verify', 'Verifier'], ['reverify', 'Re-verifier']]) if (!flowCan(act, c)) box.append(signForm(l, v, act, label, draw));
    };
    draw(); return box;
  }
  // attachments of one line (slide 5): list (download links) + add / remove while this user may answer the line
  function fileList(key, edit) {
    const box = h('div', { class: 'files small' }); const err = h('span', { class: 'err' });
    const draw = () => {
      const mine = files.filter((f) => f.key === key); box.replaceChildren();
      if (!mine.length && !edit) return;
      add(box, h('b', {}, 'Attachments: '), mine.length ? null : h('span', { class: 'muted' }, 'none '));
      for (const f of mine) add(box, h('span', { class: 'chip' }, h('a', { href: `/api/audits/${id}/files/${f.id}` }, f.name), h('span', { class: 'muted' }, ` ${Math.max(1, Math.round(f.size / 1024))} KB`),
        edit ? h('button', { type: 'button', class: 'btn sm', title: 'Remove', onclick: async () => { try { await call('DELETE', `/api/audits/${id}/files/${f.id}`); files.splice(files.indexOf(f), 1); draw(); } catch (x) { err.textContent = x.message; } } }, '✕') : null));
      if (edit) {
        const up = async (f, name) => {
          if (!f) return; err.textContent = '';
          if (f.size > 20 * 1024 * 1024) { err.textContent = 'Max 20 MB.'; return; }
          try {
            const r = await fetch(`/api/audits/${id}/files?key=${encodeURIComponent(key)}&name=${encodeURIComponent(name)}`, { method: 'POST', headers: { 'X-Requested-With': 'mac' }, body: f });
            const j = await r.json(); if (!r.ok) throw new Error(j.error || 'Upload failed');
            files.push({ id: j.id, key, name, size: f.size }); draw();
          } catch (x) { err.textContent = x.message; }
        };
        const inp = h('input', { type: 'file', accept: '.pdf,.png,.jpg,.jpeg,.gif,.webp,.doc,.docx,.xls,.xlsx,.csv,.txt', onchange: () => up(inp.files[0], inp.files[0]?.name) });
        // field mode: the phone's camera (iOS Safari and Android: capture = the back camera); the photo gets a dated name
        // with the extension of its picture type (the server accepts PNG / JPG / GIF / WEBP pictures, as for "Add file")
        const cam = field ? h('input', { type: 'file', accept: 'image/*', capture: 'environment', onchange: () => {
          const f = cam.files[0]; if (!f) return; const ext = PHOTO_EXT[f.type] || (f.name.match(/\.(jpe?g|png|gif|webp)$/i) || [])[1];
          if (!ext) { err.textContent = 'This picture type cannot be attached. Use a JPG or PNG photo.'; return; }
          up(f, `Photo ${new Date().toISOString().slice(0, 19).replace('T', ' ').replace(/:/g, '-')}.${ext.toLowerCase()}`);
        } }) : null;
        box.append(cam ? h('label', { class: 'btn sm cambtn' }, 'Take photo', cam) : '', h('label', { class: 'btn sm' }, '+ Add file', inp), err);
      }
    };
    draw(); return box;
  }
  function answerForm(l, v, hint, done) {
    const d = !v.a && v.auto ? v.auto : null; // Audit Assistant draft: prefilled, the assigned person checks and submits
    let cur = v.a || d?.a || ''; const err = h('div', { class: 'err small' });
    const cond = h('textarea', { placeholder: 'Condition (required): what must happen, by when' }); cond.value = v.cond || '';
    const ev = h('textarea', { class: 'short', placeholder: 'Evidence seen (SOP / record numbers, what was observed)' }); ev.value = v.ev || d?.ev || '';
    const note = h('textarea', { class: 'short', placeholder: 'Observation' }); note.value = v.note || d?.note || '';
    const rb = riskBlock(v, { id, key: l.key, noAi: field, form: () => ({ a: cur, note: note.value, ev: ev.value, cond: cond.value }) });
    const notmet = h('div', {}, rb.el);
    const condL = h('label', { class: 'f' }, h('span', {}, 'Condition', h('span', { class: 'req', 'aria-hidden': 'true' }, ' *')), cond);
    const show = () => { condL.style.display = cur === 'Conditionally compliant' ? '' : 'none'; notmet.style.display = NOT_MET.has(cur) ? '' : 'none'; btns.forEach((b, i) => { b.classList.toggle('on', FLOW_ANSWERS.set[i] === cur); b.setAttribute('aria-pressed', String(FLOW_ANSWERS.set[i] === cur)); }); };
    const btns = FLOW_ANSWERS.set.map((x) => h('button', { type: 'button', class: STATUS_CLS(x), title: x, onclick: () => { cur = x; show(); err.textContent = ''; } }, SHORT[x]));
    const submit = h('button', { class: 'btn pri', onclick: async () => {
      err.textContent = '';
      if (!cur) { err.textContent = 'Choose a status.'; return; }
      if (cur === 'Conditionally compliant' && !cond.value.trim()) { err.textContent = 'Write the condition.'; cond.focus(); return; }
      submit.disabled = true;
      try {
        const r = await call('POST', `/api/audits/${id}/line`, { key: l.key, action: 'answer', a: cur, cond: cond.value, ev: ev.value, note: note.value, risks: NOT_MET.has(cur) ? rb.get() : [], ...(NOT_MET.has(cur) && rb.job() ? { sug: rb.job() } : {}) });
        answers[l.key] = r.v; done(); counts();
      } catch (x) { err.textContent = x.message; submit.disabled = false; }
    } }, stateOf(v) === 'answered' ? 'Update answer' : 'Submit answer');
    // owner 9 Dec (slide 5): the compliance choice sits just above the submit part; the risk table follows a not-met choice
    const sopBox = h('div');
    const sopBtn = ME.sop && !field && l.kind === 'point' && ME.role !== 'qa' && ME.role !== 'lead' ? h('button', { class: 'btn sm aibtn', type: 'button', onclick: async () => {
      if (note.value.trim().length < 20) { sopBox.replaceChildren(h('div', { class: 'notice small', role: 'status' }, 'Write the observation first (at least one sentence), then pull the SOPs.')); note.focus(); return; }
      sopBtn.disabled = true; sopBtn.setAttribute('aria-busy', 'true'); sopBox.replaceChildren(sopLoading());
      try {
        let r = await call('POST', `/api/audits/${id}/sop`, { key: l.key, observation: note.value });
        while (r.status === 'running') { const job = r.job; await new Promise((ok) => setTimeout(ok, 3000)); r = await call('GET', '/api/sop/' + job); if (r.status === 'running') r.job = job; }
        sopBox.replaceChildren(sopResult(r, (x) => { cur = x; show(); btns[FLOW_ANSWERS.set.indexOf(x)]?.focus(); }));
      } catch (x) { sopBox.replaceChildren(h('p', { class: 'err small', role: 'alert' }, x.message)); }
      sopBtn.disabled = false; sopBtn.removeAttribute('aria-busy');
    } }, 'Pull corresponding SOPs') : null;
    const f = h('div', { class: 'aform' }, d ? autoNote(d, true) : null, h('label', { class: 'f' }, 'Evidence seen', ev), h('label', { class: 'f' }, 'Observation', note),
      sopBtn ? h('div', { class: 'row' }, sopBtn) : null, sopBox, fileList(l.key, true),
      h('div', { class: 'formlbl', id: 'cl-' + l.key.replace(/\W/g, '') }, 'Compliance', h('span', { class: 'req', 'aria-hidden': 'true' }, ' *')), h('div', { class: 'ans st5', role: 'group', 'aria-labelledby': 'cl-' + l.key.replace(/\W/g, '') }, btns), condL, notmet,
      h('div', { class: 'row submitrow' }, submit, err));
    show(); return f;
  }
  // verifier / re-verifier (slide 7): accept or reject the point AND each risk row, with comments. A rejected row needs a
  // comment and means the point is rejected (sent back to the auditor). Same rules on the server (cleanRiskDecisions).
  function signForm(l, v, act, label, done) {
    const comment = h('input', { type: 'text', class: 'note', placeholder: 'Comment (optional when you accept, required when you reject)' });
    const err = h('span', { class: 'err small' });
    const rows = (v.risks || []).map((r, i) => {
      const st = { ok: null }; const c = h('input', { type: 'text', class: 'note', placeholder: 'Comment (required if rejected)' });
      const bA = h('button', { type: 'button', class: 'Yes', onclick: () => { st.ok = true; paint(); } }, 'Accept');
      const bR = h('button', { type: 'button', class: 'No', onclick: () => { st.ok = false; paint(); } }, 'Reject');
      const paint = () => { bA.classList.toggle('on', st.ok === true); bR.classList.toggle('on', st.ok === false); };
      return { st, c, tr: h('tr', {}, h('td', { 'data-label': 'Potential risk' }, `R${i + 1} `, r.risk), h('td', { 'data-label': 'Criticality' }, critBadge(r.level)), h('td', { 'data-label': 'Your decision' }, h('div', { class: 'ans' }, bA, bR), c)) };
    });
    const go = async (action, extra) => {
      err.textContent = '';
      const rd = rows.map((x) => ({ ok: x.st.ok, c: x.c.value }));
      if (rd.some((d) => d.ok == null)) { err.textContent = 'Accept or reject each risk row first.'; return; }
      try { const r = await call('POST', `/api/audits/${id}/line`, { key: l.key, action, ...extra, ...(rows.length ? { rd } : {}) }); answers[l.key] = r.v; done(); counts(); } catch (x) { err.textContent = x.message; }
    };
    const reject = h('button', { class: 'btn sm danger', onclick: () => { if (!comment.value.trim()) { err.textContent = 'Write why it is rejected.'; comment.focus(); return; } go('return', { reason: comment.value }); } }, 'Reject (send back)');
    return h('div', { class: 'sform' }, h('div', { class: 'small' }, h('b', {}, `Your step (${label}): accept or reject this point`)),
      rows.length ? h('div', { class: 'tbl' }, h('table', { class: 'risktbl stack' }, h('tr', { class: 'hd' }, ['Potential risk', 'Criticality', 'Your decision'].map((x) => h('th', {}, x))), rows.map((x) => x.tr))) : null,
      h('div', { class: 'row' }, comment, h('button', { class: 'btn sm pri', onclick: () => go(act, { comment: comment.value }) }, 'Accept'), reject, err));
  }
  return { flowBox, ctx, allLines };
}

export async function viewFlowAudit(a) {
  const id = a.id; const cfg = a.config; const answers = a.answers; let flow = a.flow; const mode = modeOf(cfg);
  const T = { people: a.people || [], departments: a.departments || [], sites: a.sites || [] }; // sent with the audit (no Team access needed)
  const people = T.people; const pname = Object.fromEntries(people.map((p) => [p.id, p.name]));
  // only audit team members are picked (ACL test 9 Dec); people already in a slot stay listed so saving keeps them
  const inSlot = new Set([...Object.values(flow.areas || {}).flatMap((e) => [e.answerer, e.verifier, e.reverifier]), ...Object.values(flow.lines || {}).map((e) => e.answerer)]);
  const doers = people.filter((p) => p.role === 'member' || inSlot.has(p.id));
  // gap warning (lead 10 Dec): only people holding the verify right count (the server sends codes to whoever assigns)
  const VER = a.people_off ? null : new Set(people.filter((p) => (p.codes || []).includes('audit.audit.verify')).map((p) => p.id));
  const full = ME.role === 'qa' || ME.role === 'approver'; // exports, print, closing, Audit Assistant: HoD + final approver
  const open = () => a.status === 'open'; // withdrawn = like closed (lead 10 Dec)
  // a member gets ONLY his own points from the server (own_keys, ACL 9 Dec): the page, the filters and the counts use just those
  const own = a.member_view ? new Set(a.own_keys || []) : null;
  const lines = auditLines(DATA, cfg).filter((l) => !own || own.has(l.key)); const LINE = new Map(lines.map((l) => [l.key, l]));
  const ui = { q: '', filter: qa() || own ? 'all' : 'mine', open: new Set() };
  const focus = sessionStorage.getItem('mac_focus'); if (focus) { sessionStorage.removeItem('mac_focus'); ui.q = focus.toLowerCase(); ui.filter = 'all'; } // "Open this point" from a report
  const stat = h('div', { class: 'stat' }); const msg = h('span', { class: 'small muted' });
  // steps bar (UI revamp 13 Dec): where this audit is, from what this person's page knows
  const stepHold = h('div');
  const stepAt = () => { const s = lineStats(lines, answers); const f = flowStats(lines, answers); return auditStep({ status: a.status, planned: a.planned, total: s.total, answered: s.done, verified: f.verified + f.reverified, reverified: f.reverified }); };
  const kit = lineKit(a, { flow: () => flow, changed: () => counts() }); const { flowBox, ctx } = kit;
  const mineNow = (l) => { const c = ctx(l); const st = stateOf(c.v); return ((st === '' || st === 'returned') && !flowCan('answer', c)) || (st === 'answered' && !flowCan('verify', c)) || (st === 'verified' && !flowCan('reverify', c)); };
  function counts() {
    const s = lineStats(lines, answers); const f = flowStats(lines, answers); const my = lines.filter(mineNow).length;
    stat.replaceChildren(h('div', { class: 'statchips' }, h('span', { class: 'pill pill-brand' }, `${s.done} of ${s.total} answered`), pill(`Compliant ${s.yes}`, 'ok'), pill(`Partially ${s.partial}`, 'warn'),
      pill(`Conditionally ${s.cond}`, 'warn'), pill(`Not compliant ${s.no}`, 'bad'), pill(`N/A ${s.na}`, 'muted')),
      h('div', { class: 'statchips', style: 'margin-top:6px' }, pill(`To verify ${f.answered}`, 'info'), pill(`to re-verify ${f.verified}`, 'info'), pill(`re-verified ${f.reverified}`, 'ok'),
        f.returned ? pill(`sent back ${f.returned}`, 'bad') : null, h('span', { class: 'pill pill-brand mywork' }, `your work: ${my}`)));
    for (const [el, keys, bar] of areaCounters) { el.textContent = areaText(keys); if (bar) bar.firstChild.style.width = (keys.length ? Math.round(100 * keys.filter((k) => answers[k]?.a).length / keys.length) : 0) + '%'; }
    stepHold.replaceChildren(stepper(stepAt(), !open()));
  }
  const want = (key) => {
    const l = LINE.get(key); const v = answers[key]; const st = stateOf(v);
    switch (ui.filter) {
      case 'mine': return mineNow(l);
      case 'open': return st === '';
      case 'answered': return st === 'answered';
      case 'verified': return st === 'verified';
      case 'returned': return st === 'returned';
      case 'done': return st === 'reverified';
      case 'notmet': return NOT_MET.has(v?.a);
      case 'unassigned': return !assigneeOf(flow, l).answerer;
      default: return true;
    }
  };

  // cards (same bodies as the one-person audit; the answer part is the flow box)
  function itemCard(it) {
    const keys = it.u.filter((u) => u[3]).map((u) => it.id + '#' + u[0]);
    if (it.bg || !keys.some(want)) return null;
    const c = h('div', { class: 'card' }, ...cardHead(it).filter(Boolean)); let pos = 0;
    for (const [n, s, e, duty] of it.u) {
      const lead = it.text.slice(pos, s).trim(); pos = e;
      const txt = [lead ? lead + ' ' : '', paint(it.text, s, e, [edLayer(it)])];
      if (duty) { const u = h('div', { class: 'unit' }, h('div', { class: 'ut' }, txt)); const l = LINE.get(it.id + '#' + n); if (l) u.append(flowBox(l)); c.append(u); }
      else c.append(h('div', { class: 'unit bgu' }, h('div', { class: 'infolbl' }, 'information'), txt));
    }
    const tail = it.text.slice(pos).trim(); if (tail) c.append(h('div', { class: 'unit bgu' }, tail));
    return add(c, renderTables(it), alsoLine(it), edLegend(it), askAbout({ item: it }, cfg.markets));
  }
  const pointCard = (p) => (want('P:' + p.id) ? add(h('div', { class: 'card point' }), pointBody(p), flowBox(LINE.get('P:' + p.id), p.grade_hint), askAbout({ point: p }, cfg.markets)) : null);
  const otherCard = (o) => (want(otherKey(o)) ? add(h('div', { class: 'card other' }), otherBody(o), flowBox(LINE.get(otherKey(o))), askAbout(otherSrc(o), cfg.markets)) : null);
  const companyCard = (ci) => (want('C:' + ci.cid) ? add(h('div', { class: 'card company' }), h('div', { class: 'chead' }, h('span', { class: 'badge co' }, 'Company item'), ci.ref ? h('span', { class: 'ref' }, ci.ref) : null),
    ci.title ? h('div', { class: 'ctitle' }, ci.title) : null, h('div', { class: 'text' }, ci.text), flowBox(LINE.get('C:' + ci.cid))) : null);

  const groups = mode === 'points' ? byArea([...selectPoints(DATA, cfg).map((p) => ({ area: p.area, p })), ...selectOthers(DATA, cfg).map((o) => ({ area: o.area, o, it: BYID.get(o.item) }))])
    : byArea(selectItems(DATA.items, cfg).filter((it) => !it.bg).map((it) => ({ area: it.area, it })));
  const body = h('div'); let areaCounters = [];
  const areaText = (keys) => { const d = keys.filter((k) => answers[k]?.a).length, rv = keys.filter((k) => stateOf(answers[k]) === 'reverified').length, my = keys.filter((k) => mineNow(LINE.get(k))).length;
    return `${d}/${keys.length} answered · ${rv} re-verified${my ? ` · your work ${my}` : ''}`; };
  function drawBody() {
    body.replaceChildren(); areaCounters = [];
    for (const [area, xs] of groups) {
      const comp = cfg.company_items.filter((c) => c.area === area && (!ui.q || (c.text + c.title + c.ref).toLowerCase().includes(ui.q)));
      const vis = xs.filter((x) => (x.p ? pointMatches(x.p, ui.q) : matches(x.it, ui.q)));
      const keys = [...comp.map((c) => 'C:' + c.cid), ...vis.flatMap((x) => (x.p ? ['P:' + x.p.id] : x.o ? [otherKey(x.o)] : x.it.u.filter((u) => u[3]).map((u) => x.it.id + '#' + u[0])))].filter((k) => LINE.has(k));
      if (!keys.length) continue;
      const shown = keys.filter(want).length; if (!shown && ui.filter !== 'all') continue;
      const asg = flow.areas?.[area] || {};
      const cnt = h('span', {}, areaText(keys)); const bar = h('span', { class: 'minibar', 'aria-hidden': 'true' }, h('i', { style: 'width:0' })); areaCounters.push([cnt, keys, bar]);
      bar.firstChild.style.width = Math.round(100 * keys.filter((k) => answers[k]?.a).length / keys.length) + '%';
      const det = h('details', { class: 'area', open: ui.open.has(area) || (!!ui.q && vis.length < 150) });
      const inner = h('div', { class: 'areabody' });
      det.append(h('summary', {}, h('span', {}, AREA_NAMES[area] || area, h('span', { class: 'small muted', style: 'font-weight:400' }, asg.dept || asg.answerer ? '  ' + [asg.dept, pname[asg.answerer]].filter(Boolean).join(' – ') : '  not assigned')), h('span', { class: 'c' }, bar, cnt)), inner);
      const fill = () => { inner.replaceChildren(); resetLic(); const ov = vis.filter((x) => x.o).map((x) => otherCard(x.o)).filter(Boolean);
        add(inner, comp.map(companyCard), vis.filter((x) => !x.o).map((x) => (x.p ? pointCard(x.p) : itemCard(x.it))), ov.length ? [otherHeader(), ov] : null);
        if (!inner.childNodes.length) inner.append(h('p', { class: 'small muted' }, 'Nothing here for this filter.')); };
      det.addEventListener('toggle', () => { if (det.open) { ui.open.add(area); fill(); } else ui.open.delete(area); });
      if (det.open) fill();
      body.append(det);
    }
    if (!body.childNodes.length) body.append(h('p', { class: 'muted pad' }, ui.filter === 'mine' ? own ? 'Nothing waiting for you in this audit. Choose "All my points" to see your points.' : 'Nothing waiting for you in this audit. Choose "All points" to see everything.' : 'Nothing for this filter.'));
  }

  // assign panel (only the lead auditor of this audit, owner 13 Dec): per area the auditor, verifier, re-verifier and their departments
  // owner 9 Dec: the lead auditor sees the audit's points (text only, no answers) and can give a single point to another person
  function pointAssign() {
    const box = h('details', { class: 'panel' }, h('summary', {}, h('b', {}, 'Assign single points (optional)')),
      h('p', { class: 'small muted' }, 'A point follows its area\'s auditor unless you give it to someone else here.'));
    for (const ar of [...groups.keys()]) {
      const ls = lines.filter((l) => l.area === ar); if (!ls.length) continue;
      const det = h('details', { class: 'area' }, h('summary', {}, h('span', {}, AREA_NAMES[ar] || ar), h('span', { class: 'c' }, String(ls.length))));
      const body = h('div', { class: 'areabody' }); det.append(body); let done = false;
      det.addEventListener('toggle', () => { if (!det.open || done) return; done = true;
        for (const l of ls) { const asg = assigneeOf(flow, l);
          const s = h('select', { class: 'small', onchange: async () => {
            const lines2 = { ...(flow.lines || {}) }; if (s.value) lines2[l.key] = { ...(lines2[l.key] || {}), answerer: s.value }; else delete lines2[l.key];
            if (!(await gapOk(assignGaps({ ...flow, lines: lines2 }, lines, answers, VER)))) { s.value = flow.lines?.[l.key]?.answerer || ''; return; }
            try { const r = await call('POST', `/api/audits/${id}/assign`, { areas: flow.areas, lines: lines2 }); flow = r.flow; showGaps(r.gaps); } catch (x) { tell(x.message); s.value = flow.lines?.[l.key]?.answerer || ''; }
          } }, personOpts(doers.filter((p) => p.id !== asg.verifier && p.id !== asg.reverifier), flow.lines?.[l.key]?.answerer, 'area default'));
          body.append(h('div', { class: 'li' }, h('div', { class: 'small', style: 'flex:1' }, lineTitle(l)), s)); } });
      box.append(det);
    }
    return box;
  }
  // saving an assignment that leaves points nobody can verify / re-verify: confirm with the list (the server writes a trail entry)
  async function gapOk(g) {
    if (!g.length) return true;
    return askConfirm('With this assignment some points cannot be finished:\n\n' + g.map((x) => `- ${AREA_NAMES[x.area] || x.area}: ${gapText(x)}`).join('\n')
      + '\n\nSave anyway? (This is written to the audit trail.)', { title: 'Some points cannot be finished', ok: 'Save anyway' });
  }
  function assignPanel() {
    const areas = [...groups.keys()].filter((ar) => lines.some((l) => l.area === ar));
    const sel = {}; const err = h('div', { class: 'err small' });
    const deptSel = (v) => h('select', {}, h('option', { value: '' }, '—'), [...new Set([...T.departments, ...(v ? [v] : [])])].map((d) => h('option', { value: d, selected: d === v }, d)));
    // picking a person fills an empty department with the person's own department
    const pick = (v, dsel) => { const s = h('select', { onchange: () => { const p = doers.find((x) => x.id === s.value); if (p?.dept && !dsel.value && T.departments.includes(p.dept)) dsel.value = p.dept; } }, personOpts(doers, v)); return s; };
    // UI revamp (13 Dec): sticky header; per area "Copy this row to all areas" (front end only: fills the other rows, Save sends them as always)
    const tbody = h('tbody');
    const tb = h('table', { class: 'asg stack' }, h('thead', {}, h('tr', {}, ['Area', '# of check points', 'Auditor', 'Auditor dept', 'Verifier', 'Verifier dept', 'Re-verifier', 'Re-verifier dept'].map((x) => h('th', { scope: 'col' }, x)))), tbody);
    const KEYS = ['answerer', 'dept', 'verifier', 'vdept', 'reverifier', 'rdept'];
    const copyAll = (from) => {
      for (const ar of areas) if (ar !== from) for (const k of KEYS) { const v = sel[from][k].value; if ([...sel[ar][k].options].some((o) => o.value === v)) sel[ar][k].value = v; }
      recheck(); err.replaceChildren(h('span', { class: 'small muted' }, `Copied the row of ${AREA_NAMES[from] || from} to all areas. Press "Save assignments" to keep it.`));
    };
    const warn = {}; // red line under an area that cannot be verified / re-verified (same rule code as the server: assignGaps)
    const draft = () => ({ ...flow, areas: Object.fromEntries(Object.entries(sel).map(([ar, s]) => [ar, Object.fromEntries(Object.entries(s).map(([k, x]) => [k, ['answerer', 'verifier', 'reverifier'].includes(k) ? (x.value || null) : x.value]))])) });
    const recheck = () => { const g = new Map(assignGaps(draft(), lines, answers, VER).map((x) => [x.area, x]));
      for (const ar of areas) { const x = g.get(ar); warn[ar].hidden = !x; warn[ar].firstChild.textContent = x ? gapText(x) : ''; }
      qualNote(qw, Object.values(sel).flatMap((x) => [x.answerer.value, x.verifier.value, x.reverifier.value])); return [...g.values()]; };
    const qw = h('div', { class: 'qualwarn', role: 'status' }); // D60: people picked who are not qualified as auditors (a warning, not a block)
    for (const ar of areas) {
      const e = flow.areas?.[ar] || {}; const dept = deptSel(e.dept), vdept = deptSel(e.vdept), rdept = deptSel(e.rdept);
      sel[ar] = { dept, vdept, rdept, answerer: pick(e.answerer, dept), verifier: pick(e.verifier, vdept), reverifier: pick(e.reverifier, rdept) };
      for (const k of ['answerer', 'verifier', 'reverifier']) sel[ar][k].addEventListener('change', () => recheck());
      tbody.append(h('tr', {}, h('td', { class: 'arname' }, AREA_NAMES[ar] || ar, areas.length > 1 ? h('div', {}, h('button', { type: 'button', class: 'btn sm ghost copyall', title: 'Copy the auditor, verifier, re-verifier and departments of this area to every area', onclick: () => copyAll(ar) }, 'Copy this row to all areas')) : null),
        h('td', { class: 'num', 'data-label': '# of check points' }, lines.filter((l) => l.area === ar).length),
        KEYS.map((k, i) => h('td', { 'data-label': ['Auditor', 'Auditor dept', 'Verifier', 'Verifier dept', 'Re-verifier', 'Re-verifier dept'][i] }, sel[ar][k]))));
      warn[ar] = h('tr', { class: 'gapline', hidden: true }, h('td', { colspan: 8 }, '')); tbody.append(warn[ar]);
    }
    recheck();
    const save = h('button', { class: 'btn pri', onclick: async () => {
      err.textContent = '';
      const areasOut = Object.fromEntries(Object.entries(sel).map(([ar, s]) => [ar, Object.fromEntries(Object.entries(s).map(([k, x]) => [k, x.value]))]));
      if (!(await gapOk(recheck()))) return;
      try { const r = await call('POST', `/api/audits/${id}/assign`, { areas: areasOut, lines: flow.lines }); flow = r.flow; showGaps(r.gaps); err.replaceChildren(h('span', { class: 'saved' }, 'Saved ✓')); if (!a.lead_view && !a.hod_view) { counts(); drawBody(); } }
      catch (x) { err.textContent = x.message; }
    } }, 'Save assignments');
    return h('details', { class: 'panel', open: a.lead_view || !Object.keys(flow.areas || {}).length }, h('summary', {}, h('b', {}, 'Assign people and departments')),
      h('p', { class: 'small muted' }, 'Four-eyes rule: the auditor, the verifier and the re-verifier must be three different people. Leave Verifier / Re-verifier empty to let another person on the team of that area do it (its auditor, or the auditor of one of its points). ',
        T.departments.length ? '' : 'Add departments on the Team page.'),
      h('div', { class: 'asgwrap' }, tb), qw, h('div', { class: 'row', style: 'margin-top:12px' }, save, err));
  }

  // header: details (HoD can edit while open: lead auditor + site from lists); Audit Assistant, closing, re-open
  const editable = qa() && open();
  const fName = h('input', { type: 'text', value: a.name });
  const siteOpts = [...new Set([...(T.sites || []), ...(a.site ? [a.site] : [])])];
  const fSite = siteOpts.length ? siteSelect(siteOpts, a.site, '—') : h('input', { type: 'text', value: a.site || '', placeholder: 'Site / plant' });
  // owner 13 Dec: the lead of an audit is a lead auditor (Lead auditor right); an older audit led by someone else keeps the
  // name shown until the HoD picks a lead auditor
  const leads = people.filter((p) => (p.role === 'lead' && pickable(p, flow.lead)) || p.id === flow.lead);
  // owner 14 Dec 2026: the lead auditor is mandatory: the HoD changes him, never sets none; an older audit without one asks for one
  const fLead = h('select', { required: true, 'aria-describedby': 'alead-err' }, flow.lead ? null : h('option', { value: '', disabled: true, selected: true }, 'Lead auditor missing – choose one' + (a.auditor ? ` (was: ${a.auditor}, typed)` : '')),
    flow.lead && !leads.some((p) => p.id === flow.lead) ? h('option', { value: flow.lead, selected: true }, (flow.names?.[flow.lead] || a.auditor || 'Lead auditor') + ' (not in the list now: choose another)') : null,
    leads.map((p) => h('option', { value: p.id, selected: p.id === flow.lead }, p.name + (p.role === 'lead' ? '' : ' (not a lead auditor: choose one)'))));
  const leadErr = h('div', { class: 'err small', id: 'alead-err', role: 'alert' }, !flow.lead && editable ? 'Lead auditor missing – choose one.' : '');
  if (!flow.lead) fLead.setAttribute('aria-invalid', 'true');
  const fDate = h('input', { type: 'date', value: a.audit_date || '' });
  for (const f of [fName, fSite, fLead, fDate]) { f.disabled = !editable; f.addEventListener('change', async () => {
    if (!fLead.value) { msg.textContent = 'Not saved: Lead auditor missing – choose one first.'; fLead.focus(); return; }
    try { await call('PUT', '/api/audits/' + id, { name: fName.value, site: fSite.value, audit_date: fDate.value, lead: fLead.value }); msg.textContent = 'Saved ✓'; flow.lead = fLead.value; fLead.removeAttribute('aria-invalid'); leadErr.textContent = ''; } catch (x) { msg.textContent = 'Not saved: ' + x.message; }
  }); }
  const roleName = { qa: 'HoD', lead: 'Lead auditor', member: 'audit team', approver: 'final approver' }[ME.role] || ME.role;
  // UI revamp (13 Dec): the details as a grid with labels above the fields; the facts of the audit as one quiet line with badges
  for (const f of [fName, fSite, fLead, fDate]) f.style.width = '100%';
  const header = h('div', { class: 'panel' }, h('div', { class: 'fieldgrid' }, h('label', { class: 'f wide' }, 'Audit name', fName), h('label', { class: 'f' }, 'Site / plant', fSite), h('label', { class: 'f' }, h('span', {}, 'Lead auditor', req()), fLead, leadErr), h('label', { class: 'f' }, 'Date', fDate)),
    h('div', { class: 'metaline' }, open() ? (a.planned ? pill('NOT STARTED', 'warn') : pill('Started', 'info')) : pill('CLOSED (read-only)', 'muted'),
      mode === 'points' && isBeta() && !a.lead_view ? betaNote() : null,
      h('span', {}, 'Template: ', a.template_name, ' · ', mode === 'points' ? 'audit points · ' : 'regulation clauses · ', cfg.markets.map((m) => MARKETS[m].label).join(' · '),
        ' · ', cfg.plants.length ? cfg.plants.join(', ') : 'general GMP', ' · you: ', ME.name, ' (', roleName, ')'), msg));
  const gapHold = h('div'); const showGaps = (g) => gapHold.replaceChildren(gapBox(g) || ''); showGaps(a.gaps);
  header.append(gapHold);
  // Start (owner 13 Dec 2026): the lead auditor starts the audit once the team is assigned; the team sees it from then on
  function startPanel() {
    const err = h('span', { class: 'err small' });
    const go = h('button', { class: 'btn pri big', onclick: async () => {
      const none = lines.filter((l) => !assigneeOf(flow, l).answerer).length;
      const warn = [none ? `${none} point${none > 1 ? 's have' : ' has'} no auditor yet.` : '', ...assignGaps(flow, lines, answers, VER).map((x) => `${AREA_NAMES[x.area] || x.area}: ${gapText(x)}`)].filter(Boolean);
      if (!(await askConfirm((warn.length ? 'Please note:\n\n' + warn.join('\n') + '\n\n' : '') + 'Start the audit now? The audit team then sees their points. You can still change the assignment later.', { title: 'Start audit', ok: 'Start audit' }))) return;
      try { await call('POST', `/api/audits/${id}/start`, {}); location.reload(); } catch (x) { err.textContent = x.message; }
    } }, 'Start audit');
    return h('div', { class: 'panel startbox' }, h('h3', {}, 'Start the audit'),
      h('p', { class: 'small muted' }, 'When the team is assigned (above), press Start. Until then the audit team does not see this audit.'), h('div', { class: 'row' }, go, err));
  }
  // the lead auditor (owner 9 Dec, slide 4; 13 Dec: he also starts the audit): header + the assignment only, no point content
  if (a.lead_view) {
    add($app().replaceChildren() || $app(), backLink('#/', 'My audits'), pageHead('Internal audit – lead auditor', a.name), stepper(a.planned ? 2 : open() ? 4 : 7, !open()), header,
      h('p', { class: 'notice small' }, 'As lead auditor you assign the auditor, verifier and re-verifier (and their departments) for each area, you can give single points to another person, and you start the audit. Answers, evidence and files are not shown to this role.'),
      canAssign(ME, flow) && open() ? [assignPanel(), pointAssign(), a.planned ? startPanel() : null] : h('p', { class: 'small muted' }, open() ? 'You are not the lead auditor of this audit.' : 'This audit is closed.'));
    return;
  }
  // the HoD while the audit is open (owner 10 Dec; 13 Dec: he picks or changes the lead auditor, the lead assigns): header,
  // the team per area (read only) and progress per area only; no point list, answers, exports, print or trail (the server
  // sends none). The Audit Assistant stays (its own results).
  if (a.hod_view) {
    const P = a.progress || []; const sum = (k) => P.reduce((n, x) => n + x[k], 0);
    const teamOf = (ar) => { const e = flow.areas?.[ar] || {}; return [e.answerer, e.verifier, e.reverifier].map((x) => pname[x] || '–').join(' / '); };
    const prog = h('table', { class: 'asg' }, h('thead', {}, h('tr', {}, ['Area', 'Auditor / verifier / re-verifier', 'Points', 'Not answered', 'To verify', 'To re-verify', 'Sent back', 'Re-verified'].map((x) => h('th', { scope: 'col' }, x)))),
      h('tbody', {}, P.map((x) => h('tr', {}, h('td', { class: 'arname' }, AREA_NAMES[x.area] || x.area), h('td', { class: 'small' }, teamOf(x.area)), [x.total, x.open, x.answered, x.verified, x.returned, x.reverified].map((n) => h('td', { class: 'num' }, String(n))))),
        h('tr', { class: 'total' }, h('td', {}, h('b', {}, 'All areas')), h('td', {}), ['total', 'open', 'answered', 'verified', 'returned', 'reverified'].map((k) => h('td', { class: 'num' }, h('b', {}, String(sum(k))))))));
    const tot = sum('total');
    add($app().replaceChildren() || $app(), backLink('#/', 'Templates & audits'),
      pageHead('Internal audit', a.name,
        mode === 'points' ? h('a', { class: 'btn pri', href: '#/assistant/' + id }, 'Audit Assistant') : null,
        h('a', { class: 'btn', href: '#/closing/' + id }, 'Closing readiness')),
      stepper(auditStep({ status: a.status, planned: a.planned, total: tot, answered: tot - sum('open') - sum('returned'), verified: sum('verified') + sum('reverified'), reverified: sum('reverified') }), !open()),
      header,
      h('p', { class: 'notice small' }, a.planned
        ? 'Not started yet: the lead auditor assigns the team and presses Start. As HoD you pick or change the lead auditor (above).'
        : 'As HoD you pick or change the lead auditor (above) and follow the progress; the lead auditor assigns the team. The audit points, answers, evidence, files, trail and exports are shown after the audit is closed.'),
      h('div', { class: 'panel' }, h('h3', {}, 'Team and progress per area'), h('div', { class: 'asgwrap' }, prog)));
    return;
  }
  const closeBox = h('div');
  const reopenBtn = qa() && a.status === 'closed' ? h('button', { class: 'btn sm', onclick: () => {
    const why = h('input', { type: 'text', placeholder: 'Why is it re-opened? (required)', style: 'flex:1;min-width:240px' });
    const err = h('span', { class: 'err small' });
    closeBox.replaceChildren(h('div', { class: 'panel reasonbox' }, why, h('button', { class: 'btn sm pri', onclick: async () => {
      try { await call('POST', `/api/audits/${id}/reopen`, { reason: why.value }); location.reload(); } catch (x) { err.textContent = x.message; }
    } }, 'Re-open audit'), h('button', { class: 'btn sm', onclick: () => closeBox.replaceChildren() }, 'Cancel'), err));
    why.focus();
  } }, 'Re-open audit…') : null;
  const filt = h('select', { onchange: () => { ui.filter = filt.value; drawBody(); } },
    [...(own ? [['all', 'All my points'], ['mine', 'Waiting for me']] : [['mine', 'My work'], ['all', 'All points']]), ['open', 'Not answered'], ['answered', 'To verify'], ['verified', 'To re-verify'], ['returned', 'Rejected (sent back)'], ['done', 'Re-verified'], ['notmet', 'Not met (conditionally / partially / not)'], ...(own ? [] : [['unassigned', 'Not assigned']])]
      .map(([v, t]) => h('option', { value: v, selected: v === ui.filter }, t)));
  const search = h('input', { type: 'search', placeholder: 'Search…', value: focus || '', oninput: () => { ui.q = search.value.trim().toLowerCase(); drawBody(); } });
  counts(); drawBody();
  const closeLabel = canClose(ME) && open() ? 'Closing & approval' : open() ? 'Closing readiness' : 'Closing summary';
  add($app().replaceChildren() || $app(), backLink('#/', { qa: 'Templates & audits', approver: 'Audits to close', viewer: 'Closed audits' }[ME.role] || 'My work'),
    pageHead('Internal audit', a.name,
      full && mode === 'points' ? h('a', { class: 'btn ' + (canClose(ME) ? '' : 'pri'), href: '#/assistant/' + id }, 'Audit Assistant') : null,
      !full && mode === 'points' && myAuditorPoints(a) > 0 ? h('a', { class: 'btn', href: '#/assistant/' + id }, 'Audit Assistant (my points)') : null,
      full ? h('a', { class: 'btn ' + (canClose(ME) ? 'pri' : ''), href: '#/closing/' + id }, closeLabel) : null,
      h('a', { class: 'btn', href: '#/trail/' + id }, full ? 'Audit trail' : 'Trail of my points'),
      full ? moreMenu([h('a', { href: `/api/audits/${id}/export.xlsx` }, 'Export Excel'),
        h('a', { href: `/api/audits/${id}/export.pdf` }, 'Download PDF'), h('a', { href: '#/print/' + id }, 'Print')], 'Export') : null, reopenBtn),
    stepHold, closeBox, leftOutBox(id, a, a.left_out, () => location.reload()), header,
    canAssign(ME, flow) && open() ? assignPanel() : null,
    h('div', { class: 'sticky' }, stat, h('div', { class: 'row', style: 'margin-top:8px' }, h('label', { class: 'small row', style: 'gap:6px' }, 'Show: ', filt), search)),
    body);
}
const $app = () => document.getElementById('app');

// D62: "Leave out of reports" (a closed audit made only to test, e.g. while setting up): everyone who sees the audit sees
// the note; the HoD leaves it out (reason) or includes it again (reason). Both are kept in the audit trail.
function leftOutBox(id, a, lo, reload) {
  if (a.status !== 'closed') return null;
  const go = async (leave) => {
    const r = await askText(leave ? 'Why is this audit left out of the reports? (e.g. a test audit made while setting up). It stays as it is; Gap assessment and the schedule coverage skip it.'
      : 'Why is this audit included in the reports again?', '', { title: leave ? 'Leave out of reports' : 'Include in reports again', ok: leave ? 'Leave out' : 'Include again', required: true, input: { label: 'Reason' } });
    if (r == null) return;
    try { await call('POST', `/api/audits/${id}/leaveout`, { leave_out: leave, reason: r }); reload(); } catch (x) { tell(x.message); }
  };
  if (lo) return h('p', { class: 'notice small leftout' }, h('b', {}, 'Left out of reports: '), lo.reason, h('span', { class: 'muted' }, ` (${lo.by}, ${fmtDate(lo.at)})`),
    qa() ? [' ', h('button', { type: 'button', class: 'btn sm noprint', onclick: () => go(false) }, 'Include again')] : null);
  return qa() ? h('div', { class: 'row noprint leftout-act' }, h('button', { type: 'button', class: 'linkbtn small', onclick: () => go(true) }, 'Leave out of reports (with reason)…')) : null;
}

// ---------- audit trail page ----------
export async function viewTrail(id) {
  const [a, tr] = await Promise.all([call('GET', '/api/audits/' + id), call('GET', `/api/audits/${id}/trail`)]);
  const lines = a.flow ? new Map(auditLines(DATA, a.config).map((l) => [l.key, l])) : new Map();
  const lname = (k) => { const l = lines.get(k); if (!l) return k; return l.kind === 'point' ? l.point.question : l.kind === 'company' ? 'Company item: ' + (l.company.title || l.company.ref || l.text.slice(0, 60)) : `${l.item.ref} (${l.n})`; };
  const tb = h('table', {}, h('tr', {}, ['When', 'Who', 'Action', 'Line', 'From → to', 'Details'].map((x) => h('th', {}, x))),
    tr.map((t) => h('tr', {}, h('td', {}, fmtDate(t.at)), h('td', {}, t.user_name), h('td', {}, t.action), h('td', {}, t.line_key ? lname(t.line_key) : ''),
      h('td', {}, trailMove(t)), h('td', {}, trailDetail(t.detail)))));
  $app().replaceChildren(backLink('#/audit/' + id, 'Back to audit'), pageHead('Audit trail: ' + a.name, `${tr.length} entries. The trail is insert-only: entries are never changed or deleted.`), h('div', { class: 'panel rep tbl' }, tb));
}

// ---------- closing summary + final approval (owner 9 Dec 2026, slide 8) ----------
// Chart: how many points are Not / Conditionally / Partially / Compliant (and N/A, not answered) out of all points. Then
// every point that is not Compliant with its risk rows and the verifier / re-verifier decisions. HoD or the final approver
// approves (needs every point decided = re-verified) or rejects with a comment (the audit stays open).
const CHART = [['Not compliant', 'c-no'], ['Conditionally compliant', 'c-cond'], ['Partially compliant', 'c-part'], ['Compliant', 'c-yes'], ['N/A', 'c-na'], ['Not answered', 'c-open']];
export function chartBars(counts, total) {
  return h('div', { class: 'chart', role: 'img', 'aria-label': CHART.map(([k]) => `${k} ${counts[k] || 0}`).join(', ') + ` of ${total}` },
    CHART.map(([k, cls]) => { const n = counts[k] || 0; const pct = total ? Math.round(1000 * n / total) / 10 : 0;
      return h('div', { class: 'crow' }, h('span', { class: 'clbl' }, k), h('span', { class: 'ctrack' }, h('span', { class: 'cfill ' + cls, style: `width:${pct}%` })), h('span', { class: 'cval' }, `${n} of ${total} (${pct}%)`)); }));
}
// areas nobody can verify / re-verify with the current assignment (lead 9 Dec): server list [{area, verify, reverify}]
function gapBox(gaps) {
  if (!gaps?.length) return null;
  return h('div', { class: 'gapwarn' }, h('b', {}, 'Some points cannot be finished with the current assignment:'),
    gaps.map((x) => h('div', {}, (AREA_NAMES[x.area] || x.area) + ': ', gapText({ verify: { length: x.verify }, reverify: { length: x.reverify } }))));
}
const gapCounts = (g) => g.map((x) => ({ area: x.area, verify: x.verify.length, reverify: x.reverify.length }));
// 1.28.61 (tester 14 Dec): while a CAPA waits for QMS (sent, or filed and not accepted yet) the page checks QMS again by
// itself every 20 s and redraws only when something changed. One timer for the whole app: a new draw clears it; leaving the
// page (another address) or all CAPAs accepted stops it.
const CAPA_RECHECK_MS = 20_000;
let capaTimer = null, capaGen = 0; // capaGen: the newest draw; an older draw's check stops itself
const capaSig = (cs) => JSON.stringify((cs?.items || []).map((i) => [i.key, i.state, i.qms_number, i.qms_status]).concat([cs?.off || '']));
const capaPending = (cs) => !!cs && !cs.off && (cs.items || []).some((i) => i.state === 'waiting' || i.state === 'open');
// the one-line next step while sent CAPAs are in QMS (information only since the owner's rule change, 1.28.61)
function capaNext(cs) {
  const waiting = cs.items.filter((i) => i.state === 'waiting').length;
  return (waiting ? `QMS files ${waiting === 1 ? 'the sent CAPA' : `the ${waiting} sent CAPAs`} within about a minute. ` : '')
    + `Next, in QMS: the CAPA owner fills the plan and QA approves it (now ${cs.accepted} of ${cs.total} accepted). This status is for information; it does not hold the closure.`;
}
export async function viewClosing(id, keep = {}) {
  clearTimeout(capaTimer); capaTimer = null; const gen = ++capaGen;
  const [a, c] = await Promise.all([call('GET', '/api/audits/' + id), call('GET', `/api/audits/${id}/closing`)]);
  // owner 14 Dec 2026: the audit's CAPAs and their QMS status (not for the HoD while the audit is open)
  const cs = c.hod_view ? null : await call('GET', `/api/audits/${id}/capas`).catch(() => null);
  const sign = (b, w) => (b ? h('div', { class: 'small muted' }, `${w}: ${b.name}, ${fmtDate(b.at)}${b.c ? ' – ' + b.c : ''}`) : null);
  if (c.hod_view) { // HoD, audit open (owner 10 Dec): readiness only; the final approver closes; the results show after closing
    add($app().replaceChildren() || $app(), backLink('#/audit/' + id, 'Back to audit'),
      pageHead('Closing readiness: ' + a.name, null), stepper(auditStep({ status: a.status, planned: false, total: c.total, answered: 0, reverified: c.decided }), a.status !== 'open'), gapBox(c.gaps),
      h('p', { class: 'small' }, [siteLine(a.site), a.auditor && 'Lead auditor: ' + a.auditor, a.audit_date && 'Date: ' + a.audit_date, 'Status: ' + a.status].filter(Boolean).join(' · ')),
      h('div', { class: 'panel' }, h('h3', {}, 'Readiness'),
        h('p', { class: 'small ' + (c.ready ? 'ok' : 'muted') }, c.ready ? 'Every point is decided (re-verified). The final approver can approve and close the audit.' : `${c.total - c.decided} of ${c.total} points are not decided yet (not re-verified). The final approver can close the audit when every point is decided.`),
        c.approver === false ? h('p', { class: 'err' }, 'No final approver: ask your Medhanta administrator to give someone the right "Final approver" (audit.audit.close).') : null,
        h('p', { class: 'small muted' }, 'The closing summary (result chart and the points not compliant) is shown to the HoD after the audit is closed.')));
    return;
  }
  const items = c.not_met.map((x) => h('div', { class: 'card point' }, h('div', { class: 'chead' }, h('span', { class: 'sbadge s-' + STATUS_CLS(x.a) }, x.a), h('span', { class: 'badge' }, AREA_NAMES[x.area] || x.area),
    h('span', { class: 'badge stb' }, STATES[x.state])),
    h('div', { class: 'ctitle' }, x.title),
    h('div', { class: 'small muted' }, [`Auditor: ${x.auditor || '–'}${x.auditor_dept ? ' (' + x.auditor_dept + ')' : ''}`, x.verifier && `Verifier: ${x.verifier}${x.verifier_dept ? ' (' + x.verifier_dept + ')' : ''}`,
      x.reverifier && `Re-verifier: ${x.reverifier}${x.reverifier_dept ? ' (' + x.reverifier_dept + ')' : ''}`].filter(Boolean).join(' · ')),
    x.cond ? h('div', { class: 'small' }, h('b', {}, 'Condition: '), x.cond) : null, x.note ? h('div', { class: 'small' }, h('b', {}, 'Observation: '), x.note) : null,
    x.ev ? h('div', { class: 'small' }, h('b', {}, 'Evidence seen: '), x.ev) : null,
    riskView({ risks: x.risks }, [['Verifier', x.ver?.rd], ['Re-verifier', x.rev?.rd]]) || h('div', { class: 'small muted' }, 'No risk rows.'),
    sign(x.ver, 'Verifier'), sign(x.rev, 'Re-verifier')));
  const err = h('span', { class: 'err small' }); const comment = h('input', { type: 'text', class: 'note', placeholder: 'Comment (optional to approve, required to reject)', style: 'width:100%' });
  if (keep.comment) comment.value = keep.comment;
  const act = async (decision) => { err.textContent = ''; try { await call('POST', `/api/audits/${id}/close`, { decision, comment: comment.value }); viewClosing(id); } catch (x) { err.textContent = x.message; } };
  const mayAct = canClose(ME) && a.status === 'open';
  // rule change by the owner (1.28.61): approve / reject once every CAPA is SENT to QMS (was: accepted in QMS)
  const capaOk = !!cs?.all_sent;
  const approve = mayAct ? h('div', { class: 'panel startbox' }, h('h3', {}, 'Final approval'),
    h('p', { class: 'small ' + (c.ready ? 'ok' : 'muted') }, c.ready ? 'Every point is decided (re-verified).' : `${c.total - c.decided} of ${c.total} points are not decided yet (not re-verified). Approval is possible when every point is decided.`),
    !cs ? h('p', { class: 'small err' }, 'The CAPA status could not be read: reload the page.')
      : !cs.total ? h('p', { class: 'small ok' }, 'No CAPAs: you can approve or reject directly.')
      : capaOk ? h('p', { class: 'small ok' }, cs.all_accepted ? `Every CAPA (${cs.total}) is accepted in QMS. You can approve or reject.`
        : `All ${cs.total} CAPAs are sent to QMS (${cs.accepted} of ${cs.total} accepted there so far). You can approve or reject.`) : null,
    h('label', { class: 'f' }, 'Comment', comment),
    h('div', { class: 'row', style: 'margin-top:10px' }, h('button', { class: 'btn pri', disabled: !c.ready || !capaOk, onclick: () => act('approve') }, 'Approve and close'),
      h('button', { class: 'btn danger', disabled: !capaOk, onclick: () => act('reject') }, 'Reject'), err),
    // 1.28.61: why the buttons are disabled, right under them: the next step and the count
    cs && cs.total && !capaOk ? h('p', { class: 'small capa-why' }, `Send all CAPAs to QMS first (${cs.sent_count} of ${cs.total} sent): the button is in "CAPAs to QMS" above.`
      + (cs.off ? ' ' + cs.off : '')) : null) : null;
  add($app().replaceChildren() || $app(), FIELD ? backLink('#/', 'My work') : backLink('#/audit/' + id, 'Back to audit'), // field mode: back to the phone list
    pageHead('Closing summary: ' + a.name, null, FIELD ? null : h('button', { class: 'btn noprint', onclick: () => window.print() }, 'Print')),
    stepper(auditStep({ status: a.status, planned: false, total: c.total, answered: c.total - (c.counts['Not answered'] || 0), reverified: c.decided }), a.status !== 'open'),
    gapBox(c.gaps), leftOutBox(id, a, c.left_out, () => viewClosing(id)),
    h('p', { class: 'small' }, [siteLine(a.site), a.auditor && 'Lead auditor: ' + a.auditor, a.audit_date && 'Date: ' + a.audit_date, 'Status: ' + a.status].filter(Boolean).join(' · ')),
    h('div', { class: 'panel' }, h('h3', {}, `Result: ${c.total} points`), chartBars(c.counts, c.total), h('div', { class: 'small muted' }, `Decided (re-verified): ${c.decided} of ${c.total}`)),
    capaPanel(id, a, c, cs),
    approve,
    h('h2', {}, 'Points not compliant', h('span', { class: 'count', style: 'margin-left:8px' }, String(c.not_met.length))), c.not_met.length ? items : h('p', { class: 'small muted' }, 'Every answered point is Compliant or N/A.'));
  if (gen === capaGen && a.status === 'open' && capaPending(cs)) {
    const here = location.hash; const sig = capaSig(cs);
    const tick = async () => {
      capaTimer = null;
      if (gen !== capaGen || location.hash !== here) return; // drawn again, or left the page: stop
      if (document.hidden) { capaTimer = setTimeout(tick, CAPA_RECHECK_MS); return; }
      const n = await call('GET', `/api/audits/${id}/capas`).catch(() => null);
      if (gen !== capaGen || location.hash !== here) return; // drawn again, or left the page meanwhile
      if (n && capaSig(n) !== sig) return viewClosing(id, { comment: comment.value }); // redraw (keeps the typed comment)
      if (n) { const t = $app().querySelector('.capa-checked'); if (t) t.textContent = `QMS checked at ${new Date().toLocaleTimeString()}; checked again every 20 seconds.`; }
      capaTimer = setTimeout(tick, CAPA_RECHECK_MS);
    };
    capaTimer = setTimeout(tick, CAPA_RECHECK_MS);
  }
}

// ---------- CAPAs to QMS (owner 14 Dec 2026) ----------
// Every point not met (Not / Partially / Conditionally compliant) is one CAPA. The final approver sends them all to QMS with
// one button (only the ones not sent yet, or whose QMS CAPA was cancelled); QMS files each as a QMS CAPA and its QA approves
// the plan. The status is read from QMS each time the page opens (read only) and every 20 s while one waits (1.28.61).
// Rule change by the owner (1.28.61): the closure waits only until every CAPA is sent; the QMS status is information.
const CAPA_STATE = { unsent: ['Not sent', 'muted'], waiting: ['Sent: waiting for QMS to file it', 'info'], open: ['In QMS: waiting for QA approval', 'warn'],
  accepted: ['Accepted in QMS', 'ok'], cancelled: ['Cancelled in QMS: send again', 'bad'], unknown: ['QMS status not available', 'muted'] };
function capaPanel(id, a, c, cs) {
  if (!cs) return null;
  const head = h('h3', {}, 'CAPAs to QMS', h('span', { class: 'count', style: 'margin-left:8px' }, String(cs.total)));
  if (!cs.total) return h('div', { class: 'panel' }, head, h('p', { class: 'small muted' }, 'No CAPAs: every point is Compliant or N/A.'));
  const msg = h('span', { class: 'small' });
  const send = async (btn) => { btn.disabled = true; msg.textContent = 'Sending…';
    try { await call('POST', `/api/audits/${id}/capas`); viewClosing(id); }
    catch (x) { msg.replaceChildren(h('span', { class: 'err' }, x.message)); btn.disabled = false; } };
  const can = canClose(ME) && a.status === 'open';
  const btn = can ? h('button', { class: 'btn pri', disabled: !c.ready || !cs.sendable, onclick: (e) => send(e.currentTarget) }, 'Send all CAPAs to QMS') : null;
  const why = can && !c.ready ? 'The CAPAs go to QMS when every point is decided (re-verified).' : can && cs.off ? cs.off
    : can && cs.sendable ? `${cs.sendable} CAPA${cs.sendable === 1 ? '' : 's'} to send. QMS files each one as a QMS CAPA within about a minute; its QA then approves the plan. Once all are sent you can approve or reject the closure.`
    : cs.all_accepted ? (can ? 'Every CAPA is accepted in QMS.' : null) : capaPending(cs) ? capaNext(cs) : null;
  // stack: one card per CAPA on a phone (390 px: the table used to scroll sideways; field mode 16 Dec 2026)
  const t = h('table', { class: 'asg stack' }, h('tr', { class: 'hd' }, ['Point', 'Finding', 'Reference', 'QMS CAPA', 'Status'].map((x) => h('th', {}, x))));
  for (const i of cs.items) {
    const [lbl, tone] = CAPA_STATE[i.state] || [i.state, 'muted'];
    t.append(h('tr', {}, h('td', { 'data-label': 'Point' }, h('div', { class: 'small' }, i.title), h('div', { class: 'small muted' }, AREA_NAMES[i.area] || i.area)),
      h('td', { 'data-label': 'Finding' }, h('span', { class: 'sbadge s-' + STATUS_CLS(i.a) }, i.a), i.grade ? h('div', { class: 'small muted' }, 'Grade: ' + i.grade) : null),
      h('td', { 'data-label': 'Reference', class: 'small' }, i.ref || '–', i.sent_at ? h('div', { class: 'small muted' }, `${i.sent_by}, ${fmtDate(i.sent_at)}`) : null),
      h('td', { 'data-label': 'QMS CAPA' }, i.qms_number && i.qms_link ? h('a', { href: i.qms_link, target: '_blank', rel: 'noopener', title: 'Open ' + i.qms_number + ' in QMS (new tab)' }, i.qms_number, ' ↗') : i.qms_number || '–'),
      h('td', { 'data-label': 'Status' }, pill(lbl, tone), i.qms_status && i.state !== 'accepted' ? h('div', { class: 'small muted' }, i.qms_status) : null)));
  }
  return h('div', { class: 'panel' }, head, cs.off && !can ? h('p', { class: 'err small' }, cs.off) : null, h('div', { class: 'tbl' }, t),
    can ? h('div', { class: 'row', style: 'margin-top:10px' }, btn, h('button', { class: 'btn', onclick: () => viewClosing(id) }, 'Check QMS again'), msg) : null,
    why ? h('p', { class: 'small ' + (cs.off ? 'err' : capaPending(cs) ? 'capa-info' : 'muted') }, why) : null,
    capaPending(cs) && a.status === 'open' ? h('p', { class: 'small muted capa-checked' }, `QMS checked at ${new Date().toLocaleTimeString()}; checked again every 20 seconds.`) : null);
}

// ---------- team page (platform) ----------
// People, logins and rights are core's (Medhanta): the list is read live from identity (employee_v1 + the audit rights in
// permission_grant_v1) and shows each person's role. The HoD keeps the department list used in the assignment.
const CODE_LABEL = { 'audit.template.setup': 'HoD', 'audit.template.finalise': 'lead auditor', 'audit.audit.perform': 'auditor', 'audit.audit.verify': 'verifier / re-verifier', 'audit.audit.close': 'final approver', 'audit.view': 'viewer (closed audits)' };
export async function viewTeam() {
  const T = await team(); const isQa = qa(); const out = h('div');
  const pt = h('table', { class: 'asg' }, h('tr', {}, ['Name', isQa ? 'Login' : null, 'Role', 'Rights in Medhanta'].map((x) => x && h('th', {}, x))));
  for (const p of T.people) pt.append(h('tr', {}, h('td', {}, p.name), isQa ? h('td', {}, p.login) : null, h('td', {}, ROLES[p.role] || p.role || '—'),
    h('td', { class: 'small' }, (p.codes || []).map((c) => CODE_LABEL[c] || c).join(', '), p.role_note ? h('div', { class: 'err' }, p.role_note) : null)));
  add(out, h('div', { class: 'panel' }, h('h3', {}, 'People'), T.people_off ? h('p', { class: 'err' }, T.people_off) : null,
    T.people.length ? h('div', { class: 'tbl' }, pt) : h('p', { class: 'small muted' }, 'Nobody has a Medhanta CLEAR right yet.'),
    h('p', { class: 'small muted' }, 'People, logins and rights are managed in Medhanta. Ask your administrator to add someone or change a right. Site: ', (T.sites || []).join(', '))));
  if (isQa) {
    const dn = h('input', { type: 'text', placeholder: 'e.g. Production, QC, Warehouse' }); const msg = h('span', { class: 'small' });
    const go = async (m, name) => { try { await call(m, '/api/team/departments', { name }); viewTeam(); } catch (x) { msg.replaceChildren(h('span', { class: 'err' }, x.message)); } };
    out.append(h('div', { class: 'panel' }, h('h3', {}, 'Departments'), h('div', { class: 'chips' }, T.departments.map((d) => h('span', { class: 'chip' }, d, ' ',
      h('button', { class: 'btn sm', title: 'Remove', onclick: () => go('DELETE', d) }, '✕')))),
    h('div', { class: 'row', style: 'margin-top:8px' }, dn, h('button', { class: 'btn sm pri', onclick: () => { if (dn.value.trim()) go('POST', dn.value); } }, 'Add department'), msg)));
  } else if (T.departments.length) out.append(h('div', { class: 'panel' }, h('h3', {}, 'Departments'), h('p', { class: 'small' }, T.departments.join(', '))));
  $app().replaceChildren(pageHead('Team', 'HoD: makes checklist shells and picks their lead auditor. Lead auditor: sets the points, finalises (creates the audit), assigns people and departments and starts the audit (sees no point content). Audit team: answers, verifies and re-verifies what is assigned. Final approver: approves and closes audits.'), out);
}
