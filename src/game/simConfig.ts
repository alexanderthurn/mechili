import { HazardField, type HazardPour } from './fire';
import type { SeatId } from './seats';
import type { TerrainGrid } from './terrainGrid';
import { type WaterMap } from './water';
import { type LevelingSettings, type TowerSettings } from './settings';
import { type RallyRoute } from './tactics';
import { type ResolvedStats } from './tech';
import { type Loadout } from './techCatalog';
import { type Unit, type UnitType } from './units';
import type { TypeRegistry } from './content/typeRegistry';

export interface SimConfig {
    /**
     * The board relief grid battle effects deform (a Hammer of the Gods
     * flattens it). The sim changes it inside the step an effect lands in, so
     * every client derives the same ground; the change carries into later
     * battles (healing per TERRAIN_HEAL_PER_ROUND). Omit to leave the ground as it is.
     */
    terrain?: TerrainGrid;
    /** the board's water — painted and the moats dug (water.ts): who doesn't wade that deep goes round, or drowns in it */
    water?: WaterMap;
    /** the water is frozen over: anyone walks on it, until ground fire melts a hole (for the rest of the battle) */
    waterFrozen?: boolean;
    towers: TowerSettings;
    leveling: LevelingSettings;
    /** the battle's fixed length — the sim refuses to step past it */
    battleSeconds: number;
    /**
     * canonical battle-order rank for a unit's seat (lower sorts first).
     * With per-seat ids (SeatId embedded via id = counter*rosterLength+seat)
     * ordering no longer needs parity math — it's a direct seat lookup, one
     * that stays correct regardless of how many seats a side has.
     */
    seatRank: (seat: SeatId) => number;
    /** effective supply cost of a unit type (drives kill XP values) */
    costOf: (type: UnitType) => number;
    /** a pack's tech-resolved base stats (level scaling happens in the sim) */
    statsOf: (unit: Unit) => ResolvedStats;
    /** per-SEAT now (never shared) — pass the unit's own seat, not its team */
    hasTech: (seat: SeatId, typeId: string, techId: string) => boolean;
    /** the match's unit types and talents */
    types: TypeRegistry;
    /** a seat's talent picks — only fire profiles need the SELECTION itself
     *  (everything else filters through hasTech, which already reflects it) */
    loadoutOf: (seat: SeatId) => Loadout | undefined;
    /** `lifeline` mode: a side's packs drop the moment its Stronghold does */
    strongholdLifeline: boolean;
    /** base flank spawn duration in seconds (before per-seat multiplier) */
    flankSpawnSeconds: number;
    /** per-SEAT now (never shared) — pass the unit's own seat, not its team */
    flankSpawnMult: (seat: SeatId) => number;
    needsFlankSpawn: (unit: Unit) => boolean;
    /** rally routes placed this deployment (player tactics only for now) */
    rallyRoutes?: readonly RallyRoute[];
    /**
     * Match oil layer snapshot at battle start. The sim clones it; fire is
     * battle-local. Remaining oil is read back via {@link BattleSim.hazards}.
     */
    oilField?: HazardField;
    /** round index used when weapons stamp oil mid-battle (expiry inclusive) */
    oilExpiresRound?: number;
    /**
     * Committed spell strikes (both teams): each hits once at
     * BATTLE_START_FREEZE + delaySeconds. Ward domes protect what's under
     * them and absorb the hit (once per dome); everything else in the circle
     * takes environmental damage.
     */
    spellStrikes?: readonly SpellStrike[];
    /** ticking spell zones (storm bolts, meteor shower, acid rain) */
    spellZones?: readonly SpellZone[];
    /** one-shot capsule ignitions (dragon breath along its flight path) */
    spellIgnites?: readonly SpellIgnite[];
    spellRises?: readonly SpellRise[];
    /** oil/acid capsules that pour left→right as drips after the freeze */
    hazardPours?: readonly HazardPour[];
    /** summoned packs materialize this many seconds after the freeze (0 = normal) */
    summonDelayOf?: (unit: Unit) => number;
    /**
     * Half-extents of the playable board (world units) — used only to detect
     * when a `marchIn` horde actor (spawned outside the board, walking
     * straight toward center) crosses into the AABB and should switch to
     * normal combat AI. Actors that never have `marchIn` set don't need this
     * at all; harmless to omit for matches without horde mode.
     */
    boardHalfW?: number;
    boardHalfZ?: number;
    /**
     * Create a summoned pack mid-battle (on-kill spawn). Must be deterministic
     * across peers — same parent, type, xz → same unit id / mesh. Return null
     * to skip (unknown type).
     */
    spawnOnKill?: (parent: Unit, typeId: string, x: number, z: number) => Unit | null;
}

/** one scheduled area strike (meteor, hammer, …) */
export interface SpellStrike {
    x: number;
    z: number;
    radius: number;
    damage: number;
    delaySeconds: number;
    /** which spell it came from (debug / events) */
    tacticId?: string;
    /** rectangular footprint instead of the circle (see TacticDef strike.rect) */
    rect?: { halfWidth: number; halfDepth: number };
    /** impact preset: the hammer crushes, the great meteor burns and shakes, a shower meteor leaves no scorch */
    fx?: 'hammer' | 'meteor' | 'shower';
    /** footprint orientation (radians) */
    yaw?: number;
}

/** a ticking area effect; `seed` drives its private deterministic rng stream */
export interface SpellZone {
    /** which TACTICS entry this came from — drives the ground marker's look */
    tacticId: string;
    x: number;
    z: number;
    radius: number;
    delaySeconds: number;
    duration: number;
    interval: number;
    /** flat damage per tick (storm / meteor); unused for acidRain */
    damage: number;
    mode: 'storm' | 'meteorShower' | 'acidRain';
    impactRadius?: number;
    igniteRadius?: number;
    /** acidRain / storm: events spawned each tick */
    dropsPerTick?: number;
    /** acidRain: inclusive round expiry for stamped puddles */
    acidExpiresRound?: number;
    seed: number;
}

/** the whole capsule catches fire once at BATTLE_START_FREEZE + delaySeconds */
/** Earth Rise: a ridge of earth grows along (x,z)→(x2,z2) once `delaySeconds` of battle have passed. */
export interface SpellRise {
    x: number;
    z: number;
    x2: number;
    z2: number;
    delaySeconds: number;
    halfWidth: number;
    height: number;
    riseSeconds: number;
}

export interface SpellIgnite {
    x: number;
    z: number;
    x2: number;
    z2: number;
    radius: number;
    delaySeconds: number;
    burnSeconds: number;
    intensity: number;
}
