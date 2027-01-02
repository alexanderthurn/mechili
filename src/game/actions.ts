import { FLANK_SPAWN_HALF_MULT, starterUnlockedUnits, TUTORIAL_2_START_CARD_ID, TUTORIAL_3_START_CARD_ID, TUTORIAL_4_START_CARD_ID, TUTORIAL_5_START_CARD_ID, TUTORIAL_START_CARD_ID, unlockCostFor, type SpecialityId, type ShopUnitId } from './cards';
import { giftCard, skipReward } from './roundGifts';
import {
    ACID_SPILL_RADIUS,
    FIRE_SPILL_RADIUS,
    FROST_SPILL_RADIUS,
    FIRE_TINT_NORMAL,
    HAZARD_POUR_DELAY_SEC,
    FROST_POUR_DELAY_SEC,
    FROST_POUR_DURATION_SEC,
    HAZARD_POUR_DURATION_SEC,
    HazardField,
    OIL_SPILL_DURATION_ROUNDS,
    OIL_SPILL_RADIUS,
    livingShieldDisks,
    type HazardPour,
} from './fire';
import { itemSlotLimit } from './items';
import { ESCORT_RADII } from './escort';
import { fusedRuneId, RUNE_MAX_LEVEL } from './runeMix';
import {
    FORGE_SLOTS_PER_PLAYER,
    forgeProductCost,
    forgeSeatFirstFree,
    forgeSeatSlotRange,
    resolveForge,
    type ForgeSlot,
    type ForgeSpellPool,
} from './forgeRecipes';
import { isTechSelectedForUnit } from './techCatalog';
import {
    DRAGON_GROUND_LAG_SEC,
    DRAGON_POUR_DURATION_SEC,
    OIL_SPILL_ID,
    RALLY_ROUTE_ID,
    RALLY_ROUTE_RADIUS,
    MOVE_UNIT_ID,
    TUTOR_ID,
    SELL_UNIT_ID,
    clampTacticEnd,
    clampTacticPoint,
    pointInSafeZone,
    usesSpellPlacement,
    type OilStamp,
    type RallyRoute,
    type SpellStamp,
} from './tactics';
import type { Cell } from './map';
import { MOAT_COST } from './moat';
import type { PlacementController } from './placement';
import type {
    BoostSettings,
    RuneWorksSettings,
    DeploySettings,
    Economy,
    LevelingSettings,
    MovePackSettings,
    PackSizeSettings,
    RallyRouteSettings,
    SellSettings,
    TowerSettings,
} from './settings';
import { postPrice, postedUnitsRules, yearBoardExtraAllowed, rallyRouteBuyMax, rallyRouteCost, type PostedUnitsMode, type WallsMode } from './settings';
import type { TechTree } from './tech';
import { isSecondarySeat, primarySeatOf, seatIdsOf, type SeatDef, type SeatId } from './seats';
import { colorForUnit } from './colors';
import { detAtan2 } from './detMath';
import { worldHeightAt } from './map';
import { GROUND_UNIT_Y } from './groundQuality';
import {
    isFixture,
    mountSeatAt,
    boughtPackSize,
    packSizeType,
    postSoloType,
    strongholdArcherSlotWorld,
    wallPostWorld,
    levelBasisOf,
    isPlayerBuyable,
    isMarkable,
    isTargetMarked,
    type Team,
    type AimMode,
    type Unit,
    type UnitType,
} from './units';
import type { TypeRegistry } from './content/typeRegistry';

/**
 * Every way a player (or the enemy AI) can affect the game, as plain data.
 * ALL game mutation flows through {@link ActionDispatcher.dispatch} — the
 * UI, the AI, a replay file and a future network peer are just different
 * action producers. Together with the match seed, the applied-action log is
 * the complete save: nothing else needs persisting, battles re-simulate
 * deterministically from the deployments.
 */
export interface BuyAction {
    kind: 'buy';
    team: Team;
    typeId: string;
    /** resolved spawn spot — the "find a free spot" search runs before the action is made */
    anchor: Cell;
    rotated: boolean;
    /** a wall turned the other way round (see Unit.flipped) */
    flipped?: boolean;
    /** the pack this many times its type's own (the Church's pack size, see boughtPackSize); omitted = 1 */
    packSize?: number;
}
/** buys a base rune into the seat's bag — unlimited; only supply (and escalating price) gates it */
export interface BuyRuneAction {
    kind: 'buyRune';
    team: Team;
    itemId: string;
}
export interface MoveAction {
    kind: 'move';
    team: Team;
    unitId: number;
    anchor: Cell;
}
export interface MoveGroupAction {
    kind: 'moveGroup';
    team: Team;
    unitIds: number[];
    /** rigid translation of the whole formation, in cells */
    dc: number;
    dr: number;
}
/** the Stronghold's rune works, by seat: `picks` has an entry for every slot there is, owned or not */
export interface RuneWorksState {
    slots: number[];
    picks: string[][];
    /** the level of rune all its slots make (1 = base runes) */
    levels: number[];
}

/** what the rune works at this level cost to raise a level; null at the top */
export function runeWorksLevelCost(level: number, settings: RuneWorksSettings): number | null {
    return level < RUNE_MAX_LEVEL ? level * settings.levelCostStep : null;
}

/** one unit's turn, set outright, and the anchor it stands on with it */
export interface UnitTurn {
    unitId: number;
    anchor: Cell;
    rotated: boolean;
    flipped: boolean;
}
/** several packs turned at once, each on its own spot (all or none) */
export interface RotateGroupAction {
    kind: 'rotateGroup';
    team: Team;
    turns: UnitTurn[];
}
export interface RotateAction {
    kind: 'rotate';
    team: Team;
    unitId: number;
    /** target anchor (defaults to the current one) — mirrored boards need it
     *  because rotating a non-square footprint in place shifts its rectangle */
    anchor?: Cell;
    /** the turn to set outright (a carried pack dropped turned) — omit = its next turn */
    turn?: { rotated: boolean; flipped: boolean };
}
export interface BuyTechAction {
    kind: 'buyTech';
    team: Team;
    typeId: string;
    techId: string;
}
/** the scenario editor's sandbox only: takes an owned talent back off a unit type, refunded */
export interface SellTechAction {
    kind: 'sellTech';
    team: Team;
    typeId: string;
    techId: string;
}
/** spends banked XP + supply to raise a pack exactly one level */
export interface BuyLevelAction {
    kind: 'buyLevel';
    team: Team;
    unitId: number;
}
/** buys one more archer onto a garrisoned building (the Stronghold's battlements, a Vanguard's top) */
export interface BuyStrongholdArcherAction {
    kind: 'buyStrongholdArcher';
    team: Team;
    /** the building; absent (older logs) = the side's Stronghold */
    unitId?: number;
    /** a type standing in for the archer (UnitType.postAs: the wall ballista); absent = the archer */
    postTypeId?: string;
}
/** raise several packs one level each — one undo peels the whole batch */
export interface BuyLevelBatchAction {
    kind: 'buyLevelBatch';
    team: Team;
    unitIds: number[];
}
/** once per round: every later buy this round arrives at level 2 (paying the premium) */
export interface RecruitLevelAction {
    kind: 'recruitLevel';
    team: Team;
}
/** raises a base building one level (no XP needed, rising supply cost) */
export interface UpgradeTowerAction {
    kind: 'upgradeTower';
    team: Team;
    unitId: number;
}
/** experiment: an archer onto the next free post of my wall's walkway */
export interface BuyWallPostAction {
    kind: 'buyWallPost';
    team: Team;
    unitId: number;
    /** a type standing in for the archer (UnitType.postAs: the wall ballista); absent = the archer */
    postTypeId?: string;
}
/**
 * Marks an enemy object as a target for my units (or lifts the mark) — free,
 * any number; for now the UI offers it on enemy walls. See WALL_PLAN.md.
 */
export interface SetTargetMarkAction {
    kind: 'setTargetMark';
    team: Team;
    unitId: number;
    on: boolean;
}
/**
 * A siege engine's escort circle (escort.ts): which step of ESCORT_RADII (0 = off) — free, any
 * round, on one of my own.
 */
export interface SetEscortAction {
    kind: 'setEscort';
    team: Team;
    unitId: number;
    step: number;
}
/** how one of my units chooses its target (UnitType.aimModes) — free, any round */
export interface SetAimModeAction {
    kind: 'setAimMode';
    team: Team;
    unitId: number;
    mode: AimMode;
}
/** experiment: a walkway behind one of my walls (archers' place later) */
export interface BuildWallWalkAction {
    kind: 'buildWallWalk';
    team: Team;
    unitId: number;
}
/** digs the moat round my Stronghold, for the rest of the match (moat.ts) */
export interface DigMoatAction {
    kind: 'digMoat';
    team: Team;
    unitId: number;
}
/**
 * Turns one of my walls into a gate (UnitType.wall.makeGate), one way: same
 * spot, turn, level and what was paid into it; archers posted on it go,
 * without a refund.
 */
export interface MakeGateAction {
    kind: 'makeGate';
    team: Team;
    unitId: number;
}
/** unlocks selling PERMANENTLY (Research Center, once per match) */
export interface BuySellAbilityAction {
    kind: 'buySellAbility';
    team: Team;
}
/** grants one rally-route charge (Stronghold / Tent, up to rallyRouteBuyMax times a match) */
export interface BuyRallyRouteAbilityAction {
    kind: 'buyRallyRouteAbility';
    team: Team;
}
/** grants one move-pack charge (Vanguard, once per match) */
export interface BuyMovePackAbilityAction {
    kind: 'buyMovePackAbility';
    team: Team;
}
/**
 * Pays to fire the Stronghold's oven on what it currently holds. Until this
 * runs the runes just sit there; the product arrives next deployment.
 */
export interface ForgeLightAction {
    kind: 'forgeLight';
    team: Team;
}
/** takes the burn back off the fire and refunds whoever paid for it */
export interface ForgeUnlightAction {
    kind: 'forgeUnlight';
    team: Team;
}
/** buys one charge of a spell your own commander knows (Stronghold, once each) */
export interface BuyForgeSpellAction {
    kind: 'buyForgeSpell';
    team: Team;
    /** must be one of THIS seat's commander's own forge spells */
    tacticId: string;
}
/**
 * Sells a unit. Bought by the seat THIS round: free and any number, the whole
 * price back (levels and upgrades on it too), its buy of the round free again,
 * and units posted on it go the same way. Anything else (older, or granted):
 * for its refund, spending an ability charge (per-round) or a card-granted
 * sell tactic (one-shot). Runes go back to the bag either way.
 */
export interface SellUnitAction {
    kind: 'sellUnit';
    team: Team;
    unitId: number;
}
/** re-opens one older pack for dragging this round — spends a card-granted
 *  move tactic (one-shot). Does NOT move the pack itself: the normal drag/
 *  rotate actions do that once Placement.canReposition() lets them through. */
export interface MobilizeUnitAction {
    kind: 'mobilizeUnit';
    team: Team;
    unitId: number;
}
/** fills one pack's XP bar to its next-level threshold — spends a forge-granted
 *  tutor charge. Does NOT level the pack: buyLevel still charges supply. */
export interface TutorUnitAction {
    kind: 'tutorUnit';
    team: Team;
    unitId: number;
}
/** Command Tower: +1 unit purchase for the RUNNING round only */
export interface BuyDeploySlotAction {
    kind: 'buyDeploySlot';
    team: Team;
}
/** Command Tower: +range for all ranged units this round only */
export interface BuyRoundRangeBoostAction {
    kind: 'buyRoundRangeBoost';
    team: Team;
}
/** Command Tower: +speed for all units this round only */
export interface BuyRoundSpeedBoostAction {
    kind: 'buyRoundSpeedBoost';
    team: Team;
}
/** Command Tower: +supply now, debt collected next deployment (once per round) */
export interface BuyCreditAction {
    kind: 'buyCredit';
    team: Team;
}
/** Stronghold: the seat's next rune works slot, for the rest of the match */
export interface BuyRuneSlotAction {
    kind: 'buyRuneSlot';
    team: Team;
}
/** Stronghold: all the seat's rune works slots make their runes a level higher, for the rest of the match */
export interface UpgradeRuneWorksAction {
    kind: 'upgradeRuneWorks';
    team: Team;
}
/** Stronghold: which base rune one of the seat's slots makes (until changed) */
export interface SetRuneSlotAction {
    kind: 'setRuneSlot';
    team: Team;
    slot: number;
    itemId: string;
}
/** two runes of the same kind in the seat's bag become one, their levels added (see fusedRuneId) */
export interface FuseRunesAction {
    kind: 'fuseRunes';
    team: Team;
    itemId: string;
    ontoId: string;
}
/** Research Center: the next tier of a permanent army-wide stat boost */
export interface BuyBoostAction {
    kind: 'buyBoost';
    team: Team;
    boost: 'attack' | 'hp';
}
/** Church: every unit bought from now on arrives one level higher (and pays for it), for the rest of the match */
export interface BuyUnitLevelAction {
    kind: 'buyUnitLevel';
    team: Team;
}
/** Church: the packs bought from now on hold more units (and cost as much more), for the rest of the match */
export interface BuyPackSizeAction {
    kind: 'buyPackSize';
    team: Team;
}
/**
 * Gift supply to an ally seat (team modes only). Deducted from the sender
 * immediately (like any purchase); credited to the recipient at the START
 * of the NEXT round's build phase — the same moment as normal round income
 * — rather than instantly, so there's no real-time concurrency question at
 * all (by the time it's applied, every client has already converged on this
 * round's full action log).
 */
export interface SendSupplyAction {
    kind: 'sendSupply';
    team: Team;
    toSeat: SeatId;
    amount: number;
}
/** the pre-round-1 specialist pick: starting army + HP + speciality + items */
export interface ChooseCardAction {
    kind: 'chooseCard';
    team: Team;
    cardId: string;
}
/** equips an inventory item onto a pack — permanent once the deployment ends */
export interface ApplyItemAction {
    kind: 'applyItem';
    team: Team;
    unitId: number;
    itemId: string;
}
/** returns a this-deploy rune from a pack to the actor's inventory (drag-off) */
export interface RemoveItemAction {
    kind: 'removeItem';
    team: Team;
    unitId: number;
    itemId: string;
    /** index into unit.items — required when duplicates share an id */
    slot: number;
}
/** slots a rune into the side's shared Stronghold forge oven */
export interface ForgeInsertAction {
    kind: 'forgeInsert';
    team: Team;
    itemId: string;
    /** empty oven index 0..capacity-1; omitted = first empty */
    slot?: number;
}
/** places several bag runes into the forge in one step (recipe quick-fill) */
export interface ForgeFillAction {
    kind: 'forgeFill';
    team: Team;
    /** rune ids to insert (order preserved into successive empty slots) */
    itemIds: string[];
}
/** returns the inserter's this-deploy forge rune to their bag */
export interface ForgeRemoveAction {
    kind: 'forgeRemove';
    team: Team;
    itemId: string;
    slot: number;
}
/** the between-round card pick; cardId null = skip (paid the skip reward). NOT undoable. */
export interface RoundCardAction {
    kind: 'roundCard';
    team: Team;
    cardId: string | null;
}
/** a whole side conceded (its last human seat quit mid-match, star mode
 *  only) — zeroes that side's HP so the ordinary HP<=0 check after this
 *  dispatch runs finishMatch() exactly like a battle-caused loss would,
 *  identically on every client via the same relay/replay path as any
 *  other action, rather than a separate one-off "forfeit" message shape. */
export interface ForfeitSideAction {
    kind: 'forfeitSide';
    team: Team;
}
export interface EndDeploymentAction {
    kind: 'endDeployment';
    team: Team;
}
/** unlock one new shop unit type for this deployment round */
export interface UnlockUnitAction {
    kind: 'unlockUnit';
    team: Team;
    typeId: string;
}
/** places a rally route on the battlefield — consumes one tactic charge */
export interface PlaceRallyRouteAction {
    kind: 'placeRallyRoute';
    team: Team;
    startX: number;
    startZ: number;
    midX: number;
    midZ: number;
    endX: number;
    endZ: number;
}
/** clears a placed rally route — refunds the tactic charge */
export interface RemoveRallyRouteAction {
    kind: 'removeRallyRoute';
    team: Team;
    routeId: number;
}
/** stamps an oil capsule (two circles + strip) — consumes one Oil Spill charge */
export interface PlaceOilSpillAction {
    kind: 'placeOilSpill';
    team: Team;
    /** quantized world coords (peers must agree exactly) */
    startX: number;
    startZ: number;
    endX: number;
    endZ: number;
}
/** undoes one oil stamp (rebuilds the oil layer from remaining stamps) */
export interface RemoveOilSpillAction {
    kind: 'removeOilSpill';
    team: Team;
    stampId: number;
}
/** stamps a battle spell — intent until battle start fires it */
export interface PlaceSpellAction {
    kind: 'placeSpell';
    team: Team;
    tacticId: string;
    /** quantized world coords (peers must agree exactly) */
    x: number;
    z: number;
    /** two-point spells only (acid capsule) */
    endX?: number;
    endZ?: number;
    /** point-yaw spells only (hammer footprint orientation), quantized radians */
    yaw?: number;
}
/** clears a spell stamp placed THIS round (fired stamps are history) */
export interface RemoveSpellAction {
    kind: 'removeSpell';
    team: Team;
    stampId: number;
}

type ActionVariant =
    | BuyAction
    | BuyRuneAction
    | MoveAction
    | MoveGroupAction
    | RotateGroupAction
    | RotateAction
    | BuyTechAction
    | SellTechAction
    | BuyLevelAction
    | BuyLevelBatchAction
    | BuyStrongholdArcherAction
    | RecruitLevelAction
    | UpgradeTowerAction
    | BuildWallWalkAction
    | DigMoatAction
    | MakeGateAction
    | SetTargetMarkAction
    | BuyWallPostAction
    | BuySellAbilityAction
    | BuyRallyRouteAbilityAction
    | BuyMovePackAbilityAction
    | BuyForgeSpellAction
    | ForgeLightAction
    | ForgeUnlightAction
    | SellUnitAction
    | MobilizeUnitAction
    | TutorUnitAction
    | BuyDeploySlotAction
    | BuyRoundRangeBoostAction
    | BuyRoundSpeedBoostAction
    | BuyCreditAction
    | BuyBoostAction
    | BuyUnitLevelAction
    | BuyPackSizeAction
    | BuyRuneSlotAction
    | SetRuneSlotAction
    | UpgradeRuneWorksAction
    | FuseRunesAction
    | SendSupplyAction
    | ChooseCardAction
    | ApplyItemAction
    | RemoveItemAction
    | ForgeInsertAction
    | ForgeFillAction
    | ForgeRemoveAction
    | RoundCardAction
    | ForfeitSideAction
    | EndDeploymentAction
    | UnlockUnitAction
    | PlaceRallyRouteAction
    | RemoveRallyRouteAction
    | PlaceOilSpillAction
    | RemoveOilSpillAction
    | PlaceSpellAction
    | RemoveSpellAction
    | SetEscortAction
    | SetAimModeAction;

/**
 * Every action carries its acting SEAT alongside the side (`team`). Omitted
 * seat = the side's primary seat (classic 1v1 wire compatibility — remote
 * 1v1 actions arrive seatless and resolve to the enemy's only seat).
 */
export type Action = ActionVariant & {
    seat?: SeatId;
    /**
     * One click that did several things (the group panel: upgrade every
     * selected wall, …) sends its actions one by one with the same number —
     * each an ordinary action, applied and logged as usual — and one Undo
     * takes back all of them (undoLast). Set by the sender, so every client
     * and replay groups alike; unset = an action of its own.
     */
    batch?: number;
};

/** per-seat counters behind the ids of rally routes, oil stamps and spell stamps */
export interface TacticIdSource {
    bySeat: number[];
}

/** room for this many seats in an id's low part */
const TACTIC_ID_SEAT_STRIDE = 64;

/**
 * The id of a seat's next route / stamp: its own count, interleaved by seat — the scheme unit
 * ids use. Every client agrees on it. One shared counter numbered them in the order the actions
 * ARRIVED, which differs per client (each applies its own actions first): two players placing
 * spells in the same round got swapped ids, so the spell's random seed (`spell:<id>`), the
 * battle-start order, and a later remove action (which names the id) disagreed between clients.
 */
export function nextTacticId(source: TacticIdSource, seat: SeatId): number {
    const s = seat < 0 ? TACTIC_ID_SEAT_STRIDE - 1 : seat;
    const n = (source.bySeat[s] ?? 0) + 1;
    source.bySeat[s] = n;
    return n * TACTIC_ID_SEAT_STRIDE + s;
}

/** one applied action as stored in a replay */
export interface LoggedAction {
    round: number;
    /** seconds since the round's build phase began — presentation metadata
     *  ONLY (playback pacing); outcomes never depend on it */
    t: number;
    action: Action;
}

/** log entries additionally carry whatever their revert needs, per kind */
interface LogEntry extends LoggedAction {
    /** buy: the spawned pack */
    unit?: Unit;
    /** buy / buyTech / buyLevel / recruitLevel: supply actually charged */
    paid?: number;
    /** move: the anchor the pack came from */
    from?: Cell;
    /** rotate: the turn it had before (a wall's four turns don't undo by turning again) */
    turnFrom?: { rotated: boolean; flipped: boolean };
    /** rotateGroup: where each stood, and its turn */
    turnsFrom?: UnitTurn[];
    /** buyLevel: banked XP before the purchase */
    xpBefore?: number;
    /** buyLevelBatch: per-unit paid + xp snapshot (successful levels only) */
    levelBatch?: { unitId: number; paid: number; xpBefore: number }[];
    /** chooseCard: the spawned starting army + the HP it replaced + granted items; makeGate: the wall and its archers */
    units?: Unit[];
    prevHp?: number;
    grantedItems?: string[];
    grantedTactics?: string[];
    /** the one-shot tactic charge this action consumed, if any (see consumeTacticCharge) */
    usedTactic?: string;
    /** buyStrongholdArcher / buyWallPost: it took one of the round's buys (Posted units: Normal) */
    tookBuy?: boolean;
    /** buyForgeSpell: the spell charges at the Stronghold through this round, usable from the next (forgeSpellDelay) */
    forgeCharging?: boolean;
    /** mobilizeUnit: the pack's deployedRound before the stamp (for undo) */
    deployedRoundBefore?: number;
    /** applyItem / removeItem / forgeInsert: slot index on the pack or oven */
    itemSlot?: number;
    /** buyUnitLevel: the levels before (for undo) */
    levelsBefore?: { unit: number; recruit: number };
    /** setRuneSlot: what the slot made before */
    runeBefore?: string;
    /** forgeFill: oven slots written (for undo) */
    forgeFillSlots?: { slot: number; itemId: string }[];
    /** removeItem: round the rune was originally applied (for undo re-attach) */
    itemAppliedRound?: number;
    /** placeRallyRoute: the spawned route */
    rallyRoute?: RallyRoute;
    /** placeOilSpill / removeOilSpill */
    oilStamp?: OilStamp;
    /** placeSpell / removeSpell */
    spellStamp?: SpellStamp;
    /** setTargetMark: the seat's entry before (undefined = the type's default) */
    markBefore?: boolean;
    /** setEscort: the step before */
    escortBefore?: number;
    /** setAimMode: the mode before */
    aimModeBefore?: AimMode;
    /** buyStrongholdArcher: the archer that was raised (for undo) */
    strongholdArcherUnit?: Unit;
    /** buy / buyStrongholdArcher / buyWallPost: what it bought was sold the same round (and paid back) */
    soldAgain?: boolean;
    /** sellUnit: what went, the thing itself first, then the units posted on it */
    sold?: SoldUnit[];
    /** sellUnit: tutor charges spent this round on what was bought this round, free again */
    freedCharges?: LogEntry[];
}

/** one unit a sellUnit removed */
interface SoldUnit {
    unit: Unit;
    /** the entry of the same round that bought it; null: older or granted, sold for a charge */
    purchase: LogEntry | null;
    refund: number;
    /** its runes, back in the bag (restored onto it on undo) */
    items: string[];
    itemRounds: number[];
}

export interface ActionContext {
    /** the unit and building definitions this match plays with */
    types: TypeRegistry;
    /**
     * The scenario editor's own deployment (author mode): anything may be bought
     * for either side — every unit and building, horde units and further base
     * buildings included — with no shop, unlock or deploy limits. Never set in a
     * match.
     */
    editorSandbox?: boolean;
    placement: PlacementController;
    economy: Economy;
    techTree: TechTree;
    leveling: LevelingSettings;
    towers: TowerSettings;
    sellSettings: SellSettings;
    rallyRouteSettings: RallyRouteSettings;
    movePackSettings: MovePackSettings;
    deploySettings: DeploySettings;
    boostSettings: BoostSettings;
    /** the match roster — actions resolve their acting seat against it */
    seats: SeatDef[];
    /** per-SEAT recruit level for the running round (reset to 1 each round) */
    recruitLevel: number[];
    /** per-SEAT level bought units arrive at for the rest of the match (1 = none bought; see buyUnitLevel) */
    unitLevel: number[];
    /** per-SEAT pack size, 1–4, for the rest of the match (packSizeSettings.start at first; see buyPackSize) */
    packSize: number[];
    packSizeSettings: PackSizeSettings;
    /** per-SEAT sell state (own Stronghold): `owned` is permanent, `used` resets each round */
    sellState: { owned: boolean[]; used: number[] };
    /** per-SEAT: rally-route charges bought this match (see rallyRouteBuyMax) */
    rallyRouteBought: number[];
    /** per-SEAT Vanguard: one-time move-pack purchase (permanent flag) */
    movePackOwned: boolean[];
    /** per seat: which of its commander's spells it has already bought */
    forgeSpellOwned: string[][];
    /** this seat's own commander's forge spells (undefined = no card yet) */
    forgeSpellsOf: (seat: SeatId) => readonly string[] | undefined;
    /**
     * per-team buy limits: `limit` is the permanent baseline (specials may
     * raise it for good), `extra` and `used` reset every round
     */
    /** per-SEAT buy limits (limit + runesBought permanent; extra/used/extrasSpent reset per round) */
    deployState: {
        limit: number[];
        extra: number[];
        used: number[];
        /** supply spent on board extras this round (own budget, resets per round) */
        extrasSpent: number[];
        /** shop base-rune buys this match (drives escalating rune price; not reset per round) */
        runesBought: number[];
    };
    /** per-SEAT tier (0 = none) of each permanent army boost (own Command Tower) */
    boostState: Record<'attack' | 'hp', number[]>;
    /** per-SEAT rune works: slots owned, and the base rune each slot makes */
    runeWorks: RuneWorksState;
    runeWorksSettings: RuneWorksSettings;
    /** the side has a building with the rune works */
    hasRuneWorks: (team: Team) => boolean;
    /** the side has a building that sells its commanders' own spells (no Stronghold: none) */
    hasSpellForge: (team: Team) => boolean;
    /** per-SEAT round-only stat boosts from the Research Center (reset each round) */
    roundBoosts: { range: boolean[]; speed: boolean[] };
    /** Command Tower Credit (per SEAT): used this round (reset each deployment) */
    creditUsed: boolean[];
    /** Command Tower Credit (per SEAT): debt still owed at the next deployment start */
    creditDebt: boolean[];
    /** each SEAT's own chosen card speciality (null until its pick) — its identity */
    speciality: (SpecialityId | null)[];
    /** each SEAT's own chosen commander card id (null until its pick) — its effects */
    commander: (string | null)[];
    /** per-SEAT multiplier on flank spawn duration (Flanky card → 0.5) */
    flankSpawnMult: number[];
    /**
     * Each SEAT's own unequipped pack items (item ids; duplicates stack) —
     * per-seat, never shared, so two teammates can never race to consume the
     * same instance (unlike tactics below, still a per-side pool).
     */
    items: string[][];
    /** per-SEAT tactical order charges (e.g. rally routes) — not pack items */
    tactics: string[][];
    /**
     * Shared Stronghold forge oven per side. Each seat may fill up to
     * FORGE_SLOTS_PER_PLAYER; duo trays hold twice that. Insert/remove/fill
     * are logged; burn+grant happens in Game.startBuildPhase (not an action).
     */
    forgeSlots: Record<Team, (ForgeSlot | null)[]>;
    /** who paid to fire each oven — null = unlit. Cleared when it resolves. */
    forgeLitBy: Record<Team, SeatId | null>;
    /** which spells this side's commanders unlock — gates the recipe match */
    forgePoolOf: (team: Team) => ForgeSpellPool;
    /** rally routes placed this deployment round (cleared each round) */
    rallyRoutes: RallyRoute[];
    /** id source for rally routes (see {@link nextTacticId}) */
    rallyRouteIds: TacticIdSource;
    /**
     * Persistent oil grid (shared, both teams). `oilBaseline` is the field at
     * the start of the current build phase; `oilStamps` are this deployment's
     * placements only (cleared each round). Cooldown is derived from the
     * action log via {@link LogEntry.usedTactic}, independent of stamp lifetime.
     */
    oilField: HazardField;
    oilBaseline: HazardField;
    oilStamps: OilStamp[];
    oilStampIds: TacticIdSource;
    /**
     * Battle-spell stamps, kept FOREVER (not cleared per round): stamps of
     * the running round are pending intent; older ones are the fired history
     * that drives the per-tactic cooldown window.
     */
    spellStamps: SpellStamp[];
    spellStampIds: TacticIdSource;
    /** whether each SEAT already took (or skipped) this round's card */
    roundCardTaken: boolean[];
    /** which sides have locked in this deployment — battle needs BOTH */
    deployReady: Record<Team, boolean>;
    /** per-seat lock-in; a SIDE is deployReady when all its seats are */
    seatReady: boolean[];
    /** whether a seat has already made its one-time starter-card pick */
    starterPicked: boolean[];
    /** per-SEAT unit types currently buyable in the shop (starter + own unlocks) */
    unlockedUnits: string[][];
    /** each SEAT may unlock at most one new unit type per deployment round */
    unlockUsedThisRound: boolean[];
    /** player HP pools (cards set the starting value) */
    hp: { get: (team: Team) => number; set: (team: Team, hp: number) => void };
    /**
     * Multiplier on each commander card’s startingHp (both teams). Comes
     * from GameSettings.commanderHpFactor — applied at chooseCard time.
     */
    commanderHpFactor: number;
    /**
     * Fixed side HP (campaign climb, tutorials, scenarios): when set, chooseCard
     * sets the side's HP to its value instead of adding commander startingHp.
     */
    fixedSideHp: { player: number; enemy: number } | null;
    /** false = chooseCard grants no starting army (a scenario's fixed commander without its troops) */
    starterArmy: boolean;
    /** replaces the player side's shop unlocks after its commander pick (scenario); null = the commander's */
    playerUnlocks: string[] | null;
    /** what the player side's round unlock may add (scenario); null = any buyable unit */
    playerUnlockable: string[] | null;
    /**
     * The Year's attacking side; null outside The Year. Gates board extras
     * (attacker → Fire Bolt, defender → Ward Stone).
     */
    climbAttacker: Team | null;
    /**
     * A commander spell bought at the Stronghold is usable from the NEXT round
     * (the other side gets a deployment to see it coming); tutorials buy it
     * ready at once.
     */
    forgeSpellDelay?: boolean;
    /** the match's Posted units setting (GameSettings.postedUnits): buys, price */
    postedUnits?: PostedUnitsMode;
    /** the match's walls setting (GameSettings.walls): `off` = no Wall in any shop */
    wallsMode?: WallsMode;
    /** current round + seconds into its build phase, stamped onto log entries */
    clock: () => { round: number; t: number };
    /** phase transition lives in the Game — the dispatcher only reports it */
    onEndDeployment: (team: Team) => void;
    /** a whole side just forfeited (see ForfeitSideAction) — the Game
     *  checks for match-over the same way it does after a battle result */
    onForfeit: (team: Team) => void;
    /** dev-only (`?debug`) cross-client debug bus — see debugLog.ts */
    debugLog: (category: string, data?: unknown) => void;
}

/** supply price of raising a pack of this type by one level */
export function levelCost(type: UnitType, leveling: LevelingSettings): number {
    // levelBasisOf, not costOf: a spawn-only unit is free but must not level free
    return Math.round(levelBasisOf(type) * leveling.levelCostFactor);
}

/** banked XP needed to buy the next level at a given veterancy */
export function xpThresholdFor(
    type: UnitType,
    level: number,
    leveling: LevelingSettings,
): number {
    return levelBasisOf(type) * leveling.xpThresholdFactor * level;
}

/** banked XP a pack needs before its next level can be bought */
export function xpForNextLevel(unit: Unit, leveling: LevelingSettings): number {
    return xpThresholdFor(unit.type, unit.level, leveling);
}

/** supply price of a base building's next level: baseCost, then +costStep per level taken */
export function towerUpgradeCost(currentLevel: number, towers: TowerSettings): number {
    return towers.upgrade.baseCost + (currentLevel - 1) * towers.upgrade.costStep;
}

/**
 * Who may upgrade base building `u`, and for what. A seat's own tower: its
 * owner alone, up to `maxLevel`, priced by the tower's level. The Stronghold,
 * which a whole side shares: every seat buys its own `maxLevel - 1` upgrades,
 * priced by its own count, and the keep's level is their sum — so two allies
 * upgrading at once land on the same level and prices in either order.
 * Null = not this seat's to upgrade.
 */
export function buildingUpgradeFor(
    u: Unit,
    seat: SeatId,
    towers: TowerSettings,
): { cost: number; maxed: boolean; own: number; shared: boolean } | null {
    const cap = towers.upgrade.maxLevel - 1;
    if (u.type.baseAnchor === 'stronghold') {
        const own = u.upgradesBySeat[seat] ?? 0;
        return { cost: towerUpgradeCost(1 + own, towers), maxed: own >= cap, own, shared: true };
    }
    if (u.seat !== seat) return null;
    const flat = u.type.wall?.upgradeCost;
    return { cost: flat ?? towerUpgradeCost(u.level, towers), maxed: u.level >= towers.upgrade.maxLevel, own: u.level - 1, shared: false };
}

/** highest level building `u` can reach: the Stronghold adds every seat's upgrades */
export function buildingMaxLevel(u: Unit, roster: readonly SeatDef[], towers: TowerSettings): number {
    if (u.type.baseAnchor !== 'stronghold' || u.team === 'horde') return towers.upgrade.maxLevel;
    return 1 + (towers.upgrade.maxLevel - 1) * Math.max(1, seatIdsOf(roster, u.team).length);
}

/**
 * Validates actions against the current state, applies them, and keeps the
 * ordered log that doubles as undo history and replay data.
 */
export class ActionDispatcher {
    private readonly log: LogEntry[] = [];

    constructor(private readonly ctx: ActionContext) {}

    /** entries in the log (the AI's plan dry run undoes back to a mark) */
    get length(): number {
        return this.log.length;
    }

    /** counts every change to the log (added or undone): readers that keep a result can tell it is still good */
    get revision(): number {
        return this.logRevision;
    }
    private logRevision = 0;

    /** applies and logs the action; false = rejected, nothing changed */
    dispatch(action: Action): boolean {
        const entry: LogEntry = { ...this.ctx.clock(), action };
        if (!this.apply(action, entry)) return false;
        this.log.push(entry);
        this.logRevision++;
        return true;
    }

    /** card picks are final (the overlay is gone — undoing one would leave the
     *  player with no speciality and no way to re-pick) and a lock-in can't be
     *  taken back */
    private static isUndoable(action: Action): boolean {
        return (
            action.kind !== 'roundCard' &&
            action.kind !== 'chooseCard' &&
            action.kind !== 'endDeployment' &&
            action.kind !== 'forfeitSide'
        );
    }

    /** how many of `type` the seat bought this round (from the log: undo and replay need no state) */
    boughtThisRound(seat: SeatId, type: UnitType): number {
        const { round } = this.ctx.clock();
        let n = 0;
        for (const e of this.log) {
            if (e.round === round && !e.soldAgain && e.action.kind === 'buy' && e.action.typeId === type.id && this.actorSeat(e.action) === seat) n++;
        }
        return n;
    }

    /** the entry of the running round that bought `unit`; a gate: the one that bought its wall */
    private purchaseOf(unit: Unit): LogEntry | null {
        const { round } = this.ctx.clock();
        let at = unit;
        for (let i = this.log.length - 1; i >= 0; i--) {
            const e = this.log[i]!;
            if (e.round !== round) continue;
            if (e.action.kind === 'makeGate' && e.unit === at) at = e.units![0]!;
            else if (e.strongholdArcherUnit === at || (e.action.kind === 'buy' && e.unit === at)) return e;
        }
        return null;
    }

    /** `unit` and those posted on it as bought this round, each with its whole price; null when one wasn't */
    private boughtParts(unit: Unit): SoldUnit[] | null {
        const posted = this.ctx.placement.allUnits().filter((u) => u.hostUnitId === unit.id);
        const parts: SoldUnit[] = [];
        for (const u of [unit, ...posted.sort((a, b) => a.id - b.id)]) {
            const purchase = this.purchaseOf(u);
            if (!purchase) return null;
            // (upgradePaid holds a recruit level's premium, levels, upgrades and the gate)
            const price = purchase.action.kind === 'buy' ? this.ctx.economy.costOf(purchase.unit!.type) : purchase.paid!;
            parts.push({ unit: u, purchase, refund: price + u.upgradePaid, items: [...u.items], itemRounds: [...u.itemAppliedRound] });
        }
        return parts;
    }

    /** the supply `seat` gets for selling `unit`, bought this round; null when it wasn't */
    newSaleValue(seat: SeatId, unit: Unit): number | null {
        if (unit.seat !== seat || unit.destroyed) return null;
        return this.boughtParts(unit)?.reduce((sum, p) => sum + p.refund, 0) ?? null;
    }

    /**
     * What an older piece pays back when a sell charge takes it: its price and every level / upgrade
     * bought on top, at the sell factor. Null: it can't go — the base buildings a side starts with
     * (bought extras can), a fixture of a building, a wall with archers posted on it (they would float).
     */
    private chargedSale(unit: Unit): number | null {
        if (unit.type.structure && !unit.type.extra) return null;
        if (isFixture(unit) || this.ctx.placement.hasPosts(unit)) return null;
        return Math.round((this.ctx.economy.costOf(unit.type) + unit.upgradePaid) * this.ctx.sellSettings.refundFactor);
    }

    /** the supply `seat` gets when its sell spell takes `unit` (a sell charge at hand); null when it can't */
    saleValue(seat: SeatId, unit: Unit): number | null {
        if (unit.seat !== seat || unit.destroyed) return null;
        return this.newSaleValue(seat, unit) ?? this.chargedSale(unit);
    }

    /** the round's buy (or extras budget) a purchase took: free again (`by` −1), or taken again (+1) */
    private countPurchase(purchase: LogEntry, by: 1 | -1): void {
        const deploy = this.ctx.deployState;
        const seat = this.actorSeat(purchase.action);
        const type = purchase.action.kind === 'buy' ? purchase.unit!.type : null;
        if (type?.extra) {
            deploy.extrasSpent[seat] = (deploy.extrasSpent[seat] ?? 0) + by * this.ctx.economy.costOf(type);
        } else if (type || purchase.tookBuy !== false) {
            deploy.used[seat] = (deploy.used[seat] ?? 0) + by;
        }
    }

    /** how many more of `type` its own limit (UnitType.maxPerRound) lets the seat buy this round */
    buysLeft(seat: SeatId, type: UnitType): number {
        if (type.maxPerRound === undefined || this.ctx.editorSandbox === true) return Infinity;
        return Math.max(0, type.maxPerRound - this.boughtThisRound(seat, type));
    }

    /** true when `seat` has revertible actions in `round` (drives the undo button) */
    canUndo(round: number, seat: SeatId): boolean {
        return this.log.some(
            (e) =>
                e.round === round &&
                this.actorSeat(e.action) === seat &&
                ActionDispatcher.isUndoable(e.action),
        );
    }

    /**
     * Reverts and forgets one SEAT's MOST RECENT undoable action of the given
     * round — with every other action of that seat and round its click sent
     * along (the same {@link Action.batch}), newest first.
     */
    undoLast(round: number, seat: SeatId): boolean {
        for (let i = this.log.length - 1; i >= 0; i--) {
            const e = this.log[i]!;
            if (e.round !== round || this.actorSeat(e.action) !== seat) continue;
            if (!ActionDispatcher.isUndoable(e.action)) continue;
            this.revert(e);
            this.log.splice(i, 1);
            this.logRevision++;
            const batch = e.action.batch;
            if (batch === undefined) return true;
            for (let j = i - 1; j >= 0; j--) {
                const o = this.log[j]!;
                if (o.round !== round || this.actorSeat(o.action) !== seat || o.action.batch !== batch) continue;
                if (!ActionDispatcher.isUndoable(o.action)) continue;
                this.revert(o);
                this.log.splice(j, 1);
            }
            return true;
        }
        return false;
    }

    /**
     * Rounds in which `seat` spent a one-shot charge of `tacticId`, `since`
     * or later. Cooldowns are DERIVED from these log records: a use in round
     * R blocks one charge through round R + cooldownRounds. Undo removes the
     * record, replay rebuilds it — availability needs no extra state.
     */
    tacticUseRounds(seat: SeatId, tacticId: string, since: number): number[] {
        return this.log
            .filter(
                (e) =>
                    this.actorSeat(e.action) === seat && e.usedTactic === tacticId && e.round >= since,
            )
            .map((e) => e.round);
    }

    /** free one-shot charges of `tacticId` in `round`: inventory − still charging − cooling uses */
    availableTacticCharges(seat: SeatId, tacticId: string, round: number): number {
        const cooldown = this.ctx.types.tactic(tacticId)?.cooldownRounds ?? 0;
        const inventory = this.ctx.tactics[seat]!.filter((id) => id === tacticId).length;
        const cooling = this.tacticUseRounds(seat, tacticId, round - cooldown).length;
        return inventory - this.chargingSpells(seat, tacticId, round) - cooling;
    }

    /**
     * Commander spells `seat` bought at the Stronghold in `round` — still
     * charging, so not usable before the next round (see forgeSpellDelay).
     * Derived from the log like a cooldown: undo and replay need no state.
     */
    chargingSpells(seat: SeatId, tacticId: string, round: number): number {
        let n = 0;
        for (const e of this.log) {
            if (!e.forgeCharging || e.round !== round || e.action.kind !== 'buyForgeSpell') continue;
            if (e.action.tacticId === tacticId && this.actorSeat(e.action) === seat) n++;
        }
        return n;
    }

    /**
     * Pulls an aimed point far enough inside the board that a circle of
     * `radius` around it still fits. The dispatcher clamps, not the caller:
     * the AI aims wherever it likes and a peer's UI may round differently,
     * but every client stamps the same spot.
     */
    private onBoard(x: number, z: number, radius: number): { x: number; z: number } {
        const map = this.ctx.placement.map;
        return clampTacticPoint(x, z, map.halfW, map.halfH, radius);
    }

    /** one of the round's buys still free for this seat (the editor's sandbox has no limit) */
    private deploySlotFree(seat: SeatId): boolean {
        if (this.ctx.editorSandbox) return true;
        const deploy = this.ctx.deployState;
        return (deploy.used[seat] ?? 0) < (deploy.limit[seat] ?? 0) + (deploy.extra[seat] ?? 0);
    }

    /**
     * Spends one charge of `tacticId` and records it on the log entry —
     * cooldown, undo, replay and the strip's greyed-out entry all derive
     * from that record. Used by one-shot tactics and Oil Spill (oil stamps
     * wipe each round; the charge spend lives on the log independently).
     */
    private consumeTacticCharge(entry: LogEntry, seat: SeatId, tacticId: string): boolean {
        if (this.availableTacticCharges(seat, tacticId, entry.round) < 1) return false;
        entry.usedTactic = tacticId;
        return true;
    }

    /** Cancel oil: free the charge spend on the matching placeOilSpill log entry. */
    private clearOilChargeSpend(stampId: number): void {
        for (const e of this.log) {
            if (
                e.action.kind === 'placeOilSpill' &&
                e.oilStamp?.id === stampId &&
                e.usedTactic === OIL_SPILL_ID
            ) {
                e.usedTactic = undefined;
                return;
            }
        }
    }

    /** Undo of removeOilSpill: put the charge spend back on the place entry. */
    private restoreOilChargeSpend(stampId: number): void {
        for (const e of this.log) {
            if (e.action.kind === 'placeOilSpill' && e.oilStamp?.id === stampId) {
                e.usedTactic = OIL_SPILL_ID;
                return;
            }
        }
    }

    /** SP cheat: drop charge spends so past uses no longer block availability. */
    clearTacticChargeSpends(seat: SeatId, tacticId: string): void {
        for (const e of this.log) {
            if (this.actorSeat(e.action) === seat && e.usedTactic === tacticId) {
                e.usedTactic = undefined;
            }
        }
    }

    /** one side's applied actions of a round, in order — the network batch */
    actionsFor(round: number, team: Team): Action[] {
        return this.log
            .filter((e) => e.round === round && e.action.team === team)
            .map((e) => e.action);
    }

    /** between-round card picks for a side (null cardId = skipped), in round order */
    roundCardPicks(team: Team): { round: number; cardId: string | null }[] {
        const out: { round: number; cardId: string | null }[] = [];
        for (const e of this.log) {
            if (e.action.kind !== 'roundCard' || e.action.team !== team) continue;
            out.push({ round: e.round, cardId: e.action.cardId });
        }
        return out;
    }

    /** the acting seat of an action — explicit, or the side's primary seat */
    actorSeat(action: Action): SeatId {
        return action.seat ?? primarySeatOf(this.ctx.seats, action.team);
    }

    /** when a seat really made its moves of a round, in order: they arrived later, all at once */
    retime(round: number, seat: SeatId, times: readonly number[]): void {
        const own = this.log.filter((e) => e.round === round && e.action.seat === seat);
        if (own.length === times.length) own.forEach((entry, i) => (entry.t = times[i]!));
    }

    /** the match as pure data — with the settings and seed this reproduces everything */
    serializable(): LoggedAction[] {
        return this.log.map((e) => ({
            round: e.round,
            t: Math.round(e.t * 10) / 10,
            action: e.action,
        }));
    }

    private apply(action: Action, entry: LogEntry): boolean {
        const { placement, economy, techTree, leveling, recruitLevel } = this.ctx;
        const seat = this.actorSeat(action);
        switch (action.kind) {
            case 'buy': {
                const base = this.ctx.types.byId(action.typeId);
                if (!base) return false;
                // the size the buyer names: up to what the seat's pack size makes of it
                const size = action.packSize ?? 1;
                if (!Number.isInteger(size) || size < 1 || size > boughtPackSize(base, this.ctx.packSize[seat]!, this.ctx.packSizeSettings.maxPackCost)) return false;
                const type = packSizeType(base, size);
                const sandbox = this.ctx.editorSandbox === true;
                // structures aren't buyable — except the board extras
                if (!sandbox && type.structure && !type.extra) return false;
                // army units come from the seat's shop (its commander's own, else the normal one)
                const shop = this.ctx.types.shopFor(this.ctx.types.commander(this.ctx.commander[seat] ?? ''));
                if (!sandbox && (type.extra ? !isPlayerBuyable(type) : !shop.includes(type.id))) return false;
                // board extras by side (boardExtrasFor): Siege attacker Fire Bolt + Ward Stone,
                // defender the Wall, else Wall + Ward Stone — the editor's sandbox places anything
                if (!sandbox && type.extra && !yearBoardExtraAllowed(this.ctx.climbAttacker, action.team, type.id, this.ctx.wallsMode)) {
                    return false;
                }
                if (
                    !sandbox &&
                    !type.extra &&
                    !this.ctx.unlockedUnits[seat]!.includes(action.typeId)
                ) {
                    return false;
                }
                // per-round buy limit: permanent baseline + this round's extra
                // slots; board extras instead draw from their own supply budget
                const deploy = this.ctx.deployState;
                if (
                    !sandbox &&
                    !type.extra &&
                    deploy.used[seat]! >= deploy.limit[seat]! + deploy.extra[seat]!
                ) {
                    return false;
                }
                if (this.buysLeft(seat, type) <= 0) return false;
                if (
                    !sandbox &&
                    type.extra &&
                    deploy.extrasSpent[seat]! + economy.costOf(type) >
                        this.ctx.deploySettings.extrasBudgetPerRound
                ) {
                    return false;
                }
                // an active recruit level adds one level's premium on top
                // (the elite specialist pays it too — only the SWITCH is free
                // for them); extras never recruit levels
                const level = type.extra ? 1 : recruitLevel[seat]!;
                const premium = level > 1 ? levelCost(type, leveling) * (level - 1) : 0;
                if (economy.balance(seat) < economy.costOf(type) + premium) return false;
                const unit = placement.placeUnit(action.team, type, action.anchor, action.rotated, seat);
                if (!unit) return false;
                if (action.flipped && type.wall) unit.setWallTurn(unit.rotated, true);
                if (level > 1) {
                    economy.spend(seat, premium);
                    unit.level = level;
                    unit.upgradePaid += premium;
                    unit.refreshLevelBadge();
                }
                entry.paid = economy.costOf(type) + premium;
                entry.unit = unit;
                if (type.extra) deploy.extrasSpent[seat] = (this.ctx.deployState.extrasSpent[seat] ?? 0) + economy.costOf(type);
                else deploy.used[seat] = (this.ctx.deployState.used[seat] ?? 0) + 1;
                return true;
            }
            case 'buyRune': {
                if (!this.ctx.types.baseRuneIds.includes(action.itemId)) return false;
                if (!this.ctx.types.rune(action.itemId)) return false;
                const deploy = this.ctx.deployState;
                const ds = this.ctx.deploySettings;
                const cost = ds.baseRuneCost + (deploy.runesBought[seat] ?? 0) * ds.runeCostStep;
                if (!economy.spend(seat, cost)) return false;
                this.ctx.items[seat]!.push(action.itemId);
                entry.paid = cost;
                entry.grantedItems = [action.itemId];
                deploy.runesBought[seat] = (deploy.runesBought[seat] ?? 0) + 1;
                return true;
            }
            case 'move': {
                const unit = placement.unitById(action.unitId);
                // own packs only — an ally's lane is theirs to arrange
                if (!unit || unit.team !== action.team || unit.seat !== seat || !placement.canReposition(unit)) return false;
                entry.from = { ...unit.cell };
                return placement.moveUnit(unit, action.anchor);
            }
            case 'moveGroup': {
                const units = action.unitIds.map((id) => placement.unitById(id));
                const valid = units.every(
                    (u): u is Unit => !!u && u.team === action.team && u.seat === seat && placement.canReposition(u),
                );
                if (!valid) return false;
                return placement.moveUnits(units as Unit[], action.dc, action.dr);
            }
            case 'rotateGroup': {
                const units = action.turns.map((turn) => placement.unitById(turn.unitId));
                if (units.length === 0 || new Set(units).size !== units.length) return false;
                if (!units.every((u) => !!u && u.team === action.team && u.seat === seat && placement.canReposition(u))) return false;
                entry.turnsFrom = units.map((u) => ({ unitId: u!.id, anchor: { ...u!.cell }, rotated: u!.rotated, flipped: u!.flipped }));
                return placement.turnUnits(action.turns);
            }
            case 'rotate': {
                const unit = placement.unitById(action.unitId);
                if (!unit || unit.team !== action.team || unit.seat !== seat || !placement.canReposition(unit)) return false;
                entry.from = { ...unit.cell };
                entry.turnFrom = { rotated: unit.rotated, flipped: unit.flipped };
                return placement.rotateUnit(unit, action.anchor, action.turn);
            }
            case 'buyTech': {
                const type = this.ctx.types.byId(action.typeId);
                // gate on THIS seat's own picks — a talent outside your
                // loadout is unbuyable, which is also what keeps every
                // downstream `hasTech` consumer implicitly loadout-correct
                const tech =
                    type && isTechSelectedForUnit(type, action.techId, this.ctx.types, this.ctx.seats[seat]?.loadout)
                        ? this.ctx.types.talent(action.techId)
                        : null;
                if (!type || !tech) return false;
                if (techTree.has(seat, type.id, tech.id)) return false;
                // every owned tech of the type makes the remaining ones pricier
                // — per SEAT now, so this reads only your own count, never a
                // shared one two teammates could race to price differently
                const owned = techTree.ownedFor(seat, type.id).size;
                const cost = economy.techCostOf(tech, owned);
                if (!economy.spend(seat, cost)) return false;
                techTree.add(seat, type.id, tech.id);
                entry.paid = cost;
                return true;
            }
            case 'sellTech': {
                // the editor's sandbox only: a match never takes a talent back
                if (this.ctx.editorSandbox !== true) return false;
                const tech = this.ctx.types.talent(action.techId);
                if (!tech || !techTree.has(seat, action.typeId, tech.id)) return false;
                techTree.remove(seat, action.typeId, tech.id);
                // what the last of the type's talents cost (the escalation drops back by one)
                const refund = economy.techCostOf(tech, techTree.ownedFor(seat, action.typeId).size);
                economy.credit(seat, refund);
                entry.paid = refund;
                return true;
            }
            case 'buyLevel': {
                const unit = placement.unitById(action.unitId);
                const cost = unit ? levelCost(unit.type, leveling) : -1;
                const threshold = unit ? xpForNextLevel(unit, leveling) : -1;
                this.ctx.debugLog('buylevel', {
                    unitId: action.unitId,
                    seat,
                    actionTeam: action.team,
                    found: !!unit,
                    unitTeam: unit?.team,
                    unitSeat: unit?.seat,
                    isStructure: unit?.type.structure,
                    level: unit?.level,
                    maxLevel: leveling.maxLevel,
                    xp: unit?.xp,
                    threshold,
                    cost,
                    balance: economy.balance(seat),
                });
                if (!unit || unit.team !== action.team || unit.seat !== seat || unit.type.structure) return false;
                if (unit.level >= leveling.maxLevel) return false;
                if (unit.xp < threshold) return false;
                if (!economy.spend(seat, cost)) return false;
                entry.paid = cost;
                entry.xpBefore = unit.xp;
                unit.xp = Math.max(0, unit.xp - threshold);
                unit.level++;
                unit.upgradePaid += cost;
                unit.refreshLevelBadge();
                return true;
            }
            case 'buyStrongholdArcher': {
                // The side shares its keep, but every seat mans its own block
                // of pads and pays by its own count (see garrisonSeatSlots):
                // an ally's buy never changes where yours stands or its price,
                // so the two land the same in either arrival order.
                const keep = placement
                    .allUnits()
                    .find(
                        (u) =>
                            u.type.garrison &&
                            u.team === action.team &&
                            !u.destroyed &&
                            (action.unitId !== undefined ? u.id === action.unitId : u.type.baseAnchor === 'stronghold'),
                    );
                if (!keep) return false;
                const postedType = this.ctx.types.postedTypeOn(keep.type, action.postTypeId);
                if (!postedType) return false;
                const post = nextGarrisonPost(placement, keep, seat, postSize(postedType));
                if (!post) return false; // own block full, or the model lacks the pad
                // a posted unit is a bought pack: one of the round's buys, at its own price
                // — unless the match's Posted units setting makes them passive
                const rules = postedUnitsRules(this.ctx.postedUnits);
                if (rules.takesBuy && !this.deploySlotFree(seat)) return false;
                const cost = postPrice(this.ctx.types, keep.type, this.ctx.postedUnits, action.postTypeId);
                if (!economy.spend(seat, cost)) return false;
                entry.paid = cost;
                const archer = spawnGarrisonPost(placement, postedType, keep, action.team, seat)!;
                entry.strongholdArcherUnit = archer;
                entry.tookBuy = rules.takesBuy;
                if (rules.takesBuy) this.ctx.deployState.used[seat] = (this.ctx.deployState.used[seat] ?? 0) + 1;
                return true;
            }
            case 'buyLevelBatch': {
                const batch: { unitId: number; paid: number; xpBefore: number }[] = [];
                for (const unitId of action.unitIds) {
                    const unit = placement.unitById(unitId);
                    if (!unit || unit.team !== action.team || unit.seat !== seat || unit.type.structure) break;
                    if (unit.level >= leveling.maxLevel) break;
                    const threshold = xpForNextLevel(unit, leveling);
                    if (unit.xp < threshold) break;
                    const cost = levelCost(unit.type, leveling);
                    if (!economy.spend(seat, cost)) break;
                    batch.push({ unitId, paid: cost, xpBefore: unit.xp });
                    unit.xp = Math.max(0, unit.xp - threshold);
                    unit.level++;
                    unit.upgradePaid += cost;
                    unit.refreshLevelBadge();
                }
                if (batch.length === 0) return false;
                entry.levelBatch = batch;
                entry.paid = batch.reduce((sum, b) => sum + b.paid, 0);
                return true;
            }
            case 'recruitLevel': {
                // a commander that already recruits at a higher level has nothing to buy
                if ((this.ctx.types.commander(this.ctx.commander[seat] ?? '')?.effects?.recruitLevel ?? 1) > 1) {
                    return false;
                }
                if (recruitLevel[seat]! > 1) return false; // once per round
                if (!economy.spend(seat, leveling.recruitLevel2Cost)) return false;
                entry.paid = leveling.recruitLevel2Cost;
                recruitLevel[seat] = 2;
                return true;
            }
            case 'upgradeTower': {
                const unit = placement.unitById(action.unitId);
                // base buildings, and the extras that level: the wall, the tower (a garrison)
                if (!unit || unit.team !== action.team || !unit.type.structure || (unit.type.extra && !unit.type.wall && !unit.type.garrison)) {
                    return false;
                }
                const up = buildingUpgradeFor(unit, seat, this.ctx.towers);
                if (!up || up.maxed) return false;
                if (!economy.spend(seat, up.cost)) return false;
                entry.paid = up.cost;
                if (up.shared) unit.upgradesBySeat[seat] = up.own + 1;
                unit.level++;
                unit.upgradePaid += up.cost;
                liftWallPosts(placement, unit);
                unit.refreshLevelBadge();
                return true;
            }
            case 'buyWallPost': {
                // a wall's walkway post, or a seat on a carrier (UnitType.mount: the oliphant's basket)
                const wall = placement.unitById(action.unitId);
                const mount = wall?.type.mount;
                const posts = wall?.type.wall?.posts;
                if (!wall || wall.destroyed || wall.team !== action.team || wall.seat !== seat) return false;
                if (!mount && (!posts || !wall.wallWalk)) return false;
                const postedType = this.ctx.types.postedTypeOn(wall.type, action.postTypeId);
                const size = postedType ? postSize(postedType) : 1;
                if (!postedType || (mount ? freeMountSeat(placement, wall, size) : freeWallPost(placement, wall, size)) < 0) return false;
                // a posted unit is a bought pack: one of the round's buys, at its own price
                // — unless the match's Posted units setting makes them passive
                const rules = postedUnitsRules(this.ctx.postedUnits);
                if (rules.takesBuy && !this.deploySlotFree(seat)) return false;
                const cost = postPrice(this.ctx.types, wall.type, this.ctx.postedUnits, action.postTypeId);
                if (!economy.spend(seat, cost)) return false;
                const archer = mount
                    ? spawnMountPost(placement, postedType, wall, action.team, seat)
                    : spawnWallPost(placement, postedType, wall, action.team, seat);
                if (!archer) {
                    economy.credit(seat, cost);
                    return false;
                }
                entry.paid = cost;
                entry.strongholdArcherUnit = archer;
                entry.tookBuy = rules.takesBuy;
                if (rules.takesBuy) this.ctx.deployState.used[seat] = (this.ctx.deployState.used[seat] ?? 0) + 1;
                return true;
            }
            case 'setTargetMark': {
                const unit = placement.unitById(action.unitId);
                // an enemy wall or tower that stands on the board (the property is general; those only, for now)
                if (!unit || !isMarkable(unit.type) || unit.team === action.team || unit.team === 'horde') return false;
                if (isTargetMarked(unit, seat) === action.on) return false;
                entry.markBefore = unit.targetBy[seat];
                unit.targetBy[seat] = action.on ? !(unit.type.target ?? true) : undefined;
                return true;
            }
            case 'setEscort': {
                const unit = placement.unitById(action.unitId);
                if (!unit || !unit.type.escort || unit.team !== action.team || unit.seat !== seat) return false;
                if (!Number.isInteger(action.step) || action.step < 0 || action.step >= ESCORT_RADII.length || action.step === unit.escortStep) return false;
                entry.escortBefore = unit.escortStep;
                unit.escortStep = action.step;
                return true;
            }
            case 'setAimMode': {
                const unit = placement.unitById(action.unitId);
                if (!unit || unit.team !== action.team || unit.seat !== seat) return false;
                if (!unit.type.aimModes?.includes(action.mode) || action.mode === unit.aimMode) return false;
                entry.aimModeBefore = unit.aimMode;
                unit.aimMode = action.mode;
                return true;
            }
            case 'makeGate': {
                const wall = placement.unitById(action.unitId);
                const make = wall?.type.wall?.makeGate;
                if (!wall || !make || wall.destroyed || wall.team !== action.team || wall.seat !== seat) return false;
                const gateType = this.ctx.types.byId(make.typeId);
                if (!gateType?.wall) return false;
                if (!economy.spend(seat, make.cost)) return false;
                const archers = placement.allUnits().filter((u) => u.hostUnitId === wall.id);
                for (const a of archers) placement.removeUnit(a);
                placement.removeUnit(wall);
                // the wall's own spot, unchecked: it stood there (the zones may have moved since)
                const gate = placement.spawn(gateType, wall.cell, wall.team, wall.rotated, true, seat);
                if (!gate) {
                    placement.restoreUnit(wall);
                    for (const a of archers) placement.restoreUnit(a);
                    economy.credit(seat, make.cost);
                    return false;
                }
                gate.setWallTurn(wall.rotated, wall.flipped);
                gate.deployedRound = wall.deployedRound;
                gate.level = wall.level;
                gate.upgradePaid = wall.upgradePaid + make.cost;
                gate.targetBy = [...wall.targetBy];
                gate.refreshLevelBadge();
                entry.paid = make.cost;
                entry.unit = gate;
                entry.units = [wall, ...archers];
                return true;
            }
            case 'buildWallWalk': {
                const unit = placement.unitById(action.unitId);
                const wall = unit?.type.wall;
                if (!unit || !wall || unit.team !== action.team || unit.seat !== seat || unit.wallWalk) return false;
                // no longer bought: a wall comes with its walkway (autoWalk), a gate never gets one
                if (!wall.autoWalk) return false;
                const cost = wall.walkCost ?? 20;
                if (!economy.spend(seat, cost)) return false;
                entry.paid = cost;
                unit.upgradePaid += cost;
                unit.setWallWalk(true);
                return true;
            }
            case 'digMoat': {
                const unit = placement.unitById(action.unitId);
                if (!unit || unit.team !== action.team || unit.seat !== seat) return false;
                // a shared side: an ally's pack may be on its way into the ring on another machine
                if (seatIdsOf(this.ctx.seats, action.team).length !== 1) return false;
                if (placement.moatRefusal(unit) !== null) return false;
                if (!economy.spend(seat, MOAT_COST)) return false;
                entry.paid = MOAT_COST;
                // what of mine stands in the ring stays: in the water, it sinks in the battle (sim drowning)
                unit.moatRound = placement.currentRound;
                return true;
            }
            case 'buySellAbility': {
                if (this.ctx.sellState.owned[seat]) return false; // already unlocked
                if (!economy.spend(seat, this.ctx.sellSettings.abilityCost)) return false;
                entry.paid = this.ctx.sellSettings.abilityCost;
                this.ctx.sellState.owned[seat] = true;
                return true;
            }
            case 'buyRallyRouteAbility': {
                const max = rallyRouteBuyMax(this.ctx.climbAttacker, action.team);
                if ((this.ctx.rallyRouteBought[seat] ?? 0) >= max) return false;
                const cost = rallyRouteCost(this.ctx.rallyRouteSettings, this.ctx.rallyRouteBought[seat] ?? 0);
                if (!economy.spend(seat, cost)) return false;
                entry.paid = cost;
                this.ctx.rallyRouteBought[seat] = (this.ctx.rallyRouteBought[seat] ?? 0) + 1;
                // tactics are per-seat now too — your own charge, your own pool
                this.ctx.tactics[seat]!.push(RALLY_ROUTE_ID);
                entry.grantedTactics = [RALLY_ROUTE_ID];
                return true;
            }
            case 'buyMovePackAbility': {
                if (this.ctx.movePackOwned[seat]) return false; // once per match, per seat
                const cost = this.ctx.movePackSettings.abilityCost;
                if (!economy.spend(seat, cost)) return false;
                entry.paid = cost;
                this.ctx.movePackOwned[seat] = true;
                this.ctx.tactics[seat]!.push(MOVE_UNIT_ID);
                entry.grantedTactics = [MOVE_UNIT_ID];
                return true;
            }
            case 'buyForgeSpell': {
                const owned = this.ctx.forgeSpellOwned[seat];
                if (!owned || owned.includes(action.tacticId)) return false; // once each
                // Gate on the seat's OWN commander, not the team pool: an ally's
                // signature spell stays theirs to bring, and the gate is what
                // keeps a modified client from buying anything in the catalog.
                const pool = this.ctx.forgeSpellsOf(seat);
                const def = this.ctx.types.tactic(action.tacticId);
                // On the seat's own forge list it is the Stronghold's, at the Stronghold price;
                // any spell with a vanguardCost is also on the Vanguard's shelf for everyone.
                const fromForge = !!pool?.includes(action.tacticId) && this.ctx.hasSpellForge(action.team);
                if (!fromForge && def?.vanguardCost === undefined) return false;
                // price rides on the spell; no price means it is not sold here
                const cost = fromForge ? def?.strongholdCost : def?.vanguardCost;
                if (cost === undefined) return false;
                if (!economy.spend(seat, cost)) return false;
                entry.paid = cost;
                owned.push(action.tacticId);
                this.ctx.tactics[seat]!.push(action.tacticId);
                entry.grantedTactics = [action.tacticId];
                // usable from the next round on (the log entry is the charge's timer)
                if (this.ctx.forgeSpellDelay) entry.forgeCharging = true;
                return true;
            }
            case 'sellUnit': {
                const unit = placement.unitById(action.unitId);
                if (!unit || unit.destroyed || unit.team !== action.team || unit.seat !== seat) return false;
                let parts = this.boughtParts(unit);
                if (parts) {
                    // a tutor charge spent on it this round is free again
                    const gone = parts;
                    entry.freedCharges = this.log.filter(
                        (e) => e.round === entry.round && e.usedTactic === TUTOR_ID && gone.some((p) => p.unit === e.unit),
                    );
                    for (const e of entry.freedCharges) e.usedTactic = undefined;
                } else {
                    const refund = this.chargedSale(unit);
                    if (refund === null) return false;
                    // per-round ability charges first, then one-shot card tactics
                    const sell = this.ctx.sellState;
                    const abilityCharges = sell.owned[seat] ? this.ctx.sellSettings.maxPerRound : 0;
                    if (sell.used[seat]! < abilityCharges) sell.used[seat]!++;
                    else if (!this.consumeTacticCharge(entry, seat, SELL_UNIT_ID)) return false;
                    parts = [{ unit, purchase: null, refund, items: [...unit.items], itemRounds: [...unit.itemAppliedRound] }];
                }
                entry.sold = parts;
                // the posted units first, then what carries them
                for (const { unit: u, purchase, refund, items } of [...parts].reverse()) {
                    const owner = purchase ? this.actorSeat(purchase.action) : seat;
                    // Runes come back to the bag (fused or not) — selling the pack
                    // does not destroy them.
                    this.ctx.items[owner]!.push(...items);
                    u.items.length = 0;
                    u.itemAppliedRound.length = 0;
                    placement.removeUnit(u);
                    economy.credit(owner, refund);
                    if (purchase) {
                        this.countPurchase(purchase, -1);
                        purchase.soldAgain = true;
                    }
                }
                return true;
            }
            case 'mobilizeUnit': {
                const unit = placement.unitById(action.unitId);
                // own packs only — same scoping as sellUnit/applyItem
                if (!unit || unit.team !== action.team || unit.seat !== seat) return false;
                // structures stay put ('extra' siege buildings may move), and a
                // pack that is already draggable would burn the charge for free
                if (unit.type.structure && !unit.type.extra) return false;
                if (placement.canReposition(unit)) return false;
                if (!this.consumeTacticCharge(entry, seat, MOVE_UNIT_ID)) return false;
                entry.unit = unit;
                entry.deployedRoundBefore = unit.deployedRound;
                // canReposition() reads exactly this — restamping the pack to
                // the running round IS the unlock, and it expires by itself
                // when the round advances
                unit.deployedRound = placement.currentRound;
                return true;
            }
            case 'tutorUnit': {
                const unit = placement.unitById(action.unitId);
                // own packs only — same scoping as sellUnit/mobilizeUnit
                if (!unit || unit.team !== action.team || unit.seat !== seat) return false;
                if (unit.type.structure) return false;
                if (unit.level >= leveling.maxLevel) return false; // nothing left to teach
                const threshold = xpForNextLevel(unit, leveling);
                if (unit.xp >= threshold) return false; // already full — don't burn the charge
                if (!this.consumeTacticCharge(entry, seat, TUTOR_ID)) return false;
                entry.unit = unit;
                entry.xpBefore = unit.xp;
                // fill the bar exactly; buyLevel still gates on supply, and it
                // subtracts the threshold again so the pack is not left banked
                unit.xp = threshold;
                return true;
            }
            case 'buyDeploySlot': {
                if (this.ctx.deployState.extra[seat]! >= 1) return false; // once per round
                if (!economy.spend(seat, this.ctx.deploySettings.extraSlotCost)) return false;
                entry.paid = this.ctx.deploySettings.extraSlotCost;
                this.ctx.deployState.extra[seat] = (this.ctx.deployState.extra[seat] ?? 0) + 1;
                return true;
            }
            case 'buyRoundRangeBoost': {
                if (this.ctx.roundBoosts.range[seat]) return false;
                const cost = this.ctx.deploySettings.rangedRangeBoostCost;
                if (!economy.spend(seat, cost)) return false;
                entry.paid = cost;
                this.ctx.roundBoosts.range[seat] = true;
                return true;
            }
            case 'buyRoundSpeedBoost': {
                if (this.ctx.roundBoosts.speed[seat]) return false;
                const cost = this.ctx.deploySettings.armySpeedBoostCost;
                if (!economy.spend(seat, cost)) return false;
                entry.paid = cost;
                this.ctx.roundBoosts.speed[seat] = true;
                return true;
            }
            case 'buyCredit': {
                if (this.ctx.creditUsed[seat]!) return false; // once per round
                const gain = this.ctx.deploySettings.creditGain;
                economy.credit(seat, gain);
                entry.paid = gain; // undo takes the gain back
                this.ctx.creditUsed[seat] = true;
                this.ctx.creditDebt[seat] = true;
                return true;
            }
            case 'buyRuneSlot': {
                if (!this.ctx.hasRuneWorks(action.team)) return false;
                const { slots } = this.ctx.runeWorks;
                const cost = this.ctx.runeWorksSettings.slotCosts[slots[seat]!];
                if (cost === undefined) return false; // all of them owned
                if (!economy.spend(seat, cost)) return false;
                entry.paid = cost;
                slots[seat]!++;
                return true;
            }
            case 'upgradeRuneWorks': {
                if (!this.ctx.hasRuneWorks(action.team)) return false;
                const { levels } = this.ctx.runeWorks;
                const cost = runeWorksLevelCost(levels[seat]!, this.ctx.runeWorksSettings);
                if (cost === null || !economy.spend(seat, cost)) return false;
                entry.paid = cost;
                levels[seat]!++;
                return true;
            }
            case 'setRuneSlot': {
                if (!this.ctx.hasRuneWorks(action.team)) return false;
                if (!Number.isInteger(action.slot) || action.slot < 0 || action.slot >= this.ctx.runeWorks.slots[seat]!) return false;
                if (!this.ctx.types.baseRuneIds.includes(action.itemId)) return false;
                const picks = this.ctx.runeWorks.picks[seat]!;
                if (picks[action.slot] === action.itemId) return false;
                entry.runeBefore = picks[action.slot]!;
                picks[action.slot] = action.itemId;
                return true;
            }
            case 'fuseRunes': {
                const fused = fusedRuneId(action.itemId, action.ontoId);
                if (!fused || !this.ctx.types.rune(fused)) return false;
                const bag = this.ctx.items[seat]!;
                const onto = bag.indexOf(action.ontoId);
                const from = bag.findIndex((id, i) => id === action.itemId && i !== onto);
                if (onto < 0 || from < 0) return false;
                bag[onto] = fused;
                bag.splice(from, 1);
                return true;
            }
            case 'buyBoost': {
                const state = this.ctx.boostState[action.boost];
                const tier = state[seat]!;
                if (tier >= this.ctx.boostSettings.costs.length) return false; // maxed
                const cost = this.ctx.boostSettings.costs[tier]!;
                if (!economy.spend(seat, cost)) return false;
                entry.paid = cost;
                state[seat]!++;
                return true;
            }
            case 'buyPackSize': {
                const cost = this.ctx.packSizeSettings.costs[this.ctx.packSize[seat]! - 1];
                if (cost === undefined) return false; // the last one is bought
                if (!economy.spend(seat, cost)) return false;
                entry.paid = cost;
                this.ctx.packSize[seat]!++;
                return true;
            }
            case 'buyUnitLevel': {
                // a commander's own level counts: the next one is bought, at that level's price
                const own = this.ctx.types.commander(this.ctx.commander[seat] ?? '')?.effects?.recruitLevel ?? 1;
                const next = Math.max(own, this.ctx.unitLevel[seat]!) + 1;
                const cost = leveling.unitLevelCosts[next - 2];
                if (cost === undefined) return false; // the last one is bought
                if (!economy.spend(seat, cost)) return false;
                entry.paid = cost;
                entry.levelsBefore = { unit: this.ctx.unitLevel[seat]!, recruit: recruitLevel[seat]! };
                this.ctx.unitLevel[seat] = next;
                recruitLevel[seat] = Math.max(recruitLevel[seat]!, next);
                return true;
            }
            case 'sendSupply': {
                // only to an ally seat, never yourself; the recipient is
                // credited later (see game.ts startBuildPhase, which reads
                // this same round's sendSupply actions back out of the log)
                const to = this.ctx.seats[action.toSeat];
                if (!to || to.team !== action.team || action.toSeat === seat) return false;
                if (!Number.isFinite(action.amount) || action.amount <= 0) return false;
                if (!economy.spend(seat, action.amount)) return false;
                entry.paid = action.amount;
                return true;
            }
            case 'chooseCard': {
                // one starter pick per SEAT — every seat's own card decides
                // its own army, shop unlocks, tactic, speciality effect, and
                // HP contribution. Nothing here is primary-seat-gated
                // anymore: HP is additive (each seat's own startingHp adds
                // to the side's pool, from a zero baseline — see the
                // constructor), so the final total is order-independent
                // regardless of which seat's pick a client happens to apply
                // first. Speciality/flankSpawnMult are plain per-seat
                // overwrites of THIS SEAT's own slot, so they can never
                // race with a teammate's slot either. commanderHpFactor
                // scales both teams the same (Custom Game / GameSettings).
                if (this.ctx.starterPicked[seat]) return false;
                const card = this.ctx.types.commander(action.cardId);
                if (!card) return false;
                this.ctx.starterPicked[seat] = true;
                this.ctx.speciality[seat] = card.speciality;
                this.ctx.commander[seat] = card.id;
                if (card.effects?.flankSpawnMult !== undefined) {
                    this.ctx.flankSpawnMult[seat] = card.effects.flankSpawnMult;
                }
                entry.prevHp = this.ctx.hp.get(action.team);
                if (this.ctx.fixedSideHp != null) {
                    // campaign / tutorial / scenario: fixed side HP — commander startingHp ignored
                    this.ctx.hp.set(action.team, this.ctx.fixedSideHp[action.team]);
                } else {
                    const grantedHp = Math.round(card.startingHp * this.ctx.commanderHpFactor);
                    this.ctx.hp.set(action.team, this.ctx.hp.get(action.team) + grantedHp);
                }
                // shop unlocks are per-SEAT (your own card decides your own
                // buyable roster — no sharing, per-seat like items), so unlike
                // speciality/HP above this is unconditional, not primary-only.
                // Tutorial commander has an empty pool via starterUnlockedUnits —
                // bake the lesson roster into the logged chooseCard so resume
                // / hydrate restore the same shop (not an empty one).
                this.ctx.unlockedUnits[seat] =
                    card.id === TUTORIAL_START_CARD_ID
                        ? action.team === 'player'
                            ? (['dwarf'] as ShopUnitId[])
                            : (['archer'] as ShopUnitId[])
                        : card.id === TUTORIAL_3_START_CARD_ID
                          ? action.team === 'player'
                              ? (['dwarf', 'ballista'] as ShopUnitId[])
                              : (['dwarf', 'archer'] as ShopUnitId[])
                          : card.id === TUTORIAL_2_START_CARD_ID ||
                              card.id === TUTORIAL_4_START_CARD_ID ||
                              card.id === TUTORIAL_5_START_CARD_ID
                            ? []
                            : starterUnlockedUnits(card, this.ctx.types);
                if (this.ctx.playerUnlocks && action.team === 'player') {
                    this.ctx.unlockedUnits[seat] = [...this.ctx.playerUnlocks];
                }
                // items (tactics) are additive per CARD, not an overwrite like
                // speciality/HP/unlocks above — every seat's own pick grants
                // its own items into ITS OWN pool (items are per-seat, never
                // shared — see actions.ts applyItem), primary or not, so a
                // non-primary seat's tactic isn't silently dropped
                const runes = [...(card.items ?? []), ...(card.starterRunes ?? [])];
                if (runes.length > 0) {
                    this.ctx.items[seat]!.push(...runes);
                    entry.grantedItems = runes;
                }
                // the starting army — free, placed ring-wise from THIS SEAT's lane
                entry.units = [];
                for (const typeId of this.ctx.starterArmy ? card.units : []) {
                    const type = this.ctx.types.byId(typeId);
                    if (!type) continue;
                    const anchor = placement.findStartSpot(action.team, type, seat);
                    if (!anchor) continue;
                    const unit = placement.spawn(type, anchor, action.team, false, true, seat);
                    if (!unit) continue;
                    // the starting army counts as a round-1 deployment, so the
                    // player can still arrange it freely in the first round
                    unit.deployedRound = 1;
                    entry.units.push(unit);
                }
                return true;
            }
            case 'applyItem': {
                const unit = placement.unitById(action.unitId);
                // items are a per-SEAT pool now (never shared) — a seat may
                // only equip its own items onto its own units, so there's no
                // resource two different clients could both grab at once
                if (!unit || unit.team !== action.team || unit.seat !== seat || unit.type.structure) {
                    return false;
                }
                if (unit.items.length >= itemSlotLimit(unit.type)) return false;
                if (!this.ctx.types.rune(action.itemId)) return false;
                const inventory = this.ctx.items[seat]!;
                const held = inventory.indexOf(action.itemId);
                if (held < 0) return false;
                inventory.splice(held, 1);
                unit.items.push(action.itemId);
                unit.itemAppliedRound.push(entry.round);
                entry.itemSlot = unit.items.length - 1;
                return true;
            }
            case 'removeItem': {
                const unit = placement.unitById(action.unitId);
                if (!unit || unit.team !== action.team || unit.seat !== seat || unit.type.structure) {
                    return false;
                }
                const { slot, itemId } = action;
                if (slot < 0 || slot >= unit.items.length || unit.items[slot] !== itemId) {
                    return false;
                }
                // only the inserter's this-deploy applications — fused after lock-in
                if (unit.itemAppliedRound[slot] !== entry.round) return false;
                const appliedRound = unit.itemAppliedRound[slot]!;
                unit.items.splice(slot, 1);
                unit.itemAppliedRound.splice(slot, 1);
                this.ctx.items[seat]!.push(itemId);
                entry.itemSlot = slot;
                entry.itemAppliedRound = appliedRound;
                return true;
            }
            case 'forgeLight': {
                if (this.ctx.forgeLitBy[action.team] !== null) return false; // already paid
                const oven = this.ctx.forgeSlots[action.team]!;
                const product = resolveForge(this.ctx.types, oven, this.ctx.forgePoolOf(action.team)).product;
                if (!product) return false; // nothing complete to pay for
                const cost = forgeProductCost(this.ctx.types, product);
                if (!economy.spend(seat, cost)) return false;
                entry.paid = cost;
                this.ctx.forgeLitBy[action.team] = seat;
                return true;
            }
            case 'forgeUnlight': {
                // Only the seat that paid may take it back, which also keeps the
                // refund honest on a shared oven: an ally cannot cancel your
                // burn and pocket the supply.
                if (this.ctx.forgeLitBy[action.team] !== seat) return false;
                const oven = this.ctx.forgeSlots[action.team]!;
                const product = resolveForge(this.ctx.types, oven, this.ctx.forgePoolOf(action.team)).product;
                // the oven was sealed while lit, so this is what was paid for
                const cost = product ? forgeProductCost(this.ctx.types, product) : 0;
                economy.credit(seat, cost);
                entry.paid = cost;
                this.ctx.forgeLitBy[action.team] = null;
                return true;
            }
            case 'forgeInsert': {
                if (!this.ctx.types.rune(action.itemId)) return false;
                // a lit oven is paid for: changing its runes would change what
                // was bought, so it is sealed until it resolves
                if (this.ctx.forgeLitBy[action.team] !== null) return false;
                const oven = this.ctx.forgeSlots[action.team]!;
                // own block only (see forgeSeatSlotRange): a drop on any slot —
                // an ally's included — lands in this seat's first free one
                const range = forgeSeatSlotRange(seatIdsOf(this.ctx.seats, action.team), seat);
                if (!range) return false;
                const asked = action.slot;
                const slot =
                    asked !== undefined && asked >= range.start && asked < range.end && oven[asked] === null
                        ? asked
                        : forgeSeatFirstFree(oven, range);
                if (slot < 0 || slot >= oven.length) return false;
                const inventory = this.ctx.items[seat]!;
                const held = inventory.indexOf(action.itemId);
                if (held < 0) return false;
                inventory.splice(held, 1);
                oven[slot] = { itemId: action.itemId, seat, round: entry.round };
                entry.itemSlot = slot;
                return true;
            }
            case 'forgeFill': {
                if (this.ctx.forgeLitBy[action.team] !== null) return false; // sealed, see forgeInsert
                const ids = action.itemIds;
                if (ids.length === 0 || ids.length > FORGE_SLOTS_PER_PLAYER) return false;
                for (const id of ids) {
                    if (!this.ctx.types.rune(id)) return false;
                }
                const oven = this.ctx.forgeSlots[action.team]!;
                const range = forgeSeatSlotRange(seatIdsOf(this.ctx.seats, action.team), seat);
                if (!range) return false;
                // own block only (see forgeSeatSlotRange)
                const free: number[] = [];
                for (let i = range.start; i < range.end && i < oven.length; i++) if (oven[i] === null) free.push(i);
                if (free.length < ids.length) return false;
                const inventory = this.ctx.items[seat]!;
                const bag = new Map<string, number>();
                for (const id of inventory) bag.set(id, (bag.get(id) ?? 0) + 1);
                const need = new Map<string, number>();
                for (const id of ids) need.set(id, (need.get(id) ?? 0) + 1);
                for (const [id, n] of need) {
                    if ((bag.get(id) ?? 0) < n) return false;
                }
                const placed: { slot: number; itemId: string }[] = [];
                for (let k = 0; k < ids.length; k++) {
                    const itemId = ids[k]!;
                    const slot = free[k]!;
                    const held = inventory.indexOf(itemId);
                    if (held < 0) return false;
                    inventory.splice(held, 1);
                    oven[slot] = { itemId, seat, round: entry.round };
                    placed.push({ slot, itemId });
                }
                entry.forgeFillSlots = placed;
                return true;
            }
            case 'forgeRemove': {
                if (this.ctx.forgeLitBy[action.team] !== null) return false; // sealed, see forgeInsert
                const oven = this.ctx.forgeSlots[action.team]!;
                const { slot, itemId } = action;
                // own block only: only this seat's own actions ever change it,
                // so the index names the same rune on every machine
                const range = forgeSeatSlotRange(seatIdsOf(this.ctx.seats, action.team), seat);
                if (!range || slot < range.start || slot >= range.end || slot >= oven.length) return false;
                const cur = oven[slot];
                if (!cur || cur.itemId !== itemId) return false;
                // only the inserter, and only this deploy (same as pack remove)
                if (cur.seat !== seat || cur.round !== entry.round) return false;
                oven[slot] = null;
                this.ctx.items[seat]!.push(itemId);
                entry.itemSlot = slot;
                entry.itemAppliedRound = cur.round;
                return true;
            }
            case 'roundCard': {
                // per SEAT now (was primary-only): each seat picks its own
                // card, own economy, own units/items/tactics — no shared
                // side-wide resource left here to race over
                if (this.ctx.roundCardTaken[seat]) return false; // one per seat per round
                if (action.cardId === null) {
                    // skip: take the consolation supply instead
                    const reward = skipReward(entry.round);
                    economy.credit(seat, reward);
                    entry.paid = -reward;
                    this.ctx.roundCardTaken[seat] = true;
                    return true;
                }
                const prices = {
                    leveling: this.ctx.leveling,
                    sell: this.ctx.sellSettings,
                    rallyRoute: this.ctx.rallyRouteSettings,
                    movePack: this.ctx.movePackSettings,
                    deploy: this.ctx.deploySettings,
                };
                const card = giftCard(action.cardId, entry.round, this.ctx.types, prices) ?? this.ctx.types.roundCard(action.cardId);
                if (!card) return false;
                if (!economy.spend(seat, card.cost)) return false;
                entry.paid = card.cost;
                entry.units = [];
                for (const typeId of card.units ?? []) {
                    const type = this.ctx.types.byId(typeId);
                    if (!type) continue;
                    const anchor = placement.findStartSpot(action.team, type, seat);
                    if (!anchor) continue;
                    const unit = placement.spawn(type, anchor, action.team, false, true, seat);
                    if (!unit) continue;
                    if (card.unitLevel && card.unitLevel > 1) {
                        unit.level = card.unitLevel;
                        unit.refreshLevelBadge();
                    }
                    entry.units.push(unit); // movable: deployedRound = this round
                }
                // a unit from a card is unlocked in the shop from here on (its one unlock a round stays free)
                for (const typeId of card.units ?? []) {
                    if (!this.ctx.unlockedUnits[seat]!.includes(typeId)) this.ctx.unlockedUnits[seat]!.push(typeId);
                }
                if (card.items) {
                    this.ctx.items[seat]!.push(...card.items);
                    entry.grantedItems = [...card.items];
                }
                if (card.tactics) {
                    this.ctx.tactics[seat]!.push(...card.tactics);
                    entry.grantedTactics = [...card.tactics];
                }
                if (card.flankSpawnHalf) {
                    // round cards are primary-seat-only (gated above)
                    this.ctx.flankSpawnMult[seat] = FLANK_SPAWN_HALF_MULT;
                }
                this.ctx.roundCardTaken[seat] = true;
                return true;
            }
            case 'forfeitSide': {
                this.ctx.hp.set(action.team, 0);
                // hp alone has no natural "check for match over" hook the
                // way a battle result does (endBattlePhase checks HP right
                // after applying it) — this is what triggers the same
                // check on every client, live AND on a later replay/resume
                // catch-up, uniformly
                this.ctx.onForfeit(action.team);
                return true;
            }
            case 'endDeployment': {
                if (this.ctx.seatReady[seat]) return false; // this seat already locked in
                this.ctx.seatReady[seat] = true;
                // the side locks when its last seat does
                const sideReady = this.ctx.seats.every(
                    (def, i) => def.team !== action.team || this.ctx.seatReady[i],
                );
                if (!sideReady) return true;
                if (this.ctx.deployReady[action.team]) return false;
                this.ctx.deployReady[action.team] = true;
                this.ctx.onEndDeployment(action.team);
                return true;
            }
            case 'unlockUnit': {
                if (this.ctx.unlockUsedThisRound[seat]) return false;
                if (this.ctx.unlockedUnits[seat]!.includes(action.typeId)) return false;
                // a `secret` unit is a normal unlock here: only the unlock dialog hides it until
                // the player's Shift+P (a local, UI-only cheat — so it works in multiplayer:
                // every peer applies this same action, nobody needs to know about the cheat)
                if (action.team === 'player' && this.ctx.playerUnlockable && !this.ctx.playerUnlockable.includes(action.typeId)) {
                    return false;
                }
                const unlockCommander = this.ctx.types.commander(this.ctx.commander[seat] ?? '');
                if (!this.ctx.types.shopFor(unlockCommander).includes(action.typeId)) return false;
                const cost = unlockCostFor(action.typeId, unlockCommander, this.ctx.types);
                if (!Number.isFinite(cost)) return false;
                if (cost > 0 && !economy.spend(seat, cost)) return false;
                this.ctx.unlockedUnits[seat]!.push(action.typeId);
                this.ctx.unlockUsedThisRound[seat] = true;
                entry.paid = cost;
                return true;
            }
            case 'placeRallyRoute': {
                if (!this.ctx.types.tactic(RALLY_ROUTE_ID)) return false;
                // per-seat charge pool and per-seat placement count — your
                // own routes draw only from your own charges, never an ally's
                const max = this.ctx.tactics[seat]!.filter((id) => id === RALLY_ROUTE_ID).length;
                const placed = this.ctx.rallyRoutes.filter((r) => r.seat === seat).length;
                if (max < 1 || placed >= max) return false;
                const maxSpan = this.ctx.types.tactic(RALLY_ROUTE_ID)!.maxSpan;
                // every leg stays on the board (a route aimed off the edge is
                // pulled back in, not cut off)
                const start = this.onBoard(action.startX, action.startZ, RALLY_ROUTE_RADIUS);
                const midAim = this.onBoard(action.midX, action.midZ, RALLY_ROUTE_RADIUS);
                const mid = clampTacticEnd(start.x, start.z, midAim.x, midAim.z, maxSpan);
                const endAim = this.onBoard(action.endX, action.endZ, RALLY_ROUTE_RADIUS);
                const end = clampTacticEnd(mid.x, mid.z, endAim.x, endAim.z, maxSpan);
                const route: RallyRoute = {
                    id: nextTacticId(this.ctx.rallyRouteIds, seat),
                    team: action.team,
                    seat,
                    startX: start.x,
                    startZ: start.z,
                    midX: mid.x,
                    midZ: mid.z,
                    endX: end.x,
                    endZ: end.z,
                };
                this.ctx.rallyRoutes.push(route);
                entry.rallyRoute = route;
                return true;
            }
            case 'removeRallyRoute': {
                // own placements only
                const i = this.ctx.rallyRoutes.findIndex(
                    (r) => r.id === action.routeId && r.seat === seat,
                );
                if (i < 0) return false;
                entry.rallyRoute = this.ctx.rallyRoutes[i];
                this.ctx.rallyRoutes.splice(i, 1);
                return true;
            }
            case 'placeOilSpill': {
                const tactic = this.ctx.types.tactic(OIL_SPILL_ID);
                if (!tactic) return false;
                // charge cooldown from the log (stamps wipe each round; CD does not)
                if (!this.consumeTacticCharge(entry, seat, OIL_SPILL_ID)) return false;
                const { round } = this.ctx.clock();
                const duration =
                    tactic.oilDurationRounds ?? OIL_SPILL_DURATION_ROUNDS;
                const radius = tactic.oilRadius ?? OIL_SPILL_RADIUS;
                const start = this.onBoard(action.startX, action.startZ, radius);
                const endAim = this.onBoard(action.endX, action.endZ, radius);
                const end = clampTacticEnd(start.x, start.z, endAim.x, endAim.z);
                const stamp: OilStamp = {
                    id: nextTacticId(this.ctx.oilStampIds, seat),
                    team: action.team,
                    seat,
                    startX: start.x,
                    startZ: start.z,
                    endX: end.x,
                    endZ: end.z,
                    radius,
                    placedRound: round,
                    expiresRound: round + duration - 1,
                };
                this.ctx.oilStamps.push(stamp);
                entry.oilStamp = stamp;
                // stamps are intent-only until battle start — keep field on baseline
                resetOilFieldToBaseline(this.ctx);
                return true;
            }
            case 'removeOilSpill': {
                // own placements only (cancel this round's intent — frees the charge)
                const i = this.ctx.oilStamps.findIndex(
                    (s) => s.id === action.stampId && s.seat === seat,
                );
                if (i < 0) return false;
                const removed = this.ctx.oilStamps[i]!;
                entry.oilStamp = removed;
                this.ctx.oilStamps.splice(i, 1);
                this.clearOilChargeSpend(removed.id);
                resetOilFieldToBaseline(this.ctx);
                return true;
            }
            case 'placeSpell': {
                const tactic = this.ctx.types.tactic(action.tacticId);
                if (!tactic || !usesSpellPlacement(tactic)) return false;
                if (
                    tactic.targeting !== 'point' &&
                    tactic.targeting !== 'two-point' &&
                    tactic.targeting !== 'point-yaw'
                ) {
                    return false;
                }
                if (tactic.targeting === 'two-point' &&
                    (action.endX === undefined || action.endZ === undefined)) {
                    return false;
                }
                if (tactic.targeting === 'point-yaw' && action.yaw === undefined) {
                    return false;
                }
                const { round } = this.ctx.clock();
                // charges: inventory minus stamps still pending or cooling down
                // — per seat now, own charges never shared with an ally
                const inventory =
                    this.ctx.tactics[seat]!.filter((id) => id === action.tacticId).length -
                    this.chargingSpells(seat, action.tacticId, round);
                const blocking = this.ctx.spellStamps.filter(
                    (s) =>
                        s.seat === seat &&
                        s.tacticId === action.tacticId &&
                        s.placedRound >= round - tactic.cooldownRounds,
                ).length;
                if (blocking >= inventory) return false;
                // the whole area stays on the board: aimed over the edge the
                // spell slides back in rather than having its effect cut off
                // by the board's border (the aiming UI clamps the same way)
                const radius = tactic.radius ?? 0;
                const at = this.onBoard(action.x, action.z, radius);
                // safe zone binds here, not only in the aiming UI
                if (
                    tactic.respectsSafeZone &&
                    pointInSafeZone(
                        this.ctx.placement.allUnits(),
                        action.team,
                        at.x,
                        at.z,
                        radius,
                    )
                ) {
                    return false;
                }
                // capsule end pulled toward start so peers agree on the span
                let end: { x: number; z: number } | null = null;
                if (action.endX !== undefined && action.endZ !== undefined) {
                    const aim = this.onBoard(action.endX, action.endZ, radius);
                    end = clampTacticEnd(at.x, at.z, aim.x, aim.z, tactic.maxSpan);
                }
                const stamp: SpellStamp = {
                    id: nextTacticId(this.ctx.spellStampIds, seat),
                    tacticId: action.tacticId,
                    team: action.team,
                    seat,
                    x: at.x,
                    z: at.z,
                    ...(end ? { endX: end.x, endZ: end.z } : {}),
                    ...(action.yaw !== undefined ? { yaw: action.yaw } : {}),
                    placedRound: round,
                };
                this.ctx.spellStamps.push(stamp);
                entry.spellStamp = stamp;
                return true;
            }
            case 'removeSpell': {
                const { round } = this.ctx.clock();
                // own placements only
                const i = this.ctx.spellStamps.findIndex(
                    (s) =>
                        s.id === action.stampId &&
                        s.seat === seat &&
                        s.placedRound === round, // fired stamps are history
                );
                if (i < 0) return false;
                entry.spellStamp = this.ctx.spellStamps[i];
                this.ctx.spellStamps.splice(i, 1);
                return true;
            }
        }
    }

    /** exact inverse of apply — safe because a round's reverts run newest-first */
    private revert(e: LogEntry): void {
        const { placement, economy, techTree } = this.ctx;
        const action = e.action;
        const seat = this.actorSeat(action);
        // gone and paid back already (an ally's archer on a tower its owner sold again)
        if (e.soldAgain) return;
        switch (action.kind) {
            case 'buy':
                placement.discardUnit(e.unit!);
                economy.credit(seat, e.paid!);
                if (e.unit!.type.extra) {
                    this.ctx.deployState.extrasSpent[seat] = (this.ctx.deployState.extrasSpent[seat] ?? 0) - e.paid!;
                } else {
                    this.ctx.deployState.used[seat] = (this.ctx.deployState.used[seat] ?? 0) - 1;
                }
                break;
            case 'buyRune': {
                const bag = this.ctx.items[seat]!;
                const id = action.itemId;
                const i = bag.lastIndexOf(id);
                if (i >= 0) bag.splice(i, 1);
                economy.credit(seat, e.paid!);
                this.ctx.deployState.runesBought[seat] = Math.max(
                    0,
                    (this.ctx.deployState.runesBought[seat] ?? 0) - 1,
                );
                break;
            }
            case 'move':
                placement.moveUnit(placement.unitById(action.unitId)!, e.from!);
                break;
            case 'moveGroup':
                placement.moveUnits(
                    action.unitIds.map((id) => placement.unitById(id)!),
                    -action.dc,
                    -action.dr,
                );
                break;
            case 'rotateGroup':
                placement.turnUnits(e.turnsFrom!);
                break;
            case 'rotate':
                placement.rotateUnit(placement.unitById(action.unitId)!, e.from, e.turnFrom);
                break;
            case 'buyTech':
                techTree.remove(seat, action.typeId, action.techId);
                economy.credit(seat, e.paid!);
                break;
            case 'sellTech':
                techTree.add(seat, action.typeId, action.techId);
                economy.spend(seat, e.paid!);
                break;
            case 'buyLevel': {
                const unit = placement.unitById(action.unitId)!;
                unit.level--;
                unit.xp = e.xpBefore!;
                unit.upgradePaid -= e.paid!;
                unit.refreshLevelBadge();
                economy.credit(seat, e.paid!);
                break;
            }
            case 'buyStrongholdArcher': {
                if (e.strongholdArcherUnit) placement.discardUnit(e.strongholdArcherUnit);
                economy.credit(seat, e.paid!);
                if (e.tookBuy !== false) this.ctx.deployState.used[seat] = (this.ctx.deployState.used[seat] ?? 0) - 1;
                break;
            }
            case 'buyLevelBatch': {
                const batch = e.levelBatch ?? [];
                for (let i = batch.length - 1; i >= 0; i--) {
                    const step = batch[i]!;
                    const unit = placement.unitById(step.unitId);
                    if (!unit) continue;
                    unit.level--;
                    unit.xp = step.xpBefore;
                    unit.upgradePaid -= step.paid;
                    unit.refreshLevelBadge();
                }
                economy.credit(seat, e.paid ?? batch.reduce((sum, b) => sum + b.paid, 0));
                break;
            }
            case 'recruitLevel':
                this.ctx.recruitLevel[seat] = 1;
                economy.credit(seat, e.paid!);
                break;
            case 'upgradeTower': {
                const unit = placement.unitById(action.unitId)!;
                if (unit.type.baseAnchor === 'stronghold') unit.upgradesBySeat[seat] = (unit.upgradesBySeat[seat] ?? 1) - 1;
                unit.level--;
                unit.upgradePaid -= e.paid!;
                unit.refreshLevelBadge();
                liftWallPosts(placement, unit);
                economy.credit(seat, e.paid!);
                break;
            }
            case 'buyWallPost': {
                if (e.strongholdArcherUnit) placement.discardUnit(e.strongholdArcherUnit);
                economy.credit(seat, e.paid!);
                if (e.tookBuy !== false) this.ctx.deployState.used[seat] = (this.ctx.deployState.used[seat] ?? 0) - 1;
                break;
            }
            case 'setTargetMark': {
                const unit = placement.unitById(action.unitId);
                if (unit) unit.targetBy[seat] = e.markBefore;
                break;
            }
            case 'setEscort': {
                const unit = placement.unitById(action.unitId);
                if (unit) unit.escortStep = e.escortBefore ?? 0;
                break;
            }
            case 'setAimMode': {
                const unit = placement.unitById(action.unitId);
                if (unit) unit.aimMode = e.aimModeBefore ?? 'default';
                break;
            }
            case 'makeGate': {
                placement.discardUnit(e.unit!);
                for (const u of e.units ?? []) placement.restoreUnit(u);
                economy.credit(seat, e.paid!);
                break;
            }
            case 'buildWallWalk': {
                const unit = placement.unitById(action.unitId)!;
                unit.upgradePaid -= e.paid!;
                unit.setWallWalk(false);
                economy.credit(seat, e.paid!);
                break;
            }
            case 'digMoat':
                placement.unitById(action.unitId)!.moatRound = null;
                economy.credit(seat, e.paid!);
                break;
            case 'buySellAbility':
                this.ctx.sellState.owned[seat] = false;
                economy.credit(seat, e.paid!);
                break;
            case 'buyRallyRouteAbility': {
                this.ctx.rallyRouteBought[seat] = Math.max(0, (this.ctx.rallyRouteBought[seat] ?? 0) - 1);
                for (const id of e.grantedTactics ?? []) {
                    const i = this.ctx.tactics[seat]!.lastIndexOf(id);
                    if (i >= 0) this.ctx.tactics[seat]!.splice(i, 1);
                }
                // drop excess placed routes (own only) if the charge was already used
                const max = this.ctx.tactics[seat]!.filter((id) => id === RALLY_ROUTE_ID).length;
                for (let i = this.ctx.rallyRoutes.length - 1; i >= 0; i--) {
                    const route = this.ctx.rallyRoutes[i]!;
                    if (route.seat !== seat) continue;
                    const placed = this.ctx.rallyRoutes.filter((r) => r.seat === seat).length;
                    if (placed <= max) break;
                    this.ctx.rallyRoutes.splice(i, 1);
                }
                economy.credit(seat, e.paid!);
                break;
            }
            case 'sellUnit': {
                for (const { unit, purchase, refund, items, itemRounds } of e.sold!) {
                    const owner = purchase ? this.actorSeat(purchase.action) : seat;
                    const bag = this.ctx.items[owner]!;
                    for (const id of [...items].reverse()) {
                        const at = bag.lastIndexOf(id);
                        if (at >= 0) bag.splice(at, 1);
                    }
                    unit.items.push(...items);
                    unit.itemAppliedRound.push(...itemRounds);
                    placement.restoreUnit(unit);
                    economy.spend(owner, refund); // take the refund back
                    if (purchase) {
                        this.countPurchase(purchase, 1);
                        purchase.soldAgain = undefined;
                    } else if (e.usedTactic === undefined) {
                        // a spent one-shot charge frees up when undoLast drops the log
                        // entry (its use record IS the log entry) — only the per-round
                        // ability counter needs rolling back by hand
                        this.ctx.sellState.used[seat]!--;
                    }
                }
                for (const c of e.freedCharges ?? []) c.usedTactic = TUTOR_ID;
                break;
            }
            case 'buyForgeSpell': {
                const owned = this.ctx.forgeSpellOwned[seat];
                for (const id of e.grantedTactics ?? []) {
                    const t = this.ctx.tactics[seat]!.lastIndexOf(id);
                    if (t >= 0) this.ctx.tactics[seat]!.splice(t, 1);
                    const o = owned ? owned.lastIndexOf(id) : -1;
                    if (owned && o >= 0) owned.splice(o, 1);
                }
                economy.credit(seat, e.paid!);
                break;
            }
            case 'buyMovePackAbility': {
                this.ctx.movePackOwned[seat] = false;
                for (const id of e.grantedTactics ?? []) {
                    const i = this.ctx.tactics[seat]!.lastIndexOf(id);
                    if (i >= 0) this.ctx.tactics[seat]!.splice(i, 1);
                }
                economy.credit(seat, e.paid!);
                break;
            }
            case 'tutorUnit':
                // the spent charge frees up with the log entry (see sellUnit)
                e.unit!.xp = e.xpBefore!;
                break;
            case 'mobilizeUnit':
                // the spent charge frees up with the log entry (see sellUnit)
                e.unit!.deployedRound = e.deployedRoundBefore!;
                break;
            case 'buyDeploySlot':
                this.ctx.deployState.extra[seat] = (this.ctx.deployState.extra[seat] ?? 0) - 1;
                economy.credit(seat, e.paid!);
                break;
            case 'buyRoundRangeBoost':
                this.ctx.roundBoosts.range[seat] = false;
                economy.credit(seat, e.paid!);
                break;
            case 'buyRoundSpeedBoost':
                this.ctx.roundBoosts.speed[seat] = false;
                economy.credit(seat, e.paid!);
                break;
            case 'buyCredit':
                this.ctx.creditUsed[seat] = false;
                this.ctx.creditDebt[seat] = false;
                economy.spend(seat, e.paid!); // take the gain back
                break;
            case 'buyRuneSlot':
                this.ctx.runeWorks.slots[seat]!--;
                economy.credit(seat, e.paid!);
                break;
            case 'upgradeRuneWorks':
                this.ctx.runeWorks.levels[seat]!--;
                economy.credit(seat, e.paid!);
                break;
            case 'setRuneSlot':
                this.ctx.runeWorks.picks[seat]![action.slot] = e.runeBefore!;
                break;
            case 'fuseRunes': {
                const bag = this.ctx.items[seat]!;
                const i = bag.lastIndexOf(fusedRuneId(action.itemId, action.ontoId)!);
                if (i >= 0) bag.splice(i, 1);
                bag.push(action.ontoId, action.itemId);
                break;
            }
            case 'buyBoost':
                this.ctx.boostState[action.boost][seat]!--;
                economy.credit(seat, e.paid!);
                break;
            case 'buyPackSize':
                this.ctx.packSize[seat]!--;
                economy.credit(seat, e.paid!);
                break;
            case 'buyUnitLevel':
                this.ctx.unitLevel[seat] = e.levelsBefore!.unit;
                this.ctx.recruitLevel[seat] = e.levelsBefore!.recruit;
                economy.credit(seat, e.paid!);
                break;
            case 'sendSupply':
                // just refunds the sender — the log entry itself IS the
                // pending delivery record, so removing it (undoLast already
                // dropped it before calling revert) is the whole cancellation
                economy.credit(seat, e.paid!);
                break;
            case 'applyItem': {
                const unit = placement.unitById(action.unitId)!;
                const worn =
                    e.itemSlot !== undefined && unit.items[e.itemSlot] === action.itemId
                        ? e.itemSlot
                        : unit.items.lastIndexOf(action.itemId);
                if (worn >= 0) {
                    unit.items.splice(worn, 1);
                    unit.itemAppliedRound.splice(worn, 1);
                }
                this.ctx.items[seat]!.push(action.itemId); // seat = actorSeat(action), its own pool
                break;
            }
            case 'removeItem': {
                const unit = placement.unitById(action.unitId)!;
                const slot = e.itemSlot ?? action.slot;
                const applied = e.itemAppliedRound ?? e.round;
                unit.items.splice(slot, 0, action.itemId);
                unit.itemAppliedRound.splice(slot, 0, applied);
                const bag = this.ctx.items[seat]!;
                const i = bag.lastIndexOf(action.itemId);
                if (i >= 0) bag.splice(i, 1);
                break;
            }
            case 'forgeLight':
                this.ctx.forgeLitBy[action.team] = null;
                economy.credit(seat, e.paid!);
                break;
            case 'forgeUnlight':
                // put it back on the fire and take the refund away again
                economy.spend(seat, e.paid!);
                this.ctx.forgeLitBy[action.team] = seat;
                break;
            case 'forgeInsert': {
                const oven = this.ctx.forgeSlots[action.team]!;
                const slot = e.itemSlot ?? action.slot ?? 0;
                oven[slot] = null;
                this.ctx.items[seat]!.push(action.itemId);
                break;
            }
            case 'forgeFill': {
                const oven = this.ctx.forgeSlots[action.team]!;
                const placed = e.forgeFillSlots ?? [];
                // remove in reverse so later slots stay valid if we ever compacted
                for (let i = placed.length - 1; i >= 0; i--) {
                    const p = placed[i]!;
                    oven[p.slot] = null;
                    this.ctx.items[seat]!.push(p.itemId);
                }
                break;
            }
            case 'forgeRemove': {
                const oven = this.ctx.forgeSlots[action.team]!;
                const slot = e.itemSlot ?? action.slot;
                oven[slot] = {
                    itemId: action.itemId,
                    seat,
                    round: e.itemAppliedRound ?? e.round,
                };
                const bag = this.ctx.items[seat]!;
                const i = bag.lastIndexOf(action.itemId);
                if (i >= 0) bag.splice(i, 1);
                break;
            }
            case 'placeRallyRoute': {
                const route = e.rallyRoute!;
                const i = this.ctx.rallyRoutes.findIndex((r) => r.id === route.id);
                if (i >= 0) this.ctx.rallyRoutes.splice(i, 1);
                break;
            }
            case 'removeRallyRoute': {
                this.ctx.rallyRoutes.push(e.rallyRoute!);
                break;
            }
            case 'placeOilSpill': {
                const stamp = e.oilStamp!;
                const i = this.ctx.oilStamps.findIndex((s) => s.id === stamp.id);
                if (i >= 0) this.ctx.oilStamps.splice(i, 1);
                resetOilFieldToBaseline(this.ctx);
                break;
            }
            case 'removeOilSpill': {
                this.ctx.oilStamps.push(e.oilStamp!);
                this.restoreOilChargeSpend(e.oilStamp!.id);
                resetOilFieldToBaseline(this.ctx);
                break;
            }
            case 'placeSpell': {
                const stamp = e.spellStamp!;
                const i = this.ctx.spellStamps.findIndex((s) => s.id === stamp.id);
                if (i >= 0) this.ctx.spellStamps.splice(i, 1);
                break;
            }
            case 'removeSpell': {
                this.ctx.spellStamps.push(e.spellStamp!);
                break;
            }
            case 'chooseCard':
            case 'roundCard':
            case 'endDeployment':
            case 'forfeitSide':
                break; // excluded from undo (see isUndoable)
            case 'unlockUnit': {
                const list = this.ctx.unlockedUnits[seat]!;
                const i = list.lastIndexOf(action.typeId);
                if (i >= 0) list.splice(i, 1);
                this.ctx.unlockUsedThisRound[seat] = false;
                if (e.paid) economy.credit(seat, e.paid);
                break;
            }
        }
    }
}

/**
 * Build-phase oil field = baseline only. This round's stamps are intent until
 * {@link prepareHazardPours} at battle start (drips land mid-battle; ward
 * discs stay clear). Also resets acid to baseline — shared HazardField.
 */
export function resetOilFieldToBaseline(
    ctx: Pick<ActionContext, 'oilField' | 'oilBaseline'>,
): void {
    ctx.oilField.oilExpires.set(ctx.oilBaseline.oilExpires);
    ctx.oilField.acidExpires.set(ctx.oilBaseline.acidExpires);
    ctx.oilField.clearFire();
}

/**
 * Reset the hazard field to the cross-round baseline, punch living ward
 * discs out of carry-over oil/acid, and return pour schedules for the sim
 * (left→right drips). Does NOT stamp the new capsules yet.
 */
export function prepareHazardPours(
    ctx: Pick<
        ActionContext,
        'oilStamps' | 'spellStamps' | 'oilField' | 'oilBaseline' | 'placement' | 'types'
    >,
    round: number,
): HazardPour[] {
    resetOilFieldToBaseline(ctx);
    const shields = livingShieldDisks(ctx.placement.allUnits());
    ctx.oilField.clearOilInsideShields(shields);
    ctx.oilField.clearAcidInsideShields(shields);

    const pours: HazardPour[] = [];
    const oils = [...ctx.oilStamps].sort((a, b) => a.id - b.id);
    for (const s of oils) {
        pours.push({
            kind: 'oil',
            x: s.startX,
            z: s.startZ,
            x2: s.endX,
            z2: s.endZ,
            radius: s.radius,
            delaySeconds: HAZARD_POUR_DELAY_SEC,
            durationSeconds: HAZARD_POUR_DURATION_SEC,
            expiresRound: s.expiresRound,
        });
    }
    const acids = ctx.spellStamps
        .filter((s) => s.placedRound === round && ctx.types.tactic(s.tacticId)?.acidCapsule)
        .sort((a, b) => a.id - b.id);
    for (const s of acids) {
        const tactic = ctx.types.tactic(s.tacticId)!;
        const radius = tactic.radius ?? ACID_SPILL_RADIUS;
        const durationRounds = tactic.acidCapsule!.durationRounds;
        pours.push({
            kind: 'acid',
            x: s.x,
            z: s.z,
            x2: s.endX ?? s.x,
            z2: s.endZ ?? s.z,
            radius,
            delaySeconds: HAZARD_POUR_DELAY_SEC,
            durationSeconds: HAZARD_POUR_DURATION_SEC,
            expiresRound: round + durationRounds - 1,
        });
    }
    const fires = ctx.spellStamps
        .filter((s) => s.placedRound === round && ctx.types.tactic(s.tacticId)?.fireCapsule)
        .sort((a, b) => a.id - b.id);
    for (const s of fires) {
        const tactic = ctx.types.tactic(s.tacticId)!;
        const radius = tactic.radius ?? FIRE_SPILL_RADIUS;
        const fire = tactic.fireCapsule!;
        pours.push({
            kind: 'fire',
            x: s.x,
            z: s.z,
            x2: s.endX ?? s.x,
            z2: s.endZ ?? s.z,
            radius,
            delaySeconds: HAZARD_POUR_DELAY_SEC,
            durationSeconds: HAZARD_POUR_DURATION_SEC,
            expiresRound: 0,
            burnSeconds: fire.burnSeconds,
            intensity: fire.intensity,
        });
    }
    const frosts = ctx.spellStamps
        .filter((s) => s.placedRound === round && ctx.types.tactic(s.tacticId)?.frostCapsule)
        .sort((a, b) => a.id - b.id);
    for (const s of frosts) {
        const tactic = ctx.types.tactic(s.tacticId)!;
        pours.push({
            kind: 'frost',
            x: s.x,
            z: s.z,
            x2: s.endX ?? s.x,
            z2: s.endZ ?? s.z,
            radius: tactic.radius ?? FROST_SPILL_RADIUS,
            delaySeconds: FROST_POUR_DELAY_SEC,
            durationSeconds: FROST_POUR_DURATION_SEC,
            expiresRound: 0,
            burnSeconds: tactic.frostCapsule!.seconds,
        });
    }
    // dragon breath: same progressive fire paint, timed to the spell delay (no air-drip lag)
    const dragons = ctx.spellStamps
        .filter(
            (s) =>
                s.placedRound === round &&
                ctx.types.tactic(s.tacticId)?.spell?.igniteCapsule &&
                s.endX !== undefined &&
                s.endZ !== undefined,
        )
        .sort((a, b) => a.id - b.id);
    for (const s of dragons) {
        const tactic = ctx.types.tactic(s.tacticId)!;
        const spell = tactic.spell!;
        const ignite = spell.igniteCapsule!;
        pours.push({
            kind: 'fire',
            x: s.x,
            z: s.z,
            x2: s.endX!,
            z2: s.endZ!,
            radius: tactic.radius ?? FIRE_SPILL_RADIUS,
            delaySeconds: spell.delaySeconds + DRAGON_GROUND_LAG_SEC,
            durationSeconds: DRAGON_POUR_DURATION_SEC,
            expiresRound: 0,
            burnSeconds: ignite.burnSeconds,
            intensity: ignite.intensity,
            damage: ignite.damage,
            fallSeconds: 0,
            // ordinary burning ground (no blue dragon tint: its breath is plain fire now, and the
            // blue ground mark also read as acid)
            tint: FIRE_TINT_NORMAL,
        });
    }
    return pours;
}

/** quantize world coords so peers never disagree on float noise */
/**
 * The pads `seat` mans on a garrison building: its own block of `perSeat`
 * out of `slots`, by its place on the side (first seat the first block, …).
 * Empty for a seat past the last block.
 */
export function garrisonSeatSlots(
    keep: Unit,
    roster: readonly SeatDef[],
    seat: SeatId,
): readonly number[] {
    const g = keep.type.garrison;
    if (!g) return [];
    // a seat's own building (a Vanguard): only its seat mans it, from the first pad
    if (g.ownerOnly) return seat === keep.seat ? g.slots.slice(0, g.perSeat) : [];
    const team = keep.team === 'horde' ? null : keep.team;
    const seats = team ? seatIdsOf(roster, team) : [];
    const rank = seats.indexOf(seat);
    if (rank < 0) return [];
    // alone on its side: every post is its own
    if (seats.length === 1) return g.slots;
    return g.slots.slice(rank * g.perSeat, (rank + 1) * g.perSeat);
}

/** how many posts `seat` may man on `keep`: its pads, or the garrison's capacity when it holds the whole keep */
export function garrisonSeatCapacity(keep: Unit, roster: readonly SeatDef[], seat: SeatId): number {
    const own = garrisonSeatSlots(keep, roster, seat);
    const g = keep.type.garrison;
    return g?.capacity !== undefined && own.length === g.slots.length && !g.ownerOnly ? Math.max(own.length, g.capacity) : own.length;
}

/** how many posts a unit takes (UnitType.postAs: the wall ballista four, an archer one) */
export function postSize(type: UnitType): number {
    return type.postAs?.slots ?? 1;
}

/** posts manned on `host` — each posted unit counts its size — by `seat` only when given */
export function postedLoad(placement: PlacementController, host: Unit, seat?: SeatId): number {
    let n = 0;
    for (const u of placement.allUnits()) if (u.hostUnitId === host.id && (seat === undefined || u.seat === seat)) n += postSize(u.type);
    return n;
}

/** posts `seat` already mans on `keep` (a wall ballista counts four) */
export function garrisonSeatManned(placement: PlacementController, keep: Unit, seat: SeatId): number {
    return postedLoad(placement, keep, seat);
}

/**
 * `seat`'s next free pad on `keep` and how many it already mans (the price
 * step) — null when its block is full or the model has no such pad. Reads
 * only this seat's own posts, so an ally's never moves the answer.
 */
function nextGarrisonPost(
    placement: PlacementController,
    keep: Unit,
    seat: SeatId,
    /** posts the newcomer takes (postSize) */
    size = 1,
): { slot: number; manned: number } | null {
    const own = garrisonSeatSlots(keep, placement.roster, seat);
    if (garrisonSeatManned(placement, keep, seat) + size > garrisonSeatCapacity(keep, placement.roster, seat)) return null;
    const used = new Set<number>();
    for (const u of placement.allUnits()) {
        if (u.hostUnitId === keep.id && u.strongholdArcherSlot !== null) used.add(u.strongholdArcherSlot);
    }
    const slot = own.find((s) => !used.has(s));
    if (slot === undefined || !strongholdArcherSlotWorld(keep, slot)) return null;
    return { slot, manned: garrisonSeatManned(placement, keep, seat) };
}

/**
 * Man `seat`'s next free post of a garrisoned building (`garrison`
 * attribute): the posted type stands on the model's `UnitN` pad, pinned to
 * it, facing out. Shared by the purchase action and scenario setup. Null
 * when the seat's own posts are all taken or the model has no pad for it.
 */
export function spawnGarrisonPost(
    placement: PlacementController,
    postedType: UnitType,
    keep: Unit,
    team: Team,
    seat: SeatId,
): Unit | null {
    const post = nextGarrisonPost(placement, keep, seat, postSize(postedType));
    if (!post) return null;
    const spot = strongholdArcherSlotWorld(keep, post.slot, postSize(postedType))!;
    const archer = placement.spawnAtWorld(postSoloType(postedType), spot.x, spot.z, team, seat);
    archer.strongholdArcherSlot = post.slot;
    // a shared keep: each seat's archers wear its own colour
    if (seatIdsOf(placement.roster, team).length > 1) {
        archer.addSeatPennant(colorForUnit(team, isSecondarySeat(placement.roster, seat)).hex);
    }
    archer.hostUnitId = keep.id;
    archer.pinnedY = spot.y;
    archer.fovYaw = garrisonFovYaw(keep, spot);
    archer.seatMembers();
    return archer;
}

/** a wall's first unmanned post (slot), or −1 when all are taken (no room for `size` more) or it has none */
function freeWallPost(placement: PlacementController, wall: Unit, size = 1): number {
    const posts = wall.type.wall?.posts;
    if (!posts || !wall.wallWalk) return -1;
    if (postedLoad(placement, wall) + size > posts.count) return -1;
    const taken = new Set<number>();
    for (const u of placement.allUnits()) {
        if (u.hostUnitId === wall.id && u.strongholdArcherSlot !== null) taken.add(u.strongholdArcherSlot);
    }
    for (let i = 0; i < posts.count; i++) if (!taken.has(i)) return i;
    return -1;
}

/**
 * Man a wall's next free post with `postedType` (on its walkway, see
 * wallPostWorld). Null when every post is taken. Shared by the purchase
 * action and scenario setup.
 */
export function spawnWallPost(
    placement: PlacementController,
    postedType: UnitType,
    wall: Unit,
    team: Team,
    seat: SeatId,
): Unit | null {
    const slot = freeWallPost(placement, wall, postSize(postedType));
    const spot = slot >= 0 ? wallPostWorld(wall, slot) : null;
    if (!spot) return null;
    const archer = placement.spawnAtWorld(postSoloType(postedType), spot.x, spot.z, team, seat);
    archer.strongholdArcherSlot = slot;
    archer.hostUnitId = wall.id;
    archer.pinnedY = spot.y;
    archer.seatMembers();
    return archer;
}

/** a carrier's first empty seat (UnitType.mount), or −1 when all are taken */
export function freeMountSeat(placement: PlacementController, host: Unit, size = 1): number {
    const seats = host.type.mount?.seats;
    if (!seats) return -1;
    if (postedLoad(placement, host) + size > seats.length) return -1;
    const taken = new Set<number>();
    for (const u of placement.allUnits()) {
        if (u.hostUnitId === host.id && u.strongholdArcherSlot !== null) taken.add(u.strongholdArcherSlot);
    }
    for (let i = 0; i < seats.length; i++) if (!taken.has(i)) return i;
    return -1;
}

/**
 * Seat `postedType` on a carrier's next empty seat (the oliphant's basket): pinned to the seat
 * as the carrier stands in deployment; in battle the sim carries it along (BattleSim.carryRiders).
 * Null when every seat is taken.
 */
export function spawnMountPost(
    placement: PlacementController,
    postedType: UnitType,
    host: Unit,
    team: Team,
    seat: SeatId,
): Unit | null {
    const slot = freeMountSeat(placement, host, postSize(postedType));
    const spot = slot >= 0 ? mountSeatAt(host.type, slot, host.world.x, host.world.z, worldHeightAt(host.world.x, host.world.z) + GROUND_UNIT_Y, host.facing, postSize(postedType)) : null;
    if (!spot) return null;
    const rider = placement.spawnAtWorld(postSoloType(postedType), spot.x, spot.z, team, seat);
    rider.strongholdArcherSlot = slot;
    rider.hostUnitId = host.id;
    rider.pinnedY = spot.y;
    rider.seatMembers();
    return rider;
}

/**
 * A posted archer's field of fire: outward from the building's middle — the
 * wedge behind him is the keep itself — or all round (null) on a building
 * whose garrison names none (a Vanguard's top: he stands on its middle).
 */
export function garrisonFovYaw(keep: Unit, spot: { x: number; z: number }): number | null {
    if (!keep.type.garrison?.outwardOnly) return null;
    return detAtan2(spot.x - keep.world.x, spot.z - keep.world.z);
}

/** a wall's posted archers onto its walkway again (its level changed their height) */
function liftWallPosts(placement: PlacementController, wall: Unit): void {
    if (!wall.type.wall?.posts) return;
    for (const u of placement.allUnits()) {
        if (u.hostUnitId !== wall.id || u.strongholdArcherSlot === null) continue;
        const spot = wallPostWorld(wall, u.strongholdArcherSlot);
        if (!spot) continue;
        u.pinnedY = spot.y;
        u.seatMembers();
    }
}

export function quantizeWorld(v: number): number {
    return Math.round(v * 20) / 20;
}

/** quantize yaw (radians) to ~0.5° steps for lockstep agreement */
export function quantizeYaw(rad: number): number {
    return Math.round(rad * (180 / Math.PI) * 2) / 2 * (Math.PI / 180);
}
