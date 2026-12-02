/**
 * The stone wall's plain stretch, built in code (ModelSpec.wallBuild) instead of the model's own
 * sections: the generated sections are a patchwork of stone pieces with no clean top, so merlons
 * and a walkway never sat right on them. Here the wall between the towers is a clean
 * upright body, its foot sloped on the enemy's side, with merlons on its top, all in one seamless masonry texture laid
 * by world size — the courses run on from the wall into the merlons, and a taller wall (level)
 * shows more courses instead of stretched ones (see wallDrape: `levelY`). The towers stay the model's.
 *
 * Done at load in the model's own space, so every wall clones it. The pieces keep the names the
 * rest of the wall code knows: `center` (the whole wall with its merlons, one piece — wallDrape bends
 * it with the ground, wallWalk builds the walkway behind it, wallJoins nudges it); each tower
 * takes in the rubble at its foot (`left`, `right`).
 * Visual only.
 */
import {
    Box3,
    BufferGeometry,
    Float32BufferAttribute,
    Matrix3,
    Matrix4,
    Mesh,
    MeshStandardMaterial,
    RepeatWrapping,
    SRGBColorSpace,
    TextureLoader,
    Vector3,
    type Object3D,
    type Texture,
} from 'three';
import { assetUrl } from './assets';
import { buildGate, type GateSpec } from './gateBuild';
import { attachWallStone, COURSES } from './wallStoneShader';

export interface WallBuildSpec {
    /** the model's plain sections, replaced: this name, or it with a number (`center`, `center2` …);
     *  omit = no wall between the towers (a gate) */
    sections?: string;
    /** the towers (mesh names); meshes named after one (`leftbottom` …: rubble) go with it */
    towers: string[];
    /** the stone texture's height (× the model's height, its towers') — its width is twice that */
    tile: number;
    /** the sloped foot on the wall's outside (the enemy's) and round the towers: its height, how far
     *  it stands out at the ground (× the model's height); the same size at every level */
    foot: { height: number; out: number };
    /** merlons on the wall: width along it, the gap between two, how high (× the wall's height) */
    merlons?: { width: number; gap: number; height: number };
    /** the wooden walkway behind the wall: how deep, its planks' thickness (× the wall's height) */
    walk?: { depth: number; deck: number; tile: number };
    /** the towers built too (in place of the model's), on the same footprint and as high */
    tower?: TowerSpec;
    /** the model's wooden parts (by material name prefix, e.g. the gate's `gateWood…`) put in the
     *  walkway's timber: each part one board of it, in its own shade */
    woodParts?: string;
    /** a gate between the towers, in place of the model's doors (gateBuild.ts) */
    gate?: GateSpec;
}

/** a built tower (× the model's height) */
export interface TowerSpec {
    /** how much higher than the model's tower it stands, and how wide (× the model's footprint) */
    raise: number;
    width: number;
    /** its depth, × the model's (omit = as `width`) */
    depth?: number;
    /** the stone band under its crown, stepped out on a sloped (corbelled) course: its height, how far out */
    band: number;
    overhang: number;
    /** the parapet round its top (unbroken): how high (0: none, a flat top), how thick */
    merlonHeight: number;
    merlonThick: number;
    /** arrow slits on its three outer faces: width, height, their middle (× the tower's height) */
    slit: { width: number; height: number; at: number };
}

/**
 * How a piece follows the wall's level (read by wallDrape): the level stretches the whole wall
 * member upward; `k` × local height is where its texture's v reads for the vertices `vy` marks
 * (upright faces), so those courses repeat instead of stretching; `keep` holds the part above
 * `from` at its own size, at `anchor` (the merlons at their foot, the deck at its top).
 * `sy1`: the piece's own y scale at level 1 (the walkway is scaled down to its height).
 * Plain data: a clone copies userData through JSON.
 */
export interface LevelY {
    sy1: number;
    k: number;
    vy: number[];
    keep?: { from: number; anchor: number };
    /** a tower: on a taller wall it rises only as much as the wall does, whose level-1 height this is
     *  (over `rough.y0`) — so it stands over it by the same at every level */
    rise?: number;
    /** stone made uneven and weathered by its place in the world (wallDrape: WALL_ROUGH): the model's foot and
     *  height; merlons and towers are worn above `from`;
     *  `front`: the way to the enemy (model x, z) */
    rough?: { y0: number; H: number; from: number; front: [number, number] };
    /** the sloped foot, up to `to`: holds its size on a taller wall, at `anchor` (the ground) */
    foot?: { to: number; anchor: number };
    /** a wall that gets thicker with its height (wallDrape: WALL_THICK): half its thickness as built, and
     *  (the stone under its walkway) how far that stands out behind it */
    thick?: { half: number; base?: number };
    /** each merlon's vertices (from, to) and its middle: every one varies by its place */
    merlons?: { from: number; to: number; x: number; z: number }[];
}

/** what wallWalk needs to build the wooden walkway behind a section (plain data, as LevelY) */
export interface WallProfile {
    /** the half's stretch along the wall, from (or to) a tower's middle */
    l0: number;
    l1: number;
    /** the wall's foot and top (local y) */
    y0: number;
    y1: number;
    /** its faces: the middle's depth, and half its depth at the foot and at the top */
    mid: number;
    footHalf: number;
    topHalf: number;
    alongX: boolean;
    hgt: number;
    walk: NonNullable<WallBuildSpec['walk']>;
    /** its sloped foot: how high, how far out */
    foot: { height: number; out: number };
}

/** a face's depth at height y (side +1 front, −1 back) */
export function wallFaceAt(p: WallProfile, y: number, side: number): number {
    return p.mid + side * (p.footHalf + (p.topHalf - p.footHalf) * ((y - p.y0) / (p.y1 - p.y0)));
}

const loader = new TextureLoader();
const textures = new Map<string, Texture>();

/** `url`: from assetUrl with a literal path (the asset manifest lists only those) */
function texture(url: string, color: boolean): Texture {
    let t = textures.get(url);
    if (!t) {
        t = loader.load(url);
        t.wrapS = RepeatWrapping;
        t.wrapT = RepeatWrapping;
        t.anisotropy = 8;
        if (color) t.colorSpace = SRGBColorSpace;
        textures.set(url, t);
    }
    return t;
}

/** shared by every wall (each clone takes its own copy of the material, the textures stay shared) */
export function wallStoneMaterial(): MeshStandardMaterial {
    const m = new MeshStandardMaterial({
        map: texture(assetUrl('textures/wall/stone-albedo.webp'), true),
        normalMap: texture(assetUrl('textures/wall/stone-normal.webp'), false),
        roughness: 1,
        metalness: 0,
        envMapIntensity: 1.1,
    });
    attachWallStone(m);
    return m;
}

export function wallWoodMaterial(): MeshStandardMaterial {
    const m = new MeshStandardMaterial({
        map: texture(assetUrl('textures/wall/wood-albedo.webp'), true),
        roughness: 0.9,
        metalness: 0,
        envMapIntensity: 1.1,
    });
    // dark old timber (× the texture, linear)
    m.color.setRGB(0.5, 0.44, 0.38);
    // (wallBatch draws the pieces in it together)
    m.userData.wallWood = true;
    return m;
}

type P3 = [number, number, number];

/** value noise, 0…1 */
function hash2(x: number, y: number): number {
    const h = Math.sin(x * 127.1 + y * 311.7) * 43758.5453;
    return h - Math.floor(h);
}
function vnoise(x: number, y: number): number {
    const ix = Math.floor(x);
    const iy = Math.floor(y);
    let fx = x - ix;
    let fy = y - iy;
    fx = fx * fx * (3 - 2 * fx);
    fy = fy * fy * (3 - 2 * fy);
    const a = hash2(ix, iy);
    const b = hash2(ix + 1, iy);
    const c = hash2(ix, iy + 1);
    const d = hash2(ix + 1, iy + 1);
    return a + (b - a) * fx + (c - a) * fy + (a - b - c + d) * fx * fy;
}
const smooth = (a: number, b: number, x: number) => {
    const t = Math.min(1, Math.max(0, (x - a) / (b - a)));
    return t * t * (3 - 2 * t);
};

/**
 * Weathering baked into the stone's vertex colours (no cost per pixel): darker and lighter,
 * greener patches larger than the texture, grime and damp at the foot, moss low and in patches.
 * `y0`: the model's foot, `H`: its height (model units).
 */
export function stoneWeather(y0: number, H: number): (p: P3) => P3 {
    return (p) => weatherAt((p[0] + p[2]) / H, p[1] / H, (p[1] - y0) / H);
}

/** {@link stoneWeather} at `a` along the wall, height `y`, `h` above the ground (all × the model's height) */
export function weatherAt(a: number, y: number, h: number): P3 {
    {
        const big = vnoise(a / 1.2, y / 1.2) * 0.6 + vnoise(a / 3 + 13.1, y / 3) * 0.4;
        let c = 0.78 + (1.14 - 0.78) * big;
        const foot = 1 - smooth(0, 0.2, h);
        c *= 1 - 0.32 * foot;
        let moss = smooth(0.58, 0.85, vnoise(a / 0.6 + 7, y / 0.6)) * (0.3 + 0.7 * foot);
        moss = Math.max(moss, foot * 0.35 * smooth(0.4, 0.8, vnoise(a / 0.25 + 2, y / 0.25)));
        const m = moss * 0.6;
        return [c * (1 - m + m * 0.72), c * (1 - m + m * 0.92), c * (1 - m + m * 0.55)];
    }
}

type UV = [number, number];

/** a mesh's triangles, flat-shaded, with the marks LevelY needs */
export class FaceBuilder {
    readonly pos: number[] = [];
    readonly nrm: number[] = [];
    readonly uv: number[] = [];
    readonly vy: number[] = [];
    readonly col: number[] = [];
    /** the colour the next faces take (multiplies the texture; white = as it is) */
    color: P3 = [1, 1, 1];
    /** set: each vertex's colour also × this (the stone's weathering, see stoneWeather) */
    weather: ((p: P3) => P3) | null = null;
    /**
     * set: upright faces are cut along the texture's courses (v, `rowK` = 1 per texture height)
     * and every `segLen` across (or at the heights `ys` instead of the courses) — so the weathering has vertices to vary on
     */
    rows: { k: number; segLen: number; ys?: number[] } | null = null;
    private colored = false;

    /** one triangle facing `out` (its winding turned to match) */
    tri(a: P3, b: P3, c: P3, ua: UV, ub: UV, uc: UV, vy: number, out: Vector3): void {
        const n = new Vector3(b[0] - a[0], b[1] - a[1], b[2] - a[2]).cross(new Vector3(c[0] - a[0], c[1] - a[1], c[2] - a[2]));
        if (n.lengthSq() < 1e-14) return;
        n.normalize();
        if (n.dot(out) < 0) {
            [b, c] = [c, b];
            [ub, uc] = [uc, ub];
            n.negate();
        }
        for (const [p, t] of [
            [a, ua],
            [b, ub],
            [c, uc],
        ] as const) {
            this.pos.push(p[0], p[1], p[2]);
            this.nrm.push(n.x, n.y, n.z);
            this.uv.push(t[0], t[1]);
            this.vy.push(vy);
            const w = this.weather ? this.weather(p) : null;
            this.col.push(this.color[0] * (w ? w[0] : 1), this.color[1] * (w ? w[1] : 1), this.color[2] * (w ? w[2] : 1));
        }
        if (this.weather || this.color.some((c) => c !== 1)) this.colored = true;
    }

    /** a quad (corners in order around it: bottom edge, then top edge back) facing `out` */
    quad(c: [P3, P3, P3, P3], t: [UV, UV, UV, UV], vy: number, out: Vector3): void {
        const rows = this.rows;
        // only an upright face with level bottom and top edges is cut (its v runs up it)
        if (!rows || !vy || Math.abs(c[0][1] - c[1][1]) > 1e-9 || Math.abs(c[2][1] - c[3][1]) > 1e-9 || Math.abs(t[3][1] - t[0][1]) < 1e-9) {
            this.tri(c[0], c[1], c[2], t[0], t[1], t[2], vy, out);
            this.tri(c[0], c[2], c[3], t[0], t[2], t[3], vy, out);
            return;
        }
        const vA = t[0][1];
        const vB = t[3][1];
        const cuts = [0];
        const lo = Math.min(vA, vB);
        const hi = Math.max(vA, vB);
        if (rows.ys) {
            const [ya, yb] = [c[0][1], c[3][1]];
            for (const y of rows.ys) if ((y - ya) * (y - yb) < -1e-9) cuts.push((y - ya) / (yb - ya));
        } else for (let n = Math.floor(lo); n <= Math.ceil(hi); n++) {
            for (const f of COURSES) {
                const v = n + f;
                if (v > lo + 1e-6 && v < hi - 1e-6) cuts.push((v - vA) / (vB - vA));
            }
        }
        cuts.push(1);
        cuts.sort((x, y) => x - y);
        const len = Math.max(Math.hypot(c[1][0] - c[0][0], c[1][2] - c[0][2]), Math.hypot(c[2][0] - c[3][0], c[2][2] - c[3][2]));
        const ns = Math.max(1, Math.ceil(len / rows.segLen));
        const lerp3 = (p: P3, q: P3, f: number): P3 => [p[0] + (q[0] - p[0]) * f, p[1] + (q[1] - p[1]) * f, p[2] + (q[2] - p[2]) * f];
        const lerp2 = (p: UV, q: UV, f: number): UV => [p[0] + (q[0] - p[0]) * f, p[1] + (q[1] - p[1]) * f];
        const at = (s: number, r: number): [P3, UV] => [
            lerp3(lerp3(c[0], c[1], s), lerp3(c[3], c[2], s), r),
            lerp2(lerp2(t[0], t[1], s), lerp2(t[3], t[2], s), r),
        ];
        for (let i = 0; i < cuts.length - 1; i++) {
            for (let j = 0; j < ns; j++) {
                const [p0, u0] = at(j / ns, cuts[i]!);
                const [p1, u1] = at((j + 1) / ns, cuts[i]!);
                const [p2, u2] = at((j + 1) / ns, cuts[i + 1]!);
                const [p3, u3] = at(j / ns, cuts[i + 1]!);
                this.tri(p0, p1, p2, u0, u1, u2, vy, out);
                this.tri(p0, p2, p3, u0, u2, u3, vy, out);
            }
        }
    }

    mesh(name: string, material: MeshStandardMaterial, level: Omit<LevelY, 'vy'>): Mesh | null {
        if (this.pos.length === 0) return null;
        const g = new BufferGeometry();
        g.setAttribute('position', new Float32BufferAttribute(this.pos, 3));
        g.setAttribute('normal', new Float32BufferAttribute(this.nrm, 3));
        g.setAttribute('uv', new Float32BufferAttribute(this.uv, 2));
        // 1 on tops, 0 on the sides, however slanted: where snow lies (buildingSnow)
        g.setAttribute('snowTop', new Float32BufferAttribute(this.vy.map((v) => (v ? 0 : 1)), 1));
        if (this.colored) {
            g.setAttribute('color', new Float32BufferAttribute(this.col, 3));
            material.vertexColors = true;
        }
        g.computeBoundingBox();
        g.computeBoundingSphere();
        const m = new Mesh(g, material);
        m.name = name;
        m.castShadow = true;
        m.receiveShadow = true;
        m.userData.levelY = { ...level, vy: this.vy.slice() } satisfies LevelY;
        return m;
    }
}

const _m = new Matrix4();
const _v = new Vector3();

/** Replace the model's plain sections under `scene` (its own root, sized) with the built wall. */
/** pieces a wall's faces are cut into along it (20 units: every 2) — its slopes begin and end at a cut (WALL_DRAPE) */
export const WALL_CUTS = 10;

export function buildWall(scene: Object3D, spec: WallBuildSpec): void {
    const sec = spec.sections;
    const isSection = (name: string) => !!sec && name.startsWith(sec) && /^\d*$/.test(name.slice(sec.length));
    scene.updateMatrixWorld(true);
    const toScene = new Matrix4().copy(scene.matrixWorld).invert();
    const sections: Mesh[] = [];
    const towers: Mesh[] = [];
    const towerBoxes: Box3[] = [];
    const rubble: Mesh[] = [];
    // the whole model, in its own space: its height is the measure for stone and towers
    const all = new Box3();
    scene.traverse((o) => {
        const mesh = o as Mesh;
        if (!mesh.isMesh || !mesh.geometry) return;
        mesh.geometry.computeBoundingBox();
        const b = mesh.geometry.boundingBox!.clone().applyMatrix4(_m.multiplyMatrices(toScene, mesh.matrixWorld));
        all.union(b);
        if (isSection(mesh.name)) sections.push(mesh);
        else if (spec.towers.includes(mesh.name)) {
            towers.push(mesh);
            towerBoxes.push(b);
        } else if (spec.towers.some((t) => mesh.name.startsWith(t))) rubble.push(mesh);
    });
    const H = all.max.y - all.min.y;
    // the towers' middles, along the wall (where the wall and its walkway end, and the merlons' pattern turns)
    const towerAlongX =
        towerBoxes.length < 2 || Math.abs(towerBoxes[0]!.getCenter(new Vector3()).x - towerBoxes[1]!.getCenter(new Vector3()).x) >=
            Math.abs(towerBoxes[0]!.getCenter(new Vector3()).z - towerBoxes[1]!.getCenter(new Vector3()).z);
    // the enemy's side: the sized model looks down −z (Unit.facing), here in its own space
    const toFront = new Vector3(0, 0, -1).transformDirection(toScene);
    const frontXZ: [number, number] = [Math.round(toFront.x), Math.round(toFront.z)];
    if (spec.tower) buildTowers(scene, spec, spec.tower, towers, towerBoxes, rubble, towerAlongX, all.min.y, H, frontXZ);
    if (spec.woodParts) retimber(scene, spec.woodParts);
    if (spec.gate && spec.tower) {
        const along = (v: Vector3) => (towerAlongX ? v.x : v.z);
        const across = (v: Vector3) => (towerAlongX ? v.z : v.x);
        const width = spec.tower.width;
        const centres = towerBoxes.map((b) => (along(b.min) + along(b.max)) / 2);
        const mid = centres.reduce((s, c) => s + c, 0) / centres.length;
        buildGate(scene, spec.gate, {
            towers: towerBoxes.map((b, i) => {
                const inward = Math.sign(mid - centres[i]!);
                // (leaning in a hair: the leaf starts just inside the tower's face)
                return { face: centres[i]! + inward * ((along(b.max) - along(b.min)) / 2) * width * 0.96, inward };
            }),
            depth: towerBoxes.reduce((s, b) => s + (across(b.min) + across(b.max)) / 2, 0) / towerBoxes.length,
            alongX: towerAlongX,
            y0: all.min.y,
            H,
            tile: spec.tile,
            front: frontXZ,
        });
        scene.traverse((o) => {
            // the towers stand level with the leaves (wallDrape)
            if (spec.towers.includes(o.name)) o.userData.gatePart = 'stone';
        });
    }
    if (sections.length === 0 || !spec.merlons || !spec.walk) return;
    const merlonSpec = spec.merlons;
    const walkSpec = spec.walk;

    // the old sections, in the model's space: where the wall runs, how high, how deep at foot and top
    const pts: Vector3[] = [];
    const box = new Box3();
    for (const sec of sections) {
        const toLocal = _m.multiplyMatrices(toScene, sec.matrixWorld);
        const p = sec.geometry.getAttribute('position');
        for (let i = 0; i < p.count; i++) {
            const v = _v.fromBufferAttribute(p, i).applyMatrix4(toLocal).clone();
            pts.push(v);
            box.expandByPoint(v);
        }
    }
    const alongX = box.max.x - box.min.x >= box.max.z - box.min.z;
    const L = (v: Vector3) => (alongX ? v.x : v.z);
    const D = (v: Vector3) => (alongX ? v.z : v.x);
    const P = (l: number, y: number, d: number): P3 => (alongX ? [l, y, d] : [d, y, l]);
    const dirL = alongX ? new Vector3(1, 0, 0) : new Vector3(0, 0, 1);
    const dirD = alongX ? new Vector3(0, 0, 1) : new Vector3(1, 0, 0);
    const up = new Vector3(0, 1, 0);

    const y0 = box.min.y;
    const y1 = box.max.y;
    const hgt = y1 - y0;
    // the faces' depth at foot and top (the stones that stick out at the very top left out)
    const depthIn = (lo: number, hi: number): [number, number] => {
        const ds = pts.filter((v) => v.y >= lo && v.y <= hi).map(D).sort((a, b) => a - b);
        if (ds.length < 4) return [alongX ? box.min.z : box.min.x, alongX ? box.max.z : box.max.x];
        return [ds[Math.floor(ds.length * 0.03)]!, ds[Math.ceil(ds.length * 0.97) - 1]!];
    };
    const [fB, fF] = depthIn(y0, y0 + hgt * 0.15);
    const [tB0, tF0] = depthIn(y1 - hgt * 0.25, y1 - hgt * 0.05);
    // centred on the foot's middle, the top a little narrower (battered)
    const mid = (fB + fF) / 2;
    const footHalf = (fF - fB) / 2;
    const topHalf = Math.min(footHalf * 0.94, Math.max((tF0 - tB0) / 2, footHalf * 0.75));
    // both faces upright, as thick as the model's wall where the walkway runs
    const thick = footHalf + (topHalf - footHalf) * 0.6;
    const dF0 = mid + thick;
    const dB0 = mid - thick;
    // which way along the depth the enemy is
    const fs = (alongX ? frontXZ[1] : frontXZ[0]) >= 0 ? 1 : -1;

    const T = spec.tile * H;
    const k = 1 / T;
    // the towers' middles (where the wall and its walkway end, and the merlons' pattern turns)
    const tl = towerBoxes.map((b) => (L(b.min) + L(b.max)) / 2).sort((a, b) => a - b);
    const c0 = tl.length >= 2 ? tl[0]! : alongX ? box.min.x : box.min.z;
    const c1 = tl.length >= 2 ? tl[tl.length - 1]! : alongX ? box.max.x : box.max.z;
    // tower to tower (its ends inside them; at a join the two walls meet there)
    const l0 = c0;
    const l1 = c1;
    const yF = y0 + spec.foot.height * H;
    const out = spec.foot.out * H;
    // segments along the wall, so the drape can make it uneven
    const seg = hgt * 0.2;

    const material = wallStoneMaterial();
    const level = { sy1: 1, k };
    // (built in the model's own space: they hang off its root)
    const parent = scene;
    for (const s of sections) s.removeFromParent();

    /** a face running along the wall from la to lb between two profile points (bottom, top) */
    const along = (f: FaceBuilder, la: number, lb: number, a: [number, number], b: [number, number], outDir: Vector3, n = Math.max(1, Math.ceil((lb - la) / seg))) => {
        // upright (v by height) unless it is level (a ledge or top: v by depth)
        const upright = Math.abs(b[0] - a[0]) > 1e-6;
        for (let i = 0; i < n; i++) {
            const la_ = la + ((lb - la) * i) / n;
            const lb_ = la + ((lb - la) * (i + 1)) / n;
            const uv = (l: number, p: [number, number]): [number, number] => [l * k * 0.5, upright ? p[0] * k : p[1] * k];
            f.quad([P(la_, a[0], a[1]), P(lb_, a[0], a[1]), P(lb_, b[0], b[1]), P(la_, b[0], b[1])], [uv(la_, a), uv(lb_, a), uv(lb_, b), uv(la_, b)], upright ? 1 : 0, outDir);
        }
    };
    /** a wall end: its cross-section at l, facing `side` along the wall */
    const end = (f: FaceBuilder, l: number, side: number) => {
        const o = dirL.clone().multiplyScalar(side);
        const uv = (y: number, d: number): [number, number] => [d * k * 0.5, y * k];
        const foot: [number, number][] = [
            [y0, dB0 - (fs < 0 ? out : 0)],
            [y0, dF0 + (fs > 0 ? out : 0)],
            [yF, dF0],
            [yF, dB0],
        ];
        const body: [number, number][] = [
            [yF, dB0],
            [yF, dF0],
            [y1, dF0],
            [y1, dB0],
        ];
        for (const q of [foot, body]) {
            f.quad(q.map(([y, d]) => P(l, y, d)) as [P3, P3, P3, P3], q.map(([y, d]) => uv(y, d)) as [[number, number], [number, number], [number, number], [number, number]], 1, o);
        }
    };

    // one piece over the whole wall, merlons and all (the model's sections were two mirrored
    // halves): one draw per wall
    const f = new FaceBuilder();
    f.weather = stoneWeather(all.min.y, H);
    // the faces flat and in few pieces (a vertex at the archers' posts and where a joined end's slope
    // begins: wallDrape), rows only for the weathering; the triangles go to the uneven top
    f.rows = { k, segLen: Infinity, ys: [y0 + H * 0.08, y0 + H * 0.2, y0 + H * 0.45] };
    const front = dirD.clone();
    const back = dirD.clone().negate();
    // the enemy's side: the sloped foot, then upright; the inside upright all the way; the top
    const [dOut, outDir, dIn, inDir] = fs > 0 ? [dF0, front, dB0, back] : [dB0, back, dF0, front];
    along(f, l0, l1, [y0, dOut + fs * out], [yF, dOut], outDir, WALL_CUTS);
    along(f, l0, l1, [yF, dOut], [y1, dOut], outDir, WALL_CUTS);
    // (cut at the foot's height too: the part below holds its size, see LevelY.foot)
    along(f, l0, l1, [y0, dIn], [yF, dIn], inDir, WALL_CUTS);
    along(f, l0, l1, [yF, dIn], [y1, dIn], inDir, WALL_CUTS);
    along(f, l0, l1, [y1, dF0], [y1, dB0], up, WALL_CUTS);
    // the ends (inside the towers, but bare where a joined wall's tower is hidden)
    end(f, l0, -1);
    end(f, l1, 1);

    // Merlons, from the middle of one tower to the middle of the other, laid out from the
    // wall's middle: a gap centred on each tower's middle, so two walls joined in a line (their
    // towers there hidden) run on without a seam
    const half = (c1 - c0) / 2;
    const centre = (c0 + c1) / 2;
    const period0 = (merlonSpec.width + merlonSpec.gap) * hgt;
    const n = Math.max(1, Math.round(half / period0));
    const period = half / n;
    const w = period * (merlonSpec.width / (merlonSpec.width + merlonSpec.gap));
    const mh = merlonSpec.height * hgt;
    // a hair deeper than the wall's top: no seam where their faces meet, and no ledge for snow
    const dB = dB0 - hgt * 0.004;
    const dF = dF0 + hgt * 0.004;
    const mf = f;
    const merlons: NonNullable<LevelY['merlons']> = [];
    let seed = 1;
    const rnd = () => {
        seed = (seed * 9301 + 49297) % 233280;
        return seed / 233280;
    };
    for (let i = 0; i < n * 2; i++) {
        // each a little wider or narrower and off its place, so the gaps between them differ too
        // (kept inside its own stretch: no two touch, and the pattern still turns at the towers)
        const room = period * 0.5 - period * 0.12;
        const half = Math.min(room, (w / 2) * (0.82 + 0.36 * rnd()));
        const lc = centre + (i - n + 0.5) * period + (rnd() - 0.5) * 2 * (room - half);
        const a = lc - half;
        const b = lc + half;
        const first = mf.pos.length / 3;
        const top = y1 + mh * (0.97 + 0.06 * rnd());
        // its cap slopes down to the enemy's side, a little fuller in the middle
        const capAt = (r: number, q: number) => {
            const outward = fs > 0 ? q / 2 : 1 - q / 2;
            return top + mh * (0.18 - 0.36 * outward + (r === 1 || r === 2 ? 0.05 : 0));
        };
        const dm = (dB + dF) / 2;
        const uvU = (l: number, y: number): [number, number] => [l * k * 0.5, y * k];
        const uvD = (d: number, y: number): [number, number] => [d * k * 0.5, y * k];
        const uvT = (l: number, d: number): [number, number] => [l * k * 0.5, d * k];
        // sides and top cut alike, so the drape can make the whole stone uneven without a crack
        const ls = [a, a + (b - a) / 3, b - (b - a) / 3, b];
        const ds = [dB, dm, dF];
        for (let r = 0; r < ls.length - 1; r++) {
            const [la, lb] = [ls[r]!, ls[r + 1]!];
            for (const [q, o] of [[2, front], [0, back]] as const) {
                const d = ds[q]!;
                const [ya, yb] = [capAt(r, q), capAt(r + 1, q)];
                mf.quad([P(la, y1, d), P(lb, y1, d), P(lb, yb, d), P(la, ya, d)], [uvU(la, y1), uvU(lb, y1), uvU(lb, yb), uvU(la, ya)], 1, o);
            }
        }
        for (let q = 0; q < ds.length - 1; q++) {
            const [da, db] = [ds[q]!, ds[q + 1]!];
            for (const [r, s] of [[ls.length - 1, 1], [0, -1]] as const) {
                const l = ls[r]!;
                const [ya, yb] = [capAt(r, q), capAt(r, q + 1)];
                mf.quad([P(l, y1, da), P(l, y1, db), P(l, yb, db), P(l, ya, da)], [uvD(da, y1), uvD(db, y1), uvD(db, yb), uvD(da, ya)], 1, dirL.clone().multiplyScalar(s));
            }
        }
        const roof = (r: number, q: number): P3 => P(ls[r]!, capAt(r, q), ds[q]!);
        for (let r = 0; r < ls.length - 1; r++) {
            for (let q = 0; q < ds.length - 1; q++) {
                const c: [P3, P3, P3, P3] = [roof(r, q), roof(r + 1, q), roof(r + 1, q + 1), roof(r, q + 1)];
                // cut along the hip at the corners
                const t = [uvT(ls[r]!, ds[q]!), uvT(ls[r + 1]!, ds[q]!), uvT(ls[r + 1]!, ds[q + 1]!), uvT(ls[r]!, ds[q + 1]!)] as const;
                if ((r < 2) === (q === 0)) {
                    mf.tri(c[0], c[1], c[2], t[0], t[1], t[2], 0, up);
                    mf.tri(c[0], c[2], c[3], t[0], t[2], t[3], 0, up);
                } else {
                    mf.tri(c[0], c[1], c[3], t[0], t[1], t[3], 0, up);
                    mf.tri(c[1], c[2], c[3], t[1], t[2], t[3], 0, up);
                }
            }
        }
        const mid3 = P(lc, y1, dm);
        merlons.push({ from: first, to: mf.pos.length / 3, x: mid3[0], z: mid3[2] });
    }
    // a section to the drape (it bends with the ground); on a taller wall everything from the
    // top up — the merlons — holds its own size there (the top itself only rides up with it)
    const m = f.mesh(sec!, material, { ...level, keep: { from: y1 - 1e-5, anchor: y1 }, rough: { y0: all.min.y, H, from: y1 + hgt * 0.01, front: frontXZ }, foot: { to: yF + 1e-5, anchor: y0 }, thick: { half: thick }, merlons });
    if (!m) return;
    m.userData.wallProfile = { l0, l1, y0, y1, mid, footHalf: thick, topHalf: thick, alongX, hgt, walk: walkSpec, foot: { height: yF - y0, out } } satisfies WallProfile;
    parent.add(m);

    // the model's towers (not built): each with the rubble at its foot, one piece (they show,
    // hide and stand on the ground together: wallJoins, wallDrape)
    if (!spec.tower) for (const name of spec.towers) mergeInto(scene, name, (o) => o.name.startsWith(name) && o.name !== name);
}

/**
 * Merge the meshes `pick` chooses into the mesh `name` under `root` (same material: one draw).
 * Positions, normals and texture coordinates only, as floats.
 */
function mergeInto(root: Object3D, name: string, pick: (o: Object3D) => boolean): void {
    const target = root.getObjectByName(name) as Mesh | undefined;
    if (!target?.isMesh) return;
    const parts: Mesh[] = [];
    root.traverse((o) => {
        if ((o as Mesh).isMesh && o !== target && pick(o)) parts.push(o as Mesh);
    });
    if (parts.length === 0) return;
    root.updateMatrixWorld(true);
    const toTarget = new Matrix4().copy(target.matrixWorld).invert();
    const pos: number[] = [];
    const nrm: number[] = [];
    const uv: number[] = [];
    const v = new Vector3();
    const n = new Vector3();
    const nm = new Matrix3();
    for (const mesh of [target, ...parts]) {
        const g = mesh.geometry.index ? mesh.geometry.toNonIndexed() : mesh.geometry;
        if (!g.getAttribute('normal')) g.computeVertexNormals();
        const p = g.getAttribute('position');
        const no = g.getAttribute('normal');
        const t = g.getAttribute('uv');
        const m = mesh === target ? new Matrix4() : new Matrix4().multiplyMatrices(toTarget, mesh.matrixWorld);
        nm.getNormalMatrix(m);
        // a mirrored part (negative scale) turns its triangles inside out: wind them back
        const flip = m.determinant() < 0;
        for (let i = 0; i < p.count; i += 3) {
            for (const j of flip ? [i, i + 2, i + 1] : [i, i + 1, i + 2]) {
                v.fromBufferAttribute(p, j).applyMatrix4(m);
                n.fromBufferAttribute(no, j).applyMatrix3(nm).normalize();
                pos.push(v.x, v.y, v.z);
                nrm.push(n.x, n.y, n.z);
                uv.push(t ? t.getX(j) : 0, t ? t.getY(j) : 0);
            }
        }
    }
    const geo = new BufferGeometry();
    geo.setAttribute('position', new Float32BufferAttribute(pos, 3));
    geo.setAttribute('normal', new Float32BufferAttribute(nrm, 3));
    geo.setAttribute('uv', new Float32BufferAttribute(uv, 2));
    geo.computeBoundingBox();
    geo.computeBoundingSphere();
    target.geometry = geo;
    for (const part of parts) part.removeFromParent();
}

/**
 * Build the towers in place of the model's (each on its footprint, as high, under its name, the
 * rubble at its foot gone): a square tower on a sloped foot, its faces leaning in a hair, a stone
 * band stepped out on a sloped course under its crown, an unbroken parapet round the top and
 * arrow slits on its three outer faces — in the wall's stone. On a taller wall the crown keeps its size and the body shows more courses.
 */
function buildTowers(
    scene: Object3D,
    spec: WallBuildSpec,
    ts: TowerSpec,
    towers: Mesh[],
    boxes: Box3[],
    rubble: Mesh[],
    alongX: boolean,
    y0: number,
    H: number,
    front: [number, number],
): void {
    const P = (l: number, y: number, d: number): P3 => (alongX ? [l, y, d] : [d, y, l]);
    const dirL = alongX ? new Vector3(1, 0, 0) : new Vector3(0, 0, 1);
    const dirD = alongX ? new Vector3(0, 0, 1) : new Vector3(1, 0, 0);
    const up = new Vector3(0, 1, 0);
    const k = 1 / (spec.tile * H);
    const L = (v: Vector3) => (alongX ? v.x : v.z);
    const D = (v: Vector3) => (alongX ? v.z : v.x);
    const middle = boxes.length > 0 ? boxes.reduce((s, b) => s + (L(b.min) + L(b.max)) / 2, 0) / boxes.length : 0;
    for (const r of rubble) r.removeFromParent();
    towers.forEach((tower, ti) => {
        const b = boxes[ti]!;
        const cl = (L(b.min) + L(b.max)) / 2;
        const cd = (D(b.min) + D(b.max)) / 2;
        const hl = ((L(b.max) - L(b.min)) / 2) * ts.width;
        const hd = ((D(b.max) - D(b.min)) / 2) * (ts.depth ?? ts.width);
        const yTop = b.max.y + ts.raise * H;
        const outSide = Math.sign(cl - middle) || 1;
        const f = new FaceBuilder();
        f.weather = stoneWeather(y0, H);
        type Q = [[number, number], [number, number], [number, number], [number, number]];
        /** the four sides between a lower rectangle (half sizes aL, aD at yA) and an upper one */
        /** (`inward`: facing into the rectangle — a parapet's inner side) */
        const sides = (yA: number, aL: number, aD: number, yB: number, bL: number, bD: number, oL = cl, oD = cd, inward = false) => {
            const o = inward ? -1 : 1;
            for (const s of [1, -1]) {
                // the faces across the depth axis (u along the wall)
                const cD: [P3, P3, P3, P3] = [P(oL - aL, yA, oD + s * aD), P(oL + aL, yA, oD + s * aD), P(oL + bL, yB, oD + s * bD), P(oL - bL, yB, oD + s * bD)];
                const uD: Q = [[(oL - aL) * k * 0.5, yA * k], [(oL + aL) * k * 0.5, yA * k], [(oL + bL) * k * 0.5, yB * k], [(oL - bL) * k * 0.5, yB * k]];
                f.quad(cD, uD, 1, dirD.clone().multiplyScalar(s * o));
                // the faces across the wall's axis (u along the depth)
                const cL: [P3, P3, P3, P3] = [P(oL + s * aL, yA, oD - aD), P(oL + s * aL, yA, oD + aD), P(oL + s * bL, yB, oD + bD), P(oL + s * bL, yB, oD - bD)];
                const uL: Q = [[(oD - aD) * k * 0.5, yA * k], [(oD + aD) * k * 0.5, yA * k], [(oD + bD) * k * 0.5, yB * k], [(oD - bD) * k * 0.5, yB * k]];
                f.quad(cL, uL, 1, dirL.clone().multiplyScalar(s * o));
            }
        };
        /** a level face at y: the ring between an inner and an outer rectangle (inner 0: all of it) */
        const ring = (y: number, iL: number, iD: number, oL_: number, oD_: number, oL = cl, oD = cd) => {
            const t = (l: number, d: number): [number, number] => [l * k * 0.5, d * k];
            if (iL <= 0 || iD <= 0) {
                f.quad([P(oL - oL_, y, oD - oD_), P(oL + oL_, y, oD - oD_), P(oL + oL_, y, oD + oD_), P(oL - oL_, y, oD + oD_)], [t(oL - oL_, oD - oD_), t(oL + oL_, oD - oD_), t(oL + oL_, oD + oD_), t(oL - oL_, oD + oD_)], 0, up);
                return;
            }
            const c = (sl: number, sd: number, hl_: number, hd_: number) => [oL + sl * hl_, oD + sd * hd_] as const;
            const corners = [
                [-1, -1],
                [1, -1],
                [1, 1],
                [-1, 1],
            ] as const;
            for (let i = 0; i < 4; i++) {
                const [sa, da] = corners[i]!;
                const [sb, db] = corners[(i + 1) % 4]!;
                const pts = [c(sa, da, oL_, oD_), c(sb, db, oL_, oD_), c(sb, db, iL, iD), c(sa, da, iL, iD)];
                f.quad(pts.map(([l, d]) => P(l, y, d)) as [P3, P3, P3, P3], pts.map(([l, d]) => t(l, d)) as Q, 0, up);
            }
        };
        const po = spec.foot.out * H;
        const yP = y0 + spec.foot.height * H;
        const band = ts.band * H;
        const ov = ts.overhang * H;
        const mh = ts.merlonHeight * H;
        const th = ts.merlonThick * H;
        const yB2 = yTop - mh;
        const yC = yB2 - band;
        const yCb = yC - band * 0.9;
        const lean = 0.97;
        // the body flat and in few pieces, the crown cut finer (it is uneven: wallDrape)
        f.rows = { k, segLen: Infinity, ys: [y0 + H * 0.08, y0 + H * 0.2, y0 + H * 0.5] };
        // the sloped foot (not toward the other tower: the wall or a gate's doors are there), the body (leaning in a hair), the sloped course, the band, its top
        {
            const la = cl - hl - (outSide < 0 ? po : 0);
            const lb = cl + hl + (outSide > 0 ? po : 0);
            const uv = (across: number, y: number): [number, number] => [across * k * 0.5, y * k];
            for (const s of [1, -1]) {
                const [d0, d1] = [cd + s * (hd + po), cd + s * hd];
                f.quad([P(la, y0, d0), P(lb, y0, d0), P(cl + hl, yP, d1), P(cl - hl, yP, d1)], [uv(la, y0), uv(lb, y0), uv(cl + hl, yP), uv(cl - hl, yP)], 1, dirD.clone().multiplyScalar(s));
                const l = s > 0 ? lb : la;
                f.quad([P(l, y0, cd - hd - po), P(l, y0, cd + hd + po), P(cl + s * hl, yP, cd + hd), P(cl + s * hl, yP, cd - hd)], [uv(cd - hd - po, y0), uv(cd + hd + po, y0), uv(cd + hd, yP), uv(cd - hd, yP)], 1, dirL.clone().multiplyScalar(s));
            }
        }
        sides(yP, hl, hd, yCb, hl * lean, hd * lean);
        const sL = hl * lean + ov;
        const sD = hd * lean + ov;
        f.rows = { k, segLen: H * 0.15, ys: [] };
        sides(yCb, hl * lean, hd * lean, yC, sL, sD);
        sides(yC, sL, sD, yB2, sL, sD);
        if (mh > 0) ring(yB2, 0, 0, sL, sD);
        else {
            // no parapet: a low hipped top like the wall's merlons (as steep) — cut as fine as the
            // band under it, so its uneven edge stays closed
            const short = Math.min(sL, sD);
            const nl = Math.max(1, Math.ceil((2 * sL) / f.rows.segLen));
            const nd = Math.max(1, Math.ceil((2 * sD) / f.rows.segLen));
            const roof = (r: number, q: number): { p: P3; t: [number, number] } => {
                const l = -sL + (2 * sL * r) / nl;
                const d = -sD + (2 * sD * q) / nd;
                const in_ = Math.min(1, Math.min(sL - Math.abs(l), sD - Math.abs(d)) / short);
                return { p: P(cl + l, yB2 + short * 0.16 * in_, cd + d), t: [(cl + l) * k * 0.5, (cd + d) * k] };
            };
            for (let r = 0; r < nl; r++) {
                for (let q = 0; q < nd; q++) {
                    const [a, b, c, e] = [roof(r, q), roof(r + 1, q), roof(r + 1, q + 1), roof(r, q + 1)];
                    if (r < nl / 2 === q < nd / 2) {
                        f.tri(a.p, b.p, c.p, a.t, b.t, c.t, 0, up);
                        f.tri(a.p, c.p, e.p, a.t, c.t, e.t, 0, up);
                    } else {
                        f.tri(a.p, b.p, e.p, a.t, b.t, e.t, 0, up);
                        f.tri(b.p, c.p, e.p, b.t, c.t, e.t, 0, up);
                    }
                }
            }
        }
        // a parapet all round the top, unbroken: its outer face runs on from the band, its inner
        // face looks onto the tower's roof (none at height 0: a flat top)
        if (mh > 0) {
            sides(yB2, sL, sD, yTop, sL, sD);
            sides(yB2, sL - th, sD - th, yTop, sL - th, sD - th, cl, cd, true);
            ring(yTop, sL - th, sD - th, sL, sD);
        }
        // arrow slits, dark, a hair off the faces: front, back and the outer end
        const sw = ts.slit.width * H;
        const sh = ts.slit.height * H;
        const sy = y0 + ts.slit.at * (yTop - y0);
        const faceHalf = (half: number, y: number) => half * (1 + (lean - 1) * ((y - yP) / (yCb - yP))) + H * 0.004;
        f.color = [0.07, 0.065, 0.06];
        const slitUv: Q = [[0, 0], [0, 0], [0, 0], [0, 0]];
        for (const s of [1, -1]) {
            const ya = sy - sh / 2;
            const yb = sy + sh / 2;
            f.quad([P(cl - sw / 2, ya, cd + s * faceHalf(hd, ya)), P(cl + sw / 2, ya, cd + s * faceHalf(hd, ya)), P(cl + sw / 2, yb, cd + s * faceHalf(hd, yb)), P(cl - sw / 2, yb, cd + s * faceHalf(hd, yb))], slitUv, 0, dirD.clone().multiplyScalar(s));
        }
        {
            const ya = sy - sh / 2;
            const yb = sy + sh / 2;
            const s = outSide;
            f.quad([P(cl + s * faceHalf(hl, ya), ya, cd - sw / 2), P(cl + s * faceHalf(hl, ya), ya, cd + sw / 2), P(cl + s * faceHalf(hl, yb), yb, cd + sw / 2), P(cl + s * faceHalf(hl, yb), yb, cd - sw / 2)], slitUv, 0, dirL.clone().multiplyScalar(s));
        }
        f.color = [1, 1, 1];
        const material = wallStoneMaterial();
        // standing on the ground as one piece (wallDrape); on a taller wall its crown keeps its size
        const m = f.mesh(tower.name, material, { sy1: 1, k, keep: { from: yCb - 1e-6, anchor: yCb }, rough: { y0, H, from: yC + band * 0.1, front }, foot: { to: yP + 1e-5, anchor: y0 }, ...(spec.gate ? {} : { rise: WALL_CROWN * H }) });
        if (!m) return;
        tower.removeFromParent();
        scene.add(m);
    });
}

/** a wall's top, × the model's height (its towers'): as UnitType.wall.crown */
const WALL_CROWN = 0.8;

/** where the wood texture's boards meet, across it (textures/wall/wood-albedo.webp: five boards) */
export const WOOD_BOARDS = [0, 0.201, 0.4, 0.601, 0.802, 1] as const;

/**
 * Put the model's wooden parts (material name starting `prefix`) in the walkway's timber: each
 * part (a plank, a brace) gets one board of the texture across it, the grain along its longer
 * side on every face, from its own spot along it, in its own shade (vertex colours).
 */
function retimber(scene: Object3D, prefix: string): void {
    const wood = wallWoodMaterial();
    wood.vertexColors = true;
    let seed = 5;
    const rnd = () => {
        seed = (seed * 9301 + 49297) % 233280;
        return seed / 233280;
    };
    const parts: Mesh[] = [];
    scene.traverse((o) => {
        const mesh = o as Mesh;
        if (!mesh.isMesh || Array.isArray(mesh.material)) return;
        if (mesh.material.name.startsWith(prefix)) parts.push(mesh);
    });
    for (const mesh of parts) {
        const g = mesh.geometry.clone();
        const pos = g.getAttribute('position');
        let nrm = g.getAttribute('normal');
        if (!nrm) {
            g.computeVertexNormals();
            nrm = g.getAttribute('normal');
        }
        g.computeBoundingBox();
        const size = g.boundingBox!.getSize(new Vector3());
        const min = g.boundingBox!.min;
        const ext = [size.x, size.y, size.z];
        const lo = [min.x, min.y, min.z];
        const board = Math.min(WOOD_BOARDS.length - 2, Math.floor(rnd() * (WOOD_BOARDS.length - 1)));
        const b0 = WOOD_BOARDS[board]!;
        const bw = WOOD_BOARDS[board + 1]! - b0;
        const vOff = rnd() * 4;
        const shade = 0.68 + 0.32 * rnd();
        const uv = new Float32Array(pos.count * 2);
        const col = new Float32Array(pos.count * 3);
        for (let i = 0; i < pos.count; i++) {
            const p = [pos.getX(i), pos.getY(i), pos.getZ(i)];
            const n = [Math.abs(nrm.getX(i)), Math.abs(nrm.getY(i)), Math.abs(nrm.getZ(i))];
            // the face's own two axes (off its normal): the grain along the longer, the board across the other
            const facing = n[0]! >= n[1]! && n[0]! >= n[2]! ? 0 : n[1]! >= n[2]! ? 1 : 2;
            const axes = [0, 1, 2].filter((a) => a !== facing);
            const [along, acrossAx] = ext[axes[0]!]! >= ext[axes[1]!]! ? [axes[0]!, axes[1]!] : [axes[1]!, axes[0]!];
            const x = ext[acrossAx]! > 1e-9 ? (p[acrossAx]! - lo[acrossAx]!) / ext[acrossAx]! : 0.5;
            // as long along the grain as the texture's boards are (five times their width)
            const wAcross = Math.max(1e-6, Math.min(ext[axes[0]!]!, ext[axes[1]!]!, ext[acrossAx]!));
            uv[i * 2] = b0 + bw * (0.06 + 0.88 * x);
            uv[i * 2 + 1] = vOff + (p[along]! - lo[along]!) / (wAcross * 5);
            col[i * 3] = shade;
            col[i * 3 + 1] = shade * 0.97;
            col[i * 3 + 2] = shade * 0.93;
        }
        g.setAttribute('uv', new Float32BufferAttribute(uv, 2));
        g.setAttribute('color', new Float32BufferAttribute(col, 3));
        mesh.geometry = g;
        mesh.material = wood;
    }
}