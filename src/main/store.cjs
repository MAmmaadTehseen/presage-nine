// Saved sessions: one JSON file each, in the app's own folder on this computer.
// Nothing is written unless the person presses Save.
'use strict';

const fs = require('node:fs/promises');
const path = require('node:path');

const ID = /^\d{8}-\d{6}(-\d+)?$/;
const MAX_BYTES = 50 * 1024 * 1024;

function createStore(folder) {
  const fileOf = (id) => {
    if (typeof id !== 'string' || !ID.test(id)) throw new Error('That session does not exist.');
    return path.join(folder, `${id}.json`);
  };

  const ids = async () => {
    let names = [];
    try { names = await fs.readdir(folder); } catch (e) { if (e.code !== 'ENOENT') throw e; }
    return names.filter((n) => n.endsWith('.json')).map((n) => n.slice(0, -5)).filter((id) => ID.test(id)).sort().reverse();
  };

  return {
    async save(recording, now = new Date()) {
      if (!recording || recording.format !== 'nine-recording') throw new Error('Nothing to save.');
      const text = JSON.stringify(recording);
      if (text.length > MAX_BYTES) throw new Error('This session is too long to save.');
      await fs.mkdir(folder, { recursive: true, mode: 0o700 });
      const p = (n) => String(n).padStart(2, '0');
      const base = `${now.getFullYear()}${p(now.getMonth() + 1)}${p(now.getDate())}-${p(now.getHours())}${p(now.getMinutes())}${p(now.getSeconds())}`;
      for (let n = 1; ; n += 1) {
        const id = n === 1 ? base : `${base}-${n}`;
        try {
          await fs.writeFile(fileOf(id), text, { flag: 'wx', mode: 0o600 });
          return id;
        } catch (e) { if (e.code !== 'EEXIST') throw e; }
      }
    },
    async list() {
      const out = [];
      for (const id of await ids()) {
        try {
          const r = JSON.parse(await fs.readFile(fileOf(id), 'utf8'));
          out.push({ id, createdAt: r.createdAt, mode: r.mode, source: r.source, durationMs: r.to - r.from });
        } catch { out.push({ id, unreadable: true }); }
      }
      return out;
    },
    async read(id) { return JSON.parse(await fs.readFile(fileOf(id), 'utf8')); },
    async remove(id) { await fs.rm(fileOf(id), { force: true }); },
    async removeAll() { for (const id of await ids()) await fs.rm(fileOf(id), { force: true }); },
  };
}

module.exports = { createStore };
