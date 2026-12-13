"""Offline close-up renders of each discovery model (Blender source renders, not runtime captures).

Run: blender -b --factory-startup -noaudio --python scripts/blender/render_discovery_closeups.py -- <models_dir> <out_dir>
Each model is imported from its GLB and lit with a simple key and fill; the output is for checking the
modelling, not the game's lighting.
"""
import math
import os
import sys

import bpy
from mathutils import Vector

ARGS = sys.argv[sys.argv.index("--") + 1:]
MODELS, OUT = ARGS[0], ARGS[1]
NAMES = ["foyer_pocket_watch", "foyer_wax_seal", "foyer_silver_compass", "foyer_monocle", "foyer_lantern"]
os.makedirs(OUT, exist_ok=True)


def reset():
    bpy.ops.wm.read_factory_settings(use_empty=True)


def add_light(loc, energy):
    bpy.ops.object.light_add(type="AREA", location=loc)
    lamp = bpy.context.object
    lamp.data.energy = energy
    lamp.data.size = 0.6


for name in NAMES:
    reset()
    bpy.ops.import_scene.gltf(filepath=os.path.join(MODELS, name + "_blender.glb"))
    objs = [o for o in bpy.context.scene.objects if o.type == "MESH"]
    lo = Vector((1e9, 1e9, 1e9))
    hi = Vector((-1e9, -1e9, -1e9))
    for o in objs:
        for c in o.bound_box:
            w = o.matrix_world @ Vector(c)
            lo = Vector((min(lo.x, w.x), min(lo.y, w.y), min(lo.z, w.z)))
            hi = Vector((max(hi.x, w.x), max(hi.y, w.y), max(hi.z, w.z)))
    centre = (lo + hi) / 2
    radius = max((hi - lo).length * 0.55, 0.05)
    # Blender Z is glTF Y. Camera at 3/4 view from the front, about 2.2 times the radius away.
    dist = radius * 2.6
    cam_loc = centre + Vector((dist * 0.55, -dist * 0.8, dist * 0.55))
    bpy.ops.object.camera_add(location=cam_loc)
    cam = bpy.context.object
    direction = centre - cam_loc
    cam.rotation_euler = direction.to_track_quat("-Z", "Y").to_euler()
    bpy.context.scene.camera = cam
    add_light(centre + Vector((radius * 2, -radius * 2, radius * 3)), 900 * radius * radius * 10)
    add_light(centre + Vector((-radius * 3, radius * 2, radius * 1.5)), 250 * radius * radius * 10)
    world = bpy.context.scene.world or bpy.data.worlds.new("w")
    bpy.context.scene.world = world
    world.use_nodes = True
    world.node_tree.nodes["Background"].inputs[0].default_value = (0.05, 0.045, 0.06, 1.0)
    scene = bpy.context.scene
    scene.render.engine = "BLENDER_EEVEE"
    scene.render.resolution_x = 640
    scene.render.resolution_y = 640
    scene.render.filepath = os.path.join(OUT, name + "_closeup.png")
    bpy.ops.render.render(write_still=True)
    print("RENDERED", scene.render.filepath, "radius", round(radius, 3))
