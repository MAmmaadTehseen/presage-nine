import test from 'node:test';
import assert from 'node:assert/strict';
import { SignalQuality, coveredMs, overlaps } from '../src/core/signal-quality.js';
import { align, estimateOffset, pairInOrder } from '../src/core/alignment.js';

const feed = (q, from, to, stable = true) => {
  for (let t = from; t <= to; t += 33) q.sample({ t, stable });
};

test('not trusted before the SDK marks the trace stable', () => {
  const q = new SignalQuality();
  assert.equal(q.now(0).reason, 'waiting');
  feed(q, 0, 5000, false);
  assert.equal(q.now(5000).reason, 'confidence');
  feed(q, 5033, 9000, true);
  assert.equal(q.now(9000).trusted, true);
  assert.equal(q.spans(9000).length, 1);
});

test('short warnings are ignored, long ones are kept from their start', () => {
  const q = new SignalQuality();
  feed(q, 0, 1000);
  q.validation({ t: 1000, code: 12, hint: 'Hold still' });
  feed(q, 1033, 1900);
  q.validation({ t: 1900, code: 0 });
  assert.equal(q.spans(1900).length, 0);
  q.validation({ t: 2000, code: 12, hint: 'Hold still' });
  feed(q, 2000, 5000);
  assert.deepEqual([q.now(5000).trusted, q.now(5000).hint], [false, 'Hold still']);
  q.validation({ t: 5000, code: 0 });
  assert.deepEqual(q.spans(5000), [{ from: 2000, to: 5000, reason: 'validation' }]);
});

test('a hole in the samples is an untrusted span', () => {
  const q = new SignalQuality();
  feed(q, 0, 990);
  assert.equal(q.now(3000).reason, 'gap');
  feed(q, 4000, 5000);
  assert.deepEqual(q.spans(5000).map((s) => [s.from, s.to]), [[990, 4000]]);
});

test('covered time counts overlapping spans once', () => {
  const spans = [{ from: 0, to: 10 }, { from: 5, to: 20 }, { from: 30, to: 99 }];
  assert.equal(coveredMs(spans, 2, 40), 28);
  assert.equal(overlaps(spans, 20, 30), false);
  assert.equal(overlaps(spans, 19, 21), true);
});

test('finds a steady offset, early or late', () => {
  const breaths = [0, 4000, 8300, 12100, 16500, 20400];
  for (const offset of [-900, 0, 700, 1500]) {
    const presses = breaths.map((t) => t + offset);
    assert.ok(Math.abs(estimateOffset(breaths, presses) - offset) <= 50, String(offset));
  }
});

test('pairs in order and leaves out the odd ones', () => {
  const breaths = [0, 4000, 8000, 12000];
  const r = pairInOrder(breaths, [100, 8100, 10100, 12050], { reach: 1800 });
  assert.deepEqual(r.pairs, [[0, 0], [2, 1], [3, 3]]);
  assert.deepEqual(r.lonelyBreaths, [1]);
  assert.deepEqual(r.lonelyPresses, [2]);
});

test('empty input does not throw', () => {
  assert.deepEqual(align([], []).pairs, []);
  assert.deepEqual(align([1000], [1100]).pairs, [[0, 0]]);
});
