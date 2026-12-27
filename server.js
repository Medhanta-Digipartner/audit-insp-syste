// Medhanta CLEAR on the Medhanta platform: starts the app (platform only since round 1, 10 Dec 2026; the standalone
// sale is the CLEAR website, web/). Environment, as the platform's apply writes it: AUDIT_DATABASE_URL (PostgreSQL),
// sign-on through core (OIDC_ISSUER, OIDC_CLIENT_SECRET, OIDC_REDIRECT_URI; OIDC_CLIENT_ID default "audit"), PORT 3000
// on 0.0.0.0; links: IDENTITY_DATABASE_URL (employee_v1 + permission_grant_v1: people and their audit rights),
// MASTER_DATA_DATABASE_URL (room_v1, equipment_v1, product_v1). SITE_NAME: the site's name shown in audits.
// QMS_DATABASE_URL (document_text_v1: the SOP finder's pool). RECRUITMENT_DATABASE_URL (TIDE training_v1: auditor
// qualification, D60; unset = results entered in CLEAR). AI features (round 2): each OFF unless switched on, see
// src/ai.js (AI_ENGINE_URL, AI_<FEATURE>_ENABLED, AI_<FEATURE>_CAP_USD, AI_ENGINE_TOKEN_FILE, AI_SOP_POOL). Audit
// Assistant (round 3, src/auto.js): AI_AUTO_ENABLED=1 + AI_AUTO_INSTANCE (+ AI_AUTO_TOKEN_FILE, AI_AUTO_RUN_CAP_USD).
// AUDIT_PRODUCTS_HOST: the host the connected products live under (default: this app's host from OIDC_REDIRECT_URI minus
// its first label, e.g. audit.demo.example -> demo.example).
// MEDHANTA_SIMULATED=1: a simulated plant whose clock runs on fictional dates; every screen says so.
import http from 'node:http';
import { fileURLToPath } from 'node:url';
import { createApp, VERSION } from './src/app.js';
import { pgStore } from './src/store-pg.js';
import { oidcSignOn } from './src/signon.js';
import { coreLinks } from './src/core-links.js';
import { aiConfig } from './src/ai.js';
import { tideLink } from './src/quals.js';

const env = process.env;
const nz = (v) => (v === undefined || v === '' ? undefined : v);

export async function start() {
  if (!nz(env.AUDIT_DATABASE_URL)) throw new Error('AUDIT_DATABASE_URL is required');
  for (const k of ['OIDC_ISSUER', 'OIDC_CLIENT_SECRET', 'OIDC_REDIRECT_URI']) if (!nz(env[k])) throw new Error(`${k} is required`);
  const links = coreLinks({ identityUrl: nz(env.IDENTITY_DATABASE_URL), masterDataUrl: nz(env.MASTER_DATA_DATABASE_URL), qmsUrl: nz(env.QMS_DATABASE_URL) });
  const deps = { mode: 'platform', store: pgStore(env.AUDIT_DATABASE_URL), links, tide: tideLink(nz(env.RECRUITMENT_DATABASE_URL)), siteName: nz(env.SITE_NAME), ai: aiConfig(env),
    signOn: oidcSignOn({ issuer: env.OIDC_ISSUER.replace(/\/$/, ''), clientId: nz(env.OIDC_CLIENT_ID) || 'audit', clientSecret: env.OIDC_CLIENT_SECRET, redirectUri: env.OIDC_REDIRECT_URI }),
    productsHost: nz(env.AUDIT_PRODUCTS_HOST) || (() => { try { const h = new URL(env.OIDC_REDIRECT_URI).hostname; return /^[\d.]+$/.test(h) || h.split('.').length < 3 ? '' : h.split('.').slice(1).join('.'); } catch { return ''; } })(),
    cookieSecure: env.COOKIE_SECURE !== 'false', host: nz(env.HOST) || '0.0.0.0', port: Number(env.PORT || 3000) };
  const app = createApp({ ...deps, dataFile: env.WEB_DATA, simulated: env.MEDHANTA_SIMULATED === '1' });
  const server = http.createServer(app.handler);
  const prune = setInterval(() => deps.store.pruneSessions(15).catch(() => {}), 10 * 60e3);
  prune.unref();
  server.on('close', () => { clearInterval(prune); deps.store.close(); deps.links?.close(); deps.tide?.close(); });
  return { server, deps, app };
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const { server, deps, app } = await start();
  server.listen(deps.port, deps.host, () => console.log(`Medhanta CLEAR ${VERSION} (${deps.mode}) on http://${deps.host}:${deps.port} (data ${app.DATA.version}, ${app.DATA.items.length} items)`));
  for (const sig of ['SIGINT', 'SIGTERM']) process.on(sig, () => server.close(() => process.exit(0)));
}
