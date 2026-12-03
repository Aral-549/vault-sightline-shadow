# SPEC.md — Vault Sightline Shadow Console (v1 MVP)

> **Target:** Hackathon / College Project MVP (fast to build, 60 FPS live demo)
> **Hardware Target:** Standard laptop browser (no local GPU required) + pre-recorded H.264 CCTV clips
> **Core Inspiration & Reference:** [Sanjith0/Sentry4D-CV](https://github.com/Sanjith0/Sentry4D-CV) (adapted master clock & calibration) + Sightline Shadow blind-spot geometry

## 1. Product Thesis

Traditional 3D CCTV demos rebuild a room with generative AI and animate a glowing wireframe suspect. In high-security environments like bank vaults, server cages, or evidence rooms, inventing unseen pixels is a forensic liability—what matters is proving **where the cameras went blind** and **which physical rules broke**.

**Vault Sightline Shadow** turns ordinary pre-recorded CCTV feeds into a deterministic, right-click 3D spatial audit console. Every surface a camera actually sees at `currentTime` carries live projected video pixels; every surface blocked by a swung-open vault door, rolling cart, or shelf renders as a carved-out matte slate **blind-spot shadow volume** with a crimson perimeter contour.

### How v1 Differs from Sentry4D-CV

| Dimension | [Sentry4D-CV](https://github.com/Sanjith0/Sentry4D-CV) | Vault Sightline Shadow (v1 MVP) |
| --- | --- | --- |
| **Static room source** | Pre-captured Polycam LiDAR scan (`room.glb`) | Cloud-generated occlusion shell ([World Labs Marble](https://marble.worldlabs.ai/) or [VGGT](https://github.com/facebookresearch/vggt)) — no LiDAR required |
| **Subject reconstruction** | ~23–30 min CPU parametric avatar + SAM 2 per 21 s clip | Pre-computed CPU [RTMPose](https://github.com/open-mmlab/mmpose/tree/1.x/projects/rtmpose) JSON tracks driving neutral 3D mannequins at 60 FPS |
| **Unseen / occluded space** | Falls back to baked avatar texture or amber estimated trail | Hard matte-slate shadow volumes + non-human `UNOBSERVED` pin (zero hallucinated poses) |
| **Moving objects** | Reconstructed carried chair | Active shadow casters (swung vault door, rolling cart) that dynamically reshape blind spots |
| **Core capabilities** | Post-incident clip replay + LLM text report | 5 deterministic spatial modes: Right-Click Peel, Blind-Spot Guard, Spatial Policy, Human Sightlines, Camera Planner |

## 2. Functional Requirements (All 5 v1 Modes)

All five modes run on the **same Three.js scene, occlusion shell, and two-pass shadow-map engine**, toggled from the top mode bar without reloading assets.

### Mode 1: Right-Click 2D-to-3D Sightline Shadow Peel
* **Trigger:** Starts locked inside the active CCTV camera's exact calibrated pose and vertical FOV so the viewport matches a raw 2D security monitor. Right-clicking anywhere on the canvas (`contextmenu` prevented) triggers the peel.
* **Transition:** Pauses `currentTime`, smoothly interpolates the camera 18°–25° off-axis over `350 ms` (cubic ease-out), unlocks `OrbitControls`, and fades in floor meter-grid ticks and blind-spot contour edges.
* **Projection behavior:** Surfaces inside at least one camera's frustum and passing its depth shadow-map test display live `<video>` pixels (angle-weighted blend when multiple cameras overlap). Surfaces shadowed by all cameras render matte slate (`#1E242B`) with a 2 px crimson (`#C81E1E`) boundary outline.
* **Exit:** Pressing `Esc` or clicking **Return to CCTV** lerps back to the locked camera pose over `300 ms` and resumes playback.

### Mode 2: Live Blind-Spot Guard (Moving Occluder Alerts)
* **Dynamic shadow casters:** Articulated occluders (e.g., vault door hinge angle `0°–110°`, rolling cart `[x, z, yaw]`) update every frame from `occluders.json` bound to `currentTime`, re-rendering Pass 1 camera depth maps in real time.
* **Per-frame custody check:** For each active subject, sample 9 points on their 3D volume (feet, knees, waist, left/right hands at `y = 1.05 m`, head) against every camera's Pass 1 depth map.
* **Alert rule:** If **0 cameras** see the hand-height points for `>= 0.4 s`, emit a `BLIND_SPOT_GAP` event, stamp a crimson span on the timeline scrubber, and drop a vertical non-human pin inside the 3D shadow pocket at the exact entry coordinate.
* **Occluder attribution:** Tag the alert with whichever movable occluder raycast-intersected the camera-to-hand ray (e.g., `"Hands occluded by Vault Door A for 3.2 s"`).

### Mode 3: 3D Spatial Policy Engine (Two-Person Rule & Tailgating)
Deterministic geometric policy checks evaluated every timeline tick against `policy-zones.json` and `badge-events.json`—zero LLM guessing:
* **Two-Person Integrity (`TWO_PERSON_VIOLATION`):** Triggers if exactly `1` subject is inside a `restricted_vault` polygon for `>= 3.0 s` without a second subject within `4.0 m` (or inside the same zone).
* **Mantrap Tailgating (`TAILGATING_ALERT`):** Triggers if `>= 2` subjects cross the `mantrap_threshold` line within `4.0 s` of a single `badge_swipe` event.
* **Restricted Reach (`ZONE_REACH_ALERT`):** Triggers if a subject's hand-height keypoint enters a `deposit_box_face` bounding box while `0` other subjects have line-of-sight to that box.

### Mode 4: Human Sightline / Shoulder-Surfing Audit ("Who Saw the PIN?")
* **Trigger:** In 3D mode, click any tagged sensitive asset (`keypad`, `safe_dial`, `transfer_tray`, `terminal`) defined in `policy-zones.json`.
* **Mechanism:** Flips the shadow-map visibility test from CCTV mounts onto **each subject's live head pose** (`position + yaw/pitch` from `subject-tracks.json`, `65°` horizontal / `45°` vertical eye-level cone).
* **Visual output:** Projects translucent amber sightline cones from every person's head during the selected window (`±10 s` around the click). Any person whose unoccluded cone intersects the clicked asset is flagged `CLEAR_SIGHTLINE` with duration (e.g., `"Subject B had clear line-of-sight to Keypad 01 for 4.1 s"`); blocked subjects show where a wall, door, or another person broke their view.

### Mode 5: Interactive Camera-Coverage Planner
* **Trigger:** Toggle **Planner Mode** in the toolbar. Freezes incident playback and unlocks transform gizmos (`TransformControls`) on virtual ceiling camera mounts and door hinges.
* **Interactive controls:** Drag existing cameras along the ceiling plane, adjust yaw/pitch/FOV sliders, add/remove a virtual camera, or drag the vault door open from `0°` to `110°`.
* **Live coverage readout:** Evaluates a uniform `0.25 m` horizontal grid across the vault floor at both floor level (`y = 0.05 m`) and hand height (`y = 1.05 m`), displaying live **% Visible**, **% Mutual Blind Spot**, and **Uncovered Area (m²)** as the user drags cameras or swings the door.

## 3. System Architecture & Laptop-Only Constraints

To run smoothly on a normal laptop with **no local GPU**, heavy geometry creation and pose extraction happen once offline (cloud free tiers or CPU), while the browser app is a 100% static frontend.

### Offline One-Time Prep (Before Demo)
1. **Video transcoding (cross-browser scrubbing):** Convert raw CCTV or phone clips (especially iPhone HEVC, which fails in Firefox per [Sentry4D-CV](https://github.com/Sanjith0/Sentry4D-CV)) to fast-start H.264 MP4s with 1-second keyframes:
   ```bash
   ffmpeg -i raw_cam01.mov -c:v libx264 -pix_fmt yuv420p -g 30 -movflags +faststart -an public/videos/cam01.mp4
   ```
2. **Static occlusion shell:** Upload 1–4 empty-room CCTV stills to [World Labs Marble](https://marble.worldlabs.ai/) and export the collider/GLB mesh ([Marble export docs](https://docs.worldlabs.ai/marble/export/mesh)), or run [VGGT](https://github.com/facebookresearch/vggt) on a free cloud T4 notebook for multi-view metric point clouds. Decimate to `<= 30,000` triangles and strip decorative textures.
3. **Movable occluders:** Generate a vault door and rolling cart via [Tripo AI](https://www.tripo3d.ai/) (free tier includes 200 monthly credits, ~13 models per [Tripo Pricing](https://www.tripo3d.ai/pricing)) or build clean box/cylinder proxies in Blender/Three.js.
4. **Subject pose tracks (CPU-only):** Run `RTMPose-m` ([RTMPose](https://github.com/open-mmlab/mmpose/tree/1.x/projects/rtmpose), which reaches 90+ FPS on an Intel i7 CPU per the [RTMPose paper](https://www.alphaxiv.org/abs/2303.07399)) over each clip to extract 2D foot, hand, and head keypoints, project feet to `y = 0` using calibrated camera matrices, and save `public/data/subject-tracks.json`. For rapid hackathon testing, manual click annotation (ported from [Sentry4D-CV](https://github.com/Sanjith0/Sentry4D-CV)) can seed or override tracks directly in the browser.

### Browser Runtime Stack & Performance Budget
* **Frontend:** React 19 + TypeScript + Vite + Three.js (`@react-three/fiber` / `@react-three/drei`) + Zustand store.
* **Hosting:** Static deploy on Vercel / Netlify (zero backend server required).
* **Frame budget (integrated laptop GPU, 60 FPS target):**
  * Max `4` simultaneous CCTV feeds (`720p` H.264 `<video>` textures).
  * Pass 1 depth targets: `512×512` (laptop default) or `1024×1024` (high quality) `DepthTexture` per active camera, updated only when `currentTime` advances or a planner gizmo moves.
  * Video sync drift policy (adapted from [Sentry4D-CV](https://github.com/Sanjith0/Sentry4D-CV)): nudge `video.playbackRate` by `±8%` when drift exceeds `60 ms`; hard-seek only on explicit scrubs or drift `> 350 ms`.

## 4. Repository Structure

```text
vault-sightline-shadow/
├── public/
│   ├── assets/
│   │   ├── vault-shell.glb            # Static room occlusion shell (meters, Y-up, floor y=0)
│   │   ├── vault-door.glb             # Articulated safe door (pivot at hinge origin)
│   │   ├── rolling-cart.glb           # Movable cart occluder
│   │   └── neutral-mannequin.glb      # Low-poly rigged non-biometric subject mesh
│   ├── videos/
│   │   ├── cam01.mp4                  # H.264 fast-start CCTV clips
│   │   └── cam02.mp4
│   └── data/
│       ├── camera-poses.json          # Calibrated camera extrinsics + FOV
│       ├── camera-sync.json           # Master-clock time offsets per camera
│       ├── occluders.json             # Keyframed door hinge angles & cart poses
│       ├── subject-tracks.json        # Pre-computed RTMPose / annotated 3D tracks
│       ├── policy-zones.json          # Vault polygons, mantrap line, sensitive assets
│       └── badge-events.json          # Simulated or real access-control swipe logs
├── scripts/
│   └── extract_tracks_cpu.py          # Offline CPU RTMPose -> subject-tracks.json
├── src/
│   ├── store/
│   │   ├── useReplayStore.ts          # currentTime, playing, activeCam, activeMode, events
│   │   └── usePlannerStore.ts         # Virtual camera overrides, door angle override, coverage %
│   ├── clock/useMasterClock.ts        # Single rAF master clock + video drift controller
│   ├── calibration/CalibrateHUD.tsx   # Difference-blend CCTV overlay + JSON copy/save
│   ├── shaders/projectiveShadow.ts    # Pass 1 depth targets + Pass 2 projective video/void GLSL
│   ├── scene/
│   │   ├── VaultStage.tsx             # Static shell + dynamic occluders
│   │   ├── RightClickPeel.tsx         # 2D locked -> 350ms off-axis 3D orbit state machine
│   │   ├── SubjectLayer.tsx           # Neutral mannequin (observed) vs. crimson pin (unobserved)
│   │   ├── HumanSightlines.tsx        # Eye-level amber cone projection for Mode 4
│   │   └── CoveragePlanner.tsx        # TransformControls gizmos + floor/hand coverage grid
│   ├── engine/
│   │   ├── gapDetector.ts             # 9-point depth-buffer custody-gap evaluator
│   │   └── policyEngine.ts            # Two-person, tailgating, and restricted-reach rules
│   └── ui/
│       ├── ModeToolbar.tsx            # Monitor / Audit / Planner toggles + live metrics
│       ├── TimelineScrubber.tsx       # Master clock bar with red gap & policy event markers
│       └── AuditDrawer.tsx            # Clickable incident log + raw-frame proof modal + JSON export
└── SPEC.md
```

## 5. Data Contracts & JSON Schemas

### `camera-poses.json`
```json
{
  "cameras": [
    {
      "id": "cam1",
      "label": "CAM 01 — Vault NE",
      "videoUrl": "/videos/cam01.mp4",
      "position": [2.35, 2.75, -3.10],
      "yawDeg": -142.5,
      "pitchDeg": -24.0,
      "rollDeg": 0.0,
      "fovDeg": 62.0,
      "k1": -0.08
    }
  ]
}
```

### `occluders.json`
```json
{
  "occluders": [
    {
      "id": "vault_door_a",
      "label": "Vault Door A",
      "glbUrl": "/assets/vault-door.glb",
      "pivot": [-1.40, 0.0, 2.20],
      "keyframes": [
        { "t": 0.0, "rotYDeg": 0.0, "pos": [-1.40, 0.0, 2.20] },
        { "t": 6.5, "rotYDeg": 88.0, "pos": [-1.40, 0.0, 2.20] },
        { "t": 18.0, "rotYDeg": 88.0, "pos": [-1.40, 0.0, 2.20] }
      ]
    }
  ]
}
```

### `subject-tracks.json`
```json
{
  "subjects": [
    {
      "id": "subject_a",
      "label": "Subject A",
      "color": "#64748B",
      "frames": [
        {
          "t": 12.40,
          "floorPos": [-0.85, 0.0, 1.35],
          "headingDeg": 15.0,
          "headYawDeg": 22.0,
          "headPitchDeg": -8.0,
          "handsWorld": [[-0.68, 1.04, 1.48], [-1.01, 1.06, 1.44]],
          "sourceCameras": ["cam1"]
        }
      ]
    }
  ]
}
```

### `policy-zones.json` & `audit-events.json`
```json
{
  "zones": [
    { "id": "vault_core", "type": "restricted_vault", "polygonXZ": [[-2.4,-3.2],[2.4,-3.2],[2.4,2.2],[-2.4,2.2]] }
  ],
  "sensitiveAssets": [
    { "id": "keypad_01", "label": "Vault Keypad 01", "position": [-1.10, 1.32, 2.22], "normal": [0, 0, -1] }
  ],
  "events": [
    {
      "id": "evt_001",
      "type": "BLIND_SPOT_GAP",
      "startTime": 14.20,
      "endTime": 17.40,
      "subjectIds": ["subject_a"],
      "occluderId": "vault_door_a",
      "worldPin": [-1.18, 1.05, 1.65],
      "lastObservedCam": "cam1",
      "summary": "Subject A hands occluded by Vault Door A for 3.2 s"
    }
  ]
}
```

## 6. Core Rendering & Visibility Algorithms

### Projective Shadow Fragment Logic (Pass 2)
For every surface fragment at world position `P` with normal `N`:
1. Loop over active cameras `i = 0 .. numCams - 1`.
2. Project `P` into camera `i` clip space (`clip = uCamProjView[i] * vec4(P, 1.0)`), convert to NDC `[0, 1]` UV, and optionally apply radial lens warp (`k1`).
3. Reject if outside `[0, 1]` UV bounds or if `dot(N, normalize(camPos[i] - P)) < 0.15` (grazing backface rejection).
4. Compare fragment depth against `uShadowDepth[i]` using slope-scaled bias `max(0.004 * (1.0 - dot(N, L)), 0.0008)`.
5. Accumulate color from passing cameras weighted by viewing-direction alignment with the user's orbit camera.
6. If **total weight == 0** (shadowed by all cameras), output matte slate `#1E242B`. Sample 4 neighboring depth checks in screen space; if any neighbor is visible, blend a crisp `#C81E1E` crimson contour line.

### Unobserved Subject Rule (Zero Automation Bias)
* When `>= 1` camera passes the depth check for a subject's upper-body points, render `neutral-mannequin.glb` (with live projected video on visible limbs) and badge `OBSERVED`.
* The instant `0` cameras see the subject's upper body, **hide the mannequin** and render a translucent crimson vertical prism + floor pin labeled `UNOBSERVED (LAST SEEN CAM 01 · 14.2s)`. Never animate a walking human body inside a blind spot.

### Planner Coverage Grid (Mode 5)
* Pre-generate a `0.25 m × 0.25 m` point grid inside the room polygon at `y = 0.05 m` (floor) and `y = 1.05 m` (hand height).
* On camera drag or door-hinge change (throttled to `15 Hz` during drag), raycast each grid point against the static shell + current door mesh from every virtual camera.
* Update HUD readout: `Hand-Height Coverage: 84.2% · Mutual Blind Area: 3.1 m²`.

## 7. Privacy, Evidentiary & Security Guardrails

1. **Non-biometric by design:** No facial recognition, no gait biometric templates, and **no skin-tone or hair-color classification** (avoiding sensitive-attribute categorization under [EU AI Act Recital 16](https://ai-act-law.eu/recital/16/) and [Article 5(1)(g)](https://regumatrix.eu/compliance/biometric-ai)). Subjects are neutral dummies (`Subject A`, `Subject B`) or direct unedited pixel projections.
2. **Demonstrative aid, never replacement evidence:** Every audit event stores the exact `lastObservedCam` and raw timestamp so operators can open the original unedited 2D frame side-by-side, respecting forensic reproducibility principles ([SWGDE Digital Video Authentication](https://www.swgde.org/documents/published-complete-listing/23-v-001-best-practices-for-digital-video-authentication/)).
3. **Production on-prem upgrade path:** Document clearly in the repo README that cloud tools ([World Labs Marble](https://marble.worldlabs.ai/), [Tripo AI](https://www.tripo3d.ai/)) are strictly for non-sensitive hackathon/demo rooms; real vault deployments must run 100% air-gapped on-premise (LiDAR/CAD shell + self-hosted [RTMPose](https://github.com/open-mmlab/mmpose/tree/1.x/projects/rtmpose)) and encrypt the 3D blind-spot map as restricted site-security data.

## 8. Build Milestones & 90-Second Demo Script

### Fast Build Schedule
| Cut | Timeline | What to Ship |
| --- | --- | --- |
| **48-Hour Hackathon Cut** | 2 days | 2-camera room shell (Marble) + 1 articulated vault door (Tripo) + projective shadow shader + Right-Click Peel + Blind-Spot Guard + Two-Person alert + Human Sightline click on 1 keypad + draggable camera planner on pre-baked JSON tracks |
| **2-Week College Project Cut** | 14 days | Adds full in-app difference-blend calibration HUD, CPU `extract_tracks_cpu.py` RTMPose pipeline, radial `k1` lens undistortion, tailgating + badge-log timeline lane, and downloadable JSON/PDF audit report |

### 90-Second Live Demo Flow
1. **0:00–0:15 (The Hook):** Open on what looks like a plain 2D vault CCTV monitor as `Subject A` walks in and swings the heavy steel door open.
2. **0:15–0:35 (Right-Click Peel + Blind-Spot Guard):** Right-click the video. Playback freezes and peels smoothly into 3D, revealing live projected footage on visible walls and a sharp crimson blind-spot pocket behind the open door—with an `UNOBSERVED` pin where `Subject A`'s hands vanished for `3.2 s`.
3. **0:35–0:55 (Spatial Policy + Human Sightlines):** Scrub forward as `Subject B` tailgates through the mantrap (`TAILGATING_ALERT` fires). Click `Vault Keypad 01` to project amber eye-level cones from both heads, proving `Subject B` had a clear `4.1 s` shoulder-surfing view of the PIN.
4. **0:55–1:30 (Camera-Coverage Planner):** Toggle **Planner Mode**, drag a virtual third camera onto the opposite ceiling corner, and watch the crimson blind pocket behind the open vault door collapse as hand-height coverage jumps from `76%` to `96%`.

## 9. References

1. [Sanjith0/Sentry4D-CV](https://github.com/Sanjith0/Sentry4D-CV) — Reference React/Three.js replay clock, camera calibration overlay, projective texturing, and evidence-state architecture.
2. [World Labs Marble](https://marble.worldlabs.ai/) & [Marble Mesh Export Docs](https://docs.worldlabs.ai/marble/export/mesh) — Cloud 3D room/world generation with collider/GLB mesh exports.
3. [facebookresearch/vggt](https://github.com/facebookresearch/vggt) — Feed-forward multi-view 3D reconstruction for sparse fixed camera angles.
4. [Tripo AI](https://www.tripo3d.ai/) & [Tripo Pricing](https://www.tripo3d.ai/pricing) — Hosted image-to-3D prop generation for articulated occluders.
5. [OpenMMLab RTMPose](https://github.com/open-mmlab/mmpose/tree/1.x/projects/rtmpose) & [RTMPose Paper](https://www.alphaxiv.org/abs/2303.07399) — Real-time CPU/GPU pose estimation (90+ FPS on CPU) for offline or live subject tracks.
6. [SWGDE Best Practices for Digital Video Authentication](https://www.swgde.org/documents/published-complete-listing/23-v-001-best-practices-for-digital-video-authentication/) — Forensic reproducibility standards for video evidence.
7. [EU AI Act Service Desk — Biometrics](https://ai-act-service-desk.ec.europa.eu/en/biometrics) & [Recital 16](https://ai-act-law.eu/recital/16/) — Non-biometric tracking boundaries and biometric categorization rules.
