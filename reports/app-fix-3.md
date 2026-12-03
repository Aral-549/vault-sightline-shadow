# App fix 3

Scope: `app/`, root `README.md`, this report. Not touched: `engine/`, `contracts/`, `tests/`, `data/`, `.kiro/`, `KIRO.md`. Read: `reports/engine-fix-3.md`, `reports/contract-fix-3.md`, `contracts/run-scenario.md`.

## Commits
- `4858413` "app wiring" (earlier work, `app/` and `reports/app-wiring.md` only).
- "app fix-3": this change (see `git log`).
- Found while committing: the wiring commit did not contain `app/public/models/Xbot.glb`, because `app/.gitignore` ignored all of `public/`. Now only the copied `points.bin`, `room-shell.json`, `scenario.json` are ignored; the mannequin is tracked (2.9 MB), so a fresh clone builds.

## What changed

| Item | Change | File |
|---|---|---|
| Per-part flags | The bridge no longer recomputes anything. It reads the engine frame: `head.seen`, `torso.seen`, `handsSeen [left, right]`. A frame holds until the next sample; a part counts as seen only if both neighbouring samples have it seen. | `app/src/engineBridge.ts` |
| Each hand | Left and right hand are scaled away and their arm IK is off when that hand is not seen. The arm stays on the clip (rest). | `app/src/SubjectLayer.tsx` |
| Head, torso | A part not seen is cut away with a height clip on the grey material (head above 1.5 m, torso 0.95 to 1.5 m). Shortcut: a torso cut also clips an arm that hangs in that height band. | `SubjectLayer.tsx`, `App.tsx` (`localClippingEnabled`) |
| Status chips | "observed; not seen: head, left hand, ..." per subject. | `app/src/Hud.tsx` |
| Gap pin | Uses the engine event `worldPin` (now the mean of the hands seen at the last seen sample): (1.335, 1.025, 2.59) m for Subject A, was (1.13, 1.09, 2.61). | `Hud.tsx`, `SubjectLayer.tsx` |
| outsideRoom | Each subject's `outsideRoom` ranges are dashed grey bars on the timeline, entries "not in the room" in the event list, and the chip says "not in the room (no body, no position)". No body is drawn there. A time with no frame and no outsideRoom range says "no data at this time". | `engineBridge.ts`, `Hud.tsx`, `styles.css` |
| Fractional period | `dtMs = 1000 / hz`, step tolerance below 1 ms, as in fix 3. | `engineBridge.ts` |
| Hold rule | A sample holds only for one period. A left-out stretch is "absent", not the previous state (caught in the first run: a body stood outside the room). | `engineBridge.ts` |
| Error bar | Any new engine code shows in the red bar. | unchanged code, checked below |
| Flags | `?render=points` and `?render=boxes` still work. | checked below |
| Root README | What it is, offline run, the three modes, a two-minute script with exact times, limits, licences. | `README.md` |

`tsc --noEmit` and `npm run build` pass against the engine from commit 91c27eb.

## Checks (headless, `python app/scripts/fix3_shots.py`, software GL)

Real data, events (identical times to `reports/engine-fix-3.md`):

| Subject | Type | Time | Blocker | Last observed | Pin |
|---|---|---|---|---|---|
| Subject A | BLIND_SPOT_GAP | 7.9 to 11.6 s | `wardrobe` | CAM 02 at 7.8 s | (1.335, 1.025, 2.59) |
| Subject B | SUBJECT_UNOBSERVED | 21.4 to 24.8 s | `NO_COVERAGE` | CAM 01 at 21.3 s | (1.883, 0, 0.379) |

Per-part flags in the real data (frames out of 191 for A, 96 for B): A: left hand unseen 37, right hand unseen 99, hands differ 62, head unseen 40, torso unseen 0. B: head unseen 96, torso unseen 34, left 6, right 9, hands differ 15. So the per-hand and head flags matter on this data; the app was drawing both hands together before.

`outsideRoom` is empty in the real data for both subjects. To check the drawing, the page was given a changed copy of `scenario.json` through a request intercept (the file in `data/` was not edited): Subject A at x = -1 for 3.0 to 4.5 s. The engine returned `outsideRoom` = [{3000, 4600}]. The timeline bar, the list entry and the chip showed it, and no body was drawn.

Error bar: a copy with two subjects of the same id gave `SUBJECT_INVALID: subject id subject_a` in the red bar.

Render flag: `?render=points` and `?render=boxes` both load and draw.

Not run: the planner drag again (unchanged since `reports/app-wiring.md`: hands coverage 92.9 % to 78.6 % for CAM 02 at x 1.2, z 2.0).

## Screenshots (`app/screenshots/`)
- `f3-orbit-shadow.png`: shadows, events, timeline bars.
- `f3-gap-hands.png`: 9.5 s, Subject A without hands, chip lists both hands as not seen.
- `f3-observed.png`: 3.5 s, body drawn, head cut because the engine frame has head not seen.
- `f3-unobserved-pin.png`: 22.5 s, Subject B pin and no body.
- `f3-outside-room.png`: synthetic outsideRoom, 3.8 s.
- `f3-error-bar.png`: synthetic `SUBJECT_INVALID`.
- `f3-render-points.png`, `f3-render-boxes.png`.

The browser and the preview server are closed by the script.

## Not done or not checked
- "Pin only" for outsideRoom: the engine gives no position for left-out frames, so no pin can be drawn. The app draws no body and no pin there. If a pin is wanted, the engine contract has to define one.
- The torso and head cut is a height clip, not a mesh split. A torso cut also clips an arm in the same height band. Not seen on the real data (torso unseen is 0 for A and 34 frames for B while B has no body).
- Slow-down before sharp turns and the One Euro filter: not done.
- Not checked: other browsers, real GPU speed, touch. The `?assume=seen` DEMO flag was not re-tested.
- Licence of Xbot.glb stays unverified (looks Mixamo-derived).
- Planner numbers were not rerun after the engine change.
