import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, readFileSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createRequire } from 'node:module';
import { reportOn, totalChecks } from '../src/core/report.js';
import { scoreTaps } from '../src/core/scoring.js';
import { detailText, verdictText } from '../src/core/words.js';

const { createStore } = createRequire(import.meta.url)('../src/main/store.cjs');
const fixture = (name) => JSON.parse(readFileSync(new URL(`../fixtures/${name}.json`, import.meta.url), 'utf8'));

test('saves, lists, reads and deletes, and writes nothing before Save', async (t) => {
  const base = mkdtempSync(join(tmpdir(), 'nine-'));
  t.after(() => rmSync(base, { recursive: true }));
  const folder = join(base, 'sessions');
  const store = createStore(folder);
  assert.deepEqual(await store.list(), []);
  assert.equal(existsSync(folder), false);

  const when = new Date(2026, 11, 24, 9, 5, 7);
  const a = await store.save(fixture('synthetic-check'), when);
  const b = await store.save(fixture('synthetic-check'), when);
  assert.deepEqual([a, b], ['20261224-090507', '20261224-090507-2']);
  assert.equal((await store.list()).length, 2);
  assert.equal((await store.read(a)).mode, 'check');
  await store.remove(a);
  assert.deepEqual((await store.list()).map((x) => x.id), [b]);
  await store.removeAll();
  assert.deepEqual(readdirSync(folder), []);
});

test('refuses names that point outside the folder', async () => {
  const store = createStore('/nowhere');
  for (const id of ['../../etc/passwd', '', null, '20261224-090507/../x']) {
    await assert.rejects(store.read(id), /does not exist/);
    await assert.rejects(store.remove(id), /does not exist/);
  }
});

test('the invented fixtures say they are invented', () => {
  for (const name of ['synthetic-count', 'synthetic-check']) assert.equal(fixture(name).source, 'synthetic');
});

test('report adds up checks', () => {
  const r = reportOn(fixture('synthetic-check'));
  assert.equal(r.check.matched + r.check.missed, r.check.taps);
  const total = totalChecks([r, r, reportOn(fixture('synthetic-count'))]);
  assert.equal(total.sessions, 2);
  assert.equal(total.taps, 2 * r.check.taps);
});

test('a check says when each miss and extra happened', () => {
  const taps = [0, 4000, 8000, 12000, 16000].map((t) => ({ t: t + 200, key: 'count' }));
  const breaths = [0, 4000, 10200, 12000, 16000].map((t) => ({ t }));
  const c = scoreTaps({ breaths, taps });
  assert.deepEqual([c.matched, c.missed, c.extra], [4, 1, 1]);
  assert.ok(Math.abs(c.missedAt[0] - 8000) < 300);
  assert.deepEqual(c.extraAt, [10200]);
});

test('sentences match the numbers', () => {
  const set = { verdict: 'late', elapsed: 10, keyCount: 10, missed: [], extra: 0, firstSlip: null };
  assert.equal(verdictText(set), 'Nine came on breath ten');
  assert.match(detailText(set), /ran past nine/);
  const slip = { ...set, firstSlip: { kind: 'missed', breath: 6, t: 81000 } };
  assert.equal(detailText(slip, 1000), 'Breath six went by without a key, 1:20 in.');
  assert.equal(verdictText({ verdict: 'unscored' }), 'Not scored');
});
