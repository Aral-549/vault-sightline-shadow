# CON-GAP: gap detector

## Purpose
Turn a time series of per-instant results into two kinds of events, with start, end and the occluder that caused them:
- `BLIND_SPOT_GAP`: the hands were seen by no camera for 400 ms or more.
- `SUBJECT_UNOBSERVED`: the person was not observed (CON-OBS: fewer than 2 of 3 groups seen) for 400 ms or more.
It does not decide visibility (CON-VIS) or the observed rule (CON-OBS). It only finds runs.
Wording rule for the UI: a `SUBJECT_UNOBSERVED` event with occluder `NO_COVERAGE` reads "outside every camera's view", never "hidden by an object".

## Inputs
`detectEvents(samples, options)`.
- `samples`: list ordered by `tMs` (integer milliseconds). One series = one presence span of one subject. Each sample:
  `{tMs, observed:boolean, handsSeen:boolean, handsMean:[x,y,z], floorPos:[x,y,z], handsPerCamera:[entry], subjectPerCamera:[entry]}`
  - `entry` = `{camId, distance, state, blockerId}` from CON-OBS. `state` is `SEEN`, `BLOCKED`, `INSIDE` or `OUT_OF_FRAME`.
  - `handsSeen` must equal "some `handsPerCamera` entry is SEEN". Mismatch: `SAMPLES_INVALID`.
  - `handsMean` and `floorPos` must be finite in every sample (they are ground truth for the pin, read only from SEEN or observed samples).
- `options`: `{dtMs?, subjectId?}`. `subjectId` is copied to each event (`runScenario` sets it; the app maps id to label).
- Constant: `minGapMs = 400`.
- Samples must be evenly spaced: `dtMs` = difference of the first two (or `options.dtMs`); every step equals `dtMs`.

## Rule
Run detection is the same for both kinds. Only the flag and the data differ.

| Kind | Run = consecutive samples with | Attribution from | Pin position (`worldPin`) |
|---|---|---|---|
| `BLIND_SPOT_GAP` | `handsSeen = false` | `handsPerCamera` | `handsMean` of the last sample before the run with `handsSeen = true` |
| `SUBJECT_UNOBSERVED` | `observed = false` | `subjectPerCamera` | `floorPos` of the last sample before the run with `observed = true` |

- Run duration = `(tLast - tFirst) + dtMs`. Each sample stands for the `dtMs` that starts at its time.
- A run with duration >= 400 ms yields one event. Shorter runs yield nothing. Runs are never merged, even with one seen sample between. The two kinds are independent: one instant can be in a run of each kind.
- Event: `{type, subjectId, startMs: tFirst, endMs, durationMs, occluderId, worldPin, lastObservedCam, lastObservedMs, openEnded}`
  - `endMs` is the time of the first sample after the run. If the series ends inside the run, `endMs = tLast + dtMs` and `openEnded = true`.
  - `worldPin` is where the subject was last SEEN (table above), never the unseen position of the run (honesty rule). If the run starts at the first sample there is no such sample: `worldPin = null` ("position unknown" in the UI).
  - `lastObservedMs` = `tMs` of that last seen sample. `lastObservedCam` = the first camera id (code-point order) whose entry is `SEEN` in that sample. Both null when the run starts at the first sample.
  - Attribution per sample: among entries with state `BLOCKED` or `INSIDE`, take the one with the smallest `distance` (tie: smallest `camId` by code-point order) and use its `blockerId`. When no entry is `BLOCKED` or `INSIDE`, the sample is `NO_COVERAGE`. Entries `OUT_OF_FRAME` are ignored. (`OUTSIDE_SHELL` points were already turned into `OUT_OF_FRAME` by CON-OBS.)
  - `occluderId` = the most frequent sample attribution over the run (`NO_COVERAGE` counts as a value). Tie: the one that appears first in the run.
- Output order: by `startMs`, then `type` (code-point order, so `BLIND_SPOT_GAP` before `SUBJECT_UNOBSERVED`).
- Time maths is on integers only (0.4 s -> 400).

## Behaviour cases: run detection
`dtMs = 100`. F = flag false, T = flag true. The flag is `handsSeen` for gaps (cases 1 to 11). Times are 0, 100, 200, ...

| # | Series | Expected |
|---|---|---|
| 1 | T T F F F F T T (t 0..700) | one event: startMs 200, endMs 600, durationMs 400, openEnded false. Exactly 400 fires. |
| 2 | T T F F F T T T | no event. 3 samples = 300 ms. |
| 3 | F F F F T F F F F T | two events: [0,400) and [500,900), both 400 ms. A single seen sample does not merge. |
| 4 | T T T T T T F F F F (t 0..900) | one event startMs 600, endMs 1000, durationMs 400, openEnded true. |
| 5 | T T T T T T F F F (t 0..800) | no event: 300 ms, even though the series ended. |
| 6 | F F F F F T (t 0..500) | one event startMs 0, endMs 500, durationMs 500, lastObservedCam null, lastObservedMs null, worldPin null. |
| 7 | all T | no events. |
| 8 | all F, 6 samples | one event startMs 0, endMs 600, openEnded true. |
| 9 | empty list | no events, no error. |
| 10 | `dtMs = 200`, F T (t 0, 200) | no event. One sample = 200 ms. |
| 11 | `dtMs = 200`, F F T (t 0, 200, 400) | one event startMs 0, endMs 400, durationMs 400. Two samples of 200 ms. |
| 12 | one sample F at t = 1000, `options.dtMs = 400` | one event startMs 1000, endMs 1400, durationMs 400, openEnded true, worldPin null. |

## Behaviour cases: fields and attribution (BLIND_SPOT_GAP)
Camera A only in the CON-VIS room, `dtMs = 100`.
| # | Input | Expected |
|---|---|---|
| 13 | Hands seen at t=900 by "A" (`handsMean` (2.0,1.0,2.0)). Hands unseen at t=1000, 1100, 1200, 1300, 1400 (5 samples), each `handsPerCamera = [{camId:"A", distance:2.50, state:"BLOCKED", blockerId:"cab"}]`, `handsMean` (2.0,0.5,2.0). Seen at t=1500. | event startMs 1000, endMs 1500, durationMs 500, occluderId "cab", worldPin (2.0,1.0,2.0) (the position at t=900, not the unseen (2.0,0.5,2.0)), lastObservedCam "A", lastObservedMs 900, openEnded false. |
| 14 | Two cameras. A: `BLOCKED` by "door", distance 3.0. B: `BLOCKED` by "cart", distance 2.0. | attribution "cart" (nearest). |
| 15 | A: `BLOCKED` "door" distance 2.0, B: `BLOCKED` "cart" distance 2.0 | attribution "door" (smallest camId on a tie). |
| 16 | Run of 5 samples: attributions door, door, cart, cart, cart | occluderId "cart" (3 of 5). |
| 17 | Run of 4 samples: door, cart, door, cart | occluderId "door" (tie, first seen). |
| 18 | Every camera `OUT_OF_FRAME` for the whole run | occluderId "NO_COVERAGE". |
| 19 | A is `OUT_OF_FRAME`, B is `BLOCKED` "cab" | attribution "cab". Out-of-frame cameras are ignored. |
| 20 | A and B both `INSIDE` "cab" (hands inside the proxy) | attribution "cab". INSIDE counts as blocked. |
| 21 | A `INSIDE` "cab" distance 2.0, B `OUT_OF_FRAME` | attribution "cab". |
| 22 | Cameras "cam10" and "cam2", both seen at the last seen sample | lastObservedCam "cam10" (code-point order compares "1" with "2" first, so "cam10" < "cam2"). |
| 23 | Run starts at the first sample | worldPin null, lastObservedCam null, lastObservedMs null. |

## Behaviour cases: SUBJECT_UNOBSERVED
Flag is `observed`. `dtMs = 100`.
| # | Input | Expected |
|---|---|---|
| 24 | observed T T F F F F T (t 0..600) | one `SUBJECT_UNOBSERVED`: startMs 200, endMs 600, durationMs 400. |
| 25 | observed T for the whole series, `handsSeen` F at t 200..500 | one `BLIND_SPOT_GAP` only. The mannequin is drawn without hands. No `SUBJECT_UNOBSERVED`. |
| 26 | observed F and `handsSeen` F both at t 200..500 | two events with the same start and end: `BLIND_SPOT_GAP` first, then `SUBJECT_UNOBSERVED`. Not merged. |
| 27 | observed F at t 0..300, then T at 400. Every `subjectPerCamera` entry is `OUT_OF_FRAME`. | one event startMs 0, endMs 400, occluderId "NO_COVERAGE", worldPin null, lastObservedCam null. |
| 28 | observed T at t=0 with `floorPos` (1,0,1), `subjectPerCamera` A SEEN and B SEEN. observed F at t 100..400 (true `floorPos` (1,0,3) there). T at 500. | event startMs 100, endMs 500, durationMs 400, worldPin (1,0,1), lastObservedMs 0, lastObservedCam "A". |
| 29 | observed F at t 0..300, `subjectPerCamera` = A `BLOCKED` "cab", B `OUT_OF_FRAME`, then T at 400 | occluderId "cab". |
| 30 | A person whose head is seen and nothing else (groupsSeen 1) for 500 ms | one `SUBJECT_UNOBSERVED`. The head is SEEN but 1 of 3 groups is not enough. (The hands are unseen too, so a `BLIND_SPOT_GAP` is also emitted, as in case 26.) |

## Error cases
| # | Input | Expected |
|---|---|---|
| 31 | Steps 100, 100, 150 | `SAMPLES_INVALID` |
| 32 | Duplicate `tMs` | `SAMPLES_INVALID` |
| 33 | `tMs` = 100.5 | `SAMPLES_INVALID` (convert seconds with rounding at the input edge) |
| 34 | One sample, no `options.dtMs` | `SAMPLES_INVALID` |
| 35 | A sample without `handsMean` or with a NaN in `floorPos` | `SAMPLES_INVALID` |
| 36 | `handsSeen` true but every `handsPerCamera` entry is not SEEN | `SAMPLES_INVALID` |
| 37 | Samples not increasing in time | `SAMPLES_INVALID` |

## Edge cases
- Scenario frames carry `t` in seconds. The caller makes `tMs = round(t*1000)`. The detector does not interpolate or resample.
- Subject not in the scene for a time span, or outside the shell: the caller leaves those frames out and starts a new series (CON-RUN). Such a span is not a gap.
- Floating point: all time maths is on integers, so 0.1 + 0.1 + 0.1 + 0.1 never gives 0.39999.
- Zero cameras: every entry list is empty, `handsSeen` is false, the sample is unseen, attribution is `NO_COVERAGE`.

## Explicitly out of scope
- Mannequin vs pin choice (CON-OBS).
- Audit text such as "occluded by Door A for 3.2 s". The app builds it from the event.
- Asserting any beat times from the scenario README. Those are claims, not ground truth.
- Two-person rule, tailgating, sightlines (parked modes).
- Pose estimation or filling the hands in a gap. Nothing is invented.

## Status
- [x] Drafted
- [ ] Reviewed by a human
- [ ] Implementation matches this contract
- [ ] Golden tests exist for every behavior case above
