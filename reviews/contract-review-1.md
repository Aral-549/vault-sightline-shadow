# Contract review 1

Reviewer: report only. No contract, data or code was changed.
Scope: `contracts/*.md` (7 + README), `.kiro/steering`, `requirements.md`, `data/scene/room-shell.json` + README, `data/scenario/scenario.json` + README.
Method: every numeric case was re-done by hand. The two scenario beats were checked with a throwaway Python script (not saved, no file written) that follows the contract rules: shell boxes, furniture boxes, oriented door, frame test, segment-vs-box. The script is mine, not the engine. It is approximate; treat its beat times as a good lead, not ground truth.

Legend: **BLOCKER** = engine and tests would disagree, or a test is impossible. **MINOR** = fix when convenient.

## 1. Verdict on the arithmetic

Right, as written: CON-CAM #1-7, CON-VIS #1-5, #8-23, CON-OBS #9-10, CON-GAP #1-18, CON-COV #1-3, #5-12 and the A/B column table, CON-PEEL #1-6 (the end-pose numbers 5.2977, -0.2522, 3.5, 2.25, 0.5 all re-checked), CON-SCALE #1-10.

Wrong or contradictory: CON-VIS #6, CON-VIS #7, CON-COV #4 (table row). Details below.

## 2. BLOCKERS

- **B1. CON-VIS #6: expected result is wrong.** Camera A is (2,2,0), vFov 90, so in-frame needs |yc| <= d. Point (2,0.6,0.9): rel = (0,-1.4,0.9), d = 0.9, |yc| = 1.4 > 0.9. It is `OUT_OF_FRAME`, not "visible". Step 3 runs before step 4, so the contract's own order gives OUT_OF_FRAME.
  Fix: use a point on the front face that is in frame, e.g. (2,1.15,0.9): rel (0,-0.85,0.9), |yc| 0.85 <= 0.9. The segment stays at y > 1.15 before z = 0.9 and meets the face only at t = 1. Expected: visible.

- **B2. CON-VIS #7: expected result is wrong.** Point (2,0.6,1.1): rel = (0,-1.4,1.1), d = 1.1, |yc| = 1.4 > 1.1. `OUT_OF_FRAME`, not `BLOCKED`.
  Fix: use (2,1.0,1.1): d = 1.1, |yc| = 1.0, in frame. Segment y = 2 - z/1.1. At z = 0.9, y = 1.182 < 1.2, so it enters the front face. BLOCKED by `cab`.
  (Also note CON-VIS #8 is fine only because INSIDE_OCCLUDER is tested before the frame test. Keep that order and say so in a sentence.)

- **B3. CON-COV, "Behaviour cases" row 4 contradicts the text under it.** Row 4 says B alone: floor 16 (50.0), hand seen 16, 50.0, area 1.00. The paragraph and the A/B table below say hand = 24, 75.0, area 0.50. I re-did it: B at (1.5,2,0.5), hand plane drop 0.95.
  - x = 0.125: ray is at y 1.72 where it passes the screen (x 1.1..1.0). Above 1.5. Seen.
  - x = 0.375: y 1.66 at x = 1.1, 1.578 at x = 1.0. Seen.
  - x = 0.625: crosses y = 1.5 at x = 1.0395, inside the screen. Blocked.
  - x = 0.875: y at x = 1.1 is 1.392. Blocked.
  - x = 1.125..1.875: never touch x 1.0..1.1. Seen.
  So 6 columns x 4 = 24. The table is right, row 4 is wrong. A test writer who reads the row first will write 16.
  Fix: replace row 4 with "Floor: seen 16, 50.0, 50.0, area 1.00. Hand: seen 24, 75.0, 25.0, area 0.50." and delete the "Case 4 check" paragraph (it says "see the precise table below", which reads like a draft).

- **B4. Edge test at exactly the frame border fails in floating point (CON-CAM edge rule, CON-VIS #3).** `tan(45 deg)` in IEEE doubles is 0.9999999999999999. For CON-VIS #3: xc = 2, d = 2, so `d*aspect*tan` = 1.9999999999999998 < 2. A literal `<=` says OUT_OF_FRAME; the contract says "visible". An engine that adds an epsilon passes, one that does not fails, and the tests cannot tell which is right.
  Fix: state a tolerance for every "edge counts as in" and every "touching does not block" test: `1e-9` (metres, or relative for the frame test). Say it once in CON-CAM and reference it from CON-VIS (frame, grazing, `t = 1`, strictly-inside) and CON-COV (hole edge).

- **B5. CON-VIS, edge case "Two proxies touching" contradicts rule 4.** Rule 4 says only the interior blocks and grazing a face does not. The edge case says a segment running along a shared face "enters the interior of one of them: blocked". A segment lying in a face plane is on the boundary of both boxes, not inside either.
  Fix: delete that edge case or replace it with the opposite: "a segment lying in a shared face plane is not blocked by either box; a segment that crosses the touching pair passes through interior and is blocked by the first one entered." Add a numeric case for it.

- **B6. CON-GAP attribution has no state for a point inside a proxy.** `perCamera.state` is only `SEEN | BLOCKED | OUT_OF_FRAME`. CON-VIS also returns `INSIDE_OCCLUDER` and `OUTSIDE_SHELL`. In the real scenario, subject A's hands are inside the wardrobe box (z 2.78 to 2.82, wardrobe z 2.67..3.12), so for both cameras CON-VIS answers `INSIDE_OCCLUDER`. Under CON-GAP rule "no BLOCKED entry -> NO_COVERAGE" the event for the main demo beat is labelled `NO_COVERAGE`. That is the wrong story: the wardrobe hid the hands.
  Fix: add state `INSIDE` (blockerId = the proxy id) and treat it as BLOCKED for attribution. State that `OUTSIDE_SHELL` counts like OUT_OF_FRAME. Add a case: hands inside `cab`, both cameras `INSIDE` -> occluderId `cab`.

- **B7. CON-GAP / CON-OBS: how a 2-point hands group becomes ONE `perCamera` entry is undefined.** Hands have 2 points. `perCamera` has one entry per camera. Possible readings: any hand seen = SEEN; BLOCKED if one hand blocked and the other OUT_OF_FRAME; which hand's blocker; what `distance` means. The only anchor is CON-GAP #12: distance 2.50 equals the distance to the MEAN of the two hands (2,0.5,2). Two workers will invent different rules. In the real data it matters: at t = 7.5 s A's left hand is SEEN by cam1 and cam2, the right hand is OUT_OF_FRAME / BLOCKED.
  Fix, add to CON-OBS output and CON-GAP input: for each camera, `state` = SEEN if any hand point is SEEN by it; else BLOCKED if any hand point is BLOCKED/INSIDE (blockerId of the hand with the smaller camera distance, tie: left hand first); else OUT_OF_FRAME. `distance` = distance from the camera to the mean of the hand points. Add one numeric case with one hand blocked and one out of frame.

- **B8. Occluder geometry is split across two files and no contract joins them (CON-VIS inputs).** The scenario occluder (`scenario.json` -> `occluders[0]`) has `id`, `label`, `pivot`, `interpolation`, `keyframes`. It has NO `localMin`/`localMax`. Those exist only in `room-shell.json` -> `occluders[0]`. CON-VIS lists `occluders (scenario): {id, keyframes}` and an oriented proxy that needs `localMin/localMax`, but never says to take the box from the shell by matching `id`. The shell also has placeholder keyframes (0, 4, 12 s) that differ from the scenario's (0, 5.6, 6.8, 7.9, 12.6, 14.4, 30 s).
  Fix: add a "Join rule": box shape (`localMin`, `localMax`) from the shell occluder with the same `id`; keyframes and pivot from the scenario; the shell keyframes are ignored when a scenario occluder with that id exists; no match -> error `OCCLUDER_INVALID`. Add the unused `interpolation: "linear"` field to the accepted inputs (only "linear" allowed, else `OCCLUDER_INVALID`).

- **B9. No contract for `runScenario`.** tech.md and CON-SCALE name it as the single entry point and say it calls the guard first. No contract gives its input, its output shape, how it builds CON-GAP samples from frames, or what it does per subject. Engine worker will invent it and the test worker cannot test it. Missing pieces: split by subject and presence span; `tMs = round(t*1000)`; the occluder time passed to CON-VIS is `tMs/1000` seconds; which proxies are used (furniture from the shell + the door at that time); the `holes` source; the output (per subject: observed per frame, gap events, plus coverage?); order of error checks (SCALE_* first).
  Fix: add `CON-RUN` (or a section in CON-SCALE): one tiny scene + 2-camera case with expected events by hand, and a case "scale mismatch -> throws before any visibility call".

- **B10. The CON-GAP event for B's beat cannot happen with this scene (see section 4).** The detector only looks at hands. B's hands are never fully unseen. The beat the scenario calls "intended event 2" produces NO `BLIND_SPOT_GAP`. Either the contract or the data must change before tests are written; otherwise the test writer asserts an event the engine can never emit.

- **B11. CON-PEEL #12 / reduced motion: video resume is unspecified.** Case 11 skips PEELING (video was paused on contextmenu). Case 12: Esc in FREE with reduced motion goes straight to LOCKED. The table only resumes video on "RETURNING tick >= 300 -> LOCKED". With reduced motion RETURNING never happens, so the video would stay paused forever.
  Fix: add to the row `FREE | escape/returnButton, reducedMotion -> LOCKED`: "If `wasPlaying`, resume video." Add a case 12b: reducedMotion + wasPlaying true -> resume at once.

- **B12. CON-PEEL has no output shape and no tick/time rule.** Cases say "preventDefault called", "video paused", "OrbitControls on", "timer not restarted". A pure function needs an output. Also: `elapsed = tick.tMs - startMs`, where `startMs` is the `tMs` of the contextmenu event (or of the Esc event for RETURNING). Not written. Without it the engine worker may count ticks.
  Fix: `step(state, event) -> {state, pose, actions:[PREVENT_DEFAULT | PAUSE_VIDEO | RESUME_VIDEO | ORBIT_ON | ORBIT_OFF]}` and the time rule. Case 8 then reads: actions = [PREVENT_DEFAULT] only.

- **B13. Camera field names differ between data and contracts, and no adapter is defined.** Data: `fovDeg`, `resolution:[w,h]`. Contracts: `vFovDeg`, `imageW`, `imageH`. CON-CAM says the mapping once in prose. The test worker builds fixtures from the contract names; the engine worker may read the shell as-is. Same for scale: CON-SCALE says input `scene.scaleRef`, real path is `scene.pointsTransform.scaleRef`.
  Fix: define in the README one `loadShell()`/`camerasFromShell()` mapping and say the engine functions take the CONTRACT names, and the loader does the renaming and the `pointsTransform.scaleRef` path. Add an adapter case: shell `cam1` -> `{vFovDeg:50, imageW:1280, imageH:720, rollDeg:0}`.

- **B14. CON-COV: `total = 0` and `GRID_EMPTY` are per height or for both?** If a proxy covers the whole floor up to 1.0 m, floor total is 0 but hand total is 16. "Total = 0: error" could throw or could return floor undefined. Two readings, two outputs.
  Fix: "GRID_EMPTY if either height has total 0" (simplest, no NaN) and say `visiblePct` is never computed with total 0. Also define `total = gridPoints - excludedHole - excludedSolid` (the text says "points not solid", which hides the hole term).

## 3. MINOR

- **M1. CON-CAM: no case mixes yaw and pitch.** Cases 3-6 have pitch 0, case 7 has yaw 0. A wrong `up` formula for tilted + turned cameras (the real cams are yaw -112.1/59.0, pitch -63.9/-51.9) passes all 7. Add case 8: camera (0,1.5,0), yaw 90, pitch 30, vFov 60, 1280x720. forward (-0.8660,0.5,0), right (0,0,-1), up (0.5,0.8660,0). Point (-5,4,-1): rel (-5,2.5,-1), d = 5.5801, xc = +1, yc = -0.3349, pixel (751.74, 397.43). Check: 640 + 623.538/5.5801 = 751.74.
- **M2. CON-CAM: pitch outside -90..90, and yaw 180 vs -180.** Not stated if pitch -91 is `CAMERA_INVALID`. Say so. Also NaN yaw/pitch/position -> `CAMERA_INVALID`.
- **M3. Error precedence is undefined** when several errors apply (CAMERA_INVALID vs ROLL_UNSUPPORTED vs CAMERA_OUTSIDE_SHELL vs POINT_INVALID vs OUTSIDE_SHELL point). Give one order, e.g. input-shape errors first (CAMERA_INVALID, ROLL_UNSUPPORTED, PROXY_INVALID, POINT_INVALID, CAMERA_DUPLICATE_ID), then placement (CAMERA_OUTSIDE_SHELL, CAMERA_INSIDE_OCCLUDER), then per-point reasons.
- **M4. CON-VIS: "camera inside a proxy" strict or not?** A camera on a proxy face (mounted on furniture) is allowed under "strictly inside" for points; say the same for cameras.
- **M5. CON-VIS: `maxRange` compares Euclidean distance or `d`?** Text says "distance". State Euclid and inclusive (`<=`).
- **M6. CON-VIS: time units.** `occluders.t` and scenario `t` are seconds (floats), the engine is integer ms. Say: pose time = `tMs / 1000`; interpolation weight in float; tests use tolerance 1e-9 on `rotYDeg`. Cases 17-23 are exact so they are fine.
- **M7. CON-VIS: shell `doorOpening` is in the data but the contract is silent.** State "the door opening is ignored; the shell is a closed box" so nobody makes a hole in the wall.
- **M8. CON-OBS: input names `subject-tracks.json`, real file is `scenario.json` -> `subjects[].frames[]`** with `t`, `floorPos`, `headingDeg`, `headYawDeg`, `headPitchDeg`, `handsWorld` (always 2 points, `handsOrder` = left, right). Extra fields are ignored; list them. `floorPos[1]` is 0 in the data; say what happens if it is not 0 (use it as given).
- **M9. CON-GAP: "sorted A to Z" and "lowest camId".** Say "by code-point order of the id string" so `cam10` < `cam2` is explicit. Same for `seenBy`.
- **M10. CON-GAP: event has no subject id and no camera NAME for the audit line** (product.md: "each event keeps the camera name and time"). `lastObservedCam` is an id. Add `subjectId` to the event (set by `runScenario`) and say the app maps id -> label.
- **M11. CON-COV: rounding mode.** "1 decimal" can be `toFixed` (banker-like on binary values) or `Math.round(v*10)/10`. State round-half-up on the full-precision value; avoid `-0`.
- **M12. CON-COV: case numbers are out of order (1-4, 5, 6, 10-12, 7-9)** and #6 is "same, proxy height 1.0" (unclear; it means proxy max y = 1.0). Renumber or rename; test titles use `CON-COV #n`.
- **M13. CON-COV: scene README numbers (feet 100 %, hands 92.8 %, 670 cells) use a 5 cm grid.** The contract grid is 0.25 m. Tell the test worker not to copy those numbers; they are not an oracle for CON-COV.
- **M14. CON-SCALE: `basis` "non-empty string".** Whitespace-only? Say "after trim". Also `pointsTransform.scale` (1.0) is a second copy of the factor in the shell; the guard ignores it. Say so, or compare it with `factorApplied` (`SCALE_INVALID` if different).
- **M15. CON-PEEL: missing PIVOT_OFF_AXIS numeric case**, and the rule "more than 1 degree" needs a boundary case (exactly 1.0 degree = ok). Pivot behind the camera or at the camera position: say `PIVOT_OFF_AXIS`.
- **M16. CON-PEEL: `FREE | escape, reducedMotion` lists only Esc.** Add `returnButton`. `orbitEnd(pose)` has no row: say it updates the stored free pose in FREE and is ignored elsewhere; if never reported, the free pose is the end pose.
- **M17. CON-PEEL: orientation slerp and yaw wrap.** Position lerp is a chord, not an arc (fine). Slerp between two poses with the same pitch equals linear yaw, so the "2.40625 degrees" in #5 holds. For a free pose with yaw 350 vs locked 0, say "shortest path".
- **M18. README decision 7 is stale.** It says the scenario `scaleRef` shape is "not yet written". `scenario.json` already has top-level `scaleRef` with the same `method`, `measuredDoorHeightInCloud`, `factorApplied`, `basis`. Shape matches CON-SCALE. Remove the open question.
- **M19. Contract status boxes** ("Every number was computed by hand and is exact") are not true until B1-B3 are fixed.

## 4. Can the scenario beats happen?

Independent check, my script, 10 Hz frames, head = floorPos + 1.60, torso = +1.20, hands = `handsWorld`, rules as in CON-VIS/OBS (door animated from the scenario keyframes).

**Subject A, hands hidden (intended 8.2-11.2 s): yes, but the numbers differ.**
- Hands group unseen from about 7.9 s to 11.6 s (about 3.7 s, not 3.0 s). The README itself says the beats are "a claim, NOT ground truth". Tests must not assert 8.2 / 11.2 / 3.0.
- Why hidden: from 8.1 s on both hands are strictly inside the wardrobe box proxy (z 2.76 to 2.82). That is `INSIDE_OCCLUDER`, a data artefact: the wardrobe is a solid block, so a hand reaching "into" it is inside a solid. It is not the blind-spot patch and not the door leaf. Fine for the demo, but then B6 must be fixed, or the event is labelled `NO_COVERAGE`.
- Between 7.5 and 7.9 s the left hand is still seen by cam2, so the run starts at the first sample where BOTH hands are unseen.
- Head and torso stay seen by cam2 the whole time, so A is `observed` (mannequin without hands) while the gap runs. This matches README decision 2.
- At 0.0 s and again from about 17.6 s (leaving by the door) the head is out of frame while torso and hands are seen. observed stays true. No effect on events.

**Subject B, unobserved (intended 22.2-23.7 s): NOT as a BLIND_SPOT_GAP.**
- Head and torso are out of frame of both cameras from about 21.4 s to 24.8 s (3.4 s). B's hands stay seen in every frame: one hand is almost always within cam1's frame (z about 0.18 or 0.61, the strip is only 0.4 m wide), the other is seen by cam1 or cam2. Hands at y = 0.9 m, not 1.05 m, and 0.44 m apart, so the 1.05 m hand-height patch (x 2.1..2.4, z 0.2..0.6) does not hide both.
- Result: groups seen = 1 (hands) -> `observed` false (pin) for about 3.4 s, but CON-GAP only looks at hands, so no event is emitted. The scene README says the same ("hands may be unseen while feet and head are seen"; feet 100 % covered).
- Fix (choose one, conductor decides):
  1. Add a second event kind to CON-GAP: `SUBJECT_UNOBSERVED` for runs of `observed = false` of 400 ms or more (same run/duration/attribution rules), with the occluder attribution `NO_COVERAGE` (OUT_OF_FRAME). This keeps the honest pin story and uses the current data. Recommended.
  2. Change the scenario: B walks the patch with both hands together at y 1.05, x 2.25, z 0.40. Then the hands group is unseen. This is a data change (scenario worker).
  3. Rename the beat as "B pin shown 21.4-24.8 s, no gap event" and test that.
- Also: B's head and torso being out of frame is caused by the narrow 50 degree ceiling cameras, not by a hidden "pocket"; keep the UI text honest ("outside every camera's view", not "hidden by an object").

## 5. Honesty and product-rule checks

- **H1 (MINOR, real risk). CON-GAP `worldPin` = mean of the hands at the FIRST UNSEEN sample.** That position was not seen by any camera; it comes from synthetic ground truth. The honesty rule says: unseen -> pin, but the pin may only sit where we know something. Use the hands position at the last SEEN sample (`lastObserved`), or label the pin "ground-truth position, synthetic scenario". When the run starts at the first sample there is no last-seen position; then say "no pin position" (null). Do not silently use truth. CON-GAP #12 would need its worldPin reworded (it uses the first unseen hands, (2.0,0.5,2.0)).
- **H2 (MINOR). CON-OBS pin placement uses `floorPos`** of an unobserved subject (ground truth). Same fix: state that the pin is placed at the last observed position (or is a 'zone' marker), or that the demo uses synthetic truth and says so in the UI.
- **H3 (OK).** Errors are named, never "not visible": SUBJECT_INVALID, SAMPLES_INVALID, POINT_INVALID, SCALE_*. Subject outside the shell gives `groupsSeen 0` on purpose and not an error; fine, but say in CON-GAP that such samples are also left out by the caller, not counted as a gap.
- **H4 (OK).** Mannequin draws only seen groups; no pose or hands are invented; head/torso heights are constants for "upright only" with a shortcut comment.
- **H5 (MINOR). No contract carries the UI limits** (no ceiling scan, guessed camera mounts, box proxies, "camera views are renders of the scan"). That is app scope, but R6.4 lists only the scale note. Add one requirement line for the other limits so the app worker has a source.

## 6. Missing edge cases and error codes

- CON-VIS: point exactly at the camera position (d = 0) is covered; point equal to a proxy corner with a grazing segment has no numeric case. Add one (segment touching an edge of `cab`, zero overlap -> visible).
- CON-VIS: oriented proxy at `rotYDeg` not 0/90 (e.g. 45, the scenario uses 45 and 100). All oriented cases are 0 or 90. Add one at 45 with worked numbers.
- CON-COV: camera moved outside shell during a drag throws `CAMERA_OUTSIDE_SHELL` on every frame; say the app shows the error, the engine never clamps.
- CON-GAP: no case for `dtMs` caller-supplied with 1 sample (stated in the edge list, no number). Add: one sample unseen, `dtMs 400` -> event [t, t+400), openEnded true.
- CON-SCALE: no case "both missing", "scene present but `pointsTransform` missing".
- New errors the contracts mention but do not code: `PIVOT_OFF_AXIS` has no case; `FLOOR_NOT_RECT` and `FLOOR_RECT_OUTSIDE_SHELL` have no case; `CAMERA_DUPLICATE_ID`, `OCCLUDER_INVALID`, `PROXY_INVALID`, `SUBJECT_INVALID` have no numeric case in a table (they are only in edge-case bullets). Each needs a numbered row so a golden test exists.

## 7. Suggested order before engine and tests start

1. Fix B1, B2, B3 (wrong expected numbers). 2. Decide B6, B7, B10 (gap semantics and B's beat). 3. Write B8, B9, B13 (join rule, `runScenario`, adapter). 4. Add the tolerance rule (B4) and B5, B11, B12, B14. 5. Then MINOR items.
Until B1-B3 are fixed the test worker will either copy a wrong number or skip a case. The engine worker will not agree with either.

Not checked: pixel numbers in CON-CAM were recomputed by hand to 2 decimals only; the app and README of `room-scan/`; `build_room_shell.py` and `make_scenario.py` were not read.
