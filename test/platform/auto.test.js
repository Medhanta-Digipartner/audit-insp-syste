// Audit Assistant on the platform (round 3, lead 10 Dec 2026): the HoD runs it on one audit; the engine (stand-in for
// autoaudit/live/run.py: test/platform/fakes/autoaudit.py, no database, no model call, no spend) gets ONLY that audit's
// points and the connections file of THIS installation (the bridge's setting, with a per-installation token); the run
// lives in auto_runs + the bridge's state folder, so an app restart (and a bridge restart) loses nothing; drafts on
// unanswered points only; the AI risk step within AI_AUTO_RUN_CAP_USD, reusing suggestions; the report page as on the
// website; access: HoD runs; HoD + final approver read; audit team and lead see nothing of it.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { startPlatform } from './harness.js';
import { readyTemplate, leadAudit } from './_tpl.js';
import { startBridge, bridgeConfig } from '../../ops/ai-bridge/bridge.mjs';
import { aiPost, aiConfig } from '../../src/ai.js';
import { createApp } from '../../src/app.js';
const { auditLines } = await import('../../public/select.js');
const DATA = JSON.parse(fs.readFileSync(new URL('../../data/items.json', import.meta.url)));
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'clear-auto-'));
const F = (f) => new URL('./fakes/' + f, import.meta.url).pathname;
process.env.FAKE_OUT = tmp;
const mode = (m) => fs.writeFileSync(path.join(tmp, 'auto-mode'), m);
const last = () => JSON.parse(fs.readFileSync(path.join(tmp, 'auto-last.json'), 'utf8'));
const sleep = (ms) => new Promise((ok) => setTimeout(ok, ms));

// two installations, each with its own reader env files + password file (as /etc/medhanta/audit-reader-<inst>.pw)
const conns = {};
for (const inst of ['demo', 'plant']) {
  const d = path.join(tmp, inst); fs.mkdirSync(d);
  fs.writeFileSync(path.join(d, 'reader.pw'), 'pw-' + inst + '\n', { mode: 0o600 });
  const c = {};
  for (const db of ['identity', 'deviations', inst === 'demo' ? 'logbook' : 'qms']) {
    fs.writeFileSync(path.join(d, db + '.env'), `PGHOST=127.0.0.1\nPGPORT=5440\nPGUSER=ext_audit_reader\nPGDATABASE=${db}\nPGPASSWORD_FILE=${path.join(d, 'reader.pw')}\n`);
    c[db] = path.join(d, db + '.env');
  }
  conns[inst] = path.join(tmp, `connections-${inst}.json`); fs.writeFileSync(conns[inst], JSON.stringify(c));
}
const sock = path.join(tmp, 'ai.sock'), tok = path.join(tmp, 'token'), demoTok = path.join(tmp, 'demo.token');
fs.writeFileSync(tok, 'tok-' + Math.random().toString(36).slice(2) + '\n', { mode: 0o600 });
fs.writeFileSync(demoTok, 'demo-' + Math.random().toString(36).slice(2) + '\n', { mode: 0o600 });
const state = path.join(tmp, 'state');
const benv = { BRIDGE_SOCKET: sock, BRIDGE_SOCKET_GID: '', BRIDGE_TOKEN_FILE: tok, BRIDGE_STATE: state, BRIDGE_RISK_CMD: F('risk.py'), BRIDGE_AUTO_CMD: F('autoaudit.py'),
  BRIDGE_AUTO_INSTANCES: JSON.stringify({ demo: { connections: conns.demo, token_file: demoTok }, plant: conns.plant }) };
let bridge = startBridge(bridgeConfig(benv));
await new Promise((r) => bridge.on('listening', r));

const P = await startPlatform('auto-'); const db = P.auditSu; const AI = P.deps.ai; const app = P.app;
const U = {}; const C = {};
for (const [k, role] of [['hod', 'qa'], ['ld', 'lead'], ['m1', 'member'], ['m2', 'member'], ['m3', 'member'], ['ap', 'approver']]) { const b = await P.person(k, role); U[k] = b.sub; C[k] = P.as(b); }
test.after(async () => { bridge.close(); await P.close(); fs.rmSync(tmp, { recursive: true, force: true }); });

// a points audit with 12 QS points (the rest removed by the lead); auditor m1, verifier m2, re-verifier m3
const all = auditLines(DATA, { mode: 'points', markets: ['india'], plants: [], audiences: ['manufacturer'], removed: {} }).filter((l) => l.kind === 'point');
const keep = all.filter((l) => l.area === 'QS').slice(0, 12).map((l) => l.key);
const removed = Object.fromEntries(all.filter((l) => !keep.includes(l.key)).map((l) => [l.key, 'not in this test audit']));
const tid = await readyTemplate(C.hod, C.ld, U.ld, { name: 'Auto', config: { mode: 'points', markets: ['india'], plants: [] } }, { removed });
const newAudit = async (name) => {
  const id = await leadAudit(C.hod, C.ld, U.ld, tid, name);
  assert.equal((await C.ld('POST', `/api/audits/${id}/assign`, { areas: { QS: { answerer: U.m1, verifier: U.m2, reverifier: U.m3 } } })).status, 200);
  assert.equal((await C.ld('POST', `/api/audits/${id}/start`, {})).status, 200);
  return id;
};
const aid = await newAudit('Assistant audit');
const lines = auditLines(DATA, (await C.hod('GET', '/api/audits/' + aid)).j.config).filter((l) => l.kind === 'point');
assert.deepEqual(lines.map((l) => l.key).sort(), [...keep].sort());
const period = { period_from: '2026-08-01', period_to: '2026-11-30' };
const on = (inst = 'demo') => { Object.assign(AI, { url: 'unix:' + sock, tokenFile: tok }); AI.features.risk = true; AI.auto = { on: true, instance: inst, tokenFile: inst === 'demo' ? demoTok : '', pollMs: 10_000 }; };
const runOf = async (id) => (await db`select * from auto_runs where audit_id = ${id} order by id desc limit 1`)[0];
async function untilDone(id, A = app, ms = 60_000) {
  for (const t0 = Date.now(); Date.now() - t0 < ms;) { await A.auto.tick(); await sleep(150); const r = await runOf(id); if (!['running', 'risks'].includes(r.status)) return r; }
  throw new Error('run did not finish');
}
const jobs = () => (fs.existsSync(path.join(state, 'auto')) ? fs.readdirSync(path.join(state, 'auto')).filter((f) => f.endsWith('.json')) : []);

test('off by default: no setting = off; the access rules apply even when off', async () => {
  assert.deepEqual(aiConfig({}).auto.on, false);
  assert.equal(aiConfig({ AI_AUTO_ENABLED: '1', AI_AUTO_INSTANCE: 'demo' }).auto.on, false, 'no engine address');
  assert.equal(aiConfig({ AI_AUTO_ENABLED: '1', AI_ENGINE_URL: 'unix:/x' }).auto.on, false, 'no installation name');
  const c = aiConfig({ AI_AUTO_ENABLED: '1', AI_ENGINE_URL: 'unix:/x', AI_AUTO_INSTANCE: 'plant', AI_AUTO_RUN_CAP_USD: '12' });
  assert.equal(c.auto.on, true); assert.equal(c.auto.instance, 'plant'); assert.equal(c.autoRunCap, 12);
  assert.equal((await C.hod('GET', '/api/me')).j.auto, false);
  assert.equal((await C.hod('POST', `/api/audits/${aid}/auto`, period)).j.status, 'unavailable');
  assert.deepEqual((await C.hod('GET', `/api/audits/${aid}/auto`)).j, { status: 'none' });
  assert.deepEqual((await C.hod('GET', '/api/products')).j, { products: [] });
  for (const who of ['m2', 'ld', 'ap']) assert.equal((await C[who]('POST', `/api/audits/${aid}/auto`, period)).status, 403, 'POST ' + who);
  assert.equal((await C.m1('POST', `/api/audits/${aid}/auto`, period)).j.status, 'unavailable', 'the auditor (owner 14 Dec): same "off" answer');
  assert.equal((await C.ld('GET', `/api/audits/${aid}/auto`)).status, 403, 'GET ld');
  assert.deepEqual((await C.m1('GET', `/api/audits/${aid}/auto`)).j, { status: 'none' }, 'the auditor: his own runs only');
  assert.equal((await db`select count(*)::int as n from auto_runs where audit_id = ${aid}`)[0].n, 0);
});

test('bridge: the installation decides the connections file; unknown installation, wrong token or a bad request = nothing runs', async () => {
  const cfg = { url: 'unix:' + sock, tokenFile: tok };
  const H = { headers: { 'x-clear-instance-token': fs.readFileSync(demoTok, 'utf8').trim() } };
  const pl = { audit_id: '1', ...period, points: ['B0001-P1'] };
  assert.equal((await aiPost(cfg, '/auto/info', { instance: 'nowhere' }, 5000)).status, 'unavailable');
  assert.equal((await aiPost(cfg, '/auto/info', { instance: 'demo' }, 5000)).status, 'unavailable', 'demo needs its token');
  assert.equal((await aiPost(cfg, '/auto/info', { instance: 'demo' }, 5000, { headers: { 'x-clear-instance-token': 'wrong' } })).status, 'unavailable');
  assert.deepEqual((await aiPost(cfg, '/auto/info', { instance: 'demo' }, 5000, H)).databases, ['deviations', 'identity', 'logbook']);
  assert.deepEqual((await aiPost(cfg, '/auto/info', { instance: 'plant' }, 5000)).databases, ['deviations', 'identity', 'qms']);
  assert.equal((await aiPost({ ...cfg, tokenFile: '' }, '/auto/info', { instance: 'plant' }, 5000)).status, 'unavailable', 'the bridge token too');
  for (const bad of [{ ...pl, points: [] }, { ...pl, points: ['x; rm -rf /'] }, { ...pl, period_from: 'yesterday' }, { ...pl, audit_id: '../x' }])
    assert.equal((await aiPost(cfg, '/auto/start', { instance: 'plant', payload: bad }, 5000)).status, 'unavailable', JSON.stringify(bad));
  assert.equal((await aiPost(cfg, '/auto/status', { instance: 'plant', job: '0123456789abcdef01234567' }, 5000)).status, 'unknown');
  assert.equal(jobs().length, 0);
});

test('a run: only this audit\'s points, this installation\'s connections, drafts on unanswered points, risk step, report, trail', async () => {
  on('demo'); mode('ok');
  // m1 answers one point first: the Assistant leaves it alone
  const k0 = lines[0].key;
  assert.equal((await C.m1('POST', `/api/audits/${aid}/line`, { key: k0, action: 'answer', a: 'Compliant', note: 'Seen on site.' })).status, 200);
  assert.equal((await C.hod('GET', '/api/me')).j.auto, true);
  assert.equal((await C.m1('GET', '/api/me')).j.auto, true, 'flag only: the route is the HoD\'s');
  for (const who of ['m2', 'm3', 'ld', 'ap']) assert.equal((await C[who]('POST', `/api/audits/${aid}/auto`, period)).status, 403, who + ' (verifiers do not run it)');
  assert.equal((await C.hod('POST', `/api/audits/${aid}/auto`, { period_from: '2026-12-01', period_to: '2026-01-01' })).status, 400);
  const r0 = await C.hod('POST', `/api/audits/${aid}/auto`, period);
  assert.equal(r0.status, 200, JSON.stringify(r0.j)); assert.equal(r0.j.status, 'running'); assert.equal(r0.j.phase, 'checks');
  assert.equal((await C.hod('POST', `/api/audits/${aid}/auto`, period)).status, 409, 'one run per audit at a time');
  const r = await untilDone(aid);
  assert.equal(r.status, 'done', r.message); assert.match(r.engine_job, /^[0-9a-f]{24}$/);
  const L = last();
  assert.equal(L.connections, conns.demo, 'the demo installation\'s connections file'); assert.equal(L.pw_ok, true, 'run.py could read the reader password (on the host)');
  assert.deepEqual(L.points.sort(), lines.map((l) => l.key.slice(2)).sort(), 'ONLY this audit\'s points'); assert.deepEqual(L.period, ['2026-08-01', '2026-11-30']);
  assert.equal(L.audit_id, 'demo-' + aid); assert.equal(L.cards, '', 'the engine\'s default card set = the one the live runner uses');
  assert.equal(r.findings.length, 12, 'the extra point outside the audit is dropped'); assert.equal(r.card_set, 'fakecards001');
  assert.equal(r.drafted, 11); assert.equal(r.skipped, 1);
  assert.deepEqual(r.counts, { 'Not compliant': 3, 'Partially compliant': 3, Compliant: 2, 'Needs a person on site': 2, 'Cannot check from data': 2 });
  assert.equal(r.findings[0].status, 'Not compliant', 'not compliant first');
  assert.equal(jobs().length, 0, 'the bridge forgets the job once the app has stored it');
  // drafts
  const [{ answers }] = await db`select answers from audits where id = ${aid}`;
  assert.equal(answers[k0].a, 'Compliant'); assert.equal(answers[k0].auto, undefined, 'the answered point is left alone');
  const notMet = lines.slice(1).filter((l) => ['Not compliant', 'Partially compliant'].includes(answers[l.key].auto?.a));
  assert.equal(notMet.length, 5, 'k0 was the first Not compliant: answered, so 5 left');
  for (const l of notMet) { assert.equal(answers[l.key].auto.sug.risks.length, 2, 'risk suggestion on the draft'); assert.equal(answers[l.key].st, undefined, 'still a draft'); }
  assert.equal(r.risk_done, 5);
  const usage = await db`select feature, audit_id, employee_id, cost_usd::float8 as c from ai_usage where feature = 'auto' and audit_id = ${aid}`;
  assert.equal(usage.length, 5); assert.ok(usage.every((x) => Number(x.audit_id) === aid && x.employee_id === U.hod && x.c === 0.01));
  // the progress panel and the report (HoD may read it while the audit is open; final approver too)
  const st = (await C.hod('GET', `/api/audits/${aid}/auto`)).j;
  assert.equal(st.status, 'done'); assert.equal(st.drafted, 11); assert.equal(st.risk_done, 5);
  assert.equal((await C.ap('GET', `/api/audits/${aid}/auto`)).status, 200);
  const runs = (await C.hod('GET', `/api/audits/${aid}/runs`)).j; assert.equal(runs.length, 1); assert.equal(runs[0].status, 'done');
  const rep = (await C.ap('GET', `/api/audits/${aid}/runs/${runs[0].id}`)).j;
  assert.equal(rep.findings.length, 12); const nc = rep.findings.find((f) => f.key === notMet[0].key);
  assert.equal(nc.sug.risks[0].level, 'High', 'the AI risk table on the report'); assert.match(nc.summary, /record/); assert.deepEqual(nc.d.products, ['Deviations & CAPA (DIVE)', 'Platform (core)']);
  assert.equal((await C.hod('GET', `/api/audits/${aid}/runs/${runs[0].id}/export.xlsx`)).status, 200);
  assert.equal((await C.ld('GET', `/api/audits/${aid}/runs`)).status, 403); assert.equal((await C.ld('GET', `/api/audits/${aid}/runs/${runs[0].id}`)).status, 403);
  for (const who of ['m1', 'm2']) { assert.deepEqual((await C[who]('GET', `/api/audits/${aid}/runs`)).j, [], who + ': not his run'); assert.equal((await C[who]('GET', `/api/audits/${aid}/runs/${runs[0].id}`)).status, 404, who); }
  // trail (read after close by the HoD; the approver may read it now)
  const tr = (await C.ap('GET', `/api/audits/${aid}/trail`)).j.map((t) => t.action);
  assert.ok(tr.includes('Audit Assistant started') && tr.includes('Audit Assistant finished')); assert.equal(tr.filter((x) => x === 'Audit Assistant draft').length, 11);
  // the auditor sees the draft on his point and answers it himself
  const mine = (await C.m1('GET', '/api/audits/' + aid)).j; assert.equal(mine.answers[notMet[0].key].auto.a, answers[notMet[0].key].auto.a);
  // connected products: the databases of THIS installation
  assert.deepEqual((await C.hod('GET', '/api/products')).j.products.map((p) => p.name), ['Deviations & CAPA (DIVE)', 'Platform (core)', 'Logbook']);
});

test('a second run reuses the risk suggestions of identical findings (no new AI call)', async () => {
  const before = (await db`select count(*)::int as n from ai_usage where feature = 'auto'`)[0].n;
  assert.equal((await C.hod('POST', `/api/audits/${aid}/auto`, period)).status, 200);
  const r = await untilDone(aid);
  assert.equal(r.status, 'done'); assert.equal(r.risk_done, 5);
  assert.equal((await db`select count(*)::int as n from ai_usage where feature = 'auto'`)[0].n, before, 'nothing spent');
  const st = (await C.hod('GET', `/api/audits/${aid}/auto`)).j; assert.equal(st.risk_reused, 5);
  const rep = (await C.hod('GET', `/api/audits/${aid}/runs/${r.id}`)).j; assert.ok(rep.findings.filter((f) => f.sug).length === 5, 'the report shows the reused suggestions');
});

test('every point of the audit is in the report: points with no automated check are listed, neutral, in their own tile (round 3c)', async () => {
  on('demo'); mode('nocard');
  const id = await newAudit('No cards');
  assert.equal((await C.hod('POST', `/api/audits/${id}/auto`, period)).status, 200);
  const r = await untilDone(id); mode('ok');
  assert.equal(r.status, 'done', r.message); assert.equal(r.drafted, 1, 'a draft only where the engine had a check');
  assert.deepEqual(r.counts, { 'Not compliant': 1, 'No automated check': 11 });
  assert.equal(r.findings.length, 12, 'all 12 points of the audit, not 1');
  const rep = (await C.hod('GET', `/api/audits/${id}/runs/${r.id}`)).j;
  assert.equal(rep.findings.length, 12); assert.deepEqual(rep.counts, r.counts);
  const nc = rep.findings.filter((f) => f.status === 'No automated check');
  assert.equal(nc.length, 11); assert.deepEqual(nc.map((f) => f.key).sort(), lines.slice(1).map((l) => l.key).sort());
  for (const f of nc) { assert.equal(f.summary, 'No automated check: a person must audit this.'); assert.equal(f.grade, ''); assert.ok(f.point && f.area); }
  const [{ answers }] = await db`select answers from audits where id = ${id}`;
  for (const l of lines.slice(1)) assert.equal(answers[l.key]?.auto, undefined, 'no draft on a point with no check');
  assert.equal((await C.hod('GET', `/api/audits/${id}/runs`)).j[0].counts['No automated check'], 11, 'the run list counts them too');
  // run Excel: one row per point of the audit
  const x = await C.hod('GET', `/api/audits/${id}/runs/${r.id}/export.xlsx`); assert.equal(x.status, 200);
  const ExcelJS = (await import('exceljs')).default; const wb = new ExcelJS.Workbook(); await wb.xlsx.load(await x.arrayBuffer());
  const ws = wb.getWorksheet('Findings'); const rows = []; ws.eachRow((row, n) => n > 1 && rows.push(row.values));
  assert.equal(rows.length, 12); assert.equal(rows.filter((v) => v[1] === 'No automated check' && /a person must audit this/.test(v[5])).length, 11);
  // a run stored before this fix (only the checked points saved) is completed when read
  await db`update auto_runs set findings = ${db.json(r.findings.filter((f) => f.status !== 'No automated check'))}, counts = ${db.json({ 'Not compliant': 1 })} where id = ${r.id}`;
  const old = (await C.ap('GET', `/api/audits/${id}/runs/${r.id}`)).j;
  assert.equal(old.findings.length, 12); assert.equal(old.counts['No automated check'], 11);
});

test('a long run survives an app restart and a bridge restart (state in the database + BRIDGE_STATE)', async () => {
  const id2 = await newAudit('Long run'); mode('slow');
  assert.equal((await C.hod('POST', `/api/audits/${id2}/auto`, period)).status, 200);
  app.auto.stopWatcher(); // the old app process is gone from here on
  for (let i = 0; i < 40 && !(await runOf(id2)).engine_job; i++) { await app.auto.tick(); await sleep(100); }
  const job = (await runOf(id2)).engine_job; assert.match(job, /^[0-9a-f]{24}$/);
  await sleep(700);
  // progress while running
  await app.auto.tick(); await sleep(200);
  const pr = (await C.hod('GET', `/api/audits/${id2}/auto`)).j; assert.equal(pr.status, 'running'); assert.equal(pr.phase, 'checks'); assert.ok(pr.checks_total === 13 && pr.checks_done >= 1, JSON.stringify(pr));
  // the bridge restarts (same state folder): the detached engine keeps going and is found again
  await new Promise((ok) => bridge.close(ok)); bridge = startBridge(bridgeConfig(benv)); await new Promise((ok) => bridge.on('listening', ok));
  // a new app (as after a container restart): nothing in memory, it finds the running row and finishes it
  const app2 = createApp({ ...P.deps, autoWatcher: false });
  const r = await untilDone(id2, app2);
  assert.equal(r.status, 'done', r.message); assert.equal(r.engine_job, job, 'the same engine run, not a second one'); assert.equal(r.findings.length, 12); assert.equal(r.drafted, 12);
  mode('ok');
});

test('the cap per run, the other installation, an engine that fails', async () => {
  // plant installation (no instance token), cap 0: drafts but no AI call
  on('plant'); AI.autoRunCap = 0;
  const id3 = await newAudit('Plant run');
  assert.equal((await C.hod('POST', `/api/audits/${id3}/auto`, period)).status, 200);
  const r = await untilDone(id3);
  assert.equal(last().connections, conns.plant); assert.equal(r.status, 'done'); assert.equal(r.risk_done, 0); assert.match(r.message, /spending cap US\$0 reached/);
  assert.equal((await db`select count(*)::int as n from ai_usage where feature = 'auto' and audit_id = ${id3}`)[0].n, 0);
  AI.autoRunCap = 30;
  // the engine answers "unavailable" / garbage: the run fails with a plain message, no drafts
  for (const [m, re] of [['fail', /No connection to the plant data/], ['garbage', /could not run/]]) {
    mode(m); const id = await newAudit('Fail ' + m);
    assert.equal((await C.hod('POST', `/api/audits/${id}/auto`, period)).status, 200);
    const f = await untilDone(id); assert.equal(f.status, 'failed'); assert.match(f.message, re); assert.equal(f.drafted, 0);
    const s = (await C.hod('GET', `/api/audits/${id}/auto`)).j; assert.equal(s.status, 'failed'); assert.match(s.message, re);
  }
  mode('ok');
  // the bridge does not know this installation: the run fails at once
  AI.auto.instance = 'nowhere'; const id4 = await newAudit('Unknown installation');
  assert.equal((await C.hod('POST', `/api/audits/${id4}/auto`, period)).status, 200);
  assert.match((await untilDone(id4)).message, /not set up for this installation/);
  // a withdrawn audit cannot be run
  assert.equal((await C.hod('DELETE', '/api/audits/' + id4, { reason: 'test only' })).status, 200);
  on('demo'); assert.ok([404, 409].includes((await C.hod('POST', `/api/audits/${id4}/auto`, period)).status));
});

// owner 14 Dec 2026: the AUDITOR of points in a started audit runs the Assistant on HIS points only (area assignment +
// single-point overrides); drafts only on his unanswered points; his own status and reports, his points only
test('an auditor runs the Audit Assistant on his own points only', async () => {
  on('demo'); mode('ok'); AI.autoRunCap = 30;
  const m4 = await P.person('m4', 'member'); U.m4 = m4.sub; C.m4 = P.as(m4);
  // not started yet: the team does not have the audit
  const planned = await leadAudit(C.hod, C.ld, U.ld, tid, 'Planned');
  assert.equal((await C.ld('POST', `/api/audits/${planned}/assign`, { areas: { QS: { answerer: U.m1, verifier: U.m2 } } })).status, 200);
  assert.equal((await C.m1('POST', `/api/audits/${planned}/auto`, period)).status, 404, 'not started');
  // started: QS to m1 (verifier m2, re-verifier m3); two single points to m4
  const id = await leadAudit(C.hod, C.ld, U.ld, tid, 'Auditor run');
  const ls = auditLines(DATA, (await C.hod('GET', '/api/audits/' + id)).j.config).filter((l) => l.kind === 'point');
  const m4keys = [ls[1].key, ls[2].key]; const m1keys = ls.map((l) => l.key).filter((k) => !m4keys.includes(k));
  assert.equal((await C.ld('POST', `/api/audits/${id}/assign`, { areas: { QS: { answerer: U.m1, verifier: U.m2, reverifier: U.m3 } },
    lines: Object.fromEntries(m4keys.map((k) => [k, { answerer: U.m4 }])) })).status, 200);
  assert.equal((await C.ld('POST', `/api/audits/${id}/start`, {})).status, 200);
  const k0 = m1keys[0];
  assert.equal((await C.m1('POST', `/api/audits/${id}/line`, { key: k0, action: 'answer', a: 'Compliant', note: 'Seen on site.' })).status, 200);
  for (const who of ['m2', 'm3', 'ld', 'ap']) assert.equal((await C[who]('POST', `/api/audits/${id}/auto`, period)).status, 403, who);
  const r0 = await C.m1('POST', `/api/audits/${id}/auto`, period); assert.equal(r0.status, 200, JSON.stringify(r0.j)); assert.equal(r0.j.status, 'running');
  assert.equal((await C.m4('POST', `/api/audits/${id}/auto`, period)).status, 409, 'one run per audit at a time');
  assert.equal((await C.hod('POST', `/api/audits/${id}/auto`, period)).status, 409);
  const r = await untilDone(id);
  assert.equal(r.status, 'done', r.message); assert.deepEqual(r.scope.sort(), [...m1keys].sort());
  assert.deepEqual(last().points.sort(), m1keys.map((k) => k.slice(2)).sort(), 'the engine got ONLY his points');
  assert.equal(r.drafted, m1keys.length - 1); assert.equal(r.skipped, 1, 'his answered point left alone');
  const [{ answers }] = await db`select answers from audits where id = ${id}`;
  for (const k of m4keys) assert.equal(answers[k], undefined, 'nothing on another auditor\'s points');
  assert.equal(answers[k0].auto, undefined); assert.ok(m1keys.slice(1).every((k) => answers[k].auto && answers[k].st === undefined), 'drafts on his unanswered points');
  const usage = await db`select employee_id from ai_usage where feature = 'auto' and audit_id = ${id}`;
  assert.ok(usage.length > 0 && usage.every((x) => x.employee_id === U.m1), 'the risk step is in his name (same cap per run)');
  // status and reports: his own, his points only; others see nothing of it
  const st = (await C.m1('GET', `/api/audits/${id}/auto`)).j; assert.equal(st.status, 'done'); assert.equal(st.drafted, m1keys.length - 1);
  assert.deepEqual((await C.m4('GET', `/api/audits/${id}/auto`)).j, { status: 'none' });
  const mr = (await C.m1('GET', `/api/audits/${id}/runs`)).j; assert.equal(mr.length, 1);
  const rep = (await C.m1('GET', `/api/audits/${id}/runs/${mr[0].id}`)).j;
  assert.deepEqual(rep.findings.map((f) => f.key).sort(), [...m1keys].sort(), 'the report lists only his points');
  assert.equal((await C.m1('GET', `/api/audits/${id}/runs/${mr[0].id}/export.xlsx`)).status, 200);
  assert.deepEqual((await C.m4('GET', `/api/audits/${id}/runs`)).j, []); assert.equal((await C.m4('GET', `/api/audits/${id}/runs/${mr[0].id}`)).status, 404);
  // the HoD sees the run (its scope only) and still runs the whole audit; drafts then land on the points nobody answered
  const hr = (await C.hod('GET', `/api/audits/${id}/runs/${mr[0].id}`)).j; assert.equal(hr.findings.length, m1keys.length);
  assert.equal((await C.hod('POST', `/api/audits/${id}/auto`, period)).status, 200);
  const w = await untilDone(id); assert.equal(w.scope, null); assert.equal(last().points.length, ls.length, 'whole audit');
  const tr = (await C.ap('GET', `/api/audits/${id}/trail`)).j.find((t) => t.action === 'Audit Assistant started' && t.detail['on the points of']);
  assert.equal(tr.detail['on the points of'], 'User m1'); assert.equal(tr.detail.points, m1keys.length);
});
