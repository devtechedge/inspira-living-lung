"""Thoracic anatomy: 5 lobes with true fissures and cardiac notch, pleura, shape keys,
diaphragm with Inhale_Dome morph, ribs on costovertebral pivots, sternum/spine/clavicles,
pulmonary vessels and aortic arch, and machined titanium collar stage.
"""

import math
import bpy
import bmesh
from mathutils import Vector, Matrix

from common import (
    make_grid_surface, sweep_tube, make_torus_arc, make_cube_box, make_ellipsoid,
    join_objects, apply_modifier, add_bevel, set_origin_keep_geometry,
    new_mesh_object, to_three, link_obj, assign_material,
)


def smoothstep(a, b, x):
    t = max(0.0, min(1.0, (x - a) / (b - a)))
    return t * t * (3 - 2 * t)


def softplus(t, k=14.0):
    if t > 40.0 / k:
        return t
    return math.log1p(math.exp(k * t)) / k


def whole_lung_point(side, u, v):
    """Anatomically sculpted whole lung surface. side = -1 right, +1 left (Blender X)."""
    theta = 2.0 * math.pi * u
    phi = math.pi * (v - 0.5)
    cp = math.cos(phi)
    sp = math.sin(phi)

    if side < 0:  # anatomical RIGHT (slightly larger, 55% volume)
        cx, cy, cz = -0.67, 0.05, 2.98
        rx, ry, rz = 0.70, 0.95, 1.40
    else:  # anatomical LEFT
        cx, cy, cz = 0.67, 0.05, 2.97
        rx, ry, rz = 0.64, 0.91, 1.39

    x = cx + rx * cp * math.cos(theta)
    y = cy + ry * cp * math.sin(theta)
    z = cz + rz * sp

    # Concave base cradling hemidiaphragm dome
    if sp < -0.42:
        w = ((-sp - 0.42) / 0.58)
        lift = (0.26 if side < 0 else 0.24) * (w * w)
        z += lift

    # Tapered rounded apex into thoracic inlet
    if sp > 0.45:
        t = (sp - 0.45) / 0.55
        f = 1.0 - 0.26 * t * t
        x = cx * (1 - 0.14 * t) + (x - cx) * f
        y = cy * (1 - 0.2 * t) + (y - cy) * f

    # Flat mediastinal medial border (never crosses midline)
    ax = abs(x)
    ax_c = 0.27 + softplus(ax - 0.27, k=15.0) * 0.98
    # Hilum dimple on medial surface
    hilum_d = 0.12 * math.exp(-((z - 3.32) / 0.28) ** 2) * math.exp(-((y - 0.0) / 0.34) ** 2)
    ax_c += hilum_d
    x = side * ax_c

    # Cardiac notch and lingula on anatomical LEFT anterior-medial border
    if side > 0:
        if y < 0.18:
            yw = smoothstep(0.18, -0.35, y)
            notch = math.exp(-((z - 2.78) / 0.38) ** 2) * math.exp(-((x - 0.33) / 0.34) ** 2)
            y += 0.58 * notch * yw
            x += 0.12 * notch * yw
            # lingula forward projection below notch
            ling = math.exp(-((z - 2.28) / 0.22) ** 2) * math.exp(-((x - 0.56) / 0.30) ** 2)
            y -= 0.08 * ling * yw

    # Subtle costal groove undulation on lateral chest wall
    lateral_w = max(0.0, min(1.0, (abs(x) - 0.95) / 0.25))
    x += side * 0.0045 * math.sin(z * 24.0) * lateral_w

    return (x, y, z)


def build_whole_lung(name, side):
    obj = make_grid_surface(name, 96, 72, lambda u, v: whole_lung_point(side, u, v), u_tiles=3.0, v_tiles=3.0, wrap_u=True)
    bm = bmesh.new()
    bm.from_mesh(obj.data)
    bmesh.ops.remove_doubles(bm, verts=list(bm.verts), dist=0.0005)
    bmesh.ops.dissolve_degenerate(bm, dist=0.0003, edges=list(bm.edges))
    bmesh.ops.recalc_face_normals(bm, faces=list(bm.faces))
    bm.to_mesh(obj.data)
    bm.free()
    obj.data.update()
    return obj


def intersect_halfspace(target, name, normal, offset):
    """Intersect target with dot(X, n) >= offset by applying Boolean INTERSECT with large box."""
    n = Vector(normal).normalized()
    size = 24.0
    p = Vector((0, 0, 0)) + n * (offset + size * 0.5 - 1e-4)
    box = make_cube_box(f"{name}_Cutter", (p.x, p.y, p.z), (size * 0.5, size * 0.5, size * 0.5))
    q = n.to_track_quat('Z', 'Y')
    # orient box local Z along n then apply rotation
    box.rotation_euler = q.to_euler()
    bpy.ops.object.select_all(action='DESELECT')
    box.select_set(True)
    bpy.context.view_layer.objects.active = box
    bpy.ops.object.transform_apply(location=False, rotation=True, scale=True)
    # after rotation apply box covers local Z in [offset, offset+size] -> verify via plane: box centre p placed at n*(offset + size/2)
    m = target.modifiers.new(f"Bool_{name}", 'BOOLEAN')
    m.operation = 'INTERSECT'
    m.solver = 'MANIFOLD'
    m.object = box
    apply_modifier(target, m.name)
    bpy.data.objects.remove(box, do_unlink=True)
    return target


def subtract_box(target, name, cutter_box):
    m = target.modifiers.new(f"Sub_{name}", 'BOOLEAN')
    m.operation = 'DIFFERENCE'
    m.solver = 'MANIFOLD'
    m.object = cutter_box
    apply_modifier(target, m.name)
    return target


def make_halfspace_cube(name, normal, offset):
    n = Vector(normal).normalized()
    size = 24.0
    p = n * (offset + size * 0.5 - 1e-4)
    box = make_cube_box(name, (p.x, p.y, p.z), (size * 0.5, size * 0.5, size * 0.5))
    q = n.to_track_quat('Z', 'Y')
    box.rotation_euler = q.to_euler()
    bpy.ops.object.select_all(action='DESELECT')
    box.select_set(True)
    bpy.context.view_layer.objects.active = box
    bpy.ops.object.transform_apply(location=False, rotation=True, scale=True)
    return box


def make_clipped_box(name, constraints):
    """Cube representing intersection of dot(X, n_i) >= d_i constraints."""
    first_n = constraints[0][0]
    box = make_halfspace_cube(name + "_0", first_n, constraints[0][1])
    for i, (n, d) in enumerate(constraints[1:], 1):
        intersect_halfspace(box, f"{name}_clip{i}", n, d)
    return box


def add_lobe_shape_keys(obj, side):
    """Add Inflate and Deflate shape keys driven by simulation state."""
    me = obj.data
    basis = obj.shape_key_add(name="Basis")
    inflate = obj.shape_key_add(name="Inflate")
    deflate = obj.shape_key_add(name="Deflate")

    hilum = Vector((side * 0.34, 0.05, 3.06))
    base = Vector((side * 0.72, 0.02, 1.62))

    for i, v in enumerate(me.vertices):
        co = v.co.copy()
        # Deflate: collapse toward hilum and pull medially away from lateral chest wall
        dc = hilum + (co - hilum) * 0.48 + Vector((-side * 0.11, 0.04, 0.08))
        deflate.data[i].co = dc
        # Inflate: expand slightly radially from basal anchor
        ic = co + (co - base) * Vector((0.075, 0.065, 0.11))
        inflate.data[i].co = ic
    obj.data.shape_keys.key_blocks["Basis"].value = 0.0
    obj.data.shape_keys.key_blocks["Inflate"].value = 0.0
    obj.data.shape_keys.key_blocks["Deflate"].value = 0.0


def finalize_lobe(obj, side, mat):
    # Smooth fissure bevels and weighted normals for crisp organic pleural lobes
    add_bevel(obj, width=0.011, segments=3, angle_deg=38.0, apply=True)
    bpy.ops.object.select_all(action='DESELECT')
    obj.select_set(True)
    bpy.context.view_layer.objects.active = obj
    wn = obj.modifiers.new("WeightedNormal", 'WEIGHTED_NORMAL')
    wn.keep_sharp = True
    try:
        apply_modifier(obj, wn.name)
    except Exception:
        if obj.modifiers.get(wn.name):
            obj.modifiers.remove(obj.modifiers[wn.name])
    for p in obj.data.polygons:
        p.use_smooth = True
    # Assign clean UVs (cube project preserves lobular detail tiling)
    bpy.ops.object.mode_set(mode='EDIT')
    bpy.ops.mesh.select_all(action='SELECT')
    bpy.ops.uv.cube_project(cube_size=0.85)
    bpy.ops.object.mode_set(mode='OBJECT')
    assign_material(obj, mat)
    add_lobe_shape_keys(obj, side)
    return obj


def build_diaphragm(mat):
    rx, ry = 1.32, 1.04

    def dome(u, v):
        ang = 2.0 * math.pi * u
        # v from 0 (central tendon) to 1 (costal rim)
        r = v
        nx = r * math.cos(ang)
        ny = r * math.sin(ang)
        x = rx * nx
        y = 0.06 + ry * ny
        r2 = nx * nx + ny * ny
        # Shallow costal bowl whose double-cup domes cradle lung concave bases directly (no floating gap)
        z = 1.775 + 0.135 * r2 + 0.020 * (1.0 - nx) * (1.0 - 0.3 * abs(ny))
        dome_bump = 0.034 * math.exp(-((abs(x) - 0.62) / 0.36) ** 2) * max(0.0, 1.0 - (y / 0.85) ** 2)
        z += dome_bump
        return (x, y, z)

    obj = make_grid_surface("Diaphragm", 72, 24, dome, u_tiles=1.0, v_tiles=1.0, wrap_u=True, flip=True)
    # Cap centre pole cleanly (v=0 ring has 72 coincident points at centre -> merge)
    bm = bmesh.new()
    bm.from_mesh(obj.data)
    bmesh.ops.remove_doubles(bm, verts=bm.verts, dist=0.002)
    bmesh.ops.dissolve_degenerate(bm, dist=0.001, edges=list(bm.edges))
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    bm.to_mesh(obj.data)
    bm.free()
    for p in obj.data.polygons:
        p.use_smooth = True

    sol = obj.modifiers.new('Thick', 'SOLIDIFY')
    sol.thickness = 0.03
    sol.offset = -1.0
    sol.use_rim = True
    apply_modifier(obj, sol.name)
    for p in obj.data.polygons:
        p.use_smooth = True
    obj.shape_key_add(name="Basis")
    inh = obj.shape_key_add(name="Inhale_Dome")
    for i, v in enumerate(obj.data.vertices):
        co = v.co.copy()
        r = min(1.0, math.sqrt((co.x / rx) ** 2 + ((co.y - 0.06) / ry) ** 2))
        new_x = co.x * 1.05
        new_y = 0.06 + (co.y - 0.06) * 1.05
        drop = 0.27 * max(0.0, 1.0 - r * r) ** 0.75 + 0.02 * r
        inh.data[i].co = Vector((new_x, new_y, co.z - drop))
    obj.data.shape_keys.key_blocks["Inhale_Dome"].value = 0.0
    assign_material(obj, mat)
    return obj


def rib_centerline(side, k):
    """Smooth barrel-wrapping rib: posterior costovertebral joint (+Y) around lateral wall to anterior sternum (-Y)."""
    z_post = 4.24 - 0.222 * k
    # Barrel widest in mid-thorax (k ~ 4-5), narrower at thoracic inlet and lower costal margin
    RX = 1.14 + 0.34 * math.sin(math.pi * (k + 2.4) / 16.5)
    RY = 1.04 + 0.06 * math.sin(math.pi * (k + 2) / 16.0)

    sternum_heights = [3.96, 3.72, 3.48, 3.24, 3.00, 2.78]
    s_max = 1.0
    if k < 6:
        z_ant_target = sternum_heights[k]
        cart_target = Vector((side * 0.105, -1.14, z_ant_target))
        floating = False
    elif k < 10:
        # False ribs 7..9: bony arc ends anterolaterally, short curved costal cartilage joins costal margin
        z_ant_target = z_post - (0.96 + 0.05 * (k - 7))
        j = k - 7
        cart_target = Vector((side * (0.24 + 0.22 * j), -1.12 + 0.11 * j, 2.50 + 0.17 * j))
        s_max = 0.80 - 0.03 * j
        floating = False
    else:
        z_ant_target = z_post - 0.78
        cart_target = None
        s_max = 0.64 if k == 10 else 0.54
        floating = True

    samples = []
    N = 44
    for i in range(N):
        u = (i / (N - 1)) * s_max
        phi = math.pi * u  # 0 = posterior (+Y), pi = anterior (-Y)
        sp = math.sin(phi)
        # posterior origin at costovertebral joint x = side*0.22, sweeping out to RX laterally
        sx = side * (0.22 + (RX - 0.22) * (sp ** 0.78))
        by = 0.02 + (RY + 0.02) * math.cos(phi)  # +1.06 at u=0 (posterior), -1.06 at u=1 (anterior)
        if k < 6:
            blend_end = smoothstep(0.80, 1.0, u)
            sx = sx * (1 - blend_end) + (side * 0.15) * blend_end
            by = by * (1 - blend_end) + (-1.10) * blend_end
        # downward oblique course characteristic of ribs, dipping slightly in mid-arc
        z = z_post * (1 - u) + z_ant_target * u - 0.06 * math.sin(math.pi * u)
        samples.append((sx, by, z))

    carts = []
    if cart_target is not None:
        end = Vector(samples[-1])
        mid = end.lerp(cart_target, 0.5) + Vector((side * 0.02, -0.05, -0.015))
        for s_i in range(15):
            tt = s_i / 14.0
            q = (1 - tt) ** 2 * end + 2 * (1 - tt) * tt * mid + tt * tt * cart_target
            carts.append((q.x, q.y, q.z))
    return samples, carts, floating


def build_costovertebral_pivots(mats):
    """Clean rib assembly per side with exact 2 material slots (bone, cartilage) under named pivots."""
    pivots = {}
    groups = {}
    for side, sname in ((-1, "R"), (1, "L")):
        bone_objs = []
        cart_objs = []
        for k in range(12):
            pts, carts, floating = rib_centerline(side, k)
            radii = [0.024 + 0.015 * math.sin(math.pi * (i / (len(pts) - 1))) for i in range(len(pts))]
            b = sweep_tube(f"_b_{sname}_{k}", pts, radii, sides=12, flatten=1.0, cap_start=True, cap_end=True, collection="Ribs")
            bone_objs.append(b)
            if carts:
                c = sweep_tube(f"_c_{sname}_{k}", carts, [0.027] * len(carts), sides=8, cap_start=True, cap_end=True, collection="Ribs")
                cart_objs.append(c)
        # Record face counts before join via temp lists
        bone_objs_joined = join_objects(bone_objs, f"_bones_{sname}")
        n_bone_faces = len(bone_objs_joined.data.polygons)
        if cart_objs:
            cart_objs_joined = join_objects(cart_objs, f"_carts_{sname}")
        else:
            cart_objs_joined = None
        combined = join_objects([bone_objs_joined, cart_objs_joined], f"Rib_Cage_{sname}")
        combined.data.materials.clear()
        combined.data.materials.append(mats["bone"])
        combined.data.materials.append(mats["cartilage"])
        idxs = [0] * n_bone_faces + [1] * (len(combined.data.polygons) - n_bone_faces)
        combined.data.polygons.foreach_set("material_index", idxs)
        for p in combined.data.polygons:
            p.use_smooth = True
        # cube UV
        bpy.ops.object.select_all(action='DESELECT')
        combined.select_set(True)
        bpy.context.view_layer.objects.active = combined
        bpy.ops.object.mode_set(mode='EDIT')
        bpy.ops.mesh.select_all(action='SELECT')
        bpy.ops.uv.cube_project(cube_size=0.6)
        bpy.ops.object.mode_set(mode='OBJECT')

        pivot_name = f"Pivot_Costovertebral_{sname}"
        pivot = bpy.data.objects.new(pivot_name, None)
        pivot.empty_display_type = 'PLAIN_AXES'
        pivot.empty_display_size = 0.2
        pivot.location = (side * 0.24, 0.91, 3.15)
        bpy.context.scene.collection.objects.link(pivot)
        link_obj(pivot, "Ribs")
        pivot.matrix_world = Matrix.Translation(pivot.location)
        bpy.context.view_layer.update()
        # parent keeping world transform (evaluate pivot world matrix explicitly before inverse)
        mw_piv = pivot.matrix_world.copy()
        combined.parent = pivot
        combined.matrix_parent_inverse = mw_piv.inverted()
        pivots[sname] = pivot
        groups[sname] = combined

    # Sternum (manubrium, body, xiphoid) joined bevelled boxes
    st_parts = []
    for nm, c, he in [
        ("Manubrium", (0.0, -1.16, 3.96), (0.135, 0.028, 0.17)),
        ("SternumBody", (0.0, -1.16, 3.20), (0.082, 0.025, 0.53)),
        ("Xiphoid", (0.0, -1.14, 2.58), (0.038, 0.020, 0.075)),
    ]:
        b = make_cube_box(nm, c, he)
        add_bevel(b, width=0.018, segments=3, angle_deg=30.0, apply=True)
        st_parts.append(b)
    sternum = join_objects(st_parts, "Sternum")
    sternum.data.materials.append(mats["bone"])
    for p in sternum.data.polygons:
        p.use_smooth = True

    # Thoracic spine (12 vertebrae + spinous process nubs)
    vert_parts = []
    for k in range(12):
        z = 4.42 - 0.252 * k
        v = make_ellipsoid(f"Vert_{k}", (0.0, 1.03, z), (0.17, 0.15, 0.105), segs=18, rings=12)
        vert_parts.append(v)
        sp = make_ellipsoid(f"Spin_{k}", (0.0, 1.22, z - 0.03), (0.045, 0.10, 0.04), segs=12, rings=8)
        vert_parts.append(sp)
    spine = join_objects(vert_parts, "Thoracic_Spine")
    spine.data.materials.append(mats["bone"])
    for p in spine.data.polygons:
        p.use_smooth = True

    # Clavicles S-curves
    clav_parts = []
    for side in (-1, 1):
        pts = []
        for s in range(21):
            u = s / 20.0
            x = side * (0.10 + 1.04 * u)
            y = -1.15 + 0.56 * u - 0.13 * math.sin(math.pi * u * 2.0)
            z = 4.07 + 0.15 * math.sin(math.pi * u) + 0.10 * u
            pts.append((x, y, z))
        c = sweep_tube(f"Clav_{side}", pts, [0.044] * len(pts), sides=10, cap_start=True, cap_end=True)
        clav_parts.append(c)
    clav = join_objects(clav_parts, "Clavicles")
    clav.data.materials.append(mats["bone"])
    for p in clav.data.polygons:
        p.use_smooth = True

    # Clavicles and spine grouped under Rib_Cage_Root Empty so ghost toggle is one group
    root = bpy.data.objects.new("Thorax_Bones_Root", None)
    root.location = (0, 0, 0)
    bpy.context.scene.collection.objects.link(root)
    link_obj(root, "Ribs")
    for o in (sternum, spine, clav):
        o.parent = root

    return pivots, groups, root


def build_vessels(mats):
    arteries, veins, aorta = [], [], []

    # Pulmonary trunk from anterior heart base upward-left then bifurcating
    trunk_pts = [(0.04, -0.56, 2.10), (0.07, -0.50, 2.75), (0.10, -0.36, 3.35), (0.11, -0.18, 3.80)]
    tr = sweep_tube("Pulm_Trunk", trunk_pts, [0.095, 0.09, 0.085, 0.078], sides=16, cap_start=True, cap_end=True)
    arteries.append(tr)

    for side in (-1, 1):
        hila = [(-0.36, 0.0, 3.78)] if side < 0 else [(0.38, 0.0, 3.82)]
        # main branch from pulmonary trunk to hilum
        b0 = (0.11, -0.18, 3.80)
        h = hila[0]
        pa_main = sweep_tube(f"PA_main_{side}", [b0, (h[0] * 0.5, -0.12, 3.88), h], [0.068, 0.06, 0.052], sides=14, cap_start=True, cap_end=True)
        arteries.append(pa_main)
        targets = [
            (side * 0.62, -0.16, 3.92),   # apical upper (well inside tapered apex)
            (side * 0.88, 0.24, 3.48),    # lateral upper/lower
            (side * 0.82, -0.34, 2.86),   # middle/lingula
            (side * 0.76, 0.30, 2.12),    # lower basal
            (side * 0.56, 0.42, 1.96),    # posterior basal
        ]
        for ti, tp in enumerate(targets):
            mid = ((h[0] + tp[0]) * 0.5, (h[1] + tp[1]) * 0.5 + 0.04, (h[2] + tp[2]) * 0.5 + 0.08)
            pa = sweep_tube(f"PA_{side}_{ti}", [h, mid, tp], [0.044, 0.026, 0.006], sides=10, cap_start=True, cap_end=True)
            arteries.append(pa)
            # secondary bifurcation
            p2 = (tp[0] * 0.86 + side * 0.06, tp[1] * 0.85 + 0.14, tp[2] - 0.22)
            pa2 = sweep_tube(f"PA2_{side}_{ti}", [mid, ((mid[0]+p2[0])/2, (mid[1]+p2[1])/2, (mid[2]+p2[2])/2+0.05), p2], [0.026, 0.015, 0.004], sides=8, cap_start=True, cap_end=True)
            arteries.append(pa2)

        # Pulmonary veins returning toward left atrium region
        atrium = (0.10, -0.22, 2.48)
        vtargets = [
            (side * 0.72, -0.10, 3.46),
            (side * 0.86, 0.18, 2.86),
            (side * 0.70, 0.22, 2.02),
            (side * 0.50, 0.28, 1.94),
        ]
        for vi, vt in enumerate(vtargets):
            m = ((vt[0] + atrium[0]) * 0.5, (vt[1] + atrium[1]) * 0.5 - 0.10, (vt[2] + atrium[2]) * 0.5)
            vv = sweep_tube(f"PV_{side}_{vi}", [vt, m, atrium], [0.008, 0.026, 0.052], sides=10, cap_start=True, cap_end=True)
            veins.append(vv)

    # Aortic arch arching over anatomical LEFT main bronchus (+X Blender) from anterior root to posterior descending aorta
    ao_pts = []
    ao_rad = []
    p0 = Vector((-0.06, -0.46, 2.65))
    p1 = Vector((0.12, -0.46, 3.95))
    p2 = Vector((0.34, -0.10, 4.16))
    p3 = Vector((0.28, 0.42, 3.95))
    p4 = Vector((0.20, 0.72, 2.20))
    ctrl = [p0, p1, p2, p3, p4]
    P = [ctrl[0]] + ctrl + [ctrl[-1]]
    for i in range(1, len(P) - 2):
        pa, pb, pc, pd = P[i - 1], P[i], P[i + 1], P[i + 2]
        for s in range(12):
            t = s / 12.0
            t2, t3 = t * t, t * t * t
            q = 0.5 * ((2 * pb) + (-pa + pc) * t + (2 * pa - 5 * pb + 4 * pc - pd) * t2 + (-pa + 3 * pb - 3 * pc + pd) * t3)
            ao_pts.append((q.x, q.y, q.z))
            ao_rad.append(0.074 - 0.018 * ((i - 1 + t) / 4.0))
    ao_pts.append((p4.x, p4.y, p4.z))
    ao_rad.append(0.055)
    ao = sweep_tube("Aortic_Arch_Main", ao_pts, ao_rad, sides=16, cap_start=True, cap_end=True)
    aorta.append(ao)
    # three arch branches (brachiocephalic, left common carotid, left subclavian)
    for bi, (bx0, by0, bz0) in enumerate([(0.02, -0.40, 4.02), (0.20, -0.34, 4.14), (0.32, -0.18, 4.12)]):
        br = sweep_tube(f"ArchBranch_{bi}", [(bx0, by0, bz0), (bx0 + (bx0)*0.15, by0 + 0.05, bz0 + 0.34)], [0.024, 0.018], sides=10, cap_start=True, cap_end=True)
        aorta.append(br)

    o_pa = join_objects(arteries, "Pulmonary_Arteries")
    o_pv = join_objects(veins, "Pulmonary_Veins")
    o_ao = join_objects(aorta, "Aortic_Arch")
    for o, m in ((o_pa, mats["artery"]), (o_pv, mats["vein"]), (o_ao, mats["aorta"])):
        o.data.materials.clear()
        o.data.materials.append(m)
        for p in o.data.polygons:
            p.use_smooth = True
    return [o_pa, o_pv, o_ao]


def build_collar_and_anchors(mats):
    """Machined titanium collar ring, platter, satellite acinus stage, and named anchors."""
    def revolve(name, profile, center=(0, 0, 0), segs=120):
        # profile list of (r, z)
        verts = []
        uvs = []
        plen = len(profile)
        arc = [0.0]
        for k in range(1, plen):
            dr = profile[k][0] - profile[k - 1][0]
            dz = profile[k][1] - profile[k - 1][1]
            arc.append(arc[-1] + math.hypot(dr, dz))
        for i in range(segs):
            a = 2 * math.pi * i / segs
            ca, sa = math.cos(a), math.sin(a)
            for k, (r, z) in enumerate(profile):
                verts.append((center[0] + r * ca, center[1] + r * sa, center[2] + z))
                uvs.append((r * 0.42, k / (plen - 1)))  # radial-ish UV so concentric grooves align
        faces = []
        for i in range(segs):
            i1 = (i + 1) % segs
            for k in range(plen - 1):
                a0 = i * plen + k
                b0 = i1 * plen + k
                faces.append((a0, b0, b0 + 1, a0 + 1))
        obj = new_mesh_object(name, verts, faces, uvs=uvs, collection="Stage")
        bm = bmesh.new()
        bm.from_mesh(obj.data)
        bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
        bm.to_mesh(obj.data)
        bm.free()
        return obj

    # Main collar annular ring: r 1.52 -> 2.26, z 0.30 -> 0.80
    prof_main = [
        (1.52, 0.42), (1.52, 0.74), (1.55, 0.78), (1.62, 0.80),
        (2.16, 0.80), (2.22, 0.79), (2.26, 0.75), (2.26, 0.36), (2.20, 0.30), (1.58, 0.30),
    ]
    main_ring = revolve("Collar_Ring", prof_main, (0, 0, 0), segs=144)

    # Inner dark disc platter (same titanium material, darker sheen via shader tint) under thorax
    disc_prof = [(0.001, 0.38), (0.001, 0.56), (1.53, 0.56), (1.53, 0.38)]
    inner_disc = revolve("Collar_Inner_Disc", disc_prof, (0, 0, 0), segs=120)

    # Satellite acinus observation collar centred at (0, -2.75) with connector bridge shelf
    prof_ac = [
        (0.80, 0.36), (0.80, 0.76), (0.83, 0.80), (0.94, 0.80),
        (1.00, 0.77), (1.00, 0.36), (0.96, 0.30), (0.84, 0.30),
    ]
    ac_ring = revolve("Acinus_Cradle_Ring", prof_ac, (0.0, -3.85, 0.0), segs=96)
    ac_disc_prof = [(0.001, 0.40), (0.001, 0.60), (0.81, 0.60), (0.81, 0.40)]
    ac_disc = revolve("Acinus_Cradle_Disc", ac_disc_prof, (0.0, -3.85, 0.0), segs=80)

    # Bridge connecting main collar front (-2.26) to satellite collar near edge (-2.89)
    bridge = make_cube_box("Stage_Bridge", (0.0, -2.58, 0.52), (0.34, 0.42, 0.19), collection="Stage")
    add_bevel(bridge, width=0.04, segments=3, apply=True)
    # Slender machined support stalk holding the acinus inflow from below
    stalk = sweep_tube("Acinus_Support_Stalk", [(0.0, -3.72, 0.58), (0.0, -3.76, 0.86), (0.0, -3.80, 1.04)], [0.065, 0.05, 0.042], sides=14, cap_start=True, cap_end=True, collection="Stage")

    collar_objs = [main_ring, inner_disc, ac_ring, ac_disc, bridge, stalk]
    collar_join = join_objects(collar_objs, "Titanium_Collar_Stage")
    collar_join.data.materials.clear()
    collar_join.data.materials.append(mats["titanium"])
    # dark inner disc tint via vertex colours? Material roughness variation already strong from lathe normals.
    for p in collar_join.data.polygons:
        p.use_smooth = True

    # Named placard / camera anchors (Empties)
    anchors_b = {
        "Anchor_Trachea": (0.0, -0.13, 4.60),
        "Anchor_Carina": (0.0, -0.02, 4.14),
        "Anchor_Lung_R_Upper": (-1.05, -0.35, 3.72),
        "Anchor_Lung_R_Middle": (-1.12, -0.58, 2.86),
        "Anchor_Lung_R_Lower": (-1.06, -0.15, 2.10),
        "Anchor_Lung_L_Upper": (1.04, -0.32, 3.66),
        "Anchor_Lung_L_Lower": (1.06, -0.12, 2.10),
        "Anchor_Diaphragm": (0.75, -0.55, 1.66),
        "Anchor_Vessels": (-0.38, -0.35, 3.76),
        "Anchor_Aorta": (0.30, -0.32, 4.10),
        "Anchor_Acinus": (0.0, -3.85, 1.22),
        "Anchor_Pleura": (1.28, -0.10, 3.20),
    }
    for nm, pos in anchors_b.items():
        e = bpy.data.objects.new(nm, None)
        e.location = pos
        bpy.context.scene.collection.objects.link(e)
        link_obj(e, "Anchors")

    anchors_three = {k: to_three(*v) for k, v in anchors_b.items()}
    return collar_join, anchors_three


def build_heart(mats):
    """Anatomical cardiorespiratory heart with AV groove, interventricular sulcus,
    Systole shape key (ventricular twist + radial contraction), and coronary vessels."""
    import mathutils

    alpha_c = Vector((0.12, -0.30, 2.58))  # centre of heart in mediastinum

    def local_surface(u, v):
        # u around circumference 0..1; v=0 top (base) -> v=1 apex (bottom)
        phi = 2.0 * math.pi * u
        # Polar angle from top pole (base) to bottom pole (apex)
        th = math.pi * (0.04 + 0.96 * v)
        r_base = math.sin(th)
        # Cardiac silhouette: broader left ventricle on +X, slightly concave right atrial border on -X
        lx = r_base * math.cos(phi) * 0.50
        ly = r_base * math.sin(phi) * 0.40
        lz = (0.5 - v) * 1.34  # spans +0.67 (base) to -0.67 (apex)
        # Taper lower apex slightly oblique toward +X (anatomical left)
        taper = (v ** 1.4)
        lx += 0.26 * taper
        ly -= 0.10 * taper
        # Atrioventricular groove (coronary sulcus) circumferential indentation
        av_groove = math.exp(-((v - 0.24) / 0.025) ** 2)
        lx *= (1.0 - 0.075 * av_groove)
        ly *= (1.0 - 0.075 * av_groove)
        # Anterior interventricular sulcus groove (curves toward apex)
        sulcus_phi = 0.55 + 0.55 * v
        dphi = math.atan2(math.sin(phi - sulcus_phi), math.cos(phi - sulcus_phi))
        iv_groove = math.exp(-((dphi) / 0.13) ** 2) * (1.0 - av_groove)
        lx *= (1.0 - 0.045 * iv_groove)
        ly *= (1.0 - 0.045 * iv_groove)
        # Right atrial fullness on anatomical right (-X) upper lateral
        if math.cos(phi) < -0.2 and v < 0.55:
            lx -= 0.06 * math.exp(-((v - 0.34) / 0.2) ** 2)
        return Vector((lx, ly, lz))

    # Orient heart obliquely in mediastinum (apex anterior-left-inferior)
    rot = mathutils.Euler((math.radians(-18.0), math.radians(22.0), math.radians(-12.0)), 'XYZ').to_matrix()

    def heart_pt(u, v):
        return alpha_c + rot @ local_surface(u, v)

    h = make_grid_surface("Heart", 64, 44, heart_pt, u_tiles=2.0, v_tiles=2.0, wrap_u=True)
    bm = bmesh.new()
    bm.from_mesh(h.data)
    bmesh.ops.remove_doubles(bm, verts=list(bm.verts), dist=0.0008)
    bmesh.ops.dissolve_degenerate(bm, dist=0.0005, edges=list(bm.edges))
    bmesh.ops.recalc_face_normals(bm, faces=list(bm.faces))
    bm.to_mesh(h.data)
    bm.free()
    h.data.update()
    for p in h.data.polygons:
        p.use_smooth = True

    h.shape_key_add(name="Basis")
    sys_key = h.shape_key_add(name="Systole")
    for i, v in enumerate(h.data.vertices):
        rel = v.co - alpha_c
        # rotational twist about vertical axis strongest toward apex (v lower z)
        twist = 0.16 * max(0.0, (3.2 - v.co.z) / 1.4)
        ct, st = math.cos(twist), math.sin(twist)
        rx = rel.x * ct - rel.y * st
        ry = rel.x * st + rel.y * ct
        contracted = Vector((rx * 0.915, ry * 0.915, rel.z * 0.96))
        sys_key.data[i].co = alpha_c + contracted
    h.data.shape_keys.key_blocks["Systole"].value = 0.0
    assign_material(h, mats["myocardium"])

    # Coronary arteries draped on exact heart surface + normal offset
    cor_objs = []
    # Left anterior descending along sulcus
    lad_pts = []
    for s in range(32):
        v = 0.20 + 0.72 * (s / 31.0)
        u = (0.55 + 0.55 * v) / (2 * math.pi)
        p = heart_pt(u % 1.0, v)
        nrm = (p - (alpha_c + Vector((0.05, 0.0, 0.1)))).normalized()
        lad_pts.append(tuple(p + nrm * 0.007))
    cor_objs.append(sweep_tube("LAD_Coronary", lad_pts, [0.013 - 0.006 * (i / 31.0) for i in range(32)], sides=8, cap_start=True, cap_end=True))
    # Circumflex around AV groove
    cx_pts = []
    for s in range(30):
        u = (0.05 + 0.52 * (s / 29.0)) % 1.0
        p = heart_pt(u, 0.24)
        nrm = (p - alpha_c).normalized()
        cx_pts.append(tuple(p + nrm * 0.007))
    cor_objs.append(sweep_tube("Cx_Coronary", cx_pts, [0.011 - 0.004 * (i / 29.0) for i in range(30)], sides=8, cap_start=True, cap_end=True))

    cor = join_objects(cor_objs, "Coronary_Arteries")
    cor.data.materials.clear()
    cor.data.materials.append(mats["artery"])
    for p in cor.data.polygons:
        p.use_smooth = True

    info = {
        "name": h.name,
        "coronary": cor.name,
        "shapeKeys": [kb.name for kb in h.data.shape_keys.key_blocks],
        "anchor": to_three(alpha_c.x - 0.12, alpha_c.y - 0.42, alpha_c.z + 0.12),
    }
    return [h, cor], info
