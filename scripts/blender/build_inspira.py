"""Main Blender 5.3 build entry point for INSPIRA — The Living Lung.

Usage:
  blender.exe -b --factory-startup --python-exit-code 1 --python scripts/blender/build_inspira.py

Deterministic seed 42017. Builds all geometry, synthesizes PBR textures, packs them,
saves blender/inspira.blend, exports 5 GLB asset groups into public/assets/ (raw
pre-optimization; scripts/optimize_glb.mjs applies WebP compression and metadata
sanitisation), and writes blender/manifest.json and blender/build_report.json.
"""

import os
import sys
import json
import time
import math
import random

import numpy as np
import bpy
from mathutils import Vector

SCRIPT_DIR = os.path.dirname(os.path.abspath(__file__))
if SCRIPT_DIR not in sys.path:
    sys.path.insert(0, SCRIPT_DIR)

import common
from common import (
    clean_scene, to_three, make_grid_surface, assign_material, link_obj, apply_modifier,
)
import textures
import airways
import thorax
import acinus as acinus_mod

SEED = 42017


def dup_obj(obj, name):
    me = obj.data.copy()
    new_obj = bpy.data.objects.new(name, me)
    bpy.context.scene.collection.objects.link(new_obj)
    common.link_obj(new_obj, obj.users_collection[0].name if obj.users_collection else "INSPIRA")
    return new_obj


def intersect_box(target, name, box):
    m = target.modifiers.new(f"BoolI_{name}", 'BOOLEAN')
    m.operation = 'INTERSECT'
    m.solver = 'MANIFOLD'
    m.object = box
    apply_modifier(target, m.name)
    return target


def subtract_box_obj(target, name, box):
    m = target.modifiers.new(f"BoolD_{name}", 'BOOLEAN')
    m.operation = 'DIFFERENCE'
    m.solver = 'MANIFOLD'
    m.object = box
    apply_modifier(target, m.name)
    return target


def select_with_children(objs):
    bpy.ops.object.select_all(action='DESELECT')
    sel = []
    def add(o):
        if o not in sel:
            sel.append(o)
        for ch in o.children:
            add(ch)
    for o in objs:
        if o is not None:
            add(o)
    for o in sel:
        o.hide_set(False)
        o.select_set(True)
    if sel:
        bpy.context.view_layer.objects.active = sel[0]
    return sel


def tri_count(objs):
    total = 0
    seen = set()
    def collect(o):
        if o.name in seen:
            return
        seen.add(o.name)
        if o.type == 'MESH':
            nonlocal total
            for p in o.data.polygons:
                total += max(0, len(p.vertices) - 2)
        for ch in o.children:
            collect(ch)
    for o in objs:
        if o is not None:
            collect(o)
    return int(total)


def export_glb(path, objects):
    sel = select_with_children(objects)
    kwargs = {
        "filepath": path,
        "export_format": "GLB",
        "use_selection": True,
        "export_apply": False,
        "export_yup": True,
        "export_materials": "EXPORT",
        "export_texcoords": True,
        "export_normals": True,
        "export_morph": True,
        "export_animations": False,
        "export_vertex_color": "ACTIVE",
                "export_extras": False,
        "export_cameras": False,
        "export_lights": False,
        "export_skins": True,
    }
    valid = {p.identifier for p in bpy.ops.export_scene.gltf.get_rna_type().properties}
    kwargs = {k: v for k, v in kwargs.items() if k in valid}
    bpy.ops.export_scene.gltf(**kwargs)
    bpy.ops.object.select_all(action='DESELECT')


def build():
    t0 = time.time()
    random.seed(SEED)
    np.random.seed(SEED)
    rng = random.Random(SEED)
    clean_scene()

    root_dir = os.path.abspath(os.path.join(SCRIPT_DIR, "..", ".."))
    tex_tmp = os.path.join(root_dir, "blender", "tmp_tex")
    public_assets = os.path.join(root_dir, "public", "assets")
    blender_dir = os.path.join(root_dir, "blender")
    os.makedirs(tex_tmp, exist_ok=True)
    os.makedirs(public_assets, exist_ok=True)
    os.makedirs(blender_dir, exist_ok=True)

    print("[INSPIRA] Synthesizing PBR textures...")
    t_tex0 = time.time()
    tex_paths = textures.build_all_textures(tex_tmp, size=1024)
    print(f"[INSPIRA] Textures done in {time.time()-t_tex0:.1f}s")

    mats = {
        "mucosa_outer": common.create_material_from_maps("Mat_Mucosa_Outer", tex_paths["mucosa"], uv_scale=(1, 1), normal_strength=1.1),
        "lumen": common.create_material_from_maps("Mat_Lumen_Inner", tex_paths["lumen"], uv_scale=(1, 1), normal_strength=1.25),
        "pleura": common.create_material_from_maps("Mat_Pleura", tex_paths["pleura"], uv_scale=(1, 1), normal_strength=1.0),
        "myocardium": common.create_material_from_maps("Mat_Myocardium", tex_paths["myocardium"], uv_scale=(1, 1), normal_strength=1.0),
        "cartilage": common.create_material_from_maps("Mat_Cartilage", tex_paths["cartilage"], uv_scale=(2, 1), normal_strength=0.7),
        "diaphragm": common.create_material_from_maps("Mat_Diaphragm", tex_paths["diaphragm"], normal_strength=1.0),
        "bone": common.create_material_from_maps("Mat_Bone", tex_paths["bone"], uv_scale=(2, 2), normal_strength=0.8),
        "artery": common.create_material_from_maps("Mat_Artery", tex_paths["artery"], uv_scale=(1, 4), normal_strength=0.7),
        "vein": common.create_material_from_maps("Mat_Vein", tex_paths["vein"], uv_scale=(1, 4), normal_strength=0.7),
        "aorta": common.create_material_from_maps("Mat_Aorta", tex_paths["aorta"], uv_scale=(1, 4), normal_strength=0.6),
        "titanium": common.create_material_from_maps("Mat_Titanium", tex_paths["titanium"], uv_scale=(8, 1), normal_strength=1.0),
        "alveolus": common.create_material_from_maps("Mat_Alveolus", tex_paths["alveolus"], normal_strength=1.15),
        "pneumocyte": common.create_material_from_maps("Mat_Pneumocyte", tex_paths["pneumocyte"], normal_strength=0.8),
        "macrophage": common.create_material_from_maps("Mat_Macrophage", tex_paths["macrophage"], normal_strength=1.2),
        "capillary": common.create_material_from_maps("Mat_Capillary", tex_paths["capillary"], uv_scale=(2, 1), normal_strength=0.6),
        "rbc": common.create_material_from_maps("Mat_RBC", tex_paths["rbc"], normal_strength=0.4),
    }
    # Metallic default on titanium handled via ORM blue channel

    print("[INSPIRA] Building 12-generation bronchial tree...")
    airway_objs, airway_info = airways.build_airways(rng, mats)

    print("[INSPIRA] Building 5 lung lobes with anatomical fissures and shape keys...")
    whole_r = thorax.build_whole_lung("Tmp_Whole_R", -1)
    whole_l = thorax.build_whole_lung("Tmp_Whole_L", 1)

    n_obl = Vector((-0.08, -1.12, 1.0)).normalized()
    p_obl = Vector((0, 0, 2.90))
    n_h = Vector((0.0, 0.10, 1.0)).normalized()
    p_h = Vector((0, 0, 3.16))
    gap = 0.005

    def off(n, p, g=gap):
        return Vector(p).dot(n) + g

    # Right Lower (below oblique)
    lobe_rl = thorax.intersect_halfspace(dup_obj(whole_r, "Tmp_RL"), "RL", -n_obl, off(-n_obl, p_obl))
    # Upper + Middle above oblique
    upper_mid = thorax.intersect_halfspace(dup_obj(whole_r, "Tmp_UM"), "UM", n_obl, off(n_obl, p_obl))

    # Middle lobe constraint cube: above oblique, below horizontal, anterior to y=0.22
    mid_box = thorax.make_halfspace_cube("Mid_Box", n_obl, off(n_obl, p_obl, -0.0005))
    thorax.intersect_halfspace(mid_box, "Mid_h", -n_h, off(-n_h, p_h, -0.0005))
    thorax.intersect_halfspace(mid_box, "Mid_y", Vector((0, -1, 0)), off(Vector((0, -1, 0)), Vector((0, 0.20, 0)), -0.0005))

    lobe_rm = thorax.finalize_lobe(intersect_box(dup_obj(upper_mid, "Tmp_RM"), "RM", mid_box), -1, mats["pleura"])
    lobe_rm.name = "Lung_R_Middle"
    lobe_rm.data.name = "Lung_R_Middle"

    lobe_ru = thorax.finalize_lobe(subtract_box_obj(dup_obj(upper_mid, "Tmp_RU"), "RU", mid_box), -1, mats["pleura"])
    lobe_ru.name = "Lung_R_Upper"
    lobe_ru.data.name = "Lung_R_Upper"

    lobe_rl.name = "Lung_R_Lower"
    lobe_rl.data.name = "Lung_R_Lower"
    lobe_rl = thorax.finalize_lobe(lobe_rl, -1, mats["pleura"])

    bpy.data.objects.remove(mid_box, do_unlink=True)
    bpy.data.objects.remove(upper_mid, do_unlink=True)

    # Left fissure (steeper): plane z = 2.94 + 1.35*y
    n_obl_l = Vector((0.0, -1.35, 1.0)).normalized()
    p_obl_l = Vector((0, 0, 2.94))
    lobe_ll = thorax.intersect_halfspace(dup_obj(whole_l, "Tmp_LL"), "LL", -n_obl_l, off(-n_obl_l, p_obl_l))
    lobe_lu = thorax.intersect_halfspace(dup_obj(whole_l, "Tmp_LU"), "LU", n_obl_l, off(n_obl_l, p_obl_l))
    lobe_lu.name = "Lung_L_Upper"
    lobe_lu.data.name = "Lung_L_Upper"
    lobe_lu = thorax.finalize_lobe(lobe_lu, 1, mats["pleura"])
    lobe_ll.name = "Lung_L_Lower"
    lobe_ll.data.name = "Lung_L_Lower"
    lobe_ll = thorax.finalize_lobe(lobe_ll, 1, mats["pleura"])

    bpy.data.objects.remove(whole_r, do_unlink=True)
    bpy.data.objects.remove(whole_l, do_unlink=True)

    lobe_objs = [lobe_ru, lobe_rm, lobe_rl, lobe_lu, lobe_ll]
    lobe_poly_counts = {o.name: len(o.data.polygons) for o in lobe_objs}
    print("[INSPIRA] Lobe polygon counts:", lobe_poly_counts)

    print("[INSPIRA] Building diaphragm, rib cage, sternum, spine, vessels, collar...")
    diaphragm = thorax.build_diaphragm(mats["diaphragm"])
    heart_objs, heart_info = thorax.build_heart(mats)
    pivots, rib_groups, bones_root = thorax.build_costovertebral_pivots(mats)
    vessel_objs = thorax.build_vessels(mats)
    collar_obj, anchors_three = thorax.build_collar_and_anchors(mats)

    print("[INSPIRA] Building alveolar acinus...")
    acinus_objs, acinus_info = acinus_mod.build_acinus(rng, mats)

    # Pack all textures into .blend so it is self-contained
    for img in bpy.data.images:
        if img.filepath and os.path.exists(bpy.path.abspath(img.filepath)):
            try:
                img.pack()
            except Exception:
                pass

    # Manifest contract
    lobe_shape_names = {o.name: [kb.name for kb in (o.data.shape_keys.key_blocks if o.data.shape_keys else [])] for o in lobe_objs}
    diaphragm_shapes = [kb.name for kb in (diaphragm.data.shape_keys.key_blocks if diaphragm.data.shape_keys else [])]

    manifest = {
        "project": "inspira",
        "seed": SEED,
        "coordinateConvention": "Offline authoring axes mapped to Y-up runtime axes (x, z, -y); all manifest coordinates are already in runtime space.",
        "lobes": {
            "right": ["Lung_R_Upper", "Lung_R_Middle", "Lung_R_Lower"],
            "left": ["Lung_L_Upper", "Lung_L_Lower"],
            "all": [o.name for o in lobe_objs],
            "shapeKeys": lobe_shape_names,
        },
        "diaphragm": {"name": diaphragm.name, "shapeKeys": diaphragm_shapes},
        "costovertebralPivots": {
            "left": pivots["L"].name,
            "right": pivots["R"].name,
            "leftMesh": rib_groups["L"].name,
            "rightMesh": rib_groups["R"].name,
        },
        "bonesRoot": bones_root.name,
        "sternum": "Sternum",
        "spine": "Thoracic_Spine",
        "clavicles": "Clavicles",
        "airways": {
            "proximal": "Airways_Proximal",
            "cRings": "Trachea_C_Rings",
            "distalLeft": "Bronchioles_Distal_L",
            "distalRight": "Bronchioles_Distal_R",
            "vertexColorChannels": "R = smooth muscle sensitivity (0..1), G = inner lumen flag (0 outer, 1 inner), B = radius ratio",
            **{k: v for k, v in airway_info.items() if k != "flythrough_path"},
            "flythrough_path": airway_info["flythrough_path"],
            "flythrough_radii": airway_info["flythrough_radii"],
        },
        "vessels": {
            "pulmonaryArteries": "Pulmonary_Arteries",
            "pulmonaryVeins": "Pulmonary_Veins",
            "aorticArch": "Aortic_Arch",
        },
        "acinus": acinus_info,
        "props": {"collar": collar_obj.name},
        "heart": heart_info,
        "anchors": anchors_three,
        "materials": {k: m.name for k, m in mats.items()},
        "glbs": {
            "thorax": "thorax.glb",
            "airways": "airways.glb",
            "vasculature": "vasculature.glb",
            "acinus": "acinus.glb",
            "props": "props.glb",
        },
    }

    # Save editable .blend before GLB export (unmodified source)
    blend_path = os.path.join(blender_dir, "inspira.blend")
    bpy.ops.wm.save_as_mainfile(filepath=blend_path, compress=True)
    print(f"[INSPIRA] Saved blend: {blend_path} ({os.path.getsize(blend_path)} bytes)")

    # Export GLB groups (raw; optimized afterwards by scripts/optimize_glb.mjs)
    raw_glb_dir = os.path.join(blender_dir, "raw_glb")
    os.makedirs(raw_glb_dir, exist_ok=True)
    glb_groups = {
        "thorax.glb": lobe_objs + [diaphragm] + heart_objs + list(pivots.values()) + [bones_root],
        "airways.glb": airway_objs,
        "vasculature.glb": vessel_objs,
        "acinus.glb": acinus_objs,
        "props.glb": [collar_obj] + [bpy.data.objects[n] for n in anchors_three.keys() if n in bpy.data.objects],
    }

    glb_stats = {}
    for fname, objs in glb_groups.items():
        fpath = os.path.join(raw_glb_dir, fname)
        tc = tri_count(objs)
        export_glb(fpath, objs)
        sz = os.path.getsize(fpath) if os.path.exists(fpath) else 0
        glb_stats[fname] = {"triangles": tc, "rawBytes": sz}
        print(f"[INSPIRA] Exported {fname}: ~{tc} tris, {sz/1048576:.2f} MiB")

    manifest["triangleEstimates"] = {k: v["triangles"] for k, v in glb_stats.items()}
    manifest_path = os.path.join(blender_dir, "manifest.json")
    with open(manifest_path, "w", encoding="utf-8") as f:
        json.dump(manifest, f, indent=2)

    total_tris = sum(v["triangles"] for v in glb_stats.values())
    report = {
        "seed": SEED,
        "blender_version": bpy.app.version_string,
        "elapsedSeconds": round(time.time() - t0, 2),
        "totalEstimatedTriangles": total_tris,
        "lobePolygons": lobe_poly_counts,
        "glbs": glb_stats,
    }
    with open(os.path.join(blender_dir, "build_report.json"), "w", encoding="utf-8") as f:
        json.dump(report, f, indent=2)

    print(f"[INSPIRA] BUILD COMPLETE in {report['elapsedSeconds']}s, total est tris = {total_tris}")


if __name__ == "__main__":
    build()
