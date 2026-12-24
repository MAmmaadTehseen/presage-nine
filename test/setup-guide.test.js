import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { setupGuide, SETUP_STEPS } from '../src/core/setup-guide.js';
import { SignalQuality } from '../src/core/signal-quality.js';

const { ValidationCode } = createRequire(import.meta.url)('../node_modules/@smartspectra/node-sdk/js/constants.js');
const states = (g) => Object.fromEntries(g.steps.map((s) => [s.id, s.state]));

test('every problem the SDK can report gets something to do', () => {
  for (const [name, code] of Object.entries(ValidationCode)) {
    if (name === 'kOk' || name === 'kCameraTuning') continue;
    const g = setupGuide({ code });
    assert.ok(g.fix, `${name} has no advice`);
    assert.equal(g.steps.filter((s) => s.state === 'fix').length, 1, name);
    assert.equal(g.steps.filter((s) => s.state === 'ok').length, 0, `${name} claims a step passed`);
  }
});

test('a code from a newer SDK falls back to its own words', () => {
  const g = setupGuide({ code: 99, hint: 'Take off your hat' });
  assert.equal(g.title, 'Take off your hat.');
  assert.ok(g.steps.every((s) => s.state === 'unknown'));
});

test('a good picture passes everything but the breathing', () => {
  const g = setupGuide({ code: 0, reason: 'confidence', waitedMs: 12000 });
  assert.match(g.fix, /20 more seconds/);
  assert.equal(states(g).chest, 'ok');
  assert.equal(states(g).breath, 'wait');
  assert.equal(states(setupGuide({ code: 0, reason: 'confidence', waitedMs: 40000 })).breath, 'fix');
});

test('all steps pass only when the signal is trusted', () => {
  assert.ok(setupGuide({ code: 0, trusted: true, reason: 'ok' }).steps.every((s) => s.state === 'ok'));
  assert.equal(setupGuide({ code: null }).steps.length, SETUP_STEPS.length);
});

test('a problem is known before the first breathing sample arrives', () => {
  const q = new SignalQuality();
  assert.equal(q.code, null);
  q.validation({ t: 0, code: ValidationCode.kTooDark, hint: 'dark' });
  assert.equal(q.now(5000).reason, 'waiting');
  assert.equal(setupGuide({ code: q.code, ...q.now(5000) }).title, 'It is too dark.');
  q.validation({ t: 6000, code: 0 });
  assert.equal(q.code, 0);
});

test('after a slow camera the advice stays up while it starts again', () => {
  const g = setupGuide({ code: null, restarted: true });
  assert.equal(states(g).camera, 'fix');
  assert.match(g.fix, /Close other apps/);
  assert.equal(states(setupGuide({ code: 1, restarted: true })).camera, 'fix');
  assert.equal(states(setupGuide({ code: 0, restarted: true, trusted: true })).camera, 'ok');
});
