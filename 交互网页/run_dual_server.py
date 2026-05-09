import json
import os
import threading
import time
import urllib.parse
from datetime import datetime, timezone
from http import HTTPStatus
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path


WORKSPACE_DIR = Path(__file__).resolve().parent
DATA_PATH = WORKSPACE_DIR / "submissions.json"
STUDENT_PORT = 8001
TEACHER_PORT = 8002
HOST = "0.0.0.0"


def utc_now_iso() -> str:
    return datetime.now(timezone.utc).isoformat()


class SubmissionStore:
    def __init__(self, path: Path):
        self.path = path
        self._lock = threading.Lock()

    def _read_all(self):
        if not self.path.exists():
            return []
        try:
            with self.path.open("r", encoding="utf-8") as f:
                data = json.load(f)
            if isinstance(data, list):
                return data
            return []
        except Exception:
            return []

    def _write_all(self, items):
        tmp_path = self.path.with_suffix(".json.tmp")
        with tmp_path.open("w", encoding="utf-8") as f:
            json.dump(items, f, ensure_ascii=False, indent=2)
        os.replace(tmp_path, self.path)

    def create(self, group_name: str, settings: dict):
        with self._lock:
            items = self._read_all()
            submission_id = f"{int(time.time() * 1000)}-{os.urandom(3).hex()}"
            record = {
                "id": submission_id,
                "group_name": group_name,
                "created_at": utc_now_iso(),
                "settings": settings,
            }
            items.append(record)
            self._write_all(items)
        return record

    def list(self):
        with self._lock:
            items = self._read_all()
        items.sort(key=lambda x: x.get("created_at", ""), reverse=True)
        return items

    def get(self, submission_id: str):
        with self._lock:
            items = self._read_all()
        for item in items:
            if item.get("id") == submission_id:
                return item
        return None


STORE = SubmissionStore(DATA_PATH)


def guess_type(path: str) -> str:
    if path.endswith(".html"):
        return "text/html; charset=utf-8"
    if path.endswith(".css"):
        return "text/css; charset=utf-8"
    if path.endswith(".js"):
        return "application/javascript; charset=utf-8"
    if path.endswith(".jpg") or path.endswith(".jpeg"):
        return "image/jpeg"
    if path.endswith(".png"):
        return "image/png"
    if path.endswith(".svg"):
        return "image/svg+xml"
    if path.endswith(".json"):
        return "application/json; charset=utf-8"
    return "application/octet-stream"


class AppHandler(BaseHTTPRequestHandler):
    server_version = "DualServer/1.0"

    def _send_json(self, status: int, payload):
        data = json.dumps(payload, ensure_ascii=False).encode("utf-8")
        self.send_response(status)
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Content-Length", str(len(data)))
        self.send_header("Cache-Control", "no-store")
        self.end_headers()
        self.wfile.write(data)

    def _read_json_body(self):
        length = int(self.headers.get("Content-Length", "0") or "0")
        if length <= 0:
            return None
        raw = self.rfile.read(length)
        try:
            return json.loads(raw.decode("utf-8"))
        except Exception:
            return None

    def _serve_file(self, filepath: Path):
        if not filepath.exists() or not filepath.is_file():
            self.send_error(HTTPStatus.NOT_FOUND, "File not found")
            return
        data = filepath.read_bytes()
        self.send_response(HTTPStatus.OK)
        self.send_header("Content-Type", guess_type(filepath.name))
        self.send_header("Content-Length", str(len(data)))
        self.send_header("Cache-Control", "no-store")
        self.end_headers()
        self.wfile.write(data)

    def _serve_static(self):
        parsed = urllib.parse.urlparse(self.path)
        path = parsed.path
        if path == "/":
            index_file = getattr(self.server, "index_file", "index.html")
            return self._serve_file(WORKSPACE_DIR / index_file)

        safe_path = path.lstrip("/")
        safe_path = safe_path.replace("..", "")
        return self._serve_file(WORKSPACE_DIR / safe_path)

    def _handle_api_get(self):
        parsed = urllib.parse.urlparse(self.path)
        parts = parsed.path.strip("/").split("/")
        # /api/submissions or /api/submissions/<id>
        if len(parts) == 2:
            items = STORE.list()
            student_port = getattr(self.server, "student_port", STUDENT_PORT)
            payload_items = []
            for item in items:
                payload_items.append(
                    {
                        "id": item.get("id"),
                        "group_name": item.get("group_name"),
                        "created_at": item.get("created_at"),
                        "viewer_path": f"/?submission={urllib.parse.quote(item.get('id',''))}&readonly=1",
                    }
                )
            return self._send_json(HTTPStatus.OK, {"items": payload_items, "student_port": student_port})

        if len(parts) == 3:
            submission_id = parts[2]
            item = STORE.get(submission_id)
            if not item:
                return self._send_json(HTTPStatus.NOT_FOUND, {"error": "not_found"})
            return self._send_json(HTTPStatus.OK, item)

        return self._send_json(HTTPStatus.NOT_FOUND, {"error": "invalid_api"})

    def _handle_api_post(self):
        body = self._read_json_body()
        if not body:
            return self._send_json(HTTPStatus.BAD_REQUEST, {"error": "invalid_json"})

        group_name = str(body.get("group_name", "")).strip()
        settings = body.get("settings") if isinstance(body.get("settings"), dict) else {}
        if not group_name:
            return self._send_json(HTTPStatus.BAD_REQUEST, {"error": "missing_group_name"})

        record = STORE.create(group_name, settings)
        viewer_path = f"/?submission={urllib.parse.quote(record.get('id',''))}&readonly=1"
        return self._send_json(HTTPStatus.OK, {"id": record.get("id"), "viewer_path": viewer_path})

    def do_GET(self):
        if self.path.startswith("/api/submissions"):
            return self._handle_api_get()
        return self._serve_static()

    def do_POST(self):
        if self.path.startswith("/api/submissions"):
            return self._handle_api_post()
        return self._send_json(HTTPStatus.NOT_FOUND, {"error": "not_found"})

    def log_message(self, fmt, *args):
        # 精简日志
        return


def start_server(port: int, index_file: str, student_port: int, teacher_port: int):
    httpd = ThreadingHTTPServer((HOST, port), AppHandler)
    httpd.index_file = index_file
    httpd.student_port = student_port
    httpd.teacher_port = teacher_port
    httpd.serve_forever()


def main():
    threads = []
    threads.append(
        threading.Thread(
            target=start_server,
            args=(STUDENT_PORT, "index.html", STUDENT_PORT, TEACHER_PORT),
            daemon=True,
        )
    )
    threads.append(
        threading.Thread(
            target=start_server,
            args=(TEACHER_PORT, "teacher.html", STUDENT_PORT, TEACHER_PORT),
            daemon=True,
        )
    )

    for t in threads:
        t.start()

    print(f"学生端：http://localhost:{STUDENT_PORT}/")
    print(f"教师端：http://localhost:{TEACHER_PORT}/")
    print("按 Ctrl+C 结束。")

    try:
        while True:
            time.sleep(1)
    except KeyboardInterrupt:
        pass


if __name__ == "__main__":
    main()
