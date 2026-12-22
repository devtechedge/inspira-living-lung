"""Render offline Cycles CPU art-direction reference stills from blender/inspira.blend.

These are offline references for README and art-direction comparison ONLY. They are
never loaded by the live runtime application.
"""

import os
import sys
import math
import time
import bpy
from mathutils import Vector

SCRIPT_DIR = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.abspath(os.path.join(SCRIPT_DIR, "..", ".."))


def look_at(cam_obj, target):
    direction = Vector(target) - cam_obj.location
    cam_obj.rotation_euler = direction.to_track_quat('-Z', 'Y').to_euler()


def add_area_light(name, loc, energy, color, size, target):
    data = bpy.data.lights.new(name, type='AREA')
    data.energy = energy
    data.color = color
    data.size = size
    obj = bpy.data.objects.new(name, data)
    bpy.context.scene.collection.objects.link(obj)
    obj.location = loc
    look_at(obj, target)
    return obj


def run():
    blend_path = os.path.join(ROOT, "blender", "inspira.blend")
    bpy.ops.wm.open_mainfile(filepath=blend_path)
    scene = bpy.context.scene
    scene.render.engine = 'CYCLES'
    scene.cycles.device = 'CPU'
    scene.cycles.samples = 48
    scene.cycles.use_denoising = True
    try:
        scene.cycles.max_bounces = 6
        scene.cycles.diffuse_bounces = 3
        scene.cycles.glossy_bounces = 3
        scene.cycles.transmission_bounces = 4
    except Exception:
        pass

    # Hide template RBC out of render
    for o in bpy.data.objects:
        if o.name.startswith("RBC_Template") or o.type == 'EMPTY':
            o.hide_render = True

    # Dark studio world
    world = bpy.data.worlds.new("StudioDark") if not bpy.data.worlds else bpy.data.worlds[0]
    scene.world = world
    world.use_nodes = True
    bg = world.node_tree.nodes.get("Background")
    if bg:
        bg.inputs["Color"].default_value = (0.018, 0.016, 0.017, 1.0)
        bg.inputs["Strength"].default_value = 1.0

    # Studio 3-point lighting in Blender coordinates (anterior = -Y, up = +Z)
    add_area_light("Key_Warm", (-4.2, -5.5, 7.4), 950.0, (1.0, 0.82, 0.70), 4.0, (0, 0, 2.9))
    add_area_light("Rim_Cool", (4.8, 3.8, 6.2), 1150.0, (0.70, 0.84, 1.0), 3.5, (0, 0, 3.0))
    add_area_light("Fill_Soft", (3.2, -5.2, 3.2), 420.0, (1.0, 0.90, 0.86), 3.0, (0, 0, 2.7))
    add_area_light("Acinus_Spot", (0.2, -4.8, 2.6), 140.0, (1.0, 0.88, 0.80), 1.1, (0.0, -3.85, 1.22))
    add_area_light("Back_Transillum", (0.0, 4.5, 3.3), 600.0, (1.0, 0.55, 0.48), 3.0, (0, 0, 3.0))

    # Enable subtle transmission on pleura for reference stills so inner airways dimly read through
    pleura = bpy.data.materials.get("Mat_Pleura")
    if pleura and pleura.use_nodes:
        bsdf = next((n for n in pleura.node_tree.nodes if n.type == 'BSDF_PRINCIPLED'), None)
        if bsdf:
            for k in ("Transmission Weight", "Transmission"):
                if k in bsdf.inputs:
                    bsdf.inputs[k].default_value = 0.30
            bsdf.inputs["Roughness"].default_value = 0.32 if "Roughness" not in bsdf.inputs else bsdf.inputs["Roughness"].default_value

    cam_data = bpy.data.cameras.new("RefCam")
    cam_data.lens = 58.0
    cam_data.clip_start = 0.02
    cam_data.clip_end = 100.0
    cam = bpy.data.objects.new("RefCam", cam_data)
    bpy.context.scene.collection.objects.link(cam)
    scene.camera = cam

    scene.render.resolution_x = 1600
    scene.render.resolution_y = 1000
    scene.render.resolution_percentage = 100
    scene.render.image_settings.file_format = 'PNG'
    scene.view_settings.view_transform = 'AgX'

    shots = [
        ("01_overview_hero.png", (0.4, -15.8, 4.5), (0.0, -0.75, 2.45), 50.0),
        ("02_bronchial_tree_closeup.png", (1.6, -8.2, 4.5), (0.0, 0.0, 3.15), 52.0),
        ("03_alveolar_acinus_macro.png", (0.45, -5.85, 1.98), (0.0, -3.85, 1.22), 58.0),
        ("04_fluorescence_palette_reference.png", (-4.8, -6.8, 4.8), (0.0, -0.6, 2.8), 54.0),
    ]

    out_dir = os.path.join(ROOT, "blender", "renders")
    os.makedirs(out_dir, exist_ok=True)

    # Fluorescence-style reference tweak for 4th shot only
    orig_world_col = (0.018, 0.016, 0.017, 1.0)
    timings = {}
    for idx, (fname, loc, tgt, lens) in enumerate(shots):
        t0 = time.time()
        cam.location = loc
        cam_data.lens = lens
        look_at(cam, tgt)
        if idx == 3:
            bg.inputs["Color"].default_value = (0.004, 0.006, 0.022, 1.0)
            bsdf = pleura.node_tree.nodes.get("Principled BSDF") if pleura else None
            if bsdf and "Emission Color" in bsdf.inputs:
                bsdf.inputs["Emission Color"].default_value = (0.55, 0.12, 0.16, 1.0)
                bsdf.inputs["Emission Strength"].default_value = 0.35
        else:
            bg.inputs["Color"].default_value = orig_world_col
            bsdf = pleura.node_tree.nodes.get("Principled BSDF") if pleura else None
            if bsdf and "Emission Strength" in bsdf.inputs:
                bsdf.inputs["Emission Strength"].default_value = 0.0
        scene.render.filepath = os.path.join(out_dir, fname)
        bpy.ops.render.render(write_still=True)
        timings[fname] = round(time.time() - t0, 1)
        print(f"[INSPIRA-REF] Rendered {fname} in {timings[fname]}s")

    import json
    with open(os.path.join(ROOT, "blender", "render_report.json"), "w", encoding="utf-8") as f:
        json.dump({"note": "Offline Cycles CPU reference renders — not used in live runtime.", "timingsSeconds": timings}, f, indent=2)


if __name__ == "__main__":
    run()
