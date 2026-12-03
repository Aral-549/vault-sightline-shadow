# Project Context: Vault Sightline Shadow (CCTV-to-3D Console)

> **Updated:** 2026-12-03 · **Target:** Kiroween 2026 Hackathon (Frankenstein category) / College MVP
> **Tagline:** *"The vault has ghosts. We make them visible."*

## 1. Core Idea & Evolution

Started from the goal of building a *Detroit: Become Human*–style 3D room from CCTV footage—where you right-click a flat 2D security feed to peel into a playable 3D moment—applied to **high-security vaults** and inspired by [Sanjith0/Sentry4D-CV](https://github.com/Sanjith0/Sentry4D-CV).

Using the [mankidev/antialgorithm](https://github.com/mankidev/antialgorithm) creative steering approach, we moved away from the generic "neon-cyan generative room + glowing wireframe suspect" default and locked onto **Sightline Shadow**:

* **What it shows:** Every surface a CCTV camera actually sees at `currentTime` carries live projected video pixels; every surface blocked by a swung-open vault door, rolling cart, or wall turns into a carved-out matte-slate blind-spot shadow pocket with a crimson perimeter contour.
* **Zero hallucinated geometry or poses:** Unseen corners stay explicit shadow voids. When a subject is observed by `>= 1` camera at DORI Observe quality (`>= 62.5 px/m`), a neutral non-biometric mannequin renders; the instant `0` cameras see their upper body, the mannequin hides and is replaced by a non-human crimson `UNOBSERVED` pin so investigators never mistake an estimate for camera-verified fact.

## 2. Reference Architecture: Sentry4D-CV

Reference repository: [Sanjith0/Sentry4D-CV](https://github.com/Sanjith0/Sentry4D-CV)

* **How Sentry4D-CV works:** Uses a pre-captured Polycam LiDAR scan (`room.glb`) for the room and runs a ~23–30 min CPU pipeline (SAM 2 + 2D keypoints + parametric body + chair) to reconstruct moving subjects from 4 calibrated, audio-synced CCTV feeds.
* **What we reuse/adapt:** Deterministic `useMasterClock`, difference-blend camera calibration concepts, projective video texturing, and strict separation of `OBSERVED` vs. `ESTIMATED`/`OCCLUDED` evidence states.
* **What we replace for real-time / 3-day hackathon speed:** Procedural box geometry (`room.json` + box door/cart) or cloud shells ([World Labs Marble](https://marble.worldlabs.ai/), [Tripo AI](https://www.tripo3d.ai/), [VGGT](https://github.com/facebookresearch/vggt)), two-pass WebGL shadow-map shaders at 60 FPS on a normal laptop, and real-time or pre-baked [RTMPose](https://github.com/open-mmlab/mmpose/tree/1.x/projects/rtmpose) / scripted `scenario.json` tracks.

## 3. Five Differentiating Modes

1. **Right-Click 2D-to-3D Sightline Shadow Peel (MUST):** Opens locked to `CAM 01`; right-click freezes playback and eases ~22° off-axis over `350 ms` (or instant cut in reduced-motion mode) into free-orbit 3D with live projected video and crimson-edged blind-spot pockets.
2. **Live Blind-Spot Guard + Time Uncertainty (MUST):** Dynamic occluders (swung vault door, rolling cart) cast real-time shadow pockets; CPU raycasting checks 9 body points (skipping self capsule) against DORI pixel-density (`>= 62.5 px/m`) and `FPS: 30 / 5` temporal quantization, computing `uncertaintyMs`, **Honesty Score %**, and **Trust Floor** colors.
3. **3D Spatial Policy Engine (SHOULD — Two-Person Rule):** Deterministic geometric check firing `TWO_PERSON_VIOLATION` when 1 subject is alone in `vault_core` for `>= 3.0 s` (no LLM guessing).
4. **Human Sightline / Shoulder-Surfing Audit (STRETCH):** Flips shadow-map cones onto each subject's head pose to show who had clear line-of-sight to a keypad or safe dial.
5. **Interactive Camera-Coverage Planner (MUST):** Drag virtual cameras across the ceiling, toggle a virtual 3rd camera (`CAM 03`), and swing the vault door slider (`0°–110°`) to watch hand-height coverage % and mutual blind area (`m²`) update live.

## 4. Industry Limits & Legal/Privacy Guardrails

* **Camera physics ([IEC 62676-4 DORI](https://www.cctvdesigntool.com/blog/dori-standard-cctv) / [Axis guide](https://www.axis.com/dam/public/53/47/fd/pixel-density-en-US-364241.pdf)):** Identification needs `250 px/m`, recognition `125 px/m`, observation `62.5 px/m`, detection `25 px/m`. Standard 4 MP wide-angle cameras lose identification density past ~5 m.
* **Air-gapped on-prem requirement:** Regulated vaults cannot send live footage to cloud 3D APIs; production deployments must run self-hosted on-premise and treat the 3D blind-spot map itself as sensitive site-security data.
* **Forensic admissibility ([SWGDE](https://www.swgde.org/documents/published-complete-listing/23-v-001-best-practices-for-digital-video-authentication/)):** The 3D view is a demonstrative aid only—never a replacement for raw, SHA-256 verified video frames (hence the **Raw Frame Proof** modal and SHA-256 hashes in the HUD and JSON export).
* **Privacy & EU AI Act ([Biometrics Service Desk](https://ai-act-service-desk.ec.europa.eu/en/biometrics), [Recital 16](https://ai-act-law.eu/recital/16/), [UK ICO](https://ico.org.uk/for-organisations/uk-gdpr-guidance-and-resources/personal-information-what-is-it/what-is-personal-data/can-we-identify-an-individual-indirectly/)):** No facial recognition, no gait templates, and **no skin-tone or hair-color matching** (which edges into sensitive-attribute categorization). Use neutral uniform dummies (`Subject A`, `Subject B`), note that timestamped vault tracks remain pseudonymized personal data if linkable to badge logs, and never place a human-looking dummy inside an unobserved blind spot.

## 5. Usable CCTV Footage Sources

* **[EPFL CVLAB — Laboratory](https://www.epfl.ch/labs/cvlab/data/data-pom-index-php/):** 4 indoor cameras in one room (~2 m high), 4–6 consented lab members, 25 fps MPEG-4, includes Tsai calibration XMLs & floor-grid ground truth.
* **[EPFL-RLC Multi-Camera](https://www.epfl.ch/labs/cvlab/data/data-rlc/):** 3 overlapping indoor cameras, 8,000 synced frames (480×270, 1.1 GB ZIP), Tsai calibration + JSON ground truth.
* **[WILDTRACK (EPFL)](https://www.epfl.ch/labs/cvlab/data/data-wildtrack/):** 7 overlapping 1080p cameras (10 fps extracted, undistorted), outdoor ETH Zurich plaza.
* **[Pexels Indoor Security Videos](https://www.pexels.com/search/videos/indoor%20security%20camera/?page=20):** Royalty-free single-camera stock clips safe for public demos.
* **Fastest hackathon path:** Keep the **synthetic CCTV recorder** (`scenario.json` + `ground-truth.json`) as the primary demo preset so poses and ground truth are exact by construction.

## 6. Files Included in This Bundle

* `cctv-3d-vault-context.md` — Full conversation context and decisions (this file).
* `SPEC.md` — Complete technical specification including the Kiroween 2026 3-day scope lock, `.kiro/` structure, JSON schemas, acceptance tests, and non-goals.
* `vault-sightline-shadow.html` — Self-contained interactive Three.js browser prototype of the 3-day MUST cut.
* `vault-sightline-shadow-plan.html` — Designed HTML architectural brief and 4-sprint build plan.
* `diagrams/` — Isometric vault Sightline Shadow cutaway and dual-camera mutual blind-spot schematic PNGs.