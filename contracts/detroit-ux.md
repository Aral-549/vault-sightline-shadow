# CON-UX: Detroit-style reconstruction UX, dotted silhouette shader, and dummy controls

## Purpose
App-layer behavior specification (`app/src/`) for upgrading `Vault Sightline Shadow` with:
1. Detroit-style dotted/Fresnel outline translucent 3D characters (for both observed CCTV subjects and the user-controlled Probe Dummy).
2. Right-click time-freeze & 360 reconstruction inspection without breaking `CON-PEEL`.
3. Interactive Probe Dummy walking and Person-to-Person 3D POV switching backed by `engine/humanSightline.ts`.

It consumes `EngineModel` (`engineBridge.ts`) and never implements its own visibility math.

## Inputs
- `EngineModel` (scene shell, cameras, subjects, events, `humanSightline` / `stepDummyPos` / `probeDummyCctv`).
- User inputs:
  - Right-click in `cctv` view -> peel & freeze time (`CON-PEEL`).
  - Timeline scrubber & Play/Pause controls.
  - View mode switcher: `CCTV` (`1`), `Person POV` (`2`), `Orbit` (`3`).
  - POV Actor selector (available in `Person POV` and `Orbit`): `Probe Dummy`, `Subject A`, `Subject B`.
  - Dummy movement keys (`W/A/S/D`, `Shift` fast walk, mouse look when pointer-locked or drag).

## Outputs
- 3D rendered characters (`SubjectLayer.tsx` + `ProbeDummyLayer.tsx`) using custom GLSL Fresnel + dotted/dashed contour material, preserving `HEAD_PLANE`, `BODY_PLANE`, `TORSO_LO`, `TORSO_HI` clipping and per-hand visibility scaling.
- HUD status badge showing live `CON-HUMAN` results:
  - In `Probe Dummy` mode: dummy CCTV status (`observed` / `NOT OBSERVED` + blocker) and whether dummy sees Subject A / Subject B.
  - In `Subject A` / `Subject B` POV mode: live `evaluateHumanSightline` readout against the other person, or explicit honesty message when the observer is not observed by CCTV (`OBSERVER_NOT_OBSERVED`) without inventing a POV camera angle.

## Behavior cases (input -> expected output)
| # | Input | Expected output | Notes |
|---|---|---|---|
| 1 | Subject observed by CCTV with `head: true, torso: true, handsSeen: [true, false]` | Subject renders with Detroit dotted/Fresnel translucent silhouette; right hand hidden (`scale 0.001`); head & torso visible | Same clipping & per-hand honesty as grey mannequin |
| 2 | Subject `unseen` by CCTV | Dotted body hidden (`visible = false`); crimson `UNOBSERVED` pin shown at last observed position | Never renders an unseen body |
| 3 | Right-click in `cctv` while `playing: true` | Time freezes (`playing: false`), view peels off-axis into 3D orbit (`peeled: true`) | Matches `CON-PEEL` |
| 4 | Scrub timeline slider while `peeled: true` | Allowed: `time` updates to scrubbed timestamp, 3D shadows/subjects/sightlines update live while frozen in 3D orbit | Enables Detroit-style temporal inspection |
| 5 | `Esc` or `Return to CCTV` while `peeled: true` | Returns smoothly to locked CCTV pose and restores `resumeAfterPeel` | Matches `CON-PEEL` |
| 6 | Switch to `Person POV` -> `Probe Dummy`, press `W` into `wardrobe` | Dummy stops smoothly along box edge via `stepDummyPos`; camera never passes through furniture or walls | Uses `engine/humanSightline.ts` |
| 7 | Walk `Probe Dummy` into a blind-spot pocket | Dummy outline shifts to blind-spot warning tint (e.g., amber/crimson edge); HUD shows `NOT OBSERVED` + blocker | Computed live via `probeDummyCctv` |
| 8 | Switch to `Person POV` -> `Subject A` at `t` where `Subject A` is `unseen` or `head: false` | Viewport displays honesty overlay (`Subject A head not observed by CCTV at this time — POV unavailable`) instead of fabricating a view | Zero hallucinated POV |
| 9 | Switch to `Person POV` -> `Subject A` at `t` where `Subject A` is `observed` & `head: true` | Camera locks to Subject A's eye height (`floorPos + 1.60`) and `headYawDeg`/`headPitchDeg`; HUD reports `evaluateHumanSightline` against other subjects | Sightline cone rendered in Orbit/Peel view |

## Edge cases that must be covered
- `?quality=low` mode: disables heavy postprocessing while keeping dotted/Fresnel character shader fast and readable.
- `?assume=seen` (`DEMO` mode): clearly badged as demo; disables honesty block on Subject POV only when `demoAssumption()` is active.
- `reducedMotion` OS preference: transitions snap cleanly with zero tween lag.

## Explicitly out of scope
- Multi-camera live `<video>` projection or offline video pose extraction (handled by separate offline dataset/video scripts once datasets are downloaded).

## Status
- [x] Drafted
- [ ] Reviewed by a human
- [x] Implementation matches this contract
- [x] Verified in build and browser inspection
