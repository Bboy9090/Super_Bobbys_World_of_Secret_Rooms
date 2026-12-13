import math, sys
import bpy
ARGS = sys.argv[sys.argv.index("--") + 1:]
GLB, OUT = ARGS[0], ARGS[1]
bpy.ops.wm.read_factory_settings(use_empty=True)
bpy.ops.import_scene.gltf(filepath=GLB)
# Runtime camera: eye (0,0.92,4) -> target (0,0.92,-5), fovY 36deg, aspect 2:1.
# Blender world = (x, -z, y).
cam_data = bpy.data.cameras.new("cam")
cam_data.sensor_fit = "VERTICAL"
cam_data.sensor_height = 24.0
cam_data.lens = 24.0 / (2 * math.tan(math.radians(18)))
cam_data.clip_start, cam_data.clip_end = 0.1, 40
cam = bpy.data.objects.new("cam", cam_data)
bpy.context.scene.collection.objects.link(cam)
cam.location = (0.0, -4.0, 0.92)
# Blender camera looks down -Z by default; rotating 90 deg about X points it along +Y
# (world -Z), which is the runtime view direction.
cam.rotation_euler = (math.radians(90), 0.0, 0.0)
bpy.context.scene.camera = cam
# Warm key + cool fill, matching FOYER_KEY_LIGHT / FOYER_FILL_LIGHT colours.
for name, loc, col, energy in [
    ("key", (0.0, -0.2, 3.2), (1.0, 0.74, 0.42), 900),
    ("fill", (-3.4, -2.2, 3.0), (0.5, 0.66, 1.0), 300),
]:
    ld = bpy.data.lights.new(name, "POINT")
    ld.color = col
    ld.energy = energy
    lo = bpy.data.objects.new(name, ld)
    lo.location = loc
    bpy.context.scene.collection.objects.link(lo)
scene = bpy.context.scene
scene.render.resolution_x = 1000
scene.render.resolution_y = 500
scene.render.resolution_percentage = 100
scene.render.filepath = OUT
scene.render.image_settings.file_format = "PNG"
try:
    scene.render.engine = "BLENDER_EEVEE_NEXT"
except TypeError:
    scene.render.engine = "BLENDER_EEVEE"
world = bpy.data.worlds.new("w")
world.use_nodes = True
world.node_tree.nodes["Background"].inputs["Color"].default_value = (0.02, 0.02, 0.03, 1)
scene.world = world
bpy.ops.render.render(write_still=True)
print("RENDERED", OUT)
