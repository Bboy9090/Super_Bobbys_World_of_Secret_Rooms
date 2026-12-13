"""Render Blender passes of the foyer architecture and apply the runtime shader math.

Passes (EEVEE): Depth (view-space Z), Normal, Diffuse Colour (albedo), Object Index (material id).
Shading is the runtime FRAG model from src/foyerEnvironment3d.mjs, evaluated per pixel in
runtime world coordinates (Blender (x, y, z) -> runtime (x, z, -y)).
Usage: blender -b --factory-startup --python render_matched_foyer.py -- <glb> <outdir>
"""
import glob
import math
import os
import sys

import bpy
import numpy as np

GLB, OUTDIR = sys.argv[sys.argv.index("--") + 1:][:2]
os.makedirs(OUTDIR, exist_ok=True)
W, H = 1000, 500

# Runtime constants (FOYER_CAMERA, FOYER_KEY_LIGHT, FOYER_FILL_LIGHT, MATERIALS s/sh, ambient).
EYE = np.array([0.0, 0.92, 4.0])
KEY_POS = np.array([0.0, 3.2, 0.2]); KEY_COL = np.array([1.0, 0.74, 0.42]); KEY_POW = 1.35
FILL_POS = np.array([-3.4, 3.0, 2.2]); FILL_COL = np.array([0.5, 0.66, 1.0]); FILL_POW = 0.75
SPEC = {"walnut": (0.3, 28), "oak": (0.35, 32), "floor": (0.4, 40), "floorDark": (0.35, 40),
        "wainscot": (0.25, 20), "brass": (1.1, 60), "brassDull": (0.7, 40), "iron": (0.8, 40),
        "stone": (0.12, 8), "plaster": (0.08, 6), "seam": (0.0, 1), "recess": (0.0, 1),
        "candleWax": (0.15, 10)}
KEYS = sorted(SPEC.keys())

bpy.ops.wm.read_factory_settings(use_empty=True)
bpy.ops.import_scene.gltf(filepath=GLB)
# The glTF importer marks base-colour images sRGB; the runtime uses the stored values unchanged.
for _img in bpy.data.images:
    if _img.name.startswith("tex_") or _img.source == "FILE" or _img.packed_file is not None:
        _img.colorspace_settings.name = "Non-Color"

# Object pass index = material id; metallic off so the diffuse pass carries the colour.
for obj in bpy.context.scene.objects:
    if obj.type != "MESH":
        continue
    key = obj.name.replace("arch_", "")
    obj.pass_index = KEYS.index(key) + 1 if key in KEYS else 0
    for slot in obj.material_slots:
        bsdf = slot.material.node_tree.nodes.get("Principled BSDF")
        if bsdf:
            bsdf.inputs["Metallic"].default_value = 0.0

# Camera: runtime view (eye (0,0.92,4) looking at (0,0.92,-5)); Blender (x,-z,y).
cam_data = bpy.data.cameras.new("cam")
cam_data.sensor_fit = "VERTICAL"
cam_data.sensor_height = 24.0
cam_data.lens = 24.0 / (2 * math.tan(math.radians(18)))
cam_data.clip_start, cam_data.clip_end = 0.1, 40
cam = bpy.data.objects.new("cam", cam_data)
bpy.context.scene.collection.objects.link(cam)
cam.location = (0.0, -4.0, 0.92)
cam.rotation_euler = (math.radians(90), 0.0, 0.0)
bpy.context.scene.camera = cam

scene = bpy.context.scene
scene.render.resolution_x = W
scene.render.resolution_y = H
scene.render.resolution_percentage = 100
try:
    scene.render.engine = "BLENDER_EEVEE_NEXT"
except TypeError:
    scene.render.engine = "BLENDER_EEVEE"

vl = scene.view_layers[0]
vl.use_pass_z = True
vl.use_pass_normal = True
vl.use_pass_diffuse_color = True


# Compositor: write each pass as a single-layer EXR so Blender can read it back.
scene.use_nodes = True
tree = scene.node_tree
for n in list(tree.nodes):
    tree.nodes.remove(n)
rl = tree.nodes.new("CompositorNodeRLayers")
rl.scene = scene
rl.layer = vl.name
fo = tree.nodes.new("CompositorNodeOutputFile")
fo.base_path = OUTDIR
fo.format.file_format = "OPEN_EXR"
fo.format.color_depth = "32"
fo.file_slots.clear()
bpy.context.view_layer.update()
def socket(*cands):
    names = [o.name for o in rl.outputs]
    for c in cands:
        if c in names:
            return rl.outputs[names.index(c)]
    raise RuntimeError(f"no render-layer socket among {cands}: {[o.name for o in rl.outputs]}")
passes = [("depth", socket("Depth", "Z")), ("normal", socket("Normal")),
          ("albedo", socket("DiffCol", "Diffuse Color"))]
for i, (name, sock) in enumerate(passes):
    fo.file_slots.new(name)
    tree.links.new(sock, fo.inputs[i])

print("LINKS", [(l.from_socket.name, l.to_socket.name, l.to_node.name) for l in tree.links])
print("FO_INPUTS", [(i.name, i.is_linked) for i in fo.inputs])
bpy.ops.render.render(write_still=False)
print("PASSES_RENDERED")

def load_pass(name):
    path = sorted(glob.glob(os.path.join(OUTDIR, f"{name}*.exr")))[-1]
    img = bpy.data.images.load(path, check_existing=False)
    arr = np.array(img.pixels[:], dtype=np.float32).reshape(img.size[1], img.size[0], 4)
    return arr[::-1]  # Blender rows are bottom-up; flip to top-down like the canvas

depth = load_pass("depth")[..., 0]
normal_b = load_pass("normal")[..., :3]
albedo = load_pass("albedo")[..., :3]
full_depth = depth.copy()
import shutil
shutil.copy(sorted(glob.glob(os.path.join(OUTDIR, "depth*.exr")))[-1], os.path.join(OUTDIR, "depth_full.exr"))
meshes = [o for o in bpy.context.scene.objects if o.type == "MESH"]
index = np.zeros((H, W), dtype=int)
best = np.full((H, W), np.inf)
for key in KEYS:
    objs = [o for o in meshes if o.name == f"arch_{key}"]
    if not objs:
        continue
    for o in meshes:
        o.hide_render = o not in objs
    bpy.ops.render.render(write_still=False)
    shutil.copy(sorted(glob.glob(os.path.join(OUTDIR, "depth0001.exr")))[-1], os.path.join(OUTDIR, f"depth_{key}.exr"))
    d = np.array(bpy.data.images.load(os.path.join(OUTDIR, f"depth_{key}.exr"), check_existing=False).pixels[:], dtype=np.float32)
    d = d.reshape(H, W, 4)[::-1][..., 0]
    ok = (d < 1e5) & (np.abs(d - full_depth) <= 2e-3 * np.maximum(full_depth, 1.0))
    closer = ok & (np.abs(d - full_depth) < best)
    best[closer] = np.abs(d - full_depth)[closer]
    index[closer] = KEYS.index(key) + 1
for o in meshes:
    o.hide_render = False
print("MATERIAL_ID_COVERAGE", round(float((index > 0).mean()), 4))

# Reconstruct world positions from depth and the camera's pixel rays.
tan_y = math.tan(math.radians(18)); tan_x = tan_y * (W / H)
cols = (np.arange(W) + 0.5) / W
rows = (np.arange(H) + 0.5) / H
ndc_x = (2 * cols - 1)[None, :] * np.ones((H, 1))
ndc_y = (1 - 2 * rows)[:, None] * np.ones((1, W))
dir_cam = np.stack([ndc_x * tan_x, ndc_y * tan_y, -np.ones((H, W))], axis=-1)
pos_cam = dir_cam * depth[..., None]
M = np.array(cam.matrix_world)
pos_b = pos_cam @ M[:3, :3].T + M[:3, 3]

def to_runtime(v):
    return np.stack([v[..., 0], v[..., 2], -v[..., 1]], axis=-1)

P = to_runtime(pos_b)
N = to_runtime(normal_b)
N = N / np.maximum(np.linalg.norm(N, axis=-1, keepdims=True), 1e-6)
print("CHECK floor normal (bottom-centre, expect ~(0,1,0)):", np.round(N[-5, W // 2], 3))

def norm(v):
    return v / np.maximum(np.linalg.norm(v, axis=-1, keepdims=True), 1e-6)

V = norm(EYE[None, None, :] - P)
spec_s = np.zeros(len(KEYS) + 2); spec_sh = np.ones(len(KEYS) + 2)
for i, k in enumerate(KEYS):
    spec_s[i + 1], spec_sh[i + 1] = SPEC[k][0], SPEC[k][1]
specA = spec_s[index][..., None]
shin = spec_sh[index][..., None]

base = albedo
ambient = np.array([0.16, 0.16, 0.24]) * (1 - (0.5 + 0.5 * N[..., 1:2])) + np.array([0.30, 0.30, 0.40]) * (0.5 + 0.5 * N[..., 1:2])

toK = KEY_POS - P; dk = np.linalg.norm(toK, axis=-1, keepdims=True); Lk = toK / np.maximum(dk, 1e-4)
attK = 1.0 / (1.0 + 0.25 * dk + 0.12 * dk * dk)
ndlK = np.maximum((N * Lk).sum(-1, keepdims=True), 0)
Hk = norm(Lk + V)
specK = np.maximum((N * Hk).sum(-1, keepdims=True), 0) ** shin * specA
keyTerm = KEY_COL * KEY_POW * attK * (ndlK * 2.4 + specK * 2.2)

toF = FILL_POS - P; df = np.linalg.norm(toF, axis=-1, keepdims=True); Lf = toF / np.maximum(df, 1e-4)
attF = 1.0 / (1.0 + 0.2 * df + 0.1 * df * df)
ndlF = np.maximum((N * Lf).sum(-1, keepdims=True), 0)
fillTerm = FILL_COL * FILL_POW * attF * ndlF * 2.0

lit = base * (ambient + keyTerm + fillTerm) + np.array([1.0, 0.85, 0.6]) * specK * 0.3

dist = np.linalg.norm(P - EYE, axis=-1, keepdims=True)
fog = np.clip((dist - 7.0) / 10.0, 0, 1)
lit = lit * (1 - fog * 0.55) + np.array([0.08, 0.07, 0.11]) * fog * 0.55

uvx = ((np.arange(W) + 0.5) / W)[None, :] * np.ones((H, 1))
uvy = ((H - 1 - np.arange(H) + 0.5) / H)[:, None] * np.ones((1, W))
vd = np.sqrt((uvx - 0.5) ** 2 + (uvy - 0.5) ** 2)[..., None]
t = np.clip((vd - 1.0) / (0.4 - 1.0), 0, 1)
vig = t * t * (3 - 2 * t)
lit = lit * (0.72 + 0.28 * vig)

out = np.clip(lit, 0, 1)
np.save(os.path.join(OUTDIR, "shaded.npy"), out)
print("SHADED", out.shape, "mean", np.round(out.mean(axis=(0, 1)), 3))
