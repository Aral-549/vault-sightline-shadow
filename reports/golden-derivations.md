# Golden test derivations

Script: `tests/golden/_derive/derive.py` (Python standard library only, no engine code). Run: `python tests/golden/_derive/derive.py`.
It has its own camera maths, a slab segment-vs-box test (strict interior, EPS 1e-9), an oriented-box local frame, the 0.25 m grid and the peel formulas.

## What it confirmed (all agree with the contracts)
- CON-CAM 1 to 13 (pixels, d, xc, yc, frame edges).
- CON-VIS 1 to 23 (states and blockers), pose cases 24 to 32.
- CON-COV camera A / B counts: floor 16 / 16 / 32, hand 20 / 24 / 32. Small-room counts for cases 6 to 14. Rounding for case 21.
- CON-OBS 9, 10, 15 (1.9209), 16 (1.7205).
- CON-PEEL 3, 4, 6, 20.

## Numbers the contracts do not print (used in tests)
| Test | Value | Line in the output below |
|---|---|---|
| CON-PEEL #2 | pose at 175 ms: position (5.1421, 2, -0.1937), yaw 19.25, pitch -30 | `case2 pose` |
| CON-PEEL #5 | pose at 150 ms of RETURNING from a = 19.25: position (4.1428, 2, -0.0242), yaw 2.40625 | `case5` |
| CON-OBS #1 to #8 | seen flags built from points: (2,1,2) SEEN, (2,0.5,2) BLOCKED, hands (1.9 / 2.1, 1.0 SEEN or 0.5 BLOCKED, 2) | `CON-OBS geometry` |
| CON-RUN #1, #8 | S: hands y 1.0 all SEEN, y 0.5 BLOCKED, head and torso SEEN. S2 at z 0.04: all OUT_OF_FRAME | `CON-RUN tiny scene` |

## Assumptions the test writer made (engine worker: match these or tell the test owner)
The contracts name `pointState`, `seenBy`, `detectEvents`, `summarise`, `checkScale`, `createPeel`, `step`, `runScenario`, `loadScene`, `loadScenario`, but not every signature. All engine access goes through `tests/golden/_api.ts`, which does `import * as engine from "../../engine"`. Names the contracts do not give, and so were assumed (listed at the top of `_api.ts`):
- `cameraBasis(cam) -> {forward,right,up}`, `projectPoint(cam, p) -> {d,xc,yc,u,v,inFrame}`, `validateCamera(cam)`
- `pointState(scene, cam, point)`, `seenBy(scene, cams, point)`, scene = `{shell, proxies}`
- `occluderPose(shellOccluder, scenarioOccluder | undefined, tMs) -> {rotYDeg, pos}`, `buildProxies(shellOccluders, scenarioOccluders, tMs)`
- `observe(scene, cams, frame)`, `pinPositions(series)`
- `computeCoverage(scene, cams, floorRect, holes) -> {floor, hand}`, `summarise(seen, total)`
- Errors are thrown objects with a string `code`.
- Frame override fields `headWorld` / `torsoWorld` are used for CON-OBS #1 to #8 (the contract allows them).

## test.todo (contract problems, no number invented)
- CON-OBS #11, #12: the distance to the mean is 3.0, but the hands are 2.0 (or 2.0 and 2.5) from the camera. A mean of two points cannot be farther than both. The numbers are inconsistent.
- CON-OBS #13, #14: same distance 3.0, and the cases give per-point states directly, which needs an injection API the contract does not define.

## Script output
```
== CON-CAM (image 1280x720, vfov 60) ==
1 d=4.0000 xc=0.0000 yc=-0.0000 pixel=(640.00, 360.00) in= True
2 d=4.0000 xc=1.0000 yc=-0.0000 pixel=(795.88, 360.00) in= True
3 d=5.0000 xc=1.0000 yc=1.0000 pixel=(764.71, 235.29) in= True
4 d=5.0000 xc=-1.0000 yc=0.0000 pixel=(515.29, 360.00) in= True
5 d=5.0000 xc=-0.0000 yc=0.0000 pixel=(640.00, 360.00) in= True
6 d=5.0000 xc=-0.0000 yc=0.0000 pixel=(640.00, 360.00) in= True
7 d=5.5801 xc=0.0000 yc=-0.3349 pixel=(640.00, 397.43) in= True
8 d=5.5801 xc=1.0000 yc=-0.3349 pixel=(751.74, 397.43) in= True
focal px 623.5382907247958
forward case7 (-0.0, 0.49999999999999994, -0.8660254037844387) up (0.0, 0.8660254037844387, 0.49999999999999994)
forward case8 ((-0.8660254037844387, 0.49999999999999994, -5.3028761936245346e-17), (6.123233995736766e-17, 0.0, -1.0), (0.49999999999999994, 0.8660254037844387, 3.0616169978683824e-17))
9 True
10 False
11 True
12 False
13 False

== CON-VIS states (independent slab test) ==
1 ('SEEN', None)
2 ('OUT_OF_FRAME', None)
3 ('SEEN', None)
4 ('OUT_OF_FRAME', None)
5 ('BLOCKED', 'cab')
6 ('SEEN', None)
7 ('BLOCKED', 'cab')
8 ('INSIDE', 'cab')
9 ('OUTSIDE_SHELL', None)
10 ('SEEN', None)
12-A ('OUT_OF_FRAME', None)
12-B ('SEEN', None)
13 ('BLOCKED', 'leaf')
14 ('SEEN', None)
15 ('SEEN', None)
16 ('BLOCKED', 'leaf')
17 ('BLOCKED', 'leaf')
18 ('SEEN', None)
19 ('SEEN', None)
20 ('BLOCKED', 'cab')
21 ('SEEN', None)
22 ('OUT_OF_FRAME', None)  23 ('SEEN', None)
distance A->(2,1,2) = 2.23606797749979

== CON-OBS geometry: subject S, camera A, cab ==
head A: ('SEEN', None) B: ('SEEN', None)
torso A: ('SEEN', None) B: ('SEEN', None)
L(1.9,0.5,2) A: ('BLOCKED', 'cab') B: ('SEEN', None)
R(2.1,0.5,2) A: ('BLOCKED', 'cab') B: ('SEEN', None)
Lseen(1.9,1.0,2) A: ('SEEN', None) B: ('SEEN', None)
Rseen(2.1,1.0,2) A: ('SEEN', None) B: ('SEEN', None)
case15 right ('OUT_OF_FRAME', None) left ('BLOCKED', 'cab')
case15 mean (2.0, 0.5, 1.2) dist 1.9209
case16 ('INSIDE', 'cab') ('INSIDE', 'cab') dist 1.7205

== CON-COV (shell 2x2.5x1, floor 0..2 x 0..1, screen x 1.0..1.1 h 1.5) ==
y=0.05 seen A=16 B=16 A|B=32 of 32
y=1.05 seen A=20 B=24 A|B=32 of 32

== CON-COV small rooms: shell (0,0,0)-(1,2.5,1), floor 0..1 x 0..1, no cameras ==
1x1 x [0.125, 0.375, 0.625, 0.875] z [0.125, 0.375, 0.625, 0.875] points 16
case12 x [0.125, 0.375, 0.625, 0.875] z [0.125, 0.375] points 8
case13 x [0.125] z [0.125, 0.375, 0.625, 0.875] points 4
case14 x [] z [0.125, 0.375, 0.625, 0.875] points 0
case6 box top 1.2 y 0.05 excludedSolid 4 total 12 area 0.75
case6 box top 1.2 y 1.05 excludedSolid 4 total 12 area 0.75
case7 box top 1.0 y 0.05 excludedSolid 4 total 12 area 0.75
case7 box top 1.0 y 1.05 excludedSolid 0 total 16 area 1.0
case9 holes 4
case10 holes 0
case21 summarise(1,3): pct 33.3333 -> 33.3, blind 66.6667 -> 66.7, area 0.1250 -> 0.13

== CON-PEEL ==
pivot (4.0, 2.220446049250313e-16, -3.464101615137755)
case2 a 19.25 pose ((5.14208189675063, 2.0, -0.19368131476129014), 19.25)
case3 pose ((5.297675305293313, 2.0, -0.2522425270032973), 22)
case4 a 21.999999486880466
case5 w 0.875 yaw 2.40625 pos (4.142760237093829, 2.0, -0.024210164345161267)
case6 pos at 150ms (3.5, 2.25, 0.5)
case20 yaw 358.75 normalised -1.25
case17 startPose ((5.297675305293313, 2.0, -0.2522425270032973), 22)
pivot 22 angle off axis 0.9999999999999002
pivot 23 angle off axis 1.1000000000000794

== CON-VIS pose ==
[(-1000, 0), (0, 0), (2000, 50.0), (2500, 62.5), (4000, 100.0), (8000, 50.0), (12000, 0), (13000, 0)]
case32 45.0

== CON-RUN tiny scene, S hands y=1.0 / 0.5 ==
y 1.0 ['SEEN', 'SEEN', 'SEEN', 'SEEN']
y 0.5 ['SEEN', 'SEEN', 'BLOCKED', 'BLOCKED']
S2 d to A: 0.04 0.04 0.040000000000000015
S2 states ['OUT_OF_FRAME', 'OUT_OF_FRAME', 'OUT_OF_FRAME', 'OUT_OF_FRAME']
```
