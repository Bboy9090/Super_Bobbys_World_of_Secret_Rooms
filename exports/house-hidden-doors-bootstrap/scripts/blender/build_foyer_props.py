"""Model the furnishings of the foyer and export each as its own glTF 2.0 (GLB) binary.

Run from the export root:
  blender -b --factory-startup -noaudio --python scripts/blender/build_foyer_props.py -- assets/models

Outputs (all in world/runtime coordinates; Blender (x, y, z) -> (x, -z, y), the exporter maps to glTF Y-up):
  foyer_clock_blender.glb        grandfather clock (open lower case, glazed door, visible pendulum and weights)
  foyer_console_blender.glb      console table, turned legs, lamp, candlesticks, books, letters
  foyer_chandelier_blender.glb   brass chandelier with glass shades and candles
  foyer_coat_rack_blender.glb    iron-based coat rack with hooks
  foyer_portrait_blender.glb     gilded frame with a blank dark canvas (no subject painted)
  foyer_rug_blender.glb          central rug with gold border and fringe

The clock is authored at its original procedural footprint (centre z about 1.9); the runtime moves it
with a scene-level offset (see src/foyerGlbEnvironment.mjs), so the asset itself is not rebuilt per layout.
Every material is single-sided off (use_backface_culling False) so a wrong winding cannot hide geometry.
"""
import math
import os
import sys

import bmesh
import bpy
import numpy as np

ARGS = sys.argv[sys.argv.index("--") + 1:] if "--" in sys.argv else []
OUT_DIR = ARGS[0] if ARGS else "assets/models"
TEX = 512


def wb(x, y, z):
    return (float(x), float(-z), float(y))


def face(bm, verts):
    try:
        bm.faces.new(verts)
    except ValueError:
        pass  # duplicate face, ignored (only occurs with shared caps)


class Part:
    """Geometry bucketed by material key, built in world coordinates."""

    def __init__(self):
        self.bm = {}

    def b(self, key):
        if key not in self.bm:
            self.bm[key] = bmesh.new()
        return self.bm[key]

    def _append(self, key, tmp):
        dst = self.b(key)
        mp = {v: dst.verts.new(v.co) for v in tmp.verts}
        dst.verts.ensure_lookup_table()
        for f in tmp.faces:
            face(dst, [mp[v] for v in f.verts])
        tmp.free()

    def box(self, key, x0, x1, y0, y1, z0, z1, bevel=0.0):
        tmp = bmesh.new()
        bmesh.ops.create_cube(tmp, size=1.0)
        for v in tmp.verts:
            X = x1 if v.co.x > 0 else x0
            Y = y1 if v.co.z > 0 else y0
            Z = z1 if v.co.y > 0 else z0
            v.co = wb(X, Y, Z)
        if bevel:
            bmesh.ops.bevel(tmp, geom=list(tmp.edges), offset=bevel, segments=2, affect="EDGES")
        self._append(key, tmp)

    def tube(self, key, a, b, r, n=10):
        """Cylinder between two world points (vertical posts, arms, rods, hooks)."""
        bm = self.b(key)
        a = np.array(a, float)
        b = np.array(b, float)
        d = b - a
        d = d / np.linalg.norm(d)
        up = np.array([0.0, 1.0, 0.0]) if abs(d[1]) < 0.9 else np.array([1.0, 0.0, 0.0])
        e1 = np.cross(d, up)
        e1 = e1 / np.linalg.norm(e1)
        e2 = np.cross(d, e1)
        rings = []
        for P in (a, b):
            ring = []
            for i in range(n):
                t = 2 * math.pi * i / n
                q = P + r * (math.cos(t) * e1 + math.sin(t) * e2)
                ring.append(bm.verts.new(wb(q[0], q[1], q[2])))
            rings.append(ring)
        ra, rb = rings
        for i in range(n):
            j = (i + 1) % n
            face(bm, [ra[i], ra[j], rb[j], rb[i]])
        face(bm, list(reversed(ra)))
        face(bm, list(rb))

    def spin(self, key, cx, cz, profile, n=16):
        """Turned solid: profile is [(radius, y), ...] bottom to top, revolved about a vertical axis."""
        bm = self.b(key)
        rings = []
        for r, y in profile:
            rings.append([bm.verts.new(wb(cx + r * math.cos(2 * math.pi * i / n), y, cz + r * math.sin(2 * math.pi * i / n)))
                          for i in range(n)])
        for k in range(len(rings) - 1):
            a, bb = rings[k], rings[k + 1]
            for i in range(n):
                j = (i + 1) % n
                face(bm, [a[i], a[j], bb[j], bb[i]])

    def sphere(self, key, cx, cy, cz, r):
        tmp = bmesh.new()
        bmesh.ops.create_icosphere(tmp, subdivisions=2, radius=r)
        bx, by, bz = wb(cx, cy, cz)
        for v in tmp.verts:
            v.co = (v.co.x + bx, v.co.y + by, v.co.z + bz)
        self._append(key, tmp)

    def disc_xy(self, key, cx, cy, z, r, n=40):
        """Flat disc in the world XY plane at height z (faces +z, the room's viewing direction)."""
        bm = self.b(key)
        c = bm.verts.new(wb(cx, cy, z))
        ring = [bm.verts.new(wb(cx + r * math.cos(2 * math.pi * i / n), cy + r * math.sin(2 * math.pi * i / n), z))
                for i in range(n)]
        for i in range(n):
            face(bm, [c, ring[i], ring[(i + 1) % n]])

    def ring_xy(self, key, cx, cy, z, r0, r1, n=40):
        """Thin annulus in the world XY plane (bezel)."""
        bm = self.b(key)
        for k in range(n):
            a0 = 2 * math.pi * k / n
            a1 = 2 * math.pi * (k + 1) / n
            pts = [(r0, a0), (r1, a0), (r1, a1), (r0, a1)]
            vs = [bm.verts.new(wb(cx + r * math.cos(a), cy + r * math.sin(a), z)) for r, a in pts]
            face(bm, vs)


def planar_uvs(bm, tile):
    layer = bm.loops.layers.uv.new("UVMap")
    for f in bm.faces:
        n = f.normal
        ax, ay, az = abs(n.x), abs(n.y), abs(n.z)
        for loop in f.loops:
            p = loop.vert.co
            if ax >= ay and ax >= az:
                u, v = p.y, p.z
            elif ay >= az:
                u, v = p.x, p.z
            else:
                u, v = p.x, p.y
            loop[layer].uv = (u / tile, v / tile)


# ---- procedural textures (generated here, packed into each GLB) -------------------------------

def periodic_noise(rng, size, beta):
    f = np.fft.fftfreq(size)
    fx, fy = np.meshgrid(f, f)
    radius = np.sqrt(fx * fx + fy * fy)
    radius[0, 0] = 1.0
    spec = np.fft.fft2(rng.standard_normal((size, size))) / radius ** beta
    spec[0, 0] = 0
    out = np.real(np.fft.ifft2(spec))
    return out / (np.max(np.abs(out)) or 1.0)


def tex_wood(spec):
    rng = np.random.default_rng(spec.get("seed", 7))
    u = np.arange(TEX) / TEX
    uu, vv = np.meshgrid(u, u)
    warp = periodic_noise(rng, TEX, 2.6)
    rings = (0.5 + 0.5 * np.sin(2 * np.pi * (14 * uu + 1.2 * warp))) ** 3
    streak = 0.5 + 0.5 * np.sin(2 * np.pi * (120 * vv + 1.5 * periodic_noise(rng, TEX, 1.0)))
    shade = 0.70 + 0.30 * rings + 0.10 * streak + 0.03 * periodic_noise(rng, TEX, 2.8)
    return np.clip(shade[..., None] * np.array(spec["colour"])[None, None, :], 0, 1)


def tex_fabric(spec):
    rng = np.random.default_rng(spec.get("seed", 3))
    u = np.arange(TEX) / TEX
    uu, vv = np.meshgrid(u, u)
    weave = 0.5 + 0.5 * np.sin(2 * np.pi * 96 * uu) * np.sin(2 * np.pi * 96 * vv)
    shade = 0.80 + 0.12 * weave + 0.05 * periodic_noise(rng, TEX, 1.5)
    return np.clip(shade[..., None] * np.array(spec["colour"])[None, None, :], 0, 1)


def tex_canvas(spec):
    rng = np.random.default_rng(spec.get("seed", 5))
    shade = 0.88 + 0.08 * periodic_noise(rng, TEX, 1.2) + 0.03 * periodic_noise(rng, TEX, 0.6)
    return np.clip(shade[..., None] * np.array(spec["colour"])[None, None, :], 0, 1)


def tex_dial(spec):
    """Cream dial: 12 hour ticks, a minute track and a brass outer ring."""
    colour = spec["colour"]
    img = np.zeros((TEX, TEX, 3))
    img[:] = colour
    yy, xx = np.mgrid[0:TEX, 0:TEX]
    dx, dy = (xx + 0.5 - TEX / 2) / (TEX / 2), (TEX / 2 - (yy + 0.5)) / (TEX / 2)
    r = np.sqrt(dx * dx + dy * dy)
    theta = np.arctan2(dy, dx)
    img[(r > 0.93) & (r <= 1.0)] = (0.62, 0.46, 0.22)
    img[(r > 0.82) & (r < 0.84)] = (0.35, 0.30, 0.25)
    for k in range(12):
        a = math.pi / 2 - 2 * math.pi * k / 12
        d = np.abs(np.angle(np.exp(1j * (theta - a))))
        img[(r > 0.70) & (r < 0.82) & (d < (0.035 if k % 3 else 0.06))] = (0.08, 0.07, 0.07)
    img[r < 0.04] = (0.10, 0.09, 0.09)
    return np.clip(img, 0, 1)


TEXTURES = {"wood": tex_wood, "fabric": tex_fabric, "canvas": tex_canvas, "dial": tex_dial}

# Material table: colour (sRGB display values), roughness, metallic, optional texture and alpha.
MATS = {
    "walnut": dict(colour=(0.32, 0.20, 0.12), rough=0.45, tex="wood", tile=1.5, seed=7),
    "oak": dict(colour=(0.55, 0.38, 0.22), rough=0.5, tex="wood", tile=1.5, seed=11),
    "brass": dict(colour=(0.82, 0.62, 0.28), rough=0.28, metal=1.0),
    "brassDull": dict(colour=(0.55, 0.42, 0.22), rough=0.4, metal=1.0),
    "glass": dict(colour=(0.62, 0.74, 0.78), rough=0.05, alpha=0.22),
    "dial": dict(colour=(0.93, 0.88, 0.74), rough=0.6, tex="dial", tile=1.0),
    "hand": dict(colour=(0.10, 0.09, 0.09), rough=0.35, metal=0.6),
    "iron": dict(colour=(0.22, 0.22, 0.25), rough=0.5, metal=0.8),
    "candleWax": dict(colour=(0.93, 0.90, 0.80), rough=0.6),
    "flame": dict(colour=(1.0, 0.72, 0.28), rough=0.3),
    "fabricRed": dict(colour=(0.45, 0.07, 0.08), rough=0.9, tex="fabric", tile=0.8, seed=3),
    "gold": dict(colour=(0.80, 0.60, 0.25), rough=0.35, metal=0.6),
    "canvas": dict(colour=(0.22, 0.17, 0.13), rough=0.85, tex="canvas", tile=1.0, seed=5),
    "paper": dict(colour=(0.90, 0.86, 0.76), rough=0.8),
    "bookRed": dict(colour=(0.40, 0.08, 0.08), rough=0.55),
    "bookGreen": dict(colour=(0.12, 0.25, 0.15), rough=0.55),
    "bookBrown": dict(colour=(0.30, 0.20, 0.10), rough=0.55),
}


def make_image(name, rgb):
    img = bpy.data.images.new(name, width=TEX, height=TEX, alpha=False)
    rgba = np.ones((TEX, TEX, 4), dtype=np.float32)
    rgba[..., :3] = rgb
    img.pixels.foreach_set(rgba.ravel())
    img.pack()
    return img


def make_material(key, spec):
    mat = bpy.data.materials.new(key)
    mat.use_nodes = True
    mat.use_backface_culling = False
    nt = mat.node_tree
    bsdf = nt.nodes.get("Principled BSDF")
    bsdf.inputs["Roughness"].default_value = spec.get("rough", 0.5)
    bsdf.inputs["Metallic"].default_value = spec.get("metal", 0.0)
    if spec.get("alpha", 1.0) < 1.0:
        # Transparent: the exporter reads the blend mode, and the Alpha socket supplies the factor.
        bsdf.inputs["Alpha"].default_value = spec["alpha"]
        mat.blend_method = "BLEND"
        mat.show_transparent_back = True
    if spec.get("emission"):
        # Self-lit element (lamp flame): colour and strength feed glTF emissive.
        colour, strength = spec["emission"]
        bsdf.inputs["Emission Color"].default_value = (*colour, 1.0)
        bsdf.inputs["Emission Strength"].default_value = strength
    if spec.get("tex"):
        img = make_image(key + "_tex", TEXTURES[spec["tex"]](spec))
        t = nt.nodes.new("ShaderNodeTexImage")
        t.image = img
        nt.links.new(t.outputs["Color"], bsdf.inputs["Base Color"])
    else:
        bsdf.inputs["Base Color"].default_value = (*spec["colour"], 1.0)
    return mat


def export(part, out_path):
    bpy.ops.wm.read_factory_settings(use_empty=True)
    for key, bm in part.bm.items():
        if not bm.faces:
            bm.free()
            continue
        spec = MATS[key]
        bmesh.ops.recalc_face_normals(bm, faces=list(bm.faces))
        if spec.get("tex"):
            planar_uvs(bm, spec["tile"])
        me = bpy.data.meshes.new(key)
        bm.to_mesh(me)
        bm.free()
        ob = bpy.data.objects.new(key, me)
        bpy.context.scene.collection.objects.link(ob)
        me.materials.append(make_material(key, spec))
    os.makedirs(os.path.dirname(out_path) or ".", exist_ok=True)
    bpy.ops.export_scene.gltf(filepath=out_path, export_format="GLB", use_selection=False)
    print(f"EXPORTED {out_path}")


# ---- props ------------------------------------------------------------------------------------

def build_clock():
    p = Part()
    CX, CZ = -3.4, 1.9
    # Plinth and base moulding.
    p.box("walnut", CX - 0.30, CX + 0.30, 0.00, 0.12, CZ - 0.35, CZ + 0.35, 0.006)
    p.box("walnut", CX - 0.32, CX + 0.32, 0.12, 0.18, CZ - 0.37, CZ + 0.37, 0.012)
    # Lower case: open box with side panels, back, and a front frame around the glazed door.
    p.box("walnut", CX - 0.26, CX - 0.22, 0.18, 1.36, CZ - 0.30, CZ + 0.30)   # left side
    p.box("walnut", CX + 0.22, CX + 0.26, 0.18, 1.36, CZ - 0.30, CZ + 0.30)   # right side
    p.box("walnut", CX - 0.22, CX + 0.22, 0.18, 1.36, CZ - 0.30, CZ - 0.26)   # back
    p.box("walnut", CX - 0.22, CX + 0.22, 0.18, 0.32, CZ + 0.26, CZ + 0.30)   # front bottom rail
    p.box("walnut", CX - 0.22, CX + 0.22, 1.22, 1.36, CZ + 0.26, CZ + 0.30)   # front top rail
    p.box("walnut", CX - 0.22, CX - 0.19, 0.32, 1.22, CZ + 0.26, CZ + 0.30)   # front left stile
    p.box("walnut", CX + 0.19, CX + 0.22, 0.32, 1.22, CZ + 0.26, CZ + 0.30)   # front right stile
    p.box("glass", CX - 0.19, CX + 0.19, 0.32, 1.22, CZ + 0.285, CZ + 0.29)   # glazed door (transparent)
    # Waist moulding and solid hood base.
    p.box("walnut", CX - 0.27, CX + 0.27, 1.36, 1.42, CZ - 0.31, CZ + 0.31, 0.012)
    p.box("walnut", CX - 0.23, CX + 0.23, 1.42, 2.00, CZ - 0.26, CZ + 0.26)
    # Pendulum (inside the case, visible through the glass) and weights on chains.
    p.tube("brass", (CX, 1.18, CZ + 0.10), (CX, 0.52, CZ + 0.10), 0.012, 10)
    p.sphere("brass", CX, 0.50, CZ + 0.10, 0.075)
    p.tube("iron", (CX - 0.10, 1.20, CZ + 0.02), (CX - 0.10, 0.22, CZ + 0.02), 0.035, 12)
    p.tube("iron", (CX + 0.10, 1.20, CZ + 0.02), (CX + 0.10, 0.22, CZ + 0.02), 0.035, 12)
    # Hood, cornice and columns.
    p.box("walnut", CX - 0.24, CX + 0.24, 2.00, 2.10, CZ - 0.28, CZ + 0.28, 0.012)
    p.box("walnut", CX - 0.27, CX + 0.27, 2.10, 2.42, CZ - 0.27, CZ + 0.27, 0.010)
    p.box("walnut", CX - 0.27, CX + 0.27, 2.42, 2.48, CZ - 0.29, CZ + 0.29, 0.012)
    for dx in (-0.20, 0.20):
        p.tube("brass", (CX + dx, 2.10, CZ + 0.27), (CX + dx, 2.42, CZ + 0.27), 0.028, 12)
    # Dial under a brass bezel, hands, hub.
    dz = CZ + 0.284
    p.disc_xy("dial", CX, 2.26, dz, 0.19, 40)
    p.ring_xy("brass", CX, 2.26, dz + 0.004, 0.19, 0.205, 40)
    for ang, length, width in ((math.radians(60), 0.09, 0.012), (math.radians(-30), 0.14, 0.008)):
        cx, cy = CX, 2.26
        ca, sa = math.cos(ang), math.sin(ang)
        tmp = bmesh.new()
        bmesh.ops.create_cube(tmp, size=1.0)
        for v in tmp.verts:
            lx = (0.5 if v.co.x > 0 else -0.5) * length
            ly = (0.5 if v.co.y > 0 else -0.5) * width
            wx, wy = cx + ca * lx - sa * ly, cy + sa * lx + ca * ly
            v.co = wb(wx, wy, dz + (0.014 if v.co.z > 0 else 0.008))
        p._append("hand", tmp)
    p.sphere("brass", CX, 2.26, dz + 0.012, 0.012)
    # Finials.
    p.spin("brass", CX, CZ, [(0.02, 2.48), (0.05, 2.52), (0.075, 2.58), (0.05, 2.63), (0.03, 2.66), (0.002, 2.70)], 16)
    p.sphere("brass", CX, 2.78, CZ, 0.05)
    for dx in (-0.25, 0.25):
        p.spin("brass", CX + dx, CZ, [(0.015, 2.42), (0.035, 2.46), (0.02, 2.50), (0.002, 2.53)], 12)
    return p


def build_console():
    p = Part()
    # Top, apron, drawer and turned legs (the table's own geometry, world coordinates).
    p.box("walnut", -3.60, -2.20, 0.78, 0.86, -4.70, -4.20, 0.010)
    p.box("walnut", -3.55, -2.25, 0.70, 0.78, -4.66, -4.24)
    p.box("walnut", -3.50, -2.30, 0.66, 0.74, -4.26, -4.24)           # drawer front
    p.tube("brass", (-2.90, 0.70, -4.22), (-2.90, 0.70, -4.20), 0.015, 8)   # pull (short cylinder)
    leg = [(0.045, 0.0), (0.030, 0.03), (0.022, 0.12), (0.035, 0.30), (0.024, 0.42), (0.030, 0.58), (0.040, 0.70)]
    for x in (-3.50, -2.30):
        for z in (-4.45,):
            p.spin("walnut", x, z, leg, 12)
    # Brass lamp with a glass shade.
    p.spin("brass", -2.90, -4.45, [(0.04, 0.86), (0.035, 0.90), (0.012, 0.94), (0.03, 0.98), (0.10, 1.00), (0.10, 1.02)], 14)
    p.spin("glass", -2.90, -4.45, [(0.13, 1.02), (0.14, 1.12), (0.13, 1.30), (0.10, 1.30)], 16)
    # Candlesticks with candles.
    # Candles stand at the ends of the top, clear of the watch (which lies at x -3.25 on the console).
    for x in (-3.54, -2.55):
        p.spin("brass", x, -4.45, [(0.05, 0.86), (0.03, 0.89), (0.012, 0.92), (0.012, 0.98), (0.022, 1.00), (0.002, 1.02)], 12)
        p.tube("candleWax", (x, 1.02, -4.45), (x, 1.22, -4.45), 0.011, 10)
        p.tube("flame", (x, 1.22, -4.45), (x, 1.28, -4.45), 0.006, 6)
    # Books stacked at the left end, letters at the right end.
    # The book stack moved off the tabletop to the floor beside the console, so it no longer covers the watch.
    p.box("bookRed", -2.15, -1.90, 0.00, 0.04, -4.62, -4.30, 0.004)
    p.box("bookGreen", -2.13, -1.94, 0.04, 0.08, -4.60, -4.32, 0.004)
    p.box("bookBrown", -2.16, -1.92, 0.08, 0.12, -4.58, -4.34, 0.004)
    p.box("paper", -2.45, -2.25, 0.86, 0.875, -4.62, -4.42)
    p.box("paper", -2.42, -2.22, 0.875, 0.885, -4.60, -4.44)
    return p


def build_chandelier():
    p = Part()
    # Hub lowered to y about 2.1 at z -0.8: a ceiling-height chandelier is above the camera frame.
    CX, CZ, Y = 0.0, -0.8, 2.10
    p.tube("brass", (CX, 4.20, CZ), (CX, Y + 0.02, CZ), 0.035, 10)           # chain from ceiling
    p.sphere("brass", CX, Y, CZ, 0.07)                                       # hub
    n = 8
    sockets = []
    for i in range(n):
        a = 2 * math.pi * i / n
        sockets.append((CX + 0.5 * math.cos(a), CZ + 0.5 * math.sin(a)))
    for i in range(n):  # crown ring of short segments
        a0 = 2 * math.pi * i / n
        a1 = 2 * math.pi * (i + 1) / n
        p.tube("brass", (CX + 0.5 * math.cos(a0), Y, CZ + 0.5 * math.sin(a0)),
               (CX + 0.5 * math.cos(a1), Y, CZ + 0.5 * math.sin(a1)), 0.025, 8)
    for x, z in sockets:
        p.tube("brass", (CX, Y, CZ), (x, Y, z), 0.018, 8)                    # arm
        p.tube("brass", (x, Y - 0.04, z), (x, Y + 0.02, z), 0.05, 12)        # socket
        p.tube("candleWax", (x, Y + 0.02, z), (x, Y + 0.16, z), 0.035, 12)  # candle
        p.tube("flame", (x, Y + 0.16, z), (x, Y + 0.22, z), 0.012, 8)        # flame
        p.spin("glass", x, z, [(0.065, Y + 0.06), (0.075, Y + 0.14), (0.06, Y + 0.24), (0.02, Y + 0.26)], 12)
    # A lower ring of pendant drops.
    for x, z in sockets:
        p.tube("brass", (x, Y - 0.04, z), (x, Y - 0.12, z), 0.008, 6)
        p.sphere("glass", x, Y - 0.14, z, 0.035)
    return p


def build_coat_rack():
    p = Part()
    RX, RZ = -2.70, -2.75
    p.spin("iron", RX, RZ, [(0.20, 0.0), (0.19, 0.02), (0.06, 0.05), (0.002, 0.06)], 14)
    p.tube("walnut", (RX, 0.05, RZ), (RX, 2.00, RZ), 0.03, 10)
    p.sphere("brass", RX, 2.02, RZ, 0.035)
    for i in range(3):
        a = -math.pi / 3 + i * (math.pi / 3)
        base = (RX + math.cos(a) * 0.03, 1.84, RZ + math.sin(a) * 0.03)
        tip = (RX + math.cos(a) * 0.16, 1.84, RZ + math.sin(a) * 0.16)
        p.tube("brass", base, tip, 0.018, 8)
        p.tube("brass", tip, (tip[0], 1.90, tip[2]), 0.014, 6)
    return p


def build_portrait():
    p = Part()
    # Back wall (z = -4.70), above the console. On the west wall it was hidden behind the clock from the
    # investigation camera; on the back wall it is in frame and clear of the clock. The frame projects
    # 0.06 into the room.
    x0, x1 = -3.45, -2.45
    z0, z1 = -4.70, -4.64
    y0, y1 = 1.45, 2.65
    b = 0.09
    p.box("gold", x0, x1, y1 - b, y1, z0, z1)
    p.box("gold", x0, x1, y0, y0 + b, z0, z1)
    p.box("gold", x0, x0 + b, y0, y1, z0, z1)
    p.box("gold", x1 - b, x1, y0, y1, z0, z1)
    ix0, ix1, iy0, iy1 = x0 + b, x1 - b, y0 + b, y1 - b
    # Inner walnut moulding.
    p.box("walnut", ix0, ix1, iy1 - 0.03, iy1, z0, z1 + 0.01)
    p.box("walnut", ix0, ix1, iy0, iy0 + 0.03, z0, z1 + 0.01)
    p.box("walnut", ix0, ix0 + 0.03, iy0, iy1, z0, z1 + 0.01)
    p.box("walnut", ix1 - 0.03, ix1, iy0, iy1, z0, z1 + 0.01)
    # Blank dark canvas (no subject painted).
    p.box("canvas", ix0 + 0.03, ix1 - 0.03, iy0 + 0.03, iy1 - 0.03, z1 + 0.005, z1 + 0.01)
    return p


def build_rug():
    p = Part()
    p.box("fabricRed", -1.30, 1.30, 0.00, 0.02, -0.60, 1.40)
    p.box("gold", -1.30, 1.30, 0.02, 0.03, 1.32, 1.40)
    p.box("gold", -1.30, 1.30, 0.02, 0.03, -0.60, -0.52)
    p.box("gold", -1.30, -1.22, 0.02, 0.03, -0.60, 1.40)
    p.box("gold", 1.22, 1.30, 0.02, 0.03, -0.60, 1.40)
    for i in range(12):
        x = -1.25 + i * 0.22
        p.box("gold", x, x + 0.03, 0.00, 0.01, 1.40, 1.46)
        p.box("gold", x, x + 0.03, 0.00, 0.01, -0.66, -0.60)
    return p


PROPS = [
    ("foyer_clock_blender.glb", build_clock),
    ("foyer_console_blender.glb", build_console),
    ("foyer_chandelier_blender.glb", build_chandelier),
    ("foyer_coat_rack_blender.glb", build_coat_rack),
    ("foyer_portrait_blender.glb", build_portrait),
    ("foyer_rug_blender.glb", build_rug),
]

if __name__ == "__main__":
    for name, fn in PROPS:
        export(fn(), os.path.join(OUT_DIR, name))
