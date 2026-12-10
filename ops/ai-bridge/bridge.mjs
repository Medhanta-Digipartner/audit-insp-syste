// CLEAR AI bridge (round 2, lead 10 Dec 2026): the one door from the platform's CLEAR container to the AI engines of the
// CLEAR website, which stay OUTSIDE the image (Python + the model SDK + the API key + the SOP pools). Node 22, no packages.
// It runs on the host (or later as a sidecar) and answers a tiny HTTP protocol:
//   POST /risk  body = the risk engine's request (fixadvice/risk/live/api.py)        -> its JSON
//   POST /sop   body = the SOP finder's request (sopdemo/live/api.py) + pool          -> its JSON | {status:'need_pool'}
//   POST /ask   body = the Ask request (rag/api.py)                                   -> its JSON
//   POST /fix   body = the fix advice request (fixadvice/live/api.py)                 -> its JSON
//   GET  /health                                                                      -> {status:'ok'}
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

export function bridgeServer(C) {
  return http.createServer((req, res) => {
    const reply = (code, o) => { res.writeHead(code, { 'content-type': 'application/json' }); res.end(JSON.stringify(o)); };
    if (req.method === 'GET' && req.url === '/health') return reply(200, { status: 'ok' });
    const kind = { '/risk': 'risk', '/sop': 'sop', '/ask': 'ask', '/fix': 'fix' }[req.url];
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
      const t0 = Date.now(); const r = await handle(C, kind, body).catch(() => NA);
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
