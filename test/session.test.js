import test from 'node:test';
import assert from 'node:assert/strict';
import { Session, applyEvent, recordingEvents, sessionFromRecording, validateRecording } from '../src/core/session.js';
import { synthPresses, synthSignal } from '../scripts/synth.mjs';

function build(plan, { seconds = 260, bumps = [], mode = 'count' } = {}) {
  const { samples, tops } = synthSignal({ seconds, seed: 11, bumps });
  const start = 36000;
  const presses = synthPresses(tops.filter((t) => t > start + 500), plan).filter((p) => p.t < seconds * 1000 - 3000);
  return {
    format: 'nine-recording', version: 1, source: 'synthetic', createdAt: '2026-12-24T00:00:00Z', mode,
    from: start, to: seconds * 1000 - 100,
    samples: samples.map((s) => [s.t, s.v, s.stable ? 1 : 0]),
    validations: bumps.flatMap((b) => [[b.from, 12, 'Hold still'], [b.to, 0, '']]),
    rates: [], presses: presses.map((p) => [p.t, p.key]),
  };
}

test('plays a whole recording and scores it', () => {
  const session = sessionFromRecording(build([9, { skip: 4 }, 9, 8]));
  const r = session.result();
  assert.deepEqual(r.sets.map((s) => s.verdict), ['on', 'late', 'on', 'early']);
});

test('live verdicts arrive one by one and agree with the final result', () => {
  const rec = build([9, 8, 9, { lost: 3 }, 9]);
  const session = new Session();
  const live = [];
  for (const e of recordingEvents(rec)) {
    applyEvent(session, e);
    for (const s of session.judge(e.t)) live.push({ at: e.t, set: s });
  }
  assert.deepEqual(live.map((x) => x.set.verdict), session.result().sets.map((s) => s.verdict));
  for (const x of live) assert.ok(x.at - x.set.to < 6000, `took ${x.at - x.set.to}`);
});

test('moving around makes a set unscored, not wrong', () => {
  const r = sessionFromRecording(build([9, 9, 9, 9], { bumps: [{ from: 90000, to: 97000 }] })).result();
  assert.ok(r.sets.some((s) => s.verdict === 'unscored'));
  assert.ok(!r.sets.some((s) => s.verdict === 'early' || s.verdict === 'late'), r.sets.map((s) => s.verdict).join());
  assert.ok(r.summary.unscoredMs >= 7000);
});

test('keys outside the task are ignored', () => {
  const s = new Session();
  assert.equal(s.press('count', 10), false);
  s.begin(20);
  assert.equal(s.press('count', 30), true);
  s.end(40);
  assert.equal(s.press('count', 50), false);
});

test('a saved recording gives the same result when loaded again', () => {
  const session = sessionFromRecording(build([9, 9, 8, 9]));
  const saved = JSON.parse(JSON.stringify(session.toRecording({ source: 'synthetic', createdAt: 'x' })));
  validateRecording(saved);
  const again = sessionFromRecording(saved).result();
  assert.deepEqual(again.sets.map((s) => [s.verdict, s.elapsed]), session.result().sets.map((s) => [s.verdict, s.elapsed]));
});

test('refuses files that are not recordings', () => {
  for (const x of [null, {}, { format: 'nine-recording', version: 1 }, { format: 'nine-recording', version: 1, source: 'x' }]) {
    assert.throws(() => validateRecording(x), /not a Nine recording/);
  }
});
