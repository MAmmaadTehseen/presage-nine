// The SDK's native reader winds down on its own threads and calls back into
// this process when it is done. If the app quits first, that call lands in a
// half-closed process, which aborts with "FATAL ERROR: ... napi_throw". The SDK
// bridge does not say when it is done, so this keeps its own list of readers.
'use strict';

/** Follows every reader made from `Reader` (SmartSpectraSDK). Call before any is started. */
function trackReaders(Reader) {
  const { start, destroy } = Reader.prototype;
  const live = new Set(); // started and not yet fully gone
  const work = new Set(); // other things that must finish, such as writing a file
  let closing = false;

  Reader.prototype.start = function trackedStart(...args) {
    if (closing) throw new Error('Nine is closing.');
    live.add(this); // even a start that fails can leave a native session behind
    return start.apply(this, args);
  };
  Reader.prototype.destroy = function trackedDestroy(...args) {
    const done = destroy.apply(this, args);
    const gone = () => live.delete(this);
    done.then(gone, gone);
    return done;
  };

  return {
    get busy() { return live.size + work.size > 0; },
    /** Quitting also waits for this promise. Returns it. */
    hold(promise) {
      work.add(promise);
      const over = () => work.delete(promise);
      promise.then(over, over);
      return promise;
    },
    /** Ends every reader. True when all is done, false when `limitMs` ran out. */
    async close(limitMs) {
      closing = true;
      let timer;
      const limit = new Promise((resolve) => { timer = setTimeout(resolve, limitMs, false); });
      const ended = Promise.allSettled([...work, ...[...live].map((reader) => reader.destroy())]).then(() => true);
      const result = await Promise.race([ended, limit]);
      clearTimeout(timer);
      return result;
    },
  };
}

/** Holds back quitting until the readers are gone and held work is done. */
function waitForReaders(app, readers, { limitMs = 20000, kill = () => process.kill(process.pid, 'SIGKILL') } = {}) {
  let waiting = false;
  app.on('will-quit', (event) => {
    if (!readers.busy) return;
    event.preventDefault();
    if (waiting) return;
    waiting = true;
    readers.close(limitMs).then((ended) => {
      // By now the window is closed and the camera is off. A reader that is
      // stuck would abort a normal exit, so end the process directly.
      if (ended) app.quit();
      else kill();
    });
  });
}

module.exports = { trackReaders, waitForReaders };
