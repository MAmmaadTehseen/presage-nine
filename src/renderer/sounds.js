// Soft tones for people who count with their eyes closed. Off by default.
let audio = null;
const TONES = {
  on: [[523, 0]],
  off: [[392, 0], [330, 0.22]],
  lost: [[262, 0], [196, 0.3]],
  back: [[330, 0], [440, 0.22]],
  end: [[392, 0], [523, 0.25], [659, 0.5]],
};

export function play(name) {
  audio ??= new AudioContext();
  for (const [hz, delay] of TONES[name]) {
    const at = audio.currentTime + delay + 0.02;
    const osc = audio.createOscillator();
    const gain = audio.createGain();
    osc.type = 'sine';
    osc.frequency.value = hz;
    gain.gain.setValueAtTime(0, at);
    gain.gain.linearRampToValueAtTime(0.12, at + 0.03);
    gain.gain.exponentialRampToValueAtTime(0.0001, at + 0.7);
    osc.connect(gain).connect(audio.destination);
    osc.start(at);
    osc.stop(at + 0.75);
  }
}
