# Nine

Count your breaths from one to nine, then start again. Press `Space` for breaths one to eight and `Enter` for breath nine. Nine reads your breathing from the webcam with the [SmartSpectra SDK](https://github.com/Presage-Security/SmartSpectra) and compares it with your count, breath by breath. Where the two part is where the count slipped.

It is an attention exercise for a desktop computer. It is not a medical device, and it says nothing about your health.

## Run it

You need Node 22 or newer, a webcam, an internet connection and a free API key from [physiology.presagetech.com](https://physiology.presagetech.com/auth/login).

```bash
git clone https://github.com/MAmmaadTehseen/presage-nine.git
cd presage-nine
npm install
cp .env.example .env      # then paste your key after SMARTSPECTRA_API_KEY=
npm run check:sdk         # loads the SDK and checks the key, without the camera
npm start
```

`npm install` downloads about 700 MB in all, because the SDK package brings its native library for every platform and Electron adds its own. The first `npm start` finishes the Electron download.

The SDK supports Linux x64 and arm64 (glibc 2.35 or newer), macOS on Apple Silicon, and Windows x64. Nine has been run on Ubuntu 26.04 x64 only.

### Setting up the camera

After you turn the camera on, the setup screen tells you one thing to do at a time, such as "It is too dark. Put a lamp in front of you", with a short list below it: camera speed, light, face, upper chest, sitting still, breathing. The SDK reports one problem at a time, so the other steps stay open until that one is fixed. Counting can start when the breathing is readable, about half a minute after the picture is good.

The SDK stops when pictures come in too slowly. During setup, Nine then starts the camera again by itself, up to six times, and asks it for a smaller picture (960 x 540). If that does not help, the camera goes off and Nine says why. Close other apps and add light, then try again.

### Another camera, such as a phone

Nine uses the default camera. To use another one, give a part of its name:

```bash
npm start -- --camera=phone
```

Capital letters do not matter. If no camera has that name, Nine lists the ones it found.

An Android phone (Android 12 or newer) can be that camera on Linux, over USB, with [scrcpy](https://github.com/Genymobile/scrcpy) and `v4l2loopback`:

```bash
sudo modprobe v4l2loopback video_nr=10 card_label=Phone exclusive_caps=1
scrcpy --video-source=camera --camera-facing=front --camera-size=1280x720 --camera-fps=30 --no-audio --no-window --v4l2-sink=/dev/video10
```

Turn on USB debugging on the phone first, and accept the question it shows when you plug it in. Leave `scrcpy` running, and start Nine in a second terminal. Stand the phone on its side on something steady, so that the picture is upright and does not move.

## Try it without a camera

```bash
npm run replay                                        # an invented counting session
npm run replay -- fixtures/synthetic-check.json       # an invented camera check
npm run replay -- fixtures/synthetic-count.json --speed=8
```

Replay plays a saved signal file through the same code. The camera is blocked, and a banner stays on screen the whole time saying that it is a replay and whether the signal came from a person or from a script. The two files in `fixtures/` were made by `scripts/make-fixtures.mjs` and come from no one.

## Keys

| Key | Meaning |
| --- | --- |
| `Space` | a breath, one to eight |
| `Enter` | breath nine |
| `Backspace` | I lost count, start again at one |
| `Esc` | stop, and turn the camera off |

There are buttons on the screen for all of them. Optional soft tones let you count with your eyes closed. With reduced motion turned on in your system, the trace draws across a still page instead of scrolling.

## How it works

```
webcam ─ SmartSpectra SDK ─ chest trace, about 30 samples a second
                              │
              breath-detector.js   finds single breaths
              signal-quality.js    marks stretches that cannot be trusted
                              │
keys ───────── alignment.js        pairs keys with breaths, in order
                              │
                   scoring.js      on nine, early, late, lost, or not scored
```

- **The signal.** The app asks the SDK for `CHEST_BREATHING` and `BREATHING_RATE` only. The SDK gives a waveform and a 30-second average rate. It does not mark single breaths, so `src/core/breath-detector.js` does that: light smoothing, then a turning-point tracker that accepts the top of a breath once the trace has fallen by a share of that person's recent breath size. The share is small (12%) on a clean trace, so that shallow breaths count, and grows up to 30% when the trace is rough, so that noise does not. A rise that is too short for this person's usual breath is taken for a twitch or a heartbeat.
- **Delay.** A breath is therefore reported a little after it happens. Nothing in the score depends on that delay, because keys and breaths are compared by their own timestamps, and one steady offset per session is estimated and removed.
- **Trust.** The SDK marks its trace `stable` once its rate confidence reaches 45 out of 100, which takes about 30 seconds. Counting cannot start before that. If it drops, if the SDK reports a problem such as movement or poor light for more than 1.5 seconds, or if samples stop, that stretch is hatched on screen and every set touching it is left out of the score.
- **The score.** For each set, Nine counts how many breaths really passed since the last nine. Nine on breath nine is right. The result also shows the score from the keys alone, so you can see what the camera adds.
- **The screen** shows only the last twelve seconds of breathing during the exercise. With a longer window you could count the waves on the screen instead of keeping the count in your head.

`src/core` has no screen, camera or SDK code in it. Run its tests with `npm test`.

## How accurate is the camera?

Use **Check the camera first**. For two minutes you press `Space` once per breath, and Nine reports how many of those breaths the camera found, how many it missed and how many it invented. If you save the sessions, `npm run report` prints the numbers from all of them.

If the numbers are poor, `npm run tune` replays your saved checks through the breath detector and draws every missed and extra breath next to your taps. `npm run tune -- --set turnShare=0.2` tries another setting without changing anything, and `npm run tune -- --compare` ranks many of them.

### The detector on invented signals

`npm run bench` runs the breath detector on breathing signals **invented by a script**: slow and fast, uneven, shallow, with pauses, sighs, drift, posture shifts, dropouts, uneven sample timing, heartbeat ripple, noise, gain changes and upside down. `bench/signals.mjs` says where the sizes come from, and which are guesses. The detector was tuned on one set, and measured on another with other seeds, other settings and four new conditions (`npm run bench -- --held-out`, 31,059 invented breaths):

| Invented signals only | First detector | Now |
| --- | --- | --- |
| Breaths missed | 3.7% | 0.9% |
| Extra breaths | 0.1% | 0.1% |
| Runs of nine breaths with any slip | 19.0% | 7.4% |

It is still weak on strong slow drift (37% of runs of nine have a slip), on everything going wrong at once (25%) and on very shallow stretches (19%). After long pauses it does slightly worse than the first version, with more extra breaths.

These numbers, like the tests, show what the code does with made-up input. They say nothing about how well a webcam reads a real person.

## The study behind it

The exercise is the breath counting task from:

> Levinson DB, Stoll EL, Kindy SD, Merry HL, Davidson RJ (2014). A mind you can count on: validating breath counting as a behavioral measure of mindfulness. *Frontiers in Psychology* 5:1202. [doi:10.3389/fpsyg.2014.01202](https://doi.org/10.3389/fpsyg.2014.01202)

Participants counted breaths from 1 to 9 over and over, pressing one button for breaths 1 to 8 and another for breath 9. In the first two studies they had a third button for a count they knew they had lost. Accuracy came from the button presses. A breathing belt on some participants (52 in Study 1, 69 in Study 2) showed that average press rate followed average breath rate (r = 0.99).

Nine is different in several ways. It compares keys with single breaths, not only averages. It uses a webcam, not a belt. Sessions run from 3 to 15 minutes (Studies 1 and 2 used 18 and 15), and there are no questions about mind wandering along the way. **This version has not been validated**, and a score here cannot be compared with the scores in the paper.

Later work is mixed. [Wong and colleagues (2018)](https://doi.org/10.1007/s12671-017-0880-1) reproduced the task's basic properties in 127 undergraduates. [Treves and colleagues (2025)](https://doi.org/10.1111/psyp.70071) found no positive link with self-reported mindfulness in 78 adolescents who tend to ruminate, and suggested the task may measure a narrow kind of sustained attention.

## Your data

- The camera starts only after you tick the consent box and press the button. A red lamp and the words "Camera on" stay on screen until it is off. `Esc` stops it at any time.
- Pictures are processed on your computer and are never recorded or saved by Nine.
- The SDK contacts Presage over the internet to check the API key and count usage. SDK telemetry is turned off (`enableTelemetry: false`). See Presage's [telemetry page](https://github.com/Presage-Security/SmartSpectra/blob/main/docs/telemetry-and-privacy.md) and [privacy policy](https://api.physiology.presagetech.com/privacypolicy).
- While it runs, Nine calls no AI service. It does not use the SDK's LLM Insights feature.
- A result stays in memory until you leave it. If you press Save, one JSON file with the breathing trace and rate, how readable the signal was, your keys and the times is written to the app's own folder (`~/.config/presage-nine/sessions` on Linux). It stays there until you delete it in the app, one by one or all at once. Nothing is uploaded.

## Licence

The code in this repository is under the [MIT licence](LICENSE). The SmartSpectra SDK is Presage's own software under [their terms](https://physiology.presagetech.com/tos). The Alegreya fonts are under the SIL Open Font License.
