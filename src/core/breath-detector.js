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
// Units: time in milliseconds, trace value in the SDK's arbitrary units.

export const DETECTOR_DEFAULTS = Object.freeze({
  smoothingMs: 250, // time constant of the low-pass filter
  turnShare: 0.3, // share of a typical swing needed to accept a turn
  warmupMs: 4000, // signal needed before the first turn can be judged
  warmupWindowMs: 8000, // window used to guess the size of a breath at first
  minBreathMs: 1500, // 40 breaths a minute, the top of the SDK's range
  minRiseMs: 400, // a rise faster than this is a twitch, not a breath
  gapMs: 1000, // a hole in the signal this long restarts the tracker
  memory: 9, // how many recent swings define "typical"
  relaxAfterMs: 12000, // no turn for this long: start trusting smaller swings
});

const median = (values) => {
  const s = [...values].sort((a, b) => a - b);
  const m = s.length >> 1;
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
};

export class BreathDetector {
  constructor(options = {}) {
    this.options = { ...DETECTOR_DEFAULTS, ...options };
    this.reset();
  }

  reset() {
    this.last = null; // last smoothed sample {t, v}
    this.recent = []; // smoothed samples used only while warming up
    this.swings = []; // sizes of recent accepted swings
    this.direction = 0; // 1 rising, -1 falling, 0 not known yet
    this.high = null; // running maximum since the last bottom
    this.low = null; // running minimum since the last top
    this.lastTurnAt = null;
    this.lastBreathAt = -Infinity;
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
    return typical * o.turnShare * this.#relax(t);
  }

  /** 1 normally, shrinking towards 0 when no turn has been seen for a while. */
  #relax(t) {
    const quiet = this.lastTurnAt === null ? 0 : t - this.lastTurnAt - this.options.relaxAfterMs;
    return quiet > 0 ? Math.exp(-quiet / 10000) : 1;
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
      if (t - this.last.t > o.gapMs) this.reset();
    }

    const prev = this.last;
    const value = prev ? prev.v + (v - prev.v) * (1 - Math.exp(-(t - prev.t) / o.smoothingMs)) : v;
    const s = { t, v: value };
    this.last = s;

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
    const { high, low } = this;
    const size = high.v - low.v;
    const relaxed = this.#relax(s.t) < 1;
    this.direction = -1;
    this.lastTurnAt = s.t;
    this.low = s;
    const tooSoon = high.t - this.lastBreathAt < o.minBreathMs;
    const tooSharp = high.t - low.t < o.minRiseMs;
    if (tooSoon || tooSharp) return [];
    this.#remember(size, relaxed);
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
    this.direction = 1;
    this.lastTurnAt = s.t;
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
