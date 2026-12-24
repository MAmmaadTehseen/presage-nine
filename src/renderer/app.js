import { Session, sessionFromRecording, validateRecording } from '../core/session.js';
import { setupGuide } from '../core/setup-guide.js';
import { clock, plural, verdictText } from '../core/words.js';
import { LiveSource, ReplaySource, sdkVersion } from './sources.js';
import { Trace } from './trace.js';
import { addHatchPattern, setRow } from './strips.js';
import { play } from './sounds.js';

const $ = (id) => document.getElementById(id);
const SCREENS = ['start', 'settle', 'task', 'result', 'past'];
const CHECK_MS = 120000;
const OVERTIME_MS = 90000; // how long we wait for the last set to finish
const SLOW_TRIES = 6; // how often to start a slow camera again before giving up
const SLOW_NOTE_MS = 20000; // how long the checklist keeps saying so
const SILENCE_MS = 20000; // no samples for this long: they are not coming back

const state = {
  screen: 'start',
  source: null, // LiveSource or ReplaySource
  session: null,
  options: { minutes: 3, feedback: 'each', sounds: false },
  timer: null,
  finished: null, // {result, recording, savedId}
  hasKey: false,
  replay: null,
  wasTrusted: false,
  guide: null, // {key, since} the advice on screen, so that it does not flicker
  slowTries: 0,
  slowAt: -Infinity,
  closing: null, // the last source, still winding down
};

const trace = new Trace($('trace'), () => (state.source ? state.source.now() - (state.session?.delayMs ?? 0) : 0));

// ---------------------------------------------------------------- screens

function show(name) {
  state.screen = name;
  for (const s of SCREENS) $(`screen-${s}`).hidden = s !== name;
  const active = name === 'settle' || name === 'task';
  const quiet = name === 'task' && state.session?.mode === 'count' && state.options.feedback === 'end';
  $('trace-figure').hidden = !active || quiet;
  $('pads').hidden = name !== 'task';
  $('live-sets').hidden = !(name === 'task' && !quiet && state.session?.mode === 'count');
  $('open-past').hidden = active || name === 'past';
  if (active && !quiet) trace.start(); else trace.stop();
  const title = $(`screen-${name}`).querySelector('h1');
  scrollTo(0, 0);
  title.focus({ preventScroll: true });
}

function setAlert(text) {
  $('alert').textContent = text ?? '';
  $('alert').hidden = !text;
}

function showReplayBanner(recording, name) {
  const banner = $('replay-banner');
  banner.hidden = !recording;
  if (!recording) return;
  banner.textContent = recording.source === 'synthetic'
    ? `Replay, not live. This signal was invented by a script (${name}). No person, no camera.`
    : `Replay, not live. A saved session from ${new Date(recording.createdAt).toLocaleString()}. The camera is off.`;
}

// ---------------------------------------------------------------- signal

const handlers = {
  stream(stream) {
    $('preview').srcObject = stream;
    $('preview').play().catch(() => {});
  },
  sample(s) {
    const found = state.session.sample(s);
    trace.add(s.t, s.v, state.session.quality.now(s.t).trusted);
    for (const b of found) trace.tick(b.t);
  },
  validation(v) { state.session.validation(v); },
  rate(r) { state.session.rate(r); },
  begin() { if (!state.source.live) startTask(state.session.mode); },
  press(e) {
    if (state.session.press(e.key, e.t)) flash(e.key);
  },
  end() { if (!state.source.live) finish(); },
  async error(message, { slow = false } = {}) {
    // The SDK switches off when pictures come in too slowly. While someone is
    // still setting up, say what to do and try again instead of sending them away.
    if (slow && state.screen === 'settle' && state.slowTries < SLOW_TRIES) {
      state.slowTries += 1;
      state.slowAt = state.source.now();
      closeSource();
      state.session = new Session();
      openSource(new LiveSource(handlers, { camera: boot.camera, light: true }));
      return;
    }
    if (state.screen === 'task' && state.session?.presses.length) {
      await finish();
    } else {
      closeSource();
      state.session = null;
      show('start');
    }
    setAlert(message);
  },
};

async function openSource(source) {
  setAlert(null);
  state.source = source;
  state.wasTrusted = false;
  $('camera').hidden = false;
  $('camera').classList.toggle('is-replay', !source.live);
  $('camera').querySelector('.lamp').hidden = !source.live;
  $('camera-label').textContent = source.live ? 'Camera on' : 'Replay';
  $('trace-note').textContent = source.live
    ? 'Your chest movement, live. Each tick is a breath the camera saw.'
    : 'Chest movement from the replayed file, not live. Each tick is a detected breath.';
  trace.points = [];
  trace.ticks = [];
  trace.lo = trace.hi = null;
  $('live-sets').replaceChildren();
  $('verdict-live').textContent = '';
  say('rate', '');
  state.guide = null;
  $('setup').hidden = !source.live;
  $('placement').hidden = !source.live;
  show('settle');
  clearInterval(state.timer);
  state.timer = setInterval(update, 200);
  await state.closing; // the reader can only run once at a time
  if (state.source === source) await source.start();
}

function closeSource() {
  clearInterval(state.timer);
  const { source } = state;
  state.source = null;
  trace.stop();
  $('preview').srcObject = null;
  resetConsent(); // agreement covers one sitting, never the next
  $('camera').hidden = true;
  // stop() switches the camera off at once. The reader behind it can take
  // seconds to wind down, and nobody should have to wait for that.
  if (source) state.closing = source.stop();
}

// Five times a second: status line, clock, and any set that can now be judged.
function update() {
  const { source, session } = state;
  if (!source || !session) return;
  const t = source.now();
  const q = session.quality.now(t);

  // After a long stall the SDK turns every later picture away without a word.
  if (source.live && q.reason === 'gap' && t - session.quality.lastArrivalAt > SILENCE_MS) {
    handlers.error('The breathing signal stopped and did not come back, so the camera is off now. Close heavy apps, check the camera, and start again.');
    return;
  }

  if (state.screen === 'settle') {
    if (source.live) showGuide(q, session, t);
    else say('settle-status', q.trusted ? 'Signal readable.' : untrustedText(q));
    const r = session.rates.at(-1);
    say('rate', r?.confidence > 0 ? `Rate ${Math.round(r.value)} a minute, confidence ${Math.round(r.confidence)} of 100.` : '');
    const ready = q.trusted && source.live;
    $('begin').disabled = !ready;
    $('begin-check').disabled = !ready;
    $('stop-label').textContent = source.live ? 'Turn off' : 'Stop';
    return;
  }
  if (state.screen !== 'task') return;

  if (state.options.sounds && state.wasTrusted !== q.trusted) play(q.trusted ? 'back' : 'lost');
  state.wasTrusted = q.trusted;

  const planned = session.mode === 'check' ? CHECK_MS : state.options.minutes * 60000;
  const left = planned - (t - session.from);
  const over = source.live && left <= 0;
  $('task-time').textContent = !source.live ? clock(t - session.from) : over ? 'Time is up' : `${clock(left)} left`;
  say('task-status', q.trusted
    ? (over && session.mode === 'count' ? 'Finish this set, then you are done.' : '')
    : `${untrustedText(q)} This stretch will not be scored. Keep going.`);

  if (session.mode === 'count') {
    for (const set of session.judge(t)) {
      if (state.options.feedback === 'each') {
        $('live-sets').prepend(setRow(set, session.samples, session.quality.spans(t), { startedAt: session.from, fresh: true }));
        $('verdict-live').textContent = verdictText(set);
        if (state.options.sounds && set.verdict !== 'unscored') play(set.verdict === 'on' ? 'on' : 'off');
      }
      if (over) return finish();
    }
    if (over && (-left > OVERTIME_MS || !session.presses.length)) finish();
  } else if (over) finish();
}

function say(id, text) {
  if ($(id).textContent !== text) $(id).textContent = text;
}

function untrustedText(q) {
  if (q.reason === 'validation') return `${q.hint || 'The camera cannot read you'}.`.replace(/\.\.$/, '.');
  if (q.reason === 'gap') return 'The signal stopped for a moment.';
  if (q.reason === 'confidence') return 'The breathing signal is not steady enough yet.';
  return 'Waiting for the camera.';
}

// The SDK can change its mind several times a second. New advice has to hold for
// a moment before it replaces what someone is reading.
const GUIDE_HOLD_MS = 900;

function showGuide(q, session, t) {
  const { quality } = session;
  const waitedMs = quality.startedAt === null ? 0 : t - quality.startedAt;
  const guide = setupGuide({ code: quality.code, hint: quality.warning?.hint, trusted: q.trusted, reason: q.reason, waitedMs, restarted: t - state.slowAt < SLOW_NOTE_MS });
  const key = guide.title + guide.fix + guide.steps.map((s) => s.state);
  if (state.guide?.key !== key) {
    state.guide = { key, since: t, shown: state.guide?.shown };
  }
  if (state.guide.shown === key) return;
  if (state.guide.shown && !q.trusted && t - state.guide.since < GUIDE_HOLD_MS) return;
  state.guide.shown = key;
  say('settle-status', `${guide.title} ${guide.fix}`.trim());
  $('setup').replaceChildren(...guide.steps.map(({ label, state: at }) => {
    const li = document.createElement('li');
    li.className = at;
    li.append(label);
    const note = document.createElement('span');
    note.textContent = { ok: 'good', fix: 'fix this', wait: 'one moment', unknown: '' }[at];
    li.append(note);
    return li;
  }));
}

// ---------------------------------------------------------------- the task

function startTask(mode) {
  const { source, session } = state;
  session.mode = mode;
  session.begin(source.now());
  state.wasTrusted = true;
  const check = mode === 'check';
  $('task-title').textContent = check ? 'Press Space at the top of every breath in' : 'Count';
  $('pad-nine').hidden = check;
  $('pad-lost').hidden = check;
  $('pad-count').querySelector('span').textContent = check ? 'A breath' : 'One to eight';
  $('stop-label').textContent = 'Stop';
  say('rate', ''); // a number to watch would only pull attention from the count
  show('task');
}

async function finish() {
  const { session, source } = state;
  if (!session || !source || !session.running) return;
  session.end(source.now());
  const live = source.live;
  closeSource();
  if (state.options.sounds) play('end');
  const recording = session.toRecording({
    source: live ? 'live' : state.replay.recording.source,
    createdAt: live ? new Date().toISOString() : state.replay.recording.createdAt,
    sdkVersion: live ? sdkVersion : state.replay.recording.sdkVersion,
  });
  if (!live) recording.sampleDelayMs = state.replay.recording.sampleDelayMs ?? null;
  showResult(session, { recording, canSave: live, savedId: null });
}

function flash(key) {
  const pad = $(`pad-${key}`);
  pad.classList.add('down');
  setTimeout(() => pad.classList.remove('down'), 130);
}

function press(key) {
  if (state.screen !== 'task' || !state.source?.live) return;
  if (state.session.mode === 'check' && key !== 'count') return;
  if (state.session.press(key, state.source.now())) flash(key);
}

async function stop() {
  if (!state.source) return;
  if (state.screen === 'task') return finish();
  closeSource();
  state.session = null;
  const { fromDisk } = state.replay ?? {};
  leaveReplay();
  if (fromDisk) return openPast();
  show('start');
}

const KEYS = { Space: 'count', Enter: 'nine', NumpadEnter: 'nine', Backspace: 'lost' };

addEventListener('keydown', (e) => {
  if (e.key === 'Escape' && state.source) { e.preventDefault(); stop(); return; }
  if (state.screen !== 'task' || e.ctrlKey || e.altKey || e.metaKey) return;
  const key = KEYS[e.code];
  if (!key) return;
  // The Stop button keeps its normal keys when someone has tabbed to it.
  if (e.target.id === 'stop') return;
  e.preventDefault();
  if (!e.repeat) press(key);
});
// Space activates a focused button on keyup; stop that so one press is one breath.
addEventListener('keyup', (e) => {
  if (state.screen === 'task' && KEYS[e.code] && e.target.id !== 'stop') e.preventDefault();
});

for (const pad of document.querySelectorAll('#pads button')) {
  pad.addEventListener('click', () => press(pad.dataset.key));
}

// ---------------------------------------------------------------- results

function facts(list) {
  $('result-facts').replaceChildren(...list.map(([value, label]) => {
    const div = document.createElement('div');
    const dt = document.createElement('dt');
    const dd = document.createElement('dd');
    dt.textContent = label;
    dd.textContent = value;
    div.append(dt, dd);
    return div;
  }));
}

function showResult(session, { recording, canSave, savedId }) {
  const result = session.result();
  state.finished = { recording, savedId };
  const isCheck = result.mode === 'check';
  $('result-legend').hidden = isCheck || !result.sets.length;
  $('result-sets').replaceChildren();
  $('result-caveat').textContent = '';
  if (isCheck) checkResult(result, recording);
  else countResult(result, session);
  $('save').hidden = !canSave || !session.presses.length;
  $('save').disabled = false;
  $('delete-result').hidden = !savedId;
  $('save-status').textContent = canSave && session.presses.length ? 'Not saved. It will be gone when you leave this page.' : '';
  $('again').textContent = state.replay ? 'Back' : 'Go again';
  show('result');
}

function countResult(result, session) {
  const s = result.summary;
  let title;
  let lead;
  if (!s.sets) {
    title = 'No full set this time';
    lead = 'A set ends when you press Enter on breath nine. Nothing here to compare yet.';
  } else if (!s.scored) {
    title = 'I could not score this one';
    lead = 'The breathing signal was not good enough during any of your sets, so there is no result. More light and a plainer top usually help.';
  } else {
    title = `${s.on} of ${plural(s.scored, 'set')} landed on nine`;
    lead = s.on === s.scored
      ? 'Your count and your breaths stayed together the whole way.'
      : 'Below is where the count and the breaths parted. Everyone has these; noticing them is the practice.';
  }
  $('result-title').textContent = title;
  $('result-lead').textContent = lead;
  facts(s.scored ? [
    [plural(s.longestStreak, 'set'), 'longest streak on nine'],
    [String(s.early), 'nine too early'],
    [String(s.late), 'nine too late'],
    [String(s.lost), 'lost counts you caught yourself'],
    ...(s.unscored ? [[plural(s.unscored, 'set'), 'not scored, signal unreadable']] : []),
  ] : []);
  $('result-sets').append(...result.sets.map((set) => setRow(set, session.samples, result.spans, { startedAt: result.from })));
  if (!s.scored) return;
  const keys = s.keysOnly;
  $('result-caveat').textContent = [
    `From your keys alone, ${keys.right} of ${keys.right + keys.wrong + keys.lost} sets had the right number of presses.`,
    'The camera can miss a breath or see one that was not there, so read a single set that is off by one with care.',
    'This is a practice tool, not a validated test.',
  ].join(' ');
}

function checkResult(result, recording) {
  const c = result.check;
  if (!c.taps) {
    $('result-title').textContent = 'Nothing to compare';
    $('result-lead').textContent = 'There were no key presses during a stretch the camera could read.';
    facts([]);
    return;
  }
  $('result-title').textContent = `The camera saw ${c.matched} of your ${plural(c.taps, 'breath')}`;
  $('result-lead').textContent = 'You pressed once per breath. This is how many of those the camera also found, in the stretches it said it could read.';
  facts([
    [String(c.missed), 'breaths the camera missed'],
    [String(c.extra), 'extra breaths it reported'],
    [`${((c.spreadMs ?? 0) / 1000).toFixed(2)} s`, 'typical timing difference'],
    [String(c.leftOut), 'presses left out, signal unreadable or check ending'],
    ...(Number.isFinite(recording.sampleDelayMs) ? [[`${(recording.sampleDelayMs / 1000).toFixed(2)} s`, 'delay of the camera signal']] : []),
    ...(result.lag.confirmMs ? [[`${(result.lag.confirmMs / 1000).toFixed(2)} s`, 'then, time to be sure of a breath']] : []),
  ]);
  $('result-caveat').textContent = 'You are the reference here, and people miss breaths too. One short check describes this person, this light and this camera, nothing more.';
}

$('save').addEventListener('click', async () => {
  $('save').disabled = true;
  try {
    state.finished.savedId = await window.nine.save(state.finished.recording);
    $('save').hidden = true;
    $('delete-result').hidden = false;
    $('save-status').textContent = 'Saved on this computer only.';
  } catch (e) {
    $('save').disabled = false;
    $('save-status').textContent = `Could not save: ${e.message}`;
  }
});

$('delete-result').addEventListener('click', async () => {
  await window.nine.remove(state.finished.savedId);
  state.finished.savedId = null;
  $('delete-result').hidden = true;
  $('save-status').textContent = 'Deleted.';
});

$('again').addEventListener('click', () => {
  state.finished = null;
  state.session = null;
  if (state.replay?.fromDisk) { leaveReplay(); openPast(); return; }
  leaveReplay();
  show('start');
});

// ---------------------------------------------------------------- start

function resetConsent() {
  $('agree').checked = false;
  $('turn-on').disabled = true;
}

$('agree').addEventListener('change', () => { $('turn-on').disabled = !($('agree').checked && state.hasKey); });

$('consent-form').addEventListener('submit', (e) => {
  e.preventDefault();
  if (!$('agree').checked || !state.hasKey || state.source) return;
  const form = new FormData(e.target);
  state.options = {
    minutes: Number(form.get('minutes')),
    feedback: form.get('feedback'),
    sounds: $('sounds').checked,
  };
  state.session = new Session();
  state.slowTries = 0;
  state.slowAt = -Infinity;
  openSource(new LiveSource(handlers, { camera: boot.camera }));
});

$('begin').addEventListener('click', () => startTask('count'));
$('begin-check').addEventListener('click', () => startTask('check'));
$('stop').addEventListener('click', () => stop());

// ---------------------------------------------------------------- saved sessions and replay

function startReplay(recording, name, { fromDisk = false, speed = 1 } = {}) {
  state.replay = { recording: validateRecording(recording), fromDisk };
  showReplayBanner(recording, name);
  state.options = { ...state.options, feedback: 'each' };
  $('screen-settle').querySelector('.preview').hidden = true;
  state.session = new Session({ mode: recording.mode });
  openSource(new ReplaySource(handlers, { recording, speed }));
}

function leaveReplay() {
  state.replay = null;
  showReplayBanner(null);
  $('screen-settle').querySelector('.preview').hidden = false;
}

async function openPast() {
  setAlert(null);
  const items = await window.nine.list();
  $('past-list').replaceChildren(...items.map(pastRow));
  $('delete-all').hidden = items.length === 0;
  $('past-status').textContent = items.length ? '' : 'Nothing saved.';
  show('past');
}

async function readSaved(id) {
  try { return validateRecording(await window.nine.read(id)); } catch (e) {
    setAlert(`Could not open that session. ${e.message}`);
    return null;
  }
}

function pastRow(item) {
  const li = document.createElement('li');
  const label = document.createElement('span');
  const when = item.unreadable ? item.id : new Date(item.createdAt).toLocaleString();
  label.textContent = item.unreadable
    ? `${when}, file is damaged`
    : `${when}, ${item.mode === 'check' ? 'camera check' : 'counting'}, ${clock(item.durationMs)}`;
  li.append(label);
  const button = (text, run, className = '') => {
    const b = document.createElement('button');
    b.type = 'button';
    b.textContent = text;
    b.className = className;
    b.setAttribute('aria-label', `${text} the session from ${when}`);
    b.addEventListener('click', run);
    li.append(b);
  };
  if (!item.unreadable) {
    button('Open', async () => {
      const recording = await readSaved(item.id);
      if (!recording) return;
      state.replay = { recording, fromDisk: true };
      showReplayBanner(recording, item.id);
      state.session = sessionFromRecording(recording);
      showResult(state.session, { recording, canSave: false, savedId: item.id });
    });
    button('Replay', async () => {
      const recording = await readSaved(item.id);
      if (recording) startReplay(recording, item.id, { fromDisk: true });
    });
  }
  button('Delete', async () => { await window.nine.remove(item.id); await openPast(); }, 'danger');
  return li;
}

$('open-past').addEventListener('click', () => { leaveReplay(); openPast(); });
$('past-back').addEventListener('click', () => show('start'));
$('delete-all').addEventListener('click', async () => {
  const b = $('delete-all');
  if (b.dataset.sure !== 'yes') {
    b.dataset.sure = 'yes';
    b.textContent = 'Press again to delete every saved session';
    setTimeout(() => { b.dataset.sure = ''; b.textContent = 'Delete all'; }, 5000);
    return;
  }
  b.dataset.sure = '';
  b.textContent = 'Delete all';
  await window.nine.removeAll();
  await openPast();
});

addEventListener('beforeunload', () => { state.source?.stop(); });

addHatchPattern();
const boot = await window.nine.startup();
state.hasKey = boot.hasKey;
$('no-key').hidden = boot.hasKey;
if (boot.replayError) setAlert(boot.replayError);
if (boot.replay) {
  try {
    startReplay(boot.replay.recording, boot.replay.name, { speed: boot.replay.speed });
  } catch (e) { setAlert(e.message); }
}
