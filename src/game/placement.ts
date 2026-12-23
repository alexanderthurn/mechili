import {
    BoxGeometry,
    BufferAttribute,
    BufferGeometry,
    CanvasTexture,
    Color,
    ConeGeometry,
    DoubleSide,
    Group,
    Mesh,
    MeshBasicMaterial,
    Vector2,
    PlaneGeometry,
    RingGeometry,
    Sprite,
    SpriteMaterial,
    SRGBColorSpace,
    Vector3,
    type Scene,
} from 'three';
import { carriedLadderSize, showCarriedLadder } from './crossingMesh';
import type { CameraRig } from '../engine/cameraRig';
import { THEME } from '../theme';
import type { Action, UnitTurn } from './actions';
import { altLoadTechOf, getUnitVisualHeight } from './unitModels';
import { ESCORT_COLOR, ESCORT_COLOR_BRIGHT, ESCORT_PULSE_RATE, escortHosts, escortRadius } from './escort';
import { setInstancedSkinAlt, setInstancedSkinEmber } from './instancedSkin';
import { inMoat, moatRects, moatSite, type MoatSite } from './moat';
import { inWater } from './water';
import { WallGapZones, type WallRun } from './wallGapZones';
import { t } from '../i18n';
import { CELL, cellKey, groundHeightAt, worldHeightAt, type BattleMap, type Cell } from './map';
import type { Economy } from './settings';
import {
    TargetPreviewVisuals,
} from './targetPreviewVisuals';
import { drapeDiskGeometry, drapeRectGeometry, setDrapedMeshPosition, DRAPE_RENDER_ORDER } from './groundMarkers';
import { hasAbility, isFixture, nextWallTurn, STRONGHOLD_ARCHER_FOV_HALF, syncBattleTint, Unit, type BattleTeam, type GridExtent, type Team, type UnitType } from './units';
import { classicSeats, isSecondarySeat, primarySeatOf, seatLane, type SeatDef, type SeatId } from './seats';
import { forEachPickSphere, rayMeshT, raySphereT } from './pick';
import { drawIcon, moneyHtml } from '../ui/iconAtlas';
import { colorForUnit, levelTintCss } from './colors';
import { elementalLevel } from './runeMix';

/** horde unit ids start here — far above anything the parity counters reach */
const HORDE_ID_BASE = 1_000_000;
import { getUnitInstanceRenderer } from './unitInstances';
import { snapWallAnchor, openWallEnds, wallEnds, WallSnapMarkers, WALL_PLACEMENT, type PlacedWall } from './wallSnap';
import {
    extendWallLine,
    flippedFor,
    sameTile,
    sideOfWall,
    stepToward,
    WALL_DRAW,
    wallLinePieces,
    wallLineSide,
    wallYaw,
    type TilePoint,
    type WallLinePiece,
} from './wallDraw';
import { poseWallTip, WALL_SKETCH, WallArrows } from './wallTip';
import type { TypeRegistry } from './content/typeRegistry';

/** frozen enemy intel captured at deployment-phase start */
interface IntelEntry {
    unitId: number;
    typeId: string;
    team: BattleTeam;
    /** which seat owns this pack — needed to resolve per-seat spectator live vision (see isFoggedSnapshot) */
    seat: SeatId;
    cell: Cell;
    rotated: boolean;
    /** a wall turned the other way round */
    flipped: boolean;
    facing: number;
    world: Vector3;
    level: number;
    xp: number;
    /** pack was ready to buy a level at snapshot time (stale upgrade arrow) */
    upgradeReady: boolean;
    items: string[];
}

const VALID_COLOR = THEME.valid;
/**
 * Depth bias for plates drawn onto the ground: pulled toward the camera, more where the ground
 * is steep to the view (factor), so they win against the ground they lie in at any distance.
 */
const GROUND_DECAL_OFFSET = { polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -4 } as const;
const INVALID_COLOR = THEME.invalid;
const SELECT_COLOR = THEME.select;
/** gold tint for the special-ability aura ring (Golden Aura) */
const AURA_RING_COLOR = 0xffcb2e;
/** the escort circle's pale peak (it blinks with its packs, escort.ts) */
const _escortBright = new Color(ESCORT_COLOR_BRIGHT);
/** red-orange for the inner min-range (dead zone) ring — can't shoot inside */
const MIN_RANGE_COLOR = 0xff6a44;
/** two golds the aura ring shimmers between while pulsing */
const AURA_GOLD_DEEP = new Color(0xf0a808);
const AURA_GOLD_BRIGHT = new Color(0xfff0a8);
const _auraCol = new Color();
/** how far packs lift off the ground while being moved (carried) */
const SELECT_LIFT = 2.8;
/** scratch for visibleMemberWorldPositions (non-fogged view center) */
const _blobCenter = new Vector3();
/** green tint for movable packs that are not currently selected */
const MOVABLE_PLATE_OPACITY = 0.52;
/**
 * How strong a plate's frame is (times SELECT_PLATE.fill): a step up for each
 * kind of attention — a movable pack at rest, the one under the mouse, the
 * selected one (which also waves).
 */
const PLATE_IDLE = 0.75;
const PLATE_HOVER = 1.15;
const PLATE_SELECTED = 1.6;
/** the frame under a unit at rest that has no plate of its own (a fixed wall, an enemy), while hovered */
const HOVER_HINT_OPACITY = 0.32;

/** sets a frame plate's strength (placeFootprintPlate applies it) */
function setPlateStrength(material: MeshBasicMaterial, opacity: number): void {
    const framed = material.userData.selectPlate as SelectPlateUniforms | undefined;
    if (framed) framed.opacity = opacity;
}

/**
 * The selection / hover / carry plate: a soft frame on the ground instead of a flat
 * tile — a bright rim, a faint fill that brightens toward it, and a wave running out
 * from the middle to the rim. Tweak live (hard refresh); sizes in world units:
 * - radius: corner rounding (0 = square corners)
 * - rim: width of the rim (the owner's colour); rimGlow: how much it whitens
 * - fill / edgeFill: fill opacity in the middle / just inside the rim
 * - waveEvery: seconds between waves; wave: its strength (0 = none); waveWidth
 */
const SELECT_PLATE = {
    radius: 0,
    // 0 = no rim: the plates are plain coloured ground
    rim: 0,
    // mixed in linear space, so even a little whitens a team colour a lot (0.45 read as white)
    rimGlow: 0,
    fill: 0.55,
    edgeFill: 0.55,
    waveEvery: 1.5,
    wave: 0.5,
    waveWidth: 0.35,
} as const;

interface SelectPlateUniforms {
    time: { value: number };
    size: { value: Vector2 };
    /** the rim: the owner's colour (placeFootprintPlate's `owner`) */
    rim: { value: Color };
    /** the material's opacity (scales fill, rim and wave) */
    opacity: number;
    /** 0..1 the wave (placeFootprintPlate: only under packs that can be moved) */
    wave: { value: number };
    /** never waves (the unselected movable plates) */
    still: boolean;
    /** a rim of its own colour (attachSelectPlateShader's `edge`): the owner's colour leaves it alone */
    fixedRim: boolean;
}

/**
 * The idle plate under a movable pack: a thin dark green edge around the light
 * fill, so it stands out on any ground — on snow and sand the fill alone pales away.
 */
const IDLE_PLATE_EDGE = { width: 0.16, color: 0x0a5a24 } as const;

/**
 * The frame look for a plate material (see SELECT_PLATE). placeFootprintPlate
 * drives it (time, footprint size) for every material that has it.
 */
function attachSelectPlateShader(
    material: MeshBasicMaterial,
    opts: {
        still?: boolean;
        opacity?: number;
        /** a rim of this width and colour instead of the plate look's (none) — see IDLE_PLATE_EDGE */
        edge?: { width: number; color: number };
    } = {},
): void {
    const { still = false, opacity = 1, edge } = opts;
    const uniforms: SelectPlateUniforms = {
        time: { value: 0 },
        size: { value: new Vector2(1, 1) },
        rim: { value: new Color(edge?.color ?? 0) },
        opacity,
        wave: { value: 0 },
        still,
        fixedRim: !!edge,
    };
    material.userData.selectPlate = uniforms;
    // the edge replaces the rim's width and keeps its colour unwhitened
    const p = edge ? { ...SELECT_PLATE, rim: edge.width, rimGlow: 0 } : SELECT_PLATE;
    const f = (v: number) => v.toFixed(3);
    material.defines = { ...material.defines, USE_UV: '' };
    material.onBeforeCompile = (shader) => {
        shader.uniforms.uPlateTime = uniforms.time;
        shader.uniforms.uPlateSize = uniforms.size;
        shader.uniforms.uPlateRim = uniforms.rim;
        shader.uniforms.uPlateWave = uniforms.wave;
        shader.fragmentShader =
            'uniform float uPlateTime;\nuniform vec2 uPlateSize;\nuniform vec3 uPlateRim;\nuniform float uPlateWave;\n' +
            shader.fragmentShader.replace(
                '#include <alphamap_fragment>',
                `#include <alphamap_fragment>
	// rounded-box distance to the plate's edge, in world units (negative inside)
	vec2 plHalf = uPlateSize * 0.5;
	float plR = min( ${f(p.radius)}, min( plHalf.x, plHalf.y ) * 0.9 );
	vec2 plQ = abs( ( vUv - 0.5 ) * uPlateSize ) - ( plHalf - plR );
	float plD = length( max( plQ, 0.0 ) ) + min( max( plQ.x, plQ.y ), 0.0 ) - plR;
	float plAa = fwidth( plD ) + 1e-4;
	float plInside = 1.0 - smoothstep( -plAa, 0.0, plD );
	float plDepth = min( plHalf.x, plHalf.y );
	float plRim = ${p.rim > 0 ? `smoothstep( -${f(p.rim)} - plAa, -${f(p.rim)}, plD ) * plInside` : '0.0'};
	float plFill = mix( ${f(p.fill)}, ${f(p.edgeFill)}, smoothstep( -plDepth, 0.0, plD ) ) * plInside;
	// a wave from the middle out to the rim, fading as it goes
	float plT = fract( uPlateTime / ${f(p.waveEvery)} );
	float plAt = mix( -plDepth, -${f(p.rim)}, plT );
	float plWave = exp( -pow( ( plD - plAt ) / ${f(p.waveWidth)}, 2.0 ) ) * ( 1.0 - plT ) * plInside * uPlateWave * ${f(still ? 0 : p.wave)};
	// the fill keeps its colour (valid / invalid), the rim is the owner's
	vec3 plRimCol = mix( uPlateRim, vec3( 1.0 ), ${f(p.rimGlow)} );
	diffuseColor.rgb = mix( diffuseColor.rgb, vec3( 1.0 ), plWave * 0.3 );
	diffuseColor.rgb = mix( diffuseColor.rgb, plRimCol, plRim );
	diffuseColor.a *= clamp( max( plFill, plRim ) + plWave, 0.0, 1.0 );`,
            );
    };
    material.customProgramCacheKey = () => `select-plate-${still ? 'still-' : ''}${Object.values(p).join('-')}`;
}
/** world size of status-strip item/tech sprites (full height; center sits mid-sprite) */
const STATUS_BADGE_SIZE = 2.2;
/** gap between mesh top and the bottom of the status badge */
const STATUS_BADGE_CLEARANCE = 0.35;

/**
 * The attack-range ring visual, shared by deployment selection and the
 * battle-phase mech selection. Unit scale = range in world units.
 */
const _terrainHit = new Vector3();

/**
 * Screen point → board ground, following the relief. The flat y = 0 plane the
 * camera rig uses misses by whole tiles once units stand on hills: the plate a
 * player clicks is drawn on the raised ground, the ray crosses y = 0 well
 * behind it. Solved in a few steps, since the height depends on the hit point.
 */
export function screenToTerrain(
    rig: CameraRig,
    x: number,
    y: number,
    viewW: number,
    viewH: number,
): Vector3 | null {
    const ray = rig.setPickRay(x, y, viewW, viewH).ray;
    if (Math.abs(ray.direction.y) < 1e-6) return null;
    let t = -ray.origin.y / ray.direction.y;
    if (t < 0) return null;
    for (let i = 0; i < 4; i++) {
        _terrainHit.copy(ray.direction).multiplyScalar(t).add(ray.origin);
        const next = (groundHeightAt(_terrainHit.x, _terrainHit.z) - ray.origin.y) / ray.direction.y;
        if (!Number.isFinite(next) || next < 0) break;
        const done = Math.abs(next - t) < 1e-3;
        t = next;
        if (done) break;
    }
    return _terrainHit.copy(ray.direction).multiplyScalar(t).add(ray.origin).clone();
}

export function createRangeRing(scene: Scene): Mesh {
    const ringGeo = new RingGeometry(0.985, 1, 96);
    ringGeo.rotateX(-Math.PI / 2);
    const mesh = new Mesh(
        ringGeo,
        new MeshBasicMaterial({
            color: VALID_COLOR,
            transparent: true,
            opacity: 0.4,
            side: DoubleSide,
            depthWrite: false,
        }),
    );
    mesh.frustumCulled = false; // draped vertices outgrow the static bounding sphere
    mesh.visible = false;
    scene.add(mesh);
    return mesh;
}

/** arc resolution of the field-of-fire band */
const FOV_SEGMENTS = 64;
/** matches RingGeometry(0.985, 1) — the same hairline the range ring uses */
const FOV_INNER = 0.985;
/** world width of the two spokes closing the arc back to the archer */
const FOV_SPOKE_W = 0.6;
/**
 * Samples along each spoke. A spoke is as long as the range is wide, so two
 * end points would span it as one flat chord straight through whatever relief
 * lies between — the same reason the arc is not two points either.
 */
const FOV_SPOKE_SEGMENTS = 24;
const FOV_ARC_VERTS = (FOV_SEGMENTS + 1) * 2;
const FOV_SPOKE_VERTS = (FOV_SPOKE_SEGMENTS + 1) * 2;

/**
 * The covered sector for a pack that can only shoot through part of the circle
 * — a Stronghold archer, whose own keep fills the rest. Deliberately the SAME
 * hairline the range ring is: it is the same piece of information and should
 * not look like a different feature. Two spokes run from the arc's ends back
 * to him, so the shape closes and the dead wedge is a wedge rather than a gap
 * someone forgot to draw.
 */
export function createFovWedge(scene: Scene): Mesh {
    const geo = new BufferGeometry();
    geo.setAttribute(
        'position',
        new BufferAttribute(new Float32Array((FOV_ARC_VERTS + FOV_SPOKE_VERTS * 2) * 3), 3),
    );
    const idx: number[] = [];
    for (let i = 0; i < FOV_SEGMENTS; i++) {
        const a = i * 2;
        idx.push(a, a + 1, a + 2, a + 1, a + 3, a + 2);
    }
    for (let spoke = 0; spoke < 2; spoke++) {
        const base = FOV_ARC_VERTS + spoke * FOV_SPOKE_VERTS;
        for (let i = 0; i < FOV_SPOKE_SEGMENTS; i++) {
            const b = base + i * 2;
            idx.push(b, b + 1, b + 2, b + 1, b + 3, b + 2);
        }
    }
    geo.setIndex(idx);
    const mesh = new Mesh(
        geo,
        new MeshBasicMaterial({
            color: VALID_COLOR,
            transparent: true,
            opacity: 0.4,
            side: DoubleSide,
            depthWrite: false,
        }),
    );
    mesh.frustumCulled = false;
    mesh.visible = false;
    scene.add(mesh);
    return mesh;
}

/**
 * Rebuild the band over `yaw` ± `half`. Unit-radius vertices scaled like the
 * ring, with Y draped in world units (scale.y stays 1), so it hugs the relief
 * exactly the way {@link placeRangeRing} does.
 *
 * Heights come from worldHeightAt, not the board-only groundHeightAt the ring
 * uses: a Stronghold archer stands at the board's edge and most of his arc falls
 * on the OUTER terrain, where the board-only sample reports flat and the band
 * would cut through the hills it is drawn over.
 */
export function placeFovWedge(
    mesh: Mesh,
    x: number,
    z: number,
    radius: RangeShape,
    yaw: number,
    half: number,
): void {
    const anchorY = worldHeightAt(x, z);
    const pos = mesh.geometry.attributes.position as BufferAttribute;
    const reach = typeof radius === 'number' ? () => radius : radius;
    // local (world-sized) offsets from the archer; the mesh stays unscaled
    const put = (i: number, lx: number, lz: number): void => {
        pos.setXYZ(i, lx, worldHeightAt(x + lx, z + lz) - anchorY, lz);
    };

    for (let i = 0; i <= FOV_SEGMENTS; i++) {
        // matches fovYaw's own convention, detAtan2(dx, dz)
        const a = yaw - half + (i / FOV_SEGMENTS) * half * 2;
        const sx = Math.sin(a);
        const sz = Math.cos(a);
        const r = reach(sx, sz);
        put(i * 2, sx * FOV_INNER * r, sz * FOV_INNER * r);
        put(i * 2 + 1, sx * r, sz * r);
    }

    // the two spokes home to the archer, so the sector reads as a sector —
    // walked in steps like the arc so they follow the ground on the way out
    const hw = FOV_SPOKE_W / 2;
    for (let spoke = 0; spoke < 2; spoke++) {
        const a = spoke === 0 ? yaw - half : yaw + half;
        const sx = Math.sin(a);
        const sz = Math.cos(a);
        const len = reach(sx, sz);
        const px = Math.cos(a) * hw;
        const pz = -Math.sin(a) * hw;
        const base = FOV_ARC_VERTS + spoke * FOV_SPOKE_VERTS;
        for (let i = 0; i <= FOV_SPOKE_SEGMENTS; i++) {
            const r = (i / FOV_SPOKE_SEGMENTS) * len;
            put(base + i * 2, sx * r - px, sz * r - pz);
            put(base + i * 2 + 1, sx * r + px, sz * r + pz);
        }
    }

    pos.needsUpdate = true;
    mesh.position.set(x, 0.12 + anchorY, z);
    mesh.scale.set(1, 1, 1);
    mesh.renderOrder = 10;
    mesh.visible = true;
}

/**
 * A range: one radius, or the reach toward each direction (unit dirX, dirZ) —
 * a shooter on a hill reaches further down onto low ground than up a slope.
 */
export type RangeShape = number | ((dirX: number, dirZ: number) => number);

/**
 * Position + size a range ring, draping its band over the ground relief so
 * it hugs the terrain (and units occlude it) instead of floating. With a
 * per-direction {@link RangeShape} the ring bulges toward lower ground.
 */
export function placeRangeRing(mesh: Mesh, x: number, z: number, radius: RangeShape): void {
    const anchorY = groundHeightAt(x, z);
    const geo = mesh.geometry;
    const pos = geo.attributes.position!;
    // the ring's unit-circle layout, kept aside: vertices are rewritten in world size below
    let unit = geo.userData.unitXZ as Float32Array | undefined;
    if (!unit) {
        unit = new Float32Array(pos.count * 2);
        for (let i = 0; i < pos.count; i++) {
            unit[i * 2] = pos.getX(i);
            unit[i * 2 + 1] = pos.getZ(i);
        }
        geo.userData.unitXZ = unit;
    }
    let haveLast = false;
    let lastDx = 0;
    let lastDz = 0;
    let lastR = typeof radius === 'number' ? radius : 0;
    for (let i = 0; i < pos.count; i++) {
        const ux = unit[i * 2]!;
        const uz = unit[i * 2 + 1]!;
        let r = lastR;
        if (typeof radius !== 'number') {
            const len = Math.hypot(ux, uz) || 1;
            const dx = ux / len;
            const dz = uz / len;
            // inner and outer band vertices share a direction — solve it once
            if (!haveLast || Math.abs(dx - lastDx) > 1e-6 || Math.abs(dz - lastDz) > 1e-6) {
                lastR = radius(dx, dz);
                lastDx = dx;
                lastDz = dz;
                haveLast = true;
            }
            r = lastR;
        }
        const lx = ux * r;
        const lz = uz * r;
        pos.setXYZ(i, lx, groundHeightAt(x + lx, z + lz) - anchorY, lz);
    }
    pos.needsUpdate = true;
    mesh.position.set(x, 0.12 + anchorY, z);
    mesh.scale.set(1, 1, 1);
    mesh.renderOrder = 10;
    mesh.visible = true;
}

/**
 * Animate an aura ring: pulse its opacity and shimmer between a deep and a
 * bright gold so it reads as a living magic circle. Call each frame while the
 * ring is visible. `timeMs` = performance.now().
 */
export function pulseAuraRing(mesh: Mesh, timeMs: number): void {
    const mat = mesh.material as MeshBasicMaterial;
    const pulse = 0.5 + 0.5 * Math.sin(timeMs * 0.005);
    mat.opacity = 0.5 + pulse * 0.45; // 0.5 .. 0.95
    _auraCol.copy(AURA_GOLD_DEEP).lerp(AURA_GOLD_BRIGHT, pulse);
    mat.color.copy(_auraCol);
}

/**
 * Walls stay one line off the frontline and off the column beside a flank strip. Off for now
 * (an experiment): a wall may stand anywhere in its side's own zone, never in the flank strips.
 */
const WALLS_KEEP_A_LINE: boolean = false;

/**
 * Deployment-phase interaction: buying drops a pack at the first free spot
 * near the center of the player zone; the player selects packs (left click)
 * and moves the ones bought THIS round by clicking a destination. A left
 * DRAG on the ground rubber-bands a rectangle that selects every movable
 * pack inside it — the group then rides the cursor as a rigid formation and
 * a click drops all of it (all packs must fit, or nothing moves), even when
 * the box only caught one pack. Right click (handled by the camera controls)
 * deselects via {@link deselect}.
 */
export class PlacementController {
    /** false during the battle phase: no hover, no placing, no moving */
    enabled = true;
    /**
     * true while a build phase runs: enemy intel is frozen to the phase-start
     * snapshot until the local player locks in or the battle starts.
     */
    hiddenPlacements = false;
    /**
     * Whether local repositioning is currently allowed.
     * Used to hide movable plates / “you can move me” hints after the player
     * clicks End Deployment (even though the board stays interactive for
     * inspection).
     */
    repositioningEnabled = true;
    /** when true, enemy packs render at {@link intelSnapshot} poses instead of live */
    private intelFog = false;
    /**
     * `null` (default): real-player fog rules — my own side (`'player'`) is
     * never fogged, only `'enemy'` is, exactly as before.
     * A Set (even empty): spectator mode — NEITHER team is "mine", so both
     * are fogged symmetrically the same way `'enemy'` used to be alone,
     * except any seat in this set (an active live-vision grant) is exempt.
     * Set by Game whenever this match's spectator vision state changes (see
     * Game.syncSpectatorVision) — always non-null while watching, even when
     * empty (battle-vision-only, no live grants yet).
     */
    spectatorLiveSeats: ReadonlySet<SeatId> | null = null;
    /** unit poses at deployment-phase start — the opponent's stale intel view */
    private readonly intelSnapshot = new Map<number, IntelEntry>();
    /** sold snapshotted enemy packs kept visible at their intel pose */
    private readonly intelGhosts = new Map<number, Unit>();
    /** the running round; units deployed in earlier rounds are locked in place */
    currentRound = 0;
    selectedUnit: Unit | null = null;
    /** the scenario editor's own deployment: every pack may be repositioned (see canReposition) */
    editorSandbox = false;
    /** effective attack range of a pack (tech-resolved), for the range circle */
    /** a selected pack's attack range drawn around (x, z) — a number, or the reach per direction on relief */
    rangeOf: ((unit: Unit, x: number, z: number) => RangeShape) | null = null;
    /** min engagement range (dead zone) of a pack, or 0 — drives the inner ring */
    minRangeOf: ((unit: Unit) => number) | null = null;
    /**
     * Radius of a pack's special-ability aura (e.g. ballista Golden Aura),
     * or null when the pack has no such skill. Drives the gold aura ring.
     */
    auraRangeOf: ((unit: Unit) => number | null) | null = null;
    /**
     * every user commit (move, group move, rotate) leaves as an action here —
     * the controller itself never mutates the board directly
     */
    dispatch: ((action: Action) => boolean) | null = null;
    /** whether the player could buy another of this extra right now (a placed wall keeps the next on the cursor) */
    canBuyAnother: ((type: UnitType) => boolean) | null = null;
    /** how many more of this extra the player could buy right now (a drawn line of walls builds no more) */
    buyableCount: ((type: UnitType) => number) | null = null;
    /** an extra's own limit a round: bought so far, and the most (null: none) */
    roundLimit: ((type: UnitType) => { used: number; max: number } | null) | null = null;
    /** several actions from one gesture, undone together; returns how many went through */
    dispatchBatch: ((actions: readonly Action[]) => number) | null = null;
    /** set by the game: which packs can buy their next level right now */
    levelReady: ((unit: Unit) => boolean) | null = null;
    /** set by the game: whether a pack should keep a stale upgrade arrow in the intel snapshot */
    upgradeReadyAtCapture: ((unit: Unit) => boolean) | null = null;
    /**
     * set by the game: atlas icon ids for techs this pack's seat owns on this
     * type — empty when none; shown on every visible pack (including enemies)
     */
    ownedTechIcons: ((unit: Unit) => string[]) | null = null;
    /**
     * Stronghold forge strip — oven rune atlas ids + predicted product icon.
     * `productItemId` (when set) drives the level border/chip on the world badge.
     * Null / empty = no forge strip for this unit.
     */
    forgeStatusIcons: ((
        unit: Unit,
    ) => {
        runes: string[];
        spellIcon: string | null;
        /** several spell icons (the Stronghold's charging spells) — shown instead of `spellIcon` */
        spellIcons?: string[];
        productItemId?: string | null;
    } | null) | null = null;
    /**
     * Forge strip stays on during battle; cinema (Shift+C) turns this off so
     * the oven icons leave the world shot.
     */
    forgeStatusVisible = true;
    /** fires on every click that lands on a unit (used for item application).
     *  `previous` is the selection before this click (null if none). */
    onSelect: ((unit: Unit, previous: Unit | null) => void) | null = null;
    /**
     * When set (armed inventory item), hover paints a valid-drop plate over
     * packs this returns true for. Null / false = no drop highlight.
     */
    itemDropValid: ((unit: Unit) => boolean) | null = null;
    /**
     * Armed rune: icon strip over valid targets — item ids for filled slots,
     * `null` = empty slot (green drop ring). Overrides the normal status strip.
     */
    itemDropStripIcons: ((unit: Unit) => readonly (string | null)[] | null) | null = null;
    /**
     * An armed own-unit tactic (Field Lesson / Move Pack / Buyback) asking
     * "would this pack be a legal target?". Drives the same green hover plate
     * as a rune drop, but is NOT an item drop — it must not set
     * {@link itemDropHovering}, which feeds the HUD's rune-ghost state.
     */
    tacticTargetValid: ((unit: Unit) => boolean) | null = null;
    /** true this frame while the item cursor is over a pack that can take it */
    itemDropHovering = false;
    /** true when {@link itemDropHovering} is over the Stronghold forge */
    itemDropOnForge = false;
    /** when set, left clicks are offered here first; return true to swallow */
    groundClickInterceptor: ((x: number, y: number) => boolean) | null = null;
    /** blocks normal placement interaction (tactic placement mode) */
    inputLocked = false;
    /**
     * The scenario editor owns left clicks and drags: no selecting, carrying
     * or rubber-banding here — selection markers still draw for whatever it
     * selects through {@link selectUnit}.
     */
    externalInput = false;
    /** the editor's footprint under the cursor (place / drag target), green when it fits */
    editorPlate: { type: UnitType; anchor: Cell; rotated: boolean; valid: boolean } | null = null;

    /**
     * per-team id counters: a side's ids depend only on its OWN spawn
     * sequence, so peers applying each other's actions in any interleaving
     * still agree (player ids even, enemy ids odd)
     */
    /**
     * Per-SEAT spawn counters (index = SeatId), lazily grown. Per-seat, not
     * per-team: two seats sharing a side must never share a counter — a
     * teammate's own actions are always locally sequential, so a per-seat
     * counter is safe even once those seats are on different network
     * clients (arrival order between DIFFERENT seats may vary; order
     * WITHIN one seat's own stream never does).
     */
    private readonly nextUnitId: number[] = [];
    private nextHordeId = 0;
    /** the match roster — drives default seats and (duo modes) lane splits */
    roster: SeatDef[] = classicSeats('You', 'Enemy');
    /** the local human's seat — the placement/preview UI acts for this seat */
    localSeat: SeatId = 0;
    private readonly units: Unit[] = [];
    private readonly occupied = new Map<string, Unit>();
    private readonly hoverMesh: Mesh;
    private readonly hoverMaterial: MeshBasicMaterial;
    /** the faint frame under the unit the mouse is over */
    private readonly hoverHintMesh: Mesh;
    /** the unit under the mouse (paintHoverHint, last frame) */
    private hoveredUnit: Unit | null = null;
    private readonly selectMesh: Mesh;
    private readonly rangeMesh: Mesh;
    /** open wall ends / the carried wall's tower tiles while a wall rides the cursor */
    private readonly wallMarkers: WallSnapMarkers;
    /** the open end the carried wall snapped onto this frame / last frame (the click plays on a change) */
    private lastWallSnap: string | null = null;
    private prevWallSnap: string | null = null;
    /** a carried wall just snapped onto an open end (game plays the click) */
    onWallSnap?: () => void;
    private readonly fovMesh: Mesh;
    /** inner ring showing a ranged pack's min range (dead zone) */
    private readonly minRangeMesh: Mesh;
    /** a selected group's range rings, one (and a dead-zone one) per shooter in it — grown as needed */
    private readonly groupRangeMeshes: Mesh[] = [];
    /** the selected engine's escort circle, and one ring under each pack that follows it */
    private readonly escortMeshes: Mesh[] = [];
    /** the bodies of the packs that follow the selected engine, pulsing (the debuff tint) — this frame's and the last */
    private escortPulse = new Set<Group>();
    private escortPulseWas = new Set<Group>();
    private readonly groupMinRangeMeshes: Mesh[] = [];
    /** gold ring showing a pack's special-ability aura radius (Golden Aura) */
    private readonly auraMesh: Mesh;
    /** whitish ground plates marking the packs that may still be repositioned */
    private readonly movablePlates: Mesh[] = [];
    private readonly plateGeometry: PlaneGeometry;
    private readonly plateMaterial: MeshBasicMaterial;
    /** a board extra being click-placed: rides the cursor, bought on click */
    private pendingType: UnitType | null = null;
    /** the bought extra riding the cursor is turned 90° (R / middle click / gamepad) */
    private pendingRotated = false;
    private pendingUnit: Unit | null = null;
    /** the tile a wall in hand was pressed on: dragging from here draws a line (see wallDraw) */
    private wallPress: Cell | null = null;
    /** the line of walls being drawn (null: none) */
    private wallLine: WallLine | null = null;
    /** the wall tool: where no parallel wall may run (wallGapZones.ts) */
    private readonly wallGapZones: WallGapZones;
    /** R turned the fronts away from where they would look on their own: kept for the next lines */
    private wallTurned = false;
    /** the walls of the line built last: R still turns them, until the next one is begun */
    private lastWallLine: { anchor: Cell; rotated: boolean }[] = [];
    private readonly wallArrows: WallArrows;
    /** the previews of the drawn walls, kept while a wall is in hand */
    private readonly wallLineGhosts: Unit[] = [];
    /** count and price of the drawn line, beside the pointer */
    private readonly wallLineEl: HTMLDivElement;
    /**
     * First click on a movable pack only SELECTS it (info, range). A second
     * click on it (or middle-click rotate) picks it up so it rides the cursor.
     * Empty-ground clicks only move while carrying — after a drop the pack
     * stays selected in details mode until picked up again.
     */
    private carryingSelected = false;
    /**
     * The committed turn of the carried pack while it shows another: turning a
     * carried pack is local until it is dropped (one rotate action, landing
     * spot and turn together), and a cancel turns it back.
     */
    private carryTurnFrom: { rotated: boolean; flipped: boolean } | null = null;
    /**
     * Several own units selected at once (the rubber band, Shift+click). Every
     * member still movable: a formation that rides the cursor ({@link rectFormation}) —
     * with buildings in it only once clicked, where those take two clicks;
     * any member fixed (an older wall, a tower): a group for the group panel only.
     * A lone pack here still uses formation drop.
     */
    private selectedGroup: Unit[] = [];
    /** the group moves as one: every member movable (rubber band or Shift-built) */
    private rectFormation = false;
    /** what the rubber band would select, live while dragging */
    private rectPreview: Unit[] = [];
    /** per-member marker plates (own material each — validity color differs per pack) */
    private readonly groupPlates: Mesh[] = [];
    /** Tutorial forced-pad footprints (gold pulse / green when filled). */
    private readonly tutorialTargetPlates: {
        mesh: Mesh;
        material: MeshBasicMaterial;
        anchor: Cell;
        fp: GridExtent;
        filled: boolean;
    }[] = [];
    /** Tutorial world circles (spell aim zones). */
    private readonly tutorialWorldMarkers: {
        mesh: Mesh;
        material: MeshBasicMaterial;
        x: number;
        z: number;
        radius: number;
        filled: boolean;
    }[] = [];
    /** small gold up-arrows over packs with a buyable level */
    private readonly levelArrows: Group[] = [];
    private readonly levelArrowMaterial: MeshBasicMaterial;
    /** floating item symbols over equipped packs (build phase only) */
    private readonly itemBadges: Sprite[] = [];
    private readonly itemBadgeMaterials = new Map<string, SpriteMaterial>();
    private readonly emptySlotBadgeMaterials = new Map<boolean, SpriteMaterial>();
    /** tiny borderless tech icons in a row over packs (build phase only) */
    private readonly techBadges: Sprite[] = [];
    private readonly techBadgeMaterials = new Map<string, SpriteMaterial>();
    /** scratch: camera-right for laying status sprites side-by-side on screen */
    private readonly statusBadgeRight = new Vector3();
    private readonly rectEl: HTMLDivElement;
    private rectActive = false;
    private pointer: { x: number; y: number } | null = null;
    private downAt: { x: number; y: number } | null = null;
    private readonly disposers: (() => void)[] = [];
    /** animated arrows: selected pack → packs its mechs would open on */
    private readonly targetPreview: TargetPreviewVisuals;
    /** optional — when set, Sky Bind etc. affect target-preview layers */
    hasTech: ((seat: SeatId, typeId: string, techId: string) => boolean) | null = null;

    constructor(
        private readonly rig: CameraRig,
        readonly map: BattleMap,
        private readonly economy: Economy,
        private readonly scene: Scene,
        private readonly surface: HTMLElement,
        /** the unit and building definitions this match plays with */
        private readonly types: TypeRegistry,
    ) {
        const makeMarker = (color: number, opacity: number) => {
            const geo = new PlaneGeometry(1, 1); // rebuilt per footprint by placeFootprintPlate
            geo.rotateX(-Math.PI / 2);
            const material = new MeshBasicMaterial({
                color,
                transparent: true,
                opacity,
                side: DoubleSide,
                depthWrite: false,
                ...GROUND_DECAL_OFFSET,
            });
            const mesh = new Mesh(geo, material);
            mesh.renderOrder = 10; // after the other transparent ground overlays
            mesh.visible = false;
            scene.add(mesh);
            return mesh;
        };
        this.hoverMesh = makeMarker(VALID_COLOR, 0.72);
        this.hoverMesh.position.y = 0.04;
        this.hoverMaterial = this.hoverMesh.material as MeshBasicMaterial;
        attachSelectPlateShader(this.hoverMaterial, { opacity: PLATE_SELECTED });
        this.selectMesh = makeMarker(SELECT_COLOR, 0.22);
        this.selectMesh.position.y = 0.03;
        this.hoverHintMesh = makeMarker(VALID_COLOR, HOVER_HINT_OPACITY);
        attachSelectPlateShader(this.hoverHintMesh.material as MeshBasicMaterial, { still: true, opacity: HOVER_HINT_OPACITY });

        // attack / min-range / aura rings for the selected pack (any owner)
        this.rangeMesh = createRangeRing(scene);
        this.wallMarkers = new WallSnapMarkers(scene, this.map);
        this.wallArrows = new WallArrows(scene);
        this.fovMesh = createFovWedge(scene);
        // inner dead-zone ring (min range)
        this.minRangeMesh = createRangeRing(scene);
        (this.minRangeMesh.material as MeshBasicMaterial).color.setHex(MIN_RANGE_COLOR);
        // gold aura ring (Golden Aura and similar special-ability radii)
        this.auraMesh = createRangeRing(scene);
        (this.auraMesh.material as MeshBasicMaterial).color.setHex(AURA_RING_COLOR);
        this.targetPreview = new TargetPreviewVisuals(scene);

        this.levelArrowMaterial = new MeshBasicMaterial({ color: SELECT_COLOR });

        this.plateGeometry = new PlaneGeometry(1, 1);
        this.plateGeometry.rotateX(-Math.PI / 2);
        this.plateMaterial = new MeshBasicMaterial({
            color: VALID_COLOR,
            transparent: true,
            opacity: MOVABLE_PLATE_OPACITY,
            side: DoubleSide,
            depthWrite: false,
            ...GROUND_DECAL_OFFSET,
        });

        // rubber-band rectangle, drawn as a plain overlay div on the wrapper
        this.rectEl = document.createElement('div');
        this.rectEl.style.cssText = `position:absolute; display:none; pointer-events:none; z-index:10; border:1.5px solid ${THEME.ui.hover}; background:rgba(255, 208, 64, 0.08);`;
        (surface.parentElement ?? document.body).appendChild(this.rectEl);
        this.wallGapZones = new WallGapZones(scene, map);
        this.wallLineEl = document.createElement('div');
        this.wallLineEl.style.cssText =
            'position:absolute; display:none; pointer-events:none; z-index:10; padding:3px 9px; border-radius:6px; background:rgba(20, 16, 10, 0.82); font-weight:700; font-size:15px; white-space:nowrap;';
        (surface.parentElement ?? document.body).appendChild(this.wallLineEl);

        const listen = (
            type: string,
            handler: EventListener,
            options?: AddEventListenerOptions,
        ) => {
            surface.addEventListener(type, handler, options);
            this.disposers.push(() => surface.removeEventListener(type, handler, options));
        };

        listen('pointermove', ((e: PointerEvent) => {
            // 2+ fingers = camera gesture: the carried ghost must not chase
            // either finger around
            if (e.pointerType === 'touch' && (this.activeTouches.size > 1 || this.multiTouch)) {
                return;
            }
            this.pointer = this.toLocal(e);
            // a wall in hand: the drag draws a line of them (a right click meanwhile drops the line)
            if (this.wallLine && this.downAt && e.pointerType === 'mouse' && (e.buttons & 2) !== 0) this.cancelWallLine();
            if (this.wallPress && this.downAt && !this.wallLine && this.enabled && !this.inputLocked) {
                const slop = e.pointerType === 'touch' ? 12 : 6;
                if (Math.hypot(this.pointer.x - this.downAt.x, this.pointer.y - this.downAt.y) > slop) this.startWallLine(this.wallPress, false);
            }
            // touch: one-finger drags pan the camera — no rubber-band select
            if (e.pointerType === 'touch' || this.externalInput) return;
            if (!this.downAt || !this.enabled || this.pendingType || this.inputLocked) return;
            const moved = Math.hypot(this.pointer.x - this.downAt.x, this.pointer.y - this.downAt.y);
            if (this.rectActive || moved > 6) this.updateRect(this.downAt, this.pointer);
        }) as EventListener);
        listen('pointerdown', ((e: PointerEvent) => {
            if (e.button !== 0) return;
            if (e.pointerType === 'touch') {
                this.activeTouches.add(e.pointerId);
                if (this.activeTouches.size > 1) {
                    this.multiTouch = true; // second finger: camera, not aiming
                    if (!this.wallLine?.latched) this.cancelWallLine();
                    return;
                }
            }
            this.downAt = this.toLocal(e);
            // touch has no hover: without this, a carried ghost would sit at
            // the LAST drag position (e.g. where the previous pack was dropped)
            this.pointer = this.downAt;
            this.wallPress =
                this.pendingType?.wall && this.enabled && !this.inputLocked && !this.externalInput
                    ? this.cellAt(this.downAt.x, this.downAt.y)
                    : null;
            try {
                if (!this.inputLocked) surface.setPointerCapture(e.pointerId);
            } catch {
                /* synthetic pointers (gamepad cursor) cannot be captured */
            }
        }) as EventListener);
        listen('pointercancel', ((e: PointerEvent) => {
            this.releaseTouch(e);
            if (!this.wallLine?.latched) this.cancelWallLine();
            this.downAt = null;
            this.hideRect();
        }) as EventListener);
        listen('pointerup', ((e: PointerEvent) => {
            if (e.button !== 0) return;
            // during/after a multi-finger gesture no tap may become a click
            if (e.pointerType === 'touch' && this.releaseTouch(e)) {
                this.downAt = null;
                this.hideRect();
                return;
            }
            const down = this.downAt;
            this.downAt = null;
            const wasRect = this.rectActive;
            this.hideRect();
            const up = this.toLocal(e);
            if (this.externalInput) {
                this.pointer = up;
                return;
            }
            // tactic placement: single clicks only, no drag-select — but still
            // require a canvas pointerdown. Arming a spell removes its strip
            // button, so the same gesture's pointerup can retarget onto this
            // canvas under the sidebar; without `down` that would stamp a point.
            if (this.inputLocked) {
                if (!this.enabled || !down || wasRect) return;
                const slop = e.pointerType === 'touch' ? 12 : 6;
                if (Math.hypot(up.x - down.x, up.y - down.y) > slop) return;
                this.pointer = up;
                this.handleClick(up.x, up.y);
                return;
            }
            this.pointer = up;
            this.wallPress = null;
            if (!this.enabled || !down) return;
            if (this.wallLine) {
                this.finishWallLine();
                return;
            }
            if (wasRect) {
                this.finishRectSelect(down, up, e.shiftKey);
                return;
            }
            // fingers jitter more than mice — allow a wider tap slop on touch
            const slop = e.pointerType === 'touch' ? 12 : 6;
            if (Math.hypot(up.x - down.x, up.y - down.y) > slop) return;
            this.handleClick(up.x, up.y, e.shiftKey);
        }) as EventListener);
    }

    /** fingers currently down (touch only) — 2+ means a camera gesture owns them */
    private readonly activeTouches = new Set<number>();
    private multiTouch = false;

    /** untracks a lifted finger; true while the contact belongs to a camera gesture */
    private releaseTouch(e: PointerEvent): boolean {
        if (e.pointerType !== 'touch') return false;
        this.activeTouches.delete(e.pointerId);
        if (!this.multiTouch) return false;
        if (this.activeTouches.size === 0) this.multiTouch = false;
        return true;
    }

    /** detach input listeners and DOM helpers */
    dispose(): void {
        this.enabled = false;
        this.clearTutorialTargets();
        this.clearIntelGhosts();
        this.deselect();
        this.targetPreview.dispose();
        for (const dispose of this.disposers) dispose();
        this.disposers.length = 0;
        this.rectEl.remove();
        this.wallLineEl.remove();
        this.wallGapZones.dispose();
        this.wallArrows.dispose();
    }

    get unitCount(): number {
        return this.units.length;
    }

    /**
     * True while something follows the pointer — a bought ghost, a carried
     * pack/formation, or an armed tactic. Touch camera-pan defers to it so a
     * one-finger drag aims instead of moving the map.
     */
    /** a bought extra rides the cursor and can still be turned (see rotateSelected) */
    get pendingRotatable(): boolean {
        return this.enabled && this.pendingUnit !== null;
    }

    get pointerCarries(): boolean {
        return (
            this.pendingUnit !== null ||
            this.carryingSelected ||
            this.formationActive ||
            this.inputLocked
        );
    }

    allUnits(): readonly Unit[] {
        return this.units;
    }

    /** the AI's plan dry run (aiThink) is on: buys leave the ground's sand alone */
    dryRun = false;
    /** the last withHiddenUnits run did not leave the list as it found it */
    dryRunLeaked = false;

    /** the per-seat id counters, for a dry run to put back (ids must not drift) */
    idCounters(): number[] {
        return [...this.nextUnitId];
    }

    restoreIdCounters(saved: readonly number[]): void {
        this.nextUnitId.length = 0;
        this.nextUnitId.push(...saved);
    }

    /** every id counter, the horde's last — what a battle's summons draw on (battleCarry.ts) */
    allIdCounters(): number[] {
        return [...this.nextUnitId, this.nextHordeId];
    }

    restoreAllIdCounters(saved: readonly number[]): void {
        this.restoreIdCounters(saved.slice(0, -1));
        this.nextHordeId = saved[saved.length - 1] ?? 0;
    }

    /**
     * Runs `fn` with the units matching `hide` taken off the list allUnits()
     * returns (their tiles stay taken), then puts the list back as it was.
     * The AI's plan dry run reads the board without the packs the other side
     * placed this round — what it could not have seen at the phase's start.
     */
    withHiddenUnits<T>(hide: (u: Unit) => boolean, fn: () => T): T {
        const saved = this.units.slice();
        const kept = saved.filter((u) => !hide(u));
        this.units.length = 0;
        this.units.push(...kept);
        try {
            return fn();
        } finally {
            const leaked = this.units.length !== kept.length || this.units.some((u, i) => u !== kept[i]);
            this.dryRunLeaked = leaked;
            if (leaked) console.warn('[aiThink] dry run left the board changed', { before: kept.length, after: this.units.length });
            this.units.length = 0;
            this.units.push(...saved);
        }
    }

    /**
     * A unit is being positioned: a bought ghost on the cursor, a carried pack or
     * a formation move — not merely selected. The deployment grid's cell lines
     * show only then.
     */
    get repositioning(): boolean {
        return this.pendingUnit !== null || this.carryingSelected || this.formationActive;
    }

    /**
     * The tiles units stand on, except the ones being positioned right now (the bought ghost,
     * the carried pack or the moved group) — the deployment grid tints them while placing.
     */
    occupiedCellsOfOthers(): Cell[] {
        const moving = new Set<Unit>(this.selectedGroup);
        if (this.pendingUnit) moving.add(this.pendingUnit);
        if (this.selectedUnit) moving.add(this.selectedUnit);
        // only within the moving pack's own zone — the other side's tiles are no drop target anyway
        const team = moving.values().next().value?.team;
        if (team !== 'player' && team !== 'enemy') return [];
        const out: Cell[] = [];
        for (const [key, unit] of this.occupied) {
            if (moving.has(unit)) continue;
            const [col, row] = key.split(':').map(Number);
            const cell = { col: col!, row: row! };
            if (this.zoneCell(team, cell)) out.push(cell);
        }
        for (const key of this.extraCellKeys(isTower, null, [...moving])) {
            const [col, row] = key.split(':').map(Number);
            const cell = { col: col!, row: row! };
            if (this.zoneCell(team, cell)) out.push(cell);
        }
        return out;
    }

    /**
     * Where the deployment grid's ripple starts: the bought ghost, the selected or
     * the carried pack — its view follows the pointer. Null without one, or while a
     * fresh ghost hasn't reached the board yet.
     */
    get focusPoint(): { x: number; z: number } | null {
        const u = this.pendingUnit ?? this.selectedUnit ?? this.selectedGroup[0] ?? null;
        if (!u) return null;
        const p = u.view.position;
        if (p.y < -1000) return null;
        return { x: p.x, z: p.z };
    }

    /** Records every pack's pose at deployment-phase start for stale enemy intel. */
    captureIntelSnapshot(): void {
        this.intelSnapshot.clear();
        this.clearIntelGhosts();
        for (const u of this.units) {
            this.rememberIntelPose(u);
        }
    }

    /**
     * Freeze a pack into the intel snapshot at its current pose. Used at phase
     * start for everyone, and mid-deploy when a cheat grants new enemy packs so
     * they appear at land position while later moves stay fogged.
     */
    rememberIntelPose(unit: Unit): void {
        this.intelSnapshot.set(unit.id, {
            unitId: unit.id,
            typeId: unit.type.id,
            team: unit.team,
            seat: unit.seat,
            cell: { col: unit.cell.col, row: unit.cell.row },
            rotated: unit.rotated,
            flipped: unit.flipped,
            facing: unit.facing,
            world: unit.world.clone(),
            level: unit.level,
            xp: unit.xp,
            upgradeReady: this.upgradeReadyAtCapture?.(unit) ?? false,
            items: [...unit.items],
        });
    }

    /** Turns enemy intel fog on or off (off = live board). */
    setIntelFog(on: boolean): void {
        const was = this.intelFog;
        this.intelFog = on;
        if (was && !on) {
            for (const u of this.units) u.refreshLevelBadge();
        }
    }

    /** true while enemy packs render from the phase-start snapshot */
    /** when true, this pack renders under deploy intel fog (stale pose/items/techs) */
    isIntelFogged(unit: Unit): boolean {
        return this.isFogged(unit);
    }

    get intelFogOn(): boolean {
        return this.intelFog;
    }

    /**
     * Whether `unit` should currently render fogged: for a real player, only
     * ever the opponent's side (`spectatorLiveSeats === null`, own side is
     * never fogged from itself). For a spectator watching both sides with
     * no "mine", both teams are fogged the same way, exempted only by an
     * active per-seat live-vision grant.
     */
    private isFogged(unit: Unit): boolean {
        if (!this.intelFog) return false;
        if (this.spectatorLiveSeats === null) return unit.team === 'enemy';
        return !this.spectatorLiveSeats.has(unit.seat);
    }

    /** same as {@link isFogged}, for a frozen snapshot entry (no live Unit) */
    private isFoggedSnapshot(snap: IntelEntry): boolean {
        if (!this.intelFog) return false;
        if (this.spectatorLiveSeats === null) return snap.team === 'enemy';
        return !this.spectatorLiveSeats.has(snap.seat);
    }

    /** true when the opponent (or a spectator without live/battle vision) may see this pack. */
    enemyIntelVisible(unit: Unit): boolean {
        if (!this.isFogged(unit)) return true;
        return this.intelSnapshot.has(unit.id);
    }

    /** where this player sees a pack stand (null: not seen) — see {@link asSeen} */
    seenPose(unit: Unit): { cell: Cell; rotated: boolean; flipped: boolean } | null {
        if (!this.isFogged(unit)) return unit;
        const snap = this.intelSnapshot.get(unit.id);
        return snap ? { cell: snap.cell, rotated: snap.rotated, flipped: snap.flipped } : null;
    }

    /**
     * A pack as this player sees it — for anything worked out from the board
     * during deployment (the range preview), which must not read hidden enemy
     * moves. Unfogged packs come back as they are; a fogged enemy pack not in
     * the snapshot (bought since) is null; one that moved, turned or levelled
     * since comes back as a stand-in at its snapshot pose (reads fall through
     * to the live pack, writes stay on the stand-in).
     */
    asSeen(unit: Unit): Unit | null {
        if (!this.isFogged(unit)) return unit;
        const snap = this.intelSnapshot.get(unit.id);
        if (!snap) return null;
        if (
            snap.cell.col === unit.cell.col &&
            snap.cell.row === unit.cell.row &&
            snap.rotated === unit.rotated &&
            snap.flipped === unit.flipped &&
            snap.level === unit.level
        ) {
            return unit;
        }
        const seen = Object.create(unit) as Unit;
        Object.assign(seen, {
            cell: { ...snap.cell },
            rotated: snap.rotated,
            flipped: snap.flipped,
            facing: snap.facing,
            world: snap.world.clone(),
            level: snap.level,
        });
        return seen;
    }

    /**
     * Member ground positions as currently shown on screen.
     * Empty when the pack is hidden by intel fog; fogged enemies use snapshot poses.
     * Own/ally packs use the live view center so carried / formation-drag
     * ghosts keep their blob discs under the mesh (unit.world only updates on drop).
     */
    visibleMemberWorldPositions(unit: Unit): Vector3[] {
        if (unit.destroyed || unit.consumed || !this.enemyIntelVisible(unit)) return [];
        // Blob shadows are only meant to appear while placement is actively
        // rendering units (build+deployment). During HP-draw / cinema / pause
        // the 3D meshes may be intentionally hidden, but the logical
        // `unit.view.position` can still exist — so don't generate shadows.
        if (!this.enabled) return [];
        // Some phases intentionally hide 3D meshes while still updating logical
        // poses/centers. Low-tier blob shadows should not render in that case.
        if (!unit.view.visible) return [];
        const world = this.isFogged(unit)
            ? this.intelWorldOf(unit)
            : _blobCenter.set(unit.view.position.x, 0, unit.view.position.z);
        return this.memberPositionsAt(world, unit);
    }

    /**
     * Stale enemy veterancy/items while intel fog is on.
     * null = use the live unit (own packs, or fog off / not yet snapshotted).
     */
    intelOf(unit: Unit): { level: number; xp: number; items: readonly string[] } | null {
        if (!this.isFogged(unit)) return null;
        const snap = this.intelSnapshot.get(unit.id);
        if (!snap) return null;
        return { level: snap.level, xp: snap.xp, items: snap.items };
    }

    /**
     * Re-open a unit's panel without a click — used after an undo, which has to
     * deselect first (it may be removing the very unit that was selected) but
     * should not close a panel the undo left standing.
     */
    selectUnit(unit: Unit): void {
        if (this.selectedUnit === unit) return;
        const previous = this.selectedUnit;
        this.restoreSelectedView();
        this.selectedUnit = unit;
        this.selectedGroup = [];
        this.rectFormation = false;
        this.carryingSelected = false;
        this.onSelect?.(unit, previous);
    }

    /**
     * A selected group: each member's range ring (and dead-zone ring), as one selected pack shows
     * its own — not a building's, not a field-of-fire archer's. `delta`: the group carried, by
     * this many cells (each ring where its pack would land)
     */
    private showGroupRanges(group: readonly Unit[], delta: { dc: number; dr: number } | null = null): void {
        if (!this.rangeOf) return;
        let n = 0;
        let nMin = 0;
        for (const u of group) {
            if (u.destroyed || u.type.structure || u.fovYaw != null) continue;
            const world = u.world;
            const fp = this.footprintOf(u.type, u.rotated);
            const c =
                u.gridless && !delta
                    ? world
                    : this.map.areaCenter({ col: u.cell.col + (delta?.dc ?? 0), row: u.cell.row + (delta?.dr ?? 0) }, fp.cols, fp.rows);
            const shape = this.rangeOf(u, c.x, c.z);
            const own = u.type.collisionRadius;
            const radius: RangeShape = typeof shape === 'number' ? shape + own : (dx, dz) => shape(dx, dz) + own;
            const ring = (this.groupRangeMeshes[n] ??= createRangeRing(this.scene));
            n++;
            placeRangeRing(ring, c.x, c.z, radius);
            const minRange = this.minRangeOf?.(u) ?? 0;
            if (minRange > 0) {
                let inner = this.groupMinRangeMeshes[nMin];
                if (!inner) {
                    inner = createRangeRing(this.scene);
                    (inner.material as MeshBasicMaterial).color.setHex(MIN_RANGE_COLOR);
                    this.groupMinRangeMeshes[nMin] = inner;
                }
                nMin++;
                placeRangeRing(inner, c.x, c.z, minRange + own);
            }
        }
    }

    deselect(): void {
        this.cancelPlacing();
        this.lastWallLine = [];
        this.restoreSelectedView();
        this.selectedUnit = null;
        this.selectedGroup = [];
        this.rectFormation = false;
        this.carryingSelected = false;
    }

    /** Rubber-band formation move (cursor follow + click ground to drop). */
    private get formationActive(): boolean {
        return this.rectFormation && this.selectedGroup.length > 0;
    }

    /**
     * Board extras are click-placed: the buy button puts a ghost on the
     * cursor, a left click buys AND places it there, deselect (right click /
     * Esc) aborts without spending anything.
     */
    beginPlacing(type: UnitType): void {
        this.deselect();
        this.pendingType = type;
        this.pendingRotated = false;
        this.pendingUnit = new Unit(type, { col: 0, row: 0 }, 'player', new Vector3(0, -9999, 0));
        // the ghost previews the facing rule (matters for far-side owners)
        this.pendingUnit.faceClosestOf(this.opponentMechPositions('player', this.pendingUnit));
        this.scene.add(this.pendingUnit.view);
    }

    private cancelPlacing(): void {
        if (this.pendingUnit) {
            getUnitInstanceRenderer()?.unregisterUnit(this.pendingUnit);
            this.scene.remove(this.pendingUnit.view);
        }
        this.cancelWallLine();
        this.wallLineEl.style.display = 'none';
        for (const ghost of this.wallLineGhosts) {
            getUnitInstanceRenderer()?.unregisterUnit(ghost);
            this.scene.remove(ghost.view);
        }
        this.wallLineGhosts.length = 0;
        this.pendingType = null;
        this.pendingUnit = null;
    }

    // --- drawing a line of walls (wallDraw.ts) ---

    /** where a line pressed on `press` starts: the end of one of my walls right beside it, else there */
    private wallStart(press: Cell): { cell: Cell; joined: boolean } {
        let cell = press;
        let best = Infinity;
        for (const w of this.joinableWalls(null)) {
            for (const end of wallEnds(w.anchor, w.fp)) {
                const reach = Math.max(Math.abs(end.col - press.col), Math.abs(end.row - press.row));
                const d = Math.hypot(end.col - press.col, end.row - press.row);
                if (reach > WALL_DRAW.joinReach || d >= best) continue;
                best = d;
                cell = end;
            }
        }
        return { cell, joined: best < Infinity };
    }

    /** `latched`: begun with a click — it follows the pointer without the button, the next click builds it */
    private startWallLine(press: Cell, latched: boolean): void {
        const start = this.wallStart(press);
        this.lastWallLine = [];
        this.wallLine = {
            nodes: [{ ...start.cell }],
            joined: start.joined,
            // on from a wall of mine the fronts follow that one, else as last turned (R)
            turned: !start.joined && this.wallTurned,
            latched,
            key: '',
            pieces: [],
            side: 1,
            shown: { full: 0, len: 0, tip: '', posed: '', at: performance.now() },
        };
    }

    /** drops the line being drawn, nothing is built; the wall stays in hand. False when none was */
    cancelWallLine(): boolean {
        this.wallPress = null;
        if (!this.wallLine) return false;
        // the button still held does nothing more
        this.downAt = null;
        this.endWallLine();
        return true;
    }

    private endWallLine(): void {
        this.wallLine = null;
        this.wallLineEl.style.display = 'none';
        this.wallArrows.hide();
        for (const ghost of this.wallLineGhosts) ghost.view.visible = false;
    }

    /** the button is let go: the drawn walls are bought, as one step for Undo */
    private finishWallLine(): void {
        const type = this.pendingType;
        this.updateWallLine();
        const pieces = this.wallLine?.pieces.filter((p) => p.state === 'ok') ?? [];
        this.endWallLine();
        if (!type || pieces.length === 0) return;
        this.dispatchBatch?.(
            pieces.map((p) => ({
                kind: 'buy' as const,
                team: 'player' as const,
                typeId: type.id,
                anchor: p.anchor,
                rotated: p.rotated,
                ...(p.flipped ? { flipped: true } : {}),
            })),
        );
        this.lastWallLine = pieces.map((p) => ({ anchor: p.anchor, rotated: p.rotated }));
        // the wall stays in hand while another is affordable
        if (this.pendingType === type && !this.canBuyAnother?.(type)) this.cancelPlacing();
    }

    /** R with a wall in hand: the fronts to the other side — of the line being drawn, else of the one just built and the next */
    private turnWallLine(): void {
        if (this.wallLine) {
            this.wallLine.turned = !this.wallLine.turned;
            if (!this.wallLine.joined) this.wallTurned = this.wallLine.turned;
            return;
        }
        this.wallTurned = !this.wallTurned;
        const turns = this.lastWallLine.flatMap((p) => {
            const u = this.standingWall(p.anchor, p.rotated);
            if (!u || !this.isMovable(u)) return [];
            return [{ kind: 'rotate' as const, team: 'player' as const, unitId: u.id, anchor: u.cell, turn: { rotated: u.rotated, flipped: !u.flipped } }];
        });
        if (turns.length > 0) this.dispatchBatch?.(turns);
    }

    /** my side's wall standing exactly there */
    private standingWall(anchor: Cell, rotated: boolean): Unit | null {
        return (
            this.units.find(
                (u) => u.type.wall && u.team === 'player' && !u.destroyed && u.rotated === rotated && u.cell.col === anchor.col && u.cell.row === anchor.row,
            ) ?? null
        );
    }

    /** the previews of the drawn walls that would be built — the wall joins treat them as standing */
    wallLinePreviews(): readonly Unit[] {
        if (!this.wallLine) return [];
        return this.wallLineGhosts.filter((g) => g.view.visible);
    }

    /** the pointer on the ground in tiles (whole numbers are tile centres), kept on the board */
    private pointerTile(): TilePoint | null {
        if (!this.pointer) return null;
        const rect = this.surface.getBoundingClientRect();
        const g = screenToTerrain(this.rig, this.pointer.x, this.pointer.y, rect.width, rect.height);
        if (!g) return null;
        const clamp = (v: number, max: number) => Math.min(max, Math.max(0, v));
        return {
            col: clamp((g.x + this.map.halfW) / CELL - 0.5, this.map.cols - 1),
            row: clamp((this.map.halfH - g.z) / CELL - 0.5, this.map.rows - 1),
        };
    }

    /** the line on to the pointer, and what of it can be built */
    private updateWallLine(): void {
        const line = this.wallLine;
        const type = this.pendingType;
        if (!line || !type) return;
        const at = this.pointerTile();
        const step = Math.max(type.footprint.cols, type.footprint.rows) - 1;
        if (at && extendWallLine(line.nodes, at, step)) this.onWallSnap?.();
        const budget = this.buyableCount?.(type) ?? Infinity;
        const key = `${line.nodes.map(cellKey).join()}|${line.turned}|${budget}|${this.units.length}`;
        if (key === line.key) return;
        line.key = key;

        const drawn = wallLinePieces(line.nodes);
        const centres = drawn.map((p) => this.wallCentre(type, p));
        line.side = this.wallLineSideFor(line, drawn, centres);

        // checked one after the other, as they are bought
        const standing: WallTiles[] = [];
        line.pieces = drawn.map((p, i) => {
            const center = centres[i]!;
            const spot = { anchor: p.anchor, rotated: p.rotated, flipped: flippedFor(p, line.side, center.z), center };
            // drawn along a wall of mine: that one stays, the line just runs on
            if (this.standingWall(p.anchor, p.rotated)) return { ...spot, state: 'there' as const };
            const cells = this.coveredCells(this.footprintOf(type, p.rotated), p.anchor);
            const fits =
                cells !== null &&
                standing.length < budget &&
                cells.every((c) => this.deployCellOk('player', c, type, this.localSeat) && this.cellFree(type, c, null)) &&
                this.wallOverlapOk(type, cells, null, [], standing);
            if (!fits) {
                const parallel = cells !== null && this.wallRunsNear(wallTiles(cells), standing);
                return { ...spot, state: 'blocked' as const, ...(parallel ? { parallel: true } : {}) };
            }
            standing.push(wallTiles(cells));
            return { ...spot, state: 'ok' as const };
        });
    }

    private wallCentre(type: UnitType, p: { anchor: Cell; rotated: boolean }): Vector3 {
        const fp = this.footprintOf(type, p.rotated);
        return this.map.areaCenter(p.anchor, fp.cols, fp.rows);
    }

    /** which side the fronts look to: on from the wall it starts at, else away from the Stronghold; R turns it */
    private wallLineSideFor(
        line: { nodes: readonly Cell[]; turned: boolean },
        drawn: readonly WallLinePiece[],
        centres: readonly Vector3[],
    ): 1 | -1 {
        const start = cellKey(line.nodes[0]!);
        const turned = (side: 1 | -1): 1 | -1 => (line.turned ? (side === 1 ? -1 : 1) : side);
        for (const u of this.units) {
            if (!u.type.wall || u.team !== 'player' || u.destroyed) continue;
            const ends = wallEnds(u.cell, this.footprintOf(u.type, u.rotated));
            const i = ends.findIndex((c) => cellKey(c) === start);
            if (i < 0) continue;
            const from = ends[1 - i]!;
            const dir = { col: Math.sign(ends[i]!.col - from.col), row: Math.sign(ends[i]!.row - from.row) };
            return turned(sideOfWall(dir, u.rotated, u.flipped, u.world.z));
        }
        const keep = this.units.find((u) => u.team === 'player' && u.baseAnchored && u.type.id === 'stronghold' && !u.destroyed);
        const base = keep?.world ?? { x: 0, z: ((centres[0]?.z ?? 0) >= 0 ? 0.5 : -0.5) * this.map.halfH };
        const closed = line.nodes.length > 2 && cellKey(line.nodes[line.nodes.length - 1]!) === start;
        return turned(wallLineSide(drawn, centres, base, closed, CELL));
    }

    /** the first `full` pieces of the line as whole walls */
    private poseWallLineGhosts(type: UnitType, pieces: readonly WallLineSpot[], full: number): void {
        let n = 0;
        for (const p of pieces.slice(0, full)) {
            if (p.state !== 'ok') continue;
            let ghost = this.wallLineGhosts[n];
            if (!ghost) {
                ghost = new Unit(type, p.anchor, 'player', p.center.clone(), p.rotated);
                ghost.seat = this.localSeat;
                ghost.id = -1 - n; // its own, for the wall joins
                this.scene.add(ghost.view);
                this.wallLineGhosts.push(ghost);
            }
            ghost.moveTo(p.anchor, p.center);
            ghost.setWallTurn(p.rotated, p.flipped);
            ghost.view.visible = true;
            n++;
        }
        for (let i = n; i < this.wallLineGhosts.length; i++) this.wallLineGhosts[i]!.view.visible = false;
    }

    /** this frame's walls, plates, arrows and price tag of the drawn line */
    private showWallLine(type: UnitType, timeSeconds: number): void {
        this.updateWallLine();
        const line = this.wallLine!;
        this.growWallLine(type, line, timeSeconds);
        let n = 0;
        for (const p of line.pieces) {
            if (p.state === 'there') continue;
            const plate = this.groupPlate(n++);
            const material = plate.material as MeshBasicMaterial;
            setPlateStrength(material, PLATE_SELECTED);
            this.placeFootprintPlate(
                plate,
                material,
                p.center,
                this.footprintOf(type, p.rotated),
                p.state === 'ok' ? VALID_COLOR : INVALID_COLOR,
                timeSeconds,
                true,
                0.035,
            );
        }
        const built = line.pieces.filter((p) => p.state === 'ok').length;
        this.showWallTag(type, built, built === n, line.pieces.some((p) => p.parallel));
        // the bands of the walls running the way it is drawn now
        const last = line.nodes[line.nodes.length - 1]!;
        const before = line.nodes[line.nodes.length - 2];
        const at = this.pointerTile();
        const horizontal = before ? before.row === last.row : at ? Math.abs(at.col - last.col) >= Math.abs(at.row - last.row) : null;
        this.showWallGapZones(horizontal, at ? { col: Math.round(at.col), row: Math.round(at.row) } : last);
    }

    /** the bands where no parallel wall may run (wallGapZones.ts), round `near` */
    private showWallGapZones(horizontal: boolean | null, near: Cell): void {
        const runs: WallRun[] = [];
        // the rule off: no bands to show
        if (!PARALLEL_RULE) {
            this.wallGapZones.hide();
            return;
        }
        for (const u of this.units) {
            if (!u.type.wall || u.destroyed || (u.team !== 'player' && !this.enemyIntelVisible(u))) continue;
            const run = wallRun(wallTiles(this.coveredCells(this.footprintOf(u.type, u.rotated), u.cell) ?? []));
            if (run) runs.push(run);
        }
        this.wallGapZones.show(runs, horizontal, near, PARALLEL_OVERLAP, PARALLEL_GAP);
    }

    /** whether `cells` run along a standing wall (or one of `planned`) too near — the parallel rule */
    private wallRunsNear(placed: WallTiles, planned: readonly WallTiles[]): boolean {
        if (planned.some((o) => tooCloseParallel(placed, o))) return true;
        for (const u of this.units) {
            if (!u.type.wall || u.destroyed) continue;
            if (tooCloseParallel(placed, wallTiles(this.coveredCells(this.footprintOf(u.type, u.rotated), u.cell) ?? []))) return true;
        }
        return false;
    }

    /** beside the pointer: the round's walls with the drawn ones (`3 / 5`), and what these cost */
    private showWallTag(type: UnitType, drawn: number, allFit: boolean, parallel = false): void {
        const el = this.wallLineEl;
        if (!this.pointer) {
            el.style.display = 'none';
            return;
        }
        const limit = this.roundLimit?.(type) ?? null;
        const count = limit ? `${limit.used + drawn} / ${limit.max}` : drawn > 0 ? `${drawn} ×` : '';
        // (why the red pieces are red, when it is the parallel rule)
        const why = parallel
            ? `<div style="font-size:12px;opacity:0.9">${t('hud:wallTooNear', { n: PARALLEL_GAP, defaultValue: 'Too near a parallel wall: keep {{n}} tiles between' })}</div>`
            : '';
        const html = count + (drawn > 0 ? ` &nbsp;${moneyHtml(drawn * this.economy.costOf(type))}` : '') + why;
        if (!html) {
            el.style.display = 'none';
            return;
        }
        if (el.dataset.html !== html) {
            el.dataset.html = html;
            el.innerHTML = html;
        }
        // gold: the round's last wall is among them
        el.style.color = !allFit ? '#ff9a8a' : limit && limit.used + drawn >= limit.max ? '#ffd04a' : '#f2ead8';
        el.style.left = `${this.pointer.x + 20}px`;
        el.style.top = `${this.pointer.y - 34}px`;
        el.style.display = 'block';
    }

    /**
     * The shown wall grows after the pointer, tile by tile out of its first
     * tower: the pieces it has passed stand whole, the one it is in is cut to
     * length (the wall in hand, see wallTip) — also the stretch on to the
     * pointer that is no whole piece yet, see-through on a faint plate as long
     * as the piece would be.
     */
    private growWallLine(type: UnitType, line: WallLine, timeSeconds: number): void {
        const { nodes, pieces, shown } = line;
        const step = Math.max(type.footprint.cols, type.footprint.rows) - 1;
        const now = performance.now();
        const dt = Math.min(0.1, (now - shown.at) / 1000);
        shown.at = now;

        // what it should show: so many whole pieces, and so much of the next
        const last = nodes[nodes.length - 1]!;
        const before = nodes[nodes.length - 2];
        const closed = nodes.length > 2 && sameTile(last, nodes[0]!);
        const at = this.pointerTile();
        const ahead = at ? stepToward(last, at, step) : { cell: last, off: 0 };
        const reach = ahead.off < 0.3 ? 0 : Math.min(step, ahead.off);
        const back = !!before && reach > 0 && sameTile(ahead.cell, before);
        // (walking back, the last piece stands whole until it is taken off: till then it is built)
        const wantFull = pieces.length;
        const wantLen = back || closed ? 0 : reach;

        let move = dt * WALL_DRAW.growSpeed * (1 + Math.abs(wantFull - shown.full));
        if (shown.full > wantFull) {
            shown.full = wantFull;
            shown.len = step;
        }
        while (shown.full < wantFull) {
            // (nothing grows where nothing is built)
            const left = pieces[shown.full]!.state === 'ok' ? step - shown.len : 0;
            if (move < left) {
                shown.len += move;
                move = 0;
                break;
            }
            move -= left;
            shown.full++;
            shown.len = 0;
        }
        const from = nodes[shown.full]!;
        const to = nodes[shown.full + 1] ?? ahead.cell;
        const tip = `${cellKey(from)}>${cellKey(to)}`;
        if (shown.full === wantFull) {
            // turned another way: out of the tower again
            if (shown.tip !== tip && shown.full === pieces.length && shown.len < step) shown.len = 0;
            const d = wantLen - shown.len;
            shown.len += Math.sign(d) * Math.min(Math.abs(d), move);
        }
        shown.tip = tip;

        const posed = `${line.key}|${shown.full}`;
        if (posed !== shown.posed) {
            shown.posed = posed;
            this.poseWallLineGhosts(type, pieces, shown.full);
        }

        this.wallArrows.begin();
        for (const p of pieces.slice(0, shown.full)) {
            if (p.state === 'ok') this.wallArrows.add(p.center.x, p.center.z, wallYaw(p.rotated, p.flipped, p.center.z), timeSeconds);
        }
        const unit = this.pendingUnit!;
        const drawn = wallLinePieces([from, sameTile(to, from) ? { col: from.col + step, row: from.row } : to])[0]!;
        const center = this.wallCentre(type, drawn);
        const side = pieces.length > 0 ? line.side : this.wallLineSideFor(line, [drawn], [center]);
        const flipped = flippedFor(drawn, side, center.z);
        const known = pieces[shown.full];
        // the stretch of a piece that can't be built, or where a wall stands already, shows nothing
        const open = known ? known.state === 'ok' : !this.standingWall(drawn.anchor, drawn.rotated);
        const length = open ? shown.len : 0;
        const behind = pieces[shown.full - 1];
        const startTower = behind ? behind.state === 'blocked' : !line.joined;
        poseWallTip(unit, this.map, { anchor: drawn.anchor, rotated: drawn.rotated, flipped, from, length, startTower, sketched: !known });
        if (known && length > 1) {
            const k = length / step / 2;
            const a = this.map.areaCenter(from, 1, 1);
            const b = this.map.areaCenter(to, 1, 1);
            this.wallArrows.add(a.x + (b.x - a.x) * k, a.z + (b.z - a.z) * k, wallYaw(drawn.rotated, flipped, center.z), timeSeconds);
        }
        this.wallArrows.end();
        // no whole piece yet: where it would lie, faint — red where it can't be built
        if (known || length < 0.5) return;
        const cells = this.coveredCells(this.footprintOf(type, drawn.rotated), drawn.anchor);
        const built = pieces.filter((p) => p.state === 'ok');
        const fits =
            cells !== null &&
            built.length < (this.buyableCount?.(type) ?? Infinity) &&
            cells.every((c) => this.deployCellOk('player', c, type, this.localSeat) && this.cellFree(type, c, null)) &&
            this.wallOverlapOk(
                type,
                cells,
                null,
                [],
                built.map((p) => wallTiles(this.coveredCells(this.footprintOf(type, p.rotated), p.anchor) ?? [])),
            );
        // (the plates are made in order: the next after the pieces')
        const plate = this.groupPlate(pieces.filter((p) => p.state !== 'there').length);
        const material = plate.material as MeshBasicMaterial;
        setPlateStrength(material, PLATE_IDLE);
        this.placeFootprintPlate(plate, material, center, this.footprintOf(type, drawn.rotated), fits ? WALL_SKETCH.color : INVALID_COLOR, timeSeconds, false, 0.035);
    }

    /** a wall in hand, no line begun: one tower on the tile under the pointer — or the ring round the end it would join */
    private showWallStart(type: UnitType, cell: Cell, timeSeconds: number): void {
        const start = this.wallStart(cell);
        const ok = this.deployCellOk('player', start.cell, type, this.localSeat) && this.cellFree(type, start.cell, null);
        poseWallTip(this.pendingUnit!, this.map, {
            anchor: start.cell,
            rotated: false,
            flipped: false,
            from: start.cell,
            length: 0,
            startTower: !start.joined,
            sketched: true,
        });
        this.showWallTag(type, 0, true);
        this.showWallGapZones(null, start.cell);
        if (start.joined) this.wallMarkers.show([start.cell], start.cell, [], timeSeconds);
        this.placeFootprintPlate(
            this.hoverMesh,
            this.hoverMaterial,
            this.map.areaCenter(start.cell, 1, 1),
            { cols: 1, rows: 1 },
            ok ? VALID_COLOR : INVALID_COLOR,
            timeSeconds,
            true,
        );
    }

    /** carried / selected packs ride above the grid; everything else sits on world */
    private applyViewHeight(unit: Unit, x: number, z: number, lifted: boolean): void {
        unit.view.position.set(x, lifted ? SELECT_LIFT : unit.world.y, z);
        // structures skip Unit.update — reseat here so drag follows the hills
        if (unit.type.structure) unit.seatMembers(x, z);
    }

    private isHighlighted(unit: Unit): boolean {
        if (this.selectedGroup.includes(unit)) return true;
        return unit === this.selectedUnit && !this.formationActive;
    }

    /** carried packs go back to their committed / visible intel spots */
    private restoreSelectedView(): void {
        const restore = (u: Unit) => {
            if (this.isFogged(u)) {
                const snap = this.intelSnapshot.get(u.id);
                if (snap) {
                    this.applySnapshotPose(u, snap);
                    u.seatMembers(snap.world.x, snap.world.z);
                    return;
                }
            }
            u.view.position.copy(u.world);
            u.seatMembers(u.world.x, u.world.z);
        };
        if (this.selectedUnit && this.carryTurnFrom) {
            // a turn shown while carried was never committed: back to the real one
            this.selectedUnit.setWallTurn(this.carryTurnFrom.rotated, this.carryTurnFrom.flipped);
            this.selectedUnit.faceClosestOf(this.opponentMechPositions(this.selectedUnit.team, this.selectedUnit));
        }
        this.carryTurnFrom = null;
        if (this.selectedUnit) restore(this.selectedUnit);
        for (const u of this.selectedGroup) restore(u);
    }

    /**
     * Repositioning is allowed in the round the pack was deployed — units,
     * extras and bought buildings alike. The scenario editor's sandbox moves
     * anything, any time.
     */
    /** units posted on this one (archers on a wall's walkway) */
    hasPosts(unit: Unit): boolean {
        return this.units.some((u) => u.hostUnitId === unit.id);
    }

    canReposition(unit: Unit): boolean {
        // a fixture (e.g. a battlement archer) is bolted to its building — not
        // on the grid at all, so there is nowhere for a drag to put it down
        if (isFixture(unit)) return false;
        // the board's own base building stands where the board puts it: scenarios
        // don't even store its spot, and the Stronghold carries its posted archers
        // (a bought one of the same type moves like any other)
        if (unit.baseAnchored) return false;
        // (its posted archers are no hindrance: the game re-seats them where it goes —
        // reseatStrongholdArchers, reseatWallPosts, reseatRiders)
        if (this.editorSandbox) return true;
        if (unit.deployedRound === this.currentRound) return true;
        return this.unitHasFreeRedeploy(unit);
    }

    /** Gale Gate etc. — reposition every round without Move Pack. */
    private unitHasFreeRedeploy(unit: Unit): boolean {
        if (!this.hasTech) return false;
        for (const tech of this.types.talentsOf(unit.type)) {
            if (tech.freeRedeploy && this.hasTech(unit.seat, unit.type.id, tech.id)) return true;
        }
        return false;
    }

    /** Type spread + Loose Rank talent adds (spawn-time member scatter). */
    private formationSpreadFor(seat: SeatId, type: UnitType): number {
        let spread = type.formationSpread ?? 0;
        if (!this.hasTech) return spread;
        for (const tech of this.types.talentsOf(type)) {
            if (!tech.formationSpreadAdd) continue;
            if (!this.hasTech(seat, type.id, tech.id)) continue;
            spread += tech.formationSpreadAdd;
        }
        return spread;
    }

    /**
     * What the local human may pick up and carry — their OWN seat's packs
     * only. In duo modes an ally AI shares the side but not the lane; the
     * human must never drag its packs (wrong lane, wrong purse).
     */
    isMovable(unit: Unit): boolean {
        // Only gate local dragging + hint plates; do *not* block move actions
        // arriving from the opponent side.
        return this.repositioningEnabled && unit.seat === this.localSeat && this.canReposition(unit);
    }

    /**
     * Right click on a pack: select it without picking it up (a left click picks it up at once).
     * False when nothing selectable is under the pointer, or something rides it already.
     */
    selectOnlyAtPointer(): boolean {
        const at = this.pointer;
        if (!at || !this.enabled || this.inputLocked || this.pendingType || this.pointerCarries) return false;
        const unit = this.pickUnitAt(at.x, at.y);
        if (!unit || unit.destroyed || !(unit.team === 'player' || this.enemyIntelVisible(unit))) return false;
        if (this.selectedUnit === unit && this.selectedGroup.length === 0) return true;
        const previous = this.selectedUnit;
        this.restoreSelectedView();
        this.selectedUnit = unit;
        this.selectedGroup = [];
        this.rectFormation = false;
        this.carryingSelected = false;
        this.onSelect?.(unit, previous);
        return true;
    }

    /** a left click selecting one of your packs picks it up at once (mouse and controller; not touch) */
    selectPicksUp: ((unit: Unit) => boolean) | null = null;
    /** this one takes two clicks to pick up, even when a buy or a drop left it selected already */
    pickUpNeedsTwoClicks: ((unit: Unit) => boolean) | null = null;
    /** the selected one was clicked since it was bought or put down (the first of those two clicks) */
    private clickedOnce: Unit | null = null;

    /** your own packs on the board (not walls, towers and other buildings) */
    ownPacks(): Unit[] {
        return this.units.filter((u) => u.seat === this.localSeat && !u.type.structure);
    }

    /** your main buildings still standing (Stronghold, Command Tower, Research Center — those the scenario gave you) */
    ownBaseBuildings(): Unit[] {
        return this.units.filter((u) => u.seat === this.localSeat && u.baseAnchored && !u.destroyed);
    }

    unitById(id: number): Unit | null {
        return this.units.find((u) => u.id === id) ?? null;
    }

    /**
     * First free valid spot for a new player pack, searching in rings
     * outward from the center of the player's main zone — resolved BEFORE
     * the buy action is created, so the action carries a concrete anchor.
     */
    findBuySpot(type: UnitType): Cell | null {
        return this.findStartSpot('player', type, this.localSeat);
    }

    /**
     * The same ring search from either side's zone center (deterministic,
     * rng-free). Both lockstep peers hold the identical board, so this is
     * trivially identical for either team on both clients.
     */
    findStartSpot(team: Team, type: UnitType, seat?: SeatId): Cell | null {
        // duo lanes: start the ring search from the seat's lane center so the
        // found spot lies inside the lane the zone check enforces
        const lane = seat !== undefined && seat >= 0 ? seatLane(this.roster, seat) : 'full';
        const centerCol =
            lane === 'full'
                ? Math.floor(this.map.cols / 2)
                : lane === 'left'
                  ? Math.floor(this.map.cols / 4)
                  : Math.floor((3 * this.map.cols) / 4);
        const near = team === 'player' ? !this.map.ownAtFar : this.map.ownAtFar;
        return this.searchSpotFrom(team, type, centerCol, this.map.zoneCenterRow(near), seat);
    }

    /**
     * Nearest zone-valid free anchor around a world point — touch buys drop
     * the pack near the current camera view instead of the zone center. The
     * anchor travels inside the dispatched action, so this stays lockstep-safe.
     */
    findBuySpotNear(type: UnitType, worldX: number, worldZ: number): Cell | null {
        const x = Math.max(-this.map.halfW + 1, Math.min(this.map.halfW - 1, worldX));
        const z = Math.max(-this.map.halfH + 1, Math.min(this.map.halfH - 1, worldZ));
        const center = this.map.worldToCell(new Vector3(x, 0, z));
        if (!center) return this.findStartSpot('player', type, this.localSeat);
        return this.searchSpotFrom('player', type, center.col, center.row, this.localSeat);
    }

    /** the shared ring search: nearest valid free anchor around a start cell */
    private searchSpotFrom(
        team: Team,
        type: UnitType,
        centerCol: number,
        centerRow: number,
        seat?: SeatId,
    ): Cell | null {
        const fp = this.footprintOf(type, false);
        const maxRadius = Math.max(this.map.cols, this.map.rows);
        for (let radius = 0; radius < maxRadius; radius++) {
            for (let dc = -radius; dc <= radius; dc++) {
                for (let dr = -radius; dr <= radius; dr++) {
                    if (Math.max(Math.abs(dc), Math.abs(dr)) !== radius) continue;
                    const anchor = this.centeredAnchor(type, false, {
                        col: centerCol + dc,
                        row: centerRow + dr,
                    });
                    const cells = this.coveredCells(fp, anchor);
                    const ok =
                        cells !== null &&
                        cells.every((c) => this.deployCellOk(team, c, type, seat) && this.cellFree(type, c, null)) &&
                        this.wallOverlapOk(type, cells, null);
                    if (ok) return anchor;
                }
            }
        }
        return null;
    }


    /**
     * Nearest free anchor for `type` around a world point — deterministic
     * ring search like {@link findStartSpot}, but ZONE-FREE: battle summons
     * may materialize anywhere on the board (safe zone is validated at
     * placement time, not here).
     */
    findSpotNearWorld(type: UnitType, x: number, z: number): Cell | null {
        const fp = this.footprintOf(type, false);
        const centerCol = Math.floor((x + this.map.halfW) / CELL);
        const centerRow = Math.floor((this.map.halfH - z) / CELL);
        const maxRadius = Math.max(this.map.cols, this.map.rows);
        for (let radius = 0; radius < maxRadius; radius++) {
            for (let dc = -radius; dc <= radius; dc++) {
                for (let dr = -radius; dr <= radius; dr++) {
                    if (Math.max(Math.abs(dc), Math.abs(dr)) !== radius) continue;
                    const anchor = this.centeredAnchor(type, false, {
                        col: centerCol + dc,
                        row: centerRow + dr,
                    });
                    const cells = this.coveredCells(fp, anchor);
                    if (cells && cells.every((c) => this.cellFree(type, c, null)) && this.wallOverlapOk(type, cells, null)) {
                        return anchor;
                    }
                }
            }
        }
        return null;
    }

    /** Middle click: pick up if needed, then rotate the selected movable pack. */
    /** true when {@link rotateSelected} would act: one own still-movable pack selected */
    get selectedRepositionable(): boolean {
        return (
            this.selectedGroup.length === 0 &&
            this.selectedUnit !== null &&
            this.isMovable(this.selectedUnit)
        );
    }

    /** the units of a multi-selection (formation or fixed group); empty for none or a single one */
    get selectionGroup(): readonly Unit[] {
        return this.selectedGroup;
    }

    /**
     * Where the selection stands — a group's packs, or the one pack — or, carried, would land:
     * each one's world shift from where it stands now (zero while it stays put). Null while the
     * carried selection is off the board (or a bought pack rides the cursor).
     */
    selectionSpots(): { unit: Unit; dx: number; dz: number }[] | null {
        const shift = (unit: Unit, anchor: Cell) => {
            const fp = this.footprintOf(unit.type, unit.rotated);
            const from = this.map.areaCenter(unit.cell, fp.cols, fp.rows);
            const to = this.map.areaCenter(anchor, fp.cols, fp.rows);
            return { unit, dx: to.x - from.x, dz: to.z - from.z };
        };
        const cell = this.pointer ? this.cellAt(this.pointer.x, this.pointer.y) : null;
        if (this.selectedGroup.length > 0) {
            if (!this.formationActive) return this.selectedGroup.map((unit) => ({ unit, dx: 0, dz: 0 }));
            if (!cell) return null;
            const center = this.groupCenterCell();
            const dc = cell.col - center.col;
            const dr = cell.row - center.row;
            return this.selectedGroup.map((unit) => shift(unit, { col: unit.cell.col + dc, row: unit.cell.row + dr }));
        }
        const unit = this.selectedUnit;
        if (!unit || this.pendingUnit) return null;
        if (!(this.carryingSelected && this.isMovable(unit))) return [{ unit, dx: 0, dz: 0 }];
        const landing = cell ? this.landingAnchor(unit.type, unit.rotated, cell, unit) : null;
        return landing ? [shift(unit, landing.anchor)] : null;
    }

    /** replaces the multi-selection (e.g. a wall that became a gate stays selected as the gate) */
    setSelectionGroup(units: readonly Unit[]): void {
        this.setSelection(units.filter((u) => this.units.includes(u) && this.selectableOwn(u)), false);
    }

    /** an own unit the rubber band / Shift+click may take: not a fixture (a posted archer is part of its wall) */
    private selectableOwn(u: Unit): boolean {
        return (
            u.team === 'player' &&
            u.seat === this.localSeat &&
            !u.destroyed &&
            !u.gridless &&
            !isFixture(u) &&
            u.hostUnitId === null
        );
    }

    /**
     * The new selection: none → deselect; one → selected on its own (its own
     * panel) unless `formationOfOne` (the rubber band's lone movable pack drops
     * as a formation, as ever); more → a group, a formation when all can move.
     */
    private setSelection(units: readonly Unit[], formationOfOne: boolean): void {
        const previous = this.selectedUnit;
        this.restoreSelectedView();
        this.carryingSelected = false;
        if (units.length === 0) {
            this.deselect();
            return;
        }
        const allMovable = units.every((u) => this.isMovable(u));
        // buildings that take two clicks: this was the first, a click on one of them picks them all up
        const waits = units.some((u) => !!this.pickUpNeedsTwoClicks?.(u));
        if (units.length === 1 && !(formationOfOne && allMovable && !waits)) {
            this.selectedUnit = units[0]!;
            this.selectedGroup = [];
            this.rectFormation = false;
            this.clickedOnce = units[0]!;
            if (previous !== units[0]) this.onSelect?.(units[0]!, previous);
            return;
        }
        this.selectedUnit = units[0]!;
        this.selectedGroup = [...units];
        this.rectFormation = allMovable && !waits;
    }

    /** Shift+click: the unit joins the selection, or leaves it when already in */
    private toggleInSelection(unit: Unit): void {
        const base =
            this.selectedGroup.length > 0
                ? [...this.selectedGroup]
                : this.selectedUnit && this.selectableOwn(this.selectedUnit)
                  ? [this.selectedUnit]
                  : [];
        const i = base.indexOf(unit);
        if (i >= 0) base.splice(i, 1);
        else base.push(unit);
        this.setSelection(base, false);
    }

    /** picks up the selected pack so it rides the pointer (the touch Move button) */
    pickUpSelected(): void {
        if (!this.enabled || !this.selectedRepositionable) return;
        this.carryingSelected = true;
    }

    rotateSelected(): void {
        // a bought extra still on the cursor turns before it is placed
        if (this.pendingType && this.pendingUnit) {
            if (!this.enabled) return;
            if (this.pendingType.wall) {
                this.turnWallLine();
                return;
            }
            this.pendingRotated = !this.pendingRotated;
            this.pendingUnit.setRotated(this.pendingRotated);
            return;
        }
        if (this.selectedGroup.length > 0) {
            this.rotateGroup();
            return;
        }
        const unit = this.selectedUnit;
        // the line just built, and no supply left for another wall in hand
        if (!unit && this.enabled && this.lastWallLine.length > 0) {
            this.turnWallLine();
            return;
        }
        if (!unit || unit.team === 'horde' || !this.enabled || !this.isMovable(unit)) return;
        // it rides the cursor turned — committed only when dropped (see carryTurnFrom)
        if (!this.carryingSelected) this.carryingSelected = true;
        this.carryTurnFrom ??= { rotated: unit.rotated, flipped: unit.flipped };
        const next = unit.type.wall ? nextWallTurn(unit.rotated, unit.flipped) : { rotated: !unit.rotated, flipped: unit.flipped };
        unit.setWallTurn(next.rotated, next.flipped);
        unit.faceClosestOf(this.opponentMechPositions(unit.team, unit));
    }

    /** true when {@link rotateSelected} would turn a multi-selection: something in it can still move */
    get groupRotatable(): boolean {
        return this.enabled && this.selectedGroup.some((u) => this.isMovable(u));
    }

    /**
     * A multi-selection: every member that can still move turns on its own
     * spot, about its own middle — at once, carried or not. All or none; when a
     * quarter turn doesn't fit, the next one that does (walls joined at a
     * corner turn their fronts round).
     */
    private rotateGroup(): void {
        if (!this.enabled) return;
        const units = this.selectedGroup.filter((u) => this.isMovable(u));
        for (let quarters = 1; quarters <= 3; quarters++) {
            const turns = units.map((u): UnitTurn => {
                let turn = { rotated: u.rotated, flipped: u.flipped };
                for (let i = 0; i < quarters; i++) turn = u.type.wall ? nextWallTurn(turn.rotated, turn.flipped) : { rotated: !turn.rotated, flipped: turn.flipped };
                const fp = this.footprintOf(u.type, u.rotated);
                const middle = { col: u.cell.col + Math.floor((fp.cols - 1) / 2), row: u.cell.row + Math.floor((fp.rows - 1) / 2) };
                return { unitId: u.id, anchor: this.centeredAnchor(u.type, turn.rotated, middle), ...turn };
            });
            // (packs have two turns only: after two quarters nothing has changed)
            const changes = turns.some((turn, i) => turn.rotated !== units[i]!.rotated || turn.flipped !== units[i]!.flipped);
            if (!changes || (quarters < 3 && !this.turnsFit(turns))) continue;
            // (the last one goes out either way: refused, it sounds so)
            this.dispatch?.({ kind: 'rotateGroup', team: 'player', turns });
            return;
        }
    }

    /** whether these units can all stand so together */
    private turnsFit(turns: readonly UnitTurn[]): boolean {
        const group = turns.map((turn) => this.unitById(turn.unitId));
        if (!group.every((u): u is Unit => !!u)) return false;
        const packs = new Set<string>();
        const wallKeys = new Set<string>();
        /** (these may share their tiles with walls) */
        const towers = new Set<string>();
        const walls: WallTiles[] = [];
        for (const [i, turn] of turns.entries()) {
            const u = group[i]!;
            const cells = this.coveredCells(this.footprintOf(u.type, turn.rotated), turn.anchor);
            if (!cells || !cells.every((c) => this.deployCellOk(u.team, c, u.type, u.seat) && this.cellFree(u.type, c, u, group))) return false;
            if (u.type.wall) {
                if (!this.wallOverlapOk(u.type, cells, u, group, walls)) return false;
                walls.push(wallTiles(cells));
                for (const c of cells) wallKeys.add(cellKey(c));
            } else if (!u.type.extra || isTower(u.type)) {
                // (the group left itself out above: no two packs of it on one tile)
                for (const c of cells) {
                    if (packs.has(cellKey(c))) return false;
                    packs.add(cellKey(c));
                    if (isTower(u.type)) towers.add(cellKey(c));
                }
            }
        }
        return ![...packs].some((key) => wallKeys.has(key) && !towers.has(key));
    }

    /** Turns several units at once, each onto its anchor — all or none (dispatcher-only). */
    turnUnits(turns: readonly UnitTurn[]): boolean {
        if (!this.turnsFit(turns)) return false;
        const units = turns.map((turn) => this.unitById(turn.unitId)!);
        for (const u of units) this.release(u);
        turns.forEach((turn, i) => {
            const u = units[i]!;
            const fp = this.footprintOf(u.type, turn.rotated);
            u.setWallTurn(turn.rotated, turn.flipped);
            u.moveTo(turn.anchor, this.map.areaCenter(turn.anchor, fp.cols, fp.rows));
            if (!u.type.extra) for (const c of this.coveredCells(fp, turn.anchor)!) this.occupied.set(cellKey(c), u);
        });
        for (const u of units) {
            u.faceClosestOf(this.opponentMechPositions(u.team, u));
            this.stampSandUnder(u);
        }
        return true;
    }

    /** Rotates a pack, in place or onto `anchor` (dispatcher-only). */
    rotateUnit(unit: Unit, anchor: Cell = unit.cell, turn?: { rotated: boolean; flipped: boolean }): boolean {
        // a wall walks its four quarter turns (which side its back is on matters);
        // `turn` sets one outright (a carried pack's drop, undo)
        const next =
            turn ??
            (unit.type.wall ? nextWallTurn(unit.rotated, unit.flipped) : { rotated: !unit.rotated, flipped: unit.flipped });
        const rotated = next.rotated;

        const fp = this.footprintOf(unit.type, rotated);
        const cells = this.coveredCells(fp, anchor);
        const fits = (c: Cell) =>
            this.deployCellOk(unit.team, c, unit.type, unit.seat) && this.cellFree(unit.type, c, unit);
        if (!cells || !cells.every(fits) || !this.wallOverlapOk(unit.type, cells, unit)) return false;
        this.release(unit);
        unit.setWallTurn(rotated, next.flipped);
        unit.moveTo(anchor, this.map.areaCenter(anchor, fp.cols, fp.rows));
        if (!unit.type.extra) for (const c of cells) this.occupied.set(cellKey(c), unit);
        unit.faceClosestOf(this.opponentMechPositions(unit.team, unit));
        this.stampSandUnder(unit);
        return true;
    }

    /** true when any tile under the pack sits in the flank strips (mechs only) */
    isOnFlank(unit: Unit): boolean {
        const team = unit.team;
        // `gridless` first: this reads unit.cell, and a pack spawned into the
        // world carries a {0,0} placeholder there. Cell (0,0) is a flank tile
        // once the flanks unlock in round 2, so a Stronghold archer was being
        // told to march in from the edge of the board — pinned at battlement
        // height the whole way, which is a man walking through the air.
        if (unit.gridless || team === 'horde' || unit.type.structure || unit.type.extra) {
            return false;
        }
        const cells = this.coveredCells(this.footprintOf(unit.type, unit.rotated), unit.cell);
        if (!cells) return false;
        return cells.some((c) => this.map.isFlankDeployCell(c, team));
    }

    /** a tile a team may deploy on */
    private zoneCell(team: Team, cell: Cell): boolean {
        return team === 'player' ? this.map.isPlayerCell(cell) : this.map.isEnemyCell(cell);
    }

    /** zone check plus type rules — board extras (walls too) may not sit on flank strips; see WALLS_KEEP_A_LINE */
    private deployCellOk(team: BattleTeam, cell: Cell, type: UnitType, seat?: SeatId): boolean {
        if (team === 'horde') return false; // the horde never deploys — it spawns free at battle start
        if (!this.zoneCell(team, cell)) return false;
        if (type.extra && this.map.isFlankDeployCell(cell, team)) return false;
        // walls may keep a tile from the other side: off the frontline, and off the column beside a flank strip
        if (WALLS_KEEP_A_LINE && type.wall && (this.map.isFrontlineCell(cell, team) || this.map.isFlankEdgeCell(cell))) return false;
        return this.laneOk(seat, cell);
    }

    /** which lane of its side's zone a seat owns ('full' when alone on its side) */
    laneOf(seat: SeatId): 'full' | 'left' | 'right' {
        return seat >= 0 && seat < this.roster.length ? seatLane(this.roster, seat) : 'full';
    }

    /**
     * Duo modes: a seat that shares its side owns one vertical lane of the
     * zone (left/right half in canonical columns). Solo seats own it all.
     */
    private laneOk(seat: SeatId | undefined, cell: Cell): boolean {
        if (seat === undefined || seat < 0) return true;
        const lane = seatLane(this.roster, seat);
        if (lane === 'full') return true;
        const midCol = Math.floor(this.map.cols / 2);
        return lane === 'left' ? cell.col < midCol : cell.col >= midCol;
    }

    /** Could this seat put `type` at `anchor` right now (its zone, free tiles)? — for AI planning */
    canPlaceAt(team: Team, seat: SeatId, type: UnitType, anchor: Cell, rotated: boolean): boolean {
        const cells = this.coveredCells(this.footprintOf(type, rotated), anchor);
        return (
            cells !== null &&
            cells.every((c) => this.deployCellOk(team, c, type, seat) && this.cellFree(type, c, null)) &&
            this.wallOverlapOk(type, cells, null)
        );
    }

    /**
     * Zone-validated placement for a buy action: the anchor must lie fully
     * in the buyer's territory and be free; spawning charges the cost.
     * Board extras take no space, so only the zone matters for them.
     */
    placeUnit(team: Team, type: UnitType, anchor: Cell, rotated: boolean, seat?: SeatId): Unit | null {
        const cells = this.coveredCells(this.footprintOf(type, rotated), anchor);
        const valid =
            cells !== null &&
            cells.every(
                (c) => this.deployCellOk(team, c, type, seat) && this.cellFree(type, c, null),
            ) &&
            this.wallOverlapOk(type, cells, null);
        return valid ? this.spawn(type, anchor, team, rotated, false, seat) : null;
    }

    /** Places a unit with its footprint anchored at `anchor` (no zone validation — callers validate). */
    spawn(
        type: UnitType,
        anchor: Cell,
        team: BattleTeam,
        rotated = false,
        free = false,
        seat?: SeatId,
    ): Unit | null {
        const fp = this.footprintOf(type, rotated);
        const cells = this.coveredCells(fp, anchor);
        if (!cells) return null;
        if (!type.extra && cells.some((c) => this.occupied.has(cellKey(c)))) return null;
        const actorSeat = team === 'horde' ? -1 : (seat ?? primarySeatOf(this.roster, team));
        // horde units are always free — they have no economy to charge
        if (!free && (team === 'horde' || !this.economy.charge(actorSeat, type))) return null;
        const unit = new Unit(
            type,
            anchor,
            team,
            this.map.areaCenter(anchor, fp.cols, fp.rows),
            rotated,
            this.formationSpreadFor(actorSeat, type) || undefined,
        );
        unit.seat = actorSeat;
        // Canonical per-seat id: counter*rosterLength+seat. For the classic
        // 2-seat roster this is byte-identical to the old team-parity
        // formula (seat 0 ⟺ old player-id space, seat 1 ⟺ old enemy-id
        // space) — no behavior change there. Horde ids live far above this
        // space (never collide, no seat encoding needed — horde is always
        // locally derived, identical on every client by construction).
        if (team === 'horde') {
            unit.id = HORDE_ID_BASE + ++this.nextHordeId;
        } else {
            this.nextUnitId[actorSeat] = (this.nextUnitId[actorSeat] ?? 0) + 1;
            unit.id = this.nextUnitId[actorSeat]! * this.roster.length + actorSeat;
        }
        unit.deployedRound = this.currentRound;
        // board extras take no space on the grid
        if (!type.extra) for (const c of cells) this.occupied.set(cellKey(c), unit);
        this.units.push(unit);
        this.scene.add(unit.view);
        // core rule: every mech faces the closest individual enemy mech it
        // could be aware of — from snapshotted enemy intel, or the enemy's
        // command towers when nothing else is visible
        unit.faceClosestOf(this.opponentMechPositions(team, unit));
        this.stampSandUnder(unit);
        return unit;
    }

    /**
     * Free-world spawn — no grid cell, no occupancy bookkeeping, no economy
     * charge. Used for horde ring packs and for production-tech reserves
     * (which must not clog the board with 50 dormant footprints). Defaults
     * to horde; pass the parent's team/seat so player-owned producers birth
     * allies, not a third faction.
     */
    spawnAtWorld(
        type: UnitType,
        x: number,
        z: number,
        team: BattleTeam = 'horde',
        seat?: SeatId,
    ): Unit {
        // `cell` is stored on Unit but never read for rendering — only
        // `world` (below) positions the mesh/formation — so a placeholder
        // is fine for a unit that never occupies a grid cell at all
        const actorSeat = team === 'horde' ? -1 : (seat ?? primarySeatOf(this.roster, team));
        const unit = new Unit(type, { col: 0, row: 0 }, team, new Vector3(x, 0, z), false);
        // that {0,0} cell is a placeholder, not a position — anything drawing
        // from a unit's cell has to know not to trust it
        unit.gridless = true;
        unit.seat = actorSeat;
        if (team === 'horde') {
            unit.id = HORDE_ID_BASE + ++this.nextHordeId;
        } else {
            this.nextUnitId[actorSeat] = (this.nextUnitId[actorSeat] ?? 0) + 1;
            unit.id = this.nextUnitId[actorSeat]! * this.roster.length + actorSeat;
        }
        unit.deployedRound = this.currentRound;
        this.units.push(unit);
        this.scene.add(unit.view);
        unit.faceClosestOf(this.opponentMechPositions(team, unit));
        return unit;
    }

    /** Soft rounded pad under base buildings (matches footprint; packs leave none). */
    private stampSandUnder(unit: Unit): void {
        const t = unit.type;
        if (!t.structure || t.extra || t.flying || this.dryRun) return;
        const fp = this.footprintOf(t, unit.rotated);
        const w = this.map.sandStampWeight(t);
        const scale = t.sandPadScale ?? 1;
        this.map.stampSandFootprint(unit.world.x, unit.world.z, fp.cols, fp.rows, 0.2 * w, scale);
    }

    /** Re-stamp every ground pack (after clearing sand wear at round start). */
    restampGroundSand(): void {
        for (const u of this.units) this.stampSandUnder(u);
        this.map.flushSandMask(performance.now(), true);
    }

    /**
     * A valid spot for an enemy unit in its zones, with a formation
     * instinct: melee prefers the front line (low rows, toward the player),
     * ranged prefers the back. Search only — the AI dispatches a buy action
     * with the result. Randomness comes from the match RNG for determinism.
     */
    findEnemySpot(type: UnitType, rng: () => number): { anchor: Cell; rotated: boolean } | null {
        return this.findAiSpot('enemy', this.roster.findIndex((s) => s.team === 'enemy'), type, rng);
    }

    /** tiles each AI seat keeps its packs off (its wall plan, see aiWalls) — AI spot searches only */
    private readonly aiAvoid = new Map<SeatId, ReadonlySet<string>>();

    /** the tiles `seat`'s AI keeps its packs off from now on (replaces the last set) */
    setAiAvoid(seat: SeatId, cells: ReadonlySet<string>): void {
        this.aiAvoid.set(seat, cells);
    }

    /** whether a pack of `type` at `anchor` would stand on a tile `seat`'s AI keeps free */
    aiAvoidsAt(seat: SeatId, type: UnitType, anchor: Cell, rotated: boolean): boolean {
        const avoid = this.aiAvoid.get(seat);
        if (!avoid || avoid.size === 0 || type.extra) return false;
        const cells = this.coveredCells(this.footprintOf(type, rotated), anchor);
        return !!cells && cells.some((c) => avoid.has(cellKey(c)));
    }

    /**
     * A valid AI spot for any seat: random scan of that seat's zone (lane-
     * restricted in duo modes), melee toward the front, ranged toward the
     * back (or, `random`, the first spot found), flanks avoided (the AI doesn't understand the spawn tax), and
     * off the tiles its wall plan keeps free.
     */
    findAiSpot(
        team: Team,
        seat: SeatId,
        type: UnitType,
        rng: () => number,
        /** the first spot found, wherever it is (unturned) */
        random = false,
    ): { anchor: Cell; rotated: boolean } | null {
        const preferFront = type.range < 10;
        // "front" (toward the middle) is a higher row for the near-edge side,
        // a lower row for the far-edge side
        const frontIsHigherRow = (team === 'player') !== this.map.ownAtFar;
        let best: { anchor: Cell; rotated: boolean } | null = null;
        let found = 0;
        for (let attempt = 0; attempt < (random ? 400 : 80) && found < (random ? 1 : 4); attempt++) {
            const rotated = !random && rng() < 0.5;
            const fp = this.footprintOf(type, rotated);
            const anchor = {
                col: Math.floor(rng() * (this.map.cols - fp.cols + 1)),
                row: Math.floor(rng() * (this.map.rows - fp.rows + 1)),
            };
            // its zone, free — and off the flanks: the AI doesn't understand the
            // flank-spawn tax yet, its units would arrive at 1 hp unaware
            if (!this.aiSpotOk(team, seat, type, anchor, rotated)) continue;
            if (this.aiAvoidsAt(seat, type, anchor, rotated)) continue;
            found++;
            const frontward = (a: Cell, b: Cell) =>
                frontIsHigherRow ? a.row > b.row : a.row < b.row;
            if (
                !best ||
                (preferFront ? frontward(anchor, best.anchor) : frontward(best.anchor, anchor))
            ) {
                best = { anchor, rotated };
            }
        }
        return best;
    }

    /**
     * A spot the AI may buy `type` on: its zone and lane, free, off the flank
     * strips (findAiSpot's rules). The Learner's plan search checks with it.
     */
    aiSpotOk(team: Team, seat: SeatId, type: UnitType, anchor: Cell, rotated: boolean): boolean {
        const cells = this.coveredCells(this.footprintOf(type, rotated), anchor);
        if (!cells) return false;
        if (!cells.every((c) => this.deployCellOk(team, c, type, seat) && this.cellFree(type, c, null))) return false;
        if (!this.wallOverlapOk(type, cells, null)) return false;
        return !cells.some((c) => this.map.isFlankDeployCell(c, team));
    }

    /** the allowed spot nearest `near`, ring by ring out to `radius` tiles, or null */
    aiSpotNear(team: Team, seat: SeatId, type: UnitType, near: Cell, rotated: boolean, radius = 12): Cell | null {
        const c0 = Math.round(near.col);
        const r0 = Math.round(near.row);
        for (let r = 0; r <= radius; r++) {
            for (let dc = -r; dc <= r; dc++) {
                for (let dr = -r; dr <= r; dr++) {
                    if (Math.max(Math.abs(dc), Math.abs(dr)) !== r) continue;
                    const anchor = { col: c0 + dc, row: r0 + dr };
                    if (this.aiSpotOk(team, seat, type, anchor, rotated)) return anchor;
                }
            }
        }
        return null;
    }

    /**
     * The tiles a seat deploys on (its lane of its side's zone, flank strips
     * left out), as bounds, and which row edge faces the enemy.
     */
    aiZone(team: Team, seat: SeatId): { colMin: number; colMax: number; rowMin: number; rowMax: number; frontRow: number; backRow: number } {
        let colMin = Infinity;
        let colMax = -Infinity;
        let rowMin = Infinity;
        let rowMax = -Infinity;
        for (let col = 0; col < this.map.cols; col++) {
            for (let row = 0; row < this.map.rows; row++) {
                const c = { col, row };
                if (!this.zoneCell(team, c) || !this.laneOk(seat, c) || this.map.isFlankDeployCell(c, team)) continue;
                colMin = Math.min(colMin, col);
                colMax = Math.max(colMax, col);
                rowMin = Math.min(rowMin, row);
                rowMax = Math.max(rowMax, row);
            }
        }
        // as findAiSpot: "front" (toward the middle) is a higher row for the near-edge side
        const frontIsHigherRow = (team === 'player') !== this.map.ownAtFar;
        return { colMin, colMax, rowMin, rowMax, frontRow: frontIsHigherRow ? rowMax : rowMin, backRow: frontIsHigherRow ? rowMin : rowMax };
    }

    /** Puts a removed pack back on its committed spot (sell-action undo). */
    restoreUnit(unit: Unit): void {
        const ghost = this.intelGhosts.get(unit.id);
        if (ghost) {
            getUnitInstanceRenderer()?.unregisterUnit(ghost);
            this.scene.remove(ghost.view);
            this.intelGhosts.delete(unit.id);
        }
        this.units.push(unit);
        if (!unit.type.extra && unit.hostUnitId === null) {
            // extras never occupy tiles, nor does a unit posted on a building (spawned off
            // the grid, its cell a placeholder) — writing them here would corrupt the grid
            const fp = this.footprintOf(unit.type, unit.rotated);
            for (const c of this.coveredCells(fp, unit.cell)!) this.occupied.set(cellKey(c), unit);
        }
        this.scene.add(unit.view);
        this.stampSandUnder(unit);
    }

    /**
     * Removes a unit for good — it never comes back (an undone buy): its slots in
     * the shared instance pools go too. {@link removeUnit} keeps them, as a sold pack
     * may return ({@link restoreUnit}). The AI's plan tests buy and undo packs by the
     * hundred, so a kept slot per undone buy filled a pool (goblins drawn invisible).
     */
    discardUnit(unit: Unit): void {
        getUnitInstanceRenderer()?.unregisterUnit(unit);
        this.removeUnit(unit);
    }

    /** Removes a unit from the board (a sell — {@link restoreUnit} may bring it back). */
    removeUnit(unit: Unit): void {
        if (this.isFogged(unit) && this.intelSnapshot.has(unit.id) && !this.intelGhosts.has(unit.id)) {
            this.ensureSoldGhost(this.intelSnapshot.get(unit.id)!);
        }
        this.selectedGroup = this.selectedGroup.filter((u) => u !== unit);
        if (this.selectedUnit === unit) this.selectedUnit = this.selectedGroup[0] ?? null;
        this.release(unit);
        this.scene.remove(unit.view);
        const i = this.units.indexOf(unit);
        if (i >= 0) this.units.splice(i, 1);
    }

    /** Reveals everything (battle is about to start — all placements become visible). */
    revealAll(): void {
        this.intelFog = false;
        this.intelSnapshot.clear();
        this.clearIntelGhosts();
        for (const u of this.units) {
            u.revealed = true;
            this.setPackVisible(u, true);
            u.view.position.copy(u.world);
            this.restoreUnitFacing(u);
            u.refreshLevelBadge();
        }
    }

    /** Re-runs the facing rule for every unit (used after the board resets between rounds). */
    refaceAll(): void {
        for (const u of this.units) {
            // the hovering rocket is a structure that DOES aim (see
            // faceClosestOf's own guard) — skipping it here left the one
            // turnable building seeded from whatever fogged view deployment
            // last gave it
            if (u.type.structure && !u.type.rocket) continue;
            u.faceClosestOf(this.opponentMechPositions(u.team, u));
        }
    }

    /** Flyers sit near the ground; packs may be repositioned. */
    beginDeployment(): void {
        for (const u of this.units) {
            u.setDeployment(true);
            u.seatMembers();
        }
    }

    /** Flyers climb to combat altitude. Rockets are already there — reseat so they stay. */
    beginBattle(): void {
        for (const u of this.units) {
            u.setDeployment(false);
            // rockets are already at combat altitude, and a pinned pack owns an
            // absolute Y of its own — both must be re-seated rather than left
            // to the ground-hugging path
            if (u.type.rocket || u.pinnedY != null) u.seatMembers();
        }
    }

    /** what this pack's load carries — fire, frost, acid (its runes / talents: the catapult's stone is tinted for it in its bucket; set by the game) */
    loadElement: (unit: Unit) => 'fire' | 'frost' | 'acid' | 'hex' | null = () => null;

    /** whether this pack has a ladder to carry (rune or talent; set by the game) */
    carriesLadder: (unit: Unit) => boolean = () => false;

    update(timeSeconds: number, dtSeconds: number): void {
        for (const unit of this.units) {
            unit.tickFlight(dtSeconds);
            unit.update(timeSeconds);
            // the load it carries (the catapult: one ball, or grapeshot once that talent is owned)
            const altTech = altLoadTechOf(unit.type.modelId ?? unit.type.id);
            if (altTech) {
                const alt = this.hasTech?.(unit.seat, unit.type.id, altTech) ?? false;
                const ember = this.loadElement(unit);
                for (const m of unit.members) {
                    setInstancedSkinAlt(m.mesh, alt);
                    setInstancedSkinEmber(m.mesh, ember);
                }
            }
            // in battle the sim shows it (showLadders)
            if (unit.inDeployment && unit.team === 'player') {
                showCarriedLadder(unit.view, this.carriesLadder(unit) ? (unit.members[0]?.mesh ?? null) : null, carriedLadderSize(unit.type.collisionRadius));
            }
        }
        this.updateMovablePlates(timeSeconds);
        this.updateStatusBadges();
        // intel fog snaps views to committed/snapshot poses — must run BEFORE
        // markers so a carried pack's cursor ride is not overwritten
        this.applyIntelFog();
        this.updateMarkers(timeSeconds);
        this.carryPostsAlong();
        this.updateLevelArrows(timeSeconds);
        this.updateTutorialPlaceTargets(timeSeconds);
        this.updateTutorialWorldMarkers(timeSeconds);
    }

    /**
     * The posted units of a picked-up tower, wall or carrier ride the cursor with it. Views only:
     * their real spot follows the host's once the move is done.
     */
    private carryPostsAlong(): void {
        if (!this.enabled) return;
        for (const u of this.units) {
            if (u.hostUnitId === null || this.isFogged(u)) continue;
            const host = this.unitById(u.hostUnitId);
            if (!host) continue;
            const at = host.view.position;
            const dx = at.x - host.world.x;
            const dz = at.z - host.world.z;
            // they stand at a fixed height, so the hills are added here: those under the host's
            // middle, on a wall (it follows the ground along its length) those under the post
            const from = host.type.wall ? u.world : host.world;
            const rise = dx === 0 && dz === 0 ? 0 : host.seatYAt(from.x + dx, from.z + dz) - host.seatYAt(from.x, from.z);
            u.view.position.set(u.world.x + dx, u.world.y + at.y - host.world.y + rise, u.world.z + dz);
        }
    }

    /**
     * Glowing circles at fixed world positions (spell placement hints).
     * Geometry is draped over terrain like footprint plates / oil disks.
     */
    setTutorialWorldZones(
        zones: readonly { x: number; z: number; radius: number; filled?: boolean }[],
    ): void {
        this.clearTutorialWorldZones();
        for (const zone of zones) {
            const material = new MeshBasicMaterial({
                color: zone.filled ? VALID_COLOR : SELECT_COLOR,
                transparent: true,
                opacity: 0.55,
                side: DoubleSide,
                depthWrite: false,
            });
            const mesh = new Mesh(drapeDiskGeometry(zone.x, zone.z, zone.radius), material);
            mesh.frustumCulled = false;
            mesh.renderOrder = DRAPE_RENDER_ORDER;
            setDrapedMeshPosition(mesh, zone.x, zone.z);
            this.scene.add(mesh);
            this.tutorialWorldMarkers.push({
                mesh,
                material,
                x: zone.x,
                z: zone.z,
                radius: zone.radius,
                filled: !!zone.filled,
            });
        }
    }

    /**
     * Show glowing pads the tutorial asks the player to occupy.
     * `filled` switches the plate to a steady green “done” tint.
     */
    setTutorialPlaceTargets(
        targets: readonly { anchor: Cell; cols: number; rows: number; filled?: boolean }[],
    ): void {
        this.clearTutorialPlaceTargets();
        for (const t of targets) {
            const material = new MeshBasicMaterial({
                color: t.filled ? VALID_COLOR : SELECT_COLOR,
                transparent: true,
                opacity: 0.55,
                side: DoubleSide,
                depthWrite: false,
                ...GROUND_DECAL_OFFSET,
            });
            const geo = new PlaneGeometry(1, 1);
            geo.rotateX(-Math.PI / 2);
            const mesh = new Mesh(geo, material);
            mesh.renderOrder = 10;
            this.scene.add(mesh);
            this.tutorialTargetPlates.push({
                mesh,
                material,
                anchor: { ...t.anchor },
                fp: { cols: t.cols, rows: t.rows },
                filled: !!t.filled,
            });
        }
    }

    /** Drop the forced-pad plates only (world circles keep standing). */
    clearTutorialPlaceTargets(): void {
        for (const t of this.tutorialTargetPlates) {
            this.scene.remove(t.mesh);
            t.mesh.geometry.dispose();
            t.material.dispose();
        }
        this.tutorialTargetPlates.length = 0;
    }

    /** Drop the world circles only (pad plates keep standing). */
    clearTutorialWorldZones(): void {
        for (const z of this.tutorialWorldMarkers) {
            this.scene.remove(z.mesh);
            z.mesh.geometry.dispose();
            z.material.dispose();
        }
        this.tutorialWorldMarkers.length = 0;
    }

    /** Every tutorial ground marker off — pads and circles alike. */
    clearTutorialTargets(): void {
        this.clearTutorialPlaceTargets();
        this.clearTutorialWorldZones();
    }

    private updateTutorialWorldMarkers(timeSeconds: number): void {
        for (const m of this.tutorialWorldMarkers) {
            const color = m.filled ? VALID_COLOR : SELECT_COLOR;
            const pulse = this.pulse(timeSeconds);
            m.material.color.setHex(color);
            m.material.opacity = m.filled ? 0.5 : 0.35 + 0.25 * pulse;
            // Keep origin on relief (transparent sort uses object position).
            setDrapedMeshPosition(m.mesh, m.x, m.z);
        }
    }

    private updateTutorialPlaceTargets(timeSeconds: number): void {
        for (const t of this.tutorialTargetPlates) {
            const center = this.map.areaCenter(t.anchor, t.fp.cols, t.fp.rows);
            this.placeFootprintPlate(
                t.mesh,
                t.material,
                center,
                t.fp,
                t.filled ? VALID_COLOR : SELECT_COLOR,
                timeSeconds,
                !t.filled,
                0.05,
            );
        }
    }

    private pulse(t: number): number {
        return 0.5 + 0.5 * Math.sin(t * 5.5);
    }

    /** the footprint plates drawn since the last take — the grass clears under them */
    private groundPlates: { x: number; z: number; halfX: number; halfZ: number }[] = [];

    /** the footprint plates placed since the last call (green deploy plates, hover, tutorial pads) */
    takeGroundPlates(): { x: number; z: number; halfX: number; halfZ: number }[] {
        const out = this.groundPlates;
        this.groundPlates = [];
        return out;
    }

    /** a pack owner's colour, as on its health bar and in the details pane (no pack: the local seat's) */
    private ownerHex(unit: Unit | null): number {
        if (!unit) return colorForUnit('player', isSecondarySeat(this.roster, this.localSeat)).hex;
        return colorForUnit(unit.team, unit.team === 'horde' ? false : isSecondarySeat(this.roster, unit.seat)).hex;
    }

    /** how much wider a building stands than at level 1, at the level this player knows of */
    private plateGrowth(unit: Unit): number {
        if (!unit.type.structure) return 1;
        return unit.visualMeshScale(this.shownLevel(unit)) / unit.visualMeshScale(1);
    }

    private placeFootprintPlate(
        mesh: Mesh,
        material: MeshBasicMaterial,
        center: { x: number; z: number },
        fp: GridExtent,
        color: number,
        timeSeconds: number,
        animated: boolean,
        y = 0.04,
        /** pinned posts (a Stronghold archer on its battlements): flat, just above the pad it stands on */
        pinnedY?: number,
        /** framed plates: whose colour the rim takes (default: the local seat's) */
        owner?: Unit | null,
    ): void {
        const pulse = this.pulse(timeSeconds);
        // the frame plate fills its cells (the rim marks the edge) and animates in its
        // shader (a wave), not by breathing in size
        const framed = material.userData.selectPlate as SelectPlateUniforms | undefined;
        const edge = framed ? 1 : animated ? 0.96 + 0.04 * pulse : 0.94;
        // tessellated per tile on the same lattice as the ground mesh, then
        // draped over the relief — so it hugs the terrain and units occlude it
        // a levelled building outgrows its tiles and would stand on its whole plate: that grows along
        const grown = owner ? this.plateGrowth(owner) : 1;
        const fpKey = `${fp.cols}x${fp.rows}x${grown}`;
        if (mesh.userData.fpKey !== fpKey) {
            mesh.geometry.dispose();
            // whole tiles more on each side (they stay on the lattice), cut to size below
            const more = 2 * Math.ceil((Math.max(fp.cols, fp.rows) * (grown - 1)) / 2);
            const cols = fp.cols + more;
            const rows = fp.rows + more;
            const geo = new PlaneGeometry(cols * CELL, rows * CELL, cols * 2, rows * 2);
            geo.rotateX(-Math.PI / 2);
            mesh.geometry = geo;
            mesh.userData.fpKey = fpKey;
            // the untouched lattice (x, z per vertex): the rim inset below moves vertices
            mesh.userData.fpLattice = Float32Array.from(
                { length: geo.attributes.position!.count * 2 },
                (_, k) => (k % 2 === 0 ? geo.attributes.position!.getX(k >> 1) : geo.attributes.position!.getZ(k >> 1)),
            );
        }
        const lattice = mesh.userData.fpLattice as Float32Array;
        const pos = mesh.geometry.attributes.position!;
        const onBuilding = pinnedY !== undefined;
        const anchorY = onBuilding ? pinnedY : this.map.heightAt(center.x, center.z);
        // The plate's vertices sit exactly on the ground mesh's nodes (same 2 wu lattice, same
        // triangle diagonals), so every triangle lies IN the ground's own triangle and the depth
        // offset on the material keeps it on top. Only the rim moves inward for the inset — the
        // old uniform scale slid every vertex off the lattice, and on a slope the plate's
        // triangles cut through the ground's, flickering in a fine 2x2 pattern.
        const halfX = (fp.cols * CELL * grown) / 2;
        const halfZ = (fp.rows * CELL * grown) / 2;
        const uv = mesh.geometry.attributes.uv!;
        // the grass lies down under the plates, so they read (see takeGroundPlates)
        if (!onBuilding) this.groundPlates.push({ x: center.x, z: center.z, halfX, halfZ });
        const insetX = halfX * (1 - edge);
        const insetZ = halfZ * (1 - edge);
        for (let i = 0; i < pos.count; i++) {
            if (onBuilding) {
                pos.setY(i, 0); // stone pad, not relief
                continue;
            }
            // (a grown plate's outer tiles: what lies past its edge folds onto it)
            const gx = Math.max(-halfX, Math.min(halfX, lattice[i * 2]!));
            const gz = Math.max(-halfZ, Math.min(halfZ, lattice[i * 2 + 1]!));
            if (grown !== 1) uv.setXY(i, gx / (2 * halfX) + 0.5, 0.5 - gz / (2 * halfZ));
            const lx = Math.abs(gx) >= halfX - 1e-3 ? gx - Math.sign(gx) * insetX : gx;
            const lz = Math.abs(gz) >= halfZ - 1e-3 ? gz - Math.sign(gz) * insetZ : gz;
            pos.setXYZ(i, lx, this.map.heightAt(center.x + lx, center.z + lz) - anchorY, lz);
        }
        pos.needsUpdate = true;
        if (grown !== 1) uv.needsUpdate = true;
        // a hair over the pad so the battlement floor doesn't z-fight it away; the archer still covers it
        mesh.position.set(center.x, (onBuilding ? 0.12 : y + 0.04) + anchorY, center.z);
        mesh.scale.set(1, 1, 1);
        material.depthTest = true;
        material.color.setHex(color);
        if (framed) {
            material.opacity = framed.opacity;
            framed.time.value = timeSeconds;
            framed.size.value.set(2 * halfX * edge, 2 * halfZ * edge);
            if (!framed.fixedRim) framed.rim.value.setHex(this.ownerHex(owner ?? null));
            // the wave says "you can move this": not under enemies, the horde or locked packs
            // (no owner: a new pack riding the cursor, the editor's plate)
            framed.wave.value = !framed.still && (!owner || this.isMovable(owner)) ? 1 : 0;
        } else {
            material.opacity = animated ? 0.58 + 0.22 * pulse : MOVABLE_PLATE_OPACITY;
        }
        mesh.visible = true;
    }

    /**
     * One camera-aligned status strip over each visible pack:
     * `[item?] · [item?] · tech · tech …` (items leftmost on circular plates;
     * techs use the same atlas art as the details pane, no plate).
     * Stronghold: forge runes (plates) + predicted spell icon (tech style).
     * The upgrade arrow sits above this strip when both are present.
     */
    private updateStatusBadges(): void {
        let itemUsed = 0;
        let techUsed = 0;
        this.statusBadgeRight.setFromMatrixColumn(this.rig.camera.matrixWorld, 0);
        this.statusBadgeRight.y = 0;
        if (this.statusBadgeRight.lengthSq() < 1e-8) this.statusBadgeRight.set(1, 0, 0);
        else this.statusBadgeRight.normalize();
        const right = this.statusBadgeRight;
        const spacing = 2.3;

        const placeItemSlotStrip = (
            unit: Unit,
            world: Vector3,
            itemIds: readonly (string | null)[],
        ) => {
            const n = itemIds.length;
            if (n === 0) return;
            const y = this.statusStripY(unit, world);
            const mid = (n - 1) / 2;
            itemIds.forEach((itemId, slot) => {
                let sprite = this.itemBadges[itemUsed];
                if (!sprite) {
                    sprite = this.makeStatusBadgeSprite();
                    this.itemBadges.push(sprite);
                }
                sprite.userData.gtaoSkip = true;
                sprite.scale.set(STATUS_BADGE_SIZE, STATUS_BADGE_SIZE, 1);
                if (itemId) {
                    const icon = this.types.rune(itemId)?.icon ?? 'ui-unknown';
                    sprite.material = this.itemBadgeMaterial(icon, elementalLevel(itemId));
                } else {
                    sprite.material = this.emptySlotBadgeMaterial(true);
                }
                sprite.renderOrder = 0;
                const t = slot - mid;
                sprite.position.set(
                    world.x + right.x * t * spacing,
                    y,
                    world.z + right.z * t * spacing,
                );
                sprite.visible = true;
                itemUsed++;
            });
        };

        const placeStrip = (
            unit: Unit,
            world: Vector3,
            itemIconIds: string[],
            techIconIds: string[],
            itemLevels: readonly number[] = [],
        ) => {
            const n = itemIconIds.length + techIconIds.length;
            if (n === 0) return;
            const y = this.statusStripY(unit, world);
            const mid = (n - 1) / 2;
            let slot = 0;
            for (let i = 0; i < itemIconIds.length; i++) {
                const itemIconId = itemIconIds[i]!;
                let sprite = this.itemBadges[itemUsed];
                if (!sprite) {
                    sprite = this.makeStatusBadgeSprite();
                    this.itemBadges.push(sprite);
                }
                sprite.userData.gtaoSkip = true;
                sprite.scale.set(STATUS_BADGE_SIZE, STATUS_BADGE_SIZE, 1);
                sprite.material = this.itemBadgeMaterial(itemIconId, itemLevels[i] ?? 0);
                sprite.renderOrder = 0;
                const t = slot - mid;
                sprite.position.set(
                    world.x + right.x * t * spacing,
                    y,
                    world.z + right.z * t * spacing,
                );
                sprite.visible = true;
                itemUsed++;
                slot++;
            }
            for (const iconId of techIconIds) {
                let sprite = this.techBadges[techUsed];
                if (!sprite) {
                    sprite = this.makeStatusBadgeSprite();
                    this.techBadges.push(sprite);
                }
                sprite.userData.gtaoSkip = true;
                sprite.scale.set(STATUS_BADGE_SIZE, STATUS_BADGE_SIZE, 1);
                sprite.material = this.techBadgeMaterial(iconId);
                sprite.renderOrder = 0;
                const t = slot - mid;
                sprite.position.set(
                    world.x + right.x * t * spacing,
                    y,
                    world.z + right.z * t * spacing,
                );
                sprite.visible = true;
                techUsed++;
                slot++;
            }
        };

        for (const unit of this.units) {
            if (!this.enemyIntelVisible(unit)) continue;
            // During build-phase dragging, `unit.world` is updated only on drop
            // (see `visibleMemberWorldPositions` comment). Status-strip badges
            // need to follow the live pose, so use `view.position` when the
            // unit is not fogged.
            const world = this.isFogged(unit) ? this.intelWorldOf(unit) : unit.view.position;
            const dropStrip = this.itemDropStripIcons?.(unit);
            if (dropStrip && dropStrip.length > 0) {
                placeItemSlotStrip(unit, world, dropStrip);
                continue;
            }
            // runes in the making and charging spells also show in battle, the oven's product only while deploying
            const forge = this.forgeStatusVisible ? this.forgeStatusIcons?.(unit) : null;
            if (forge) {
                const productId = forge.productItemId ?? null;
                const lvl = productId ? elementalLevel(productId) : 0;
                if (forge.spellIcon && productId) {
                    // Item product: circular plate + level chrome (matches HUD runes)
                    placeStrip(unit, world, [forge.spellIcon], [], [lvl]);
                } else {
                    // Spell product (or unknown): flat tech icon
                    placeStrip(
                        unit,
                        world,
                        forge.runes,
                        forge.spellIcons ?? (forge.spellIcon ? [forge.spellIcon] : []),
                    );
                }
                continue;
            }
            if (!this.enabled) continue;
            {
                const items = this.intelItems(unit);
                placeStrip(
                    unit,
                    world,
                    items.map((i) => i.icon),
                    this.ownedTechIcons?.(unit) ?? [],
                    items.map((i) => i.level),
                );
            }
        }
        if (this.enabled && this.intelFog) {
            for (const [id, snap] of this.intelSnapshot) {
                if (!this.isFoggedSnapshot(snap)) continue;
                if (this.units.some((u) => u.id === id)) continue;
                const ghost = this.intelGhosts.get(id);
                if (!ghost) continue;
                const forge = this.forgeStatusVisible ? this.forgeStatusIcons?.(ghost) : null;
                if (forge) {
                    const productId = forge.productItemId ?? null;
                    const lvl = productId ? elementalLevel(productId) : 0;
                    if (forge.spellIcon && productId) {
                        placeStrip(ghost, snap.world, [forge.spellIcon], [], [lvl]);
                    } else {
                        placeStrip(
                            ghost,
                            snap.world,
                            forge.runes,
                            forge.spellIcon ? [forge.spellIcon] : [],
                        );
                    }
                    continue;
                }
                const items: { icon: string; level: number }[] = [];
                for (const itemId of snap.items) {
                    const icon = this.types.rune(itemId)?.icon;
                    if (!icon) continue;
                    items.push({ icon, level: elementalLevel(itemId) });
                }
                placeStrip(
                    ghost,
                    snap.world,
                    items.map((i) => i.icon),
                    this.ownedTechIcons?.(ghost) ?? [],
                    items.map((i) => i.level),
                );
            }
        }
        for (let i = itemUsed; i < this.itemBadges.length; i++) this.itemBadges[i]!.visible = false;
        for (let i = techUsed; i < this.techBadges.length; i++) this.techBadges[i]!.visible = false;
    }

    /**
     * World Y of the status strip (item + tech icons) just above a pack.
     * Uses terrain + flight base, then the cached real mesh height (local ×
     * meshScale) so ground packs and flyers both clear the model top.
     */
    /** where the pack's feet are: on the ground, or on the wall / battlement he is posted on */
    private feetY(unit: Unit, world: Vector3): number {
        return unit.pinnedY ?? unit.seatYAt(world.x, world.z);
    }

    /** the level this player knows of (an enemy's hidden upgrade stays hidden) */
    private shownLevel(unit: Unit): number {
        return this.isFogged(unit) ? (this.intelOf(unit)?.level ?? 1) : unit.level;
    }

    /** the model's height as it stands there: buildings grow with their level */
    private shownMeshTop(unit: Unit): number {
        return getUnitVisualHeight(unit.shownModelId) * unit.visualHeightScale(this.shownLevel(unit));
    }

    private statusStripY(unit: Unit, world: Vector3): number {
        const meshTop = this.shownMeshTop(unit);
        // sprite is centered; lift by half its size so the disc sits above the mesh
        return (
            this.feetY(unit, world) +
            meshTop +
            STATUS_BADGE_SIZE * 0.5 +
            STATUS_BADGE_CLEARANCE
        );
    }

    /** how many icons sit in the status strip (drives upgrade-arrow lift) */
    private statusStripCount(unit: Unit): number {
        const dropStrip = this.itemDropStripIcons?.(unit);
        if (dropStrip) return dropStrip.length;
        const forge = this.forgeStatusIcons?.(unit);
        if (forge) return forge.spellIcon ? 1 : 0;
        const items = this.intelItemIcons(unit).length;
        const techs = this.ownedTechIcons?.(unit)?.length ?? 0;
        return items + techs;
    }

    private itemBadgeMaterial(iconId: string, level = 0): SpriteMaterial {
        const tint = levelTintCss(level);
        // style tag busts the cache when the paint/depth recipe changes
        const key = tint ? `${iconId}|lvl${level}|${tint}|dw` : `${iconId}|solid|dw`;
        let material = this.itemBadgeMaterials.get(key);
        if (!material) {
            const texture = tint
                ? this.paintLeveledItemBadgeTexture(iconId, level, tint)
                : this.paintItemBadgeTexture(iconId);
            material = new SpriteMaterial({
                map: texture,
                // Opaque cutout plate — solid in the color pass; GTAO still
                // skips Sprites / alphaTest / gtaoSkip (see postFx).
                transparent: false,
                alphaTest: 0.5,
                depthTest: true,
                depthWrite: true,
            });
            this.itemBadgeMaterials.set(key, material);
        }
        return material;
    }

    /** atlas icon as-is (same as details-pane tech tiles) — no plate, depth-tested */
    private techBadgeMaterial(iconId: string): SpriteMaterial {
        const key = `${iconId}|atlas|flat|dw`;
        let material = this.techBadgeMaterials.get(key);
        if (!material) {
            const texture = this.paintTechBadgeTexture(iconId);
            material = new SpriteMaterial({
                map: texture,
                transparent: false,
                alphaTest: 0.5,
                depthTest: true,
                depthWrite: true,
            });
            this.techBadgeMaterials.set(key, material);
        }
        return material;
    }

    /** hollow slot disc — green ring when armed rune can land here */
    private emptySlotBadgeMaterial(dropReady: boolean): SpriteMaterial {
        let material = this.emptySlotBadgeMaterials.get(dropReady);
        if (!material) {
            const texture = this.paintEmptySlotBadgeTexture(dropReady);
            material = new SpriteMaterial({
                map: texture,
                transparent: false,
                alphaTest: 0.5,
                depthTest: true,
                depthWrite: true,
            });
            this.emptySlotBadgeMaterials.set(dropReady, material);
        }
        return material;
    }

    /** HUD status strip billboard — skipped by GTAO G-buffer (see postFx). */
    private makeStatusBadgeSprite(): Sprite {
        const sprite = new Sprite();
        sprite.userData.gtaoSkip = true;
        this.scene.add(sprite);
        return sprite;
    }

    /** opaque circular plate + atlas icon; corners stay transparent for alphaTest */
    private paintItemBadgeTexture(iconId: string): CanvasTexture {
        const canvas = document.createElement('canvas');
        canvas.width = 64;
        canvas.height = 64;
        const ctx = canvas.getContext('2d')!;
        ctx.beginPath();
        ctx.arc(32, 32, 30, 0, Math.PI * 2);
        ctx.fillStyle = THEME.ui.techBuyBg;
        ctx.fill();
        ctx.save();
        ctx.beginPath();
        ctx.arc(32, 32, 30, 0, Math.PI * 2);
        ctx.clip();
        drawIcon(ctx, iconId, 0, 0, 64);
        ctx.restore();
        const texture = new CanvasTexture(canvas);
        texture.colorSpace = SRGBColorSpace;
        return texture;
    }

    /** Circular rune plate + level border + outside digit chip (matches HUD). */
    private paintLeveledItemBadgeTexture(
        iconId: string,
        level: number,
        borderCss: string,
    ): CanvasTexture {
        const canvas = document.createElement('canvas');
        canvas.width = 80;
        canvas.height = 80;
        const ctx = canvas.getContext('2d')!;
        const cx = 36;
        const cy = 36;
        const r = 30;
        ctx.beginPath();
        ctx.arc(cx, cy, r, 0, Math.PI * 2);
        ctx.fillStyle = THEME.ui.techBuyBg;
        ctx.fill();
        ctx.save();
        ctx.beginPath();
        ctx.arc(cx, cy, r, 0, Math.PI * 2);
        ctx.clip();
        drawIcon(ctx, iconId, cx - 32, cy - 32, 64);
        ctx.restore();
        ctx.beginPath();
        ctx.arc(cx, cy, r - 1, 0, Math.PI * 2);
        ctx.strokeStyle = borderCss;
        ctx.lineWidth = 5;
        ctx.stroke();
        const chipX = 64;
        const chipY = 64;
        const chipR = 13;
        ctx.beginPath();
        ctx.arc(chipX, chipY, chipR, 0, Math.PI * 2);
        ctx.fillStyle = 'rgba(8, 6, 4, 0.94)';
        ctx.fill();
        ctx.lineWidth = 3;
        ctx.strokeStyle = borderCss;
        ctx.stroke();
        ctx.fillStyle = '#fff';
        ctx.font = '900 16px system-ui, Segoe UI, sans-serif';
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText(String(level), chipX, chipY + 0.5);
        const texture = new CanvasTexture(canvas);
        texture.colorSpace = SRGBColorSpace;
        return texture;
    }

    /** empty pack / forge slot — matches HUD `.item-sq.empty.drop-target` */
    private paintEmptySlotBadgeTexture(dropReady: boolean): CanvasTexture {
        const canvas = document.createElement('canvas');
        canvas.width = 64;
        canvas.height = 64;
        const ctx = canvas.getContext('2d')!;
        ctx.beginPath();
        ctx.arc(32, 32, 30, 0, Math.PI * 2);
        ctx.fillStyle = THEME.ui.techBuyBg;
        ctx.fill();
        ctx.lineWidth = dropReady ? 4 : 3;
        ctx.strokeStyle = dropReady ? '#00ff66' : THEME.ui.border;
        ctx.stroke();
        if (dropReady) {
            ctx.shadowColor = 'rgba(0, 255, 102, 0.55)';
            ctx.shadowBlur = 10;
            ctx.beginPath();
            ctx.arc(32, 32, 30, 0, Math.PI * 2);
            ctx.strokeStyle = 'rgba(0, 255, 102, 0.35)';
            ctx.lineWidth = 2;
            ctx.stroke();
            ctx.shadowBlur = 0;
        }
        const texture = new CanvasTexture(canvas);
        texture.colorSpace = SRGBColorSpace;
        return texture;
    }

    /** same atlas frame the HUD uses for tech action tiles — keep shading / cutouts */
    private paintTechBadgeTexture(iconId: string): CanvasTexture {
        const canvas = document.createElement('canvas');
        canvas.width = 64;
        canvas.height = 64;
        const ctx = canvas.getContext('2d')!;
        drawIcon(ctx, iconId, 0, 0, 64);
        const texture = new CanvasTexture(canvas);
        texture.colorSpace = SRGBColorSpace;
        return texture;
    }

    /**
     * A small solid gold up-arrow bobbing over packs ready to level —
     * own packs use live readiness; enemies use phase-start intel while fogged
     * (including sold ghosts), then live readiness after reveal.
     * Sits above the status strip when the pack has item/tech icons.
     */
    private updateLevelArrows(timeSeconds: number): void {
        let used = 0;
        if (this.enabled) {
            // revive depth testing if an older always-on-top material is still live
            this.levelArrowMaterial.depthTest = true;
            this.levelArrowMaterial.depthWrite = true;
            const place = (unit: Unit, seed: number, world: Vector3) => {
                let arrow = this.levelArrows[used];
                if (!arrow) {
                    arrow = new Group();
                    arrow.scale.setScalar(3);
                    // square shaft + pyramid head — a solid "upgrade" arrow
                    const shaft = new Mesh(new BoxGeometry(0.34, 0.6, 0.34), this.levelArrowMaterial);
                    shaft.position.y = 0;
                    const head = new Mesh(new ConeGeometry(0.46, 0.7, 4), this.levelArrowMaterial);
                    head.rotation.y = Math.PI / 4; // pyramid faces align with the shaft
                    head.position.y = 0.65;
                    arrow.add(shaft, head);
                    this.scene.add(arrow);
                    this.levelArrows.push(arrow);
                }
                const bob = Math.sin(timeSeconds * 3 + seed) * 0.2;
                const hasStrip = this.statusStripCount(unit) > 0;
                const meshTop = this.shownMeshTop(unit);
                const top = hasStrip
                    ? this.statusStripY(unit, world) + 2.4
                    : this.feetY(unit, world) + meshTop + 0.8;
                arrow.position.set(world.x, top + bob, world.z);
                arrow.renderOrder = 0;
                for (const child of arrow.children) child.renderOrder = 0;
                arrow.visible = true;
                used++;
            };

            for (const unit of this.units) {
                if (this.isFogged(unit)) {
                    const snap = this.intelSnapshot.get(unit.id);
                    if (!snap?.upgradeReady) continue;
                    place(unit, unit.id, this.intelWorldOf(unit));
                    continue;
                }
                if (!this.levelReady?.(unit)) continue;
                place(unit, unit.id, this.intelWorldOf(unit));
            }

            // sold snapshotted packs keep their stale upgrade arrow on the ghost
            if (this.intelFog) {
                for (const [id, snap] of this.intelSnapshot) {
                    if (!this.isFoggedSnapshot(snap) || !snap.upgradeReady) continue;
                    if (this.units.some((u) => u.id === id)) continue;
                    const ghost = this.intelGhosts.get(id);
                    if (!ghost) continue;
                    place(ghost, id, snap.world);
                }
            }
        }
        for (let i = used; i < this.levelArrows.length; i++) this.levelArrows[i]!.visible = false;
    }

    /**
     * Build phase: movable packs that are not selected show a static green plate.
     */
    private updateMovablePlates(_timeSeconds: number): void {
        let used = 0;
        if (this.enabled) {
            for (const unit of this.units) {
                if (!this.isMovable(unit)) continue;
                if (this.isHighlighted(unit)) continue;
                let plate = this.movablePlates[used];
                if (!plate) {
                    // the selection's frame, without its wave and fainter (one material per
                    // plate: the frame shader needs each footprint's size)
                    const material = this.plateMaterial.clone();
                    attachSelectPlateShader(material, { still: true, opacity: PLATE_IDLE, edge: IDLE_PLATE_EDGE });
                    plate = new Mesh(this.plateGeometry.clone(), material);
                    plate.renderOrder = 10;
                    this.scene.add(plate);
                    this.movablePlates.push(plate);
                }
                const fp = this.footprintOf(unit.type, unit.rotated);
                const center = this.map.areaCenter(unit.cell, fp.cols, fp.rows);
                // the one under the mouse a step brighter (the hover hint leaves movable packs to this)
                setPlateStrength(plate.material as MeshBasicMaterial, unit === this.hoveredUnit ? PLATE_HOVER : PLATE_IDLE);
                this.placeFootprintPlate(plate, plate.material as MeshBasicMaterial, center, fp, VALID_COLOR, 0, false, 0.025, undefined, unit);
                used++;
            }
        }
        for (let i = used; i < this.movablePlates.length; i++) this.movablePlates[i]!.visible = false;
    }

    /**
     * Positions of every individual opposing mech (not squad centers) that is
     * visible in enemy intel — snapshotted placements and sold ghosts count.
     */
    private opponentMechPositions(team: BattleTeam, exclude: Unit): Vector3[] {
        const positions: Vector3[] = [];
        for (const u of this.units) {
            if (u === exclude || u.team === team || u.destroyed) continue;
            if (this.intelFog && u.team !== team) {
                const snap = this.intelSnapshot.get(u.id);
                if (!snap) continue;
                positions.push(...this.memberPositionsAt(snap.world, u));
                continue;
            }
            if (!u.revealed) continue;
            positions.push(...u.memberWorldPositions());
        }
        if (this.intelFog) {
            for (const [id, snap] of this.intelSnapshot) {
                if (snap.team === team || id === exclude.id) continue;
                if (this.units.some((u) => u.id === id)) continue;
                const ghost = this.intelGhosts.get(id);
                if (!ghost) continue;
                positions.push(...this.memberPositionsAt(snap.world, ghost));
            }
        }
        return positions;
    }

    private clearIntelGhosts(): void {
        const instances = getUnitInstanceRenderer();
        for (const ghost of this.intelGhosts.values()) {
            instances?.unregisterUnit(ghost);
            this.scene.remove(ghost.view);
        }
        this.intelGhosts.clear();
    }

    private ensureSoldGhost(entry: IntelEntry): Unit {
        let ghost = this.intelGhosts.get(entry.unitId);
        if (ghost) return ghost;
        const type = this.types.byId(entry.typeId)!;
        ghost = new Unit(type, entry.cell, entry.team, entry.world.clone(), entry.rotated);
        if (type.wall && entry.flipped) ghost.setWallTurn(entry.rotated, true);
        ghost.id = entry.unitId;
        ghost.seat = entry.seat;
        ghost.facing = entry.facing;
        ghost.level = entry.level;
        ghost.refreshLevelBadge();
        for (const id of entry.items) ghost.items.push(id);
        if (!type.structure || type.rocket) {
            for (const m of ghost.members) m.mesh.rotation.y = entry.facing;
        }
        this.intelGhosts.set(entry.unitId, ghost);
        this.scene.add(ghost.view);
        return ghost;
    }

    private restoreUnitFacing(unit: Unit): void {
        if ((unit.type.structure && !unit.type.rocket) || unit.members.length === 0) return;
        for (const m of unit.members) m.mesh.rotation.y = unit.facing;
    }

    private applySnapshotPose(unit: Unit, snap: IntelEntry): void {
        unit.view.position.copy(snap.world);
        if (!unit.type.structure || unit.type.rocket) {
            for (const m of unit.members) m.mesh.rotation.y = snap.facing;
        }
    }

    private intelWorldOf(unit: Unit): Vector3 {
        if (this.isFogged(unit)) {
            const snap = this.intelSnapshot.get(unit.id);
            if (snap) return snap.world;
        }
        return unit.world;
    }

    /** Equipped rune icons + levels for the status strip (fog-aware). */
    private intelItems(unit: Unit): { icon: string; level: number }[] {
        const ids = (() => {
            if (!this.isFogged(unit)) return unit.items;
            if (!this.enemyIntelVisible(unit)) return [];
            if (this.intelFog) {
                const snap = this.intelSnapshot.get(unit.id);
                return snap?.items ?? [];
            }
            return unit.items;
        })();
        const out: { icon: string; level: number }[] = [];
        for (const id of ids) {
            const icon = this.types.rune(id)?.icon;
            if (!icon) continue;
            out.push({ icon, level: elementalLevel(id) });
        }
        return out;
    }

    private intelItemIcons(unit: Unit): string[] {
        return this.intelItems(unit).map((i) => i.icon);
    }

    private memberPositionsAt(world: Vector3, unit: Unit): Vector3[] {
        return unit.members.map((m) => new Vector3(world.x + m.home.x, 0, world.z + m.home.z));
    }

    private applyIntelFog(): void {
        if (!this.enabled) return;
        if (!this.intelFog) {
            for (const ghost of this.intelGhosts.values()) this.setPackVisible(ghost, false);
            for (const u of this.units) {
                this.setPackVisible(u, true);
                u.view.position.copy(u.world);
                this.restoreUnitFacing(u);
            }
            return;
        }

        // a ghost stands in only for a SOLD pack — one still on the board (fogged or
        // not) draws itself, else it shows twice (an animated pack beside a frozen copy)
        const onBoard = new Set(this.units.map((u) => u.id));

        for (const u of this.units) {
            if (!this.isFogged(u)) {
                this.setPackVisible(u, true);
                u.view.position.copy(u.world);
                continue;
            }
            const snap = this.intelSnapshot.get(u.id);
            if (snap) {
                this.setPackVisible(u, true);
                this.applySnapshotPose(u, snap);
                u.refreshLevelBadge(snap.level);
            } else {
                // newly placed fogged packs — hide mesh AND shadows until reveal
                this.setPackVisible(u, false);
            }
        }

        for (const [id, snap] of this.intelSnapshot) {
            if (!this.isFoggedSnapshot(snap) || onBoard.has(id)) continue;
            const ghost = this.ensureSoldGhost(snap);
            this.setPackVisible(ghost, true);
            this.applySnapshotPose(ghost, snap);
        }
        for (const [id, ghost] of this.intelGhosts) {
            if (!onBoard.has(id) && this.intelSnapshot.has(id)) continue;
            this.setPackVisible(ghost, false);
        }
    }

    /** Show/hide a pack's view and member proxies (instances honor parent visibility). */
    private setPackVisible(unit: Unit, visible: boolean): void {
        unit.view.visible = visible;
        for (const m of unit.members) m.mesh.visible = visible;
    }

    /** extras aren't in the occupancy map — hit-test their footprints directly */
    private extraAt(cell: Cell): Unit | undefined {
        return this.units.find((u) => {
            if (!u.type.extra) return false;
            const fp = this.footprintOf(u.type, u.rotated);
            return (
                cell.col >= u.cell.col &&
                cell.col < u.cell.col + fp.cols &&
                cell.row >= u.cell.row &&
                cell.row < u.cell.row + fp.rows
            );
        });
    }

    /** the ground cell under a surface point, or null off the board */
    cellAtPoint(x: number, y: number): Cell | null {
        return this.cellAt(x, y);
    }

    /** the tile under a surface point on the unbounded grid (off-board tiles too), or null */
    gridCellAtPoint(x: number, y: number): Cell | null {
        const ground = this.groundAtPoint(x, y);
        if (!ground) return null;
        return {
            col: Math.floor((ground.x + this.map.halfW) / CELL),
            row: Math.floor((this.map.halfH - ground.z) / CELL),
        };
    }

    /** the ground point under a surface point (world space), or null */
    groundAtPoint(x: number, y: number): Vector3 | null {
        const rect = this.surface.getBoundingClientRect();
        return screenToTerrain(this.rig, x, y, rect.width, rect.height);
    }

    /** the anchor that centers a footprint on `center` */
    anchorCenteredOn(type: UnitType, rotated: boolean, center: Cell): Cell {
        return this.centeredAnchor(type, rotated, center);
    }

    /**
     * Whether a footprint lies on the board and its tiles are free — `ignore`
     * may stand there (a pack being moved). No zone rules: the editor places
     * anywhere.
     */
    footprintFree(type: UnitType, anchor: Cell, rotated: boolean, ignore: Unit | null = null): boolean {
        const cells = this.coveredCells(this.footprintOf(type, rotated), anchor);
        if (!cells) return false;
        if (type.wall) return this.wallOverlapOk(type, cells, ignore);
        if (type.extra) return true;
        return cells.every((c) => {
            const holder = this.occupied.get(cellKey(c));
            return holder === undefined || holder === ignore;
        });
    }

    /** the pack under a surface point — for tactics that target units (e.g. sell) and rune drops */
    unitAtPoint(x: number, y: number): Unit | undefined {
        return this.pickUnitAt(x, y);
    }

    /** true while the player holds an inventory item (rune drops pick garrison posts more strictly) */
    itemArmed: (() => boolean) | null = null;

    /**
     * A garrison post (a Stronghold archer standing on its keep) is only
     * pickable while its building or a fellow post is selected — otherwise a
     * click or rune drop on the keep would land on the archer in front of it.
     * With an item in hand only a selected fellow post opens them up, so a rune
     * dragged onto a selected keep still reaches the keep.
     */
    garrisonPickable(unit: Unit): boolean {
        if (unit.hostUnitId == null) return true;
        const sel = this.selectedUnit;
        if (!sel || sel.destroyed) return false;
        if (sel.hostUnitId === unit.hostUnitId) return true;
        return sel.id === unit.hostUnitId && !(this.itemArmed?.() ?? false);
    }

    /**
     * Resolve the pack under a screen point. Combines footprint (ground cell)
     * with 3D collider / structure-mesh ray hits so tall towers stay easy to
     * click even when the cursor isn't over their tiles.
     * During intel fog, enemy packs (and sold ghosts) are hit-tested at their
     * visible snapshot pose, not the live occupied grid.
     */
    private pickUnitAt(x: number, y: number, opts?: { skipExtras?: boolean }): Unit | undefined {
        const footprint = this.pickUnitByFootprint(x, y, opts);
        const mesh = this.pickUnitByVolume(x, y, opts);
        // prefer the volume the player is looking at when the two disagree
        return mesh ?? footprint;
    }

    /** Ground-cell / occupancy pick (existing placement feel). */
    private pickUnitByFootprint(
        x: number,
        y: number,
        opts?: { skipExtras?: boolean },
    ): Unit | undefined {
        const cell = this.cellAt(x, y);
        if (!cell) return undefined;

        if (this.intelFog) {
            const fogged = this.enemyAtIntelCell(cell);
            if (fogged && !fogged.destroyed) return fogged;
        }

        const unit = this.occupied.get(cellKey(cell)) ?? (opts?.skipExtras ? undefined : this.extraAt(cell));
        if (!unit || unit.destroyed) return undefined;
        if (!this.garrisonPickable(unit)) return undefined;
        // live fogged cell may be a hidden post-move position — ignore
        if (this.isFogged(unit)) return undefined;
        return unit;
    }

    /**
     * 3D pick: collider spheres per mech + real mesh raycast for structures
     * (towers). Instanced proxies are empty — spheres cover those.
     */
    private pickUnitByVolume(
        x: number,
        y: number,
        opts?: { skipExtras?: boolean },
    ): Unit | undefined {
        const rect = this.surface.getBoundingClientRect();
        const raycaster = this.rig.setPickRay(x, y, rect.width, rect.height);
        const ray = raycaster.ray;

        let best: Unit | undefined;
        let bestT = Infinity;

        const consider = (unit: Unit): void => {
            if (unit.destroyed) return;
            if (opts?.skipExtras && unit.type.extra) return;
            if (!this.garrisonPickable(unit)) return; // the keep, not the archer on it
            // selectable: own packs, or enemy packs visible in intel
            if (unit.team !== 'player' && !this.enemyIntelVisible(unit)) return;

            const origin = this.intelWorldOf(unit);
            for (const m of unit.members) {
                if (m.mesh.userData.dead) continue;
                const mx = origin.x + m.home.x;
                const mz = origin.z + m.home.z;
                // member Y is stored as absolute world height (see seatMembers)
                const my = m.mesh.position.y;
                forEachPickSphere(
                    unit.type,
                    mx,
                    my,
                    mz,
                    (sx, sy, sz, r) => {
                        const t = raySphereT(ray, sx, sy, sz, r);
                        if (t !== null && t < bestT) {
                            bestT = t;
                            best = unit;
                        }
                    },
                    m.mesh.rotation.y,
                );
            }

            // towers / GLB structures: also test the real mesh so antennae etc. count
            const proxy = unit.members[0]?.mesh;
            if (unit.type.structure && proxy && !proxy.userData.instanced) {
                const t = rayMeshT(raycaster, unit.view);
                if (t !== null && t < bestT) {
                    bestT = t;
                    best = unit;
                }
            }
        };

        for (const unit of this.units) {
            if (this.isFogged(unit)) continue; // use ghost / snapshot path below
            consider(unit);
        }
        if (this.intelFog) {
            for (const [id, snap] of this.intelSnapshot) {
                if (!this.isFoggedSnapshot(snap)) continue;
                const live = this.units.find((u) => u.id === id);
                if (live && !live.destroyed) consider(live);
                else {
                    const ghost = this.intelGhosts.get(id);
                    if (ghost && !ghost.destroyed) consider(ghost);
                }
            }
        }
        return best;
    }

    /** fogged pack or sold ghost whose snapshot footprint covers `cell` */
    private enemyAtIntelCell(cell: Cell): Unit | undefined {
        for (const [id, snap] of this.intelSnapshot) {
            if (!this.isFoggedSnapshot(snap)) continue;
            const type = this.types.byId(snap.typeId);
            if (!type) continue;
            const fp = this.footprintOf(type, snap.rotated);
            if (
                cell.col < snap.cell.col ||
                cell.col >= snap.cell.col + fp.cols ||
                cell.row < snap.cell.row ||
                cell.row >= snap.cell.row + fp.rows
            ) {
                continue;
            }
            const live = this.units.find((u) => u.id === id);
            if (live && !live.destroyed) return live;
            const ghost = this.intelGhosts.get(id);
            if (ghost && !ghost.destroyed) return ghost;
        }
        return undefined;
    }

    private handleClick(x: number, y: number, shift = false): void {
        if (this.groundClickInterceptor?.(x, y)) return;
        const cell = this.cellAt(x, y);
        if (!cell) return;
        // Shift+click on an own unit: into the selection, or out of it (nothing is bought or dropped)
        if (shift && !this.pendingType && !this.itemArmed?.()) {
            const picked = this.pickUnitAt(x, y);
            // an archer posted on a wall stands for its wall
            const hit = picked && picked.hostUnitId !== null ? this.unitById(picked.hostUnitId) ?? picked : picked;
            if (hit && this.selectableOwn(hit)) {
                this.toggleInSelection(hit);
                return;
            }
        }
        // click-placing an extra: buy it right here (stays pending if invalid)
        if (this.pendingType?.wall) {
            // the line begins here (a click on it again builds it: pointerup)
            this.startWallLine(cell, true);
            return;
        }
        if (this.pendingType) {
            const anchor = this.landingAnchor(this.pendingType, this.pendingRotated, cell, null).anchor;
            const done = this.dispatch?.({
                kind: 'buy',
                team: 'player',
                typeId: this.pendingType.id,
                anchor,
                rotated: this.pendingRotated,
            });
            if (!done) return;
            this.cancelPlacing();
            return;
        }
        // while carrying, a click on another pack/building means "drop here",
        // not "select it" (extras were already skipped for the same reason)
        const carrying =
            this.formationActive ||
            (this.selectedUnit !== null &&
                this.carryingSelected &&
                this.isMovable(this.selectedUnit));
        const clicked = this.pickUnitAt(x, y, { skipExtras: carrying });
        // a selected group with buildings in it, waiting to be picked up (see setSelection);
        // an archer posted on one of them stands for it
        if (!carrying && clicked && this.selectedGroup.length > 0 && !this.itemDropValid?.(clicked)) {
            const member = (clicked.hostUnitId !== null ? this.unitById(clicked.hostUnitId) : null) ?? clicked;
            if (this.selectedGroup.includes(member) && this.selectedGroup.every((u) => this.isMovable(u))) {
                this.rectFormation = true;
                return;
            }
        }
        // selecting: any own pack, or an enemy pack visible in intel —
        // suppressed entirely while carrying / formation-dragging
        if (
            !carrying &&
            clicked &&
            !clicked.destroyed &&
            (clicked.team === 'player' || this.enemyIntelVisible(clicked))
        ) {
            const previouslySelected = this.selectedUnit;
            // armed rune drop: apply without selecting / picking up the pack
            if (this.itemDropValid?.(clicked)) {
                this.onSelect?.(clicked, previouslySelected);
                return;
            }
            if (clicked === this.selectedUnit && this.selectedGroup.length === 0) {
                // the second click picks it up
                const first = !!this.pickUpNeedsTwoClicks?.(clicked) && this.clickedOnce !== clicked;
                if (this.isMovable(clicked) && !first) this.carryingSelected = true;
            } else {
                this.restoreSelectedView();
                this.selectedUnit = clicked;
                this.selectedGroup = [];
                this.rectFormation = false;
                // the first click picks the pack up as well (mouse, controller — touch has its Move
                // button); a right click only selects
                this.carryingSelected = !!this.selectPicksUp?.(clicked) && this.isMovable(clicked);
            }
            this.clickedOnce = clicked;
            this.onSelect?.(clicked, previouslySelected);
            return;
        }
        // empty ground: drop the carried formation there — all packs or none
        if (this.formationActive) {
            const center = this.groupCenterCell();
            const done = this.dispatch?.({
                kind: 'moveGroup',
                team: 'player',
                unitIds: this.selectedGroup.map((u) => u.id),
                dc: cell.col - center.col,
                dr: cell.row - center.row,
            });
            if (done) {
                // placed — still selected, its details open (a lone pack its own, a group the
                // group's); a click on one of them picks them all up again
                const moved = this.selectedGroup.filter((u) => !u.destroyed);
                const previous = this.selectedUnit;
                this.rectFormation = false;
                this.carryingSelected = false;
                this.clickedOnce = null;
                if (moved.length === 1) {
                    this.selectedUnit = moved[0]!;
                    this.selectedGroup = [];
                    this.onSelect?.(moved[0]!, previous);
                } else if (moved.length === 0) this.deselect();
                else this.selectedGroup = moved;
            }
            return;
        }
        // empty ground: drop only while carrying; mere selection clears
        if (this.selectedUnit && this.isMovable(this.selectedUnit) && this.carryingSelected) {
            const unit = this.selectedUnit;
            const anchor = this.landingAnchor(unit.type, unit.rotated, cell, unit).anchor;
            const from = this.carryTurnFrom;
            const turned = !!from && (from.rotated !== unit.rotated || from.flipped !== unit.flipped);
            let done: boolean | undefined;
            if (turned) {
                // dropped turned: one rotate onto the landing spot, from the committed turn
                const turn = { rotated: unit.rotated, flipped: unit.flipped };
                unit.setWallTurn(from.rotated, from.flipped);
                done = this.dispatch?.({ kind: 'rotate', team: 'player', unitId: unit.id, anchor, turn });
                if (!done) unit.setWallTurn(turn.rotated, turn.flipped);
            } else {
                done = this.dispatch?.({ kind: 'move', team: 'player', unitId: unit.id, anchor });
            }
            if (done) {
                this.carryingSelected = false; // placed — stay selected, details only
                this.clickedOnce = null;
                this.carryTurnFrom = null;
            }
        } else {
            this.deselect();
        }
    }

    // --- rectangle multi-select ---

    private updateRect(a: { x: number; y: number }, b: { x: number; y: number }): void {
        this.rectActive = true;
        this.rectEl.style.display = 'block';
        this.rectEl.style.left = `${Math.min(a.x, b.x)}px`;
        this.rectEl.style.top = `${Math.min(a.y, b.y)}px`;
        this.rectEl.style.width = `${Math.abs(a.x - b.x)}px`;
        this.rectEl.style.height = `${Math.abs(a.y - b.y)}px`;
        this.rectPreview = this.unitsInRect(a, b);
    }

    private hideRect(): void {
        this.rectActive = false;
        this.rectEl.style.display = 'none';
        this.rectPreview = [];
    }

    /**
     * The rubber band: what it holds becomes the selection. With Shift it adds
     * to the selection — or, when all of it is selected already, takes it out.
     */
    private finishRectSelect(a: { x: number; y: number }, b: { x: number; y: number }, shift = false): void {
        const units = this.unitsInRect(a, b);
        if (!shift) {
            this.setSelection(units, true);
            return;
        }
        if (units.length === 0) return; // an empty Shift band changes nothing
        const base =
            this.selectedGroup.length > 0
                ? [...this.selectedGroup]
                : this.selectedUnit && this.selectableOwn(this.selectedUnit)
                  ? [this.selectedUnit]
                  : [];
        const allIn = units.every((u) => base.includes(u));
        const next = allIn ? base.filter((u) => !units.includes(u)) : [...base, ...units.filter((u) => !base.includes(u))];
        this.setSelection(next, false);
    }

    /**
     * What the rubber band takes: the movable packs inside it — or, when none
     * of them is, every own unit inside (walls, gates, towers, older packs).
     */
    private unitsInRect(a: { x: number; y: number }, b: { x: number; y: number }): Unit[] {
        const inside = this.ownUnitsInRect(a, b);
        const movable = inside.filter((u) => this.isMovable(u));
        return movable.length > 0 ? movable : inside;
    }

    private ownUnitsInRect(
        a: { x: number; y: number },
        b: { x: number; y: number },
    ): Unit[] {
        const rect = this.surface.getBoundingClientRect();
        const minX = Math.min(a.x, b.x);
        const maxX = Math.max(a.x, b.x);
        const minY = Math.min(a.y, b.y);
        const maxY = Math.max(a.y, b.y);
        const result: Unit[] = [];
        for (const u of this.units) {
            if (!this.selectableOwn(u)) continue;
            const s = this.rig.worldToScreen(u.world.x, 0, u.world.z, rect.width, rect.height);
            if (!s) continue;
            if (s.x >= minX && s.x <= maxX && s.y >= minY && s.y <= maxY) result.push(u);
        }
        return result;
    }

    /** cell at the center of the group's committed bounding box — the drag handle */
    private groupCenterCell(): Cell {
        let minCol = Infinity;
        let maxCol = -Infinity;
        let minRow = Infinity;
        let maxRow = -Infinity;
        for (const u of this.selectedGroup) {
            const fp = this.footprintOf(u.type, u.rotated);
            minCol = Math.min(minCol, u.cell.col);
            maxCol = Math.max(maxCol, u.cell.col + fp.cols - 1);
            minRow = Math.min(minRow, u.cell.row);
            maxRow = Math.max(maxRow, u.cell.row + fp.rows - 1);
        }
        return { col: Math.round((minCol + maxCol) / 2), row: Math.round((minRow + maxRow) / 2) };
    }

    /** a group target spot may reuse cells the group itself is vacating */
    private groupSpotValid(unit: Unit, anchor: Cell, group: readonly Unit[]): boolean {
        const cells = this.coveredCells(this.footprintOf(unit.type, unit.rotated), anchor);
        return (
            cells !== null &&
            cells.every((c) => {
                if (!this.deployCellOk(unit.team, c, unit.type, unit.seat)) return false;
                return this.cellFree(unit.type, c, unit, group);
            }) &&
            this.wallOverlapOk(unit.type, cells, unit, group)
        );
    }

    /**
     * Translates a formation by one cell delta (shape preserved, so members
     * can't collide with each other). All spots must be valid, or nothing
     * moves (dispatcher-only).
     */
    moveUnits(units: readonly Unit[], dc: number, dr: number): boolean {
        const anchors = units.map((u) => ({ col: u.cell.col + dc, row: u.cell.row + dr }));
        if (!units.every((u, i) => this.groupSpotValid(u, anchors[i]!, units))) return false;
        for (const u of units) this.release(u);
        units.forEach((u, i) => {
            const fp = this.footprintOf(u.type, u.rotated);
            const anchor = anchors[i]!;
            u.moveTo(anchor, this.map.areaCenter(anchor, fp.cols, fp.rows));
            if (u.type.extra) return;
            for (const c of this.coveredCells(fp, anchor)!) this.occupied.set(cellKey(c), u);
        });
        for (const u of units) {
            u.faceClosestOf(this.opponentMechPositions(u.team, u));
            this.stampSandUnder(u);
        }
        return true;
    }

    /** Repositions one pack when the target fits its team's zones (dispatcher-only). */
    moveUnit(unit: Unit, anchor: Cell): boolean {
        const fp = this.footprintOf(unit.type, unit.rotated);
        const cells = this.coveredCells(fp, anchor);
        const fits = (c: Cell) =>
            this.deployCellOk(unit.team, c, unit.type, unit.seat) && this.cellFree(unit.type, c, unit);
        if (!cells || !cells.every(fits) || !this.wallOverlapOk(unit.type, cells, unit)) return false;
        this.release(unit);
        unit.moveTo(anchor, this.map.areaCenter(anchor, fp.cols, fp.rows));
        if (!unit.type.extra) for (const c of cells) this.occupied.set(cellKey(c), unit);
        unit.faceClosestOf(this.opponentMechPositions(unit.team, unit));
        this.stampSandUnder(unit);
        return true;
    }

    private release(unit: Unit): void {
        for (const [key, u] of this.occupied) {
            if (u === unit) this.occupied.delete(key);
        }
    }

    /**
     * Whether `type` may stand on `cell`, given what already stands there
     * (`self` and any of `group` moving along don't count):
     * - a wall needs ground no pack stands on, but may cross buildings and walls
     * - the tower needs a free tile, but may stand on walls
     * - other extras (Ward Stone, Fire Bolt) overlap anything but a tower
     * - a pack needs a free tile that no wall runs over and no tower stands on
     * Zones are the caller's (deployCellOk).
     */
    private cellFree(type: UnitType, cell: Cell, self: Unit | null, group: readonly Unit[] = []): boolean {
        // nothing stands in water or a moat, frozen or not (it thaws) — shields and rockets aside;
        // a boat stands nowhere else
        if (type.boat) {
            if (!this.inWater(cell) && !this.inAnyMoat(cell)) return false;
        } else if ((type.wall || !type.extra) && (this.inWater(cell) || this.inAnyMoat(cell))) return false;
        const holder = this.occupied.get(cellKey(cell));
        const mine = holder === undefined || holder === self || group.includes(holder);
        if (type.wall) return mine || !!holder!.type.structure;
        if (isTower(type)) return mine && !this.extraOn(cell, (t) => !t.wall, self, group);
        if (!type.extra && !mine) return false;
        if (this.extraOn(cell, isTower, self, group)) return false;
        return !!type.extra || !!type.structure || !this.extraOn(cell, (t) => !!t.wall, self, group);
    }

    /**
     * Whether a wall may stand on `cells` among the walls already standing
     * (either side's; `self` / `group` are moving and don't count) — see
     * {@link wallFits}. The walls it overlaps or touches are held to the same
     * rules with it standing there: one that was fine may not turn wrong.
     * `planned`: walls counted as standing already (the rest of a drawn line).
     */
    private wallOverlapOk(type: UnitType, cells: readonly Cell[], self: Unit | null, group: readonly Unit[] = [], planned: readonly WallTiles[] = []): boolean {
        if (!type.wall || cells.length === 0) return true;
        const others: WallTiles[] = [...planned];
        for (const u of this.units) {
            if (!u.type.wall || u.destroyed || u === self || group.includes(u)) continue;
            others.push(wallTiles(this.coveredCells(this.footprintOf(u.type, u.rotated), u.cell) ?? []));
        }
        const placed = wallTiles(cells);
        if (!wallFits(placed, others)) return false;
        for (const o of others) {
            if (!wallsMeet(o, placed)) continue;
            const rest = others.filter((x) => x !== o);
            if (wallFits(o, rest) && !wallFits(o, [...rest, placed])) return false;
        }
        return true;
    }

    private inWater(cell: Cell): boolean {
        const water = this.map.terrain.water();
        if (!water) return false;
        const c = this.map.cellCenter(cell.col, cell.row);
        return inWater(water, c.x, c.z);
    }

    private inAnyMoat(cell: Cell): boolean {
        for (const u of this.units) {
            if (u.moatRound === null) continue;
            const c = this.map.cellCenter(cell.col, cell.row);
            if (inMoat(moatSite(u.world.x, u.world.z), c.x, c.z)) return true;
        }
        return false;
    }

    /** every moat dug so far, a fallen Stronghold's too (`shown`: less those the enemy dug this round behind the fog) */
    moats(shown = false): MoatSite[] {
        return this.units
            .filter((u) => u.moatRound !== null && !(shown && u.moatRound === this.currentRound && this.isIntelFogged(u)))
            .sort((a, b) => a.world.z - b.world.z)
            .map((u) => moatSite(u.world.x, u.world.z));
    }

    /**
     * Why this Stronghold can't get a moat now: 'never' (no Stronghold, has one, or the ground lies
     * too high), 'blocked' (something in the ring that isn't its seat's to sell) — null: it can.
     */
    moatRefusal(unit: Unit): 'never' | 'blocked' | null {
        if (unit.type.baseAnchor !== 'stronghold' || unit.destroyed || unit.moatRound !== null) return 'never';
        if (!this.map.terrain.moatFits(moatSite(unit.world.x, unit.world.z))) return 'never';
        const foreign = (u: Unit) => u.seat !== unit.seat || u.team !== unit.team || (u.type.structure && !u.type.extra);
        return this.unitsInMoat(unit).some(foreign) ? 'blocked' : null;
    }

    /** the packs and walls (with the archers posted on them) that stand where this Stronghold's moat would run */
    unitsInMoat(keep: Unit): Unit[] {
        const site = moatSite(keep.world.x, keep.world.z);
        const standing = this.units.filter((u) => {
            if (u === keep || u.hostUnitId !== null || (u.type.extra && !u.type.wall)) return false;
            const cells = this.coveredCells(this.footprintOf(u.type, u.rotated), u.cell) ?? [];
            return cells.some((cell) => {
                const c = this.map.cellCenter(cell.col, cell.row);
                return inMoat(site, c.x, c.z);
            });
        });
        return standing.flatMap((u) => [u, ...this.units.filter((p) => p.hostUnitId === u.id)]);
    }

    private moatPreview: { key: string; group: Group } | null = null;
    /** the moat tile is hovered: the ring in faint red, and in strong red what digging it would sell (null: off) */
    showMoatPreview(keep: Unit | null): void {
        const lost = keep ? this.unitsInMoat(keep).filter((u) => u.hostUnitId === null) : [];
        const key = keep ? `${keep.id}|${lost.map((u) => `${u.id}:${u.cell.col},${u.cell.row},${u.rotated}`).join(';')}` : '';
        if (key === (this.moatPreview?.key ?? '')) return;
        if (this.moatPreview) {
            this.scene.remove(this.moatPreview.group);
            for (const m of this.moatPreview.group.children as Mesh[]) {
                m.geometry.dispose();
                (m.material as MeshBasicMaterial).dispose();
            }
            this.moatPreview = null;
        }
        if (!keep) return;
        const group = new Group();
        const plate = (x: number, z: number, halfX: number, halfZ: number, opacity: number, lift: number) => {
            const material = new MeshBasicMaterial({ color: INVALID_COLOR, transparent: true, opacity, depthWrite: false, ...GROUND_DECAL_OFFSET });
            const mesh = new Mesh(drapeRectGeometry(halfX, halfZ, 0, x, z), material);
            setDrapedMeshPosition(mesh, x, z, lift);
            mesh.renderOrder = DRAPE_RENDER_ORDER;
            group.add(mesh);
        };
        for (const r of moatRects(moatSite(keep.world.x, keep.world.z))) {
            plate((r.x0 + r.x1) / 2, (r.z0 + r.z1) / 2, (r.x1 - r.x0) / 2, (r.z1 - r.z0) / 2, 0.25, 0);
        }
        for (const u of lost) {
            const fp = this.footprintOf(u.type, u.rotated);
            const c = this.map.areaCenter(u.cell, fp.cols, fp.rows);
            plate(c.x, c.z, (fp.cols * CELL) / 2, (fp.rows * CELL) / 2, 0.7, 0.05);
        }
        this.scene.add(group);
        this.moatPreview = { key, group };
    }

    /** the tiles these board extras cover, my own or theirs (not `self` / `group`, which are moving) */
    private extraCellKeys(which: (type: UnitType) => boolean, self: Unit | null, group: readonly Unit[]): Set<string> {
        const keys = new Set<string>();
        for (const u of this.units) {
            if (!u.type.extra || !which(u.type) || u.destroyed || u === self || group.includes(u)) continue;
            for (const c of this.coveredCells(this.footprintOf(u.type, u.rotated), u.cell) ?? []) keys.add(cellKey(c));
        }
        return keys;
    }

    /** one of these board extras covers the tile — without listing all of them: the AI asks for thousands of tiles */
    private extraOn(cell: Cell, which: (type: UnitType) => boolean, self: Unit | null, group: readonly Unit[]): boolean {
        for (const u of this.units) {
            if (!u.type.extra || !which(u.type) || u.destroyed || u === self) continue;
            const { cols, rows } = u.type.footprint;
            const w = u.rotated ? rows : cols;
            const h = u.rotated ? cols : rows;
            if (cell.col < u.cell.col || cell.row < u.cell.row || cell.col >= u.cell.col + w || cell.row >= u.cell.row + h) continue;
            if (!group.includes(u)) return true;
        }
        return false;
    }

    private toLocal(e: PointerEvent): { x: number; y: number } {
        const rect = this.surface.getBoundingClientRect();
        return { x: e.clientX - rect.left, y: e.clientY - rect.top };
    }

    private footprintOf(type: UnitType, rotated: boolean): GridExtent {
        return rotated
            ? { cols: type.footprint.rows, rows: type.footprint.cols }
            : type.footprint;
    }

    /**
     * Where a pack carried over `cell` lands: centred on it — or, for a wall,
     * snapped onto an open end of my side's walls nearby (see wallSnap).
     * `moving` is the placed wall being carried (it isn't a wall to join).
     */
    private landingAnchor(type: UnitType, rotated: boolean, cell: Cell, moving: Unit | null): { anchor: Cell; socket: Cell | null } {
        const free = this.centeredAnchor(type, rotated, cell);
        if (!type.wall || !WALL_PLACEMENT.snap) return { anchor: free, socket: null };
        const fp = this.footprintOf(type, rotated);
        const seat = moving?.seat ?? this.localSeat;
        return snapWallAnchor(
            free,
            fp,
            this.joinableWalls(moving),
            (anchor) => {
                const cells = this.coveredCells(fp, anchor);
                return (
                    cells !== null &&
                    cells.every((c) => this.deployCellOk('player', c, type, seat) && this.cellFree(type, c, moving)) &&
                    this.wallOverlapOk(type, cells, moving)
                );
            },
            (f, a) => this.coveredCells(f, a),
        );
    }

    /** my side's placed walls (not the one being carried) */
    private joinableWalls(moving: Unit | null): PlacedWall[] {
        return this.units
            .filter((u) => u.type.wall && u.team === 'player' && !u.destroyed && u !== moving)
            .map((u) => ({ anchor: u.cell, fp: this.footprintOf(u.type, u.rotated) }));
    }

    /** the wall rings for a carried wall landing at `anchor`, and the click on a fresh snap */
    private showWallMarkers(
        type: UnitType,
        rotated: boolean,
        landing: { anchor: Cell; socket: Cell | null },
        moving: Unit | null,
        timeSeconds: number,
    ): void {
        if (!WALL_PLACEMENT.snap) {
            this.lastWallSnap = null;
            this.wallMarkers.hide();
            return;
        }
        const snapKey = landing.socket ? cellKey(landing.socket) : null;
        if (snapKey && snapKey !== this.prevWallSnap) this.onWallSnap?.();
        this.lastWallSnap = snapKey;
        this.wallMarkers.show(
            openWallEnds(this.joinableWalls(moving)),
            landing.socket,
            wallEnds(landing.anchor, this.footprintOf(type, rotated)),
            timeSeconds,
        );
    }

    /** anchor cell so the footprint is centered on the given cell */
    private centeredAnchor(type: UnitType, rotated: boolean, center: Cell): Cell {
        const fp = this.footprintOf(type, rotated);
        return {
            col: center.col - Math.floor((fp.cols - 1) / 2),
            row: center.row - Math.floor((fp.rows - 1) / 2),
        };
    }

    private cellAt(x: number, y: number): Cell | null {
        const rect = this.surface.getBoundingClientRect();
        const ground = screenToTerrain(this.rig, x, y, rect.width, rect.height);
        return ground ? this.map.worldToCell(ground) : null;
    }

    /** latest pointer in canvas-local pixels (for tactic previews / drag hover) */
    get lastPointer(): { x: number; y: number } | null {
        return this.pointer;
    }

    /** update hover tracking from a client-space pointer (inventory strip drags) */
    setPointerFromClient(clientX: number, clientY: number): void {
        const rect = this.surface.getBoundingClientRect();
        this.pointer = { x: clientX - rect.left, y: clientY - rect.top };
    }

    /** drop hover so an armed tactic does not stamp a preview from a stale / strip click */
    clearPointer(): void {
        this.pointer = null;
    }

    /** canvas-local point from a client-space event */
    clientToLocal(clientX: number, clientY: number): { x: number; y: number } {
        const rect = this.surface.getBoundingClientRect();
        return { x: clientX - rect.left, y: clientY - rect.top };
    }

    /** all tiles under the footprint, or null when part of it is off the map */
    private coveredCells(fp: GridExtent, anchor: Cell): Cell[] | null {
        const cells: Cell[] = [];
        for (let c = 0; c < fp.cols; c++) {
            for (let r = 0; r < fp.rows; r++) {
                const cell = { col: anchor.col + c, row: anchor.row + r };
                if (!this.map.inBounds(cell)) return null;
                cells.push(cell);
            }
        }
        return cells;
    }

    /** green footprint plate over a pack that an armed thing may be applied to */
    /**
     * A faint frame under the unit the mouse is over — own or a visible
     * enemy's — while nothing rides the cursor and nothing is being aimed.
     * Not under what is selected already (that has its own frame).
     */
    private paintHoverHint(timeSeconds: number): void {
        this.hoverHintMesh.visible = false;
        this.hoveredUnit = null;
        if (!this.enabled || !this.pointer || this.rectActive || this.pointerCarries || this.itemArmed?.()) return;
        // an archer on a tower / wall only comes back while his building is selected
        // (garrisonPickable) — then he is what a click takes, so he gets the frame
        const over = this.pickUnitAt(this.pointer.x, this.pointer.y);
        if (!over || over.destroyed || this.isHighlighted(over)) return;
        if (over.team !== 'player' && !this.enemyIntelVisible(over)) return;
        this.hoveredUnit = over;
        // a movable pack has its plate already: updateMovablePlates brightens that one
        if (this.isMovable(over)) return;
        // a fogged enemy's frame goes where it was last seen, like the pack itself
        const snap = this.isFogged(over) ? this.intelSnapshot.get(over.id) : undefined;
        const fp = this.footprintOf(over.type, snap?.rotated ?? over.rotated);
        const center = over.gridless
            ? new Vector3(over.world.x, over.world.y, over.world.z)
            : this.map.areaCenter(snap?.cell ?? over.cell, fp.cols, fp.rows);
        const material = this.hoverHintMesh.material as MeshBasicMaterial;
        this.placeFootprintPlate(this.hoverHintMesh, material, center, fp, this.standingPlateColor(over), timeSeconds, false, 0.035, over.pinnedY ?? undefined, over);
    }

    /**
     * The plate colour of a unit standing still (selected, hovered, inside the
     * rubber band): green while it is mine and can still move, else its owner's
     * colour — mine once it stands for good (an older wall, a tower), an
     * enemy's, an ally's, the horde's. A carried pack shows green / pink for
     * where it may land instead.
     */
    private standingPlateColor(u: Unit): number {
        return this.isMovable(u) ? VALID_COLOR : this.ownerHex(u);
    }

    private paintPackHoverPlate(over: Unit, timeSeconds: number): void {
        const snap = this.isFogged(over) ? this.intelSnapshot.get(over.id) : undefined;
        const cell = snap?.cell ?? over.cell;
        const plateFp = snap
            ? this.footprintOf(over.type, snap.rotated)
            : this.footprintOf(over.type, over.rotated);
        // a pinned post (Stronghold archer) has no grid cell — mark it where it stands
        const center = over.gridless
            ? new Vector3(over.world.x, over.world.y, over.world.z)
            : this.map.areaCenter(cell, plateFp.cols, plateFp.rows);
        this.placeFootprintPlate(
            this.hoverMesh,
            this.hoverMaterial,
            center,
            plateFp,
            VALID_COLOR,
            timeSeconds,
            true,
            0.04,
            over.pinnedY ?? undefined,
            over,
        );
    }

    private updateMarkers(timeSeconds: number): void {
        const sel = this.selectedUnit;
        this.hoverMesh.visible = false;
        this.paintHoverHint(timeSeconds);
        this.wallMarkers.hide();
        this.prevWallSnap = this.lastWallSnap;
        this.lastWallSnap = null;
        this.selectMesh.visible = false;
        this.rangeMesh.visible = false;
        this.fovMesh.visible = false;
        this.minRangeMesh.visible = false;
        this.auraMesh.visible = false;
        for (const m of this.groupRangeMeshes) m.visible = false;
        for (const m of this.groupMinRangeMeshes) m.visible = false;
        for (const m of this.escortMeshes) m.visible = false;
        [this.escortPulseWas, this.escortPulse] = [this.escortPulse, this.escortPulseWas];
        this.escortPulse.clear();
        this.endEscortPulse(timeSeconds);
        this.itemDropHovering = false;
        this.itemDropOnForge = false;

        if (this.editorPlate) {
            const { type, anchor, rotated, valid } = this.editorPlate;
            const fp = this.footprintOf(type, rotated);
            const center = this.map.areaCenter(anchor, fp.cols, fp.rows);
            this.placeFootprintPlate(this.hoverMesh, this.hoverMaterial, center, fp, valid ? VALID_COLOR : INVALID_COLOR, timeSeconds, true);
            this.targetPreview.clear();
            return;
        }

        // (the bands only while a wall is in hand: shown again below)
        if (!(this.pendingType?.wall && this.pendingUnit && this.enabled && !this.editorPlate)) this.wallGapZones.hide();
        // an extra riding the cursor: ghost mesh + footprint plate + effect ring
        if (this.pendingType && this.pendingUnit && this.enabled) {
            this.showGroupPlates([], null, false, timeSeconds);
            this.targetPreview.clear();
            if (this.wallLine) {
                this.showWallLine(this.pendingType, timeSeconds);
                return;
            }
            const cell = this.pointer ? this.cellAt(this.pointer.x, this.pointer.y) : null;
            if (!cell) {
                this.pendingUnit.view.position.set(0, -9999, 0);
                this.wallLineEl.style.display = 'none';
                return;
            }
            const type = this.pendingType;
            if (type.wall) {
                this.showWallStart(type, cell, timeSeconds);
                return;
            }
            const rotated = this.pendingRotated;
            const fp = this.footprintOf(type, rotated);
            const landing = this.landingAnchor(type, rotated, cell, null);
            const anchor = landing.anchor;
            const cells = this.coveredCells(fp, anchor);
            const valid =
                cells !== null &&
                cells.every((c) => this.deployCellOk('player', c, type, this.localSeat) && this.cellFree(type, c, null)) &&
                this.wallOverlapOk(type, cells, null);
            const center = this.map.areaCenter(anchor, fp.cols, fp.rows);
            this.pendingUnit.view.position.set(center.x, 0, center.z);
            this.pendingUnit.seatMembers(center.x, center.z);
            this.placeFootprintPlate(
                this.hoverMesh,
                this.hoverMaterial,
                center,
                fp,
                valid ? VALID_COLOR : INVALID_COLOR,
                timeSeconds,
                true,
            );
            // show what it will cover: dome radius, or the rocket's trigger range
            const radius = type.shield?.radius ?? type.rocket?.range;
            if (radius) {
                placeRangeRing(this.rangeMesh, center.x, center.z, radius);
            }
            return;
        }

        // while rubber-banding: highlight what the rect would select
        if (this.rectActive) {
            this.showGroupPlates(this.rectPreview, null, false, timeSeconds, PLATE_HOVER);
            this.targetPreview.clear();
            return;
        }
        // a formation is carried as one rigid shape, each pack showing its own validity
        if (this.formationActive && this.enabled) {
            const cell = this.pointer ? this.cellAt(this.pointer.x, this.pointer.y) : null;
            const center = this.groupCenterCell();
            const delta = cell ? { dc: cell.col - center.col, dr: cell.row - center.row } : null;
            this.showGroupPlates(this.selectedGroup, delta, true, timeSeconds);
            // the rings ride along, each where its pack would land
            if (delta) this.showGroupRanges(this.selectedGroup, delta);
            this.targetPreview.clear();
            this.showEscort(timeSeconds);
            return;
        }
        // a group that stays put (some member can't move): its frames only
        if (this.selectedGroup.length > 0 && this.enabled) {
            this.showGroupPlates(this.selectedGroup, null, false, timeSeconds);
            this.showGroupRanges(this.selectedGroup);
            this.targetPreview.clear();
            this.showEscort(timeSeconds);
            return;
        }
        this.showGroupPlates([], null, false, timeSeconds);
        // armed inventory item: green footprint over a pack that can take the drop
        if (this.itemDropValid && this.enabled && this.pointer) {
            const over = this.pickUnitAt(this.pointer.x, this.pointer.y);
            if (over && !over.destroyed && this.itemDropValid(over)) {
                this.itemDropHovering = true;
                this.itemDropOnForge = hasAbility(over.type, 'forge');
                this.targetPreview.clear();
                this.paintPackHoverPlate(over, timeSeconds);
                return;
            }
        }
        // armed own-unit tactic: same affordance as a rune drop
        if (this.tacticTargetValid && this.enabled && this.pointer) {
            const over = this.pickUnitAt(this.pointer.x, this.pointer.y);
            if (over && !over.destroyed && this.tacticTargetValid(over)) {
                this.targetPreview.clear();
                this.paintPackHoverPlate(over, timeSeconds);
                return;
            }
        }
        if (!sel || !this.enabled) {
            this.targetPreview.clear();
            return;
        }

        const fp = this.footprintOf(sel.type, sel.rotated);
        const cell = this.pointer ? this.cellAt(this.pointer.x, this.pointer.y) : null;

        // a PICKED-UP movable pack rides the cursor; mere selection only pulses the plate
        let markerCenter: Vector3;
        if (this.carryingSelected && this.isMovable(sel)) {
            const landing = cell ? this.landingAnchor(sel.type, sel.rotated, cell, sel) : null;
            if (landing && sel.type.wall) this.showWallMarkers(sel.type, sel.rotated, landing, sel, timeSeconds);
            const center = landing
                ? this.map.areaCenter(landing.anchor, fp.cols, fp.rows)
                : this.map.areaCenter(sel.cell, fp.cols, fp.rows);
            if (landing) {
                const anchor = landing.anchor;
                const cells = this.coveredCells(fp, anchor);
                const valid =
                    cells !== null &&
                    cells.every((c) => this.deployCellOk('player', c, sel.type, sel.seat) && this.cellFree(sel.type, c, sel)) &&
                    this.wallOverlapOk(sel.type, cells, sel);
                this.hoverMaterial.color.setHex(valid ? VALID_COLOR : INVALID_COLOR);
            } else {
                this.hoverMaterial.color.setHex(VALID_COLOR);
            }
            this.applyViewHeight(sel, center.x, center.z, true);
            this.placeFootprintPlate(
                this.hoverMesh,
                this.hoverMaterial,
                center,
                fp,
                this.hoverMaterial.color.getHex(),
                timeSeconds,
                true,
                undefined,
                undefined,
                sel,
            );
            markerCenter = center;
        } else {
            // fogged enemies stay at their phase-start pose — selection must
            // not reveal the live cell by snapping the mesh there
            const snap = this.isFogged(sel) ? this.intelSnapshot.get(sel.id) : undefined;
            const world = snap?.world ?? sel.world;
            const cell = snap?.cell ?? sel.cell;
            const plateFp = snap
                ? this.footprintOf(sel.type, snap.rotated)
                : fp;
            if (snap) this.applySnapshotPose(sel, snap);
            else sel.view.position.copy(world);
            sel.seatMembers(world.x, world.z);
            // A pack spawned straight into the world (Stronghold archer, horde
            // ring) has no grid cell — spawnAtWorld stores a {0,0} placeholder.
            // Reading it here put the selection plate and the range marker in
            // the corner of the board instead of under the unit, which is why
            // clicking a Stronghold archer showed nothing at all.
            const center = sel.gridless
                ? new Vector3(world.x, world.y, world.z)
                : this.map.areaCenter(cell, plateFp.cols, plateFp.rows);
            this.placeFootprintPlate(
                this.hoverMesh,
                this.hoverMaterial,
                center,
                plateFp,
                this.standingPlateColor(sel),
                timeSeconds,
                true,
                0.04,
                sel.pinnedY ?? undefined,
                sel,
            );
            markerCenter = center;
        }

        // attack / min-range rings for any selected pack (own or enemy)
        if (!sel.type.structure && this.rangeOf) {
            const shape = this.rangeOf(sel, markerCenter.x, markerCenter.z);
            const own = sel.type.collisionRadius;
            const radius: RangeShape = typeof shape === 'number' ? shape + own : (dx, dz) => shape(dx, dz) + own;
            if (sel.fovYaw != null) {
                placeFovWedge(
                    this.fovMesh,
                    markerCenter.x,
                    markerCenter.z,
                    radius,
                    sel.fovYaw,
                    STRONGHOLD_ARCHER_FOV_HALF,
                );
            } else {
                placeRangeRing(this.rangeMesh, markerCenter.x, markerCenter.z, radius);
            }
            // inner dead-zone ring for units with a min range
            const minRange = this.minRangeOf?.(sel) ?? 0;
            if (minRange > 0) {
                placeRangeRing(this.minRangeMesh, markerCenter.x, markerCenter.z, minRange + sel.type.collisionRadius);
            }
        }
        // gold aura ring for packs with a special-ability radius (Golden Aura)
        if (this.auraRangeOf) {
            const auraRadius = this.auraRangeOf(sel);
            if (auraRadius) {
                placeRangeRing(this.auraMesh, markerCenter.x, markerCenter.z, auraRadius);
                pulseAuraRing(this.auraMesh, performance.now());
            }
        }

        // (the marching arrows of where it heads: BattleOverlays, from the sim's own plan)
        this.targetPreview.clear();
        this.showEscort(timeSeconds);
    }

    /**
     * Deployment, escort (escort.ts), live while carried: an engine of mine in the selection — its
     * circle, and it and the packs that follow it pulse; a pack that follows one — the same for its
     * engine, so it shows whom it follows. Where a carried pack would land counts.
     */
    private showEscort(timeSeconds: number): void {
        if (!this.enabled) return;
        const sel = this.selectedGroup.length > 0 ? this.selectedGroup : this.selectedUnit ? [this.selectedUnit] : [];
        if (!sel.some((u) => u.team === 'player')) return;
        const at = new Map<Unit, { x: number; z: number }>();
        for (const s of this.selectionSpots() ?? []) at.set(s.unit, { x: s.unit.world.x + s.dx, z: s.unit.world.z + s.dz });
        const posOf = (u: Unit) => at.get(u) ?? u.world;
        const followers = escortHosts(this.allUnits(), posOf);
        const shown = new Set<Unit>();
        for (const u of sel) {
            if (u.team !== 'player') continue;
            const host = escortRadius(u) > 0 ? u : followers.get(u);
            if (host) shown.add(host);
        }
        let n = 0;
        for (const host of shown) {
            let ring = this.escortMeshes[n++];
            if (!ring) {
                ring = createRangeRing(this.scene);
                (ring.material as MeshBasicMaterial).color.setHex(ESCORT_COLOR);
                this.escortMeshes.push(ring);
            }
            const p = posOf(host);
            placeRangeRing(ring, p.x, p.z, escortRadius(host));
            // it blinks with its packs: deep to pale, in step with their glow
            const pulse = 0.5 + 0.5 * Math.sin(timeSeconds * ESCORT_PULSE_RATE);
            const mat = ring.material as MeshBasicMaterial;
            mat.color.setHex(ESCORT_COLOR).lerp(_escortBright, pulse);
            mat.opacity = 0.5 + 0.45 * pulse;
            this.escortPulseUnit(host, timeSeconds);
        }
        for (const [u, h] of followers) if (shown.has(h)) this.escortPulseUnit(u, timeSeconds);
    }

    private escortPulseUnit(u: Unit, timeSeconds: number): void {
        for (const m of u.members) {
            this.escortPulse.add(m.mesh);
            syncBattleTint(m.mesh, 'escort', timeSeconds);
        }
    }

    /**
     * Last frame's pulsing bodies back to their plain look — at the start of the frame's markers,
     * before showEscort tints this frame's again (in the same frame: no flicker).
     */
    private endEscortPulse(timeSeconds: number): void {
        for (const m of this.escortPulseWas) syncBattleTint(m, 'normal', timeSeconds);
        this.escortPulseWas.clear();
    }


    /** the i-th marker plate (made when first needed, in order) */
    private groupPlate(i: number): Mesh {
        let plate = this.groupPlates[i];
        if (!plate) {
            const material = new MeshBasicMaterial({
                transparent: true,
                side: DoubleSide,
                depthWrite: false,
                ...GROUND_DECAL_OFFSET,
            });
            // the same frame as a single selection
            attachSelectPlateShader(material, { opacity: PLATE_SELECTED });
            plate = new Mesh(this.plateGeometry.clone(), material);
            plate.renderOrder = 10;
            this.scene.add(plate);
            this.groupPlates.push(plate);
        }
        return plate;
    }

    /**
     * One plate per group member. Without a delta the packs sit at their
     * committed spots under yellow plates; with a delta (cursor on the map)
     * their views ride the cursor and each plate turns green/red for its own
     * target spot.
     */
    private showGroupPlates(
        units: readonly Unit[],
        delta: { dc: number; dr: number } | null,
        lift: boolean,
        timeSeconds: number,
        /** selected (default), or PLATE_HOVER for the rubber band's preview */
        strength = PLATE_SELECTED,
    ): void {
        for (let i = 0; i < units.length; i++) {
            const unit = units[i]!;
            const plate = this.groupPlate(i);
            setPlateStrength(plate.material as MeshBasicMaterial, strength);
            const fp = this.footprintOf(unit.type, unit.rotated);
            const anchor = delta
                ? { col: unit.cell.col + delta.dc, row: unit.cell.row + delta.dr }
                : unit.cell;
            const center = this.map.areaCenter(anchor, fp.cols, fp.rows);
            const moving = lift && delta !== null;
            if (moving) this.applyViewHeight(unit, center.x, center.z, true);
            else {
                unit.view.position.set(center.x, unit.world.y, center.z);
                if (unit.type.structure) unit.seatMembers(center.x, center.z);
            }
            // standing still (selected, or inside the rubber band): by what it is (standingPlateColor);
            // carried: green / pink for whether each pack may land there
            const color = !delta
                ? this.standingPlateColor(unit)
                : this.groupSpotValid(unit, anchor, units)
                  ? VALID_COLOR
                  : INVALID_COLOR;
            this.placeFootprintPlate(
                plate,
                plate.material as MeshBasicMaterial,
                center,
                fp,
                color,
                timeSeconds,
                true,
                0.035,
                undefined,
                unit,
            );
        }
        for (let i = units.length; i < this.groupPlates.length; i++) this.groupPlates[i]!.visible = false;
    }
}

/** a line of walls being drawn (see wallDraw) */
interface WallLine {
    /** its tower tiles, the first one where it was begun */
    nodes: Cell[];
    /** begun on the end of a wall of mine */
    joined: boolean;
    /** its fronts to the other side than they would look on their own */
    turned: boolean;
    /** begun with a click: no button is held */
    latched: boolean;
    /** what `pieces` were worked out for */
    key: string;
    pieces: WallLineSpot[];
    side: 1 | -1;
    /** how far the preview has grown: whole pieces, tiles of the next, and where that one lies */
    shown: { full: number; len: number; tip: string; posed: string; at: number };
}

/** one wall of a line being drawn: to be built, not possible there (or not affordable), or standing already */
interface WallLineSpot {
    anchor: Cell;
    rotated: boolean;
    flipped: boolean;
    center: Vector3;
    state: 'ok' | 'blocked' | 'there';
    /** blocked for running along another wall too near (the parallel rule) */
    parallel?: boolean;
}

/** a wall's tiles, in order along it (its two end tiles first and last) */
interface WallTiles {
    cells: readonly Cell[];
    keys: Set<string>;
}

function wallTiles(cells: readonly Cell[]): WallTiles {
    return { cells, keys: new Set(cells.map(cellKey)) };
}

const SIDES = [
    { col: -1, row: 0 },
    { col: 1, row: 0 },
    { col: 0, row: -1 },
    { col: 0, row: 1 },
] as const;

/** the bought tower: an extra that takes its ground like a building (walls may run into it) */
function isTower(type: UnitType): boolean {
    return !!type.extra && !!type.garrison;
}

/**
 * The parallel rule (keep PARALLEL_GAP empty tiles between walls running side by side), off for
 * now: old replays were built without it, and their walls would be refused. Kept to turn on again.
 */
const PARALLEL_RULE = false;
/** two parallel walls along more than this many tiles of each other… */
const PARALLEL_OVERLAP = 2;
/** …keep at least this many empty tiles between them */
const PARALLEL_GAP = 4;

/** a straight wall's run: along columns (a row) or rows (a column); null for a single tile */
function wallRun(w: WallTiles): { horizontal: boolean; line: number; lo: number; hi: number } | null {
    if (w.cells.length < 2) return null;
    const a = w.cells[0]!;
    const b = w.cells[w.cells.length - 1]!;
    if (a.row === b.row) return { horizontal: true, line: a.row, lo: Math.min(a.col, b.col), hi: Math.max(a.col, b.col) };
    if (a.col === b.col) return { horizontal: false, line: a.col, lo: Math.min(a.row, b.row), hi: Math.max(a.row, b.row) };
    return null;
}

/** two parallel walls side by side along more than PARALLEL_OVERLAP tiles, fewer than PARALLEL_GAP empty tiles apart */
function tooCloseParallel(a: WallTiles, b: WallTiles): boolean {
    if (!PARALLEL_RULE) return false;
    const ra = wallRun(a);
    const rb = wallRun(b);
    if (!ra || !rb || ra.horizontal !== rb.horizontal) return false;
    const apart = Math.abs(ra.line - rb.line);
    if (apart === 0 || apart > PARALLEL_GAP) return false;
    const along = Math.min(ra.hi, rb.hi) - Math.max(ra.lo, rb.lo) + 1;
    return along > PARALLEL_OVERLAP;
}

/** whether two walls share a tile or touch side by side */
function wallsMeet(a: WallTiles, b: WallTiles): boolean {
    return a.cells.some((c) => b.keys.has(cellKey(c)) || SIDES.some((d) => b.keys.has(cellKey({ col: c.col + d.col, row: c.row + d.row }))));
}

/**
 * The wall rules for `wall` among `others`:
 * - overlaps: one shared tile at most — or two when one of them is its own
 *   end tile (a corner): both its ends, or an end and one more tile that
 *   lies on a different wall than the end's
 * - neighbours: of each other wall, at most one tile may touch it side by
 *   side (diagonals and the tiles both share don't count) — no wall right in
 *   front of or along another; joins and corners stay free
 * - parallels: two walls side by side along more than PARALLEL_OVERLAP tiles
 *   keep PARALLEL_GAP empty tiles between them (room to fight in between)
 */
function wallFits(wall: WallTiles, others: readonly WallTiles[]): boolean {
    if (wall.cells.length === 0) return true;
    for (const o of others) if (tooCloseParallel(wall, o)) return false;
    const ends = new Set([cellKey(wall.cells[0]!), cellKey(wall.cells[wall.cells.length - 1]!)]);
    // each shared tile, and the walls on it
    const shared = new Map<string, Set<WallTiles>>();
    for (const o of others) {
        let touching = 0;
        for (const c of o.cells) {
            const key = cellKey(c);
            if (wall.keys.has(key)) {
                const on = shared.get(key) ?? new Set<WallTiles>();
                on.add(o);
                shared.set(key, on);
                continue;
            }
            const beside = SIDES.some((d) => {
                const n = cellKey({ col: c.col + d.col, row: c.row + d.row });
                return wall.keys.has(n) && !o.keys.has(n);
            });
            if (beside && ++touching > 1) return false;
        }
    }
    if (shared.size <= 1) return true;
    if (shared.size > 2) return false;
    const [[a, onA], [b, onB]] = [...shared] as [[string, Set<WallTiles>], [string, Set<WallTiles>]];
    const endA = ends.has(a);
    const endB = ends.has(b);
    if (endA && endB) return true;
    if (!endA && !endB) return false;
    // an end and one more tile: not both on the same wall
    for (const w of onA) if (onB.has(w)) return false;
    return true;
}
