// Turns what the SDK says about the picture into one thing to do next, and a
// short checklist. The SDK reports one problem at a time, so while there is a
// problem the other steps are shown as unknown, never as passed.

export const SETUP_STEPS = Object.freeze([
  ['camera', 'Camera is keeping up'],
  ['light', 'Enough light on you'],
  ['face', 'Face in place'],
  ['chest', 'Upper chest in view'],
  ['still', 'Sitting still'],
  ['breath', 'Breathing is readable'],
]);

// Keys are the numbers of the SDK's ValidationCode.
const PROBLEMS = {
  1: ['face', 'I cannot see a face.', 'Sit in front of the camera with your whole face in the picture. If the picture is upside down or on its side, turn the camera.'],
  2: ['face', 'I see more than one face.', 'Only one person can be in the picture. Posters and photos behind you can count too.'],
  3: ['face', 'You are off to one side.', 'Move, or turn the camera, until your face is in the middle.'],
  4: ['face', 'You are too close or too far.', 'Sit about an arm’s length from the camera.'],
  5: ['light', 'It is too dark.', 'Put a lamp in front of you, next to the camera, or face a window.'],
  6: ['light', 'It is too bright.', 'Move the lamp back, or turn away from direct sun.'],
  7: ['chest', 'I cannot see your chest.', 'Lean back or tilt the camera down until your upper chest shows. Keep arms and hands out of the way.'],
  11: ['camera', 'The camera is too slow.', 'Close other apps and browser tabs. More light helps too, because cameras slow down in the dark.'],
  12: ['still', 'There is too much movement.', 'Sit back and rest your arms. The camera must not move either: stand it on something, do not hold it.'],
  13: ['face', 'You are too close.', 'Move back to about an arm’s length from the camera.'],
  14: ['face', 'You are too far away.', 'Move closer, to about an arm’s length from the camera.'],
  15: ['face', 'Your face is too high in the picture.', 'Tilt the camera up a little, or sit lower.'],
  16: ['face', 'Your face is too low in the picture.', 'Tilt the camera down a little, or sit up.'],
  17: ['face', 'You are looking away.', 'Turn your face towards the camera.'],
};
const TUNING = 10; // the camera is setting its own brightness, nothing to fix
const SETTLE_MS = 32000; // the SDK needs about this long before it trusts a rate

const sentence = (text) => (/[.!?]$/.test(text) ? text : `${text}.`);

/**
 * @param code   last validation code, or null when the SDK has not said anything yet
 * @param hint   the SDK's own words, used for a code this list does not know
 * @param reason from SignalQuality.now()
 * @param restarted the camera was too slow and was started again a moment ago
 * @param waitedMs time since the first breathing sample
 * @returns {{title: string, fix: string, steps: {id: string, label: string, state: 'ok'|'fix'|'wait'|'unknown'}[]}}
 */
export function setupGuide({ code = null, hint = '', trusted = false, reason = 'waiting', waitedMs = 0, restarted = false }) {
  // A camera that was just too slow is not fine yet, whatever else is going on.
  const steps = (at) => SETUP_STEPS.map(([id, label]) => (
    { id, label, state: restarted && !trusted && id === 'camera' ? 'fix' : at(id) }));
  if (trusted) {
    return { title: 'I can read your breathing.', fix: 'Start when you are ready.', steps: steps(() => 'ok') };
  }
  if (code === null && restarted) {
    const [step, title, fix] = PROBLEMS[11];
    return { title, fix: `${fix} I am trying again with a smaller picture.`, steps: steps((id) => (id === step ? 'fix' : 'unknown')) };
  }
  if (code === null) {
    return { title: 'Starting the camera.', fix: 'This can take a few seconds.', steps: steps((id) => (id === 'camera' ? 'wait' : 'unknown')) };
  }
  if (code === TUNING) {
    return { title: 'The camera is adjusting to your light.', fix: 'Sit still for a few seconds.', steps: steps((id) => (id === 'light' ? 'wait' : 'unknown')) };
  }
  if (code !== 0) {
    const [step, title, fix] = PROBLEMS[code] ?? [null, sentence(hint || 'The camera cannot read you yet'), ''];
    return { title, fix, steps: steps((id) => (id === step ? 'fix' : 'unknown')) };
  }
  // The picture is fine. Only the breathing itself is missing.
  const picture = (last) => steps((id) => (id === 'breath' ? last : 'ok'));
  if (reason === 'gap') {
    return { title: 'The signal stopped for a moment.', fix: 'If it does not come back, close other apps.', steps: picture('fix') };
  }
  if (reason === 'waiting' || waitedMs < SETTLE_MS) {
    // In steps of ten, or a screen reader would read out every second.
    const left = Math.max(1, Math.round((SETTLE_MS - waitedMs) / 10000)) * 10;
    return {
      title: 'The picture is good. Stay as you are.',
      fix: reason === 'waiting' ? 'Now I am looking for your breathing. It takes about half a minute.' : `The reading needs about ${left} more seconds.`,
      steps: picture('wait'),
    };
  }
  return {
    title: 'The picture is good, but your breathing is hard to see.',
    fix: 'Try a plain, light top that is not loose, more light from the front, and resting your back against the chair.',
    steps: picture('fix'),
  };
}
