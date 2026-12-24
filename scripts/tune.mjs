// Runs saved sessions through the breath detector again and shows, against
// your own taps, which breaths it missed and which it made up.
//   npm run tune                             every camera check you saved
//   npm run tune -- FILE_OR_FOLDER ...       these instead
//   npm run tune -- --set turnShare=0.2 --set roughTurns=4
//                                            try other settings, change nothing
//   npm run tune -- --compare                try many settings and rank them
// Nothing is written. To keep a setting, edit DETECTOR_DEFAULTS in
// src/core/breath-detector.js.
import { DETECTOR_DEFAULTS } from '../src/core/breath-detector.js';
import { totalChecks } from '../src/core/report.js';
import { sessionFromRecording } from '../src/core/session.js';
import { clock } from '../src/core/words.js';
import { readSessions, sessionsFolder } from './sessions.mjs';

const args = process.argv.slice(2);
const paths = [];
const changed = {};
let compare = false;
for (let i = 0; i < args.length; i += 1) {
  if (args[i] === '--compare') compare = true;
  else if (args[i] === '--set' || args[i].startsWith('--set=')) {
    const [key, value] = (args[i] === '--set' ? args[i += 1] ?? '' : args[i].slice(6)).split('=');
    if (!(key in DETECTOR_DEFAULTS) || value === undefined || value === '' || !Number.isFinite(Number(value))) {
      console.error(`Use --set NAME=NUMBER. Names: ${Object.keys(DETECTOR_DEFAULTS).join(', ')}`);
      process.exit(1);
    }
    changed[key] = Number(value);
  } else if (args[i].startsWith('--')) {
    console.error(`Unknown option ${args[i]}. Use --set NAME=NUMBER or --compare.`);
    process.exit(1);
  } else paths.push(args[i]);
}

const sessions = [];
for (const path of paths.length ? paths : [sessionsFolder]) {
  const found = readSessions(path);
  if (!found.length) console.log(`Nothing to read in ${path}.`);
  for (const s of found) {
    if (s.error) console.log(`${s.file}: skipped, ${s.error}`);
    // Without a named file only real sessions count, as in the report.
    else if (!paths.length && s.recording.source !== 'live') console.log(`${s.file}: skipped, not a live session`);
    else if (s.recording.mode !== 'check') console.log(`${s.file}: skipped, a counting session. Its keys are a count that may slip, so they cannot test the camera.`);
    else sessions.push(s);
  }
}
if (!sessions.length) {
  console.log('No camera checks to work with. In the app, use "Check the camera first" and press Save.');
  process.exit(paths.length ? 1 : 0);
}
const invented = sessions.filter((s) => s.recording.source !== 'live').length;
if (invented) console.log(`${invented} of these ${invented === 1 ? 'is' : 'are'} INVENTED, not from a person. Do not quote the numbers.`);

const run = (recording, options) => {
  const session = sessionFromRecording(recording, { detector: options });
  return { session, check: session.result().check };
};

const BARS = '▁▂▃▄▅▆▇█';
const WIDTH = 72;
/** Seven seconds either side of a moment: the trace, breaths found, your taps. */
function drawing(session, offsetMs, at) {
  const from = at - 7000;
  const step = 14000 / WIDTH;
  const cell = (t) => Math.floor((t - from) / step);
  const part = session.samples.filter((s) => s.t >= from && s.t < from + 14000);
  const lo = Math.min(...part.map((s) => s.v));
  const hi = Math.max(...part.map((s) => s.v));
  const sums = Array.from({ length: WIDTH }, () => [0, 0]);
  for (const s of part) { const c = sums[cell(s.t)]; c[0] += s.v; c[1] += 1; }
  const wave = sums.map(([sum, n]) => (n ? BARS[Math.min(7, Math.floor(((sum / n - lo) / (hi - lo || 1)) * 8))] : ' ')).join('');
  const marks = (times, mark) => {
    const row = Array(WIDTH).fill(' ');
    for (const t of times) if (cell(t) >= 0 && cell(t) < WIDTH) row[cell(t)] = mark;
    return row.join('');
  };
  return [
    `      trace  ${wave}`,
    `      found  ${marks(session.breaths.map((b) => b.t), '^')}`,
    `      taps   ${marks(session.presses.map((p) => p.t - offsetMs), '|')}`,
  ].join('\n');
}

const summary = (c) => `${c.matched} of ${c.taps} tapped breaths matched, ${c.missed} missed, ${c.extra} extra, ${c.leftOut} taps left out`;

if (!compare) {
  const names = Object.entries(changed).map(([k, v]) => `${k}=${v}`).join(' ');
  console.log(names ? `Trying ${names} (normally ${Object.keys(changed).map((k) => `${k}=${DETECTOR_DEFAULTS[k]}`).join(' ')})` : 'With the settings the app uses now');
  const checks = [];
  for (const { file, recording } of sessions) {
    const { session, check } = run(recording, changed);
    checks.push({ check });
    console.log(`\n${file}: ${summary(check)}`);
    const slips = [...check.missedAt.map((t) => ({ t, what: 'missed' })), ...check.extraAt.map((t) => ({ t, what: 'extra' }))];
    for (const { t, what } of slips.sort((a, b) => a.t - b.t)) {
      console.log(`\n   ${what} at ${clock(t - session.from)} into the check`);
      console.log(drawing(session, check.offsetMs, t));
    }
  }
  const t = totalChecks(checks);
  console.log(`\nAll ${t.sessions}: ${summary(t)}`);
  if (t.missed || t.extra) console.log('A slip can be yours: a forgotten tap looks like an extra, a double tap like a miss. Look at the trace before changing anything.');
} else {
  const rows = [];
  const add = (options) => {
    const each = sessions.map(({ recording }) => run(recording, options).check);
    const missed = each.reduce((n, c) => n + c.missed, 0);
    const extra = each.reduce((n, c) => n + c.extra, 0);
    rows.push({ options, missed, extra, each: each.map((c) => `${c.missed}/${c.extra}`).join('  ') });
  };
  add(changed);
  for (const turnShare of [0.08, 0.12, 0.16, 0.2, 0.25, 0.3]) {
    for (const roughTurns of [2, 3, 4.5]) {
      for (const smoothingMs of [150, 250, 400]) add({ ...changed, turnShare, roughTurns, smoothingMs });
    }
  }
  const [now, ...others] = rows;
  const line = (r, name) => `${name.padEnd(52)}${String(r.missed).padStart(7)}${String(r.extra).padStart(7)}    ${r.each}`;
  console.log(`\n${'settings'.padEnd(52)}${'missed'.padStart(7)}${'extra'.padStart(7)}    missed/extra in each session`);
  console.log(line(now, 'now'));
  others.sort((a, b) => a.missed + a.extra - (b.missed + b.extra));
  for (const r of others.slice(0, 8)) console.log(line(r, ['turnShare', 'roughTurns', 'smoothingMs'].map((k) => `${k}=${r.options[k]}`).join(' ')));
  console.log(`\nworst: ${others.at(-1).missed} missed, ${others.at(-1).extra} extra`);
  console.log('Change a setting only if it helps in every session, by more than a breath or two. Then run npm run bench and npm test.');
  console.log('After a change, record new checks for the numbers you publish: these sessions were used to choose the setting.');
}
