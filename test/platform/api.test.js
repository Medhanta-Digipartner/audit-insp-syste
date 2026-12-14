// End-to-end API test on a throwaway DB: login, template (remove with reason, company item), audit, answers, export, scoping.
// Ported to the platform harness (round 1, 10 Dec 2026; the standalone installation was dropped): A = the HoD,
// B = an audit team member on nothing (need to know instead of company scoping).
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { startPlatform } from './harness.js';
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'mac-'));
const DATA = JSON.parse(fs.readFileSync(new URL('../../data/items.json', import.meta.url)));
const P = await startPlatform('api-'); const { base, deps } = P;
const people = { 'a@x.test': await P.person('a', 'qa'), 'b@x.test': await P.person('b', 'member'), 'lead@x.test': await P.person('lead', 'lead', 'A lead') };
const LEAD_A = P.ids.lead;
const J = (C) => async (m, u, b) => { const r = await C(m, u, b); r.j = await r.json().catch(() => null); return r; };
async function login(email) { const b = people[email]; return (m, u, body) => b.go(base + u, { method: m, headers: { 'X-Requested-With': 'mac' }, body: body ? JSON.stringify(body) : undefined }); }
test.after(() => { P.close(); fs.rmSync(tmp, { recursive: true }); });

test('no login -> 401; no CSRF header -> 403', async () => {
  assert.equal((await fetch(base + '/api/templates')).status, 401);
  assert.equal((await fetch(base + '/api/templates', { method: 'POST', body: '{}' })).status, 403);
  const A = await login('a@x.test'); const r = await A('POST', '/api/templates', { name: 'x', config: { markets: ['india'] }, lead: LEAD_A });
  assert.equal(r.status, 200);
  assert.equal((await people['a@x.test'].go(base + '/api/templates', { method: 'POST', body: '{}' })).status, 403, 'signed in, but no X-Requested-With');
});

test('health: serverTime always; simulated only on a simulated plant (MEDHANTA_SIMULATED=1)', async () => {
  const h = await (await fetch(base + '/api/health')).json();
  assert.equal(h.status, 'ok'); assert.equal(h.simulated, undefined); assert.ok(!Number.isNaN(Date.parse(h.serverTime)));
  const { createApp } = await import('../../src/app.js');
  const sim = http.createServer(createApp({ ...deps, simulated: true }).handler);
  await new Promise((r) => sim.listen(0, '127.0.0.1', r));
  try {
    const s = await (await fetch(`http://127.0.0.1:${sim.address().port}/api/health`)).json();
    assert.equal(s.simulated, true); assert.ok(!Number.isNaN(Date.parse(s.serverTime)));
  } finally { sim.close(); }
});

test('data file: no internal texts, counts match merged', async () => {
  const r = await fetch(base + '/data/items.json', { headers: { 'accept-encoding': 'gzip' } });
  const s = await r.text();
  assert.ok(!s.includes('also_texts') && !s.includes('sources.json'));
  assert.equal(DATA.items.length, 4032);
  assert.equal(DATA.counts.duty_units, 8510);
  // "Also" texts: every SHOWN-regulator ref (EU / US FDA / Schedule M) has its text; WHO / PIC/S never
  const shown = new Set(DATA.items.flatMap((x) => x.refs || []).filter((r) => !/^(WHO|PIC\/S)\b/.test(r)));
  assert.ok(shown.size >= 285); assert.deepEqual([...shown].filter((r) => !DATA.ref_texts[r]), []);
  assert.ok(Object.keys(DATA.ref_texts).every((r) => shown.has(r) && !/^(WHO|PIC\/S)\b/.test(r)));
  // editor insertions: only placeholders + recorded cross-refs; source brackets like [sic] are never marked
  const eds = DATA.items.flatMap((x) => (x.ed || []).map(([a, b]) => x.text.slice(a, b)));
  assert.ok(eds.length >= 19 && eds.every((t) => /^\[(?:(?:Table|Figure) .+, shown below|.*Part [IVX]+ [\d.]+.*)\]$/.test(t)), JSON.stringify(eds));
  assert.ok(!DATA.items.some((x) => (x.ed || []).some(([a, b]) => x.text.slice(a, b) === '[sic]')));
  assert.equal((await fetch(base + '/../merged/sources.json')).headers.get('content-type'), 'text/html; charset=utf-8'); // falls back to the app page
  assert.equal((await fetch(base + '/brand/../server.js')).headers.get('content-type'), 'text/html; charset=utf-8');
});

test('template -> audit -> answers -> excel; need to know', async () => {
  const A = await login('a@x.test'); const B = await login('b@x.test');
  const rid = 'SchM-I-1.1';
  const L = J(await login('lead@x.test'));
  let r = await A('POST', '/api/templates', { name: 'T1', config: { markets: ['india', 'zz'], plants: ['oral-solid', 'bad'] }, lead: LEAD_A });
  assert.equal(r.status, 200); const tid = (await r.json()).id;
  assert.equal((await L('PUT', `/api/templates/${tid}/points`, { removed: { [rid]: '' } })).status, 400, 'remove without reason must fail');
  assert.equal((await L('PUT', `/api/templates/${tid}/points`, { removed: { [rid]: 'not used here' }, company_items: [{ area: 'QS', title: 'Own', text: 'Our QA head signs every PQR.' }] })).status, 200);
  assert.equal((await L('POST', `/api/templates/${tid}/finalise`, {})).status, 200);
  const t = (await L('GET', '/api/templates/' + tid)).j;
  assert.deepEqual(t.config.markets, ['india']); assert.deepEqual(t.config.plants, ['oral-solid']);
  assert.equal(t.config.removed[rid], 'not used here'); assert.equal(t.config.company_items.length, 1);
  assert.ok(!JSON.stringify(t).includes('The manufacturer must assume'), 'template stores no regulation text');
  assert.equal((await B('GET', '/api/templates/' + tid)).status, 403, 'not the team member\'s page');
  r = await A('POST', '/api/audits', { template_id: tid, name: 'Audit 1' }); const aid = (await r.json()).id;
  const it = DATA.items.find((x) => x.reg === 'Schedule M' && x.id !== rid && x.u.some((u) => u[3]));
  const bgu = DATA.items.flatMap((x) => x.u.filter((u) => !u[3]).map((u) => x.id + '#' + u[0]))[0];
  const ck = 'C:' + t.config.company_items[0].cid;
  r = await A('PUT', '/api/audits/' + aid, { answers: { [it.id + '#' + it.u.find((u) => u[3])[0]]: { a: 'No', note: 'SOP missing' }, [bgu]: { a: 'Yes' }, [ck]: { a: 'Yes' }, 'x#1': { a: 'Yes' } } });
  assert.equal(r.status, 200);
  const a = await (await A('GET', '/api/audits/' + aid)).json();
  assert.equal(Object.keys(a.answers).length, 2, 'background units and unknown keys are dropped');
  const list = (await (await A('GET', '/api/audits')).json()).filter((x) => x.id === aid);
  assert.equal(list[0].no, 1); assert.equal(list[0].yes, 1);
  assert.ok(list[0].total > 100);
  assert.deepEqual(await (await B('GET', '/api/audits')).json(), []);
  r = await A('GET', `/api/audits/${aid}/export.xlsx`);
  assert.equal(r.status, 200); const buf = Buffer.from(await r.arrayBuffer());
  assert.equal(buf.subarray(0, 2).toString(), 'PK');
  const ExcelJS = (await import('exceljs')).default; const wb = new ExcelJS.Workbook(); await wb.xlsx.load(buf);
  const ws = wb.getWorksheet('Check points');
  assert.equal(ws.rowCount - 1, list[0].total);
  const hdr = ws.getRow(1).values; const ci = hdr.indexOf('Also (text)'); assert.ok(ci > 0);
  let withText = 0;
  ws.eachRow((row, n) => { if (n === 1) return; const v = String(row.getCell(ci).value || ''); if (v) withText++;
    assert.ok(!/(^|\n)(WHO|PIC\/S)\b/.test(v), 'no WHO / PIC/S text in Excel'); });
  assert.ok(withText > 0, 'some rows carry their EU text');
  assert.ok(wb.getWorksheet('Removed items'));
  r = await A('PUT', '/api/audits/' + aid, { status: 'closed' }); assert.equal(r.status, 200);
  r = await A('PUT', '/api/audits/' + aid, { answers: {} }); assert.equal(r.status, 409, 'closed audit is read-only');
});

test('Download PDF: same content as the print page (answers, removed items, note); need to know', async () => {
  const { execFileSync } = await import('node:child_process');
  const A = await login('a@x.test'); const B = await login('b@x.test');
  const { readyTemplate } = await import('./_tpl.js');
  const tid = await readyTemplate(J(A), J(await login('lead@x.test')), LEAD_A, { name: 'PDF T', config: { markets: ['india'] } }, { removed: { 'SchM-I-1.1': 'not used here' } });
  const aid = (await (await A('POST', '/api/audits', { template_id: tid, name: 'PDF Audit Ünit-2' })).json()).id;
  const it = DATA.items.find((x) => x.reg === 'Schedule M' && x.id !== 'SchM-I-1.1' && x.pt.includes('all') && x.aud === 'manufacturer' && x.u.some((u) => u[3]));
  const k = it.id + '#' + it.u.find((u) => u[3])[0];
  assert.equal((await A('PUT', '/api/audits/' + aid, { answers: { [k]: { a: 'No', note: 'SOP-QA-001 missing' } } })).status, 200);
  const t0 = Date.now();
  const r = await A('GET', `/api/audits/${aid}/export.pdf`);
  assert.equal(r.status, 200); assert.equal(r.headers.get('content-type'), 'application/pdf');
  assert.match(r.headers.get('content-disposition'), /attachment; filename="PDF Audit nit-2.pdf"/);
  const buf = Buffer.from(await r.arrayBuffer()); assert.equal(buf.subarray(0, 5).toString(), '%PDF-');
  const f = path.join(tmp, 'a.pdf'); fs.writeFileSync(f, buf);
  const txt = execFileSync('pdftotext', ['-layout', f, '-']).toString().replace(/\s+/g, ' ');
  for (const w of ['PDF Audit Ünit-2', 'SOP-QA-001 missing', 'Removed from the template', 'not used here',
    'Not affiliated with or endorsed by', 'Page 1 of']) assert.ok(txt.includes(w), w);
  assert.ok(!txt.includes('Beta'), 'no Beta label on a clause audit');
  console.log(`# pdf ${Math.round(buf.length / 1024)} kB, ${Date.now() - t0} ms`);
  assert.equal((await B('GET', `/api/audits/${aid}/export.pdf`)).status, 404, 'a one-person audit is the HoD\'s only');
  assert.equal((await fetch(`${base}/api/audits/${aid}/export.pdf`)).status, 401);
});

test('PH-01: encoded or odd-cased API paths never return data (no login)', async () => {
  for (const u of ['/%61pi/templates', '/%61%70%69/templates', '/API/templates', '//api/templates', '/api%2Ftemplates', '/%5Capi/templates', '/api/./templates/']) {
    const r = await fetch(base + u);
    assert.ok([400, 401, 404].includes(r.status), `${u} -> ${r.status}`);
  }
});
