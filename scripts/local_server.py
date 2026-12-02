#!/usr/bin/env python3
"""
Local Static + Agent Execution HTTP Server for PHONG VŨ // ACCY CHECKPRICE & SPEC EVALUATOR.
Serves `Web_checkprice/public/` at http://localhost:8081 and exposes:
  - GET  /api/scan-status          : Checks local price scouts & PKKN deepsearch scripts
  - POST /api/scan-prices          : Runs `scrape_tgdd_ocgn.py` (or `?cat=loa` -> `scrape_loa.py`)
  - POST /api/refresh-pkkn-specs   : Runs `build_pkkn_specs.py` (deepsearches NH11-01-04 specs)
  - POST /api/save-price-compare   : Persists parsed `so_sanh_gia.xlsx` JSON & refreshes Excel export
  - GET  /api/download-template    : Downloads `update data/so_sanh_gia.xlsx`
"""

import http.server
import json
import subprocess
import sys
import threading
import urllib.parse
from pathlib import Path

BASE_DIR = Path(__file__).resolve().parent.parent          # .../Website/Web_checkprice
WORKSPACE_ROOT = BASE_DIR.parent                           # .../Website
PUBLIC_DIR = BASE_DIR / "public"
UPDATE_DATA_DIR = WORKSPACE_ROOT / "update data"
SCRAPER_OCGN = BASE_DIR / "scripts" / "scrape_tgdd_ocgn.py"
SCRAPER_LOA = BASE_DIR / "scripts" / "scrape_loa.py"
PKKN_SCRIPT = BASE_DIR / "scripts" / "build_pkkn_specs.py"
PRICE_OCGN_JSON = PUBLIC_DIR / "data" / "price_compare_ocgn.json"
PRICE_LOA_JSON = PUBLIC_DIR / "data" / "price_compare_loa.json"
PKKN_JSON = PUBLIC_DIR / "data" / "pkkn_specs.json"

_scan_lock = threading.Lock()


class CheckPriceHandler(http.server.SimpleHTTPRequestHandler):
    def __init__(self, *args, **kwargs):
        super().__init__(*args, directory=str(PUBLIC_DIR), **kwargs)

    def end_headers(self):
        if not self.path.startswith("/api/download-template"):
            self.send_header("Cache-Control", "no-store, no-cache, must-revalidate, max-age=0")
            self.send_header("Pragma", "no-cache")
        super().end_headers()

    def _send_json(self, status: int, payload: dict):
        body = json.dumps(payload, ensure_ascii=False).encode("utf-8")
        self.send_response(status)
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)

    def _send_file(self, fp: Path, download_name: str):
        if not fp.exists():
            return self._send_json(404, {"ok": False, "error": f"File not found: {fp.name}"})
        data = fp.read_bytes()
        self.send_response(200)
        self.send_header("Content-Type", "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet")
        self.send_header("Content-Disposition", f'attachment; filename="{download_name}"')
        self.send_header("Content-Length", str(len(data)))
        self.end_headers()
        self.wfile.write(data)

    def do_GET(self):
        if self.path.startswith("/api/scan-status"):
            return self._send_json(
                200,
                {
                    "ok": True,
                    "localScraperAvailable": SCRAPER_OCGN.exists(),
                    "pkknBuilderAvailable": PKKN_SCRIPT.exists(),
                    "priceExcelExists": (UPDATE_DATA_DIR / "so_sanh_gia.xlsx").exists(),
                },
            )
        if self.path.startswith("/api/download-template"):
            return self._send_file(UPDATE_DATA_DIR / "so_sanh_gia.xlsx", "so_sanh_gia.xlsx")
        return super().do_GET()

    def do_POST(self):
        if self.path.startswith("/api/scan-prices"):
            if not _scan_lock.acquire(blocking=False):
                return self._send_json(409, {"ok": False, "error": "Đang có tiến trình Agent khác chạy, vui lòng đợi giây lát."})
            try:
                parsed = urllib.parse.urlparse(self.path)
                qs = urllib.parse.parse_qs(parsed.query)
                cat = (qs.get("cat") or ["ocgn"])[0]
                script = SCRAPER_LOA if cat == "loa" else SCRAPER_OCGN
                out_json = PRICE_LOA_JSON if cat == "loa" else PRICE_OCGN_JSON
                proc = subprocess.run(
                    [sys.executable, str(script)],
                    cwd=str(BASE_DIR),
                    capture_output=True,
                    text=True,
                    timeout=120,
                )
                if proc.returncode != 0:
                    err_msg = (proc.stderr or proc.stdout or "Scraper exited with error").strip()[-500:]
                    return self._send_json(500, {"ok": False, "error": err_msg})
                data = json.loads(out_json.read_text(encoding="utf-8"))
                return self._send_json(200, {"ok": True, "data": data})
            except Exception as exc:
                return self._send_json(500, {"ok": False, "error": str(exc)})
            finally:
                _scan_lock.release()

        if self.path.startswith("/api/refresh-pkkn-specs"):
            if not _scan_lock.acquire(blocking=False):
                return self._send_json(409, {"ok": False, "error": "Đang có tiến trình Agent khác chạy, vui lòng đợi giây lát."})
            try:
                proc = subprocess.run(
                    [sys.executable, str(PKKN_SCRIPT)],
                    cwd=str(BASE_DIR),
                    capture_output=True,
                    text=True,
                    timeout=120,
                )
                if proc.returncode != 0:
                    err_msg = (proc.stderr or proc.stdout or "PKKN spec builder exited with error").strip()[-500:]
                    return self._send_json(500, {"ok": False, "error": err_msg})
                data = json.loads(PKKN_JSON.read_text(encoding="utf-8"))
                return self._send_json(200, {"ok": True, "data": data})
            except Exception as exc:
                return self._send_json(500, {"ok": False, "error": str(exc)})
            finally:
                _scan_lock.release()

        if self.path.startswith("/api/save-price-compare"):
            try:
                parsed = urllib.parse.urlparse(self.path)
                qs = urllib.parse.parse_qs(parsed.query)
                cat = (qs.get("cat") or ["ocgn"])[0]
                length = int(self.headers.get("Content-Length") or 0)
                raw = self.rfile.read(length).decode("utf-8", errors="replace")
                payload = json.loads(raw)
                target_json = PRICE_LOA_JSON if cat == "loa" else PRICE_OCGN_JSON
                target_json.write_text(json.dumps(payload, ensure_ascii=False, separators=(",", ":")), encoding="utf-8")
                try:
                    sys.path.insert(0, str(BASE_DIR / "scripts"))
                    from export_price_excel import build_price_compare_excel
                    build_price_compare_excel()
                except Exception:
                    pass
                return self._send_json(200, {"ok": True})
            except Exception as exc:
                return self._send_json(500, {"ok": False, "error": str(exc)})

        return self._send_json(404, {"ok": False, "error": "Not found"})


def main():
    port = int(sys.argv[1]) if len(sys.argv) > 1 else 8081
    server = http.server.ThreadingHTTPServer(("0.0.0.0", port), CheckPriceHandler)
    print(f"ACCY CHECKPRICE Local Server running at http://localhost:{port} (serving {PUBLIC_DIR})")
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        pass


if __name__ == "__main__":
    main()
