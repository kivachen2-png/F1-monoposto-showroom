"""
Build the 2026 F1 car in Blender and export public/models/f1_2026.glb   (v3)

Run:  blender --background --python scripts/build_f1_blender.py

Coordinates: dimensions come from src/car/buildF1Car.ts / F1CarModel.tsx
(three.js Y-up, +Z = front). Converted to Blender Z-up with  blender = (x, -z, y)
so the glTF exporter (+Y up) reproduces the three.js axes.

v3 Structural Upgrades (calibrated against game side & top reference views):
1. Solid full-depth closed box-section nose & monocoque touching the floor/splitter
   with flat, vertical, un-arched AMG sidewalls.
2. Taut, straight-shouldered Downwash sidepods sitting flush on the carbon floor
   with realistic undercut and zero "torpedo" front floating bulge.
3. Wide, flat carbon-fiber airfoil wishbone blades (inverted-V/A-arms + push/pull
   rods + inner carbon brake drums) for both front and rear suspension.
4. Thin (0.026m) deep-matte carbon floor extending cleanly to a sharp diagonal
   rear-tire edge-wing with slotted edge scroll and aero vortex flicks.
5. Sculpted trapezoidal bargeboards + swept monocoque boomerang bridge + Venturi
   floor fences flowing smoothly into the sidepod undercut.
"""
import bpy
import bmesh
import math
import os
import sys
from mathutils import Vector

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
OUT = os.path.join(ROOT, "public", "models", "f1_2026.glb")


def P(x, y, z):
    return (x, -z, y)


# ---- 2026 real engineering dimensions (metres) ----
TARGET_LENGTH, TARGET_WIDTH, TARGET_HEIGHT, WHEELBASE = 5.395, 1.900, 0.970, 3.400
AXLE_F, AXLE_R = WHEELBASE / 2, -WHEELBASE / 2      # +1.70 / -1.70 (body centre at Z=0)
FX, RX = 0.7925, 0.7475                             # axle X so outer tyre edge = 0.950 (front 315 mm / rear 405 mm tyres)
NOSE_TIP_Z, TAIL_Z = 2.78, -2.615                   # front-wing tip / rear-wing end-plate -> 5.395 m overall
# piecewise-linear Z map (authoring space -> real space): rear overhang | wheelbase | front overhang
_ZMAP = [(-2.44, TAIL_Z), (-1.74, AXLE_R), (1.74, AXLE_F), (2.65, NOSE_TIP_Z)]


def zmap(z):
    k = _ZMAP
    if z <= k[1][0]:
        a, b = k[0], k[1]
    elif z >= k[2][0]:
        a, b = k[2], k[3]
    else:
        a, b = k[1], k[2]
    return a[1] + (z - a[0]) * (b[1] - a[1]) / (b[0] - a[0])


bpy.ops.wm.read_factory_settings(use_empty=True)


def mat(name, color, metal=0.0, rough=0.5, spec=None, emit=None):
    m = bpy.data.materials.new(name)
    m.use_nodes = True
    b = m.node_tree.nodes["Principled BSDF"]
    b.inputs["Base Color"].default_value = color
    b.inputs["Metallic"].default_value = metal
    b.inputs["Roughness"].default_value = rough
    if spec is not None and "Specular IOR Level" in b.inputs:
        b.inputs["Specular IOR Level"].default_value = spec
    if emit:
        b.inputs["Emission Color"].default_value = emit
        b.inputs["Emission Strength"].default_value = 4.0
    return m


M_LIVERY = mat("Livery", (0.95, 0.95, 0.95, 1), 0.2, 0.25)
# Deep matte/satin black carbon fiber (eliminates washed-out grey highlights on floor edge)
M_CARBON = mat("Carbon", (0.007, 0.007, 0.008, 1), 0.04, 0.64, spec=0.22)
M_TIRE = mat("Tire", (0.014, 0.014, 0.015, 1), 0.0, 0.88)
M_RIM = mat("Rim", (0.52, 0.52, 0.55, 1), 0.9, 0.3)
M_INT = mat("InteriorTub", (0.014, 0.015, 0.018, 1), 0.05, 0.86, spec=0.16)
M_SEAT = mat("CarbonSeat", (0.032, 0.035, 0.042, 1), 0.14, 0.56, spec=0.32)
M_SEAT_PAD = mat("SeatAlcantara", (0.048, 0.052, 0.060, 1), 0.03, 0.90, spec=0.12)
M_FOAM = mat("HeadrestFoam", (0.012, 0.013, 0.016, 1), 0.02, 0.95, spec=0.10)
M_HARNESS = mat("RacingHarness", (0.36, 0.045, 0.055, 1), 0.04, 0.80, spec=0.16)
M_HARNESS_GREY = mat("RacingHarnessGrey", (0.16, 0.17, 0.19, 1), 0.04, 0.82, spec=0.16)
M_BUCKLE = mat("HarnessBuckle", (0.72, 0.75, 0.79, 1), 0.92, 0.24)
M_GRIP = mat("WheelGrip", (0.020, 0.022, 0.026, 1), 0.02, 0.94, spec=0.10)
M_BTN_RED = mat("BtnRed", (0.85, 0.09, 0.12, 1), 0.1, 0.32)
M_BTN_TEAL = mat("BtnTeal", (0.0, 0.78, 0.70, 1), 0.1, 0.32)
M_BTN_YELLOW = mat("BtnYellow", (0.92, 0.70, 0.05, 1), 0.1, 0.32)
M_BTN_BLUE = mat("BtnBlue", (0.12, 0.42, 0.95, 1), 0.1, 0.32)
M_BTN_GREEN = mat("BtnGreen", (0.10, 0.78, 0.28, 1), 0.1, 0.32)
M_BTN_WHITE = mat("BtnWhite", (0.90, 0.92, 0.95, 1), 0.1, 0.32)
M_PADDLE = mat("ShiftPaddle", (0.62, 0.64, 0.68, 1), 0.95, 0.22)
M_RAIN = mat("RainLight", (1, 0.02, 0.02, 1), 0.0, 0.3, emit=(1, 0.02, 0.02, 1))

# ----------------------------------------------------------------------------
# generic mesh helpers
# ----------------------------------------------------------------------------


def planar_uv(p):
    x, y, z = p
    return (min(1.0, max(0.0, 0.5 + x * 0.28)), min(1.0, max(0.0, (2.65 - z) / 4.4)))


def loft(sections, closed=True, cap_start=True, cap_end=True, uvs=None):
    """sections: list of rings of three-space points. -> (verts, faces, uv)"""
    verts, uv = [], []
    for si, ring in enumerate(sections):
        for pi, p in enumerate(ring):
            verts.append(P(*p))
            uv.append(uvs[si][pi] if uvs else planar_uv(p))
    n = len(sections[0])
    faces = []
    segs = n if closed else n - 1
    for s in range(len(sections) - 1):
        for j in range(segs):
            a = s * n + j
            b = s * n + (j + 1) % n
            faces.append((a, b, b + n, a + n))
    if closed and cap_start:
        faces.append(tuple(range(n)))
    if closed and cap_end:
        base = (len(sections) - 1) * n
        faces.append(tuple(reversed(range(base, base + n))))
    return verts, faces, uv


def _fill(bm, uvl, crease_l, verts, faces, uv, slot, smooth_faces):
    bv = [bm.verts.new(v) for v in verts]
    vuv = {v: uv[i] for i, v in enumerate(bv)}
    new_faces = []
    for f in faces:
        try:
            face = bm.faces.new([bv[i] for i in f])
        except ValueError:
            continue
        face.material_index = slot
        face.smooth = smooth_faces
        for loop in face.loops:
            loop[uvl].uv = vuv[loop.vert]
        # Edge Crease on every n-gon cap (n>4): keeps tips/front lips crisp under Subsurf
        if len(f) > 4:
            for e in face.edges:
                e[crease_l] = 1.0
        new_faces.append(face)
    return new_faces


def make_mesh(name, parts, origin=None):
    """parts: (verts, faces, uv, slot[, smooth])"""
    me = bpy.data.meshes.new(name)
    bm = bmesh.new()
    uvl = bm.loops.layers.uv.new("UVMap")
    crease_l = bm.edges.layers.float.new("crease_edge")
    for p in parts:
        verts, faces, uv, slot = p[:4]
        _fill(bm, uvl, crease_l, verts, faces, uv, slot, p[4] if len(p) > 4 else False)
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces[:])
    if origin is not None:
        bmesh.ops.translate(bm, verts=bm.verts, vec=-Vector(P(*origin)))
    bm.to_mesh(me)
    bm.free()
    obj = bpy.data.objects.new(name, me)
    bpy.context.scene.collection.objects.link(obj)
    if origin is not None:
        obj.location = P(*origin)
    return obj


def append_parts(obj, parts):
    """add already-baked, smooth-shaded parts to an existing mesh."""
    bm = bmesh.new()
    bm.from_mesh(obj.data)
    uvl = bm.loops.layers.uv.verify()
    crease_l = bm.edges.layers.float.get("crease_edge") or bm.edges.layers.float.new("crease_edge")
    new = []
    for p in parts:
        sm = p[4] if len(p) > 4 else True
        new += _fill(bm, uvl, crease_l, p[0], p[1], p[2], p[3], sm)
    bmesh.ops.recalc_face_normals(bm, faces=new)
    bm.to_mesh(obj.data)
    bm.free()


def add_mats(obj, mats):
    for m in mats:
        obj.data.materials.append(m)


def bake_modifiers(obj):
    dg = bpy.context.evaluated_depsgraph_get()
    new = bpy.data.meshes.new_from_object(obj.evaluated_get(dg))
    old = obj.data
    obj.modifiers.clear()
    obj.data = new
    bpy.data.meshes.remove(old)


def smooth(obj):
    me = obj.data
    me.polygons.foreach_set("use_smooth", [True] * len(me.polygons))
    me.update()


def subsurf(obj, levels=2):
    m = obj.modifiers.new("Subsurf", "SUBSURF")
    m.levels = levels
    m.render_levels = levels
    bake_modifiers(obj)
    smooth(obj)


def bevel(obj, width=0.006, segments=2, angle=35):
    m = obj.modifiers.new("Bevel", "BEVEL")
    m.width = width
    m.segments = segments
    m.limit_method = "ANGLE"
    m.angle_limit = math.radians(angle)
    bake_modifiers(obj)


def lerp(a, b, t):
    return a + (b - a) * t


def tube(a, b, rw, rt, sides=8, swap=False):
    """oval tube a->b; rw = width across (airflow) direction, rt = thickness."""
    a, b = Vector(a), Vector(b)
    t = (b - a).normalized()
    up = Vector((0, 1, 0)) if abs(t.y) < 0.9 else Vector((1, 0, 0))
    rr = t.cross(up).normalized()
    uu = rr.cross(t).normalized()
    if swap:
        rr, uu = uu, rr
    secs = []
    for p in (a, b):
        ring = []
        for j in range(sides):
            ang = j / sides * 2 * math.pi
            q = p + rr * math.cos(ang) * rw + uu * math.sin(ang) * rt
            ring.append((q.x, q.y, q.z))
        secs.append(ring)
    return loft(secs)


def aero_blade_arm(p_in, p_out, chord_in, chord_out, thick_in=0.020, thick_out=0.017, steps=4):
    """
    Wide, flat carbon-fiber aerodynamic suspension airfoil blade!
    Chord always aligns horizontally with streamwise airflow (+Z leading edge -> -Z trailing edge),
    with a sleek cambered 8-point teardrop/airfoil cross-section.
    """
    p0, p1 = Vector(p_in), Vector(p_out)
    # 8-point symmetric airfoil profile in (z_frac, y_frac)
    prof = [
        (0.50, 0.00),    # rounded leading edge (+Z)
        (0.32, 0.44),    # upper forward shoulder
        (-0.04, 0.50),   # upper max camber
        (-0.36, 0.28),   # upper aft taper
        (-0.52, 0.00),   # crisp trailing edge (-Z)
        (-0.36, -0.28),  # lower aft taper
        (-0.04, -0.50),  # lower max camber
        (0.32, -0.44),   # lower forward shoulder
    ]
    secs = []
    for i in range(steps + 1):
        t = i / steps
        c = p0.lerp(p1, t)
        ch = lerp(chord_in, chord_out, t)
        th = lerp(thick_in, thick_out, t)
        secs.append([(c.x, c.y + yf * th, c.z + zf * ch) for zf, yf in prof])
    return loft(secs)


def blade(path_xz, ybots, ytops, th):
    """thin vertical blade following an xz polyline (bargeboards, fins, strakes)."""
    secs = []
    n = len(path_xz)
    for i, (x, z) in enumerate(path_xz):
        x0, z0 = path_xz[max(i - 1, 0)]
        x1, z1 = path_xz[min(i + 1, n - 1)]
        dx, dz = x1 - x0, z1 - z0
        l = math.hypot(dx, dz) or 1
        nx, nz = -dz / l * th / 2, dx / l * th / 2
        secs.append([(x + nx, ybots[i], z + nz), (x - nx, ybots[i], z - nz), (x - nx, ytops[i], z - nz), (x + nx, ytops[i], z + nz)])
    return loft(secs)


# ----------------------------------------------------------------------------
# LIVERY BODY  (Subsurf + creased caps)
# ----------------------------------------------------------------------------
def nose_part():
    """
    Solid, completely closed box-section nose & slim V-keel monocoque:
    - Raised lower keel (+0.05..0.08m) between front axle and sidepod front (z=1.74..0.60)
      with inward-tapered V-keel lower flanks so the front profile looks sleek & athletic
      and clearly exposes the 3D lower wishbone blades, while staying 100% solid & closed.
    - Upper/mid flank (`yfb`..`yc`) stays vertical and horizontal so `///AMG` and the
      Petronas stripe remain flat, un-arched, and undistorted.
    """
    # [z, wb, wt, yb, yfb, drop, yt, v, uh, keel_taper]
    stations = [
        [2.59, 0.048, 0.042, 0.212, 0.218, 0.011, 0.272, 0.010, 0.022, 0.88],
        [2.44, 0.082, 0.074, 0.224, 0.238, 0.014, 0.330, 0.055, 0.048, 0.86],
        [2.20, 0.118, 0.108, 0.242, 0.276, 0.017, 0.415, 0.122, 0.068, 0.84],
        [1.96, 0.152, 0.140, 0.254, 0.320, 0.019, 0.498, 0.180, 0.088, 0.80],
        [1.74, 0.182, 0.170, 0.248, 0.358, 0.020, 0.572, 0.232, 0.106, 0.74],
        [1.48, 0.212, 0.200, 0.226, 0.388, 0.020, 0.636, 0.296, 0.124, 0.68],
        [1.26, 0.234, 0.220, 0.208, 0.396, 0.020, 0.664, 0.346, 0.138, 0.66],
        [1.00, 0.254, 0.238, 0.196, 0.400, 0.020, 0.684, 0.404, 0.150, 0.68],
        [0.76, 0.268, 0.252, 0.186, 0.402, 0.020, 0.696, 0.450, 0.159, 0.72],
        [0.50, 0.278, 0.260, 0.152, 0.402, 0.020, 0.704, 0.480, 0.165, 0.82],
    ]
    secs, uvs = [], []
    for z, wb, wt, yb, yfb, drop, yt, v, uh, kt in stations:
        yc = yt - drop * 1.45
        y_low_mid = lerp(yb, yfb, 0.54)
        w_mid = wb * lerp(0.76, 1.0, (kt - 0.66) / 0.22)
        w_chin = wb * (0.50 * kt / 0.72)
        pts = [
            (-w_chin * 0.48, yb, 0.5 - uh * 0.99),
            (-w_chin, yb + 0.012, 0.5 - uh * 0.96),
            (-w_mid, y_low_mid, 0.5 - uh * 0.91),
            (-wb, yfb, 0.5 - uh * 0.84),
            (-wb, lerp(yfb, yc, 0.44), 0.5 - uh * 0.62),
            (-wb * 0.995, lerp(yfb, yc, 0.82), 0.5 - uh * 0.42),
            (-wt * 0.96, yc, 0.5 - uh * 0.28),
            (-wt * 0.58, yt - drop * 0.24, 0.5 - uh * 0.15),
            (0.0, yt, 0.5),
            (wt * 0.58, yt - drop * 0.24, 0.5 + uh * 0.15),
            (wt * 0.96, yc, 0.5 + uh * 0.28),
            (wb * 0.995, lerp(yfb, yc, 0.82), 0.5 + uh * 0.42),
            (wb, lerp(yfb, yc, 0.44), 0.5 + uh * 0.62),
            (wb, yfb, 0.5 + uh * 0.84),
            (w_mid, y_low_mid, 0.5 + uh * 0.91),
            (w_chin, yb + 0.012, 0.5 + uh * 0.96),
            (w_chin * 0.48, yb, 0.5 + uh * 0.99),
        ]
        secs.append([(x, y, z) for x, y, _ in pts])
        uvs.append([(u, v) for _, _, u in pts])
    return loft(secs, uvs=uvs)


def engine_cover_half(sign):
    # Station 0 has non-planar z: upper airbox stays at z=-0.05 behind airbox bezel,
    # while lower cheek sweeps forward to z=+0.04 tucked inside cockpit_collar so
    # TeamViewer emerges seamlessly with zero blunt vertical step!
    lead_z = [-0.05, -0.05, -0.04, 0.03, 0.04, 0.04]
    lead_pts = [(0.000, 1.030, 0.496), (0.060, 1.020, 0.490), (0.070, 0.920, 0.464), (0.125, 0.805, 0.432), (0.205, 0.728, 0.386), (0.264, 0.635, 0.340)]
    raw = [
        (-0.06, 0.684, 0.540, [(0.000, 1.036, 0.496), (0.064, 1.026, 0.490), (0.074, 0.922, 0.464), (0.105, 0.835, 0.432), (0.210, 0.742, 0.386), (0.286, 0.640, 0.340)]),
        (-0.22, 0.722, 0.530, [(0.000, 1.044, 0.496), (0.064, 1.034, 0.490), (0.074, 0.924, 0.464), (0.132, 0.828, 0.426), (0.222, 0.740, 0.382), (0.286, 0.638, 0.338)]),
        (-0.38, 0.758, 0.510, [(0.000, 1.020, 0.494), (0.032, 0.972, 0.480), (0.082, 0.896, 0.456), (0.156, 0.802, 0.414), (0.228, 0.720, 0.376), (0.278, 0.618, 0.338)]),
        (-0.66, 0.816, 0.455, [(0.000, 0.930, 0.489), (0.016, 0.890, 0.470), (0.068, 0.842, 0.442), (0.142, 0.758, 0.402), (0.205, 0.676, 0.368), (0.248, 0.572, 0.338)]),
        (-0.92, 0.870, 0.390, [(0.000, 0.835, 0.482), (0.015, 0.805, 0.458), (0.068, 0.735, 0.422), (0.132, 0.655, 0.388), (0.178, 0.584, 0.362), (0.212, 0.502, 0.338)]),
        (-1.09, 0.906, 0.345, [(0.000, 0.770, 0.478), (0.012, 0.730, 0.442), (0.066, 0.676, 0.418), (0.122, 0.606, 0.384), (0.156, 0.536, 0.360), (0.180, 0.452, 0.338)]),
        (-1.32, 0.955, 0.285, [(0.000, 0.700, 0.478), (0.012, 0.675, 0.442), (0.058, 0.640, 0.416), (0.102, 0.574, 0.384), (0.124, 0.495, 0.360), (0.138, 0.392, 0.340)]),
        (-1.64, 0.994, 0.255, [(0.000, 0.585, 0.440), (0.032, 0.566, 0.424), (0.056, 0.528, 0.404), (0.072, 0.476, 0.382), (0.078, 0.422, 0.362), (0.076, 0.352, 0.345)]),
    ]
    secs, uvs = [], []
    # Prepend smooth forward-tucked lead-in ring
    l_ext = [(lead_pts[k][0], lead_pts[k][1], lead_z[k], lead_pts[k][2]) for k in range(6)] + [
        (0.242, 0.545, 0.03, 0.340),
        (0.000, 0.545, 0.00, 0.340),
        (0.000, 0.785, -0.04, 0.464),
    ]
    secs.append([(sign * x, y, z) for x, y, z, _ in l_ext])
    uvs.append([((u if sign < 0 else 1 - u), 0.670) for _, _, _, u in l_ext])

    for z, v, y_skirt, pts in raw:
        x_last, _, u_last = pts[-1]
        y_top = pts[0][1]
        ext = list(pts) + [
            (max(0.04, x_last - 0.018), y_skirt, u_last),
            (0.000, y_skirt, u_last),
            (0.000, lerp(y_skirt, y_top, 0.52), pts[2][2]),
        ]
        secs.append([(sign * x, y, z) for x, y, _ in ext])
        uvs.append([((u if sign < 0 else 1 - u), v) for _, _, u in ext])
    return loft(secs, uvs=uvs)


def sidepod(sign):
    """
    Muscular straight-shouldered Downwash sidepod sitting flush on the floor,
    with an inward-extended upper inner flange (`x_deep = xi - 0.058`) locking
    airtight into the monocoque, cockpit collar, and engine cover!
    """
    # [z, v, xInner, yTop, xShoulder, yShoulder, xMax, yMid, xUnder, yUnder, uIn, uOut]
    st = [
        [0.61, 0.435, 0.255, 0.664, 0.585, 0.622, 0.626, 0.468, 0.450, 0.144, 0.324, 0.146],
        [0.48, 0.476, 0.262, 0.668, 0.622, 0.624, 0.652, 0.452, 0.462, 0.144, 0.318, 0.140],
        [0.18, 0.548, 0.266, 0.658, 0.618, 0.606, 0.648, 0.426, 0.445, 0.144, 0.304, 0.148],
        [-0.10, 0.598, 0.260, 0.632, 0.585, 0.572, 0.618, 0.395, 0.415, 0.144, 0.286, 0.156],
        [-0.48, 0.678, 0.236, 0.580, 0.502, 0.508, 0.535, 0.346, 0.355, 0.144, 0.264, 0.168],
        [-0.88, 0.774, 0.188, 0.500, 0.376, 0.425, 0.405, 0.292, 0.265, 0.144, 0.250, 0.178],
        [-1.24, 0.862, 0.125, 0.412, 0.235, 0.345, 0.255, 0.240, 0.175, 0.144, 0.242, 0.192],
        [-1.52, 0.922, 0.072, 0.342, 0.130, 0.290, 0.142, 0.205, 0.102, 0.144, 0.238, 0.204],
    ]
    secs, uvs = [], []
    for z, v, xi, yt, xs, ys, xm, ym, xu, yu, uin, uout in st:
        x_deep = max(0.018, xi - 0.058)
        pts = [
            (xi, yt),                                      # visible inner seam on monocoque/engine cover
            (lerp(xi, xs, 0.52), lerp(yt, ys, 0.36)),      # flat-ish upper deck
            (xs, ys),                                      # crisp outer shoulder corner
            (lerp(xs, xm, 0.82), lerp(ys, ym, 0.46)),      # upper vertical flank (cyan stripe)
            (xm, ym),                                      # max width flank (PETRONAS)
            (lerp(xm, xu, 0.46), lerp(ym, yu, 0.56)),      # taut undercut tuck
            (xu, yu + 0.008),                              # lower undercut corner touching floor
            (lerp(xu, x_deep, 0.45), yu),                  # flat floor contact pad
        ]
        cum = [0.0]
        for i in range(1, len(pts)):
            cum.append(cum[-1] + math.hypot(pts[i][0] - pts[i - 1][0], pts[i][1] - pts[i - 1][1]))
        tot = max(1e-5, cum[-1])
        # Prepend hidden inward overlap flange `(x_deep, yt + 0.026)` & append inner backing `(x_deep, yu)`
        u_in_side = uin if sign < 0 else 1 - uin
        u_out_side = uout if sign < 0 else 1 - uout
        ring = [(sign * x_deep, yt + 0.026, z)] + [(sign * x, y, z) for x, y in pts] + [(sign * x_deep, yu, z)]
        ruv = [(u_in_side, v)]
        for c in cum:
            ur = uin - (c / tot) * (uin - uout)
            ruv.append((ur if sign < 0 else 1 - ur, v))
        ruv.append((u_out_side, v))
        secs.append(ring)
        uvs.append(ruv)
    return loft(secs, uvs=uvs)


def cockpit_collar(sign):
    """
    Calibrated cockpit collar with smooth inward rear taper (z = 0.00 -> -0.24)
    curving cleanly into the engine cover front spine so there is ZERO blunt
    rear cutoff and `TeamViewer` sits 100% unobstructed in side view!
    """
    # [z, xi, xo, yb_skirt, yb_vis, yt, v, uOutR, uInR]
    st = [
        (0.58, 0.165, 0.274, 0.585, 0.642, 0.702, 0.474, 0.422, 0.452),
        (0.38, 0.202, 0.288, 0.595, 0.650, 0.724, 0.520, 0.420, 0.450),
        (0.16, 0.208, 0.292, 0.600, 0.654, 0.758, 0.576, 0.405, 0.455),
        (0.00, 0.188, 0.270, 0.602, 0.652, 0.788, 0.620, 0.404, 0.458),
        (-0.10, 0.144, 0.206, 0.615, 0.658, 0.804, 0.652, 0.408, 0.462),
        (-0.23, 0.042, 0.112, 0.645, 0.680, 0.808, 0.674, 0.416, 0.464),
    ]
    def map_u(ur):
        return ur if sign < 0 else 1.0 - ur

    secs, uvs = [], []
    for z, xi, xo, ybs, ybv, yt, v, uo, ui in st:
        secs.append([
            (sign * (xo - 0.008), ybs, z),
            (sign * xo, ybv, z),
            (sign * (xo + 0.006), lerp(ybv, yt, 0.48), z),
            (sign * (xo - 0.008), yt, z),
            (sign * xi, yt + 0.006, z),
            (sign * xi, ybs, z),
        ])
        uvs.append([
            (map_u(uo), v),
            (map_u(uo), v),
            (map_u(lerp(uo, ui, 0.46)), v),
            (map_u(lerp(uo, ui, 0.84)), v),
            (map_u(ui), v),
            (map_u(ui + 0.004), v),
        ])
    return loft(secs, uvs=uvs)


def airbox():
    secs = []
    for z, ytop, rx, ry in [(-0.03, 1.028, 0.066, 0.088), (-0.08, 1.038, 0.072, 0.096), (-0.16, 1.040, 0.070, 0.098)]:
        ring = []
        for i in range(13):
            a = math.pi - i * math.pi / 12
            ring.append((math.cos(a) * rx, ytop - ry + math.sin(a) * ry, z))
        ring += [(rx * 0.9, 0.78, z), (-rx * 0.9, 0.78, z)]
        secs.append(ring)
    return loft(secs)


# ---- Halo: flat streamlined oval band + central pillar blending into the nose ----
def catmull(keys, per):
    out = []
    n = len(keys)
    for i in range(n - 1):
        p0, p1, p2, p3 = keys[max(i - 1, 0)], keys[i], keys[i + 1], keys[min(i + 2, n - 1)]
        for k in range(per):
            t = k / per
            t2, t3 = t * t, t * t * t
            out.append(tuple(0.5 * ((2 * b) + (-a + c) * t + (2 * a - 5 * b + 4 * c - d) * t2 + (-a + 3 * b - 3 * c + d) * t3)
                             for a, b, c, d in zip(p0, p1, p2, p3)))
    out.append(keys[-1])
    return out


def halo_band(keys, radial=14, per=7, arm_sign=0):
    """
    arm_sign == 0: central front pillar (symmetric planar UV).
    arm_sign in (-1, +1): right (-1) or left (+1) Halo hoop arm — maps cross-section
    orthogonally across the diagonal wishbone UV strip with positive Jacobian determinant
    (det > 0, dv/dy > 0) so `CROWDSTRIKE` on both outer faces is upright & un-mirrored!
    """
    pts = catmull(keys, per)
    secs, uvs = [], []
    for i, k in enumerate(pts):
        a = Vector(pts[max(i - 1, 0)][:3])
        b = Vector(pts[min(i + 1, len(pts) - 1)][:3])
        t = (b - a).normalized()
        up = Vector((0, 1, 0)) if abs(t.y) < 0.95 else Vector((0, 0, 1))
        r = t.cross(up).normalized()
        u = r.cross(t).normalized()
        ring, ruv = [], []
        for j in range(radial):
            ang = j / radial * 2 * math.pi
            ca, sa = math.cos(ang), math.sin(ang)
            p = Vector(k[:3]) + r * ca * k[3] + u * sa * k[4]
            ring.append((p.x, p.y, p.z))
            if arm_sign == 0:
                ruv.append((k[5] + ca * k[7], k[6] + sa * k[8]))
            else:
                # Across outer face (arm_sign * ca > 0), `sa` runs from -1 (bottom) to +1 (top),
                # mapping bottom-to-top of letters along (+arm_sign * 0.67, +0.74) in UV space!
                sp = k[8]
                w = 0.88 * sa + 0.18 * (arm_sign * ca)
                ruv.append((k[5] + arm_sign * 0.67 * sp * w, k[6] + 0.74 * sp * w))
        secs.append(ring)
        uvs.append(ruv)
    return loft(secs, uvs=uvs)


def halo_parts():
    pillar = [
        (0, 0.660, 0.90, 0.056, 0.048, 0.236, 0.380, 0.024, 0.008),
        (0, 0.700, 0.82, 0.032, 0.035, 0.236, 0.358, 0.024, 0.008),
        (0, 0.785, 0.75, 0.020, 0.031, 0.236, 0.315, 0.024, 0.008),
        (0, 0.868, 0.63, 0.021, 0.027, 0.236, 0.262, 0.025, 0.008),
        (0, 0.912, 0.46, 0.030, 0.020, 0.236, 0.212, 0.026, 0.010),
    ]
    out = [halo_band(pillar, arm_sign=0)]
    for side, s in (("right", -1), ("left", 1)):
        # Left (+X, s=+1) maps to right branch (u > 0.236); Right (-X, s=-1) maps to left branch (u < 0.236)
        # Rear foot plunges inward & downward to (s*0.160, 0.725, -0.18) inside engine-cover shoulders!
        arm = [
            (0, 0.912, 0.46, 0.030, 0.020, 0.236, 0.205, 0.018, 0.018),
            (s * 0.145, 0.908, 0.38, 0.033, 0.018, 0.236 + s * 0.046, 0.182, 0.018, 0.018),
            (s * 0.236, 0.888, 0.22, 0.033, 0.017, 0.236 + s * 0.092, 0.142, 0.018, 0.018),
            (s * 0.242, 0.856, 0.04, 0.032, 0.017, 0.236 + s * 0.128, 0.098, 0.018, 0.018),
            (s * 0.204, 0.810, -0.08, 0.031, 0.020, 0.236 + s * 0.152, 0.070, 0.017, 0.017),
            (s * 0.160, 0.725, -0.18, 0.036, 0.026, 0.236 + s * 0.166, 0.054, 0.016, 0.016),
        ]
        out.append(halo_band(arm, arm_sign=s))
    return out


# ---- wings (bevel group) ----
def wing_ring(x, y, zl, chord, thick, lift, u, vL, vT):
    ym = lift * 0.52 + 0.010
    ring = [(x, y + 0.004, zl), (x, y + ym, zl - chord * 0.5), (x, y + lift, zl - chord),
            (x, y + lift - thick, zl - chord), (x, y + ym - thick, zl - chord * 0.5), (x, y - thick, zl)]
    vm = (vL + vT) * 0.5
    uv = [(u, vL), (u, vm), (u, vT), (u, vT), (u, vm), (u, vL)]
    return ring, uv


def fw_element(xs, zlc, zlt, chc, cht, yc, yt, lift, vL, vT, thick=0.013):
    secs, uvs = [], []
    for x in xs:
        t = abs(x) / 0.88
        gull = math.sin(t * math.pi * 0.72) * 0.032
        u = 0.665 + ((x + 0.88) / 1.76) * (0.875 - 0.665)
        r, uv = wing_ring(x, lerp(yc, yt, t) + gull, lerp(zlc, zlt, t ** 1.25), lerp(chc, cht, t), thick, lift, u, vL, vT)
        secs.append(r)
        uvs.append(uv)
    return loft(secs, uvs=uvs)


def front_endplate(sign):
    vB, vT = (0.948, 0.894) if sign < 0 else (0.686, 0.744)
    outline = [(2.60, 0.120), (2.48, 0.235), (2.28, 0.298), (2.13, 0.305), (2.12, 0.118), (2.36, 0.118)]
    rings, uvs = [], []
    for x in (sign * 0.880, sign * 0.906):
        rings.append([(x, y, z) for z, y in outline])
        uvs.append([(0.008 + (2.60 - z) / 0.48 * 0.130, vB + (y - 0.118) / 0.187 * (vT - vB)) for z, y in outline])
    return loft(rings, uvs=uvs)


def front_wing_parts():
    full = [-0.88, -0.64, -0.38, -0.14, 0.0, 0.14, 0.38, 0.64, 0.88]
    rx_ = [-0.88, -0.66, -0.44, -0.22, -0.095]
    lx_ = [0.095, 0.22, 0.44, 0.66, 0.88]
    parts = [fw_element(full, 2.65, 2.46, 0.20, 0.19, 0.118, 0.126, 0.022, 0.270, 0.312)]
    for xs in (rx_, lx_):
        parts.append(fw_element(xs, 2.50, 2.34, 0.16, 0.15, 0.148, 0.162, 0.038, 0.312, 0.348, 0.011))
        parts.append(fw_element(xs, 2.38, 2.22, 0.14, 0.13, 0.186, 0.204, 0.056, 0.348, 0.386, 0.010))
    k = 0.950 / 0.906  # outer end-plate face -> +/-0.950 m (1.900 m overall width)
    return [([(x * k, y, z) for x, y, z in v], f, u) for v, f, u in parts + [front_endplate(-1), front_endplate(1)]]


def rear_endplate(sign):
    right = sign < 0
    vOB, vOT = (0.275, 0.403) if right else (0.139, 0.267)
    vIB, vIT = (0.564, 0.696) if right else (0.418, 0.552)
    outline = [(-1.86, 0.978), (-2.35, 0.972), (-2.44, 0.895), (-2.31, 0.66), (-2.17, 0.41), (-2.04, 0.41), (-1.90, 0.66), (-1.86, 0.845)]

    def u_of(z):
        t = min(1, max(0, (-z - 1.86) / 0.58))
        return 0.992 - t * 0.114 if right else 0.880 + t * 0.114

    rings, uvs = [], []
    for x, vb, vt in ((sign * 0.505, vOB, vOT), (sign * 0.486, vIB, vIT)):
        rings.append([(x, y, z) for z, y in outline])
        uvs.append([(u_of(z), vb + (y - 0.41) / 0.568 * (vt - vb)) for z, y in outline])
    return loft(rings, uvs=uvs)


def rear_wing_parts():
    hs = 0.49
    xs = [-hs, -0.32, -0.16, 0, 0.16, 0.32, hs]

    def vx(x):
        return 0.238 - ((x + hs) / (2 * hs)) * (0.238 - 0.012)

    mains, uvm = [], []
    for x in xs:
        sp = math.cos(x / hs * math.pi * 0.5) * 0.030
        top = [(x, 0.815 - sp + 0.009, -1.94), (x, 0.798 - sp + 0.009, -2.14), (x, 0.848 - sp * 0.5 + 0.009, -2.32)]
        bot = [(x, y - 0.018, z) for _, y, z in reversed(top)]
        mains.append(top + bot)
        v = vx(x)
        uvm.append([(0.706, v), (0.727, v), (0.746, v), (0.746, v), (0.727, v), (0.706, v)])
    main = loft(mains, uvs=uvm)
    piv = (0, 0.958, -2.38)
    fl, uvf = [], []
    for x in xs:
        top = [(x, 0.835 + 0.008, -2.13), (x, 0.902 + 0.008, -2.26), (x, 0.965 + 0.008, -2.38)]
        bot = [(x, y - 0.015, z) for _, y, z in reversed(top)]
        fl.append([(a - piv[0], b - piv[1], c - piv[2]) for a, b, c in top + bot])
        v = vx(x)
        uvf.append([(0.750, v), (0.770, v), (0.790, v), (0.790, v), (0.770, v), (0.750, v)])
    return main, [rear_endplate(-1), rear_endplate(1)], loft(fl, uvs=uvf), piv


def box(x0, x1, y0, y1, z0, z1):
    return loft([[(x0, y0, z0), (x1, y0, z0), (x1, y1, z0), (x0, y1, z0)], [(x0, y0, z1), (x1, y0, z1), (x1, y1, z1), (x0, y1, z1)]])


def mirror_housing(sign):
    cx, cy, cz = sign * 0.46, 0.74, 0.66
    secs = []
    for dz, w, h in ((0.055, 0.05, 0.020), (0.0, 0.07, 0.030), (-0.055, 0.06, 0.026)):
        secs.append([(cx - w, cy - h, cz + dz), (cx + w, cy - h, cz + dz), (cx + w, cy + h, cz + dz), (cx - w, cy + h, cz + dz)])
    return loft(secs)


def tcam_parts():
    # Central T-Cam camera pod only (top horizontal winglet plates removed)
    return [box(-0.048, 0.048, 1.000, 1.052, -0.260, -0.108)]


def shark_fin():
    path = [(0.0, -0.40), (0.0, -0.66), (0.0, -0.92), (0.0, -1.09), (0.0, -1.32), (0.0, -1.62), (0.0, -1.96)]
    ytop = [1.034, 0.970, 0.905, 0.850, 0.795, 0.690, 0.600]
    ybot = [0.960, 0.880, 0.800, 0.720, 0.650, 0.560, 0.540]
    return blade(path, ybot, ytop, 0.014)


# ----------------------------------------------------------------------------
# CARBON AERO  (Floor, Rear-Tire Edge Wings, Bargeboards, Airfoil Suspension)
# ----------------------------------------------------------------------------
def floor_outline():
    """
    FIX 4: Calibrated against game top-down view (IMG_8832.PNG):
    - Crisp forward T-tray splitter tongue ahead of monocoque keel (z=1.52..1.32)
    - Diagonal Venturi leading edge sweeping out behind front wheel to x=0.755 at z=0.88
    - Clean straight-tapered outer carbon lip running past sidepods all the way to right
      in front of the rear tire (`x=0.688` at `z=-1.26`, ZERO premature inward cutout!)
    - Sharp angled aero edge-wing slash right ahead of the rear tread (`z=-1.27..-1.42`)
      into the narrow central rear diffuser bay (`x=0.270`), exposing rear suspension.
    """
    half = [
        (0.08, 1.54),
        (0.18, 1.44),
        (0.22, 1.28),
        (0.46, 1.13),
        (0.68, 0.99),
        (0.755, 0.88),
        (0.752, 0.52),
        (0.740, 0.14),
        (0.724, -0.26),
        (0.704, -0.68),
        (0.688, -1.06),
        (0.692, -1.25),  # crisp outer rear-floor wingtip ahead of rear tire
        (0.585, -1.32),  # sharp diagonal slash ahead of rear tire front tread (z=-1.385)
        (0.425, -1.37),
        (0.272, -1.43),  # narrow rear suspension / diffuser waist
        (0.262, -1.68),
    ]
    return half + [(-x, z) for x, z in reversed(half)]


def floor_plank():
    # Slim 0.026m matte-black carbon plank (y = 0.120 .. 0.146)
    o = floor_outline()
    return loft([[(x, 0.120, z) for x, z in o], [(x, 0.146, z) for x, z in o]])


def floor_rear_edge_wings():
    """
    FIX 4b: Sculpted carbon floor-edge scroll wing + angled vortex guide vanes
    directly ahead of the rear tires (eliminating the flat empty notch!).
    """
    out = []
    for s in (-1, 1):
        # 1. Longitudinal slotted carbon edge-wing scroll along outer rear floor (z=-0.28 .. -1.29)
        scroll_st = [
            (-0.28, 0.726, 0.754, 0.146, 0.160),
            (-0.62, 0.706, 0.742, 0.146, 0.172),
            (-0.96, 0.690, 0.730, 0.146, 0.180),
            (-1.18, 0.686, 0.726, 0.146, 0.184),
            (-1.29, 0.665, 0.702, 0.145, 0.166),
        ]
        secs = []
        for z, xi, xo, yb, yt in scroll_st:
            xm = lerp(xi, xo, 0.55)
            secs.append([
                (s * xi, yb, z),
                (s * xm, yb + 0.006, z),
                (s * xo, yt, z),
                (s * xm, yt + 0.004, z),
                (s * xi, yb + 0.012, z),
            ])
        out.append(loft(secs))

        # 2. Outer angled tyre-squirt aero flick ahead of rear tire (z=-0.94 .. -1.28)
        out.append(blade(
            [(s * 0.635, -0.94), (s * 0.658, -1.12), (s * 0.678, -1.27)],
            [0.144, 0.144, 0.144],
            [0.162, 0.212, 0.196],
            0.009,
        ))
        # 3. Inner diagonal vortex strake along the diagonal rear-tire floor cut (z=-1.08 .. -1.35)
        out.append(blade(
            [(s * 0.555, -1.08), (s * 0.580, -1.22), (s * 0.545, -1.34)],
            [0.144, 0.144, 0.144],
            [0.158, 0.198, 0.182],
            0.009,
        ))
    return out


def bargeboards():
    """
    FIX 5: Sculpted trapezoidal bargeboard + swept monocoque boomerang bridge +
    curved Venturi inlet strakes flowing seamlessly into the sidepod undercut.
    """
    out = []
    for s in (-1, 1):
        # 1. Outer sleek trapezoidal bargeboard panel (`Signify` location: z=1.06 -> 0.44)
        out.append(blade(
            [
                (s * 0.728, 1.06),
                (s * 0.748, 0.96),
                (s * 0.748, 0.76),
                (s * 0.730, 0.58),
                (s * 0.655, 0.44),
            ],
            [0.144, 0.144, 0.144, 0.144, 0.144],
            [0.215, 0.432, 0.418, 0.372, 0.265],
            0.012,
        ))

        # 2. Horizontal/swept boomerang aero collar linking monocoque flank to bargeboard top
        bridge_st = [
            (0.220, 1.18, 0.375, 0.14),
            (0.420, 1.09, 0.398, 0.13),
            (0.600, 1.00, 0.418, 0.12),
            (0.745, 0.93, 0.428, 0.11),
        ]
        b_secs = []
        for x, z, y, ch in bridge_st:
            b_secs.append([
                (s * x, y + 0.008, z),
                (s * x, y + 0.014, z - ch * 0.5),
                (s * x, y + 0.004, z - ch),
                (s * x, y - 0.008, z - ch),
                (s * x, y - 0.002, z - ch * 0.5),
                (s * x, y - 0.006, z),
            ])
        out.append(loft(b_secs))

        # 3. Inner & mid curved Venturi floor fences channeling air under sidepod
        out.append(blade(
            [(s * 0.38, 1.16), (s * 0.41, 0.96), (s * 0.43, 0.68)],
            [0.144, 0.144, 0.144],
            [0.235, 0.365, 0.320],
            0.010,
        ))
        out.append(blade(
            [(s * 0.54, 1.08), (s * 0.57, 0.90), (s * 0.56, 0.64)],
            [0.144, 0.144, 0.144],
            [0.220, 0.375, 0.310],
            0.010,
        ))
    return out


def diffuser():
    secs = []
    for z, yb in [(-1.42, 0.120), (-1.68, 0.175), (-1.92, 0.245), (-2.08, 0.295)]:
        w = 0.270 - (-1.42 - z) * 0.035
        secs.append([(-w, yb, z), (w, yb, z), (w, yb + 0.022, z), (-w, yb + 0.022, z)])
    parts = [loft(secs)]
    for x in (-0.185, -0.062, 0.062, 0.185):
        parts.append(blade(
            [(x, -1.42), (x, -1.75), (x, -2.08)],
            [0.120, 0.190, 0.295],
            [0.195, 0.285, 0.390],
            0.010,
        ))
    return parts


def tub():
    """
    Internal lower chassis spine: slim central T-tray splitter stay ahead of sidepods
    (z=1.20..0.62, hw=0.038..0.062) so the raised V-keel monocoque stays sleek & light,
    widening inside the cockpit/sidepod bay (z<=0.56) to seal the underbody completely.
    """
    prof = [
        (1.22, 0.036, 0.135, 0.225),
        (0.84, 0.058, 0.135, 0.220),
        (0.56, 0.225, 0.132, 0.380),
        (-0.45, 0.235, 0.132, 0.380),
        (-1.02, 0.150, 0.135, 0.385),
        (-1.48, 0.100, 0.150, 0.420),
        (-1.96, 0.065, 0.200, 0.440),
    ]
    return loft([[(-hw, yb, z), (hw, yb, z), (hw * 0.92, yt, z), (-hw * 0.92, yt, z)] for z, hw, yb, yt in prof])


def inlet(sign):
    # Sleek upper shark-mouth radiator throat recessed below sidepod brow
    return loft([
        [(sign * 0.280, 0.485, z), (sign * 0.565, 0.485, z), (sign * 0.565, 0.612, z), (sign * 0.280, 0.625, z)]
        for z in (0.622, 0.535)
    ])


def airfoil_x(xs, y, zl, chord, thick=0.012, lift=0.02):
    secs = []
    for x in xs:
        r, _ = wing_ring(x, y, zl, chord, thick, lift, 0, 0, 0)
        secs.append(r)
    return loft(secs)


def rear_support_parts():
    parts = [airfoil_x([-0.28, -0.14, 0, 0.14, 0.28], 0.44, -1.96, 0.16, 0.012, 0.025)]  # compact beam wing
    for s in (-1, 1):
        parts.append(tube((s * 0.095, 0.38, -1.94), (s * 0.095, 0.80, -2.18), 0.048, 0.008, 8, swap=True))  # rear wing swan-neck spars
        parts.append(blade([(s * 0.29, -1.96), (s * 0.29, -2.12)], [0.38, 0.38], [0.51, 0.51], 0.010))
        parts.append(tube((s * 0.052, 0.17, 2.48), (s * 0.052, 0.28, 2.14), 0.052, 0.008, 8, swap=True))  # front wing pylons
    return parts


def brake_drum(sign, y_axle, z_axle, x_in, x_out, radius, scoop_y=0.08):
    """Carbon inner wheel upright & brake-duct drum anchoring the wishbone blades cleanly inside the rim."""
    segs = 20
    secs = []
    for x in (sign * x_in, sign * x_out):
        ring = []
        for j in range(segs):
            a = j / segs * 2 * math.pi
            ring.append((x, y_axle + math.cos(a) * radius, z_axle + math.sin(a) * radius))
        secs.append(ring)
    parts = [loft(secs)]
    # Compact inner vertical carbon brake scoop vane
    parts.append(box(
        min(sign * (x_in - 0.03), sign * x_in),
        max(sign * (x_in - 0.03), sign * x_in),
        y_axle - radius * 0.65,
        y_axle + radius * 0.75 + scoop_y,
        z_axle - 0.06,
        z_axle + 0.12,
    ))
    return parts


def suspension_parts():
    """
    FIX 3: Authentic wide, flat carbon-fiber aerodynamic wishbone blades (IMG_8832.PNG)!
    - Front suspension: bold inverted-V / A-arm blades — front leg nearly perpendicular
      at z=1.77, rear leg sweeping sharply back to monocoque mid-bay at z=1.28, merging
      at a wide carbon upright apex + inner brake drum.
    - Rear suspension: wide perpendicular rear driveshaft/wishbone aero shroud at z=-1.75
      paired with a wide forward-swept diagonal wishbone blade to the gearbox waist (z=-1.35).
    """
    out = []
    for s in (-1, 1):
        # ==================== FRONT SUSPENSION (z_axle = 1.74, y_axle = 0.348) ====================
        # Upper A-arm blades (front perpendicular leg + sharply swept rear leg + outer apex bridge)
        out.append(aero_blade_arm((s * 0.165, 0.535, 1.78), (s * (FX - 0.180), 0.470, 1.76), 0.105, 0.095, 0.020, 0.017))
        out.append(aero_blade_arm((s * 0.220, 0.525, 1.28), (s * (FX - 0.195), 0.470, 1.71), 0.115, 0.098, 0.020, 0.017))
        # Lower A-arm blades (inner pickups reach cleanly into the slimmed V-keel)
        out.append(aero_blade_arm((s * 0.110, 0.268, 1.78), (s * (FX - 0.180), 0.238, 1.76), 0.110, 0.096, 0.021, 0.018))
        out.append(aero_blade_arm((s * 0.132, 0.238, 1.28), (s * (FX - 0.195), 0.238, 1.71), 0.115, 0.098, 0.021, 0.018))
        # Wide aero push-rod blade & steering track-rod blade
        out.append(aero_blade_arm((s * 0.185, 0.575, 1.56), (s * (FX - 0.205), 0.255, 1.74), 0.068, 0.058, 0.018, 0.016))
        out.append(aero_blade_arm((s * 0.175, 0.385, 1.66), (s * (FX - 0.185), 0.365, 1.68), 0.065, 0.058, 0.016, 0.015))
        # Inner carbon brake-duct drum & upright inside front rim (wheel center x=0.82, half-width=0.1575 -> inner edge 0.662)
        out += brake_drum(s, 0.348, 1.74, FX - 0.205, FX - 0.145, 0.182, scoop_y=0.05)

        # ==================== REAR SUSPENSION (z_axle = -1.74, y_axle = 0.355) ====================
        # Upper A-arm blades (wide perpendicular rear leg + forward-swept diagonal leg to coke-bottle waist)
        out.append(aero_blade_arm((s * 0.090, 0.485, -1.76), (s * (RX - 0.205), 0.458, -1.75), 0.118, 0.104, 0.021, 0.018))
        out.append(aero_blade_arm((s * 0.130, 0.495, -1.35), (s * (RX - 0.218), 0.458, -1.70), 0.112, 0.096, 0.020, 0.017))
        # Lower wide driveshaft aero shroud + forward-swept lower wishbone blade
        out.append(aero_blade_arm((s * 0.095, 0.305, -1.75), (s * (RX - 0.205), 0.312, -1.75), 0.136, 0.118, 0.028, 0.024))
        out.append(aero_blade_arm((s * 0.135, 0.245, -1.38), (s * (RX - 0.218), 0.248, -1.70), 0.112, 0.096, 0.021, 0.018))
        # Aero pull-rod blade
        out.append(aero_blade_arm((s * 0.115, 0.255, -1.56), (s * (RX - 0.230), 0.445, -1.72), 0.068, 0.058, 0.018, 0.016))
        # Inner carbon brake drum & upright inside rear rim (wheel center x=0.81, half-width=0.2025 -> inner edge 0.6075)
        out += brake_drum(s, 0.355, -1.74, RX - 0.235, RX - 0.180, 0.188, scoop_y=0.05)
    return out


def detail_tubes():
    out = [tube((0, 0.25, 2.40), (0, 0.27, 2.60), 0.004, 0.004, 6)]  # pitot
    for z, y, h in ((1.74, 0.572, 0.10), (1.96, 0.498, 0.075), (2.14, 0.440, 0.055)):
        out.append(tube((0, y - 0.01, z), (0, y + h, z), 0.003, 0.003, 6))  # nose antennas
    for s in (-1, 1):  # mirror stalks
        out.append(tube((s * 0.24, 0.70, 0.72), (s * 0.41, 0.745, 0.67), 0.010, 0.006, 6))
        out.append(tube((s * 0.24, 0.66, 0.70), (s * 0.41, 0.715, 0.655), 0.010, 0.006, 6))
    # Short internal T-Cam pod mounting neck (no exposed winglet stalks)
    out.append(tube((-0.028, 1.020, -0.17), (-0.028, 1.046, -0.17), 0.005, 0.005, 6))
    out.append(tube((0.028, 1.020, -0.17), (0.028, 1.046, -0.17), 0.005, 0.005, 6))
    return out


# ----------------------------------------------------------------------------
# WHEELS
# ----------------------------------------------------------------------------
def tyre_profile(R, hw, rs=0.05, arc=6, crown=7):
    pts = [(-hw, R * 0.62)]
    cx = -hw + rs
    for k in range(arc + 1):
        a = math.pi - k / arc * math.pi / 2
        pts.append((cx + rs * math.cos(a), R - rs + rs * math.sin(a)))
    for k in range(1, crown):
        x = lerp(-hw + rs, hw - rs, k / crown)
        f = (x / (hw - rs)) ** 2
        pts.append((x, R + 0.008 * (1 - f)))
    cx = hw - rs
    for k in range(arc + 1):
        a = math.pi / 2 - k / arc * math.pi / 2
        pts.append((cx + rs * math.cos(a), R - rs + rs * math.sin(a)))
    pts.append((hw, R * 0.62))
    return pts


def lathe_x(profile, segs):
    secs, uvs = [], []
    for i, (xo, r) in enumerate(profile):
        ring, ruv = [], []
        for j in range(segs):
            a = j / segs * 2 * math.pi
            ring.append((xo, math.cos(a) * r, math.sin(a) * r))
            ruv.append((j / segs, i / (len(profile) - 1)))
        secs.append(ring)
        uvs.append(ruv)
    return loft(secs, cap_start=False, cap_end=False, uvs=uvs)


def build_wheel(name, R, width, front, outsign, segs):
    hw = width / 2
    tv, tf, tu = lathe_x(tyre_profile(R, hw), segs)
    rim_prof = [(-hw * 0.94, R * 0.62), (hw * 0.94, R * 0.62), (hw * 0.94, R * 0.40), (-hw * 0.90, R * 0.30), (-hw * 0.90, 0.02)]
    rv, rf, ru = lathe_x(rim_prof, segs)
    uc, vc = (0.086, 0.383) if front else (0.075, 0.285)
    cr = R * 0.62
    base = hw * 0.62
    rings, uvs = [], []
    for tr in (0.0, 0.16, 0.30, 0.55, 0.80, 1.0):
        x = base - 0.045 * (1 - tr * tr) + (0.022 if tr <= 0.16 else 0.0)
        ring, ruv = [], []
        for j in range(segs):
            a = j / segs * 2 * math.pi
            yy, zz = math.cos(a) * cr * tr, math.sin(a) * cr * tr
            ring.append((outsign * x, yy, zz))
            ruv.append((uc + (-outsign * zz / cr) * 0.0505 if tr > 0 else uc, vc + (yy / cr) * 0.0505 if tr > 0 else vc))
        rings.append(ring)
        uvs.append(ruv)
    cv, cf, cu = loft(rings, cap_start=False, cap_end=False, uvs=uvs)
    obj = make_mesh(name, [(tv, tf, tu, 0, True), (rv, rf, ru, 1, True), (cv, cf, cu, 2, True)])
    add_mats(obj, [M_TIRE, M_RIM, M_LIVERY])
    return obj


def make_steer(name, pos):
    e = bpy.data.objects.new(name, None)
    e.empty_display_type = "PLAIN_AXES"
    e.empty_display_size = 0.1
    bpy.context.scene.collection.objects.link(e)
    e.location = P(*pos)
    return e


# ----------------------------------------------------------------------------
# ASSEMBLY
# ----------------------------------------------------------------------------
def tri_count(obj):
    dg = bpy.context.evaluated_depsgraph_get()
    ev = obj.evaluated_get(dg)
    me = ev.to_mesh()
    n = sum(len(p.vertices) - 2 for p in me.polygons)
    ev.to_mesh_clear()
    return n


def bbox_three(obj):
    vs = [obj.matrix_world @ v.co for v in obj.data.vertices]
    xs = [v.x for v in vs]
    ys = [v.z for v in vs]
    zs = [-v.y for v in vs]
    return (min(xs), max(xs)), (min(ys), max(ys)), (min(zs), max(zs))


# --- body (Subsurf, creased caps) ---
body_parts = [
    nose_part(),
    engine_cover_half(-1),
    engine_cover_half(1),
    sidepod(-1),
    sidepod(1),
    cockpit_collar(-1),
    cockpit_collar(1),
    airbox(),
]
body = make_mesh("body_tmp", [(v, f, u, 0) for v, f, u in body_parts])
add_mats(body, [M_LIVERY])
subsurf(body, 2)
bb = bbox_three(body)
print("BODY bbox after Subsurf (three): x%s y%s z%s  (y_min ~0.136 flush with floor!)" % tuple(tuple(round(c, 3) for c in r) for r in bb))

# --- wings / end-plates / halo / mirrors / fin / T-cam (Bevel group) ---
rw_main, rw_ep, drs_data, drs_pivot = rear_wing_parts()
wing_list = front_wing_parts() + [rw_main] + rw_ep + [mirror_housing(-1), mirror_housing(1), shark_fin()] + tcam_parts()
wing = make_mesh("wing_tmp", [(v, f, u, 0) for v, f, u in wing_list] + [(v, f, u, 0, True) for v, f, u in halo_parts()])
add_mats(wing, [M_LIVERY])
bevel(wing, 0.004, 3, 35)

bpy.ops.object.select_all(action="DESELECT")
body.select_set(True)
wing.select_set(True)
bpy.context.view_layer.objects.active = body
bpy.ops.object.join()
chassis = bpy.context.view_layer.objects.active
chassis.name = "Chassis_Livery"
append_parts(chassis, [(v, f, u, 0) for v, f, u in detail_tubes()])

# --- DRS flap (origin at trailing-edge pivot)
dv, df, du = drs_data
drs = make_mesh("DRS_Flap", [(dv, df, du, 0)])
drs.location = P(*drs_pivot)
add_mats(drs, [M_LIVERY])
bevel(drs, 0.003, 2, 35)

# --- Carbon_Aero: thin matte floor, rear edge wings & flicks, bargeboards, diffuser, tub, inlets, suspension blades
carbon_bevel_list = (
    [floor_plank(), tub(), inlet(-1), inlet(1)]
    + floor_rear_edge_wings()
    + diffuser()
    + bargeboards()
    + rear_support_parts()
)
carbon = make_mesh("Carbon_Aero", [(v, f, u, 0) for v, f, u in carbon_bevel_list])
add_mats(carbon, [M_CARBON])
bevel(carbon, 0.003, 2, 35)

# Airfoil suspension wishbone blades + inner carbon brake drums (smooth-shaded airfoil surfaces)
susp = make_mesh("susp_tmp", [(v, f, u, 0, True) for v, f, u in suspension_parts()])
add_mats(susp, [M_CARBON])
bevel(susp, 0.0025, 1, 42)
bpy.ops.object.select_all(action="DESELECT")
carbon.select_set(True)
susp.select_set(True)
bpy.context.view_layer.objects.active = carbon
bpy.ops.object.join()
carbon = bpy.context.view_layer.objects.active
carbon.name = "Carbon_Aero"

# --- Cockpit_Interior (v4): sculpted reclined bucket seat (dished cushion, back-wings, stitched
#     segment grooves, suede insert) + 6-point harness + metal cam-lock buckle + dash footbox with
#     metal pedals + thick wall pads with piping + U-shaped foam headrest.  No Subsurf: every piece is
#     authored at final resolution so nothing can shrink out of the cockpit opening.
def build_cockpit_interior():
    # ---------------------------------------------------------------- seat path
    keys = [
        (0.415, 0.318, 0.112, 0.030, 0.020),
        (0.340, 0.286, 0.124, 0.040, 0.022),
        (0.240, 0.258, 0.138, 0.060, 0.024),   # thigh wings
        (0.140, 0.240, 0.148, 0.076, 0.025),   # dished hip pocket (lowest point)
        (0.050, 0.248, 0.150, 0.078, 0.025),
        (-0.020, 0.300, 0.146, 0.080, 0.025),  # lumbar - back starts to rise
        (-0.085, 0.400, 0.140, 0.074, 0.024),
        (-0.140, 0.512, 0.136, 0.066, 0.022),
        (-0.185, 0.628, 0.128, 0.056, 0.020),  # shoulder top
    ]
    dense = catmull(keys, 10)
    N = len(dense)
    S = []
    arc = 0.0
    for i, (z, y, hw, wing, th) in enumerate(dense):
        zp, yp = dense[max(i - 1, 0)][:2]
        zn, yn = dense[min(i + 1, N - 1)][:2]
        tz, ty = zn - zp, yn - yp
        l = math.hypot(tz, ty) or 1.0
        tz, ty = tz / l, ty / l
        if i:
            arc += math.hypot(z - dense[i - 1][0], y - dense[i - 1][1])
        S.append({"z": z, "y": y, "hw": hw, "wing": wing, "th": th, "tz": tz, "ty": ty, "nz": ty, "ny": -tz, "arc": arc})
    total_arc = arc
    groove_at = [0.20, 0.34, 0.60, 0.70, 0.80, 0.90]        # fractions of path -> stitched cross-seams

    def groove(i):
        a = S[i]["arc"]
        return sum(0.0065 * math.exp(-((a - g * total_arc) / 0.0075) ** 2) for g in groove_at)

    for i in range(N):
        S[i]["g"] = groove(i)

    def shell_h(i, x):
        s = S[i]
        return s["wing"] * (x / s["hw"]) ** 2 * (1.0 + 0.45 * (abs(x) / s["hw"]) ** 3) - s["g"]

    def pad_h(i, x):
        s = S[i]
        hwp = s["hw"] * 0.62
        return 0.006 + 0.5 * s["wing"] * (x / hwp) ** 2 - s["g"] * 0.9

    def pt(i, x, h):
        s = S[i]
        return (x, s["y"] + s["ny"] * h, s["z"] + s["nz"] * h)

    # carbon shell: concave top + tapered underside, closed ring per station
    NX = 13
    shell_secs = []
    for i, s in enumerate(S):
        xs = [(-1 + 2 * k / (NX - 1)) * s["hw"] for k in range(NX)]
        top = [pt(i, x, shell_h(i, x)) for x in xs]
        bot = [pt(i, x * 0.86, -s["th"] + s["wing"] * 0.30 * (x / s["hw"]) ** 2) for x in reversed(xs)]
        shell_secs.append(top + bot)
    seat_shell = loft(shell_secs)

    # suede / alcantara insert (centre of cushion + backrest), slightly proud of the shell
    pad_secs = []
    for i, s in enumerate(S):
        hwp = s["hw"] * 0.62
        xs = [(-1 + 2 * k / (NX - 1)) * hwp for k in range(NX)]
        top = [pt(i, x, pad_h(i, x)) for x in xs]
        bot = [pt(i, x * 0.96, pad_h(i, x) - 0.018) for x in reversed(xs)]
        pad_secs.append(top + bot)
    seat_pad = loft(pad_secs)

    def idx_z(z):
        return min(range(N), key=lambda i: abs(S[i]["z"] - z))

    def hs(i, x):  # strap height above the highest of pad / shell
        return max(pad_h(i, x), shell_h(i, x)) + 0.002

    # ---------------------------------------------------------------- harness
    i_top, i_buck, i_knee = N - 1, idx_z(0.11), idx_z(0.34)
    strap_w, strap_t = 0.0135, 0.0075
    shoulder, lap, thigh, buckle_parts = [], [], [], []

    def strap_along(i_from, i_to, x_from, x_to, step):
        idxs = list(range(i_from, i_to + (1 if i_to >= i_from else -1), step if i_to >= i_from else -step))
        if idxs[-1] != i_to:
            idxs.append(i_to)
        secs = []
        for k, i in enumerate(idxs):
            t = k / max(1, len(idxs) - 1)
            x = lerp(x_from, x_to, t)
            h = hs(i, x)
            ring = []
            for dx, hh in ((-strap_w, 0), (strap_w, 0), (strap_w, strap_t), (-strap_w, strap_t)):
                ring.append(pt(i, x + dx, h + hh))
            secs.append(ring)
        return loft(secs)

    for sg in (-1, 1):
        shoulder.append(strap_along(i_top, i_buck, sg * 0.078, sg * 0.030, 2))
        thigh.append(strap_along(i_buck, i_knee, sg * 0.030, sg * 0.058, 2))
        # lap belt: buckle -> hip wing, following the dished cross-section
        sb = S[i_buck]
        secs = []
        for k in range(9):
            x = sg * lerp(0.030, sb["hw"] * 0.98, k / 8)
            h = hs(i_buck, x)
            ring = []
            for dzz, hh in ((-0.018, 0), (0.018, 0), (0.018, strap_t), (-0.018, strap_t)):
                base = pt(i_buck, x, h + hh)
                ring.append((base[0], base[1] + sb["ty"] * dzz, base[2] + sb["tz"] * dzz))
            secs.append(ring)
        lap.append(loft(secs))
        # metal strap adjuster bar on each shoulder strap (mid-backrest)
        ia = idx_z(-0.075)
        ba = pt(ia, sg * 0.062, hs(ia, sg * 0.062) + strap_t + 0.002)
        s_a = S[ia]
        bar = []
        for dxx in (-0.021, 0.021):
            row = []
            for dzz, hh in ((-0.007, 0.0), (0.007, 0.0), (0.007, 0.005), (-0.007, 0.005)):
                row.append((ba[0] + dxx, ba[1] + s_a["ty"] * dzz + s_a["ny"] * hh, ba[2] + s_a["tz"] * dzz + s_a["nz"] * hh))
            bar.append(row)
        buckle_parts.append(loft(bar))

    # central metal quick-release disc buckle (+ raised hub + red release tab)
    cb = pt(i_buck, 0.0, hs(i_buck, 0.0) + strap_t)
    sb = S[i_buck]
    nvec = Vector((0, sb["ny"], sb["nz"]))
    tvec = Vector((0, sb["ty"], sb["tz"]))
    xvec = Vector((1, 0, 0))

    def disc(radius, o0, o1, segs=20):
        rings = []
        for o in (o0, o1):
            ring = []
            for j in range(segs):
                a = j / segs * 2 * math.pi
                p = Vector(cb) + nvec * o + xvec * math.cos(a) * radius + tvec * math.sin(a) * radius
                ring.append((p.x, p.y, p.z))
            rings.append(ring)
        return loft(rings)

    buckle_parts += [disc(0.036, 0.0, 0.013), disc(0.024, 0.013, 0.019), disc(0.010, 0.019, 0.023, 12)]
    tab = []
    for o in (0.019, 0.024):
        row = []
        for dxx, dtt in ((-0.007, 0.012), (0.007, 0.012), (0.007, 0.028), (-0.007, 0.028)):
            p = Vector(cb) + nvec * o + xvec * dxx + tvec * dtt
            row.append((p.x, p.y, p.z))
        tab.append(row)
    red_tab = loft(tab)

    # ---------------------------------------------------------------- tub liner + rear wall (flat)
    tub_st = [
        (0.55, 0.152, 0.214, 0.218, 0.648),
        (0.36, 0.194, 0.236, 0.206, 0.672),
        (0.14, 0.202, 0.240, 0.198, 0.696),
        (-0.04, 0.188, 0.226, 0.202, 0.716),
        (-0.21, 0.152, 0.188, 0.218, 0.728),
    ]
    tub_secs = []
    for z, xi, xo, yf, yt in tub_st:
        yb = yf - 0.026
        tub_secs.append([(-xo, yt, z), (-xo, yb, z), (xo, yb, z), (xo, yt, z), (xi, yt, z), (xi, yf + 0.045, z),
                         (xi * 0.78, yf, z), (-xi * 0.78, yf, z), (-xi, yf + 0.045, z), (-xi, yt, z)])
    tub_l = loft(tub_secs)
    rear_wall = box(-0.150, 0.150, 0.195, 0.600, -0.255, -0.222)

    # ---------------------------------------------------------------- side wall pads + rolled piping
    wall = [(0.50, 0.172, 0.700), (0.38, 0.202, 0.724), (0.26, 0.206, 0.742), (0.12, 0.204, 0.758)]
    pads, piping = [], []
    for sg in (-1, 1):
        secs = []
        for z, xi, yt in wall:
            xin, xout = xi - 0.034, xi - 0.004
            secs.append([(sg * xin, 0.380, z), (sg * xout, 0.380, z), (sg * xout, yt - 0.016, z), (sg * (xin + 0.006), yt - 0.016, z)])
        pads.append(loft(secs))
        pr = []
        for z, xi, yt in wall:
            cx, cy = sg * (xi - 0.016), yt - 0.006
            ring = [(cx + math.cos(j / 10 * 2 * math.pi) * 0.012, cy + math.sin(j / 10 * 2 * math.pi) * 0.010, z) for j in range(10)]
            pr.append(ring)
        piping.append(loft(pr))

    # ---------------------------------------------------------------- U-shaped foam headrest
    hr_path = [(0.168, 0.10, 0.680, 0.750, 0.024), (0.172, 0.00, 0.686, 0.774, 0.026), (0.150, -0.10, 0.690, 0.786, 0.028),
               (0.090, -0.162, 0.688, 0.790, 0.030), (0.000, -0.180, 0.686, 0.792, 0.032), (-0.090, -0.162, 0.688, 0.790, 0.030),
               (-0.150, -0.10, 0.690, 0.786, 0.028), (-0.172, 0.00, 0.686, 0.774, 0.026), (-0.168, 0.10, 0.680, 0.750, 0.024)]
    hr_secs = []
    for i, (cx, cz, yb, yt, hw) in enumerate(hr_path):
        pp, pn = hr_path[max(i - 1, 0)], hr_path[min(i + 1, len(hr_path) - 1)]
        dx, dz = pn[0] - pp[0], pn[1] - pp[1]
        l = math.hypot(dx, dz) or 1.0
        nx_, nz_ = -dz / l, dx / l
        ring = []
        for u, y in ((-1, yb + 0.012), (-0.6, yb), (0.6, yb), (1, yb + 0.012), (1, yt - 0.012), (0.6, yt), (-0.6, yt), (-1, yt - 0.012)):
            ring.append((cx + nx_ * hw * u, y, cz + nz_ * hw * u))
        hr_secs.append(ring)
    headrest_u = loft(hr_secs)

    # ---------------------------------------------------------------- dash fascia + footbox + pedals
    fz0, fz1 = 0.466, 0.494
    fascia = [box(-0.172, -0.115, 0.200, 0.640, fz0, fz1), box(0.115, 0.172, 0.200, 0.640, fz0, fz1),
              box(-0.115, 0.115, 0.400, 0.640, fz0, fz1), box(-0.115, 0.115, 0.200, 0.216, fz0, fz1)]
    foot_back = box(-0.115, 0.115, 0.216, 0.400, 0.494, 0.4985)
    pedals, ribs = [], []
    for xc, w in ((0.000, 0.040), (-0.088, 0.027)):        # brake (wider) / throttle (narrow, driver's right = -X)
        pl = []
        for y, z in ((0.238, 0.476), (0.368, 0.489)):
            pl.append([(xc - w, y, z), (xc + w, y, z), (xc + w, y + 0.004, z + 0.0075), (xc - w, y + 0.004, z + 0.0075)])
        pedals.append(loft(pl))
        for yy in (0.270, 0.305, 0.340):
            zz = lerp(0.476, 0.489, (yy - 0.238) / 0.130)
            ribs.append(box(xc - w * 0.8, xc + w * 0.8, yy, yy + 0.006, zz - 0.0035, zz + 0.0005))
        pedals.append(tube((xc, 0.368, 0.490), (xc, 0.430, 0.493), 0.007, 0.007, 8))
    # steering column boss passing through the fascia
    boss = tube((0, 0.560, 0.470), (0, 0.560, 0.500), 0.030, 0.030, 16)

    # ---------------------------------------------------------------- assemble (slot map below)
    obj_parts = [
        (tub_l[0], tub_l[1], tub_l[2], 0, False),
        (rear_wall[0], rear_wall[1], rear_wall[2], 0, False),
        (foot_back[0], foot_back[1], foot_back[2], 0, False),
        (boss[0], boss[1], boss[2], 0, True),
        (seat_shell[0], seat_shell[1], seat_shell[2], 1, True),
        (headrest_u[0], headrest_u[1], headrest_u[2], 2, True),
        (seat_pad[0], seat_pad[1], seat_pad[2], 5, True),
    ]
    obj_parts += [(p[0], p[1], p[2], 1, False) for p in fascia]
    obj_parts += [(p[0], p[1], p[2], 5, True) for p in pads]
    obj_parts += [(p[0], p[1], p[2], 1, True) for p in piping]
    obj_parts += [(p[0], p[1], p[2], 3, True) for p in shoulder]            # dark-red shoulder straps
    obj_parts += [(p[0], p[1], p[2], 6, True) for p in lap + thigh]         # grey lap + thigh straps
    obj_parts += [(p[0], p[1], p[2], 4, True) for p in buckle_parts + pedals + ribs]  # metal
    obj_parts += [(red_tab[0], red_tab[1], red_tab[2], 3, True)]
    obj = make_mesh("Cockpit_Interior", obj_parts)
    add_mats(obj, [M_INT, M_SEAT, M_FOAM, M_HARNESS, M_BUCKLE, M_SEAT_PAD, M_HARNESS_GREY])
    smooth_flags = {i: p[4] for i, p in enumerate(obj_parts)}
    return obj


interior = build_cockpit_interior()


# --- Test texture for Steering_Wheel_Screen: black background, LED shift row, big "N", "000 KM/H"
FONT5x7 = {
    "N": ["10001", "11001", "10101", "10011", "10001", "10001", "10001"],
    "0": ["01110", "10001", "10011", "10101", "11001", "10001", "01110"],
    "K": ["10001", "10010", "10100", "11000", "10100", "10010", "10001"],
    "M": ["10001", "11011", "10101", "10101", "10001", "10001", "10001"],
    "/": ["00001", "00010", "00010", "00100", "01000", "01000", "10000"],
    "H": ["10001", "10001", "10001", "11111", "10001", "10001", "10001"],
    " ": ["00000"] * 7,
}


def make_screen_image(W=256, H=128):
    buf = [[(0.012, 0.016, 0.028)] * W for _ in range(H)]        # row 0 = TOP of the picture

    def rect(x0, y0, x1, y1, c):
        for yy in range(max(0, y0), min(H, y1)):
            for xx in range(max(0, x0), min(W, x1)):
                buf[yy][xx] = c

    def text(msg, cx, y0, scale, c):
        width = len(msg) * 6 * scale - scale
        x = cx - width // 2
        for ch in msg:
            for r, row in enumerate(FONT5x7[ch]):
                for q, bit in enumerate(row):
                    if bit == "1":
                        rect(x + q * scale, y0 + r * scale, x + (q + 1) * scale, y0 + (r + 1) * scale, c)
            x += 6 * scale

    led = [(0.1, 0.8, 0.2)] * 3 + [(0.9, 0.1, 0.1)] * 3 + [(0.2, 0.4, 1.0)] * 2 + [(0.7, 0.2, 0.9)]
    for k, c in enumerate(led):
        rect(14 + k * 26, 8, 14 + k * 26 + 20, 20, c)
    rect(8, 26, W - 8, 29, (0.0, 0.82, 0.75))                  # teal status bar
    text("N", W // 2, 36, 9, (1.0, 1.0, 1.0))
    text("000 KM/H", W // 2, 106, 2, (0.0, 0.82, 0.75))
    img = bpy.data.images.new("WheelScreenTest", W, H, alpha=False)
    px = []
    for row in range(H - 1, -1, -1):                            # Blender rows start at the bottom
        for (r, g, b) in buf[row]:
            px += [r, g, b, 1.0]
    img.pixels.foreach_set(px)
    img.pack()
    return img


# --- Steering_Wheel (butterfly F1 wheel, origin at column centre) + Steering_Wheel_Screen child
def build_steering_wheel():
    def cyl_z(cx, cy, z0, z1, r, segs=14):
        return loft([[(cx + math.cos(j / segs * 2 * math.pi) * r, cy + math.sin(j / segs * 2 * math.pi) * r, z) for j in range(segs)]
                     for z in (z0, z1)])

    def knurled(cx, cy, z0, z1, r, teeth=18):
        rings = []
        for z in (z0, z1):
            ring = []
            for j in range(teeth * 2):
                rr = r if j % 2 == 0 else r * 0.86
                a = j / (teeth * 2) * 2 * math.pi
                ring.append((cx + math.cos(a) * rr, cy + math.sin(a) * rr, z))
            rings.append(ring)
        return loft(rings)

    def grip(sg):
        # slightly inward-leaning ergonomic grip: top leans toward the centre
        st = [(0.118, 0.056, 0.014, 0.016), (0.124, 0.030, 0.0185, 0.021), (0.1285, 0.000, 0.020, 0.0225),
              (0.1285, -0.026, 0.0195, 0.0215), (0.124, -0.050, 0.016, 0.018), (0.118, -0.064, 0.012, 0.013)]
        secs = []
        for x, y, rx, rz in st:
            secs.append([(sg * (x + math.cos(j / 14 * 2 * math.pi) * rx), y, math.sin(j / 14 * 2 * math.pi) * rz) for j in range(14)])
        return loft(secs)

    # slots: 0 carbon, 1 grip, 2 metal, 3 red, 4 teal, 5 yellow, 6 blue, 7 green, 8 white, 9 silver paddle
    sw_mats = [M_SEAT, M_GRIP, M_BUCKLE, M_BTN_RED, M_BTN_TEAL, M_BTN_YELLOW, M_BTN_BLUE, M_BTN_GREEN, M_BTN_WHITE, M_PADDLE]
    FZ = -0.016  # driver-facing face of the centre body

    body = loft([[(-0.076, -0.052, z), (0.076, -0.052, z), (0.080, -0.030, z), (0.080, 0.030, z), (0.076, 0.052, z), (-0.076, 0.052, z),
                  (-0.080, 0.030, z), (-0.080, -0.030, z)] for z in (FZ, 0.020)])
    bridges = []
    for sg in (-1, 1):
        # upper & lower carbon bridges leave a real window between body and grip
        bridges.append(box(min(sg * 0.070, sg * 0.126), max(sg * 0.070, sg * 0.126), 0.030, 0.060, -0.011, 0.011))
        bridges.append(box(min(sg * 0.070, sg * 0.126), max(sg * 0.070, sg * 0.126), -0.066, -0.036, -0.011, 0.011))
    paddles = []
    for sg in (-1, 1):
        paddles.append(box(min(sg * 0.088, sg * 0.126), max(sg * 0.088, sg * 0.126), -0.016, 0.056, 0.024, 0.0295))   # upshift/downshift
        paddles.append(box(min(sg * 0.052, sg * 0.098), max(sg * 0.052, sg * 0.098), -0.060, -0.034, 0.024, 0.0295))  # clutch
        paddles.append(box(min(sg * 0.082, sg * 0.094), max(sg * 0.082, sg * 0.094), 0.010, 0.030, 0.010, 0.026))      # hinge brackets
        paddles.append(box(min(sg * 0.074, sg * 0.086), max(sg * 0.074, sg * 0.086), -0.036, -0.026, 0.010, 0.026))
    base_parts = [(body[0], body[1], body[2], 0)] + [(p[0], p[1], p[2], 0) for p in bridges]
    base_parts += [(p[0], p[1], p[2], 9) for p in paddles[0::4] + paddles[1::4]]
    base_parts += [(p[0], p[1], p[2], 2) for p in paddles[2::4] + paddles[3::4]]
    wheel = make_mesh("Steering_Wheel", base_parts)
    add_mats(wheel, sw_mats)
    bevel(wheel, 0.0025, 2, 32)
    smooth(wheel)

    col = tube((0, 0, 0.020), (0, 0, 0.145), 0.017, 0.017, 14)
    qr = cyl_z(0, 0, 0.020, 0.044, 0.026, 18)
    details = [(col[0], col[1], col[2], 0, True), (qr[0], qr[1], qr[2], 2, True)]
    for sg in (-1, 1):
        g = grip(sg)
        details.append((g[0], g[1], g[2], 1, True))

    # 3 knurled rotary dials (Diff / Strat / Brake) with metal bezels, row under the screen
    for dx, slot in ((0.034, 3), (0.0, 4), (-0.034, 5)):
        bz = cyl_z(dx, -0.0405, FZ - 0.004, FZ, 0.0125, 18)
        cap = knurled(dx, -0.0405, FZ - 0.011, FZ - 0.004, 0.0098)
        mark = box(dx - 0.0012, dx + 0.0012, -0.0405, -0.0405 + 0.0085, FZ - 0.0122, FZ - 0.0108)
        details += [(bz[0], bz[1], bz[2], 2, True), (cap[0], cap[1], cap[2], slot, True), (mark[0], mark[1], mark[2], 8, False)]

    # coloured multi-function buttons in metal-ringed bases (PIT / DRS / DRS / RADIO ...)
    cols = [(0.066, 0.036, 3), (0.066, 0.012, 7), (0.066, -0.012, 7), (0.066, -0.036, 6),
            (-0.066, 0.036, 5), (-0.066, 0.012, 4), (-0.066, -0.012, 8), (-0.066, -0.036, 3)]
    for bx, by, slot in cols:
        ring = cyl_z(bx, by, FZ - 0.003, FZ, 0.0085, 14)
        cap = cyl_z(bx, by, FZ - 0.0085, FZ - 0.003, 0.0063, 14)
        details += [(ring[0], ring[1], ring[2], 2, True), (cap[0], cap[1], cap[2], slot, True)]
    # extra small buttons on the upper bridges
    for sg in (-1, 1):
        for bx in (0.092, 0.110):
            cap = cyl_z(sg * bx, 0.045, -0.0155, -0.0105, 0.0058, 12)
            details.append((cap[0], cap[1], cap[2], 8 if bx > 0.1 else 3, True))
    append_parts(wheel, details)

    wheel.location = P(0, 0.625, 0.42)
    wheel.rotation_euler = (math.radians(12), 0, 0)

    # ---- Steering_Wheel_Screen: separate flat quad, 0.001 m proud of the face, clean 0..1 UV
    hw, hh, cy = 0.052, 0.026, 0.008
    z_scr = FZ - 0.001
    me = bpy.data.meshes.new("Steering_Wheel_Screen")
    bm = bmesh.new()
    uvl = bm.loops.layers.uv.new("UVMap")
    v0 = bm.verts.new(P(hw, cy - hh, z_scr))     # driver's left,  bottom  -> u=0, v=0
    v1 = bm.verts.new(P(-hw, cy - hh, z_scr))    # driver's right, bottom  -> u=1, v=0
    v2 = bm.verts.new(P(-hw, cy + hh, z_scr))    # driver's right, top     -> u=1, v=1
    v3 = bm.verts.new(P(hw, cy + hh, z_scr))     # driver's left,  top     -> u=0, v=1
    face = bm.faces.new([v0, v1, v2, v3])
    face.smooth = False
    for loop, uv in zip(face.loops, [(0.0, 0.0), (1.0, 0.0), (1.0, 1.0), (0.0, 1.0)]):
        loop[uvl].uv = uv
    bm.to_mesh(me)
    bm.free()
    scr = bpy.data.objects.new("Steering_Wheel_Screen", me)
    bpy.context.scene.collection.objects.link(scr)
    img = make_screen_image()
    sm = bpy.data.materials.new("WheelScreen")
    sm.use_nodes = True
    nt = sm.node_tree
    bsdf = nt.nodes["Principled BSDF"]
    tex = nt.nodes.new("ShaderNodeTexImage")
    tex.image = img
    tex.interpolation = "Linear"
    nt.links.new(tex.outputs["Color"], bsdf.inputs["Base Color"])
    nt.links.new(tex.outputs["Color"], bsdf.inputs["Emission Color"])
    bsdf.inputs["Emission Strength"].default_value = 1.0
    bsdf.inputs["Roughness"].default_value = 0.2
    bsdf.inputs["Metallic"].default_value = 0.0
    scr.data.materials.append(sm)
    scr.parent = wheel
    scr.location = (0, 0, 0)
    return wheel, scr


steer, steer_screen = build_steering_wheel()

# --- Rain_Light
rg = box(-0.04, 0.04, 0.0, 0.08, -0.025, 0.0)
rain = make_mesh("Rain_Light", [(rg[0], rg[1], rg[2], 0)])
rain.location = P(0, 0.30, -2.06)
add_mats(rain, [M_RAIN])
bevel(rain, 0.006, 2, 30)

# --- Wheels: front wheels parented to Steer_FL / Steer_FR (empties at axle centre)
SEGS = 96
for nm, snm, pos, sgn in (("Wheel_FL", "Steer_FL", (FX, 0.348, AXLE_F), 1), ("Wheel_FR", "Steer_FR", (-FX, 0.348, AXLE_F), -1)):
    st = make_steer(snm, pos)
    w = build_wheel(nm, 0.348, 0.315, True, sgn, SEGS)
    w.parent = st
    w.location = (0, 0, 0)
for nm, pos, sgn in (("Wheel_RL", (RX, 0.355, AXLE_R), 1), ("Wheel_RR", (-RX, 0.355, AXLE_R), -1)):
    w = build_wheel(nm, 0.355, 0.405, False, sgn, SEGS)
    w.location = P(*pos)

for o in list(bpy.context.scene.objects):
    if o.type == "MESH":
        o.data.name = o.name

# ----------------------------------------------------------------------------
# 2026 proportion calibration (UVs untouched: only positions change)
#   - Z: piecewise map so axles sit at +/-1.70 and overall length = 5.395 m
#   - Y: bodywork scaled so the highest point = 0.970 m (tyres keep real size)
# ----------------------------------------------------------------------------
WHEEL_NAMES = {"Wheel_FL", "Wheel_FR", "Wheel_RL", "Wheel_RR"}
BODY_MESHES = ["Chassis_Livery", "Carbon_Aero", "Cockpit_Interior"]
bpy.context.view_layer.update()
ymax = max(max(v.co.z for v in bpy.data.objects[n].data.vertices) for n in BODY_MESHES)
ymax = max(ymax, 0.958 + max(v.co.z for v in bpy.data.objects["DRS_Flap"].data.vertices))
KY = TARGET_HEIGHT / ymax
print("Height calibration: authoring top y=%.4f -> KY=%.4f" % (ymax, KY))
for n in BODY_MESHES:
    for v in bpy.data.objects[n].data.vertices:
        x, y3, z3 = v.co.x, v.co.z, -v.co.y
        v.co = (x, -zmap(z3), y3 * KY)
    bpy.data.objects[n].data.update()
# DRS flap: pivot moves with the map, local verts follow
drs_o = bpy.data.objects["DRS_Flap"]
pv = Vector((0.0, 0.958, -2.38))
for v in drs_o.data.vertices:
    wx, wy, wz = v.co.x + pv.x, v.co.z + pv.y, -v.co.y + pv.z
    v.co = (wx, -(zmap(wz) - zmap(pv.z)), (wy * KY) - pv.y * KY)
drs_o.data.update()
drs_o.location = P(0.0, pv.y * KY, zmap(pv.z))
for n, (py, pz) in (("Steering_Wheel", (0.625, 0.42)), ("Rain_Light", (0.30, -2.06))):
    o = bpy.data.objects[n]
    o.location = P(0.0, py * KY, zmap(pz))
bpy.context.view_layer.update()


def scene_bbox():
    mn, mx = [1e9] * 3, [-1e9] * 3
    for o in bpy.context.scene.objects:
        if o.type != "MESH":
            continue
        for v in o.data.vertices:
            w = o.matrix_world @ v.co
            t = (w.x, w.z, -w.y)
            for i in range(3):
                mn[i], mx[i] = min(mn[i], t[i]), max(mx[i], t[i])
    return mn, mx

# ----------------------------------------------------------------------------
# export
# ----------------------------------------------------------------------------
meshes = [o for o in bpy.context.scene.objects if o.type == "MESH"]
export_objs = list(bpy.context.scene.objects)
rows, total = [], 0
for o in meshes:
    t = tri_count(o)
    total += t
    rows.append((o.name, t))

os.makedirs(os.path.dirname(OUT), exist_ok=True)
bpy.ops.object.select_all(action="DESELECT")
for o in export_objs:
    o.select_set(True)
bpy.ops.export_scene.gltf(filepath=OUT, export_format="GLB", use_selection=True, export_apply=True, export_yup=True,
                          export_texcoords=True, export_normals=True, export_materials="EXPORT", export_cameras=False, export_lights=False)

print("=" * 60)
print("EXPORT:", OUT)
print("SIZE: %.1f KB" % (os.path.getsize(OUT) / 1024))
print("NODES / TRIANGLES:")
for n, t in sorted(rows):
    o = bpy.data.objects[n]
    par = o.parent.name if o.parent else "-"
    print("  %-18s tris=%6d parent=%-9s local origin(three)=(%.3f, %.3f, %.3f)" % (n, t, par, o.location.x, o.location.z, -o.location.y))
for o in bpy.context.scene.objects:
    if o.type == "EMPTY":
        print("  %-18s (empty) origin(three)=(%.3f, %.3f, %.3f)" % (o.name, o.location.x, o.location.z, -o.location.y))
print("TOTAL TRIANGLES:", total)
mn, mx = scene_bbox()
print("BBOX (three: X width, Y height, Z length): X[%.3f, %.3f]  Y[%.3f, %.3f]  Z[%.3f, %.3f]" % (mn[0], mx[0], mn[1], mx[1], mn[2], mx[2]))
print("OVERALL  length=%.3f m (target %.3f)  width=%.3f m (target %.3f)  height=%.3f m (target %.3f)" % (
    mx[2] - mn[2], TARGET_LENGTH, mx[0] - mn[0], TARGET_WIDTH, mx[1] - max(mn[1], 0.0), TARGET_HEIGHT))
fz = bpy.data.objects["Steer_FL"].location
rz = bpy.data.objects["Wheel_RL"].location
print("WHEELBASE = %.3f m  (front axle Z=%+.3f, rear axle Z=%+.3f)" % (-fz.y - (-rz.y), -fz.y, -rz.y))
print("=" * 60)
sys.stdout.flush()
