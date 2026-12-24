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
  [SmartSpectraErrorCode.kMetricNotAuthorized]: 'This API key is not allowed to read breathing. Check your plan at physiology.presagetech.com.',
  [SmartSpectraErrorCode.kProcessingFailed]: 'The breathing reader could not start, or stopped working. Check that the internet connection is up and does not block Presage, then try again.',
  [SmartSpectraErrorCode.kSustainedLowFrameRate]: 'The camera is too slow right now. More light, or fewer open apps, usually helps.',
};

const CAMERA = {
  NotFoundError: 'No camera was found. Plug one in, or switch it on, and try again.',
  NotReadableError: 'The camera is there but could not be opened. Another app is probably using it. Close that app and try again.',
  NotAllowedError: 'This computer does not let Nine use the camera. Allow it in the system privacy settings and try again.',
};

const explain = (code, message, name) => MESSAGES[code] ?? CAMERA[name] ?? (/camera/i.test(message)
  ? 'The camera could not be opened. Close other apps that use it, check it is plugged in, and try again.'
  : `The breathing reader stopped: ${message}`);

const FULL = { width: { ideal: 1280 }, height: { ideal: 720 }, frameRate: { ideal: 30 } };
// About half the data. For computers that cannot keep up with the full picture.
const LIGHT = { width: { ideal: 960 }, height: { ideal: 540 }, frameRate: { ideal: 30 } };

/** Opens the camera whose name contains `wanted`, for example a phone. Empty means the usual one. */
async function openCamera(wanted, size) {
  const media = navigator.mediaDevices;
  if (!wanted) return media.getUserMedia({ video: { ...size, facingMode: 'user' } });
  const cameras = async () => (await media.enumerateDevices()).filter((d) => d.kind === 'videoinput');
  let found = await cameras();
  if (!found.some((d) => d.label)) {
    // Names stay hidden until a camera has been allowed once.
    const any = await media.getUserMedia({ video: true });
    found = await cameras();
    for (const track of any.getTracks()) track.stop();
  }
  const match = found.find((d) => d.label.toLowerCase().includes(wanted.toLowerCase()));
  if (!match) {
    const names = found.map((d) => d.label).join(', ') || 'none';
    throw Object.assign(new Error('no such camera'), { shown: `No camera is called "${wanted}". Found: ${names}.` });
  }
  return media.getUserMedia({ video: { ...size, deviceId: { exact: match.deviceId } } });
}

/** The webcam, read by the SmartSpectra SDK. */
export class LiveSource {
  live = true;

  constructor(handlers, { camera = '', light = false } = {}) {
    this.handlers = handlers;
    this.camera = camera; // part of a camera's name, or empty for the usual one
    this.light = light; // ask for a smaller picture
    this.failed = false;
  }

  now() { return wallClock(); }

  async start() {
    const h = this.handlers;
    const apiKey = await window.nine.key();
    if (this.stopped) return; // stopped before the camera was even asked for
    const sdk = this.sdk = new SmartSpectraSDK({
      apiKey,
      // Only what the exercise needs: the chest trace and the rate that
      // carries its confidence. No pulse, no face metrics.
      requestedMetrics: [MetricType.CHEST_BREATHING, MetricType.BREATHING_RATE],
      enableTelemetry: false,
    });
    const opened = (stream) => {
      // Stopped while the camera was still opening: switch it straight off.
      if (this.stopped) { for (const track of stream.getTracks()) track.stop(); return; }
      stream.getVideoTracks()[0]?.addEventListener('ended', () => {
        this.#fail(SmartSpectraErrorCode.kInputUnavailable, 'the camera went away');
      });
      this.stream = stream;
      h.stream(stream);
    };
    this.sdk.on('streamAvailable', opened);
    this.sdk.on('validationStatus', (code, _us, hint) => {
      if (!this.stopped) h.validation({ t: this.now(), code, hint });
    });
    this.sdk.on('metrics', (buffer) => {
      // The reader keeps talking while it winds down. By then a new sitting may
      // have begun, and these samples do not belong to it.
      if (this.stopped) return;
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
      if (this.camera || this.light) {
        const stream = await openCamera(this.camera, this.light ? LIGHT : FULL);
        opened(stream);
        if (this.stopped) return;
        sdk.useMediaStream(stream);
      }
      await sdk.start();
    } catch (e) {
      if (e.shown) this.reason = e.shown;
      else if ((this.camera || this.light) && !e.code) e.cause ??= e; // our own getUserMedia: its name says what went wrong
      this.#fail(e.code, e.message, e.cause?.name);
    }
  }

  #fail(code, message, name) {
    // The SDK reports kError and then the reason; wait a moment for the reason.
    if (code === SmartSpectraErrorCode.kSustainedLowFrameRate) this.slow = true;
    if (code || name) this.reason ??= explain(code, message, name);
    if (this.failed || this.stopped) return;
    this.failed = true;
    setTimeout(() => {
      if (!this.stopped) this.handlers.error(this.reason ?? explain(code, message), { slow: this.slow });
    }, 250);
  }

  async stop() {
    this.stopped = true;
    // The SDK lets go of this stream only after it has wound down, which can
    // take seconds. Its own copy it stops first thing, in stop() below.
    for (const track of this.stream?.getTracks() ?? []) track.stop();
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
