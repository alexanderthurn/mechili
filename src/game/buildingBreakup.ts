/**
 * A building coming down in pieces: its model is split into chunks, each falls on its own and they
 * come to rest on a heap. Render-only (the sim has razed it at once); from a seed, so it looks the
 * same on every machine and again after a pause.
 *
 * The wreck is one skinned mesh, a bone per chunk, in the place of the model's own meshes until the
 * next round. Its material is the building's, so holes, soot and snow stay on the pieces (they are
 * looked up where the piece was on the whole building — see vBDAt in buildingDamage.ts).
 */
import {
    Bone, Box3, BufferAttribute, DoubleSide, Matrix4, Mesh, MeshStandardMaterial, Quaternion, Skeleton, SkinnedMesh, Vector3,
    type BufferGeometry, type Camera, type Group, type Scene, type WebGLRenderer,
} from 'three';
import { damageSide } from './buildingDamage';
import { preserveBuildingSnow } from './buildingSnow';
import { worldHeightAt } from './map';

/** into how many pieces a model breaks */
const CHUNKS = 60;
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

/** where a piece hits the ground or dust bursts out, `size` = how big (set by the game, null: no dust) */
let dust: ((x: number, y: number, z: number, size: number) => void) | null = null;
export function setBreakupDust(fn: typeof dust): void {
    dust = fn;
}

interface Split {
    geometry: BufferGeometry;
    /** each chunk's box in the geometry's space */
    boxes: Box3[];
}
const splits = new WeakMap<BufferGeometry, Split>();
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

/** The model's triangles sorted into chunks round evenly spread points. */
function splitOf(source: BufferGeometry): Split {
    const known = splits.get(source);
    if (known) return known;
    const geometry = source.index ? source.toNonIndexed() : source.clone();
    const pos = geometry.getAttribute('position');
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
    const n = Math.min(CHUNKS, tris);
    let next = 0;
    for (let c = 0; c < n; c++) {
        const x = mid[next * 3]!, y = mid[next * 3 + 1]!, z = mid[next * 3 + 2]!;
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
    const boxes = Array.from({ length: n }, () => new Box3());
    const bone = new Uint16Array(pos.count * 4);
    const weight = new Float32Array(pos.count * 4);
    const v = new Vector3();
    for (let i = 0; i < tris * 3; i++) {
        const c = chunk[Math.floor(i / 3)]!;
        bone[i * 4] = c;
        weight[i * 4] = 1;
        boxes[c]!.expandByPoint(v.fromBufferAttribute(pos, i));
    }
    geometry.setAttribute('skinIndex', new BufferAttribute(bone, 4));
    geometry.setAttribute('skinWeight', new BufferAttribute(weight, 4));
    const split = { geometry, boxes };
    splits.set(source, split);
    return split;
}

/** the building's material, seen from behind too (the pieces are shells) */
function wreckMaterialOf(src: MeshStandardMaterial): MeshStandardMaterial {
    let m = wreckMaterials.get(src);
    if (!m) {
        m = src.clone();
        m.side = DoubleSide;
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

function makeWreck(src: Mesh<BufferGeometry, MeshStandardMaterial>): { wreck: SkinnedMesh; bones: Bone[]; centres: Vector3[]; halves: Vector3[] } {
    const { geometry, boxes } = splitOf(src.geometry);
    const wreck = new SkinnedMesh(geometry, wreckMaterialOf(src.material));
    wreck.position.copy(src.position);
    wreck.quaternion.copy(src.quaternion);
    wreck.scale.copy(src.scale);
    wreck.castShadow = src.castShadow;
    wreck.receiveShadow = src.receiveShadow;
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
    return { wreck, bones, centres, halves };
}

interface Chunk {
    bone: Bone;
    home: Vector3;
    half: Vector3;
    size: number;
    at: Vector3;
    v: Vector3;
    q: Quaternion;
    /** turning, rad / s about each world axis */
    w: Vector3;
    release: number;
    stump: boolean;
    rest: boolean;
    hit: boolean;
}

const _c = new Vector3();
const _dq = new Quaternion();
const _one = new Vector3(1, 1, 1);
const _box = new Box3();

export class BuildingBreakup {
    private readonly wrecks: SkinnedMesh[] = [];
    private readonly hidden: Mesh[] = [];
    private readonly chunks: Chunk[] = [];
    private readonly heap = new Map<string, number>();
    private clock = 0;
    private readonly cx: number;
    private readonly cz: number;
    private readonly footY: number;
    private readonly height: number;

    private constructor(root: Group, whole: Mesh<BufferGeometry, MeshStandardMaterial>[], seed: number) {
        const rng = rngOf(seed);
        const all = new Box3();
        for (const src of whole) {
            const { wreck, bones, centres, halves } = makeWreck(src);
            src.parent!.add(wreck);
            src.visible = false;
            this.hidden.push(src);
            this.wrecks.push(wreck);
            bones.forEach((bone, i) => {
                const home = centres[i]!;
                const half = halves[i]!;
                all.union(_box.setFromCenterAndSize(home, _c.copy(half).multiplyScalar(2)));
                this.chunks.push({
                    bone, home, half, size: half.length(), at: home.clone(), v: new Vector3(), q: new Quaternion(), w: new Vector3(),
                    release: 0, stump: false, rest: false, hit: false,
                });
            });
        }
        const mid = all.getCenter(new Vector3());
        this.cx = mid.x;
        this.cz = mid.z;
        this.footY = worldHeightAt(this.cx, this.cz);
        this.height = Math.max(1, all.max.y - this.footY);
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
                const out = 0.6 + rng() * 3 + Math.max(0, facing) * 1.5;
                c.v.set((dx / d) * out, rng() * 1.2, (dz / d) * out);
                c.w.set((rng() - 0.5) * 2.4 + (dz / d) * 0.8, (rng() - 0.5) * 1.5, (rng() - 0.5) * 2.4 - (dx / d) * 0.8);
            }
        }
        root.userData.breakup = this;
    }

    /** Null: nothing here breaks into pieces (then the old squash does it). */
    static begin(root: Group, seed: number): BuildingBreakup | null {
        const whole: Mesh<BufferGeometry, MeshStandardMaterial>[] = [];
        root.traverse((o) => {
            if (isWhole(o)) whole.push(o);
        });
        return whole.length > 0 ? new BuildingBreakup(root, whole, seed) : null;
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
        turn(c, STEP);
        if (c.stump) {
            if (this.clock > c.release + 0.33) c.rest = true;
            return;
        }
        c.v.y -= GRAVITY * STEP;
        c.at.addScaledVector(c.v, STEP);
        const kx = Math.floor(c.at.x / HEAP_CELL);
        const kz = Math.floor(c.at.z / HEAP_CELL);
        const floor = worldHeightAt(c.at.x, c.at.z) + (this.heap.get(`${kx},${kz}`) ?? 0);
        // its lowest corner, sunk in a little: a ragged piece digs into the rubble
        const under = lowest(c) * 0.45;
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
            return;
        }
        c.rest = true;
        for (let ix = -1; ix <= 1; ix++) {
            for (let iz = -1; iz <= 1; iz++) {
                const key = `${kx + ix},${kz + iz}`;
                const share = ix === 0 && iz === 0 ? 0.3 : ix === 0 || iz === 0 ? 0.1 : 0.04;
                this.heap.set(key, Math.min(this.height * HEAP_MAX, (this.heap.get(key) ?? 0) + Math.min(1.1, c.size * share)));
            }
        }
    }

    /** the building stands again: its own meshes back, the pieces gone (geometry and material are kept for the next time) */
    dispose(): void {
        for (const w of this.wrecks) {
            w.removeFromParent();
            w.skeleton.dispose();
        }
        for (const m of this.hidden) m.visible = true;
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

/** Split and compile ahead of time, at a battle's start: the collapse itself must not stutter. */
export function warmBuildingBreakup(roots: Iterable<Group>, renderer: WebGLRenderer, camera: Camera, scene: Scene): void {
    for (const root of roots) {
        root.traverse((o) => {
            if (!isWhole(o) || o.userData.breakupWarm === o.material) return;
            o.userData.breakupWarm = o.material;
            const { wreck } = makeWreck(o);
            void renderer.compileAsync(wreck, camera, scene).finally(() => wreck.skeleton.dispose());
        });
    }
}
