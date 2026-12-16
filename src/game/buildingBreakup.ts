/**
 * A building coming down in pieces: its model is split into chunks, each falls on its own and they
 * come to rest on a heap. Render-only (the sim has razed it at once); from a seed, so it looks the
 * same on every machine and again after a pause.
 *
 * The models are hollow shells, so every piece gets an inner side and broken edges: a wall has its
 * thickness, stone a lot, planks and canvas little.
 *
 * Walls and gates too, along their line from the breach outward, over the way the blow went. Each
 * lies on the ground in a shape of its own, so it is split only when it falls; its stone, timber
 * and iron are one mesh each, however many parts it is built of.
 *
 * The wreck is one skinned mesh, a bone per chunk, in the place of the model's own meshes until the
 * next round. Its material is the building's, so holes, soot and snow stay on the pieces (they are
 * looked up where the piece was on the whole building — see vBDAt in buildingDamage.ts).
 */
import {
    Bone, Box3, BufferAttribute, BufferGeometry, DoubleSide, Matrix3, Matrix4, Mesh, MeshStandardMaterial, Quaternion, Skeleton, SkinnedMesh, Vector3,
    type Camera, type Group, type Object3D, type Scene, type WebGLRenderer,
} from 'three';
import { damageSide } from './buildingDamage';
import { attachBuildingSnow, preserveBuildingSnow } from './buildingSnow';
import { GATE_LEAVES, gateIronMaterial } from './gateBuild';
import { worldHeightAt } from './map';
import { prefs, type BuildingDamageQuality } from './prefs';
import { wallStoneMaterial, wallWoodMaterial } from './wallBuild';

/** into how many pieces a model breaks (off: it doesn't) */
const CHUNKS: Record<BuildingDamageQuality, number> = { off: 0, low: 24, high: 60, ultra: 110 };
/** …and a wall or gate, its stone, timber and iron together (0: it is squashed) */
const WALL_CHUNKS: Record<BuildingDamageQuality, number> = { off: 0, low: 0, high: 36, ultra: 64 };
/** at most this many of them lie in pieces at a time; the next are squashed */
const WALL_WRECKS: Record<BuildingDamageQuality, number> = { off: 0, low: 0, high: 12, ultra: 40 };
/** the rubble lies flat and wide, units walk through it: how much farther than they would the pieces are thrown */
const SPREAD = { gate: 1.9, wall: 1.7, building: 1.7 };
/** …what share of a piece's height below its middle stays above the ground */
const SINK = { gate: 0.15, wall: 0.2, building: 0.25 };
/** …and how fast it tips over onto its broad side once it is down (rad / s) */
const LAY = 5;
/** a wall breaks into so many times the pieces (smaller ones lie lower) */
const WALL_FINER = 1.5;
/** what comes down from high up bursts outward where it hits (units / s, for the Stronghold) */
const BURST = 5;
/** a wall's heap rises to this share of its height */
const WALL_HEAP_MAX = 0.06;
/** the speeds and widths here are made for a building this high (the Stronghold); a smaller one's are less */
const FULL_HEIGHT = 19;
/** it shudders and cracks this long before anything falls (s) */
const SHUDDER = 0.4;
/** the top lets go this much later than the foot (s) */
const RISE_DELAY = 0.45;
const GRAVITY = 24;
/** above this share of its height it is the tower: it topples over as one until it hits */
const TOWER_FROM = 0.45;
/** how far the tower leans over while it falls (rad / s) */
const TOPPLE = 0.55;
/** pieces at the very foot: this share stays standing as a stump of wall */
const STUMP_BELOW = 0.17;
const STUMP_SHARE = 0.55;
/** no longer than this: whatever still moves lies still then */
const MAX_SEC = 4;
const STEP = 1 / 60;
/** the heap's height is kept per cell this wide */
const HEAP_CELL = 3;
/** and rises to at most this share of the building's */
const HEAP_MAX = 0.07;
/** how thick the walls are, as a share of the model's longest side */
const THICK = { stone: 0.055, wood: 0.016, thin: 0.008 };

/** where a piece hits the ground or dust bursts out, `size` = how big (set by the game, null: no dust) */
let dust: ((x: number, y: number, z: number, size: number) => void) | null = null;
export function setBreakupDust(fn: typeof dust): void {
    dust = fn;
}

interface Split {
    geometry: BufferGeometry;
    /** each chunk's box in the geometry's space, and the point it was formed round */
    boxes: Box3[];
    seeds: Vector3[];
}
/** by model and number of pieces */
const _a = new Vector3();
const splits = new WeakMap<BufferGeometry, Map<number, Split>>();
const wreckMaterials = new WeakMap<MeshStandardMaterial, MeshStandardMaterial>();

function rngOf(seed: number): () => number {
    let s = (seed ^ 0x9e3779b9) >>> 0;
    return () => {
        s = (s + 0x6d2b79f5) >>> 0;
        let t = Math.imul(s ^ (s >>> 15), 1 | s);
        t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
        return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
}

/** Which texels of a model are wood (brown, as buildingDamage's shader tells it), looked up by uv; null: no picture to look at. */
function woodMap(material: MeshStandardMaterial): ((u: number, v: number) => boolean) | null {
    const image = material.map?.image as (CanvasImageSource & { width: number }) | undefined;
    if (!image?.width) return null;
    const N = 256;
    const canvas = document.createElement('canvas');
    canvas.width = canvas.height = N;
    const ctx = canvas.getContext('2d', { willReadFrequently: true });
    if (!ctx) return null;
    ctx.drawImage(image, 0, 0, N, N);
    const px = ctx.getImageData(0, 0, N, N).data;
    const lin = (c: number) => (c / 255) ** 2.2;
    return (u, v) => {
        const i = (Math.min(N - 1, Math.floor((v - Math.floor(v)) * N)) * N + Math.min(N - 1, Math.floor((u - Math.floor(u)) * N))) * 4;
        const r = lin(px[i]!);
        return r - lin(px[i + 2]!) > 0.5 * r && lin(px[i + 1]!) < 0.85 * r;
    };
}

/**
 * For each corner of the triangles (three in a row each): which corner point it is (`id`, the same
 * for all that meet there) and where the wall's inner side lies behind it (`inner`, xyz). Never
 * deeper than halfway to the far side of a slim part (a beam, a merlon).
 */
function innerSide(flat: BufferGeometry, material: MeshStandardMaterial): { id: Uint32Array; inner: Float32Array } {
    const pos = flat.getAttribute('position');
    const uv = flat.getAttribute('uv');
    const n = Math.floor(pos.count / 3) * 3;
    const P = new Float32Array(n * 3);
    const box = new Box3();
    const v = new Vector3();
    for (let i = 0; i < n; i++) {
        box.expandByPoint(v.fromBufferAttribute(pos, i));
        v.toArray(P, i * 3);
    }
    const size = box.getSize(v);
    const long = Math.max(size.x, size.y, size.z);
    const kind = material.userData.breakable as keyof typeof THICK;
    const wood = kind !== 'stone' || material.userData.wallStone || !uv ? null : woodMap(material);
    const full = long * THICK[kind];

    // the corners that meet in one point, with the way out there and how thick the wall is
    const id = new Uint32Array(n);
    const ids = new Map<string, number>();
    const at: number[] = [];
    const out: number[] = [];
    const thick: number[] = [];
    const count: number[] = [];
    const grain = long * 1e-4;
    const faces = new Float32Array(n);
    for (let t = 0; t < n; t += 3) {
        const a = t * 3;
        const ux = P[a + 3]! - P[a]!, uy = P[a + 4]! - P[a + 1]!, uz = P[a + 5]! - P[a + 2]!;
        const wx = P[a + 6]! - P[a]!, wy = P[a + 7]! - P[a + 1]!, wz = P[a + 8]! - P[a + 2]!;
        const fx = uy * wz - uz * wy, fy = uz * wx - ux * wz, fz = ux * wy - uy * wx;
        faces.set([fx, fy, fz], t);
        for (let k = t; k < t + 3; k++) {
            const x = P[k * 3]!, y = P[k * 3 + 1]!, z = P[k * 3 + 2]!;
            const key = `${Math.round(x / grain)},${Math.round(y / grain)},${Math.round(z / grain)}`;
            let c = ids.get(key);
            if (c === undefined) {
                ids.set(key, (c = thick.length));
                at.push(x, y, z);
                out.push(0, 0, 0);
                thick.push(0);
                count.push(0);
            }
            id[k] = c;
            out[c * 3]! += fx;
            out[c * 3 + 1]! += fy;
            out[c * 3 + 2]! += fz;
            thick[c]! += wood?.(uv!.getX(k), uv!.getY(k)) ? long * THICK.wood : full;
            count[c]!++;
        }
    }

    // triangles by the cells they touch, for the short look inward
    const cell = full * 1.5;
    const grid = new Map<number, number[]>();
    const G = 2048;
    const g = (d: number, low: number) => Math.floor((d - low) / cell) + 1;
    const cellOf = (x: number, y: number, z: number) => (x * G + y) * G + z;
    for (let t = 0; t < n; t += 3) {
        const a = t * 3;
        const span = (k: number, low: number): [number, number] => [
            g(Math.min(P[a + k]!, P[a + 3 + k]!, P[a + 6 + k]!), low),
            g(Math.max(P[a + k]!, P[a + 3 + k]!, P[a + 6 + k]!), low),
        ];
        const [x0, x1] = span(0, box.min.x);
        const [y0, y1] = span(1, box.min.y);
        const [z0, z1] = span(2, box.min.z);
        for (let x = x0; x <= x1; x++) for (let y = y0; y <= y1; y++) for (let z = z0; z <= z1; z++) {
            const key = cellOf(x, y, z);
            const list = grid.get(key);
            if (list) list.push(t);
            else grid.set(key, [t]);
        }
    }
    const far = (ox: number, oy: number, oz: number, dx: number, dy: number, dz: number, reach: number): number => {
        let best = reach;
        const ex = ox + dx * reach, ey = oy + dy * reach, ez = oz + dz * reach;
        for (let x = g(Math.min(ox, ex), box.min.x); x <= g(Math.max(ox, ex), box.min.x); x++)
            for (let y = g(Math.min(oy, ey), box.min.y); y <= g(Math.max(oy, ey), box.min.y); y++)
                for (let z = g(Math.min(oz, ez), box.min.z); z <= g(Math.max(oz, ez), box.min.z); z++)
                    for (const t of grid.get(cellOf(x, y, z)) ?? []) {
                        // only a surface that faces away: the far side (and not the point's own triangles)
                        const fx = faces[t]!, fy = faces[t + 1]!, fz = faces[t + 2]!;
                        const down = dx * fx + dy * fy + dz * fz;
                        if (down <= 0) continue;
                        const a = t * 3;
                        const s = ((P[a]! - ox) * fx + (P[a + 1]! - oy) * fy + (P[a + 2]! - oz) * fz) / down;
                        if (s < reach * 0.02 || s >= best) continue;
                        const px = ox + dx * s, py = oy + dy * s, pz = oz + dz * s;
                        let inside = true;
                        for (let k = 0; k < 3 && inside; k++) {
                            const i = a + k * 3, j = a + ((k + 1) % 3) * 3;
                            const ax = P[j]! - P[i]!, ay = P[j + 1]! - P[i + 1]!, az = P[j + 2]! - P[i + 2]!;
                            const bx = px - P[i]!, by = py - P[i + 1]!, bz = pz - P[i + 2]!;
                            inside = (ay * bz - az * by) * fx + (az * bx - ax * bz) * fy + (ax * by - ay * bx) * fz >= 0;
                        }
                        if (inside) best = s;
                    }
        return best;
    };
    for (let c = 0; c < thick.length; c++) {
        const l = Math.hypot(out[c * 3]!, out[c * 3 + 1]!, out[c * 3 + 2]!);
        if (l < 1e-12) continue; // a loose sheet drawn from both sides: it stays thin
        const dx = -out[c * 3]! / l, dy = -out[c * 3 + 1]! / l, dz = -out[c * 3 + 2]! / l;
        const d = thick[c]! / count[c]!;
        const x = at[c * 3]!, y = at[c * 3 + 1]!, z = at[c * 3 + 2]!;
        const depth = Math.min(d, far(x, y, z, dx, dy, dz, d * 2.2) * 0.45);
        at[c * 3] = x + dx * depth;
        at[c * 3 + 1] = y + dy * depth;
        at[c * 3 + 2] = z + dz * depth;
    }
    const inner = new Float32Array(n * 3);
    for (let i = 0; i < n; i++) for (let k = 0; k < 3; k++) inner[i * 3 + k] = at[id[i]! * 3 + k]!;
    return { id, inner };
}

/** The model's triangles sorted into chunks round evenly spread points. */
function splitOf(source: BufferGeometry, material: MeshStandardMaterial, pieces: number): Split {
    let sizes = splits.get(source);
    if (!sizes) splits.set(source, (sizes = new Map()));
    const known = sizes.get(pieces);
    if (known) return known;
    const flat = source.index ? source.toNonIndexed() : source;
    const pos = flat.getAttribute('position');
    const tris = Math.floor(pos.count / 3);
    const mid = new Float32Array(tris * 3);
    for (let t = 0; t < tris; t++) {
        for (let k = 0; k < 3; k++) {
            mid[t * 3]! += pos.getX(t * 3 + k) / 3;
            mid[t * 3 + 1]! += pos.getY(t * 3 + k) / 3;
            mid[t * 3 + 2]! += pos.getZ(t * 3 + k) / 3;
        }
    }
    // each next point where the model is farthest from all so far; every triangle joins its nearest
    const chunk = new Uint16Array(tris);
    const dist = new Float32Array(tris).fill(Infinity);
    const n = Math.min(pieces, tris);
    const seeds: Vector3[] = [];
    let next = 0;
    for (let c = 0; c < n; c++) {
        const x = mid[next * 3]!, y = mid[next * 3 + 1]!, z = mid[next * 3 + 2]!;
        seeds.push(new Vector3(x, y, z));
        let far = -1;
        for (let t = 0; t < tris; t++) {
            const d = (mid[t * 3]! - x) ** 2 + (mid[t * 3 + 1]! - y) ** 2 + (mid[t * 3 + 2]! - z) ** 2;
            if (d < dist[t]!) {
                dist[t] = d;
                chunk[t] = c;
            }
            if (dist[t]! > far) {
                far = dist[t]!;
                next = t;
            }
        }
    }
    // the pieces: the model's own side, the inner one, and the broken edges between the two
    const { id, inner } = innerSide(flat, material);
    const points = id.reduce((m, c) => Math.max(m, c), 0) + 1;
    const edges = new Set<number>();
    const edgeOf = (c: number, a: number, b: number) => (c * points + a) * points + b;
    for (let i = 0; i < tris * 3; i++) edges.add(edgeOf(chunk[Math.floor(i / 3)]!, id[i]!, id[i - (i % 3) + ((i + 1) % 3)]!));
    /** each new corner: the old one it is like, +1 = on the inner side; and whether it is broken wall */
    const from: number[] = [];
    const raw: number[] = [];
    const add = (broken: number, ...corners: [number, number][]) => {
        for (const [i, deep] of corners) {
            from.push(i * 2 + deep);
            raw.push(broken);
        }
    };
    for (let t = 0; t < tris * 3; t += 3) {
        add(0, [t, 0], [t + 1, 0], [t + 2, 0]);
        add(1, [t + 2, 1], [t + 1, 1], [t, 1]);
        for (let k = 0; k < 3; k++) {
            const a = t + k;
            const b = t + ((k + 1) % 3);
            if (edges.has(edgeOf(chunk[t / 3]!, id[b]!, id[a]!))) continue;
            add(1, [b, 0], [a, 0], [a, 1]);
            add(1, [b, 0], [a, 1], [b, 1]);
        }
    }
    const total = from.length;
    const geometry = new BufferGeometry();
    for (const [name, attr] of Object.entries(flat.attributes)) {
        const data = new Float32Array(total * attr.itemSize);
        for (let i = 0; i < total; i++) for (let k = 0; k < attr.itemSize; k++) data[i * attr.itemSize + k] = attr.getComponent(from[i]! >> 1, k);
        geometry.setAttribute(name, new BufferAttribute(data, attr.itemSize));
    }
    const at = geometry.getAttribute('position');
    const normal = geometry.getAttribute('normal');
    const boxes = Array.from({ length: n }, () => new Box3());
    const bone = new Uint16Array(total * 4);
    const weight = new Float32Array(total * 4);
    const v = new Vector3();
    const e1 = new Vector3();
    const e2 = new Vector3();
    for (let i = 0; i < total; i++) {
        const src = from[i]! >> 1;
        if (from[i]! & 1) at.setXYZ(i, inner[src * 3]!, inner[src * 3 + 1]!, inner[src * 3 + 2]!);
        const c = chunk[Math.floor(src / 3)]!;
        bone[i * 4] = c;
        weight[i * 4] = 1;
        boxes[c]!.expandByPoint(v.fromBufferAttribute(at, i));
        if (i % 3 < 2 || !raw[i] || !normal) continue;
        // broken faces are flat
        e1.fromBufferAttribute(at, i - 1).sub(_a.fromBufferAttribute(at, i - 2));
        e2.copy(v).sub(_a);
        e1.cross(e2).normalize();
        for (let k = i - 2; k <= i; k++) normal.setXYZ(k, e1.x, e1.y, e1.z);
    }
    geometry.setAttribute('bdRaw', new BufferAttribute(new Float32Array(raw), 1));
    geometry.setAttribute('skinIndex', new BufferAttribute(bone, 4));
    geometry.setAttribute('skinWeight', new BufferAttribute(weight, 4));
    const split = { geometry, boxes, seeds };
    sizes.set(pieces, split);
    return split;
}

/** the building's material, seen from behind too (the pieces are shells) */
function wreckMaterialOf(src: MeshStandardMaterial): MeshStandardMaterial {
    let m = wreckMaterials.get(src);
    if (!m) {
        m = src.clone();
        m.side = DoubleSide;
        m.defines = { ...m.defines, BD_WRECK: '' };
        preserveBuildingSnow(src, m);
        wreckMaterials.set(src, m);
    }
    m.color.copy(src.color);
    m.emissive.copy(src.emissive);
    m.emissiveIntensity = src.emissiveIntensity;
    return m;
}

const isWhole = (o: unknown): o is Mesh<BufferGeometry, MeshStandardMaterial> =>
    o instanceof Mesh && !(o instanceof SkinnedMesh) && o.visible && o.material instanceof MeshStandardMaterial && !!o.material.userData.breakable;

interface Wreck {
    wreck: SkinnedMesh;
    /** the points the pieces were formed round, in the world */
    seeds: Vector3[];
    bones: Bone[];
    centres: Vector3[];
    halves: Vector3[];
}

type WallKind = 'stone' | 'wood' | 'iron';

function wallKindOf(o: unknown): WallKind | null {
    if (!(o instanceof Mesh) || o instanceof SkinnedMesh) return null;
    const m = (o.userData.battleOrigMat ?? o.material) as MeshStandardMaterial;
    return m.userData?.wallStone ? 'stone' : m.userData?.wallWood ? 'wood' : m.userData?.wallIron ? 'iron' : null;
}

/** the standing parts of a wall or gate by what they are of, null for any other building */
function wallPartsOf(root: Group): Map<WallKind, Mesh[]> | null {
    const parts = new Map<WallKind, Mesh[]>();
    const add = (kind: WallKind, m: Mesh) => {
        const list = parts.get(kind);
        if (list) list.push(m);
        else parts.set(kind, [m]);
    };
    const others: Mesh[] = [];
    root.traverseVisible((o) => {
        const kind = wallKindOf(o);
        if (kind) add(kind, o as Mesh);
        else if (o instanceof Mesh && !(o instanceof SkinnedMesh) && o.material instanceof MeshStandardMaterial) others.push(o);
    });
    if (parts.size === 0) return null;
    // the wooden doors' fittings, still in the model's own iron
    for (const m of others) add('iron', m);
    return parts;
}

/** shared by all fallen walls */
const wallMaterials = new Map<WallKind, MeshStandardMaterial>();
function wallMaterial(kind: WallKind): MeshStandardMaterial {
    let m = wallMaterials.get(kind);
    if (!m) {
        m = kind === 'stone' ? wallStoneMaterial() : kind === 'wood' ? wallWoodMaterial() : gateIronMaterial();
        m.side = DoubleSide;
        m.vertexColors = true;
        // (iron is iron inside as well)
        if (kind !== 'iron') m.defines = { ...m.defines, BD_WRECK: '', ...(kind === 'wood' ? { BD_TIMBER: '' } : {}) };
        m.userData.breakable = kind === 'stone' ? 'stone' : 'wood';
        m.userData.noHoles = true;
        attachBuildingSnow(m);
        wallMaterials.set(kind, m);
    }
    return m;
}

const WALL_ATTRIBUTES = [['position', 3, 0], ['normal', 3, 0], ['uv', 2, 0], ['color', 3, 1], ['snowTop', 1, 0]] as const;
const _rootInv = new Matrix4();
const _rel = new Matrix4();
const _nrm = new Matrix3();

/** meshes under `root` as one geometry in its space, no index, with the attributes the walls' shaders read; and its area */
function merged(root: Group, meshes: readonly Mesh[]): { geometry: BufferGeometry; area: number } {
    const corners = meshes.map((m) => m.geometry.index?.count ?? m.geometry.getAttribute('position').count);
    const total = corners.reduce((s, n) => s + n, 0);
    const data = WALL_ATTRIBUTES.map(([, size]) => new Float32Array(total * size));
    _rootInv.copy(root.matrixWorld).invert();
    const v = new Vector3();
    let at = 0;
    meshes.forEach((mesh, m) => {
        const g = mesh.geometry;
        _rel.multiplyMatrices(_rootInv, mesh.matrixWorld);
        _nrm.getNormalMatrix(_rel);
        // a mirrored part: its triangles the other way round
        const flip = _rel.determinant() < 0;
        WALL_ATTRIBUTES.forEach(([name, size, fill], a) => {
            const src = g.getAttribute(name);
            const out = data[a]!;
            for (let i = 0; i < corners[m]!; i++) {
                const k = flip && i % 3 > 0 ? i + (i % 3 === 1 ? 1 : -1) : i;
                const j = g.index ? g.index.getX(k) : k;
                const to = (at + i) * size;
                if (name === 'position') v.fromBufferAttribute(src!, j).applyMatrix4(_rel).toArray(out, to);
                else if (name === 'normal' && src) v.fromBufferAttribute(src, j).applyMatrix3(_nrm).normalize().toArray(out, to);
                else for (let c = 0; c < size; c++) out[to + c] = src && c < src.itemSize ? src.getComponent(j, c) : fill;
            }
        });
        at += corners[m]!;
    });
    const geometry = new BufferGeometry();
    WALL_ATTRIBUTES.forEach(([name, size], a) => geometry.setAttribute(name, new BufferAttribute(data[a]!, size)));
    let area = 0;
    const p = data[0]!;
    for (let i = 0; i + 8 < p.length; i += 9) {
        v.set(p[i + 3]! - p[i]!, p[i + 4]! - p[i + 1]!, p[i + 5]! - p[i + 2]!);
        area += v.cross(_a.set(p[i + 6]! - p[i]!, p[i + 7]! - p[i + 1]!, p[i + 8]! - p[i + 2]!)).length() / 2;
    }
    return { geometry, area };
}

const isGate = (root: Group) => !!root.getObjectByName(GATE_LEAVES[0]);

/** A wall's wrecks, one for each thing it is of; the pieces shared out by how much there is of each. */
function makeWallWrecks(root: Group, parts: Map<WallKind, Mesh[]>): Wreck[] {
    root.updateWorldMatrix(true, true);
    const whole = [...parts].map(([kind, meshes]) => ({ kind, ...merged(root, meshes) }));
    const area = whole.reduce((s, w) => s + w.area, 0) || 1;
    const pieces = WALL_CHUNKS[prefs().buildingDamage] * WALL_FINER;
    return whole.map((w) => {
        const src = new Mesh(w.geometry, wallMaterial(w.kind));
        src.castShadow = src.receiveShadow = true;
        src.matrixWorld.copy(root.matrixWorld);
        src.matrixWorldAutoUpdate = false;
        return makeWreck(src, src.material, Math.max(3, Math.round((pieces * w.area) / area)));
    });
}

function makeWreck(
    src: Mesh<BufferGeometry, MeshStandardMaterial>,
    material = wreckMaterialOf(src.material),
    pieces = CHUNKS[prefs().buildingDamage],
): Wreck {
    const { geometry, boxes, seeds } = splitOf(src.geometry, src.material, pieces);
    const wreck = new SkinnedMesh(geometry, material);
    wreck.position.copy(src.position);
    wreck.quaternion.copy(src.quaternion);
    wreck.scale.copy(src.scale);
    wreck.castShadow = src.castShadow;
    wreck.receiveShadow = src.receiveShadow;
    if (src.customDepthMaterial) wreck.customDepthMaterial = src.customDepthMaterial;
    wreck.frustumCulled = false;
    wreck.raycast = () => {};
    src.updateWorldMatrix(true, false);
    const centres: Vector3[] = [];
    const halves: Vector3[] = [];
    const bones = boxes.map((b) => {
        const w = b.clone().applyMatrix4(src.matrixWorld);
        centres.push(w.getCenter(new Vector3()));
        halves.push(w.getSize(new Vector3()).multiplyScalar(0.5));
        // a bone's matrix is its chunk's place in the world: set by hand, under no parent
        const bone = new Bone();
        bone.matrixAutoUpdate = bone.matrixWorldAutoUpdate = false;
        bone.matrixWorld.setPosition(centres[centres.length - 1]!);
        return bone;
    });
    wreck.bind(new Skeleton(bones, centres.map((c) => new Matrix4().makeTranslation(-c.x, -c.y, -c.z))), src.matrixWorld.clone());
    return { wreck, seeds: seeds.map((s) => s.clone().applyMatrix4(src.matrixWorld)), bones, centres, halves };
}

interface Chunk {
    bone: Bone;
    seed: Vector3;
    home: Vector3;
    half: Vector3;
    size: number;
    at: Vector3;
    v: Vector3;
    q: Quaternion;
    /** turning, rad / s about each world axis */
    w: Vector3;
    release: number;
    /** down, and tipping over onto its broad side */
    laying: boolean;
    /** …this high on the heap */
    floor: number;
    stump: boolean;
    rest: boolean;
    hit: boolean;
}

const _c = new Vector3();
const _dq = new Quaternion();
const _slim = new Vector3();
const _up = new Vector3(0, 1, 0);
const _one = new Vector3(1, 1, 1);
const _box = new Box3();

/** the walls that lie in pieces now */
const fallenWalls = new Set<BuildingBreakup>();

function topOf(o: Object3D): Object3D {
    while (o.parent) o = o.parent;
    return o;
}

/** how many walls lie in pieces where `root` stands; those taken away since (sold, another match) are cleared up */
function lyingWalls(root: Group): number {
    const here = topOf(root);
    for (const b of fallenWalls) if (b.place !== here) b.dispose();
    return fallenWalls.size;
}

export class BuildingBreakup {
    private readonly wrecks: SkinnedMesh[] = [];
    private readonly chunks: Chunk[] = [];
    private readonly heap = new Map<string, number>();
    private clock = 0;
    private readonly cx: number;
    private readonly cz: number;
    private readonly footY: number;
    private readonly height: number;
    private readonly cell: number;

    private readonly kind: keyof typeof SPREAD;
    /** × the Stronghold's speeds */
    private readonly small: number;
    /** see SINK */
    private readonly sink: number;

    /** `parts`: the meshes it takes the place of, and the wrecks with what they hang under */
    private constructor(
        private readonly root: Group,
        private readonly hidden: readonly Mesh[],
        parts: readonly { wreck: Wreck; under: Object3D }[],
        seed: number,
        private readonly wall: boolean,
        knock?: { x: number; z: number },
    ) {
        const rng = rngOf(seed);
        const all = new Box3();
        for (const m of hidden) m.visible = false;
        for (const { wreck: { wreck, seeds, bones, centres, halves }, under } of parts) {
            under.add(wreck);
            this.wrecks.push(wreck);
            bones.forEach((bone, i) => {
                const home = centres[i]!;
                const half = halves[i]!;
                all.union(_box.setFromCenterAndSize(home, _c.copy(half).multiplyScalar(2)));
                this.chunks.push({
                    bone, seed: seeds[i]!, home, half, size: half.length(), at: home.clone(), v: new Vector3(), q: new Quaternion(), w: new Vector3(),
                    release: 0, laying: false, floor: 0, stump: false, rest: false, hit: false,
                });
            });
        }
        const mid = all.getCenter(new Vector3());
        this.cx = mid.x;
        this.cz = mid.z;
        this.footY = worldHeightAt(this.cx, this.cz);
        this.height = Math.max(1, all.max.y - this.footY);
        const small = Math.min(1, Math.max(0.4, this.height / FULL_HEIGHT));
        this.cell = HEAP_CELL * small;
        // (few large ones would pile up too high)
        this.small = small;
        this.kind = !wall ? 'building' : isGate(root) ? 'gate' : 'wall';
        this.sink = SINK[this.kind] * (!wall && this.chunks.length < 40 ? 0.6 : 1);
        root.userData.breakup = this;
        // (wakes up the shafts sticking in it: StuckBoltRenderer)
        root.userData.stuckStill = 0;
        if (wall) {
            this.fellWall(all.getSize(_c), rng, knock);
            return;
        }
        // it comes down toward its worst side
        const any = rng() * Math.PI * 2;
        const side = damageSide(this.cx, this.cz, all.getSize(_c).length() / 2) ?? { x: Math.cos(any), z: Math.sin(any) };
        const pivotY = this.footY + this.height * TOWER_FROM;
        for (const c of this.chunks) {
            const dx = c.home.x - this.cx;
            const dz = c.home.z - this.cz;
            const d = Math.hypot(dx, dz) || 1;
            const up = Math.max(0, c.home.y - this.footY) / this.height;
            const facing = (dx * side.x + dz * side.z) / d;
            c.stump = up < STUMP_BELOW && rng() < STUMP_SHARE;
            c.release = SHUDDER + RISE_DELAY * up - 0.12 * facing * (1 - up) + rng() * 0.1;
            if (c.stump) {
                // leans out a little and stays
                const lean = (0.06 + rng() * 0.2) * 3;
                c.w.set((dz / d) * lean, (rng() - 0.5) * 0.3, (-dx / d) * lean);
            } else if (up > TOWER_FROM) {
                // the tower turns over its foot, toward that side
                const arm = c.home.y - pivotY;
                c.release = SHUDDER + RISE_DELAY * 0.7 + rng() * 0.05;
                c.v.set(side.x * arm * TOPPLE, -(dx * side.x + dz * side.z) * TOPPLE, side.z * arm * TOPPLE);
                c.w.set(side.z * TOPPLE, 0, -side.x * TOPPLE);
                c.v.x += (rng() - 0.5) * 0.8;
                c.v.z += (rng() - 0.5) * 0.8;
            } else {
                const out = (0.6 + rng() * 3 + Math.max(0, facing) * 1.5) * small * SPREAD.building;
                c.v.set((dx / d) * out, rng() * 1.2, (dz / d) * out);
                c.w.set((rng() - 0.5) * 2.4 + (dz / d) * 0.8, (rng() - 0.5) * 1.5, (rng() - 0.5) * 2.4 - (dx / d) * 0.8);
            }
        }
    }

    /** A wall gives way at one place and then along its line, its top falling farthest, the way the blow went. */
    private fellWall(size: Vector3, rng: () => number, knock?: { x: number; z: number }): void {
        const alongX = size.x > size.z;
        const long = alongX ? size.x : size.z;
        const blow = knock ? (alongX ? knock.z : knock.x) : 0;
        const sign = Math.abs(blow) > 0.05 ? Math.sign(blow) : rng() < 0.5 ? -1 : 1;
        const nx = alongX ? 0 : sign;
        const nz = alongX ? sign : 0;
        const breach = (rng() - 0.5) * 0.5 * long;
        const gate = this.kind === 'gate';
        for (const c of this.chunks) {
            const along = alongX ? c.home.x - this.cx : c.home.z - this.cz;
            const up = Math.min(1, Math.max(0, c.home.y - worldHeightAt(c.home.x, c.home.z)) / this.height);
            // (no stumps in a gate's way, only at its towers)
            c.stump = up < (gate ? 0.15 : 0.22) && rng() < 0.5 && !(gate && Math.abs(along) < long * 0.36);
            c.release = SHUDDER * 0.5 + (0.6 * Math.abs(along - breach)) / long + 0.12 * up + rng() * 0.08;
            if (c.stump) {
                const lean = 0.2 + rng() * 0.6;
                c.w.set(nz * lean, (rng() - 0.5) * 0.3, -nx * lean);
                continue;
            }
            // some of the foot goes the other way
            const way = rng() < (gate ? 0.4 : 0.3) ? -0.7 : 1;
            const out = (0.5 + 2.4 * up + rng() * 0.9) * way * SPREAD[this.kind];
            const aside = (rng() - 0.5) * 1.4;
            c.v.set(nx * out + nz * aside, rng() * 0.8, nz * out + nx * aside);
            const over = (0.7 + 1.8 * up) * way;
            c.w.set(nz * over + (rng() - 0.5) * 0.9, (rng() - 0.5) * 0.9, -nx * over + (rng() - 0.5) * 0.9);
        }
    }

    /** Null: nothing here breaks into pieces (then the old squash does it). */
    static begin(root: Group, seed: number, knock?: { x: number; z: number }): BuildingBreakup | null {
        const quality = prefs().buildingDamage;
        if (CHUNKS[quality] === 0) return null;
        const wall = wallPartsOf(root);
        if (wall) {
            if (WALL_CHUNKS[quality] === 0 || lyingWalls(root) >= WALL_WRECKS[quality]) return null;
            const wrecks = makeWallWrecks(root, wall);
            const b = new BuildingBreakup(root, [...wall.values()].flat(), wrecks.map((wreck) => ({ wreck, under: root })), seed, true, knock);
            fallenWalls.add(b);
            return b;
        }
        const whole: Mesh<BufferGeometry, MeshStandardMaterial>[] = [];
        root.traverse((o) => {
            if (isWhole(o)) whole.push(o);
        });
        if (whole.length === 0) return null;
        return new BuildingBreakup(root, whole, whole.map((m) => ({ wreck: makeWreck(m), under: m.parent! })), seed, false);
    }

    /** On to `t` seconds after it was razed. Returns false once everything lies still. */
    tick(t: number): boolean {
        const until = Math.min(t, MAX_SEC);
        // a long gap (a replay catching up): no dust for what happened meanwhile
        const puffs = until - this.clock < 0.2 ? dust : null;
        while (this.clock + STEP <= until) {
            if (puffs && this.clock < SHUDDER && Math.random() < 0.35) {
                // dust out of the cracks, higher and higher
                const c = this.chunks[Math.floor(Math.random() * this.chunks.length)]!;
                if ((c.home.y - this.footY) / this.height < this.clock / SHUDDER) puffs(c.home.x, c.home.y, c.home.z, c.size * 0.5);
            }
            this.clock += STEP;
            for (const c of this.chunks) this.step(c, puffs);
        }
        const shake = this.clock < SHUDDER + RISE_DELAY ? Math.min(1, this.clock / SHUDDER) * 0.07 : 0;
        for (const c of this.chunks) {
            _c.copy(c.at);
            if (shake > 0 && this.clock < c.release) {
                // each at its own beat
                _c.x += Math.sin(this.clock * 71 + c.home.y * 5) * shake;
                _c.z += Math.sin(this.clock * 63 + c.home.x * 5) * shake;
            }
            c.bone.matrixWorld.compose(_c, c.q, _one);
        }
        return t < MAX_SEC && this.chunks.some((c) => !c.rest);
    }

    private step(c: Chunk, puffs: typeof dust): void {
        if (c.rest || this.clock < c.release) return;
        if (c.laying) {
            this.lay(c);
            return;
        }
        turn(c, STEP);
        if (c.stump) {
            if (this.clock > c.release + 0.33) c.rest = true;
            return;
        }
        c.v.y -= GRAVITY * STEP;
        c.at.addScaledVector(c.v, STEP);
        const kx = Math.floor(c.at.x / this.cell);
        const kz = Math.floor(c.at.z / this.cell);
        const floor = worldHeightAt(c.at.x, c.at.z) + (this.heap.get(`${kx},${kz}`) ?? 0);
        // its lowest corner, sunk in a little: a ragged piece digs into the rubble
        const under = lowest(c) * this.sink;
        if (c.at.y - under > floor || c.v.y > 0) return;
        c.at.y = floor + under;
        if (!c.hit) {
            c.hit = true;
            puffs?.(c.at.x, floor + 0.3, c.at.z, c.size);
        }
        if (c.v.y < -7) {
            // one dull bounce, and the tower's pieces come apart
            c.v.set(c.v.x * 0.5, -c.v.y * 0.13, c.v.z * 0.5);
            c.w.multiplyScalar(0.6);
            c.w.x += Math.sin(c.home.x * 12.9 + c.home.y * 7.1) * 1.3;
            c.w.z += Math.sin(c.home.z * 12.9 + c.home.y * 9.7) * 1.3;
            if (!this.wall) {
                // and burst outward, each its own way
                const dx = c.at.x - this.cx + Math.sin(c.home.x * 7.7 + c.home.z * 3.1) * 2;
                const dz = c.at.z - this.cz + Math.sin(c.home.z * 7.7 + c.home.y * 3.1) * 2;
                const d = Math.hypot(dx, dz) || 1;
                const burst = BURST * this.small * (0.6 + 0.8 * Math.abs(Math.sin(c.home.y * 5.3 + c.home.x)));
                c.v.x += (dx / d) * burst;
                c.v.z += (dz / d) * burst;
                c.v.y *= 1.6;
            }
            return;
        }
        c.laying = true;
        c.floor = floor - worldHeightAt(c.at.x, c.at.z);
        if (this.kind === 'gate') return;
        for (let ix = -1; ix <= 1; ix++) {
            for (let iz = -1; iz <= 1; iz++) {
                const key = `${kx + ix},${kz + iz}`;
                const share = ix === 0 && iz === 0 ? 0.3 : ix === 0 || iz === 0 ? 0.1 : 0.04;
                this.heap.set(key, Math.min(this.height * (this.wall ? WALL_HEAP_MAX : HEAP_MAX), (this.heap.get(key) ?? 0) + Math.min(1.1, c.size * share)));
            }
        }
    }

    /** tip a piece that is down over onto its broad side, its slimmest way up, in the rubble */
    private lay(c: Chunk): void {
        const { x, y, z } = c.half;
        _slim.set(x <= y && x <= z ? 1 : 0, y < x && y <= z ? 1 : 0, z < x && z < y ? 1 : 0).applyQuaternion(c.q);
        if (_slim.y < 0) _slim.negate();
        const left = Math.acos(Math.min(1, _slim.y));
        // (not quite flat: a little of its own slant stays)
        const by = Math.min(left, LAY * STEP);
        if (by > 1e-3) c.q.premultiply(_dq.setFromAxisAngle(_slim.cross(_up).normalize(), by)).normalize();
        c.at.y = worldHeightAt(c.at.x, c.at.z) + c.floor + lowest(c) * this.sink;
        if (left - by < 0.1) c.rest = true;
    }

    /**
     * The piece a point of the whole building belongs to, for something that sticks there: its
     * `bone` moves with it (world matrix), `home` is where that began.
     */
    pieceAt(at: Vector3): { bone: Bone; home: Vector3 } {
        let best = this.chunks[0]!;
        for (const c of this.chunks) if (c.seed.distanceToSquared(at) < best.seed.distanceToSquared(at)) best = c;
        return best;
    }

    /** what it stands in, all the way up: the scene, unless it was taken away */
    get place(): Object3D {
        return topOf(this.root);
    }

    /** the building stands again: its own meshes back, the pieces gone (material and a building's geometry are kept for the next time) */
    dispose(): void {
        for (const w of this.wrecks) {
            w.removeFromParent();
            w.skeleton.dispose();
            if (this.wall) w.geometry.dispose();
        }
        for (const m of this.hidden) m.visible = true;
        fallenWalls.delete(this);
    }
}

function turn(c: Chunk, dt: number): void {
    const rate = c.w.length();
    if (rate < 1e-4) return;
    c.q.premultiply(_dq.setFromAxisAngle(_c.copy(c.w).divideScalar(rate), rate * dt)).normalize();
}

/** how far the piece's box reaches below its centre as it is turned now */
function lowest(c: Chunk): number {
    const { x, y, z, w } = c.q;
    // the world-up row of its rotation
    return (
        Math.abs(2 * (x * y + w * z)) * c.half.x +
        Math.abs(1 - 2 * (x * x + z * z)) * c.half.y +
        Math.abs(2 * (y * z - w * x)) * c.half.z
    );
}

/** Take the building's pieces away and stand it up again (no-op without any). */
export function clearBuildingBreakup(root: Group): void {
    (root.userData.breakup as BuildingBreakup | undefined)?.dispose();
    delete root.userData.breakup;
}

/** what walls' wrecks are compiled already */
const wallsWarm = new WeakMap<WebGLRenderer, Set<WallKind>>();

/** Split and compile ahead of time, at a battle's start: the collapse itself must not stutter. */
export function warmBuildingBreakup(roots: Iterable<Group>, renderer: WebGLRenderer, camera: Camera, scene: Scene): void {
    const pieces = CHUNKS[prefs().buildingDamage];
    if (pieces === 0) return;
    for (const root of roots) {
        // a wall: only its shaders (its shape is its own, and split when it falls)
        const wall = WALL_CHUNKS[prefs().buildingDamage] > 0 ? wallPartsOf(root) : null;
        if (wall) {
            const done = wallsWarm.get(renderer) ?? new Set<WallKind>();
            wallsWarm.set(renderer, done);
            if ([...wall.keys()].every((k) => done.has(k))) continue;
            for (const k of wall.keys()) done.add(k);
            for (const { wreck } of makeWallWrecks(root, wall)) {
                void renderer.compileAsync(wreck, camera, scene).finally(() => {
                    wreck.skeleton.dispose();
                    wreck.geometry.dispose();
                });
            }
            continue;
        }
        root.traverse((o) => {
            if (!isWhole(o) || (o.userData.breakupWarm === o.material && o.userData.breakupPieces === pieces)) return;
            o.userData.breakupWarm = o.material;
            o.userData.breakupPieces = pieces;
            const { wreck } = makeWreck(o);
            void renderer.compileAsync(wreck, camera, scene).finally(() => wreck.skeleton.dispose());
        });
    }
}
