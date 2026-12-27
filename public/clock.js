// Server "now": a simulated plant's server clock may differ from the browser's; the offset follows it.
let offset = 0;
export function setServerTime(iso) { const t = iso ? Date.parse(iso) : NaN; if (!Number.isNaN(t)) offset = t - Date.now(); }
export const serverNowMs = () => Date.now() + offset;
export const serverNow = () => new Date(serverNowMs());

// Plant time (IST, UTC+5:30, no daylight saving) for every date on the screens (D62): one style everywhere,
// "27 Dec 2026" for dates and "27 Dec 2026, 16:36 IST" for moments, whatever the browser's locale or time zone.
const MON = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const IST_MS = 5.5 * 3600e3;
const istParts = (v) => { const t = v instanceof Date ? v.getTime() : Date.parse(v); if (Number.isNaN(t)) return null; const d = new Date(t + IST_MS);
  return { y: d.getUTCFullYear(), m: d.getUTCMonth(), d: d.getUTCDate(), hh: String(d.getUTCHours()).padStart(2, '0'), mm: String(d.getUTCMinutes()).padStart(2, '0') }; };
/** a date as written (YYYY-MM-DD, no time zone shift) -> "5 Nov 2026"; a moment (ISO time or Date) -> its plant date */
export function fmtDay(v) {
  if (!v) return '';
  const s = typeof v === 'string' ? v : '';
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(s);
  if (m) return `${Number(m[3])} ${MON[Number(m[2]) - 1]} ${m[1]}`;
  const p = istParts(v); return p ? `${p.d} ${MON[p.m]} ${p.y}` : String(v);
}
/** a moment (ISO time or Date) -> "27 Dec 2026, 16:36 IST" (plant time) */
export function fmtWhen(v) {
  if (!v) return '';
  const p = istParts(v); return p ? `${p.d} ${MON[p.m]} ${p.y}, ${p.hh}:${p.mm} IST` : String(v);
}
/** a value in a history line: a YYYY-MM-DD date or an ISO moment in plant style, anything else as it is */
export const fmtAny = (v) => (typeof v === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(v) ? fmtDay(v) : typeof v === 'string' && /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}/.test(v) ? fmtWhen(v) : v);
