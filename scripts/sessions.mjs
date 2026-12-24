// Finds and reads the sessions saved by the app.
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { homedir } from 'node:os';
import { basename, join } from 'node:path';
import { validateRecording } from '../src/core/session.js';

const config = process.platform === 'darwin' ? join(homedir(), 'Library', 'Application Support')
  : process.platform === 'win32' ? process.env.APPDATA
    : process.env.XDG_CONFIG_HOME || join(homedir(), '.config');

export const sessionsFolder = join(config, 'presage-nine', 'sessions');

/** Every recording at a path, a folder or a single file: [{file, recording}] or [{file, error}]. */
export function readSessions(path = sessionsFolder) {
  if (!existsSync(path)) return [];
  const files = statSync(path).isDirectory()
    ? readdirSync(path).filter((f) => f.endsWith('.json')).sort().map((f) => join(path, f))
    : [path];
  return files.map((f) => {
    const file = basename(f);
    try { return { file, recording: validateRecording(JSON.parse(readFileSync(f, 'utf8'))) }; } catch (e) { return { file, error: e.message }; }
  });
}
