#!/usr/bin/env python3
"""Deterministic sculpted glTF 2.0 (.glb) prop builder for Bobby's House of Hidden Doors."""
from __future__ import annotations

import json
import math
import struct
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
MODELS_DIR = ROOT / "assets" / "models"


class MeshBuilder:
    def __init__(self) -> None:
        self.positions: list[float] = []
        self.normals: list[float] = []
        self.indices: list[int] = []

    def add_triangle_mesh(
        self,
        verts: list[tuple[float, float, float]],
        norms: list[tuple[float, float, float]],
        tris: list[tuple[int, int, int]],
    ) -> None:
        base = len(self.positions) // 3
        for vx, vy, vz in verts:
            self.positions.extend((float(vx), float(vy), float(vz)))
        for nx, ny, nz in norms:
            ln = math.sqrt(nx * nx + ny * ny + nz * nz) or 1.0
            self.normals.extend((nx / ln, ny / ln, nz / ln))
        for a, b, c in tris:
            self.indices.extend((base + a, base + b, base + c))

    def add_lathe(
        self,
        profile: list[tuple[float, float]],
        segments: int = 20,
        flute_amp: float = 0.0,
        flute_freq: int = 8,
        offset: tuple[float, float, float] = (0.0, 0.0, 0.0),
    ) -> None:
        ox, oy, oz = offset
        rings = len(profile)
        verts: list[tuple[float, float, float]] = []
        norms: list[tuple[float, float, float]] = []
        tris: list[tuple[int, int, int]] = []

        prof_normals: list[tuple[float, float]] = []
        for i in range(rings):
            r_prev, y_prev = profile[max(0, i - 1)]
            r_next, y_next = profile[min(rings - 1, i + 1)]
            dr = r_next - r_prev
            dy = y_next - y_prev
            nr, ny = dy, -dr
            ln = math.hypot(nr, ny) or 1.0
            prof_normals.append((nr / ln, ny / ln))

        for j in range(segments + 1):
            theta = (j / segments) * math.tau
            st = math.sin(theta)
            ct = math.cos(theta)
            flute = 1.0 + flute_amp * math.cos(theta * flute_freq)
            for i, (r_raw, y) in enumerate(profile):
                r = max(0.0, r_raw * flute)
                verts.append((ox + r * st, oy + y, oz + r * ct))
                nr, ny = prof_normals[i]
                norms.append((nr * st, ny, nr * ct))

        stride = rings
        for j in range(segments):
            for i in range(rings - 1):
                a = j * stride + i
                b = (j + 1) * stride + i
                c = b + 1
                d = a + 1
                tris.append((a, b, d))
                tris.append((b, c, d))

        self.add_triangle_mesh(verts, norms, tris)

    def add_box(
        self,
        cx: float,
        cy: float,
        cz: float,
        sx: float,
        sy: float,
        sz: float,
    ) -> None:
        hx, hy, hz = sx * 0.5, sy * 0.5, sz * 0.5
        faces = [
            ((0, 0, 1), [(-hx, -hy, hz), (hx, -hy, hz), (hx, hy, hz), (-hx, hy, hz)]),
            ((0, 0, -1), [(hx, -hy, -hz), (-hx, -hy, -hz), (-hx, hy, -hz), (hx, hy, -hz)]),
            ((0, 1, 0), [(-hx, hy, hz), (hx, hy, hz), (hx, hy, -hz), (-hx, hy, -hz)]),
            ((0, -1, 0), [(-hx, -hy, -hz), (hx, -hy, -hz), (hx, -hy, hz), (-hx, -hy, hz)]),
            ((1, 0, 0), [(hx, -hy, hz), (hx, -hy, -hz), (hx, hy, -hz), (hx, hy, hz)]),
            ((-1, 0, 0), [(-hx, -hy, -hz), (-hx, -hy, hz), (-hx, hy, hz), (-hx, hy, -hz)]),
        ]
        verts: list[tuple[float, float, float]] = []
        norms: list[tuple[float, float, float]] = []
        tris: list[tuple[int, int, int]] = []
        for nrm, corners in faces:
            base = len(verts)
            for vx, vy, vz in corners:
                verts.append((cx + vx, cy + vy, cz + vz))
                norms.append(nrm)
            tris.append((base, base + 1, base + 2))
            tris.append((base, base + 2, base + 3))
        self.add_triangle_mesh(verts, norms, tris)

    def export_glb(self, out_path: Path, name: str, base_color: tuple[float, float, float, float]) -> None:
        v_count = len(self.positions) // 3
        assert 0 < v_count <= 65535
        assert len(self.indices) % 3 == 0

        min_v = [min(self.positions[k::3]) for k in range(3)]
        max_v = [max(self.positions[k::3]) for k in range(3)]

        pos_bytes = struct.pack(f"<{len(self.positions)}f", *self.positions)
        norm_bytes = struct.pack(f"<{len(self.normals)}f", *self.normals)
        idx_bytes = struct.pack(f"<{len(self.indices)}H", *self.indices)
        while len(idx_bytes) % 4 != 0:
            idx_bytes += b"\x00"

        bin_blob = pos_bytes + norm_bytes + idx_bytes
        pos_len = len(pos_bytes)
        norm_len = len(norm_bytes)
        idx_len = len(self.indices) * 2

        gltf = {
            "asset": {"version": "2.0", "generator": "house-hidden-doors-bootstrap/scripts/build_secret_rooms_glb.py"},
            "scene": 0,
            "scenes": [{"nodes": [0]}],
            "nodes": [{"mesh": 0, "name": name}],
            "materials": [
                {
                    "name": f"{name}_mat",
                    "pbrMetallicRoughness": {
                        "baseColorFactor": [round(c, 4) for c in base_color],
                        "metallicFactor": 0.25,
                        "roughnessFactor": 0.38,
                    },
                }
            ],
            "meshes": [
                {
                    "name": name,
                    "primitives": [
                        {
                            "attributes": {"POSITION": 0, "NORMAL": 1},
                            "indices": 2,
                            "material": 0,
                        }
                    ],
                }
            ],
            "buffers": [{"byteLength": len(bin_blob)}],
            "bufferViews": [
                {"buffer": 0, "byteOffset": 0, "byteLength": pos_len, "target": 34962},
                {"buffer": 0, "byteOffset": pos_len, "byteLength": norm_len, "target": 34962},
                {"buffer": 0, "byteOffset": pos_len + norm_len, "byteLength": idx_len, "target": 34963},
            ],
            "accessors": [
                {
                    "bufferView": 0,
                    "componentType": 5126,
                    "count": v_count,
                    "type": "VEC3",
                    "min": [round(v, 5) for v in min_v],
                    "max": [round(v, 5) for v in max_v],
                },
                {"bufferView": 1, "componentType": 5126, "count": v_count, "type": "VEC3"},
                {"bufferView": 2, "componentType": 5123, "count": len(self.indices), "type": "SCALAR"},
            ],
        }

        json_bytes = json.dumps(gltf, separators=(",", ":")).encode("utf-8")
        while len(json_bytes) % 4 != 0:
            json_bytes += b" "

        total_len = 12 + 8 + len(json_bytes) + 8 + len(bin_blob)
        header = struct.pack("<III", 0x46546C67, 2, total_len)
        json_hdr = struct.pack("<II", len(json_bytes), 0x4E4F534A)
        bin_hdr = struct.pack("<II", len(bin_blob), 0x004E4942)
        out_path.parent.mkdir(parents=True, exist_ok=True)
        out_path.write_bytes(header + json_hdr + json_bytes + bin_hdr + bin_blob)


def build_foyer_grandfather_clock() -> None:
    mb = MeshBuilder()
    mb.add_box(0.0, -0.55, 0.0, 0.62, 0.22, 0.42)
    mb.add_box(0.0, -0.05, 0.0, 0.46, 0.88, 0.32)
    mb.add_box(0.0, 0.56, 0.0, 0.56, 0.44, 0.36)
    mb.add_lathe(
        [(0.0, 0.0), (0.20, 0.0), (0.20, 0.08), (0.0, 0.08)],
        segments=20,
        flute_amp=0.04,
        flute_freq=12,
        offset=(0.0, 0.52, 0.20),
    )
    mb.add_lathe(
        [(0.0, 0.78), (0.14, 0.86), (0.06, 0.98), (0.0, 1.04)],
        segments=16,
        flute_amp=0.08,
        flute_freq=6,
    )
    mb.export_glb(MODELS_DIR / "foyer_grandfather_clock.glb", "foyer_grandfather_clock", (0.72, 0.48, 0.24, 1.0))


def build_library_secret_bookshelf_latch() -> None:
    mb = MeshBuilder()
    # Sculpted gothic mahogany bookcase frame + tilted secret lever book + brass latch finial
    mb.add_box(0.0, 0.0, -0.08, 1.08, 1.24, 0.32)
    for y in (-0.36, 0.02, 0.40):
        mb.add_box(0.0, y, 0.02, 0.96, 0.05, 0.34)
    for i, bx in enumerate((-0.34, -0.20, -0.06, 0.09, 0.24, 0.36)):
        h = 0.26 + (i % 3) * 0.03
        mb.add_box(bx, -0.20, 0.06, 0.10, h, 0.20)
        mb.add_box(bx * 0.9, 0.19, 0.06, 0.10, h, 0.20)
    mb.add_lathe(
        [(0.0, 0.62), (0.18, 0.72), (0.12, 0.88), (0.0, 0.96)],
        segments=16,
        flute_amp=0.10,
        flute_freq=8,
    )
    mb.export_glb(MODELS_DIR / "library_secret_bookshelf_latch.glb", "library_secret_bookshelf_latch", (0.58, 0.34, 0.22, 1.0))


def build_workshop_brass_combination_dial() -> None:
    mb = MeshBuilder()
    # Heavy machined vault plate + stepped notched brass combination dial + knurled center knob
    mb.add_box(0.0, 0.0, -0.10, 0.96, 0.96, 0.16)
    mb.add_lathe(
        [
            (0.0, -0.02),
            (0.42, -0.02),
            (0.42, 0.06),
            (0.32, 0.09),
            (0.30, 0.16),
            (0.18, 0.19),
            (0.16, 0.30),
            (0.19, 0.36),
            (0.12, 0.40),
            (0.0, 0.41),
        ],
        segments=24,
        flute_amp=0.07,
        flute_freq=16,
        offset=(0.0, 0.0, 0.02),
    )
    mb.export_glb(MODELS_DIR / "workshop_brass_combination_dial.glb", "workshop_brass_combination_dial", (0.94, 0.74, 0.28, 1.0))


def build_attic_heirloom_lantern_chest() -> None:
    mb = MeshBuilder()
    # Arched heirloom trunk + lantern finial + clasp lockplate
    mb.add_box(0.0, -0.18, 0.0, 0.92, 0.44, 0.56)
    mb.add_box(0.0, 0.10, 0.0, 0.96, 0.18, 0.60)
    mb.add_box(0.0, 0.24, 0.0, 0.82, 0.14, 0.46)
    mb.add_box(0.0, 0.02, 0.30, 0.16, 0.22, 0.06)
    mb.add_lathe(
        [(0.0, 0.30), (0.16, 0.38), (0.20, 0.52), (0.14, 0.66), (0.04, 0.76), (0.0, 0.80)],
        segments=18,
        flute_amp=0.09,
        flute_freq=8,
    )
    mb.export_glb(MODELS_DIR / "attic_heirloom_lantern_chest.glb", "attic_heirloom_lantern_chest", (0.86, 0.64, 0.32, 1.0))


def main() -> None:
    build_foyer_grandfather_clock()
    build_library_secret_bookshelf_latch()
    build_workshop_brass_combination_dial()
    build_attic_heirloom_lantern_chest()
    for p in sorted(MODELS_DIR.glob("*.glb")):
        print(f"Built {p.relative_to(ROOT)} ({p.stat().st_size} bytes)")


if __name__ == "__main__":
    main()
