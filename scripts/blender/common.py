"""Shared Blender 5.3 geometry and material helpers for INSPIRA."""

import math
import bpy
import bmesh
from mathutils import Vector, Matrix


# Coordinate convention used across this project (Blender -> Three.js):
# Blender (bx, by, bz) -> glTF/Three (bx, bz, -by).
# So +X Blender = +X Three (anatomical LEFT side), -Y Blender = +Z Three (anterior/front),
# +Z Blender = +Y Three (superior/up).
def to_three(x, y, z):
    return [float(x), float(z), float(-y)]


def clean_scene():
    bpy.ops.wm.read_factory_settings(use_empty=True)
    scene = bpy.context.scene
    scene.unit_settings.system = 'METRIC'
    return scene


def get_collection(name):
    c = bpy.data.collections.get(name)
    if c is None:
        c = bpy.data.collections.new(name)
        bpy.context.scene.collection.children.link(c)
    return c


def link_obj(obj, collection_name="INSPIRA"):
    col = get_collection(collection_name)
    for c in list(obj.users_collection):
        c.objects.unlink(obj)
    col.objects.link(obj)
    return obj


def new_mesh_object(name, verts, faces, uvs=None, collection="INSPIRA", smooth=True):
    mesh = bpy.data.meshes.new(name)
    mesh.from_pydata(verts, [], faces)
    mesh.update()
    if uvs is not None and len(uvs) == len(mesh.loops):
        uv_layer = mesh.uv_layers.new(name="UVMap")
        uv_layer.data.foreach_set("uv", [c for uv in uvs for c in uv])
    elif uvs is not None:
        # per-vertex uv fallback -> loop mapping
        uv_layer = mesh.uv_layers.new(name="UVMap")
        for poly in mesh.polygons:
            for li in poly.loop_indices:
                vi = mesh.loops[li].vertex_index
                uv_layer.data[li].uv = uvs[vi]
    if smooth:
        mesh.polygons.foreach_set("use_smooth", [True] * len(mesh.polygons))
    obj = bpy.data.objects.new(name, mesh)
    link_obj(obj, collection)
    return obj


def set_vertex_colors(obj, rgb_per_vert):
    """Set a single point-domain float color attribute COLOR_0 ('Color')."""
    me = obj.data
    ca = me.color_attributes.get("Color")
    if ca is None:
        ca = me.color_attributes.new(name="Color", type='FLOAT_COLOR', domain='POINT')
    me.color_attributes.active_color = ca
    flat = []
    for c in rgb_per_vert:
        flat.extend([float(c[0]), float(c[1]), float(c[2]), 1.0])
    ca.data.foreach_set("color", flat)


def make_grid_surface(name, nu, nv, fn, u_tiles=1.0, v_tiles=1.0, wrap_u=False, wrap_v=False, collection="INSPIRA", flip=False):
    """Parametric quad-grid surface with analytic UVs. fn(u, v) in [0,1]^2 -> (x,y,z).

    Vertices count: (nu+1) * (nv+1) (non-shared seam for clean UVs if not wrap, wrapped indices when wrap).
    """
    verts = []
    uvs = []
    u_count = nu if wrap_u else nu + 1
    v_count = nv if wrap_v else nv + 1
    for j in range(v_count):
        v = j / nv
        for i in range(u_count):
            u = i / nu
            p = fn(u, v)
            verts.append(tuple(p))
            uvs.append((u * u_tiles, v * v_tiles))
    faces = []
    for j in range(nv):
        for i in range(nu):
            i1 = (i + 1) % u_count if wrap_u else i + 1
            j1 = (j + 1) % v_count if wrap_v else j + 1
            a = j * u_count + i
            b = j * u_count + i1
            c = j1 * u_count + i1
            d = j1 * u_count + i
            if flip:
                faces.append((a, d, c, b))
            else:
                faces.append((a, b, c, d))
    return new_mesh_object(name, verts, faces, uvs=uvs, collection=collection)


def parallel_transport_frames(pts):
    n = len(pts)
    tangents = []
    for i in range(n):
        if i == 0:
            t = Vector(pts[1]) - Vector(pts[0])
        elif i == n - 1:
            t = Vector(pts[-1]) - Vector(pts[-2])
        else:
            t = Vector(pts[i + 1]) - Vector(pts[i - 1])
        if t.length < 1e-8:
            t = Vector((0, 0, 1))
        tangents.append(t.normalized())
    t0 = tangents[0]
    up = Vector((0, 0, 1)) if abs(t0.z) < 0.9 else Vector((1, 0, 0))
    normal = t0.cross(up).normalized()
    frames = []
    for i, t in enumerate(tangents):
        if i > 0:
            prev_t = tangents[i - 1]
            axis = prev_t.cross(t)
            if axis.length > 1e-7:
                angle = prev_t.angle(t)
                rot = Matrix.Rotation(angle, 3, axis.normalized())
                normal = (rot @ normal).normalized()
            # re-orthogonalise
            normal = (normal - t * normal.dot(t)).normalized()
        binormal = t.cross(normal).normalized()
        frames.append((t, normal, binormal))
    return frames


def sweep_tube(name, points, radii, sides=16, u_tiles=1.0, v_tiles=None, cap_start=False, cap_end=False, collection="INSPIRA", flatten=1.0):
    """Sweep circular (or slightly elliptical) tube along 3D points with parallel transport frames."""
    n = len(points)
    frames = parallel_transport_frames(points)
    verts = []
    uvs = []
    vlen = 0.0
    dists = [0.0]
    for i in range(1, n):
        vlen += (Vector(points[i]) - Vector(points[i - 1])).length
        dists.append(vlen)
    for i in range(n):
        _, normal, binormal = frames[i]
        r = radii[i]
        rx = r
        ry = r * flatten
        p = Vector(points[i])
        for s in range(sides):
            ang = 2.0 * math.pi * s / sides
            q = p + normal * (math.cos(ang) * rx) + binormal * (math.sin(ang) * ry)
            verts.append((q.x, q.y, q.z))
            uvs.append((s / sides * u_tiles, (dists[i] / max(1e-5, vlen)) * (v_tiles if v_tiles is not None else max(1.0, vlen * 4.0))))
    faces = []
    for i in range(n - 1):
        for s in range(sides):
            s1 = (s + 1) % sides
            a = i * sides + s
            b = i * sides + s1
            c = (i + 1) * sides + s1
            d = (i + 1) * sides + s
            faces.append((a, b, c, d))
    if cap_start:
        center = len(verts)
        verts.append(tuple(points[0]))
        uvs.append((0.5, 0.0))
        for s in range(sides):
            faces.append((center, (s + 1) % sides, s))
    if cap_end:
        center = len(verts)
        verts.append(tuple(points[-1]))
        uvs.append((0.5, 1.0))
        base = (n - 1) * sides
        for s in range(sides):
            faces.append((center, base + s, base + (s + 1) % sides))
    obj = new_mesh_object(name, verts, faces, uvs=uvs, collection=collection)
    bm = bmesh.new()
    bm.from_mesh(obj.data)
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    bm.to_mesh(obj.data)
    bm.free()
    return obj


def make_torus_arc(name, center, radius, tube_r, arc_deg=270.0, start_angle_deg=-45.0, major_segs=40, minor_segs=10, axis='Z', collection="INSPIRA"):
    """Torus arc. When axis='Z' and start_angle_deg places gap at +Y (posterior), rotates so C opens toward +Y."""
    verts = []
    uvs = []
    cx, cy, cz = center
    span = math.radians(arc_deg)
    a0 = math.radians(start_angle_deg)
    # For trachea in Blender (bx, by): posterior = +Y. Angle measured from +X in XY plane:
    # angle pi/2 is +Y. To center gap at pi/2, start arc at pi/2 + (2pi - arc_span)/2.
    if arc_deg < 359.9 and start_angle_deg == -45.0:
        a0 = math.pi * 0.5 + (2 * math.pi - span) * 0.5
    for i in range(major_segs + 1):
        a = a0 + span * (i / major_segs)
        for j in range(minor_segs):
            b = 2 * math.pi * j / minor_segs
            r = radius + tube_r * math.cos(b)
            lx = r * math.cos(a)
            ly = r * math.sin(a)
            lz = tube_r * math.sin(b)
            if axis == 'Z':
                px, py, pz = cx + lx, cy + ly, cz + lz
            else:
                px, py, pz = cx + lx, cy + lz, cz + ly
            verts.append((px, py, pz))
            uvs.append((i / major_segs, j / minor_segs))
    faces = []
    for i in range(major_segs):
        for j in range(minor_segs):
            j1 = (j + 1) % minor_segs
            faces.append((i * minor_segs + j, (i + 1) * minor_segs + j, (i + 1) * minor_segs + j1, i * minor_segs + j1))
    obj = new_mesh_object(name, verts, faces, uvs=uvs, collection=collection)
    bm = bmesh.new()
    bm.from_mesh(obj.data)
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    bm.to_mesh(obj.data)
    bm.free()
    return obj


def make_cube_box(name, center, half_extents, rotation_euler=None, collection="INSPIRA"):
    bpy.ops.mesh.primitive_cube_add(size=2.0, location=center)
    obj = bpy.context.active_object
    obj.name = name
    obj.scale = half_extents
    if rotation_euler is not None:
        obj.rotation_euler = rotation_euler
    bpy.ops.object.transform_apply(location=False, rotation=True, scale=True)
    link_obj(obj, collection)
    return obj


def make_ellipsoid(name, center, radii, segs=32, rings=24, collection="INSPIRA"):
    bpy.ops.mesh.primitive_uv_sphere_add(segments=segs, ring_count=rings, radius=1.0, location=center)
    obj = bpy.context.active_object
    obj.name = name
    obj.scale = radii
    bpy.ops.object.transform_apply(location=False, rotation=False, scale=True)
    for p in obj.data.polygons:
        p.use_smooth = True
    link_obj(obj, collection)
    return obj


def make_icosphere(name, center, radius, subdiv=2, collection="INSPIRA"):
    bpy.ops.mesh.primitive_ico_sphere_add(subdivisions=subdiv, radius=radius, location=center)
    obj = bpy.context.active_object
    obj.name = name
    for p in obj.data.polygons:
        p.use_smooth = True
    link_obj(obj, collection)
    return obj


def join_objects(objs, name):
    objs = [o for o in objs if o is not None and o.name in bpy.data.objects]
    if not objs:
        return None
    bpy.ops.object.select_all(action='DESELECT')
    for o in objs:
        o.select_set(True)
    bpy.context.view_layer.objects.active = objs[0]
    bpy.ops.object.join()
    out = bpy.context.active_object
    out.name = name
    out.data.name = name
    return out


def apply_modifier(obj, mod_name):
    bpy.ops.object.select_all(action='DESELECT')
    obj.select_set(True)
    bpy.context.view_layer.objects.active = obj
    bpy.ops.object.modifier_apply(modifier=mod_name)


def add_bevel(obj, width=0.01, segments=2, angle_deg=50.0, apply=True):
    m = obj.modifiers.new("Bevel", 'BEVEL')
    m.width = width
    m.segments = segments
    m.limit_method = 'ANGLE'
    m.angle_limit = math.radians(angle_deg)
    if apply:
        apply_modifier(obj, m.name)
    return m


def add_subsurf(obj, levels=1, apply=True):
    m = obj.modifiers.new("Subsurf", 'SUBSURF')
    m.levels = levels
    m.render_levels = levels
    if apply:
        apply_modifier(obj, m.name)
    return m


def set_origin_keep_geometry(obj, new_origin_world):
    """Move object origin to new_origin_world without moving geometry."""
    me = obj.data
    no = Vector(new_origin_world)
    for v in me.vertices:
        v.co = v.co - no
    obj.location = new_origin_world
    me.update()


def create_material_from_maps(name, paths, uv_scale=(1.0, 1.0), normal_strength=1.0, roughness_mult=1.0, base_color_fallback=(0.8, 0.5, 0.5, 1.0)):
    """Build a Principled BSDF material wired with BaseColor, Normal, and ORM textures."""
    mat = bpy.data.materials.new(name)
    mat.use_nodes = True
    nt = mat.node_tree
    nodes = nt.nodes
    links = nt.links
    nodes.clear()

    out = nodes.new("ShaderNodeOutputMaterial")
    out.location = (700, 0)
    bsdf = nodes.new("ShaderNodeBsdfPrincipled")
    bsdf.location = (380, 0)
    bsdf.inputs["Metallic"].default_value = 0.0
    bsdf.inputs["Roughness"].default_value = 0.35
    links.new(bsdf.outputs["BSDF"], out.inputs["Surface"])

    bpath, npath, opath = paths
    bimg = bpy.data.images.load(bpath, check_existing=True)
    bimg.colorspace_settings.name = 'sRGB'
    nimg = bpy.data.images.load(npath, check_existing=True)
    nimg.colorspace_settings.name = 'Non-Color'
    oimg = bpy.data.images.load(opath, check_existing=True)
    oimg.colorspace_settings.name = 'Non-Color'

    tex_coord = nodes.new("ShaderNodeTexCoord")
    tex_coord.location = (-900, 0)
    mapping = nodes.new("ShaderNodeMapping")
    mapping.location = (-700, 0)
    mapping.inputs["Scale"].default_value = (uv_scale[0], uv_scale[1], 1.0)
    links.new(tex_coord.outputs["UV"], mapping.inputs["Vector"])

    n_b = nodes.new("ShaderNodeTexImage")
    n_b.image = bimg
    n_b.location = (-420, 240)
    n_b.extension = 'REPEAT'
    links.new(mapping.outputs["Vector"], n_b.inputs["Vector"])
    links.new(n_b.outputs["Color"], bsdf.inputs["Base Color"])

    n_n = nodes.new("ShaderNodeTexImage")
    n_n.image = nimg
    n_n.location = (-420, -60)
    n_n.extension = 'REPEAT'
    links.new(mapping.outputs["Vector"], n_n.inputs["Vector"])
    nmap = nodes.new("ShaderNodeNormalMap")
    nmap.location = (-120, -80)
    nmap.inputs["Strength"].default_value = normal_strength
    links.new(n_n.outputs["Color"], nmap.inputs["Color"])
    links.new(nmap.outputs["Normal"], bsdf.inputs["Normal"])

    n_o = nodes.new("ShaderNodeTexImage")
    n_o.image = oimg
    n_o.location = (-420, -380)
    n_o.extension = 'REPEAT'
    links.new(mapping.outputs["Vector"], n_o.inputs["Vector"])
    sep = nodes.new("ShaderNodeSeparateColor")
    sep.location = (-100, -360)
    links.new(n_o.outputs["Color"], sep.inputs["Color"])
    links.new(sep.outputs["Green"], bsdf.inputs["Roughness"])
    links.new(sep.outputs["Blue"], bsdf.inputs["Metallic"])

    try:
        mat.diffuse_color = base_color_fallback
    except Exception:
        pass
    return mat


def assign_material(obj, mat):
    if obj.data.materials:
        obj.data.materials[0] = mat
    else:
        obj.data.materials.append(mat)
