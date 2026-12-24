import test from 'node:test';
import assert from 'node:assert/strict';
import { detectBreaths } from '../src/core/breath-detector.js';
import { runBench } from '../bench/run.mjs';
import { TUNING, benchSignal } from '../bench/signals.mjs';

// Invented signals only. This guards the code against getting worse; it says
// nothing about real breathing.
test('stays good on the hard invented signals', () => {
  const rows = runBench({ seeds: [100, 101, 102], conditions: TUNING.conditions }, detectBreaths);
  const sum = (k) => rows.reduce((n, r) => n + r[k], 0);
  assert.ok(sum('missed') / sum('truth') < 0.01, `${sum('missed')} missed of ${sum('truth')}`);
  assert.ok(sum('extra') / sum('truth') < 0.01, `${sum('extra')} extra of ${sum('truth')}`);
});

test('the bench gives the same signal for the same seed', () => {
  assert.deepEqual(benchSignal(TUNING.conditions.sighs, 5), benchSignal(TUNING.conditions.sighs, 5));
  assert.notDeepEqual(benchSignal(TUNING.conditions.sighs, 5).tops, benchSignal(TUNING.conditions.sighs, 6).tops);
});

test('finds breaths again right after a hole, without warming up', () => {
  const { samples, tops } = benchSignal({}, 3);
  const after = detectBreaths(samples.filter((s) => s.t < 100000 || s.t > 102500)).filter((b) => b.t > 102500);
  const next = tops.filter((t) => t > 103500).slice(0, 3);
  for (const t of next) assert.ok(after.some((b) => Math.abs(b.t - t) < 600), `nothing near ${t}`);
});
