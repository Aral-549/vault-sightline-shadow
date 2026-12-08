"""Lightweight local HTTP ingest server for uploading/processing room & CCTV videos directly from the browser UI.

Run with gpu-env310:
  /home/h3r0-k1ll3r/Downloads/Kiroween/gpu-env310/bin/python scripts/ingest_server.py
"""
from __future__ import annotations

import cgi
import json
import os
import re
import threading
import uuid
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from typing import Any

from ingest_cctv import ingest_cctv
from ingest_lidar import ingest_lidar
from ingest_room import ingest_room

REPO = os.path.abspath(os.path.join(os.path.dirname(os.path.abspath(__file__)), ".."))
SCENES_DIR = os.path.join(REPO, "app", "public", "scenes")
UPLOADS_DIR = os.path.join(REPO, "room-scan", "work", "uploads")
JOBS: dict[str, dict[str, Any]] = {}
JOBS_LOCK = threading.Lock()


def _safe_name(raw: str) -> str:
    clean = re.sub(r"[^A-Za-z0-9_-]+", "_", raw.strip()).strip("_")
    return clean[:48] or f"scene_{uuid.uuid4().hex[:6]}"


def _run_job(job_id: str, fn) -> None:
    try:
        res = fn()
        with JOBS_LOCK:
            JOBS[job_id]["status"] = "done"
            JOBS[job_id]["result"] = res
    except Exception as exc:
        with JOBS_LOCK:
            JOBS[job_id]["status"] = "error"
            JOBS[job_id]["error"] = str(exc)


class IngestHandler(BaseHTTPRequestHandler):
    def _send(self, code: int, body: Any) -> None:
        raw = json.dumps(body).encode("utf-8")
        self.send_response(code)
        self.send_header("Content-Type", "application/json")
        self.send_header("Content-Length", str(len(raw)))
        self.send_header("Access-Control-Allow-Origin", "*")
        self.send_header("Access-Control-Allow-Methods", "GET, POST, OPTIONS")
        self.send_header("Access-Control-Allow-Headers", "Content-Type")
        self.end_headers()
        self.wfile.write(raw)

    def do_OPTIONS(self) -> None:  # noqa: N802
        self._send(200, {"ok": True})

    def do_GET(self) -> None:  # noqa: N802
        if self.path == "/health":
            import torch

            self._send(200, {"ok": True, "cuda": torch.cuda.is_available()})
            return
        if self.path == "/scenes":
            idx = os.path.join(SCENES_DIR, "index.json")
            data = json.load(open(idx, encoding="utf-8")) if os.path.isfile(idx) else []
            self._send(200, {"scenes": data})
            return
        if self.path.startswith("/jobs/"):
            jid = self.path.split("/jobs/", 1)[1]
            with JOBS_LOCK:
                job = JOBS.get(jid)
            if not job:
                self._send(404, {"error": "job not found"})
                return
            out = dict(job)
            log_file = out.get("logFile")
            if log_file and os.path.isfile(log_file):
                lines = [l.strip() for l in open(log_file, encoding="utf-8") if l.strip()]
                out["stages"] = [json.loads(l) for l in lines[-12:]]
            self._send(200, out)
            return
        self._send(404, {"error": "not found"})

    def _read_upload_or_path(self) -> tuple[dict[str, str], str]:
        ctype = self.headers.get("Content-Type", "")
        if "multipart/form-data" in ctype:
            form = cgi.FieldStorage(
                fp=self.rfile,
                headers=self.headers,
                environ={"REQUEST_METHOD": "POST", "CONTENT_TYPE": ctype},
            )
            fields = {k: form.getvalue(k) for k in form.keys() if k != "file" and isinstance(form.getvalue(k), str)}
            if "file" in form and getattr(form["file"], "file", None):
                os.makedirs(UPLOADS_DIR, exist_ok=True)
                raw_name = os.path.basename(form["file"].filename or "upload.bin")
                fname = re.sub(r"[^A-Za-z0-9._-]+", "_", raw_name).strip("._") or "upload.bin"
                dest = os.path.join(UPLOADS_DIR, f"{uuid.uuid4().hex[:8]}_{fname}")
                with open(dest, "wb") as out:
                    out.write(form["file"].file.read())
                return fields, dest
            return fields, str(fields.get("scanPath") or fields.get("videoPath", ""))
        length = int(self.headers.get("Content-Length", "0"))
        payload = json.loads(self.rfile.read(length) or "{}")
        return {k: str(v) for k, v in payload.items()}, str(payload.get("scanPath") or payload.get("videoPath", ""))

    def do_POST(self) -> None:  # noqa: N802
        if self.path == "/ingest-lidar":
            fields, scan_path = self._read_upload_or_path()
            ext = os.path.splitext(scan_path)[1].lower()
            if ext not in {".glb", ".gltf", ".obj", ".ply"}:
                self._send(400, {"error": f"unsupported 3D scan extension '{ext}' (expected .glb, .gltf, .obj, .ply)"})
                return
            if not scan_path or not os.path.isfile(scan_path):
                self._send(400, {"error": f"3D scan file missing: {scan_path}"})
                return
            try:
                scale = float(fields.get("scale", "1.0"))
            except ValueError:
                self._send(400, {"error": "invalid numeric scale"})
                return
            if scale <= 0 or scale > 1000:
                self._send(400, {"error": "scale must be in (0, 1000]"})
                return
            name = _safe_name(fields.get("name", os.path.splitext(os.path.basename(scan_path))[0]))
            jid = uuid.uuid4().hex[:10]
            log_file = os.path.join(SCENES_DIR, name, "ingest_stages.jsonl")
            with JOBS_LOCK:
                JOBS[jid] = {"id": jid, "kind": "lidar", "name": name, "status": "running", "logFile": log_file}
            threading.Thread(
                target=_run_job,
                args=(jid, lambda: ingest_lidar(scan=scan_path, name=name, scale=scale, scenes_dir=SCENES_DIR)),
                daemon=True,
            ).start()
            self._send(202, {"jobId": jid, "name": name})
            return

        if self.path == "/ingest-room":
            fields, video_path = self._read_upload_or_path()
            if not video_path or not os.path.isfile(video_path):
                self._send(400, {"error": f"video file missing: {video_path}"})
                return
            try:
                frames = int(fields.get("frames", "30"))
                cam_h = float(fields.get("camHeight", "1.35"))
            except ValueError:
                self._send(400, {"error": "invalid frames or camHeight parameter"})
                return
            name = _safe_name(fields.get("name", os.path.splitext(os.path.basename(video_path))[0]))
            jid = uuid.uuid4().hex[:10]
            log_file = os.path.join(SCENES_DIR, name, "ingest_stages.jsonl")
            with JOBS_LOCK:
                JOBS[jid] = {"id": jid, "kind": "room", "name": name, "status": "running", "logFile": log_file}
            threading.Thread(
                target=_run_job,
                args=(jid, lambda: ingest_room(video=video_path, name=name, frames=frames, cam_height=cam_h, scenes_dir=SCENES_DIR)),
                daemon=True,
            ).start()
            self._send(202, {"jobId": jid, "name": name})
            return

        if self.path == "/ingest-cctv":
            fields, video_path = self._read_upload_or_path()
            scene = _safe_name(fields.get("scene", ""))
            cam_id = fields.get("camId", "cam1")
            scene_dir = os.path.abspath(os.path.join(SCENES_DIR, scene))
            if not scene_dir.startswith(os.path.abspath(SCENES_DIR) + os.sep):
                self._send(400, {"error": "invalid scene path"})
                return
            if not video_path or not os.path.isfile(video_path):
                self._send(400, {"error": f"video file missing: {video_path}"})
                return
            if not os.path.isdir(scene_dir):
                self._send(400, {"error": f"scene missing: {scene}"})
                return
            jid = uuid.uuid4().hex[:10]
            log_file = os.path.join(scene_dir, "cctv_stages.jsonl")
            with JOBS_LOCK:
                JOBS[jid] = {"id": jid, "kind": "cctv", "name": scene, "status": "running", "logFile": log_file}
            threading.Thread(
                target=_run_job,
                args=(jid, lambda: ingest_cctv(video=video_path, scene_dir=scene_dir, cam_id=cam_id)),
                daemon=True,
            ).start()
            self._send(202, {"jobId": jid, "name": scene})
            return

        self._send(404, {"error": "not found"})


if __name__ == "__main__":
    srv = ThreadingHTTPServer(("127.0.0.1", 4174), IngestHandler)
    print("Ingest server listening on http://127.0.0.1:4174", flush=True)
    srv.serve_forever()
