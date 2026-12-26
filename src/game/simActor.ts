import type { Crossing, RoutePoint, StoneState } from './sim';
import type { Group } from 'three';
import { FIRE_TINT_NORMAL, FIRE_TINT_NOSCAR } from './fire';
import type { SeatId } from './seats';
import type { RallyRoute } from './tactics';
import { type BattleTeam, type DeathWear, type Unit, type UnitType, type WallCover } from './units';
import type { TypeRegistry } from './content/typeRegistry';

export interface Actor {
    unit: Unit;
    mesh: Group;
    x: number;
    z: number;
    /** position one sim step ago — the render interpolation baseline */
    prevX: number;
    prevZ: number;
    /** interpolated render position (updated in syncMeshes) — use for anything on screen */
    rx: number;
    rz: number;
    hp: number;
    /** leveled max hp (grows on mid-battle level-ups) */
    maxHp: number;
    /**
     * Absorb pool that soaks ranged damage before {@link hp} (Aegis tech /
     * Bulwark rune). 0 = no shield, or spent. A hit that would overkill the
     * shield is fully absorbed — HP is only touched by the NEXT hit.
     */
    shieldHp: number;
    /** full shield pool (equals {@link maxHp} when shielded, else 0) */
    shieldMaxHp: number;
    cooldown: number;
    alive: boolean;
    /** ground collision circle */
    radius: number;
    /** stable index for deterministic tie-breaks */
    index: number;
    /** seconds the unit still counts as "under attack" (shows its HP bar) */
    hurtTimer: number;
    /** flight altitude (0 for ground units) — air collides with nothing on the ground */
    altitude: number;
    /** altitude one sim step ago — Fire Bolt / flyer render lerp */
    prevAltitude: number;
    /**
     * world Y of the actor's feet this step: terrain support for ground units,
     * absolute air altitude for flyers. Projectiles aim at / hit relative to this.
     */
    footY: number;
    /** rocket extras: the enemy being homed onto once launched */
    rocketTarget: Actor | null;
    /** sim time until which this mech ignores tower-destruction debuffs (ballista aura) */
    goldenUntil: number;
    /**
     * Legacy storm-bolt timer — storm now hexes via {@link empUntil}.
     * Kept so actor shape stays stable for saves / replays.
     */
    stormDebuffUntil: number;
    /** battle time when flank spawn finishes (0 = already spawned) */
    spawnUntil: number;
    /** took damage during flank spawn — hp no longer auto-ramps */
    spawnDamaged: boolean;
    /** personal rally-route destination (null = default seek-enemy AI) */
    pathDestX: number | null;
    pathDestZ: number | null;
    /** next rally waypoint after {@link pathDestX}/{@link pathDestZ} (end after mid) */
    pathNextX: number | null;
    pathNextZ: number | null;
    /** which {@link RallyRoute.id} this path order came from (null when not on a route) */
    pathRouteId: number | null;
    /** seconds without getting closer to the rally destination */
    pathStuck: number;
    /** closest approach to pathDest so far */
    pathBestDist: number;
    /**
     * Route round walls (see wallWaypoint): the corner it heads for, the goal
     * it was planned for, and the sim time it is planned again. Absent until
     * a wall first stands in its way; null waypoint = no way round.
     */
    wallRoute?: RoutePoint | null;
    wallRouteGoalX?: number;
    wallRouteGoalZ?: number;
    wallRouteUntil?: number;
    /** the walls' layout its way round was planned for (see BattleSim.routeEpoch) */
    wallRouteEpoch?: number;
    /**
     * The last answer of wallWaypoint (a corner, or null: straight on), the goal it was for and
     * the step it was asked in — reused for a few steps (see WALL_LINE_EVERY_STEPS).
     */
    wallLineAnswer?: RoutePoint | null;
    wallLineGoalX?: number;
    wallLineGoalZ?: number;
    /**
     * A gate (wall.gate): open this step — one of its own side's walkers is at it
     * (GATE_OPEN_NEAR), or was until GATE_OPEN_HOLD ago, or it was open and
     * someone still stands in its doorway. Open, it lets everyone through, the
     * enemy too; shut, only its own side. The doors (gateDoors.ts) swing with it.
     */
    gateOpen?: boolean;
    /** a gate: sim time until which it stays open without anyone at it */
    gateOpenUntil?: number;
    /**
     * A stone gate (UnitType.wall.stoneGate): how far its leaves stand open, 0…1 — slowly (GATE_STONE_OPEN_S, _CLOSE_S), for
     * its own side's huge units (UnitType.gateHuge). They pass only at 1, and wait until then;
     * while it is above 0 the gate is open to everyone else, the enemy too.
     */
    gateLift?: number;
    /** …when that was last worked out (sim time) */
    gateLiftAt?: number;
    /** …and the huge units in its doorway (by index): it can't shut on them, and they walk on */
    gateHugeIn?: number[];
    /**
     * Posted on a wall's walkway: what the wall does for it (UnitType.wall.posts.cover).
     * Set at battle start from its host.
     */
    cover?: WallCover;
    /**
     * Posted up on a building or a carrier (a keep's battlements, a tower's top, the
     * oliphant's basket): out of reach of melee from the ground — only ranged
     * weapons and flyers go for it. Set at battle start from its host.
     */
    perched?: boolean;
    /**
     * Riding a carrier (UnitType.mount, the oliphant's basket): its seat there — carried along
     * each step ({@link BattleSim.carryRiders}). Set at battle start from its host.
     */
    /** `hostFacing`: the host's facing when last carried — its turn since is the rider's too */
    ride?: { host: Actor; slot: number; hostFacing: number };
    /** last sim-step displacement — used to lead ballistic shots */
    mvX: number;
    mvZ: number;
    /**
     * Sim-owned yaw (rest forward −Z). Eased toward the seek/aim direction at
     * {@link UnitType.turnRate}; mesh.rotation.y mirrors this each step.
     */
    facing: number;
    /** Facing one sim step ago — render-lerped with {@link facing} like xz. */
    prevFacing: number;
    /** {@link UnitType.fireRoot}: rooted (no walking, not shoved) until this sim time */
    rootedUntil?: number;
    /** a heal-pulse talent (TechDef.healPulse): when it blesses next, and when it last did (render: the prayer) */
    healNextAt?: number;
    healCastAt?: number;
    /** render: the blessing whose prayer was last played */
    healCastShown?: number;
    /** a {@link UnitType.vehicle}'s turret yaw (world, like facing); others keep it = facing */
    turretYaw: number;
    prevTurretYaw: number;
    /** a vehicle's crush: the last time it hit each big enemy (by actor index) */
    crushHitAt?: Map<number, number>;
    /** a trampler's lost speed (UnitType.trample): 0 = full, won back over time */
    trampleSlow?: number;
    /** a wall crawler off the ground (UnitType.wallCrawler, the sim's stepCrawl): its feet's height, unset on the ground */
    crawlY?: number;
    /** …climbing up a face (1), down one (−1), or walking (0 / unset) */
    crawlDir?: number;
    /** where it meant to go this step, before the crowd shoved it (the sim's stepCrawl) */
    crawlWantX?: number;
    crawlWantZ?: number;
    /** render: the height it is shown at (eased toward crawlY) */
    crawlShownY?: number;
    /** × damage taken while dug in — set at battle start for a pack that owns a burrow talent (TechDef.burrow); unset = it doesn't dig */
    digTaken?: number;
    /**
     * a ward dome it carries (TechDef.carriedShield, set at battle start): soaks shots and spells
     * from outside like a Shield extra's, its pool `hp` until it breaks (0 = broken)
     */
    dome?: { radius: number; height: number; hp: number; maxHp: number };
    /**
     * The siege engine it follows (escort.ts, set at battle start): it walks at `escortU` along
     * the engine and `escortV` across it (its own frame, behind it), till it is let go (escortGoal).
     */
    escortHost?: Actor;
    escortU?: number;
    escortV?: number;
    /** the wall or gate its ram goes for: once that is down (or open), it goes through */
    escortWall?: Actor;
    /** since when its engine has had no wall to go for (escortGoal) */
    escortIdleSince?: number;
    /** it digs along under the ground now (sim) */
    burrowed?: boolean;
    /** when it last came up (sim time): it fights only once it is out (BattleSim.stepBurrow) */
    digUpAt?: number;
    /** when it last fought or wanted to (sim time): it stays up a moment after */
    digFightAt?: number;
    /** render: how far it is sunk in, 0 up … 1 dug in (eased toward burrowed); when it last threw up earth */
    digShown?: number;
    digDirtAt?: number;
    /** render: when digShown was last eased */
    digClock?: number;
    /** render: a breathing flyer's nose dipped toward where its breath comes down (rad, eased), and when last eased */
    breathPitch?: number;
    breathPitchAt?: number;
    /** a charger's momentum (UnitType.charge): 0 standing … 1 at full gallop */
    chargeMomentum?: number;
    /** a vehicle's last scrape against a wall or building (bricks fall every SCRAPE_BRICKS_EVERY) */
    scrapeAt?: number;
    /** sticky attack target — held while in range; closest search when not */
    cachedEnemy: Actor | null;
    /**
     * Render-only (a pitching turret, ModelSpec.turret.pitch): its last shot — at whom, how much
     * steeper it left than the straight line to them (the lob), the muzzle's height over the feet —
     * and the pitch it shows now
     */
    shotAim?: { target: Actor; lob: number; muzzleUp: number };
    shownPitch?: number;
    shownPitchAt?: number;
    /** UnitType.impaleKills: sim time until its tusks are free again (one body at a time). Render-only */
    goreBusyUntil?: number;
    /** walls shut off every foe: the enemy wall in its way, which it attacks until a foe can be reached (see closestEnemy) */
    breachWall?: Actor | null;
    /** on its way over a wall: from where to where, how much of it is done (0–1), and whether it jumps down at the end (not on the way back) */
    climb?: { x0: number; z0: number; x1: number; z1: number; t: number; jump: boolean; cross: Crossing };
    /** strafing (UnitType.strafe): flying straight on past its target before it comes round again */
    strafeOut?: boolean;
    /** strafing: the way it is coming round (1 / −1) while the target is still well behind */
    strafeTurn?: number;
    /** attack runs (UnitType.strafe.runs): 0 hunting up high, 1 on a run (it may breathe), 2 pulling out; the run's target; when it may hunt again */
    runPhase?: number;
    runTarget?: Actor | null;
    runOutUntil?: number;
    /** hunting too near its prey to line up: off away from it, out to its run-in first */
    runAway?: boolean;
    /** attack runs fly with inertia: how fast it turns now (rad/s), climbs now (world/s, − = down), and its speed now (× its stat) */
    turnVel?: number;
    /** when its run began (sim time; it ends by UnitType.strafe.runs.maxRun) */
    runSince?: number;
    climbVel?: number;
    speedNow?: number;
    /** render: its roll into a turn (rad, eased) */
    bankShown?: number;
    /** a flyer frozen solid (applyFrost): the height it flew at (it climbs back to it once thawed), and how fast it is falling now */
    iceFallAlt?: number;
    iceFallVel?: number;
    /**
     * Flung out of a bursting body (UnitType.deathSpawn): flying, height `y` over the ground
     * (`prevY` the step before, for the render), until it lands it does nothing else
     */
    burst?: { vx: number; vz: number; vy: number; y: number; prevY: number };
    /** a rolling tower standing at a wall */
    docked?: boolean;
    /** drowned (sim time): died in water deeper than half its height; its body sinks, then floats up */
    drownFrom?: number;
    /** the ice melted under it, in water it can stand in: it does nothing until then (sim time) — "oh, I'm in the water" */
    dazedUntil?: number;
    /** render: the ground height it is shown at, and how fast it is falling to the ground there (a sudden drop) */
    shownGroundY?: number;
    fallSpeed?: number;
    fallClock?: number;
    /** it fell with a ladder (sim time), from how high (render) */
    fellAt?: number;
    fellFrom?: number;
    /** …and no such wall either: it waits, and looks again from this step on */
    shutUntilStep?: number;
    /**
     * This battle's target marks (see Unit.targetBy), when they differ from
     * the unit's — the auto-marks of a walled-in side. Unset = the unit's own.
     */
    targetBy?: (boolean | undefined)[];
    /** approach lane: world offset from {@link cachedEnemy} center after a same-target crowd push */
    approachOx: number;
    approachOz: number;
    /** sim time until the approach lane expires (0 = none) */
    approachOffsetUntil: number;
    /** sim time the terrain last bent this unit's walk or blocked its shot */
    terrainHinderedAt: number;
    /** flips which way a steep face is skirted (toggled when stuck) */
    slideFlip: boolean;
    /** progress tracking for {@link BattleSim.trackProgress} */
    progressTarget: Actor | null;
    progressBest: number;
    progressAt: number;
    /** a target this unit got stuck on — passed over until shunUntil */
    shunTarget: Actor | null;
    shunUntil: number;
    /** burn DoT: sim time when it expires (0 = not burning) */
    burnUntil: number;
    /** burn damage per second while burnUntil > elapsed */
    burnDps: number;
    /**
     * Seconds stood in ground fire (0 … {@link FIRE_RAMP_SECONDS}): the fire's burn ramps up with
     * it, so a unit just passing through barely gets hurt. Counts back down outside the fire.
     */
    fireExposure: number;
    /**
     * Hex / EMP: researched talents stop applying until this sim time.
     * Innate talents still work; its runes (stats, elements, Bulwark) are off too. 0 = not hexed.
     */
    empUntil: number;
    /** move-speed multiplier while {@link empUntil} is active (typically 0.6) */
    empSpeedMult: number;
    /** acid debuff: takes CORRODE_TAKEN_MULT damage while this > elapsed */
    corrodedUntil: number;
    /**
     * Frost: frozen solid (can't move or attack, takes FROZEN_TAKEN_MULT) while this > elapsed.
     * Then chilled — slowed by {@link chillSpeedMult}, and not to be frozen again — until
     * {@link chillUntil}. See BattleSim.applyFrost.
     */
    frozenUntil: number;
    chillUntil: number;
    chillSpeedMult: number;
    /** summons: sim time this mech materializes (0 = was there from the start) */
    appearAt: number;
    /** false while a summon is still dormant (not alive, hidden, untargetable) */
    appeared: boolean;
    /**
     * Battle-only allegiance override (wizard convert). Null = use {@link Unit.team}.
     * Cleared when the BattleSim is discarded — deploy ownership stays unchanged.
     */
    allegiance: BattleTeam | null;
    /** seat that owns this mech while {@link allegiance} is set */
    allegianceSeat: number;
    /** sticky convert-ray victim (wizard second weapon) — primary / FX compat */
    convertTarget: Actor | null;
    /** multi-bind convert channels (Mass Binding); {@link convertTarget} mirrors [0] */
    convertTargets: Actor[];
    /** accumulated convert progress (0..hp); flips when ≥ current hp */
    convertProgress: number;
    /** who is currently channeling a convert ray onto this mech (for the UI bar) */
    convertBy: Actor | null;
    /** seconds left before this caster may start another convert channel */
    convertCooldown: number;
    /**
     * Render tip of an active convert beam (world). When a ward blocks the
     * line of sight this sits on the dome skin; otherwise on the victim.
     * Valid only while {@link convertRayActive}.
     */
    convertRayTipX: number;
    convertRayTipY: number;
    convertRayTipZ: number;
    /** true this sim step while the convert beam is on (incl. shield-blocked) */
    convertRayActive: boolean;
    /**
     * A lightning caster's last volley had bolts to spare while more foes stood just past its
     * reach: it walks on (still firing) until they come in, or its target is at
     * {@link LIGHTNING_PRESS_KEEP} of its reach.
     */
    lightningPress: boolean;
    /**
     * Sticky ramp-beam locks (Mass Binding → multiple). Parallel
     * {@link rampBeamLockTs}; {@link rampBeamTarget} mirrors [0].
     */
    rampBeamTargets: Actor[];
    /** Seconds of unbroken lock per {@link rampBeamTargets} entry. */
    rampBeamLockTs: number[];
    /** Primary sticky ramp-beam victim (null = hunting); mirrors targets[0]. */
    rampBeamTarget: Actor | null;
    /** where each {@link rampBeamTargets} / {@link convertTargets} entry is hit, x y z per entry (a wall: its nearest stretch) — for the render */
    beamAims: number[];
    /** flamethrower ({@link UnitType.flame}): battle time the current stream's flame begins (after the brace), −1 = not pouring */
    flameStart: number;
    /** battle time the last stream stopped — the render lets its jet die back */
    flameEndAt: number;
    /** true this step while the flame pours out; {@link flameYaw} is then the cone's centre (sim yaw) */
    flameActive: boolean;
    flameYaw: number;
    /** the blast's reach this battle (range with talents) — for the render's flame jet */
    flameRange: number;
    /** how far out the head's target is (centre to its near side, capped at the reach): where the flame comes down */
    flameDist: number;
    /** the round splash around the landing spot (flameShape) — for the render */
    flameSplash: number;
    /** ground-fire stamps this stream has laid so far (a talent's `fire.ground`) */
    flameStamps: number;
    /** scorch marks this stream has left so far (render wear) */
    flameScorches: number;
    /** seconds the flame has been coming down (paces the scorch marks and ground-fire stamps) */
    flameLandT: number;
    /** battle time it last poured (−1 never) — its flame is still out there until it has come down */
    flameLastOn: number;
    /** ring of what left the mouth each step: on (1/0), yaw, landing distance — see recordFlame */
    flameHist: number[];
    flameHistAt: number;
    /**
     * Attack windup: damage (melee) or volley (ranged) waiting to resolve
     * ({@link UnitType.meleeHitDelay}). 0 = none pending. Anim starts on
     * cooldown bump; the hit / shot resolves later.
     */
    meleePendingDamage: number;
    /** sim {@link elapsed} when {@link meleePendingDamage} should apply */
    meleePendingAt: number;
    /** {@link Actor.index} of the swing's / shot's focus target */
    meleePendingFocus: number;
    /**
     * Center distance to hold while peeling after a ground melee hit
     * ({@link UnitType.meleeRetreat}). 0 = not retreating.
     */
    meleeRetreatGoal: number;
    /**
     * Free-flight pierce loop: 0 chase → 1 pass (locked heading) → 2 coast
     * behind → 3 reorient (det-random yaw) → chase.
     */
    flyPassPhase: number;
    /** sim time when coast ends / turn may finish (phase-dependent) */
    flyPassUntil: number;
    /** locked pass heading (xz unit) while piercing */
    flyPassHx: number;
    flyPassHz: number;
    /** already dealt touch damage on this pass */
    flyPassStruck: boolean;
    /** desired yaw while reorienting */
    flyPassTurnYaw: number;
    /**
     * Free-flight nose pitch (rad, + = climb). Eased toward chase aim; mesh
     * mirrors this. Layer flyers leave at 0.
     */
    flightPitch: number;
    /** {@link flightPitch} one sim step ago — render-lerped */
    prevFlightPitch: number;
    /** render-only: fire recoil 0..1, decays each frame (never read by the sim step) */
    recoil?: number;
    /** render-only: blast shove xz (stones / meteor / hammer), decays each frame */
    impulseX?: number;
    impulseZ?: number;
    /**
     * Render-only: accumulated procedural gait phase (rad). Advanced every
     * render frame from wall time × speed ratio × walkCadence (smooth at display Hz).
     */
    gaitPhase?: number;
    /** render-only: last animateActor timeSeconds used to integrate gaitPhase */
    gaitTime?: number;
    /** render-only: last frame's cooldown, to detect a fresh shot */
    prevCooldown?: number;
    /** render-only: cooldown seen falling since the last shot (engaged) / fire clip already started for it */
    skinCountingDown?: boolean;
    skinFireStarted?: boolean;
    /** render-only: sim elapsed when a flying cleave slam started */
    stompAt?: number;
    /** render-only: ram an air target instead of planting on the lawn */
    stompAir?: boolean;
    /** render-only: flyer he is ramming (mesh follows while alive) */
    stompVictim?: Actor;
    /** render-only: world crash point for an air ram */
    stompTx?: number;
    stompTy?: number;
    stompTz?: number;
}

// (a class, not an object literal: one of more than 128 fields is a dictionary to the JS engine, and
// so is one that gets many added while fighting — every read in the battle then takes twice as long)
interface ActorRecord extends Actor {}
class ActorRecord {
    constructor(init: {
    unit: Unit;
    mesh: Group;
    x: number;
    z: number;
    maxHp: number;
    shieldMax: number;
    cooldown: number;
    index: number;
    /** also the starting foot height — callers that need the real ground re-derive it (feetY) */
    altitude: number;
    facing: number;
}) {
        this.unit = init.unit;
        this.mesh = init.mesh;
        this.x = init.x;
        this.z = init.z;
        this.prevX = init.x;
        this.prevZ = init.z;
        this.rx = init.x;
        this.rz = init.z;
        this.hp = init.maxHp;
        this.maxHp = init.maxHp;
        this.shieldHp = init.shieldMax;
        this.shieldMaxHp = init.shieldMax;
        this.cooldown = init.cooldown;
        this.alive = true;
        this.radius = init.unit.type.collisionRadius;
        this.index = init.index;
        this.hurtTimer = 0;
        this.altitude = init.altitude;
        this.prevAltitude = init.altitude;
        this.footY = init.altitude;
        this.rocketTarget = null;
        this.goldenUntil = 0;
        this.stormDebuffUntil = 0;
        this.spawnUntil = 0;
        this.spawnDamaged = false;
        this.pathDestX = null;
        this.pathDestZ = null;
        this.pathNextX = null;
        this.pathNextZ = null;
        this.pathRouteId = null;
        this.pathStuck = 0;
        this.pathBestDist = Infinity;
        this.mvX = 0;
        this.mvZ = 0;
        this.facing = init.facing;
        this.prevFacing = init.facing;
        this.turretYaw = init.facing;
        this.prevTurretYaw = init.facing;
        this.cachedEnemy = null;
        this.approachOx = 0;
        this.approachOz = 0;
        this.approachOffsetUntil = 0;
        this.terrainHinderedAt = -1e9;
        this.slideFlip = false;
        this.progressTarget = null;
        this.progressBest = Infinity;
        this.progressAt = 0;
        this.shunTarget = null;
        this.shunUntil = 0;
        this.burnUntil = 0;
        this.burnDps = 0;
        this.fireExposure = 0;
        this.empUntil = 0;
        this.empSpeedMult = 1;
        this.corrodedUntil = 0;
        this.frozenUntil = 0;
        this.chillUntil = 0;
        this.chillSpeedMult = 1;
        this.appearAt = 0;
        this.appeared = true;
        this.allegiance = null;
        this.allegianceSeat = init.unit.seat;
        this.convertTarget = null;
        this.convertTargets = [];
        this.convertProgress = 0;
        this.convertBy = null;
        this.convertCooldown = 0;
        this.convertRayTipX = 0;
        this.convertRayTipY = 0;
        this.convertRayTipZ = 0;
        this.convertRayActive = false;
        this.lightningPress = false;
        this.rampBeamTargets = [];
        this.rampBeamLockTs = [];
        this.rampBeamTarget = null;
        this.beamAims = [];
        this.flameStart = -1;
        this.flameEndAt = -1;
        this.flameActive = false;
        this.flameYaw = 0;
        this.flameRange = 0;
        this.flameDist = 0;
        this.flameSplash = 0;
        this.flameStamps = 0;
        this.flameScorches = 0;
        this.flameLandT = 0;
        this.flameLastOn = -1;
        this.flameHist = [];
        this.flameHistAt = 0;
        this.meleePendingDamage = 0;
        this.meleePendingAt = 0;
        this.meleePendingFocus = 0;
        this.meleeRetreatGoal = 0;
        this.flyPassPhase = 0;
        this.flyPassUntil = 0;
        this.flyPassHx = 0;
        this.flyPassHz = -1;
        this.flyPassStruck = false;
        this.flyPassTurnYaw = 0;
        this.flightPitch = 0;
        this.prevFlightPitch = 0;
        // the optional ones too, so none is added later (see above)
        this.wallRoute = undefined;
        this.wallRouteGoalX = undefined;
        this.wallRouteGoalZ = undefined;
        this.wallRouteUntil = undefined;
        this.wallRouteEpoch = undefined;
        this.wallLineAnswer = undefined;
        this.wallLineGoalX = undefined;
        this.wallLineGoalZ = undefined;
        this.gateOpen = undefined;
        this.gateOpenUntil = undefined;
        this.gateLift = undefined;
        this.gateLiftAt = undefined;
        this.gateHugeIn = undefined;
        this.cover = undefined;
        this.perched = undefined;
        this.ride = undefined;
        this.rootedUntil = undefined;
        this.crushHitAt = undefined;
        this.scrapeAt = undefined;
        this.breachWall = undefined;
        this.climb = undefined;
        this.strafeOut = undefined;
        this.strafeTurn = undefined;
        this.docked = undefined;
        this.fellAt = undefined;
        this.fellFrom = undefined;
        this.shutUntilStep = undefined;
        this.targetBy = undefined;
        this.recoil = undefined;
        this.impulseX = undefined;
        this.impulseZ = undefined;
        this.gaitPhase = undefined;
        this.gaitTime = undefined;
        this.prevCooldown = undefined;
        this.skinCountingDown = undefined;
        this.skinFireStarted = undefined;
        this.stompAt = undefined;
        this.stompAir = undefined;
        this.stompVictim = undefined;
        this.stompTx = undefined;
        this.stompTy = undefined;
        this.stompTz = undefined;
    }
}

/**
 * A fresh battle actor: where it stands, its health, first cooldown, index,
 * altitude and facing come from the caller (battle start or a mid-battle
 * spawn); every other runtime field starts at its rest value. One constructor for
 * both, so a new Actor field can't get two different start values.
 */
export function newActor(init: {
    unit: Unit;
    mesh: Group;
    x: number;
    z: number;
    maxHp: number;
    shieldMax: number;
    cooldown: number;
    index: number;
    /** also the starting foot height — callers that need the real ground re-derive it (feetY) */
    altitude: number;
    facing: number;
}): Actor {
    return new ActorRecord(init);
}

/** Combat team for targeting / scoring — honors mid-battle converts. */
export function actorTeam(a: Actor): BattleTeam {
    return a.allegiance ?? a.unit.team;
}

/** Combat seat while converted, else deploy seat. */
export function actorSeat(a: Actor): number {
    return a.allegiance !== null ? a.allegianceSeat : a.unit.seat;
}

/**
 * Does this pack get a {@link Actor.shieldHp} pool? Granted by the Bulwark
 * rune or the Aegis tech (which `hasTech` resolves including innate techs).
 *
 * Never to a summoned pack. Summons carry the caster's seat and a real type
 * id, so the Aegis the seat researched for that type used to apply to them —
 * Summon Crow Riders handed two free, battle-only, level-1 flocks a shield
 * worth their whole HP bar. The Bulwark rune already never reached them (no
 * spawn path copies `items`), so this only brings the tech into line.
 */
export function hasShieldHp(
    unit: Unit,
    hasTech: (seat: SeatId, typeId: string, techId: string) => boolean,
    types: TypeRegistry,
): boolean {
    if (unit.summoned) return false;
    for (const id of unit.items) {
        if (types.rune(id)?.grantsShieldHp) return true;
    }
    return types.talentsOf(unit.type).some((t) => t.grantsShieldHp && hasTech(unit.seat, unit.type.id, t.id));
}

/**
 * How a hit interacts with {@link Actor.shieldHp}:
 * - `shielded`: soaked by the shield first (projectiles, splash)
 * - `direct`: ignores the shield entirely (melee contact, convert ray, and any
 *   attack from a {@link UnitType.piercesShield} type). DoT never routes
 *   through applyDamage at all, so burn / acid / poison are direct by nature.
 */
export type DamageChannel = 'shielded' | 'direct';

/** how long a hit keeps the HP bar visible */
export const HURT_BAR_SECONDS = 1.5;

/** a bullet in flight — hits the first enemy hit-volume it crosses */
export interface Projectile {
    x: number;
    y: number;
    z: number;
    /** position one sim step ago, for render interpolation */
    px: number;
    py: number;
    pz: number;
    vx: number;
    vy: number;
    vz: number;
    damage: number;
    team: BattleTeam;
    /** the pack that fired it (kill XP goes there) */
    source: Unit;
    /** render style copied from the shooter — visual only */
    style: 'bolt' | 'arrow' | 'largeArrow' | 'stone' | 'orb';
    /** tip flame while flying (fire arrows / lit ballista); clears on hit or TTL */
    lit?: boolean;
    /** render: a stone carrying frost or acid (UnitType.breath by its runes) — tinted for it */
    element?: 'frost' | 'acid' | 'hex';
    /** mesh scale vs style default; number = uniform, or length/thickness for shafts */
    scale?: number | { length?: number; thickness?: number };
    /**
     * Grow mesh from {@link scale} → this over the xz path from muzzle to aim
     * (render-only). Requires {@link ox}/{@link oz}/{@link tx}/{@link tz}.
     */
    scaleEnd?: number;
    /** muzzle xz when {@link scaleEnd} is set */
    ox?: number;
    /** shot by a flyer: it comes in over any crown (BattleSim.shotCover) */
    fromAir?: boolean;
    oz?: number;
    /** aim xz when {@link scaleEnd} is set */
    tx?: number;
    tz?: number;
    /** sideways pull while in the air (UnitType.turnFling: let go while turning), per s² */
    drift?: { x: number; z: number };
    /** gravity (world units/s²) for lobbed shots — absent = straight flight */
    gravity?: number;
    /** homing shots chase this actor and hit nothing else */
    target?: Actor;
    /** a shot at a wall: stone it meets within {@link WALL_AIM_PAD} of this wall's strikes this wall */
    aimWall?: Actor;
    ttl: number;
    /** a physical stone (bounces, rolls, keeps striking) — see {@link StoneState} */
    stone?: StoneState;
}

/** visual happenings the renderer turns into particles (drained per frame) */
export type SimEvent =
    | {
          kind: 'muzzle';
          x: number;
          y: number;
          z: number;
          /** {@link UnitType.projectileStyle} of the shooter (render SFX). */
          style?: 'bolt' | 'arrow' | 'largeArrow' | 'stone' | 'orb';
          /** Shooter {@link UnitType.id} — filter archer vs goblin (both use arrows). */
          unitTypeId?: string;
          /** {@link UnitType.muzzleBlast}: the shot's xz direction, for the forward smoke jet */
          blast?: { dx: number; dz: number };
          /** {@link UnitType.muzzleFlame}: its size and the shot's direction */
          flame?: { scale: number; dx: number; dy: number; dz: number };
      }
    /** `blood` = victim gore tint when hitting flesh (omit = default red).
     *  `flesh` = the hit target bleeds (else gray debris — towers, ground, shields).
     *  `masonry` = structure facade hit — denser stone/dust than ground/shield chips.
     *  `dx/dy/dz` = normalized hit direction (bullet/strike travel) so spray
     *  exits the far side; omit for undirected (shield / dome) impacts.
     *  `sod` = denser dirt kick for ground-stuck bolts / stones. */
    | {
          kind: 'impact';
          x: number;
          y: number;
          z: number;
          blood?: number;
          flesh?: boolean;
          masonry?: boolean;
          /** Structure center xz — chips eject from the hit along (hit − center). */
          cx?: number;
          cz?: number;
          dx?: number;
          dy?: number;
          dz?: number;
          /** Ground bolt / heavy debris — denser dirt spray (arrow, ballista, stones). */
          sod?: boolean;
          /** Crow-rider (etc.) stone projectile — leave a brief grounded rock. */
          dropStone?: boolean;
          /** Uniform scale for {@link dropStone} (matches flying stone). Omit = 1. */
          dropStoneScale?: number;
          /**
           * A masonry hit's bricks × this, falling from `y` (a vehicle ramming a wall or building:
           * a few while it scrapes, a shower on each crush hit). Omit = the usual few chips.
           */
          bricks?: number;
          /** Victim {@link UnitType.bloodScale} — scales flesh spray (omit = 1). */
          bloodScale?: number;
          /** Ground wear stamp. Omit/true = stamp; false = VFX only. */
          scar?: boolean;
          /** Ward dome absorb — hull ripple (render-only). */
          ward?: boolean;
          /** Melee contact (vs projectile) — drives melee_hit SFX. */
          melee?: boolean;
          /** Flesh victim {@link UnitType.id} — drives unit hurt VO when set. */
          unitTypeId?: string;
          /** Melee attacker type — dedicated smash cues (e.g. ogre bat). */
          attackerTypeId?: string;
      }
    /** Melee swing windup / instant swing start (render SFX). */
    | { kind: 'meleeSwing'; x: number; y: number; z: number; unitTypeId?: string }
    /** Arrow / ballista shaft planted at a hit (render-only stuck-bolt pool).
     *  `attachIndex` = actor whose mesh the shaft follows (tip/fall/walk). */
    | {
          kind: 'stuckBolt';
          x: number;
          y: number;
          z: number;
          dx: number;
          dy: number;
          dz: number;
          style: 'arrow' | 'largeArrow';
          /** mesh scale vs style default; omit = 1 */
          scale?: number | { length?: number; thickness?: number };
          attachIndex?: number;
      }
    | {
          kind: 'explosion';
          x: number;
          y: number;
          z: number;
          radius: number;
          heavy?: boolean;
          /** hot flash + embers on top of the dust (meteor) */
          fire?: boolean;
          /** {@link UnitType.impactBlast}: a shell's detonation — flame tongues + a smoke column on top */
          shell?: boolean;
          /** rocket pad detonation (vs generic splash) */
          rocket?: boolean;
          /** camera kick strength; omitted/0 = no shake (most explosions) */
          shake?: number;
          /** dust shockwave racing out to `radius` along the ground (heavy ground slams) */
          shockRing?: boolean;
          /**
           * Oriented rectangle ground scar (Hammer of the Gods). When set,
           * wear stamps this footprint instead of a circle of `radius`.
           */
          rect?: { halfWidth: number; halfDepth: number; yaw: number };
          /** Ground wear/scorch stamp. Omit/true = stamp; false = VFX only. */
          scar?: boolean;
          /** Attacker type when this blast is a melee cleave slam (ogre bat, etc.). */
          unitTypeId?: string;
          /** Meteor strike — dedicated impact bank instead of generic explosion. */
          meteor?: 'great' | 'shard';
      }
    /** Hammer smash: flatten scenery in the footprint (battle-phase only). */
    | {
          kind: 'hammerCrush';
          x: number;
          z: number;
          halfWidth: number;
          halfDepth: number;
          yaw: number;
          /** Deterministic flatten height for the footprint (board relief). */
          flattenY: number;
      }
    | {
          kind: 'death';
          x: number;
          y: number;
          z: number;
          big: boolean;
          wear: DeathWear;
          blood?: number;
          /** structure ruin — masonry shower + collapse shake (vs unit ash/blood) */
          structure?: boolean;
          /** UnitType.id — audio picks a per-building crush sting when set */
          unitTypeId?: string;
          /** visual height / footprint for collapse stone shower */
          structureHeight?: number;
          structureRadius?: number;
          /** normalized killing-blow direction (from knockback), so gore jets along it */
          dx?: number;
          dz?: number;
          /**
           * Throws the gore down `dx`/`dz` instead of letting it fountain: the
           * omni cloud gets the direction too, faster, flatter and longer-lived.
           * Omit / 1 = the ordinary spurt.
           */
          fling?: number;
          /** Ash death scorch override (from UnitType.deathAshScorch). */
          ashScorch?: { radius: number; strength: number };
          /** Hammer pancake — multiply ground + particle gore (e.g. 1.25). */
          bloodScale?: number;
          /**
           * Squashed under a vehicle's front ({@link UnitType.vehicle}): its heading. The blood has
           * nowhere to go under the hull, so it bursts out sideways, up and ahead — a big splatter.
           */
          squash?: { dx: number; dz: number };
          /** burned to death (flame, burn, ground fire): soot and embers instead of gore, a small scorch */
          charred?: boolean;
          /** killed frozen solid: it bursts into ice shards instead of gore (`size`: its radius) */
          frozen?: true;
          size?: number;
          /** with {@link charred}: eaten by an acid pool — green fumes, a green husk */
          acid?: true;
          /** a heavy body (its radius) falls on the ground: a dust ring as it lands, a little shake */
          thud?: number;
      }
    /**
     * A Stronghold has come down in `lifeline` and its collapse is rolling
     * outward. The renderer expands its dust front at this same `speed`, so
     * what the player watches reach a pack IS what kills it.
     */
    | {
          kind: 'strongholdCollapse';
          team: BattleTeam;
          x: number;
          y: number;
          z: number;
          /** world units per second the front travels */
          speed: number;
          /** where it stops mattering — the far corner of the board */
          maxRadius: number;
      }
    | { kind: 'levelup'; x: number; y: number; z: number }
    /** a lightning bolt (UnitType.lightning): from x0… to x1… — `leap` one that jumped on from a struck foe */
    | { kind: 'lightningBolt'; caster: number; leap: boolean; frost?: true; x0: number; y0: number; z0: number; x1: number; y1: number; z1: number }
    /** a heal pulse reached this ally (TechDef.healPulse): it flickers green; `y` its middle, `size` its height */
    | { kind: 'heal'; x: number; y: number; z: number; size: number }
    /** a heal pulse went out (TechDef.healPulse): a green shimmer over the ground to `radius`, motes rising */
    | { kind: 'healPulse'; x: number; y: number; z: number; radius: number }
    /** a flame licking the ground: a light scorch mark, nothing burns (render wear only) */
    | { kind: 'scorch'; x: number; z: number; radius: number; strength: number }
    /** ground fire stamped / oil ignited — y is sim terrain height */
    | {
          kind: 'groundFire';
          x: number;
          y: number;
          z: number;
          radius: number;
          oilCells: number;
          /** {@link FIRE_TINT_NORMAL} or {@link FIRE_TINT_NOSCAR} */
          tint?: number;
          /** Permanent wear scorch seed. Omit/true = stamp on low fire VFX; false = skip. */
          scar?: boolean;
      }
    | {
          kind: 'summon';
          x: number;
          y: number;
          z: number;
          flying: boolean;
          /** Unit type for type-specific emerge SFX + first-appear VO. */
          unitTypeId: string;
      }
    /** a frost drip landed: a disc of ground frost (render: the frost patch's burst) */
    | { kind: 'groundFrost'; x: number; y: number; z: number; radius: number }
    /** meteor-shower shard cue — visual falls until `at`, then sim resolves hit */
    | { kind: 'spellMeteor'; x: number; z: number; at: number }
    /** Great Meteor fall whoosh — starts METEOR_GREAT_FALL_SEC before impact */
    | { kind: 'spellMeteorGreat'; x: number; z: number }
    /** oil/acid drip cue — blob falls until `at`, then that disc stamps on the ground */
    | {
          kind: 'hazardDrip';
          hazard: 'oil' | 'acid' | 'fire' | 'frost';
          x: number;
          z: number;
          at: number;
          /** the disc it stamps */
          radius: number;
          /** visual-only: smaller/straighter drops (acid rain) */
          dripScale?: number;
          dripLean?: number;
      }
    /** storm lightning bolt cue (render-only) — `y` is hit height when known */
    | { kind: 'spellLightning'; x: number; z: number; y?: number }
    /** wizard convert finished — flash + mesh recolor hook */
    /** `holy`: turned by a monk (convertRay.look) — his own moment and bell */
    | { kind: 'convert'; index: number; x: number; y: number; z: number; team: BattleTeam; holy?: boolean }
    /** command tower / research center destroyed — seat debuff starts/extends */
    | {
          kind: 'towerDebuff';
          seat: SeatId;
          team: BattleTeam;
          x: number;
          y: number;
          z: number;
          level: number;
      };

/**
 * Render: how big a shot's element trail is drawn (frost crystals, acid fumes, hex bolts) — a
 * round shot by its size, an arrow a good deal smaller than a stone (it would look a comet).
 */
export function elementTrailSize(p: { scale?: number | object; style?: string }): number {
    if (typeof p.scale === 'number') return p.scale;
    return p.style === 'arrow' ? 0.6 : p.style === 'largeArrow' ? 1 : 1;
}

/** Render: how far a shot flies before its element trail starts — a stone clears its bucket, an arrow the bow */
export function elementTrailClear(p: { style?: string }): number {
    return p.style === 'stone' ? 6 : 1.5;
}
