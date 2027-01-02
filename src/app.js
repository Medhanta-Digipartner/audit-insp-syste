// Medhanta CLEAR (Compliance Library for Evaluation and Audit Readiness) on the Medhanta platform: the HTTP app.
// PostgreSQL "audit" + sign-on through core (PL-01): rights ONLY from the token's "permissions" claim; each role is a
// permission code (select.js ROLE_CODES, roleOf). People are core employees (identity employee_v1 + permission_grant_v1,
// read through report views only, write-time check, names kept as at saving: PL-07, PL-08); rooms / equipment / products
// from master_data. Round 1 of the move from the CLEAR website (web/, owner 10 Dec 2026): the roles flow (HoD template
// shell -> lead auditor sets the points and finalises -> HoD creates the audit and picks its lead auditor (owner 13 Dec:
// nothing more) -> that lead assigns auditor / verifier / re-verifier + departments and starts it -> answer -> verify ->
// re-verify -> only the final approver closes), need-to-know access (role x route), attachments,
// closing summary, Audit Assistant report pages. AI features (round 2, src/ai.js) and the Audit Assistant (round 3,
// src/auto.js) are each off unless switched on.
// Regulation text is LOCKED: data/items.json is served read-only; templates/audits store ids, reasons, answers only.
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import crypto from 'node:crypto';
import ExcelJS from 'exceljs';
import { MARKETS, AREA_NAMES, ANSWERS, GRADES, modeOf, auditLines, selectItems, selectPoints, selectOthers, lineStats, answersFor, otherKey,
  FLOW_ANSWERS, NOT_MET, STATES, ROLES, stateOf, assigneeOf, flowCan, flowStats, cleanRisks, riskText, trailDetail,
  canSeeContent, canAssign, isStarted, canClose, cleanRiskDecisions, rdText, canUse, pagesOf, assignGaps, roleOf, ROLE_ORDER, ROLE_CODES, riskReview, RISK_LEVELS } from '../public/select.js';
import { asPermissions, newVerifier, challengeOf } from './signon.js';
import { ConnectionOff, KINDS, isUuid } from './core-links.js';
import { pdfInWorker } from './pdf-worker.js';
import { aiConfig, aiPost } from './ai.js';
import { externalApi, sectionRights, leftOutAudits, LEFT_OUT, INCLUDED } from './external.js'; // part B (owner 27 Dec 2026): External audit, Vendor audit, Gap assessment
import { vendorApi } from './vendor.js';
import { gapsApi } from './gaps.js';
import { autoAssistant, allPoints, runReport, RUN_ORDER } from './auto.js';
import { qualsApi } from './quals.js'; // auditor qualification (owner 27 Dec 2026, D60)
import { scheduleApi } from './schedule.js'; // internal audit schedule (owner 27 Dec 2026, D58)

export const PRODUCT = 'Medhanta CLEAR'; // owner 20 Nov 2026; product key stays 'audit'

export const VERSION = '0.3.0';
const ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname), '..');

export class HttpErr extends Error { constructor(code, msg) { super(msg); this.code = code; } }
const now = () => new Date().toISOString();
const sha = (s) => crypto.createHash('sha256').update(s).digest('hex');
const str = (v, max, def = '') => (typeof v === 'string' ? v.trim().slice(0, max) : def);
const iso = (d) => (d instanceof Date ? d.toISOString() : d);
const day = (d) => (d instanceof Date ? d.toISOString().slice(0, 10) : d);
const row = (r) => (r ? Object.fromEntries(Object.entries(r).map(([k, v]) => [k, iso(v)])) : r);
const SEC = {
  'X-Content-Type-Options': 'nosniff', 'Referrer-Policy': 'same-origin', 'X-Frame-Options': 'DENY',
  'Content-Security-Policy': "default-src 'self'; img-src 'self' data:; style-src 'self' 'unsafe-inline'; script-src 'self'; frame-ancestors 'none'",
};
function send(res, code, body, headers = {}) {
  const b = typeof body === 'string' || Buffer.isBuffer(body) ? body : JSON.stringify(body);
  res.writeHead(code, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', ...SEC, ...headers });
  res.end(b);
}
const htmlPage = (title, text, link = true) => `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>${title} · Medhanta CLEAR</title><style>body{font-family:system-ui,sans-serif;max-width:32rem;margin:4rem auto;padding:0 1rem;color:#333}a{color:#e8500f}</style></head>
<body><h1>${title}</h1><p>${text}</p>${link ? '<p><a href="/login">Sign in again</a></p>' : ''}</body></html>`;
function readBuf(req, limit, msg = 'Too large') {
  return new Promise((ok, bad) => {
    let n = 0; const parts = [];
    req.on('data', (c) => { n += c.length; if (n > limit) { bad(new HttpErr(413, msg)); req.destroy(); } else parts.push(c); });
    req.on('end', () => ok(Buffer.concat(parts)));
    req.on('error', bad);
  });
}
const readRaw = async (req, limit) => (await readBuf(req, limit)).toString('utf8');
async function readBody(req, limit = 2_000_000) {
  const s = await readRaw(req, limit);
  try { return s ? JSON.parse(s) : {}; } catch { throw new HttpErr(400, 'Bad JSON'); }
}
function cookies(req) {
  const o = {};
  for (const p of (req.headers.cookie || '').split(';')) { const i = p.indexOf('='); if (i > 0) o[p.slice(0, i).trim()] = p.slice(i + 1).trim(); }
  return o;
}

/**
 * deps: { store (pgStore), signOn, links (coreLinks), siteName, cookieSecure, dataFile, idleMinutes, checkMinutes, simulated }
 */
export function createApp(deps) {
  const { store, signOn } = deps; const sql = store.sql;
  const links = deps.links || null;
  const IDLE = deps.idleMinutes ?? 15, CHECK = deps.checkMinutes ?? 5;
  const secureFlag = () => (deps.cookieSecure !== false ? '; Secure' : '');

  // ---------- data ----------
  const DATA_FILE = deps.dataFile || path.join(ROOT, 'data', 'items.json');
  const DATA_RAW = fs.readFileSync(DATA_FILE);
  const DATA = JSON.parse(DATA_RAW);
  const DATA_GZ = zlib.gzipSync(DATA_RAW, { level: 9 });
  const DATA_ETAG = '"' + DATA.version + '"';
  const ITEM = new Map(DATA.items.map((x) => [x.id, x]));
  const POINT = new Map((DATA.points || []).map((x) => ['P:' + x.id, x]));
  const OTHER = new Map((DATA.other_requirements || []).map((x) => [otherKey(x), x]));
  const PLANTS = new Set(Object.keys(DATA.plant_types));
  const AUDS = new Set(DATA.audiences);

  // ---------- sessions ----------
  // u.id = the core employee id (token sub, uuid): the id used in assignments, signatures and every flow rule.
  // u.dbId = the local id map row (audit_trail.user_id). u.role = roleOf(permissions).
  async function user(req, touch = true) {
    const t = cookies(req).mac_s;
    if (!t || t.length > 100) return null;
    const key = sha(t);
    // Permissions older than CHECK minutes are renewed from core first; if core refuses, the session ends (PL-01).
    const due = await store.claimRenewal(key, CHECK, IDLE);
    if (due) {
      try {
        const id = await signOn.refresh(due.refreshToken ?? '');
        await store.renewSession(key, { permissions: asPermissions(id.permissions), refreshToken: id.refreshToken, idToken: id.idToken });
      } catch { await store.deleteSession(key); return null; }
    }
    const s = await store.loadSession(key, IDLE, touch);
    if (!s || !s.permissions.length) { if (s) await store.deleteSession(key); return null; }
    return { id: s.sub, dbId: s.id, login: s.login, email: s.login, name: s.name, company: siteOf(s.company), permissions: s.permissions, role: roleOf(s.permissions) };
  }
  // The site's name (lead 10 Dec): neither core nor master data publishes one, so it is the setting SITE_NAME. The
  // database's placeholder row ("Site", 0001) is never shown: audits and templates saved with it show SITE_NAME (or nothing).
  const SITE = deps.siteName || '';
  const siteOf = (x) => (x && x !== 'Site' ? x : SITE);
  const has = (u, code) => u.permissions.includes(code);
  function qaOnly(u, msg = 'Only the HoD can do this.') { if (u.role !== 'qa') throw new HttpErr(403, msg); }

  // ---------- template / audit validation (regulation text never stored) ----------
  function cleanConfig(c) {
    if (!c || typeof c !== 'object') throw new HttpErr(400, 'config missing');
    const markets = (Array.isArray(c.markets) ? c.markets : []).filter((m) => m in MARKETS);
    if (!markets.length) throw new HttpErr(400, 'Choose at least one market');
    const plants = (Array.isArray(c.plants) ? c.plants : []).filter((p) => PLANTS.has(p) && p !== 'all');
    const audiences = (Array.isArray(c.audiences) ? c.audiences : []).filter((a) => AUDS.has(a));
    if (!audiences.includes('manufacturer')) audiences.unshift('manufacturer');
    const mode = c.mode === 'points' ? 'points' : 'clauses';
    if (mode === 'points' && !POINT.size) throw new HttpErr(400, 'Audit points are not available yet');
    const removed = {};
    for (const [id, why] of Object.entries(c.removed || {})) {
      const what = ITEM.get(id) || POINT.get(id) || (OTHER.has(id) && ITEM.get(OTHER.get(id).item));
      if (!what) continue;
      const r = str(why, 500);
      if (!r) throw new HttpErr(400, `A reason is required to remove ${what.ref || what.question.slice(0, 60)}`);
      removed[id] = r;
    }
    const company_items = [];
    for (const ci of Array.isArray(c.company_items) ? c.company_items.slice(0, 2000) : []) {
      const text = str(ci.text, 4000);
      if (!text) continue;
      const area = DATA.areas.includes(ci.area) ? ci.area : 'QS';
      const cid = /^[a-z0-9]{6,20}$/.test(ci.cid || '') ? ci.cid : crypto.randomBytes(5).toString('hex');
      company_items.push({ cid, area, title: str(ci.title, 200), ref: str(ci.ref, 80), text });
    }
    return { mode, markets, plants, audiences, removed, company_items };
  }

  // ---------- picked references (one-person audits): people, rooms, equipment, products ----------
  // An entry must carry an id from core; an id already stored at this place keeps its stored values (as at saving,
  // PL-07); a NEW id is read through the view and refused if unknown or inactive (PL-08). Entries typed before (older
  // installations) stay as they were.
  async function resolveRefs(jobs) {
    const out = new Array(jobs.length).fill(null); const pending = {};
    jobs.forEach((j, i) => {
      const v = j.v && typeof j.v === 'object' ? j.v : {};
      const k = KINDS[j.kind];
      if (v.id != null && v.id !== '') {
        if (!isUuid(v.id)) throw new HttpErr(400, `Unknown ${k.label}.`);
        const prev = j.old.find((o) => o.id === v.id);
        if (prev) { out[i] = prev; return; }
        if (links?.linked(j.kind)) { (pending[j.kind] ||= []).push(i); return; }
      }
      const name = str(v.name, 200);
      if (!name) return;
      if (!j.old.some((o) => !o.id && o.name === name)) throw new HttpErr(400, `Pick the ${k.label} from the list (from ${k.provider}).`);
      out[i] = { name };
    });
    for (const [kind, idx] of Object.entries(pending)) {
      const rows = new Map((await links.byIds(kind, [...new Set(idx.map((i) => jobs[i].v.id))])).map((r) => [r.id, r]));
      for (const i of idx) {
        const r = rows.get(jobs[i].v.id);
        if (!r || !r.active) throw new HttpErr(400, `No such active ${KINDS[kind].label}: ${str(jobs[i].v.name, 100) || jobs[i].v.id}`);
        const { active, ...keep } = r; out[i] = keep;
      }
    }
    return out;
  }
  const HEADER = { auditors: 'employee', auditees: 'employee', rooms: 'room' };
  const LINK_KINDS = ['room', 'equipment', 'product'];
  async function cleanHeader(h, old) {
    const jobs = [];
    for (const [f, kind] of Object.entries(HEADER)) for (const v of (Array.isArray(h?.[f]) ? h[f] : []).slice(0, 50)) jobs.push({ f, kind, v, old: old?.[f] || [] });
    const r = await resolveRefs(jobs); const out = { auditors: [], auditees: [], rooms: [] };
    jobs.forEach((j, i) => { if (r[i] && !out[j.f].some((x) => x.id ? x.id === r[i].id : !x.id && x.name === r[i].name)) out[j.f].push(r[i]); });
    return out;
  }
  async function cleanAnswers(a, cfg, old) {
    const out = {}; const mode = modeOf(cfg); const jobs = [];
    const kinds = new Map(auditLines(DATA, cfg).map((l) => [l.key, l.kind]));
    for (const [k, v] of Object.entries(a || {})) {
      if (!v || typeof v !== 'object' || !kinds.has(k)) continue;
      const A = answersFor(kinds.get(k), mode);
      const ans = A.set.includes(v.a) ? v.a : '';
      const note = str(v.note, 4000);
      const grade = A === ANSWERS.points && ans === A.neg && GRADES.includes(v.grade) ? v.grade : '';
      for (const l of (Array.isArray(v.links) ? v.links : []).slice(0, 20)) {
        if (LINK_KINDS.includes(l?.kind)) jobs.push({ k, kind: l.kind, v: l, old: (old?.[k]?.links || []).filter((o) => o.kind === l.kind).map(({ kind, ...x }) => x) });
      }
      if (ans || note) out[k] = { ...(ans ? { a: ans } : {}), ...(note ? { note } : {}), ...(grade ? { grade } : {}) };
    }
    const r = await resolveRefs(jobs);
    jobs.forEach((j, i) => {
      if (!r[i]) return;
      const L = ((out[j.k] ||= {}).links ||= []);
      if (!L.some((x) => x.kind === j.kind && (x.id ? x.id === r[i].id : !x.id && x.name === r[i].name))) L.push({ kind: j.kind, ...r[i] });
    });
    return out;
  }
  const names = (l) => (l || []).map((x) => x.name).join(', ');
  function changes(a, b) {
    const d = {};
    for (const k of new Set([...Object.keys(a), ...Object.keys(b)])) {
      if (JSON.stringify(a[k]) !== JSON.stringify(b[k])) d[k] = { from: a[k] ?? null, to: b[k] ?? null };
      if (Object.keys(d).length >= 200) break;
    }
    return d;
  }

  // ---------- people (core employees holding this product's codes) ----------
  // Live list for pickers and the Team page; the write-time check (PL-08) reads the same views for the ids being saved.
  const holders = async (opts) => { if (!links) throw new ConnectionOff('identity'); return links.holders(opts); };
  // need: 'lead' (template lead auditor), 'audit-lead' (an audit's lead auditor: Lead auditor right only, owner 13 Dec),
  // 'perform' (auditor), 'verify' (verifier slots)
  async function personCheck(ids, need) {
    const want = [...new Set(ids.filter(Boolean))]; if (!want.length) return new Map();
    for (const id of want) if (!isUuid(id)) throw new HttpErr(400, 'Unknown person.');
    const rows = new Map((await holders({ ids: want, activeOnly: false })).map((r) => [r.id, r]));
    for (const id of want) {
      const p = rows.get(id);
      if (!p || !p.active) throw new HttpErr(400, `${p ? p.name + "'s login is inactive" : 'Unknown person'}: choose someone else.`);
      const role = roleOf(p.codes);
      if (need === 'lead' && role !== 'lead') throw new HttpErr(400, 'Choose a lead auditor (Lead auditor right) to hand the template to.');
      if (need === 'audit-lead' && role !== 'lead') throw new HttpErr(400, 'Choose a lead auditor from the list (people with the Lead auditor right).');
      if (need === 'perform' || need === 'verify') {
        if (role === 'lead') throw new HttpErr(400, `${p.name} is a lead auditor: a lead auditor does not answer or verify points.`);
        if (role !== 'member') throw new HttpErr(400, `${p.name} is not in the audit team: only audit team members can be auditor, verifier or re-verifier.`);
        if (!p.codes.includes('audit.audit.' + need)) throw new HttpErr(400, need === 'perform' ? `${p.name} has no right to answer audit points (auditor).` : `${p.name} has no right to verify audit points (verifier / re-verifier).`);
      }
    }
    return rows;
  }
  const depts = async () => (await sql`select name from departments order by name`).map((r) => r.name);
  const QUALS = qualsApi({ sql, holders, tide: deps.tide || { linked: false, training: async () => [] }, links, HttpErr, str });
  const SCHED = scheduleApi({ sql, holders, quals: QUALS, depts, HttpErr, str });

  // ---------- trail (insert-only) ----------
  const trail = (db, u, auditId, key, action, from, to, detail = {}) => db`insert into audit_trail (user_id, user_name, user_login, action, object_type, object_id, line_key, from_state, to_state, detail)
    values (${u?.dbId ?? null}, ${u?.name || u?.login || '-'}, ${u?.login || ''}, ${action}, 'audit', ${auditId}, ${key}, ${from}, ${to}, ${sql.json(detail)})`;
  const tlog = (db, u, tid, action, detail = {}) => db`insert into audit_trail (user_id, user_name, user_login, action, object_type, object_id, detail)
    values (${u.dbId}, ${u.name}, ${u.login}, ${action}, 'template', ${tid}, ${sql.json(detail)})`;
  const trailRows = async (auditId) => (await sql`select line_key, action, from_state, to_state, user_name, user_login as user_email, at, detail
    from audit_trail where object_type = 'audit' and object_id = ${auditId} order by id`).map((r) => ({ ...row(r), detail: r.detail || {} }));

  // ---------- templates (owner 9 Dec): HoD = shell; the named lead = points + finalise ----------
  function tplOut(t, u) {
    const cfg = t.config;
    const out = { id: t.id, name: t.name, data_version: t.data_version, updated: iso(t.updated), updated_by: t.updated_by, site: siteOf(t.site), lead_id: t.lead_id ?? null,
      lead_name: t.lead_name || '', status: t.status || 'final', points_removed: Object.keys(cfg.removed || {}).length, company_points: (cfg.company_items || []).length, config: cfg };
    if (!(u.role === 'lead' && t.lead_id === u.id)) { const { removed, company_items, ...shell } = cfg; out.config = shell; } // the HoD sees no point edits
    return out;
  }
  async function tplShell(b, u, old = {}) {
    const name = str(b.name, 200); if (!name) throw new HttpErr(400, 'Template name required');
    const cfg = cleanConfig({ ...(b.config || {}), removed: old.removed || {}, company_items: old.company_items || [] }); // point edits: the lead's only
    // owner 14 Dec 2026: the lead auditor is mandatory (a new template and every shell save; an older one without a lead gets one)
    if (b.lead === undefined || b.lead === null || b.lead === '') throw new HttpErr(400, 'Lead auditor required: choose the lead auditor (he sets the points and finalises).');
    let lead;
    if (old.lead_id && b.lead === old.lead_id) lead = { id: old.lead_id, name: old.lead_name }; // kept as at saving
    else { const p = (await personCheck([b.lead], 'lead')).get(b.lead); lead = { id: p.id, name: p.name }; }
    return { name, cfg, site: u.company, lead };
  }
  // owner 13 Dec 2026 (2nd rule): the internal audit of a finalised template, made by its lead (not started: he assigns the
  // team and presses Start). Lead = the template's lead; site = the template's; today's date (server clock).
  async function auditFromTemplate(tx, t, u, name) {
    const d = new Date().toISOString().slice(0, 10); const lead = { id: t.lead_id, name: t.lead_name || u.name };
    const flow = { areas: {}, lines: {}, names: { [lead.id]: lead.name }, lead: lead.id, planned: true };
    const [r] = await tx`insert into audits (template_id, template_name, name, site, auditor, audit_date, header, config, data_version, updated_by, flow)
      values (${t.id}, ${t.name}, ${str(name, 200) || `${t.name} – ${d}`}, ${t.site || u.company}, ${lead.name}, ${d}, ${sql.json({ auditors: [], auditees: [], rooms: [] })},
        ${sql.json(t.config)}, ${DATA.version}, ${u.login}, ${sql.json(flow)}) returning id`;
    const aid = Number(r.id);
    await trail(tx, u, aid, '', 'audit created', '', 'not started', { template: t.name, 'lead auditor': lead.name });
    return aid;
  }
  // every candidate key of a template per area, removed ones included: exactly what the lead's editor lists (and what
  // "Remove whole area" removes): points + other requirements in points mode, clause items in clauses mode
  function areaKeys(cfg) {
    const g = new Map(); const put = (a, k) => { if (!g.has(a)) g.set(a, []); g.get(a).push(k); };
    if (modeOf(cfg) === 'points') {
      for (const x of selectPoints(DATA, cfg, { keepRemoved: true })) put(x.area, 'P:' + x.id);
      for (const o of selectOthers(DATA, cfg, { keepRemoved: true })) put(o.area, otherKey(o));
    } else for (const it of selectItems(DATA.items, cfg, { keepRemoved: true })) put(it.area, it.id);
    return g;
  }
  async function templates(req, res, p, m, u) {
    if (p === '/api/templates' && m === 'GET') {
      const rows = u.role === 'qa' ? await sql`select * from templates order by updated desc` : await sql`select * from templates where lead_id = ${u.id} order by updated desc`;
      // the lead: his open internal audit of each template (none = a "Create audit" button on a finalised template)
      const open = u.role === 'lead' ? new Map((await sql`select template_id, max(id) as id from audits where status = 'open' and flow is not null and flow->>'lead' = ${u.id}
        group by template_id`).map((r) => [Number(r.template_id), Number(r.id)])) : new Map();
      return send(res, 200, rows.map((r) => ({ ...tplOut(r, u), ...(u.role === 'lead' ? { audit_id: open.get(Number(r.id)) ?? null } : {}) })));
    }
    if (p === '/api/templates' && m === 'POST') {
      qaOnly(u); const b = await readBody(req); const sh = await tplShell(b, u);
      const id = await sql.begin(async (tx) => {
        const [r] = await tx`insert into templates (name, config, data_version, updated_by, site, lead_id, lead_name, status)
          values (${sh.name}, ${sql.json(sh.cfg)}, ${DATA.version}, ${u.login}, ${sh.site}, ${sh.lead?.id ?? null}, ${sh.lead?.name ?? ''}, ${sh.lead ? 'with_lead' : 'final'}) returning id`;
        await tlog(tx, u, r.id, 'template created', { name: sh.name, ...(sh.lead ? { 'handed to lead auditor': sh.lead.name } : { status: 'final (no lead auditor: all points)' }) });
        if (b.schedule_id != null) await SCHED.linkTemplate(tx, b.schedule_id, Number(r.id), sh.lead, u); // made from a planned audit (D58)
        return Number(r.id);
      });
      return send(res, 200, { id });
    }
    const mm = p.match(/^\/api\/templates\/(\d+)(\/points|\/finalise|\/reopen|\/log|\/audit|\/remove-areas)?$/);
    if (!mm) throw new HttpErr(404, 'Not found');
    const [t] = await sql`select * from templates where id = ${+mm[1]}`;
    if (!t || (u.role !== 'qa' && t.lead_id !== u.id)) throw new HttpErr(404, 'Template not found');
    const isLead = u.role === 'lead' && t.lead_id === u.id; const sub = mm[2] || ''; const cfg0 = t.config;
    if (sub === '' && m === 'GET') return send(res, 200, tplOut(t, u));
    if (sub === '/log' && m === 'GET') {
      qaOnly(u);
      return send(res, 200, (await sql`select at, user_name, action, detail from audit_trail where object_type = 'template' and object_id = ${t.id} order by id`).map((x) => ({ ...row(x), detail: x.detail || {} })));
    }
    if (sub === '' && m === 'PUT') {
      qaOnly(u); if (t.status === 'final' && t.lead_id) throw new HttpErr(409, 'The lead auditor has finalised this template: re-open it first (with a reason).');
      const b = await readBody(req); const sh = await tplShell(b, u, { ...cfg0, lead_id: t.lead_id, lead_name: t.lead_name });
      const status = sh.lead ? (t.status === 'final' ? 'with_lead' : t.status) : 'final';
      await sql.begin(async (tx) => {
        await tx`update templates set name = ${sh.name}, config = ${sql.json(sh.cfg)}, data_version = ${DATA.version}, updated = now(), updated_by = ${u.login},
          site = ${sh.site}, lead_id = ${sh.lead?.id ?? null}, lead_name = ${sh.lead?.name ?? ''}, status = ${status} where id = ${t.id}`;
        await tlog(tx, u, t.id, 'template shell changed', { name: sh.name, site: sh.site, 'lead auditor': sh.lead?.name || '' });
      });
      return send(res, 200, { ok: true });
    }
    if (sub === '' && m === 'DELETE') {
      qaOnly(u);
      await sql.begin(async (tx) => { await tx`delete from templates where id = ${t.id}`; await tlog(tx, u, t.id, 'template deleted', { name: t.name }); });
      return send(res, 200, { ok: true });
    }
    if (m !== 'PUT' && m !== 'POST') throw new HttpErr(405, 'Method not allowed');
    const b = await readBody(req);
    if (sub === '/audit' && m === 'POST') { // a finalised template of this lead without an audit: his one-click "Create audit"
      if (!isLead) throw new HttpErr(403, 'Only the lead auditor of this template can create its audit.');
      if (t.status !== 'final') throw new HttpErr(409, 'Finalise the template first: finalising creates the audit.');
      return send(res, 200, { ok: true, audit_id: await sql.begin((tx) => auditFromTemplate(tx, t, u, b.name)) });
    }
    if (sub === '/reopen') {
      if (!(isLead || u.role === 'qa')) throw new HttpErr(403, 'Only the HoD or the lead auditor of this template can re-open it.');
      if (t.status !== 'final' || !t.lead_id) throw new HttpErr(409, t.lead_id ? 'This template is not finalised.' : 'Name a lead auditor first.');
      const reason = str(b.reason, 500); if (!reason) throw new HttpErr(400, 'A reason is required to re-open the template.');
      await sql.begin(async (tx) => { await tx`update templates set status = 'with_lead', updated = now(), updated_by = ${u.login} where id = ${t.id}`; await tlog(tx, u, t.id, 'template re-opened', { reason }); });
      return send(res, 200, { ok: true });
    }
    if (!isLead) throw new HttpErr(403, 'Only the lead auditor of this template edits its points and finalises it.');
    if (t.status !== 'with_lead') throw new HttpErr(409, 'This template is finalised: re-open it (with a reason) to change its points.');
    if (sub === '/points' && m === 'PUT') {
      const cfg = cleanConfig({ ...cfg0, removed: b.removed || {}, company_items: b.company_items || [] });
      await sql.begin(async (tx) => {
        await tx`update templates set config = ${sql.json(cfg)}, data_version = ${DATA.version}, updated = now(), updated_by = ${u.login} where id = ${t.id}`;
        await tlog(tx, u, t.id, 'template points changed', { 'points removed': Object.keys(cfg.removed).length, 'company points': cfg.company_items.length });
      });
      return send(res, 200, { ok: true });
    }
    if (sub === '/remove-areas' && m === 'POST') {
      // owner 26 Dec 2026: the lead removes several areas (departments) at once: one confirm, one reason, one transaction.
      // Same rule as "Remove whole area" (the same removed keys), per area: an area with nothing in scope or already removed
      // cannot be removed; then NOTHING is removed and the message names it. One trail entry per area.
      const want = [...new Set((Array.isArray(b.areas) ? b.areas : []).map(String))];
      if (!want.length) throw new HttpErr(400, 'Choose at least one area to remove.');
      const unknown = want.filter((a) => !DATA.areas.includes(a)); if (unknown.length) throw new HttpErr(400, `Unknown area: ${unknown.join(', ')}`);
      const reason = str(b.reason, 500); if (!reason) throw new HttpErr(400, 'A reason is required to remove the areas.');
      const done = await sql.begin(async (tx) => {
        const [cur] = await tx`select config, status from templates where id = ${t.id} for update`;
        if (!cur || cur.status !== 'with_lead') throw new HttpErr(409, 'This template is finalised: re-open it (with a reason) to change its points.');
        const keys = areaKeys(cur.config); const removed = { ...(cur.config.removed || {}) };
        const name = (a) => AREA_NAMES[a] || a;
        const bad = want.map((a) => { const xs = keys.get(a) || []; return !xs.length ? `${name(a)} (nothing in scope)` : xs.every((k) => k in removed) ? `${name(a)} (already removed)` : null; }).filter(Boolean);
        if (bad.length) throw new HttpErr(409, `Nothing was removed. ${bad.length > 1 ? 'These areas cannot' : 'This area cannot'} be removed: ${bad.join(', ')}.`);
        const out = want.map((a) => { const add = keys.get(a).filter((k) => !(k in removed)); for (const k of add) removed[k] = reason; return { area: a, name: name(a), n: add.length }; });
        const cfg = cleanConfig({ ...cur.config, removed });
        await tx`update templates set config = ${sql.json(cfg)}, data_version = ${DATA.version}, updated = now(), updated_by = ${u.login} where id = ${t.id}`;
        for (const x of out) await tlog(tx, u, t.id, 'area removed', { area: x.name, reason, 'points removed': x.n });
        return { removed: cfg.removed, areas: out };
      });
      return send(res, 200, { ok: true, ...done });
    }
    if (sub === '/finalise' && m === 'POST') {
      // owner 13 Dec 2026 (2nd rule): finalising IS creating the internal audit (lead = the template's lead, not started).
      // Re-open + finalise again: a not-started audit of this template takes the new points; a started one stays as it
      // is and a new audit is made.
      const audit_id = await sql.begin(async (tx) => {
        const done = await tx`update templates set status = 'final', updated = now(), updated_by = ${u.login} where id = ${t.id} and status = 'with_lead' returning id`;
        if (!done.length) throw new HttpErr(409, 'This template is already finalised.');
        await tlog(tx, u, t.id, 'template finalised', { 'points removed': Object.keys(cfg0.removed || {}).length, 'company points': (cfg0.company_items || []).length });
        const [old] = await tx`select id from audits where template_id = ${t.id} and status = 'open' and flow->>'lead' = ${t.lead_id} and flow->>'planned' = 'true' order by id desc limit 1`;
        if (!old) return auditFromTemplate(tx, t, u, b.name);
        await tx`update audits set config = ${sql.json(cfg0)}, template_name = ${t.name}, data_version = ${DATA.version}, updated = now(), updated_by = ${u.login} where id = ${old.id}`;
        await trail(tx, u, Number(old.id), '', 'points taken from the finalised template', '', '', { template: t.name });
        return Number(old.id);
      });
      return send(res, 200, { ok: true, audit_id });
    }
    throw new HttpErr(404, 'Not found');
  }

  // ---------- Team (platform): people and rights come from core; the HoD keeps the department list ----------
  // One role per person (roleOf: the first of ROLE_ORDER wins). Someone granted codes of two or more roles gets a note
  // on the Team page saying which one is used here (lead 10 Dec).
  const ROLE_SHORT = { qa: 'HoD', approver: 'final approver', lead: 'lead auditor', member: 'audit team', viewer: 'viewer' };
  function roleNote(codes) {
    const rs = ROLE_ORDER.filter((r) => ROLE_CODES[r].some((c) => (codes || []).includes(c)));
    return rs.length > 1 ? { role_note: `Has rights of ${rs.length} roles (${rs.map((r) => ROLE_SHORT[r]).join(', ')}): only ${ROLE_SHORT[rs[0]]} is used here.` } : {};
  }
  async function team(req, res, p, m, u) {
    if (p === '/api/team' && m === 'GET') {
      let people = [], people_off = null;
      try { people = (await holders()).map((x) => ({ id: x.id, name: x.name, role: roleOf(x.codes), codes: x.codes, dept: '', active: true, ...(u.role === 'qa' ? { login: x.login } : {}), ...roleNote(x.codes) })); }
      catch (e) { if (!(e instanceof ConnectionOff)) throw e; people_off = e.message; }
      return send(res, 200, { people, ...(people_off ? { people_off } : {}), departments: await depts(), sites: u.company ? [u.company] : [], roles: ROLES, platform: true });
    }
    qaOnly(u, 'Only the HoD can change the department list.');
    const b = await readBody(req, 20_000);
    // the department list is the HoD's; adding and removing one is in the trail (lead 10 Dec)
    const dtrail = (db, action, name) => db`insert into audit_trail (user_id, user_name, user_login, action, object_type, detail)
      values (${u.dbId}, ${u.name}, ${u.login}, ${action}, 'department', ${sql.json({ name })})`;
    if (p === '/api/team/departments' && m === 'POST') {
      const n = str(b.name, 80); if (!n) throw new HttpErr(400, 'Department name required');
      await sql.begin(async (tx) => { const r = await tx`insert into departments (name) values (${n}) on conflict do nothing returning name`; if (r.length) await dtrail(tx, 'department added', n); });
      return send(res, 200, { ok: true });
    }
    if (p === '/api/team/departments' && m === 'DELETE') {
      const n = str(b.name, 80);
      await sql.begin(async (tx) => { const r = await tx`delete from departments where name = ${n} returning name`; if (r.length) await dtrail(tx, 'department removed', n); });
      return send(res, 200, { ok: true });
    }
    throw new HttpErr(404, 'People, logins and rights are managed in Medhanta. Ask your administrator.');
  }

  // ---------- internal audit flow (owner 29 Nov / 9 Dec / 10 Dec 2026) ----------
  const who = (u) => ({ id: u.id, name: u.name, at: now() });
  // which audits a person sees: HoD all; lead auditor his own; approver every internal audit; audit team the STARTED internal
  // audits where he is an auditor / verifier / re-verifier (area or single point) or did work before (read-only)
  function mineAudit(u, flow, answers, status) {
    if (u.role === 'qa') return true;
    if (!flow) return false;
    if (u.role === 'viewer') return status === 'closed'; // read only, closed internal audits only (lead 10 Dec)
    if (u.role === 'lead') return flow.lead === u.id;
    if (u.role === 'approver') return true;
    if (!isStarted(flow)) return false; // owner 13 Dec: the team gets the audit when its lead auditor starts it
    return Object.values(flow.areas || {}).some((e) => [e.answerer, e.verifier, e.reverifier].includes(u.id)) || Object.values(flow.lines || {}).some((e) => e.answerer === u.id)
      || Object.values(answers || {}).some((v) => [v?.ans, v?.ver, v?.rev, v?.back].some((x) => x && x.id === u.id));
  }
  // A member's OWN points (ACL 9 Dec): his slots; points he may act on now through an EMPTY slot (area team); his past work.
  function ownKeys(u, flow, answers, cfg, open) {
    const all = auditLines(DATA, cfg);
    return new Set(all.filter((l) => {
      const v = answers[l.key] || {}; const g = assigneeOf(flow, l, all);
      if ([g.answerer, g.verifier, g.reverifier].includes(u.id)) return true;
      if ([v.ans, v.ver, v.rev, v.back].some((x) => x && x.id === u.id)) return true;
      const c = { user: u, open, v: answers[l.key], asg: g }; const st = stateOf(answers[l.key]);
      return ((st === '' || st === 'returned') && !flowCan('answer', c)) || (st === 'answered' && !flowCan('verify', c)) || (st === 'verified' && !flowCan('reverify', c));
    }).map((l) => l.key));
  }
  function myWork(cfg, ans, flow, status, u) {
    const out = { answer: 0, verify: 0, reverify: 0 }; if (status !== 'open') return out;
    const all = auditLines(DATA, cfg);
    for (const l of all) {
      const v = ans[l.key]; const st = stateOf(v); const ctx = { user: u, open: true, v, asg: assigneeOf(flow, l, all) };
      if ((st === '' || st === 'returned') && !flowCan('answer', ctx)) out.answer++;
      else if (st === 'answered' && !flowCan('verify', ctx)) out.verify++;
      else if (st === 'verified' && !flowCan('reverify', ctx)) out.reverify++;
    }
    return out;
  }
  // Areas: auditor (answerer) + dept, verifier + dept, re-verifier + dept. People: core employees with the audit team
  // right for that slot (perform for the auditor, verify for the verifier / re-verifier), active, checked at saving
  // (PL-08); a person can stay in the slot he already had. Names kept as at saving in flow.names (PL-07).
  async function cleanAssign(b, cfg, deptList, old = {}) {
    const flow = { areas: {}, lines: {} }; const jobs = { perform: [], verify: [] };
    const slot = (x, was, need) => { if (x == null || x === '') return null; if (typeof x !== 'string' || !isUuid(x)) throw new HttpErr(400, 'Unknown person'); if (x !== was) jobs[need].push(x); return x; };
    const dep = (x) => { const d = str(x, 80); if (d && deptList.length && !deptList.includes(d)) throw new HttpErr(400, `Department "${d}" is not in the list (Team page).`); return d; };
    const keys = new Map(auditLines(DATA, cfg).map((l) => [l.key, l]));
    for (const [area, v] of Object.entries(b.areas || {})) {
      if (!DATA.areas.includes(area) || !v || typeof v !== 'object') continue;
      const o = old.areas?.[area] || {};
      const e = { dept: dep(v.dept), answerer: slot(v.answerer, o.answerer, 'perform'), verifier: slot(v.verifier, o.verifier, 'verify'), vdept: dep(v.vdept),
        reverifier: slot(v.reverifier, o.reverifier, 'verify'), rdept: dep(v.rdept) };
      const set = [e.answerer, e.verifier, e.reverifier].filter(Boolean);
      if (new Set(set).size !== set.length) throw new HttpErr(400, `Four-eyes rule (${AREA_NAMES[area]}): auditor, verifier and re-verifier must be three different people.`);
      for (const k of Object.keys(e)) if (!e[k]) delete e[k];
      if (Object.keys(e).length) flow.areas[area] = e;
    }
    for (const [key, v] of Object.entries(b.lines || {})) {
      const l = keys.get(key); if (!l || !v) continue;
      const e = { dept: dep(v.dept), answerer: slot(v.answerer, old.lines?.[key]?.answerer, 'perform') }; const ar = flow.areas[l.area] || {};
      if (e.answerer && (e.answerer === ar.verifier || e.answerer === ar.reverifier)) throw new HttpErr(400, 'Four-eyes rule: the verifier / re-verifier of the area cannot be the auditor of a point of it.');
      for (const k of Object.keys(e)) if (!e[k]) delete e[k];
      if (Object.keys(e).length) flow.lines[key] = e;
    }
    const nm = { ...(old.names || {}) };
    for (const need of ['perform', 'verify']) for (const [id, p] of await personCheck(jobs[need], need)) nm[id] = p.name;
    flow.names = nm;
    return flow;
  }
  const FLOW_NAMES = (flow) => Object.entries(flow?.names || {}).map(([id, name]) => ({ id, name }));
  // people for an audit page: names as at saving; for whoever assigns (the audit's lead) and the HoD (he picks the lead
  // auditor) also the live candidates
  async function peopleFor(u, flow) {
    const out = new Map(FLOW_NAMES(flow).map((x) => [x.id, { ...x, role: x.id === flow?.lead ? 'lead' : '', codes: [], dept: '', active: false }]));
    if (!canAssign(u, flow) && u.role !== 'qa') return { people: [...out.values()].map((x) => ({ ...x, active: true })) };
    try {
      for (const x of await holders()) out.set(x.id, { id: x.id, name: out.get(x.id)?.name || x.name, role: roleOf(x.codes), codes: x.codes, dept: '', active: true });
      return { people: [...out.values()] };
    } catch (e) { if (!(e instanceof ConnectionOff)) throw e; return { people: [...out.values()], people_off: e.message }; }
  }
  // who may verify / re-verify now (gap warning, lead 10 Dec): active holders of audit.audit.verify; null when identity is off
  async function verifiersNow() {
    try { return new Set((await holders()).filter((x) => x.codes.includes('audit.audit.verify')).map((x) => x.id)); }
    catch (e) { if (e instanceof ConnectionOff) return null; throw e; }
  }
  async function hasApprover() {
    try { return (await holders()).some((x) => roleOf(x.codes) === 'approver'); } catch (e) { if (e instanceof ConnectionOff) return null; throw e; }
  }

  function cleanFlowAnswer(b, sug = null) {
    const a = FLOW_ANSWERS.set.includes(b.a) ? b.a : ''; if (!a) throw new HttpErr(400, 'Choose a status: ' + FLOW_ANSWERS.set.join(' / '));
    const cond = str(b.cond, 2000); if (a === 'Conditionally compliant' && !cond) throw new HttpErr(400, 'Conditionally compliant: write the condition.');
    const met = !NOT_MET.has(a); let risks;
    try { risks = met ? [] : cleanRisks(b.risks, sug); } catch (e) { throw new HttpErr(400, e.message); }
    const out = { a, ev: str(b.ev, 4000), note: str(b.note, 4000), cond: a === 'Conditionally compliant' ? cond : '', grade: !met && GRADES.includes(b.grade) ? b.grade : '', risks };
    for (const k of Object.keys(out)) if (!out[k] || (Array.isArray(out[k]) && !out[k].length)) delete out[k];
    return out;
  }

  // Content = point answers, trail, exports, closing summary, attachments, Audit Assistant reports. The Lead auditor sees
  // none of it. Exports / closing / runs = HoD + final approver; the HoD only after the audit is closed (owner 10 Dec).
  const FULL_SUBS = new Set(['/export.xlsx', '/export.pdf', '/closing', '/runs', '/auto', '/capas']);
  const HOD_OPEN_DENY = new Set(['/trail', '/export.xlsx', '/export.pdf', '/files', '/line', '/risk', '/sop', '/capas']);
  const VIEWER_SUBS = new Set(['', '/closing', '/export.xlsx', '/export.pdf', '/runs', '/capas']);
  const CONTENT_SUBS = new Set(['/trail', '/export.xlsx', '/export.pdf', '/closing', '/runs', '/files', '/line', '/risk', '/auto', '/sop', '/capas']);
  const areaProgress = (lines, answers) => { const o = {};
    for (const l of lines) { const p = o[l.area] ||= { area: l.area, total: 0, open: 0, answered: 0, returned: 0, verified: 0, reverified: 0 }; p.total++; p[stateOf(answers[l.key]) || 'open']++; }
    return Object.values(o); };
  const FILE_TYPES = { pdf: 'application/pdf', png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', gif: 'image/gif', webp: 'image/webp', txt: 'text/plain', csv: 'text/csv',
    doc: 'application/msword', docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document', xls: 'application/vnd.ms-excel',
    xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' };
  const FILE_MAX = 20 * 1024 * 1024;
  const filesOf = async (auditId) => (await sql`select id, line_key as key, name, size, added_at as added, added_by, added_by_id from attachments
    where audit_id = ${auditId} and removed_at is null order by id`).map((r) => ({ ...row(r), id: Number(r.id) }));
  const lineTitle = (l) => (l.kind === 'point' ? l.point.question : l.kind === 'company' ? (l.company.title ? l.company.title + ': ' : '') + l.text : l.kind === 'other' ? l.item.ref + ': ' + l.text : `${l.item.ref} (${l.n}): ${l.text}`);
  const pdfReply = (buf, a) => (res) => {
    const fname = (a.name || 'audit').replace(/[^A-Za-z0-9 _.-]/g, '').slice(0, 60) || 'audit';
    res.writeHead(200, { ...SEC, 'Content-Type': 'application/pdf', 'Content-Disposition': `attachment; filename="${fname}.pdf"`, 'Cache-Control': 'no-store' });
    res.end(buf);
  };
  async function pdfOf(a, extra, u) {
    try { return await pdfInWorker(DATA_FILE, { ...a, ...extra }, { printedBy: u.login, product: PRODUCT }); }
    catch (e) { if (e.busy) throw new HttpErr(429, e.message); throw e; }
  }

  // ---------- AI features (round 2, lead 10 Dec 2026): see src/ai.js for the settings ----------
  // Each feature is off unless switched on by its own setting. Jobs (minutes long) are kept in memory: POST starts one,
  // the page polls GET /api/<kind>/<job> (own jobs only). Limits per person per hour and at most N running per feature;
  // the spend of every finished call is written to ai_usage (no text) and a feature stops at its cap.
  const AI = deps.ai || aiConfig({});
  const aiOn = (k) => !!AI.features[k];
  const LIMIT = { risk: [10, 2], sop: [10, 2], fix: [10, 2], ask: [30, 4] }; // per hour per person, running at once
  const aiJobs = new Map(); const aiTimes = new Map();
  const running = (k) => [...aiJobs.values()].filter((j) => j.kind === k && j.status === 'running').length;
  const BUSY = { risk: 'The suggestion service is busy. Please try again in a few minutes.', sop: 'The SOP finder is busy. Please try again in a minute.',
    fix: 'The fix advice service is busy. Please try again in a few minutes.', ask: 'Ask is busy. Please try again in a minute.' };
  async function aiGate(kind, u) {
    const [perHour, maxRun] = LIMIT[kind]; const key = kind + ':' + u.id;
    const t = (aiTimes.get(key) || []).filter((x) => x > Date.now() - 3600e3);
    if (t.length >= perHour) throw new HttpErr(429, `Limit reached: ${perHour} requests per hour. Please try later.`);
    if (running(kind) >= maxRun) throw new HttpErr(429, BUSY[kind]);
    const [{ s }] = await sql`select coalesce(sum(cost_usd), 0)::float8 as s from ai_usage where feature = ${kind}`;
    if (s + (running(kind) + 1) * AI.est[kind] > AI.caps[kind] + 1e-9) throw new HttpErr(429, `This AI feature has reached its spending limit (US$${AI.caps[kind]}). Ask your administrator.`);
    t.push(Date.now()); aiTimes.set(key, t);
  }
  // one finished engine call -> the ledger (cost as reported; an answer without a cost counts the estimate)
  const answered = (r) => r && (r.status === 'answered' || r.status === 'ok');
  async function aiRecord(kind, u, r, at = {}) {
    const m = r?.meta || {}; const c = Number(m.cost_usd);
    const cost = Number.isFinite(c) && c >= 0 ? c : answered(r) ? AI.est[kind] : 0;
    await sql`insert into ai_usage (feature, employee_id, audit_id, line_key, status, cost_usd, seconds, model)
      values (${kind}, ${u.id}, ${at.audit ?? null}, ${at.key || ''}, ${str(r?.status, 40) || 'none'}, ${cost}, ${Number.isFinite(Number(m.seconds)) ? Number(m.seconds) : null}, ${str(m.model, 80)})`
      .catch((e) => console.error('ai_usage', e.code || e.message));
  }
  function aiStart(kind, u, at, call, shape = (r) => r, onDone = () => {}) {
    const id = crypto.randomBytes(12).toString('hex'); const job = { kind, user: u.id, audit: at.audit ?? null, key: at.key || '', status: 'running', result: null, t: Date.now(), at: now() };
    aiJobs.set(id, job);
    call().then(async (r) => { await aiRecord(kind, u, r, at); job.result = shape(r); job.status = 'done'; try { await onDone(job.result); } catch (e) { console.error('ai done', e.code || e.message); } });
    for (const [k, j] of aiJobs) if (j.t < Date.now() - 3 * 3600e3) aiJobs.delete(k); // forget jobs after 3 hours
    return { status: 'running', job: id };
  }
  const aiJob = (kind, u, id) => { const j = aiJobs.get(id); if (!j || j.kind !== kind || j.user !== u.id) throw new HttpErr(404, 'Not found'); return j; };
  const aiShown = (j) => { if (j.status === 'running') return { status: 'running' }; const { meta, ...shown } = j.result || {}; return shown; }; // cost stays in the ledger

  // Risk engine input (fixadvice/risk/live INTERFACE.md, as on the CLEAR website): the audit point (our words) or the
  // regulation unit as the question, the shown regulation text (never WHO / PIC/S text), the auditor's status and words, the
  // plant types, and the names its privacy check keeps out of web searches.
  function riskInput(l, cfg, f, nm) {
    const clause = (it, text) => ({ ref: it.ref, text: text ?? it.text });
    let question = '', clauses = [];
    if (l.kind === 'point') { question = l.point.verify || l.point.question; clauses = l.point.clauses.map((c) => ITEM.get(c.item)).filter(Boolean).map((it) => clause(it)); }
    else if (l.kind === 'company') question = l.text;
    else { question = l.text; clauses = [clause(l.item)]; }
    const plant_types = cfg.plants.map((k) => String(DATA.plant_types[k] || k).split(' (')[0]);
    const evidence = [f.evidence_seen, f.condition && 'Condition agreed: ' + f.condition].filter(Boolean).join(' ');
    return { question, clauses, status: f.status.split(' ')[0], observation: f.observation, evidence, grade: f.grade, plant_types, names: nm };
  }
  // engine answer -> the page shape {status:'ok', overall, now:[text], risks:[{risk, level, mitigation, why, basis}]};
  // levels must be High / Medium / Low (set by the engine's code), else no suggestion
  function riskShape(r) {
    if (!r || r.status !== 'answered') return { status: 'unavailable', message: typeof r?.message === 'string' ? r.message.slice(0, 500) : 'No suggestion could be made for this point.' };
    const txt = (x) => (typeof x === 'string' ? x.trim() : '');
    const risks = (Array.isArray(r.risks) ? r.risks : []).slice(0, 12).map((x) => ({
      risk: txt(x.risk).slice(0, 1000), level: x.level,
      mitigation: (Array.isArray(x.actions) ? x.actions : []).map(txt).filter(Boolean).map((f) => '• ' + f).join('\n').slice(0, 4000),
      why: txt(x.reason).slice(0, 600), basis: txt(x.why).slice(0, 1500) })).filter((x) => x.risk);
    if (!risks.length || risks.some((x) => !RISK_LEVELS.includes(x.level))) return { status: 'unavailable', message: 'No suggestion could be made for this point.' };
    for (const x of risks) for (const k of ['why', 'basis']) if (!x[k]) delete x[k];
    const overall = RISK_LEVELS.includes(r.overall?.level) ? { level: r.overall.level, reason: txt(r.overall.reason).slice(0, 600) } : null;
    const nowList = (Array.isArray(r.do_now) ? r.do_now : []).map(txt).filter(Boolean).slice(0, 8).map((x) => x.slice(0, 600));
    return { status: 'ok', overall, now: nowList, risks };
  }
  // Audit Assistant (round 3): src/auto.js; the watcher finds running runs again after a restart
  const AUTO = autoAssistant({ sql, AI, aiPost, trail, DATA, auditLines, assigneeOf, stateOf, FLOW_SET: FLOW_ANSWERS.set, GRADES, NOT_MET, riskInput, riskShape, aiRecord, siteName: SITE, HttpErr });
  // part B (D59, D61): the External audit, Vendor audit and Gap assessment sections (src/external.js, vendor.js, gaps.js)
  const PART_B = { sql, links, HttpErr, ConnectionOff, readBody, str, aiOn, aiGate, aiStart, aiPost, riskShape, AI, siteName: SITE, productsHost: PHOST_B(),
    capaLink: (n) => (PHOST_B() ? `https://qms.${PHOST_B()}/#page=record&kind=capa&number=${encodeURIComponent(n)}` : ''), DATA, auditLines, assigneeOf, NOT_MET, AREA_NAMES, lineTitle: (l) => lineTitle(l) };
  function PHOST_B() { return /^[a-z0-9.-]+$/.test(deps.productsHost || '') ? deps.productsHost : ''; }
  const EXTERNAL = externalApi(PART_B), VENDOR = vendorApi(PART_B), GAPS = gapsApi(PART_B);
  if (deps.autoWatcher !== false) AUTO.startWatcher();
  // connected products' links + logos: https://<sub>.<PRODUCTS_HOST>/ (server.js: AUDIT_PRODUCTS_HOST, else this app's host minus "audit.")
  const PHOST = /^[a-z0-9.-]+$/.test(deps.productsHost || '') ? deps.productsHost : '';
  if (PHOST) SEC['Content-Security-Policy'] = SEC['Content-Security-Policy'].replace("img-src 'self' data:", `img-src 'self' data: https://${PHOST} https://*.${PHOST}`);

  // SOP finder: what it gets for an audit point + the observation, and the pool it searches
  const sopPayload = (pt, question, obs) => ({ question, observation: obs, verify: pt?.verify || '', evidence: pt?.evidence || [],
    clauses: (pt?.clauses || []).map((c) => ITEM.get(c.item)).filter(Boolean).map((it) => ({ ref: it.ref, text: it.text })) });
  let poolCache = null; // { at, pool, rows }
  // Only QMS documents with usable text make the plant pool (the same rule as sopdemo/plantpool/build.py: not just one
  // "0 Whole document" section, and at least 400 characters). None usable -> the configured pool (lead 10 Dec, round 2b).
  const SOP_MIN_CHARS = 400;
  function usableSops(rows) {
    const by = new Map(); for (const r of rows) { const d = by.get(r.number) || []; d.push(r); by.set(r.number, d); }
    const ok = new Set([...by].filter(([, secs]) => !(secs.length === 1 && String(secs[0].section_no) === '0')
      && secs.reduce((n, s) => n + (s.section_text || '').length, 0) >= SOP_MIN_CHARS).map(([n]) => n));
    return rows.filter((r) => ok.has(r.number));
  }
  async function sopPool() {
    if (poolCache && poolCache.at > Date.now() - AI.poolTtlMs) return poolCache;
    let rows = [];
    if (links?.linked('qms')) rows = usableSops(await links.documents()); // ConnectionOff -> 503 "Connection to QMS is off"
    if (rows.length) {
      const hash = crypto.createHash('sha256').update(JSON.stringify(rows)).digest('hex');
      poolCache = { at: Date.now(), pool: { kind: 'qms', hash, label: 'Plant SOPs (QMS)' }, rows };
    } else if (AI.sopPool) poolCache = { at: Date.now(), pool: { kind: 'named', name: AI.sopPool, label: AI.sopPoolLabel }, rows: null };
    else poolCache = { at: Date.now(), pool: null, rows: null };
    return poolCache;
  }
  async function sopFind(payload, pc) {
    let r = await aiPost(AI, '/sop', { ...payload, pool: pc.pool }, 10 * 60_000);
    // the bridge keeps the QMS pool by its hash; it asks for the documents only when it does not have them yet
    if (r?.status === 'need_pool' && pc.rows) r = await aiPost(AI, '/sop', { ...payload, pool: { ...pc.pool, rows: pc.rows } }, 30 * 60_000);
    if (r?.status === 'need_pool') r = { status: 'unavailable', message: 'The SOP finder is not available right now. Please try again later.' };
    return r;
  }
  async function sopJobFor(u, pt, question, obs, at, onDone) {
    const pc = await sopPool();
    if (!pc.pool) return { status: 'unavailable', message: 'There are no SOPs to search: QMS has no documents in force with text, and no other SOP library is set. Ask your administrator.' };
    await aiGate('sop', u);
    // which pool was searched: shown on the result ("Plant SOPs (QMS)" / "Sample SOPs") and written in the trail
    const shape = (r) => (r?.status === 'answered' ? { ...r, pool_label: pc.pool.label } : r);
    return aiStart('sop', u, at, () => sopFind(sopPayload(pt, question, obs), pc), shape, onDone);
  }

  // ---------- CAPAs to QMS (owner 14 Dec 2026) ----------
  // A CAPA = a decided point whose answer is Not / Partially / Conditionally compliant, with its risk rows (mitigation =
  // "Remediation / CAPA"). The final approver sends them (POST /capas): one capa_sends row per CAPA not sent yet (or whose
  // QMS CAPA was cancelled / its plan rejected), published in report.capa_request_v1; QMS files each once as a QCAPA. CLEAR
  // reads QMS's report.capa_v1 by the reference: accepted = QA approved the plan (in_progress, effectiveness_check, closed).
  // Rule change by the owner (1.28.61, 14 Dec 2026, replaces "only when every CAPA is accepted"): the approver approves or
  // rejects the closure as soon as every CAPA is SENT to QMS; the QMS status is information only. No CAPA = no wait. A
  // cancelled QMS CAPA can be sent again while the audit is open.
  const CAPA_ACCEPTED = new Set(['in_progress', 'effectiveness_check', 'closed']);
  const CAPA_RANK = { closed: 4, effectiveness_check: 4, in_progress: 4, open: 2, cancelled: 1 };
  const capaLines = (cfg, answers) => auditLines(DATA, cfg).filter((l) => NOT_MET.has(answers[l.key]?.a));
  const clauseRefs = (l) => (l.kind === 'point' ? [...new Set((l.point.clauses || []).map((c) => ITEM.get(c.item)?.ref).filter(Boolean))].join('; ')
    : l.item?.ref || '');
  // 1.28.61: a QMS CAPA number opens that CAPA in QMS (new tab): https://qms.<PRODUCTS_HOST>/#page=record&kind=capa&number=…
  // (QMS opens a record by its number from the address); no products host -> no link
  const capaLink = (n) => (PHOST ? `https://qms.${PHOST}/#page=record&kind=capa&number=${encodeURIComponent(n)}` : '');
  async function capaState(a, db = sql) {
    const lines = capaLines(a.config, a.answers || {}); const linked = !!links?.linked('qms');
    if (!lines.length) return { items: [], total: 0, accepted: 0, sent_count: 0, sendable: 0, all_accepted: true, all_sent: true, linked, off: '' };
    const sends = await db`select distinct on (line_key) line_key, ref, attempt, sent_at, sent_by from capa_sends where audit_id = ${a.id} order by line_key, attempt desc`;
    const by = new Map(sends.map((x) => [x.line_key, x]));
    let off = linked ? '' : 'QMS is not connected to CLEAR, so the CAPAs cannot be sent. Ask your administrator.';
    const qms = new Map();
    if (linked && sends.length) {
      try { for (const r of await links.capas(sends.map((x) => x.ref))) { const o = qms.get(r.source_ref); if (!o || (CAPA_RANK[r.status] || 0) >= (CAPA_RANK[o.status] || 0)) qms.set(r.source_ref, r); } }
      catch (e) { if (!(e instanceof ConnectionOff)) throw e; off = e.message; }
    }
    const items = lines.map((l) => {
      const v = a.answers[l.key]; const s = by.get(l.key); const q = s ? qms.get(s.ref) : null;
      const state = !s ? 'unsent' : off ? 'unknown' : !q ? 'waiting' : CAPA_ACCEPTED.has(q.status) ? 'accepted' : q.status === 'cancelled' ? 'cancelled' : 'open';
      return { key: l.key, area: l.area, title: lineTitle(l), a: v.a, grade: v.grade || '', state, ref: s?.ref || '', sent_at: s ? iso(s.sent_at) : null, sent_by: s?.sent_by || '',
        qms_number: q?.capa_number || '', qms_status: q?.status_text || '', qms_link: q?.capa_number ? capaLink(q.capa_number) : '' };
    });
    const accepted = items.filter((i) => i.state === 'accepted').length; const sentCount = items.filter((i) => i.state !== 'unsent').length;
    return { items, total: items.length, accepted, sent_count: sentCount, sendable: off ? 0 : items.filter((i) => i.state === 'unsent' || i.state === 'cancelled').length,
      all_accepted: accepted === items.length, all_sent: sentCount === items.length, linked, off };
  }
  const capaBlock = (cs) => `Send all CAPAs to QMS first (${cs.sent_count} of ${cs.total} sent). Then you can approve or reject the closure.`
    + (cs.off ? ' ' + cs.off : '');

  // One internal-audit route. ctx: { db (sql or the transaction holding the audit row lock), m, sub, subId, tail, a, u, b, url }.
  // Returns a JSON body (200) or a function(res) that writes the reply.
  async function flowRoute({ db, m, sub, subId, tail, a, u, b, url }) {
    const cfg = a.config; const flow = a.flow; const answers = a.answers || {}; const open = a.status === 'open';
    if (tail && sub !== '/runs') throw new HttpErr(404, 'Not found');
    if (!canSeeContent(u) && CONTENT_SUBS.has(sub)) throw new HttpErr(403, 'The lead auditor assigns people; the audit content is not shown to this role.');
    // viewer (audit.view): GET only, the closing summary, the report (audit page data for the print page), exports and
    // Audit Assistant reports of a CLOSED audit (mineAudit); no trail, files or actions
    if (u.role === 'viewer' && (m !== 'GET' || !VIEWER_SUBS.has(sub))) throw new HttpErr(403, 'Read only: you see the closing summary, report and exports of closed audits.');
    const full = u.role === 'qa' || u.role === 'approver' || u.role === 'viewer';
    // owner 14 Dec 2026: an auditor (audit team) sees the status and reports of HIS OWN Audit Assistant runs (his points only)
    const ownRuns = u.role === 'member' && (sub === '/auto' || sub === '/runs');
    if (!full && !ownRuns && FULL_SUBS.has(sub) && m === 'GET') throw new HttpErr(403, 'Only the HoD and the final approver can see this.');
    const hodOpen = u.role === 'qa' && open;
    if (hodOpen && HOD_OPEN_DENY.has(sub)) throw new HttpErr(403, 'The HoD sees the audit answers, trail and exports after the audit is closed.');
    const mine = () => ownKeys(u, flow, answers, cfg, open);
    let ver0; const vers = async () => (ver0 === undefined ? (ver0 = await verifiersNow()) : ver0);
    const gapsOf = async (fl) => assignGaps(fl, auditLines(DATA, cfg), answers, await vers()).map((x) => ({ area: x.area, verify: x.verify.length, reverify: x.reverify.length }));
    const save = (patch = {}) => db`update audits set answers = ${sql.json(answers)}, flow = ${sql.json(patch.flow || flow)}, status = ${patch.status || a.status},
      updated = now(), updated_by = ${u.login} where id = ${a.id}`;
    const lineOf = (key) => { const l = auditLines(DATA, cfg).find((x) => x.key === key); if (!l) throw new HttpErr(404, 'Unknown line'); return l; };
    const pname = Object.fromEntries(FLOW_NAMES(flow).map((x) => [x.id, x.name]));
    if (m === 'GET') {
      if (sub === '/trail') { const rows = await trailRows(a.id); if (full) return rows; const k = mine(); return rows.filter((t) => k.has(t.line_key)); }
      if (sub === '/export.xlsx') return exportXlsx(a, cfg, answers, u, { flow, trail: await trailRows(a.id), names: pname });
      if (sub === '/export.pdf') return pdfReply(await pdfOf(a, { config: cfg, answers, header: a.header || {}, flow, people: pname, trail: await trailRows(a.id) }, u), a);
      if (sub === '') {
        const lo = a.status === 'closed' ? (await leftOutAudits(sql, [a.id])).get(a.id) || null : null; // D62
        const base = { ...a, departments: await depts(), sites: [a.site || u.company].filter(Boolean), planned: !isStarted(flow), left_out: lo };
        if (!canSeeContent(u)) return { ...base, answers: {}, flow, files: [], lead_view: true, ...(await peopleFor(u, flow)), gaps: await gapsOf(flow) };
        if (hodOpen) return { ...base, answers: {}, flow: { areas: flow.areas || {}, lines: {}, names: flow.names || {}, ...(flow.lead ? { lead: flow.lead } : {}) }, files: [], hod_view: true,
          ...(await peopleFor(u, flow)), gaps: await gapsOf(flow), progress: areaProgress(auditLines(DATA, cfg), answers) };
        if (!full) { const k = mine(); return { ...base, answers: Object.fromEntries(Object.entries(answers).filter(([x]) => k.has(x))), flow,
          files: (await filesOf(a.id)).filter((f) => k.has(f.key)), ...(await peopleFor(u, flow)), member_view: true, own_keys: [...k] }; }
        return { ...base, answers, flow, files: u.role === 'viewer' ? [] : await filesOf(a.id), ...(await peopleFor(u, flow)), gaps: await gapsOf(flow), ...(u.role === 'viewer' ? { viewer: true } : {}) };
      }
      if (sub === '/auto') return AUTO.status(a, ownRuns ? u.id : null);
      if (sub === '/capas') return capaState(a);
      if (sub === '/runs') {
        const one = (r) => ({ id: Number(r.id), started: iso(r.started), finished: iso(r.finished), by: r.by_name, status: r.status, card_set: r.card_set, rule_version: r.rule_version,
          period: `${day(r.period_from)} to ${day(r.period_to)}`, counts: r.counts || {}, drafted: r.drafted, skipped: r.skipped, risk_done: r.risk_done, message: r.message,
          source: r.source === 'cli' ? 'command line' : 'web', period_from: day(r.period_from), period_to: day(r.period_to) });
        // every point of the run (the whole audit, or an auditor's own points), also in runs stored before round 3c (points
        // with no automated check were left out); an auditor gets only his own runs, and in them only his own points
        const k = ownRuns ? mine() : null;
        const whole = (r) => { if (!['risks', 'done'].includes(r.status)) return r;
          const lines = new Map([...AUTO.runLines(r, cfg)].filter(([key]) => !k || k.has(key)));
          return { ...r, ...runReport(allPoints((r.findings || []).filter((f) => lines.has(f.key)), lines, /^Not finished/.test(r.message || ''))) }; };
        if (!subId) return (ownRuns ? await sql`select * from auto_runs where audit_id = ${a.id} and by_id = ${u.id} order by id desc`
          : await sql`select * from auto_runs where audit_id = ${a.id} order by id desc`).map(whole).map(one);
        const [r0] = await sql`select * from auto_runs where id = ${+subId} and audit_id = ${a.id}`; if (!r0 || (ownRuns && r0.by_id !== u.id)) throw new HttpErr(404, 'Report not found');
        const r = whole(r0); const findings = r.findings || [];
        for (const f of findings) { const au = answers[f.key]?.auto; if (au?.sug && au.at >= iso(r.started) && (!r.finished || au.at <= iso(r.finished))) f.sug = au.sug; }
        if (tail) return runXlsx(a, one(r), findings, u);
        return { ...one(r), findings, report: r.report || '', audit: { name: a.name, site: a.site || '', audit_date: a.audit_date || '' } };
      }
      if (sub === '/closing') {
        const lines = auditLines(DATA, cfg);
        const counts = Object.fromEntries([...FLOW_ANSWERS.set, 'Not answered'].map((k) => [k, 0]));
        for (const l of lines) counts[answers[l.key]?.a || 'Not answered']++;
        const decided = lines.filter((l) => stateOf(answers[l.key]) === 'reverified').length;
        if (hodOpen) return { total: lines.length, decided, ready: decided === lines.length && open, status: a.status, gaps: await gapsOf(flow), hod_view: true, approver: await hasApprover() };
        const not_met = lines.filter((l) => NOT_MET.has(answers[l.key]?.a)).sort((x, y) => FLOW_ANSWERS.set.indexOf(answers[y.key].a) - FLOW_ANSWERS.set.indexOf(answers[x.key].a)).map((l) => {
          const v = answers[l.key]; const g = assigneeOf(flow, l);
          return { key: l.key, area: l.area, title: lineTitle(l), a: v.a, cond: v.cond || '', ev: v.ev || '', note: v.note || '', grade: v.grade || '', risks: v.risks || [], state: stateOf(v),
            ans: v.ans || null, ver: v.ver || null, rev: v.rev || null, auditor: pname[g.answerer] || '', auditor_dept: g.dept, verifier: pname[g.verifier] || '', verifier_dept: g.vdept,
            reverifier: pname[g.reverifier] || '', reverifier_dept: g.rdept };
        });
        return { total: lines.length, counts, decided, ready: decided === lines.length && open, status: a.status, not_met, gaps: open ? await gapsOf(flow) : [],
          left_out: open ? null : (await leftOutAudits(sql, [a.id])).get(a.id) || null }; // D62
      }
      if (sub === '/files' && subId) {
        const [f] = await sql`select * from attachments where id = ${+subId} and audit_id = ${a.id} and removed_at is null`;
        if (!f || (!full && !mine().has(f.line_key))) throw new HttpErr(404, 'File not found');
        return (res) => {
          const ext = path.extname(f.name).slice(1).toLowerCase(); const ascii = f.name.replace(/[^A-Za-z0-9 _.-]/g, '_');
          res.writeHead(200, { 'X-Content-Type-Options': 'nosniff', 'Referrer-Policy': 'same-origin', 'X-Frame-Options': 'DENY', 'Content-Security-Policy': "default-src 'none'; sandbox",
            'Content-Type': FILE_TYPES[ext] || 'application/octet-stream', 'Content-Disposition': `attachment; filename="${ascii}"; filename*=UTF-8''${encodeURIComponent(f.name)}`,
            'Cache-Control': 'private, no-store', 'Content-Length': f.content.length });
          res.end(f.content);
        };
      }
      throw new HttpErr(404, 'Not found');
    }
    // ----- writes (the caller holds the audit row lock) -----
    if (sub === '/files') {
      if (m === 'POST' && !subId) {
        const l = lineOf(url.searchParams.get('key') || '');
        const no = flowCan('answer', { user: u, open, v: answers[l.key] || {}, asg: assigneeOf(flow, l) }); if (no) throw new HttpErr(403, no);
        if (!has(u, 'audit.audit.perform')) throw new HttpErr(403, 'You have no right to answer audit points.');
        const name = str(url.searchParams.get('name') || '', 120).replace(/[\\/\u0000-\u001f]/g, '_'); const ext = path.extname(name).slice(1).toLowerCase();
        if (!name || !FILE_TYPES[ext]) throw new HttpErr(400, 'File type not allowed. Use PDF, a picture (PNG / JPG), Word, Excel, CSV or text.');
        const buf = b; if (!buf.length) throw new HttpErr(400, 'Empty file');
        const [r] = await db`insert into attachments (audit_id, line_key, name, size, sha256, content, added_by_id, added_by)
          values (${a.id}, ${l.key}, ${name}, ${buf.length}, ${crypto.createHash('sha256').update(buf).digest('hex')}, ${buf}, ${u.id}, ${u.name}) returning id`;
        await trail(db, u, a.id, l.key, 'attachment added', '', '', { file: name, size: buf.length });
        return { ok: true, id: Number(r.id) };
      }
      if (m === 'DELETE' && subId) {
        const [f] = await db`select id, line_key, name from attachments where id = ${+subId} and audit_id = ${a.id} and removed_at is null`; if (!f) throw new HttpErr(404, 'File not found');
        const l = lineOf(f.line_key); const no = flowCan('answer', { user: u, open, v: answers[l.key] || {}, asg: assigneeOf(flow, l) }); if (no) throw new HttpErr(403, no);
        await db`update attachments set removed_at = now(), removed_by = ${u.name} where id = ${f.id}`; // soft: the file stays for the record
        await trail(db, u, a.id, l.key, 'attachment removed', '', '', { file: f.name }); return { ok: true };
      }
      throw new HttpErr(405, 'Method not allowed');
    }
    if (sub === '' && m === 'PUT') { // header fields only; answers go through /line, status through /close and /reopen
      // the HoD: name, date and the lead auditor (owner 13 Dec: picking / changing the lead is all he does on the team)
      qaOnly(u, 'Only the HoD can change the audit details.'); if (!open) throw new HttpErr(409, 'This audit is not open.');
      const before = { name: a.name, auditor: a.auditor, audit_date: a.audit_date };
      // owner 14 Dec 2026: the lead auditor is mandatory: he can be changed, never cleared; an older audit without one gets one first
      if (b.lead === '' || b.lead === null || (b.lead === undefined && !flow.lead)) throw new HttpErr(400, flow.lead ? 'The audit needs a lead auditor: choose another one instead of none.' : 'Lead auditor missing: choose one.');
      let lead = null;
      if (b.lead !== undefined && b.lead !== flow.lead) { const p = (await personCheck([b.lead], 'audit-lead')).get(b.lead); lead = { id: p.id, name: p.name }; }
      const after = { name: str(b.name, 200) || a.name, auditor: lead ? lead.name : a.auditor, audit_date: b.audit_date !== undefined ? str(b.audit_date, 20) : a.audit_date };
      const changed = Object.keys(after).filter((k) => (after[k] || '') !== (before[k] || ''));
      if (!changed.length && !lead) return { ok: true, updated: iso(a.updated) };
      if (lead) { flow.lead = lead.id; flow.names = { ...(flow.names || {}), [lead.id]: lead.name }; }
      await db`update audits set name = ${after.name}, auditor = ${after.auditor}, audit_date = ${after.audit_date}, flow = ${sql.json(flow)}, updated = now(), updated_by = ${u.login} where id = ${a.id}`;
      await trail(db, u, a.id, '', 'details changed', '', '', Object.fromEntries(changed.map((k) => [k === 'auditor' ? 'lead auditor' : k, { from: before[k] || '', to: after[k] }])));
      return { ok: true, updated: now() };
    }
    if (sub === '' && m === 'DELETE') return withdraw(db, a, u, b);
    if (m !== 'POST') throw new HttpErr(405, 'Method not allowed');
    // AI parts (round 2): only the audit team member who may answer the point now (round 1 access rules), with the
    // auditor right; each feature off unless switched on (src/ai.js)
    if (sub === '/sop') {
      const l = auditLines(DATA, cfg).find((x) => x.key === str(b.key, 120));
      if (!l || l.kind !== 'point') throw new HttpErr(400, 'Choose an audit point of this audit.');
      if (u.role === 'qa' || u.role === 'lead' || flowCan('answer', { user: u, open, v: answers[l.key], asg: assigneeOf(flow, l) })) throw new HttpErr(403, 'Only the audit team member who may answer this point can pull its SOPs.');
      if (!has(u, 'audit.audit.perform')) throw new HttpErr(403, 'You have no right to answer audit points.');
      if (!aiOn('sop')) return { status: 'unavailable', message: 'The SOP finder is not switched on.' };
      const obs = str(b.observation, 3000);
      if (obs.length < 20) throw new HttpErr(400, 'Write the observation first (at least one sentence): the SOP finder needs it.');
      // the server never sets the status; the trail gets "SOP check: <verdict> (<label>)" with no text
      return sopJobFor(u, l.point, l.point.question, obs, { audit: a.id, key: l.key }, async (r) => {
        if (r.status === 'answered') await trail(sql, u, a.id, l.key, `SOP check: ${str(r.verdict, 20) || '?'} (${str(r.pool_label || r.label, 80) || 'SOP library'})`, '', '', {});
      });
    }
    if (sub === '/risk') { // a risk + fix suggestion for one not-met line, by whoever may answer it
      const l = auditLines(DATA, cfg).find((x) => x.key === b.key); if (!l) throw new HttpErr(404, 'Unknown line');
      const no = flowCan('answer', { user: u, open, v: answers[l.key] || {}, asg: assigneeOf(flow, l) }); if (no) throw new HttpErr(403, no);
      if (!has(u, 'audit.audit.perform')) throw new HttpErr(403, 'You have no right to answer audit points.');
      if (!aiOn('risk')) return { status: 'unavailable', message: 'Risk and fix suggestions are not switched on.' };
      const status = NOT_MET.has(b.a) ? b.a : ''; if (!status) throw new HttpErr(400, 'Suggestions are for Not / Partially / Conditionally compliant points.');
      const obs = str(b.note, 3000), ev = str(b.ev, 3000), cond = str(b.cond, 2000);
      if (obs.length < 20) throw new HttpErr(400, 'First write the observation (at least a sentence): the suggestion is built from it.');
      await aiGate('risk', u);
      // the privacy check keeps these out of the engine's web searches (never sent to the model)
      const nm = [...new Set([SITE, a.site, a.auditor, a.name, u.name, ...Object.values(flow.names || {})].filter((x) => typeof x === 'string' && x.trim()))];
      const input = riskInput(l, cfg, { status, condition: cond, observation: obs, evidence_seen: ev, grade: GRADES.includes(b.grade) ? b.grade : '' }, nm);
      return aiStart('risk', u, { audit: a.id, key: l.key }, () => aiPost(AI, '/risk', input, 20 * 60_000), riskShape);
    }
    if (sub === '/auto') {
      // the HoD: the whole audit (as before). Owner 14 Dec 2026: the AUDITOR of points in a started audit: only his points
      // (area assignment + single-point overrides); drafts only on his unanswered points. Verifiers do not run it.
      let scope = null;
      if (u.role !== 'qa') {
        const no = 'Only the HoD, or the auditor of audit points (on his own points), can run the Audit Assistant.';
        if (u.role !== 'member' || !has(u, 'audit.audit.perform') || !isStarted(flow)) throw new HttpErr(403, no);
        const all = auditLines(DATA, cfg);
        scope = all.filter((l) => l.kind === 'point' && assigneeOf(flow, l, all).answerer === u.id).map((l) => l.key);
        if (!scope.length) throw new HttpErr(403, no);
      }
      if (!AUTO.on()) return { status: 'unavailable', message: 'The Audit Assistant is not switched on yet.' };
      if (!open) throw new HttpErr(409, 'This audit is not open.');
      if (modeOf(cfg) !== 'points') throw new HttpErr(400, 'The Audit Assistant works on audit-point checklists.');
      return AUTO.start(db, a, u, b, scope);
    }
    if (sub === '/assign') {
      // owner 13 Dec 2026: only the lead auditor of this audit assigns (areas and single points), before and after the start
      if (!canAssign(u, flow)) throw new HttpErr(403, 'Only the lead auditor of this audit can assign its team.');
      if (!open) throw new HttpErr(409, 'This audit is not open.');
      const nf = { ...flow, ...(await cleanAssign({ areas: b.areas, lines: b.lines }, cfg, await depts(), flow)) };
      const diff = {}; const nm = nf.names || {};
      const desc = (e) => [e.answerer && 'auditor ' + nm[e.answerer] + (e.dept ? ` (${e.dept})` : ''), !e.answerer && e.dept, e.verifier && 'verifier ' + nm[e.verifier], e.vdept && 'verifier dept ' + e.vdept,
        e.reverifier && 're-verifier ' + nm[e.reverifier], e.rdept && 're-verifier dept ' + e.rdept].filter(Boolean).join(', ');
      for (const part of ['areas', 'lines']) for (const k of new Set([...Object.keys(flow[part] || {}), ...Object.keys(nf[part])])) {
        const x = desc(flow[part]?.[k] || {}), y = desc(nf[part][k] || {}); if (x !== y) diff[part === 'areas' ? AREA_NAMES[k] || k : 'line ' + k] = { from: x, to: y };
      }
      await save({ flow: nf }); if (Object.keys(diff).length) await trail(db, u, a.id, '', 'assigned', '', '', diff);
      const g0 = await gapsOf(flow), g1 = await gapsOf(nf); const an = (k) => g1.filter((x) => x[k]).map((x) => AREA_NAMES[x.area] || x.area);
      if (g1.length && JSON.stringify(g1) !== JSON.stringify(g0)) await trail(db, u, a.id, '', 'assigned with gaps', '', '', { 'areas lacking re-verifier': an('reverify').join(', '), 'areas lacking verifier': an('verify').join(', ') });
      return { ok: true, flow: nf, gaps: g1 };
    }
    if (sub === '/start') { // owner 13 Dec 2026: the lead auditor of this audit starts it once he has assigned the team
      if (!canAssign(u, flow)) throw new HttpErr(403, 'Only the lead auditor of this audit can start it.');
      if (!open) throw new HttpErr(409, 'This audit is not open.');
      if (isStarted(flow)) throw new HttpErr(409, 'This audit has already started.');
      const lines = auditLines(DATA, cfg); const none = lines.filter((l) => !assigneeOf(flow, l).answerer).length;
      if (none === lines.length) throw new HttpErr(400, 'Assign the team first: no point has an auditor yet.');
      const { planned, ...rest } = flow; const nf = { ...rest, started: who(u) };
      await save({ flow: nf }); const g = await gapsOf(nf);
      await trail(db, u, a.id, '', 'audit started', 'not started', 'open', { 'started by': u.name, ...(none ? { 'points without an auditor': none } : {}),
        ...(g.length ? { 'areas with gaps': g.map((x) => AREA_NAMES[x.area] || x.area).join(', ') } : {}) });
      return { ok: true, flow: nf, gaps: g };
    }
    if (sub === '/line') {
      const l = lineOf(b.key);
      const v = answers[l.key] || {}; const from = stateOf(v); const asg = assigneeOf(flow, l, auditLines(DATA, cfg));
      const act = ['answer', 'verify', 'reverify', 'return'].includes(b.action) ? b.action : '';
      const no = act ? flowCan(act, { user: u, open, v, asg }) : 'Unknown action.'; if (no) throw new HttpErr(403, no);
      // the right for the step itself (core may have taken it away after the assignment)
      if (act === 'answer' && !has(u, 'audit.audit.perform')) throw new HttpErr(403, 'You have no right to answer audit points.');
      if (act !== 'answer' && !has(u, 'audit.audit.verify')) throw new HttpErr(403, 'You have no right to verify audit points.');
      let nv, detail;
      const rdOf = (accept) => { try { return cleanRiskDecisions(b.rd, (v.risks || []).length, accept); } catch (e) { throw new HttpErr(400, e.message); } };
      if (act === 'answer') {
        // a fresh AI suggestion (a finished job of this person, audit and line) replaces the one kept on the line; the auditor's
        // rows are compared with it (confirmed / changed / removed / own rows) and that goes into the trail
        const j = typeof b.sug === 'string' ? aiJobs.get(b.sug) : null;
        const fresh = j && j.kind === 'risk' && j.user === u.id && j.audit === a.id && j.key === l.key && j.result?.status === 'ok' ? { risks: j.result.risks, overall: j.result.overall, now: j.result.now, at: j.at } : null;
        const sug = fresh || v.sug || v.auto?.sug || null;
        const x = cleanFlowAnswer(b, sug?.risks); nv = { ...x, st: 'answered', ans: who(u), ...(v.auto ? { auto: v.auto } : {}) };
        if (sug && x.risks?.some((r) => r.si != null)) nv.sug = sug;
        detail = { status: { from: v.a || '', to: x.a }, ...(x.cond ? { condition: x.cond } : {}), ...(x.grade ? { grade: x.grade } : {}), ...(x.risks ? { risks: x.risks.map((r) => r.level).join(', ') } : {}) };
        if (sug && (fresh || x.risks?.some((r) => r.si != null))) Object.assign(detail, { 'risk suggestion': fresh ? 'new' : 'kept' }, riskReview(x.risks || [], sug.risks));
      } else if (act === 'verify' || act === 'reverify') {
        const rd = rdOf(true); const c = str(b.comment, 2000); const sign = { ...who(u), ...(c ? { c } : {}), ...(rd.length ? { rd } : {}) };
        nv = act === 'verify' ? { ...v, st: 'verified', ver: sign } : { ...v, st: 'reverified', rev: sign }; if (act === 'verify') delete nv.back;
        detail = { ...(c ? { comment: c } : {}), ...(rd.length ? { 'risk rows': rdText(rd) } : {}) };
      } else {
        const reason = str(b.reason, 2000); if (!reason) throw new HttpErr(400, 'Write why it is rejected (sent back).');
        const rd = rdOf(false);
        nv = { ...v, st: 'returned', back: { reason, step: from === 'answered' ? 'verify' : 're-verify', ...(rd.length ? { rd } : {}), ...who(u) } }; delete nv.ver; delete nv.rev;
        detail = { reason, ...(rd.length ? { 'risk rows': rdText(rd) } : {}) };
      }
      for (const k of Object.keys(nv)) if (nv[k] === '' || nv[k] == null) delete nv[k];
      answers[l.key] = nv; await save();
      await trail(db, u, a.id, l.key, { answer: 'answered', verify: 'verified', reverify: 're-verified', return: 'sent back' }[act], from, nv.st, detail);
      return { ok: true, v: nv };
    }
    if (sub === '/capas') { // owner 14 Dec 2026: "Send all CAPAs to QMS", by the final approver; only unsent ones go
      if (!canClose(u)) throw new HttpErr(403, 'Only the final approver sends the CAPAs to QMS.'); if (!open) throw new HttpErr(409, 'This audit is not open.');
      const lines = auditLines(DATA, cfg); const notDone = lines.filter((l) => stateOf(answers[l.key]) !== 'reverified').length;
      if (notDone) throw new HttpErr(400, `${notDone} of ${lines.length} points are not decided yet (not re-verified). The CAPAs go to QMS when every point is decided.`);
      const cs = await capaState(a, db);
      if (cs.total && cs.off) throw new HttpErr(503, cs.off);
      const todo = cs.items.filter((i) => i.state === 'unsent' || i.state === 'cancelled');
      if (!todo.length) return { ok: true, sent: 0, ...cs };
      const [{ n: n0 }] = await db`select count(*)::int as n from capa_sends where audit_id = ${a.id}`; let n = n0;
      const prev = new Map((await db`select line_key, max(attempt)::int as m from capa_sends where audit_id = ${a.id} group by line_key`).map((r) => [r.line_key, r.m]));
      const url = PHOST ? `https://audit.${PHOST}/#/audit/${a.id}` : '';
      for (const i of todo) {
        const l = lineOf(i.key); const v = answers[l.key]; const ref = `CLEAR-${a.id}-${++n}`;
        const risks = (v.risks || []).map((r) => ({ risk: r.risk || '', level: r.level || '', mitigation: r.mitigation || '' }));
        await db`insert into capa_sends (audit_id, line_key, attempt, ref, audit_name, site, audit_url, point_title, area, finding, grade, condition, observation, evidence, risks, clauses, sent_by_id, sent_by)
          values (${a.id}, ${l.key}, ${(prev.get(l.key) || 0) + 1}, ${ref}, ${a.name}, ${a.site || SITE}, ${url}, ${lineTitle(l).slice(0, 2000)}, ${AREA_NAMES[l.area] || l.area || ''}, ${v.a},
            ${v.grade || ''}, ${v.cond || ''}, ${v.note || ''}, ${v.ev || ''}, ${sql.json(risks)}, ${clauseRefs(l)}, ${u.id}, ${u.name})`;
        await trail(db, u, a.id, l.key, 'CAPA sent to QMS', '', '', { reference: ref, ...(i.state === 'cancelled' ? { 'sent again': `QMS ${i.qms_number || 'CAPA'} was ${i.qms_status || 'cancelled'}` } : {}) });
      }
      return { ok: true, sent: todo.length, ...(await capaState(a, db)) };
    }
    if (sub === '/close') { // final approval (slide 8; lead 10 Dec): ONLY the final approver; approve needs every point decided
      if (!canClose(u)) throw new HttpErr(403, 'Only the final approver can approve and close the audit.'); if (!open) throw new HttpErr(409, 'This audit is not open.');
      // owner 14 Dec 2026, rule changed by the owner in 1.28.61: approve AND reject once every CAPA of the audit is SENT to
      // QMS (none = no wait); QMS filing / QA acceptance is not waited for
      const capaGate = async () => { const cs = await capaState(a, db); if (!cs.all_sent) throw new HttpErr(409, capaBlock(cs)); };
      const comment = str(b.comment, 2000) || str(b.reason, 2000);
      if (b.decision === 'reject') {
        if (!comment) throw new HttpErr(400, 'Write why the closure is rejected.');
        await capaGate();
        await trail(db, u, a.id, '', 'closure rejected', 'open', 'open', { comment }); return { ok: true };
      }
      const lines = auditLines(DATA, cfg); const notDone = lines.filter((l) => stateOf(answers[l.key]) !== 'reverified').length;
      if (notDone) throw new HttpErr(400, `${notDone} of ${lines.length} points are not decided yet (not re-verified). Every point must be decided before closing.`);
      await capaGate();
      await save({ status: 'closed' }); await trail(db, u, a.id, '', 'audit closed', 'open', 'closed', { 'approved by': u.name, ...(comment ? { comment } : {}) });
      return { ok: true };
    }
    if (sub === '/leaveout') { // D62: the HoD leaves a CLOSED audit out of the reports (e.g. a test audit), with a reason; or includes it again
      qaOnly(u, 'Only the HoD can leave an audit out of the reports.'); if (a.status !== 'closed') throw new HttpErr(409, 'Only a closed audit can be left out of the reports.');
      const reason = str(b.reason, 1000); const out = b.leave_out !== false;
      if (!reason) throw new HttpErr(400, out ? 'Write why this audit is left out of the reports.' : 'Write why this audit is included in the reports again.');
      const now = (await leftOutAudits(db, [a.id])).has(a.id);
      if (out === now) throw new HttpErr(409, now ? 'Already left out of the reports.' : 'Already included in the reports.');
      await trail(db, u, a.id, '', out ? LEFT_OUT : INCLUDED, '', '', { reason });
      return { ok: true, left_out: out };
    }
    if (sub === '/reopen') {
      qaOnly(u, 'Only the HoD can re-open the audit.'); if (a.status !== 'closed') throw new HttpErr(409, a.status === 'open' ? 'Already open.' : 'A withdrawn audit stays as it was.');
      const reason = str(b.reason, 2000); if (!reason) throw new HttpErr(400, 'Write why the audit is re-opened.');
      await save({ status: 'open' }); await trail(db, u, a.id, '', 'audit re-opened', 'closed', 'open', { reason });
      return { ok: true };
    }
    throw new HttpErr(404, 'Not found');
  }
  // MED-11 (PL-06): an audit is never deleted. The HoD withdraws an OPEN audit with a reason; it is kept (status withdrawn).
  async function withdraw(db, a, u, b) {
    qaOnly(u, 'Only the HoD can withdraw an audit.');
    const reason = str(b.reason, 500);
    if (!reason) throw new HttpErr(400, 'Give the reason for withdrawing this audit.');
    if (a.status !== 'open') throw new HttpErr(409, a.status === 'closed' ? 'This audit is closed. A closed audit cannot be withdrawn.' : 'This audit was already withdrawn.');
    await db`update audits set status = 'withdrawn', withdrawn_reason = ${reason}, updated = now(), updated_by = ${u.login} where id = ${a.id} and status = 'open'`;
    await trail(db, u, a.id, '', a.flow ? 'audit withdrawn' : 'audit.withdraw', 'open', 'withdrawn', { name: a.name, reason });
    return { ok: true };
  }

  // ---------- one-person audits (before round 1; flow null): the HoD only ----------
  async function oneRoute({ db, m, sub, a, u, b }) {
    const cfg = a.config;
    if (sub && !sub.startsWith('/export')) throw new HttpErr(400, 'This audit does not use the internal audit flow.');
    if (sub === '/export.pdf' && m === 'GET') return pdfReply(await pdfOf(a, {}, u), a);
    if (sub && m === 'GET') return exportXlsx(a, cfg, a.answers, u);
    if (m === 'GET') return a;
    if (m === 'PUT') {
      if (a.status === 'withdrawn') throw new HttpErr(409, 'This audit was withdrawn. It is kept as it was and cannot be changed.');
      const status = ['open', 'closed'].includes(b.status) ? b.status : a.status;
      if (a.status === 'closed' && status !== 'open') throw new HttpErr(409, 'This audit is closed. Re-open it to change answers.');
      const answers = b.answers ? await cleanAnswers(b.answers, cfg, a.answers) : a.answers;
      const header = b.header ? await cleanHeader(b.header, a.header) : a.header;
      const next = { name: str(b.name, 200) || a.name, auditor: b.header ? names(header.auditors) : a.auditor, audit_date: b.audit_date !== undefined ? str(b.audit_date, 20) : a.audit_date };
      const [r] = await db`update audits set name = ${next.name}, auditor = ${next.auditor}, audit_date = ${next.audit_date}, status = ${status},
        header = ${sql.json(header)}, answers = ${sql.json(answers)}, updated = now(), updated_by = ${u.login} where id = ${a.id} returning updated`;
      const diff = changes(a.answers, answers);
      if (status !== a.status) await trail(db, u, a.id, '', status === 'closed' ? 'audit.close' : 'audit.reopen', a.status, status);
      if (Object.keys(diff).length) await trail(db, u, a.id, '', 'audit.answers', '', '', diff);
      if (JSON.stringify(header) !== JSON.stringify(a.header) || next.name !== a.name || next.audit_date !== a.audit_date)
        await trail(db, u, a.id, '', 'audit.header', '', '', { name: next.name, audit_date: next.audit_date, header });
      return { ok: true, updated: iso(r.updated), header, answers };
    }
    if (m === 'DELETE') return withdraw(db, a, u, b);
    throw new HttpErr(405, 'Method not allowed');
  }

  // ---------- routes ----------
  const PAGE_API = [[/^\/api\/templates(\/|$)/, 'templates'], [/^\/api\/schedule(\/|$)/, 'schedule'], [/^\/api\/quals(\/|$)/, 'quals'], [/^\/api\/team(\/|$)/, 'team'], [/^\/api\/ask$/, 'ask'], [/^\/api\/fix(\/|$)/, 'fix'], [/^\/api\/sops(\/|$)/, 'soplib'], [/^\/api\/sop$/, 'soplib']];
  async function api(req, res, url) {
    const p = url.pathname; const m = req.method;
    if (p === '/api/health' && m === 'GET') {
      try { await store.health(); return send(res, 200, { status: 'ok', version: VERSION, mode: 'platform', db: 'ok', serverTime: new Date().toISOString(), ...(deps.simulated ? { simulated: true } : {}) }); }
      catch { return send(res, 503, { status: 'error', version: VERSION, db: 'unreachable' }); }
    }
    if (m !== 'GET' && req.headers['x-requested-with'] !== 'mac') throw new HttpErr(403, 'Bad request origin');
    if (p === '/api/login' && m === 'POST') throw new HttpErr(404, 'Sign in through Medhanta: /login');
    if (p === '/api/logout' && m === 'POST') {
      const t = cookies(req).mac_s; let logoutUrl = null;
      if (t && t.length <= 100) {
        const s = await store.deleteSession(sha(t));
        logoutUrl = signOn.logoutUrl(s?.idToken ?? null); if (s) await store.trail({ id: s.userId, name: '' }, 'logout', 'user', s.userId);
      }
      return send(res, 200, { ok: true, logoutUrl }, { 'Set-Cookie': `mac_s=; HttpOnly; SameSite=Lax; Path=/; Max-Age=0${secureFlag()}` });
    }
    const u = await user(req);
    if (!u) throw new HttpErr(401, 'Please log in');
    for (const [re, pg] of PAGE_API) if (re.test(p) && !canUse(u, pg)) throw new HttpErr(403, 'This is not part of your role.');
    if (p === '/api/me') {
      return send(res, 200, { id: u.id, role: u.role, dept: '', email: u.login, login: u.login, name: u.name, company: u.company, pages: pagesOf(u),
        ask: aiOn('ask') && canUse(u, 'ask'), fix: aiOn('fix') && canUse(u, 'fix'), risk: aiOn('risk'), auto: AUTO.on(), sop: aiOn('sop'), data_version: DATA.version, mode: 'platform', permissions: u.permissions,
        links: links ? links.status() : { identity: false, master_data: false }, sections: sectionRights(u),
        // D64: the DataFlow diagram links each pull to its source page (the platform's product host; none when sold alone) and shows the TIDE link
        products_host: PHOST, tide_linked: !!deps.tide?.linked });
    }
    if (p === '/api/password' && m === 'POST') throw new HttpErr(404, 'Passwords are managed in Medhanta.');
    // pickers (one-person audits of the HoD): read live through the views; "connection off" when cut
    let mm = p.match(/^\/api\/pick\/(employee|room|equipment|product)$/);
    if (mm && m === 'GET') {
      qaOnly(u);
      if (!links?.linked(mm[1])) throw new HttpErr(404, 'Not linked.');
      return send(res, 200, await links.search(mm[1], str(url.searchParams.get('q') || '', 60)));
    }
    if (p === '/api/templates' || p.startsWith('/api/templates/')) return templates(req, res, p, m, u);
    if (p === '/api/team' || p.startsWith('/api/team/')) return team(req, res, p, m, u);
    if (p === '/api/schedule' || p.startsWith('/api/schedule/')) return send(res, 200, await SCHED.route(p, m, u, () => readBody(req, 20_000), url)); // D58
    if (p === '/api/quals' || p.startsWith('/api/quals/')) return send(res, 200, await QUALS.route(p, m, u, () => readBody(req, 50_000))); // D60
    if (p === '/api/products' && m === 'GET') return send(res, 200, { products: await AUTO.products(PHOST) }); // the databases the Audit Assistant reads here
    // part B (D59, D61): External audit, Vendor audit, Gap assessment
    if (p === '/api/external' || p.startsWith('/api/external/')) return send(res, 200, await EXTERNAL(req, res, p, m, u, url));
    if (p === '/api/vendor' || p.startsWith('/api/vendor/')) return send(res, 200, await VENDOR(req, res, p, m, u, url));
    if (p === '/api/gaps') return send(res, 200, await GAPS(req, res, p, m, u, url));

    // audits
    if (p === '/api/audits' && m === 'GET') {
      const rows = (await sql`select id, name, site, auditor, audit_date, status, withdrawn_reason, template_name, config, answers, flow, updated from audits order by updated desc`)
        .filter((r) => mineAudit(u, r.flow, r.answers, r.status));
      return send(res, 200, rows.map((r0) => {
        const { config: cfg, answers: ans, flow, ...r } = row(r0); r.id = Number(r.id); r.site = siteOf(r.site);
        const st = stats(cfg, ans);
        if (!flow) return { ...r, ...st, mode: modeOf(cfg), flow: false };
        const open = r.status === 'open'; r.planned = !isStarted(flow);
        if (u.role === 'member' || u.role === 'lead') {
          const areas = [...new Set(auditLines(DATA, cfg).map((l) => l.area))];
          const own = u.role === 'member' ? ownKeys(u, flow, ans, cfg, open) : null;
          return { ...r, mode: modeOf(cfg), flow: true, mine: myWork(cfg, ans, flow, r.status, u), lead_is_me: flow.lead === u.id,
            ...(own ? { own_total: own.size, own_done: [...own].filter((k) => ans[k]?.a).length, own_states: [...own].reduce((o, k) => { const x = stateOf(ans[k]) || 'open'; o[x] = (o[x] || 0) + 1; return o; }, {}) } : {}),
            ...(u.role === 'lead' ? { areas_total: areas.length, areas_assigned: areas.filter((ar) => flow.areas?.[ar]?.answerer).length } : {}) };
        }
        const lines = auditLines(DATA, cfg); const fs2 = flowStats(lines, ans); const areas = [...new Set(lines.map((l) => l.area))];
        // withdrawn = like closed: the HoD sees the content (lead 10 Dec)
        if (u.role === 'qa' && r.status === 'open') return { ...r, total: st.total, done: st.done, mode: modeOf(cfg), flow: true, fs: fs2, hod_view: true, mine: myWork(cfg, ans, flow, r.status, u), lead_is_me: flow.lead === u.id,
          areas_total: areas.length, areas_assigned: areas.filter((ar) => flow.areas?.[ar]?.answerer).length, ready: fs2.reverified === lines.length };
        return { ...r, ...st, mode: modeOf(cfg), flow: true, fs: fs2, mine: myWork(cfg, ans, flow, r.status, u), lead_is_me: flow.lead === u.id,
          areas_total: areas.length, areas_assigned: areas.filter((ar) => flow.areas?.[ar]?.answerer).length, ready: open && fs2.reverified === lines.length };
      }));
    }
    if (p === '/api/audits' && m === 'POST') { // the HoD's one-person audit only (owner 13 Dec 2026, 2nd rule: internal audits
      // are made by the template's lead auditor when he finalises it, or with his "Create audit" on a finalised template)
      const b = await readBody(req);
      qaOnly(u, 'Only the HoD can create a one-person audit.');
      if (b.flow) throw new HttpErr(403, 'The lead auditor creates the internal audit when he finalises the template.');
      const [t] = await sql`select * from templates where id = ${Number(b.template_id) || 0}`;
      if (!t) throw new HttpErr(404, 'Template not found');
      if (t.status !== 'final') throw new HttpErr(409, 'This template is with the lead auditor: an audit can be made once the lead auditor finalises it.');
      const header = await cleanHeader(b.header || {}, {});
      const id = await sql.begin(async (tx) => {
        const [r] = await tx`insert into audits (template_id, template_name, name, site, auditor, audit_date, header, config, data_version, updated_by, flow)
          values (${t.id}, ${t.name}, ${str(b.name, 200) || t.name + ' audit'}, ${u.company}, ${names(header.auditors)}, ${str(b.audit_date, 20)},
            ${sql.json(header)}, ${sql.json(t.config)}, ${DATA.version}, ${u.login}, null) returning id`;
        const aid = Number(r.id);
        await trail(tx, u, aid, '', 'audit.create', '', 'open', { template: t.name });
        return aid;
      });
      return send(res, 200, { id });
    }
    mm = p.match(/^\/api\/audits\/(\d+)(\/export\.(?:xlsx|pdf)|\/(?:assign|start|line|close|reopen|leaveout|trail|risk|auto|closing|runs|files|sop|capas)(?:\/\d+)?|\/runs\/\d+\/export\.xlsx)?$/);
    if (mm) {
      const id = +mm[1]; const sub0 = mm[2] || '';
      const [, sub, subId, tail] = /^(\/[a-z.]+|)(?:\/(\d+)(\/export\.xlsx)?)?$/.exec(sub0) || ['', sub0, null, null];
      const load = async (db, lock) => {
        const [r] = lock ? await db`select * from audits where id = ${id} for update` : await db`select * from audits where id = ${id}`;
        if (!r) throw new HttpErr(404, 'Audit not found');
        const a = { ...row(r), site: siteOf(r.site), id: Number(r.id), template_id: r.template_id == null ? null : Number(r.template_id), answers: r.answers || {}, header: r.header || {} };
        // need to know (ACL 9 Dec): one-person audits = HoD only; internal audits = the people on them (mineAudit)
        if (!(a.flow ? mineAudit(u, a.flow, a.answers, a.status) : u.role === 'qa')) throw new HttpErr(404, 'Audit not found');
        return a;
      };
      let out;
      if (m === 'GET') { const a = await load(sql, false); out = a.flow ? await flowRoute({ db: sql, m, sub, subId, tail, a, u, url }) : await oneRoute({ db: sql, m, sub, a, u }); }
      else {
        // body first (never hold the row lock while a file streams in), then the row lock for the whole change
        await load(sql, false);
        const b = sub === '/files' && m === 'POST' ? await readBuf(req, FILE_MAX, 'File too large (max 20 MB)') : await readBody(req, 300_000);
        out = await sql.begin(async (tx) => { const a = await load(tx, true);
          return a.flow ? flowRoute({ db: tx, m, sub, subId, tail, a, u, b, url }) : oneRoute({ db: tx, m, sub, a, u, b }); });
      }
      return typeof out === 'function' ? out(res) : send(res, 200, out);
    }
    // AI pages (round 2): each off unless switched on (src/ai.js); the role rule is PAGE_API above (Ask: HoD, audit team,
    // final approver; fix advice: HoD, audit team; the old SOP finder route: HoD only)
    if (p === '/api/ask' && m === 'POST') {
      if (!aiOn('ask')) return send(res, 200, { v: 1, status: 'unavailable', message: 'Ask is not switched on.' });
      const b = await readBody(req, 20_000); const q = str(b.question, 500);
      if (q.length < 3) throw new HttpErr(400, 'Question too short');
      await aiGate('ask', u);
      const r = await aiPost(AI, '/ask', { question: q, market: (Array.isArray(b.market) ? b.market : []).filter((x) => x in MARKETS),
        plants: (Array.isArray(b.plants) ? b.plants : []).filter((k) => PLANTS.has(k)), audience: AUDS.has(b.audience) ? b.audience : undefined }, 90_000);
      await aiRecord('ask', u, r); const { meta, ...shown } = r; return send(res, 200, shown);
    }
    if (p === '/api/fix' && m === 'POST') { // fix advice: minutes long, job + poll
      if (!aiOn('fix')) return send(res, 200, { status: 'unavailable', message: 'Fix advice is not switched on.' });
      const b = await readBody(req, 20_000); const obs = str(b.observation, 3000);
      if (obs.length < 20) throw new HttpErr(400, 'Please describe the observation (at least a sentence).');
      await aiGate('fix', u);
      const plant = (Array.isArray(b.plants) ? b.plants : []).filter((k) => typeof k === 'string' && PLANTS.has(k) && k !== 'all').map((k) => String(DATA.plant_types[k]).split(' (')[0]).join(', ');
      return send(res, 200, aiStart('fix', u, {}, () => aiPost(AI, '/fix', { observation: obs, plant }, 15 * 60_000)));
    }
    if (p === '/api/sop' && m === 'POST') { // the old SOP finder (no screen since 9 Dec): an audit point or typed text
      if (!aiOn('sop')) return send(res, 200, { status: 'unavailable', message: 'The SOP finder is not switched on.' });
      const b = await readBody(req, 20_000); const obs = str(b.observation, 3000);
      if (obs.length < 20) throw new HttpErr(400, 'Please describe the observation (at least a sentence).');
      const pt = b.point ? POINT.get('P:' + str(b.point, 40)) : null;
      if (b.point && !pt) throw new HttpErr(400, 'Unknown audit point.');
      const question = pt ? pt.question : str(b.question, 1000);
      if (question.length < 10) throw new HttpErr(400, 'Please pick an audit point or type what was checked.');
      return send(res, 200, await sopJobFor(u, pt, question, obs, {}, () => {}));
    }
    mm = p.match(/^\/api\/(risk|sop|fix)\/([0-9a-f]{24})$/);
    if (mm && m === 'GET') return send(res, 200, aiShown(aiJob(mm[1], u, mm[2])));
    throw new HttpErr(404, 'Not found');
  }

  // ---------- sign-on through core ----------
  const PENDING = 'mac_signon';
  async function signon(req, res, url) {
    const p = url.pathname;
    if (p === '/login' && req.method === 'GET') {
      const state = newVerifier(); const verifier = newVerifier();
      // field mode (owner 16 Dec 2026): /login?to=field comes back to the phone screens (/field); nothing else is accepted
      const back = url.searchParams.get('to') === 'field' ? '.f' : '';
      res.writeHead(302, { ...SEC, Location: signOn.authUrl({ state, challenge: challengeOf(verifier) }), 'Cache-Control': 'no-store',
        'Set-Cookie': `${PENDING}=${state}.${verifier}${back}; HttpOnly; SameSite=Lax; Path=/cb; Max-Age=600${secureFlag()}` });
      return res.end();
    }
    if (p === '/cb' && req.method === 'GET') {
      const clear = `${PENDING}=; HttpOnly; SameSite=Lax; Path=/cb; Max-Age=0${secureFlag()}`;
      const page = (code, title, text) => { res.writeHead(code, { ...SEC, 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store', 'Set-Cookie': clear }); res.end(htmlPage(title, text)); };
      const [state, verifier, back] = (cookies(req)[PENDING] || '').split('.');
      const code = url.searchParams.get('code'); const qs = url.searchParams.get('state');
      if (!code || !state || !verifier || qs !== state) return page(400, 'Sign-in expired', 'This sign-in link is no longer valid.');
      let w;
      try { w = await signOn.exchange(code, verifier); } catch { return page(401, 'Sign-in failed', 'The sign-in service did not confirm who you are.'); }
      const permissions = asPermissions(w.permissions);
      const name = (w.name || '').trim() || w.login;
      const { id } = await store.upsertEmployee({ sub: w.sub, login: w.login || w.sub, name });
      if (!permissions.length) {
        await store.trail({ id, name }, 'login.refused', 'user', id, { reason: 'no audit.* permission' });
        return page(403, 'No access', `You have no right to use ${PRODUCT}. Ask your administrator.`);
      }
      const tok = crypto.randomBytes(32).toString('base64url');
      await store.createSession(sha(tok), id, { permissions, refreshToken: w.refreshToken, idToken: w.idToken });
      await store.trail({ id, name }, 'login', 'user', id, { permissions, role: roleOf(permissions) });
      res.writeHead(302, { ...SEC, Location: back === 'f' ? '/field' : '/', 'Cache-Control': 'no-store', 'Set-Cookie': [clear, `mac_s=${tok}; HttpOnly; SameSite=Lax; Path=/${secureFlag()}`] });
      return res.end();
    }
    if (p === '/backchannel-logout' && req.method === 'POST') {
      const token = new URLSearchParams(await readRaw(req, 20_000)).get('logout_token');
      let w;
      try { if (!token) throw new Error('no token'); w = await signOn.verifyLogoutToken(token); }
      catch { return send(res, 400, { error: 'invalid_request' }); }
      const n = await store.deleteSessionsOf(w.sub);
      if (n) await store.trail(null, 'logout.backchannel', 'user', null, { sub: w.sub, sessions: n });
      return send(res, 200, { ok: true });
    }
    return false;
  }

  // ---------- audit stats + Excel exports ----------
  const stats = (cfg, answers) => lineStats(auditLines(DATA, cfg), answers);
  const BETA = 'Beta – independently checked, not yet expert-certified';
  const NEGS = new Set(['No', 'Not compliant']), POSS = new Set(['Yes', 'Compliant']);
  const evidenceText = (ev) => [].concat(ev || []).map((e) => (typeof e === 'string' ? e : (e.type ? e.type + ': ' : '') + e.what)).join('; ');
  const refsOfPoint = (p) => [...new Set(p.clauses.map((c) => ITEM.get(c.item)?.ref).filter(Boolean))];
  const linkText = (L) => (L || []).map((x) => `${x.kind}: ${x.code ? x.code + ' ' : ''}${x.name}`).join('; ');
  const xlsxReply = (buf, fname) => (res) => {
    res.writeHead(200, { ...SEC, 'Content-Type': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', 'Content-Disposition': `attachment; filename="${fname}.xlsx"`, 'Cache-Control': 'no-store' });
    res.end(buf);
  };
  // fx (internal audits): {flow, trail, names} -> the flow columns (people + three departments, status, condition, evidence,
  // risks, signatures) and the sheet "Audit trail"
  async function exportXlsx(a, cfg, answers, u, fx = null) {
    const wb = new ExcelJS.Workbook(); wb.creator = PRODUCT; wb.created = new Date();
    const lines = auditLines(DATA, cfg); const mode = modeOf(cfg); const st = lineStats(lines, answers); const A = fx ? FLOW_ANSWERS : ANSWERS[mode];
    const hd = a.header || {};
    const s0 = wb.addWorksheet('Summary');
    s0.columns = [{ width: 28 }, { width: 70 }];
    const info = [[PRODUCT, ''], ['Audit', a.name], ['Site', a.site || ''], [fx ? 'Lead auditor' : 'Auditor', a.auditor || ''],
      ['Auditees', names(hd.auditees)], ['Rooms / areas', (hd.rooms || []).map((r) => (r.code ? r.code + ' ' : '') + r.name).join(', ')], ['Audit date', a.audit_date || ''],
      ['Template', a.template_name], ['Status', a.status + (a.withdrawn_reason ? ` (${a.withdrawn_reason})` : '')], ['Markets', cfg.markets.map((x) => MARKETS[x].label).join(', ')],
      ['Plant types', ['all (general GMP)', ...cfg.plants].join(', ')], ['Audiences', cfg.audiences.join(', ')],
      ['Checklist style', mode === 'points' ? 'Audit points' + (DATA.points_status === 'beta' ? ' (' + BETA + ')' : '') : 'Regulation clauses'],
      ...(fx ? [['Audit type', 'Internal audit flow (auditor, verifier, re-verifier)'], ['Lines', st.total], ['Compliant', st.yes], ['Partially compliant', st.partial], ['Conditionally compliant', st.cond],
        ['Not compliant', st.no], ['N/A', st.na], ['Not answered', st.total - st.done],
        ...Object.entries(flowStats(lines, answers)).map(([k, n]) => ['State: ' + (k === 'open' ? STATES[''] : STATES[k]), n])]
        : [[mode === 'points' ? 'Audit points' : 'Check points', st.total], [mode === 'points' ? 'Compliant / Yes' : 'Yes', st.yes], [mode === 'points' ? 'Not compliant / No' : 'No', st.no], ['N/A', st.na], ['Not answered', st.total - st.yes - st.no - st.na]]),
      ['Exported', `${now()} by ${u.login}`], ['Data version', a.data_version],
      ['Note', 'Not affiliated with or endorsed by CDSCO, the European Commission, US FDA, WHO or PIC/S. WHO and PIC/S are cited by clause number only (text not reproduced, licence).']];
    for (const r of info) s0.addRow(r);
    s0.getRow(1).font = { bold: true, size: 14, color: { argb: 'FFE8500F' } };
    s0.getColumn(1).font = { bold: true };
    const ws = wb.addWorksheet(mode === 'points' ? 'Audit points' : 'Check points', { views: [{ state: 'frozen', ySplit: 1 }] });
    const cols = [{ header: 'Area', key: 'area', width: 22 }, { header: 'Regulation', key: 'reg', width: 12 }, { header: 'Reference', key: 'ref', width: 24 },
      { header: 'Also (same requirement)', key: 'also', width: 28 }, { header: 'Also (text)', key: 'alsot', width: 60 }];
    if (mode === 'points') cols.push({ header: 'Audit point', key: 'text', width: 60 }, { header: 'What to verify', key: 'verify', width: 40 }, { header: 'Evidence', key: 'evidence', width: 30 });
    else cols.push({ header: 'Check point (regulation text)', key: 'text', width: 80 });
    if (fx) cols.push({ header: 'Auditor', key: 'asg', width: 18 }, { header: 'Auditor dept', key: 'dept', width: 16 }, { header: 'Verifier', key: 'vp', width: 18 }, { header: 'Verifier dept', key: 'vdept', width: 16 },
      { header: 'Re-verifier', key: 'rp', width: 18 }, { header: 'Re-verifier dept', key: 'rdept', width: 16 }, { header: 'Status', key: 'ans', width: 18 },
      { header: 'Condition', key: 'cond', width: 30 }, { header: 'Evidence seen', key: 'ev', width: 36 }, { header: 'Observation', key: 'note', width: 40 }, { header: 'Grade', key: 'grade', width: 10 },
      { header: 'Risk assessment', key: 'risks', width: 50 }, { header: 'Flow state', key: 'st', width: 22 }, { header: 'Answered by', key: 'by1', width: 24 },
      { header: 'Verified by', key: 'by2', width: 30 }, { header: 'Re-verified by', key: 'by3', width: 30 }, { header: 'Sent back', key: 'back', width: 36 });
    else {
      cols.push({ header: 'Answer', key: 'ans', width: 14 });
      if (mode === 'points') cols.push({ header: 'Grade', key: 'grade', width: 10 });
      cols.push({ header: A.note, key: 'note', width: 40 }, { header: 'Rooms / equipment / products', key: 'links', width: 30 });
    }
    ws.columns = cols;
    if (mode === 'points' && DATA.points_status === 'beta') { ws.headerFooter.oddHeader = '&L' + BETA; s0.getCell('B1').value = 'Audit points: ' + BETA; s0.getCell('B1').font = { bold: true, color: { argb: 'FF8A5A00' } }; }
    ws.getRow(1).font = { bold: true, color: { argb: 'FFFFFFFF' } };
    ws.getRow(1).fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFE8500F' } };
    const pname = fx?.names || {};
    for (const l of lines) {
      const area = AREA_NAMES[l.area] || l.area; const v = answers[l.key] || {};
      let r;
      if (l.kind === 'company') r = { area, reg: 'Company item', ref: l.company.ref || '', also: '', text: (l.company.title ? l.company.title + ': ' : '') + l.text };
      else if (l.kind === 'other') r = { area, reg: l.item.reg, ref: l.item.ref + (l.item.u.filter((x) => x[3]).length > 1 ? ` (${l.n})` : ''), also: (l.other.refs || []).join(' · '),
        text: 'Other requirement (check the clause): ' + l.text, verify: '', evidence: '' };
      else if (l.kind === 'unit') r = { area, reg: l.item.reg, ref: l.item.ref + (l.item.u.filter((x) => x[3]).length > 1 ? ` (${l.n})` : ''), also: (l.item.refs || []).join(' · '), text: l.text };
      else {
        const its = l.point.clauses.map((c) => ITEM.get(c.item)).filter(Boolean);
        r = { area, reg: [...new Set(its.map((x) => x.reg))].join(', '), ref: refsOfPoint(l.point).join('; '), also: (l.point.refs || []).join(' · '),
          text: (l.point.modality === 'should' ? '(Recommended) ' : '') + l.point.question, verify: l.point.verify || '', evidence: evidenceText(l.point.evidence) };
      }
      // "Also (text)": full clause text of SHOWN-regulator refs only (EU / US FDA / Schedule M); WHO / PIC/S never (licence)
      const own = l.kind === 'unit' ? l.item.refs : l.kind === 'other' ? l.other.refs : l.kind === 'point' ? l.point.refs : null;
      const alsot = (own || []).filter((x) => DATA.ref_texts?.[x]).map((x) => x + ': ' + DATA.ref_texts[x]).join('\n\n');
      const byTxt = (s) => (s ? `${s.name}, ${s.at.slice(0, 16).replace('T', ' ')} UTC${s.c ? ': ' + s.c : ''}${s.rd?.length ? ' [risk rows: ' + rdText(s.rd) + ']' : ''}` : '');
      const fl = fx ? (() => { const g = assigneeOf(fx.flow, l); return { dept: g.dept, asg: pname[g.answerer] || '', vp: pname[g.verifier] || '', vdept: g.vdept, rp: pname[g.reverifier] || '', rdept: g.rdept,
        cond: v.cond || '', ev: v.ev || '', risks: riskText(v.risks),
        st: STATES[stateOf(v)], by1: byTxt(v.ans), by2: byTxt(v.ver), by3: byTxt(v.rev), back: v.back ? `${v.back.name} (${v.back.step}): ${v.back.reason}${v.back.rd?.length ? ' [risk rows: ' + rdText(v.back.rd) + ']' : ''}` : '' }; })() : {};
      const x = ws.addRow({ ...r, alsot, ans: v.a || '', grade: v.grade || '', note: v.note || '', links: linkText(v.links), ...fl });
      x.alignment = { vertical: 'top', wrapText: true };
      const c = x.getCell('ans');
      if (NEGS.has(v.a)) c.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFFDEBE9' } };
      if (POSS.has(v.a)) c.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFE4F5EA' } };
      if (fx && NOT_MET.has(v.a) && !NEGS.has(v.a)) c.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFFFF3D6' } };
    }
    ws.autoFilter = { from: { row: 1, column: 1 }, to: { row: 1, column: cols.length } };
    const rem = Object.entries(cfg.removed);
    if (rem.length) {
      const w2 = wb.addWorksheet('Removed items');
      w2.columns = [{ header: 'Reference', key: 'ref', width: 28 }, { header: 'Reason (customer)', key: 'why', width: 80 }];
      w2.getRow(1).font = { bold: true };
      for (const [id, why] of rem) w2.addRow({ ref: ITEM.get(id)?.ref || (POINT.get(id) ? 'Audit point: ' + POINT.get(id).question : OTHER.get(id) ? 'Other requirement: ' + (ITEM.get(OTHER.get(id).item)?.ref || '') : id), why });
    }
    if (fx) {
      const w3 = wb.addWorksheet('Audit trail', { views: [{ state: 'frozen', ySplit: 1 }] });
      w3.columns = [{ header: 'When (UTC)', key: 'at', width: 18 }, { header: 'Who', key: 'who', width: 28 }, { header: 'Action', key: 'action', width: 16 },
        { header: 'Line', key: 'line', width: 30 }, { header: 'From', key: 'from', width: 22 }, { header: 'To', key: 'to', width: 22 }, { header: 'Details', key: 'd', width: 70 }];
      w3.getRow(1).font = { bold: true };
      const lineName = new Map(lines.map((l) => [l.key, l.kind === 'point' ? 'Audit point: ' + l.point.question.slice(0, 80) : l.kind === 'company' ? 'Company item ' + (l.company.ref || l.company.title || '') : (l.item.ref + ' (' + l.n + ')')]));
      for (const t of fx.trail) w3.addRow({ at: t.at.slice(0, 19).replace('T', ' '), who: `${t.user_name}${t.user_email ? ' <' + t.user_email + '>' : ''}`, action: t.action, line: t.line_key ? lineName.get(t.line_key) || t.line_key : '',
        from: t.line_key ? STATES[t.from_state] ?? t.from_state : t.from_state, to: t.line_key ? STATES[t.to_state] ?? t.to_state : t.to_state, d: trailDetail(t.detail) }).alignment = { vertical: 'top', wrapText: true };
    }
    const buf = Buffer.from(await wb.xlsx.writeBuffer());
    return xlsxReply(buf, (a.name || 'audit').replace(/[^A-Za-z0-9 _.-]/g, '').slice(0, 60) || 'audit');
  }
  // Excel of one Audit Assistant run's findings (owner 9 Dec, section 7)
  async function runXlsx(a, r, findings, u) {
    const wb = new ExcelJS.Workbook(); wb.creator = PRODUCT; wb.created = new Date();
    const s0 = wb.addWorksheet('Summary'); s0.columns = [{ width: 26 }, { width: 70 }];
    for (const x of [['Audit Assistant report', ''], ['Audit', a.name], ['Site', a.site || ''], ['Data period', r.period], ['Run', `${r.started} by ${r.by}`],
      ['Status', r.status], ['Note', r.message || ''], ...Object.entries(r.counts || {}), ['Exported', `${now()} by ${u.login}`],
      ['AI', 'AI-generated suggestions: a person checks every finding before it counts.']]) s0.addRow(x);
    s0.getRow(1).font = { bold: true, size: 14, color: { argb: 'FFE8500F' } }; s0.getColumn(1).font = { bold: true };
    const ws = wb.addWorksheet('Findings', { views: [{ state: 'frozen', ySplit: 1 }] });
    ws.columns = [{ header: 'Status', key: 'st', width: 22 }, { header: 'Criticality', key: 'g', width: 11 }, { header: 'Area', key: 'ar', width: 20 }, { header: 'Audit point', key: 'q', width: 60 },
      { header: 'What we found', key: 's', width: 60 }, { header: 'Records', key: 'rec', width: 50 }, { header: 'Products read', key: 'pr', width: 30 }, { header: 'Point id', key: 'k', width: 14 }];
    const sorted = [...findings].sort((x, y) => (RUN_ORDER.indexOf(x.status) + 99) % 99 - (RUN_ORDER.indexOf(y.status) + 99) % 99);
    for (const f of sorted) ws.addRow({ st: f.status, g: f.grade, ar: AREA_NAMES[f.area] || f.area, q: f.point, s: f.summary || f.observation || f.why,
      rec: (f.d?.found || []).map((x) => `${x.what}: ${(x.rec || []).slice(0, 50).join(', ')}${x.n > 50 ? ` … (${x.n})` : ''}`).join('\n'), pr: (f.d?.products || []).join(', '), k: String(f.key || '').replace(/^P:/, '') });
    ws.getRow(1).font = { bold: true }; ws.getColumn('q').alignment = ws.getColumn('s').alignment = ws.getColumn('rec').alignment = { wrapText: true, vertical: 'top' };
    return xlsxReply(Buffer.from(await wb.xlsx.writeBuffer()), `audit-assistant-${a.id}-${r.id}`);
  }

  // ---------- static ----------
  const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.png': 'image/png', '.svg': 'image/svg+xml', '.json': 'application/json',
    '.webmanifest': 'application/manifest+json' };
  async function serveStatic(req, res, url) {
    if (url.pathname === '/data/items.json') {
      // the library is for signed-in people only
      if (!(await user(req, false))) throw new HttpErr(401, 'Please log in');
      if (req.headers['if-none-match'] === DATA_ETAG) { res.writeHead(304, SEC); return res.end(); }
      const gz = /\bgzip\b/.test(req.headers['accept-encoding'] || '');
      res.writeHead(200, { ...SEC, 'Content-Type': 'application/json', ETag: DATA_ETAG, 'Cache-Control': 'no-cache', ...(gz ? { 'Content-Encoding': 'gzip' } : {}) });
      return res.end(gz ? DATA_GZ : DATA_RAW);
    }
    // field mode (owner 16 Dec 2026): the phone screens at /field (the Android app and the iPhone home-screen web app open it)
    const rel = url.pathname === '/' ? '/index.html' : /^\/field\/?$/.test(url.pathname) ? '/field.html' : url.pathname;
    const base = rel.startsWith('/brand/') ? ROOT : path.join(ROOT, 'public');
    const f = path.normalize(path.join(base, rel));
    if (!f.startsWith(base + path.sep) || (base === ROOT && !f.startsWith(path.join(ROOT, 'brand') + path.sep)) || !fs.existsSync(f) || !fs.statSync(f).isFile()) {
      return serveFile(res, path.join(ROOT, 'public', 'index.html'));
    }
    return serveFile(res, f);
  }
  function serveFile(res, f) {
    const b = fs.readFileSync(f);
    res.writeHead(200, { ...SEC, 'Content-Type': TYPES[path.extname(f)] || 'application/octet-stream', 'Cache-Control': 'no-cache' });
    res.end(b);
  }

  const handler = async (req, res) => {
    // `//host/path` would be read as a host by the URL parser, hiding the real path: refuse it.
    if (/^[\\/]{2}/.test(req.url)) return send(res, 404, { error: 'Not found' });
    const url = new URL(req.url, 'http://x');
    try {
      if (url.pathname.startsWith('/api/')) return await api(req, res, url);
      // Pen test PH-01: an encoded or odd-cased spelling of an API path (/%61pi/..., /API/..., //api/...) is never served, not even as a page.
      let decoded = url.pathname; try { decoded = decodeURIComponent(decoded); } catch { throw new HttpErr(400, 'Bad path'); }
      if (/^[\\/]+api([\\/]|$)/i.test(decoded)) throw new HttpErr(404, 'Not found');
      if (['/login', '/cb', '/backchannel-logout'].includes(url.pathname)) { if ((await signon(req, res, url)) !== false) return; }
      if (req.method !== 'GET' && req.method !== 'HEAD') throw new HttpErr(405, 'Method not allowed');
      return await serveStatic(req, res, url);
    } catch (e) {
      if (e instanceof ConnectionOff) return send(res, 503, { error: e.message, connection_off: true });
      if (!(e instanceof HttpErr)) console.error(e);
      if (!res.headersSent) send(res, e instanceof HttpErr ? e.code : 500, { error: e instanceof HttpErr ? e.message : 'Server error' });
    }
  };
  return { handler, DATA, auto: AUTO };
}
