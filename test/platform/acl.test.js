// Access control (independent ACL test 9 Dec + lead decisions): need to know. A role x route matrix over every audit route,
// so the READ rules stay fixed. HoD + final approver: everything. Lead auditor: only the audits he leads, no content.
// Member: 404 off his audits; on his audit only the answers / files / trail of the points he is auditor, verifier or
// re-verifier of; no exports, print, closing or Audit Assistant reports. Old one-person audits (flow = null): HoD only.
// DELETE = soft delete (+ trail) for every audit. Only members can be picked as auditor / verifier / re-verifier.
// Ported to the platform (round 1, 10 Dec 2026): people are core employees with this product's codes (harness.js
// person()); one-person audits are withdrawn (MED-11), not deleted; the Team page reads people from core.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { leadAudit } from './_tpl.js';
import { startPlatform } from './harness.js';
const { auditLines } = await import('../../public/select.js');
const DATA = JSON.parse(fs.readFileSync(new URL('../../data/items.json', import.meta.url)));
const P = await startPlatform('acl-'); const db = P.auditSu;
const U = {}; const C = {};
for (const [k, role] of [['hod', 'qa'], ['lead', 'lead'], ['lead2', 'lead'], ['m1', 'member'], ['m2', 'member'], ['m3', 'member'], ['m3x', 'member'], ['m3y', 'member'], ['mx', 'member'], ['ap', 'approver'], ['vw', 'viewer']]) {
  const b = await P.person(k, role); U[k] = b.sub; C[k] = P.as(b);
}
test.after(() => P.close());

test('ACL matrix: role x audit route (need to know)', async () => {
  const H = C.hod;
  const tid = (await H('POST', '/api/templates', { name: 'ACL', config: { mode: 'points', markets: ['india'], plants: [] }, lead: U.lead })).j.id;
  const aid = await leadAudit(H, C.lead, U.lead, tid, 'Flow');
  const cfg = (await H('GET', '/api/audits/' + aid)).j.config; const lines = auditLines(DATA, cfg);
  const [A1, A2] = [...new Set(lines.map((l) => l.area))];
  // only members can be picked
  for (const who of ['ap', 'hod']) assert.equal((await C.lead('POST', `/api/audits/${aid}/assign`, { areas: { [A1]: { answerer: U[who] } } })).status, 400, who + ' as auditor');
  assert.equal((await C.lead('POST', `/api/audits/${aid}/assign`, { areas: { [A1]: { answerer: U.m1, verifier: U.ap } } })).status, 400, 'approver as verifier');
  assert.equal((await C.lead('POST', `/api/audits/${aid}/assign`, { areas: { [A1]: { answerer: U.m1, verifier: U.m2 }, [A2]: { answerer: U.m3, verifier: U.m3x, reverifier: U.m3y } } })).status, 200);
  assert.equal((await C.lead('POST', `/api/audits/${aid}/start`, {})).status, 200, 'owner 13 Dec: the lead starts the audit');
  const k1 = lines.find((l) => l.area === A1).key, k3 = lines.find((l) => l.area === A2).key;
  assert.equal((await C.m1('POST', `/api/audits/${aid}/line`, { key: k1, action: 'answer', a: 'Compliant', note: 'M1 SECRET-1' })).status, 200);
  assert.equal((await C.m3('POST', `/api/audits/${aid}/line`, { key: k3, action: 'answer', a: 'Compliant', note: 'M3 SECRET-3' })).status, 200);
  const up = async (Cx, key) => (await Cx('POST', `/api/audits/${aid}/files?key=${encodeURIComponent(key)}&name=e.txt`, null, Buffer.from('evidence'))).j.id;
  const f1 = await up(C.m1, k1), f3 = await up(C.m3, k3);
  const rid = Number((await db`insert into auto_runs (audit_id, finished, by_id, by_name, period_from, period_to, status)
    values (${aid}, now(), ${U.hod}, 'User hod', '2026-01-01', '2026-02-01', 'done') returning id`)[0].id);
  const R = { '': 'GET', '/trail': 'GET', '/export.xlsx': 'GET', '/export.pdf': 'GET', '/closing': 'GET', '/runs': 'GET', [`/runs/${rid}`]: 'GET', [`/runs/${rid}/export.xlsx`]: 'GET', '/auto': 'GET',
    [`/files/${f1}`]: 'GET', [`/files/${f3}`]: 'GET' };
  // expected status per role (m1 = member on the audit (A1 auditor), m2 = A1 verifier, mx = member not on it)
  const all = (s) => Object.fromEntries(Object.keys(R).map((x) => [x, s]));
  // owner 14 Dec: a member gets the status and list of HIS OWN Audit Assistant runs (none here); another person's run = 404
  const member = (own) => ({ ...all(403), '': 200, '/trail': 200, [`/files/${f1}`]: own ? 200 : 404, [`/files/${f3}`]: 404,
    '/runs': 200, [`/runs/${rid}`]: 404, [`/runs/${rid}/export.xlsx`]: 404, '/auto': 200 });
  // owner 10 Dec: the HoD sees no points of an OPEN audit (no answers, files, exports, print, trail); Assistant runs + closing readiness stay
  const hodOpen = { ...all(200), '/trail': 403, '/export.xlsx': 403, '/export.pdf': 403, [`/files/${f1}`]: 403, [`/files/${f3}`]: 403 };
  const E = { hod: hodOpen, ap: all(200), lead: { ...all(403), '': 200 }, lead2: all(404), m1: member(true), m2: member(true), mx: all(404), vw: all(404) };
  const bad = [];
  for (const [who, exp] of Object.entries(E)) for (const [sub, m] of Object.entries(R)) {
    const r = await C[who](m, `/api/audits/${aid}${sub}`); if (r.status !== exp[sub]) bad.push(`${who} ${m} ${sub || '/'}: ${r.status} (want ${exp[sub]})`);
  }
  assert.deepEqual(bad, []);
  // what a member gets on his own audit: only his points' answers, files and trail
  const g1 = (await C.m1('GET', '/api/audits/' + aid)).j;
  assert.ok(g1.answers[k1] && !g1.answers[k3], 'own point only'); assert.deepEqual(g1.files.map((f) => f.id), [f1]);
  const t1 = (await C.m1('GET', `/api/audits/${aid}/trail`)).j; assert.ok(t1.length && t1.every((t) => [k1].includes(t.line_key)), JSON.stringify(t1.map((t) => t.line_key)));
  assert.ok(!JSON.stringify([g1, t1]).includes('SECRET-3'));
  assert.ok((await C.m2('GET', '/api/audits/' + aid)).j.answers[k1], 'the verifier sees the point he verifies');
  assert.deepEqual((await C.lead('GET', '/api/audits/' + aid)).j.answers, {});
  // HoD, audit open: header + areas + progress counts per area; no answers, files, single-point lines, result counts
  const gh = (await H('GET', '/api/audits/' + aid)).j;
  assert.ok(gh.hod_view); assert.deepEqual(gh.answers, {}); assert.deepEqual(gh.files, []); assert.deepEqual(gh.flow.lines, {}); assert.ok(gh.flow.areas[A1]);
  assert.ok(!JSON.stringify(gh).includes('SECRET'), 'no answer text for the HoD');
  const pa = gh.progress.find((x) => x.area === A1); assert.equal(pa.answered, 1); assert.equal(pa.total, lines.filter((l) => l.area === A1).length);
  const ch = (await H('GET', `/api/audits/${aid}/closing`)).j; assert.ok(ch.hod_view); assert.equal(ch.not_met, undefined); assert.equal(ch.counts, undefined); assert.equal(ch.ready, false); assert.equal(ch.approver, true);
  // lead 10 Dec: only the final approver closes (approve AND reject); the HoD is told when there is no active approver
  assert.equal((await H('POST', `/api/audits/${aid}/close`, { decision: 'reject', comment: 'x' })).status, 403, 'HoD cannot reject a closure');
  assert.equal((await H('POST', `/api/audits/${aid}/close`, { comment: 'ok' })).status, 403, 'HoD cannot close');
  // no active final approver in core (every approver of every test file switched off for this check)
  const aps = (await P.idSu`update employee set active = false where active and id in (select employee_id from permission_grant where code = 'audit.audit.close') returning id`).map((r) => r.id);
  try { assert.equal((await H('GET', `/api/audits/${aid}/closing`)).j.approver, false, 'no active approver'); }
  finally { await P.idSu`update employee set active = true where id = any(${aps}::uuid[])`; }
  const lh = (await H('GET', '/api/audits')).j.find((x) => x.id === aid); assert.ok(lh.hod_view); assert.equal(lh.yes, undefined); assert.equal(lh.no, undefined); assert.equal(lh.done, 2);
  for (const [sub, body] of [['/line', { key: k1, action: 'verify' }], ['/risk', { key: k1, a: 'Not compliant', note: 'x'.repeat(30) }], ['/sop', { key: k1, observation: 'x'.repeat(30) }]])
    assert.equal((await H('POST', `/api/audits/${aid}${sub}`, body)).status, 403, 'HoD POST ' + sub);
  assert.equal((await H('POST', `/api/audits/${aid}/files?key=${encodeURIComponent(k1)}&name=e.txt`, null, Buffer.from('x'))).status, 403, 'HoD upload');
  // owner 13 Dec: assigning (areas and single points) = the audit's lead auditor only; the HoD gets 403 and nothing changes
  const ah = await H('POST', `/api/audits/${aid}/assign`, { areas: { [A1]: { answerer: U.m1, verifier: U.m2 }, [A2]: { answerer: U.m3, verifier: U.m3x, reverifier: U.m3y } }, lines: { [k1]: { answerer: U.m3 } } });
  assert.equal(ah.status, 403); assert.equal((await db`select flow from audits where id = ${aid}`)[0].flow.lines?.[k1], undefined);
  // after closing, the HoD gets everything as before (closing summary, chart counts, exports, trail, files)
  await db`update audits set status = 'closed' where id = ${aid}`;
  const bad2 = []; for (const [sub, m] of Object.entries(R)) { const r = await H(m, `/api/audits/${aid}${sub}`); if (r.status !== 200) bad2.push(`hod closed ${sub}: ${r.status}`); }
  assert.deepEqual(bad2, []);
  const gc = (await H('GET', '/api/audits/' + aid)).j; assert.ok(!gc.hod_view); assert.ok(gc.answers[k1] && gc.answers[k3]);
  const cc = (await H('GET', `/api/audits/${aid}/closing`)).j; assert.ok(cc.counts && Array.isArray(cc.not_met));
  assert.equal((await H('GET', '/api/audits')).j.find((x) => x.id === aid).yes, 2);
  // viewer (audit.view, lead 10 Dec): a CLOSED audit's closing summary, report (audit page data), exports and Assistant
  // reports only; no trail, files or Assistant status; no action at all
  const VW = { ...all(200), '/trail': 403, '/auto': 403, [`/files/${f1}`]: 403, [`/files/${f3}`]: 403 };
  const bad3 = []; for (const [sub, m] of Object.entries(R)) { const r = await C.vw(m, `/api/audits/${aid}${sub}`); if (r.status !== VW[sub]) bad3.push(`viewer closed ${sub}: ${r.status} (want ${VW[sub]})`); }
  assert.deepEqual(bad3, []);
  const gv = (await C.vw('GET', '/api/audits/' + aid)).j; assert.ok(gv.viewer); assert.deepEqual(gv.files, []);
  for (const [sub, body] of [['/line', { key: k1, action: 'verify' }], ['/reopen', { reason: 'x' }], ['/close', {}], ['/assign', {}], ['/start', {}], ['/risk', { key: k1 }], ['/sop', { key: k1 }], ['/auto', {}]])
    assert.equal((await C.vw('POST', `/api/audits/${aid}${sub}`, body)).status, 403, 'viewer POST ' + sub);
  assert.equal((await C.vw('DELETE', '/api/audits/' + aid, { reason: 'x' })).status, 403);
  assert.deepEqual((await C.vw('GET', '/api/audits')).j.map((x) => x.id), [aid], 'closed audits only');
  const mv = (await C.vw('GET', '/api/me')).j; assert.equal(mv.role, 'viewer'); assert.deepEqual(mv.pages, ['home', 'account', 'schedule', 'quals']); // D58 / D60: the schedule and auditor qualification are read-only for the viewer
  for (const p2 of ['/api/templates', '/api/team']) assert.equal((await C.vw('GET', p2)).status, 403, 'viewer ' + p2);
  assert.equal((await H('POST', `/api/audits/${aid}/reopen`, { reason: 'ACL test' })).status, 200, 'the HoD keeps re-open of a closed audit');
  assert.equal((await C.vw('GET', '/api/audits/' + aid)).status, 404, 'open again: nothing for the viewer');
  assert.ok(!(await C.vw('GET', '/api/audits')).j.some((x) => x.id === aid));
  assert.ok((await H('GET', '/api/audits/' + aid)).j.hod_view, 're-opened: points hidden again');
  // an OPEN verifier slot (lead 9 Dec): only the team of THAT area may use it; m1 (A1 only) neither sees nor verifies k3
  await C.lead('POST', `/api/audits/${aid}/assign`, { areas: { [A1]: { answerer: U.m1, verifier: U.m2 }, [A2]: { answerer: U.m3 } } });
  assert.ok(!(await C.m1('GET', '/api/audits/' + aid)).j.answers[k3], 'open slot in another area: not m1\'s');
  assert.equal((await C.m1('GET', `/api/audits/${aid}/files/${f3}`)).status, 404);
  assert.equal((await C.m1('POST', `/api/audits/${aid}/line`, { key: k3, action: 'verify' })).status, 403);
  assert.equal((await C.m3('GET', `/api/audits/${aid}/files/${f1}`)).status, 404, 'A1 has its verifier: not m3\'s business');
  // audit lists: only own audits; members get no whole-audit counts
  assert.deepEqual((await C.mx('GET', '/api/audits')).j, []);
  const l1 = (await C.m1('GET', '/api/audits')).j; assert.deepEqual(l1.map((x) => x.id), [aid]); assert.equal(l1[0].yes, undefined); assert.equal(l1[0].fs, undefined);
  // the actions stay as they were: m1 cannot verify, mx cannot answer
  assert.equal((await C.mx('POST', `/api/audits/${aid}/line`, { key: k1, action: 'verify' })).status, 404);
  assert.equal((await C.ap('POST', `/api/audits/${aid}/auto`, {})).status, 403, 'starting the Assistant: HoD');

  // team list (people from core): the lead auditor gets no logins
  assert.ok((await C.lead('GET', '/api/team')).j.people.every((x) => x.login === undefined)); assert.ok((await H('GET', '/api/team')).j.people.every((x) => x.login));
  // old one-person audit (flow = null): HoD only; DELETE = withdraw with a reason (MED-11), kept with a trail entry
  const oid = (await H('POST', '/api/audits', { template_id: tid, name: 'Old' })).j.id;
  for (const who of ['lead', 'm1', 'ap', 'mx', 'vw']) for (const [m, sub] of [['GET', ''], ['PUT', ''], ['GET', '/export.xlsx'], ['GET', '/export.pdf'], ['DELETE', '']])
    assert.equal((await C[who](m, `/api/audits/${oid}${sub}`, m === 'PUT' ? { answers: {}, status: 'closed' } : m === 'DELETE' ? { reason: 'x' } : undefined)).status, 404, `${who} ${m} old${sub}`);
  assert.equal((await H('GET', '/api/audits/' + oid)).status, 200); assert.equal((await H('PUT', '/api/audits/' + oid, { answers: {} })).status, 200);
  assert.equal((await H('DELETE', '/api/audits/' + oid)).status, 400, 'a reason is required');
  assert.equal((await H('DELETE', '/api/audits/' + oid, { reason: 'ACL test' })).status, 200);
  assert.equal((await H('GET', '/api/audits/' + oid)).j.status, 'withdrawn', 'withdrawn: the record stays');
  assert.equal((await db`select count(*)::int n from audit_trail where object_type = 'audit' and object_id = ${oid} and action = 'audit.withdraw'`)[0].n, 1);
  assert.equal((await H('DELETE', '/api/audits/' + aid, { reason: 'ACL test' })).status, 200);
  assert.equal((await C.m1('GET', '/api/audits/' + aid)).j.status, 'withdrawn');
  assert.equal((await C.m1('POST', `/api/audits/${aid}/line`, { key: k1, action: 'answer', a: 'Compliant' })).status, 403, 'a withdrawn audit is not open');
});

// follow-up 9 Dec: members get ONLY their own points (own_keys, own counts); and a point a member answered, verified or
// re-verified stays his (read-only) after the lead fills the slots with other people: GET, trail, files and the list
test('ACL: own points only, and past work stays visible read-only', async () => {
  const H = C.hod;
  const tid = (await H('POST', '/api/templates', { name: 'ACL2', config: { mode: 'points', markets: ['india'], plants: [] }, lead: U.lead })).j.id;
  const aid = await leadAudit(H, C.lead, U.lead, tid, 'Flow2');
  const cfg = (await H('GET', '/api/audits/' + aid)).j.config; const lines = auditLines(DATA, cfg);
  const areas = [...new Set(lines.map((l) => l.area))]; const [A1] = areas;
  const fillAll = (a1) => Object.fromEntries(areas.map((ar) => [ar, ar === A1 ? a1 : { answerer: U.mx, verifier: U.m3, reverifier: U.m3y }]));
  assert.equal((await C.lead('POST', `/api/audits/${aid}/assign`, { areas: fillAll({ answerer: U.m1, verifier: U.m2, reverifier: U.m3x }) })).status, 200);
  assert.equal((await C.lead('POST', `/api/audits/${aid}/start`, {})).status, 200);
  const inA1 = lines.filter((l) => l.area === A1).map((l) => l.key); const k1 = inA1[0];
  // own points only: m1 gets exactly the A1 points, the counts are his
  const g0 = (await C.m1('GET', '/api/audits/' + aid)).j;
  assert.deepEqual([...g0.own_keys].sort(), [...inA1].sort()); assert.equal(g0.member_view, true);
  assert.equal((await H('GET', '/api/audits/' + aid)).j.own_keys, undefined, 'HoD: whole audit, no own list');
  assert.equal((await C.m1('POST', `/api/audits/${aid}/line`, { key: k1, action: 'answer', a: 'Compliant', note: 'M1 PAST' })).status, 200);
  const f1 = (await C.m1('POST', `/api/audits/${aid}/files?key=${encodeURIComponent(k1)}&name=e.txt`, null, Buffer.from('ev'))).j.id;
  assert.equal((await C.m2('POST', `/api/audits/${aid}/line`, { key: k1, action: 'verify' })).status, 200);
  assert.equal((await C.m3x('POST', `/api/audits/${aid}/line`, { key: k1, action: 'reverify' })).status, 200);
  const l0 = (await C.m1('GET', '/api/audits')).j.find((x) => x.id === aid); assert.equal(l0.own_total, inA1.length); assert.equal(l0.own_done, 1);
  // the lead now gives A1 to other people (every slot filled)
  assert.equal((await C.lead('POST', `/api/audits/${aid}/assign`, { areas: fillAll({ answerer: U.mx, verifier: U.m3, reverifier: U.m3y }) })).status, 200);
  for (const who of ['m1', 'm2', 'm3x']) {
    const g = await C[who]('GET', '/api/audits/' + aid); assert.equal(g.status, 200, who + ' still has the audit');
    assert.deepEqual(g.j.own_keys, [k1], who + ': only the point he worked on'); assert.ok(g.j.answers[k1]?.note === 'M1 PAST');
    assert.deepEqual(Object.keys(g.j.answers), [k1]); assert.deepEqual(g.j.files.map((f) => f.id), [f1]);
    const t = (await C[who]('GET', `/api/audits/${aid}/trail`)).j; assert.ok(t.length && t.every((x) => x.line_key === k1), who + ' trail');
    assert.equal((await C[who]('GET', `/api/audits/${aid}/files/${f1}`)).status, 200, who + ' file');
    const li = (await C[who]('GET', '/api/audits')).j.find((x) => x.id === aid); assert.ok(li, who + ' list'); assert.equal(li.own_total, 1); assert.equal(li.own_done, 1);
  }
  // read-only: no more actions on it
  assert.notEqual((await C.m1('POST', `/api/audits/${aid}/line`, { key: k1, action: 'answer', a: 'Not compliant' })).status, 200);
  assert.notEqual((await C.m2('POST', `/api/audits/${aid}/line`, { key: k1, action: 'verify' })).status, 200);
  // someone who never worked on the audit still gets 404
  assert.equal((await C.lead2('GET', '/api/audits/' + aid)).status, 404);
  assert.equal((await C.m2('GET', '/api/audits/' + aid)).j.own_keys.includes(inA1[1]), false);
});

// lead 9 Dec: an empty verifier / re-verifier slot may be used only by the team of the SAME area (area slots or a
// single point's auditor there); four-eyes unchanged; a member on no area of the audit gets 404
test('ACL: empty slots belong to the area team', async () => {
  const H = C.hod;
  const tid = (await H('POST', '/api/templates', { name: 'ACL3', config: { mode: 'points', markets: ['india'], plants: [] }, lead: U.lead })).j.id;
  const aid = await leadAudit(H, C.lead, U.lead, tid, 'Flow3');
  const cfg = (await H('GET', '/api/audits/' + aid)).j.config; const lines = auditLines(DATA, cfg);
  const areas = [...new Set(lines.map((l) => l.area))]; const [QS, PR] = areas;
  const inPR = lines.filter((l) => l.area === PR).map((l) => l.key); const inQS = lines.filter((l) => l.area === QS).map((l) => l.key);
  // QS: m1 answers, m2 verifies. PR: m3 answers, NO verifier / re-verifier; m3x answers one single PR point
  assert.equal((await C.lead('POST', `/api/audits/${aid}/assign`, { areas: { [QS]: { answerer: U.m1, verifier: U.m2 }, [PR]: { answerer: U.m3 } },
    lines: { [inPR[1]]: { answerer: U.m3x } } })).status, 200);
  assert.equal((await C.lead('POST', `/api/audits/${aid}/start`, {})).status, 200);
  const kp = inPR[0];
  assert.equal((await C.m3('POST', `/api/audits/${aid}/line`, { key: kp, action: 'answer', a: 'Compliant', note: 'PR ANSWER' })).status, 200);
  // the QS team cannot verify or see the answered PR point
  for (const who of ['m1', 'm2']) {
    assert.equal((await C[who]('POST', `/api/audits/${aid}/line`, { key: kp, action: 'verify' })).status, 403, who + ' verify');
    const g = (await C[who]('GET', '/api/audits/' + aid)).j; assert.ok(!g.own_keys.includes(kp) && !g.answers[kp], who + ' sees it');
    assert.ok(!JSON.stringify(g).includes('PR ANSWER'));
    assert.ok(g.own_keys.every((k) => inQS.includes(k)), who + ': only QS points');
    const li = (await C[who]('GET', '/api/audits')).j.find((x) => x.id === aid); assert.equal(li.mine.verify, 0); assert.equal(li.own_total, inQS.length);
  }
  // m3 answered it: four-eyes, he cannot verify it
  assert.equal((await C.m3('POST', `/api/audits/${aid}/line`, { key: kp, action: 'verify' })).status, 403);
  // m3x is on the PR team (single point there): sees it, it counts as his work, and he may verify it
  const g3 = (await C.m3x('GET', '/api/audits/' + aid)).j; assert.ok(g3.own_keys.includes(kp) && g3.answers[kp]);
  assert.deepEqual([...g3.own_keys].sort(), [inPR[1], kp].sort(), 'his single point + the PR point waiting for verification');
  const l3 = (await C.m3x('GET', '/api/audits')).j.find((x) => x.id === aid); assert.equal(l3.mine.verify, 1); assert.equal(l3.mine.answer, 1); assert.equal(l3.own_total, 2);
  assert.equal((await C.m3x('POST', `/api/audits/${aid}/line`, { key: kp, action: 'verify' })).status, 200);
  // re-verify: empty slot, PR team only; m3 answered and m3x verified (four-eyes), m1 is QS -> nobody may
  for (const who of ['m3', 'm3x', 'm1']) assert.equal((await C[who]('POST', `/api/audits/${aid}/line`, { key: kp, action: 'reverify' })).status, 403, who + ' reverify');
  // a member on no area: 404 on the audit and nothing in his list
  assert.equal((await C.mx('GET', '/api/audits/' + aid)).status, 404);
  assert.ok(!(await C.mx('GET', '/api/audits')).j.some((x) => x.id === aid));
  assert.equal((await C.mx('POST', `/api/audits/${aid}/line`, { key: kp, action: 'reverify' })).status, 404);
});

// lead 9 Dec: areas nobody can verify / re-verify are reported (assignGaps): assign response, audit GET (HoD, approver,
// lead: area + counts only), closing page; saving such an assignment writes a trail entry naming the areas
test('gaps: assign response, trail entry, header and closing', async () => {
  const H = C.hod;
  const tid = (await H('POST', '/api/templates', { name: 'ACL4', config: { mode: 'points', markets: ['india'], plants: [] }, lead: U.lead })).j.id;
  const aid = await leadAudit(H, C.lead, U.lead, tid, 'Flow4');
  const cfg = (await H('GET', '/api/audits/' + aid)).j.config; const lines = auditLines(DATA, cfg);
  const [QS, PR] = [...new Set(lines.map((l) => l.area))]; const nQ = lines.filter((l) => l.area === QS).length, nP = lines.filter((l) => l.area === PR).length;
  assert.deepEqual((await H('GET', '/api/audits/' + aid)).j.gaps, [], 'nothing assigned: no warning');
  const r = await C.lead('POST', `/api/audits/${aid}/assign`, { areas: { [QS]: { answerer: U.m1, verifier: U.m2 }, [PR]: { answerer: U.m3 } } });
  assert.equal(r.status, 200); assert.equal((await C.lead('POST', `/api/audits/${aid}/start`, {})).status, 200);
  const want = [{ area: QS, verify: 0, reverify: nQ }, { area: PR, verify: nP, reverify: 0 }];
  const sort = (g) => [...g].sort((x, y) => x.area.localeCompare(y.area));
  assert.deepEqual(sort(r.j.gaps), sort(want));
  const tr = await db`select detail from audit_trail where object_type = 'audit' and object_id = ${aid} and action = 'assigned with gaps'`;
  assert.equal(tr.length, 1); const d = tr[0].detail; assert.ok(d['areas lacking re-verifier'] && !d['areas lacking re-verifier'].includes(',') && d['areas lacking verifier'], JSON.stringify(d));
  for (const who of ['hod', 'ap', 'lead']) assert.deepEqual(sort((await C[who]('GET', '/api/audits/' + aid)).j.gaps), sort(want), who);
  assert.equal((await C.m1('GET', '/api/audits/' + aid)).j.gaps, undefined, 'members: not their business');
  assert.deepEqual(sort((await H('GET', `/api/audits/${aid}/closing`)).j.gaps), sort(want));
  // same gaps saved again: no second entry; fixed: empty list
  await C.lead('POST', `/api/audits/${aid}/assign`, { areas: { [QS]: { answerer: U.m1, verifier: U.m2, dept: '' }, [PR]: { answerer: U.m3 } } });
  const ok = await C.lead('POST', `/api/audits/${aid}/assign`, { areas: { [QS]: { answerer: U.m1, verifier: U.m2, reverifier: U.m3x }, [PR]: { answerer: U.m3, verifier: U.m3x, reverifier: U.m3y } } });
  assert.deepEqual(ok.j.gaps, []); assert.equal((await db`select count(*)::int n from audit_trail where object_type = 'audit' and object_id = ${aid} and action = 'assigned with gaps'`)[0].n, 1);
  assert.deepEqual((await H('GET', `/api/audits/${aid}/closing`)).j.gaps, []);
});
