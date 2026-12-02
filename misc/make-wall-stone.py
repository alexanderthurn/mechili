#!/usr/bin/env python3
"""
The built walls' stone textures (wallBuild.ts, wallStoneShader.ts) from misc/wall-stone-source.webp:
the stones are traced by hand (STONES), so the joints get dark, wide and deep, the painted light
edges are softened, and the relief is joints first, grain second.
  python3 misc/make-wall-stone.py [outdir]   (default assets/textures/wall; needs numpy, scipy, opencv, Pillow)
Writes stone-albedo.webp, stone-normal.webp and stone-ids.webp (which stone: its number × 8, 0 = joint).
"""
import os, sys
import cv2
import numpy as np
from PIL import Image
from scipy import ndimage as nd

HERE = os.path.dirname(os.path.abspath(__file__))
OUT = sys.argv[1] if len(sys.argv) > 1 else os.path.join(HERE, '../assets/textures/wall')
W, H = 2048, 1024

# --- tweak here ---
JOINT_DARK = 0.72    # the joint's colour × this
JOINT_GROW = -6       # px each stone is drawn in by (below 0: grown, a narrower joint)
MOSS = 0.3            # added to that where the joint is mossy
BRIGHT = 1.28         # the stones' colour ×, for the darker joints
EDGE_SHADE = 0.62     # a stone's very edge × this, fading over EDGE_PX
EDGE_PX = 20
HIGHLIGHT = 0.12      # how much of the painted light edges stays
ROUND_PX = 26         # how far in a stone's edge is rounded
DEPTH = 10.0          # the joints' depth (px)
GRAIN = 0.55          # the stones' grain and cracks

SPECKLE = 0.2         # how much of the small light speckles stays (the other buildings look painted)
GREY = 0.35           # how far the stones' colour goes to grey
MOSS_GREY = 0.35      # …and the moss's

WARM = (1.02, 1.0, 0.94)      # the stones' tone
JOINT_TONE = (1.05, 0.97, 0.86) # the joints': brown

# outlines in a 2000 x 1000 picture, none across the left / right border or a course's
STONES = [
    [(10,20),(465,20),(470,150),(478,200),(470,245),(455,262),(20,262),(8,200)],
    [(485,20),(995,20),(1000,140),(700,148),(640,153),(490,150)],
    [(485,165),(700,158),(1000,150),(1012,200),(1025,255),(700,262),(500,262),(478,215)],
    [(1040,10),(1470,5),(1495,60),(1490,235),(1470,250),(1050,245),(1018,180),(1025,140)],
    [(1510,25),(1720,25),(1722,118),(1505,118)],
    [(1732,25),(1990,25),(1992,118),(1732,118)],
    [(1505,135),(1770,130),(1792,160),(1785,245),(1510,245)],
    [(1800,140),(1830,132),(1990,132),(1995,245),(1820,245),(1797,210)],
    [(8,295),(105,292),(150,288),(310,288),(338,320),(340,395),(355,430),(355,500),(60,505),(6,500)],
    [(355,300),(380,280),(890,280),(910,310),(910,440),(890,470),(740,492),(600,498),(385,498),(362,470),(352,390)],
    [(930,300),(960,280),(1500,277),(1550,300),(1555,350),(1550,490),(1510,500),(970,500),(925,440),(922,360)],
    [(1565,295),(1600,278),(1992,278),(1994,500),(1570,500),(1562,400)],
    [(10,545),(40,530),(440,530),(458,570),(455,680),(420,695),(80,702),(30,690),(8,640)],
    [(10,730),(40,715),(185,715),(203,750),(200,835),(15,835)],
    [(212,740),(230,712),(440,706),(465,740),(465,820),(450,836),(212,836)],
    [(467,565),(500,535),(880,532),(965,545),(980,600),(970,780),(950,800),(850,825),(740,836),(530,836),(472,800),(472,700)],
    [(985,550),(1010,530),(1220,530),(1243,560),(1240,650),(1220,663),(1040,660),(985,630)],
    [(1252,560),(1290,532),(1560,530),(1600,560),(1595,640),(1560,656),(1300,658),(1254,640)],
    [(1030,690),(1050,670),(1400,668),(1480,692),(1510,712),(1580,737),(1580,800),(1550,822),(1060,825),(1032,800)],
    [(1605,600),(1640,550),(1990,545),(1992,810),(1960,832),(1700,832),(1620,800),(1592,740)],
    [(1500,667),(1583,667),(1586,723),(1510,703)],
    [(8,885),(40,870),(360,875),(385,890),(387,970),(365,992),(60,992),(10,960)],
    [(400,895),(430,878),(700,862),(840,868),(858,900),(850,960),(800,985),(440,988),(400,970)],
    [(872,870),(910,854),(1370,852),(1390,880),(1390,950),(1340,965),(1150,980),(910,980),(864,940)],
    [(1420,880),(1440,853),(1900,853),(1970,880),(1975,960),(1950,990),(1470,985),(1422,960)],
]

def smooth(x):
    x = np.clip(x, 0, 1)
    return x * x * (3 - 2 * x)

def blur(a, s):
    return nd.gaussian_filter(a, s, mode='wrap')

rng = np.random.default_rng(5)
noise = blur(rng.standard_normal((H, W)), 7)
noise2 = blur(rng.standard_normal((H, W)), 22)
wobble = noise / noise.std() * 1.8 + noise2 / noise2.std() * 2.2

src = np.asarray(Image.open(os.path.join(HERE, 'wall-stone-source.webp')).convert('RGB')).astype(np.float32) / 255
lum = src @ np.array([0.3, 0.59, 0.11], np.float32)

# px inside the nearest stone's edge (below 0: in the joint), and which stone
inside = np.full((H, W), -99.0)
ids = np.zeros((H, W), np.uint8)
for n, poly in enumerate(STONES, 1):
    m = np.zeros((H, W), np.uint8)
    cv2.fillPoly(m, [np.round(np.array(poly) * 1.024).astype(np.int32)], 1)
    # round the corners
    m = cv2.GaussianBlur(m.astype(np.float32), (0, 0), 7) > 0.5
    d = nd.distance_transform_edt(m) - nd.distance_transform_edt(~m)
    ids[d > 0] = n
    inside = np.maximum(inside, d)
inside = inside - JOINT_GROW + wobble

# colour
mean = blur(lum, 45)
over = np.clip(lum - mean * 1.25, 0, None)
near = 1 - smooth((inside - 20) / 60)
keep = 1 - (1 - HIGHLIGHT) * (0.45 + 0.55 * near)
gain = (lum - over * (1 - keep)) / np.maximum(lum, 1e-4)
col = src * gain[..., None]
# the small light speckles: down to the stone round them (the dark cracks and holes stay)
l2 = col @ np.array([0.3, 0.59, 0.11], np.float32)
calm = blur(l2, 7)
l3 = np.where(l2 > calm, calm + (l2 - calm) * SPECKLE, l2 + (calm - l2) * 0.25)
col = col * (l3 / np.maximum(l2, 1e-3))[..., None]
stone = smooth((inside + 3) / 6)
edge = EDGE_SHADE + (1 - EDGE_SHADE) * smooth(inside / EDGE_PX)
moss = smooth((blur(src[..., 1] - src[..., 2], 3) - 0.08) / 0.15)
g = col @ np.array([0.3, 0.59, 0.11], np.float32)
grey = (GREY + (MOSS_GREY - GREY) * moss)[..., None]
col = col * (1 - grey) + g[..., None] * grey
col = col * (np.array(WARM) * stone[..., None] + np.array(JOINT_TONE) * (1 - stone[..., None]))
joint = JOINT_DARK + MOSS * moss
shade = joint + (BRIGHT * edge - joint) * stone
col = np.clip(col * shade[..., None], 0, 1)

# relief: rounded stones, then their grain (cracks and holes are dark in the picture)
r = np.clip(inside / ROUND_PX, 0, 1)
height = DEPTH * np.sqrt(1 - (1 - r) ** 2)
fine = blur(lum * gain, 1.2) - blur(lum * gain, 12)
height += GRAIN * np.clip(fine / 0.06, -2.5, 1.0) * smooth(inside / 10)
height = blur(height, 1.2)
dx = (np.roll(height, -1, 1) - np.roll(height, 1, 1)) / 2
dy = (np.roll(height, -1, 0) - np.roll(height, 1, 0)) / 2
nrm = np.stack([-dx, dy, np.ones_like(dx)], -1)
nrm /= np.linalg.norm(nrm, axis=-1, keepdims=True)
nrm = cv2.resize(nrm.astype(np.float32), (W // 2, H // 2), interpolation=cv2.INTER_AREA)
nrm /= np.linalg.norm(nrm, axis=-1, keepdims=True)

Image.fromarray((col * 255).round().astype(np.uint8)).save(f'{OUT}/stone-albedo.webp', quality=88, method=6)
Image.fromarray(((nrm * 0.5 + 0.5) * 255).round().astype(np.uint8)).save(f'{OUT}/stone-normal.webp', quality=90, method=6)
small = ids[2::4, 2::4] * 8
Image.fromarray(np.stack([small] * 3, -1)).save(f'{OUT}/stone-ids.webp', lossless=True)
