// AI features of Medhanta CLEAR on the platform (round 2, lead 10 Dec 2026): risk + fix suggestions per audit line,
// "Pull corresponding SOPs" per audit point (SOP finder), Ask (library questions) and fix advice. The engines are the
// CLEAR website's Python engines (fixadvice/risk/live, sopdemo/live, rag, fixadvice/live); they are NOT in this image.
// The app reaches them through the CLEAR AI bridge (ops/ai-bridge/bridge.mjs, outside the image) over HTTP:
//   AI_ENGINE_URL = unix:/run/clear-ai/ai.sock   (a socket in a folder mounted into this container; no port anywhere)
//                 | http://<host>:<port>         (a sidecar on an internal network)
// The model API key is never here: the bridge's engines hold it. Optional AI_ENGINE_TOKEN_FILE: a mounted secret file
// whose content is sent as a bearer token (the bridge then refuses calls without it); never logged, never in /api/me.
// Every feature is OFF unless its own setting is "1" AND AI_ENGINE_URL is set:
//   AI_RISK_ENABLED, AI_SOP_ENABLED, AI_ASK_ENABLED, AI_FIX_ENABLED.
// Spend caps (US$, total recorded in the ai_usage table of this installation): AI_RISK_CAP_USD (30), AI_SOP_CAP_USD (20),
// AI_ASK_CAP_USD (10), AI_FIX_CAP_USD (10). AI_AUTO_RUN_CAP_USD (30): per Audit Assistant run (round 3).
// Audit Assistant (round 3): AI_AUTO_ENABLED=1 + AI_ENGINE_URL + AI_AUTO_INSTANCE (the name the bridge knows this
// installation by, e.g. "demo" / "plant": the bridge, not the app, picks the connections file and the reader password).
// Optional AI_AUTO_TOKEN_FILE: a mounted secret file whose content the bridge expects for this installation
// (header x-clear-instance-token). AI_AUTO_RUN_CAP_USD: the risk step's cap per run. AI_AUTO_POLL_SECONDS (10): how often
// the app asks the bridge about running jobs. The risk step also needs AI_RISK_ENABLED (the same engine, as on the website).
// SOP pool: the QMS documents in force (qms report.document_text_v1 through QMS_DATABASE_URL, the manifest's read); with
// no QMS link, or no document in force with USABLE text (round 2b: not only a "Whole document" stub, at least 400
// characters), the configured pool AI_SOP_POOL (name the bridge knows, e.g. "demo") labelled AI_SOP_POOL_LABEL
// (default "Sample SOPs"); the QMS pool is labelled "Plant SOPs (QMS)". Neither: the SOP finder says so.
import http from 'node:http';
import fs from 'node:fs';

export const FEATURES = ['risk', 'sop', 'ask', 'fix'];
const num = (v, d) => { const n = Number(v); return v !== undefined && v !== '' && Number.isFinite(n) && n >= 0 ? n : d; };

/** The AI settings from the environment (server.js). Tests change deps.ai.features / caps at run time. */
export function aiConfig(env) {
  const url = env.AI_ENGINE_URL || '';
  const on = (k) => !!url && env[`AI_${k.toUpperCase()}_ENABLED`] === '1';
  return {
    url, tokenFile: env.AI_ENGINE_TOKEN_FILE || '',
    features: Object.fromEntries(FEATURES.map((k) => [k, on(k)])),
    caps: { risk: num(env.AI_RISK_CAP_USD, 30), sop: num(env.AI_SOP_CAP_USD, 20), ask: num(env.AI_ASK_CAP_USD, 10), fix: num(env.AI_FIX_CAP_USD, 10) },
    autoRunCap: num(env.AI_AUTO_RUN_CAP_USD, 30),
    auto: { on: !!url && env.AI_AUTO_ENABLED === '1' && /^[a-z0-9_-]{1,40}$/.test(env.AI_AUTO_INSTANCE || ''), instance: env.AI_AUTO_INSTANCE || '',
      tokenFile: env.AI_AUTO_TOKEN_FILE || '', pollMs: num(env.AI_AUTO_POLL_SECONDS, 10) * 1000 || 10_000 },
    // a new call is refused when recorded spend + the calls running now x this estimate would pass the cap
    est: { risk: 0.7, sop: 0.6, ask: 0.1, fix: 0.6, auto: 0.7 },
    sopPool: env.AI_SOP_POOL || '', sopPoolLabel: env.AI_SOP_POOL_LABEL || 'Sample SOPs',
    poolTtlMs: 10 * 60e3, // the QMS documents are read again after this long
  };
}

/** POST <path> to the bridge: resolves the engine's JSON, or { status: 'unavailable', message } (never throws). */
export function aiPost(cfg, p, body, timeoutMs, { headers = {}, max = 5_000_000 } = {}) {
  const NA = { status: 'unavailable', message: 'The AI service is not available right now. Please try again later.' };
  return new Promise((ok) => {
    let token = '';
    if (cfg.tokenFile) { try { token = fs.readFileSync(cfg.tokenFile, 'utf8').trim(); } catch { return ok(NA); } }
    const data = Buffer.from(JSON.stringify(body));
    const target = cfg.url.startsWith('unix:') ? { socketPath: cfg.url.slice(5), path: p } : (() => { const u = new URL(p, cfg.url); return { hostname: u.hostname, port: u.port, path: u.pathname }; })();
    const req = http.request({ ...target, method: 'POST', timeout: timeoutMs,
      headers: { 'content-type': 'application/json', 'content-length': data.length, ...(token ? { authorization: 'Bearer ' + token } : {}), ...headers } }, (res) => {
      const parts = []; let n = 0;
      res.on('data', (c) => { n += c.length; if (n > max) req.destroy(); else parts.push(c); });
      res.on('end', () => { if (res.statusCode !== 200) return ok(NA); try { const j = JSON.parse(Buffer.concat(parts).toString('utf8')); ok(j && typeof j === 'object' ? j : NA); } catch { ok(NA); } });
      res.on('error', () => ok(NA));
    });
    req.on('timeout', () => req.destroy());
    req.on('error', () => ok(NA));
    req.end(data);
  });
}
