// Areas that cannot be verified / re-verified (lead 9 Dec): ONE shared function, assignGaps() in public/select.js, used by
// the server (assign route trail, audit GET, closing) and the page. Same rules as flowCan: the area team (areaTeam) may use
// an empty slot; four-eyes (the auditor never verifies; the re-verifier is a third person).
import test from 'node:test';
import assert from 'node:assert/strict';
import { assignGaps } from '../public/select.js';
const L = [{ key: 'a1', area: 'QS' }, { key: 'a2', area: 'QS' }, { key: 'p1', area: 'PROD' }, { key: 'p2', area: 'PROD' }, { key: 'w1', area: 'WH' }];
const byArea = (g) => Object.fromEntries(g.map((x) => [x.area, { verify: x.verify.length, reverify: x.reverify.length }]));

test('assignGaps: unassigned areas are not flagged; one person alone cannot verify or re-verify', () => {
  assert.deepEqual(assignGaps({ areas: {} }, L), []);
  assert.deepEqual(byArea(assignGaps({ areas: { QS: { answerer: 1 } } }, L)), { QS: { verify: 2, reverify: 0 } }); // flagged once: no verifier (so it can never reach re-verify)
});
test('assignGaps: verifier set, no re-verifier, nobody else -> re-verify gap only', () => {
  assert.deepEqual(byArea(assignGaps({ areas: { QS: { answerer: 1, verifier: 2 } } }, L)), { QS: { verify: 0, reverify: 2 } });
});
test('assignGaps: all three slots -> no gap; two people + empty slots -> the second verifies, nobody re-verifies', () => {
  assert.deepEqual(assignGaps({ areas: { QS: { answerer: 1, verifier: 2, reverifier: 3 } } }, L), []);
  assert.deepEqual(byArea(assignGaps({ areas: { PROD: { answerer: 1 } }, lines: { p2: { answerer: 4 } } }, L)), { PROD: { verify: 0, reverify: 2 } });
});
test('assignGaps: a third team person (single point auditor) can re-verify the other points', () => {
  // PROD: auditor 1, verifier 2, point p2 by 4 -> p1 can be re-verified by 4; p2 (auditor 4, verifier 2) by 1
  assert.deepEqual(assignGaps({ areas: { PROD: { answerer: 1, verifier: 2 } }, lines: { p2: { answerer: 4 } } }, L), []);
  // no verifier: 1, 4 on the team; p1: 4 verifies, nobody left to re-verify
  assert.deepEqual(byArea(assignGaps({ areas: { PROD: { answerer: 1, reverifier: 3 } }, lines: { p2: { answerer: 4 } } }, L)), {});
  assert.deepEqual(byArea(assignGaps({ areas: { PROD: { answerer: 1 } }, lines: { p2: { answerer: 4 } } }, L)), { PROD: { verify: 0, reverify: 2 } });
});
test('assignGaps: the stored answers count (who really answered / verified); re-verified points never flag', () => {
  const f = { areas: { QS: { answerer: 1 } }, lines: {} };
  // a2 was answered by 2 before the slots changed: 1 may verify it, nobody re-verifies
  const ans = { a1: { st: 'reverified', a: 'Compliant', ans: { id: 1 }, ver: { id: 2 }, rev: { id: 3 } }, a2: { st: 'answered', a: 'Compliant', ans: { id: 2 } } };
  assert.deepEqual(assignGaps(f, L, ans).map((x) => [x.area, x.verify, x.reverify]), [['QS', [], ['a2']]]);
  // a verified point keeps its verifier: re-verifier 2 = its verifier -> gap
  const ans2 = { a1: { st: 'verified', a: 'Compliant', ans: { id: 1 }, ver: { id: 2 } } };
  assert.deepEqual(assignGaps({ areas: { QS: { answerer: 1, verifier: 3, reverifier: 2 } } }, L, ans2).map((x) => [x.verify, x.reverify]), [[[], ['a1']]]);
});
test('assignGaps: the verifier slot holding the auditor himself is a gap (four-eyes)', () => {
  assert.deepEqual(byArea(assignGaps({ areas: { QS: { answerer: 1, verifier: 2, reverifier: 3 } }, lines: { a1: { answerer: 2 } } }, L)), { QS: { verify: 1, reverify: 0 } });
});
