# Contract fix 2: CON-OBS #11 to #14

Problem: a mean of two points cannot be farther from the camera than both points. Old #11 and #12 said mean 3.0 with hands at 2.0 / 2.0 and 2.5 / 2.0. Old #13 and #14 gave no positions.

Fix: each case now gives hand offsets from camera A (rel), and the per-point states are injected directly (the test API takes `{pos, state, blockerId}` per hand; no geometry). Case numbers unchanged. Cases 15 to 23 untouched.

## Old vs new

| # | Old | New |
|---|---|---|
| 11 | hands 2.0 / 2.0, mean 3.0 | left rel (0,0,2), right rel (2,0,0), mean 1.4142. Entry `{A, BLOCKED, door, 1.4142}` |
| 12 | hands 2.5 / 2.0, mean 3.0 | left rel (1.5,0,2), right rel (0,0,2), mean 2.1360. Entry `{A, INSIDE, cart, 2.1360}` |
| 13 | no positions, mean 3.0 | left rel (0,0,2) SEEN, right rel (0,0,4) BLOCKED door, mean 3.0. Entry `{A, SEEN, null, 3.0}` |
| 14 | no positions, mean 3.0 | left rel (0,0,2) OUT_OF_FRAME, right rel (0,0,4) OUTSIDE_SHELL, mean 3.0. Entry `{A, OUT_OF_FRAME, null, 3.0}` |

## Derivation (distance = Euclidean length of rel vectors)

- #11: left sqrt(0+0+4) = 2.0. Right sqrt(4) = 2.0. Equal, so tie, left first (door). Mean rel ((0+2)/2, 0, (2+0)/2) = (1,0,1), length sqrt(2) = 1.41421 -> 1.4142.
- #12: left sqrt(2.25+4) = sqrt(6.25) = 2.5. Right 2.0. Right is nearer, so INSIDE cart. Mean rel (0.75,0,2), length sqrt(0.5625+4) = sqrt(4.5625) = 2.13600 -> 2.1360.
- #13: any hand SEEN, so SEEN, blockerId null. Mean rel (0,0,3), length 3.0.
- #14: no hand SEEN, BLOCKED or INSIDE, so OUT_OF_FRAME (OUTSIDE_SHELL counts as OUT_OF_FRAME), blockerId null. Mean length 3.0.

Check: python `math.dist` gave 2.0, 2.0, 1.4142135 (#11); 2.5, 2.0, 2.1360009 (#12); 2.0, 4.0, 3.0 (#13, #14). The engine was not run.

## Notes for the test writer
- Tie in #11: use the EPS 1e-9 tolerance from CON-CAM; the rel offsets are exact in floating point.
- The per-point injection API is now implied by the contract text ("the function under test takes camera A at (2,2,0) and a list of `{pos, state, blockerId}`"). `tests/golden/` was not touched.
