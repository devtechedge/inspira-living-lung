"""Deterministic NumPy texture synthesis for INSPIRA.

Generates BaseColor (sRGB), Normal (tangent-space OpenGL +Y), and ORM
(R = occlusion/cavity, G = roughness, B = metallic) PNGs directly in memory-safe
NumPy and writes exact PNG bytes via zlib/struct so pixel values are never altered
by scene colour-management transforms.
"""

import math
import os
import struct
import zlib
import numpy as np


def write_png(path, arr_rgb, is_srgb=True):
    assert arr_rgb.ndim == 3 and arr_rgb.shape[2] == 3, f'Bad PNG array shape: {arr_rgb.shape}'
    h, w, _ = arr_rgb.shape
    a = np.clip(arr_rgb, 0.0, 1.0)
    if is_srgb:
        # arr is authored directly in sRGB display space; write straight bytes.
        pass
    u8 = np.round(a * 255.0).astype(np.uint8)
    raw = b"".join(b"\x00" + u8[y].tobytes() for y in range(h))

    def chunk(tag, data):
        return (
            struct.pack(">I", len(data))
            + tag
            + data
            + struct.pack(">I", zlib.crc32(tag + data) & 0xFFFFFFFF)
        )

    ihdr = struct.pack(">IIBBBBB", w, h, 8, 2, 0, 0, 0)
    png = b"\x89PNG\r\n\x1a\n" + chunk(b"IHDR", ihdr) + chunk(b"IDAT", zlib.compress(raw, 6)) + chunk(b"IEND", b"")
    with open(path, "wb") as f:
        f.write(png)


def _hex(h):
    h = h.lstrip("#")
    return np.array([int(h[i:i + 2], 16) / 255.0 for i in (0, 2, 4)], dtype=np.float32)


def _mix(a, b, t):
    t = np.clip(t, 0.0, 1.0)
    if t.ndim == 2:
        t = t[..., None]
    return a * (1.0 - t) + b * t


def fbm(size, freq=8, octaves=4, seed=1, persistence=0.55):
    """Tileable periodic fBm in [0,1] using spectral synthesis on a periodic grid."""
    rng = np.random.default_rng(seed)
    yy, xx = np.mgrid[0:size, 0:size].astype(np.float32)
    total = np.zeros((size, size), dtype=np.float32)
    amp_sum = 0.0
    amp = 1.0
    for o in range(octaves):
        f = max(1, int(freq * (2 ** o)))
        # Random periodic grid of low resolution, upsampled via periodic bicubic-like smooth interpolation
        grid = rng.random((f, f), dtype=np.float32)
        gx = (xx / size) * f
        gy = (yy / size) * f
        x0 = np.floor(gx).astype(np.int32)
        y0 = np.floor(gy).astype(np.int32)
        fx = gx - x0
        fy = gy - y0
        sx = fx * fx * (3 - 2 * fx)
        sy = fy * fy * (3 - 2 * fy)
        g00 = grid[y0 % f, x0 % f]
        g10 = grid[y0 % f, (x0 + 1) % f]
        g01 = grid[(y0 + 1) % f, x0 % f]
        g11 = grid[(y0 + 1) % f, (x0 + 1) % f]
        val = (g00 * (1 - sx) + g10 * sx) * (1 - sy) + (g01 * (1 - sx) + g11 * sx) * sy
        total += val * amp
        amp_sum += amp
        amp *= persistence
    total /= amp_sum
    lo, hi = float(total.min()), float(total.max())
    return (total - lo) / max(1e-6, hi - lo)


def voronoi_cells(size, cells=26, seed=7):
    """Periodic jittered-grid Voronoi returning (F1, F2, F2-F1, cell_id_hash)."""
    rng = np.random.default_rng(seed)
    yy, xx = np.mgrid[0:size, 0:size].astype(np.float32)
    ux = xx / size
    uy = yy / size
    base_x = np.floor(ux * cells).astype(np.int32)
    base_y = np.floor(uy * cells).astype(np.int32)
    rng = np.random.default_rng(seed)
    jit = rng.uniform(0.12, 0.88, (cells, cells, 2)).astype(np.float32)
    f1 = np.full((size, size), 1e9, dtype=np.float32)
    f2 = np.full((size, size), 1e9, dtype=np.float32)
    idh = np.zeros((size, size), dtype=np.float32)
    for dy in (-1, 0, 1):
        for dx in (-1, 0, 1):
            gx = base_x + dx
            gy = base_y + dy
            sx = (gx + jit[gy % cells, gx % cells, 0]) / cells
            sy = (gy + jit[gy % cells, gx % cells, 1]) / cells
            d2 = (ux - sx) ** 2 + (uy - sy) ** 2
            closer = d2 < f1
            f2 = np.where(closer, f1, np.minimum(f2, d2))
            f1 = np.where(closer, d2, f1)
            hsh = ((gx % cells) * 73 + (gy % cells) * 151) % 97 / 97.0
            idh = np.where(closer, hsh, idh)
    f1 = np.sqrt(f1)
    f2 = np.sqrt(f2)
    return f1, f2, f2 - f1, idh


def normal_from_height(height, strength=3.0):
    """OpenGL (+Y) tangent-space normal map from height array (row 0 = top of PNG, V up).

    UV convention: Blender UV v=0 is bottom of PNG (last row), v=1 is top (row 0).
    Increasing column increases u; decreasing row increases v.
    """
    h = height.astype(np.float32)
    dx = (np.roll(h, -1, axis=1) - np.roll(h, 1, axis=1)) * 0.5
    dy = (np.roll(h, 1, axis=0) - np.roll(h, -1, axis=0)) * 0.5
    nx = -dx * strength
    ny = -dy * strength
    nz = np.ones_like(h)
    inv = 1.0 / np.sqrt(nx * nx + ny * ny + nz * nz)
    out = np.stack([nx * inv * 0.5 + 0.5, ny * inv * 0.5 + 0.5, nz * inv * 0.5 + 0.5], axis=-1)
    return out


def orm(cavity, roughness, metallic=0.0, size=1024):
    shape = (size, size)
    r = np.clip(np.broadcast_to(roughness, shape).astype(np.float32), 0.04, 1.0)
    cav = np.broadcast_to(cavity, shape).astype(np.float32)
    ao = np.clip(1.0 - cav * 0.35, 0.55, 1.0)
    m = np.full(shape, float(metallic), dtype=np.float32)
    return np.stack([ao, r, m], axis=-1)


def build_all_textures(out_dir, size=1024):
    os.makedirs(out_dir, exist_ok=True)
    specs = {}

    yy, xx = np.mgrid[0:size, 0:size].astype(np.float32)
    u = xx / size
    v = yy / size

    # 1. Pleura: lobular septa + anthracotic pigment + rose-tan parenchyma
    f1, f2, edge, idh = voronoi_cells(size, cells=30, seed=42)
    n1 = fbm(size, freq=16, octaves=4, seed=11)
    n2 = fbm(size, freq=64, octaves=3, seed=12)
    sept = np.clip(1.0 - edge * 24.0, 0.0, 1.0)
    sept_soft = np.clip(1.0 - edge * 11.0, 0.0, 1.0)
    c_light = _hex("#DDA099")
    c_mid = _hex("#C77F7E")
    c_sept = _hex("#8E5258")
    pigment = np.clip((sept - 0.35) * 1.4 * (0.4 + 0.6 * idh) + (n2 > 0.83) * 0.18 * sept_soft, 0, 1)
    col = _mix(c_mid, c_light, n1 * 0.85 + idh * 0.15)
    col = _mix(col, c_sept, sept_soft * 0.55)
    col = _mix(col, _hex("#3D2B31"), pigment * 0.42)
    col = np.clip(col * (0.92 + 0.16 * n2[..., None]), 0, 1)
    height = 0.65 + 0.25 * n1 - 0.5 * sept_soft + 0.08 * n2
    specs["pleura"] = (col, normal_from_height(height, strength=7.5), orm(sept_soft * 0.8, 0.30 + 0.10 * n1 - 0.06 * sept))

    # 2. Mucosa: longitudinal folds with domain warp + vascular speckle
    warp = fbm(size, freq=6, octaves=3, seed=21) * 0.08
    folds = 0.5 + 0.5 * np.sin((u + warp) * 2 * math.pi * 22.0)
    folds = folds ** 1.6
    n_m = fbm(size, freq=24, octaves=4, seed=22)
    c1 = _hex("#B95558")
    c2 = _hex("#E38E88")
    col = _mix(c1, c2, 0.35 * folds + 0.45 * n_m)
    specs["mucosa"] = (col, normal_from_height(0.5 * folds + 0.3 * n_m, strength=8.0), orm((1 - folds) * 0.4, 0.25 + 0.08 * n_m))

    # 3. Inner lumen mucosa: deeper moist rose with fine transverse ring ripples
    rings = 0.5 + 0.5 * np.sin(v * 2 * math.pi * 38.0 + warp * 18.0)
    col = _mix(_hex("#9E3B42"), _hex("#D97674"), 0.35 * folds + 0.35 * rings + 0.3 * n_m)
    specs["lumen"] = (col, normal_from_height(0.45 * folds + 0.15 * rings, strength=6.0), orm(0.25 * (1 - folds), 0.22 + 0.06 * n_m))

    # 4. Cartilage: smooth bluish ivory hyaline
    nc = fbm(size, freq=10, octaves=3, seed=31)
    col = _mix(_hex("#D8D0BC"), _hex("#F4EFE2"), nc)
    specs["cartilage"] = (col, normal_from_height(0.5 + 0.08 * nc, strength=1.4), orm(0.05, 0.24 + 0.05 * nc))

    # 5. Diaphragm muscle + central tendon sheen
    fibres = 0.5 + 0.5 * np.sin((u * 0.7 + v * 0.7) * 2 * math.pi * 90.0 + fbm(size, 8, 2, 55) * 4.0)
    rad = np.sqrt(((u - 0.5) * 2) ** 2 + ((v - 0.5) * 2) ** 2)
    tendon = np.clip(1.0 - (rad - 0.35) * 6.0, 0.0, 1.0)
    muscle = _mix(_hex("#7E1D28"), _hex("#BC424A"), 0.35 * fibres + 0.35 * fbm(size, 20, 3, 56))
    col = _mix(muscle, _hex("#E3D6CD"), tendon * 0.85)
    specs["diaphragm"] = (col, normal_from_height(0.3 * fibres * (1 - tendon) + 0.1 * tendon, strength=5.0), orm(0.15, 0.34 - 0.08 * tendon))

    # 6. Cortical bone
    nb = fbm(size, freq=18, octaves=4, seed=61)
    col = _mix(_hex("#D6CBB2"), _hex("#EEE7D6"), nb)
    specs["bone"] = (col, normal_from_height(nb * 0.4, strength=2.2), orm(0.12, 0.48 + 0.08 * nb))

    # 7. Pulmonary artery wall (vermilion-coral)
    na = fbm(size, freq=14, octaves=3, seed=71)
    col = _mix(_hex("#A82826"), _hex("#D6493F"), na)
    specs["artery"] = (col, normal_from_height(na * 0.25, strength=2.0), orm(0.1, 0.24 + 0.06 * na))

    # 8. Pulmonary vein wall (deep burgundy)
    nv = fbm(size, freq=14, octaves=3, seed=72)
    col = _mix(_hex("#5B1522"), _hex("#8B2433"), nv)
    specs["vein"] = (col, normal_from_height(nv * 0.25, strength=2.0), orm(0.1, 0.24 + 0.06 * nv))

    # 9. Aortic wall (bright vermilion)
    col = _mix(_hex("#B02525"), _hex("#E0483E"), na)
    specs["aorta"] = (col, normal_from_height(na * 0.2, strength=1.8), orm(0.08, 0.22 + 0.05 * na))

    # 10. Brushed titanium with concentric lathe grooves
    cu = u - 0.5
    cv = v - 0.5
    rr = np.sqrt(cu * cu + cv * cv)
    lathe = 0.5 + 0.5 * np.sin(rr * 2 * math.pi * 260.0)
    brush = fbm(size, freq=96, octaves=2, seed=81)
    tone = 0.72 + 0.06 * lathe + 0.06 * brush
    col = np.stack([tone * 0.96, tone * 0.99, tone * 1.03], axis=-1)
    specs["titanium"] = (col, normal_from_height(lathe * 0.22 + brush * 0.15, strength=2.8), orm(0.08, 0.24 + 0.08 * brush - 0.03 * lathe, metallic=0.92))

    # 11. Alveolar septal sac surface (delicate rose-peach with fine honeycomb capillary blush)
    f1a, f2a, edge_a, ida = voronoi_cells(size, cells=44, seed=91)
    sept_a = np.clip(1.0 - edge_a * 32.0, 0.0, 1.0)
    blush = fbm(size, freq=12, octaves=4, seed=92)
    col = _mix(_hex("#E8A295"), _hex("#F5CBB8"), blush)
    col = _mix(col, _hex("#B84A50"), sept_a * 0.62)
    height_a = 0.7 - 0.55 * sept_a + 0.08 * blush
    specs["alveolus"] = (col, normal_from_height(height_a, strength=9.0), orm(sept_a * 0.6, 0.28 + 0.06 * blush))

    # 12. Type II pneumocyte cytoplasm
    col = _mix(_hex("#E7C2B0"), _hex("#FAE3D5"), fbm(size, 20, 2, 101))
    specs["pneumocyte"] = (col, normal_from_height(fbm(size, 24, 3, 102), strength=3.0), orm(0.1, 0.32))

    # 13. Macrophage with phagocytosed brown granules
    fg1, fg2, fe, _ = voronoi_cells(size, cells=48, seed=111)
    gran = np.clip(1.0 - fg1 * 38.0, 0.0, 1.0)
    col = _mix(_hex("#C89B5E"), _hex("#E3BE86"), fbm(size, 16, 3, 112))
    col = _mix(col, _hex("#5E3E22"), gran * 0.85)
    specs["macrophage"] = (col, normal_from_height(0.4 * gran + 0.3 * fbm(size, 30, 2, 113), strength=7.0), orm(0.2, 0.3))

    # 14. Capillary vessel map (rich crimson)
    col = _mix(_hex("#8E1624"), _hex("#C42A32"), fbm(size, 16, 3, 121))
    specs["capillary"] = (col, normal_from_height(fbm(size, 24, 2, 122) * 0.3, strength=2.5), orm(0.1, 0.2))

    # 15. Red blood cell membrane (rich hemoglobin red, brighter centre highlight baked subtly)
    nr = fbm(size, freq=24, octaves=2, seed=131)
    col = _mix(_hex("#C81E22"), _hex("#EF3B32"), nr)
    specs["rbc"] = (col, normal_from_height(nr * 0.12, strength=1.2), orm(0.05, 0.22))

    # 16. Myocardium: deep crimson cardiac muscle fibres, glossy wet endocardium/epicardium sheen
    m_fib = 0.5 + 0.5 * np.sin((u * 0.8 - v * 0.6) * 2 * math.pi * 110.0 + fbm(size, 14, 2, 141) * 5.0)
    m_noise = fbm(size, 22, 4, 142)
    m_col = _mix(_hex("#6B1620"), _hex("#B5363F"), 0.45 * m_fib * 0.4 + 0.6 * m_noise)
    specs["myocardium"] = (m_col, normal_from_height(m_fib * 0.18 + m_noise * 0.35, strength=4.0), orm(0.12, 0.21 + 0.06 * m_noise))

    loaded = {}
    for key, (col, nrm, om) in specs.items():
        # height -> 1m -> images saved to disk then packed into blend
        bpath = os.path.join(out_dir, f"{key}_basecolor.png")
        npath = os.path.join(out_dir, f"{key}_normal.png")
        opath = os.path.join(out_dir, f"{key}_orm.png")
        write_png(bpath, col, is_srgb=True)
        write_png(npath, nrm, is_srgb=False)
        write_png(opath, om, is_srgb=False)
        loaded[key] = (bpath, npath, opath)
    return loaded
