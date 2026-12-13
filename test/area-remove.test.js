// Bug 13 Dec (1.28.54): the lead's template editor crashed ("reading 'key'") on a regulation-clauses template, because an
// area with nothing in scope counted as "whole area removed" (every() of an empty list is true) and read xs[0].key. The
// editor groups exactly like this; an empty area must get no whole-area button and is never "removed".
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
const { selectItems, selectPoints, otherKey, selectOthers } = await import('../public/select.js');
const DATA = JSON.parse(fs.readFileSync(new URL('../data/items.json', import.meta.url)));
const groups = (all) => { const g = new Map(DATA.areas.map((a) => [a, []])); for (const x of all) g.get(x.area)?.push(x); return g; };
const allRem = (xs, removed) => xs.length > 0 && xs.every((x) => x.key in removed);

test('clauses template (India + oral solid, like plant template 8): empty areas exist and are not "removed"', () => {
  const cfg = { mode: 'clauses', markets: ['india'], plants: ['oral-solid'], audiences: ['manufacturer'], removed: {}, company_items: [] };
  const g = groups(selectItems(DATA.items, cfg, { keepRemoved: true }).map((it) => ({ key: it.id, area: it.area })));
  const empty = [...g].filter(([, xs]) => !xs.length).map(([a]) => a);
  assert.ok(empty.length > 0, 'the case that crashed: an area with nothing in scope');
  for (const [, xs] of g) assert.equal(allRem(xs, cfg.removed), false);
  // whole-area remove in clauses mode uses the item ids, as the single remove does; selectItems honours them
  const [area, xs] = [...g].find(([, x]) => x.length > 1);
  const removed = Object.fromEntries(xs.map((x) => [x.key, 'not here']));
  assert.equal(allRem(xs, removed), true);
  assert.ok(!selectItems(DATA.items, { ...cfg, removed }).some((it) => it.area === area));
});

test('points template: the same rule', () => {
  const cfg = { mode: 'points', markets: ['india'], plants: ['oral-solid'], audiences: ['manufacturer'], removed: {}, company_items: [] };
  const all = [...selectPoints(DATA, cfg, { keepRemoved: true }).map((p) => ({ key: 'P:' + p.id, area: p.area })),
    ...selectOthers(DATA, cfg, { keepRemoved: true }).map((o) => ({ key: otherKey(o), area: o.area }))];
  for (const [, xs] of groups(all)) assert.equal(allRem(xs, {}), false);
});

test('the editor guards the empty area (source check)', () => {
  const app = fs.readFileSync(new URL('../public/app.js', import.meta.url), 'utf8');
  assert.match(app, /const allRem = xs\.length > 0 && xs\.every\(isRem\)/);
  assert.match(app, /!\(edit && isLead\) \|\| !xs\.length \? null/);
});
