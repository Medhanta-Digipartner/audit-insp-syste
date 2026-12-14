// Audit Assistant on the platform (round 3, lead 10 Dec 2026). The HoD presses "Run Audit Assistant" on an open
// audit-point audit: the engine of the CLEAR website (autoaudit/live/run.py, code only, no AI) checks ONLY that audit's
// points against THIS installation's own data (report.*_v1 views read by the installation's audit_reader login). The
// engine runs on the host through the CLEAR AI bridge ("auto" jobs, ops/ai-bridge/bridge.mjs): the bridge picks the
// connections file of the installation (AI_AUTO_INSTANCE) and reads the reader password; the container never does.
// Flow (as on the website, web/server.js autoStart / autoRun):
//   POST /api/audits/:id/auto  -> an auto_runs row (status running) + trail "Audit Assistant started"; the watcher below
//                                 starts the bridge job and keeps its id in auto_runs.engine_job.
//   watcher (every AI_AUTO_POLL_SECONDS) -> progress "n of M checks"; when the engine is done: one finding per point
//                                 (the same report shape as the website: runFinding), drafts on the points nobody has
//                                 answered yet (answers[key].auto; people still answer, verify, re-verify), status risks;
//                                 then the AI risk step per Not / Partially / Conditionally compliant draft, two at a
//                                 time, within AI_AUTO_RUN_CAP_USD per run, one suggestion reused for identical findings
//                                 (same point + same failed checks); status done + trail "Audit Assistant finished".
// Everything is in the database (auto_runs + the answers), so an app restart loses nothing: the watcher finds the
// running rows again (engine still going on the host, or the risk step to finish).
import fs from 'node:fs';

const DAY = /^\d{4}-\d{2}-\d{2}$/;
const isoDay = (x) => (DAY.test(x || '') && !isNaN(Date.parse(x)) ? x : '');
export const NO_CHECK = 'No automated check'; // a point of the audit the engine returned nothing for (no card in the card set)
export const RUN_ORDER = ['Not compliant', 'Partially compliant', 'Conditionally compliant', 'Needs a person on site', 'Cannot check from data', NO_CHECK, 'Compliant', 'N/A'];
const AUTO_LABEL = { needs_person: 'Needs a person on site', cannot_check: 'Cannot check from data' };
const SEV_ORDER = ['critical', 'major', 'minor'];
const str = (v, max) => (typeof v === 'string' ? v.trim().slice(0, max) : '');

// The products of the platform (connected-products panel + product names in reports), by the database the engine reads.
// sub = the product's subdomain next to this app's (core: none); logo = a path on that product's own host.
export const PRODUCTS = [
  ['identity', 'core', 'Platform (core)', '', '/brand/logo.svg'], ['master_data', 'master-data', 'Master data', '', ''],
  ['logbook', 'logbook', 'Logbook', 'logbook', '/brand/lead-logo.svg'], ['mms', 'mms', 'MMS', 'mms', '/brand/logo.svg'],
  ['qms', 'qms', 'QMS', 'qms', '/brand/logo.svg'], ['deviations', 'deviations', 'Deviations & CAPA (DIVE)', 'deviations', '/brand/dive-logo.svg'],
  ['qual', 'qual', 'Qualification', 'qual', '/brand/equip-logo.svg'], ['lims', 'lims', 'QLIMS', 'lims', '/brand/logo.svg'],
  ['recruitment', 'recruitment', 'Recruitment', 'recruitment', '/brand/logo.svg'], ['operations', 'ops', 'Operations', 'ops', '/brand/rise-logo.svg'],
  ['historian', 'historian', 'Historian', 'historian', '/favicon.png'],
  ['truebatch', 'truebatch-tablets', 'TrueBatch Tablets', 'truebatch', '/brand/tablets-logo.svg'],
  ['truebatch_packing', 'truebatch-tablets-packing', 'TrueBatch Tablets Packing', 'truebatch-packing', '/brand/tablets-logo.svg'],
  ['truebatch_capsules', 'truebatch-capsules', 'TrueBatch Capsules', 'truebatch-capsules', '/brand/capsules-logo.svg'],
  ['truebatch_capsules_packing', 'truebatch-capsules-packing', 'TrueBatch Capsules Packing', 'truebatch-capsules-packing', '/brand/capsules-logo.svg'],
  ['truebatch_injectables', 'truebatch-injectables', 'TrueBatch Injectables', 'truebatch-injectables', '/brand/injectables-logo.svg'],
  ['truebatch_injectables_packing', 'truebatch-injectables-packing', 'TrueBatch Injectables Packing', 'truebatch-injectables-packing', '/brand/injectables-logo.svg'],
  ['truebatch_liquids', 'truebatch-liquids', 'TrueBatch Oral Liquids', 'truebatch-liquids', ''], ['truebatch_api', 'truebatch-api', 'TrueBatch API', 'truebatch-api', ''],
].map(([db, id, name, sub, logo]) => ({ db, id, name, sub, logo }));
const BY_DB = new Map(PRODUCTS.map((p) => [p.db, p])); BY_DB.set('core', BY_DB.get('identity'));
export const dbName = (x) => BY_DB.get(x)?.name || String(x).replace(/_/g, ' ').replace(/\b\w/g, (c) => c.toUpperCase());
const plainDb = (t) => String(t || '').replace(/database '([a-z_]+)'/g, (m0, x) => dbName(x));

// one finding of a run report from one engine point (the website's runDetail / runSentence / runFinding, unchanged)
function runDetail(p) {
  const pk = p.pack && typeof p.pack === 'object' ? p.pack : {};
  const plainWhat = (t) => String(t || '').replace(/\s*\([^)]*_[^)]*\)/g, '');
  const found = (Array.isArray(pk.findings) ? pk.findings : []).map((f) => ({ what: str(plainWhat(f.what), 400), sev: SEV_ORDER.includes(f.severity) ? f.severity : '',
    n: Array.isArray(f.records) ? f.records.length : Number(f.count) || 0, rec: (Array.isArray(f.records) ? f.records : []).slice(0, 300).map((x) => str(String(x), 80)) }))
    .sort((x, y) => (SEV_ORDER.indexOf(x.sev) + 9) % 9 - (SEV_ORDER.indexOf(y.sev) + 9) % 9 || y.n - x.n);
  const checks = (Array.isArray(pk.rules) ? pk.rules : []).map((c) => ({ says: str(plainWhat(c.says), 400), n: Number(c.count) || 0, max: Number(c.max_count) || 0 }));
  const not_run = (Array.isArray(pk.not_run) ? pk.not_run : []).map((c) => ({ says: str(plainWhat(c.says), 400), why: str(plainDb(c.why), 300) }));
  const products = [...new Set((Array.isArray(pk.views) ? pk.views : []).map((v) => dbName(String(v).split(':')[0])))].sort();
  const cover = pk.coverage && typeof pk.coverage === 'object' ? { says: str(pk.coverage.says, 400), n: Number(pk.coverage.count) || 0 } : null;
  const blocked = (Array.isArray(pk.blocked_by) ? pk.blocked_by : []).map((x) => str(String(x).replace(/^([a-z_]+)(:| [a-z_]+_v\d+:)/, (m0, x1) => dbName(x1) + ':'), 300));
  const ds = String(p.decision_says || '');
  const reason = p.status === 'needs_person' ? 'Needs a person on site: this cannot be judged from the plant data.' + (blocked.length ? ' Not available in the data: ' + blocked.join('; ') + '.' : '')
    : p.status === 'cannot_check' ? (/^No records in the period/i.test(ds) ? 'No records in the audit period to check.' : /^Not enough history/i.test(ds) ? ds.split(/:\s/)[0] + '.'
      : /could not be read/i.test(ds) ? 'The data could not be read.' : 'Not decided from the data.') : '';
  return { found, checks, not_run, products, cover, blocked, reason };
}
function runSentence(st, d) {
  if (d.reason) return d.reason;
  const f = d.found[0];
  if (f) return `${f.what}: ${f.n} record${f.n === 1 ? '' : 's'}.` + (d.found.length > 1 ? ` (${d.found.length - 1} more finding${d.found.length > 2 ? 's' : ''} below.)` : '');
  if (st === 'Compliant') return d.cover?.n ? `No problem found in ${d.cover.n} record${d.cover.n === 1 ? '' : 's'} checked.` : 'No problem found.';
  return '';
}
export function runFinding(key, l, p, FLOW_SET, GRADES) {
  const status = FLOW_SET.includes(p.answer) ? p.answer : AUTO_LABEL[p.status] || String(p.status); const d = runDetail(p);
  return { key, point: l.point.question, area: l.area, status, grade: GRADES.includes(p.grade) ? p.grade : '', summary: runSentence(status, d), d,
    observation: str(p.observation, 4000), evidence: str(p.evidence_text, 4000), why: str(p.decision_says, 300) };
}
// Every point of the audit is in the report (lead 10 Dec, round 3c): the points the engine returned nothing for (no
// automated check in the card set; in a stopped run also the checks that did not run) are listed as NO_CHECK, a neutral
// state (not Compliant / Not compliant), in the order of the audit. lines = pointLines(config).
export function allPoints(list, lines, incomplete = false) {
  const seen = new Set((list || []).map((f) => f.key)); const out = [...(list || [])];
  const summary = incomplete ? 'No automated check, or its check did not run before the time limit: a person must audit this.' : 'No automated check: a person must audit this.';
  for (const [key, l] of lines) if (!seen.has(key)) out.push({ key, point: l.point.question, area: l.area, status: NO_CHECK, grade: '', summary, d: {}, observation: '', evidence: '', why: '' });
  return out;
}
export function runReport(list) {
  const counts = {}; for (const f of list || []) counts[f.status] = (counts[f.status] || 0) + 1;
  return { counts, findings: [...(list || [])].sort((x, y) => (RUN_ORDER.indexOf(x.status) + 99) % 99 - (RUN_ORDER.indexOf(y.status) + 99) % 99) };
}

/** The Audit Assistant of one app. ctx: the app's own parts (sql, AI, aiPost, trail, DATA, select.js helpers, risk step). */
export function autoAssistant(ctx) {
  const { sql, AI, aiPost, trail, DATA, auditLines, assigneeOf, stateOf, FLOW_SET, GRADES, NOT_MET, riskInput, riskShape, aiRecord, siteName, HttpErr, log = console } = ctx;
  const on = () => !!(AI.url && AI.auto?.on && AI.auto.instance);
  const progress = new Map(); // run id -> live progress (checks n of M, risk step); rebuilt from the database after a restart
  const busy = new Set(); // run ids being worked on now (one at a time per run)
  const bridge = (op, body, ms = 60_000, max) => {
    let tok = '';
    if (AI.auto.tokenFile) { try { tok = (fs.readFileSync(AI.auto.tokenFile, 'utf8') || '').trim(); } catch { return Promise.resolve({ status: 'unavailable', message: 'The Audit Assistant is not available right now.' }); } }
    return aiPost(AI, '/auto/' + op, { instance: AI.auto.instance, ...body }, ms, { headers: tok ? { 'x-clear-instance-token': tok } : {}, max });
  };
  const pointLines = (cfg) => new Map(auditLines(DATA, cfg).filter((l) => l.kind === 'point').map((l) => ['P:' + l.point.id, l]));
  // owner 14 Dec 2026: an auditor's run covers only his points (auto_runs.scope); the HoD's run (scope null) the whole audit
  const runLines = (r, cfg) => { const all = pointLines(cfg); if (!Array.isArray(r.scope)) return all; const k = new Set(r.scope); return new Map([...all].filter(([key]) => k.has(key))); };
  async function starter(r) { // the HoD who started the run: trail rows and the ledger are his
    const [x] = r.by_id ? await sql`select id, login, name from users where employee_id = ${r.by_id}` : [];
    return { id: r.by_id, dbId: x ? Number(x.id) : null, login: x?.login || '', name: x?.name || r.by_name };
  }
  const iso = (d) => (d instanceof Date ? d.toISOString() : d);

  // ----- POST /api/audits/:id/auto (the caller holds the audit row lock; HoD + open + points checked by the caller) -----
  async function start(db, a, u, b, scope = null) {
    if (!on()) return { status: 'unavailable', message: 'The Audit Assistant is not switched on yet.' };
    const [busyRun] = await db`select id from auto_runs where audit_id = ${a.id} and status in ('running', 'risks')`;
    if (busyRun) throw new HttpErr(409, 'The Audit Assistant is already running for this audit.');
    const from = isoDay(b.period_from), to = isoDay(b.period_to);
    if (!from || !to || from > to) throw new HttpErr(400, 'Choose the period: from and to dates.');
    if (!runLines({ scope }, a.config).size) throw new HttpErr(400, scope ? 'No audit points are assigned to you as auditor.' : 'This audit has no audit points.');
    const [r] = await db`insert into auto_runs (audit_id, by_id, by_name, period_from, period_to, status, scope) values (${a.id}, ${u.id}, ${u.name}, ${from}, ${to}, 'running', ${scope ? db.json(scope) : null}) returning id, started`;
    await trail(db, u, a.id, '', 'Audit Assistant started', '', '', { period: from + ' to ' + to, ...(scope ? { 'on the points of': u.name, points: scope.length } : {}) });
    const p = { run: Number(r.id), status: 'running', phase: 'checks', started: iso(r.started), by: u.name, period_from: from, period_to: to, drafted: 0, skipped: 0,
      risk_total: 0, risk_done: 0, risk_reused: 0, risk_skipped: 0, spent: 0, cap: AI.autoRunCap, summary: {}, message: '' };
    progress.set(p.run, p);
    setTimeout(() => tick().catch(() => {}), 50); // the bridge job starts after this transaction is committed
    return p;
  }

  // ----- GET /api/audits/:id/auto: the latest run of the audit, as the page's progress panel shows it -----
  async function status(a, byId = null) { // byId: an auditor sees his own latest run only
    const [r] = byId ? await sql`select * from auto_runs where audit_id = ${a.id} and source = 'web' and by_id = ${byId} order by id desc limit 1`
      : await sql`select * from auto_runs where audit_id = ${a.id} and source = 'web' order by id desc limit 1`;
    if (!r) return { status: 'none' };
    const id = Number(r.id); const live = progress.get(id) || {};
    const base = { run: id, started: iso(r.started), by: r.by_name, period_from: iso(r.period_from)?.slice?.(0, 10), period_to: iso(r.period_to)?.slice?.(0, 10),
      drafted: r.drafted, skipped: r.skipped, risk_done: r.risk_done, summary: live.summary || {}, cap: AI.autoRunCap, spent: live.spent || 0, message: r.message || '' };
    if (r.status === 'running') return { ...base, ...live, status: 'running', phase: 'checks' };
    if (r.status === 'risks') return { ...base, ...live, status: 'running', phase: 'risks', drafted: r.drafted, skipped: r.skipped };
    if (r.status === 'done') return { ...base, risk_reused: live.risk_reused || 0, spent: live.spent ?? (await spentOf(r)), status: 'done', phase: 'done' };
    return { ...base, status: 'failed', message: r.message || 'The Audit Assistant stopped.' };
  }
  const spentOf = async (r) => (await sql`select coalesce(sum(cost_usd), 0)::float8 as s from ai_usage where feature = 'auto' and audit_id = ${r.audit_id} and at >= ${r.started}`)[0].s;

  // ----- the watcher -----
  async function tick() {
    if (!on()) return;
    const rows = await sql`select * from auto_runs where status in ('running', 'risks') and source = 'web' order by id`;
    for (const r of rows) {
      const id = Number(r.id); if (busy.has(id)) continue;
      busy.add(id);
      work(r).catch((e) => log.error('auto', id, e.code || e.message)).finally(() => busy.delete(id));
    }
  }
  const finish = async (r, st, message) => {
    await sql`update auto_runs set status = ${st}, finished = now(), message = ${message} where id = ${r.id}`;
    const p = progress.get(Number(r.id)); if (p) Object.assign(p, { status: st === 'done' ? 'done' : 'failed', message });
  };
  async function work(r) {
    const id = Number(r.id);
    const p = progress.get(id) || (progress.set(id, { run: id, status: 'running', phase: r.status === 'risks' ? 'risks' : 'checks', drafted: r.drafted, skipped: r.skipped,
      risk_total: 0, risk_done: r.risk_done, risk_reused: 0, risk_skipped: 0, spent: 0, cap: AI.autoRunCap, summary: {}, message: r.message || '' }), progress.get(id));
    const [a] = await sql`select id, name, site, auditor, status, config, flow from audits where id = ${r.audit_id}`;
    if (!a) return finish(r, 'failed', 'The audit is gone.');
    if (r.status === 'risks') return risks(r, a, p);
    if (!r.engine_job) {
      const points = [...runLines(r, a.config).values()].map((l) => l.point.id);
      const s = await bridge('start', { payload: { audit_id: String(a.id), period_from: iso(r.period_from).slice(0, 10), period_to: iso(r.period_to).slice(0, 10), as_of: iso(r.period_to).slice(0, 10), points } });
      if (s.status !== 'running' || typeof s.job !== 'string') return finish(r, 'failed', str(s.message, 300) || 'The Audit Assistant could not start.');
      await sql`update auto_runs set engine_job = ${s.job} where id = ${r.id}`;
      return;
    }
    const s = await bridge('status', { job: r.engine_job });
    if (s.status === 'running') { if (s.checks_total) Object.assign(p, { checks_done: s.checks_done, checks_total: s.checks_total }); return; }
    if (s.status === 'unknown') return finish(r, 'interrupted', 'Stopped: the Audit Assistant service lost this run. Run it again.');
    if (s.status !== 'done' && s.status !== 'failed') return; // bridge not reachable now: ask again at the next tick
    const res = s.status === 'done' ? await bridge('result', { job: r.engine_job }, 5 * 60_000, 256e6) : { status: 'failed' };
    if (res.status === 'unavailable' && !res.result) return; // the bridge did not answer: next tick
    const out = res.result || { status: 'unavailable', message: 'The Audit Assistant could not run.' };
    if (out.status !== 'ok') { await finish(r, 'failed', str(out.message, 300) || 'The Audit Assistant could not run.'); await bridge('forget', { job: r.engine_job }); return; }
    await drafts(r, a, out, p);
    await bridge('forget', { job: r.engine_job });
    const [r2] = await sql`select * from auto_runs where id = ${r.id}`;
    return risks(r2, a, p);
  }

  // engine result -> findings + drafts on unanswered points (one transaction, audit row locked) -> status 'risks'
  async function drafts(r, a0, out, p) {
    const u = await starter(r); const lines = runLines(r, a0.config); const scoped = Array.isArray(r.scope);
    const list = []; const summary = {}; let drafted = 0, skipped = 0;
    const at = new Date().toISOString(); const run = { at, card_set: str(out.card_set, 40), rule_version: str(out.rule_version, 40), period: `${iso(r.period_from).slice(0, 10)} to ${iso(r.period_to).slice(0, 10)}` };
    const inc = out.incomplete && out.incomplete.not_run > 0 ? out.incomplete : null;
    const message = inc ? `Not finished: ${inc.not_run} of ${inc.of} checks did not run within the time limit. Their points are left blank: answer them by hand or run the Audit Assistant again later.` : '';
    await sql.begin(async (tx) => {
      const [a] = await tx`select answers, status, flow from audits where id = ${a0.id} for update`;
      const answers = a.answers || {}; const open = a.status === 'open'; let changed = false; const allL = auditLines(DATA, a0.config);
      for (const x of Array.isArray(out.points) ? out.points : []) {
        const key = 'P:' + x.point; const l = lines.get(key); if (!l) continue; // ONLY this audit's points
        summary[x.status] = (summary[x.status] || 0) + 1;
        list.push(runFinding(key, l, x, FLOW_SET, GRADES));
        const auto = { kind: x.status, a: FLOW_SET.includes(x.answer) ? x.answer : '', grade: GRADES.includes(x.grade) ? x.grade : '',
          ev: str(x.evidence_text, 4000), note: str(x.observation, 4000), why: str(x.decision_says, 300), pack: x.pack, ...run };
        if (!open || stateOf(answers[key]) !== '') { skipped++; continue; } // only points nobody has answered; never on a closed audit
        if (scoped && assigneeOf(a.flow, l, allL).answerer !== r.by_id) { skipped++; continue; } // an auditor's run: still his point now
        // an earlier run's risk suggestion for the same point and the same findings is reused (no new AI call)
        const old = answers[key]?.auto; if (old?.sug && old.a === auto.a && rkey({ l, auto: old }) === rkey({ l, auto })) auto.sug = old.sug;
        answers[key] = { ...(answers[key] || {}), auto }; changed = true; drafted++;
        await trail(tx, u, a0.id, key, 'Audit Assistant draft', '', '', { status: auto.a || ({ needs_person: 'needs a person on site', cannot_check: 'cannot check from data' }[x.status] || x.status), cards: run.card_set });
      }
      if (changed) await tx`update audits set answers = ${tx.json(answers)}, updated = now(), updated_by = ${u.login || 'audit-assistant'} where id = ${a0.id}`;
      if (inc) await trail(tx, u, a0.id, '', 'Audit Assistant incomplete', '', '', { 'checks not run (time limit)': inc.not_run, of: inc.of });
      const full = allPoints(list, lines, !!inc); summary[NO_CHECK] = full.length - list.length; if (!summary[NO_CHECK]) delete summary[NO_CHECK];
      const { counts, findings } = runReport(full);
      await tx`update auto_runs set status = 'risks', card_set = ${run.card_set}, rule_version = ${run.rule_version}, counts = ${tx.json(counts)}, findings = ${tx.json(findings)},
        drafted = ${drafted}, skipped = ${skipped}, message = ${message} where id = ${r.id}`;
    });
    Object.assign(p, { phase: 'risks', drafted, skipped, summary, message, card_set: run.card_set });
  }

  // the AI risk step: Not / Partially / Conditionally compliant drafts of THIS run with an observation, no suggestion yet
  async function risks(r, a, p) {
    const u = await starter(r); const lines = runLines(r, a.config); const started = iso(r.started);
    const [{ answers }] = await sql`select answers from audits where id = ${a.id}`;
    const todo = (r.findings || []).map((f) => ({ key: f.key, l: lines.get(f.key), auto: answers?.[f.key]?.auto, v: answers?.[f.key] }))
      .filter((x) => x.l && x.auto && x.auto.at >= started && stateOf(x.v) === '' && NOT_MET.has(x.auto.a) && (x.auto.note || '').length >= 20);
    const left = todo.filter((x) => !x.auto.sug);
    p.phase = 'risks'; p.risk_total = todo.length; p.risk_done = todo.length - left.length; p.cap = AI.autoRunCap;
    p.risk_reused = todo.filter((x) => x.auto.sug && x.auto.sug.at < started).length; // carried over from an earlier run
    p.spent = await spentOf(r);
    const reuse = new Map(); for (const x of todo) if (x.auto.sug) reuse.set(rkey(x), { status: 'ok', ...x.auto.sug });
    let inflight = 0, est = AI.est.auto || 0.7;
    const nm = [...new Set([siteName, a.site, a.auditor, a.name, u.name, ...Object.values(a.flow?.names || {})].filter((x) => typeof x === 'string' && x.trim()))];
    const one = async (x) => {
      if (!AI.features.risk) { p.risk_skipped++; return; }
      let res = reuse.get(rkey(x));
      if (res) p.risk_reused++;
      else {
        // reserve the expected cost first (two at once): the cap is not passed while the estimate holds
        if (p.spent + (inflight + 1) * est > AI.autoRunCap + 1e-9) { p.risk_skipped++; return; }
        inflight++;
        let raw;
        try { raw = await aiPost(AI, '/risk', riskInput(x.l, a.config, { status: x.auto.a, condition: '', observation: x.auto.note, evidence_seen: x.auto.ev, grade: x.auto.grade }, nm), 20 * 60_000); }
        finally { inflight--; }
        await aiRecord('auto', u, raw, { audit: a.id, key: x.key });
        const c = Number(raw?.meta?.cost_usd); if (Number.isFinite(c) && c >= 0) { est = Math.max(est, c); p.spent = Math.round((p.spent + c) * 1000) / 1000; }
        res = riskShape(raw);
        if (res.status === 'ok') reuse.set(rkey(x), res);
      }
      if (res.status === 'ok') {
        await sql.begin(async (tx) => {
          const [row] = await tx`select answers from audits where id = ${a.id} for update`; const v = row.answers?.[x.key];
          if (stateOf(v) !== '' || !v?.auto || v.auto.at !== x.auto.at) return; // answered meanwhile, or a newer run: leave it
          await tx`update audits set answers = ${tx.json({ ...row.answers, [x.key]: { ...v, auto: { ...v.auto, sug: { risks: res.risks, overall: res.overall, now: res.now, at: new Date().toISOString() } } } })} where id = ${a.id}`;
        });
      }
      p.risk_done++;
      await sql`update auto_runs set risk_done = ${p.risk_done} where id = ${r.id}`;
    };
    const queue = [...left]; await Promise.all([0, 1].map(async () => { while (queue.length) await one(queue.shift()); }));
    let message = r.message || '';
    if (p.risk_skipped) message += (message ? ' ' : '') + `${p.risk_skipped} risk suggestions were not made (spending cap US$${AI.autoRunCap} reached or the service is off). Use "Suggest risks and fixes" on those points.`;
    await sql`update auto_runs set status = 'done', finished = now(), risk_done = ${p.risk_done}, message = ${message} where id = ${r.id}`;
    Object.assign(p, { status: 'done', phase: 'done', message, finished: new Date().toISOString() });
    await trail(sql, u, a.id, '', 'Audit Assistant finished', '', '', { drafts: r.drafted, 'already answered (left alone)': r.skipped, 'risk suggestions': p.risk_done, 'cost US$': p.spent });
    log.log(`auto-log ${JSON.stringify({ audit: a.id, run: Number(r.id), drafted: r.drafted, risks: p.risk_done, reused: p.risk_reused, spent: p.spent })}`);
  }
  const rkey = (x) => x.l.point.id + '|' + (x.auto.pack?.findings || []).map((f) => f.what).sort().join('|');

  // connected products: the databases this installation's Audit Assistant reads (from the bridge), cached 10 min
  let prodCache = null;
  async function products(baseHost) {
    if (!on()) return [];
    if (!prodCache || prodCache.at < Date.now() - 10 * 60e3) {
      const r = await bridge('info', {}, 15_000);
      if (r.status !== 'ok' || !Array.isArray(r.databases)) return prodCache?.list || [];
      const seen = new Set(); const list = [];
      for (const d of r.databases) { const p = BY_DB.get(d); if (!p || seen.has(p.id) || p.db === 'master_data') continue; seen.add(p.id);
        const at = baseHost ? 'https://' + (p.sub ? p.sub + '.' : '') + baseHost : '';
        list.push({ id: p.id, name: p.name, url: at ? at + '/' : '', logo: at && p.logo ? at + p.logo : '' }); }
      prodCache = { at: Date.now(), list };
    }
    return prodCache.list;
  }

  let timer = null;
  const startWatcher = () => { if (!timer) { timer = setInterval(() => tick().catch(() => {}), AI.auto?.pollMs || 10_000); timer.unref(); } };
  const stopWatcher = () => { clearInterval(timer); timer = null; };
  return { on, start, status, tick, products, startWatcher, stopWatcher, runLines };
}
