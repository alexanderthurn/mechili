import { MAX_GAIT_RATIO } from './gait';
import {
    AnimationMixer,
    AnimationUtils,
    Box3,
    Bone,
    Group,
    LoopOnce,
    LoopRepeat,
    MathUtils,
    Mesh,
    MeshStandardMaterial,
    SkinnedMesh,
    Vector3,
    type AnimationAction,
    type AnimationClip,
    type Object3D,
} from 'three';
import { clone as skeletonClone } from 'three/addons/utils/SkeletonUtils.js';
import { getGltfLoader } from '../engine/gltfLoader';
import { applyTextureBudget, modelTextureBudget } from './textureBudget';
import type { BattleTeam } from './units';
import { MODEL_SPECS, modelBuildKey, proceduralModelHeights, type ModelSpec } from './unitModels';
import { onAssetOverlaySwitch } from './assets';
import { disposeScene } from '../engine/disposeScene';

/**
 * Pick a clip when the exporter names them uselessly (NlaTrack / NlaTrack.001).
 * `longest` / `shortest` by duration; or a substring of the clip name; or index.
 */
export type ClipPick = 'longest' | 'shortest' | number | string;

/** Seconds window inside an authored clip (inclusive start, exclusive-ish end via subclip). */
export type ClipTimeRange = { start: number; end: number };

/** One clip role of a rigged model. */
export interface AnimClip {
    /**
     * Which clip: a substring of its name (`"walk"`, `"pitch_baseball"`),
     * `"longest"` / `"shortest"` by duration, or an index.
     */
    clip: ClipPick;
    /** Playback rate (default 1). Higher = less slide on walks, faster long swings. */
    speed?: number;
}

/**
 * Battle animation of a rigged GLB (`"animation"` in `assets/data/models/<id>.jsonc`).
 * A model with this block is driven by an AnimationMixer instead of an
 * InstancedMesh; it needs `"skinned": true` — unless it sets `"instancedSkin"`,
 * then the clips are baked for GPU skinning in the instance pools ({@link instancedSkin}).
 */
export interface ModelAnimation {
    /** Locomotion loop (swagger / walk / run). */
    walk: AnimClip & {
        /** Keep only this time window of the clip (seconds). */
        range?: ClipTimeRange;
        /**
         * Ground one loop covers, in GLB units (a wheel: 2π × its radius). Instanced-skin
         * units then roll exactly with the ground at any speed and size — UnitType.walkAnimRate
         * is not used.
         */
        stride?: number;
    };
    /** Standing / hovering loop — instanced-skin models only so far. */
    idle?: AnimClip;
    /** Locomotion while lifted into the air (Sky Lift) — instanced-skin ground units; falls back to walk. */
    fly?: AnimClip;
    /** One-shot attack; omit if the asset has none. */
    fire?: AnimClip & {
        /** Keep only this time window of the clip (seconds). */
        range?: ClipTimeRange;
        /**
         * Keep the attack playing even if the mesh moves (crowd jostle / turn).
         * Melee windups need this — by default the attack is dropped as soon
         * as the unit relocates so long attack poses don't stick after the swing.
         */
        hold?: boolean;
        /**
         * Seconds into the clip (authored time, before `speed`) where the blow lands.
         * Instanced-skin units start the clip that much ahead of the attack, so the
         * hit shows when the damage happens instead of a wind-up later.
         */
        hitAt?: number;
    };
    /**
     * The attack while on the move (a knight hewing at the gallop) — instanced-skin models
     * only. Played instead of `fire` when the unit is walking as the attack starts, and not
     * cut when it walks on. Timed like `fire`: its blow at the same `fire.hitAt` (scaled by
     * its own `speed`). Omit and moving units use `fire`.
     */
    fireWalk?: AnimClip;
    /** One-shot blessing (a monk's prayer as he heals those around him: UnitType talent healPulse) — instanced-skin models only. */
    heal?: AnimClip;
    /** One-shot death / tip-over clip; omit to keep the procedural death tip. */
    death?: AnimClip & {
        /**
         * Where the clip lays the body in model XZ (rest forward −Z). Used to
         * turn the body so the fall lines up with the killing blow
         * (ogre `fall`: head travels toward −X, the character's left).
         */
        fallLocal?: { x: number; z: number };
        /** false: die facing where it stood — no turn toward the blow (a machine's collapse) */
        turn?: boolean;
    };
}

/** A model spec that has battle animation — orientation, scale and file come from the spec. */
type AnimSpec = ModelSpec & { animation: ModelAnimation };

/**
 * Rigged units: every model in {@link MODEL_SPECS} with an `"animation"`
 * block. Clip picks tolerate Tripo/Cascadeur-style `NlaTrack` names.
 * Mutated in place when a level changes the model data.
 */
export const ANIM_SPECS: Record<string, AnimSpec> = {};

function syncAnimSpecs(): void {
    for (const id of Object.keys(ANIM_SPECS)) delete ANIM_SPECS[id];
    for (const [id, spec] of Object.entries(MODEL_SPECS)) {
        // instanced-skin models bake their clips into the instance pools instead
        if (spec.animation && !spec.instancedSkin) ANIM_SPECS[id] = spec as AnimSpec;
    }
}
syncAnimSpecs();

interface Template {
    root: Object3D;
    walk: AnimationClip;
    fire: AnimationClip | null;
    death: AnimationClip | null;
    walkSpeed: number;
    fireSpeed: number;
    deathSpeed: number;
    fireHold: boolean;
    deathFallLocalX: number;
    deathFallLocalZ: number;
    /**
     * Holder-local shift applied to the inner model while anims are weighted,
     * so walk/fire feet sit on the sim origin. Bind/T-pose uses weight 0 (no shift).
     */
    footAlignX: number;
    footAlignZ: number;
}

const templates = new Map<string, Template>();
const loader = getGltfLoader();

/** Seconds to blend walk ↔ fire / death (hard cuts read as pops on big rigs). */
const ANIM_FADE = 0.22;

interface Instance {
    mixer: AnimationMixer;
    walk: AnimationAction;
    fire: AnimationAction | null;
    death: AnimationAction | null;
    /** Animated root (child of the unit proxy Group). */
    root: Object3D;
    /** Authored walk clip rate at full unit speed. */
    baseWalkSpeed: number;
    /** Authored fire clip rate (long slash clips need >1). */
    baseFireSpeed: number;
    baseDeathSpeed: number;
    /** When true, crowd jostle does not cancel an in-progress fire clip. */
    fireHold: boolean;
    deathFallLocalX: number;
    deathFallLocalZ: number;
    /** UnitType.speed — walk timeScale scales with groundSpeed / this. */
    nominalSpeed: number;
    /** Smoothed groundSpeed / nominalSpeed. */
    speedRatio: number;
    /** False until we have a valid last xz (avoids a spawn-frame speed spike). */
    hasLastPos: boolean;
    lastX: number;
    lastZ: number;
    firing: boolean;
    /** Playing the death one-shot — freezes locomotion until the mixer is gone. */
    dying: boolean;
    /** When set (homepage showcase), ignore motion and keep this walk weight. */
    walkLock: number | null;
    /** Inner model rest translation (bind / T-pose seat). */
    baseInnerX: number;
    baseInnerZ: number;
    footAlignX: number;
    footAlignZ: number;
}

const instances: Instance[] = [];
const instanceByRoot = new WeakMap<Object3D, Instance>();
const _worldPos = new Vector3();
const _footA = new Vector3();
const _footB = new Vector3();

export function hasAnimatedModel(id: string): boolean {
    return templates.has(id);
}

/** Midpoint of L/R foot in holder space (holder assumed unmoved). */
function midFootInHolder(holder: Object3D): { x: number; z: number } | null {
    let skinned: SkinnedMesh | undefined;
    let lFoot: Bone | undefined;
    let rFoot: Bone | undefined;
    holder.traverse((o) => {
        if ((o as SkinnedMesh).isSkinnedMesh) skinned = o as SkinnedMesh;
        if (o instanceof Bone) {
            if (o.name === 'L_Foot') lFoot = o;
            if (o.name === 'R_Foot') rFoot = o;
        }
    });
    if (!skinned || !lFoot || !rFoot) return null;
    holder.updateMatrixWorld(true);
    skinned.skeleton.update();
    lFoot.getWorldPosition(_footA);
    rFoot.getWorldPosition(_footB);
    return { x: (_footA.x + _footB.x) * 0.5, z: (_footA.z + _footB.z) * 0.5 };
}

/**
 * How far to shift the inner model while the walk clip plays so feet sit on
 * the holder origin. Restores bind pose afterward so the template stays T-pose.
 */
function measureFootAlign(holder: Group, walk: AnimationClip): { x: number; z: number } {
    const mixer = new AnimationMixer(holder);
    const act = mixer.clipAction(walk);
    act.setEffectiveWeight(1);
    act.play();
    mixer.setTime(0);
    const mid = midFootInHolder(holder);
    mixer.stopAllAction();
    // Put bones back to bind so deploy / idle still shows T-pose.
    holder.traverse((o) => {
        const sk = o as SkinnedMesh;
        if (sk.isSkinnedMesh) sk.skeleton.pose();
    });
    holder.updateMatrixWorld(true);
    if (!mid) return { x: 0, z: 0 };
    return { x: -mid.x, z: -mid.z };
}

/**
 * Object stuck arrows should parent to. For animated units this is the anim
 * holder that receives foot-align — the empty proxy alone leaves shafts floating.
 */
export function stuckBoltAttachOf(proxy: Object3D): Object3D {
    const inst = instanceForProxy(proxy);
    return inst?.root ?? proxy;
}

const _boneVtx = new Vector3();
/** at most this many skinned vertices are tested per hit (strided over big meshes) */
const BONE_PICK_SAMPLES = 1500;

/**
 * The bone a stuck arrow should ride: the most-weighted bone of the skinned
 * vertex nearest to `worldPoint`, in the pose playing right now. Arrows parented
 * to the animated root stayed where the standing body was while a death clip
 * threw the body down; on a bone they fall, twist and land with it. Null when
 * `attachRoot` isn't an animated unit (static models keep the root).
 */
export function stuckBoltBoneAt(attachRoot: Object3D, worldPoint: Vector3): Object3D | null {
    const inst = instanceByRoot.get(attachRoot);
    if (!inst) return null;
    attachRoot.updateMatrixWorld(true);
    let bestBone: Object3D | null = null;
    let bestD = Infinity;
    attachRoot.traverse((o) => {
        const sk = o as SkinnedMesh;
        if (!sk.isSkinnedMesh) return;
        const pos = sk.geometry.attributes.position;
        const skinIndex = sk.geometry.attributes.skinIndex;
        const skinWeight = sk.geometry.attributes.skinWeight;
        if (!pos || !skinIndex || !skinWeight) return;
        const step = Math.max(1, Math.floor(pos.count / BONE_PICK_SAMPLES));
        let bestI = -1;
        let meshBestD = bestD;
        for (let i = 0; i < pos.count; i += step) {
            sk.getVertexPosition(i, _boneVtx).applyMatrix4(sk.matrixWorld);
            const d = _boneVtx.distanceToSquared(worldPoint);
            if (d < meshBestD) {
                meshBestD = d;
                bestI = i;
            }
        }
        if (bestI < 0) return;
        let w = -1;
        let boneIndex = -1;
        for (let k = 0; k < 4; k++) {
            const wk = skinWeight.getComponent(bestI, k);
            if (wk > w) {
                w = wk;
                boneIndex = skinIndex.getComponent(bestI, k);
            }
        }
        const bone = sk.skeleton.bones[boneIndex];
        if (!bone) return;
        bestD = meshBestD;
        bestBone = bone;
    });
    return bestBone;
}

/** Blend foot align with current anim weights (0 = T-pose seat, 1 = walk seat). */
function applyFootAlign(inst: Instance): void {
    // Shift the anim holder (not its inner child) so world scale / AABB seating
    // stay correct and stuck bolts parented here ride the stance.
    const w = Math.min(
        1,
        Math.max(
            inst.walk.getEffectiveWeight(),
            inst.fire?.getEffectiveWeight() ?? 0,
            inst.death?.getEffectiveWeight() ?? 0,
        ),
    );
    inst.root.position.x = inst.baseInnerX + inst.footAlignX * w;
    inst.root.position.z = inst.baseInnerZ + inst.footAlignZ * w;
}

/** Yaw, scale to `height`, center x/z, sit base at y=0 (mirrors the static path). */
function normalize(
    root: Object3D,
    height: number,
    yaw: number,
    pitch?: number,
    roll?: number,
    offset?: { x?: number; y?: number; z?: number },
): Group {
    const holder = new Group();
    root.rotation.y = yaw;
    if (pitch !== undefined) root.rotation.x = pitch;
    if (roll !== undefined) root.rotation.z = roll;
    holder.add(root);
    let box = new Box3().setFromObject(holder);
    const size = box.getSize(new Vector3());
    const s = size.y > 0 ? height / size.y : 1;
    root.scale.multiplyScalar(s);
    box = new Box3().setFromObject(holder);
    const c = box.getCenter(new Vector3());
    root.position.x -= c.x;
    root.position.z -= c.z;
    root.position.y -= box.min.y;
    if (offset) {
        if (offset.x !== undefined) root.position.x += offset.x;
        if (offset.y !== undefined) root.position.y += offset.y;
        if (offset.z !== undefined) root.position.z += offset.z;
    }
    return holder;
}

function prepareMaterials(scene: Object3D): void {
    scene.traverse((o) => {
        const mesh = o as Mesh;
        if (!mesh.isMesh) return;
        const mats = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
        const prepared = mats.map((m) => {
            const c = (m as MeshStandardMaterial).clone();
            if (typeof c.metalness === 'number') c.metalness = Math.min(c.metalness, 0.6);
            c.envMapIntensity = 1.1;
            return c;
        });
        mesh.material = Array.isArray(mesh.material) ? prepared : prepared[0]!;
        mesh.castShadow = true;
        mesh.receiveShadow = true;
    });
}

/**
 * Pin Root/Hip position tracks to one shared seat (walk's first frame) so
 * clip swaps don't teleport the mesh. Horizontal locomotion is owned by the sim.
 * `preserveY` keeps each clip's vertical hip motion (needed for death falls).
 */
function pinSharedRootPositions(
    clips: AnimationClip[],
    boneNames: string[],
    opts?: { preserveY?: boolean },
): void {
    const names = boneNames.filter(Boolean);
    if (clips.length === 0 || names.length === 0) return;
    const ref = new Map<string, [number, number, number]>();
    for (const bone of names) {
        const track = clips[0]!.tracks.find((t) => t.name === `${bone}.position`);
        if (!track || track.values.length < 3) continue;
        ref.set(bone, [track.values[0]!, track.values[1]!, track.values[2]!]);
    }
    const preserveY = !!opts?.preserveY;
    for (const clip of clips) {
        for (const track of clip.tracks) {
            const bone = names.find((n) => track.name === `${n}.position`);
            if (!bone) continue;
            const seat = ref.get(bone);
            if (!seat) continue;
            const [sx, sy, sz] = seat;
            const y0 = track.values[1] ?? sy;
            for (let i = 0; i < track.values.length; i += 3) {
                track.values[i] = sx;
                track.values[i + 2] = sz;
                track.values[i + 1] = preserveY ? sy + (track.values[i + 1]! - y0) : sy;
            }
        }
    }
}

function rootBoneName(root: Object3D): string {
    let skinned: SkinnedMesh | undefined;
    root.traverse((o) => {
        if ((o as SkinnedMesh).isSkinnedMesh) skinned = o as SkinnedMesh;
    });
    const bones = skinned?.skeleton.bones ?? [];
    const root0 = bones.find((b: Bone) => !(b.parent instanceof Bone)) ?? bones[0];
    return root0?.name ?? 'Root';
}

/** Hip (or similar) usually carries authored locomotion under Root. */
function locomotionBoneNames(root: Object3D): string[] {
    const rootName = rootBoneName(root);
    const names = [rootName];
    let skinned: SkinnedMesh | undefined;
    root.traverse((o) => {
        if ((o as SkinnedMesh).isSkinnedMesh) skinned = o as SkinnedMesh;
    });
    for (const b of skinned?.skeleton.bones ?? []) {
        const n = b.name;
        if (/^(hip|hips|pelvis)$/i.test(n) && !names.includes(n)) names.push(n);
    }
    return names;
}

function pickClip(clips: AnimationClip[], pick: ClipPick, role: string): AnimationClip {
    if (clips.length === 0) throw new Error(`no animation clips for ${role}`);
    if (typeof pick === 'number') {
        const c = clips[pick];
        if (!c) throw new Error(`clip index ${pick} missing for ${role}`);
        return c;
    }
    if (pick === 'longest') {
        return clips.reduce((a, b) => (b.duration >= a.duration ? b : a));
    }
    if (pick === 'shortest') {
        return clips.reduce((a, b) => (b.duration <= a.duration ? b : a));
    }
    const lower = pick.toLowerCase();
    const byName = clips.find((c) => c.name.toLowerCase().includes(lower));
    if (!byName) {
        throw new Error(`no clip matching "${pick}" for ${role} (have: ${clips.map((c) => c.name).join(', ')})`);
    }
    return byName;
}

/** Trim a clip to [start, end] seconds via {@link AnimationUtils.subclip} (30 fps). */
function trimClipRange(clip: AnimationClip, name: string, range?: ClipTimeRange): AnimationClip {
    if (!range) {
        const c = clip.clone();
        c.name = name;
        return c;
    }
    const fps = 30;
    const start = Math.max(0, range.start) * fps;
    const end = Math.max(start + 1e-3, Math.min(clip.duration, range.end)) * fps;
    const trimmed = AnimationUtils.subclip(clip, name, start, end, fps);
    trimmed.name = name;
    return trimmed;
}

/** {@link modelBuildKey} each rigged model was last loaded (or attempted) with */
const loadedKeys = new Map<string, string>();
const loadsInFlight = new Set<Promise<void>>();
/** the full load has run (boot) — until then there is nothing to reload */
let modelsRequested = false;

export function loadAnimatedModels(
    heights: Readonly<Record<string, number>>,
    /** reload pass: only these ids (default: every rigged model) */
    only?: ReadonlySet<string>,
): Promise<void> {
    if (!only) modelsRequested = true;
    const load = loadAnimatedModelsNow(heights, only);
    loadsInFlight.add(load);
    void load.finally(() => loadsInFlight.delete(load));
    return load;
}

async function loadAnimatedModelsNow(
    heights: Readonly<Record<string, number>>,
    only: ReadonlySet<string> | undefined,
): Promise<void> {
    const textureBudget = modelTextureBudget();
    await Promise.all(
        Object.entries(ANIM_SPECS)
            .filter(([id]) => !only || only.has(id))
            .map(async ([id, spec]) => {
                const anim = spec.animation;
                loadedKeys.set(id, modelBuildKey(spec, heights[id]));
                try {
                    if (!spec.url) throw new Error('model file is not in the asset manifest or the level');
                    const gltf = await loader.loadAsync(spec.url);
                    if (textureBudget) applyTextureBudget(gltf.scene, textureBudget);
                    const clips = gltf.animations.slice();
                    if (clips.length === 0) {
                        throw new Error('GLB has no animations');
                    }
                    const walkSrc = pickClip(clips, anim.walk.clip, 'walk');
                    const fireSrc = anim.fire ? pickClip(clips, anim.fire.clip, 'fire') : null;
                    const deathSrc = anim.death ? pickClip(clips, anim.death.clip, 'death') : null;
                    // Clone/trim so pinSharedRootPositions doesn't mutate the loader cache.
                    const walk = trimClipRange(walkSrc, 'walk', anim.walk.range);
                    const fire = fireSrc ? trimClipRange(fireSrc, 'fire', anim.fire?.range) : null;
                    const death = deathSrc ? trimClipRange(deathSrc, 'death') : null;

                    const prepared = skeletonClone(gltf.scene);
                    prepareMaterials(prepared);
                    const bone = rootBoneName(prepared);
                    const locoBones = locomotionBoneNames(prepared);
                    const clipsToPin = fire ? [walk, fire] : [walk];
                    pinSharedRootPositions(clipsToPin, locoBones);
                    // Death keeps Hip Y collapse so the body settles onto the lawn.
                    if (death) pinSharedRootPositions([walk, death], locoBones, { preserveY: true });

                    const h = (heights[id] || 1) * (spec.scale ?? 1);
                    // No static offset — footAlign blends bind vs walk seats at runtime.
                    const root = normalize(prepared, h, spec.yaw, spec.pitch, spec.roll, spec.offset);
                    const footAlign = measureFootAlign(root, walk);
                    const fallLocal = anim.death?.fallLocal ?? { x: 0, z: -1 };
                    templates.set(id, {
                        root,
                        walk,
                        fire,
                        death,
                        walkSpeed: anim.walk.speed ?? 1,
                        fireSpeed: anim.fire?.speed ?? 1,
                        deathSpeed: anim.death?.speed ?? 1,
                        fireHold: !!anim.fire?.hold,
                        deathFallLocalX: fallLocal.x,
                        deathFallLocalZ: fallLocal.z,
                        footAlignX: footAlign.x,
                        footAlignZ: footAlign.z,
                    });
                    console.info(
                        `[unitAnimated] '${id}' ready (root='${bone}', pin=[${locoBones.join(',')}],` +
                            ` footAlign=(${footAlign.x.toFixed(2)},${footAlign.z.toFixed(2)}), walk=${walk.duration.toFixed(2)}s` +
                            `@${(anim.walk.speed ?? 1).toFixed(2)}x` +
                            (anim.walk.range
                                ? ` trim=${anim.walk.range.start.toFixed(2)}-${anim.walk.range.end.toFixed(2)}`
                                : '') +
                            (fire
                                ? `, fire=${fire.duration.toFixed(2)}s@${(anim.fire?.speed ?? 1).toFixed(2)}x` +
                                  (anim.fire?.range
                                      ? ` trim=${anim.fire.range.start.toFixed(2)}-${anim.fire.range.end.toFixed(2)}`
                                      : '')
                                : '') +
                            (death
                                ? `, death=${death.duration.toFixed(2)}s@${(anim.death?.speed ?? 1).toFixed(2)}x`
                                : '') +
                            `; clips: ${clips.map((c) => `${c.name}:${c.duration.toFixed(2)}`).join(', ')})`,
                    );
                } catch (e) {
                    console.error(`[unitAnimated] '${id}' FAILED; will fall back to static/procedural`, e);
                }
            }),
    );
}

/**
 * Fresh skinned clone with its own mixer. Walk loops; fire is one-shot on demand.
 * Returns null if no template loaded.
 * @param nominalSpeed UnitType.speed — walk playback scales with ground speed / this.
 */
export function cloneAnimatedModel(
    id: string,
    _team?: BattleTeam,
    nominalSpeed = 0,
): Group | null {
    const t = templates.get(id);
    if (!t) return null;
    const root = skeletonClone(t.root) as Group;
    // Materials were prepared on the template; clone materials so level tint is per-pack.
    root.traverse((o) => {
        const mesh = o as Mesh;
        if (!mesh.isMesh) return;
        const mats = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
        const cloned = mats.map((m) => (m as MeshStandardMaterial).clone());
        mesh.material = Array.isArray(mesh.material) ? cloned : cloned[0]!;
    });

    const mixer = new AnimationMixer(root);
    const walk = mixer.clipAction(t.walk);
    walk.setLoop(LoopRepeat, Infinity);
    walk.timeScale = t.walkSpeed;
    walk.play();
    walk.setEffectiveWeight(0);

    let fire: AnimationAction | null = null;
    if (t.fire) {
        fire = mixer.clipAction(t.fire);
        fire.setLoop(LoopOnce, 1);
        fire.clampWhenFinished = true;
        fire.timeScale = t.fireSpeed;
        fire.setEffectiveWeight(0);
    }

    let death: AnimationAction | null = null;
    if (t.death) {
        death = mixer.clipAction(t.death);
        death.setLoop(LoopOnce, 1);
        death.clampWhenFinished = true;
        death.timeScale = t.deathSpeed;
        death.setEffectiveWeight(0);
        death.enabled = false; // only enable when playUnitDeathAnim runs
    }

    const inst: Instance = {
        mixer,
        walk,
        fire,
        death,
        root,
        baseWalkSpeed: t.walkSpeed,
        baseFireSpeed: t.fireSpeed,
        baseDeathSpeed: t.deathSpeed,
        fireHold: t.fireHold,
        deathFallLocalX: t.deathFallLocalX,
        deathFallLocalZ: t.deathFallLocalZ,
        nominalSpeed: Math.max(0, nominalSpeed),
        speedRatio: 1,
        hasLastPos: false,
        lastX: 0,
        lastZ: 0,
        firing: false,
        dying: false,
        walkLock: null,
        // Foot-align shifts the holder; keep the authored inner centering intact.
        baseInnerX: root.position.x,
        baseInnerZ: root.position.z,
        footAlignX: t.footAlignX,
        footAlignZ: t.footAlignZ,
    };
    mixer.addEventListener('finished', (e) => {
        if (e.action === inst.fire) {
            inst.firing = false;
            // Ease back toward idle/walk instead of a hard cut off the pitch.
            inst.fire?.fadeOut(ANIM_FADE);
            if (!inst.dying && !inst.walk.isRunning()) {
                inst.walk.reset();
                inst.walk.play();
            }
            if (!inst.dying) inst.walk.fadeIn(ANIM_FADE);
        }
    });
    instances.push(inst);
    instanceByRoot.set(root, inst);
    return root;
}

function instanceForProxy(proxy: Object3D): Instance | null {
    for (const child of proxy.children) {
        const inst = instanceByRoot.get(child);
        if (inst) return inst;
    }
    return null;
}

/**
 * Clear a death pose so a recycled mesh can walk again (placement / next round).
 * Meshes outlive the battle; without this the fall clip stays clamped on forever.
 */
export function resetAnimatedUnit(proxy: Object3D): void {
    const inst = instanceForProxy(proxy);
    if (!inst) return;
    inst.dying = false;
    inst.firing = false;
    inst.hasLastPos = false;
    inst.speedRatio = 1;
    if (inst.death) {
        inst.death.stop();
        inst.death.setEffectiveWeight(0);
        inst.death.enabled = false;
        inst.death.time = 0;
    }
    if (inst.fire) {
        inst.fire.stop();
        inst.fire.setEffectiveWeight(0);
    }
    inst.walk.reset();
    inst.walk.setLoop(LoopRepeat, Infinity);
    inst.walk.timeScale = inst.baseWalkSpeed;
    inst.walk.setEffectiveWeight(0);
    inst.walk.play();
    inst.root.position.x = inst.baseInnerX;
    inst.root.position.z = inst.baseInnerZ;
    // Sample one bind frame so the skinned mesh leaves the clamped fall pose.
    inst.mixer.update(0);
}

/** Homepage / preview: force swagger on (1) or idle bind (0). */
export function lockAnimatedWalk(root: Object3D, weight: number): void {
    const inst = instanceByRoot.get(root);
    if (!inst) return;
    inst.walkLock = weight;
    if (!inst.firing && !inst.dying) inst.walk.setEffectiveWeight(weight);
}

/** Play the shoot clip on an animated unit proxy (the Group the sim owns). */
export function playUnitFireAnim(proxy: Object3D): void {
    const inst = instanceForProxy(proxy);
    if (inst?.fire && !inst.dying) beginFire(inst);
}

/** True when this animated proxy has a death / fall clip. */
export function hasUnitDeathAnim(proxy: Object3D): boolean {
    return !!instanceForProxy(proxy)?.death;
}

/**
 * Authored fall direction in holder XZ (rest forward −Z), or null if no death clip.
 */
export function unitDeathFallLocal(proxy: Object3D): { x: number; z: number } | null {
    const inst = instanceForProxy(proxy);
    if (!inst?.death) return null;
    return { x: inst.deathFallLocalX, z: inst.deathFallLocalZ };
}

/**
 * Play the death one-shot. Returns wall-clock duration (clip / speed), or 0 if none.
 */
export function playUnitDeathAnim(proxy: Object3D): number {
    const inst = instanceForProxy(proxy);
    if (!inst?.death) return 0;
    inst.dying = true;
    inst.firing = false;
    inst.death.enabled = true;
    inst.death.reset();
    inst.death.timeScale = inst.baseDeathSpeed;
    inst.death.setEffectiveWeight(1);
    inst.death.play();
    const from = inst.fire && inst.fire.getEffectiveWeight() > 0.05 ? inst.fire : inst.walk;
    from.crossFadeTo(inst.death, ANIM_FADE, false);
    const speed = Math.max(1e-4, inst.baseDeathSpeed);
    return inst.death.getClip().duration / speed;
}

function beginFire(inst: Instance): void {
    if (!inst.fire || inst.dying) return;
    inst.firing = true;
    inst.fire.reset();
    inst.fire.timeScale = inst.baseFireSpeed;
    inst.fire.setEffectiveWeight(1);
    inst.fire.play();
    inst.walk.crossFadeTo(inst.fire, ANIM_FADE, false);
}

/**
 * Advance every animated instance: walk weight from motion; fire one-shots
 * finish back into walk/idle. Drop instances whose root left the scene.
 */
export function updateAnimatedUnits(dt: number): void {
    for (let i = instances.length - 1; i >= 0; i--) {
        const inst = instances[i]!;
        if (!inst.root.parent) {
            instanceByRoot.delete(inst.root);
            instances.splice(i, 1);
            continue;
        }

        // Always sample motion — needed to interrupt fire when the pack starts walking.
        inst.root.parent!.getWorldPosition(_worldPos);
        let moved = 0;
        if (!inst.hasLastPos) {
            inst.lastX = _worldPos.x;
            inst.lastZ = _worldPos.z;
            inst.hasLastPos = true;
        } else {
            moved = Math.hypot(_worldPos.x - inst.lastX, _worldPos.z - inst.lastZ);
            inst.lastX = _worldPos.x;
            inst.lastZ = _worldPos.z;
        }

        // Attack pose held the whole clip; break out as soon as they actually
        // move — unless fireHold (melee windups in a scrum get micro-pushed).
        if (inst.firing && !inst.dying && !inst.fireHold && moved > 0.008) {
            inst.firing = false;
            if (inst.fire) {
                inst.fire.fadeOut(ANIM_FADE * 0.6);
            }
            if (!inst.walk.isRunning()) inst.walk.play();
            inst.walk.reset();
            inst.walk.fadeIn(ANIM_FADE * 0.6);
        }

        if (inst.dying) {
            // Death crossfade owns weights; don't yank walk mid-blend.
        } else {
            // Safety: a recycled corpse must not keep the fall clip weighted in.
            if (inst.death && inst.death.enabled && inst.death.getEffectiveWeight() > 0) {
                inst.death.stop();
                inst.death.setEffectiveWeight(0);
                inst.death.enabled = false;
            }
            if (inst.firing) {
                // Fire action weight driven by crossFade / finished handler.
            } else if (inst.walkLock != null) {
                inst.walk.timeScale = inst.baseWalkSpeed;
                inst.walk.setEffectiveWeight(inst.walkLock);
            } else {
                const wantWalk = moved > 0.002;
                const target = wantWalk ? 1 : 0;
                const w = inst.walk.getEffectiveWeight();
                // Gentler than the old 28/12 snap — big units read better easing in/out.
                const rate = target > w ? 10 : 6;
                const next = w + (target - w) * Math.min(1, rate * dt);
                if (!inst.walk.isRunning() && next > 0.02) inst.walk.play();
                inst.walk.setEffectiveWeight(next);

                // Match foot cadence to actual ground speed (debuff / oil / etc.).
                if (inst.nominalSpeed > 1e-6 && dt > 1e-8) {
                    const groundSpeed = moved / dt;
                    const ratio = MathUtils.clamp(groundSpeed / inst.nominalSpeed, 0, MAX_GAIT_RATIO);
                    // Faster speedRatio catch-up when accelerating from a standstill.
                    const catchUp = ratio > inst.speedRatio ? 14 : 8;
                    inst.speedRatio += (ratio - inst.speedRatio) * Math.min(1, catchUp * dt);
                    inst.walk.timeScale =
                        inst.baseWalkSpeed * (wantWalk ? Math.max(inst.speedRatio, 0.35) : 0);
                }
            }
        }

        applyFootAlign(inst);
        // frozen solid (BattleSim sets it on the proxy): the pose holds until it thaws
        inst.mixer.update(inst.root.parent?.userData.iced ? 0 : dt);
    }
}

/** Forget a rigged template: new units fall back to static / procedural until reloaded. */
function unloadAnimatedModel(id: string): void {
    const t = templates.get(id);
    templates.delete(id);
    loadedKeys.delete(id);
    if (t) disposeScene(t.root);
}

// A level switched files or model data: rebuild the rigged set and reload the
// templates built from something else.
onAssetOverlaySwitch('animated unit models', async () => {
    await Promise.allSettled([...loadsInFlight]);
    syncAnimSpecs();
    const heights = proceduralModelHeights();
    if (!modelsRequested || !heights) return; // the boot load will read the current files
    for (const id of [...loadedKeys.keys()]) {
        if (!(id in ANIM_SPECS)) unloadAnimatedModel(id);
    }
    const stale = new Set(
        Object.entries(ANIM_SPECS)
            .filter(([id, spec]) => loadedKeys.get(id) !== modelBuildKey(spec, heights[id]))
            .map(([id]) => id),
    );
    if (stale.size === 0) return;
    console.info(`[unitAnimated] reloading for the new level: ${[...stale].join(', ')}`);
    for (const id of stale) unloadAnimatedModel(id);
    await loadAnimatedModels(heights, stale);
});
