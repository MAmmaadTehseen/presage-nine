// Prints the measured numbers from the sessions you saved in the app.
// Only real camera sessions are counted; invented signals are skipped.
//   npm run report            reads the app's own folder
//   npm run report -- FOLDER  reads another folder
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { reportOn, totalChecks } from '../src/core/report.js';
import { validateRecording } from '../src/core/session.js';

const config = process.platform === 'darwin' ? join(homedir(), 'Library', 'Application Support')
  : process.platform === 'win32' ? process.env.APPDATA
    : process.env.XDG_CONFIG_HOME || join(homedir(), '.config');
const folder = process.argv[2] ?? join(config, 'presage-nine', 'sessions');
const files = existsSync(folder) ? readdirSync(folder).filter((f) => f.endsWith('.json')).sort() : [];

const n = (x, digits = 1) => (Number.isFinite(x) ? x.toFixed(digits) : 'not measured');
const reports = [];
for (const file of files) {
  let recording;
  try { recording = validateRecording(JSON.parse(readFileSync(join(folder, file), 'utf8'))); } catch (e) {
    console.log(`${file}: skipped, ${e.message}`);
    continue;
  }
  if (recording.source !== 'live') { console.log(`${file}: skipped, not a live session`); continue; }
  const r = reportOn(recording);
  reports.push(r);
  console.log(`\n${file}  ${r.mode === 'check' ? 'camera check' : 'counting'}, ${n(r.seconds, 0)} s`);
  console.log(`  signal: ${n(r.samplesPerSecond)} samples a second, first reliable after ${n(r.firstStableSeconds)} s, median rate confidence ${n(r.medianConfidence, 0)}`);
  console.log(`  delay: ${n(r.sampleDelayMs, 0)} ms for a sample to arrive, then ${n(r.confirmMs, 0)} ms to be sure of a breath`);
  if (r.check) {
    const c = r.check;
    console.log(`  check: ${c.matched} of ${c.taps} tapped breaths matched, ${c.missed} missed, ${c.extra} extra, ${c.leftOut} taps left out as unreadable, typical timing difference ${n(c.spreadMs, 0)} ms`);
  }
  if (r.summary) {
    const s = r.summary;
    console.log(`  sets: ${s.on} of ${s.scored} on nine, ${s.early} early, ${s.late} late, ${s.lost} self-caught, ${s.unscored} not scored, longest streak ${s.longestStreak}`);
    console.log(`  keys alone: ${s.keysOnly.right} of ${s.keysOnly.right + s.keysOnly.wrong + s.keysOnly.lost} sets had nine presses`);
  }
}
if (!reports.length) console.log(`No live sessions in ${folder}. Press Save after a session in the app first.`);
const t = totalChecks(reports);
if (t.sessions) console.log(`\nAll ${t.sessions} camera checks: ${t.matched} of ${t.taps} tapped breaths matched, ${t.missed} missed, ${t.extra} extra, ${t.leftOut} taps left out.`);
