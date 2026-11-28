"""Bobby's House of Hidden Doors — Game-Only Desktop Server (Aligned with MacBook PR #36 boundary: zero unrelated USB/disk/clipboard services)."""
from __future__ import annotations

import mimetypes
import platform
from pathlib import Path
from flask import Flask, jsonify, send_from_directory

mimetypes.add_type("application/javascript", ".js")
mimetypes.add_type("application/javascript", ".mjs")
mimetypes.add_type("text/css", ".css")
mimetypes.add_type("image/svg+xml", ".svg")


def _resolve_game_dir(bundle_root: Path) -> Path:
    cand = bundle_root / "real_app"
    if (cand / "index.html").exists():
        return cand
    for disk_rel in (
        "exports/house-hidden-doors-bootstrap",
        "Super_Bobbys_World_of_Secret_Rooms/exports/house-hidden-doors-bootstrap",
    ):
        for base in [
            bundle_root.parent,
            bundle_root.parent.parent,
            Path.cwd(),
            Path(r"C:\Users\hareb\Desktop\Bobbys-Apps"),
        ]:
            p = base / disk_rel
            if (p / "index.html").exists():
                return p
    return bundle_root / "ui"


def start_server(port: int, bundle_root: Path, meta: dict):
    app = Flask(__name__)
    game_dir = _resolve_game_dir(bundle_root)
    assets_dir = bundle_root / "assets"

    @app.route("/api/health")
    def health():
        return jsonify({
            "ok": True,
            "status": "online",
            "app": meta["title"],
            "mode": "game-only",
            "game_dir": str(game_dir),
            "real_bundle": (game_dir / "index.html").exists(),
        })

    @app.route("/api/platform")
    def plat():
        sys_name = platform.system().lower()
        os_key = "macos" if sys_name == "darwin" else ("windows" if sys_name == "windows" else "linux")
        return jsonify({"ok": True, "os": os_key, "mode": "game-only"})

    @app.route("/api/<path:unknown>", methods=["GET", "POST", "PUT", "DELETE"])
    def api_not_found(unknown):
        return jsonify({"ok": False, "error": f"Unknown API endpoint: /api/{unknown}"}), 404

    @app.route("/_nw_assets/<path:f>")
    def nw_assets(f):
        return send_from_directory(assets_dir, f)

    @app.route("/", defaults={"path": ""})
    @app.route("/<path:path>")
    def serve_game(path):
        if path:
            target = (game_dir / path).resolve()
            if str(target).startswith(str(game_dir.resolve())) and target.is_file():
                return send_from_directory(game_dir, path)
            return jsonify({"ok": False, "error": f"Game asset not found: {path}"}), 404
        return send_from_directory(game_dir, "index.html")

    app.run(host="127.0.0.1", port=port, debug=False, use_reloader=False, threaded=True)
