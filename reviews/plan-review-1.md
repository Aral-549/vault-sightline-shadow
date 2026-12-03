
# Plan review 1 (reviewer only; nothing decided or built)

Read: spec.md, cctv_3d_vault_context.md, room-scan/README.md, room-scan/scene.json. The HTML plan was not opened.
Facts checked: `scene.json` bounds are x -0.56..1.20, y -0.10..1.34, z -1.42..1.44. That is a 1.8 x 2.9 m patch, 1.34 m high. The CCTV mount (0.82, 2.4, -0.95) sits 1 m above the highest point. No `.kiro/`, `contracts/`, `app/`, `data/` or `tests/` folder exists yet. `video/video_20261203_193058.mp4` is 0 bytes.

## A. Wrong premises

- **The scan is not a vault.** spec.md zones are 4.8 x 5.4 m (`vault_core` polygon, door pivot at z 2.2, cameras at z -3.1). The scan is a 1.8 x 2.9 m bedroom corner. Every number in the spec schemas lies outside the scan. Fix: before round 1, declare the scanned room the demo room. Re-derive all coordinates from `scene.json` bounds. Say "vault" only in the story, not in the numbers.
- **The spec says a bedroom, not a vault, has a door and cart.** The scan has a bed, desk, chair, wardrobe and a door. There is no vault door, no keypad, no cart. Fix: use real objects as occluders (wardrobe door swing, chair, bed). Mode 2 needs one movable occluder, so pick the wardrobe door or a chair pushed by the scenario.
- **Room scale is a guess (1.5 m phone height, +/-20%).** A 20% error moves the floor-pin and every shadow edge. Hand height 1.05 m and the 0.4 s rule are meaningless at the wrong scale. Fix: ask the user for one real measure now (door height or desk length), then set scale once in `scene.json` before the contracts are written. Show "scale +/-20%" in the UI as an honesty note.
- **The cloud has no ceiling and no upper walls.** Shadows from ceiling cameras need walls and a ceiling to land on. Without them, rays from a camera 2.4 m up pass through empty space and "unseen" areas look random. Fix: build an occlusion shell (a simple box room fitted to the floor and wall planes already found in `clean.py`) as its own file, `room-shell.json`. Raycast against the shell, draw the points only as looks. A splat or point cloud cannot be raycast reliably.
- **"Point cloud is the occluder" is implied but not stated.** Hand-height visibility needs proxy boxes for bed, desk, wardrobe. Fix: add these proxies to round 1 (A) as `data/scenario/occluders.json`, measured from the cloud.

## B. Round 1 problems

- **(A) bundles three jobs.** Contracts, .kiro and the scenario depend on each other: the scenario needs the shell and cameras, and the contracts need the scenario schema. Fix: split. A1 = shell + cameras + scale decision. A2 = scenario + ground truth (after A1). A3 = contracts + .kiro (can start with schemas). Run A1 first (short), then A2/A3 plus B.
- **Ground truth made by the same worker as the scenario is circular.** If a single worker writes both, the tests only confirm that worker's own logic. Fix: ground truth is computed by a small independent script (plain geometry, no app code) and hand-checked on 5 sample frames. Round 3 worker must not import app code to compute expected values.
- **Contracts "stop for review" rule.** The learned rules say stop for human review after writing a contract. The plan runs round 2 against it at once. Fix: name who reviews (the conductor via a review item), or the rule is broken.
- **(B) GPU is a blocker with no fallback.** The quota is pending, and it may be denied or slow. Billable machine needs the user's cost approval first. Also a splat needs the COLMAP model, which was deleted. Rerun cost: sfm on CPU (about 20 min) before upload. Fix: add "regenerate COLMAP poses" as a step; set a deadline (for example, no quota by round 2 start = drop the splat); round 2 must not wait for it. Also confirm the $10 cap includes the EBS and the data transfer, and that auto-terminate is a shutdown timer on the instance itself, not on this laptop.
- **(B) Splat vs shell mismatch.** Splat uses COLMAP scale (arbitrary), the cloud uses the 1.5 m guess. Fix: apply the same similarity transform to both; write it once in `scene.json`.
- **Splat in the browser on Intel Arc, 3 GB free RAM.** A room splat of 1 to 3 M points may run slow. Fix: cap at about 500k gaussians; the app must run with the point cloud only (flag `?render=points`).
- **Memory.** Two workers plus a browser, Vite, and a GPU job upload is tight. Fix: one worker must be the A-track and B must be mostly waiting on the cloud (cheap). Never run Vite and the splat tooling together.

## C. Round 2 and 3 problems

- **One worker builds the whole app.** That is the largest item and is not time-boxed. Fix: split inside round 2 by file ownership: 2a scene + views + peel (Mode 1), 2b visibility engine (`engine/`, pure functions, no Three.js), 2c planner and UI. 2b can start in round 1 once contracts exist, because it is pure code with golden tests.
- **Round 3 starts after the build, so tests find bugs late.** Fix: the golden tests for the engine (visibility, gap detector, coverage grid) are written from the contracts in round 1/2, in parallel with 2b, by a different worker. Round 3 keeps only the adversarial pass, end-to-end browser tests and the report.
- **Fixes "go back to the app author".** The author's session may be closed. Fix: keep a `BUGLOG.md` and a fix budget (one round); the app author stays open until round 3 ends, or a new worker takes the fix list.
- **Rule conflict.** Mode 2 uses hand-height points; the mannequin rule uses upper body (open issue already). Decide one rule in the contract: "observed = 2+ of head, torso, hands seen". Write it as test cases.
- **Spec calls for DORI px/m (62.5) and Honesty Score** in context.md; spec.md does not. Fix: park DORI and Honesty Score explicitly, or the contract worker adds them by accident.
- **Mode 5 planner and mode 2 both need real-time raycast against the shell.** At 0.25 m grid on a 1.8 x 2.9 m room that is about 85 points per height, cheap. Fine, but say so; no GPU depth maps are needed. Fix: do CPU raycast for everything (one engine), and use depth maps only for the pretty video projection.

## D. Alignment risks (scan to scenario)

- **Scenario is in "scene meters", not scan meters.** If scale changes later, ground truth silently goes wrong. Fix: store a `scaleRef` in `scene.json` and in `scenario.json`; the engine refuses to run when they differ (a contract case).
- **Virtual cameras are invented, so "live video projection" is fake.** There are no real videos from them. Fix: render each virtual camera view from the point cloud into a texture (or skip video and show coverage colour only). Say this plainly in the demo: no footage was invented, the views are renders of the scan. Otherwise a judge may call the peel a fake.
- **Axis and handedness.** `clean.py` makes Y up and aligns walls to X/Z; Three.js is right-handed, spec yaw sign is not defined. Fix: contract case with one camera that must see a named object at a named pixel.
- **Floor height.** Points go to y -0.10, so the floor is noisy. Fix: set the floor plane at y = 0 in the shell, and ignore points below it.
- **People walking on the floor need free space.** The room patch is 1.8 x 2.9 m with furniture. Fix: scenario paths are checked against a walkable-area polygon in the ground truth.

## E. What a judge will notice is missing

- **Kiro story.** `.kiro/` does not exist. Fix: real specs, steering and one hook (for example, "run golden tests on save in `engine/`"), made in the Kiro editor with screenshots; a `KIRO.md` listing what Kiro built vs. what was manual. Do not backfill fake history.
- **Demo script and timing.** spec.md has a 90 s script for modes 3 and 4, which are now parked. Fix: rewrite it for modes 1, 2, 5 on the real scan. Rehearse it once, in a worker item.
- **Offline backup.** Fix: a screen recording (mp4) of the whole script; a `dist` build served locally; no CDN fonts or links (Three.js already local).
- **README with honesty section.** Cloud tools, scale guess, no ceiling, what is rendered vs. measured. The no-invention claim is the product, so add a visible "Not observed" legend in the UI.
- **Diagrams and a one-page pitch.** Missing (`diagrams/` is listed in context.md). Fix: one architecture picture and one "how we show how sure we are" picture, in round 3.
- **Licence.** Sentry4D-CV licence is unclear. Fix: do not copy its code; list as inspiration only. Also check the licences of Spark, Three.js (MIT), the depth model (Apache-2.0 for the small one; check) and the mannequin.
- **Mannequin asset.** `neutral-mannequin.glb` does not exist. Fix: use a capsule + sphere figure made in code; no download needed.
- **Accessibility.** Colour-blind-safe pin (shape + icon, not red only), reduced-motion path for the peel and eased glides.
- **Test report claim.** `reports/test-report.md` should list tests that were run, with output pasted, not a summary.

## F. Suggested move between rounds

| Item | Now | Move to |
|---|---|---|
| Scale + shell + proxies | not planned | before round 1 (A1) |
| Golden tests for engine | round 3 | round 1/2, parallel with engine |
| Engine (pure code) | inside app | its own item in round 1/2 |
| Splat | round 1 | optional; hard deadline; no round 2 dependency |
| Demo script, README, backup video | not planned | round 3 |
| `.kiro/` hook and steering | round 1 | start in round 1; keep updating through round 3 |
| Adversarial pass | round 3 | keep in round 3, different worker |

## G. Order of risk (top 5)

1. Scale guess and the vault/bedroom mismatch (A).
2. No raycastable shell or ceiling (A).
3. Round 2 as one huge item (C).
4. Ground truth written by the scenario author (B).
5. GPU quota and cost, with a missing COLMAP model (B).

Not checked: the 400 KB HTML plan, Sentry4D-CV licence text, AWS quota state, whether the 0-byte video is in use.
