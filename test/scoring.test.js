import test from 'node:test';
import assert from 'node:assert/strict';
import { scoreKeysOnly, scoreSets, scoreTaps, summarise } from '../src/core/scoring.js';
import { detailText, verdictText } from '../src/core/words.js';
import { synthPresses } from '../scripts/synth.mjs';

const tops = Array.from({ length: 80 }, (_, i) => 5000 + i * 4100 + 300 * Math.sin(i * 1.7));
const breaths = tops.map((t) => ({ t }));
const run = (plan, spans = []) => {
  const presses = synthPresses(tops, plan);
  const { sets } = scoreSets({ breaths, presses, spans });
  return { presses, sets, summary: summarise({ sets, presses, spans, from: 0, to: 330000 }) };
};

test('clean sets are all on nine', () => {
  const { sets, summary } = run([9, 9, 9]);
  assert.deepEqual(sets.map((s) => s.verdict), ['on', 'on', 'on']);
  assert.deepEqual(sets.map((s) => s.elapsed), [9, 9, 9]);
  assert.equal(summary.longestStreak, 3);
  assert.equal(summary.accuracy, 1);
});

test('early and late nines are told apart and do not spill into the next set', () => {
  const { sets } = run([9, 8, 9, 11, 9]);
  assert.deepEqual(sets.map((s) => s.verdict), ['on', 'early', 'on', 'late', 'on']);
  assert.deepEqual(sets.map((s) => s.elapsed), [9, 8, 9, 11, 9]);
});

test('a breath without a key is found and placed', () => {
  const { sets } = run([9, { skip: 5 }, 9]);
  assert.equal(sets[1].verdict, 'late');
  assert.equal(sets[1].keyCount, 9); // the keys alone look perfect
  assert.deepEqual(sets[1].missed, [5]);
  assert.equal(sets[1].firstSlip.breath, 5);
  assert.equal(detailText(sets[1]), 'Breath five went by without a key.');
  assert.equal(sets[2].verdict, 'on');
});

test('a key without a breath is found', () => {
  const { sets } = run([9, { extra: 4 }, 9]);
  assert.equal(sets[1].verdict, 'early');
  assert.equal(sets[1].keyCount, 9);
  assert.equal(sets[1].extra, 1);
  assert.equal(sets[1].firstSlip.kind, 'extra');
});

test('the keys alone cannot see those slips; that is the point of the camera', () => {
  const { summary } = run([9, { skip: 5 }, { extra: 4 }, 9]);
  assert.equal(summary.keysOnly.accuracy, 1);
  assert.equal(summary.accuracy, 0.5);
});

test('noticing a lost count ends the set, and the next one starts fresh', () => {
  const { sets, summary } = run([9, { lost: 4 }, 9]);
  assert.deepEqual(sets.map((s) => s.verdict), ['on', 'lost', 'on']);
  assert.equal(summary.lost, 1);
  assert.equal(summary.longestStreak, 1);
});

test('a set that touches an untrusted stretch is not scored and ends the streak', () => {
  const { sets, summary } = run([9, 9, 8, 9], [{ from: tops[12], to: tops[13], reason: 'validation' }]);
  assert.deepEqual(sets.map((s) => s.verdict), ['on', 'unscored', 'early', 'on']);
  assert.equal(summary.scored, 3);
  assert.equal(summary.accuracy, 2 / 3);
  assert.equal(summary.longestStreak, 1);
  assert.equal(verdictText(sets[1]), 'Not scored');
});

test('no presses, no breaths: nothing scored, nothing thrown', () => {
  assert.deepEqual(scoreSets({ breaths: [], presses: [] }).sets, []);
  const s = summarise({ sets: [], presses: [], spans: [], from: 0, to: 1000 });
  assert.equal(s.accuracy, null);
  const nineOnly = scoreSets({ breaths: [], presses: [{ t: 1000, key: 'nine' }] });
  assert.equal(nineOnly.sets[0].verdict, 'early');
});

test('keys-only score follows the formula in the paper', () => {
  const p = (...counts) => counts.flatMap((n) => [
    ...Array.from({ length: Math.abs(n) - 1 }, () => ({ key: 'count' })),
    { key: n > 0 ? 'nine' : 'lost' },
  ]);
  // two right, one wrong, one self-caught: 1 - (1 + 1) / (3 + 1)
  assert.equal(scoreKeysOnly(p(9, 9, 7, -5)).accuracy, 0.5);
});

test('the camera check counts matches, misses and extras', () => {
  const taps = tops.slice(0, 20).map((t) => ({ t: t + 250 }));
  const seen = breaths.slice(0, 20).filter((_, i) => i !== 7); // the camera missed one
  seen.splice(12, 0, { t: (seen[11].t + seen[12].t) / 2 }); // and invented one
  const r = scoreTaps({ breaths: seen, taps });
  assert.deepEqual([r.taps, r.matched, r.missed, r.extra], [20, 19, 1, 1]);
  assert.ok(Math.abs(r.offsetMs - 250) <= 50);
  const part = scoreTaps({ breaths: seen, taps, spans: [{ from: tops[0] - 1000, to: tops[4] + 1000 }] });
  assert.equal(part.leftOut, 5);
});
