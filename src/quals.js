// Auditor qualification (owner 27 Dec 2026, D60): who may audit. Required items (EU GMP, US FDA, Schedule M, ALCOA+,
// the plant's self-inspection SOP, ISO 19011 ...) each name TIDE skill codes and the QMS SOP behind them. Results:
// - TIDE linked (recruitment report.training_v1, the manifest read): the newest approved training record of the skill
//   (TIDE keeps the trainer's result and validity; no score). Local test entries for such an item are not active
//   (standalone vs linked rule).
// - not linked, or an item without TIDE codes: a test result entered here (date, score, pass, evidence reference).
// - an external certificate entered here (e.g. an ISO 19011 lead auditor course) may count for an item; always local.
// Experience: closed CLEAR audits as lead auditor or on the team (computed), plus audits done before CLEAR (entered).
// Level: lead auditors need every item and at least N audits; auditors need the 'auditor' items. Status per person:
// Qualified / Due for requalification / Expired / Not qualified (/ Unknown while the TIDE connection is off).
import postgres from 'postgres';
import { ConnectionOff, isCut, isUuid } from './core-links.js';
import { roleOf } from '../public/select.js';

/** The TIDE link (RECRUITMENT_DATABASE_URL): report.training_v1 only; null url = not linked (standalone). */
export function tideLink(url) {
  const pool = url ? postgres(url, { max: 1, onnotice: () => {}, connection: { TimeZone: 'UTC' }, connect_timeout: 5 }) : null;
  return {
    linked: !!pool,
    // the newest record per person and skill (the view's own rule); every column as JSON, so an older TIDE without the
    // D-89 columns still reads (assessment_result missing -> `qualified` decides)
    async training(ids, codes) {
      if (!pool) return [];
      if (!ids.length || !codes.length) return [];
      try {
        return (await pool`select to_jsonb(t) as r from report.training_v1 t where t.person_id = any(${ids}::uuid[]) and t.skill_code = any(${codes}::text[])`).map((x) => x.r);
      } catch (e) { if (isCut(e)) throw new ConnectionOff('TIDE'); throw e; }
    },
    async close() { await pool?.end({ timeout: 5 }); },
  };
}

const DAY = 86400e3;
export const istToday = () => new Date(Date.now() + 5.5 * 3600e3).toISOString().slice(0, 10); // plant time (IST)
const addMonths = (d, n) => { const x = new Date(d + 'T00:00:00Z'); x.setUTCMonth(x.getUTCMonth() + n); return x.toISOString().slice(0, 10); };
const addDays = (d, n) => new Date(Date.parse(d + 'T00:00:00Z') + n * DAY).toISOString().slice(0, 10);
const dstr = (v) => (v instanceof Date ? v.toISOString().slice(0, 10) : v ? String(v).slice(0, 10) : null);
export const STATUS_TEXT = { qualified: 'Qualified', due: 'Due for requalification', expired: 'Expired', not_qualified: 'Not qualified', unknown: 'Unknown (TIDE connection off)' };

/** Who was on which closed audit: Map(person id -> { lead: n, team: n, ids: Set(audit id) }). */
export function experienceOf(audits) {
  const m = new Map(); const get = (id) => { if (!m.has(id)) m.set(id, { lead: 0, team: 0, ids: new Set() }); return m.get(id); };
  for (const a of audits) {
    const f = a.flow; if (!f) continue;
    const team = new Set([...Object.values(f.areas || {}).flatMap((e) => [e.answerer, e.verifier, e.reverifier]), ...Object.values(f.lines || {}).map((e) => e.answerer)].filter(Boolean));
    if (f.lead) { const x = get(f.lead); x.lead++; x.ids.add(a.id); }
    for (const id of team) { if (id === f.lead) continue; const x = get(id); x.team++; x.ids.add(a.id); }
  }
  return m;
}

/**
 * One person's qualification. person {id, name, role}; items (active, ordered); settings; tide = TIDE rows of this person
 * (null = TIDE link off); tideOn = linked; records = local, not withdrawn; exp = experienceOf entry; today 'YYYY-MM-DD'.
 */
export function evaluate({ person, items, settings, tide, tideOn, records, exp, today }) {
  const level = person.role === 'lead' ? 'lead' : 'auditor';
  const valid = (done, until) => dstr(until) || addMonths(dstr(done), settings.requal_months);
  const dueBy = addDays(today, settings.due_days);
  const cells = {}; const reasons = [];
  for (const it of items) {
    const required = level === 'lead' || it.level === 'auditor';
    const fromTide = tideOn && it.tide_codes.length > 0;
    const cand = [];
    if (fromTide) for (const r of (tide || []).filter((x) => it.tide_codes.includes(x.skill_code))) {
      cand.push({ source: 'TIDE', date: dstr(r.trained_on), valid_until: valid(r.trained_on, r.valid_until), passed: r.assessment_result ? r.assessment_result === 'qualified' : !!r.qualified,
        ref: `${r.skill_code} · ${r.skill_title || ''}`.trim(), trainer: r.trainer || null });
    }
    if (!fromTide) for (const r of records.filter((x) => x.kind === 'test' && x.item_code === it.code)) {
      cand.push({ source: 'CLEAR', id: r.id, date: dstr(r.done_on), valid_until: valid(r.done_on, r.valid_until), passed: r.passed, score: r.score == null ? null : Number(r.score), ref: r.evidence_ref });
    }
    for (const r of records.filter((x) => x.kind === 'certificate' && x.item_code === it.code)) {
      cand.push({ source: 'Certificate', id: r.id, date: dstr(r.done_on), valid_until: valid(r.done_on, r.valid_until), passed: true, title: r.title, ref: r.evidence_ref });
    }
    const ok = cand.filter((c) => c.passed).sort((a, b) => (b.valid_until > a.valid_until ? 1 : -1));
    const best = ok[0] || cand.sort((a, b) => (b.date > a.date ? 1 : -1))[0] || null;
    let state = 'missing';
    if (ok.length) state = best.valid_until < today ? 'expired' : best.valid_until <= dueBy ? 'due' : 'ok';
    else if (best) state = 'failed';
    if (fromTide && tide === null) state = 'unknown';
    cells[it.code] = { state, required, source: fromTide ? 'TIDE' : 'CLEAR', ...(best ? { best } : {}) };
  }
  const req = items.filter((it) => cells[it.code].required);
  const before = records.filter((x) => x.kind === 'experience').reduce((n, x) => n + (x.audits || 0), 0);
  const experience = { lead: exp?.lead || 0, team: exp?.team || 0, before, total: (exp?.ids.size || 0) + before };
  const st = (s) => req.filter((it) => cells[it.code].state === s).map((it) => it.title);
  const missing = [...st('missing'), ...st('failed')], expired = st('expired'), due = st('due'), unknown = st('unknown');
  let status;
  if (unknown.length) { status = 'unknown'; reasons.push('TIDE connection is off: ' + unknown.join(', ')); }
  else if (missing.length) { status = 'not_qualified'; reasons.push('Not passed: ' + missing.join(', ')); }
  else if (expired.length) { status = 'expired'; reasons.push('Expired: ' + expired.join(', ')); }
  else if (level === 'lead' && experience.total < settings.lead_min_audits) { status = 'not_qualified'; reasons.push(`Lead auditor needs ${settings.lead_min_audits} audits (has ${experience.total})`); }
  else if (due.length) { status = 'due'; reasons.push('Requalification due: ' + due.join(', ')); }
  else status = 'qualified';
  if (status !== 'not_qualified' && level === 'lead' && experience.total < settings.lead_min_audits && !reasons.some((r) => r.startsWith('Lead auditor needs'))) reasons.push(`Lead auditor needs ${settings.lead_min_audits} audits (has ${experience.total})`);
  // never qualified: a required item was never passed at all (blocks a lead auditor on the schedule when the setting says so)
  const never = missing.length > 0;
  const until = req.map((it) => cells[it.code].best?.passed && cells[it.code].best.valid_until).filter(Boolean).sort()[0] || null;
  return { level, cells, experience, status, status_text: STATUS_TEXT[status], reasons, never, valid_until: until };
}

/**
 * The qualification API. ctx: { sql, holders, tide, links, HttpErr, str }. route() returns the JSON answer; check() is
 * what the schedule and the team assignment use: Map(id -> {status, status_text, never, block, reasons}).
 */
export function qualsApi({ sql, holders, tide, links, HttpErr, str }) {
  let sopCache = { at: 0, map: null };
  async function sops() { // QMS documents in force (report.document_text_v1, already read for the SOP finder): number -> revision, title
    if (!links?.linked('qms')) return null;
    if (sopCache.map && Date.now() - sopCache.at < 5 * 60e3) return sopCache.map;
    try {
      const m = {}; for (const r of await links.documents()) if (!m[r.number]) m[r.number] = { revision: r.revision, title: r.title, status: r.status, effective_date: r.effective_date };
      sopCache = { at: Date.now(), map: m }; return m;
    } catch (e) { if (e instanceof ConnectionOff) return null; throw e; }
  }
  const settings = async () => { const [s] = await sql`select requal_months, due_days, lead_min_audits, block_unqualified from qual_settings`; return s; };
  const items = async (all = false) => (await sql`select code, title, level, tide_codes, sop_number, position, active from qual_items ${all ? sql`` : sql`where active`} order by position, code`);
  const auditors = (people) => people.filter((p) => ['lead', 'member'].includes(roleOf(p.codes)));

  /** Everything for the matrix (or only these people). */
  async function compute(only = null) {
    const [S, I] = await Promise.all([settings(), items()]);
    let people = []; let people_off = null;
    try { people = auditors(await holders()); } catch (e) { if (!(e instanceof ConnectionOff)) throw e; people_off = e.message; }
    if (only) people = people.filter((p) => only.includes(p.id));
    const ids = people.map((p) => p.id);
    const codes = [...new Set(I.flatMap((i) => i.tide_codes))];
    let tideRows = []; let tide_off = null;
    if (tide.linked) { try { tideRows = await tide.training(ids, codes); } catch (e) { if (!(e instanceof ConnectionOff)) throw e; tide_off = e.message; tideRows = null; } }
    const recs = ids.length ? await sql`select * from qual_records where person_id = any(${ids}::uuid[]) and withdrawn_at is null order by done_on desc, id desc` : [];
    const exp = experienceOf((await sql`select id, flow from audits where status = 'closed' and flow is not null`).map((a) => ({ id: Number(a.id), flow: a.flow })));
    const today = istToday();
    const out = people.map((p) => {
      const role = roleOf(p.codes);
      const mine = recs.filter((r) => r.person_id === p.id);
      const ev = evaluate({ person: { ...p, role }, items: I, settings: S, tide: tideRows === null ? null : tideRows.filter((r) => r.person_id === p.id), tideOn: tide.linked, records: mine, exp: exp.get(p.id), today });
      return { id: p.id, name: p.name, role, ...ev, block: S.block_unqualified && ev.never,
        records: mine.map((r) => ({ id: Number(r.id), kind: r.kind, item_code: r.item_code, title: r.title, done_on: dstr(r.done_on), score: r.score == null ? null : Number(r.score), passed: r.passed,
          valid_until: dstr(r.valid_until), audits: r.audits, evidence_ref: r.evidence_ref, recorded_by: r.recorded_by, recorded_at: r.recorded_at })) };
    });
    return { settings: S, items: I, people: out, today, tide: { linked: tide.linked, ...(tide_off ? { off: tide_off } : {}) }, ...(people_off ? { people_off } : {}) };
  }
  /** Map(id -> short status) for warnings (schedule, team assignment). Missing people (no auditor right) are not in it. */
  async function check(ids) {
    const r = await compute(ids?.length ? ids : null);
    return new Map(r.people.map((p) => [p.id, { name: p.name, status: p.status, status_text: p.status_text, never: p.never, block: p.block, reasons: p.reasons }]));
  }
  const log = (db, u, action, detail) => db`insert into audit_trail (user_id, user_name, user_login, action, object_type, detail)
    values (${u.dbId}, ${u.name}, ${u.login}, ${action}, 'qualification', ${sql.json(detail)})`;
  const date = (v, label, req = true) => { const s = str(v, 10); if (!s) { if (req) throw new HttpErr(400, `${label} required.`); return null; } if (!/^\d{4}-\d{2}-\d{2}$/.test(s) || isNaN(Date.parse(s))) throw new HttpErr(400, `${label}: use a date.`); return s; };

  async function route(p, m, u, body) {
    const qaOnly = () => { if (u.role !== 'qa') throw new HttpErr(403, 'Only the HoD (QA head) can change auditor qualification.'); };
    if (p === '/api/quals' && m === 'GET') {
      const r = await compute(); const s = await sops();
      return { ...r, all_items: u.role === 'qa' ? await items(true) : undefined, sops: s, can_manage: u.role === 'qa' };
    }
    if (p === '/api/quals/status' && m === 'GET') return Object.fromEntries(await check(null));
    if (p === '/api/quals/records' && m === 'POST') {
      qaOnly(); const b = await body();
      const kind = ['test', 'certificate', 'experience'].includes(b.kind) ? b.kind : null; if (!kind) throw new HttpErr(400, 'Choose what to record: test result, certificate or audits before CLEAR.');
      if (!isUuid(b.person)) throw new HttpErr(400, 'Choose the auditor.');
      const who = (await holders({ ids: [b.person], activeOnly: false }))[0];
      if (!who || !who.active || !['lead', 'member'].includes(roleOf(who.codes))) throw new HttpErr(400, 'Choose an active auditor or lead auditor.');
      const I = await items(true); const it = b.item ? I.find((x) => x.code === b.item) : null;
      if (b.item && !it) throw new HttpErr(400, 'Unknown qualification item.');
      if (kind === 'test') {
        if (!it) throw new HttpErr(400, 'Choose the qualification item of the test.');
        if (tide.linked && it.tide_codes.length) throw new HttpErr(409, `Test results of "${it.title}" come from TIDE (training records). Record the test in TIDE.`);
      }
      const done = date(b.done_on, kind === 'experience' ? 'Date' : 'Date of the test / certificate'); if (done > istToday()) throw new HttpErr(400, 'The date cannot be in the future.');
      const until = date(b.valid_until, 'Valid until', false); if (until && until < done) throw new HttpErr(400, 'Valid until must be after the date.');
      let score = null; if (b.score !== undefined && b.score !== null && b.score !== '') { score = Number(b.score); if (!Number.isFinite(score) || score < 0 || score > 100) throw new HttpErr(400, 'Score: a number from 0 to 100.'); }
      const title = str(b.title, 200); if (kind === 'certificate' && !title) throw new HttpErr(400, 'Certificate name required.');
      let audits = null; if (kind === 'experience') { audits = Number(b.audits); if (!Number.isInteger(audits) || audits < 1 || audits > 500) throw new HttpErr(400, 'Number of audits: 1 to 500.'); }
      const ref = str(b.evidence_ref, 200); if (!ref) throw new HttpErr(400, 'Evidence reference required (certificate number, test record, file reference).');
      const passed = kind === 'test' ? b.passed !== false : true;
      const id = await sql.begin(async (tx) => {
        const [r] = await tx`insert into qual_records (person_id, person_name, kind, item_code, title, done_on, score, passed, valid_until, audits, evidence_ref, recorded_by)
          values (${who.id}, ${who.name}, ${kind}, ${it?.code ?? null}, ${title}, ${done}, ${score}, ${passed}, ${until}, ${audits}, ${ref}, ${u.login}) returning id`;
        await log(tx, u, 'qualification recorded', { person: who.name, kind, item: it?.title || '', date: done, ...(score != null ? { score } : {}), passed, ...(until ? { 'valid until': until } : {}), ...(audits ? { audits } : {}), evidence: ref, ...(title ? { title } : {}) });
        return Number(r.id);
      });
      return { ok: true, id };
    }
    let mm = p.match(/^\/api\/quals\/records\/(\d+)\/withdraw$/);
    if (mm && m === 'POST') {
      qaOnly(); const b = await body(); const reason = str(b.reason, 500); if (!reason) throw new HttpErr(400, 'A reason is required to withdraw a record.');
      await sql.begin(async (tx) => {
        const [r] = await tx`update qual_records set withdrawn_at = now(), withdrawn_by = ${u.login}, withdraw_reason = ${reason} where id = ${+mm[1]} and withdrawn_at is null returning person_name, kind, item_code`;
        if (!r) throw new HttpErr(404, 'Record not found or already withdrawn.');
        await log(tx, u, 'qualification record withdrawn', { person: r.person_name, kind: r.kind, item: r.item_code || '', reason });
      });
      return { ok: true };
    }
    if (p === '/api/quals/settings' && m === 'PUT') {
      qaOnly(); const b = await body(); const reason = str(b.reason, 500); if (!reason) throw new HttpErr(400, 'A reason is required to change the settings.');
      const S = await settings(); const n = (v, lo, hi, label) => { const x = v === undefined ? null : Number(v); if (x === null) return null; if (!Number.isInteger(x) || x < lo || x > hi) throw new HttpErr(400, `${label}: ${lo} to ${hi}.`); return x; };
      const next = { requal_months: n(b.requal_months, 1, 120, 'Requalification period (months)') ?? S.requal_months, due_days: n(b.due_days, 0, 365, 'Due warning (days)') ?? S.due_days,
        lead_min_audits: n(b.lead_min_audits, 0, 50, 'Audits a lead auditor needs') ?? S.lead_min_audits, block_unqualified: typeof b.block_unqualified === 'boolean' ? b.block_unqualified : S.block_unqualified };
      await sql.begin(async (tx) => {
        await tx`update qual_settings set requal_months = ${next.requal_months}, due_days = ${next.due_days}, lead_min_audits = ${next.lead_min_audits}, block_unqualified = ${next.block_unqualified}`;
        await log(tx, u, 'qualification settings changed', { from: S, to: next, reason });
      });
      return { ok: true };
    }
    if (p === '/api/quals/items' && m === 'PUT') {
      qaOnly(); const b = await body(); const reason = str(b.reason, 500); if (!reason) throw new HttpErr(400, 'A reason is required to change the required items.');
      const list = Array.isArray(b.items) ? b.items.slice(0, 40) : []; if (!list.length) throw new HttpErr(400, 'No items.');
      const old = new Map((await items(true)).map((x) => [x.code, x]));
      const clean = list.map((x, i) => {
        const code = str(x.code, 20).toUpperCase(); if (!/^[A-Z0-9][A-Z0-9_-]{0,19}$/.test(code)) throw new HttpErr(400, `Item code "${code}": letters, digits, - or _ (max 20).`);
        const title = str(x.title, 120); if (!title) throw new HttpErr(400, `Item ${code}: title required.`);
        const tide_codes = [...new Set((Array.isArray(x.tide_codes) ? x.tide_codes : String(x.tide_codes || '').split(/[,\s]+/)).map((c) => str(c, 40)).filter(Boolean))].slice(0, 10);
        for (const c of tide_codes) if (!/^[A-Za-z0-9][A-Za-z0-9._/-]{0,39}$/.test(c)) throw new HttpErr(400, `TIDE code "${c}" is not a valid skill code.`);
        return { code, title, level: x.level === 'lead' ? 'lead' : 'auditor', tide_codes, sop_number: str(x.sop_number, 40), position: i + 1, active: x.active !== false };
      });
      if (new Set(clean.map((x) => x.code)).size !== clean.length) throw new HttpErr(400, 'Each item code once.');
      for (const c of old.keys()) if (!clean.some((x) => x.code === c)) clean.push({ ...old.get(c), active: false }); // never deleted: deactivated
      await sql.begin(async (tx) => {
        for (const x of clean) {
          await tx`insert into qual_items (code, title, level, tide_codes, sop_number, position, active) values (${x.code}, ${x.title}, ${x.level}, ${x.tide_codes}, ${x.sop_number}, ${x.position}, ${x.active})
            on conflict (code) do update set title = excluded.title, level = excluded.level, tide_codes = excluded.tide_codes, sop_number = excluded.sop_number, position = excluded.position, active = excluded.active`;
        }
        const changed = clean.filter((x) => JSON.stringify({ ...old.get(x.code), position: 0 }) !== JSON.stringify({ ...x, position: 0 })).map((x) => x.code);
        await log(tx, u, 'qualification items changed', { items: changed, reason });
      });
      return { ok: true };
    }
    if (p === '/api/quals/log' && m === 'GET') {
      if (u.role !== 'qa') throw new HttpErr(403, 'Only the HoD sees the qualification history.');
      return (await sql`select at, user_name, action, detail from audit_trail where object_type = 'qualification' order by id desc limit 300`).map((r) => ({ ...r, at: r.at.toISOString() }));
    }
    throw new HttpErr(404, 'Not found');
  }
  return { route, check, compute };
}
