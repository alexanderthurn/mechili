import { conformToGround } from './groundConform';
import { WALL_THICK, wallGrown } from './wallDrape';
import { buildBridge, buildLadder, carriedLadderSize, poseLadder, showCarriedLadder } from './crossingMesh';
import { Vector3, type Group } from 'three';
import {
    ACID_DPS_PERCENT,
    applyBurnStatus,
    FIRE_TINT_NORMAL,
    FIRE_TINT_NOSCAR,
    GROUND_FROST,
    HAZARD_DRIP_FALL_SEC,
    HazardField,
    OIL_DIRECTED_BACK,
    OIL_DIRECTED_CROSS,
    OIL_DIRECTED_FWD,
    OIL_DIRECTED_LENGTH_MUL,
    OIL_DIRECTED_TAIL_FRAC,
    OIL_SPEED_MULT,
    insideAnyShield,
    livingShieldDisks,
    resolveFireProfile,
    type FireProfile,
    type HazardPour,
    type ShieldDisk,
} from './fire';
import type { SeatId } from './seats';
import { detAtan2, detCos, detPow2, detSin, hypot, wrapPi } from './detMath';
import { escortHosts } from './escort';
import { FLAME_JET_SPEED, FLAME_MOUTH_R, flameLandRadius, flameSplashRadius, inFlame, STATIC_MOUTH_AHEAD } from './flameShape';
import { mulberry32, simGroundHeightAt, simGroundSupportAt, worldHeightAt } from './map';
import { GROUND_UNIT_Y } from './groundQuality';
import {
    effectiveWeaponReach,
    RANGE_ELEV_MAX_BONUS,
    resolveSlopeMove,
    SLOPE_STRUGGLE,
    type ElevationMode,
} from './terrainCombat';
import { ICE_TOP_Y } from './moat';
import { BOAT_KEEL_Y, dryLike, pushOntoWater, pushOutOfWater, WADE_STEPS, waterStepAt, WATER_TILE, wadeStep, waterRects, waterTileAt, type WaterMap } from './water';
import { DEFAULT_SETTINGS } from './settings';
import {
    METEOR_GREAT_FALL_SEC,
    METEOR_SHARD_FALL_SEC,
    RALLY_ROUTE_RADIUS,
    RALLY_ROUTE_REACH,
    RALLY_ROUTE_STUCK_SEC,
    type RallyRoute,
} from './tactics';
import {
    effectiveFlying,
    effectiveTargets,
    levelScaleMultFromTechs,
    TechTree,
    type ResolvedStats,
} from './tech';
import { ownedCleaveTechs, ownedOnKillTechs, ownedProduceTechs, techsForUnit } from './techCatalog';
import {
    isFixture,
    mountSeatAt,
    DEPLOY_AIR_Y,
    STRONGHOLD_ARCHER_FOV_HALF,
    bloodColorOf,
    resolveDeathWear,
    projectileAimY,
    clearBattleTint,
    syncBattleTint,
    techForUnit,
    type BattleTeam,
    type BattleTint,
    type Team,
    type TechDef,
    type Unit,
    type UnitType,
    breathOf,
    levelBasisOf,
    walkRateAtFullSpeed,
    strongholdArcherSlotWorld,
    isMarkable,
    spawnLevel,
    type SpawnSpec,
    type TechProduce,
} from './units';
import { getUnitInstanceRenderer } from './unitInstances';
import type { TypeRegistry } from './content/typeRegistry';
import { computeCrowWingRate, crowWingDeathSplay, setCrowWingDeathSplay, setCrowWingRateOnProxy, setCrowWingRestOnProxy } from './crowWingFlap';
import { MAX_GAIT_RATIO } from './gait';
import { hasUnitDeathAnim, playUnitDeathAnim, playUnitFireAnim, unitDeathFallLocal } from './unitAnimated';
import { altLoadTechOf, turretPitchOf, attackNodeWorld, getUnitAttackNodeLocal, getUnitVisualHalfWidth, getUnitVisualHeight, groundConformOf, instancedSkinOf, usesWingFlapModel } from './unitModels';
import { driveFlyerSkin, driveGroundSkin, holdInstancedSkinBeam, iceInstancedSkin, instancedSkinAttackWorld, instancedSkinGoreWorld, instancedSkinClutchWorld, setInstancedSkinEmber, playInstancedSkinFire, playInstancedSkinOnce, setInstancedSkinAlt, setInstancedSkinTurret, setInstancedSkinTurretPitch, skinWalkRate } from './instancedSkin';
import {
    beginDeathClip,
    beginDeathFall,
    beginDeathTip,
    clearDeathClip,
    clearDeathFall,
    clearDeathTip,
    clearCorpsePose,
    AIR_DEATH_KNOCK_LIFT,
    AIR_DEATH_MOMENTUM,
    crashDriftFromKnock,
    crashKnockPower,
    MAX_CRASH_DRIFT,
    crashLandFromFall,
    deathFallDuration,
    deathTipAmount,
    deathTipFromKnock,
    deathYawFromKnock,
    settleCorpseFlat,
    settleCorpsePose,
    alignSettledCorpse,
    snapFlyerForDeathFall,
    tickDeathClip,
    tickDeathFall,
    tickDeathTip,
    type CrashLand,
    type DeathClipState,
    type DeathFallState,
    type DeathTipState,
} from './deathFall';
import {
    beginHammerCrush,
    clearBuildingCollapse,
    CLUB_CRUSH_XZ,
    CLUB_CRUSH_Y,
    groundTipAt,
    hammerCrushSpin,
    HAMMER_CRUSH_SEAT_Y,
    tickBuildingCollapse,
    type BuildingCollapseState,
} from './buildingCollapse';
import type { CpuTimings } from '../ui/debug';
import { type SimConfig, type SpellStrike, type SpellZone, type SpellRise, type SpellIgnite } from './simConfig';
import { type Actor, newActor, actorTeam, actorSeat, hasShieldHp, type DamageChannel, HURT_BAR_SECONDS, type Projectile, type SimEvent } from './simActor';

/** golden units take 30% less damage on top of debuff immunity */
export const GOLDEN_DAMAGE_TAKEN_MULT = 0.7;
/** battle clock time when golden auras ({@link UnitType.aura}) are applied once (after other pre-battle effects) */
export const GOLDEN_AURA_APPLY_AT = 0.1;
/** storm bolt: personal hex duration (refreshed on each hit) */
export const STORM_HEX_SEC = 5;
/** wheeled units start rolling downhill past this grade (rise per run; walkers are only stopped at SLOPE_BLOCK_GRADE) */
const WHEEL_SLIP_GRADE = 0.45;
/**
 * Posted up on a building or in a carrier's basket: what reaches him of a blast (the
 * stone or the basket takes the rest; a wall's posts have their own, UnitType.wall.posts.cover).
 * Melee can't reach him from the ground at all (PERCH_REACH).
 */
const PERCHED_COVER = { splash: 0.2, shot: 1, steep: 90 } as const;
/** ground attackers without projectiles reaching less than this can't strike a perched unit */
const PERCH_REACH = 10;
/** a wall crawler on a building: its faces stand this much of the model's widest half-extent out */
const CRAWL_BUILDING_FIT = 0.8;
/** …and how high it stands there, of the model's height (a roof without a parapet) */
const CRAWL_ROOF = 0.8;
/** a wall crawler on a building: its battlements' rim (inside the face) and how high they stand over its posts; tweak live */
const CRAWL_RIM = 1;
const CRAWL_MERLON = 1.3;
/** a wall crawler on a face: how far out of the stone its feet (its belly) are held */
const CRAWL_FACE_GAP = 0.1;
/** a wall crawler up or down a face: of its walking pace, straight up or down (1 = as fast as it walks); tweak live */
const CRAWL_CLIMB_SPEED = 1;
/** a melee wall crawler (and who fights one) reaches no higher or lower than this */
const CRAWL_REACH_Y = 3;
/** render: how far a wall crawler tips its nose up (or down) on a face, radians, and how fast it tips */
const CRAWL_PITCH_MAX = 1.45;
const CRAWL_PITCH_RATE = 8;
/**
 * Ice is slippery: per second, the share of the gap between how a unit on ice moves (its
 * last step's motion) and how it wants to move that it can close. Low = it drifts on the way
 * it was going, turns wide and slides on when it stops (1 ≈ a second to come round).
 */
const ICE_GRIP = 1.1;
/** a strafing flyer coming round: past this much off its nose (rad) it keeps turning the way it began */
const STRAFE_COMMIT_TURN = 2;
/** render, attack runs: its nose follows its climb / dive up to this (rad); it rolls this much per rad/s of turn, at most this (rad) */
const RUN_PITCH_MAX = 0.7;
const RUN_BANK_PER_TURN = 1.1;
const RUN_BANK_MAX = 0.9;
/**
 * attack runs fly with inertia: turn rate wanted per rad still to turn (it eases out onto its
 * heading), and how fast the turn rate may change (× its turnRate, per s); climb wanted per world
 * unit still to climb (it levels out early), its change (world/s²); its speed's change (× per s);
 * never lower than this
 */
const RUN_TURN_GAIN = 1.6;
const RUN_TURN_ACCEL = 2.5;
const RUN_CLIMB_GAIN = 0.7;
const RUN_CLIMB_ACCEL = 14;
const RUN_SPEED_ACCEL = 0.5;
const RUN_FLOOR = 6;
/** attack runs: this near its nose (rad) a target counts as lined up — the run begins */
const RUN_LINED_UP = 0.12;
/** …or this near (rad) when it is inside its run-in already, but still this far out past its reach */
const RUN_ROUGHLY = 0.45;
const RUN_ROOM = 8;
/** render: a big corpse (corpseSink) settles into the ground over this long (s) */
const CORPSE_SINK_SECONDS = 1.2;
/** a big flyer shot down (the dragon) falls its height at this pull (world/s²): ≈ 2 s from 40 */
const BIG_FALL_GRAVITY = 20;
/** attack runs, choosing prey: a turn costs this × its turning radius per rad; a new prey must score under this share of the kept one */
const PREY_TURN_COST = 1.5;
const PREY_SWITCH = 0.7;
/** attack runs: a foe in its lane at least this share of its reach ahead starts a run on the way */
const RUN_ON_WAY = 0.6;
/** a flyer this high above the ground (world units) is out of the usual air layer: the height over it counts toward reaching it, as distance */
const HIGH_AIR = 20;
/** downhill roll speed per unit of grade past WHEEL_SLIP_GRADE (world units / s) */
const WHEEL_SLIP_SPEED = 6;
/** the downhill roll never gets faster than this (world units / s) */
const WHEEL_SLIP_MAX_SPEED = 2;
/** ballista bolts stick in units at least this wide (an ogre, Hans, the Black Spider); smaller ones it pins to the lawn */
const BALLISTA_STICK_MIN_RADIUS = 1.4;
/** move-speed multiplier while storm-hexed (same as Hexing talent) */
export const STORM_HEX_SPEED_MULT = 0.6;
/** units stand still for this long at battle start before moving or firing */
export const BATTLE_START_FREEZE = 1.0;

// SimConfig and the spell schedule types: simConfig.ts
export { type SimConfig, type SpellStrike, type SpellZone, type SpellRise, type SpellIgnite } from './simConfig';

/** corroded (acid) victims take this much extra damage from everything */
export const CORRODE_TAKEN_MULT = 1.25;
/** a frozen unit is brittle: it takes this much more damage while it stands in the ice */
export const FROZEN_TAKEN_MULT = 1.3;
/**
 * A building in an acid pool: this % of its max HP a second (a unit takes ACID_DPS_PERCENT) — a
 * keep's thousands of HP would melt in seconds at the units' rate
 */
const STRUCTURE_ACID_DPS_PERCENT = 0.4;
/** a big unit ({@link BIG_RADIUS} wide and more) stays frozen this share of the time */
const FROZEN_BIG_MULT = 0.5;
/** a frozen flyer falls (stepIceFalls): its pull (world/s²), how near the ground counts as down, its share of max HP lost as it hits, and how fast it climbs back once thawed (world/s) */
const ICE_FALL_GRAVITY = 40;
/** a pack flung out of a body (SpawnSpec.burst): how fast it flies out (min, max), up, and falls */
const DEATH_BURST_SPEED = [1.5, 5] as const;
const DEATH_BURST_LIFT = [6, 12] as const;
const DEATH_BURST_GRAVITY = 30;
const ICE_FALL_LAND = 0.3;
const ICE_FALL_DAMAGE = 0.1;
const ICE_RISE_SPEED = 8;
/** how long the corroded debuff lingers after the last acid tick */
const CORRODE_LINGER_SECONDS = 2;
/** summoned mechs materialize one by one, this far apart */
const SUMMON_STAGGER_SECONDS = 0.12;
/** render-only entrance: ground summons rise, flyers dive, over this long */
const SUMMON_RISE_SECONDS = 0.6;
const SUMMON_DIVE_SECONDS = 0.9;
/** flying cleave slam: fast drop, plant on the lawn, then rise (fits 0.85s interval) */
const FLYER_STOMP_DOWN = 0.16;
const FLYER_STOMP_HOLD = 0.1;
const FLYER_STOMP_UP = 0.4;
const FLYER_STOMP_TOTAL = FLYER_STOMP_DOWN + FLYER_STOMP_HOLD + FLYER_STOMP_UP;

function flyerStomp(age: number): { drop: number; squash: number } {
    if (age < 0 || age >= FLYER_STOMP_TOTAL) return { drop: 0, squash: 0 };
    if (age < FLYER_STOMP_DOWN) {
        const t = age / FLYER_STOMP_DOWN;
        const drop = 1 - (1 - t) * (1 - t);
        return { drop, squash: t * t };
    }
    if (age < FLYER_STOMP_DOWN + FLYER_STOMP_HOLD) {
        return { drop: 1, squash: 1 };
    }
    const t = (age - FLYER_STOMP_DOWN - FLYER_STOMP_HOLD) / FLYER_STOMP_UP;
    return { drop: 1 - t * t, squash: Math.max(0, 1 - t * 3) };
}

const TAU = Math.PI * 2;
/** Within this of the seek yaw, `pivot` units may start walking. */
const TURN_ALIGN_RAD = 0.4;
/** turnMove 'drive': how closely a cart must face its way before it rolls (≈ 3°) */
const DRIVE_ALIGN_RAD = 0.05;
/** loadedFireSpots: how long after the throw the next stone lies in the bucket (the catapult's fire clip) */
const LOADED_RELOAD_S = 0.8;
/** …and how far off its way a rolling cart may get before it stops to turn again (≈ 14°) */
const DRIVE_KEEP_RAD = 0.25;
/** Fallback when a mobile type forgot {@link UnitType.turnRate}. */
const DEFAULT_TURN_RATE = 8;

/** Shortest signed delta from `from` → `to` in (−π, π]. */
/** `v` moved toward `want` by at most `step` */
function approach(v: number, want: number, step: number): number {
    const d = want - v;
    return Math.abs(d) <= step ? want : v + (d > 0 ? step : -step);
}

function deltaAngle(from: number, to: number): number {
    let d = ((to - from) % TAU + TAU) % TAU;
    if (d > Math.PI) d -= TAU;
    return d;
}

/** Ease `a.facing` toward `desiredYaw` by this type's turn rate (mesh synced in syncMeshes). */
function faceToward(a: Actor, desiredYaw: number, dt: number): void {
    if (a.unit.type.structure) return;
    const rate = a.unit.type.turnRate ?? DEFAULT_TURN_RATE;
    const d = deltaAngle(a.facing, desiredYaw);
    const maxStep = rate * dt;
    if (Math.abs(d) <= maxStep) a.facing = desiredYaw;
    else a.facing += Math.sign(d) * maxStep;
    // Keep facing in (−π, π] so long battles don't drift the euler.
    if (a.facing > Math.PI || a.facing <= -Math.PI) {
        a.facing = ((a.facing + Math.PI) % TAU + TAU) % TAU - Math.PI;
    }
    // Sim-step consumers (muzzle, convert ray) read mesh yaw before syncMeshes lerps.
    a.mesh.rotation.y = a.facing;
}

/** {@link UnitType.charge}: a charger hits with its momentum — standMult at a stand, full at a gallop (more with Endless Charge) */
export function chargeMult(a: Actor): number {
    const ch = a.unit.type.charge;
    return ch ? ch.standMult + (1 - ch.standMult) * (a.chargeMomentum ?? 0) : 1;
}

function facingAligned(a: Actor, desiredYaw: number, tol = TURN_ALIGN_RAD): boolean {
    return Math.abs(deltaAngle(a.facing, desiredYaw)) <= tol;
}

function lerpAngle(from: number, to: number, t: number): number {
    return from + deltaAngle(from, to) * t;
}

// Actor, Projectile and SimEvent: simActor.ts
export { type Actor, actorTeam, actorSeat, hasShieldHp, type DamageChannel, HURT_BAR_SECONDS, type Projectile, type SimEvent } from './simActor';

const PROJECTILE_RADIUS = 0.25;
const PROJECTILE_TTL = 3;

/**
 * Where a straight shot aims on its target, above the feet (world units): the
 * middle of the model, moved into the nearest hit volume. A small unit's
 * mid-mesh sits above its collider sphere — a bolt aimed there rises over it
 * and never connects (lobbed shots come down through it instead).
 */
function straightAimY(tt: UnitType): number {
    const want = projectileAimY(tt) * tt.meshScale;
    let best = want;
    let bestGap = Infinity;
    for (const c of tt.colliders) {
        const cy = c.y * tt.meshScale;
        const band = c.r * tt.meshScale * 0.5;
        const y = Math.max(cy - band, Math.min(cy + band, want));
        if (Math.abs(y - want) < bestGap) {
            bestGap = Math.abs(y - want);
            best = y;
        }
    }
    return best;
}

/** Grounded rock after a stone impact — inherits flying uniform scale. */
function stoneDropFields(p: Projectile): { dropStone?: boolean; dropStoneScale?: number } {
    if (p.style !== 'stone' || p.scaleEnd != null) return {};
    return {
        dropStone: true,
        dropStoneScale: typeof p.scale === 'number' ? p.scale : undefined,
    };
}

/** overkill fed to a lifeline death, as a multiple of the victim's own max hp —
 *  drives the tip-over flop and, for flyers, how far the wreck is thrown */
const COLLAPSE_OVERKILL = 4;
/** how hard a lifeline death throws its gore along the blast line */
const COLLAPSE_GORE_FLING = 2.8;
/** how hard a razed building's own stone is thrown down the front's path */
const COLLAPSE_DEBRIS_FLING = 2.4;
/** world units per second the collapse front travels outward */
const COLLAPSE_SPEED = 78;

/** ballista / catapult lob — strong enough to read as an arc at long range */
const BALLISTIC_GRAVITY = 28;

/** a planned shot: muzzle, launch velocity and the point it aims at */
interface ShotPlan {
    mx: number;
    mz: number;
    muzzleY: number;
    vx: number;
    vy: number;
    vz: number;
    gravity: number | undefined;
    expectedFlight: number;
    aimX: number;
    aimZ: number;
}

/**
 * A thrown stone as a body: after its landing blast it bounces off slopes,
 * rolls downhill and keeps striking what it runs into, slowed by each unit's
 * mass. Physics belong to the projectile (style `stone`), not the thrower.
 */
export interface StoneState {
    /** touched the ground once (the landing blast is spent) */
    landed: boolean;
    rolling: boolean;
    bounces: number;
    /** damage share of the next bounce blast */
    blastMult: number;
    /** speed at the first landing — strikes scale with speed against it */
    refSpeed: number;
    /** rock radius (render mesh r ≈ 0.84 × scale) */
    radius: number;
    /** roll angle (render-only) */
    spin: number;
    /** actors this stone already struck */
    hit: Set<number>;
}
/** ground flatter than this stops a stone instead of bouncing it (rise / run) */
const STONE_MIN_GRADE = 0.25;
const STONE_MAX_BOUNCES = 3;
/** share of the into-ground speed a bounce gives back */
const STONE_RESTITUTION = 0.35;
/** share of the along-ground speed kept per bounce */
const STONE_BOUNCE_FRICTION = 0.78;
/** a bounce weaker than this (wu/s up) turns into rolling */
const STONE_ROLL_VN = 3;
/** rolling deceleration (wu/s²) */
const STONE_ROLL_FRICTION = 9;
const STONE_STOP_SPEED = 1.2;
/** rolling off a drop deeper than this goes airborne again (wu) */
const STONE_LEDGE_DROP = 0.8;
/** how long a landed stone may keep moving (s) */
const STONE_MAX_MOVE_S = 6;
/** bounce blasts: damage share per bounce, and splash radius share */
const STONE_BOUNCE_DAMAGE = 0.5;
const STONE_BOUNCE_SPLASH = 0.6;
/** a bounce needs this much into-ground speed to blast (wu/s) */
const STONE_BLAST_MIN_IMPACT = 4;
/** stone mass in unit-radius² terms: a dwarf (0.36) barely slows it, an ogre (2.6) mostly stops it */
const STONE_MASS = 1;
const STONE_MIN_STRIKE_DAMAGE = 1;
/** push on a unit a stone runs into, at full speed (the stone's landing blast pushes 0.55) */
const STONE_STRIKE_PUSH = 1.2;
/** stone render mesh radius at scale 1 */
const STONE_MESH_RADIUS = 0.84;

/** classic lobs: flight-time stretch per loft level (slower across = higher arc) */
const CLASSIC_LOFT_TIME = [1, 1.8, 2.6];
/** fixed-angle lobs: the launch angle per loft level */
function loftAngleDeg(base: number, loft: number): number {
    if (loft <= 1) return base;
    if (loft === 2) return Math.min(80, Math.max(base + 15, 55));
    return Math.min(82, Math.max(base + 30, 70));
}
/** how long a line-of-fire verdict holds before it's checked again (s) */
const LOS_RECHECK_S = 0.3;
/** spacing of the terrain samples along a planned shot (wu) */
const LOS_SAMPLE_WU = 1;
/** a shot must pass at least this high over the ground (wu) */
const LOS_CLEARANCE = 0.05;
/**
 * World units around a targeted wall's stone where another wall's stone
 * counts as the target's: pieces placed freely overlap or touch at their ends,
 * and a shot at one would otherwise stop in its neighbour just before it.
 */
const WALL_AIM_PAD = 1;
/** how far past its stone a direct hit still lands on a wall stacked with the one struck (wu) — float slack only */
const WALL_STACK_PAD = 0.1;
/** no progress toward the target for this long, with terrain in the way → stuck (s) */
const STUCK_SECONDS = 3;
/** getting this much closer counts as progress (wu) */
const STUCK_PROGRESS_WU = 1;
/** a target a unit got stuck on is passed over for this long (s) */
const STUCK_SHUN_SECONDS = 6;

/** Deterministic 0..1 from an integer seed (lockstep-safe; no Math.sin). */
function detHash01(n: number): number {
    let x = Math.imul(n | 0, 1664525) + 1013904223;
    x = Math.imul(x ^ (x >>> 13), 1274126177);
    return ((x >>> 0) % 1_000_000) / 1_000_000;
}

/** circle (default) or rectangle footprint.
 *  Rectangle: center must lie in `rect` (no radius pad) so damage matches the scar.
 *  Circles: include actor radius as padding. */
function strikeHits(s: SpellStrike, x: number, z: number, pad: number): boolean {
    if (s.rect) {
        const yaw = s.yaw ?? 0;
        const c = detCos(yaw);
        const sn = detSin(yaw);
        const dx = x - s.x;
        const dz = z - s.z;
        const lx = dx * c + dz * sn;
        const lz = -dx * sn + dz * c;
        // pad ignored — scar ↔ kill must match what you see on the ground
        return Math.abs(lx) <= s.rect.halfWidth && Math.abs(lz) <= s.rect.halfDepth;
    }
    return hypot(x - s.x, z - s.z) <= s.radius + pad;
}

// movement tuning
const AVOID_LOOKAHEAD = 16; // how far ahead a mech watches for big blockers
const AVOID_MARGIN = 0.6; // extra clearance kept around obstacles
/**
 * Auto-marks (walled in at battle start, see autoMarkWalledIn): walls this
 * close, centre to centre, count as one way out — the one more packs picked
 * stays. Tweak live.
 */
const AUTO_MARK_MERGE = 22;
/** a gate opens for its own side's walkers this close to its line (world units, across it) */
const GATE_OPEN_NEAR = 7;
/** …and stays open this long (s) after the last of them; tweak live */
const GATE_OPEN_HOLD = 1;
/** a gate grown to its stone gatehouse (UnitType.wall.stoneGate): huge units wait at it */
function stoneGate(w: Actor): boolean {
    const s = w.unit.type.wall?.stoneGate;
    return !!s && w.unit.level >= s.level;
}
/** seconds its stone leaves take to open for a huge unit, and to shut behind it; tweak live */
const GATE_STONE_OPEN_S = 2.5;
const GATE_STONE_CLOSE_S = 3;
/** a huge unit asks for the stone from this far off its face (held at it, it must always reach) */
const GATE_HUGE_NEAR = 2;
/** …and is in the doorway once this far past where the shut stone holds it */
const GATE_HUGE_IN = 0.5;
/**
 * Off: the auto-marks marked enemy walls the players never chose (a gap too
 * narrow for the pack, rebuilt walls) — walls are only ever marked by hand now.
 * true brings autoMarkWalledIn back.
 */
const AUTO_MARK_WALLED_IN = false;
/** a wall's rectangle on the board */
interface WallBox {
    /** the wall's actor (its side, its HP) */
    owner: Actor;
    x0: number;
    x1: number;
    z0: number;
    z1: number;
    /** its crown above the ground: a shot below it stops in the stone */
    top: number;
}

/** whose the water's rectangles are in the way-round boxes — nobody's, not a wall, not a target: one per step (water.ts WADE_STEPS; [0] unused): who wades that deep walks through (half its UnitType.height) */
const WATER_OWNERS = Array.from({ length: WADE_STEPS.length + 1 }, () => ({ unit: { id: -1, type: {} }, index: -1, alive: true }) as unknown as Actor);
const WATER_OWNER_SET = new Set(WATER_OWNERS);
/** boatReachable's eight directions round a boat */
const BOAT_REACH_DIRS: readonly (readonly [number, number])[] = [
    [1, 0], [-1, 0], [0, 1], [0, -1],
    [Math.SQRT1_2, Math.SQRT1_2], [Math.SQRT1_2, -Math.SQRT1_2], [-Math.SQRT1_2, Math.SQRT1_2], [-Math.SQRT1_2, -Math.SQRT1_2],
];
/** render, a drowned body: down into the water (s), then up to float (s); how deep it goes (share of its height) */
const DROWN_SINK_SECONDS = 0.6;
const DROWN_RISE_SECONDS = 1.8;
const DROWN_SINK_DEPTH = 0.6;
/** how long one stands dazed when the ice melts under it (s) */
const WATER_DAZE_SECONDS = 0.8;
/** render: a drop this sudden (wu in one frame) is a fall, not a slope — it falls (gravity, wu/s²) */
const FALL_FROM = 0.4;
const FALL_GRAVITY = 9;
/** how deep a drowned body lies in the water it floats on (wu) */
const DROWNED_FLOAT = 0.25;
/** how fast one walks in water it stands in (deeper than a ford) */
const WADE_SPEED = 0.6;
/** how far past ground fire the ice melts (wu) */
const MELT_REACH = 6;
/** frost on water also freezes the water this far round each frost cell (world units) */
const FROST_WATER_REACH = 2;

/** a way over a wall: a ladder, or a rolling tower at it — for one side's small ground units, both ways */
export interface Crossing {
    team: BattleTeam;
    wall: Actor;
    /** the rolling tower; null = a ladder */
    host: Actor | null;
    /** the two ends: on the side it was set up from, and the far one */
    ax: number;
    az: number;
    bx: number;
    bz: number;
    /** how high it goes (render) */
    top: number;
    /** along the way over, from (ax, az): where it starts to rise and where it is up, at the stone's visible face */
    footAt: number;
    wallAt: number;
    /** when the last unit started over it */
    lastAt: number;
    /** when it was set up */
    since: number;
    /** a ladder: how far the archers on the wall have pushed it (1 = it falls), and how often it fell */
    push: number;
    falls: number;
    /** …lying at the wall: since when, and how far it is up again (1 = it stands; last raised in step `raisedStep`) */
    downAt: number;
    raise: number;
    raisedStep: number;
    /** render: the ladder, or the bridge that comes down */
    mesh?: Group;
}

/** a corner to walk to; `climb`: the way goes on over this crossing from there */
export interface RoutePoint {
    x: number;
    z: number;
    climb?: Crossing;
}

/** a digger (TechDef.burrow) comes up when its foe is this much past its reach (wu), and takes this long to (s) */
const DIG_UP_AHEAD = 1.5;
const DIG_UP_SECONDS = 0.4;
/** …and stays up this long after it last fought (s); tweak live */
const DIG_STAY_UP_SECONDS = 1.2;
/** render: a breathing strafer dips its nose this share of its breath's slope, at most this much (rad), eased over this long (s) */
const BREATH_PITCH_SHARE = 0.6;
const BREATH_PITCH_MAX = 0.6;
const BREATH_PITCH_EASE = 0.35;
/** render: a dug-in digger is sunk this share of its height, goes down in this long (s, up in DIG_UP_SECONDS), throws up earth this often (s) */
const DIG_SINK = 0.72;
const DIG_SINK_SECONDS = 0.35;
const DIG_DIRT_EVERY = 0.14;
/** under a wall with its foe at hand it digs on this far ahead */
const DIG_THROUGH_AHEAD = 3;
/** what of the stone a walker doesn't go round (BattleSim.walkOver) */
type WalkOver = 'crawl' | 'dig' | null;

/** the widest unit that crosses (collisionRadius) */
const CLIMB_MAX_RADIUS = 1.25;
/** a follower keeps this far off its engine's body (escort) */
const ESCORT_CLEAR = 1.5;
/** an engine with no wall to go for this long lets its escort go (it has nothing to besiege) */
const ESCORT_IDLE_SECONDS = 3;
/** the bodies a crash (crashDamage: a dragon coming down, an oliphant falling over) kills fly this much as far */
const CRASH_KNOCK_SCALE = 0.8;
/** a follower helps its ram within this of where the ram strikes the stone */
const ESCORT_RAM_NEAR = 6;
/** a follower aims where its place will be this many seconds on (the engine's pace) */
const ESCORT_LEAD = 0.5;
/** …and closes its lag at this much speed per unit of it, on top of the engine's pace */
const ESCORT_CATCH_UP = 0.8;
/** …and stands still within this of its place by it, the engine standing */
const ESCORT_AT = 0.6;

/** up to which wall level this pack's ladder reaches (its rune's or talent's); 0 = it has none, or is too big to carry one */
export function ladderReach(unit: Unit, hasTech: (seat: SeatId, typeId: string, techId: string) => boolean, types: TypeRegistry): number {
    const t = unit.type;
    if (unit.summoned || unit.pinnedY != null || t.structure || t.vehicle || t.gateHuge || t.collisionRadius > CLIMB_MAX_RADIUS || t.flying) return 0;
    // a digger goes under the walls: it needs no ladder
    if (types.talentsOf(t).some((tech) => tech.burrow && (t.innateTechs?.includes(tech.id) || hasTech(unit.seat, t.id, tech.id)))) return 0;
    let max = 0;
    for (const id of unit.items) max = Math.max(max, types.rune(id)?.ladderMaxLevel ?? 0);
    for (const tech of types.talentsOf(t)) {
        if (tech.ladderMaxLevel && hasTech(unit.seat, t.id, tech.id)) max = Math.max(max, tech.ladderMaxLevel);
    }
    return max;
}
/** its ends stand this far off the stone (or the tower) */
const CLIMB_OFF = 2.2;
/** climbing: world units per second */
const CLIMB_SPEED = 2.6;
/** one after the other, seconds: up a ladder, and through a rolling tower (wider, three abreast: they walk through) */
const CLIMB_EVERY = 0.3;
const CLIMB_EVERY_TOWER = 0.08;
/** how far to each side of its middle they walk over */
const CLIMB_SIDE = 0.4;
const CLIMB_SIDE_TOWER = 1.4;
/** this near its end a unit starts over */
const CLIMB_NEAR = 2.4;
/** one archer on the wall pushes a ladder over in this many seconds, two in half */
const LADDER_PUSH_SECONDS = 3;
/** units at it put it up again in this many */
const LADDER_RAISE_SECONDS = 2;
/** the fall that breaks it */
const LADDER_FALLS = 3;
/** who falls with it loses this much of its max HP, but never its last */
const LADDER_FALL_DAMAGE = 0.5;
/** other packs this near put a fallen one up again */
const LADDER_PICK_REACH = 25;
/** the shares of the time over: to the foot, up the ladder (or through the tower), across the wall; then down */
const CLIMB_FOOT = 0.08;
const LADDER_PART = 0.4;
const CLIMB_ACROSS = 0.75;
/** a wall's visible front face at level 1, from its middle line (the box is as deep as its towers) */
const WALL_FACE = 0.7;
/** a ladder leans out this much of its height */
const LADDER_LEAN = 0.3;
/** render: a ladder tips or is set up this fast, and lies by its dead carrier this long */
const LADDER_TIP_SECONDS = 0.7;
const LADDER_DROPPED_SECONDS = 0.8;

/** what a crossing counts as, as a stretch of way, per world unit — plus the wait */
const CLIMB_COST = 2.4;
const CLIMB_COST_WAIT = 8;
/** a ladder goes up when it saves at least this much way */
const LADDER_SAVES = 25;

const crossingLength = (c: Crossing): number => hypot(c.bx - c.ax, c.bz - c.az);

/** how much of the way over is done after share `t` of the time: slowly up, then across, then down */
function climbShare(c: Crossing, t: number): number {
    const len = crossingLength(c);
    const s: readonly (readonly [number, number])[] = [
        [0, 0],
        [CLIMB_FOOT, c.footAt / len],
        [LADDER_PART, c.wallAt / len],
        [CLIMB_ACROSS, 1 - CLIMB_OFF / len],
        [1, 1],
    ];
    for (let i = 1; i < s.length; i++) {
        const [t1, f1] = s[i]!;
        if (t > t1) continue;
        const [t0, f0] = s[i - 1]!;
        return f0 + ((f1 - f0) * (t - t0)) / (t1 - t0);
    }
    return 1;
}

const crossingCost = (c: Crossing): number => hypot(c.bx - c.ax, c.bz - c.az) * CLIMB_COST + CLIMB_COST_WAIT;

/** the way-round graph of one side and walker size (BattleSim.routeGraphFor) */
interface RouteGraph {
    /** half the walker's size it was laid for, as boxes are grown by it */
    pad: number;
    nodes: { x: number; z: number }[];
    /** which corner sees which: 0 = not asked yet, 1 = clear, 2 = blocked, 3 = joined by a crossing */
    seen: Uint8Array;
    /** per corner: the way from it to every corner (Infinity = none), worked out when first asked */
    ways: (Float64Array | null)[];
    /** per corner that is a crossing's end: the corner at its other end */
    links: Map<number, { to: number; cross: Crossing }>;
    /** per corner: its group of corners that reach each other (worked out when first asked) */
    group: Int32Array | null;
    /** per actor index: the corner it sees (-1 = none), from where and the step that was asked (BattleSim.regionOf) */
    spots: Map<number, { corner: number; step: number; x: number; z: number }>;
    /** per pack (unit id): the ways its members planned last (BattleSim.packPlan) */
    plans: Map<number, PackPlan[]>;
    /** per pack (unit id): whom its members chose last by the way on foot (BattleSim.nearestOnFoot) */
    picks: Map<number, { x: number; z: number; foe: Actor; step: number }[]>;
    /** per pack (unit id) whose member found every foe shut off: from which group of corners, until which step that holds, and the wall to break (null: wait) */
    shut: Map<number, { region: number; until: number; wall: Actor | null }>;
}

/** a way round a pack's member planned: from where, to where, its first corner (null = no way) */
interface PackPlan {
    x: number;
    z: number;
    goalX: number;
    goalZ: number;
    next: RoutePoint | null;
    step: number;
}

/** one walker's look at who it can reach (BattleSim.walkView) */
interface WalkView {
    boxes: readonly WallBox[];
    graph: RouteGraph;
    /** the group of corners it stands among, -1 = it sees none */
    own: number;
}

/** a seat's walkers of one size and the corner graph round its obstacles (BattleSim.wallReach) */
interface WallReach {
    pad: number;
    foes: readonly Actor[];
    boxes: readonly WallBox[];
    nodes: { x: number; z: number }[];
    /** per foe: the boxes it stands pressed into (they don't hide him) */
    foeIn: WallBox[][];
    /** per corner: its group of corners that reach each other */
    group: Int32Array;
    /** per group: whether one of its corners sees a foe */
    groupSees: boolean[];
}

function insideBox(x: number, z: number, r: WallBox, pad: number): boolean {
    return x > r.x0 - pad && x < r.x1 + pad && z > r.z0 - pad && z < r.z1 + pad;
}

function insideWallBox(x: number, z: number, boxes: readonly WallBox[], pad: number): boolean {
    for (const r of boxes) if (insideBox(x, z, r, pad)) return true;
    return false;
}

/** whether the segment (x0,z0)→(x1,z1) passes through a wall grown by `pad` (slab test) */
function segmentHitsWall(
    x0: number,
    z0: number,
    x1: number,
    z1: number,
    boxes: readonly WallBox[],
    pad: number,
    skip: readonly WallBox[] | null = null,
): boolean {
    const dx = x1 - x0;
    const dz = z1 - z0;
    for (const r of boxes) {
        if (skip && skip.includes(r)) continue;
        let t0 = 0;
        let t1 = 1;
        let hit = true;
        for (let axis = 0; axis < 2; axis++) {
            const p = axis === 0 ? x0 : z0;
            const d = axis === 0 ? dx : dz;
            const lo = (axis === 0 ? r.x0 : r.z0) - pad;
            const hi = (axis === 0 ? r.x1 : r.z1) + pad;
            if (Math.abs(d) < 1e-9) {
                if (p <= lo || p >= hi) {
                    hit = false;
                    break;
                }
                continue;
            }
            let ta = (lo - p) / d;
            let tb = (hi - p) / d;
            if (ta > tb) {
                const t = ta;
                ta = tb;
                tb = t;
            }
            if (ta > t0) t0 = ta;
            if (tb < t1) t1 = tb;
            if (t0 >= t1) {
                hit = false;
                break;
            }
        }
        if (hit) return true;
    }
    return false;
}

/** where (0…1) the segment from (x0,z0) along (dx,dz) enters a wall grown by `pad`, or null */
function segmentEntry(x0: number, z0: number, dx: number, dz: number, r: WallBox, pad: number): number | null {
    let t0 = 0;
    let t1 = 1;
    for (let axis = 0; axis < 2; axis++) {
        const p = axis === 0 ? x0 : z0;
        const d = axis === 0 ? dx : dz;
        const lo = (axis === 0 ? r.x0 : r.z0) - pad;
        const hi = (axis === 0 ? r.x1 : r.z1) + pad;
        if (Math.abs(d) < 1e-9) {
            if (p <= lo || p >= hi) return null;
            continue;
        }
        let ta = (lo - p) / d;
        let tb = (hi - p) / d;
        if (ta > tb) {
            const t = ta;
            ta = tb;
            tb = t;
        }
        if (ta > t0) t0 = ta;
        if (tb < t1) t1 = tb;
        if (t0 >= t1) return null;
    }
    return t0;
}

/** a wall's crown when its type names none, × its model's height (see UnitType.wall.crown) */
const WALL_CROWN = 0.8;

/**
 * Where (0…1) the segment from (x0,z0) along (dx,dz) is inside a wall's
 * rectangle: [enter, leave], or null when it misses it.
 */
function segmentSpan(x0: number, z0: number, dx: number, dz: number, r: WallBox): [number, number] | null {
    let t0 = 0;
    let t1 = 1;
    for (let axis = 0; axis < 2; axis++) {
        const p = axis === 0 ? x0 : z0;
        const d = axis === 0 ? dx : dz;
        const lo = axis === 0 ? r.x0 : r.z0;
        const hi = axis === 0 ? r.x1 : r.z1;
        if (Math.abs(d) < 1e-9) {
            if (p <= lo || p >= hi) return null;
            continue;
        }
        let ta = (lo - p) / d;
        let tb = (hi - p) / d;
        if (ta > tb) {
            const t = ta;
            ta = tb;
            tb = t;
        }
        if (ta > t0) t0 = ta;
        if (tb < t1) t1 = tb;
        if (t0 >= t1) return null;
    }
    return [t0, t1];
}

/** the size of the stand-in target the fire-coverage overlay shoots at (a footman's) */
const COVER_PROBE_RADIUS = 0.6;

/** how far outside a wall (past the walker's size) a goal standing in it is moved to */
const WALL_GOAL_CLEAR = 0.3;

/** seconds a unit keeps its way round walls before planning it again */
const WALL_ROUTE_REPLAN = 1;

/** world units the goal may drift before the way round walls is planned again (at least) */
const WALL_ROUTE_GOAL_SLACK = 4;
/** …or this share of the way to it, when farther: a far foe walking about doesn't replan every second */
const WALL_ROUTE_GOAL_SLACK_SHARE = 0.15;
/** unit sizes share a way-round graph per this step (world units), rounded up: few graphs to build */
const WALL_ROUTE_RADIUS_STEP = 0.5;
/** world units from the corner it heads for that count as reached */
const WALL_ROUTE_REACHED = 1;
/** …and this near it asks for the way on already: a crowd may shove it past the corner, and it would turn back to touch it */
const WALL_ROUTE_NEAR = 3.5;
/** no wall's walkers' box reaches further than this from its middle (half its length, its walkway) */
const WALL_PUSH_REACH = 13;
/** how far past its own reach a shut-off pack's units still look for foes (their size) */
const SHUT_SCAN_MARGIN = 12;
/** world units one must have moved before it is asked again which corners it stands among */
const REGION_MOVED = 0.25;
const AVOID_STRENGTH = 2.4;
const SEPARATION_GAP = 1.0; // soft personal space between mechs
const SEPARATION_STRENGTH = 1.1;
const BIG_RADIUS = 2.5; // actors at least this wide are steered around (towers, ballistas)
/** seconds a crowd-push lane offset is kept as the approach goal */
const APPROACH_OFFSET_HOLD = 0.85;
/** max world offset from target center while lane-holding */
const APPROACH_OFFSET_MAX = 4.0;
/**
 * Hysteresis for {@link UnitType.meleePress}: start closing this much beyond
 * the press distance, stop at it. Without a band a unit flips between "close"
 * and "hold" every frame at the boundary, which the walk blend reads as a
 * stutter.
 */
const MELEE_PRESS_BAND = 0.07;
/** Big Meteor: crater radius as a multiple of its strike, depth, rim height, and floor. */
const METEOR_BIG_CRATER = { radiusMult: 1, depth: 1.1, rim: 0.7, floor: -1.0 };
/** the lowest an artillery crater (UnitType.impactCrater) may dig */
const IMPACT_CRATER_FLOOR = -0.3;
/** Acid drips dig the board: bowl radius (× the drip's), depth per drip, and the lowest they may dig. */
const ACID_MELT_RADIUS_MULT = 1;
/** total depth one drip digs, and the seconds it takes to sink that far */
const ACID_MELT_DEPTH = 2;
const ACID_MELT_SECONDS = 8;
const ACID_MELT_FLOOR = -0.5;
/**
 * No digging within this of a building's edge (world units), measured from the bowl's rim.
 * The bowl reaches nothing past its radius, so a small margin is enough.
 */
const ACID_MELT_STRUCTURE_MARGIN = 3;
/** the pit eases back in over this much past a building's keep-out edge (matches TerrainGrid) */
const ACID_MELT_KEEP_OUT_EASE = 2.5;
/**
 * Slack on the reach check when a queued attack lands ({@link
 * Sim.resolveAttackPending}): a foe that edged out during the windup still
 * takes the blow, one standing further away does not.
 */
const ATTACK_PENDING_SLACK = 1.2;
/** Free-flight: how far past the target counts as "behind" before coasting. */
const FLY_PASS_CLEAR = 5.2;
/** Free-flight: brief pause behind the foe before a det-random turn. */
const FLY_PASS_COAST_SEC = 0.4;
/** a chasing free-flyer slows at most to this share of its speed to turn onto a close foe */
const FLY_CHASE_MIN_SPEED = 0.15;
/** Free-flight: ±radian jitter when picking the next approach heading. */
const FLY_PASS_TURN_SPREAD = Math.PI * 0.95;
/**
 * Free-flight: longest a locked pass may run. The pass normally ends once the
 * flyer is FLY_PASS_CLEAR behind its target, but a target flying the same way
 * at the same speed (bat vs bat) never falls behind — without a cap the
 * heading stayed locked and the bat left the board.
 */
const FLY_PASS_MAX_SEC = 2.5;
const HASH_CELL = 8; // ≥ biggest mech-pair contact distance
/** expanding-ring cap for closest-enemy search (map diagonal ≪ this × cell) */
const TARGET_MAX_RING = 48;

/** Fixed battle sim tick rate (StarCraft II uses 16; was 30). */
export const SIM_HZ = 16;

/** cadences below are counted in STEPS but tuned in SECONDS — derive them
 *  from {@link SIM_HZ} so the tick rate stays a performance knob instead of
 *  silently retuning the AI (dropping 30 → 16 Hz with the raw step counts
 *  stretched retargeting from 1.0s to 1.875s) */
const perSeconds = (seconds: number) => Math.max(1, Math.round(seconds * SIM_HZ));

/** above this many living mobile mechs, throttle crowd checks to {@link CROWD_OVERLOAD_EVERY_STEPS} */
export const SOFT_CROWD_LIMIT = 2000;
/** soft crowd runs every N steps per mech (staggered by index), like retargeting */
const CROWD_EVERY_STEPS = 1;
/** throttled cadence once {@link SOFT_CROWD_LIMIT} is exceeded — 0.2s of sim time */
const CROWD_OVERLOAD_EVERY_STEPS = perSeconds(0.2);
/** re-run closestEnemy only every 1s of sim time (staggered by actor index) */
const TARGET_REFRESH_STEPS = perSeconds(1);
/** after a wall falls, units plan their way round again spread over this many steps, not all in one */
const WALL_ROUTE_EPOCH_SPREAD = perSeconds(1);
/** at most this many way-round plans per step that could wait (a stale timer, a moved goal, a
 *  fallen wall) — the rest keep their old way a few steps longer, in fixed actor order */
const ROUTE_PLANS_PER_STEP = 12;
/** a pack-mate's plan is taken over when it is at most this old (steps), made this near, for a goal this near (world units) */
const PACK_PLAN_STEPS = perSeconds(0.5);
const PACK_PLAN_NEAR = 8;
const PACK_PLAN_GOAL = 6;
/** …of the pack's last so many */
const PACK_PLANS_KEPT = 6;
/** the opening beat's steps the units' first choice is spread over */
const FREEZE_PARTS = Math.max(1, Math.floor(BATTLE_START_FREEZE * SIM_HZ) - 1);
/** foes behind a wall: so many enemy packs' nearest are compared by the way on foot */
const FOOT_PACKS = 6;
/** …and the one it goes for already counts as this much nearer: no hopping to and fro */
const FOOT_KEEP = 0.85;
/** wall layout changes remembered for the fall check (older: plan again to be safe) */
const ROUTE_CHANGES_KEPT = 32;
/** how far past its size a fallen box may lie from a unit's way and still count as touching it */
const ROUTE_FALL_MARGIN = 2;
/** a unit asks whether walls stand in its way only every this many steps (staggered by index);
 *  between, it keeps the last answer — walls don't move, and the push-out keeps it off the stone */
const WALL_LINE_EVERY_STEPS = 4;
/** …unless its goal moved this far (world units) since it asked */
const WALL_LINE_GOAL_SLACK = 1.5;

/**
 * Ground-only vs diving free-flyers (bats): opportunistic contact swat.
 * No chase — target must already be inside {@link GROUND_SWAT_PAD} of the
 * collision circles — and hits only connect some of the time (fast birds).
 */
const GROUND_SWAT_MAX_ALT = 3.25;
const GROUND_SWAT_PAD = 0.85;
const GROUND_SWAT_CATCH = 0.28;

/**
 * The real-time battle: every mech acts individually — it walks toward the
 * closest enemy it can attack and fires once in range. Nothing walks through
 * anything: mechs steer around big blockers (a pack splits left/right around
 * a tower), keep soft spacing among themselves, and a mass-based push-out
 * pass resolves remaining overlaps (a ballista plows through dwarves).
 *
 * Replay groundwork: the sim advances in fixed steps with a stable actor
 * order and no randomness, so re-running it from the same deployment
 * produces the same battle.
 */
/**
 * Live terrain deformation during a battle (craters, acid pits, Earth Rise ridges, the
 * Hammer's flatten). Off: the board keeps the relief it had at match start for the whole
 * match — the scars stay as painted ground decals, the sim only ever reads the static
 * board. A crater that changed every later path and shot was a large extra surface for
 * two clients to drift apart (and for a resync to carry a stale grid), and a per-frame
 * mesh cost, for a minor feature.
 *
 * Turning it back on: corpses are fitted to the ground ONCE when they land and then
 * skipped (`corpseFitted` in syncBattleVisuals) — ground that changes under them would
 * need those corpses refitted, or they float over a crater.
 */
export const LIVE_TERRAIN_DEFORMATION = false;

/** a vehicle scraping a wall or building drops a few bricks this often (s, sim time) */
const SCRAPE_BRICKS_EVERY = 0.3;

/** a shell's detonation ({@link UnitType.impactBlast}) on top of a splash explosion: fire, ring, kick */
function shellBlastFields(type: UnitType): { fire?: true; heavy?: true; shockRing?: true; shake?: number; shell?: true } {
    return type.impactBlast ? { fire: true, heavy: true, shockRing: true, shake: 0.45, shell: true } : {};
}

/** a GPU-skinned unit turning on the spot walks as if its feet, this many collision radii out, travelled the arc */
const TURN_STEP_REACH = 2;

/** a flame's scorch marks on the ground where it comes down: one every this many seconds, this strong (a death's ash is 0.55) */
const FLAME_SCORCH_EVERY = 0.2;
const FLAME_SCORCH_STRENGTH = 0.15;

/** ground fire's ramp-up: its burn starts at this share of full strength … */
const FIRE_RAMP_MIN = 0.01;
/** … and reaches full strength after this many seconds standing in it */
const FIRE_RAMP_SECONDS = 2;

/**
 * A unit burned to death: a black husk fallen on its side, burned thin — this share of its
 * height (now its length on the ground) and of its width and depth; leaves this scorch.
 */
const CHARRED_HUSK = { length: 0.75, thick: 0.5 };
const CHARRED_SCORCH = { radius: 1.6, strength: 0.4 };

/**
 * Ground fire a flame lays where it comes down (a talent’s `fire.ground`): a stamp every this
 * many seconds while it pours, taking turns nearer / on / further than the landing spot (× half its radius)
 */
const FLAME_GROUND_EVERY = 0.13;
const FLAME_GROUND_REACH = [-1, 0, 1];
/** how long a flamethrower's flame can be in the air (well past range / FLAME_JET_SPEED) */
const FLAME_HIST_SEC = 2.5;
/** a flame history entry: pouring, yaw, distance, the mouth's x and z */
const FLAME_HIST_W = 5;
const FLAME_HIST_STEPS = Math.ceil(FLAME_HIST_SEC * SIM_HZ) + 1;

/** a lightning caster short of foes for its bolts walks on for ones this far past its reach (m) */
const LIGHTNING_PRESS_BEYOND = 15;
/** …but no closer than its target at this share of its reach */
const LIGHTNING_PRESS_KEEP = 0.6;

/** shots, rays, beams and flame: a unit that holds at range instead of closing to melee */
function rangedWeapon(t: UnitType): boolean {
    return !!(t.projectileSpeed || t.convertRay || t.rampBeam || t.flame || t.lightning);
}

export class BattleSim {
    private static readonly STEP = 1 / SIM_HZ;

    readonly actors: Actor[] = [];
    readonly projectiles: Projectile[] = [];
    /**
     * Working oil+fire layer for this battle (cloned from match oil).
     * After the battle, the game adopts remaining oil via {@link hazards}.
     */
    readonly hazards: HazardField;
    /** the water as it is now (config.water): frozen, only the holes ground fire melted — see meltIce;
     *  in summer config.water itself until frost first freezes a tile (then a copy of its own) */
    private water: WaterMap | undefined;
    /** the tiles of the water (water.ts) melted so far, in the order they melted — for the scene */
    readonly meltedTiles: number[] = [];
    /** bumps whenever a tile of the water freezes over or melts (the scene redraws its ice from waterNow) */
    iceRevision = 0;
    /** frost landed this step: the water under it freezes (freezeWaterUnderFrost) */
    private frostStamped = false;
    /**
     * Per water tile: until when lying frost keeps its ice from melting (a safe bridge while
     * the frost lasts — fire on it can't break through; afterwards it is plain ice that fire
     * melts). Made on the first frost on water.
     */
    private iceGuardUntil: Float64Array | null = null;
    /** some tile froze over this battle in summer: fire may melt it again (meltIce) */
    private frostIced = false;

    /** the water as it is now — frozen, its melted holes only */
    get waterNow(): WaterMap | undefined {
        return this.water;
    }
    /** the board's water as the battle began with it (config.water) — for the scene's ice */
    get waterSource(): WaterMap | undefined {
        return this.config.water;
    }
    /** all the water froze over for this battle (winter) */
    get waterWinter(): boolean {
        return !!this.config.waterFrozen;
    }
    /** fixed-step time simulated so far — the deterministic battle clock */
    elapsed = 0;
    private events: SimEvent[] = [];
    private accumulator = 0;
    /**
     * Sim clock time until which each SEAT's own tower-destruction debuff
     * runs — keyed by SeatId (not BattleTeam/side): losing a Command Tower
     * or Research Center only debuffs the seat that owned it, never a
     * teammate's units too (Stronghold loss triggers no debuff at all — see
     * isDebuffBuilding). Flat effect while active (see debuff/
     * damageTakenMult) — it doesn't matter how many of a seat's own
     * buildings are down at once, or how many seats a side has; only
     * duration stacks, one +debuffSecondsForTowerLevel per building lost.
     */
    private readonly debuffUntil = new Map<SeatId, number>();
    /** when each command tower / research centre fell (unit id → seconds) — read by the AI's last-battle record, never by the sim */
    readonly towerFellAt = new Map<number, number>();
    private readonly hash = new Map<number, Actor[]>();
    /** spatial hash of every attackable actor (incl. structures) for targeting / bullets */
    private readonly targetHash = new Map<number, Actor[]>();
    /** the biggest radius in {@link targetHash} — bounds how far a search must look */
    private targetHashMaxRadius = 0;
    /**
     * Board extras that can still be fought (a tower with posts, UnitType.garrison): kept out of
     * {@link targetHash} like every extra — shots don't run into them — but {@link scanFoes}
     * offers them, as it does the walls (whether one goes for them: foeFor / targetFor)
     */
    private readonly garrisonExtras: Actor[] = [];
    /** a wall crawler's standing height on each building (crawlRoofOf), until the structures change */
    private readonly crawlRoofs = new Map<Actor, number>();
    /** living immovable structures — rebuilt each step for overlap resolution */
    private readonly structures: Actor[] = [];
    /** this step's live walls as board rectangles (see rebuildStructureList) */
    private readonly wallBoxes: WallBox[] = [];
    /** …and everything the way round walls must also go round: walls plus base
     *  buildings (a square around each one's circle), so a wall run into a tower
     *  or the Stronghold is one obstacle */
    private readonly routeBoxes: WallBox[] = [];
    /**
     * routeBoxes as one side walks them: less its own gates (wall.gate) —
     * filled per side on demand, this step; empty while no gate stands
     */
    private readonly sideRouteBoxes = new Map<string, WallBox[]>();
    /** per side, the one rectangle round all it walks round this step (filled on demand) */
    private readonly sideRouteBounds = new Map<string, { x0: number; x1: number; z0: number; z1: number }>();
    /** a gate stands this step (see sideRouteBoxes) */
    private gates = false;
    /** counts the walls' layout changes (a wall fell): ways round planned before are stale */
    private routeEpoch = 0;
    /** ladders and rolling towers at walls */
    private crossings: Crossing[] = [];
    /** ladders pushed over, lying at their wall */
    private fallen: Crossing[] = [];
    /** archers pushing a ladder this step */
    private readonly pushers = new Map<Actor, Crossing>();
    /** render: packs with a ladder and who carries it (showLadders) */
    private ladderPacks: { unit: Unit; actors: Actor[]; carrier: Actor | null; from: number }[] | null = null;
    /** per pack (unit id): ladderLevel's answer */
    private readonly ladderLevels = new Map<number, number>();
    /** per pack (unit id) with a ladder: where it goes up (null: nowhere, asked again from `until`), or done */
    private readonly ladders = new Map<number, { site: Crossing | null; until: number; done: boolean }>();
    /** the last layout changes: which boxes went (a fall), or `all` when boxes came or moved */
    private readonly routeChanges: {
        epoch: number;
        removed: { x0: number; x1: number; z0: number; z1: number }[];
        all: boolean;
    }[] = [];
    /** way-round plans made this step — capped at {@link ROUTE_PLANS_PER_STEP} for the ones that can wait */
    private routePlansThisStep = 0;
    /** steps of the opening beat so far (chooseFirstFoes) */
    private freezeStep = 0;
    /** the walled-in check ran (once, on the battle's first step) */
    private autoMarked = false;
    /** this battle's auto-marks (autoMarkWalledIn): which seat goes for which wall — for the overlay */
    readonly autoMarks: { wall: Actor; seat: number }[] = [];
    /** scratch for aimAt (see there) */
    private readonly aimOut = { x: 0, z: 0 };
    private readonly aimBox: WallBox = { owner: null as unknown as Actor, x0: 0, x1: 0, z0: 0, z1: 0, top: 0 };
    /** scratch for pushOutOfWall's wallMoveBox (no box per unit per wall per step) */
    private readonly pushBox: WallBox = { owner: null as unknown as Actor, x0: 0, x1: 0, z0: 0, z1: 0, top: 0 };
    /**
     * The way-round graph per side and walker size (see planWallRoute): its corners and
     * which corner sees which (0 = not asked yet, 1 = clear, 2 = blocked).
     * Depends only on routeBoxes' rectangles, so it is kept until one of them
     * changes (routeSig) — the same tests, asked once instead of every plan.
     */
    private readonly routeGraphs = new Map<string, RouteGraph>();
    /** routeBoxes' rectangles the routeGraphs were worked out for (x0, x1, z0, z1 per box) */
    private readonly routeSig: number[] = [];
    /** boatReachable's answers this step, by boat, wade step and reach */
    private readonly boatReach = new Map<string, boolean>();
    /** the owners of routeBoxes when the per-side lists were last made (see rebuildStructureList) */
    private readonly routeSigOwners: Actor[] = [];
    /** wallWaypoint's boxes the walker or its goal stands in (scratch) */
    private readonly routeEnds: WallBox[] = [];
    /** scratch buffers to avoid per-call allocations in hot paths */
    private readonly nearbyScratch: Actor[] = [];
    private readonly segmentScratch: Actor[] = [];
    /** tech-resolved base stats per pack, fixed at battle start */
    private readonly resolved = new Map<Unit, ResolvedStats>();
    /** each pack's bodies, in spawn order — packHexed() */
    private readonly membersOf = new Map<Unit, Actor[]>();
    /** innate-only stats (researched talents stripped) — reused while hexed */
    private readonly empBaseStats = new Map<string, ResolvedStats>();
    /** damage dealt per `${team}:${typeId}` — the post-battle report data */
    readonly damageByType = new Map<string, number>();
    /** HP each pack / building lost (unit id) per attacking type id — the AI's weak points (aiRoles) */
    readonly hpLost = new Map<number, Map<string, number>>();
    /** the attack now landing: every damage call of one strike, blast, beam tick or hazard step shares it */
    private hitSeq = 0;
    /** per pack (unit id): the last attack its raw damage taken counted — a splash counts once a pack */
    private readonly rawHitOf = new Map<number, number>();
    /** golden auras ({@link UnitType.aura}) are a one-shot at {@link GOLDEN_AURA_APPLY_AT}, not continuous */
    private goldenAuraApplied = false;
    /** duration of the previous sim step — converts actor.mv* into velocity for lead aim */
    private prevStepDt = 1 / SIM_HZ;
    /** line-of-fire verdicts per shooter→target pair: the loft that clears (0 = blocked) */
    /** line of fire per shooter → target: the lowest clear arc (0 = none), and the enemy wall that stops the normal one */
    private readonly losCache = new Map<number, { until: number; loft: number; wall?: Actor | null }>();
    /** talents with an opening crowd spread (Loose Rank), per unit type — see crowdRadius */
    private readonly spreadTalents = new Map<UnitType, { list: TechDef[]; seconds: number }>();
    private readonly buildingScratch: Actor[] = [];
    /** when true, step() accumulates timings into {@link lastProfile} */
    profileEnabled = false;
    /** ms spent in the last {@link update} call (summed across catch-up steps) */
    lastProfile: CpuTimings = {};
    /** how many fixed steps the last update() ran */
    lastProfileSteps = 0;
    /** increments every step — used to stagger target refresh */
    private stepIndex = 0;
    /** mobile count exceeded {@link SOFT_CROWD_LIMIT} — crowd checks throttled */
    private softCrowdOverload = false;
    /** living non-structure mechs — last computed in step() / readable for debug */
    lastMobileCount = 0;
    /** true when crowd runs every step; false when throttled to {@link CROWD_OVERLOAD_EVERY_STEPS} */
    lastSoftCrowd = true;
    /** routes passed at battle start — used by {@link activeRallyRoutes} */
    private rallyRoutes: readonly RallyRoute[] = [];
    /** parent → production-tech release lanes (pre-placed children) */
    private readonly productionLanes = new Map<
        Unit,
        {
            techId: string;
            interval: number;
            max: number;
            /** what it raises (count, level, burst) */
            spec: TechProduce;
            /** length of the current cycle (delay for the first, then interval) */
            cycleLen: number;
            nextAt: number;
            released: number;
            children: Unit[];
        }[]
    >();
    /** packs that raise a child on each kill — typeId from {@link TechDef.onKill} */
    private readonly onKillByUnit = new Map<Unit, { typeId: string }[]>();
    /** shot-down flyers ({@link UnitType.crashDamage}) on their way down: where and when they hit */
    /** × how far a kill throws the body (a crash's kills fly less: CRASH_KNOCK_SCALE) */
    private knockScale = 1;
    private readonly crashes: { at: number; x: number; z: number; source: Unit; damage: number; radius: number }[] = [];
    private readonly pendingOnKillSpawns: {
        parent: Unit;
        typeId: string;
        x: number;
        z: number;
        /** its level (default: the parent's) */
        level?: number;
        /** flung out of the body (see Actor.burst) */
        burst?: { vx: number; vz: number; vy: number; y: number };
    }[] =
        [];
    /** golden-angle counter so stacked corpses don't occupy the same xz */
    private onKillSpawnSeq = 0;
    /** bodies that already fired onDeath talents this battle (explode / acid) */
    private readonly deathTalentsApplied = new Set<Actor>();
    /** pack → cleave disk radius; 0 / missing = single-target melee */
    private readonly cleaveRadiusByUnit = new Map<Unit, number>();
    /**
     * Collapse fronts rolling outward from a fallen Stronghold. Each kills the
     * packs of its own side as it reaches them, so the army goes down from the
     * keep outward instead of all at once.
     */
    private readonly collapseFronts: {
        team: BattleTeam;
        x: number;
        z: number;
        startedAt: number;
        maxRadius: number;
    }[] = [];
    /**
     * Continuous beams chew wards every tick — throttle impact events so
     * ripples / impact_ward SFX don't fire every frame.
     */
    private readonly lastWardImpactAt = new Map<number, number>();
    /** scheduled spell strikes; each fires exactly once at its `at` time */
    private readonly strikes: (SpellStrike & {
        at: number;
        fired: boolean;
        /** Great Meteor fall whoosh already announced */
        fallAnnounced?: boolean;
    })[];
    /** ticking spell zones with their private rng streams and tick clocks */
    private readonly zones: (SpellZone & {
        rng: () => number;
        nextAt: number;
        endAt: number;
    })[];
    /** scheduled capsule ignitions; each fires exactly once */
    private readonly ignites: (SpellIgnite & { at: number; fired: boolean })[];
    /** Earth Rise ridges: scheduled at battle start, growing in equal slices once their time comes */
    private readonly rises: {
        spec: SpellRise;
        at: number;
        started: boolean;
        stepsLeft: number;
        perStep: number;
        keepOut: { x: number; z: number; r: number }[];
    }[];
    /** meteor-shower impacts delayed until the visual fall completes */
    private readonly pendingMeteors: {
        at: number;
        x: number;
        z: number;
        radius: number;
        damage: number;
        igniteRadius?: number;
        fired: boolean;
    }[] = [];
    /** when true, kills from applyBurnDamage use hammer pancake death */
    private crushingHammer = false;
    /** set while fire deals damage (a flamethrower's flame, burn, ground fire) — its kills char (see kill) */
    private burningKill = false;
    /** the shot that hits now: its upward share (sy / length; − = down), for a flyer it kills (render only) */
    private knockUp = 0;
    /** kill(): it went under in water — no gore, no body left (see drownFrom) */
    private drowningKill = false;
    /** the kill in hand is an acid pool's (render only: the husk is drawn eaten green, not black) */
    private acidKill = false;
    /** scratch points for pushApart's hull spines */
    private readonly spineA = { x: 0, z: 0 };
    private readonly spineB = { x: 0, z: 0 };
    /** scratch box for crushUnder's wall test */
    private readonly ramBox: WallBox = { owner: null as unknown as Actor, x0: 0, x1: 0, z0: 0, z1: 0, top: 0 };
    /** a stand-in circle for {@link pushHullOut} (only x, z, radius and unit are read) */
    private readonly hullProbe = { x: 0, z: 0, radius: 0, unit: null as unknown as Unit } as unknown as Actor;
    /** set while a vehicle's crush deals damage — its kills splatter (death event `squash`) */
    private crushingVehicle: { dx: number; dz: number } | null = null;
    /** ground still sinking under acid that has landed (see meltGroundUnderAcid) */
    private readonly acidMelts: {
        x: number;
        z: number;
        r: number;
        perStep: number;
        stepsLeft: number;
        /** buildings this pit must leave alone (fixed when the drip lands) */
        keepOut: { x: number; z: number; r: number }[];
    }[] = [];
    /** oil/acid/fire/frost drips along capsule paths — announce fall, then stamp on land */
    private readonly drips: {
        kind: 'oil' | 'acid' | 'fire' | 'frost';
        x: number;
        z: number;
        radius: number;
        expiresRound: number;
            burnSeconds: number;
            intensity: number;
            /** dragon breath: direct disc damage on stamp (0 = paint only) */
            damage: number;
            /** {@link FIRE_TINT_NORMAL} or {@link FIRE_TINT_NOSCAR} */
            tint: number;
            fallStart: number;
        landAt: number;
        announced: boolean;
        stamped: boolean;
        silent: boolean;
        /** visual-only drip size (acid rain) */
        dripScale?: number;
        dripLean?: number;
    }[] = [];

    constructor(
        units: readonly Unit[],
        private readonly config: SimConfig,
    ) {
        this.hazards = config.oilField?.cloneForBattle() ?? new HazardField();
        this.water = config.water && config.waterFrozen ? dryLike(config.water) : config.water;
        for (const unit of units) {
            if (unit.destroyed) {
                // a razed tower owes nothing here either — see Unit.razed
                if (this.isDebuffBuilding(unit) && !unit.razed) {
                    this.extendSeatDebuff(unit.seat, unit.level);
                }
                continue; // rubble is not a target
            }
            const stats = config.statsOf(unit);
            this.resolved.set(unit, stats);
            // shield pool mirrors the leveled max HP (0 when the pack has none)
            const shieldMax = hasShieldHp(unit, config.hasTech, config.types)
                ? stats.hp * this.levelMult(unit)
                : 0;
            const maxHp = stats.hp * this.levelMult(unit);
            // a pinned pack (Stronghold archer on his battlement) owns
            // its own absolute Y — feetY already returns altitude
            // verbatim whenever it is above zero
            const altitude = unit.pinnedY ?? effectiveFlying(unit.type, unit.seat, this.config.hasTech, this.config.types);
            for (const m of unit.members) {
                const x = unit.world.x + m.home.x;
                const z = unit.world.z + m.home.z;
                const body = newActor({
                    unit,
                    mesh: m.mesh,
                    x,
                    z,
                    maxHp,
                    shieldMax,
                    cooldown: 0, // assigned canonically below
                    index: 0,
                    altitude,
                    facing: m.mesh.rotation.y,
                });
                this.actors.push(body);
                this.addMember(body);
            }
        }

        // posted units take their part from what they stand on: a wall covers them (and its
        // stone stops melee from its front); up on a building or a carrier they are covered
        // the same against blasts and out of reach of ground melee — targetable either way
        const hosts = new Map<number, Unit>();
        for (const unit of units) hosts.set(unit.id, unit);
        for (const a of this.actors) {
            const hostId = a.unit.hostUnitId;
            if (hostId === null) continue;
            const host = hosts.get(hostId);
            if (!host || host.destroyed) continue;
            const posts = host.type.wall?.posts;
            if (posts) a.cover = posts.cover;
            else {
                // a building's battlements (its garrison's cover); a carrier's basket has none
                a.cover = host.type.garrison?.cover ?? PERCHED_COVER;
                a.perched = true;
            }
            if (host.type.mount && a.unit.strongholdArcherSlot !== null) {
                const carrier = this.actors.find((b) => b.unit === host);
                if (carrier) a.ride = { host: carrier, slot: a.unit.strongholdArcherSlot, hostFacing: carrier.facing };
            }
        }
        this.carryRiders();

        // flank tax: packs standing on the flanks spawn slowly this battle —
        // paid exactly once ever (attempting counts, even if the pack dies
        // mid-spawn). Collect units first: the flag must flip only after
        // EVERY member of the pack has been marked.
        const spawningUnits = new Set<Unit>();
        for (const a of this.actors) {
            if (this.config.needsFlankSpawn(a.unit)) spawningUnits.add(a.unit);
        }
        for (const a of this.actors) {
            if (!spawningUnits.has(a.unit)) continue;
            const base = this.config.flankSpawnSeconds ?? DEFAULT_SETTINGS.deploy.flankSpawnSeconds;
            // the ramp starts when the opening freeze ends, so the advertised
            // duration is real vulnerability time
            a.spawnUntil = BATTLE_START_FREEZE + base * this.config.flankSpawnMult(a.unit.seat);
            a.hp = 1;
        }
        for (const unit of spawningUnits) unit.flankSpawnDone = true;

        // a burrowing pack (a talent with `burrow`) digs along under the ground; seat research,
        // like Sunward: a hex doesn't pull it out of the earth (it could stand in a wall's stone)
        for (const a of this.actors) {
            const t = a.unit.type;
            if (t.structure || t.vehicle || t.flying || t.gateHuge || a.unit.pinnedY != null || a.radius > CLIMB_MAX_RADIUS) continue;
            for (const tech of this.config.types.talentsOf(t)) {
                if (tech.burrow && (t.innateTechs?.includes(tech.id) || this.config.hasTech(a.unit.seat, t.id, tech.id))) a.digTaken = tech.burrow.takenMult;
            }
        }
        this.takeEscorts();
        // a carried ward dome (Rolling Ward): over each body of a pack that owns it, whole each battle
        for (const a of this.actors) {
            const t = a.unit.type;
            for (const tech of this.config.types.talentsOf(t)) {
                const spec = tech.carriedShield;
                if (spec && (t.innateTechs?.includes(tech.id) || this.config.hasTech(a.unit.seat, t.id, tech.id))) {
                    a.dome = { radius: spec.radius, height: spec.height, hp: spec.hp, maxHp: spec.hp };
                }
            }
        }

        // summons start DORMANT (not alive → excluded from every system,
        // hidden) and awaken one by one: appearAt is staggered per member so
        // the war band materializes as a drumroll, not a wall. Member order
        // here is creation order — fixed before the canonical sort below.
        const summonMemberIdx = new Map<Unit, number>();
        for (const a of this.actors) {
            const delay = this.config.summonDelayOf?.(a.unit) ?? 0;
            if (delay <= 0) continue;
            const idx = summonMemberIdx.get(a.unit) ?? 0;
            summonMemberIdx.set(a.unit, idx + 1);
            a.appearAt = BATTLE_START_FREEZE + delay + idx * SUMMON_STAGGER_SECONDS;
            a.appeared = false;
            a.alive = false;
            a.mesh.visible = false;
        }

        // production reserves: pre-placed children stay dormant until the
        // parent releases them (appearAt stays 0 so stepSummonAppearances skips them).
        for (const a of this.actors) {
            if (!a.unit.productionHeld) continue;
            a.appeared = false;
            a.alive = false;
            a.mesh.visible = false;
            a.appearAt = 0;
        }
        this.initProductionState();
        this.initOnKillState();
        this.initCleaveState();

        this.strikes = (config.spellStrikes ?? []).map((s) => ({
            ...s,
            at: BATTLE_START_FREEZE + s.delaySeconds,
            fired: false,
        }));
        this.zones = (config.spellZones ?? []).map((z) => ({
            ...z,
            rng: mulberry32(z.seed),
            nextAt: BATTLE_START_FREEZE + z.delaySeconds,
            endAt: BATTLE_START_FREEZE + z.delaySeconds + z.duration,
        }));
        this.ignites = (config.spellIgnites ?? []).map((f) => ({
            ...f,
            at: BATTLE_START_FREEZE + f.delaySeconds,
            fired: false,
        }));
        this.rises = (config.spellRises ?? []).map((spec) => ({
            spec,
            at: BATTLE_START_FREEZE + spec.delaySeconds,
            started: false,
            stepsLeft: 0,
            perStep: 0,
            keepOut: [],
        }));
        this.buildHazardDrips(config.hazardPours ?? []);
        // canonical battle order: both peers sort into the SAME sequence
        // (host units first, each side by spawn counter, members in pack
        // order via sort stability), so every order-dependent computation —
        // targeting ties, float accumulation, fire stagger — agrees exactly
        this.actors.sort((a, b) => {
            const r = config.seatRank(a.unit.seat) - config.seatRank(b.unit.seat);
            if (r !== 0) return r;
            return a.unit.id - b.unit.id;
        });
        const perUnit = new Map<Unit, number>();
        this.actors.forEach((a, i) => {
            a.index = i;
            // deterministic per-pack fire stagger, from the canonical order
            const nth = perUnit.get(a.unit) ?? 0;
            perUnit.set(a.unit, nth + 1);
            const stats = this.statsOf(a);
            a.cooldown = (nth % 5) * (stats.attackInterval / 5);
        });

        this.assignRallyRoutes(config.rallyRoutes ?? []);

        let mobile = 0;
        for (const a of this.actors) {
            // marchIn horde actors don't count toward the soft-crowd budget —
            // hundreds of them walking in from the forest shouldn't disable
            // crowd separation for the actual battle
            if (a.alive && !a.unit.type.structure && !a.unit.marchIn) mobile++;
        }
        this.lastMobileCount = mobile;
        this.softCrowdOverload = mobile > SOFT_CROWD_LIMIT;
        this.lastSoftCrowd = !this.softCrowdOverload;
    }

    /** snapshot at battle start: mechs whose collision circle touches a
     *  route's start circle march to a matching offset at mid, then the same
     *  offset at end. Overlapping zones: last-placed route wins. */
    private assignRallyRoutes(routes: readonly RallyRoute[]): void {
        this.rallyRoutes = routes;
        for (const route of routes) {
            for (const a of this.actors) {
                if (!a.alive || a.unit.type.structure || a.unit.team !== route.team) continue;
                if (a.spawnUntil > BATTLE_START_FREEZE + 1e-9) continue;
                const dx = a.x - route.startX;
                const dz = a.z - route.startZ;
                const reach = RALLY_ROUTE_RADIUS + a.radius;
                if (dx * dx + dz * dz > reach * reach) continue;
                a.pathDestX = route.midX + dx;
                a.pathDestZ = route.midZ + dz;
                a.pathNextX = route.endX + dx;
                a.pathNextZ = route.endZ + dz;
                a.pathRouteId = route.id;
                a.pathStuck = 0;
                a.pathBestDist = Infinity;
            }
        }
    }

    private clearPathOrder(a: Actor): void {
        a.pathDestX = null;
        a.pathDestZ = null;
        a.pathNextX = null;
        a.pathNextZ = null;
        a.pathRouteId = null;
        a.pathStuck = 0;
        a.pathBestDist = Infinity;
    }

    /** advance to the next waypoint, or clear when the path is done */
    private advanceOrClearPath(a: Actor): void {
        if (a.pathNextX !== null && a.pathNextZ !== null) {
            a.pathDestX = a.pathNextX;
            a.pathDestZ = a.pathNextZ;
            a.pathNextX = null;
            a.pathNextZ = null;
            a.pathStuck = 0;
            a.pathBestDist = Infinity;
            return;
        }
        this.clearPathOrder(a);
    }

    /** true when the mech has arrived or given up on its rally destination */
    private updatePathProgress(a: Actor, dt: number): boolean {
        if (a.pathDestX === null || a.pathDestZ === null) return false;
        const dist = hypot(a.x - a.pathDestX, a.z - a.pathDestZ);
        if (dist <= RALLY_ROUTE_REACH) {
            this.advanceOrClearPath(a);
            // still on path if we advanced to the next waypoint
            return a.pathDestX !== null;
        }
        if (dist < a.pathBestDist - 0.05) {
            a.pathBestDist = dist;
            a.pathStuck = 0;
        } else {
            a.pathStuck += dt;
            if (a.pathStuck >= RALLY_ROUTE_STUCK_SEC) {
                this.clearPathOrder(a);
                return false;
            }
        }
        return true;
    }

    /** deterministic end: timeout or one side wiped — never step past it */
    get finished(): boolean {
        return this.isOver || this.elapsed >= this.config.battleSeconds - 1e-9;
    }

    /** debug/cheat: stretch the battle timeout mid-fight */
    setBattleSeconds(seconds: number): void {
        this.config.battleSeconds = seconds;
    }

    /** the round ends as soon as one side has no units left besides its towers */
    get isOver(): boolean {
        const playerAny = this.hasMobileMechs('player');
        const enemyAny = this.hasMobileMechs('enemy');
        if (!playerAny || !enemyAny) return true;
        // Both sides only have building-bound troops (wall archers) — nothing can
        // march across the field, so settle the round and score survivors.
        if (!this.hasFieldArmy('player') && !this.hasFieldArmy('enemy')) return true;
        return false;
    }

    /**
     * Living non-structure mechs that can leave their tile — excludes
     * battlement archers (speed 0 / pinned to the keep).
     */
    private hasFieldArmy(team: Team): boolean {
        return this.actors.some(
            (a) =>
                actorTeam(a) === team &&
                !a.unit.type.structure &&
                !isFixture(a.unit) &&
                (a.alive || (a.appearAt > 0 && !a.appeared)),
        );
    }

    private hasMobileMechs(team: Team): boolean {
        // dormant summons count — the battle must not end while reinforcements
        // are still on their way in. Stronghold archers count too: a keep-only
        // defense is still a fighting force (and must keep the round open
        // while enemies march in).
        return this.actors.some(
            (a) =>
                actorTeam(a) === team &&
                !a.unit.type.structure &&
                (a.alive || (a.appearAt > 0 && !a.appeared)),
        );
    }

    /**
     * Ground markers for spell zones CURRENTLY ticking (render-only — the
     * visual layer draws these every battle frame so acid/poison/storm/
     * meteor-shower actually show something on the ground while active,
     * the same way oil's hazard mask stays visible for its own lifetime).
     */
    activeZoneMarkers(): { tacticId: string; x: number; z: number; radius: number }[] {
        const out: ReturnType<BattleSim['activeZoneMarkers']> = [];
        for (const z of this.zones) {
            const startAt = BATTLE_START_FREEZE + z.delaySeconds;
            if (this.elapsed < startAt || this.elapsed > z.endAt) continue;
            out.push({ tacticId: z.tacticId, x: z.x, z: z.z, radius: z.radius });
        }
        return out;
    }

    /**
     * Rally routes that still have at least one living mech marching along
     * them. Render-only — hide a route once every assignee has arrived,
     * given up (stuck), or died.
     */
    activeRallyRoutes(): readonly RallyRoute[] {
        const live = new Set<number>();
        for (const a of this.actors) {
            if (a.alive && a.pathRouteId !== null) live.add(a.pathRouteId);
        }
        if (live.size === 0) return [];
        return this.rallyRoutes.filter((r) => live.has(r.id));
    }

    private recordDamage(attacker: Unit, amount: number): void {
        const key = `${attacker.team}:${attacker.type.id}`;
        this.damageByType.set(key, (this.damageByType.get(key) ?? 0) + amount);
    }

    /**
     * The one place damage lands: hp, the per-type report, the pack's
     * lifetime stats (effective damage — overkill doesn't count), and death.
     * Optional `knockDir` (xz) biases air-death crash drift by blow strength.
     */
    private applyDamage(
        source: Unit,
        target: Actor,
        amount: number,
        knockDir?: { x: number; z: number },
        channel: DamageChannel = 'shielded',
    ): void {
        // siege weapons: × their damage against buildings and walls (UnitType.buildingDamageMult,
        // talents may change it — the catapult's grapeshot)
        if (target.unit.type.structure) amount *= this.resolved.get(source)?.buildingDamageMult ?? source.type.buildingDamageMult ?? 1;
        // its element's weakness / resistance (UnitType.elementTaken)
        const el = this.hitElement(source);
        if (el) amount *= this.elementTakenOf(target, el);
        // Shield soaks the whole hit and breaks — no HP spills over, so the
        // shield always eats exactly one more attack than its pool covers.
        // Hex shuts off talent shields (Aegis); item runes (Bulwark) still soak.
        if (channel === 'shielded' && target.shieldHp > 0 && !this.techShieldSuppressed(target)) {
            const drained = Math.min(amount, target.shieldHp);
            source.damageDealt += drained;
            this.recordDamage(source, amount);
            this.noteTaken(target, amount, 0);
            target.shieldHp = Math.max(0, target.shieldHp - amount);
            target.hurtTimer = HURT_BAR_SECONDS;
            if (target.spawnUntil > this.elapsed + 1e-9) target.spawnDamaged = true;
            const steal = this.lifestealFraction(source);
            if (steal > 0 && drained > 0) this.healPack(source, drained * steal);
            return;
        }
        const drained = Math.min(amount, Math.max(0, target.hp));
        source.damageDealt += drained;
        target.hp -= amount;
        this.recordDamage(source, amount);
        this.noteTaken(target, amount, drained);
        if (drained > 0) {
            let by = this.hpLost.get(target.unit.id);
            if (!by) this.hpLost.set(target.unit.id, (by = new Map()));
            by.set(source.type.id, (by.get(source.type.id) ?? 0) + drained);
        }
        target.hurtTimer = HURT_BAR_SECONDS;
        if (target.spawnUntil > this.elapsed + 1e-9) target.spawnDamaged = true;
        const steal = this.lifestealFraction(source);
        if (steal > 0 && drained > 0) this.healPack(source, drained * steal);
        if (target.hp <= 0) this.kill(target, source, amount, knockDir);
    }

    /** a pack's damage taken: the HP it lost, and the hit as it came (once per attack for the pack) */
    private noteTaken(target: Actor, amount: number, drained: number): void {
        const u = target.unit;
        u.damageTaken += drained;
        if (this.rawHitOf.get(u.id) === this.hitSeq) return;
        this.rawHitOf.set(u.id, this.hitSeq);
        u.damageTakenRaw += amount;
    }

    /** Hex active right now (researched talents off + slow). */
    private isEmpd(a: Actor): boolean {
        return a.empUntil > this.elapsed + 1e-9;
    }

    private addMember(a: Actor): void {
        const list = this.membersOf.get(a.unit);
        if (list) list.push(a);
        else this.membersOf.set(a.unit, [a]);
    }

    /**
     * A pack under a hex: half or more of its living bodies hexed (one body for the big ones).
     * Its runes' effects (the element a breath carries) are off then, as its talents are.
     */
    private packHexed(unit: Unit): boolean {
        const list = this.membersOf.get(unit);
        if (!list) return false;
        let alive = 0;
        let hexed = 0;
        for (const a of list) {
            if (!a.alive) continue;
            alive++;
            if (this.isEmpd(a)) hexed++;
        }
        return alive > 0 && hexed * 2 >= alive;
    }

    /** Frozen solid right now (a frost hit): it neither moves nor attacks. */
    isFrozen(a: Actor): boolean {
        return a.frozenUntil > this.elapsed + 1e-9;
    }

    /** Chilled (after thawing out, or a flyer hit by frost): slowed, can't be frozen again yet. */
    private isChilled(a: Actor): boolean {
        return a.chillUntil > this.elapsed + 1e-9;
    }

    /**
     * Combat stats for this body: full tech mods, or innate-only while hexed.
     * Current HP / maxHp are not rewritten mid-fight.
     */
    private statsOf(a: Actor): ResolvedStats {
        if (!this.isEmpd(a)) return this.resolved.get(a.unit)!;
        const key = a.unit.type.id;
        let base = this.empBaseStats.get(key);
        if (!base) {
            base = TechTree.statsWithOwned(
                a.unit.type,
                new Set(a.unit.type.innateTechs ?? []),
                this.config.types,
            );
            this.empBaseStats.set(key, base);
        }
        return base;
    }

    /**
     * Does this body still benefit from a researched talent? Innate always;
     * hexed bodies lose everything else.
     */
    private actorHasTech(a: Actor, techId: string): boolean {
        if (a.unit.type.innateTechs?.includes(techId)) return true;
        if (this.isEmpd(a)) return false;
        return this.config.hasTech(a.unit.seat, a.unit.type.id, techId);
    }

    /** Shield (Aegis talent or Bulwark rune) ignored while hexed: a hex turns off runes too. */
    private techShieldSuppressed(a: Actor): boolean {
        return this.isEmpd(a);
    }

    private moveSpeedFactor(a: Actor, towerSpeedMult: number): number {
        let m = this.debuff(a, towerSpeedMult);
        if (this.isEmpd(a)) m *= a.empSpeedMult;
        if (this.isChilled(a)) m *= a.chillSpeedMult;
        // slowed by what it just rode down
        if (a.trampleSlow) m *= 1 - a.trampleSlow;
        const step = this.waterStepUnder(a);
        // a boat: full speed on water, none on land or ice (it was frozen in, or the water is gone)
        if (a.unit.type.boat) return this.water && step > 0 ? m : 0;
        // too deep for it: it can't walk, only struggle out (pushOutOfWater)
        if (step > this.wadeStepOf(a)) m = 0;
        else if (step > 0) m *= WADE_SPEED;
        return m;
    }

    /** Owned talents that still apply on this body (innate + researched; hex strips researched). */
    private techProfiles(a: Actor): TechDef[] {
        const out: TechDef[] = [];
        for (const tech of this.config.types.talentsOf(a.unit.type)) {
            if (this.actorHasTech(a, tech.id)) out.push(techForUnit(a.unit.type, tech));
        }
        return out;
    }

    /** Product of vsAir / vsGround multipliers for the target's layer. */
    private vsLayerMult(attacker: Actor, target: Actor, kind: 'damage' | 'range'): number {
        let m = 1;
        // (one posted on a wall, a tower or a building is no flyer: its layer is the ground's)
        const air = this.airborne(target);
        for (const tech of this.techProfiles(attacker)) {
            const layer = air ? tech.vsAir : tech.vsGround;
            if (!layer) continue;
            const v = kind === 'damage' ? layer.damage : layer.range;
            if (v != null) m *= v;
        }
        return m;
    }

    /** {@link weaponRange} against whichever layer it reaches further */
    private maxWeaponRange(attacker: Actor, baseRange: number): number {
        let air = 1;
        let ground = 1;
        for (const tech of this.techProfiles(attacker)) {
            if (tech.vsAir?.range != null) air *= tech.vsAir.range;
            if (tech.vsGround?.range != null) ground *= tech.vsGround.range;
        }
        return baseRange * this.levelScaleMult(attacker, 'range') * Math.max(air, ground);
    }

    /** 1 + (level − 1) × sum of per-level talent bonuses. */
    private levelScaleMult(a: Actor, kind: 'damage' | 'range'): number {
        return levelScaleMultFromTechs(this.techProfiles(a), a.unit.level, kind);
    }

    /** Weapon reach after levelScale + vsLayer range multipliers. */
    private weaponRange(attacker: Actor, target: Actor, baseRange: number): number {
        return baseRange * this.levelScaleMult(attacker, 'range') * this.vsLayerMult(attacker, target, 'range');
    }

    /**
     * Attack damage roll: base × veterancy × tower attack debuff × levelScale × vsLayer.
     */
    private hitDamage(
        attacker: Actor,
        target: Actor,
        statsDamage: number,
        attackMult: number,
    ): number {
        return (
            statsDamage *
            chargeMult(attacker) *
            this.levelMult(attacker.unit) *
            this.debuff(attacker, attackMult) *
            this.levelScaleMult(attacker, 'damage') *
            this.vsLayerMult(attacker, target, 'damage')
        );
    }

    /** Split heal among living non-structure members of a pack. */
    private healPack(unit: Unit, totalHeal: number): void {
        if (totalHeal <= 0 || unit.type.structure) return;
        const members: Actor[] = [];
        for (const a of this.actors) {
            if (a.unit !== unit || !a.alive) continue;
            members.push(a);
        }
        if (members.length === 0) return;
        const each = totalHeal / members.length;
        for (const a of members) {
            a.hp = Math.min(a.maxHp, a.hp + each);
        }
    }

    /**
     * Strongest lifesteal fraction among owned researched talents (seat research —
     * same ownership check as {@link empProfileOf}).
     */
    private lifestealFraction(source: Unit): number {
        let best = 0;
        for (const tech of techsForUnit(source.type, this.config.types, this.config.loadoutOf(source.seat))) {
            if (tech.lifesteal == null) continue;
            if (!this.config.hasTech(source.seat, source.type.id, tech.id)) continue;
            if (tech.lifesteal > best) best = tech.lifesteal;
        }
        return best;
    }

    /** Convert / ramp-beam extras: channel count, intensity scale, full heal on flip. */
    private convertTuning(caster: Actor): {
        maxTargets: number;
        intensityMult: number;
        healFull: boolean;
    } {
        let maxTargets = 1;
        let intensityMult = 1;
        let healFull = false;
        for (const tech of this.techProfiles(caster)) {
            if (tech.convert) {
                if (tech.convert.maxTargets != null) {
                    maxTargets = Math.max(maxTargets, tech.convert.maxTargets);
                }
                if (tech.convert.intensityMult != null) {
                    intensityMult *= tech.convert.intensityMult;
                }
            }
            if (tech.convertHealFull) healFull = true;
        }
        return { maxTargets, intensityMult, healFull };
    }

    /** Death nova / acid puddle from onDeath talents. Once per body. */
    private applyOnDeathTalents(target: Actor): void {
        if (this.deathTalentsApplied.has(target)) return;
        this.deathTalentsApplied.add(target);
        if (target.unit.type.structure || target.unit.type.extra) return;
        let explodeSplash = 0;
        let explodeMult = 1;
        let acidRadius = 0;
        let hasExplode = false;
        for (const tech of this.techProfiles(target)) {
            const od = tech.onDeath;
            if (!od) continue;
            if (od.explode) {
                const mult = od.explode.damageMult ?? 1;
                if (!hasExplode || od.explode.splash > explodeSplash) {
                    explodeSplash = od.explode.splash;
                    explodeMult = mult;
                    hasExplode = true;
                } else if (od.explode.splash === explodeSplash && mult > explodeMult) {
                    explodeMult = mult;
                }
            }
            if (od.acid) {
                // talent radius (already talentMod-scaled) × body size
                acidRadius = Math.max(acidRadius, od.acid.radius * target.radius);
            }
            if (od.spawn) this.queueDeathSpawn(target, od.spawn);
        }
        if (hasExplode && explodeSplash > 0) {
            const damage = target.maxHp * explodeMult;
            this.explode(
                { damage, team: actorTeam(target), source: target.unit },
                target.x,
                target.z,
                explodeSplash,
            );
            this.events.push({
                kind: 'explosion',
                x: target.x,
                y: simGroundHeightAt(target.x, target.z),
                z: target.z,
                radius: explodeSplash,
                heavy: true,
            });
        }
        if (acidRadius > 0) {
            const shields = livingShieldDisks(this.actors.map((a) => a.unit));
            const expires = this.config.oilExpiresRound ?? 9999;
            this.hazards.stampAcid(target.x, target.z, acidRadius, expires, shields);
            // the puddle eats the ground like a spell's acid does (a dwarf's Blightburst)
            this.meltGroundUnderAcid(target.x, target.z, acidRadius, shields);
        }
    }

    /**
     * Strongest emp profile among owned talents on this pack (attacker side).
     * Checked at impact from seat research — not stripped if the shooter is hexed.
     */
    private empProfileOf(source: Unit): { duration: number; speedMult: number } | undefined {
        // runes (UnitType.breath): the catapult's Wind rune hexes, instead of the talent
        if (source.type.breath) {
            const h = this.breathOf(source)?.hex;
            return h ? { duration: h.duration, speedMult: h.speedMult ?? 0.6 } : undefined;
        }
        let best: { duration: number; speedMult: number } | undefined;
        for (const tech of techsForUnit(source.type, this.config.types, this.config.loadoutOf(source.seat))) {
            if (!tech.emp || !this.config.hasTech(source.seat, source.type.id, tech.id)) continue;
            const speedMult = tech.emp.speedMult ?? 0.6;
            if (!best || tech.emp.duration > best.duration) {
                best = { duration: tech.emp.duration, speedMult };
            }
        }
        return best;
    }

    /**
     * Apply hex on hit. Golden / debuff-immune shrug it off. Structures and
     * board extras are never hexed. Refresh timer; keep the strongest slow.
     */
    private applyEmp(source: Unit, target: Actor): void {
        const profile = this.empProfileOf(source);
        if (!profile || !target.alive) return;
        if (target.unit.type.structure || target.unit.type.extra) return;
        if (this.isDebuffImmune(target) || this.runeWard(target, 'wind')) return; // its Storm rune: no hex
        const already = target.empUntil > this.elapsed + 1e-9;
        target.empUntil = Math.max(target.empUntil, this.elapsed + profile.duration * this.elementTakenOf(target, 'hex'));
        target.empSpeedMult = already
            ? Math.min(target.empSpeedMult, profile.speedMult)
            : profile.speedMult;
    }

    /** Strongest frost talent on this pack (attacker side) — the longest freeze. */
    private frostProfileOf(source: Unit): { freeze: number; chill: number; speedMult: number; ground?: { radius: number; seconds: number } } | undefined {
        if (source.type.breath) {
            const f = this.breathOf(source)?.frost;
            return f ? { freeze: f.freeze, chill: f.chill, speedMult: f.speedMult ?? 0.6, ground: f.ground } : undefined;
        }
        let best: { freeze: number; chill: number; speedMult: number; ground?: { radius: number; seconds: number } } | undefined;
        for (const tech of techsForUnit(source.type, this.config.types, this.config.loadoutOf(source.seat))) {
            if (!tech.frost || !this.config.hasTech(source.seat, source.type.id, tech.id)) continue;
            if (!best || tech.frost.freeze > best.freeze) {
                best = { freeze: tech.frost.freeze, chill: tech.frost.chill, speedMult: tech.frost.speedMult ?? 0.6, ground: tech.frost.ground };
            }
        }
        return best;
    }

    /**
     * Ground frost from a hit (Frost Bolt, Frost Arrows): the same frost layer as Frost Spill —
     * walking in it freezes no one, water under it freezes over. A ward dome keeps it out.
     */
    private frostGroundAt(x: number, z: number, radius: number, seconds: number, splash?: { x: number; z: number }): void {
        const shields = livingShieldDisks(this.actors.map((b) => b.unit));
        this.hazards.stampFrost(x, z, radius, this.elapsed, seconds, shields, splash);
        this.frostStamped = true;
        this.events.push({ kind: 'groundFrost', x, y: simGroundHeightAt(x, z), z, radius });
    }

    /**
     * A frost drop lands: every ground unit under it freezes — friend and foe, like the spill's
     * fire and acid. A ward dome shelters what stands under it. Chill keeps the next drops of the
     * same pour from freezing it again.
     */
    private frostDropHits(x: number, z: number, radius: number, shields: readonly ShieldDisk[]): void {
        for (const a of this.actors) {
            if (!a.alive || a.altitude > 0 || a.ride || this.isSpawning(a)) continue;
            const r = radius + a.radius;
            const dx = a.x - x;
            const dz = a.z - z;
            if (dx * dx + dz * dz > r * r) continue;
            if (shields.length > 0 && insideAnyShield(a.x, a.z, shields)) continue;
            this.applyFrost(a, GROUND_FROST);
        }
    }

    /**
     * a frost talent's hit (see {@link applyFrost}); with `ground` on the talent (Frost Arrows,
     * like Frost Bolt) it frosts the ground where the target stands too — under a flyer as well.
     * `frostGround` false: a blast's splash, which frosts no ground per unit it reaches.
     */
    private applyFrostOnHit(source: Unit, target: Actor, frostGround = true): void {
        const profile = this.frostProfileOf(source);
        if (!profile) return;
        this.applyFrost(target, profile);
        if (frostGround && profile.ground) this.frostGroundAt(target.x, target.z, profile.ground.radius, profile.ground.seconds);
    }

    /**
     * Frost on a unit: frozen solid for `freeze` s (half as long on a big unit), then chilled
     * for `chill` s more — slowed, and not to be frozen again until the chill wears off (no
     * chain-freezing; hits in the chill don't lengthen it). A flyer only chills. It puts out a burn. A
     * building freezes too (it takes more damage while it is); board extras are untouched; like
     * fire, Golden packs are not spared. Friendly fire: no team filter (the caller decides who it
     * reaches).
     */
    applyFrost(target: Actor, frost: { freeze: number; chill: number; speedMult: number }): void {
        if (!target.alive || target.unit.type.extra) return;
        target.burnUntil = 0;
        target.burnDps = 0;
        target.fireExposure = 0;
        const chilled = this.isChilled(target);
        target.chillSpeedMult = chilled ? Math.min(target.chillSpeedMult, frost.speedMult) : frost.speedMult;
        // (one posted on a wall, a tower or a building stands on it: it freezes like one on the ground;
        // a flyer freezes too — and falls: stepIceFalls)
        const flyer = this.airborne(target) && !target.ride && target.unit.pinnedY == null && !target.unit.type.rocket;
        // (its Ice rune: it never freezes — a chill still slows it)
        const canFreeze = (!this.airborne(target) || flyer) && !chilled && frost.freeze > 0 && !this.runeWard(target, 'water');
        if (canFreeze) {
            if (flyer && target.iceFallAlt === undefined) {
                target.iceFallAlt = target.altitude;
                target.iceFallVel = 0;
            }
            const freeze = frost.freeze * (target.radius >= BIG_RADIUS ? FROZEN_BIG_MULT : 1);
            const w = this.elementTakenOf(target, 'frost');
            target.frozenUntil = this.elapsed + freeze * w;
            target.chillUntil = target.frozenUntil + frost.chill * w;
            // a blow wound up when the ice took it never lands
            target.meleePendingDamage = 0;
            target.meleePendingAt = 0;
        } else if (this.airborne(target) || frost.freeze <= 0 || this.runeWard(target, 'water')) {
            // not frozen (a flyer still chilled, a chill-only hit): each hit keeps it chilled
            target.chillUntil = Math.max(target.chillUntil, this.elapsed + frost.chill * this.elementTakenOf(target, 'frost'));
        }
        // a ground unit already chilled keeps its chill as it was: hits then don't push it on, so
        // under steady fire it freezes again as soon as the chill wears off (every freeze + chill s)
    }

    /**
     * A flyer frozen solid (applyFrost) drops like a stone — it takes ICE_FALL_DAMAGE of its max HP
     * as it hits — and lies frozen on the ground: a ground unit then (melee reaches it, ground-only
     * shooters too). Thawed, it climbs back to the height it flew at; a flyer that steers its own
     * height (free flight, attack runs) takes off by its own flight. Deterministic: sim state only.
     */
    private stepIceFalls(dt: number): void {
        for (const a of this.actors) {
            if (a.iceFallAlt === undefined) continue;
            if (!a.alive) {
                a.iceFallAlt = undefined;
                continue;
            }
            const ground = simGroundHeightAt(a.x, a.z);
            if (this.isFrozen(a)) {
                if (a.altitude <= 0) continue;
                // the freeze holds while it falls: it lies frozen on the ground for all of it
                a.frozenUntil += dt;
                a.iceFallVel = (a.iceFallVel ?? 0) + ICE_FALL_GRAVITY * dt;
                a.altitude -= a.iceFallVel * dt;
                if (a.altitude <= ground + ICE_FALL_LAND) {
                    // down: on the ground now, frozen
                    a.altitude = 0;
                    a.iceFallVel = 0;
                    a.climbVel = 0;
                    const dmg = a.maxHp * ICE_FALL_DAMAGE * this.damageTakenMult(a);
                    this.hitSeq++;
                    a.hp -= dmg;
                    a.hurtTimer = HURT_BAR_SECONDS;
                    if (a.hp <= 0) this.kill(a, null, dmg, { x: 0, z: 0 });
                }
                continue;
            }
            // thawed: up again
            const t = a.unit.type;
            if (a.altitude <= 0) a.altitude = ground + ICE_FALL_LAND;
            if (t.freeFlight || t.strafe?.runs) {
                // it flies itself up (stepRuns, updateFreeFlight)
                a.iceFallAlt = undefined;
                continue;
            }
            a.altitude = Math.min(a.iceFallAlt, a.altitude + ICE_RISE_SPEED * dt);
            if (a.altitude >= a.iceFallAlt - 1e-9) a.iceFallAlt = undefined;
        }
    }

    /**
     * An elemental rune socketed (plain or fused, `fire:3`) wards its bearer from its element:
     * Fire — standing fire and burning; Acid (`earth`) — acid pools and corrosion; Ice (`water`) —
     * freezing (a chill still slows); Storm (`wind`) — hexes. Every unit, both sides.
     */
    private runeWard(a: Actor, rune: 'fire' | 'earth' | 'water' | 'wind'): boolean {
        for (const id of a.unit.items) {
            if (id === rune || id.startsWith(rune + ':')) return true;
        }
        return false;
    }

    /** the element a unit's hits carry (UnitType.elementTaken): its breath's (runes; a flame with none: fire), else fire if its shots set fires */
    private hitElement(source: Unit): 'fire' | 'acid' | 'frost' | 'hex' | null {
        if (source.type.breath) {
            const b = this.breathOf(source);
            if (b?.frost) return 'frost';
            if (b?.acid) return 'acid';
            if (b?.hex) return 'hex';
            return b?.fire || source.type.flame ? 'fire' : null;
        }
        if (source.type.corrodeOnHit) return 'acid';
        return source.type.flame || this.fireProfileOf(source)?.burn ? 'fire' : null;
    }

    /** × an element's hits (and acid / ice / hex durations) on this unit: UnitType.elementTaken */
    private elementTakenOf(a: Actor, el: 'fire' | 'acid' | 'frost' | 'hex'): number {
        // a gate grown to stone (UnitType.wall.stoneGate) no longer burns like its wooden doors
        if (el === 'fire' && stoneGate(a)) return 1;
        return a.unit.type.elementTaken?.[el] ?? 1;
    }

    /** Fire on a frozen unit: the ice melts off at once (it stays chilled). */
    private thaw(target: Actor): void {
        if (this.isFrozen(target)) target.frozenUntil = this.elapsed;
    }

    /**
     * Apply burn DoT to a ground actor. Air (a flyer) is never burned — one posted on a wall, a
     * tower or a building stands on it and burns like one on the ground.
     * Friendly fire: no team filter. Refresh timer + keep strongest DPS.
     */
    private applyBurn(target: Actor, profile: FireProfile | undefined): void {
        const burn = profile?.burn;
        if (!burn || !target.alive) return;
        if (this.airborne(target)) return; // air units ignore burn
        if (this.runeWard(target, 'fire')) return; // its Fire rune: it doesn't burn
        if (target.unit.type.extra) return;
        // buildings burn too (a while, as units do — see stepHazards)
        const aff = target.unit.type.burn;
        const taken = aff?.takenMult ?? 1;
        if (taken <= 0) return;
        const durMult = aff?.durationMult ?? 1;
        // fire melts the ice off a frozen unit
        this.thaw(target);
        applyBurnStatus(
            target,
            this.elapsed,
            burn.dps * taken,
            burn.duration * durMult,
        );
    }

    /**
     * Stamp ground fire (optional) and splash burn onto victims in radius.
     * Kinetic HP damage stays separate (enemy-only via explode). Burn hits
     * everyone on the ground — including allies.
     */
    private applyFireAt(
        x: number,
        z: number,
        radius: number,
        profile: FireProfile | undefined,
        opts?: { shotDir?: { x: number; z: number }; splash?: boolean; groundScale?: number },
    ): void {
        if (!profile) return;
        // × its ground fire's radius (ResolvedStats.groundSizeMult: grapeshot's pebbles leave less each)
        const gs = opts?.groundScale ?? 1;
        if (gs !== 1 && profile.ground) profile = { ...profile, ground: { ...profile.ground, radius: profile.ground.radius * gs } };
        // UnitType.groundSplash: its ground fire splashes on along the shot, like pitch
        const splashDir = opts?.splash && opts.shotDir && hypot(opts.shotDir.x, opts.shotDir.z) > 1e-6 ? opts.shotDir : undefined;
        if (profile.oil) {
            const shields = livingShieldDisks(this.actors.map((a) => a.unit));
            const expires = this.config.oilExpiresRound ?? 9999;
            const dir = opts?.shotDir;
            if (dir && hypot(dir.x, dir.z) > 1e-6) {
                this.hazards.stampOilDirected(
                    x,
                    z,
                    profile.oil.radius,
                    dir.x,
                    dir.z,
                    expires,
                    shields,
                    this.elapsed,
                );
            } else {
                this.hazards.stampOil(
                    x,
                    z,
                    profile.oil.radius,
                    expires,
                    shields,
                    this.elapsed,
                );
            }
        }
        if (profile.ground) {
            const g = profile.ground;
            const shields = livingShieldDisks(this.actors.map((a) => a.unit));
            const oilCells = this.hazards.stampFire(
                x,
                z,
                g.radius,
                this.elapsed,
                g.duration,
                g.intensity,
                shields,
                undefined,
                splashDir,
            );
            const y = simGroundHeightAt(x, z);
            this.events.push({
                kind: 'groundFire',
                x,
                y,
                z,
                radius: g.radius,
                oilCells,
            });
        }
        // oil-only hits next to an existing blaze still catch
        if (profile.oil && !profile.ground) {
            this.hazards.igniteOilTouchingFire(this.elapsed);
        }
        if (!profile.burn) return;
        const oilReach = profile.oil
            ? opts?.shotDir && hypot(opts.shotDir.x, opts.shotDir.z) > 1e-6
                ? profile.oil.radius *
                  OIL_DIRECTED_LENGTH_MUL *
                  (OIL_DIRECTED_FWD +
                      (OIL_DIRECTED_BACK + OIL_DIRECTED_FWD) * OIL_DIRECTED_TAIL_FRAC +
                      OIL_DIRECTED_CROSS)
                : profile.oil.radius
            : 0;
        const r = Math.max(radius, profile.ground?.radius ?? oilReach);
        for (const a of this.actors) {
            if (!a.alive) continue;
            if (hypot(a.x - x, a.z - z) > r + a.radius) continue;
            this.applyBurn(a, profile);
        }
    }

    /**
     * What a breathing flamethrower pours (UnitType.breath): the entry of the last socketed rune
     * that has one — a newer rune changes the breath — or null: plain heat.
     */
    private breathOf(source: Unit): NonNullable<UnitType['breath']>[string] | null {
        // hexed: its runes are off — plain heat / a plain shot
        if (this.packHexed(source)) return null;
        return breathOf(source.type, source.items);
    }

    /**
     * Render-only: where a loaded stone burns in its bucket this frame (a catapult with a fire
     * talent) — the live AttackNode of its GPU-skinned arm. The stone is in the bucket but
     * between the throw (its windup, meleeHitDelay) and the reload, ≈ 0.8 s later (the fire
     * clip lays the next one in then). Reads state, writes none.
     */
    loadedFireSpots(out: Vector3[]): number {
        let n = 0;
        for (const a of this.actors) {
            const t = a.unit.type;
            if (!a.alive || t.projectileStyle !== 'stone' || !t.meleeHitDelay || !a.mesh.userData.instancedSkin) continue;
            const since = this.statsOf(a).attackInterval - a.cooldown;
            if (a.cooldown > 0 && since >= t.meleeHitDelay && since < t.meleeHitDelay + LOADED_RELOAD_S) continue;
            const fire = this.fireProfileOf(a.unit);
            if (!fire?.burn && !fire?.ground) continue;
            const skin = instancedSkinOf(t.modelId ?? t.id);
            if (!skin) continue;
            const v = out[n] ?? (out[n] = new Vector3());
            if (instancedSkinAttackWorld(a.mesh, skin, v)) n++;
        }
        return n;
    }

    /** render: what the stone a shooter throws carries — fire, frost, acid (runes or talents) or nothing */
    loadElementOf(source: Unit): 'fire' | 'frost' | 'acid' | 'hex' | null {
        if (source.type.breath) {
            const b = this.breathOf(source);
            if (b?.frost) return 'frost';
            if (b?.acid) return 'acid';
            if (b?.hex) return 'hex';
        } else if (this.frostProfileOf(source)) return 'frost';
        const fire = this.fireProfileOf(source);
        return fire?.burn || fire?.ground ? 'fire' : null;
    }

    private fireProfileOf(source: Unit): FireProfile | undefined {
        // a breath (runes: dragon, bull, catapult, archer, ballista) is all its runes say — no fire
        // talents, except a talent's oil (the ballista's Pitch Bolts: oil the fire rune lights)
        if (source.type.breath) {
            const fire = this.breathOf(source)?.fire;
            const oil = resolveFireProfile(source.type, source.seat, this.config.hasTech, this.config.types, this.config.loadoutOf(source.seat))?.oil;
            if (!oil) return fire;
            return { ...fire, oil };
        }
        // fire and frost from one shooter would undo each other on every hit (the burn thaws,
        // the frost puts the burn out): with a frost talent its hits are ice only
        if (this.frostProfileOf(source)) return undefined;
        return resolveFireProfile(source.type, source.seat, this.config.hasTech, this.config.types, this.config.loadoutOf(source.seat));
    }

    /**
     * One melee swing: a cleave hits every enemy in the disk,
     * otherwise a single-target poke. Direct damage (shields don't soak).
     */
    private strikeMelee(
        a: Actor,
        target: Actor,
        damage: number,
        dx: number,
        dz: number,
        dist: number,
    ): void {
        if (damage <= 0) return;
        this.hitSeq++;
        // Ground swat: swing still happens (caller burned cooldown); bird often escapes.
        if (!this.groundSwatConnects(a, target)) return;
        const radius = this.cleaveRadiusOf(a);
        if (radius > 0 && !target.unit.type.wall) {
            this.cleaveStrike(a, radius, damage, target);
            return;
        }
        if (target.unit.type.wall) {
            const p = this.aimAt(target, a.x, a.z, true);
            this.hitWallsAt(a.unit, target, damage, p.x, p.z, { x: dx, z: dz });
        } else {
            const dealt = damage * this.damageTakenMult(target) * this.coverMult(target, 'melee', a.x, a.z);
            this.applyDamage(a.unit, target, dealt, { x: dx, z: dz }, 'direct');
        }
        this.applyEmp(a.unit, target);
        this.applyFrostOnHit(a.unit, target);
        if (!a.unit.type.freeFlight) this.armMeleeRetreat(a, target);
        // Layer flyers plant on the lawn; free-flight bats already dive via altitude.
        if (a.altitude > 0 && target.altitude === 0 && !a.unit.type.freeFlight) {
            a.stompAt = this.elapsed;
            a.stompAir = false;
            a.stompVictim = undefined;
        }
        const nx = dx / dist;
        const nz = dz / dist;
        const aim = this.aimAt(target, a.x, a.z);
        const hitX = aim.x - nx * target.radius;
        const hitZ = aim.z - nz * target.radius;
        // Structures: contact at the attacker's height on the near face so chips
        // read as coming from the fight, not mid-tower. Units keep torso aim.
        let hitY = this.bodyY(target, 1.1);
        if (target.unit.type.structure) {
            const roof =
                target.footY +
                Math.max(2, getUnitVisualHeight(target.unit.type.modelId ?? target.unit.type.id) *
                    target.unit.visualMeshScale());
            const attackY = a.footY + a.unit.type.meshScale * 0.75;
            hitY = Math.min(roof - 0.35, Math.max(target.footY + 0.45, attackY));
        }
        this.events.push({
            kind: 'impact',
            x: hitX,
            y: hitY,
            z: hitZ,
            blood: bloodColorOf(target.unit.type),
            flesh: resolveDeathWear(target.unit.type) === 'blood',
            masonry: !!target.unit.type.structure,
            unitTypeId: target.unit.type.structure ? undefined : target.unit.type.id,
            cx: target.unit.type.structure ? target.x : undefined,
            cz: target.unit.type.structure ? target.z : undefined,
            dx: nx,
            dy: 0,
            dz: nz,
            bloodScale: target.unit.type.bloodScale,
            melee: true,
        });
    }

    /**
     * Start a melee swing. Instant by default; units with
     * {@link UnitType.meleeHitDelay} queue damage so the fire anim can wind up.
     * Cooldown (and thus the fire anim) still bumps on the caller.
     */
    private beginMelee(
        a: Actor,
        target: Actor,
        damage: number,
        dx: number,
        dz: number,
        dist: number,
    ): void {
        this.events.push({
            kind: 'meleeSwing',
            x: a.x,
            y: this.bodyY(a, 0.8),
            z: a.z,
            unitTypeId: a.unit.type.id,
        });
        const delay = a.unit.type.meleeHitDelay ?? 0;
        if (delay <= 0) {
            this.strikeMelee(a, target, damage, dx, dz, dist);
            return;
        }
        // Don't stack windups if attackInterval < delay (Blood Rage, etc.)
        if (a.meleePendingDamage > 0) this.resolveAttackPending(a);
        a.meleePendingDamage = damage;
        a.meleePendingAt = this.elapsed + delay;
        a.meleePendingFocus = target.index;
    }

    /**
     * Start a ranged volley. Instant by default; {@link UnitType.meleeHitDelay}
     * queues the shot so the fire anim can draw (same windup field as melee).
     */
    private beginRangedFire(a: Actor, target: Actor, damage: number, speed: number): void {
        const delay = a.unit.type.meleeHitDelay ?? 0;
        if (delay <= 0) {
            this.fireVolley(a, target, damage, speed);
            return;
        }
        if (a.meleePendingDamage > 0) this.resolveAttackPending(a);
        a.meleePendingDamage = damage;
        a.meleePendingAt = this.elapsed + delay;
        a.meleePendingFocus = target.index;
    }

    /**
     * Melee in contact — or in the {@link UnitType.meleeLunge} commit band.
     * Returns true when this actor's combat AI is done for the step.
     */
    private tryMeleeEngage(
        a: Actor,
        target: Actor,
        stats: ResolvedStats,
        d: { speedMult: number; attackMult: number },
        bigs: Actor[],
        dt: number,
        canAttack: boolean,
        tdx: number,
        tdz: number,
        tDist: number,
    ): boolean {
        if (rangedWeapon(a.unit.type)) return false;
        if (this.wallBlocksMelee(a, target)) return false;
        // (a wall crawler under its foe: up the stone first)
        if (this.crawlTooHigh(a, target)) return false;
        const reach = this.reachOf(a, target, stats.range);
        const commit = reach + (a.unit.type.meleeLunge ?? 0);
        if (tDist > commit) return false;
        // a trampler at speed rides a small foe down instead of reining in to strike
        // (trampleUnder takes it next step); slowed by its victims, it stops and fights
        if (this.ridesDown(a, target, stats, dt)) {
            this.steerToward(a, tdx / tDist, tdz / tDist, tDist, dt, stats, d, target, bigs, 0, { aimYaw: detAtan2(-tdx, -tdz) });
            return true;
        }

        if (canAttack) a.cooldown -= dt;
        if (canAttack && a.cooldown <= 0) {
            a.cooldown += stats.attackInterval;
            const damage = this.hitDamage(a, target, stats.damage, d.attackMult);
            this.beginMelee(a, target, damage, tdx, tdz, tDist);
        }

        // Keep closing through the windup (and while still shy of contact) so
        // a lunging smash reads as a slide instead of a hard stop. Opt-in per
        // unit: `meleePress` omitted (1) means plant at contact and swing.
        const pressOn = !!a.unit.type.trample?.pressOn && this.canTrample(a, target);
        const press = pressOn ? 0 : a.unit.type.meleePress ?? 1;
        const sliding =
            pressOn ||
            (press < 1 &&
                (a.meleePendingDamage > 0 ||
                    tDist > reach * Math.min(1, press + MELEE_PRESS_BAND)));
        if (sliding) {
            this.steerToward(
                a,
                tdx / tDist,
                tdz / tDist,
                tDist,
                dt,
                stats,
                d,
                target,
                bigs,
                reach * press,
                { aimYaw: detAtan2(-tdx, -tdz) },
            );
        } else {
            faceToward(a, detAtan2(-tdx, -tdz), dt);
        }
        return true;
    }

    /** Land any queued attack windups whose delay has elapsed. */
    private stepMeleePending(): void {
        for (const a of this.actors) {
            if (!a.alive || a.meleePendingDamage <= 0) continue;
            if (this.elapsed + 1e-9 < a.meleePendingAt) continue;
            this.resolveAttackPending(a);
        }
    }

    /** Apply a pending melee hit or ranged volley at the attacker's current pose. */
    private resolveAttackPending(a: Actor): void {
        const damage = a.meleePendingDamage;
        if (damage <= 0) return;
        a.meleePendingDamage = 0;
        a.meleePendingAt = 0;
        const focus = this.actors[a.meleePendingFocus];
        const stats = this.statsOf(a);
        // same reach the engagement step fires by (elevation included), so a
        // shot started downhill isn't dropped when it lands
        const inReach = (t: Actor): boolean =>
            !this.wallBlocksMelee(a, t) &&
            hypot(this.aimAt(t, a.x, a.z).x - a.x, this.aimOut.z - a.z) <=
            this.reachOf(a, t, stats.range) * ATTACK_PENDING_SLACK;
        let target: Actor | null = focus && focus.alive ? focus : null;
        if (!target) {
            // The focus died during the windup (a long draw or swing): the
            // blow may still pick up whoever else stands in front
            // of it, but only within reach — otherwise the shot would leave for
            // the closest foe anywhere on the board, far past the weapon's range.
            const next = this.closestEnemy(a);
            if (next && inReach(next)) target = next;
        }
        // a throw already let go (the catapult's arm is up) goes anyway: at where the focus fell
        if (!target && a.unit.type.shotCommits && focus && a.unit.type.projectileSpeed) target = focus;
        if (!target) return; // whiff — nothing in reach any more

        const speed = a.unit.type.projectileSpeed;
        if (speed) {
            this.fireVolley(a, target, damage, speed);
            return;
        }

        const aim = this.aimAt(target, a.x, a.z);
        const tdx = aim.x - a.x;
        const tdz = aim.z - a.z;
        const tDist = hypot(tdx, tdz) || 1e-6;
        const radius = this.cleaveRadiusOf(a);
        // a wall takes the blow itself (cleaves pass over extras)
        if (radius > 0 && !target.unit.type.wall) {
            this.cleaveStrike(a, radius, damage, target);
            return;
        }
        // slight slack so a foe that edged out mid-swing still takes the hit
        if (!inReach(target)) return;
        this.strikeMelee(a, target, damage, tdx, tdz, tDist);
    }

    /** After a ground melee bite, peel to {@link UnitType.meleeRetreat} before diving again. */
    private armMeleeRetreat(a: Actor, target: Actor): void {
        const gap = a.unit.type.meleeRetreat ?? 0;
        if (gap <= 0) return;
        if (target.altitude > 0 || target.unit.type.wall) return;
        a.meleeRetreatGoal = gap + a.radius + target.radius;
    }

    /**
     * Hit-and-run peel: keep backing while facing the foe until the retreat
     * gap clears (or the target is gone / airborne). Returns true when done
     * for this step.
     */
    private tryMeleeRetreat(
        a: Actor,
        target: Actor | null,
        stats: ResolvedStats,
        d: { speedMult: number; attackMult: number },
        bigs: Actor[],
        dt: number,
        canAttack: boolean,
    ): boolean {
        if (a.meleeRetreatGoal <= 0) return false;
        if (!target || !target.alive || target.altitude > 0) {
            a.meleeRetreatGoal = 0;
            return false;
        }
        const tdx = target.x - a.x;
        const tdz = target.z - a.z;
        const tDist = hypot(tdx, tdz) || 1e-6;
        if (tDist >= a.meleeRetreatGoal) {
            a.meleeRetreatGoal = 0;
            return false;
        }
        // Cooldown keeps ticking so the next dive is ready as soon as we turn.
        if (canAttack) a.cooldown -= dt;
        this.steerToward(
            a,
            -tdx / tDist,
            -tdz / tDist,
            a.meleeRetreatGoal - tDist + a.radius,
            dt,
            stats,
            d,
            target,
            bigs,
            0,
            { aimYaw: detAtan2(tdx, tdz), locomotion: 'track' },
        );
        return true;
    }

    /** Torso / hover height a free-flyer aims its path at. */
    private freeFlightAimY(target: Actor): number {
        // a wall: skim its crown (lower would only run into the stone)
        if (target.unit.type.wall) {
            for (const r of this.wallBoxes) if (r.owner === target) return simGroundHeightAt(target.x, target.z) + r.top;
        }
        if (target.altitude > 0) {
            return target.altitude + target.unit.type.meshScale * 0.35;
        }
        return (
            this.feetY(target) +
            projectileAimY(target.unit.type) * target.unit.type.meshScale
        );
    }

    /** Local ground clearance floor so free-flyers stay in the air layer. */
    private freeFlightMinY(a: Actor): number {
        return simGroundSupportAt(a.x, a.z, a.radius * 0.65) + GROUND_UNIT_Y + 1.15;
    }

    /** Low cruise band for free-flight ({@link UnitType.flying}). */
    private freeFlightCruiseY(a: Actor): number {
        return Math.max(a.unit.type.flying ?? 5.5, this.freeFlightMinY(a));
    }

    /**
     * Climb/dive + nose pitch for {@link UnitType.freeFlight}. Chase aims at a
     * world point; retreat / idle levels out toward cruise.
     */
    private updateFreeFlight(
        a: Actor,
        dt: number,
        aim: { x: number; y: number; z: number } | null,
    ): void {
        if (!a.unit.type.freeFlight) return;
        if ((a.unit.type.flying ?? 0) <= 0) return;
        // frozen solid it falls (stepIceFalls): no flying of its own
        if (a.iceFallAlt !== undefined && this.isFrozen(a)) return;

        const minY = this.freeFlightMinY(a);
        const cruise = this.freeFlightCruiseY(a);
        let wantY = cruise;
        if (aim) {
            // Dive onto ground torsos; never sink through the clearance floor.
            // Cap climb a bit above cruise so air duels stay readable.
            wantY = Math.max(minY, Math.min(aim.y, cruise + 3.5));
        }

        const stats = this.statsOf(a);
        const climbSpeed = stats.speed * 0.9;
        const dy = wantY - a.altitude;
        a.altitude += Math.sign(dy) * Math.min(Math.abs(dy), climbSpeed * dt);
        a.altitude = Math.max(minY, a.altitude);

        let desiredPitch = 0;
        if (aim) {
            const flat = hypot(aim.x - a.x, aim.z - a.z) || 1e-6;
            desiredPitch = detAtan2(aim.y - a.altitude, flat);
            desiredPitch = Math.max(-0.9, Math.min(0.9, desiredPitch));
        }
        const pitchRate = (a.unit.type.turnRate ?? DEFAULT_TURN_RATE) * 0.85;
        const dp = desiredPitch - a.flightPitch;
        a.flightPitch += Math.sign(dp) * Math.min(Math.abs(dp), pitchRate * dt);
    }

    /**
     * Ghost pierce combat for {@link UnitType.freeFlight}: fly through the
     * target (no unit collision), chip once per pass, coast behind, then a
     * lockstep-safe random bank before the next dive.
     */
    private stepFreeFlightCombat(
        a: Actor,
        target: Actor | null,
        stats: ResolvedStats,
        d: { speedMult: number; attackMult: number },
        dt: number,
        canAttack: boolean,
    ): void {
        if (!target || !target.alive) {
            // Nothing to dive at: hold station and level out. Flying on along
            // `facing` (the old behaviour) carried an idle flock straight off
            // the board with nothing ever turning it back.
            a.flyPassPhase = 0;
            a.flyPassStruck = false;
            this.updateFreeFlight(a, dt, null);
            return;
        }

        const aimY = this.freeFlightAimY(target);
        // a wall: dive at its nearest stretch, as every attacker goes for it
        const p = this.aimAt(target, a.x, a.z, true);
        const tx = p.x;
        const tz = p.z;
        const tdx = tx - a.x;
        const tdz = tz - a.z;
        const tDist = hypot(tdx, tdz) || 1e-6;
        const touch = this.reachOf(a, target, stats.range);
        const commit = touch + (a.unit.type.meleeLunge ?? 3);

        // --- coast: keep sailing past, then pick a det-random turn ---
        if (a.flyPassPhase === 2) {
            this.updateFreeFlight(a, dt, { x: a.x + a.flyPassHx, y: this.freeFlightCruiseY(a), z: a.z + a.flyPassHz });
            this.flyAlongHeading(a, a.flyPassHx, a.flyPassHz, stats, d, dt);
            if (canAttack) a.cooldown -= dt;
            if (this.elapsed >= a.flyPassUntil) {
                const seed = a.index * 100003 + this.stepIndex * 9176 + Math.floor(this.elapsed * 64);
                const jitter = (detHash01(seed) * 2 - 1) * FLY_PASS_TURN_SPREAD;
                a.flyPassTurnYaw = wrapPi(a.facing + jitter);
                a.flyPassPhase = 3;
            }
            return;
        }

        // --- reorient: bank to the random yaw, then chase again ---
        if (a.flyPassPhase === 3) {
            this.updateFreeFlight(a, dt, null);
            faceToward(a, a.flyPassTurnYaw, dt);
            this.flyAlongFacing(a, stats, d, dt, stats.speed * 0.35 * dt);
            if (canAttack) a.cooldown -= dt;
            if (facingAligned(a, a.flyPassTurnYaw, 0.35)) {
                a.flyPassPhase = 0;
                a.flyPassStruck = false;
            }
            return;
        }

        // --- pass: locked heading through the foe ---
        if (a.flyPassPhase === 1) {
            this.updateFreeFlight(a, dt, { x: tx, y: aimY, z: tz });
            this.flyAlongHeading(a, a.flyPassHx, a.flyPassHz, stats, d, dt);
            // Touch damage once while overlapping the body volume
            if (!a.flyPassStruck && tDist <= touch * 1.15) {
                if (canAttack) a.cooldown -= dt;
                if (canAttack && a.cooldown <= 0) {
                    a.cooldown += stats.attackInterval;
                    const damage = this.hitDamage(a, target, stats.damage, d.attackMult);
                    this.strikeMelee(a, target, damage, tdx, tdz, tDist);
                    a.flyPassStruck = true;
                }
            } else if (canAttack) {
                a.cooldown -= dt;
            }
            // Past the target along the pass heading → coast
            const behind = (a.x - tx) * a.flyPassHx + (a.z - tz) * a.flyPassHz;
            if (
                behind >= FLY_PASS_CLEAR ||
                (a.flyPassStruck && tDist >= FLY_PASS_CLEAR) ||
                this.elapsed >= a.flyPassUntil
            ) {
                a.flyPassPhase = 2;
                a.flyPassUntil = this.elapsed + FLY_PASS_COAST_SEC;
            }
            return;
        }

        // --- chase: point (slowly) at target and commit a pierce ---
        // (a high flyer with a dive reach keeps its height until the foe is that close, then stoops)
        const dive = a.unit.type.diveReach;
        this.updateFreeFlight(a, dt, { x: tx, y: dive !== undefined && tDist > dive ? this.freeFlightCruiseY(a) : aimY, z: tz });
        const aimYaw = detAtan2(-tdx, -tdz);
        const off = Math.abs(deltaAngle(a.facing, aimYaw));
        faceToward(a, aimYaw, dt);
        // A foe inside the tightest circle this flyer can bank (speed / turn
        // rate) would be circled forever, nose never on it — slow to the arc
        // that runs through it instead.
        const fullSpeed = stats.speed * this.moveSpeedFactor(a, d.speedMult);
        const arcSpeed = (tDist * (a.unit.type.turnRate ?? DEFAULT_TURN_RATE)) / (2 * Math.max(detSin(off), 0.05));
        this.flyAlongFacing(a, stats, d, dt, Math.max(fullSpeed * FLY_CHASE_MIN_SPEED, Math.min(fullSpeed, arcSpeed)) * dt);
        if (canAttack) a.cooldown -= dt;
        if (tDist <= commit && facingAligned(a, aimYaw, 0.55)) {
            const flat = hypot(tdx, tdz) || 1e-6;
            a.flyPassHx = tdx / flat;
            a.flyPassHz = tdz / flat;
            a.flyPassStruck = false;
            a.flyPassPhase = 1;
            a.flyPassUntil = this.elapsed + FLY_PASS_MAX_SEC;
        }
    }

    /** Move along current facing (cruise). `cap` 0 = full step speed. */
    private flyAlongFacing(
        a: Actor,
        stats: ResolvedStats,
        d: { speedMult: number },
        dt: number,
        cap: number,
    ): void {
        const speed = stats.speed * this.moveSpeedFactor(a, d.speedMult);
        const move = cap > 0 ? Math.min(speed * dt, cap) : speed * dt;
        a.x += -detSin(a.facing) * move;
        a.z += -detCos(a.facing) * move;
    }

    /** Move along a locked xz heading while easing facing onto it. */
    private flyAlongHeading(
        a: Actor,
        hx: number,
        hz: number,
        stats: ResolvedStats,
        d: { speedMult: number },
        dt: number,
        /** stop short rather than overshoot (route arrival). 0 = no cap. */
        cap = 0,
    ): void {
        const speed = stats.speed * this.moveSpeedFactor(a, d.speedMult);
        const move = cap > 0 ? Math.min(speed * dt, cap) : speed * dt;
        a.x += hx * move;
        a.z += hz * move;
        faceToward(a, detAtan2(-hx, -hz), dt);
    }

    /** XZ disk around the attacker — ground and air, not allies / extras.
     * The locked focus always connects within engagement reach even when the
     * splash disk is smaller (ogre: tight cleave, strong single-target smash). */
    private cleaveStrike(a: Actor, radius: number, damage: number, focus: Actor): void {
        this.hitSeq++;
        const team = actorTeam(a);
        const hits: Actor[] = [];
        for (const t of this.actors) {
            if (!t.alive || t === a) continue;
            if (t.unit.type.extra && !t.unit.type.garrison) continue;
            if (actorTeam(t) === team) continue;
            if (t.unit.type.structure && a.unit.type.wallCrawler) continue; // it climbs stone, it doesn't hit it
            // up in a carrier's basket or on a building: out of a ground swing's reach
            if ((t.ride || t.perched) && a.altitude === 0) continue;
            const reach = radius + a.radius + t.radius;
            if (hypot(t.x - a.x, t.z - a.z) <= reach && !this.wallBlocksMelee(a, t)) hits.push(t);
        }
        // Focus can sit outside a small cleave (lunge / ranged spacing) — still smash them.
        if (
            focus.alive &&
            focus !== a &&
            !(focus.unit.type.extra && !focus.unit.type.garrison) &&
            actorTeam(focus) !== team &&
            !hits.includes(focus) &&
            !this.wallBlocksMelee(a, focus)
        ) {
            const stats = this.statsOf(a);
            const connectAt = (stats.range + a.radius + focus.radius) * 1.35;
            if (hypot(focus.x - a.x, focus.z - a.z) <= connectAt) hits.unshift(focus);
        }
        for (const t of hits) {
            const dx = t.x - a.x;
            const dz = t.z - a.z;
            if (!this.groundSwatConnects(a, t)) continue;
            const dealt = damage * this.damageTakenMult(t) * this.coverMult(t, 'melee', a.x, a.z);
            this.applyDamage(a.unit, t, dealt, { x: dx, z: dz }, 'direct');
            this.applyEmp(a.unit, t);
            this.applyFrostOnHit(a.unit, t);
        }
        const anyGround =
            hits.some((t) => t.altitude === 0) || (focus.alive && focus.altitude === 0);
        if (anyGround) {
            const ground =
                focus.alive && focus.altitude === 0
                    ? focus
                    : (hits.find((t) => t.altitude === 0) ?? focus);
            if (!a.unit.type.freeFlight) this.armMeleeRetreat(a, ground);
        }
        if (a.altitude > 0 && !anyGround) {
            const air =
                focus.alive && focus.altitude > 0
                    ? focus
                    : (hits.find((t) => t.altitude > 0) ?? focus);
            a.stompAt = this.elapsed;
            a.stompAir = true;
            a.stompVictim = air;
            a.stompTx = air.x;
            a.stompTz = air.z;
            a.stompTy = air.footY + air.unit.type.meshScale * 0.55;
            const adx = air.x - a.x;
            const adz = air.z - a.z;
            const ad = hypot(adx, adz) || 1;
            this.events.push({
                kind: 'impact',
                x: air.x,
                y: a.stompTy,
                z: air.z,
                blood: bloodColorOf(air.unit.type),
                flesh: resolveDeathWear(air.unit.type) === 'blood',
                masonry: !!air.unit.type.structure,
                unitTypeId: air.unit.type.structure ? undefined : air.unit.type.id,
                dx: adx / ad,
                dy: 0,
                dz: adz / ad,
                melee: true,
                attackerTypeId: a.unit.type.id,
            });
            return;
        }
        // A heavy slammer (cleaveShake) shows the blow where it lands — on the focus, at
        // most the disk's reach away — not under its own body; the disk itself stays centred
        // on the attacker. Visual only.
        const slam = a.unit.type.cleaveShake ?? 0;
        let bx = a.x;
        let bz = a.z;
        if (slam > 0 && a.altitude === 0 && focus.alive) {
            const fx = focus.x - a.x;
            const fz = focus.z - a.z;
            const fd = hypot(fx, fz);
            const k = fd > 1e-6 ? Math.min(fd, radius + a.radius) / fd : 0;
            bx += fx * k;
            bz += fz * k;
        }
        this.events.push({
            kind: 'explosion',
            x: bx,
            y: simGroundHeightAt(bx, bz),
            z: bz,
            radius,
            heavy: true,
            shake: slam,
            shockRing: slam > 0 && a.altitude === 0,
            scar: a.unit.type.cleaveScar !== false,
            unitTypeId: a.unit.type.id,
        });
        if (a.altitude > 0) {
            a.stompAt = this.elapsed;
            a.stompAir = false;
            a.stompVictim = undefined;
        }
        this.applyFireAt(a.x, a.z, radius, this.fireProfileOf(a.unit));
    }

    /** burn DoT + standing in ground fire (both friendly-fire) */
    private stepHazards(dt: number): void {
        // a step's burn and acid: one hit per pack
        this.hitSeq++;
        this.hazards.tickFire(this.elapsed);
        this.hazards.tickFrost(this.elapsed);
        this.hazards.tickAcid(this.elapsed);
        this.freezeWaterUnderFrost();
        this.meltIce();
        // no fire on open water (it melted the ice first, above)
        const water = this.water;
        if (water && water.rects.length > 0 && this.hazards.anyFire(this.elapsed)) {
            this.hazards.quench(this.elapsed, (x, z) => {
                const i = waterTileAt(water, x, z);
                return i >= 0 && water.deep[i]! > 0;
            });
        }
        // burning cells never leave oil behind when the flames go out
        this.hazards.consumeOilUnderFire(this.elapsed);
        this.hazards.igniteOilTouchingFire(this.elapsed);
        const shields = livingShieldDisks(this.actors.map((u) => u.unit));
        for (const a of this.actors) {
            if (!a.alive) continue;

            const underWard = insideAnyShield(a.x, a.z, shields);

            const building = !!a.unit.type.structure;
            // acid: toxic column at xz — ground and air both corrode (unlike fire/burn).
            // Living wards protect units standing under them (spell / hazard carve).
            // A building: anywhere on its footprint, at a gentler rate
            if (!underWard && !this.runeWard(a, 'earth') && (building ? this.footprintSome(a, (x, z) => this.hazards.hasAcidAt(x, z)) : this.hazards.hasAcidAt(a.x, a.z))) {
                const pct = building ? STRUCTURE_ACID_DPS_PERCENT : ACID_DPS_PERCENT;
                const dealt = ((a.maxHp * pct) / 100) * dt * this.damageTakenMult(a) * this.elementTakenOf(a, 'acid');
                this.acidKill = true;
                this.applyBurnDamage(a, dealt);
                this.acidKill = false;
                a.corrodedUntil = this.elapsed + CORRODE_LINGER_SECONDS;
            }

            if (a.altitude > 0) {
                // air: clear any burn that somehow stuck (e.g. landed then took off)
                continue;
            }
            if (a.unit.type.extra) continue;
            // in water deeper than half its height: it falls in and goes under
            // in water deeper than half its height: it drowns at once (the body sinks and floats up)
            if (this.waterStepUnder(a) > this.wadeStepOf(a)) {
                a.drownFrom = this.elapsed;
                this.drowningKill = true;
                // no blow to fall away from: each body its own way (fixed per unit, not random)
                const turn = (((a.unit.id * 2654435761 + a.index * 40503) >>> 0) % 6283) / 1000;
                this.kill(a, null, a.hp, { x: detCos(turn), z: detSin(turn) });
                this.drowningKill = false;
                continue;
            }
            if (underWard) {
                // wards quench standing fire / burn DoT while covered
                a.burnUntil = 0;
                a.burnDps = 0;
                continue;
            }

            // standing in fire refreshes burn from cell intensity (a building: the hottest spot on
            // or against its footprint)
            const cellDps = this.runeWard(a, 'fire') ? 0 : building ? this.footprintMax(a, (x, z) => this.hazards.fireDpsAt(x, z, this.elapsed)) : this.hazards.fireDpsAt(a.x, a.z, this.elapsed);
            if (cellDps > 0) {
                // ramp-up: the fire's burn starts at FIRE_RAMP_MIN of its strength and reaches
                // full strength after FIRE_RAMP_SECONDS in it
                a.fireExposure = Math.min(FIRE_RAMP_SECONDS, a.fireExposure + dt);
                const ramp = Math.max(FIRE_RAMP_MIN, a.fireExposure / FIRE_RAMP_SECONDS);
                const aff = a.unit.type.burn;
                const taken = aff?.takenMult ?? 1;
                if (taken > 0) {
                    this.thaw(a);
                    applyBurnStatus(a, this.elapsed, cellDps * taken * ramp, 0.4);
                }
            } else {
                a.fireExposure = Math.max(0, a.fireExposure - dt);
            }

            if (a.burnUntil > this.elapsed + 1e-9 && a.burnDps > 0) {
                const dealt = a.burnDps * dt * this.damageTakenMult(a);
                // attribute burn kills to nobody's pack XP cleanly — use a
                // synthetic path: damage without a killer pack for XP purposes
                this.applyBurnDamage(a, dealt);
            } else {
                a.burnUntil = 0;
                a.burnDps = 0;
            }
        }
    }

    /** where a shot at this actor aims, in height (render use: a turret's pitch) */
    /**
     * Torso height for gore / swing effects: meshScale × `k` over its feet — but for the big ones
     * never above 60 % of what is drawn (at least 3), since a model normalized small and scaled
     * up (the oliphant's 16.24) would put it far over its back. Small units are unchanged.
     */
    private bodyY(a: Actor, k: number): number {
        const t = a.unit.type;
        const drawn = getUnitVisualHeight(t.modelId ?? t.id) * a.unit.visualMeshScale();
        return a.footY + Math.min(t.meshScale * k, Math.max(3, drawn * 0.6));
    }

    private aimHeightOf(t: Actor): number {
        const h = getUnitVisualHeight(t.unit.type.modelId ?? t.unit.type.id) * t.unit.visualHeightScale();
        return (t.altitude > 0 ? t.altitude : t.footY) + h * 0.4;
    }

    /**
     * Render-only: tilt a pitching turret (the ballista's cradle) at what it shoots — the straight
     * line to its target plus the lob of its last shot — easing there; level again with no target
     */
    private pitchTurret(a: Actor, spec: { rest: number; min: number; max: number }): void {
        const aim = a.shotAim;
        const t = aim?.target.alive ? aim.target : a.cachedEnemy?.alive ? a.cachedEnemy : null;
        let want = 0;
        if (t) {
            const muzzle = a.footY + (aim?.muzzleUp ?? 0);
            const d = Math.hypot(t.rx - a.rx, t.rz - a.rz);
            want = Math.atan2(this.aimHeightOf(t) - muzzle, Math.max(1, d)) + (aim && aim.target === t ? aim.lob : 0) - spec.rest;
            want = Math.min(spec.max, Math.max(spec.min, want));
        }
        const now = this.renderElapsed;
        const dt = Math.min(0.1, Math.max(0, now - (a.shownPitchAt ?? now)));
        a.shownPitchAt = now;
        const cur = a.shownPitch ?? 0;
        const step = 1.2 * dt;
        a.shownPitch = cur + Math.max(-step, Math.min(step, want - cur));
        setInstancedSkinTurretPitch(a.mesh, a.shownPitch);
    }

    /** a building's footprint, sampled: its middle and eight spots round its edge */
    private footprintMax(a: Actor, at: (x: number, z: number) => number): number {
        let best = at(a.x, a.z);
        const r = a.radius;
        for (let k = 0; k < 8; k++) {
            const ang = (k * Math.PI) / 4;
            best = Math.max(best, at(a.x + r * detCos(ang), a.z + r * detSin(ang)));
        }
        return best;
    }

    private footprintSome(a: Actor, at: (x: number, z: number) => boolean): boolean {
        return this.footprintMax(a, (x, z) => (at(x, z) ? 1 : 0)) > 0;
    }

    /** Passive HP regen from regen talents (friendly, non-structure). */
    private stepRegen(dt: number): void {
        for (const a of this.actors) {
            if (!a.alive || a.unit.type.structure) continue;
            if (this.isSpawning(a)) continue;
            let rate = 0;
            for (const tech of this.techProfiles(a)) {
                if (!tech.regen) continue;
                if (tech.regen.hpPerSecond) rate += tech.regen.hpPerSecond;
                if (tech.regen.maxHpFractionPerSecond) {
                    rate += a.maxHp * tech.regen.maxHpFractionPerSecond;
                }
            }
            if (rate <= 0) continue;
            a.hp = Math.min(a.maxHp, a.hp + rate * dt);
        }
    }

    /**
     * Heal-pulse talents (TechDef.healPulse): every so often a caster mends every living ally
     * around it (itself too, structures not). The first blessing comes one interval into the fight.
     */
    private stepHealPulse(): void {
        for (const a of this.actors) {
            if (!a.alive || a.unit.type.structure || this.isSpawning(a)) continue;
            let pulse: { every: number; hp: number; radius: number } | undefined;
            for (const tech of this.techProfiles(a)) if (tech.healPulse) pulse = tech.healPulse;
            if (!pulse) continue;
            if (a.healNextAt === undefined) a.healNextAt = this.elapsed + pulse.every;
            if (this.elapsed < a.healNextAt - 1e-9) continue;
            // frozen: the prayer waits until it thaws
            if (this.isFrozen(a)) continue;
            a.healNextAt += pulse.every;
            a.healCastAt = this.elapsed;
            const team = actorTeam(a);
            const r2 = pulse.radius * pulse.radius;
            this.events.push({ kind: 'healPulse', x: a.x, y: a.footY, z: a.z, radius: pulse.radius });
            for (const b of this.actors) {
                if (!b.alive || b.unit.type.structure || actorTeam(b) !== team) continue;
                const dx = b.x - a.x;
                const dz = b.z - a.z;
                if (dx * dx + dz * dz > r2) continue;
                if (b.hp < b.maxHp) b.hp = Math.min(b.maxHp, b.hp + pulse.hp);
                // every ally it reached flickers, wounded or not (render only)
                const h = getUnitVisualHeight(b.unit.type.modelId ?? b.unit.type.id) * b.unit.visualHeightScale();
                this.events.push({ kind: 'heal', x: b.x, y: b.footY + b.altitude + h * 0.5, z: b.z, size: Math.max(1.5, h * 1.3) });
            }
        }
    }

    /** DoT / environmental damage: no pack XP attribution */
    private applyBurnDamage(
        target: Actor,
        amount: number,
        knockDir?: { x: number; z: number },
    ): void {
        if (amount <= 0 || !target.alive) return;
        this.noteTaken(target, amount, Math.min(amount, Math.max(0, target.hp)));
        target.hp -= amount;
        target.hurtTimer = HURT_BAR_SECONDS;
        if (target.spawnUntil > this.elapsed + 1e-9) target.spawnDamaged = true;
        if (target.hp <= 0) {
            this.burningKill = true;
            this.kill(target, null, amount, knockDir);
            this.burningKill = false;
        }
    }

    /**
     * Shared blast shove (render-only): stones, ballista splash, meteor, hammer.
     * Alive units get a decaying mesh kick; wrecks get drift / slide.
     */
    private applyBlastImpulse(
        x: number,
        z: number,
        radius: number,
        strength: number,
        shotDir?: { x: number; z: number },
    ): void {
        if (strength <= 0 || radius <= 0) return;
        const r = Math.max(0.5, radius);
        const shields = livingShieldDisks(this.actors.map((a) => a.unit));
        for (const a of this.actors) {
            if (a.unit.type.structure || a.unit.type.extra) continue;
            if (insideAnyShield(a.x, a.z, shields)) continue;
            const dist = hypot(a.x - x, a.z - z);
            const reach = r + a.radius;
            if (dist > reach) continue;
            const t = 1 - dist / reach;
            const power = strength * t * t;
            let nx: number;
            let nz: number;
            if (shotDir && hypot(shotDir.x, shotDir.z) > 1e-6) {
                const len = hypot(shotDir.x, shotDir.z);
                const sx = shotDir.x / len;
                const sz = shotDir.z / len;
                const rx = dist > 1e-6 ? (a.x - x) / dist : sx;
                const rz = dist > 1e-6 ? (a.z - z) / dist : sz;
                nx = sx * 0.65 + rx * 0.35;
                nz = sz * 0.65 + rz * 0.35;
                const nlen = hypot(nx, nz) || 1;
                nx /= nlen;
                nz /= nlen;
            } else if (dist > 1e-6) {
                nx = (a.x - x) / dist;
                nz = (a.z - z) / dist;
            } else {
                nx = 0;
                nz = 1;
            }
            if (a.alive) {
                a.impulseX = (a.impulseX ?? 0) + nx * power;
                a.impulseZ = (a.impulseZ ?? 0) + nz * power;
            } else {
                this.nudgeWreck(a, nx * power, nz * power);
            }
        }
    }

    /**
     * A blast catches a wreck still tumbling through the air (bumps its fall
     * drift). Render-only. A corpse on the ground no longer slides: blast after
     * blast kept whole fields of them drifting, and lying still lets the visual
     * pass skip them altogether (see corpseFitted in syncBattleVisuals).
     */
    private nudgeWreck(a: Actor, dx: number, dz: number): void {
        const fall = a.mesh.userData.deathFall as DeathFallState | undefined;
        if (!fall) return;
        fall.driftX += dx * 2.2;
        fall.driftZ += dz * 2.2;
    }

    private emitStuckBolt(
        style: Projectile['style'],
        x: number,
        y: number,
        z: number,
        sx: number,
        sy: number,
        sz: number,
        attach?: Actor,
        scale?: Projectile['scale'],
    ): void {
        if (style !== 'arrow' && style !== 'largeArrow') return;
        const slen = Math.sqrt(sx * sx + sy * sy + sz * sz) || 1;
        this.events.push({
            kind: 'stuckBolt',
            x,
            y,
            z,
            dx: sx / slen,
            dy: sy / slen,
            dz: sz / slen,
            style,
            scale,
            attachIndex: attach?.index,
        });
    }

    /**
     * March a ballista/arrow ray down onto the lawn for a world-fixed stake.
     * Keeps shot direction so the shaft still reads the lob angle.
     */
    private groundPlantAlongRay(
        x: number,
        y: number,
        z: number,
        sx: number,
        sy: number,
        sz: number,
    ): { x: number; y: number; z: number; sx: number; sy: number; sz: number } {
        const slen = Math.sqrt(sx * sx + sy * sy + sz * sz) || 1;
        let dx = sx / slen;
        let dy = sy / slen;
        let dz = sz / slen;
        let px = x;
        let py = y;
        let pz = z;
        // Flat / rising shots: drop from impact xz so the stake still reads
        if (dy > -0.08) {
            dy = Math.min(dy, -0.35);
            const n = Math.sqrt(dx * dx + dy * dy + dz * dz) || 1;
            dx /= n;
            dy /= n;
            dz /= n;
        }
        for (let i = 0; i < 14; i++) {
            const g = simGroundHeightAt(px, pz);
            if (py <= g + 0.12) {
                return { x: px, y: g + 0.08, z: pz, sx: dx, sy: dy, sz: dz };
            }
            const drop = py - g;
            const step = Math.min(4, Math.max(0.2, drop / Math.max(0.08, -dy)));
            px += dx * step;
            py += dy * step;
            pz += dz * step;
        }
        const g = simGroundHeightAt(px, pz);
        return { x: px, y: g + 0.08, z: pz, sx: dx, sy: dy, sz: dz };
    }

    /**
     * Stuck bolt for an impact.
     * Ballista: stakes masonry (structures, like ground), rides a big body
     * ({@link BALLISTA_STICK_MIN_RADIUS} — the renderer seats it in the torso, never a
     * leg), else the lawn: a giant bolt in a goblin would look wrong.
     * Archer: sticks to whatever was hit.
     */
    private emitStuckAtImpact(
        style: Projectile['style'],
        x: number,
        y: number,
        z: number,
        sx: number,
        sy: number,
        sz: number,
        hit?: Actor,
        scale?: Projectile['scale'],
    ): void {
        if (style === 'largeArrow') {
            if (hit?.unit.type.structure || (hit && hit.unit.type.collisionRadius >= BALLISTA_STICK_MIN_RADIUS)) {
                this.emitStuckBolt(style, x, y, z, sx, sy, sz, hit, scale);
                return;
            }
            const plant = this.groundPlantAlongRay(x, y, z, sx, sy, sz);
            this.emitStuckBolt(style, plant.x, plant.y, plant.z, plant.sx, plant.sy, plant.sz, undefined, scale);
            return;
        }
        this.emitStuckBolt(style, x, y, z, sx, sy, sz, hit, scale);
    }

    /**
     * A unit that arrives mid-battle (a summon rising, a brood released) faces the
     * foe it will go for now. Its facing was set long before — at battle start,
     * often toward a nearby wall — and with that it walked off backwards while it
     * slowly turned round.
     */
    private faceFoeOnArrival(a: Actor): void {
        const foe = this.closestEnemy(a, true);
        if (!foe) return;
        a.facing = detAtan2(-(foe.x - a.x), -(foe.z - a.z));
        a.prevFacing = a.facing;
        a.mesh.rotation.y = a.facing;
    }

    /** dormant summons materialize one by one at their appearAt time */
    private stepSummonAppearances(): void {
        for (const a of this.actors) {
            if (a.appeared || a.appearAt <= 0 || this.elapsed < a.appearAt) continue;
            a.appeared = true;
            a.alive = true;
            a.mesh.visible = true;
            this.faceFoeOnArrival(a);
            this.events.push({
                kind: 'summon',
                x: a.x,
                y: a.altitude > 0 ? a.altitude : simGroundHeightAt(a.x, a.z),
                z: a.z,
                flying: a.altitude > 0,
                unitTypeId: a.unit.type.id,
            });
        }
    }

    /** wire parents to pre-placed production children per produce-tech lane */
    private initProductionState(): void {
        const parentById = new Map<number, Unit>();
        for (const a of this.actors) {
            if (a.unit.productionHeld) continue;
            parentById.set(a.unit.id, a.unit);
        }
        const lanesByParent = new Map<
            Unit,
            Map<string, Unit[]>
        >();
        const seen = new Set<Unit>();
        for (const a of this.actors) {
            const u = a.unit;
            if (!u.productionHeld || u.productionParentId == null || !u.productionTechId) continue;
            if (seen.has(u)) continue;
            seen.add(u);
            const parent = parentById.get(u.productionParentId);
            if (!parent) continue;
            let byTech = lanesByParent.get(parent);
            if (!byTech) {
                byTech = new Map();
                lanesByParent.set(parent, byTech);
            }
            let list = byTech.get(u.productionTechId);
            if (!list) {
                list = [];
                byTech.set(u.productionTechId, list);
            }
            list.push(u);
        }
        for (const [parent, byTech] of lanesByParent) {
            const owned = ownedProduceTechs(parent.type, parent.seat, this.config.hasTech, this.config.types);
            const lanes: {
                techId: string;
                interval: number;
                max: number;
                spec: TechProduce;
                cycleLen: number;
                nextAt: number;
                released: number;
                children: Unit[];
            }[] = [];
            for (const { tech, produce } of owned) {
                const children = (byTech.get(tech.id) ?? []).sort((a, b) => a.id - b.id);
                const delay = produce.delay ?? produce.interval;
                lanes.push({
                    techId: tech.id,
                    interval: produce.interval,
                    max: produce.max,
                    spec: produce,
                    cycleLen: delay,
                    nextAt: BATTLE_START_FREEZE + delay,
                    released: 0,
                    children,
                });
            }
            this.productionLanes.set(parent, lanes);
        }
        // parents that own produce techs but got no children still track (noop)
        for (const a of this.actors) {
            if (a.unit.productionHeld || this.productionLanes.has(a.unit)) continue;
            const owned = ownedProduceTechs(a.unit.type, a.unit.seat, this.config.hasTech, this.config.types);
            if (owned.length === 0) continue;
            this.productionLanes.set(
                a.unit,
                owned.map(({ tech, produce }) => {
                    const delay = produce.delay ?? produce.interval;
                    return {
                        techId: tech.id,
                        interval: produce.interval,
                        max: produce.max,
                        spec: produce,
                        cycleLen: delay,
                        nextAt: BATTLE_START_FREEZE + delay,
                        released: 0,
                        children: [],
                    };
                }),
            );
        }
    }

    /** Cache on-kill spawn specs per pack (innate + researched). */
    private initOnKillState(): void {
        const seen = new Set<Unit>();
        for (const a of this.actors) {
            const u = a.unit;
            if (seen.has(u) || u.productionHeld) continue;
            seen.add(u);
            this.cacheOnKillFor(u);
        }
    }

    private cacheCleaveFor(unit: Unit): void {
        const owned = ownedCleaveTechs(unit.type, unit.seat, this.config.hasTech, this.config.types);
        const fromType = unit.type.cleave?.radius ?? 0;
        const fromTech = owned.length === 0 ? 0 : Math.max(...owned.map(({ cleave }) => cleave.radius));
        const radius = Math.max(fromType, fromTech);
        if (radius > 0) this.cleaveRadiusByUnit.set(unit, radius);
    }

    /** Cleave disk for this body — hex drops researched cleave (keeps type innate). */
    private cleaveRadiusOf(a: Actor): number {
        if (this.isEmpd(a)) return a.unit.type.cleave?.radius ?? 0;
        return this.cleaveRadiusByUnit.get(a.unit) ?? 0;
    }

    /** Cache cleave radii per pack (innate + researched). */
    private initCleaveState(): void {
        const seen = new Set<Unit>();
        for (const a of this.actors) {
            const u = a.unit;
            if (seen.has(u) || u.productionHeld) continue;
            seen.add(u);
            this.cacheCleaveFor(u);
        }
    }

    private cacheOnKillFor(unit: Unit): void {
        const owned = ownedOnKillTechs(unit.type, unit.seat, this.config.hasTech, this.config.types);
        if (owned.length === 0) return;
        this.onKillByUnit.set(
            unit,
            owned.map(({ onKill }) => ({ typeId: onKill.typeId })),
        );
    }

    /**
     * Raise on-kill children queued during {@link kill}. Runs after combat so
     * we never mutate `actors` while a step is iterating it.
     */
    private flushOnKillSpawns(): void {
        const spawn = this.config.spawnOnKill;
        if (!spawn || this.pendingOnKillSpawns.length === 0) {
            this.pendingOnKillSpawns.length = 0;
            return;
        }
        const queued = this.pendingOnKillSpawns.splice(0);
        for (const q of queued) {
            const child = spawn(q.parent, q.typeId, q.x, q.z);
            if (!child) continue;
            const first = this.actors.length;
            this.adoptOnKillChild(child, q.parent, q.x, q.z, q.level);
            if (q.burst) for (let i = first; i < this.actors.length; i++) this.actors[i]!.burst = { ...q.burst, prevY: q.burst.y };
        }
    }

    /**
     * A dying body's onDeath spawn ({@link SpawnSpec}): `count` packs beside it, or — `burst` —
     * flung out of it. Raised after combat (flushOnKillSpawns), like on-kill children.
     */
    private queueDeathSpawn(body: Actor, spec: SpawnSpec): void {
        const count = Math.max(0, Math.round(spec.count ?? 1));
        const level = spawnLevel(spec, body.unit.level);
        for (let i = 0; i < count; i++) {
            if (spec.burst) {
                const fling = this.burstFrom(body, body.unit.id * 977 + body.index, i);
                this.pendingOnKillSpawns.push({ parent: body.unit, typeId: spec.typeId, x: fling.x, z: fling.z, level, burst: fling.burst });
            } else {
                const n = this.onKillSpawnSeq++;
                const ang = n * 2.399963229728653;
                const r = body.radius + 0.6 + (i % 4) * 0.5;
                this.pendingOnKillSpawns.push({ parent: body.unit, typeId: spec.typeId, x: body.x + detCos(ang) * r, z: body.z + detSin(ang) * r, level });
            }
        }
    }

    /**
     * Where a pack flung out of `body` starts — inside it, anywhere in its width and the middle
     * of its height — and its flight, out and away from its middle (see Actor.burst). The `i`-th
     * of a burst seeded by `key`: the same on every peer.
     */
    private burstFrom(body: Actor, key: number, i: number): { x: number; z: number; burst: { vx: number; vz: number; vy: number; y: number } } {
        const width = body.unit.type.collisionRadius * 0.8;
        const height = Math.max(1, body.unit.type.height ?? 2);
        let seed = (Math.imul(key, 2654435761) + Math.imul(i + 1, 0x85ebca6b)) >>> 0;
        const rand = () => {
            seed = (Math.imul(seed ^ (seed >>> 15), 0x2c1b3c6d) + 0x9e3779b9) >>> 0;
            return seed / 4294967296;
        };
        const ang = i * 2.399963229728653 + rand() * 0.5;
        const r = width * Math.sqrt(rand());
        const out = DEATH_BURST_SPEED[0] + rand() * (DEATH_BURST_SPEED[1] - DEATH_BURST_SPEED[0]);
        return {
            x: body.x + detCos(ang) * r,
            z: body.z + detSin(ang) * r,
            burst: {
                vx: detCos(ang) * out,
                vz: detSin(ang) * out,
                vy: DEATH_BURST_LIFT[0] + rand() * (DEATH_BURST_LIFT[1] - DEATH_BURST_LIFT[0]),
                y: height * (0.3 + rand() * 0.4),
            },
        };
    }

    /** one step of a flung brood's flight (Actor.burst); it lands when it reaches the ground */
    private stepBurst(a: Actor, dt: number): void {
        const b = a.burst!;
        b.prevY = b.y;
        a.x += b.vx * dt;
        a.z += b.vz * dt;
        b.vy -= DEATH_BURST_GRAVITY * dt;
        b.y += b.vy * dt;
        if (b.y <= 0) a.burst = undefined;
    }

    /**
     * A mid-battle spawn's first facing: toward the nearest living foe on the
     * ground or in the air, by sim positions only (deterministic on every peer);
     * none left → toward the far side, like a fresh pack.
     */
    private spawnYaw(team: BattleTeam, x: number, z: number): number {
        let best: Actor | null = null;
        let bestD = Infinity;
        for (const f of this.actors) {
            if (!f.alive || actorTeam(f) === team || f.unit.type.extra) continue;
            const d = (f.x - x) ** 2 + (f.z - z) ** 2;
            if (d < bestD) {
                bestD = d;
                best = f;
            }
        }
        if (best) return detAtan2(-(best.x - x), -(best.z - z));
        return z >= 0 ? 0 : Math.PI;
    }

    /** Wire a mid-battle pack into the sim as living actors (summon VFX). */
    private adoptOnKillChild(child: Unit, parent: Unit, x: number, z: number, level = parent.level): void {
        if (child.level !== level) {
            child.level = level;
            child.applyLevelLook(child.level);
        }
        child.world.set(x, 0, z);
        child.view.position.set(x, child.world.y, z);
        const stats = this.config.statsOf(child);
        this.resolved.set(child, stats);
        const levelMult = this.levelMult(child);
        const maxHp = stats.hp * levelMult;
        const shieldMax = hasShieldHp(child, this.config.hasTech, this.config.types) ? maxHp : 0;
        const alt = child.pinnedY ?? effectiveFlying(child.type, child.seat, this.config.hasTech, this.config.types);
        let nth = 0;
        const firstActorIdx = this.actors.length;
        for (const m of child.members) {
            const ax = x + m.home.x;
            const az = z + m.home.z;
            // its first facing from the sim alone: spawnAtWorld turned the mesh toward
            // the enemy as this client sees him (render positions, its own fog intel) —
            // a yaw that differs between peers and ended up in the state hash
            const yaw = this.spawnYaw(child.team, ax, az);
            m.mesh.rotation.y = yaw;
            const actor: Actor = newActor({
                unit: child,
                mesh: m.mesh,
                x: ax,
                z: az,
                maxHp,
                shieldMax,
                cooldown: (nth % 5) * (stats.attackInterval / 5),
                index: this.actors.length,
                altitude: alt,
                facing: yaw,
            });
            actor.footY = this.feetY(actor);
            this.actors.push(actor);
            this.addMember(actor);
            m.mesh.visible = true;
            this.events.push({
                kind: 'summon',
                x: ax,
                y: actor.altitude > 0 ? actor.altitude : simGroundHeightAt(ax, az),
                z: az,
                flying: actor.altitude > 0,
                unitTypeId: child.type.id,
            });
            nth++;
        }
        // Abilities apply as soon as the pack exists: a unit raised mid-battle
        // next to a golden ballista picks the aura up, same as one finishing a
        // flank spawn. (Spawn clones are never ballistas today, but grant too
        // if one ever is, so the rule stays symmetric.)
        if (this.goldenAuraApplied) {
            for (let i = firstActorIdx; i < this.actors.length; i++) {
                const na = this.actors[i]!;
                this.applyGoldenAura(na);
                if (na.unit.type.aura) {
                    this.applyGoldenAura(undefined, na);
                }
            }
        }
        this.cacheOnKillFor(child);
        this.cacheCleaveFor(child);
    }

    /**
     * HUD: progress through the current produce cycle for a pack's tech.
     * `progress` is 0..1 toward the next spawn (1 = done / about to fire).
     */
    productionProgress(
        unit: Unit,
        techId: string,
    ): {
        progress: number;
        released: number;
        max: number;
        done: boolean;
    } | null {
        const lanes = this.productionLanes.get(unit);
        const lane = lanes?.find((l) => l.techId === techId);
        if (!lane) return null;
        if (lane.released >= lane.max) {
            return { progress: 1, released: lane.released, max: lane.max, done: true };
        }
        const remaining = Math.max(0, lane.nextAt - this.elapsed);
        const cycle = Math.max(1e-6, lane.cycleLen);
        const progress = Math.min(1, Math.max(0, 1 - remaining / cycle));
        return {
            progress: Math.round(progress * 100) / 100,
            released: lane.released,
            max: lane.max,
            done: false,
        };
    }

    /**
     * Produce-tech releases: while a parent pack is alive, release one held
     * child per owned produce lane every `interval` (up to `max`), relocated
     * to the parent's current spot. Offspring already carry parent level.
     */
    private stepProductionReleases(): void {
        for (const [parent, lanes] of this.productionLanes) {
            // one scan: the parent must be alive AND done spawning — a parent
            // still riding in on the flank produces nothing yet
            let parentReady = false;
            for (const a of this.actors) {
                if (a.unit !== parent || !a.alive) continue;
                if (this.isSpawning(a)) {
                    parentReady = false;
                    break;
                }
                parentReady = true;
            }
            if (!parentReady) continue;
            for (const lane of lanes) {
                if (lane.released >= lane.max) continue;
                if (this.elapsed < lane.nextAt) continue;
                // `count` at once, as many as are left
                const batch = Math.max(1, Math.round(lane.spec.count ?? 1));
                for (let k = 0; k < batch && lane.released < lane.max; k++) {
                    const child = lane.children[lane.released];
                    lane.released++;
                    if (!child || !child.productionHeld) continue;
                    // keep level in sync if parent somehow changed
                    const level = spawnLevel(lane.spec, parent.level);
                    if (child.level !== level) {
                        child.level = level;
                        child.applyLevelLook(child.level);
                    }
                    this.releaseProductionChild(parent, child, !!lane.spec.burst);
                }
                lane.cycleLen = lane.interval;
                lane.nextAt += lane.interval;
            }
        }
    }

    private releaseProductionChild(parent: Unit, child: Unit, burst = false): void {
        const parentActor = this.actors.find((a) => a.unit === parent && a.alive);
        if (!parentActor) return;
        const ang = (((child.id * 2654435761) >>> 0) * (Math.PI * 2)) / 4294967296;
        const radius = 3.2 + (child.id % 5) * 0.55;
        // flung out of its body (SpawnSpec.burst), or set down beside it
        const fling = burst ? this.burstFrom(parentActor, child.id, 0) : null;
        const cx = fling ? fling.x : parentActor.x + detCos(ang) * radius;
        const cz = fling ? fling.z : parentActor.z + detSin(ang) * radius;
        child.productionHeld = false;
        child.marchIn = parent.marchIn;
        child.world.set(cx, 0, cz);
        // view is the scene root — syncMeshes only offsets member meshes from
        // unit.world, so without this the brood pops at the deploy park spot
        child.view.position.set(cx, child.world.y, cz);
        const levelMult = this.levelMult(child);
        const stats = this.resolved.get(child);
        for (const a of this.actors) {
            if (a.unit !== child) continue;
            a.x = cx;
            a.z = cz;
            a.prevX = cx;
            a.prevZ = cz;
            a.rx = cx;
            a.rz = cz;
            // refresh HP for inherited level (stats snapshotted at battle start)
            if (stats) {
                a.maxHp = stats.hp * levelMult;
                a.hp = a.maxHp;
                // shield tracks max HP; a shieldless pack stays at 0
                if (a.shieldMaxHp > 0) {
                    a.shieldMaxHp = a.maxHp;
                    a.shieldHp = a.maxHp;
                }
            }
            a.appeared = true;
            a.alive = true;
            a.mesh.visible = true;
            if (fling) a.burst = { ...fling.burst, prevY: fling.burst.y };
            this.faceFoeOnArrival(a);
            a.footY = this.feetY(a);
            this.events.push({
                kind: 'summon',
                x: a.x,
                y: a.altitude > 0 ? a.altitude : simGroundHeightAt(a.x, a.z),
                z: a.z,
                flying: a.altitude > 0,
                unitTypeId: a.unit.type.id,
            });
        }
    }

    /**
     * A shot's acid by its runes (UnitType.breath: the catapult's Earth rune — the dragon's breath
     * corrodes in stepFlames): corrodes what it hits, like the breath (the horde is spared).
     */
    private applyBreathAcid(source: Unit, hit: Actor): void {
        if (!source.type.breath || source.type.flame) return;
        const acid = this.breathOf(source)?.acid;
        if (!acid || actorTeam(hit) === 'horde' || this.runeWard(hit, 'earth')) return;
        hit.corrodedUntil = Math.max(hit.corrodedUntil, this.elapsed + acid.corrodeSeconds * this.elementTakenOf(hit, 'acid'));
    }

    /**
     * Where a shot carrying frost or acid by its runes comes down (UnitType.breath, not a
     * flamethrower's: its stream lays them in stepFlames): frost or an acid pool on the ground there,
     * as the dragon's breath leaves them. (Fire lands through applyFireAt, as every fire does.)
     */
    private breathGroundAt(source: Unit, x: number, z: number, shotDir?: { x: number; z: number }, frostToo = true): void {
        if (!source.type.breath || source.type.flame) return;
        const b = this.breathOf(source);
        // UnitType.groundSplash: splashed on along the shot, like pitch
        const splash = source.type.groundSplash && shotDir && hypot(shotDir.x, shotDir.z) > 1e-6 ? shotDir : undefined;
        // ResolvedStats.groundSizeMult: grapeshot's pebbles leave less each
        const gs = this.resolved.get(source)?.groundSizeMult ?? 1;
        if (frostToo && b?.frost?.ground) this.frostGroundAt(x, z, b.frost.ground.radius * gs, b.frost.ground.seconds, splash);
        const acidR = (b?.acid?.groundRadius ?? 0) * gs;
        if (acidR > 0) {
            const shields = livingShieldDisks(this.actors.map((u) => u.unit));
            const secs = b?.acid?.groundSeconds;
            this.hazards.stampAcid(x, z, acidR, this.config.oilExpiresRound ?? 9999, shields, splash, secs ? this.elapsed + secs : undefined);
        }
    }

    /** acid debuff from Webweaver / Spinne hits — player armies only */
    private applyCorrodeOnHit(source: Unit, hit: Actor): void {
        const spec = source.type.corrodeOnHit;
        if (!spec) return;
        if (actorTeam(hit) === 'horde' || this.runeWard(hit, 'earth')) return;
        hit.corrodedUntil = Math.max(hit.corrodedUntil, this.elapsed + spec.seconds * this.elementTakenOf(hit, 'acid'));
    }

    /** advances every scheduled spell effect whose time has come: one-shot
     *  strikes/ignites (exactly once each), plus zone ticks */
    private stepSpellStrikes(): void {
        for (const s of this.strikes) {
            if (
                s.fx === 'meteor' &&
                !s.fallAnnounced &&
                this.elapsed >= s.at - METEOR_GREAT_FALL_SEC
            ) {
                s.fallAnnounced = true;
                this.events.push({ kind: 'spellMeteorGreat', x: s.x, z: s.z });
            }
            if (s.fired || this.elapsed < s.at) continue;
            s.fired = true;
            this.resolveStrike(s);
        }
        for (const z of this.zones) {
            // fixed-step ticks: identical on both peers regardless of frame rate
            while (z.nextAt <= this.elapsed && z.nextAt <= z.endAt) {
                const tickAt = z.nextAt;
                z.nextAt += z.interval;
                this.tickSpellZone(z, tickAt);
            }
        }
        for (const m of this.pendingMeteors) {
            if (m.fired || this.elapsed < m.at) continue;
            m.fired = true;
            this.resolveMeteorImpact(m);
        }
        for (const f of this.ignites) {
            if (f.fired || this.elapsed < f.at) continue;
            f.fired = true;
            this.resolveIgnite(f);
        }
    }

    /** expand each oil/acid capsule into overlapping drip landings along the spine */
    private buildHazardDrips(pours: readonly HazardPour[]): void {
        for (const pour of pours) {
            const dx = pour.x2 - pour.x;
            const dz = pour.z2 - pour.z;
            const len = hypot(dx, dz);
            const step = pour.radius * 0.55;
            const steps = Math.max(1, Math.ceil(len / Math.max(step, 1e-6)));
            const pourStart = BATTLE_START_FREEZE + pour.delaySeconds;
            for (let i = 0; i <= steps; i++) {
                const t = i / steps;
                const fallSec = pour.fallSeconds ?? HAZARD_DRIP_FALL_SEC;
                const landAt = pourStart + t * pour.durationSeconds + fallSec;
                this.drips.push({
                    kind: pour.kind,
                    x: pour.x + dx * t,
                    z: pour.z + dz * t,
                    radius: pour.radius,
                    expiresRound: pour.expiresRound,
                    burnSeconds: pour.burnSeconds ?? 0,
                    intensity: pour.intensity ?? 0,
                    damage: pour.damage ?? 0,
                    tint: pour.tint ?? FIRE_TINT_NORMAL,
                    fallStart: landAt - fallSec,
                    landAt,
                    announced: false,
                    stamped: false,
                    /** skip air-drip VFX when fall is instant (dragon ray) */
                    silent: fallSec <= 1e-6,
                });
            }
        }
    }

    /**
     * Acid eats the ground: each spell drip that lands carves a shallow bowl in
     * the board's height grid, so a spill becomes a trench and a cloud pits the
     * field. Like the Hammer's flatten it runs inside the sim step, once per
     * drip, on the shared grid (plain arithmetic, in the state hash), so every
     * client and every replay digs the same holes. A ward keeps the acid off
     * the ground, and nothing digs beside a building.
     */
    private meltGroundUnderAcid(
        x: number,
        z: number,
        radius: number,
        shields: ReturnType<typeof livingShieldDisks>,
    ): void {
        const terrain = this.config.terrain;
        if (!terrain) return;
        if (insideAnyShield(x, z, shields)) return;
        const r = radius * ACID_MELT_RADIUS_MULT;
        // The pit digs right up to a building and stops around it — the drip is NOT skipped
        // when a building is near, or the stretch of a spill next to one would never sink.
        const keepOut = this.structureKeepOut(x, z, r);
        // sinks over a few seconds, not in one step, so the ground can be watched going
        // down; a whole number of equal sim steps, so it is exact and identical everywhere
        const steps = Math.max(1, Math.round(ACID_MELT_SECONDS / BattleSim.STEP));
        this.acidMelts.push({ x, z, r, perStep: ACID_MELT_DEPTH / steps, stepsLeft: steps, keepOut });
    }

    /** the buildings a crater or pit at (x, z) with radius r must leave alone (fixed at the call) */
    private structureKeepOut(x: number, z: number, r: number): { x: number; z: number; r: number }[] {
        const keepOut: { x: number; z: number; r: number }[] = [];
        for (const a of this.actors) {
            if (!a.unit.type.structure) continue;
            const keep = a.radius + ACID_MELT_STRUCTURE_MARGIN;
            if (hypot(a.x - x, a.z - z) >= r + keep + ACID_MELT_KEEP_OUT_EASE) continue;
            keepOut.push({ x: a.x, z: a.z, r: keep });
        }
        return keepOut;
    }

    /**
     * An impact crater in the height grid (see TerrainGrid.impact): meteors, artillery. Instant,
     * once per impact, on the shared grid — the same route as the Hammer's flatten and the acid
     * melt — and it leaves buildings alone.
     */
    private digImpactCrater(x: number, z: number, radius: number, depth: number, rim: number, floor: number): void {
        const terrain = this.config.terrain;
        if (!LIVE_TERRAIN_DEFORMATION || !terrain || radius <= 0 || depth <= 0) return;
        terrain.impact(x, z, radius, depth, rim, floor, this.structureKeepOut(x, z, radius * (rim > 0 ? 1.5 : 1)));
    }

    /**
     * Earth Rise: when a ridge's time comes it fixes the buildings to leave alone, then grows in
     * equal slices over its rise time (a whole number of sim steps, so the height is exact) — the
     * same fixed-slices-on-the-shared-grid route as the acid melt.
     */
    private stepEarthRises(): void {
        const terrain = this.config.terrain;
        if (!LIVE_TERRAIN_DEFORMATION || !terrain || this.rises.length === 0) return;
        for (const r of this.rises) {
            if (!r.started) {
                if (this.elapsed < r.at) continue;
                r.started = true;
                const steps = Math.max(1, Math.round(r.spec.riseSeconds / BattleSim.STEP));
                r.stepsLeft = steps;
                r.perStep = r.spec.height / steps;
                const mx = (r.spec.x + r.spec.x2) / 2;
                const mz = (r.spec.z + r.spec.z2) / 2;
                const reach = hypot(r.spec.x2 - r.spec.x, r.spec.z2 - r.spec.z) / 2 + r.spec.halfWidth;
                r.keepOut = this.structureKeepOut(mx, mz, reach);
            }
            if (r.stepsLeft <= 0) continue;
            terrain.ridge(r.spec.x, r.spec.z, r.spec.x2, r.spec.z2, r.spec.halfWidth, r.perStep, r.keepOut);
            r.stepsLeft--;
        }
    }

    /** one sim step of every melt still under way (deterministic: fixed depth per step) */
    private stepAcidMelts(): void {
        const terrain = this.config.terrain;
        if (!LIVE_TERRAIN_DEFORMATION) {
            this.acidMelts.length = 0;
            return;
        }
        if (!terrain || this.acidMelts.length === 0) return;
        let write = 0;
        for (const m of this.acidMelts) {
            terrain.melt(m.x, m.z, m.r, m.perStep, ACID_MELT_FLOOR, 0.2, m.keepOut);
            if (--m.stepsLeft > 0) this.acidMelts[write++] = m;
        }
        this.acidMelts.length = write;
    }

    /** announce falling drips, then stamp each disc on impact (wards block) */
    private stepHazardDrips(): void {
        if (this.drips.length === 0) return;
        // The wards, taken once per step before the first drip lands (nothing changes before
        // that): building the list every step allocated for every actor even with no drip due.
        let shieldList: ReturnType<typeof livingShieldDisks> | null = null;
        for (const d of this.drips) {
            if (!d.announced && this.elapsed >= d.fallStart) {
                d.announced = true;
                if (!d.silent) {
                    this.events.push({
                        kind: 'hazardDrip',
                        hazard: d.kind,
                        x: d.x,
                        z: d.z,
                        at: d.landAt,
                        radius: d.radius,
                        dripScale: d.dripScale,
                        dripLean: d.dripLean,
                    });
                }
            }
            if (d.stamped || this.elapsed < d.landAt) continue;
            d.stamped = true;
            const shields = (shieldList ??= livingShieldDisks(this.actors.map((a) => a.unit)));
            if (d.kind === 'oil') {
                this.hazards.stampOil(d.x, d.z, d.radius, d.expiresRound, shields, this.elapsed);
            } else if (d.kind === 'acid') {
                this.hazards.stampAcid(d.x, d.z, d.radius, d.expiresRound, shields);
                this.meltGroundUnderAcid(d.x, d.z, d.radius, shields);
            } else if (d.kind === 'frost') {
                this.hazards.stampFrost(d.x, d.z, d.radius, this.elapsed, d.burnSeconds, shields);
                this.frostStamped = true;
                // a drop of frost landing on a unit freezes it (walking through the frost does not)
                this.frostDropHits(d.x, d.z, d.radius, shields);
                this.events.push({ kind: 'groundFrost', x: d.x, y: simGroundHeightAt(d.x, d.z), z: d.z, radius: d.radius });
            } else {
                const oilCells = this.hazards.stampFire(
                    d.x,
                    d.z,
                    d.radius,
                    this.elapsed,
                    d.burnSeconds,
                    d.intensity,
                    shields,
                    d.tint,
                );
                this.events.push({
                    kind: 'groundFire',
                    x: d.x,
                    y: simGroundHeightAt(d.x, d.z),
                    z: d.z,
                    radius: d.radius,
                    oilCells,
                    tint: d.tint,
                });
                if (d.damage > 0) {
                    this.applySpellDiscDamage(d.x, d.z, d.radius, d.damage);
                }
            }
        }
        // a landed drip is done (it was announced before it landed): drop it, keeping the order
        let keep = 0;
        for (const d of this.drips) if (!d.stamped) this.drips[keep++] = d;
        this.drips.length = keep;
    }

    /** dragon breath: stamp overlapping fire circles along the capsule spine */
    private resolveIgnite(f: SpellIgnite): void {
        const dx = f.x2 - f.x;
        const dz = f.z2 - f.z;
        const len = hypot(dx, dz);
        const steps = Math.max(1, Math.ceil(len / (f.radius * 0.7)));
        const shields = livingShieldDisks(this.actors.map((a) => a.unit));
        for (let i = 0; i <= steps; i++) {
            const t = i / steps;
            const px = f.x + dx * t;
            const pz = f.z + dz * t;
            const oilCells = this.hazards.stampFire(
                px,
                pz,
                f.radius,
                this.elapsed,
                f.burnSeconds,
                f.intensity,
                shields,
            );
            // one visual burst per stamp keeps the sweep readable
            this.events.push({
                kind: 'groundFire',
                x: px,
                y: simGroundHeightAt(px, pz),
                z: pz,
                radius: f.radius,
                oilCells,
            });
        }
        this.hazards.igniteOilTouchingFire(this.elapsed);
    }

    /** one tick of a storm / meteor shower / acid-rain zone (all point-targeted) */
    private tickSpellZone(z: (typeof this.zones)[number], tickAt: number): void {
        if (z.mode === 'storm') {
            // Several bolts per tick at random spots (same density idea as acid rain).
            const bolts = Math.max(1, z.dropsPerTick ?? 1);
            const splash = z.impactRadius ?? 0;
            for (let b = 0; b < bolts; b++) {
                let ox = 0;
                let oz = 0;
                for (let tries = 0; tries < 16; tries++) {
                    const cx = (z.rng() * 2 - 1) * z.radius;
                    const cz = (z.rng() * 2 - 1) * z.radius;
                    if (cx * cx + cz * cz <= z.radius * z.radius) {
                        ox = cx;
                        oz = cz;
                        break;
                    }
                }
                const px = z.x + ox;
                const pz = z.z + oz;
                const dome = this.actors.find((d) => {
                    const spec = this.domeOf(d);
                    return !!spec && hypot(px - d.x, pz - d.z) <= spec.radius;
                });
                if (dome) {
                    this.events.push({
                        kind: 'impact',
                        x: dome.x,
                        y: 3,
                        z: dome.z,
                        ward: true,
                        scar: false,
                    });
                    this.events.push({ kind: 'spellLightning', x: dome.x, y: 3, z: dome.z });
                    continue;
                }
                for (const a of this.actors) {
                    if (!a.alive || a.unit.type.extra || a.unit.type.structure) continue;
                    if (hypot(a.x - px, a.z - pz) > splash + a.radius) continue;
                    const underWard = this.actors.some((d) => {
                        const spec = this.domeOf(d);
                        return !!spec && hypot(a.x - d.x, a.z - d.z) <= spec.radius;
                    });
                    if (underWard) continue;
                    this.applyStormHex(a);
                }
                this.events.push({
                    kind: 'spellLightning',
                    x: px,
                    y: simGroundHeightAt(px, pz) + 0.8,
                    z: pz,
                });
            }
            return;
        }
        if (z.mode === 'meteorShower') {
            // one small strike at a random spot inside, igniting the ground.
            // Rejection sampling instead of cos/sin: transcendental results
            // differ between engines and this position enters the sim state.
            let ox = 0;
            let oz = 0;
            for (let tries = 0; tries < 16; tries++) {
                const cx = (z.rng() * 2 - 1) * z.radius;
                const cz = (z.rng() * 2 - 1) * z.radius;
                if (cx * cx + cz * cz <= z.radius * z.radius) {
                    ox = cx;
                    oz = cz;
                    break;
                }
            }
            const px = z.x + ox;
            const pz = z.z + oz;
            const impactAt = tickAt + METEOR_SHARD_FALL_SEC;
            // visual starts now; strike + ground fire resolve when the shard lands
            this.events.push({ kind: 'spellMeteor', x: px, z: pz, at: impactAt });
            this.pendingMeteors.push({
                at: impactAt,
                x: px,
                z: pz,
                radius: z.impactRadius ?? 4,
                damage: z.damage,
                igniteRadius: z.igniteRadius,
                fired: false,
            });
            return;
        }
        if (z.mode === 'acidRain') {
            // Several small acid drips per tick — sparse puddles over a huge circle.
            const drops = Math.max(1, z.dropsPerTick ?? 1);
            const puddleR = z.impactRadius ?? 2;
            const expires =
                z.acidExpiresRound ?? this.config.oilExpiresRound ?? 9999;
            const fallSec = HAZARD_DRIP_FALL_SEC;
            for (let d = 0; d < drops; d++) {
                let ox = 0;
                let oz = 0;
                for (let tries = 0; tries < 16; tries++) {
                    const cx = (z.rng() * 2 - 1) * z.radius;
                    const cz = (z.rng() * 2 - 1) * z.radius;
                    if (cx * cx + cz * cz <= z.radius * z.radius) {
                        ox = cx;
                        oz = cz;
                        break;
                    }
                }
                const landAt = tickAt + fallSec;
                this.drips.push({
                    kind: 'acid',
                    x: z.x + ox,
                    z: z.z + oz,
                    radius: puddleR,
                    expiresRound: expires,
                    burnSeconds: 0,
                    intensity: 0,
                    damage: 0,
                    tint: FIRE_TINT_NORMAL,
                    fallStart: tickAt,
                    landAt,
                    announced: false,
                    stamped: false,
                    silent: false,
                    dripScale: 0.48,
                    dripLean: 0.8,
                });
            }
            return;
        }
    }

    /** meteor-shower land: splash damage (wards apply) + ground fire */
    private resolveMeteorImpact(m: {
        x: number;
        z: number;
        radius: number;
        damage: number;
        igniteRadius?: number;
    }): void {
        this.resolveStrike({
            x: m.x,
            z: m.z,
            radius: m.radius,
            damage: m.damage,
            delaySeconds: 0,
            fx: 'shower',
        });
        const shields = livingShieldDisks(this.actors.map((a) => a.unit));
        if (insideAnyShield(m.x, m.z, shields)) return;
        if (m.igniteRadius) {
            const oilCells = this.hazards.stampFire(
                m.x,
                m.z,
                m.igniteRadius,
                this.elapsed,
                3,
                12,
                shields,
                FIRE_TINT_NOSCAR,
            );
            this.events.push({
                kind: 'groundFire',
                x: m.x,
                y: simGroundHeightAt(m.x, m.z),
                z: m.z,
                radius: m.igniteRadius,
                oilCells,
                tint: FIRE_TINT_NOSCAR,
                scar: false,
            });
        }
    }

    /**
     * One area strike: everything in the blast takes environmental damage
     * (both teams, air included) — except targets under a living ward dome.
     * Each dome involved eats the strike damage ONCE and can break.
     * A strike with a `rect` (hammer) uses that rectangle (same as the ground
     * scar) for both ground and air; other strikes use a circle.
     * Strikes whose impact point lies inside a ward disc are absorbed at the
     * roof (meteors / hammers do not pass through).
     */
    private resolveStrike(s: SpellStrike): void {
        const domes = this.actors.filter((a) => this.domeOf(a) !== null);
        const intercept = domes.find((d) => hypot(s.x - d.x, s.z - d.z) <= this.domeOf(d)!.radius);
        if (intercept) {
            this.hurtDome(intercept, s.damage);
            this.events.push({
                kind: 'impact',
                x: intercept.x,
                y: 3,
                z: intercept.z,
                ward: true,
                scar: false,
            });
            return;
        }
        const y = simGroundHeightAt(s.x, s.z);
        const hammer = s.fx === 'hammer';
        const bigMeteor = s.fx === 'meteor';
        const meteorShower = s.fx === 'shower';
        const rect = s.rect;
        // particles: cover a rectangular footprint (approx half-diagonal)
        const visualRadius = rect
            ? Math.sqrt(rect.halfWidth * rect.halfWidth + rect.halfDepth * rect.halfDepth)
            : s.radius;
        this.events.push({
            kind: 'explosion',
            x: s.x,
            y: y + 0.6,
            z: s.z,
            radius: visualRadius,
            // both big stamps throw the heavier dust; only the big meteor burns
            heavy: hammer || bigMeteor,
            fire: bigMeteor,
            shake: bigMeteor ? 1 : 0,
            // Meteors: VFX only — no permanent wear scorch (hammer still scars).
            scar: bigMeteor || meteorShower ? false : undefined,
            meteor: bigMeteor ? 'great' : meteorShower ? 'shard' : undefined,
            rect: rect
                ? {
                      // scar = hit zone — ground + air damage use the same rect
                      halfWidth: rect.halfWidth,
                      halfDepth: rect.halfDepth,
                      yaw: s.yaw ?? 0,
                  }
                : undefined,
        });
        if (hammer) {
            this.crushingHammer = true;
            this.applySpellDiscDamage(s.x, s.z, s.radius, s.damage, s);
            this.crushingHammer = false;
            const halfWidth = rect?.halfWidth ?? s.radius;
            const halfDepth = rect?.halfDepth ?? s.radius;
            const yaw = s.yaw ?? 0;
            const flattenY = this.sampleHammerFlattenY(s.x, s.z, halfWidth, halfDepth, yaw);
            // the ground under the hammer is pressed flat now, in this step —
            // from here on every unit walks and shoots on the flattened board
            if (LIVE_TERRAIN_DEFORMATION) this.config.terrain?.flattenRect(s.x, s.z, halfWidth, halfDepth, yaw, flattenY);
            this.events.push({ kind: 'hammerCrush', x: s.x, z: s.z, halfWidth, halfDepth, yaw, flattenY });
            // A building in the press no longer dies, so one can now outlive the
            // flatten — and the ground it stands on just moved. Hit volumes
            // follow by themselves (footY is re-seated every step); the meshes
            // do not, because syncBattleVisuals leaves structures alone.
            const reseated = new Set<Unit>();
            for (const a of this.actors) {
                if (!a.alive || !a.unit.type.structure || reseated.has(a.unit)) continue;
                reseated.add(a.unit);
                a.unit.seatMembers();
            }
            // No blast shove — impulse was sliding pancakes (and their meshes)
            // outside the scar while blood stayed at the kill seat.
        } else {
            this.applySpellDiscDamage(s.x, s.z, s.radius, s.damage, s);
            this.applyBlastImpulse(s.x, s.z, visualRadius, bigMeteor ? 2.6 : 1.5);
            // only the Big Meteor digs in: a deep crater with a thrown-up rim. The shower's shards
            // leave the ground as it was.
            if (bigMeteor) {
                const c = METEOR_BIG_CRATER;
                this.digImpactCrater(s.x, s.z, s.radius * c.radiusMult, c.depth, c.rim, c.floor);
            }
        }
    }

    /** Mean board height in the hammer footprint — deterministic flatten target. */
    private sampleHammerFlattenY(
        cx: number,
        cz: number,
        halfW: number,
        halfD: number,
        yaw: number,
    ): number {
        const c = detCos(yaw);
        const s = detSin(yaw);
        let sum = 0;
        let n = 0;
        const stepsW = 6;
        const stepsD = 8;
        for (let iw = 0; iw <= stepsW; iw++) {
            for (let id = 0; id <= stepsD; id++) {
                const lx = -halfW + (halfW * 2 * iw) / stepsW;
                const lz = -halfD + (halfD * 2 * id) / stepsD;
                const x = cx + lx * c - lz * s;
                const z = cz + lx * s + lz * c;
                sum += simGroundHeightAt(x, z);
                n++;
            }
        }
        return n > 0 ? sum / n : simGroundHeightAt(cx, cz);
    }

    /**
     * Direct disc (or strike footprint) damage with Meteor shield rules:
     * units under a living ward are spared; the dome takes the hit instead.
     * Pass `strike` for hammer rectangles / exact strike hit tests; otherwise
     * a plain circle of `radius` around (x, z) is used (dragon breath drips).
     * Hits ground and air — the breath beam is a column, not ground-fire.
     * Lingering ground flame still ignores air via {@link applyBurn}.
     */
    private applySpellDiscDamage(
        x: number,
        z: number,
        radius: number,
        damage: number,
        strike?: SpellStrike,
    ): void {
        this.hitSeq++;
        if (damage <= 0) return;
        const domes = this.actors.filter((a) => this.domeOf(a) !== null);
        const hitDomes = new Set<Actor>();
        for (const a of this.actors) {
            if (!a.alive || a.unit.type.extra) continue;
            // No spell takes a building — not the hammer, not a meteor, not the
            // dragon's breath. Towers and strongholds fall to armies only, so a
            // charge can never trigger the stronghold lifeline on its own.
            // Walls are the exception: a hammer or a dragon can break one.
            let inArea: boolean;
            if (a.unit.type.wall) {
                // the long stone, not its centre: the spot of it nearest the blast
                let box: WallBox | null = null;
                for (const r of this.wallBoxes) {
                    if (r.owner === a) {
                        box = r;
                        break;
                    }
                }
                if (!box) continue;
                const px = Math.max(box.x0, Math.min(box.x1, x));
                const pz = Math.max(box.z0, Math.min(box.z1, z));
                inArea = strike ? strikeHits(strike, px, pz, 0) : hypot(px - x, pz - z) <= radius;
            } else {
                if (a.unit.type.structure) continue;
                inArea = strike
                    ? strikeHits(strike, a.x, a.z, a.radius)
                    : hypot(a.x - x, a.z - z) <= radius + a.radius;
            }
            if (!inArea) continue;
            const dome = domes.find((d) => hypot(a.x - d.x, a.z - d.z) <= this.domeOf(d)!.radius);
            if (dome) {
                hitDomes.add(dome);
                continue;
            }
            this.applyBurnDamage(a, damage, { x: a.x - x, z: a.z - z });
        }
        for (const d of domes) {
            const domeHit = strike
                ? strikeHits(strike, d.x, d.z, 0)
                : hypot(d.x - x, d.z - z) <= radius;
            if (domeHit) hitDomes.add(d);
        }
        for (const d of hitDomes) this.hurtDome(d, damage);
    }

    /**
     * Debug/cheat: kill every living actor a predicate picks, through the same
     * `kill` a real blow uses — so a Stronghold dropped this way still runs the
     * lifeline wipe, the collapse shockwave and every death that follows.
     *
     * Not an action and not logged: single-player only, and calling it in a
     * networked match would desync the moment the peer replayed without it.
     */
    cheatDestroy(pick: (unit: Unit) => boolean): void {
        for (const a of this.actors) {
            if (!a.alive || !pick(a.unit)) continue;
            this.kill(a, null, a.maxHp);
        }
    }

    /** far corner of the board from here — where a front stops mattering */
    private collapseReach(x: number, z: number): number {
        const hw = this.config.boardHalfW ?? 200;
        const hh = this.config.boardHalfZ ?? 200;
        return (
            Math.max(
                hypot(x + hw, z + hh),
                hypot(x - hw, z + hh),
                hypot(x + hw, z - hh),
                hypot(x - hw, z - hh),
            ) * 1.05
        );
    }

    /**
     * Advance every collapse front and kill what it has reached. Radius is read
     * off the sim clock, not accumulated per step, so a client that ran its
     * steps in a different rhythm still kills the same packs at the same tick.
     */
    private stepCollapseFronts(): void {
        for (let i = this.collapseFronts.length - 1; i >= 0; i--) {
            const f = this.collapseFronts[i]!;
            const radius = (this.elapsed - f.startedAt) * COLLAPSE_SPEED;
            if (radius >= f.maxRadius) {
                this.collapseFronts.splice(i, 1);
                continue;
            }
            for (const a of this.actors) {
                if (!a.alive) continue;
                // its own side, and the horde with it: this is a keep's worth of
                // masonry going outward, and the besiegers are standing in it.
                // An enemy army keeps its own Stronghold's fate to itself.
                if (actorTeam(a) !== f.team && actorTeam(a) !== 'horde') continue;
                const dx = a.x - f.x;
                const dz = a.z - f.z;
                if (hypot(dx, dz) > radius) continue; // the front has not arrived
                const len = hypot(dx, dz) || 1;
                const away = { x: dx / len, z: dz / len };
                if (a.unit.type.shield) {
                    // A Ward Stone has no colliders — nothing can shoot it, and
                    // its only end is its pool running out. Take that path
                    // rather than kill(), or the dome is left hanging over a
                    // pylon that has already fallen.
                    this.breakShield(a);
                    continue;
                }
                if (a.unit.type.structure) {
                    // the base goes down with the keep. Towers topple away from
                    // it, but a razed tower is not one an enemy brought down:
                    // razed, so it leaves its side no parting debuff.
                    this.kill(a, null, a.maxHp * COLLAPSE_OVERKILL, away, false, true);
                    continue;
                }
                // flung away from the keep by its death (the knock direction);
                // the corpse then lies still like every other
                this.kill(a, null, a.maxHp * COLLAPSE_OVERKILL, away, true);
            }
        }
    }

    /** hands the accumulated visual events to the renderer and forgets them */
    consumeEvents(): SimEvent[] {
        const drained = this.events;
        this.events = [];
        return drained;
    }

    /** living/total mechs per unit (structures excluded) — the end-of-battle scoring input */
    unitSurvivors(): Map<Unit, { alive: number; total: number }> {
        const map = new Map<Unit, { alive: number; total: number }>();
        for (const a of this.actors) {
            if (a.unit.type.structure) continue;
            let entry = map.get(a.unit);
            if (!entry) {
                entry = { alive: 0, total: 0 };
                map.set(a.unit, entry);
            }
            entry.total++;
            if (a.alive) entry.alive++;
        }
        return map;
    }

    /**
     * Steps processed in a single update() call are capped so a huge
     * backlog (a tab returning from being backgrounded/throttled for a
     * while) can't block the main thread trying to catch up all at once —
     * whatever's left over stays in the accumulator for the NEXT call.
     * ~13s of sim time per real frame is generous headroom over anything
     * a normal frame budget would ever need to actually catch up within.
     */
    private static readonly MAX_STEPS_PER_UPDATE = 400;

    /**
     * `budgetMs`: stop stepping once this much real time went by in this call (at least one
     * step). The rest stays in the accumulator, so it changes only WHEN steps run, never how
     * many: a machine too slow for the battle's pace falls behind and catches up later instead
     * of freezing for seconds in one frame (400 heavy steps) — which also starved the network
     * pings, so the peers took it for a dropped player.
     */
    update(dtSeconds: number, budgetMs = Infinity): void {
        const started = budgetMs < Infinity ? performance.now() : 0;
        const profiling = this.profileEnabled;
        if (profiling) {
            this.lastProfile = {};
            this.lastProfileSteps = 0;
        }
        // The FULL dt is retained — never discarded. A previous version
        // clamped the INPUT here (Math.min(dtSeconds, 0.25)), which
        // silently and PERMANENTLY dropped any time beyond that per call.
        // That's not just "catching up slowly": a client that hits this
        // (a backgrounded/throttled tab — a passive spectator tab left
        // unfocused is the common case, but any client's tab losing focus
        // or the OS deprioritizing it counts) ends up processing FEWER
        // total fixed steps over the battle's lifetime than one that
        // never dropped frames, since the lost time is never made up —
        // producing a genuinely different, wrong final result instead of
        // just a delayed-but-identical one. See PixiJS ticker's own
        // default minFPS=10 clamp (also disabled, in game.ts) for the
        // other half of this — both layers were discarding time.
        this.accumulator += dtSeconds;
        let steps = 0;
        while (this.accumulator >= BattleSim.STEP && steps < BattleSim.MAX_STEPS_PER_UPDATE) {
            this.accumulator -= BattleSim.STEP;
            steps++;
            // stop EXACTLY at the deciding step — overshooting by a frame's
            // worth of steps would let peers diverge on the survivors
            if (this.finished) break;
            this.step(BattleSim.STEP);
            if (budgetMs < Infinity && performance.now() - started >= budgetMs) break;
        }
        if (profiling) this.lastProfileSteps = steps;
    }

    /** Command Tower or Research Center specifically — NOT Stronghold, and
     *  NOT any other non-extra structure. Only these two trigger the
     *  tower-destruction debuff; Stronghold loss is a separate, currently
     *  undecided penalty (deliberately no debuff of its own for now). */
    private isDebuffBuilding(unit: Unit): boolean {
        return unit.type.onDestroyed?.seatDebuff === true;
    }

    /** seconds of debuff from losing a command tower at the given level */
    private debuffSecondsForTowerLevel(level: number): number {
        const { baseSeconds, stepSeconds } =
            this.config.towers.debuffDuration ?? DEFAULT_SETTINGS.towers.debuffDuration;
        return Math.max(0, baseSeconds - (level - 1) * stepSeconds);
    }

    /** Extends (or starts) THIS SEAT's own debuff window — never a
     *  teammate's, even though the lost building's fall is visible to the
     *  whole match. Stacks time if already active: each building lost adds
     *  its own full duration on top (unchanged from before — no longer
     *  divided by building count, since the effect no longer scales with
     *  how many are down at once; see {@link debuff}). */
    private extendSeatDebuff(seat: SeatId, towerLevel: number): void {
        const add = this.debuffSecondsForTowerLevel(towerLevel);
        this.debuffUntil.set(seat, Math.max(this.debuffUntil.get(seat) ?? 0, this.elapsed) + add);
    }

    /** tower-destruction debuff is active for this mech right now.
     *  Seat tower loss affects the whole combat seat ({@link actorSeat} — so a
     *  converted mech follows its new owner, not the deploy seat). Golden /
     *  Sunward shrug it off. (Storm bolts hex via {@link applyStormHex}.) */
    private isDebuffed(actor: Actor): boolean {
        // cheap timer first — the immunity check walks talents
        if (this.elapsed >= (this.debuffUntil.get(actorSeat(actor)) ?? 0) - 1e-9) return false;
        return !this.isDebuffImmune(actor);
    }

    /** refresh personal storm hex (talents off + slow — same channel as Hexing) */
    private applyStormHex(actor: Actor): void {
        if (this.isDebuffImmune(actor) || this.runeWard(actor, 'wind') || actor.unit.type.structure || actor.unit.type.extra) return;
        const already = actor.empUntil > this.elapsed + 1e-9;
        actor.empUntil = Math.max(actor.empUntil, this.elapsed + STORM_HEX_SEC * this.elementTakenOf(actor, 'hex'));
        actor.empSpeedMult = already
            ? Math.min(actor.empSpeedMult, STORM_HEX_SPEED_MULT)
            : STORM_HEX_SPEED_MULT;
    }

    /** flat tower-destruction multiplier — only while the debuff timer runs.
     *  Doesn't matter how many of this seat's own buildings are down at
     *  once, or simultaneously with the last: the effect is the same fixed
     *  value the whole time the window is open. */
    private debuff(actor: Actor, mult: number): number {
        return this.isDebuffed(actor) ? mult : 1;
    }

    /** incoming damage: golden = −30%; tower debuff only while its timer runs;
     *  the acid corroded debuff stacks on top of everything */
    private damageTakenMult(actor: Actor): number {
        let factor: number;
        if (this.isGolden(actor)) {
            factor = GOLDEN_DAMAGE_TAKEN_MULT;
        } else if (!this.isDebuffed(actor)) {
            factor = 1;
        } else {
            factor = this.config.towers.debuffPerLostTower.damageTakenMult;
        }
        if (actor.corrodedUntil > this.elapsed) factor *= CORRODE_TAKEN_MULT;
        if (this.isFrozen(actor)) factor *= FROZEN_TAKEN_MULT;
        if (actor.burrowed && actor.digTaken !== undefined) factor *= actor.digTaken;
        return factor;
    }

    /** Sunstone rune or a recent golden-aura buff (−30% taken, convert→damage, full shrug). */
    isGolden(actor: Actor): boolean {
        for (const id of actor.unit.items) {
            if (this.config.types.rune(id)?.debuffImmune) return true;
        }
        return actor.goldenUntil > this.elapsed + 1e-9;
    }

    /**
     * Hex / tower / storm shrug — golden pack, or a talent with `debuffImmune`
     * (Sunward: immunity only, no damage cut / convert block).
     */
    private isDebuffImmune(actor: Actor): boolean {
        if (this.isGolden(actor)) return true;
        for (const tech of this.config.types.talentsOf(actor.unit.type)) {
            if (!tech.debuffImmune) continue;
            // Seat research, not actorHasTech — hex must never strip this shield.
            if (this.config.hasTech(actor.unit.seat, actor.unit.type.id, tech.id)) return true;
        }
        return false;
    }

    /**
     * one-shot at {@link GOLDEN_AURA_APPLY_AT}: allies within a source's `aura.radius` turn golden for `aura.duration`.
     *
     * `windowOnly` caps the buff at the opening window instead of running a
     * fresh 30s from now. Conversion uses it: a mech that switches sides
     * mid-battle joins a team whose aura is (or soon will be) spent, and a full
     * new window made it the only debuff-immune, −30%-damage unit on the field.
     */
    private applyGoldenAura(recipient?: Actor, caster?: Actor, windowOnly = false): void {
        for (const f of this.actors) {
            if (caster && f !== caster) continue;
            const aura = f.unit.type.aura;
            if (!f.alive || aura?.effect !== 'golden') continue;
            // a source still riding in grants nothing until it has landed
            if (this.isSpawning(f)) continue;
            // the tech of whoever commands the source NOW (a converted one
            // follows its new owner, like the tower debuffs do)
            if (aura.requiresTech && !this.config.hasTech(actorSeat(f), f.unit.type.id, aura.requiresTech)) {
                continue;
            }
            // duration runs from NOW, so a flank unit that arrives late still gets
            // its full buff instead of the remainder of the opening window
            const expires = windowOnly
                ? Math.min(this.elapsed + aura.duration, GOLDEN_AURA_APPLY_AT + aura.duration)
                : this.elapsed + aura.duration;
            if (expires <= this.elapsed) continue;
            const r2 = aura.radius * aura.radius;
            for (const a of this.actors) {
                if (recipient && a !== recipient) continue;
                if (!a.alive || actorTeam(a) !== actorTeam(f) || a.unit.type.structure) continue;
                // and a unit still spawning can't receive it yet — it picks the
                // aura up when its own spawn completes (see updateFlankSpawning)
                if (this.isSpawning(a)) continue;
                const dx = a.x - f.x;
                const dz = a.z - f.z;
                if (dx * dx + dz * dz <= r2) a.goldenUntil = Math.max(a.goldenUntil, expires);
            }
        }
    }

    /** golden tint on golden mechs; wild color shift while tower debuff timer runs.
     *  `debuffTintAt` gates the psychedelic tint only (stats stay immediate) — used
     *  so the shockwave rim can “reveal” the look as it sweeps.
     *  Returns air-crash landings that finished this frame (render-only VFX hooks). */
    syncBattleVisuals(
        timeSeconds: number,
        debuffTintAt?: (seat: SeatId, x: number, z: number) => boolean,
    ): CrashLand[] {
        for (const a of this.actors) {
            // frozen solid: the pose holds (skinned and mixer units alike) — and a corpse is let go
            const iced = a.alive && this.isFrozen(a);
            if (!!a.mesh.userData.iced !== iced) {
                a.mesh.userData.iced = iced;
                iceInstancedSkin(a.mesh, iced);
            }
            if (!a.alive || a.unit.type.structure) continue;
            // frozen > golden > converting > hex > tower debuff > acid (corroded) > burn DoT > chilled > spawning
            let tint: BattleTint = 'normal';
            let spawnProgress = 0;
            if (iced) tint = 'frozen';
            else if (this.isGolden(a)) tint = 'golden';
            else if (a.convertBy?.alive && a.convertProgress > 0) {
                // held by a conversion ray: the tint carries how close it is to flipping
                tint = 'converting';
                spawnProgress = a.hp > 0 ? Math.min(1, a.convertProgress / a.hp) : 1;
            } else if (this.isEmpd(a)) tint = 'hex';
            else if (this.isDebuffed(a) && (debuffTintAt?.(actorSeat(a), a.x, a.z) ?? true)) {
                tint = 'debuff';
            } else if (a.corrodedUntil > this.elapsed) {
                tint = 'acid';
            } else if (a.burnUntil > this.elapsed && a.burnDps > 0) {
                tint = 'burn';
            } else if (this.isChilled(a)) {
                tint = 'chill';
            } else if (this.isSpawning(a)) {
                tint = 'spawning';
                spawnProgress = this.spawnProgress(a);
            }
            syncBattleTint(a.mesh, tint, timeSeconds, 1, spawnProgress);
            this.animateActor(a, timeSeconds);
        }
        // Dead wrecks: air units tumble first; settled corpses stay glued to terrain
        const crashLands: CrashLand[] = [];
        for (const a of this.actors) {
            // a summon (or a production reserve) not yet arrived is dormant, not dead:
            // posing it as a corpse would leave it lying in the ground once it appears
            if (a.alive || a.unit.type.structure || !a.appeared) continue;
            // a corpse lies still once it has landed: fitted to the ground once, then
            // never touched again (the ground cannot change mid-battle — see
            // LIVE_TERRAIN_DEFORMATION; with it on, corpses would need a refit there)
            if (a.mesh.userData.corpseFitted) continue;
            const fall = a.mesh.userData.deathFall as DeathFallState | undefined;
            const tip = a.mesh.userData.deathTip as DeathTipState | undefined;
            const deathClip = a.mesh.userData.deathClip as DeathClipState | undefined;
            const drownedY = this.drownedBodyY(a);
            if (drownedY !== null) {
                // it falls over as it sinks (its tip or death clip), then floats up to lie on the water
                if (tip) tip.groundY = drownedY;
                if (deathClip) deathClip.groundY = drownedY;
                if (tip && !tickDeathTip(a.mesh, tip, timeSeconds)) {
                    settleCorpsePose(a.mesh);
                    clearDeathTip(a.mesh);
                } else if (deathClip && !tickDeathClip(a.mesh, deathClip, timeSeconds)) {
                    settleCorpseFlat(a.mesh);
                    clearDeathClip(a.mesh);
                } else if (!tip && !deathClip && !a.mesh.userData.corpseSettled) settleCorpsePose(a.mesh);
                a.mesh.position.y = drownedY;
                if (!tip && !deathClip && this.elapsed - a.drownFrom! >= DROWN_SINK_SECONDS + DROWN_RISE_SECONDS) {
                    a.mesh.userData.corpseFitted = true;
                }
                continue;
            }
            if (fall) {
                // a big body (corpseSink) comes down sunk in already
                const sink = this.corpseSinkOf(a);
                if (!tickDeathFall(a.mesh, fall, timeSeconds, (wx, wz) => worldHeightAt(wx, wz) + GROUND_UNIT_Y - sink)) {
                    crashLands.push(crashLandFromFall(fall));
                    settleCorpsePose(a.mesh);
                    clearDeathFall(a.mesh);
                    a.mesh.userData.sinkFrom = timeSeconds - CORPSE_SINK_SECONDS;
                }
            } else if (tip) {
                if (!tickDeathTip(a.mesh, tip, timeSeconds)) {
                    settleCorpsePose(a.mesh);
                    clearDeathTip(a.mesh);
                }
            } else if (deathClip) {
                const wx = a.unit.world.x + a.mesh.position.x;
                const wz = a.unit.world.z + a.mesh.position.z;
                deathClip.groundY = worldHeightAt(wx, wz) + GROUND_UNIT_Y;
                if (!tickDeathClip(a.mesh, deathClip, timeSeconds)) {
                    // Flat from the clip; hills only via alignSettledCorpse.
                    settleCorpseFlat(a.mesh);
                    clearDeathClip(a.mesh);
                }
            } else if (a.mesh.userData.hammerCrushed) {
                // Keep the 4% pancake on the lawn (not sunk like standing feet)
                const wx = a.unit.world.x + a.mesh.position.x;
                const wz = a.unit.world.z + a.mesh.position.z;
                const gy = worldHeightAt(wx, wz) + HAMMER_CRUSH_SEAT_Y;
                a.mesh.position.y = gy;
                const crush = a.mesh.userData.buildingCollapse as BuildingCollapseState | undefined;
                if (crush) crush.startY = gy;
                // a pancake's own collapse squash still plays out in the structure loop
                if (!crush) a.mesh.userData.corpseFitted = true;
            } else {
                // Settled wreck: hug terrain height + slope — once (see corpseFitted above); a big
                // body (corpseSink) settles into the ground first, then is left
                const wx = a.unit.world.x + a.mesh.position.x;
                const wz = a.unit.world.z + a.mesh.position.z;
                const sink = this.corpseSinkOf(a);
                const from = (a.mesh.userData.sinkFrom as number | undefined) ?? (a.mesh.userData.sinkFrom = timeSeconds);
                const k = sink > 0 ? Math.min(1, Math.max(0, (timeSeconds - from) / CORPSE_SINK_SECONDS)) : 1;
                alignSettledCorpse(a.mesh, wx, wz, worldHeightAt(wx, wz) + GROUND_UNIT_Y - sink * k * (2 - k));
                if (k >= 1) {
                    a.mesh.userData.corpseFitted = true;
                    delete a.mesh.userData.sinkFrom;
                }
            }
            if (usesWingFlapModel(a.unit.type.modelId ?? a.unit.type.id) && a.mesh.userData.instanced) {
                setCrowWingDeathSplay(
                    a.mesh,
                    crowWingDeathSplay(timeSeconds, fall, tip),
                );
            }
        }
        // Destroyed structures settle into rubble; hammer-crushed units pancake
        for (const a of this.actors) {
            if (a.alive) continue;
            const collapse = a.mesh.userData.buildingCollapse as BuildingCollapseState | undefined;
            if (a.mesh.userData.hammerCrushed) {
                // structures skip the dead-mech loop above — seat pancakes here too
                const wx = a.unit.world.x + a.mesh.position.x;
                const wz = a.unit.world.z + a.mesh.position.z;
                const gy = worldHeightAt(wx, wz) + HAMMER_CRUSH_SEAT_Y;
                if (collapse) collapse.startY = gy;
                else a.mesh.position.y = gy;
            }
            if (!collapse) continue;
            if (!a.unit.type.structure && !a.mesh.userData.hammerCrushed) continue;
            if (!tickBuildingCollapse(a.mesh, collapse, timeSeconds)) {
                clearBuildingCollapse(a.mesh);
            }
        }
        return crashLands;
    }

    /**
     * Procedural, render-only motion layered on the interpolated mesh: a walk
     * bob/sway while moving and a recoil kick when the unit fires. Never touched
     * by the deterministic step — safe to be frame-rate/wall-clock driven.
     */
    private animateActor(a: Actor, timeSeconds: number): void {
        // fire detection: the sim bumps cooldown UP by attackInterval on a shot,
        // otherwise it counts down — so an increase means "just fired".
        const prevCd = a.prevCooldown ?? a.cooldown;
        const skin = a.mesh.userData.instancedSkin ? instancedSkinOf(a.unit.type.modelId ?? a.unit.type.id) : null;
        // A wind-up clip is timed so its blow lands with the damage. The damage comes when the
        // engaged cooldown runs out, plus meleeHitDelay — a render-only guess: if the target dies
        // first, the swing plays at nothing. Short on time (a first strike) → start partway in.
        // beam units (conversion ray, prism) channel instead of firing shots: hold the attack pose
        if (skin && (a.unit.type.convertRay || a.unit.type.rampBeam)) {
            holdInstancedSkinBeam(a.mesh, skin, a.alive && a.convertRayActive);
        }
        // a flamethrower pours on: brace into the fire clip's flame, hold it while it pours
        if (skin && a.unit.type.flame) {
            holdInstancedSkinBeam(a.mesh, skin, a.alive && a.flameStart >= 0, Math.max(0, a.flameStart - this.elapsed));
        }
        // a heal pulse: the caster prays (its heal clip) — not out of a held beam
        if (a.healCastAt !== undefined && a.healCastAt !== a.healCastShown) {
            a.healCastShown = a.healCastAt;
            if (skin?.clips.heal && a.alive && !a.convertRayActive) playInstancedSkinOnce(a.mesh, 'heal', skin);
        }
        // a rolling tower lets its hatch down (the fire clip, held) while its bridge lies on a wall
        if (skin && a.unit.type.bridge) {
            holdInstancedSkinBeam(a.mesh, skin, a.alive && this.crossings.some((c) => c.host === a));
        }
        const hitDelay = a.unit.type.meleeHitDelay ?? 0;
        if (a.cooldown < prevCd - 1e-6) a.skinCountingDown = true;
        if (
            skin &&
            skin.fireLead > 0 &&
            a.skinCountingDown &&
            !a.skinFireStarted &&
            a.cooldown > 0 &&
            a.cooldown + hitDelay <= skin.fireLead
        ) {
            playInstancedSkinFire(a.mesh, skin, a.cooldown + hitDelay);
            a.skinFireStarted = true;
        }
        if (a.cooldown > prevCd + 1e-4) {
            a.recoil = 1;
            if (a.mesh.userData.animated) playUnitFireAnim(a.mesh);
            // not started ahead (no lead, or the attack came sooner than predicted): the blow is
            // still meleeHitDelay away — time it to that
            if (skin && !a.skinFireStarted && !a.unit.type.bridge) playInstancedSkinFire(a.mesh, skin, hitDelay);
            a.skinFireStarted = false;
            a.skinCountingDown = false;
        }
        a.prevCooldown = a.cooldown;
        const recoil = a.recoil ?? 0;

        // Fraction of UnitType.speed actually traveled this step (0 idle, ~1
        // full, ~0.1 when stunned). Same idea as skinned walk timeScale.
        const stepDt = this.prevStepDt || BattleSim.STEP;
        const nominal = a.unit.type.speed * stepDt;
        // a wall crawler on a face walks it, up or down (its feet cover the stone, not the ground)
        const stepDist = a.crawlDir ? nominal * CRAWL_CLIMB_SPEED : Math.hypot(a.x - a.prevX, a.z - a.prevZ);
        // a rider is carried (Actor.ride): it stands in the basket, it doesn't walk
        const moving = nominal > 1e-6 && !a.ride ? Math.min(1, stepDist / nominal) : 0;
        const yaw = a.mesh.rotation.y;

        // ground units stride, roll, and lean forward as they walk; flyers keep
        // their own altitude handling. Skinned/animated units get their gait
        // from the skeleton, so only apply the procedural bob to the rest.
        if (a.altitude === 0) {
            // sample under the footprint (max of a ring) at the RENDERED xz so
            // walkers clear the uphill side of mounds instead of sinking in.
            // Slight negative seat: strong ground normals make the lawn look
            // higher than the mesh, so a tiny sink kills the hover look.
            // worldHeightAt (board relief + outer world) instead of the board-only
            // groundSupportAt — otherwise a marching horde actor spawned outside
            // the board renders flat against sloped/hilly outer terrain. Purely
            // cosmetic (mesh.position.y only): the sim itself walks the flat
            // plane (see feetY), so this can't affect determinism.
            let groundY = worldHeightAt(a.rx, a.rz) + GROUND_UNIT_Y;
            // flung out of a bursting body: on its arc over the ground
            const burst = a.burst && a.alive ? a.burst : null;
            if (burst) groundY += Math.max(0, burst.prevY + (burst.y - burst.prevY) * this.alpha);
            // a living boat floats on the water (a sunk one goes down to the bed)
            if (a.unit.type.boat && a.alive) groundY = Math.max(groundY, BOAT_KEEL_Y + Math.sin(timeSeconds * 1.3 + a.index) * 0.03);
            // a wall crawler up a wall or a building: on its face or its top, nose to the slope
            const crawl = a.unit.type.wallCrawler && a.alive && !burst ? this.crawlPose(a, groundY, Math.max(0, Math.min(0.1, timeSeconds - (a.fallClock ?? timeSeconds)))) : null;
            if (crawl) groundY = crawl.y;
            // the ground dropped away under it (the ice melted): it falls in, it doesn't snap down
            // (a wall crawler climbs down: it doesn't drop)
            const shown = a.shownGroundY;
            const fallDt = Math.max(0, Math.min(0.1, timeSeconds - (a.fallClock ?? timeSeconds)));
            if (!crawl && !burst && shown !== undefined && (groundY < shown - FALL_FROM || (a.fallSpeed ?? 0) > 0) && groundY < shown) {
                a.fallSpeed = (a.fallSpeed ?? 0) + FALL_GRAVITY * fallDt;
                groundY = Math.max(groundY, shown - a.fallSpeed * fallDt);
                if (groundY <= worldHeightAt(a.rx, a.rz) + GROUND_UNIT_Y) a.fallSpeed = 0;
            } else a.fallSpeed = 0;
            a.shownGroundY = groundY;
            a.fallClock = timeSeconds;
            if (!a.mesh.userData.animated && (!a.mesh.userData.instancedSkin || (a.unit.type.walkWobble && !crawl))) {
                const lean = a.unit.type.walkLean ?? 1;
                const cadence = a.unit.type.walkCadence ?? 1;
                // Integrate on render frames (not SIM_HZ) — stepping phase only
                // on sim ticks made lean hold then jump (~4 frames at 60fps).
                const last = a.gaitTime ?? timeSeconds;
                const dt = Math.max(0, Math.min(0.1, timeSeconds - last));
                a.gaitTime = timeSeconds;
                // (quicker steps when it is faster than its own speed; the sway stays as wide)
                const pace = moving > 0 ? Math.min(MAX_GAIT_RATIO, stepDist / nominal) : 0;
                a.gaitPhase = (a.gaitPhase ?? 0) + dt * 9 * cadence * pace;
                const gait = Math.sin((a.gaitPhase ?? 0) + a.index);
                a.mesh.position.y =
                    groundY + Math.abs(gait) * 0.16 * lean * moving + recoil * 0.06;
                a.mesh.rotation.z = gait * 0.06 * lean * moving; // side-to-side roll
                // slight lean — walkLean can push dwarves harder; base stays small
                // (a rolling frame — walkWobble — rocks side to side only, it doesn't lean into it)
                a.mesh.rotation.x = a.unit.type.walkWobble ? 0 : -0.06 * lean * moving;
            } else {
                const conform = skin ? groundConformOf(a.unit.type.modelId ?? a.unit.type.id) : null;
                // (falling: the plain fall above — the ground it would fit lies below it yet)
                if (crawl) {
                    a.mesh.position.y = groundY;
                    a.mesh.rotation.order = 'YXZ';
                    a.mesh.rotation.x = crawl.pitch;
                } else if (conform && skin && a.alive && !(a.fallSpeed ?? 0)) conformToGround(a.mesh, conform, skin, a.rx, a.rz, GROUND_UNIT_Y);
                else a.mesh.position.y = groundY;
            }
            if (a.climb) {
                // up the ladder (or through the tower), across, then a drop off the far side — by where it is shown
                const c = a.climb.cross;
                const len = crossingLength(c);
                const s = ((a.rx - c.ax) * (c.bx - c.ax) + (a.rz - c.az) * (c.bz - c.az)) / len;
                const up = Math.min(1, Math.max(0, (s - c.footAt) / (c.wallAt - c.footAt)));
                const fall = Math.min(1, Math.max(0, (s - (len - CLIMB_OFF)) / CLIMB_OFF));
                a.mesh.position.y += c.top * Math.min(up, a.climb.jump ? 1 - fall * fall : 1 - fall);
                if (c.host) {
                    // through the tower, not up its outside: one who set off beside it is drawn
                    // pulled in within its width as it rises (render only — its path stays straight)
                    const nx = (c.bz - c.az) / len;
                    const nz = -(c.bx - c.ax) / len;
                    const lat = (a.rx - c.ax) * nx + (a.rz - c.az) * nz;
                    const keep = Math.max(-CLIMB_SIDE_TOWER, Math.min(CLIMB_SIDE_TOWER, lat));
                    const pull = (keep - lat) * Math.min(1, up * 3) * (1 - fall);
                    a.mesh.position.x += nx * pull;
                    a.mesh.position.z += nz * pull;
                }
            } else if (a.fellAt !== undefined) {
                // off a ladder that was pushed over
                const t = (this.elapsed - a.fellAt) / 0.45;
                if (t < 1) a.mesh.position.y += (a.fellFrom ?? 0) * (1 - t * t);
            }
        } else {
            // climb from deployment hover (ground + DEPLOY_AIR_Y) to the combat
            // air layer via unit.flightLift — battle used to snap to altitude
            // immediately, which read as a teleport especially on hills
            // A pinned pack is already exactly where it belongs — it never
            // climbed out of a deployment hover, so it must not be lerped from
            // one. Without this the Stronghold archer's lift stays 0 (tickFlight
            // only ramps real flyers) and the climb resolves to ground level:
            // he renders inside his own keep and shoots from in there.
            const lift = a.unit.pinnedY != null ? 1 : a.unit.flightLift;
            const fromY = worldHeightAt(a.rx, a.rz) + DEPLOY_AIR_Y;
            // Free-flight altitude changes every sim step — lerp like xz or it
            // stutters at SIM_HZ. Layer flyers keep a fixed ceiling so raw is fine.
            // (a rider rises and falls with its carrier on the hills: lerped too)
            const alt = a.unit.type.freeFlight || a.ride || a.unit.type.strafe?.runs || a.iceFallAlt !== undefined
                ? a.prevAltitude + (a.altitude - a.prevAltitude) * this.alpha
                : a.altitude;
            const hoverY = fromY + (alt - fromY) * lift;
            const groundY = worldHeightAt(a.rx, a.rz) + GROUND_UNIT_Y;
            // age uses leftover-step alpha so the dive is smooth between sim ticks.
            // Do not treat age≈0 as “done” — that used to clear the slam on the
            // same frame it started, so the mesh never left hover height.
            const stompAge =
                a.stompAt == null ? -1 : this.elapsed - a.stompAt + this.alpha * BattleSim.STEP;
            const stomp = flyerStomp(stompAge);
            let destX = a.stompTx ?? a.rx;
            let destZ = a.stompTz ?? a.rz;
            let destY = a.stompAir ? (a.stompTy ?? hoverY) : groundY;
            if (a.stompAir && a.stompVictim?.alive) {
                destX = a.stompVictim.rx;
                destZ = a.stompVictim.rz;
                destY = a.stompVictim.footY + a.stompVictim.unit.type.meshScale * 0.55;
            }
            // Idle hover sway — for things that actually hover. A pinned pack is
            // standing on stone, and lift is 1 for it by construction, so
            // without this exclusion it drifts a third of a unit up and down
            // on its own battlement.
            const hoverBob =
                a.unit.pinnedY != null || stomp.drop >= 0.02
                    ? 0
                    : Math.sin(timeSeconds * 2 + a.index) *
                      (a.unit.type.freeFlight ? 0.12 : 0.35) *
                      lift;
            a.mesh.position.y = hoverY + (destY - hoverY) * stomp.drop + hoverBob;
            if (a.stompAir && stomp.drop > 0.01) {
                a.mesh.position.x += (destX - a.rx) * stomp.drop;
                a.mesh.position.z += (destZ - a.rz) * stomp.drop;
            }
            if (a.stompAt != null) {
                a.mesh.rotation.x = (a.stompAir ? -0.4 : -0.22) * stomp.drop;
                const baseScale = a.unit.visualMeshScale();
                a.mesh.scale.set(baseScale, baseScale * (1 - 0.12 * stomp.squash), baseScale);
                if (stompAge >= FLYER_STOMP_TOTAL) {
                    a.stompAt = undefined;
                    a.stompAir = false;
                    a.stompVictim = undefined;
                }
            } else if (a.unit.type.freeFlight) {
                const pitch =
                    a.prevFlightPitch + (a.flightPitch - a.prevFlightPitch) * this.alpha;
                a.mesh.rotation.x = pitch;
            } else if (a.unit.type.strafe && a.unit.type.flame) {
                // (about its own crosswise axis, whichever way it flies)
                a.mesh.rotation.order = 'YXZ';
                a.mesh.rotation.x = this.breathPitchOf(a, timeSeconds);
                if (a.unit.type.strafe.runs && a.alive) {
                    // attack runs: nose up as it climbs, down as it dives; rolled into its turns
                    const step = this.prevStepDt || BattleSim.STEP;
                    const climb = (a.altitude - a.prevAltitude) / step;
                    const ahead = Math.max(1, this.statsOf(a).speed);
                    a.mesh.rotation.x += Math.max(-RUN_PITCH_MAX, Math.min(RUN_PITCH_MAX, Math.atan2(climb, ahead)));
                    const turnRate = wrapPi(a.facing - a.prevFacing) / step;
                    const wantBank = Math.max(-RUN_BANK_MAX, Math.min(RUN_BANK_MAX, turnRate * RUN_BANK_PER_TURN));
                    const was = a.bankShown ?? 0;
                    a.bankShown = was + (wantBank - was) * 0.08;
                    a.mesh.rotation.z = a.bankShown;
                }
            }
        }

        // summon entrance (render-only): ground mechs rise out of the soil,
        // flyers dive in from high above — eased over the first moments; the
        // continuous render clock keeps it smooth between sim steps
        if (a.appearAt > 0 && a.appeared) {
            const dur = a.altitude > 0 ? SUMMON_DIVE_SECONDS : SUMMON_RISE_SECONDS;
            const t = (this.renderElapsed - a.appearAt) / dur;
            if (t >= 0 && t < 1) {
                const ease = 1 - (1 - t) * (1 - t); // fast start, soft landing
                if (a.altitude === 0) {
                    a.mesh.position.y -= (1 - ease) * 2.6; // still buried below
                    a.mesh.rotation.z = 0; // no walk roll while emerging
                } else {
                    a.mesh.position.y += (1 - ease) * 16; // swooping down
                }
            }
        }

        if (a.digTaken !== undefined && a.altitude === 0) this.poseDigger(a, timeSeconds, moving);

        // recoil kicks the unit backward along its facing, then decays.
        // Skip the shove while a flyer is slamming — the dive is the hit.
        const stomping = (a.stompAt ?? -1e9) > this.elapsed - FLYER_STOMP_TOTAL;
        if (recoil > 0.01 && !stomping) {
            a.mesh.position.x += Math.sin(yaw) * recoil * 0.3;
            a.mesh.position.z += Math.cos(yaw) * recoil * 0.3;
            a.recoil = recoil * 0.8;
        } else if (recoil > 0.01 && stomping) {
            a.recoil = recoil * 0.8;
        } else {
            a.recoil = 0;
        }

        // blast impulse (stones / meteor / hammer) — radial shove, frame-decayed
        const ix = a.impulseX ?? 0;
        const iz = a.impulseZ ?? 0;
        if (Math.hypot(ix, iz) > 0.008) {
            a.mesh.position.x += ix;
            a.mesh.position.z += iz;
            a.impulseX = ix * 0.82;
            a.impulseZ = iz * 0.82;
        } else {
            a.impulseX = 0;
            a.impulseZ = 0;
        }

        if (skin) {
            const dead = !a.alive || !!a.mesh.userData.dead;
            if (a.unit.type.flying) {
                driveFlyerSkin(
                    a.mesh,
                    { dead, inDeployment: false, flightLift: a.unit.flightLift, altitude: a.altitude, moving, speedRatio: nominal > 1e-6 ? stepDist / nominal : 0 },
                    skin,
                );
            } else {
                // turning on the spot steps too: its feet travel the turn's arc (about twice its
                // collision radius out), so the legs walk instead of the body sliding round on them
                const turnArc = Math.abs(wrapPi(a.facing - a.prevFacing)) * a.radius * TURN_STEP_REACH;
                const speedRatio = nominal > 1e-6 ? ((a.ride ? 0 : stepDist) + turnArc) / nominal : 0;
                driveGroundSkin(a.mesh, { dead, moving, speedRatio, airborne: a.altitude > 0, rate: skinWalkRate(skin, a.unit.type.speed, a.mesh.scale.x, walkRateAtFullSpeed(a.unit.type)) }, skin);
            }
        }
        if (usesWingFlapModel(a.unit.type.modelId ?? a.unit.type.id) && a.mesh.userData.instanced) {
            setCrowWingRestOnProxy(a.mesh, 0);
            setCrowWingRateOnProxy(
                a.mesh,
                computeCrowWingRate({
                    dead: !a.alive || !!a.mesh.userData.dead,
                    inDeployment: false,
                    flightLift: a.unit.flightLift,
                    altitude: a.altitude,
                    moving,
                }),
            );
        }
    }

    /**
     * Render: a digger sinks into the ground while dug in and climbs out to fight (eased), and
     * throws up earth — a little as it digs along, a burst as it goes down or comes up (digDirt).
     */
    private poseDigger(a: Actor, timeSeconds: number, moving: number): void {
        const dt = Math.max(0, Math.min(0.1, timeSeconds - (a.digClock ?? timeSeconds)));
        a.digClock = timeSeconds;
        const want = a.alive && a.burrowed ? 1 : 0;
        const was = a.digShown ?? 0;
        const now = want > was ? Math.min(want, was + dt / DIG_SINK_SECONDS) : Math.max(want, was - dt / DIG_UP_SECONDS);
        a.digShown = now;
        if (now > 0) {
            const ease = now * now * (3 - 2 * now);
            const height = (a.unit.type.height ?? a.unit.type.collisionRadius * 4) * a.unit.visualMeshScale();
            a.mesh.position.y -= ease * DIG_SINK * height;
            a.mesh.rotation.z = 0; // no walk roll in the earth
        }
        if (!a.alive || this.digDirt.length > 512) return;
        const x = a.mesh.position.x;
        const z = a.mesh.position.z;
        if ((was < 0.5) !== (now < 0.5)) this.digDirt.push({ x, y: worldHeightAt(x, z), z, big: true });
        else if (now >= 0.5 && moving > 0.2 && timeSeconds - (a.digDirtAt ?? -Infinity) >= DIG_DIRT_EVERY) {
            a.digDirtAt = timeSeconds;
            this.digDirt.push({ x, y: worldHeightAt(x, z), z, big: false });
        }
    }

    /**
     * Render: a strafing flyer breathing (UnitType.flame) dips its nose toward where its breath comes
     * down — BREATH_PITCH_SHARE of the way's slope, eased in and out; level again when it stops.
     */
    private breathPitchOf(a: Actor, timeSeconds: number): number {
        const dt = Math.max(0, Math.min(0.1, timeSeconds - (a.breathPitchAt ?? timeSeconds)));
        a.breathPitchAt = timeSeconds;
        let want = 0;
        if (a.alive && a.flameStart >= 0 && this.elapsed >= a.flameStart && a.flameDist > 0) {
            const out = Math.max(1, a.flameDist - this.flameSnout(a));
            want = -Math.min(BREATH_PITCH_MAX, Math.atan2(a.altitude, out) * BREATH_PITCH_SHARE);
        }
        const was = a.breathPitch ?? 0;
        a.breathPitch = was + (want - was) * Math.min(1, dt / BREATH_PITCH_EASE);
        return a.breathPitch;
    }

    /** render: where diggers threw up earth since the game last took it (takeDigDirt) */
    private readonly digDirt: { x: number; y: number; z: number; big: boolean }[] = [];

    /** render: the earth the diggers threw up since last asked */
    takeDigDirt(): { x: number; y: number; z: number; big: boolean }[] {
        return this.digDirt.splice(0);
    }

    isSpawning(a: Actor): boolean {
        return a.spawnUntil > this.elapsed + 1e-9;
    }

    /** hp ramps 1 → max during flank spawn; finishes with full hp if undamaged */
    /** 0 → 1 across the post-freeze spawn window */
    private spawnProgress(a: Actor): number {
        const duration = a.spawnUntil - BATTLE_START_FREEZE;
        if (duration <= 0) return 1;
        return Math.min(1, Math.max(0, (this.elapsed - BATTLE_START_FREEZE) / duration));
    }

    private updateFlankSpawning(): void {
        for (const a of this.actors) {
            if (a.spawnUntil <= 0) continue;
            if (this.elapsed >= a.spawnUntil) {
                if (!a.spawnDamaged && a.alive) a.hp = a.maxHp;
                a.spawnUntil = 0; // must clear BEFORE the aura pass (isSpawning)
                // Abilities start only now that the unit has actually arrived:
                // it can receive the golden aura, and — if it IS a golden
                // ballista — it starts granting to allies around it.
                if (this.goldenAuraApplied && a.alive) {
                    this.applyGoldenAura(a);
                    this.applyGoldenAura(undefined, a);
                }
                continue;
            }
            const ceiling = 1 + (a.maxHp - 1) * this.spawnProgress(a);
            if (!a.spawnDamaged) a.hp = ceiling;
        }
    }

    /** hp/damage multiplier from a pack's veterancy level (linear: level N = N × base at bonus 1) */
    private levelMult(unit: Unit): number {
        return 1 + (unit.level - 1) * this.config.leveling.statBonusPerLevel;
    }

    /**
     * Kill XP: the victim's supply value goes to the killer's pack. Leveling
     * itself is a deployment-phase PURCHASE, never automatic — banked XP is
     * capped at exactly one pending level.
     */
    private grantXp(killer: Unit, victim: Actor): void {
        const { leveling, costOf } = this.config;
        if (killer.level >= leveling.maxLevel) return;
        const value =
            victim.unit.type.xpValue ?? costOf(victim.unit.type) / victim.unit.members.length;
        if (value <= 0) return;
        // must match actions.ts xpThresholdFor, or a pack banks XP it can never spend
        const threshold = levelBasisOf(killer.type) * leveling.xpThresholdFactor * killer.level;
        killer.xp = Math.min(killer.xp + value, threshold);
    }

    /**
     * A crushOnKill killer flattens this victim: grounded, not a structure, and
     * clearly smaller than the killer (an ogre doesn't pancake another ogre).
     * Reads only unit data, so every peer decides the same.
     */
    private crushedByKiller(target: Actor, killer: Unit | null): boolean {
        if (!killer?.type.crushOnKill) return false;
        const t = target.unit.type;
        if (t.structure || t.flying) return false;
        return t.collisionRadius < killer.type.collisionRadius * 0.8;
    }

    /** {@link UnitType.corpseSink}: how deep (world units) its corpse lies in the ground */
    private corpseSinkOf(a: Actor): number {
        const share = a.unit.type.corpseSink;
        const sink = share ? share * getUnitVisualHeight(a.unit.type.modelId ?? a.unit.type.id) * a.unit.visualHeightScale() : 0;
        // on the mesh too: the game's own dead ticker (game.ts, also after the battle) lays it the same
        if (sink > 0) a.mesh.userData.corpseSink = sink;
        else delete a.mesh.userData.corpseSink;
        return sink;
    }

    /**
     * A flyer shot down: how far it drifts as it falls — the killing shot's knock (crashKnockPower
     * along it) plus its own speed carried on (AIR_DEATH_MOMENTUM of its fall time) — and how high a
     * shot from below jerks it first. A {@link UnitType.crashDamage} flyer is queued to hit where it
     * lands, when the fall (deathFall's duration rule) brings it down. Sim state, det math.
     */
    private airCrash(target: Actor, dealt: number, knockDir?: { x: number; z: number }): { dx: number; dz: number; lift: number; dur?: number } {
        let dx = 0;
        let dz = 0;
        let lift = 0;
        if (knockDir && dealt > 0) {
            const len = hypot(knockDir.x, knockDir.z);
            const power = crashKnockPower(dealt, target.maxHp);
            if (len > 1e-6) {
                dx = (knockDir.x / len) * MAX_CRASH_DRIFT * power * this.knockScale;
                dz = (knockDir.z / len) * MAX_CRASH_DRIFT * power * this.knockScale;
            }
            // a shot from below jerks it up first, as hard as it knocks
            if (this.knockUp > 0) lift = this.knockUp * AIR_DEATH_KNOCK_LIFT * (0.4 + 0.6 * power);
        }
        const drop = Math.max(0, target.altitude - simGroundHeightAt(target.x, target.z));
        const step = this.prevStepDt || BattleSim.STEP;
        // a big flyer on attack runs (the dragon) falls its whole height, not in a blink: it sails
        // on a long way as it comes down
        const big = !!target.unit.type.strafe;
        const dur = big ? Math.max(deathFallDuration(drop), Math.sqrt((2 * drop) / BIG_FALL_GRAVITY)) : undefined;
        const fallFor = (dur ?? deathFallDuration(drop)) * AIR_DEATH_MOMENTUM;
        dx += (target.mvX / step) * fallFor;
        dz += (target.mvZ / step) * fallFor;
        const cd = target.unit.type.crashDamage;
        if (cd) {
            // beginDeathFall's duration: the drop, the drift, the jerk up
            const fall = dur ?? deathFallDuration(drop) + Math.min(0.55, hypot(dx, dz) * 0.012) + Math.sqrt(Math.max(0, lift)) * 0.16;
            this.crashes.push({ at: this.elapsed + fall, x: target.x + dx, z: target.z + dz, source: target.unit, damage: cd.damage, radius: cd.radius });
        }
        return { dx, dz, lift, dur };
    }

    /** {@link UnitType.crashDamage}: the flyers coming down now hit everything on the ground under them, both sides */
    private stepCrashes(): void {
        for (let i = 0; i < this.crashes.length; ) {
            const c = this.crashes[i]!;
            if (this.elapsed < c.at - 1e-9) {
                i++;
                continue;
            }
            this.crashes.splice(i, 1);
            this.hitSeq++;
            for (const b of this.actors) {
                if (!b.alive || this.airborne(b) || b.unit === c.source) continue;
                // a wall or a building: by its nearest stone
                const p = this.aimAt(b, c.x, c.z);
                const r = c.radius + (b.unit.type.structure ? 0 : b.radius);
                const ddx = p.x - c.x;
                const ddz = p.z - c.z;
                if (ddx * ddx + ddz * ddz > r * r) continue;
                this.knockScale = CRASH_KNOCK_SCALE;
                this.applyDamage(c.source, b, c.damage * this.damageTakenMult(b), { x: ddx, z: ddz }, 'direct');
                this.knockScale = 1;
            }
        }
    }

    /**
     * Where a flingKills killer throws this victim (the drift and the arc's height), or null:
     * grounded, not a structure, clearly smaller than the killer. Render-only — the distance
     * varies a little per body so a crowd doesn't land in a line.
     */
    private flungByKiller(
        target: Actor,
        killer: Unit | null,
        knockDir?: { x: number; z: number },
    ): { x: number; z: number; height: number; bolt: boolean } | null {
        const fling = killer?.type.flingKills;
        if (!fling || !knockDir) return null;
        const t = target.unit.type;
        if (t.structure || t.flying || t.collisionRadius >= killer.type.collisionRadius * 0.8) return null;
        let dx = knockDir.x;
        let dz = knockDir.z;
        let len = hypot(dx, dz);
        if (len < 1e-6) return null;
        if (fling.alongHeading) {
            // mostly the way the killer faces, a quarter off the blow (so a crowd fans out a little)
            const ka = this.actors.find((x) => x.unit === killer);
            if (ka) {
                dx = -detSin(ka.facing) * 3 + dx / len;
                dz = -detCos(ka.facing) * 3 + dz / len;
                len = hypot(dx, dz);
                if (len < 1e-6) return null;
            }
        }
        const k = (0.7 + ((target.index * 37) % 11) / 20) * fling.distance;
        return { x: (dx / len) * k, z: (dz / len) * k, height: fling.height * (0.8 + ((target.index * 13) % 5) / 10), bolt: fling.style === 'bolt' };
    }

    /** {@link UnitType.carryKills}: the killer's body that takes this victim up, or null */
    private carrierOf(target: Actor, killer: Unit | null): Actor | null {
        if (!killer?.type.carryKills) return null;
        const t = target.unit.type;
        if (t.structure || t.flying || t.collisionRadius >= killer.type.collisionRadius * 0.8) return null;
        // the body of its pack nearest the victim (a pair of whelps: the one that bit)
        let best: Actor | null = null;
        let bestD = Infinity;
        for (const a of this.membersOf.get(killer) ?? []) {
            if (!a.alive) continue;
            const d = hypot(a.x - target.x, a.z - target.z);
            if (d < bestD) (bestD = d), (best = a);
        }
        return best;
    }

    /**
     * {@link UnitType.impaleKills}: the killer's body that takes this victim up on its tusks, or
     * null — rare, only one at a time, and only if it died right in front of the tusks.
     */
    private impalerOf(target: Actor, killer: Unit | null): Actor | null {
        const im = killer?.type.impaleKills;
        if (!im) return null;
        const t = target.unit.type;
        if (t.structure || t.flying || t.collisionRadius > im.maxRadius) return null;
        // a fixed roll per victim and moment: the same on every client, no RNG drawn
        const roll = (((target.index + 1) * 2654435761 + Math.round(this.elapsed * 20) * 40503) >>> 0) % 1000;
        if (roll >= im.chance * 1000) return null;
        for (const a of this.membersOf.get(killer!) ?? []) {
            if (!a.alive || (a.goreBusyUntil ?? 0) > this.elapsed) continue;
            const fx = -detSin(a.facing);
            const fz = -detCos(a.facing);
            const dx = target.x - a.x;
            const dz = target.z - a.z;
            const ahead = dx * fx + dz * fz;
            const side = Math.abs(dx * fz - dz * fx);
            if (ahead < a.unit.type.collisionRadius * 0.8 || ahead > a.unit.type.collisionRadius + a.unit.type.range + 2) continue;
            if (side > im.side) continue;
            a.goreBusyUntil = this.elapsed + im.seconds + 0.5;
            return a;
        }
        return null;
    }

    private kill(
        target: Actor,
        killer: Unit | null,
        dealt = 0,
        knockDir?: { x: number; z: number },
        /** force the heavy gore burst a large pack gets — see the `big` event field */
        violent = false,
        /**
         * Flattened by its own keep coming down, rather than destroyed by an
         * enemy. The building still falls, but none of the bookkeeping a real
         * kill carries applies — nobody earned this.
         */
        razed = false,
    ): void {
        if (killer) killer.kills++;
        // no XP for executing a still-spawning pack — it never fully arrived
        if (killer && !target.unit.type.structure && !this.isSpawning(target)) {
            this.grantXp(killer, target);
            if (!target.unit.type.extra) {
                const specs = this.onKillByUnit.get(killer);
                if (specs) {
                    for (const spec of specs) {
                        const n = this.onKillSpawnSeq++;
                        const ang = n * 2.399963229728653;
                        this.pendingOnKillSpawns.push({
                            parent: killer,
                            typeId: spec.typeId,
                            x: target.x + detCos(ang) * 1.15,
                            z: target.z + detSin(ang) * 1.15,
                        });
                    }
                }
                // onKillHeal: fraction of victim max HP, shared across the killer's pack
                for (const tech of techsForUnit(
                    killer.type,
                    this.config.types,
                    this.config.loadoutOf(killer.seat),
                )) {
                    if (!tech.onKillHeal) continue;
                    if (!this.config.hasTech(killer.seat, killer.type.id, tech.id)) continue;
                    this.healPack(killer, target.maxHp * tech.onKillHeal.ofVictimMaxHp);
                }
            }
        }
        target.alive = false;
        this.applyOnDeathTalents(target);
        const t = target.unit.type;
        // burned to death on the ground: no gore — it chars and slumps flat (see the crush branch)
        const charred = this.burningKill && !t.structure && !t.flying && target.altitude <= 0;
        // killed frozen solid: no gore — it bursts into ice and an icy body falls (render only)
        // a heavy ground body falling over (crashDamage.fall): it lands on what stands by it —
        // however it dies (the shown fall may differ: the sim keeps to its death clip's side)
        const fallen = target.altitude <= 0 && !t.structure ? t.crashDamage?.fall : undefined;
        if (fallen && t.crashDamage) {
            // its left, facing (−sin, −cos): (fz, −fx)
            this.crashes.push({
                at: this.elapsed + fallen.at,
                x: target.x - detCos(target.facing) * fallen.left,
                z: target.z + detSin(target.facing) * fallen.left,
                source: target.unit,
                damage: t.crashDamage.damage,
                radius: t.crashDamage.radius,
            });
        }
        const frozenKill = !t.structure && !charred && !this.drowningKill && this.isFrozen(target);
        // gone under in water: no gore — it lies on the bed (the tip-over below, at the ground there)
        const wear = charred ? 'ash' : this.drowningKill || frozenKill ? 'none' : resolveDeathWear(t);
        // normalize the killing-blow direction so death gore jets along it
        const klen = knockDir ? hypot(knockDir.x, knockDir.z) : 0;
        const structureHeight = t.structure
            ? Math.max(2.5, getUnitVisualHeight(target.unit.shownModelId) * target.unit.visualMeshScale())
            : undefined;
        this.events.push({
            kind: 'death',
            x: target.x,
            // erupt from the torso (footY tracks ground + altitude), not the feet
            y: this.bodyY(target, 1.3),
            z: target.z,
            big: violent || target.radius >= 2 || !!t.structure,
            fling: violent ? COLLAPSE_GORE_FLING : razed ? COLLAPSE_DEBRIS_FLING : undefined,
            wear,
            structure: !!t.structure,
            unitTypeId: t.id,
            structureHeight,
            structureRadius: t.structure ? target.radius : undefined,
            blood: wear === 'blood' ? bloodColorOf(t) : undefined,
            ashScorch: charred ? CHARRED_SCORCH : wear === 'ash' ? t.deathAshScorch : undefined,
            ...(charred ? { charred: true } : {}),
            ...(charred && this.acidKill ? { acid: true as const } : {}),
            ...(frozenKill ? { frozen: true as const, size: target.radius } : {}),
            // a heavy body hits the ground as it falls: a dust ring (render only)
            ...(!t.structure && target.altitude <= 0 && target.radius >= 2.2 && !this.drowningKill ? { thud: target.radius } : {}),
            dx: klen > 1e-6 ? knockDir!.x / klen : undefined,
            dz: klen > 1e-6 ? knockDir!.z / klen : undefined,
            bloodScale:
                wear === 'blood'
                    ? (t.bloodScale ?? 1) * (this.crushingHammer ? 1.25 : 1) * (this.crushingVehicle ? 0.6 : 1) // squashed: most of it flies off (see the side stains)
                    : undefined,
            ...(this.crushingVehicle && !t.structure ? { squash: this.crushingVehicle } : {}),
        });
        if (t.mount) {
            // its riders fall with it — no killer: the one who felled the carrier earned it
            // (off to the side it rolls to — its knock — else straight off its flank)
            for (const r of this.actors) {
                if (!r.alive || r.ride?.host !== target) continue;
                const ox = r.x - target.x;
                const oz = r.z - target.z;
                const ol = hypot(ox, oz);
                this.kill(r, null, r.maxHp, ol > 1e-3 ? { x: ox / ol, z: oz / ol } : knockDir, true);
            }
        }
        if (t.structure) {
            if (razed) target.unit.razed = true;
            target.unit.markDestroyed(knockDir ?? undefined, {
                crush: this.crushingHammer,
            });
            // Units mounted on this building go down with it. Killed with no
            // killer: the besieger earned the building, not its garrison. Linked
            // by id, not by seat — an ally's archer on a shared keep falls too.
            // They are thrown off outward, away from its middle, as it comes down.
            for (const a of this.actors) {
                if (!a.alive) continue;
                if (a.unit.hostUnitId !== target.unit.id) continue;
                const ox = a.x - target.x;
                const oz = a.z - target.z;
                const ol = hypot(ox, oz);
                const out = ol > 1e-3 ? { x: ox / ol, z: oz / ol } : { x: -detSin(a.facing), z: -detCos(a.facing) };
                this.kill(a, null, a.maxHp, out, true);
            }
            if (this.isDebuffBuilding(target.unit) && !razed) {
                this.towerFellAt.set(target.unit.id, this.elapsed);
                this.extendSeatDebuff(target.unit.seat, target.unit.level);
                // half tower height — tallest collider × meshScale / 2
                const towerTop =
                    Math.max(1, ...t.colliders.map((c) => c.y)) * t.meshScale;
                this.events.push({
                    kind: 'towerDebuff',
                    seat: target.unit.seat,
                    team: target.unit.team,
                    x: target.x,
                    y: target.altitude + towerTop * 0.5,
                    z: target.z,
                    level: target.unit.level,
                });
            }
        } else if (this.crushingHammer || this.crushedByKiller(target, killer) || charred) {
            // Hammer: pancake flat — no tip / crash tumble. A crushOnKill killer
            // (the ogre's club) presses straight down instead: no tumble, top face up.
            // Seat ON the lawn (HAMMER_CRUSH_SEAT_Y), not GROUND_UNIT_Y — 4% flats vanish if sunk
            // a husk lies on its side: lifted by half its (burned thin) width so it rests on the lawn
            const groundY =
                worldHeightAt(target.x, target.z) +
                HAMMER_CRUSH_SEAT_Y +
                (charred && !this.crushingHammer ? target.radius * CHARRED_HUSK.thick * 0.5 : 0);
            clearDeathFall(target.mesh);
            clearDeathTip(target.mesh);
            clearDeathClip(target.mesh);
            clearCorpsePose(target.mesh);
            const tip = groundTipAt(target.x, target.z);
            const husk = charred && !this.crushingHammer;
            const m = target.mesh;
            beginHammerCrush(target.mesh, {
                groundY,
                // the club squashes, the hammer pancakes, fire topples it onto its side
                spin: this.crushingHammer
                    ? hammerCrushSpin(target.index + 17)
                    : husk
                      ? {
                            start: { x: m.rotation.x, y: m.rotation.y, z: m.rotation.z },
                            endYaw: m.rotation.y,
                            face: target.index % 2 === 0 ? 2 : 3,
                        }
                      : undefined,
                thin: this.crushingHammer || husk ? undefined : CLUB_CRUSH_Y,
                wide: this.crushingHammer || husk ? undefined : CLUB_CRUSH_XZ,
                scale: husk
                    ? { x: CHARRED_HUSK.thick, y: CHARRED_HUSK.length, z: CHARRED_HUSK.thick }
                    : undefined,
                endTipX: tip.tipX,
                endTipZ: tip.tipZ,
            });
            target.mesh.userData.dead = true;
            clearBattleTint(target.mesh);
            // black husk: the dead pool draws it charred (UnitInstanceRenderer) until the round resets
            // (eaten by acid: a sickly green husk instead)
            if (charred) target.mesh.userData[this.acidKill ? 'acidCorpse' : 'charred'] = true;
            if (frozenKill) target.mesh.userData.frozenCorpse = true;
            if (usesWingFlapModel(t.modelId ?? t.id)) setCrowWingRateOnProxy(target.mesh, 0);
            // setDead after crush flag so pancakes stay visible even if wrecks are hidden
            getUnitInstanceRenderer()?.setDead(target.mesh);
            target.mesh.visible = true;
        } else {
            // a big body sinks in as it settles (corpseSink — on the mesh, for game.ts's ticker too)
            this.corpseSinkOf(target);
            // tip over along the killing blow (fallback: slight random lean)
            const amount = dealt > 0 ? deathTipAmount(dealt, target.maxHp) : Math.PI * 0.5;
            const tips =
                knockDir && hypot(knockDir.x, knockDir.z) > 1e-6
                    ? deathTipFromKnock(target.facing, knockDir.x, knockDir.z, amount)
                    : {
                          tipX: amount * 0.28,
                          tipZ: (target.index % 2 ? 1 : -1) * (amount + (target.index % 4) * 0.05),
                      };
            // drowned: its height is drownedBodyY's (sinks from where it stood, then floats up)
            if (this.drowningKill) target.mesh.userData.drownStartY = target.mesh.position.y;
            const groundY = this.drowningKill ? ICE_TOP_Y - DROWNED_FLOAT : worldHeightAt(target.x, target.z) + GROUND_UNIT_Y;
            const dropHeight = target.mesh.position.y - groundY;
            // Any unit currently aloft (crow, rocket, Sky Lift wizard, …) tumbles
            // down — do not key only on UnitType.flying or Sky Lift deaths snap
            // to the lawn via beginDeathTip.
            const isAirFlyer = target.altitude > 0;
            // a flingKills killer (the hammerer's spin) throws the small ones off along the blow
            // now and then the oliphant takes one up on its tusks instead
            const impaler = !this.drowningKill && !isAirFlyer ? this.impalerOf(target, killer) : null;
            const fling = !impaler && !this.drowningKill && !isAirFlyer ? this.flungByKiller(target, killer, knockDir) : null;
            // a carryKills killer (the whelps) takes it up first, then throws it
            const carrier = impaler ?? (!fling && !this.drowningKill && !isAirFlyer ? this.carrierOf(target, killer) : null);
            const shouldCrashFall =
                isAirFlyer || !!fling || !!carrier || (target.unit.flightCeiling() > 0 && dropHeight > 0.45);
            let fallStartY = target.mesh.position.y;
            if (shouldCrashFall) {
                if (isAirFlyer) {
                    const fromY = worldHeightAt(target.x, target.z) + DEPLOY_AIR_Y;
                    // posted on a building / riding a carrier: drawn at its full height (syncMeshes' lift 1)
                    const lift = target.unit.pinnedY != null || target.ride ? 1 : target.unit.flightLift;
                    const hoverY = fromY + (target.altitude - fromY) * lift;
                    snapFlyerForDeathFall(target.mesh, hoverY, target.unit.visualMeshScale());
                    fallStartY = hoverY;
                    target.stompAt = undefined;
                    target.stompAir = false;
                    target.stompVictim = undefined;
                }
                // flyers: tumble down; optional knock flings along the killing blow
                let driftX = 0;
                let driftZ = 0;
                let airLift = 0;
                let airDur: number | undefined;
                if (fling) {
                    driftX = fling.x;
                    driftZ = fling.z;
                } else if (isAirFlyer) {
                    // where it comes down — sim state and det math only: a crashDamage flyer hits there
                    const crash = this.airCrash(target, dealt, knockDir);
                    driftX = crash.dx;
                    driftZ = crash.dz;
                    airLift = crash.lift;
                    airDur = crash.dur;
                } else if (knockDir && dealt > 0) {
                    const d = crashDriftFromKnock(dealt, target.maxHp, knockDir.x, knockDir.z);
                    driftX = d.driftX * this.knockScale;
                    driftZ = d.driftZ * this.knockScale;
                }
                // A thrown ground body with a death clip of its own: the clip lays it down — tipping
                // it as well turned it a quarter more, and it landed standing on its head or feet.
                // It only somersaults on the way, and lies as its clip leaves it.
                // (a big flyer — the dragon — with a death clip: the clip rolls it onto its side as it
                // falls; tipped as well, the two cancelled and it landed sitting up)
                const bigOwnFall =
                    isAirFlyer && !!t.strafe && !!target.mesh.userData.instancedSkin && !!instancedSkinOf(t.modelId ?? t.id)?.clips.death;
                const ownFall =
                    bigOwnFall ||
                    !isAirFlyer &&
                    (!!fling || !!carrier) &&
                    ((!!target.mesh.userData.instancedSkin && !!instancedSkinOf(t.modelId ?? t.id)?.clips.death) ||
                        (!!target.mesh.userData.animated && hasUnitDeathAnim(target.mesh)));
                const fall = beginDeathFall(
                    target.mesh,
                    groundY,
                    // a thrown body turns a full somersault on the way before it lies down (a bolt's
                    // victim doesn't: slammed back, over on its back)
                    (fling && !fling.bolt) || carrier ? (ownFall ? 0 : tips.tipZ) + (target.index % 2 ? 1 : -1) * Math.PI * 2 : ownFall ? 0 : tips.tipZ,
                    -1,
                    target.unit.world.x,
                    target.unit.world.z,
                    driftX,
                    driftZ,
                    fallStartY,
                    ownFall ? 0 : tips.tipX,
                    fling?.height ?? airLift,
                );
                if (fling?.bolt) fall.jerk = true;
                // its own fall time (airCrash): it lands when and where the sim has it hit
                if (airDur !== undefined) fall.dur = airDur;
                if (impaler) {
                    const im = impaler.unit.type.impaleKills!;
                    const h = getUnitVisualHeight(t.modelId ?? t.id) * target.unit.visualHeightScale();
                    const it = impaler.unit.type;
                    const skin = impaler.mesh.userData.instancedSkin ? instancedSkinOf(it.modelId ?? it.id) : null;
                    const tip = new Vector3();
                    fall.carry = {
                        seconds: im.seconds,
                        distance: im.distance,
                        height: im.height,
                        // its middle on the tusks, lying across them
                        hang: h * 0.5,
                        tilt: (target.index % 2 ? 1 : -1) * (Math.PI / 2),
                        at: () => {
                            if (!impaler.alive) return null;
                            const dx = -Math.sin(impaler.facing);
                            const dz = -Math.cos(impaler.facing);
                            if (skin && instancedSkinGoreWorld(impaler.mesh, skin, target.index, tip)) return { x: tip.x, y: tip.y, z: tip.z, dx, dz };
                            const r = it.collisionRadius * 1.8;
                            return {
                                x: impaler.unit.world.x + impaler.mesh.position.x + dx * r,
                                y: impaler.mesh.position.y + (it.height ?? 8) * 0.25,
                                z: impaler.unit.world.z + impaler.mesh.position.z + dz * r,
                                dx,
                                dz,
                            };
                        },
                    };
                } else if (carrier) {
                    const ck = carrier.unit.type.carryKills!;
                    const h = getUnitVisualHeight(t.modelId ?? t.id) * target.unit.visualHeightScale();
                    const ct = carrier.unit.type;
                    const skin = carrier.mesh.userData.instancedSkin ? instancedSkinOf(ct.modelId ?? ct.id) : null;
                    const claw = new Vector3();
                    // gripped round its shoulders by the claws (ModelSpec.clutchBones), else under the body
                    const clawed = !!skin?.clutch;
                    fall.carry = {
                        seconds: ck.seconds,
                        distance: ck.distance,
                        height: ck.height,
                        hang: clawed ? h * 0.8 : h * 0.9 + 1,
                        at: () => {
                            if (!carrier.alive) return null;
                            const dx = -Math.sin(carrier.facing);
                            const dz = -Math.cos(carrier.facing);
                            if (skin && instancedSkinClutchWorld(carrier.mesh, skin, claw)) return { x: claw.x, y: claw.y, z: claw.z, dx, dz };
                            carrier.mesh.getWorldPosition(claw);
                            return { x: claw.x, y: claw.y, z: claw.z, dx, dz };
                        },
                    };
                }
                // rigged flyers go limp on the way down instead of flapping through the crash
                if (target.mesh.userData.animated && hasUnitDeathAnim(target.mesh)) playUnitDeathAnim(target.mesh);
                const skin = target.mesh.userData.instancedSkin ? instancedSkinOf(t.modelId ?? t.id) : null;
                if (skin) playInstancedSkinOnce(target.mesh, 'death', skin);
            } else if (target.mesh.userData.instancedSkin && instancedSkinOf(t.modelId ?? t.id)?.clips.death) {
                // GPU-skinned fall clip: same seating + knock-aligned yaw as the mixer path below
                const skin = instancedSkinOf(t.modelId ?? t.id)!;
                const death = skin.clips.death!;
                const endYaw = skin.deathTurn
                    ? deathYawFromKnock(knockDir?.x ?? 0, knockDir?.z ?? 0, skin.deathFallLocal.x, skin.deathFallLocal.z, target.facing)
                    : target.facing;
                playInstancedSkinOnce(target.mesh, 'death', skin);
                beginDeathClip(target.mesh, groundY, death.duration / Math.max(1e-4, death.speed), -1, endYaw, 0.4);
            } else if (target.mesh.userData.animated && hasUnitDeathAnim(target.mesh)) {
                // Skinned fall clip: ease yaw so authored tip-over follows the knock
                const fallLocal = unitDeathFallLocal(target.mesh) ?? { x: 0, z: -1 };
                const endYaw = deathYawFromKnock(
                    knockDir?.x ?? 0,
                    knockDir?.z ?? 0,
                    fallLocal.x,
                    fallLocal.z,
                    target.facing,
                );
                const dur = playUnitDeathAnim(target.mesh);
                beginDeathClip(target.mesh, groundY, dur > 0 ? dur : 0.8, -1, endYaw, 0.4);
            } else {
                beginDeathTip(target.mesh, tips.tipZ, groundY, -1, tips.tipX);
            }
            target.mesh.userData.dead = true;
            clearBattleTint(target.mesh);
            // drowned: the dead pool draws it cold and bluish (UnitInstanceRenderer) until the round resets
            if (this.drowningKill) target.mesh.userData.drowned = true;
            // frozen: the dead pool draws it icy (UnitInstanceRenderer) until the round resets
            if (frozenKill) target.mesh.userData.frozenCorpse = true;
            if (usesWingFlapModel(t.modelId ?? t.id)) setCrowWingRateOnProxy(target.mesh, 0);
            getUnitInstanceRenderer()?.setDead(target.mesh);
        }
        // Lifeline: a side's army stands only while its Stronghold does. Killed
        // with no killer, so this grants no XP and triggers no on-kill spawns —
        // the Stronghold's slayer earns the siege, not a dozen extra kills. The
        // round then ends on its own, with nothing mobile left on that side.
        if (this.config.strongholdLifeline && target.unit.type.onDestroyed?.collapseOwnArmy) {
            const towerTop = Math.max(1, ...t.colliders.map((c) => c.y)) * t.meshScale;
            const maxRadius = this.collapseReach(target.x, target.z);
            this.collapseFronts.push({
                team: actorTeam(target),
                x: target.x,
                z: target.z,
                startedAt: this.elapsed,
                maxRadius,
            });
            this.events.push({
                kind: 'strongholdCollapse',
                team: target.unit.team,
                x: target.x,
                y: target.altitude + towerTop * 0.5,
                z: target.z,
                speed: COLLAPSE_SPEED,
                maxRadius,
            });
        }
    }

    private step(dt: number): void {
        const profiling = this.profileEnabled;
        let t0 = 0;
        const mark = (): void => {
            if (profiling) t0 = performance.now();
        };
        const add = (label: string): void => {
            if (!profiling) return;
            this.lastProfile[label] = (this.lastProfile[label] ?? 0) + (performance.now() - t0);
        };

        this.elapsed += dt;
        // remember where everything stood — rendering interpolates prev -> current
        for (const a of this.actors) {
            a.mvX = a.x - a.prevX;
            a.mvZ = a.z - a.prevZ;
            a.prevX = a.x;
            a.prevZ = a.z;
            a.prevAltitude = a.altitude;
            a.prevFacing = a.facing;
            a.prevTurretYaw = a.turretYaw;
            a.prevFlightPitch = a.flightPitch;
        }
        for (const p of this.projectiles) {
            p.px = p.x;
            p.py = p.y;
            p.pz = p.z;
        }

        if (!this.goldenAuraApplied && this.elapsed >= GOLDEN_AURA_APPLY_AT) {
            this.applyGoldenAura();
            this.goldenAuraApplied = true;
        }

        for (const a of this.actors) {
            if (a.hurtTimer > 0) a.hurtTimer -= dt;
        }

        this.updateFlankSpawning();

        // opening beat: no movement, attacks, rockets, or projectiles yet
        if (this.elapsed < BATTLE_START_FREEZE) {
            this.chooseFirstFoes();
            return;
        }

        this.stepSummonAppearances();
        this.stepProductionReleases();
        this.stepSpellStrikes();
        this.stepHazardDrips();

        this.stepIndex++;
        this.routePlansThisStep = 0;
        let mobile = 0;
        for (const a of this.actors) {
            // marchIn horde actors don't count toward the soft-crowd budget —
            // hundreds of them walking in from the forest shouldn't disable
            // crowd separation for the actual battle
            if (a.alive && !a.unit.type.structure && !a.unit.marchIn) mobile++;
        }
        this.lastMobileCount = mobile;
        this.softCrowdOverload = mobile > SOFT_CROWD_LIMIT;
        this.lastSoftCrowd = !this.softCrowdOverload;

        const d = this.config.towers.debuffPerLostTower;
        mark();
        this.rebuildHash();
        this.rebuildTargetHash();
        this.rebuildStructureList();
        this.stepLadders(dt);
        if (!this.autoMarked) {
            this.autoMarked = true;
            this.autoMarkWalledIn();
        }
        if (this.stepIndex % 60 === 0) {
            for (const [key, v] of this.losCache) if (v.until <= this.elapsed) this.losCache.delete(key);
        }
        const bigs = this.actors.filter((a) => a.alive && a.radius >= BIG_RADIUS);
        add('hash');

        mark();
        for (const a of this.actors) if (a.alive && a.unit.type.trample) this.trampleUnder(a, dt);
        for (const a of this.actors) if (a.alive && a.unit.type.charge) this.gatherMomentum(a, dt);
        add('trample');

        mark();
        for (const a of this.actors) {
            if (!a.alive || a.unit.type.structure) continue;
            if (a.unit.marchIn) {
                this.stepMarchIn(a, dt);
                continue;
            }
            if (a.burst) {
                this.stepBurst(a, dt);
                continue;
            }
            if (this.isSpawning(a)) continue;
            // frozen solid: it stands in the ice, its clock stopped
            if (this.isFrozen(a)) continue;
            if (a.climb) {
                this.stepClimb(a, a.climb, dt);
                continue;
            }
            if (a.docked) continue;
            // fell in, for a moment
            if (a.dazedUntil !== undefined) {
                if (this.elapsed < a.dazedUntil - 1e-9) continue;
                a.dazedUntil = undefined;
            }
            const ladder = this.pushers.get(a);
            if (ladder) {
                faceToward(a, detAtan2(-(ladder.ax - a.x), -(ladder.az - a.z)), dt);
                continue;
            }

            const onPath = this.updatePathProgress(a, dt);
            const stats = this.statsOf(a);

            let canAttack = true;
            let target = this.closestEnemy(a);
            if (a.unit.type.bridge) {
                if (!target) continue;
                if (this.inReachOf(a, target, stats.range)) {
                    const c = this.crossingAt(a, target, a.x, a.z, a);
                    if (c) {
                        a.docked = true;
                        this.setUpCrossing(c, a);
                    }
                    continue;
                }
            } else if (!target) {
                canAttack = false;
                target = this.closestEnemy(a, true);
            }

            if (a.digTaken !== undefined) {
                const held = this.stepBurrow(a, target, canAttack, stats);
                if (held === 'stone') {
                    // under a wall's stone with its foe at hand: on through it first, the way it digs
                    this.steerToward(a, -Math.sin(a.facing), -Math.cos(a.facing), DIG_THROUGH_AHEAD, dt, stats, d, null, bigs);
                    continue;
                }
                if (held) canAttack = false;
            }

            if (a.unit.type.strafe) {
                this.stepStrafe(a, target, stats, d, dt);
                continue;
            }

            if (a.unit.type.vehicle) {
                const route = onPath && a.pathDestX !== null && a.pathDestZ !== null ? { x: a.pathDestX, z: a.pathDestZ } : null;
                this.stepVehicle(a, target, canAttack, stats, d, dt, route);
                continue;
            }

            // a follower walks to its place by its engine (escort) like a route — a goal, not a leash:
            // a foe in its reach (over an open line, for a shooter) it fights like anyone, where it
            // stands, and goes on after the engine once there is none
            let follow = onPath ? null : this.escortGoal(a);
            if (follow && target && canAttack && this.inReachOf(a, target, stats.range) && (!rangedWeapon(a.unit.type) || this.attackLineOpen(a, target))) {
                follow = null;
            }
            // its ram at the stone, ramming: it comes up and helps — the wall its blows, while no
            // foe is in its own reach (that one it fights first, above)
            // (only one that can hit stone: no healer, converter or wall crawler)
            const ramming =
                follow && stats.damage > 0 && this.nativeTargets(a).ground && !a.unit.type.convertRay && !a.unit.type.wallCrawler ? this.escortRamming(a) : null;
            if (ramming) {
                follow = null;
                // …where the ram strikes: first to its spot on the stone (a melee one), then blows
                // there — a shooter fires from its own reach
                const h = a.escortHost!;
                const spot = this.aimAt(ramming, h.x, h.z);
                const sx = spot.x;
                const sz = spot.z;
                const sd = hypot(sx - a.x, sz - a.z) || 1e-6;
                if (!rangedWeapon(a.unit.type) && sd > ESCORT_RAM_NEAR + a.radius) {
                    this.steerToward(a, (sx - a.x) / sd, (sz - a.z) / sd, sd, dt, stats, d, null, bigs, ESCORT_RAM_NEAR * 0.5);
                    continue;
                }
                target = ramming;
                canAttack = true;
            }
            if ((onPath && a.pathDestX !== null && a.pathDestZ !== null) || follow) {
                const destX = follow ? follow.x : a.pathDestX!;
                const destZ = follow ? follow.z : a.pathDestZ!;
                const isMelee = !rangedWeapon(a.unit.type);

                if (a.unit.type.freeFlight) {
                    // A pass already underway finishes — its heading is locked —
                    // and a foe close enough to commit still wins over the route.
                    // Otherwise fly the route like every other unit marching it.
                    const touch = target
                        ? this.reachOf(a, target, stats.range)
                        : 0;
                    const commit = touch + (a.unit.type.meleeLunge ?? 3);
                    const engaged =
                        a.flyPassPhase !== 0 ||
                        (target != null && hypot(target.x - a.x, target.z - a.z) <= commit);
                    if (engaged) {
                        this.stepFreeFlightCombat(a, target, stats, d, dt, canAttack);
                        continue;
                    }
                    const rdx = destX - a.x;
                    const rdz = destZ - a.z;
                    const rDist = hypot(rdx, rdz) || 1e-6;
                    this.updateFreeFlight(a, dt, {
                        x: destX,
                        y: this.freeFlightCruiseY(a),
                        z: destZ,
                    });
                    this.flyAlongHeading(a, rdx / rDist, rdz / rDist, stats, d, dt, rDist);
                    // keep the clock running so the next dive is ready on arrival
                    if (canAttack) a.cooldown -= dt;
                    continue;
                }

                if (target) {
                    const aim = this.aimAt(target, a.x, a.z);
                    const tdx = aim.x - a.x;
                    const tdz = aim.z - a.z;
                    const tDist = hypot(tdx, tdz) || 1e-6;
                    const reach = this.reachOf(a, target, stats.range);
                    const minReach = stats.minRange > 0 ? stats.minRange + a.radius + target.radius : 0;
                    if (
                        this.tryMeleeRetreat(a, target, stats, d, bigs, dt, canAttack)
                    ) {
                        continue;
                    }
                    if (tDist <= reach && tDist >= minReach) {
                        if (isMelee) {
                            if (
                                this.tryMeleeEngage(
                                    a,
                                    target,
                                    stats,
                                    d,
                                    bigs,
                                    dt,
                                    canAttack,
                                    tdx,
                                    tdz,
                                    tDist,
                                )
                            ) {
                                continue;
                            }
                        }
                        // ranged / convert-ray on a rally route: fire while marching (over a clear line)
                        if (a.unit.type.projectileSpeed && this.shotLoft(a, target) > 0) {
                            if (canAttack) a.cooldown -= dt;
                            const led = this.coneLead(a, target, tdx, tdz);
                            const aimed = this.aimedAt(a, led.x, led.z);
                            if (!aimed && a.cooldown < 0) a.cooldown = 0; // loaded, waiting to face it
                            if (canAttack && a.cooldown <= 0 && aimed) {
                                a.cooldown += stats.attackInterval;
                                const damage = this.hitDamage(a, target, stats.damage, d.attackMult);
                                this.beginRangedFire(a, target, damage, a.unit.type.projectileSpeed);
                            }
                        }
                    }
                    // melee lunge: commit while still closing on a rally march
                    if (
                        isMelee &&
                        tDist > reach &&
                        this.tryMeleeEngage(a, target, stats, d, bigs, dt, canAttack, tdx, tdz, tDist)
                    ) {
                        continue;
                    }
                }

                if (follow) {
                    this.stepEscortFollow(a, follow, dt, stats, d, target, bigs);
                    continue;
                }
                const dx = destX - a.x;
                const dz = destZ - a.z;
                const dist = hypot(dx, dz) || 1e-6;
                this.steerToward(a, dx / dist, dz / dist, dist, dt, stats, d, target, bigs);
                continue;
            }

            if (!target) {
                if (a.unit.type.freeFlight) {
                    this.stepFreeFlightCombat(a, null, stats, d, dt, canAttack);
                }
                continue;
            }

            if (a.unit.type.freeFlight) {
                this.stepFreeFlightCombat(a, target, stats, d, dt, canAttack);
                continue;
            }

            // a wall: measured to its nearest face (aimAt), like any unit's surface
            const aim = this.aimAt(target, a.x, a.z);
            const tdx = aim.x - a.x;
            const tdz = aim.z - a.z;
            const tDist = hypot(tdx, tdz) || 1e-6;
            // range is surface-to-surface: collision circles must not keep
            // melee mechs from ever "reaching" wide targets like towers
            const reach = this.reachOf(a, target, stats.range);
            const minReach = stats.minRange > 0 ? stats.minRange + a.radius + target.radius : 0;

            // dead zone: no foe outside min range to shoot or walk toward
            // (closestEnemy only hands back a too-close target as last resort) —
            // back away until the ring clears or a better target appears
            if (minReach > 0 && tDist < minReach) {
                // Back away while still aiming at the foe (don't bank into the retreat vector).
                this.steerToward(
                    a,
                    -tdx / tDist,
                    -tdz / tDist,
                    minReach - tDist + a.radius,
                    dt,
                    stats,
                    d,
                    target,
                    bigs,
                    0,
                    { aimYaw: detAtan2(tdx, tdz), locomotion: 'track' },
                );
                continue;
            }

            // a ranged unit only stands and shoots when the shot clears the relief
            const lineBlocked =
                rangedWeapon(a.unit.type) &&
                tDist <= reach &&
                !this.attackLineOpen(a, target);
            // (a flamethrower on its way round a wall isn't stuck at a hill: it keeps its foe)
            const roundWall = lineBlocked && !!a.unit.type.flame && !!this.losCache.get(a.index * 1048576 + target.index)?.wall;
            if (lineBlocked && !roundWall) a.terrainHinderedAt = this.elapsed;
            this.trackProgress(a, target, tDist, tDist <= reach && !lineBlocked);

            if (this.tryMeleeRetreat(a, target, stats, d, bigs, dt, canAttack)) {
                continue;
            }

            if (
                this.tryMeleeEngage(a, target, stats, d, bigs, dt, canAttack, tdx, tdz, tDist)
            ) {
                continue;
            }

            // a fire-cone shooter turns onto where its shot meets the target (coneLead)
            const led = this.coneLead(a, target, tdx, tdz);
            if (tDist <= reach && tDist >= minReach && !lineBlocked) {
                // in range (and outside dead zone): stand and fire
                if (a.unit.type.projectileSpeed) {
                    if (canAttack) a.cooldown -= dt;
                    const aimed = this.aimedAt(a, led.x, led.z);
                    if (!aimed && a.cooldown < 0) a.cooldown = 0; // loaded, waiting to face it
                    if (canAttack && a.cooldown <= 0 && aimed) {
                        a.cooldown += stats.attackInterval;
                        const damage = this.hitDamage(a, target, stats.damage, d.attackMult);
                        this.beginRangedFire(a, target, damage, a.unit.type.projectileSpeed);
                    }
                } else if (a.unit.type.lightning) {
                    if (canAttack) a.cooldown -= dt;
                    if (canAttack && a.cooldown <= 0) {
                        a.cooldown += stats.attackInterval;
                        this.fireLightning(a, target, stats, d.attackMult);
                    }
                    // bolts to spare and more foes just past reach: close in on them, firing as it goes
                    const keep = reach * LIGHTNING_PRESS_KEEP;
                    if (a.lightningPress && tDist > keep) {
                        const goal = this.approachGoal(a, target);
                        const gx = goal.x - a.x;
                        const gz = goal.z - a.z;
                        const gd = hypot(gx, gz) || 1e-6;
                        this.steerToward(a, gx / gd, gz / gd, tDist, dt, stats, d, target, bigs, keep);
                        continue;
                    }
                }
                // convert-ray handled elsewhere; melee already returned above
                // (a flamethrower's head is already on the foe — the body still turns after it, at its own pace)
                faceToward(a, detAtan2(-led.x, -led.z), dt);
                continue;
            }

            // the lane offset steers, but the stop margin is measured against
            // the TARGET, not the lane point — feeding the lane distance here
            // let a mech halt up to APPROACH_OFFSET_MAX short of its own
            // firing range (2.2× the whole engagement range for a dwarf) and
            // stand there dealing no damage
            // (a wall crawler under its foe heads straight at him: into the face and up — the
            // pack's spread lane would only lead it along the stone)
            const climbsTo = this.crawlTooHigh(a, target);
            const goal = climbsTo ? { x: target.x, z: target.z } : this.approachGoal(a, target);
            const dx = goal.x - a.x;
            const dz = goal.z - a.z;
            const dist = hypot(dx, dz) || 1e-6;
            // blocked: keep closing in (over or around the hill) instead of halting at range
            // (a flamethrower: in reach or not yet — else it turns back at the edge of its reach)
            const walled = !!a.unit.type.flame && tDist > reach && this.wallBoxes.length > 0 && !this.attackLineOpen(a, target);
            // a wall crawler under its foe (up a building, a wall): straight on, into the face and up it
            const stopMargin = climbsTo ? 0 : lineBlocked || walled ? Math.min(reach * 0.95, a.radius + target.radius + 1) : reach * 0.95;
            this.steerToward(a, dx / dist, dz / dist, tDist, dt, stats, d, target, bigs, stopMargin);
        }
        add('ai');

        mark();
        this.stepMeleePending();
        add('meleePending');

        mark();
        this.stepConversionRays(dt);
        this.stepRampBeams(dt);
        this.stepFlames(dt);
        add('convert');

        this.stepIceSlide(dt);
        this.stepWheelSlip(dt);

        mark();
        // where the wall crawlers meant to go, before the crowd shoves them (stepCrawl)
        for (const a of this.actors) {
            if (!a.unit.type.wallCrawler) continue;
            a.crawlWantX = a.x;
            a.crawlWantZ = a.z;
        }
        this.resolveOverlaps();
        this.stepCrawl(dt);
        add('overlaps');

        this.carryRiders();
        this.stepIceFalls(dt);
        // seat hit volumes on the terrain before bullets fly this step
        for (const a of this.actors) {
            if (a.alive) a.footY = this.feetY(a);
        }
        mark();
        this.stepRockets(dt);
        // refresh target cells after everyone has moved — bullet hits need current seats
        this.rebuildTargetHash();
        this.stepProjectiles(dt);
        this.stepHazards(dt);
        this.stepAcidMelts();
        this.stepEarthRises();
        this.stepRegen(dt);
        this.stepHealPulse();
        add('projectiles');
        this.flushOnKillSpawns();
        this.stepCrashes();
        // after the kills, so a Stronghold felled this step starts its front on
        // the next one rather than reaching halfway across the board instantly
        this.stepCollapseFronts();
        this.prevStepDt = dt;
    }

    /**
     * Riders (Actor.ride) onto their seats on their carriers as those stand now: position and
     * height (they keep their own facing, to aim). Deterministic: sim state, det trig.
     */
    private carryRiders(): void {
        for (const a of this.actors) {
            const ride = a.ride;
            if (!a.alive || !ride) continue;
            const h = ride.host;
            const spot = mountSeatAt(h.unit.type, ride.slot, h.x, h.z, this.feetY(h), h.facing, a.unit.type.postAs?.slots ?? 1);
            if (!spot) continue;
            a.x = spot.x;
            a.z = spot.z;
            a.altitude = spot.y;
            // the host turns it along (the oliphant's basket): its own turn (turnRate) comes on top
            const turn = wrapPi(h.facing - ride.hostFacing);
            ride.hostFacing = h.facing;
            if (turn !== 0) {
                a.facing = wrapPi(a.facing + turn);
                a.mesh.rotation.y = a.facing;
            }
        }
    }

    /**
     * World Y of an actor's feet — GAMEPLAY value (trajectories, aim): always
     * uses the settings-independent relief so all machines agree. Flyers use
     * the absolute air layer. Optional xz overrides sample a lead/aim point.
     */
    private feetY(a: Actor, x = a.x, z = a.z): number {
        if (a.altitude > 0) return a.altitude;
        const y = simGroundSupportAt(x, z, a.radius * 0.65) + GROUND_UNIT_Y;
        // a wall crawler up a wall or a building (stepCrawl): its feet there
        if (a.crawlY !== undefined) return Math.max(y, a.crawlY + GROUND_UNIT_Y);
        // a boat floats: its keel under the surface, however deep the water
        return a.unit.type.boat ? Math.max(y, BOAT_KEEL_Y) : y;
    }

    /**
     * A {@link UnitType.vehicle}'s whole step: the turret swings to the target and fires when it
     * points there; the hull never stops — it heads for its goal (rally point, else the nearest
     * enemy) at full speed, holds its heading once close so it rolls over and past, then comes
     * round in its own (slow) turning arc; at the board's edge it turns back in. Whatever it
     * drives over is crushed ({@link crushUnder}). Deterministic: det trig, sim state only.
     */
    private stepVehicle(
        a: Actor,
        target: Actor | null,
        canAttack: boolean,
        stats: ResolvedStats,
        d: { speedMult: number; attackMult: number },
        dt: number,
        route: { x: number; z: number } | null,
    ): void {
        const v = a.unit.type.vehicle!;
        // turret: onto the target, else back over the front
        let aimYaw = a.facing;
        let tDist = Infinity;
        let reach = 0;
        let minReach = 0;
        if (target) {
            const aim = this.aimAt(target, a.x, a.z);
            const tdx = aim.x - a.x;
            const tdz = aim.z - a.z;
            tDist = hypot(tdx, tdz) || 1e-6;
            reach = this.reachOf(a, target, stats.range);
            // a dead zone like the siege units': measured surface to surface
            minReach = stats.minRange > 0 ? stats.minRange + a.radius + target.radius : 0;
            aimYaw = detAtan2(-tdx, -tdz);
        }
        const swing = deltaAngle(a.turretYaw, aimYaw);
        const maxSwing = v.turretTurnRate * dt;
        a.turretYaw = Math.abs(swing) <= maxSwing ? aimYaw : a.turretYaw + Math.sign(swing) * maxSwing;
        if (a.turretYaw > Math.PI || a.turretYaw <= -Math.PI) a.turretYaw = ((a.turretYaw + Math.PI) % TAU + TAU) % TAU - Math.PI;

        // fire: the reload runs whenever it may attack; the shot waits for the turret
        if (target && canAttack && a.unit.type.projectileSpeed) {
            if (a.cooldown > 0) a.cooldown = Math.max(0, a.cooldown - dt);
            const cone = ((v.fireConeDeg ?? 8) * Math.PI) / 180;
            if (
                a.cooldown <= 0 &&
                tDist <= reach &&
                tDist >= minReach &&
                Math.abs(deltaAngle(a.turretYaw, aimYaw)) <= cone &&
                this.attackLineOpen(a, target)
            ) {
                a.cooldown += stats.attackInterval;
                const damage = this.hitDamage(a, target, stats.damage, d.attackMult);
                this.beginRangedFire(a, target, damage, a.unit.type.projectileSpeed);
            }
        }

        // hull: the bull
        const goal = route ?? (target ? { x: target.x, z: target.z } : { x: 0, z: 0 });
        const gdx = goal.x - a.x;
        const gdz = goal.z - a.z;
        let desired = detAtan2(-gdx, -gdz);
        // close in on it: hold the heading — over it and past, then round again (no circling on the spot)
        if (hypot(gdx, gdz) < a.radius * (v.passRadii ?? 2.5)) desired = a.facing;
        const fx = -detSin(a.facing);
        const fz = -detCos(a.facing);
        const halfW = this.config.boardHalfW;
        const halfZ = this.config.boardHalfZ;
        if (halfW !== undefined && halfZ !== undefined) {
            // the board's edge ahead: turn back in toward the middle, in its own arc
            const m = a.radius * 2;
            if ((a.x > halfW - m && fx > 0) || (a.x < -halfW + m && fx < 0) || (a.z > halfZ - m && fz > 0) || (a.z < -halfZ + m && fz < 0)) {
                desired = detAtan2(a.x, a.z);
            }
        }
        faceToward(a, desired, dt);
        let moveX = -detSin(a.facing);
        let moveZ = -detCos(a.facing);
        let move =
            stats.speed *
            this.moveSpeedFactor(a, d.speedMult) *
            (this.hazards.hasOilAt(a.x, a.z) ? OIL_SPEED_MULT : 1) *
            dt;
        if (move > 1e-6) {
            const slope = resolveSlopeMove(a.x, a.z, moveX, moveZ, move, ((a.index & 1) === 1) !== a.slideFlip);
            if (slope.factor <= SLOPE_STRUGGLE + 1e-4 || slope.mx !== moveX || slope.mz !== moveZ) a.terrainHinderedAt = this.elapsed;
            moveX = slope.mx;
            moveZ = slope.mz;
            move *= slope.factor;
            a.x += moveX * move;
            a.z += moveZ * move;
            if (halfW !== undefined && halfZ !== undefined) {
                // never off the board, whatever shoves it
                a.x = Math.min(halfW - a.radius, Math.max(-halfW + a.radius, a.x));
                a.z = Math.min(halfZ - a.radius, Math.max(-halfZ + a.radius, a.z));
            }
        }
        this.crushUnder(a, d.attackMult);
    }

    /**
     * What a vehicle runs over: with {@link UnitType.vehicle}.crushFront, everything in the strip
     * across its front — friend or foe (a hit from the side or behind does nothing); without it,
     * enemies it overlaps. Small ones (crushRadius) die at once, flattened (crushOnKill); bigger
     * ones take crushDamage, at most once per crushEvery each, and shove the hull aside through the
     * usual overlap push. Ground units only.
     */
    private crushUnder(a: Actor, attackMult: number): void {
        const v = a.unit.type.vehicle!;
        const small = v.crushRadius ?? 1.2;
        const every = v.crushEvery ?? 1.5;
        const team = actorTeam(a);
        const front = v.crushFront;
        const fx = -detSin(a.facing);
        const fz = -detCos(a.facing);
        // the front strip can reach past the 3×3 hash cells round its centre
        const pool = front ? this.actors : this.nearby(a);
        for (const b of pool) {
            if (b === a || !b.alive || b.altitude > 0) continue;
            // buildings and walls — its own side's too: it rams whatever is in its way
            // (board extras take no space and aren't rammed — except walls and gates, extras too)
            if (b.unit.type.structure && (!v.crushBuildingDamage || (b.unit.type.extra && !b.unit.type.wall))) continue;
            if (!front && actorTeam(b) === team) continue;
            if (this.isSpawning(b)) continue;
            const dx = b.x - a.x;
            const dz = b.z - a.z;
            const wall = b.unit.type.wall;
            if (wall) {
                // a wall is a long box whose centre may lie far off to the side, and the hull stops
                // at its face: probes just past the nose (left, middle, right) against the stone
                // its own gate: it waits, then drives through; an enemy's only once its stone stands open
                if (this.opensFor(b, team, !!a.unit.type.gateHuge)) continue;
                const box = this.wallMoveBox(b, wall, this.ramBox, true);
                const reach = (front?.reach ?? a.radius) + 0.6;
                const half = front?.halfWidth ?? a.radius;
                let touching = false;
                for (const k of [-0.7, 0, 0.7]) {
                    const px = a.x + fx * reach + fz * half * k;
                    const pz = a.z + fz * reach - fx * half * k;
                    if (insideBox(px, pz, box, 0.3)) {
                        touching = true;
                        break;
                    }
                }
                if (!touching) continue;
            } else if (front) {
                const along = dx * fx + dz * fz; // ahead of the centre
                const side = dx * fz - dz * fx; // across
                if (along > front.reach + b.radius || along < front.reach - front.depth) continue;
                if (Math.abs(side) > front.halfWidth + b.radius * 0.5) continue;
            } else if (hypot(dx, dz) > a.radius * 0.9 + b.radius) continue;
            const dist = hypot(dx, dz);
            const knock = dist > 1e-6 ? { x: dx / dist, z: dz / dist } : undefined;
            // kills in here splatter (death event `squash`) along the vehicle's heading
            this.crushingVehicle = { dx: fx, dz: fz };
            if (!b.unit.type.structure && b.unit.type.collisionRadius <= small) {
                this.applyDamage(a.unit, b, Math.max(b.hp, 1) + 1, knock, 'direct');
                this.crushingVehicle = null;
                continue;
            }
            const hits = (a.crushHitAt ??= new Map());
            const last = hits.get(b.index);
            if (last !== undefined && this.elapsed - last < every) {
                this.crushingVehicle = null;
                continue;
            }
            hits.set(b.index, this.elapsed);
            const base = b.unit.type.structure
                ? v.crushBuildingDamage! * (b.unit.type.wall ? v.crushWallMult ?? 1 : 1)
                : v.crushDamage ?? 250;
            // grows with its level and talents like its shells, and an attack debuff weakens it
            const dmg = this.hitDamage(a, b, base, attackMult);
            // rammed: a shower of bricks off the facade
            if (b.unit.type.structure) this.ramBricks(a, b, a.x + fx * (front?.reach ?? a.radius), a.z + fz * (front?.reach ?? a.radius), 6);
            this.applyDamage(a.unit, b, dmg, knock, 'direct');
            this.crushingVehicle = null;
        }
    }

    /**
     * {@link UnitType.charge}: momentum grows while it really moves fast (mvX/mvZ, its last
     * step — shoved along in a scrum or standing to fight it does not) and fades otherwise.
     */
    private gatherMomentum(a: Actor, dt: number): void {
        const ch = a.unit.type.charge!;
        const m = a.chargeMomentum ?? 0;
        const speed = hypot(a.mvX, a.mvZ) / Math.max(dt, 1e-6);
        const fast = a.altitude <= 0 && !a.ride && !this.isSpawning(a) && speed >= (ch.minSpeedFrac ?? 0.6) * this.statsOf(a).speed;
        if (fast) {
            a.chargeMomentum = Math.min(this.momentumCap(a), m + dt / (ch.buildTime ?? 1.5));
        } else {
            // from full it is gone in decayTime; more than full fades as fast in proportion
            a.chargeMomentum = Math.max(0, m - (Math.max(1, m) * dt) / (ch.decayTime ?? 1));
        }
    }

    /** how far a charger's momentum may grow: 1 (full), or past it with a talent's {@link TechDef.charge} */
    private momentumCap(a: Actor): number {
        let cap = 1;
        for (const tech of this.config.types.talentsOf(a.unit.type)) {
            if (!tech.charge || !this.actorHasTech(a, tech.id)) continue;
            cap = Math.max(cap, tech.charge.cap ?? Infinity);
        }
        return cap;
    }

    /** {@link UnitType.trample}: `t` is small enough for it to ride down */
    private canTrample(a: Actor, t: Actor): boolean {
        const tr = a.unit.type.trample;
        if (!tr || a.altitude > 0 || a.ride) return false;
        const tt = t.unit.type;
        return !(t.altitude > 0 || t.ride || tt.structure || tt.flying || tt.collisionRadius > tr.maxRadius || t.unit.hostUnitId != null);
    }

    /** {@link canTrample}, and at speed */
    private ridesDown(a: Actor, t: Actor, stats: ResolvedStats, dt: number): boolean {
        const tr = a.unit.type.trample;
        if (!tr || !this.canTrample(a, t)) return false;
        return hypot(a.mvX, a.mvZ) / Math.max(dt, 1e-6) >= (tr.minSpeedFrac ?? 0.6) * stats.speed;
    }

    /**
     * {@link UnitType.trample}: what it rode over in its last step. Judged by how far it really
     * went (mvX/mvZ), so a knight shoved along in a scrum or standing to fight tramples nothing.
     * Deterministic: det trig, sim state only.
     */
    private trampleUnder(a: Actor, dt: number): void {
        const tr = a.unit.type.trample!;
        const per = tr.slowPerVictim ?? 1 / 3;
        const recover = tr.recover ?? 1;
        if (a.trampleSlow) a.trampleSlow = Math.max(0, a.trampleSlow - (per / recover) * dt);
        if (a.altitude > 0 || a.ride || a.unit.pinnedY != null || this.isSpawning(a)) return;
        const speed = hypot(a.mvX, a.mvZ) / Math.max(dt, 1e-6);
        if (speed < (tr.minSpeedFrac ?? 0.6) * this.statsOf(a).speed) return;
        const r = a.radius;
        const reach = tr.reach ?? r * 1.1;
        const depth = tr.depth ?? r * 1.2;
        const halfWidth = tr.halfWidth ?? r * 0.8;
        const fx = -detSin(a.facing);
        const fz = -detCos(a.facing);
        const team = actorTeam(a);
        for (const b of this.nearby(a)) {
            if (b === a || !b.alive || b.altitude > 0 || b.ride) continue;
            const t = b.unit.type;
            if (t.structure || t.flying || t.collisionRadius > tr.maxRadius) continue;
            if (b.unit.hostUnitId != null || actorTeam(b) === team || this.isSpawning(b)) continue;
            const dx = b.x - a.x;
            const dz = b.z - a.z;
            const along = dx * fx + dz * fz;
            if (along > reach + b.radius || along < reach - depth) continue;
            if (Math.abs(dx * fz - dz * fx) > halfWidth + b.radius * 0.5) continue;
            const dist = hypot(dx, dz);
            const knock = dist > 1e-6 ? { x: dx / dist, z: dz / dist } : undefined;
            // a splatter along its heading, like under the tank's tracks
            this.crushingVehicle = { dx: fx, dz: fz };
            this.applyDamage(a.unit, b, Math.max(b.hp, 1) + 1, knock, 'direct');
            this.crushingVehicle = null;
            a.trampleSlow = Math.min(0.9, (a.trampleSlow ?? 0) + per);
        }
    }

    /** seek toward a direction with obstacle avoidance and crowd separation */
    private steerToward(
        a: Actor,
        seekX: number,
        seekZ: number,
        goalDist: number,
        dt: number,
        stats: ResolvedStats,
        d: { speedMult: number; attackMult?: number },
        avoid: Actor | null,
        bigs: Actor[],
        stopMargin = 0,
        opts?: { aimYaw?: number; locomotion?: 'track' | 'pivot' | 'cruise' },
    ): void {
        // A pinned pack is standing on something. Whatever the stats say, and
        // whatever route or rally or bonus points elsewhere, it does not walk.
        if (a.unit.pinnedY != null) return;
        // rooted by its own shots (UnitType.fireRoot): it turns to aim, but doesn't walk
        if (a.rootedUntil !== undefined && this.elapsed < a.rootedUntil) {
            if (avoid) faceToward(a, detAtan2(-(avoid.x - a.x), -(avoid.z - a.z)), dt); // `avoid` is its target
            return;
        }
        // a wall between here and the goal: walk round it, corner by corner —
        // or, walled in by the foe's walls, break through the one in the way
        if (a.altitude === 0) {
            // only as far as it means to go: a shooter stopping at its range plans
            // to the spot it would shoot from, not round to the target itself
            let routeDist = Math.max(0, goalDist - stopMargin);
            // …unless that spot is in a wall (a foe right across it): out of the
            // stone it would come on this unit's own side, with nothing left to
            // walk round — plan to the foe himself, who stands on his side
            // (nor is it one in front of the stone for a short weapon: an archer on a wall is reached from behind)
            if (routeDist < goalDist && avoid?.cover && this.wallBlocksMelee(a, avoid)) routeDist = goalDist;
            if (routeDist < goalDist && this.inWallMoveBox(actorTeam(a), !!a.unit.type.gateHuge, this.wadeStepOf(a), a.x + seekX * routeDist, a.z + seekZ * routeDist, a.radius * 0.95, this.walkOver(a))) {
                routeDist = goalDist;
            }
            let goalX = a.x + seekX * routeDist;
            let goalZ = a.z + seekZ * routeDist;
            const site = this.wallBoxes.length > 0 ? this.ladderSite(a, goalX, goalZ) : null;
            if (site) {
                goalX = site.ax;
                goalZ = site.az;
                const sd = hypot(goalX - a.x, goalZ - a.z);
                if (sd <= CLIMB_NEAR && this.fallen.includes(site)) {
                    this.raiseLadder(site, dt);
                    return;
                }
                if (sd <= CLIMB_NEAR) {
                    this.ladders.set(a.unit.id, { site: null, until: 0, done: true });
                    this.setUpCrossing(site, a);
                    return;
                }
                seekX = (goalX - a.x) / sd;
                seekZ = (goalZ - a.z) / sd;
                goalDist = sd;
                stopMargin = 0;
            }
            const detour = this.wallWaypoint(a, goalX, goalZ);
            if (detour && this.tryClimb(a, detour)) return;
            if (detour) {
                const ddx = detour.x - a.x;
                const ddz = detour.z - a.z;
                const dLen = hypot(ddx, ddz);
                if (dLen > 1e-4) {
                    seekX = ddx / dLen;
                    seekZ = ddz / dLen;
                    goalDist = Math.max(goalDist, dLen);
                }
            }
        }
        let steerX = seekX;
        let steerZ = seekZ;

        let blocker: Actor | null = null;
        let blockerDist = Infinity;
        const overStone = !!a.unit.type.wallCrawler;
        for (const o of a.altitude > 0 ? [] : bigs) {
            if (o === a || o === avoid || !o.alive || o.altitude > 0) continue;
            if (overStone && o.unit.type.structure) continue;
            const ox = o.x - a.x;
            const oz = o.z - a.z;
            const ahead = ox * seekX + oz * seekZ;
            if (ahead <= 0 || ahead > AVOID_LOOKAHEAD + o.radius) continue;
            const lateral = seekX * oz - seekZ * ox;
            if (Math.abs(lateral) >= o.radius + a.radius + AVOID_MARGIN) continue;
            const oDist = hypot(ox, oz);
            if (oDist < blockerDist) {
                blockerDist = oDist;
                blocker = o;
            }
        }
        if (blocker) {
            const ox = blocker.x - a.x;
            const oz = blocker.z - a.z;
            const oLen = hypot(ox, oz) || 1e-6;
            const lateral = seekX * oz - seekZ * ox;
            const side = lateral >= 0 ? 1 : -1;
            const w = AVOID_STRENGTH * Math.max(0, 1 - oLen / (AVOID_LOOKAHEAD + blocker.radius));
            steerX += (side * (oz / oLen)) * w;
            steerZ += (-side * (ox / oLen)) * w;
        }

        for (const b of this.softCrowdActive(a) ? this.nearby(a) : []) {
            if (b === a || !b.alive || (b.altitude > 0) !== (a.altitude > 0)) continue;
            if ((a.crawlY !== undefined || b.crawlY !== undefined) && Math.abs(a.footY - b.footY) > CRAWL_REACH_Y) continue;
            if (a.unit.type.freeFlight || b.unit.type.freeFlight) continue; // ghost pierce
            // a trampler that presses on makes no room for what it rides down
            if (a.unit.type.trample?.pressOn && actorTeam(b) !== actorTeam(a) && this.canTrample(a, b)) continue;
            const sx = a.x - b.x;
            const sz = a.z - b.z;
            const sd = hypot(sx, sz);
            const minD = this.crowdRadius(a) + this.crowdRadius(b) + SEPARATION_GAP;
            if (sd >= minD || sd < 1e-4) continue;
            const w = ((minD - sd) / minD) * SEPARATION_STRENGTH;
            steerX += (sx / sd) * w;
            steerZ += (sz / sd) * w;
        }

        const steerLen = hypot(steerX, steerZ);
        if (steerLen > 1e-4) {
            steerX /= steerLen;
            steerZ /= steerLen;
            const desiredYaw = opts?.aimYaw ?? detAtan2(-steerX, -steerZ);
            const mode = opts?.locomotion ?? a.unit.type.turnMove ?? 'track';
            faceToward(a, desiredYaw, dt);
            if (mode === 'pivot' && !facingAligned(a, desiredYaw)) return;
            // a cart: turns on the spot until it faces the way, then only ever rolls straight ahead
            // (rolling already, it keeps on through small corrections — the crowd's nudges — and
            // stops to turn only for a real bend)
            const rolling = hypot(a.mvX, a.mvZ) > 1e-4;
            if (mode === 'drive' && !facingAligned(a, desiredYaw, rolling ? DRIVE_KEEP_RAD : DRIVE_ALIGN_RAD)) return;

            let moveX = steerX;
            let moveZ = steerZ;
            if (mode === 'cruise' || mode === 'drive') {
                // detSin/detCos, not Math.*: this is the movement vector, not a
                // visual offset — it lands in a.x/a.z, which the state hash mixes
                moveX = -detSin(a.facing);
                moveZ = -detCos(a.facing);
            }

            const speed =
                stats.speed *
                this.moveSpeedFactor(a, d.speedMult) *
                (a.altitude === 0 && this.hazards.hasOilAt(a.x, a.z) ? OIL_SPEED_MULT : 1);
            let move = Math.min(speed * dt, Math.max(0, goalDist - stopMargin));
            // Ground units: uphill slows; steep faces slide sideways instead of freezing.
            if (a.altitude === 0 && move > 1e-6) {
                const slope = resolveSlopeMove(
                    a.x,
                    a.z,
                    moveX,
                    moveZ,
                    move,
                    ((a.index & 1) === 1) !== a.slideFlip,
                );
                if (slope.factor <= SLOPE_STRUGGLE + 1e-4 || slope.mx !== moveX || slope.mz !== moveZ) {
                    a.terrainHinderedAt = this.elapsed;
                }
                moveX = slope.mx;
                moveZ = slope.mz;
                move *= slope.factor;
            }
            a.x += moveX * move;
            a.z += moveZ * move;
        }
    }

    /**
     * Strafing flight ({@link UnitType.strafe}, the dragon): never stands still — it flies on along
     * its facing at full speed and turns at its turnRate, so it makes passes: at the target, over it
     * and past, straight on to `extend` × its turning radius, then round for the next. Straight on,
     * too, while the target lies inside the circle it would turn on (it could never point at it and
     * would circle it for good). Near the board's edge it turns back in. Its flame (stepFlames)
     * pours while the target is ahead.
     */
    private stepStrafe(a: Actor, target: Actor | null, stats: ResolvedStats, d: { speedMult: number }, dt: number): void {
        const runs = a.unit.type.strafe?.runs;
        // frozen solid it falls (stepIceFalls): no flying of its own
        if (a.iceFallAlt !== undefined && this.isFrozen(a)) return;
        if (runs) {
            this.stepRuns(a, target, runs, stats, d, dt);
            return;
        }
        const speed = stats.speed * this.moveSpeedFactor(a, d.speedMult);
        const turn = Math.max(0.05, a.unit.type.turnRate ?? 1);
        const radius = Math.max(1, stats.speed / turn);
        const extend = a.unit.type.strafe?.extend ?? 2.2;
        let yaw = a.facing;
        const halfW = this.config.boardHalfW;
        const halfZ = this.config.boardHalfZ;
        const margin = radius * 0.8;
        const off =
            halfW !== undefined && halfZ !== undefined && (Math.abs(a.x) > halfW - margin || Math.abs(a.z) > halfZ - margin);
        if (off) {
            // at the edge: back in toward the middle, the pass starts over
            a.strafeOut = false;
            yaw = detAtan2(a.x, a.z);
        } else if (target) {
            const dx = target.x - a.x;
            const dz = target.z - a.z;
            const dist = hypot(dx, dz);
            if (a.strafeOut) {
                if (dist > radius * extend) a.strafeOut = false;
            } else {
                // over it (or under its own turning circle): fly on past
                const fwdX = -detSin(a.facing);
                const fwdZ = -detCos(a.facing);
                const side = fwdX * dz - fwdZ * dx >= 0 ? 1 : -1;
                // the centre of the circle it would turn on toward the target
                const cx = a.x + -fwdZ * side * radius;
                const cz = a.z + fwdX * side * radius;
                if (dist < Math.max(radius * 0.5, a.radius + target.radius) || hypot(target.x - cx, target.z - cz) < radius * 0.95) {
                    a.strafeOut = true;
                }
            }
            if (!a.strafeOut) {
                yaw = detAtan2(-dx, -dz);
                // coming round: one way, all the way (with the target right behind, which side is
                // nearer flips every step — it would fly straight on for good)
                const off = wrapPi(yaw - a.facing);
                if (Math.abs(off) > STRAFE_COMMIT_TURN) {
                    a.strafeTurn ??= off >= 0 ? 1 : -1;
                    yaw = a.facing + a.strafeTurn * STRAFE_COMMIT_TURN;
                } else a.strafeTurn = undefined;
            }
        }
        faceToward(a, yaw, dt);
        const move = speed * dt;
        a.x += -detSin(a.facing) * move;
        a.z += -detCos(a.facing) * move;
    }

    /**
     * Attack runs (UnitType.strafe.runs), like a fighter plane: never slow, never still. Hunting
     * (phase 0) it climbs to its cruise height and — once far enough off a target — turns onto it;
     * lined up, it starts its run (1): straight at it, diving low and fast, the only time it
     * breathes (flameFocus). Past it, it pulls up (2) and flies on, no target, until it may hunt
     * again. Deterministic: sim state, det math.
     */
    private stepRuns(a: Actor, target: Actor | null, runs: NonNullable<NonNullable<UnitType['strafe']>['runs']>, stats: ResolvedStats, d: { speedMult: number }, dt: number): void {
        const base = stats.speed * this.moveSpeedFactor(a, d.speedMult);
        const rate = a.unit.type.turnRate ?? DEFAULT_TURN_RATE;
        const radius = Math.max(1, base / rate);
        let phase = a.runPhase ?? 0;
        let yaw = a.facing;
        let turn = rate;
        let wantAlt = runs.cruiseAlt;
        let vRate = runs.climbRate;
        let speedMul = 1;
        const halfW = this.config.boardHalfW;
        const halfZ = this.config.boardHalfZ;
        const margin = radius * 0.8;
        const off = halfW !== undefined && halfZ !== undefined && (Math.abs(a.x) > halfW - margin || Math.abs(a.z) > halfZ - margin);
        if (phase === 1) {
            const t = a.runTarget;
            const fwdX = -detSin(a.facing);
            const fwdZ = -detCos(a.facing);
            // its target still ahead (not yet pastBy behind its nose): steer onto it early, the last
            // stretch straight on; past it (or gone) straight on while foes lie ahead in its lane
            const ahead = !!t && t.alive && (t.x - a.x) * fwdX + (t.z - a.z) * fwdZ >= -runs.pastBy;
            if (ahead && hypot(t!.x - a.x, t!.z - a.z) > runs.straightFor) yaw = detAtan2(-(t!.x - a.x), -(t!.z - a.z));
            else if (!ahead) {
                a.runTarget = null;
                if (!this.foeInLane(a, fwdX, fwdZ, runs.laneHalf)) phase = 2;
            }
            if (this.elapsed - (a.runSince ?? this.elapsed) > runs.maxRun) phase = 2;
            if (phase === 1) {
                turn = rate * runs.runTurn;
                wantAlt = runs.diveAlt;
                vRate = runs.diveRate;
                speedMul = runs.diveSpeed;
            } else a.runOutUntil = this.elapsed + runs.outSeconds;
        }
        if (phase === 2) {
            a.runTarget = null;
            a.strafeTurn = undefined;
            speedMul = runs.climbSpeed;
            if (this.elapsed >= (a.runOutUntil ?? 0) - 1e-9) phase = 0;
        }
        if (phase === 0) {
            // up high it banks hard: a tighter circle than on a run
            turn = rate * runs.huntTurn;
            if (off) {
                // at the edge: back toward the middle
                yaw = detAtan2(a.x, a.z);
                a.strafeTurn = undefined;
            } else {
                // the one it hunts: whichever it gets onto a run soonest (not just the nearest — one
                // right under it can't be dived at); kept unless another is clearly quicker to reach
                const prey = this.pickPrey(a, target, runs, radius);
                a.runTarget = prey;
                if (prey) {
                    const dx = prey.x - a.x;
                    const dz = prey.z - a.z;
                    const dist = hypot(dx, dz);
                    const toward = detAtan2(-dx, -dz);
                    const offNose = wrapPi(toward - a.facing);
                    const room = this.statsOf(a).range + a.radius + RUN_ROOM;
                    // far enough out (or coming round already): turn in onto it; too near, off away
                    // from it first, out to its run-in — then round, and in
                    if (a.runAway && dist >= runs.runIn) a.runAway = false;
                    else if (!a.runAway && dist < room && Math.abs(offNose) > RUN_ROUGHLY) {
                        a.runAway = true;
                        a.strafeTurn = undefined;
                    }
                    if (a.runAway) {
                        yaw = detAtan2(dx, dz);
                    } else {
                        // far enough to line up: come round onto it, one way all the way
                        yaw = toward;
                        if (Math.abs(offNose) > STRAFE_COMMIT_TURN) {
                            a.strafeTurn ??= offNose >= 0 ? 1 : -1;
                            yaw = a.facing + a.strafeTurn * STRAFE_COMMIT_TURN;
                        } else a.strafeTurn = undefined;
                    }
                    // the run begins: lined up from far, or roughly coming at it with room to dive in
                    if ((Math.abs(offNose) <= RUN_LINED_UP && dist >= room) || (Math.abs(offNose) <= RUN_ROUGHLY && dist >= room && dist < runs.runIn)) {
                        phase = 1;
                        a.runSince = this.elapsed;
                        a.strafeTurn = undefined;
                    }
                }
            }
        }
        // hunting, whatever it hunts: a foe lying ahead in its lane, far enough to dive at — a run on that one
        if (phase === 0 && !off) {
            // nearer than a planned run's room: it dives at once and breathes on the way down
            const near = (this.statsOf(a).range + a.radius) * RUN_ON_WAY;
            const onWay = this.foeAhead(a, -detSin(a.facing), -detCos(a.facing), runs.laneHalf, near, runs.runIn);
            if (onWay) {
                phase = 1;
                a.runTarget = onWay;
                a.runSince = this.elapsed;
                a.runAway = false;
                a.strafeTurn = undefined;
            }
        }
        a.runPhase = phase;
        // with inertia, like a plane: it eases into a turn and out of it (the nearer its heading, the
        // gentler), into a climb or dive and levels out early, and gathers or loses speed
        const dYaw = wrapPi(yaw - a.facing);
        const wantTurn = Math.max(-turn, Math.min(turn, dYaw * RUN_TURN_GAIN));
        a.turnVel = approach(a.turnVel ?? 0, wantTurn, rate * RUN_TURN_ACCEL * dt);
        a.facing = wrapPi(a.facing + a.turnVel * dt);
        a.mesh.rotation.y = a.facing;
        const wantClimb = Math.max(-runs.diveRate, Math.min(runs.climbRate, (wantAlt - a.altitude) * RUN_CLIMB_GAIN));
        a.climbVel = approach(a.climbVel ?? 0, wantClimb, RUN_CLIMB_ACCEL * dt);
        a.altitude = Math.max(RUN_FLOOR, a.altitude + a.climbVel * dt);
        void vRate;
        a.speedNow = approach(a.speedNow ?? 1, speedMul, RUN_SPEED_ACCEL * dt);
        const move = base * a.speedNow * dt;
        a.x += -detSin(a.facing) * move;
        a.z += -detCos(a.facing) * move;
    }

    /**
     * Attack runs: the foe on the ground `a` gets onto a run soonest, scored as flight distance — the
     * way there plus the turn to face it (its turning radius × the angle off its nose); one too near
     * to dive at needs a fly-out first (out to its run-in and back). It keeps its prey unless
     * another scores under {@link PREY_SWITCH} of it.
     */
    private pickPrey(a: Actor, fallback: Actor | null, runs: NonNullable<NonNullable<UnitType['strafe']>['runs']>, radius: number): Actor | null {
        const native = effectiveTargets(a.unit.type, a.unit.seat, this.config.hasTech, this.config.types);
        const room = this.statsOf(a).range + a.radius + RUN_ROOM;
        const score = (b: Actor): number => {
            const dx = b.x - a.x;
            const dz = b.z - a.z;
            const dist = hypot(dx, dz);
            const off = Math.abs(wrapPi(detAtan2(-dx, -dz) - a.facing));
            if (dist < room) return runs.runIn * 2 + (Math.PI - off) * radius;
            return dist + off * radius * PREY_TURN_COST;
        };
        let best: Actor | null = null;
        let bestScore = Infinity;
        for (const b of this.actors) {
            if (!this.foeFor(a, b, native) || this.airborne(b)) continue;
            const sc = score(b);
            if (sc < bestScore) {
                bestScore = sc;
                best = b;
            }
        }
        const kept = a.runTarget?.alive && this.foeFor(a, a.runTarget, native) ? a.runTarget : null;
        if (kept && (!best || score(kept) * PREY_SWITCH <= bestScore)) return kept;
        return best ?? fallback;
    }

    /** whether a foe it breathes at stands ahead of `a` in its lane: within its reach ahead, at most `half` to either side */
    private foeInLane(a: Actor, fwdX: number, fwdZ: number, half: number): boolean {
        return this.foeAhead(a, fwdX, fwdZ, half, 0, this.statsOf(a).range + a.radius) !== null;
    }

    /** the nearest foe on the ground ahead of `a` in its lane: `from`..`to` ahead, at most `half` to either side */
    private foeAhead(a: Actor, fwdX: number, fwdZ: number, half: number, from: number, to: number): Actor | null {
        const native = effectiveTargets(a.unit.type, a.unit.seat, this.config.hasTech, this.config.types);
        let best: Actor | null = null;
        let bestAlong = Infinity;
        for (const b of this.actors) {
            if (!this.foeFor(a, b, native) || this.airborne(b)) continue;
            const dx = b.x - a.x;
            const dz = b.z - a.z;
            const along = dx * fwdX + dz * fwdZ;
            if (along <= from || along > to + b.radius || along >= bestAlong) continue;
            if (Math.abs(dx * fwdZ - dz * fwdX) > half + b.radius) continue;
            best = b;
            bestAlong = along;
        }
        return best;
    }

    /**
     * Horde forest-ring spawn, walking in: no targeting, no crowd/blocker
     * avoidance, no attacks — just a straight seek toward board center at
     * the unit's own normal speed, until it crosses into the playable AABB
     * (checked against `config.boardHalfW`/`boardHalfZ`), at which point
     * `marchIn` clears for good and every other system in `step()` starts
     * treating it as a completely ordinary combat actor from the very next
     * step. One-way and deliberately cheap — see `SimConfig.boardHalfW`.
     */
    private stepMarchIn(a: Actor, dt: number): void {
        const halfW = this.config.boardHalfW;
        const halfZ = this.config.boardHalfZ;
        if (halfW !== undefined && halfZ !== undefined && Math.abs(a.x) <= halfW && Math.abs(a.z) <= halfZ) {
            a.unit.marchIn = false;
            return;
        }
        const dist = hypot(a.x, a.z) || 1e-6;
        const stats = this.statsOf(a);
        const speed = stats.speed;
        const move = speed * dt;
        a.x += (-a.x / dist) * move;
        a.z += (-a.z / dist) * move;
        faceToward(a, detAtan2(a.x / dist, a.z / dist), dt);
    }

    /**
     * Rocket extras: armed on the pad until the first enemy (per the
     * can-attack matrix) comes into range, then the whole rocket lifts off,
     * homes onto it, and detonates — once, then it's spent for good.
     */
    private stepRockets(dt: number): void {
        for (const a of this.actors) {
            const spec = a.unit.type.rocket;
            if (!spec || !a.alive) continue;
            if (this.isSpawning(a)) continue; // arms only once it has arrived
            if (!a.rocketTarget) {
                const target = this.closestEnemy(a);
                if (!target) continue;
                const dist = hypot(target.x - a.x, target.z - a.z);
                if (dist <= spec.range) a.rocketTarget = target;
                continue;
            }
            // homing: retarget if the victim died mid-flight, else chase it
            if (!a.rocketTarget.alive) {
                a.rocketTarget = this.closestEnemy(a);
                if (!a.rocketTarget) {
                    this.detonateRocket(a, spec);
                    continue;
                }
            }
            // dead-straight beeline from the hover spot onto the target
            const t = a.rocketTarget;
            const dx = t.x - a.x;
            const dy = t.altitude + 0.5 - a.altitude;
            const dz = t.z - a.z;
            const dist = hypot(dx, dy, dz) || 1e-6;
            const move = Math.min(spec.speed * dt, dist);
            a.x += (dx / dist) * move;
            a.altitude += (dy / dist) * move;
            a.z += (dz / dist) * move;
            a.mesh.position.set(a.x - a.unit.world.x, a.altitude, a.z - a.unit.world.z);
            // nose along the flight path
            const pitch = Math.atan2(dy, hypot(dx, dz) || 1e-6);
            a.mesh.rotation.set(pitch, Math.atan2(-dx, -dz), 0, 'YXZ');
            if (dist - move < 1.5) this.detonateRocket(a, spec);
        }
    }

    private detonateRocket(a: Actor, spec: { damage: number; splash: number }): void {
        this.explode({ damage: spec.damage, team: actorTeam(a), source: a.unit }, a.x, a.z, spec.splash);
        this.events.push({
            kind: 'explosion',
            x: a.x,
            y: Math.max(0.3, a.altitude),
            z: a.z,
            radius: spec.splash,
            rocket: true,
        });
        a.alive = false;
        a.mesh.visible = false;
        a.unit.consumed = true; // spent — removed at the round reset
    }

    /**
     * Earliest enemy-ward hit on a world segment from (ox,oy,oz) along (sx,sy,sz).
     * Same rules as projectiles: outgoing shots from inside a dome pass;
     * wall / roof entry from outside is absorbed.
     */
    private enemyShieldHitOnSegment(
        ox: number,
        oy: number,
        oz: number,
        sx: number,
        sy: number,
        sz: number,
        team: BattleTeam,
    ): { shield: Actor; t: number; x: number; y: number; z: number } | null {
        let best: { shield: Actor; t: number } | null = null;
        for (const s of this.actors) {
            const spec = this.domeOf(s);
            if (!spec || actorTeam(s) === team) continue;
            const cx = ox - s.x;
            const cz = oz - s.z;
            const r2 = spec.radius * spec.radius;
            const startInside2d = cx * cx + cz * cz <= r2;
            if (startInside2d && oy <= spec.height) continue; // fired from inside: outgoing passes
            if (!startInside2d) {
                const a2 = sx * sx + sz * sz;
                if (a2 >= 1e-9) {
                    const b = 2 * (cx * sx + cz * sz);
                    const c = cx * cx + cz * cz - r2;
                    const disc = b * b - 4 * a2 * c;
                    if (disc >= 0) {
                        const t = (-b - Math.sqrt(disc)) / (2 * a2);
                        if (t >= 0 && t <= 1 && oy + sy * t <= spec.height && (!best || t < best.t)) {
                            best = { shield: s, t };
                        }
                    }
                }
            }
            if (oy > spec.height && sy < 0) {
                const t = (spec.height - oy) / sy;
                if (t >= 0 && t <= 1) {
                    const qx = ox + sx * t - s.x;
                    const qz = oz + sz * t - s.z;
                    if (qx * qx + qz * qz <= r2 && (!best || t < best.t)) best = { shield: s, t };
                }
            }
        }
        if (!best) return null;
        return {
            shield: best.shield,
            t: best.t,
            x: ox + sx * best.t,
            y: oy + sy * best.t,
            z: oz + sz * best.t,
        };
    }

    /**
     * Ward dome took a hit — ripple + impact_ward SFX. Beams call this every
     * tick while chewing; throttle per shield so we don't spam.
     */
    private emitWardImpact(
        shield: Actor,
        x: number,
        y: number,
        z: number,
        minGapSec = 0.14,
    ): void {
        const prev = this.lastWardImpactAt.get(shield.index) ?? -Infinity;
        if (this.elapsed - prev < minGapSec) return;
        this.lastWardImpactAt.set(shield.index, this.elapsed);
        this.events.push({
            kind: 'impact',
            x,
            y,
            z,
            ward: true,
            scar: false,
        });
    }

    /**
     * Shield extras: a projectile crossing an enemy dome's boundary from the
     * OUTSIDE below its height is absorbed into the dome's damage pool.
     * Returns the earliest crossing on this step's flight segment.
     */
    private shieldCrossing(
        p: Projectile,
        sx: number,
        sy: number,
        sz: number,
    ): { shield: Actor; t: number } | null {
        const hit = this.enemyShieldHitOnSegment(p.x, p.y, p.z, sx, sy, sz, p.team);
        return hit ? { shield: hit.shield, t: hit.t } : null;
    }

    /**
     * The ward dome an actor holds up now: a Shield extra's (its own HP the pool), or one it
     * carries (Rolling Ward, while its pool lasts) — null when none, or it is gone.
     */
    private domeOf(a: Actor): { radius: number; height: number } | null {
        if (!a.alive) return null;
        if (a.unit.type.shield) return a.unit.type.shield;
        return a.dome && a.dome.hp > 0 ? a.dome : null;
    }

    /** a dome takes `amount` into its pool, breaking when it runs dry (see domeOf) */
    private hurtDome(d: Actor, amount: number): void {
        if (d.unit.type.shield) {
            d.hp -= amount;
            d.hurtTimer = HURT_BAR_SECONDS;
            if (d.hp <= 0) this.breakShield(d);
            return;
        }
        const dome = d.dome;
        if (!dome || dome.hp <= 0) return;
        dome.hp -= amount;
        if (dome.hp <= 0) {
            // the carried dome bursts; the engine under it goes on
            dome.hp = 0;
            this.events.push({ kind: 'impact', x: d.x, y: dome.height * 0.5, z: d.z, ward: true, scar: false });
        }
    }

    private breakShield(s: Actor): void {
        s.alive = false;
        s.mesh.visible = false;
        s.unit.consumed = true; // broken — gone for good at the round reset
        this.events.push({
            kind: 'death',
            x: s.x,
            y: 2,
            z: s.z,
            big: true,
            wear: resolveDeathWear(s.unit.type),
            structure: !!s.unit.type.structure,
            unitTypeId: s.unit.type.id,
        });
    }

    /** spawns one or more bullets from the shooter's muzzle (see resolved {@link ResolvedStats.projectileCount}) */
    private fireVolley(a: Actor, target: Actor, damage: number, speed: number): void {
        // Same whiff rules as melee — cooldown already advanced by the caller.
        if (!this.groundSwatConnects(a, target)) return;
        const n = Math.max(1, Math.floor(this.statsOf(a).projectileCount));
        // a shooter that kneels to fire stays put until it is up again
        if (a.unit.type.fireRoot) a.rootedUntil = this.elapsed + a.unit.type.fireRoot;
        for (let i = 0; i < n; i++) {
            this.fire(a, target, damage, speed, i);
        }
    }

    /**
     * The muzzle of a body that sits on the slope (ModelSpec.groundConform, the catapult): its
     * AttackNode pitched and rolled with the ground under its wheels, as the render poses it
     * (conformToGround) — so a stone leaves from the bucket as drawn, high up on a tilted cart.
     * Null for a body that stands level. Sim heights (simGroundHeightAt) and det trig only.
     */
    private conformedMuzzle(a: Actor, local: { x: number; y: number; z: number }, modelKey: string): { x: number; y: number; z: number } | null {
        if (a.altitude > 0 || a.crawlY !== undefined) return null;
        const spec = groundConformOf(modelKey);
        const skin = spec ? instancedSkinOf(modelKey) : null;
        if (!spec || !skin) return null;
        const sc = a.unit.visualMeshScale();
        const halfL = (spec.length * sc * (skin.rootPerModel ?? 1)) / 2;
        const halfW = (spec.width * sc * (skin.rootPerModel ?? 1)) / 2;
        const c = detCos(a.facing);
        const s = detSin(a.facing);
        // rest forward −Z, right +X (as conformToGround)
        const fx = -s, fz = -c, rx = c, rz = -s;
        const front = simGroundHeightAt(a.x + fx * halfL, a.z + fz * halfL);
        const back = simGroundHeightAt(a.x - fx * halfL, a.z - fz * halfL);
        const right = simGroundHeightAt(a.x + rx * halfW, a.z + rz * halfW);
        const left = simGroundHeightAt(a.x - rx * halfW, a.z - rz * halfW);
        const pitch = detAtan2(front - back, 2 * halfL);
        const roll = detAtan2(right - left, 2 * halfW);
        const cp = detCos(pitch), sp = detSin(pitch), cr = detCos(roll), sr = detSin(roll);
        // yaw-first Euler (YXZ): roll about z, then pitch about x, then the facing about y
        const x0 = local.x * sc, y0 = local.y * sc, z0 = local.z * sc;
        const x1 = x0 * cr - y0 * sr;
        const y1 = x0 * sr + y0 * cr;
        const y2 = y1 * cp - z0 * sp;
        const z2 = y1 * sp + z0 * cp;
        return {
            x: a.x + x1 * c + z2 * s,
            y: (front + back + right + left) / 4 + GROUND_UNIT_Y + y2,
            z: a.z - x1 * s + z2 * c,
        };
    }

    /**
     * How far the target `t` (s) from now is from where it is — in a straight line by its last step;
     * a shooter that reads flight ({@link UnitType.projectileLeadCurve}) at a flyer on attack runs
     * along its curve, climb and dive. `alt`: its height then. Deterministic (det math).
     */
    private leadOffset(at: UnitType, target: Actor, t: number): { x: number; z: number; alt: number } {
        const dtPrev = this.prevStepDt || 1e-3;
        const tvx = target.mvX / dtPrev;
        const tvz = target.mvZ / dtPrev;
        if (at.projectileLeadCurve && target.unit.type.strafe?.runs) {
            const v = hypot(tvx, tvz);
            const w = target.turnVel ?? 0;
            const f = target.facing;
            const alt = Math.max(RUN_FLOOR, target.altitude + (target.climbVel ?? 0) * t);
            if (Math.abs(w) < 1e-3) return { x: -detSin(f) * v * t, z: -detCos(f) * v * t, alt };
            return { x: (v / w) * (detCos(f + w * t) - detCos(f)), z: -(v / w) * (detSin(f + w * t) - detSin(f)), alt };
        }
        // free-flight divers change altitude every step — lead the height too
        const tvy = target.unit.type.freeFlight ? (target.altitude - target.prevAltitude) / dtPrev : 0;
        return { x: tvx * t, z: tvz * t, alt: target.altitude + tvy * t };
    }

    /**
     * A ballistic shooter with a fire cone turns onto where its shot meets the target, not onto
     * the target: (dx, dz) to it from `a`, led by the shot's flight (a straight shot's horizontal
     * speed, refined twice). Others: (dx, dz) as they are.
     */
    private coneLead(a: Actor, target: Actor, dx: number, dz: number): { x: number; z: number } {
        const at = a.unit.type;
        // (a fixed lob — the mortar — aims where the target is now, no lead)
        if (at.fireConeDeg === undefined || !at.projectileBallistic || !at.projectileSpeed || at.projectileLaunchAngleDeg !== undefined) return { x: dx, z: dz };
        const hSpeed = at.projectileSpeed / CLASSIC_LOFT_TIME[0]!;
        let x = dx;
        let z = dz;
        for (let i = 0; i < 2; i++) {
            const o = this.leadOffset(at, target, hypot(x, z) / hSpeed);
            x = dx + o.x;
            z = dz + o.z;
        }
        return { x, z };
    }

    /** {@link UnitType.fireConeDeg}: faces (dx, dz) closely enough to shoot — always, without a cone */
    private aimedAt(a: Actor, dx: number, dz: number): boolean {
        const cone = a.unit.type.fireConeDeg;
        if (cone === undefined) return true;
        return facingAligned(a, detAtan2(-dx, -dz), (cone * Math.PI) / 180);
    }

    /**
     * {@link UnitType.turnFling}: a shot let go while the shooter turns drifts sideways in the air,
     * along the way the muzzle swings (its speed: the turn this step × its distance from the centre).
     */
    private turnDrift(a: Actor, mx: number, mz: number): { drift?: { x: number; z: number } } {
        const fling = a.unit.type.turnFling;
        if (!fling) return {};
        const w = wrapPi(a.facing - a.prevFacing) / BattleSim.STEP;
        if (Math.abs(w) < 1e-6) return {};
        return { drift: { x: w * (mz - a.z) * fling, z: -w * (mx - a.x) * fling } };
    }

    /** spawns a bullet from the shooter's muzzle toward the target's primary hit volume */
    private fire(a: Actor, target: Actor, damage: number, speed: number, shotIndex = 0): void {
        const at = a.unit.type;
        const shotScale = this.statsOf(a).projectileScale;
        // the arc the line-of-fire check found clear (a blocked path still fires the low one)
        const shot = this.planShot(a, target, speed, shotIndex, this.shotLoft(a, target) || 1, true)!;
        const { mx, mz, muzzleY, vx, vy, vz, gravity, expectedFlight, aimX, aimZ } = shot;
        if (turretPitchOf(at.modelId ?? at.id)) {
            // render-only: the cradle shows this lob (see syncMeshes)
            const direct = Math.atan2(this.aimHeightOf(target) - muzzleY, Math.hypot(aimX - mx, aimZ - mz));
            a.shotAim = { target, lob: Math.atan2(vy, Math.hypot(vx, vz)) - direct, muzzleUp: muzzleY - a.footY };
        }
        this.projectiles.push({
            x: mx,
            y: muzzleY,
            z: mz,
            px: mx,
            py: muzzleY,
            pz: mz,
            vx,
            vy,
            vz,
            damage,
            team: actorTeam(a),
            source: a.unit,
            ...(this.airborne(a) ? { fromAir: true } : {}),
            style: at.projectileStyle ?? 'bolt',
            scale: shotScale,
            ...(typeof at.projectileScaleEnd === 'number' &&
            typeof shotScale === 'number'
                ? { scaleEnd: at.projectileScaleEnd, ox: mx, oz: mz, tx: aimX, tz: aimZ }
                : {}),
            lit: (() => {
                const style = at.projectileStyle ?? 'bolt';
                // arrows / bolts carry a tip flame, a stone burns as a whole
                // (pitch-soaked mortar shot) — see FireFx.syncProjectileTips
                if (style !== 'arrow' && style !== 'largeArrow' && style !== 'stone') return false;
                const fire = this.fireProfileOf(a.unit);
                return !!(fire?.burn || fire?.ground);
            })(),
            gravity,
            ...this.turnDrift(a, mx, mz),
            ...(() => {
                const b = at.breath ? this.breathOf(a.unit) : null;
                return b?.frost ? { element: 'frost' as const } : b?.acid ? { element: 'acid' as const } : b?.hex ? { element: 'hex' as const } : {};
            })(),
            target: at.homing ? target : undefined,
            ...(target.unit.type.wall ? { aimWall: target } : {}),
            // a real rock (not the hammerer's swelling blast disc) is a body once it lands
            ...((at.projectileStyle ?? 'bolt') === 'stone' && at.projectileScaleEnd == null && !at.homing
                ? {
                      stone: {
                          landed: false,
                          rolling: false,
                          bounces: 0,
                          blastMult: 1,
                          refSpeed: 1,
                          radius: STONE_MESH_RADIUS * (typeof shotScale === 'number' ? shotScale : 1),
                          spin: 0,
                          hit: new Set<number>(),
                      },
                  }
                : {}),
            // Long hang must outlive the default 3s TTL or stones vanish mid-arc.
            ttl: Math.max(PROJECTILE_TTL, expectedFlight + 1),
        });
        this.events.push({
            kind: 'muzzle',
            x: mx,
            y: muzzleY,
            z: mz,
            style: at.projectileStyle ?? 'bolt',
            unitTypeId: at.id,
            ...(at.muzzleBlast && Math.hypot(vx, vz) > 1e-6
                ? { blast: { dx: vx / Math.hypot(vx, vz), dz: vz / Math.hypot(vx, vz) } }
                : {}),
            ...(at.muzzleFlame && Math.hypot(vx, vy, vz) > 1e-6
                ? {
                      flame: {
                          scale: at.muzzleFlame,
                          dx: vx / Math.hypot(vx, vy, vz),
                          dy: vy / Math.hypot(vx, vy, vz),
                          dz: vz / Math.hypot(vx, vy, vz),
                      },
                  }
                : {}),
        });
    }

    /**
     * Line of fire: the lowest arc (1 normal, 2–3 steeper lobs) whose flight
     * clears the board relief on the way to the target, or 0 when a hill or a
     * cliff eats every one. Read from the sim's terrain grid, so every machine
     * agrees; held for {@link LOS_RECHECK_S}.
     */
    private shotLoft(a: Actor, target: Actor): number {
        const speed = a.unit.type.projectileSpeed;
        if (!speed) return 1;
        const key = a.index * 1048576 + target.index;
        const known = this.losCache.get(key);
        if (known && known.until > this.elapsed) return known.loft;
        let loft = 0;
        const stop: { wall: Actor | null } = { wall: null };
        for (let level = 1; level <= CLASSIC_LOFT_TIME.length; level++) {
            const plan = this.planShot(a, target, speed, 0, level, false);
            if (!plan) break;
            if (this.shotClears(plan, a, target, undefined, level === 1 ? stop : undefined)) {
                loft = level;
                break;
            }
        }
        this.losCache.set(key, { until: this.elapsed + LOS_RECHECK_S, loft, wall: loft > 0 ? null : stop.wall });
        return loft;
    }

    /**
     * Line of fire for a beam (the wizard's convert ray, the prism's beam): a
     * straight segment from where the beam leaves (its muzzle, see
     * {@link beamRayOrigin}) to the target's hit point must stay above the
     * board relief and clear of buildings and wall stone. Uses sim positions
     * only; held for {@link LOS_RECHECK_S}.
     */
    private rayLineOpen(a: Actor, target: Actor): boolean {
        const key = a.index * 1048576 + target.index;
        const known = this.losCache.get(key);
        if (known && known.until > this.elapsed) return known.loft > 0;
        // the muzzle's height, not a guess: the prism's sits at 3.6, just over a wall's crown
        const fy = this.beamRayOrigin(a).y - a.footY + this.feetY(a);
        const tt = target.unit.type;
        const wall = !!tt.wall;
        let tx = target.x;
        let tz = target.z;
        let ty = this.feetY(target) + projectileAimY(tt) * tt.meshScale;
        if (wall) ({ x: tx, y: ty, z: tz } = this.beamAim(a, target));
        const dx = tx - a.x;
        const dz = tz - a.z;
        const total = hypot(dx, dz);
        const skipStart = a.radius + 0.5;
        const skipEnd = wall ? 0.8 : target.radius + 0.8;
        const n = Math.min(160, Math.max(2, Math.ceil(total / LOS_SAMPLE_WU)));
        const buildings = this.buildingsNearLine(a, target, a.x, a.z, tx, tz);
        let open = true;
        let stoppedBy: Actor | null = null;
        for (let i = 1; i < n && open; i++) {
            const f = i / n;
            const x = a.x + dx * f;
            const y = fy + (ty - fy) * f;
            const z = a.z + dz * f;
            // a marked wall: reaching its stone (or a neighbour's overlapping it) is the hit
            if (wall && this.nearWallStone(target, x, z)) break;
            if (buildings.length > 0 && this.insideBuilding(buildings, x, y, z)) open = false;
            if (this.wallBoxes.length > 0 && this.insideWallStone(x, y, z, a.unit.hostUnitId)) {
                open = false;
                stoppedBy = this.wallStoneAt(x, z, a, target);
            }
            const along = total * f;
            if (along < skipStart || total - along < skipEnd) continue;
            if (y < simGroundHeightAt(x, z) + LOS_CLEARANCE) open = false;
        }
        this.losCache.set(key, { until: this.elapsed + LOS_RECHECK_S, loft: open ? 1 : 0, wall: stoppedBy });
        return open;
    }

    /**
     * Where a beam hits `target`: its aim height over its centre — for a wall
     * the middle of its stone at the stretch nearest the caster, half its
     * crown up. A fresh object.
     */
    private beamAim(caster: Actor, target: Actor): { x: number; y: number; z: number } {
        const tt = target.unit.type;
        if (!tt.wall) return { x: target.x, y: target.footY + projectileAimY(tt) * tt.meshScale, z: target.z };
        const p = this.aimAt(target, caster.x, caster.z, true);
        const x = p.x;
        const z = p.z;
        let top = 0;
        for (const r of this.wallBoxes) if (r.owner === target) top = r.top;
        return { x, y: simGroundHeightAt(x, z) + top * 0.5, z };
    }

    /**
     * Buildings (either side) whose hit volumes come near the xz line from
     * the shooter to the target — the ones a line-of-fire check must test.
     * The target itself doesn't block, and neither does the building a
     * garrison stands on: its archers lean over their own battlements.
     */
    private buildingsNearLine(a: Actor, target: Actor, x0: number, z0: number, x1: number, z1: number): Actor[] {
        const result = this.buildingScratch;
        result.length = 0;
        const lx = x1 - x0;
        const lz = z1 - z0;
        const len2 = lx * lx + lz * lz || 1e-9;
        for (const b of this.structures) {
            // the building a target is posted on: its parapet decides (crownAt), not its bulk
            if (b === target || b === a || b.unit.id === a.unit.hostUnitId || b.unit.id === target.unit.hostUnitId) continue;
            const type = b.unit.type;
            if (type.colliders.length === 0) continue;
            let reach = 0;
            for (const c of type.colliders) reach = Math.max(reach, c.r * type.meshScale);
            const t = Math.max(0, Math.min(1, ((b.x - x0) * lx + (b.z - z0) * lz) / len2));
            const qx = x0 + lx * t - b.x;
            const qz = z0 + lz * t - b.z;
            if (qx * qx + qz * qz <= (reach + 0.5) * (reach + 0.5)) result.push(b);
        }
        return result;
    }

    /** whether a point lies inside one of these buildings' hit volumes */
    private insideBuilding(buildings: Actor[], x: number, y: number, z: number): boolean {
        for (const b of buildings) {
            const type = b.unit.type;
            for (const c of type.colliders) {
                const r = c.r * type.meshScale;
                const dy = y - (b.footY + c.y * type.meshScale);
                const dx = x - b.x;
                const dz = z - b.z;
                if (dx * dx + dy * dy + dz * dz < r * r) return true;
            }
        }
        return false;
    }

/**
     * How the high-ground rule counts for this pair. A flyer hovers wherever it
     * likes, so its altitude is never high ground: an airborne shooter gains
     * nothing, and a flyer climbing above a ground shooter costs that shooter
     * nothing — but a hill still helps against a flyer below it.
     */
    private elevationCounts(shooter: Actor, target: Actor): ElevationMode {
        // a shooter posted on a wall or a building stands on it: its altitude
        // is real high ground (the deploy range ring has always shown it so)
        if (!shooter.unit.type.projectileSpeed || (shooter.altitude > 0 && shooter.unit.pinnedY == null)) return 'none';
        return this.airborne(target) ? 'gainOnly' : 'full';
    }

    /** whether this unit's attack (shot or beam) can reach the target over the terrain */
    private attackLineOpen(a: Actor, target: Actor): boolean {
        if (a.unit.type.projectileSpeed) return this.shotLoft(a, target) > 0;
        if (a.unit.type.convertRay || a.unit.type.rampBeam || a.unit.type.flame) return this.rayLineOpen(a, target);
        return true;
    }

    /** the wall whose stone is at (x, z) — not the one `a` stands on, not the one it aims at */
    private wallStoneAt(x: number, z: number, a: Actor, target: Actor): Actor | null {
        for (const r of this.wallBoxes) {
            if (r.owner === target || r.owner.unit.id === a.unit.hostUnitId || r.owner.gateOpen) continue;
            if (insideBox(x, z, r, 0)) return r.owner;
        }
        return null;
    }

    /**
     * What blocks the shot becomes the target (shooters and beams): the enemy wall that stops `a`'s
     * attack on `target` (in reach, behind that wall), when `a` can hit the
     * wall from where it stands — so it breaks the wall from its own distance
     * instead of walking up. Null when no such wall.
     */
    private wallInTheWay(a: Actor, target: Actor, range: number, minRange: number): Actor | null {
        if (!this.inReachOf(a, target, range) || this.attackLineOpen(a, target)) return null;
        const wall = this.losCache.get(a.index * 1048576 + target.index)?.wall ?? null;
        if (!wall || !wall.alive || actorTeam(wall) === actorTeam(a)) return null;
        const d2 = this.gap2(a, wall);
        const reach = this.reachOf(a, wall, range);
        if (d2 > reach * reach) return null;
        if (minRange > 0 && d2 < (minRange + a.radius + wall.radius) ** 2) return null;
        return this.attackLineOpen(a, wall) ? wall : null;
    }

    /** whether a planned flight stays above the ground between the shooter and the target */
    /** `why` (debug): where and on what the flight is stopped; `stop`: the wall it is stopped in */
    private shotClears(p: ShotPlan, a: Actor, target: Actor, why?: string[], stop?: { wall: Actor | null }): boolean {
        const flat = hypot(p.vx, p.vz);
        const flight = p.expectedFlight;
        if (flat < 1e-6 || flight <= 0) return true;
        const g = p.gravity ?? 0;
        // stepProjectiles integrates velocity first, so the bullet sits ½·g·dt·t below the exact parabola
        const dt = this.prevStepDt;
        const total = flat * flight;
        const skipStart = a.radius + 0.5;
        const skipEnd = target.radius + 0.8;
        const n = Math.min(160, Math.max(2, Math.ceil(total / LOS_SAMPLE_WU)));
        // a wall crawler's shot hits only units: it flies through walls and buildings
        const stone = !a.unit.type.wallCrawler;
        const buildings = stone ? this.buildingsNearLine(a, target, p.mx, p.mz, p.mx + p.vx * flight, p.mz + p.vz * flight) : [];
        // only the walls and parapets its flight passes over at all (a box round it): the samples
        // below ask those, not every one on the board — the same answer, in the same order
        const ex = p.mx + p.vx * flight;
        const ez = p.mz + p.vz * flight;
        const minX = Math.min(p.mx, ex);
        const maxX = Math.max(p.mx, ex);
        const minZ = Math.min(p.mz, ez);
        const maxZ = Math.max(p.mz, ez);
        const nearWalls = stone ? this.wallBoxes.filter((r) => r.x1 >= minX && r.x0 <= maxX && r.z1 >= minZ && r.z0 <= maxZ) : [];
        const crowns = stone
            ? this.structures.filter((b) => {
                  const c = this.crownOf(b);
                  return !!c && b.x + c.r >= minX && b.x - c.r <= maxX && b.z + c.r >= minZ && b.z - c.r <= maxZ;
              })
            : [];
        const walls = nearWalls.length > 0;
        for (let i = 1; i < n; i++) {
            const t = (flight * i) / n;
            const x = p.mx + p.vx * t;
            const z = p.mz + p.vz * t;
            const y = p.muzzleY + p.vy * t - 0.5 * g * t * (t + dt);
            const at = why ? ` at ${x.toFixed(1)},${z.toFixed(1)} y ${y.toFixed(1)} (${(flat * t).toFixed(1)} of ${total.toFixed(1)})` : '';
            if (buildings.length > 0 && this.insideBuilding(buildings, x, y, z)) {
                why?.push(`building${at}`);
                return false;
            }
            // a parapet (a tower's crown) below its top — unless it is the building shot at
            const parapet = crowns.length > 0 ? this.crownAt(x, y, z, a, target, crowns) : null;
            if (parapet) {
                why?.push(`crown #${parapet.unit.id}${at}`);
                return false;
            }
            // a wall shot at (a marked one) is where the flight is meant to end, not in its way
            if (walls && this.insideWallStone(x, y, z, a.unit.hostUnitId, target.unit.type.wall ? target : null, nearWalls)) {
                // at the marked wall already (a neighbour overlapping its end): arrived
                if (target.unit.type.wall && this.nearWallStone(target, x, z)) return true;
                if (stop) stop.wall = this.wallStoneAt(x, z, a, target);
                if (why) {
                    const r = this.wallBoxes.find((b) => b.owner !== target && insideBox(x, z, b, 0));
                    why.push(`wall #${r?.owner.unit.id ?? '?'} stone${at}`);
                }
                return false;
            }
            const along = flat * t;
            if (along < skipStart || total - along < skipEnd) continue;
            if (y < simGroundHeightAt(x, z) + LOS_CLEARANCE) {
                why?.push(`ground ${simGroundHeightAt(x, z).toFixed(1)}${at}`);
                return false;
            }
        }
        return true;
    }

    /**
     * Stuck detection: a unit that hasn't closed on its target (or fought it)
     * for {@link STUCK_SECONDS} while the terrain was in its way passes that
     * target over for a while and tries the other way around the slope.
     * Units held up by crowds or waiting in formation are left alone.
     */
    private trackProgress(a: Actor, target: Actor, dist: number, engaged: boolean): void {
        if (a.progressTarget !== target) {
            a.progressTarget = target;
            a.progressBest = dist;
            a.progressAt = this.elapsed;
            return;
        }
        if (engaged || dist < a.progressBest - STUCK_PROGRESS_WU) {
            if (dist < a.progressBest) a.progressBest = dist;
            a.progressAt = this.elapsed;
            return;
        }
        if (this.elapsed - a.progressAt < STUCK_SECONDS) return;
        a.progressAt = this.elapsed;
        a.progressBest = dist;
        if (this.elapsed - a.terrainHinderedAt > 1) return;
        a.shunTarget = target;
        a.shunUntil = this.elapsed + STUCK_SHUN_SECONDS;
        a.slideFlip = !a.slideFlip;
        a.cachedEnemy = null;
    }

    /**
     * Where a shot leaves the muzzle and how fast — no side effects, so the
     * line-of-fire check can plan shots it never fires. `loft` 1 is the normal
     * arc; 2 and 3 are steeper lobs for ballistic shooters (straight shooters
     * have none: null).
     */
    private planShot(
        a: Actor,
        target: Actor,
        speed: number,
        shotIndex: number,
        loft: number,
        spread: boolean,
    ): ShotPlan | null {
        const at = a.unit.type;
        if (loft > 1 && !at.projectileBallistic) return null;
        if (loft > (at.projectileMaxLoft ?? CLASSIC_LOFT_TIME.length)) return null;
        const tt = target.unit.type;
        // a wall: at the nearest of its stone (aimAt)
        const aimAt = this.aimAt(target, a.x, a.z, true);
        let targetX = aimAt.x;
        let targetZ = aimAt.z;
        // a shooter with a fire cone throws straight ahead, as far as where it led the target to
        const coneThrow = at.fireConeDeg !== undefined && !!at.projectileBallistic && at.projectileLaunchAngleDeg === undefined;
        if (at.fireConeDeg !== undefined) {
            const led = coneThrow ? this.coneLead(a, target, targetX - a.x, targetZ - a.z) : null;
            const far = led ? hypot(led.x, led.z) : hypot(targetX - a.x, targetZ - a.z);
            targetX = a.x - detSin(a.facing) * far;
            targetZ = a.z - detCos(a.facing) * far;
        }
        const dirX = targetX - a.x;
        const dirZ = targetZ - a.z;
        const flat = hypot(dirX, dirZ) || 1e-6;
        // arrows spawn from the unit center so they don't pop out ahead of the mesh
        const fromCenter = at.projectileStyle === 'arrow' || at.projectileStyle === 'largeArrow';
        const shooterFeet = this.feetY(a);
        const modelKey = at.modelId ?? at.id;
        const attackLocal = getUnitAttackNodeLocal(modelKey);
        let mx: number;
        let mz: number;
        let muzzleY: number;
        const tilted = attackLocal ? this.conformedMuzzle(a, attackLocal, modelKey) : null;
        if (tilted) {
            mx = tilted.x;
            mz = tilted.z;
            muzzleY = tilted.y;
        } else if (attackLocal) {
            const muzz = attackNodeWorld(
                attackLocal,
                a.x,
                shooterFeet,
                a.z,
                a.unit.type.vehicle ? a.turretYaw : a.facing, // a vehicle's barrel turns with its turret
                a.unit.visualMeshScale(),
            );
            mx = muzz.x;
            mz = muzz.z;
            muzzleY = muzz.y;
        } else {
            mx = fromCenter ? a.x : a.x + (dirX / flat) * (a.radius + 0.5);
            mz = fromCenter ? a.z : a.z + (dirZ / flat) * (a.radius + 0.5);
            if (at.projectileLaunchHeight !== undefined) {
                muzzleY = shooterFeet + at.projectileLaunchHeight;
            } else if (at.projectileLaunchHeightFrac != null) {
                muzzleY =
                    shooterFeet +
                    getUnitVisualHeight(modelKey) * a.unit.visualMeshScale() * at.projectileLaunchHeightFrac;
            } else {
                muzzleY =
                    shooterFeet + (at.colliders[0]?.y ?? 0.5) * at.meshScale + (fromCenter ? 0 : 0.4);
            }
        }
        const aimLocalY = projectileAimY(tt);
        let aimX = targetX;
        let aimZ = targetZ;
        let aimYOff = 0;
        let dx = aimX - mx;
        let dz = aimZ - mz;
        let dy = this.feetY(target, aimX, aimZ) + aimLocalY * tt.meshScale - muzzleY;

        const volley = Math.max(1, Math.floor(this.statsOf(a).projectileCount));
        const useSpread =
            spread &&
            !at.homing &&
            (at.projectileStyle === 'arrow' ||
                this.statsOf(a).aimSpread != null ||
                volley > 1);

        let vx: number;
        let vy: number;
        let vz: number;
        let gravity: number | undefined;
        /** expected hang time — used to keep TTL above long mortar lobs */
        let expectedFlight = 0;
        if (at.projectileBallistic) {
            // horizontal speed toward a lead point; loft so the bolt lands near aim height
            // where the target will be `t` from now; a shooter with a fire cone has turned onto
            // that already (coneLead) — it throws straight ahead, only the height still to lead
            const lead = (t: number): { x: number; z: number; alt: number } => {
                const o = this.leadOffset(at, target, t);
                return coneThrow ? { x: targetX, z: targetZ, alt: o.alt } : { x: targetX + o.x, z: targetZ + o.z, alt: o.alt };
            };
            const fixedAngleDeg = at.projectileLaunchAngleDeg;
            const useFixedAngle =
                typeof fixedAngleDeg === 'number' &&
                fixedAngleDeg > 1 &&
                fixedAngleDeg < 89;

            let flatDist = hypot(dx, dz) || 1e-6;
            let flightTime = Math.max(1e-3, flatDist / speed);
            let aimAlt = target.altitude;

            const resolveAimHeight = (): void => {
                if (tt.freeFlight || target.altitude > 0) {
                    dy = aimAlt + aimLocalY * tt.meshScale + aimYOff - muzzleY;
                } else {
                    dy = this.feetY(target, aimX, aimZ) + aimLocalY * tt.meshScale + aimYOff - muzzleY;
                }
            };

            if (useFixedAngle) {
                // Fixed elevation: solve muzzle speed from range so near and far
                // shots share the same lob angle (farther ⇒ faster).
                const theta = (loftAngleDeg(fixedAngleDeg!, loft) * Math.PI) / 180;
                // detCos/detSin, never Math.*: this sets the stone's velocity,
                // and ECMAScript lets V8, JavaScriptCore and SpiderMonkey
                // round cos/sin differently — Safari and Chrome would throw
                // the same volley to slightly different spots.
                const cosT = detCos(theta);
                const sinT = detSin(theta);
                const tanT = sinT / cosT;
                gravity = BALLISTIC_GRAVITY * (at.projectileGravityMult ?? 1);
                const timeScale = Math.max(1e-3, at.projectileBallisticTimeScale ?? 1);
                // Stretched hang: aim where the target is NOW (no lead). Movers
                // close under the lob and the stone lands behind them.
                const aimNow = timeScale !== 1;

                const solveSpeed = (R: number, drop: number): number => {
                    // drop = aimY - muzzleY; need R·tanθ − drop > 0 to land on the ray.
                    const reach = R * tanT - drop;
                    if (reach < 0.15) return -1;
                    return Math.sqrt((gravity! * R * R) / (2 * cosT * cosT * reach));
                };

                let muzzle: number;
                if (aimNow) {
                    aimX = targetX;
                    aimZ = targetZ;
                    aimAlt = target.altitude;
                    dx = aimX - mx;
                    dz = aimZ - mz;
                    flatDist = hypot(dx, dz) || 1e-6;
                } else {
                    // Seed flight time from a level-ground guess, then refine lead.
                    muzzle = solveSpeed(flatDist, 0);
                    if (muzzle < 0) muzzle = speed;
                    flightTime = Math.max(1e-3, flatDist / (muzzle * cosT));
                    for (let i = 0; i < 2; i++) {
                        const ahead = lead(flightTime);
                        aimX = ahead.x;
                        aimZ = ahead.z;
                        aimAlt = ahead.alt;
                        dx = aimX - mx;
                        dz = aimZ - mz;
                        flatDist = hypot(dx, dz) || 1e-6;
                        resolveAimHeight();
                        muzzle = solveSpeed(flatDist, dy);
                        if (muzzle < 0) muzzle = Math.max(speed, flatDist * 0.85);
                        flightTime = Math.max(1e-3, flatDist / (muzzle * cosT));
                    }
                }
                if (useSpread) {
                    const spread = this.aimSpread(a, target, flatDist, shotIndex);
                    aimX += spread.ox;
                    aimZ += spread.oz;
                    aimYOff = spread.oy;
                    dx = aimX - mx;
                    dz = aimZ - mz;
                    flatDist = hypot(dx, dz) || 1e-6;
                }
                resolveAimHeight();
                muzzle = solveSpeed(flatDist, dy);
                if (muzzle < 0) muzzle = Math.max(speed, flatDist * 0.85);
                flightTime = Math.max(1e-3, flatDist / (muzzle * cosT));

                const horiz = muzzle * cosT;
                vx = (dx / flatDist) * horiz;
                vz = (dz / flatDist) * horiz;
                vy = muzzle * sinT;
                expectedFlight = flightTime;

                // Same path, slower clock: v' = v/s, g' = g/s² (not g/s — that
                // drops the lob short). Aim stays where the target was at fire.
                if (timeScale !== 1) {
                    vx /= timeScale;
                    vy /= timeScale;
                    vz /= timeScale;
                    gravity /= timeScale * timeScale;
                    expectedFlight *= timeScale;
                }
            } else {
                // Classic: fixed horizontal speed; loft grows with range.
                // A steeper lob flies the same distance slower, so it climbs higher.
                const hSpeed = speed / CLASSIC_LOFT_TIME[loft - 1]!;
                // honest time-to-target (no artificial floor — that lofted short shots past the aim)
                flightTime = Math.max(1e-3, flatDist / hSpeed);
                // one refine so closing enemies still get clipped without homing
                for (let i = 0; i < 2; i++) {
                    const ahead = lead(flightTime);
                    aimX = ahead.x;
                    aimZ = ahead.z;
                    aimAlt = ahead.alt;
                    dx = aimX - mx;
                    dz = aimZ - mz;
                    flatDist = hypot(dx, dz) || 1e-6;
                    flightTime = Math.max(1e-3, flatDist / hSpeed);
                }
                // scatter after lead so successive arrows / mortar stones don't stack
                if (useSpread) {
                    const spread = this.aimSpread(a, target, flatDist, shotIndex);
                    aimX += spread.ox;
                    aimZ += spread.oz;
                    aimYOff = spread.oy;
                    dx = aimX - mx;
                    dz = aimZ - mz;
                    flatDist = hypot(dx, dz) || 1e-6;
                    flightTime = Math.max(1e-3, flatDist / hSpeed);
                }
                resolveAimHeight();
                gravity = BALLISTIC_GRAVITY * (at.projectileGravityMult ?? 1);
                vx = (dx / flatDist) * hSpeed;
                vz = (dz / flatDist) * hSpeed;
                vy = dy / flightTime + 0.5 * gravity * flightTime;
                expectedFlight = flightTime;

                const timeScale = Math.max(1e-3, at.projectileBallisticTimeScale ?? 1);
                if (timeScale !== 1) {
                    vx /= timeScale;
                    vy /= timeScale;
                    vz /= timeScale;
                    gravity /= timeScale * timeScale;
                    expectedFlight *= timeScale;
                }
            }
        } else {
            if (useSpread) {
                const flatDist = hypot(dx, dz) || 1e-6;
                const spread = this.aimSpread(a, target, flatDist, shotIndex);
                aimX += spread.ox;
                aimZ += spread.oz;
                aimYOff = spread.oy;
                dx = aimX - mx;
                dz = aimZ - mz;
            }
            dy = this.feetY(target, aimX, aimZ) + straightAimY(tt) + aimYOff - muzzleY;
            const len = hypot(dx, dy, dz) || 1e-6;
            vx = (dx / len) * speed;
            vy = (dy / len) * speed;
            vz = (dz / len) * speed;
            expectedFlight = len / speed;
        }

        return { mx, mz, muzzleY, vx, vy, vz, gravity, expectedFlight, aimX, aimZ };
    }

    /**
     * Deterministic archer aim scatter: grows with range and target size so a
     * pack doesn't pin ten shafts on the same tower rivet / chest pixel.
     */
    private aimSpread(
        shooter: Actor,
        target: Actor,
        flatDist: number,
        shotIndex = 0,
    ): { ox: number; oz: number; oy: number } {
        const at = shooter.unit.type;
        const tt = target.unit.type;
        const modelKey = tt.modelId ?? tt.id;
        const visualHalf =
            getUnitVisualHalfWidth(modelKey) * target.unit.visualMeshScale();
        const visualH = getUnitVisualHeight(modelKey) * target.unit.visualMeshScale();
        let colliderR = target.radius;
        for (const c of tt.colliders) {
            colliderR = Math.max(colliderR, c.r * tt.meshScale);
        }
        const sizeR = Math.max(colliderR, visualHalf * 0.85, 0.4);
        const range = Math.max(8, at.range);
        const distF = Math.min(1.5, flatDist / range);
        // towers (big sizeR) fan across the facade; dwarves stay tight
        const sizeF = Math.min(2.4, 0.5 + sizeR / 2.8);
        const aimMul = this.statsOf(shooter).aimSpread ?? 1;
        const spreadLat = (0.28 + distF * 1.15) * sizeF * aimMul;
        const spreadY = (0.2 + distF * 0.85) * Math.min(2.1, 0.35 + visualH / 5) * aimMul;

        const seed = shooter.index * 100003 + this.stepIndex * 97 + shotIndex * 131;
        const r1 = detHash01(seed) * 2 - 1;
        const r2 = detHash01(seed + 17) * 2 - 1;
        const r3 = detHash01(seed + 41) * 2 - 1;

        const flat = hypot(target.x - shooter.x, target.z - shooter.z) || 1e-6;
        const fwdX = (target.x - shooter.x) / flat;
        const fwdZ = (target.z - shooter.z) / flat;
        const rightX = fwdZ;
        const rightZ = -fwdX;

        return {
            ox: rightX * r1 * spreadLat + fwdX * r2 * spreadLat * 0.4,
            oz: rightZ * r1 * spreadLat + fwdZ * r2 * spreadLat * 0.4,
            oy: r3 * spreadY,
        };
    }

    /**
     * Advances bullets and applies damage to whatever they actually hit: the
     * FIRST enemy hit volume crossed by this step's flight segment — which
     * may be a different mech standing in the way — or the ground.
     */
    private stepProjectiles(dt: number): void {
        let write = 0;
        for (const p of this.projectiles) {
            // homing shots re-aim at their victim every step — they can't miss
            if (p.target?.alive) {
                const tt = p.target.unit.type;
                const aimLocalY = projectileAimY(tt);
                const dx = p.target.x - p.x;
                const dy = p.target.footY + aimLocalY * tt.meshScale - p.y;
                const dz = p.target.z - p.z;
                const len = hypot(dx, dy, dz) || 1e-6;
                const speed = hypot(p.vx, p.vy, p.vz);
                p.vx = (dx / len) * speed;
                p.vy = (dy / len) * speed;
                p.vz = (dz / len) * speed;
            }
            let nx: number;
            let ny: number;
            let nz: number;
            if (p.stone?.rolling) {
                const next = this.rollStone(p, dt);
                if (!next) continue; // came to rest
                nx = next.x;
                ny = next.y;
                nz = next.z;
            } else {
                // lobbed shots tip over under gravity (arrow mesh follows velocity)
                if (p.gravity) p.vy -= p.gravity * dt;
                if (p.drift) {
                    p.vx += p.drift.x * dt;
                    p.vz += p.drift.z * dt;
                }
                nx = p.x + p.vx * dt;
                ny = p.y + p.vy * dt;
                nz = p.z + p.vz * dt;
            }
            const sx = nx - p.x;
            const sy = ny - p.y;
            const sz = nz - p.z;
            const segLen2 = sx * sx + sy * sy + sz * sz || 1e-9;
            const reach = Math.sqrt(segLen2) + 5; // broadphase: seg length + max collider size

            let hit: Actor | null = null;
            let hitT = Infinity;
            // a live homing shot connects with its victim and nothing else
            const candidates = p.target?.alive
                ? [p.target]
                : this.actorsNearSegment(p.x, p.z, nx, nz, reach, p.team);
            const unitsOnly = !!p.source.type.wallCrawler;
            for (const a of candidates) {
                if (!a.alive || actorTeam(a) === p.team) continue;
                if (unitsOnly && a.unit.type.structure) continue; // a wall crawler's shot flies through stone
                if (p.stone?.hit.has(a.index)) continue; // a stone strikes each body once
                const bx = a.x - p.x;
                const bz = a.z - p.z;
                if (bx * bx + bz * bz > reach * reach) continue;
                const mt = a.unit.type;
                for (const c of mt.colliders) {
                    const cy = a.footY + c.y * mt.meshScale;
                    const cr = c.r * mt.meshScale + PROJECTILE_RADIUS;
                    // closest approach of the flight segment to the sphere center
                    let t = (bx * sx + (cy - p.y) * sy + bz * sz) / segLen2;
                    t = Math.max(0, Math.min(1, t));
                    const qx = p.x + sx * t - a.x;
                    const qy = p.y + sy * t - cy;
                    const qz = p.z + sz * t - a.z;
                    if (qx * qx + qy * qy + qz * qz <= cr * cr && t < hitT) {
                        hitT = t;
                        hit = a;
                    }
                }
            }

            // an enemy shield dome eats the projectile if it crosses in first
            const crossing = this.shieldCrossing(p, sx, sy, sz);
            if (crossing && (!hit || crossing.t < hitT)) {
                const shield = crossing.shield;
                this.hurtDome(shield, p.damage);
                this.events.push({
                    kind: 'impact',
                    x: p.x + sx * crossing.t,
                    y: p.y + sy * crossing.t,
                    z: p.z + sz * crossing.t,
                    ward: true,
                    scar: false,
                });
                continue; // bullet absorbed
            }

            const splash = this.resolved.get(p.source)?.splashRadius ?? p.source.type.splashRadius ?? 0;
            // own buildings are solid too: a shot that reaches one first stops in the stone, harmlessly
            // (homing shots steer to their victim; a garrison shoots over its own walls)
            let wall = p.target || unitsOnly ? null : this.ownBuildingOnSegment(p, sx, sy, sz, segLen2);
            // walls stop every shot below their crown, homing ones too
            if (this.wallBoxes.length > 0 && !unitsOnly) {
                const stone = this.wallOnSegment(p, sx, sy, sz);
                if (stone && (!wall || stone.t < wall.t)) wall = stone;
            }
            // and so does a tower's parapet (UnitType.garrison.crown) — harmlessly
            if (!unitsOnly) {
                const parapet = this.crownOnSegment(p, sx, sy, sz);
                if (parapet && (!wall || parapet.t < wall.t)) wall = parapet;
            }
            if (wall && (!hit || wall.t < hitT)) {
                const ix = p.x + sx * wall.t;
                const iy = p.y + sy * wall.t;
                const iz = p.z + sz * wall.t;
                // a shot that hits an enemy wall hurts it, whatever it was aimed at (a
                // splash shot hurts it through its blast below, like a body it hits)
                const struck = wall.building;
                if (
                    struck.unit.type.wall &&
                    struck.alive &&
                    actorTeam(struck) !== p.team &&
                    splash <= 0 &&
                    !p.stone?.landed
                ) {
                    this.hitWallsAt(p.source, struck, p.damage, ix, iz, { x: sx, z: sz });
                }
                if (p.stone?.landed) {
                    // its blast went off where it landed — a rolling stone just stops against the wall
                    this.restStone(p, ix, iz);
                    continue;
                }
                const slen = Math.sqrt(sx * sx + sy * sy + sz * sz) || 1;
                if (splash > 0) {
                    this.explode(p, ix, iz, splash, { x: sx, z: sz });
                    this.events.push({
                        kind: 'explosion',
                        x: ix,
                        y: iy,
                        z: iz,
                        radius: splash,
                        ...shellBlastFields(p.source.type),
                        scar: p.source.type.splashScar !== false,
                    });
                }
                this.events.push({
                    kind: 'impact',
                    x: ix,
                    y: iy,
                    z: iz,
                    flesh: false,
                    masonry: true,
                    cx: wall.building.x,
                    cz: wall.building.z,
                    dx: sx / slen,
                    dy: sy / slen,
                    dz: sz / slen,
                    ...stoneDropFields(p),
                });
                this.emitStuckAtImpact(p.style, ix, iy, iz, sx, sy, sz, wall.building, p.scale);
                continue; // bullet stopped
            }
            // a landed stone runs into bodies instead of bursting on them
            if (hit && p.stone?.landed) {
                if (!this.stoneStrike(p, hit, p.x + sx * hitT, p.y + sy * hitT, p.z + sz * hitT, sx, sz)) continue;
                hit = null;
            }
            if (hit) {
                const ix = p.x + sx * hitT;
                const iy = p.y + sy * hitT;
                const iz = p.z + sz * hitT;
                this.knockUp = sy / (Math.sqrt(sx * sx + sy * sy + sz * sz) || 1);
                if (splash > 0) {
                    this.explode(p, ix, iz, splash, { x: sx, z: sz });
                    this.events.push({
                        kind: 'explosion',
                        x: ix,
                        y: iy,
                        z: iz,
                        radius: splash,
                        ...shellBlastFields(p.source.type),
                        scar: p.source.type.splashScar !== false,
                    });
                    const slen = Math.sqrt(sx * sx + sy * sy + sz * sz) || 1;
                    if (hit.unit.type.structure || p.style === 'stone') {
                        this.events.push({
                            kind: 'impact',
                            x: ix,
                            y: iy,
                            z: iz,
                            flesh: false,
                            masonry: !!hit.unit.type.structure,
                            cx: hit.unit.type.structure ? hit.x : undefined,
                            cz: hit.unit.type.structure ? hit.z : undefined,
                            dx: sx / slen,
                            dy: sy / slen,
                            dz: sz / slen,
                            ...stoneDropFields(p),
                            scar: p.source.type.splashScar !== false,
                        });
                    }
                    this.emitStuckAtImpact(p.style, ix, iy, iz, sx, sy, sz, hit, p.scale);
                } else {
                    const dealt = p.damage * this.damageTakenMult(hit) * this.shotCover(hit, sx, sy, sz, !!p.fromAir);
                    this.hitSeq++;
                    this.applyDamage(
                        p.source,
                        hit,
                        dealt,
                        { x: sx, z: sz },
                        p.source.type.piercesShield ? 'direct' : 'shielded',
                    );
                    const slen = Math.sqrt(sx * sx + sy * sy + sz * sz) || 1;
                    this.events.push({
                        kind: 'impact',
                        x: ix,
                        y: iy,
                        z: iz,
                        blood: bloodColorOf(hit.unit.type),
                        flesh: resolveDeathWear(hit.unit.type) === 'blood',
                        masonry: !!hit.unit.type.structure,
                        unitTypeId: hit.unit.type.structure ? undefined : hit.unit.type.id,
                        cx: hit.unit.type.structure ? hit.x : undefined,
                        cz: hit.unit.type.structure ? hit.z : undefined,
                        dx: sx / slen,
                        dy: sy / slen,
                        dz: sz / slen,
                        ...stoneDropFields(p),
                        bloodScale: hit.unit.type.bloodScale,
                    });
                    this.emitStuckAtImpact(p.style, ix, iy, iz, sx, sy, sz, hit, p.scale);
                    this.applyFireAt(ix, iz, hit.radius, this.fireProfileOf(p.source), {
                        shotDir: { x: sx, z: sz },
                    });
                    this.applyCorrodeOnHit(p.source, hit);
                    this.applyEmp(p.source, hit);
                    this.applyFrostOnHit(p.source, hit);
                    this.applyBreathAcid(p.source, hit);
                    // its acid pool (its frost already lay down with applyFrostOnHit)
                    this.breathGroundAt(p.source, ix, iz, undefined, false);
                }
                this.knockUp = 0;
                continue; // bullet consumed
            }
            // gameplay collision — must be identical on all machines
            const groundY = simGroundHeightAt(nx, nz);
            if (p.stone && !p.stone.rolling && ny <= groundY + (p.stone.landed ? p.stone.radius : 0)) {
                if (this.landStone(p, nx, nz, groundY, sx, sy, sz, splash)) this.projectiles[write++] = p;
                continue;
            }
            if (ny <= groundY) {
                // splash shells detonate on the ground too — a miss still hurts
                if (splash > 0) {
                    this.explode(p, nx, nz, splash, { x: sx, z: sz });
                    this.events.push({
                        kind: 'explosion',
                        x: nx,
                        y: groundY + 0.15,
                        z: nz,
                        radius: splash,
                        ...shellBlastFields(p.source.type),
                        scar: p.source.type.splashScar !== false,
                    });
                    if (p.style === 'stone') {
                        const slen = Math.sqrt(sx * sx + sy * sy + sz * sz) || 1;
                        this.events.push({
                            kind: 'impact',
                            x: nx,
                            y: groundY + 0.15,
                            z: nz,
                            dx: sx / slen,
                            dy: sy / slen,
                            dz: sz / slen,
                            sod: true,
                            ...stoneDropFields(p),
                            scar: p.source.type.splashScar !== false,
                        });
                    }
                    this.emitStuckAtImpact(p.style, nx, groundY + 0.12, nz, sx, sy, sz, undefined, p.scale);
                } else {
                    const slen = Math.sqrt(sx * sx + sy * sy + sz * sz) || 1;
                    const bolt =
                        p.style === 'arrow' || p.style === 'largeArrow' || p.style === 'stone';
                    this.events.push({
                        kind: 'impact',
                        x: nx,
                        y: groundY + 0.15,
                        z: nz,
                        dx: sx / slen,
                        dy: sy / slen,
                        dz: sz / slen,
                        sod: bolt,
                        ...stoneDropFields(p),
                    });
                    this.emitStuckAtImpact(p.style, nx, groundY + 0.12, nz, sx, sy, sz, undefined, p.scale);
                    this.applyFireAt(nx, nz, 0, this.fireProfileOf(p.source), {
                        shotDir: { x: sx, z: sz },
                    });
                    // a miss leaves its frost / acid where it sticks, as its fire
                    this.breathGroundAt(p.source, nx, nz);
                }
                continue;
            }
            p.x = nx;
            p.y = ny;
            p.z = nz;
            p.ttl -= dt;
            if (p.ttl <= 0) {
                if (p.stone?.landed) this.restStone(p, p.x, p.z);
                continue;
            }
            this.projectiles[write++] = p;
        }
        this.projectiles.length = write;
    }

    /**
     * Wheeled bodies can't hold a steep face: past WHEEL_SLIP_GRADE they roll downhill,
     * faster the steeper — a carriage doesn't contour along a cliff the way walkers do
     * (resolveSlopeMove). Runs before the overlap pass, so walls and buildings still stop it.
     */
    /**
     * Units on ice drift: what they walked this step (AI, steering) only bends their motion
     * a little toward it ({@link ICE_GRIP}) — they turn wide and slide on when they stop. Runs
     * before the overlaps are resolved, so bumps and walls still push them as always.
     */
    private stepIceSlide(dt: number): void {
        const source = this.config.water;
        const now = this.water;
        // no water, or none of it frozen: the summer's water untouched is config.water itself
        // (winter starts dry, frost and fire work on a copy)
        if (!source || !now || now === source) return;
        const k = Math.min(1, ICE_GRIP * dt);
        for (const a of this.actors) {
            if (!a.alive || a.altitude !== 0 || a.unit.type.structure || a.unit.pinnedY != null || a.unit.marchIn) continue;
            if (a.ride || a.climb || a.docked || a.unit.type.boat || this.isFrozen(a)) continue;
            const i = waterTileAt(source, a.x, a.z);
            // ice: the board's water, not open now
            if (i < 0 || source.deep[i]! <= 0 || now.deep[i]! > 0) continue;
            const wantX = a.x - a.prevX;
            const wantZ = a.z - a.prevZ;
            a.x = a.prevX + a.mvX + (wantX - a.mvX) * k;
            a.z = a.prevZ + a.mvZ + (wantZ - a.mvZ) * k;
        }
    }

    private stepWheelSlip(dt: number): void {
        for (const a of this.actors) {
            if (!a.alive || a.altitude !== 0 || !a.unit.type.wheeled || a.unit.pinnedY != null || a.unit.marchIn) continue;
            const { gx, gz } = this.groundGradient(a.x, a.z);
            const grade = hypot(gx, gz);
            if (grade <= WHEEL_SLIP_GRADE) continue;
            const slip = Math.min(WHEEL_SLIP_MAX_SPEED, (grade - WHEEL_SLIP_GRADE) * WHEEL_SLIP_SPEED) * dt;
            a.x -= (gx / grade) * slip;
            a.z -= (gz / grade) * slip;
        }
    }

    /** the board's slope at a point (rise per run along x and z) */
    private groundGradient(x: number, z: number): { gx: number; gz: number } {
        return {
            gx: (simGroundHeightAt(x + 1, z) - simGroundHeightAt(x - 1, z)) * 0.5,
            gz: (simGroundHeightAt(x, z + 1) - simGroundHeightAt(x, z - 1)) * 0.5,
        };
    }

    /**
     * A stone meets the ground. The first time it bursts like any stone
     * always has (full splash); on a slope it then bounces — each later
     * bounce a smaller blast — and once the bounces are too weak it rolls.
     * Returns whether it is still moving.
     */
    private landStone(
        p: Projectile,
        nx: number,
        nz: number,
        groundY: number,
        sx: number,
        sy: number,
        sz: number,
        splash: number,
    ): boolean {
        const st = p.stone!;
        const { gx, gz } = this.groundGradient(nx, nz);
        const grade = hypot(gx, gz);
        const inv = 1 / Math.sqrt(gx * gx + gz * gz + 1);
        const nxN = -gx * inv;
        const nyN = inv;
        const nzN = -gz * inv;
        const vn = p.vx * nxN + p.vy * nyN + p.vz * nzN;
        const into = vn < 0 ? -vn : 0;
        const first = !st.landed;
        if (first) {
            st.landed = true;
            st.refSpeed = Math.max(1, hypot(p.vx, p.vy, p.vz));
            // the rest of its life runs on real time and gravity (mortar lobs hang in slow motion)
            p.gravity = BALLISTIC_GRAVITY;
            p.ttl = STONE_MAX_MOVE_S;
            if (splash > 0) {
                this.explode(p, nx, nz, splash, { x: sx, z: sz });
                this.events.push({
                    kind: 'explosion',
                    x: nx,
                    y: groundY + 0.15,
                    z: nz,
                    radius: splash,
                    ...shellBlastFields(p.source.type),
                    scar: p.source.type.splashScar !== false,
                });
            }
        } else if (splash > 0 && into >= STONE_BLAST_MIN_IMPACT) {
            st.blastMult *= STONE_BOUNCE_DAMAGE;
            this.explode(
                { damage: p.damage * st.blastMult, team: p.team, source: p.source },
                nx,
                nz,
                splash * STONE_BOUNCE_SPLASH,
                { x: sx, z: sz },
            );
            this.events.push({
                kind: 'explosion',
                x: nx,
                y: groundY + 0.15,
                z: nz,
                radius: splash * STONE_BOUNCE_SPLASH,
                ...shellBlastFields(p.source.type),
                scar: false,
            });
        }
        if (first && splash <= 0) {
            this.applyFireAt(nx, nz, 0, this.fireProfileOf(p.source), { shotDir: { x: sx, z: sz } });
        }
        if (first && grade < STONE_MIN_GRADE) {
            // flat lawn swallows it, as ever
            this.restStone(p, nx, nz, true);
            return false;
        }
        const slen = Math.sqrt(sx * sx + sy * sy + sz * sz) || 1;
        if (first || into >= STONE_BLAST_MIN_IMPACT) {
            this.events.push({
                kind: 'impact',
                x: nx,
                y: groundY + 0.15,
                z: nz,
                dx: sx / slen,
                dy: sy / slen,
                dz: sz / slen,
                sod: true,
                scar: first && p.source.type.splashScar !== false,
            });
        }
        // reflect: the into-ground part comes back weakened, the along-ground part mostly stays
        const tx = (p.vx - vn * nxN) * STONE_BOUNCE_FRICTION;
        const ty = (p.vy - vn * nyN) * STONE_BOUNCE_FRICTION;
        const tz = (p.vz - vn * nzN) * STONE_BOUNCE_FRICTION;
        const up = into * STONE_RESTITUTION;
        st.bounces++;
        if (up < STONE_ROLL_VN || st.bounces > STONE_MAX_BOUNCES) {
            st.rolling = true;
            p.vx = tx;
            p.vy = ty;
            p.vz = tz;
        } else {
            p.vx = tx + nxN * up;
            p.vy = ty + nyN * up;
            p.vz = tz + nzN * up;
        }
        if (hypot(p.vx, p.vz) < STONE_STOP_SPEED && grade < STONE_MIN_GRADE) {
            this.restStone(p, nx, nz);
            return false;
        }
        p.x = nx;
        p.y = groundY + st.radius;
        p.z = nz;
        p.ttl -= this.prevStepDt;
        if (p.ttl <= 0) {
            this.restStone(p, nx, nz);
            return false;
        }
        return true;
    }

    /** one step of a rolling stone: pulled downhill, slowed by friction; null once it rests */
    private rollStone(p: Projectile, dt: number): { x: number; y: number; z: number } | null {
        const st = p.stone!;
        const { gx, gz } = this.groundGradient(p.x, p.z);
        const grade2 = gx * gx + gz * gz;
        const pull = BALLISTIC_GRAVITY / (1 + grade2);
        p.vx -= gx * pull * dt;
        p.vz -= gz * pull * dt;
        let speed = hypot(p.vx, p.vz);
        const slow = STONE_ROLL_FRICTION * dt;
        if (speed <= slow) {
            p.vx = 0;
            p.vz = 0;
            speed = 0;
        } else {
            const k = (speed - slow) / speed;
            p.vx *= k;
            p.vz *= k;
            speed -= slow;
        }
        if (speed < STONE_STOP_SPEED && grade2 < STONE_MIN_GRADE * STONE_MIN_GRADE) {
            this.restStone(p, p.x, p.z);
            return null;
        }
        const x = p.x + p.vx * dt;
        const z = p.z + p.vz * dt;
        const y = simGroundHeightAt(x, z) + st.radius;
        if (p.y - y > STONE_LEDGE_DROP) {
            // rolled off an edge: airborne until the next landing
            st.rolling = false;
            p.vy = 0;
            return { x, y: p.y, z };
        }
        p.vy = (y - p.y) / dt;
        st.spin += (speed * dt) / st.radius;
        return { x, y, z };
    }

    /**
     * A moving stone runs into a body: damage scales with its speed, and it
     * keeps stoneMass / (stoneMass + unitMass) of that speed. A building
     * stops it. Returns whether it keeps going.
     */
    private stoneStrike(p: Projectile, hit: Actor, ix: number, iy: number, iz: number, sx: number, sz: number): boolean {
        const st = p.stone!;
        st.hit.add(hit.index);
        this.hitSeq++;
        const speed = hypot(p.vx, p.vy, p.vz);
        const f = Math.min(1, speed / st.refSpeed);
        const dealt = p.damage * f * this.damageTakenMult(hit) * this.shotCover(hit, p.vx, p.vy, p.vz, !!p.fromAir);
        if (dealt >= STONE_MIN_STRIKE_DAMAGE) {
            this.applyDamage(p.source, hit, dealt, { x: sx, z: sz }, p.source.type.piercesShield ? 'direct' : 'shielded');
            const slen = hypot(p.vx, p.vy, p.vz) || 1;
            this.events.push({
                kind: 'impact',
                x: ix,
                y: iy,
                z: iz,
                blood: bloodColorOf(hit.unit.type),
                flesh: resolveDeathWear(hit.unit.type) === 'blood',
                masonry: !!hit.unit.type.structure,
                unitTypeId: hit.unit.type.structure ? undefined : hit.unit.type.id,
                cx: hit.unit.type.structure ? hit.x : undefined,
                cz: hit.unit.type.structure ? hit.z : undefined,
                dx: p.vx / slen,
                dy: p.vy / slen,
                dz: p.vz / slen,
                bloodScale: hit.unit.type.bloodScale,
            });
        }
        if (hit.unit.type.structure) {
            this.restStone(p, ix, iz);
            return false;
        }
        const keep = STONE_MASS / (STONE_MASS + hit.radius * hit.radius);
        // knocked along the roll: a light unit takes most of the push, a heavy one barely moves
        const flat = hypot(p.vx, p.vz);
        if (flat > 1e-6) {
            const power = STONE_STRIKE_PUSH * f * keep;
            const px = (p.vx / flat) * power;
            const pz = (p.vz / flat) * power;
            if (hit.alive) {
                hit.impulseX = (hit.impulseX ?? 0) + px;
                hit.impulseZ = (hit.impulseZ ?? 0) + pz;
            } else {
                this.nudgeWreck(hit, px, pz);
            }
        }
        p.vx *= keep;
        p.vy *= keep;
        p.vz *= keep;
        if (speed * keep < STONE_STOP_SPEED) {
            this.restStone(p, ix, iz);
            return false;
        }
        return true;
    }

    /** a stone comes to rest: the rock the renderer leaves lying on the lawn */
    private restStone(p: Projectile, x: number, z: number, landing = false): void {
        this.events.push({
            kind: 'impact',
            x,
            y: simGroundHeightAt(x, z) + 0.15,
            z,
            dx: landing ? p.vx : 0,
            dy: landing ? p.vy : -1,
            dz: landing ? p.vz : 0,
            sod: landing,
            ...stoneDropFields(p),
            scar: landing && p.source.type.splashScar !== false,
        });
    }

    /**
     * Splash: full damage to every enemy within the radius of the impact,
     * respecting the shooter's can-attack matrix (a ground-only ballista's
     * blast doesn't reach crow riders overhead).
     * `shotDir` = projectile travel xz (preferred); else radial from blast center.
     */
    private explode(
        p: { damage: number; team: BattleTeam; source: Unit },
        x: number,
        z: number,
        radius: number,
        shotDir?: { x: number; z: number },
    ): void {
        this.hitSeq++;
        const targets = effectiveTargets(p.source.type, p.source.seat, this.config.hasTech, this.config.types);
        for (const a of this.actors) {
            if (!a.alive || actorTeam(a) === p.team) continue;
            // extras are immune to blasts too — except a wall, which takes them in full, and a tower
            if (a.unit.type.extra && !a.unit.type.wall && !a.unit.type.garrison) continue;
            // a wall crawler's blast hurts units only
            if (a.unit.type.structure && p.source.type.wallCrawler) continue;
            if (a.unit.type.wall) {
                // a long rectangle: the blast reaches it where its nearest stone is
                const box = this.wallBoxes.find((r) => r.owner === a);
                if (!box) continue;
                const px = Math.max(box.x0, Math.min(box.x1, x));
                const pz = Math.max(box.z0, Math.min(box.z1, z));
                if (hypot(px - x, pz - z) > radius) continue;
                this.applyDamage(p.source, a, p.damage * this.damageTakenMult(a), { x: a.x - x, z: a.z - z }, 'direct');
                continue;
            }
            if (this.airborne(a)) {
                if (!targets.air) {
                    // Ground-only splash can clip diving free-flyers, rarely.
                    if (!a.unit.type.freeFlight || a.altitude > GROUND_SWAT_MAX_ALT) continue;
                    const shooter = this.actors.find((x) => x.unit === p.source);
                    const seed =
                        (shooter?.index ?? 0) * 100003 + a.index * 9176 + this.stepIndex * 131;
                    if (detHash01(seed) >= GROUND_SWAT_CATCH) continue;
                }
            } else if (!targets.ground) {
                continue;
            }
            if (hypot(a.x - x, a.z - z) > radius + a.radius) continue;
            const dealt = p.damage * this.damageTakenMult(a) * this.coverMult(a, 'splash');
            const knock =
                shotDir && hypot(shotDir.x, shotDir.z) > 1e-6
                    ? shotDir
                    : { x: a.x - x, z: a.z - z };
            this.applyDamage(
                p.source,
                a,
                dealt,
                knock,
                p.source.type.piercesShield ? 'direct' : 'shielded',
            );
            this.applyCorrodeOnHit(p.source, a);
            this.applyEmp(p.source, a);
            this.applyFrostOnHit(p.source, a, false);
            this.applyBreathAcid(p.source, a);
        }
        this.breathGroundAt(p.source, x, z, shotDir);
        const blastStrength =
            p.source.type.projectileStyle === 'stone'
                ? 0.55
                : p.source.type.projectileStyle === 'largeArrow'
                  ? 1.85
                  : 1.1;
        this.applyBlastImpulse(x, z, radius, blastStrength, shotDir);
        // artillery pockmarks the field (mortar stones, fire bolts): a small crater per blast
        const crater = p.source.type.impactCrater;
        if (crater) this.digImpactCrater(x, z, radius * crater.radius, crater.depth, 0, IMPACT_CRATER_FLOOR);
        // burn + ground fire (friendly fire) — after kinetic hits
        this.applyFireAt(x, z, radius, this.fireProfileOf(p.source), { shotDir, splash: !!p.source.type.groundSplash, groundScale: this.resolved.get(p.source)?.groundSizeMult ?? 1 });
    }

    /** mass-based push-out: heavy units shove light ones aside, structures never move */
    private resolveOverlaps(): void {
        // soft mech-vs-mech is staggered across steps — one pass per involved mech
        for (const a of this.actors) {
            if (!a.alive || a.unit.type.structure || a.unit.marchIn) continue;
            if (a.climb || a.burst) continue; // on a ladder or a bridge, or flung through the air
            // an archer posted on a wall or keep stands at a flyer's height but is fixed to its
            // post: the crowd (crow riders overhead, the next archer on the walkway) must not
            // shove it off into the field
            if (a.unit.pinnedY == null && this.softCrowdActive(a)) {
                for (const b of this.nearby(a)) {
                    if (b.index <= a.index || !b.alive || b.climb || b.burst || b.unit.type.structure || b.unit.pinnedY != null) continue;
                    if (a.unit.type.freeFlight || b.unit.type.freeFlight) continue; // ghost pierce
                    // dragons (strafing flyers) fly through one another: their runs cross, no shove
                    if (a.unit.type.strafe && b.unit.type.strafe && a.altitude > 0 && b.altitude > 0) continue;
                    if ((b.altitude > 0) !== (a.altitude > 0)) continue; // air passes over ground
                    // a wall crawler up on the stone is in nobody's way below (nor they in its)
                    if ((a.crawlY !== undefined || b.crawlY !== undefined) && Math.abs(a.footY - b.footY) > CRAWL_REACH_Y) continue;
                    this.pushApart(a, b);
                }
            }
            if (a.altitude > 0) continue; // air units ignore structures entirely
            // towers and rubble-free structures are immovable walls
            // (other board extras take no space — everything walks through them)
            // — a wall crawler walks up and over them
            for (const s of a.unit.type.wallCrawler ? [] : this.structures) {
                if (!s.alive) continue;
                if (s.unit.type.wall) {
                    // (most stand far off: nothing to ask)
                    if (Math.abs(a.x - s.x) > WALL_PUSH_REACH + a.radius || Math.abs(a.z - s.z) > WALL_PUSH_REACH + a.radius) continue;
                    // archers posted on its walkway stand there on purpose
                    // …and its own side walks through its gates
                    // …and a digger goes under it
                    if (a.unit.pinnedY == null && a.digTaken === undefined && !this.letsThrough(s, a)) this.pushOutOfWall(a, s, s.unit.type.wall);
                } else this.pushApart(a, s);
            }
            if (a.unit.type.vehicle?.hull) this.pushHullOut(a, a.unit.type.vehicle.hull);
            if (a.unit.pinnedY == null) {
                if (this.water) {
                    if (a.unit.type.boat) pushOntoWater(this.water, a, a.radius * 0.6);
                    else pushOutOfWater(this.water, a, a.radius, this.wadeStepOf(a));
                }
            }
        }
    }

    /**
     * Bricks off a wall or building a vehicle is up against — at the contact, from up the facade
     * (render-only; the dust and chips of a masonry hit, `bricks` × as many).
     */
    private ramBricks(a: Actor, s: Actor, px: number, pz: number, bricks: number): void {
        let cx: number;
        let cz: number;
        if (s.unit.type.wall) {
            // the nearest point of the wall's box
            const box = this.wallMoveBox(s, s.unit.type.wall, this.pushBox);
            cx = Math.max(box.x0, Math.min(box.x1, px));
            cz = Math.max(box.z0, Math.min(box.z1, pz));
        } else {
            const dx = px - s.x;
            const dz = pz - s.z;
            const d = hypot(dx, dz) || 1e-6;
            cx = s.x + (dx / d) * s.radius;
            cz = s.z + (dz / d) * s.radius;
        }
        const dx = cx - a.x;
        const dz = cz - a.z;
        const d = hypot(dx, dz) || 1e-6;
        this.events.push({
            kind: 'impact',
            x: cx,
            y: simGroundHeightAt(cx, cz) + 2.5 + (bricks > 2 ? 1.5 : 0),
            z: cz,
            flesh: false,
            masonry: true,
            cx: s.x,
            cz: s.z,
            dx: dx / d,
            dy: 0,
            dz: dz / d,
            bricks,
        });
    }

    /**
     * A vehicle's long hull against walls and buildings: circles of the hull's half-width at its
     * rear, middle and nose, each pushed out like a unit's own circle — and the whole vehicle moves
     * with every push. Without this only its centre circle collided and the nose drove into walls.
     */
    private pushHullOut(a: Actor, hull: { halfLength: number; halfWidth: number }): void {
        const fx = -detSin(a.facing);
        const fz = -detCos(a.facing);
        const reach = Math.max(0, hull.halfLength - hull.halfWidth);
        const probe = this.hullProbe;
        probe.unit = a.unit;
        probe.radius = hull.halfWidth;
        for (const off of [reach, 0, -reach]) {
            for (const s of this.structures) {
                if (!s.alive) continue;
                probe.x = a.x + fx * off;
                probe.z = a.z + fz * off;
                const x0 = probe.x;
                const z0 = probe.z;
                if (s.unit.type.wall) {
                    if (!this.letsThrough(s, a)) this.pushOutOfWall(probe, s, s.unit.type.wall);
                } else this.pushApart(probe, s);
                a.x += probe.x - x0;
                a.z += probe.z - z0;
                // scraping along it: a few bricks come down every so often
                if ((probe.x !== x0 || probe.z !== z0) && this.elapsed - (a.scrapeAt ?? -1) >= SCRAPE_BRICKS_EVERY) {
                    a.scrapeAt = this.elapsed;
                    this.ramBricks(a, s, probe.x, probe.z, 1.5);
                }
            }
        }
    }

    /** soft crowd on for this mech this step (cadence + stagger — deterministic). */
    private softCrowdActive(a: Actor): boolean {
        const every = this.softCrowdOverload ? CROWD_OVERLOAD_EVERY_STEPS : CROWD_EVERY_STEPS;
        return (this.stepIndex + a.index) % every === 0;
    }

    /**
     * Soft-separation / overlap radius. Loose Rank temporarily inflates this
     * after the opening freeze so pack members push apart; combat range still
     * uses {@link Actor.radius}.
     */
    private crowdRadius(a: Actor): number {
        const t = this.elapsed - BATTLE_START_FREEZE;
        if (t < 0) return a.radius;
        // hot path (every crowd pair, every step): most types have no spread talent,
        // and after the opening seconds nobody does — skip the talent walk entirely
        let spread = this.spreadTalents.get(a.unit.type);
        if (!spread) {
            const list = this.config.types
                .talentsOf(a.unit.type)
                .filter((tech) => tech.battleSpread && tech.battleSpread.seconds > 0 && tech.battleSpread.radiusMult > 1);
            let seconds = 0;
            for (const tech of list) seconds = Math.max(seconds, tech.battleSpread!.seconds);
            spread = { list, seconds };
            this.spreadTalents.set(a.unit.type, spread);
        }
        if (spread.list.length === 0 || t >= spread.seconds) return a.radius;
        let mult = 1;
        for (const tech of spread.list) {
            const bs = tech.battleSpread!;
            if (t >= bs.seconds || bs.radiusMult <= mult) continue;
            if (!this.actorHasTech(a, tech.id)) continue;
            mult = bs.radiusMult;
        }
        return a.radius * mult;
    }

    /** a wall's half extents on the board: along x unless it was turned on its footprint */
    private wallHalfExtents(w: Actor, wall: { halfLength: number; halfDepth: number }): { hx: number; hz: number } {
        return w.unit.rotated
            ? { hx: wall.halfDepth, hz: wall.halfLength }
            : { hx: wall.halfLength, hz: wall.halfDepth };
    }

    /**
     * Walled in at battle start: a pack (a player's or a bot's — never the
     * horde's, which goes for any wall) that can't walk to any foe, the walls
     * its seat marked counting as open, marks the enemy walls on the straight
     * line to its nearest foe — for this battle only (Actor.targetBy). Per
     * seat, first walls close together merge (AUTO_MARK_MERGE): the one more
     * packs picked stays, and the packs of the others go for it by the nearest
     * rule. Own walls are never marked: who walls himself in stays in.
     */
    private autoMarkWalledIn(): void {
        if (!AUTO_MARK_WALLED_IN || this.wallBoxes.length === 0) return;
        // one walker per pack: its first ground member on the board
        const reps = new Map<Unit, Actor>();
        for (const a of this.actors) {
            if (!a.alive || a.unit.type.structure || a.altitude > 0 || a.unit.marchIn || a.unit.pinnedY != null) continue;
            if (actorTeam(a) === 'horde' || reps.has(a.unit)) continue;
            reps.set(a.unit, a);
        }
        const picks: { seat: number; walls: Actor[] }[] = [];
        // packs of one seat and size share their foes, obstacles and corner graph (see WallReach)
        const reaches = new Map<string, WallReach | null>();
        const t0 = this.profileEnabled ? performance.now() : 0;
        for (const r of reps.values()) {
            const team = actorTeam(r);
            const groupKey = `${actorSeat(r)}:${r.radius}:w${this.wadeStepOf(r)}`;
            let reach = reaches.get(groupKey);
            if (reach === undefined) {
                // foes on the ground it would go for: units and buildings, no walls
                const foes = this.actors.filter(
                    (f) =>
                        f.alive &&
                        actorTeam(f) !== team &&
                        !f.unit.type.extra &&
                        !f.unit.marchIn &&
                        f.altitude === 0 &&
                        this.targetFor(f, r),
                );
                // in its way: walls and buildings, less the walls its seat marked
                // (its own side's gates it walks through anyway)
                const boxes = this.routeBoxesFor(team, false, this.wadeStepOf(r)).filter((b) => !(b.owner.unit.type.wall && this.targetFor(b.owner, r)));
                reach = foes.length > 0 ? this.wallReach(r.radius, foes, boxes) : null;
                reaches.set(groupKey, reach);
            }
            if (!reach) continue;
            const { foes, boxes } = reach;
            if (this.walksToAny(r, reach)) continue;
            // the nearest foe, straight; the enemy walls on that line, in order
            let near = foes[0]!;
            let nearD = Infinity;
            for (const f of foes) {
                const d = hypot(f.x - r.x, f.z - r.z);
                if (d < nearD) {
                    nearD = d;
                    near = f;
                }
            }
            const pad = r.radius * 0.95;
            const crossed: { wall: Actor; t: number }[] = [];
            for (const b of boxes) {
                const w = b.owner;
                if (!w.unit.type.wall || actorTeam(w) === team) continue;
                const t = segmentEntry(r.x, r.z, near.x - r.x, near.z - r.z, b, pad);
                if (t !== null) crossed.push({ wall: w, t });
            }
            if (crossed.length === 0) continue; // only its own walls (or nothing) in the way: stuck
            crossed.sort((p, q) => p.t - q.t || p.wall.index - q.wall.index);
            picks.push({ seat: actorSeat(r), walls: crossed.map((c) => c.wall) });
        }
        if (this.profileEnabled) this.lastProfile.autoMark = (this.lastProfile.autoMark ?? 0) + (performance.now() - t0);
        // per seat: the first walls, most picked first; close ones merge
        const seats = [...new Set(picks.map((p) => p.seat))];
        for (const seat of seats) {
            const own = picks.filter((p) => p.seat === seat);
            const count = new Map<Actor, number>();
            for (const p of own) count.set(p.walls[0]!, (count.get(p.walls[0]!) ?? 0) + 1);
            const order = [...count.keys()].sort((p, q) => count.get(q)! - count.get(p)! || p.index - q.index);
            const kept: Actor[] = [];
            for (const w of order) {
                if (kept.some((k) => hypot(k.x - w.x, k.z - w.z) < AUTO_MARK_MERGE)) continue;
                kept.push(w);
            }
            for (const p of own) {
                if (!kept.includes(p.walls[0]!)) continue;
                for (const w of p.walls) {
                    w.targetBy ??= [...w.unit.targetBy];
                    if (w.targetBy[seat] === true) continue;
                    w.targetBy[seat] = true;
                    this.autoMarks.push({ wall: w, seat });
                }
            }
        }
    }

    /**
     * The corner graph of `boxes` for walkers of this size, as planWallRoute
     * lays it, split into the groups of corners that reach each other — and
     * whether a group's corners see one of `foes` straight. Worked out once
     * per seat and size at battle start (autoMarkWalledIn), then asked per pack.
     */
    private wallReach(radius: number, foes: readonly Actor[], boxes: readonly WallBox[]): WallReach {
        const pad = radius * 0.95;
        const out = radius + AVOID_MARGIN;
        const nodes: { x: number; z: number }[] = [];
        for (const r of boxes) {
            for (const [x, z] of [
                [r.x0 - out, r.z0 - out],
                [r.x1 + out, r.z0 - out],
                [r.x1 + out, r.z1 + out],
                [r.x0 - out, r.z1 + out],
            ] as const) {
                if (!insideWallBox(x, z, boxes, pad)) nodes.push({ x, z });
            }
        }
        // a foe pressed into a box (a building's own, a wall it hugs): that box doesn't hide him
        const foeIn = foes.map((f) => boxes.filter((r) => insideBox(f.x, f.z, r, pad)));
        const reach: WallReach = { pad, foes, boxes, nodes, foeIn, group: new Int32Array(nodes.length).fill(-1), groupSees: [] };
        for (let i = 0; i < nodes.length; i++) {
            if (reach.group[i] !== -1) continue;
            const g = reach.groupSees.length;
            let sees = false;
            reach.group[i] = g;
            const queue = [i];
            for (let q = 0; q < queue.length; q++) {
                const u = nodes[queue[q]!]!;
                if (!sees && this.seesFoe(reach, u.x, u.z, [])) sees = true;
                for (let v = 0; v < nodes.length; v++) {
                    if (reach.group[v] !== -1) continue;
                    const n = nodes[v]!;
                    if (segmentHitsWall(u.x, u.z, n.x, n.z, boxes, pad, null)) continue;
                    reach.group[v] = g;
                    queue.push(v);
                }
            }
            reach.groupSees.push(sees);
        }
        return reach;
    }

    /** whether one of the reach's foes is in sight from (x, z), past the boxes in `skip` */
    private seesFoe(reach: WallReach, x: number, z: number, skip: readonly WallBox[]): boolean {
        const { foes, foeIn, boxes, pad } = reach;
        return foes.some((f, i) => !segmentHitsWall(x, z, f.x, f.z, boxes, pad, skip.length > 0 ? [...skip, ...foeIn[i]!] : foeIn[i]!));
    }

    /**
     * Whether `start` can walk to any of the reach's foes round its boxes: it
     * sees one straight, or it sees a corner whose group sees one.
     */
    private walksToAny(start: Actor, reach: WallReach): boolean {
        const { boxes, pad, nodes } = reach;
        const startIn = boxes.filter((r) => insideBox(start.x, start.z, r, pad));
        if (this.seesFoe(reach, start.x, start.z, startIn)) return true;
        for (let i = 0; i < nodes.length; i++) {
            if (!reach.groupSees[reach.group[i]!]) continue;
            const n = nodes[i]!;
            if (!segmentHitsWall(start.x, start.z, n.x, n.z, boxes, pad, startIn)) return true;
        }
        return false;
    }

    /**
     * Whether `from` goes for `t` by the nearest-target rule: its mark for
     * from's seat, else its type's default (a wall, a tower: no). The horde attacks
     * walls and towers regardless — monsters.
     */
    private targetFor(t: Actor, from: Actor): boolean {
        const v = (t.targetBy ?? t.unit.targetBy)[actorSeat(from)];
        // an open gate is a gap, not a wall: walked through, not attacked — unless
        // this seat marked it (break the gate), the horde included
        // (to a huge unit only once the stone stands open)
        if (t.gateOpen && (!from.unit.type.gateHuge || !stoneGate(t) || (t.gateLift ?? 0) >= 1) && v !== true) return false;
        if ((t.unit.type.wall || (t.unit.type.extra && t.unit.type.garrison)) && actorTeam(from) === 'horde') return true;
        return v ?? t.unit.type.target ?? true;
    }

    /** debug: what `a` goes for right now and where it aims at it (a wall: its nearest face), or null */
    debugTarget(a: Actor): { target: Actor; x: number; z: number } | null {
        const t = a.cachedEnemy;
        if (!a.alive || !t || !t.alive) return null;
        const p = this.aimAt(t, a.x, a.z, !!a.unit.type.projectileSpeed);
        return { target: t, x: p.x, z: p.z };
    }

    /**
     * Debug: the enemy walls `a` would go for (marked by its seat, or the
     * horde's), each with why it is or isn't its pick — 'pick', 'deadZone',
     * 'blocked' (with where the shot stops), 'outOfReach' or 'farther'.
     */
    debugWalls(a: Actor): { wall: Actor; x: number; z: number; status: string; why: string }[] {
        const out: { wall: Actor; x: number; z: number; status: string; why: string }[] = [];
        if (!a.alive) return out;
        const stats = this.statsOf(a);
        for (const r of this.wallBoxes) {
            const w = r.owner;
            if (!w.alive || actorTeam(w) === actorTeam(a) || !this.targetFor(w, a)) continue;
            const p = this.aimAt(w, a.x, a.z);
            const px = p.x;
            const pz = p.z;
            const d = hypot(px - a.x, pz - a.z);
            const reach = this.reachOf(a, w, stats.range);
            const why: string[] = [`d ${d.toFixed(1)} reach ${reach.toFixed(1)}`];
            let status = a.cachedEnemy === w ? 'pick' : 'farther';
            if (stats.minRange > 0 && d < stats.minRange + a.radius + w.radius) status = 'deadZone';
            else if (d > reach) status = a.cachedEnemy === w ? 'pick' : 'outOfReach';
            else if (a.unit.type.projectileSpeed) {
                let clear = false;
                for (let level = 1; level <= CLASSIC_LOFT_TIME.length && !clear; level++) {
                    const plan = this.planShot(a, w, a.unit.type.projectileSpeed, 0, level, false);
                    if (!plan) {
                        why.push(`loft ${level}: no plan`);
                        break;
                    }
                    const stop: string[] = [];
                    clear = this.shotClears(plan, a, w, stop);
                    why.push(`loft ${level}: ${clear ? 'clear' : stop.join(', ')}`);
                }
                if (!clear) status = 'blocked';
            }
            out.push({ wall: w, x: px, z: pz, status, why: why.join(' · ') });
        }
        return out;
    }

    /**
     * Where `from` (at fx, fz) measures, walks and strikes at `t`: its centre —
     * for a wall the nearest point of its walkers' box (stone and walkway; for a
     * `shot` the stone only), pulled in by its radius, so distance − radius is
     * the gap to its face as for any unit. Into a shared scratch: read it at once.
     */
    private aimAt(t: Actor, fx: number, fz: number, shot = false): { x: number; z: number } {
        const out = this.aimOut;
        const wall = t.unit.type.wall;
        if (!wall) {
            const hull = t.unit.type.vehicle?.hull;
            if (hull) return this.hullSpinePoint(t, hull, fx, fz, out);
            out.x = t.x;
            out.z = t.z;
            return out;
        }
        const box = this.wallMoveBox(t, wall, this.aimBox, shot);
        const r = t.radius;
        const lx = box.x0 + r;
        const hx = box.x1 - r;
        const lz = box.z0 + r;
        const hz = box.z1 - r;
        out.x = lx <= hx ? Math.max(lx, Math.min(hx, fx)) : (box.x0 + box.x1) / 2;
        out.z = lz <= hz ? Math.max(lz, Math.min(hz, fz)) : (box.z0 + box.z1) / 2;
        return out;
    }

    /**
     * A long vehicle's body is a capsule, not its round collision circle: the point of its spine
     * (the hull's long axis, shortened by its radius at both ends) nearest to (px, pz). Measured
     * to it, plus the vehicle's radius, reaches the hull's nose and tail as well as its sides.
     */
    private hullSpinePoint(
        t: Actor,
        hull: { halfLength: number; halfWidth: number },
        px: number,
        pz: number,
        out: { x: number; z: number },
    ): { x: number; z: number } {
        if (!Number.isFinite(t.facing)) {
            out.x = t.x;
            out.z = t.z;
            return out;
        }
        const ax = -detSin(t.facing);
        const az = -detCos(t.facing);
        const half = Math.max(0, hull.halfLength - t.radius);
        const along = Math.max(-half, Math.min(half, (px - t.x) * ax + (pz - t.z) * az));
        out.x = t.x + ax * along;
        out.z = t.z + az * along;
        return out;
    }

    /**
     * A wall's rectangle for walkers (into `out`): the stone, grown by
     * wall.walkBack on its back side while it has its walkway. Its back looks
     * down (sin, cos) of its facing, a quarter turn — so one axis, rounded.
     */
    private wallMoveBox(w: Actor, wall: NonNullable<UnitType['wall']>, out: WallBox, stoneOnly = false): WallBox {
        const { hx, hz } = this.wallHalfExtents(w, wall);
        out.owner = w;
        out.x0 = w.x - hx;
        out.x1 = w.x + hx;
        out.z0 = w.z - hz;
        out.z1 = w.z + hz;
        const back = w.unit.wallWalk && !stoneOnly ? (wall.walkBack ?? 0) : 0;
        if (back > 0) {
            const bx = Math.round(detSin(w.unit.facing));
            const bz = Math.round(detCos(w.unit.facing));
            if (bx > 0) out.x1 += back;
            else if (bx < 0) out.x0 -= back;
            if (bz > 0) out.z1 += back;
            else if (bz < 0) out.z0 -= back;
        }
        return out;
    }

    /**
     * What `team`'s walkers go round: walls and buildings — less the gates
     * of its own side, which it walks through.
     */
    private routeBoxesFor(team: BattleTeam, huge = false, wades = 0, over: WalkOver = null): WallBox[] {
        const through = wades > 0 && this.water !== undefined;
        if (!this.gates && !through && !over) return this.routeBoxes;
        const key = this.walkKey(team, huge, wades, over);
        let boxes = this.sideRouteBoxes.get(key);
        if (!boxes) {
            // water no deeper than it wades it walks through
            const shallow = WATER_OWNERS.slice(1, wades + 1);
            // a wall crawler goes over walls and buildings: only the water is in its way;
            // a digger goes under walls (gates too), but round buildings and water
            boxes = this.routeBoxes.filter(
                (r) =>
                    !(through && shallow.includes(r.owner)) &&
                    !(over === 'crawl' && !WATER_OWNER_SET.has(r.owner)) &&
                    !(over === 'dig' && r.owner.unit.type.wall) &&
                    !this.opensFor(r.owner, team, huge),
            );
            this.sideRouteBoxes.set(key, boxes);
        }
        return boxes;
    }

    /** what routeBoxesFor tells apart */
    private walkKey(team: BattleTeam, huge: boolean, wades: number, over: WalkOver = null): string {
        return `${team}${huge ? ':huge' : ''}${wades ? `:w${wades}` : ''}${over ? `:${over}` : ''}`;
    }

    /**
     * Render: where a drowned body is now — from where it stood down into the water (no deeper than
     * the bed), then up to float on the surface. Null for any other body.
     */
    private drownedBodyY(a: Actor): number | null {
        if (a.drownFrom === undefined) return null;
        const t = this.elapsed - a.drownFrom;
        const start = (a.mesh.userData.drownStartY as number | undefined) ?? (a.mesh.userData.drownStartY = a.mesh.position.y);
        const bed = worldHeightAt(a.x, a.z) + GROUND_UNIT_Y;
        const deep = Math.max(bed, ICE_TOP_Y - (a.unit.type.height ?? 2 * a.radius) * DROWN_SINK_DEPTH);
        const afloat = ICE_TOP_Y - DROWNED_FLOAT;
        if (t < DROWN_SINK_SECONDS) {
            const u = t / DROWN_SINK_SECONDS;
            return start + (Math.min(start, deep) - start) * u * (2 - u);
        }
        const u = Math.min(1, (t - DROWN_SINK_SECONDS) / DROWN_RISE_SECONDS);
        const from = Math.min(start, deep);
        return from + (afloat - from) * u * u * (3 - 2 * u);
    }

    /** how deep `a` wades: the step of water it walks through (water.ts) — up to half its height */
    private wadeStepOf(a: Actor): number {
        // a boat goes on any water (and keeps to it: pushOntoWater)
        if (a.unit.type.boat) return WADE_STEPS.length;
        return wadeStep((a.unit.type.height ?? a.unit.type.collisionRadius * 2) / 2);
    }

    /** the water's step under one walking on the board (0 = none, a ford, or it flies, stands on a wall, walks in) */
    private waterStepUnder(a: Actor): number {
        if (!this.water || a.altitude !== 0 || a.unit.pinnedY != null || a.unit.marchIn || a.unit.type.structure) return 0;
        const i = waterTileAt(this.water, a.x, a.z);
        return i < 0 ? 0 : this.water.deep[i]!;
    }

    /**
     * Ground frost freezes the open water it lies on (whole tiles, any season): it stays ice for
     * the rest of the battle, unless fire melts it again (meltIce). Who wades there stands on the
     * ice now (TerrainGrid.freezeIceTile); a boat is frozen in. Ways round are planned anew.
     */
    private freezeWaterUnderFrost(): void {
        if (!this.frostStamped) return;
        this.frostStamped = false;
        const ice = this.config.water;
        if (!ice || !this.water) return;
        // summer: the sim's water was config.water itself — it gets a copy of its own before it changes
        if (this.water === ice) this.water = { ...ice, deep: ice.deep.slice(), rects: ice.rects.slice() };
        const water = this.water;
        let froze = false;
        const guard = (this.iceGuardUntil ??= new Float64Array(water.deep.length));
        // frost on water freezes hard: the tiles round each frost cell too (a bridge with no gaps)
        const reach = FROST_WATER_REACH;
        this.hazards.forEachFrostCell(this.elapsed, (x, z, until) => {
            for (const ox of [-reach, 0, reach]) {
                for (const oz of [-reach, 0, reach]) {
                    const i = waterTileAt(water, x + ox, z + oz);
                    if (i < 0 || ice.deep[i] === 0) continue;
                    if (guard[i]! < until) guard[i] = until;
                    if (water.deep[i] === 0) continue;
                    water.deep[i] = 0;
                    this.config.terrain?.freezeIceTile(i);
                    froze = true;
                }
            }
        });
        if (!froze) return;
        this.frostIced = true;
        this.iceRevision++;
        water.rects = waterRects(water);
    }

    /** ground fire on the ice melts it: that water is open for the rest of the battle (ways round planned anew with the walls') */
    private meltIce(): void {
        const ice = this.config.water;
        const water = this.water;
        if (!ice || !water || !(this.config.waterFrozen || this.frostIced) || !this.hazards.anyFire(this.elapsed)) return;
        let melted = false;
        const guard = this.iceGuardUntil;
        const first = this.meltedTiles.length;
        const reach = Math.ceil(MELT_REACH / WATER_TILE);
        this.hazards.forEachFireCell(this.elapsed, (x, z) => {
            const c0 = Math.floor((x + water.halfW) / WATER_TILE);
            const r0 = Math.floor((z + water.halfH) / WATER_TILE);
            // the warmth reaches past the flames: every tile whose nearest point lies within MELT_REACH
            for (let r = r0 - reach; r <= r0 + reach; r++) {
                for (let c = c0 - reach; c <= c0 + reach; c++) {
                    if (c < 0 || r < 0 || c >= water.cols || r >= water.rows) continue;
                    const i = r * water.cols + c;
                    if (ice.deep[i] === 0 || water.deep[i] !== 0) continue;
                    // frost still lies on it: the ice holds
                    if (guard && guard[i]! > this.elapsed) continue;
                    const tx = c * WATER_TILE - water.halfW;
                    const tz = r * WATER_TILE - water.halfH;
                    const dx = x - Math.max(tx, Math.min(tx + WATER_TILE, x));
                    const dz = z - Math.max(tz, Math.min(tz + WATER_TILE, z));
                    if (dx * dx + dz * dz > MELT_REACH * MELT_REACH) continue;
                    water.deep[i] = ice.deep[i]!;
                    // what stands there stands on the bed now (TerrainGrid.sample)
                    this.config.terrain?.openIceTile(i);
                    this.meltedTiles.push(i);
                    melted = true;
                }
            }
        });
        if (!melted) return;
        this.iceRevision++;
        water.rects = waterRects(water);
        // who stood on it falls in: deeper than it stands, it drowns (stepHazards); else it is dazed a moment
        const now = new Set(this.meltedTiles.slice(first));
        for (const a of this.actors) {
            if (!a.alive || a.drownFrom !== undefined) continue;
            const step = this.waterStepUnder(a);
            if (step === 0 || step > this.wadeStepOf(a) || !now.has(waterTileAt(water, a.x, a.z))) continue;
            a.dazedUntil = this.elapsed + WATER_DAZE_SECONDS;
        }
    }

    /**
     * A gate `team`'s walkers pass: its own side's always (a huge unit may have to wait at it, see
     * letsThrough), an open one (gateOpen) everyone — an enemy's huge ones only its open stone.
     */
    private opensFor(w: Actor, team: BattleTeam, huge = false): boolean {
        if (!w.unit.type.wall?.gate) return false;
        return actorTeam(w) === team || (huge && stoneGate(w) ? (w.gateLift ?? 0) >= 1 : !!w.gateOpen);
    }

    /** whether this gate lets `a` walk through now: a huge unit waits for the stone to stand open */
    private letsThrough(w: Actor, a: Actor): boolean {
        if (!this.opensFor(w, actorTeam(a))) return false;
        return !a.unit.type.gateHuge || !stoneGate(w) || (w.gateLift ?? 0) >= 1 || !!w.gateHugeIn?.includes(a.index);
    }

    /**
     * Each gate open or shut for this step (Actor.gateOpen), by sim positions only.
     * Returns whether any gate changed — the ways round it are stale then.
     */
    private updateGates(): boolean {
        let changed = false;
        for (const g of this.actors) {
            const wall = g.unit.type.wall;
            if (!wall?.gate) continue;
            let open = false;
            const lift = g.gateLift ?? 0;
            const dt = this.elapsed - (g.gateLiftAt ?? this.elapsed);
            g.gateLiftAt = this.elapsed;
            const stone = stoneGate(g);
            const hugeIn = (g.gateHugeIn ??= []);
            hugeIn.length = 0;
            if (g.alive) {
                const { hx, hz } = this.wallHalfExtents(g, wall);
                const team = actorTeam(g);
                const along = g.unit.rotated ? hz : hx;
                const depth = g.unit.rotated ? hx : hz;
                let ownNear = false;
                let inDoor = false;
                let hugeNear = false;
                for (const a of this.actors) {
                    if (!a.alive || a.altitude > 0 || a.unit.type.structure) continue;
                    const da = g.unit.rotated ? a.z - g.z : a.x - g.x;
                    const dc = g.unit.rotated ? a.x - g.x : a.z - g.z;
                    if (Math.abs(da) > along + a.radius) continue;
                    if (a.unit.type.gateHuge && stone) {
                        // the shut stone holds it `held` off the gate's middle line
                        // (a long hull: by how it stands to the gate)
                        const hull = a.unit.type.vehicle?.hull;
                        const toward = Math.abs(g.unit.rotated ? detSin(a.facing) : detCos(a.facing));
                        const held = depth + (hull ? hull.halfWidth + Math.max(0, hull.halfLength - hull.halfWidth) * toward : a.radius);
                        if (Math.abs(dc) < held - GATE_HUGE_IN) {
                            hugeIn.push(a.index);
                            inDoor = true;
                        }
                        if (actorTeam(a) === team && Math.abs(dc) <= Math.max(GATE_OPEN_NEAR, held + GATE_HUGE_NEAR)) {
                            hugeNear = true;
                            ownNear = true;
                        }
                        continue;
                    }
                    // someone in the doorway: it can't shut on him, whoever's side he is on
                    if (Math.abs(dc) <= depth + a.radius) inDoor = true;
                    if (actorTeam(a) === team && Math.abs(dc) <= GATE_OPEN_NEAR) ownNear = true;
                }
                const opening = hugeNear || (hugeIn.length > 0 && lift > 0);
                g.gateLift = opening ? Math.min(1, lift + dt / GATE_STONE_OPEN_S) : Math.max(0, lift - dt / GATE_STONE_CLOSE_S);
                if (ownNear) g.gateOpenUntil = this.elapsed + GATE_OPEN_HOLD;
                // the doorway only keeps an open gate open: an enemy pressed against a
                // shut one doesn't open it
                open = ownNear || (g.gateOpenUntil ?? -1) > this.elapsed || (inDoor && !!g.gateOpen) || g.gateLift > 0;
            } else g.gateLift = 0;
            // (an enemy's huge units may pass, or no longer)
            if (lift >= 1 !== g.gateLift >= 1) changed = true;
            if (open !== !!g.gateOpen) {
                g.gateOpen = open;
                changed = true;
            }
        }
        return changed;
    }

    /** whether a point is in some wall's walkers' box (walkway included), grown by `pad` */
    private inWallMoveBox(team: BattleTeam, huge: boolean, wades: number, x: number, z: number, pad: number, over: WalkOver = null): boolean {
        for (const r of this.routeBoxesFor(team, huge, wades, over)) {
            if ((r.owner.unit.type.wall || WATER_OWNER_SET.has(r.owner)) && insideBox(x, z, r, pad)) return true;
        }
        return false;
    }

    /** out of a wall's rectangle (grown by the actor's radius), the shortest way */
    private pushOutOfWall(a: Actor, w: Actor, wall: NonNullable<UnitType['wall']>): void {
        // its solid rectangle for walkers, walkway included — as a centre and half extents
        const box = this.wallMoveBox(w, wall, this.pushBox);
        const hx = (box.x1 - box.x0) / 2;
        const hz = (box.z1 - box.z0) / 2;
        const dx = a.x - (box.x0 + box.x1) / 2;
        const dz = a.z - (box.z0 + box.z1) / 2;
        const r = a.radius;
        const cx = Math.max(-hx, Math.min(hx, dx));
        const cz = Math.max(-hz, Math.min(hz, dz));
        const qx = dx - cx;
        const qz = dz - cz;
        const dist = hypot(qx, qz);
        if (dist >= r) return;
        if (dist > 1e-6) {
            // touching an edge or corner from outside: straight away from it
            const push = r - dist;
            a.x += (qx / dist) * push;
            a.z += (qz / dist) * push;
            return;
        }
        // centre inside the wall: out through the nearer face
        const penX = hx - Math.abs(dx) + r;
        const penZ = hz - Math.abs(dz) + r;
        if (penZ <= penX) a.z += (dz >= 0 ? 1 : -1) * penZ;
        else a.x += (dx >= 0 ? 1 : -1) * penX;
    }

    /**
     * Where to head instead of straight at (goalX, goalZ) when walls stand
     * between: the first corner of the shortest way round them, or null when
     * the way is clear (or there is no way round — a unit walled in stays).
     * The way runs over the walls' corners, grown by the actor's size, and
     * only along stretches that cross no wall — so a run of joined walls, an
     * L or a U is one obstacle, and a unit inside a U first walks back out.
     * Planned again every WALL_ROUTE_REPLAN seconds, when the goal moves, or
     * once the corner is reached; deterministic (fixed order, plain math).
     */
    private wallWaypoint(a: Actor, goalX: number, goalZ: number): RoutePoint | null {
        // without walls, buildings keep their own simple swerve (see steerToward)
        if (!this.waysBlocked()) return null;
        const pad = a.radius * 0.95;
        // what its side goes round (its own gates it walks through)
        const team = actorTeam(a);
        const huge = !!a.unit.type.gateHuge;
        const wades = this.wadeStepOf(a);
        const crawl = this.walkOver(a);
        const boxes = this.routeBoxesFor(team, huge, wades, crawl);
        // far from every wall and building (its line to the goal clears the rectangle round them
        // all): straight on, nothing to ask
        const bb = this.routeBoundsFor(this.walkKey(team, huge, wades, crawl), boxes);
        if (
            Math.max(a.x, goalX) + pad < bb.x0 ||
            Math.min(a.x, goalX) - pad > bb.x1 ||
            Math.max(a.z, goalZ) + pad < bb.z0 ||
            Math.min(a.z, goalZ) - pad > bb.z1
        ) {
            a.wallRoute = undefined;
            a.wallLineAnswer = undefined;
            return null;
        }
        // asked a moment ago for about this goal: the same answer (its step of every
        // WALL_LINE_EVERY_STEPS asks again, and so does reaching the corner it heads for)
        const last = a.wallLineAnswer;
        if (
            last !== undefined &&
            (this.stepIndex + a.index) % WALL_LINE_EVERY_STEPS !== 0 &&
            hypot((a.wallLineGoalX ?? 0) - goalX, (a.wallLineGoalZ ?? 0) - goalZ) < WALL_LINE_GOAL_SLACK &&
            (last === null || hypot(last.x - a.x, last.z - a.z) > WALL_ROUTE_REACHED)
        ) {
            return last;
        }
        a.wallLineGoalX = goalX;
        a.wallLineGoalZ = goalZ;
        a.wallLineAnswer = this.wallWaypointNow(a, goalX, goalZ, pad, boxes);
        return a.wallLineAnswer;
    }

    /** the rectangle round all a side walks round this step */
    private routeBoundsFor(key: string, boxes: readonly WallBox[]): { x0: number; x1: number; z0: number; z1: number } {
        let bb = this.sideRouteBounds.get(key);
        if (!bb) {
            bb = { x0: Infinity, x1: -Infinity, z0: Infinity, z1: -Infinity };
            for (const r of boxes) {
                if (r.x0 < bb.x0) bb.x0 = r.x0;
                if (r.x1 > bb.x1) bb.x1 = r.x1;
                if (r.z0 < bb.z0) bb.z0 = r.z0;
                if (r.z1 > bb.z1) bb.z1 = r.z1;
            }
            this.sideRouteBounds.set(key, bb);
        }
        return bb;
    }

    /** wallWaypoint's actual check, every time it's asked (see there) */
    private wallWaypointNow(
        a: Actor,
        goalX: number,
        goalZ: number,
        pad: number,
        boxes: WallBox[],
    ): RoutePoint | null {
        // a goal on or against a wall (an archer on its walkway, a foe hugging it) is
        // reached on its own side: out of the stone there, then round like any other
        // goal — else the wall it stands in would be skipped below, and the unit
        // would push straight into the stone from the wrong side
        for (const r of boxes) {
            if (!r.owner.unit.type.wall || !insideBox(goalX, goalZ, r, pad)) continue;
            const reach = pad + WALL_GOAL_CLEAR;
            const toX0 = goalX - (r.x0 - pad);
            const toX1 = r.x1 + pad - goalX;
            const toZ0 = goalZ - (r.z0 - pad);
            const toZ1 = r.z1 + pad - goalZ;
            const near = Math.min(toX0, toX1, toZ0, toZ1);
            if (near === toZ0) goalZ = r.z0 - reach;
            else if (near === toZ1) goalZ = r.z1 + reach;
            else if (near === toX0) goalX = r.x0 - reach;
            else goalX = r.x1 + reach;
        }
        // what the unit stands pressed into, or the goal stands in (a building it
        // attacks), doesn't block the way to it
        const ends = this.routeEnds;
        ends.length = 0;
        for (const r of boxes) {
            if (insideBox(a.x, a.z, r, pad) || insideBox(goalX, goalZ, r, pad)) ends.push(r);
        }
        if (!segmentHitsWall(a.x, a.z, goalX, goalZ, boxes, pad, ends.length > 0 ? ends : null)) {
            a.wallRoute = undefined;
            return null;
        }
        const wp = a.wallRoute;
        const slack = Math.max(WALL_ROUTE_GOAL_SLACK, hypot(goalX - a.x, goalZ - a.z) * WALL_ROUTE_GOAL_SLACK_SHARE);
        // a wall fell (or stands elsewhere) since: a shorter way may be open now — asked in this
        // unit's own step of the next second, not all at once, and only when the change touched
        // its way (a fall far off leaves its way as it was)
        let layoutOk = a.wallRouteEpoch === this.routeEpoch;
        if (!layoutOk && (this.stepIndex + a.index) % WALL_ROUTE_EPOCH_SPREAD !== 0) layoutOk = true;
        else if (!layoutOk && a.wallRouteEpoch !== undefined && !this.routeChangeTouches(a, goalX, goalZ, pad)) {
            a.wallRouteEpoch = this.routeEpoch;
            layoutOk = true;
        }
        const reached = wp !== null && (wp === undefined || hypot(wp.x - a.x, wp.z - a.z) <= WALL_ROUTE_NEAR);
        const fresh =
            a.wallRouteUntil !== undefined &&
            this.elapsed < a.wallRouteUntil &&
            hypot((a.wallRouteGoalX ?? 0) - goalX, (a.wallRouteGoalZ ?? 0) - goalZ) < slack &&
            !reached &&
            layoutOk;
        if (fresh) return wp ?? null;
        const shared = this.packPlan(a, goalX, goalZ, pad, boxes);
        if (shared !== undefined) {
            this.keepRoute(a, shared, goalX, goalZ);
            return shared;
        }
        // over this step's budget: a plan that can wait does (it has a way, not yet at its corner)
        if (a.wallRouteUntil !== undefined && !reached && this.routePlansThisStep >= ROUTE_PLANS_PER_STEP) {
            return wp ?? null;
        }
        this.routePlansThisStep++;
        const t0 = this.profileEnabled ? performance.now() : 0;
        const planned = this.planWallRoute(a, goalX, goalZ, pad);
        if (this.profileEnabled) this.lastProfile.routes = (this.lastProfile.routes ?? 0) + (performance.now() - t0);
        if (planned.next === 'direct') {
            a.wallRoute = undefined;
            return null;
        }
        // no way round (walled in): straight on, against the stone — stuck,
        // unless a marked wall in the way is its target (see autoMarkWalledIn)
        const { plans } = this.routeGraphFor(a);
        const pack = plans.get(a.unit.id) ?? [];
        if (pack.length === 0) plans.set(a.unit.id, pack);
        if (pack.length >= PACK_PLANS_KEPT) pack.shift();
        pack.push({ x: a.x, z: a.z, goalX, goalZ, next: planned.next, step: this.stepIndex });
        this.keepRoute(a, planned.next, goalX, goalZ);
        return planned.next;
    }

    private keepRoute(a: Actor, next: RoutePoint | null, goalX: number, goalZ: number): void {
        a.wallRoute = next;
        a.wallRouteGoalX = goalX;
        a.wallRouteGoalZ = goalZ;
        // (not all that planned together again together)
        a.wallRouteUntil = this.elapsed + WALL_ROUTE_REPLAN * (0.75 + ((a.index * 7) % 16) / 32);
        a.wallRouteEpoch = this.routeEpoch;
    }

    /**
     * The first corner a pack-mate beside `a` just planned for about the same goal, when `a` sees
     * it too (null: he found no way) — or undefined: it plans its own.
     */
    private packPlan(a: Actor, goalX: number, goalZ: number, pad: number, boxes: readonly WallBox[]): RoutePoint | null | undefined {
        const pack = this.routeGraphFor(a).plans.get(a.unit.id);
        if (!pack) return undefined;
        for (let i = pack.length - 1; i >= 0; i--) {
            const p = pack[i]!;
            if (this.stepIndex - p.step > PACK_PLAN_STEPS) break;
            if (hypot(p.x - a.x, p.z - a.z) > PACK_PLAN_NEAR || hypot(p.goalX - goalX, p.goalZ - goalZ) > PACK_PLAN_GOAL) continue;
            const { next } = p;
            // (at that corner already: it needs the one after it)
            if (next && hypot(next.x - a.x, next.z - a.z) <= WALL_ROUTE_NEAR) continue;
            const to = next ?? p;
            if (!segmentHitsWall(a.x, a.z, to.x, to.z, boxes, pad)) return next;
        }
        return undefined;
    }

    /**
     * Did a wall layout change since this unit planned touch its way? A box gone counts when it
     * lay across (or beside) the unit's straight line to its goal, to its corner, or from its
     * corner on — a fall elsewhere opens no shorter way for it. Boxes that came or moved count
     * always, and so does a change too old to still be remembered.
     */
    private routeChangeTouches(a: Actor, goalX: number, goalZ: number, pad: number): boolean {
        const since = a.wallRouteEpoch ?? -1;
        const first = this.routeChanges[0];
        if (!first || first.epoch > since + 1) return true; // forgotten: plan again to be safe
        const wp = a.wallRoute;
        const reach = pad + ROUTE_FALL_MARGIN;
        for (const c of this.routeChanges) {
            if (c.epoch <= since) continue;
            if (c.all) return true;
            for (const r of c.removed) {
                const box = r as WallBox;
                if (segmentHitsWall(a.x, a.z, goalX, goalZ, [box], reach)) return true;
                if (wp) {
                    if (segmentHitsWall(a.x, a.z, wp.x, wp.z, [box], reach)) return true;
                    if (segmentHitsWall(wp.x, wp.z, goalX, goalZ, [box], reach)) return true;
                }
            }
        }
        return false;
    }

    /**
     * The corner graph `a` walks by: corners a little outside each wall / building, grown by the
     * actor's size — and which of them see each other — kept per side and size class (see
     * routeGraphs): sizes rounded up, so a graph's corners clear every size in it.
     */
    private routeGraphFor(a: Actor): RouteGraph {
        const team = actorTeam(a);
        const huge = !!a.unit.type.gateHuge;
        const wades = this.wadeStepOf(a);
        const size = Math.ceil(a.radius / WALL_ROUTE_RADIUS_STEP) * WALL_ROUTE_RADIUS_STEP;
        const climbs = this.crossings.length > 0 && this.climber(a);
        const crawl = this.walkOver(a);
        const key = (this.gates || climbs ? `${team}:${huge ? 'huge:' : ''}${size}` : `${size}`) + (climbs ? ':over' : '') + (wades ? `:w${wades}` : '') + (crawl ? `:${crawl}` : '');
        let graph = this.routeGraphs.get(key);
        if (!graph) {
            const boxes = this.routeBoxesFor(team, huge, wades, crawl);
            const pad = size * 0.95;
            const out = size + AVOID_MARGIN;
            const corners: { x: number; z: number }[] = [];
            for (const r of boxes) {
                for (const [x, z] of [
                    [r.x0 - out, r.z0 - out],
                    [r.x1 + out, r.z0 - out],
                    [r.x1 + out, r.z1 + out],
                    [r.x0 - out, r.z1 + out],
                ] as const) {
                    // a corner inside another wall (at a joint) is no place to stand
                    if (!insideWallBox(x, z, boxes, pad)) corners.push({ x, z });
                }
            }
            const links: RouteGraph['links'] = new Map();
            if (climbs) {
                for (const c of this.crossings) {
                    if (c.team !== team) continue;
                    const i = corners.length;
                    corners.push({ x: c.ax, z: c.az }, { x: c.bx, z: c.bz });
                    links.set(i, { to: i + 1, cross: c });
                    links.set(i + 1, { to: i, cross: c });
                }
            }
            const seen = new Uint8Array(corners.length * corners.length);
            for (const [i, l] of links) seen[i * corners.length + l.to] = 3;
            graph = { pad, links, nodes: corners, seen, ways: new Array<Float64Array | null>(corners.length).fill(null), group: null, spots: new Map(), shut: new Map(), plans: new Map(), picks: new Map() };
            this.routeGraphs.set(key, graph);
        }
        return graph;
    }

    /** the graph's corners split into groups that reach each other */
    private routeGroups(graph: RouteGraph, boxes: readonly WallBox[]): Int32Array {
        if (graph.group) return graph.group;
        const { nodes, seen, pad } = graph;
        const m = nodes.length;
        const group = new Int32Array(m).fill(-1);
        for (let i = 0; i < m; i++) {
            if (group[i] !== -1) continue;
            group[i] = i;
            const queue = [i];
            for (let q = 0; q < queue.length; q++) {
                const u = queue[q]!;
                for (let v = 0; v < m; v++) {
                    if (group[v] !== -1) continue;
                    const e = u * m + v;
                    if (seen[e] === 0) {
                        seen[e] = segmentHitsWall(nodes[u]!.x, nodes[u]!.z, nodes[v]!.x, nodes[v]!.z, boxes, pad, null) ? 2 : 1;
                        seen[v * m + u] = seen[e]!;
                    }
                    if (seen[e] === 2) continue;
                    group[v] = i;
                    queue.push(v);
                }
            }
        }
        graph.group = group;
        return group;
    }

    /** (x, z) moved out of the walls it stands in or against, on its own side (into `out`) */
    private outOfWalls(x: number, z: number, boxes: readonly WallBox[], pad: number, out: { x: number; z: number }): void {
        out.x = x;
        out.z = z;
        for (const r of boxes) {
            if (!r.owner.unit.type.wall || !insideBox(out.x, out.z, r, pad)) continue;
            const reach = pad + WALL_GOAL_CLEAR;
            const toX0 = out.x - (r.x0 - pad);
            const toX1 = r.x1 + pad - out.x;
            const toZ0 = out.z - (r.z0 - pad);
            const toZ1 = r.z1 + pad - out.z;
            const near = Math.min(toX0, toX1, toZ0, toZ1);
            if (near === toZ0) out.z = r.z0 - reach;
            else if (near === toZ1) out.z = r.z1 + reach;
            else if (near === toX0) out.x = r.x0 - reach;
            else out.x = r.x1 + reach;
        }
    }

    /** the first corner of `graph` seen from (x, z) — `first` asked before the others — or -1 */
    private cornerSeen(graph: RouteGraph, boxes: readonly WallBox[], x: number, z: number, first = -1): number {
        const p = { x: 0, z: 0 };
        this.outOfWalls(x, z, boxes, graph.pad, p);
        // a building stood in (a tower one goes for) doesn't hide the spot
        const inside = boxes.filter((r) => !r.owner.unit.type.wall && insideBox(p.x, p.z, r, graph.pad));
        const sees = (i: number) =>
            !segmentHitsWall(p.x, p.z, graph.nodes[i]!.x, graph.nodes[i]!.z, boxes, graph.pad, inside.length > 0 ? inside : null);
        if (first >= 0 && sees(first)) return first;
        for (let i = 0; i < graph.nodes.length; i++) if (i !== first && sees(i)) return i;
        return -1;
    }

    /** the group of corners `t` stands among, for walkers of `graph`; -1 = it sees none. Asked again once a second, if it moved. */
    private regionOf(graph: RouteGraph, boxes: readonly WallBox[], t: Actor): number {
        let spot = graph.spots.get(t.index);
        if (!spot || (this.stepIndex - spot.step >= TARGET_REFRESH_STEPS && hypot(t.x - spot.x, t.z - spot.z) > REGION_MOVED)) {
            spot = { corner: this.cornerSeen(graph, boxes, t.x, t.z, spot?.corner ?? -1), step: this.stepIndex, x: t.x, z: t.z };
            graph.spots.set(t.index, spot);
        }
        return spot.corner < 0 ? -1 : this.routeGroups(graph, boxes)[spot.corner]!;
    }

    /** whether anything stands that has to be planned round: a wall, a moat, water */
    private waysBlocked(): boolean {
        return this.wallBoxes.length > 0 || (this.water?.rects.length ?? 0) > 0;
    }

    /** whether walls and buildings can shut `a` off from anyone at all */
    private walksRoundWalls(a: Actor): boolean {
        return this.waysBlocked() && a.altitude === 0 && a.unit.pinnedY == null && !a.unit.type.vehicle && !a.unit.type.structure;
    }

    private walkView(a: Actor): WalkView {
        const boxes = this.routeBoxesFor(actorTeam(a), !!a.unit.type.gateHuge, this.wadeStepOf(a), this.walkOver(a));
        const graph = this.routeGraphFor(a);
        return { boxes, graph, own: this.regionOf(graph, boxes, a) };
    }

    /**
     * Whether `a` can walk to `t` — with a `range` (shooters): or to the spot on its line to him it
     * would shoot from. By the corners both stand among; who sees none is reached only straight.
     */
    private canWalkTo(a: Actor, t: Actor, range = 0, view = this.walkView(a)): boolean {
        if (this.airborne(t)) return true;
        const { boxes, graph, own } = view;
        if (t.unit.type.wall) {
            const p = this.aimAt(t, a.x, a.z);
            return this.spotReached(a, own, graph, boxes, p.x, p.z);
        }
        const his = this.regionOf(graph, boxes, t);
        if (own >= 0 && own === his) return true;
        if (range > 0) {
            const d = hypot(t.x - a.x, t.z - a.z) || 1e-6;
            const k = Math.max(0, d - this.reachOf(a, t, range) * 0.95) / d;
            return this.spotReached(a, own, graph, boxes, a.x + (t.x - a.x) * k, a.z + (t.z - a.z) * k);
        }
        // (both among corners, but not the same: nothing straight either)
        return !(own >= 0 && his >= 0) && this.straightTo(a, boxes, t.x, t.z);
    }

    private spotReached(a: Actor, own: number, graph: RouteGraph, boxes: readonly WallBox[], x: number, z: number): boolean {
        if (this.straightTo(a, boxes, x, z)) return true;
        if (own < 0) return false;
        const corner = this.cornerSeen(graph, boxes, x, z);
        return corner >= 0 && this.routeGroups(graph, boxes)[corner] === own;
    }

    /** whether `a` walks to (x, z) without a wall or building between (both out of the stone first) */
    private straightTo(a: Actor, boxes: readonly WallBox[], x: number, z: number): boolean {
        const pad = a.radius * 0.95;
        const from = { x: 0, z: 0 };
        const to = { x: 0, z: 0 };
        this.outOfWalls(a.x, a.z, boxes, pad, from);
        this.outOfWalls(x, z, boxes, pad, to);
        const inside = boxes.filter((r) => !r.owner.unit.type.wall && (insideBox(from.x, from.z, r, pad) || insideBox(to.x, to.z, r, pad)));
        return !segmentHitsWall(from.x, from.z, to.x, to.z, boxes, pad, inside.length > 0 ? inside : null);
    }

    /** how far `a` walks to `t` (a shooter: to where it would shoot from) round the walls; Infinity = no way */
    private footLength(a: Actor, t: Actor, range: number, boxes: readonly WallBox[]): number {
        const d = hypot(t.x - a.x, t.z - a.z) || 1e-6;
        const k = range > 0 ? Math.max(0, d - this.reachOf(a, t, range) * 0.95) / d : 1;
        const pad = a.radius * 0.95;
        const goal = { x: 0, z: 0 };
        this.outOfWalls(a.x + (t.x - a.x) * k, a.z + (t.z - a.z) * k, boxes, pad, goal);
        return this.planWallRoute(a, goal.x, goal.z, pad).len;
    }

    /**
     * `best` is the nearest foe as the crow flies (its distance²: `bestD`). With a wall between, one
     * of another pack may be nearer on foot: that one then. Pack-mates side by side share the choice.
     */
    private nearestOnFoot(from: Actor, best: Actor, bestD: number, range: number, view: WalkView, ok: (t: Actor) => boolean): Actor {
        const { boxes, graph, own } = view;
        const d = Math.sqrt(bestD) || 1e-6;
        const k = range > 0 ? Math.max(0, d - this.reachOf(from, best, range) * 0.95) / d : 1;
        if (this.straightTo(from, boxes, from.x + (best.x - from.x) * k, from.z + (best.z - from.z) * k)) return best;
        const picks = graph.picks.get(from.unit.id) ?? [];
        if (picks.length === 0) graph.picks.set(from.unit.id, picks);
        for (let i = picks.length - 1; i >= 0; i--) {
            const p = picks[i]!;
            if (this.stepIndex - p.step > PACK_PLAN_STEPS) break;
            if (hypot(p.x - from.x, p.z - from.z) <= PACK_PLAN_NEAR && p.foe.alive && ok(p.foe) && this.regionOf(graph, boxes, p.foe) === own) return p.foe;
        }
        const keep = (t: Actor) => (t === from.cachedEnemy ? FOOT_KEEP : 1);
        let pick = best;
        let len = this.footLength(from, best, range, boxes) * keep(best);
        // the nearest of each other pack that could still be nearer on foot
        const near = new Map<number, { foe: Actor; d: number }>();
        const reach = range > 0 ? range : 0;
        const bound = len < Infinity ? (len / FOOT_KEEP + reach) ** 2 : Infinity;
        this.scanFoes(
            from,
            (t, t2) => {
                if (t2 > bound || t.unit === best.unit || t.unit.type.wall || !ok(t)) return;
                const had = near.get(t.unit.id);
                if (had && (had.d < t2 || (had.d === t2 && had.foe.index < t.index))) return;
                if (this.airborne(t) || own < 0 || this.regionOf(graph, boxes, t) !== own) return;
                near.set(t.unit.id, { foe: t, d: t2 });
            },
            () => bound,
        );
        const others = [...near.values()].sort((p, q) => p.d - q.d || p.foe.index - q.foe.index).slice(0, FOOT_PACKS);
        for (const o of others) {
            // (no way is shorter than the straight line)
            if ((Math.sqrt(o.d) - reach) * FOOT_KEEP >= len) break;
            const l = this.footLength(from, o.foe, range, boxes) * keep(o.foe);
            if (l < len) {
                len = l;
                pick = o.foe;
            }
        }
        if (picks.length >= PACK_PLANS_KEPT) picks.shift();
        picks.push({ x: from.x, z: from.z, foe: pick, step: this.stepIndex });
        return pick;
    }

    /**
     * No foe can be reached: the enemy wall to break — the one it is at already, else the first one
     * on its line to `foe` (the nearest) it can walk up to. Null: none (its own walls shut it in).
     */
    private wallToBreach(a: Actor, foe: Actor, view: WalkView): Actor | null {
        const team = actorTeam(a);
        const kept = a.breachWall;
        if (kept && kept.alive && !kept.gateOpen && actorTeam(kept) !== team && this.canWalkTo(a, kept, 0, view)) return kept;
        const pad = a.radius * 0.95;
        const crossed: { wall: Actor; t: number }[] = [];
        for (const r of view.boxes) {
            const w = r.owner;
            if (!w.unit.type.wall || w.gateOpen || actorTeam(w) === team) continue;
            const t = segmentEntry(a.x, a.z, foe.x - a.x, foe.z - a.z, r, pad);
            if (t !== null) crossed.push({ wall: w, t });
        }
        crossed.sort((p, q) => p.t - q.t || p.wall.index - q.wall.index);
        for (const c of crossed) if (this.canWalkTo(a, c.wall, 0, view)) return c.wall;
        return null;
    }

    /**
     * Shortest way over the walls' corners (Dijkstra): its first corner,
     * 'direct' when none is needed, null when walled in — and its length
     * (Infinity when walled in).
     */
    private planWallRoute(
        a: Actor,
        goalX: number,
        goalZ: number,
        pad: number,
    ): { next: RoutePoint | 'direct' | null; len: number } {
        const team = actorTeam(a);
        const huge = !!a.unit.type.gateHuge;
        const wades = this.wadeStepOf(a);
        const boxes = this.routeBoxesFor(team, huge, wades, this.walkOver(a));
        const graph = this.routeGraphFor(a);
        const nodes = graph.nodes;
        const m = nodes.length;
        // the start or the goal pressed into a wall (a crowd shove, a foe hugging
        // the far side): that wall doesn't block the stretch leaving / reaching it
        const startIn = boxes.filter((r) => insideBox(a.x, a.z, r, pad));
        const goalIn = boxes.filter((r) => insideBox(goalX, goalZ, r, pad));
        // nothing between: no corner is needed
        if (!segmentHitsWall(a.x, a.z, goalX, goalZ, boxes, pad, startIn)) {
            return { next: 'direct', len: hypot(goalX - a.x, goalZ - a.z) };
        }
        // the corners the goal is seen from
        const ends: { ways: Float64Array; d: number }[] = [];
        for (let i = 0; i < m; i++) {
            const n = nodes[i]!;
            if (segmentHitsWall(n.x, n.z, goalX, goalZ, boxes, pad, goalIn)) continue;
            ends.push({ ways: this.waysFrom(graph, boxes, i), d: hypot(goalX - n.x, goalZ - n.z) });
        }
        // the way over each first corner, the shortest first: the first one seen is it
        const starts: { i: number; len: number }[] = [];
        const ons = graph.links.size > 0 ? new Float64Array(m).fill(Infinity) : null;
        for (let i = 0; i < m; i++) {
            let on = Infinity;
            for (const e of ends) {
                const len = e.ways[i]! + e.d;
                if (len < on) on = len;
            }
            if (ons) ons[i] = on;
            if (on < Infinity) starts.push({ i, len: hypot(nodes[i]!.x - a.x, nodes[i]!.z - a.z) + on });
        }
        starts.sort((p, q) => p.len - q.len || p.i - q.i);
        for (const c of starts) {
            const n = nodes[c.i]!;
            if (!segmentHitsWall(a.x, a.z, n.x, n.z, boxes, pad, startIn)) {
                const link = graph.links.get(c.i);
                const over = link && ons && ons[c.i]! >= ons[link.to]! + crossingCost(link.cross) - 1e-6;
                return { next: over ? { x: n.x, z: n.z, climb: link.cross } : { x: n.x, z: n.z }, len: c.len };
            }
        }
        return { next: null, len: Infinity }; // walled in
    }

    /** the shortest ways from corner `from` to every corner (Dijkstra), kept with the graph */
    private waysFrom(graph: RouteGraph, boxes: readonly WallBox[], from: number): Float64Array {
        const kept = graph.ways[from];
        if (kept) return kept;
        const { nodes, seen, pad } = graph;
        const m = nodes.length;
        const dist = new Float64Array(m).fill(Infinity);
        const done = new Uint8Array(m);
        dist[from] = 0;
        for (;;) {
            let u = -1;
            for (let i = 0; i < m; i++) if (!done[i] && dist[i]! < Infinity && (u < 0 || dist[i]! < dist[u]!)) u = i;
            if (u < 0) break;
            done[u] = 1;
            const pu = nodes[u]!;
            for (let v = 0; v < m; v++) {
                if (done[v]) continue;
                const pv = nodes[v]!;
                const e = u * m + v;
                const nd = dist[u]! + (seen[e] === 3 ? crossingCost(graph.links.get(u)!.cross) : hypot(pv.x - pu.x, pv.z - pu.z));
                if (nd >= dist[v]!) continue;
                // corner to corner: asked once per graph, the same both ways
                if (seen[e] === 0) {
                    seen[e] = segmentHitsWall(pu.x, pu.z, pv.x, pv.z, boxes, pad, null) ? 2 : 1;
                    seen[v * m + u] = seen[e]!;
                }
                if (seen[e] === 2) continue;
                dist[v] = nd;
            }
        }
        graph.ways[from] = dist;
        return dist;
    }

    private pushApart(a: Actor, b: Actor): void {
        // a long vehicle pushes from the nearest point of its hull's spine (see hullSpinePoint)
        let ax = a.x;
        let az = a.z;
        let bx = b.x;
        let bz = b.z;
        // only between real units: structures keep their circles (the hull meets them in
        // pushHullOut), and pushHullOut's stand-in circle carries the tank's type but no facing
        const unitPair = !a.unit.type.structure && !b.unit.type.structure && a !== this.hullProbe && b !== this.hullProbe;
        const hullA = unitPair ? a.unit.type.vehicle?.hull : undefined;
        const hullB = unitPair ? b.unit.type.vehicle?.hull : undefined;
        if (hullA || hullB) {
            const pa = this.spineA;
            const pb = this.spineB;
            if (hullB) {
                this.hullSpinePoint(b, hullB, a.x, a.z, pb);
                bx = pb.x;
                bz = pb.z;
            }
            if (hullA) {
                this.hullSpinePoint(a, hullA, bx, bz, pa);
                ax = pa.x;
                az = pa.z;
                if (hullB) {
                    this.hullSpinePoint(b, hullB, ax, az, pb);
                    bx = pb.x;
                    bz = pb.z;
                }
            }
        }
        const dx = ax - bx;
        const dz = az - bz;
        const dist = hypot(dx, dz);
        const minD =
            a.unit.type.structure || b.unit.type.structure
                ? a.radius + b.radius
                : this.crowdRadius(a) + this.crowdRadius(b);
        if (dist >= minD || dist < 1e-6) return;
        const overlap = minD - dist;
        const nx = dx / dist;
        const nz = dz / dist;
        if (b.unit.type.structure) {
            a.x += nx * overlap;
            a.z += nz * overlap;
            return;
        }
        // Mass from true collision radius — inflate only the desired spacing.
        const massA = a.radius * a.radius;
        const massB = b.radius * b.radius;
        // one rooted by its own shots (UnitType.fireRoot) stands like a post: the other gives way —
        // as does a rolling tower docked at a wall (its crossing must stay where it was set up)
        const rootA = !!a.docked || (a.rootedUntil !== undefined && this.elapsed < a.rootedUntil);
        const rootB = !!b.docked || (b.rootedUntil !== undefined && this.elapsed < b.rootedUntil);
        const shareA = rootA !== rootB ? (rootA ? 0 : 1) : massB / (massA + massB);
        const pushAx = nx * overlap * shareA;
        const pushAz = nz * overlap * shareA;
        const pushBx = -nx * overlap * (1 - shareA);
        const pushBz = -nz * overlap * (1 - shareA);
        a.x += pushAx;
        a.z += pushAz;
        b.x += pushBx;
        b.z += pushBz;
        this.noteCrowdApproachOffset(a, b, pushAx, pushAz, pushBx, pushBz);
    }

    /** both mechs share a live attack target — remember the push as a lane offset */
    private noteCrowdApproachOffset(
        a: Actor,
        b: Actor,
        pushAx: number,
        pushAz: number,
        pushBx: number,
        pushBz: number,
    ): void {
        const target = a.cachedEnemy;
        if (!target || !target.alive || target !== b.cachedEnemy) return;
        this.refreshApproachOffset(a, pushAx, pushAz);
        this.refreshApproachOffset(b, pushBx, pushBz);
    }

    private refreshApproachOffset(a: Actor, pushX: number, pushZ: number): void {
        if (Math.abs(pushX) < 1e-6 && Math.abs(pushZ) < 1e-6) return;
        let ox = a.approachOx + pushX;
        let oz = a.approachOz + pushZ;
        const len = hypot(ox, oz);
        if (len > APPROACH_OFFSET_MAX) {
            ox = (ox / len) * APPROACH_OFFSET_MAX;
            oz = (oz / len) * APPROACH_OFFSET_MAX;
        }
        a.approachOx = ox;
        a.approachOz = oz;
        a.approachOffsetUntil = this.elapsed + APPROACH_OFFSET_HOLD;
    }

    /** seek point while approaching — target center plus any active crowd lane */
    private approachGoal(a: Actor, target: Actor): { x: number; z: number } {
        if (target.unit.type.wall) {
            // its nearest face — out of the stone on this unit's side (see steerToward)
            const p = this.aimAt(target, a.x, a.z);
            return { x: p.x, z: p.z };
        }
        // (an archer on a wall: a lane beside him may lie on the wall's other side)
        if (target.cover || a.cachedEnemy !== target || a.approachOffsetUntil <= this.elapsed) {
            a.approachOx = 0;
            a.approachOz = 0;
            a.approachOffsetUntil = 0;
            return { x: target.x, z: target.z };
        }
        return { x: target.x + a.approachOx, z: target.z + a.approachOz };
    }

    /**
     * leftover fraction of a step not yet simulated — the interpolation weight. At most one
     * step: a machine lagging behind (update's budget) shows the last step, it doesn't
     * extrapolate the meshes past it.
     */
    get alpha(): number {
        return Math.min(1, this.accumulator / BattleSim.STEP);
    }

    /**
     * Continuous sim clock for render-only FX (dragon flight, meteors, …).
     * {@link elapsed} jumps per step; this includes the in-progress fraction
     * so motion stays smooth at low {@link SIM_HZ}.
     */
    get renderElapsed(): number {
        return this.elapsed + Math.min(this.accumulator, BattleSim.STEP);
    }

    /**
     * Called once per RENDERED frame (not per step): places meshes at
     * positions interpolated between the last two sim steps, so low sim Hz
     * simulation renders smoothly at any display rate and any game speed.
     */
    syncMeshes(): void {
        const alpha = this.alpha;
        this.showLadders();
        // a rolling tower's bridge comes down
        for (const c of this.crossings) {
            if (c.host && c.mesh) c.mesh.rotation.x = -(Math.PI / 2) * (1 - Math.min(1, (this.elapsed - c.since) / 0.8) ** 2);
        }
        for (const a of this.actors) {
            // Structures stay snap-placed — except Fire Bolt rockets, which fly
            // like mechs and need the same xz lerp or they stutter at low SIM_HZ.
            if (!a.alive) continue;
            if (a.unit.type.structure && !a.unit.type.rocket) continue;
            a.rx = a.prevX + (a.x - a.prevX) * alpha;
            a.rz = a.prevZ + (a.z - a.prevZ) * alpha;
            a.mesh.position.x = a.rx - a.unit.world.x;
            a.mesh.position.z = a.rz - a.unit.world.z;
            if (a.unit.type.rocket) {
                a.mesh.position.y =
                    a.prevAltitude + (a.altitude - a.prevAltitude) * alpha;
            } else {
                a.mesh.rotation.y = lerpAngle(a.prevFacing, a.facing, alpha);
            }
            if (a.unit.type.vehicle || a.unit.type.flame) {
                const turret = lerpAngle(a.prevTurretYaw, a.turretYaw, alpha);
                setInstancedSkinTurret(a.mesh, deltaAngle(a.mesh.rotation.y, turret));
            }
            const pitchSpec = turretPitchOf(a.unit.type.modelId ?? a.unit.type.id);
            if (pitchSpec) this.pitchTurret(a, pitchSpec);
            // the load it carries (the catapult: one ball, or grapeshot once that talent is owned)
            const altTech = altLoadTechOf(a.unit.type.modelId ?? a.unit.type.id);
            if (altTech) {
                setInstancedSkinAlt(a.mesh, this.config.hasTech(a.unit.seat, a.unit.type.id, altTech));
                // …tinted in the bucket like the stone it will throw (burning, frost, acid)
                setInstancedSkinEmber(a.mesh, this.loadElementOf(a.unit));
            }
            // Free-flight also varies altitude every step — stash lerped Y so
            // animateActor / instance sync share the same smooth height.
            if (a.unit.type.freeFlight) {
                a.mesh.userData.renderAltitude =
                    a.prevAltitude + (a.altitude - a.prevAltitude) * alpha;
            }
        }
    }

    // --- spatial hash over mobile mechs (cell must cover the largest mech pair) ---

    private hashKey(x: number, z: number): number {
        const cx = Math.floor(x / HASH_CELL) + 2048;
        const cz = Math.floor(z / HASH_CELL) + 2048;
        return cx * 4096 + cz;
    }

    private rebuildHash(): void {
        this.hash.clear();
        for (const a of this.actors) {
            if (!a.alive || a.unit.type.structure || a.unit.marchIn) continue;
            const key = this.hashKey(a.x, a.z);
            const bucket = this.hash.get(key);
            if (bucket) bucket.push(a);
            else this.hash.set(key, [a]);
        }
    }

    /** attackable actors (mechs + structures) for targeting and projectile hits —
     *  marchIn actors are deliberately untargetable until they cross onto the board */
    private rebuildTargetHash(): void {
        this.targetHash.clear();
        if (this.boatReach.size > 0) this.boatReach.clear();
        this.targetHashMaxRadius = 0;
        this.garrisonExtras.length = 0;
        for (const a of this.actors) {
            if (a.alive && a.unit.type.extra && a.unit.type.garrison && !a.unit.type.wall && !a.unit.marchIn) this.garrisonExtras.push(a);
            if (!a.alive || a.unit.type.extra || a.unit.marchIn) continue;
            if (a.radius > this.targetHashMaxRadius) this.targetHashMaxRadius = a.radius;
            const key = this.hashKey(a.x, a.z);
            const bucket = this.targetHash.get(key);
            if (bucket) bucket.push(a);
            else this.targetHash.set(key, [a]);
        }
    }

    private rebuildStructureList(): void {
        this.structures.length = 0;
        this.crawlRoofs.clear();
        this.wallBoxes.length = 0;
        this.routeBoxes.length = 0;
        this.gates = false;
        // a gate opening or shutting changes who walks where: plan the ways again (below)
        const gatesChanged = this.updateGates();
        if (this.crossings.length > 0) {
            const standing = this.crossings.filter((c) => c.wall.alive && !c.wall.gateOpen && (!c.host || (c.host.alive && actorTeam(c.host) === c.team)));
            if (standing.length !== this.crossings.length) {
                for (const c of this.crossings) {
                    if (standing.includes(c)) continue;
                    if (c.host) c.host.docked = undefined;
                    c.mesh?.removeFromParent();
                }
                this.crossings = standing;
                this.crossingsChanged();
            }
        }
        for (const a of this.actors) {
            // board extras take no space — except a wall, which is all about space, and a tower
            // with posts (UnitType.garrison: its bulk, its parapet)
            if (!a.alive || !a.unit.type.structure || (a.unit.type.extra && !a.unit.type.wall && !a.unit.type.garrison)) continue;
            this.structures.push(a);
            const wall = a.unit.type.wall;
            if (wall) {
                const { hx, hz } = this.wallHalfExtents(a, wall);
                // a fixed height from the data, never the measured model: see wall.height
                const top = (wall.crown ?? WALL_CROWN) * wall.height * a.unit.visualHeightScale();
                const box = { owner: a, x0: a.x - hx, x1: a.x + hx, z0: a.z - hz, z1: a.z + hz, top };
                this.wallBoxes.push(box);
                if (wall.gate) this.gates = true;
                // walking round it: the stone plus its walkway behind (wall.walkBack)
                this.routeBoxes.push(this.wallMoveBox(a, wall, { owner: a, x0: 0, x1: 0, z0: 0, z1: 0, top }));
            } else if (a.altitude === 0 && a.radius > 0) {
                const r = a.radius;
                this.routeBoxes.push({ owner: a, x0: a.x - r, x1: a.x + r, z0: a.z - r, z1: a.z + r, top: 0 });
            }
        }
        for (const r of this.water?.rects ?? []) this.routeBoxes.push({ owner: WATER_OWNERS[r.deep]!, x0: r.x0, x1: r.x1, z0: r.z0, z1: r.z1, top: 0 });
        // a wall or building fell (or one stands elsewhere): the way-round graphs are stale
        const sig = this.routeSig;
        if (gatesChanged) {
            // and who sees and shoots through it: the cached sight lines are stale
            this.losCache.clear();
            this.routeGraphs.clear();
            this.routeEpoch++;
            // shut: a way through may be blocked now; open: a shorter one may be there — all plan again
            this.routeChanges.push({ epoch: this.routeEpoch, removed: [], all: true });
            if (this.routeChanges.length > ROUTE_CHANGES_KEPT) this.routeChanges.shift();
        }
        let changed = sig.length !== this.routeBoxes.length * 4;
        // the per-side lists (routeBoxesFor) hold this step's boxes: kept only while nothing they
        // filter by can have changed — the same rectangles of the same owners, and no gate (whose
        // open/shut, and the stone's lift, change from step to step)
        let sameOwners = this.routeSigOwners.length === this.routeBoxes.length;
        for (let i = 0; sameOwners && i < this.routeBoxes.length; i++) sameOwners = this.routeSigOwners[i] === this.routeBoxes[i]!.owner;
        if (!changed) {
            let k = 0;
            for (const r of this.routeBoxes) {
                if (sig[k] !== r.x0 || sig[k + 1] !== r.x1 || sig[k + 2] !== r.z0 || sig[k + 3] !== r.z1) {
                    changed = true;
                    break;
                }
                k += 4;
            }
        }
        if (changed) {
            // what changed: boxes gone (a fall — only units whose way it touched need a new one)
            // or boxes new / moved (anyone's way may be blocked now: all plan again)
            const key = (x0: number, x1: number, z0: number, z1: number) => `${x0},${x1},${z0},${z1}`;
            const now = new Set(this.routeBoxes.map((r) => key(r.x0, r.x1, r.z0, r.z1)));
            const before = new Set<string>();
            const removed: { x0: number; x1: number; z0: number; z1: number }[] = [];
            for (let k = 0; k + 3 < sig.length; k += 4) {
                const kk = key(sig[k]!, sig[k + 1]!, sig[k + 2]!, sig[k + 3]!);
                before.add(kk);
                if (!now.has(kk)) removed.push({ x0: sig[k]!, x1: sig[k + 1]!, z0: sig[k + 2]!, z1: sig[k + 3]! });
            }
            let added = false;
            for (const kk of now) if (!before.has(kk)) added = true;
            sig.length = this.routeBoxes.length * 4;
            let k = 0;
            for (const r of this.routeBoxes) {
                sig[k] = r.x0;
                sig[k + 1] = r.x1;
                sig[k + 2] = r.z0;
                sig[k + 3] = r.z1;
                k += 4;
            }
            this.routeGraphs.clear();
            this.routeEpoch++;
            this.routeChanges.push({ epoch: this.routeEpoch, removed, all: added });
            if (this.routeChanges.length > ROUTE_CHANGES_KEPT) this.routeChanges.shift();
        }
        if (changed || !sameOwners || gatesChanged || this.gates || this.sideRouteBoxes.size === 0) {
            this.sideRouteBoxes.clear();
            this.sideRouteBounds.clear();
            this.routeSigOwners.length = 0;
            for (const b of this.routeBoxes) this.routeSigOwners.push(b.owner);
        }
        // (else the kept lists hold last step's box objects: the same rectangles, owners and tops)
    }

    /** mobile mechs in the 3x3 cells around an actor.
     *  Buckets are filled in canonical actor-index order; cells are visited in
     *  a fixed (ix,iz) order — deterministic without a per-call sort. */
    private nearby(a: Actor): Actor[] {
        const cx = Math.floor(a.x / HASH_CELL);
        const cz = Math.floor(a.z / HASH_CELL);
        const result = this.nearbyScratch;
        result.length = 0;
        for (let ix = -1; ix <= 1; ix++) {
            for (let iz = -1; iz <= 1; iz++) {
                const bucket = this.hash.get((cx + ix + 2048) * 4096 + (cz + iz + 2048));
                if (bucket) result.push(...bucket);
            }
        }
        return result;
    }

    /**
     * Actors whose cells overlap the xz AABB of a flight segment (plus pad).
     * Sorted by canonical index so hit-ties match a full-array scan.
     */
    /** the first own-side building hit volume this step's flight segment enters (not the shooter's host) */
    /** the living actor of this pack nearest (x, z) — for the fire-coverage overlay */
    actorNear(unit: Unit, x: number, z: number): Actor | null {
        let best: Actor | null = null;
        let bestD = Infinity;
        for (const a of this.actors) {
            if (a.unit !== unit || !a.alive) continue;
            const d = hypot(a.x - x, a.z - z);
            if (d < bestD) {
                bestD = d;
                best = a;
            }
        }
        return best;
    }

    /**
     * A sim built only to ask {@link shotCovers} (the board's buildings and
     * walls, one shooter, no battle): lay out its walls and buildings first.
     */
    prepareProbe(): void {
        this.rebuildStructureList();
    }

    /**
     * The way-preview (deployment overlay, on a probe sim — it may leave the actors' target
     * caches set): each way `unit`'s members would walk when the battle starts — the target as
     * closestEnemy picks it, the way corner by corner round the walls as wallWaypoint plans it
     * (straight for flyers and when nothing is between), from the middle of the members taking
     * it. A pack splitting (onto several foes, or round a wall both ways) gives several ways.
     * `targetId`: the foe's unit id.
     */
    previewRoutes(unit: Unit): { targetId: number; points: { x: number; z: number }[] }[] {
        // what a step lays out first: who stands where, the walls and buildings
        this.rebuildHash();
        this.rebuildTargetHash();
        this.rebuildStructureList();
        // every member plans its own (one half of a pack may go round a wall's one end, the other
        // through a gate at the other); members going the same way share it, drawn from their middle
        const ways = new Map<string, { targetId: number; corners: { x: number; z: number }[]; goal: { x: number; z: number }; sx: number; sz: number; n: number }>();
        for (const a of this.actors) {
            if (a.unit !== unit || !a.alive) continue;
            const target = this.closestEnemy(a);
            if (!target) continue;
            // a shooter with it in reach from where it stands walks nowhere: its shot is shown (previewAims)
            if (rangedWeapon(a.unit.type) && this.inReachOf(a, target, this.statsOf(a).range) && this.attackLineOpen(a, target)) continue;
            const goal = this.aimAt(target, a.x, a.z);
            const corners = this.walksRoundWalls(a) ? this.previewWallPath(a, goal.x, goal.z) : [];
            const key = `${target.unit.id}:` + corners.map((c) => `${Math.round(c.x)},${Math.round(c.z)}`).join(';');
            const way = ways.get(key);
            if (way) {
                way.sx += a.x;
                way.sz += a.z;
                way.n++;
            } else ways.set(key, { targetId: target.unit.id, corners, goal, sx: a.x, sz: a.z, n: 1 });
        }
        return [...ways.values()].map((w) => ({
            targetId: w.targetId,
            points: [{ x: w.sx / w.n, z: w.sz / w.n }, ...w.corners, { x: w.goal.x, z: w.goal.z }],
        }));
    }

    /**
     * The aim-preview (deployment overlay, on a probe sim after previewRoutes): what `unit`'s
     * shooters fire at from where they stand when the battle starts. Only foes in reach from the
     * start: a shooter that walks first shows its way instead. Members aiming at the same foe
     * share it, drawn from their middle; `at` is where the shot lands (a wall: the point it aims at).
     */
    previewAims(unit: Unit): { from: { x: number; z: number }; at: { x: number; z: number; y: number } }[] {
        const out = new Map<Actor, { sx: number; sz: number; n: number; at: { x: number; z: number; y: number } }>();
        for (const a of this.actors) {
            if (a.unit !== unit || !a.alive || !rangedWeapon(a.unit.type)) continue;
            a.cachedEnemy = null;
            const t = this.closestEnemy(a);
            if (!t || !this.inReachOf(a, t, this.statsOf(a).range) || !this.attackLineOpen(a, t)) continue;
            const o = out.get(t);
            if (o) {
                o.sx += a.x;
                o.sz += a.z;
                o.n++;
                continue;
            }
            const p = this.aimAt(t, a.x, a.z, true);
            const wall = t.unit.type.wall;
            const y = wall ? (wall.crown ?? WALL_CROWN) * wall.height * t.unit.visualHeightScale() * 0.6 : t.altitude + 1;
            out.set(t, { sx: a.x, sz: a.z, n: 1, at: { x: p.x, z: p.z, y } });
        }
        return [...out.values()].map((o) => ({ from: { x: o.sx / o.n, z: o.sz / o.n }, at: o.at }));
    }

    /** the corners of the shortest way round the walls to the goal (none: straight; see planWallRoute) */
    private previewWallPath(a: Actor, goalX: number, goalZ: number): { x: number; z: number }[] {
        const pad = a.radius * 0.95;
        const first = this.planWallRoute(a, goalX, goalZ, pad).next;
        if (first === null || first === 'direct') return [];
        const boxes = this.routeBoxesFor(actorTeam(a), !!a.unit.type.gateHuge, this.wadeStepOf(a), this.walkOver(a));
        const graph = this.routeGraphFor(a);
        const nodes = graph.nodes;
        const m = nodes.length;
        const goalIn = boxes.filter((r) => insideBox(goalX, goalZ, r, pad));
        // each corner's way on to the goal (as planWallRoute weighs them)
        const on = new Float64Array(m).fill(Infinity);
        for (let i = 0; i < m; i++) {
            const n = nodes[i]!;
            if (segmentHitsWall(n.x, n.z, goalX, goalZ, boxes, pad, goalIn)) continue;
            const ways = this.waysFrom(graph, boxes, i);
            const d = hypot(goalX - n.x, goalZ - n.z);
            for (let j = 0; j < m; j++) if (ways[j]! + d < on[j]!) on[j] = ways[j]! + d;
        }
        let cur = nodes.findIndex((n) => n.x === first.x && n.z === first.z);
        if (cur < 0) return [{ x: first.x, z: first.z }];
        const path = [{ x: first.x, z: first.z }];
        const visited = new Set([cur]);
        // corner after corner: the next one on the shortest way, till the goal is in sight
        for (let k = 0; k < 24; k++) {
            const c = nodes[cur]!;
            if (!segmentHitsWall(c.x, c.z, goalX, goalZ, boxes, pad, goalIn)) break;
            let best = -1;
            let bestLen = Infinity;
            for (let j = 0; j < m; j++) {
                if (visited.has(j) || on[j] === Infinity) continue;
                const n = nodes[j]!;
                const len = hypot(n.x - c.x, n.z - c.z) + on[j]!;
                if (len >= bestLen) continue;
                const link = graph.links.get(cur);
                if (!(link && link.to === j) && segmentHitsWall(c.x, c.z, n.x, n.z, boxes, pad, null)) continue;
                best = j;
                bestLen = len;
            }
            if (best < 0) break;
            visited.add(best);
            cur = best;
            path.push({ x: nodes[best]!.x, z: nodes[best]!.z });
        }
        return path;
    }

    /**
     * Fire coverage, for the overlay (no side effects): whether this unit's
     * shot — any of its arcs — reaches a ground target standing at (x, z):
     * within its reach and field of fire, over the board relief, the
     * buildings and the walls. The very tests it fires by (planShot,
     * shotClears), so the overlay shows exactly where it can hit.
     */
    shotCovers(a: Actor, x: number, z: number): boolean {
        const speed = a.unit.type.projectileSpeed;
        if (!speed) return false;
        const probe = {
            ...a,
            x,
            z,
            mvX: 0,
            mvZ: 0,
            altitude: 0,
            prevAltitude: 0,
            radius: COVER_PROBE_RADIUS,
            index: -1,
        } as Actor;
        const stats = this.statsOf(a);
        const reach = this.reachOf(a, probe, stats.range);
        const dist = hypot(x - a.x, z - a.z);
        if (dist > reach) return false;
        // its dead zone (minRange, surface to surface — as it fires): nothing there to hit
        if (stats.minRange > 0 && dist < stats.minRange + a.radius + probe.radius) return false;
        if (!this.inFieldOfFire(a, probe)) return false;
        // turned to face it, as it would to fire there: a fire-cone shooter (catapult, ballista)
        // throws straight ahead, so its facing now would send every probe the same way
        const turned = { ...a, facing: detAtan2(-(x - a.x), -(z - a.z)) } as Actor;
        for (let level = 1; level <= CLASSIC_LOFT_TIME.length; level++) {
            const plan = this.planShot(turned, probe, speed, 0, level, false);
            if (!plan) break;
            if (this.shotClears(plan, turned, probe)) return true;
        }
        return false;
    }

    /**
     * Whether a point is inside a wall, below its crown — where a shot stops.
     * `skipWallId`: the wall the shooter stands on (he shoots over his own).
     */
    private insideWallStone(
        x: number,
        y: number,
        z: number,
        skipWallId: number | null,
        targetWall: Actor | null = null,
        boxes: readonly WallBox[] = this.wallBoxes,
    ): boolean {
        for (const r of boxes) {
            if (r.owner.unit.id === skipWallId || r.owner === targetWall || r.owner.gateOpen) continue;
            if (!insideBox(x, z, r, 0)) continue;
            if (y < simGroundHeightAt(x, z) + r.top) return true;
        }
        return false;
    }

    /**
     * The first wall a flight segment runs into below its crown — either
     * side's (B: your own walls are in your way too; lobs pass over), except
     * the wall the shooter is posted on.
     */
    private wallOnSegment(p: Projectile, sx: number, sy: number, sz: number): { building: Actor; t: number } | null {
        let best: { building: Actor; t: number } | null = null;
        for (const r of this.wallBoxes) {
            // an open gate is a gap: shots fly through it, both ways
            if (r.owner.unit.id === p.source.hostUnitId || r.owner.gateOpen) continue;
            const span = segmentSpan(p.x, p.z, sx, sz, r);
            if (!span) continue;
            const [t0, t1] = span;
            // how far below the crown the shot is where it enters and leaves (the crown follows the ground)
            const under0 = simGroundHeightAt(p.x + sx * t0, p.z + sz * t0) + r.top - (p.y + sy * t0);
            const under1 = simGroundHeightAt(p.x + sx * t1, p.z + sz * t1) + r.top - (p.y + sy * t1);
            let t: number;
            if (under0 > 0) t = t0;
            else if (under1 > 0) t = t0 + ((t1 - t0) * -under0) / (under1 - under0); // dips in over the top
            else continue;
            if (!best || t < best.t) best = { building: r.owner, t };
        }
        // a neighbour's stone at the wall shot at: the hit is that wall's
        const aim = p.aimWall;
        if (best && aim && best.building !== aim && aim.alive && this.nearWallStone(aim, p.x + sx * best.t, p.z + sz * best.t)) {
            best = { building: aim, t: best.t };
        }
        return best;
    }

    /**
     * A direct hit on `wall` at (x, z) — a shot, a strike, a beam: it lands on
     * every wall of that side whose stone is there too, so pieces stacked over
     * each other take it all and a stack is no tougher than one wall (blasts
     * and spells already reach each on its own). `base` is before each wall's
     * own damage taken.
     */
    private hitWallsAt(source: Unit, wall: Actor, base: number, x: number, z: number, knockDir: { x: number; z: number }): void {
        this.hitSeq++;
        const team = actorTeam(wall);
        const struck = base * this.damageTakenMult(wall);
        if (struck > 0) this.applyDamage(source, wall, struck, knockDir, 'direct');
        for (const r of this.wallBoxes) {
            const w = r.owner;
            if (w === wall || !w.alive || actorTeam(w) !== team || !insideBox(x, z, r, WALL_STACK_PAD)) continue;
            const dealt = base * this.damageTakenMult(w);
            if (dealt > 0) this.applyDamage(source, w, dealt, knockDir, 'direct');
        }
    }

    /** whether (x, z) is at `wall`'s stone, within {@link WALL_AIM_PAD} */
    private nearWallStone(wall: Actor, x: number, z: number): boolean {
        for (const r of this.wallBoxes) if (r.owner === wall) return insideBox(x, z, r, WALL_AIM_PAD);
        return false;
    }

    /** never chosen as a target (UnitType.notAcquired, or posted on a building) */
    private unaimable(a: Actor): boolean {
        return !!a.unit.type.notAcquired;
    }

    /** a flyer — not a wall archer, who stands high on stone but is a ground target */
    private airborne(a: Actor): boolean {
        return a.altitude > 0 && !a.cover;
    }

    /**
     * How much of a blow reaches a unit the wall covers (1 for everyone else):
     * blasts are mostly caught by the stone, and so is melee from the wall's
     * front side — only from behind (his side) does it land in full.
     */
    private coverMult(target: Actor, kind: 'splash' | 'melee', fromX = 0, fromZ = 0): number {
        const cover = target.cover;
        if (!cover) return 1;
        if (kind === 'splash') return cover.splash;
        // (no melee reaches him from a wall's front: wallBlocksMelee)
        void fromX;
        void fromZ;
        return 1;
    }

    /**
     * How much of a straight hit — an arrow, a bolt, a beam — travelling (dx, dy, dz) reaches a
     * unit behind battlements (1 for everyone else): `cover.shot` from a wall's front or from
     * outside a building; in full from behind a wall, from a flyer, or steeper than `cover.steep`
     * degrees from above (over the crown).
     */
    private shotCover(target: Actor, dx: number, dy: number, dz: number, fromAir: boolean): number {
        const cover = target.cover;
        if (!cover || cover.shot >= 1 || fromAir) return 1;
        const rad = (cover.steep * Math.PI) / 180;
        if (-dy * detCos(rad) > hypot(dx, dz) * detSin(rad)) return 1;
        if (!target.perched && !this.onWallFront(target, target.x - dx, target.z - dz)) return 1;
        return cover.shot;
    }

    /** whether (x, z) is on the far side of the wall a covered unit stands on (its front, toward the enemy) */
    private onWallFront(target: Actor, x: number, z: number): boolean {
        const host = this.wallBoxes.find((r) => r.owner.unit.id === target.unit.hostUnitId);
        if (!host) return false;
        // across the wall: z for a wall lying along x, x for a turned one
        const side = (px: number, pz: number) => (host.owner.unit.rotated ? px - host.owner.x : pz - host.owner.z);
        return side(x, z) * side(target.x, target.z) <= 0;
    }

    /**
     * Melee that can't reach a wall archer: from the wall's front side the stone is in the way,
     * whatever the weapon — everyone walks round to his side.
     */
    private wallBlocksMelee(a: Actor, target: Actor): boolean {
        const cover = target.cover;
        // (a wall crawler comes up the stone at him)
        if (!cover || rangedWeapon(a.unit.type) || a.unit.type.wallCrawler) return false;
        return this.onWallFront(target, a.x, a.z);
    }

    /**
     * A building's parapet (UnitType.garrison.crown) in world units: its middle, radius and
     * the top's height — growing with its level as the model does. Null without one.
     */
    private crownOf(b: Actor): { r: number; top: number } | null {
        const crown = b.unit.type.garrison?.crown;
        if (!crown || !b.alive) return null;
        const h = getUnitVisualHeight(b.unit.type.modelId ?? b.unit.type.id) * b.unit.visualMeshScale();
        return { r: crown.radius * h, top: b.footY + crown.top * h };
    }

    /** the parapet a point lies in, below its top — not the shooter's own (he shoots over it), not the one shot at */
    private crownAt(x: number, y: number, z: number, a: Actor, target: Actor, list: readonly Actor[] = this.structures): Actor | null {
        for (const b of list) {
            if (b === target || b.unit.id === a.unit.hostUnitId) continue;
            const c = this.crownOf(b);
            if (!c || y >= c.top) continue;
            const dx = x - b.x;
            const dz = z - b.z;
            if (dx * dx + dz * dz < c.r * c.r) return b;
        }
        return null;
    }

    /**
     * The first parapet a flight segment runs into below its top (see crownOf): either side's,
     * not the one the shooter stands on, nor the building it was fired at (that hit is its own).
     */
    private crownOnSegment(p: Projectile, sx: number, sy: number, sz: number): { building: Actor; t: number } | null {
        let best: { building: Actor; t: number } | null = null;
        for (const b of this.structures) {
            if (b.unit.id === p.source.hostUnitId || (p.target && b === p.target)) continue;
            const c = this.crownOf(b);
            if (!c) continue;
            // the segment against the upright cylinder, in xz
            const ox = p.x - b.x;
            const oz = p.z - b.z;
            const qa = sx * sx + sz * sz;
            const qc = ox * ox + oz * oz - c.r * c.r;
            let t0: number;
            let t1: number;
            if (qa < 1e-12) {
                if (qc > 0) continue;
                t0 = 0;
                t1 = 1;
            } else {
                const qb = 2 * (ox * sx + oz * sz);
                const disc = qb * qb - 4 * qa * qc;
                if (disc < 0) continue;
                const root = Math.sqrt(disc);
                t0 = Math.max(0, (-qb - root) / (2 * qa));
                t1 = Math.min(1, (-qb + root) / (2 * qa));
                if (t0 > t1) continue;
            }
            // below the top where it enters, or dipping under it before it leaves
            const y0 = p.y + sy * t0 - c.top;
            const y1 = p.y + sy * t1 - c.top;
            let t: number;
            if (y0 < 0) t = t0;
            else if (y1 < 0) t = t0 + ((t1 - t0) * y0) / (y0 - y1);
            else continue;
            if (!best || t < best.t) best = { building: b, t };
        }
        return best;
    }

    private ownBuildingOnSegment(
        p: Projectile,
        sx: number,
        sy: number,
        sz: number,
        segLen2: number,
    ): { building: Actor; t: number } | null {
        let best: { building: Actor; t: number } | null = null;
        for (const b of this.structures) {
            if (actorTeam(b) !== p.team || b.unit === p.source || b.unit.id === p.source.hostUnitId) continue;
            const type = b.unit.type;
            const bx = b.x - p.x;
            const bz = b.z - p.z;
            for (const c of type.colliders) {
                const cy = b.footY + c.y * type.meshScale;
                const cr = c.r * type.meshScale + PROJECTILE_RADIUS;
                let t = (bx * sx + (cy - p.y) * sy + bz * sz) / segLen2;
                t = Math.max(0, Math.min(1, t));
                const qx = p.x + sx * t - b.x;
                const qy = p.y + sy * t - cy;
                const qz = p.z + sz * t - b.z;
                if (qx * qx + qy * qy + qz * qz <= cr * cr && (!best || t < best.t)) best = { building: b, t };
            }
        }
        return best;
    }

    private actorsNearSegment(
        x0: number,
        z0: number,
        x1: number,
        z1: number,
        pad: number,
        team: BattleTeam,
    ): Actor[] {
        const result = this.segmentScratch;
        result.length = 0;
        const minX = Math.min(x0, x1) - pad;
        const maxX = Math.max(x0, x1) + pad;
        const minZ = Math.min(z0, z1) - pad;
        const maxZ = Math.max(z0, z1) + pad;
        const cx0 = Math.floor(minX / HASH_CELL);
        const cx1 = Math.floor(maxX / HASH_CELL);
        const cz0 = Math.floor(minZ / HASH_CELL);
        const cz1 = Math.floor(maxZ / HASH_CELL);
        for (let cx = cx0; cx <= cx1; cx++) {
            for (let cz = cz0; cz <= cz1; cz++) {
                const bucket = this.targetHash.get((cx + 2048) * 4096 + (cz + 2048));
                if (!bucket) continue;
                for (const a of bucket) {
                    if (!a.alive || actorTeam(a) === team) continue;
                    result.push(a);
                }
            }
        }
        result.sort((p, q) => p.index - q.index);
        return result;
    }

    /**
     * Structures and golden-aura mechs cannot be converted — the ray chews
     * their HP instead (same DPS stack as shield absorb / convert progress).
     */
    /**
     * A lightning volley ({@link UnitType.lightning}): bolts at `target` and the nearest other foes
     * in reach and sight, up to the volley's count; with a jump talent each leaps on once. A ward
     * dome in the way takes the bolt instead. Instant — the render draws them from the events.
     */
    private fireLightning(a: Actor, target: Actor, stats: ResolvedStats, attackMult: number): void {
        let count = a.unit.type.lightning!.targets;
        let jump: { range: number; damageMult: number } | undefined;
        let drain: { currentHpFraction: number; damageMult: number } | undefined;
        for (const tech of this.techProfiles(a)) {
            const l = tech.lightning;
            if (!l) continue;
            count += l.extraTargets ?? 0;
            if (l.jump) jump = l.jump;
            if (l.drain) drain = l.drain;
        }
        const native = this.nativeTargets(a);
        const struck: Actor[] = [target];
        while (struck.length < count) {
            const next = this.closestBeamTarget(a, native, stats, struck);
            if (!next) break;
            struck.push(next);
        }
        // bolts to spare: is another foe standing just past its reach? Then it walks on (see the stand-and-fire)
        a.lightningPress = false;
        if (struck.length < count) {
            for (const b of this.actors) {
                if (!b.alive || struck.includes(b) || !this.foeFor(a, b, native)) continue;
                const gap = hypot(b.x - a.x, b.z - a.z) - a.radius - b.radius;
                if (gap <= stats.range + LIGHTNING_PRESS_BEYOND) {
                    a.lightningPress = true;
                    break;
                }
            }
        }
        this.hitSeq++;
        const from = this.convertRayOrigin(a);
        const team = actorTeam(a);
        const hit = new Set<Actor>(struck);
        // Frost Bolt (TechDef.frost): the bolts are ice — a struck unit freezes, and the ground
        // under where it struck (a flyer's shadow too) frosts over
        const frost = this.frostProfileOf(a.unit);
        const frostMark = frost ? ({ frost: true } as const) : {};
        const bolt = (t: Actor, fx: number, fy: number, fz: number, mult: number, leap: boolean): { x: number; y: number; z: number } | null => {
            const aim = this.beamAim(a, t);
            const sx = aim.x - fx;
            const sy = aim.y - fy;
            const sz = aim.z - fz;
            const block = this.enemyShieldHitOnSegment(fx, fy, fz, sx, sy, sz, team);
            const base = this.hitDamage(a, t, stats.damage, attackMult) * mult;
            if (block) {
                this.hurtDome(block.shield, base);
                this.emitWardImpact(block.shield, block.x, block.y, block.z);
                this.events.push({ kind: 'lightningBolt', caster: a.index, leap, ...frostMark, x0: fx, y0: fy, z0: fz, x1: block.x, y1: block.y, z1: block.z });
                return null;
            }
            this.events.push({ kind: 'lightningBolt', caster: a.index, leap, ...frostMark, x0: fx, y0: fy, z0: fz, x1: aim.x, y1: aim.y, z1: aim.z });
            if (frost?.ground) this.frostGroundAt(aim.x, aim.z, frost.ground.radius, frost.ground.seconds);
            if (t.unit.type.wall) {
                this.hitWallsAt(a.unit, t, base * (drain ? drain.damageMult : 1), aim.x, aim.z, { x: sx, z: sz });
                return aim;
            }
            let dmg = base;
            if (drain) {
                dmg = base * drain.damageMult;
                if (!t.unit.type.structure) dmg += Math.max(0, t.hp) * drain.currentHpFraction;
            }
            dmg *= this.damageTakenMult(t) * this.shotCover(t, sx, sy, sz, this.airborne(a));
            if (dmg > 0) this.applyDamage(a.unit, t, dmg, { x: sx, z: sz }, 'direct');
            if (frost) this.applyFrost(t, frost);
            return aim;
        };
        for (const t of struck) {
            if (!t.alive) continue;
            const at = bolt(t, from.x, from.y, from.z, 1, false);
            if (!at || !jump) continue;
            // leap on: the nearest other foe around the one it struck (each only once a volley)
            let best: Actor | null = null;
            let bestD = jump.range * jump.range;
            for (const b of this.actors) {
                if (!b.alive || hit.has(b) || !this.foeFor(a, b, native)) continue;
                const dx = b.x - t.x;
                const dz = b.z - t.z;
                const dd = dx * dx + dz * dz;
                if (dd < bestD || (dd === bestD && best !== null && b.index < best.index)) {
                    bestD = dd;
                    best = b;
                }
            }
            if (best) {
                hit.add(best);
                bolt(best, at.x, at.y, at.z, jump.damageMult, true);
            }
        }
    }

    private convertRayDealsDamage(target: Actor): boolean {
        return !!target.unit.type.structure || this.isGolden(target);
    }

    /**
     * Wizard convert ray: progress fills at the caster's effective attack
     * (same stack as orb damage — resolved damage × level × tower attack debuff
     * × levelScale × vsLayer × convert intensityMult).
     * Enemy ward domes absorb the beam (damage the shield; no convert through).
     * Buildings and golden-aura units take the same continuous HP damage.
     * Mass Binding can lock multiple sticky channels at once.
     */
    private stepConversionRays(dt: number): void {
        // clear stale convertBy / beam tips (channelers re-assert each step)
        for (const a of this.actors) {
            a.convertBy = null;
            a.convertRayActive = false;
        }

        const d = this.config.towers.debuffPerLostTower;
        for (const caster of this.actors) {
            const ray = caster.unit.type.convertRay;
            if (!ray || !caster.alive || caster.unit.type.structure) continue;
            if (this.isSpawning(caster) || caster.unit.marchIn) continue;
            if (this.isFrozen(caster)) {
                caster.convertTargets.length = 0;
                caster.convertTarget = null;
                continue;
            }
            // a ray's tick this step: one hit
            this.hitSeq++;

            if (caster.convertCooldown > 0) {
                caster.convertCooldown = Math.max(0, caster.convertCooldown - dt);
                caster.convertTargets.length = 0;
                caster.convertTarget = null;
                continue;
            }

            const tuning = this.convertTuning(caster);
            const team = actorTeam(caster);
            const native = this.nativeTargets(caster);
            const stats = this.statsOf(caster);

            // validate sticky channels: still a foe, in reach, nothing (hill, building, wall) between
            {
                const kept: Actor[] = [];
                for (const target of caster.convertTargets) {
                    if (!this.beamHolds(caster, target, native, stats)) continue;
                    kept.push(target);
                }
                caster.convertTargets = kept;
            }

            // fill up to maxTargets with closest unused foes
            while (caster.convertTargets.length < tuning.maxTargets) {
                const next = this.closestBeamTarget(caster, native, stats, caster.convertTargets);
                if (!next) break;
                caster.convertTargets.push(next);
            }

            caster.convertTarget = caster.convertTargets[0] ?? null;
            if (caster.convertTargets.length === 0) continue;

            const from = this.convertRayOrigin(caster);
            let tipSet = false;
            let tipBlocked = false;
            let anyActive = false;

            // snapshot — convertActor may splice the list mid-loop
            const channelList = caster.convertTargets.slice();
            for (const target of channelList) {
                if (!caster.convertTargets.includes(target)) continue;

                const intensity =
                    this.hitDamage(caster, target, stats.damage, d.attackMult) * tuning.intensityMult;

                const aim = this.beamAim(caster, target);
                const toY = aim.y;
                const sx = aim.x - from.x;
                const sy = toY - from.y;
                const sz = aim.z - from.z;
                const block = this.enemyShieldHitOnSegment(from.x, from.y, from.z, sx, sy, sz, team);

                anyActive = true;
                if (block) {
                    if (!tipSet) {
                        caster.convertRayTipX = block.x;
                        caster.convertRayTipY = block.y;
                        caster.convertRayTipZ = block.z;
                        tipSet = true;
                        tipBlocked = true;
                    }
                    this.hurtDome(block.shield, intensity * dt);
                    this.emitWardImpact(block.shield, block.x, block.y, block.z);
                    continue;
                }

                // prefer tip on first unblocked channel (overwrite a blocked primary tip)
                if (!tipSet || tipBlocked) {
                    caster.convertRayTipX = aim.x;
                    caster.convertRayTipY = toY;
                    caster.convertRayTipZ = aim.z;
                    tipSet = true;
                    tipBlocked = false;
                }

                if (this.convertRayDealsDamage(target)) {
                    if (target.convertProgress > 0) target.convertProgress = 0;
                    if (target.unit.type.wall) {
                        this.hitWallsAt(caster.unit, target, intensity * dt, aim.x, aim.z, { x: sx, z: sz });
                        continue;
                    }
                    const dealt = intensity * dt * this.damageTakenMult(target) * this.shotCover(target, sx, sy, sz, this.airborne(caster));
                    if (dealt > 0) {
                        this.applyDamage(caster.unit, target, dealt, { x: sx, z: sz }, 'direct');
                    }
                    continue;
                }

                target.convertBy = caster;
                target.convertProgress += intensity * dt;
                target.hurtTimer = Math.max(target.hurtTimer, 0.4);

                if (target.convertProgress + 1e-9 >= target.hp) {
                    this.convertActor(caster, target);
                }
            }

            if (anyActive) caster.convertRayActive = true;
            caster.convertTarget = caster.convertTargets[0] ?? null;
            // after the loop: a conversion may have dropped a channel
            caster.beamAims.length = 0;
            for (const t of caster.convertTargets) {
                const p = this.beamAim(caster, t);
                caster.beamAims.push(p.x, p.y, p.z);
            }
        }

        // Progress is the target's, shared by every ray on it: it only lapses in a step no
        // live ray converted it (all casters dead, out of reach, blocked or on cooldown) —
        // one of several wizards dying or retargeting keeps what was converted so far.
        for (const a of this.actors) {
            if (a.convertProgress > 0 && !a.convertBy) a.convertProgress = 0;
        }
    }

    /**
     * Prism Cannon / Melting Point beam: sticky lock(s), exponential DPS ramp,
     * soft tip splash. Mass Binding ({@link convertTuning}) adds extra channels.
     * Horizontal fire is gated by {@link UnitType.rampBeam.fireYawHalfDeg} —
     * pitch is free; flankers that outrun turnRate break the lock.
     */
    private stepRampBeams(dt: number): void {
        const d = this.config.towers.debuffPerLostTower;
        for (const caster of this.actors) {
            const beam = caster.unit.type.rampBeam;
            if (!beam || !caster.alive || caster.unit.type.structure) continue;
            if (this.isSpawning(caster) || caster.unit.marchIn) continue;
            if (this.isFrozen(caster)) {
                caster.rampBeamTargets = [];
                caster.rampBeamLockTs = [];
                caster.rampBeamTarget = null;
                continue;
            }
            // a beam's tick this step, splash and all: one hit
            this.hitSeq++;

            const native = this.nativeTargets(caster);
            const team = actorTeam(caster);
            const tuning = this.convertTuning(caster);
            const fireHalf = Math.max(1e-3, ((beam.fireYawHalfDeg ?? 20) * Math.PI) / 180);
            const stats = this.statsOf(caster);

            // Turn first so this step's fire cone matches the barrel.
            const faceFocus =
                caster.rampBeamTargets.find((t) => this.foeFor(caster, t, native) && this.inReachOf(caster, t, stats.range)) ??
                this.closestBeamTarget(caster, native, stats);
            if (faceFocus) faceToward(caster, this.beamYaw(caster, faceFocus), dt);

            // Keep sticky channels that are still valid + in the fire cone.
            const kept: Actor[] = [];
            const keptLock: number[] = [];
            for (let i = 0; i < caster.rampBeamTargets.length; i++) {
                const target = caster.rampBeamTargets[i]!;
                const lockT = caster.rampBeamLockTs[i] ?? 0;
                if (!this.beamHolds(caster, target, native, stats, fireHalf)) continue;
                kept.push(target);
                keptLock.push(lockT);
            }
            caster.rampBeamTargets = kept;
            caster.rampBeamLockTs = keptLock;

            // Fill up to Mass Binding maxTargets with in-cone foes.
            while (caster.rampBeamTargets.length < tuning.maxTargets) {
                const next = this.closestBeamTarget(caster, native, stats, caster.rampBeamTargets, fireHalf);
                if (!next) break;
                caster.rampBeamTargets.push(next);
                caster.rampBeamLockTs.push(0);
            }

            caster.rampBeamTarget = caster.rampBeamTargets[0] ?? null;
            caster.beamAims.length = 0;
            if (caster.rampBeamTargets.length === 0) {
                caster.convertRayActive = false;
                continue;
            }

            const from = this.beamRayOrigin(caster);
            const doubleEvery = Math.max(1e-3, beam.doubleEvery);
            const startDps = Math.max(0, stats.damage);
            const maxDps = beam.maxDps != null ? Math.max(startDps, beam.maxDps) : Infinity;
            const splash = beam.splashRadius ?? 0;
            const splashFrac = 0.25;
            let tipSet = false;
            let anyActive = false;

            for (let i = 0; i < caster.rampBeamTargets.length; i++) {
                const target = caster.rampBeamTargets[i]!;
                const aim = this.beamAim(caster, target);
                const toY = aim.y;
                caster.beamAims.push(aim.x, aim.y, aim.z);
                // Multi-channel: aim each ray at its victim (all within the fire cone).
                const sx = aim.x - from.x;
                const sy = toY - from.y;
                const sz = aim.z - from.z;
                const block = this.enemyShieldHitOnSegment(from.x, from.y, from.z, sx, sy, sz, team);

                const rawDps = Math.min(
                    maxDps,
                    startDps * detPow2((caster.rampBeamLockTs[i] ?? 0) / doubleEvery),
                );
                const intensity =
                    this.hitDamage(caster, target, rawDps, d.attackMult) * tuning.intensityMult;

                anyActive = true;
                if (block) {
                    caster.rampBeamLockTs[i] = 0;
                    if (!tipSet) {
                        caster.convertRayTipX = block.x;
                        caster.convertRayTipY = block.y;
                        caster.convertRayTipZ = block.z;
                        tipSet = true;
                    }
                    this.hurtDome(block.shield, intensity * dt);
                    this.emitWardImpact(block.shield, block.x, block.y, block.z);
                    continue;
                }

                caster.rampBeamLockTs[i] = (caster.rampBeamLockTs[i] ?? 0) + dt;
                if (!tipSet) {
                    caster.convertRayTipX = aim.x;
                    caster.convertRayTipY = toY;
                    caster.convertRayTipZ = aim.z;
                    tipSet = true;
                }

                // a wall (a board extra, so not in the splash below) takes the beam in full
                if (target.unit.type.wall) this.hitWallsAt(caster.unit, target, intensity * dt, aim.x, aim.z, { x: sx, z: sz });
                if (splash > 0) {
                    for (const a of this.actors) {
                        if (!a.alive || actorTeam(a) === team) continue;
                        if (a.unit.type.extra) continue;
                        if (this.airborne(a) ? !native.air : !native.ground) continue;
                        if (hypot(a.x - aim.x, a.z - aim.z) > splash + a.radius) continue;
                        const frac = a === target ? this.shotCover(target, sx, sy, sz, this.airborne(caster)) : splashFrac * this.coverMult(a, 'splash');
                        const dealt = intensity * dt * frac * this.damageTakenMult(a);
                        if (dealt <= 0) continue;
                        this.applyDamage(
                            caster.unit,
                            a,
                            dealt,
                            { x: a.x - from.x, z: a.z - from.z },
                            'direct',
                        );
                    }
                } else if (!target.unit.type.wall) {
                    const dealt = intensity * dt * this.damageTakenMult(target) * this.shotCover(target, sx, sy, sz, this.airborne(caster));
                    if (dealt > 0) {
                        this.applyDamage(caster.unit, target, dealt, { x: sx, z: sz }, 'direct');
                    }
                }
            }

            if (anyActive) caster.convertRayActive = true;
        }
    }

    /**
     * Flamethrowers ({@link UnitType.flame}): the head ({@link Actor.turretYaw}) snaps onto the
     * nearest foe in reach — within its arc of the facing first; the body turns after it in the
     * move step. With a foe in reach it braces `braceSec`, then pours without a break until no
     * foe is left in reach: every step, everything hostile on the ground inside the cone around
     * the head's aim takes damage per second and catches the unit's burn. No friendly fire —
     * only a ground-fire talent's burning ground hurts both sides. Hills, buildings and
     * walls block it like a beam ({@link rayLineOpen}, from the snout's height); an enemy wall in
     * the way is burned like a building ({@link UnitType.buildingDamageMult}); a ward soaks it.
     */
    private stepFlames(dt: number): void {
        const d = this.config.towers.debuffPerLostTower;
        for (const caster of this.actors) {
            const fl = caster.unit.type.flame;
            if (!fl) continue;
            caster.flameActive = false;
            if (!caster.alive || caster.unit.type.structure) {
                if (caster.flameStart >= 0) caster.flameEndAt = this.elapsed;
                caster.flameStart = -1;
                continue;
            }
            if (this.isSpawning(caster) || caster.unit.marchIn) {
                caster.turretYaw = caster.facing;
                continue;
            }
            // frozen solid: the stream stops (a brace in progress too)
            if (this.isFrozen(caster)) {
                if (caster.flameStart >= 0) caster.flameEndAt = this.elapsed;
                caster.flameStart = -1;
                continue;
            }
            const native = this.nativeTargets(caster);
            const stats = this.statsOf(caster);
            const arc = (fl.headArcDeg * Math.PI) / 180;
            caster.flameRange = stats.range;
            // the head: straight onto the nearest foe its arc reaches, else back to the front
            const focus = this.flameFocus(caster, native, stats.range, arc, stats.minRange);
            let aimYaw = caster.facing;
            // the snout, out from the centre: the flame starts there and comes down past it
            const snout = this.flameSnout(caster);
            if (focus) {
                const p = this.aimAt(focus, caster.x, caster.z);
                aimYaw = detAtan2(-(p.x - caster.x), -(p.z - caster.z));
                caster.flameDist = Math.max(snout + 1, Math.min(stats.range, hypot(p.x - caster.x, p.z - caster.z)));
            }
            // it swings over at headTurnRate (the flame sweeps along with it), never past its arc
            const want = wrapPi(caster.facing + Math.max(-arc, Math.min(arc, wrapPi(aimYaw - caster.facing))));
            const swing = wrapPi(want - caster.turretYaw);
            const maxSwing = fl.headTurnRate * dt;
            const head = Math.abs(swing) <= maxSwing ? want : caster.turretYaw + Math.sign(swing) * maxSwing;
            const rel = wrapPi(head - caster.facing);
            caster.turretYaw = wrapPi(caster.facing + Math.max(-arc, Math.min(arc, rel)));

            if (!focus) {
                // nothing left in reach: the stream stops (a brace in progress too)
                if (caster.flameStart >= 0) caster.flameEndAt = this.elapsed;
                caster.flameStart = -1;
            } else if (caster.flameStart < 0) {
                caster.flameStart = this.elapsed + fl.braceSec;
            }
            const pouring = caster.flameStart >= 0 && this.elapsed >= caster.flameStart - 1e-9;
            caster.flameActive = pouring;
            if (pouring) caster.flameYaw = caster.turretYaw;
            // what leaves the mouth this step (aim, how far out it comes down) — it takes its time to
            // get there (FLAME_JET_SPEED), so what burns where is what left the mouth that long ago
            this.recordFlame(caster, pouring);
            if (pouring) caster.flameLastOn = this.elapsed;
            // nothing out there any more: the last of the stream has come down
            if (caster.flameLastOn < 0 || this.elapsed - caster.flameLastOn > FLAME_HIST_SEC) continue;
            this.hitSeq++;

            const team = actorTeam(caster);
            const from = this.beamRayOrigin(caster);
            const profile = this.fireProfileOf(caster.unit);
            // a dragon's breath by its runes: frost or acid instead of fire
            const frost = caster.unit.type.breath ? this.frostProfileOf(caster.unit) : undefined;
            const acid = this.breathOf(caster.unit)?.acid;
            // …or a hex (its Wind rune): talents off and slowed, like the storm's bolts
            const hex = !!this.breathOf(caster.unit)?.hex;
            const soaked = new Set<unknown>();
            const splashBase = this.resolved.get(caster.unit)?.splashRadius ?? caster.unit.type.splashRadius ?? 0;
            // where the flame comes down now: what left the mouth one flight ago (refined once by its own distance)
            const land0 = this.flameAgo(caster, (caster.flameDist - snout) / FLAME_JET_SPEED);
            const land = land0 ? this.flameAgo(caster, (land0.dist - snout) / FLAME_JET_SPEED) : null;
            let landX = 0, landZ = 0, splashR = 0;
            if (land) {
                const landR = flameLandRadius(fl.halfAngleDeg, land.dist);
                // (a hex breath's lightning strikes wider: its splashMult)
                splashR = flameSplashRadius(splashBase, landR) * (this.breathOf(caster.unit)?.hex?.splashMult ?? 1);
                landX = land.x - detSin(land.yaw) * land.dist;
                landZ = land.z - detCos(land.yaw) * land.dist;
                caster.flameSplash = splashR;
            }
            // how far out from it anything can be touched (the jets still in the air, from where
            // the mouth was; the splash): a bound only — exactly what is touched is decided below
            const touch = this.flameTouchReach(caster, fl.halfAngleDeg, land ? hypot(landX - caster.x, landZ - caster.z) + splashR : 0);
            // exactly what the flames touch (flameShape, shared with the render's jet)
            for (const target of this.actors) {
                // (far off: not touched — walls and hulls, measured to their nearest point, always asked)
                if (!target.unit.type.structure && !target.unit.type.vehicle) {
                    const ox = target.x - caster.x;
                    const oz = target.z - caster.z;
                    const lim = touch + target.radius * 2 + 1;
                    if (ox * ox + oz * oz > lim * lim) continue;
                }
                if (!this.foeFor(caster, target, native)) continue;
                if (this.airborne(target)) continue;
                const p = this.aimAt(target, caster.x, caster.z);
                const dx = p.x - caster.x;
                const dz = p.z - caster.z;
                let where: 'strip' | 'splash' | null = null;
                // the round splash where it comes down now
                if (land) {
                    const lx = p.x - landX;
                    const lz = p.z - landZ;
                    const rr = splashR + target.radius;
                    if (lx * lx + lz * lz <= rr * rr) where = 'splash';
                }
                // the jet itself, as it was aimed when the flame now this far out left the mouth
                const out = this.flameAgo(caster, Math.max(0, hypot(dx, dz) - snout) / FLAME_JET_SPEED);
                if (out) {
                    const fx = -detSin(out.yaw);
                    const fz = -detCos(out.yaw);
                    // from where the mouth was when it left
                    const ox = p.x - out.x;
                    const oz = p.z - out.z;
                    const along = ox * fx + oz * fz;
                    const across = Math.abs(ox * fz - oz * fx);
                    const landR = flameLandRadius(fl.halfAngleDeg, out.dist);
                    if (inFlame(along, across, target.radius, snout, out.dist, landR, 0) === 'strip') where = 'strip';
                }
                if (!where || !this.rayLineOpen(caster, target)) continue;
                const aim = this.beamAim(caster, target);
                const block = this.enemyShieldHitOnSegment(from.x, from.y, from.z, aim.x - from.x, aim.y - from.y, aim.z - from.z, team);
                const amount = this.hitDamage(caster, target, stats.damage, d.attackMult) * dt;
                if (block) {
                    // a ward soaks the flame — once per dome per step, however many it covers
                    if (soaked.has(block.shield)) continue;
                    soaked.add(block.shield);
                    this.hurtDome(block.shield, amount);
                    this.emitWardImpact(block.shield, block.x, block.y, block.z);
                    continue;
                }
                // the splash takes cover into account, like any blast; the jet itself does not
                const dealt = amount * this.damageTakenMult(target) * (where === 'splash' ? this.coverMult(target, 'splash') : 1);
                if (dealt > 0) {
                    // a breath of fire chars what it kills; one of acid leaves a green husk; frost
                    // and hex kill as any blow (a frozen victim then shatters) — render only
                    this.burningKill = !frost && !hex;
                    this.acidKill = !!acid;
                    this.applyDamage(caster.unit, target, dealt, { x: dx, z: dz }, 'direct');
                    this.burningKill = false;
                    this.acidKill = false;
                }
                this.applyBurn(target, profile);
                if (frost) this.applyFrost(target, frost);
                if (acid && actorTeam(target) !== 'horde' && !this.runeWard(target, 'earth')) target.corrodedUntil = Math.max(target.corrodedUntil, this.elapsed + acid.corrodeSeconds * this.elementTakenOf(target, 'acid'));
                if (hex) this.applyEmp(caster.unit, target);
            }
            if (!land) continue;

            // time the flame has been coming down (scorch marks and ground fire keep pace with it)
            caster.flameLandT += dt;
            const t = caster.flameLandT;
            const fx = -detSin(land.yaw);
            const fz = -detCos(land.yaw);
            // the flame licks the ground where it comes down: light scorch marks (render only) — not
            // a breath of frost or acid
            while (!frost && !acid && t >= caster.flameScorches * FLAME_SCORCH_EVERY - 1e-9) {
                const k = caster.flameScorches++;
                const ra = ((k * 5) % 7) / 6 - 0.5;
                const rb = ((k * 3) % 5) / 4 - 0.5;
                const r = land.dist + ra * splashR;
                const side = rb * splashR * 1.4;
                this.events.push({
                    kind: 'scorch',
                    x: land.x + fx * r - fz * side,
                    z: land.z + fz * r + fx * side,
                    radius: splashR * 0.6,
                    strength: FLAME_SCORCH_STRENGTH,
                });
            }

            // a ground-fire talent: burning ground where the flame runs along it (a breath's frost
            // or acid lies down the same way)
            const ground = profile?.ground;
            const frostGround = frost?.ground;
            const acidGround = acid?.groundRadius ?? 0;
            if (ground || frostGround || acidGround > 0) {
                while (t >= caster.flameStamps * FLAME_GROUND_EVERY - 1e-9) {
                    const k = caster.flameStamps;
                    caster.flameStamps++;
                    // around where the flame comes down, inside its splash: a little nearer / further, to the sides
                    const r = land.dist + FLAME_GROUND_REACH[k % FLAME_GROUND_REACH.length]! * splashR * 0.5;
                    const side = (((k * 7) % 5) / 2 - 1) * splashR * 0.5;
                    const x = land.x + fx * r - fz * side;
                    const z = land.z + fz * r + fx * side;
                    if (ground) this.applyFireAt(x, z, 0, { ground });
                    if (frostGround) this.frostGroundAt(x, z, frostGround.radius, frostGround.seconds);
                    if (acidGround > 0) {
                        const shields = livingShieldDisks(this.actors.map((b) => b.unit));
                        this.hazards.stampAcid(x, z, acidGround, this.config.oilExpiresRound ?? 9999, shields, undefined, acid?.groundSeconds ? this.elapsed + acid.groundSeconds : undefined);
                    }
                }
            }
        }
    }

    /** a flamethrower's step into its history ring: aim, how far out, pouring or not (newest last) */
    private recordFlame(caster: Actor, pouring: boolean): void {
        const n = FLAME_HIST_STEPS;
        if (caster.flameHist.length !== n * FLAME_HIST_W) caster.flameHist = new Array<number>(n * FLAME_HIST_W).fill(0);
        const i = caster.flameHistAt * FLAME_HIST_W;
        caster.flameHist[i] = pouring ? 1 : 0;
        caster.flameHist[i + 1] = caster.turretYaw;
        caster.flameHist[i + 2] = caster.flameDist;
        // where the mouth was: a fast flyer is far on by the time the flame comes down
        caster.flameHist[i + 3] = caster.x;
        caster.flameHist[i + 4] = caster.z;
        caster.flameHistAt = (caster.flameHistAt + 1) % n;
    }

    /**
     * A bound on how far from a flamethrower its flames can touch anything this step: each jet
     * still under way (from where the mouth was then, out to where it lands, at its landing
     * width) and `splash` (the splash's far edge). Only a cheap test before the exact one.
     */
    private flameTouchReach(caster: Actor, halfAngleDeg: number, splash: number): number {
        let reach = splash;
        const h = caster.flameHist;
        if (h.length !== FLAME_HIST_STEPS * FLAME_HIST_W) return reach;
        for (let i = 0; i < h.length; i += FLAME_HIST_W) {
            if (h[i] !== 1) continue;
            const dist = h[i + 2]!;
            const r = hypot(h[i + 3]! - caster.x, h[i + 4]! - caster.z) + dist + Math.abs(flameLandRadius(halfAngleDeg, dist)) + FLAME_MOUTH_R;
            if (r > reach) reach = r;
        }
        return reach;
    }

    /** what left a flamethrower's mouth `ago` seconds back (null: nothing was pouring then) */
    private flameAgo(caster: Actor, ago: number): { yaw: number; dist: number; x: number; z: number } | null {
        const n = FLAME_HIST_STEPS;
        if (caster.flameHist.length !== n * FLAME_HIST_W) return null;
        const back = Math.round(ago / BattleSim.STEP);
        if (back >= n) return null;
        const i = ((((caster.flameHistAt - 1 - back) % n) + n) % n) * FLAME_HIST_W;
        if (caster.flameHist[i] !== 1) return null;
        const h = caster.flameHist;
        return { yaw: h[i + 1]!, dist: h[i + 2]!, x: h[i + 3]!, z: h[i + 4]! };
    }

    /** how far out from its centre a flamethrower's flame starts: its AttackNode (the mouth) */
    private flameSnout(caster: Actor): number {
        const t = caster.unit.type;
        const local = getUnitAttackNodeLocal(t.modelId ?? t.id);
        // a strafing flyer on a static model: where the render puts its mouth
        return local ? hypot(local.x, local.z) * t.meshScale : t.meshScale * (t.strafe ? STATIC_MOUTH_AHEAD : 1);
    }

    /**
     * A flamethrower's target: the nearest foe in reach its head can turn to, else the nearest in
     * reach. Not one inside its dead zone (minRange, surface to surface — under its head).
     */
    private flameFocus(caster: Actor, native: { ground: boolean; air: boolean }, range: number, arc: number, minRange: number): Actor | null {
        let best: Actor | null = null;
        let bestD = Infinity;
        let bestInArc = false;
        const runs = caster.unit.type.strafe?.runs;
        for (const target of this.actors) {
            // (the cheap tests first: out of reach, then whether it is a foe at all)
            if (!target.alive) continue;
            const p = this.aimAt(target, caster.x, caster.z);
            const dx = p.x - caster.x;
            const dz = p.z - caster.z;
            const dist = hypot(dx, dz);
            // on a run it opens up leadIn early: the flame comes down that far short (flameDist ≤
            // range) and its strip runs into them
            if (dist > this.reachOf(caster, target, range) + (runs?.leadIn ?? 0)) continue;
            if (!this.foeFor(caster, target, native) || this.airborne(target)) continue;
            if (minRange > 0 && dist < minRange + caster.radius + target.radius) continue;
            // on attack runs it breathes only on a run, at its run's target and what is about it
            if (runs && caster.runPhase !== 1) continue;
            const inArc = Math.abs(wrapPi(detAtan2(-dx, -dz) - caster.facing)) <= arc + target.radius / Math.max(dist, target.radius, 1e-3);
            // a strafing flyer breathes only ahead: what is beside or behind it waits for the next pass
            if (!inArc && caster.unit.type.strafe) continue;
            // one the head reaches beats any it doesn't; then the nearest (index breaks ties)
            if (
                (inArc && !bestInArc) ||
                (inArc === bestInArc && (dist < bestD || (dist === bestD && best !== null && target.index < best.index)))
            ) {
                // a hill, a building or a wall's stone between
                if (!this.rayLineOpen(caster, target)) continue;
                best = target;
                bestD = dist;
                bestInArc = inArc;
            }
        }
        return best;
    }

    /**
     * Convert-ray / ramp-beam muzzle: unit `muzzleLocal`, else GLB `AttackNode`,
     * else chest-height fallback. Uses sim xz + sim facing (never the render-interpolated mesh yaw).
     */
    private beamRayOrigin(caster: Actor): { x: number; y: number; z: number } {
        const t = caster.unit.type;
        const authored = t.rampBeam?.muzzleLocal;
        if (authored) {
            return attackNodeWorld(authored, caster.x, caster.footY, caster.z, caster.facing, t.meshScale);
        }
        const modelKey = t.modelId ?? t.id;
        const local = getUnitAttackNodeLocal(modelKey);
        if (local) {
            return attackNodeWorld(local, caster.x, caster.footY, caster.z, caster.facing, t.meshScale);
        }
        return {
            x: caster.x,
            y: caster.footY + Math.max(1.6, t.meshScale * 1.15),
            z: caster.z,
        };
    }

    /**
     * Convert-ray muzzle: GLB `AttackNode` when present, else chest-height fallback.
     * Uses sim xz + sim facing (never the render-interpolated mesh yaw).
     */
    private convertRayOrigin(caster: Actor): { x: number; y: number; z: number } {
        return this.beamRayOrigin(caster);
    }

    private convertActor(caster: Actor, target: Actor): void {
        const team = actorTeam(caster);
        const seat = actorSeat(caster);
        target.allegiance = team;
        target.allegianceSeat = seat;
        target.convertProgress = 0;
        target.convertBy = null;
        target.convertTarget = null;
        target.convertTargets.length = 0;
        // Drop the old seat's golden aura; pick up the new team's if in range.
        // (Tower debuffs already key off {@link actorSeat}, so allegiance alone
        // stops the old seat's loss from crippling this mech.)
        target.goldenUntil = 0;
        if (this.goldenAuraApplied) this.applyGoldenAura(target, undefined, true);
        // Soul Restore: full HP (and shield) after the flip
        if (this.convertTuning(caster).healFull) {
            target.hp = target.maxHp;
            if (target.shieldMaxHp > 0) target.shieldHp = target.shieldMaxHp;
        }
        // brief pause before the next channel
        const recover = caster.unit.type.convertRay?.recover ?? 1.25;
        caster.convertCooldown = recover;
        // drop anyone channeling this victim / this caster's lock
        const dropRef = (a: Actor): void => {
            const idx = a.convertTargets.indexOf(target);
            if (idx >= 0) a.convertTargets.splice(idx, 1);
            if (a.convertTarget === target) {
                a.convertTarget = a.convertTargets[0] ?? null;
            }
        };
        dropRef(caster);
        for (const a of this.actors) {
            if (a === caster) continue;
            dropRef(a);
            // converted mechs stop converting for their old side
            if (a === target) {
                a.convertTarget = null;
                a.convertTargets.length = 0;
            }
        }
        // clear attack stickies that now see a teammate
        for (const a of this.actors) {
            if (a.cachedEnemy === target && actorTeam(a) === team) a.cachedEnemy = null;
            if (target.cachedEnemy && actorTeam(target.cachedEnemy) === team) {
                target.cachedEnemy = null;
            }
        }
        this.events.push({
            kind: 'convert',
            index: target.index,
            x: target.x,
            y: target.footY + 1.2,
            z: target.z,
            team,
            holy: caster.unit.type.convertRay?.look === 'holy',
        });
    }

    /**
     * A pack with a field of fire only sees foes inside it. Everyone else has
     * `fovYaw` null and sees the whole board, so this is free for them.
     */
    private inFieldOfFire(from: Actor, target: Actor): boolean {
        const fov = from.unit.fovYaw;
        if (fov == null) return true;
        const p = this.aimAt(target, from.x, from.z);
        const ang = detAtan2(p.x - from.x, p.z - from.z);
        return Math.abs(wrapPi(ang - fov)) <= STRONGHOLD_ARCHER_FOV_HALF;
    }

    /**
     * Ground-only vs a diving free-flyer already in contact. Used for acquire
     * and for hit rolls — never a long-range chase target.
     */
    private isOpportunisticGroundSwat(
        from: Actor,
        target: Actor,
        native: { ground: boolean; air: boolean },
    ): boolean {
        if (native.air || !native.ground) return false;
        if (!target.unit.type.freeFlight) return false;
        if (target.altitude <= 0 || target.altitude > GROUND_SWAT_MAX_ALT) return false;
        const reach = from.radius + target.radius + GROUND_SWAT_PAD;
        const dx = target.x - from.x;
        const dz = target.z - from.z;
        return dx * dx + dz * dz <= reach * reach;
    }

    /**
     * Layer filter for {@link closestEnemy}: real AA uses `wantAir`; ground-only
     * may swat low free-flyers in contact; movement fallback (`anyLayer`) must
     * not path toward bats across the map.
     */
    private allowsEnemyLayer(
        from: Actor,
        target: Actor,
        wantAir: boolean,
        wantGround: boolean,
        native: { ground: boolean; air: boolean },
    ): boolean {
        if (this.airborne(target)) {
            if (native.air && wantAir) return true;
            if (this.isOpportunisticGroundSwat(from, target, native)) return true;
            // anyLayer chase of high air (crows) — never of free-flyers
            if (wantAir && !native.air && !target.unit.type.freeFlight) return true;
            return false;
        }
        return wantGround;
    }

    /** True unless this is a ground swat that misses (deterministic ~28%). */
    private groundSwatConnects(from: Actor, target: Actor): boolean {
        const native = this.nativeTargets(from);
        if (!this.isOpportunisticGroundSwat(from, target, native)) return true;
        const seed = from.index * 100003 + target.index * 9176 + this.stepIndex * 131;
        return detHash01(seed) < GROUND_SWAT_CATCH;
    }

    // ── Target picking ───────────────────────────────────────────────────────
    // One set of rules for every attacker — shooters, melee, the bat's dives,
    // the wizard's and the prism's beams:
    // - foeFor: whom an attacker may go for at all
    // - gap2 / reachOf / inReachOf: how far a foe is (a wall: to its nearest
    //   face) and how far the attacker reaches it
    // - scanFoes: the foes around an attacker, nearest rings first, and the walls
    // closestEnemy (where a unit walks, what it shoots or strikes) and
    // closestBeamTarget (a beam's locks) are built on them.

    /** the layers `from` attacks: its type's matrix with its seat's techs */
    private nativeTargets(from: Actor): { ground: boolean; air: boolean } {
        return effectiveTargets(
            from.unit.type,
            actorSeat(from),
            (_s, _t, techId) => this.actorHasTech(from, techId),
            this.config.types,
        );
    }

    /**
     * Whether `from` may go for `t` at all: a living foe on the board (not
     * still marching in), one its seat goes for ({@link targetFor}: a wall
     * only when marked), aimable, on a layer it attacks
     * ({@link allowsEnemyLayer}) and inside its field of fire. Other board
     * extras (wards) never — shots and beams hit those by running into them.
     * A converting ray also leaves who it can't turn: a unit posted on a wall
     * (he'd stand on the other side's) and one already turned this battle.
     */
    private foeFor(
        from: Actor,
        t: Actor,
        native: { ground: boolean; air: boolean },
        wantAir = native.air,
        wantGround = native.ground,
    ): boolean {
        if (!t.alive || t.unit.marchIn || actorTeam(t) === actorTeam(from)) return false;
        const tt = t.unit.type;
        // a wall crawler fights no stone: it climbs it, and goes for the units only
        if (tt.structure && from.unit.type.wallCrawler) return false;
        // extras nobody fights (shield, fire bolt); the wall and the tower only when marked (targetFor)
        if (tt.extra && !tt.wall && !tt.garrison) return false;
        // up on a building or in a basket: ground melee can't reach him
        if (t.perched && from.altitude === 0 && !from.unit.type.projectileSpeed && !from.unit.type.wallCrawler && this.statsOf(from).range < PERCH_REACH) return false;
        if (this.unaimable(t) || !(this.targetFor(t, from) || (t === from.breachWall && !t.gateOpen))) return false;
        // a boat only for one that can get within reach of it (asked only of boats: nobody else pays)
        if (tt.boat && !this.boatReachable(from, t)) return false;
        if (from.unit.type.convertRay && !tt.structure && (t.unit.hostUnitId !== null || t.allegiance !== null)) return false;
        if (!this.allowsEnemyLayer(from, t, wantAir, wantGround, native)) return false;
        return this.inFieldOfFire(from, t);
    }

    /**
     * The opening beat: each step some of the units already choose whom they go for. Nobody moves
     * yet, so it is the choice they'd make at its end — all at once then, which was a hitch.
     */
    private chooseFirstFoes(): void {
        if (this.freezeStep === 0) {
            this.rebuildTargetHash();
            this.rebuildStructureList();
        }
        const part = this.freezeStep++ % FREEZE_PARTS;
        for (const a of this.actors) {
            if (a.index % FREEZE_PARTS !== part) continue;
            if (!a.alive || a.unit.type.structure || a.unit.marchIn || this.isSpawning(a)) continue;
            this.closestEnemy(a);
        }
    }

    /** squared distance from `from` to `t` — a wall's to its nearest face ({@link aimAt}) */
    /**
     * Can `from` get within its reach of the boat `t`: some ground it may stand on (dry, or water it
     * wades) within its weapon's reach of the boat — a shooter on the bank yes, a sword far inland
     * of a wide lake no. Flyers and other boats always. Kept for the step (targetHash rebuild clears it).
     */
    private boatReachable(from: Actor, t: Actor): boolean {
        const water = this.water;
        if (!water || from.altitude > 0 || from.unit.type.boat) return true;
        const wades = this.wadeStepOf(from);
        const reach = this.reachOf(from, t, this.statsOf(from).range);
        const key = `${t.index}:${wades}:${Math.round(reach * 4)}`;
        const known = this.boatReach.get(key);
        if (known !== undefined) return known;
        let ok = false;
        // two rings of eight round the boat, inside the reach
        for (const share of [0.5, 0.95]) {
            const d = reach * share;
            for (const [dx, dz] of BOAT_REACH_DIRS) {
                if (waterStepAt(water, t.x + dx * d, t.z + dz * d) <= wades) {
                    ok = true;
                    break;
                }
            }
            if (ok) break;
        }
        this.boatReach.set(key, ok);
        return ok;
    }

    private gap2(from: Actor, t: Actor): number {
        const p = this.aimAt(t, from.x, from.z);
        const dx = p.x - from.x;
        const dz = p.z - from.z;
        // a flyer far above the air layer (a dragon climbing out): the height over it is distance too
        const up = t.altitude > HIGH_AIR && !t.cover ? t.altitude - Math.max(HIGH_AIR, from.altitude) : 0;
        return dx * dx + dz * dz + (up > 0 ? up * up : 0);
    }

    /** how far `from` reaches `t`, centre to centre: its weapon range (talents, vs layer), both radii, the height rule */
    private reachOf(from: Actor, t: Actor, range: number): number {
        return effectiveWeaponReach(
            this.weaponRange(from, t, range),
            from.radius,
            t.radius,
            this.feetY(from),
            this.feetY(t),
            this.elevationCounts(from, t),
        );
    }

    private inReachOf(from: Actor, t: Actor, range: number): boolean {
        const reach = this.reachOf(from, t, range);
        if (this.gap2(from, t) > reach * reach) return false;
        return !this.crawlTooHigh(from, t);
    }

    /**
     * A swing that can't reach up or down: a wall crawler's (it has to climb to its foe — one
     * posted on a building or a wall too) or one at a crawler up a face. Shots reach anyway.
     */
    private crawlTooHigh(from: Actor, t: Actor): boolean {
        if (from.unit.type.projectileSpeed || from.altitude > 0 || this.airborne(t)) return false;
        if (!from.unit.type.wallCrawler && t.crawlY === undefined) return false;
        // an archer posted on a wall or a building: only from up there — over the battlements,
        // not from the face below them
        const posted = !t.ride && (t.unit.pinnedY != null || !!t.perched);
        if (from.unit.type.wallCrawler && posted && (from.crawlY === undefined || !!from.crawlDir)) return true;
        return Math.abs(from.footY - t.footY) > CRAWL_REACH_Y;
    }

    /**
     * Visits the foes around `from` with their squared distance: ring by ring
     * over {@link targetHash} (by centres), stopping once a ring can't hold
     * anything nearer than `bound()`; then the walls, which aren't in the grid
     * (a wall reaches 11 from its centre), measured to their nearest face.
     * Only the other side's — the visitor decides the rest ({@link foeFor}).
     */
    private scanFoes(from: Actor, visit: (a: Actor, d2: number) => void, bound: () => number): void {
        const team = actorTeam(from);
        const cx = Math.floor(from.x / HASH_CELL);
        const cz = Math.floor(from.z / HASH_CELL);
        const scanCell = (ix: number, iz: number): void => {
            const bucket = this.targetHash.get((ix + 2048) * 4096 + (iz + 2048));
            if (!bucket) return;
            for (const a of bucket) {
                if (actorTeam(a) === team) continue;
                const dx = a.x - from.x;
                const dz = a.z - from.z;
                visit(a, dx * dx + dz * dz);
            }
        };
        for (let ring = 0; ring <= TARGET_MAX_RING; ring++) {
            // further chebyshev rings can't beat the best so far
            if (ring > 0) {
                const minDist = (ring - 1) * HASH_CELL;
                if (minDist * minDist >= bound()) break;
            }
            if (ring === 0) {
                scanCell(cx, cz);
                continue;
            }
            for (let dx = -ring; dx <= ring; dx++) {
                scanCell(cx + dx, cz - ring);
                scanCell(cx + dx, cz + ring);
            }
            for (let dz = -ring + 1; dz <= ring - 1; dz++) {
                scanCell(cx - ring, cz + dz);
                scanCell(cx + ring, cz + dz);
            }
        }
        for (const r of this.wallBoxes) {
            const w = r.owner;
            if (!w.alive || actorTeam(w) === team) continue;
            visit(w, this.gap2(from, w));
        }
        // the towers: not in the hash (extras), offered by their centres
        for (const t of this.garrisonExtras) {
            if (!t.alive || actorTeam(t) === team) continue;
            const dx = t.x - from.x;
            const dz = t.z - from.z;
            visit(t, dx * dx + dz * dz);
        }
    }

    /** a way over a wall came or went: all plan again */
    private crossingsChanged(): void {
        this.routeGraphs.clear();
        this.routeEpoch++;
        this.routeChanges.push({ epoch: this.routeEpoch, removed: [], all: true });
        if (this.routeChanges.length > ROUTE_CHANGES_KEPT) this.routeChanges.shift();
    }

    /**
     * Battle start: the packs in a siege engine's escort circle (escort.ts) follow it — each body
     * keeps its place by the engine as deployed (ahead, beside or behind it), in the engine's frame.
     */
    private takeEscorts(): void {
        const units: Unit[] = [];
        const first = new Map<Unit, Actor>();
        for (const a of this.actors) {
            if (first.has(a.unit)) continue;
            first.set(a.unit, a);
            units.push(a.unit);
        }
        const hosts = escortHosts(units);
        if (hosts.size === 0) return;
        for (const a of this.actors) {
            const hu = hosts.get(a.unit);
            const h = hu && first.get(hu);
            if (!h || !a.alive || a.unit.marchIn) continue;
            const fx = -detSin(h.facing);
            const fz = -detCos(h.facing);
            const dx = a.x - h.x;
            const dz = a.z - h.z;
            let u = dx * fx + dz * fz;
            let v = dx * -fz + dz * fx;
            // (one that stood right at the engine keeps clear of its body: out the same way)
            const clear = h.radius + a.radius + ESCORT_CLEAR;
            const off = hypot(u, v);
            if (off < clear) {
                const k = off > 1e-6 ? clear / off : 0;
                u = off > 1e-6 ? u * k : -clear;
                v *= k;
            }
            a.escortHost = h;
            a.escortU = u;
            a.escortV = v;
        }
    }

    /**
     * Where a follower (Actor.escortHost) walks this step — its place by its engine — or null
     * once it is let go, for good: the engine is gone; a tower docked (its bridge down); a ram
     * broke the first piece of wall it went for (or its gate is open) — or the engine has had
     * nothing to besiege for a while (it would stand there, and its escort with it).
     */
    private escortGoal(a: Actor): { x: number; z: number } | null {
        const h = a.escortHost;
        if (!h) return null;
        // (a monk turned one of the two: they are no longer on one side)
        let free = !h.alive || !!h.docked || actorTeam(h) !== actorTeam(a);
        // a ram: once the first piece of wall it went for is down (or a gate open) — through the gap
        const wall = a.escortWall;
        if (wall && (!wall.alive || wall.gateOpen)) free = true;
        const at = h.cachedEnemy;
        if (!free && this.elapsed > BATTLE_START_FREEZE + 1) {
            if (!at || !at.alive || !at.unit.type.structure) {
                // (a moment without a wall to go for — it picks the next one — is no reason yet)
                a.escortIdleSince ??= this.elapsed;
                if (this.elapsed - a.escortIdleSince >= ESCORT_IDLE_SECONDS) free = true;
            } else {
                a.escortIdleSince = undefined;
                if (!h.unit.type.bridge) a.escortWall = at;
            }
        }
        if (free) {
            a.escortHost = a.escortIdleSince = a.escortWall = undefined;
            return null;
        }
        const fx = -detSin(h.facing);
        const fz = -detCos(h.facing);
        const u = a.escortU ?? 0;
        const v = a.escortV ?? 0;
        return { x: h.x + fx * u - fz * v, z: h.z + fz * u + fx * v };
    }

    /**
     * A follower (escort) on its way by its engine: at the engine's pace, plus a little to close
     * what it lags (ESCORT_CATCH_UP per unit of lag, never past its own pace) — aiming where its
     * place will be a moment on — so it walks along evenly instead of dashing up and stopping.
     */
    private stepEscortFollow(
        a: Actor,
        goal: { x: number; z: number },
        dt: number,
        stats: ResolvedStats,
        d: { speedMult: number; attackMult: number },
        target: Actor | null,
        bigs: Actor[],
    ): void {
        const h = a.escortHost!;
        // (its move of the last step: the same whichever of the two is stepped first)
        const vx = h.mvX / BattleSim.STEP;
        const vz = h.mvZ / BattleSim.STEP;
        const hostSpeed = hypot(vx, vz);
        const gx = goal.x + vx * ESCORT_LEAD;
        const gz = goal.z + vz * ESCORT_LEAD;
        const dx = gx - a.x;
        const dz = gz - a.z;
        const dist = hypot(dx, dz) || 1e-6;
        const want = hostSpeed + ESCORT_CATCH_UP * dist;
        // (at its place, the engine standing: it waits there, facing the way the engine goes)
        if (dist < ESCORT_AT && hostSpeed < 0.2) {
            faceToward(a, h.facing, dt);
            return;
        }
        const own = stats.speed * this.moveSpeedFactor(a, d.speedMult);
        const k = own > 1e-6 ? Math.min(1, want / own) : 1;
        this.steerToward(a, dx / dist, dz / dist, dist, dt, k < 1 ? { ...stats, speed: stats.speed * k } : stats, d, target, bigs);
    }

    /** a follower's ram (escort) at the wall it goes for, ramming it: that wall, else null */
    private escortRamming(a: Actor): Actor | null {
        const h = a.escortHost;
        if (!h || h.unit.type.bridge || !h.alive || actorTeam(h) !== actorTeam(a)) return null;
        const wall = h.cachedEnemy;
        if (!wall || !wall.alive || !wall.unit.type.structure || wall.gateOpen) return null;
        return this.inReachOf(h, wall, this.statsOf(h).range) ? wall : null;
    }

    /** small enough to cross a wall by ladder or tower */
    private climber(a: Actor): boolean {
        const t = a.unit.type;
        return a.radius <= CLIMB_MAX_RADIUS && a.altitude === 0 && !t.structure && !t.vehicle && !t.gateHuge && a.unit.pinnedY == null && !t.wallCrawler && a.digTaken === undefined;
    }

    /**
     * A digger (Actor.digTaken) this step: dug in while it walks, up when it fights — and a moment
     * after (DIG_STAY_UP_SECONDS) — never up in water nor under a wall's stone. What holds its
     * blow: 'stone' = it is under a wall with a foe at hand (it must dig on out first), true = it
     * is dug in or still coming up (DIG_UP_SECONDS), false = it may strike.
     */
    private stepBurrow(a: Actor, target: Actor | null, canAttack: boolean, stats: ResolvedStats): 'stone' | boolean {
        if (canAttack && target && hypot(target.x - a.x, target.z - a.z) <= this.reachOf(a, target, stats.range) + DIG_UP_AHEAD) a.digFightAt = this.elapsed;
        const fighting = a.digFightAt !== undefined && this.elapsed - a.digFightAt < DIG_STAY_UP_SECONDS - 1e-9;
        const underStone = this.wallBoxes.length > 0 && insideWallBox(a.x, a.z, this.wallBoxes, a.radius * 0.5);
        const wet = this.water !== undefined && waterTileAt(this.water, a.x, a.z) >= 0;
        const down = underStone || (!wet && !fighting);
        if (down !== !!a.burrowed) {
            a.burrowed = down;
            if (!down) a.digUpAt = this.elapsed;
        }
        if (underStone && fighting) return 'stone';
        return a.burrowed || this.elapsed - (a.digUpAt ?? -Infinity) < DIG_UP_SECONDS - 1e-9;
    }

    /** a ground unit that walks up and over walls and buildings (UnitType.wallCrawler) */
    private crawls(a: Actor): boolean {
        return !!a.unit.type.wallCrawler && a.altitude === 0;
    }

    /** what of the stone a walker doesn't go round: over all of it (a wall crawler), under the walls (a digger), or none */
    private walkOver(a: Actor): WalkOver {
        if (this.crawls(a)) return 'crawl';
        return a.digTaken !== undefined && a.altitude === 0 ? 'dig' : null;
    }

    /**
     * What a wall crawler stands on or against at (x, z): the highest wall or building whose
     * stone it is in (grown by `pad`) — its top, and how to step out of it (the nearest face).
     * Sim state only (positions, the data's and model's sizes), so the same on every peer.
     */
    private crawlFootAt(x: number, z: number, pad = 0): { top: number; b: Actor; out: (p: { x: number; z: number }, gap: number, from: { x: number; z: number }) => void } | null {
        let best: { top: number; b: Actor; out: (p: { x: number; z: number }, gap: number, from: { x: number; z: number }) => void } | null = null;
        for (const b of this.structures) {
            if (!b.alive || b.gateOpen) continue;
            if (b.unit.type.wall) {
                const r = this.wallBoxes.find((w) => w.owner === b);
                if (!r || !insideBox(x, z, r, pad)) continue;
                const top = simGroundHeightAt(b.x, b.z) + r.top;
                if (best && best.top >= top) continue;
                best = {
                    top,
                    b,
                    out: (p, gap, from) => {
                        // out through the face nearest where it came from (a crowd's shove never takes it through)
                        const dl = from.x - r.x0;
                        const dr = r.x1 - from.x;
                        const db = from.z - r.z0;
                        const df = r.z1 - from.z;
                        const m = Math.min(dl, dr, db, df);
                        if (m === dl) p.x = r.x0 - gap;
                        else if (m === dr) p.x = r.x1 + gap;
                        else if (m === db) p.z = r.z0 - gap;
                        else p.z = r.z1 + gap;
                    },
                };
            } else {
                const face = this.crawlFaceOf(b);
                const d = hypot(x - b.x, z - b.z);
                if (d >= face + pad) continue;
                // the battlements round the edge stand higher than the roof inside, where the posts are
                // (a building with posts: a keep, a tower — the others have a plain roof)
                const inner = b.unit.type.garrison ? Math.max(0, face - CRAWL_RIM) : face;
                const rim = d > inner;
                const top = this.crawlRoofOf(b) + (rim ? CRAWL_MERLON : 0);
                if (best && best.top >= top) continue;
                best = {
                    top,
                    b,
                    out: (p, gap, from) => {
                        // held at the face where it is (the crowd shoves it along it): the outer
                        // one — or, coming from the roof inside, the battlements' inner face
                        const inside = rim && hypot(from.x - b.x, from.z - b.z) < inner;
                        const dx = p.x - b.x;
                        const dz = p.z - b.z;
                        const dd = hypot(dx, dz);
                        const r = inside ? Math.max(0, inner - gap) : face + gap;
                        const k = r / (dd > 1e-6 ? dd : 1);
                        p.x = b.x + (dd > 1e-6 ? dx : 1) * k;
                        p.z = b.z + (dd > 1e-6 ? dz : 0) * k;
                    },
                };
            }
        }
        return best;
    }

    /** a building's faces for a wall crawler: how far out of its middle (the model's width, not its collision circle) */
    private crawlFaceOf(b: Actor): number {
        const w = getUnitVisualHalfWidth(b.unit.type.modelId ?? b.unit.type.id) * b.unit.visualMeshScale();
        return w > 0 ? w * CRAWL_BUILDING_FIT : b.radius * 0.6;
    }

    /**
     * Wall crawlers on the stone, after everything moved this step: one that walked into a wall
     * or a building lower than its top is held at the face and climbs straight up (at
     * CRAWL_CLIMB_SPEED of its pace) until it is up — then it walks on over the top; one that
     * walked off the edge is held at the face and climbs straight down to the ground.
     * Its height is sim state (Actor.crawlY), its feet there (feetY).
     */
    private stepCrawl(dt: number): void {
        if (this.structures.length === 0) {
            for (const a of this.actors) if (a.crawlY !== undefined) a.crawlY = a.crawlDir = undefined;
            return;
        }
        const p = { x: 0, z: 0 };
        const prev = { x: 0, z: 0 };
        for (const a of this.actors) {
            if (!a.alive || !a.unit.type.wallCrawler || a.altitude > 0 || a.unit.marchIn) continue;
            const was = a.crawlY ?? simGroundHeightAt(a.prevX, a.prevZ);
            const climb = this.statsOf(a).speed * CRAWL_CLIMB_SPEED * dt;
            // where it meant to walk decides (up, on, down) — not where the crowd shoved it
            const wantX = a.crawlWantX ?? a.x;
            const wantZ = a.crawlWantZ ?? a.z;
            const foot = this.crawlFootAt(wantX, wantZ) ?? this.crawlFootAt(a.x, a.z);
            if (foot) {
                if (was >= foot.top - 1e-3) {
                    // up: it walks on the top
                    a.crawlY = foot.top;
                    a.crawlDir = 0;
                    continue;
                }
                // below the top: held at the face, up it
                p.x = a.x;
                p.z = a.z;
                prev.x = a.prevX;
                prev.z = a.prevZ;
                foot.out(p, CRAWL_FACE_GAP, prev);
                a.x = p.x;
                a.z = p.z;
                a.crawlY = Math.min(foot.top, was + climb);
                a.crawlDir = 1;
                continue;
            }
            const ground = simGroundHeightAt(a.x, a.z);
            const near = this.crawlFootAt(a.x, a.z, a.radius + 1);
            // its foe up on this very building or wall: up the face, whichever way the crowd turns it
            const foe = a.cachedEnemy;
            const foeHere = !!near && !!foe && foe.alive && this.crawlFootAt(foe.x, foe.z, 1)?.b === near.b;
            if (foeHere && near && foe && was >= near.top - 1e-3) {
                // up at the edge: over it, toward him
                const fd = hypot(foe.x - a.x, foe.z - a.z) || 1;
                a.x += ((foe.x - a.x) / fd) * Math.min(fd, climb + a.radius);
                a.z += ((foe.z - a.z) / fd) * Math.min(fd, climb + a.radius);
                a.crawlY = near.top;
                a.crawlDir = 0;
                continue;
            }
            if (foeHere && near && foe && foe.footY > was + GROUND_UNIT_Y + 0.5) {
                p.x = a.x;
                p.z = a.z;
                near.out(p, CRAWL_FACE_GAP, p);
                a.x = p.x;
                a.z = p.z;
                a.crawlY = Math.min(near.top, was + climb);
                a.crawlDir = 1;
                continue;
            }
            if (was <= ground + 1e-3) {
                a.crawlY = a.crawlDir = undefined;
                continue;
            }
            // on a face and not walking off it (fighting from there, waiting, only shoved): it hangs on
            if (near && hypot(wantX - a.prevX, wantZ - a.prevZ) < 1e-5) {
                a.crawlY = was;
                continue;
            }
            // off the edge, or come away from the face: down it, held at the face it hangs on
            if (near) {
                p.x = a.x;
                p.z = a.z;
                near.out(p, CRAWL_FACE_GAP, p);
                a.x = p.x;
                a.z = p.z;
            }
            const y = Math.max(ground, was - climb);
            a.crawlY = y > ground + 1e-3 ? y : undefined;
            a.crawlDir = a.crawlY === undefined ? undefined : -1;
        }
    }

    /**
     * The height a wall crawler stands at on a building: where its archers stand (a keep, a
     * tower: their posts), else CRAWL_ROOF of the model's height. Kept until the structures
     * change (rebuildStructureList).
     */
    private crawlRoofOf(b: Actor): number {
        const known = this.crawlRoofs.get(b);
        if (known !== undefined) return known;
        let top: number | null = null;
        const posts = b.unit.type.garrison?.slots;
        if (posts && posts.length > 0) {
            const spot = strongholdArcherSlotWorld(b.unit, posts[0]!);
            if (spot) top = spot.y - GROUND_UNIT_Y;
        }
        if (top === null) {
            const h = getUnitVisualHeight(b.unit.type.modelId ?? b.unit.type.id) * b.unit.visualMeshScale();
            top = b.footY + CRAWL_ROOF * h;
        }
        this.crawlRoofs.set(b, top);
        return top;
    }

    /**
     * Render: where a wall crawler is shown (`ground`: the terrain under it, seated) — its feet
     * where the sim holds them (Actor.crawlY), eased per frame; its nose tipped straight up a
     * face it climbs, down one it comes down, level again on the top and the ground. Null while
     * it is on the ground and level.
     */
    private crawlPose(a: Actor, ground: number, frameDt: number): { y: number; pitch: number } | null {
        const want = a.crawlY !== undefined ? Math.max(ground, a.crawlY + GROUND_UNIT_Y) : ground;
        const rate = this.statsOf(a).speed * CRAWL_CLIMB_SPEED * 1.5 * frameDt + 1e-4;
        const shown = a.crawlShownY ?? want;
        const y = Math.abs(want - shown) <= rate ? want : shown + Math.sign(want - shown) * rate;
        const pitchWant = (a.crawlDir ?? 0) * CRAWL_PITCH_MAX;
        const pitchNow = a.mesh.rotation.x;
        const turn = CRAWL_PITCH_RATE * frameDt;
        const pitch = Math.abs(pitchWant - pitchNow) <= turn ? pitchWant : pitchNow + Math.sign(pitchWant - pitchNow) * turn;
        if (a.crawlY === undefined && Math.abs(y - ground) < 1e-3 && pitch === 0 && pitchNow === 0) {
            a.crawlShownY = undefined;
            return null;
        }
        a.crawlShownY = y;
        return { y: Math.max(y, ground), pitch };
    }

    /** the way over `wall` from `from`'s side, about where (x, z) is — null: no room at one of its ends */
    private crossingAt(from: Actor, wall: Actor, x: number, z: number, host: Actor | null): Crossing | null {
        const box = this.wallMoveBox(wall, wall.unit.type.wall!, { owner: wall, x0: 0, x1: 0, z0: 0, z1: 0, top: 0 });
        const alongX = box.x1 - box.x0 > box.z1 - box.z0;
        // clear of the towers at its ends
        const inset = 3;
        const near = CLIMB_OFF + (host ? host.radius * 2 + 0.5 : 0);
        const c: Crossing = {
            team: actorTeam(from),
            wall,
            host,
            ax: 0,
            az: 0,
            bx: 0,
            bz: 0,
            top: wall.unit.type.wall!.height * wall.unit.visualHeightScale() * (host ? 0.95 : 0.82), // over the merlons : between them
            footAt: 0,
            wallAt: 0,
            lastAt: -1,
            since: this.elapsed,
            push: 0,
            falls: 0,
            downAt: 0,
            raise: 0,
            raisedStep: -1,
        };
        if (alongX) {
            c.ax = c.bx = Math.max(box.x0 + inset, Math.min(box.x1 - inset, x));
            const before = from.z < wall.z;
            c.az = before ? box.z0 - near : box.z1 + near;
            c.bz = before ? box.z1 + CLIMB_OFF : box.z0 - CLIMB_OFF;
        } else {
            c.az = c.bz = Math.max(box.z0 + inset, Math.min(box.z1 - inset, z));
            const before = from.x < wall.x;
            c.ax = before ? box.x0 - near : box.x1 + near;
            c.bx = before ? box.x1 + CLIMB_OFF : box.x0 - CLIMB_OFF;
        }
        if (host) {
            c.footAt = CLIMB_OFF * 0.7;
            c.wallAt = CLIMB_OFF + host.radius;
        } else {
            // its front face, thicker with its level — or on the walkway's side, the walkway's edge
            const back = (c.ax - c.bx) * detSin(wall.unit.facing) + (c.az - c.bz) * detCos(wall.unit.facing) > 0;
            const depth = wall.unit.type.wall!.halfDepth;
            const face = WALL_FACE + WALL_THICK.front * wallGrown(wall.unit.visualHeightScale() / wall.unit.type.meshScale);
            c.wallAt = CLIMB_OFF + (back ? 0 : Math.max(0, depth - face));
            c.footAt = Math.max(0.2, c.wallAt - c.top * LADDER_LEAN);
        }
        const pad = CLIMB_MAX_RADIUS * 0.95;
        if (insideWallBox(c.ax, c.az, this.routeBoxes, pad) || insideWallBox(c.bx, c.bz, this.routeBoxes, pad)) return null;
        return c;
    }

    /** up to which wall level this pack's ladder reaches: its rune's or talent's; 0 = it has none (asked once a battle) */
    private ladderLevel(unit: Unit): number {
        let max = this.ladderLevels.get(unit.id);
        if (max === undefined) {
            max = ladderReach(unit, this.config.hasTech, this.config.types);
            this.ladderLevels.set(unit.id, max);
        }
        return max;
    }

    /** where `a`'s pack puts its ladder on the way to (x, z); null = it has none, or needs none */
    private ladderSite(a: Actor, x: number, z: number): Crossing | null {
        const max = this.ladderLevel(a.unit);
        if ((max === 0 && this.fallen.length === 0) || !this.climber(a)) return null;
        const had = this.ladders.get(a.unit.id);
        const team = actorTeam(a);
        // its own one still carried, or ones lying on this side of their wall near by
        const own = max > 0 && !had?.done;
        const lying = this.fallen.filter(
            (c) => c.team === team && hypot(c.ax - a.x, c.az - a.z) <= LADDER_PICK_REACH && (a.x - c.wall.x) * (c.ax - c.bx) + (a.z - c.wall.z) * (c.az - c.bz) > 0,
        );
        if (!own && lying.length === 0) return null;
        const pad = a.radius * 0.95;
        const boxes = this.routeBoxesFor(team, false, this.wadeStepOf(a));
        // an archer on a wall, or who hugs it: he is reached from his own side of the stone
        const goal = { x: 0, z: 0 };
        this.outOfWalls(x, z, boxes, pad, goal);
        x = goal.x;
        z = goal.z;
        const kept = had?.site;
        if (kept && kept.wall.alive && !kept.wall.gateOpen && this.crossings.every((c) => c.wall !== kept.wall) && (kept.falls === 0 ? own : lying.includes(kept))) {
            // (whose own way is free goes it)
            return segmentHitsWall(a.x, a.z, x, z, boxes, pad) ? kept : null;
        }
        if (had && !kept && this.elapsed < had.until) return null;
        let site: Crossing | null = null;
        const crossed: { r: WallBox; t: number }[] = [];
        for (const r of boxes) {
            if (!r.owner.unit.type.wall) continue;
            const t = segmentEntry(a.x, a.z, x - a.x, z - a.z, r, pad);
            if (t !== null) crossed.push({ r, t });
        }
        if (crossed.length > 0) {
            crossed.sort((p, q) => p.t - q.t || p.r.owner.index - q.r.owner.index);
            const { r, t } = crossed[0]!;
            const w = r.owner;
            // the ones lying about first, then its own at the wall in the way
            const options = [...lying];
            if (own && !w.unit.type.wall!.gate && actorTeam(w) !== team && w.unit.level <= max && this.crossings.every((c) => c.wall !== w)) {
                const s = this.crossingAt(a, w, a.x + (x - a.x) * t, a.z + (z - a.z) * t, null);
                if (s) options.push(s);
            }
            if (options.length > 0) {
                const view = this.walkView(a);
                let best = this.planWallRoute(a, x, z, pad).len - LADDER_SAVES;
                for (const s of options) {
                    const over = hypot(s.ax - a.x, s.az - a.z) + crossingCost(s) + hypot(x - s.bx, z - s.bz);
                    if (over >= best || !this.spotReached(a, view.own, view.graph, boxes, s.ax, s.az)) continue;
                    best = over;
                    site = s;
                }
            }
        }
        this.ladders.set(a.unit.id, { site, until: this.elapsed + 1, done: had?.done ?? false });
        return site;
    }

    /** ladders at walls: archers posted there push them over, and they fall */
    private stepLadders(dt: number): void {
        this.pushers.clear();
        if (this.fallen.length > 0) {
            // its wall fell: it's of no use
            this.fallen = this.fallen.filter((c) => {
                if (c.wall.alive && !c.wall.gateOpen) return true;
                c.mesh?.removeFromParent();
                return false;
            });
        }
        let down = false;
        for (const c of this.crossings) {
            if (c.host) continue;
            let hands = 0;
            let first: Actor | null = null;
            for (const p of this.actors) {
                if (!p.alive || !p.cover || p.unit.hostUnitId !== c.wall.unit.id || actorTeam(p) === c.team || this.isSpawning(p)) continue;
                if (hands >= 2) break;
                hands++;
                first ??= p;
                this.pushers.set(p, c);
            }
            if (!first) {
                c.push = 0;
                continue;
            }
            c.push += (dt * hands) / LADDER_PUSH_SECONDS;
            if (c.push < 1 - 1e-9) continue;
            down = true;
            c.push = 0;
            c.falls++;
            c.downAt = this.elapsed;
            c.raise = 0;
            for (const a of this.actors) {
                const on = a.climb;
                if (!a.alive || !on || on.cross !== c || (on.jump ? on.t >= LADDER_PART : on.t <= 1 - LADDER_PART)) continue;
                a.fellAt = this.elapsed;
                a.fellFrom = c.top * Math.min(1, Math.max(0, (on.jump ? on.t : 1 - on.t) - CLIMB_FOOT) / (LADDER_PART - CLIMB_FOOT));
                this.endClimb(a);
                const hurt = Math.min(a.hp - 1, a.maxHp * LADDER_FALL_DAMAGE);
                if (hurt > 0) this.applyDamage(first.unit, a, hurt, undefined, 'direct');
            }
        }
        if (!down) return;
        for (const c of this.crossings) {
            if (c.host || c.downAt !== this.elapsed) continue;
            if (c.falls < LADDER_FALLS) this.fallen.push(c);
            else c.mesh?.removeFromParent();
        }
        this.crossings = this.crossings.filter((c) => c.host || c.downAt !== this.elapsed);
        this.crossingsChanged();
        this.ladderNews();
    }

    /** a ladder fell or stands again: every pack thinks again about where it goes up */
    private ladderNews(): void {
        for (const l of this.ladders.values()) if (!l.site) l.until = 0;
    }

    /** a unit at a fallen ladder: up it goes, bit by bit (more hands aren't faster) */
    private raiseLadder(c: Crossing, dt: number): void {
        if (c.raisedStep === this.stepIndex) return;
        c.raisedStep = this.stepIndex;
        c.raise += dt / LADDER_RAISE_SECONDS;
        if (c.raise < 1 - 1e-9) return;
        this.fallen = this.fallen.filter((f) => f !== c);
        c.raise = 0;
        c.downAt = -1;
        c.lastAt = -1;
        c.since = this.elapsed - LADDER_TIP_SECONDS;
        this.crossings.push(c);
        this.crossingsChanged();
        this.ladderNews();
    }

    /** render: ladders on backs, going up, pushed, falling */
    private showLadders(): void {
        for (const c of this.crossings) {
            if (c.host || !c.mesh) continue;
            const up = Math.min(1, (this.elapsed - c.since) / LADDER_TIP_SECONDS);
            poseLadder(c.mesh, up - 0.15 * c.push * c.push);
        }
        for (const c of this.fallen) {
            if (!c.mesh) continue;
            const t = Math.min(1, (this.elapsed - c.downAt) / LADDER_TIP_SECONDS);
            poseLadder(c.mesh, Math.max(0.85 * (1 - t * t), c.raise));
        }
        if (!this.ladderPacks) {
            const packs = new Map<Unit, Actor[]>();
            for (const a of this.actors) {
                if (this.ladderLevel(a.unit) === 0 || !this.climber(a)) continue;
                const list = packs.get(a.unit);
                if (list) list.push(a);
                else packs.set(a.unit, [a]);
            }
            this.ladderPacks = [...packs].map(([unit, actors]) => ({ unit, actors, carrier: actors[0]!, from: 0 }));
        }
        for (const p of this.ladderPacks) {
            const { view } = p.unit;
            if (this.ladders.get(p.unit.id)?.done) {
                showCarriedLadder(view, null);
                continue;
            }
            const size = carriedLadderSize(p.unit.type.collisionRadius);
            const was = p.carrier;
            if (was && !was.alive) {
                // his ladder lies there a moment, then the nearest mate takes it
                if (p.from === 0) p.from = this.elapsed;
                if (this.elapsed - p.from < LADDER_DROPPED_SECONDS) {
                    showCarriedLadder(view, was.mesh, size, true);
                    continue;
                }
                let best: Actor | null = null;
                for (const a of p.actors) {
                    if (a.alive && (!best || hypot(a.x - was.x, a.z - was.z) < hypot(best.x - was.x, best.z - was.z))) best = a;
                }
                p.carrier = best;
                p.from = 0;
            }
            showCarriedLadder(view, p.carrier?.mesh ?? null, size);
        }
    }

    private setUpCrossing(c: Crossing, carrier: Actor): void {
        c.since = this.elapsed;
        this.crossings.push(c);
        this.crossingsChanged();
        // the look of it (render only)
        const dx = c.bx - c.ax;
        const dz = c.bz - c.az;
        const len = hypot(dx, dz);
        const ux = dx / len;
        const uz = dz / len;
        const yaw = detAtan2(ux, uz);
        const view = carrier.unit.view;
        if (c.host) {
            // a tower model lets its own hatch down instead (its fire clip, held while docked: animateActor)
            if (instancedSkinOf(carrier.unit.type.modelId ?? carrier.unit.type.id)?.clips.fire) return;
            // hinged at the tower's front, it lands on the wall
            const off = carrier.radius;
            const m = buildBridge(Math.max(2, Math.abs((c.wall.x - carrier.x) * ux + (c.wall.z - carrier.z) * uz) - off + 0.5));
            m.position.set(carrier.x + ux * off - view.position.x, worldHeightAt(carrier.x, carrier.z) + c.top - view.position.y, carrier.z + uz * off - view.position.z);
            m.rotation.y = yaw;
            c.mesh = m;
        } else {
            const fx = c.ax + ux * c.footAt;
            const fz = c.az + uz * c.footAt;
            const ground = worldHeightAt(fx, fz);
            // (the wall follows the ground under it)
            const rise = worldHeightAt(c.ax + ux * c.wallAt, c.az + uz * c.wallAt) + c.top - ground;
            const m = buildLadder(c.wallAt - c.footAt, Math.max(1, rise));
            m.position.set(fx - view.position.x, ground - view.position.y, fz - view.position.z);
            m.rotation.y = yaw;
            c.mesh = m;
        }
        view.add(c.mesh);
    }

    /** at a crossing's end its way leads over: up it goes, or it waits for its turn */
    private tryClimb(a: Actor, p: RoutePoint): boolean {
        const c = p.climb;
        if (!c || !this.crossings.includes(c) || hypot(p.x - a.x, p.z - a.z) > CLIMB_NEAR) return false;
        const every = c.host ? CLIMB_EVERY_TOWER : CLIMB_EVERY;
        if (this.elapsed - c.lastAt < every - 1e-9) return true;
        // (what a step came too late counts toward the next one)
        c.lastAt = Math.max(c.lastAt + every, this.elapsed - BattleSim.STEP);
        const there = p.x === c.ax && p.z === c.az;
        // (side by side, not one inside the other)
        const side = ((((a.index * 7) % 5) - 2) / 2) * (c.host ? CLIMB_SIDE_TOWER : CLIMB_SIDE);
        const len = hypot(c.bx - c.ax, c.bz - c.az);
        const sx = ((c.bz - c.az) / len) * side;
        const sz = (-(c.bx - c.ax) / len) * side;
        a.climb = { x0: a.x, z0: a.z, x1: (there ? c.bx : c.ax) + sx, z1: (there ? c.bz : c.az) + sz, t: 0, jump: there, cross: c };
        return true;
    }

    private stepClimb(a: Actor, c: NonNullable<Actor['climb']>, dt: number): void {
        const dx = c.x1 - c.x0;
        const dz = c.z1 - c.z0;
        // up a ladder at a climb; through a tower at its own pace, as if it walked
        const speed = c.cross.host ? Math.max(CLIMB_SPEED, this.statsOf(a).speed) : CLIMB_SPEED;
        c.t = Math.min(1, c.t + (dt * speed) / Math.max(1, hypot(dx, dz)));
        const f = c.jump ? climbShare(c.cross, c.t) : 1 - climbShare(c.cross, 1 - c.t);
        a.x = c.x0 + dx * f;
        a.z = c.z0 + dz * f;
        faceToward(a, detAtan2(-dx, -dz), dt);
        if (c.t >= 1) this.endClimb(a);
    }

    private endClimb(a: Actor): void {
        a.climb = undefined;
        a.wallRoute = undefined;
        a.wallRouteUntil = undefined;
        a.wallLineAnswer = undefined;
        a.cachedEnemy = null;
        a.shutUntilStep = undefined;
    }

    /**
     * Aim mode 'siege' (Unit.aimMode): the enemy wall or building it can hit from where it stands
     * — a wall (or tower) its seat marked first, then one with its archers up, then a bare one
     * or a building, the nearest of each; null = none in its reach (it picks as everyone then).
     */
    private siegeAimTarget(from: Actor, canHit: (t: Actor) => boolean): Actor | null {
        const team = actorTeam(from);
        let manned: Set<number> | null = null;
        let best: Actor | null = null;
        let bestRank = Infinity;
        let bestD = Infinity;
        for (const t of this.structures) {
            if (!t.alive || t.gateOpen || actorTeam(t) === team || this.unaimable(t) || !canHit(t)) continue;
            if (!manned) {
                manned = new Set();
                for (const a of this.actors) if (a.alive && a.unit.hostUnitId != null) manned.add(a.unit.hostUnitId);
            }
            // a wall or tower its seat marked first (a markable one is only a target when marked)
            const rank = isMarkable(t.unit.type) && this.targetFor(t, from) ? 0 : manned.has(t.unit.id) ? 1 : 2;
            const d = this.gap2(from, t);
            if (rank < bestRank || (rank === bestRank && (d < bestD || (d === bestD && best !== null && t.index < best.index)))) {
                best = t;
                bestRank = rank;
                bestD = d;
            }
        }
        return best;
    }

    /** what a ram goes for ({@link UnitType.siege}): a marked wall, else the nearest wall or gate, else a building; null = none it can walk to */
    private siegeTarget(from: Actor): Actor | null {
        const view = this.walkView(from);
        const reach = this.statsOf(from).range;
        const kept = from.cachedEnemy;
        const open = (t: Actor): boolean => t.alive && !t.gateOpen && actorTeam(t) !== actorTeam(from);
        const bridge = !!from.unit.type.bridge;
        const room = (t: Actor): boolean => !bridge || this.crossingAt(from, t, from.x, from.z, from) !== null;
        if (kept && kept.unit.type.structure && open(kept) && this.inReachOf(from, kept, reach) && room(kept)) return kept;
        const found: { t: Actor; rank: number; d: number }[] = [];
        this.scanFoes(
            from,
            (t, d) => {
                const type = t.unit.type;
                if (!type.structure || !open(t) || this.unaimable(t)) return;
                if (from.unit.type.bridge && (!type.wall || type.wall.gate || this.crossings.some((c) => c.wall === t))) return;
                // a wall-shop tower (a markable extra) is one of the wall's pieces to it
                if (type.wall || isMarkable(type)) found.push({ t, rank: this.targetFor(t, from) ? 0 : 1, d });
                else if (!type.extra && this.targetFor(t, from)) found.push({ t, rank: 2, d });
            },
            () => Infinity,
        );
        found.sort((p, q) => p.rank - q.rank || p.d - q.d || p.t.index - q.t.index);
        for (const f of found) if (room(f.t) && this.canWalkTo(from, f.t, 0, view)) return f.t;
        return null;
    }

    /**
     * Prefer a sticky attack target: while the cached enemy is still alive and
     * in weapon range, keep shooting it (do not hop to a closer foe). Only
     * re-pick closest when the cache is invalid or the target leaves range.
     * Full searches are still staggered via {@link TARGET_REFRESH_STEPS}.
     * With `anyLayer` the matrix is ignored — used to pick something to walk
     * to and wait at when no attackable enemy is left.
     *
     * Min-range (dead zone): prefer any foe outside the ring (shoot or walk
     * toward). Only return a too-close foe when nothing else is left — the
     * caller then flees. Sticky chase never locks onto a dead-zone target.
     *
     * Uses an expanding-ring spatial search over {@link targetHash} (rebuilt
     * at step start) so cost stays near O(k) instead of O(n) per mech.
     *
     * Foes shut off by walls ({@link canWalkTo}) are passed over, unless already
     * in reach. When all are: the enemy wall in the way ({@link wallToBreach}),
     * looked at again every second, or null — it waits.
     */
    private closestEnemy(from: Actor, anyLayer = false): Actor | null {
        const native = this.nativeTargets(from);
        const wantAir = anyLayer || native.air;
        const wantGround = anyLayer || native.ground;
        if (!wantAir && !wantGround) return null;

        const refresh = (this.stepIndex + from.index) % TARGET_REFRESH_STEPS === 0;
        if (from.shutUntilStep !== undefined) {
            if (this.stepIndex < from.shutUntilStep) return null;
            from.shutUntilStep = undefined;
        }
        const stats = this.statsOf(from);
        const minRange = stats.minRange;
        const inDeadZone = (cached: Actor): boolean => {
            if (minRange <= 0) return false;
            const minReach = minRange + from.radius + cached.radius;
            return this.gap2(from, cached) < minReach * minReach;
        };
        const inWeaponRange = (cached: Actor): boolean => {
            // Swat targets use contact reach only — never full weapon kite-in.
            if (this.airborne(cached) && !native.air) {
                return this.isOpportunisticGroundSwat(from, cached, native);
            }
            if (!this.inReachOf(from, cached, stats.range)) return false;
            if (inDeadZone(cached)) return false;
            // a wall archer seen from the front: the stone is between us — walk round
            if (this.wallBlocksMelee(from, cached)) return false;
            // a hill between us: not a fight we're in — walk, or pick another
            if (!this.attackLineOpen(from, cached)) return false;
            return true;
        };

        // aim mode 'siege' (Unit.aimMode): a wall or building in its reach first — kept while it
        // stands and can be hit, asked again on each refresh (a manned wall may have come in reach)
        if (!anyLayer && from.unit.aimMode === 'siege') {
            const kept = from.cachedEnemy;
            if (!refresh && kept && kept.alive && kept.unit.type.structure && !kept.gateOpen && actorTeam(kept) !== actorTeam(from) && inWeaponRange(kept)) return kept;
            const s = this.siegeAimTarget(from, inWeaponRange);
            if (s) {
                if (from.cachedEnemy !== s) {
                    from.approachOx = 0;
                    from.approachOz = 0;
                    from.approachOffsetUntil = 0;
                }
                from.cachedEnemy = s;
                return s;
            }
        }

        if (!anyLayer) {
            const cached = from.cachedEnemy;
            const cacheOk = cached !== null && this.foeFor(from, cached, native, wantAir, wantGround);
            // (a wall it only breaks for want of a foe: asked again each second whether one can be reached)
            const breaching = cached !== null && cached === from.breachWall && refresh;
            if (cacheOk && !breaching && inWeaponRange(cached)) {
                // engaged: never retarget mid-fight, even on a refresh step
                return cached;
            }
            // Chase sticky between refreshes — but never lock onto a dead-zone
            // foe (that would kite instead of walking to a shootable target).
            if (!refresh && cacheOk && !inDeadZone(cached)) {
                return cached;
            }
        }

        if ((from.unit.type.siege || from.unit.type.bridge) && !anyLayer) {
            const s = this.siegeTarget(from);
            if (s) {
                from.breachWall = s.unit.type.wall ? s : null;
                if (from.cachedEnemy !== s) {
                    from.approachOx = 0;
                    from.approachOz = 0;
                    from.approachOffsetUntil = 0;
                }
                from.cachedEnemy = s;
                return s;
            }
            // a rolling tower fights nobody
            if (from.unit.type.bridge) {
                from.cachedEnemy = null;
                return null;
            }
        }

        // `best` = closest foe outside the dead zone (fire at / walk toward).
        // `bestAny` = closest foe including inside min range — flee fallback
        // only when `best` is empty. For minRange 0 they're always identical.
        let best: Actor | null = null;
        let bestD = Infinity;
        let bestAny: Actor | null = null;
        let bestAnyD = Infinity;
        // foes we'd only fall back on: in range but behind terrain, or one we got stuck on
        let bestAside: Actor | null = null;
        let bestAsideD = Infinity;
        const ranged = rangedWeapon(from.unit.type);
        // the nearest one walls shut it off from
        let bestShut: Actor | null = null;
        let bestShutD = Infinity;
        const walks = this.walksRoundWalls(from);
        let view: WalkView | null = null;
        // a pack-mate among the same corners found every foe shut off a moment ago: only who is in reach counts
        let mates: { region: number; until: number; wall: Actor | null } | null = null;
        let within = Infinity;
        if (walks) {
            view = this.walkView(from);
            const known = view.graph.shut.get(from.unit.id);
            if (known && known.region === view.own && this.stepIndex < known.until && !(known.wall && (!known.wall.alive || known.wall.gateOpen))) {
                mates = known;
                within = (this.weaponRange(from, from, stats.range) + from.radius + RANGE_ELEV_MAX_BONUS + SHUT_SCAN_MARGIN) ** 2;
            }
        }
        const shutOff = (a: Actor, d: number): boolean => {
            if (!view) return false;
            if (view.own >= 0 && !this.airborne(a) && !a.unit.type.wall && view.own === this.regionOf(view.graph, view.boxes, a)) return false;
            const reach = this.reachOf(from, a, stats.range);
            if (d <= reach * reach && !this.wallBlocksMelee(from, a)) return false;
            return mates !== null || !this.canWalkTo(from, a, ranged ? stats.range : 0, view);
        };

        this.scanFoes(
            from,
            (a, d) => {
                // (the wall it breaks is no foe to choose: chosen below, when there is none)
                if (a === from.breachWall && !this.targetFor(a, from)) return;
                if (!this.foeFor(from, a, native, wantAir, wantGround)) return;
                if (d < bestAnyD || (d === bestAnyD && bestAny !== null && a.index < bestAny.index)) {
                    bestAnyD = d;
                    bestAny = a;
                }
                if (minRange > 0) {
                    const minReach = minRange + from.radius + a.radius;
                    if (d < minReach * minReach) return; // dead zone — not a walk/shoot pick
                }
                const closer = d < bestD || (d === bestD && best !== null && a.index < best.index);
                let aside = from.shunTarget === a && from.shunUntil > this.elapsed;
                // the line-of-fire check only matters for a foe that would become the pick
                if (!aside && ranged && closer) {
                    const outer = this.weaponRange(from, a, stats.range) + from.radius + a.radius + RANGE_ELEV_MAX_BONUS;
                    if (d <= outer * outer) {
                        const reach = this.reachOf(from, a, stats.range);
                        aside = d <= reach * reach && !this.attackLineOpen(from, a);
                    }
                }
                // a flamethrower goes round the stone in its line; with no way round, its foe is shut off
                if (aside && view && from.unit.type.flame && (mates !== null || !this.canWalkTo(from, a, 0, view))) {
                    if (d < bestShutD || (d === bestShutD && bestShut !== null && a.index < bestShut.index)) {
                        bestShutD = d;
                        bestShut = a;
                    }
                    return;
                }
                if (aside) {
                    if (d < bestAsideD || (d === bestAsideD && bestAside !== null && a.index < bestAside.index)) {
                        bestAsideD = d;
                        bestAside = a;
                    }
                    return;
                }
                if (closer) {
                    if (shutOff(a, d)) {
                        if (d < bestShutD || (d === bestShutD && bestShut !== null && a.index < bestShut.index)) {
                            bestShutD = d;
                            bestShut = a;
                        }
                        return;
                    }
                    bestD = d;
                    best = a;
                }
            },
            () => Math.min(bestD, within),
        );
        // Prefer outside-dead-zone (shoot or approach); only then kite the
        // closest too-close foe.
        let result: Actor | null = best ?? bestAside ?? bestAny;
        // nothing clear to shoot, but a foe in reach behind an enemy wall: the wall is the target
        // (a beam may hold it too: beamHolds)
        // — not a flame's: it only scorches stone, and walks round instead
        if (!best && bestAside && ranged && !anyLayer && native.ground && !from.unit.type.flame && !from.unit.type.wallCrawler) {
            result = this.wallInTheWay(from, bestAside, stats.range, minRange) ?? result;
        }
        let breach: Actor | null = null;
        // (read through a cast: TypeScript doesn't see the visitor's assignments)
        const shut = bestShut as Actor | null;
        if (view && !best && !bestAside && (shut || mates)) {
            let known = mates;
            if (!known && shut) {
                const goal = this.approachGoal(from, shut);
                if (this.ladderSite(from, shut.x, shut.z)) {
                    // its ladder goes up in the way
                    result = shut;
                } else if (this.planWallRoute(from, goal.x, goal.z, from.radius * 0.95).next !== null) {
                    // the planner finds a way after all (a squeeze the corners don't show)
                    result = shut;
                } else {
                    // (each pack asks again in its own step)
                    const until = this.stepIndex + TARGET_REFRESH_STEPS - ((this.stepIndex + from.unit.id) % TARGET_REFRESH_STEPS);
                    known = { region: view.own, until, wall: this.wallToBreach(from, shut, view) };
                    view.graph.shut.set(from.unit.id, known);
                }
            }
            if (known) {
                // (a wall crawler breaks no wall: shut off by water, it waits)
                breach = from.unit.type.wallCrawler ? null : known.wall;
                // too close to shoot: still backs away
                const near = bestAny as Actor | null;
                const close = minRange > 0 && near !== null && bestAnyD < (minRange + from.radius + near.radius) ** 2;
                result = breach ?? (close ? near : null);
                // (each in its own step, as the searches)
                if (!result) from.shutUntilStep = this.stepIndex + TARGET_REFRESH_STEPS - ((this.stepIndex + from.index) % TARGET_REFRESH_STEPS);
            }
        }
        // the nearest one is round a wall: perhaps another is nearer on foot
        const first = best as Actor | null;
        if (view && first && result === first && !anyLayer && !first.unit.type.wall && !this.airborne(first)) {
            const reach = this.reachOf(from, first, stats.range);
            if (bestD > reach * reach) {
                const shoots = ranged ? stats.range : 0;
                result = this.nearestOnFoot(from, first, bestD, shoots, view, (t) => t !== from.breachWall && from.shunTarget !== t && this.foeFor(from, t, native, wantAir, wantGround) && !inDeadZone(t));
            }
        }
        from.breachWall = breach;
        if (!anyLayer) {
            if (from.cachedEnemy !== result) {
                from.approachOx = 0;
                from.approachOz = 0;
                from.approachOffsetUntil = 0;
            }
            from.cachedEnemy = result;
        }
        return result;
    }

    /** the yaw a beam leaves `caster` at toward `t` — a wall: its stone's nearest stretch */
    private beamYaw(caster: Actor, t: Actor): number {
        const p = this.aimAt(t, caster.x, caster.z, true);
        return detAtan2(-(p.x - caster.x), -(p.z - caster.z));
    }

    /**
     * Whether a beam's lock on `t` holds this step: still a foe ({@link foeFor}) —
     * or the enemy wall blocking its target, which it goes for ({@link wallInTheWay}) —
     * in reach, inside the fire cone (`yawHalf`, the prism's) and nothing —
     * hill, building, wall — between them.
     */
    private beamHolds(
        caster: Actor,
        t: Actor,
        native: { ground: boolean; air: boolean },
        stats: ResolvedStats,
        yawHalf?: number,
    ): boolean {
        const blocking = !!t.unit.type.wall && t === caster.cachedEnemy && t.alive && actorTeam(t) !== actorTeam(caster);
        if (!(blocking || this.foeFor(caster, t, native)) || !this.inReachOf(caster, t, stats.range)) return false;
        if (yawHalf != null && Math.abs(deltaAngle(caster.facing, this.beamYaw(caster, t))) > yawHalf) return false;
        return this.rayLineOpen(caster, t);
    }

    /**
     * The nearest foe a beam can lock onto now ({@link beamHolds}), other than
     * those it already holds (`exclude`) — the wizard's and the prism's extra
     * channels (Mass Binding) fill from here.
     */
    private closestBeamTarget(
        caster: Actor,
        native: { ground: boolean; air: boolean },
        stats: ResolvedStats,
        exclude: readonly Actor[] = [],
        yawHalf?: number,
    ): Actor | null {
        // no foe whose centre lies past this can be in reach ({@link reachOf}
        // at its most: the better layer's range, the biggest body, the full
        // high-ground bonus) — an idle beam stops its search there
        const far = this.maxWeaponRange(caster, stats.range) + caster.radius + this.targetHashMaxRadius + RANGE_ELEV_MAX_BONUS;
        const far2 = far * far;
        let best: Actor | null = null;
        let bestD = Infinity;
        this.scanFoes(
            caster,
            (a, d) => {
                const closer = d < bestD || (d === bestD && best !== null && a.index < best.index);
                if (!closer || exclude.includes(a)) return;
                if (!this.beamHolds(caster, a, native, stats, yawHalf)) return;
                bestD = d;
                best = a;
            },
            () => Math.min(bestD, far2),
        );
        return best;
    }

}
