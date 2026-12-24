// The numbers worth quoting about a real session, and nothing estimated.

import { sessionFromRecording } from './session.js';
import { median } from './alignment.js';

export function reportOn(recording) {
  const r = sessionFromRecording(recording).result();
  const { samples, rates } = recording;
  const gaps = samples.slice(1).map((s, i) => s[0] - samples[i][0]);
  const firstStable = samples.find((s) => s[2]);
  return {
    mode: recording.mode,
    source: recording.source,
    createdAt: recording.createdAt,
    seconds: (recording.to - recording.from) / 1000,
    samplesPerSecond: gaps.length ? 1000 / median(gaps) : null,
    firstStableSeconds: firstStable ? firstStable[0] / 1000 : null,
    sampleDelayMs: recording.sampleDelayMs,
    confirmMs: r.lag.confirmMs,
    medianConfidence: rates.length ? median(rates.map((x) => x[2])) : null,
    check: r.check ?? null,
    summary: r.summary ?? null,
  };
}

/** Adds up several camera checks. */
export function totalChecks(reports) {
  const checks = reports.map((r) => r.check).filter(Boolean);
  const sum = (k) => checks.reduce((n, c) => n + c[k], 0);
  return {
    sessions: checks.length, taps: sum('taps'), matched: sum('matched'),
    missed: sum('missed'), extra: sum('extra'), leftOut: sum('leftOut'),
  };
}
