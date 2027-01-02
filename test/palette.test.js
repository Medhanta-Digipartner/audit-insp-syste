// D64 Black & Gold: every text/background pair the redesign uses keeps WCAG AA contrast (4.5:1 for text), and the
// tokens in public/app.css are the tested ones (a changed token fails here first). Values and their use: docs/design-gold.md.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

const lum = (hex) => { const v = hex.replace('#', '').match(/../g).map((x) => parseInt(x, 16) / 255).map((c) => (c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4)); return 0.2126 * v[0] + 0.7152 * v[1] + 0.0722 * v[2]; };
const ratio = (a, b) => { const [x, y] = [lum(a), lum(b)].sort((p, q) => q - p); return (x + 0.05) / (y + 0.05); };

export const TOKENS = { bg: '#fbf7ee', card: '#fffdf8', fg: '#1f1a12', muted: '#5c5244', brand: '#7a5a12', 'brand-dark': '#5a420c', rust: '#6b4f0f', gold: '#c9a227', 'gold-bright': '#ffcf5a',
  esp: '#15100a', 'esp-2': '#241a0f', 'esp-3': '#2b2014', 'on-esp': '#f3ead6', 'on-esp-muted': '#cbbd9f', link: '#0d5c63', 'brand-soft': '#f6ecd2', ok: '#1d6b3a', bad: '#b3261e', warn: '#8a4b00', info: '#0d5c63' };
// [text, background, where]
const PAIRS = [
  ['#1f1a12', '#fbf7ee', 'body text on the ivory page'], ['#1f1a12', '#fffdf8', 'text on cards'], ['#5c5244', '#fbf7ee', 'muted text on the page'], ['#5c5244', '#fffdf8', 'muted text on cards'],
  ['#5c5244', '#f7f0e0', 'muted text on cream (step diagram, replay bar)'], ['#7a5a12', '#fbf7ee', 'bronze (gold text on paper): labels, kickers'], ['#7a5a12', '#fffdf8', 'bronze on cards'],
  ['#6b4f0f', '#f6ecd2', 'bronze on gold-soft chips'], ['#5a420c', '#fbf3e1', 'bronze-dark on hover cream'], ['#0d5c63', '#fbf7ee', 'teal links on the page'], ['#0d5c63', '#fffdf8', 'teal links on cards'],
  ['#0d5c63', '#e3f1f1', 'info pill'], ['#1d6b3a', '#e5f3e9', 'ok pill'], ['#8a4b00', '#fcefd6', 'warning pill'], ['#b3261e', '#fcebe9', 'problem pill'],
  ['#15100a', '#c9a227', 'primary button (espresso on rich gold, darkest stop)'], ['#15100a', '#ffd873', 'primary button (lightest stop)'], ['#15100a', '#dcb43c', 'primary button hover'],
  ['#15100a', '#eed38a', 'active step of the diagram'], ['#15100a', '#fff3cf', 'month being replayed'],
  ['#ffcf5a', '#15100a', 'bright gold on espresso: hero accent, counts'], ['#c9a227', '#15100a', 'rich gold on espresso: kickers'], ['#f3ead6', '#15100a', 'ivory on espresso: header, hero text'],
  ['#cbbd9f', '#15100a', 'muted ivory on espresso'], ['#cbbd9f', '#241a0f', 'muted ivory on the card espresso'], ['#f3ead6', '#2b2014', 'ivory on the DataFlow tiles'], ['#ffcf5a', '#2b2014', 'gold on the DataFlow tiles'],
  ['#fbf3e1', '#3a2b16', 'hero card text on its lightest part'], ['#cbbd9f', '#3a2b16', 'hero card label on its lightest part'], ['#ffcf5a', '#3a2b16', 'hero card title'],
  ['#7fd1cf', '#15100a', 'teal card accent on espresso'], ['#ff9d8f', '#15100a', 'problem accent on espresso'], ['#8fd6a4', '#15100a', 'ok accent on espresso'], ['#ffc46b', '#15100a', 'warning accent on espresso'],
  ['#ffffff', '#b3261e', 'grade sign critical'], ['#ffffff', '#8a4b00', 'grade sign major'], ['#ffffff', '#0d5c63', 'grade sign minor'], ['#ffffff', '#6f6556', 'grade sign other'],
  ['#4a3402', '#fff6df', 'AI notice'], ['#1f1a12', '#f6ecd2', 'printed table head'], ['#5a420c', '#ffffff', 'printed headings'], ['#4a4339', '#efe4c9', 'sub navigation text'],
  ['#f3ead6', '#15100a', 'help box'], ['#ffcf5a', '#15100a', 'help box "Use it when"'],
];

test('every text pair of the Black & Gold palette has at least 4.5:1 contrast', () => {
  const low = PAIRS.map(([f, b, w]) => [w, ratio(f, b)]).filter(([, r]) => r < 4.5);
  assert.deepEqual(low.map(([w, r]) => `${w}: ${r.toFixed(2)}`), []);
});
test('the colour tokens in app.css are the tested ones', () => {
  const css = fs.readFileSync(new URL('../public/app.css', import.meta.url), 'utf8');
  const root = css.slice(css.indexOf(':root'), css.indexOf('}', css.indexOf(':root')));
  for (const [k, v] of Object.entries(TOKENS)) {
    const m = new RegExp(`--${k}\\s*:\\s*(#[0-9a-fA-F]{6})`).exec(root);
    assert.ok(m, `token --${k} is defined`); assert.equal(m[1].toLowerCase(), v, `--${k}`);
  }
});
test('gold is never used as small text on the light paper (it would be 2.2:1): the light-paper gold text is bronze', () => {
  assert.ok(ratio('#c9a227', '#fbf7ee') < 4.5); // why the rule exists
  const css = fs.readFileSync(new URL('../public/gold.css', import.meta.url), 'utf8');
  assert.doesNotMatch(css, /\.phead-k\s*\{[^}]*color:\s*var\(--gold\)/);
  assert.doesNotMatch(css, /\.pk-k\s*\{[^}]*color:\s*var\(--gold\)/);
});
