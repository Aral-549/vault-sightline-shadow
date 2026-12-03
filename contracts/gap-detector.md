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
  - Optional per-hand fields (fix 3 F3): `handsWorld: [[x,y,z], ...]` (1 or 2 finite points) and `handsSeenEach: [boolean, ...]` (same length). When present, `handsSeen` must equal "some entry of `handsSeenEach` is true" (else `SAMPLES_INVALID`) and the `BLIND_SPOT_GAP` pin uses only the hands that are seen (below). When absent, all hands count as seen and the pin uses `handsMean` (older callers). `runScenario` always supplies them.
  - Validation (fix 3 F7, F8). Any of these is `SAMPLES_INVALID`: `samples` not a list; a sample or an entry that is null or not an object; `state` not exactly one of `SEEN`, `BLOCKED`, `INSIDE`, `OUT_OF_FRAME` (case sensitive); `BLOCKED` or `INSIDE` with a `blockerId` that is not a non-empty string; `distance` not a finite number >= 0; `camId` not a non-empty string; `observed` or `handsSeen` not a boolean. `options` null or undefined means `{}`; any other non-object `options` is `SAMPLES_INVALID`.
- `options`: `{dtMs?, subjectId?}`. `dtMs` is a finite number > 0 and may be fractional (the unrounded period `1000/hz`; fix 3 F1). `subjectId` is copied to each event (`runScenario` sets it; the app maps id to label).
- Constant: `minGapMs = 400`.
- Samples must be evenly spaced: `dtMs` = difference of the first two (or `options.dtMs`); every step must satisfy `|step - dtMs| < 1` (fix 3 F1). `tMs` of the samples stays an integer. With integer `dtMs` this is the same as "every step equals `dtMs`". A caller whose period is fractional (30, 24, 15, 60 Hz) must pass `dtMs`: the default taken from the first two samples would be 33 and then see a step of 34.

## Rule
Run detection is the same for both kinds. Only the flag and the data differ.

| Kind | Run = consecutive samples with | Attribution from | Pin position (`worldPin`) |
|---|---|---|---|
| `BLIND_SPOT_GAP` | `handsSeen = false` | `handsPerCamera` | the hands that were seen in the last sample before the run with `handsSeen = true`: the mean of those hands (`handsWorld[i]` where `handsSeenEach[i]`; fix 3 F3). Without per-hand fields: `handsMean` |
| `SUBJECT_UNOBSERVED` | `observed = false` | `subjectPerCamera` | `floorPos` of the last sample before the run with `observed = true` |

- Run duration = `n * dtMs`, `n` = number of samples in the run (fix 3 F1). With integer `dtMs` this equals `(tLast - tFirst) + dtMs`. Each sample stands for the `dtMs` that starts at its time. `durationMs` is not rounded.
- A run with duration >= 400 ms (compared as `duration >= 400 - EPS`) yields one event. Shorter runs yield nothing. Runs are never merged, even with one seen sample between. The two kinds are independent: one instant can be in a run of each kind.
- Event: `{type, subjectId, startMs: tFirst, endMs, durationMs, occluderId, worldPin, lastObservedCam, lastObservedMs, openEnded}`
  - `endMs` is the time of the first sample after the run. If the series ends inside the run, `endMs = startMs + durationMs` (equals `tLast + dtMs` for an integer `dtMs`) and `openEnded = true`.
  - `worldPin` is where the subject was last SEEN (table above), never the unseen position of the run (honesty rule). If the run starts at the first sample there is no such sample: `worldPin = null` ("position unknown" in the UI).
  - `lastObservedMs` = `tMs` of that last seen sample. `lastObservedCam` = the first camera id (code-point order) whose entry is `SEEN` in that sample. Both null when the run starts at the first sample.
  - Attribution per sample: among entries with state `BLOCKED` or `INSIDE`, take the one with the smallest `distance` (tie: distances equal within EPS, then the smallest `camId` by code-point order; fix 3 F18) and use its `blockerId`. When no entry is `BLOCKED` or `INSIDE`, the sample is `NO_COVERAGE`. Entries `OUT_OF_FRAME` are ignored. (`OUTSIDE_SHELL` points were already turned into `OUT_OF_FRAME` by CON-OBS.)
  - `occluderId` = the most frequent sample attribution over the run (`NO_COVERAGE` counts as a value). Tie: the one that appears first in the run.
- Output order: by `startMs`, then `type` (code-point order, so `BLIND_SPOT_GAP` before `SUBJECT_UNOBSERVED`).
- Sample times are integers (0.4 s -> 400). Only `dtMs` may be fractional, and the 400 ms test uses EPS.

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

## Cases added in fix 3 (see `reports/contract-fix-3.md`)
Camera A only, `dtMs = 100`, unless said. Seen-sample entries are `[{camId:"A", distance:2.0, state:"SEEN", blockerId:null}]`. Unseen-sample entries are `[{camId:"A", distance:2.5, state:"BLOCKED", blockerId:"cab"}]`.

Pin uses only the hands that were seen (F3, honesty):
| # | Input | Expected |
|---|---|---|
| 38 | t 0, 100, 200: `handsSeen` true, `handsWorld` [(1.9,1.0,2.0),(2.1,0.5,2.0)], `handsSeenEach` [true,false], `handsMean` (2.0,0.75,2.0). t 300 to 600: `handsSeen` false, hands (1.9,0.5,2.0),(2.1,0.5,2.0), `handsSeenEach` [false,false]. t 700: seen again (both hands seen). | One `BLIND_SPOT_GAP`: startMs 300, endMs 700, durationMs 400, occluderId "cab", worldPin (1.9,1.0,2.0) (the left hand only, from t = 200; not the mean (2.0,0.75,2.0)), lastObservedMs 200, lastObservedCam "A", openEnded false. |
| 39 | Same, but at t = 200 `handsWorld` [(1.9,1.0,2.0),(2.1,1.0,2.0)] and `handsSeenEach` [true,true]. | The same event with worldPin (2.0,1.0,2.0), the mean of both seen hands. |
| 40 | `handsSeen` true but `handsSeenEach` [false,false]. | `SAMPLES_INVALID` |
| 41 | `handsWorld` has 2 points and `handsSeenEach` has 1 entry. | `SAMPLES_INVALID` |

Validation (F7, F8):
| # | Input | Expected |
|---|---|---|
| 42 | An unseen run with an entry `state:"BLOCKED", blockerId:null`. | `SAMPLES_INVALID` (not `NO_COVERAGE`) |
| 43 | An entry `state:"blocked"` (wrong case). | `SAMPLES_INVALID` |
| 44 | An entry `INSIDE` with `blockerId:""`. | `SAMPLES_INVALID` |
| 45 | `handsPerCamera` contains `null`. | `SAMPLES_INVALID` |
| 46 | An entry with `distance: NaN`. | `SAMPLES_INVALID` |
| 47 | Case 1 series with `options` = `null`. | Same result as case 1 (null means `{}`). |
| 48 | Case 1 series with `options` = `"x"`. | `SAMPLES_INVALID` |

Distance ties are "equal within EPS" (F18). Run of 4 unseen samples, two cameras:
| # | Input | Expected |
|---|---|---|
| 49 | A `BLOCKED` "door" distance 2.0000000000000004. B `BLOCKED` "cart" distance 2.0. | occluderId "door". The distances are equal within EPS, so the smaller `camId` ("A") wins. |
| 50 | A `BLOCKED` "door" distance 2.0000001. B `BLOCKED` "cart" distance 2.0. | occluderId "cart". The difference 1e-7 is more than EPS: the nearer camera wins. |

Fractional period (F1). `dtMs = 1000/30 = 33.3333`. Times are `round(k*1000/30)` for k = 0, 1, 2, ...: 0, 33, 67, 100, 133, 167, 200, 233, 267, 300, 333, 367. All samples unseen (hands and subject).
| # | Input | Expected |
|---|---|---|
| 51 | The 12 times above, `options.dtMs = 1000/30`. | One event of each kind: startMs 0, durationMs 400 (12 x 33.3333), endMs 400, openEnded true. Steps 33 and 34 are both within 1 ms of the period. |
| 52 | The first 11 of those times, same options. | No event. 11 x 33.3333 = 366.67 ms. |
| 53 | The 12 times, no `options.dtMs`. | `SAMPLES_INVALID` (default dt 33, then a step of 34: difference 1 is not less than 1). |
| 54 | `options.dtMs` = 0, or NaN, or -5. | `SAMPLES_INVALID` |
| 55 | `dtMs = 100`, times 0, 100, 201. | `SAMPLES_INVALID` (step 101: difference 1, not less than 1). Same as case 31. |

## Edge cases
- Scenario frames carry `t` in seconds. The caller makes `tMs = round(t*1000)`. The detector does not interpolate or resample.
- Subject not in the scene for a time span, or outside the shell: the caller leaves those frames out and starts a new series (CON-RUN). Such a span is not a gap.
- Floating point: sample times are integers, so 0.1 + 0.1 + 0.1 + 0.1 never gives 0.39999. A fractional `dtMs` is multiplied by a count once (`n * dtMs`), never summed in a loop.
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
