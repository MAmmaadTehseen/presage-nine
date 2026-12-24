// Pairs key presses with breaths.
//
// People press at different points of a breath: some at the start of the
// inhale, some at the top, some on the way out. The camera signal also has its
// own delay. Neither matters for counting as long as it is steady, so we first
// estimate one offset for the whole session, then pair presses and breaths in
// order, one to one.

const median = (values) => {
  if (!values.length) return null;
  const s = [...values].sort((a, b) => a - b);
  const m = s.length >> 1;
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
};

/** Typical time between breaths, or null with fewer than two breaths. */
export function breathPeriod(breathTimes) {
  const gaps = [];
  for (let i = 1; i < breathTimes.length; i += 1) gaps.push(breathTimes[i] - breathTimes[i - 1]);
  return median(gaps);
}

function nearestDistance(sorted, x) {
  let lo = 0;
  let hi = sorted.length - 1;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (sorted[mid] < x) lo = mid + 1;
    else hi = mid;
  }
  const after = Math.abs(sorted[lo] - x);
  return lo > 0 ? Math.min(after, Math.abs(sorted[lo - 1] - x)) : after;
}

/**
 * The steady offset between presses and breaths (press minus breath), in ms.
 * Searches half a breath either way. Ties go to the smaller offset.
 */
export function estimateOffset(breathTimes, pressTimes, period = breathPeriod(breathTimes)) {
  if (!period || !pressTimes.length || breathTimes.length < 2) return 0;
  const half = period / 2;
  const cap = period / 3;
  const step = 25;
  let best = { offset: 0, cost: Infinity };
  for (let offset = -Math.floor(half / step) * step; offset <= half; offset += step) {
    let cost = 0;
    for (const p of pressTimes) cost += Math.min(nearestDistance(breathTimes, p - offset), cap);
    cost = cost / pressTimes.length + Math.abs(offset) * 0.01;
    if (cost < best.cost) best = { offset, cost };
  }
  return best.offset;
}

/**
 * Pair two ordered lists of times, one to one and in order, so that the total
 * mismatch is smallest. A pair further apart than `reach` is never made.
 * Returns { pairs: [[breathIndex, pressIndex]], lonelyBreaths, lonelyPresses }.
 */
export function pairInOrder(breathTimes, pressTimes, { offset = 0, reach }) {
  const n = breathTimes.length;
  const m = pressTimes.length;
  const skip = reach / 2; // leaving one item unpaired
  const w = m + 1;
  const cost = new Float64Array((n + 1) * w);
  const move = new Uint8Array((n + 1) * w); // 1 pair, 2 skip breath, 3 skip press
  for (let i = 1; i <= n; i += 1) {
    cost[i * w] = i * skip;
    move[i * w] = 2;
  }
  for (let j = 1; j <= m; j += 1) {
    cost[j] = j * skip;
    move[j] = 3;
  }
  for (let i = 1; i <= n; i += 1) {
    for (let j = 1; j <= m; j += 1) {
      const d = Math.abs(pressTimes[j - 1] - offset - breathTimes[i - 1]);
      const pair = d <= reach ? cost[(i - 1) * w + j - 1] + d : Infinity;
      const dropBreath = cost[(i - 1) * w + j] + skip;
      const dropPress = cost[i * w + j - 1] + skip;
      let c = pair;
      let k = 1;
      if (dropBreath < c) { c = dropBreath; k = 2; }
      if (dropPress < c) { c = dropPress; k = 3; }
      cost[i * w + j] = c;
      move[i * w + j] = k;
    }
  }
  const pairs = [];
  const lonelyBreaths = [];
  const lonelyPresses = [];
  let i = n;
  let j = m;
  while (i > 0 || j > 0) {
    const k = move[i * w + j];
    if (k === 1) { pairs.push([i - 1, j - 1]); i -= 1; j -= 1; }
    else if (k === 2) { lonelyBreaths.push(i - 1); i -= 1; }
    else { lonelyPresses.push(j - 1); j -= 1; }
  }
  return { pairs: pairs.reverse(), lonelyBreaths: lonelyBreaths.reverse(), lonelyPresses: lonelyPresses.reverse() };
}

/** Offset and pairing together, with the usual reach of 45% of a breath. */
export function align(breathTimes, pressTimes, options = {}) {
  const period = options.period ?? breathPeriod(breathTimes) ?? 4000;
  const offset = options.offset ?? estimateOffset(breathTimes, pressTimes, period);
  const reach = options.reach ?? Math.min(period * 0.45, 2500);
  return { period, offset, reach, ...pairInOrder(breathTimes, pressTimes, { offset, reach }) };
}

export { median };
