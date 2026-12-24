// Compares the count in the keys with the breaths in the signal.
//
// A "set" is one run of the exercise: one key for breaths 1 to 8, another key
// for breath 9. The question for each set is simple: when the nine key was
// pressed, how many breaths had really gone by since the last nine?
//
// Pure functions only. Times are in milliseconds.

import { align, median } from './alignment.js';
import { coveredMs, overlaps } from './signal-quality.js';

export const NINE = 9;

const lastBreathAtOrBefore = (times, t) => {
  let index = -1;
  for (let i = 0; i < times.length && times[i] <= t; i += 1) index = i;
  return index;
};

/**
 * @param breaths [{t}] detected breaths, in order
 * @param presses [{t, key}] key is 'count', 'nine' or 'lost', in order
 * @param spans   untrusted stretches [{from, to, reason}]
 */
export function scoreSets({ breaths, presses, spans = [], offset }) {
  const times = breaths.map((b) => b.t);
  const counted = presses.filter((p) => p.key !== 'lost');
  const a = align(times, counted.map((p) => p.t), { offset });
  const breathOf = new Map(a.pairs.map(([b, p]) => [counted[p], b]));

  const positionOf = (press) => {
    if (breathOf.has(press)) return breathOf.get(press);
    return lastBreathAtOrBefore(times, press.t - a.offset + a.period * 0.25);
  };

  const sets = [];
  let anchor = null; // index of the breath before breath one of this set
  let open = [];
  for (const press of presses) {
    open.push(press);
    if (press.key === 'count') continue;

    const keys = open.filter((p) => p.key !== 'lost');
    if (anchor === null) anchor = keys.length ? positionOf(keys[0]) - 1 : lastBreathAtOrBefore(times, press.t);
    const end = press.key === 'nine' ? positionOf(press) : lastBreathAtOrBefore(times, press.t);
    const elapsed = Math.max(0, end - anchor);
    const from = anchor >= 0 && times[anchor] !== undefined ? times[anchor] : open[0].t - a.period;
    const to = press.t;

    const setBreaths = [];
    for (let i = Math.max(0, anchor + 1); i <= end; i += 1) setBreaths.push(times[i]);
    const pairedBreaths = new Set(keys.map((k) => breathOf.get(k)));
    const missed = [];
    for (let i = Math.max(0, anchor + 1); i <= end; i += 1) if (!pairedBreaths.has(i)) missed.push(i - anchor);
    const extraKeys = keys.filter((k) => !breathOf.has(k));

    let verdict;
    if (overlaps(spans, from, to)) verdict = 'unscored';
    else if (press.key === 'lost') verdict = 'lost';
    else if (elapsed === NINE) verdict = 'on';
    else verdict = elapsed < NINE ? 'early' : 'late';

    sets.push({
      number: sets.length + 1,
      verdict,
      endedWith: press.key,
      from,
      to,
      elapsed,
      keyCount: keys.length,
      missed, // which breaths of the set had no key
      extra: extraKeys.length, // keys that matched no breath
      firstSlip: firstSlip(missed, extraKeys, times, anchor, a),
      breathTimes: setBreaths,
      keyTimes: open.map((p) => ({ t: p.t, key: p.key })),
    });

    anchor = press.key === 'nine' ? end : null;
    open = [];
  }
  return { sets, offset: a.offset, period: a.period };
}

function firstSlip(missed, extraKeys, times, anchor, a) {
  const candidates = [];
  if (missed.length) candidates.push({ kind: 'missed', breath: missed[0], t: times[anchor + missed[0]] });
  if (extraKeys.length) {
    const t = extraKeys[0].t - a.offset;
    candidates.push({ kind: 'extra', breath: Math.max(1, lastBreathAtOrBefore(times, t) - anchor), t });
  }
  return candidates.sort((x, y) => x.t - y.t)[0] ?? null;
}

/** Totals for a session. */
export function summarise({ sets, presses, spans, from, to }) {
  const by = (v) => sets.filter((s) => s.verdict === v).length;
  const on = by('on');
  const scored = sets.length - by('unscored');

  let streak = 0;
  let longest = 0;
  for (const s of sets) {
    // A set we could not score might have been wrong, so it ends the streak.
    streak = s.verdict === 'on' ? streak + 1 : 0;
    longest = Math.max(longest, streak);
  }

  return {
    sets: sets.length,
    scored,
    on,
    early: by('early'),
    late: by('late'),
    lost: by('lost'),
    unscored: by('unscored'),
    accuracy: scored ? on / scored : null,
    longestStreak: longest,
    keysOnly: scoreKeysOnly(presses),
    unscoredMs: coveredMs(spans, from, to),
    durationMs: to - from,
  };
}

/**
 * The score from the keys alone, the way the 2014 study worked it out for
 * Study 2: 1 - (wrong 9-counts + self-caught) / (all 9-counts + self-caught).
 */
export function scoreKeysOnly(presses) {
  let ones = 0;
  let right = 0;
  let wrong = 0;
  let lost = 0;
  for (const p of presses) {
    if (p.key === 'count') { ones += 1; continue; }
    if (p.key === 'lost') lost += 1;
    else if (ones === NINE - 1) right += 1;
    else wrong += 1;
    ones = 0;
  }
  const total = right + wrong + lost;
  return { right, wrong, lost, accuracy: total ? right / total : null };
}

/**
 * The camera check: the person taps once per breath and we see how many taps
 * have a detected breath and how many detected breaths have a tap.
 * Untrusted stretches are left out and reported.
 */
export function scoreTaps({ breaths, taps, spans = [] }) {
  const trusted = (t) => !spans.some((s) => s.from <= t && s.to >= t);
  const tapTimes = taps.map((p) => p.t);
  const a = align(breaths.map((b) => b.t), tapTimes);
  const first = tapTimes[0] - a.offset - a.reach;
  const last = tapTimes.at(-1) - a.offset + a.reach;
  const inRange = (t) => t >= first && t <= last;

  const pairs = a.pairs.filter(([b, p]) => trusted(breaths[b].t) && trusted(tapTimes[p]));
  const missedAt = a.lonelyPresses.filter((p) => trusted(tapTimes[p])).map((p) => tapTimes[p] - a.offset);
  const extraAt = a.lonelyBreaths.filter((b) => trusted(breaths[b].t) && inRange(breaths[b].t)).map((b) => breaths[b].t);
  const missed = missedAt.length;
  const extra = extraAt.length;
  const residuals = pairs.map(([b, p]) => Math.abs(tapTimes[p] - a.offset - breaths[b].t));
  const matched = pairs.length;
  return {
    taps: matched + missed,
    breaths: matched + extra,
    matched,
    missed, // taps with no detected breath
    extra, // detected breaths with no tap
    missedAt, // when those happened, on the clock of the trace
    extraAt,
    leftOut: tapTimes.length - matched - missed,
    share: matched + missed ? matched / (matched + missed) : null,
    offsetMs: a.offset,
    spreadMs: residuals.length ? median(residuals) : null,
  };
}
