// Shared by the browser and the server: which items a template/audit shows. ONE rule, used everywhere.
export const MARKETS = {
  india: { label: 'India (Schedule M)', reg: 'Schedule M' },
  eu: { label: 'EU export (EU GMP)', reg: 'EU' },
  us: { label: 'US export (US FDA 21 CFR)', reg: 'US FDA' },
};
// Area names from sample/areas.md (owner-approved area list).
export const AREA_NAMES = {
  QS: 'Quality system', SUP: 'Suppliers and outsourced activities', DOC: 'Documentation and records',
  REL: 'Batch record review and release', CMP: 'Complaints, quality defects, recalls, returns',
  PER: 'Personnel', PREM: 'Premises', UTIL: 'Utilities', EQ: 'Equipment', WH: 'Warehouse',
  PROD: 'Production (non-sterile)', PACK: 'Packaging and labelling', STER: 'Production (sterile)',
  QC: 'QC laboratory', VAL: 'Qualification and validation', CSV: 'Computerised systems and data integrity',
};
export const AUDIENCE_LABELS = {
  manufacturer: 'Manufacturer', 'manufacturer-EU-export': 'Manufacturer exporting to the EU (QP, Site Master File)',
  'MA holder': 'Marketing authorisation holder', 'EU importer': 'EU importer', 'trial sponsor': 'Clinical trial sponsor',
};

// cfg: {markets[], plants[], audiences[], removed{id:reason}}; opts.keepRemoved: also return removed items.
// An item shows if: its regulator is in a chosen market, its plant types include "all" or ANY chosen plant type,
// and its audience is chosen. Background-only items (bg) are returned too; the page hides them unless asked.
export function selectItems(items, cfg, opts = {}) {
  const regs = new Set(cfg.markets.map((m) => MARKETS[m]?.reg).filter(Boolean));
  const plants = new Set(['all', ...(cfg.plants || [])]);
  const auds = new Set(cfg.audiences && cfg.audiences.length ? cfg.audiences : ['manufacturer']);
  const removed = cfg.removed || {};
  return items.filter((it) => regs.has(it.reg) && it.pt.some((p) => plants.has(p)) && auds.has(it.aud)
    && (opts.keepRemoved || !(it.id in removed)));
}

// ---------- audit lines (one model for every screen + the server) ----------
// A template/audit has mode "clauses" (each DUTY sentence of a clause = one line, Yes/No/N/A) or "points" (audit
// layer: each AUDIT POINT = one line, Compliant/Not compliant/N/A + observation + grade; its clauses are shown under it;
// plus "Other requirements (check the clause)": duty units no point covers, Yes/No/N/A like clause mode).
// Company items are lines in both modes (answer set of the mode).
// Keys: clause unit "<itemId>#<n>", point "P:<pointId>", other requirement "O:<itemId>#<n>", company "C:<cid>".
export const ANSWERS = {
  clauses: { set: ['Yes', 'No', 'N/A'], pos: 'Yes', neg: 'No', note: 'Note / evidence' },
  points: { set: ['Compliant', 'Not compliant', 'N/A'], pos: 'Compliant', neg: 'Not compliant', note: 'Observation' },
};
export const GRADES = ['critical', 'major', 'other'];
export const modeOf = (cfg) => (cfg.mode === 'points' ? 'points' : 'clauses');
// answer set of one line: points (and company items in points mode) = Compliant set; units, others = Yes set
export const answersFor = (kind, mode, flow) => (flow ? FLOW_ANSWERS : ANSWERS[kind === 'point' || (kind === 'company' && mode === 'points') ? 'points' : 'clauses']);
export const POS = new Set(['Yes', 'Compliant']), NEG = new Set(['No', 'Not compliant']);
export const PART = new Set(['Partially compliant', 'Conditionally compliant']);

// Scope (lead audit-admin-2c, 19 Nov): market = the regulator(s) of the entry's clause items (regs); plant types /
// audience = the entry's OWN plant_types / audience when present. Fallback when an entry has no plant_types: it shows
// if ANY of its clause items is selected. Same rule for points and other requirements.
function scopeFilter(data, cfg) {
  const regs = new Set(cfg.markets.map((m) => MARKETS[m]?.reg).filter(Boolean));
  const plants = new Set(['all', ...(cfg.plants || [])]);
  const auds = new Set(cfg.audiences && cfg.audiences.length ? cfg.audiences : ['manufacturer']);
  let live = null;
  return (e, itemIds) => {
    if (e.plant_types && e.plant_types.length) {
      const ea = e.audience ? [].concat(e.audience) : ['manufacturer'];
      return (e.regs || []).some((r) => regs.has(r)) && e.plant_types.some((x) => plants.has(x)) && ea.some((a) => auds.has(a));
    }
    live = live || new Set(selectItems(data.items, { ...cfg, removed: {} }).map((x) => x.id));
    return itemIds.some((id) => live.has(id));
  };
}
export function selectPoints(data, cfg, opts = {}) {
  if (!data.points) return [];
  const inScope = scopeFilter(data, cfg); const removed = cfg.removed || {};
  return data.points.filter((p) => (opts.keepRemoved || !(('P:' + p.id) in removed)) && inScope(p, p.clauses.map((c) => c.item)));
}
export const otherKey = (o) => `O:${o.item}#${o.unit}`;
export function selectOthers(data, cfg, opts = {}) {
  if (!data.other_requirements) return [];
  const inScope = scopeFilter(data, cfg); const removed = cfg.removed || {};
  return data.other_requirements.filter((o) => (opts.keepRemoved || !(otherKey(o) in removed)) && inScope(o, [o.item]));
}

export function auditLines(data, cfg) {
  const lines = []; const mode = modeOf(cfg);
  if (mode === 'points') {
    const byId = new Map(data.items.map((x) => [x.id, x]));
    for (const p of selectPoints(data, cfg)) lines.push({ key: 'P:' + p.id, kind: 'point', area: p.area, point: p });
    for (const o of selectOthers(data, cfg)) {
      const it = byId.get(o.item); const u = it.u.find((x) => x[0] === o.unit);
      lines.push({ key: otherKey(o), kind: 'other', area: o.area, other: o, item: it, n: o.unit, text: it.text.slice(u[1], u[2]) });
    }
  } else {
    for (const it of selectItems(data.items, cfg)) {
      if (it.bg) continue;
      for (const u of it.u) if (u[3] === 1) lines.push({ key: it.id + '#' + u[0], kind: 'unit', area: it.area, item: it, n: u[0], text: it.text.slice(u[1], u[2]) });
    }
  }
  for (const c of cfg.company_items || []) lines.push({ key: 'C:' + c.cid, kind: 'company', area: c.area, company: c, text: c.text });
  return lines;
}

// yes = Yes or Compliant, no = No or Not compliant (each line has one answer set)
// partial = Partially compliant, cond = Conditionally compliant (internal audit flow only); done = all answered lines
export function lineStats(lines, answers) {
  const s = { total: lines.length, yes: 0, no: 0, na: 0, partial: 0, cond: 0 };
  for (const l of lines) {
    const v = answers[l.key]?.a;
    if (POS.has(v)) s.yes++; else if (NEG.has(v)) s.no++; else if (v === 'N/A') s.na++;
    else if (v === 'Partially compliant') s.partial++; else if (v === 'Conditionally compliant') s.cond++;
  }
  s.done = s.yes + s.no + s.na + s.partial + s.cond;
  return s;
}

// ---------- internal audit flow (owner 29 Nov 2026) ----------
// An audit with a "flow" object (audits.flow) is an internal audit: QA assigns areas / lines to people; the assigned person
// answers; someone else verifies; a third person re-verifies; QA closes. Old audits (no flow) keep the old answer sets.
// Four-eyes rule (code): answerer != verifier != re-verifier (and re-verifier != answerer). Same rule in browser + server.
// Answer entry: {a, cond, ev, note, grade, risks, st, ans:{id,name,at}, ver:{id,name,at,c}, rev:{id,name,at,c}, back:{reason,step,id,name,at}}
export const FLOW_ANSWERS = { set: ['Compliant', 'Conditionally compliant', 'Partially compliant', 'Not compliant', 'N/A'], pos: 'Compliant', neg: 'Not compliant', note: 'Observation', flow: true };
export const NOT_MET = new Set(['Partially compliant', 'Conditionally compliant', 'Not compliant']);
export const STATES = { '': 'Not answered', answered: 'Answered – to verify', returned: 'Sent back to the auditor', verified: 'Verified – to re-verify', reverified: 'Re-verified' };
// Roles (owner 9 Dec 2026, slide 2; owner 13 Dec: the HoD only picks the lead auditor). 'qa' = HoD / senior management
// (existing QA users keep it): template shells, creates audits and picks (or changes) their lead auditor, re-opens audits.
// 'lead' = Lead auditor: assigns people + departments per area / point of HIS audits, starts them, and sees NO point
// content. 'member' = audit team member: auditor / verifier / re-verifier (per audit, by assignment).
// 'approver' = final approver (HoD designee): closing summary, approves / rejects the closure.
export const ROLES = { qa: 'HoD / senior management (template shells and their lead auditor, re-opens audits)', lead: 'Lead auditor (sets the points, finalises = creates the audit, assigns the team and starts it; sees no point content)',
  member: 'Audit team member (auditor, verifier, re-verifier)', approver: 'Final approver (approves and closes audits)',
  viewer: 'Viewer (closed audits: closing summary, report, exports; read only)' };
// Platform (round 1, 10 Dec 2026): rights come ONLY from core's permissions claim. Each role is a permission code (the
// audit team has two: auditor = perform, verifier / re-verifier = verify). One person = one role: when core grants
// codes of several roles, the first role in ROLE_ORDER wins (HoD, final approver, lead auditor, audit team).
// viewer (lead 10 Dec, release report 1.28.46): audit.view, read only, the CLOSED audits only; lowest in the order.
export const ROLE_CODES = { qa: ['audit.template.setup'], approver: ['audit.audit.close'], lead: ['audit.template.finalise'], member: ['audit.audit.perform', 'audit.audit.verify'], viewer: ['audit.view'] };
export const ROLE_ORDER = ['qa', 'approver', 'lead', 'member', 'viewer'];
export const roleOf = (codes) => ROLE_ORDER.find((r) => ROLE_CODES[r].some((c) => (codes || []).includes(c))) || null;
export const canSeeContent = (user) => user?.role !== 'lead';
// Pages per role (owner 9 Dec, live click-through): ONE rule for the menu, the browser router and the server.
// Audit pages (audit, trail, print, closing, Audit Assistant) are open to all roles; their content rules are on the server.
// templates = template list / builder (HoD: shell + create audits; lead: the templates handed to him, their points + finalise); item = a library clause page (goes with Definitions).
// soplib (owner 9 Dec): no page; the old SOP finder route and the SOP library API (HoD). Everyone who may answer a point has
// its "Pull corresponding SOPs" button (rule on the server: flowCan answer).
// schedule + quals (owner 27 Dec 2026, D58 / D60): the internal audit schedule and auditor qualification are seen by every
// role; only the HoD changes them (rule on the server).
export const ROLE_PAGES = {
  qa: ['home', 'templates', 'definitions', 'item', 'ask', 'fix', 'soplib', 'team', 'account', 'schedule', 'quals'],
  lead: ['home', 'templates', 'team', 'account', 'schedule', 'quals'],
  member: ['home', 'definitions', 'item', 'ask', 'fix', 'account', 'schedule', 'quals'],
  approver: ['home', 'definitions', 'item', 'ask', 'account', 'schedule', 'quals'],
  viewer: ['home', 'account', 'schedule', 'quals'],
  // only External / Vendor audit or Gap assessment rights (D59, D61): no internal audit page; their sections check
  // their own rights (src/external.js sectionRights)
  none: ['account'],
};
export const pagesOf = (user) => ROLE_PAGES[user?.role] || (user && user.role === null ? ROLE_PAGES.none : ROLE_PAGES.member);
export const canUse = (user, page) => pagesOf(user).includes(page);
// owner 13 Dec 2026: ONLY the lead auditor of the audit assigns its team and starts it (not the HoD, not another lead)
export const canAssign = (user, flow) => user?.role === 'lead' && !!flow && !!flow.lead && flow.lead === user.id;
// a new internal audit is "not started" (flow.planned) until its lead auditor presses Start; audits made before 13 Dec have
// no flag and count as started
export const isStarted = (flow) => !!flow && !flow.planned;
export const canClose = (user) => user?.role === 'approver'; // owner flow (lead 10 Dec): only the final approver approves and closes
// Verifier / re-verifier decision on each risk row of a line: [{ok: true|false, c: comment}] (one per risk, in order).
// A rejected row needs a comment; accepting the point needs every row accepted (a rejected row sends the point back).
export function cleanRiskDecisions(rd, n, accept) {
  if (!n) return [];
  if (!Array.isArray(rd) || rd.length !== n) throw new Error(`Accept or reject each risk row (${n}).`);
  const out = rd.map((d, i) => {
    if (!d || typeof d.ok !== 'boolean') throw new Error(`Risk row ${i + 1}: choose accept or reject.`);
    const c = rstr(d.c, 1000); if (!d.ok && !c) throw new Error(`Risk row ${i + 1}: write why it is rejected.`);
    return { ok: d.ok, ...(c ? { c } : {}) };
  });
  if (accept && out.some((d) => !d.ok)) throw new Error('A risk row is rejected: reject the point (send it back) instead.');
  return out;
}
export const rdText = (rd) => (rd || []).map((d, i) => `R${i + 1} ${d.ok ? 'accepted' : 'rejected'}${d.c ? ': ' + d.c : ''}`).join('; ');
export const isFlow = (a) => !!(a && a.flow);
export const stateOf = (v) => (v && v.st) || '';
// who is responsible for one line: the line's own assignment wins, else its area's
// The people on an AREA's team in this audit (lead 9 Dec): the area's auditor, verifier, re-verifier and the auditors of
// single points in that area. Only they may use an EMPTY verifier / re-verifier slot of that area (see flowCan).
const AREA_OF = new WeakMap();
export function areaTeam(flow, area, lines) {
  let m = AREA_OF.get(lines); if (!m) { m = new Map(lines.map((l) => [l.key, l.area])); AREA_OF.set(lines, m); }
  const ar = flow?.areas?.[area] || {};
  return [ar.answerer, ar.verifier, ar.reverifier, ...Object.entries(flow?.lines || {}).filter(([k]) => m.get(k) === area).map(([, e]) => e.answerer)].filter(Boolean);
}
// lines (all lines of the audit) is needed for the area team; without it nobody may use an empty slot (safe side)
export function assigneeOf(flow, line, lines) {
  const ar = flow?.areas?.[line.area] || {}; const ln = flow?.lines?.[line.key] || {};
  return { team: lines ? areaTeam(flow, line.area, lines) : [], dept: ln.dept || ar.dept || '', answerer: ln.answerer || ar.answerer || null, verifier: ar.verifier || null, reverifier: ar.reverifier || null, vdept: ar.vdept || '', rdept: ar.rdept || '' };
}
// Points that nobody can verify / re-verify with the current assignment (lead 9 Dec), by area. Same rules as flowCan: an
// empty slot is for the area team (areaTeam); the auditor never verifies; the re-verifier is neither auditor nor verifier.
// Uses who really answered / verified (stored answers) once that happened; re-verified points and points without an
// auditor yet are not flagged. Returns [{ area, verify: [keys], reverify: [keys] }] for the areas with a gap.
// verifiers (platform, lead 10 Dec): the ids of the people who hold the verify right (audit.audit.verify) now; only they
// count as someone who can verify / re-verify (an assigned verifier without it is a gap too). null = not known: no filter.
export function assignGaps(flow, lines, answers = {}, verifiers = null) {
  const out = new Map(); const can = (id) => !verifiers || verifiers.has(id);
  for (const l of lines) {
    const v = answers[l.key] || {}; const st = stateOf(v); if (st === 'reverified') continue;
    const g = assigneeOf(flow, l, lines); const by = ['answered', 'verified'].includes(st) ? v.ans?.id : g.answerer; if (!by) continue;
    const team = [...new Set(g.team)].filter(can); let noV = false, noR = false; let ver = st === 'verified' ? v.ver?.id : g.verifier;
    if (!ver) { if (!team.some((t) => t !== by && t !== g.reverifier)) noV = true; } else if (ver === by || (st !== 'verified' && !can(ver))) noV = true;
    if (!noV) {
      if (g.reverifier) noR = g.reverifier === by || g.reverifier === ver || !can(g.reverifier);
      else if (ver) noR = !team.some((t) => t !== by && t !== ver);
      else noR = team.filter((t) => t !== by).length < 2; // one of them verifies, another one re-verifies
    }
    if (!noV && !noR) continue;
    const e = out.get(l.area) || { area: l.area, verify: [], reverify: [] }; (noV ? e.verify : e.reverify).push(l.key); out.set(l.area, e);
  }
  return [...out.values()];
}
// the warning lines for a gap list (page header, closing page, assignment table, confirm)
export function gapText(x) {
  return [x.verify.length ? `No verifier: ${x.verify.length} point${x.verify.length > 1 ? 's' : ''} cannot be verified` : '',
    x.reverify.length ? `No re-verifier: ${x.reverify.length === 1 ? 'this point cannot' : `these ${x.reverify.length} points cannot`} be closed` : ''].filter(Boolean).join(' · ');
}
// null = allowed; else the reason (shown as the error). action: answer | verify | reverify | return
export function flowCan(action, { user, open, v, asg }) {
  if (!open) return 'This audit is closed.';
  const st = stateOf(v); const uid = user.id;
  if (action === 'answer') {
    if (!['', 'answered', 'returned'].includes(st)) return 'Already verified: it can only be changed after it is sent back.';
    if (!asg.answerer) return 'Not assigned yet. The lead auditor assigns it first.';
    if (asg.answerer !== uid) return 'Only the assigned person can answer this.';
    if (asg.verifier === uid || asg.reverifier === uid) return 'Four-eyes rule: the verifier / re-verifier cannot answer.';
    return null;
  }
  if (action === 'verify') {
    if (st !== 'answered') return 'Nothing to verify.';
    if (v.ans?.id === uid) return 'Four-eyes rule: you answered this, someone else must verify it.';
    if (asg.verifier && asg.verifier !== uid) return 'Only the assigned verifier can verify this.';
    if (!asg.verifier && !(asg.team || []).includes(uid)) return 'No verifier assigned: only the team of this area can verify it.';
    if (asg.reverifier === uid) return 'Four-eyes rule: you are the re-verifier of this area.';
    return null;
  }
  if (action === 'reverify') {
    if (st !== 'verified') return 'Nothing to re-verify.';
    if (v.ans?.id === uid) return 'Four-eyes rule: you answered this.';
    if (v.ver?.id === uid) return 'Four-eyes rule: you verified this, a third person must re-verify it.';
    if (asg.reverifier && asg.reverifier !== uid) return 'Only the assigned re-verifier can re-verify this.';
    if (!asg.reverifier && !(asg.team || []).includes(uid)) return 'No re-verifier assigned: only the team of this area can re-verify it.';
    return null;
  }
  if (action === 'return') return st === 'answered' ? flowCan('verify', { user, open, v, asg }) : st === 'verified' ? flowCan('reverify', { user, open, v, asg }) : 'Nothing to send back.';
  return 'Unknown action.';
}
export function flowStats(lines, answers) {
  const s = { open: 0, answered: 0, returned: 0, verified: 0, reverified: 0 };
  for (const l of lines) s[stateOf(answers[l.key]) || 'open']++;
  return s;
}
// Risk assessment block (per not-met line: Not / Partially / Conditionally compliant). Typed by the auditor (src "manual"),
// or prefilled from the risk + fix engine (fixadvice/risk/live/api.py, owner go 30 Nov) as a SUGGESTION that the auditor
// confirms or edits. Risk: {risk, level, mitigation, src: manual | suggested (confirmed unchanged) | edited, why?, sl?}
// why = the engine's reason in words (kept only while the level is the suggested one); sl = the suggested level when changed.
export const RISK_LEVELS = ['High', 'Medium', 'Low'];
export const RISK_NOTE = 'Suggestion - check with your QA';
const rstr = (v, n) => (typeof v === 'string' ? v.trim().slice(0, n) : '');
// sug (server only): the engine's suggested risks for this line; each risk from the page may carry si = its index there
export function cleanRisks(list, sug) {
  const out = [];
  for (const r of Array.isArray(list) ? list.slice(0, 20) : []) {
    if (!r || typeof r !== 'object') continue;
    const risk = rstr(r.risk, 1000), mitigation = rstr(r.mitigation, 4000);
    if (!risk && !mitigation) continue;
    if (!risk) throw new Error('Each risk needs a description.');
    if (!RISK_LEVELS.includes(r.level)) throw new Error('Each risk needs a level: High, Medium or Low.');
    const s = sug && Number.isInteger(r.si) ? sug[r.si] : null;
    if (!s) { out.push({ risk, level: r.level, mitigation, src: 'manual' }); continue; }
    const same = risk === s.risk && r.level === s.level && mitigation === s.mitigation;
    const x = { risk, level: r.level, mitigation, src: same ? 'suggested' : 'edited', si: r.si };
    if (r.level === s.level) { if (s.why) x.why = s.why; } else x.sl = s.level;
    out.push(x);
  }
  return out;
}
// what the auditor did with a suggestion (audit-trail details): confirmed / changed / removed / own risks added
export function riskReview(risks, sug) {
  const used = new Set(risks.filter((r) => r.si != null).map((r) => r.si)); const d = {};
  const conf = risks.filter((r) => r.src === 'suggested').length; if (conf) d['confirmed as suggested'] = conf;
  const ch = risks.filter((r) => r.src === 'edited').map((r) => `R${r.si + 1} ` + [r.sl && `level ${r.sl} → ${r.level}`, r.risk !== sug[r.si].risk && 'text', r.mitigation !== sug[r.si].mitigation && 'mitigation'].filter(Boolean).join(', '));
  if (ch.length) d.changed = ch.join('; ');
  const rm = sug.map((_, i) => i).filter((i) => !used.has(i)).map((i) => `R${i + 1} (${sug[i].level})`); if (rm.length) d.removed = rm.join(', ');
  const own = risks.filter((r) => r.src === 'manual').length; if (own) d['own risks added'] = own;
  return d;
}
// overall level = the worst risk (code, no score); reason in words = that risk's reason, else its description
export function riskOverall(risks) {
  if (!risks?.length) return null;
  const r = [...risks].sort((a, b) => RISK_LEVELS.indexOf(a.level) - RISK_LEVELS.indexOf(b.level))[0];
  return { level: r.level, reason: r.why || r.risk };
}
// one readable line for an audit-trail entry's details (browser, Excel, PDF)
export function trailDetail(d) {
  return Object.entries(d || {}).filter(([, v]) => v !== '' && v != null).map(([k, v]) => (v && typeof v === 'object' && 'from' in v ? `${k}: ${v.from || '–'} → ${v.to || '–'}` : `${k}: ${v}`)).join('; ');
}
// from -> to of a trail entry: line states get their label; audit-level states (open / closed / deleted) stay as they are
export const trailMove = (t) => (!t.from_state && !t.to_state ? '' : t.line_key ? `${STATES[t.from_state] ?? t.from_state} → ${STATES[t.to_state] ?? t.to_state}` : `${t.from_state || '–'} → ${t.to_state}`);
export const riskText = (risks) => (!risks?.length ? '' : [`Overall: ${riskOverall(risks).level} – ${riskOverall(risks).reason}`, ...risks.map((r) => `[${r.level}] ${r.risk}${r.mitigation ? ' – mitigation: ' + r.mitigation : ''}${r.src === 'suggested' ? ' (suggested, confirmed)' : r.src === 'edited' ? ' (suggested, edited)' : ''}`)].join('\n'));

// Find a clause (home page): every term must match. A number term ("1.7", "211.84") matches the reference only, as a whole
// number (1.7 finds 1.7 and 1.7.2, not 11.7 or 1.71); a word term matches reference, title or text. Reference hits first.
export function findItems(items, query, max = Infinity) {
  const terms = (query || '').toLowerCase().match(/[a-z0-9][a-z0-9.()/-]*/g) || [];
  if (!terms.length || terms.join('').length < 2) return [];
  const tests = terms.map((t) => {
    t = t.replace(/[.]+$/, '');
    const esc = t.replace(/[.*+?^${}()|[\]\\/]/g, '\\$&');
    if (/^\d/.test(t)) { const re = new RegExp('(^|[^\\d.])' + esc + '(?![\\d])'); return { num: true, f: (x) => re.test(x.ref.toLowerCase()) }; }
    return { num: false, f: (x) => x.ref.toLowerCase().includes(t) || x.id.toLowerCase().includes(t) || (x.title || '').toLowerCase().includes(t) || x.text.toLowerCase().includes(t) };
  });
  const hits = items.filter((x) => tests.every((t) => t.f(x)));
  const rank = (x) => (terms.some((t) => x.ref.toLowerCase().includes(t)) ? 0 : 1) + (x.bg ? 1 : 0);
  return hits.map((x, i) => [rank(x), i, x]).sort((a, b) => a[0] - b[0] || a[1] - b[1]).slice(0, max).map((r) => r[2]);
}

// "Ask about this" (lead 2c, 20 Nov): the pre-filled question is built BY CODE from the line (no model text).
// Point: its own question. Clause item: its title, else its first sentence. Other requirement: its duty sentence.
// The user can edit it and must press Send.
function subjectOf(text, max = 200) {
  let s = (text || '').replace(/\s+/g, ' ').trim().replace(/^\(?[0-9ivxlc]+(\.[0-9]+)*[.)]?\s+(?=[A-Z(])/i, '');
  const m = s.match(/^.+?[.;:](?=\s|$)/); if (m && m[0].length >= 20) s = m[0];
  let cut = false;
  if (s.length > max) { s = s.slice(0, max); const sp = s.lastIndexOf(' '); if (sp > max / 2) s = s.slice(0, sp); cut = true; }
  s = s.replace(/[\s.,;:—–-]+$/, ''); return cut ? s + ' …' : s;
}
export function askQuestionFor(x) {
  if (x.point) return x.point.question;
  const subj = x.other ? subjectOf(x.text) : x.item.title ? subjectOf(x.item.title) : subjectOf(x.item.text);
  return `What do the regulations require about: ${subj}?`;
}
