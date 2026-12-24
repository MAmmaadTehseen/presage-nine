// Decides which stretches of the signal can be trusted.
//
// Three things make a stretch untrusted:
//   1. the SDK's own `stable` flag on the trace is off. The SDK sets it when
//      its breathing-rate confidence is 45 or more, and it stays off for about
//      the first 30 seconds;
//   2. the SDK's validation check complains (no face, too dark, moving...) for
//      longer than a blink of a warning;
//   3. samples stop arriving.
//
// Untrusted stretches are kept as spans so that scoring can leave them out.

export const QUALITY_DEFAULTS = Object.freeze({
  graceMs: 1500, // a validation warning shorter than this is ignored
  gapMs: 1000, // a hole in the samples longer than this is a break
});

export const VALIDATION_OK = 0;

export class SignalQuality {
  constructor(options = {}) {
    this.options = { ...QUALITY_DEFAULTS, ...options };
    this.closed = []; // finished untrusted spans {from, to, reason}
    this.unstableFrom = null;
    this.warning = null; // {from, code, hint}
    this.code = null; // the last validation code, null until there is one
    this.lastSampleAt = null;
    this.lastArrivalAt = null; // samples can reach us well after they were taken
    this.startedAt = null;
  }

  sample({ t, stable, arrivedAt = t }) {
    this.lastArrivalAt = arrivedAt;
    if (this.startedAt === null) this.startedAt = t;
    if (this.lastSampleAt !== null && t - this.lastSampleAt > this.options.gapMs) {
      this.closed.push({ from: this.lastSampleAt, to: t, reason: 'gap' });
    }
    this.lastSampleAt = t;
    if (!stable && this.unstableFrom === null) this.unstableFrom = t;
    if (stable && this.unstableFrom !== null) {
      this.closed.push({ from: this.unstableFrom, to: t, reason: 'confidence' });
      this.unstableFrom = null;
    }
  }

  validation({ t, code, hint = '' }) {
    this.code = code;
    if (code === VALIDATION_OK) {
      if (this.warning) this.#closeWarning(t);
      this.warning = null;
    } else if (this.warning) {
      this.warning = { ...this.warning, code, hint };
    } else {
      this.warning = { from: t, code, hint };
    }
  }

  #closeWarning(t) {
    if (t - this.warning.from > this.options.graceMs) {
      this.closed.push({ from: this.warning.from, to: t, reason: 'validation' });
    }
  }

  /** Current state, for the screen. */
  now(t) {
    if (this.lastSampleAt === null) return { trusted: false, reason: 'waiting', hint: this.warning?.hint ?? '' };
    if (this.warning && t - this.warning.from > this.options.graceMs) {
      return { trusted: false, reason: 'validation', hint: this.warning.hint };
    }
    if (t - this.lastArrivalAt > this.options.gapMs) return { trusted: false, reason: 'gap', hint: '' };
    if (this.unstableFrom !== null) return { trusted: false, reason: 'confidence', hint: '' };
    return { trusted: true, reason: 'ok', hint: '' };
  }

  /** Every untrusted span up to time t, including the ones still open. */
  spans(t) {
    const all = [...this.closed];
    if (this.unstableFrom !== null) all.push({ from: this.unstableFrom, to: Math.max(t, this.unstableFrom), reason: 'confidence' });
    if (this.warning && t - this.warning.from > this.options.graceMs) {
      all.push({ from: this.warning.from, to: t, reason: 'validation' });
    }
    if (this.lastArrivalAt !== null && t - this.lastArrivalAt > this.options.gapMs) {
      all.push({ from: this.lastSampleAt, to: t, reason: 'gap' });
    }
    return all.sort((a, b) => a.from - b.from);
  }
}

export const overlaps = (spans, from, to) => spans.some((s) => s.from < to && s.to > from);

/** Milliseconds of [from, to] covered by the spans, counting overlaps once. */
export function coveredMs(spans, from, to) {
  let total = 0;
  let edge = from;
  for (const s of [...spans].sort((a, b) => a.from - b.from)) {
    const a = Math.max(s.from, edge);
    const b = Math.min(s.to, to);
    if (b > a) {
      total += b - a;
      edge = b;
    }
  }
  return total;
}
