"""Procedural 12-generation bronchial tree for Blender 5.3.

Produces:
- `Airways_Proximal` (gens 1-8): Skin -> Subsurf -> Solidify hollow-lumen smooth Y-junction mesh.
  Material slot 0 = outer bronchial mucosa, slot 1 = inner lumen mucosa.
  Vertex colour 'Color' (COLOR_0): R = smooth-muscle sensitivity, G = inner-lumen flag,
  B = normalized radius.
- `Trachea_C_Rings`: 16 ivory cartilage C-rings opening posteriorly (+Y Blender).
- `Bronchioles_Distal_L`, `Bronchioles_Distal_R` (gens 9-12): merged low-poly smooth tubes.

All anchors and flythrough path exported to manifest in Three.js coordinates.
"""

import math
import random
import numpy as np
import bpy
import bmesh
from mathutils import Vector

from common import (
    new_mesh_object, make_torus_arc, join_objects, apply_modifier,
    set_vertex_colors, to_three, sweep_tube, make_icosphere, assign_material,
)


# Lobe centre targets in Blender coordinates (bx = anatomical left +, by = anterior -, bz = up)
LOBE_TARGETS = {
    "R_Upper":   {"centre": (-0.70, -0.06, 3.62), "radii": (0.48, 0.68, 0.52), "side": -1},
    "R_Middle":  {"centre": (-0.86, -0.46, 2.86), "radii": (0.38, 0.42, 0.30), "side": -1},
    "R_Lower":   {"centre": (-0.72,  0.14, 2.22), "radii": (0.56, 0.74, 0.50), "side": -1},
    "L_Upper":   {"centre": ( 0.74, -0.08, 3.48), "radii": (0.46, 0.66, 0.58), "side":  1},
    "L_Lower":   {"centre": ( 0.74,  0.14, 2.20), "radii": (0.52, 0.72, 0.52), "side":  1},
}


class SpatialIndex:
    """Simple spatial hash over skeleton segments for fast nearest-axis queries."""

    def __init__(self, segs, cell=0.22):
        self.segs = segs  # list of (a_vec3, b_vec3, r_a, r_b, sens)
        self.cell = cell
        self.grid = {}
        for idx, (a, b, ra, rb, s) in enumerate(segs):
            a = np.asarray(a, dtype=np.float32)
            b = np.asarray(b, dtype=np.float32)
            lo = np.minimum(a, b) - max(ra, rb) - cell
            hi = np.maximum(a, b) + max(ra, rb) + cell
            c0 = np.floor(lo / cell).astype(int)
            c1 = np.floor(hi / cell).astype(int)
            for ix in range(c0[0], c1[0] + 1):
                for iy in range(c0[1], c1[1] + 1):
                    for iz in range(c0[2], c1[2] + 1):
                        self.grid.setdefault((ix, iy, iz), []).append(idx)

    def query(self, pts):
        """Vectorised nearest segment radius & sensitivity for Nx3 numpy array."""
        pts = np.asarray(pts, dtype=np.float32)
        n = len(pts)
        best_d = np.full(n, 1e9, dtype=np.float32)
        best_r = np.zeros(n, dtype=np.float32)
        best_s = np.zeros(n, dtype=np.float32)
        for i, p in enumerate(pts):
            c = np.floor(p / self.cell).astype(int)
            cand = set()
            for dx in (-1, 0, 1):
                for dy in (-1, 0, 1):
                    for dz in (-1, 0, 1):
                        cand.update(self.grid.get((c[0] + dx, c[1] + dy, c[2] + dz), ()))
            if not cand:
                continue
            idxs = list(cand)
            seg_arr = self._arr
            A = seg_arr[idxs, 0:3]
            B = seg_arr[idxs, 3:6]
            AB = B - A
            ap = p - A
            denom = np.maximum(1e-9, (AB * AB).sum(axis=1))
            t = np.clip((ap * AB).sum(axis=1) / denom, 0.0, 1.0)
            proj = A + AB * t[:, None]
            d = np.sqrt(((p - proj) ** 2).sum(axis=1))
            j = int(np.argmin(d))
            best_d[i] = d[j]
            best_r[i] = seg_arr[idxs[j], 6] * (1.0 - t[j]) + seg_arr[idxs[j], 7] * t[j]
            best_s[i] = seg_arr[idxs[j], 8]
        return best_d, best_r, best_s

    def bind(self):
        self._arr = np.array(
            [(a[0], a[1], a[2], b[0], b[1], b[2], ra, rb, s) for a, b, ra, rb, s in self.segs],
            dtype=np.float32,
        )


def sample_targets_in_lobe(rng, lobe_key, count):
    spec = LOBE_TARGETS[lobe_key]
    cx, cy, cz = spec["centre"]
    rx, ry, rz = spec["radii"]
    pts = []
    tries = 0
    while len(pts) < count and tries < count * 80:
        tries += 1
        u = rng.uniform(-1, 1)
        v = rng.uniform(-1, 1)
        w = rng.uniform(-1, 1)
        if u * u + v * v + w * w > 1.0:
            continue
        x, y, z = cx + u * rx, cy + v * ry, cz + w * rz
        # Respect cardiac notch on anatomical left anterior-medial region
        if lobe_key == "L_Upper" and x < 0.58 and y < -0.32 and z < 3.3:
            continue
        pts.append((x, y, z))
    return pts


def build_skeleton(rng):
    """Return nodes list and edges list (i0, i1, gen_child, lobe_key)."""
    nodes = []
    edges = []
    node_lobe = []

    # Node 0: trachea inlet; Node 1: carina
    trachea_top = (0.0, -0.14, 4.96)
    carina = (0.0, -0.02, 4.14)
    nodes.append(trachea_top)
    nodes.append(carina)
    node_lobe.extend(["TRACHEA", "CARINA"])
    edges.append((0, 1, 1, "TRACHEA"))

    main_branches = [
        # (side, hilum, main_radius, target lobe_keys with weights)
        (-1, (-0.36, -0.01, 3.82), 0.098, ["R_Upper", "R_Middle", "R_Lower"]),
        ( 1, ( 0.40, -0.01, 3.86), 0.088, ["L_Upper", "L_Lower"]),
    ]

    node_radii = [0.132, 0.126]

    # Pre-sample targets per lobe (dense enough for 12 generations)
    lobe_points = {}
    for key in LOBE_TARGETS:
        lobe_points[key] = sample_targets_in_lobe(rng, key, 210 if "Upper" in key or "Lower" in key else 90)

    main_lobar_stems_all = []
    for side, hilum, mr, keys in main_branches:
        combined = []
        for k in keys:
            combined.extend(lobe_points[k])
        nodes.append(hilum)
        hi_idx = len(nodes) - 1
        node_radii.append(mr)
        node_lobe.append(keys[0])
        parent_main_edge = len(edges)
        edges.append((1, hi_idx, 2, keys[0]))
        # Lobar branch offsets: split hilum -> lobar stem points toward each lobe's target cluster
        lobar_stems = []
        for k in keys:
            spec = LOBE_TARGETS[k]
            tc = np.array(spec["centre"])
            h = np.array(hilum)
            lobe_stem_end = h + (tc - h) * 0.30
            nodes.append(tuple(lobe_stem_end))
            si = len(nodes) - 1
            node_radii.append(mr * 0.72)
            node_lobe.append(k)
            edges.append((hi_idx, si, 3, k))
            lobar_stems.append((si, lobe_stem_end, lobe_points[k], k, mr * 0.72))
        main_lobar_stems_all.append((side, lobar_stems))

    # Recursive branching per lobar stem down to generation 12
    def grow_from(start_idx, targets, direction, radius, gen, lobe_key):
        """Place child endpoint and recurse (clean wrapper so gen numbering matches parent)."""
        if gen > 12:
            return
        p = np.array(nodes[start_idx])
        t_arr = np.array(targets) if targets else np.array([nodes[start_idx]]) + np.array(direction) * 0.04
        mean_t = t_arr.mean(axis=0)
        to_mean = mean_t - p
        nrm = np.linalg.norm(to_mean)
        desired = to_mean / max(1e-6, nrm)
        blend = np.array(direction) * 0.35 + desired * 0.65
        blend = blend / max(1e-6, np.linalg.norm(blend))
        seg_len = max(0.024, min(0.22, nrm * 0.62))
        if seg_len < 0.028:
            seg_len = 0.028
        end = p + blend * seg_len
        spec = LOBE_TARGETS[lobe_key]
        c = np.array(spec["centre"])
        rr = np.array(spec["radii"]) * 1.02
        rel = (end - c) / rr
        rl = np.linalg.norm(rel)
        if rl > 1.0:
            rel = rel / rl * 0.98
            end = c + rel * rr
        r_next = max(0.0045, min(radius * 0.80, radius * (0.85 if gen < 8 else 0.78)))
        c_idx = len(nodes)
        nodes.append((float(end[0]), float(end[1]), float(end[2])))
        node_radii.append(r_next)
        node_lobe.append(lobe_key)
        edges.append((start_idx, c_idx, gen, lobe_key))
        if gen >= 12:
            return
        if len(targets) >= 2 and gen <= 11:
            diffs = t_arr - mean_t
            cov = diffs.T @ diffs
            eigvals, eigvecs = np.linalg.eigh(cov)
            axis = eigvecs[:, int(np.argmax(eigvals))]
            proj = diffs @ axis
            g1 = [targets[i] for i in range(len(targets)) if proj[i] <= 0]
            g2 = [targets[i] for i in range(len(targets)) if proj[i] > 0]
            if not g1 or not g2:
                g1, g2 = targets[0::2], targets[1::2]
            for grp in (g1, g2):
                if grp:
                    gm = np.array(grp).mean(axis=0)
                    d = gm - np.array(nodes[c_idx])
                    ln = np.linalg.norm(d)
                    du = d / ln if ln > 1e-6 else blend
                    grow_from(c_idx, grp, du, r_next, gen + 1, lobe_key)
        else:
            grow_from(c_idx, targets, blend, r_next, gen + 1, lobe_key)

    # Launch from each lobar stem
    for side, lobar_stems in main_lobar_stems_all:
        for si, stem_pos, t_pts, k, r_stem in lobar_stems:
            grow_from(si, t_pts, np.array(LOBE_TARGETS[k]["centre"]) - np.array(stem_pos), r_stem, 4, k)

    return nodes, edges, node_radii, node_lobe


def make_hollow_proximal(name, verts, edges, radii, sens, materials):
    """Build outer skin tree (gen<=8 edges) with Subsurf then Solidify into true inner lumen."""
    me = bpy.data.meshes.new(name)
    me.from_pydata(verts, edges, [])
    obj = bpy.data.objects.new(name, me)
    bpy.context.scene.collection.objects.link(obj)

    sk = obj.modifiers.new("Skin", 'SKIN')
    sv = obj.data.skin_vertices[0].data
    for i, r in enumerate(radii):
        # guard radius relative to attached edge lengths for clean skin junctions
        min_edge = 1.0
        for a, b in edges:
            if a == i or b == i:
                el = (Vector(verts[a]) - Vector(verts[b])).length
                min_edge = min(min_edge, el)
        rr = min(r, min_edge * 0.36)
        rr = max(rr, 0.012)
        sv[i].radius = (rr, rr)
    sv[0].use_root = True
    sk.use_smooth_shade = True

    sub = obj.modifiers.new("Sub", 'SUBSURF')
    sub.levels = 1
    sub.render_levels = 1

    apply_modifier(obj, "Skin")
    apply_modifier(obj, "Sub")

    # Now compute thickness weights from edge lengths directly via bounding radius heuristic
    # (distances from skin skeleton points computed after applying below)
    for p in me.polygons:
        p.use_smooth = True
    return obj


def apply_lumen_and_colors(obj, index, sens_scale=1.0):
    me = obj.data
    n = len(me.vertices)
    coords = np.empty(n * 3, dtype=np.float32)
    me.vertices.foreach_get("co", coords)
    coords = coords.reshape((n, 3))

    index.bind()
    # Run Solidify with wall thickness proportional to local radius
    # Estimate local radius via bounding of proximal radius = 0.09 average, use vertex group on all verts with smooth falloff
    # Compute radius estimate via query BEFORE solidify
    d, r, s = index.query(coords)

    vg = obj.vertex_groups.new(name="WallThick")
    weights = np.clip((r * 0.17) / 0.042, 0.12, 1.0)
    # group add in chunks to avoid slow per-vertex calls? vertex_groups.add supports list of indices with single weight
    groups = {}
    for i, w in enumerate(weights):
        key = round(float(w), 2)
        groups.setdefault(key, []).append(i)
    for key, idxs in groups.items():
        vg.add(idxs, key, 'REPLACE')

    sol = obj.modifiers.new("Solid", 'SOLIDIFY')
    sol.thickness = 0.042
    sol.offset = -1.0
    sol.use_rim = True
    sol.use_even_offset = False
    sol.vertex_group = "WallThick"
    apply_modifier(obj, "Solid")

    # Re-read final vertices after solidify and classify inner/outer shells + nearest radius
    me = obj.data
    n = len(me.vertices)
    coords = np.empty(n * 3, dtype=np.float32)
    me.vertices.foreach_get("co", coords)
    coords = coords.reshape((n, 3))
    d, r, s = index.query(coords)

    # Outer shell radius ~ r, inner shell sits at r - wall thickness (radius = 0.17*r)
    # Threshold at 0.90*r works cleanly because outer and inner are separated by ~0.17*r
    is_inner = (d < (r * 0.91)).astype(np.float32)

    # Assign material slots: slot 0 outer mucosa, slot 1 inner lumen
    # Vectorised polygon centre from loop vertices
    mesh_n = len(me.vertices)
    poly_mats = []
    for poly in me.polygons:
        vs = [me.vertices[vi].co for vi in poly.vertices]
        cx = sum(v.x for v in vs) / len(vs)
        cy = sum(v.y for v in vs) / len(vs)
        cz = sum(v.z for v in vs) / len(vs)
        poly_mats.append((cx, cy, cz))
    pm = np.array(poly_mats, dtype=np.float32)
    pd, pr, ps = index.query(pm)
    p_inner = (pd < (pr * 0.90)).astype(np.int32)
    me.polygons.foreach_set("material_index", p_inner.tolist())

    colors = np.stack([np.clip(s * sens_scale, 0, 1), is_inner, np.clip(r / 0.13, 0, 1)], axis=1)
    set_vertex_colors(obj, colors.tolist())

    # Cube-project UVs so glTF has valid non-zero UVs
    bpy.ops.object.select_all(action='DESELECT')
    obj.select_set(True)
    bpy.context.view_layer.objects.active = obj
    bpy.ops.object.mode_set(mode='EDIT')
    bpy.ops.mesh.select_all(action='SELECT')
    bpy.ops.uv.cube_project(cube_size=0.5)
    bpy.ops.object.mode_set(mode='OBJECT')
    for p in me.polygons:
        p.use_smooth = True
    return int(np.sum(p_inner)), int(np.sum(1 - p_inner))


def build_distal_tubes(name, segs, mat):
    """Merged 6-sided smooth tubes for generations 9-12 (lightweight)."""
    verts = []
    faces = []
    uvs = []
    col = []
    sides = 6
    for (a, b, ra, rb, lobe_key, gen) in segs:
        a = Vector(a)
        b = Vector(b)
        d = (b - a)
        ln = d.length
        if ln < 1e-5:
            continue
        t = d.normalized()
        up = Vector((0, 0, 1)) if abs(t.z) < 0.9 else Vector((1, 0, 0))
        n = t.cross(up).normalized()
        bn = t.cross(n).normalized()
        sens = min(1.0, 0.45 + 0.12 * gen)
        base = len(verts)
        rings = 3
        for k in range(rings):
            u = k / (rings - 1)
            # gentle organic curvature bow
            mid = a.lerp(b, u) + n * (math.sin(math.pi * u) * ln * 0.06)
            r = ra * (1 - u) + rb * u
            for s in range(sides):
                ang = 2 * math.pi * s / sides
                q = mid + n * (math.cos(ang) * r) + bn * (math.sin(ang) * r)
                verts.append((q.x, q.y, q.z))
                uvs.append((s / sides, u))
                col.append((sens, 0.0, min(1.0, r / 0.13)))
        for k in range(rings - 1):
            for s in range(sides):
                s1 = (s + 1) % sides
                faces.append((base + k * sides + s, base + k * sides + s1, base + (k + 1) * sides + s1, base + (k + 1) * sides + s))
        # cap end so no open holes
        c_idx = len(verts)
        verts.append((b.x, b.y, b.z))
        uvs.append((0.5, 1.0))
        col.append((sens, 0.0, min(1.0, rb / 0.13)))
        last_ring = base + (rings - 1) * sides
        for s in range(sides):
            faces.append((c_idx, last_ring + s, last_ring + (s + 1) % sides))
    obj = new_mesh_object(name, verts, faces, uvs=uvs, collection="INSPIRA")
    obj.data.materials.append(mat)
    set_vertex_colors(obj, col)
    return obj


def build_airways(rng, mats):
    nodes, edges, node_radii, node_lobe = build_skeleton(rng)
    n_nodes = len(nodes)
    max_gen_seen = max(e[2] for e in edges)

    # Build adjacency degree to find root(s)
    degree = {i: 0 for i in range(n_nodes)}
    adj = {i: [] for i in range(n_nodes)}
    for ei, (a, b, gen, lk) in enumerate(edges):
        degree[a] += 1
        degree[b] += 1
        adj[a].append((b, ei))
        adj[b].append((a, ei))

    # Proximal tree: trachea (edge 0) + all edges with child generation <= 8
    # Clean graph-based reachable set within gen<=8 from root 0:
    prox_set = {0}
    frontier = [0]
    prox_edges = set()
    while frontier:
        nxt = []
        for u in frontier:
            for v, ei in adj[u]:
                gen = edges[ei][2]
                if gen <= 8 and v not in prox_set:
                    prox_set.add(v)
                    prox_edges.add(ei)
                    nxt.append(v)
        frontier = nxt
    prox_vertices = sorted(prox_set)
    remap = {v: i for i, v in enumerate(prox_vertices)}
    pv = [nodes[v] for v in prox_vertices]
    pr = [node_radii[v] for v in prox_vertices]
    pe = [(remap[edges[ei][0]], remap[edges[ei][1]]) for ei in sorted(prox_edges)]
    psens = []
    for v in prox_vertices:
        # radius-based smooth muscle sensitivity (cartilage fades distally)
        r = node_radii[v]
        s = max(0.0, min(1.0, (0.085 - r) / 0.07))
        if v in (0, 1):
            s = 0.05
        psens.append(s)

    proximal_obj = make_hollow_proximal("Airways_Proximal", pv, pe, pr, psens, mats)
    proximal_obj.data.materials.append(mats["mucosa_outer"])
    proximal_obj.data.materials.append(mats["lumen"])

    # Index from ALL skeleton edges for distance/radius queries
    all_segs = []
    for ei, (a, b, gen, lk) in enumerate(edges):
        r_a = node_radii[a]
        r_b = node_radii[b]
        rm = max(r_a, r_b)
        sens = max(0.0, min(1.0, (0.085 - rm) / 0.07))
        all_segs.append((nodes[a], nodes[b], r_a, r_b, sens))
    spatial = SpatialIndex(all_segs, cell=0.22)
    inner_faces, outer_faces = apply_lumen_and_colors(proximal_obj, spatial)

    # Tracheal cartilage C-rings (16 rings opening posteriorly)
    rings = []
    top = Vector(nodes[0])
    car = Vector(nodes[1])
    for k in range(16):
        u = 0.07 + 0.86 * (k / 15.0)
        p = top.lerp(car, u)
        ring = make_torus_arc(f"CRing_{k:02d}", (p.x, p.y, p.z), 0.133, 0.0135, arc_deg=268.0, major_segs=36, minor_segs=8)
        rings.append(ring)
    c_rings_obj = join_objects(rings, "Trachea_C_Rings")
    c_rings_obj.data.materials.append(mats["cartilage"])

    # Distal bronchioles gens 9-12 split left/right by side sign of x
    distal_segs_L = []
    distal_segs_R = []
    for ei, (a, b, gen, lk) in enumerate(edges):
        if gen <= 8:
            continue
        ra = node_radii[a]
        rb = node_radii[b]
        side_mid = (nodes[a][0] + nodes[b][0]) * 0.5
        item = (nodes[a], nodes[b], ra, rb, lk, gen)
        if side_mid >= 0:
            distal_segs_L.append(item)
        else:
            distal_segs_R.append(item)

    distal_L = build_distal_tubes("Bronchioles_Distal_L", distal_segs_L, mats["mucosa_outer"])
    distal_R = build_distal_tubes("Bronchioles_Distal_R", distal_segs_R, mats["mucosa_outer"])

    # Build flythrough centreline path in Three.js coords: trachea -> RIGHT main bronchus -> lobar stem (wider lumen)
    # Right side is anatomical right = negative X
    path_b = []
    path_r = []
    # from slightly above trachea down to carina
    for k in range(8):
        u = k / 7.0
        p = Vector(nodes[0]).lerp(Vector(nodes[1]), u * 1.05)
        path_b.append((p.x, p.y, p.z))
        path_r.append(0.105)
    # right main bronchus node: child of node 1 with negative x
    main_r_idx = None
    for nb, ei in adj[1]:
        if nodes[nb][0] < 0:
            main_r_idx = nb
            break
    if main_r_idx is not None:
        for u in (0.33, 0.66, 1.0):
            p = Vector(nodes[1]).lerp(Vector(nodes[main_r_idx]), u)
            path_b.append((p.x, p.y, p.z))
            path_r.append(0.075)
        # follow path toward R_Upper lobe stem and onward while lumen stays wide
        cur = main_r_idx
        prev = 1
        for step in range(4):
            candidates = [(nb, ei) for nb, ei in adj[cur] if nb != prev]
            if not candidates:
                break
            candidates.sort(key=lambda it: -nodes[it[0]][2])
            nxt = candidates[0][0]
            r_node = node_radii[nxt]
            if r_node < 0.032:
                break
            for u in (0.5, 1.0):
                p = Vector(nodes[cur]).lerp(Vector(nodes[nxt]), u)
                path_b.append((p.x, p.y, p.z))
                path_r.append(max(0.03, r_node * 0.72))
            prev = cur
            cur = nxt

    fly_three = [to_three(*p) for p in path_b]
    branch_count = len(edges)
    terminal_count = sum(1 for i in range(n_nodes) if len(adj[i]) == 1 and i not in (0,))

    info = {
        "generations": int(max_gen_seen),
        "branch_segments": int(branch_count),
        "terminal_bronchioles": int(terminal_count),
        "proximal_inner_faces": inner_faces,
        "proximal_outer_faces": outer_faces,
        "proximal_tris": int(sum(len(p.vertices) - 2 for p in proximal_obj.data.polygons)),
        "distal_tris": int(sum(len(p.vertices) - 2 for p in distal_L.data.polygons) + sum(len(p.vertices) - 2 for p in distal_R.data.polygons)),
        "flythrough_path": fly_three,
        "flythrough_radii": path_r,
        "carina_three": to_three(*nodes[1]),
    }
    endo_lumen = build_endoscope_lumen(path_b, path_r, mats)
    info["endoscopeLumen"] = endo_lumen.name
    objs = [proximal_obj, c_rings_obj, distal_L, distal_R, endo_lumen]
    return objs, info



def _centripetal_cubic_point(pts, t):
    """Exact match to Three.js CatmullRomCurve3 (centripetal, closed=false) getPoint(t)."""
    l = len(pts)
    p = (l - 1) * t
    int_point = int(math.floor(p))
    weight = p - int_point
    if weight == 0.0 and int_point == l - 1:
        int_point = l - 2
        weight = 1.0
    p1 = Vector(pts[int_point])
    p2 = Vector(pts[int_point + 1]) if int_point + 1 < l else Vector(pts[l - 1])
    p0 = Vector(pts[int_point - 1]) if int_point > 0 else (Vector(pts[0]) * 2.0 - Vector(pts[1]))
    p3 = Vector(pts[int_point + 2]) if int_point + 2 < l else (Vector(pts[l - 1]) * 2.0 - Vector(pts[l - 2]))

    def dt(a, b):
        return max(1e-4, ((a - b).length_squared) ** 0.25)

    dt0 = dt(p0, p1)
    dt1 = dt(p1, p2)
    dt2 = dt(p2, p3)

    def calc_poly(x0, x1, x2, x3):
        t1 = (x1 - x0) / dt0 - (x2 - x0) / (dt0 + dt1) + (x2 - x1) / dt1
        t2 = (x2 - x1) / dt1 - (x3 - x1) / (dt1 + dt2) + (x3 - x2) / dt2
        t1 *= dt1
        t2 *= dt1
        c0 = x1
        c1 = t1
        c2 = -3.0 * x1 + 3.0 * x2 - 2.0 * t1 - t2
        c3 = 2.0 * x1 - 2.0 * x2 + t1 + t2
        return c0 + c1 * weight + c2 * weight * weight + c3 * weight * weight * weight

    return Vector((calc_poly(p0.x, p1.x, p2.x, p3.x), calc_poly(p0.y, p1.y, p2.y, p3.y), calc_poly(p0.z, p1.z, p2.z, p3.z)))


def build_endoscope_lumen(path_b, path_r, mats):
    """Continuous open-ended inner mucosal bronchoscope lumen swept exactly along the flythrough spline.

    Vertices are oriented with inward-facing winding so internal endoscopy renders the mucosa cleanly
    with no bifurcation septa, self-intersecting Skin caps, or external mesh intrusions.
    """
    # Dense arc-length table on fine parameter grid (superset of Three's 200 divisions)
    M = 4000
    ts = [i / M for i in range(M + 1)]
    samples = [_centripetal_cubic_point(path_b, t) for t in ts]
    cum = [0.0]
    for i in range(1, len(samples)):
        cum.append(cum[-1] + (samples[i] - samples[i - 1]).length)
    total_len = cum[-1]

    # Knot arc-length fractions u_k of the 19 control points for monotone radius interpolation
    u_knots = []
    j = 0
    for k in range(len(path_b)):
        target_t = k / (len(path_b) - 1)
        while j < M and ts[j + 1] < target_t:
            j += 1
        frac = 0.0 if j == 0 else (target_t - ts[j]) / max(1e-9, ts[j + 1] - ts[j])
        arc = cum[j] + (cum[j + 1] - cum[j]) * frac
        u_knots.append(arc / total_len)
    u_knots[0] = 0.0
    u_knots[-1] = 1.0

    def interp_r(u):
        for k in range(len(u_knots) - 1):
            if u <= u_knots[k + 1]:
                span = max(1e-6, u_knots[k + 1] - u_knots[k])
                w = max(0.0, min(1.0, (u - u_knots[k]) / span))
                w = w * w * (3.0 - 2.0 * w)
                return path_r[k] * (1 - w) + path_r[k + 1] * w
        return path_r[-1]

    def point_at_u(u):
        arc_target = max(0.0, min(1.0, u)) * total_len
        lo, hi = 0, M
        while lo + 1 < hi:
            mid = (lo + hi) // 2
            if cum[mid] < arc_target:
                lo = mid
            else:
                hi = mid
        f = (arc_target - cum[lo]) / max(1e-12, cum[hi] - cum[lo])
        return samples[lo].lerp(samples[hi], f)

    N_RINGS = 190
    N_RAD = 32
    centers = []
    for i in range(N_RINGS + 1):
        u = 0.004 + (i / N_RINGS) * 0.994  # full flythrough span with open lumen ends
        centers.append(point_at_u(u))

    verts = []
    vnorms = []
    frames = []
    # Parallel-transport frame initialization (posterior-anterior frame stable)
    up_init = Vector((1.0, 0.0, 0.0))
    for i in range(N_RINGS + 1):
        c = centers[i]
        if i == 0:
            tang = (centers[1] - centers[0]).normalized()
        elif i == N_RINGS:
            tang = (centers[N_RINGS] - centers[N_RINGS - 1]).normalized()
        else:
            tang = (centers[i + 1] - centers[i - 1]).normalized()
        n_vec = up_init - tang * up_init.dot(tang)
        if n_vec.length < 1e-4:
            alt = Vector((0.0, 1.0, 0.0))
            n_vec = alt - tang * alt.dot(tang)
        n_vec.normalize()
        up_init = n_vec
        b_vec = tang.cross(n_vec).normalized()
        frames.append((n_vec, b_vec, tang))

    for i in range(N_RINGS + 1):
        u = 0.004 + (i / N_RINGS) * 0.994
        c = centers[i]
        n_vec, b_vec, tang = frames[i]
        r_base = max(0.023, interp_r(u) * 0.80)
        # Internal cartilaginous ring impressions along tracheal portion (Blender Z > 4.22)
        trach_w = max(0.0, min(1.0, (c.z - 4.20) / 0.10))
        ring_in = (0.5 - 0.5 * math.cos(c.z * 86.2)) ** 1.4
        for j in range(N_RAD):
            th = 2.0 * math.pi * j / N_RAD
            radial = n_vec * math.cos(th) + b_vec * math.sin(th)
            folds = 1.0 + 0.028 * math.sin(th * 12.0 + c.z * 2.5)
            r_eff = r_base * folds * (1.0 - trach_w * 0.05 * ring_in)
            p = c + radial * r_eff
            verts.append((p.x, p.y, p.z))
            vnorms.append((-radial.x, -radial.y, -radial.z))  # inward-pointing shading normal

    faces = []
    for i in range(N_RINGS):
        for j in range(N_RAD):
            j1 = (j + 1) % N_RAD
            a = i * N_RAD + j
            b = i * N_RAD + j1
            cc = (i + 1) * N_RAD + j1
            d = (i + 1) * N_RAD + j
            faces.append((a, d, cc, b))  # winding chosen below after orientation test

    obj = new_mesh_object("Endoscope_Lumen", verts, faces, collection="Airways")
    # Ensure polygon winding faces inward toward lumen cavity
    me = obj.data
    me.update()
    dot_sum = 0.0
    for poly in list(me.polygons)[:200]:
        ring_idx = min(N_RINGS, poly.index // N_RAD)
        center_v = centers[ring_idx]
        pv = poly.center
        nrm = poly.normal
        dot_sum += (Vector((center_v.x - pv.x, center_v.y - pv.y, center_v.z - pv.z))).dot(nrm)
    if dot_sum < 0.0:
        bm = bmesh.new()
        bm.from_mesh(me)
        bmesh.ops.reverse_faces(bm, faces=bm.faces)
        bm.to_mesh(me)
        bm.free()

    # Explicit inward vertex normals for smooth velvety mucosal lighting from inside
    me.update()
    try:
        me.normals_split_custom_set_from_vertices([tuple(n) for n in vnorms])
    except Exception:
        pass

    # Axial/circumferential UVs
    uv_layer = me.uv_layers.new(name="UVMap")
    for poly in me.polygons:
        ri = poly.index // N_RAD
        rj = poly.index % N_RAD
        coords = [(ri / N_RINGS * 9.0, rj / N_RAD), ((ri + 1) / N_RINGS * 9.0, rj / N_RAD),
                  ((ri + 1) / N_RINGS * 9.0, (rj + 1) / N_RAD), (ri / N_RINGS * 9.0, (rj + 1) / N_RAD)]
        for li, uv in zip(poly.loop_indices, coords):
            uv_layer.data[li].uv = uv
    for p in me.polygons:
        p.use_smooth = True
    assign_material(obj, mats["lumen"])
    return obj
