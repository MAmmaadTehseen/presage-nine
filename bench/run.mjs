// Measures missed and extra breaths on INVENTED signals (see signals.mjs).
//   npm run bench                 the tuning set
//   npm run bench -- --held-out   the set kept apart from tuning
//   npm run bench -- --detector=FILE   the same with another detector module
import { pathToFileURL } from 'node:url';
import { pairInOrder, estimateOffset, breathPeriod } from '../src/core/alignment.js';
import { HELD_OUT, TUNING, benchSignal } from './signals.mjs';

// The SDK does not trust its own trace for the first 30 s, and neither do we.
const FROM = 35000;
const EDGE = 6000;

/** Misses and extras for one signal, matched one to one after removing a steady offset, as the app does. */
export function measure({ samples, tops, holes }, detect) {
  const breaths = detect(samples);
  const times = breaths.map((b) => b.t);
  const to = samples.at(-1).t - EDGE;
  const inHole = (t) => holes.some((h) => t > h.from - 300 && t < h.to + 300);
  const counts = (t) => t > FROM && t < to && !inHole(t);
  const period = breathPeriod(tops);
  const offset = estimateOffset(tops, times, period);
  const { pairs, lonelyBreaths, lonelyPresses } = pairInOrder(tops, times, { offset, reach: Math.min(period * 0.45, 2500) });
  const missed = lonelyBreaths.filter((i) => counts(tops[i]));
  const extra = lonelyPresses.filter((j) => counts(times[j] - offset));

  // The app judges runs of nine breaths, so one slip spoils a whole set.
  const wrongAt = [...missed.map((i) => tops[i]), ...extra.map((j) => times[j] - offset)];
  const real = tops.filter((t) => t > FROM && t < to);
  let sets = 0;
  let spoiled = 0;
  for (let i = 0; i + 9 < real.length; i += 9) {
    if (holes.some((h) => h.from < real[i + 9] && h.to > real[i])) continue;
    sets += 1;
    if (wrongAt.some((t) => t >= real[i] && t < real[i + 9])) spoiled += 1;
  }
  const late = pairs.filter(([i]) => counts(tops[i])).map(([, j]) => breaths[j].confirmedAt - breaths[j].t);
  return { truth: tops.filter(counts).length, missed: missed.length, extra: extra.length, sets, spoiled, late };
}

export function runBench({ seeds, conditions }, detect) {
  return Object.entries(conditions).map(([name, options]) => {
    const sum = { name, truth: 0, missed: 0, extra: 0, sets: 0, spoiled: 0, late: [] };
    for (const seed of seeds) {
      const r = measure(benchSignal(options, seed), detect);
      for (const k of ['truth', 'missed', 'extra', 'sets', 'spoiled']) sum[k] += r[k];
      sum.late.push(...r.late);
    }
    return sum;
  });
}

export function table(rows) {
  const pc = (a, b) => (b ? `${((100 * a) / b).toFixed(1)}%` : '-');
  const mid = (a) => [...a].sort((x, y) => x - y)[a.length >> 1];
  const all = { name: 'ALL', truth: 0, missed: 0, extra: 0, sets: 0, spoiled: 0, late: [] };
  for (const r of rows) {
    for (const k of ['truth', 'missed', 'extra', 'sets', 'spoiled']) all[k] += r[k];
    all.late.push(...r.late);
  }
  const line = (cells) => cells.map((c, i) => (i ? String(c).padStart(9) : c.padEnd(42))).join('');
  return [
    line(['condition', 'breaths', 'missed', 'extra', 'bad sets', 'sure (ms)']),
    ...[...rows, all].map((r) => line([r.name, r.truth, pc(r.missed, r.truth), pc(r.extra, r.truth), pc(r.spoiled, r.sets), Math.round(mid(r.late))])),
  ].join('\n');
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const file = process.argv.find((a) => a.startsWith('--detector='))?.slice(11);
  const { detectBreaths } = await import(file ? pathToFileURL(file).href : '../src/core/breath-detector.js');
  const held = process.argv.includes('--held-out');
  console.log(`INVENTED signals, ${held ? 'held-out' : 'tuning'} set. This is not accuracy on real breathing.\n`);
  console.log(table(runBench(held ? HELD_OUT : TUNING, detectBreaths)));
  console.log('\nbad sets: runs of nine breaths with at least one miss or extra. sure: typical time from a breath to being sure of it.');
}
