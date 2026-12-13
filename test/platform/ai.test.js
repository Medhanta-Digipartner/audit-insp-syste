// AI features on the platform (round 2, lead 10 Dec 2026): risk + fix suggestions per line, "Pull corresponding SOPs" per
// point (SOP pool = the QMS documents in force through qms report.document_text_v1, else the configured pool), Ask and fix
// advice. Each OFF by default and switched on per feature; reached through the CLEAR AI bridge (ops/ai-bridge/bridge.mjs)
// over a unix socket with a token from a file; the engines are stand-ins (test/platform/fakes: no model call, no spend).
// Round 1 access rules stay: only the person who may answer a point (auditor right) runs risk / SOP for it.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { startPlatform } from './harness.js';
import { readyTemplate } from './_tpl.js';
import { startBridge, bridgeConfig } from '../../ops/ai-bridge/bridge.mjs';
const { auditLines } = await import('../../public/select.js');
const DATA = JSON.parse(fs.readFileSync(new URL('../../data/items.json', import.meta.url)));
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'clear-ai-'));
const F = (f) => new URL('./fakes/' + f, import.meta.url).pathname;
process.env.FAKE_OUT = tmp;
const sock = path.join(tmp, 'ai.sock'), tok = path.join(tmp, 'token');
fs.writeFileSync(tok, 'tok-' + Math.random().toString(36).slice(2) + '\n', { mode: 0o600 });
const bridge = startBridge(bridgeConfig({ BRIDGE_SOCKET: sock, BRIDGE_SOCKET_GID: '', BRIDGE_TOKEN_FILE: tok, BRIDGE_STATE: path.join(tmp, 'state'),
  BRIDGE_RISK_CMD: F('risk.py'), BRIDGE_SOP_CMD: F('sop.py'), BRIDGE_ASK_CMD: F('ask.py'), BRIDGE_FIX_CMD: F('fix.py'), BRIDGE_POOL_BUILD: F('build.py'), BRIDGE_FINDER: F('finder.py'),
  BRIDGE_SOP_SPEND: path.join(tmp, 'spend.json') }));
await new Promise((r) => bridge.on('listening', r));
const P = await startPlatform('ai-'); const db = P.auditSu; const AI = P.deps.ai;
const U = {}; const C = {};
for (const [k, role] of [['hod', 'qa'], ['ld', 'lead'], ['m1', 'member'], ['m2', 'member'], ['m3', 'member'], ['ap', 'approver']]) { const b = await P.person(k, role); U[k] = b.sub; C[k] = P.as(b); }
test.after(async () => { bridge.close(); await P.close(); fs.rmSync(tmp, { recursive: true, force: true }); });
const sleep = (ms) => new Promise((ok) => setTimeout(ok, ms));
const wait = async (Cx, kind, job) => { for (let i = 0; i < 200; i++) { const r = await Cx('GET', `/api/${kind}/${job}`); if (r.j?.status !== 'running') return r.j; await sleep(100); } throw new Error('timeout'); };

// a points audit, QS area: auditor m1, verifier m2, re-verifier m3
const tid = await readyTemplate(C.hod, C.ld, U.ld, { name: 'AI', config: { mode: 'points', markets: ['india'], plants: ['oral-solid'] } });
const aid = (await C.hod('POST', '/api/audits', { template_id: tid, name: 'AI audit', flow: true })).j.id;
const lines = auditLines(DATA, (await C.hod('GET', '/api/audits/' + aid)).j.config);
const qs = lines.filter((l) => l.area === 'QS' && l.kind === 'point' && l.point.clauses.length); const k = qs[0].key, k2 = qs[1].key;
assert.equal((await C.ld('POST', `/api/audits/${aid}/assign`, { areas: { QS: { answerer: U.m1, verifier: U.m2, reverifier: U.m3 } } })).status, 200);
assert.equal((await C.ld('POST', `/api/audits/${aid}/start`, {})).status, 200);
const obs = 'Five loose pre-printed labels were found in the product fridge.';
const risk = (Cx, b) => Cx('POST', `/api/audits/${aid}/risk`, { key: k, a: 'Not compliant', note: obs, ...b });
const sop = (Cx, b) => Cx('POST', `/api/audits/${aid}/sop`, { key: k, observation: obs, ...b });
const on = () => { Object.assign(AI, { url: 'unix:' + sock, tokenFile: tok }); for (const f of ['risk', 'sop', 'ask', 'fix']) AI.features[f] = true; };

test('AI features are OFF by default (no setting = off); the access rules apply even when off', async () => {
  assert.equal(AI.url, ''); assert.deepEqual(AI.features, { risk: false, sop: false, ask: false, fix: false });
  assert.deepEqual(AI.caps, { risk: 30, sop: 20, ask: 10, fix: 10 }, 'the same caps as the CLEAR website (risk US$30, SOP US$20)');
  const me = (await C.m1('GET', '/api/me')).j; assert.deepEqual([me.risk, me.sop, me.ask, me.fix, me.auto], [false, false, false, false, false]);
  assert.equal((await risk(C.m1)).j.status, 'unavailable'); assert.equal((await sop(C.m1)).j.status, 'unavailable');
  assert.equal((await C.m1('POST', '/api/ask', { question: 'water for injection?' })).j.status, 'unavailable');
  assert.equal((await C.m1('POST', '/api/fix', { observation: obs })).j.status, 'unavailable');
  for (const who of ['hod', 'ld', 'm2', 'ap']) { assert.equal((await risk(C[who])).status, 403, 'risk ' + who); assert.equal((await sop(C[who])).status, 403, 'sop ' + who); }
  assert.equal((await db`select count(*)::int as n from ai_usage where employee_id is not null`)[0].n, 0, 'nothing spent');
  // a feature switched on without the engine address stays off (src/ai.js aiConfig)
  const { aiConfig } = await import('../../src/ai.js');
  assert.deepEqual(aiConfig({ AI_RISK_ENABLED: '1' }).features.risk, false);
  assert.deepEqual(aiConfig({ AI_RISK_ENABLED: '1', AI_ENGINE_URL: 'unix:/x' }).features, { risk: true, sop: false, ask: false, fix: false });
  assert.equal(aiConfig({ AI_SOP_CAP_USD: '5' }).caps.sop, 5);
});

test('risk suggestions: only whoever may answer the line, job + poll, suggestion confirmed / edited in the trail, cost in the ledger', async () => {
  on();
  assert.equal((await C.m1('GET', '/api/me')).j.risk, true);
  assert.equal((await risk(C.m2)).status, 403, 'the verifier does not answer it');
  assert.equal((await risk(C.hod)).status, 403); assert.equal((await risk(C.ld)).status, 403); assert.equal((await risk(C.ap)).status, 403);
  assert.equal((await risk(C.m1, { a: 'Compliant' })).status, 400, 'not for met points');
  assert.equal((await risk(C.m1, { note: 'short' })).status, 400, 'needs an observation');
  let r = await risk(C.m1, { a: 'Partially compliant' }); assert.equal(r.j.status, 'running', JSON.stringify(r.j)); const job1 = r.j.job;
  assert.equal((await C.m2('GET', '/api/risk/' + job1)).status, 404, 'own jobs only');
  const s = await wait(C.m1, 'risk', job1);
  assert.equal(s.status, 'ok'); assert.equal(s.overall.level, 'High'); assert.equal(s.meta, undefined, 'the cost stays in the ledger');
  assert.deepEqual(s.now, ['Quarantine the loose labels.']); assert.equal(s.risks.length, 2);
  assert.equal(s.risks[0].mitigation, '• Lock all labels in one store.\n• Reconcile labels per batch.'); assert.match(s.risks[0].why, /^because/);
  // broken engine answers never reach the page as risks
  assert.equal((await wait(C.m1, 'risk', (await risk(C.m1, { note: obs + ' GARBAGE' })).j.job)).status, 'unavailable');
  assert.equal((await wait(C.m1, 'risk', (await risk(C.m1, { note: obs + ' BADLEVEL' })).j.job)).status, 'unavailable');
  // the auditor confirms R1, changes R2's level, adds an own risk
  const sg = s.risks; const line = (b) => C.m1('POST', `/api/audits/${aid}/line`, b);
  r = await line({ key: k, action: 'answer', a: 'Partially compliant', note: obs, sug: job1, risks: [{ ...sg[0], si: 0 }, { ...sg[1], level: 'Low', si: 1 }, { risk: 'Own risk', level: 'Low', mitigation: '' }] });
  assert.equal(r.status, 200, JSON.stringify(r.j)); const v = r.j.v;
  assert.deepEqual(v.risks.map((x) => x.src), ['suggested', 'edited', 'manual']); assert.equal(v.risks[1].sl, 'Medium'); assert.equal(v.sug.overall.level, 'High');
  let tr = (await C.ap('GET', `/api/audits/${aid}/trail`)).j.filter((t) => t.line_key === k).at(-1);
  assert.equal(tr.detail['risk suggestion'], 'new'); assert.equal(tr.detail['confirmed as suggested'], 1); assert.equal(tr.detail.changed, 'R2 level Medium → Low'); assert.equal(tr.detail['own risks added'], 1);
  r = await line({ key: k, action: 'answer', a: 'Partially compliant', note: obs, risks: [{ ...v.risks[0], risk: 'Loose labels on wrong batch.' }] });
  tr = (await C.ap('GET', `/api/audits/${aid}/trail`)).j.filter((t) => t.line_key === k).at(-1);
  assert.equal(tr.detail['risk suggestion'], 'kept'); assert.equal(tr.detail.changed, 'R1 text'); assert.equal(tr.detail.removed, 'R2 (Medium)');
  // a job of another line is not this line's suggestion: rows with si count as own
  r = await line({ key: k2, action: 'answer', a: 'Not compliant', note: obs, sug: job1, risks: [{ ...sg[0], si: 0 }] });
  assert.equal(r.j.v.risks[0].src, 'manual'); assert.equal(r.j.v.sug, undefined);
  // the verifier accepts / rejects each risk row (round 1 rule) on a suggested answer too
  assert.equal((await C.m2('POST', `/api/audits/${aid}/line`, { key: k, action: 'verify', rd: [{ ok: true }] })).status, 200);
  // ledger: one row per finished call, the reported cost, no text
  const L = await db`select feature, employee_id::text as who, audit_id, line_key, status, cost_usd::float8 as c from ai_usage where feature = 'risk' and audit_id = ${aid} order by id`;
  assert.equal(L.length, 3); assert.deepEqual(L.map((x) => x.status), ['answered', 'unavailable', 'answered']);
  assert.deepEqual([L[0].who, Number(L[0].audit_id), L[0].line_key, L[0].c], [U.m1, aid, k, 0.01]);
  assert.ok(!JSON.stringify(await db`select * from ai_usage`).includes('labels'), 'no observation text in the ledger');
  // at most 2 running, then busy
  const j1 = (await risk(C.m1, { key: k2, note: obs + ' SLOW' })).j.job, j2 = (await risk(C.m1, { key: k2, note: obs + ' SLOW' })).j.job;
  r = await risk(C.m1, { key: k2 }); assert.equal(r.status, 429); assert.match(r.j.error, /busy/);
  await wait(C.m1, 'risk', j1); await wait(C.m1, 'risk', j2);
});

test('spend cap: a feature stops when its recorded spend would pass the cap (setting AI_<FEATURE>_CAP_USD)', async () => {
  on(); const cap = AI.caps.risk;
  const [{ s }] = await db`select sum(cost_usd)::float8 as s from ai_usage where feature = 'risk'`;
  AI.caps.risk = s + 0.5; // the next call is estimated at US$0.7
  const r = await risk(C.m1, { key: k2 }); assert.equal(r.status, 429); assert.match(r.j.error, /spending limit \(US\$/);
  AI.caps.risk = cap;
});

test('Pull corresponding SOPs: the QMS documents in force are the pool (sent once per change), trail without text, status never set', async () => {
  on(); AI.poolTtlMs = 0;
  await P.qmsSu`delete from doc_section`;
  for (const [n, pos, no, t, txt, st] of [['QA-001', 1, '1', 'Purpose', 'Line clearance before packing.', 'effective'], ['QA-001', 2, '5.2', 'Line clearance', 'Clear the line; a second person checks. ' + 'The supervisor records each step. '.repeat(14), 'effective'],
    ['QA-002', 1, '0', 'Whole document', 'Short.', 'effective'], ['QA-009', 1, '1', 'Draft', 'Never read: a draft.', 'draft']])
    await P.qmsSu`insert into doc_section (number, revision, title, status, effective_date, section_no, section_title, section_text, section_position) values (${n}, '02', ${'SOP ' + n}, ${st}, '2026-11-01', ${no}, ${t}, ${txt}, ${pos})`;
  assert.equal((await C.m1('GET', '/api/me')).j.sop, true);
  for (const who of ['m2', 'hod', 'ld', 'ap']) assert.equal((await sop(C[who], { key: k2 })).status, 403, who);
  assert.equal((await sop(C.m1, { key: k2, observation: 'short' })).status, 400); assert.equal((await sop(C.m1, { key: 'P:nope' })).status, 400);
  // k is verified now (not answerable): the auditor's next point
  const before = (await C.ap('GET', '/api/audits/' + aid)).j.answers[k2];
  let r = await sop(C.m1, { key: k2 }); assert.equal(r.j.status, 'running', JSON.stringify(r.j));
  assert.equal((await C.m2('GET', '/api/sop/' + r.j.job)).status, 404, 'own jobs only');
  let res = await wait(C.m1, 'sop', r.j.job);
  assert.equal(res.status, 'answered'); assert.equal(res.verdict, 'GAP'); assert.equal(res.pool_label, 'Plant SOPs (QMS)'); assert.equal(res.label, 'Plant SOPs (QMS)'); assert.equal(res.meta, undefined);
  let got = JSON.parse(fs.readFileSync(path.join(tmp, 'sop-in.json'), 'utf8'));
  assert.equal(got.req.question, qs[1].point.question); assert.equal(got.req.observation, obs); assert.ok(got.req.clauses[0].text); assert.equal(got.req.pool, undefined, 'the pool is not passed to the engine');
  assert.equal(got.pool, path.join(tmp, 'state', 'qms-pool')); assert.equal(got.label, 'Plant SOPs (QMS)');
  const rows = JSON.parse(fs.readFileSync(path.join(got.pool, 'rows.json'), 'utf8'));
  assert.deepEqual([...new Set(rows.map((x) => x.number))], ['QA-001'], 'documents in force with usable text only (no draft, no "Whole document" stub)');
  assert.equal(fs.readFileSync(path.join(tmp, 'builds'), 'utf8'), '1');
  // the same documents: no new build (the bridge keeps the pool by its hash; the rows are not sent again)
  res = await wait(C.m1, 'sop', (await sop(C.m1, { key: k2, observation: obs + ' MISSING' })).j.job);
  assert.equal(res.verdict, 'MISSING'); assert.equal(res.suggested_sop.title, 'Label control and reconciliation');
  assert.equal(fs.readFileSync(path.join(tmp, 'builds'), 'utf8'), '1');
  // a changed document in force: rebuilt once
  await P.qmsSu`update doc_section set section_text = section_text || ' Rev 3.' where number = 'QA-001' and section_no = '5.2'`;
  await wait(C.m1, 'sop', (await sop(C.m1, { key: k2 })).j.job);
  assert.equal(fs.readFileSync(path.join(tmp, 'builds'), 'utf8'), '2');
  // nothing answered; trail "SOP check: <verdict> (<label>)" without text
  await sleep(200);
  assert.deepEqual((await C.ap('GET', '/api/audits/' + aid)).j.answers[k2], before, 'the status is never set by the server');
  const tr = (await C.ap('GET', `/api/audits/${aid}/trail`)).j.filter((t) => t.action.startsWith('SOP check'));
  assert.deepEqual(tr.map((t) => t.action), ['SOP check: GAP (Plant SOPs (QMS))', 'SOP check: MISSING (Plant SOPs (QMS))', 'SOP check: GAP (Plant SOPs (QMS))']);
  assert.ok(tr.every((t) => t.line_key === k2)); assert.ok(!JSON.stringify(tr).includes('fridge'), 'no observation in the trail');
  assert.equal((await db`select count(*)::int as n from ai_usage where feature = 'sop' and audit_id = ${aid}`)[0].n, 3);
  // round 2b: QMS gives rows, but no SOP with usable text (only a "Whole document" stub and a draft): the configured pool
  // (AI_SOP_POOL), else a clear message; the result says which pool was searched
  await P.qmsSu`delete from doc_section where number = 'QA-001'`;
  assert.ok((await P.qmsSu`select count(*)::int as n from report.document_text_v1`)[0].n > 0, 'the view still returns rows');
  assert.match((await sop(C.m1, { key: k2 })).j.message, /no SOPs to search/i);
  const { aiConfig } = await import('../../src/ai.js');
  Object.assign(AI, { sopPool: 'demo', sopPoolLabel: aiConfig({ AI_SOP_POOL: 'demo' }).sopPoolLabel });
  res = await wait(C.m1, 'sop', (await sop(C.m1, { key: k2 })).j.job);
  assert.equal(res.pool_label, 'Sample SOPs'); got = JSON.parse(fs.readFileSync(path.join(tmp, 'sop-in.json'), 'utf8'));
  assert.equal(got.pool, '', 'the engine\'s own demo pool'); assert.equal(got.label, 'Sample SOPs');
  assert.equal((await C.ap('GET', `/api/audits/${aid}/trail`)).j.filter((t) => t.action.startsWith('SOP check')).at(-1).action, 'SOP check: GAP (Sample SOPs)');
  // no rows at all: the same fall-back
  await P.qmsSu`delete from doc_section`;
  assert.equal((await wait(C.m1, 'sop', (await sop(C.m1, { key: k2 })).j.job)).pool_label, 'Sample SOPs');
  // the QMS link cut: "connection off", not a silent fall-back
  await P.qmsSu`insert into doc_section (number, revision, title, section_no, section_title, section_text, section_position) values ('QA-001', '03', 'SOP', '1', 'A', 'Text one.', 1)`;
  await P.qmsSu`select platform.set_link('audit_app', array['document_text_v1'], false, 'CC-A4', 'test: link cut')`;
  r = await sop(C.m1, { key: k2 }); assert.equal(r.status, 503); assert.match(r.j.error, /Connection to QMS is off/);
  await P.qmsSu`select platform.set_link('audit_app', array['document_text_v1'], true, 'CC-A5', 'test: link back')`;
  // the old SOP finder route (no screen): HoD only
  assert.equal((await C.m1('POST', '/api/sop', { point: qs[1].point.id, observation: obs })).status, 403);
  r = await C.hod('POST', '/api/sop', { point: qs[1].point.id, observation: obs }); assert.equal(r.j.status, 'running', JSON.stringify(r.j)); await wait(C.hod, 'sop', r.j.job);
  AI.poolTtlMs = 10 * 60e3;
});

test('Ask and fix advice: switched on per feature, role pages as on the website, cost in the ledger', async () => {
  on();
  assert.equal((await C.ld('POST', '/api/ask', { question: 'water for injection?' })).status, 403, 'not a lead auditor page');
  assert.equal((await C.ap('POST', '/api/fix', { observation: obs })).status, 403, 'fix advice: HoD and audit team');
  const me = (await C.ap('GET', '/api/me')).j; assert.deepEqual([me.ask, me.fix], [true, false]);
  let r = await C.m1('POST', '/api/ask', { question: 'water for injection?', market: ['india', 'mars'] });
  assert.equal(r.j.status, 'answered'); assert.equal(r.j.meta, undefined);
  r = await C.m1('POST', '/api/fix', { observation: obs, plants: ['oral-solid'] }); assert.equal(r.j.status, 'running');
  const f = await wait(C.m1, 'fix', r.j.job); assert.equal(f.status, 'answered'); assert.ok(f.plant);
  assert.equal((await C.m2('GET', '/api/fix/' + r.j.job)).status, 404);
  const L = await db`select feature, cost_usd::float8 as c from ai_usage where feature in ('ask', 'fix') and employee_id is not null order by id`;
  assert.deepEqual(L.map((x) => [x.feature, x.c]), [['ask', 0.01], ['fix', 0.03]]);
  // switched off again per feature: the others stay on
  AI.features.ask = false; assert.equal((await C.m1('POST', '/api/ask', { question: 'water?' })).j.status, 'unavailable'); assert.equal((await C.m1('GET', '/api/me')).j.fix, true);
});

test('the bridge refuses a caller without its token (the page then says "not available")', async () => {
  on(); const good = AI.tokenFile; const bad = path.join(tmp, 'bad'); fs.writeFileSync(bad, 'wrong');
  AI.tokenFile = bad;
  const r = await C.m1('POST', '/api/ask', { question: 'water for injection?' }); assert.equal(r.j.status, 'unavailable'); assert.match(r.j.message, /not available/);
  AI.tokenFile = path.join(tmp, 'missing'); assert.equal((await C.m1('POST', '/api/ask', { question: 'water for injection?' })).j.status, 'unavailable');
  AI.tokenFile = good;
  // the health answer and /api/me never show the engine address or the token
  const me = JSON.stringify((await C.m1('GET', '/api/me')).j); assert.ok(!me.includes('sock') && !me.includes('tok-'));
});
