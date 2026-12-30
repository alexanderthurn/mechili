import { setRoutePreviewWinter } from './targetPreviewVisuals';
import { noLookRim } from '../engine/lookFx';
import { updateWindStrength, WIND_CACHE_KEY, WIND_GLSL, windStrengthUniform, windTimeUniform } from './wind';
import {
    AdditiveBlending,
    ShaderChunk,
    BackSide,
    Box3,
    BoxGeometry,
    BufferAttribute,
    BufferGeometry,
    CanvasTexture,
    CircleGeometry,
    ConeGeometry,
    CylinderGeometry,
    DataTexture,
    DoubleSide,
    Group,
    IcosahedronGeometry,
    InstancedMesh,
    LinearFilter,
    InstancedBufferAttribute,
    Matrix4,
    Mesh,
    MeshBasicMaterial,
    MeshLambertMaterial,
    MeshStandardMaterial,
    Object3D,
    PlaneGeometry,
    Quaternion,
    RGFormat,
    RepeatWrapping,
    SphereGeometry,
    Sprite,
    SpriteMaterial,
    SRGBColorSpace,
    UnsignedByteType,
    Color,
    Vector2,
    Vector3,
    Vector4,
    type DirectionalLight,
    type HemisphereLight,
    type PerspectiveCamera,
    type Scene,
    type WebGLRenderer,
} from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { Weather, TRANSITION_TAU, type Season } from './weather';
import { WaterReflection } from './waterReflection';
import { WATER_TILE, type WaterMap } from './water';
import { createVolumetricCloudMaterial, sceneryVolumetricClouds, type VolumetricCloudMaterial } from './volumetricClouds';
import { THEME } from '../theme';
import { LAKE_FOAM_FNS_GLSL, lakeShared } from './lakeGlsl';
import { LakeFish } from './lakeFish';
import type { EffectToggles } from './effectToggles';
import { prefs, sceneryDetailed, sceneryHeightFog, type SceneryQuality } from './prefs';
import {
    CELL,
    makeValueNoise,
    mulberry32,
    registerOuterHeight,
    summerDryUniform,
    hazardTimeShared,
    fireCharcoalGroundUniform, firePatchesUniform,
    waterGroundAt,
    worldHeightAt,
    type BattleMap,
} from './map';
import { isSeaShape } from './terrainShapes';
import { createBackdrop } from './backdrop';
import { biomeDistance, biomeLook, biomeMountain, pondRadii, type Biome, type BiomeLook } from './biome';
import { createBiomeProps } from './biomeProps';
import { createPoolMesh, inPool, placePools, type Pool } from './marshPools';
import { injectSeaSwell, SEA_DEPTH_SNIPPET, SEA_FRAGMENT_DECLS, SEA_REACH, SEA_SWELL_SNIPPET, SeaWorld, seaWaterGeometry } from './seaWorld';
import { SLOPE_GROUND_FNS_BAKED, slopeNoiseUniform } from './slopeNoiseTexture';
import { GROUND_ORDER, groundDetailCacheKey, groundMaterialProfile, PHOTO_BLEND, bindCloseTileUniforms, closeTileInjectGlsl, closeTileSampleGlsl, closeTileUniformDecls, closeTileVertexShader, closeTileWeightFallbackGlsl, HEX_MAP_FRAGMENT_GLSL, HEX_TILE_FNS, HEX_TILE_UNIFORM_DECL, hexNormalFragmentMapsGlsl, texRGBWhere, GRASS_VARIANTS, grassVariantsGlsl, grassVariantsMapFragment, grassVariantsMeadowEdge, LAWN_SNOW_COLOR_GLSL, OUTER_LAWN_EDGE, OUTER_LAWN_FADE, OUTER_LAWN_TINT_GLSL, SLOPE_GROUND_FNS, slopeGroundGlsl, SNOW_SLOPE_HOLD_GLSL, SOFT_BLOB_MASK_GLSL, textureBombGlsl, WINTER_BARE_GROUND_GLSL, slopeNoiseJs } from './groundQuality';
import {
    barkUrl,
    foliageUrl,
    grassClumpsUrl,
    iceAlbedoUrl,
    sandAlbedoUrl,
    shoreAlbedoUrl,
    loadGrassTextures,
    loadGrassVariantTextures,
    loadRockTextures,
    loadWorldTexture,
} from './worldTextures';
import {
    BILLBOARD_SCALE,
    BILLBOARD_Y_SINK,
    attachSeasonTint,
    attachVegetationSnow,
    billboardShadowRadius,
    createBillboardInstances,
    createVegetationInstances,
    loadSceneryBillboards,
    loadSceneryVegetation,
    placeBillboardInstance,
    placeVegetationInstance,
    sceneryBoardBushes3d,
    updateBillboardLight,
    widestForestScale,
    sceneryHqVegetation,
    pinesOnly,
    solidForest,
    snapVegetationSeason,
    setVegetationSeason,
    setVegetationSnowCover,
    updateVegetationSeason,
    type VegetationKind,
} from './sceneryVegetation';
import {
    buildFloorPieceMeshes,
    floorPieceGroundSink,
    floorPieceScale,
    floorPiecesEnabled,
    listFloorPieces,
    loadFloorPieces,
    type FloorPiecePlacement,
} from './sceneryFloorPieces';
import { GrassField } from './grassField';
import { createOuterGroundGeometry, drawnGroundHeight, MOUNTAIN_DENSE_FROM, OUTER_SCALE } from './outerGroundGrid';
import { sculptUltraMountainPositions } from './mountainSculpt';
import { ensureOuterMaterialAttrs } from './landscapeMaterials';
import { applyLandscapeToOuterGeometry, landscapeOuterSampler, type HeightSampler, type LandscapeData } from './landscape';
import {
    pointInPlantClear,
    type AuthoredPlant,
    type PlantClearDisk,
} from './landscapePlants';
import { updateBuildingSnowCover, snapBuildingSnowCover } from './buildingSnow';
import { BillboardTreeShadows, type BlobShadowSource } from './blobShadows';

/** Instance / mesh density for scenery tiers (trees stay InstancedMesh). */
function sceneryDensity(quality: SceneryQuality): {
    outer: number;
    /** meadow and board flowers */
    flowers: number;
    field: number;
    meadow: number;
    lake: number;
    segs: number;
    margin: number;
    acceptBase: number;
    /** distance past board where forest belt starts ramping */
    beltNear: number;
    /** how quickly density rises after beltNear */
    beltRamp: number;
    /** distance where far taper begins */
    beltFar: number;
    forestFogCards: number;
    /** summit wisps parked on snowy peaks */
    peakClouds: number;
} {
    if (quality === 'ultra') {
        return {
            outer: 10,
            flowers: 10,
            field: 1.6,
            meadow: 2.2,
            lake: 1.8,
            segs: 400,
            margin: 480,
            acceptBase: 0.85,
            // thick immediately past keep-out — peak density almost at the edge
            beltNear: 8,
            beltRamp: 18,
            // hard-capped at crest (MOUNTAIN_PEAK_END); no soft spill past 500
            beltFar: 480,
            forestFogCards: 22,
            peakClouds: 22,
        };
    }
    if (quality === 'high') {
        // Same dense forest belt as ultra, but low-poly cones/blobs (no Tripo GLBs).
        return {
            outer: 10,
            flowers: 10,
            field: 1.6,
            meadow: 2.2,
            lake: 1.8,
            segs: 380,
            margin: 480,
            acceptBase: 0.85,
            beltNear: 8,
            beltRamp: 18,
            beltFar: 480,
            forestFogCards: 18,
            peakClouds: 18,
        };
    }
    // medium — billboard forest (no blob shadows / Tripo): two thirds of high's, as near the board
    if (quality === 'medium') {
        return {
            outer: 6.4,
            flowers: 3.5,
            field: 1.2,
            meadow: 1,
            lake: 1,
            segs: 300,
            margin: 400,
            acceptBase: 0.85,
            beltNear: 8,
            beltRamp: 18,
            beltFar: 360,
            forestFogCards: 12,
            peakClouds: 12,
        };
    }
    // low — a thin billboard forest of pines, nothing else (off has none)
    return {
        outer: 1.75,
        flowers: 0,
        field: 1.2,
        meadow: 1,
        lake: 1,
        segs: 300,
        margin: 400,
        acceptBase: 0.42,
        beltNear: 14,
        beltRamp: 40,
        beltFar: 360,
        forestFogCards: 12,
        peakClouds: 12,
    };
}

function scaleCount(n: number, mult: number): number {
    return Math.max(1, Math.round(n * mult));
}

function smooth01(t: number): number {
    const c = Math.min(1, Math.max(0, t));
    return c * c * (3 - 2 * c);
}

/**
 * Deterministic replacements for `Math.pow(x, exponent)` on `x` clamped to
 * [0, 1] — used only by {@link terrainHeight} below, which feeds
 * `worldHeightAt` → `hordePathCrossesWater` for real GAMEPLAY decisions
 * (horde-wave spawn-point rejection near lakes, see registerOuterHeight's
 * call site further down). `Math.pow` with a fractional exponent is
 * implementation-approximated per spec, not guaranteed bit-identical across
 * engines — the same lockstep hazard `sim.ts`'s local `hypot()` exists to
 * avoid for `Math.hypot`. Each is a degree-7, zero-constant-term least-
 * squares fit of x^exponent on [0,1] (max abs error ~8e-4), evaluated with
 * only +, -, * (exactly specified by IEEE-754) so every peer gets the
 * identical bits — the tiny fit error vs. the "true" curve is invisible in
 * a hand-authored terrain shape and doesn't matter for determinism, only
 * consistency does.
 */
function detPow01(x: number, c: readonly [number, number, number, number, number, number, number]): number {
    const v = Math.min(1, Math.max(0, x));
    // Horner's method
    return v * (c[0] + v * (c[1] + v * (c[2] + v * (c[3] + v * (c[4] + v * (c[5] + v * c[6]))))));
}

const POW_1_45 = [
    0.15304741, 2.50136129, -6.09467962, 11.84031086, -13.80380794, 8.60550388, -2.20198833,
] as const;
const POW_1_3 = [
    0.3007198, 2.57445524, -7.27909887, 14.64816629, -17.34878685, 10.91272683, -2.8085132,
] as const;
const POW_1_35 = [
    0.2418669, 2.60154548, -7.03726829, 14.0043433, -16.50211579, 10.34998924, -2.65867118,
] as const;

/** Deterministic replacement for `Math.hypot` — sqrt IS correctly rounded
 *  per IEEE-754 in every engine, `Math.hypot` is NOT (see detPow01's doc
 *  comment for why that matters here). */
function detHypot(x: number, z: number): number {
    return Math.sqrt(x * x + z * z);
}

/**
 * How far past the board AABB the outer ground covers.
 * Mountains rise from ~d=110 and stop at the crest (d=500). Outer rim verts
 * stay at peak height (no drop to y=0). Decorations past the crest are culled.
 */
const MOUNTAIN_RISE_START = 110;
/** Same climb as before — full strength at start+360 (~470). */
const MOUNTAIN_RISE_SPAN = 360;
/**
 * Crest / world cut — hold peak height from ~470 out to 500. These distances (and every other
 * one out from the board edge in here) are NOMINAL: the procedural world scales them all by
 * OUTER_SCALE (see outerGroundGrid.ts); a static map keeps them as authored.
 */
export const MOUNTAIN_PEAK_END = 500;

/** the super mountain: footprint radius, the summit height it is lifted to (the ordinary range tops out near 370) and the least it adds */
const SUPER_RADIUS_NOMINAL = 190;
const SUPER_TOP = 380;
const SUPER_MIN_ADD = 10;

function smoothstepJs(e0: number, e1: number, x: number): number {
    return smooth01((x - e0) / (e1 - e0));
}

/**
 * 0..1 how much of the board's ground at (x, z) is drawn as grass: the same slope and patch
 * terms the board shader uses (slopeGroundGlsl / groundZonesGlsl) — bare earth and rock on the
 * steep hillsides, straw on the gentler ones, bare-earth patches on the flat. Render-only.
 */
function boardGrassAt(map: BattleMap, x: number, z: number): number {
    const e = 1;
    const gx = (map.heightAt(x + e, z) - map.heightAt(x - e, z)) / (2 * e);
    const gz = (map.heightAt(x, z + e) - map.heightAt(x, z - e)) / (2 * e);
    const grade = Math.sqrt(gx * gx + gz * gz);
    const v = slopeNoiseJs(x / 7, z / 7) * 0.65 + slopeNoiseJs(x / 2.3 + 17, z / 2.3 + 17) * 0.35 - 0.5;
    // (earlier than the shader's own ramp: where earth starts to show, the grass is already gone)
    const earth = smoothstepJs(0.4, 0.6, grade + v * 0.2);
    const rock = smoothstepJs(0.8, 1.15, grade + v * 0.24);
    const dry = smoothstepJs(0.16, 0.45, grade + v * 0.14);
    const earthN = slopeNoiseJs(x / 27 + 47, z / 27 + 47) * 0.65 + slopeNoiseJs(x / 8 + 2.9, z / 8 + 2.9) * 0.35;
    const patch = smoothstepJs(0.58, 0.72, earthN);
    // a blade needs grass under it: none on bare earth (hillside or patch) or rock, thinner on
    // the dry slopes
    return Math.max(0, 1 - Math.max(earth, rock, patch)) * (1 - dry * 0.45);
}

/** alm: flat meadow radius, the ease into the mountainside, and the height it is sought at (half the range) */
const ALM_RADIUS = 65;
const ALM_EASE = 55;
const ALM_PEAK = 370;
/** how steeply the meadow falls toward the board (rise over run) */
const ALM_TILT = 0.26;

/**
 * How many trees and bushes the forest gets, as a share of the tier's count: the solid ultra
 * billboards read much denser than the old see-through ones, and the outer ring shrank
 * (OUTER_SCALE), so fewer carry the same forest — and cost less.
 */
const FOREST_TREES = 0.65;

/** beyond this distance from the playable cells the solid forest goes on as crossed pictures */
const SOLID_FOREST_REACH = { ultra: 70, other: 45 } as const;

/** how far a spot lies outside the playable cells (the rim not counted) */
function forestRoom(map: BattleMap, x: number, z: number): number {
    const rim = map.size.rimCells * CELL;
    return Math.max(Math.abs(x) - (map.halfW - rim), Math.abs(z) - (map.halfH - rim), 0);
}

/** the range's one wind, blowing snow off the crests */
const SNOW_WIND = { x: 0.82, z: 0.57 };

/** a drifting forest fog card (see createForestFog / drapeFogCard) */
interface FogCard {
    mesh: Mesh;
    baseX: number;
    phase: number;
    speed: number;
    /** how high above the ground it floats */
    lift: number;
    /** the ground height where it formed — it thins as it climbs above that */
    homeY: number;
    /** how far it may climb before it starts to thin, and over how much it fades (default 3, 10) */
    thinFrom?: number;
    thinOver?: number;
}
/** grid of a fog card (per side), and how many frames it takes to re-drape them all */
const FOG_CARD_SEGS = 8;
const FOG_DRAPE_EVERY = 8;

/**
 * A volumetric cloud that never thins over the board (summit cap, mountain bank): the material is
 * shared with the drifting clouds, whose own board thinning is set just before each draws, so
 * this one must set its own or it would draw with whatever value the last cloud left behind.
 */
function unthinnedCloud(mesh: Mesh, alphaK = 1): void {
    mesh.onBeforeRender = (_r, _s, _c, _g, mat) => {
        const m = mat as VolumetricCloudMaterial;
        // the material debug view (Shift+T) draws everything with scene.overrideMaterial
        if (!m.uniforms?.uCloudBoardK) return;
        m.uniforms.uCloudBoardK.value = 1;
        m.uniforms.uAlphaK.value = alphaK;
        m.uniformsNeedUpdate = true;
    };
}

/** a volumetric horizon cloud's life: full size, how long it lives, how old it is */
interface CloudLife {
    full: Vector3;
    span: number;
    age: number;
    /** 0..1: which share of the sky's cover it belongs to (low = present even when clear) */
    rank: number;
}
function newCloudLife(rank: number): CloudLife {
    return { full: new Vector3(1, 1, 1), span: 100, age: 0, rank };
}

/**
 * How far past the board edge a lake may begin: beyond the forest horde's spawn band (game.ts
 * HORDE_PACK_FAR = 58, camps 40–55) with a margin, so every wave camps and walks in on dry ground
 * whatever the lake layout. Absolute (the horde band does not scale with OUTER_SCALE).
 */
const LAKE_CLEAR_OUT = 64;
/** a decoration this tall (world units) or taller can hide a pack: the Komtur's clearings take it away */
const FOREST_CLEARING_MIN_HEIGHT = 1.4;

/** what the mountain cloud banks bleach toward under snow */
const MIST_SNOW_WHITE = new Color(0xf4f7fb);

/** World height of the water table: one flat plane, hidden wherever the ground is above it. */
const WATER_LEVEL_Y = -1.1;
/** nothing grows where the ground lies lower than this over the water line: not in the water, not at its very edge */
const PLANT_WET_MARGIN = 0.25;
// ---- ultra water: mirrored world + ripples (tune here) ----
/** low water: one flat colour, and what it eases to when the lake freezes */
const FLAT_WATER_COLOR = new Color(0x3f86bd);
const FLAT_WATER_ICE = new Color(0xdde8ee);
/** what the lake reeds fade toward under snow */
const REED_FROST = new Color(0xe6ebe8);
// ---- high water: analytic sky reflection (tune here) ----
// looking down into water little is mirrored (real water: 2 %); toward the horizon nearly all
const WATER_SKY_F0 = '0.05';
const WATER_SKY_POWER = '5.0';
/** how much of the fresnel-weighted sky replaces the water colour (1 = fully) */
const WATER_SKY_STRENGTH = '0.85';
/** high keeps a denser surface than ultra: its sky reflection is flat colour, not a picture */
const WATER_HIGH_OPACITY = 0.3;
/** ultra gloss: tighter than the other tiers, so the sun path breaks into sparkle */
const WATER_ULTRA_ROUGHNESS = 0.12;
/** surface opacity before fresnel: lower = more of the lake bed shows through */
const WATER_ULTRA_OPACITY = 0.6;
/** lake-bed sand tile edge in world units (high, ultra) */
const LAKE_SAND_TILE = 13;
/** water depth (metres) where the silt takes over from the stones; lower = more silt */
const LAKE_SILT_FROM = 0.9;
/** how ragged that edge is: noise shifts the threshold by up to about half of this (metres) */
const LAKE_SILT_RAG = 1.6;
/**
 * Lake size as the water shader / ground shader read it: the share of water
 * within ~20 m (G of the depth image). Below SMALL the shore effects (foam, surge,
 * ripples) are at their calmest, above BIG at full strength.
 */
const LAKE_SIZE_SMALL = 0.16;
const LAKE_SIZE_BIG = 0.45;
/** how much of the foam / ripple strength a tiny lake keeps (1 = all of it) */
const LAKE_SMALL_FOAM = 0.3;
const LAKE_SMALL_SURGE = 0.35;
const LAKE_SMALL_RIPPLE = 0.4;
/** the gravel again at a second, larger size, so the floor does not visibly repeat */
const LAKE_GRAVEL_BIG_TILE = 29;
/** ripple size: 1 = the first version, higher = finer waves */
const WATER_WAVE_SCALE = '1.6';
/** overall steepness of the ripples (after scaling) */
const WATER_WAVE_SLOPE = '0.85';
/** how strongly a ripple tilts the surface normal (sun sparkle) */
const WATER_NORMAL_TILT = '1.0';
/** mirror share looking straight down; fresnel raises it toward the horizon */
const WATER_REFLECT_F0 = '0.06';
const WATER_REFLECT_POWER = '5.0';
/** how far a ripple bends the mirrored image (texture-coordinate units) */
const WATER_REFLECT_DISTORT = '0.028';

/**
 * Declarations for the high/ultra water shader: the ripple field, returned as
 * the slope of the surface in world xz. Analytic, so the ripples move in place
 * instead of sliding a texture along.
 */
const WATER_MIRROR_UNIFORMS = `
uniform sampler2D uReflTex;
uniform mat4 uReflMatrix;
uniform float uReflOn;
`;
/** High: the sky's three colours, painted on the dome and reflected here */
const WATER_SKY_UNIFORMS = `
uniform vec3 uSkyZenith;
uniform vec3 uSkyMid;
uniform vec3 uSkyHorizon;
`;
/** the water depth image and the world position it is read at (medium, high, ultra) */
const WATER_DEPTH_DECLS = `
uniform sampler2D uLakeDepthTex;
uniform float uLakeDepthSpan;
varying vec3 vWaterWorld;
`;
/**
 * Colour and clarity follow the water depth: pale green and clear over the
 * shallows, deep blue and dense in the middle, melting into nothing at the
 * shore (the foam lives there). One texture read.
 */
const WATER_DEPTH_SNIPPET = `
	{
		float wDepth = texture2D(uLakeDepthTex, (vWaterWorld.xz + uLakeDepthSpan) / (2.0 * uLakeDepthSpan)).r * 8.0;
		float wDeepK = smoothstep(0.1, 4.5, wDepth);
		float wThaw = 1.0 - smoothstep(0.0, 0.6, uFreeze);
		// green-tinted glass over the shallows, a dark blue-green deep
		vec3 wCol = mix(vec3(0.22, 0.42, 0.36), vec3(0.02, 0.10, 0.16), wDeepK);
		diffuseColor.rgb = mix(diffuseColor.rgb, wCol, mix(0.5, 0.92, wDeepK) * wThaw);
		// clear over the shallows (the light bed shows: wadeable), closing over the deep — the
		// water does the darkening, so how far down the bed is reads from how much of it shows
		float wAlpha = mix(0.22, 1.3, wDeepK * wDeepK * (3.0 - 2.0 * wDeepK)) * smoothstep(0.0, 0.25, wDepth);
		diffuseColor.a *= mix(1.0, wAlpha, wThaw);
	}`;
const WATER_RIPPLE_DECLS = `
uniform float uWaterTime;
float wHash(vec2 p) {
	p = fract(p * vec2(123.34, 456.21));
	p += dot(p, p + 45.32);
	return fract(p.x * p.y);
}
// smooth value noise: (value, d/dx, d/dy) — quintic, so the slope has no cell seams
vec3 wNoiseD(vec2 p) {
	vec2 i = floor(p);
	vec2 f = fract(p);
	vec2 u = f * f * f * (f * (f * 6.0 - 15.0) + 10.0);
	vec2 du = 30.0 * f * f * (f * (f - 2.0) + 1.0);
	float a = wHash(i);
	float b = wHash(i + vec2(1.0, 0.0));
	float c = wHash(i + vec2(0.0, 1.0));
	float d = wHash(i + vec2(1.0, 1.0));
	float k1 = b - a;
	float k2 = c - a;
	float k4 = a - b - c + d;
	return vec3(a + k1 * u.x + k2 * u.y + k4 * u.x * u.y, du * vec2(k1 + k4 * u.y, k2 + k4 * u.x));
}
// Surface slope in world xz: three noise octaves, each turned to its own angle
// and drifting its own way, over a slowly wandering warp — no axis, no lattice.
vec2 waterWaveGrad(vec2 p, float t) {
	vec2 warp = vec2(wNoiseD(p * 0.045 + vec2(t * 0.020, 0.0)).x, wNoiseD(p * 0.045 + vec2(-7.3, t * 0.017)).x) - 0.5;
	// finer ripples: everything below runs on a scaled plane (and a matching
	// clock, so the world-space drift speed stays what it was)
	p = (p + warp * 4.5) * ${WATER_WAVE_SCALE};
	t *= ${WATER_WAVE_SCALE};
	mat2 r1 = mat2(0.814, 0.581, -0.581, 0.814);
	mat2 r2 = mat2(-0.323, 0.946, -0.946, -0.323);
	mat2 r3 = mat2(-0.904, 0.427, -0.427, -0.904);
	vec2 g = vec2(0.0);
	g += (wNoiseD(r1 * p * 0.22 + vec2(t * 0.10, t * 0.06)).yz * r1) * 0.22 * 0.35;
	g += (wNoiseD(r2 * p * 0.50 + vec2(-t * 0.16, t * 0.11)).yz * r2) * 0.50 * 0.20;
	g += (wNoiseD(r3 * p * 1.10 + vec2(t * 0.24, -t * 0.19)).yz * r3) * 1.10 * 0.09;
	// slope is set by taste, not by the chain rule: finer waves, a touch flatter
	return g * ${WATER_WAVE_SLOPE};
}
`;
const OUTER_PAST_BOARD = MOUNTAIN_PEAK_END;

/**
 * Former outer extent — used only to keep the same segment budget after the
 * world was shortened, so those verts go into the mountain climb instead.
 */
const OUTER_PAST_BOARD_BUDGET = 780;

/**
 * A clump of reeds, standing on its origin: blades leaning out every way at their own
 * height, a few straight stems with a brown cattail head. Vertex colours: the blades
 * pale at the tip (the instance colour greens them), the heads brown.
 */
function makeReedClumpGeometry(): BufferGeometry {
    const rng = mulberry32(77);
    const parts: BufferGeometry[] = [];
    const paint = (geo: BufferGeometry, base: Color, tip: Color, h: number) => {
        const pos = geo.getAttribute('position');
        const col = new Float32Array(pos.count * 3);
        const c = new Color();
        for (let i = 0; i < pos.count; i++) {
            c.copy(base).lerp(tip, Math.min(1, Math.max(0, pos.getY(i) / h)));
            col.set([c.r, c.g, c.b], i * 3);
        }
        geo.setAttribute('color', new BufferAttribute(col, 3));
        return geo;
    };
    const bladeBase = new Color(0.72, 0.78, 0.66);
    const bladeTip = new Color(1.25, 1.2, 0.95);
    for (let i = 0; i < 9; i++) {
        const h = 1.3 + rng() * 1.4;
        const blade = new ConeGeometry(0.035 + rng() * 0.02, h, 3, 2);
        blade.translate(0, h / 2, 0);
        blade.rotateX((0.08 + rng() * 0.32) * (rng() < 0.5 ? -1 : 1));
        blade.rotateZ((rng() - 0.5) * 0.5);
        blade.rotateY(rng() * Math.PI * 2);
        blade.translate((rng() - 0.5) * 0.35, 0, (rng() - 0.5) * 0.35);
        parts.push(paint(blade.toNonIndexed(), bladeBase, bladeTip, h));
    }
    const headCol = new Color(0.95, 0.55, 0.62);
    for (let i = 0; i < 2; i++) {
        const h = 2.0 + rng() * 0.6;
        const lean = (rng() - 0.5) * 0.12;
        const ox = (rng() - 0.5) * 0.25;
        const oz = (rng() - 0.5) * 0.25;
        const stem = new CylinderGeometry(0.018, 0.025, h, 3);
        stem.translate(0, h / 2, 0);
        const head = new CylinderGeometry(0.075, 0.075, 0.38, 6);
        head.translate(0, h - 0.32, 0);
        for (const g of [stem, head]) {
            g.rotateZ(lean);
            g.translate(ox, 0, oz);
        }
        parts.push(paint(stem.toNonIndexed(), bladeBase, bladeTip, h));
        parts.push(paint(head.toNonIndexed(), headCol, headCol, 1));
    }
    return mergeGeometries(parts)!;
}

const PAD_DARK = new Color(0x2c5424);
const PAD_LIGHT = new Color(0x4c7c34);
const PAD_OLD = new Color(0x7a6a2c);
/** a lily pad's green: dark to fresh, now and then yellowing (`t`, `age` 0..1) */
function padColor(out: Color, t: number, age: number): Color {
    out.copy(PAD_DARK).lerp(PAD_LIGHT, t);
    if (age > 0.85) out.lerp(PAD_OLD, (age - 0.85) / 0.15 * 0.6);
    return out;
}

/** a lily pad: a flat round leaf with its notch, lying on the water */
function makeLilyPadGeometry(): BufferGeometry {
    const notch = 0.55;
    const geo = new CircleGeometry(0.6, 16, notch / 2, Math.PI * 2 - notch);
    geo.rotateX(-Math.PI / 2);
    return geo;
}

/** value noise for the ragged edge of a hole melted in the ice (water shader) */
const THAW_NOISE_GLSL = `
float thawHash(vec2 p) {
	p = fract(p * vec2(213.71, 517.33));
	p += dot(p, p + 31.7);
	return fract(p.x * p.y);
}
float thawNoise(vec2 p) {
	vec2 i = floor(p);
	vec2 f = fract(p);
	vec2 u = f * f * (3.0 - 2.0 * f);
	return mix(mix(thawHash(i), thawHash(i + vec2(1.0, 0.0)), u.x), mix(thawHash(i + vec2(0.0, 1.0)), thawHash(i + vec2(1.0, 1.0)), u.x), u.y);
}
`;

function outerWorldSize(halfW: number, halfH: number, scale: number): number {
    return 2 * (Math.max(halfW, halfH) + OUTER_PAST_BOARD * scale);
}

/** World size as if the old long skirt still existed — drives SEGS only. */
function outerWorldBudgetSize(halfW: number, halfH: number, scale: number): number {
    return 2 * (Math.max(halfW, halfH) + OUTER_PAST_BOARD_BUDGET * scale);
}

/**
 * Distance past the board used for the mountain ring / crest cull.
 * Not a circle around the origin — it's hypot of how far past each board edge
 * (rounded rectangle → nearly circular outside the corners). Same base metric
 * as {@link Scenery}'s terrainHeight (without the noise wobble).
 */
function pastBoard(halfW: number, halfH: number, x: number, z: number): number {
    const ox = Math.max(0, Math.abs(x) - halfW);
    const oz = Math.max(0, Math.abs(z) - halfH);
    return detHypot(ox, oz);
}

const FOREST_SECTORS = 8;

function forestSector(x: number, z: number): number {
    return Math.floor((Math.atan2(z, x) / (Math.PI * 2) + 1) * FOREST_SECTORS) % FOREST_SECTORS;
}

/** the land round the board without its textures (see paintBareLand) */
const BARE_LAND = { grass: new Color(0x3f4f26), dryGrass: new Color(0x5a5c33), wood: new Color(0x18240f), rock: new Color(0x77706a), snow: new Color(0xe9eef2) };

/** the standing grass: how far past the board, blades per square unit, blade size (fewer blades: bigger ones) */
interface Lawn {
    band: number;
    density: number;
    size: number;
    /** × how far from the camera the blades reach; segments: bends per blade */
    reach: number;
    segments: number;
    /** share of the grass left between the patches (default PATCHES.between) */
    between?: number;
}
const LAWN: Partial<Record<SceneryQuality, Lawn>> = {
    ultra: { band: 170, density: 9, size: 1.2, reach: 1, segments: 3 },
    high: { band: 90, density: 8, size: 1.3, reach: 1, segments: 2 },
};

/** after the ground (GROUND_ORDER), before the overlays on it (1) */
const SKY_LAST_ORDER = 0.7;

/**
 * The same sampler, not worked out again for a point asked for lately: the lawn's mask, its slope
 * and shore tests all land on one grid, each point up to nine times. Exact: only the very same
 * coordinates count as the same point.
 */
function rememberRecent(sample: HeightSampler): HeightSampler {
    const SIDE = 256;
    const xs = new Float64Array(SIDE * SIDE).fill(NaN);
    const zs = new Float64Array(SIDE * SIDE);
    const heights = new Float64Array(SIDE * SIDE);
    return (x, z) => {
        const slot = ((z * 2) & (SIDE - 1)) * SIDE + ((x * 2) & (SIDE - 1));
        if (xs[slot] !== x || zs[slot] !== z) {
            heights[slot] = sample(x, z);
            xs[slot] = x;
            zs[slot] = z;
        }
        return heights[slot]!;
    };
}
/**
 * Everything around and above the battlefield, generated in code: sky dome,
 * sun glow, the outer world (ground, trees), horizon clouds, forest fog, rain/snow.
 */
export class Scenery {
    readonly group = new Group();

    /** settles once the outer meadow has its detailed material (see BattleMap.groundReady) */
    meadowReady: Promise<void> = Promise.resolve();
    /** dome + sun glow follow the camera so the horizon never hits the far plane */
    private readonly skyGroup = new Group();
    private readonly clouds: { mesh: Mesh; speed: number; base?: number; life?: CloudLife }[] = [];
    /** which volumetric cloud re-checks the ground under it this frame (round robin) */
    private cloudFloorTick = 0;
    /** wisps clinging to the snowy summits — they sway in place, never leave */
    private readonly peakClouds: { mesh: Mesh; baseX: number; phase: number; speed: number }[] = [];
    /** low fog cards drifting between the forest trees */
    private readonly fogCards: FogCard[] = [];
    /** which fog card is re-draped this frame (one in FOG_DRAPE_EVERY per frame) */
    private fogDrapeTick = 0;
    private forestFogMaterial: MeshBasicMaterial | null = null;
    /** ultra: cloud banks lying on the mountain shelves (see createMountainMist) */
    private readonly mistBanks: FogCard[] = [];
    private mountainMistMaterial: MeshBasicMaterial | null = null;
    /** ultra: snow blown off the tallest crests (see createSnowPlumes) */
    private readonly snowPlumes: {
        crest: Vector3;
        /** the cap sits a little toward the board, in front of the summit */
        center: Vector3;
        length: number;
        phase: number;
        /** the banner streaming off the crest downwind */
        puffs: { sprite: Sprite; material: SpriteMaterial; offset: number; size: number }[];
        /** the cloud wrapped round the summit; more of it shows the worse the weather */
        cap: { sprite: Sprite; material: SpriteMaterial; angle: number; radius: number; height: number; spin: number; size: number; rank: number }[];
        /** ultra: the cap as volumetric clouds resting on the summit, at their full size */
        volCap: { mesh: Mesh; full: Vector3 }[];
    }[] = [];
    /** ultra: the mountain cloud banks as volumetric clouds (see createMountainMist) */
    private readonly volBanks: { mesh: Mesh; baseX: number; phase: number; speed: number; base: number }[] = [];
    /** the two alms (flat mountain meadows) this match's seed found; empty on a static map */
    /** the outer ring's scale (OUTER_SCALE on the procedural world, 1 on a static map) */
    private readonly os: number;
    /** how far past the board the outer world reaches (MOUNTAIN_PEAK_END × os) */
    private readonly reach: number;
    /** how far past the board the outer world reaches — the camera's bounds */
    /** benchmark breakdown only (mechiliBenchmark({ breakdown: true })): the outer ground mesh */
    benchOuterGround(): Mesh | null {
        return this.outerGroundMesh;
    }

    /** benchmark breakdown only: water, sky / summit clouds, forest fog and mist cards */
    benchWaterAndSky(): Object3D[] {
        return [
            ...(this.waterMesh ? [this.waterMesh] : []),
            ...this.clouds.map((c) => c.mesh),
            ...this.peakClouds.map((c) => c.mesh),
            ...this.fogCards.map((c) => c.mesh),
            ...this.mistBanks.map((c) => c.mesh),
        ];
    }

    get outerReach(): number {
        return this.reach;
    }
    /** where the super mountain stands (null on a static map) */
    private superPeak: { x: number; z: number; add: number } | null = null;
    private readonly almSites: { x: number; z: number; y: number; ux: number; uz: number }[] = [];
    private time = 0;
    private readonly cloudBoundsX: number;
    /** Square outer-ground size (world units) — mountain ring plus a short skirt. */
    private readonly worldSize: number;
    /** the 'islands' terrain's sea world (open sea, islands, far mainland — see seaWorld.ts); else null */
    private seaWorld: SeaWorld | null = null;
    /** at sea ('islands' terrain): the water runs out to the horizon */
    private get sea(): boolean {
        return this.seaWorld !== null;
    }
    private readonly map: BattleMap;
    private weather: Weather | null = null;
    /** far-card contact shadows (sun-aligned); built when billboards are placed */
    private readonly treeShadows = new BillboardTreeShadows(this.group);
    private sunLight: DirectionalLight | null = null;
    private hemiLight: HemisphereLight | null = null;
    /** Outer meadow/mountain ground — used by the mountain editor. */
    private outerGroundMesh: Mesh | null = null;
    /** Hand-placed trees/bushes from the landscape editor / bake. */
    private authoredPlants: AuthoredPlant[] = [];
    private plantClears: PlantClearDisk[] = [];
    private readonly authoredMeshes = new Map<VegetationKind, InstancedMesh>();
    private readonly plantDummy = new Object3D();
    /**
     * Per InstancedMesh: last ground Y used when seating decorations, so we can
     * preserve trunk/canopy lifts across landscape sculpt updates.
     */
    private readonly instanceGroundY = new WeakMap<InstancedMesh, Float32Array>();
    private readonly reseatMat = new Matrix4();
    private readonly reseatPos = new Vector3();
    private readonly reseatQuat = new Quaternion();
    private readonly reseatScale = new Vector3();
    /** plants under water now (painted water, a moat): shrunk away, with the scale that brings them back */
    private readonly drownedPlants = new Map<InstancedMesh, Map<number, Vector3>>();

    private waterTexture: CanvasTexture | null = null;
    private waterMaterial: MeshStandardMaterial | MeshLambertMaterial | null = null;
    private waterFreezeUniform: { value: number } | null = null;
    /** the ice this battle changed, per board tile: R = a hole melted in the winter's ice, G = frost froze it over */
    private readonly thawUniform: { value: DataTexture } = { value: new DataTexture(new Uint8Array(2), 1, 1, RGFormat, UnsignedByteType) };
    /** the board's tiles in world space: x0, z0, width, depth (0 wide = no holes) */
    private readonly thawRectUniform = { value: new Vector4(0, 0, 0, 0) };
    /** the sim's iceRevision last drawn (-1 = no battle ice drawn) */
    private thawShown = -1;
    /** drives the ripple normals of the ultra water (seconds) */
    private waterTimeUniform: { value: number } | null = null;
    private waterMesh: Mesh | null = null;
    /** low: the one-colour water; its colour eases toward ice with the snow */
    private flatWaterMaterial: MeshLambertMaterial | null = null;
    /** gloss of the unfrozen surface (ultra is tighter, so the sun path sparkles) */
    private waterRoughness = 0.18;
    /**
     * Ultra: how deep the water is (world xz -> depth below the water table, 0..8
     * in 8 bits) over the lake area — read by the water shader for colour and
     * shore transparency. Built lazily, rebuilt (throttled) when the ground moves.
     */
    private readonly lakeDepthTexUniform: { value: DataTexture | null } = { value: null };
    private readonly lakeDepthSpanUniform = { value: 1 };
    private lakeDepthDirty = true;
    /** the water shader reads the depth image (high and ultra) */
    private lakeDepthUsed = false;
    /** the dome's three colours, as the high water's sky reflection reads them */
    private readonly waterSky = {
        zenith: { value: new Color() },
        mid: { value: new Color() },
        horizon: { value: new Color() },
    };
    private lakeDepthBuiltAt = 0;
    private reeds: InstancedMesh | null = null;
    /** reeds, lily pads and their blossoms in the board's own water (painted, moats) — rebuilt when it changes */
    private boardReeds: InstancedMesh | null = null;
    private boardReedBase: Color[] = [];
    private boardPads: InstancedMesh | null = null;
    private boardBlossoms: InstancedMesh | null = null;
    /** high, ultra: fish in the board's water and the lakes round it */
    private fish: LakeFish | null = null;
    /** the water changed: the fish go back into it (at most once a second) */
    private fishDirty = true;
    private fishSpawnedAt = -Infinity;
    private reedBaseColors: Color[] = [];
    private reedSnowApplied = -1;
    /** lily pads and blossoms on the lakes — they fade out as the water freezes */
    private lakeSurfacePlants: InstancedMesh[] = [];
    /** ultra lake-bed layers on (1) / off (0) — the Shift+9 A/B switch */
    private readonly lakeBedUniform = { value: 1 };
    /** seconds, for the lapping foam on the ultra lake shores */
    private readonly lakeTimeUniform = { value: 0 };
    /** the unfrozen surface opacity of this tier (ice fades toward opaque) */
    private waterOpacity = 0.86;
    /** ultra only: the mirrored view the lake surface shows */
    private waterReflection: WaterReflection | null = null;
    /** boxes around the wet ground, for "is a lake on screen" — null = not sampled yet */
    private lakeBoxes: Box3[] | null = null;
    /** drives the outer meadow's weather-driven snow blend (see `applyMeadowTexture`) */
    private outerGroundSnowUniform: { value: number } | null = null;
    /** 1 = alpine cap on, 0 = summer — peaks go to bare rock */
    private readonly outerGroundAlpineUniform: { value: number } = { value: 1 };
    private alpineCapTarget = 1;
    /** 0 = lush grass, ~0.72 = summer-dry straw (shared `summerDryUniform`) */
    private summerDryTarget = 0;

    /** wildflower materials (meadow clumps + lake blossoms) — opacity-boosted in spring */
    private readonly flowerMaterials: MeshStandardMaterial[] = [];
    /** target opacity for wildflower / lily blossom materials (lerped in update) */
    private flowerOpacityTarget = 1;
    /** fallen-leaf litter on the meadow — built once, opacity eased in autumn */
    private leafLitter: InstancedMesh | null = null;
    private litterOpacityTarget = 0;

    /**
     * Hammer crush: original instance matrices so trees/bushes can stand back
     * up when the battle phase ends.
     */
    private readonly crushRestore: {
        mesh: InstancedMesh;
        index: number;
        matrix: Matrix4;
    }[] = [];
    /** crushRestore's instances by mesh, to look them up without walking the list */
    private readonly crushedIndices = new Map<InstancedMesh, Set<number>>();

    // weather hooks, wired up by the create* builders below
    private repaintSky!: (zenith: string, mid: string, horizon: string) => void;
    private sunGlow!: Sprite;
    /** what stands on the horizon of a landscape (see backdrop.ts) */
    private backdrop: Mesh | null = null;
    private readonly sunSide = { value: new Vector3(0, 1, 0) };
    private cloudMaterial!: MeshBasicMaterial;
    private volumetricCloudMaterial: VolumetricCloudMaterial | null = null;
    /** the unit box every volumetric cloud is drawn in */
    private readonly volumetricBox = new BoxGeometry(1, 1, 1);
    private cloudTexture!: CanvasTexture;

    /** outer-world height: meadow band with soft relief, then slopes into a mountain ring */
    private readonly terrainHeight: (x: number, z: number) => number;
    /** 0..1 — how much a spot belongs to a lake basin (drives depth + beaches) */
    private readonly lakeAt: (x: number, z: number) => number;
    /** shared value noise for height + vertex color variation */
    private readonly noise: (x: number, z: number) => number;

    /** false with the 'low' scenery pref: flat green world, no decoration */
    private readonly quality: SceneryQuality = prefs().scenery;
    private readonly detailed = sceneryDetailed(this.quality);
    private readonly density = sceneryDensity(this.quality);
    /** scenery RNG seed — ultra mountain overhang sites stay stable */
    private readonly seed: number;
    /** the static map this world shows, or null for the procedural terrain */
    private readonly landscape: LandscapeData | null;
    /**
     * Ground height (board + outer) as the decorations were placed on it —
     * a sculpt later moves them by how much the ground under them changed.
     */
    private buildGround: HeightSampler = () => 0;
    /** bumps whenever authored plant meshes are rebuilt — an older, still-loading rebuild then gives up */
    private authoredRebuildGen = 0;

    private readonly look: BiomeLook;
    /** marsh only: the shallow pools near the board */
    private pools: Pool[] = [];

    constructor(map: BattleMap, seed = 20260709, landscape: LandscapeData | null = null, biome?: Biome) {
        // a static map brings its own world
        this.look = biomeLook(landscape ? undefined : biome);
        summerDryUniform.value = this.look.dryFloor;
        const rng = mulberry32(seed);
        this.seed = seed;
        this.landscape = landscape;
        this.map = map;
        // the procedural ring is scaled as a whole; a static map keeps its authored reach
        this.os = landscape ? 1 : OUTER_SCALE;
        // at sea the outer ground reaches much further: the islands lie far out
        const seaShape = !landscape && isSeaShape(map.shape);
        this.reach = (seaShape ? SEA_REACH : MOUNTAIN_PEAK_END) * this.os;
        const S = this.os;
        this.worldSize = seaShape ? 2 * (Math.max(map.halfW, map.halfH) + this.reach) : outerWorldSize(map.halfW, map.halfH, S);
        this.cloudBoundsX = map.halfW + this.reach;

        // the match seed picks this match's mountains and lakes (heights are gameplay-visible, so
        // every peer gets the same range from the same seed)
        const noise = makeValueNoise(31337 ^ seed);
        this.noise = noise;
        // Lakes are placed, not thresholded out of noise, so their size and shape are under control.
        // The seed picks one of four layouts (same on every peer):
        //   one very big lake (with maybe a pond) · one big and two small · two medium and a small ·
        //   three or four small.
        // A lake is one to three overlapping lobes (bays, a waist, a long arm), and its shore is
        // wobbled with noise, so no two are round. Every lake keeps clear of the horde's spawn band
        // (LAKE_CLEAR_OUT): the forest waves camp and march in dry, whatever the layout. Near the
        // mountains the ground around a lake sinks into a valley (see lakeValleyAt), so the basin
        // sits in the landscape instead of being cut into a slope.
        const lakeRng = mulberry32((seed ^ 0x1a4e5b) >>> 0);
        const lakeSites: { x: number; z: number; r: number; phase: number }[] = [];
        // the islands: the sea all round instead of meadow, lakes and the mountain ring
        const seaRelief = map.reliefSampler();
        if (seaShape) this.seaWorld = new SeaWorld(seed, noise, seaRelief, WATER_LEVEL_Y);
        const sea = this.seaWorld;
        if (!sea) {
            const radii: number[] = [];
            const layout = lakeRng();
            const big = (lo: number, hi: number) => radii.push((lo + lakeRng() * (hi - lo)) * S);
            if (this.look.lakes === 'ponds') {
                for (const r of pondRadii(lakeRng)) radii.push(r * S);
            } else if (layout < 0.25) {
                big(95, 125);
                if (lakeRng() < 0.5) big(22, 34);
            } else if (layout < 0.55) {
                big(70, 90);
                big(24, 40);
                big(24, 40);
            } else if (layout < 0.8) {
                big(45, 62);
                big(45, 62);
                big(24, 38);
            } else {
                const n = 3 + Math.floor(lakeRng() * 2);
                for (let i = 0; i < n; i++) big(28, 46);
            }
            const placed: { x: number; z: number; reach: number }[] = [];
            const gap = this.look.lakes === 'ponds' ? 6 * S : 25 * S;
            for (const r of this.look.lakes === 'none' ? [] : radii) {
                // the lobes: the main one, and on bigger lakes up to two more set off to a side
                const lobes: { dx: number; dz: number; r: number }[] = [{ dx: 0, dz: 0, r }];
                const extra = r > 50 * S ? Math.floor(lakeRng() * 3) : lakeRng() < 0.45 ? 1 : 0;
                for (let k = 0; k < extra; k++) {
                    const a = lakeRng() * Math.PI * 2;
                    const off = r * (0.55 + lakeRng() * 0.4);
                    lobes.push({ dx: Math.cos(a) * off, dz: Math.sin(a) * off, r: r * (0.45 + lakeRng() * 0.35) });
                }
                // how far the lake can reach from its centre (the shore wobble adds up to ~35%)
                let reach = 0;
                for (const l of lobes) reach = Math.max(reach, Math.sqrt(l.dx * l.dx + l.dz * l.dz) + l.r * 1.35);
                for (let attempt = 0; attempt < 300; attempt++) {
                    const x = (lakeRng() * 2 - 1) * (map.halfW + LAKE_CLEAR_OUT + reach + 60 * S);
                    const z = (lakeRng() * 2 - 1) * (map.halfH + LAKE_CLEAR_OUT + reach + 60 * S);
                    // every lobe clear of the horde band, and not up in the range
                    let ok = true;
                    for (let li = 0; li < lobes.length && ok; li++) {
                        const l = lobes[li]!;
                        const lx = x + l.dx;
                        const lz = z + l.dz;
                        const dOut = Math.max(Math.abs(lx) - map.halfW, Math.abs(lz) - map.halfH, 0);
                        // its near shore past the band, but not far past it (the valley in front of
                        // the range, not up in it)
                        const near = dOut - l.r * 1.35;
                        if (near < LAKE_CLEAR_OUT) ok = false;
                        // (the main lobe sets where the lake lies; its arms may reach further out)
                        if (li === 0 && near > LAKE_CLEAR_OUT + 60 * S) ok = false;
                    }
                    if (!ok) continue;
                    // (sqrt, not hypot: this height is gameplay-visible and must match on every machine)
                    if (placed.some((o) => Math.sqrt((o.x - x) * (o.x - x) + (o.z - z) * (o.z - z)) - o.reach - reach < gap)) continue;
                    placed.push({ x, z, reach });
                    const phase = lakeRng() * 100;
                    for (const l of lobes) lakeSites.push({ x: x + l.dx, z: z + l.dz, r: l.r, phase });
                    break;
                }
            }
        }
        /** u: 1 at a lobe's centre, 0 on its (wobbled) shore, negative outside — the largest of all lobes */
        const lakeU = (x: number, z: number, reachMul: number): number => {
            let best = -Infinity;
            for (const site of lakeSites) {
                const dx = x - site.x;
                const dz = z - site.z;
                const reach = site.r * reachMul;
                if (dx * dx + dz * dz >= reach * reach) continue;
                // a strong, slow wobble: coves and points along the shore
                const wobble = 1 + (noise(x / 34 + site.phase, z / 34 + site.phase * 0.7) - 0.5) * 0.7;
                best = Math.max(best, 1 - Math.sqrt(dx * dx + dz * dz) / (site.r * wobble));
            }
            return best;
        };
        this.lakeAt = (x, z) => {
            const u = lakeU(x, z, 1.4);
            return u === -Infinity ? 0 : smooth01(u / 0.3);
        };
        /** 0..1 how far the ground around a lake sinks into its valley (out to ~2× its radius) */
        const lakeValleyAt = (x: number, z: number): number => {
            const u = lakeU(x, z, 2.2);
            return u === -Infinity ? 0 : smooth01((u + 1.1) / 1.2);
        };
        const baseHeight: HeightSampler = (x, z) => {
            // keep the playable AABB flat — field mesh owns that surface
            if (Math.abs(x) <= map.halfW && Math.abs(z) <= map.halfH) return 0;
            if (sea) {
                // the islands' relief goes on past the board (the floor sinks on to the deep): what
                // it adds to the board's edge, under which the world height samples the board
                const cx = Math.max(-map.halfW, Math.min(map.halfW, x));
                const cz = Math.max(-map.halfH, Math.min(map.halfH, z));
                return sea.groundAt(x, z) - seaRelief(cx, cz);
            }

            // rounded distance past the board + mild noise (not a square cliff line)
            const ox = Math.max(0, Math.abs(x) - map.halfW);
            const oz = Math.max(0, Math.abs(z) - map.halfH);
            // (nominal distance: the whole profile below is laid out for OUTER_SCALE 1)
            let d = detHypot(ox, oz) / S;
            d += (noise(x / 95 + 2.4, z / 95 + 6.1) - 0.5) * 28;
            d += (noise(x / 40 + 9.0, z / 40 + 1.7) - 0.5) * 12;
            d = biomeDistance(this.look, Math.max(0, d), ox, oz);

            // ~6 tiles stay nearly flat; then hills ease in (some spots earlier
            // via the noise on d, but never the old "wall at 5 tiles")
            const nearFlat = 24; // CELL=4 → 6 tiles
            const ramp = 90;
            const edgeIn = detPow01(smooth01((d - nearFlat) / ramp), POW_1_45);

            const hN =
                noise(x / 110 + 1.2, z / 110 + 4.8) * 0.5 +
                noise(x / 48 + 22.1, z / 48 + 9.3) * 0.32 +
                noise(x / 22 + 8.8, z / 22 + 55.5) * 0.18;
            const knoll = detPow01(Math.max(0, hN - 0.45) / 0.55, POW_1_3);
            // Ascend to the crest, then hold — outer verts stay at peak height
            // (no drop to y=0, which read as a fake vertical outer wall).
            const dClimb = Math.min(d, MOUNTAIN_PEAK_END);

            const rise = smooth01((dClimb - MOUNTAIN_RISE_START) / MOUNTAIN_RISE_SPAN);
            const n =
                noise(x / 170 + 3.7, z / 170 + 8.1) * 0.55 +
                noise(x / 62 + 51.2, z / 62 + 17.9) * 0.3 +
                noise(x / 24 + 9.4, z / 24 + 63.7) * 0.15;
            const ridge = detPow01(Math.max(0, n - 0.32) / 0.68, POW_1_35);
            // Ridged noise: 1 - |2n - 1| peaks along the noise's mid contour, giving a crest line
            // instead of a lump. The |.| is rounded with a sqrt so the tip is a ridge the coarser
            // meshes (low/medium) can hold, not a one-triangle spike. Only patches of the range get
            // it (~a third); the rest keeps the softer shape. Plain arithmetic — this height is
            // gameplay-visible (worldHeightAt), so it must be identical on every machine.
            const crestN =
                noise(x / 96 + 40.3, z / 96 + 12.9) * 0.62 + noise(x / 41 + 7.7, z / 41 + 33.1) * 0.38;
            const crestT = crestN * 2 - 1;
            const crestLine = 1 - (Math.sqrt(crestT * crestT + 0.04) - 0.2) / 0.8;
            const sharp = crestLine * crestLine;
            const sharpZone = smooth01((noise(x / 230 + 63.1, z / 230 + 18.4) - 0.56) / 0.12);
            // a few hero peaks: a slow noise picks where the range towers over its neighbours
            const hero = smooth01((noise(x / 260 + 5.5, z / 260 + 91.2) - 0.6) / 0.14);
            // The valley is ringed by real mountains: where the noise says "gap" (ridge = 0) the
            // range still stands at ~40% of its height instead of sinking to the foothills.
            const massif = 0.4 + 0.6 * ridge;
            const rawMountain = rise * (55 + 217 * massif * (0.72 + 0.43 * sharp * sharpZone) + 65 * hero * ridge);
            const mountain = biomeMountain(this.look, rawMountain);
            // Foothills die as the high range takes over — don't resume a
            // second meadow behind the mountain ring.
            const foothill = 1 - smooth01((dClimb - 400) / 280);
            const rolling = (1.2 + 18 * hN + 14 * knoll) * edgeIn * foothill * this.look.relief.rolling;
            const base = rolling + mountain;
            // Surface wrinkles on the original big shapes — stronger the higher
            // you climb, not extra summits. ~15wu / ~8wu so the mesh can hold them.
            const climb = smooth01((base - 12) / 90);
            const wrinkles =
                (noise(x / 22 + 14.2, z / 22 + 3.6) - 0.5) * 6 * climb +
                (noise(x / 12 + 27.1, z / 12 + 41.8) - 0.5) * 2.2 * climb;

            // lakes win over everything: where the basin noise runs high the
            // ground is pressed to -7, well below the water table at -1.1
            const lake = this.lakeAt(x, z);
            const depth = -7 * smooth01((dClimb - 25) / 45);
            // around a lake the ground sinks into a valley (most of the way down near the shore)
            const valley = lakeValleyAt(x, z);
            return (base + wrinkles) * (1 - 0.8 * valley) * (1 - lake) + depth * lake;
        };
        // The one super mountain: a massif standing on the far side of the valley, well above the
        // rest of the range (which stays as it is). It is added on top of the ordinary height, so
        // the seed only decides where it stands: on the highest ground it finds there, off any lake.
        // Only this peak wears the big summit cloud (see createSnowPlumes).
        if (!landscape && !sea && this.look.relief.peaks) {
            const superRng = mulberry32((seed ^ 0x77ab13) >>> 0);
            let bestH = -Infinity;
            for (let i = 0; i < 400; i++) {
                const x = (superRng() * 2 - 1) * (map.halfW + 120 * S);
                const z = -(map.halfH + (240 + superRng() * 140) * S);
                if (this.lakeAt(x, z) > 0.01) continue;
                const h = baseHeight(x, z);
                if (h > bestH) {
                    bestH = h;
                    this.superPeak = { x, z, add: 0 };
                }
            }
            // lift the summit to a fixed height a little above the range's own maximum (~370),
            // whatever the ground under it is, and never less than a real rise
            if (this.superPeak) this.superPeak.add = Math.max(SUPER_MIN_ADD, SUPER_TOP - bestH);
        }
        const superPeak = this.superPeak;
        const SUPER_RADIUS = SUPER_RADIUS_NOMINAL * S;
        const rawHeight: HeightSampler = (x, z) => {
            let h = baseHeight(x, z);
            if (superPeak) {
                const dx = x - superPeak.x;
                const dz = z - superPeak.z;
                const w = 1 - Math.sqrt(dx * dx + dz * dz) / SUPER_RADIUS;
                if (w > 0) {
                    // a cusp-tipped cone (w^1.5 from sqrt, so it is exact everywhere), roughened by
                    // a crest noise so it is craggy and not a funnel
                    const crag = 0.92 + 0.16 * noise(x / 34 + 3.3, z / 34 + 8.1);
                    h += superPeak.add * w * Math.sqrt(w) * crag;
                }
            }
            return h;
        };
        // Two alms: broad level meadows high on the range, where a few trees stand. Where they
        // sit comes from the match seed (same for every peer), and each is a flat disc pressed
        // into the mountainside at the height it was found — cut into the slope like a real bench.
        if (!landscape && !sea) {
            const almRng = mulberry32((seed ^ 0x5a17c3) >>> 0);
            const found: { x: number; z: number; y: number; score: number }[] = [];
            for (let i = 0; i < 900; i++) {
                const x = (almRng() * 2 - 1) * (map.halfW + 420 * S);
                const z = (almRng() * 2 - 1) * (map.halfH + 420 * S);
                const dOut = pastBoard(map.halfW, map.halfH, x, z);
                if (dOut < 180 * S || dOut > 400 * S || this.lakeAt(x, z) > 0.02) continue;
                if (superPeak && (x - superPeak.x) ** 2 + (z - superPeak.z) ** 2 < (SUPER_RADIUS + 60 * S) ** 2) continue;
                const y = rawHeight(x, z);
                // half of the range's height, on ground that is not already a cliff
                const grade =
                    Math.max(
                        Math.abs(rawHeight(x + 30, z) - y),
                        Math.abs(rawHeight(x - 30, z) - y),
                        Math.abs(rawHeight(x, z + 30) - y),
                        Math.abs(rawHeight(x, z - 30) - y),
                    ) / 30;
                found.push({ x, z, y, score: grade * 90 });
            }
            // each alm has its own height: one high (0.4–0.5 of the range's peak, 0.5 is the most),
            // one lower (0.28–0.38)
            const fractions = [0.4 + almRng() * 0.1, 0.28 + almRng() * 0.1];
            if (almRng() < 0.5) fractions.reverse();
            for (const fraction of fractions) {
                const want = fraction * ALM_PEAK;
                let best: (typeof found)[number] | null = null;
                let bestScore = Infinity;
                for (const f of found) {
                    if (!this.almSites.every((o) => (o.x - f.x) ** 2 + (o.z - f.z) ** 2 > (260 * S) ** 2)) continue;
                    const sc = f.score + Math.abs(f.y - want);
                    if (sc < bestScore) {
                        bestScore = sc;
                        best = f;
                    }
                }
                if (best) {
                    // (sqrt, not hypot: this height is gameplay-visible and must match on every machine)
                    const len = Math.sqrt(best.x * best.x + best.z * best.z) || 1;
                    this.almSites.push({ x: best.x, z: best.z, y: best.y, ux: best.x / len, uz: best.z / len });
                }
            }
        }
        const almSites = this.almSites;
        const proceduralHeight: HeightSampler = (x, z) => {
            let h = rawHeight(x, z);
            for (const site of almSites) {
                const dx = x - site.x;
                const dz = z - site.z;
                const reach = ALM_RADIUS + ALM_EASE;
                const d2 = dx * dx + dz * dz;
                if (d2 >= reach * reach) continue;
                // tilted toward the board (lower on the valley side) and not quite flat, so the
                // grass shows from the camera; a tenth of the mountain's own relief stays
                const target = site.y + ALM_TILT * (dx * site.ux + dz * site.uz);
                h += (target - h) * (1 - smooth01((Math.sqrt(d2) - ALM_RADIUS) / ALM_EASE)) * 0.92;
            }
            return h;
        };
        // a static map replaces the procedural ring outright — placement,
        // paint and the gameplay height below all read the same surface
        this.terrainHeight = landscape ? landscapeOuterSampler(landscape) : rememberRecent(proceduralHeight);
        const boardAtBuild = map.reliefSampler();
        this.buildGround = (x, z) => boardAtBuild(x, z) + this.terrainHeight(x, z);

        // NOTE: terrainHeight/lakeAt stay real at every quality tier (including
        // 'low'/'off') — this feeds registerOuterHeight below, which in turn
        // feeds worldHeightAt, which horde mode uses for GAMEPLAY decisions
        // (lake avoidance when picking a spawn point, see hordePathCrossesWater
        // in game.ts). Quality is a per-client preference, not synced over the
        // wire — if this height data were quality-gated, a 'low'-quality
        // client and a 'high'-quality client could compute different horde
        // spawn points from the identical seed and desync. Only the DECORATION
        // (trees, lake props, meadow texture, forest fog) stays gated by
        // `detailed` below; the outer ground mesh itself now follows the real
        // heights at every tier too (see createOuterGround's SEGS), just
        // without decoration on 'low'/'off'.
        // the camera rig uses this to stay above the mountains
        registerOuterHeight((x, z) => this.terrainHeight(x, z));
        if (this.look.lakes === 'ponds' && this.quality !== 'off') this.createPools(map, seed);

        this.skyDome = this.createSkyDome();
        this.skyGroup.add(this.skyDome, this.createSunGlow());
        this.group.add(this.skyGroup);
        if (biome && !landscape && !sea) {
            this.backdrop = createBackdrop(biome, (seed % 997) / 997, this.quality === 'low' || this.quality === 'off', this.waterSky.horizon, this.sunSide);
            this.skyGroup.add(this.backdrop);
        }
        this.group.add(this.createOuterGround(map));
        if (sea) {
            this.group.add(sea.createFloor(this.waterSize));
            this.skyGroup.add(sea.createMainland(THEME.scenery.skyHorizon));
        }
        if (landscape) {
            this.authoredPlants = landscape.plants.map((p) => ({ ...p }));
            this.plantClears = landscape.plantClears.map((c) => ({ ...c }));
        }
        if (this.detailed) {
            this.group.add(this.createWater());
            this.createLakeDetails(rng);
            this.createForest(map, rng);
            this.createMeadowDetails(map, rng);
            this.createProps(map, seed);
            const lawn = LAWN[this.quality];
            if (lawn) this.createGrassField(map, seed, lawn);
        } else if (this.quality === 'low') {
            // little decoration, but the lake basins are real ground: fill them
            this.group.add(this.createFlatWater());
            this.createForest(map, rng);
        }
        this.createCloudAssets(rng);
        if (this.detailed) this.createHorizonCloudMeshes(map, rng);
        // (at sea there is no forest belt or mountain shelf for the fog and mist to lie on: they
        // would lie as flat streaks on the islands and the open water)
        if (this.detailed && !this.sea) this.createForestFog(map, rng);
        if (this.quality === 'ultra' && !this.sea) {
            this.createMountainMist(map, rng);
            this.createSnowPlumes(rng);
        }
        if (this.quality === 'off') {
            for (const c of this.clouds) c.mesh.visible = false;
        }
    }

    /**
     * Volumetric-looking forest fog: soft translucent cards hovering low
     * between the trees, swaying in place. One shared material — the weather
     * system drives its opacity and tint (thick grey in rain, faint at noon).
     */
    private createForestFog(map: BattleMap, rng: () => number): void {
        const material = new MeshBasicMaterial({
            map: this.cloudTexture,
            transparent: true,
            depthWrite: false,
            opacity: 0,
            // per-vertex alpha: the fog thins where it creeps up a slope (see drapeFogCard)
            vertexColors: true,
        });
        this.forestFogMaterial = material;

        const count = Math.round(14 + this.density.forestFogCards);
        const beltMax = Math.min(this.density.beltFar * this.os, this.reach - 20 * this.os);
        let placed = 0;
        for (let attempt = 0; attempt < 4000 && placed < count; attempt++) {
            const x = (rng() * 2 - 1) * (map.halfW + beltMax);
            const z = (rng() * 2 - 1) * (map.halfH + beltMax);
            const d = pastBoard(map.halfW, map.halfH, x, z);
            if (d >= this.reach) continue;
            if (d < this.density.beltNear + 6 || d > beltMax) continue;
            const h = this.terrainHeight(x, z);
            if (h < -0.5 || h > 60 || !this.isGrassy(x, z)) continue;
            // each card its own small grid, draped over the ground as it drifts
            const geometry = new PlaneGeometry(1, 0.55, FOG_CARD_SEGS, FOG_CARD_SEGS);
            geometry.rotateX(-Math.PI / 2);
            geometry.setAttribute(
                'color',
                new BufferAttribute(new Float32Array(geometry.attributes.position!.count * 4).fill(1), 4),
            );
            const mesh = new Mesh(geometry, material);
            // after the (instanced, origin-sorted) trees, or a tree behind the card draws over it
            mesh.renderOrder = CLOUD_CARD_RENDER_ORDER;
            const lift = 2 + rng() * 2.5;
            mesh.position.set(x, h + lift, z);
            const s = 35 + rng() * 45;
            mesh.scale.set(s, 1, s * (0.5 + rng() * 0.3));
            mesh.rotation.y = rng() * Math.PI * 2;
            const card = {
                mesh,
                baseX: x,
                phase: rng() * Math.PI * 2,
                speed: 0.03 + rng() * 0.05,
                lift,
                homeY: h,
            };
            this.fogCards.push(card);
            this.drapeFogCard(card);
            this.group.add(mesh);
            placed++;
        }
    }

    /**
     * Lay a fog card over the ground under it: every vertex stays `lift` above the terrain, so
     * the fog hugs the ground and flows up the foot of a slope instead of the rising ground
     * cutting through a flat card. It thins as it climbs above where it formed, so it never
     * turns into a wall up a mountainside.
     */
    private drapeFogCard(card: FogCard): void {
        const { mesh } = card;
        const pos = mesh.geometry.attributes.position as BufferAttribute;
        const col = mesh.geometry.attributes.color as BufferAttribute;
        const c = Math.cos(mesh.rotation.y);
        const sn = Math.sin(mesh.rotation.y);
        const sx = mesh.scale.x;
        const sz = mesh.scale.z;
        for (let i = 0; i < pos.count; i++) {
            const lx = pos.getX(i) * sx;
            const lz = pos.getZ(i) * sz;
            const wx = mesh.position.x + lx * c + lz * sn;
            const wz = mesh.position.z - lx * sn + lz * c;
            const ground = this.terrainHeight(wx, wz);
            pos.setY(i, ground + card.lift - mesh.position.y);
            const climb = ground - card.homeY;
            col.setW(i, 1 - smooth01((climb - (card.thinFrom ?? 3)) / (card.thinOver ?? 10)));
        }
        pos.needsUpdate = true;
        col.needsUpdate = true;
        mesh.geometry.computeBoundingSphere();
    }

    /**
     * Ultra: banks of cloud lying on the mountain shelves, so the range sits in
     * the air instead of standing on the meadow. Big flat cards, drifting a little,
     * placed only on gentle ground (a flat card meeting a steep slope shows a hard
     * seam) and lifted well clear of it. Opacity and tint follow the forest fog:
     * thick in rain and haze, a thin veil on a clear day, pale over snow.
     */
    private createMountainMist(map: BattleMap, rng: () => number): void {
        const vol = this.volumetricCloudMaterial;
        const material = new MeshBasicMaterial({
            map: this.cloudTexture,
            transparent: true,
            depthWrite: false,
            opacity: 0,
            // per-vertex alpha: the bank thins where it would climb a face (see drapeFogCard)
            vertexColors: true,
        });
        this.mountainMistMaterial = material;
        const COUNT = 30;
        const S = 10;
        let placed = 0;
        for (let attempt = 0; attempt < 6000 && placed < COUNT; attempt++) {
            const x = (rng() * 2 - 1) * (map.halfW + this.reach);
            const z = (rng() * 2 - 1) * (map.halfH + this.reach);
            const d = pastBoard(map.halfW, map.halfH, x, z);
            if (d < 120 * this.os || d > this.reach - 30 * this.os) continue;
            const h = this.terrainHeight(x, z);
            if (h < 35 || h > 260) continue;
            if (this.lakeAt(x, z) > 0.05) continue;
            const slope = Math.max(
                Math.abs(this.terrainHeight(x + S, z) - h),
                Math.abs(this.terrainHeight(x, z + S) - h),
                Math.abs(this.terrainHeight(x - S, z) - h),
                Math.abs(this.terrainHeight(x, z - S) - h),
            ) / S;
            if (slope > 0.4) continue;
            if (vol) {
                // a real cloud lying on the shelf: low, wide and flat, floating 9–18 over it and
                // rising over whatever the ground under it does as it drifts (see update)
                const mesh = new Mesh(this.volumetricBox, vol);
                const w = (70 + rng() * 80) * 0.9;
                mesh.scale.set(w, 9 + rng() * 9, w * (0.5 + rng() * 0.3));
                mesh.position.set(x, 0, z);
                const base = h + 9 + rng() * 9;
                mesh.position.y = this.cloudFloorAt(mesh, base);
                mesh.renderOrder = 6;
                unthinnedCloud(mesh);
                this.volBanks.push({ mesh, baseX: x, phase: rng() * Math.PI * 2, speed: 0.02 + rng() * 0.03, base });
                this.group.add(mesh);
                placed++;
                continue;
            }
            // a grid draped over the shelf like the forest fog, so a bank drifting toward a slope
            // flows over it instead of the mountain cutting a hard line through a flat card
            const geometry = new PlaneGeometry(1, 0.6, FOG_CARD_SEGS, FOG_CARD_SEGS);
            geometry.rotateX(-Math.PI / 2);
            geometry.setAttribute(
                'color',
                new BufferAttribute(new Float32Array(geometry.attributes.position!.count * 4).fill(1), 4),
            );
            const mesh = new Mesh(geometry, material);
            const lift = 9 + rng() * 9;
            mesh.position.set(x, h + lift, z);
            const sc = 70 + rng() * 80;
            mesh.scale.set(sc, 1, sc * (0.5 + rng() * 0.3));
            mesh.rotation.y = rng() * Math.PI * 2;
            mesh.renderOrder = 2;
            const bank: FogCard = {
                mesh,
                baseX: x,
                phase: rng() * Math.PI * 2,
                speed: 0.02 + rng() * 0.03,
                lift,
                homeY: h,
                // a bank may climb further before it thins: it lies on a mountain
                thinFrom: 10,
                thinOver: 25,
            };
            this.mistBanks.push(bank);
            this.drapeFogCard(bank);
            this.group.add(mesh);
            placed++;
        }
    }

    /**
     * Ultra: the super mountain's summit wears cloud. On a peak this high the top is rarely clear —
     * moisture condenses on it even in fine weather — so each carries a cap of large soft puffs
     * wrapped round and a little in front of the summit, plus a banner of snow streaming off
     * downwind. Fine weather leaves a small cap that comes and goes; fog, rain and snow bury the
     * peak in it. Camera-facing sprites: no card edges or crossings from any side.
     */
    private createSnowPlumes(rng: () => number): void {
        // one peak only: the super mountain
        const chosen: { x: number; z: number; h: number }[] = [];
        if (this.superPeak) {
            // (the summit is the highest point on the cone: search the top of it)
            let top = { x: this.superPeak.x, z: this.superPeak.z, h: -Infinity };
            for (let i = 0; i < 400; i++) {
                const x = this.superPeak.x + (rng() * 2 - 1) * 20;
                const z = this.superPeak.z + (rng() * 2 - 1) * 20;
                const h = this.terrainHeight(x, z);
                if (h > top.h) top = { x, z, h };
            }
            chosen.push(top);
        }
        const makePuff = (): { sprite: Sprite; material: SpriteMaterial } => {
            const material = new SpriteMaterial({
                map: this.cloudTexture,
                color: 0xffffff,
                transparent: true,
                depthWrite: false,
                opacity: 0,
            });
            const sprite = new Sprite(material);
            sprite.renderOrder = 4;
            sprite.visible = false;
            this.group.add(sprite);
            return { sprite, material };
        };
        const BANNER = 7;
        const CAP_MAX = 18;
        for (const c of chosen) {
            // the super mountain carries the full cloud, and a little more than the cap once had
            const k = 1.25;
            const CAP = CAP_MAX + 6;
            const len = Math.sqrt(c.x * c.x + c.z * c.z) || 1;
            const plume: (typeof this.snowPlumes)[number] = {
                crest: new Vector3(c.x, c.h - 2, c.z),
                center: new Vector3(c.x - (c.x / len) * 24 * k, c.h - 2, c.z - (c.z / len) * 24 * k),
                length: (100 + rng() * 60) * (0.6 + 0.4 * k),
                phase: rng() * Math.PI * 2,
                puffs: [],
                cap: [],
                volCap: [],
            };
            for (let i = 0; i < BANNER; i++) {
                plume.puffs.push({ ...makePuff(), offset: (i + rng() * 0.6) / BANNER, size: (0.8 + rng() * 0.5) * (0.6 + 0.4 * k) });
            }
            const vol = this.volumetricCloudMaterial;
            if (vol) {
                // ultra: the cap is two real clouds resting on the summit — a wide, flat one on
                // the tip and a smaller one above it a little downwind (both clear of the rock, so
                // the peak never cuts them)
                const parts = [
                    { w: 115, h: 24, d: 95, dx: 0, dz: 0, lift: 3 },
                    { w: 65, h: 20, d: 55, dx: SNOW_WIND.x * 32, dz: SNOW_WIND.z * 32, lift: 16 },
                ];
                for (const pt of parts) {
                    const mesh = new Mesh(this.volumetricBox, vol);
                    const full = new Vector3(pt.w, pt.h, pt.d);
                    mesh.scale.copy(full);
                    mesh.position.set(c.x + pt.dx, c.h + pt.lift + pt.h / 2, c.z + pt.dz);
                    mesh.renderOrder = 6;
                    unthinnedCloud(mesh);
                    this.group.add(mesh);
                    plume.volCap.push({ mesh, full });
                }
            }
            for (let i = 0; i < (vol ? 0 : CAP); i++) {
                plume.cap.push({
                    ...makePuff(),
                    angle: rng() * Math.PI * 2,
                    radius: Math.sqrt(rng()) * 42 * k,
                    height: (-10 + rng() * 30) * k,
                    spin: (rng() < 0.5 ? -1 : 1) * (0.02 + rng() * 0.04),
                    size: (55 + rng() * 45) * k,
                    rank: (i + rng() * 0.8) / CAP,
                });
            }
            this.snowPlumes.push(plume);
        }
    }

    /** per frame: how much of each summit is under cloud (0.25 in perfect weather, up to 1) */
    private updateSummitClouds(): void {
        if (this.snowPlumes.length === 0) return;
        const ultra = this.quality === 'ultra';
        const w = this.weather;
        const bad = w && w.weatherKind !== 'clear' ? 0.45 + 0.55 * w.weatherIntensity : 0;
        const fog = this.forestFogMaterial?.opacity ?? 0;
        const cover = Math.min(1, 0.25 + bad * 0.75 + fog * 0.7);
        // grey under rain and snow, bright white in the sun
        const grey = 1 - bad * 0.22;
        for (const plume of this.snowPlumes) {
            // even in fine weather the cap swells and thins over minutes
            const breath = 0.72 + 0.28 * Math.sin(this.time * 0.045 + plume.phase);
            const shown = cover * breath;
            // ultra: the volumetric cap swells with the weather and thins, never quite gone
            for (const vc of plume.volCap) {
                vc.mesh.visible = ultra;
                const k = 0.35 + 0.65 * Math.min(1, shown * 1.2);
                vc.mesh.scale.set(vc.full.x * k, vc.full.y * Math.sqrt(k), vc.full.z * k);
            }
            for (const puff of plume.cap) {
                const weight = smooth01((shown * 1.2 - puff.rank) / 0.22);
                puff.sprite.visible = ultra && weight > 0.01;
                if (!puff.sprite.visible) continue;
                const a = puff.angle + this.time * puff.spin;
                puff.sprite.position.set(
                    plume.center.x + Math.cos(a) * puff.radius,
                    plume.center.y + puff.height + Math.sin(this.time * 0.13 + puff.angle * 3) * 2.5,
                    plume.center.z + Math.sin(a) * puff.radius,
                );
                const size = puff.size * (0.9 + 0.1 * Math.sin(this.time * 0.09 + puff.angle));
                puff.sprite.scale.set(size * 1.5, size, 1);
                puff.material.opacity = 0.55 * weight;
                puff.material.color.setScalar(grey);
            }
            // the banner: snow leaving the crest, only when the air is clear enough to see it
            const clearAir = ultra ? 1 - Math.min(1, cover * 0.9) : 0;
            for (const puff of plume.puffs) {
                // age 0 = just left the crest, 1 = gone; the opacity is zero at both ends
                const age = (this.time * 0.04 + puff.offset) % 1;
                const fade = Math.sin(age * Math.PI);
                puff.sprite.visible = clearAir > 0.02;
                puff.material.opacity = (0.3 + this.groundSnowCover * 0.2) * fade * fade * clearAir;
                puff.sprite.position.set(
                    plume.crest.x + SNOW_WIND.x * plume.length * age,
                    plume.crest.y + 4 + age * 14,
                    plume.crest.z + SNOW_WIND.z * plume.length * age,
                );
                const size = (16 + age * 34) * puff.size;
                puff.sprite.scale.set(size * 1.6, size, 1);
            }
        }
    }

    /**
     * Matches the outer-ground shader's rock mix (height + slope).
     * 0 = full grass, 1 = full stone — trees only belong on low values.
     */
    private rockFactorAt(x: number, z: number): number {
        const h = this.terrainHeight(x, z);
        const snowF = smooth01((h - 170) / 65);
        const heightRock = smooth01((h - 16) / 39); // smoothstep(16, 55)
        const eps = 2;
        const dhdx = (this.terrainHeight(x + eps, z) - this.terrainHeight(x - eps, z)) / (2 * eps);
        const dhdz = (this.terrainHeight(x, z + eps) - this.terrainHeight(x, z - eps)) / (2 * eps);
        const ny = 1 / Math.hypot(dhdx, 1, dhdz);
        const slope = 1 - ny;
        const slopeRock = smooth01((slope - 0.32) / 0.26) * smooth01((h - 3) / 6);
        return Math.max(heightRock, slopeRock) * (1 - snowF) * (1 - this.alpineMeadowAt(x, z, h));
    }

    /**
     * Ultra: rock layers and distance haze baked into a mountain vertex's tint.
     * Steep faces get warm/cool sedimentary bands (tilted, noise-warped so they
     * are not rulers); the far ring cools toward blue like distant ridges do.
     */
    private tintMountainVertex(rock: Color, x: number, z: number, h: number): void {
        const S = 8;
        const slope = Math.max(
            Math.abs(this.terrainHeight(x + S, z) - h),
            Math.abs(this.terrainHeight(x, z + S) - h),
        ) / S;
        // (fades out above ~110 wu, where snow lies: a band pattern in the vertex tint is what
        // showed as horizontal lines through thin snow)
        const face = smooth01((slope - 0.35) / 0.9) * (1 - smooth01((h - 90) / 50));
        if (face > 0) {
            // layer coordinate: height, tilted, warped hard by noise so no layer runs like a ruler
            const warp = (this.noise(x / 45 + 12.4, z / 45 + 5.9) - 0.5) * 34;
            const layer = (h + x * 0.09 + z * 0.05 + warp) / 13;
            const band = Math.sin(layer * 6.2832) * 0.5 + 0.5;
            const k = 1 + (band - 0.5) * 0.14 * face;
            rock.multiplyScalar(k);
        }
        // aerial perspective: far ring lighter and bluer
        const dOut = Math.max(Math.abs(x) - this.map.halfW, Math.abs(z) - this.map.halfH, 0);
        const far = smooth01((dOut - 140 * this.os) / (300 * this.os));
        if (far > 0) {
            rock.r = rock.r * (1 - far * 0.22) + 0.62 * far * 0.22;
            rock.g = rock.g * (1 - far * 0.16) + 0.72 * far * 0.16;
            rock.b = rock.b * (1 - far * 0.08) + 0.90 * far * 0.08;
        }
    }

    /** 0..1 alm: the two flat mountain meadows (grass holds on, a few trees stand) */
    private alpineMeadowAt(x: number, z: number, _h?: number): number {
        let best = 0;
        for (const site of this.almSites) {
            const d = Math.hypot(x - site.x, z - site.z);
            best = Math.max(best, 1 - smooth01((d - ALM_RADIUS * 0.9) / 24));
        }
        return best;
    }

    /** True where the meadow texture still reads green (not mountain stone). */
    private isGrassy(x: number, z: number): boolean {
        return this.rockFactorAt(x, z) < 0.32;
    }

    /**
     * 0..1 scree pockets on mountains — concave gullies/corners and talus
     * piled at cliff bases (stones fall and stock up), not open slopes.
     */
    private screeAccumAt(x: number, z: number, h: number): number {
        // (nor above the band's end, see the last factors below)
        if (h < 14 || h >= 285) return 0;
        const hAt = (dx: number, dz: number) => this.terrainHeight(x + dx, z + dz);
        const inBand = (scree: number) =>
            Math.min(1, scree * (smooth01((h - 14) / 22) * (1 - smooth01((h - 200) / 85))) * (0.78 + 0.22 * this.noise(x / 23 + 61.3, z / 23 + 14.8)));
        // sample at mountain scale — gullies/corners are tens of wu wide, not mesh-sized
        const near = 18;
        const far = 48;
        const ring8 =
            (hAt(-near, 0) +
                hAt(near, 0) +
                hAt(0, -near) +
                hAt(0, near) +
                hAt(-near, -near) +
                hAt(near, -near) +
                hAt(-near, near) +
                hAt(near, near)) /
            8;
        const pocket = smooth01((ring8 - h) / 5.5);
        if (pocket >= 1) return inBand(1); // nothing below can add to it
        const lapFar =
            (hAt(-far, 0) + hAt(far, 0) + hAt(0, -far) + hAt(0, far) - 4 * h) / far;
        const concave = smooth01(Math.max(0, lapFar) * 0.45);
        const cliffR = 24;
        const cliffSlopes = [
            Math.abs(hAt(cliffR, 0) - h) / cliffR,
            Math.abs(hAt(-cliffR, 0) - h) / cliffR,
            Math.abs(hAt(0, cliffR) - h) / cliffR,
            Math.abs(hAt(0, -cliffR) - h) / cliffR,
            Math.abs(hAt(cliffR, cliffR) - h) / (cliffR * 1.414),
            Math.abs(hAt(-cliffR, cliffR) - h) / (cliffR * 1.414),
        ];
        const cliffNearby = smooth01((Math.max(...cliffSlopes) - 0.22) / 0.32);
        const fine = 5;
        const dhdx = (hAt(fine, 0) - hAt(-fine, 0)) / (2 * fine);
        const dhdz = (hAt(0, fine) - hAt(0, -fine)) / (2 * fine);
        const localSlope = Math.hypot(dhdx, dhdz);
        const talusBed = (1 - smooth01((localSlope - 0.28) / 0.42)) * cliffNearby;
        return inBand(Math.max(pocket, concave * 0.88, talusBed * 0.72));
    }

    /** 0..1 — moss only on mid-elevation mountains (not foothills or high peaks). */
    private mediumAltBand(h: number): number {
        return smooth01((h - 40) / 22) * (1 - smooth01((h - 100) / 24));
    }

    /**
     * 0..1 moss/lichen on cliff walls — shaded vertical faces and crevices,
     * not scree beds (those stay gravel).
     */
    private mossAccumAt(
        x: number,
        z: number,
        h: number,
        nx: number,
        ny: number,
        nz: number,
        screeLocal: number,
    ): number {
        const midAlt = this.mediumAltBand(h);
        if (midAlt <= 0) return 0;
        const hAt = (dx: number, dz: number) => this.terrainHeight(x + dx, z + dz);
        const sunLen = Math.hypot(0.4, 0.82, 0.25);
        const facing = (nx * 0.4 + ny * 0.82 + nz * 0.25) / sunLen;
        const shadeBoost = 0.72 + 0.28 * smooth01((0.25 - facing) / 0.55);
        const wall = 1 - smooth01((ny - 0.58) / 0.34);
        const near = 16;
        const ring = (hAt(-near, 0) + hAt(near, 0) + hAt(0, -near) + hAt(0, near)) * 0.25;
        const crevice = smooth01((ring - h) / 4.8) * (0.35 + 0.65 * wall);
        const fine = 5;
        const localSlope = Math.hypot(
            (hAt(fine, 0) - hAt(-fine, 0)) / (2 * fine),
            (hAt(0, fine) - hAt(0, -fine)) / (2 * fine),
        );
        const cliffFace = smooth01((localSlope - 0.24) / 0.48) * (0.45 + 0.55 * wall);
        let moss = Math.max(crevice, cliffFace, wall * 0.58);
        moss *= shadeBoost * midAlt;
        moss *= 1 - screeLocal * 0.7;
        moss *= 0.68 + 0.32 * this.noise(x / 13 + 22.7, z / 13 + 8.4);
        return Math.min(1, moss);
    }

    /** builds the scenario system driving sky, fog, lights, clouds, rain/snow, stars */
    createWeather(
        scene: Scene,
        sun: DirectionalLight,
        hemi: HemisphereLight,
        renderer: WebGLRenderer,
        seed: number,
        effectToggles?: EffectToggles,
    ): Weather {
        this.hemiLight = hemi;
        this.weather = new Weather(
            {
                scene,
                sun,
                hemi,
                renderer,
                repaintSky: this.repaintSky,
                glow: this.sunGlow,
                cloudMaterial: this.cloudMaterial,
                cloudTexture: this.cloudTexture,
                forestFogMaterial: this.forestFogMaterial,
                forestFogScale: Math.min(1.2, sceneryHeightFog(this.quality)),
                skyGroup: this.skyGroup,
                worldGroup: this.group,
                map: this.map,
                onSeasonChange: (season, immediate) => this.setSeason(season, immediate),
                haze: this.look.haze,
                effectToggles,
                suppressVisualWeatherFx: !this.detailed,
                volumetricClouds: sceneryVolumetricClouds(this.quality),
            },
            seed,
        );
        this.sunLight = sun;
        return this.weather;
    }

    /** Drive billboard ground blobs when weather is off (createWeather also sets this). */
    attachSun(sun: DirectionalLight): void {
        this.sunLight = sun;
    }

    /**
     * Hammer of the Gods: squash trees/bushes/floor props inside the oriented
     * rect into the dirt. Restored by {@link clearHammerCrush} when battle ends.
     * Instances whose XZ sits under a living ward disc are skipped.
     */
    crushInRect(
        x: number,
        z: number,
        halfWidth: number,
        halfDepth: number,
        yaw: number,
        shields: readonly { x: number; z: number; radius: number }[] = [],
    ): void {
        const c = Math.cos(yaw);
        const sn = Math.sin(yaw);
        const mat = new Matrix4();
        const pos = new Vector3();
        const quat = new Quaternion();
        const scl = new Vector3();
        const touched = new Set<InstancedMesh>();

        const inside = (px: number, pz: number): boolean => {
            const dx = px - x;
            const dz = pz - z;
            const lx = dx * c + dz * sn;
            const lz = -dx * sn + dz * c;
            return Math.abs(lx) <= halfWidth && Math.abs(lz) <= halfDepth;
        };
        const underWard = (px: number, pz: number): boolean => {
            for (const s of shields) {
                const dx = px - s.x;
                const dz = pz - s.z;
                if (dx * dx + dz * dz <= s.radius * s.radius) return true;
            }
            return false;
        };

        this.group.traverse((o) => {
            const mesh = o as InstancedMesh;
            if (!mesh.isInstancedMesh || mesh.count <= 0) return;
            if (mesh.parent === this.skyGroup) return;
            // the board's water plants are made anew from the water (their indices don't last), the
            // fish swim on every frame: neither is crushed (nor restored over something else later)
            if (mesh.userData.boardWater || mesh.userData.lakeFish) return;
            const drowned = this.drownedPlants.get(mesh);
            let crushed = this.crushedIndices.get(mesh);
            if (!crushed) this.crushedIndices.set(mesh, (crushed = new Set()));
            for (let i = 0; i < mesh.count; i++) {
                if (drowned?.has(i)) continue;
                // where it stands first, straight from the buffer (the forest is tens of
                // thousands of instances: no matrix copy and decompose for each)
                const at = mesh.instanceMatrix.array;
                if (!inside(at[i * 16 + 12]!, at[i * 16 + 14]!)) continue;
                mesh.getMatrixAt(i, mat);
                mat.decompose(pos, quat, scl);
                if (underWard(pos.x, pos.z)) continue;
                if (crushed.has(i)) continue;
                crushed.add(i);
                this.crushRestore.push({ mesh, index: i, matrix: mat.clone() });
                scl.x *= 1.2;
                scl.z *= 1.2;
                scl.y *= 0.04;
                pos.y -= Math.max(0.05, Math.abs(scl.y) * 0.35);
                mat.compose(pos, quat, scl);
                mesh.setMatrixAt(i, mat);
                touched.add(mesh);
            }
        });
        for (const mesh of touched) mesh.instanceMatrix.needsUpdate = true;
    }

    /** Undo hammer scenery crush (call when leaving battle phase). */
    clearHammerCrush(): void {
        const touched = new Set<InstancedMesh>();
        for (const r of this.crushRestore) {
            // gone under water since (it was shrunk away there): it stays away
            if (this.drownedPlants.get(r.mesh)?.has(r.index)) continue;
            r.mesh.setMatrixAt(r.index, r.matrix);
            touched.add(r.mesh);
        }
        for (const mesh of touched) mesh.instanceMatrix.needsUpdate = true;
        this.crushRestore.length = 0;
        this.crushedIndices.clear();
    }

    /** 0..1 how much snow currently lies on the ground (drives the board's own snow blend too) */
    get groundSnowCover(): number {
        return Math.max(this.look.snowFloor, this.weather?.groundSnow ?? 0);
    }

    /**
     * Begin easing foliage toward a season (tint, billboard maps, flowers, litter).
     * Atmosphere already lerps on its own clock; foliage uses the same {@link TRANSITION_TAU}.
     */
    setSeason(season: Season, immediate = false): void {
        setRoutePreviewWinter(season === 'winter');
        if (immediate) snapVegetationSeason(season);
        else setVegetationSeason(season);
        this.flowerOpacityTarget =
            (season === 'spring' ? 1 : season === 'summer' ? 0.85 : season === 'autumn' ? 0.45 : 0.15) * this.look.plants.flowers;
        this.litterOpacityTarget = season === 'autumn' ? Math.min(1, this.look.plants.oak) : 0;
        this.alpineCapTarget = season === 'summer' ? 0 : 1;
        this.summerDryTarget = Math.max(this.look.dryFloor, season === 'summer' ? 0.72 : 0);
        if (immediate) {
            this.outerGroundAlpineUniform.value = this.alpineCapTarget;
            summerDryUniform.value = this.summerDryTarget;
        }
        if (!immediate) return;
        for (const m of this.flowerMaterials) m.opacity = this.flowerOpacityTarget;
        if (this.leafLitter) {
            const mat = this.leafLitter.material as MeshStandardMaterial;
            mat.opacity = this.litterOpacityTarget;
            this.leafLitter.visible = mat.opacity > 0.02;
        }
        setVegetationSnowCover(this.groundSnowCover);
        snapBuildingSnowCover(this.groundSnowCover, this.weather?.weatherKind === 'snow');
    }

    update(dtSeconds: number, cameraPos: Vector3, cameraFar = 1100): void {
        this.skyGroup.position.set(cameraPos.x, 0, cameraPos.z);
        if (this.seaWorld) {
            // the open sea's horizon lies at eye level: the sky (and the mainland on it) is
            // centred on the eye, and the water fades out before the far plane cuts it, into
            // the sky's sea colour below that line
            this.skyGroup.position.y = cameraPos.y;
            this.seaWorld.farUniform.value = cameraFar;
        }
        this.weather?.update(dtSeconds, cameraPos);
        // by day after everything solid, so only the sky that shows is painted; at night before the stars
        if (this.skyDome) {
            const stars = this.weather?.starsShown ?? false;
            this.skyDome.renderOrder = stars ? -2 : SKY_LAST_ORDER;
            this.seaWorld?.orderMainland(this.skyDome.renderOrder, stars);
        }
        if (this.backdrop) {
            // right over the sky, and over the stars at night
            this.backdrop.renderOrder = this.weather?.starsShown ? -0.5 : SKY_LAST_ORDER + 0.01;
            this.sunSide.value.copy(this.sunGlow.position);
        }
        updateVegetationSeason(dtSeconds);
        windTimeUniform.value = this.time;
        if (this.weather) {
            updateWindStrength(dtSeconds, this.weather.season, this.weather.weatherKind === 'rain' ? this.weather.weatherIntensity : 0);
        }
        const seasonK = Math.min(1, dtSeconds / TRANSITION_TAU);
        for (const m of this.flowerMaterials) {
            m.opacity += (this.flowerOpacityTarget - m.opacity) * seasonK;
        }
        if (this.leafLitter) {
            const mat = this.leafLitter.material as MeshStandardMaterial;
            mat.opacity += (this.litterOpacityTarget - mat.opacity) * seasonK;
            this.leafLitter.visible = mat.opacity > 0.02;
        }
        this.outerGroundAlpineUniform.value +=
            (this.alpineCapTarget - this.outerGroundAlpineUniform.value) * seasonK;
        summerDryUniform.value += (this.summerDryTarget - summerDryUniform.value) * seasonK;
        if (this.outerGroundSnowUniform) this.outerGroundSnowUniform.value = this.groundSnowCover;
        setVegetationSnowCover(this.groundSnowCover);
        this.updateReedFrost(this.groundSnowCover);
        updateBuildingSnowCover(
            dtSeconds,
            this.groundSnowCover,
            this.weather?.weatherKind === 'snow',
        );
        // lakes freeze once snow reaches meadow/board level (same snow-line gate)
        if (this.waterFreezeUniform && this.waterMaterial?.userData.iceReady) {
            const cover = this.groundSnowCover;
            const snowLine = 220 - (220 - -15) * cover;
            const freeze = Math.min(1, Math.max(0, (0 - (snowLine - 40)) / 55));
            this.waterFreezeUniform.value = freeze;
            lakeShared.freeze.value = freeze;
            // the matte (medium) water has no gloss to lose
            if (this.waterMaterial instanceof MeshStandardMaterial) {
                this.waterMaterial.roughness = this.waterRoughness + freeze * 0.55;
            }
            this.waterMaterial.opacity = this.waterOpacity + freeze * (0.98 - this.waterOpacity);
            // nothing green floats on ice: pads and blossoms fade out as it forms
            const plantK = 1 - Math.min(1, Math.max(0, (freeze - 0.05) / 0.5));
            for (const mesh of this.lakeSurfacePlants) {
                (mesh.material as MeshStandardMaterial).opacity = plantK;
                mesh.visible = plantK > 0.02;
            }
        }
        this.time += dtSeconds;
        if (this.waterTimeUniform) this.waterTimeUniform.value = this.time;
        if (this.lakeDepthUsed) this.ensureLakeDepth();
        this.lakeTimeUniform.value = this.time;
        lakeShared.time.value = this.time;
        this.updateFish(dtSeconds);
        if (this.volumetricCloudMaterial) {
            this.volumetricCloudMaterial.uniforms.uTime.value = this.time;
            if (this.sunLight) {
                this.volumetricCloudMaterial.uniforms.uSunDir.value.copy(this.sunLight.position).normalize();
                this.volumetricCloudMaterial.uniforms.uSunColor.value.copy(this.sunLight.color);
            }
            if (this.cloudMaterial) {
                this.volumetricCloudMaterial.uniforms.uCloudTint.value.copy(this.cloudMaterial.color);
                this.volumetricCloudMaterial.uniforms.uCloudOpacity.value = this.cloudMaterial.opacity;
            }
        }
        if (this.sunLight) updateBillboardLight(this.sunLight, this.hemiLight);
        this.cloudFloorTick = (this.cloudFloorTick + 1) % 12;
        this.updateCloudBoardCover(cameraPos, dtSeconds);
        // the weather sets how big the clouds get and how many there are: a clear sky keeps a
        // few small ones, overcast and rain fill it with big ones (from the weather's cloud cover)
        const cover = smooth01((this.cloudMaterial.opacity - 0.5) / 0.45);
        const sizeK = 0.45 + 0.55 * cover;
        const share = 0.45 + 0.55 * cover;
        for (let i = 0; i < this.clouds.length; i++) {
            const c = this.clouds[i]!;
            c.mesh.position.x += c.speed * dtSeconds;
            const life = c.life;
            // a volumetric cloud drifts along the meadow in front of the board: nearing its end it
            // starts to dissolve (and is reborn elsewhere once gone)
            if (life && c.mesh.position.x > this.map.halfW && life.age < life.span * 0.75) life.age = life.span * 0.75;
            else if (life) {
                /* keeps drifting */
            } else if (c.mesh.position.x > this.cloudBoundsX) c.mesh.position.x = -this.cloudBoundsX;
            if (life && c.base !== undefined) {
                // it forms, lives, and dissolves again — then forms anew somewhere else
                life.age += dtSeconds;
                if (life.age >= life.span) {
                    this.spawnCloud(c as { mesh: Mesh; speed: number; base: number; life: CloudLife });
                    continue;
                }
                const t = life.age / life.span;
                const grow = smooth01(t / 0.2) * (1 - smooth01((t - 0.75) / 0.25));
                // the weather's share of the sky: the clouds past it stay small or vanish
                const present = smooth01((share - life.rank) / 0.12 + 0.5);
                const k = Math.max(0.01, grow * sizeK * present);
                // grows more in width than in height as it forms, so it spreads rather than inflates
                c.mesh.scale.set(life.full.x * k, life.full.y * Math.sqrt(k), life.full.z * k);
                // a cloud outside the weather's share (or not yet formed) is not drawn at all
                c.mesh.visible = k > 0.02;
            }
            // a volumetric cloud rises over the ground it drifts across, so no mountain cuts it
            if (c.base !== undefined) {
                if (i % 12 === this.cloudFloorTick) c.mesh.userData.floorY = this.cloudFloorAt(c.mesh, c.base);
                const target = (c.mesh.userData.floorY as number | undefined) ?? c.mesh.position.y;
                c.mesh.position.y += (target - c.mesh.position.y) * Math.min(1, dtSeconds * 0.8);
            }
        }
        for (const p of this.peakClouds) {
            p.mesh.position.x = p.baseX + Math.sin(this.time * p.speed + p.phase) * 12;
        }
        const fogOn = (this.forestFogMaterial?.opacity ?? 0) > 0.02;
        this.fogDrapeTick = (this.fogDrapeTick + 1) % FOG_DRAPE_EVERY;
        for (let i = 0; i < this.fogCards.length; i++) {
            const f = this.fogCards[i]!;
            f.mesh.position.x = f.baseX + Math.sin(this.time * f.speed + f.phase) * 8;
            f.mesh.visible = fogOn;
            // the drift is slow (under a unit a second): each card follows the ground a few
            // times a second, a share of the cards per frame
            if (fogOn && i % FOG_DRAPE_EVERY === this.fogDrapeTick) this.drapeFogCard(f);
        }
        for (let i = 0; i < this.volBanks.length; i++) {
            const b = this.volBanks[i]!;
            b.mesh.position.x = b.baseX + Math.sin(this.time * b.speed + b.phase) * 22;
            if (i % 12 === this.cloudFloorTick) b.mesh.userData.floorY = this.cloudFloorAt(b.mesh, b.base);
            const target = (b.mesh.userData.floorY as number | undefined) ?? b.mesh.position.y;
            b.mesh.position.y += (target - b.mesh.position.y) * Math.min(1, dtSeconds * 0.8);
        }
        const mistMat = this.mountainMistMaterial;
        if (mistMat) {
            const fog = this.forestFogMaterial;
            // a thin veil always, the weather's fog on top; snow bleaches it
            const op = Math.min(0.5, 0.13 + (fog?.opacity ?? 0) * 0.9);
            mistMat.opacity = this.quality === 'ultra' ? op : 0;
            if (fog) mistMat.color.copy(fog.color).lerp(MIST_SNOW_WHITE, this.groundSnowCover * 0.6);
            for (let i = 0; i < this.mistBanks.length; i++) {
                const b = this.mistBanks[i]!;
                b.mesh.position.x = b.baseX + Math.sin(this.time * b.speed + b.phase) * 22;
                b.mesh.visible = op > 0.02;
                if (b.mesh.visible && i % FOG_DRAPE_EVERY === this.fogDrapeTick) this.drapeFogCard(b);
            }
        }
        this.updateSummitClouds();
        // low: the flat water freezes by colour alone (there is no ice texture)
        if (this.flatWaterMaterial) {
            const cover = this.groundSnowCover;
            const snowLine = 220 - (220 - -15) * cover;
            const freeze = Math.min(1, Math.max(0, (0 - (snowLine - 40)) / 55));
            this.flatWaterMaterial.color.copy(FLAT_WATER_COLOR).lerp(FLAT_WATER_ICE, freeze);
            this.flatWaterMaterial.opacity = 0.9 + freeze * 0.08;
        }
        // slow ripple drift on the lakes — stops once mostly frozen
        if (this.waterTexture && (this.waterFreezeUniform?.value ?? 0) < 0.85) {
            const thaw = 1 - (this.waterFreezeUniform?.value ?? 0);
            this.waterTexture.offset.x += dtSeconds * 0.006 * thaw;
            this.waterTexture.offset.y += dtSeconds * 0.0035 * thaw;
        }
        if (this.grassField) {
            this.grassField.snowCover.value = this.groundSnowCover;
            const rev = this.map.terrain.revision;
            this.grassField.update(this.time, this.map.wearMask, this.map.stainTintMask, rev !== this.grassTerrainRev);
            this.grassField.updateView(cameraPos);
            this.grassTerrainRev = rev;
        }
        if (this.tuftMaterial?.userData.shader) {
            this.tuftMaterial.userData.shader.uniforms.uTime!.value = this.time;
            this.tuftMaterial.userData.shader.uniforms.uSnowCover!.value = this.groundSnowCover;
        }
        if (this.sunLight) {
            this.treeShadows.update(this.sunLight.position, this.sunLight.intensity);
        }
    }

    /**
     * The water table: one flat translucent plane at y = -1.1. It is hidden
     * under the terrain everywhere, EXCEPT where a lake basin dips below it.
     * A painted ripple texture drifts slowly to make it read as water; under
     * snow cover it crossfades to a frozen ice albedo.
     */
    private createWater(): Mesh {
        const canvas = document.createElement('canvas');
        canvas.width = 256;
        canvas.height = 256;
        const ctx = canvas.getContext('2d')!;
        ctx.fillStyle = '#3d7fb4';
        ctx.fillRect(0, 0, 256, 256);
        const rng = mulberry32(1234);
        // light wavy ripple strokes, drawn twice with an offset so they tile — only where the
        // surface has no moving ripples of its own (high and ultra: they read as a busy pattern)
        const strokes = this.quality === 'ultra' || this.quality === 'high' ? 0 : 26;
        ctx.strokeStyle = this.quality === 'medium' ? 'rgba(210, 235, 255, 0.07)' : 'rgba(210, 235, 255, 0.16)';
        ctx.lineWidth = 2;
        for (let i = 0; i < strokes; i++) {
            const y0 = rng() * 256;
            const amp = 2 + rng() * 3;
            const len = 40 + rng() * 80;
            const x0 = rng() * 256;
            for (const [ox, oy] of [
                [0, 0],
                [-256, 0],
                [0, -256],
            ] as const) {
                ctx.beginPath();
                for (let x = 0; x <= len; x += 6) {
                    const px = x0 + x + ox;
                    const py = y0 + Math.sin(x * 0.15) * amp + oy;
                    if (x === 0) ctx.moveTo(px, py);
                    else ctx.lineTo(px, py);
                }
                ctx.stroke();
            }
        }
        this.waterTexture = new CanvasTexture(canvas);
        this.waterTexture.colorSpace = SRGBColorSpace;
        this.waterTexture.wrapS = this.waterTexture.wrapT = RepeatWrapping;
        this.waterTexture.repeat.set(this.waterSize / 14, this.waterSize / 14);

        // at sea (high, ultra) the far water rolls in real swells: a round grid, fine near the
        // islands and coarser out to the horizon, lifted in the vertex shader (SEA_SWELL_VERTEX_DECLS)
        const swell = this.sea && (this.quality === 'ultra' || this.quality === 'high');
        const geometry = swell ? seaWaterGeometry(this.waterSize / 2) : new PlaneGeometry(this.waterSize, this.waterSize);
        if (!swell) geometry.rotateX(-Math.PI / 2);
        const freezeUniform = { value: 0 };
        const iceUniform: { value: import('three').Texture | null } = { value: null };
        this.waterFreezeUniform = freezeUniform;
        // Medium water is matte: a Lambert has no specular term at all, so the
        // sun leaves no glint on it (and it is the cheaper shader for that
        // tier). High and up keep the glossy standard material.
        const baseOpacity = this.waterBaseOpacity();
        const material =
            this.quality === 'medium'
                ? new MeshLambertMaterial({
                    map: this.waterTexture,
                    transparent: true,
                    opacity: baseOpacity,
                })
                : new MeshStandardMaterial({
                    map: this.waterTexture,
                    transparent: true,
                    opacity: baseOpacity,
                    roughness: this.quality === 'ultra' ? WATER_ULTRA_ROUGHNESS : 0.18,
                    metalness: 0,
                });
        noLookRim(material);
        this.waterMaterial = material;
        this.waterOpacity = baseOpacity;
        this.waterRoughness = this.quality === 'ultra' ? WATER_ULTRA_ROUGHNESS : 0.18;
        // High and ultra: ripples, depth colour and a reflection. Ultra mirrors the
        // world itself (see waterReflection.ts); high reflects the sky gradient
        // only, analytically, with no second render. The other tiers keep the
        // plain shader.
        const rich = this.quality === 'ultra' || this.quality === 'high';
        // Medium: still matte and still, but it knows its depth — the colour and
        // the soft shore, for one texture read
        const lite = this.quality === 'medium';
        // the marsh's many lakes would keep the mirrored view running: it goes without
        const reflection = this.quality === 'ultra' && this.look.lakes !== 'ponds' ? new WaterReflection(WATER_LEVEL_Y) : null;
        this.waterReflection = reflection;
        this.lakeDepthUsed = rich || lite;
        const timeUniform = { value: 0 };
        this.waterTimeUniform = rich ? timeUniform : null;
        // one program per variant: the source differs, the function text does not
        material.customProgramCacheKey = () =>
            (reflection ? 'water-mirror2' : rich ? 'water-sky2' : lite ? 'water-depth' : 'water') + (this.sea ? '-sea' : '') + (swell ? '-swell' : '');
        material.onBeforeCompile = (shader) => {
            shader.uniforms.uFreeze = freezeUniform;
            shader.uniforms.uIce = iceUniform;
            if (this.seaWorld) shader.uniforms.uSeaFar = this.seaWorld.farUniform;
            let frag = shader.fragmentShader.replace(
                '#include <map_fragment>',
                `#include <map_fragment>
	if (uFreeze > 0.001) {
		vec3 iceCol = texture2D(uIce, vMapUv).rgb;
		diffuseColor.rgb = mix(diffuseColor.rgb, iceCol, uFreeze);
		diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.93, 0.96, 0.98), thawRim * uFreeze * 0.6);
	}`,
            );
            if (rich) {
                shader.uniforms.uWaterTime = timeUniform;
                shader.uniforms.uLakeDepthTex = this.lakeDepthTexUniform;
                shader.uniforms.uLakeDepthSpan = this.lakeDepthSpanUniform;
                shader.vertexShader =
                    'varying vec3 vWaterWorld;\n' +
                    shader.vertexShader.replace(
                        '#include <project_vertex>',
                        `#include <project_vertex>
	vWaterWorld = (modelMatrix * vec4(transformed, 1.0)).xyz;`,
                    );
                if (swell) shader.vertexShader = injectSeaSwell(shader.vertexShader);
                let reflectBlock: string;
                let reflectDecls: string;
                if (reflection) {
                    shader.uniforms.uReflTex = reflection.uniforms.uReflTex;
                    shader.uniforms.uReflMatrix = reflection.uniforms.uReflMatrix;
                    shader.uniforms.uReflOn = reflection.uniforms.uReflOn;
                    reflectDecls = WATER_MIRROR_UNIFORMS;
                    // blend the mirrored world in by fresnel
                    reflectBlock = `if (uReflOn > 0.5) {
		vec3 wView = normalize(cameraPosition - vWaterWorld);
		vec3 wNormal = normalize(vec3(-wGrad.x, 1.0, -wGrad.y));
		float nv = clamp(dot(wNormal, wView), 0.0, 1.0);
		float fres = ${WATER_REFLECT_F0} + (1.0 - ${WATER_REFLECT_F0}) * pow(1.0 - nv, ${WATER_REFLECT_POWER});
		// ice does not mirror
		fres *= 1.0 - smoothstep(0.0, 0.6, uFreeze);
		vec4 rc = uReflMatrix * vec4(vWaterWorld, 1.0);
		rc.xy += wGrad * ${WATER_REFLECT_DISTORT} * rc.w;
		vec3 mirrored = texture2DProj(uReflTex, rc).rgb;
		outgoingLight = mix(outgoingLight, mirrored, fres);
		diffuseColor.a = mix(diffuseColor.a, 1.0, fres);
	}`;
                } else {
                    shader.uniforms.uSkyZenith = this.waterSky.zenith;
                    shader.uniforms.uSkyMid = this.waterSky.mid;
                    shader.uniforms.uSkyHorizon = this.waterSky.horizon;
                    reflectDecls = WATER_SKY_UNIFORMS;
                    // the sky itself, read off the reflected ray: the same three colours
                    // the dome is painted with (horizon at 0°, mid at ~32°, zenith at 90°)
                    reflectBlock = `{
		vec3 wView = normalize(cameraPosition - vWaterWorld);
		vec3 wNormal = normalize(vec3(-wGrad.x, 1.0, -wGrad.y));
		float nv = clamp(dot(wNormal, wView), 0.0, 1.0);
		float fres = ${WATER_SKY_F0} + (1.0 - ${WATER_SKY_F0}) * pow(1.0 - nv, ${WATER_SKY_POWER});
		fres *= (1.0 - smoothstep(0.0, 0.6, uFreeze)) * ${WATER_SKY_STRENGTH};
		vec3 wRefl = reflect(-wView, wNormal);
		float elev = asin(clamp(wRefl.y, 0.0, 1.0)) / 1.5707963;
		vec3 wSky = elev < 0.36
			? mix(uSkyHorizon, uSkyMid, elev / 0.36)
			: mix(uSkyMid, uSkyZenith, (elev - 0.36) / 0.64);
		outgoingLight = mix(outgoingLight, wSky, fres);
		diffuseColor.a = mix(diffuseColor.a, 1.0, fres);
	}`;
                }
                frag =
                    WATER_DEPTH_DECLS +
                    WATER_RIPPLE_DECLS +
                    reflectDecls +
                    frag
                        .replace(
                            '#include <map_fragment>',
                            `#include <map_fragment>${WATER_DEPTH_SNIPPET}${this.sea ? SEA_DEPTH_SNIPPET : ''}`,
                        )
                        // ripple the normal so the sun breaks into sparkle
                        .replace(
                            '#include <normal_fragment_maps>',
                            `#include <normal_fragment_maps>
	// small water is calmer: less fetch, so the ripples ease off on ponds and narrow lakes
	float wSize = smoothstep(${LAKE_SIZE_SMALL.toFixed(2)}, ${LAKE_SIZE_BIG.toFixed(2)}, texture2D(uLakeDepthTex, (vWaterWorld.xz + uLakeDepthSpan) / (2.0 * uLakeDepthSpan)).g);
	vec2 wGrad = waterWaveGrad(vWaterWorld.xz, uWaterTime) * mix(${LAKE_SMALL_RIPPLE.toFixed(2)}, 1.0, wSize);${this.sea ? SEA_SWELL_SNIPPET : ''}
	normal = normalize(normal + (viewMatrix * vec4(-wGrad.x, 0.0, -wGrad.y, 0.0)).xyz * ${WATER_NORMAL_TILT});`,
                        )
                        .replace(
                            '#include <opaque_fragment>',
                            `${reflectBlock}
	#include <opaque_fragment>`,
                        );
            }
            else if (lite) {
                shader.uniforms.uLakeDepthTex = this.lakeDepthTexUniform;
                shader.uniforms.uLakeDepthSpan = this.lakeDepthSpanUniform;
                shader.vertexShader =
                    'varying vec3 vWaterWorld;\n' +
                    shader.vertexShader.replace(
                        '#include <project_vertex>',
                        `#include <project_vertex>
	vWaterWorld = (modelMatrix * vec4(transformed, 1.0)).xyz;`,
                    );
                frag =
                    WATER_DEPTH_DECLS +
                    frag.replace(
                        '#include <map_fragment>',
                        `#include <map_fragment>${WATER_DEPTH_SNIPPET}${this.sea ? SEA_DEPTH_SNIPPET : ''}`,
                    );
            }
            // melted holes (setIceHoles): the ice's own freeze, less where it is open
            shader.uniforms.uThaw = this.thawUniform;
            shader.uniforms.uThawRect = this.thawRectUniform;
            shader.vertexShader =
                'varying vec2 vThawXZ;\n' +
                shader.vertexShader.replace(
                    '#include <project_vertex>',
                    `#include <project_vertex>
	vThawXZ = (modelMatrix * vec4(transformed, 1.0)).xz;`,
                );
            frag = frag.replaceAll('uFreeze', 'wFreeze').replace(
                'void main() {',
                `void main() {
	vec2 thawUv = (vThawXZ - uThawRect.xy) / max(uThawRect.zw, vec2(1e-3));
	float thawed = 0.0;
	float thawRim = 0.0;
	float frosted = 0.0;
	if (uThawRect.z > 0.0 && thawUv.x >= -0.02 && thawUv.y >= -0.02 && thawUv.x <= 1.02 && thawUv.y <= 1.02) {
		// the sim melts whole tiles (4 m squares); drawn, a hole is round and ragged: the mask
		// blurred over about a tile, its edge pushed in and out by noise in the world
		vec2 px = 0.7 / vec2(textureSize(uThaw, 0));
		// R: melted out of the winter's ice; G: frozen over by frost — one blur for both
		vec2 mf = texture2D(uThaw, thawUv).rg * 0.36
			+ (texture2D(uThaw, thawUv + vec2(px.x, px.y)).rg + texture2D(uThaw, thawUv + vec2(-px.x, px.y)).rg
			+ texture2D(uThaw, thawUv + vec2(px.x, -px.y)).rg + texture2D(uThaw, thawUv - px).rg) * 0.16;
		float m = mf.r;
		float edge = thawNoise(vThawXZ * 0.35) * 0.65 + thawNoise(vThawXZ * 1.3 + 7.1) * 0.35;
		float k = m + (edge - 0.5) * 0.45;
		thawed = smoothstep(0.42, 0.5, k);
		// a thin band of broken, whiter ice left round the hole
		thawRim = smoothstep(0.30, 0.42, k) * (1.0 - thawed);
		// frozen over by frost (any season): the same ragged edge, the other way round
		frosted = smoothstep(0.42, 0.5, mf.g + (edge - 0.5) * 0.45);
	}
	float wFreeze = max(uFreeze * (1.0 - thawed), frosted);`,
            ).replace(
                // ice is matte: the season's ice gets its roughness from the material (update), frost's
                // ice per pixel here — a mirror-smooth white catches the sun and blooms out (high, ultra)
                '#include <roughnessmap_fragment>',
                `#include <roughnessmap_fragment>
	roughnessFactor = mix(roughnessFactor, max(roughnessFactor, 0.72), wFreeze);`,
            );
            shader.fragmentShader =
                'uniform float uFreeze;\nuniform sampler2D uIce;\nuniform sampler2D uThaw;\nuniform vec4 uThawRect;\nvarying vec2 vThawXZ;\n' +
                (this.sea ? SEA_FRAGMENT_DECLS : '') +
                THAW_NOISE_GLSL +
                frag;
        };
        void loadWorldTexture(iceAlbedoUrl()).then((ice) => {
            if (!ice) return;
            ice.wrapS = ice.wrapT = RepeatWrapping;
            ice.repeat.set(90, 90);
            ice.colorSpace = SRGBColorSpace;
            iceUniform.value = ice;
            // the ground frost's rime reuses it: one GPU copy of the ice for both
            this.map.setIceTexture(ice);
            material.userData.iceReady = true;
            material.needsUpdate = true;
        });

        const mesh = new Mesh(geometry, material);
        mesh.position.y = WATER_LEVEL_Y;
        mesh.receiveShadow = true;
        this.waterMesh = mesh;
        return mesh;
    }

    /**
     * The battle's ice as it stands (sim): `source` the board's water (config.water), `now` the
     * water open now (sim waterNow), `winter` whether it all froze over to begin with. A tile of
     * `source` open now is a melted hole in winter (R); one closed now is frost's ice in summer (G).
     * Redrawn only when `revision` (sim iceRevision) moves on; null water closes it all again.
     */
    setIceTiles(source: WaterMap | undefined, now: WaterMap | undefined, winter: boolean, revision: number): void {
        if (!source || !now) {
            if (this.thawShown === -1) return;
            this.thawShown = -1;
            this.thawRectUniform.value.set(0, 0, 0, 0);
            (this.thawUniform.value.image.data as Uint8Array).fill(0);
            this.thawUniform.value.needsUpdate = true;
            return;
        }
        if (this.thawShown === revision) return;
        this.thawShown = revision;
        let tex = this.thawUniform.value;
        if (tex.image.width !== source.cols || tex.image.height !== source.rows) {
            tex.dispose();
            tex = new DataTexture(new Uint8Array(source.cols * source.rows * 2), source.cols, source.rows, RGFormat, UnsignedByteType);
            // soft edges between a hole and the ice round it
            tex.magFilter = LinearFilter;
            tex.minFilter = LinearFilter;
            this.thawUniform.value = tex;
        }
        const data = tex.image.data as Uint8Array;
        let any = false;
        for (let i = 0; i < source.deep.length; i++) {
            const water = source.deep[i]! > 0;
            const open = now.deep[i]! > 0;
            const melted = water && winter && open;
            const frosted = water && !winter && !open;
            data[i * 2] = melted ? 255 : 0;
            data[i * 2 + 1] = frosted ? 255 : 0;
            any ||= melted || frosted;
        }
        tex.needsUpdate = true;
        if (any) this.thawRectUniform.value.set(-source.halfW, -source.halfH, source.cols * WATER_TILE, source.rows * WATER_TILE);
        else this.thawRectUniform.value.set(0, 0, 0, 0);
    }

    /** how see-through the unfrozen water is: ultra shows the lake bed most, medium stays dense */
    private waterBaseOpacity(): number {
        if (this.quality === 'ultra') return WATER_ULTRA_OPACITY;
        if (this.quality === 'high') return WATER_HIGH_OPACITY;
        return this.quality === 'medium' ? 0.8 : 0.86;
    }

    /**
     * Low: water as one flat, lit plane. No texture, no shader patch, no drift —
     * just enough that the lake basins in the ground read as lakes and not as
     * dry pits. It still follows the scene light (day, night) and the fog.
     */
    private createFlatWater(): Mesh {
        const geometry = new PlaneGeometry(this.waterSize, this.waterSize);
        geometry.rotateX(-Math.PI / 2);
        const material = new MeshLambertMaterial({
            color: FLAT_WATER_COLOR.clone(),
            transparent: true,
            opacity: 0.9,
        });
        noLookRim(material);
        // the battle's ice per tile (setIceTiles), one plain read: a melted hole shows open
        // water in winter, frost's ice shows white in summer — no noise, this is the low tier
        material.onBeforeCompile = (shader) => {
            shader.uniforms.uThaw = this.thawUniform;
            shader.uniforms.uThawRect = this.thawRectUniform;
            shader.uniforms.uFlatWater = { value: FLAT_WATER_COLOR };
            shader.uniforms.uFlatIce = { value: FLAT_WATER_ICE };
            shader.vertexShader =
                'varying vec2 vThawXZ;\n' +
                shader.vertexShader.replace(
                    '#include <project_vertex>',
                    `#include <project_vertex>
	vThawXZ = (modelMatrix * vec4(transformed, 1.0)).xz;`,
                );
            shader.fragmentShader =
                'uniform sampler2D uThaw;\nuniform vec4 uThawRect;\nuniform vec3 uFlatWater;\nuniform vec3 uFlatIce;\nvarying vec2 vThawXZ;\n' +
                shader.fragmentShader.replace(
                    '#include <color_fragment>',
                    `#include <color_fragment>
	if (uThawRect.z > 0.0) {
		vec2 thawUv = (vThawXZ - uThawRect.xy) / uThawRect.zw;
		if (thawUv.x >= 0.0 && thawUv.y >= 0.0 && thawUv.x <= 1.0 && thawUv.y <= 1.0) {
			vec2 mf = smoothstep(0.35, 0.65, texture2D(uThaw, thawUv).rg);
			diffuseColor.rgb = mix(diffuseColor.rgb, uFlatWater, mf.r);
			diffuseColor.rgb = mix(diffuseColor.rgb, uFlatIce, mf.g);
		}
	}`,
                );
        };
        material.customProgramCacheKey = () => 'flat-water-ice';
        this.flatWaterMaterial = material;
        const mesh = new Mesh(geometry, material);
        mesh.position.y = WATER_LEVEL_Y;
        return mesh;
    }

    /**
     * Ultra: draw the mirrored view the lakes show. Call before the frame's own
     * render. No-op on every other tier, and while no lake is on screen.
     */
    renderWaterReflection(
        renderer: WebGLRenderer,
        scene: Scene,
        camera: PerspectiveCamera,
        /** what the mirror shows of the scene's own children (lights always): the world, no units */
        mirrored: ReadonlySet<Object3D>,
    ): void {
        const reflection = this.waterReflection;
        if (!reflection || !this.waterMesh) return;
        // The mirrored pass reuses the sun's shadow map instead of redrawing it
        // — but three only creates that map inside a shadow pass, so on a cold
        // load (or right after a shadow-size change) there is none yet, and
        // every lit draw of the mirrored view would sample a texture that
        // doesn't exist. Let the frame's own render make it first.
        const sun = this.sunLight;
        if (renderer.shadowMap.enabled && sun?.castShadow && !sun.shadow.map) return;
        this.lakeBoxes ??= this.sampleLakeBoxes();
        const water = this.waterMesh;
        reflection.update(renderer, scene, camera, this.lakeBoxes, () => {
            const hide: Object3D[] = [water];
            for (const child of scene.children) {
                if (!mirrored.has(child) && !(child as Object3D & { isLight?: boolean }).isLight) hide.push(child);
            }
            return hide;
        });
    }

    /** half the side of the square around the board that can hold a lake */
    private lakeSpan(): number {
        return Math.min(this.worldSize * 0.5, this.map.halfW + this.reach);
    }

    /**
     * (Re)build the water-depth image when it is missing or the ground moved —
     * at most twice a second while a sculpt keeps moving it. Only the wet
     * cells are sampled, so it is a few thousand height lookups, not a full grid.
     */
    private ensureLakeDepth(): void {
        const now = performance.now();
        if (!this.lakeDepthDirty || now - this.lakeDepthBuiltAt < 500) return;
        this.lakeDepthDirty = false;
        this.lakeDepthBuiltAt = now;
        this.lakeBoxes ??= this.sampleLakeBoxes();
        const TEXEL = 2;
        const n = Math.ceil((2 * this.lakeSpan()) / TEXEL);
        // the image covers exactly n texels: map with THAT half-width everywhere
        const span = (n * TEXEL) / 2;
        let tex = this.lakeDepthTexUniform.value;
        if (!tex || tex.image.width !== n) {
            tex?.dispose();
            tex = new DataTexture(new Uint8Array(n * n * 2), n, n, RGFormat, UnsignedByteType);
            tex.minFilter = tex.magFilter = LinearFilter;
            tex.generateMipmaps = false;
            tex.unpackAlignment = 1;
            this.lakeDepthTexUniform.value = tex;
        }
        const data = tex.image.data as Uint8Array;
        data.fill(0);
        // R: how deep the water is here (0..8 m). Wet cells only are sampled.
        const depth = new Uint8Array(n * n);
        const wet: [number, number, number, number][] = [];
        for (const box of this.lakeBoxes) {
            const x0 = Math.max(0, Math.floor((box.min.x + span) / TEXEL));
            const z0 = Math.max(0, Math.floor((box.min.z + span) / TEXEL));
            const x1 = Math.min(n - 1, Math.ceil((box.max.x + span) / TEXEL));
            const z1 = Math.min(n - 1, Math.ceil((box.max.z + span) / TEXEL));
            wet.push([x0, z0, x1, z1]);
            for (let zi = z0; zi <= z1; zi++) {
                for (let xi = x0; xi <= x1; xi++) {
                    const x = -span + (xi + 0.5) * TEXEL;
                    const z = -span + (zi + 0.5) * TEXEL;
                    const d = WATER_LEVEL_Y - waterGroundAt(x, z);
                    depth[zi * n + xi] = Math.round(Math.min(1, Math.max(0, d / 8)) * 255);
                }
            }
        }
        // G: how much lake is around (the share of water within ~20 m, 0..1). A big
        // lake's shoreline sees about half; a narrow lake or a pond much less. The
        // shore effects use it to stay calm on small water.
        const W = n + 1;
        const integral = new Int32Array(W * W);
        for (let zi = 0; zi < n; zi++) {
            let row = 0;
            for (let xi = 0; xi < n; xi++) {
                row += depth[zi * n + xi]! > 12 ? 1 : 0;
                integral[(zi + 1) * W + xi + 1] = integral[zi * W + xi + 1]! + row;
            }
        }
        const R = 10;
        const margin = 6; // texels past each wet cell, so the shore on the dry side has it too
        for (const [x0, z0, x1, z1] of wet) {
            for (let zi = Math.max(0, z0 - margin); zi <= Math.min(n - 1, z1 + margin); zi++) {
                for (let xi = Math.max(0, x0 - margin); xi <= Math.min(n - 1, x1 + margin); xi++) {
                    const xa = Math.max(0, xi - R);
                    const xb = Math.min(n, xi + R + 1);
                    const za = Math.max(0, zi - R);
                    const zb = Math.min(n, zi + R + 1);
                    const count =
                        integral[zb * W + xb]! - integral[za * W + xb]! - integral[zb * W + xa]! + integral[za * W + xa]!;
                    const share = count / ((2 * R + 1) * (2 * R + 1));
                    data[(zi * n + xi) * 2 + 1] = Math.round(Math.min(1, share) * 255);
                }
            }
        }
        for (let i = 0; i < n * n; i++) data[i * 2] = depth[i]!;
        tex.needsUpdate = true;
        this.lakeDepthSpanUniform.value = span;
    }

    /**
     * The shoreline reeds go pale and frosted with the ground snow instead of
     * standing green through winter. Instance colours, rewritten only when the
     * cover has moved a little (it eases slowly).
     */
    private updateReedFrost(cover: number): void {
        const reeds = this.reeds;
        if (!reeds || !reeds.instanceColor) return;
        const k = Math.min(1, Math.max(0, cover));
        if (Math.abs(k - this.reedSnowApplied) < 0.02) return;
        this.reedSnowApplied = k;
        const frost = REED_FROST;
        const c = new Color();
        for (let i = 0; i < reeds.count; i++) {
            c.copy(this.reedBaseColors[i]!).lerp(frost, k * 0.85);
            reeds.setColorAt(i, c);
        }
        reeds.instanceColor.needsUpdate = true;
        const board = this.boardReeds;
        if (board?.instanceColor) {
            for (let i = 0; i < board.count; i++) {
                c.copy(this.boardReedBase[i]!).lerp(frost, k * 0.85);
                board.setColorAt(i, c);
            }
            board.instanceColor.needsUpdate = true;
        }
    }

    /** dev toggle (Shift+9): the ultra lake-bed sand and depth shading on or off */
    setLakeBed(on: boolean): void {
        this.lakeBedUniform.value = on ? 1 : 0;
    }

    /** dev toggle (Shift+8): the ultra water's mirrored view on or off */
    setWaterMirror(on: boolean): void {
        this.waterReflection?.setEnabled(on);
    }

    /** free the mirrored view's render target (the scenery is being replaced) */
    /**
     * What disposing the scenery group does not reach: the water mirror, the lake depth map, and
     * the grass lawn's own textures (its height grid and plate mask are not on any mesh's
     * material, so a quality switch left them behind each time).
     */
    disposeWaterReflection(): void {
        this.waterReflection?.dispose();
        this.waterReflection = null;
        this.lakeDepthTexUniform.value?.dispose();
        this.lakeDepthTexUniform.value = null;
        this.grassField?.dispose();
        this.grassField = null;
    }

    /**
     * Coarse boxes around every patch of ground that dips below the water
     * table, from the real world height (board relief + outer world). The
     * mirrored view is only drawn while one of them is in the camera's frustum.
     */
    private sampleLakeBoxes(): Box3[] {
        const CELL_SIZE = 24;
        const span = this.lakeSpan();
        const boxes: Box3[] = [];
        for (let x0 = -span; x0 < span; x0 += CELL_SIZE) {
            for (let z0 = -span; z0 < span; z0 += CELL_SIZE) {
                let wet = false;
                for (let i = 0; i < 3 && !wet; i++) {
                    for (let j = 0; j < 3 && !wet; j++) {
                        const x = x0 + ((i + 0.5) * CELL_SIZE) / 3;
                        const z = z0 + ((j + 0.5) * CELL_SIZE) / 3;
                        wet = waterGroundAt(x, z) < WATER_LEVEL_Y;
                    }
                }
                if (!wet) continue;
                boxes.push(
                    new Box3(
                        new Vector3(x0, WATER_LEVEL_Y - 1, z0),
                        new Vector3(x0 + CELL_SIZE, WATER_LEVEL_Y + 2, z0 + CELL_SIZE),
                    ),
                );
            }
        }
        return boxes;
    }

    private tuftMaterial: MeshStandardMaterial | null = null;
    /** ultra: the lawn of real blades around the board */
    private grassField: GrassField | null = null;
    private grassTerrainRev = 0;

    /** the footprint plates on the board this frame: the grass lies down under them */
    setGrassClearRects(rects: readonly { x: number; z: number; halfX: number; halfZ: number }[]): void {
        this.grassField?.setClearRects(rects);
    }

    private createProps(map: BattleMap, seed: number): void {
        const props = this.look.props;
        if (!props) return;
        const rng = mulberry32((seed ^ 0x5b0a) >>> 0);
        const spot = () => {
            for (let attempt = 0; attempt < 40; attempt++) {
                const x = (rng() * 2 - 1) * (map.halfW + 150 * this.os);
                const z = (rng() * 2 - 1) * (map.halfH + 150 * this.os);
                if (Math.max(Math.abs(x) - map.halfW, Math.abs(z) - map.halfH) < 6) continue;
                if (this.plantClearedAt(x, z)) continue;
                return { x, z, h: this.terrainHeight(x, z) };
            }
            return null;
        };
        this.group.add(createBiomeProps(props.kind, scaleCount(props.count, this.density.meadow), rng, spot));
    }

    private createPools(map: BattleMap, seed: number): void {
        const rng = mulberry32((seed ^ 0x9001) >>> 0);
        this.pools = placePools(rng, map.halfW, map.halfH, (x, z) => this.terrainHeight(x, z), 90);
        this.group.add(createPoolMesh(rng, this.pools));
    }

    /** a reed's place on the edge of one of the marsh's pools */
    private poolEdgeSpot(rng: () => number): { x: number; z: number; h: number } {
        const pool = this.pools[Math.floor(rng() * this.pools.length)]!;
        const a = rng() * Math.PI * 2;
        const r = pool.radius * (0.65 + rng() * 0.3);
        const x = pool.x + Math.cos(a) * r;
        const z = pool.z + Math.sin(a) * r;
        return { x, z, h: pool.y };
    }

    /** Real grass blades on the board and in a band around it, by quality (see LAWN, grassField.ts). */
    private createGrassField(map: BattleMap, seed: number, lawn: Lawn): void {
        const anchors = map.baseAnchors();
        const field = new GrassField(
            {
                halfW: map.halfW,
                halfH: map.halfH,
                // the meadow in front of the mountains
                // everywhere the ground is grass: the meadow, the forest floor and the green
                // foothills, out to where the rock of the range begins (grassAt below keeps it off
                // sand, shores, rock and water; the camera-distance culling keeps the drawn
                // amount near the camera)
                band: Math.min(this.reach - 20 * this.os, lawn.band * this.os),
                // (dense: only the chunks near the camera are drawn in full — see GrassField.updateView)
                density: lawn.density * this.look.plants.grass,
                size: lawn.size,
                reach: lawn.reach,
                segments: lawn.segments,
                between: lawn.between,
                seed,
                // (a look test: the board is covered too — its relief at build time; blades do not
                // follow later craters and ridges yet)
                board: true,
                height: (x, z) => worldHeightAt(x, z),
                grassAt: (x, z) => {
                    if (Math.abs(x) <= map.halfW && Math.abs(z) <= map.halfH) {
                        // the board: not on the building pads, and only where its shader draws grass
                        for (const a of anchors) if ((x - a.x) ** 2 + (z - a.z) ** 2 < (a.r + 2) ** 2) return 0;
                        return boardGrassAt(map, x, z);
                    }
                    const h = this.terrainHeight(x, z);
                    if (h < -0.3) return 0;
                    if (this.lakeAt(x, z) > 0.08 && h < 1.6) return 0;
                    if (this.sandNear(x, z, h)) return 0;
                    if (!this.isGrassy(x, z)) return 0;
                    if (this.plantClearedAt(x, z)) return 0;
                    return 1;
                },
            },
            summerDryUniform,
        );
        field.tint.value.setRGB(...this.look.bladeTint);
        const t = map.terrain;
        field.bindBoard({
            halfW: map.halfW,
            halfH: map.halfH,
            nx: t.nx,
            nz: t.nz,
            cellX: t.cellX,
            cellZ: t.cellZ,
            heights: t.heights,
            hazard: map.getHazardMask(),
        });
        this.grassTerrainRev = t.revision;
        this.grassField = field;
        this.group.add(field.group);
        console.info(`[scenery] grass field: ${field.count} blades`);
    }

    /**
     * Small-scale life on the outer meadow: wind-swaying grass tufts, small
     * stones, fallen logs and mushrooms. Four instanced draw calls.
     */
    private createMeadowDetails(map: BattleMap, rng: () => number): void {
        const dummy = new Object3D();
        const color = new Color();

        /** random meadow-band point (outside board, on grass, not in water) */
        const meadowSpot = (maxH: number, grassOnly = false): { x: number; z: number; h: number } | null => {
            const band = Math.min(320 * this.os, this.reach - 10 * this.os);
            for (let attempt = 0; attempt < 60; attempt++) {
                const x = (rng() * 2 - 1) * (map.halfW + band);
                const z = (rng() * 2 - 1) * (map.halfH + band);
                if (Math.abs(x) <= map.halfW + 6 && Math.abs(z) <= map.halfH + 6) continue;
                if (pastBoard(map.halfW, map.halfH, x, z) >= this.reach) continue;
                const h = this.terrainHeight(x, z);
                if (h < -0.3 || h > maxH) continue;
                // grass stands on grass: not on the sandy dry patches, the gravel/sand shore of a
                // lake, or where the ground has turned to stone
                if (grassOnly) {
                    if (this.onDryPatch(x, z)) continue;
                    if (this.lakeAt(x, z) > 0.08 && h < 1.6) continue;
                    if (!this.isGrassy(x, z)) continue;
                }
                return { x, z, h };
            }
            return null;
        };

        // --- grass tufts: crossed alpha-tested quads, swaying in the wind
        // grass tufts: ultra only (below it the meadow is the ground texture alone)
        const TUFTS = this.quality === 'ultra' ? scaleCount(4200, this.density.meadow * this.look.plants.grass) : 0;
        // Painted grass clumps (a 2x2 atlas, one clump picked per instance), lit from above like
        // the ground: three cards crossed at 60° on ultra and high, two crossed cards on medium
        // (low places no tufts at all). The procedural blade texture only shows if the atlas
        // fails to load.
        const clumps = true;
        const cards = this.quality === 'medium' ? 2 : 3;
        let tuftGeo: BufferGeometry;
        if (clumps) {
            const quad = new PlaneGeometry(1.35, 1.35).translate(0, 0.675, 0);
            tuftGeo = mergeGeometries(
                Array.from({ length: cards }, (_, k) => quad.clone().rotateY((k * Math.PI) / cards)),
            )!;
            // normals straight up: the cards take the light the ground under them gets, so no
            // card turns dark just because it faces away from the sun
            const n = tuftGeo.attributes.normal!;
            for (let i = 0; i < n.count; i++) n.setXYZ(i, 0, 1, 0);
            const pick = new Float32Array(TUFTS);
            for (let i = 0; i < TUFTS; i++) pick[i] = Math.floor(rng() * 4);
            tuftGeo.setAttribute('aClump', new InstancedBufferAttribute(pick, 1));
        } else {
            const quadA = new PlaneGeometry(1.3, 1).translate(0, 0.5, 0);
            const quadB = quadA.clone().rotateY(Math.PI / 2);
            tuftGeo = mergeGeometries([quadA, quadB])!;
        }
        this.tuftMaterial = new MeshStandardMaterial({
            map: makeTuftTexture(),
            transparent: true,
            alphaTest: clumps ? 0.42 : 0.35,
            side: DoubleSide,
            // three draws a see-through two-sided mesh twice, and looks its program up again each time: flat things need it once
            forceSinglePass: true,
            roughness: 1,
        });
        if (clumps && TUFTS > 0) {
            const mat = this.tuftMaterial;
            // hidden until the atlas is in, so the old blades never flash in first
            mat.visible = false;
            void loadWorldTexture(grassClumpsUrl()).then((tex) => {
                if (!tex) {
                    mat.visible = true;
                    return;
                }
                tex.anisotropy = 4;
                mat.map = tex;
                mat.defines = { ...(mat.defines ?? {}), GRASS_CLUMPS: '' };
                mat.needsUpdate = true;
                mat.visible = true;
            });
        }
        this.tuftMaterial.onBeforeCompile = (shader) => {
            shader.uniforms.uTime = { value: 0 };
            shader.uniforms.uSnowCover = { value: 0 };
            shader.uniforms.uDryGrass = summerDryUniform;
            shader.uniforms.uWindStrength = windStrengthUniform;
            this.tuftMaterial!.userData.shader = shader;
            shader.vertexShader =
                'uniform float uTime;\n#ifdef GRASS_CLUMPS\nattribute float aClump;\n#endif\n' +
                WIND_GLSL +
                shader.vertexShader
                    // the wind (see WIND), in world space after the instance transform: the top
                    // of the clump leans with it, the root stays put
                    .replace(
                        '#include <project_vertex>',
                        ShaderChunk.project_vertex.replace(
                            'mvPosition = modelViewMatrix * mvPosition;',
                            `#ifdef USE_INSTANCING
	float tuftScale = length( instanceMatrix[ 1 ].xyz );
#else
	float tuftScale = 1.0;
#endif
	float tuftT = clamp( transformed.y / 1.35, 0.0, 1.0 );
	float tuftLean = windLean( mvPosition.xz, uTime ) * tuftT * tuftT * 1.35 * tuftScale;
	mvPosition.xz += windDir() * tuftLean;
	mvPosition.y -= 0.35 * tuftLean * tuftLean / max( 1.35 * tuftScale, 0.05 );
	mvPosition = modelViewMatrix * mvPosition;`,
                        ),
                    )
                    .replace(
                        '#include <uv_vertex>',
                        `#include <uv_vertex>
    #if defined(GRASS_CLUMPS) && defined(USE_MAP)
    // one quarter of the atlas per instance (row 0 is the top of the image)
    vMapUv = vMapUv * 0.5 + vec2(mod(aClump, 2.0), 1.0 - floor(aClump / 2.0)) * 0.5;
    #endif`,
                    );
            shader.fragmentShader =
                'uniform float uSnowCover;\nuniform float uDryGrass;\n' +
                shader.fragmentShader
                    // Every card is lit as if it faced straight up, like the ground under it. A
                    // double-sided card otherwise flips its normal on the back face, so of two
                    // crossed cards one side caught the sun and the other went dark.
                    .replace(
                        '#include <normal_fragment_begin>',
                        `#include <normal_fragment_begin>
    normal = normalize((viewMatrix * vec4(0.0, 1.0, 0.0, 0.0)).xyz);
    nonPerturbedNormal = normal;`,
                    )
                    .replace(
                    '#include <color_fragment>',
                    `#include <color_fragment>
#ifdef USE_INSTANCING
    vec3 tuftBase = (instanceMatrix * vec4(0.0, 0.0, 0.0, 1.0)).xyz;
#else
    vec3 tuftBase = vec3(0.0);
#endif
    vec3 tuftDry = mix(diffuseColor.rgb * vec3(1.22, 1.08, 0.50), vec3(0.78, 0.68, 0.28), 0.2);
    diffuseColor.rgb = mix(diffuseColor.rgb, tuftDry, uDryGrass);
    float alpineSnow = smoothstep(170.0, 235.0, tuftBase.y);
    float snowLine = mix(220.0, -15.0, uSnowCover);
    float weatherSnow = smoothstep(snowLine - 40.0, snowLine + 15.0, tuftBase.y);
    float snowF = max(alpineSnow, weatherSnow) * 0.9;
    diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.92, 0.95, 0.98), snowF);`,
                );
        };
        this.tuftMaterial.customProgramCacheKey = () => `meadow-tuft-upnormal-v5-${WIND_CACHE_KEY}${clumps ? '-clumps' : ''}`;
        const tufts = new InstancedMesh(tuftGeo, this.tuftMaterial, TUFTS);
        let tuftI = 0;
        for (let i = 0; i < TUFTS; i++) {
            const spot = meadowSpot(20, true);
            if (!spot) break;
            const sc = clumps ? 0.6 + rng() * 0.9 : 0.7 + rng() * 1.1;
            dummy.position.set(spot.x, spot.h - (clumps ? 0.05 : 0), spot.z);
            dummy.scale.setScalar(sc);
            dummy.rotation.set(0, rng() * Math.PI * 2, 0);
            dummy.updateMatrix();
            tufts.setMatrixAt(tuftI, dummy.matrix);
            if (clumps) {
                // the paint carries the colour; the tint only varies it a little
                color.set(0xffffff).lerp(new Color(0xd6e6a4), rng() * 0.7).multiplyScalar(0.92 + rng() * 0.12);
            } else {
                color.set(0x55a244).lerp(new Color(0x7cc44e), rng()).lerp(new Color(0xffffff), 0.15);
            }
            tufts.setColorAt(tuftI++, color);
        }
        tufts.count = tuftI;

        // --- small stones / logs / mushrooms: GLB floor pieces own these on high/ultra
        if (!floorPiecesEnabled(this.quality)) {
            const STONES = scaleCount(240, this.density.meadow * this.look.plants.stones);
            const stones = new InstancedMesh(
                new IcosahedronGeometry(0.3, 0),
                new MeshStandardMaterial({ color: 0xffffff, roughness: 0.95, flatShading: true }),
                STONES,
            );
            attachVegetationSnow(stones.material as MeshStandardMaterial, { strength: 0.45 });
            let stoneI = 0;
            for (let i = 0; i < STONES; i++) {
                const spot = meadowSpot(40);
                if (!spot) break;
                const sc = 0.5 + rng() * 1.1;
                dummy.position.set(spot.x, spot.h + 0.12 * sc, spot.z);
                dummy.scale.set(sc, sc * 0.6, sc);
                dummy.rotation.set(0, rng() * Math.PI * 2, 0);
                dummy.updateMatrix();
                stones.setMatrixAt(stoneI, dummy.matrix);
                color.set(THEME.scenery.rock).lerp(new Color(0x6a6d64), rng() * 0.6);
                stones.setColorAt(stoneI++, color);
            }
            stones.count = stoneI;

            const LOGS = scaleCount(26, this.density.meadow);
            const logs = new InstancedMesh(
                new CylinderGeometry(0.28, 0.36, 3.2, 6),
                new MeshStandardMaterial({ color: THEME.scenery.trunk, roughness: 0.9 }),
                LOGS,
            );
            attachVegetationSnow(logs.material as MeshStandardMaterial, { strength: 0.4 });
            let logI = 0;
            for (let i = 0; i < LOGS; i++) {
                const spot = meadowSpot(24);
                if (!spot) break;
                const sc = 0.7 + rng() * 0.8;
                dummy.position.set(spot.x, spot.h + 0.3 * sc, spot.z);
                dummy.scale.setScalar(sc);
                dummy.rotation.set((rng() - 0.5) * 0.15, rng() * Math.PI * 2, Math.PI / 2);
                dummy.updateMatrix();
                logs.setMatrixAt(logI++, dummy.matrix);
            }
            logs.count = logI;
            logs.castShadow = true;

            const MUSHROOMS = scaleCount(90, this.density.meadow);
            const stem = new CylinderGeometry(0.09, 0.13, 0.5, 5).translate(0, 0.25, 0);
            const cap = new ConeGeometry(0.32, 0.34, 6).translate(0, 0.62, 0);
            const mushrooms = new InstancedMesh(
                mergeGeometries([stem, cap])!,
                new MeshStandardMaterial({ color: 0xffffff, roughness: 0.85, flatShading: true }),
                MUSHROOMS,
            );
            attachVegetationSnow(mushrooms.material as MeshStandardMaterial, { strength: 0.82 });
            let mushI = 0;
            while (mushI < MUSHROOMS) {
                const spot = meadowSpot(36);
                if (!spot) break;
                const group = 1 + Math.floor(rng() * 3);
                for (let g = 0; g < group && mushI < MUSHROOMS; g++) {
                    const x = spot.x + (rng() - 0.5) * 2.5;
                    const z = spot.z + (rng() - 0.5) * 2.5;
                    const sc = 0.6 + rng() * 0.9;
                    dummy.position.set(x, this.terrainHeight(x, z), z);
                    dummy.scale.setScalar(sc);
                    dummy.rotation.set(0, rng() * Math.PI * 2, (rng() - 0.5) * 0.15);
                    dummy.updateMatrix();
                    mushrooms.setMatrixAt(mushI, dummy.matrix);
                    color.set(rng() < 0.4 ? 0xb84a34 : 0xc8a878).lerp(new Color(0xffffff), rng() * 0.25);
                    mushrooms.setColorAt(mushI++, color);
                }
            }
            mushrooms.count = mushI;

            this.group.add(stones, logs, mushrooms);
        }

        // --- fallen leaf litter (ultra, high): little drifts of leaves, built now, opacity eased in for
        // autumn (see setSeason). Each card is a scatter of cut-out leaves, tinted per card.
        if (this.quality !== 'ultra' && this.quality !== 'high') {
            this.group.add(tufts);
            return;
        }
        // (high: half as much)
        const LITTER = scaleCount(this.quality === 'ultra' ? 1200 : 600, this.density.meadow);
        const litterGeo = new PlaneGeometry(1.1, 1.1).rotateX(-Math.PI / 2);
        const litterMaterial = new MeshStandardMaterial({
            color: 0xffffff,
            map: makeLeafLitterTexture(),
            alphaTest: 0.45,
            roughness: 1,
            transparent: true,
            opacity: 0,
            depthWrite: false,
        });
        attachVegetationSnow(litterMaterial, { strength: 0.65 });
        const litter = new InstancedMesh(litterGeo, litterMaterial, LITTER);
        litter.visible = false;
        const litterTones = [0xc86a2c, 0xd8902c, 0xb84824, 0xe0b840];
        let litterI = 0;
        for (let i = 0; i < LITTER; i++) {
            const spot = meadowSpot(30);
            if (!spot) break;
            const sc = 0.7 + rng() * 0.9;
            dummy.position.set(spot.x, spot.h + 0.03, spot.z);
            dummy.scale.setScalar(sc);
            dummy.rotation.set((rng() - 0.5) * 0.3, rng() * Math.PI * 2, (rng() - 0.5) * 0.3);
            dummy.updateMatrix();
            litter.setMatrixAt(litterI, dummy.matrix);
            color.set(litterTones[Math.floor(rng() * litterTones.length)]!).lerp(new Color(0xffffff), rng() * 0.15);
            litter.setColorAt(litterI++, color);
        }
        litter.count = litterI;
        this.leafLitter = litter;

        this.group.add(tufts, litter);
    }

    /**
     * Life on and around the lakes: reeds along the shores, lily pads on the
     * water, and blossoms on some of the pads. Three instanced draw calls.
     */
    private createLakeDetails(rng: () => number): void {
        const WATER_Y = -1.1;
        const dummy = new Object3D();
        const color = new Color();

        /** random point where the lake factor and height match the given band */
        const lakeSpot = (minLake: number, hMin: number, hMax: number) => {
            for (let attempt = 0; attempt < 400; attempt++) {
                const span = Math.min(this.worldSize * 0.5, this.map.halfW + this.reach);
                const x = (rng() * 2 - 1) * span;
                const z = (rng() * 2 - 1) * span;
                if (pastBoard(this.map.halfW, this.map.halfH, x, z) >= this.reach) continue;
                if (this.lakeAt(x, z) < minLake) continue;
                const h = this.terrainHeight(x, z);
                if (h < hMin || h > hMax) continue;
                return { x, z, h };
            }
            return null;
        };

        const REEDS = scaleCount(160, this.density.lake * this.look.plants.reeds);
        const reeds = new InstancedMesh(
            makeReedClumpGeometry(),
            new MeshStandardMaterial({ color: 0xffffff, roughness: 0.85, vertexColors: true }),
            REEDS,
        );
        // snow settles on the leaning blades and the heads, as on the trees
        attachVegetationSnow(reeds.material as MeshStandardMaterial, { strength: 0.6 });
        let reedI = 0;
        for (let i = 0; i < REEDS; i++) {
            // shoreline band; in the marsh most clumps stand round the pools
            const spot = this.pools.length > 0 && rng() < 0.7 ? this.poolEdgeSpot(rng) : lakeSpot(0.2, -1.5, -0.1);
            if (!spot) break;
            const sc = (0.7 + rng() * 0.6) * (this.pools.length > 0 ? 1.5 : 1);
            dummy.position.set(spot.x, spot.h - 0.05, spot.z);
            dummy.scale.setScalar(sc);
            dummy.rotation.set((rng() - 0.5) * 0.15, rng() * Math.PI * 2, (rng() - 0.5) * 0.15);
            dummy.updateMatrix();
            reeds.setMatrixAt(reedI, dummy.matrix);
            color.set(0x6a8a3e).lerp(new Color(0x9a8a52), rng());
            this.reedBaseColors.push(color.clone());
            reeds.setColorAt(reedI++, color);
        }
        reeds.count = reedI;
        this.reeds = reeds;
        // ~180 triangles a clump, hundreds of clumps: their shadows only where the shadows are best
        reeds.castShadow = this.quality === 'ultra' && this.look.lakes !== 'ponds';

        const PADS = scaleCount(70, this.density.lake);
        const padGeo = makeLilyPadGeometry();
        const pads = new InstancedMesh(
            padGeo,
            new MeshStandardMaterial({ color: 0xffffff, roughness: 0.7, transparent: true }),
            PADS,
        );
        const blossoms = new InstancedMesh(
            new PlaneGeometry(0.9, 0.9).rotateX(-Math.PI / 2),
            new MeshStandardMaterial({
                map: makeFlowerTexture(),
                transparent: true,
                alphaTest: 0.4,
                roughness: 1,
            }),
            PADS,
        );
        this.flowerMaterials.push(blossoms.material as MeshStandardMaterial);
        const flowerTones = THEME.terrain.flowers;
        let padI = 0;
        let blossomI = 0;
        for (let i = 0; i < PADS; i++) {
            const spot = lakeSpot(0.7, -8, -2); // clearly inside a lake
            if (!spot) break;
            const sc = 0.7 + rng() * 0.9;
            dummy.position.set(spot.x, WATER_Y + 0.04, spot.z);
            dummy.scale.setScalar(sc);
            dummy.rotation.set(0, rng() * Math.PI * 2, 0);
            dummy.updateMatrix();
            pads.setMatrixAt(padI, dummy.matrix);
            padColor(color, rng(), rng());
            pads.setColorAt(padI++, color);
            if (rng() < 0.35) {
                dummy.position.y = WATER_Y + 0.09;
                dummy.scale.setScalar(sc * 0.6);
                dummy.updateMatrix();
                blossoms.setMatrixAt(blossomI, dummy.matrix);
                color.set(flowerTones[Math.floor(rng() * flowerTones.length)]!);
                blossoms.setColorAt(blossomI++, color);
            }
        }
        pads.count = padI;
        blossoms.count = blossomI;

        this.lakeSurfacePlants = [pads, blossoms];
        this.group.add(reeds, pads, blossoms);

        // the same, for the water on the board: placed from where it is (rebuildBoardWaterPlants)
        const boardMesh = (from: InstancedMesh, capacity: number, name: string) => {
            const mesh = new InstancedMesh(from.geometry, from.material, capacity);
            mesh.count = 0;
            mesh.name = name;
            mesh.castShadow = from.castShadow;
            mesh.frustumCulled = false;
            mesh.userData.boardWater = true;
            this.group.add(mesh);
            return mesh;
        };
        this.boardReeds = boardMesh(reeds, 500, 'board-reeds');
        this.boardPads = boardMesh(pads, 240, 'board-pads');
        this.boardBlossoms = boardMesh(blossoms, 240, 'board-blossoms');
        // fade with the ice like the lakes' own
        this.lakeSurfacePlants.push(this.boardPads, this.boardBlossoms);
        this.rebuildBoardWaterPlants();

        if (this.quality === 'ultra' || this.quality === 'high') {
            this.fish = new LakeFish(this.quality === 'ultra' ? 90 : 45);
            this.fish.mesh.userData.lakeFish = true;
            this.group.add(this.fish.mesh);
        }
    }

    /** the fish swim on; after the water changed they are put into it anew */
    private updateFish(dt: number): void {
        const fish = this.fish;
        if (!fish) return;
        const depthAt = (x: number, z: number) => WATER_LEVEL_Y - waterGroundAt(x, z);
        const now = performance.now();
        if (this.fishDirty && now - this.fishSpawnedAt > 1000) {
            this.fishDirty = false;
            this.fishSpawnedAt = now;
            // where the water is: the board's and the lakes near it (no one watches the far ones)
            this.lakeBoxes ??= this.sampleLakeBoxes();
            const reachW = this.map.halfW + 160;
            const reachH = this.map.halfH + 160;
            const spots: { x: number; z: number }[] = [];
            for (const box of this.lakeBoxes) {
                for (let k = 0; k < 3; k++) {
                    const x = box.min.x + Math.random() * (box.max.x - box.min.x);
                    const z = box.min.z + Math.random() * (box.max.z - box.min.z);
                    if (Math.abs(x) <= reachW && Math.abs(z) <= reachH) spots.push({ x, z });
                }
            }
            fish.respawn(spots, depthAt);
        }
        fish.update(dt, this.time, this.waterFreezeUniform?.value ?? 0, WATER_LEVEL_Y, depthAt);
    }

    /**
     * Reeds along the banks and lily pads (some flowering) out on the water, for
     * the board's painted water and moats — as the lakes outside have them. From
     * the ground as it is now, the same every time (each spot's own hash); erased
     * plant disks stay empty. Called again whenever the ground changes.
     */
    private rebuildBoardWaterPlants(): void {
        const reeds = this.boardReeds;
        const pads = this.boardPads;
        const blossoms = this.boardBlossoms;
        if (!reeds || !pads || !blossoms) return;
        reeds.count = pads.count = blossoms.count = 0;
        this.boardReedBase = [];
        const water = this.map.terrain.water();
        if (water) {
            const hash = (x: number, z: number, k: number) => {
                const v = Math.sin(x * 12.9898 + z * 78.233 + k * 37.719) * 43758.5453;
                return v - Math.floor(v);
            };
            const dummy = new Object3D();
            const color = new Color();
            const reedDry = new Color(0x9a8a52);
            const flowerTones = THEME.terrain.flowers;
            const { cols, rows, deep } = water;
            const wetNear = (c: number, r: number) => {
                for (let dr = -1; dr <= 1; dr++) {
                    for (let dc = -1; dc <= 1; dc++) {
                        const cc = c + dc;
                        const rr = r + dr;
                        if (cc >= 0 && rr >= 0 && cc < cols && rr < rows && deep[rr * cols + cc]! > 0) return true;
                    }
                }
                return false;
            };
            const STEP = 1.6;
            const per = Math.round(WATER_TILE / STEP);
            for (let r = 0; r < rows; r++) {
                for (let c = 0; c < cols; c++) {
                    if (!wetNear(c, r)) continue;
                    for (let j = 0; j < per; j++) {
                        for (let i = 0; i < per; i++) {
                            const gx = -water.halfW + c * WATER_TILE + i * STEP;
                            const gz = -water.halfH + r * WATER_TILE + j * STEP;
                            const x = gx + hash(gx, gz, 1) * STEP;
                            const z = gz + hash(gx, gz, 2) * STEP;
                            const ground = waterGroundAt(x, z);
                            const depth = WATER_LEVEL_Y - ground;
                            if (depth < -0.15 || pointInPlantClear(this.plantClears, x, z)) continue;
                            const roll = hash(gx, gz, 3);
                            if (depth < 0.7) {
                                // reeds stand in stands along the bank and in the shallows, sparse between them
                                const stand = this.noise(x / 9 + 3.1, z / 9 + 9.4);
                                if (roll > (stand > 0.55 ? 0.45 : 0.04)) continue;
                                if (reeds.count >= reeds.instanceMatrix.count) continue;
                                const sc = 0.65 + hash(gx, gz, 4) * 0.55;
                                dummy.position.set(x, ground - 0.05, z);
                                dummy.scale.setScalar(sc);
                                dummy.rotation.set((hash(gx, gz, 5) - 0.5) * 0.15, hash(gx, gz, 9) * Math.PI * 2, (hash(gx, gz, 6) - 0.5) * 0.15);
                                dummy.updateMatrix();
                                reeds.setMatrixAt(reeds.count, dummy.matrix);
                                color.set(0x6a8a3e).lerp(reedDry, hash(gx, gz, 7));
                                this.boardReedBase.push(color.clone());
                                reeds.setColorAt(reeds.count++, color);
                            } else if (depth > 0.6 && depth < 2.4 && roll < 0.03 && this.noise(x / 12 + 5.3, z / 12 + 1.7) > 0.55) {
                                // lily pads: a colony of a few, out from the reeds where the water
                                // is still not deep, one now and then in flower
                                const n = 3 + Math.floor(hash(gx, gz, 4) * 5);
                                for (let k = 0; k < n && pads.count < pads.instanceMatrix.count; k++) {
                                    const a = hash(gx, gz, 10 + k) * Math.PI * 2;
                                    const d = k === 0 ? 0 : 0.6 + hash(gx, gz, 20 + k) * 1.6;
                                    const px = x + Math.cos(a) * d;
                                    const pz = z + Math.sin(a) * d;
                                    if (WATER_LEVEL_Y - waterGroundAt(px, pz) < 0.4) continue;
                                    const sc = 0.55 + hash(gx, gz, 30 + k) * 0.75;
                                    dummy.position.set(px, WATER_LEVEL_Y + 0.03 + k * 0.002, pz);
                                    dummy.scale.setScalar(sc);
                                    dummy.rotation.set(0, hash(gx, gz, 40 + k) * Math.PI * 2, 0);
                                    dummy.updateMatrix();
                                    pads.setMatrixAt(pads.count, dummy.matrix);
                                    padColor(color, hash(gx, gz, 50 + k), hash(gx, gz, 60 + k));
                                    pads.setColorAt(pads.count++, color);
                                    if (hash(gx, gz, 70 + k) < 0.12 && blossoms.count < blossoms.instanceMatrix.count) {
                                        dummy.position.y = WATER_LEVEL_Y + 0.09;
                                        dummy.scale.setScalar(sc * 0.55);
                                        dummy.updateMatrix();
                                        blossoms.setMatrixAt(blossoms.count, dummy.matrix);
                                        color.set(flowerTones[Math.floor(hash(gx, gz, 80 + k) * flowerTones.length)]!);
                                        blossoms.setColorAt(blossoms.count++, color);
                                    }
                                }
                            }
                        }
                    }
                }
            }
        }
        for (const mesh of [reeds, pads, blossoms]) {
            mesh.instanceMatrix.needsUpdate = true;
            if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
            // they stand still until the next rebuild: bound them, so off screen they are not drawn
            mesh.computeBoundingSphere();
            mesh.frustumCulled = mesh.count > 0;
        }
        // the frost on the new reeds now: the season's update only repaints when the cover moves
        this.reedSnowApplied = -1;
        this.updateReedFrost(this.groundSnowCover);
    }

    /** the water plane's size: the world's, or at sea ten times it (out past the fog, to the horizon) */
    private get waterSize(): number {
        return this.sea ? this.worldSize * 10 : this.worldSize;
    }

    private skyDome: Mesh | null = null;

    /** big back-side sphere with a painted zenith-to-horizon gradient */
    private createSkyDome(): Mesh {
        const s = THEME.scenery;
        const canvas = document.createElement('canvas');
        canvas.width = 4;
        canvas.height = 256;
        const ctx = canvas.getContext('2d')!;
        const texture = new CanvasTexture(canvas);
        texture.colorSpace = SRGBColorSpace;
        this.repaintSky = (zenith, mid, horizon) => {
            const grad = ctx.createLinearGradient(0, 0, 0, 256);
            grad.addColorStop(0, zenith);
            grad.addColorStop(0.32, mid);
            grad.addColorStop(0.5, horizon); // equator = horizon = fog color
            // at sea, below the horizon the sky turns to the sea's colour: past the water plane's
            // far edge the sea seems to go on
            if (this.seaWorld) this.seaWorld.paintSkyBelowHorizon(grad, horizon);
            else grad.addColorStop(1, horizon);
            ctx.fillStyle = grad;
            ctx.fillRect(0, 0, 4, 256);
            texture.needsUpdate = true;
            // the high water reflects these same three colours
            this.waterSky.zenith.value.set(zenith);
            this.waterSky.mid.value.set(mid);
            this.waterSky.horizon.value.set(horizon);
            // the far land is the horizon's haze, a little darker
            this.seaWorld?.tintMainland(horizon);
        };
        this.repaintSky(s.skyZenith, s.skyMid, s.skyHorizon);

        const material = new MeshBasicMaterial({ map: texture, side: BackSide, fog: false, depthWrite: false });
        // at the very back of the depth range: some peaks stand further out than the dome
        material.onBeforeCompile = (shader) => {
            shader.vertexShader = shader.vertexShader.replace('#include <project_vertex>', '#include <project_vertex>\n\tgl_Position.z = gl_Position.w * 0.999999;');
        };
        const mesh = new Mesh(new SphereGeometry(850, 32, 16), material);
        mesh.renderOrder = -2; // see update: the stars (order -1) draw right on top of it
        return mesh;
    }

    /** soft additive glow billboard sitting where the directional sun points from */
    private createSunGlow(): Sprite {
        // white gradient — the weather system tints it (warm sun / pale moon)
        const canvas = document.createElement('canvas');
        canvas.width = 128;
        canvas.height = 128;
        const ctx = canvas.getContext('2d')!;
        const grad = ctx.createRadialGradient(64, 64, 0, 64, 64, 64);
        grad.addColorStop(0, 'rgba(255, 255, 255, 1)');
        grad.addColorStop(0.25, 'rgba(255, 255, 255, 0.5)');
        grad.addColorStop(1, 'rgba(255, 255, 255, 0)');
        ctx.fillStyle = grad;
        ctx.fillRect(0, 0, 128, 128);
        const texture = new CanvasTexture(canvas);
        texture.colorSpace = SRGBColorSpace;

        const sprite = new Sprite(
            new SpriteMaterial({
                map: texture,
                color: 0xfff2cc,
                blending: AdditiveBlending,
                fog: false,
                depthWrite: false,
                transparent: true,
            }),
        );
        // same direction the DirectionalLight shines from, pushed near the dome shell
        sprite.position.copy(new Vector3(120, 160, 80).normalize().multiplyScalar(760));
        sprite.scale.setScalar(340);
        this.sunGlow = sprite;
        return sprite;
    }

    /**
     * The world beyond the field: the SAME grass as the battlefield (same
     * texture, same tiling, one constant to match the board's macro-darkened
     * tone), with rock and snow taking over on the mountains. Vertex colors
     * carry the rock/snow tint; the grass area stays plain white.
     */
    private createOuterGround(map: BattleMap): Mesh {
        const s = THEME.scenery;
        const SIZE = this.worldSize;
        // 'low'/'off' skip decoration (trees, lake props, meadow texture) but
        // still get a real, if coarse, heightmapped ground — terrainHeight is
        // no longer flattened at these tiers (see the constructor), so a flat
        // 1-segment quad would visibly float/sink units against the relief
        // they and the deterministic horde spawn logic both see.
        // High/medium: scale SEGS with the real (shorter) world → fewer verts.
        // Ultra: keep the old board+780 budget so those verts densify the climb,
        // plus the adaptive mountain lattice in createOuterGroundGeometry.
        const REF_WORLD = 3000;
        // (at sea: one even step everywhere, the far islands want it as much as the near ones)
        const segsBasis =
            this.quality === 'ultra' && !this.sea
                ? outerWorldBudgetSize(map.halfW, map.halfH, this.os)
                : SIZE;
        const SEGS = Math.max(
            24,
            Math.round((this.detailed ? this.density.segs : 96) * (segsBasis / REF_WORLD)),
        );
        const geometry = createOuterGroundGeometry(SIZE, SEGS, {
            dense: this.quality === 'ultra' && !this.sea,
            // High/medium: keep near-board step, sparsify the mountain rim (optics).
            // (at sea there are no mountains: the islands out there want the near step)
            mountainSparse: !this.sea && (this.quality === 'high' || this.quality === 'medium'),
            halfW: map.halfW,
            halfH: map.halfH,
            denseFrom: MOUNTAIN_DENSE_FROM * this.os,
        });

        const pos = geometry.attributes.position!;
        const colors = new Float32Array(pos.count * 3);
        /** 0..1 per vertex: how sandy/gravelly this spot is (lake shores + rare patches) */
        const beach = new Float32Array(pos.count);
        /**
         * 0..1 per vertex: the lake-shore part of the gravel/sand weight, WITHOUT
         * its fade up the bank. That fade is done per pixel from the real height
         * (see the outer-meadow fragment shader): sampled per vertex it flipped
         * from 1 to 0 across a single triangle on steep coasts and showed up as
         * triangles along the waterline.
         */
        const shoreLake = new Float32Array(pos.count);
        /** 0..1 scree pockets on mountains (concave corners + talus at cliff bases) */
        const scree = new Float32Array(pos.count);
        /** 0..1 alpine meadow on high shelves (procedural terrain only) */
        const alpine = new Float32Array(pos.count);
        const meadow = new Color(0xffffff); // grass texture shows as-is
        // near-white: the tiled rock texture carries the stone color, the
        // vertex tint only adds large-scale light/dark variation
        const rockTint = new Color(this.look.rockTint);
        const rock = new Color(0xf2efe9).multiply(rockTint);
        const rockDark = rock.clone().multiplyScalar(0.75);
        const c = new Color();
        const rockVar = new Color();
        for (let i = 0; i < pos.count; i++) {
            const x = pos.getX(i);
            const z = pos.getZ(i);
            // at sea the board's edge is sea floor too: the mesh's vertices on (and inside) the
            // board's edge sit there, not on the meadow's y 0 (no strip of land along the board)
            // (strictly inside the board the mesh ducks under the board's own ground, or the two fight)
            const inBoard = Math.abs(x) < map.halfW - 0.01 && Math.abs(z) < map.halfH - 0.01;
            const h = this.seaWorld ? this.seaWorld.groundAt(x, z) - (inBoard ? 4 : 0) : this.terrainHeight(x, z);
            pos.setY(i, h);

            // gravel shore around (and under) the lakes: a solid basin is needed.
            // The cut-off uphill (1 - smooth01((h - 0.1) / 1.1)) is per pixel.
            const shoreW = smooth01((this.lakeAt(x, z) - 0.12) / 0.45) * this.look.shore;
            // …plus rare small dry patches scattered over the meadow
            // (see dryPatchWeight for the noise: smaller and fainter than they were, since
            // on high and ultra they read as sand against the forest floor)
            const patch = this.dryPatchWeight(x, z, h);
            // never right next to the board — it would break the transition
            const dOut = Math.max(Math.abs(x) - map.halfW, Math.abs(z) - map.halfH, 0);
            const boardFade = smooth01((dOut - 15) / 25);
            beach[i] = Math.min(1, patch) * boardFade;
            // a static map paints its own beach; only the procedural lakes get this
            // at sea the islands' coasts get the lakes' sand and gravel (round the water line)
            const seaShore = this.seaWorld ? this.seaWorld.shoreAt(h) : 0;
            shoreLake[i] = this.landscape ? 0 : Math.max(shoreW, seaShore) * boardFade;
            scree[i] = this.screeAccumAt(x, z, h);
            alpine[i] = this.alpineMeadowAt(x, z, h);

            rockVar.copy(rock).lerp(rockDark, this.noise(x / 55 + 3, z / 55 + 9));
            if (h > 35) rockVar.multiplyScalar(0.68 + 0.32 * (1 - smooth01((h - 35) / 130)));
            if (this.quality === 'ultra' && !this.landscape && h > 30) this.tintMountainVertex(rockVar, x, z, h);
            c.copy(meadow).lerp(rockVar, smooth01((h - 12) / 45) * (1 - alpine[i]!));

            colors[i * 3] = c.r;
            colors[i * 3 + 1] = c.g;
            colors[i * 3 + 2] = c.b;
        }
        // Ultra procedural folds on the procedural terrain; a static map brings
        // its own overhangs (lean) and paint, the same on every tier.
        if (this.quality === 'ultra' && !this.landscape) {
            sculptUltraMountainPositions(pos, {
                halfW: map.halfW,
                halfH: map.halfH,
                noise: this.noise,
                seed: this.seed,
                scale: this.os,
                keepOut: this.almSites.map((site) => ({ x: site.x, z: site.z, r: ALM_RADIUS + ALM_EASE })),
            });
        }
        pos.needsUpdate = true;
        geometry.setAttribute('color', new BufferAttribute(colors, 3));
        geometry.setAttribute('aBeach', new BufferAttribute(beach, 1));
        geometry.setAttribute('aShore', new BufferAttribute(shoreLake, 1));
        geometry.setAttribute('aScree', new BufferAttribute(scree, 1));
        if (!this.landscape) geometry.setAttribute('aGrass', new BufferAttribute(alpine, 1));
        ensureOuterMaterialAttrs(geometry);
        if (this.landscape) applyLandscapeToOuterGeometry(geometry, this.landscape, { heights: false });
        geometry.computeVertexNormals();
        const normalAttr = geometry.attributes.normal!;
        const mossArr = new Float32Array(pos.count);
        for (let i = 0; i < pos.count; i++) {
            mossArr[i] = this.mossAccumAt(
                pos.getX(i),
                pos.getZ(i),
                pos.getY(i),
                normalAttr.getX(i),
                normalAttr.getY(i),
                normalAttr.getZ(i),
                scree[i]!,
            );
        }
        geometry.setAttribute('aMoss', new BufferAttribute(mossArr, 1));
        if (!this.detailed && !this.landscape) this.paintBareLand(pos, normalAttr, colors);

        const material = new MeshStandardMaterial({
            // without the meadow's textures the land carries its own colours (paintBareLand)
            color: this.detailed || this.landscape ? s.outerGround : 0xffffff,
            vertexColors: true,
            roughness: THEME.terrain.groundRoughness,
            metalness: 0,
            flatShading: false,
        });
        // the deployment focus shades all of it, also where it pokes up at the board's edge
        material.defines = { ...material.defines, DEPLOY_SHADE_ALL: '', ...(this.look.soil ? { BIOME_SOIL: '' } : {}) };
        // (a soil's own colour is painted into the vertices)
        if (!this.look.soil) material.color.multiply(new Color(...this.look.groundTint));
        noLookRim(material);
        const mesh = new Mesh(geometry, material);
        mesh.position.y = -0.05;
        mesh.receiveShadow = true;
        mesh.name = 'outer-ground';
        mesh.renderOrder = GROUND_ORDER;
        this.outerGroundMesh = mesh;
        if (this.detailed) this.meadowReady = this.applyMeadowTexture(material, map, SIZE);
        else this.applyOuterGroundSnowOnly(material);
        return mesh;
    }

    /**
     * 'low' / 'off': no textures and few or no trees out here, so the land's look is painted into its
     * vertices once: grass like the board's, dark patches of wood on the lower slopes, rock
     * where it is steep or high, snow on the summits.
     */
    private paintBareLand(pos: BufferGeometry['attributes'][string], normal: BufferGeometry['attributes'][string], colors: Float32Array): void {
        const c = new Color();
        const other = new Color();
        const rockTint = new Color(this.look.rockTint);
        // a treeless biome has no dark patches of wood, and its mesas are bare rock from low down
        const wooded = Math.min(1, this.look.plants.oak + this.look.plants.pine);
        const [rockFrom, rockSpan] = this.look.relief.terrace > 0 ? [4, 14] : [55, 50];
        const soil = this.look.soil ? new Color(this.look.soil.bare) : null;
        for (let i = 0; i < pos.count; i++) {
            const x = pos.getX(i);
            const z = pos.getZ(i);
            const h = pos.getY(i);
            const broad = this.noise(x / 70 + 3, z / 70 + 9);
            const fine = this.noise(x / 19 + 41, z / 19 + 17);
            c.copy(soil ?? BARE_LAND.grass).lerp(other.copy(soil ?? BARE_LAND.dryGrass), broad * 0.7).multiplyScalar(soil ? 0.85 + broad * 0.3 : 1);
            const outside = Math.max(Math.abs(x) - this.map.halfW, Math.abs(z) - this.map.halfH);
            const wood = smooth01((outside - 18) / 30) * (1 - smooth01((h - 70) / 45)) * smooth01((h - 0.5) / 2) * smooth01((broad * 0.5 + fine * 0.5 - 0.3) / 0.2);
            c.lerp(other.copy(BARE_LAND.wood).multiplyScalar(0.75 + fine * 0.5), wood * 0.9 * wooded);
            const steep = 1 - smooth01((normal.getY(i) - 0.55) / 0.27);
            const rock = Math.max(steep, smooth01((h - rockFrom - 30 * broad * (rockFrom / 55)) / rockSpan));
            c.lerp(other.copy(BARE_LAND.rock).multiply(rockTint).multiplyScalar(0.65 + 0.7 * fine), rock);
            c.lerp(other.copy(BARE_LAND.snow), smooth01((h - 135 - 30 * fine) / 35) * (1 - 0.6 * steep));
            colors[i * 3] = c.r;
            colors[i * 3 + 1] = c.g;
            colors[i * 3 + 2] = c.b;
        }
    }

    /** Outer heightfield mesh (meadow + mountains) for the mountain editor. */
    getOuterGroundMesh(): Mesh | null {
        return this.outerGroundMesh;
    }

    getAuthoredPlants(): AuthoredPlant[] {
        return this.authoredPlants.map((p) => ({ ...p }));
    }

    getPlantClears(): PlantClearDisk[] {
        return this.plantClears.map((c) => ({ ...c }));
    }

    /** Replace authored plant list + clears (Load / Reset). */
    setAuthoredPlants(plants: AuthoredPlant[], clears: PlantClearDisk[] = []): void {
        this.authoredPlants = plants.map((p) => ({ ...p }));
        this.plantClears = [];
        for (const c of clears) this.addPlantClear(c);
        void this.rebuildAuthoredPlantMeshes();
        // Live-remove procedural instances that fall inside clear disks.
        for (const c of this.plantClears) this.removeDecorationInstancesInRadius(c.x, c.z, c.r);
    }

    paintAuthoredPlant(kind: VegetationKind, x: number, z: number, sc: number, yaw: number): void {
        if (this.quality === 'off') return;
        this.authoredPlants.push({ kind, x, z, sc, yaw });
        const mesh = this.authoredMeshes.get(kind);
        if (!mesh || mesh.count >= mesh.instanceMatrix.count) {
            void this.rebuildAuthoredPlantMeshes();
            return;
        }
        // instance i of an authored mesh is the i-th plant of its kind (see reseatAuthoredPlants)
        placeVegetationInstance(mesh, x, worldHeightAt(x, z) - BILLBOARD_Y_SINK, z, sc * BILLBOARD_SCALE, yaw, this.plantDummy);
        const i = mesh.count - 1;
        mesh.getMatrixAt(i, this.reseatMat);
        this.reseatMat.decompose(this.reseatPos, this.reseatQuat, this.reseatScale);
        if (this.drownPlant(mesh, i, x, z, this.reseatScale)) {
            mesh.setMatrixAt(i, this.reseatMat.compose(this.reseatPos, this.reseatQuat, this.reseatScale));
        }
        mesh.instanceMatrix.needsUpdate = true;
    }

    erasePlantsAt(cx: number, cz: number, radius: number): void {
        const r2 = radius * radius;
        this.authoredPlants = this.authoredPlants.filter((p) => {
            const dx = p.x - cx;
            const dz = p.z - cz;
            return dx * dx + dz * dz > r2;
        });
        this.addPlantClear({ x: cx, z: cz, r: radius });
        void this.rebuildAuthoredPlantMeshes();
        this.removeDecorationInstancesInRadius(cx, cz, radius);
    }

    /**
     * Remember a cleared disk. A drag stamps many overlapping disks — one
     * already inside another adds nothing, so the list (checked for every tree
     * the scenery places) stays short.
     */
    private addPlantClear(disk: PlantClearDisk): void {
        const inside = (a: PlantClearDisk, b: PlantClearDisk) => Math.hypot(a.x - b.x, a.z - b.z) + a.r <= b.r + 1e-6;
        if (this.plantClears.some((c) => inside(disk, c))) return;
        this.plantClears = this.plantClears.filter((c) => !inside(c, disk));
        this.plantClears.push({ ...disk });
    }

    private plantClearedAt(x: number, z: number): boolean {
        return pointInPlantClear(this.plantClears, x, z) || this.underWater(x, z) || inPool(this.pools, x, z);
    }

    /** the ground here lies in water (or right at its edge) — the real ground, under any ice */
    private underWater(x: number, z: number): boolean {
        return waterGroundAt(x, z) < WATER_LEVEL_Y + PLANT_WET_MARGIN;
    }

    /**
     * Instance `i` of `mesh` stands at (x, z) with `scale`: under water it shrinks away (its
     * scale kept), out of it again it comes back. Changes `scale` in place; true if it did.
     */
    private drownPlant(mesh: InstancedMesh, i: number, x: number, z: number, scale: Vector3): boolean {
        let drowned = this.drownedPlants.get(mesh);
        const kept = drowned?.get(i);
        const wet = this.underWater(x, z);
        if (wet && !kept) {
            if (!drowned) this.drownedPlants.set(mesh, (drowned = new Map()));
            drowned.set(i, scale.clone());
            scale.setScalar(1e-4);
            return true;
        }
        if (!wet && kept) {
            scale.copy(kept);
            drowned!.delete(i);
            return true;
        }
        return false;
    }

    /** reeds and lake-surface plants belong in the water */
    private growsInWater(mesh: InstancedMesh): boolean {
        return mesh === this.reeds || this.lakeSurfacePlants.includes(mesh);
    }

    /**
     * How dry/bare the meadow is at a point: the rare gravel / sand patches on
     * the outer ground (0 = grass). Shared by the ground build and the plant
     * placement, so trees can stay off exactly what is drawn.
     */
    private dryPatchWeight(x: number, z: number, h: number): number {
        const patchN = this.noise(x / 24 + 5.1, z / 24 + 50.4);
        // a second, finer noise eats into the blobs, so the big ones break up into
        // smaller pieces instead of one broad patch
        const breakUp = smooth01((this.noise(x / 9 + 71.3, z / 9 + 12.9) - 0.34) / 0.26);
        const amount = 0.45 * this.look.plants.patches;
        return Math.min(1, smooth01((patchN - 0.77) / 0.08) * amount * breakUp * (h < 10 ? 1 : 0));
    }

    /** true on a visible dry patch — nothing grows there (a static map paints its own beach) */
    private onDryPatch(x: number, z: number): boolean {
        if (this.landscape) return false;
        const dOut = Math.max(Math.abs(x) - this.map.halfW, Math.abs(z) - this.map.halfH, 0);
        const seen = this.dryPatchWeight(x, z, this.terrainHeight(x, z)) * smooth01((dOut - 15) / 25);
        return seen > 0.04;
    }

    /**
     * true where the outer ground shows any sand or gravel (lake shores, dry patches) at or
     * right next to (x, z). The ground paints them from per-vertex weights that spread across
     * whole terrain triangles, so the spot alone misses the soft sandy rims (and on steep
     * coasts the sandy band up the bank): the neighbours one triangle away are checked too.
     * Mirrors the beach/shore weights of the outer ground.
     */
    private sandNear(x: number, z: number, h: number): boolean {
        if (this.landscape) return false; // a static map paints its own beach
        const R = 4;
        let shoreMax = 0;
        let hMin = h;
        for (const [dx, dz] of [[0, 0], [R, 0], [-R, 0], [0, R], [0, -R]] as const) {
            const px = x + dx;
            const pz = z + dz;
            const dOut = Math.max(Math.abs(px) - this.map.halfW, Math.abs(pz) - this.map.halfH, 0);
            const boardFade = smooth01((dOut - 15) / 25);
            if (boardFade <= 0) continue;
            const ph = this.terrainHeight(px, pz);
            hMin = Math.min(hMin, ph);
            shoreMax = Math.max(shoreMax, smooth01((this.lakeAt(px, pz) - 0.12) / 0.45) * boardFade);
            if (this.dryPatchWeight(px, pz, ph) * boardFade > 0.02) return true;
        }
        // the shore's sand stops up the bank by height, per pixel — but on a steep coast the
        // ground's triangles run straight from the water up the bank, so the painted height
        // there sits well below the true terrain: judge by the lowest ground nearby
        const uphill = 1 - smooth01((hMin - 0.1) / 1.1);
        return shoreMax * uphill > 0.02;
    }

    private async rebuildAuthoredPlantMeshes(): Promise<void> {
        if (this.quality === 'off') return;
        // a newer rebuild supersedes this one — only the latest may add meshes
        const gen = ++this.authoredRebuildGen;
        for (const mesh of this.authoredMeshes.values()) {
            this.drownedPlants.delete(mesh);
            this.group.remove(mesh);
            mesh.dispose(); // instance buffers only; geometry + material are the shared forest tree
        }
        this.authoredMeshes.clear();
        if (this.authoredPlants.length === 0) return;

        await loadSceneryBillboards();
        if (gen !== this.authoredRebuildGen) return;
        const kinds: VegetationKind[] = ['oak', 'pine', 'bushRound', 'bushTall'];
        for (const kind of kinds) {
            const list = this.authoredPlants.filter((p) => p.kind === kind);
            if (list.length === 0) continue;
            const capacity = Math.max(list.length + 96, 128);
            const mesh = createBillboardInstances(kind, capacity);
            if (!mesh) continue;
            mesh.userData.authoredPlants = true;
            mesh.name = `authored-${kind}`;
            for (const p of list) {
                placeBillboardInstance(
                    mesh,
                    p.x,
                    worldHeightAt(p.x, p.z) - BILLBOARD_Y_SINK,
                    p.z,
                    p.sc * BILLBOARD_SCALE,
                    p.yaw,
                    this.plantDummy,
                );
            }
            mesh.instanceMatrix.needsUpdate = true;
            this.group.add(mesh);
            this.authoredMeshes.set(kind, mesh);
        }
        // painted into the water: kept in the map, not drawn while the water is there
        this.reseatAuthoredPlants();
    }

    /** decoration meshes a sculpt or erase may touch: not the sky, not the tree shadow layout, not authored plants */
    private forEachDecorationMesh(visit: (mesh: InstancedMesh) => void): void {
        this.group.traverse((o) => {
            const mesh = o as InstancedMesh;
            if (!mesh.isInstancedMesh || mesh.count <= 0) return;
            if (mesh.userData.authoredPlants || mesh.userData.treeShadows || mesh.userData.boardWater || mesh.userData.lakeFish) return;
            for (let p: Object3D | null = mesh; p; p = p.parent) {
                if (p === this.skyGroup) return;
            }
            visit(mesh);
        });
    }

    /** trees hidden by {@link setForestClearings}, with the matrices that bring them back */
    private clearedTrees = new Map<InstancedMesh, Map<number, Matrix4>>();

    /**
     * Open clearings in the forest for now: every tall decoration (trees, tall
     * bushes) inside these disks shrinks away, with its shadow — the flowers and
     * grass stay. The next call puts back what the last one hid, then clears its
     * own disks (none: everything stands again). Used for the Komtur's camps, so
     * his packs aren't lost behind the trunks. Render-only.
     */
    setForestClearings(circles: readonly { x: number; z: number; r: number }[]): void {
        const m = this.reseatMat;
        // first everything back where it stood
        for (const [mesh, hidden] of this.clearedTrees) {
            for (const [i, original] of hidden) if (i < mesh.count) mesh.setMatrixAt(i, original);
            mesh.instanceMatrix.needsUpdate = true;
        }
        this.clearedTrees.clear();
        if (circles.length > 0) {
            this.forEachDecorationMesh((mesh) => {
                const geo = mesh.geometry;
                if (!geo.boundingBox) geo.computeBoundingBox();
                const tall = geo.boundingBox!.max.y - geo.boundingBox!.min.y;
                let hidden: Map<number, Matrix4> | undefined;
                for (let i = 0; i < mesh.count; i++) {
                    mesh.getMatrixAt(i, m);
                    m.decompose(this.reseatPos, this.reseatQuat, this.reseatScale);
                    // only what stands tall enough to hide a pack
                    if (tall * this.reseatScale.y < FOREST_CLEARING_MIN_HEIGHT) continue;
                    const { x, z } = this.reseatPos;
                    if (circles.every((c) => (x - c.x) ** 2 + (z - c.z) ** 2 > c.r * c.r)) continue;
                    hidden ??= new Map();
                    hidden.set(i, m.clone());
                    this.reseatScale.setScalar(1e-4);
                    m.compose(this.reseatPos, this.reseatQuat, this.reseatScale);
                    mesh.setMatrixAt(i, m);
                }
                if (hidden) {
                    this.clearedTrees.set(mesh, hidden);
                    mesh.instanceMatrix.needsUpdate = true;
                }
            });
        }
        this.treeShadows.setClearings(circles);
        if (this.sunLight) this.treeShadows.update(this.sunLight.position, this.sunLight.intensity);
    }

    /** Drop decoration instances inside a disk (procedural trees/props) and their shadows. */
    private removeDecorationInstancesInRadius(cx: number, cz: number, radius: number): void {
        const r2 = radius * radius;
        const scratch = this.reseatMat;
        this.forEachDecorationMesh((mesh) => {
            const cache = this.instanceGroundY.get(mesh);
            let i = 0;
            while (i < mesh.count) {
                mesh.getMatrixAt(i, scratch);
                scratch.decompose(this.reseatPos, this.reseatQuat, this.reseatScale);
                const dx = this.reseatPos.x - cx;
                const dz = this.reseatPos.z - cz;
                if (dx * dx + dz * dz <= r2) {
                    // swap-remove: the last instance takes this slot, with everything it carries
                    const last = mesh.count - 1;
                    if (i < last) {
                        mesh.getMatrixAt(last, scratch);
                        mesh.setMatrixAt(i, scratch);
                        if (mesh.instanceColor) {
                            mesh.instanceColor.setXYZ(i, mesh.instanceColor.getX(last), mesh.instanceColor.getY(last), mesh.instanceColor.getZ(last));
                        }
                        for (const attr of Object.values(mesh.geometry.attributes)) {
                            const inst = attr as InstancedBufferAttribute;
                            // per-instance data sized for this mesh (a geometry shared by other pools is left alone)
                            if (!inst.isInstancedBufferAttribute || inst.count !== mesh.instanceMatrix.count) continue;
                            for (let k = 0; k < inst.itemSize; k++) inst.setComponent(i, k, inst.getComponent(last, k));
                            inst.needsUpdate = true;
                        }
                        if (cache && last < cache.length) cache[i] = cache[last]!;
                    }
                    const drowned = this.drownedPlants.get(mesh);
                    if (drowned) {
                        const moved = drowned.get(last);
                        drowned.delete(i);
                        drowned.delete(last);
                        if (moved && i < last) drowned.set(i, moved);
                    }
                    mesh.count--;
                } else {
                    i++;
                }
            }
            mesh.instanceMatrix.needsUpdate = true;
            if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
        });
        this.treeShadows.removeWithin(cx, cz, radius);
        if (this.sunLight) this.treeShadows.update(this.sunLight.position, this.sunLight.intensity);
    }

    /** the outer ground height this world was built with (static map or procedural) */
    outerHeightAt(x: number, z: number): number {
        return this.terrainHeight(x, z);
    }

    /**
     * Does a ground change in `area` (none: anywhere) touch water — the water there was
     * (the lake boxes from before) or is now (sampled every 4 m, a little past its edge)?
     */
    private touchesWater(area?: { minX: number; maxX: number; minZ: number; maxZ: number }): boolean {
        if (!area) return true;
        const pad = 4;
        for (const box of this.lakeBoxes ?? []) {
            if (box.max.x >= area.minX - pad && box.min.x <= area.maxX + pad && box.max.z >= area.minZ - pad && box.min.z <= area.maxZ + pad) return true;
        }
        if (!this.lakeBoxes) return true;
        for (let x = area.minX - pad; x <= area.maxX + pad; x += 4) {
            for (let z = area.minZ - pad; z <= area.maxZ + pad; z += 4) {
                if (waterGroundAt(x, z) < WATER_LEVEL_Y + PLANT_WET_MARGIN) return true;
            }
        }
        return false;
    }

    /** the water's depth map and boxes are read from the ground again on next use (a sculpt, a moat) */
    resampleLakes(): void {
        this.lakeBoxes = null;
        this.lakeDepthDirty = true;
        this.fishDirty = true;
    }

    /**
     * After the ground changed (a sculpt, a hammer's flattening): move trees,
     * bushes and meadow props onto the current {@link worldHeightAt} while
     * keeping how far each sat above or below its ground. `area` limits it to
     * the decorations standing in that world rectangle.
     */
    reseatGroundedDecorations(area?: { minX: number; maxX: number; minZ: number; maxZ: number }): void {
        // the ground may have moved under the water (a sculpt, painted water, a moat on the
        // board too) — the depth image, the board's water plants and the fish are made anew.
        // Only if the change touches water: a crater on dry ground (many a battle second) must
        // not cost all that
        const wetChange = this.touchesWater(area);
        if (wetChange) this.resampleLakes();
        const WATER_Y = -1.1;
        let anyMoved = false;
        this.forEachDecorationMesh((mesh) => {
            let cache = this.instanceGroundY.get(mesh);
            const known = cache?.length ?? 0;
            if (!cache || known < mesh.count) {
                // first sight of these instances (or more of them): the ground they were placed on
                const grown = new Float32Array(mesh.count);
                if (cache) grown.set(cache);
                for (let i = known; i < mesh.count; i++) {
                    mesh.getMatrixAt(i, this.reseatMat);
                    this.reseatPos.setFromMatrixPosition(this.reseatMat);
                    grown[i] = this.buildGround(this.reseatPos.x, this.reseatPos.z);
                }
                cache = grown;
                this.instanceGroundY.set(mesh, cache);
            }

            let moved = false;
            const inWater = this.growsInWater(mesh);
            for (let i = 0; i < mesh.count; i++) {
                mesh.getMatrixAt(i, this.reseatMat);
                if (area) {
                    this.reseatPos.setFromMatrixPosition(this.reseatMat);
                    const { x, z } = this.reseatPos;
                    if (x < area.minX || x > area.maxX || z < area.minZ || z > area.maxZ) continue;
                }
                moved = true;
                this.reseatMat.decompose(this.reseatPos, this.reseatQuat, this.reseatScale);
                // Lily pads / blossoms sit on the water plane, not terrain.
                if (inWater || (Math.abs(this.reseatPos.y - WATER_Y) < 0.35 && !this.drownedPlants.get(mesh)?.has(i))) continue;
                const lift = this.reseatPos.y - cache[i]!;
                // the ground they were built on (buildGround) is the bed, never the ice's top: on
                // water frost froze over, the ice-aware height lifted ground patches out of the water
                const ground = waterGroundAt(this.reseatPos.x, this.reseatPos.z);
                this.reseatPos.y = ground + lift;
                cache[i] = ground;
                // under water now (or out of it again): shrunk away / back
                this.drownPlant(mesh, i, this.reseatPos.x, this.reseatPos.z, this.reseatScale);
                this.reseatMat.compose(this.reseatPos, this.reseatQuat, this.reseatScale);
                mesh.setMatrixAt(i, this.reseatMat);
            }
            if (moved) {
                mesh.instanceMatrix.needsUpdate = true;
                anyMoved = true;
            }
        });
        this.reseatAuthoredPlants();
        if (wetChange) this.rebuildBoardWaterPlants();
        // the tree shadows only need rebuilding if a tree actually moved (a change on the
        // board's bare ground moves none of the forest)
        if (!anyMoved && area) return;
        // (the footprints are the billboard trees outside the board: a change on the board
        // almost never reaches them, and a relayout samples the ground thousands of times)
        if (area && !this.treeShadows.touches(area)) return;
        this.treeShadows.invalidate();
        if (this.sunLight) this.treeShadows.update(this.sunLight.position, this.sunLight.intensity);
    }

    /** authored plants stand on worldHeightAt by construction — put them there again */
    private reseatAuthoredPlants(): void {
        for (const [kind, mesh] of this.authoredMeshes) {
            const list = this.authoredPlants.filter((p) => p.kind === kind);
            const n = Math.min(list.length, mesh.count);
            for (let i = 0; i < n; i++) {
                const p = list[i]!;
                mesh.getMatrixAt(i, this.reseatMat);
                this.reseatMat.decompose(this.reseatPos, this.reseatQuat, this.reseatScale);
                this.reseatPos.set(p.x, worldHeightAt(p.x, p.z) - BILLBOARD_Y_SINK, p.z);
                this.drownPlant(mesh, i, p.x, p.z, this.reseatScale);
                this.reseatMat.compose(this.reseatPos, this.reseatQuat, this.reseatScale);
                mesh.setMatrixAt(i, this.reseatMat);
            }
            mesh.instanceMatrix.needsUpdate = true;
        }
    }

    /**
     * Low/medium quality: keep the coarse (vertex-tinted) outer ground mesh,
     * but still apply weather-driven snow whitening.
     *
     * This intentionally avoids loading the HQ meadow textures; we only need
     * the same `uSnowCover` mix that `applyMeadowTexture` injects.
     */
    private applyOuterGroundSnowOnly(material: MeshStandardMaterial): void {
        material.onBeforeCompile = (shader) => {
            // Drive this uniform from the weather system (see update loop).
            shader.uniforms.uSnowCover = { value: this.groundSnowCover };
            shader.uniforms.uSlopeNoise = slopeNoiseUniform;
            this.outerGroundSnowUniform = shader.uniforms.uSnowCover as { value: number };
            shader.uniforms.uAlpineCap = this.outerGroundAlpineUniform;
            shader.uniforms.uDryGrass = summerDryUniform;

            shader.vertexShader =
                'attribute float aBeach;\nattribute float aGrass;\nattribute float aRock;\nattribute float aSnow;\nvarying float vBeach;\nvarying float vGrass;\nvarying float vRock;\nvarying float vSnow;\nvarying float vTerrainH;\nvarying vec2 vWorldXZ;\nvarying float vSlope;\nvarying vec3 vWorldN;\n' +
                shader.vertexShader.replace(
                    '#include <begin_vertex>',
                    '#include <begin_vertex>\n\tvTerrainH = position.y;\n\tvWorldXZ = position.xz;\n\tvSlope = 1.0 - normal.y;\n\tvBeach = aBeach;\n\tvGrass = aGrass;\n\tvRock = aRock;\n\tvSnow = aSnow;\n\tvWorldN = normalize( mat3( modelMatrix ) * objectNormal );',
                );

            const inject = `
    // no texture out here: tree tops and rubble are this mottling, gone where a grain is under a pixel
    float grain = 1.0 - smoothstep( 1.5, 5.0, length( fwidth( vWorldXZ ) ) );
    float mottle = slopeNoise( vWorldXZ / 11.0 );
    diffuseColor.rgb *= 0.5 + mottle;
    if ( grain > 0.0 ) diffuseColor.rgb *= 1.0 + grain * ( slopeNoise( vWorldXZ / 3.1 ) - 0.5 );
    float meadowSnowHold = 1.0;
${OUTER_MOUNTAIN_SNOW_GLSL}
    snowF = clamp( mix( snowF, 1.0, vSnow ) * ( 1.0 - vGrass * ( 1.0 - smoothstep( 0.25, 0.7, uSnowCover ) ) ) * ( 1.0 - vRock * 0.85 ), 0.0, 1.0 );
    float rockTint = clamp( vRock * ( 1.0 - vGrass ) * ( 1.0 - snowF ), 0.0, 1.0 );
    diffuseColor.rgb = mix( diffuseColor.rgb, vec3( 0.62, 0.6, 0.56 ), rockTint );
    diffuseColor.rgb = mix(diffuseColor.rgb, snowCol, snowF);
    // the slopes still read under deep snow
    diffuseColor.rgb *= 1.0 - snowF * mountainZone * ( 0.4 * smoothstep( 0.1, 0.55, vSlope ) + 0.22 * mottle );
${OUTER_MOUNTAIN_LIGHTING_GLSL}
            `;

            let frag =
                'varying float vBeach;\nvarying float vGrass;\nvarying float vRock;\nvarying float vSnow;\nvarying float vTerrainH;\nvarying vec2 vWorldXZ;\nvarying float vSlope;\nvarying vec3 vWorldN;\n' +
                (slopeNoiseUniform.value ? SLOPE_GROUND_FNS_BAKED : SLOPE_GROUND_FNS) +
                'uniform float uSnowCover;\nuniform float uAlpineCap;\nuniform float uDryGrass;\n' +
                // after the painted colours (color_fragment), so snow covers them
                shader.fragmentShader.replace('#include <color_fragment>', `#include <color_fragment>${inject}`);

            // Keep Three's chunk boundaries stable; only assign once so the compiler
            // sees a single coherent shader.
            shader.fragmentShader = frag;
        };

        material.customProgramCacheKey = () => `outer-meadow-snowonly-v20-${groundDetailCacheKey(
            groundMaterialProfile(),
        )}`;
        material.needsUpdate = true;
    }

    /**
     * The outer world's grass = the battlefield's grass: same texture, same
     * tile size, phase-aligned so the pattern continues across the border.
     * BOARD_TONE matches the board's average brightness (its painted macro
     * layer darkens it slightly). On the mountains the rock texture takes
     * over (by height and slope), with plain white snow above.
     */
    private async applyMeadowTexture(
        material: MeshStandardMaterial,
        map: BattleMap,
        size: number,
    ): Promise<void> {
        const BOARD_TONE = 0.93;
        const profile = groundMaterialProfile();
        const tileSize = profile.detailTile;
        // Gravel shore tile — smaller than lawn so pebbles stay pebble-sized
        const shoreTile = 11;
        /** Coarser shore on mountain scree pockets (same texture as lake gravel) */
        const shoreMountainTile = 38;
        const rockTile = 34; // legacy rock tile scale
        const rockPhotoTile = PHOTO_BLEND.rock.worldScale;
        // High and ultra: sand in the shallows, gravel below it, darker with depth,
        // wet bank and shore foam. Ultra adds the caustics on the bed.
        const lakeBedLayers = this.quality === 'ultra' || this.quality === 'high';
        const lakeCaustics = this.quality === 'ultra';
        // Medium: the same floor and bank shading with no texture and no noise
        const lakeLite = this.quality === 'medium';
        const [grass, rockPack, shore, sand, grassVariants] = await Promise.all([
            loadGrassTextures(this.look.soil),
            loadRockTextures(),
            loadWorldTexture(shoreAlbedoUrl()),
            lakeBedLayers ? loadWorldTexture(sandAlbedoUrl()) : Promise.resolve(null),
            // the board's grass variants continue out here (high/ultra)
            loadGrassVariantTextures(this.look.soil),
        ]);
        if (!grass?.albedo) return;
        const { albedo, normal } = grass;
        const rock = rockPack?.albedo ?? null;
        const rockNormal = rock ? (rockPack?.normal ?? null) : null;
        const rockPhoto1 = rockPack?.variants[0] ?? null;
        const rockPhoto2 = rockPack?.variants[1] ?? null;
        // Outer meadow: lighter photo accents only (no dark seamless photo-2)
        // the variants replace the photo accents here too (and keep the shader inside 16 textures)
        const photoGrass =
            !grassVariants && grass.variants[0] && grass.variants[1]
                ? ([grass.variants[0], grass.variants[1]] as const)
                : null;
        const frac = (v: number) => ((v % 1) + 1) % 1;
        const configure = (tex: NonNullable<typeof albedo>) => {
            tex.wrapS = tex.wrapT = RepeatWrapping;
            tex.repeat.set(size / tileSize, size / tileSize);
            tex.offset.set(frac(map.halfW / tileSize), frac(map.halfH / tileSize));
            tex.anisotropy = profile.anisotropy;
        };
        configure(albedo);
        albedo.colorSpace = SRGBColorSpace;
        material.map = albedo;
        if (normal) {
            configure(normal);
            material.normalMap = normal;
            const n = profile.normalScale;
            material.normalScale = new Vector2(n, n);
        }
        if (rock) {
            rock.wrapS = rock.wrapT = RepeatWrapping;
            rock.colorSpace = SRGBColorSpace;
            rock.anisotropy = profile.anisotropy;
        }
        if (rockNormal) {
            rockNormal.wrapS = rockNormal.wrapT = RepeatWrapping;
            rockNormal.anisotropy = profile.anisotropy;
        }
        for (const rp of [rockPhoto1, rockPhoto2]) {
            if (!rp) continue;
            rp.wrapS = rp.wrapT = RepeatWrapping;
            rp.colorSpace = SRGBColorSpace;
            rp.anisotropy = profile.anisotropy;
        }
        if (shore) {
            shore.wrapS = shore.wrapT = RepeatWrapping;
            shore.colorSpace = SRGBColorSpace;
            shore.anisotropy = profile.anisotropy;
        }
        if (sand) {
            sand.wrapS = sand.wrapT = RepeatWrapping;
            sand.colorSpace = SRGBColorSpace;
            sand.anisotropy = profile.anisotropy;
        }
        if (grassVariants) {
            for (const v of [grassVariants.lush, grassVariants.dry, grassVariants.sparse]) {
                v.wrapS = v.wrapT = RepeatWrapping;
                v.colorSpace = SRGBColorSpace;
                v.anisotropy = profile.anisotropy;
            }
        }
        for (const v of grass.variants) {
            v.wrapS = v.wrapT = RepeatWrapping;
            v.colorSpace = SRGBColorSpace;
            v.anisotropy = profile.anisotropy;
            v.repeat.set(size / tileSize, size / tileSize);
            v.offset.set(frac(map.halfW / tileSize), frac(map.halfH / tileSize));
        }
        material.color.setRGB(...(this.look.soil ? this.look.soil.tint : this.look.groundTint));
        const useDetail = profile.detailStrength > 0;
        const hex = profile.hexTile;
        const hexDetail = hex && profile.hexDetail;
        const hexNormals = hex && profile.hexNormals;
        const bomb = useDetail && profile.textureBomb && !hex;
        // Hex grid in the board's lawn UV: the meadow's UV (with the phase offset
        // above) is (x + size/2) / tile + frac(halfW / tile) along x and the same
        // with halfH / −z along v; the board's is (x + halfW) / tile. The shift
        // maps one onto the other, so the hex cells continue across the border.
        const hexShift = new Vector2(
            map.halfW / tileSize - size / (2 * tileSize) - frac(map.halfW / tileSize),
            map.halfH / tileSize - size / (2 * tileSize) - frac(map.halfH / tileSize),
        );
        // Soften the flat BOARD_TONE dim on HQ so meadow grass pops with the board.
        const toneMix = 0.35 + 0.65 * profile.macroStrength;
        material.onBeforeCompile = (shader) => {
            if (rock) shader.uniforms.uRock = { value: rock };
            if (rockNormal) shader.uniforms.uRockNormal = { value: rockNormal };
            if (rockPhoto1) shader.uniforms.uRockPhoto1 = { value: rockPhoto1 };
            if (rockPhoto2) shader.uniforms.uRockPhoto2 = { value: rockPhoto2 };
            if (photoGrass) {
                shader.uniforms.uPhotoGrass1 = { value: photoGrass[0] };
                shader.uniforms.uPhotoGrass2 = { value: photoGrass[1] };
            }
            if (shore) shader.uniforms.uShore = { value: shore };
            if (sand) shader.uniforms.uSand = { value: sand };
            shader.uniforms.uLakeBed = this.lakeBedUniform;
            shader.uniforms.uLakeDepthTex = this.lakeDepthTexUniform;
            shader.uniforms.uLakeDepthSpan = this.lakeDepthSpanUniform;
            shader.uniforms.uLakeTime = this.lakeTimeUniform;
            shader.uniforms.uLakeFreeze = this.waterFreezeUniform ?? { value: 0 };
            shader.uniforms.uSnowCover = { value: this.groundSnowCover };
            this.outerGroundSnowUniform = shader.uniforms.uSnowCover as { value: number };
            shader.uniforms.uAlpineCap = this.outerGroundAlpineUniform;
            shader.uniforms.uDryGrass = summerDryUniform;
            if (useDetail) {
                shader.uniforms.uDetailScale = { value: profile.detailScale };
                shader.uniforms.uDetailStrength = { value: profile.detailStrength };
            }
            bindCloseTileUniforms(shader.uniforms as Record<string, { value: unknown }>, profile);
            if (hex) shader.uniforms.uHexShift = { value: hexShift };
            if (grassVariants) {
                shader.uniforms.uGrassLush = { value: grassVariants.lush };
                shader.uniforms.uGrassDry = { value: grassVariants.dry };
                shader.uniforms.uGrassSparse = { value: grassVariants.sparse };
            }
            shader.vertexShader =
                'attribute float aBeach;\nattribute float aShore;\nattribute float aScree;\nattribute float aMoss;\nattribute float aGrass;\nattribute float aRock;\nattribute float aSnow;\nvarying float vBeachV;\nvarying float vShore;\nvarying float vScree;\nvarying float vMoss;\nvarying float vGrass;\nvarying float vRock;\nvarying float vSnow;\nvarying float vTerrainH;\nvarying vec2 vWorldXZ;\nvarying float vSlope;\nvarying vec3 vWorldN;\n' +
                shader.vertexShader.replace(
                    '#include <begin_vertex>',
                    '#include <begin_vertex>\n\tvTerrainH = position.y;\n\tvWorldXZ = position.xz;\n\tvSlope = 1.0 - normal.y;\n\tvBeachV = aBeach;\n\tvShore = aShore;\n\tvScree = aScree;\n\tvMoss = aMoss;\n\tvGrass = aGrass;\n\tvRock = aRock;\n\tvSnow = aSnow;\n\tvWorldN = normalize( mat3( modelMatrix ) * objectNormal );',
                );
            shader.vertexShader = closeTileVertexShader(shader.vertexShader, profile);
            let inject = `
    diffuseColor.rgb *= mix( 1.0, ${BOARD_TONE.toFixed(2)}, ${toneMix.toFixed(2)} );`;
            if (profile.closeRepeat > 1.01) {
                inject += closeTileInjectGlsl(profile, hex, grassVariants ? 'lawnSample( ' : 'hexTileRGB( map, ');
            } else {
                inject += closeTileWeightFallbackGlsl(profile);
            }
            if (bomb) {
                inject += textureBombGlsl((uv) => closeTileSampleGlsl(profile, uv));
            }
            if (useDetail) {
                // in the board's lawn UV, so the scaled detail runs on across the border
                const lawnUv = hex ? '( vMapUv + uHexShift )' : 'vMapUv';
                const detailUv = profile.closeRepeat > 1.01 ? `mix( ${lawnUv}, closeUv, closeW )` : lawnUv;
                if (hexDetail) {
                    inject += `
    vec3 detailAlb = hexTileRGB( map, ${detailUv} * uDetailScale );
    diffuseColor.rgb = mix(diffuseColor.rgb, diffuseColor.rgb * detailAlb * 2.0, uDetailStrength);`;
                } else if (profile.closeRepeat > 1.01) {
                    inject += `
    vec3 detailAlb = texture2D(map, ${detailUv} * uDetailScale).rgb;
    diffuseColor.rgb = mix(diffuseColor.rgb, diffuseColor.rgb * detailAlb * 2.0, uDetailStrength);`;
                } else {
                    inject += `
    vec3 detailAlb = texture2D(map, ${detailUv} * uDetailScale).rgb;
    diffuseColor.rgb = mix(diffuseColor.rgb, diffuseColor.rgb * detailAlb * 2.0, uDetailStrength);`;
                }
            }
            if (photoGrass) {
                const pgClose =
                    profile.closeRepeat > 1.01
                        ? `
    float pgSoft = softBlobMask( vMapUv, 1.15, 0.28, 0.12 );
    vec2 pgUv = vMapUv * 3.4;
    float pgWhich = fract( sin( dot( floor( vMapUv * 1.15 ), vec2( 12.9898, 78.233 ) ) ) * 43758.5453 );
    vec3 pgTex = mix(
        texture2D( uPhotoGrass1, pgUv ).rgb,
        texture2D( uPhotoGrass2, pgUv.yx * 1.07 + 0.21 ).rgb,
        step( 0.5, pgWhich ) );
    float pgLum = max( dot( pgTex, vec3( 0.299, 0.587, 0.114 ) ), 0.08 );
    vec3 pgDetail = pgTex / pgLum;
    float pgAmt = pgSoft * 0.55 * mix( 1.0, 0.08, closeW );
    diffuseColor.rgb = mix( diffuseColor.rgb, diffuseColor.rgb * pgDetail, pgAmt );`
                        : `
    float pgSoft = softBlobMask( vMapUv, 1.15, 0.28, 0.12 );
    vec2 pgUv = vMapUv * 3.4;
    float pgWhich = fract( sin( dot( floor( vMapUv * 1.15 ), vec2( 12.9898, 78.233 ) ) ) * 43758.5453 );
    vec3 pgTex = mix(
        texture2D( uPhotoGrass1, pgUv ).rgb,
        texture2D( uPhotoGrass2, pgUv.yx * 1.07 + 0.21 ).rgb,
        step( 0.5, pgWhich ) );
    float pgLum = max( dot( pgTex, vec3( 0.299, 0.587, 0.114 ) ), 0.08 );
    vec3 pgDetail = pgTex / pgLum;
    diffuseColor.rgb = mix( diffuseColor.rgb, diffuseColor.rgb * pgDetail, pgSoft * 0.55 );`;
                inject += `
    // Photo accents fade when zoomed in — keep close lawn uniform
${pgClose}`;
            }
            // the board's average lawn tone (OUTER_LAWN_TINT), fading in past the board edge;
            // after the close-up tile, which would otherwise swap it back out near the camera
            inject += `
    float otPast = length( max( abs( vWorldXZ ) - vec2( ${map.halfW.toFixed(1)}, ${map.halfH.toFixed(1)} ), 0.0 ) );
    diffuseColor.rgb *= mix( vec3( 1.0 ), ${OUTER_LAWN_TINT_GLSL}, mix( ${OUTER_LAWN_EDGE[profile.tier].toFixed(2)}, 1.0, smoothstep( ${OUTER_LAWN_FADE.from.toFixed(1)}, ${OUTER_LAWN_FADE.to.toFixed(1)}, otPast ) ) );`;
            if (shore) {
                inject += `
    // gravel shore where the geometry says so: lake banks + rare dry patches
${texRGBWhere('shoreTex', 'vBeach > 0.0', 'uShore', `vWorldXZ / ${shoreTile.toFixed(1)}`, hexDetail)}    diffuseColor.rgb = mix(diffuseColor.rgb, shoreTex, vBeach);`;
                if (sand) {
                    inject += `
    // lake beds: sand on the bank and in the shallows, gravel through the middle,
    // everything under the water darker and cooler with depth, a wet bank and
    // lapping foam${lakeCaustics ? ', caustics on the shallow bed' : ''}
    float lbDepth = ${WATER_LEVEL_Y.toFixed(2)} - vTerrainH;
    bool lbNear = vBeach > 0.001 || lbDepth > -0.7;
${texRGBWhere('lbSandTex', 'lbNear', 'uSand', `vWorldXZ / ${LAKE_SAND_TILE.toFixed(1)}`, hexDetail)}${texRGBWhere('lbGravelBig', 'lbNear', 'uShore', `vWorldXZ / ${LAKE_GRAVEL_BIG_TILE.toFixed(1)} + vec2(0.37, 0.61)`, hexDetail)}    // how big the lake here is (0 pond .. 1 big lake): small water gets calmer shores
    float lbLakeSize = smoothstep(${LAKE_SIZE_SMALL.toFixed(2)}, ${LAKE_SIZE_BIG.toFixed(2)}, texture2D(uLakeDepthTex, (vWorldXZ + uLakeDepthSpan) / (2.0 * uLakeDepthSpan)).g);
    // only near water (or on a gravel patch) does any of this change the colour
    if (lbNear) {
        float lbSand = vBeach * (1.0 - smoothstep(0.3, 2.4, lbDepth)) * uLakeBed;
        diffuseColor.rgb = mix(diffuseColor.rgb, lbSandTex, lbSand);
        // the floor itself: not one gravel. Three noise scales pick where the stones
        // repeat at a second size, where brown silt settles in the deeper parts, and
        // which stones run blue-grey, rusty or algae green (the silt is the sand tile, darkened and browned)
        float lbUnder = smoothstep(0.1, 0.5, lbDepth) * uLakeBed;
        float lbA = lfNoise(vWorldXZ * 0.045 + 3.1);
        float lbB = lfNoise(vWorldXZ * 0.13 + 17.7);
        float lbC = lfNoise(vWorldXZ * 0.37 + 41.3);
        diffuseColor.rgb = mix(diffuseColor.rgb, lbGravelBig, lbUnder * (1.0 - lbSand) * 0.55 * smoothstep(0.3, 0.7, lbB));
        // silt follows the depth: it fills the floor below about a metre and a half, so
        // the stones stay up by the coast. Noise only roughens where the edge runs.
        float lbRag = (lfNoise(vWorldXZ * 0.16 + 5.7) * 0.6 + lfNoise(vWorldXZ * 0.45 + 23.3) * 0.4 - 0.5) * ${LAKE_SILT_RAG.toFixed(2)};
        float lbSilt = smoothstep(${LAKE_SILT_FROM.toFixed(2)}, ${(LAKE_SILT_FROM + 0.9).toFixed(2)}, lbDepth + lbRag) * lbUnder;
        vec3 lbSiltCol = lbSandTex * vec3(0.66, 0.52, 0.38) * (0.84 + 0.32 * lbC);
        diffuseColor.rgb = mix(diffuseColor.rgb, lbSiltCol, lbSilt * 0.92);
        // the coloured stones live in the gravel, so they thin out where silt takes over
        vec3 lbTint = mix(vec3(1.0), vec3(0.74, 0.88, 1.10), smoothstep(0.55, 0.80, lbB));
        lbTint = mix(lbTint, vec3(1.10, 0.90, 0.68), smoothstep(0.55, 0.82, lbC) * 0.85);
        lbTint = mix(lbTint, vec3(0.82, 1.04, 0.76), smoothstep(0.62, 0.85, lfNoise(vWorldXZ * 0.09 + 91.0)) * smoothstep(0.3, 1.5, lbDepth));
        diffuseColor.rgb *= mix(vec3(1.0), lbTint, lbUnder * (1.0 - lbSilt));
        diffuseColor.rgb *= mix(vec3(1.0), vec3(0.34, 0.5, 0.56), smoothstep(0.3, 6.5, lbDepth) * uLakeBed);
        // wet bank: just above the waterline the sand is darker, drying out upward
        float lbWet = (1.0 - smoothstep(0.0, 0.55, -lbDepth)) * step(-0.55, lbDepth) * lbSand;
        diffuseColor.rgb *= 1.0 - 0.28 * lbWet;
        // lapping foam: a broken white line that surges up and back along the shore
        float lbSurge = lakeShoreSurge(vWorldXZ, uLakeTime) * mix(${LAKE_SMALL_SURGE.toFixed(2)}, 1.0, lbLakeSize);
        float lbFoam = lakeFoam(vWorldXZ, uLakeTime, lbDepth, lbSurge) * mix(${LAKE_SMALL_FOAM.toFixed(2)}, 1.0, lbLakeSize) * uLakeBed * (1.0 - smoothstep(0.0, 0.5, uLakeFreeze));
        diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.93, 0.97, 0.98), lbFoam * 0.9);${lakeCaustics
                            ? `
        // caustics: sunlit net on the bed where the water is shallow, gone with depth and under ice
        float lbCaus = lakeCaustics(vWorldXZ, uLakeTime)
            * smoothstep(0.05, 0.45, lbDepth) * (1.0 - smoothstep(1.6, 4.5, lbDepth))
            * uLakeBed * (1.0 - smoothstep(0.0, 0.5, uLakeFreeze));
        diffuseColor.rgb += lbCaus * vec3(0.50, 0.48, 0.34);`
                            : ''
                        }
    }`;
                } else if (lakeLite) {
                    inject += `
    // lake beds (medium): the floor goes cool and dark with depth, the bank is wet
    // just above the waterline, and a thin static white line marks the edge —
    // no texture and no noise
    float lbDepth = ${WATER_LEVEL_Y.toFixed(2)} - vTerrainH;
    if (lbDepth > -0.7) {
        diffuseColor.rgb *= mix(vec3(1.0), vec3(0.34, 0.5, 0.56), smoothstep(0.3, 6.5, lbDepth) * uLakeBed);
        float lbWet = (1.0 - smoothstep(0.0, 0.55, -lbDepth)) * step(-0.55, lbDepth) * vBeach;
        diffuseColor.rgb *= 1.0 - 0.28 * lbWet * uLakeBed;
        float lbLine = (1.0 - smoothstep(0.0, 0.12, abs(lbDepth + 0.04))) * uLakeBed * (1.0 - smoothstep(0.0, 0.5, uLakeFreeze));
        diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.93, 0.97, 0.98), lbLine * 0.7);
    }`;
                }
            }
            // meadow hills get the same drier / browner hillsides as the board; the mountains keep their own rock
            inject += slopeGroundGlsl({
                worldPos: 'vec3( vWorldXZ.x, vTerrainH, vWorldXZ.y )',
                worldNormal: 'vWorldN',
                earth: null,
                rock: null,
                fade: '1.0 - smoothstep( 10.0, 30.0, vTerrainH )',
            });
            inject += WINTER_BARE_GROUND_GLSL;
            inject += `${SNOW_SLOPE_HOLD_GLSL}
    float meadowSnowHold = snowSlopeHold;
${OUTER_MOUNTAIN_SNOW_GLSL}
    float rockF = 0.0;`;
            if (rock) {
                inject += `
${ROCK_TRIPLANAR_GLSL}
${rockNormal ? rockNormalWorldGlsl(rockTile) : '    vec3 rnWorld = rkN;'}
${ROCK_SNOW_GLSL}
    rockF = max(rkUnder * (1.0 - snowF), cliffStrip * (0.14 + breakup * 0.4) * mix(0.1, 0.65, deepWinter));
    // Authored paint: force rock / suppress rock for grass shelves
    rockF = clamp( mix( rockF, 1.0, vRock ) * ( 1.0 - vGrass ), 0.0, 1.0 );
    float rkBumpF = clamp( mix( rkUnder, 1.0, vRock ) * ( 1.0 - vGrass ), 0.0, 1.0 );
    snowF = clamp( mix( snowF, 1.0, vSnow ) * ( 1.0 - vGrass * ( 1.0 - smoothstep( 0.25, 0.7, uSnowCover ) ) ) * ( 1.0 - vRock * 0.85 ), 0.0, 1.0 );
    vec3 rockCol = vec3( 0.0 );
    if ( rockF > 0.0 ) {
    rockCol = rockTri( uRock, ${rockTile.toFixed(1)} );
${ROCK_MACRO_GLSL}
    rockCol *= mix(vec3(1.0), vec3(0.42, 0.4, 0.38), deepWinter * mountainZone);`;
                if (rockPhoto1) {
                    const rk = PHOTO_BLEND.rock;
                    inject += `
    vec2 rockUv = vWorldXZ / ${rockPhotoTile.toFixed(1)};
    float rockSoft = softBlobMask( rockUv, ${rk.cellScale.toFixed(2)}, ${rk.density.toFixed(2)}, ${rk.radius.toFixed(2)} );
    float rWhich = fract( sin( dot( floor( rockUv * 0.85 ), vec2( 91.7, 53.1 ) ) ) * 43758.5453 );
    vec3 rockPhoto = rockTri( uRockPhoto1, ${(rockPhotoTile / rk.uvScale).toFixed(2)} );`;
                    if (rockPhoto2) {
                        inject += `
    rockPhoto = mix( rockPhoto, rockTri( uRockPhoto2, ${(rockPhotoTile / 1.25).toFixed(2)} ), step( 0.5, rWhich ) );`;
                    }
                    inject += `
    float rpLum = max( dot( rockPhoto, vec3( 0.299, 0.587, 0.114 ) ), 0.08 );
    rockCol = mix( rockCol, rockCol * ( rockPhoto / rpLum ), rockSoft * ${rk.strength.toFixed(2)} );`;
                }
                inject += `
    }
    diffuseColor.rgb = mix(diffuseColor.rgb, rockCol, rockF);`;
                if (shore) {
                    inject += `
    // scree pockets: shore gravel (small stones piled in concave gullies)
    float screeShow = clamp( vScree * mountainZone * ( 1.0 - snowF ), 0.0, 1.0 );
${texRGBWhere('gravelCol', 'screeShow > 0.0', 'uShore', `vWorldXZ / ${shoreMountainTile.toFixed(1)}`, hexDetail)}    diffuseColor.rgb = mix( diffuseColor.rgb, gravelCol, screeShow * max( rockF, 0.3 ) );`;
                }
                inject += `
    // moss: mid-elevation cliffs/crevices only (~40–100 wu), baked in aMoss
    float midAlt = smoothstep( 40.0, 62.0, vTerrainH ) * ( 1.0 - smoothstep( 100.0, 124.0, vTerrainH ) );
    float mossShow = clamp( vMoss * ( 0.38 + 0.22 * breakup ) * midAlt, 0.0, 1.0 );
    // same snow tint as the board (see map.ts) so the field edge matches
    diffuseColor.rgb = mix(diffuseColor.rgb, snowCol, snowF);
    diffuseColor.rgb = mix( diffuseColor.rgb, mossDetail( vMapUv * vec2( 1.18, 0.92 ) ), mossShow * ( 1.0 - snowF ) * 0.82 );
${OUTER_MOUNTAIN_LIGHTING_GLSL}`;
            } else {
                inject += `
    snowF = clamp( mix( snowF, 1.0, vSnow ) * ( 1.0 - vGrass * ( 1.0 - smoothstep( 0.25, 0.7, uSnowCover ) ) ) * ( 1.0 - vRock * 0.85 ), 0.0, 1.0 );
    diffuseColor.rgb = mix(diffuseColor.rgb, snowCol, snowF);
${OUTER_MOUNTAIN_LIGHTING_GLSL}`;
            }
            const needBlob = !!(photoGrass || rockPhoto1);
            let frag =
                'varying float vBeachV;\nvarying float vShore;\nfloat vBeach;\nvarying float vScree;\nvarying float vMoss;\nvarying float vGrass;\nvarying float vRock;\nvarying float vSnow;\nvarying float vTerrainH;\nvarying vec2 vWorldXZ;\nvarying float vSlope;\nvarying vec3 vWorldN;\n' +
                (rock ? 'uniform sampler2D uRock;\n' : '') +
                (rockNormal ? 'uniform sampler2D uRockNormal;\n' : '') +
                (rockPhoto1 ? 'uniform sampler2D uRockPhoto1;\n' : '') +
                (rockPhoto2 ? 'uniform sampler2D uRockPhoto2;\n' : '') +
                (photoGrass ? 'uniform sampler2D uPhotoGrass1;\nuniform sampler2D uPhotoGrass2;\n' : '') +
                (shore ? 'uniform sampler2D uShore;\n' : '') +
                (sand ? 'uniform sampler2D uSand;\n' : '') +
                (sand || lakeLite ? 'uniform float uLakeBed;\n' : '') +
                (lakeLite ? 'uniform float uLakeFreeze;\n' : '') +
                (sand ? 'uniform float uLakeTime;\nuniform float uLakeFreeze;\nuniform sampler2D uLakeDepthTex;\nuniform float uLakeDepthSpan;\n' + LAKE_FOAM_FNS_GLSL : '') +
                (useDetail ? 'uniform float uDetailScale;\nuniform float uDetailStrength;\n' : '') +
                closeTileUniformDecls(profile) +
                (hex ? HEX_TILE_UNIFORM_DECL + HEX_TILE_FNS : '') +
                (grassVariants ? 'uniform sampler2D uGrassLush;\nuniform sampler2D uGrassDry;\nuniform sampler2D uGrassSparse;\n' : '') +
                (rock ? ROCK_TRIPLANAR_FNS : '') +
                SLOPE_GROUND_FNS +
                'uniform float uSnowCover;\nuniform float uAlpineCap;\nuniform float uDryGrass;\n' +
                (needBlob ? SOFT_BLOB_MASK_GLSL : '') +
                shader.fragmentShader.replace(
                    '#include <map_fragment>',
                    // gravel/sand weight: the lake part fades up the bank by the
                    // pixel's own height, so the edge follows the ground's contour
                    // instead of the triangles the per-vertex value was sampled on
                    `${grassVariants ? grassVariantsMapFragment('vec3( vWorldXZ.x, vTerrainH, vWorldXZ.y )') : hex ? HEX_MAP_FRAGMENT_GLSL : '#include <map_fragment>'}
    vBeach = max(vShore * (1.0 - smoothstep(0.1, 1.2, vTerrainH)), vBeachV);${inject}`,
                );
            if (rock) {
                frag = frag.replace(
                    '#include <map_pars_fragment>',
                    `#include <map_pars_fragment>\n${MOSS_DETAIL_FN_GLSL}`,
                );
            }
            // the variant lawn read needs `map`, so it goes in after map_pars declares it
            if (grassVariants) {
                frag = frag.replace(
                    '#include <map_pars_fragment>',
                    `#include <map_pars_fragment>\n${grassVariantsGlsl(grassVariantsMeadowEdge(map.halfW, map.halfH))}`,
                );
            }
            if (useDetail && normal) {
                const detailNRead = hexNormals
                    ? 'hexTileNormal( normalMap, ( vMapUv + uHexShift ) * uDetailScale )'
                    : `texture2D( normalMap, ${hex ? '( vMapUv + uHexShift )' : 'vMapUv'} * uDetailScale ).xyz * 2.0 - 1.0`;
                const closeNRead = hexNormals
                    ? 'hexTileNormalGrad( normalMap, ( vMapUv + uHexShift ) * uCloseRepeat, closeDx, closeDy )'
                    : `textureGrad( normalMap, ${hex ? '( vMapUv + uHexShift )' : 'vMapUv'} * uCloseRepeat, closeDx, closeDy ).xyz * 2.0 - 1.0`;
                let normalInject = `#include <normal_fragment_maps>
\tvec3 detailN = ${detailNRead};
\tdetailN.xy *= uDetailStrength;
\tnormal = normalize( vec3( normal.xy + detailN.xy, normal.z ) );`;
                if (profile.closeRepeat > 1.01) {
                    normalInject += `
\tif ( closeW > 0.0 ) {
\t\tvec3 closeN = ${closeNRead};
\t\tnormal = normalize( mix( normal, closeN, closeW ) );
\t}`;
                }
                frag = frag.replace('#include <normal_fragment_maps>', normalInject);
            }
            if (hexNormals && normal) frag = frag.replace('#include <normal_fragment_maps>', hexNormalFragmentMapsGlsl());
            // rock bumps where the rock shows (after the grass normal, which they replace there)
            if (rockNormal) {
                frag = frag.replace(
                    '#include <clearcoat_normal_fragment_begin>',
                    `${ROCK_NORMAL_APPLY_GLSL}\n#include <clearcoat_normal_fragment_begin>`,
                );
            }
            if (profile.roughnessFromAlbedo) {
                frag = frag.replace(
                    '#include <roughnessmap_fragment>',
                    `#include <roughnessmap_fragment>
\tfloat grassLum = dot( diffuseColor.rgb, vec3( 0.299, 0.587, 0.114 ) );
\troughnessFactor = clamp( roughnessFactor + ( 0.42 - grassLum ) * 0.22, 0.62, 0.98 );`,
                );
            }
            shader.fragmentShader = frag;
        };
        material.customProgramCacheKey = () =>
            `outer-meadow-v57-ot${OUTER_LAWN_TINT_GLSL.replace(/[^0-9.]/g, '')}-${OUTER_LAWN_FADE.from}-${OUTER_LAWN_FADE.to}-e${OUTER_LAWN_EDGE[profile.tier]}-${map.halfW}x${map.halfH}-slope-snowhold${hex ? '-hexx' : ''}${grassVariants ? `-gv${JSON.stringify(GRASS_VARIANTS).replace(/[^0-9.]/g, '')}-${map.halfW}x${map.halfH}` : ''}${rock ? '-rock-tri' : ''}${rockNormal ? `-rn${ROCK_NORMAL_STRENGTH}` : ''}${rock ? `-rs${ROCK_SNOW.from}-${ROCK_SNOW.to}-${ROCK_SNOW.breakup}-${ROCK_SNOW.strength}-${ROCK_SNOW.burialFill}` : ''}${rock ? `-rm${ROCK_MACRO.tile}-${ROCK_MACRO.albedo}-${ROCK_MACRO.contrast}-${ROCK_MACRO.normal}-${ROCK_MACRO.strata}-${ROCK_MACRO.strataHeight}` : ''}${rockPhoto1 ? '-rp' : ''}${photoGrass ? '-pgmild' : ''}${shore ? '-scree-moss' : ''}${sand ? (lakeCaustics ? '-lakebed3-caus' : '-lakebed3') : lakeLite ? '-lakelite' : ''}-shorepx-matpaint-t${shoreTile}-m${shoreMountainTile}-${groundDetailCacheKey(profile)}`;
        material.needsUpdate = true;
    }

    /**
     * Trees, bushes — forest belt + a few on the battlefield.
     * High: dense low-poly forest. Ultra: same density with Tripo mid-poly GLBs.
     */
    private createForest(map: BattleMap, rng: () => number): void {
        const s = THEME.scenery;
        const dens = this.density;
        const hq = sceneryHqVegetation(this.quality);
        // Forest / props only inside the crest — past d=500 is culled (unseen).
        const margin = Math.min(dens.margin * this.os, this.reach - 10 * this.os);
        const acceptBase = dens.acceptBase;
        // forest measured from the playable edge so trees sit on the rim;
        // keepOut matches the pre-rim clearance (~2 tiles) so the wall isn't
        // tighter than the old board-edge forest
        const rimW = map.size.rimCells * CELL;
        const forestHalfW = map.halfW - rimW;
        const forestHalfH = map.halfH - rimW;
        const keepOut = 8;
        const beltFar = Math.min(dens.beltFar * this.os, this.reach - 20 * this.os);

        const distOut = (x: number, z: number) =>
            Math.max(Math.abs(x) - forestHalfW, Math.abs(z) - forestHalfH, 0);

        /** random grassy point outside the field (never on mountain stone / past crest) */
        const forestSpot = (maxHeight: number): { x: number; z: number } => {
            // at sea: on the islands' grass only, about one tree in four (the rest go under the
            // water, out of sight — the counts are made for a whole forest belt)
            if (this.seaWorld) {
                return this.seaWorld.forestSpot(rng, (x, z) => !this.plantClearedAt(x, z) && this.isGrassy(x, z), waterGroundAt, {
                    x: (map.halfW + 300) * (rng() < 0.5 ? -1 : 1),
                    z: (rng() * 2 - 1) * map.halfH,
                });
            }
            // now and then a spot on one of the alms, so they are not bare
            if (this.almSites.length > 0 && rng() < 0.04) {
                const site = this.almSites[Math.floor(rng() * this.almSites.length)]!;
                const a = rng() * Math.PI * 2;
                const r = Math.sqrt(rng()) * ALM_RADIUS * 0.85;
                return { x: site.x + Math.cos(a) * r, z: site.z + Math.sin(a) * r };
            }
            const tries = dens.outer >= 5 ? 80 : 24;
            for (let attempt = 0; attempt < tries; attempt++) {
                // ultra: near wall + mid meadow + far green foothills
                let sampleMargin = margin;
                if (dens.outer >= 5) {
                    const roll = rng();
                    if (roll < 0.34) sampleMargin = 140 * this.os; // board-edge wall
                    else if (roll < 0.55) sampleMargin = 280 * this.os; // mid meadow
                    else sampleMargin = margin; // green pockets toward mountains
                }
                sampleMargin = Math.min(sampleMargin, this.reach - 10 * this.os);
                const x = (rng() * 2 - 1) * (forestHalfW + sampleMargin);
                const z = (rng() * 2 - 1) * (forestHalfH + sampleMargin);
                if (pastBoard(map.halfW, map.halfH, x, z) >= this.reach) continue;
                const d = distOut(x, z);
                if (d < keepOut) continue;
                const h = this.terrainHeight(x, z);
                if (h > maxHeight) continue;
                if (h < -0.4) continue; // no trees in the lakes
                if (!this.isGrassy(x, z)) continue; // no trees on rock/snow
                if (this.plantClearedAt(x, z)) continue;
                if (this.quality === 'low' && groundY(x, z) < -0.4) continue; // the coarse land lies under water here
                // thin near the field, dense toward foothills, easing out past
                // beltFar (the crest cut above stops it for good)
                const belt =
                    smooth01((d - dens.beltNear * this.os) / (dens.beltRamp * this.os)) *
                    (1 - smooth01((d - beltFar) / (80 * this.os)));
                if (rng() > acceptBase + belt * (1 - acceptBase)) continue;
                return { x, z };
            }
            // fallback: any grassy outer point inside the crest
            for (let attempt = 0; attempt < 80; attempt++) {
                const x = (rng() * 2 - 1) * (forestHalfW + margin);
                const z = (rng() * 2 - 1) * (forestHalfH + margin);
                if (pastBoard(map.halfW, map.halfH, x, z) >= this.reach) continue;
                if (distOut(x, z) < keepOut) continue;
                if (this.terrainHeight(x, z) < -0.4) continue;
                if (!this.isGrassy(x, z)) continue;
                if (this.plantClearedAt(x, z)) continue;
                return { x, z };
            }
            // last resort (should be rare) — still inside crest
            for (let attempt = 0; attempt < 200; attempt++) {
                const x = (rng() * 2 - 1) * (forestHalfW + margin);
                const z = (rng() * 2 - 1) * (forestHalfH + margin);
                if (pastBoard(map.halfW, map.halfH, x, z) >= this.reach) continue;
                if (distOut(x, z) >= keepOut) return { x, z };
            }
            // spread out, so repeated fallbacks don't stack trees on one spot
            return { x: (rng() < 0.5 ? -1 : 1) * (forestHalfW + keepOut + 4 + rng() * 40), z: (rng() * 2 - 1) * forestHalfH };
        };
        // on the battlefield, but never in a base's courtyard
        const anchors = map.baseAnchors();
        const playHalfW = forestHalfW;
        const playHalfH = forestHalfH;
        const fieldSpot = (clearance: number): { x: number; z: number } => {
            for (; ;) {
                const x = (rng() * 2 - 1) * playHalfW;
                const z = (rng() * 2 - 1) * playHalfH;
                if (anchors.every((a) => Math.hypot(x - a.x, z - a.z) > a.r + clearance)) {
                    return { x, z };
                }
            }
        };
        // field relief inside, mountain terrain outside (each is 0 elsewhere)
        // (the undeformed relief: reseatGroundedDecorations measures every instance against it,
        // so placing on ground a spell already reshaped would count that change twice)
        const boardRelief = map.reliefSampler();
        const land = this.quality === 'low' ? this.outerGroundMesh?.geometry : undefined;
        // low's land is so coarse that a tree at the true height would hang over it or sink in
        const groundY = (x: number, z: number) =>
            ((land && drawnGroundHeight(land, x, z)) ?? this.terrainHeight(x, z)) + boardRelief(x, z);

        if (this.quality === 'low') {
            void this.addHqVegetation(map, rng, { forestSpot, fieldSpot, groundY }).then(() => this.rebuildAuthoredPlantMeshes());
            return;
        }

        const dummy = new Object3D();
        const color = new Color();
        const white = new Color(0xffffff);
        const lighten = (c: Color) => c.lerp(white, 0.45);
        // Ultra: bushes only on the board, the forest outside (via addHqVegetation).
        // High: Tripo on the board, billboards outside (with blob shadows).
        // Medium: billboards everywhere (no low-poly cones, no blob shadows).
        const billboardMix = this.quality === 'high' || this.quality === 'medium';
        const PINES = hq ? 0 : scaleCount(200, dens.outer * FOREST_TREES * this.look.plants.pine);
        const LEAFY = hq ? 0 : scaleCount(120, dens.outer * FOREST_TREES * this.look.plants.oak);
        const FIELD_PINES = hq ? 0 : scaleCount(3, dens.field * this.look.plants.pine);
        const FIELD_LEAFY = hq ? 0 : scaleCount(3, dens.field * this.look.plants.oak);
        const BUSHES = hq ? 0 : scaleCount(90, dens.outer * FOREST_TREES * this.look.plants.bush);
        const FIELD_BUSHES = hq ? 0 : scaleCount(22, dens.field * this.look.plants.bush);
        // horde mode widens the neutral strip into a real belt — grow a
        // forest in it so the horde has somewhere to live (pure scenery, no
        // collision; packs standing between trunks is the point). Treated
        // as on-field vegetation like FIELD_* above: zeroed on Ultra,
        // billboard/Tripo-routed on High/Medium.
        const beltHalf = (map.size.neutralRows * CELL) / 2;
        const beltWide = map.size.neutralRows > 8;
        const BELT_PINES = hq || !beltWide ? 0 : scaleCount(26, dens.field * this.look.plants.pine);
        const BELT_LEAFY = hq || !beltWide ? 0 : scaleCount(30, dens.field * this.look.plants.oak);
        const BELT_BUSHES = hq || !beltWide ? 0 : scaleCount(28, dens.field * this.look.plants.bush);
        const beltSpot = (): { x: number; z: number } => ({
            x: (rng() * 2 - 1) * (map.halfW - 8),
            z: (rng() * 2 - 1) * Math.max(0, beltHalf - 4),
        });

        // no oak or pine where units move: those spots still roll their dice, nothing is planted
        const treeCapacity = PINES + LEAFY;
        const skipDraws = (count: number) => {
            for (let n = 0; n < count; n++) rng();
        };
        const bushCapacity = BUSHES + FIELD_BUSHES + BELT_BUSHES;
        const placeProceduralTrees = treeCapacity > 0 && !billboardMix;

        let trunks: InstancedMesh | null = null;
        let cones: InstancedMesh | null = null;
        let blobs: InstancedMesh | null = null;
        let bushes: InstancedMesh | null = null;

        if (placeProceduralTrees) {
            trunks = new InstancedMesh(
                new CylinderGeometry(0.35, 0.55, 3.4, 6),
                new MeshStandardMaterial({ color: s.trunk, roughness: 0.9 }),
                treeCapacity,
            );
            cones = new InstancedMesh(
                new ConeGeometry(2.6, 6, 7),
                new MeshStandardMaterial({ color: 0xffffff, roughness: 0.85 }),
                PINES * 2,
            );
            blobs = new InstancedMesh(
                new IcosahedronGeometry(2.4, 1),
                new MeshStandardMaterial({ color: 0xffffff, roughness: 0.85, flatShading: true }),
                LEAFY * 2,
            );
            attachVegetationSnow(trunks.material as MeshStandardMaterial, { strength: 0.55 });
            attachVegetationSnow(cones.material as MeshStandardMaterial, { strength: 0.92 });
            attachVegetationSnow(blobs.material as MeshStandardMaterial, { strength: 0.92 });
            // pines stay green year-round — only the leafy (oak) canopy retints
            attachSeasonTint(blobs.material as MeshStandardMaterial);
        }
        if (bushCapacity > 0 && !billboardMix) {
            bushes = new InstancedMesh(
                new IcosahedronGeometry(1, 1),
                new MeshStandardMaterial({ color: 0xffffff, roughness: 0.9, flatShading: true }),
                bushCapacity,
            );
            attachVegetationSnow(bushes.material as MeshStandardMaterial, { strength: 0.92 });
            attachSeasonTint(bushes.material as MeshStandardMaterial);
        }

        let trunkI = 0;
        let coneI = 0;
        let blobI = 0;
        type PlantSpot = { kind: VegetationKind; x: number; z: number; sc: number };
        const farPlants: PlantSpot[] = [];
        const fieldHqPlants: PlantSpot[] = [];
        /** High: board → Tripo, outside → billboard. Medium: everything → billboard. */
        const routeBillboard = (
            onField: boolean,
            kind: VegetationKind,
            x: number,
            z: number,
            sc: number,
        ) => {
            if (this.plantClearedAt(x, z) || this.onDryPatch(x, z)) return true; // consume slot, skip place
            if (!billboardMix) return false;
            if (this.quality === 'high' && onField) fieldHqPlants.push({ kind, x, z, sc });
            else farPlants.push({ kind, x, z, sc });
            return true;
        };

        const placeTrunk = (x: number, z: number, sc: number, h: number) => {
            if (!trunks) return;
            dummy.position.set(x, h + 1.7 * sc, z);
            dummy.scale.setScalar(sc);
            dummy.rotation.set(0, rng() * Math.PI * 2, 0);
            dummy.updateMatrix();
            trunks.setMatrixAt(trunkI++, dummy.matrix);
        };

        // Always walk the counts on high (for billboard/Tripo routing) even with no procedural meshes.
        for (let i = 0; i < PINES + FIELD_PINES + BELT_PINES; i++) {
            const onField = i >= PINES;
            const { x, z } = onField
                ? i < PINES + FIELD_PINES
                    ? fieldSpot(10)
                    : beltSpot()
                : forestSpot(84);
            const sc = onField ? 0.7 + rng() * 0.5 : 0.8 + rng() * 1.1;
            if (routeBillboard(onField, 'pine', x, z, sc)) continue;
            if (!trunks || !cones) continue;
            if (onField) {
                skipDraws(4); // trunk, colour, two cones
                continue;
            }
            const h = groundY(x, z);
            placeTrunk(x, z, sc, h);
            lighten(color.set(s.pine).lerp(new Color(s.pineLight), rng()));
            for (const [ty, tsc] of [
                [3.2, 1],
                [6.2, 0.62],
            ] as const) {
                dummy.position.set(x, h + (3.4 * 0.5 + ty) * sc, z);
                dummy.scale.setScalar(sc * tsc);
                dummy.rotation.set(0, rng() * Math.PI * 2, 0);
                dummy.updateMatrix();
                cones.setMatrixAt(coneI, dummy.matrix);
                cones.setColorAt(coneI++, color);
            }
        }

        for (let i = 0; i < LEAFY + FIELD_LEAFY + BELT_LEAFY; i++) {
            const onField = i >= LEAFY;
            const { x, z } = onField
                ? i < LEAFY + FIELD_LEAFY
                    ? fieldSpot(10)
                    : beltSpot()
                : forestSpot(72);
            const sc = onField ? 0.75 + rng() * 0.55 : 0.9 + rng() * 1.2;
            if (routeBillboard(onField, 'oak', x, z, sc)) continue;
            if (!trunks || !blobs) continue;
            if (onField) {
                skipDraws(4); // trunk, colour, two crowns
                continue;
            }
            const h = groundY(x, z);
            placeTrunk(x, z, sc, h);
            lighten(color.set(s.leaf).lerp(new Color(s.leafLight), rng()));
            for (const [ox, oy, oz, bsc] of [
                [0, 4.6, 0, 1.15],
                [1.4, 3.6, 0.9, 0.7],
            ] as const) {
                dummy.position.set(x + ox * sc, h + oy * sc, z + oz * sc);
                dummy.scale.set(sc * bsc, sc * bsc * 0.85, sc * bsc);
                dummy.rotation.set(0, rng() * Math.PI * 2, 0);
                dummy.updateMatrix();
                blobs.setMatrixAt(blobI, dummy.matrix);
                blobs.setColorAt(blobI++, color);
            }
        }

        if (bushes || billboardMix) {
            let bushI = 0;
            for (let i = 0; i < BUSHES + FIELD_BUSHES + BELT_BUSHES; i++) {
                const onField = i >= BUSHES;
                const { x, z } = onField
                    ? i < BUSHES + FIELD_BUSHES
                        ? fieldSpot(5)
                        : beltSpot()
                    : forestSpot(56);
                const sc = 0.6 + rng() * 0.8;
                const kind: VegetationKind = rng() < 0.55 ? 'bushRound' : 'bushTall';
                if (routeBillboard(onField, kind, x, z, sc)) continue;
                if (!bushes) continue;
                dummy.position.set(x, groundY(x, z) + 0.45 * sc, z);
                dummy.scale.set(sc * (0.9 + rng() * 0.4), sc * 0.7, sc * (0.9 + rng() * 0.4));
                dummy.rotation.set(0, rng() * Math.PI * 2, 0);
                dummy.updateMatrix();
                bushes.setMatrixAt(bushI, dummy.matrix);
                lighten(color.set(s.leaf).lerp(new Color(s.leafLight), rng() * 0.8));
                bushes.setColorAt(bushI++, color);
            }
            if (bushes) bushes.count = bushI;
        }

        if (trunks) trunks.count = trunkI;
        if (cones) cones.count = coneI;
        if (blobs) blobs.count = blobI;

        for (const m of [trunks, cones, blobs, bushes]) {
            if (!m) continue;
            m.castShadow = true;
            m.instanceMatrix.needsUpdate = true;
            if (m.instanceColor) m.instanceColor.needsUpdate = true;
            this.group.add(m);
            if (
                (this.quality === 'high' || this.quality === 'ultra') &&
                m.material instanceof MeshStandardMaterial
            ) {
                attachHazardTint(m.material, map, { strength: 'tree' });
            }
        }

        if (farPlants.length > 0) {
            void this.placeFarBillboards(farPlants, groundY, rng, {
                shadows: this.quality !== 'medium',
            });
        }
        if (fieldHqPlants.length > 0) {
            void this.placeTripoVegetation(fieldHqPlants, groundY, rng);
        }

        // wildflowers: 3/4 outer meadow, 1/4 playable board
        const FLOWERS_TOTAL = scaleCount(280, dens.flowers); // half of former 560
        const MEADOW_FLOWERS = Math.round(FLOWERS_TOTAL * 0.75);
        const FIELD_FLOWERS = FLOWERS_TOTAL - MEADOW_FLOWERS;
        const FLOWERS = MEADOW_FLOWERS + FIELD_FLOWERS;
        const flowerGeo = new PlaneGeometry(1.1, 1.1);
        flowerGeo.rotateX(-Math.PI / 2);
        const flowers = new InstancedMesh(
            flowerGeo,
            new MeshStandardMaterial({
                map: makeFlowerTexture(),
                transparent: true,
                alphaTest: 0.4,
                roughness: 1,
                metalness: 0,
            }),
            FLOWERS,
        );
        this.flowerMaterials.push(flowers.material as MeshStandardMaterial);
        const flowerTones = THEME.terrain.flowers;
        const clearOfBases = (x: number, z: number) =>
            anchors.every((a) => Math.hypot(x - a.x, z - a.z) > a.r + 3);
        // Board flowers: 1/6 edge strip, 1/3 midfield, 1/2 anywhere.
        const EDGE_BAND = 30;
        const midHalf = Math.max((map.size.neutralRows * CELL) / 2, map.halfH * 0.22, 18);
        const boardEdgeSpot = (): { x: number; z: number } => {
            for (; ;) {
                const side = Math.floor(rng() * 4);
                let x: number;
                let z: number;
                if (side === 0) {
                    x = (rng() * 2 - 1) * (map.halfW - 2);
                    z = map.halfH - 2 - rng() * EDGE_BAND;
                } else if (side === 1) {
                    x = (rng() * 2 - 1) * (map.halfW - 2);
                    z = -map.halfH + 2 + rng() * EDGE_BAND;
                } else if (side === 2) {
                    x = map.halfW - 2 - rng() * EDGE_BAND;
                    z = (rng() * 2 - 1) * (map.halfH - 2);
                } else {
                    x = -map.halfW + 2 + rng() * EDGE_BAND;
                    z = (rng() * 2 - 1) * (map.halfH - 2);
                }
                if (clearOfBases(x, z)) return { x, z };
            }
        };
        const boardMidSpot = (): { x: number; z: number } => {
            for (; ;) {
                const x = (rng() * 2 - 1) * (map.halfW - 2);
                const z = (rng() * 2 - 1) * Math.min(midHalf, map.halfH - EDGE_BAND - 2);
                if (clearOfBases(x, z)) return { x, z };
            }
        };
        const boardRandomSpot = (): { x: number; z: number } => {
            for (; ;) {
                const x = (rng() * 2 - 1) * (map.halfW - 2);
                const z = (rng() * 2 - 1) * (map.halfH - 2);
                if (clearOfBases(x, z)) return { x, z };
            }
        };
        const meadowSpot = (): { x: number; z: number } => {
            for (; ;) {
                const x = (rng() * 2 - 1) * (forestHalfW + 260);
                const z = (rng() * 2 - 1) * (forestHalfH + 260);
                if (distOut(x, z) < 1) continue; // just outside the forest edge
                const h = this.terrainHeight(x, z);
                if (h > -0.4 && h < 5) return { x, z }; // meadow only, not in lakes
            }
        };
        // Small color-matched clumps — not large patches
        let flowerI = 0;
        const plantFlowerClump = (cx: number, cz: number, spread: number) => {
            const clumpTone = flowerTones[Math.floor(rng() * flowerTones.length)]!;
            const clump = 3 + Math.floor(rng() * 5);
            for (let f = 0; f < clump && flowerI < FLOWERS; f++) {
                const x = cx + (rng() - 0.5) * spread;
                const z = cz + (rng() - 0.5) * spread;
                const sc = 0.7 + rng() * 0.9;
                dummy.position.set(x, groundY(x, z) + 0.08, z);
                dummy.scale.setScalar(sc);
                dummy.rotation.set(0, rng() * Math.PI * 2, 0);
                dummy.updateMatrix();
                flowers.setMatrixAt(flowerI, dummy.matrix);
                color.set(rng() < 0.75 ? clumpTone : flowerTones[Math.floor(rng() * flowerTones.length)]!);
                flowers.setColorAt(flowerI++, color);
            }
        };
        while (flowerI < MEADOW_FLOWERS) {
            const center = meadowSpot();
            plantFlowerClump(center.x, center.z, 9);
        }
        const fieldEdgeEnd = MEADOW_FLOWERS + Math.round(FIELD_FLOWERS / 6);
        const fieldMidEnd = MEADOW_FLOWERS + Math.round(FIELD_FLOWERS / 2); // edge 1/6 + mid 1/3
        while (flowerI < fieldEdgeEnd) {
            const center = boardEdgeSpot();
            plantFlowerClump(center.x, center.z, 5);
        }
        while (flowerI < fieldMidEnd) {
            const center = boardMidSpot();
            plantFlowerClump(center.x, center.z, 5);
        }
        while (flowerI < FLOWERS) {
            const center = boardRandomSpot();
            plantFlowerClump(center.x, center.z, 5);
        }
        flowers.count = flowerI;
        flowers.instanceMatrix.needsUpdate = true;
        if (flowers.instanceColor) flowers.instanceColor.needsUpdate = true;
        this.group.add(flowers);
        // High+: tint petals sitting in oil/acid (medium skips — one less sample).
        if (this.quality === 'high' || this.quality === 'ultra') {
            for (const m of this.flowerMaterials) {
                attachHazardTint(m, map, { fadeAlpha: true });
            }
        }

        if (trunks && cones && blobs && bushes) {
            void this.applyForestTextures(
                trunks.material as MeshStandardMaterial,
                cones.material as MeshStandardMaterial,
                [blobs.material as MeshStandardMaterial, bushes.material as MeshStandardMaterial],
            );
        }

        if (hq) {
            void this.addHqVegetation(map, rng, {
                forestSpot,
                fieldSpot,
                groundY,
            }).then(() => {
                void this.rebuildAuthoredPlantMeshes();
            });
        } else {
            void this.rebuildAuthoredPlantMeshes();
        }

        if (floorPiecesEnabled(this.quality)) {
            void this.placeFloorPieces(map, rng, { fieldSpot, forestSpot, groundY });
        }
    }

    /** Ground clutter from floorpieces.glb — board props + a few special placements. */
    private async placeFloorPieces(
        map: BattleMap,
        rng: () => number,
        helpers: {
            fieldSpot: (clearance: number) => { x: number; z: number };
            forestSpot: (maxHeight: number) => { x: number; z: number };
            groundY: (x: number, z: number) => number;
        },
    ): Promise<void> {
        await loadFloorPieces();
        const { fieldSpot, forestSpot, groundY } = helpers;

        // One of each authored piece — shuffle so positions aren't fixed by load order.
        const ids = listFloorPieces();
        for (let i = ids.length - 1; i > 0; i--) {
            const j = Math.floor(rng() * (i + 1));
            const tmp = ids[i]!;
            ids[i] = ids[j]!;
            ids[j] = tmp;
        }

        const placements: FloorPiecePlacement[] = [];
        const pushPiece = (id: string, x: number, z: number, tilt = 0.22) => {
            const scale = floorPieceScale(id, rng);
            placements.push({
                id,
                x,
                y: groundY(x, z) - floorPieceGroundSink(scale),
                z,
                scale,
                yaw: rng() * Math.PI * 2,
                tiltX: (rng() - 0.5) * tilt,
                tiltZ: (rng() - 0.5) * tilt,
            });
        };

        for (const id of ids) {
            const { x, z } = fieldSpot(3);
            pushPiece(id, x, z);
        }

        // Same GLB set in the outer forest/meadow (replaces procedural stones/logs/mushrooms).
        const forestPool = listFloorPieces();
        const FOREST = scaleCount(this.quality === 'ultra' ? 160 : 90, this.density.meadow);
        for (let i = 0; i < FOREST && forestPool.length > 0; i++) {
            const id = forestPool[Math.floor(rng() * forestPool.length)]!;
            const { x, z } = forestSpot(40);
            pushPiece(id, x, z);
        }

        // `stone` ×4, evenly along the mid line between the two sides (z ≈ 0).
        const STONE_COUNT = 4;
        const margin = 10;
        const span = map.halfW * 2 - margin * 2;
        for (let i = 0; i < STONE_COUNT; i++) {
            const x = -map.halfW + margin + ((i + 0.5) / STONE_COUNT) * span;
            pushPiece('stone', x, 0, 0.12);
        }

        // Easter-egg coin — once, in the outer woods, well clear of the board.
        {
            const rimW = map.size.rimCells * CELL;
            const forestHalfW = map.halfW - rimW;
            const forestHalfH = map.halfH - rimW;
            const distOut = (x: number, z: number) =>
                Math.max(Math.abs(x) - forestHalfW, Math.abs(z) - forestHalfH, 0);
            const COIN_MIN_DIST = 120;
            let x = 0;
            let z = 0;
            let found = false;
            for (let attempt = 0; attempt < 80; attempt++) {
                const spot = forestSpot(56);
                if (distOut(spot.x, spot.z) < COIN_MIN_DIST) continue;
                x = spot.x;
                z = spot.z;
                found = true;
                break;
            }
            if (!found) {
                // Fallback: push a forest sample outward along its ray from the board.
                const spot = forestSpot(56);
                const d = Math.max(distOut(spot.x, spot.z), 1);
                const scaleOut = COIN_MIN_DIST / d;
                x = spot.x * scaleOut;
                z = spot.z * scaleOut;
            }
            pushPiece('coin', x, z, 0.18);
        }

        const meshes = buildFloorPieceMeshes(placements);
        for (const mesh of meshes) {
            this.group.add(mesh);
            if (mesh.material instanceof MeshStandardMaterial) {
                attachHazardTint(mesh.material, map, { strength: 'tree' });
            }
        }
        console.info(
            `[scenery] floor pieces: ${placements.length} (board + ${FOREST} forest + specials)`,
        );
        // they load late: the ground may already have moved under them
        this.reseatGroundedDecorations();
    }

    /** treetops birds can start from (oaks and pines; see BirdFlocks) */
    readonly birdPerches: { x: number; y: number; z: number }[] = [];

    private notePerch(kind: VegetationKind, x: number, groundY: number, z: number, sc: number): void {
        if (kind !== 'oak' && kind !== 'pine') return;
        this.birdPerches.push({ x, y: groundY + 4 + 4 * sc, z });
    }

    /** Far belt as crossed billboard cards; optional sun-aligned blob shadows. */
    private async placeFarBillboards(
        plants: { kind: VegetationKind; x: number; z: number; sc: number }[],
        groundY: (x: number, z: number) => number,
        rng: () => number,
        opts: { shadows?: boolean } = {},
    ): Promise<void> {
        const withShadows = opts.shadows !== false;
        await loadSceneryBillboards();
        const dummy = new Object3D();
        const kinds: VegetationKind[] = ['oak', 'pine', 'bushRound', 'bushTall'];
        const shadows: BlobShadowSource[] = [];
        let total = 0;
        for (const kind of kinds) {
            const list = plants.filter((p) => p.kind === kind);
            if (list.length === 0) continue;
            const mesh = createBillboardInstances(kind, list.length);
            if (!mesh) {
                console.warn(`[scenery] billboard '${kind}' missing`);
                continue;
            }
            for (const p of list) {
                const sc = p.sc * BILLBOARD_SCALE;
                placeBillboardInstance(
                    mesh,
                    p.x,
                    groundY(p.x, p.z) - BILLBOARD_Y_SINK,
                    p.z,
                    sc,
                    rng() * Math.PI * 2,
                    dummy,
                );
                this.notePerch(kind, p.x, groundY(p.x, p.z), p.z, p.sc);
                if (withShadows) {
                    shadows.push({ x: p.x, z: p.z, radius: billboardShadowRadius(kind, sc) });
                }
            }
            mesh.instanceMatrix.needsUpdate = true;
            this.group.add(mesh);
            total += mesh.count;
        }
        if (withShadows) this.treeShadows.setSources(shadows);
        else this.treeShadows.setSources([]);
        console.info(`[scenery] far billboards: ${total}${withShadows ? ' +shadows' : ''}`);
    }

    /** On-board Tripo GLBs (high) — matches billboard art direction. */
    private async placeTripoVegetation(
        plants: { kind: VegetationKind; x: number; z: number; sc: number }[],
        groundY: (x: number, z: number) => number,
        rng: () => number,
    ): Promise<void> {
        await loadSceneryVegetation();
        const dummy = new Object3D();
        const kinds: VegetationKind[] = ['oak', 'pine', 'bushRound', 'bushTall'];
        let total = 0;
        for (const kind of kinds) {
            const list = plants.filter((p) => p.kind === kind);
            if (list.length === 0) continue;
            const mesh = createVegetationInstances(kind, list.length);
            if (!mesh) {
                console.warn(`[scenery] Tripo '${kind}' missing`);
                continue;
            }
            for (const p of list) {
                placeVegetationInstance(
                    mesh,
                    p.x,
                    groundY(p.x, p.z),
                    p.z,
                    p.sc,
                    rng() * Math.PI * 2,
                    dummy,
                );
                this.notePerch(kind, p.x, groundY(p.x, p.z), p.z, p.sc);
            }
            mesh.instanceMatrix.needsUpdate = true;
            this.group.add(mesh);
            if (mesh.material instanceof MeshStandardMaterial) {
                attachHazardTint(mesh.material, this.map, { strength: 'tree' });
            }
            total += mesh.count;
        }
        console.info(`[scenery] field Tripo: ${total}`);
    }

    /**
     * Trees only around the board; on it, bushes (Tripo meshes on ultra and high). The outer
     * forest is the light unlit one (no lit-PBR seam between tiers).
     */
    private async addHqVegetation(
        map: BattleMap,
        rng: () => number,
        helpers: {
            forestSpot: (maxHeight: number) => { x: number; z: number };
            fieldSpot: (clearance: number) => { x: number; z: number };
            groundY: (x: number, z: number) => number;
        },
    ): Promise<void> {
        const boardBushes3d = sceneryBoardBushes3d(this.quality);
        await Promise.all([boardBushes3d ? loadSceneryVegetation() : Promise.resolve(), loadSceneryBillboards()]);
        const dens = this.density;
        const { forestSpot, fieldSpot, groundY } = helpers;

        const trees = dens.outer * FOREST_TREES;
        // one round tree to three pines
        const pines = pinesOnly(this.quality);
        const { oak, pine, bush } = this.look.plants;
        const OAK = pines ? 0 : scaleCount(80, trees * oak);
        const PINE = scaleCount(pines ? 410 : 240, trees * pine);
        const BUSH_R = pines ? 0 : scaleCount(50, trees * bush);
        const BUSH_T = pines ? 0 : scaleCount(40, trees * bush);
        const FIELD_OAK = scaleCount(3, dens.field * oak);
        const FIELD_PINE = scaleCount(3, dens.field * pine);
        const FIELD_BUSH = pines ? 0 : scaleCount(22, dens.field * bush);

        type Plant = { kind: VegetationKind; x: number; z: number; sc: number; near: boolean };
        const plants: Plant[] = [];

        for (let i = 0; i < OAK + FIELD_OAK; i++) {
            const onField = i >= OAK;
            const { x, z } = onField ? fieldSpot(10) : forestSpot(72);
            const sc = onField ? 0.7 + rng() * 0.35 : 0.85 + rng() * 0.55;
            plants.push({
                kind: 'oak',
                x,
                z,
                sc,
                near: onField,
            });
        }
        for (let i = 0; i < PINE + FIELD_PINE; i++) {
            const onField = i >= PINE;
            const { x, z } = onField ? fieldSpot(10) : forestSpot(84);
            const sc = onField ? 0.65 + rng() * 0.3 : 0.8 + rng() * 0.5;
            plants.push({
                kind: 'pine',
                x,
                z,
                sc,
                near: onField,
            });
        }
        const bushRTotal = BUSH_R + Math.ceil(FIELD_BUSH / 2);
        for (let i = 0; i < bushRTotal; i++) {
            const onField = i >= BUSH_R;
            const { x, z } = onField ? fieldSpot(5) : forestSpot(56);
            plants.push({
                kind: 'bushRound',
                x,
                z,
                sc: 0.75 + rng() * 0.55,
                near: onField,
            });
        }
        const bushTTotal = BUSH_T + Math.floor(FIELD_BUSH / 2);
        for (let i = 0; i < bushTTotal; i++) {
            const onField = i >= BUSH_T;
            const { x, z } = onField ? fieldSpot(5) : forestSpot(56);
            plants.push({
                kind: 'bushTall',
                x,
                z,
                sc: 0.7 + rng() * 0.5,
                near: onField,
            });
        }

        const dummy = new Object3D();
        const kinds: VegetationKind[] = ['oak', 'pine', 'bushRound', 'bushTall'];
        let nearN = 0;
        let farN = 0;
        let solidN = 0;
        const shadows: BlobShadowSource[] = [];

        for (const kind of kinds) {
            // (without detailed board bushes, the board's are drawn like the forest's)
            const open = plants.filter((p) => p.kind === kind && !this.plantClearedAt(p.x, p.z) && !this.onDryPatch(p.x, p.z));
            // every spot rolls its turn, so the forest keeps its looks; oaks and pines stay off the board
            const turned = (list: Plant[]) =>
                list.map((p) => ({ ...p, yaw: rng() * Math.PI * 2 })).filter((p) => !p.near || (kind !== 'oak' && kind !== 'pine'));
            const nearList = turned(open.filter((p) => p.near && boardBushes3d));
            // from the board outwards: seen from over it the front ones are drawn first and hide the rest
            const farList = turned(open.filter((p) => !p.near || !boardBushes3d))
                .map((p) => ({ p, room: p.near ? 0 : forestRoom(map, p.x, p.z) }))
                .sort((a, b) => a.room - b.room)
                .map(({ p }) => p);

            if (nearList.length > 0) {
                const mesh = createVegetationInstances(kind, nearList.length);
                if (!mesh) {
                    console.warn(`[scenery] HQ '${kind}' missing`);
                } else {
                    for (const p of nearList) {
                        placeVegetationInstance(
                            mesh,
                            p.x,
                            groundY(p.x, p.z),
                            p.z,
                            p.sc,
                            p.yaw,
                            dummy,
                        );
                    }
                    mesh.instanceMatrix.needsUpdate = true;
                    this.group.add(mesh);
                    if (mesh.material instanceof MeshStandardMaterial) {
                        attachHazardTint(mesh.material, map, { strength: 'tree' });
                    }
                    nearN += mesh.count;
                }
            }

            // far from the board the pictures do: a tree is only ever seen small there
            const reach = this.quality === 'ultra' ? SOLID_FOREST_REACH.ultra : SOLID_FOREST_REACH.other;
            const isFar = (p: Plant) => !p.near && forestRoom(map, p.x, p.z) > reach;
            for (const far of [false, true]) {
                const list = farList.filter((p) => isFar(p) === far);
                if (list.length === 0) continue;
                // one mesh per sector round the board: the ones out of view are not drawn
                const inSector = new Array<number>(FOREST_SECTORS).fill(0);
                for (const p of list) inSector[forestSector(p.x, p.z)]!++;
                const meshes = inSector.map((n) => createBillboardInstances(kind, n, far));
                if (meshes.every((mesh) => !mesh)) {
                    console.warn(`[scenery] billboard '${kind}' missing`);
                } else {
                    for (const p of list) {
                        // a tree at the rim is kept small enough not to reach over the playable cells
                        const room = p.near ? Infinity : forestRoom(map, p.x, p.z);
                        const sc = Math.min(p.sc * BILLBOARD_SCALE, widestForestScale(kind, room));
                        placeBillboardInstance(
                            meshes[forestSector(p.x, p.z)]!,
                            p.x,
                            groundY(p.x, p.z) - BILLBOARD_Y_SINK,
                            p.z,
                            sc,
                            p.yaw,
                            dummy,
                        );
                        this.notePerch(kind, p.x, groundY(p.x, p.z), p.z, p.sc);
                        shadows.push({ x: p.x, z: p.z, radius: billboardShadowRadius(kind, sc) });
                    }
                    for (const mesh of meshes) {
                        if (!mesh) continue;
                        mesh.instanceMatrix.needsUpdate = true;
                        this.group.add(mesh);
                        if (far || !solidForest(this.quality)) farN += mesh.count;
                        else solidN += mesh.count;
                    }
                }
            }
        }

        // medium and low draw no tree shadows
        this.treeShadows.setSources(solidForest(this.quality) ? shadows : []);
        console.info(`[scenery] HQ vegetation: board3D=${nearN} outer3D=${solidN} outerBillboards=${farN}`);
    }

    /**
     * Swaps the flat forest colors for generated bark/foliage textures once
     * they load; instance colors keep providing the per-tree hue variation.
     */
    private async applyForestTextures(
        trunkMat: MeshStandardMaterial,
        coneMat: MeshStandardMaterial,
        leafMats: MeshStandardMaterial[],
    ): Promise<void> {
        const [bark, foliage] = await Promise.all([
            loadWorldTexture(barkUrl()),
            loadWorldTexture(foliageUrl()),
        ]);
        console.info(`[scenery] forest textures: bark=${!!bark} foliage=${!!foliage}`);
        if (bark) {
            bark.colorSpace = SRGBColorSpace;
            bark.wrapS = bark.wrapT = RepeatWrapping;
            bark.repeat.set(1.5, 1);
            trunkMat.map = bark;
            trunkMat.color.set(0xffffff); // the texture carries the brown now
            trunkMat.needsUpdate = true;
        }
        if (foliage) {
            foliage.colorSpace = SRGBColorSpace;
            foliage.wrapS = foliage.wrapT = RepeatWrapping;
            const coneFoliage = foliage.clone();
            coneFoliage.repeat.set(1.5, 1);
            coneMat.map = coneFoliage;
            coneMat.needsUpdate = true;
            for (const m of leafMats) {
                m.map = foliage;
                m.needsUpdate = true;
            }
        }
    }

    /** Shared cloud puff texture — always built so Weather can wire near-cloud FX. */
    private createCloudAssets(rng: () => number): void {
        const canvas = document.createElement('canvas');
        canvas.width = 256;
        canvas.height = 128;
        const ctx = canvas.getContext('2d')!;
        for (let b = 0; b < 9; b++) {
            const x = 50 + rng() * 156;
            const y = 45 + rng() * 38;
            const r = 22 + rng() * 26;
            const grad = ctx.createRadialGradient(x, y, 0, x, y, r);
            grad.addColorStop(0, 'rgba(255, 255, 255, 0.9)');
            grad.addColorStop(0.6, 'rgba(255, 255, 255, 0.5)');
            grad.addColorStop(1, 'rgba(255, 255, 255, 0)');
            ctx.fillStyle = grad;
            ctx.beginPath();
            ctx.arc(x, y, r, 0, Math.PI * 2);
            ctx.fill();
        }
        const texture = new CanvasTexture(canvas);
        texture.colorSpace = SRGBColorSpace;
        this.cloudTexture = texture;
        this.cloudMaterial = new MeshBasicMaterial({
            map: texture,
            transparent: true,
            opacity: THEME.scenery.cloudOpacity,
            depthWrite: false,
        });
        if (sceneryVolumetricClouds(this.quality)) {
            this.volumetricCloudMaterial = createVolumetricCloudMaterial({
                opacity: THEME.scenery.cloudOpacity,
                boardHalfW: this.map.halfW,
                boardHalfH: this.map.halfH,
                // over the board a cloud keeps only a sixth of its density: the battle shows through
                // even a big rain cloud
                boardDensity: 0.16,
            });
        }
    }

    /**
     * (Re)form a volumetric cloud somewhere along the horizon lanes: a new size, a new base
     * height, a new lifetime. `age` lets the first ones start mid-life, so the sky is not empty
     * at the start and they do not all dissolve at once.
     */
    private spawnCloud(cloud: { mesh: Mesh; speed: number; base: number; life: CloudLife }, age = 0): void {
        const map = this.map;
        const r = Math.random;
        // anywhere over the board and the flat meadow around it (the mountains start rising
        // ~110×os out — over the range a cloud would have to clear the peaks)
        cloud.mesh.position.x = (r() * 2 - 1) * (map.halfW + 40 * this.os);
        cloud.mesh.position.z = (r() * 2 - 1) * (map.halfH + 70 * this.os);
        // high up: 95–160 over the ground — above the camera at its usual zoom (~60 up), so a
        // cloud only comes into the view when zoomed far out
        cloud.base = 95 + r() * 65;
        cloud.speed = 2 + r() * 3;
        // sizes spread wide: many small puffs, some big ones, the odd giant (the board stays
        // readable through all of them, see the shader's board thinning)
        const w = 45 + 235 * Math.pow(r(), 1.7);
        // wide and flat: the height only 10–22% of the width (the odd one a little taller),
        // and deep front to back
        const tall = w * (0.1 + r() * 0.12);
        cloud.life.full.set(w, Math.min(40, Math.max(10, tall)), w * (0.6 + r() * 0.5));
        cloud.life.span = 70 + r() * 80;
        cloud.life.age = age;
        cloud.mesh.scale.copy(cloud.life.full).multiplyScalar(0.01);
        cloud.mesh.position.y = this.cloudFloorAt(cloud.mesh, cloud.base);
        cloud.mesh.userData.floorY = cloud.mesh.position.y;
    }

    /**
     * Per volumetric cloud: how much of it covers the board as the camera sees it — the views
     * through nine points of its body followed down to the ground, the share landing on the
     * board. The whole cloud then thins by that share (to the material's board density), and
     * eases there over a moment, so a cloud never splits into a thin and a thick half.
     */
    private updateCloudBoardCover(cam: Vector3, dt: number): void {
        const mat = this.volumetricCloudMaterial;
        if (!mat) return;
        const thin = mat.uniforms.uBoardDensity.value;
        const hw = this.map.halfW;
        const hh = this.map.halfH;
        for (const c of this.clouds) {
            if (!c.life) continue;
            const m = c.mesh;
            let cover = 0;
            let n = 0;
            for (let i = -1; i <= 1; i++) {
                for (let j = -1; j <= 1; j++) {
                    const px = m.position.x + i * 0.3 * m.scale.x;
                    const py = m.position.y;
                    const pz = m.position.z + j * 0.3 * m.scale.z;
                    const dy = py - cam.y;
                    n++;
                    if (dy >= -1e-3) continue; // looking up at it: the ground behind is not the board
                    const t = -cam.y / dy;
                    const gx = cam.x + (px - cam.x) * t;
                    const gz = cam.z + (pz - cam.z) * t;
                    const past = Math.max(Math.abs(gx) - hw, Math.abs(gz) - hh);
                    cover += 1 - smooth01((past + 4) / 30);
                }
            }
            let target = 1 + (thin - 1) * (cover / n);
            // the camera in (or right at) the cloud: the view from in there looks down through
            // it, so it all but vanishes — fading from ~40 units outside its box to inside it
            const ox = Math.max(0, Math.abs(cam.x - m.position.x) - m.scale.x / 2);
            const oy = Math.max(0, Math.abs(cam.y - m.position.y) - m.scale.y / 2);
            const oz = Math.max(0, Math.abs(cam.z - m.position.z) - m.scale.z / 2);
            const gap = Math.sqrt(ox * ox + oy * oy + oz * oz);
            target = Math.min(target, 0.06 + 0.94 * smooth01(gap / 40));
            const k = (m.userData.boardK as number | undefined) ?? 1;
            m.userData.boardK = k + (target - k) * Math.min(1, dt * 2.5);
        }
    }

    /**
     * The height a volumetric cloud's centre must sit at: its base at `base`, or higher where the
     * ground under its footprint (plus a margin) rises above that.
     */
    private cloudFloorAt(mesh: Mesh, base: number): number {
        const hx = mesh.scale.x / 2;
        const hz = mesh.scale.z / 2;
        let top = -Infinity;
        for (let i = 0; i <= 4; i++) {
            for (let j = 0; j <= 4; j++) {
                const x = mesh.position.x - hx + (i / 4) * 2 * hx;
                const z = mesh.position.z - hz + (j / 4) * 2 * hz;
                top = Math.max(top, this.terrainHeight(x, z));
            }
        }
        return Math.max(base, top + 12) + mesh.scale.y / 2;
    }

    /** flat puffs on the horizon + summit wisps — tinted by the weather system */
    private createHorizonCloudMeshes(map: BattleMap, rng: () => number): void {
        const volumetric = sceneryVolumetricClouds(this.quality);
        const material = volumetric && this.volumetricCloudMaterial
            ? this.volumetricCloudMaterial
            : this.cloudMaterial;
        const geometry = volumetric
            ? new BoxGeometry(1, 1, 1)
            : new PlaneGeometry(1, 0.5).rotateX(-Math.PI / 2);

        const cloudCount = volumetric ? 18 : 12;
        for (let i = 0; i < cloudCount; i++) {
            const mesh = new Mesh(geometry, material);
            const farSide = rng() < 0.7;
            // Keep sky cards inside the crest ring — nothing useful past d=500
            const lane = map.halfH + 80 * this.os + rng() * Math.min(280 * this.os, this.reach - 80 * this.os);
            mesh.position.set(
                (rng() * 2 - 1) * this.cloudBoundsX,
                110 + rng() * 60,
                farSide ? -lane : lane,
            );
            const scale = 90 + rng() * 130;
            if (volumetric) {
                // drawn after the other see-through things (trees, grass, fog): with the trees'
                // depth in the buffer, what stands in front of the cloud still hides it, and
                // what lies under it no longer draws over it
                mesh.renderOrder = 6;
                const cloud = { mesh, speed: 0, base: 0, life: newCloudLife(i / cloudCount) };
                // the shared material takes this cloud's own board thinning just before it draws
                mesh.userData.boardK = 1;
                mesh.onBeforeRender = (_r, _s, _c, _g, mat) => {
                    const m = mat as VolumetricCloudMaterial;
                    if (!m.uniforms?.uCloudBoardK) return; // Shift+T's override material
                    m.uniforms.uCloudBoardK.value = mesh.userData.boardK as number;
                    // the drifting sky clouds are a see-through veil: half as opaque as marched
                    m.uniforms.uAlphaK.value = 0.5;
                    m.uniformsNeedUpdate = true;
                };
                this.spawnCloud(cloud, rng() * cloud.life.span);
                this.clouds.push(cloud);
                this.group.add(mesh);
                continue;
            } else {
                mesh.scale.set(scale, 1, scale * (0.4 + rng() * 0.3));
                // the flat cards too: same order as the volumetric ones (see above). The trees
                // are instanced at the world origin, so by distance they'd sort as the nearest
                // see-through thing and draw over any cloud card lying in front of them.
                mesh.renderOrder = CLOUD_CARD_RENDER_ORDER;
            }
            this.clouds.push({ mesh, speed: 2 + rng() * 3 });
            this.group.add(mesh);
        }

        if (!this.detailed) return;
        const peakCap = this.density.peakClouds;
        let placed = 0;
        for (let attempt = 0; attempt < 6000 && placed < peakCap; attempt++) {
            const span = Math.min(this.worldSize * 0.5, map.halfW + this.reach);
            const x = (rng() * 2 - 1) * span;
            const z = (rng() * 2 - 1) * span;
            if (pastBoard(map.halfW, map.halfH, x, z) >= this.reach) continue;
            const h = this.terrainHeight(x, z);
            if (h < 165) continue;
            if (this.peakClouds.some((p) => Math.hypot(p.mesh.position.x - x, p.mesh.position.z - z) < 90)) {
                continue;
            }
            const mesh = new Mesh(geometry, material);
            mesh.position.set(x, h - 4 + rng() * 16, z);
            const scale = 55 + rng() * 70;
            if (volumetric) {
                const height = (16 + rng() * 14) * 0.6;
                mesh.scale.set(scale * 0.6, height, scale * 0.6 * (0.35 + rng() * 0.3));
                // resting on the summit, not cut by it (the cap sways a little: a wider margin)
                mesh.position.y = this.cloudFloorAt(mesh, 0) + 4;
                mesh.renderOrder = 6;
                // (its own draw settings: never thinned over the board, half as opaque like the sky)
                unthinnedCloud(mesh, 0.5);
            } else {
                mesh.scale.set(scale, 1, scale * (0.35 + rng() * 0.3));
                mesh.renderOrder = CLOUD_CARD_RENDER_ORDER;
            }
            this.peakClouds.push({
                mesh,
                baseX: x,
                phase: rng() * Math.PI * 2,
                speed: 0.05 + rng() * 0.06,
            });
            this.group.add(mesh);
            placed++;
        }
    }
}

/**
 * Moss/lichen on rock — re-tints the meadow grass map yellow/brown (no extra texture).
 * Kept darker/subtle so it reads as damp growth on stone, not bright straw.
 */
const MOSS_DETAIL_FN_GLSL = `
vec3 mossDetail( vec2 uv ) {
    vec3 g = texture2D( map, uv ).rgb;
    float lum = max( dot( g, vec3( 0.299, 0.587, 0.114 ) ), 0.08 );
    vec3 straw = ( g / lum ) * vec3( 0.78, 0.48, 0.06 );
    vec3 darkOrange = vec3( 0.48, 0.28, 0.04 );
    vec3 moss = mix( g * vec3( 0.82, 0.5, 0.06 ), mix( straw, darkOrange, 0.72 ), 0.94 );
    return moss * 0.78;
}
`;

/**
 * Shared outer snow. Meadow (low) matches the board (`map.ts`: snowMask * 0.95
 * toward 0.92/0.95/0.98). Mountains keep extra winter density + rock ribs.
 */
const OUTER_MOUNTAIN_SNOW_GLSL = `
    float mountainZone = smoothstep(16.0, 55.0, vTerrainH);
    float dryPatch = 0.52 + 0.48 * fract(sin(dot(vWorldXZ * 0.068, vec2(12.9898, 78.233))) * 43758.5453);
    vec3 dryCol = mix(diffuseColor.rgb * vec3(1.18, 1.05, 0.55), vec3(0.72, 0.64, 0.28), 0.16);
#ifndef BIOME_SOIL
    diffuseColor.rgb = mix(diffuseColor.rgb, dryCol, uDryGrass * (1.0 - mountainZone) * (1.0 - vBeach) * dryPatch);
#endif
    // Snow settles on shelves and crests and slides off steep faces, so the rock strata read
    // against white instead of drowning in it. Altitude only wins some of that back, and never
    // on a near-vertical wall.
    float slopeHold = 1.0 - smoothstep(0.2, 0.6, vSlope) * 0.9;
    float peakBoost = smoothstep(120.0, 240.0, vTerrainH) * (1.0 - smoothstep(0.45, 0.8, vSlope));
    float snowHold = min(1.0, slopeHold + peakBoost * 0.4);
    float deepWinter = smoothstep(0.82, 1.0, uSnowCover);
    float alpineSnow = smoothstep(148.0, 215.0, vTerrainH) * snowHold * uAlpineCap;
    float snowLine = mix(220.0, -15.0, uSnowCover);
    float weatherSnow = smoothstep(snowLine - 40.0, snowLine + 15.0, vTerrainH);
    float meadowSnow = weatherSnow * 0.95 * meadowSnowHold;
    float winterAmp = mix(1.05, 1.68, smoothstep(0.72, 1.0, uSnowCover));
    float mountainLift = smoothstep(40.0, 170.0, vTerrainH) * deepWinter * 0.48 * (0.25 + 0.75 * slopeHold);
    float mountainSnow = min(1.0, max(alpineSnow, weatherSnow * snowHold * 0.92) * winterAmp + mountainLift);
    float macroN = fract(sin(dot(floor(vWorldXZ * 0.04), vec2(127.1, 311.7))) * 43758.5453);
    float mesoN = fract(sin(dot(vWorldXZ * 0.13, vec2(269.5, 183.3))) * 43758.5453);
    float breakup = macroN * 0.62 + mesoN * 0.38;
    float cliffStrip = smoothstep(0.36, 0.8, vSlope) * smoothstep(40.0, 170.0, vTerrainH);
    mountainSnow = clamp(mountainSnow - cliffStrip * (0.35 + breakup * 0.45), 0.0, 1.0);
    float snowF = mix(meadowSnow, mountainSnow, mountainZone);
    // deep winter buries everything: no bare steep face, no cliff rock showing through
    float burial = smoothstep(0.6, 0.9, uSnowCover);
    snowF = mix(snowF, 1.0, burial * mountainZone);
    cliffStrip *= 1.0 - burial;
    vec3 meadowCol = ${LAWN_SNOW_COLOR_GLSL};
    vec3 snowHi = mix(meadowCol, vec3(1.0, 1.0, 1.0), deepWinter);
    vec3 snowLo = mix(meadowCol, vec3(0.86, 0.9, 0.96), deepWinter);
    float sunLit = clamp(dot(normalize(vWorldN), normalize(vec3(0.4, 0.82, 0.25))) * 0.5 + 0.5, 0.0, 1.0);
    vec3 snowCol = mix(meadowCol, mix(snowLo, snowHi, sunLit), mountainZone);`;

/** Directional contrast on mountain relief only — leave the meadow/board edge alone. */
/**
 * Mountain rock is read triplanar: from above and along x and z, blended by the
 * surface's world normal, so cliffs show the rock at its true size whichever way
 * they face (the old side projection ran around the map centre and smeared any
 * face turned sideways to it). UVs flip per side so every face gets a
 * right-handed tangent frame — rockNormalGlsl relies on that.
 * Needs vWorldXZ / vTerrainH / vWorldN.
 */
const ROCK_TRIPLANAR_GLSL = `
    vec3 rkP = vec3( vWorldXZ.x, vTerrainH, vWorldXZ.y );
    vec3 rkN = normalize( vWorldN );
    vec3 rkW = pow( abs( rkN ), vec3( 4.0 ) );
    rkW /= max( rkW.x + rkW.y + rkW.z, 1e-4 );
    vec3 rkS = step( 0.0, rkN ) * 2.0 - 1.0;
    vec2 rkQX = vec2( -rkP.z * rkS.x, rkP.y );
    vec2 rkQY = vec2( -rkP.x * rkS.y, rkP.z );
    vec2 rkQZ = vec2( rkP.x * rkS.z, rkP.y );
    // the same three for the screen derivatives: the rock is only read where there is rock
    vec3 rkDx = dFdx( rkP );
    vec3 rkDy = dFdy( rkP );
    vec4 rkGX = vec4( -rkDx.z * rkS.x, rkDx.y, -rkDy.z * rkS.x, rkDy.y );
    vec4 rkGY = vec4( -rkDx.x * rkS.y, rkDx.z, -rkDy.x * rkS.y, rkDy.z );
    vec4 rkGZ = vec4( rkDx.x * rkS.z, rkDx.y, rkDy.x * rkS.z, rkDy.y );
    // rock under everything (before snow): where the rock's own bumps light the surface
    float rkUnder = max(smoothstep(16.0, 55.0, vTerrainH), smoothstep(0.32, 0.58, vSlope) * smoothstep(3.0, 9.0, vTerrainH));
    bool rkAny = max( max( rkUnder, vRock ), cliffStrip ) > 0.0;`;

/** GLSL (global scope): a texture read triplanar with the weights / UVs above, `tile` wu per repeat */
const ROCK_TRIPLANAR_FNS = `
vec4 rockRead( sampler2D t, float tile, vec2 q, vec4 g ) {
    return textureGrad( t, q / tile, g.xy / tile, g.zw / tile );
}
vec3 rockTriSample( sampler2D t, float tile, vec2 qx, vec2 qy, vec2 qz, vec4 gx, vec4 gy, vec4 gz, vec3 w ) {
    return rockRead( t, tile, qx, gx ).rgb * w.x + rockRead( t, tile, qy, gy ).rgb * w.y + rockRead( t, tile, qz, gz ).rgb * w.z;
}
#define rockTri( t, tile ) rockTriSample( t, tile, rkQX, rkQY, rkQZ, rkGX, rkGY, rkGZ, rkW )
`;

/** how strongly the rock normal map bends the light (1 = as baked) */
const ROCK_NORMAL_STRENGTH = 1.5;

/**
 * Large rock forms that survive distance: the detail rock (34 wu) is mip-blurred
 * to near-flat from the game camera, so the same rock is laid underneath at a
 * much larger size, plus soft colour strata by height. Tweak live:
 * - tile: wu per repeat of the big rock (↑ = bigger forms)
 * - albedo: 0..1 how hard its light/dark pattern shades the rock
 * - contrast: exponent on that pattern (1 = as in the texture, ↑ = deeper darks, brighter lights)
 * - normal: bend of the big bumps (the large facets in the sun)
 * - strata: 0..1 strength of the warm / cool layer bands by height
 * - strataHeight: wu per band
 */
const ROCK_MACRO = {
    tile: 170,
    albedo: 0.9,
    contrast: 1.5,
    normal: 2.5,
    strata: 0.35,
    strataHeight: 9,
} as const;

/** mean linear luminance of rock.webp — the big layer shades around it, not darker overall */
const ROCK_MEAN_LUM = 0.226;

/** GLSL (main, after rockCol): the big rock layer's shading + height strata */
const ROCK_MACRO_GLSL = `
    vec3 rkMacro = rockTri( uRock, ${ROCK_MACRO.tile.toFixed(1)} );
    float rkMacroL = dot( rkMacro, vec3( 0.299, 0.587, 0.114 ) ) / ${ROCK_MEAN_LUM.toFixed(3)};
    rockCol *= mix( 1.0, clamp( pow( rkMacroL, ${ROCK_MACRO.contrast.toFixed(2)} ), 0.15, 2.6 ), ${ROCK_MACRO.albedo.toFixed(2)} );
    // strata: bands along the height, wobbled sideways so they follow no straight line
    float rkBand = slopeNoise( vec2( ( rkP.y + ( slopeNoise( rkP.xz / 70.0 ) - 0.5 ) * 14.0 ) / ${ROCK_MACRO.strataHeight.toFixed(1)}, 3.7 ) );
    vec3 rkStrata = mix( vec3( 0.86, 0.9, 0.98 ), vec3( 1.12, 1.0, 0.86 ), rkBand );
    rockCol *= mix( vec3( 1.0 ), rkStrata, ${ROCK_MACRO.strata.toFixed(2)} );`;

/**
 * GLSL (main, after the normal maps): the rock normal map, triplanar, on the
 * rock's share of the surface (rockF) — replaces the grass bumps there. Each
 * projection's tangent frame matches the UVs in ROCK_TRIPLANAR_GLSL.
 */
function rockNormalWorldGlsl(rockTile: number): string {
    const tile = rockTile.toFixed(1);
    const k = ROCK_NORMAL_STRENGTH.toFixed(2);
    const big = ROCK_MACRO.tile.toFixed(1);
    const kb = ROCK_MACRO.normal.toFixed(2);
    return `
    vec3 rnWorld = rkN;
    if ( rkAny ) {
    vec2 rnX = ( rockRead( uRockNormal, ${tile}, rkQX, rkGX ).xy * 2.0 - 1.0 ) * ${k};
    vec2 rnY = ( rockRead( uRockNormal, ${tile}, rkQY, rkGY ).xy * 2.0 - 1.0 ) * ${k};
    vec2 rnZ = ( rockRead( uRockNormal, ${tile}, rkQZ, rkGZ ).xy * 2.0 - 1.0 ) * ${k};
    // the big layer's bumps add on (same frames, larger tile)
    rnX += ( rockRead( uRockNormal, ${big}, rkQX, rkGX ).xy * 2.0 - 1.0 ) * ${kb};
    rnY += ( rockRead( uRockNormal, ${big}, rkQY, rkGY ).xy * 2.0 - 1.0 ) * ${kb};
    rnZ += ( rockRead( uRockNormal, ${big}, rkQZ, rkGZ ).xy * 2.0 - 1.0 ) * ${kb};
    rnWorld = normalize( rkN
        + ( rnX.x * vec3( 0.0, 0.0, -rkS.x ) + rnX.y * vec3( 0.0, 1.0, 0.0 ) ) * rkW.x
        + ( rnY.x * vec3( -rkS.y, 0.0, 0.0 ) + rnY.y * vec3( 0.0, 0.0, 1.0 ) ) * rkW.y
        + ( rnZ.x * vec3( rkS.z, 0.0, 0.0 ) + rnZ.y * vec3( 0.0, 1.0, 0.0 ) ) * rkW.z );
    }`;
}

/**
 * GLSL (main, after the normal maps): the rock's world normal from
 * rockNormalWorldGlsl on all ground with rock under it — bare or snowed over, so
 * snow lying on the rock takes its bumps — replacing the grass bumps there.
 */
const ROCK_NORMAL_APPLY_GLSL = `
    vec3 rnView = normalize( ( viewMatrix * vec4( rnWorld, 0.0 ) ).xyz );
    normal = normalize( mix( normal, rnView, rkBumpF ) );`;

/**
 * Snow on the mountain rock follows the rock's bumped surface, not just the
 * smooth slope: it holds on ledges and the tops of bumps and slides off faces
 * and their undersides, so snowy rock looks sculpted rather than painted.
 * Tweak live:
 * - from / to: up-facing (normal.y) where snow starts to hold / fully holds
 * - breakup: noise on that threshold so the edge isn't a clean line
 * - strength: 0..1 how much of the rock follows this (0 = the old even snow)
 * - burialFill: 0..1 how far deep winter still buries it all anyway
 */
const ROCK_SNOW = {
    from: 0.5,
    to: 0.82,
    breakup: 0.2,
    strength: 1,
    burialFill: 0.75,
} as const;

/** GLSL (main, after snowF and rnWorld): snow on rock by the rock's bumps */
const ROCK_SNOW_GLSL = `
    float rkSnowHold = smoothstep( ${ROCK_SNOW.from.toFixed(2)}, ${ROCK_SNOW.to.toFixed(2)}, rnWorld.y + ( breakup - 0.5 ) * ${ROCK_SNOW.breakup.toFixed(2)} );
    snowF *= mix( 1.0, mix( rkSnowHold, 1.0, burial * ${ROCK_SNOW.burialFill.toFixed(2)} ), rkUnder * ${ROCK_SNOW.strength.toFixed(2)} );`;

/**
 * Draw order for flat cloud / fog cards — the same as the volumetric clouds: after
 * every other see-through thing in the scenery. They don't write depth, so anything
 * see-through drawn after them paints over them even from behind; the vegetation
 * is instanced at the world origin and sorts as nearer than any card around it.
 */
const CLOUD_CARD_RENDER_ORDER = 6;

const OUTER_MOUNTAIN_LIGHTING_GLSL = `
    float contrast = mix(0.18, 0.36, deepWinter);
    diffuseColor.rgb *= mix(1.0, mix(0.62, 1.22, sunLit), mountainZone * contrast);`;

/** a handful of tapered grass blades, white — tinted green per instance */
/**
 * A drift of fallen leaves on a transparent square: a dozen pointed leaves at random angles,
 * each with a darker midrib and a little shading, in near-white so the per-card tint colours
 * them (orange, amber, rust, yellow).
 */
function makeLeafLitterTexture(): CanvasTexture {
    const S = 256;
    const canvas = document.createElement('canvas');
    canvas.width = S;
    canvas.height = S;
    const ctx = canvas.getContext('2d')!;
    const rng = mulberry32(4711);
    const leaves = 14;
    for (let i = 0; i < leaves; i++) {
        // keep them inside a disc, so the card has no square outline
        const a = rng() * Math.PI * 2;
        const r = Math.sqrt(rng()) * S * 0.33;
        const x = S / 2 + Math.cos(a) * r;
        const y = S / 2 + Math.sin(a) * r;
        const len = S * (0.1 + rng() * 0.08);
        const wid = len * (0.38 + rng() * 0.2);
        ctx.save();
        ctx.translate(x, y);
        ctx.rotate(rng() * Math.PI * 2);
        const v = Math.round(200 + rng() * 55);
        ctx.fillStyle = `rgb(${v},${v},${v})`;
        // a leaf: two arcs meeting in points at base and tip
        ctx.beginPath();
        ctx.moveTo(-len / 2, 0);
        ctx.quadraticCurveTo(0, -wid, len / 2, 0);
        ctx.quadraticCurveTo(0, wid, -len / 2, 0);
        ctx.fill();
        // one side a shade darker (the leaf's fold) and the midrib
        ctx.fillStyle = 'rgba(0,0,0,0.13)';
        ctx.beginPath();
        ctx.moveTo(-len / 2, 0);
        ctx.quadraticCurveTo(0, wid, len / 2, 0);
        ctx.closePath();
        ctx.fill();
        ctx.strokeStyle = 'rgba(0,0,0,0.3)';
        ctx.lineWidth = Math.max(1, len * 0.04);
        ctx.beginPath();
        ctx.moveTo(-len * 0.55, 0);
        ctx.lineTo(len / 2, 0);
        ctx.stroke();
        ctx.restore();
    }
    const tex = new CanvasTexture(canvas);
    tex.colorSpace = SRGBColorSpace;
    tex.anisotropy = 4;
    return tex;
}

function makeTuftTexture(): CanvasTexture {
    const canvas = document.createElement('canvas');
    canvas.width = 64;
    canvas.height = 64;
    const ctx = canvas.getContext('2d')!;
    const rng = mulberry32(777);
    ctx.fillStyle = 'rgba(255,255,255,0.96)';
    for (let b = 0; b < 7; b++) {
        const baseX = 8 + rng() * 48;
        const tipX = baseX + (rng() - 0.5) * 18;
        const topY = 4 + rng() * 20;
        const w = 2 + rng() * 2;
        ctx.beginPath();
        ctx.moveTo(baseX - w, 64);
        ctx.lineTo(tipX, topY);
        ctx.lineTo(baseX + w, 64);
        ctx.closePath();
        ctx.fill();
    }
    const texture = new CanvasTexture(canvas);
    texture.colorSpace = SRGBColorSpace;
    return texture;
}

/** a little cluster of petal flowers on transparent ground — tinted per instance */
function makeFlowerTexture(): CanvasTexture {
    const canvas = document.createElement('canvas');
    canvas.width = 64;
    canvas.height = 64;
    const ctx = canvas.getContext('2d')!;
    const rng = mulberry32(424242);
    const flower = (cx: number, cy: number, r: number) => {
        // Soft cream, not pure white — pure white petals trip selective bloom
        // under the sun (same luminance gate as fire/magic).
        ctx.fillStyle = 'rgba(200, 190, 175, 0.9)';
        for (let p = 0; p < 5; p++) {
            const a = (p / 5) * Math.PI * 2 + rng();
            ctx.beginPath();
            ctx.arc(cx + Math.cos(a) * r, cy + Math.sin(a) * r, r * 0.75, 0, Math.PI * 2);
            ctx.fill();
        }
        ctx.fillStyle = 'rgba(220, 170, 40, 1)';
        ctx.beginPath();
        ctx.arc(cx, cy, r * 0.55, 0, Math.PI * 2);
        ctx.fill();
    };
    flower(22, 24, 5.5);
    flower(43, 40, 4.5);
    flower(36, 14, 3.5);
    const texture = new CanvasTexture(canvas);
    texture.colorSpace = SRGBColorSpace;
    return texture;
}

/**
 * High/ultra: sample the board hazard mask at each instance's world XZ and
 * tint over oil/acid/fire. Trees & floor props use ground-matching slick +
 * live fire glow (clears when the blaze dies). Flowers keep a softer soak.
 * Outside the board UV clamps to black (no tint). Shared materials attach once
 * but always rebind to the live map mask (asset cache outlives scenery rebuilds).
 */
function attachHazardTint(
    material: MeshStandardMaterial,
    map: BattleMap,
    opts: { fadeAlpha?: boolean; strength?: 'flower' | 'tree' } = {},
): void {
    const fadeAlpha = opts.fadeAlpha === true;
    const tree = opts.strength === 'tree';
    const hazardMask = map.getHazardMask();
    const boardHalf = new Vector2(map.halfW, map.halfH);

    // Shared materials live in the Tripo/billboard cache across map rebuilds —
    // always point uniforms at the current mask even if already attached.
    let maskRef = material.userData.hazardMaskRef as { value: CanvasTexture } | undefined;
    let halfRef = material.userData.hazardBoardHalfRef as { value: Vector2 } | undefined;
    if (!maskRef) {
        maskRef = { value: hazardMask };
        material.userData.hazardMaskRef = maskRef;
    } else {
        maskRef.value = hazardMask;
    }
    if (!halfRef) {
        halfRef = { value: boardHalf };
        material.userData.hazardBoardHalfRef = halfRef;
    } else {
        halfRef.value.copy(boardHalf);
    }

    if (material.userData.hazardTintAttached) return;
    material.userData.hazardTintAttached = true;
    const prevCompile = material.onBeforeCompile;
    const prevKey = material.customProgramCacheKey.bind(material);
    // Trees: photo-black oil (match ground). Flowers: softer readable brown.
    const oilTint = tree ? 'vec3(0.0012, 0.0012, 0.0012)' : 'vec3(0.22, 0.12, 0.05)';
    const acidTint = tree ? 'vec3(0.06, 0.20, 0.03)' : 'vec3(0.14, 0.34, 0.06)';
    const oilMix = tree ? '0.995' : '0.92';
    const acidMix = tree ? '0.94' : '0.88';
    const fireMix = tree ? '0.96' : '0.55';
    const alphaLine = fadeAlpha
        ? `\n  diffuseColor.a *= 1.0 - oilM * 0.5 - acidM * 0.45 - orangeM * 0.35;`
        : '';
    material.onBeforeCompile = (shader, renderer) => {
        prevCompile?.call(material, shader, renderer);
        shader.uniforms.uFlowerHazardMask = maskRef!;
        shader.uniforms.uFlowerBoardHalf = halfRef!;
        shader.uniforms.uHazardTime = hazardTimeShared;
        shader.uniforms.uFireCharcoalGround = fireCharcoalGroundUniform;
        shader.uniforms.uFirePatches = firePatchesUniform;
        shader.vertexShader = shader.vertexShader.replace(
            '#include <common>',
            `#include <common>
uniform vec2 uFlowerBoardHalf;
varying vec2 vFlowerHazUv;`,
        );
        // instance origin → board UV (matches ground macro / CanvasTexture flipY)
        shader.vertexShader = shader.vertexShader.replace(
            '#include <begin_vertex>',
            `#include <begin_vertex>
{
  vec3 flowerBase = (instanceMatrix * vec4(0.0, 0.0, 0.0, 1.0)).xyz;
  vFlowerHazUv = vec2(
    (flowerBase.x + uFlowerBoardHalf.x) / max(2.0 * uFlowerBoardHalf.x, 1e-3),
    (uFlowerBoardHalf.y - flowerBase.z) / max(2.0 * uFlowerBoardHalf.y, 1e-3)
  );
}`,
        );
        shader.fragmentShader = shader.fragmentShader.replace(
            '#include <common>',
            `#include <common>
uniform sampler2D uFlowerHazardMask;
uniform float uHazardTime;
uniform float uFireCharcoalGround;
uniform float uFirePatches;
varying vec2 vFlowerHazUv;`,
        );
        shader.fragmentShader = shader.fragmentShader.replace(
            '#include <color_fragment>',
            `#include <color_fragment>
{
  vec3 haz = texture2D(uFlowerHazardMask, vFlowerHazUv).rgb;
  float oilM = smoothstep(0.04, 0.28, haz.r);
  float fireG = smoothstep(0.14, 0.5, haz.g);
  float fireB = smoothstep(0.12, 0.48, haz.b);
  float acidM = fireB * (1.0 - fireG * 0.85);
  float orangeM = fireG * (1.0 - fireB * 0.85);
  vec3 oilTint = ${oilTint};
  vec3 acidTint = ${acidTint};
  diffuseColor.rgb = mix(diffuseColor.rgb, oilTint, oilM * ${oilMix});
  diffuseColor.rgb = mix(diffuseColor.rgb, acidTint, acidM * ${acidMix});
  // Live ground fire (oil blaze or direct fire) — clears when haz.g dies
  float flicker = 0.55 + 0.45 * sin(uHazardTime * 9.0 + vFlowerHazUv.x * 40.0 + vFlowerHazUv.y * 28.0);
  vec3 fireCol = mix(vec3(0.18, 0.03, 0.0), vec3(1.0, 0.38, 0.05), flicker);
  diffuseColor.rgb = mix(diffuseColor.rgb, fireCol, orangeM * ${fireMix} * (1.0 - uFirePatches));${alphaLine}
}`,
        );
    };
    material.customProgramCacheKey = () =>
        `${prevKey()}|hazard-tint-v12-${tree ? 'tree' : 'flower'}${fadeAlpha ? '-fade' : ''}`;
    material.needsUpdate = true;
}
