// CLEAR AI bridge (round 2, lead 10 Dec 2026): the one door from the platform's CLEAR container to the AI engines of the
// CLEAR website, which stay OUTSIDE the image (Python + the model SDK + the API key + the SOP pools). Node 22, no packages.
// It runs on the host (or later as a sidecar) and answers a tiny HTTP protocol:
//   POST /risk  body = the risk engine's request (fixadvice/risk/live/api.py)        -> its JSON
//   POST /sop   body = the SOP finder's request (sopdemo/live/api.py) + pool          -> its JSON | {status:'need_pool'}
//   POST /ask   body = the Ask request (rag/api.py)                                   -> its JSON
//   POST /fix   body = the fix advice request (fixadvice/live/api.py)                 -> its JSON
//   GET  /health                                                                      -> {status:'ok'}
//   POST /auto/start  {instance, payload:{audit_id, period_from, period_to, as_of, points}} -> {status:'running', job}
//   POST /auto/status {instance, job}  -> {status: running|done|failed|unknown, checks_done, checks_total}
//   POST /auto/result {instance, job}  -> {status:'done', result:<live/run.py JSON>} (or the status above)
//   POST /auto/forget {instance, job}  -> {status:'ok'} (the app has stored the result: the files go)
//   POST /auto/info   {instance}       -> {status:'ok', databases:[...]} (the products this installation reads)
// The Audit Assistant (round 3, lead 10 Dec 2026): autoaudit/live/run.py for ONE audit's points against ONE installation's
// own report views. Which installation = which connections file is the bridge's setting, never the app's:
//   BRIDGE_AUTO_INSTANCES = {"demo": {"connections": "<file>", "plant": "<plant.json>", "cards": "<dirs>", "token_file": "<file>"},
//                            "plant": "<connections file>"}       (a string = connections only)
// A connections file names per database an env file with PGHOST/PGPORT/PGUSER/PGDATABASE and PGPASSWORD_FILE (the
// installation's audit_reader password file, e.g. /etc/medhanta/audit-reader-<inst>.pw): run.py reads it on the host as
// root; the container never sees it. token_file (optional, recommended when several installations share one socket):
// the app of that installation must send its content as header "x-clear-instance-token" (AI_AUTO_TOKEN_FILE), so the demo
// app cannot ask for the plant's data. A run may last hours: it runs DETACHED, stdin/stdout/stderr are files in
// BRIDGE_STATE/auto (0700), the job state is a JSON file there, so an app restart (and a bridge restart, if systemd
// leaves the child alone: KillMode=process) loses nothing; a run killed with SIGTERM still prints what it finished
// (marked incomplete). One run per installation + audit at a time, BRIDGE_AUTO_MAX runs at once (default 2), each stopped
// after BRIDGE_AUTO_CAP_MIN minutes (default 360, then SIGTERM = incomplete). Cards: BRIDGE_AUTO_CARDS or the instance's
// "cards", else the engine's default = the set the live runner uses. Finished jobs are kept BRIDGE_AUTO_KEEP_DAYS (7).
// Each call spawns the engine as the CLEAR website does (python3 -I <api.py>, JSON on stdin, JSON on stdout). The engines
// read their own API key and keep their own spend files and caps; this bridge never reads, logs or forwards the key.
// SOP pool: {kind:'named', name} = a pool folder from BRIDGE_POOLS ({"demo": "<dir>"}; "demo" = the engine's own default);
// {kind:'qms', hash, label, rows?} = the platform's QMS documents in force (qms report.document_text_v1, read by the app):
// built once per change with sopdemo/plantpool/build.py (rows through its PLANTPOOL_ROWS hook) and indexed with
// sopdemo/finder/finder.py index (model calls, counted in the SOP finder's spend file and cap; unchanged SOPs keep their
// index). Without rows for an unknown hash it answers {status:'need_pool'} and the app sends them.
// Settings (environment):
//   BRIDGE_SOCKET     unix socket path (default /run/clear-ai/ai.sock); mode 0660, group BRIDGE_SOCKET_GID (default 1000 =
//                     the container's "node" user). Or BRIDGE_PORT (+ BRIDGE_HOST, default 127.0.0.1) for TCP instead.
//   BRIDGE_TOKEN_FILE optional: a file whose content callers must send as "Authorization: Bearer <token>".
//   BRIDGE_STATE      folder for the built QMS pool (default /var/lib/clear-ai).
//   BRIDGE_RISK_CMD, BRIDGE_SOP_CMD, BRIDGE_ASK_CMD, BRIDGE_FIX_CMD, BRIDGE_POOL_BUILD, BRIDGE_FINDER: engine scripts
//                     (defaults: the CLEAR website's, under /root/audit-admin).  BRIDGE_PYTHON (default python3).
//   SOP_LIVE_CAP, RISK_CAP: passed through to the engines (their own caps; defaults US$20 and US$25 in the engines).
// Log: one line per call (route, status, seconds), never any request or answer text.
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { spawn } from 'node:child_process';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';

const AA = '/root/audit-admin';
export function bridgeConfig(env = process.env) {
  return {
    socket: env.BRIDGE_PORT ? null : env.BRIDGE_SOCKET || '/run/clear-ai/ai.sock',
    port: env.BRIDGE_PORT ? Number(env.BRIDGE_PORT) : null, host: env.BRIDGE_HOST || '127.0.0.1',
    gid: env.BRIDGE_SOCKET_GID === undefined ? 1000 : Number(env.BRIDGE_SOCKET_GID),
    tokenFile: env.BRIDGE_TOKEN_FILE || '', state: env.BRIDGE_STATE || '/var/lib/clear-ai', python: env.BRIDGE_PYTHON || 'python3',
    cmd: { risk: env.BRIDGE_RISK_CMD || `${AA}/fixadvice/risk/live/api.py`, sop: env.BRIDGE_SOP_CMD || `${AA}/sopdemo/live/api.py`,
      ask: env.BRIDGE_ASK_CMD || `${AA}/rag/api.py`, fix: env.BRIDGE_FIX_CMD || `${AA}/fixadvice/live/api.py` },
    poolBuild: env.BRIDGE_POOL_BUILD || `${AA}/sopdemo/plantpool/build.py`, finder: env.BRIDGE_FINDER || `${AA}/sopdemo/finder/finder.py`,
    sopSpend: env.BRIDGE_SOP_SPEND || `${AA}/sopdemo/live/spend.json`,
    pools: (() => { try { return JSON.parse(env.BRIDGE_POOLS || '{}'); } catch { return {}; } })(),
    autoCmd: env.BRIDGE_AUTO_CMD || `${AA}/autoaudit/live/run.py`, autoCards: env.BRIDGE_AUTO_CARDS || '',
    autoInstances: (() => { try { const o = JSON.parse(env.BRIDGE_AUTO_INSTANCES || '{}'); return o && typeof o === 'object' && !Array.isArray(o) ? o : {}; } catch { return {}; } })(),
    autoMax: Number(env.BRIDGE_AUTO_MAX) > 0 ? Number(env.BRIDGE_AUTO_MAX) : 2, autoCapMin: Number(env.BRIDGE_AUTO_CAP_MIN) > 0 ? Number(env.BRIDGE_AUTO_CAP_MIN) : 360,
    autoKeepDays: Number(env.BRIDGE_AUTO_KEEP_DAYS) > 0 ? Number(env.BRIDGE_AUTO_KEEP_DAYS) : 7,
    timeout: { risk: 20 * 60e3, sop: 8 * 60e3, ask: 60e3, fix: 15 * 60e3, build: 30 * 60e3 },
  };
}
const NA = { status: 'unavailable', message: 'The AI service is not available right now. Please try again later.' };

// one engine run: JSON in, JSON out (anything else = unavailable); stderr is dropped (it may hold text)
function run(C, script, args, input, env, ms) {
  return new Promise((ok) => {
    const ch = spawn(C.python, ['-I', script, ...args], { stdio: ['pipe', 'pipe', 'ignore'], env: { ...process.env, ...env } });
    let out = ''; const timer = setTimeout(() => ch.kill('SIGKILL'), ms);
    ch.stdout.on('data', (d) => { out += d; if (out.length > 20e6) ch.kill('SIGKILL'); });
    ch.on('error', () => {});
    ch.on('close', (code) => { clearTimeout(timer); ok({ code, out }); });
    ch.stdin.on('error', () => {}); ch.stdin.end(input);
  });
}
const json = (s) => { try { const j = JSON.parse(s); return j && typeof j === 'object' && !Array.isArray(j) ? j : null; } catch { return null; } };

// The QMS pool: one folder, rebuilt when the documents in force change (hash from the app), one build at a time.
let building = Promise.resolve();
async function qmsPool(C, pool) {
  const dir = path.join(C.state, 'qms-pool'); const hf = path.join(C.state, 'qms-pool.hash');
  const have = () => { try { return fs.readFileSync(hf, 'utf8').trim() === pool.hash && fs.existsSync(path.join(dir, 'index.md')); } catch { return false; } };
  if (have()) return { dir };
  if (!Array.isArray(pool.rows)) return { need: true };
  const job = building.then(async () => {
    if (have()) return { dir };
    fs.mkdirSync(C.state, { recursive: true, mode: 0o700 });
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'clear-pool-')); const rf = path.join(tmp, 'rows.json');
    try {
      fs.writeFileSync(rf, JSON.stringify(pool.rows), { mode: 0o600 });
      const b = await run(C, C.poolBuild, [dir], '', { PLANTPOOL_ROWS: rf }, C.timeout.build);
      const built = json(b.out);
      if (b.code !== 0 || !built) return { fail: NA };
      if (!built.kept) return { fail: { status: 'unavailable', message: 'No SOP in force in QMS has readable text yet (scanned files have no text).' } };
      const ix = await run(C, C.finder, ['index', dir], '', { SOP_SPEND: C.sopSpend, SOP_CAP: process.env.SOP_LIVE_CAP || '20' }, C.timeout.build);
      if (ix.code !== 0 || !fs.existsSync(path.join(dir, 'index.md'))) return { fail: { status: 'unavailable', message: 'The SOP finder could not read the SOPs right now (usage limit or service error). Please ask your administrator.' } };
      fs.writeFileSync(hf, pool.hash + '\n');
      return { dir };
    } finally { fs.rmSync(tmp, { recursive: true, force: true }); }
  });
  building = job.catch(() => {});
  return job;
}

async function handle(C, kind, body) {
  if (kind !== 'sop') { const r = await run(C, C.cmd[kind], [], JSON.stringify(body), {}, C.timeout[kind]); return json(r.out) || NA; }
  const { pool, ...req } = body; const env = {};
  if (pool?.kind === 'qms' && typeof pool.hash === 'string' && /^[0-9a-f]{64}$/.test(pool.hash)) {
    const p = await qmsPool(C, pool);
    if (p.need) return { status: 'need_pool' };
    if (p.fail) return p.fail;
    Object.assign(env, { SOP_POOL: p.dir, SOP_POOL_LABEL: String(pool.label || 'SOPs in force (QMS)').slice(0, 80) });
  } else if (pool?.kind === 'named') {
    const dir = C.pools[pool.name];
    if (dir) Object.assign(env, { SOP_POOL: dir }); else if (pool.name !== 'demo') return { status: 'unavailable', message: 'This SOP library is not set up.' };
    if (pool.label) env.SOP_POOL_LABEL = String(pool.label).slice(0, 80);
  } else return { status: 'unavailable', message: 'No SOP library given.' };
  const r = await run(C, C.cmd.sop, [], JSON.stringify(req), env, C.timeout.sop);
  return json(r.out) || NA;
}

// ---------- Audit Assistant jobs (round 3) ----------
const JOB_RE = /^[0-9a-f]{24}$/; const DAY_RE = /^\d{4}-\d{2}-\d{2}$/; const POINT_RE = /^[A-Za-z0-9_.:-]{1,60}$/;
function instanceOf(C, name) {
  if (typeof name !== 'string' || !/^[a-z0-9_-]{1,40}$/.test(name)) return null;
  const v = Object.hasOwn(C.autoInstances, name) ? C.autoInstances[name] : null;
  if (typeof v === 'string') return { connections: v };
  return v && typeof v === 'object' && typeof v.connections === 'string' ? v : null;
}
const autoDir = (C) => { const d = path.join(C.state, 'auto'); fs.mkdirSync(d, { recursive: true, mode: 0o700 }); return d; };
const jobFile = (C, id, ext) => path.join(autoDir(C), `${id}.${ext}`);
const readJob = (C, id) => { try { return JSON.parse(fs.readFileSync(jobFile(C, id, 'json'), 'utf8')); } catch { return null; } };
const writeJob = (C, j) => { const f = jobFile(C, j.id, 'json'); fs.writeFileSync(f + '.tmp', JSON.stringify(j), { mode: 0o600 }); fs.renameSync(f + '.tmp', f); };
// alive = the pid is still THIS engine run (a pid can be reused after a long time)
function alive(C, j) {
  if (!j.pid) return false;
  try { process.kill(j.pid, 0); } catch { return false; }
  try { return fs.readFileSync(`/proc/${j.pid}/cmdline`, 'utf8').includes(C.autoCmd); } catch { return true; }
}
function progressOf(C, id) { // the last "AA_PROGRESS n M" line of the engine's stderr; nothing else of it is used
  let t = ''; try { const fd = fs.openSync(jobFile(C, id, 'err'), 'r'); const st = fs.fstatSync(fd); const n = Math.min(st.size, 4096);
    const b = Buffer.alloc(n); fs.readSync(fd, b, 0, n, st.size - n); fs.closeSync(fd); t = b.toString('utf8'); } catch { return {}; }
  const m = [...t.matchAll(/^AA_PROGRESS (\d+) (\d+)$/gm)].at(-1); return m ? { checks_done: Number(m[1]), checks_total: Number(m[2]) } : {};
}
// a running job whose process ended: its stdout is the answer (a run stopped with SIGTERM prints what it finished)
function settle(C, j) {
  if (j.status !== 'running') return j;
  if (alive(C, j)) {
    if (Date.now() - Date.parse(j.started) > C.autoCapMin * 60e3 && !j.stopped) { try { process.kill(j.pid, 'SIGTERM'); } catch {} j.stopped = new Date().toISOString(); writeJob(C, j); }
    return j;
  }
  let out = ''; try { out = fs.readFileSync(jobFile(C, j.id, 'out'), 'utf8'); } catch {}
  const r = json(out.trim().split('\n').at(-1) || '');
  Object.assign(j, { status: r ? 'done' : 'failed', finished: new Date().toISOString(), pid: null }); writeJob(C, j);
  return j;
}
const allJobs = (C) => { try { return fs.readdirSync(autoDir(C)).filter((f) => /^[0-9a-f]{24}\.json$/.test(f)).map((f) => readJob(C, f.slice(0, 24))).filter(Boolean); } catch { return []; } };
function autoClean(C) { // finished jobs older than the keep time go (their files may hold record ids)
  const old = Date.now() - C.autoKeepDays * 86400e3;
  for (const j of allJobs(C)) if (j.status !== 'running' && Date.parse(j.finished || j.started) < old) autoForget(C, j.id);
}
function autoForget(C, id) { for (const e of ['json', 'in', 'out', 'err']) fs.rmSync(jobFile(C, id, e), { force: true }); }
function autoStart(C, inst, name, payload) {
  const p = payload && typeof payload === 'object' ? payload : {};
  const pts = Array.isArray(p.points) ? p.points : null;
  if (!DAY_RE.test(p.period_from || '') || !DAY_RE.test(p.period_to || '') || (p.as_of && !DAY_RE.test(p.as_of)) || !pts || !pts.length || pts.length > 5000
    || !pts.every((x) => typeof x === 'string' && POINT_RE.test(x)) || !/^[A-Za-z0-9_-]{1,40}$/.test(String(p.audit_id ?? ''))) return { status: 'unavailable', message: 'Bad Audit Assistant request.' };
  autoClean(C);
  const running = allJobs(C).map((j) => settle(C, j)).filter((j) => j.status === 'running');
  const same = running.find((j) => j.instance === name && j.audit === String(p.audit_id));
  if (same) return { status: 'running', job: same.id, already: true };
  if (running.length >= C.autoMax) return { status: 'busy', message: 'The Audit Assistant is busy with other audits. Please try again later.' };
  const id = crypto.randomBytes(12).toString('hex');
  const q = { audit_id: `${name}-${p.audit_id}`, period_from: p.period_from, period_to: p.period_to, as_of: p.as_of || p.period_to, points: pts };
  fs.writeFileSync(jobFile(C, id, 'in'), JSON.stringify(q), { mode: 0o600 });
  const fd = (e, flag) => fs.openSync(jobFile(C, id, e), flag, 0o600);
  const io = [fd('in', 'r'), fd('out', 'w'), fd('err', 'w')];
  const env = { ...process.env, AA_CONNECTIONS: inst.connections, AA_PARTIAL_DIR: path.join(autoDir(C), 'partial') };
  if (inst.plant) env.AA_PLANT = inst.plant;
  if (inst.cards || C.autoCards) env.AA_CARDS = inst.cards || C.autoCards;
  let ch;
  try { ch = spawn(C.python, ['-I', C.autoCmd], { detached: true, stdio: io, env }); } finally { for (const f of io) fs.closeSync(f); }
  const j = { id, instance: name, audit: String(p.audit_id), started: new Date().toISOString(), pid: ch.pid || null, status: ch.pid ? 'running' : 'failed', points: pts.length };
  writeJob(C, j);
  ch.on('error', () => {});
  ch.on('exit', () => { const k = readJob(C, id); if (k) settle(C, k); });
  ch.unref();
  return { status: 'running', job: id };
}
async function handleAuto(C, op, body, headers) {
  const name = body.instance; const inst = instanceOf(C, name);
  if (!inst) return { status: 'unavailable', message: 'The Audit Assistant is not set up for this installation.' };
  if (inst.token_file) {
    let tok = ''; try { tok = fs.readFileSync(inst.token_file, 'utf8').trim(); } catch {}
    if (!tok || headers['x-clear-instance-token'] !== tok) return { status: 'unavailable', message: 'The Audit Assistant is not set up for this installation.' };
  }
  if (op === 'info') { try { return { status: 'ok', databases: Object.keys(JSON.parse(fs.readFileSync(inst.connections, 'utf8'))).filter((k) => /^[a-z0-9_]{1,60}$/.test(k)).sort() }; } catch { return { status: 'ok', databases: [] }; } }
  if (op === 'start') return autoStart(C, inst, name, body.payload);
  const id = String(body.job || ''); const j0 = JOB_RE.test(id) ? readJob(C, id) : null;
  if (!j0 || j0.instance !== name) return { status: 'unknown' };
  if (op === 'forget') { if (j0.status === 'running' && alive(C, j0)) return { status: 'running' }; autoForget(C, id); return { status: 'ok' }; }
  const j = settle(C, j0);
  const st = { status: j.status, started: j.started, finished: j.finished || null, ...progressOf(C, id) };
  if (op === 'status' || j.status !== 'done') return st;
  let out = ''; try { out = fs.readFileSync(jobFile(C, id, 'out'), 'utf8'); } catch {}
  return { ...st, result: json(out.trim().split('\n').at(-1) || '') || { status: 'unavailable', message: 'The Audit Assistant could not run.' } };
}

export function bridgeServer(C) {
  return http.createServer((req, res) => {
    const reply = (code, o) => { res.writeHead(code, { 'content-type': 'application/json' }); res.end(JSON.stringify(o)); };
    if (req.method === 'GET' && req.url === '/health') return reply(200, { status: 'ok' });
    const kind = { '/risk': 'risk', '/sop': 'sop', '/ask': 'ask', '/fix': 'fix' }[req.url] || (/^\/auto\/(start|status|result|forget|info)$/.test(req.url) ? req.url.slice(1) : null);
    if (req.method !== 'POST' || !kind) return reply(404, { error: 'not found' });
    if (C.tokenFile) {
      let tok = ''; try { tok = fs.readFileSync(C.tokenFile, 'utf8').trim(); } catch {}
      if (!tok || req.headers.authorization !== 'Bearer ' + tok) return reply(401, { error: 'unauthorized' });
    }
    const parts = []; let n = 0;
    req.on('data', (c) => { n += c.length; if (n > 64e6) { reply(413, { error: 'too large' }); req.destroy(); } else parts.push(c); });
    req.on('end', async () => {
      if (res.headersSent) return;
      const body = json(Buffer.concat(parts).toString('utf8')); if (!body) return reply(400, { error: 'bad json' });
      const t0 = Date.now(); const r = await (kind.startsWith('auto/') ? handleAuto(C, kind.slice(5), body, req.headers) : handle(C, kind, body)).catch(() => NA);
      if (kind === 'auto/status' && r.status === 'running') return reply(200, r); // polled often: not logged
      console.log(`clear-ai ${kind} ${typeof r.status === 'string' ? r.status.slice(0, 20) : '?'} ${((Date.now() - t0) / 1000).toFixed(1)}s`);
      reply(200, r);
    });
  });
}

export function startBridge(C = bridgeConfig()) {
  const srv = bridgeServer(C);
  if (C.socket) {
    fs.mkdirSync(path.dirname(C.socket), { recursive: true });
    try { fs.unlinkSync(C.socket); } catch {}
    srv.listen(C.socket, () => { fs.chmodSync(C.socket, 0o660); if (process.getuid?.() === 0 && Number.isInteger(C.gid)) fs.chownSync(C.socket, 0, C.gid); });
  } else srv.listen(C.port, C.host);
  return srv;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const srv = startBridge();
  srv.on('listening', () => console.log('clear-ai bridge listening'));
  for (const sig of ['SIGINT', 'SIGTERM']) process.on(sig, () => srv.close(() => process.exit(0)));
}
