import { BASE_TYPES } from './units';
import { terrainShapeOption, type TerrainShape } from './terrainShapes';
import type { LevelRef } from './level';
import type { ScenarioDef } from './scenario/scenarioDef';
import { STANDARD_MAP, type MapSize } from './map';
import { DISPLAY } from './displayNames';
import { t, term } from '../i18n';
import {
    DEFAULT_ROUND_CARD_PRESET_ID,
    ROUND_CARD_ALGORITHMS,
    roundCardAlgorithmById,
} from './roundCardAlgorithms';
import {
    DEFAULT_HORDE_PRESET_ID,
    HORDE_ALGORITHMS,
    hordeAlgorithmById,
} from './hordeAlgorithms';

export { DEFAULT_HORDE_PRESET_ID, HORDE_ALGORITHMS, hordeAlgorithmById } from './hordeAlgorithms';
export type { HordeContext, HordeAlgorithm } from './hordeAlgorithms';
import type { UnitType } from './units';
import { seasonsModeOption, type SeasonsMode } from './seasons';
import type { SeatDef, SeatId } from './seats';

/**
 * Campaign (SP climb) playtest knobs — change these while tuning feel.
 * {@link CLIMB_SUPPLY_GROWTH_PER_ROUND}: `null` keeps AI on normal match income growth.
 */
/**
 * rounds a Year lasts — three per season; the side with more round wins takes
 * it, and a level Year (6 : 6) goes to one more round, the final stand
 */
export const CLIMB_ROUNDS = 12;
export const CLIMB_SIDE_HP = 1;
export const CLIMB_SUPPLY_GROWTH_PER_ROUND: number | null = null;
/**
 * Campaign: human income growth per round — 300, the same as normal matches
 * (only the fallback for saves of before; The Year takes the match's own growth).
 * Round grant is still `startingSupply + (round - 1) * growth`.
 */
export const CLIMB_PLAYER_SUPPLY_GROWTH_PER_ROUND = 300;

/**
 * A match's Siege and Rounds rules (see {@link GameSettings.climb}) — single
 * player and multiplayer. The Year is both: {@link siege} and {@link victory}
 * 'rounds' (the defaults, so older saves stay The Year).
 */
export interface ClimbSettings {
    /**
     * Siege: an attacker (a Tent, Fire Bolt + Ward Stone, the Year AI) against
     * a defender (the full base, the Stone Wall). false = both sides equal.
     * Omit = true.
     */
    siege?: boolean;
    /**
     * How the match is won: 'rounds' — {@link rounds} rounds (a final stand on
     * a level score), each one taken by the side ahead after its battle, from
     * {@link sideHp} restored every round; 'hp' — the normal side HP worn down.
     * Omit = 'rounds'.
     */
    victory?: 'hp' | 'rounds';
    /** rounds played; every round counts for the side that won it, the side with more round wins takes the Year */
    rounds: number;
    /** Fixed side HP after commander pick (both sides) */
    sideHp: number;
    /**
     * Human income growth per round (normal is {@link EconomySettings.supplyGrowthPerRound}).
     * Grant = startingSupply + (round - 1) * this.
     */
    playerSupplyGrowthPerRound: number;
    /**
     * The human's role (omit = attacker, as the mode began): the attacker has a
     * Tent (lifeline + shops) and Fire Bolt only; the defender keeps its full
     * base and Ward Stone only, and wins a tied round.
     */
    humanRole?: ClimbRole;
    /**
     * Multiplayer: the canonical side that attacks (0 = the host's side).
     * Wins over {@link humanRole}, which only means something with one human.
     */
    attackerSide?: number;
    /**
     * The attacking side's commander, handed to it instead of an offer — e.g.
     * `cursed` (Cursed Christine), whose shop is the forest roster. Omit = the attacker picks as usual.
     */
    attackerCommander?: string;
}

export type ClimbRole = 'attacker' | 'defender';

/**
 * who took a round of The Year. A Standard Rounds match has no roles: there
 * 'attacker' stands for the first side (canonical 0) and 'defender' for the second.
 */
export type YearRoundWinner = ClimbRole;

/** an attacker against a defender (Tent, extras by side, the Year AI) */
export function isSiege(settings: Pick<GameSettings, 'climb'>): boolean {
    return !!settings.climb && settings.climb.siege !== false;
}

/** won on rounds (a Year of them), not on side HP */
export function roundsVictory(settings: Pick<GameSettings, 'climb'>): boolean {
    return !!settings.climb && settings.climb.victory !== 'hp';
}

/**
 * The side that attacks in The Year (Tent + Fire Bolt, must outscore to win a
 * round), as the local team label. `localSide` is the local seat's canonical
 * side — needed when the settings name the attacker by side.
 */
export function climbAttackerTeam(climb: ClimbSettings, localSide = 0): 'player' | 'enemy' {
    if (climb.attackerSide !== undefined) return climb.attackerSide === localSide ? 'player' : 'enemy';
    return climb.humanRole === 'defender' ? 'enemy' : 'player';
}

/**
 * Board extras a side may buy. In a Siege (`climbAttacker` set) the attacker
 * (the Tent) gets Fire Bolt (`rocket`) and Ward Stone (`shield`), the defender
 * the Stone Wall (`wall`, which turns into a Gate by a button). Everywhere else
 * (not a Siege: practice, multiplayer, …) both sides get the Wall and the Ward Stone.
 */
export const ATTACKER_BOARD_EXTRAS: readonly string[] = ['rocket', 'shield'];
export const DEFENDER_BOARD_EXTRAS: readonly string[] = ['wall', 'tower'];
export const DEFAULT_BOARD_EXTRAS: readonly string[] = ['wall', 'tower', 'shield'];
/** bought with the walls: the walls setting `off` takes them out too */
const WALL_KIT: readonly string[] = ['wall', 'tower'];

export function boardExtrasFor(
    climbAttacker: 'player' | 'enemy' | null,
    team: 'player' | 'enemy',
    /** the match's walls setting: `off` takes the Wall out of every list */
    walls: WallsMode = DEFAULT_WALLS_MODE,
): readonly string[] {
    const list = climbAttacker === null ? DEFAULT_BOARD_EXTRAS : team === climbAttacker ? ATTACKER_BOARD_EXTRAS : DEFENDER_BOARD_EXTRAS;
    return walls === 'off' ? list.filter((id) => !WALL_KIT.includes(id)) : list;
}

export function yearBoardExtraAllowed(
    climbAttacker: 'player' | 'enemy' | null,
    team: 'player' | 'enemy',
    typeId: string,
    walls: WallsMode = DEFAULT_WALLS_MODE,
): boolean {
    return boardExtrasFor(climbAttacker, team, walls).includes(typeId);
}

/**
 * How many times a seat may buy Rally Route from its building this match.
 * The Year attacker (Tent): 2, on top of two free charges; everyone else (Stronghold): 3.
 */
export function rallyRouteBuyMax(
    climbAttacker: 'player' | 'enemy' | null,
    team: 'player' | 'enemy',
): number {
    return climbAttacker !== null && climbAttacker === team ? 2 : 3;
}

/**
 * The attacking side (0 / 1) from the roles a room's seats asked for: each
 * side scores its wishes (Attacker +1, Defender −1, Any 0) and the higher
 * score attacks; level sides — no clear attacker or defender — toss for it on
 * the match seed, so every client agrees.
 */
export function yearAttackerFromSeats(
    a: readonly (ClimbRole | undefined)[],
    b: readonly (ClimbRole | undefined)[],
    seed: number,
): number {
    const score = (wishes: readonly (ClimbRole | undefined)[]) =>
        wishes.reduce((n, w) => n + (w === 'attacker' ? 1 : w === 'defender' ? -1 : 0), 0);
    const sa = score(a);
    const sb = score(b);
    if (sa !== sb) return sa > sb ? 0 : 1;
    return (seed >>> 0) % 2;
}

/** one player a side (see {@link yearAttackerFromSeats}) */
export function yearAttackerFromWishes(a: ClimbRole | undefined, b: ClimbRole | undefined, seed: number): number {
    return yearAttackerFromSeats([a], [b], seed);
}

/**
 * How many rounds this Year runs: its `rounds`, and — once they are played
 * and the sides stand level — one more, the final stand (which can't end level).
 */
export function yearTotal(rounds: number, winners: readonly YearRoundWinner[]): number {
    const attacker = winners.filter((r) => r === 'attacker').length;
    const level = winners.length >= rounds && attacker * 2 === winners.length;
    return level ? winners.length + 1 : Math.max(rounds, winners.length);
}

/** whether the Year is decided: every round played, final stand included */
export function yearOver(rounds: number, winners: readonly YearRoundWinner[]): boolean {
    return winners.length >= yearTotal(rounds, winners);
}

/** The Year's winner from its round winners: more round wins, a tie to the defender. */
export function yearWinner(rounds: readonly YearRoundWinner[]): YearRoundWinner {
    const attacker = rounds.filter((r) => r === 'attacker').length;
    return attacker > rounds.length - attacker ? 'attacker' : 'defender';
}

/**
 * Phase length in seconds: a constant, or a per-round schedule
 * (round 1 → index 0, round 2 → index 1, …; last entry repeats).
 */
export type RoundTimer = number | number[];

/**
 * Everything that defines a match, as one plain JSON-serializable object —
 * so different game modes are just different settings, and multiplayer can
 * pass them around (lobby, server list, replay header).
 *
 * Catalog data (unit cost/hp, card pools, horde wave scripts) lives on the
 * entity / algorithm — this object only picks modes and match-wide knobs.
 */
export interface GameSettings {
    /** star match: the players facing the host send their deployment sealed (sealedDeploy.ts);
     *  on unless the host asks for ?sealed=0; absent = off */
    sealedDeploy?: boolean;
    map: MapSize;
    /** deployment / build-phase length */
    buildTimeSeconds: RoundTimer;
    /** battle / attacking-phase length */
    battleTimeSeconds: RoundTimer;
    /** seconds to choose the specialist card; on expiry one is auto-picked */
    specialistTimeSeconds: RoundTimer;
    /** between-round card pick length (before the deploy clock starts) */
    cardTimeSeconds: RoundTimer;
    /**
     * Multiplier on each commander card’s starting HP when the card is
     * picked (both teams). 1 = normal; Custom Game can raise this to make
     * sides tankier. Applied in chooseCard — not baked into cards.
     * Team HP itself comes only from those card grants (summed in 2v2).
     * Ignored when {@link fixedSideHp} is set.
     */
    commanderHpFactor: number;
    /**
     * Custom Game absolute side HP for both teams after commander pick.
     * When set, commander card startingHp and {@link commanderHpFactor} are
     * ignored (same path as campaign / tutorial sudden-death).
     */
    fixedSideHp?: number | null;
    /**
     * Multiplies the per-round supply income for every seat. 1 = normal;
     * Custom Game can raise it for faster, richer matches. Applied in
     * {@link Economy.grantRoundIncome} — not baked into EconomySettings, so
     * the settings sheet still shows the unscaled base income and growth.
     * Card-driven supply (cost control, elite, Money Queen) is NOT scaled:
     * those are commander powers, not the economy dial.
     */
    moneyFactor: number;
    /**
     * One-time supply credited to every seat at match start (before round-1
     * income). 0 = none. Does not change {@link EconomySettings.startingSupply}
     * or later rounds — see {@link moneyFactor} for income scaling.
     */
    startMoney: number;
    /** what the Stronghold is worth this match (see {@link StrongholdMode}) */
    strongholdMode: StrongholdMode;
    /** Stone Walls this match (see {@link WallsMode}); omit = 'normal' */
    walls?: WallsMode;
    /** units posted on walls and buildings (see {@link PostedUnitsMode}); omit = 'normal' */
    postedUnits?: PostedUnitsMode;
    /** which seasons the rounds run through (see weather.ts SeasonsMode); omit = random season */
    seasons?: SeasonsMode;
    economy: EconomySettings;
    towers: TowerSettings;
    leveling: LevelingSettings;
    sell: SellSettings;
    rallyRoute: RallyRouteSettings;
    movePack: MovePackSettings;
    deploy: DeploySettings;
    boosts: BoostSettings;
    packSize: PackSizeSettings;
    runeWorks: RuneWorksSettings;
    /**
     * Seeds all match randomness (enemy AI decisions). A replay of the same
     * actions with the same seed reproduces the game exactly. Unset = the
     * game rolls one at startup.
     */
    seed?: number;
    /**
     * The scenario this match plays (its files and definitions), unset for the
     * base game. Travels with the settings to peers, saves and replays; the
     * level must be active before the Game is built (`prepareLevel`).
     */
    level?: LevelRef;
    /**
     * A static map (`assets/data/landscapes/<id>.json`) instead of the
     * procedural terrain: board relief, mountains, paint and plants. Unset =
     * procedural. The sim reads its heights, so it travels with the settings;
     * a board it wasn't made for (a wider 2v2 board) plays procedural.
     */
    landscape?: string;
    /**
     * Play on the terrain of this scenario of {@link level}'s package (its
     * `scenarios/<id>.terrain.json`) — a Custom Game's map picked from a saved
     * scenario. The package travels to every seat like any level.
     */
    terrainOf?: string;
    /** the generated board relief ({@link TerrainShape}); unset = standard. A static landscape replaces it. */
    terrainShape?: TerrainShape;
    /**
     * A scenario match (plan §2.2): 'play' reads the board and rules from the
     * level's `scenario.jsonc`; 'author' / 'test' carry the editor draft here
     * instead (single player only, never sent to peers).
     */
    scenario?: {
        mode: 'play' | 'author' | 'test';
        /** which of the level package's scenarios (`scenarios/<id>.jsonc`, or `scenario` for a root scenario.jsonc) */
        id?: string;
        draft?: ScenarioDef;
    };
    /**
     * Horde algorithm id (see {@link HORDE_ALGORITHMS}).
     * Owns spawn schedule, pack-count multiplier, and leader bias.
     */
    hordePreset: string;
    /**
     * the match roster (seats on sides). Unset = classic 1v1 (two implicit
     * seats). Local modes only for now — never sent over the wire.
     */
    seats?: SeatDef[];
    /**
     * Siege and / or Rounds rules (see {@link ClimbSettings}; The Year is both).
     * Unset = a Standard match won on HP.
     */
    climb?: ClimbSettings;
    /** false = no fog of war: each side sees the other's deployment live. Omit = fog. */
    fogOfWar?: boolean;
    /**
     * Guided single-player tutorial (Practice-like 1v1 + teaching layer).
     * Unset outside Tutorial menu entries.
     */
    tutorial?: TutorialSettings;
    /**
     * Between-round card algorithm id (see {@link ROUND_CARD_ALGORITHMS}).
     * Owns schedule + pool progression.
     */
    roundCardPreset: string;
}

/** Which scripted lesson is running (1, 2, 3, …). */
export interface TutorialSettings {
    id: number;
    /** Fixed sudden-death HP for both sides after the auto commander pick. */
    sideHp: number;
    /** Multi-round tutorials (e.g. Tutorial 2): rounds needed to complete the lesson. */
    roundsToWin?: number;
}

/** Whether horde mode is structurally active (camera widen, waves possible). */
export function hordeEnabled(settings: GameSettings): boolean {
    return hordeAlgorithmById(settings.hordePreset).enabled();
}

/** whether this round spawns a horde wave */
export function isHordeRoundActive(settings: GameSettings, round: number): boolean {
    return hordeAlgorithmById(settings.hordePreset).shouldSpawn(round);
}

/** The horde's income step for the active preset: round N pays this × N (0 = off). */
export function hordeIncome(settings: GameSettings): number {
    return hordeAlgorithmById(settings.hordePreset).income();
}

export interface LevelingSettings {
    /**
     * Each level ADDS this fraction of the base hp/damage: 1 means a
     * 40 hp / 8 dmg unit has 80/16 at level 2, 120/24 at level 3, ...
     */
    statBonusPerLevel: number;
    /** xp needed for the next level = pack cost × this × current level */
    xpThresholdFactor: number;
    maxLevel: number;
    /** buying one level costs pack base cost × this (leveling is a purchase, never automatic) */
    levelCostFactor: number;
    /** price of the once-per-round "recruits arrive at level 2" switch */
    recruitLevel2Cost: number;
    /** the Church's unit level, for the rest of the match: price of buying at level 2, 3, ... (also how far it goes) */
    unitLevelCosts: number[];
}

export interface TowerSettings {
    /**
     * Towers are debuffs, not score: destroying an ENEMY building does
     * nothing to you; losing your OWN Command Tower or Research Center
     * applies these multipliers to YOUR SEAT's units only (never a
     * teammate's) while the debuff timer runs. Flat effect — it doesn't
     * matter how many of a seat's own buildings are down at once, or how
     * many seats a side has; only the DURATION stacks (see debuffDuration).
     * Stronghold destruction currently triggers no debuff at all (a
     * separate penalty for it is still TBD).
     */
    debuffPerLostTower: {
        speedMult: number;
        attackMult: number;
        damageTakenMult: number;
    };
    /**
     * How long a tower loss debuffs its seat. Level 1 lasts baseSeconds; each
     * level above 1 subtracts stepSeconds (level 2 → 6s, level 3 → 4s, …) down
     * to 0 at level 5, where losing it is free. If
     * another building falls (from the SAME seat) during an active debuff,
     * its own full duration is added on top — unchanged regardless of team
     * size, since the debuff is scoped per seat now, not per side.
     */
    debuffDuration: {
        baseSeconds: number;
        stepSeconds: number;
    };
    /**
     * Towers level like units (+base hp per level) but need no XP — just
     * supply, on a rising ladder: baseCost, +costStep per level taken.
     */
    upgrade: {
        baseCost: number;
        costStep: number;
        maxLevel: number;
    };
}

/**
 * Research Center: permanent army-wide stat boosts, one tier bought after the
 * other on the same button. Tier values are TOTALS (tier 2 replaces tier 1).
 */
export interface BoostSettings {
    /** price of tier 1, tier 2, ... (also defines how many tiers exist) */
    costs: number[];
    /** total damage bonus at each tier (0.1 = +10%) */
    attackTiers: number[];
    /** total hp bonus at each tier */
    hpTiers: number[];
}

/** the Church's pack size, for the rest of the match: bought packs hold more units, at as much more */
export interface PackSizeSettings {
    /** price of packs twice, three times, ... as big (also how far it goes) */
    costs: number[];
    /** no pack grows past this price (at level 1): 100 ones up to four times, 200 ones twice, dearer ones not at all */
    maxPackCost: number;
    /** how big packs are bought from the first round on, 1–4 (Custom Game); the Church sells the sizes past it */
    start: number;
}

/** the Stronghold's rune works: each slot a seat owns makes one base rune a round */
export interface RuneWorksSettings {
    /** price of slot 1, slot 2, ... (0 = everyone has it; also defines how many slots exist) */
    slotCosts: number[];
    /** the works' next level (the level of rune every slot makes, up to RUNE_MAX_LEVEL) costs its level now × this */
    levelCostStep: number;
}

/** how many unit-pack purchases a deployment phase allows */
export interface DeploySettings {
    /** each player's STARTING per-round buy limit (specials may raise it permanently later) */
    unitsPerRound: number;
    /** shop price of a base rune (earth/fire/water/wind); no buy-slot limit */
    baseRuneCost: number;
    /** each shop rune purchase raises the next one's price by this much (per seat, match-long) */
    runeCostStep: number;
    /** Command Tower: price of +1 buy for the running round only */
    extraSlotCost: number;
    /** Command Tower: +rangeBoost range for all ranged units this round only */
    rangedRangeBoostCost: number;
    rangeBoost: number;
    /** Command Tower: +speedBoost speed for all units this round only */
    armySpeedBoostCost: number;
    speedBoost: number;
    /** Command Tower: Credit — gain this much supply now (once per round) */
    creditGain: number;
    /** Command Tower: Credit — repay this much at the start of the next deployment */
    creditDebt: number;
    /** board extras (shields, rockets) have their own cap: supply spent on them per round */
    extrasBudgetPerRound: number;
    /** first-time flank mech deploys spawn for this many seconds (whenever flanks are open) */
    flankSpawnSeconds: number;
}

/** the sell ability: bought ONCE at the Research Center, then permanent */
export interface SellSettings {
    abilityCost: number;
    /** units sellable per deployment phase once owned */
    maxPerRound: number;
    /** refund = unit base cost × this */
    refundFactor: number;
}

/** Stronghold / Tent: buys one rally-route charge, up to {@link rallyRouteBuyMax} times a match */
export interface RallyRouteSettings {
    /** the first one's price; each further one costs this much more (see {@link rallyRouteCost}) */
    abilityCost: number;
}

/** what a seat's next rally-route charge costs, with `bought` already bought this match: 100, 200, 300 */
export function rallyRouteCost(s: RallyRouteSettings, bought: number): number {
    return s.abilityCost * (bought + 1);
}

export interface MovePackSettings {
    abilityCost: number;
}


export interface EconomySettings {
    /** income granted in round 1 */
    startingSupply: number;
    /** how much the round income GROWS each round: round N grants startingSupply + (N-1) * growth */
    supplyGrowthPerRound: number;
    /**
     * Flat supply on top of every round's income, whatever the supply factor
     * ({@link GameSettings.moneyFactor} doesn't scale it). Absent = {@link DEFAULT_FLAT_INCOME_PER_ROUND};
     * tutorials and scenarios set 0 (their amounts are authored).
     */
    flatIncomePerRound?: number;
    /** every owned tech of a unit type raises the price of its remaining techs by this */
    techCostEscalation: number;
}

/** Custom Game pace presets — edit this list to change the select options. */
export interface CustomGamePacePreset {
    id: string;
    label: string;
    buildSeconds: number;
    battleSeconds: number;
    specialistSeconds: number;
    cardSeconds: number;
}

export const CUSTOM_GAME_PACE_PRESETS: readonly CustomGamePacePreset[] = [
    { id: 'blitz', label: 'Blitz', buildSeconds: 30, battleSeconds: 90, specialistSeconds: 10, cardSeconds: 5 },
    { id: 'quick', label: 'Quick', buildSeconds: 60, battleSeconds: 90, specialistSeconds: 10, cardSeconds: 10 },
    { id: 'standard', label: 'Standard', buildSeconds: 90, battleSeconds: 90, specialistSeconds: 15, cardSeconds: 15 },
    { id: 'relaxed', label: 'Relaxed', buildSeconds: 180, battleSeconds: 90, specialistSeconds: 180, cardSeconds: 180 },
    { id: 'long', label: 'Long', buildSeconds: 9999, battleSeconds: 90, specialistSeconds: 9999, cardSeconds: 9999 },
];

export const DEFAULT_CUSTOM_GAME_PACE_ID = 'standard';

export function customGamePaceById(id: string | undefined | null): CustomGamePacePreset {
    const found = CUSTOM_GAME_PACE_PRESETS.find((p) => p.id === id);
    return found ?? CUSTOM_GAME_PACE_PRESETS.find((p) => p.id === DEFAULT_CUSTOM_GAME_PACE_ID)!;
}

/** the preset's name in the current language (the closed select's short label) */
export function customGamePaceName(p: CustomGamePacePreset): string {
    const paceKey =
        p.id === 'blitz'
            ? 'paceBlitz'
            : p.id === 'quick'
              ? 'paceQuick'
              : p.id === 'standard'
                ? 'paceStandard'
                : p.id === 'relaxed'
                  ? 'paceRelaxed'
                  : p.id === 'long'
                    ? 'paceLong'
                    : null;
    return paceKey ? t(`settings:${paceKey}`, { defaultValue: p.label }) : p.label;
}

/** Select-option text: name plus the four timings from the preset. */
export function formatCustomGamePaceOption(p: CustomGamePacePreset): string {
    const localized = customGamePaceName(p);
    return t('settings:paceOption', {
        label: localized,
        build: p.buildSeconds,
        battle: p.battleSeconds,
        commander: DISPLAY.commander,
        specialist: p.specialistSeconds,
        cards: p.cardSeconds,
        defaultValue: `${localized} — Deploy ${p.buildSeconds}s · Battle ${p.battleSeconds}s · ${DISPLAY.commander} ${p.specialistSeconds}s · Cards ${p.cardSeconds}s`,
    });
}

/**
 * What the Stronghold is worth in a match.
 *
 * - `lifeline`  — the default. The side's army lives only while it stands:
 *                 break one and every pack on that side drops, ending the round
 *                 on the spot. A siege win instead of a grind.
 * - `standard`  — a building like any other; losing it only costs you the forge.
 * - `none`      — no Stronghold on the board at all, so no forge either.
 *
 * The id `standard` predates the default moving to `lifeline`; it is kept so
 * saved Custom Game configs and anything already on the wire still resolve.
 */
export type StrongholdMode = 'standard' | 'lifeline' | 'none';

export interface StrongholdModeOption {
    mode: StrongholdMode;
    label: string;
}

export const STRONGHOLD_MODE_OPTIONS: readonly StrongholdModeOption[] = [
    { mode: 'lifeline', label: 'Army falls with it' },
    { mode: 'standard', label: 'Just a building' },
    { mode: 'none', label: 'None on the board' },
];

export const DEFAULT_STRONGHOLD_MODE: StrongholdMode = 'lifeline';

/** Snap anything off the wire, a save or a URL onto a known mode. */
export function strongholdModeOption(raw: unknown): StrongholdMode {
    return STRONGHOLD_MODE_OPTIONS.some((o) => o.mode === raw)
        ? (raw as StrongholdMode)
        : DEFAULT_STRONGHOLD_MODE;
}

/** the mode's name in the current language (the closed select's short label) */
export function strongholdModeName(o: StrongholdModeOption): string {
    const labelKey =
        o.mode === 'lifeline'
            ? 'strongholdLifeline'
            : o.mode === 'standard'
              ? 'strongholdStandard'
              : 'strongholdNone';
    return t(`settings:${labelKey}`, { defaultValue: o.label });
}

export function formatStrongholdModeOption(o: StrongholdModeOption): string {
    const label = strongholdModeName(o);
    return t('settings:strongholdOption', {
        label,
        defaultValue: `Stronghold: ${label}`,
    });
}

/**
 * Stone Walls in a match.
 *
 * - `normal`   — the default: a side that gets walls (boardExtrasFor) buys them.
 * - `off`      — nobody can build a wall (nor, so, a gate) or a tower.
 * - `prebuilt` — as normal, and each seat that gets walls starts with the full
 *                fortress the AI builds (aiWalls' plan, gates included). In a
 *                Siege only the defender gets it; the attacker gets what it is
 *                worth as start money instead.
 * - `prebuiltArchers` — as prebuilt, and every archer post of the Stronghold
 *                and the Vanguard is manned too (for the same sides, with the
 *                same start money for a Siege's attacker).
 */
export type WallsMode = 'off' | 'normal' | 'prebuilt' | 'prebuiltArchers';
export const WALLS_MODES: readonly WallsMode[] = ['off', 'normal', 'prebuilt', 'prebuiltArchers'];
export const DEFAULT_WALLS_MODE: WallsMode = 'normal';

/** Snap anything off the wire, a save or a URL onto a known mode. */
export function wallsModeOption(raw: unknown): WallsMode {
    return WALLS_MODES.includes(raw as WallsMode) ? (raw as WallsMode) : DEFAULT_WALLS_MODE;
}

/** the mode's name in the current language */
export function wallsModeName(mode: WallsMode): string {
    const fallback = { off: 'Off', normal: 'Normal', prebuilt: 'Prebuilt', prebuiltArchers: 'Prebuilt + archers' }[mode];
    return t(`settings:walls.${mode}`, { defaultValue: fallback });
}

/**
 * Units posted on walls and buildings (the archers on a walkway, on the
 * Stronghold's battlements, on the Vanguard — later maybe other kinds).
 *
 * - `normal`       — the default: each is one of the round's buys, and one
 *                    left standing at the round's end scores against the other
 *                    side's HP like any pack.
 * - `passive`      — no buy of the round, and no score: they only defend.
 * - `passiveCheap` — as passive, at half the price.
 */
export type PostedUnitsMode = 'normal' | 'passive' | 'passiveCheap';
export const POSTED_UNITS_MODES: readonly PostedUnitsMode[] = ['normal', 'passive', 'passiveCheap'];
/** what an omitted value means (old saves, replays, scenarios) — the menu's default is the Standard preset's */
export const DEFAULT_POSTED_UNITS_MODE: PostedUnitsMode = 'normal';

export function postedUnitsModeOption(raw: unknown): PostedUnitsMode {
    return POSTED_UNITS_MODES.includes(raw as PostedUnitsMode) ? (raw as PostedUnitsMode) : DEFAULT_POSTED_UNITS_MODE;
}

/** a Seasons mode's name in the current language */
export function seasonsModeName(mode: SeasonsMode): string {
    const fallback = {
        randomYear: 'Random year',
        year: 'Year',
        fourRoundSeasons: 'Year in 4 rounds',
        alternateWinter: 'Winter every other round',
        randomSeason: 'Random season',
        spring: 'Spring',
        summer: 'Summer',
        autumn: 'Autumn',
        winter: 'Winter',
    }[mode];
    return t(`settings:seasons.${mode}`, { defaultValue: fallback });
}

export function postedUnitsModeName(mode: PostedUnitsMode): string {
    const fallback = { normal: 'Normal', passive: 'Passive', passiveCheap: 'Passive, half price' }[mode];
    return t(`settings:postedUnits.${mode}`, { defaultValue: fallback });
}

/** what a mode means: a buy of the round each, a score at the round's end, the price factor */
export function postedUnitsRules(raw: unknown): { takesBuy: boolean; scores: boolean; priceFactor: number } {
    const mode = postedUnitsModeOption(raw);
    return { takesBuy: mode === 'normal', scores: mode === 'normal', priceFactor: mode === 'passiveCheap' ? 0.5 : 1 };
}

/** a post's price on `host` (a wall, a garrisoned building) under the match's mode */
export function postPrice(
    types: { postCost(host: UnitType, postedTypeId?: string): number },
    host: UnitType,
    mode: unknown,
    /** a type standing in for the post's own (UnitType.postAs) */
    postedTypeId?: string,
): number {
    const base = types.postCost(host, postedTypeId);
    return Number.isFinite(base) ? Math.round(base * postedUnitsRules(mode).priceFactor) : base;
}

/** Custom Game commander-HP options — multipliers, or an absolute side HP. */
export interface CommanderHpFactorOption {
    /** `<option value>` — stable id for the lobby select */
    id: string;
    /** Multiplier when {@link fixedHp} is unset; unused otherwise */
    factor: number;
    /** When set, both sides get this absolute HP (commander startingHp ignored) */
    fixedHp?: number;
    label: string;
}

export const COMMANDER_HP_FACTOR_OPTIONS: readonly CommanderHpFactorOption[] = [
    { id: 'fixed:1', factor: 1, fixedHp: 1, label: '1' },
    { id: '0.5', factor: 0.5, label: '0.5×' },
    { id: '1', factor: 1, label: '1×' },
    { id: '2', factor: 2, label: '2×' },
    { id: '5', factor: 5, label: '5×' },
    { id: '10', factor: 10, label: '10×' },
];

export const DEFAULT_COMMANDER_HP_FACTOR = 1;

const DEFAULT_COMMANDER_HP_OPTION = COMMANDER_HP_FACTOR_OPTIONS.find(
    (o) => !o.fixedHp && o.factor === DEFAULT_COMMANDER_HP_FACTOR,
)!;

/** Resolve a lobby select value / legacy numeric factor to a known option. */
export function commanderHpOptionById(raw: unknown): CommanderHpFactorOption {
    const id = String(raw);
    const byId = COMMANDER_HP_FACTOR_OPTIONS.find((o) => o.id === id);
    if (byId) return byId;
    const n = typeof raw === 'number' ? raw : Number(raw);
    const byFactor = COMMANDER_HP_FACTOR_OPTIONS.find((o) => !o.fixedHp && o.factor === n);
    return byFactor ?? DEFAULT_COMMANDER_HP_OPTION;
}

/** Select value for a stored factor + optional absolute HP. */
export function commanderHpSelectId(factor: number, fixedSideHp?: number | null): string {
    if (fixedSideHp != null) {
        const fixed = COMMANDER_HP_FACTOR_OPTIONS.find((o) => o.fixedHp === fixedSideHp);
        if (fixed) return fixed.id;
    }
    return commanderHpOptionById(factor).id;
}

/** Snap unknown / legacy values onto a known lobby multiplier (default ×1). */
export function commanderHpFactorOption(raw: unknown): number {
    return commanderHpOptionById(raw).factor;
}

/** Any positive finite factor for live GameSettings (wire / URL / saves). */
export function resolveCommanderHpFactor(raw: unknown): number {
    const n = typeof raw === 'number' ? raw : Number(raw);
    if (Number.isFinite(n) && n > 0) return n;
    return DEFAULT_COMMANDER_HP_FACTOR;
}

/** Absolute custom-game side HP, or null when using commander card HP × factor. */
export function resolveFixedSideHp(raw: unknown): number | null {
    const n = typeof raw === 'number' ? raw : Number(raw);
    if (Number.isFinite(n) && n >= 1) return Math.floor(n);
    return null;
}

export function formatCommanderHpFactorOption(o: CommanderHpFactorOption): string {
    if (o.fixedHp != null) {
        return t('settings:sheet.commanderHpFixedOption', {
            label: o.label,
            hp: o.fixedHp,
            defaultValue: `${o.label} HP each side`,
        });
    }
    // a multiplier says it alone: the row's own label names the setting
    return o.label;
}

/** Custom Game supply multiplier options — both teams share one factor. */
export interface MoneyFactorOption {
    factor: number;
    label: string;
}

/** supply a round grows by at 1× (300, 600, 900, …) */
const BASE_INCOME_PER_ROUND = 300;
/** Classic income, as in the original autobattlers: 200, 400, 600, … */
const CLASSIC_INCOME_PER_ROUND = 200;
/** the Classic preset's supply option: the factor that turns the normal income into the classic one */
export const CLASSIC_MONEY_FACTOR = CLASSIC_INCOME_PER_ROUND / BASE_INCOME_PER_ROUND;

export const MONEY_FACTOR_OPTIONS: readonly MoneyFactorOption[] = [
    { factor: 0.5, label: '0.5×' },
    { factor: CLASSIC_MONEY_FACTOR, label: 'Classic' },
    { factor: 1, label: '1×' },
    { factor: 2, label: '2×' },
    { factor: 5, label: '5×' },
    { factor: 10, label: '10×' },
];

/** a supply factor as the lobby and the match's settings sheet show it: "2×", "Classic (200)" */
export function moneyFactorName(factor: number): string {
    if (factor === CLASSIC_MONEY_FACTOR) {
        return `${t('menu:presets.classic', { defaultValue: 'Classic' })} (${CLASSIC_INCOME_PER_ROUND})`;
    }
    return MONEY_FACTOR_OPTIONS.find((o) => o.factor === factor)?.label ?? `${factor}×`;
}

export const DEFAULT_MONEY_FACTOR = 1;
/** see {@link EconomySettings.flatIncomePerRound} */
export const DEFAULT_FLAT_INCOME_PER_ROUND = 0;

/** Snap unknown / legacy values onto a known lobby option (default ×1). */
export function moneyFactorOption(raw: unknown): number {
    const n = typeof raw === 'number' ? raw : Number(raw);
    if (MONEY_FACTOR_OPTIONS.some((o) => o.factor === n)) return n;
    return DEFAULT_MONEY_FACTOR;
}

/** Any positive finite factor for live GameSettings (wire / URL / saves). */
export function resolveMoneyFactor(raw: unknown): number {
    const n = typeof raw === 'number' ? raw : Number(raw);
    if (Number.isFinite(n) && n > 0) return n;
    return DEFAULT_MONEY_FACTOR;
}


/** Custom Game one-time start-money options — both teams share one bonus. */
export interface StartMoneyOption {
    amount: number;
    label: string;
}

export const START_MONEY_OPTIONS: readonly StartMoneyOption[] = [
    { amount: 0, label: '+0' },
    { amount: 300, label: '+300' },
    { amount: 1000, label: '+1000' },
    { amount: 5000, label: '+5000' },
    { amount: 50000, label: '+50000' },
];

export const DEFAULT_START_MONEY = 0;

/** Snap unknown / legacy values onto a known lobby option (default +0). */
export function startMoneyOption(raw: unknown): number {
    const n = typeof raw === 'number' ? raw : Number(raw);
    if (START_MONEY_OPTIONS.some((o) => o.amount === n)) return n;
    return DEFAULT_START_MONEY;
}

/** Any non-negative finite amount for live GameSettings (wire / URL / saves). */
export function resolveStartMoney(raw: unknown): number {
    const n = typeof raw === 'number' ? raw : Number(raw);
    if (Number.isFinite(n) && n >= 0) return n;
    return DEFAULT_START_MONEY;
}

/**
 * Custom Game: how many unit packs each player may buy per round
 * (deploy.unitsPerRound at the start; specials can still add slots). 0 = no limit.
 */
export const BUYS_PER_ROUND_OPTIONS = [2, 3, 4, 0] as const;
export const DEFAULT_BUYS_PER_ROUND = 2;
/** "no limit" as a count the deploy counters can hold — Infinity does not survive JSON (wire, replays) */
export const UNLIMITED_BUYS_PER_ROUND = 999;

/** Snap unknown / legacy values onto a lobby option (default 2). */
export function buysPerRoundOption(raw: unknown): number {
    const n = typeof raw === 'number' ? raw : Number(raw);
    return (BUYS_PER_ROUND_OPTIONS as readonly number[]).includes(n) ? n : DEFAULT_BUYS_PER_ROUND;
}

/** the lobby option as the match's starting per-round buy limit */
export function resolveBuysPerRound(raw: unknown): number {
    const n = buysPerRoundOption(raw);
    return n === 0 ? UNLIMITED_BUYS_PER_ROUND : n;
}

/** Custom Game: how big the cheap packs are from the first round on (PackSizeSettings.start) */
export const START_PACK_SIZE_OPTIONS = [1, 2, 3, 4] as const;
export const DEFAULT_START_PACK_SIZE = 1;

/** Snap unknown / missing values onto a lobby option (default 1). */
export function startPackSizeOption(raw: unknown): number {
    const n = typeof raw === 'number' ? raw : Number(raw);
    return (START_PACK_SIZE_OPTIONS as readonly number[]).includes(n) ? n : DEFAULT_START_PACK_SIZE;
}

/** a buy limit that means "no limit" (shown as ∞) */
export function isUnlimitedBuys(limit: number): boolean {
    return limit >= UNLIMITED_BUYS_PER_ROUND;
}

export const DEFAULT_SETTINGS: GameSettings = {
    map: STANDARD_MAP,
    buildTimeSeconds: 90,
    battleTimeSeconds: 90,
    specialistTimeSeconds: 15,
    cardTimeSeconds: 15,
    commanderHpFactor: DEFAULT_COMMANDER_HP_FACTOR,
    moneyFactor: DEFAULT_MONEY_FACTOR,
    startMoney: DEFAULT_START_MONEY,
    strongholdMode: DEFAULT_STRONGHOLD_MODE,
    economy: {
        // 1× income: 300 × the round number (300, 600, 900, …), no flat part
        startingSupply: BASE_INCOME_PER_ROUND,
        supplyGrowthPerRound: BASE_INCOME_PER_ROUND,
        flatIncomePerRound: DEFAULT_FLAT_INCOME_PER_ROUND,
        techCostEscalation: 200,
    },
    towers: {
        debuffPerLostTower: {
            speedMult: 0.1,
            attackMult: 0.1,
            damageTakenMult: 2.0,
        },
        debuffDuration: {
            // 8 with a 2s step lands level 5 on exactly 0 — a fully upgraded
            // tower costs its seat nothing when it falls
            baseSeconds: 8,
            stepSeconds: 2,
        },
        upgrade: {
            baseCost: 100, // level 2 costs 100, then 150, 200, 250
            costStep: 50,
            maxLevel: 5,
        },
    },
    sell: {
        abilityCost: 100,
        maxPerRound: 1,
        refundFactor: 1,
    },
    rallyRoute: {
        abilityCost: 100,
    },
    movePack: {
        abilityCost: 200,
    },
    deploy: {
        unitsPerRound: 2,
        baseRuneCost: 50,
        runeCostStep: 0,
        extraSlotCost: 50,
        rangedRangeBoostCost: 100,
        rangeBoost: 5,
        armySpeedBoostCost: 50,
        speedBoost: 3,
        creditGain: 200,
        creditDebt: 300,
        extrasBudgetPerRound: 500,
        flankSpawnSeconds: 5,
    },
    boosts: {
        // 9 levels: +200 supply each, the same step each level (+10% damage, +15% hp)
        costs: [100, 300, 500, 700, 900, 1100, 1300, 1500, 1700],
        attackTiers: [0.1, 0.2, 0.3, 0.4, 0.5, 0.6, 0.7, 0.8, 0.9],
        hpTiers: [0.15, 0.3, 0.45, 0.6, 0.75, 0.9, 1.05, 1.2, 1.35],
    },
    packSize: { costs: [100, 200, 300], maxPackCost: 400, start: 1 },
    // the first slot is everyone's
    runeWorks: { slotCosts: [0, 300, 600], levelCostStep: 300 },
    leveling: {
        statBonusPerLevel: 1,
        xpThresholdFactor: 1,
        maxLevel: 9,
        levelCostFactor: 0.5,
        recruitLevel2Cost: 100,
        unitLevelCosts: [300, 600, 900, 1200],
    },
    hordePreset: DEFAULT_HORDE_PRESET_ID,
    roundCardPreset: DEFAULT_ROUND_CARD_PRESET_ID,
};

/** resolve a constant or per-round timer for the given round (round 1 → index 0) */
export function secondsForRound(timer: RoundTimer, round: number): number {
    if (typeof timer === 'number') return timer;
    if (timer.length === 0) return 0;
    const i = Math.max(0, round - 1);
    return timer[Math.min(i, timer.length - 1)]!;
}

/** whether this build-phase round should open a between-round card offer */
export function shouldOfferRoundCards(settings: GameSettings, round: number): boolean {
    return roundCardAlgorithmById(settings.roundCardPreset).shouldOffer(round);
}

/** Older saves/replays/URL knobs that normalize maps into presets. */
type LegacyGameSettings = GameSettings & {
    roundCards?: boolean | number[];
    roundCardItems?: string[];
    roundCardOfferCount?: number;
    horde?: { factor?: string | number[] };
};

/** fills in settings added after older saves/replays were recorded */
export function normalizeGameSettings(settings: GameSettings): GameSettings {
    const legacy = settings as LegacyGameSettings;
    const towers = settings.towers ?? DEFAULT_SETTINGS.towers;
    const {
        roundCards: _rc,
        roundCardItems: _ri,
        roundCardOfferCount: _ro,
        horde: _h,
        ...rest
    } = legacy;
    return {
        ...DEFAULT_SETTINGS,
        ...rest,
        // a match that arrived over a room connection may carry null for "no level"
        ...(rest.level == null ? { level: undefined } : {}),
        ...(typeof rest.landscape === 'string' && rest.landscape ? {} : { landscape: undefined }),
        ...(typeof rest.terrainOf === 'string' && rest.terrainOf ? {} : { terrainOf: undefined }),
        terrainShape: rest.terrainShape == null ? undefined : terrainShapeOption(rest.terrainShape),
        economy: {
            ...DEFAULT_SETTINGS.economy,
            ...settings.economy,
        },
        towers: {
            ...DEFAULT_SETTINGS.towers,
            ...towers,
            debuffPerLostTower: {
                ...DEFAULT_SETTINGS.towers.debuffPerLostTower,
                ...towers.debuffPerLostTower,
            },
            debuffDuration: {
                ...DEFAULT_SETTINGS.towers.debuffDuration,
                ...towers.debuffDuration,
            },
            upgrade: { ...DEFAULT_SETTINGS.towers.upgrade, ...towers.upgrade },
        },
        sell: { ...DEFAULT_SETTINGS.sell, ...settings.sell },
        rallyRoute: { ...DEFAULT_SETTINGS.rallyRoute, ...settings.rallyRoute },
        movePack: { ...DEFAULT_SETTINGS.movePack, ...settings.movePack },
        deploy: { ...DEFAULT_SETTINGS.deploy, ...settings.deploy },
        boosts: { ...DEFAULT_SETTINGS.boosts, ...settings.boosts },
        packSize: { ...DEFAULT_SETTINGS.packSize, ...settings.packSize, start: startPackSizeOption(settings.packSize?.start) },
        runeWorks: { ...DEFAULT_SETTINGS.runeWorks, ...settings.runeWorks },
        leveling: { ...DEFAULT_SETTINGS.leveling, ...settings.leveling },
        roundCardPreset: resolveRoundCardPreset(legacy),
        hordePreset: resolveHordePreset(legacy),
        commanderHpFactor: resolveCommanderHpFactor(settings.commanderHpFactor),
        fixedSideHp: resolveFixedSideHp(settings.fixedSideHp),
        moneyFactor: resolveMoneyFactor(settings.moneyFactor),
        startMoney: resolveStartMoney(settings.startMoney),
        strongholdMode: strongholdModeOption(settings.strongholdMode),
        walls: wallsModeOption(settings.walls),
        postedUnits: postedUnitsModeOption(settings.postedUnits),
        seasons: seasonsModeOption(settings.seasons),
        climb: settings.climb
            ? {
                  // older saves: roundsToWin was the wins needed, as long as a Year lasts now
                  rounds: settings.climb.rounds ?? (settings.climb as { roundsToWin?: number }).roundsToWin ?? CLIMB_ROUNDS,
                  sideHp: settings.climb.sideHp,
                  playerSupplyGrowthPerRound:
                      settings.climb.playerSupplyGrowthPerRound ??
                      // older saves used flat playerSupplyPerRound as the grant amount
                      (settings.climb as { playerSupplyPerRound?: number }).playerSupplyPerRound ??
                      CLIMB_PLAYER_SUPPLY_GROWTH_PER_ROUND,
                  ...(settings.climb.humanRole === 'defender' ? { humanRole: 'defender' as const } : {}),
                  ...(typeof settings.climb.attackerSide === 'number' ? { attackerSide: settings.climb.attackerSide } : {}),
                  ...(typeof settings.climb.attackerCommander === 'string' ? { attackerCommander: settings.climb.attackerCommander } : {}),
                  ...(settings.climb.siege === false ? { siege: false } : {}),
                  ...(settings.climb.victory === 'hp' ? { victory: 'hp' as const } : {}),
              }
            : undefined,
        tutorial: settings.tutorial
            ? {
                  id: settings.tutorial.id,
                  sideHp: settings.tutorial.sideHp,
                  roundsToWin: settings.tutorial.roundsToWin,
              }
            : undefined,
    };
}

function resolveHordePreset(settings: LegacyGameSettings): string {
    const known = HORDE_ALGORITHMS.find((a) => a.id === settings.hordePreset);
    if (known) return known.id;
    const factor = settings.horde?.factor;
    if (typeof factor === 'string' && HORDE_ALGORITHMS.some((a) => a.id === factor)) return factor;
    // custom round lists → closest named preset (high covers sparse mid-game lists)
    if (Array.isArray(factor) && factor.length > 0) return 'high';
    return DEFAULT_HORDE_PRESET_ID;
}

function resolveRoundCardPreset(settings: LegacyGameSettings): string {
    if (settings.roundCardPreset) return roundCardAlgorithmById(settings.roundCardPreset).id;
    const schedule = settings.roundCards;
    if (schedule === true) return 'gifts';
    if (Array.isArray(schedule) && schedule.length > 0) {
        const evenSpare = [2, 4, 6, 8, 10];
        const matchesSpare =
            schedule.length === evenSpare.length && evenSpare.every((r) => schedule.includes(r));
        return matchesSpare ? 'gifts-spare' : 'gifts';
    }
    return DEFAULT_ROUND_CARD_PRESET_ID;
}

/**
 * Every seat's supply balance, driven by an {@link EconomySettings}.
 * Keyed by SeatId — in classic 1v1 that's seat 0 (player) and seat 1
 * (enemy); in duo modes each of the four commanders has their own purse.
 */
export class Economy {
    private readonly balances: number[];
    /** scenario editor: every purchase succeeds and nothing is deducted */
    free = false;

    constructor(
        private readonly settings: EconomySettings,
        seatCount = 2,
        /** see {@link GameSettings.moneyFactor} — scales round income only */
        private readonly moneyFactor = 1,
        /** see {@link GameSettings.startMoney} — one-time purse before round income */
        startMoney = 0,
    ) {
        const bonus = Number.isFinite(startMoney) && startMoney > 0 ? Math.round(startMoney) : 0;
        this.balances = new Array(seatCount).fill(bonus);
    }

    get seatCount(): number {
        return this.balances.length;
    }

    costOf(type: UnitType): number {
        return type.cost;
    }

    /** a tech's current price: base + escalation per tech already owned for the type */
    techCostOf(tech: { cost: number }, ownedCountForType: number): number {
        return tech.cost + ownedCountForType * this.settings.techCostEscalation;
    }

    balance(seat: SeatId): number {
        return this.balances[seat] ?? 0;
    }

    /** escalating income: round 1 grants 200 + 100 flat, round 2 grants 400 + 100, ... — every seat, full share */
    grantRoundIncome(round: number): void {
        const income = this.roundIncome(round);
        for (let s = 0; s < this.balances.length; s++) this.balances[s]! += income;
    }

    /** what {@link grantRoundIncome} credits each seat in `round` */
    roundIncome(round: number): number {
        const base =
            this.settings.startingSupply + (round - 1) * this.settings.supplyGrowthPerRound;
        // Rounded to a whole number: balances ride in the round hash, so every
        // peer has to credit the identical integer, not a float that differs
        // in the last bit.
        return Math.round(base * this.moneyFactor) + this.flatIncome;
    }

    canAfford(seat: SeatId, type: UnitType): boolean {
        return this.balance(seat) >= this.costOf(type);
    }

    /** deducts the cost; returns false (and deducts nothing) when unaffordable */
    charge(seat: SeatId, type: UnitType): boolean {
        return this.spend(seat, this.costOf(type));
    }

    /** deducts an arbitrary amount (tech, items, ...) if affordable */
    spend(seat: SeatId, amount: number): boolean {
        if (this.free) return true;
        if (this.balance(seat) < amount) return false;
        this.balances[seat]! -= amount;
        return true;
    }

    /** pays an amount back (action undo refunds) */
    credit(seat: SeatId, amount: number): void {
        this.balances[seat] = this.balance(seat) + amount;
    }

    /**
     * Round income for the campaign, which grants per-team amounts instead of
     * one shared figure and so cannot go through {@link grantRoundIncome}.
     * Same {@link GameSettings.moneyFactor} scaling and same rounding — this
     * is the per-round money, just the climb variant of it.
     */
    creditRoundIncome(seat: SeatId, amount: number): void {
        this.credit(seat, Math.round(amount * this.moneyFactor) + this.flatIncome);
    }

    /** the flat supply on top of each round's income (not scaled by the supply factor) */
    private get flatIncome(): number {
        return Math.round(this.settings.flatIncomePerRound ?? DEFAULT_FLAT_INCOME_PER_ROUND);
    }

    /** always deducts (Credit debt); may leave a negative balance */
    debit(seat: SeatId, amount: number): void {
        this.balances[seat] = this.balance(seat) - amount;
    }
}

export interface SettingRow {
    label: string;
    value: string;
    note?: string;
}
export interface SettingGroup {
    title: string;
    rows: SettingRow[];
}

function fmtTimer(timer: RoundTimer): string {
    return typeof timer === 'number' ? `${timer}s` : timer.map((v) => `${v}s`).join('/');
}

/**
 * Human-readable reference tables for a GameSettings object — the single
 * source both the homepage's "Match settings" section and the in-game
 * settings panel (click the supply counter) render from.
 */
export function describeGameSettings(settings: GameSettings): SettingGroup[] {
    const pct = (n: number) => `${Math.round(n * 100)}%`;
    const supply = (amount: number | string) =>
        t('settings:sheet.supplyAmount', { amount, defaultValue: `${amount} supply` });
    const abilityOneTime = (amount: number) =>
        t('settings:sheet.abilityCostOneTime', {
            amount,
            defaultValue: `${amount} supply, one-time`,
        });
    const hordeRows: SettingRow[] = [];
    if (!hordeEnabled(settings)) {
        hordeRows.push({
            label: t('settings:sheet.status', { defaultValue: 'Status' }),
            value: t('settings:sheet.off', { defaultValue: 'Off' }),
        });
    } else {
        hordeRows.push({
            label: t('settings:sheet.preset', { defaultValue: 'Preset' }),
            value: hordeAlgorithmById(settings.hordePreset).describe(),
            note: t('settings:sheet.hordeGrows', {
                defaultValue: 'a wave every round — what the Komtur buys stays, so his army keeps growing',
            }),
        });
    }

    const strongholdValueKey =
        settings.strongholdMode === 'lifeline'
            ? 'sheet.strongholdLifeline'
            : settings.strongholdMode === 'none'
              ? 'sheet.strongholdNone'
              : 'sheet.strongholdStandard';
    const strongholdNoteKey =
        settings.strongholdMode === 'lifeline'
            ? 'sheet.strongholdLifelineNote'
            : settings.strongholdMode === 'none'
              ? 'sheet.strongholdNoneNote'
              : 'sheet.strongholdStandardNote';
    const strongholdValueDefault =
        settings.strongholdMode === 'lifeline'
            ? 'Army falls with it'
            : settings.strongholdMode === 'none'
              ? 'None on the board'
              : 'Just a building';
    const strongholdNoteDefault =
        settings.strongholdMode === 'lifeline'
            ? 'break one and every pack on that side drops — the round ends there'
            : settings.strongholdMode === 'none'
              ? 'no Stronghold, so no forge either'
              : 'losing it only costs you the forge';

    return [
        {
            title: t('settings:sheet.timersTitle', { defaultValue: 'Timers & HP' }),
            rows: [
                {
                    label: t('settings:sheet.deploymentPhase', { defaultValue: 'Deployment phase' }),
                    value: fmtTimer(settings.buildTimeSeconds),
                },
                {
                    label: t('settings:sheet.battlePhase', { defaultValue: 'Battle phase' }),
                    value: fmtTimer(settings.battleTimeSeconds),
                },
                {
                    label: t('settings:sheet.commanderPick', {
                        commander: DISPLAY.commander,
                        defaultValue: `${DISPLAY.commander} pick`,
                    }),
                    value: fmtTimer(settings.specialistTimeSeconds),
                },
                {
                    label: t('settings:sheet.roundCardPick', { defaultValue: 'Round card pick' }),
                    value: fmtTimer(settings.cardTimeSeconds),
                },
                {
                    label: t('settings:sheet.commanderHpFactor', {
                        commander: DISPLAY.commander,
                        defaultValue: `${DISPLAY.commander} HP`,
                    }),
                    value:
                        settings.fixedSideHp != null
                            ? t('settings:sheet.commanderHpFixedValue', {
                                  hp: settings.fixedSideHp,
                                  defaultValue: String(settings.fixedSideHp),
                              })
                            : t('settings:sheet.commanderHpFactorValue', {
                                  factor: settings.commanderHpFactor,
                                  defaultValue: `×${settings.commanderHpFactor}`,
                              }),
                    note:
                        settings.fixedSideHp != null
                            ? t('settings:sheet.commanderHpFixedNote', {
                                  defaultValue: 'both sides start at this HP (commander card HP ignored)',
                              })
                            : t('settings:sheet.commanderHpFactorNote', {
                                  defaultValue: 'scales each commander card’s starting HP for both teams',
                              }),
                },
                {
                    label: t('settings:sheet.stronghold', { defaultValue: 'Stronghold' }),
                    value: t(`settings:${strongholdValueKey}`, { defaultValue: strongholdValueDefault }),
                    note: t(`settings:${strongholdNoteKey}`, { defaultValue: strongholdNoteDefault }),
                },
            ],
        },
        {
            title: t('settings:sheet.economyTitle', { defaultValue: 'Economy' }),
            rows: [
                {
                    label: t('settings:sheet.round1Income', { defaultValue: 'Round 1 income' }),
                    value: supply(settings.economy.startingSupply),
                },
                {
                    label: t('settings:sheet.incomeGrowth', { defaultValue: 'Income growth' }),
                    value: t('settings:sheet.incomeGrowthValue', {
                        amount: settings.economy.supplyGrowthPerRound,
                        defaultValue: `+${settings.economy.supplyGrowthPerRound}/round`,
                    }),
                    note: t('settings:sheet.incomeGrowthNote', {
                        defaultValue: 'round N grants startingSupply + (N-1) × growth',
                    }),
                },
                {
                    label: t('settings:sheet.flatIncome', { defaultValue: 'Flat income' }),
                    value: t('settings:sheet.flatIncomeValue', {
                        amount: settings.economy.flatIncomePerRound ?? DEFAULT_FLAT_INCOME_PER_ROUND,
                        defaultValue: `+${settings.economy.flatIncomePerRound ?? DEFAULT_FLAT_INCOME_PER_ROUND}/round`,
                    }),
                    note: t('settings:sheet.flatIncomeNote', {
                        defaultValue: 'on top of every round’s income, not scaled by the supply factor',
                    }),
                },
                {
                    label: t('settings:sheet.moneyFactor', { defaultValue: 'Supply factor' }),
                    value:
                        settings.moneyFactor === CLASSIC_MONEY_FACTOR
                            ? moneyFactorName(settings.moneyFactor)
                            : t('settings:sheet.moneyFactorValue', {
                                  factor: settings.moneyFactor,
                                  defaultValue: `×${settings.moneyFactor}`,
                              }),
                    note: t('settings:sheet.moneyFactorNote', {
                        defaultValue: 'scales every round’s income for both teams',
                    }),
                },
                {
                    label: t('settings:sheet.startMoney', { defaultValue: 'Start money' }),
                    value: t('settings:sheet.startMoneyValue', {
                        amount: settings.startMoney,
                        defaultValue: `+${settings.startMoney}`,
                    }),
                    note: t('settings:sheet.startMoneyNote', {
                        defaultValue: 'one-time supply at match start for both teams',
                    }),
                },
                {
                    label: t('settings:sheet.techCostEscalation', {
                        tech: DISPLAY.tech,
                        defaultValue: `${DISPLAY.tech} cost escalation`,
                    }),
                    value: t('settings:sheet.techCostEscalationValue', {
                        amount: settings.economy.techCostEscalation,
                        defaultValue: `+${settings.economy.techCostEscalation}`,
                    }),
                    note: t('settings:sheet.techCostEscalationNote', {
                        tech: DISPLAY.tech.toLowerCase(),
                        defaultValue: `added to a ${DISPLAY.tech.toLowerCase()}’s price per ${DISPLAY.tech.toLowerCase()} already owned of that unit type`,
                    }),
                },
            ],
        },
        {
            title: t('settings:sheet.roundCardsTitle', { defaultValue: 'Round cards' }),
            rows: [
                {
                    label: t('settings:sheet.preset', { defaultValue: 'Preset' }),
                    value: roundCardAlgorithmById(settings.roundCardPreset).describe(),
                },
            ],
        },
        {
            title: t('settings:sheet.hordeTitle', {
                horde: term('hordeShort'),
                defaultValue: term('hordeShort'),
            }),
            rows: hordeRows,
        },
        {
            title: t('settings:sheet.towersTitle', { defaultValue: 'Towers' }),
            rows: [
                {
                    label: t('settings:sheet.perLostTower', { defaultValue: 'Per lost tower' }),
                    value: t('settings:sheet.perLostTowerValue', {
                        speed: settings.towers.debuffPerLostTower.speedMult,
                        attack: settings.towers.debuffPerLostTower.attackMult,
                        damage: settings.towers.debuffPerLostTower.damageTakenMult,
                        defaultValue: `×${settings.towers.debuffPerLostTower.speedMult} speed, ×${settings.towers.debuffPerLostTower.attackMult} attack, ×${settings.towers.debuffPerLostTower.damageTakenMult} damage taken`,
                    }),
                    note: t('settings:sheet.perLostTowerNote', {
                        defaultValue:
                            'applies to that side’s units only, stacking multiplicatively, while the debuff runs',
                    }),
                },
                {
                    label: t('settings:sheet.debuffDuration', { defaultValue: 'Debuff duration' }),
                    value: t('settings:sheet.debuffDurationValue', {
                        seconds: settings.towers.debuffDuration.baseSeconds,
                        defaultValue: `${settings.towers.debuffDuration.baseSeconds}s at level 1`,
                    }),
                    note: t('settings:sheet.debuffDurationNote', {
                        step: settings.towers.debuffDuration.stepSeconds,
                        defaultValue: `−${settings.towers.debuffDuration.stepSeconds}s per level above 1; a new tower loss adds its duration on top`,
                    }),
                },
                {
                    label: t('settings:sheet.upgradeCost', { defaultValue: 'Upgrade cost' }),
                    value: t('settings:sheet.upgradeCostValue', {
                        base: settings.towers.upgrade.baseCost,
                        step: settings.towers.upgrade.costStep,
                        defaultValue: `${settings.towers.upgrade.baseCost} supply, +${settings.towers.upgrade.costStep}/level`,
                    }),
                    note: t('settings:sheet.upgradeCostNote', {
                        max: settings.towers.upgrade.maxLevel,
                        defaultValue: `up to level ${settings.towers.upgrade.maxLevel}`,
                    }),
                },
            ],
        },
        {
            title: t('settings:sheet.deployTitle', { defaultValue: 'Deploy' }),
            rows: [
                {
                    label: t('settings:sheet.buysPerRound', { defaultValue: 'Buys per round' }),
                    value: isUnlimitedBuys(settings.deploy.unitsPerRound) ? '∞' : `${settings.deploy.unitsPerRound}`,
                    note: t('settings:sheet.buysPerRoundNote', {
                        defaultValue: 'unit packs only',
                    }),
                },
                ...(settings.packSize.start > 1
                    ? [
                          {
                              label: t('menu:packSize', { defaultValue: 'Pack size' }),
                              value: `×${settings.packSize.start}`,
                              note: t('settings:sheet.packSizeNote', {
                                  n: settings.packSize.start,
                                  max: settings.packSize.maxPackCost,
                                  defaultValue: `For the rest of the match, packs you buy hold up to ${settings.packSize.start}× the units at ${settings.packSize.start}× the price. No pack grows past a price of ${settings.packSize.maxPackCost}`,
                              }),
                          },
                      ]
                    : []),
                {
                    label: t('settings:sheet.baseRune', { defaultValue: 'Base rune' }),
                    value: supply(settings.deploy.baseRuneCost),
                    note: t('settings:sheet.baseRuneNote', {
                        step: settings.deploy.runeCostStep,
                        defaultValue: `shop — +${settings.deploy.runeCostStep} per purchase; unlimited buys`,
                    }),
                },
                {
                    label: t('settings:sheet.extraBuySlot', { defaultValue: 'Extra buy slot' }),
                    value: supply(settings.deploy.extraSlotCost),
                    note: t('settings:sheet.extraBuySlotNote', {
                        defaultValue: 'Garrison — this round only',
                    }),
                },
                {
                    label: t('settings:sheet.rangedRangeBoost', { defaultValue: 'Ranged range boost' }),
                    value: t('settings:sheet.rangedRangeBoostValue', {
                        cost: settings.deploy.rangedRangeBoostCost,
                        boost: settings.deploy.rangeBoost,
                        defaultValue: `${settings.deploy.rangedRangeBoostCost} supply → +${settings.deploy.rangeBoost} range`,
                    }),
                    note: t('settings:sheet.rangedRangeBoostNote', {
                        defaultValue: 'Garrison — all ranged units, this round only',
                    }),
                },
                {
                    label: t('settings:sheet.armySpeedBoost', { defaultValue: 'Army speed boost' }),
                    value: t('settings:sheet.armySpeedBoostValue', {
                        cost: settings.deploy.armySpeedBoostCost,
                        boost: settings.deploy.speedBoost,
                        defaultValue: `${settings.deploy.armySpeedBoostCost} supply → +${settings.deploy.speedBoost} speed`,
                    }),
                    note: t('settings:sheet.armySpeedBoostNote', {
                        defaultValue: 'Garrison — whole army, this round only',
                    }),
                },
                {
                    label: t('settings:sheet.loan', { defaultValue: 'Loan' }),
                    value: t('settings:sheet.loanValue', {
                        gain: settings.deploy.creditGain,
                        debt: settings.deploy.creditDebt,
                        defaultValue: `+${settings.deploy.creditGain} now, −${settings.deploy.creditDebt} next round`,
                    }),
                    note: t('settings:sheet.loanNote', {
                        defaultValue: 'Garrison — once per round',
                    }),
                },
                {
                    label: t('settings:sheet.extrasBudget', { defaultValue: 'Extras budget' }),
                    value: t('settings:sheet.extrasBudgetValue', {
                        amount: settings.deploy.extrasBudgetPerRound,
                        defaultValue: `${settings.deploy.extrasBudgetPerRound} supply/round`,
                    }),
                    note: t('settings:sheet.extrasBudgetNote', {
                        defaultValue: 'shields, rockets',
                    }),
                },
                {
                    label: t('settings:sheet.flankGrace', { defaultValue: 'Flank grace' }),
                    value: t('settings:sheet.flankGraceValue', {
                        seconds: settings.deploy.flankSpawnSeconds,
                        defaultValue: `${settings.deploy.flankSpawnSeconds}s`,
                    }),
                    note: t('settings:sheet.flankGraceNote', {
                        defaultValue: 'first flank deploys once flanks open',
                    }),
                },
            ],
        },
        {
            title: t('settings:sheet.levelingTitle', { defaultValue: 'Leveling' }),
            rows: [
                {
                    label: t('settings:sheet.statBonusPerLevel', {
                        defaultValue: 'Stat bonus per level',
                    }),
                    value: t('settings:sheet.statBonusPerLevelValue', {
                        pct: pct(settings.leveling.statBonusPerLevel),
                        defaultValue: `+${pct(settings.leveling.statBonusPerLevel)} hp/damage`,
                    }),
                },
                {
                    label: t('settings:sheet.maxLevel', { defaultValue: 'Max level' }),
                    value: `${settings.leveling.maxLevel}`,
                },
                {
                    label: t('settings:sheet.levelCost', { defaultValue: 'Level cost' }),
                    value: t('settings:sheet.levelCostValue', {
                        pct: pct(settings.leveling.levelCostFactor),
                        defaultValue: `${pct(settings.leveling.levelCostFactor)} of pack cost`,
                    }),
                    note: t('settings:sheet.levelCostNote', {
                        defaultValue: 'leveling is a purchase, never automatic',
                    }),
                },
                {
                    label: t('settings:sheet.recruitAtLevel2', { defaultValue: 'Recruit at level 2' }),
                    value: supply(settings.leveling.recruitLevel2Cost),
                    note: t('settings:sheet.recruitAtLevel2Note', {
                        defaultValue: 'once-per-round switch — new recruits arrive pre-leveled',
                    }),
                },
                // (the sizes the match starts with aren't sold)
                ...settings.packSize.costs.map((cost, i) => ({ cost, i })).slice(settings.packSize.start - 1).map(({ cost, i }) => ({
                    label: t('settings:sheet.packSize', { n: i + 2, defaultValue: `Pack size ×${i + 2}` }),
                    value: supply(cost),
                    note: t('settings:sheet.packSizeNote', {
                        n: i + 2,
                        max: settings.packSize.maxPackCost,
                        defaultValue: `For the rest of the match, packs you buy hold up to ${i + 2}× the units at ${i + 2}× the price. No pack grows past a price of ${settings.packSize.maxPackCost}`,
                    }),
                })),
                ...settings.leveling.unitLevelCosts.map((cost, i) => ({
                    label: t('settings:sheet.unitLevel', { level: i + 2, defaultValue: `Unit level ${i + 2}` }),
                    value: supply(cost),
                    note: t('settings:sheet.unitLevelNote', {
                        level: i + 2,
                        pct: pct(settings.leveling.levelCostFactor * (i + 1)),
                        defaultValue: `Church — for the rest of the match, units you buy arrive at level ${i + 2} and cost ${pct(settings.leveling.levelCostFactor * (i + 1))} more`,
                    }),
                })),
            ],
        },
        {
            title: t('settings:sheet.sellTitle', { defaultValue: 'Sell' }),
            rows: [
                {
                    label: t('settings:sheet.abilityCost', { defaultValue: 'Ability cost' }),
                    value: abilityOneTime(settings.sell.abilityCost),
                    note: t('settings:sheet.sellAbilityNote', {
                        defaultValue: 'Stronghold — once bought, permanent',
                    }),
                },
                {
                    label: t('settings:sheet.sellsPerRound', { defaultValue: 'Sells per round' }),
                    value: `${settings.sell.maxPerRound}`,
                },
                {
                    label: t('settings:sheet.refund', { defaultValue: 'Refund' }),
                    value: pct(settings.sell.refundFactor),
                    note: t('settings:sheet.refundNote', {
                        defaultValue: 'of the unit’s base cost',
                    }),
                },
            ],
        },
        {
            title: t('settings:sheet.rallyRouteTitle', { defaultValue: 'Rally Route' }),
            rows: [
                {
                    label: t('settings:sheet.abilityCost', { defaultValue: 'Ability cost' }),
                    value: supply([0, 1, 2].map((n) => rallyRouteCost(settings.rallyRoute, n)).join(' / ')),
                    note: t('settings:sheet.rallyRouteNote', {
                        tactic: DISPLAY.tactic.toLowerCase(),
                        defaultValue: `Stronghold — grants one rally-route ${DISPLAY.tactic.toLowerCase()} charge`,
                    }),
                },
                {
                    label: t('settings:sheet.boosts', { defaultValue: 'Boosts' }),
                    value: t('settings:sheet.boostsArmyWide', {
                        defaultValue: 'Army-wide stat tiers',
                    }),
                },
            ],
        },
        {
            title: t('settings:sheet.movePackTitle', { defaultValue: 'Move Pack' }),
            rows: [
                {
                    label: t('settings:sheet.abilityCost', { defaultValue: 'Ability cost' }),
                    value: abilityOneTime(settings.movePack.abilityCost),
                    note: t('settings:sheet.movePackNote', {
                        tactic: DISPLAY.tactic.toLowerCase(),
                        defaultValue: `Vanguard — grants one move-pack ${DISPLAY.tactic.toLowerCase()} charge`,
                    }),
                },
            ],
        },
        {
            title: t('settings:sheet.commanderSpellsTitle', { defaultValue: 'Commander Spells' }),
            rows: BASE_TYPES.tactics
                .filter((spell) => spell.strongholdCost !== undefined)
                .sort(
                    (a, b) =>
                        a.strongholdCost! - b.strongholdCost! || a.name.localeCompare(b.name),
                )
                .map((spell) => ({
                    label: spell.name,
                    value: abilityOneTime(spell.strongholdCost!),
                    note: t('settings:sheet.commanderSpellNote', {
                        defaultValue: 'Stronghold — only on a commander that knows it',
                    }),
                })),
        },
        {
            title: t('settings:sheet.vanguardSpellsTitle', { defaultValue: 'Vanguard Spells' }),
            rows: BASE_TYPES.tactics
                .filter((spell) => spell.vanguardCost !== undefined)
                .sort(
                    (a, b) => a.vanguardCost! - b.vanguardCost! || a.name.localeCompare(b.name),
                )
                .map((spell) => ({
                    label: spell.name,
                    value: abilityOneTime(spell.vanguardCost!),
                    note: t('settings:sheet.vanguardSpellNote', {
                        defaultValue: 'Vanguard — any commander, once per match',
                    }),
                })),
        },
        {
            title: t('settings:sheet.boostsTitle', { defaultValue: 'Boosts' }),
            rows: settings.boosts.costs.map((cost, i) => ({
                label: t('settings:sheet.tier', {
                    n: i + 1,
                    defaultValue: `Tier ${i + 1}`,
                }),
                value: t('settings:sheet.tierValue', {
                    cost,
                    attack: pct(settings.boosts.attackTiers[i]!),
                    hp: pct(settings.boosts.hpTiers[i]!),
                    defaultValue: `${cost} supply → +${pct(settings.boosts.attackTiers[i]!)} damage, +${pct(settings.boosts.hpTiers[i]!)} hp`,
                }),
                note: t('settings:sheet.tierNote', {
                    defaultValue: 'Vanguard — totals, not stacked on top of the previous tier',
                }),
            })),
        },
    ];
}
