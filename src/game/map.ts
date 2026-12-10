import { BLOOD_CRUSH, crushBlood } from './bloodTone';
import {
    CanvasTexture,
    Color,
    DataTexture,
    Mesh,
    MeshBasicMaterial,
    MeshStandardMaterial,
    NearestFilter,
    PlaneGeometry,
    RepeatWrapping,
    SRGBColorSpace,
    Vector2,
    Vector3,
    type Texture,
} from 'three';

import { hypot } from './detMath';
import { FIRE_PATCH_TILE, firePatchPlaceholder, firePatchTexture } from './firePatchTexture';
import { TerrainGrid } from './terrainGrid';
import { DEFAULT_TERRAIN_SHAPE, ISLANDS, isSeaShape, type TerrainShape } from './terrainShapes';
import { groundDetailCacheKey, groundMaterialProfile, PHOTO_BLEND, WEAR_BLEND, bindCloseTileUniforms, closeTileInjectGlsl, closeTileSampleGlsl, closeTileUniformDecls, closeTileVertexShader, closeTileWeightFallbackGlsl, HEX_MAP_FRAGMENT_GLSL, HEX_TILE_FNS, HEX_TILE_UNIFORM_DECL, hexNormalFragmentMapsGlsl, LAWN_SNOW_COLOR_GLSL, SLOPE_ROCK_NORMAL, SLOPE_ROCK_NORMAL_APPLY_GLSL, texRGB, GRASS_VARIANTS, GRASS_VARIANTS_MAP_FRAGMENT_GLSL, grassVariantsGlsl, SLOPE_GROUND_FNS, groundZonesGlsl, slopeGroundGlsl, SNOW_SLOPE_HOLD_GLSL, SOFT_BLOB_MASK_GLSL, textureBombGlsl, WINTER_BARE_GROUND_GLSL } from './groundQuality';
import {
    grassAlbedoUrl,
    grassNormalUrl,
    sandAlbedoUrl,
    loadGrassTextures,
    loadGrassVariantTextures,
    loadRockTextures,
    loadWearGroundTextures,
    loadWorldTexture,
} from './worldTextures';

export { grassAlbedoUrl, grassNormalUrl, sandAlbedoUrl };

/**
 * Shared 0–1 summer-dry grass amount (board + outer meadow + tufts).
 * Driven by scenery season changes; shaders bind this same object.
 */
export const summerDryUniform = { value: 0 };

/**
 * 1 = live fire ground is charcoal (fire VFX medium/high with tongues).
 * 0 = orange puddle (low fire VFX). Shared — one write updates all ground shaders.
 */
export const fireCharcoalGroundUniform = { value: 0 };
/** 1 while any ground fire is live, so the ground shader only reads the fire mask's neighbourhood then */
export const fireLiveUniform = { value: 0 };
/** how strongly burning ground is painted (high / ultra keep it faint and let the flames carry it) */

/**
 * 1 = burning ground is drawn as flickering fire patches on the bare ground (high / ultra:
 * no layer under the fire), 0 = the orange burning sheet
 */
export const firePatchesUniform = { value: 0 };
/** 1 = ultra fire: the patches glow up from under a crust (depth) and cool into thinning cracks */
export const firePatchUltraUniform = { value: 0 };
/** the baked fire patch texture (firePatchTexture.ts); a placeholder until patches are on */
const firePatchTexUniform: { value: import('three').Texture } = { value: firePatchPlaceholder() };

/** Shared battle time for fire flicker — ground + high/ultra vegetation hazard tint. */
export const hazardTimeShared = { value: 0 };

/** world units per grid tile */
export const CELL = 4;

import { THEME } from '../theme';

/** render-only per-cell jitter for the ground frost discs */
function frostHash(n: number): number {
    let x = Math.imul(n ^ 0x9e3779b9, 0x85ebca6b);
    x ^= x >>> 13;
    x = Math.imul(x, 0xc2b2ae35);
    x ^= x >>> 16;
    return (x >>> 0) / 4294967296;
}

/** ground frost fades out in this many opacity steps (one cached disc each) */
const FROST_DISC_STEPS = 12;
import { LAKE_FOAM_FNS_GLSL, LAKE_WATER_Y, lakeShared } from './lakeGlsl';
import { teamColors } from './colors';
import { prefs, type GroundEffectsQuality } from './prefs';

export interface Cell {
    col: number;
    row: number;
}

export function cellKey(cell: Cell): string {
    return `${cell.col}:${cell.row}`;
}

/** The composable dimensions of a battlefield, all in tiles. */
export interface MapSize {
    /** each player's main territory width */
    zoneCols: number;
    /** each player's main territory depth */
    zoneRows: number;
    /** no-placement strip between the two territories (split evenly) */
    neutralRows: number;
    /** width of the flank strips beside the opponent's half */
    flankCols: number;
    /** always-neutral band around the whole board (never deployable) */
    rimCells: number;
}

export const STANDARD_MAP: MapSize = {
    zoneCols: 60,
    zoneRows: 30,
    neutralRows: 10,
    flankCols: 6,
    rimCells: 4,
};

export function mulberry32(seed: number): () => number {
    let a = seed >>> 0;
    return () => {
        a = (a + 0x6d2b79f5) | 0;
        let t = Math.imul(a ^ (a >>> 15), 1 | a);
        t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
        return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
}

/**
 * Where each side's base buildings sit: `xFrac` across the zone width,
 * `rowFrac` into the zone depth (0 = own edge, 1 = toward the neutral strip),
 * `r` the flat-relief radius around the building. Shared by game.ts
 * (spawning) and BattleMap (keeping the ground flat underneath).
 */
export const BASE_ANCHORS = {
    research: { xFrac: 0.25, rowFrac: 0.62, r: 9 },
    command: { xFrac: 0.75, rowFrac: 0.62, r: 9 },
    stronghold: { xFrac: 0.5, rowFrac: 0.22, r: 14 },
    /** The Year attacker's Tent — mid-zone, horizontal center */
    tent: { xFrac: 0.5, rowFrac: 0.5, r: 11 },
    outerTowerRowFrac: 0.36,
    outerTowerXFrac: 0.17,
} as const;

let groundHeightFn: (x: number, z: number) => number = () => 0;

/**
 * Visual terrain height under a world position. Unit MESHES ride this so they
 * stand on the relief; the sim itself keeps walking on the flat y=0 plane.
 * Wired to the active BattleMap when it is constructed.
 */
export function groundHeightAt(x: number, z: number): number {
    return groundHeightFn(x, z);
}

/** a board-less sim (the AI's plan worker): the ground height its TerrainGrid gives */
export function registerSimGroundHeight(fn: (x: number, z: number) => number): void {
    groundHeightFn = fn;
}

/** counts the height functions registered (a new match's board, a new outer world) */
let heightSources = 0;
let groundRevisionFn: () => number = () => 0;

/**
 * Changes whenever {@link worldHeightAt} may give other heights on the board (a new board, a
 * sculpt, a crater, healing) — for render code that keeps what it laid on the ground.
 */
export function groundRevision(): number {
    return heightSources * 2 ** 32 + groundRevisionFn();
}

let groundSurfaceFn: (x: number, z: number) => number = () => 0;

/**
 * The drawn board surface under a point: the ground mesh's own triangle, not the smooth blend
 * {@link groundHeightAt} gives (see TerrainGrid.sampleSurface). Render-only — for markers that
 * must lie exactly on the ground.
 */
export function groundSurfaceAt(x: number, z: number): number {
    return groundSurfaceFn(x, z);
}

let outerHeightFn: (x: number, z: number) => number = () => 0;
let groundUnderIceFn: (x: number, z: number) => number = (x, z) => groundHeightFn(x, z);

/** the scenery registers its outer-terrain height here (0 inside the board) */
export function registerOuterHeight(fn: (x: number, z: number) => number): void {
    outerHeightFn = fn;
    heightSources++;
}

/** the outer world's height alone (0 inside the board): where the lakes are, whatever the board's craters */
export function outerHeightAt(x: number, z: number): number {
    return outerHeightFn(x, z);
}

/** total visual terrain height anywhere: board relief + outer world */
export function worldHeightAt(x: number, z: number): number {
    return groundHeightFn(x, z) + outerHeightFn(x, z);
}

/** {@link worldHeightAt} under frozen water: the ground itself, not the ice's top that is walked on — where water lies */
export function waterGroundAt(x: number, z: number): number {
    return groundUnderIceFn(x, z) + outerHeightFn(x, z);
}

/**
 * Height that keeps a footprint clear of the relief. Uses a single center
 * sample (cheap enough for per-frame battle seating); steep mounds may clip
 * the uphill edge slightly.
 */
export function groundSupportAt(x: number, z: number, _radius = 0.7): number {
    return groundHeightFn(x, z);
}

/**
 * SIM-side alias of {@link groundHeightAt}. The board height is never gated
 * by graphics settings, so both names return the same value — the sim code
 * uses this name to make its determinism requirement explicit.
 */
export function simGroundHeightAt(x: number, z: number): number {
    return groundHeightFn(x, z);
}

/** sim-side alias of {@link groundSupportAt} */
export function simGroundSupportAt(x: number, z: number, _radius = 0.7): number {
    return groundHeightFn(x, z);
}

function smooth01(t: number): number {
    const c = Math.min(1, Math.max(0, t));
    return c * c * (3 - 2 * c);
}

/** Deterministic 0..1 from an int (scorch patchiness, etc.). */
function fractHash(n: number): number {
    let h = Math.imul(n ^ (n >>> 16), 0x45d9f3b) >>> 0;
    h = Math.imul(h ^ (h >>> 16), 0x45d9f3b) >>> 0;
    return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
}

/** seeded smooth 2D value noise in [0, 1] — cheap terrain-shaping building block */
export function makeValueNoise(seed: number): (x: number, y: number) => number {
    const lattice = (ix: number, iy: number): number => {
        let h = (Math.imul(ix, 374761393) + Math.imul(iy, 668265263) + Math.imul(seed, 69069)) | 0;
        h = Math.imul(h ^ (h >>> 13), 1274126177);
        return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
    };
    return (x, y) => {
        const ix = Math.floor(x);
        const iy = Math.floor(y);
        const sx = smooth01(x - ix);
        const sy = smooth01(y - iy);
        const a = lattice(ix, iy);
        const b = lattice(ix + 1, iy);
        const c = lattice(ix, iy + 1);
        const d = lattice(ix + 1, iy + 1);
        return a + (b - a) * sx + (c - a) * sy + (a - b - c + d) * sx * sy;
    };
}

/**
 * The Rolling hills terrain (BattleMap.hillsHeightAt). Tweak here; heights and
 * waves in world units. Real rolling hills are ~10–20× as wide as they are tall.
 */
const HILLS = {
    /** top height (the tallest hills reach ~12 after the valley cut) */
    height: 15,
    /** the largest layer's wave length (world units: a larger board gets more hills, not bigger ones) */
    wave: 32,
    /** fBm layers */
    octaves: 5,
    /** how far the warp bends the ground, and its own wave length */
    warp: 14,
    warpWave: 70,
    /** the share of the noise that stays valley floor (higher = fewer hills, more open ground) */
    valley: 0.5,
    /**
     * where the hills stand: full height towards the left and right of the deployment
     * zones, only `centerWeight` of it in the middle — blending from `sideFrom` × the
     * zone's half-width over `sideOver` × it. Measured on the zone (not the whole
     * board), so any board size, the 2v2 widening and a map's own size all keep the
     * hills on the playable flanks.
     */
    centerWeight: 0.08,
    sideFrom: 0.1,
    sideOver: 0.28,
    /** the angle of repose (rise per run) erosion wears slopes down to — a little over SLOPE_BLOCK_GRADE 0.72 */
    talus: 0.8,
    erosionPasses: 30,
    /** grid spacing the hills are built and eroded on */
    gridStep: 1,
} as const;
/** cos / sin of the turn between two fBm layers (0.47 rad), as constants */
const HILLS_TURN_COS = 0.8915683;
const HILLS_TURN_SIN = 0.4528863;

/** the eight gradient directions (unit vectors as constants: no trig where the sim reads the ground) */
const GRADIENTS: readonly (readonly [number, number])[] = [
    [1, 0],
    [-1, 0],
    [0, 1],
    [0, -1],
    [0.70710678, 0.70710678],
    [-0.70710678, 0.70710678],
    [0.70710678, -0.70710678],
    [-0.70710678, -0.70710678],
];

/**
 * Gradient (Perlin) noise in 0…1: a random direction per lattice point instead
 * of {@link makeValueNoise}'s random value, so its bumps are round — value noise
 * stretches each lone high point along the lattice axes into a plus / cross.
 * Integer hash and plain arithmetic only: the same bits on every peer.
 * `spread` scales its ±0.7 swing around 0.5.
 */
export function makeGradientNoise(seed: number, spread = 1): (x: number, y: number) => number {
    const grad = (ix: number, iy: number): readonly [number, number] => {
        let h = (Math.imul(ix, 374761393) + Math.imul(iy, 668265263) + Math.imul(seed, 69069)) | 0;
        h = Math.imul(h ^ (h >>> 13), 1274126177);
        return GRADIENTS[((h ^ (h >>> 16)) >>> 0) & 7]!;
    };
    // quintic fade: no seams in the slope at the cell edges
    const fade = (t: number) => t * t * t * (t * (t * 6 - 15) + 10);
    return (x, y) => {
        const ix = Math.floor(x);
        const iy = Math.floor(y);
        const fx = x - ix;
        const fy = y - iy;
        const u = fade(fx);
        const v = fade(fy);
        const ga = grad(ix, iy);
        const gb = grad(ix + 1, iy);
        const gc = grad(ix, iy + 1);
        const gd = grad(ix + 1, iy + 1);
        const a = ga[0] * fx + ga[1] * fy;
        const b = gb[0] * (fx - 1) + gb[1] * fy;
        const c = gc[0] * fx + gc[1] * (fy - 1);
        const d = gd[0] * (fx - 1) + gd[1] * (fy - 1);
        const n = a + (b - a) * u + (c - a) * v + (a - b - c + d) * u * v;
        return Math.min(1, Math.max(0, n * spread + 0.5));
    };
}

/** how far a building pad blends into the surrounding shape (wu) */
/**
 * The strongest acid stain can get (rim, core), as a stain weight. Overlapping puddle cells do
 * NOT add up (see stampAcidWear), so this is the whole strength. The ground shows a stain from a
 * weight of about 0.08 and fully from 0.35: at 0.09 / 0.12 the core is ~6% visible, the rim ~0.5%.
 */
const ACID_STAIN_RIM = 0.09;
const ACID_STAIN_CORE = 0.12;

const PAD_BLEND = 10;
/** Highlands: plateau height and mean radius around each Stronghold (wu) */
const HIGHLAND_HEIGHT = 10;
const HIGHLAND_RADIUS = 20;

/** a burning cell dies down (smaller flames, embers on its ground) over its last this-many seconds */
export const FIRE_DYING_SEC = 3;

/** how hard a burning cell still burns, 1 = full blaze … 0 = going out ({@link FIRE_DYING_SEC}) */
export function fireHeatLeft(until: number, now: number): number {
    return Math.min(1, Math.max(0, (until - now) / FIRE_DYING_SEC));
}

function hotHash(ix: number, iz: number): number {
    let h = (ix * 374761393 + iz * 668265263) | 0;
    h = Math.imul(h ^ (h >>> 13), 1274126177);
    return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
}

function hotNoise(x: number, z: number): number {
    const ix = Math.floor(x);
    const iz = Math.floor(z);
    let fx = x - ix;
    let fz = z - iz;
    fx = fx * fx * (3 - 2 * fx);
    fz = fz * fz * (3 - 2 * fz);
    const a = hotHash(ix, iz) + (hotHash(ix + 1, iz) - hotHash(ix, iz)) * fx;
    const b = hotHash(ix, iz + 1) + (hotHash(ix + 1, iz + 1) - hotHash(ix, iz + 1)) * fx;
    return a + (b - a) * fz;
}

/**
 * Where a blaze burns hottest right now (0…1): big patches flaring and dying down in place, so a large
 * fire is not one even sheet. Shared by the ground glow (via the hazard mask) and the flame
 * tongues, so the tall flames stand where the ground glows brightest. Visual only.
 */
export function fireHotspot(x: number, z: number, t: number): number {
    // the patches flare up and die down where they are (two patterns cross-fading), never slide
    const u = x * 0.085;
    const v = z * 0.085;
    const a = 0.5 + 0.5 * Math.sin(t * 0.55);
    const n =
        (hotNoise(u, v) * (1 - a) + hotNoise(u + 17.3, v + 5.9) * a) * 0.65 +
        hotNoise(u * 2.13 + 7.1, v * 2.13 + 3.3 + Math.sin(t * 0.8) * 0.15) * 0.35;
    const k = Math.min(1, Math.max(0, (n - 0.3) / 0.42));
    return k * k * (3 - 2 * k);
}

/** Cheap hash/fbm for high/ultra ground hazards (declared once at shader top). */
const HAZARD_NOISE_GLSL =
    'float hazHash( vec2 p ) {\n' +
    '\treturn fract( sin( dot( p, vec2( 127.1, 311.7 ) ) ) * 43758.5453 );\n' +
    '}\n' +
    'float hazNoise( vec2 p ) {\n' +
    '\tvec2 i = floor( p );\n' +
    '\tvec2 f = fract( p );\n' +
    '\tf = f * f * ( 3.0 - 2.0 * f );\n' +
    '\treturn mix(\n' +
    '\t\tmix( hazHash( i ), hazHash( i + vec2( 1.0, 0.0 ) ), f.x ),\n' +
    '\t\tmix( hazHash( i + vec2( 0.0, 1.0 ) ), hazHash( i + vec2( 1.0, 1.0 ) ), f.x ),\n' +
    '\t\tf.y );\n' +
    '}\n' +
    'float hazFbm( vec2 p ) {\n' +
    '\treturn hazNoise( p ) * 0.55 + hazNoise( p * 2.17 ) * 0.3 + hazNoise( p * 4.31 ) * 0.15;\n' +
    '}\n';

/**
 * Burning ground (every ground tier and fire level): no sheet under the fire — the ground
 * stays as it is, and the fire is many small flat patches lying on it, each flaring up and
 * dying down on its own timeline (some burn while others are out), made of a glowing vein
 * network and ember cells, crimson at a patch's rim to orange in its hot centre. Expects the
 * fire locals (gw, fireB, fireHeat, orangeM, firePatchEmit) in scope.
 */
/**
 * Helpers for {@link FIRE_PATCHES_GLSL} (outside main): the baked patch texture
 * (firePatchTexture.ts — R grain, G lava swell, B patch shape, A the patch's random) and one
 * layer's read of it: how strongly its patch burns here right now, and its grain.
 */
const FIRE_PATCH_TEX_GLSL =
    'uniform sampler2D uFirePatchTex;\n' +
    'void firePatchLayer( vec4 t, float heat, float time, inout float patchV, inout float grain, inout float core ) {\n' +
    '\tfloat pr1 = t.a;\n' +
    '\tfloat pr2 = fract( pr1 * 7.13 + 0.31 );\n' +
    '\tfloat pr3 = fract( pr1 * 13.7 + 0.57 );\n' +
    // its own slow timeline, like a coal on a barbecue: glows up over a few seconds, smoulders,
    // sinks down to a faint glow and stays low a while before it comes up again
    '\tfloat pph = fract( time / ( 7.0 + 6.0 * pr3 ) + pr1 * 7.0 );\n' +
    '\tfloat plife = smoothstep( 0.0, 0.3, pph ) * ( 1.0 - smoothstep( 0.45, 0.85, pph ) );\n' +
    // how far out from its centre it burns now (1 = its full size), smaller as it dies down
    '\tfloat r = min( 1.0, ( 0.55 + 0.45 * plife ) * ( 0.65 + 0.5 * heat ) );\n' +
    // and on top of that it pulses like lava, each patch at its own beat
    '\tfloat ppulse = 0.6 + 0.4 * sin( time * ( 0.35 + 0.28 * pr2 ) + pr1 * 31.0 );\n' +
    '\tfloat pv = ( 1.0 - smoothstep( r * 0.25, r, 1.0 - t.b ) ) * ( 0.25 + 0.75 * plife ) * ppulse;\n' +
    '\tif ( pv > patchV ) {\n' +
    '\t\tpatchV = pv;\n' +
    '\t\tgrain = t.r;\n' +
    // how near its centre: hot there, crimson toward its rim
    '\t\tcore = smoothstep( 1.0 - r, 1.0 - r * 0.3, t.b );\n' +
    '\t}\n' +
    '}\n';

const FIRE_PATCHES_GLSL =
    '\t{\n' +
    '\t\torangeM = 0.0;\n' +
    '\t\tfloat patchArea = smoothstep( 0.1, 0.36, gw ) * ( 1.0 - fireB * 0.85 );\n' +
    '\t\tif ( patchArea > 0.001 ) {\n' +
    // two layers of the baked patches, turned and scaled against each other: twice the
    // patches, and the tile's repeat doesn't show
    `\t\t\tvec4 ft1 = texture2D( uFirePatchTex, vBoardXZ * ${(1 / FIRE_PATCH_TILE).toFixed(6)} );\n` +
    `\t\t\tvec4 ft2 = texture2D( uFirePatchTex, mat2( 0.825, -0.565, 0.565, 0.825 ) * vBoardXZ * ${(1 / (FIRE_PATCH_TILE * 0.885)).toFixed(6)} + vec2( 0.37, 0.71 ) );\n` +
    '\t\t\tfloat patchV = 0.0;\n' +
    '\t\t\tfloat detail = 0.0;\n' +
    '\t\t\tfloat core = 0.0;\n' +
    '\t\t\tfirePatchLayer( ft1, fireHeat, uHazardTime, patchV, detail, core );\n' +
    '\t\t\tfirePatchLayer( ft2, fireHeat, uHazardTime + 37.0, patchV, detail, core );\n' +
    // Grain, not lines: a patch is a clump of many tiny glowing specks and short streaks (the
    // texture's R). The patch sets how much of the grain glows: in its middle the clusters are
    // full of specks, toward its rim only single specks are left.
    '\t\t\tfloat density = smoothstep( 0.0, 1.0, patchV ) * patchArea;\n' +
    '\t\t\tfloat cut = 0.86 - 0.5 * density;\n' +
    // ultra: dying down, the glow draws back into fewer, thinner cracks in a cooling crust
    '\t\t\tcut += uFirePatchUltra * ( 1.0 - fireHeat ) * 0.16;\n' +
    '\t\t\tfloat inPatch = smoothstep( cut, cut + 0.07, detail ) * ( 0.4 + 0.6 * density );\n' +
    // the hottest specks: where the grain peaks high above the cut
    '\t\t\tfloat hotSpeck = smoothstep( cut + 0.1, cut + 0.2, detail );\n' +
    // lava flow: the brightness swells and sinks slowly through the patch
    '\t\t\tfloat lava = 0.7 + 0.3 * texture2D( uFirePatchTex, vBoardXZ * 0.0244 + vec2( uHazardTime * 0.011, -uHazardTime * 0.008 ) ).g;\n' +
    // scattered embers glowing between the patches, blinking
    '\t\t\tfloat emberDot = smoothstep( 0.8, 0.9, texture2D( uFirePatchTex, vBoardXZ * 0.083 + floor( uHazardTime * 0.8 ) * vec2( 0.37, 0.61 ) ).r ) * 0.5 * patchArea;\n' +
    '\t\t\tfloat burnV = clamp( inPatch * lava + emberDot, 0.0, 1.0 );\n' +
    // colour: a very dark red-orange is the fire's base tone; the veins run from deep crimson
    // at a patch's rim to glowing red in its hot centre, red-orange only on the very hottest.
    // Little green on purpose: the bloom boost and tone mapping push it toward yellow. The whole fire breathes a
    // little hotter and cooler together.
    '\t\t\tfloat patchHue = 0.5 + 0.5 * sin( uHazardTime * 1.6 );\n' +
    '\t\t\tfloat heatC = clamp( core * 0.7 + hotSpeck * 0.3 + ( patchHue - 0.5 ) * 0.3, 0.0, 1.0 );\n' +
    '\t\t\tvec3 patchCol = mix( vec3( 0.36, 0.012, 0.0 ), vec3( 0.92, 0.055, 0.0 ), smoothstep( 0.0, 0.55, heatC ) );\n' +
    '\t\t\tpatchCol = mix( patchCol, vec3( 1.0, 0.11, 0.002 ), smoothstep( 0.55, 0.95, heatC ) );\n' +
    '\t\t\tpatchCol = mix( patchCol, vec3( 1.0, 0.19, 0.01 ), smoothstep( 0.92, 1.0, heatC ) * hotSpeck );\n' +
    // the ground all through the fire is singed: darker and greyer, in soft uneven stretches
    // (no fresh green lawn between the veins), darkest inside a burning patch, easing off where
    // the fire dies down. Not tinted brown: that read as dry clay.
    '\t\t\tfloat singe = patchArea * ( 0.29 + 0.21 * smoothstep( 0.3, 0.7, ft1.g ) ) * ( 0.55 + 0.45 * smoothstep( 0.0, 0.4, fireHeat ) );\n' +
    '\t\t\tsinge = clamp( singe + density * 0.2, 0.0, 0.9 );\n' +
    '\t\t\tdiffuseColor.rgb = mix( diffuseColor.rgb, vec3( dot( diffuseColor.rgb, vec3( 0.299, 0.587, 0.114 ) ) ), singe * 0.7 ) * ( 1.0 - singe );\n' +
    // and between the veins it glows a very dark red-orange of its own
    '\t\t\tdiffuseColor.rgb = mix( diffuseColor.rgb, vec3( 0.06, 0.01, 0.0 ), smoothstep( 0.0, 0.5, burnV ) * 0.9 );\n' +
    // the hottest veins of a hot centre glow well past the bloom threshold (~0.9), so they shine
    // out on screen; the rest stays below it, so the fire doesn't bloom into a sheet
    '\t\t\tfloat bloomBoost = 1.0 + 1.4 * smoothstep( 0.5, 0.95, heatC ) * hotSpeck;\n' +
    // overall the fire glows at 80% of that, so it never goes too bright (the hottest veins still reach bloom)
    '\t\t\tfirePatchEmit = ( patchCol * burnV * 1.2 * bloomBoost + vec3( 0.26, 0.012, 0.0 ) * density * lava * ( 0.4 + 0.6 * core ) * 0.55 ) * 0.8;\n' +
    // ultra: depth — a soft deeper glow under the crust, read a little along the view ray, so
    // the embers seem to lie down in the cracks (it shifts against the veins as the camera moves)
    '\t\t\tif ( uFirePatchUltra > 0.5 ) {\n' +
    '\t\t\t\tvec3 fireVd = normalize( cameraPosition - vGroundWorld );\n' +
    '\t\t\t\tvec2 firePar = -fireVd.xz / max( fireVd.y, 0.35 ) * 0.4;\n' +
    `\t\t\t\tfloat fireDeep = texture2D( uFirePatchTex, ( vBoardXZ + firePar ) * ${(1 / FIRE_PATCH_TILE).toFixed(6)}, 2.5 ).r;\n` +
    '\t\t\t\tfloat fireUnder = smoothstep( 0.35, 0.75, fireDeep ) * density * ( 1.0 - burnV ) * ( 0.4 + 0.6 * fireHeat );\n' +
    '\t\t\t\tfirePatchEmit += vec3( 0.42, 0.022, 0.0 ) * fireUnder * lava * 0.5;\n' +
    '\t\t\t}\n' +
    '\t\t\torangeM = burnV;\n' +
    '\t\t}\n' +
    '\t}\n';

/**
 * Oil / fire / acid albedo. High/ultra: sluggish tar, active embers, bubbling acid.
 * Lower tiers keep a readable flat puddle.
 * Expects `footWear` (0..1 footstep / sand-wear strength) already in scope —
 * used to disturb oil and acid so trails stay readable under puddles.
 */
function groundHazardColorGlsl(rich: boolean): string {
    const masks =
        '\tvec3 haz = texture2D(uHazardMask, vMacroUv).rgb;\n' +
        (rich
            ? '\tfloat oilM = 0.0;\n'
            : '\tfloat oilM = smoothstep(0.04, 0.28, haz.r);\n') +
        '\tfloat fireG = smoothstep(0.14, 0.5, haz.g);\n' +
        // how hard it burns (the mask's green: full blaze high, dying down to embers low — syncHazardFromField)
        '\tfloat fireHeat = smoothstep(0.52, 0.84, haz.g);\n' +
        '\tfloat fireB = smoothstep(0.12, 0.48, haz.b);\n' +
        '\tfloat orangeM = fireG * (1.0 - fireB * 0.85);\n' +
        '\tfloat acidM = fireB * (1.0 - fireG * 0.85);\n' +
        '\tfloat footPrint = smoothstep( 0.06, 0.36, footWear );\n' +
        // light the fire patches give off (added as emissive, so shadow doesn't dim them)
        '\tvec3 firePatchEmit = vec3( 0.0 );\n';
    const oilFoot =
        // Footsteps thin the oil film and leave darker stirred-tar tracks.
        '\tfloat oilPrint = oilM * footPrint;\n' +
        '\toilM *= 1.0 - footPrint * 0.155;\n';
    const oilFootAfter =
        '\tvec3 oilTrack = vec3( 0.05, 0.035, 0.02 );\n' +
        '\tdiffuseColor.rgb = mix( diffuseColor.rgb, oilTrack, oilPrint * 0.205 );\n';
    const acidFoot =
        // Corroded tracks: darker pressed acid + a lime edge where the film breaks.
        '\tfloat acidPrint = acidM * footPrint;\n' +
        '\tacidCol = mix( acidCol, vec3( 0.02, 0.07, 0.015 ), acidPrint * 0.175 );\n' +
        '\tacidCol = mix( acidCol, vec3( 0.55, 0.95, 0.22 ), acidPrint * footPrint * 0.0875 );\n';
    if (!rich) {
        return (
            masks +
            oilFoot +
            '\tdiffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.002, 0.002, 0.002), oilM * 0.995);\n' +
            oilFootAfter +
            // the fire patches (baked texture: no noise needed here)
            '\tfloat gw = haz.g;\n' +
            FIRE_PATCHES_GLSL +
            '\tfloat bubble = 0.7 + 0.3 * sin(uHazardTime * 3.0 + vMacroUv.x * 60.0 - vMacroUv.y * 50.0);\n' +
            '\tvec3 acidCol = mix(vec3(0.04, 0.14, 0.02), vec3(0.38, 0.92, 0.12), bubble);\n' +
            acidFoot +
            '\tdiffuseColor.rgb = mix(diffuseColor.rgb, acidCol, acidM * 0.88);\n'
        );
    }
    return (
        masks +
        // Oil: photo-like black tar — solid core, frayed rim, mild center fretting.
        // (only where there is oil: the noise is costly and the rest of the board has none)
        '\tfloat oilFilm = 0.0;\n' +
        '\tif ( haz.r > 0.04 ) {\n' +
        '\tfloat oilBase = smoothstep( 0.04, 0.28, haz.r );\n' +
        '\tfloat oilEdge = smoothstep( 0.02, 0.18, oilBase ) * ( 1.0 - smoothstep( 0.28, 0.62, oilBase ) );\n' +
        '\tfloat oilChew = hazFbm( vBoardXZ * 1.55 + vec2( 3.1, 7.7 ) );\n' +
        '\tfloat oilChew2 = hazNoise( vBoardXZ * 3.2 + 11.0 );\n' +
        '\tfloat oilFray = oilChew * 0.55 + oilChew2 * 0.45;\n' +
        '\toilM = oilBase * ( 1.0 - oilEdge * ( 1.0 - smoothstep( 0.32, 0.78, oilFray ) ) * 0.9 );\n' +
        // Sparse thin spots inside the puddle — larger than before, milder cut.
        '\tfloat oilCenter = smoothstep( 0.3, 0.6, oilBase );\n' +
        '\tfloat oilFret = hazNoise( vBoardXZ * 0.67 + 4.2 );\n' +
        '\tfloat oilFret2 = hazNoise( vBoardXZ * 1.2 + 13.0 );\n' +
        '\tfloat oilFretMask = smoothstep( 0.74, 0.93, oilFret ) * smoothstep( 0.5, 0.82, oilFret2 );\n' +
        '\toilM *= 1.0 - oilCenter * oilFretMask * 0.11;\n' +
        oilFoot +
        '\tfloat oilFlow = hazFbm( vBoardXZ * 0.14 + vec2( uHazardTime * 0.032, uHazardTime * 0.019 ) );\n' +
        // Sparse cool grey specular film (like wet pool reflection), rest stays black.
        '\tfloat oilFilmN = hazNoise( vBoardXZ * 0.42 + vec2( uHazardTime * 0.02, -uHazardTime * 0.015 ) );\n' +
        '\toilFilm = smoothstep( 0.7, 0.92, oilFlow ) * smoothstep( 0.62, 0.88, oilFilmN );\n' +
        '\tvec3 oilCol = mix( vec3( 0.0012, 0.0012, 0.0012 ), vec3( 0.28, 0.29, 0.3 ), oilFilm * 0.35 );\n' +
        '\tdiffuseColor.rgb = mix( diffuseColor.rgb, oilCol, oilM * 0.995 );\n' +
        oilFootAfter +
        '\t}\n' +
        '\tfloat gw = haz.g;\n' +
        FIRE_PATCHES_GLSL +
        // Acid: pulsing cells + lime rings (not oil-slow, not fire-flicker). Only where there is acid.
        '\tif ( acidM > 0.0 ) {\n' +
        '\tvec2 acidCell = floor( vBoardXZ * 0.52 );\n' +
        '\tvec2 acidF = fract( vBoardXZ * 0.52 );\n' +
        '\tfloat acidBest = 8.0;\n' +
        '\tfor ( int j = -1; j <= 1; j ++ ) {\n' +
        '\t\tfor ( int i = -1; i <= 1; i ++ ) {\n' +
        '\t\t\tvec2 g = vec2( float( i ), float( j ) );\n' +
        '\t\t\tfloat id = hazHash( acidCell + g );\n' +
        '\t\t\tvec2 o = vec2( id, hazHash( acidCell + g + 17.3 ) );\n' +
        '\t\t\tfloat pulse = 0.55 + 0.45 * sin( uHazardTime * 1.7 + id * 31.0 );\n' +
        '\t\t\tacidBest = min( acidBest, length( g + o - acidF ) / pulse );\n' +
        '\t\t}\n' +
        '\t}\n' +
        '\tfloat acidCaustic = hazFbm( vBoardXZ * 0.62 + vec2( uHazardTime * 0.19, -uHazardTime * 0.14 ) );\n' +
        '\tfloat acidRing = smoothstep( 0.48, 0.32, acidBest ) * smoothstep( 0.14, 0.26, acidBest );\n' +
        '\tfloat acidCore = smoothstep( 0.30, 0.06, acidBest );\n' +
        '\tvec3 acidCol = mix( vec3( 0.03, 0.12, 0.02 ), vec3( 0.2, 0.82, 0.1 ), acidCaustic );\n' +
        '\tacidCol = mix( acidCol, vec3( 0.48, 0.98, 0.18 ), acidCore * 0.75 );\n' +
        '\tacidCol = mix( acidCol, vec3( 0.85, 1.0, 0.38 ), acidRing * 0.85 );\n' +
        acidFoot +
        '\tdiffuseColor.rgb = mix( diffuseColor.rgb, acidCol, acidM * 0.88 );\n' +
        '\t}\n'
    );
}

const HAZARD_ROUGHNESS_GLSL =
    // Wet only where the grey film sits; edges stay a touch duller (coated grass).
    '\troughnessFactor = mix( roughnessFactor, 0.1, oilM * 0.55 );\n' +
    '\troughnessFactor = mix( roughnessFactor, 0.08, oilM * oilFilm * 0.4 );\n' +
    '\troughnessFactor = mix( roughnessFactor, 0.76, orangeM * 0.4 );\n' +
    '\troughnessFactor = mix( roughnessFactor, 0.22, acidM * 0.75 );\n';

/**
 * A battlefield built from a {@link MapSize}. Owns the grid math
 * (world x: -halfW..+halfW with +x screen-right; world z: -halfH at the enemy
 * edge (far) to +halfH at the player edge (near); rows counted from the
 * player edge) and generates the ground mesh.
 */
/** deployment overlay: the shade over ground the local seat can't place on */
const PLACE_BLOCKED_SHADE = 'rgba(6, 10, 14, 0.45)';

/** how opaque the single-cell lines get when shown (1 = as painted) */
const CELL_GRID_OPACITY = 0.5;
/** the faint grid left standing while no unit is being positioned (0 = hidden) */
const CELL_GRID_IDLE_OPACITY = 0.1;
/** the tiles other units stand on, tinted while a unit is positioned (with the cell lines) */
const OCCUPIED_TINT = [255, 186, 92] as const;
const OCCUPIED_OPACITY = 0.32;

/** the cell lines' ripple: wave speed (wu/s), soft front width (wu), front glow (× line alpha) */
const CELL_RIPPLE_SPEED = 400;
const CELL_RIPPLE_FRONT = 6;
const CELL_RIPPLE_GLOW = 2;
/** the ripple starts as a disc this big (wu) around the unit, already revealed */
const CELL_RIPPLE_START = 14;
/** seconds for the cell lines to fade out when positioning ends */
const CELL_GRID_FADE_OUT_S = 0.12;
/** seconds to fade in on later reveals (after the round's first ripple) */
const CELL_GRID_FADE_IN_S = 0.12;

/** board ground shader features the benchmark can leave out (BattleMap.benchGroundWithout) */
export type GroundBenchFeature =
    | 'hex'
    | 'hexNormals'
    | 'variants'
    | 'closeTile'
    | 'detail'
    | 'zones'
    | 'rock'
    | 'rockNormal'
    | 'slopeEarth'
    | 'wear'
    | 'aniso';

/**
 * The board's ground under painted water and moats, as the lakes outside have it
 * (scenery's meadow shader): the bank wet and dark, sand in the shallows, stones
 * below, brown silt in the deep, everything darker and cooler the deeper it lies —
 * so the depth reads from above. The ground's own texture stays in it as grain.
 * `rich` (high, ultra): a foam line at the water's edge and caustics on the
 * shallow bed, both gone under ice. `sea` ('islands'): the surf runs higher up the
 * beach and breakers roll in through the shallows.
 */
function boardLakeBedGlsl(rich: boolean, sea: boolean): string {
    return `
	{
		float bwDepth = ${LAKE_WATER_Y.toFixed(2)} - vGroundWorld.y;${rich ? `
		// the slope, for the foam below — taken out here: screen derivatives are undefined inside
		// a branch that neighbouring pixels may not take (seams along the water's edge)
		float bwRise = length(vec2(dFdx(vGroundWorld.y), dFdy(vGroundWorld.y)));
		float bwRun = max(length(vec2(dFdx(vBoardXZ.x), dFdy(vBoardXZ.y))), 1e-4);` : ''}
		if (bwDepth > -0.8) {
			float bwN = lfNoise(vBoardXZ * 0.21) * 0.6 + lfNoise(vBoardXZ * 0.73 + 11.0) * 0.4;
			float bwLum = dot(diffuseColor.rgb, vec3(0.299, 0.587, 0.114));
			// the bank: wet and darker just above the water line
			float bwWet = smoothstep(-0.8, 0.0, bwDepth) * (1.0 - smoothstep(0.0, 0.3, bwDepth));
			diffuseColor.rgb *= 1.0 - 0.3 * bwWet;
			// the bed: sand, then stones, then silt — the edges ragged with noise
			// (wet sand: darker than dry, a little green from the water over it)
			vec3 bwBed = mix(vec3(0.50, 0.46, 0.33), vec3(0.40, 0.40, 0.34), smoothstep(0.45, 1.2, bwDepth + (bwN - 0.5) * 0.5));
			bwBed = mix(bwBed, vec3(0.30, 0.25, 0.18), smoothstep(1.3, 2.7, bwDepth + (bwN - 0.5) * 0.8));
			bwBed *= mix(0.8, 1.2, clamp(bwLum * 2.5, 0.0, 1.0)) * (0.85 + 0.3 * bwN);
			// under water a little greener and darker (the water surface does most of the
			// darkening with depth: two darkenings made shallow and deep the same dark)
			bwBed *= mix(vec3(0.88, 0.93, 0.88), vec3(0.62, 0.70, 0.72), smoothstep(0.0, 3.5, bwDepth));
			diffuseColor.rgb = mix(diffuseColor.rgb, bwBed, smoothstep(-0.05, 0.25, bwDepth));${rich ? `
			float bwThaw = 1.0 - smoothstep(0.0, 0.5, uLakeFreeze);
			// sunlit net on the shallow bed
			// (a finer net than the lakes', faint: thick bright lines read as white noodles)
			float bwCaus = lakeCaustics(vBoardXZ * 1.8, uLakeTime);
			bwCaus *= bwCaus * smoothstep(0.15, 0.6, bwDepth) * (1.0 - smoothstep(1.2, 3.5, bwDepth));
			diffuseColor.rgb += bwCaus * bwThaw * vec3(0.16, 0.16, 0.11);
			// broken foam where the water laps at the bank. lakeFoam measures in depth: on a
			// gentle painted bank that is a wide white rim, so the depth is given as if the bank
			// were as steep as a lake's (the line stays about a metre wide however flat it runs)
			float bwSteep = max(bwRise / bwRun, 0.02);
			float bwAsLake = bwDepth * max(1.0, 0.35 / bwSteep);
			float bwFoam = lakeFoam(vBoardXZ, uLakeTime, bwAsLake, lakeShoreSurge(vBoardXZ, uLakeTime) * ${sea ? '2.4' : '1.0'} * min(1.0, bwSteep / 0.35)) * ${sea ? '0.75' : '0.18'};${sea ? `
			// breakers: white lines parallel to the shore, rolling in (their phase runs toward
			// the beach), broken up by drifting flecks, only through the shallows
			float bwRoll = sin(bwAsLake * 5.0 + uLakeTime * 1.4 + lfNoise(vBoardXZ * 0.05) * 6.2831);
			float bwBreak = smoothstep(0.82, 0.98, bwRoll) * smoothstep(0.1, 0.4, bwAsLake) * (1.0 - smoothstep(1.0, 2.2, bwAsLake))
				* smoothstep(0.3, 0.6, lfNoise(vBoardXZ * 1.9 + vec2(uLakeTime * 0.2, -uLakeTime * 0.15)));
			bwFoam = max(bwFoam, bwBreak * 0.6);` : ''}
			diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.92, 0.95, 0.96), bwFoam * bwThaw);` : ''}
		}
	}
`;
}

export class BattleMap {
    readonly cols: number;
    readonly rows: number;
    readonly width: number;
    readonly height: number;
    readonly halfW: number;
    readonly halfH: number;

    /** round 1 restricts deployment to the main zones; the game unlocks these from round 2 */
    flanksUnlocked = false;
    /** when unlocked, the neutral strip is split between the players (half each) */
    neutralUnlocked = false;
    /**
     * Network guests own the FAR half: both peers hold the IDENTICAL board
     * and only the camera differs — no coordinates are ever mirrored.
     */
    ownAtFar = false;

    /** live sand-wear mask is ready for stamping */
    get sandReady(): boolean {
        return this.sandMask !== null;
    }

    /** the field's macro tone canvas — the outer meadow samples its clamped edge */
    groundMacro: CanvasTexture | null = null;

    /** live sand-wear mask (null until ground textures finish loading) */
    private sandMask: CanvasTexture | null = null;
    /** the wear layer (R sand/footprints, G stains, B scorch) the ground shows, if wear is on */
    get wearMask(): CanvasTexture | null {
        return this.sandMask;
    }
    /** static match-start mud patches — drawn under snow; not stamped by units */
    private baseSandMask: CanvasTexture | null = null;
    /**
     * Optional gore hue under blood stains (wear.g). Black = default dark red;
     * non-black RGB = darkened unit bloodColor (e.g. zombie acid green).
     */
    private bloodTintMask: CanvasTexture | null = null;
    /** the colour of the stains in the wear layer's G channel (blood red, zombie green…), if any */
    get stainTintMask(): CanvasTexture | null {
        return this.bloodTintMask;
    }
    private bloodTintCtx: CanvasRenderingContext2D | null = null;
    private sandCtx: CanvasRenderingContext2D | null = null;
    private sandW = 0;
    private sandH = 0;
    private sandDirty = false;
    private sandFlushAt = 0;
    /** hazard cells whose burning has already left its scar this round (see stampScorchUnderFire) */
    private fireScorchCells: Uint8Array | null = null;
    /** hazard cells whose acid has already been stained into the wear layer (see stampAcidStain) */
    private acidStained = new Set<number>();

    /**
     * Oil / active-fire mask (separate from wear RGB): R = oil, G = fire.
     * Driven by HazardField for look only — never gameplay truth.
     */
    private hazardMask: CanvasTexture | null = null;
    private hazardCtx: CanvasRenderingContext2D | null = null;
    private hazardW = 0;
    private hazardH = 0;
    private hazardDirty = false;
    private hazardFlushAt = 0;
    /** updated each frame for fire flicker in the ground shader */
    private hazardTimeUniform: { value: number } | null = null;
    /** what the board ground shader was last built from (benchGroundWithout rebuilds it) */
    private groundShaderArgs: { macro: CanvasTexture; opts: Parameters<BattleMap['attachGroundShader']>[2] } | null = null;
    /** mirrors {@link fireCharcoalGroundUniform} for CPU-side stamp decisions */
    private fireCharcoalGround = false;
    /** 0..1 weather-driven snow dusting on the board (see `setSnowCover`) */
    private snowCoverUniform: { value: number } | null = null;
    /** the dark twin of the single-cell grid lines; its opacity follows the snow (see createOverlayMesh) */
    private overlayDarkGrid: MeshBasicMaterial | null = null;
    /** the dark twin of the grid's outer edge (always on, follows only the snow) */
    private overlayDarkEdge: MeshBasicMaterial | null = null;
    /**
     * Settles once the latest ground mesh has its detailed material (textures from the
     * boot preload, so normally a few microtasks after createMesh) — the game compiles
     * it then, before the first frame, instead of on first draw mid-intro.
     */
    groundReady: Promise<void> = Promise.resolve();
    /** the overlay's shade over ground this seat can't place on (faded with the deployment focus) */
    private overlayShade: MeshBasicMaterial | null = null;
    /** 0..1 deployment focus: this seat is placing (the game eases it) */
    private deployShade = 0;
    /** the single-cell grid lines (light); shown only while a unit is selected */
    private overlayCellGrid: MeshBasicMaterial | null = null;
    /**
     * The cell lines ripple in from the unit being positioned (revealed inside
     * `radius`) and fade out quickly. Shared by the light lines and their snow
     * twin; the board size is a uniform, not baked (cached programs).
     */
    private readonly cellRipple = {
        center: { value: new Vector2() },
        radius: { value: 0 },
        board: { value: new Vector2() },
        /** alpha (× the material's) everywhere, whatever the ripple: the faint idle grid */
        floor: { value: 1 },
    };
    /** radius at which the ripple has passed the whole board */
    private cellRippleEnd = 0;
    private cellGridOn = false;
    /** one texel per tile: the tiles other units stand on (see setOccupiedCells) */
    private occupiedTex: DataTexture | null = null;
    private overlayOccupied: MeshBasicMaterial | null = null;
    private occupiedSig = '';
    /** alpha of the cell lines as a fraction of CELL_GRID_OPACITY: idle faint ↔ 1 shown */
    private cellGridFade = 0;
    /** the ripple plays once per deployment round; later reveals just fade in */
    private cellRippleUsed = false;
    /** the last focus point, where the ripple starts */
    private readonly cellRippleLast = new Vector2();
    private overlaySnow = 0;

    /** ground texture + wear quality (the board's SHAPE is never gated) */
    private groundEffects: GroundEffectsQuality = prefs().groundEffects;

    setGroundEffects(quality: GroundEffectsQuality): void {
        this.groundEffects = quality;
    }

    /** wear stamping runs on high/medium; 'low' keeps the texture only */
    private wearEnabled(): boolean {
        return this.groundEffects === 'high' || this.groundEffects === 'medium';
    }

    constructor(
        readonly size: MapSize = STANDARD_MAP,
        /** the generated board relief ({@link TerrainShape}); a static landscape overrides it */
        readonly shape: TerrainShape = DEFAULT_TERRAIN_SHAPE,
        /**
         * The Year: level a pad (and keep trees off it) for the attacker's
         * Tent. Other matches have no Tent, so no flat circle mid-zone.
         */
        readonly tentPad = false,
    ) {
        this.cols = size.zoneCols + 2 * size.flankCols + 2 * size.rimCells;
        this.rows = 2 * size.zoneRows + size.neutralRows + 2 * size.rimCells;
        this.width = this.cols * CELL;
        this.height = this.rows * CELL;
        this.halfW = this.width / 2;
        this.halfH = this.height / 2;
        this.terrain = new TerrainGrid(this);
        this.terrain.setBase((x, z) => this.proceduralHeightAt(x, z));
        groundHeightFn = (x, z) => this.terrain.sample(x, z);
        groundSurfaceFn = (x, z) => this.terrain.sampleSurface(x, z);
        groundUnderIceFn = (x, z) => this.terrain.sampleGround(x, z);
        groundRevisionFn = () => this.terrain.revision;
        heightSources++;
    }

    cellCenter(col: number, row: number): Vector3 {
        return new Vector3(-this.halfW + (col + 0.5) * CELL, 0, this.halfH - (row + 0.5) * CELL);
    }

    /** center of a cols x rows tile rectangle anchored at `cell` (its top-left, enemy-most tile) */
    areaCenter(cell: Cell, cols: number, rows: number): Vector3 {
        return new Vector3(
            -this.halfW + (cell.col + cols / 2) * CELL,
            0,
            this.halfH - (cell.row + rows / 2) * CELL,
        );
    }

    inBounds(cell: Cell): boolean {
        return cell.col >= 0 && cell.col < this.cols && cell.row >= 0 && cell.row < this.rows;
    }

    worldToCell(p: Vector3): Cell | null {
        const col = Math.floor((p.x + this.halfW) / CELL);
        const row = Math.floor((this.halfH - p.z) / CELL);
        if (col < 0 || col >= this.cols || row < 0 || row >= this.rows) return null;
        return { col, row };
    }

    private inRim(cell: Cell): boolean {
        const r = this.size.rimCells;
        return cell.col < r || cell.col >= this.cols - r || cell.row < r || cell.row >= this.rows - r;
    }

    /** flank strips sit inside the outer rim, beside the main zone */
    private inFlankCols(col: number): boolean {
        const r = this.size.rimCells;
        const f = this.size.flankCols;
        return (col >= r && col < r + f) || (col >= this.cols - r - f && col < this.cols - r);
    }

    /** rows of a side's territory, measured from its own playable edge (grows into the middle strip once unlocked) */
    private ownRows(): number {
        return this.size.zoneRows + (this.neutralUnlocked ? this.size.neutralRows / 2 : 0);
    }

    /** own half minus the opponent's flanks, plus (once unlocked) own flanks beside the opponent's half */
    private zoneHalf(cell: Cell, near: boolean): boolean {
        if (this.inRim(cell)) return false;
        const rim = this.size.rimCells;
        const zr = this.ownRows();
        const inNear = cell.row >= rim && cell.row < rim + zr;
        const inFar = cell.row >= this.rows - rim - zr && cell.row < this.rows - rim;
        const ownHalf = near ? inNear : inFar;
        const oppHalf = near ? inFar : inNear;
        if (!this.inFlankCols(cell.col)) return ownHalf;
        return this.flanksUnlocked && oppHalf;
    }

    isPlayerCell(cell: Cell): boolean {
        return this.zoneHalf(cell, !this.ownAtFar);
    }

    isEnemyCell(cell: Cell): boolean {
        return this.zoneHalf(cell, this.ownAtFar);
    }

    /** flank strips beside the opponent's half — deployable from round 2 once unlocked */
    isFlankDeployCell(cell: Cell, team: 'player' | 'enemy'): boolean {
        if (!this.flanksUnlocked || this.inRim(cell) || !this.inFlankCols(cell.col)) return false;
        const near = team === 'player' ? !this.ownAtFar : this.ownAtFar;
        const rim = this.size.rimCells;
        const zr = this.ownRows();
        const oppHalf = near
            ? cell.row >= this.rows - rim - zr && cell.row < this.rows - rim
            : cell.row >= rim && cell.row < rim + zr;
        return oppHalf;
    }

    /**
     * Whether `cell` is a team's frontline: the tile straight ahead of it
     * (toward the other side) is the other side's zone — once the middle strip
     * is split, the two zones touch along one line.
     */
    isFrontlineCell(cell: Cell, team: 'player' | 'enemy'): boolean {
        const near = team === 'player' ? !this.ownAtFar : this.ownAtFar;
        const ahead = { col: cell.col, row: cell.row + (near ? 1 : -1) };
        if (!this.inBounds(ahead)) return false;
        return team === 'player' ? this.isEnemyCell(ahead) : this.isPlayerCell(ahead);
    }

    /**
     * Whether `cell` is a zone's outermost column beside a flank strip — the
     * tile next to where the other side's flank packs deploy (whether the
     * flanks are unlocked yet or not, so a wall placed early stays legal).
     */
    isFlankEdgeCell(cell: Cell): boolean {
        if (this.inRim(cell) || this.inFlankCols(cell.col)) return false;
        return this.inFlankCols(cell.col - 1) || this.inFlankCols(cell.col + 1);
    }

    /** center row of a team's main zone (near = row 0 side, the +z edge) */
    zoneCenterRow(near: boolean): number {
        const rim = this.size.rimCells;
        const half = Math.floor(this.size.zoneRows / 2);
        return near ? rim + half : this.rows - 1 - rim - half;
    }

    private readonly reliefNoise = makeValueNoise(9241);
    /** the Rolling hills' noise: gradient noise (round hills; value noise made plus-shaped ones), spread to the old one's height */
    private readonly hillsNoise = makeGradientNoise(9241, 0.6);

    /**
     * Board relief under a world XZ. Sim locomotion samples slope from this;
     * ballistics and feetY read the same field so every peer agrees.
     * Flat across the outer rim (to meet the outer meadow at y=0) and under
     * the base buildings (so the castles sit cleanly).
     */
    /**
     * The board's relief. ALWAYS on — never gated by graphics settings: the
     * sim's ballistics read it, so it must be identical on every machine in a
     * match, and the visuals simply show the same truth.
     *
     * When a landscape bake / mountain-editor sculpt is active,
     * {@link setReliefOverride} replaces the procedural field so units,
     * buildings, ballistics and the deploy grid all follow the sculpt.
     */
    private reliefOverride: ((x: number, z: number) => number) | null = null;
    /**
     * The relief the match plays on, as a grid at the board mesh's vertices:
     * sim, ballistics and visuals all read it, battle effects deform it (see
     * terrainGrid.ts).
     */
    readonly terrain: TerrainGrid;

    setReliefOverride(fn: ((x: number, z: number) => number) | null): void {
        this.reliefOverride = fn;
        this.terrain.setBase(this.reliefSampler());
    }

    /** the undeformed relief function in effect right now (a later override doesn't change the returned one) */
    reliefSampler(): (x: number, z: number) => number {
        return this.reliefOverride ?? ((x, z) => this.proceduralHeightAt(x, z));
    }

    /** the board height at a world point (deformations included) */
    heightAt(x: number, z: number): number {
        return this.terrain.sample(x, z);
    }

    /** The generated board relief for this match's {@link shape} (used when no landscape override is set). */
    proceduralHeightAt(x: number, z: number): number {
        if (this.shape === 'standard') return this.standardHeightAt(x, z);
        const raw = this.shapeRawHeight(x, z);
        // buildings stand on flat pads at the height the shape gives their center
        let h = raw;
        for (const pad of this.shapePads()) {
            const d = hypot(x - pad.x, z - pad.z);
            if (d >= pad.r + PAD_BLEND) continue;
            h = pad.y + (h - pad.y) * smooth01((d - pad.r) / PAD_BLEND);
        }
        return h;
    }

    private padCache: { x: number; z: number; r: number; y: number }[] | null = null;
    private shapePads(): { x: number; z: number; r: number; y: number }[] {
        if (!this.padCache) {
            this.padCache = this.baseAnchors().map((a) => ({ ...a, y: this.shapeRawHeight(a.x, a.z) }));
        }
        return this.padCache;
    }

    /**
     * Value noise that looks the same from both sides: the board is point
     * symmetric (x, z) → (−x, −z), so neither player gets the better hills.
     * Averaging two samples narrows the spread; it is stretched back around 0.5.
     */
    private symNoise(x: number, z: number, wave: number, ox: number, oz: number): number {
        const a = this.reliefNoise(x / wave + ox, z / wave + oz);
        const b = this.reliefNoise(-x / wave + ox, -z / wave + oz);
        return Math.min(1, Math.max(0, 0.5 + ((a + b) * 0.5 - 0.5) * 1.8));
    }

    /** the shape before building pads — every shape keeps the board's outer edge at y 0 so the meadow meets it */
    private shapeRawHeight(x: number, z: number): number {
        const rimW = this.size.rimCells * CELL;
        const edge = Math.min(this.halfW - Math.abs(x), this.halfH - Math.abs(z));
        const zoneDepth = this.size.zoneRows * CELL;
        const zoneWidth = this.size.zoneCols * CELL;
        if (this.shape === 'islands') return this.islandsHeightAt(x, z);
        if (this.shape === 'hills') {
            // rolling hills (see hillsHeightAt) out to the flanks, easing to the meadow only near the edge
            return this.hillsHeightAt(x, z) * smooth01((edge - rimW * 0.5) / 10);
        }
        if (this.shape === 'highlands') {
            // each Stronghold on a small, high plateau with an uneven cliff
            // edge, and one gentle ramp up; the rest of the board low and easy
            const side = z >= 0 ? 1 : -1;
            const xs = x * side; // side-local: the enemy's plateau is the mirror image
            const zs = z * side;
            const keepZ = this.halfH - rimW - zoneDepth * BASE_ANCHORS.stronghold.rowFrac;
            const cz = keepZ + 2.4;
            const dx = xs;
            const dz = zs - cz;
            const d = hypot(dx, dz);
            const ux = d > 1e-6 ? dx / d : 0;
            const uz = d > 1e-6 ? dz / d : 0;
            // an uneven outline: a broad and a finer wobble around the top
            const radius =
                HIGHLAND_RADIUS +
                (this.reliefNoise(ux * 1.3 + 40.2, uz * 1.3 + 7.7) - 0.5) * 10 +
                (this.reliefNoise(ux * 3.4 + 9.7, uz * 3.4 + 61.1) - 0.5) * 5;
            // the flanks: about half the way round a long, grassy slope, the rest a
            // steady climb like the steep ramp, with a few short cliff sections
            const gentleN = this.reliefNoise(ux * 1.6 + 77.7, uz * 1.6 + 33.3);
            const cliffN = this.reliefNoise(ux * 1.1 + 12.3, uz * 1.1 + 5.5);
            const flankW = 28 + 22 * smooth01((gentleN - 0.42) / 0.16) - 18 * smooth01((cliffN - 0.6) / 0.1);
            let flankT = Math.min(1, Math.max(0, (d - radius) / flankW));
            // wobble the contour lines and scatter knolls over the slope so it doesn't read as a lathe-turned cone
            const onFlank = flankT * (1 - flankT) * 4;
            flankT = Math.min(1, Math.max(0, flankT + (this.reliefNoise(xs / 9 + 1.3, zs / 9 + 8.8) - 0.5) * 0.3 * onFlank));
            const knolls = smooth01((this.reliefNoise(xs / 6.5 + 23.1, zs / 6.5 + 4.2) - 0.55) / 0.3) * 1.8 * onFlank;
            // near-linear so the climb is even (a pure smoothstep is 1.5× steeper mid-slope)
            const plateau = HIGHLAND_HEIGHT * (1 - (flankT + (smooth01(flankT) - flankT) * 0.4)) + knolls;
            // two ways up, one to each front flank: a wide, gentle ramp and a
            // narrower, steeper one (both from inside the top, out and down)
            // `top`: where along the line the plateau's edge is — the descent starts there, so there is no step at the top
            const ramp = (ax: number, az: number, bx: number, bz: number, half: number, blend: number, top: number): number => {
                const lx = bx - ax;
                const lz = bz - az;
                const len = hypot(lx, lz);
                const t = ((xs - ax) * lx + (zs - az) * lz) / (len * len);
                if (t < 0 || t > 1) return 0;
                const across = Math.abs((xs - ax) * lz - (zs - az) * lx) / len;
                return HIGHLAND_HEIGHT * Math.min(1, Math.max(0, 1 - (t - top) / (1 - top))) * (1 - smooth01((across - half) / blend));
            };
            const wide = ramp(-8, cz - 6, -84, cz - 28, 10, 12, 0.17);
            const steep = ramp(8, cz - 6, 44, cz - 16, 6, 7, 0.3);
            const low = smooth01((this.symNoise(x, z, 44, 17.3, 3.9) - 0.45) / 0.45) * 1.5;
            return (Math.max(plateau, wide, steep) + low) * smooth01(edge / 12);
        }
        // 'wall': a hilly wall across the middle between the two sides, with
        // three gaps whose slopes are easy to walk; the rest of the board nearly flat
        const wiggle = (this.reliefNoise(x / 50 + 3.1, 5.5) - this.reliefNoise(-x / 50 + 3.1, 5.5)) * 10; // odd in x: the wall stays fair
        const dz = Math.abs(z - wiggle);
        const even = (ox: number, oz: number, wave: number) =>
            (this.reliefNoise(x / wave + ox, oz) + this.reliefNoise(-x / wave + ox, oz)) * 0.5;
        const crest = 5 + 3.5 * even(21.7, 8.8, 23);
        const faceW = 6 + 8 * even(9.4, 30.1, 31); // 6 wu: a sheer face … 14 wu: a steep walk
        const wall = crest * (1 - smooth01((dz - 4) / faceW));
        let gaps = 1;
        for (const gx of [-zoneWidth * 0.25, 0, zoneWidth * 0.25]) {
            gaps = Math.min(gaps, smooth01((Math.abs(x - gx) - 4) / 16));
        }
        const bumps =
            smooth01((this.symNoise(x, z, 12, 64.2, 19.5) - 0.45) / 0.35) * 3.5 * (1 - smooth01((Math.abs(z) - 16) / 8));
        const low = smooth01((this.symNoise(x, z, 40, 2.2, 66.6) - 0.5) / 0.4);
        const h = Math.max(wall * (0.15 + 0.85 * gaps), bumps * gaps) + low;
        return h * smooth01((edge - rimW * 0.5) / 22);
    }

    /**
     * Rolling hills, built like real ground (once per board, on a grid):
     * - fractal noise (fBm): {@link HILLS}.octaves layers of gradient noise (round
     *   features), each half the size and half as strong — detail at every scale, as
     *   in nature — each layer turned a little so the noise's square lattice doesn't show;
     * - domain warping: the coordinates bent by a second noise, so the hills run in
     *   flowing ridges and valleys instead of round blobs;
     * - redistribution (h^1.5): wide, gentle valleys and narrower tops — at full height
 *   towards the deployment zones' left and right, low in the middle;
     * - thermal erosion: a few passes in which every slope steeper than the angle of
     *   repose sheds to its lower neighbours — weathered, even slopes; only a few
     *   spots stay steeper than units can climb (SLOPE_BLOCK_GRADE).
     * Point symmetric (the noise is evened over (x, z) and (−x, −z), the warp is odd),
     * and plain arithmetic + sqrt only: the sim walks this ground, every peer must
     * get the same bits.
     */
    private hillsHeightAt(x: number, z: number): number {
        const g = (this.hillsGrid ??= this.buildHillsGrid());
        const fx = Math.min(g.nx - 1.000001, Math.max(0, (x + this.halfW) / g.step));
        const fz = Math.min(g.nz - 1.000001, Math.max(0, (z + this.halfH) / g.step));
        const ix = Math.floor(fx);
        const iz = Math.floor(fz);
        const tx = fx - ix;
        const tz = fz - iz;
        const i = iz * g.nx + ix;
        const h = g.h;
        const a = h[i]! + (h[i + 1]! - h[i]!) * tx;
        const b = h[i + g.nx]! + (h[i + g.nx + 1]! - h[i + g.nx]!) * tx;
        return a + (b - a) * tz;
    }

    private hillsGrid: { nx: number; nz: number; step: number; h: Float64Array } | null = null;

    private buildHillsGrid(): { nx: number; nz: number; step: number; h: Float64Array } {
        // nodes from edge to edge: node i and node (n−1−i) mirror each other
        const cellsX = Math.max(2, Math.round((2 * this.halfW) / HILLS.gridStep));
        const step = (2 * this.halfW) / cellsX;
        const nx = cellsX + 1;
        const nz = Math.max(2, Math.round((2 * this.halfH) / step)) + 1;
        const stepZ = (2 * this.halfH) / (nz - 1);
        const h = new Float64Array(nx * nz);
        for (let iz = 0; iz < nz; iz++) {
            for (let ix = 0; ix < nx; ix++) h[iz * nx + ix] = this.hillsRaw(-this.halfW + ix * step, -this.halfH + iz * stepZ);
        }
        // thermal erosion, all nodes at once from the last pass (so neither side goes first)
        const talus = HILLS.talus * step;
        const delta = new Float64Array(nx * nz);
        for (let pass = 0; pass < HILLS.erosionPasses; pass++) {
            delta.fill(0);
            for (let iz = 1; iz < nz - 1; iz++) {
                for (let ix = 1; ix < nx - 1; ix++) {
                    const i = iz * nx + ix;
                    const hi = h[i]!;
                    for (const j of [i - 1, i + 1, i - nx, i + nx]) {
                        const excess = hi - h[j]! - talus;
                        if (excess <= 0) continue;
                        // a quarter of the excess per neighbour, halved: stable however many it sheds to
                        const move = excess * 0.125;
                        delta[i]! -= move;
                        delta[j]! += move;
                    }
                }
            }
            for (let i = 0; i < h.length; i++) h[i]! += delta[i]!;
        }
        return { nx, nz, step, h };
    }

    /** the hills before erosion: warped, redistributed fractal noise (see hillsHeightAt) */
    private hillsRaw(x: number, z: number): number {
        // the warp: an odd function of (x, z), so the bent board stays point symmetric
        const wx = (this.hillsFbm(x, z, 71.3, 12.9, HILLS.warpWave, 2) - this.hillsFbm(-x, -z, 71.3, 12.9, HILLS.warpWave, 2)) * HILLS.warp;
        const wz = (this.hillsFbm(x, z, 18.4, 55.2, HILLS.warpWave, 2) - this.hillsFbm(-x, -z, 18.4, 55.2, HILLS.warpWave, 2)) * HILLS.warp;
        const px = x + wx;
        const pz = z + wz;
        // even: the same from both sides; averaging narrows the spread — stretched back around 0.5
        const avg = (this.hillsFbm(px, pz, 37.2, 11.7, HILLS.wave, HILLS.octaves) + this.hillsFbm(-px, -pz, 37.2, 11.7, HILLS.wave, HILLS.octaves)) * 0.5;
        const n = 0.5 + (avg - 0.5) * 1.9;
        // above the valley floor the ground rises as v^1.5 ...
        const v = Math.min(1, Math.max(0, (n - HILLS.valley) / (1 - HILLS.valley)));
        // ... at full height towards the zone's left and right, low in the middle (|x|: the same on both sides)
        const zoneHalf = (this.size.zoneCols * CELL) / 2;
        const side = smooth01((Math.abs(x) - HILLS.sideFrom * zoneHalf) / (HILLS.sideOver * zoneHalf));
        return HILLS.height * v * Math.sqrt(v) * (HILLS.centerWeight + (1 - HILLS.centerWeight) * side);
    }

    /** fractal noise in 0…1: `octaves` layers of the relief noise, each half the size and weight, each turned ~27° */
    private hillsFbm(x: number, z: number, ox: number, oz: number, wave: number, octaves: number): number {
        let sum = 0;
        let norm = 0;
        let amp = 1;
        let fx = x / wave;
        let fz = z / wave;
        for (let o = 0; o < octaves; o++) {
            sum += amp * this.hillsNoise(fx + ox + o * 17.31, fz + oz + o * 9.73);
            norm += amp;
            amp *= 0.5;
            // the next layer: twice the frequency, turned (cos / sin of 0.47 rad as constants — no Math.sin in the sim's ground)
            const rx = (fx * HILLS_TURN_COS - fz * HILLS_TURN_SIN) * 2;
            const rz = (fx * HILLS_TURN_SIN + fz * HILLS_TURN_COS) * 2;
            fx = rx;
            fz = rz;
        }
        return sum / norm;
    }

    /**
     * 'islands' ({@link ISLANDS}): how far inside the land a point lies (its distance from the
     * water line, negative out at sea) — a rectangle with round corners per side, joined to the
     * bridge with a soft fillet — then the ground from the sea floor up to low, gently rolling
     * land. Written in |x| and |z|, so both sides (and both flanks) are the same; plain
     * arithmetic and sqrt only, the sim walks it.
     */
    private islandsHeightAt(x: number, z: number): number {
        const I = ISLANDS;
        const ax = Math.abs(x);
        const az = Math.abs(z);
        const wob = (this.reliefNoise(ax / 26 + 14.1, az / 26 + 3.7) - 0.5) * 2 * I.wobble;
        // the island: a round-cornered rectangle from the front water line to the back one
        const halfZ = (I.back - I.front) / 2;
        const qx = ax - (I.side - I.round);
        const qz = Math.abs(az - (I.front + halfZ)) - (halfZ - I.round);
        const ox = qx > 0 ? qx : 0;
        const oz = qz > 0 ? qz : 0;
        const island = I.round - Math.sqrt(ox * ox + oz * oz) - Math.min(Math.max(qx, qz), 0) + wob;
        const bridge = Math.min(I.bridgeHalf - ax, I.front + 30 - az);
        // smooth union (a fillet where the bridge meets the shore)
        const k = I.bridgeFillet;
        const h = Math.min(1, Math.max(0, 0.5 + (0.5 * (bridge - island)) / k));
        const d = island + (bridge - island) * h + k * h * (1 - h);
        const land = 0.4 + smooth01((this.symNoise(x, z, 40, 31.7, 8.2) - 0.45) / 0.45) * 1.6;
        // the floor sinks away from the coast: a shelf, then the slope to the deep (also past the board)
        const off = d < 0 ? -d : 0;
        const bed = I.bed - I.shelfDrop * smooth01(off / I.shelfWidth) - I.deepDrop * smooth01((off - I.deepFrom) / I.deepWidth);
        return bed + (land - bed) * smooth01((d + 5.5) / 9);
    }

    /** the classic relief: sparse low mounds, flat around every building */
    private standardHeightAt(x: number, z: number): number {
        const WAVE = 46;
        const n =
            this.reliefNoise(x / WAVE + 37.2, z / WAVE + 11.7) * 0.72 +
            this.reliefNoise(x / (WAVE * 0.41) + 5.1, z / (WAVE * 0.41) + 91.3) * 0.28;
        const hill = smooth01((n - 0.44) / 0.42); // the higher part of the noise mounds up
        // entire outer rim stays at y=0 so the field meets the meadow cleanly;
        // mounds only ease in once past the rim into the playable band
        const rimW = this.size.rimCells * CELL;
        const edge = Math.min(this.halfW - Math.abs(x), this.halfH - Math.abs(z));
        let fade = smooth01((edge - rimW) / 14);
        for (const a of this.baseAnchors()) {
            const d = hypot(x - a.x, z - a.z);
            fade = Math.min(fade, smooth01((d - a.r) / 10));
        }
        return THEME.terrain.reliefDepth * hill * fade;
    }

    /** Re-drape an existing ground-aligned mesh (deploy grid) onto current relief. */
    applyReliefToMesh(mesh: Mesh): void {
        const pos = mesh.geometry.attributes.position!;
        for (let i = 0; i < pos.count; i++) {
            pos.setY(i, this.terrain.sampleDrawn(pos.getX(i), pos.getZ(i)));
        }
        pos.needsUpdate = true;
        mesh.geometry.computeVertexNormals();
    }

    /** approximate centers of the base buildings on both sides (see game.ts spawnTowers) */
    baseAnchors(): { x: number; z: number; r: number }[] {
        const { rimCells, flankCols, zoneCols, zoneRows } = this.size;
        const anchors: { x: number; z: number; r: number }[] = [];
        const specs = [
            BASE_ANCHORS.stronghold,
            ...(this.tentPad ? [BASE_ANCHORS.tent] : []),
            BASE_ANCHORS.research,
            BASE_ANCHORS.command,
            { xFrac: 0.375, rowFrac: 0.62, r: 9 },
            { xFrac: 0.625, rowFrac: 0.62, r: 9 },
            { xFrac: BASE_ANCHORS.outerTowerXFrac, rowFrac: BASE_ANCHORS.outerTowerRowFrac, r: 9 },
            { xFrac: 1 - BASE_ANCHORS.outerTowerXFrac, rowFrac: BASE_ANCHORS.outerTowerRowFrac, r: 9 },
        ];
        for (const a of specs) {
            const x = -this.halfW + (rimCells + flankCols + zoneCols * a.xFrac) * CELL;
            const z = this.halfH - (rimCells + zoneRows * a.rowFrac) * CELL;
            anchors.push({ x, z, r: a.r }, { x: -x, z: -z, r: a.r });
        }
        return anchors;
    }

    /**
     * displace a ground-aligned plane's vertices by the relief height — the ground itself, not
     * the ice on it (as writeToGeometry does): frost's or winter's ice lies in the water plane
     */
    private applyRelief(geometry: PlaneGeometry): void {
        const pos = geometry.attributes.position!;
        for (let i = 0; i < pos.count; i++) {
            pos.setY(i, this.terrain.sampleDrawn(pos.getX(i), pos.getZ(i)));
        }
        pos.needsUpdate = true;
    }

    /** The ground plane: a code-generated texture on a real 3D plane mesh. */
    createMesh(seed = 1337): Mesh {
        const geometry = new PlaneGeometry(this.width, this.height, this.cols * 2, this.rows * 2);
        geometry.rotateX(-Math.PI / 2); // lie flat; texture top edge faces -z (enemy side)
        this.applyRelief(geometry);
        geometry.computeVertexNormals();
        const macro = this.createGroundTexture(seed);
        this.groundMacro = macro; // scenery continues this tone past the border
        // Oil/fire is gameplay-visible: always on, fixed mask res — independent of
        // the cosmetic ground-effects pref (sand/blood/scorch).
        const hazardMask = this.ensureHazardMask();
        const material = new MeshStandardMaterial({
            map: macro,
            roughness: THEME.terrain.groundRoughness,
            metalness: 0,
        });
        this.attachGroundShader(material, macro, { hazardMask });
        const mesh = new Mesh(geometry, material);
        mesh.receiveShadow = true;
        // ground effects 'off' keeps the plain macro canvas — no detail textures /
        // wear, but oil+fire still show via the hazard inject above
        if (this.groundEffects !== 'off') {
            this.groundReady = this.upgradeGroundMaterial(mesh, macro, seed);
        }
        // the ground frost layer is made on the first frost (syncFrostFromField); a new ground drops the old one
        this.disposeFrostLayer();
        this.frostHost = { mesh, geometry };
        return mesh;
    }

    /** ground frost (HazardField frost): the ground it drapes on, its mask canvas and its mesh — made on demand */
    private frostHost: { mesh: Mesh; geometry: PlaneGeometry } | null = null;
    private frostCtx: CanvasRenderingContext2D | null = null;
    private frostTex: CanvasTexture | null = null;
    private frostMesh: Mesh | null = null;
    /** the lake ice texture (Scenery's own, shared — never a second upload), tiled by the shader */
    private frostIce: Texture | null = null;
    /** soft white discs by opacity step, drawn once (a gradient per cell and redraw was costly) */
    private readonly frostDiscs = new Map<number, HTMLCanvasElement>();

    /** the lake ice texture Scenery loaded: the rime reuses it (one GPU copy for both) */
    setIceTexture(ice: Texture | null): void {
        this.frostIce = ice;
        const mat = this.frostMesh?.material as MeshStandardMaterial | undefined;
        if (mat && mat.map !== ice) {
            mat.map = ice;
            mat.needsUpdate = true;
        }
    }

    private disposeFrostLayer(): void {
        if (this.frostMesh) {
            this.frostMesh.parent?.remove(this.frostMesh);
            (this.frostMesh.material as MeshStandardMaterial).dispose();
        }
        this.frostTex?.dispose();
        this.frostMesh = null;
        this.frostTex = null;
        this.frostCtx = null;
        this.frostHost = null;
    }

    /**
     * The rime ground frost leaves: a pale, glinting ice skin draped on the ground's own
     * geometry (so it follows every hill and moat), its shape the frost mask as alpha.
     * A layer of its own rather than one more texture in the ground shader, which is at
     * the limit of what some GPUs bind. Made the first time frost lies. Render-only.
     */
    private createFrostLayer(): boolean {
        const host = this.frostHost;
        if (!host) return false;
        const w = 256;
        const h = Math.round((w * this.height) / this.width);
        const canvas = document.createElement('canvas');
        canvas.width = w;
        canvas.height = h;
        const ctx = canvas.getContext('2d')!;
        this.frostCtx = ctx;
        const tex = new CanvasTexture(canvas);
        this.frostTex = tex;
        const material = new MeshStandardMaterial({
            color: 0xe4f3ff,
            emissive: 0x6d9cc4,
            emissiveIntensity: 0.06,
            roughness: 0.7,
            metalness: 0,
            map: this.frostIce,
            alphaMap: tex,
            transparent: true,
            depthWrite: false,
            polygonOffset: true,
            polygonOffsetFactor: -2,
            polygonOffsetUnits: -2,
        });
        // the shared ice texture keeps Scenery's repeat: tile it here by the board's size instead
        const repeat = `vec2(${(this.width / 6).toFixed(2)}, ${(this.height / 6).toFixed(2)})`;
        material.onBeforeCompile = (shader) => {
            shader.vertexShader = shader.vertexShader.replace(
                '#include <uv_vertex>',
                `#include <uv_vertex>\n#ifdef USE_MAP\n\tvMapUv = uv * ${repeat};\n#endif`,
            );
        };
        // ragged, frosty edges: the mask is cut at a threshold that noise in world units pushes
        // about, so a patch frays out instead of showing its cells (and thaws in from its rim)
        const size = `vec2(${this.width.toFixed(2)}, ${this.height.toFixed(2)})`;
        const before = material.onBeforeCompile;
        material.onBeforeCompile = (shader, renderer) => {
            before.call(material, shader, renderer);
            shader.fragmentShader = shader.fragmentShader
                .replace(
                    'void main() {',
                    `float frostH(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
float frostN(vec2 p) {
	vec2 i = floor(p);
	vec2 f = fract(p);
	f = f * f * (3.0 - 2.0 * f);
	return mix(mix(frostH(i), frostH(i + vec2(1.0, 0.0)), f.x), mix(frostH(i + vec2(0.0, 1.0)), frostH(i + vec2(1.0, 1.0)), f.x), f.y);
}
void main() {`,
                )
                .replace(
                    '#include <alphamap_fragment>',
                    `#ifdef USE_ALPHAMAP
	vec2 frostXZ = vAlphaMapUv * ${size};
	float frostNoise = frostN(frostXZ * 0.45) * 0.65 + frostN(frostXZ * 1.3) * 0.35;
	float frostMask = texture2D(alphaMap, vAlphaMapUv).g;
	diffuseColor.a *= smoothstep(0.22, 0.5, frostMask + (frostNoise - 0.5) * 0.6);
#endif`,
                );
        };
        material.customProgramCacheKey = () => 'ground-frost';
        const mesh = new Mesh(host.geometry, material);
        mesh.renderOrder = 1;
        host.mesh.add(mesh);
        this.frostMesh = mesh;
        return true;
    }

    private frostDisc(step: number): HTMLCanvasElement {
        let c = this.frostDiscs.get(step);
        if (c) return c;
        const R = 16;
        const a = step / FROST_DISC_STEPS;
        c = document.createElement('canvas');
        c.width = c.height = R * 2;
        const ctx = c.getContext('2d')!;
        const grad = ctx.createRadialGradient(R, R, 0, R, R, R);
        grad.addColorStop(0, `rgba(255,255,255,${(0.95 * a).toFixed(3)})`);
        grad.addColorStop(0.55, `rgba(255,255,255,${(0.75 * a).toFixed(3)})`);
        grad.addColorStop(1, 'rgba(255,255,255,0)');
        ctx.fillStyle = grad;
        ctx.fillRect(0, 0, R * 2, R * 2);
        this.frostDiscs.set(step, c);
        return c;
    }

    /**
     * Draw the ground frost lying at `now` (soft discs per cell, so cells melt into one
     * patch), fading out over its last seconds. Render-only.
     */
    syncFrostFromField(field: { forEachFrostCell: (now: number, fn: (x: number, z: number, until: number) => void) => void; anyFrost: (now: number) => boolean; cellSize: number }, now: number): void {
        const any = field.anyFrost(now);
        if (!any && !this.frostMesh?.visible) return;
        if (!this.frostMesh && !this.createFrostLayer()) return;
        const ctx = this.frostCtx!;
        const cw = ctx.canvas.width;
        const ch = ctx.canvas.height;
        ctx.fillStyle = '#000';
        ctx.fillRect(0, 0, cw, ch);
        const px = cw / this.width;
        const cell = field.cellSize;
        field.forEachFrostCell(now, (x, z, until) => {
            const step = Math.max(1, Math.min(FROST_DISC_STEPS, Math.round((FROST_DISC_STEPS * (until - now)) / 2.5)));
            // each cell's disc a little off its centre and its own size, so a patch is no grid
            const k = Math.round(x / cell) * 73856093 ^ Math.round(z / cell) * 19349663;
            const jx = (frostHash(k) - 0.5) * cell * 0.8;
            const jz = (frostHash(k + 1) - 0.5) * cell * 0.8;
            const r = cell * (1.2 + frostHash(k + 2) * 0.7) * px;
            const cx = ((x + jx + this.halfW) / this.width) * cw;
            const cy = ((z + jz + this.halfH) / this.height) * ch;
            ctx.drawImage(this.frostDisc(step), cx - r, cy - r, r * 2, r * 2);
        });
        this.frostMesh!.visible = any;
        this.frostTex!.needsUpdate = true;
    }

    /**
     * Ground wear mask (RGB): R = sand, G = blood, B = scorch.
     * Dynamic only — unit footprints / combat. Match-start mud lives in
     * {@link baseSandMask} so weather snow can cover it.
     */
    private createSandMask(seed: number): CanvasTexture {
        const w = this.groundEffects === 'medium' ? 256 : 512;
        const h = Math.round((w * this.height) / this.width);
        this.sandW = w;
        this.sandH = h;

        // static base mud (under snow)
        const baseCanvas = document.createElement('canvas');
        baseCanvas.width = w;
        baseCanvas.height = h;
        const baseCtx = baseCanvas.getContext('2d')!;
        this.paintBaseSand(baseCtx, w, h, seed);
        this.baseSandMask = new CanvasTexture(baseCanvas);

        // live stamp mask starts empty
        const canvas = document.createElement('canvas');
        canvas.width = w;
        canvas.height = h;
        const ctx = canvas.getContext('2d')!;
        ctx.fillStyle = '#000';
        ctx.fillRect(0, 0, w, h);
        this.sandCtx = ctx;
        const tex = new CanvasTexture(canvas);
        this.sandMask = tex;

        // matching tint layer for non-red gore (same UV / resolution)
        const tintCanvas = document.createElement('canvas');
        tintCanvas.width = w;
        tintCanvas.height = h;
        const tintCtx = tintCanvas.getContext('2d')!;
        tintCtx.fillStyle = '#000';
        tintCtx.fillRect(0, 0, w, h);
        this.bloodTintCtx = tintCtx;
        this.bloodTintMask = new CanvasTexture(tintCanvas);

        return tex;
    }

    /** Match-start mud disabled — wear is footprints / combat only. */
    private paintBaseSand(
        ctx: CanvasRenderingContext2D,
        w: number,
        h: number,
        _seed: number,
    ): void {
        ctx.fillStyle = '#000';
        ctx.fillRect(0, 0, w, h);
    }

    /**
     * Soft radial stamp into one mask channel. Source-over with a pure R/G/B
     * color fades the other channels — so sand (R) walking over blood (G)
     * gradually restores a sandy look.
     */
    private drawWearBlob(
        ctx: CanvasRenderingContext2D,
        x: number,
        y: number,
        r: number,
        alpha: number,
        channel: 'r' | 'g' | 'b',
        /** alpha floor: 0.02 for ordinary marks; the acid stain goes below it */
        minAlpha = 0.02,
    ): void {
        // a bad position or size draws nothing (a canvas gradient throws on NaN and stops the frame)
        if (!Number.isFinite(x) || !Number.isFinite(y) || !Number.isFinite(r) || r <= 0) return;
        const a = Math.min(1, Math.max(minAlpha, alpha));
        const rgb =
            channel === 'r' ? `255,0,0` : channel === 'g' ? `0,255,0` : `0,0,255`;
        const grad = ctx.createRadialGradient(x, y, 0, x, y, r);
        grad.addColorStop(0, `rgba(${rgb},${a})`);
        grad.addColorStop(1, `rgba(${rgb},0)`);
        ctx.fillStyle = grad;
        ctx.beginPath();
        ctx.arc(x, y, r, 0, Math.PI * 2);
        ctx.fill();
    }

    /** Soft irregular courtyard pad (organic blotches, not a clean shape). */
    private drawWearRect(
        ctx: CanvasRenderingContext2D,
        x: number,
        y: number,
        halfW: number,
        halfH: number,
        alpha: number,
        channel: 'r' | 'g' | 'b',
        seed = 1,
    ): void {
        const a = Math.min(1, Math.max(0.02, alpha));
        // Deterministic jitter from pad center so restamps match
        let s = (Math.imul(Math.floor(x * 17 + y * 31 + seed), 0x9e3779b1) >>> 0) || 1;
        const rnd = () => {
            s ^= s << 13;
            s ^= s >>> 17;
            s ^= s << 5;
            return (s >>> 0) / 4294967296;
        };

        // Soft core — slightly stretched, not a perfect disc
        const coreR = Math.hypot(halfW, halfH) * (0.72 + rnd() * 0.12);
        this.drawWearBlob(ctx, x + (rnd() - 0.5) * halfW * 0.2, y + (rnd() - 0.5) * halfH * 0.2, coreR, a * 0.55, channel);

        // Irregular blotches around / inside the footprint
        const blobs = 7 + Math.floor(rnd() * 5);
        for (let i = 0; i < blobs; i++) {
            const ang = rnd() * Math.PI * 2;
            const dist = rnd() * Math.max(halfW, halfH) * 0.95;
            const bx = x + Math.cos(ang) * dist * (0.55 + rnd() * 0.7);
            const by = y + Math.sin(ang) * dist * (0.55 + rnd() * 0.7);
            // Keep mostly inside a soft ellipse of the footprint
            const nx = (bx - x) / Math.max(halfW, 1);
            const ny = (by - y) / Math.max(halfH, 1);
            if (nx * nx + ny * ny > 1.35) continue;
            const br = Math.min(halfW, halfH) * (0.28 + rnd() * 0.55);
            this.drawWearBlob(ctx, bx, by, br, a * (0.35 + rnd() * 0.5), channel);
        }

        // A few edge nicks so the silhouette isn't a clean oval
        const nicks = 3 + Math.floor(rnd() * 3);
        for (let i = 0; i < nicks; i++) {
            const ang = rnd() * Math.PI * 2;
            const bx = x + Math.cos(ang) * halfW * (0.85 + rnd() * 0.35);
            const by = y + Math.sin(ang) * halfH * (0.85 + rnd() * 0.35);
            this.drawWearBlob(ctx, bx, by, Math.min(halfW, halfH) * (0.18 + rnd() * 0.28), a * 0.3, channel);
        }
    }

    private stampWearChannel(
        x: number,
        z: number,
        radius: number,
        strength: number,
        channel: 'r' | 'g' | 'b',
    ): void {
        const ctx = this.sandCtx;
        if (!ctx || !this.sandMask) return;
        const cx = ((x + this.halfW) / this.width) * this.sandW;
        const cy = ((z + this.halfH) / this.height) * this.sandH;
        const r = Math.max(0.5, radius) * (this.sandW / this.width);
        this.drawWearBlob(ctx, cx, cy, r, strength, channel);
        this.sandDirty = true;
    }

    /** Stamp sandy wear (R). Also scrubs blood/scorch underfoot. */
    stampSand(x: number, z: number, radius: number, strength = 0.09): void {
        if (!this.wearEnabled()) return;
        const s =
            (this.groundEffects === 'medium' ? strength * 0.55 : strength) * WEAR_BLEND.stampStrength;
        this.stampWearChannel(x, z, radius * WEAR_BLEND.stampRadius, s, 'r');
        this.scrubBloodTint(x, z, radius * WEAR_BLEND.stampRadius, s);
    }

    /**
     * Soft rounded courtyard wear under a structure footprint (cols × rows).
     * Prefer this over {@link stampSand} for buildings.
     * @param scale — pad size vs footprint (Stronghold uses >1).
     */
    stampSandFootprint(
        x: number,
        z: number,
        cols: number,
        rows: number,
        strength = 0.14,
        scale = 1,
    ): void {
        if (!this.wearEnabled()) return;
        const ctx = this.sandCtx;
        if (!ctx || !this.sandMask) return;
        const s =
            (this.groundEffects === 'medium' ? strength * 0.55 : strength) * WEAR_BLEND.stampStrength;
        const cx = ((x + this.halfW) / this.width) * this.sandW;
        const cy = ((z + this.halfH) / this.height) * this.sandH;
        const halfWu = (cols * CELL * 0.46 * scale) * WEAR_BLEND.stampRadius;
        const halfHu = (rows * CELL * 0.46 * scale) * WEAR_BLEND.stampRadius;
        const hx = Math.max(1, halfWu * (this.sandW / this.width));
        const hy = Math.max(1, halfHu * (this.sandH / this.height));
        this.drawWearRect(ctx, cx, cy, hx, hy, s, 'r');
        this.sandDirty = true;
        // courtyard pads also scrub gore tint under the footprint
        this.scrubBloodTint(x, z, Math.hypot(halfWu, halfHu), s);
    }

    /** Stamp blood under a hit/kill (G) — tight stain, short soft edge. */
    stampBlood(x: number, z: number, radius: number, strength = 0.14, color?: number): void {
        if (this.groundEffects !== 'high') return; // medium: sand + scorch only
        this.stampWearChannel(x, z, radius, strength, 'g');
        this.stampWearChannel(x, z, radius * 1.35, strength * 0.35, 'g');
        if (color != null) {
            this.stampBloodTint(x, z, radius, strength, color);
            this.stampBloodTint(x, z, radius * 1.35, strength * 0.35, color);
        }
    }

    /** Dark puddle tint matching particle bloodColor (keeps hue, crushes value). */
    private stampBloodTint(
        x: number,
        z: number,
        radius: number,
        strength: number,
        color: number,
        /** BLOOD_CRUSH = the dark wet-stain value gore uses; 1 = the colour as given */
        crush = BLOOD_CRUSH,
    ): void {
        const ctx = this.bloodTintCtx;
        if (!ctx || !this.bloodTintMask) return;
        const cx = ((x + this.halfW) / this.width) * this.sandW;
        const cy = ((z + this.halfH) / this.height) * this.sandH;
        const r = Math.max(0.5, radius) * (this.sandW / this.width);
        const a = Math.min(1, Math.max(0.02, strength));
        // crush to a wet-stain value while keeping the unit's gore hue
        const c = crushBlood(color, crush);
        const rr = (c >> 16) & 255;
        const gg = (c >> 8) & 255;
        const bb = c & 255;
        const grad = ctx.createRadialGradient(cx, cy, 0, cx, cy, r);
        grad.addColorStop(0, `rgba(${rr},${gg},${bb},${a})`);
        grad.addColorStop(1, `rgba(${rr},${gg},${bb},0)`);
        ctx.fillStyle = grad;
        ctx.beginPath();
        ctx.arc(cx, cy, r, 0, Math.PI * 2);
        ctx.fill();
        this.sandDirty = true;
    }

    /** Footsteps wash custom gore tint along with wear.g blood. */
    private scrubBloodTint(x: number, z: number, radius: number, strength: number): void {
        const ctx = this.bloodTintCtx;
        if (!ctx || !this.bloodTintMask) return;
        const cx = ((x + this.halfW) / this.width) * this.sandW;
        const cy = ((z + this.halfH) / this.height) * this.sandH;
        const r = Math.max(0.5, radius) * (this.sandW / this.width);
        const a = Math.min(1, Math.max(0.02, strength * 1.2));
        const grad = ctx.createRadialGradient(cx, cy, 0, cx, cy, r);
        grad.addColorStop(0, `rgba(0,0,0,${a})`);
        grad.addColorStop(1, `rgba(0,0,0,0)`);
        ctx.fillStyle = grad;
        ctx.beginPath();
        ctx.arc(cx, cy, r, 0, Math.PI * 2);
        ctx.fill();
        this.sandDirty = true;
    }

    /** Stamp scorched earth (B) — same soft double disc as blood. */
    stampScorch(x: number, z: number, radius: number, strength = 0.16): void {
        if (!this.wearEnabled()) return;
        const s = this.groundEffects === 'medium' ? strength * 0.65 : strength;
        this.stampWearChannel(x, z, radius, s, 'b');
        this.stampWearChannel(x, z, radius * 1.35, s * 0.35, 'b');
    }

    /**
     * Oriented soft rectangle wear (Hammer of the Gods footprint).
     * Matches the strike's `rect` + placement yaw — not a circumscribed disc.
     */
    stampWearOrientedRect(
        x: number,
        z: number,
        halfWidth: number,
        halfDepth: number,
        yaw: number,
        opts?: { sand?: number; scorch?: number },
    ): void {
        if (!this.wearEnabled()) return;
        const ctx = this.sandCtx;
        if (!ctx || !this.sandMask) return;
        const med = this.groundEffects === 'medium' ? 0.65 : 1;
        const sandA = (opts?.sand ?? 0.22) * med * WEAR_BLEND.stampStrength;
        const scorchA = (opts?.scorch ?? 0.5) * med * WEAR_BLEND.stampStrength;
        const cx = ((x + this.halfW) / this.width) * this.sandW;
        const cy = ((z + this.halfH) / this.height) * this.sandH;
        const sx = this.sandW / this.width;
        const sy = this.sandH / this.height;
        const hx = Math.max(1, halfWidth * sx);
        const hy = Math.max(1, halfDepth * sy);
        if (sandA > 0.01) this.drawWearOrientedRect(ctx, cx, cy, hx, hy, yaw, sandA, 'r');
        if (scorchA > 0.01) {
            this.drawWearOrientedRect(ctx, cx, cy, hx * 0.96, hy * 0.96, yaw, scorchA, 'b');
            this.drawWearOrientedRect(ctx, cx, cy, hx * 1.04, hy * 1.04, yaw, scorchA * 0.22, 'b');
        }
        // Divine graffiti — smiley pressed into the scar (same yaw as the hammer)
        const faceA = Math.max(sandA, scorchA) * 1.15;
        if (faceA > 0.01) {
            this.drawWearSmiley(ctx, cx, cy, hx, hy, yaw, faceA * 0.85, 'r');
            this.drawWearSmiley(ctx, cx, cy, hx, hy, yaw, faceA, 'b');
        }
        this.sandDirty = true;
    }

    /**
     * Two eyes + a smile in local hammer space (X = width, Y = depth after yaw).
     * Drawn as soft discs / thick arc so it reads on the wear mask.
     */
    private drawWearSmiley(
        ctx: CanvasRenderingContext2D,
        x: number,
        y: number,
        halfW: number,
        halfH: number,
        yaw: number,
        alpha: number,
        channel: 'r' | 'g' | 'b',
    ): void {
        const a = Math.min(1, Math.max(0.02, alpha));
        const rgb =
            channel === 'r' ? `255,0,0` : channel === 'g' ? `0,255,0` : `0,0,255`;
        // Fit the face inside the footprint; prefer the shorter axis so it stays on-scar
        const faceR = Math.min(halfW, halfH) * 0.72 * 1.5;
        const eyeR = faceR * 0.16;
        const eyeX = faceR * 0.34;
        const eyeY = -faceR * 0.28;
        const smileR = faceR * 0.48;
        const smileY = faceR * 0.08;
        const smileW = Math.max(2.5, faceR * 0.14);

        ctx.save();
        ctx.translate(x, y);
        // +90° vs hammer yaw so the face reads across the footprint
        ctx.rotate(yaw + Math.PI * 0.5);

        const fillDisc = (lx: number, ly: number, r: number, strength: number) => {
            const grad = ctx.createRadialGradient(lx, ly, 0, lx, ly, r);
            grad.addColorStop(0, `rgba(${rgb},${strength})`);
            grad.addColorStop(1, `rgba(${rgb},0)`);
            ctx.fillStyle = grad;
            ctx.beginPath();
            ctx.arc(lx, ly, r, 0, Math.PI * 2);
            ctx.fill();
        };

        // Eyes
        fillDisc(-eyeX, eyeY, eyeR, a);
        fillDisc(eyeX, eyeY, eyeR, a);
        fillDisc(-eyeX, eyeY, eyeR * 0.55, Math.min(1, a * 1.2));
        fillDisc(eyeX, eyeY, eyeR * 0.55, Math.min(1, a * 1.2));

        // Smile — thick stroked arc (mouth opens toward +depth)
        ctx.strokeStyle = `rgba(${rgb},${a})`;
        ctx.lineWidth = smileW;
        ctx.lineCap = 'round';
        ctx.beginPath();
        ctx.arc(0, smileY, smileR, 0.18 * Math.PI, 0.82 * Math.PI, false);
        ctx.stroke();
        // softer outer pass
        ctx.strokeStyle = `rgba(${rgb},${a * 0.45})`;
        ctx.lineWidth = smileW * 1.65;
        ctx.beginPath();
        ctx.arc(0, smileY, smileR, 0.18 * Math.PI, 0.82 * Math.PI, false);
        ctx.stroke();

        ctx.restore();
    }

    /** Soft axis-aligned fill after rotate(yaw) — short feather, clear rectangle. */
    private drawWearOrientedRect(
        ctx: CanvasRenderingContext2D,
        x: number,
        y: number,
        halfW: number,
        halfH: number,
        yaw: number,
        alpha: number,
        channel: 'r' | 'g' | 'b',
    ): void {
        const a = Math.min(1, Math.max(0.02, alpha));
        const rgb =
            channel === 'r' ? `255,0,0` : channel === 'g' ? `0,255,0` : `0,0,255`;
        // Soft hammer head — not a sharp box (corners ~¼ of the short side)
        const corner = Math.min(halfW, halfH) * 0.28;
        ctx.save();
        ctx.translate(x, y);
        ctx.rotate(yaw);
        const shells = 5;
        for (let i = 0; i < shells; i++) {
            const t = i / (shells - 1);
            const grow = 1 + (1 - t) * 0.1;
            const layerA = a * (0.28 + t * 0.72);
            const w = halfW * grow;
            const h = halfH * grow;
            ctx.fillStyle = `rgba(${rgb},${layerA})`;
            this.fillRoundedRect(ctx, -w, -h, w * 2, h * 2, corner * grow);
        }
        ctx.restore();
    }

    private fillRoundedRect(
        ctx: CanvasRenderingContext2D,
        x: number,
        y: number,
        w: number,
        h: number,
        r: number,
    ): void {
        const rr = Math.min(r, w * 0.5, h * 0.5);
        ctx.beginPath();
        ctx.moveTo(x + rr, y);
        ctx.lineTo(x + w - rr, y);
        ctx.quadraticCurveTo(x + w, y, x + w, y + rr);
        ctx.lineTo(x + w, y + h - rr);
        ctx.quadraticCurveTo(x + w, y + h, x + w - rr, y + h);
        ctx.lineTo(x + rr, y + h);
        ctx.quadraticCurveTo(x, y + h, x, y + h - rr);
        ctx.lineTo(x, y + rr);
        ctx.quadraticCurveTo(x, y, x + rr, y);
        ctx.closePath();
        ctx.fill();
    }

    /**
     * Irregular tower-ruin scorch — blotchy organic shape (not a clean disc).
     * `seed` keeps the silhouette stable for a given world position.
     */
    stampScorchIrregular(
        x: number,
        z: number,
        radius: number,
        strength = 0.16,
        seed = Math.imul(Math.floor(x * 1000) ^ Math.floor(z * 1000), 0x9e3779b1),
    ): void {
        if (!this.wearEnabled()) return;
        const ctx = this.sandCtx;
        if (!ctx || !this.sandMask) return;
        const s =
            (this.groundEffects === 'medium' ? strength * 0.65 : strength) * WEAR_BLEND.stampStrength;
        const cx = ((x + this.halfW) / this.width) * this.sandW;
        const cy = ((z + this.halfH) / this.height) * this.sandH;
        const halfU = Math.max(1, radius * WEAR_BLEND.stampRadius * (this.sandW / this.width));
        let h = (Math.imul(seed, 0x9e3779b1) >>> 0) || 1;
        const rnd = () => {
            h ^= h << 13;
            h ^= h >>> 17;
            h ^= h << 5;
            return (h >>> 0) / 4294967296;
        };
        const stretch = 0.82 + rnd() * 0.36;
        this.drawWearRect(ctx, cx, cy, halfU, halfU * stretch, s, 'b', seed);
        this.sandDirty = true;
    }

    /**
     * Irregular burn blotches — core + satellites, with gaps (not oil-solid).
     */
    private stampScorchPatchy(x: number, z: number, radius: number, strength: number, seed: number): void {
        if (!this.wearEnabled()) return;
        const ctx = this.sandCtx;
        if (!ctx || !this.sandMask) return;
        const s = this.groundEffects === 'medium' ? strength * 0.65 : strength;
        const cx = ((x + this.halfW) / this.width) * this.sandW;
        const cy = ((z + this.halfH) / this.height) * this.sandH;
        const r = Math.max(0.5, radius) * (this.sandW / this.width);
        let h = (Math.imul(seed ^ Math.floor(cx * 13 + cy * 29), 0x9e3779b1) >>> 0) || 1;
        const rnd = () => {
            h ^= h << 13;
            h ^= h >>> 17;
            h ^= h << 5;
            return (h >>> 0) / 4294967296;
        };
        // Readable core, then blotches that leave irregular holes.
        this.drawWearBlob(ctx, cx + (rnd() - 0.5) * r * 0.2, cy + (rnd() - 0.5) * r * 0.2, r * 0.7, s * 0.75, 'b');
        const blobs = 2 + Math.floor(rnd() * 3);
        for (let i = 0; i < blobs; i++) {
            const ang = rnd() * Math.PI * 2;
            const dist = rnd() * r * 0.9;
            const bx = cx + Math.cos(ang) * dist;
            const by = cy + Math.sin(ang) * dist;
            const br = r * (0.28 + rnd() * 0.4);
            this.drawWearBlob(ctx, bx, by, br, s * (0.45 + rnd() * 0.45), 'b');
        }
        this.sandDirty = true;
    }

    /**
     * One disc of acid stain in the wear layer's G channel, at most `level` strong. Drawn with
     * `lighten` (per-channel max) instead of the usual add-up, so any number of overlapping
     * puddle cells — a big spill, a cluster of dwarf deaths — leaves the same faint stain and
     * never a strong one. Only G is touched (the disc's other channels are 0), and blood that
     * is already there stays as it is.
     */
    private stampAcidWear(x: number, z: number, radius: number, level: number): void {
        const ctx = this.sandCtx;
        if (!ctx || !this.sandMask) return;
        const cx = ((x + this.halfW) / this.width) * this.sandW;
        const cy = ((z + this.halfH) / this.height) * this.sandH;
        const r = Math.max(0.5, radius) * (this.sandW / this.width);
        const g = Math.round(Math.min(1, Math.max(0, level)) * 255);
        const grad = ctx.createRadialGradient(cx, cy, 0, cx, cy, r);
        grad.addColorStop(0, `rgba(0,${g},0,1)`);
        grad.addColorStop(1, `rgba(0,${g},0,0)`);
        ctx.save();
        ctx.globalCompositeOperation = 'lighten';
        ctx.fillStyle = grad;
        ctx.beginPath();
        ctx.arc(cx, cy, r, 0, Math.PI * 2);
        ctx.fill();
        ctx.restore();
        this.sandDirty = true;
    }

    /**
     * Acid leaves a stain: a sickly yellow-green bowl with a brown-olive rim where a
     * puddle lands, once per cell, in the same wear layer as gore (so it shows through
     * snow, and fades a third every round like every other mark). It is stamped in
     * the coloured-stain layer, which only exists at the high ground-effects setting.
     */
    stampAcidStain(field: {
        cellCols: number;
        cellRows: number;
        worldToCell: (x: number, z: number) => { cx: number; cz: number };
        index: (cx: number, cz: number) => number;
        forEachAcidCell: (fn: (x: number, z: number, expiresRound: number) => void) => void;
    }): void {
        if (this.groundEffects !== 'high' || !this.bloodTintCtx) return;
        const seen = new Set<number>();
        field.forEachAcidCell((x, z) => {
            const { cx, cz } = field.worldToCell(x, z);
            if (cx < 0 || cz < 0 || cx >= field.cellCols || cz >= field.cellRows) return;
            const i = field.index(cx, cz);
            seen.add(i);
            if (this.acidStained.has(i)) return;
            const roll = fractHash(i * 7919 + 31337);
            const r = 5.4 * (0.85 + roll * 0.3);
            // rim first, then the core over it
            this.stampAcidWear(x, z, r * 1.25, ACID_STAIN_RIM);
            this.stampBloodTint(x, z, r * 1.25, 0.5, 0x8c7a2a, 1);
            this.stampAcidWear(x, z, r * 0.8, ACID_STAIN_CORE);
            this.stampBloodTint(x, z, r * 0.8, 0.7, 0xa2b82c, 1);
        });
        // only what is still acid stays marked, so a fresh puddle on the same cell stains again
        this.acidStained = seen;
    }

    /**
     * The scar burning ground leaves: while it burns the ground stays as it is (the fire patches
     * lie on it), and as each spot goes out — in its last second — it leaves a light, patchy
     * singe of burnt earth (see the wear pass), once per spot per round. Neighbouring spots
     * overlap, so a big fire leaves one scorched area. It fades a little each round like every
     * other mark on the field; in snow it shows through as bare burnt ground.
     */
    stampScorchUnderFire(
        field: {
            cellCols: number;
            cellRows: number;
            cellSize: number;
            worldToCell: (x: number, z: number) => { cx: number; cz: number };
            index: (cx: number, cz: number) => number;
            forEachFireCell: (
                now: number,
                fn: (x: number, z: number, dps: number, until: number, tint: number) => void,
            ) => void;
        },
        now: number,
    ): void {
        if (!this.wearEnabled()) return;
        const n = field.cellCols * field.cellRows;
        if (!this.fireScorchCells || this.fireScorchCells.length !== n) this.fireScorchCells = new Uint8Array(n);
        const scarred = this.fireScorchCells;
        /** seconds before a spot goes out that it leaves its scar */
        const SCAR_AT = 1;
        /** how strong: burnt earth, and the grass on it black and short (the darkest char needs more) */
        const SCAR = 0.3;
        // wide enough that neighbouring cells overlap, so a big fire is one patch
        const r = field.cellSize * 1.7;
        field.forEachFireCell(now, (x, z, _dps, until, tint) => {
            // tint 2 = FIRE_TINT_NOSCAR (meteor shower) — live fire only, no wear bake
            if (tint === 2) return;
            if (until - now > SCAR_AT) return;
            const { cx, cz } = field.worldToCell(x, z);
            if (cx < 0 || cz < 0 || cx >= field.cellCols || cz >= field.cellRows) return;
            const i = field.index(cx, cz);
            if (scarred[i]) return;
            scarred[i] = 1;
            const roll = fractHash(i * 7919 + 104729);
            const jx = (fractHash(i * 1103515245 + 12345) - 0.5) * field.cellSize * 0.45;
            const jz = (fractHash(i * 1664525 + 1013904223) - 0.5) * field.cellSize * 0.45;
            this.stampScorchPatchy(x + jx, z + jz, r * (0.9 + roll * 0.2), SCAR * (0.75 + 0.5 * roll), i);
        });
    }

    /** Push pending canvas stamps to the GPU (throttled unless `force`). */
    flushSandMask(now = performance.now(), force = false): void {
        if (!this.sandDirty || !this.sandMask) return;
        const minMs = this.groundEffects === 'medium' ? 160 : 80;
        if (!force && now - this.sandFlushAt < minMs) return;
        this.sandMask.needsUpdate = true;
        if (this.bloodTintMask) this.bloodTintMask.needsUpdate = true;
        this.sandDirty = false;
        this.sandFlushAt = now;
    }

    /** Oil/fire mask: R = oil, G = active fire. Fixed size so every machine matches. */
    private ensureHazardMask(): CanvasTexture {
        if (this.hazardMask && this.hazardCtx) return this.hazardMask;
        // fixed — not tied to groundEffects quality (gameplay silhouette must match)
        const w = 256;
        const h = Math.round((w * this.height) / this.width);
        const canvas = document.createElement('canvas');
        canvas.width = w;
        canvas.height = h;
        const ctx = canvas.getContext('2d')!;
        ctx.fillStyle = '#000';
        ctx.fillRect(0, 0, w, h);
        this.hazardW = w;
        this.hazardH = h;
        this.hazardCtx = ctx;
        const tex = new CanvasTexture(canvas);
        this.hazardMask = tex;
        return tex;
    }

    private stampHazardChannel(
        x: number,
        z: number,
        radius: number,
        strength: number,
        channel: 'r' | 'g' | 'b',
    ): void {
        const ctx = this.hazardCtx;
        if (!ctx || !this.hazardMask) return;
        const cx = ((x + this.halfW) / this.width) * this.hazardW;
        const cy = ((z + this.halfH) / this.height) * this.hazardH;
        const r = Math.max(0.5, radius) * (this.hazardW / this.width);
        this.drawWearBlob(ctx, cx, cy, r, strength, channel);
        this.hazardDirty = true;
    }

    /** soft discs by their green value, drawn once (a gradient per burning cell and redraw was costly) */
    private readonly fireDiscs = new Map<number, HTMLCanvasElement>();
    private fireDisc(g: number): HTMLCanvasElement {
        let c = this.fireDiscs.get(g);
        if (c) return c;
        const R = 8;
        c = document.createElement('canvas');
        c.width = c.height = R * 2;
        const ctx = c.getContext('2d')!;
        const grad = ctx.createRadialGradient(R, R, 0, R, R, R);
        grad.addColorStop(0, `rgba(0,${g},0,1)`);
        grad.addColorStop(1, `rgba(0,${g},0,0)`);
        ctx.fillStyle = grad;
        ctx.fillRect(0, 0, R * 2, R * 2);
        this.fireDiscs.set(g, c);
        return c;
    }

    /**
     * A burning cell on the hazard mask: green = its heat (`value`), its disc fading out at the
     * rim. Unlike the other stamps the value is in the colour, not the opacity, so overlapping
     * discs settle on their heat instead of all adding up to full green.
     */
    private stampFireHeat(x: number, z: number, radius: number, value: number): void {
        const ctx = this.hazardCtx;
        if (!ctx || !this.hazardMask) return;
        const cx = ((x + this.halfW) / this.width) * this.hazardW;
        const cy = ((z + this.halfH) / this.height) * this.hazardH;
        if (!Number.isFinite(cx) || !Number.isFinite(cy)) return;
        const disc = this.fireDisc(Math.round(Math.min(1, Math.max(0, value)) * 255));
        for (const [r, a] of [
            [Math.max(0.5, radius) * (this.hazardW / this.width), 0.85],
            // the wide, faint outer ring
            [Math.max(0.5, radius * 1.7) * (this.hazardW / this.width), 0.4],
        ] as const) {
            ctx.globalAlpha = a;
            ctx.drawImage(disc, cx - r, cy - r, r * 2, r * 2);
        }
        ctx.globalAlpha = 1;
        this.hazardDirty = true;
    }

    /**
     * Rebuild oil (R) + fire (G) from the sim hazard field. Optional draft
     * stamps the same capsule silhouette as a real oil spill (visual only),
     * skipping cells inside ward-stone discs.
     */
    syncHazardFromField(
        field: {
            forEachOilCell: (fn: (x: number, z: number) => void) => void;
            forEachFireCell: (
                now: number,
                fn: (x: number, z: number, dps: number, until: number, tint: number) => void,
            ) => void;
            forEachAcidCell: (fn: (x: number, z: number, expiresRound: number) => void) => void;
            forEachCapsuleCells: (
                ax: number,
                az: number,
                bx: number,
                bz: number,
                radius: number,
                fn: (wx: number, wz: number) => void,
            ) => void;
            cellSize: number;
        },
        now = 0,
        draft: {
            startX: number;
            startZ: number;
            endX: number;
            endZ: number;
            radius: number;
        } | null = null,
        blockedBy: readonly { x: number; z: number; radius: number }[] = [],
    ): void {
        this.ensureHazardMask();
        const ctx = this.hazardCtx;
        if (!ctx || !this.hazardMask) return;
        ctx.fillStyle = '#000';
        ctx.fillRect(0, 0, this.hazardW, this.hazardH);
        // Soft discs larger than a cell so puddles melt together (blood-style),
        // instead of a visible square lattice of tiny stamps.
        const puddleR = field.cellSize * 1.55;
        // Orange (low VFX): tight under sparks. Tongues: slightly fuller ember pool.
        // wide soft discs: neighbours melt into one patch with a smooth outline, not the cell steps
        const fireR = field.cellSize * (this.fireCharcoalGround ? 1.5 : 1.1);
        const stampPuddle = (
            x: number,
            z: number,
            channel: 'r' | 'g' | 'b',
            core: number,
            radius = puddleR,
        ) => {
            this.stampHazardChannel(x, z, radius, core, channel);
            this.stampHazardChannel(x, z, radius * 1.2, core * 0.28, channel);
        };
        field.forEachOilCell((x, z) => stampPuddle(x, z, 'r', 0.92));
        let anyFire = false;
        field.forEachFireCell(now, (x, z, _dps, until) => {
            anyFire = true;
            // a hot spot of a full blaze stamps strong green, the rest and a dying cell weaker —
            // the ground shader reads that as its heat
            const heat = fireHeatLeft(until, now) * (0.55 + 0.45 * fireHotspot(x, z, now));
            this.stampFireHeat(x, z, fireR, 0.5 + 0.36 * heat);
        });
        fireLiveUniform.value = anyFire ? 1 : 0;
        field.forEachAcidCell((x, z) => stampPuddle(x, z, 'b', 0.65));
        if (draft) {
            field.forEachCapsuleCells(
                draft.startX,
                draft.startZ,
                draft.endX,
                draft.endZ,
                draft.radius,
                (x, z) => {
                    if (blockedBy.length > 0) {
                        for (const s of blockedBy) {
                            const dx = x - s.x;
                            const dz = z - s.z;
                            if (dx * dx + dz * dz <= s.radius * s.radius) return;
                        }
                    }
                    stampPuddle(x, z, 'r', 0.92);
                },
            );
        }
        this.hazardDirty = true;
        this.flushHazardMask(performance.now(), true);
    }

    /** Soft fire bloom at an impact (extra visual punch; field sync still owns shape). */
    stampHazardFire(x: number, z: number, radius: number, strength = 0.45): void {
        this.ensureHazardMask();
        this.stampHazardChannel(x, z, radius, strength, 'g');
        this.stampHazardChannel(x, z, radius * 1.3, strength * 0.4, 'g');
    }

    flushHazardMask(now = performance.now(), force = false): void {
        if (!this.hazardDirty || !this.hazardMask) return;
        // always flush reasonably fast — oil/fire is gameplay-readable
        const minMs = 80;
        if (!force && now - this.hazardFlushAt < minMs) return;
        this.hazardMask.needsUpdate = true;
        this.hazardDirty = false;
        this.hazardFlushAt = now;
    }

    /**
     * Shared oil/acid/fire mask (board UV). Used by the ground shader and
     * high+ scenery flower tint. Creating it is cheap; the canvas is filled
     * on first oil/acid stamp.
     */
    getHazardMask(): CanvasTexture {
        return this.ensureHazardMask();
    }

    /** Drive fire flicker in the ground shader (visual only). */
    setHazardTime(t: number): void {
        if (this.hazardTimeUniform) this.hazardTimeUniform.value = t;
        hazardTimeShared.value = t;
    }

    /**
     * When true (fire VFX medium/high with flame tongues), live fire ground is
     * charcoal that clears with the blaze — no orange puddle. Low fire VFX keeps orange.
     */
    setFireCharcoalGround(on: boolean): void {
        this.fireCharcoalGround = on;
        fireCharcoalGroundUniform.value = on ? 1 : 0;
    }

    /** the hazard mask the ground reads (R oil, G fire, B acid), for effects that follow it (heat shimmer) */
    hazardTexture(): import('three').Texture | null {
        return this.hazardMask;
    }

    /**
     * The fire patches on burning ground. `fine`: the full-resolution patch texture (medium and
     * up; low / off use a quarter of its memory). `ultra`: the patches' depth glow and cooling crust.
     */
    setFirePatches(on: boolean, fine = true, ultra = false): void {
        firePatchesUniform.value = on ? 1 : 0;
        firePatchUltraUniform.value = on && ultra ? 1 : 0;
        // baked on first use (a moment's work), then shared
        if (on) firePatchTexUniform.value = firePatchTexture(fine ? 1024 : 512);
    }

    /** Weather-driven snow wash on the board (visual only, melts under fire/oil/acid). */
    setSnowCover(v: number): void {
        if (this.snowCoverUniform) this.snowCoverUniform.value = v;
        this.overlaySnow = this.groundWhiteness(v);
        this.syncDarkGrid();
    }

    /** how white the board ground is at a snow cover: the same test the ground shader runs */
    private groundWhiteness(cover: number): number {
        const line = 220 - (220 - -15) * cover;
        const a = line - 40;
        const b = line + 15;
        const t = Math.min(1, Math.max(0, (0 - a) / (b - a)));
        return t * t * (3 - 2 * t);
    }

    /** some cell lines show (the idle grid counts) */
    private get cellGridActive(): boolean {
        return this.cellGridFade > 0.001;
    }

    private syncDarkGrid(): void {
        const active = this.cellGridActive;
        // the faint idle level holds outside the ripple (and is all that shows when idle);
        // it fades with the deployment focus — no grid while this seat isn't placing
        const idle = (CELL_GRID_IDLE_OPACITY / CELL_GRID_OPACITY) * this.deployShade;
        this.cellRipple.floor.value = Math.min(1, idle / Math.max(1e-4, this.cellGridFade));
        const cell = this.overlayCellGrid;
        if (cell) {
            cell.opacity = CELL_GRID_OPACITY * this.cellGridFade;
            cell.visible = active;
        }
        // the occupied tiles: only above the faint idle grid, i.e. while a unit is positioned
        const occ = this.overlayOccupied;
        if (occ) {
            const idleFrac = CELL_GRID_IDLE_OPACITY / CELL_GRID_OPACITY;
            const shown = Math.max(0, (this.cellGridFade - idleFrac) / (1 - idleFrac));
            occ.opacity = OCCUPIED_OPACITY * shown;
            occ.visible = shown > 0.01;
        }
        const edge = this.overlayDarkEdge;
        if (edge) {
            edge.opacity = this.overlaySnow;
            edge.visible = edge.opacity > 0.01;
        }
        const mat = this.overlayDarkGrid;
        if (!mat) return;
        mat.opacity = this.overlaySnow * CELL_GRID_OPACITY * this.cellGridFade;
        mat.visible = active && mat.opacity > 0.01;
    }

    /**
     * Show the single-cell grid lines while `on` (a unit is being positioned):
     * they ripple out from `focus` (the unit) and fade out quickly when it ends.
     * The zones, their borders, the grid's outer edge and the centre line stay up
     * all the time. Call every frame.
     */
    updateCellGrid(on: boolean, dtSeconds: number, focus: { x: number; z: number } | null): void {
        const r = this.cellRipple;
        if (on && focus) this.cellRippleLast.set(focus.x, focus.z);
        if (on !== this.cellGridOn) {
            this.cellGridOn = on;
            if (on) {
                r.center.value.copy(this.cellRippleLast);
                // far enough to have crossed the farthest board corner
                const c = r.center.value;
                this.cellRippleEnd =
                    Math.hypot(this.halfW + Math.abs(c.x), this.halfH + Math.abs(c.y)) + CELL_RIPPLE_FRONT;
                if (!this.cellRippleUsed) {
                    // the round's first: the ripple, at full alpha
                    this.cellRippleUsed = true;
                    r.radius.value = CELL_RIPPLE_START;
                    this.cellGridFade = 1;
                } else {
                    // after that: everything at once, faded in (from wherever a fade-out was)
                    r.radius.value = this.cellRippleEnd;
                }
            }
        }
        let changed = false;
        if (on && r.radius.value < this.cellRippleEnd) {
            r.radius.value = Math.min(this.cellRippleEnd, r.radius.value + CELL_RIPPLE_SPEED * dtSeconds);
            changed = true;
        }
        if (on && this.cellGridFade < 1) {
            this.cellGridFade = Math.min(1, this.cellGridFade + dtSeconds / CELL_GRID_FADE_IN_S);
            changed = true;
        }
        const idle = (CELL_GRID_IDLE_OPACITY / CELL_GRID_OPACITY) * this.deployShade;
        if (!on && this.cellGridFade > idle) {
            this.cellGridFade = Math.max(idle, this.cellGridFade - dtSeconds / CELL_GRID_FADE_OUT_S);
            changed = true;
        }
        // the idle level itself follows the focus (fades up as deployment starts)
        if (!on && this.cellGridFade < idle) {
            this.cellGridFade = idle;
            changed = true;
        }
        if (changed) this.syncDarkGrid();
    }

    /**
     * 0..1 deployment focus (the game eases it; on only while this seat is placing):
     * fades the shade over ground it can't place on, and the faint idle grid.
     */
    setDeployShade(k: number): void {
        if (k === this.deployShade) return;
        this.deployShade = k;
        this.applyOverlayShade();
        this.syncDarkGrid();
    }

    private applyOverlayShade(): void {
        const m = this.overlayShade;
        if (!m) return;
        m.opacity = this.deployShade;
        m.visible = this.deployShade > 0.001;
    }

    /**
     * The tiles other units stand on, tinted while a unit is positioned (they show and fade with
     * the cell lines) — so a crowded board reads at a glance. Cheap to call every frame: the
     * texture is only rewritten when the set changes.
     */
    setOccupiedCells(cells: readonly Cell[]): void {
        const tex = this.occupiedTex;
        if (!tex) return;
        const sig = cells.map(cellKey).sort().join(',');
        if (sig === this.occupiedSig) return;
        this.occupiedSig = sig;
        const data = tex.image.data as Uint8Array;
        data.fill(0);
        for (const c of cells) {
            if (!this.inBounds(c)) continue;
            // texel row = tile row: the overlay's v runs from +z (row 0) to −z
            const i = (c.row * this.cols + c.col) * 4;
            data[i] = OCCUPIED_TINT[0];
            data[i + 1] = OCCUPIED_TINT[1];
            data[i + 2] = OCCUPIED_TINT[2];
            data[i + 3] = 255;
        }
        tex.needsUpdate = true;
    }

    /** A new deployment round: its first cell-grid reveal ripples again. */
    resetCellGridRipple(): void {
        this.cellRippleUsed = false;
    }

    /** the cell layers' ripple: shared uniforms, reveal / erase by distance, a bright front */
    private attachCellRipple(mat: MeshBasicMaterial): void {
        this.cellRipple.board.value.set(this.width, this.height);
        mat.onBeforeCompile = (shader) => {
            shader.uniforms.uRippleCenter = this.cellRipple.center;
            shader.uniforms.uRippleRadius = this.cellRipple.radius;
            shader.uniforms.uRippleBoard = this.cellRipple.board;
            shader.uniforms.uRippleFloor = this.cellRipple.floor;
            const f = CELL_RIPPLE_FRONT.toFixed(1);
            shader.fragmentShader =
                'uniform vec2 uRippleCenter;\nuniform float uRippleRadius;\nuniform vec2 uRippleBoard;\nuniform float uRippleFloor;\n' +
                shader.fragmentShader.replace(
                    '#include <map_fragment>',
                    `#include <map_fragment>
	// board position of this texel (the overlay plane is centred, texture top = -z)
	vec2 rpP = vec2( ( vMapUv.x - 0.5 ) * uRippleBoard.x, ( 0.5 - vMapUv.y ) * uRippleBoard.y );
	float rpD = distance( rpP, uRippleCenter );
	// shown inside the wave, a brighter band riding its front
	float rpIn = 1.0 - smoothstep( uRippleRadius - ${f}, uRippleRadius, rpD );
	float rpRing = exp( -pow( ( rpD - uRippleRadius + ${f} * 0.5 ) / ( ${f} * 0.5 ), 2.0 ) );
	diffuseColor.a = min( 1.0, diffuseColor.a * max( uRippleFloor, rpIn + rpRing * ${CELL_RIPPLE_GLOW.toFixed(2)} ) );`,
                );
        };
        mat.customProgramCacheKey = () => 'cell-grid-ripple-v3';
    }

    /**
     * Shared ground fragment inject: optional wear (sand/blood/scorch) + always
     * oil/fire hazard. High/ultra dual-scale / texture-bomb the grass, ease off
     * the soft macro canvas, and derive micro roughness from albedo luminance.
     */
    private attachGroundShader(
        material: MeshStandardMaterial,
        macro: CanvasTexture,
        opts: {
            hazardMask: CanvasTexture;
            sand?: import('three').Texture | null;
            sandMask?: CanvasTexture | null;
            baseSandMask?: CanvasTexture | null;
            bloodTintMask?: CanvasTexture | null;
            // Soft circular field-photo accents (texture bombing + multiply).
            photoGrass?: readonly [import('three').Texture, import('three').Texture] | null;
            detail?: boolean;
            /** hillside look: dirt on slopes, rock on cliffs (null = tint only) */
            slopeEarth?: import('three').Texture | null;
            slopeRock?: import('three').Texture | null;
            slopeRockNormal?: import('three').Texture | null;
            /** lush / dry / sparse lawn textures laid in the ground zones (needs hex) */
            grassVariants?: import('./worldTextures').GrassVariantTextures | null;
        },
        /** benchmark only: shader features left out (see benchGroundWithout) */
        off: ReadonlySet<GroundBenchFeature> = new Set(),
    ): void {
        this.groundShaderArgs = { macro, opts };
        const {
            hazardMask,
            sand = null,
            sandMask = null,
            baseSandMask = null,
            bloodTintMask = null,
            photoGrass = null,
            detail = false,
            slopeEarth = null,
            slopeRock = null,
            slopeRockNormal = null,
            grassVariants = null,
        } = opts;
        const profile = groundMaterialProfile();
        const useDetail = detail && profile.detailStrength > 0 && !off.has('detail');
        // hex tiling replaces the bombing patches (same job, done properly)
        const hex = detail && profile.hexTile && !off.has('hex');
        const hexNormals = hex && profile.hexNormals && !off.has('hexNormals');
        const hexDetail = hex && profile.hexDetail;
        const bomb = useDetail && profile.textureBomb && !hex;
        const variants = hex ? grassVariants : null;
        // A fragment shader reads at most 16 textures (three adds the env map +
        // shadow maps on top). Two savings make room for the variants:
        // - the variants replace the photo-grass accents (same job, done properly)
        const photo = variants ? null : photoGrass;
        // - the slope earth IS the sand texture: read it through uSand when that is bound
        const sandBound = !!(sand && (baseSandMask || sandMask));
        const earthSampler = slopeEarth && sandBound && slopeEarth === sand ? 'uSand' : 'uSlopeEarth';
        const earthOwn = !!slopeEarth && earthSampler === 'uSlopeEarth';
        const useCloseTile = detail && profile.closeRepeat > 1.01 && !off.has('closeTile');
        const richHazards = profile.tier === 'high' || profile.tier === 'ultra';
        /** 'islands': the board's water is the sea (surf and breakers on its beaches) */
        const sea = isSeaShape(this.shape);
        material.onBeforeCompile = (shader, renderer) => {
            // The ground also reads the fire patch texture: on a GPU with only 16 texture units that
            // is one too many with everything high / ultra bind, so there the steep-slope rock goes
            // without its normal map
            const rockNormalTex =
                slopeRock && slopeRockNormal && renderer.capabilities.maxTextures > 16
                    ? slopeRockNormal
                    : null;
            shader.uniforms.uMacro = { value: macro };
            shader.uniforms.uMacroBase = { value: new Color(THEME.terrain.base) };
            shader.uniforms.uMacroStrength = { value: detail ? profile.macroStrength : 1 };
            shader.uniforms.uHazardTime = { value: 0 };
            shader.uniforms.uHazardMask = { value: hazardMask };
            this.hazardTimeUniform = shader.uniforms.uHazardTime as { value: number };
            shader.uniforms.uSnowCover = { value: 0 };
            this.snowCoverUniform = shader.uniforms.uSnowCover as { value: number };
            shader.uniforms.uDryGrass = summerDryUniform;
            shader.uniforms.uFireLive = fireLiveUniform;
            shader.uniforms.uFirePatchUltra = firePatchUltraUniform;
            shader.uniforms.uFirePatchTex = firePatchTexUniform;
            shader.uniforms.uBoardHalf = { value: new Vector2(this.halfW, this.halfH) };
            if (useDetail) {
                shader.uniforms.uDetailScale = { value: profile.detailScale };
                shader.uniforms.uDetailStrength = { value: profile.detailStrength };
            }
            bindCloseTileUniforms(shader.uniforms as Record<string, { value: unknown }>, profile);
            // the board's lawn UV is the hex grid's reference (the meadow shifts onto it)
            if (hex) shader.uniforms.uHexShift = { value: new Vector2(0, 0) };
            if (variants) {
                shader.uniforms.uGrassLush = { value: variants.lush };
                shader.uniforms.uGrassDry = { value: variants.dry };
                shader.uniforms.uGrassSparse = { value: variants.sparse };
            }
            shader.vertexShader =
                'varying vec2 vMacroUv;\nvarying vec2 vBoardXZ;\n' +
                shader.vertexShader.replace(
                    '#include <uv_vertex>',
                    '#include <uv_vertex>\n\tvMacroUv = uv;\n\tvBoardXZ = position.xz;',
                );
            shader.vertexShader = closeTileVertexShader(shader.vertexShader, profile);
            shader.vertexShader =
                'varying vec3 vGroundWorld;\n' +
                shader.vertexShader.replace(
                    '#include <project_vertex>',
                    '#include <project_vertex>\n\tvGroundWorld = ( modelMatrix * vec4( transformed, 1.0 ) ).xyz;',
                );
            if (earthOwn) shader.uniforms.uSlopeEarth = { value: slopeEarth };
            if (slopeRock) shader.uniforms.uSlopeRock = { value: slopeRock };
            if (rockNormalTex) shader.uniforms.uSlopeRockNormal = { value: slopeRockNormal };
            let inject = '';
            let extraUniforms =
                'uniform sampler2D uHazardMask;\nuniform float uHazardTime;\nuniform float uFireLive;\nuniform float uFirePatchUltra;\nuniform float uMacroStrength;\nuniform float uSnowCover;\nuniform float uDryGrass;\nuniform vec2 uBoardHalf;\nvarying vec2 vBoardXZ;\n' +
                closeTileUniformDecls(profile);
            if (richHazards) extraUniforms += HAZARD_NOISE_GLSL;
            extraUniforms += FIRE_PATCH_TEX_GLSL;
            if (hex) extraUniforms += HEX_TILE_UNIFORM_DECL + HEX_TILE_FNS;
            if (variants) extraUniforms += 'uniform sampler2D uGrassLush;\nuniform sampler2D uGrassDry;\nuniform sampler2D uGrassSparse;\n';
            // Footstep strength for oil/acid disturbance (set when wear mask is present).
            inject += '\tfloat footWear = 0.0;\n';
            // Closer camera → finer grass tile (blades stop looking human-sized).
            if (useCloseTile) {
                inject += closeTileInjectGlsl(profile, hex, variants ? 'lawnSample( ' : 'hexTileRGB( map, ');
            } else {
                inject += closeTileWeightFallbackGlsl(profile);
            }
            if (useDetail) {
                extraUniforms += 'uniform float uDetailScale;\nuniform float uDetailStrength;\n';
                if (bomb) {
                    inject += textureBombGlsl((uv) =>
                        useCloseTile ? closeTileSampleGlsl(profile, uv) : `texture2D( map, ${uv} ).rgb`,
                    );
                }
                // the board's lawn UV: uHexShift is 0 here, but the close UV has it added
                const lawnUv = hex ? '( vMapUv + uHexShift )' : 'vMapUv';
                const detailUv = useCloseTile ? `mix( ${lawnUv}, closeUv, closeW )` : lawnUv;
                if (hexDetail) {
                    inject +=
                        `\tvec3 detailAlb = hexTileRGB( map, ${detailUv} * uDetailScale );\n` +
                        '\tdiffuseColor.rgb = mix(diffuseColor.rgb, diffuseColor.rgb * detailAlb * 2.0, uDetailStrength);\n';
                } else if (useCloseTile) {
                    inject +=
                        `\tvec3 detailAlb = texture2D(map, ${detailUv} * uDetailScale).rgb;\n` +
                        '\tdiffuseColor.rgb = mix(diffuseColor.rgb, diffuseColor.rgb * detailAlb * 2.0, uDetailStrength);\n';
                } else {
                    inject +=
                        '\tvec3 detailAlb = texture2D(map, vMapUv * uDetailScale).rgb;\n' +
                        '\tdiffuseColor.rgb = mix(diffuseColor.rgb, diffuseColor.rgb * detailAlb * 2.0, uDetailStrength);\n';
                }
            }
            // Field photos at far/mid; fade out when close so the lawn stays uniform.
            if (photo) {
                const g = PHOTO_BLEND.grass;
                shader.uniforms.uPhotoGrass1 = { value: photo[0] };
                shader.uniforms.uPhotoGrass2 = { value: photo[1] };
                extraUniforms += 'uniform sampler2D uPhotoGrass1;\nuniform sampler2D uPhotoGrass2;\n';
                const pgCloseFade = useCloseTile
                    ? `\tpgVeil *= mix( 1.0, 0.08, closeW );\n`
                    : '';
                inject +=
                    `\tfloat pgSoft = softBlobMask( vMapUv, ${g.cellScale.toFixed(2)}, ${g.density.toFixed(2)}, ${g.radius.toFixed(2)} );\n` +
                    `\tvec2 pgUv = vMapUv * ${g.uvScale.toFixed(2)};\n` +
                    '\tvec2 pgUvB = pgUv.yx * vec2( -0.91, 1.07 ) + vec2( 0.27, 0.41 );\n' +
                    '\tfloat pgBomb = fract( sin( dot( floor( vMapUv * 2.4 ), vec2( 12.9898, 78.233 ) ) ) * 43758.5453 );\n' +
                    '\tpgBomb = smoothstep( 0.22, 0.78, pgBomb );\n' +
                    '\tvec3 pgA = texture2D( uPhotoGrass1, pgUv ).rgb;\n' +
                    '\tvec3 pgDark = mix(\n' +
                    '\t\ttexture2D( uPhotoGrass2, pgUv * 0.72 ).rgb,\n' +
                    '\t\ttexture2D( uPhotoGrass2, pgUvB * 0.64 ).rgb,\n' +
                    '\t\tpgBomb );\n' +
                    '\tfloat pgDarkLum = max( dot( pgDark, vec3( 0.299, 0.587, 0.114 ) ), 0.06 );\n' +
                    '\tvec3 pgCombo = pgA * ( pgDark / pgDarkLum );\n' +
                    '\tpgCombo = mix( pgCombo, pgA * pgDark * 2.2, 0.35 );\n' +
                    '\tfloat pgComboLum = max( dot( pgCombo, vec3( 0.299, 0.587, 0.114 ) ), 0.08 );\n' +
                    '\tvec3 pgDetail = pgCombo / pgComboLum;\n' +
                    `\tfloat pgVeil = 0.45 + 0.55 * pgSoft;\n` +
                    '\tvec2 pgN = abs( vBoardXZ ) / max( uBoardHalf, vec2( 1.0 ) );\n' +
                    '\tfloat pgInner = 1.0 - smoothstep( 0.80, 0.92, max( pgN.x, pgN.y ) );\n' +
                    '\tfloat pgPatch = softBlobMask( vMapUv, 0.55, 0.45, 0.7 );\n' +
                    '\tpgVeil *= pgInner * mix( 0.25, 0.55, pgPatch ) * 0.45;\n' +
                    pgCloseFade +
                    `\tdiffuseColor.rgb = mix( diffuseColor.rgb, diffuseColor.rgb * pgDetail, pgVeil * ${g.strength.toFixed(2)} );\n` +
                    `\tdiffuseColor.rgb = mix( diffuseColor.rgb, diffuseColor.rgb * mix( vec3( 1.0 ), pgDark * 1.8, 0.6 ), pgVeil * ${(g.strength * 0.65).toFixed(2)} );\n`;
            }
            // Soft macro before snow so the white wash matches the outer meadow
            // (macro after snow was tinting the board frost green again).
            inject +=
                '\tvec3 macroTex = texture2D(uMacro, vMacroUv).rgb / max(uMacroBase, vec3(1e-3));\n' +
                '\tdiffuseColor.rgb *= mix( vec3( 1.0 ), macroTex, uMacroStrength );\n' +
                // Summer drought: keep lawn texture, pull chroma toward straw (before mud/snow).
                '\tfloat dryPatch = 0.52 + 0.48 * fract( sin( dot( vBoardXZ * 0.072, vec2( 12.9898, 78.233 ) ) ) * 43758.5453 );\n' +
                '\tvec3 dryCol = mix( diffuseColor.rgb * vec3( 1.18, 1.05, 0.55 ), vec3( 0.72, 0.64, 0.28 ), 0.16 );\n' +
                '\tdiffuseColor.rgb = mix( diffuseColor.rgb, dryCol, uDryGrass * dryPatch );\n';
            // Hillsides: drier, browner grass the steeper it gets, then earth, then rock (before mud and snow)
            extraUniforms +=
                'varying vec3 vGroundWorld;\n' +
                (earthOwn ? 'uniform sampler2D uSlopeEarth;\n' : '') +
                (slopeRock ? 'uniform sampler2D uSlopeRock;\n' : '') +
                (rockNormalTex ? 'uniform sampler2D uSlopeRockNormal;\n' : '') +
                SLOPE_GROUND_FNS;
            // Ground types — lush / straw zones, stony and mossy patches, dry crests —
            // ahead of the slope layers, which then work on top of them
            if (detail && !off.has('zones')) {
                inject += groundZonesGlsl({
                    worldPos: 'vGroundWorld',
                    boardXZ: 'vBoardXZ',
                    boardHalf: 'uBoardHalf',
                    // the bare-earth patches cost one more read of the dirt: high and ultra only
                    earth: slopeEarth && profile.tier !== 'medium' ? earthSampler : null,
                    strength: profile.tier === 'medium' ? 0.7 : 1,
                    hex: hexDetail,
                    // Medium has no variant textures, but its zones at full tint made its board
                    // darker and browner than the meadow: the same mild tint as High
                    textured: !!variants || profile.tier === 'medium',
                });
            }
            inject += slopeGroundGlsl({
                worldPos: 'vGroundWorld',
                worldNormal: 'transformDirectionByInverseViewMatrix( normalize( vNormal ), viewMatrix )',
                earth: slopeEarth ? { sampler: earthSampler, uv: 'vMapUv * 0.7' } : null,
                rock: slopeRock ? 'uSlopeRock' : null,
                rockNormal: rockNormalTex ? 'uSlopeRockNormal' : null,
                hex: hexDetail,
            });
            inject += WINTER_BARE_GROUND_GLSL;
            if (sandBound) {
                shader.uniforms.uSand = { value: sand };
                extraUniforms += 'uniform sampler2D uSand;\n';
            }
            inject +=
                '\tfloat preSnowLum = dot( diffuseColor.rgb, vec3( 0.299, 0.587, 0.114 ) );\n';
            // Match-start mud UNDER snow (shows again when frost melts).
            if (sand && baseSandMask) {
                shader.uniforms.uBaseSandMask = { value: baseSandMask };
                extraUniforms += 'uniform sampler2D uBaseSandMask;\n';
                inject +=
                    '\tfloat baseWearR = texture2D(uBaseSandMask, vMacroUv).r;\n' +
                    '\tfloat baseSandM = smoothstep(0.06, 0.38, baseWearR - (preSnowLum - 0.25) * 0.35);\n' +
                    `\tdiffuseColor.rgb = mix(diffuseColor.rgb, ${texRGB('uSand', 'vMapUv', hexDetail)}, baseSandM);\n`;
            }
            // Soft weather frost. Unit footprints / blood / scorch paint after.
            inject +=
                '\tfloat snowLine = mix( 220.0, -15.0, uSnowCover );\n' +
                '\tfloat snowMask = smoothstep( snowLine - 40.0, snowLine + 15.0, 0.0 );\n' +
                SNOW_SLOPE_HOLD_GLSL +
                '\tsnowMask *= snowSlopeHold;\n' +
                // A live fire thaws the snow under it and, weaker and patchy, in a wide ring around
                // it. The fire mask is redrawn from the live fire cells, so this all closes when
                // the fire is out — what stays is the scar (wear layer). Fetches sit behind
                // uniforms: no cost with no fire, or with no snow on the board (snowLine).
                '\tfloat snowRaw = snowMask;\n' +
                '\tfloat fireCore = 0.0;\n' +
                '\tfloat fireHalo = 0.0;\n' +
                '\tif ( uFireLive > 0.5 && snowLine < 40.0 ) {\n' +
                '\t\tvec2 hpx = vec2( 1.0 ) / ( 2.0 * uBoardHalf );\n' +
                '\t\tvec2 hr = hpx * 5.5;\n' +
                '\t\tvec2 hd = hr * 0.7071;\n' +
                '\t\tfloat fg0 = texture2D( uHazardMask, vMacroUv ).g;\n' +
                '\t\tfloat fring = ( texture2D( uHazardMask, vMacroUv + vec2( hr.x, 0.0 ) ).g + texture2D( uHazardMask, vMacroUv - vec2( hr.x, 0.0 ) ).g\n' +
                '\t\t\t+ texture2D( uHazardMask, vMacroUv + vec2( 0.0, hr.y ) ).g + texture2D( uHazardMask, vMacroUv - vec2( 0.0, hr.y ) ).g\n' +
                '\t\t\t+ texture2D( uHazardMask, vMacroUv + hd ).g + texture2D( uHazardMask, vMacroUv - hd ).g\n' +
                '\t\t\t+ texture2D( uHazardMask, vMacroUv + vec2( hd.x, -hd.y ) ).g + texture2D( uHazardMask, vMacroUv + vec2( -hd.x, hd.y ) ).g ) * 0.125;\n' +
                '\t\tfireCore = smoothstep( 0.05, 0.42, fg0 );\n' +
                '\t\tfloat haloN = 0.55 + 0.45 * slopeNoise( vBoardXZ * 0.42 + 7.0 );\n' +
                '\t\tfireHalo = smoothstep( 0.02, 0.22, fring * 1.7 ) * ( 1.0 - fireCore ) * haloN;\n' +
                '\t}\n' +
                '\tsnowMask *= 1.0 - clamp( fireCore * 0.95 + fireHalo * 0.5, 0.0, 1.0 );\n' +
                `\tdiffuseColor.rgb = mix( diffuseColor.rgb, ${LAWN_SNOW_COLOR_GLSL}, snowMask * 0.95 );\n` +
                // wet, dark snow at the ring where it has half-thawed
                '\tdiffuseColor.rgb *= 1.0 - 0.16 * fireHalo * snowRaw;\n';
            if (sand && sandMask) {
                shader.uniforms.uSandMask = { value: sandMask };
                extraUniforms += 'uniform sampler2D uSandMask;\n';
                if (bloodTintMask) {
                    shader.uniforms.uBloodTint = { value: bloodTintMask };
                    extraUniforms += 'uniform sampler2D uBloodTint;\n';
                }
                inject +=
                    '\tvec3 wear = texture2D(uSandMask, vMacroUv).rgb;\n' +
                    '\tfloat sandLum = preSnowLum;\n' +
                    `\tvec3 sandTexel = ${texRGB('uSand', 'vMapUv', hexDetail)};\n` +
                    '\tfloat scorchM = smoothstep(0.04, 0.34, wear.b);\n' +
                    '\tfloat bloodM = smoothstep(0.08, 0.35, wear.g);\n' +
                    '\tfloat sandM = smoothstep(0.06, 0.38, wear.r - (sandLum - 0.25) * 0.35);\n' +
                    // Soft organic ash (no floor-grid — that read as pixels).
                    '\tfloat ashA = fract( sin( dot( vMapUv * 11.0, vec2( 127.1, 311.7 ) ) ) * 43758.5453 );\n' +
                    '\tfloat ashB = fract( sin( dot( vMapUv * 29.0, vec2( 269.5, 183.3 ) ) ) * 43758.5453 );\n' +
                    '\tfloat ashC = fract( sin( dot( vMapUv * 7.3 + ashA, vec2( 91.7, 53.1 ) ) ) * 43758.5453 );\n' +
                    '\tfloat ashBreak = clamp( ashA * 0.35 + ashB * 0.4 + ashC * 0.25, 0.0, 1.0 );\n' +
                    '\tfloat scorchFill = scorchM * mix( 0.72, 1.0, ashBreak ) * 0.58;\n' +
                    // Burnt ground reads as earth, not a black hole: light scorch is the dirt
                    // browned and dulled (singed grass), heavy scorch goes dark with charcoal flecks.
                    '\tvec3 charCol = vec3( 0.012, 0.009, 0.007 );\n' +
                    '\tvec3 singed = mix( sandTexel * vec3( 0.46, 0.37, 0.28 ), diffuseColor.rgb * vec3( 0.38, 0.31, 0.24 ), 0.25 * ( 1.0 - snowRaw ) );\n' +
                    '\tvec3 burntDark = mix( sandTexel * vec3( 0.21, 0.165, 0.13 ), charCol, smoothstep( 0.30, 0.75, ashBreak ) );\n' +
                    '\tfloat burnDeep = smoothstep( 0.22, 0.80, wear.b );\n' +
                    '\tvec3 burnCol = mix( singed, burntDark, burnDeep );\n' +
                    // In snow the scar is only a softened, greyed white — dirty melt, not bare earth
                    // (revealing the dirt there read as sand)
                    '\tburnCol = mix( burnCol, diffuseColor.rgb * vec3( 0.62, 0.64, 0.70 ), snowRaw * 0.85 );\n' +
                    '\tdiffuseColor.rgb = mix( diffuseColor.rgb, burnCol, scorchFill );\n' +
                    (bloodTintMask
                        ? '\tvec3 goreTint = texture2D(uBloodTint, vMacroUv).rgb;\n' +
                          '\tfloat hasGore = step(0.004, max(goreTint.r, max(goreTint.g, goreTint.b)));\n' +
                          '\tvec3 bloodCol = mix(vec3(0.06, 0.005, 0.008), goreTint, hasGore);\n' +
                          '\tdiffuseColor.rgb = mix(diffuseColor.rgb, bloodCol, bloodM);\n'
                        : '\tdiffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.06, 0.005, 0.008), bloodM);\n') +
                    // In snow: footprints = pressed pack (darker frost), not bare mud.
                    // snowMask 0 → dirt trails; snowMask 1 → compacted snow with a hint of grit.
                    // grassStampShow softens mud on lawn only — snow keeps full sandM.
                    '\tvec3 packedSnow = diffuseColor.rgb * vec3( 0.52, 0.58, 0.68 );\n' +
                    '\tvec3 trailCol = mix( sandTexel, mix( packedSnow, sandTexel, 0.22 ), snowMask );\n' +
                    `\tfloat sandShow = sandM * mix( ${WEAR_BLEND.grassStampShow.toFixed(2)}, 1.0, snowMask );\n` +
                    '\tdiffuseColor.rgb = mix(diffuseColor.rgb, trailCol, sandShow);\n' +
                    // Feed hazard pass so oil/acid keep readable footstep tracks.
                    '\tfootWear = sandM;\n';
            }
            // painted water and moats: the same lake bed as the lakes outside the board
            shader.uniforms.uLakeTime = lakeShared.time;
            shader.uniforms.uLakeFreeze = lakeShared.freeze;
            extraUniforms += 'uniform float uLakeTime;\nuniform float uLakeFreeze;\n' + LAKE_FOAM_FNS_GLSL;
            inject += boardLakeBedGlsl(richHazards, sea);
            // oil / fire / acid — always readable; high/ultra add motion
            inject += groundHazardColorGlsl(richHazards);
            let frag =
                'uniform sampler2D uMacro;\nuniform vec3 uMacroBase;\nvarying vec2 vMacroUv;\n' +
                extraUniforms +
                (photo ? SOFT_BLOB_MASK_GLSL : '') +
                shader.fragmentShader.replace(
                    '#include <map_fragment>',
                    `${variants ? GRASS_VARIANTS_MAP_FRAGMENT_GLSL : hex ? HEX_MAP_FRAGMENT_GLSL : '#include <map_fragment>'}\n${inject}`,
                );
            // the variant lawn read needs `map`, so it goes in after map_pars declares it
            if (variants) frag = frag.replace('#include <map_pars_fragment>', `#include <map_pars_fragment>\n${grassVariantsGlsl()}`);
            if (useDetail && material.normalMap) {
                // Micro normals in the same space as the already-perturbed map
                // (cheap UDN-style). Avoids perturbNormalArb — removed/changed in r185.
                const detailNRead = hexNormals
                    ? 'hexTileNormal( normalMap, ( vMapUv + uHexShift ) * uDetailScale )'
                    : 'texture2D( normalMap, vMapUv * uDetailScale ).xyz * 2.0 - 1.0';
                const closeNRead = hexNormals
                    ? 'hexTileNormal( normalMap, ( vMapUv + uHexShift ) * uCloseRepeat )'
                    : 'texture2D( normalMap, vMapUv * uCloseRepeat ).xyz * 2.0 - 1.0';
                let normalInject = `#include <normal_fragment_maps>
\tvec3 detailN = ${detailNRead};
\tdetailN.xy *= uDetailStrength;
\tnormal = normalize( vec3( normal.xy + detailN.xy, normal.z ) );`;
                if (useCloseTile) {
                    normalInject += `
\tvec3 closeN = ${closeNRead};
\tnormal = normalize( mix( normal, closeN, closeW ) );`;
                }
                frag = frag.replace('#include <normal_fragment_maps>', normalInject);
            }
            if (hexNormals) frag = frag.replace('#include <normal_fragment_maps>', hexNormalFragmentMapsGlsl());
            if (rockNormalTex) {
                frag = frag.replace(
                    '#include <clearcoat_normal_fragment_begin>',
                    `${SLOPE_ROCK_NORMAL_APPLY_GLSL}\n#include <clearcoat_normal_fragment_begin>`,
                );
            }
            if (profile.roughnessFromAlbedo && detail) {
                frag = frag.replace(
                    '#include <roughnessmap_fragment>',
                    `#include <roughnessmap_fragment>
\tfloat grassLum = dot( diffuseColor.rgb, vec3( 0.299, 0.587, 0.114 ) );
\t// darker soil pockets slightly rougher; bright blades a touch less flat-matte
\troughnessFactor = clamp( roughnessFactor + ( 0.42 - grassLum ) * 0.22, 0.62, 0.98 );
${richHazards ? HAZARD_ROUGHNESS_GLSL : ''}`,
                );
            } else if (richHazards) {
                frag = frag.replace(
                    '#include <roughnessmap_fragment>',
                    `#include <roughnessmap_fragment>\n${HAZARD_ROUGHNESS_GLSL}`,
                );
            }
            // the fire patches glow on their own
            frag = frag.replace(
                '#include <emissivemap_fragment>',
                '#include <emissivemap_fragment>\n\ttotalEmissiveRadiance += firePatchEmit;',
            );
            shader.fragmentShader = frag;
        };
        material.customProgramCacheKey = () =>
            `ground-hazard-v99${richHazards ? '-dyn' : ''}${sea ? '-sea' : ''}${sand && sandMask ? '-wear-rgb' : ''}${bloodTintMask ? '-gore' : ''}${baseSandMask ? '-base' : ''}${photo ? '-pginner' : ''}${useCloseTile ? '-closey' : ''}${hex ? '-hex2' : ''}${variants ? `-gv${JSON.stringify(GRASS_VARIANTS).replace(/[^0-9.]/g, '')}` : ''}-gs${
                WEAR_BLEND.grassStampShow.toFixed(2)
            }-${useDetail ? groundDetailCacheKey(profile) : 'plain'}-fcg-slope${slopeEarth ? (earthOwn ? 'e' : 'es') : ''}${slopeRock ? 'r2' : ''}${slopeRock && slopeRockNormal ? `n${SLOPE_ROCK_NORMAL}` : ''}${detail ? '-zones7' : ''}${off.size ? `-bench-${[...off].sort().join('.')}` : ''}`;
    }

    /**
     * Benchmark only: the board ground rebuilt without some of its shader
     * features (and their textures), to measure what each costs. Returns how
     * to put the real material back.
     */
    benchGroundWithout(mesh: Mesh, features: readonly GroundBenchFeature[]): () => void {
        const args = this.groundShaderArgs;
        const real = mesh.material as MeshStandardMaterial;
        if (!args || !real?.isMeshStandardMaterial) return () => {};
        const off = new Set(features);
        const opts = { ...args.opts };
        // knocking out the variants (or the hex they need) would bring the photo accents back
        if (off.has('variants') || off.has('hex')) opts.photoGrass = null;
        if (off.has('variants')) opts.grassVariants = null;
        if (off.has('rock')) opts.slopeRock = opts.slopeRockNormal = null;
        if (off.has('rockNormal')) opts.slopeRockNormal = null;
        if (off.has('slopeEarth')) opts.slopeEarth = null;
        if (off.has('wear')) opts.sandMask = opts.baseSandMask = opts.bloodTintMask = null;
        const anisoTextures = off.has('aniso')
            ? [real.map, real.normalMap, opts.sand, opts.slopeEarth, opts.slopeRock, opts.slopeRockNormal, opts.grassVariants?.lush, opts.grassVariants?.dry, opts.grassVariants?.sparse].filter(
                  (t): t is import('three').Texture => !!t,
              )
            : [];
        const anisoWas = anisoTextures.map((t) => t.anisotropy);
        const setAniso = (values: number[]) =>
            anisoTextures.forEach((t, i) => {
                t.anisotropy = values[i]!;
                t.needsUpdate = true;
            });
        setAniso(anisoTextures.map(() => 1));
        const hazardTime = this.hazardTimeUniform;
        const snowCover = this.snowCoverUniform;
        const bench = real.clone();
        this.attachGroundShader(bench, args.macro, opts, off);
        this.groundShaderArgs = args;
        mesh.material = bench;
        return () => {
            mesh.material = real;
            bench.dispose();
            setAniso(anisoWas);
            this.hazardTimeUniform = hazardTime;
            this.snowCoverUniform = snowCover;
        };
    }

    /**
     * Softly fade all wear toward clean grass. `keep` is how much remains
     * (0.7 ≈ 30% fade). Call once per new round so scars heal over time.
     */
    fadeWear(keep = 0.7): void {
        const ctx = this.sandCtx;
        if (!ctx || !this.sandMask) return;
        const k = Math.min(1, Math.max(0, keep));
        const v = Math.round(k * 255);
        ctx.save();
        ctx.globalCompositeOperation = 'multiply';
        ctx.fillStyle = `rgb(${v},${v},${v})`;
        ctx.fillRect(0, 0, this.sandW, this.sandH);
        ctx.restore();
        this.sandMask.needsUpdate = true;
        const tint = this.bloodTintCtx;
        if (tint && this.bloodTintMask) {
            tint.save();
            tint.globalCompositeOperation = 'multiply';
            tint.fillStyle = `rgb(${v},${v},${v})`;
            tint.fillRect(0, 0, this.sandW, this.sandH);
            tint.restore();
            this.bloodTintMask.needsUpdate = true;
        }
        this.sandDirty = false;
        this.sandFlushAt = performance.now();
        this.fireScorchCells = null;
        this.acidStained.clear();
    }

    /** Wipe unit wear (new match). Base mud patches stay on their own layer. */
    clearSandWear(): void {
        const ctx = this.sandCtx;
        if (!ctx || !this.sandMask) return;
        ctx.fillStyle = '#000';
        ctx.fillRect(0, 0, this.sandW, this.sandH);
        this.sandMask.needsUpdate = true;
        const tint = this.bloodTintCtx;
        if (tint && this.bloodTintMask) {
            tint.fillStyle = '#000';
            tint.fillRect(0, 0, this.sandW, this.sandH);
            this.bloodTintMask.needsUpdate = true;
        }
        this.sandDirty = false;
        this.sandFlushAt = performance.now();
        this.fireScorchCells = null;
        this.acidStained.clear();
    }

    /** Radius for a pack courtyard stamp from its tile footprint. */
    packSandRadius(cols: number, rows: number): number {
        return Math.max(cols, rows) * CELL * 0.38;
    }

    /**
     * How hard a ground unit presses into the sand (1 ≈ archer/dwarf).
     * Uses `type.sandWeight` when set; otherwise derives from cost + bulk.
     */
    sandStampWeight(type: {
        sandWeight?: number;
        cost: number;
        collisionRadius: number;
        meshScale: number;
    }): number {
        if (type.sandWeight !== undefined) return type.sandWeight;
        const costW = type.cost / 100;
        const bulkW = (type.collisionRadius * type.meshScale) / 2.5;
        return Math.max(0.55, Math.min(4.5, 0.5 * costW + 0.5 * bulkW));
    }

    /**
     * Swaps the macro-only ground material for the detailed one once the
     * generated grass textures arrive: a high-frequency tiled albedo+normal
     * carries the blade detail, while the macro canvas (meadow drift,
     * dirt, flowers, sun wash, vignette, border) modulates it — divided by the
     * base tone so it acts as pure relative variation. Until then (or if the
     * files are missing) the ground keeps the plain macro look.
     */
    private async upgradeGroundMaterial(mesh: Mesh, macro: CanvasTexture, seed: number): Promise<void> {
        const grass = await loadGrassTextures();
        if (!grass?.albedo) return;
        const { albedo, normal } = grass;
        const profile = groundMaterialProfile();
        // Wear surface: HQ dirt on high/ultra, sand on lower tiers
        const wear = await loadWearGroundTextures();
        const sand = wear?.albedo ?? (await loadWorldTexture(sandAlbedoUrl()));
        // hillside dirt + cliff rock (Low keeps the slope tint only)
        const rockPack = profile.tier === 'low' ? null : await loadRockTextures();
        const grassVariants = await loadGrassVariantTextures();
        const slopeRock = rockPack?.albedo ?? null;
        const slopeRockNormal = slopeRock && profile.slopeRockNormal ? (rockPack?.normal ?? null) : null;
        if (slopeRockNormal) {
            slopeRockNormal.wrapS = slopeRockNormal.wrapT = RepeatWrapping;
            slopeRockNormal.anisotropy = profile.anisotropy;
        }
        if (slopeRock) {
            slopeRock.wrapS = slopeRock.wrapT = RepeatWrapping;
            slopeRock.colorSpace = SRGBColorSpace;
            slopeRock.anisotropy = profile.anisotropy;
        }
        const tileSize = profile.detailTile;
        const repeat = new Vector2(this.width / tileSize, this.height / tileSize);
        const tile = (t: typeof albedo) => {
            t.wrapS = t.wrapT = RepeatWrapping;
            t.repeat.copy(repeat);
            t.anisotropy = profile.anisotropy;
        };
        tile(albedo);
        // boot preload may already have set this; keep local path correct too
        albedo.colorSpace = SRGBColorSpace;
        if (normal) tile(normal);
        if (sand) {
            tile(sand);
            sand.colorSpace = SRGBColorSpace;
        }
        if (wear?.normal) tile(wear.normal);
        for (const v of grass.variants) tile(v);
        if (grassVariants) {
            for (const v of [grassVariants.lush, grassVariants.dry, grassVariants.sparse]) {
                tile(v);
                v.colorSpace = SRGBColorSpace;
            }
        }
        const wearOn = this.wearEnabled();
        const sandMask = sand && wearOn ? this.createSandMask(seed) : null;
        if (!sandMask) {
            this.sandMask = null;
            this.baseSandMask = null;
            this.sandCtx = null;
            this.bloodTintMask = null;
            this.bloodTintCtx = null;
            this.fireScorchCells = null;
        this.acidStained.clear();
            }
        const hazardMask = this.ensureHazardMask();

        const n = profile.normalScale;
        const material = new MeshStandardMaterial({
            map: albedo,
            normalMap: normal ?? undefined,
            normalScale: new Vector2(n, n),
            roughness: THEME.terrain.groundRoughness,
            metalness: 0,
        });
        // variants = grass photos; prefer photo-2 (dark seamless) in the blob mix
        const photoGrass =
            grass.variants[0] && grass.variants[2]
                ? ([grass.variants[0], grass.variants[2]] as const)
                : grass.variants[0] && grass.variants[1]
                  ? ([grass.variants[0], grass.variants[1]] as const)
                  : null;
        this.attachGroundShader(material, macro, {
            hazardMask,
            sand: sandMask ? sand : null,
            sandMask,
            baseSandMask: this.baseSandMask,
            bloodTintMask: this.bloodTintMask,
            photoGrass,
            detail: true,
            slopeEarth: profile.tier === 'low' ? null : sand,
            slopeRock,
            slopeRockNormal,
            grassVariants,
        });

        const previous = mesh.material as MeshStandardMaterial;
        mesh.material = material;
        previous.dispose(); // keeps `macro` alive — dispose() frees the program, not textures
    }

    /**
     * Battlefield ground drawn entirely in code: a well-kept lawn. Big soft
     * shapes carry the variation; fine detail stays low-contrast so unit
     * silhouettes read clearly against it.
     */
    private createGroundTexture(seed: number): CanvasTexture {
        const TEX_SCALE = 8; // texture pixels per world unit
        const w = this.width * TEX_SCALE;
        const h = this.height * TEX_SCALE;
        const rng = mulberry32(seed);

        const canvas = document.createElement('canvas');
        canvas.width = w;
        canvas.height = h;
        const ctx = canvas.getContext('2d')!;

        const t = THEME.terrain;
        ctx.fillStyle = t.base;
        ctx.fillRect(0, 0, w, h);

        const circle = (x: number, y: number, r: number) => {
            ctx.beginPath();
            ctx.arc(x, y, r, 0, Math.PI * 2);
        };

        // decoration counts scale with the field area
        const density = (this.width * this.height) / 9000;

        // very large soft meadow patches — low-frequency color drift
        for (let i = 0; i < 140 * density; i++) {
            const tone = t.meadow[Math.floor(rng() * t.meadow.length)]!;
            const r = 60 + rng() * 220;
            const cx = rng() * w;
            const cy = rng() * h;
            const grad = ctx.createRadialGradient(cx, cy, 0, cx, cy, r);
            grad.addColorStop(0, tone);
            grad.addColorStop(1, 'rgba(0,0,0,0)');
            ctx.globalAlpha = 0.08 + rng() * 0.1;
            ctx.fillStyle = grad;
            circle(cx, cy, r);
            ctx.fill();
        }

        // faint worn-earth patches — a lived-on field, kept very subtle
        for (let i = 0; i < 6 * density; i++) {
            const cx = rng() * w;
            const cy = rng() * h;
            const r = 24 + rng() * 60;
            const grad = ctx.createRadialGradient(cx, cy, 0, cx, cy, r);
            grad.addColorStop(0, t.dirt);
            grad.addColorStop(1, 'rgba(0,0,0,0)');
            ctx.globalAlpha = 0.16;
            ctx.fillStyle = grad;
            circle(cx, cy, r);
            ctx.fill();
        }

        // grass blades: short strokes instead of dot noise — dark first, bright on top
        const blades = (color: string, count: number, alpha: number) => {
            ctx.strokeStyle = color;
            ctx.globalAlpha = alpha;
            ctx.lineWidth = 1.4;
            ctx.beginPath();
            for (let i = 0; i < count; i++) {
                const x = rng() * w;
                const y = rng() * h;
                const len = 3 + rng() * 6;
                const lean = (rng() - 0.5) * 4;
                ctx.moveTo(x, y);
                ctx.lineTo(x + lean, y - len);
            }
            ctx.stroke();
        };
        blades(t.bladeDark, 700 * density, 0.14);
        blades(t.bladeBright, 900 * density, 0.16);

        // rare wildflowers, growing in small clusters
        for (let i = 0; i < 14 * density; i++) {
            const cx = rng() * w;
            const cy = rng() * h;
            const color = t.flowers[Math.floor(rng() * t.flowers.length)]!;
            const dots = 3 + Math.floor(rng() * 5);
            ctx.fillStyle = color;
            ctx.globalAlpha = 0.75;
            for (let d = 0; d < dots; d++) {
                circle(cx + (rng() - 0.5) * 30, cy + (rng() - 0.5) * 30, 1.2 + rng() * 1.2);
                ctx.fill();
            }
        }

        // warm sunny wash toward the far (enemy) edge
        const sunGrad = ctx.createLinearGradient(0, 0, 0, h);
        sunGrad.addColorStop(0, t.sunWashTop);
        sunGrad.addColorStop(1, t.sunWashBottom);
        ctx.globalAlpha = 1;
        ctx.fillStyle = sunGrad;
        ctx.fillRect(0, 0, w, h);

        // soft vignette — darker rim frames the battlefield
        const vin = ctx.createRadialGradient(w / 2, h / 2, Math.min(w, h) * 0.35, w / 2, h / 2, Math.hypot(w, h) * 0.55);
        vin.addColorStop(0, 'rgba(0,0,0,0)');
        vin.addColorStop(1, t.vignette);
        ctx.fillStyle = vin;
        ctx.fillRect(0, 0, w, h);

        // wash unique lawn paint out near the border so the field edge meets
        // the outer grass instead of a hard painted cut
        {
            const rim = 16 * TEX_SCALE;
            ctx.fillStyle = t.base;
            for (let i = 0; i < rim; i++) {
                ctx.globalAlpha = (1 - i / rim) * 0.7;
                ctx.fillRect(i, 0, 1, h);
                ctx.fillRect(w - 1 - i, 0, 1, h);
                ctx.fillRect(0, i, w, 1);
                ctx.fillRect(0, h - 1 - i, w, 1);
            }
            ctx.globalAlpha = 1;
        }

        const texture = new CanvasTexture(canvas);
        texture.colorSpace = SRGBColorSpace;
        texture.anisotropy = 8;
        return texture;
    }

    /**
     * The placement helper overlay: tile grid + deployment zone tints. Only
     * shown during the build phase — the war phase plays on clean terrain.
     * `lane` is the LOCAL seat's own half of the zone in team modes ('full'
     * for a solo seat) — when it isn't 'full', a divider marks where the
     * seat's own placeable half ends, since {@link laneOk} enforces this
     * strictly but nothing used to show it.
     */
    createOverlayMesh(lane: 'full' | 'left' | 'right' = 'full'): Mesh {
        const TEX_SCALE = 8;
        const w = this.width * TEX_SCALE;
        const h = this.height * TEX_SCALE;
        const cellPx = CELL * TEX_SCALE;

        const canvas = document.createElement('canvas');
        canvas.width = w;
        canvas.height = h;
        const ctx = canvas.getContext('2d')!;
        const t = THEME.terrain;

        // deployment zones: the ground this seat may place on shows plain, the rest
        // of the playable band is shaded. The flank strips beside the opponent's half
        // become placeable once unlocked; the zones grow into the middle strip once
        // that is unlocked. The outer rim stays clear so it reads as terrain.
        const rimPx = this.size.rimCells * cellPx;
        const zonePx = (this.size.zoneRows + (this.neutralUnlocked ? this.size.neutralRows / 2 : 0)) * cellPx;
        const flankPx = this.size.flankCols * cellPx;
        // texture top = far (-z) half; whose that is depends on ownAtFar
        const nearTint = this.ownAtFar ? teamColors.enemy.tint : teamColors.player.tint;
        const farTint = this.ownAtFar ? teamColors.player.tint : teamColors.enemy.tint;
        const midCol = Math.floor(this.cols / 2);
        const midX = midCol * cellPx;
        // which on-texture rect (top or bottom) is actually MY OWN zone
        const myZoneIsTop = this.ownAtFar;
        const mainLeft = rimPx + flankPx;
        const mainRight = w - rimPx - flankPx;
        const myY = myZoneIsTop ? rimPx : h - rimPx - zonePx;
        const enemyY = myZoneIsTop ? h - rimPx - zonePx : rimPx;
        const myTint = myZoneIsTop ? farTint : nearTint;
        const enemyTint = myZoneIsTop ? nearTint : farTint;

        // Where I may place: my main zone (in duo/2v2 only my own lane — laneOk
        // enforces that strictly) and, once unlocked, the flank strips beside the
        // OPPONENT's half (crossed rule; each at the map edge, so it's in one lane).
        const placeable: [number, number, number, number][] = [];
        if (lane === 'full') placeable.push([mainLeft, myY, mainRight - mainLeft, zonePx]);
        else if (lane === 'left') placeable.push([mainLeft, myY, midX - mainLeft, zonePx]);
        else placeable.push([midX, myY, mainRight - midX, zonePx]);
        if (this.flanksUnlocked) {
            if (lane !== 'right') placeable.push([rimPx, enemyY, flankPx, zonePx]);
            if (lane !== 'left') placeable.push([w - rimPx - flankPx, enemyY, flankPx, zonePx]);
        }

        // Everything on the board I can't place on is darkened (its own layer below,
        // faded by setDeployShade; the world beyond gets the same from the fog chunk)

        // outlines: my ground in my colour, my ally's lane faintly, the enemy zone faintly
        const outline = (x: number, y: number, zw: number, zh: number, tint: string, alpha: number, width: number) => {
            ctx.strokeStyle = `${tint} ${alpha})`;
            ctx.lineWidth = width;
            ctx.strokeRect(x + 1.5, y + 1.5, zw - 3, zh - 3);
        };
        for (const [x, y, zw, zh] of placeable) outline(x, y, zw, zh, myTint, 0.55, 3);
        if (lane === 'left') outline(midX, myY, mainRight - midX, zonePx, myTint, 0.22, 2);
        if (lane === 'right') outline(mainLeft, myY, midX - mainLeft, zonePx, myTint, 0.22, 2);
        outline(mainLeft, enemyY, mainRight - mainLeft, zonePx, enemyTint, 0.3, 2);

        // tile grid — playable band only; outer rim stays clear so it reads as terrain.
        // The always-on overlay draws only the grid's outer edge; the single-cell lines
        // are their own layer below, shown while a unit is selected (updateCellGrid).
        const rim = this.size.rimCells;
        // `placeableOnly`: clip to the ground this seat may place on (the cells
        // matter only there; the shaded rest stays clean)
        const cellLines = (c2d: CanvasRenderingContext2D, placeableOnly = false) => {
            c2d.save();
            if (placeableOnly) {
                c2d.beginPath();
                for (const [x, y, zw, zh] of placeable) c2d.rect(x, y, zw, zh);
                c2d.clip();
            }
            c2d.beginPath();
            for (let c = rim; c <= this.cols - rim; c++) {
                const x = c * cellPx;
                c2d.moveTo(x, rimPx);
                c2d.lineTo(x, h - rimPx);
            }
            for (let r = rim; r <= this.rows - rim; r++) {
                const y = r * cellPx;
                c2d.moveTo(rimPx, y);
                c2d.lineTo(w - rimPx, y);
            }
            c2d.stroke();
            c2d.restore();
        };
        ctx.strokeStyle = t.grid;
        ctx.lineWidth = 2;
        ctx.strokeRect(rimPx, rimPx, w - 2 * rimPx, h - 2 * rimPx);

        // the centre line and the lane divider, drawn on the base and again over the
        // cell layer, so the cell lines never cover them
        const markers = (c2d: CanvasRenderingContext2D) => {
            // center line through the middle strip
            c2d.strokeStyle = t.centerLine;
            c2d.lineWidth = 3;
            c2d.beginPath();
            c2d.moveTo(rimPx, h / 2);
            c2d.lineTo(w - rimPx, h / 2);
            c2d.stroke();

            // duo/2v2: a dashed line marking where MY OWN lane ends within my
            // own zone — laneOk enforces this strictly (a click past it is
            // rejected), so without this there's no visual cue at all for where
            // a seat may actually place
            if (lane !== 'full') {
                const myZoneTop = this.ownAtFar ? rimPx : h - rimPx - zonePx;
                const myZoneBottom = this.ownAtFar ? rimPx + zonePx : h - rimPx;
                c2d.save();
                c2d.strokeStyle = t.laneLine;
                c2d.lineWidth = 3;
                c2d.setLineDash([14, 10]);
                c2d.beginPath();
                c2d.moveTo(midX, myZoneTop);
                c2d.lineTo(midX, myZoneBottom);
                c2d.stroke();
                c2d.restore();
            }
        };
        markers(ctx);

        const texture = new CanvasTexture(canvas);
        texture.colorSpace = SRGBColorSpace;
        texture.anisotropy = 8;

        // follows the ground relief so grid lines hug the terrain
        const geometry = new PlaneGeometry(this.width, this.height, this.cols * 2, this.rows * 2);
        geometry.rotateX(-Math.PI / 2);
        this.applyRelief(geometry);
        const mesh = new Mesh(
            geometry,
            new MeshBasicMaterial({ map: texture, transparent: true, depthWrite: false }),
        );
        mesh.position.y = 0.02;

        // The shade over ground this seat can't place on, the outer rim included:
        // under the outlines, faded in only while this seat is deploying.
        const shade = document.createElement('canvas');
        shade.width = w;
        shade.height = h;
        const sctx = shade.getContext('2d')!;
        sctx.fillStyle = PLACE_BLOCKED_SHADE;
        sctx.fillRect(0, 0, w, h);
        for (const [x, y, zw, zh] of placeable) sctx.clearRect(x, y, zw, zh);
        const shadeTex = new CanvasTexture(shade);
        shadeTex.colorSpace = SRGBColorSpace;
        shadeTex.anisotropy = 8;
        const shadeMat = new MeshBasicMaterial({ map: shadeTex, transparent: true, depthWrite: false, opacity: 0 });
        const shadeMesh = new Mesh(geometry, shadeMat);
        // before the base overlay's outlines (same plane, so order decides)
        shadeMesh.renderOrder = -1;
        mesh.add(shadeMesh);
        this.overlayShade = shadeMat;
        this.applyOverlayShade();

        // The single-cell lines, their own layer (over the base, sharing its geometry so
        // they follow the relief), with the centre / lane markers repeated on top.
        const cells = document.createElement('canvas');
        cells.width = w;
        cells.height = h;
        const cctx = cells.getContext('2d')!;
        cctx.strokeStyle = t.grid;
        cctx.lineWidth = 2;
        cellLines(cctx, true);
        markers(cctx);
        const cellTex = new CanvasTexture(cells);
        cellTex.colorSpace = SRGBColorSpace;
        cellTex.anisotropy = 8;
        const cellMat = new MeshBasicMaterial({ map: cellTex, transparent: true, depthWrite: false, opacity: 0 });
        this.attachCellRipple(cellMat);
        const cellMesh = new Mesh(geometry, cellMat);
        cellMesh.renderOrder = 1;
        mesh.add(cellMesh);
        this.overlayCellGrid = cellMat;

        // The single-cell lines are white on purpose — on lawn. On snow they vanish, so a dark
        // twin of just those lines sits over them, fading in with the snow (and out again),
        // sharing the overlay's geometry so it follows the relief. Nothing else changes colour.
        const dark = document.createElement('canvas');
        dark.width = w;
        dark.height = h;
        const dctx = dark.getContext('2d')!;
        dctx.strokeStyle = t.gridSnow;
        dctx.lineWidth = 2;
        cellLines(dctx, true);
        const darkTex = new CanvasTexture(dark);
        darkTex.colorSpace = SRGBColorSpace;
        darkTex.anisotropy = 8;
        const darkMat = new MeshBasicMaterial({ map: darkTex, transparent: true, depthWrite: false, opacity: 0 });
        this.attachCellRipple(darkMat);
        const darkMesh = new Mesh(geometry, darkMat);
        darkMesh.renderOrder = 2;
        mesh.add(darkMesh);
        this.overlayDarkGrid = darkMat;

        // and the always-on outer edge's dark twin (snow only)
        const edgeCanvas = document.createElement('canvas');
        edgeCanvas.width = w;
        edgeCanvas.height = h;
        const ectx = edgeCanvas.getContext('2d')!;
        ectx.strokeStyle = t.gridSnow;
        ectx.lineWidth = 2;
        ectx.strokeRect(rimPx, rimPx, w - 2 * rimPx, h - 2 * rimPx);
        const edgeTex = new CanvasTexture(edgeCanvas);
        edgeTex.colorSpace = SRGBColorSpace;
        edgeTex.anisotropy = 8;
        const edgeMat = new MeshBasicMaterial({ map: edgeTex, transparent: true, depthWrite: false, opacity: 0 });
        const edgeMesh = new Mesh(geometry, edgeMat);
        edgeMesh.renderOrder = 2;
        mesh.add(edgeMesh);
        this.overlayDarkEdge = edgeMat;

        // the tiles other units stand on (setOccupiedCells): one texel per tile, crisp edges,
        // under the cell lines so they still frame each tile
        if (!this.occupiedTex) {
            this.occupiedTex = new DataTexture(new Uint8Array(this.cols * this.rows * 4), this.cols, this.rows);
            this.occupiedTex.magFilter = NearestFilter;
            this.occupiedTex.minFilter = NearestFilter;
            this.occupiedTex.colorSpace = SRGBColorSpace;
            this.occupiedTex.needsUpdate = true;
        }
        const occMat = new MeshBasicMaterial({ map: this.occupiedTex, transparent: true, depthWrite: false, opacity: 0 });
        const occMesh = new Mesh(geometry, occMat);
        occMesh.renderOrder = 0;
        mesh.add(occMesh);
        this.overlayOccupied = occMat;
        this.syncDarkGrid();
        return mesh;
    }
}
