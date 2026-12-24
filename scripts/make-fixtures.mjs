// Writes the invented signals used by `npm run replay`. See synth.mjs.
import { writeFileSync } from 'node:fs';
import { synthPresses, synthSignal } from './synth.mjs';

function write(name, { mode, seconds, seed, plan, bumps = [], from = 34000 }) {
  const { samples, tops } = synthSignal({ seconds, seed, bumps });
  const after = tops.filter((t) => t > from + 800);
  const to = seconds * 1000 - 200;
  const presses = (mode === 'check'
    ? after.map((t) => ({ t: t + 220, key: 'count' }))
    : synthPresses(after, plan)).filter((p) => p.t < to - 1500);
  const recording = {
    format: 'nine-recording', version: 1, source: 'synthetic', createdAt: '2026-12-24T00:00:00.000Z',
    sdkVersion: null, mode, from, to, sampleDelayMs: null,
    samples: samples.map((s) => [Math.round(s.t * 10) / 10, Number(s.v.toFixed(4)), s.stable ? 1 : 0]),
    validations: bumps.flatMap((b) => [[b.from, 12, 'Hold still'], [b.to, 0, '']]),
    rates: [],
    presses: presses.map((p) => [Math.round(p.t), p.key]),
  };
  writeFileSync(new URL(`../fixtures/${name}.json`, import.meta.url), `${JSON.stringify(recording)}\n`);
  console.log(name, `${samples.length} samples, ${presses.length} keys`);
}

write('synthetic-count', { mode: 'count', seconds: 330, seed: 21, plan: [9, 9, { skip: 6 }, 9, 9, { lost: 5 }, 8], bumps: [{ from: 205000, to: 211000 }] });
write('synthetic-check', { mode: 'check', seconds: 156, seed: 8 });
