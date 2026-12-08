# SPEC v2 (ADHD Edition) — Pre-LiDAR + CCTV Reconstruction Console

## 1. The Rule (No Made-Up Rooms)
- **Environment = Mandatory Pre-Made 3D Scan** (`.glb` / `.obj` / `.ply`, e.g. Polycam LiDAR or EgoBody `scene_mesh`).
- **People = Real Video or Real Mocap** (static CCTV `.mp4` via Keypoint-RCNN, or paired EgoBody 2-person SMPL).
- **Unseen = Never Invented** (occluded parts/people disappear; red pin marks last seen spot).

---

## 2. Pipeline (Input -> Output)

```text
[1] Pre-Made LiDAR Scan (.glb / .obj)
        │
        ├──► scripts/ingest_lidar.py
        │       • Applies node matrix, aligns floor y=0, min corner (0,0,0)
        │       • Keeps REAL metric scale (basis: LIDAR_SCAN, factor: 1.0)
        │       • Extracts occlusion AABB clusters directly from mesh triangles
        │       • Outputs: scenes/<name>/{scene.glb, room-shell.json, preview.png}
        │
[2] People Source (pick A or B)
        ├── A) Static CCTV Video (.mp4) ──► scripts/ingest_cctv.py ──► scenario.json
        └── B) EgoBody Recording        ──► scripts/ingest_egobody.py ──► scene.glb + room-shell.json + scenario.json
                                                    │
[3] Detroit 3D Browser Console ◄────────────────────┘
```

---

## 3. Console UX (Clean, Zero Clutter)

| Control | What it does |
|---|---|
| **3D Room** | Renders real textured LiDAR mesh (`scene.glb`) — no fake boxes, no dot clutter |
| **People** | Detroit dotted/Fresnel transparent silhouettes (missing hands/head clipped honestly) |
| **Right-click** | Freezes time + peels 3D (`CON-PEEL`); scrub timeline while frozen |
| **WASD + Shift** | Walks the dotted **Probe Dummy** around LiDAR furniture (amber = blind spot, teal = seen) |
| **POV Selector** | Jump into `Probe Dummy`, `Subject A`, or `Subject B` eyes + live sightline rays (`CON-HUMAN`) |
| **Clean HUD** | Compact top bar + slim timeline + live chip; notes hidden behind `?` button |

---

## 4. Included Ready-to-Run Inputs (`../video/`)
1. **Polycam Apartment LiDAR + Mixkit Security Clip:**
   - `../video/apartment_lidar_scan_with_polycam.glb` (17.5 MB LiDAR apartment)
   - `../video/mixkit-two-thieves-recorded-on-a-security-camera-31372-full-hd.mp4` (2 thieves, 21s)
2. **EgoBody Paired LiDAR + Fixed Cameras + 2 Real People:**
   - `../video/egobody/` (`scene_mesh.zip`, `calibrations.zip`, `kinect_cam_params.zip`, `transf_matrices_all_seqs.pkl`, `smpl_*_val.zip`)
