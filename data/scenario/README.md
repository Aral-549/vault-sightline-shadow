# data/scenario

Synthetic people for the room in `data/scene/room-shell.json`. Two neutral subjects ("Subject A", "Subject B"), 10 Hz, 30 s.
Rebuild and check: `python data/scenario/make_scenario.py` (prints the walkable check; exit code 1 on failure).

`scenario.json`: `scaleRef` (copied from room-shell.json), `occluders` (wardrobe door keyframes, linear between keys), `subjects[].frames`
(`t`, `floorPos`, `headingDeg`, `headYawDeg`, `headPitchDeg`, `handsWorld` = [left, right]).
`sourceCameras` is left out on purpose: no visibility is computed here.
Angles use the scene yaw convention. `headingDeg` and `headYawDeg` are unwrapped (continuous), read them mod 360.
Subject A is present 0.0 to 19.0 s. Subject B is present 20.0 to 29.5 s.

## Checks printed by the script

Both subjects: 0 frames outside the walkable polygon, max body speed 0.66 m/s (A) and 0.32 m/s (B), max hand speed 1.41 m/s, heading step at most 12 deg per frame, no jumps.

## Intended beats (a claim for the tester, NOT ground truth)

| Time (s) | Subject | Beat |
| --- | --- | --- |
| 0.0 to 5.0 | A | Enters at the door (1.50, 0.30), walks down the corridor to (1.15, 2.40) in front of the wardrobe, facing +z. |
| 5.0 to 6.8 | A | Right hand takes the wardrobe door handle and pulls. Door goes 0 to 45 deg. |
| 6.8 to 7.9 | A | Door swings on to 100 deg. |
| 7.4 to 8.2 | A | Both hands move toward the wardrobe. |
| 8.2 to 11.2 | A | **Intended event 1:** both hands are inside the wardrobe volume (z about 2.78 to 2.82, y 1.15 to 1.30), behind the wardrobe front and the open door. About 3.0 s with hands unseen by both cameras. |
| 11.2 to 12.6 | A | Hands come out. Right hand goes to the door handle. |
| 12.6 to 14.4 | A | Door closes 100 to 0 deg. |
| 14.4 to 19.0 | A | Walks back up the corridor and leaves through the door at (1.50, 0.30). |
| 20.0 to 22.2 | B | Enters at the door (1.55, 0.30) and walks east along the door wall strip (z about 0.40). |
| 22.2 to 23.7 | B | **Intended event 2:** B is at x 2.15 to 2.36, z 0.40, the east end of the door wall (the field-of-view gap in the scene README). About 1.5 s intended unobserved. |
| 23.7 to 29.5 | B | Walks back west, down the corridor to (1.55, 0.85), then back to the door at (1.50, 0.30). |

## Honest limits the tester should know

- The scene README says the only hand-height blind patch is x 2.1 to 2.4, z 0.2 to 0.6, and that feet height is 100% covered. So for B, the hands may be unseen while feet and head are seen. "Fully unobserved" for B may not hold. Report what geometry gives.
- The scene README found no pocket behind a proxy. For A, the open door leaf (x about 0.2 to 0.3, z 2.1 to 2.7) is on the far side from where A stands (x 1.15). The hands are hidden mainly because they are inside the wardrobe box. If the tester finds the hands visible, the intent is wrong, not the data.
- Reach is generous: the handle at 100 deg is about 0.85 m from A, so A leans to close the door. Body lean is not modelled.
- Wardrobe door keyframes in room-shell.json are a placeholder (0, 4, 12 s). The scenario's own keyframes replace them.
