# data/scene

Room shell for Vault Sightline Shadow. Everything is raycast against `room-shell.json` (boxes). The point cloud is only for looks.
Rebuild: `python data/scene/build_room_shell.py` (reads `room-scan/points.bin`, writes `room-shell.json` and `preview.png`).

## Frame

- Units: metres. Three.js right-handed, **+Y up**, floor at **y = 0**.
- Room corner is the origin. X runs 0 to 2.67, Z runs 0 to 3.17, ceiling at y = 2.7.
- In `preview.png` (top-down) X goes right and Z goes down. The door wall is z = 0 (top of the picture).
- Yaw: rotation about +Y, counter-clockwise seen from above (same as three.js `rotation.y`). Yaw 0 looks along -Z.
  Forward vector = (-sin yaw * cos pitch, sin pitch, -cos yaw * cos pitch). Pitch below 0 looks down. `fovDeg` is vertical, aspect 16:9.
- Positive `rotYDeg` on the wardrobe door turns the leaf from +x towards -z (into the room).

## Point cloud to scene

`scene = scale * R * p + translation` with scale 1, R = identity, translation (0.62, 0.03, 1.62).
So the cloud is only shifted: floor lifted by 0.03 m, room corner moved to the origin.
**90.0%** of the 427,491 points fall inside the shell (96.0% with 5 cm slack below the floor).

## Scale (guessed, +/-20%)

The door-frame rule could not be used: the cloud stops at about 1.4 m, so the door top was never scanned.
Scale stays at the scan's own guess (phone 1.5 m up). Bed top about 0.3 to 0.5 m and chair 0.9 m look plausible.
Fix it once with a measured object, then change `S` in the build script.

## Contents of room-shell.json

`pointsTransform`, `shell` (box room and `doorOpening`), `furniture` (axis-aligned boxes: bed_a, bed_b, wardrobe, desk, chair),
`occluders` (wardrobe door, pivot plus keyframes like `occluders.json` in spec.md), `cameras` (like `camera-poses.json`, plus `resolution`),
`walkableFloor` (outer rectangle with rectangular holes), `coverageCheck`, `guessed`.

## Cameras and the blind spot

Two ceiling mounts at 2.6 m: cam1 near the door corner, cam2 in the far corner, both 50 degrees vertical, 1280x720.
Coverage on the walkable floor with the wardrobe door open 100 degrees: feet height 100%, hand height (1.05 m) 92.8%.
The 7% blind patch at hand height is by the east end of the door wall (around x 2.1 to 2.4, z 0.2 to 0.6). It comes from the cameras' field of view, not from a proxy.
A pocket hidden behind a proxy was not found with these mounts. Do not claim one.

## Guessed (not measured)

Scale, ceiling height, door position and size, right wall position (thin points), furniture sizes and heights above 0.5 m,
camera mounts and aim, wardrobe door size and keyframe times.
