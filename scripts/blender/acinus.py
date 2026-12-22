"""Alveolar acinus microcosm for INSPIRA.

World placement: acinus duct centre at Blender (0, -3.85, 1.22) which maps to
Three.js (0, 1.22, 3.85) — foreground micro-stage in front of and below the macro thorax.
"""

import math
import numpy as np
from mathutils import Vector, Matrix

from common import (
    make_grid_surface, sweep_tube, join_objects, set_origin_keep_geometry,
    new_mesh_object, make_ellipsoid, make_icosphere, to_three, link_obj,
)

AC_CENTRE = Vector((0.0, -3.85, 1.22))


def catmull_rom_chain(ctrl, samples_per_seg=8):
    P = [Vector(ctrl[0])] + [Vector(c) for c in ctrl] + [Vector(ctrl[-1])]
    out = []
    for i in range(1, len(P) - 2):
        p0, p1, p2, p3 = P[i - 1], P[i], P[i + 1], P[i + 2]
        for s in range(samples_per_seg):
            t = s / samples_per_seg
            t2, t3 = t * t, t * t * t
            q = 0.5 * ((2 * p1) + (-p0 + p2) * t + (2 * p0 - 5 * p1 + 4 * p2 - p3) * t2 + (-p0 + 3 * p1 - 3 * p2 + p3) * t3)
            out.append(q)
    out.append(Vector(ctrl[-1]))
    return out


def point_on_polyline(pts, t):
    n = len(pts)
    f = max(0.0, min(1.0, t)) * (n - 1)
    i = min(n - 2, int(f))
    u = f - i
    return pts[i].lerp(pts[i + 1], u), (pts[i + 1] - pts[i]).normalized()


def sac_surface_fn(origin, axis, R, alpha_mouth=2.52):
    """Cup-like alveolus opening at neck origin, expanding along +axis.

    u in [0,1] azimuth around axis; v in [0,1] from neck rim (v=0) to dome pole (v=1).
    """
    z_c = -R * math.cos(alpha_mouth)

    def fn(u, v):
        phi = 2.0 * math.pi * u
        alpha = alpha_mouth * (1.0 - v)
        r = R * math.sin(alpha) * (1.0 + 0.022 * math.sin(5.0 * phi + 1.3) * math.sin(3.0 * alpha))
        h = z_c + R * math.cos(alpha)
        # local basis around axis
        z_ax = axis.normalized()
        ref = Vector((0, 0, 1)) if abs(z_ax.z) < 0.9 else Vector((1, 0, 0))
        e1 = z_ax.cross(ref).normalized()
        e2 = z_ax.cross(e1).normalized()
        radial = e1 * math.cos(phi) + e2 * math.sin(phi)
        return origin + radial * r + z_ax * h

    return fn


def surface_normal_at(fn, u, v):
    eps = 0.002
    du = (Vector(fn(u + eps, v)) - Vector(fn(u - eps, v))) / (2 * eps)
    dv = (Vector(fn(u, v + eps)) - Vector(fn(u, min(0.999, max(0.001, v + eps)))) ) / max(1e-6, (min(0.999, max(0.001, v + eps)) - max(0.001, min(0.999, v - eps))))
    if abs(eps - (v + eps)) > 1e-6 and (v + eps) <= 0.999 and (v - eps) >= 0.001:
        dv = (Vector(fn(u, v + eps)) - Vector(fn(u, v - eps))) / (2 * eps)
    n = du.cross(dv)
    if n.length < 1e-9:
        return Vector((0, 0, 1))
    return n.normalized()


def make_local_torus(center, normal, major_r, minor_r, maj_segs=14, min_segs=6):
    n = normal.normalized()
    ref = Vector((1, 0, 0)) if abs(n.x) < 0.85 else Vector((0, 1, 0))
    e1 = n.cross(ref).normalized()
    e2 = n.cross(e1).normalized()
    verts, uvs, faces = [], [], []
    for i in range(maj_segs + 1):
        a = 2 * math.pi * i / maj_segs
        rad = e1 * math.cos(a) + e2 * math.sin(a)
        for j in range(min_segs):
            b = 2 * math.pi * j / min_segs
            p = center + rad * (major_r + minor_r * math.cos(b)) + n * (minor_r * math.sin(b))
            verts.append((p.x, p.y, p.z))
            uvs.append((i / maj_segs, j / min_segs))
    for i in range(maj_segs):
        for j in range(min_segs):
            j1 = (j + 1) % min_segs
            faces.append((i * min_segs + j, (i + 1) * min_segs + j, (i + 1) * min_segs + j1, i * min_segs + j1))
    return new_mesh_object("tmp_torus", verts, faces, uvs=uvs)


def make_loop_tube(points, radius, sides=6, closed=True):
    """Closed loop capillary tube with parallel transport."""
    n = len(points)
    verts, uvs, faces = [], [], []
    # compute per-point tangents
    for i in range(n):
        p_prev = points[(i - 1) % n] if closed or i > 0 else points[i]
        p_next = points[(i + 1) % n] if closed or i < n - 1 else points[i]
        t = (Vector(p_next) - Vector(p_prev)).normalized()
        ref = Vector((0, 0, 1)) if abs(t.z) < 0.9 else Vector((1, 0, 0))
        nn = t.cross(ref).normalized()
        bb = t.cross(nn).normalized()
        for s in range(sides):
            ang = 2 * math.pi * s / sides
            q = Vector(points[i]) + nn * (math.cos(ang) * radius) + bb * (math.sin(ang) * radius)
            verts.append((q.x, q.y, q.z))
            uvs.append((s / sides, i / max(1, n - 1)))
    ring_count = n if closed else n - 1
    for i in range(ring_count):
        i1 = (i + 1) % n
        for s in range(sides):
            s1 = (s + 1) % sides
            faces.append((i * sides + s, i1 * sides + s, i1 * sides + s1, i * sides + s1))
    obj = new_mesh_object("tmp_loop", verts, faces, uvs=uvs)
    return obj


def build_rbc_template_clean(radius=0.011):
    sides = 10
    rhos = [0.35, 0.70, 0.90, 1.0, 0.90, 0.70, 0.35]

    def hh(rho):
        return radius * math.sqrt(max(0.0, 1 - rho * rho)) * (0.2072 + 2.0026 * rho * rho - 1.1228 * rho ** 4) * 0.95

    zs = [hh(0.35), hh(0.70), hh(0.90), 0.0, -hh(0.90), -hh(0.70), -hh(0.35)]
    verts = []
    uvs = []
    # top pole index 0
    verts.append((0.0, 0.0, hh(0.0)))
    uvs.append((0.5, 0.5))
    for ri, rho in enumerate(rhos):
        for s in range(sides):
            a = 2 * math.pi * s / sides
            verts.append((radius * rho * math.cos(a), radius * rho * math.sin(a), zs[ri]))
            uvs.append((0.5 + 0.45 * rho * math.cos(a), 0.5 + 0.45 * rho * math.sin(a)))
    bot_idx = len(verts)
    verts.append((0.0, 0.0, -hh(0.0)))
    uvs.append((0.5, 0.5))
    faces = []
    # top fan
    for s in range(sides):
        faces.append((0, 1 + s, 1 + (s + 1) % sides))
    # ring quads
    for r in range(len(rhos) - 1):
        b0 = 1 + r * sides
        b1 = 1 + (r + 1) * sides
        for s in range(sides):
            s1 = (s + 1) % sides
            faces.append((b0 + s, b1 + s, b1 + s1, b0 + s1))
    # bottom fan (last ring b = 1 + 6*sides)
    lb = 1 + (len(rhos) - 1) * sides
    for s in range(sides):
        faces.append((bot_idx, lb + (s + 1) % sides, lb + s))
    obj = new_mesh_object("RBC_Template", verts, faces, uvs=uvs)
    obj.location = (0.0, -30.0, -30.0)
    obj.hide_render = True
    for p in obj.data.polygons:
        p.use_smooth = True
    return obj


def build_acinus(rng, mats):
    # Alveolar duct curve through acinus cluster centre
    ctrl = [
        AC_CENTRE + Vector((-0.52, 0.10, -0.32)),
        AC_CENTRE + Vector((-0.24, -0.06, -0.34)),
        AC_CENTRE + Vector((0.04, -0.12, -0.06)),
        AC_CENTRE + Vector((0.24, -0.04, 0.26)),
        AC_CENTRE + Vector((0.52, 0.08, 0.30)),
    ]
    duct_pts = catmull_rom_chain(ctrl, samples_per_seg=10)

    # Respiratory bronchiole feeding into duct from upper-left
    inflow_pts = [
        (AC_CENTRE.x - 0.56, AC_CENTRE.y + 0.05, AC_CENTRE.z - 0.18),
        (AC_CENTRE.x - 0.50, AC_CENTRE.y + 0.06, AC_CENTRE.z - 0.12),
        (ctrl[0].x - 0.05, ctrl[0].y + 0.02, ctrl[0].z - 0.03),
        tuple(duct_pts[0]),
    ]
    duct_full_pts = [Vector(p) for p in inflow_pts[:-1]] + duct_pts
    duct_radii = [0.062 * (1 - 0.15 * (i / (len(duct_full_pts) - 1))) for i in range(len(duct_full_pts))]
    duct_obj = sweep_tube("Alveolar_Duct", [tuple(p) for p in duct_full_pts], duct_radii, sides=20, cap_start=False, cap_end=False)
    clean_degenerate(duct_obj)
    duct_obj.data.materials.append(mats["lumen"])
    # double-sided handled in Three.js

    # 20 alveolar sacs around duct using golden-angle phyllotaxis (no overlapping necks)
    n_sac = 20
    golden = 2.3999632297
    sac_objs = []
    sac_fns = []
    sac_necks_b = []
    sac_radii = []
    sac_axes = []
    pore_objs = []
    pneu_objs = []

    # sample duct frames along alveolar-duct portion only (indices after bronchiole lead-in)
    lead = len(inflow_pts) - 1
    duct_only = duct_full_pts[lead:]
    n_duct = len(duct_only)

    rng_local = rng

    for i in range(n_sac):
        t = 0.07 + 0.86 * (i / (n_sac - 1))
        fi = t * (n_duct - 1)
        ii = min(n_duct - 2, int(fi))
        frac = fi - ii
        dp = duct_only[ii].lerp(duct_only[ii + 1], frac)
        tang = (duct_only[ii + 1] - duct_only[ii]).normalized()
        # frame perpendicular to tangent
        ref = Vector((0, 0, 1)) if abs(tang.z) < 0.85 else Vector((1, 0, 0))
        e1 = tang.cross(ref).normalized()
        e2 = tang.cross(e1).normalized()
        az = i * golden + 0.4
        radial = (e1 * math.cos(az) + e2 * math.sin(az)).normalized()
        # tilt axis slightly downstream and slightly toward camera front (-Y)
        axis_dir = (radial * 0.86 + tang * 0.24 + Vector((0.0, -0.24, 0.0))).normalized()
        neck = dp + radial * 0.046  # starts just inside duct wall so mouth connects seamlessly
        R = 0.132 + 0.024 * ((i * 7) % 5) / 4.0
        alpha_m = 2.50
        fn = sac_surface_fn(neck, axis_dir, R, alpha_m)
        sac = make_grid_surface(f"Alveolus_{i:02d}", 32, 22, fn, u_tiles=1.0, v_tiles=1.0, wrap_u=True, flip=False)
        # Recalculate normals outward: dome tip at v=1 should have outward normal along +axis_dir
        clean_degenerate(sac)
        set_origin_keep_geometry(sac, neck)
        sac.data.materials.append(mats["alveolus"])
        sac_objs.append(sac)
        sac_fns.append(fn)
        sac_necks_b.append(neck)
        sac_radii.append(R)
        sac_axes.append(axis_dir)

        # Pores of Kohn: 3 small septal rings on inner wall
        for pk in range(3):
            vu = 0.34 + 0.14 * pk + 0.04 * ((i + pk) % 3)
            pu = (0.17 * pk + 0.31 * i) % 1.0
            pos = Vector(fn(pu, vu))
            # surface normal: inward toward sac lumen (toward sac axis interior)
            nrm = surface_normal_at(fn, pu, vu)
            # test orientation relative to interior point
            interior = neck + axis_dir * (R * 0.8)
            if (pos - interior).dot(nrm) < 0:
                pass  # nrm points inward
            else:
                nrm = -nrm
            ring = make_local_torus(pos + nrm * 0.0015, nrm, 0.0125, 0.0028, maj_segs=12, min_segs=6)
            pore_objs.append(ring)

        # Type II pneumocytes: 7 clusters of tiny cuboidal cells along septal rims
        for ck in range(7):
            cu = ((i * 0.37 + ck * 0.143) % 1.0)
            cv = 0.22 + 0.56 * ((ck * 0.29 + i * 0.13) % 1.0)
            pos = Vector(fn(cu, cv))
            nrm = surface_normal_at(fn, cu, cv)
            interior = neck + axis_dir * (R * 0.85)
            if (pos - interior).dot(nrm) > 0:
                nrm = -nrm  # nrm now points into lumen interior
            base_p = pos + nrm * 0.004
            for subk in range(3):
                off = Vector((math.cos(subk * 2.1 + ck), math.sin(subk * 2.1 + ck), 0.4 * (subk - 1))) * 0.008
                cell = make_ellipsoid(f"pn_{i}_{ck}_{subk}", base_p + off, (0.0075, 0.0075, 0.0085), segs=8, rings=5)
                pneu_objs.append(cell)

    pores_all = join_objects(pore_objs, "Alveolar_Pores")
    pores_all.data.materials.append(mats["lumen"])
    for p in pores_all.data.polygons:
        p.use_smooth = True

    pneu_all = join_objects(pneu_objs, "TypeII_Pneumocytes")
    pneu_all.data.materials.append(mats["pneumocyte"])
    for p in pneu_all.data.polygons:
        p.use_smooth = True

    # Capillary webs draped on outer sac surfaces (offset along outward normal)
    cap_objs = []
    cap_paths_manifest = []
    for i, fn in enumerate(sac_fns):
        neck = sac_necks_b[i]
        loops = []
        for l in range(6):
            alpha_base = 0.62 + 0.26 * l  # polar band from dome down toward neck
            pts = []
            Npts = 26
            for k in range(Npts):
                t = k / Npts
                phi = 2 * math.pi * t
                alpha = alpha_base + 0.16 * math.sin(2 * math.pi * t * 2 + l * 1.7) + 0.09 * math.cos(2 * math.pi * t * 3 + i)
                alpha = max(0.32, min(2.32, alpha))
                # map polar angle alpha (from dome top) to v parameter: v = 1 - alpha/alpha_m
                v = 1.0 - alpha / 2.50
                u = phi / (2 * math.pi)
                pos = Vector(fn(u, v))
                nrm = surface_normal_at(fn, u, v)
                # outward = away from sac interior centre
                interior = neck + sac_axes[i] * (sac_radii[i] * 0.85)
                if (pos - interior).dot(nrm) < 0:
                    nrm = -nrm
                q = pos + nrm * 0.0090  # outside septal wall -> zero penetration
                pts.append(q)
            ct = make_loop_tube(pts, 0.0076, sides=6, closed=True)
            cap_objs.append(ct)
            loops.append([to_three(q.x, q.y, q.z) for q in pts])
        cap_paths_manifest.append({
            "neck": to_three(neck.x, neck.y, neck.z),
            "sacIndex": i,
            "loops": loops,
        })

    cap_net = join_objects(cap_objs, "Capillary_Network")
    cap_net.data.materials.append(mats["capillary"])
    for p in cap_net.data.polygons:
        p.use_smooth = True

    # Macrophages inside three sacs
    mac_objs = []
    mac_positions_three = []
    for mi, sac_idx in enumerate((3, 10, 16)):
        neck = sac_necks_b[sac_idx]
        ax = sac_axes[sac_idx]
        base = neck + ax * (sac_radii[sac_idx] * 0.85)
        m = make_icosphere(f"Macrophage_{mi}", base, 0.024, subdiv=2)
        # sculpt pseudopodia bumpy lobes
        for v in m.data.vertices:
            p = v.co.normalized()
            bump = 1.0 + 0.24 * (math.sin(p.x * 7.0 + mi) * math.sin(p.y * 6.0) * math.cos(p.z * 5.0 + mi))
            v.co = Vector((p.x * 0.024 * bump, p.y * 0.022 * bump, p.z * 0.025 * bump))
        m.data.update()
        m.location = base
        m.data.materials.append(mats["macrophage"])
        mac_objs.append(m)
        mac_positions_three.append(to_three(base.x, base.y, base.z))

    rbc = build_rbc_template_clean(0.0115)
    rbc.data.materials.append(mats["rbc"])
    for p in rbc.data.polygons:
        p.use_smooth = True
    link_obj(rbc, "Templates")

    # Duct centreline points in Three.js for O2/CO2 advection
    duct_three = [to_three(p.x, p.y, p.z) for p in duct_pts]
    bronchiole_three = [to_three(p.x, p.y, p.z) for p in duct_full_pts[:len(inflow_pts)]]

    sacs_three = [to_three(n.x, n.y, n.z) for n in sac_necks_b]

    info = {
        "count": n_sac,
        "centre_three": to_three(AC_CENTRE.x, AC_CENTRE.y, AC_CENTRE.z),
        "duct_path": duct_three,
        "bronchiole_inflow": bronchiole_three,
        "sac_necks": sacs_three,
        "sac_names": [o.name for o in sac_objs],
        "macrophages": mac_positions_three,
        "capillaries": cap_paths_manifest,
        "rbc_template": rbc.name,
        "rbc_radius": 0.0115,
    }
    objs = sac_objs + [duct_obj, pores_all, pneu_all, cap_net] + mac_objs + [rbc]
    return objs, info


def clean_degenerate(obj):
    import bmesh
    bm = bmesh.new()
    bm.from_mesh(obj.data)
    bmesh.ops.remove_doubles(bm, verts=list(bm.verts), dist=0.0002)
    bmesh.ops.dissolve_degenerate(bm, dist=0.00015, edges=list(bm.edges))
    bm.to_mesh(obj.data)
    bm.free()
    obj.data.update()
    for p in obj.data.polygons:
        p.use_smooth = True
