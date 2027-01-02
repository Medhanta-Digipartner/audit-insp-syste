// D64 (owner's chart-replay rules): a replay plays REAL records in date order, the same data always plays the same way,
// and its last frame is exactly the static chart (every record shown). public/timeline.js has no DOM, so it is tested here.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
const { timeline, upTo, byMonth, visibleAt, playState } = await import('../public/timeline.js');

const gaps = [
  { id: 'a', date: '2026-11-04' }, { id: 'b', date: '2026-03-12' }, { id: 'c', date: '' }, { id: 'd', date: '2026-03-12' },
  { id: 'e', date: '2026-07-30T10:00:00Z' }, { id: 'f', date: '2025-12-31' }, { id: 'g', date: null }, { id: 'h', date: '2026-03-01' },
];
const at = (x) => x.date;

test('the timeline is ordered by date; same date keeps the list order; undated records are left out', () => {
  const t = timeline(gaps, at).map((x) => x.id);
  assert.deepEqual(t, ['f', 'h', 'b', 'd', 'e', 'a']);
  for (let i = 1; i < t.length; i++) assert.ok(String(gaps.find((x) => x.id === t[i - 1]).date) <= String(gaps.find((x) => x.id === t[i]).date));
});
test('deterministic: the same data (in any order) gives the same timeline', () => {
  const again = timeline([...gaps], at).map((x) => x.id);
  assert.deepEqual(again, timeline(gaps, at).map((x) => x.id));
  // only ties depend on the list order, never the rest
  const shuffled = [gaps[4], gaps[0], gaps[5], gaps[7], gaps[1], gaps[3]];
  assert.deepEqual(timeline(shuffled, at).map((x) => x.id), ['f', 'h', 'b', 'd', 'e', 'a']);
});
test('the final frame holds every dated record: the static chart', () => {
  const frames = timeline(gaps, at);
  assert.equal(upTo(frames, frames.length).length, gaps.filter((x) => x.date).length);
  assert.deepEqual(upTo(frames, 0), []);
  assert.deepEqual(upTo(frames, 99), frames);
  for (let k = 0; k <= frames.length; k++) assert.equal(upTo(frames, k).length, k);
});
test('month frames: in time order, each month once, and together every dated record', () => {
  const m = byMonth(gaps, at);
  assert.deepEqual(m.map((x) => x.month), ['2025-12', '2026-03', '2026-07', '2026-11']);
  assert.deepEqual(m[1].items.map((x) => x.id), ['h', 'b', 'd']);
  assert.equal(m.reduce((n, x) => n + x.items.length, 0), 6);
});
test('at the last step every column is visible (the replay rests on the static chart); at step 0 none', () => {
  for (const N of [1, 4, 12]) {
    for (let i = 0; i < N; i++) { assert.equal(visibleAt(i, N), true); assert.equal(visibleAt(i, 0), false); }
    for (let k = 0; k <= N; k++) assert.equal([...Array(N).keys()].filter((i) => visibleAt(i, k)).length, k);
  }
});

test('the play button says what it will do, and its aria-label is the same word: Pause while playing, Replay at the end, Play part-way', () => {
  assert.equal(playState(true, 3, 12), 'Pause');
  assert.equal(playState(false, 12, 12), 'Replay');
  assert.equal(playState(false, 0, 12), 'Play');
  assert.equal(playState(false, 5, 12), 'Play');
  const kit = fs.readFileSync(new URL('../public/kit.js', import.meta.url), 'utf8');
  assert.doesNotMatch(kit, /'aria-label': 'Play'/, 'no fixed aria-label on the play button');
});
