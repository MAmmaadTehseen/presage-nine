import test from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import shutdown from '../src/main/reader-shutdown.cjs';

const { trackReaders, waitForReaders } = shutdown;

// Stands in for SmartSpectraSDK: destroy() is done only when `finish` is called.
function fakeReader() {
  return class {
    start() { this.started = true; }

    destroy() {
      this.done ??= new Promise((resolve) => { this.finish = resolve; });
      return this.done;
    }
  };
}

function fakeApp() {
  const app = new EventEmitter();
  app.exits = 0;
  app.quit = () => {
    let held = false;
    app.emit('will-quit', { preventDefault: () => { held = true; } });
    if (!held) app.exits += 1;
  };
  return app;
}

const turn = () => new Promise((resolve) => { setImmediate(resolve); });

test('quitting waits until every reader has wound down', async () => {
  const Reader = fakeReader();
  const app = fakeApp();
  waitForReaders(app, trackReaders(Reader));
  const stopping = new Reader();
  const running = new Reader();
  stopping.start();
  running.start();
  stopping.destroy(); // the page already asked for this one
  app.quit();
  app.quit(); // a second try must not get past the first
  stopping.finish();
  await turn();
  assert.equal(app.exits, 0);
  running.finish(); // quitting asked for this one itself
  await turn();
  assert.equal(app.exits, 1);
});

test('quitting is immediate when no reader is left, and none can start while closing', async () => {
  const Reader = fakeReader();
  const app = fakeApp();
  waitForReaders(app, trackReaders(Reader));
  app.quit();
  assert.equal(app.exits, 1);
  const reader = new Reader();
  reader.start();
  app.quit();
  assert.throws(() => new Reader().start(), /closing/);
  reader.finish();
  await turn();
  assert.equal(app.exits, 2);
});

test('a stuck reader cannot keep the app open for ever', async () => {
  const Reader = fakeReader();
  const app = fakeApp();
  let killed = 0;
  waitForReaders(app, trackReaders(Reader), { limitMs: 10, kill: () => { killed += 1; } });
  new Reader().start();
  app.quit();
  await new Promise((resolve) => { setTimeout(resolve, 40); });
  assert.equal(killed, 1);
  assert.equal(app.exits, 0);
});

test('quitting waits for a result that is still being written', async () => {
  const app = fakeApp();
  const readers = trackReaders(fakeReader());
  waitForReaders(app, readers);
  let written;
  readers.hold(new Promise((resolve) => { written = resolve; }));
  app.quit();
  await turn();
  assert.equal(app.exits, 0);
  written();
  await turn();
  assert.equal(app.exits, 1);
});
