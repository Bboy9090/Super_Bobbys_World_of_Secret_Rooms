"""Model the foyer grandfather clock in Blender and export it as glTF 2.0 (GLB).

Run from the export root:
  blender -b --factory-startup --python scripts/blender/build_foyer_clock.py -- assets/models/foyer_clock_blender.glb

Position matches the procedural footprint in src/foyerEnvironment3d.mjs (centre x=-3.4, z=1.9, against the
west wall, facing the room, +z). Coordinates are world (runtime) coordinates; Blender (x, y, z) -> (x, -z, y)
and the exporter maps back to glTF Y-up, so the runtime needs no node transform for this asset.

Materials: walnut case (generated grain), brass fittings, glazed door (opaque tint, see limitations),
dial (generated paper texture), dark steel hands, iron weights.
"""
import math
import os
import sys

import bmesh
import bpy
import numpy as np

ARGS = sys.argv[sys.argv.index("--") + 1:] if "--" in sys.argv else []
OUT = ARGS[0] if ARGS else "assets/models/foyer_clock_blender.glb"
CX, CZ = -3.4, 1.9
TEX = 512

MATS = {
    "walnut": dict(colour=(0.32, 0.20, 0.12), rough=0.45, metal=0.0, tex="wood"),
    "brass": dict(colour=(0.82, 0.62, 0.28), rough=0.28, metal=1.0, tex=None),
    "glass": dict(colour=(0.52, 0.62, 0.68), rough=0.08, metal=0.0, tex=None),
    "dial": dict(colour=(0.93, 0.88, 0.74), rough=0.6, metal=0.0, tex="dial"),
    "hand": dict(colour=(0.10, 0.09, 0.09), rough=0.35, metal=0.6, tex=None),
    "iron": dict(colour=(0.22, 0.22, 0.25), rough=0.5, metal=0.8, tex=None),
}
BM = {k: bmesh.new() for k in MATS}


def wb(x, y, z):
    return (x, -z, y)


def _append(dst, src):
    mp = {v: dst.verts.new(v.co) for v in src.verts}
    dst.verts.ensure_lookup_table()
    for f in src.faces:
        try:
            dst.faces.new([mp[v] for v in f.verts])
        except ValueError:
            pass


def box(mat, x0, x1, y0, y1, z0, z1, bevel=0.006):
    tmp = bmesh.new()
    bmesh.ops.create_cube(tmp, size=1.0)
    for v in tmp.verts:
        v.co = wb(x0 if v.co.x < 0 else x1, y0 if v.co.z < 0 else y1, z0 if v.co.y < 0 else z1)
    # Vertex y of create_cube maps to world z after wb(); keep the mapping explicit:
    if bevel:
        bmesh.ops.bevel(tmp, geom=list(tmp.edges), offset=bevel, segments=2, affect="EDGES")
    _append(BM[mat], tmp)
    tmp.free()


def cyl(mat, cx, cz, r, y0, y1, n=16):
    tmp = bmesh.new()
    bmesh.ops.create_cone(tmp, cap_ends=True, cap_tris=False, segments=n, radius1=r, radius2=r, depth=y1 - y0)
    bx, by, bz = wb(cx, (y0 + y1) / 2, cz)
    for v in tmp.verts:
        v.co = (v.co.x + bx, v.co.y + by, v.co.z + bz)
    _append(BM[mat], tmp)
    tmp.free()


def spin(mat, cx, cz, profile, n=20):
    """Turned solid: profile is [(radius, y), ...] from bottom to top, revolved about the vertical axis."""
    bm = BM[mat]
    rings = []
    for r, y in profile:
        ring = []
        for i in range(n):
            a = 2 * math.pi * i / n
            ring.append(bm.verts.new(wb(cx + r * math.cos(a), y, cz + r * math.sin(a))))
        rings.append(ring)
    for k in range(len(rings) - 1):
        a, b = rings[k], rings[k + 1]
        for i in range(n):
            j = (i + 1) % n
            try:
                bm.faces.new([a[i], a[j], b[j], b[i]])
            except ValueError:
                pass
    bm.verts.ensure_lookup_table()


def disc(mat, cx, cy, z, r, n=32):
    """Flat disc in the world XY plane at height z (single winding; the dial is only read from the front)."""
    bm = BM[mat]
    c = bm.verts.new(wb(cx, cy, z))
    ring = [bm.verts.new(wb(cx + r * math.cos(2 * math.pi * i / n), cy + r * math.sin(2 * math.pi * i / n), z)) for i in range(n)]
    for i in range(n):
        j = (i + 1) % n
        bm.faces.new([c, ring[i], ring[j]])


def sphere(mat, cx, cy, cz, r):
    tmp = bmesh.new()
    bmesh.ops.create_icosphere(tmp, subdivisions=2, radius=r)
    bx, by, bz = wb(cx, cy, cz)
    for v in tmp.verts:
        v.co = (v.co.x + bx, v.co.y + by, v.co.z + bz)
    _append(BM[mat], tmp)
    tmp.free()


def bar(mat, xc, yc, length, width, angle, z0, z1):
    """Rotated rectangle in the world XY plane, extruded from z0 to z1 (clock hands)."""
    tmp = bmesh.new()
    bmesh.ops.create_cube(tmp, size=1.0)
    ca, sa = math.cos(angle), math.sin(angle)
    for v in tmp.verts:
        sx = 0.5 if v.co.x > 0 else -0.5
        sy = 0.5 if v.co.y > 0 else -0.5
        sz = z1 if v.co.z > 0 else z0
        lx, ly = sx * length, sy * width
        wx = xc + ca * lx - sa * ly
        wy = yc + sa * lx + ca * ly
        v.co = wb(wx, wy, sz)
    _append(BM[mat], tmp)
    tmp.free()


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


def periodic_noise(rng, size, beta):
    f = np.fft.fftfreq(size)
    fx, fy = np.meshgrid(f, f)
    radius = np.sqrt(fx * fx + fy * fy)
    radius[0, 0] = 1.0
    spec = np.fft.fft2(rng.standard_normal((size, size))) / radius ** beta
    spec[0, 0] = 0
    out = np.real(np.fft.ifft2(spec))
    return out / (np.max(np.abs(out)) or 1.0)


def wood_texture(colour, seed):
    rng = np.random.default_rng(seed)
    u = np.arange(TEX) / TEX
    uu, vv = np.meshgrid(u, u)
    warp = periodic_noise(rng, TEX, 2.6)
    rings = (0.5 + 0.5 * np.sin(2 * np.pi * (14 * uu + 1.2 * warp))) ** 3
    streak = 0.5 + 0.5 * np.sin(2 * np.pi * (120 * vv + 1.5 * periodic_noise(rng, TEX, 1.0)))
    shade = 0.70 + 0.30 * rings + 0.10 * streak + 0.03 * periodic_noise(rng, TEX, 2.8)
    return np.clip(shade[..., None] * np.array(colour)[None, None, :], 0, 1)


def dial_texture(colour):
    """Cream dial: 12 hour ticks, a fine minute track and a brass-coloured outer ring."""
    img = np.zeros((TEX, TEX, 3))
    img[:] = colour
    yy, xx = np.mgrid[0:TEX, 0:TEX]
    cx = cy = TEX / 2
    dx, dy = (xx + 0.5 - cx) / (TEX / 2), (cy - (yy + 0.5)) / (TEX / 2)
    r = np.sqrt(dx * dx + dy * dy)
    theta = np.arctan2(dy, dx)
    ring = (r > 0.93) & (r <= 1.0)
    img[ring] = (0.62, 0.46, 0.22)
    track = (r > 0.82) & (r < 0.84)
    img[track] = (0.35, 0.30, 0.25)
    for k in range(12):
        a = math.pi / 2 - 2 * math.pi * k / 12
        d = np.abs(np.angle(np.exp(1j * (theta - a))))
        tick = (r > 0.70) & (r < 0.82) & (d < (0.035 if k % 3 else 0.06))
        img[tick] = (0.08, 0.07, 0.07)
    centre = r < 0.04
    img[centre] = (0.10, 0.09, 0.09)
    return np.clip(img, 0, 1)


def make_image(name, rgb):
    img = bpy.data.images.new(name, width=TEX, height=TEX, alpha=False)
    rgba = np.ones((TEX, TEX, 4), dtype=np.float32)
    rgba[..., :3] = rgb
    img.pixels.foreach_set(rgba.ravel())
    img.pack()
    return img


def build():
    # Plinth and base moulding.
    box("walnut", CX - 0.30, CX + 0.30, 0.00, 0.12, CZ - 0.35, CZ + 0.35)
    box("walnut", CX - 0.32, CX + 0.32, 0.12, 0.18, CZ - 0.37, CZ + 0.37, bevel=0.012)
    # Tapered trunk (two stacked sections) and waist moulding.
    box("walnut", CX - 0.26, CX + 0.26, 0.18, 1.30, CZ - 0.30, CZ + 0.30)
    box("walnut", CX - 0.27, CX + 0.27, 1.30, 1.36, CZ - 0.31, CZ + 0.31, bevel=0.012)
    box("walnut", CX - 0.23, CX + 0.23, 1.36, 2.00, CZ - 0.26, CZ + 0.26)
    # Trunk door frame (proud of the front face) and glass.
    fz = CZ + 0.26
    box("walnut", CX - 0.20, CX + 0.20, 0.28, 0.32, fz, fz + 0.02)           # lower rail
    box("walnut", CX - 0.20, CX + 0.20, 1.72, 1.80, fz, fz + 0.02)           # top rail
    box("walnut", CX - 0.20, CX - 0.17, 0.32, 1.72, fz, fz + 0.02)           # left stile
    box("walnut", CX + 0.17, CX + 0.20, 0.32, 1.72, fz, fz + 0.02)           # right stile
    box("glass", CX - 0.17, CX + 0.17, 0.32, 1.72, fz, fz + 0.01, bevel=0.0)
    # Pendulum: rod, brass bob and crutch, seen through the glass.
    cyl("brass", CX, CZ + 0.10, 0.012, 0.52, 1.18, 10)
    sphere("brass", CX, 0.50, CZ + 0.10, 0.075)
    # Weights on the back, hung behind the glass.
    cyl("iron", CX - 0.10, CZ + 0.02, 0.035, 0.22, 0.52, 14)
    cyl("iron", CX + 0.10, CZ + 0.02, 0.035, 0.22, 0.52, 14)
    # Hood: bevelled box, arched top and dial.
    box("walnut", CX - 0.24, CX + 0.24, 2.00, 2.10, CZ - 0.28, CZ + 0.28, bevel=0.012)
    box("walnut", CX - 0.27, CX + 0.27, 2.10, 2.42, CZ - 0.27, CZ + 0.27, bevel=0.010)
    box("walnut", CX - 0.27, CX + 0.27, 2.42, 2.48, CZ - 0.29, CZ + 0.29, bevel=0.012)
    # Hood columns on the front corners.
    for dx in (-0.20, 0.20):
        cyl("brass", CX + dx, fz + 0.01, 0.028, 2.10, 2.42, 12)
    # Dial sits on the hood front, under a brass bezel.
    dial_z = CZ + 0.28
    disc("dial", CX, 2.26, dial_z + 0.004, 0.19, 40)
    # Brass bezel: a thin ring just proud of the dial.
    ring_bezel = bmesh.new()
    for k in range(40):
        a0 = 2 * math.pi * k / 40
        a1 = 2 * math.pi * (k + 1) / 40
        r0, r1 = 0.19, 0.205
        p = [wb(CX + r * math.cos(a), 2.26 + r * math.sin(a), dial_z + 0.006)
             for r, a in ((r0, a0), (r1, a0), (r1, a1), (r0, a1))]
        vs = [BM["brass"].verts.new(q) for q in p]
        BM["brass"].faces.new(vs)
    # Hands: hour and minute, pivoting at the dial centre.
    bar("hand", CX, 2.26, 0.09, 0.012, math.radians(60), dial_z + 0.008, dial_z + 0.014)
    bar("hand", CX, 2.26, 0.14, 0.008, math.radians(-30), dial_z + 0.010, dial_z + 0.016)
    sphere("brass", CX, 2.26, dial_z + 0.012, 0.012)
    # Finial: turned urn and ball on top of the hood.
    spin("brass", CX, CZ, [(0.02, 2.48), (0.05, 2.52), (0.075, 2.58), (0.05, 2.63), (0.03, 2.66), (0.0, 2.70)], 16)
    sphere("brass", CX, 2.78, CZ, 0.05)
    # Side finials on the hood.
    for dx in (-0.25, 0.25):
        spin("brass", CX + dx, CZ, [(0.015, 2.42), (0.035, 2.46), (0.02, 2.50), (0.0, 2.53)], 12)


def make_objects():
    for key, bm in BM.items():
        if not bm.faces:
            continue
        spec = MATS[key]
        bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
        if spec["tex"]:
            planar_uvs(bm, 0.9)
        me = bpy.data.meshes.new(f"clock_{key}")
        bm.to_mesh(me)
        bm.free()
        ob = bpy.data.objects.new(f"clock_{key}", me)
        bpy.context.scene.collection.objects.link(ob)
        mat = bpy.data.materials.new(key)
        mat.use_nodes = True
        nt = mat.node_tree
        bsdf = nt.nodes.get("Principled BSDF")
        bsdf.inputs["Roughness"].default_value = spec["rough"]
        bsdf.inputs["Metallic"].default_value = spec["metal"]
        if spec["tex"] == "wood":
            img = make_image("tex_walnut", wood_texture(spec["colour"], 7))
        elif spec["tex"] == "dial":
            img = make_image("tex_dial", dial_texture(spec["colour"]))
        else:
            img = None
        if img is not None:
            t = nt.nodes.new("ShaderNodeTexImage")
            t.image = img
            nt.links.new(t.outputs["Color"], bsdf.inputs["Base Color"])
        else:
            bsdf.inputs["Base Color"].default_value = (*spec["colour"], 1.0)
        me.materials.append(mat)


def main():
    bpy.ops.wm.read_factory_settings(use_empty=True)
    build()
    make_objects()
    bpy.ops.export_scene.gltf(filepath=OUT, export_format="GLB", use_selection=False)
    print(f"EXPORTED {OUT}")


main()
