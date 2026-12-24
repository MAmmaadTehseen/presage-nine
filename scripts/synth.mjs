// Makes an invented breathing signal for tests and for working on the screen
// without a camera. Nothing here comes from a person, and every file it writes
// says so ("source": "synthetic").

export function random(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let x = Math.imul(a ^ (a >>> 15), 1 | a);
    x = (x + Math.imul(x ^ (x >>> 7), 61 | x)) ^ x;
    return ((x ^ (x >>> 14)) >>> 0) / 4294967296;
  };
}

const gauss = (rnd) => Math.sqrt(-2 * Math.log(1 - rnd())) * Math.cos(2 * Math.PI * rnd());

/** One breath: rise over 40% of its length, then fall and rest. */
function shape(x) {
  if (x < 0.4) return 0.5 - 0.5 * Math.cos((Math.PI * x) / 0.4);
  if (x < 0.85) return 0.5 + 0.5 * Math.cos((Math.PI * (x - 0.4)) / 0.45);
  return 0;
}

/**
 * @returns {samples: [{t, v, stable}], tops: [ms]} `tops` are the true breath tops.
 */
export function synthSignal({
  seconds, seed = 1, periodMs = 4200, periodSpread = 0.12, sizeSpread = 0.18,
  noise = 0.03, drift = 0.15, fps = 30, stableAfterMs = 31000, bumps = [], invert = false,
}) {
  const rnd = random(seed);
  const total = seconds * 1000;
  const breaths = [];
  for (let t = 0; t < total + 10000;) {
    const length = periodMs * Math.exp(periodSpread * gauss(rnd));
    breaths.push({ t, length, size: Math.max(0.45, 1 + sizeSpread * gauss(rnd)) });
    t += length;
  }
  const samples = [];
  let i = 0;
  let t = 0;
  while (t < total) {
    while (t >= breaths[i].t + breaths[i].length) i += 1;
    const b = breaths[i];
    let v = b.size * shape((t - b.t) / b.length);
    v += drift * Math.sin((2 * Math.PI * t) / 47000);
    v += noise * gauss(rnd);
    for (const bump of bumps) {
      if (t >= bump.from && t <= bump.to) v += 2.5 * Math.sin((2 * Math.PI * (t - bump.from)) / 900);
    }
    const bumpy = bumps.some((x) => t >= x.from && t <= x.to + 4000);
    samples.push({ t, v: invert ? -v : v, stable: t >= stableAfterMs && !bumpy });
    t += 1000 / fps + (rnd() - 0.5) * 4;
  }
  const tops = breaths.map((b) => b.t + 0.4 * b.length).filter((x) => x < total);
  return { samples, tops };
}

/**
 * Keys for a list of breath tops. `plan` gives one entry per set:
 * 9 for a clean set, another number to press nine on that breath,
 * {skip: k} to forget the key on breath k, {extra: k} to press twice there,
 * {lost: k} to press the lost key after breath k.
 */
export function synthPresses(tops, plan, { seed = 7, offset = 180, jitter = 90 } = {}) {
  const rnd = random(seed);
  const at = (t) => t + offset + jitter * gauss(rnd);
  const presses = [];
  let i = 0;
  for (const step of plan) {
    const s = typeof step === 'number' ? { nineOn: step } : { nineOn: 9, ...step };
    if (s.skip || s.extra) s.nineOn = s.extra ? 8 : 10;
    if (s.lost) {
      for (let k = 1; k <= s.lost; k += 1) presses.push({ t: at(tops[i++]), key: 'count' });
      presses.push({ t: presses.at(-1).t + 1500, key: 'lost' });
      i += 1; // a breath to settle before starting again
      continue;
    }
    for (let k = 1; k < s.nineOn; k += 1) {
      const t = at(tops[i++]);
      if (k === s.skip) continue;
      presses.push({ t, key: 'count' });
      if (k === s.extra) presses.push({ t: t + 1300, key: 'count' });
    }
    presses.push({ t: at(tops[i++]), key: 'nine' });
  }
  return presses;
}
