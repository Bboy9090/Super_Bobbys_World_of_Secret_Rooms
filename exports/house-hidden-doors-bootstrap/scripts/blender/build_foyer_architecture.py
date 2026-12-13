"""Model the foyer architecture in Blender and export it as glTF 2.0 (GLB).

Run from the export root:
  blender -b --factory-startup --python scripts/blender/build_foyer_architecture.py -- assets/models/foyer_architecture.glb

Coordinates follow the runtime world (src/foyerEnvironment3d.mjs): Y is up, metres,
room x in [-4, 4], z in [-5, 4.5]. Blender is Z-up, so a world point (x, y, z) is
placed at Blender (x, -z, y); the glTF exporter (Y-up) maps it back to (x, y, z).

Scope: architecture only (floor, walls, wainscot, cornice, pinned wall seam,
fluted columns, archway, double doors, grand staircase). Furniture, chandelier and
other props are not modelled here.

Materials mirror MATERIALS in foyerEnvironment3d.mjs (base colour). Roughness and
metallic are approximations of the runtime kinds (wood, metal, stone, fabric).
"""
import math
import sys

import bmesh
import bpy

ARGS = sys.argv[sys.argv.index("--") + 1:] if "--" in sys.argv else []
OUT = ARGS[0] if ARGS else "assets/models/foyer_architecture.glb"

# name: (base colour, roughness, metallic)   [kind mapping: wood/fabric/stone rough, metal shiny]
MATERIALS = {
    "walnut": ((0.32, 0.20, 0.12), 0.45, 0.0),
    "oak": ((0.42, 0.28, 0.16), 0.40, 0.0),
    "floor": ((0.36, 0.24, 0.14), 0.42, 0.0),
    "floorDark": ((0.26, 0.17, 0.10), 0.45, 0.0),
    "wainscot": ((0.30, 0.20, 0.14), 0.50, 0.0),
    "brass": ((0.90, 0.68, 0.30), 0.30, 1.0),
    "brassDull": ((0.62, 0.46, 0.22), 0.40, 1.0),
    "stone": ((0.46, 0.43, 0.45), 0.85, 0.0),
    "plaster": ((0.24, 0.20, 0.28), 0.90, 0.0),
    "seam": ((0.04, 0.03, 0.03), 0.9, 0.0),
    "recess": ((0.03, 0.025, 0.05), 0.95, 0.0),
    "candleWax": ((0.95, 0.90, 0.78), 0.5, 0.0),
}

# One bmesh per material key; every object is then exported with its own material.
BM = {key: bmesh.new() for key in MATERIALS}


def to_blender(x, y, z):
    return (x, -z, y)


def add_box(mat, x0, x1, y0, y1, z0, z1):
    """Axis-aligned box in world coordinates (same arguments as the runtime box())."""
    bm = BM[mat]
    bmx0, bmx1 = x0, x1
    bmy0, bmy1 = -z1, -z0
    bmz0, bmz1 = y0, y1
    tmp = bmesh.new()
    bmesh.ops.create_cube(tmp, size=1.0)
    for v in tmp.verts:
        v.co = (
            bmx0 if v.co.x < 0 else bmx1,
            bmy0 if v.co.y < 0 else bmy1,
            bmz0 if v.co.z < 0 else bmz1,
        )
    _append(bm, tmp)
    tmp.free()


def add_cylinder(mat, cx, cz, radius, y0, y1, segments):
    """Vertical cylinder centred on world (cx, cz), from height y0 to y1."""
    bm = BM[mat]
    tmp = bmesh.new()
    bmesh.ops.create_cone(
        tmp, cap_ends=True, cap_tris=False, segments=segments,
        radius1=radius, radius2=radius, depth=y1 - y0,
    )
    bx, by, bz = to_blender(cx, (y0 + y1) / 2, cz)
    for v in tmp.verts:
        v.co = (v.co.x + bx, v.co.y + by, v.co.z + bz)
    _append(bm, tmp)
    tmp.free()


def _append(dst, src):
    mapping = {}
    for v in src.verts:
        mapping[v] = dst.verts.new(v.co)
    dst.verts.ensure_lookup_table()
    for f in src.faces:
        try:
            dst.faces.new([mapping[v] for v in f.verts])
        except ValueError:
            pass  # duplicate face after merging; ignore


def build():
    ROOM = dict(x0=-4, x1=4, z0=-5, z1=4.5, h=4.2)
    box, cyl = add_box, add_cylinder

    # Floor and inlaid boards.
    box("floor", ROOM["x0"], ROOM["x1"], -0.1, 0, ROOM["z0"], ROOM["z1"])
    for i in range(9):
        z = -4.6 + i * 1.1
        box("floorDark", ROOM["x0"], ROOM["x1"], 0, 0.005, z, z + 0.04)
    for i in range(8):
        x = -3.5 + i
        box("floorDark", x, x + 0.03, 0, 0.004, ROOM["z0"], ROOM["z1"])

    # Ceiling and walls (back wall split around the archway).
    box("plaster", ROOM["x0"], ROOM["x1"], ROOM["h"], ROOM["h"] + 0.15, ROOM["z0"], ROOM["z1"])
    box("plaster", -4.15, -4.0, 0, ROOM["h"], ROOM["z0"], ROOM["z1"])
    box("plaster", 4.0, 4.15, 0, ROOM["h"], ROOM["z0"], ROOM["z1"])
    box("plaster", -4.0, -1.1, 0, ROOM["h"], ROOM["z0"], -4.7)
    box("plaster", 1.1, 4.0, 0, ROOM["h"], ROOM["z0"], -4.7)
    box("plaster", -1.1, 1.1, 3.7, ROOM["h"], ROOM["z0"], -4.7)

    # Wainscot with raised panels on the side walls and back wall.
    box("wainscot", -4.05, -4.0, 0, 1.0, ROOM["z0"], ROOM["z1"])
    box("wainscot", 4.0, 4.05, 0, 1.0, ROOM["z0"], ROOM["z1"])
    for i in range(4):
        z = -3.8 + i * 1.6
        box("wainscot", -4.07, -4.05, 0.18, 0.82, z, z + 1.2)
        box("wainscot", 4.05, 4.07, 0.18, 0.82, z, z + 1.2)
    box("wainscot", -4.0, -1.1, 0, 1.0, -4.72, -4.7)
    box("wainscot", 1.1, 4.0, 0, 1.0, -4.72, -4.7)
    box("brassDull", -4.12, -4.0, 0, 0.14, ROOM["z0"], ROOM["z1"])
    box("brassDull", 4.0, 4.12, 0, 0.14, ROOM["z0"], ROOM["z1"])
    box("brassDull", -4.0, -1.1, 0, 0.14, -4.78, -4.7)
    box("brassDull", 1.1, 4.0, 0, 0.14, -4.78, -4.7)

    # Cornice and crown moulding.
    box("stone", -4.16, -4.0, 3.95, 4.2, ROOM["z0"], ROOM["z1"])
    box("stone", 4.0, 4.16, 3.95, 4.2, ROOM["z0"], ROOM["z1"])
    box("brassDull", -4.2, -4.0, 3.82, 3.95, ROOM["z0"], ROOM["z1"])
    box("brassDull", 4.0, 4.2, 3.82, 3.95, ROOM["z0"], ROOM["z1"])

    # Pinned architectural wall seam (hairline panel outline, west wall).
    box("seam", -4.004, -4.0, 0.9, 1.9, -3.72, -3.68)
    box("seam", -4.004, -4.0, 1.88, 1.92, -3.9, -3.5)

    # Fluted columns: plinth, shaft, capital, brass collar.
    for cx in (-1.3, 1.3):
        box("stone", cx - 0.2, cx + 0.2, 0, 0.2, -4.85, -4.45)
        cyl("stone", cx, -4.65, 0.16, 0.2, 3.7, 12)
        box("stone", cx - 0.22, cx + 0.22, 3.7, 3.82, -4.87, -4.43)
        cyl("brassDull", cx, -4.65, 0.09, 3.82, 3.9, 10)

    # Archway: dark recess, voussoirs and brass band.
    box("recess", -1.1, 1.1, 0, 3.7, -5.3, -5.0)
    spring_y, r = 2.6, 1.1
    for i in range(13):
        a = math.pi * i / 12
        cx = math.cos(a) * (r + 0.11)
        cy = spring_y + math.sin(a) * (r + 0.11)
        box("stone", cx - 0.16, cx + 0.16, cy - 0.16, cy + 0.16, -4.78, -4.5)
        box("brassDull", cx - 0.2, cx + 0.2, cy - 0.2, cy + 0.2, -4.5, -4.47)
    box("stone", -1.3, -1.1, 0, spring_y, -4.78, -4.5)
    box("stone", 1.1, 1.3, 0, spring_y, -4.78, -4.5)

    # Double doors: frame, two moulded panels per leaf, turned handles.
    for side in (-1, 1):
        x0 = -1.1 if side < 0 else 0.01
        x1 = -0.01 if side < 0 else 1.1
        box("walnut", x0, x1, 0, 2.6, -4.9, -4.84)
        for py0, py1 in ((0.15, 1.2), (1.35, 2.4)):
            box("walnut", x0 + 0.1, x1 - 0.1, py0, py1, -4.84, -4.82)
            box("oak", x0 + 0.16, x1 - 0.16, py0 + 0.06, py1 - 0.06, -4.82, -4.8)
        hx = x1 - 0.08 if side < 0 else x0 + 0.08
        cyl("brass", hx, -4.76, 0.035, 0.98, 1.12, 10)
        box("brass", hx - 0.01, hx + 0.01, 1.0, 1.1, -4.79, -4.72)

    # Grand staircase: oak treads, walnut nosings, turned balusters, rail.
    steps = 9
    for i in range(steps):
        top = 0.2 * (i + 1)
        zf = 1.2 - i * 0.36
        box("oak", 2.4, 3.9, 0, top, zf - 0.36, zf)
        box("walnut", 2.4, 3.9, top - 0.02, top + 0.02, zf - 0.36, zf + 0.02)
        bx = 2.36
        cyl("walnut", bx, zf - 0.18, 0.045, top, top + 0.42, 10)
        cyl("brass", bx, zf - 0.18, 0.06, top + 0.2, top + 0.24, 10)
    cyl("walnut", 2.36, 1.2 - 0.18, 0.08, 0, 1.1, 12)  # newel
    for i in range(steps - 1):
        top = 0.2 * (i + 1)
        zf = 1.2 - i * 0.36
        box("walnut", 2.34, 2.42, top + 0.44, top + 0.52, zf - 0.36, zf - 0.27)  # rail sections


# --- Textures -----------------------------------------------------------------
# Generated procedurally in Python and packed into the GLB as base-colour images.
# Noise is periodic (FFT-filtered), so each texture tiles seamlessly.
TEXTURE_SIZE = 512
TILE_METRES = {"wood": 1.5, "stone": 2.0}
KIND = {
    "walnut": "wood", "oak": "wood", "floor": "wood", "floorDark": "wood", "wainscot": "wood",
    "stone": "stone", "plaster": "stone",
}


def periodic_noise(rng, size, beta):
    """Periodic 2D noise in [-1, 1] with a 1/f^beta power spectrum."""
    import numpy as np
    field = rng.standard_normal((size, size))
    f = np.fft.fftfreq(size)
    fx, fy = np.meshgrid(f, f)
    radius = np.sqrt(fx * fx + fy * fy)
    radius[0, 0] = 1.0
    spec = np.fft.fft2(field) / radius ** beta
    spec[0, 0] = 0
    out = np.real(np.fft.ifft2(spec))
    out /= np.max(np.abs(out)) or 1.0
    return out


def make_wood(colour, seed):
    """Sharper grain: more growth rings, light warp, high-contrast ring and fibre bands."""
    import numpy as np
    rng = np.random.default_rng(seed)
    n = TEXTURE_SIZE
    u = np.arange(n) / n
    uu, vv = np.meshgrid(u, u)           # uu: across grain, vv: along grain
    warp = periodic_noise(rng, n, 2.6)   # smoother warp = crisp rings, not blur
    rings = 0.5 + 0.5 * np.sin(2 * np.pi * (14 * uu + 1.2 * warp))
    rings = rings ** 3                   # narrow dark late-wood lines
    fine = periodic_noise(rng, n, 1.0)
    streak = 0.5 + 0.5 * np.sin(2 * np.pi * (120 * vv + 1.5 * fine))
    shade = 0.70 + 0.30 * rings + 0.10 * streak + 0.03 * periodic_noise(rng, n, 2.8)
    return np.clip(shade[..., None] * np.array(colour)[None, None, :], 0, 1)


def make_stone(colour, seed):
    import numpy as np
    rng = np.random.default_rng(seed)
    n = TEXTURE_SIZE
    mottle = periodic_noise(rng, n, 2.4) * 0.07 + periodic_noise(rng, n, 1.4) * 0.04
    grit = rng.standard_normal((n, n)) * 0.015
    shade = 1.0 + mottle + grit
    return np.clip(shade[..., None] * np.array(colour)[None, None, :], 0, 1)


def image_from_array(name, rgb):
    import numpy as np
    n = rgb.shape[0]
    img = bpy.data.images.new(name, width=n, height=n, alpha=False)
    rgba = np.ones((n, n, 4), dtype=np.float32)
    rgba[..., :3] = rgb
    img.pixels.foreach_set(rgba.ravel())
    img.pack()
    return img


def planar_uvs(bm, tile):
    """Project UVs from world-aligned planes: the face's dominant normal axis picks the plane."""
    uv_layer = bm.loops.layers.uv.new("UVMap")
    for face in bm.faces:
        n = face.normal
        ax, ay, az = abs(n.x), abs(n.y), abs(n.z)
        for loop in face.loops:
            p = loop.vert.co
            if ax >= ay and ax >= az:
                uv = (p.y, p.z)
            elif ay >= az:
                uv = (p.x, p.z)
            else:
                uv = (p.x, p.y)
            loop[uv_layer].uv = (uv[0] / tile, uv[1] / tile)


def textured_material(key, colour, rough, metal):
    kind = KIND[key]
    seed = sum(ord(c) for c in key)
    rgb = make_wood(colour, seed) if kind == "wood" else make_stone(colour, seed)
    img = image_from_array(f"tex_{key}", rgb)
    # Base-colour data is authored as sRGB display values; the glTF convention (sRGB base colour)
    # is applied by the runtime loader, so the image keeps Blender's default colour space here.
    mat = bpy.data.materials.new(name=key)
    mat.use_nodes = True
    nt = mat.node_tree
    bsdf = nt.nodes.get("Principled BSDF")
    tex = nt.nodes.new("ShaderNodeTexImage")
    tex.image = img
    nt.links.new(tex.outputs["Color"], bsdf.inputs["Base Color"])
    bsdf.inputs["Roughness"].default_value = rough
    bsdf.inputs["Metallic"].default_value = metal
    return mat, kind


def make_objects():
    for key, bm in BM.items():
        if not bm.faces:
            bm.free()
            continue
        colour, rough, metal = MATERIALS[key]
        bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
        if key in KIND:
            planar_uvs(bm, TILE_METRES[KIND[key]])
        mesh = bpy.data.meshes.new(f"arch_{key}")
        bm.to_mesh(mesh)
        bm.free()
        obj = bpy.data.objects.new(f"arch_{key}", mesh)
        bpy.context.scene.collection.objects.link(obj)
        if key in KIND:
            mat, _ = textured_material(key, colour, rough, metal)
        else:
            mat = bpy.data.materials.new(name=key)
            mat.use_nodes = True
            bsdf = mat.node_tree.nodes.get("Principled BSDF")
            bsdf.inputs["Base Color"].default_value = (*colour, 1.0)
            bsdf.inputs["Roughness"].default_value = rough
            bsdf.inputs["Metallic"].default_value = metal
        mesh.materials.append(mat)


def main():
    bpy.ops.wm.read_factory_settings(use_empty=True)
    build()
    make_objects()
    bpy.ops.export_scene.gltf(filepath=OUT, export_format="GLB", use_selection=False)
    print(f"EXPORTED {OUT}")


main()
