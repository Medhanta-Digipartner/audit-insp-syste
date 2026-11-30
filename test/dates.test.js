// One date style in every Medhanta product (round 1, 30 Nov 2026): screens and the PDF.
import test from 'node:test';
import assert from 'node:assert/strict';
import { plantTime, plantDay, plantToday } from '../public/select.js';

test('an instant is "30 Nov 2026, 22:30 IST"; a calendar date "30 Nov 2026"; today is the plant day', () => {
  assert.equal(plantTime('2026-11-30T17:00:00Z'), '30 Nov 2026, 22:30 IST');
  assert.equal(plantTime('2026-09-01T03:30:00Z'), '1 Sep 2026, 09:00 IST');
  assert.equal(plantTime(null), '');
  assert.equal(plantDay('2026-11-30'), '30 Nov 2026');
  assert.equal(plantDay(''), '');
  assert.equal(plantToday(new Date('2026-11-30T19:00:00Z')), '2026-12-01');
});
