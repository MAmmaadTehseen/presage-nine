import test from 'node:test';
import assert from 'node:assert/strict';
import { BreathDetector, detectBreaths } from '../src/core/breath-detector.js';
import { synthSignal } from '../scripts/synth.mjs';

const WARM = 12000;

/** Count true tops with a detection nearby, and detections with no true top. */
function compare(tops, breaths, from = WARM, to = Infinity) {
  const truth = tops.filter((t) => t > from && t < to);
  const found = breaths.map((b) => b.t).filter((t) => t > from - 1500 && t < to + 1500);
  const hit = truth.filter((t) => found.some((f) => Math.abs(f - t) < 1200)).length;
  const false_ = found.filter((f) => f > from && f < to && !tops.some((t) => Math.abs(f - t) < 1200)).length;
  return { truth: truth.length, hit, false: false_ };
}

test('finds every breath in a clean regular signal', () => {
  const { samples, tops } = synthSignal({ seconds: 120, periodSpread: 0, sizeSpread: 0, noise: 0, drift: 0 });
  const c = compare(tops, detectBreaths(samples), WARM, 116000);
  assert.equal(c.hit, c.truth);
  assert.equal(c.false, 0);
});

test('holds up over many uneven, noisy, drifting signals', () => {
  let truth = 0; let hit = 0; let wrong = 0;
  for (let seed = 1; seed <= 40; seed += 1) {
    const { samples, tops } = synthSignal({ seconds: 180, seed, noise: 0.05 });
    const c = compare(tops, detectBreaths(samples), WARM, 174000);
    truth += c.truth; hit += c.hit; wrong += c.false;
  }
  assert.ok(hit / truth > 0.99, `found ${hit} of ${truth}`);
  assert.ok(wrong / truth < 0.01, `${wrong} false`);
});

test('works at slow and fast breathing rates', () => {
  for (const periodMs of [2000, 3000, 6000, 10000]) {
    const { samples, tops } = synthSignal({ seconds: 180, periodMs, seed: 3 });
    const c = compare(tops, detectBreaths(samples), 25000, 165000);
    assert.ok(c.hit >= c.truth - 1, `${periodMs} ms: ${c.hit}/${c.truth}`);
    assert.ok(c.false <= 1, `${periodMs} ms: ${c.false} false`);
  }
});

test('does not depend on which way is up, or on the units', () => {
  const plain = synthSignal({ seconds: 90, seed: 5 });
  const flipped = synthSignal({ seconds: 90, seed: 5, invert: true });
  const a = detectBreaths(plain.samples).length;
  const b = detectBreaths(flipped.samples).length;
  assert.ok(Math.abs(a - b) <= 1);
  const scaled = detectBreaths(plain.samples.map((s) => ({ t: s.t, v: s.v * 1e-4 + 40 }))).length;
  assert.equal(a, scaled);
});

test('reports the breath soon after its top, and says how late it was', () => {
  const { samples, tops } = synthSignal({ seconds: 120, seed: 2 });
  const breaths = detectBreaths(samples).filter((b) => b.t > WARM);
  for (const b of breaths) {
    assert.ok(b.confirmedAt > b.t);
    assert.ok(b.confirmedAt - b.t < 2500, `late by ${b.confirmedAt - b.t}`);
    assert.ok(Math.min(...tops.map((t) => Math.abs(t - b.t))) < 600);
  }
});

test('a flat line has no breaths', () => {
  const flat = Array.from({ length: 3000 }, (_, i) => ({ t: i * 33, v: 1 }));
  assert.equal(detectBreaths(flat).length, 0);
});

test('starts again after a hole in the signal', () => {
  const { samples } = synthSignal({ seconds: 120, seed: 4 });
  const holed = samples.filter((s) => s.t < 50000 || s.t > 60000);
  const breaths = detectBreaths(holed);
  assert.ok(!breaths.some((b) => b.t > 50500 && b.t < 59000));
  assert.ok(breaths.some((b) => b.t > 70000));
});

test('recovers when breathing becomes much shallower', () => {
  const { samples, tops } = synthSignal({ seconds: 240, seed: 6, sizeSpread: 0.05, noise: 0.01, drift: 0 });
  const quieter = samples.map((s) => ({ t: s.t, v: s.t > 100000 ? s.v * 0.2 : s.v }));
  const c = compare(tops, detectBreaths(quieter), 150000, 234000);
  assert.ok(c.hit >= c.truth - 1, `${c.hit}/${c.truth}`);
});

test('ignores bad input and samples that go back in time', () => {
  const d = new BreathDetector();
  assert.deepEqual(d.push({ t: NaN, v: 1 }), []);
  d.push({ t: 100, v: 1 });
  assert.deepEqual(d.push({ t: 50, v: 9 }), []);
  assert.equal(d.last.t, 100);
});
