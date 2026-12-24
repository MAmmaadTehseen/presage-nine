// One sitting: takes the live signal and the keys, keeps the record, and says
// when a set can be judged. Used the same way for live, replay and tests.

import { BreathDetector } from './breath-detector.js';
import { SignalQuality } from './signal-quality.js';
import { align, breathPeriod, median } from './alignment.js';
import { scoreSets, scoreTaps, summarise } from './scoring.js';

export const RECORDING_FORMAT = 'nine-recording';

export class Session {
  /** @param mode 'count' for the exercise, 'check' for the camera check */
  constructor({ mode = 'count', detector } = {}) {
    this.mode = mode;
    this.detector = new BreathDetector(detector);
    this.quality = new SignalQuality();
    this.samples = [];
    this.validations = [];
    this.rates = [];
    this.breaths = [];
    this.presses = [];
    this.arrivals = []; // how late each sample reached us, ms
    this.from = null;
    this.to = null;
    this.judged = 0;
  }

  get running() { return this.from !== null && this.to === null; }

  sample({ t, v, stable, arrivedAt }) {
    if (this.samples.length && t <= this.samples.at(-1).t) return [];
    this.samples.push({ t, v, stable: Boolean(stable) });
    if (Number.isFinite(arrivedAt)) this.arrivals.push(arrivedAt - t);
    this.quality.sample({ t, stable: Boolean(stable), arrivedAt });
    const found = this.detector.push({ t, v });
    this.breaths.push(...found);
    return found;
  }

  validation({ t, code, hint }) {
    this.validations.push({ t, code, hint });
    this.quality.validation({ t, code, hint });
  }

  rate({ t, value, confidence, stable }) {
    this.rates.push({ t, value, confidence, stable: Boolean(stable) });
  }

  begin(t) { this.from = t; }

  end(t) { if (this.running) this.to = t; }

  press(key, t) {
    if (!this.running) return false;
    this.presses.push({ key, t });
    return true;
  }

  /** How far behind real time the signal is running, in ms. */
  get delayMs() {
    return this.arrivals.length ? Math.max(0, median(this.arrivals.slice(-90))) : 0;
  }

  /** Breaths that belong to the task, with one breath of margin before it. */
  #taskBreaths() {
    return this.breaths.filter((b) => b.t >= this.from - 6000 && b.t <= (this.to ?? Infinity) + 6000);
  }

  /**
   * Sets that can be judged by time t and have not been returned yet.
   * A nine is judged when its breath has been confirmed, or when enough time
   * has passed that no matching breath is coming. Both allow for a signal that
   * runs behind real time.
   */
  judge(t) {
    const closers = this.presses.filter((p) => p.key !== 'count');
    if (closers.length <= this.judged) return [];
    const breaths = this.#taskBreaths();
    const counted = this.presses.filter((p) => p.key !== 'lost');
    const a = align(breaths.map((b) => b.t), counted.map((p) => p.t));
    const paired = new Set(a.pairs.map(([, p]) => counted[p]));
    let ready = this.judged;
    while (ready < closers.length) {
      const p = closers[ready];
      const settled = p.key === 'lost' || (paired.has(p) && t - p.t > 1200);
      if (!settled && t - p.t < a.period * 0.75 + 1500 + this.delayMs) break;
      ready += 1;
    }
    if (ready === this.judged) return [];
    const { sets } = scoreSets({ breaths, presses: this.presses, spans: this.quality.spans(t) });
    const fresh = sets.slice(this.judged, ready);
    this.judged = ready;
    return fresh;
  }

  /** Final result, worked out again from the whole record. */
  result() {
    const to = this.to ?? this.samples.at(-1)?.t ?? this.from;
    const breaths = this.#taskBreaths();
    const spans = this.quality.spans(to);
    const lag = {
      sampleMs: this.arrivals.length ? median(this.arrivals) : null,
      confirmMs: breaths.length ? median(breaths.map((b) => b.confirmedAt - b.t)) : null,
    };
    if (this.mode === 'check') {
      // A breath is only known once the trace has turned, so the camera has had
      // no chance yet to find the ones at the very end. Leave those taps out.
      const heard = this.samples.at(-1)?.t ?? to;
      const wait = Math.max(1500, (breathPeriod(breaths.map((b) => b.t)) ?? 4000) * 0.5);
      const ending = { from: heard - wait, to: Infinity, reason: 'end' };
      return { mode: 'check', from: this.from, to, spans, lag, check: scoreTaps({ breaths, taps: this.presses, spans: [...spans, ending] }) };
    }
    const { sets, offset, period } = scoreSets({ breaths, presses: this.presses, spans });
    // Stopped so soon after a nine that its breath had not come through yet:
    // calling that "too early" would be blaming the person for our delay.
    const last = sets.at(-1);
    const lastSample = this.samples.at(-1)?.t ?? to;
    if (last && (last.verdict === 'early' || last.verdict === 'late') && lastSample - last.to < period * 0.75) {
      last.verdict = 'unscored';
      last.cut = true;
    }
    return {
      mode: 'count',
      from: this.from,
      to,
      spans,
      lag,
      offset,
      period,
      sets,
      summary: summarise({ sets, presses: this.presses, spans, from: this.from, to }),
    };
  }

  /** Plain data for a file. Numbers only: no picture, no video, no name. */
  toRecording({ source, createdAt, sdkVersion = null }) {
    const t0 = this.samples[0]?.t ?? this.from ?? 0;
    const rel = (t) => (t === null ? null : Math.round((t - t0) * 10) / 10);
    return {
      format: RECORDING_FORMAT,
      version: 1,
      source, // 'live' or 'synthetic'
      createdAt,
      sdkVersion,
      mode: this.mode,
      from: rel(this.from),
      to: rel(this.to),
      sampleDelayMs: this.arrivals.length ? Math.round(median(this.arrivals)) : null,
      samples: this.samples.map((s) => [rel(s.t), Number(s.v.toPrecision(6)), s.stable ? 1 : 0]),
      validations: this.validations.map((x) => [rel(x.t), x.code, x.hint ?? '']),
      rates: this.rates.map((r) => [rel(r.t), Number(r.value.toFixed(2)), Math.round(r.confidence), r.stable ? 1 : 0]),
      presses: this.presses.map((p) => [rel(p.t), p.key]),
    };
  }
}

/** Throws with a plain message when a file is not one of ours. */
export function validateRecording(r) {
  const bad = (why) => { throw new Error(`This is not a Nine recording: ${why}.`); };
  if (!r || typeof r !== 'object' || r.format !== RECORDING_FORMAT) bad('the format field is missing');
  if (r.version !== 1) bad('the version is not supported');
  if (r.source !== 'live' && r.source !== 'synthetic') bad('it does not say where the signal came from');
  if (r.mode !== 'count' && r.mode !== 'check') bad('the mode is not known');
  if (!Array.isArray(r.samples) || !r.samples.length) bad('it has no samples');
  for (const k of ['validations', 'rates', 'presses']) if (!Array.isArray(r[k])) bad(`"${k}" is missing`);
  if (!r.samples.every((s) => Number.isFinite(s[0]) && Number.isFinite(s[1]))) bad('a sample is not a number');
  if (!Number.isFinite(r.from) || !Number.isFinite(r.to)) bad('the start or end is missing');
  return r;
}

/** Everything in a recording as one ordered list of timed events. */
export function recordingEvents(r) {
  const events = [
    ...r.samples.map(([t, v, stable]) => ({ t, type: 'sample', v, stable: Boolean(stable) })),
    ...r.validations.map(([t, code, hint]) => ({ t, type: 'validation', code, hint })),
    ...r.rates.map(([t, value, confidence, stable]) => ({ t, type: 'rate', value, confidence, stable: Boolean(stable) })),
    ...r.presses.map(([t, key]) => ({ t, type: 'press', key })),
    { t: r.from, type: 'begin' },
    { t: r.to, type: 'end' },
  ];
  const order = { validation: 0, sample: 1, rate: 2, begin: 3, press: 4, end: 5 };
  return events.sort((a, b) => a.t - b.t || order[a.type] - order[b.type]);
}

/** Feed one event into a session at an absolute time. */
export function applyEvent(session, event, t = event.t) {
  if (event.type === 'sample') return session.sample({ t, v: event.v, stable: event.stable });
  if (event.type === 'validation') session.validation({ t, code: event.code, hint: event.hint });
  else if (event.type === 'rate') session.rate({ ...event, t });
  else if (event.type === 'begin') session.begin(t);
  else if (event.type === 'press') session.press(event.key, t);
  else if (event.type === 'end') session.end(t);
  return [];
}

/** Rebuild a finished session from a file. `detector` tries other detector settings on it. */
export function sessionFromRecording(r, { detector } = {}) {
  const session = new Session({ mode: r.mode, detector });
  for (const e of recordingEvents(r)) applyEvent(session, e);
  return session;
}
