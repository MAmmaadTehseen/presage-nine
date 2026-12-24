// Finds individual breaths in a live breathing trace.
//
// The SmartSpectra SDK gives a chest-movement waveform (about 30 samples a
// second) and a 30-second average rate. It does not mark single breaths, so
// this module does. It is pure: samples in, breath events out, no clock, no
// DOM, no SDK.
//
// Method: light smoothing, then a turning-point tracker with hysteresis. A top
// is only accepted once the trace has fallen away from it by a share of the
// person's own recent breath size. That is what makes it ignore wobble, and it
// is also why a breath is reported a moment after it happened. Each event says
// both when the breath peaked (`t`) and when we became sure (`confirmedAt`).
//
// The share is small on a clean trace, so that shallow breaths are found, and
// grows with the measured roughness of the trace, so that noise is not.
//
// When no turn comes for longer than a usual breath, the share shrinks, so
// breathing that suddenly gets smaller is picked up again. What stops a
// heartbeat from passing as a breath then is time: a rise has to last a
// certain share of this person's usual breath.
//
// Units: time in milliseconds, trace value in the SDK's arbitrary units.

export const DETECTOR_DEFAULTS = Object.freeze({
  smoothingMs: 250, // time constant of the low-pass filter
  turnShare: 0.12, // share of a typical swing needed to accept a turn
  roughTurns: 3, // ... and at least this many times the roughness of the trace
  maxTurnShare: 0.3, // ... but never more than this share
  roughMs: 200, // roughness is how much the trace bends within this time
  roughWindowMs: 10000, // and is the median over this long
  warmupMs: 4000, // signal needed before the first turn can be judged
  warmupWindowMs: 8000, // window used to guess the size of a breath at first
  minBreathMs: 1000, // two tops closer than this are one breath
  minBreathShare: 0.4, // ... or closer than this share of a usual breath
  minRiseMs: 400, // a rise faster than this is a twitch, not a breath
  minRiseShare: 0.15, // ... or faster than this share of a usual breath
  gapMs: 1000, // a hole in the signal this long restarts the tracker
  memory: 9, // how many recent swings define "typical"
  relaxAfter: 1.5, // no turn for this many usual breaths: trust smaller swings
  relaxPace: 0.7, // how fast the share then shrinks, in usual breaths
  relaxFloor: 0.35, // but never below this part of the normal share
});

const median = (values) => {
  const s = [...values].sort((a, b) => a - b);
  const m = s.length >> 1;
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
};
const clamp = (x, lo, hi) => Math.min(hi, Math.max(lo, x));

export class BreathDetector {
  constructor(options = {}) {
    this.options = { ...DETECTOR_DEFAULTS, ...options };
    this.reset();
  }

  /** Forget everything, including how big and how long this person's breaths are. */
  reset() {
    this.swings = []; // sizes of recent accepted swings
    this.spacings = []; // times between recent breaths
    this.roughness = 0;
    this.#restart();
  }

  /** Start tracking afresh after a hole, but keep what we know of the breathing. */
  #restart() {
    this.last = null; // last smoothed sample {t, v}
    this.recent = []; // samples used only while warming up
    this.bends = []; // how far the trace bends over a fifth of a second, lately
    this.lags = []; // smoothed samples needed to measure that
    this.direction = 0; // 1 rising, -1 falling, 0 not known yet
    this.high = null; // running maximum since the last bottom
    this.low = null; // running minimum since the last top
    this.broken = null; // a rise that was too short to be a breath
    this.lastTurnAt = null;
    this.lastBreathAt = -Infinity;
  }

  /** The usual time between breaths, or a middling guess before we know it. */
  get period() {
    return this.spacings.length >= 3 ? clamp(median(this.spacings), 1500, 12000) : 4000;
  }

  /** Size of swing that counts as a turn right now, or null while warming up. */
  threshold(t) {
    const o = this.options;
    let typical;
    if (this.swings.length >= 3) {
      typical = median(this.swings);
    } else {
      if (!this.recent.length || t - this.recent[0].t < o.warmupMs) return null;
      let lo = Infinity;
      let hi = -Infinity;
      for (const s of this.recent) {
        if (s.v < lo) lo = s.v;
        if (s.v > hi) hi = s.v;
      }
      typical = hi - lo;
    }
    if (!(typical > 0)) return null;
    const wanted = Math.max(typical * o.turnShare * this.#relax(t), this.roughness * o.roughTurns);
    return Math.min(wanted, typical * o.maxTurnShare);
  }

  /** 1 normally, shrinking when no turn has been seen for a while. */
  #relax(t) {
    const o = this.options;
    if (this.lastTurnAt === null) return 1;
    const quiet = (t - this.lastTurnAt) / this.period - o.relaxAfter;
    return quiet > 0 ? Math.max(o.relaxFloor, Math.exp(-quiet / o.relaxPace)) : 1;
  }

  /**
   * Keep track of how rough the trace is. A breath is almost straight over a
   * fifth of a second; noise and heartbeats are not.
   */
  #feel(s) {
    const { roughMs, roughWindowMs } = this.options;
    const { lags, bends } = this;
    lags.push(s);
    while (lags.length > 2 && lags[1].t <= s.t - 2 * roughMs) lags.shift();
    if (s.t - lags[0].t < 2 * roughMs || (bends.length && s.t - bends.at(-1).t < roughMs / 2)) return;
    const mid = lags.find((x) => x.t >= s.t - roughMs);
    bends.push({ t: s.t, v: Math.abs(s.v - 2 * mid.v + lags[0].v) });
    while (s.t - bends[0].t > roughWindowMs) bends.shift();
    this.roughness = median(bends.map((x) => x.v));
  }

  /**
   * Feed one sample. Returns an array with zero or one breath event:
   * { t, onset, confirmedAt, size }.
   */
  push({ t, v }) {
    if (!Number.isFinite(t) || !Number.isFinite(v)) return [];
    const o = this.options;
    if (this.last) {
      if (t <= this.last.t) return [];
      if (t - this.last.t > o.gapMs) this.#restart();
    }

    const prev = this.last;
    const smooth = prev ? prev.v + (v - prev.v) * (1 - Math.exp(-(t - prev.t) / o.smoothingMs)) : v;
    const s = { t, v: smooth };
    this.last = s;
    this.#feel(s);

    if (this.swings.length < 3) {
      this.recent.push(s);
      while (this.recent.length && t - this.recent[0].t > o.warmupWindowMs) this.recent.shift();
    }

    if (!this.high || s.v >= this.high.v) this.high = s;
    if (!this.low || s.v <= this.low.v) this.low = s;

    const need = this.threshold(t);
    if (need === null) return [];

    if (this.direction === 0) {
      // Decide which way we are going from whichever extreme came last.
      if (this.high.t > this.low.t && s.v < this.high.v - need) return this.#top(s);
      if (this.low.t > this.high.t && s.v > this.low.v + need) this.#bottom(s);
      return [];
    }
    if (this.direction === 1 && s.v < this.high.v - need) return this.#top(s);
    if (this.direction === -1 && s.v > this.low.v + need) this.#bottom(s);
    return [];
  }

  #top(s) {
    const o = this.options;
    const { high, period } = this;
    // A rise broken by a twitch or a heartbeat is still one rise.
    const low = this.broken && high.v > this.broken.high.v ? this.broken.low : this.low;
    const size = high.v - low.v;
    const relaxed = this.#relax(s.t) < 1;
    this.direction = -1;
    this.low = s;
    const tooSoon = high.t - this.lastBreathAt < Math.max(o.minBreathMs, o.minBreathShare * period);
    const tooSharp = high.t - low.t < Math.max(o.minRiseMs, o.minRiseShare * period);
    if (tooSoon || tooSharp) {
      this.broken = { low, high }; // not a breath, but maybe part of one
      return [];
    }
    this.broken = null;
    this.lastTurnAt = s.t;
    this.#remember(size, relaxed);
    if (Number.isFinite(this.lastBreathAt)) {
      this.spacings.push(high.t - this.lastBreathAt);
      if (this.spacings.length > o.memory) this.spacings.shift();
    }
    this.lastBreathAt = high.t;
    // The filter delays the trace by roughly its time constant; undo that.
    return [{
      t: high.t - o.smoothingMs,
      onset: low.t - o.smoothingMs,
      confirmedAt: s.t,
      size,
    }];
  }

  #bottom(s) {
    if (this.high && this.high.t < this.low.t) this.#remember(this.high.v - this.low.v, this.#relax(s.t) < 1);
    if (this.broken && this.low.v <= this.broken.low.v) this.broken = null;
    this.direction = 1;
    if (!this.broken) this.lastTurnAt = s.t;
    this.high = s;
  }

  #remember(size, relaxed) {
    // Breathing changed size: forget the old size instead of averaging it in.
    if (relaxed) this.swings = [size, size];
    this.swings.push(size);
    if (this.swings.length > this.options.memory) this.swings.shift();
  }
}

/** Run a whole recording through the detector. */
export function detectBreaths(samples, options) {
  const detector = new BreathDetector(options);
  const breaths = [];
  for (const s of samples) breaths.push(...detector.push(s));
  return breaths;
}
