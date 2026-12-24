// A harder set of INVENTED breathing signals for testing the breath detector.
// Nothing here comes from a person. Results from it describe these signals and
// say nothing about how well a webcam reads real breathing.
//
// Where the sizes come from:
//  - Breath-to-breath variation (coefficient of variation) at rest: about 21%
//    for rate, 33% for depth and 18% for the share of a breath spent inhaling.
//    Tobin et al. 1988, J Appl Physiol 65:309, doi:10.1152/jappl.1988.65.1.309
//  - 5 to 40 breaths a minute is the range Presage gives for its waveform.
//    SmartSpectra docs, model-cards-and-limitations.md
//  - Webcam chest signals are sampled at about 30 Hz and carry breathing
//    between 0.05 and 2 Hz, so a heartbeat (about 1 to 1.5 Hz) is inside the
//    band. Massaroni et al. 2019, Sensors 19:2758, doi:10.3390/s19122758
//  - Sighs come every few minutes. Severs et al. 2022, Biol Psychol 170:108313,
//    doi:10.1016/j.biopsycho.2022.108313. Here they come more often, on purpose.
//  - Chest movement from the heart is usually given as tenths of a millimetre,
//    against millimetres for breathing, hence a ripple of 5 to 15% here.
// The sizes of drift, posture shifts, dropouts and gain changes are our own
// guesses, picked to be unkind. No source gives them for this SDK.

import { random } from '../scripts/synth.mjs';

const gauss = (rnd) => Math.sqrt(-2 * Math.log(1 - rnd())) * Math.cos(2 * Math.PI * rnd());
const between = (rnd, [a, b]) => a + (b - a) * rnd();
const clamp = (x, a, b) => Math.min(b, Math.max(a, x));

/** Random moments, about `every` ms apart, from 40 s on. */
function moments(rnd, every, total) {
  const out = [];
  for (let t = 40000 + every * rnd(); t < total - 8000; t += every * (0.6 + 0.8 * rnd())) out.push(t);
  return out;
}

const BASE = {
  seconds: 240,
  periodMs: 4000,
  periodCv: 0.21,
  sizeCv: 0.33,
  inhaleShare: 0.4,
  inhaleCv: 0.18,
  rest: [0, 0.2], // share of a breath spent resting after the exhale
  floorWander: 0.08, // how unevenly the breaths out end
  noise: 0.03,
  ripple: 0.05, // heartbeat, as a share of a normal breath
  drift: 0.3,
  fps: 30,
  timing: 0.08, // spread of the time between samples
};

/**
 * @returns {{samples: [{t, v}], tops: [ms], holes: [{from, to}]}}
 * `tops` are the true breath tops, `holes` the long gaps in the samples.
 */
export function benchSignal(options, seed) {
  const o = { ...BASE, ...options };
  const rnd = random(seed);
  const total = o.seconds * 1000;
  const spread = (cv, state) => {
    state.z = 0.3 * state.z + Math.sqrt(1 - 0.09) * gauss(rnd); // breaths resemble their neighbours a little
    const s = Math.sqrt(Math.log(1 + cv * cv));
    return Math.exp(s * state.z - (s * s) / 2);
  };

  // The breaths themselves.
  const zT = { z: 0 };
  const zS = { z: 0 };
  const sighs = o.sighEvery ? moments(rnd, o.sighEvery, total) : [];
  const pauses = o.pauseEvery ? moments(rnd, o.pauseEvery, total) : [];
  const shallow = (o.shallowEvery ? moments(rnd, o.shallowEvery, total) : [])
    .map((t) => ({ from: t, to: t + between(rnd, o.shallowFor), by: between(rnd, o.shallowBy) }));
  const breaths = [];
  let floor = 0;
  for (let t = -500 * rnd(); t < total + 20000;) {
    const slow = o.periodEnd ? o.periodMs + (o.periodEnd - o.periodMs) * clamp(t / total, 0, 1) : o.periodMs;
    const length = Math.max(1100, slow * spread(o.periodCv, zT));
    let size = clamp(spread(o.sizeCv, zS), 0.3, 2.2);
    let hold = 0;
    if (sighs.length && t > sighs[0]) { sighs.shift(); size = between(rnd, [2, 3.5]); hold = between(rnd, [1000, 5000]); }
    if (pauses.length && t > pauses[0]) { pauses.shift(); hold += between(rnd, o.pauseFor); }
    const quiet = shallow.find((s) => t >= s.from && t < s.to);
    if (quiet) size *= quiet.by;
    const rest = between(rnd, o.rest);
    const share = clamp(o.inhaleShare * (1 + o.inhaleCv * gauss(rnd)), 0.2, 0.62);
    const plateau = o.plateau ? between(rnd, o.plateau) * length : 0;
    const next = o.floorWander * gauss(rnd);
    breaths.push({
      t, size, floor, next, up: share * (1 - rest) * length, plateau,
      down: (1 - share) * (1 - rest) * length, end: t + length + plateau + hold,
    });
    t = breaths.at(-1).end;
    floor = next;
  }
  const chest = (b, t) => {
    const top = b.floor + b.size;
    let x = t - b.t;
    if (x < b.up) return b.floor + b.size * (0.5 - 0.5 * Math.cos((Math.PI * x) / b.up));
    x -= b.up;
    if (x < b.plateau) return top - 0.06 * b.size * Math.sin((Math.PI * x) / b.plateau);
    x -= b.plateau;
    if (x < b.down) return b.next + (top - b.next) * (0.5 + 0.5 * Math.cos(Math.PI * (x / b.down) ** 0.8));
    return b.next;
  };

  // What happens to the signal on the way.
  const steps = (o.shiftEvery ? moments(rnd, o.shiftEvery, total) : [])
    .map((t) => ({ t, by: (rnd() < 0.5 ? -1 : 1) * between(rnd, o.shiftBy), over: between(rnd, [250, 1200]) }));
  const twitches = (o.twitchEvery ? moments(rnd, o.twitchEvery, total) : [])
    .map((t) => ({ t, by: (rnd() < 0.5 ? -1 : 1) * between(rnd, [0.4, 1.2]), over: between(rnd, [250, 600]) }));
  const gains = (o.gainEvery ? moments(rnd, o.gainEvery, total) : [])
    .map((t) => ({ t, by: rnd() < 0.5 ? between(rnd, o.gainBy) : 1 / between(rnd, o.gainBy), over: between(rnd, [500, 6000]) }));
  const cuts = (o.cutEvery ? moments(rnd, o.cutEvery, total) : []).map((t) => ({ from: t, to: t + between(rnd, o.cutFor) }));
  const phase = [rnd(), rnd(), rnd()].map((x) => x * 2 * Math.PI);
  const pulse = between(rnd, [55, 95]) / 60000;

  const samples = [];
  let i = 0;
  let beat = 0;
  let red = 0;
  let slowFps = 1;
  for (let t = 0; t < total;) {
    while (t >= breaths[i].end) i += 1;
    let v = chest(breaths[i], t);
    v += o.drift * (0.6 * Math.sin((2 * Math.PI * t) / 41000 + phase[0]) + 0.4 * Math.sin((2 * Math.PI * t) / 23000 + phase[1]));
    v += o.ripple * (Math.sin(2 * Math.PI * beat) + 0.4 * Math.sin(4 * Math.PI * beat + phase[2]));
    v += o.noise * gauss(rnd) + red;
    for (const s of steps) v += s.by / (1 + Math.exp((-8 * (t - s.t)) / s.over));
    for (const s of twitches) if (t > s.t && t < s.t + s.over) v += s.by * Math.sin((Math.PI * (t - s.t)) / s.over);
    let g = 1;
    for (const s of gains) g *= s.by ** clamp((t - s.t) / s.over, 0, 1);
    v *= g * (o.invert ? -1 : 1);
    if (!cuts.some((c) => t > c.from && t < c.to)) samples.push({ t, v });
    if (o.unsteadyFps && rnd() < 0.01) slowFps = between(rnd, o.unsteadyFps);
    const dt = Math.max(4, (1000 / (o.fps * slowFps)) * (1 + o.timing * gauss(rnd)));
    red = 0.97 * red + (o.redNoise ?? 0) * gauss(rnd);
    beat += dt * pulse * (1 + 0.05 * gauss(rnd));
    t += dt;
  }
  if (o.trackerHighpassMs) highpass(samples, o.trackerHighpassMs);
  return {
    samples,
    tops: breaths.map((b) => b.t + b.up).filter((t) => t > 0 && t < total),
    holes: cuts.filter((c) => c.to - c.from > 1000),
  };
}

/** Some camera pipelines remove slow movement, which bends the shape of long breaths. */
function highpass(samples, tau) {
  let mean = samples[0].v;
  for (let i = 0; i < samples.length; i += 1) {
    const dt = i ? samples[i].t - samples[i - 1].t : 0;
    mean += (samples[i].v - mean) * (1 - Math.exp(-dt / tau));
    samples[i].v -= mean;
  }
}

/** Used while working on the detector. */
export const TUNING = {
  seeds: Array.from({ length: 20 }, (_, i) => 100 + i),
  conditions: {
    'ordinary uneven breathing': {},
    'slow, 6 a minute': { periodMs: 10000 },
    'fast, 24 a minute': { periodMs: 2500 },
    'very uneven lengths': { periodCv: 0.35 },
    'shallow stretches': { shallowEvery: 55000, shallowFor: [15000, 30000], shallowBy: [0.3, 0.5] },
    'pauses of 4 to 10 s': { pauseEvery: 35000, pauseFor: [4000, 10000] },
    'sighs': { sighEvery: 45000 },
    'held at the top': { plateau: [0.15, 0.45] },
    'strong slow drift': { drift: 1.5 },
    'posture shifts': { shiftEvery: 40000, shiftBy: [1, 4] },
    'twitches': { twitchEvery: 20000 },
    'dropouts under 1 s': { cutEvery: 12000, cutFor: [200, 900] },
    'dropouts of 1 to 3 s': { cutEvery: 40000, cutFor: [1100, 3000] },
    'uneven sample timing': { timing: 0.4, unsteadyFps: [0.25, 1] },
    'strong heartbeat ripple': { ripple: 0.12 },
    'noisy': { noise: 0.12, redNoise: 0.02 },
    'very noisy': { noise: 0.2, redNoise: 0.04, ripple: 0.08 },
    'upside down': { invert: true },
    'gain changes': { gainEvery: 45000, gainBy: [2, 4] },
  },
};

/**
 * Kept apart, with other seeds, other settings and some conditions that are
 * not in the tuning set at all. Written before the detector was changed.
 */
export const HELD_OUT = {
  seeds: Array.from({ length: 30 }, (_, i) => 9001 + 7 * i),
  conditions: {
    'ordinary uneven breathing': { periodMs: 4600, inhaleShare: 0.36 },
    'slow, 7 a minute': { periodMs: 8600, rest: [0.1, 0.35] },
    'fast, 28 a minute': { periodMs: 2140 },
    'very uneven lengths': { periodMs: 3600, periodCv: 0.4 },
    'shallow stretches': { shallowEvery: 70000, shallowFor: [20000, 40000], shallowBy: [0.25, 0.45] },
    'pauses of 5 to 12 s': { periodMs: 4400, pauseEvery: 45000, pauseFor: [5000, 12000] },
    'sighs': { periodMs: 3700, sighEvery: 60000 },
    'held at the top': { periodMs: 4800, plateau: [0.2, 0.5] },
    'strong slow drift': { periodMs: 4500, drift: 1.8 },
    'posture shifts': { periodMs: 3800, shiftEvery: 50000, shiftBy: [1.5, 5] },
    'twitches': { periodMs: 4300, twitchEvery: 25000 },
    'dropouts under 1 s': { periodMs: 3500, cutEvery: 10000, cutFor: [300, 950] },
    'dropouts of 1 to 4 s': { periodMs: 4200, cutEvery: 50000, cutFor: [1100, 4000] },
    'uneven sample timing': { periodMs: 3700, timing: 0.5, unsteadyFps: [0.2, 0.9], fps: 25 },
    'strong heartbeat ripple': { periodMs: 4700, ripple: 0.14 },
    'noisy': { periodMs: 4400, noise: 0.1, redNoise: 0.025 },
    'upside down': { periodMs: 4400, invert: true, inhaleShare: 0.36 },
    'gain changes': { periodMs: 3800, gainEvery: 55000, gainBy: [2, 5] },
    // Not in the tuning set:
    'new: slowing down from 20 to 7 a minute': { periodMs: 3000, periodEnd: 8600 },
    'new: slow movement removed by the tracker': { periodMs: 5000, trackerHighpassMs: 3000 },
    'new: shallow, with a strong heartbeat': { periodMs: 4000, ripple: 0.12, shallowEvery: 70000, shallowFor: [20000, 30000], shallowBy: [0.4, 0.6] },
    'new: a bit of everything': {
      periodMs: 4100, periodCv: 0.25, drift: 0.8, ripple: 0.08, noise: 0.06, sighEvery: 80000, pauseEvery: 90000, pauseFor: [3000, 7000],
      shiftEvery: 90000, shiftBy: [1, 3], twitchEvery: 60000, cutEvery: 40000, cutFor: [200, 900], unsteadyFps: [0.4, 1], gainEvery: 100000, gainBy: [1.5, 2.5],
    },
  },
};
