import {
    AnimationMixer,
    DataTexture,
    DynamicDrawUsage,
    FloatType,
    InstancedBufferAttribute,
    Matrix4,
    Object3D,
    Quaternion,
    Vector3,
    MeshDepthMaterial,
    MeshNormalMaterial,
    NoBlending,
    MeshStandardMaterial,
    NearestFilter,
    RGBADepthPacking,
    RGBAFormat,
    type AnimationClip,
    type Bone,
    type BufferGeometry,
    type Group,
    type InstancedMesh,
    type Material,
    type SkinnedMesh,
} from 'three';
import { computeCrowWingRate, type CrowWingRateInput } from './crowWingFlap';
import { MAX_GAIT_RATIO } from './gait';
import type { ModelAnimation } from './unitAnimated';

/**
 * GPU skinning for instanced packs. Every clip of a rigged GLB is sampled at
 * load into one float texture of bone matrices (rows = frames, 4 texels per
 * bone), already folded into the normalized model space. Each instance carries
 * which clip it plays and from when; the vertex shader blends the frames, so a
 * whole pack of crows animates in one draw call and the CPU only writes a few
 * floats when a unit changes what it is doing.
 *
 * Render-only: nothing here feeds the deterministic sim.
 */

export type SkinRole = 'walk' | 'idle' | 'fly' | 'fire' | 'fireWalk' | 'heal' | 'death';
const ROLES: readonly SkinRole[] = ['walk', 'idle', 'fly', 'fire', 'fireWalk', 'heal', 'death'];
type LoopRole = 'walk' | 'idle' | 'fly';

/** Bake resolution — clips are linearly interpolated between frames. */
const BAKE_FPS = 30;
/** short clips (a bat's 0.2 s wingbeat) bake denser: at least this many frames, at most 120 fps */
const MIN_CLIP_FRAMES = 24;
const MAX_BAKE_FPS = 120;
/** Seconds to cross-fade from the previous clip into the next. */
const FADE_SECONDS = 0.2;
/** Ground units drop from walk to idle only after standing this long. */
const STAND_AFTER_SECONDS = 0.25;
/** `row * ROW_PACK + frames` packs a clip's texture row and length into one float. */
const ROW_PACK = 1024;

interface BakedClip {
    row: number;
    frames: number;
    /** authored seconds */
    duration: number;
    loop: boolean;
    /** authored playback speed from the model data */
    speed: number;
    /** the source clip — the showcase viewer plays it on a plain mixer */
    clip: AnimationClip;
    /** frames per authored second in the texture (BAKE_FPS, more for short clips) */
    fps: number;
}

export interface InstancedSkinData {
    texture: DataTexture;
    clips: Partial<Record<SkinRole, BakedClip>>;
    /** where the death clip lays the body, holder XZ (rest forward −Z) — see ModelAnimation.death */
    deathFallLocal: { x: number; z: number };
    /** turn the body so the fall follows the killing blow (ModelAnimation.death.turn, default true) */
    deathTurn: boolean;
    /** game seconds from the fire clip's start to its blow (hitAt / speed); 0 = start on the shot */
    fireLead: number;
    /** bone count (texture width / 4) */
    bones: number;
    /** bind-pose skinned geometry — the CPU picks bones under arrow hits from it */
    geometry: BufferGeometry;
    /** AttackNode riding a bone: which bone, and the point in bind (geometry) space — live beam starts */
    attack?: { bone: number; point: Vector3 };
    /** ModelSpec.beamBones: live beams start midway between these joints instead of at `attack` */
    beamJoints?: { bone: number; point: Vector3 }[];
    /** chimneys: nodes named `Smoke…` riding a bone (the bull's pipes) — smoke puffs from there (ForgeFx) */
    smokes?: { bone: number; point: Vector3 }[];
    /** ModelSpec.goreBone: where an impaled kill rides — that bone and its tip in bind space */
    gore?: { bone: number; points: Vector3[] };
    /** ModelSpec.clutchBones: the claws a carried kill hangs from — each bone and its sole in bind space */
    clutch?: { bone: number; point: Vector3 }[];
    /**
     * A turret turned per instance on top of the clips (ModelSpec.turret, a vehicle's): its bones
     * as a bit mask, the bone it turns about, and that bone's joint in bind (geometry) space.
     */
    turret?: { bone: number; mask: number; pivot: Vector3 };
    /**
     * Two loads, one shown per instance (ModelSpec.altLoad, the catapult's ball or its grapeshot):
     * the bones of each as a bit mask; an instance with the alt flag hides `base`, without it `alt`.
     */
    alt?: { base: number; alt: number };
    /** hoofprint feet: the sole of each named bone's geometry, in bind space (ModelSpec.hoofprints) */
    feet?: { bone: number; point: Vector3 }[];
    /** normalized root units per GLB (bind) unit — converts a foot's height back to GLB units */
    rootPerModel?: number;
    /** ground one walk loop covers, in normalized root units (ModelAnimation.walk.stride) */
    walkStride?: number;
    /**
     * Per vertex: 1 where it belongs to a core (thick) bone — torso, abdomen, a horse's
     * barrel — 0 on legs, arms and tips. Ballista bolts only stick there (see
     * {@link measureCoreVertices}). Absent when the mesh gives no clear body.
     */
    coreVertex?: Uint8Array;
}

/** One shared clock for every skinned pool — advanced with sim-scaled dt. */
const skinTime = { value: 0 };

/**
 * Advance the skin clock and re-pose stuck-arrow bone followers. Runs every
 * phase (packs idle in deployment too) — before stuck bolts sync, like mixers.
 */
export function updateInstancedSkins(dtSeconds: number): void {
    if (dtSeconds > 0) skinTime.value += dtSeconds;
    updateInstancedSkinBones();
}

/** a core bone is at least this thick, as a share of the thickest bone */
const CORE_THICKNESS = 0.4;
/** bones covering less than this share of the surface don't count (eyes, a claw tip) */
const CORE_MIN_AREA = 0.02;

/**
 * Which vertices make the body — the thick parts the big bolts stick in. Each
 * triangle goes to its vertices' dominant bone, weighted by its area (so a densely
 * modelled face counts no more than a smooth back). Per bone, the spread of that
 * surface along its principal axes gives its shape: a leg is long and thin, a torso
 * thick across. A bone is core when its cross-section (the middle axis) is at least
 * {@link CORE_THICKNESS} of the thickest one's. Bind pose, once at load.
 */
function measureCoreVertices(geometry: BufferGeometry): Uint8Array | undefined {
    const pos = geometry.getAttribute('position');
    const idx = geometry.getAttribute('skinIndex');
    const wts = geometry.getAttribute('skinWeight');
    if (!pos || !idx || !wts) return undefined;
    const top = (i: number): number => {
        let k = 0;
        for (let j = 1; j < 4; j++) if (wts.getComponent(i, j) > wts.getComponent(i, k)) k = j;
        return idx.getComponent(i, k);
    };
    const index = geometry.getIndex();
    const tris = index ? index.count / 3 : pos.count / 3;
    const vert = (t: number, c: number) => (index ? index.getX(t * 3 + c) : t * 3 + c);
    // per bone: area, area-weighted sum and second moments of its triangles' centroids
    type Acc = { w: number; s: number[]; m: number[] };
    const acc = new Map<number, Acc>();
    const a = new Vector3();
    const b = new Vector3();
    const c = new Vector3();
    let total = 0;
    for (let t = 0; t < tris; t++) {
        const i0 = vert(t, 0);
        const i1 = vert(t, 1);
        const i2 = vert(t, 2);
        a.fromBufferAttribute(pos, i0);
        b.fromBufferAttribute(pos, i1);
        c.fromBufferAttribute(pos, i2);
        const area = b.clone().sub(a).cross(c.clone().sub(a)).length() / 2;
        if (!(area > 0)) continue;
        // the triangle's bone: its vertices' dominant bones, by vote (first one on a tie)
        const t0 = top(i0);
        const t1 = top(i1);
        const t2 = top(i2);
        const bone = t1 === t2 ? t1 : t0;
        const x = (a.x + b.x + c.x) / 3;
        const y = (a.y + b.y + c.y) / 3;
        const z = (a.z + b.z + c.z) / 3;
        let e = acc.get(bone);
        if (!e) acc.set(bone, (e = { w: 0, s: [0, 0, 0], m: [0, 0, 0, 0, 0, 0] }));
        e.w += area;
        e.s[0]! += x * area;
        e.s[1]! += y * area;
        e.s[2]! += z * area;
        e.m[0]! += x * x * area;
        e.m[1]! += y * y * area;
        e.m[2]! += z * z * area;
        e.m[3]! += x * y * area;
        e.m[4]! += x * z * area;
        e.m[5]! += y * z * area;
        total += area;
    }
    if (total <= 0) return undefined;
    const thickness = new Map<number, number>();
    for (const [bone, e] of acc) {
        if (e.w < total * CORE_MIN_AREA) continue;
        const mx = e.s[0]! / e.w;
        const my = e.s[1]! / e.w;
        const mz = e.s[2]! / e.w;
        const cov = [
            e.m[0]! / e.w - mx * mx,
            e.m[3]! / e.w - mx * my,
            e.m[4]! / e.w - mx * mz,
            e.m[1]! / e.w - my * my,
            e.m[5]! / e.w - my * mz,
            e.m[2]! / e.w - mz * mz,
        ];
        const eig = symmetricEigenvalues3(cov).sort((p, q) => q - p);
        thickness.set(bone, Math.sqrt(Math.max(0, eig[1]!)));
    }
    let thickest = 0;
    for (const v of thickness.values()) thickest = Math.max(thickest, v);
    if (thickest <= 0) return undefined;
    const core = new Set<number>();
    for (const [bone, v] of thickness) if (v >= thickest * CORE_THICKNESS) core.add(bone);
    const out = new Uint8Array(pos.count);
    for (let i = 0; i < pos.count; i++) out[i] = core.has(top(i)) ? 1 : 0;
    return out;
}

/** the body vertices when the model names its body bones (ModelSpec.stickBones) */
function namedCoreVertices(geometry: BufferGeometry, bones: readonly number[]): Uint8Array | undefined {
    const pos = geometry.getAttribute('position');
    const idx = geometry.getAttribute('skinIndex');
    const wts = geometry.getAttribute('skinWeight');
    const core = new Set(bones.filter((b) => b >= 0));
    if (!pos || !idx || !wts || core.size === 0) return undefined;
    const out = new Uint8Array(pos.count);
    for (let i = 0; i < pos.count; i++) {
        let k = 0;
        for (let j = 1; j < 4; j++) if (wts.getComponent(i, j) > wts.getComponent(i, k)) k = j;
        out[i] = core.has(idx.getComponent(i, k)) ? 1 : 0;
    }
    return out;
}

/**
 * Eigenvalues of a symmetric 3×3 matrix given as [xx, xy, xz, yy, yz, zz]
 * (cyclic Jacobi rotations — a handful of sweeps settle it).
 */
function symmetricEigenvalues3(m: readonly number[]): number[] {
    const A = [
        [m[0]!, m[1]!, m[2]!],
        [m[1]!, m[3]!, m[4]!],
        [m[2]!, m[4]!, m[5]!],
    ];
    for (let sweep = 0; sweep < 12; sweep++) {
        let off = 0;
        for (let p = 0; p < 2; p++) for (let q = p + 1; q < 3; q++) off += A[p]![q]! * A[p]![q]!;
        if (off < 1e-18) break;
        for (let p = 0; p < 2; p++) {
            for (let q = p + 1; q < 3; q++) {
                const apq = A[p]![q]!;
                if (Math.abs(apq) < 1e-20) continue;
                const theta = (A[q]![q]! - A[p]![p]!) / (2 * apq);
                const t = Math.sign(theta || 1) / (Math.abs(theta) + Math.sqrt(theta * theta + 1));
                const cs = 1 / Math.sqrt(t * t + 1);
                const sn = t * cs;
                for (let k = 0; k < 3; k++) {
                    const akp = A[k]![p]!;
                    const akq = A[k]![q]!;
                    A[k]![p] = cs * akp - sn * akq;
                    A[k]![q] = sn * akp + cs * akq;
                }
                for (let k = 0; k < 3; k++) {
                    const apk = A[p]![k]!;
                    const aqk = A[q]![k]!;
                    A[p]![k] = cs * apk - sn * aqk;
                    A[q]![k] = sn * apk + cs * aqk;
                }
            }
        }
    }
    return [A[0]![0]!, A[1]![1]!, A[2]![2]!];
}

function pickClip(clips: readonly AnimationClip[], name: string | number): AnimationClip | null {
    if (typeof name === 'number') return clips[name] ?? null;
    const lower = name.toLowerCase();
    return clips.find((c) => c.name.toLowerCase() === lower) ?? clips.find((c) => c.name.toLowerCase().includes(lower)) ?? null;
}

/**
 * Sample every clip role of `anim` on the normalized template `root` into a
 * bone-matrix texture. Returns the skinned mesh's geometry + material for the
 * instance pools, or null when the GLB has no skinned mesh.
 */
export function bakeInstancedSkin(
    root: Group,
    clips: readonly AnimationClip[],
    anim: ModelAnimation,
    feetSpec?: { bones: readonly string[]; track?: boolean },
    /** the body bones by name (ModelSpec.stickBones); absent = measured */
    stickBones?: readonly string[],
    /** ModelSpec.turret: bones turned per instance about the first one's joint */
    turretSpec?: { bones: readonly string[] },
    /** ModelSpec.beamBones: live beams start midway between these joints */
    beamBones?: readonly string[],
    /** ModelSpec.altLoad: two sets of bones, one shown per instance */
    altSpec?: { base: readonly string[]; alt: readonly string[] },
    /** ModelSpec.goreBone: impaled kills ride the foremost tip of this bone's geometry */
    goreBone?: string,
    /** ModelSpec.clutchBones: carried kills hang from the soles of these bones */
    clutchBones?: readonly string[],
): { geometry: BufferGeometry; material: MeshStandardMaterial; skin: InstancedSkinData } | null {
    let sm: SkinnedMesh | undefined;
    root.traverse((o) => {
        if (!sm && (o as SkinnedMesh).isSkinnedMesh) sm = o as SkinnedMesh;
    });
    if (!sm) return null;
    const mesh = sm;
    const material = (Array.isArray(mesh.material) ? mesh.material[0] : mesh.material) as MeshStandardMaterial;
    const bones = mesh.skeleton.bones.length;

    const plan: { role: SkinRole; clip: AnimationClip; speed: number; frames: number }[] = [];
    for (const role of ROLES) {
        const spec = anim[role];
        if (!spec) continue;
        const clip = typeof spec.clip === 'number' || typeof spec.clip === 'string' ? pickClip(clips, spec.clip) : null;
        if (!clip) {
            console.warn(`[instancedSkin] no clip '${String(spec.clip)}' for ${role}`);
            continue;
        }
        const fps = Math.min(MAX_BAKE_FPS, Math.max(BAKE_FPS, (MIN_CLIP_FRAMES - 1) / Math.max(clip.duration, 1e-3)));
        plan.push({ role, clip, speed: spec.speed ?? 1, frames: Math.max(2, Math.round(clip.duration * fps) + 1) });
    }
    const rows = plan.reduce((n, p) => n + p.frames, 0);
    const width = bones * 4;
    const data = new Float32Array(width * Math.max(rows, 1) * 4);

    root.updateMatrixWorld(true);
    const rootInv = new Matrix4().copy(root.matrixWorld).invert();
    // bind-space vertex → normalized root space, per bone:
    // rootInv · meshWorld · bindMatrixInverse · boneWorld · boneInverse · bindMatrix
    const pre = new Matrix4();
    const m = new Matrix4();
    const mixer = new AnimationMixer(root);
    const out: InstancedSkinData = {
        texture: null!,
        clips: {},
        deathFallLocal: anim.death?.fallLocal ?? { x: 0, z: -1 },
        deathTurn: anim.death?.turn !== false,
        fireLead: anim.fire?.hitAt ? anim.fire.hitAt / (anim.fire.speed ?? 1) : 0,
        bones,
        geometry: mesh.geometry,
    };
    let row = 0;
    for (const p of plan) {
        const action = mixer.clipAction(p.clip);
        action.play();
        action.paused = true;
        for (let f = 0; f < p.frames; f++) {
            action.time = Math.min((f / (p.frames - 1)) * p.clip.duration, p.clip.duration);
            mixer.update(0);
            root.updateMatrixWorld(true);
            pre.multiplyMatrices(rootInv, mesh.matrixWorld).multiply(mesh.bindMatrixInverse);
            for (let b = 0; b < bones; b++) {
                const bone = mesh.skeleton.bones[b]!;
                m.multiplyMatrices(pre, bone.matrixWorld)
                    .multiply(mesh.skeleton.boneInverses[b]!)
                    .multiply(mesh.bindMatrix);
                data.set(m.elements, ((row + f) * width + b * 4) * 4);
            }
        }
        action.stop();
        out.clips[p.role] = {
            row,
            frames: p.frames,
            duration: p.clip.duration,
            loop: p.role === 'walk' || p.role === 'idle' || p.role === 'fly',
            speed: p.speed,
            clip: p.clip,
            fps: (p.frames - 1) / Math.max(p.clip.duration, 1e-6),
        };
        row += p.frames;
    }
    mixer.stopAllAction();
    mixer.uncacheRoot(root);
    mesh.skeleton.pose();
    root.updateMatrixWorld(true);
    // the full rest-pose skin transform (bind vertex → root): the normalize scale can sit in
    // the bind matrix or in the bones, so measure the whole chain
    pre.multiplyMatrices(rootInv, mesh.matrixWorld).multiply(mesh.bindMatrixInverse);
    m.multiplyMatrices(pre, mesh.skeleton.bones[0]!.matrixWorld).multiply(mesh.skeleton.boneInverses[0]!).multiply(mesh.bindMatrix);
    out.rootPerModel = new Vector3().setFromMatrixColumn(m, 1).length();
    if (anim.walk?.stride) out.walkStride = anim.walk.stride * out.rootPerModel;

    // a turret: its bones (all on one 32-bit mask) turn about the first one's joint
    if (turretSpec?.bones.length) {
        const ids = turretSpec.bones.map((n) => mesh.skeleton.bones.findIndex((b) => b.name === n));
        if (ids.some((i) => i < 0 || i > 30)) console.warn('[instancedSkin] turret bones not found (or past 30):', turretSpec.bones);
        else {
            // the joint in geometry space: bindMatrix⁻¹ · boneInverse⁻¹ · origin. Not via
            // bindMatrixInverse — in three's 'attached' bind mode that follows the mesh's CURRENT
            // world (scaled + turned by normalize), and the turret swung about a point off its ring
            const joint = new Matrix4().copy(mesh.skeleton.boneInverses[ids[0]!]!).invert();
            const pivot = new Vector3().setFromMatrixPosition(joint).applyMatrix4(new Matrix4().copy(mesh.bindMatrix).invert());
            out.turret = { bone: ids[0]!, mask: ids.reduce((m, i) => m | (1 << i), 0), pivot };
        }
    }

    // two loads: each a mask of its bones (≤ 30, like the turret's)
    if (altSpec) {
        const mask = (names: readonly string[]) => {
            const ids = names.map((n) => mesh.skeleton.bones.findIndex((b) => b.name === n));
            return ids.some((i) => i < 0 || i > 30) ? -1 : ids.reduce((m, i) => m | (1 << i), 0);
        };
        const base = mask(altSpec.base), alt = mask(altSpec.alt);
        if (base < 0 || alt < 0) console.warn('[instancedSkin] altLoad bones not found (or past 30):', altSpec);
        else out.alt = { base, alt };
    }

    // chimneys: `Smoke…` nodes under bones move with them too
    const smokes: { bone: number; point: Vector3 }[] = [];
    root.traverse((o) => {
        if (!o.name.startsWith('Smoke') || !o.parent) return;
        const bone = mesh.skeleton.bones.indexOf(o.parent as Bone);
        if (bone < 0) return;
        smokes.push({ bone, point: o.getWorldPosition(new Vector3()).applyMatrix4(mesh.matrixWorld.clone().invert()) });
    });
    if (smokes.length) out.smokes = smokes;
    // an AttackNode under a bone moves with it — keep it for live (render-only) muzzles
    const attackNode = root.getObjectByName('AttackNode');
    const attackBone = attackNode?.parent ? mesh.skeleton.bones.indexOf(attackNode.parent as Bone) : -1;
    if (attackNode && attackBone >= 0) {
        const point = attackNode.getWorldPosition(new Vector3()).applyMatrix4(mesh.matrixWorld.clone().invert());
        out.attack = { bone: attackBone, point };
    }
    if (beamBones?.length) {
        const ids = beamBones.map((name) => mesh.skeleton.bones.findIndex((b) => b.name === name));
        if (ids.some((i) => i < 0)) console.warn('[instancedSkin] beam bones not found:', beamBones);
        else {
            const meshInv = mesh.matrixWorld.clone().invert();
            out.beamJoints = ids.map((bone) => ({ bone, point: mesh.skeleton.bones[bone]!.getWorldPosition(new Vector3()).applyMatrix4(meshInv) }));
        }
    }
    // gore: a point on each tusk (left, right) — the middle of the bone's own geometry a little
    // behind its foremost (+Z) tip, where it is still only tusk, not head
    if (goreBone) {
        const b = mesh.skeleton.bones.findIndex((bone) => bone.name === goreBone);
        const pos = mesh.geometry.getAttribute('position');
        const idx = mesh.geometry.getAttribute('skinIndex');
        const wts = mesh.geometry.getAttribute('skinWeight');
        const own: Vector3[] = [];
        if (b >= 0 && pos && idx && wts) {
            for (let i = 0; i < pos.count; i++) {
                let w = 0;
                for (let k = 0; k < 4; k++) if (idx.getComponent(i, k) === b) w += wts.getComponent(i, k);
                if (w >= 0.9) own.push(new Vector3().fromBufferAttribute(pos, i));
            }
        }
        const box = mesh.geometry.boundingBox ?? (mesh.geometry.computeBoundingBox(), mesh.geometry.boundingBox!);
        const depth = box.max.z - box.min.z;
        const midX = (box.max.x + box.min.x) / 2;
        const tipZ = own.reduce((m, v) => Math.max(m, v.z), -Infinity);
        const points: Vector3[] = [];
        for (const side of [-1, 1]) {
            const band = own.filter((v) => (v.x - midX) * side > 0 && v.z <= tipZ - depth * 0.05 && v.z > tipZ - depth * 0.1);
            if (band.length) points.push(band.reduce((c, v) => c.add(v), new Vector3()).divideScalar(band.length));
        }
        if (points.length) out.gore = { bone: b, points };
        else console.warn(`[instancedSkin] gore bone '${goreBone}' gives no tusk points`);
    }
    // clutch: the sole of each claw bone's own geometry (like a foot's, below)
    if (clutchBones?.length) {
        const pos = mesh.geometry.getAttribute('position');
        const idx = mesh.geometry.getAttribute('skinIndex');
        const wts = mesh.geometry.getAttribute('skinWeight');
        const clutch: { bone: number; point: Vector3 }[] = [];
        for (const name of clutchBones) {
            const b = mesh.skeleton.bones.findIndex((bone) => bone.name === name);
            const own: Vector3[] = [];
            if (b >= 0 && pos && idx && wts) {
                for (let i = 0; i < pos.count; i++) {
                    let top = 0;
                    for (let k = 1; k < 4; k++) if (wts.getComponent(i, k) > wts.getComponent(i, top)) top = k;
                    if (idx.getComponent(i, top) === b) own.push(new Vector3().fromBufferAttribute(pos, i));
                }
            }
            if (!own.length) {
                console.warn(`[instancedSkin] clutch bone '${name}' moves no vertices`);
                continue;
            }
            own.sort((p, q) => p.y - q.y);
            const sole = own.slice(0, Math.max(1, Math.ceil(own.length / 5)));
            clutch.push({ bone: b, point: sole.reduce((c, v) => c.add(v), new Vector3()).divideScalar(sole.length) });
        }
        if (clutch.length) out.clutch = clutch;
    }
    // feet: the sole of each named bone's own geometry — the lowest vertices it moves;
    // wheels (track): the bone's own centre, the one point a spin doesn't move
    const feetBones = feetSpec?.bones ?? [];
    if (feetBones.length) {
        const pos = mesh.geometry.getAttribute('position');
        const idx = mesh.geometry.getAttribute('skinIndex');
        const wts = mesh.geometry.getAttribute('skinWeight');
        const meshInv = mesh.matrixWorld.clone().invert();
        out.feet = [];
        for (const name of feetBones) {
            const b = mesh.skeleton.bones.findIndex((bone) => bone.name === name);
            if (b >= 0 && feetSpec?.track) {
                out.feet.push({ bone: b, point: mesh.skeleton.bones[b]!.getWorldPosition(new Vector3()).applyMatrix4(meshInv) });
                continue;
            }
            const own: Vector3[] = [];
            if (b >= 0 && pos && idx && wts) {
                for (let i = 0; i < pos.count; i++) {
                    let top = 0;
                    for (let k = 1; k < 4; k++) if (wts.getComponent(i, k) > wts.getComponent(i, top)) top = k;
                    if (idx.getComponent(i, top) === b) own.push(new Vector3().fromBufferAttribute(pos, i));
                }
            }
            if (!own.length) {
                console.warn(`[instancedSkin] hoofprint bone '${name}' moves no vertices`);
                continue;
            }
            // centre of the bottom fifth of the hoof
            own.sort((p, q) => p.y - q.y);
            const sole = own.slice(0, Math.max(1, Math.ceil(own.length / 5)));
            const point = sole.reduce((c, v) => c.add(v), new Vector3()).divideScalar(sole.length);
            out.feet.push({ bone: b, point });
        }
    }

    out.coreVertex = stickBones?.length
        ? namedCoreVertices(mesh.geometry, stickBones.map((name) => mesh.skeleton.bones.findIndex((b) => b.name === name)))
        : measureCoreVertices(mesh.geometry);

    const texture = new DataTexture(data, width, Math.max(rows, 1), RGBAFormat, FloatType);
    texture.minFilter = NearestFilter;
    texture.magFilter = NearestFilter;
    texture.generateMipmaps = false;
    texture.needsUpdate = true;
    out.texture = texture;
    console.info(
        `[instancedSkin] baked ${plan.map((p) => `${p.role}=${p.clip.name}(${p.frames}f)`).join(' ')} · ${bones} bones · ${width}×${rows} texels`,
    );
    return { geometry: mesh.geometry, material, skin: out };
}

/**
 * Hold the template in the first idle (else walk) frame so the size the game
 * measures — HP bars, effects, aim spread — is a standing unit, not a T-pose.
 * Call the returned release() after measuring: stopping the mixer restores the bind pose.
 */
export function poseInstancedSkinRest(root: Group, clips: readonly AnimationClip[], anim: ModelAnimation): () => void {
    const spec = anim.idle ?? anim.walk;
    const clip = typeof spec.clip === 'number' || typeof spec.clip === 'string' ? pickClip(clips, spec.clip) : null;
    if (!clip) return () => {};
    const mixer = new AnimationMixer(root);
    const action = mixer.clipAction(clip);
    action.play();
    action.paused = true;
    action.time = 0;
    mixer.update(0);
    root.updateMatrixWorld(true);
    const remeasure = () =>
        root.traverse((o) => {
            if ((o as SkinnedMesh).isSkinnedMesh) (o as SkinnedMesh).computeBoundingBox(); // in the current pose
        });
    remeasure();
    return () => {
        mixer.stopAllAction();
        mixer.uncacheRoot(root);
        root.updateMatrixWorld(true);
        remeasure();
    };
}

// ── shader ────────────────────────────────────────────────────────────────────

const SKIN_DECL = /* glsl */ `
uniform sampler2D uSkinTex;
uniform vec2 uSkinTexSize;
uniform float uSkinTime;
attribute vec4 skinIndex;
attribute vec4 skinWeight;
// (row * ${ROW_PACK} + frames, ±: loop / once), phase0 seconds, anchor time, rate
attribute vec4 aSkinA;
attribute vec4 aSkinB;
attribute float aSkinFade;
mat4 iskinBone(float row, float bone) {
  float x = bone * 4.0;
  float v = (row + 0.5) / uSkinTexSize.y;
  float iw = 1.0 / uSkinTexSize.x;
  return mat4(
    texture2D(uSkinTex, vec2((x + 0.5) * iw, v)),
    texture2D(uSkinTex, vec2((x + 1.5) * iw, v)),
    texture2D(uSkinTex, vec2((x + 2.5) * iw, v)),
    texture2D(uSkinTex, vec2((x + 3.5) * iw, v)));
}
mat4 iskinClip(vec4 c) {
  float packed = abs(c.x);
  float frames = mod(packed, ${ROW_PACK}.0);
  float row = floor(packed / ${ROW_PACK}.0);
  float f = (c.y + (uSkinTime - c.z) * c.w) * ${BAKE_FPS}.0;
  f = c.x > 0.0 ? mod(f, frames - 1.0) : clamp(f, 0.0, frames - 1.0);
  float f0 = floor(f);
  float f1 = min(f0 + 1.0, frames - 1.0);
  float a = f - f0;
  mat4 s0 = skinWeight.x * iskinBone(row + f0, skinIndex.x) + skinWeight.y * iskinBone(row + f0, skinIndex.y)
          + skinWeight.z * iskinBone(row + f0, skinIndex.z) + skinWeight.w * iskinBone(row + f0, skinIndex.w);
  if (a < 0.001) return s0;
  mat4 s1 = skinWeight.x * iskinBone(row + f1, skinIndex.x) + skinWeight.y * iskinBone(row + f1, skinIndex.y)
          + skinWeight.z * iskinBone(row + f1, skinIndex.z) + skinWeight.w * iskinBone(row + f1, skinIndex.w);
  return s0 * (1.0 - a) + s1 * a;
}
#ifdef ISKIN_TURRET
uniform float uSkinTurretBone;
uniform int uSkinTurretMask;
uniform vec3 uSkinTurretPivot;
attribute vec2 aSkinTurret;
// one bone's matrix in a clip (frames lerped like iskinClip)
mat4 iskinOne(vec4 c, float bone) {
  float packed = abs(c.x);
  float frames = mod(packed, ${ROW_PACK}.0);
  float row = floor(packed / ${ROW_PACK}.0);
  float f = (c.y + (uSkinTime - c.z) * c.w) * ${BAKE_FPS}.0;
  f = c.x > 0.0 ? mod(f, frames - 1.0) : clamp(f, 0.0, frames - 1.0);
  float f0 = floor(f);
  float a = f - f0;
  return iskinBone(row + f0, bone) * (1.0 - a) + iskinBone(row + min(f0 + 1.0, frames - 1.0), bone) * a;
}
// the turret's own yaw on top of the clip: about its joint, in the turret's posed frame, so
// recoil and a death clip's flight stay right however far it is turned
mat4 iskinTurret(mat4 s, float k) {
  int b = int(skinIndex.x + 0.5);
  if ((aSkinTurret.x == 0.0 && aSkinTurret.y == 0.0) || ((uSkinTurretMask >> b) & 1) == 0) return s;
  mat4 t = iskinOne(aSkinA, uSkinTurretBone);
  if (k < 1.0 && aSkinB.x != 0.0) t = t * k + iskinOne(aSkinB, uSkinTurretBone) * (1.0 - k);
  float c = cos(aSkinTurret.x);
  float n = sin(aSkinTurret.x);
  mat4 r = mat4(c, 0.0, -n, 0.0, 0.0, 1.0, 0.0, 0.0, n, 0.0, c, 0.0, 0.0, 0.0, 0.0, 1.0);
  // …and its pitch (a ballista's cradle: + = nose (+Z) up, a turn about −X), under the yaw
  float pc = cos(aSkinTurret.y);
  float ps = sin(aSkinTurret.y);
  r = r * mat4(1.0, 0.0, 0.0, 0.0, 0.0, pc, -ps, 0.0, 0.0, ps, pc, 0.0, 0.0, 0.0, 0.0, 1.0);
  mat4 to = mat4(1.0, 0.0, 0.0, 0.0, 0.0, 1.0, 0.0, 0.0, 0.0, 0.0, 1.0, 0.0, uSkinTurretPivot, 1.0);
  mat4 back = mat4(1.0, 0.0, 0.0, 0.0, 0.0, 1.0, 0.0, 0.0, 0.0, 0.0, 1.0, 0.0, -uSkinTurretPivot, 1.0);
  return t * to * r * back * inverse(t) * s;
}
#endif
#ifdef ISKIN_ALT
uniform int uSkinAltBase;
uniform int uSkinAltAlt;
attribute float aSkinAlt;
attribute float aSkinEmber;
// a load tinted like its flying stone (effects.ts): burning — glowing red, cool ↔ hot on a
// 0.42 s triangle wave (sampleStoneEmberTint), each instance on its own beat; frost — icy blue;
// acid — green; hex — flickering cyan. aSkinEmber: 0 none, else 1 fire / 2 frost / 3 acid / 4 hex + its beat (fraction)
vec3 iskinLoadTint() {
  int lb = int(skinIndex.x + 0.5);
  if (aSkinEmber < 0.5 || (((uSkinAltBase | uSkinAltAlt) >> lb) & 1) == 0) return vec3(1.0);
  float el = floor(aSkinEmber);
  // hex: the hexed units' electric cyan, flickering hard on / off (unitInstances.ts 'hex')
  if (el > 3.5) return sin(uSkinTime * 14.0 + fract(aSkinEmber) * 40.0) >= 0.0 ? vec3(0.45, 1.6, 3.0) : vec3(0.2, 0.45, 0.7);
  if (el > 2.5) return vec3(0.85, 2.3, 0.45);
  if (el > 1.5) return vec3(1.25, 1.85, 2.6);
  float ph = fract(uSkinTime / 0.42 + fract(aSkinEmber) * 1.7);
  float f = ph < 0.5 ? ph * 2.0 : (1.0 - ph) * 2.0;
  return mix(vec3(2.2, 0.3, 0.08), vec3(3.4, 0.55, 0.12), f);
}
#endif
mat4 iskinMatrix() {
  mat4 s = iskinClip(aSkinA);
  float k = clamp((uSkinTime - aSkinFade) / ${FADE_SECONDS.toFixed(3)}, 0.0, 1.0);
  if (k < 1.0 && aSkinB.x != 0.0) s = s * k + iskinClip(aSkinB) * (1.0 - k);
#ifdef ISKIN_TURRET
  s = iskinTurret(s, k);
#endif
#ifdef ISKIN_ALT
  // the load this instance does not carry folds to a point (its triangles draw nothing)
  int lb = int(skinIndex.x + 0.5);
  int hide = aSkinAlt > 0.5 ? uSkinAltBase : uSkinAltAlt;
  if (((hide >> lb) & 1) == 1) s = mat4(0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 1.0);
#endif
  return s;
}
`;

function uniformsFor(skin: InstancedSkinData) {
    return {
        uSkinTex: { value: skin.texture },
        uSkinTexSize: { value: [skin.texture.image.width, skin.texture.image.height] },
        uSkinTime: skinTime,
        ...(skin.turret
            ? {
                  uSkinTurretBone: { value: skin.turret.bone },
                  uSkinTurretMask: { value: skin.turret.mask },
                  uSkinTurretPivot: { value: skin.turret.pivot },
              }
            : {}),
        ...(skin.alt ? { uSkinAltBase: { value: skin.alt.base }, uSkinAltAlt: { value: skin.alt.alt } } : {}),
    };
}

function patch(material: Material, skin: InstancedSkinData, normals: boolean): void {
    const uniforms = uniformsFor(skin);
    const prevCompile = material.onBeforeCompile;
    const prevKey = material.customProgramCacheKey;
    material.onBeforeCompile = (shader, renderer) => {
        prevCompile?.call(material, shader, renderer);
        Object.assign(shader.uniforms, uniforms);
        shader.vertexShader = (skin.turret ? '#define ISKIN_TURRET\n' : '') + (skin.alt ? '#define ISKIN_ALT\n' : '') + SKIN_DECL + shader.vertexShader;
        if (normals) {
            // the lit pass needs the matrix for normals, which come before positions
            shader.vertexShader = shader.vertexShader
                .replace('#include <beginnormal_vertex>', `mat4 iskinM = iskinMatrix();\n#include <beginnormal_vertex>\nobjectNormal = normalize(mat3(iskinM) * objectNormal);`)
                .replace('#include <begin_vertex>', `#include <begin_vertex>\ntransformed = (iskinM * vec4(transformed, 1.0)).xyz;`);
            // a load can glow (setInstancedSkinEmber): its colour, through to the fragment
            if (skin.alt && shader.fragmentShader.includes('#include <color_fragment>')) {
                shader.vertexShader = shader.vertexShader
                    .replace('#include <common>', `#include <common>\nvarying vec3 vLoadTint;`)
                    .replace('#include <begin_vertex>', `#include <begin_vertex>\nvLoadTint = iskinLoadTint();`);
                shader.fragmentShader = shader.fragmentShader
                    .replace('#include <common>', `#include <common>\nvarying vec3 vLoadTint;`)
                    .replace('#include <color_fragment>', `#include <color_fragment>\ndiffuseColor.rgb *= vLoadTint;`);
            }
        } else {
            shader.vertexShader = shader.vertexShader.replace(
                '#include <begin_vertex>',
                `#include <begin_vertex>\ntransformed = (iskinMatrix() * vec4(transformed, 1.0)).xyz;`,
            );
        }
    };
    material.customProgramCacheKey = function () {
        return (prevKey ? prevKey.call(this) : '') + `|iskin-v1|${normals ? 'n' : 'd'}${skin.turret ? '|turret' : ''}${skin.alt ? '|alt2' : ''}`;
    };
    material.needsUpdate = true;
}

/** Hook a pool's (cloned) lit material and give the mesh a matching shadow material. */
export function attachInstancedSkin(mesh: InstancedMesh, material: MeshStandardMaterial, skin: InstancedSkinData): void {
    patch(material, skin, true);
    const depth = new MeshDepthMaterial({ depthPacking: RGBADepthPacking });
    patch(depth, skin, false);
    mesh.customDepthMaterial = depth;
    // the ambient occlusion's depth/normal pass overrides every material: without this one it saw
    // the unposed model (lying rotated in the grass) and shaded that (see postFx)
    const ao = new MeshNormalMaterial({ side: material.side, blending: NoBlending });
    ao.allowOverride = false;
    patch(ao, skin, true);
    mesh.userData.aoMaterial = ao;
}

// ── per-instance state ────────────────────────────────────────────────────────

interface ClipPlay {
    role: SkinRole;
    /** clip seconds at `anchor` */
    phase0: number;
    anchor: number;
    rate: number;
}

interface SkinAnimState {
    a: ClipPlay;
    b: ClipPlay | null;
    fadeStart: number;
    dying: boolean;
    /** per-mech offset so a pack doesn't beat in lockstep (0..1 of a loop) */
    seed: number;
    /** walk vs idle hysteresis */
    walking: boolean;
    /** a turret's yaw on top of the clips, relative to the hull (rad; see setInstancedSkinTurret) */
    turret: number;
    /** …and its pitch, nose up + (rad; see setInstancedSkinTurretPitch) */
    turretPitch: number;
    /** channelling a beam: the fire pose holds, loops don't take over */
    holding: boolean;
    /** carries the alternative load (ModelSpec.altLoad; see setInstancedSkinAlt) */
    alt: boolean;
    /** its load's tint (setInstancedSkinEmber): 0 none, else element code + its beat */
    ember: number;
    /** ground units: smoothed speed ratio, and since when it has been near zero */
    speed: number;
    stillSince: number;
    lastDrive: number;
    /** frozen solid (iceInstancedSkin): the pose holds; the clip rate to resume at */
    iced: { rate: number } | null;
}

function stateOf(proxy: Object3D): SkinAnimState {
    let s = proxy.userData.skinAnim as SkinAnimState | undefined;
    if (!s) {
        const seed = Math.random();
        s = {
            a: idlePlay(seed),
            b: null,
            fadeStart: -1e9,
            dying: false,
            seed,
            walking: false,
            turret: 0,
            turretPitch: 0,
            holding: false,
            alt: false,
            ember: 0,
            speed: 0,
            stillSince: -1,
            lastDrive: skinTime.value,
            iced: null,
        };
        proxy.userData.skinAnim = s;
    }
    return s;
}

/** A fresh idle loop at a per-mech offset (the shader wraps the phase into the clip). */
function idlePlay(seed: number): ClipPlay {
    return { role: 'idle', phase0: seed * 16, anchor: skinTime.value, rate: 1 };
}

function clipSeconds(p: ClipPlay, t: number): number {
    return p.phase0 + (t - p.anchor) * p.rate;
}

/** Start `role` now, cross-fading from whatever played before. */
function crossTo(s: SkinAnimState, role: SkinRole, phase0: number, rate: number): void {
    const t = skinTime.value;
    s.b = s.a;
    s.a = { role, phase0, anchor: t, rate };
    s.fadeStart = t;
}

/** Mark a proxy as GPU-skinned (instance pools read its clip state each frame). */
export function registerInstancedSkinProxy(proxy: Object3D): void {
    proxy.userData.instancedSkin = true;
    stateOf(proxy);
}

/** game seconds a fire clip plays past its blow before a unit walking off may cut it */
const FIRE_CUT_GRACE = 0.2;
/** smoothed speed ratio from which a unit counts as walking off (not a scrum's jostle) */
const WALK_OFF_SPEED = 0.35;

/**
 * Loop `walk` or `idle` at `rate` × the clip's authored speed. Changing only the
 * rate keeps the current phase, so a wingbeat never jumps. A one-shot (fire)
 * finishes first — unless `walkingOff`: a unit that walks away after its shot walks
 * (past the blow), instead of gliding off in the shot's pose; it also walks out of a
 * held beam pose, which comes back once it stands. A dead mech ignores loops.
 */
export function playInstancedSkinLoop(proxy: Object3D, role: LoopRole, rate: number, skin: InstancedSkinData, walkingOff = false): void {
    const s = stateOf(proxy);
    if (s.dying || s.iced) return;
    const t = skinTime.value;
    if (s.holding && !walkingOff) {
        // stood still again while the beam is on: back into its cast pose (the fire clip's end)
        const fire = skin.clips.fire;
        if (fire && s.a.role !== 'fire') crossTo(s, 'fire', fire.duration, fire.speed);
        return;
    }
    const clip = skin.clips[role];
    if (!clip) return;
    const r = rate * clip.speed;
    if (!Number.isFinite(r)) return; // never into the clock: one NaN and the clip stays NaN
    if (!Number.isFinite(s.a.phase0) || !Number.isFinite(s.a.rate)) {
        // already broken (before this guard): start the clip over instead of staying NaN
        s.a.phase0 = 0;
        s.a.anchor = t;
        s.a.rate = r;
    }
    const cur = skin.clips[s.a.role];
    if (cur && !cur.loop) {
        const at = clipSeconds(s.a, t);
        // the blow (hitAt; the start without one) and a beat after it, in clip seconds
        // (a prayer is cut as soon as it walks on: it would glide along with folded hands)
        const cuttable = walkingOff && (s.a.role === 'heal' || (s.a.role === 'fire' && at >= (skin.fireLead + FIRE_CUT_GRACE) * cur.speed));
        if (at < cur.duration && !cuttable) return; // let the one-shot land
    }
    if (s.a.role === role) {
        if (Math.abs(s.a.rate - r) > 1e-4) {
            s.a.phase0 = clipSeconds(s.a, t);
            s.a.anchor = t;
            s.a.rate = r;
        }
        return;
    }
    crossTo(s, role, s.seed * clip.duration, r);
}

/**
 * Play `fire`, `heal` or `death` once (death holds its last frame). `phase`: clip seconds to
 * start at — negative holds the first frame that long (the shader clamps one-shots).
 */
export function playInstancedSkinOnce(proxy: Object3D, role: 'fire' | 'fireWalk' | 'heal' | 'death', skin: InstancedSkinData, phase = 0): void {
    if (!proxy.userData.instancedSkin) return;
    const s = stateOf(proxy);
    if (s.dying) return;
    // frozen: nothing plays until it thaws — but it can still die (shattered out of the ice)
    if (s.iced && role !== 'death') return;
    const clip = skin.clips[role];
    if (!clip) return;
    if (role === 'death') {
        s.dying = true;
        s.iced = null;
    }
    crossTo(s, role, phase, clip.speed);
}

/**
 * Dead without a death clip (crushed flat, or a model that has none): hold the
 * current pose. No-op when a death clip is already playing.
 */
export function freezeInstancedSkin(proxy: Object3D): void {
    if (!proxy.userData.instancedSkin) return;
    const s = stateOf(proxy);
    if (s.dying) return;
    s.dying = true;
    const t = skinTime.value;
    s.a = { ...s.a, phase0: clipSeconds(s.a, t), anchor: t, rate: 0 };
    s.b = null;
    s.fadeStart = -1e9;
}

/**
 * Frozen solid (a frost hit): hold the pose exactly where it is until thawed, then
 * play on from there. A cross-fade under way is cut to its target clip. Render-only.
 */
export function iceInstancedSkin(proxy: Object3D, iced: boolean): void {
    if (!proxy.userData.instancedSkin) return;
    const s = stateOf(proxy);
    if (s.dying || iced === !!s.iced) return;
    const t = skinTime.value;
    if (iced) {
        s.iced = { rate: s.a.rate };
        s.a = { ...s.a, phase0: clipSeconds(s.a, t), anchor: t, rate: 0 };
        s.b = null;
        s.fadeStart = -1e9;
    } else {
        s.a = { ...s.a, anchor: t, rate: s.iced!.rate };
        s.iced = null;
    }
}

/**
 * Start the fire clip so its blow (`hitAt`) lands `secondsUntilHit` from now: begun
 * partway in when there is less time than the wind-up, held on its first frame when
 * there is more. Without a hitAt it just starts from the top, as before. A unit on the
 * move takes its `fireWalk` clip (same timing) when the model has one, unless `standing`.
 */
export function playInstancedSkinFire(proxy: Object3D, skin: InstancedSkinData, secondsUntilHit: number, standing = false): void {
    const onTheMove = !standing && proxy.userData.instancedSkin && skin.clips.fireWalk && stateOf(proxy).walking;
    const role = onTheMove ? 'fireWalk' : 'fire';
    const clip = skin.clips[role];
    const phase = clip && skin.fireLead > 0 ? (skin.fireLead - Math.max(0, secondsUntilHit)) * clip.speed : 0;
    playInstancedSkinOnce(proxy, role, skin, phase);
}

/**
 * A held beam (conversion ray, prism beam, a flamethrower's stream): when it switches on, play the fire clip from
 * its cast moment and keep its last pose for as long as the beam lasts; when it ends,
 * walk / idle take over again. No-op without a fire clip.
 */
export function holdInstancedSkinBeam(proxy: Object3D, skin: InstancedSkinData, active: boolean, secondsUntilHit = 0): void {
    if (!proxy.userData.instancedSkin || !skin.clips.fire) return;
    const s = stateOf(proxy);
    if (active === s.holding) return;
    if (active) {
        // `secondsUntilHit` > 0 (a flamethrower's brace): from the wind-up, timed to its hitAt
        playInstancedSkinFire(proxy, skin, secondsUntilHit, true);
        s.holding = true;
    } else {
        s.holding = false;
    }
}

/** Round reset / revive: straight back to idle, no fade (flyers' drivers then ground it). */
export function resetInstancedSkin(proxy: Object3D): void {
    if (!proxy.userData.instancedSkin) return;
    const s = stateOf(proxy);
    s.dying = false;
    s.walking = false;
    s.holding = false;
    s.iced = null;
    s.a = idlePlay(s.seed);
    s.b = null;
    s.fadeStart = -1e9;
}

/**
 * Walk clip rate at full `speed`: a model with a `stride` rolls/steps exactly with the
 * ground (speed × loop seconds / world stride; `scale` = the proxy's — meshScale and its
 * level growth); otherwise the unit's tuned rate (see walkRateAtFullSpeed).
 */
export function skinWalkRate(skin: InstancedSkinData, speed: number, scale: number, tuned: number): number {
    const clip = skin.clips.walk;
    const per = (skin.walkStride ?? 0) * scale * (clip?.speed ?? 0);
    // a mesh at scale 0 (popping in) would make the rate infinite — and the clip time NaN for good
    if (!clip || !(per > 1e-6)) return tuned;
    return (speed * clip.duration) / per;
}

/**
 * Ground locomotion: walk as soon as the unit really travels — a slow shuffle in
 * a scrum included, or it glides in its idle pose — idle when it stands.
 * Playback follows the real speed: `speedRatio` is ground speed / UnitType.speed,
 * up to {@link MAX_GAIT_RATIO} like the mixer path, so feet keep pace with the ground.
 */
export function driveGroundSkin(
    proxy: Object3D,
    input: { dead?: boolean; moving: number; speedRatio?: number; airborne?: boolean; rate?: number },
    skin: InstancedSkinData,
): void {
    if (!proxy.userData.instancedSkin || input.dead) return;
    const s = stateOf(proxy);
    // The sim steps at 16 Hz and a unit in a crowd often holds still for a single
    // step: ease the speed (fast up, slower down) and only stand after a real
    // pause, or the run drops to idle and restarts every time it is jostled.
    const t = skinTime.value;
    const dt = Math.min(0.1, Math.max(0, t - s.lastDrive));
    s.lastDrive = t;
    const raw = Math.min(MAX_GAIT_RATIO, input.speedRatio ?? input.moving);
    s.speed += (raw - s.speed) * Math.min(1, (raw > s.speed ? 14 : 6) * dt);
    // a tower-debuffed unit crawls at 10% — it still walks (slowly), not glides in idle
    if (raw > 0.06) {
        s.walking = true;
        s.stillSince = -1;
    } else if (s.walking && raw < 0.03) {
        if (s.stillSince < 0) s.stillSince = t;
        if (t - s.stillSince > STAND_AFTER_SECONDS) s.walking = false;
    }
    // legs follow the real speed all the way down (slows, debuffs); the floor only keeps a
    // near-stopped shuffle from freezing mid-stride
    const ratio = Math.min(MAX_GAIT_RATIO, Math.max(0.05, s.speed)) * (input.rate ?? 1);
    // lifted into the air (Sky Lift) with a fly clip: run on air instead of walking
    const walkingOff = s.walking && s.speed > WALK_OFF_SPEED;
    if (s.walking) playInstancedSkinLoop(proxy, input.airborne && skin.clips.fly ? 'fly' : 'walk', ratio, skin, walkingOff);
    else playInstancedSkinLoop(proxy, 'idle', 1, skin);
}

/**
 * Flyer locomotion from the same inputs the wing-flap shader used: grounded →
 * still idle pose, hovering → idle loop, moving → walk (flight) loop. Faster than
 * its own speed (`speedRatio` > 1) the wings beat faster too, by half as much.
 */
export function driveFlyerSkin(proxy: Object3D, input: CrowWingRateInput & { speedRatio?: number }, skin: InstancedSkinData): void {
    if (!proxy.userData.instancedSkin || input.dead) return;
    const s = stateOf(proxy);
    if (computeCrowWingRate(input) <= 0) {
        s.walking = false;
        playInstancedSkinLoop(proxy, 'idle', 0, skin);
        return;
    }
    const lift = Math.min(1, Math.max(input.flightLift, (input.altitude ?? 0) > 0 ? 1 : 0));
    s.walking = s.walking ? input.moving > 0.2 : input.moving > 0.4;
    // eased as on the ground: the sim steps, the wings shouldn't
    const t = skinTime.value;
    const dt = Math.min(0.1, Math.max(0, t - s.lastDrive));
    s.lastDrive = t;
    const raw = Math.min(MAX_GAIT_RATIO, input.speedRatio ?? input.moving);
    s.speed += (raw - s.speed) * Math.min(1, 6 * dt);
    const beat = s.walking ? 1 + Math.max(0, s.speed - 1) * 0.5 : 1;
    playInstancedSkinLoop(proxy, s.walking ? 'walk' : 'idle', Math.max(0.35, lift) * beat, skin);
}

// ── instance attributes ───────────────────────────────────────────────────────

const A_ATTR = 'aSkinA';
const B_ATTR = 'aSkinB';
const FADE_ATTR = 'aSkinFade';
const TURRET_ATTR = 'aSkinTurret';
const ALT_ATTR = 'aSkinAlt';
const EMBER_ATTR = 'aSkinEmber';

/**
 * Tint this instance's load (ModelSpec.altLoad's bones) like the stone it will throw: glowing red
 * (fire), icy (frost) or green (acid); null = plain. Render-only.
 */
export function setInstancedSkinEmber(proxy: Object3D, element: 'fire' | 'frost' | 'acid' | 'hex' | null): void {
    if (!proxy.userData.instancedSkin) return;
    const s = stateOf(proxy);
    s.ember = element === null ? 0 : (element === 'fire' ? 1 : element === 'frost' ? 2 : element === 'acid' ? 3 : 4) + 0.9 * s.seed;
}

/** Show the alternative load (ModelSpec.altLoad: the catapult's grapeshot) on this instance. Render-only. */
export function setInstancedSkinAlt(proxy: Object3D, alt: boolean): void {
    if (!proxy.userData.instancedSkin) return;
    stateOf(proxy).alt = alt;
}

/**
 * Turn a turret (ModelSpec.turret: a vehicle's, the bull's head) by `yaw` rad relative to its
 * hull, on top of whatever clip plays — the sim aims it on its own. Render-only.
 */
export function setInstancedSkinTurret(proxy: Object3D, yaw: number): void {
    if (!proxy.userData.instancedSkin) return;
    stateOf(proxy).turret = yaw;
}

/** Tilt a turret (ModelSpec.turret with `pitch`: the ballista's cradle) nose up by `pitch` rad. Render-only. */
export function setInstancedSkinTurretPitch(proxy: Object3D, pitch: number): void {
    if (!proxy.userData.instancedSkin) return;
    stateOf(proxy).turretPitch = pitch;
}

export function setupInstancedSkinAttributes(mesh: InstancedMesh, capacity: number): void {
    for (const [name, size] of [[A_ATTR, 4], [B_ATTR, 4], [FADE_ATTR, 1], [TURRET_ATTR, 2], [ALT_ATTR, 1], [EMBER_ATTR, 1]] as const) {
        const attr = new InstancedBufferAttribute(new Float32Array(capacity * size), size);
        attr.setUsage(DynamicDrawUsage);
        mesh.geometry.setAttribute(name, attr);
    }
}

function packClip(p: ClipPlay | null, skin: InstancedSkinData, out: number[]): void {
    const clip = p ? skin.clips[p.role] : undefined;
    if (!p || !clip) {
        out[0] = out[1] = out[2] = out[3] = 0;
        return;
    }
    const packed = clip.row * ROW_PACK + clip.frames;
    // the shader counts frames at BAKE_FPS; a clip baked denser scales its phase and rate
    const k = clip.fps / BAKE_FPS;
    // rounded like the Float32Array will store them, so unchanged state compares equal
    out[0] = clip.loop ? packed : -packed;
    out[1] = Math.fround(p.phase0 * k);
    out[2] = Math.fround(p.anchor);
    out[3] = Math.fround(p.rate * k);
}

const _a = [0, 0, 0, 0];
const _b = [0, 0, 0, 0];

/**
 * Write one proxy's clip state into instance slot `index`. Returns true when
 * anything changed (the caller flags the attributes for upload).
 */
export function writeInstancedSkin(mesh: InstancedMesh, index: number, proxy: Object3D, skin: InstancedSkinData): boolean {
    const s = stateOf(proxy);
    packClip(s.a, skin, _a);
    packClip(s.b, skin, _b);
    const a = mesh.geometry.getAttribute(A_ATTR) as InstancedBufferAttribute;
    const b = mesh.geometry.getAttribute(B_ATTR) as InstancedBufferAttribute;
    const fade = mesh.geometry.getAttribute(FADE_ATTR) as InstancedBufferAttribute;
    const turret = mesh.geometry.getAttribute(TURRET_ATTR) as InstancedBufferAttribute | undefined;
    const av = a.array as Float32Array;
    const bv = b.array as Float32Array;
    const fv = fade.array as Float32Array;
    const o = index * 4;
    const fadeStart = Math.fround(s.fadeStart);
    let changed = fv[index] !== fadeStart;
    if (turret) {
        const tv = turret.array as Float32Array;
        const yaw = Math.fround(s.turret);
        const pitch = Math.fround(s.turretPitch);
        if (tv[index * 2] !== yaw || tv[index * 2 + 1] !== pitch) {
            tv[index * 2] = yaw;
            tv[index * 2 + 1] = pitch;
            changed = true;
        }
    }
    const altAttr = mesh.geometry.getAttribute(ALT_ATTR) as InstancedBufferAttribute | undefined;
    if (altAttr) {
        const lv = altAttr.array as Float32Array;
        const alt = s.alt ? 1 : 0;
        if (lv[index] !== alt) {
            lv[index] = alt;
            changed = true;
        }
    }
    const emberAttr = mesh.geometry.getAttribute(EMBER_ATTR) as InstancedBufferAttribute | undefined;
    if (emberAttr) {
        const ev = emberAttr.array as Float32Array;
        const ember = Math.fround(s.ember);
        if (ev[index] !== ember) {
            ev[index] = ember;
            changed = true;
        }
    }
    for (let k = 0; k < 4; k++) {
        if (av[o + k] !== _a[k] || bv[o + k] !== _b[k]) changed = true;
    }
    if (!changed) return false;
    av.set(_a, o);
    bv.set(_b, o);
    fv[index] = fadeStart;
    return true;
}

const SKIN_ATTRS = [A_ATTR, B_ATTR, FADE_ATTR, TURRET_ATTR, ALT_ATTR, EMBER_ATTR];

/** uploads the clip state of the first `count` instances (none given: all of the capacity) */
export function flagInstancedSkinUpload(mesh: InstancedMesh, count?: number): void {
    for (const name of SKIN_ATTRS) {
        const attr = mesh.geometry.getAttribute(name) as InstancedBufferAttribute | undefined;
        if (!attr) continue;
        attr.clearUpdateRanges();
        if (count !== undefined) attr.addUpdateRange(0, count * attr.itemSize);
        attr.needsUpdate = true;
    }
}

// ── CPU side: stuck arrows ride a bone ───────────────────────────────────────

const _m0 = new Matrix4();
const _m1 = new Matrix4();
const _mB = new Matrix4();

/** One baked bone matrix of `play` at time `t`, frames lerped like the shader does. */
function clipBone(skin: InstancedSkinData, play: ClipPlay, bone: number, t: number, out: Matrix4): Matrix4 {
    const clip = skin.clips[play.role];
    if (!clip) return out.identity();
    let f = clipSeconds(play, t) * clip.fps;
    f = clip.loop ? ((f % (clip.frames - 1)) + (clip.frames - 1)) % (clip.frames - 1) : Math.min(Math.max(f, 0), clip.frames - 1);
    const f0 = Math.floor(f);
    const f1 = Math.min(f0 + 1, clip.frames - 1);
    const a = f - f0;
    const data = skin.texture.image.data as Float32Array;
    const width = skin.bones * 4;
    _m0.fromArray(data, ((clip.row + f0) * width + bone * 4) * 4);
    _m1.fromArray(data, ((clip.row + f1) * width + bone * 4) * 4);
    for (let k = 0; k < 16; k++) out.elements[k] = _m0.elements[k]! * (1 - a) + _m1.elements[k]! * a;
    return out;
}

/** The bone's current skinning matrix for one mech (cross-fade included), proxy-local. */
function boneNow(skin: InstancedSkinData, s: SkinAnimState, bone: number, out: Matrix4): Matrix4 {
    const t = skinTime.value;
    clipBone(skin, s.a, bone, t, out);
    const k = Math.min(1, Math.max(0, (t - s.fadeStart) / FADE_SECONDS));
    if (k < 1 && s.b) {
        clipBone(skin, s.b, bone, t, _mB);
        for (let i = 0; i < 16; i++) out.elements[i] = out.elements[i]! * k + _mB.elements[i]! * (1 - k);
    }
    return out;
}

const _pA = new Vector3();
const _pB = new Vector3();
const _sA = new Vector3();
const _sB = new Vector3();
const _qA = new Quaternion();
const _qB = new Quaternion();

/**
 * {@link boneNow}, but a fade between two clips blends position, rotation (slerp)
 * and scale apart instead of averaging the matrices' numbers — averaging two
 * rotations shrinks the bone mid-fade, and a shaft stored on that shrunk bone
 * kept the inverse of the shrink for good (archer arrows grown ballista-sized).
 */
function boneNowRigid(skin: InstancedSkinData, s: SkinAnimState, bone: number, out: Matrix4): Matrix4 {
    const t = skinTime.value;
    const k = Math.min(1, Math.max(0, (t - s.fadeStart) / FADE_SECONDS));
    if (k >= 1 || !s.b) return clipBone(skin, s.a, bone, t, out);
    clipBone(skin, s.a, bone, t, out).decompose(_pA, _qA, _sA);
    clipBone(skin, s.b, bone, t, _mB).decompose(_pB, _qB, _sB);
    _pA.lerp(_pB, 1 - k);
    _qA.slerp(_qB, 1 - k);
    _sA.lerp(_sB, 1 - k);
    return out.compose(_pA, _qA, _sA);
}

/** Live bone followers (proxy children) that {@link updateInstancedSkinBones} keeps posed. */
const followers = new Set<Object3D>();
const _v = new Vector3();
const _best = new Vector3();
const _skin = new Matrix4();
/** at most this many vertices are tested per hit */
const PICK_SAMPLES = 1500;

/**
 * The bone a stuck arrow should ride on a GPU-skinned mech: the dominant bone of
 * the posed vertex nearest `worldPoint`, as a child of the proxy that follows that
 * bone every frame — so shafts fall with a death clip instead of hanging where
 * the unit stood. Null when the proxy isn't GPU-skinned.
 */
/**
 * The bone under a world point on a GPU-skinned mech, as a follower object the
 * shaft can ride. With `coreSeat`, only the body counts ({@link InstancedSkinData.coreVertex}):
 * the nearest body vertex is picked and its world position written to `coreSeat`,
 * so a big bolt that struck a leg sits in the body instead. Without core data
 * `coreSeat` is left untouched.
 */
export function instancedSkinBoneAt(
    proxy: Object3D,
    worldPoint: Vector3,
    skin: InstancedSkinData,
    coreSeat?: Vector3,
    /** false: any vertex counts (a small arrow), and its posed position still goes to `coreSeat` */
    coreOnly = true,
): Object3D | null {
    if (!proxy.userData.instancedSkin) return null;
    const s = stateOf(proxy);
    const pos = skin.geometry.getAttribute('position');
    const idx = skin.geometry.getAttribute('skinIndex');
    const wts = skin.geometry.getAttribute('skinWeight');
    if (!pos || !idx || !wts) return null;
    proxy.updateMatrixWorld(true);
    const core = coreSeat && coreOnly ? skin.coreVertex : undefined;
    const step = Math.max(1, Math.floor(pos.count / PICK_SAMPLES));
    let bestD = Infinity;
    let bestI = -1;
    for (let i = 0; i < pos.count; i += step) {
        if (core && !core[i]) continue;
        _best.set(0, 0, 0);
        for (let k = 0; k < 4; k++) {
            const w = wts.getComponent(i, k);
            if (w <= 0) continue;
            boneNow(skin, s, idx.getComponent(i, k), _skin);
            _v.fromBufferAttribute(pos, i).applyMatrix4(_skin).multiplyScalar(w);
            _best.add(_v);
        }
        const d = _best.applyMatrix4(proxy.matrixWorld).distanceToSquared(worldPoint);
        if (d < bestD) {
            bestD = d;
            bestI = i;
            if (coreSeat) coreSeat.copy(_best);
        }
    }
    if (bestI < 0) return core ? instancedSkinBoneAt(proxy, worldPoint, skin, coreSeat, false) : null;
    let bone = 0;
    let top = -1;
    for (let k = 0; k < 4; k++) {
        const w = wts.getComponent(bestI, k);
        if (w > top) {
            top = w;
            bone = idx.getComponent(bestI, k);
        }
    }
    const byBone = (proxy.userData.skinBones ??= {}) as Record<number, Object3D>;
    let f = byBone[bone];
    if (!f) {
        f = new Object3D();
        f.name = `skinBone${bone}`;
        f.matrixAutoUpdate = false;
        f.userData.skinBone = { bone, skin };
        proxy.add(f);
        byBone[bone] = f;
        followers.add(f);
    }
    // the shaft is stored against this pose: a clean one, never the shrunk mid-fade average
    boneNowRigid(skin, s, bone, f.matrix);
    f.updateMatrixWorld(true);
    return f;
}

const _attack = new Matrix4();
const _joint = new Vector3();
const _turretT = new Matrix4();
const _turretR = new Matrix4();
const _turretM = new Matrix4();

/** Chimney `i` (InstancedSkinData.smokes) in its live pose, world. Render-only. */
export function instancedSkinSmokeWorld(proxy: Object3D, skin: InstancedSkinData, i: number, out: Vector3): Vector3 | null {
    const smoke = skin.smokes?.[i];
    if (!smoke || !proxy.userData.instancedSkin) return null;
    boneNow(skin, stateOf(proxy), smoke.bone, _attack);
    proxy.updateWorldMatrix(true, false);
    return out.copy(smoke.point).applyMatrix4(_attack).applyMatrix4(proxy.matrixWorld);
}

/** Where an impaled kill rides right now (InstancedSkinData.gore: tusk `i`, any i), world. Render-only. */
export function instancedSkinGoreWorld(proxy: Object3D, skin: InstancedSkinData, i: number, out: Vector3): Vector3 | null {
    if (!skin.gore || !proxy.userData.instancedSkin) return null;
    boneNow(skin, stateOf(proxy), skin.gore.bone, _attack);
    proxy.updateWorldMatrix(true, false);
    return out.copy(skin.gore.points[i % skin.gore.points.length]!).applyMatrix4(_attack).applyMatrix4(proxy.matrixWorld);
}

const _claw = new Vector3();

/** Where a carried kill hangs right now (InstancedSkinData.clutch: between the claws), world. Render-only. */
export function instancedSkinClutchWorld(proxy: Object3D, skin: InstancedSkinData, out: Vector3): Vector3 | null {
    if (!skin.clutch || !proxy.userData.instancedSkin) return null;
    const s = stateOf(proxy);
    out.set(0, 0, 0);
    for (const c of skin.clutch) {
        boneNow(skin, s, c.bone, _attack);
        out.add(_claw.copy(c.point).applyMatrix4(_attack));
    }
    proxy.updateWorldMatrix(true, false);
    return out.divideScalar(skin.clutch.length).applyMatrix4(proxy.matrixWorld);
}

/** the turret's current turn relative to the hull (rad; see setInstancedSkinTurret) */
export function instancedSkinTurretYaw(proxy: Object3D): number {
    return proxy.userData.instancedSkin ? stateOf(proxy).turret : 0;
}

/**
 * Where a GPU-skinned mech's AttackNode is right now (world) — follows the bone
 * through its clips, e.g. the wizard's staff tip while he twirls. Render-only:
 * the sim keeps its fixed, measured muzzle. With ModelSpec.beamBones: midway between
 * those joints (the monk's two hands). Null when the model has neither.
 */
export function instancedSkinAttackWorld(proxy: Object3D, skin: InstancedSkinData, out: Vector3): Vector3 | null {
    if (!proxy.userData.instancedSkin) return null;
    const s = stateOf(proxy);
    if (skin.beamJoints) {
        out.set(0, 0, 0);
        for (const joint of skin.beamJoints) {
            boneNow(skin, s, joint.bone, _attack);
            out.add(_joint.copy(joint.point).applyMatrix4(_attack));
        }
        proxy.updateWorldMatrix(true, false);
        return out.divideScalar(skin.beamJoints.length).applyMatrix4(proxy.matrixWorld);
    }
    if (!skin.attack) return null;
    boneNow(skin, s, skin.attack.bone, _attack);
    // riding a turret (the bull's head): turned with it, as the shader turns its vertices
    if (skin.turret && (s.turret !== 0 || s.turretPitch !== 0) && ((skin.turret.mask >> skin.attack.bone) & 1) === 1) {
        boneNow(skin, s, skin.turret.bone, _turretT);
        _turretR
            .copy(_turretT)
            .multiply(_turretM.makeTranslation(skin.turret.pivot.x, skin.turret.pivot.y, skin.turret.pivot.z))
            .multiply(_turretM.makeRotationY(s.turret))
            .multiply(_turretM.makeRotationX(-s.turretPitch))
            .multiply(_turretM.makeTranslation(-skin.turret.pivot.x, -skin.turret.pivot.y, -skin.turret.pivot.z))
            .multiply(_turretM.copy(_turretT).invert());
        _attack.premultiply(_turretR);
    }
    proxy.updateWorldMatrix(true, false);
    return out.copy(skin.attack.point).applyMatrix4(_attack).applyMatrix4(proxy.matrixWorld);
}

/**
 * Foot `i` (see InstancedSkinData.feet) in its live pose: world position into `out`,
 * returns its height above the model's base in GLB units (so thresholds don't depend on
 * how big the unit is drawn). Null when not GPU-skinned. Render-only.
 */
export function instancedSkinFoot(proxy: Object3D, skin: InstancedSkinData, i: number, out: Vector3): number | null {
    const foot = skin.feet?.[i];
    if (!foot || !proxy.userData.instancedSkin) return null;
    boneNow(skin, stateOf(proxy), foot.bone, _attack);
    out.copy(foot.point).applyMatrix4(_attack);
    const h = out.y / (skin.rootPerModel || 1);
    proxy.updateWorldMatrix(true, false);
    out.applyMatrix4(proxy.matrixWorld);
    return h;
}

/** Pose every bone follower for this frame (after the skin clock advanced). */
function updateInstancedSkinBones(): void {
    for (const f of followers) {
        const proxy = f.parent;
        if (!proxy) {
            followers.delete(f);
            continue;
        }
        const { bone, skin } = f.userData.skinBone as { bone: number; skin: InstancedSkinData };
        boneNow(skin, stateOf(proxy), bone, f.matrix);
        f.matrixWorldNeedsUpdate = true;
    }
}
