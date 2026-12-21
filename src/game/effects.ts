import { elementTrailClear, elementTrailSize } from './simActor';
import { BLOOD_CRUSH_AIR, crushBlood } from './bloodTone';
import { screenShake } from './screenShake';
import {
    AdditiveBlending,
    Bone,
    Box3,
    BoxGeometry,
    BufferAttribute,
    BufferGeometry,
    CanvasTexture,
    Color,
    ConeGeometry,
    CylinderGeometry,
    DoubleSide,
    DynamicDrawUsage,
    Euler,
    Group,
    IcosahedronGeometry,
    InstancedBufferAttribute,
    InstancedMesh,
    Matrix4,
    Mesh,
    MeshBasicMaterial,
    MeshLambertMaterial,
    MeshStandardMaterial,
    NormalBlending,
    Points,
    Quaternion,
    Ray,
    Raycaster,
    ShaderMaterial,
    SkinnedMesh,
    SphereGeometry,
    Vector2,
    Vector3,
    type Intersection,
    type Material,
    type Object3D,
    type Scene,
    type Texture,
} from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { getGltfLoader } from '../engine/gltfLoader';
import type { Projectile, SimEvent } from './sim';
import { bloodParticleScale, bloodIntensityScale, stuckProjectileCap, prefs } from './prefs';
import type { FireVfxQuality, SceneryQuality } from './prefs';
import { applyTextureBudget, modelTextureBudget } from './textureBudget';
import {
    getUnitInstanceAsset,
    getUnitVisualHalfWidth,
    getUnitVisualHeight,
} from './unitModels';
import { BATCHED_LAYER } from './batchedLayer';
import type { BuildingBreakup } from './buildingBreakup';
import { meanColorOf, rubbleSourceAt, type BuildingColors } from './buildingColors';
import { groundHeightAt, waterGroundAt, worldHeightAt } from './map';
import { ICE_TOP_Y } from './moat';
import { THEME } from '../theme';
import { assetUrl, onAssetOverlaySwitch } from './assets';

/** Per-style flight pool — plenty for rapid-fire archers later. */
const MAX_PROJECTILES = 1024;
const MAX_PARTICLES = 6144;
const GRAVITY = -14;
/** wizard orb visual scale vs unit sphere (sim hit radius unchanged) */
const ORB_SCALE = 2.4;
/** Unit-length bolt.glb → world length for archer / ballista. */
const ARROW_SCALE = 3.2;
const LARGE_ARROW_SCALE = 9.5; // between prior 8.5 and the too-small 5.95

/** Apply uniform or length/thickness scale onto a style's base Vector3 (Z = flight). */
function applyProjectileScale(
    out: Vector3,
    base: Vector3,
    scale?: number | { length?: number; thickness?: number },
): Vector3 {
    if (scale === undefined) return out.copy(base);
    if (typeof scale === 'number') return out.copy(base).multiplyScalar(scale);
    const len = scale.length ?? 1;
    const thick = scale.thickness ?? 1;
    return out.set(base.x * thick, base.y * thick, base.z * len);
}

/**
 * One stone pool for crow rocks + Hammerer discs: per-instance `instanceTint`
 * (rgb + a). Opaque white = textured rock; a<1 = flat translucent tint (no map).
 */
function patchStoneProjectileMaterial(
    material: MeshStandardMaterial | MeshLambertMaterial,
): void {
    material.transparent = true;
    material.opacity = 1;
    // Crow stays depth-written; translucent discs still composite OK in one pass.
    material.depthWrite = true;
    const prevCompile = material.onBeforeCompile;
    const prevKey = material.customProgramCacheKey?.bind(material);
    material.customProgramCacheKey = () =>
        `${prevKey?.() ?? material.type}|stoneInstanceTint`;
    material.onBeforeCompile = (shader, renderer) => {
        prevCompile?.call(material, shader, renderer);
        shader.vertexShader = shader.vertexShader
            .replace(
                '#include <common>',
                `#include <common>
attribute vec4 instanceTint;
varying vec4 vInstanceTint;`,
            )
            .replace(
                '#include <begin_vertex>',
                `#include <begin_vertex>
vInstanceTint = instanceTint;`,
            );
        shader.fragmentShader = shader.fragmentShader
            .replace(
                '#include <common>',
                `#include <common>
varying vec4 vInstanceTint;`,
            )
            .replace(
                '#include <color_fragment>',
                `#include <color_fragment>
if (vInstanceTint.a < 0.999) {
  // Splash disc: flat tinted energy, ignore rock albedo
  diffuseColor = vec4(vInstanceTint.rgb, vInstanceTint.a);
} else {
  diffuseColor.rgb *= vInstanceTint.rgb;
}`,
            );
    };
    material.needsUpdate = true;
}

/** Hammerer splash disc — denser so the tint reads clearly. */
const STONE_DISC_OPACITY = 0.8;
/** Full yellow↔orange loop length (seconds). */
const STONE_DISC_CYCLE_SEC = 0.55;
const STONE_DISC_STOPS = [
    new Color(THEME.projectile), // yellow
    new Color(0xff8a1a), // orange
    new Color(THEME.projectile), // yellow
];

/** Lerp through {@link STONE_DISC_STOPS} for a looping disc heat shimmer. */
function sampleStoneDiscTint(out: Color, timeSec: number): void {
    const n = STONE_DISC_STOPS.length - 1;
    const phase = ((timeSec % STONE_DISC_CYCLE_SEC) / STONE_DISC_CYCLE_SEC) * n;
    const i = Math.min(n - 1, Math.floor(phase));
    const f = phase - i;
    out.copy(STONE_DISC_STOPS[i]!).lerp(STONE_DISC_STOPS[i + 1]!, f);
}

/**
 * A burning stone's albedo multiplier (mortar with Fire): the rock reads as
 * heated through rather than painted orange, so the values go above 1 — dark
 * cracks stay dark, lit faces glow. Breathes between the two over
 * {@link STONE_EMBER_CYCLE_SEC}; the flame itself comes from FireFx.
 */
// red like the ground fire (groundFlames / map.ts FIRE_PATCHES_GLSL), not orange
// (instancedSkin.ts iskinLoadTint repeats these for a stone still in its bucket)
const STONE_EMBER_HOT = new Color(3.4, 0.55, 0.12);
const STONE_EMBER_COOL = new Color(2.2, 0.3, 0.08);
const STONE_EMBER_CYCLE_SEC = 0.42;
/** a stone carrying frost / acid (UnitType.breath by runes) — × the rock's albedo
 * (instancedSkin.ts iskinLoadTint repeats these for a stone still in its bucket) */
const STONE_FROST_TINT = new Color(1.25, 1.85, 2.6);
const STONE_ACID_TINT = new Color(0.85, 2.3, 0.45);
/** …a hex: the hexed units' flicker (unitInstances.ts 'hex') */
const STONE_HEX_ON = new Color(0.45, 1.6, 3.0);
const STONE_HEX_OFF = new Color(0.2, 0.45, 0.7);
/** arrows / bolts carrying an element: at most this many drawn tinted at once (more: plain) */
const ELEM_ARROW_MAX = 256;
/** …how much of their tint they glow with (× instance colour, added as emissive) */
const ELEM_ARROW_GLOW = 0.45;
/** …their tint (× the bolt's albedo, and the glow): red-hot, icy, acid green, hex cyan (flickering) */
const ARROW_FIRE = new Color(2.2, 0.55, 0.2);
const ARROW_FROST = new Color(1.1, 1.6, 2.4);
const ARROW_ACID = new Color(0.9, 2.2, 0.4);
const ARROW_HEX_ON = new Color(0.6, 1.7, 2.8);
const ARROW_HEX_OFF = new Color(0.25, 0.5, 0.8);

function sampleStoneEmberTint(out: Color, timeSec: number): void {
    const phase = (timeSec % STONE_EMBER_CYCLE_SEC) / STONE_EMBER_CYCLE_SEC;
    // triangle wave — glow up, glow down, no seam
    const f = phase < 0.5 ? phase * 2 : (1 - phase) * 2;
    out.copy(STONE_EMBER_COOL).lerp(STONE_EMBER_HOT, f);
}

/** Crow-rider thrown rock — flight pool and ground debris share this geometry. */
const CROW_STONE_GEO_R = 0.84;
let crowStoneGeometry: IcosahedronGeometry | null = null;
function getCrowStoneGeometry(): IcosahedronGeometry {
    if (!crowStoneGeometry) crowStoneGeometry = new IcosahedronGeometry(CROW_STONE_GEO_R, 0);
    return crowStoneGeometry;
}

const BOLT_URL = (): string => assetUrl('models/bolt.glb');

interface BoltAsset {
    geometry: BufferGeometry;
    material: MeshStandardMaterial;
    /** Local +Z of the tip after unit-length bake (center at 0). */
    tipZ: number;
}

let boltAsset: BoltAsset | null = null;
let boltLoad: Promise<BoltAsset | null> | null = null;
/** file URL of the last bolt load */
let boltFrom = '';

/** Brighter sibling burst for oversized death gore. */
function lightenBlood(hex: number): number {
    const c = new Color(hex);
    c.offsetHSL(0.02, 0.08, 0.14);
    return c.getHex();
}

type ProjectileStyle = Projectile['style'];

/**
 * Shaft + tip + flat fletching along +Z (nose forward).
 * Fletching is thin vanes — not a rear cone (that read as a second tip).
 * Kept as fallback if {@link preloadProjectileBolt} fails.
 */
function makeArrowGeometry(scale: number): BufferGeometry {
    const shaft = new CylinderGeometry(0.032 * scale, 0.038 * scale, 1.35 * scale, 6);
    shaft.rotateX(Math.PI / 2);

    const tip = new ConeGeometry(0.095 * scale, 0.4 * scale, 6);
    tip.rotateX(Math.PI / 2);
    tip.translate(0, 0, 0.72 * scale);

    // three feather vanes around the nock
    const vanes: BufferGeometry[] = [];
    for (let i = 0; i < 3; i++) {
        const vane = new BoxGeometry(0.018 * scale, 0.2 * scale, 0.34 * scale);
        vane.translate(0, 0.09 * scale, -0.72 * scale);
        vane.rotateZ((i * Math.PI * 2) / 3);
        vanes.push(vane);
    }

    // small nock block at the very back
    const nock = new BoxGeometry(0.05 * scale, 0.05 * scale, 0.06 * scale);
    nock.translate(0, 0, -0.92 * scale);

    return mergeGeometries([shaft, tip, nock, ...vanes])!;
}

const _dq = new Vector3();

function dequantizeGeometry(source: BufferGeometry): BufferGeometry {
    const geo = source.clone();
    for (const name of Object.keys(geo.attributes)) {
        const attr = geo.getAttribute(name);
        if (!attr) continue;
        if (attr.array instanceof Float32Array && !attr.normalized) continue;
        const itemSize = attr.itemSize;
        const count = attr.count;
        const out = new Float32Array(count * itemSize);
        for (let i = 0; i < count; i++) {
            if (itemSize === 3) {
                _dq.fromBufferAttribute(attr, i);
                out[i * 3] = _dq.x;
                out[i * 3 + 1] = _dq.y;
                out[i * 3 + 2] = _dq.z;
            } else if (itemSize === 2) {
                out[i * 2] = attr.getX(i);
                out[i * 2 + 1] = attr.getY(i);
            } else {
                for (let k = 0; k < itemSize; k++) out[i * itemSize + k] = attr.getComponent(i, k);
            }
        }
        geo.setAttribute(name, new BufferAttribute(out, itemSize));
    }
    return geo;
}

/**
 * Align shaft so the tip points along +Z (ProjectileRenderer flight axis).
 * Tripo bolts are often diagonal in XY with sparse mid-shaft verts — PCA finds
 * the real long axis; the narrower end is treated as the tip.
 */
function alignShaftToPlusZ(geo: BufferGeometry): void {
    const pos = geo.getAttribute('position');
    if (!pos || pos.count < 3) return;

    const c = new Vector3();
    for (let i = 0; i < pos.count; i++) c.add(_dq.fromBufferAttribute(pos, i));
    c.multiplyScalar(1 / pos.count);

    let cxx = 0;
    let cxy = 0;
    let cxz = 0;
    let cyy = 0;
    let cyz = 0;
    let czz = 0;
    for (let i = 0; i < pos.count; i++) {
        const x = pos.getX(i) - c.x;
        const y = pos.getY(i) - c.y;
        const z = pos.getZ(i) - c.z;
        cxx += x * x;
        cxy += x * y;
        cxz += x * z;
        cyy += y * y;
        cyz += y * z;
        czz += z * z;
    }

    // Power iteration → principal axis
    let ax = 1;
    let ay = 0;
    let az = 0;
    for (let it = 0; it < 32; it++) {
        const nx = cxx * ax + cxy * ay + cxz * az;
        const ny = cxy * ax + cyy * ay + cyz * az;
        const nz = cxz * ax + cyz * ay + czz * az;
        const len = Math.hypot(nx, ny, nz) || 1;
        ax = nx / len;
        ay = ny / len;
        az = nz / len;
    }

    let tMin = Infinity;
    let tMax = -Infinity;
    let rLo = 0;
    let rHi = 0;
    const ts: { t: number; r: number }[] = [];
    for (let i = 0; i < pos.count; i++) {
        const x = pos.getX(i) - c.x;
        const y = pos.getY(i) - c.y;
        const z = pos.getZ(i) - c.z;
        const t = x * ax + y * ay + z * az;
        const r = Math.hypot(x - t * ax, y - t * ay, z - t * az);
        tMin = Math.min(tMin, t);
        tMax = Math.max(tMax, t);
        ts.push({ t, r });
    }
    const span = Math.max(tMax - tMin, 1e-6);
    for (const s of ts) {
        const u = (s.t - tMin) / span;
        if (u < 0.28) rLo = Math.max(rLo, s.r);
        else if (u > 0.72) rHi = Math.max(rHi, s.r);
    }
    // Tip = narrower end; tipDir points from center toward the tip.
    const tipDir = new Vector3(ax, ay, az);
    if (rLo <= rHi) tipDir.negate();

    const rot = new Matrix4().makeRotationFromQuaternion(
        new Quaternion().setFromUnitVectors(tipDir.normalize(), new Vector3(0, 0, 1)),
    );
    geo.applyMatrix4(new Matrix4().makeTranslation(-c.x, -c.y, -c.z));
    geo.applyMatrix4(rot);
}

/**
 * Shared bake for the effect GLBs (bolt, brick, rock): merges every mesh in
 * world space, clones the first standard material (adjusted by `tune`),
 * centres the result on the origin and scales its longest axis to
 * `targetLength`. `beforeCenter` runs on the merged geometry first.
 * Returns geometry with a fresh bounding box and normals; material is null
 * when the file has no MeshStandardMaterial (callers supply a fallback).
 */
function bakeEffectScene(
    scene: Group,
    opts: {
        targetLength: number;
        tune: (material: MeshStandardMaterial) => void;
        beforeCenter?: (geo: BufferGeometry) => void;
    },
): { geometry: BufferGeometry; material: MeshStandardMaterial | null } | null {
    const budget = modelTextureBudget();
    if (budget) applyTextureBudget(scene, budget);

    scene.updateMatrixWorld(true);
    const geos: BufferGeometry[] = [];
    let material: MeshStandardMaterial | null = null;
    const scratch = new Matrix4();

    scene.traverse((o) => {
        const mesh = o as Mesh;
        if (!mesh.isMesh || !mesh.geometry) return;
        const mat = (Array.isArray(mesh.material) ? mesh.material[0] : mesh.material) as Material;
        if (mat instanceof MeshStandardMaterial && !material) {
            material = mat.clone();
            opts.tune(material);
        }
        const geo = dequantizeGeometry(mesh.geometry);
        scratch.copy(mesh.matrixWorld);
        geo.applyMatrix4(scratch);
        geos.push(geo);
    });

    if (geos.length === 0) return null;
    const merged = geos.length === 1 ? geos[0]! : mergeGeometries(geos)!;
    for (let i = 1; i < geos.length; i++) geos[i]!.dispose();

    opts.beforeCenter?.(merged);

    merged.computeBoundingBox();
    const box = merged.boundingBox!;
    const size = new Vector3();
    box.getSize(size);
    const center = new Vector3();
    box.getCenter(center);
    merged.translate(-center.x, -center.y, -center.z);
    const s = opts.targetLength / Math.max(size.x, size.y, size.z, 1e-3);
    merged.scale(s, s, s);
    // re-centre after scale (floating error)
    merged.computeBoundingBox();
    const box2 = merged.boundingBox!;
    merged.translate(
        -(box2.min.x + box2.max.x) * 0.5,
        -(box2.min.y + box2.max.y) * 0.5,
        -(box2.min.z + box2.max.z) * 0.5,
    );
    merged.computeBoundingBox();
    merged.computeVertexNormals();
    return { geometry: merged, material };
}

/** Brick and rock chips: duller metal, pulled forward so they don't z-fight the ground. */
function tuneChipMaterial(m: MeshStandardMaterial): void {
    if (typeof m.metalness === 'number') m.metalness = Math.min(m.metalness, 0.35);
    m.envMapIntensity = 1.0;
    m.flatShading = false;
    m.polygonOffset = true;
    m.polygonOffsetFactor = -2;
    m.polygonOffsetUnits = -2;
}

/**
 * Bake bolt.glb into unit-length +Z-forward geometry (matches projectile flight
 * orientation). Shaft axis is detected via PCA — Tripo often exports it askew.
 */
function prepareBoltFromScene(scene: Group): BoltAsset | null {
    const baked = bakeEffectScene(scene, {
        targetLength: 1,
        beforeCenter: alignShaftToPlusZ,
        tune: (m) => {
            if (typeof m.metalness === 'number') m.metalness = Math.min(m.metalness, 0.55);
            m.envMapIntensity = 1.05;
            m.flatShading = false;
        },
    });
    if (!baked) return null;
    const tipZ = Math.max(baked.geometry.boundingBox!.max.z, 0.35);
    const material =
        baked.material ??
        new MeshStandardMaterial({
            color: 0x8a6a3c,
            roughness: 0.75,
            metalness: 0.15,
        });
    return { geometry: baked.geometry, material, tipZ };
}

/** Load shared bolt mesh for archer / ballista InstancedMesh pools. Safe to call repeatedly. */
export async function preloadProjectileBolt(): Promise<void> {
    if (boltAsset) return;
    if (!boltLoad) {
        boltLoad = (async () => {
            try {
                boltFrom = BOLT_URL();
                const gltf = await getGltfLoader().loadAsync(boltFrom);
                const prepared = prepareBoltFromScene(gltf.scene);
                if (!prepared) throw new Error('no meshes in bolt.glb');
                boltAsset = prepared;
                console.info(
                    `[effects] bolt.glb ready (${prepared.geometry.getAttribute('position')?.count ?? 0} verts)`,
                );
                return prepared;
            } catch (e) {
                console.error('[effects] bolt.glb failed — procedural arrows', e);
                return null;
            }
        })();
    }
    await boltLoad;
}

/** World-space tip offset along flight dir for a bolt instance (matches 3D mesh tip). */
export function boltTipWorldOffset(style: 'arrow' | 'largeArrow'): number {
    const tipZ = boltAsset?.tipZ ?? 0.5;
    const scale = style === 'largeArrow' ? LARGE_ARROW_SCALE : ARROW_SCALE;
    return tipZ * scale;
}

const BRICK_URL = (): string => assetUrl('models/brick.glb');

interface BrickAsset {
    geometry: BufferGeometry;
    material: MeshStandardMaterial;
    /** Local Y size after normalize (unit longest axis) — for ground rest. */
    height: number;
}

let brickAsset: BrickAsset | null = null;
let brickLoad: Promise<BrickAsset | null> | null = null;
/** file URL of the last brick load */
let brickFrom = '';
/** Half-height used by {@link chipRestY}; updated when brick.glb loads. */
let brickHalfExtentY = 0.24;

/** Bake brick.glb into a centered unit-size chip with its own albedo. */
function prepareBrickFromScene(scene: Group): BrickAsset | null {
    const baked = bakeEffectScene(scene, { targetLength: 1, tune: tuneChipMaterial });
    if (!baked) return null;
    const material =
        baked.material ??
        new MeshStandardMaterial({
            color: 0xa09c92,
            roughness: 0.9,
            metalness: 0.05,
            polygonOffset: true,
            polygonOffsetFactor: -2,
            polygonOffsetUnits: -2,
        });
    const box = baked.geometry.boundingBox!;
    return { geometry: baked.geometry, material, height: Math.max(box.max.y - box.min.y, 0.05) };
}

/** Load shared masonry chip mesh. Safe to call repeatedly. */
export async function preloadDebrisBrick(): Promise<void> {
    if (brickAsset) return;
    if (!brickLoad) {
        brickLoad = (async () => {
            try {
                brickFrom = BRICK_URL();
                const gltf = await getGltfLoader().loadAsync(brickFrom);
                const prepared = prepareBrickFromScene(gltf.scene);
                if (!prepared) throw new Error('no meshes in brick.glb');
                brickAsset = prepared;
                brickHalfExtentY = prepared.height * 0.5;
                console.info(
                    `[effects] brick.glb ready (${prepared.geometry.getAttribute('position')?.count ?? 0} verts, h=${prepared.height.toFixed(3)})`,
                );
                return prepared;
            } catch (e) {
                console.error('[effects] brick.glb failed — box debris fallback', e);
                return null;
            }
        })();
    }
    await brickLoad;
}

const ROCK_URL = (): string => assetUrl('models/rock.glb');

interface RockAsset {
    geometry: BufferGeometry;
    material: MeshStandardMaterial;
    height: number;
}

let rockAsset: RockAsset | null = null;
let rockLoad: Promise<RockAsset | null> | null = null;
/** file URL of the last rock load */
let rockFrom = '';
/** Half-extent for grounded crow stones; icosahedron radius until rock.glb loads. */
let crowStoneHalfExtentY = CROW_STONE_GEO_R;

/** High/ultra scenery gets rock.glb; medium/low/off keep the cheap icosahedron. */
export function crowRockGlbEnabled(quality: SceneryQuality = prefs().scenery): boolean {
    return quality === 'high' || quality === 'ultra';
}

/** Bake rock.glb to crow-stone size (longest axis ≈ 2× icosahedron radius). */
function prepareRockFromScene(scene: Group): RockAsset | null {
    const baked = bakeEffectScene(scene, { targetLength: CROW_STONE_GEO_R * 2, tune: tuneChipMaterial });
    if (!baked) return null;
    const material =
        baked.material ??
        new MeshStandardMaterial({
            color: THEME.scenery.rock,
            roughness: 0.92,
            metalness: 0.05,
            polygonOffset: true,
            polygonOffsetFactor: -2,
            polygonOffsetUnits: -2,
        });
    const box = baked.geometry.boundingBox!;
    return { geometry: baked.geometry, material, height: Math.max(box.max.y - box.min.y, 0.05) };
}

/** Load crow-rider rock.glb when scenery is high/ultra. Safe to call repeatedly. */
export async function preloadCrowRock(): Promise<void> {
    if (!crowRockGlbEnabled()) return;
    if (rockAsset) return;
    if (!rockLoad) {
        rockLoad = (async () => {
            try {
                rockFrom = ROCK_URL();
                const gltf = await getGltfLoader().loadAsync(rockFrom);
                const prepared = prepareRockFromScene(gltf.scene);
                if (!prepared) throw new Error('no meshes in rock.glb');
                rockAsset = prepared;
                crowStoneHalfExtentY = prepared.height * 0.5;
                console.info(
                    `[effects] rock.glb ready (${prepared.geometry.getAttribute('position')?.count ?? 0} verts, h=${prepared.height.toFixed(3)})`,
                );
                return prepared;
            } catch (e) {
                console.error('[effects] rock.glb failed — icosahedron crow stones', e);
                return null;
            }
        })();
    }
    await rockLoad;
}

// A level replaced bolt / brick / rock: reload the ones loaded from another file
// (a failed load too — the level's file may be the one that works).
onAssetOverlaySwitch('projectile and debris models', async () => {
    await Promise.allSettled([boltLoad, brickLoad, rockLoad]);
    const reloads: Promise<void>[] = [];
    if (boltLoad && boltFrom !== BOLT_URL()) {
        boltAsset?.geometry.dispose();
        boltAsset?.material.dispose();
        boltAsset = null;
        boltLoad = null;
        reloads.push(preloadProjectileBolt());
    }
    if (brickLoad && brickFrom !== BRICK_URL()) {
        brickAsset?.geometry.dispose();
        brickAsset?.material.dispose();
        brickAsset = null;
        brickLoad = null;
        brickHalfExtentY = 0.24;
        reloads.push(preloadDebrisBrick());
    }
    if (rockLoad && rockFrom !== ROCK_URL()) {
        rockAsset?.geometry.dispose();
        rockAsset?.material.dispose();
        rockAsset = null;
        rockLoad = null;
        crowStoneHalfExtentY = CROW_STONE_GEO_R;
        reloads.push(preloadCrowRock());
    }
    await Promise.all(reloads);
});

/** pulsing additive magic orb — hot core + cyan rim (visual only) */
function makeOrbMaterial(): ShaderMaterial {
    return new ShaderMaterial({
        uniforms: {
            uTime: { value: 0 },
            uCore: { value: new Color(0xffffff) },
            uMid: { value: new Color(0xa8f7ff) },
            uGlow: { value: new Color(THEME.projectileOrb) },
        },
        transparent: true,
        depthWrite: false,
        blending: AdditiveBlending,
        fog: false,
        vertexShader: /* glsl */ `
            varying vec3 vNormal;
            varying vec3 vView;
            varying float vPulse;
            uniform float uTime;
            void main() {
                float pulse = 1.0 + 0.12 * sin(uTime * 8.0 + position.x * 4.0);
                vPulse = pulse;
                vec3 pos = position * pulse;
                #ifdef USE_INSTANCING
                mat4 im = instanceMatrix;
                #else
                mat4 im = mat4(1.0);
                #endif
                vec4 world = im * vec4(pos, 1.0);
                vec4 mv = modelViewMatrix * world;
                vNormal = normalize(normalMatrix * mat3(im) * normal);
                vView = normalize(-mv.xyz);
                gl_Position = projectionMatrix * mv;
            }
        `,
        fragmentShader: /* glsl */ `
            varying vec3 vNormal;
            varying vec3 vView;
            varying float vPulse;
            uniform vec3 uCore;
            uniform vec3 uMid;
            uniform vec3 uGlow;
            uniform float uTime;
            void main() {
                float fresnel = pow(1.0 - max(dot(normalize(vNormal), normalize(vView)), 0.0), 2.2);
                float swirl = 0.5 + 0.5 * sin(uTime * 6.0 + fresnel * 9.0);
                vec3 col = mix(uCore, uMid, fresnel * 0.65 + swirl * 0.2);
                col = mix(col, uGlow, fresnel);
                float alpha = 0.35 + fresnel * 0.75 + 0.1 * swirl;
                gl_FragColor = vec4(col * (1.1 + 0.25 * vPulse), alpha);
            }
        `,
    });
}

/**
 * Visual-only particles — never part of the deterministic sim.
 * Additive sparks for muzzle/explosions; normal-blended blood so hits stay dark.
 */
/** plate-armoured units: a hit on them strikes a few sparks off the metal, besides the blood */
const ARMORED: ReadonlySet<string> = new Set(['knight', 'teutonic', 'paladin', 'hordeKnight', 'hordeKomtur', 'dwarf', 'hammerer']);

/** how far the ground is snowed over (0..1): dust off it turns to snow (Game, from the scenery) */
let groundSnow = 0;
export function setParticleSnowCover(cover: number): void {
    groundSnow = Math.min(1, Math.max(0, cover));
}
const _snowA = new Color();
const _snowB = new Color(0xeef2f6);
/** an earth / dust colour, whitened by the snow lying on the ground */
function snowed(hex: number): number {
    if (groundSnow <= 0.05) return hex;
    return _snowA.setHex(hex).lerp(_snowB, groundSnow * 0.8).getHex();
}

/** after a heavy body's death, until it lies on the ground (s) — about its tip-over */
const THUD_DELAY = 0.5;
/** feathers / fur off a flyer's death: its two colours, by unit type */
const FLAKE_COLORS: Readonly<Record<string, readonly [number, number]>> = {
    crowRider: [0x17151a, 0x3a3440],
    bat: [0x2e2420, 0x4a3a32],
};
/** the walking dead: grave dust puffs off them as they drop */
const GRAVE_DUST: ReadonlySet<string> = new Set(['hordeZombie', 'hordeFarmer']);

export class Particles {
    private readonly sparks: ParticlePool;
    private readonly blood: ParticlePool;
    /** a heal pulse's motes: three times a spark's size, floating up slowly instead of falling */
    private readonly healMotes: SoftParticlePool;
    private readonly darkBlood = new Color();
    /** feathers and fur tufts: slow, drifting down (a crow's or a bat's death) */
    private readonly flakes: SoftParticlePool;
    /** heavy bodies still falling: their dust ring goes up when they land */
    private readonly thuds: { at: number; x: number; z: number; r: number }[] = [];
    private clock = 0;

    constructor(scene: Scene) {
        this.sparks = new ParticlePool(scene, AdditiveBlending, 1.4);
        this.blood = new ParticlePool(scene, NormalBlending, 1.2);
        this.healMotes = new SoftParticlePool(scene, {
            blending: AdditiveBlending,
            size: 4.2,
            gravity: 0.6, // a slight lift: they keep rising as they fade
            drag: 0.6,
            fadeIn: 0.15,
            fadeStart: 0.6,
            maxParticles: 1024,
        });
        this.flakes = new SoftParticlePool(scene, {
            blending: NormalBlending,
            size: 2.4,
            gravity: -2.4, // falls, but the drag holds it to a slow drift
            drag: 2.6,
            sizeGrowth: 0,
            fadeStart: 0.25,
            maxParticles: 384,
        });
    }

    /**
     * Hammer impact dust: kicks up from points across the oriented rectangle
     * so the cloud follows the footprint instead of a circle.
     */
    private spawnRectExplosionDust(
        x: number,
        y: number,
        z: number,
        rect: { halfWidth: number; halfDepth: number; yaw: number },
        heavy: boolean,
    ): void {
        const c = Math.cos(rect.yaw);
        const sn = Math.sin(rect.yaw);
        const hw = rect.halfWidth;
        const hd = rect.halfDepth;
        const samples = heavy ? 36 : 22;
        for (let i = 0; i < samples; i++) {
            const lx = (Math.random() * 2 - 1) * hw * 0.95;
            const lz = (Math.random() * 2 - 1) * hd * 0.95;
            const px = x + lx * c - lz * sn;
            const pz = z + lx * sn + lz * c;
            const ox = (lx / Math.max(hw, 1e-3)) * c - (lz / Math.max(hd, 1e-3)) * sn;
            const oz = (lx / Math.max(hw, 1e-3)) * sn + (lz / Math.max(hd, 1e-3)) * c;
            const olen = Math.hypot(ox, oz) || 1;
            this.burst(px, y, pz, {
                count: heavy ? 3 : 2,
                color: i % 3 === 0 ? 0xb8a888 : 0x6e6558,
                speed: heavy ? 5.5 : 4,
                life: 0.55 + Math.random() * 0.25,
                up: heavy ? 4.5 : 3.2,
                dir: { x: ox / olen, y: 0.35, z: oz / olen },
            });
        }
        for (let i = 0; i < 10; i++) {
            const lx = (Math.random() * 2 - 1) * hw * 0.35;
            const lz = (Math.random() * 2 - 1) * hd * 0.9;
            const px = x + lx * c - lz * sn;
            const pz = z + lx * sn + lz * c;
            this.burst(px, y + 0.15, pz, {
                count: 2,
                color: 0x4a4338,
                speed: 3,
                life: 0.7,
                up: 5,
            });
        }
    }

    /** earth thrown up by diggers (BattleSim.takeDigDirt): a little as they dig along, the summon's burst as they go down or come up */
    digDirt(spots: readonly { x: number; y: number; z: number; big: boolean }[]): void {
        for (const s of spots) {
            if (s.big) {
                this.burst(s.x, s.y + 0.3, s.z, { count: 8, color: 0x8a6a42, speed: 4, life: 0.5, up: 6 });
                this.burst(s.x, s.y + 0.1, s.z, { count: 4, color: 0x5c4a30, speed: 2.5, life: 0.6, up: 4, blood: true });
            } else {
                this.burst(s.x, s.y + 0.2, s.z, { count: 2, color: 0x8a6a42, speed: 2.2, life: 0.45, up: 4.5 });
            }
        }
    }

    burst(
        x: number,
        y: number,
        z: number,
        opts: {
            count: number;
            color: number;
            speed: number;
            life: number;
            up?: number;
            blood?: boolean;
            dir?: { x: number; y: number; z: number };
            spread?: number;
        },
    ): void {
        if (!opts.blood) {
            this.sparks.burst(x, y, z, opts);
            return;
        }
        // blood volume + energy follow the bloodFx graphics setting (0 = off)
        const scale = bloodParticleScale();
        if (scale <= 0) return;
        const count = Math.max(1, Math.round(opts.count * scale));
        // lower tiers keep blood low, slow and tight; high/ultra fountain
        const energy = bloodIntensityScale();
        // the puddles' dark wet-stain hue, a little lighter in the air (crushed in sRGB, like the stain)
        this.darkBlood.setHex(crushBlood(opts.color, BLOOD_CRUSH_AIR));
        this.blood.burst(x, y, z, {
            ...opts,
            count,
            color: this.darkBlood.getHex(),
            speed: opts.speed * energy,
            up: (opts.up ?? 2) * energy,
            spread: energy,
        });
    }

    /**
     * Squashed under a vehicle's front: the blood has no room under the hull, so it squirts out
     * hard to both sides, fountains up and sprays ahead of the tracks — far more than a kill.
     */
    private spawnSquashSplatter(x: number, y: number, z: number, dx: number, dz: number, blood?: number): void {
        const dark = blood ?? THEME.death;
        const light = blood != null ? lightenBlood(blood) : THEME.deathSecondary;
        const low = Math.max(0.4, y * 0.35); // squeezed out near the ground, not from the torso
        for (const side of [-1, 1]) {
            // the main jets: out from under the tracks, flat and fast
            // flat: it sprays out along the ground, it doesn't fountain
            this.burst(x, low, z, { count: 34, color: dark, speed: 32, life: 1.1, up: 1.2, blood: true, dir: { x: -dz * side, y: 0.06, z: dx * side }, spread: 0.3 });
            this.burst(x, low + 0.2, z, { count: 18, color: light, speed: 24, life: 0.85, up: 1.8, blood: true, dir: { x: -dz * side + dx * 0.4, y: 0.12, z: dx * side + dz * 0.4 }, spread: 0.4 });
        }
        // a low splash all round, and a spray thrown ahead of the hull
        this.burst(x, low + 0.2, z, { count: 24, color: dark, speed: 16, life: 0.9, up: 3, blood: true, spread: 0.6 });
        this.burst(x, low, z, { count: 22, color: light, speed: 34, life: 0.8, up: 1, blood: true, dir: { x: dx, y: 0.06, z: dz }, spread: 0.35 });
    }

    /** Heavy slam: dust thrown outward from a tight circle so a ring races to `radius`. */
    private spawnShockRing(x: number, y: number, z: number, radius: number): void {
        const n = Math.round(Math.min(64, 14 + radius * 4));
        for (let i = 0; i < n; i++) {
            const a = (i / n) * Math.PI * 2 + Math.random() * 0.15;
            const dx = Math.cos(a);
            const dz = Math.sin(a);
            this.burst(x + dx * 0.8, y + 0.15, z + dz * 0.8, {
                count: 3,
                color: i % 2 ? 0xb8a888 : 0x8a7d68,
                speed: radius * 3, // ≈ 0.35 × speed travelled under the pool drag → reaches `radius`
                life: 0.55 + Math.random() * 0.15,
                up: 1.2,
                dir: { x: dx, y: 0.08, z: dz },
                spread: 0.4,
            });
        }
    }

    update(dt: number): void {
        this.clock += dt;
        for (let i = this.thuds.length - 1; i >= 0; i--) {
            const t = this.thuds[i]!;
            if (t.at > this.clock) continue;
            this.thuds.splice(i, 1);
            this.thudDust(t.x, t.z, t.r);
        }
        this.sparks.update(dt);
        this.blood.update(dt);
        this.healMotes.update(dt);
        this.flakes.update(dt);
    }

    /** one glowing ember drifting up off the ground (a fire dying down): small, slow, rising */
    ember(x: number, y: number, z: number, color: number): void {
        this.healMotes.burst(x, y, z, { count: 1, color, colorEnd: 0x6a1a00, speed: 0.5, life: 1.4 + Math.random() * 0.8, up: 0.9, sizeMul: 0.3 });
    }

    /** a heavy body landing: dust kicked out in a ring round it, a short low shake */
    private thudDust(x: number, z: number, r: number): void {
        const ground = worldHeightAt(x, z);
        // fell into water: the splash is the water's (no dust off a lake)
        if (waterGroundAt(x, z) < ground - 0.2) return;
        const n = Math.round(10 + r * 3);
        for (let i = 0; i < n; i++) {
            const a = (i / n) * Math.PI * 2 + Math.random() * 0.4;
            const cx = Math.cos(a);
            const cz = Math.sin(a);
            const at = r * (0.6 + Math.random() * 0.4);
            this.burst(x + cx * at, ground + 0.2, z + cz * at, {
                count: 2,
                color: snowed(i % 3 === 0 ? 0xb8a888 : 0x7a6e5c),
                speed: 3 + r * 0.6,
                life: 0.8 + Math.random() * 0.4,
                up: 1.2,
                dir: { x: cx, y: 0.12, z: cz },
                blood: true,
            });
        }
        screenShake({ intensity: Math.min(0.35, 0.08 * r), duration: 0.22, frequency: 28 });
    }


    spawnFromEvents(events: readonly SimEvent[]): void {
        for (const e of events) {
            switch (e.kind) {
                case 'muzzle':
                    this.burst(e.x, e.y, e.z, { count: 3, color: THEME.muzzle, speed: 5, life: 0.15, up: 1 });
                    break;
                case 'impact': {
                    // spray exits the far side, along the bullet/strike direction
                    const dir = e.dx !== undefined ? { x: e.dx, y: e.dy ?? 0, z: e.dz ?? 0 } : undefined;
                    if (!e.flesh) {
                        if (e.masonry) {
                            // tower-stone dust at the contact — outward from facade, then down
                            let ox = e.cx !== undefined ? e.x - e.cx : -(e.dx ?? 0);
                            let oz = e.cz !== undefined ? e.z - (e.cz ?? 0) : -(e.dz ?? 0);
                            const olen = Math.hypot(ox, oz) || 1;
                            ox /= olen;
                            oz /= olen;
                            const out = { x: ox, y: -0.5, z: oz };
                            const own = rubbleSourceAt(e.cx ?? e.x, e.cz ?? e.z);
                            this.burst(e.x + ox * 0.2, e.y, e.z + oz * 0.2, {
                                count: 10,
                                color: own?.dust ?? THEME.scenery.masonry,
                                speed: 5,
                                life: 0.55,
                                up: 0.8,
                                dir: out,
                                blood: true,
                            });
                            this.burst(e.x + ox * 0.2, e.y, e.z + oz * 0.2, {
                                count: 7,
                                color: own?.dustDark ?? 0x6a705c,
                                speed: 3,
                                life: 0.7,
                                up: 0.3,
                                dir: out,
                                blood: true,
                            });
                            break;
                        }
                        // towers / ground / shields: gray stone-and-metal debris, not blood
                        const sod = !!e.sod;
                        this.burst(e.x, e.y, e.z, {
                            count: sod ? 16 : 9,
                            color: sod ? snowed(0x8a6a42) : 0x9a938a,
                            speed: sod ? 14 : 11,
                            life: sod ? 0.45 : 0.35,
                            up: sod ? 3.5 : 2,
                            dir,
                        });
                        if (sod) {
                            // pale grit + a few heavier clods kicked along the shot
                            this.burst(e.x, e.y + 0.05, e.z, {
                                count: 10,
                                color: snowed(0xc4b89a),
                                speed: 8,
                                life: 0.55,
                                up: 4,
                                dir,
                                blood: true,
                            });
                            this.burst(e.x, e.y, e.z, {
                                count: 5,
                                color: snowed(0x5c4a30),
                                speed: 6,
                                life: 0.7,
                                up: 2.5,
                                dir,
                                blood: true,
                            });
                        }
                        break;
                    }
                    if (e.unitTypeId && ARMORED.has(e.unitTypeId)) {
                        // steel struck: a few quick sparks glance off the plate
                        this.burst(e.x, e.y, e.z, { count: 4, color: 0xffe2a0, speed: 9, life: 0.18, up: 2, dir, spread: 1.6 });
                    }
                    this.burst(e.x, e.y, e.z, {
                        count: Math.max(2, Math.round(12 * (e.bloodScale ?? 1))),
                        color: e.blood ?? THEME.impact,
                        speed: 11,
                        life: 0.5,
                        up: 2,
                        blood: true,
                        dir,
                    });
                    // a couple of fast gouts that shoot out ahead of the hit
                    this.burst(e.x, e.y, e.z, {
                        count: Math.max(1, Math.round(4 * (e.bloodScale ?? 1))),
                        color: e.blood ?? THEME.impact,
                        speed: 18,
                        life: 0.65,
                        up: 3,
                        blood: true,
                        dir,
                    });
                    break;
                }
                case 'explosion': {
                    if (e.rect) {
                        // Hammer: dust from the oriented footprint (not a radial disc)
                        this.spawnRectExplosionDust(e.x, e.y, e.z, e.rect, !!e.heavy);
                        if (e.shake) {
                            screenShake({
                                intensity: 0.5 * e.shake,
                                duration: 0.5,
                                frequency: 46,
                            });
                        }
                        break;
                    }
                    // dusty debris / scorched soil — not fire-yellow
                    const s = e.radius / 3;
                    const heavy = e.heavy ? 1.6 : 1;
                    this.burst(e.x, e.y, e.z, {
                        count: Math.round(32 * s * heavy),
                        color: snowed(0x6e6558),
                        speed: 15 * s * heavy,
                        life: 0.5 + (e.heavy ? 0.25 : 0),
                        up: 5 * heavy,
                    });
                    this.burst(e.x, e.y + 0.6, e.z, {
                        count: Math.round(18 * s * heavy),
                        color: snowed(0x4a4338),
                        speed: 9 * s * heavy,
                        life: 0.7 + (e.heavy ? 0.3 : 0),
                        up: 7 * heavy,
                    });
                    this.burst(e.x, e.y, e.z, {
                        count: Math.round(10 * heavy),
                        color: 0x9a8f7a,
                        speed: 4 * heavy,
                        life: 0.4,
                        up: 3,
                    });
                    if (e.heavy) {
                        // extra dust ring for divine stamps
                        this.burst(e.x, e.y + 0.2, e.z, {
                            count: 40,
                            color: 0xb8a888,
                            speed: 22,
                            life: 0.85,
                            up: 3,
                        });
                    }
                    if (e.fire) {
                        // the dust above is deliberately cold; a burning rock
                        // needs a hot core FIRST (short + bright, additive
                        // sparks pool), then embers riding the dust up
                        this.burst(e.x, e.y + 0.4, e.z, {
                            count: Math.round(26 * s),
                            color: 0xfff0c0,
                            speed: 26 * s,
                            life: 0.16,
                            up: 4,
                        });
                        this.burst(e.x, e.y + 0.5, e.z, {
                            count: Math.round(34 * s),
                            color: 0xff9a3c,
                            speed: 19 * s,
                            life: 0.4,
                            up: 9,
                        });
                        this.burst(e.x, e.y + 0.8, e.z, {
                            count: Math.round(20 * s),
                            color: 0xd8431a,
                            speed: 11 * s,
                            life: 0.85,
                            up: 14,
                        });
                    }
                    if (e.shockRing) this.spawnShockRing(e.x, e.y, e.z, e.radius);
                    if (e.shake) {
                        // heavier + longer than a unit hit, but well under the
                        // post-battle HP-draw kicks (see tickHpDraw)
                        screenShake({
                            intensity: 0.5 * e.shake,
                            duration: 0.5,
                            frequency: 46,
                        });
                    }
                    break;
                }
                case 'summon':
                    if (e.flying) {
                        // wind gust + feathers as the rider dives in
                        this.burst(e.x, e.y + 1.5, e.z, { count: 8, color: 0xd8dde6, speed: 4, life: 0.5, up: 1 });
                        this.burst(e.x, e.y, e.z, { count: 5, color: 0xf2f0e8, speed: 2.5, life: 0.6, up: 2 });
                    } else {
                        // soil bursting open as the mech climbs out
                        this.burst(e.x, e.y + 0.3, e.z, { count: 12, color: 0x8a6a42, speed: 5, life: 0.55, up: 7 });
                        this.burst(e.x, e.y + 0.1, e.z, { count: 8, color: 0x5c4a30, speed: 3, life: 0.7, up: 5, blood: true });
                    }
                    break;
                case 'death':
                    if (e.thud) this.thuds.push({ at: this.clock + THUD_DELAY, x: e.x, z: e.z, r: e.thud });
                    {
                        // a flyer's feathers (a bat's fur) burst off and drift down
                        const flake = e.unitTypeId ? FLAKE_COLORS[e.unitTypeId] : undefined;
                        if (flake) {
                            this.flakes.burst(e.x, e.y, e.z, { count: 14, color: flake[0], speed: 4, life: 2.4, up: 1.5 });
                            this.flakes.burst(e.x, e.y, e.z, { count: 8, color: flake[1], speed: 3, life: 2.8, up: 2 });
                        }
                        if (e.unitTypeId && GRAVE_DUST.has(e.unitTypeId)) {
                            this.flakes.burst(e.x, e.y - 0.3, e.z, { count: 10, color: 0x8f8878, speed: 2.2, life: 1.3, up: 1.2, sizeMul: 1.3 });
                        }
                    }
                    if (e.wear === 'ash') {
                        if (e.structure) {
                            // A razed building does not crumble in place: the
                            // front that flattened it carries its stone with it,
                            // so the dust goes flat and far down the same line.
                            const push = e.fling ?? 1;
                            const swept = push > 1 && e.dx !== undefined;
                            const own = rubbleSourceAt(e.x, e.z);
                            const along = swept
                                ? { x: e.dx!, y: 0.2, z: e.dz ?? 0 }
                                : undefined;
                            // tower-stone dust — solid masonry rain is StoneChipRenderer
                            this.burst(e.x, e.y, e.z, {
                                count: swept ? 60 : 40,
                                color: own?.dust ?? THEME.scenery.masonry,
                                speed: swept ? 12 * push : 12,
                                life: swept ? 1.8 : 1.1,
                                up: swept ? 2 : 6,
                                blood: true,
                                dir: along,
                            });
                            this.burst(e.x, e.y + 1.0, e.z, {
                                count: swept ? 40 : 28,
                                color: own?.dustDark ?? 0x6a705c,
                                speed: swept ? 7 * push : 7,
                                life: swept ? 2.0 : 1.3,
                                up: swept ? 3 : 8,
                                blood: true,
                                dir: along,
                            });
                            screenShake({
                                intensity: 0.85,
                                duration: 0.55,
                                frequency: 36,
                            });
                        } else if (e.charred) {
                            // burned to death: nothing thrown — the husk is enough (the blood pool
                            // made its soot and embers look like dripping blood)
                            if (e.acid) {
                                // eaten by acid: a breath of glowing green fumes rising off it
                                this.healMotes.burst(e.x, e.y - 0.4, e.z, { count: 10, color: 0x7fc43a, colorEnd: 0x3d6a1c, speed: 1.6, life: 1.6, up: 1.8 });
                            }
                        } else {
                            // dark ash / debris — not blood
                            this.burst(e.x, e.y, e.z, {
                                count: e.big ? 36 : 18,
                                color: THEME.scenery.masonry,
                                speed: e.big ? 14 : 10,
                                life: 0.8,
                                up: 5,
                                blood: true,
                            });
                            this.burst(e.x, e.y + 0.8, e.z, {
                                count: e.big ? 16 : 8,
                                color: 0x6a705c,
                                speed: 7,
                                life: 0.55,
                                up: 6,
                                blood: true,
                            });
                        }
                    } else if (e.wear === 'none') {
                        if (e.frozen) {
                            // killed frozen solid: a burst of frost and glittering ice dust, no gore
                            // (the tumbling shards themselves: IceTrailFx, see Game)
                            const r = e.size ?? 1;
                            this.burst(e.x, e.y, e.z, { count: Math.round(14 + r * 10), color: 0xdff2ff, speed: 5 + r * 2, life: 0.6, up: 3, spread: 1 });
                            this.burst(e.x, e.y - 0.3, e.z, { count: Math.round(8 + r * 4), color: 0xffffff, speed: 1.5 + r * 0.5, life: 1.0, up: 0.8, spread: 1 });
                        }
                        break;
                    } else {
                        // gore jets along the killing-blow direction (from knockback)
                        const kill = e.dx !== undefined ? { x: e.dx, y: 0.15, z: e.dz ?? 0 } : undefined;
                        const gore = e.bloodScale ?? 1;
                        // A flung death (a keep's collapse) throws the omni cloud
                        // down the blow as well, so nothing fountains straight up:
                        // faster, flatter and living longer, so it travels.
                        const fling = e.fling ?? 1;
                        const thrown = fling > 1;
                        const omniDir = thrown ? kill : undefined;
                        const rise = (base: number) => (thrown ? base * 0.35 : base);
                        const far = (base: number) => (thrown ? base * fling : base);
                        const linger = (base: number) => (thrown ? base * 1.7 : base);
                        if (e.big) {
                            // massive gib burst — an omni cloud + a jet down the blow
                            this.burst(e.x, e.y, e.z, {
                                count: Math.round(56 * gore),
                                color: e.blood ?? THEME.death,
                                speed: far(22),
                                life: linger(1.2),
                                up: rise(5),
                                blood: true,
                                dir: omniDir,
                            });
                            this.burst(e.x, e.y + 1, e.z, {
                                count: Math.round(40 * gore),
                                color: e.blood != null ? lightenBlood(e.blood) : THEME.deathSecondary,
                                speed: far(16),
                                life: linger(0.95),
                                up: rise(5),
                                blood: true,
                                dir: kill,
                            });
                        } else {
                            // omni spurt + a directional gout down the blow
                            this.burst(e.x, e.y, e.z, {
                                count: Math.round(18 * gore),
                                color: e.blood ?? THEME.deathSmall,
                                speed: far(15),
                                life: linger(0.75),
                                up: rise(3),
                                blood: true,
                                dir: omniDir,
                            });
                            this.burst(e.x, e.y + 0.4, e.z, {
                                count: Math.round(14 * gore),
                                color: e.blood ?? THEME.deathSmall,
                                speed: far(14),
                                life: linger(0.85),
                                up: rise(3),
                                blood: true,
                                dir: kill,
                            });
                        }
                        if (e.squash) this.spawnSquashSplatter(e.x, e.y, e.z, e.squash.dx, e.squash.dz, e.blood);
                    }
                    break;
                case 'levelup':
                    this.burst(e.x, e.y, e.z, { count: 10, color: THEME.levelup, speed: 4, life: 0.6, up: 9 });
                    break;
                case 'heal':
                    this.burst(e.x, e.y, e.z, { count: 6, color: HEAL_GLOW, speed: 1.4, life: 0.9, up: 5 });
                    break;
                case 'healPulse': {
                    // motes rising all over the circle it reached
                    const n = Math.round(Math.min(60, 12 + e.radius * 1.2));
                    for (let i = 0; i < n; i++) {
                        const a = Math.random() * Math.PI * 2;
                        const r = Math.sqrt(Math.random()) * e.radius;
                        this.healMotes.burst(e.x + Math.cos(a) * r, groundHeightAt(e.x + Math.cos(a) * r, e.z + Math.sin(a) * r) + 0.3, e.z + Math.sin(a) * r, {
                            count: 1,
                            color: HEAL_GLOW,
                            speed: 0.4,
                            spread: 0.4,
                            life: 2.6 + Math.random() * 1.2,
                            up: 2.2 + Math.random() * 1.6,
                        });
                    }
                    break;
                }
            }
        }
    }
}

/** a heal pulse's glow: a soft, warm green (TechDef.healPulse) */
const HEAL_GLOW = 0x9fd98a;

/**
 * Soft round sprite for point particles — a radial alpha falloff so blood /
 * sparks render as droplets and glows instead of hard GL-point squares.
 * Built once, shared across pools.
 */
let particleSprite: Texture | null = null;
export function particleTexture(): Texture {
    if (particleSprite) return particleSprite;
    const s = 64;
    const canvas = document.createElement('canvas');
    canvas.width = canvas.height = s;
    const ctx = canvas.getContext('2d')!;
    const g = ctx.createRadialGradient(s / 2, s / 2, 0, s / 2, s / 2, s / 2);
    // soft, mist-like falloff — no hard rim
    g.addColorStop(0, 'rgba(255,255,255,0.95)');
    g.addColorStop(0.3, 'rgba(255,255,255,0.55)');
    g.addColorStop(0.65, 'rgba(255,255,255,0.16)');
    g.addColorStop(1, 'rgba(255,255,255,0)');
    ctx.fillStyle = g;
    ctx.beginPath();
    ctx.arc(s / 2, s / 2, s / 2, 0, Math.PI * 2);
    ctx.fill();
    particleSprite = new CanvasTexture(canvas);
    return particleSprite;
}

export type SoftParticlePoolOptions = {
    blending: typeof AdditiveBlending | typeof NormalBlending;
    size: number;
    /** default false — forge chimney sparks opt in so tree billboards don't overpaint */
    depthWrite?: boolean;
    depthTest?: boolean;
    renderOrder?: number;
    /** fragment alpha multiplier (normal-blended smoke) */
    opacity?: number;
    maxParticles?: number;
    /** default {@link GRAVITY} — forge chimney uses 0 so sparks don't rain down */
    gravity?: number;
    /** how much particles grow while fading (0 = constant size) */
    sizeGrowth?: number;
    /** fraction of lifetime a particle takes to fade in (default 0: there at once) */
    fadeIn?: number;
    /** spawn at this fraction of base size, ramp to full over {@link sizeBirthPhase} (default 1) */
    sizeBirthScale?: number;
    /** fraction of lifetime spent growing from {@link sizeBirthScale} → full base size (default 0) */
    sizeBirthPhase?: number;
    /** opacity stays 1 until life ratio drops below this, then fades out (default 0.35) */
    fadeStart?: number;
    /** horizontal + vertical velocity damping per second (default 2.2) */
    drag?: number;
    /** widen horizontal drift as particles age — chimney smoke billows outward (default 0) */
    billow?: number;
    /** extra horizontal velocity damping per second — keeps chimney plumes vertical (default 0) */
    lateralDrag?: number;
    /** clamp horizontal speed — prevents runaway sideways drift (default: no cap) */
    maxLateralSpeed?: number;
    /** gentle left/right push while fading out (default 0) */
    dissolveSpread?: number;
};

/** Soft-sprite point pool — shared by battle particles and forge chimney FX. */
export class SoftParticlePool {
    private readonly maxParticles: number;
    private readonly positions: Float32Array;
    /** per-particle tint (lerps start → end over lifetime) */
    private readonly aColor: Float32Array;
    private readonly startColors: Float32Array;
    private readonly endColors: Float32Array;
    /** per-particle current point size (grows as it dissipates) */
    private readonly aSize: Float32Array;
    /** per-particle current alpha (fades over life) */
    private readonly aOpacity: Float32Array;
    private readonly velocities: Float32Array;
    /** per-particle spawn size, before the over-life growth */
    private readonly baseSizes: Float32Array;
    private readonly life: Float32Array;
    private readonly maxLife: Float32Array;
    private readonly geometry = new BufferGeometry();
    private cursor = 0;
    /** particles alive now — 0: update() does nothing and the pool isn't drawn */
    private alive = 0;
    /** every live particle sits below this index: the update walks, uploads and draws only that far */
    private hi = 0;
    private readonly tmpColor = new Color();
    private readonly tmpEndColor = new Color();
    /** pool-wide size scalar (blood is smaller/wetter, sparks larger/glowy) */
    private readonly size: number;
    private readonly gravity: number;
    private readonly sizeGrowth: number;
    private readonly sizeBirthScale: number;
    private readonly sizeBirthPhase: number;
    private readonly fadeStart: number;
    private readonly fadeIn: number;
    private readonly drag: number;
    private readonly billow: number;
    private readonly lateralDrag: number;
    private readonly maxLateralSpeed: number;
    private readonly dissolveSpread: number;
    private readonly spreadDirX: Float32Array | null;
    private readonly spreadDirZ: Float32Array | null;
    private readonly points: Points;

    constructor(scene: Scene, opts: SoftParticlePoolOptions) {
        this.maxParticles = opts.maxParticles ?? MAX_PARTICLES;
        this.size = opts.size;
        this.gravity = opts.gravity ?? GRAVITY;
        this.sizeGrowth = opts.sizeGrowth ?? 0.4;
        this.sizeBirthScale = opts.sizeBirthScale ?? 1;
        this.sizeBirthPhase = opts.sizeBirthPhase ?? 0;
        this.fadeStart = opts.fadeStart ?? 0.35;
        this.fadeIn = opts.fadeIn ?? 0;
        this.drag = opts.drag ?? 2.2;
        this.billow = opts.billow ?? 0;
        this.lateralDrag = opts.lateralDrag ?? 0;
        this.maxLateralSpeed = opts.maxLateralSpeed ?? 0;
        this.dissolveSpread = opts.dissolveSpread ?? 0;
        if (this.dissolveSpread > 0) {
            this.spreadDirX = new Float32Array(this.maxParticles);
            this.spreadDirZ = new Float32Array(this.maxParticles);
        } else {
            this.spreadDirX = null;
            this.spreadDirZ = null;
        }
        this.positions = new Float32Array(this.maxParticles * 3);
        this.aColor = new Float32Array(this.maxParticles * 3);
        this.startColors = new Float32Array(this.maxParticles * 3);
        this.endColors = new Float32Array(this.maxParticles * 3);
        this.aSize = new Float32Array(this.maxParticles);
        this.aOpacity = new Float32Array(this.maxParticles);
        this.velocities = new Float32Array(this.maxParticles * 3);
        this.baseSizes = new Float32Array(this.maxParticles);
        this.life = new Float32Array(this.maxParticles);
        this.maxLife = new Float32Array(this.maxParticles);
        this.positions.fill(0);
        this.geometry.setAttribute('position', new BufferAttribute(this.positions, 3).setUsage(DynamicDrawUsage));
        this.geometry.setAttribute('aColor', new BufferAttribute(this.aColor, 3).setUsage(DynamicDrawUsage));
        this.geometry.setAttribute('aSize', new BufferAttribute(this.aSize, 1).setUsage(DynamicDrawUsage));
        this.geometry.setAttribute('aOpacity', new BufferAttribute(this.aOpacity, 1).setUsage(DynamicDrawUsage));
        const depthWrite = opts.depthWrite ?? false;
        const depthTest = opts.depthTest ?? true;
        const renderOrder = opts.renderOrder ?? 0;
        const poolOpacity = opts.opacity ?? (opts.blending === NormalBlending ? 0.95 : 1);
        // per-particle size + opacity need a custom shader (PointsMaterial has
        // one global size only). Soft sprite → round mist; sizeAttenuation via
        // uScale = drawing-buffer height * 0.5 (matches three's point scaling).
        const material = new ShaderMaterial({
            uniforms: {
                uMap: { value: particleTexture() },
                uScale: { value: 400 },
                uOpacity: { value: poolOpacity },
            },
            transparent: true,
            depthWrite,
            depthTest,
            blending: opts.blending,
            fog: false,
            vertexShader: /* glsl */ `
                attribute vec3 aColor;
                attribute float aSize;
                attribute float aOpacity;
                uniform float uScale;
                varying vec3 vColor;
                varying float vOpacity;
                void main() {
                    vColor = aColor;
                    vOpacity = aOpacity;
                    vec4 mv = modelViewMatrix * vec4(position, 1.0);
                    gl_PointSize = aSize * (uScale / -mv.z);
                    gl_Position = projectionMatrix * mv;
                }
            `,
            fragmentShader: /* glsl */ `
                uniform sampler2D uMap;
                uniform float uOpacity;
                varying vec3 vColor;
                varying float vOpacity;
                void main() {
                    float a = texture2D(uMap, gl_PointCoord).a;
                    if (a < 0.02) discard;
                    gl_FragColor = vec4(vColor, a * vOpacity * uOpacity);
                }
            `,
        });
        const points = new Points(this.geometry, material);
        points.frustumCulled = false;
        points.renderOrder = renderOrder;
        const bufSize = new Vector2();
        points.onBeforeRender = (renderer, _scene, camera) => {
            renderer.getDrawingBufferSize(bufSize);
            // a camera drawing only part of its view (a replay film's Short area) magnifies — so do the points
            const view = (camera as { view?: { enabled: boolean; fullHeight: number; height: number } | null }).view;
            const zoom = view?.enabled && view.height > 0 ? view.fullHeight / view.height : 1;
            material.uniforms.uScale!.value = bufSize.y * 0.5 * zoom;
        };
        this.points = points;
        points.visible = false;
        this.geometry.setDrawRange(0, 0);
        scene.add(points);
        for (let i = 0; i < this.maxParticles; i++) this.positions[i * 3 + 1] = -9999;
    }

    /** uploads the first `this.hi` particles of every attribute (the rest is dead) */
    private upload(all: boolean): void {
        const n = this.hi;
        for (const [name, size] of [['position', 3], ['aColor', 3], ['aSize', 1], ['aOpacity', 1]] as const) {
            if (!all && (name === 'aColor' || name === 'aSize')) continue;
            const attr = this.geometry.attributes[name] as BufferAttribute;
            attr.clearUpdateRanges();
            attr.addUpdateRange(0, n * size);
            attr.needsUpdate = true;
        }
        this.geometry.setDrawRange(0, n);
    }

    /** the pool emptied: start again from slot 0 and stop drawing */
    private settle(): void {
        this.alive = 0;
        this.hi = 0;
        this.cursor = 0;
        this.points.visible = false;
        this.geometry.setDrawRange(0, 0);
    }

    /** Hide every live particle (battle end / pool recycle). */
    clear(): void {
        for (let i = 0; i < this.hi; i++) {
            this.life[i] = 0;
            this.aOpacity[i] = 0;
            this.positions[i * 3 + 1] = -9999;
        }
        this.upload(false);
        this.settle();
    }

    dispose(): void {
        this.points.removeFromParent();
        this.geometry.dispose();
        (this.points.material as ShaderMaterial).dispose();
    }

    burst(
        x: number,
        y: number,
        z: number,
        opts: {
            count: number;
            color: number;
            speed: number;
            life: number;
            up?: number;
            /** normalized jet direction — spray forms a cone around it (e.g. bullet exit) */
            dir?: { x: number; y: number; z: number };
            /** 0..1 multiplier on the random (perpendicular) spread; default 1 */
            spread?: number;
            /** tint at end of life — smoke darkens → lightens as it cools (default: same as color) */
            colorEnd?: number;
            /** × the pool's particle size for this burst (default 1) */
            sizeMul?: number;
        },
    ): void {
        this.tmpColor.setHex(opts.color);
        const endColor = this.tmpEndColor.setHex(opts.colorEnd ?? opts.color);
        const dir = opts.dir;
        const spread = opts.spread ?? 1;
        if (opts.count > 0) this.points.visible = true;
        for (let n = 0; n < opts.count; n++) {
            const i = this.cursor;
            this.cursor = (this.cursor + 1) % this.maxParticles;
            if (this.life[i]! <= 0) this.alive++;
            if (i >= this.hi) this.hi = i + 1;
            const angle = Math.random() * Math.PI * 2;
            const pitch = Math.random() * Math.PI - Math.PI / 2;
            const speed = opts.speed * (0.4 + Math.random() * 0.6);
            const rx = Math.cos(angle) * Math.cos(pitch);
            const ry = Math.abs(Math.sin(pitch));
            const rz = Math.sin(angle) * Math.cos(pitch);
            this.positions[i * 3] = x;
            this.positions[i * 3 + 1] = y;
            this.positions[i * 3 + 2] = z;
            if (dir) {
                // jet along the hit direction (dominant) with a tight random cone
                this.velocities[i * 3] = (dir.x * 1.5 + rx * 0.32 * spread) * speed;
                this.velocities[i * 3 + 1] = (dir.y * 1.5 + ry * 0.32 * spread) * speed + (opts.up ?? 1);
                this.velocities[i * 3 + 2] = (dir.z * 1.5 + rz * 0.32 * spread) * speed;
            } else {
                this.velocities[i * 3] = rx * speed * spread;
                this.velocities[i * 3 + 1] = ry * speed + (opts.up ?? 2);
                this.velocities[i * 3 + 2] = rz * speed * spread;
            }
            this.startColors[i * 3] = this.tmpColor.r;
            this.startColors[i * 3 + 1] = this.tmpColor.g;
            this.startColors[i * 3 + 2] = this.tmpColor.b;
            this.endColors[i * 3] = endColor.r;
            this.endColors[i * 3 + 1] = endColor.g;
            this.endColors[i * 3 + 2] = endColor.b;
            this.aColor[i * 3] = this.tmpColor.r;
            this.aColor[i * 3 + 1] = this.tmpColor.g;
            this.aColor[i * 3 + 2] = this.tmpColor.b;
            // mixed droplet sizes — a few fat splats, many fine mist specks
            this.baseSizes[i] = this.size * (opts.sizeMul ?? 1) * (0.4 + Math.random() * Math.random() * 1.5);
            const birthMul = this.sizeBirthPhase > 0 ? this.sizeBirthScale : 1;
            this.aSize[i] = this.baseSizes[i]! * birthMul;
            this.aOpacity[i] = this.fadeIn > 0 ? 0 : 1;
            this.life[i] = opts.life * (0.6 + Math.random() * 0.4);
            this.maxLife[i] = this.life[i]!;
            if (this.spreadDirX && this.spreadDirZ) {
                const a = Math.random() * Math.PI * 2;
                this.spreadDirX[i] = Math.cos(a);
                this.spreadDirZ[i] = Math.sin(a);
            }
        }
    }

    update(dt: number): void {
        const vDrag = Math.max(0, 1 - dt * this.drag);
        const hDrag = Math.max(0, 1 - dt * (this.drag + this.lateralDrag));
        if (this.alive === 0) return;
        for (let i = 0; i < this.hi; i++) {
            if (this.life[i]! <= 0) continue;
            this.life[i]! -= dt;
            if (this.life[i]! <= 0) {
                this.positions[i * 3 + 1] = -9999;
                this.aOpacity[i] = 0;
                this.alive--;
                continue;
            }
            this.velocities[i * 3]! *= hDrag;
            this.velocities[i * 3 + 2]! *= hDrag;
            this.velocities[i * 3 + 1]! *= vDrag;
            const fade = this.life[i]! / this.maxLife[i]!;
            const age = 1 - fade;
            /** cap growth/spread before dissolve — fade is opacity-only at the end */
            const growAge = Math.min(age, 1 - this.fadeStart);
            if (this.billow > 0) {
                const expand = 1 + dt * this.billow * growAge;
                this.velocities[i * 3]! *= expand;
                this.velocities[i * 3 + 2]! *= expand;
            }
            this.velocities[i * 3 + 1]! += this.gravity * dt;
            if (this.gravity >= 0 && this.velocities[i * 3 + 1]! < 0) {
                this.velocities[i * 3 + 1] = 0;
            }
            const dissolving = fade < this.fadeStart;
            if (dissolving && this.dissolveSpread > 0 && this.spreadDirX && this.spreadDirZ) {
                const t = 1 - fade / this.fadeStart;
                const push = dt * this.dissolveSpread * t;
                this.velocities[i * 3]! += this.spreadDirX[i]! * push;
                this.velocities[i * 3 + 2]! += this.spreadDirZ[i]! * push;
            } else if (dissolving) {
                const settle = Math.max(0, 1 - dt * 6);
                this.velocities[i * 3]! *= settle;
                this.velocities[i * 3 + 2]! *= settle;
            }
            if (this.maxLateralSpeed > 0) {
                const vx = this.velocities[i * 3]!;
                const vz = this.velocities[i * 3 + 2]!;
                const hSpeed = Math.hypot(vx, vz);
                const cap =
                    dissolving && this.dissolveSpread > 0
                        ? this.maxLateralSpeed * 1.75
                        : this.maxLateralSpeed;
                if (hSpeed > cap) {
                    const s = cap / hSpeed;
                    this.velocities[i * 3] = vx * s;
                    this.velocities[i * 3 + 2] = vz * s;
                }
            }
            this.positions[i * 3]! += this.velocities[i * 3]! * dt;
            this.positions[i * 3 + 1]! += this.velocities[i * 3 + 1]! * dt;
            this.positions[i * 3 + 2]! += this.velocities[i * 3 + 2]! * dt;
            // soft floor only for near-zero spawns — don't yank hill-anchored flames to y≈0
            if (this.positions[i * 3 + 1]! < -50) this.positions[i * 3 + 1] = -50;
            // stay fully opaque through most of life, fade out only near the end
            this.aOpacity[i] = Math.min(1, fade / this.fadeStart);
            if (this.fadeIn > 0) this.aOpacity[i]! *= Math.min(1, age / this.fadeIn);
            let sizeMul: number;
            if (this.sizeBirthPhase > 0 && growAge < this.sizeBirthPhase) {
                const t = growAge / this.sizeBirthPhase;
                sizeMul = this.sizeBirthScale + (1 - this.sizeBirthScale) * t;
            } else {
                const billowT =
                    this.sizeBirthPhase > 0
                        ? (growAge - this.sizeBirthPhase) / (1 - this.sizeBirthPhase)
                        : growAge;
                sizeMul = 1 + billowT * this.sizeGrowth;
            }
            this.aSize[i] = this.baseSizes[i]! * sizeMul;
            this.aColor[i * 3] =
                this.startColors[i * 3]! +
                (this.endColors[i * 3]! - this.startColors[i * 3]!) * age;
            this.aColor[i * 3 + 1] =
                this.startColors[i * 3 + 1]! +
                (this.endColors[i * 3 + 1]! - this.startColors[i * 3 + 1]!) * age;
            this.aColor[i * 3 + 2] =
                this.startColors[i * 3 + 2]! +
                (this.endColors[i * 3 + 2]! - this.startColors[i * 3 + 2]!) * age;
        }
        this.upload(true);
        if (this.alive === 0) this.settle();
    }
}

/** @deprecated internal alias */
class ParticlePool extends SoftParticlePool {
    constructor(scene: Scene, blending: typeof AdditiveBlending | typeof NormalBlending, size: number) {
        super(scene, { blending, size });
    }
}

const MAX_STUCK_BOLTS = 16384;
/** scratch: the body point a ballista bolt is moved to (see StuckAttachRef.boneAt) */
const _coreSeat = new Vector3();
/** a unit whose shafts haven't moved for this many syncs counts as settled (a corpse at rest) */
const STUCK_SETTLE_SYNCS = 30;
/** a settled unit is looked at again only every this many syncs (a blast may still slide it) */
const STUCK_SETTLED_POLL = 10;
/** How far before the hitbox contact we start the visual-seat ray. */
const STUCK_SEAT_BACK = 10;
/** Max travel past the backtracked origin when hunting for mesh. */
const STUCK_SEAT_FAR = 28;

type StuckSlot = {
    /** Local to {@link attach}, or world matrix when unattached (dirt). */
    local: Matrix4;
    attach: Object3D | null;
    /** the unit's root above {@link attach} (attach itself, or the bone's model root) */
    root: Object3D | null;
    /** {@link attach}'s world matrix when the shaft was last placed — unchanged means nothing to do */
    last: Matrix4 | null;
    /** afloat on open water: gone at this time (performance.now ms); undefined = it stays */
    goneAt?: number;
    /** its building fell apart: {@link attach} is the piece it sticks in */
    broken?: BuildingBreakup;
};

/** how long an arrow floats on open water before it is gone (ms) */
const AFLOAT_MS = 4000;

export type StuckAttachRef = {
    mesh: Object3D;
    /** model id for shared instance geo / visual bbox */
    modelId: string;
    /** Buildings: seat on facade (no torso pull). Units: prefer body over wings. */
    structure?: boolean;
    /**
     * Animated units: the bone under a world point, so the shaft rides the skeleton (death
     * clips). With `coreSeat` only the body counts, and the body point is written there.
     */
    boneAt?: (world: Vector3, coreSeat?: Vector3, coreOnly?: boolean) => Object3D | null;
    /**
     * Seat the shaft where the sim says it hit, not on the model's box (a wall:
     * its box spans tower to tower, so a miss fell back to its middle, high up)
     */
    exactSeat?: boolean;
    /** nothing sticks here (a gate: its doors swing, a shaft would hang in the air) */
    noStick?: boolean;
};

const _seatRay = new Raycaster();
_seatRay.layers.enable(BATCHED_LAYER);
const _seatProbe = new Mesh(
    undefined,
    new MeshBasicMaterial({ side: DoubleSide }),
);
const _seatHits: Intersection[] = [];
const _seatOrigin = new Vector3();
const _seatDir = new Vector3();
const _seatLocalO = new Vector3();
const _seatLocalD = new Vector3();
const _seatInv = new Matrix4();
const _seatBox = new Box3();
const _seatBoxHit = new Vector3();
const _seatRayLocal = new Ray();
const _seatCenter = new Vector3();
const _seatPull = new Vector3();
const _seatWorldScale = new Vector3();

/** Torso-ish radius in world units — ignores wingspan so crow bolts don't sit on wing AABB. */
function stuckBodyRadius(modelId: string, attach: Object3D): number {
    const h = getUnitVisualHeight(modelId);
    const hw = getUnitVisualHalfWidth(modelId) || h * 0.35;
    // Full chain scale (proxy meshScale × animated normalize), not just attach.scale
    attach.getWorldScale(_seatWorldScale);
    const sx =
        (Math.abs(_seatWorldScale.x) + Math.abs(_seatWorldScale.y) + Math.abs(_seatWorldScale.z)) / 3 ||
        1;
    const worldH = h * sx;
    const worldHw = hw * sx;
    // Prefer height-based torso; cap so wide flyers don't use full wingspan
    return Math.max(0.45, Math.min(worldH * 0.38, worldHw * 0.38, worldH * 0.55));
}

/**
 * First useful visual surface along the shot.
 * - Units (`torso`): prefer hits near body center so wing tips lose.
 * - Structures (`facade`): first surface wins — walls/towers need full footprint.
 */
function visualSeatDistance(
    attach: Object3D,
    modelId: string,
    origin: Vector3,
    dir: Vector3,
    far: number,
    bodyR: number,
    center: Vector3,
    mode: 'torso' | 'facade',
): number | null {
    _seatRay.ray.origin.copy(origin);
    _seatRay.ray.direction.copy(dir);
    _seatRay.near = 0;
    _seatRay.far = far;

    let bestDist = Infinity;
    let bestScore = Infinity;

    const consider = (distance: number, point: Vector3) => {
        if (distance <= 1e-4 || distance > far) return;
        if (mode === 'facade') {
            if (distance < bestDist) bestDist = distance;
            return;
        }
        const dCenter = point.distanceTo(center);
        // In-body hits ranked by ray distance; outside body heavily penalized
        const score = dCenter <= bodyR * 1.05 ? distance : distance + (dCenter - bodyR) * 8;
        if (score < bestScore) {
            bestScore = score;
            bestDist = distance;
        }
    };

    const asset = getUnitInstanceAsset(modelId);
    if (asset) {
        attach.updateMatrixWorld(true);
        for (const part of asset.parts) {
            _seatHits.length = 0;
            _seatProbe.geometry = part.geometry;
            _seatProbe.matrixWorld.copy(attach.matrixWorld);
            _seatProbe.raycast(_seatRay, _seatHits);
            for (const h of _seatHits) {
                if (h.point) consider(h.distance, h.point);
            }
        }
        if (bestDist < Infinity) return bestDist;
    } else {
        // SkinnedMesh.raycast uses undeformed bind buffers — seats float beside a
        // posed ogre. Skip that path and fall through to the torso AABB.
        let skinned = false;
        attach.traverse((o) => {
            if ((o as SkinnedMesh).isSkinnedMesh) skinned = true;
        });
        if (!skinned && attach.children.length > 0) {
            const hits = _seatRay.intersectObject(attach, true);
            for (const h of hits) {
                if (h.point) consider(h.distance, h.point);
            }
            if (bestDist < Infinity) return bestDist;
        }
    }

    // AABB fallback — full visual box for buildings; tight torso for units
    // (also the primary seat path for skinned / animated units).
    const h = getUnitVisualHeight(modelId);
    if (h <= 0.05) return null;
    const hw = getUnitVisualHalfWidth(modelId) || h * 0.35;
    if (mode === 'facade') {
        _seatBox.min.set(-hw, 0, -hw);
        _seatBox.max.set(hw, h, hw);
    } else {
        const bodyHw = Math.min(h * 0.4, hw * 0.4);
        // Rest forward is −Z; posed chests sit ahead of the holder origin, so
        // bias the box forward or shafts plant in the empty space behind the mesh.
        const forwardBias = h * 0.22;
        _seatBox.min.set(-bodyHw, h * 0.12, -bodyHw - forwardBias);
        _seatBox.max.set(bodyHw, h * 0.88, bodyHw - forwardBias * 0.25);
    }
    _seatInv.copy(attach.matrixWorld).invert();
    _seatLocalO.copy(origin).applyMatrix4(_seatInv);
    _seatLocalD.copy(dir).transformDirection(_seatInv).normalize();
    _seatRayLocal.origin.copy(_seatLocalO);
    _seatRayLocal.direction.copy(_seatLocalD);
    if (!_seatRayLocal.intersectBox(_seatBox, _seatBoxHit)) return null;
    _seatBoxHit.applyMatrix4(attach.matrixWorld);
    const dist = origin.distanceTo(_seatBoxHit);
    return dist > 1e-4 && dist <= far ? dist : null;
}

/**
 * World-space chest/hip of a skinned attach (posed), or false if none.
 * Used so stuck shafts aim at the drawn torso instead of the holder origin.
 */
function skinnedTorsoWorld(attach: Object3D, visualH: number, out: Vector3): boolean {
    let skinned: SkinnedMesh | undefined;
    let hip: Bone | undefined;
    let chest: Bone | undefined;
    attach.traverse((o) => {
        if ((o as SkinnedMesh).isSkinnedMesh) skinned = o as SkinnedMesh;
        if (!(o instanceof Bone)) return;
        if (/^hip$/i.test(o.name)) hip = o;
        if (/^(spine02|spine2|chest)$/i.test(o.name)) chest = o;
    });
    const bone = chest ?? hip;
    if (!skinned || !bone) return false;
    attach.updateMatrixWorld(true);
    skinned.skeleton.update();
    bone.getWorldPosition(out);
    // Hip alone is low — nudge toward mid-chest in world up
    if (!chest && hip) {
        attach.getWorldScale(_seatWorldScale);
        out.y += visualH * 0.22 * (Math.abs(_seatWorldScale.y) || 1);
    }
    return true;
}

/**
 * World point for the bolt *center*: follow the shot from before the hitbox
 * contact until a visual intersection (then a tiny dig-in).
 * Units pull wingtip seats onto the torso; structures keep facade hits as-is.
 */
function seatStuckBoltCenter(
    hitX: number,
    hitY: number,
    hitZ: number,
    dir: Vector3,
    attach: Object3D | null,
    modelId: string | undefined,
    dig: number,
    structure = false,
): void {
    // Result written to `_seatOrigin` for the caller to copy.
    if (!attach || !modelId) {
        _seatOrigin.set(hitX, hitY, hitZ).addScaledVector(dir, dig);
        return;
    }
    attach.updateMatrixWorld(true);
    const h = getUnitVisualHeight(modelId);
    _seatDir.copy(dir);
    _seatOrigin.set(hitX, hitY, hitZ).addScaledVector(_seatDir, -STUCK_SEAT_BACK);

    if (structure) {
        // Buildings: first facade / full AABB along the shot (pre-crow torso logic).
        const t = visualSeatDistance(
            attach,
            modelId,
            _seatOrigin,
            _seatDir,
            STUCK_SEAT_FAR,
            0,
            _seatCenter,
            'facade',
        );
        if (t != null) {
            _seatOrigin.addScaledVector(_seatDir, t + dig);
        } else {
            _seatOrigin.set(0, Math.max(0.2, h * 0.5), 0).applyMatrix4(attach.matrixWorld);
        }
        return;
    }

    // Posed skinned units: chest/hip bone is the real torso. Holder-local (0,y,0)
    // sits behind the drawn mesh (ogre run/pitch), so shafts looked stuck in air.
    const skinnedCenter = skinnedTorsoWorld(attach, h, _seatCenter);
    if (!skinnedCenter) {
        _seatCenter.set(0, Math.max(0.25, h * 0.48), 0).applyMatrix4(attach.matrixWorld);
    }
    const bodyR = stuckBodyRadius(modelId, attach);
    // Dig a bit deeper into flesh when we only have an approximate torso sphere
    const embed = dig + (skinnedCenter ? 0.12 : 0);
    const t = visualSeatDistance(
        attach,
        modelId,
        _seatOrigin,
        _seatDir,
        STUCK_SEAT_FAR,
        bodyR,
        _seatCenter,
        'torso',
    );
    if (t != null) {
        _seatOrigin.addScaledVector(_seatDir, t + embed);
    } else {
        // No surface along the shot — plant on the near side of the torso
        _seatOrigin.copy(_seatCenter).addScaledVector(_seatDir, -(bodyR * 0.55));
    }

    // Pull wingtip / oversized-hitbox seats onto the torso shell
    _seatPull.copy(_seatOrigin).sub(_seatCenter);
    const dist = _seatPull.length();
    if (dist > bodyR * 1.05) {
        if (dist < 1e-6) _seatPull.copy(_seatDir).multiplyScalar(-1);
        else _seatPull.multiplyScalar(1 / dist);
        _seatOrigin.copy(_seatCenter).addScaledVector(_seatPull, bodyR * 0.65);
    }
}

/**
 * Tiny crow-rider-style rock chips kicked off masonry hits.
 * Same icosahedron + rock material language as thrown stones, just smaller.
 */
const MAX_STONE_CHIPS = 640;
const CHIP_GRAVITY = 38;
/** How long hit chips sit after landing (~5× prior brief rest). */
const HIT_GROUND_LINGER = 1.35 * 5;
/** Crow-rider thrown stone resting on the lawn after impact. */
const CROW_STONE_LINGER = 2.4;
/** Base collapse masonry rest on medium (~10s after landing). */
const COLLAPSE_GROUND_LINGER = 2.1 * 5;

/** Lift so the stone rests on the lawn instead of intersecting it (z-fight). */
const BRICK_GEO_H = 0.48; // BoxGeometry fallback height — used for rest offset
function chipRestY(terrainY: number, scaleY: number, shape: 'round' | 'brick'): number {
    const half = shape === 'brick' ? brickHalfExtentY : crowStoneHalfExtentY;
    return terrainY + half * scaleY * 0.85;
}

/**
 * Medium: timed rest. High: linger forever until {@link StoneChipRenderer.clear}
 * (called at round start). Low: shorter timed rest.
 */
function collapseGroundLinger(): number {
    const q = prefs().groundEffects;
    if (q === 'high') return Number.POSITIVE_INFINITY;
    if (q === 'medium') return COLLAPSE_GROUND_LINGER;
    return COLLAPSE_GROUND_LINGER * 0.55;
}

type StoneChip = {
    x: number;
    y: number;
    z: number;
    vx: number;
    vy: number;
    vz: number;
    /** Counts down only after landing; Infinity = keep until round clear. */
    life: number;
    landed: boolean;
    /** Fully at rest — skip motion so matrices stay stable (no ground z-fight flicker). */
    settled: boolean;
    shape: 'round' | 'brick';
    /** Uniform (round) or brick axis scales. */
    sx: number;
    sy: number;
    sz: number;
    rx: number;
    ry: number;
    rz: number;
    spinX: number;
    spinY: number;
    spinZ: number;
    groundY: number;
    groundLinger: number;
    /** Stable tint 0..1 — not derived from array index (avoids color pop on evict). */
    shade: number;
    /** its building's colour, × what the brick's own texture needs to show it (null: the brick as it is) */
    tint: Color | null;
};

/** Untinted white — brick.glb albedo carries color; instance shade adds variety. */
const BRICK_COLOR = 0xffffff;

/** what to multiply a texture of mean `has` with so that it shows `want` (a channel, linear) */
function tintOf(want: number, has: number): number {
    return Math.min(4, want / Math.max(0.02, has));
}

export class StoneChipRenderer {
    private readonly roundMesh: InstancedMesh;
    private readonly brickMesh: InstancedMesh;
    private readonly sharedBrickGeo: BufferGeometry | null;
    private readonly sharedBrickMat: MeshStandardMaterial | null;
    private readonly sharedRockGeo: BufferGeometry | null;
    private readonly sharedRockMat: MeshStandardMaterial | null;
    private readonly matrix = new Matrix4();
    private readonly pos = new Vector3();
    private readonly quat = new Quaternion();
    private readonly scale = new Vector3();
    private readonly euler = new Euler();
    private readonly chips: StoneChip[] = [];
    private groundAt: ((x: number, z: number) => number) | null = null;
    private readonly tmpColor = new Color();
    private readonly roundBaseColor: number;
    private brickColor: Color | null | undefined;

    constructor(scene: Scene) {
        const mkMat = (hex: number, flat: boolean) =>
            new MeshLambertMaterial({
                color: hex,
                flatShading: flat,
                polygonOffset: true,
                polygonOffsetFactor: -2,
                polygonOffsetUnits: -2,
            });
        const rock = rockAsset;
        this.sharedRockGeo = rock?.geometry ?? null;
        this.sharedRockMat = rock?.material ?? null;
        if (rock) crowStoneHalfExtentY = rock.height * 0.5;
        this.roundBaseColor = rock ? 0xffffff : THEME.scenery.rock;
        const roundGeo = rock?.geometry ?? getCrowStoneGeometry();
        const roundMat = rock?.material ?? mkMat(THEME.scenery.rock, false);
        this.roundMesh = new InstancedMesh(roundGeo, roundMat, MAX_STONE_CHIPS);
        const brick = brickAsset;
        this.sharedBrickGeo = brick?.geometry ?? null;
        this.sharedBrickMat = brick?.material ?? null;
        if (brick) brickHalfExtentY = brick.height * 0.5;
        const brickGeo = brick?.geometry ?? new BoxGeometry(1.15, BRICK_GEO_H, 0.7);
        const brickMat =
            brick?.material ??
            new MeshLambertMaterial({
                color: 0xa09c92,
                polygonOffset: true,
                polygonOffsetFactor: -2,
                polygonOffsetUnits: -2,
            });
        this.brickMesh = new InstancedMesh(brickGeo, brickMat, MAX_STONE_CHIPS);
        for (const mesh of [this.roundMesh, this.brickMesh]) {
            mesh.instanceMatrix.setUsage(DynamicDrawUsage);
            mesh.frustumCulled = false;
            mesh.castShadow = false;
            mesh.count = 0;
            mesh.renderOrder = 1;
            scene.add(mesh);
        }
    }

    spawnFromEvents(
        events: readonly SimEvent[],
        groundHeightAt: (x: number, z: number) => number,
    ): void {
        // kept for the airborne resample in update() — a chip thrown clear of
        // its own footprint must land on the lawn it actually reaches
        this.groundAt = groundHeightAt;
        for (const e of events) {
            if (e.kind !== 'impact' && !(e.kind === 'death' && e.structure)) continue;
            if (e.kind === 'impact' && e.masonry) this.spawnHitChips(e, groundHeightAt);
            if (e.kind === 'impact' && e.dropStone) this.spawnCrowStone(e, groundHeightAt);
            if (e.kind === 'death' && e.structure) this.spawnCollapseChips(e, groundHeightAt);
        }
    }

    /** Facade chips kicked off a single hit — small bricks in the building's colours. */
    private spawnHitChips(
        e: Extract<SimEvent, { kind: 'impact' }>,
        groundHeightAt: (x: number, z: number) => number,
    ): void {
        let ox = e.cx !== undefined ? e.x - e.cx : -(e.dx ?? 0);
        let oz = e.cz !== undefined ? e.z - (e.cz ?? 0) : -(e.dz ?? 0);
        const olen = Math.hypot(ox, oz);
        if (olen < 1e-4) {
            const hx = -(e.dx ?? 0);
            const hz = -(e.dz ?? 0);
            const hlen = Math.hypot(hx, hz);
            if (hlen > 1e-4) {
                ox = hx / hlen;
                oz = hz / hlen;
            } else {
                ox = 1;
                oz = 0;
            }
        } else {
            ox /= olen;
            oz /= olen;
        }
        const sx0 = e.x + ox * 0.35;
        const sy0 = e.y;
        const sz0 = e.z + oz * 0.35;
        const own = rubbleSourceAt(e.cx ?? e.x, e.cz ?? e.z);
        const n = Math.round((3 + ((Math.abs(Math.sin(e.x * 12.9898 + e.z * 78.233)) * 2) | 0)) * (e.bricks ?? 1));
        for (let i = 0; i < n; i++) {
            const side = (Math.random() * 2 - 1) * 0.55;
            const tx = -oz * side + ox * (0.4 + Math.random() * 0.7);
            const tz = ox * side + oz * (0.4 + Math.random() * 0.7);
            const outSpeed = 2.2 + Math.random() * 3.5;
            const px = sx0 + (Math.random() * 2 - 1) * 0.2;
            const pz = sz0 + (Math.random() * 2 - 1) * 0.2;
            const s = 0.28 + Math.random() * 0.4;
            this.pushChip({
                shape: 'brick',
                x: px,
                y: sy0 + (Math.random() * 2 - 1) * 0.15,
                z: pz,
                vx: tx * outSpeed,
                vy: 0.2 + Math.random() * 1.4,
                vz: tz * outSpeed,
                sx: s * (0.9 + Math.random() * 0.5),
                sy: s * (0.75 + Math.random() * 0.4),
                sz: s * (0.85 + Math.random() * 0.45),
                groundY: groundHeightAt(px, pz),
                groundLinger: HIT_GROUND_LINGER * (0.85 + Math.random() * 0.3),
            }, own);
        }
    }

    /** Chunks blown out of a building's wall at (x, y, z), (nx, ny, nz) = the way out; `size` = the hole's radius, `own`: that building's colours. */
    spawnChunks(x: number, y: number, z: number, nx: number, ny: number, nz: number, size: number, own: BuildingColors | null): void {
        const n = Math.round(5 + size * 5);
        for (let i = 0; i < n; i++) {
            const out = 4 + Math.random() * 9;
            const px = x + nx * 0.4 + (Math.random() * 2 - 1) * size * 0.5;
            const pz = z + nz * 0.4 + (Math.random() * 2 - 1) * size * 0.5;
            // a few big ones among the crumbs
            const s = size * (i < 3 ? 0.35 + Math.random() * 0.2 : 0.12 + Math.random() * 0.16);
            this.pushChip({
                shape: 'brick',
                x: px,
                y: y + (Math.random() * 2 - 1) * size * 0.5,
                z: pz,
                vx: nx * out + (Math.random() * 2 - 1) * 4,
                vy: ny * out * 0.6 + 2 + Math.random() * 6,
                vz: nz * out + (Math.random() * 2 - 1) * 4,
                sx: s * (0.9 + Math.random() * 0.6),
                sy: s * (0.7 + Math.random() * 0.4),
                sz: s * (0.8 + Math.random() * 0.5),
                groundY: this.groundAt?.(px, pz) ?? 0,
                groundLinger: HIT_GROUND_LINGER * (1.5 + Math.random()),
            }, own);
        }
    }

    /** Crow-rider projectile — same round rock, short rest on the lawn. */
    private spawnCrowStone(
        e: Extract<SimEvent, { kind: 'impact' }>,
        groundHeightAt: (x: number, z: number) => number,
    ): void {
        const terrain = groundHeightAt(e.x, e.z);
        // Keep proportion: flight scale × the usual crow size jitter.
        const s = (e.dropStoneScale ?? 1) * (0.92 + Math.random() * 0.16);
        const dx = e.dx ?? 0;
        const dz = e.dz ?? 0;
        const hlen = Math.hypot(dx, dz) || 1;
        this.pushChip({
            shape: 'round',
            x: e.x,
            y: Math.max(e.y, chipRestY(terrain, s, 'round') + 0.4),
            z: e.z,
            vx: (dx / hlen) * (1.2 + Math.random() * 2) + (Math.random() * 2 - 1) * 0.8,
            vy: 1.5 + Math.random() * 2.5,
            vz: (dz / hlen) * (1.2 + Math.random() * 2) + (Math.random() * 2 - 1) * 0.8,
            sx: s,
            sy: s,
            sz: s,
            groundY: terrain,
            groundLinger: CROW_STONE_LINGER * (0.85 + Math.random() * 0.35),
        });
    }

    /** Collapse rubble — masonry blocks; only the crumbs where the building itself lies there in pieces. */
    private spawnCollapseChips(
        e: Extract<SimEvent, { kind: 'death' }>,
        groundHeightAt: (x: number, z: number) => number,
    ): void {
        const terrain0 = groundHeightAt(e.x, e.z);
        const height = Math.max(3, e.structureHeight ?? e.y - terrain0 + 1.5);
        const radius = Math.max(1.4, e.structureRadius ?? 2.2);
        // Razed by a collapse front: every stone leaves along the front's own
        // path instead of dropping around the footprint.
        const push = e.fling ?? 1;
        const swept = push > 1 && e.dx !== undefined;
        const sweepX = swept ? e.dx! : 0;
        const sweepZ = swept ? (e.dz ?? 0) : 0;
        const own = rubbleSourceAt(e.x, e.z);
        const crumbs = !!own?.inPieces;
        const n = Math.round(((swept ? 74 : 52) + Math.min(28, Math.round(height * 2.5))) * (crumbs ? 0.5 : 1));
        for (let i = 0; i < n; i++) {
            const ang = Math.random() * Math.PI * 2;
            const r = Math.sqrt(Math.random()) * radius * 0.95;
            const px = e.x + Math.cos(ang) * r;
            const pz = e.z + Math.sin(ang) * r;
            const terrain = groundHeightAt(px, pz);
            const py = terrain + height * (0.2 + Math.random() * 0.85);
            const out = 1.5 + Math.random() * 5.5;
            const carry = swept ? out * push * (0.7 + Math.random() * 1.1) : 0;
            const s = (0.7 + Math.random() * 1.1) * (crumbs ? 0.6 : 1);
            this.pushChip({
                shape: 'brick',
                x: px,
                y: py,
                z: pz,
                vx: Math.cos(ang) * out * (0.35 + Math.random()) + sweepX * carry,
                vy: -1 + Math.random() * 3.5 + (swept ? 2 + Math.random() * 5 : 0),
                vz: Math.sin(ang) * out * (0.35 + Math.random()) + sweepZ * carry,
                sx: s * (0.95 + Math.random() * 0.55),
                sy: s * (0.65 + Math.random() * 0.45),
                sz: s * (0.8 + Math.random() * 0.5),
                groundY: terrain,
                groundLinger: collapseGroundLinger() * (0.85 + Math.random() * 0.3),
            }, own);
        }
    }

    private pushChip(partial: {
        shape: 'round' | 'brick';
        x: number;
        y: number;
        z: number;
        vx: number;
        vy: number;
        vz: number;
        sx: number;
        sy: number;
        sz: number;
        groundY: number;
        groundLinger: number;
    }, own: BuildingColors | null = null): void {
        if (this.chips.length >= MAX_STONE_CHIPS) this.evictOneChip();
        const bit = own ? own.bits[Math.floor(Math.random() * own.bits.length)]! : null;
        const brick = bit ? this.brickMean() : null;
        if (bit?.wood) {
            // a splinter: long and slim
            partial.sx *= 1.9;
            partial.sy *= 0.35;
            partial.sz *= 0.35;
        }
        this.chips.push({
            ...partial,
            life: partial.groundLinger,
            landed: false,
            settled: false,
            tint: bit && brick ? new Color(tintOf(bit.color.r, brick.r), tintOf(bit.color.g, brick.g), tintOf(bit.color.b, brick.b)) : null,
            shade: partial.shape === 'brick' ? 0.78 + Math.random() * 0.22 : 0.42 + Math.random() * 0.38,
            rx: Math.random() * Math.PI,
            ry: Math.random() * Math.PI,
            rz: Math.random() * Math.PI,
            spinX: (Math.random() * 2 - 1) * 10,
            spinY: (Math.random() * 2 - 1) * 7,
            spinZ: (Math.random() * 2 - 1) * 10,
        });
    }

    /** the brick's own colour on average, to take it out of the tint; null: can't be told */
    private brickMean(): Color | null {
        if (this.brickColor === undefined) {
            const m = this.brickMesh.material;
            this.brickColor = m instanceof MeshStandardMaterial ? meanColorOf(this.brickMesh.geometry, m) : Array.isArray(m) ? null : (m as MeshLambertMaterial).color;
        }
        return this.brickColor;
    }

    /** Prefer dropping timed chips so high-setting rubble piles survive. */
    private evictOneChip(): void {
        for (let i = 0; i < this.chips.length; i++) {
            if (Number.isFinite(this.chips[i]!.groundLinger)) {
                this.chips.splice(i, 1);
                return;
            }
        }
        this.chips.shift();
    }

    update(dt: number): void {
        for (let i = this.chips.length - 1; i >= 0; i--) {
            const c = this.chips[i]!;
            if (c.landed) {
                if (Number.isFinite(c.life)) {
                    c.life -= dt;
                    if (c.life <= 0) {
                        this.chips.splice(i, 1);
                        continue;
                    }
                }
            }
            if (c.settled) continue;
            if (!c.landed) {
                c.vy -= CHIP_GRAVITY * dt;
                c.x += c.vx * dt;
                c.y += c.vy * dt;
                c.z += c.vz * dt;
                c.rx += c.spinX * dt;
                c.ry += c.spinY * dt;
                c.rz += c.spinZ * dt;
                if (this.groundAt) c.groundY = this.groundAt(c.x, c.z);
                const rest = chipRestY(c.groundY, c.sy, c.shape);
                if (c.y < rest) {
                    c.y = rest;
                    c.landed = true;
                    c.life = c.groundLinger;
                    c.vy = 0;
                    c.vx *= 0.35;
                    c.vz *= 0.35;
                    c.spinX *= 0.2;
                    c.spinY *= 0.2;
                    c.spinZ *= 0.2;
                }
            } else {
                c.x += c.vx * dt;
                c.z += c.vz * dt;
                c.vx *= 0.88;
                c.vz *= 0.88;
                c.rx += c.spinX * dt;
                c.rz += c.spinZ * dt;
                c.spinX *= 0.9;
                c.spinZ *= 0.9;
                c.y = chipRestY(c.groundY, c.sy, c.shape);
                if (c.vx * c.vx + c.vz * c.vz < 0.04 && c.spinX * c.spinX + c.spinZ * c.spinZ < 0.15) {
                    c.vx = 0;
                    c.vz = 0;
                    c.spinX = 0;
                    c.spinY = 0;
                    c.spinZ = 0;
                    c.settled = true;
                }
            }
        }
        this.writeMeshes();
    }

    private writeMeshes(): void {
        let ri = 0;
        let bi = 0;
        for (const c of this.chips) {
            const fade = c.landed && Number.isFinite(c.life) ? Math.min(1, c.life / 0.45) : 1;
            const f = 0.85 + 0.15 * fade;
            const sy = c.sy * f;
            this.pos.set(c.x, c.landed ? chipRestY(c.groundY, sy, c.shape) : c.y, c.z);
            this.euler.set(c.rx, c.ry, c.rz);
            this.quat.setFromEuler(this.euler);
            this.scale.set(c.sx * f, sy, c.sz * f);
            this.matrix.compose(this.pos, this.quat, this.scale);
            if (c.shape === 'brick') {
                this.brickMesh.setMatrixAt(bi, this.matrix);
                if (c.tint) this.tmpColor.copy(c.tint);
                else this.tmpColor.setHex(BRICK_COLOR);
                this.tmpColor.multiplyScalar(c.shade);
                this.brickMesh.setColorAt(bi, this.tmpColor);
                bi++;
            } else {
                this.roundMesh.setMatrixAt(ri, this.matrix);
                this.tmpColor.setHex(this.roundBaseColor).multiplyScalar(c.shade);
                this.roundMesh.setColorAt(ri, this.tmpColor);
                ri++;
            }
        }
        // only the chips lying about go up, not the whole pool (and nothing while there are none)
        const wasRound = this.roundMesh.count;
        const wasBrick = this.brickMesh.count;
        this.roundMesh.count = ri;
        this.brickMesh.count = bi;
        for (const [mesh, n, was] of [[this.roundMesh, ri, wasRound], [this.brickMesh, bi, wasBrick]] as const) {
            if (n === 0 && was === 0) continue;
            for (const attr of [mesh.instanceMatrix, mesh.instanceColor]) {
                if (!attr) continue;
                attr.clearUpdateRanges();
                attr.addUpdateRange(0, n * attr.itemSize);
                attr.needsUpdate = true;
            }
        }
    }

    clear(): void {
        this.chips.length = 0;
        this.roundMesh.count = 0;
        this.brickMesh.count = 0;
    }

    /** Drop timed chips (hits + medium/low collapse); keep high-setting rubble. */
    clearTimed(): void {
        for (let i = this.chips.length - 1; i >= 0; i--) {
            if (Number.isFinite(this.chips[i]!.groundLinger)) this.chips.splice(i, 1);
        }
        this.writeMeshes();
    }

    dispose(): void {
        this.roundMesh.removeFromParent();
        this.brickMesh.removeFromParent();
        if (this.roundMesh.geometry !== this.sharedRockGeo && this.roundMesh.geometry !== getCrowStoneGeometry()) {
            this.roundMesh.geometry.dispose();
        }
        const roundMat = this.roundMesh.material;
        if (roundMat !== this.sharedRockMat) {
            if (Array.isArray(roundMat)) for (const m of roundMat) m.dispose();
            else roundMat.dispose();
        }
        if (this.brickMesh.geometry !== this.sharedBrickGeo) this.brickMesh.geometry.dispose();
        const brickMat = this.brickMesh.material;
        if (brickMat !== this.sharedBrickMat) {
            if (Array.isArray(brickMat)) for (const m of brickMat) m.dispose();
            else brickMat.dispose();
        }
    }
}

/**
 * Arrows / ballista shafts left in flesh or dirt after a hit.
 * Pref-capped ring buffer; shafts on units stay parented in local space so
 * walk / tip-over / crash-fall carry them. Cleared each battle.
 */
export class StuckBoltRenderer {
    private readonly mesh: InstancedMesh;
    private readonly matrix = new Matrix4();
    private readonly inv = new Matrix4();
    private readonly pos = new Vector3();
    private readonly dir = new Vector3();
    private readonly quat = new Quaternion();
    private readonly fwd = new Vector3(0, 0, 1);
    private readonly arrowScale = new Vector3(ARROW_SCALE, ARROW_SCALE, ARROW_SCALE);
    private readonly largeScale = new Vector3(LARGE_ARROW_SCALE, LARGE_ARROW_SCALE, LARGE_ARROW_SCALE);
    private readonly scratchScale = new Vector3();
    private readonly sharedBoltGeo: BufferGeometry | null;
    private readonly sharedBoltMat: MeshStandardMaterial | null;
    private readonly slots: StuckSlot[] = [];
    private write = 0;
    private filled = 0;
    private syncStamp = 0;
    /** shafts were placed since the last sync — the instance buffer needs its upload */
    private spawned = false;
    /** the slots written since the last upload: only they go to the GPU (the buffer holds 16k shafts) */
    private dirtyLo = Infinity;
    private dirtyHi = -1;
    /** the units looked at in this sync (scratch) */
    private readonly syncRoots: Object3D[] = [];

    constructor(scene: Scene) {
        const bolt = boltAsset;
        this.sharedBoltGeo = bolt?.geometry ?? null;
        this.sharedBoltMat = bolt?.material ?? null;
        const geo = bolt?.geometry ?? makeArrowGeometry(2);
        const mat = bolt?.material ?? new MeshLambertMaterial({ color: 0x8a6a3c, flatShading: true });
        this.mesh = new InstancedMesh(geo, mat, MAX_STUCK_BOLTS);
        this.mesh.instanceMatrix.setUsage(DynamicDrawUsage);
        this.mesh.frustumCulled = false;
        this.mesh.castShadow = true;
        this.mesh.count = 0;
        scene.add(this.mesh);
        for (let i = 0; i < MAX_STUCK_BOLTS; i++) {
            this.slots.push({ local: new Matrix4(), attach: null, root: null, last: null });
        }
    }

    /**
     * Plant new shafts from sim events. Pass `resolveAttach` so flesh hits can
     * bind to the victim mesh (follows tip / fall). Seats the shaft center on
     * the first visual surface along the shot (past oversized hitboxes).
     */
    spawnFromEvents(
        events: readonly SimEvent[],
        resolveAttach?: (actorIndex: number) => StuckAttachRef | null | undefined,
    ): void {
        const cap = Math.min(MAX_STUCK_BOLTS, stuckProjectileCap());
        if (cap <= 0) {
            if (this.mesh.count !== 0) {
                this.mesh.count = 0;
                this.filled = 0;
                this.write = 0;
            }
            return;
        }
        if (this.filled > cap) this.filled = cap;
        if (this.write >= cap) this.write %= cap;
        for (const e of events) {
            if (e.kind !== 'stuckBolt') continue;
            this.dir.set(e.dx, e.dy, e.dz);
            if (this.dir.lengthSq() < 1e-8) this.dir.set(0, -0.2, -1).normalize();
            else this.dir.normalize();

            const ref =
                e.attachIndex !== undefined ? (resolveAttach?.(e.attachIndex) ?? null) : null;
            if (ref?.noStick) continue;
            const dig = e.style === 'largeArrow' ? 0.22 : 0.1;
            seatStuckBoltCenter(
                e.x,
                e.y,
                e.z,
                this.dir,
                ref?.exactSeat ? null : (ref?.mesh ?? null),
                ref?.modelId,
                dig,
                !!ref?.structure,
            );
            this.pos.copy(_seatOrigin);

            const slot = this.slots[this.write]!;
            const root = ref?.mesh ?? null;
            // the bone under the seat when the unit is skinned, else the model root; a
            // ballista bolt only in the body (never a leg tip), sat where the body is
            let attach: Object3D | null = null;
            if (root) {
                if (e.style === 'largeArrow' && ref?.boneAt) {
                    _coreSeat.set(NaN, NaN, NaN);
                    attach = ref.boneAt(this.pos, _coreSeat);
                    // the shaft's middle on the body's skin: half of it in, the fletched half out
                    if (!Number.isNaN(_coreSeat.x)) this.pos.copy(_coreSeat);
                } else if (ref?.boneAt) {
                    // GPU-skinned: the seat above was measured on the rest pose, but the unit
                    // is drawn running / shooting — snap onto the posed skin nearest it, so
                    // the shaft sits in the body and not in the air where the body would rest
                    _coreSeat.set(NaN, NaN, NaN);
                    attach = ref.boneAt(this.pos, _coreSeat, false);
                    if (!Number.isNaN(_coreSeat.x)) this.pos.copy(_coreSeat).addScaledVector(this.dir, dig * 0.5);
                }
                attach ??= root;
            }

            // into water: it doesn't stick — on the ice it lies flat where it skidded, on open water
            // it floats flat a while (the surface, not the bed under it)
            let afloat = false;
            if (!root) {
                const bed = waterGroundAt(this.pos.x, this.pos.z);
                if (bed < ICE_TOP_Y - 0.05) {
                    const onIce = worldHeightAt(this.pos.x, this.pos.z) > bed + 0.05;
                    this.dir.y = 0;
                    if (this.dir.lengthSq() < 1e-8) this.dir.set(1, 0, 0);
                    this.dir.normalize();
                    this.pos.y = ICE_TOP_Y + (e.style === 'largeArrow' ? 0.06 : 0.03);
                    afloat = !onIce;
                }
            }
            this.quat.setFromUnitVectors(this.fwd, this.dir);
            const base = e.style === 'largeArrow' ? this.largeScale : this.arrowScale;
            applyProjectileScale(this.scratchScale, base, e.scale);
            this.matrix.compose(this.pos, this.quat, this.scratchScale);

            if (root && attach) {
                root.updateMatrixWorld(true);
                this.inv.copy(attach.matrixWorld).invert();
                slot.local.multiplyMatrices(this.inv, this.matrix);
                slot.attach = attach;
                slot.root = root;
                slot.broken = undefined;
                (slot.last ??= new Matrix4()).copy(attach.matrixWorld);
                // a fresh shaft wakes its unit up, settled or not
                root.userData.stuckStill = 0;
            } else {
                slot.local.copy(this.matrix);
                slot.attach = null;
                slot.root = null;
                slot.last = null;
            }
            slot.goneAt = afloat ? performance.now() + AFLOAT_MS : undefined;
            // instance i is slot i: placed now, touched again only when its unit moves
            this.mesh.setMatrixAt(this.write, this.matrix);
            this.markDirty(this.write);
            this.write = (this.write + 1) % cap;
            if (this.filled < cap) this.filled++;
            this.spawned = true;
        }
        this.sync();
    }

    /**
     * Move the shafts riding units along with them (tip / fall / walk). A shaft in the
     * ground never moves; one whose bone hasn't moved is left as it is; and a unit
     * none of whose shafts moved for {@link STUCK_SETTLE_SYNCS} syncs (a corpse at
     * rest) is only looked at every {@link STUCK_SETTLED_POLL} syncs.
     */
    sync(): void {
        const cap = Math.min(MAX_STUCK_BOLTS, stuckProjectileCap());
        if (cap <= 0 || this.filled <= 0) {
            this.mesh.count = 0;
            return;
        }
        const n = Math.min(this.filled, cap);
        // each unit's subtree (bones included) once per sync, however many shafts it carries
        const stamp = ++this.syncStamp;
        const roots = this.syncRoots;
        roots.length = 0;
        let dirty = this.mesh.count !== n || this.spawned;
        this.spawned = false;
        const now = performance.now();
        for (let i = 0; i < n; i++) {
            const slot = this.slots[i]!;
            if (slot.goneAt !== undefined && now >= slot.goneAt) {
                // drifted off / sank: drawn at no size from now on
                slot.goneAt = undefined;
                this.mesh.setMatrixAt(i, this.matrix.makeScale(0, 0, 0));
                this.markDirty(i);
                dirty = true;
                continue;
            }
            const root = slot.root;
            if (!slot.attach || !root) continue;
            const ud = root.userData;
            if (ud.stuckSyncStamp !== stamp) {
                ud.stuckSyncStamp = stamp;
                ud.stuckPhase ??= roots.length % STUCK_SETTLED_POLL;
                const settled = (ud.stuckStill ?? 0) >= STUCK_SETTLE_SYNCS;
                ud.stuckSkip = settled && (stamp + ud.stuckPhase) % STUCK_SETTLED_POLL !== 0;
                if (!ud.stuckSkip) {
                    root.updateMatrixWorld(true);
                    ud.stuckMoved = false;
                    roots.push(root);
                }
            }
            if (ud.stuckSkip) continue;
            const breakup = ud.breakup as BuildingBreakup | undefined;
            if (breakup && slot.broken !== breakup) {
                // the building itself doesn't move, its pieces do: on with the one it sticks in
                slot.broken = breakup;
                slot.local.premultiply(slot.attach.matrixWorld);
                const piece = breakup.pieceAt(this.pos.setFromMatrixPosition(slot.local));
                slot.local.premultiply(this.inv.makeTranslation(-piece.home.x, -piece.home.y, -piece.home.z));
                slot.attach = piece.bone;
            }
            const world = slot.attach.matrixWorld;
            if (slot.last?.equals(world)) continue;
            (slot.last ??= new Matrix4()).copy(world);
            this.matrix.multiplyMatrices(world, slot.local);
            this.mesh.setMatrixAt(i, this.matrix);
            this.markDirty(i);
            ud.stuckMoved = true;
            dirty = true;
        }
        for (const root of roots) {
            root.userData.stuckStill = root.userData.stuckMoved ? 0 : (root.userData.stuckStill ?? 0) + 1;
        }
        this.mesh.count = n;
        if (dirty) {
            const attr = this.mesh.instanceMatrix;
            attr.clearUpdateRanges();
            // only the span of slots written (none written: the count changed, all of it)
            if (this.dirtyHi >= 0) attr.addUpdateRange(this.dirtyLo * 16, (this.dirtyHi - this.dirtyLo + 1) * 16);
            attr.needsUpdate = true;
        }
        this.dirtyLo = Infinity;
        this.dirtyHi = -1;
    }

    private markDirty(i: number): void {
        if (i < this.dirtyLo) this.dirtyLo = i;
        if (i > this.dirtyHi) this.dirtyHi = i;
    }

    clear(): void {
        this.filled = 0;
        this.write = 0;
        this.mesh.count = 0;
        for (const slot of this.slots) {
            slot.attach = null;
            slot.root = null;
            slot.last = null;
            slot.broken = undefined;
        }
    }

    dispose(): void {
        this.mesh.removeFromParent();
        if (this.mesh.geometry !== this.sharedBoltGeo) this.mesh.geometry.dispose();
        const mat = this.mesh.material;
        if (mat !== this.sharedBoltMat) {
            if (Array.isArray(mat)) for (const m of mat) m.dispose();
            else mat.dispose();
        }
    }
}

/** Draws the sim's bullets as instanced meshes — one pool per visual style. */
/** a muzzle blast's smoke follows its flash by this much (s), so the flash is seen */
const MUZZLE_BLAST_DELAY = 0.07;

export class ProjectileRenderer {
    private readonly pools: Record<ProjectileStyle, InstancedMesh>;
    /**
     * Arrows / bolts carrying an element (Projectile.element or lit — a rune's or a fire talent's):
     * drawn apart from the plain ones, tinted and glowing in its colour (instanceColor). The
     * plain pools stay untouched, so a thousand wall-archer arrows cost what they always did.
     */
    private readonly elemArrows: { arrow: InstancedMesh; largeArrow: InstancedMesh };
    private readonly elemArrowMat: Material;
    /** Per-instance rgba for the stone pool (crow opaque white / Hammerer tinted disc). */
    private readonly stoneTint: InstancedBufferAttribute;
    private readonly stonePoolMat: MeshStandardMaterial | MeshLambertMaterial;
    private readonly discTint = new Color();
    private readonly orbMaterial: ShaderMaterial;
    private readonly matrix = new Matrix4();
    private readonly pos = new Vector3();
    private readonly dir = new Vector3();
    private readonly quat = new Quaternion();
    private readonly fwd = new Vector3(0, 0, 1);
    /** a rolling stone's spin about its sideways axis */
    private readonly spinQuat = new Quaternion();
    private readonly sideAxis = new Vector3(1, 0, 0);
    /** disc yaw axis — separate so `fwd` is never left pointing up */
    private readonly up = new Vector3(0, 1, 0);
    private readonly one = new Vector3(1, 1, 1);
    private readonly orbScale = new Vector3(ORB_SCALE, ORB_SCALE, ORB_SCALE);
    private readonly arrowScale = new Vector3(ARROW_SCALE, ARROW_SCALE, ARROW_SCALE);
    private readonly largeArrowScale = new Vector3(LARGE_ARROW_SCALE, LARGE_ARROW_SCALE, LARGE_ARROW_SCALE);
    private readonly scratchScale = new Vector3();
    /** game seconds the projectile shaders run on — stands still with game speed 0 */
    private clock = 0;
    /** Shared bolt.glb geo — dispose once even if used by two pools. */
    private readonly sharedBoltGeo: BufferGeometry | null;
    private readonly sharedBoltMat: MeshStandardMaterial | null;
    private readonly sharedRockGeo: BufferGeometry | null;
    private readonly sharedRockMat: MeshStandardMaterial | null;
    /**
     * Soft particles behind shots (a frost shot's mist, a rolling stone's dust). Built on first use
     * and only above the `low` fire tier, so a machine that asked for cheap VFX
     * never allocates the pool at all.
     */
    private cloudTrail: SoftParticlePool | null = null;
    /** muzzle blasts waiting for their beat (see muzzleBlast) */
    private readonly pendingBlasts: { x: number; y: number; z: number; dx: number; dz: number; at: number }[] = [];
    private trailEmitAcc = 0;
    /** counts trail emissions: a big stone puffs on every other one only */
    private trailTick = 0;
    /** render-only: where each trailing projectile was first drawn — its smoke waits until it is clear of the launcher */
    private trailFrom = new WeakMap<object, { x: number; y: number; z: number }>();
    private trailQuality: FireVfxQuality = prefs().fireVfx;
    private readonly scene: Scene;
    /** render-only: the thin streaks behind ballista bolts (largeArrow) */
    private readonly streaks = new BoltStreaks();

    constructor(scene: Scene) {
        const wood = new MeshLambertMaterial({ color: 0x8a6a3c, flatShading: true });
        const rockFallback = new MeshLambertMaterial({ color: THEME.scenery.rock, flatShading: true });
        this.orbMaterial = makeOrbMaterial();

        const bolt = boltAsset;
        this.sharedBoltGeo = bolt?.geometry ?? null;
        this.sharedBoltMat = bolt?.material ?? null;
        const arrowGeo = bolt?.geometry ?? makeArrowGeometry(2);
        const largeGeo = bolt?.geometry ?? makeArrowGeometry(5.5);
        const arrowMat = bolt?.material ?? wood;
        const largeMat = bolt?.material ?? wood;

        const rock = rockAsset;
        this.sharedRockGeo = rock?.geometry ?? null;
        this.sharedRockMat = rock?.material ?? null;
        if (rock) crowStoneHalfExtentY = rock.height * 0.5;
        // Own geo+mat so instanceTint / shader patch don't touch chip debris.
        const stoneGeo = (rock?.geometry ?? getCrowStoneGeometry()).clone();
        this.stoneTint = new InstancedBufferAttribute(new Float32Array(MAX_PROJECTILES * 4), 4);
        this.stoneTint.setUsage(DynamicDrawUsage);
        stoneGeo.setAttribute('instanceTint', this.stoneTint);
        this.stonePoolMat = (rock?.material ?? rockFallback).clone();
        patchStoneProjectileMaterial(this.stonePoolMat);

        this.pools = {
            bolt: new InstancedMesh(
                new SphereGeometry(0.28, 6, 5),
                new MeshBasicMaterial({ color: THEME.projectile }),
                MAX_PROJECTILES,
            ),
            arrow: new InstancedMesh(arrowGeo, arrowMat, MAX_PROJECTILES),
            largeArrow: new InstancedMesh(largeGeo, largeMat, MAX_PROJECTILES),
            stone: new InstancedMesh(stoneGeo, this.stonePoolMat, MAX_PROJECTILES),
            orb: new InstancedMesh(new IcosahedronGeometry(0.85, 2), this.orbMaterial, MAX_PROJECTILES),
        };
        for (const mesh of Object.values(this.pools)) {
            mesh.instanceMatrix.setUsage(DynamicDrawUsage);
            mesh.frustumCulled = false;
            mesh.castShadow = true;
            mesh.count = 0;
            scene.add(mesh);
        }
        // element arrows: their own material (the bolt's, cloned) that also glows in the instance colour
        this.elemArrowMat = arrowMat.clone();
        this.elemArrowMat.onBeforeCompile = (shader) => {
            shader.fragmentShader = shader.fragmentShader.replace(
                '#include <emissivemap_fragment>',
                `#include <emissivemap_fragment>
#ifdef USE_INSTANCING_COLOR
	totalEmissiveRadiance += vColor.rgb * ${ELEM_ARROW_GLOW.toFixed(2)};
#endif`,
            );
        };
        this.elemArrowMat.customProgramCacheKey = () => 'elem-arrow';
        const elemPool = (geo: BufferGeometry): InstancedMesh => {
            const m = new InstancedMesh(geo, this.elemArrowMat, ELEM_ARROW_MAX);
            m.instanceMatrix.setUsage(DynamicDrawUsage);
            m.instanceColor = new InstancedBufferAttribute(new Float32Array(ELEM_ARROW_MAX * 3), 3);
            m.instanceColor.setUsage(DynamicDrawUsage);
            m.frustumCulled = false;
            m.castShadow = true;
            m.count = 0;
            scene.add(m);
            return m;
        };
        this.elemArrows = { arrow: elemPool(arrowGeo), largeArrow: elemPool(largeGeo) };
        this.scene = scene;
        scene.add(this.streaks.mesh);
        if (bolt) {
            console.info(
                `[effects] projectile pools using bolt.glb (arrow×${ARROW_SCALE}, ballista×${LARGE_ARROW_SCALE}, cap ${MAX_PROJECTILES})`,
            );
        }
        if (rock) {
            console.info('[effects] crow stones using rock.glb (shared tint shader)');
        }
    }

    /**
     * Trail budget for the current fire tier, or null for no trail at all.
     *
     * The graphics presets map High → `medium` and Ultra → `high`, so this
     * reads as: High keeps the density it already had but stops running out
     * when the board fills with mortars; Ultra is denser on top of that.
     *
     * The POOL is what decides whether trails survive a crowd — one 4-tube
     * volley is 20 stones ≈ 1.2k live puffs at this density, so 8192 covers
     * roughly six packs firing at once where 2048 covered two. Ultra's denser
     * stream is ≈ 4.3k per volley, hence the much larger ceiling.
     *
     * Sized per tier rather than one big pool for everyone because a pool is
     * not free while idle: every frame the whole attribute set is re-uploaded
     * and every point is drawn, live or not.
     */
    private trailTier(): { puffs: number; pool: number; every: number } | null {
        switch (this.trailQuality) {
            case 'ultra':
            case 'high':
                return { puffs: 4, pool: 20480, every: 0.016 };
            case 'medium':
                return { puffs: 2, pool: 8192, every: 0.028 };
            default:
                return null; // off / low — no smoke
        }
    }

    /** Live graphics-pref change: drop the pool so the next tier rebuilds it. */
    setQuality(tier: FireVfxQuality = prefs().fireVfx): void {
        if (tier === this.trailQuality) return;
        this.trailQuality = tier;
        this.cloudTrail?.dispose();
        this.cloudTrail = null;
        this.trailEmitAcc = 0;
    }

    /**
     * A cannon's blast ({@link UnitType.muzzleBlast}): the trail's soft smoke, thrown hard out of
     * the muzzle along the shot — a short jet that slows, swells and drifts away. Off with trails.
     */
    muzzleBlast(x: number, y: number, z: number, dx: number, dz: number): void {
        // the flash first: the smoke follows a beat later instead of swallowing it
        this.pendingBlasts.push({ x, y, z, dx, dz, at: this.clock + MUZZLE_BLAST_DELAY });
    }

    /** A shell's smoke: a dark column boiling up out of the blast and drifting off. Off with trails. */
    smokeColumn(x: number, y: number, z: number, radius: number): void {
        const tier = this.trailTier();
        if (!tier) return;
        const pool = this.ensureTrail(tier.pool);
        const s = Math.max(1, radius / 2.5);
        const up = { x: 0, y: 1, z: 0 };
        pool.burst(x, y + 0.5, z, { count: Math.round(14 * s), color: 0x4a4540, colorEnd: 0x8c877e, speed: 9 * s, life: 1.9, up: 6, dir: up, spread: 0.9 });
        pool.burst(x, y + 0.3, z, { count: Math.round(10 * s), color: 0x6a645a, colorEnd: 0xa8a296, speed: 14 * s, life: 1.2, up: 1.5, spread: 1 });
    }

    private emitMuzzleBlast(x: number, y: number, z: number, dx: number, dz: number): void {
        const tier = this.trailTier();
        if (!tier) return;
        const pool = this.ensureTrail(tier.pool);
        const dir = { x: dx, y: 0.06, z: dz };
        // a fast core along the barrel, then a wider, slower collar of smoke
        pool.burst(x, y, z, { count: 10, color: 0xe8e2d6, colorEnd: 0x9a948a, speed: 30, life: 0.9, up: 0.6, dir, spread: 0.25 });
        pool.burst(x, y, z, { count: 8, color: 0xd6d0c4, colorEnd: 0x8a857c, speed: 12, life: 1.2, up: 1.2, dir, spread: 0.8 });
    }

    private ensureTrail(maxParticles: number): SoftParticlePool {
        if (!this.cloudTrail) {
            this.cloudTrail = new SoftParticlePool(this.scene, {
                blending: NormalBlending,
                size: 3.6,
                opacity: 0.55,
                maxParticles,
                gravity: 0.9, // slight float — default GRAVITY is −14 (down)
                sizeGrowth: 1.8,
                sizeBirthScale: 0.35,
                sizeBirthPhase: 0.25,
                fadeStart: 0.55,
                drag: 1.4,
                billow: 0.85,
                lateralDrag: 0.4,
                dissolveSpread: 0.6,
                depthWrite: false,
                renderOrder: 4,
            });
        }
        return this.cloudTrail;
    }

    /** `alpha` interpolates between the last two sim steps for smooth flight */
    update(projectiles: readonly Projectile[], alpha = 1, dt = 0): void {
        this.clock += dt;
        this.orbMaterial.uniforms.uTime!.value = this.clock;
        const counts: Record<ProjectileStyle, number> = {
            bolt: 0,
            arrow: 0,
            largeArrow: 0,
            stone: 0,
            orb: 0,
        };
        const elemCounts = { arrow: 0, largeArrow: 0 };
        // Emit trail puffs on a short cadence so 20+ stones stay readable
        const trailTier = this.trailTier();
        this.trailEmitAcc += dt;
        const emitTrail = trailTier !== null && this.trailEmitAcc >= trailTier.every;
        if (emitTrail) {
            this.trailEmitAcc = 0;
            this.trailTick++;
        }

        const n = Math.min(projectiles.length, MAX_PROJECTILES);
        for (let i = 0; i < n; i++) {
            const p = projectiles[i]!;
            this.pos.set(
                p.px + (p.x - p.px) * alpha,
                p.py + (p.y - p.py) * alpha,
                p.pz + (p.z - p.pz) * alpha,
            );
            this.dir.set(p.vx, p.vy, p.vz);
            if (this.dir.lengthSq() < 1e-8) this.dir.set(0, 0, -1);
            else this.dir.normalize();
            if (p.style === 'largeArrow') this.streaks.track(p, this.pos.x, this.pos.y, this.pos.z, this.clock);
            const base =
                p.style === 'orb'
                    ? this.orbScale
                    : p.style === 'arrow'
                      ? this.arrowScale
                      : p.style === 'largeArrow'
                        ? this.largeArrowScale
                        : this.one;
            const scaleStart = typeof p.scale === 'number' ? p.scale : null;
            const asDisc =
                p.scaleEnd != null &&
                scaleStart != null &&
                p.ox != null &&
                p.oz != null &&
                p.tx != null &&
                p.tz != null;
            if (asDisc) {
                const path = Math.hypot(p.tx! - p.ox!, p.tz! - p.oz!) || 1e-6;
                const along = Math.hypot(this.pos.x - p.ox!, this.pos.z - p.oz!);
                const t = Math.min(1, Math.max(0, along / path));
                // stay small until the last 20% of the path, then swell to splash size
                const late = t < 0.8 ? 0 : (t - 0.8) / 0.2;
                const u = late * late;
                const xz = (scaleStart + (p.scaleEnd! - scaleStart) * u) * base.x;
                const y = scaleStart * base.y; // stay thin — flat on the lawn
                this.scratchScale.set(xz, y, xz);
                // world-flat disc (no flight-tilt); slight yaw from travel for variety
                this.quat.setFromAxisAngle(this.up, Math.atan2(p.vx, p.vz));
            } else {
                applyProjectileScale(this.scratchScale, base, p.scale);
                this.quat.setFromUnitVectors(this.fwd, this.dir);
                if (p.stone && p.stone.spin !== 0) {
                    this.quat.multiply(this.spinQuat.setFromAxisAngle(this.sideAxis, p.stone.spin));
                }
            }
            this.matrix.compose(this.pos, this.quat, this.scratchScale);
            const style = p.style;
            if ((style === 'arrow' || style === 'largeArrow') && (p.element || p.lit) && elemCounts[style] < ELEM_ARROW_MAX) {
                // an element arrow: its own tinted, glowing pool
                const slot = elemCounts[style]++;
                const mesh = this.elemArrows[style];
                mesh.setMatrixAt(slot, this.matrix);
                const c =
                    p.element === 'frost'
                        ? ARROW_FROST
                        : p.element === 'acid'
                          ? ARROW_ACID
                          : p.element === 'hex'
                            ? Math.sin(this.clock * 14 + Math.abs(p.vx) * 0.5) >= 0
                                ? ARROW_HEX_ON
                                : ARROW_HEX_OFF
                            : ARROW_FIRE;
                mesh.setColorAt(slot, c);
            } else {
            // (a plain one — the bulk of them — in its style's pool, as always)
            const slot = counts[style]++;
            this.pools[style].setMatrixAt(slot, this.matrix);
            if (style === 'stone') {
                if (asDisc) {
                    sampleStoneDiscTint(
                        this.discTint,
                        this.clock,
                    );
                    this.stoneTint.setXYZW(
                        slot,
                        this.discTint.r,
                        this.discTint.g,
                        this.discTint.b,
                        STONE_DISC_OPACITY,
                    );
                } else if (p.lit && !p.stone?.landed) {
                    // heated through, each stone on its own beat (steady over
                    // its flight: a lobbed shot keeps its horizontal speed)
                    sampleStoneEmberTint(
                        this.discTint,
                        this.clock + Math.abs(p.vx) * 0.03,
                    );
                    this.stoneTint.setXYZW(
                        slot,
                        this.discTint.r,
                        this.discTint.g,
                        this.discTint.b,
                        1,
                    );
                } else if (p.element && !p.stone?.landed) {
                    // a stone carrying frost (icy blue), acid (green) or a hex (the hexed units'
                    // cyan, flickering hard on / off) by its runes
                    const c =
                        p.element === 'frost'
                            ? STONE_FROST_TINT
                            : p.element === 'acid'
                              ? STONE_ACID_TINT
                              : Math.sin(this.clock * 14 + Math.abs(p.vx) * 0.5) >= 0
                                ? STONE_HEX_ON
                                : STONE_HEX_OFF;
                    this.stoneTint.setXYZW(slot, c.r, c.g, c.b, 1);
                } else {
                    this.stoneTint.setXYZW(slot, 1, 1, 1, 1);
                }
            }
            }
            let clear = true;
            // a shot carrying frost by its runes trails a breath of cold mist (its crystals, acid
            // fumes and hex bolts are drawn elsewhere: IceTrailFx, AcidFx, CloudFx)
            const elementTrail = !!p.element && !p.stone?.landed;
            if (elementTrail) {
                // nothing out of the bucket / bow: it starts a little way from where it was first drawn
                let from = this.trailFrom.get(p);
                if (!from) this.trailFrom.set(p, (from = { x: this.pos.x, y: this.pos.y, z: this.pos.z }));
                clear = Math.hypot(this.pos.x - from.x, this.pos.y - from.y, this.pos.z - from.z) > elementTrailClear(p);
            }
            const bigStone = typeof p.scale === 'number' && p.scale > 0.5;
            if (emitTrail && trailTier && elementTrail && clear) {
                // every other emission for a big ball (a pebble of grapeshot: every one, but just one puff)
                if (!bigStone || (this.trailTick & 1) === 0) {
                    const size = elementTrailSize(p);
                    const back = { x: -this.dir.x, y: -this.dir.y * 0.4, z: -this.dir.z };
                    const pool = this.ensureTrail(trailTier.pool);
                    const bx = this.pos.x - this.dir.x * 0.6 * size;
                    const by = this.pos.y - this.dir.y * 0.6 * size;
                    const bz = this.pos.z - this.dir.z * 0.6 * size;
                    if (p.element === 'hex') {
                        // (it crackles with the storm's lightning instead: CloudFx.syncHexTrails)
                    } else if (p.element === 'frost') {
                        // a breath of cold mist under the ice crystals breaking off it (IceTrailFx) —
                        // as short-lived as the burning stone's flames
                        pool.burst(bx, by, bz, { count: 1, color: 0xe8f6ff, colorEnd: 0x92bde2, speed: 0.25, sizeMul: 0.4 + 0.5 * size, life: 0.6, up: 0.1, spread: 0.6, dir: back });
                    } else {
                        // (its fumes are the ground acid's own sprites: AcidFx.syncProjectileTrails)
                    }
                }
            } else if (emitTrail && trailTier && p.stone?.rolling && Math.hypot(p.vx, p.vz) > 1.5) {
                // a rolling stone kicks up low brown dust where it touches the ground
                this.ensureTrail(trailTier.pool).burst(this.pos.x, this.pos.y - p.stone.radius * 0.7, this.pos.z, {
                    count: Math.max(1, Math.ceil(trailTier.puffs / 2)),
                    color: 0x8a6f4d,
                    colorEnd: 0x6b5a45,
                    speed: 0.35,
                    life: 0.6,
                    up: 0.15,
                    spread: 0.45,
                    dir: { x: -this.dir.x, y: 0.2, z: -this.dir.z },
                });
            }
        }
        // (each pool holds MAX_PROJECTILES: the shots in flight go up, not the whole pool —
        // an empty pool stays as it was)
        const upload = (attr: InstancedBufferAttribute, n: number): void => {
            attr.clearUpdateRanges();
            attr.addUpdateRange(0, n * attr.itemSize);
            attr.needsUpdate = true;
        };
        for (const style of Object.keys(this.pools) as ProjectileStyle[]) {
            const mesh = this.pools[style];
            mesh.count = counts[style];
            if (mesh.count > 0) upload(mesh.instanceMatrix, mesh.count);
        }
        for (const k of ['arrow', 'largeArrow'] as const) {
            const mesh = this.elemArrows[k];
            mesh.count = elemCounts[k];
            if (mesh.count > 0) {
                upload(mesh.instanceMatrix, mesh.count);
                upload(mesh.instanceColor!, mesh.count);
            }
        }
        if (counts.stone > 0) upload(this.stoneTint, counts.stone);
        for (let i = this.pendingBlasts.length - 1; i >= 0; i--) {
            const b = this.pendingBlasts[i]!;
            if (b.at > this.clock) continue;
            this.pendingBlasts.splice(i, 1);
            this.emitMuzzleBlast(b.x, b.y, b.z, b.dx, b.dz);
        }
        if (dt > 0) this.cloudTrail?.update(dt);
        this.streaks.update(this.clock);
    }

    clear(): void {
        this.streaks.clear();
        for (const mesh of Object.values(this.pools)) mesh.count = 0;
        this.elemArrows.arrow.count = 0;
        this.elemArrows.largeArrow.count = 0;
        this.trailEmitAcc = 0;
        this.cloudTrail?.clear();
        this.pendingBlasts.length = 0;
    }

    /** One instance per style so bolt/arrow/stone materials compile before combat. */
    primeForCompile(): void {
        this.matrix.identity();
        for (const mesh of Object.values(this.pools)) {
            mesh.setMatrixAt(0, this.matrix);
            mesh.count = 1;
            mesh.instanceMatrix.needsUpdate = true;
        }
        this.stoneTint.setXYZW(0, 1, 1, 1, 1);
        this.stoneTint.needsUpdate = true;
        for (const mesh of [this.elemArrows.arrow, this.elemArrows.largeArrow]) {
            mesh.setMatrixAt(0, this.matrix);
            mesh.setColorAt(0, ARROW_FROST);
            mesh.count = 1;
            mesh.instanceMatrix.needsUpdate = true;
            mesh.instanceColor!.needsUpdate = true;
        }
    }

    dispose(): void {
        const sharedGeo = this.sharedBoltGeo;
        const sharedMat = this.sharedBoltMat;
        const rockGeo = this.sharedRockGeo;
        const rockMat = this.sharedRockMat;
        const crowGeo = getCrowStoneGeometry();
        for (const mesh of Object.values(this.pools)) {
            mesh.removeFromParent();
            // Shared bolt/rock geo/mat live in the module cache — don't dispose those.
            // Stone pool owns a cloned geo + patched mat.
            if (mesh === this.pools.stone) {
                mesh.geometry.dispose();
                this.stonePoolMat.dispose();
                continue;
            }
            if (mesh.geometry !== sharedGeo && mesh.geometry !== rockGeo && mesh.geometry !== crowGeo) {
                mesh.geometry.dispose();
            }
            const mat = mesh.material;
            if (mat !== sharedMat && mat !== rockMat) {
                if (Array.isArray(mat)) for (const m of mat) m.dispose();
                else mat.dispose();
            }
        }
        for (const mesh of [this.elemArrows.arrow, this.elemArrows.largeArrow]) {
            mesh.removeFromParent();
            mesh.dispose();
        }
        this.elemArrowMat.dispose();
        this.cloudTrail?.dispose();
        this.streaks.dispose();
    }
}

/** a bolt streak: how long a point of it lasts (s), its width at the bolt (world units), how many points at most, how many streaks */
const STREAK_LIFE = 0.3;
const STREAK_WIDTH = 0.22;
const STREAK_POINTS = 16;
const STREAK_MAX = 96;
/** a new point once the bolt is this far on (world units) */
const STREAK_STEP = 0.8;

/**
 * Thin pale streaks behind ballista bolts (render only): each bolt leaves points along where it
 * flew; a point fades out over {@link STREAK_LIFE} — after a hit too, so the streak dissolves.
 * One flat ribbon mesh for all of them, laid across the flight horizontally (the camera looks down).
 */
class BoltStreaks {
    readonly mesh: Mesh;
    private readonly pos: Float32Array;
    private readonly col: Float32Array;
    private readonly geo: BufferGeometry;
    private readonly trails = new Map<object, { pts: number[]; seen: boolean }>();

    constructor() {
        const verts = STREAK_MAX * STREAK_POINTS * 2;
        this.pos = new Float32Array(verts * 3);
        this.col = new Float32Array(verts * 4);
        const index: number[] = [];
        for (let t = 0; t < STREAK_MAX; t++) {
            for (let i = 0; i < STREAK_POINTS - 1; i++) {
                const a = (t * STREAK_POINTS + i) * 2;
                index.push(a, a + 1, a + 2, a + 1, a + 3, a + 2);
            }
        }
        this.geo = new BufferGeometry();
        this.geo.setAttribute('position', new BufferAttribute(this.pos, 3).setUsage(DynamicDrawUsage));
        this.geo.setAttribute('color', new BufferAttribute(this.col, 4).setUsage(DynamicDrawUsage));
        this.geo.setIndex(index);
        this.mesh = new Mesh(
            this.geo,
            new MeshBasicMaterial({ vertexColors: true, transparent: true, depthWrite: false, side: DoubleSide }),
        );
        this.mesh.frustumCulled = false;
        this.mesh.renderOrder = 4;
    }

    /** the bolt `key` is at (x, y, z) now */
    track(key: object, x: number, y: number, z: number, now: number): void {
        let tr = this.trails.get(key);
        if (!tr) {
            if (this.trails.size >= STREAK_MAX) return;
            tr = { pts: [], seen: true };
            this.trails.set(key, tr);
        }
        tr.seen = true;
        const p = tr.pts;
        const n = p.length;
        if (n >= 4) {
            const dx = x - p[n - 4]!;
            const dy = y - p[n - 3]!;
            const dz = z - p[n - 2]!;
            // the head follows the bolt; a new point once it is a step on
            if (n >= 8 && dx * dx + dy * dy + dz * dz < STREAK_STEP * STREAK_STEP) {
                p[n - 4] = x;
                p[n - 3] = y;
                p[n - 2] = z;
                p[n - 1] = now;
                return;
            }
        }
        p.push(x, y, z, now);
        if (p.length > STREAK_POINTS * 4) p.splice(0, 4);
    }

    update(now: number): void {
        let t = 0;
        this.pos.fill(0);
        this.col.fill(0);
        for (const [key, tr] of this.trails) {
            const p = tr.pts;
            // gone (hit or fell): its last point stays, all of it fades
            while (p.length >= 4 && now - p[3]! > STREAK_LIFE) p.splice(0, 4);
            if (!tr.seen && p.length < 8) {
                this.trails.delete(key);
                continue;
            }
            tr.seen = false;
            const n = p.length / 4;
            if (n < 2) continue;
            const base = t * STREAK_POINTS * 2;
            for (let i = 0; i < n; i++) {
                const j = Math.min(i + 1, n - 1);
                const k = Math.max(i - 1, 0);
                // across the flight, flat
                let ax = p[j * 4 + 2]! - p[k * 4 + 2]!;
                let az = -(p[j * 4]! - p[k * 4]!);
                const len = Math.hypot(ax, az) || 1;
                const fade = Math.max(0, 1 - (now - p[i * 4 + 3]!) / STREAK_LIFE);
                const w = (STREAK_WIDTH * 0.5 * (0.3 + 0.7 * (i / (n - 1)))) / len;
                ax *= w;
                az *= w;
                const v = (base + i * 2) * 3;
                this.pos[v] = p[i * 4]! + ax;
                this.pos[v + 1] = p[i * 4 + 1]!;
                this.pos[v + 2] = p[i * 4 + 2]! + az;
                this.pos[v + 3] = p[i * 4]! - ax;
                this.pos[v + 4] = p[i * 4 + 1]!;
                this.pos[v + 5] = p[i * 4 + 2]! - az;
                const c = (base + i * 2) * 4;
                const alpha = fade * fade * 0.7;
                for (const o of [0, 4]) {
                    this.col[c + o] = 0.95;
                    this.col[c + o + 1] = 0.93;
                    this.col[c + o + 2] = 0.88;
                    this.col[c + o + 3] = alpha;
                }
            }
            // the rest of its slot: collapsed onto its last point, invisible
            const last = (n - 1) * 4;
            for (let i = n; i < STREAK_POINTS; i++) {
                const v = (base + i * 2) * 3;
                for (const o of [0, 3]) {
                    this.pos[v + o] = p[last]!;
                    this.pos[v + o + 1] = p[last + 1]!;
                    this.pos[v + o + 2] = p[last + 2]!;
                }
            }
            if (++t >= STREAK_MAX) break;
        }
        // unused slots: degenerate at the origin, alpha 0 (already zeroed)
        this.geo.attributes.position!.needsUpdate = true;
        this.geo.attributes.color!.needsUpdate = true;
        this.mesh.visible = t > 0;
    }

    clear(): void {
        this.trails.clear();
        this.mesh.visible = false;
    }

    dispose(): void {
        this.mesh.removeFromParent();
        this.geo.dispose();
        (this.mesh.material as MeshBasicMaterial).dispose();
    }
}
