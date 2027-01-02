// The time order of a replay (D64, owner's chart-replay spec): real records, ordered by their own date (then by their
// place in the list, so the same data always plays the same way); frame k = the first k records. No DOM here, so the
// order and the final frame are tested in node (test/timeline.test.js): the last frame holds every record, exactly the
// static chart's data.
/** items with a date (YYYY-MM-DD or ISO) -> the records in time order; items without a date are left out of the replay. */
export function timeline(items, dateOf) {
  return items.map((x, i) => ({ x, i, d: String(dateOf(x) || '') })).filter((r) => r.d).sort((a, b) => (a.d < b.d ? -1 : a.d > b.d ? 1 : a.i - b.i)).map((r) => r.x);
}
/** the records shown at frame k (0 = none, frames.length = all) */
export const upTo = (frames, k) => frames.slice(0, Math.max(0, Math.min(frames.length, k)));
/** group by month (YYYY-MM) in time order: [{ month, items }] — one replay frame per month */
export function byMonth(items, dateOf) {
  const out = []; let cur = null;
  for (const x of timeline(items, dateOf)) { const m = String(dateOf(x)).slice(0, 7); if (!cur || cur.month !== m) out.push(cur = { month: m, items: [] }); cur.items.push(x); }
  return out;
}
/** is the frame at index i shown at step k? (k = frames.length shows every frame: the static chart) */
export const visibleAt = (i, k) => i < k;
/** the play button's state (one word, used for both the visible label and the aria-label, so they always match):
 *  playing -> Pause; stopped at the end (the static chart) -> Replay; stopped part-way -> Play. */
export const playState = (playing, k, n) => (playing ? 'Pause' : k >= n ? 'Replay' : 'Play');
