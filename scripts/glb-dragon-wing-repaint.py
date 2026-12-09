"""Repaint the Tripo dragon's wing membranes: Tripo baked streaks into the big flat membrane
triangles (its projection grazes the thin skin), the UVs themselves are clean. Every membrane
triangle is filled again with a smooth blend of its corners' colours — each corner the
area-weighted mean of the old texture over the membrane triangles around it — so the skin
keeps its light and dark but loses the stripes. Membrane: Tripo lays most membrane triangles
out as islands of their own in the atlas, and the rest are dark; the struts (bones) are light
islands of many triangles and stay untouched.
Run on the raw model before the rig (glb-rig-dragon.mjs):

    python3 scripts/glb-dragon-wing-repaint.py misc/model-viewer/raw/dragon-new.glb out.glb
"""
import io
import json
import struct
import sys

import numpy as np
from PIL import Image

WING_PARTS = ('tripo_part_2', 'tripo_part_5')
# a UV island of at most this many triangles is membrane; the struts' islands are bigger
MAX_SKIN_ISLAND = 2
# …and an island darker than this (mean of its pixels, 0–255) is membrane too
SKIN_DARK = 95
DILATE_PX = 3


def pad4(b, fill=b'\0'):
    return b + fill * ((4 - len(b) % 4) % 4)


src, dst = sys.argv[1:3]
b = open(src, 'rb').read()
jl = struct.unpack('<I', b[12:16])[0]
j = json.loads(b[20:20 + jl])
off = 20 + jl
bl = struct.unpack('<I', b[off:off + 4])[0]
bin_ = b[off + 8:off + 8 + bl]
views = [bin_[v.get('byteOffset', 0):v.get('byteOffset', 0) + v['byteLength']] for v in j['bufferViews']]

CT = {5121: np.uint8, 5123: np.uint16, 5125: np.uint32, 5126: np.float32}
NC = {'SCALAR': 1, 'VEC2': 2, 'VEC3': 3}


def accessor(i):
    a = j['accessors'][i]
    v = j['bufferViews'][a['bufferView']]
    assert 'byteStride' not in v or v['byteStride'] == np.dtype(CT[a['componentType']]).itemsize * NC[a['type']]
    raw = views[a['bufferView']][a.get('byteOffset', 0):]
    n = NC[a['type']]
    arr = np.frombuffer(raw, dtype=CT[a['componentType']], count=a['count'] * n)
    return arr.reshape(-1, n) if n > 1 else arr


assert len(j['images']) == 1, 'one texture expected'
img_def = j['images'][0]
tex = np.asarray(Image.open(io.BytesIO(views[img_def['bufferView']])).convert('RGB'), dtype=np.float64)
H, W, _ = tex.shape

# every triangle of every part, in UV pixels — what the dilation must not paint over
covered = np.zeros((H, W), dtype=bool)
tris = []  # (part, P[3], UVpx[3], island size)
for node in j['nodes']:
    if 'mesh' not in node:
        continue
    prim = j['meshes'][node['mesh']]['primitives'][0]
    P = accessor(prim['attributes']['POSITION']).astype(np.float64)
    UV = accessor(prim['attributes']['TEXCOORD_0']).astype(np.float64) * [W, H]
    I = accessor(prim['indices']).reshape(-1, 3)
    # UV islands: triangles joined by shared UV corners (union-find over welded UVs)
    parent = {}
    def find(x):
        while parent.setdefault(x, x) != x:
            parent[x] = parent[parent[x]]
            x = parent[x]
        return x
    uvkey = lambda i: (round(UV[i][0], 2), round(UV[i][1], 2))
    for t in I:
        a = find(uvkey(t[0]))
        for k in (1, 2):
            bk = find(uvkey(t[k]))
            if bk != a:
                parent[bk] = a
    size = {}
    for t in I:
        r = find(uvkey(t[0]))
        size[r] = size.get(r, 0) + 1
    for t in I:
        tris.append((node.get('name', ''), P[t], UV[t], size[find(uvkey(t[0]))], (id(node), find(uvkey(t[0])))))


def raster(uv, pad=0.0):
    """pixels (ys, xs) whose centres lie in the triangle (grown by `pad` px), and their barycentrics"""
    x0, y0 = np.floor(uv.min(0) - pad).astype(int)
    x1, y1 = np.ceil(uv.max(0) + pad).astype(int)
    x0, y0 = max(x0, 0), max(y0, 0)
    x1, y1 = min(x1, W - 1), min(y1, H - 1)
    if x1 < x0 or y1 < y0:
        return None
    ys, xs = np.mgrid[y0:y1 + 1, x0:x1 + 1]
    px = np.stack([xs.ravel() + 0.5, ys.ravel() + 0.5], 1)
    a, bb, c = uv
    m = np.array([[bb[0] - a[0], c[0] - a[0]], [bb[1] - a[1], c[1] - a[1]]])
    det = np.linalg.det(m)
    if abs(det) < 1e-9:
        return None
    st = np.linalg.solve(m, (px - a).T).T
    l = np.stack([1 - st[:, 0] - st[:, 1], st[:, 0], st[:, 1]], 1)
    if pad > 0:
        # distance outside, in px: the most negative barycentric × that corner's altitude
        alt = abs(det) / np.array([np.linalg.norm(c - bb), np.linalg.norm(a - c), np.linalg.norm(bb - a)])
        inside = (l * alt).min(1) >= -pad
    else:
        inside = l.min(1) >= -1e-9
    l = np.clip(l, 0, None)
    l /= l.sum(1, keepdims=True)
    return ys.ravel()[inside], xs.ravel()[inside], l[inside]


for _, _, uv, _, _ in tris:
    r = raster(uv)
    if r:
        covered[r[0], r[1]] = True




# every wing island's mean brightness
island_px = {}
for part, p, uv, size, isl in tris:
    if part not in WING_PARTS:
        continue
    r = raster(uv)
    if r and len(r[0]):
        acc = island_px.setdefault(isl, [0.0, 0])
        acc[0] += tex[r[0], r[1]].mean(1).sum()
        acc[1] += len(r[0])
island_lum = {k: v[0] / max(v[1], 1) for k, v in island_px.items()}
is_skin = lambda size, isl: size <= MAX_SKIN_ISLAND or island_lum.get(isl, 255) < SKIN_DARK

# membrane triangles and their corners' colours
membrane = []
corner_sum, corner_w = {}, {}
key = lambda v: tuple(np.round(v, 4))
for part, p, uv, size, isl in tris:
    if part not in WING_PARTS or not is_skin(size, isl):
        continue
    area = np.linalg.norm(np.cross(p[1] - p[0], p[2] - p[0])) / 2
    r = raster(uv)
    if not r or len(r[0]) == 0:
        continue
    mean = tex[r[0], r[1]].mean(0)
    membrane.append((p, uv))
    for v in p:
        k = key(v)
        corner_sum[k] = corner_sum.get(k, 0) + mean * area
        corner_w[k] = corner_w.get(k, 0) + area

out = tex.copy()
rng = np.random.default_rng(7)
for p, uv in membrane:
    cols = np.array([corner_sum[key(v)] / corner_w[key(v)] for v in p])
    r = raster(uv, DILATE_PX)
    if not r:
        continue
    ys, xs, l = r
    inside = raster(uv)
    own = np.zeros(len(ys), dtype=bool)
    if inside:
        own_set = set(zip(inside[0].tolist(), inside[1].tolist()))
        own = np.array([(y, x) in own_set for y, x in zip(ys.tolist(), xs.tolist())])
    keep = own | ~covered[ys, xs]  # the triangle itself, plus a seam guard where nothing else lies
    col = l[keep] @ cols
    col *= 1 + rng.normal(0, 0.015, (len(col), 1))  # a little grain, so it is not plastic
    out[ys[keep], xs[keep]] = col

print(f'membrane triangles repainted: {len(membrane)} of {sum(1 for t in tris if t[0] in WING_PARTS)} wing triangles')
buf = io.BytesIO()
Image.fromarray(np.clip(out, 0, 255).astype(np.uint8)).save(buf, 'PNG')
views[img_def['bufferView']] = buf.getvalue()
img_def['mimeType'] = 'image/png'

newbin = b''
for i, v in enumerate(j['bufferViews']):
    newbin = pad4(newbin)
    v['byteOffset'] = len(newbin)
    v['byteLength'] = len(views[i])
    newbin += views[i]
newbin = pad4(newbin)
j['buffers'][0]['byteLength'] = len(newbin)
js = pad4(json.dumps(j, separators=(',', ':')).encode(), b' ')
total = 12 + 8 + len(js) + 8 + len(newbin)
open(dst, 'wb').write(struct.pack('<III', 0x46546C67, 2, total) + struct.pack('<II', len(js), 0x4E4F534A) + js
                      + struct.pack('<II', len(newbin), 0x004E4942) + newbin)
print(dst, len(b), '->', total)
