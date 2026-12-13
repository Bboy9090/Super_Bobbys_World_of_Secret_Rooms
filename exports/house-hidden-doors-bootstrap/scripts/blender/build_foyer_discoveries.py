"""Model the five physical hidden objects of the foyer and export each as its own GLB.

Run from the export root:
  blender -b --factory-startup -noaudio --python scripts/blender/build_foyer_discoveries.py -- assets/models

Each model keeps its canonical gameplay identity (the foyer-* ids in src/foyerEnvironment3d.mjs) and is
authored in a local frame centred on its anchor, the same convention as the procedural objects:
  - pocket watch, wax seal, compass lie on their surface (origin on the surface, +y up);
  - monocle hangs on the west wall (origin at the lens centre, lens faces +x);
  - lantern hangs from its hook (origin at the body centre).
Sizes follow the procedural objects' world scale (OBJECT_SCALE 1.8), so anchors, projected interaction
regions and New Game+ moves line up with the models.
The wall seam is architecture (build_foyer_architecture.py) and is not modelled here.
"""
import math
import os
import sys

import bmesh
import numpy as np

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE)
import build_foyer_props as bp  # noqa: E402  (shared Part builder, textures and exporter)

ARGS = sys.argv[sys.argv.index("--") + 1:] if "--" in sys.argv else []
OUT_DIR = ARGS[0] if ARGS else "assets/models"
S = 1.8  # OBJECT_SCALE of the procedural objects
TEX = bp.TEX


def sc(v):
    return v * S


# ---- extra textures ----------------------------------------------------------------------------

def tex_engraved(spec):
    """Brass with fine engraved scrollwork: concentric hairlines and a low-frequency arabesque."""
    rng = np.random.default_rng(spec.get("seed", 17))
    u = np.arange(TEX) / TEX
    uu, vv = np.meshgrid(u, u)
    r = np.sqrt((uu - 0.5) ** 2 + (vv - 0.5) ** 2)
    lines = 0.5 + 0.5 * np.sin(2 * np.pi * (60 * r + 0.6 * bp.periodic_noise(rng, TEX, 1.8)))
    scroll = 0.5 + 0.5 * np.sin(2 * np.pi * (5 * uu + 3 * vv + 0.8 * bp.periodic_noise(rng, TEX, 2.2)))
    shade = 0.78 + 0.16 * lines ** 4 + 0.06 * scroll - 0.10 * (lines > 0.97)
    return np.clip(shade[..., None] * np.array(spec["colour"])[None, None, :], 0, 1)


def tex_parchment(spec):
    rng = np.random.default_rng(spec.get("seed", 23))
    shade = 0.93 + 0.05 * bp.periodic_noise(rng, TEX, 1.4) + 0.02 * bp.periodic_noise(rng, TEX, 0.7)
    return np.clip(shade[..., None] * np.array(spec["colour"])[None, None, :], 0, 1)


def tex_wax(spec):
    """Mottled red wax: low-frequency colour variation and a few darker fissures."""
    rng = np.random.default_rng(spec.get("seed", 29))
    m = bp.periodic_noise(rng, TEX, 1.6)
    fissure = np.abs(bp.periodic_noise(rng, TEX, 1.0)) > 0.85
    shade = 0.85 + 0.15 * m - 0.25 * fissure
    return np.clip(shade[..., None] * np.array(spec["colour"])[None, None, :], 0, 1)


def tex_compass(spec):
    """Paper compass rose: outer ring, 32 division marks, eight wind ticks and a red north pointer."""
    colour = np.array(spec["colour"])
    img = np.zeros((TEX, TEX, 3))
    img[:] = colour
    yy, xx = np.mgrid[0:TEX, 0:TEX]
    dx, dy = (xx + 0.5 - TEX / 2) / (TEX / 2), (TEX / 2 - (yy + 0.5)) / (TEX / 2)
    r = np.sqrt(dx * dx + dy * dy)
    theta = np.arctan2(dy, dx)
    img[(r > 0.94) & (r <= 1.0)] = (0.35, 0.28, 0.18)
    for k in range(32):
        a = 2 * math.pi * k / 32
        d = np.abs(np.angle(np.exp(1j * (theta - a))))
        img[(r > 0.80) & (r < 0.90) & (d < (0.012 if k % 4 else 0.02))] = (0.2, 0.16, 0.12)
    for k in range(8):
        a = 2 * math.pi * k / 8
        d = np.abs(np.angle(np.exp(1j * (theta - a))))
        img[(r > 0.55) & (r < 0.80) & (d < 0.03)] = (0.15, 0.12, 0.10)
    north = (np.abs(dx) < 0.06) & (dy > 0.25) & (dy < 0.80)
    img[north] = (0.80, 0.10, 0.08)
    return np.clip(img, 0, 1)


bp.TEXTURES.update({"engraved": tex_engraved, "parchment": tex_parchment, "wax": tex_wax, "compass": tex_compass})
bp.MATS.update({
    "silver": dict(colour=(0.80, 0.80, 0.84), rough=0.22, metal=1.0),
    "brassEngraved": dict(colour=(0.80, 0.60, 0.27), rough=0.30, metal=1.0, tex="engraved", tile=0.25, seed=17),
    "parchment": dict(colour=(0.92, 0.86, 0.70), rough=0.80, tex="parchment", tile=0.4, seed=23),
    "waxRedTex": dict(colour=(0.55, 0.06, 0.06), rough=0.40, tex="wax", tile=0.12, seed=29),
    "compassPaper": dict(colour=(0.92, 0.88, 0.74), rough=0.50, tex="compass", tile=0.2, seed=31),
    "lensGlass": dict(colour=(0.80, 0.90, 0.95), rough=0.03, alpha=0.28),
    "lampGlass": dict(colour=(0.80, 0.90, 0.85), rough=0.05, alpha=0.25),
    "flameLit": dict(colour=(1.0, 0.70, 0.30), rough=0.30, emission=((1.0, 0.60, 0.20), 6.0)),
    "needleRed": dict(colour=(0.85, 0.12, 0.10), rough=0.40, metal=0.4),
})


def disc_xz(p, key, cx, y, cz, r, n=40):
    """Flat disc on a horizontal plane (world y = const), normal up."""
    bm = p.b(key)
    c = bm.verts.new(bp.wb(cx, y, cz))
    ring = [bm.verts.new(bp.wb(cx + r * math.cos(2 * math.pi * i / n), y, cz + r * math.sin(2 * math.pi * i / n))) for i in range(n)]
    for i in range(n):
        bp.face(bm, [c, ring[i], ring[(i + 1) % n]])


def ring_tubes(p, key, cx, cy, cz, r, tube_r, plane, n=24):
    """Circle of short tubes; plane 'xz' (horizontal), 'xy' (faces +z) or 'yz' (faces +x)."""
    pts = []
    for i in range(n):
        a = 2 * math.pi * i / n
        c, s_ = r * math.cos(a), r * math.sin(a)
        if plane == "xz":
            pts.append((cx + c, cy, cz + s_))
        elif plane == "xy":
            pts.append((cx + c, cy + s_, cz))
        else:
            pts.append((cx, cy + c, cz + s_))
    for i in range(n):
        p.tube(key, pts[i], pts[(i + 1) % n], tube_r, 6)


def blob(p, key, cx, y0, cz, r0, h, seed, n=28, levels=5):
    """Irregular wax silhouette: rings of noisy radius rising and tapering to a flattened top."""
    rng = np.random.default_rng(seed)
    jitter = rng.uniform(-0.10, 0.10, n)
    bm = p.b(key)
    rings = []
    for k in range(levels):
        t = k / (levels - 1)
        y = y0 + h * math.sin(t * math.pi / 2)
        rad = r0 * (1 - 0.30 * t * t)
        ring = []
        for i in range(n):
            a = 2 * math.pi * i / n
            rr = rad * (1 + jitter[i] * (1 - 0.5 * t))
            ring.append(bm.verts.new(bp.wb(cx + rr * math.cos(a), y, cz + rr * math.sin(a))))
        rings.append(ring)
    for k in range(levels - 1):
        a_, b_ = rings[k], rings[k + 1]
        for i in range(n):
            j = (i + 1) % n
            bp.face(bm, [a_[i], a_[j], b_[j], b_[i]])
    bp.face(bm, list(reversed(rings[0])))
    bp.face(bm, list(rings[-1]))


# ---- objects ------------------------------------------------------------------------------------

WATCH_SCALE = 1.35  # legibility scale: the watch must read from the room camera before it is found


WATCH_TILT_DEG = 60  # displayed open on a small plinth: the dial faces the room instead of grazing the eye line


def tilt_x_on_plinth(p, deg):
    """Tilt a Part about the world x axis, then lift its lowest point onto a small brass plinth.

    Vertices are stored in Blender space, where world (x, y, z) is Blender (x, -z, y). The rotation is done
    in world space so 'up' is the world y axis the rest of this file uses.
    """
    th = math.radians(deg)
    c, sn = math.cos(th), math.sin(th)
    verts = [v for bm in p.bm.values() for v in bm.verts]
    for v in verts:
        wy, wz = v.co.z, -v.co.y          # world y, world z
        ny = wy * c - wz * sn
        nz = wy * sn + wz * c
        v.co.z = ny                       # back to Blender: world y -> blender z
        v.co.y = -nz                      # world z -> blender -y
    lowest = min(verts, key=lambda v: v.co.z)
    shift = 0.05 - lowest.co.z
    for v in verts:
        v.co.z += shift
    x, wz0 = lowest.co.x, -lowest.co.y
    p.box("brass", x - 0.022, x + 0.022, 0.0, 0.05, wz0 - 0.022, wz0 + 0.022)


def scale_part(p, f):
    """Scale every vertex of a Part about its local origin (the surface contact point stays at y 0)."""
    for bm in p.bm.values():
        for v in bm.verts:
            v.co = v.co * f


def build_pocket_watch():
    p = bp.Part()
    # Polished silver case with a thin brass bezel, a glass crystal and a cream enamel dial.
    p.spin("silver", 0, 0, [(0.128, 0.0), (0.138, 0.004), (0.138, 0.022), (0.130, 0.028), (0.120, 0.028), (0.120, 0.004)], 40)
    p.spin("brass", 0, 0, [(0.118, 0.027), (0.127, 0.028), (0.127, 0.031), (0.116, 0.032)], 40)
    p.spin("glass", 0, 0, [(0.117, 0.028), (0.118, 0.033), (0.108, 0.040), (0.060, 0.044), (0.002, 0.045)], 40)
    disc_xz(p, "dial", 0, 0.0275, 0, 0.116, 48)
    # Twelve hour marks, then dark hands with a visible width.
    for k in range(12):
        a = 2 * math.pi * k / 12
        r0, r1 = 0.096, 0.108
        p.tube("hand", (r0 * math.cos(a), 0.0292, r0 * math.sin(a)), (r1 * math.cos(a), 0.0292, r1 * math.sin(a)), 0.0016, 4)
    p.tube("hand", (0, 0.031, 0), (0.062, 0.032, 0.034), 0.0058, 6)    # hour hand
    p.tube("hand", (0, 0.032, 0), (0.094, 0.033, -0.046), 0.0040, 6)   # minute hand
    p.sphere("brass", 0, 0.033, 0, 0.009)
    # Crown and bow on the 3 o'clock side, then a chain running back over the console top.
    p.tube("brass", (0.134, 0.014, 0), (0.158, 0.014, 0), 0.0075, 8)
    p.sphere("brass", 0.163, 0.014, 0, 0.011)
    prev = (0.170, 0.012, 0.0)
    for i in range(14):
        t = (i + 1) / 14
        nxt = (0.170 + 0.025 * math.sin(t * math.pi), 0.011, -0.17 * t)
        p.tube("brass", prev, nxt, 0.0042, 6)
        prev = nxt
    scale_part(p, WATCH_SCALE)
    tilt_x_on_plinth(p, WATCH_TILT_DEG)
    return p


def build_wax_seal():
    p = bp.Part()
    # Irregular wax pool with a stamped top.
    blob(p, "waxRedTex", 0, 0.0, 0, 0.15, 0.030, seed=41)
    # Stamped emblem: an outer ring and a five-point star in relief on the wax top.
    top = 0.031
    ring_tubes(p, "waxRedTex", 0, top, 0, 0.082, 0.0035, "xz", 32)
    star = [(0.062 * math.cos(math.pi / 2 + 2 * math.pi * i / 5), top, 0.062 * math.sin(math.pi / 2 + 2 * math.pi * i / 5)) for i in range(5)]
    for i in range(5):
        p.tube("waxRedTex", star[i], star[(i + 2) % 5], 0.0055, 6)
    p.sphere("waxRedTex", 0, top, 0, 0.012)
    # Parchment placed under the wax, slightly larger than the pool.
    p.box("parchment", -0.20, 0.20, -0.004, -0.002, -0.14, 0.14)
    return p


def build_compass():
    p = bp.Part()
    # Silver case with a rim, glass crystal and a paper compass rose.
    p.spin("silver", 0, 0, [(0.112, 0.0), (0.118, 0.006), (0.118, 0.024), (0.112, 0.030), (0.100, 0.030), (0.100, 0.004)], 36)
    p.spin("glass", 0, 0, [(0.106, 0.030), (0.107, 0.034), (0.090, 0.040), (0.040, 0.042), (0.002, 0.042)], 36)
    disc_xz(p, "compassPaper", 0, 0.0295, 0, 0.102, 48)
    # Needle: red north tip and iron tail, pivoting at the centre.
    # Raised above the paper so it reads as a separate blade; a thicker red north tip.
    p.tube("needleRed", (0, 0.040, 0), (0, 0.040, 0.078), 0.0050, 6)
    p.tube("needleRed", (0, 0.040, 0.078), (0, 0.040, 0.092), 0.0085, 4)
    p.tube("iron", (0, 0.040, 0), (0, 0.040, -0.064), 0.0050, 6)
    p.sphere("brass", 0, 0.040, 0, 0.009)
    # Bail: a small loop on the top, hung from a ring.
    ring_tubes(p, "brass", 0, 0.052, 0.0, 0.020, 0.0028, "xy", 14)
    p.tube("brass", (0, 0.030, 0.0), (0, 0.040, -0.0), 0.0028, 6)
    return p


def build_monocle():
    p = bp.Part()
    # Lens disc, a metal rim and a fine chain. The lens faces +z, toward the room camera. (It was in the
    # yz plane, so the camera saw it edge-on as a sliver; that was the visibility defect.)
    p.tube("lensGlass", (0, 0, -0.004), (0, 0, 0.004), 0.05 * S, 28)
    ring_tubes(p, "brass", 0, 0, 0, 0.052 * S, 0.0080, "xy", 28)  # heavy antique rim, readable at room distance
    # Silver glint on the lens face (a polished highlight, not an opaque lens).
    glint = [(0.035 * S * math.cos(math.radians(a)), 0.035 * S * math.sin(math.radians(a)), 0.006) for a in range(100, 161, 10)]
    for a_pt, b_pt in zip(glint, glint[1:]):
        p.tube("silver", a_pt, b_pt, 0.0028, 4)
    # Chain from the bow above the rim to a small hook.
    p.tube("brass", (0, 0.054 * S, 0), (0, 0.11, 0), 0.0030, 6)
    prev = (0, 0.11, 0)
    for i in range(10):
        t = (i + 1) / 10
        nxt = (0.004 * math.sin(t * math.pi * 2), 0.11 + 0.10 * t, 0)
        p.tube("brass", prev, nxt, 0.0040, 6)
        prev = nxt
    ring_tubes(p, "brass", 0.0, 0.215, 0.0, 0.008, 0.0015, "xy", 10)
    return p


def build_lantern():
    p = bp.Part()
    # Hanging ring at the top.
    ring_tubes(p, "brass", 0, sc(0.12), 0, sc(0.02), sc(0.003), "xy", 10)
    # Top cap and finial.
    p.spin("brassDull", 0, 0, [(sc(0.045), sc(0.075)), (sc(0.045), sc(0.088)), (sc(0.02), sc(0.10)), (sc(0.004), sc(0.11))], 14)
    # Four corner posts and the glass chamber.
    for x, z in [(-0.03, -0.03), (0.03, -0.03), (-0.03, 0.03), (0.03, 0.03)]:
        p.tube("brass", (sc(x), sc(-0.072), sc(z)), (sc(x), sc(0.076), sc(z)), sc(0.0045), 6)
    p.box("lampGlass", sc(-0.026), sc(0.026), sc(-0.065), sc(0.075), sc(-0.026), sc(0.026))
    # Wick candle and its flame, as the emissive lamp element.
    p.tube("candleWax", (0, sc(-0.065), 0), (0, sc(-0.010), 0), sc(0.012), 10)
    p.tube("flameLit", (0, sc(-0.010), 0), (0, sc(0.012), 0), sc(0.006), 8)
    # Rings at the top and bottom of the chamber and the base.
    ring_tubes(p, "brass", 0, sc(0.076), 0, sc(0.032), sc(0.0035), "xz", 14)
    ring_tubes(p, "brass", 0, sc(-0.066), 0, sc(0.032), sc(0.0035), "xz", 14)
    p.box("brassDull", sc(-0.034), sc(0.034), sc(-0.075), sc(-0.066), sc(-0.034), sc(0.034))
    p.spin("brassDull", 0, 0, [(sc(0.034), sc(-0.075)), (sc(0.02), sc(-0.09)), (sc(0.005), sc(-0.10))], 12)
    return p


OBJECTS = [
    ("foyer_pocket_watch_blender.glb", build_pocket_watch),
    ("foyer_wax_seal_blender.glb", build_wax_seal),
    ("foyer_silver_compass_blender.glb", build_compass),
    ("foyer_monocle_blender.glb", build_monocle),
    ("foyer_lantern_blender.glb", build_lantern),
]

if __name__ == "__main__":
    for name, fn in OBJECTS:
        bp.export(fn(), os.path.join(OUT_DIR, name))
