// Where the signal comes from. Both sources call the same handlers, so the
// rest of the app does not care, except that a replay is always labelled.

import {
  MetricType, ProcessingStatus, SmartSpectraErrorCode, SmartSpectraSDK,
} from '@smartspectra/node-sdk/renderer';
import { decodeMetrics } from '@smartspectra/node-sdk/messages';
import { recordingEvents } from '../core/session.js';

export const wallClock = () => performance.timeOrigin + performance.now();

const toMs = (us) => (typeof us === 'number' ? us : Number(us.toString())) / 1000;

const MESSAGES = {
  [SmartSpectraErrorCode.kAuthenticationFailed]: 'Presage did not accept the API key. Check SMARTSPECTRA_API_KEY in the .env file, then start Nine again.',
  [SmartSpectraErrorCode.kCreditExhausted]: 'Your Presage account has no scanning credits left. Check your plan at physiology.presagetech.com.',
  [SmartSpectraErrorCode.kNetworkError]: 'Could not reach Presage to check the key. Check your internet connection and try again.',
  [SmartSpectraErrorCode.kServerError]: 'The Presage service had a problem. Wait a minute and try again.',
  [SmartSpectraErrorCode.kInputUnavailable]: 'The camera is not available. Close other apps that use it and try again.',
  [SmartSpectraErrorCode.kSustainedLowFrameRate]: 'The camera is too slow right now. More light, or fewer open apps, usually helps.',
};

const explain = (code, message) => MESSAGES[code] ?? (/camera/i.test(message)
  ? 'The camera could not be opened. Close other apps that use it, check it is plugged in, and try again.'
  : `The breathing reader stopped: ${message}`);

/** The webcam, read by the SmartSpectra SDK. */
export class LiveSource {
  live = true;

  constructor(handlers) {
    this.handlers = handlers;
    this.failed = false;
  }

  now() { return wallClock(); }

  async start() {
    const h = this.handlers;
    this.sdk = new SmartSpectraSDK({
      apiKey: await window.nine.key(),
      // Only what the exercise needs: the chest trace and the rate that
      // carries its confidence. No pulse, no face metrics.
      requestedMetrics: [MetricType.CHEST_BREATHING, MetricType.BREATHING_RATE],
      enableTelemetry: false,
    });
    this.sdk.on('streamAvailable', (stream) => h.stream(stream));
    this.sdk.on('validationStatus', (code, _us, hint) => h.validation({ t: this.now(), code, hint }));
    this.sdk.on('metrics', (buffer) => {
      const breathing = decodeMetrics(buffer).breathing;
      if (!breathing) return;
      const arrivedAt = this.now();
      const first = breathing.upperTrace?.[0] ?? breathing.rate?.[0];
      if (this.shift === undefined && first) {
        // Timestamps should be wall-clock time, like our key times. If a build
        // of the SDK uses another clock, line it up on the first sample.
        const apart = arrivedAt - toMs(first.timestamp);
        this.shift = Math.abs(apart) > 60000 ? apart : 0;
      }
      const at = (m) => toMs(m.timestamp) + this.shift;
      for (const m of breathing.upperTrace ?? []) {
        h.sample({ t: at(m), v: m.value, stable: m.stable, arrivedAt });
      }
      for (const m of breathing.rate ?? []) {
        h.rate({ t: at(m), value: m.value, confidence: m.confidence, stable: m.stable });
      }
    });
    this.sdk.on('error', (code, message) => this.#fail(code, message));
    this.sdk.on('processingStatus', (status) => {
      if (status === ProcessingStatus.kError) this.#fail(0, 'an unknown error');
    });
    try {
      await this.sdk.start();
    } catch (e) {
      this.#fail(e.code, e.message);
    }
  }

  #fail(code, message) {
    // The SDK reports kError and then the reason; wait a moment for the reason.
    if (code) this.reason = explain(code, message);
    if (this.failed || this.stopped) return;
    this.failed = true;
    setTimeout(() => {
      if (!this.stopped) this.handlers.error(this.reason ?? explain(code, message));
    }, 250);
  }

  async stop() {
    this.stopped = true;
    const { sdk } = this;
    this.sdk = null;
    if (!sdk) return;
    try { await sdk.stop(); } catch { /* it may already be down */ }
    sdk.destroy(); // releases the camera even when stop() failed
  }
}

export const sdkVersion = SmartSpectraSDK.version;

/** A saved signal file, played back at its own pace. The camera stays off. */
export class ReplaySource {
  live = false;

  constructor(handlers, { recording, speed = 1 }) {
    this.handlers = handlers;
    this.events = recordingEvents(recording);
    this.speed = speed;
    this.next = 0;
  }

  now() { return this.startedAt === undefined ? 0 : (performance.now() - this.startedAt) * this.speed; }

  async start() {
    this.startedAt = performance.now();
    this.timer = setInterval(() => this.#tick(), 30);
  }

  #tick() {
    const h = this.handlers;
    const t = this.now();
    while (this.next < this.events.length && this.events[this.next].t <= t) {
      const e = this.events[this.next];
      this.next += 1;
      if (this.stopped) return;
      h[e.type]?.(e);
    }
    if (this.next >= this.events.length) clearInterval(this.timer);
  }

  async stop() {
    this.stopped = true;
    clearInterval(this.timer);
  }
}
