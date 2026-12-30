import { CLIP_VARIANTS } from './clipVariants';
import type { GroundConformSpec } from './groundConform';
import {
    AnimationMixer,
    Box3,
    BufferAttribute,
    BufferGeometry,
    Group,
    MathUtils,
    Matrix3,
    Matrix4,
    Mesh,
    MeshStandardMaterial,
    SkinnedMesh,
    Vector3,
    type AnimationClip,
    type Object3D,
} from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { buildWall, type WallBuildSpec } from './wallBuild';
import { attachWallStone } from './wallStoneShader';
import { clone as skeletonClone } from 'three/addons/utils/SkeletonUtils.js';
import { getGltfLoader } from '../engine/gltfLoader';
import { loadFarTriangles } from './farTriangles';
import { detCos, detSin } from './detMath';
import { applyTextureBudget, modelTextureBudget } from './textureBudget';
import { touchFirstDevice } from './inputCapabilities';
import { attachBuildingSnow, attachBuildingSnowToObject } from './buildingSnow';
import { BREAKABLE_MODELS, damageDepthMaterial, markBreakable, THIN_MODELS } from './buildingDamage';
import { markCrowWingFlapMaterial, type WingFlapData } from './crowWingFlap';
import type { BattleTeam, UnitType } from './units';
import type { ModelAnimation } from './unitAnimated';
import { assetUrl, hasAsset, onAssetOverlaySwitch } from './assets';
import { disposeScene } from '../engine/disposeScene';
import { bakeInstancedSkin, poseInstancedSkinRest, type InstancedSkinData } from './instancedSkin';
import { BASE_PACK } from './content/basePack';
import { attachCanvasRipple } from './wind';

/**
 * Units backed by a generated GLB model instead of procedural primitives.
 * `yaw` orients the model to the facing=0 convention (front toward -z, the
 * enemy edge); flip by Math.PI if a model ends up facing backwards.
 */
/**
 * Tripo models are exported facing +X. The game aims a unit's front along its
 * move/attack direction (built around a −Z rest forward), so baking +π/2 rotates
 * the model's +X onto that forward. Default yaw for every Tripo/P1 model.
 */
export const MODEL_FWD_YAW = Math.PI / 2;

/**
 * A model as authored data — the shape a JSON content file will hold: a file
 * name and degrees instead of a built URL and radians.
 */
export type ModelSpecData = Omit<ModelSpec, 'url' | 'yaw'> & {
    /** GLB path under `assets/`, e.g. `models/units/dwarf.glb` */
    file: string;
    /** extra yaw in degrees on top of the forward convention ({@link MODEL_FWD_YAW}) */
    yawDeg?: number;
};

export interface ModelSpec {
    url: string;
    yaw: number;
    pitch?: number;
    roll?: number;
    offset?: { x?: number; y?: number; z?: number };
    scale?: number;
    /**
     * Extra non-uniform scale after height normalize (local axes). Used to
     * stretch bat / crow wings wider without growing body height.
     */
    stretch?: { x?: number; y?: number; z?: number };
    /** Rigged GLB — keep SkinnedMesh; battle anim is {@link unitAnimated}. */
    skinned?: boolean;
    /**
     * Pose a skinned clip then bake to static meshes for InstancedMesh.
     * `clip`: substring of clip name, or `first` / `longest` / `shortest`.
     * Default time `0` = first frame.
     */
    bakePose?: {
        clip?: string | 'first' | 'longest' | 'shortest';
        time?: number;
    };
    /** Battle animation clips for a rigged model (needs `skinned`, or `instancedSkin`). */
    animation?: ModelAnimation;
    /**
     * Rigged GLB drawn by the instance pools with GPU skinning: every `animation`
     * clip is baked into a bone texture at load ({@link bakeInstancedSkin}).
     * Leave `skinned` off — that is the one-mixer-per-mech path.
     */
    instancedSkin?: boolean;
    /**
     * GPU-skinned feet that can print the ground (units opt in with UnitType.hoofprints):
     * each named bone's sole stamps a print where it touches down, instead of the
     * body-wide wear trail. `size` is the print radius in world units per 1 meshScale,
     * `strength` the sand per print (default 0.45). A foot counts as lifted above `lift`
     * and down again below `down` — heights of its sole in GLB units, read off the walk.
     * `track: true` is for wheels: they never lift, so each prints under its hub every
     * `spacing` (× the print radius, default 1.2) it rolls — a line per wheel.
     */
    hoofprints?: HoofprintSpec;
    /**
     * GPU-skinned: the bones a ballista bolt may stick in — the body, not the limbs.
     * Absent = picked by thickness (a leg is thin, a torso thick); set it where that
     * picks wrong, e.g. a stocky biped whose thighs are as thick as its chest.
     */
    stickBones?: string[];
    /**
     * GPU-skinned: the drawn beam starts midway between these bones' joints (a ray from between
     * two hands) instead of at the AttackNode. Visual only — the sim keeps the AttackNode.
     */
    beamBones?: string[];
    /**
     * GPU-skinned: a kill impaled on this bone's geometry (UnitType.impaleKills — the oliphant's
     * tusks on its Head) rides one of its two foremost (+Z) prongs, a little behind the tip. Visual only.
     */
    goreBone?: string;
    /**
     * GPU-skinned: a carried kill (UnitType.carryKills — the whelps') hangs from the claws of these
     * bones: the middle of the lowest vertices each moves. Visual only.
     */
    clutchBones?: string[];
    /**
     * GPU-skinned: the bone the shield is welded to (UnitType.shieldBlock) — a blocked arrow
     * sticks in what this bone alone carries, the shield, not the body behind it. Three.js
     * names (no ':' — "mixamorigLeftForeArm").
     */
    shieldBone?: string;
    /**
     * GPU-skinned vehicles: bones turned per instance on top of the clips, about the first one's
     * joint — a tank's turret with its cannon, MG and crew. The sim aims it (UnitType.vehicle).
     */
    turret?: {
        bones: string[];
        /**
         * The sim pitches it too, at what it shoots (the ballista's cradle): `restDeg` is how far
         * its barrel already points up in the model, `minDeg` / `maxDeg` the reach of the tilt
         */
        pitch?: { restDeg?: number; minDeg?: number; maxDeg?: number };
    };
    /**
     * GPU-skinned: two loads, one shown per unit — `alt` once its seat owns talent `tech` for the
     * unit's type, else `base` (the catapult: one ball in the bucket, or grapeshot).
     */
    altLoad?: { tech: string; base: string[]; alt: string[] };
    /**
     * Sit on the slope under it — pitched along `length`, rolled across `width` (the
     * contact spacing in GLB units, e.g. wheelbase and track) — instead of level at
     * its centre's height. GPU-skinned models only; see groundConform.ts.
     */
    groundConform?: GroundConformSpec;
    /** Wing-flap shader stroke for a winged model (crow rider, bat, …), defined per model. */
    wingFlap?: WingFlapData;
    /** a wall's plain stretch built in code at load, merlons and all, in place of its sections (wallBuild.ts) */
    wallBuild?: WallBuildSpec;
    /**
     * More standing spots than the GLB's `Unit1`, `Unit2`, … nodes: each a point on the line
     * from pad `between[0]` to pad `between[1]`, `t` of the way (0–1). Numbered on after the
     * last node (the GLB's ten: `Unit11` is the first of these), in this order.
     */
    extraSlots?: { between: [number, number]; t: number }[];
}

function resolveModelSpec(data: ModelSpecData): ModelSpec {
    const { file, yawDeg, ...rest } = data;
    return {
        ...rest,
        // resolved when the model is loaded, so a level overlay can replace the file
        // ('' = no such file: the load fails and the unit keeps its procedural mesh)
        get url() {
            return hasAsset(file) ? assetUrl(file) : '';
        },
        // same expression the old table used, so the result is bit-identical
        yaw: MODEL_FWD_YAW + MathUtils.degToRad(yawDeg ?? 0),
    };
}

/**
 * Runtime model specs (built asset URL + radians) by model id, from
 * `assets/data/models/*.jsonc` — or a level's models after
 * {@link setModelSpecData}. Mutated in place, never reassigned.
 */
export const MODEL_SPECS: Record<string, ModelSpec> = Object.fromEntries(
    Object.entries(BASE_PACK.models).map(([id, data]) => [id, resolveModelSpec(data)]),
);

/**
 * Play with these model definitions (a level's pack, or the base pack again).
 * Loaded models follow on the next overlay switch: the reload hook compares
 * what each was loaded from with the new spec.
 */
export function setModelSpecData(data: Readonly<Record<string, ModelSpecData>>): void {
    for (const id of Object.keys(MODEL_SPECS)) {
        if (!(id in data)) delete MODEL_SPECS[id];
    }
    for (const [id, d] of Object.entries(data)) MODEL_SPECS[id] = resolveModelSpec(d);
}

function structureModelsOf(types: Iterable<UnitType>): Set<string> {
    const ids = new Set<string>();
    for (const type of types) {
        if (type.structure) ids.add(type.modelId ?? type.id);
        if (type.wall?.stoneGate) ids.add(type.wall.stoneGate.modelId);
    }
    return ids;
}

/** model ids a `structure: true` type uses — the base game's until a level switch */
let structureModelIds: ReadonlySet<string> = structureModelsOf([
    ...BASE_PACK.roster,
    ...BASE_PACK.offRoster,
    ...BASE_PACK.buildings,
]);

/** The model's wing-flap stroke, or null for a model without wings. */
export function wingFlapOf(modelId: string): WingFlapData | null {
    return MODEL_SPECS[modelId]?.wingFlap ?? null;
}

export interface HoofprintSpec {
    bones: string[];
    size: number;
    strength?: number;
    /** feet: lifted above this sole height (GLB units) … */
    lift?: number;
    /** … and down again below it — a print */
    down?: number;
    /** wheels: always down — a print under each bone's centre every `spacing` × the print radius rolled */
    track?: boolean;
    spacing?: number;
}

/** Ground-conform spacing of a GPU-skinned model, or null (see ModelSpec.groundConform). */
export function groundConformOf(modelId: string): GroundConformSpec | null {
    return MODEL_SPECS[modelId]?.instancedSkin ? (MODEL_SPECS[modelId]?.groundConform ?? null) : null;
}

/** Hoofprint feet of a GPU-skinned model, or null (see ModelSpec.hoofprints). */
export function hoofprintsOf(modelId: string): HoofprintSpec | null {
    return MODEL_SPECS[modelId]?.instancedSkin ? (MODEL_SPECS[modelId]?.hoofprints ?? null) : null;
}

/** The talent that switches a GPU-skinned model to its other load, or null (see ModelSpec.altLoad). */
/** A pitching turret's limits (ModelSpec.turret.pitch), in radians, or null */
export function turretPitchOf(modelId: string): { rest: number; min: number; max: number } | null {
    const p = MODEL_SPECS[modelId]?.instancedSkin ? MODEL_SPECS[modelId]?.turret?.pitch : undefined;
    if (!p) return null;
    const d = Math.PI / 180;
    return { rest: (p.restDeg ?? 0) * d, min: (p.minDeg ?? -40) * d, max: (p.maxDeg ?? 35) * d };
}

export function altLoadTechOf(modelId: string): string | null {
    return MODEL_SPECS[modelId]?.instancedSkin ? (MODEL_SPECS[modelId]?.altLoad?.tech ?? null) : null;
}

/** Is this model drawn by the instance pools with GPU-skinned clips? */
export function usesInstancedSkinModel(modelId: string): boolean {
    return MODEL_SPECS[modelId]?.instancedSkin === true;
}

/** Baked clips of a loaded instanced-skin model (null until it has loaded). */
export function instancedSkinOf(modelId: string): InstancedSkinData | null {
    return instanceAssets.get(modelId)?.parts[0]?.skin ?? null;
}

/** Does this model flap its wings (has a `wingFlap` stroke)? */
export function usesWingFlapModel(modelId: string): boolean {
    return MODEL_SPECS[modelId]?.wingFlap !== undefined;
}

/**
 * Buildings are the types with `structure: true` — nothing else decides it.
 * Their models get roof snow and keep shadows on the medium shadow tier.
 */
export function isStructureModel(modelId: string): boolean {
    return structureModelIds.has(modelId);
}

/** The types the loaded models belong to (a level's, or the base game's again). */
export function setModelTypes(types: Iterable<UnitType>): void {
    structureModelIds = structureModelsOf(types);
}

/**
 * What a model was built from: its spec (the getter puts the resolved file URL
 * in) and the procedural height it was sized to. A different key after an
 * overlay switch means the loaded model is stale.
 */
export function modelBuildKey(spec: ModelSpec, height: number | undefined): string {
    return `${JSON.stringify(spec)}@${height ?? 1}`;
}


type Template = Group;
const templates = new Map<string, Template>();
/** buildings with birds on the roof (mapLife.ts) */
const PERCH_MODELS: ReadonlySet<string> = new Set(['stronghold']);
const roofPerches = new Map<string, readonly { x: number; y: number; z: number }[]>();
const loader = getGltfLoader();

/** Shared geometry + material for InstancedMesh pools (one entry per material). */
export interface InstancePart {
    geometry: BufferGeometry;
    material: MeshStandardMaterial;
    /** baked clips for GPU skinning (instanced-skin models only) */
    skin?: InstancedSkinData;
}

export interface InstanceAsset {
    parts: InstancePart[];
}

const instanceAssets = new Map<string, InstanceAsset>();
/**
 * Local (pre-meshScale) visual height per model id — feet near y=0, top ≈ this.
 * Procedural probe first; overwritten with the measured GLB bbox after normalize.
 */
/** the GLB's clips per model, kept for the shop icons' pose (unitIcons.ts) */
const modelClips = new Map<string, readonly AnimationClip[]>();

/**
 * A clip of a model by its animation role (`assets/data/models/<id>.jsonc` → animation), for a
 * still pose — the shop icon stands in its idle instead of the rig's T-pose. Null without one.
 */
export function modelPoseClip(id: string, role: 'idle' | 'walk' | 'fire' | 'fly'): AnimationClip | null {
    const clips = modelClips.get(id);
    const spec = MODEL_SPECS[id]?.animation?.[role];
    if (!clips?.length || !spec) return null;
    const pick = spec.clip;
    if (typeof pick === 'number') return clips[pick] ?? null;
    if (pick === 'longest' || pick === 'shortest') {
        const sorted = [...clips].sort((a, b) => a.duration - b.duration);
        return (pick === 'longest' ? sorted[sorted.length - 1] : sorted[0]) ?? null;
    }
    const lower = String(pick).toLowerCase();
    return clips.find((c) => c.name.toLowerCase() === lower) ?? clips.find((c) => c.name.toLowerCase().includes(lower)) ?? null;
}

const visualHeights = new Map<string, number>();
/** widest horizontal half-extent per model id (local space, before meshScale) */
const visualHalfWidths = new Map<string, number>();

/**
 * Optional muzzle / ray origins from GLB empties named `AttackNode`, in
 * normalized model space (feet at y=0, rest forward −Z, before meshScale).
 *
 * When the empty is parented under a hand bone and the model has a fire clip,
 * we sample that clip (not bind/T-pose) so the baked muzzle matches the shoot
 * pose. The live mesh still carries the empty on the bone for any view-side
 * reads — the sim deliberately uses this baked sample for lockstep.
 */
const attackNodes = new Map<string, { x: number; y: number; z: number }>();
/**
 * Optional flag-mast sockets from GLB empties named `Flag` (same space as
 * AttackNode). Used by StrongholdFlags.
 */
const flagNodes = new Map<string, { x: number; y: number; z: number }>();
/**
 * `Unit1`, `Unit2`, … empties: standing spots authored into a building (the
 * Stronghold's battlements carry five archer posts). Stronghold archers stand
 * and SHOOT from these, so the sim reads them and they ride in {@link
 * modelGeometryFingerprint} — a peer whose stronghold GLB failed would
 * otherwise stand somewhere else and fight a different battle.
 */
const slotNodes = new Map<string, { x: number; y: number; z: number }[]>();

/** Local mesh height for badges / arrows (× meshScale → world). Falls back to 1. */
export function getUnitVisualHeight(id: string): number {
    return visualHeights.get(id) ?? 1;
}

/**
 * Local mesh half-width on the widest horizontal axis (× meshScale → world).
 * Used to size HP bars to the model — a crow rider's wingspan is far wider
 * than its collision circle. 0 = unknown (caller falls back).
 */
export function getUnitVisualHalfWidth(id: string): number {
    return visualHalfWidths.get(id) ?? 0;
}

/** Rest-local AttackNode offset, or null if the GLB has none. */
export function getUnitAttackNodeLocal(id: string): { x: number; y: number; z: number } | null {
    return attackNodes.get(id) ?? null;
}

/** Rest-local Flag empty offset, or null if the GLB has none. */
export function getUnitFlagNodeLocal(id: string): { x: number; y: number; z: number } | null {
    return flagNodes.get(id) ?? null;
}

/** places up on the roof where a bird can sit (local, before meshScale), apart from each other */
export function getUnitPerches(id: string): readonly { x: number; y: number; z: number }[] {
    return roofPerches.get(id) ?? [];
}

const PERCHES = 6;

/** finds the perches once, below the roof's top (the middle of the highest vertices) */
function measureRoof(id: string, root: Object3D): void {
    const points: { at: Vector3; up: number }[] = [];
    const turned = new Matrix3();
    root.traverse((o) => {
        const position = (o as Mesh).geometry?.getAttribute('position');
        const normal = (o as Mesh).geometry?.getAttribute('normal');
        if (!position || !normal) return;
        turned.getNormalMatrix(o.matrixWorld);
        for (let i = 0; i < position.count; i++) {
            points.push({
                at: new Vector3().fromBufferAttribute(position, i).applyMatrix4(o.matrixWorld),
                up: new Vector3().fromBufferAttribute(normal, i).applyMatrix3(turned).normalize().y,
            });
        }
    });
    const high = points.reduce((h, p) => Math.max(h, p.at.y), 0);
    const top = points.filter((p) => p.at.y >= high * 0.985);
    if (top.length === 0) return;
    const middle = top.reduce((sum, p) => sum.add(p.at), new Vector3()).divideScalar(top.length);
    const perches: Vector3[] = [];
    const flat = points.filter((p) => p.up > 0.6 && p.at.y > high * 0.55).sort((a, b) => b.at.y - a.at.y);
    for (const { at } of flat) {
        if (perches.length >= PERCHES) break;
        if (at.distanceTo(middle.setY(high)) > high * 0.12 && perches.every((p) => p.distanceTo(at) > high * 0.12)) perches.push(at);
    }
    roofPerches.set(id, perches);
}

/** One authored standing spot, 1-based to match the `Unit1`… node names. */
export function getUnitSlotLocal(
    id: string,
    slot: number,
): { x: number; y: number; z: number } | null {
    return slotNodes.get(id)?.[slot - 1] ?? null;
}


/**
 * Fingerprint of the model-derived geometry the SIM reads — {@link
 * getUnitVisualHeight} feeds `projectileAimY`, {@link getUnitAttackNodeLocal}
 * feeds the muzzle in `fire()`, and both plus {@link getUnitVisualHalfWidth}
 * size the archer scatter in `aimSpread` — so they decide where projectiles
 * spawn and fly, i.e. what they hit.
 *
 * Everything the sim reads out of a model belongs in here. Adding a sim read
 * of model data without adding it below re-opens the hole this closes.
 *
 * Model loading is fault-tolerant per model: a failed GLB logs and keeps the
 * procedural probe height with no AttackNode. That is fine for looks and fatal
 * for lockstep — one peer would compute different muzzles from the same action
 * log and desync silently, surfacing a round later as a position mismatch. A
 * deterministic fallback can't fix that on its own (the failure is asymmetric:
 * the healthy peer never takes the fallback), so the values ride in the
 * battle-start state hash instead. A mismatch is then caught on the first
 * check, and the guest's resync reload re-fetches the model it missed.
 */
export function modelGeometryFingerprint(): number {
    let h = 0x811c9dc5;
    const buffer = new DataView(new ArrayBuffer(8));
    const mix = (v: number) => {
        buffer.setFloat64(0, v);
        h = Math.imul(h ^ buffer.getUint32(0), 0x9e3779b1);
        h = Math.imul(h ^ buffer.getUint32(4), 0x9e3779b1);
    };
    const mixStr = (s: string) => {
        for (let i = 0; i < s.length; i++) mix(s.charCodeAt(i));
    };
    // sorted so map insertion order (load completion order) can't shift the hash
    for (const id of [...visualHeights.keys()].sort()) {
        mixStr(id);
        mix(visualHeights.get(id)!);
    }
    for (const id of [...visualHalfWidths.keys()].sort()) {
        mixStr(id);
        mix(visualHalfWidths.get(id)!);
    }
    for (const id of [...slotNodes.keys()].sort()) {
        const slots = slotNodes.get(id)!;
        mixStr(id);
        mix(slots.length);
        for (const s of slots) {
            mix(s.x);
            mix(s.y);
            mix(s.z);
        }
    }
    for (const id of [...attackNodes.keys()].sort()) {
        const n = attackNodes.get(id)!;
        mixStr(id);
        mix(n.x);
        mix(n.y);
        mix(n.z);
    }
    return h >>> 0;
}

/**
 * The raw values {@link modelGeometryFingerprint} hashes, for a diagnostics report: when two
 * clients' `models` hash sections differ, this names the unit whose geometry disagreed.
 */
export function modelGeometrySnapshot(): Record<string, unknown> {
    const sorted = <T>(m: Map<string, T>) => Object.fromEntries([...m.entries()].sort(([a], [b]) => (a < b ? -1 : 1)));
    return {
        visualHeights: sorted(visualHeights),
        visualHalfWidths: sorted(visualHalfWidths),
        slotNodes: sorted(slotNodes),
        attackNodes: sorted(attackNodes),
    };
}

/**
 * Transform a rest-local AttackNode into world space.
 * `yaw` is {@link Object3D.rotation.y} (rest forward −Z → yaw 0).
 */
export function attackNodeWorld(
    local: { x: number; y: number; z: number },
    originX: number,
    footY: number,
    originZ: number,
    yaw: number,
    meshScale: number,
): { x: number; y: number; z: number } {
    // detCos/detSin: this sets projectile muzzles and beam origins in the sim
    const c = detCos(yaw);
    const s = detSin(yaw);
    const lx = local.x * meshScale;
    const ly = local.y * meshScale;
    const lz = local.z * meshScale;
    return {
        x: originX + lx * c + lz * s,
        y: footY + ly,
        z: originZ - lx * s + lz * c,
    };
}

/**
 * Read AttackNode after optionally posing a fire clip. Restores bind pose so
 * the template is not left mid-swing. Fraction 0.85 ≈ late release (matches
 * units that use {@link UnitType.meleeHitDelay} for a drawn-weapon windup).
 */
function measureAttackNode(
    root: Object3D,
    clips: AnimationClip[],
    fireClipPick: NonNullable<ModelSpec['bakePose']>['clip'] | string | undefined,
    /** the fire clip's blow (ModelAnimation.fire.hitAt) — sample there instead of at 85% */
    hitAt?: number,
): { x: number; y: number; z: number } | null {
    const attack = root.getObjectByName('AttackNode');
    if (!attack) return null;

    let mixer: AnimationMixer | null = null;
    if (fireClipPick && clips.length > 0) {
        const clip = pickBakeClip(clips, fireClipPick);
        if (clip) {
            mixer = new AnimationMixer(root);
            const action = mixer.clipAction(clip);
            action.play();
            action.paused = true;
            action.time = Math.min(hitAt ?? clip.duration * 0.85, Math.max(clip.duration - 1e-4, 0));
            mixer.update(0);
        }
    }
    root.updateMatrixWorld(true);
    const p = new Vector3();
    attack.getWorldPosition(p);

    if (mixer) {
        mixer.stopAllAction();
        mixer.uncacheRoot(root);
        root.traverse((o) => {
            const sm = o as SkinnedMesh;
            if (sm.isSkinnedMesh) sm.skeleton.pose();
        });
        root.updateMatrixWorld(true);
    }
    return { x: p.x, y: p.y, z: p.z };
}

/** Record a provisional or measured local height (GLB load overwrites with bbox). */
export function seedUnitVisualHeight(id: string, height: number): void {
    visualHeights.set(id, Math.max(height, 0.05));
}

/**
 * The procedural heights of the types a match plays with (type id → local
 * height). Types without a loaded model get it as their visual height; ids no
 * type or model uses any more are dropped, so a level played earlier can't
 * leave entries in {@link modelGeometryFingerprint} that a peer doesn't have.
 */
export function setProceduralModelHeights(heights: Readonly<Record<string, number>>): void {
    lastHeights = { ...heights };
    for (const id of [...visualHeights.keys()]) {
        if (!(id in heights) && !templates.has(id)) visualHeights.delete(id);
    }
    for (const [id, h] of Object.entries(heights)) {
        if (!templates.has(id)) seedUnitVisualHeight(id, h);
    }
}

/** Heights the models were (or will be) sized to; null before the first load. */
export function proceduralModelHeights(): Readonly<Record<string, number>> | null {
    return lastHeights;
}

export function hasUnitModel(id: string): boolean {
    return templates.has(id);
}

export function hasUnitInstanceAsset(id: string): boolean {
    return instanceAssets.has(id);
}

export function getUnitInstanceAsset(id: string): InstanceAsset | null {
    return instanceAssets.get(id) ?? null;
}

/**
 * A fresh, untinted, normalized clone of the model — or null if none loaded.
 * Materials are unique per clone so level tinting can change them safely.
 * Sized to the unit's procedural LOCAL height, so the caller applying
 * `meshScale` yields the same world size the game already expects.
 * `@deprecated team` kept optional for call sites that still pass it.
 */
export function cloneUnitModel(id: string, _team?: BattleTeam): Group | null {
    const t = templates.get(id);
    if (!t) return null;
    const clone = skeletonClone(t) as Group;
    uniquifyMaterials(clone);
    // Three.js Material.clone() drops onBeforeCompile — re-attach after uniquify
    if (isStructureModel(id)) attachBuildingSnowToObject(clone);
    return clone;
}

/** Clone materials so per-pack level tint does not leak across instances. */
function uniquifyMaterials(root: Object3D): void {
    root.traverse((o) => {
        const mesh = o as Mesh;
        if (!mesh.isMesh) return;
        const mats = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
        const cloned = mats.map((m) => {
            const src = m as MeshStandardMaterial;
            const c = src.clone();
            // clone() resets onBeforeCompile; keep building snow if the template had it
            if (src.userData.wallStone) attachWallStone(c);
            if (src.userData.wantsBuildingSnow) attachBuildingSnow(c);
            return c;
        });
        mesh.material = Array.isArray(mesh.material) ? cloned : cloned[0]!;
        if (cloned.some((c) => c.userData.breakable)) mesh.customDepthMaterial = damageDepthMaterial();
    });
}

/** Prep a GLB scene: metalness caps, shadows — no team tint (level tint is live). */
function prepareClone(scene: Object3D): Object3D {
    const clone = skeletonClone(scene);
    clone.traverse((o) => {
        const mesh = o as Mesh;
        if (!mesh.isMesh) return;
        const mats = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
        const prepared = mats.map((m) => {
            const c = (m as MeshStandardMaterial).clone();
            if (typeof c.metalness === 'number') c.metalness = Math.min(c.metalness, 0.6);
            c.envMapIntensity = 1.1;
            // seen from above at an angle: without it the skins blur (not uploaded yet, so this is free)
            if (c.map) c.map.anisotropy = 4;
            return c;
        });
        mesh.material = Array.isArray(mesh.material) ? prepared : prepared[0]!;
        mesh.castShadow = true;
        mesh.receiveShadow = true;
    });
    return clone;
}

/** Yaw, scale to `height`, optional wing stretch, center on x/z, sit base at y=0. */
function normalize(
    scene: Object3D,
    height: number,
    yaw: number,
    pitch?: number,
    roll?: number,
    offset?: { x?: number; y?: number; z?: number },
    stretch?: { x?: number; y?: number; z?: number },
): Group {
    const holder = new Group();
    // pitch and roll about the model's own axes (as exported), then the yaw: a model that came
    // out tilted (ModelSpec pitch / roll) is levelled before it is turned to face forward
    scene.rotation.order = 'YXZ';
    scene.rotation.y = yaw;
    if (pitch !== undefined) scene.rotation.x = pitch;
    if (roll !== undefined) scene.rotation.z = roll;
    holder.add(scene);
    // tilted (pitch / roll): measure the vertices — a turned bounding box grows, and the model
    // would be set down by its corner, floating above the ground
    const precise = pitch !== undefined || roll !== undefined;
    // (a skinned mesh's vertices follow its bones: theirs must be current)
    if (precise) holder.updateMatrixWorld(true);
    let box = new Box3().setFromObject(holder, precise);
    const size = box.getSize(new Vector3());
    const s = size.y > 0 ? height / size.y : 1;
    scene.scale.multiplyScalar(s);
    if (stretch) {
        if (stretch.x !== undefined) scene.scale.x *= stretch.x;
        if (stretch.y !== undefined) scene.scale.y *= stretch.y;
        if (stretch.z !== undefined) scene.scale.z *= stretch.z;
    }
    if (precise) holder.updateMatrixWorld(true);
    box = new Box3().setFromObject(holder, precise);
    const center = box.getCenter(new Vector3());
    scene.position.x -= center.x;
    scene.position.z -= center.z;
    scene.position.y -= box.min.y;

    if (offset) {
        if (offset.x !== undefined) scene.position.x += offset.x;
        if (offset.y !== undefined) scene.position.y += offset.y;
        if (offset.z !== undefined) scene.position.z += offset.z;
    }
    return holder;
}

/**
 * Bake meshes from a normalized template into root-local geometries, merged
 * per unique material — ready for InstancedMesh (instance matrix = proxy world).
 */
function bakeInstanceAsset(root: Group): InstanceAsset {
    root.updateMatrixWorld(true);
    const rootInv = new Matrix4().copy(root.matrixWorld).invert();
    const scratch = new Matrix4();
    const byMat = new Map<MeshStandardMaterial, BufferGeometry[]>();

    root.traverse((o) => {
        const mesh = o as Mesh;
        if (!mesh.isMesh || !mesh.geometry) return;
        if ((mesh as SkinnedMesh).isSkinnedMesh) return; // must be posed+baked first
        const mats = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
        // multi-material meshes are rare on these assets; use the first slot
        const mat = mats[0];
        if (!(mat instanceof MeshStandardMaterial)) return;
        // Quantized GLBs (gltf-transform) store i16/u16 normalized attrs —
        // applyMatrix4 on those corrupts the mesh. Dequantize to float first.
        const geo = dequantizeGeometry(mesh.geometry);
        scratch.multiplyMatrices(rootInv, mesh.matrixWorld);
        geo.applyMatrix4(scratch);
        let list = byMat.get(mat);
        if (!list) {
            list = [];
            byMat.set(mat, list);
        }
        list.push(geo);
    });

    const parts: InstancePart[] = [];
    for (const [material, geos] of byMat) {
        const merged = geos.length === 1 ? geos[0]! : mergeGeometries(geos, false);
        for (const g of geos) {
            if (g !== merged) g.dispose();
        }
        if (!merged) continue;
        merged.computeBoundingSphere();
        parts.push({ geometry: merged, material });
    }
    if (parts.length === 0) {
        // empty fallback so pools can still be created without crashing
        parts.push({
            geometry: new BufferGeometry(),
            material: new MeshStandardMaterial({ color: 0x888888 }),
        });
    }
    return { parts };
}

function pickBakeClip(
    clips: AnimationClip[],
    pick: NonNullable<ModelSpec['bakePose']>['clip'],
): AnimationClip | null {
    if (clips.length === 0) return null;
    if (pick === undefined || pick === 'first') return clips[0]!;
    if (pick === 'longest') {
        return clips.reduce((a, b) => (b.duration > a.duration ? b : a));
    }
    if (pick === 'shortest') {
        return clips.reduce((a, b) => (b.duration < a.duration ? b : a));
    }
    const lower = pick.toLowerCase();
    return clips.find((c) => c.name.toLowerCase().includes(lower)) ?? clips[0]!;
}

const _skinV = new Vector3();
const _skinAcc = new Vector3();
const _skinTmp = new Vector3();
const _skinN = new Vector3();
const _skinNAcc = new Vector3();
const _skinNTmp = new Vector3();
const _skinBone = new Matrix4();
const _skinBind = new Matrix4();
const _skinBindInv = new Matrix4();

/**
 * Evaluate `clip` at `time` on `root`, then replace every SkinnedMesh with a
 * static Mesh whose vertices match that pose (for InstancedMesh baking).
 */
function bakeSkinnedPose(root: Group, clips: AnimationClip[], pose: NonNullable<ModelSpec['bakePose']>): void {
    const clip = pickBakeClip(clips, pose.clip);
    if (!clip) {
        console.warn('[unitModels] bakePose: no animation clips — leaving bind pose');
        return;
    }
    const time = Math.max(0, Math.min(pose.time ?? 0, Math.max(clip.duration - 1e-4, 0)));
    const mixer = new AnimationMixer(root);
    const action = mixer.clipAction(clip);
    action.play();
    action.paused = true;
    action.time = time;
    mixer.update(0);
    root.updateMatrixWorld(true);

    const skinned: SkinnedMesh[] = [];
    root.traverse((o) => {
        const m = o as SkinnedMesh;
        if (m.isSkinnedMesh) skinned.push(m);
    });

    for (const sm of skinned) {
        sm.skeleton.update();
        const geo = dequantizeGeometry(sm.geometry);
        const pos = geo.getAttribute('position');
        const skinIndex = geo.getAttribute('skinIndex');
        const skinWeight = geo.getAttribute('skinWeight');
        if (!pos || !skinIndex || !skinWeight) {
            console.warn(`[unitModels] bakePose: '${sm.name || '?'}' missing skin attrs`);
            continue;
        }
        _skinBind.copy(sm.bindMatrix);
        _skinBindInv.copy(sm.bindMatrixInverse);
        const boneMatrices = sm.skeleton.boneMatrices;
        if (!boneMatrices) {
            console.warn(`[unitModels] bakePose: '${sm.name || '?'}' has no boneMatrices`);
            continue;
        }
        // Normals are skinned with the same bone blend as positions (upper
        // 3x3 via transformDirection), so the model keeps its authored
        // smoothing. computeVertexNormals() would re-derive them from the
        // posed triangles and flatten every seam the GLB had softened.
        const nrm = geo.getAttribute('normal');
        const out = new Float32Array(pos.count * 3);
        const outN = nrm ? new Float32Array(nrm.count * 3) : null;
        for (let i = 0; i < pos.count; i++) {
            _skinV.fromBufferAttribute(pos, i).applyMatrix4(_skinBind);
            _skinAcc.set(0, 0, 0);
            if (nrm) _skinN.fromBufferAttribute(nrm, i).transformDirection(_skinBind);
            _skinNAcc.set(0, 0, 0);
            for (let j = 0; j < 4; j++) {
                const w = skinWeight.getComponent(i, j);
                if (w === 0) continue;
                const idx = skinIndex.getComponent(i, j);
                _skinBone.fromArray(boneMatrices, idx * 16);
                _skinTmp.copy(_skinV).applyMatrix4(_skinBone).multiplyScalar(w);
                _skinAcc.add(_skinTmp);
                if (nrm) {
                    _skinNTmp.copy(_skinN).transformDirection(_skinBone).multiplyScalar(w);
                    _skinNAcc.add(_skinNTmp);
                }
            }
            _skinAcc.applyMatrix4(_skinBindInv);
            out[i * 3] = _skinAcc.x;
            out[i * 3 + 1] = _skinAcc.y;
            out[i * 3 + 2] = _skinAcc.z;
            if (outN) {
                _skinNAcc.transformDirection(_skinBindInv);
                outN[i * 3] = _skinNAcc.x;
                outN[i * 3 + 1] = _skinNAcc.y;
                outN[i * 3 + 2] = _skinNAcc.z;
            }
        }
        geo.setAttribute('position', new BufferAttribute(out, 3));
        geo.deleteAttribute('skinIndex');
        geo.deleteAttribute('skinWeight');
        if (outN) geo.setAttribute('normal', new BufferAttribute(outN, 3));
        else geo.computeVertexNormals();
        geo.computeBoundingSphere();

        const mats = sm.material;
        const staticMesh = new Mesh(geo, mats);
        staticMesh.name = sm.name;
        staticMesh.castShadow = sm.castShadow;
        staticMesh.receiveShadow = sm.receiveShadow;
        staticMesh.position.copy(sm.position);
        staticMesh.quaternion.copy(sm.quaternion);
        staticMesh.scale.copy(sm.scale);
        staticMesh.matrixAutoUpdate = sm.matrixAutoUpdate;
        if (sm.parent) {
            sm.parent.add(staticMesh);
            sm.parent.remove(sm);
        }
        // don't dispose sm.geometry — GLTF clones often share buffers
    }
    mixer.stopAllAction();
    mixer.uncacheRoot(root);

    // re-sit feet after pose (walk frame can lift the bbox)
    root.updateMatrixWorld(true);
    const box = new Box3().setFromObject(root);
    if (Number.isFinite(box.min.y) && Math.abs(box.min.y) > 1e-4) {
        root.position.y -= box.min.y;
        root.updateMatrixWorld(true);
    }
    console.info(`[unitModels] bakePose '${clip.name}' @ t=${time.toFixed(3)} → ${skinned.length} mesh(es)`);
}

const _dq = new Vector3();

/** Clone geometry with float32 (non-normalized) position/normal/uv for safe baking. */
function dequantizeGeometry(source: BufferGeometry): BufferGeometry {
    const geo = source.clone();
    for (const name of Object.keys(geo.attributes)) {
        const attr = geo.getAttribute(name);
        if (!attr) continue;
        if (attr.array instanceof Float32Array && !attr.normalized) continue;
        const itemSize = attr.itemSize;
        const count = attr.count;
        const out = new Float32Array(count * itemSize);
        if (itemSize === 3 || itemSize === 2) {
            for (let i = 0; i < count; i++) {
                if (itemSize === 3) {
                    _dq.fromBufferAttribute(attr, i);
                    out[i * 3] = _dq.x;
                    out[i * 3 + 1] = _dq.y;
                    out[i * 3 + 2] = _dq.z;
                } else {
                    out[i * 2] = attr.getX(i);
                    out[i * 2 + 1] = attr.getY(i);
                }
            }
        } else {
            for (let i = 0; i < count; i++) {
                for (let k = 0; k < itemSize; k++) out[i * itemSize + k] = attr.getComponent(i, k);
            }
        }
        geo.setAttribute(name, new BufferAttribute(out, itemSize));
    }
    return geo;
}

/**
 * Models that failed to load, and how to try them again.
 *
 * A failed GLB is not just a looks problem: its measured height, half-width
 * and AttackNode feed the sim and ride in {@link modelGeometryFingerprint}, so
 * the peer missing one disagrees with everyone at every battle-start barrier.
 * The host resyncs it — and a resync rebuilds the Game in the same page, where
 * the memoized preload never reloads anything, so it disagreed again, every
 * round, for the whole session. Failures now retry: in the background with a
 * backoff, and again whenever a star guest is resynced. The moment a retry
 * lands, the fingerprint matches and the loop ends.
 */
const failedModels = new Set<string>();
let lastHeights: Record<string, number> | null = null;
/** {@link modelBuildKey} each model was last loaded (or attempted) with */
const loadedKeys = new Map<string, string>();
const loadsInFlight = new Set<Promise<void>>();
/** the full load has run (boot) — until then there is nothing to reload */
let modelsRequested = false;
let retryInFlight: Promise<void> | null = null;
let retryAttempt = 0;
const RETRY_DELAYS_MS = [3_000, 10_000, 30_000];

/** Re-load every model that has failed so far. Joins an in-flight retry. */
export function retryFailedUnitModels(): Promise<void> {
    if (retryInFlight) return retryInFlight;
    if (failedModels.size === 0 || !lastHeights) return Promise.resolve();
    const ids = new Set(failedModels);
    console.warn(`[unitModels] retrying ${[...ids].join(', ')}`);
    retryInFlight = loadUnitModels(lastHeights, undefined, ids).finally(() => {
        retryInFlight = null;
    });
    return retryInFlight;
}

function scheduleModelRetry(): void {
    if (failedModels.size === 0 || retryAttempt >= RETRY_DELAYS_MS.length) return;
    const delay = RETRY_DELAYS_MS[retryAttempt++]!;
    setTimeout(() => void retryFailedUnitModels().then(scheduleModelRetry), delay);
}

/**
 * Load every spec'd model and bake untinted, normalized templates.
 * Level tint is applied live per pack. `heights` gives each unit's procedural
 * local height. Failures fall back to the procedural mesh.
 */
export function loadUnitModels(
    heights: Record<string, number>,
    onProgress?: (done: number, total: number) => void,
    /** retry / reload pass: load only these ids (default: every spec) */
    only?: ReadonlySet<string>,
): Promise<void> {
    if (!only) modelsRequested = true;
    const load = loadUnitModelsNow(heights, onProgress, only);
    loadsInFlight.add(load);
    void load.finally(() => loadsInFlight.delete(load));
    return load;
}

async function loadUnitModelsNow(
    heights: Record<string, number>,
    onProgress: ((done: number, total: number) => void) | undefined,
    only: ReadonlySet<string> | undefined,
): Promise<void> {
    lastHeights = heights;
    const entries = Object.entries(MODEL_SPECS).filter(([id]) => !only || only.has(id));
    const total = entries.length;
    const textureBudget = modelTextureBudget();
    const farTriangles = loadFarTriangles();
    let done = 0;
    const loadEntry = async ([id, spec]: (typeof entries)[number]): Promise<void> => {
        loadedKeys.set(id, staticModelKey(id, spec, heights));
        try {
            if (!spec.url) throw new Error('model file is not in the asset manifest or the level');
            const gltf = await loader.loadAsync(spec.url);
            // shrink BEFORE cloning: clones share texture instances
            if (textureBudget) applyTextureBudget(gltf.scene, textureBudget);
            const h = (heights[id] || 1) * (spec.scale ?? 1);
            const clone = prepareClone(gltf.scene);
            if (BREAKABLE_MODELS.has(id)) {
                clone.traverse((o) => {
                    const m = (o as Mesh).material;
                    if (m) for (const mat of Array.isArray(m) ? m : [m]) {
                        markBreakable(mat, THIN_MODELS.has(id));
                        if (THIN_MODELS.has(id)) attachCanvasRipple(mat);
                    }
                });
            }
            const root = normalize(
                clone,
                h,
                spec.yaw,
                spec.pitch,
                spec.roll,
                spec.offset,
                spec.stretch,
            );
            // after the height is fitted, so the merlons stand on top without shrinking the wall
            if (spec.wallBuild) buildWall(clone, spec.wallBuild);
            if (spec.bakePose && !spec.skinned) {
                bakeSkinnedPose(root, gltf.animations ?? [], spec.bakePose);
            }
            // GPU-skinned units are measured standing in their idle, not in the rig's T-pose
            const releaseRestPose =
                spec.instancedSkin && spec.animation
                    ? poseInstancedSkinRest(root, gltf.animations ?? [], spec.animation)
                    : null;
            // measure after normalize+offset — real top relative to member origin
            const box = new Box3().setFromObject(root);
            visualHeights.set(id, Math.max(box.max.y, 0.05));
            // widest horizontal half-extent (x or z) — wings, siege frames, etc.
            visualHalfWidths.set(
                id,
                Math.max(
                    Math.abs(box.max.x),
                    Math.abs(box.min.x),
                    Math.abs(box.max.z),
                    Math.abs(box.min.z),
                    0.05,
                ),
            );
            root.updateMatrixWorld(true);
            if (PERCH_MODELS.has(id)) measureRoof(id, root);
            const firePick = spec.animation?.fire?.clip;
            const attackLocal = measureAttackNode(
                root,
                gltf.animations ?? [],
                typeof firePick === 'number' ? undefined : firePick,
                spec.animation?.fire?.hitAt,
            );
            if (attackLocal) {
                attackNodes.set(id, attackLocal);
                console.info(
                    `[unitModels] AttackNode '${id}' @ (${attackLocal.x.toFixed(3)}, ${attackLocal.y.toFixed(3)}, ${attackLocal.z.toFixed(3)})` +
                        (spec.animation?.fire?.clip ? ' (fire-pose sample)' : ''),
                );
            }
            // Unit1, Unit2, … — consecutive from 1, stop at the first gap
            const slots: { x: number; y: number; z: number }[] = [];
            for (let n = 1; ; n++) {
                const node = root.getObjectByName(`Unit${n}`);
                if (!node) break;
                const p = new Vector3();
                node.getWorldPosition(p);
                slots.push({ x: p.x, y: p.y, z: p.z });
            }
            // more spots between the authored ones (ModelSpec.extraSlots)
            const authored = slots.length;
            for (const e of spec.extraSlots ?? []) {
                const a = slots[e.between[0] - 1];
                const b = slots[e.between[1] - 1];
                if (!a || !b || e.between[0] > authored || e.between[1] > authored) continue;
                slots.push({ x: a.x + (b.x - a.x) * e.t, y: a.y + (b.y - a.y) * e.t, z: a.z + (b.z - a.z) * e.t });
            }
            if (slots.length > 0) {
                slotNodes.set(id, slots);
                console.info(`[unitModels] ${slots.length} unit slots on '${id}'`);
            }
            const flag = root.getObjectByName('Flag');
            if (flag) {
                const p = new Vector3();
                flag.getWorldPosition(p);
                flagNodes.set(id, { x: p.x, y: p.y, z: p.z });
                console.info(
                    `[unitModels] Flag '${id}' @ (${p.x.toFixed(3)}, ${p.y.toFixed(3)}, ${p.z.toFixed(3)})`,
                );
            }
            releaseRestPose?.();
            if (gltf.animations?.length) modelClips.set(id, gltf.animations);
            templates.set(id, root);
            // Rigged units stay on SkinnedMesh + mixer — baking would freeze bind pose.
            // bakePose models are static after bakeSkinnedPose and use InstancedMesh.
            if (!spec.skinned) {
                const skinned =
                    spec.instancedSkin && spec.animation
                        ? bakeInstancedSkin(root, gltf.animations ?? [], spec.animation, spec.hoofprints, spec.stickBones, spec.turret, spec.beamBones, spec.altLoad, spec.goreBone, spec.clutchBones, spec.shieldBone, CLIP_VARIANTS[id])
                        : null;
                const baked: InstanceAsset = skinned ? { parts: [skinned] } : bakeInstanceAsset(root);
                if (isStructureModel(id)) {
                    attachBuildingSnowToObject(root);
                    for (const part of baked.parts) attachBuildingSnow(part.material);
                }
                if (usesWingFlapModel(id)) {
                    for (const part of baked.parts) markCrowWingFlapMaterial(part.material);
                }
                instanceAssets.set(id, baked);
            } else if (isStructureModel(id)) {
                attachBuildingSnowToObject(root);
            }
            console.info(
                `[unitModels] loaded '${id}' from ${spec.url} (height ${visualHeights.get(id)!.toFixed(2)}` +
                    (spec.skinned
                        ? ', skinned — no InstancedMesh'
                        : spec.instancedSkin
                          ? instancedSkinOf(id)
                              ? ', GPU-skinned InstancedMesh'
                              : ', instancedSkin FAILED (no skinned mesh) → static InstancedMesh'
                          : spec.bakePose
                            ? ', bakePose → InstancedMesh'
                            : '') +
                    ')',
            );
            failedModels.delete(id);
        } catch (e) {
            failedModels.add(id);
            console.error(`[unitModels] '${id}' FAILED to load from ${spec.url}; using procedural mesh`, e);
        } finally {
            done += 1;
            onProgress?.(done, total);
        }
    };
    if (touchFirstDevice()) {
        // small devices decode one model at a time — 15 parallel 2K–4K
        // texture decodes is exactly the boot spike that kills mobile tabs
        for (const entry of entries) await loadEntry(entry);
    } else {
        await Promise.all(entries.map(loadEntry));
    }
    await farTriangles;
    console.info(`[unitModels] ready: ${[...templates.keys()].join(', ') || '(none)'}`);
    if (!only) scheduleModelRetry();
}

/** {@link modelBuildKey} plus roof snow, which is baked into the materials at load */
function staticModelKey(id: string, spec: ModelSpec, heights: Readonly<Record<string, number>>): string {
    return `${modelBuildKey(spec, heights[id])}${isStructureModel(id) ? '#structure' : ''}`;
}

/** Forget a loaded model: it renders procedurally until loaded again. */
function unloadUnitModel(id: string): void {
    const template = templates.get(id);
    const baked = instanceAssets.get(id);
    templates.delete(id);
    instanceAssets.delete(id);
    // GPU buffers only — anything still showing a clone re-uploads on its next frame
    if (template) disposeScene(template);
    for (const part of baked?.parts ?? []) {
        part.geometry.dispose();
        part.material.dispose();
    }
    visualHalfWidths.delete(id);
    attackNodes.delete(id);
    flagNodes.delete(id);
    slotNodes.delete(id);
    failedModels.delete(id);
    loadedKeys.delete(id);
    const seed = lastHeights?.[id];
    if (seed === undefined) visualHeights.delete(id);
    else seedUnitVisualHeight(id, seed);
}

// A level switched files or model data: reload exactly the models built from
// something else, drop the ones the level no longer has.
onAssetOverlaySwitch('unit models', async () => {
    await Promise.allSettled([...loadsInFlight]);
    const heights = lastHeights;
    if (!modelsRequested || !heights) return; // the boot load will read the current files
    for (const id of [...loadedKeys.keys()]) {
        if (!(id in MODEL_SPECS)) unloadUnitModel(id);
    }
    const stale = new Set(
        Object.entries(MODEL_SPECS)
            .filter(([id, spec]) => loadedKeys.get(id) !== staticModelKey(id, spec, heights))
            .map(([id]) => id),
    );
    if (stale.size === 0) return;
    console.info(`[unitModels] reloading for the new level: ${[...stale].join(', ')}`);
    for (const id of stale) unloadUnitModel(id);
    await loadUnitModels(heights, undefined, stale);
});
