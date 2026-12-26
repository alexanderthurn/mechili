import { conformToGround } from './groundConform';
import { ESCORT_COLOR, ESCORT_PULSE_RATE } from './escort';
import { CROSSING_MESH, showCarriedLadder } from './crossingMesh';
import {
    Box3,
    BoxGeometry,
    BufferGeometry,
    Color,
    CylinderGeometry,
    DoubleSide,
    Float32BufferAttribute,
    Group,
    Mesh,
    MeshLambertMaterial,
    MeshStandardMaterial,
    SphereGeometry,
    Vector3,
    type Object3D,
} from 'three';
import { setElementCarriers, techBlurb, techName, unitName, t } from '../i18n';
import { THEME } from '../theme';
import { BASE_PACK } from './content/basePack';
import { TypeRegistry } from './content/typeRegistry';
import type { EntityVoice } from './cards';
import type { BurnAffinity, FireProfile } from './fire';
import { detAtan2, detCos, detSin } from './detMath';
import { LEVEL_TINT_COLORS, applyLevelTintColor } from './colors';
import { CELL, worldHeightAt, type Cell } from './map';
import { getWallBatches } from './wallBatch';
import { GATE_LEAVES, withGateShut } from './gateBuild';
import { drapeWall, type WallMeet } from './wallDrape';
import { setWallWalkLevel, setWallWalkMeshes, walkTopScale } from './wallWalk';

/** where two joined walls meet: the wall's height scale there, and its walkway's top (see walkTopScale) */
export interface WallMeetHeight {
    wall: number;
    walk: number;
    /** at a corner: where this wall's walkway ends (see WallMeet.corner) */
    corner?: number;
    /** where a tower stands at this end (its own, a stone gate's): its walkway stops there (see WallMeet.walkStop) */
    walkStop?: number;
    /** no thicker than at level 1 at this end (see WallMeet.thin) */
    thin?: boolean;
}
import { GROUND_UNIT_Y } from './groundQuality';
import { BOAT_KEEL_Y } from './water';
import {
    attackNodeWorld,
    cloneUnitModel,
    getUnitSlotLocal,
    getUnitVisualHeight,
    hasUnitModel,
    loadUnitModels,
    proceduralModelHeights,
    setProceduralModelHeights,
    groundConformOf,
    instancedSkinOf,
    usesWingFlapModel,
} from './unitModels';
import { driveFlyerSkin, driveGroundSkin, iceInstancedSkin, resetInstancedSkin, skinWalkRate } from './instancedSkin';
import {
    computeCrowWingRate,
    setCrowWingRateOnProxy,
    setCrowWingRestOnProxy,
} from './crowWingFlap';
import { cloneAnimatedModel, hasAnimatedModel, loadAnimatedModels, resetAnimatedUnit } from './unitAnimated';
import { getUnitInstanceRenderer, UnitInstanceRenderer } from './unitInstances';
import { beginBuildingCollapse, beginHammerCrush, clearHammerCrush, groundTipAt, hammerCrushSpin, HAMMER_CRUSH_SEAT_Y } from './buildingCollapse';
import { clearCorpsePose, clearDeathClip, clearDeathFall, clearDeathTip } from './deathFall';
import { BuildingBreakup } from './buildingBreakup';
import { preserveBuildingSnow } from './buildingSnow';
import { createWardDomeMesh } from './wardDomeFx';
import { packHeadcount } from './formationCount';

export type Team = 'player' | 'enemy';

/**
 * A unit's battle allegiance: one of the two player sides, or the neutral
 * horde (hostile to everyone — the `a.team !== b.team` checks throughout the
 * sim are already N-team correct). Horde units exist only during battle
 * (spawned as summons at battle start) and own no economy/tech/zone state,
 * so all `Record<Team, …>` ownership tables stay binary.
 */
export type BattleTeam = Team | 'horde';

export interface GridExtent {
    cols: number;
    rows: number;
}

/**
 * What a talent raises in battle — the shared part of {@link TechProduce} (while the pack lives)
 * and `onDeath.spawn` (when one of its bodies dies). Raised packs are summons of the raiser's
 * side and leave with the battle.
 */
export interface SpawnSpec {
    /** unit type id to spawn */
    typeId: string;
    /** how many at once (default 1) */
    count?: number;
    /** their level: 'parent' (default) — the raiser's own — or a fixed level */
    level?: 'parent' | number;
    /** flung out of the raiser's body in an arc (a bursting spider) instead of appearing beside it */
    burst?: boolean;
}

/** the level a {@link SpawnSpec} raises at, for a raiser of `parentLevel` */
export function spawnLevel(spec: SpawnSpec, parentLevel: number): number {
    return typeof spec.level === 'number' ? Math.max(1, Math.round(spec.level)) : parentLevel;
}

/** battle production: a {@link SpawnSpec} on a timer while the pack lives */
export interface TechProduce extends SpawnSpec {
    /** seconds between each spawn ("how often" / time to produce `count`) */
    interval: number;
    /** max spawns per battle from this tech on one pack (all `count`s together) */
    max: number;
    /**
     * Seconds after the opening freeze before the first spawn.
     * Omit = use `interval` (first unit after one production cycle).
     */
    delay?: number;
}

/** Battle spawn on kill: each enemy this pack slays raises one `typeId` pack. */
export interface TechOnKill {
    /** unit type id to spawn (typically a 1×1 spawn clone) */
    typeId: string;
}

export interface TechDef {
    id: string;
    name: string;
    cost: number;
    /**
     * Stat changes. Multipliers (attackInterval < 1 = faster) unless noted.
     * `rangeAdd` is a flat bonus applied after any `range` multiplier.
     */
    mods: Partial<{
        hp: number;
        damage: number;
        range: number;
        /** flat range bonus (same units as type.range) */
        rangeAdd: number;
        speed: number;
        attackInterval: number;
        /** extra projectiles per attack (summed across owned talents) */
        projectileCountAdd: number;
        splashRadius: number;
        /** × the type's damage against buildings and walls (UnitType.buildingDamageMult) */
        buildingDamage: number;
        /** × aim scatter (UnitType.aimSpread; a type without one counts as 1) */
        aimSpread: number;
        /** × a round projectile's size (numeric UnitType.projectileScale; none counts as 1) */
        projectileScale: number;
        /** × the radius of the fire / frost / acid a shot leaves on the ground (grapeshot: its pebbles leave less each) */
        groundSize: number;
    }>;
    /** optional fire / oil on hit — applied when this tech is owned */
    fire?: FireProfile;
    /**
     * Battle production: while this pack lives, spawn `typeId` units on a
     * timer (shared machinery for spider mothers, future dwarf forges, etc.).
     */
    produce?: TechProduce;
    /**
     * On-kill spawn: each enemy this pack kills raises one `typeId` pack
     * (no cap). Spawn type should not itself own this tech.
     */
    onKill?: TechOnKill;
    /**
     * Point-blank disk attack: on each swing, every enemy in this XZ radius
     * around the attacker takes this pack's damage (no projectile).
     */
    cleave?: { radius: number };
    /**
     * Owning it lets a charger's momentum ({@link UnitType.charge}) grow on past full while it
     * keeps riding fast — up to `cap` (1 = full; omit = no limit), so its strikes grow stronger
     * than its listed damage.
     */
    charge?: { cap?: number };
    /** Owning it replaces the pack's attack layers (Sky Bind: ground and air). */
    targets?: { ground: boolean; air: boolean };
    /**
     * Owning it changes flight: `lift` makes a ground unit a combat flyer,
     * `ground` keeps it on the ground — `ground` wins over `lift` and natural flight.
     * Structures and board extras are never affected.
     */
    flight?: 'lift' | 'ground';
    /**
     * Owning it gives each pack one ladder, for an enemy wall up to this level — like the Ladder
     * rune (ItemDef.ladderMaxLevel); both together are still one.
     */
    ladderMaxLevel?: number;
    /**
     * Owning it, a small ground pack digs along under the ground while it walks — under enemy walls
     * too, not under water — and takes `takenMult` × damage there. It comes up to fight, stays up
     * while it fights, and digs in again once it walks on. Ladders it needs none.
     */
    burrow?: { takenMult: number };
    /**
     * Owning it, each of the pack's bodies carries a ward dome over it (like the Shield extra's, it
     * moves along): shots and spells from outside below its `height` are soaked into its pool of
     * `hp` until it breaks — refilled each battle. World units.
     */
    carriedShield?: { radius: number; height: number; hp: number };
    /** `true` = never in a bot's talent picks */
    noAi?: boolean;
    /** Owning it gives every mech of the pack a shield pool equal to its max HP (Aegis). */
    grantsShieldHp?: boolean;
    /**
     * Talent (Sunward): immune to hex, tower-loss and storm hex — the
     * immunity only, without the Sunstone rune's −30% damage taken or convert block.
     */
    debuffImmune?: boolean;
    /**
     * On hit: hex the target — researched talents stop applying and move speed
     * is multiplied by `speedMult` (default 0.6) for `duration` seconds.
     * Golden / debuff-immune shrugs it off. Innate talents still apply.
     */
    emp?: { duration: number; speedMult?: number };
    /**
     * On hit: freeze the target solid for `freeze` seconds (it can't move or attack and takes
     * more damage), then it stays chilled — move speed × `speedMult` (default 0.6) — for `chill`
     * seconds, and can't be frozen again meanwhile. Flyers only chill; big units freeze half as long;
     * buildings never. Freezing puts out a burn, a burn thaws (see BattleSim.applyFrost).
     */
    frost?: {
        freeze: number;
        chill: number;
        speedMult?: number;
        /** a lightning bolt with it leaves ground frost where it struck (under a flyer too) */
        ground?: { radius: number; seconds: number };
    };
    /** Extra damage / range vs airborne foes (`altitude > 0`). Multipliers. */
    vsAir?: { damage?: number; range?: number };
    /** Extra damage / range vs grounded foes (`altitude <= 0`). Multipliers. */
    vsGround?: { damage?: number; range?: number };
    /**
     * Extra per-level scaling on top of the global veterancy mult.
     * `damagePerLevel` / `rangePerLevel` are added per level above 1
     * (e.g. 0.1 → +10% per level).
     */
    levelScale?: { damagePerLevel?: number; rangePerLevel?: number };
    /** Passive HP regen while alive in battle. */
    regen?: { hpPerSecond?: number; maxHpFractionPerSecond?: number };
    /**
     * A blessing every `every` seconds in battle: each living ally within `radius` (itself too,
     * structures not) gains `hp` (up to its max). The monk's prayer (model animation `heal`).
     */
    healPulse?: { every: number; hp: number; radius: number };
    /**
     * Lightning ({@link UnitType.lightning}): `extraTargets` more bolts a volley; `jump` — each bolt
     * leaps on once from its foe to the nearest other one within `range`, at `damageMult` of its
     * damage; `drain` — a bolt takes `currentHpFraction` of a foe's current HP (buildings and walls
     * excepted) on top of `damageMult` × its damage.
     */
    lightning?: {
        extraTargets?: number;
        jump?: { range: number; damageMult: number };
        drain?: { currentHpFraction: number; damageMult: number };
    };
    /** Fraction of HP/shield damage dealt returned as pack HP (split among living members). */
    lifesteal?: number;
    /** On kill: heal this pack for `ofVictimMaxHp` × victim max HP (split among living members). */
    onKillHeal?: { ofVictimMaxHp: number };
    /**
     * On death: splash nova and/or acid puddle.
     * Explode damage = dying body's maxHp × `damageMult` (default 1).
     * Acid puddle world radius = `acid.radius` × dying body's collisionRadius
     * (after optional {@link UnitType.talentMod} scales the talent's own fields).
     */
    onDeath?: {
        explode?: { splash: number; damageMult?: number };
        /** Size at collisionRadius 1 (further scaled by unit talentMod path). */
        acid?: { radius: number };
        /** every body that dies raises these (a bursting spider: 210 brood flung out of her) */
        spawn?: SpawnSpec;
    };
    /**
     * Added to {@link UnitType.formationSpread} when laying out pack members
     * (looser spacing vs splash). Applied at spawn time.
     */
    formationSpreadAdd?: number;
    /**
     * Opening-battle crowd inflate (Loose Rank): for `seconds` after the
     * freeze, this pack's soft-separation / overlap radius is multiplied by
     * `radiusMult` so members push apart without changing spawn layout.
     */
    battleSpread?: { radiusMult: number; seconds: number };
    /**
     * Convert-ray / ramp-beam extras (wizard Mass Binding, Prism Cannon).
     * `maxTargets` channels at once; `intensityMult` scales each channel.
     */
    convert?: { maxTargets?: number; intensityMult?: number };
    /** After a successful convert, restore the victim to full HP. */
    convertHealFull?: boolean;
    /** Every deploy round this pack may be repositioned without Move Pack. */
    freeRedeploy?: boolean;
    /** shown on hover; auto-derived from `mods` when omitted (see {@link techDescription}) */
    description?: string;
    /** atlas glyph; omit to show `tech-default` (question mark — missing icon) */
    icon?: string;
}

/** atlas id for a tech — its own, or `tech-default` if missing (intentional red flag). */
export function techIcon(tech: TechDef): string {
    return tech.icon ?? 'tech-default';
}

/** human-readable summary of what a tech does — its own text, or built from its mods / produce */
export function techDescription(tech: TechDef): string {
    if (tech.description) {
        const vars: Record<string, string | number> = {};
        if (tech.lifesteal != null) {
            vars.pct = Math.round(tech.lifesteal * 100);
        }
        return techBlurb(tech.id, tech.description, vars);
    }
    const parts: string[] = [];
    const pct = (mult: number) => `${mult >= 1 ? '+' : '−'}${Math.round(Math.abs(mult - 1) * 100)}%`;
    const { hp, damage, range, rangeAdd, speed, attackInterval, splashRadius } = tech.mods;
    if (hp !== undefined && hp !== 1) {
        parts.push(t('tech:_auto.modHp', { pct: pct(hp), defaultValue: `${pct(hp)} HP` }));
    }
    if (damage !== undefined && damage !== 1) {
        parts.push(
            t('tech:_auto.modDamage', { pct: pct(damage), defaultValue: `${pct(damage)} damage` }),
        );
    }
    if (range !== undefined && range !== 1) {
        parts.push(
            t('tech:_auto.modRange', { pct: pct(range), defaultValue: `${pct(range)} range` }),
        );
    }
    if (rangeAdd !== undefined && rangeAdd !== 0) {
        const signed = rangeAdd > 0 ? `+${rangeAdd}` : `${rangeAdd}`;
        parts.push(
            t('tech:_auto.modRangeAdd', {
                amount: signed,
                defaultValue: `${signed} range`,
            }),
        );
    }
    if (speed !== undefined && speed !== 1) {
        parts.push(
            t('tech:_auto.modSpeed', {
                pct: pct(speed),
                defaultValue: `${pct(speed)} move speed`,
            }),
        );
    }
    // a lower attack interval means faster firing (rate = 1 / interval)
    if (attackInterval !== undefined && attackInterval !== 1) {
        const p = pct(1 / attackInterval);
        parts.push(
            t('tech:_auto.modAttackSpeed', { pct: p, defaultValue: `${p} attack speed` }),
        );
    }
    if (splashRadius !== undefined && splashRadius !== 1) {
        parts.push(
            t('tech:_auto.modSplash', {
                mult: splashRadius,
                defaultValue: `${splashRadius}× splash radius`,
            }),
        );
    }
    if (tech.produce) {
        const p = tech.produce;
        const child = unitName(p.typeId, BASE_TYPES.byId(p.typeId)?.name ?? p.typeId);
        const every = formatTechSeconds(p.interval);
        let line = t('tech:_auto.produce', {
            child,
            every,
            max: p.max,
            defaultValue: `Produces ${child} every ${every} (up to ${p.max})`,
        }).replace(/[.。．]+$/u, '');
        if (p.delay !== undefined && p.delay !== p.interval) {
            const first = t('tech:_auto.produceFirst', {
                delay: formatTechSeconds(p.delay),
                defaultValue: `, first after ${formatTechSeconds(p.delay)}`,
            }).replace(/^[,，\s]+/u, '');
            line += `, ${first}`;
        }
        const offspring = t('tech:_auto.produceOffspring', {
            defaultValue: 'Offspring match parent level',
        }).replace(/^[,.。．\s]+/u, '').replace(/[.。．]+$/u, '');
        line += `. ${offspring}`;
        parts.push(line);
    }
    if (tech.onKill) {
        const child = unitName(
            tech.onKill.typeId,
            BASE_TYPES.byId(tech.onKill.typeId)?.name ?? tech.onKill.typeId,
        );
        parts.push(
            t('tech:_auto.onKill', {
                child,
                defaultValue: `When this unit kills, raise a ${child}`,
            }).replace(/[.。．]+$/u, ''),
        );
    }
    if (tech.cleave) {
        parts.push(
            t('tech:_auto.cleave', {
                radius: tech.cleave.radius,
                defaultValue: `Hits every enemy within ${tech.cleave.radius} (around this unit)`,
            }).replace(/[.。．]+$/u, ''),
        );
    }
    if (tech.emp) {
        const slowPct = Math.round((1 - (tech.emp.speedMult ?? 0.6)) * 100);
        parts.push(
            t('tech:_auto.emp', {
                duration: formatTechSeconds(tech.emp.duration),
                slow: slowPct,
                defaultValue: `Hex on hit: talents off and −${slowPct}% move speed for ${formatTechSeconds(tech.emp.duration)}`,
            }).replace(/[.。．]+$/u, ''),
        );
    }
    return parts.length ? parts.join('. ') : techName(tech.id, tech.name);
}

/** Compact seconds for tech blurbs (`0.1s`, `3s`). */
function formatTechSeconds(seconds: number): string {
    const n = Number.isInteger(seconds) ? String(seconds) : String(Math.round(seconds * 1000) / 1000);
    return `${n}s`;
}

/** ground-hugging altitude for flyers during deployment (full height comes at battle start) */
export const DEPLOY_AIR_Y = 1.25;

/** Ground / particle residue when a unit dies. */
export type DeathWear = 'blood' | 'ash' | 'none';

/** Resolve death wear: explicit override, else ash for structures, blood otherwise. */
export function resolveDeathWear(type: Pick<UnitType, 'deathWear' | 'structure'>): DeathWear {
    return type.deathWear ?? (type.structure ? 'ash' : 'blood');
}

/**
 * Hit/death particle + ground-stain tint. `undefined` = default red.
 * Only meaningful when wear resolves to blood.
 */
export function bloodColorOf(
    type: Pick<UnitType, 'bloodColor' | 'deathWear' | 'structure'>,
): number | undefined {
    if (resolveDeathWear(type) !== 'blood') return undefined;
    return type.bloodColor;
}

/**
 * Local Y above feet that projectiles loft toward (× meshScale at use).
 * Independent of {@link UnitType.colliders} so hitboxes can stay low while
 * shots still read as aimed at the body.
 */
export function projectileAimY(type: UnitType): number {
    if (type.aimY !== undefined) return type.aimY;
    // Mid-body of the rendered mesh — collider centers are often near the feet.
    const visualH = getUnitVisualHeight(type.modelId ?? type.id);
    if (visualH > 0.15) return visualH * 0.5;
    const c = type.colliders[0]?.y ?? 0.5;
    if (!type.flying && type.colliders.length > 0 && c < 0.55) return 0.65;
    return Math.max(c, 0.55);
}

/** Shop / unlock / AI buy eligibility — {@link UnitType.buyable}. */
export function isPlayerBuyable(type: UnitType): boolean {
    return type.buyable !== false;
}

/**
 * The single-player cheat key that makes {@link UnitType.secret} units unlockable:
 * Shift+P, for Panzer — the Order rolls up in a tank. (`KeyboardEvent.code`.)
 */
export const SECRET_UNITS_CHEAT = 'KeyP';

/** The Komtur / forest wave roster — {@link UnitType.horde}. */
export function isHordeUnit(type: UnitType): boolean {
    return type.horde === true;
}

/**
 * Panel actions a building can offer. Each is implemented once (HUD + action
 * dispatcher); a building lists the ones it offers in {@link UnitType.abilities}.
 */
export type BuildingAbilityId =
    // round services (normally the Research Center)
    | 'recruitLevel'
    | 'deploySlot'
    | 'rangeBoost'
    | 'speedBoost'
    | 'credit'
    // permanent tracks (normally the Command Tower)
    | 'armyBoosts'
    | 'selling'
    | 'rallyRoute'
    | 'movePack'
    // spells that carry a `vanguardCost` (normally the Command Tower / Vanguard)
    | 'vanguardSpells'
    // the keep (normally the Stronghold)
    | 'runeWorks'
    | 'forge'
    | 'forgeSpells'
    | 'sendSupply';

/**
 * Per-talent fine-tune on a unit ({@link UnitType.talentMod}), keyed by talent id.
 * Free-form object that mirrors that talent's numeric field paths — matching
 * numbers are multiplied at apply time (see {@link applyTalentMod}).
 *
 * @example blightburst → `{ onDeath: { acid: { radius: 0.8 } } }`
 */
export type TalentMod = Record<string, unknown>;

/** Metadata keys never scaled from talentMod. */
const TALENT_MOD_SKIP = new Set(['id', 'name', 'cost', 'description', 'icon']);

/**
 * Deep-multiply `mod` onto matching numeric leaves of `base`.
 * Objects recurse; booleans/strings/arrays and unknown keys are left alone.
 */
function scaleTalentValue(base: unknown, mod: unknown): unknown {
    if (mod == null) return base;
    if (typeof base === 'number' && typeof mod === 'number') return base * mod;
    if (
        base !== null &&
        typeof base === 'object' &&
        !Array.isArray(base) &&
        mod !== null &&
        typeof mod === 'object' &&
        !Array.isArray(mod)
    ) {
        const src = base as Record<string, unknown>;
        const out: Record<string, unknown> = { ...src };
        for (const [key, modVal] of Object.entries(mod as Record<string, unknown>)) {
            if (TALENT_MOD_SKIP.has(key)) continue;
            if (!(key in src)) continue;
            out[key] = scaleTalentValue(src[key], modVal);
        }
        return out;
    }
    return base;
}

/** Apply a unit's talentMod entry onto a shared TechDef (returns `tech` when unused). */
export function applyTalentMod(tech: TechDef, mod: TalentMod | undefined): TechDef {
    if (!mod) return tech;
    return scaleTalentValue(tech, mod) as TechDef;
}

/**
 * Scaled talents by unit type — the sim asks for these per attack check, per
 * pack, per tick, and building the scaled copy every time made garbage of it.
 * Keyed by the talent object too, so a level package's own talents (other
 * objects, same ids) never read a stale copy.
 */
const scaledTalents = new WeakMap<UnitType, Map<string, { from: TechDef; scaled: TechDef }>>();

/** TechDef with this unit's {@link UnitType.talentMod} for `tech.id` applied. */
export function techForUnit(type: UnitType, tech: TechDef): TechDef {
    const mod = type.talentMod?.[tech.id];
    if (!mod) return tech;
    let byId = scaledTalents.get(type);
    if (!byId) {
        byId = new Map();
        scaledTalents.set(type, byId);
    }
    const known = byId.get(tech.id);
    if (known?.from === tech) return known.scaled;
    const scaled = applyTalentMod(tech, mod);
    byId.set(tech.id, { from: tech, scaled });
    return scaled;
}

/** Walk clip rate when moving at full `speed` (UnitType.walkAnimRate is per 1.0 of ground speed). */
export function walkRateAtFullSpeed(type: UnitType): number {
    return type.walkAnimRate !== undefined ? type.walkAnimRate * type.speed : 1;
}

export interface UnitType {
    id: string;
    name: string;
    cost: number;
    /**
     * End-of-battle HP withdrawn per living mech of this type (fixed; ignores
     * pack level and purchase premium). Also feeds particle wave grouping via
     * {@link hpDrawWaveTier}. Omit to use {@link UnitType.cost} /
     * formation headcount.
     */
    hpWithdraw?: number;
    /**
     * Once-per-deployment shop unlock fee (supply). Only shop-buyable army
     * types set this — omit for towers / board extras / unlisted types.
     */
    unlockCost?: number;
    /**
     * Supply value used for LEVEL price and XP thresholds when it must differ
     * from {@link cost}. Spawn-only units are free (`cost: 0`), which made both
     * the level price and the XP threshold 0 — i.e. instant, free, repeatable
     * level-ups. Money (buy price, sell refund) still uses `cost`, so raising
     * this cannot be farmed for supply.
     */
    levelBasis?: number;
    /**
     * XP granted to the killer per member of this pack killed. Defaults to
     * `cost / memberCount`, which is 0 for spawn-only (free) units and scales
     * oddly for very large or very small packs — set it when the kill should
     * simply be worth a fixed amount.
     */
    xpValue?: number;
    /** tiles this unit occupies on the grid (width x depth) */
    footprint: GridExtent;
    /** how many individual mechs stand inside the footprint (width x depth) */
    formation: GridExtent;
    /**
     * Members per row, front row first (e.g. [3, 2]: three riders ahead, two behind in the
     * gaps) — for packs that aren't a full rectangle. Omit: `formation` cols × rows.
     * `formation` still gives the grid the rows are spread over.
     */
    formationRows?: readonly number[];
    /** uniform scale applied to each mech mesh */
    meshScale: number;
    /**
     * GPU-skinned walk playback at a ground speed of 1.0; the clip plays at this × the
     * unit's current speed, so `speed` (and slows) never need a leg retune. Without it
     * the walk plays at its authored rate at full `speed`.
     */
    walkAnimRate?: number;
    /** on wheels: rolls downhill on steep ground instead of contouring along it (BattleSim.stepWheelSlip) */
    wheeled?: boolean;
    /**
     * Feet print the ground where they touch down (the model's `hoofprints` feet) instead
     * of the body-wide wear trail — for huge walkers; any side, horde included.
     */
    hoofprints?: boolean;
    /**
     * Soft sand pad stamped under a structure, as a multiple of its footprint
     * (default 1). Visual only.
     */
    sandPadScale?: number;
    /** structures don't bob and never rotate to face anything (but are valid facing targets) */
    structure?: boolean;
    /**
     * A base building every side starts with, and where it stands: the
     * Stronghold at the back center, the research and command towers per seat
     * (see BASE_ANCHORS). One type per anchor; buildings without it (a wall, a
     * farm house from a level package) only stand where a scenario places them.
     */
    baseAnchor?: 'stronghold' | 'research' | 'command';
    /**
     * board extras (shield, rocket): bought like units but never targeted or
     * damaged by ordinary fire, exempt from the deploy limit and recruiting
     */
    extra?: boolean;
    /**
     * Whether enemies attack it on their own (the nearest-target rule). Omit =
     * true. A wall is not: a seat's mark (Unit.targetBy) makes it one for that
     * seat's units — the horde attacks walls regardless (see the sim's targetFor).
     */
    target?: boolean;
    /**
     * Climbs walls and buildings instead of fighting them (the small spiders; later worms…): it
     * never attacks a structure (no wall, gate, tower, building or Stronghold — its shots, blasts
     * and swings only ever hurt units), walls and buildings are no obstacle to it (it walks up and
     * over them: its feet on their top), and it goes only for units — those posted up there too.
     * Water still stops it. With no unit it can reach it stands; a flyer it walks toward.
     */
    wallCrawler?: boolean;
    /**
     * Never CHOSEN as a target — an enemy walks past looking for something
     * else. Unlike {@link extra} this is only about acquisition: the unit is
     * still in the target hash, so a shot crossing it connects, and splash,
     * blasts and fire all reach it. A Stronghold archer on a keep: you besiege
     * the keep, and he takes what lands near him.
     */
    notAcquired?: boolean;
    /**
     * What this type's destruction does to the rest of the board. Each effect
     * is implemented once in the sim; a type only switches it on, so a custom
     * building gets the behaviour by setting the attribute — never by id.
     */
    onDestroyed?: {
        /**
         * Its side's whole army collapses with it. Only while the match's
         * `strongholdMode` is `'lifeline'` — the attribute says what the
         * building can do, the match decides whether that is in play.
         */
        collapseOwnArmy?: boolean;
        /** The owning seat takes the tower-destruction debuff (window shrinks with level). */
        seatDebuff?: boolean;
    };
    /**
     * Part of a building rather than a pack: cannot be sold, repositioned or
     * refunded, and never counts as field army.
     */
    fixture?: boolean;
    /**
     * Dies — with no killer — when the unit it is mounted on
     * ({@link Unit.hostUnitId}) is destroyed.
     */
    diesWithHost?: boolean;
    /**
     * Units can be posted onto this building's authored `UnitN` pads, one at a
     * time, from its panel — each like a bought pack: the posted type's own
     * `cost`, and one of the round's buys. Posted units get
     * {@link Unit.hostUnitId} = this building.
     */
    /**
     * An aura this type projects onto allies around it. The effect is
     * implemented once in the sim; a type chooses it and sets the numbers.
     * Applied once shortly after battle start and to units that arrive later.
     */
    aura?: {
        /** `golden`: immune to tower/storm debuffs and takes reduced damage */
        effect: 'golden';
        /** tech on this type that switches the aura on; omit = always on */
        requiresTech?: string;
        /** world units around the source */
        radius: number;
        /** seconds the buff lasts on a recipient */
        duration: number;
    };
    /**
     * Panel actions this building offers. `forge` also makes it the side's rune
     * forge: runes are dropped on it, it can be lit, and its chimney smokes.
     */
    abilities?: readonly BuildingAbilityId[];
    garrison?: {
        /** `UnitN` pad numbers on the model, in fill order */
        slots: readonly number[];
        /**
         * Pads per seat: a side's first seat mans the first `perSeat` of
         * `slots`, the next seat the next block, … — each seat fills and pays
         * for its own posts only, so allies never race for one
         */
        perSeat: number;
        /** type posted on each pad (looked up in the match's type registry) */
        unitTypeId: string;
        /**
         * The building is one seat's own (a Vanguard): only that seat mans it,
         * from the first `perSeat` pads. Omit for a side's shared keep.
         */
        ownerOnly?: boolean;
        /**
         * Posted units cover only the arc outward from the building's middle
         * (STRONGHOLD_ARCHER_FOV_DEGREES — the keep's own tower fills the
         * rest). Omit = all round.
         */
        outwardOnly?: boolean;
        /**
         * Every post on one pad (a tower with one spot on its top): post n stands on `UnitN` of
         * `pad`, out by `radius` (in model heights) around it, evenly round — the first at
         * `startDeg` (default 45°). `slots` then number the posts, not pads.
         */
        ring?: { pad: number; radius: number; startDeg?: number };
        /**
         * The parapet round its posts, as a wall's crown: a solid upright cylinder round the
         * building's middle, `radius` out and up to `top` (both × the model's height, growing
         * with its level). A shot that meets it below the top stops in the stone, harmlessly
         * (either side's; the posts on it shoot over it) — so only a posted unit's upper body
         * is open to flat shots, lobs and flyers come in over it. Omit = no parapet.
         */
        crown?: { radius: number; top: number };
        /** what its battlements do for the units posted on it (as a wall's posts, from outside); omit = blasts × 0.2 only */
        cover?: WallCover;
        /**
         * Posts a seat alone on its side may man here, when more than its pads: a unit that takes
         * several posts (postAs, the wall ballista) stands on one pad, so the keep's 13 pads can
         * still hold four ballistas (16). Archers each still need a pad of their own.
         */
        capacity?: number;
        /**
         * Per pad (its slot number): how far a unit taking several posts (the wall ballista) stands
         * off the pad, [x, z] in the model's own units — where its bigger frame fits the masonry.
         */
        bigPostNudge?: Record<string, [number, number]>;
    };
    /**
     * Riders bought onto it (the oliphant's basket): like a wall's posts — each one a
     * purchase at the rider type's price — but they ride along. They stand at `seats`
     * (world units in the carrier's own frame: `fwd` ahead, `side` to its right, `up`
     * above its feet), shoot from there, nobody aims at them, and they fall with it.
     * A carrier with riders stays where it was put (as a wall with posts).
     */
    mount?: {
        /** type posted on each seat (looked up in the match's type registry) */
        unitTypeId: string;
        seats: readonly { fwd: number; side: number; up: number }[];
        /** where a rider taking every seat (postAs: the wall ballista) sits; omit = the seats' middle */
        bigSeat?: { fwd: number; side: number; up: number };
    };
    /**
     * When `false`, players and the AI cannot buy or unlock this type from
     * the shop. Omit or `true` = eligible (still subject to unlock / extras).
     * Horde-only units set this false; a type may be both shop and horde.
     */
    buyable?: boolean;
    /**
     * Can be posted instead of the type `for` (the wall archer): on every post of his — a
     * building's battlements, a tower's top, a carrier's basket, a wall's walkway — bought from
     * the same panel, taking `slots` of those posts (the wall ballista: four archers' room).
     */
    postAs?: { for: string; slots: number };
    /** How many of it a seat may buy each round, on top of every other limit. Omit = no own limit. */
    maxPerRound?: number;
    /**
     * When `true`, a special unit: a normal shop unit, except that the unlock
     * dialog leaves it out, the AI never unlocks or buys it, and Shift+U skips
     * it — until the player presses the cheat Shift+P (single player and multiplayer)
     * ({@link SECRET_UNITS_CHEAT}). Then it is unlockable like any other unit
     * for the rest of the match.
     */
    secret?: boolean;
    /**
     * When `true`, the AI never unlocks or buys it (as a {@link secret} unit), though it is in
     * the shop for every player — the siege units the AI isn't taught to use, say.
     */
    aiNever?: boolean;
    /**
     * When `true`, eligible for The Komtur wave plan / forest roster.
     * Independent of {@link buyable} — set both for dual-use types.
     */
    horde?: boolean;
    /** shield extra: a dome that absorbs enemy projectiles crossing INTO it */
    shield?: { radius: number; height: number };
    /**
     * wall extra: a solid rectangle ground units can't cross — they are pushed
     * out of it and steer around its nearer end. World units from the centre,
     * `halfLength` along x (across the battlefield), `halfDepth` along z.
     * Flyers pass over. Nothing aims at it, but it is solid to shots: one
     * that meets it below its `crown` stops in the stone (either side's).
     */
    wall?: {
        halfLength: number;
        halfDepth: number;
        /**
         * The wall's height at level 1, world units — fixed here rather than
         * measured off the loaded model, so the crown (what stops a shot) and
         * the posts on its walkway (where their archers stand and shoot from)
         * come out the same on every peer, model loaded or not. Keep it equal
         * to the model's height (procedural height × the model's scale).
         */
        height: number;
        /**
         * A gate: its own side's units walk through it (allies and converts
         * too — whoever fights on its side); for the enemy it is a wall. Shots
         * it stops like any wall. Omit = false.
         */
        gate?: boolean;
        /**
         * A button on the wall turns it into this gate type, for `cost` supply —
         * one way, keeping its spot, turn, level and what was paid into it; its
         * posted archers go (no refund). Omit = no button.
         */
        makeGate?: { typeId: string; cost: number };
        /** where shots pass over: the crown, × its height (its level height included); omit = 0.8 */
        crown?: number;
        /** supply per level up, the same for every level (base buildings climb a price ladder instead) */
        upgradeCost?: number;
        /** height added per level above 1, × its level-1 height (omit = the buildings' 10%) */
        heightPerLevel?: number;
        /** supply for the walkway behind it (experiment; omit = 20) */
        walkCost?: number;
        /** the walkway comes with the wall, free — it shows at a glance which side is the back */
        autoWalk?: boolean;
        /**
         * World units the wall stands toward its front (away from its walkway)
         * from its tiles' centre line, so the wall and the walkway behind it
         * fill the tile row together. Model, blocking box and posts all move.
         */
        shift?: number;
        /**
         * World units its walkway adds behind it that ground units can't walk
         * into — movement only: shots still meet just the stone (halfDepth),
         * so the archers posted up there stay hittable. Omit = 0.
         */
        walkBack?: number;
        /**
         * A gate: wooden doors for everyone below `level`; from it on a stone gatehouse (its look:
         * `modelId`) whose portcullis is for everyone but the huge units (UnitType.gateHuge), who
         * wait for the stone to swing open. It has `hpFactor` × the HP (`hp` is the wooden gate's).
         */
        stoneGate?: { level: number; modelId: string; hpFactor: number };
        /**
         * Archers posted on the walkway (experiment), bought from the wall's
         * panel. Their spots are fixed numbers, not read off the mesh, so every
         * peer puts them in the same place: `spacing` world units either side
         * of the middle along the wall, `back` behind its centre line, standing
         * at `top` × the wall's height (its level height included).
         */
        posts?: {
            count: number;
            /** the posted type: bought like a pack (its own cost, one of the round's buys) */
            unitTypeId: string;
            spacing: number;
            back: number;
            /** the walkway's top at level 1, × the wall's level-1 height */
            top: number;
            /** the wall's crown, × its level-1 height */
            crown: number;
            /** how much of the crown's rise per level the walkway follows (as WALL_WALK.rise) */
            rise: number;
            /**
             * What the wall does for whoever stands on its walkway (see WallCover). He stands
             * on stone, so he is a ground target, not a flyer, however high. No melee reaches
             * him from the wall's front: blades walk round to his side.
             */
            cover: WallCover;
        };
    };
    /**
     * Too big for a stone gate's portcullis (UnitType.wall.stoneGate): the whole gate has to swing open for it, slowly
     * (sim: Actor.gateLift) — its own side's it waits for, an enemy's it passes only fully open.
     */
    gateHuge?: boolean;
    /**
     * How tall it stands (wu, the model as drawn at level 1: its procedural height × the model's scale ×
     * meshScale). It walks through water up to half of it (water.ts); deeper, it drowns. Unset: twice
     * its collision radius.
     */
    height?: number;
    /** rocket extra: waits armed, then homes onto the first enemy in range */
    rocket?: { range: number; speed: number; damage: number; splash: number };
    /** flight altitude in world units — air units collide with nothing on the ground */
    flying?: number;
    /**
     * Free-flight layer (bats): {@link flying} is a low cruise ceiling, not a
     * fixed hover band. Altitude climbs/dives toward chase aims and the mesh
     * pitches at the target. Omit = classic flat air layer (crow riders).
     */
    freeFlight?: boolean;
    /** the can-attack matrix: which layers this unit's weapon can hit */
    targets: { ground: boolean; air: boolean };
    /** ground-plane collision circle per mech, in world units — nothing walks through it */
    collisionRadius: number;
    /**
     * Combat SFX presence (volume + hear distance). Independent of
     * {@link collisionRadius} — pack fodder stays `small` even when radius varies.
     * Omit = `medium`.
     */
    soundSize?: 'small' | 'medium' | 'large';
    /**
     * Optional per-talent fine-tunes, keyed by talent id. Omit when defaults
     * are fine. Each entry mirrors that talent's numeric fields — matching
     * numbers are multiplied (e.g. blightburst:
     * `{ onDeath: { acid: { radius: 0.8 } } }`). Missing paths = 1.
     */
    talentMod?: Readonly<Record<string, TalentMod>>;
    /**
     * Multiplier on the low-quality ground blob disc (omit = 1).
     * Does not change gameplay collision — visual only.
     */
    blobShadowScale?: number;
    /**
     * simplified 3D hit volumes for bullets: spheres on the mech's local y
     * axis (rotation-proof), offsets and radii scaled by meshScale at use
     */
    colliders: { y: number; r: number }[];
    /**
     * Optional local Y above feet that projectiles aim at (× meshScale).
     * Hit detection still uses {@link colliders} — this only steers loft.
     */
    aimY?: number;
    /**
     * Multiplier on arrow aim scatter (1 = default archer wobble). Lower = tighter
     * shots. Only applies when {@link projectileStyle} is `arrow` and not homing.
     */
    aimSpread?: number;
    /** ranged mechs fire visible projectiles at this speed (world units/s); melee when absent */
    projectileSpeed?: number;
    /**
     * visual for the flying shot — does not affect sim hit radius.
     * `bolt` = energy bead (default); `arrow` / `largeArrow` = fletched shafts;
     * `stone` = hurled rock (catapult); `orb` = wizard magic orb.
     */
    projectileStyle?: 'bolt' | 'arrow' | 'largeArrow' | 'stone' | 'orb';
    /**
     * Scale vs the style's default projectile mesh (1 = archer/ballista size).
     * Number = uniform. For shafts, `{ length, thickness }` scales Z (flight)
     * vs X/Y (girth) separately — goblins use short but thick arrows.
     */
    projectileScale?: number | { length?: number; thickness?: number };
    /**
     * If set (uniform number scales only), the mesh lerps from
     * {@link projectileScale} → this over the flight path (xz), so a blast
     * shot can start small and end near splash size.
     */
    projectileScaleEnd?: number;
    /**
     * How many projectiles leave the muzzle per attack (Stormcaller volley).
     * Omit / 1 = single shot. Each shot deals full {@link damage} and uses
     * {@link aimSpread} (or a default fan when count > 1).
     */
    projectileCount?: number;
    /**
     * A cannon's blast: a short, strong jet of smoke out of the muzzle along the shot on
     * every launch (render-only; the mortar's soft smoke, thrown forward).
     */
    muzzleBlast?: boolean;
    /**
     * A muzzle flame on every shot: the fire arrows' tip flame, out of the AttackNode along
     * the shot for a moment (render-only). The number is its size (1 = an arrow's tip flame).
     */
    muzzleFlame?: number;
    /**
     * Its splash shots detonate: the meteor's fire flash, a shock ring, a camera kick and a big
     * scorch, plus a burst of flame tongues and a smoke column (render-only).
     */
    impactBlast?: boolean;
    /**
     * spawn height above the unit's altitude (world units). When set, overrides
     * the default collider-mid muzzle for that shot.
     */
    projectileLaunchHeight?: number;
    /**
     * Muzzle height as a fraction of visual mesh height (0..1), above feet.
     * Easier than absolute units — e.g. `0.75` ≈ upper chest / bow. Ignored when
     * {@link projectileLaunchHeight} is set.
     */
    projectileLaunchHeightFrac?: number;
    /**
     * lobbed shot: aims upward and falls under gravity so long-range bolts arc.
     * Without {@link projectileLaunchAngleDeg}, `projectileSpeed` is the fixed
     * horizontal speed (arc height grows with range). With a launch angle set,
     * elevation is fixed and muzzle speed is solved from distance (farther =
     * faster shot, same angle).
     */
    projectileBallistic?: boolean;
    /**
     * Ballistic shooters: the steepest arc they may use when a lower one is
     * blocked — 1 the normal arc only, 2 and 3 steeper lobs (see the sim's
     * line-of-fire check). Omit = all three (an archer lobs over anything).
     */
    projectileMaxLoft?: number;
    /**
     * Ballistic shooters: × the pull on their projectiles. Less pull = a
     * flatter arc for the same flight time (the shot needs less lift to land
     * on target), so speed, timing and lead stay as they are. Omit = 1.
     */
    projectileGravityMult?: number;
    /**
     * Ballistic shooters: lead a flyer on attack runs (UnitType.strafe.runs) along its flight —
     * the curve it is turning, its climb or dive — instead of in a straight line. Omit = straight lead.
     */
    projectileLeadCurve?: boolean;
    /**
     * × this unit's damage against buildings and walls — a siege weapon.
     * Omit = 1.
     */
    buildingDamageMult?: number;
    /**
     * A ram: goes for the enemy's walls and buildings, not for units — first a wall (or a
     * wall-shop tower) its seat marked, then the nearest wall, gate or such tower it can walk to,
     * then buildings. Only when none of these is left does it turn on units.
     */
    siege?: boolean;
    /**
     * A boat: placed only on water and keeps to it (sim: water.ts pushOntoWater) — it stops at the
     * shore, never drowns, and frozen water holds it fast until the ice melts. It floats on the
     * surface (BOAT_KEEL_Y), however deep the water.
     */
    boat?: boolean;
    /**
     * A rolling tower: rolls to the nearest enemy wall (a marked one first; no gates) and stops
     * there for as long as both stand. Its side's small ground units then cross the wall over it.
     */
    bridge?: boolean;
    /**
     * A siege engine that takes packs along (escort.ts): its owner switches a circle round it
     * (Unit.escortStep); the packs of that seat in it follow behind it, at its pace, and cross the
     * wall by it (a tower's bridge) or go through its breach (a ram's).
     */
    escort?: boolean;
    /**
     * Its owner picks how it chooses its target (Unit.aimMode, the setAimMode action), from
     * these — the first is the default: 'default' as everyone, 'siege' walls and buildings in
     * its reach first (a manned wall before a bare one), else as ever.
     */
    aimModes?: AimMode[];
    /**
     * Ballistic launch elevation in degrees (e.g. 40). When set, muzzle speed
     * is derived from range so the lob angle stays constant.
     */
    projectileLaunchAngleDeg?: number;
    /**
     * Ballistic only: stretch the solved parabola in time (same path, longer
     * hang). 1 = normal; 2 = twice as slow. When set ≠ 1, aim is the target's
     * position at fire time (no lead) so movers walk out from under the lob.
     */
    projectileBallisticTimeScale?: number;
    /** homing shots re-aim mid-flight and hit ONLY their victim — a guaranteed hit (shields still block) */
    homing?: boolean;
    /**
     * area damage: a projectile impact hurts EVERY valid target within this
     * range (world units), not just what it hit. Absent = single target.
     */
    splashRadius?: number;
    /**
     * Conversion ray — the Wizard's only attack. Progress fills at effective
     * attack (resolved damage × level × tower attack debuff) per second toward
     * the victim's current HP; at full, allegiance flips for the rest of the
     * battle. Buildings, golden-aura mechs, and ward domes cannot be converted
     * — the ray deals the same continuous HP damage instead. Reach is the
     * unit's normal {@link range}. `recover` is idle seconds after a
     * successful convert. `look` 'holy' (the monk): instead of the lightning bolt a calm golden
     * thread with motes drifting to the victim, and a halo over its head that fills as it turns.
     */
    convertRay?: { recover?: number; look?: 'holy' };
    /**
     * Lightning (the wizard): every attackInterval a short volley of bolts strikes up to `targets`
     * foes in reach at once — its target first, then the nearest others it can see — each for the
     * unit's damage. Instant, no projectile. Talents add bolts, let them jump on, or turn them into
     * a drain of the target's current HP ({@link TechDef.lightning}).
     */
    lightning?: { targets: number };
    /**
     * Continuous damage beam that ramps exponentially while locked on one
     * target (Melting Point / Arcane Prism Cannon). Reach uses the unit's
     * normal {@link range}. Starting DPS is the unit's resolved {@link damage}
     * (talents included). At lock time t:
     * `min(maxDps, damage × 2^(t / doubleEvery))`, then the normal hit-damage
     * stack (level, tower debuff, vs-layer). Lock resets when the beam breaks
     * (death, out of range, ward block). Optional `muzzleLocal` is rest-local
     * (before meshScale) when the GLB has no AttackNode — typically the barrel
     * mouth on a static siege mesh.
     */
    /**
     * Seconds a unit stays rooted after each shot: no walking, and the crowd can't shove it (others
     * give way instead) — it may still turn to aim. Firing again before it runs out renews it, so a
     * unit that keeps firing never moves; set it to the fire clip's length for one that kneels to
     * shoot (the Rifleman), so it only walks on once it is up again.
     */
    fireRoot?: number;
    /**
     * A vehicle (the Teutonic tank): its turret aims on its own at {@link turretTurnRate} while the
     * hull steers at {@link UnitType.turnRate}, and it never stops — it heads for the nearest enemy
     * (or its rally point) at full speed, rolls over and past it and comes round again like a bull,
     * and turns back in the same arc at the board's edge. It fires only when the turret points at
     * its target. Enemies it drives over are crushed: small ones die, big ones take a hit per pass.
     */
    vehicle?: {
        /** turret yaw rate (rad/s) — fast, the hull is slow */
        turretTurnRate: number;
        /** the turret must point within this of the target to fire (degrees, default 8) */
        fireConeDeg?: number;
        /** enemies with a collisionRadius up to this die under the tracks (default 1.2) */
        crushRadius?: number;
        /** what a bigger enemy takes when driven over, once per pass (default 250) */
        crushDamage?: number;
        /** seconds before the same big enemy can be hit again (default 1.5) */
        crushEvery?: number;
        /**
         * What a building or wall in its crush zone takes — its own side's too — once per
         * crushEvery (× its buildingDamageMult, like its shells). Default 0 = none.
         */
        crushBuildingDamage?: number;
        /** walls and gates take crushBuildingDamage × this (default 1) — a ram goes through stone */
        crushWallMult?: number;
        /** closer than this (× its radius) to its goal, it holds its heading and rolls through (default 2.5) */
        passRadii?: number;
        /**
         * The crush zone: a strip across the hull's front (world units from the unit's centre) —
         * `reach` to the front edge, `depth` back from it, `halfWidth` each side. Whatever stands
         * there is crushed, friend or foe; without it, anything it overlaps (enemies only).
         */
        crushFront?: { reach: number; depth: number; halfWidth: number };
        /**
         * The hull against walls and buildings (world units from the unit's centre): circles of
         * radius `halfWidth` along its axis, from `halfLength` behind to `halfLength` ahead —
         * instead of the one collisionRadius circle, which let a long hull's nose into a wall.
         */
        hull?: { halfLength: number; halfWidth: number };
    };
    rampBeam?: {
        doubleEvery: number;
        maxDps?: number;
        splashRadius?: number;
        muzzleLocal?: { x: number; y: number; z: number };
        /**
         * Half-angle (degrees) of the horizontal fire cone around facing.
         * Pitch is free; targets outside this yaw wedge cannot be locked or
         * damaged — the unit must turn (via {@link turnRate}) first. Omit = 20°.
         */
        fireYawHalfDeg?: number;
    };
    /**
     * A flamethrower (the Brazen Bull): no shots — it braces for `braceSec`, then pours flame
     * onto its target for as long as a foe is in reach ({@link attackInterval} is not used).
     * The head aims on its own, as a turret (ModelSpec.turret), up to `headArcDeg` either side
     * of the facing, while the body turns after the target at its own {@link turnRate}. The
     * flame runs from the snout down onto the target's spot and splashes there (flameShape —
     * the same shape the render draws); every step it pours, each enemy on the ground it
     * touches takes {@link damage} per second (and a fire talent's burn); buildings and walls
     * take {@link buildingDamageMult} of it. Hills, buildings and walls block it like a
     * beam (from the snout's height: over a low wall it reaches), wards too. A ground-fire talent (a tech `fire.ground`) sets the landing spot alight.
     */
    flame?: {
        /** how wide the flame is where it comes down: half-width = tan(this) × the distance out */
        halfAngleDeg: number;
        /** how far the head turns either side of the facing, degrees */
        headArcDeg: number;
        /** how fast the head swings onto a target (rad/s) — the flame sweeps along with it */
        headTurnRate: number;
        /** seconds from a foe coming into reach to the first flame (the fire clip's hitAt) */
        braceSec: number;
    };
    /**
     * What a {@link flame} pours, by the pack's runes (the dragon): keyed by rune id, the last
     * socketed rune that has an entry decides. None of them (or no rune): plain heat — damage
     * only. `fire` burns and lights the ground; `frost` freezes, frosts the ground and freezes
     * water; `acid` corrodes and leaves acid on the ground. Replaces the fire / frost talents.
     */
    breath?: Record<
        string,
        {
            fire?: FireProfile;
            frost?: { freeze: number; chill: number; speedMult?: number; ground?: { radius: number; seconds: number } };
            /** `groundSeconds`: its acid on the ground dries up after this long (else it lies till the round is over) */
            acid?: { corrodeSeconds: number; groundRadius?: number; groundSeconds?: number };
            /** a shot's hex (the Hexing talent's / the storm's: talents off + slow) — the catapult's Wind rune */
            /** `splashMult`: a breath's hex strikes wider — its flame's splash × this (the dragon's lightning) */
            hex?: { duration: number; speedMult?: number; splashMult?: number };
        }
    >;
    /**
     * {@link freeFlight}: it cruises at its {@link flying} height and only dives at a foe once it
     * is this close (xz). Omit = it sinks toward the foe all the way (the low bats).
     */
    diveReach?: number;
    /**
     * Strafing flight (the dragon): it never stops — it flies on along its facing at full speed,
     * turning at {@link turnRate}, over its target and past it; once over it (or with the target
     * inside its turning circle) it flies straight on until it is `extend` × its turning radius
     * away, then comes round for the next pass. Its {@link flame} pours while the target is ahead.
     */
    strafe?: {
        extend?: number;
        /**
         * Attack runs, like a fighter plane (all heights world units above the ground, rates per
         * second): it circles up at `cruiseAlt`; from at least `runIn` off a target it turns onto
         * it and, lined up, dives — down to `diveAlt` at `diveRate`, `diveSpeed` × its speed — and
         * breathes only then, straight ahead; `pastBy` beyond the target it pulls up (`climbRate`,
         * `climbSpeed` ×) and flies on `outSeconds` with no target before it hunts again.
         * Omit = the old strafe at its fixed flying height.
         */
        runs?: {
            cruiseAlt: number;
            diveAlt: number;
            runIn: number;
            diveRate: number;
            climbRate: number;
            diveSpeed: number;
            climbSpeed: number;
            pastBy: number;
            outSeconds: number;
            /** × its turnRate while on a run: small corrections only */
            runTurn: number;
            /** × its turnRate hunting up high: it banks hard to come round */
            huntTurn: number;
            /** on a run, this near its target (world units) it stops steering: straight on, breathing its strip */
            straightFor: number;
            /** past its target it flies on, breathing, while foes still lie ahead in its lane (this wide each side) — at most `maxRun` s a run */
            laneHalf: number;
            maxRun: number;
            /** on a run it starts breathing this far (world units) before its reach: the flame lands short and its strip runs in */
            leadIn?: number;
        };
    };
    /**
     * Ground wear strength when walking/standing (1 ≈ typical infantry).
     * Omit = derive from cost + bulk via {@link sandStampWeight}.
     */
    sandWeight?: number;
    /**
     * Ground stain / death particles. Omit = ash if structure, else blood.
     */
    deathWear?: DeathWear;
    /** Ash-death scorch on the wear mask. Omit = global big/small defaults. */
    deathAshScorch?: { radius: number; strength: number };
    /**
     * Hit/death gore tint (hex). Omit = default red. Ignored when wear is
     * ash/none (structures, siege, etc.).
     */
    bloodColor?: number;
    /**
     * Multiplier on flesh hit/death blood particles and ground stamps
     * (1 = normal infantry). Small chaff (bats) use ~0.25–0.4.
     */
    bloodScale?: number;
    /**
     * Burn / ground-fire inflicted by this unit's hits (projectiles, splash, rockets, melee).
     * Ground fire stamps the shared hazard layer; burn DoT uses refresh + strongest DPS.
     */
    fire?: FireProfile;
    /**
     * Melee disk: each swing hits every enemy in this XZ radius (no projectile).
     * Combined with {@link range} as the engagement distance.
     */
    cleave?: { radius: number };
    /**
     * When false, cleave swings skip the ground scorch stamp (still deal damage).
     * Omit/true = stamp like a stomp crater.
     */
    cleaveScar?: boolean;
    /**
     * Its kills are pressed flat from above (the hammer pancake, without the
     * tumble) — the ogre's club. Only grounded, non-structure victims clearly
     * smaller than the killer; anything else dies as usual.
     */
    crushOnKill?: boolean;
    /**
     * Its kills fly (the hammerer's spin): a grounded, non-structure victim clearly smaller than
     * the killer is thrown along the blow, `distance` far and `height` high at the top of the arc
     * (world units), tumbling, before it lands. Render-only. `alongHeading`: thrown the way the
     * killer faces (the oliphant's charge and tusks) rather than straight off the blow.
     */
    /** `style` 'bolt' (a ballista's bolt): slammed back flat — a hard jerk, no somersault, tipped over backward at once */
    flingKills?: { distance: number; height: number; alongHeading?: boolean; style?: 'bolt' };
    /**
     * Shot down, it crashes onto what lies below (the dragon): where it comes down (its own speed
     * carried on, the killing shot's knock) everything on the ground within `radius` — both sides,
     * buildings and walls too (× its buildingDamageMult) — takes `damage` when it hits.
     * A ground unit (the oliphant) falls over instead: `fall.at` seconds after it dies (when its
     * death clip lays it down), `fall.left` world units to its left (its clip rolls it that way;
     * negative: to its right), the circle there takes it.
     */
    crashDamage?: { damage: number; radius: number; fall?: { at: number; left: number } };
    /**
     * Its corpse sinks this share of its height into the ground (render only): a big body (the
     * dragon, the oliphant) doesn't stand over the field once it lies there. One that fell from the
     * air lands sunk; one felled on the ground settles in after its fall. Omit = 0.
     */
    corpseSink?: number;
    /**
     * Its kills are carried off (the whelps): a grounded, non-structure victim clearly smaller than
     * the killer hangs under it for `seconds` as it climbs away, then is thrown `distance` along its
     * heading, `height` over the arc (world units). Render-only.
     */
    carryKills?: { seconds: number; distance: number; height: number };
    /**
     * Now and then a kill is impaled (the oliphant's tusks): a grounded, non-structure victim no
     * bigger than `maxRadius` that died right in front of it (its centre ahead of the killer's circle,
     * within `side` of its line) is taken up on the tusks with chance `chance` — one at a time —
     * rides there `seconds`, then is shaken off `distance` ahead, `height` over the arc.
     * The tip is ModelSpec.goreBone's. Render-only.
     */
    impaleKills?: { chance: number; seconds: number; distance: number; height: number; maxRadius: number; side: number };
    /**
     * Hits hard only with momentum (the knight's charge): it gathers momentum while it moves at
     * `minSpeedFrac` of its speed or more (full after `buildTime` seconds), and loses it at other
     * times (from full, gone after `decayTime`; more than full fades as fast in proportion — see
     * {@link TechDef.charge}). A strike deals its damage × between `standMult` (no
     * momentum: standing to fight) and 1 (full gallop). Hits don't spend it: a rider who strikes
     * on the move and rides on keeps it.
     */
    charge?: { standMult: number; buildTime?: number; decayTime?: number; minSpeedFrac?: number };
    /**
     * Rides small enemies down (the knight's horse, the oliphant's feet): while it moves at
     * `minSpeedFrac` of its speed or more, ground enemies no bigger than `maxRadius`
     * (collisionRadius) in the strip before its chest die under it, flattened — own units and
     * anything bigger are left alone. Each one costs it `slowPerVictim` of its speed, won back
     * over `recover` seconds, so it ploughs a few deep into a crowd and then stalls and fights.
     * The strip, in world units from its centre: out to `reach` ahead, `depth` back from there,
     * `halfWidth` each side (defaults from its collisionRadius).
     * With `pressOn` it never stops to fight the small ones: brought to a halt, it walks on into
     * them while it strikes, and is back at speed.
     */
    trample?: {
        maxRadius: number;
        minSpeedFrac?: number;
        slowPerVictim?: number;
        recover?: number;
        pressOn?: boolean;
        reach?: number;
        depth?: number;
        halfWidth?: number;
    };
    /**
     * When false, splash projectile explosions skip the ground scorch stamp.
     * Omit/true = stamp like other blasts.
     */
    splashScar?: boolean;
    /**
     * Each blast this unit's shots (or, for a rocket, the unit itself) cause digs a small crater
     * in the board's height grid: `radius` is a fraction of the blast's own radius, `depth` in
     * world units. Craters add up and stay for the match (down to a shallow floor), so keep
     * both small.
     */
    impactCrater?: { depth: number; radius: number };
    /**
     * Heavy cleave slam (0–1+): camera shake on every hit (see explosion.shake); a ground
     * unit also shows the blow at its target with a dust shockwave out to the cleave radius.
     */
    cleaveShake?: number;
    /** how hard burn DoT hits this type (omit = 1; 0 = immune). Air is skipped regardless. */
    burn?: BurnAffinity;
    /**
     * Its weaknesses (> 1) and resistances (< 1) against the four elements (omit = 1): × the damage
     * of every hit that carries the element (a flame or breath of it, a shot with its rune, fire
     * talents' shots) — and for acid / ice / hex × how long its corrosion / freeze and chill / hex
     * lasts, for acid × its pools too. Burning and standing fire stay `burn` (wood burns hard). Shown
     * in the details (elementTakenLabel).
     */
    elementTaken?: { fire?: number; acid?: number; frost?: number; hex?: number };
    /**
     * On projectile/splash hit: apply the corroded (acid) debuff to non-horde
     * victims for this many seconds (refreshes).
     */
    corrodeOnHit?: { seconds: number };
    /**
     * Tech ids always owned by this type (even horde / seat −1). Used for
     * innate battle abilities like Schwarze Spinne's brood production.
     */
    innateTechs?: string[];
    /**
     * Talents (`data/talents/<id>.jsonc`) a player may pick for this type, in
     * auto-pick order: without a loadout the first {@link talentSlots} are taken.
     */
    talents?: string[];
    /** how many talents a player may pick for this type (default 4) */
    talentSlots?: number;
    /** how many runes a pack of this type can carry (default 2) */
    itemSlots?: number;
    /**
     * Spoken VO casting (authoring / future gen). Runtime still plays shipped
     * cues; `externalIds` + `prompt` are for Voice Design / TTS tools.
     */
    voice?: EntityVoice;
    /** immune to poison-cloud spells (default: affected) */
    poisonImmune?: boolean;
    /** combat stats, per individual mech */
    hp: number;
    damage: number;
    range: number;
    /**
     * Minimum engagement range (dead zone). A ranged unit cannot fire at an
     * enemy closer than this; it prefers targets it can still hit and backs
     * away when everything left is too close. Omit / 0 = no dead zone.
     */
    minRange?: number;
    /**
     * This unit's attacks ignore {@link Actor.shieldHp} and hit HP directly.
     * Melee contact always pierces (structural) — set this for a RANGED attack
     * that should also bypass shields. DoT (burn / acid / poison) always
     * bypasses, since it never routes through applyDamage.
     */
    piercesShield?: boolean;
    /** seconds between shots */
    attackInterval: number;
    /**
     * Seconds after the attack starts (cooldown bump / fire anim) before the
     * hit lands (melee) or the projectile leaves (ranged). Omit / 0 = immediate.
     * Same field for both — the ogre's smash, the hammerer's spin, the catapult's arm.
     */
    meleeHitDelay?: number;
    /**
     * Ranged with a {@link meleeHitDelay} windup: once started the shot goes even if its focus
     * dies meanwhile (at where it fell) — the catapult's arm is already up. Default: it is held.
     */
    shotCommits?: boolean;
    /**
     * Shots let go while turning drift sideways in the air: × the muzzle's swing speed, as a
     * sideways pull per second (the catapult flinging its stone round). Omit = none.
     */
    turnFling?: number;
    /**
     * Where its shot bursts, what it leaves on the ground — fire, frost, acid — splashes on along
     * the shot (the pitch splash's shape: narrow at the impact, wide further on, a pinched tail)
     * instead of lying in a disc round it. The catapult's stone.
     */
    groundSplash?: boolean;
    /**
     * Melee only: start the swing this many world units before true
     * contact range (extra surface gap). The unit keeps closing during the
     * windup — reads as a charge / attack slide instead of plant-then-swing.
     */
    meleeLunge?: number;
    /**
     * Melee only: after hitting a ground target, back off until this many
     * world units of surface gap remain, then dive again. Flyers use this for
     * hit-and-run (Wasp-like); air-vs-air stays in contact. Omit / 0 = cling.
     */
    meleeRetreat?: number;
    /**
     * Melee only: how close this unit presses while swinging, as a fraction of
     * its reach (range + both radii). Omit / 1 = plant where contact is made
     * and swing from there, which is how every melee unit behaved before the
     * ogre. Below 1 the unit keeps closing while it fights — and, if it has a
     * {@link meleeHitDelay}, slides through the windup so a big smash reads as
     * a charge rather than a stop-then-swing. 0.85 = press in to 85% of reach.
     *
     * Per-unit on purpose: a heavy breaker wants the slide, a line of dwarves
     * does not, and the next melee unit may want its own number.
     */
    meleePress?: number;
    speed: number;
    /**
     * Procedural walk lean *height* for non-skinned ground units (omit = 1).
     * Scales bob / roll / forward lean. Speed (stun, oil, debuffs) still
     * multiplies via displacement. Pair with {@link walkCadence} for step rate.
     */
    walkLean?: number;
    /**
     * Procedural walk *step rate* for non-skinned ground units (omit = 1).
     * Scales gait frequency only — not lean amplitude. See {@link walkLean}.
     */
    walkCadence?: number;
    /**
     * A GPU-skinned model whose walk clip stands still (the ballista: its frame rolls, nothing in it
     * moves): it rocks side to side and bobs as it travels like the non-skinned ones (walkLean, walkCadence), without their forward lean.
     */
    walkWobble?: boolean;
    /**
     * Max yaw change while turning (rad/s). Every mobile type sets its own —
     * small infantry high, siege / bosses low. Structures omit (never turn).
     */
    turnRate?: number;
    /**
     * How locomotion couples to facing while {@link turnRate} applies:
     * - `track` (default) — move along the seek direction; facing eases toward it
     * - `pivot` — stand until roughly aligned, then walk (big spiders, ballista)
     * - `cruise` — keep moving along current facing while yaw eases (flyers)
     * - `drive` — a cart: turn on the spot until (all but) facing the way, then roll straight
     *   ahead along the facing only (the catapult)
     */
    turnMove?: 'track' | 'pivot' | 'cruise' | 'drive';
    /**
     * Ranged, standing: shoots only while facing its target within this many degrees (the
     * reload waits, loaded), and then straight ahead along its facing, as far as the target is.
     * Omit = shoots whichever way it faces.
     */
    fireConeDeg?: number;
    /**
     * Named procedural mesh builder ({@link PROCEDURAL_MODELS}): ONE mech's
     * meshes around the origin, facing -z. Used for the provisional height
     * probe, previews, and wherever no GLB is loaded. A name, not a function,
     * so a type definition stays plain data.
     */
    proceduralModel: ProceduralModelId;
    /**
     * Scatters each member off its grid slot by up to this fraction of the
     * slot spacing (0 = the usual tight rectangle). Deterministic — a pure
     * hash of the member's grid index, so every client renders/simulates the
     * identical scatter. Used by horde packs so a wave reads as a mob instead
     * of a drilled formation; regular buildable packs leave this unset.
     */
    formationSpread?: number;
    /**
     * Id to use for 3D model / InstancedMesh-pool lookups (unitModels.ts,
     * unitAnimated.ts, UnitInstanceRenderer) instead of this type's own `id`.
     * Id to look up in unitModels MODEL_SPECS / instance pools instead of
     * this type's own `id`. Lets a variant (e.g. HORDE_ZOMBIE → `horde`)
     * point at a dedicated GLB. Defaults to `id`.
     */
    modelId?: string;
}

/**
 * Deterministic 0..1 pseudo-random from an integer key — pure bitwise
 * integer ops (no floats/trig), so it's bit-identical on every client.
 * Used for {@link UnitType.formationSpread}, which offsets member spawn
 * positions and therefore must stay network-safe.
 */
function hash01(n: number): number {
    let h = (n ^ 0x9e3779b9) >>> 0;
    h = Math.imul(h ^ (h >>> 16), 0x45d9f3b) >>> 0;
    h = Math.imul(h ^ (h >>> 16), 0x45d9f3b) >>> 0;
    h = (h ^ (h >>> 16)) >>> 0;
    return h / 4294967296;
}


/** Shared materials per team so all units batch nicely. */
const materialCache = new Map<string, MeshStandardMaterial>();

function material(key: string, make: () => MeshStandardMaterial): MeshStandardMaterial {
    let m = materialCache.get(key);
    if (!m) {
        m = make();
        materialCache.set(key, m);
    }
    return m;
}

function hullMaterial(): MeshStandardMaterial {
    return material('hull', () => new MeshStandardMaterial({ color: THEME.hull, roughness: 0.65, metalness: 0.3 }));
}

function darkMaterial(): MeshStandardMaterial {
    return material('dark', () => new MeshStandardMaterial({ color: THEME.dark, roughness: 0.85, metalness: 0.2 }));
}

function lightMaterial(): MeshStandardMaterial {
    return material('light', () => new MeshStandardMaterial({ color: THEME.light, roughness: 0.5, metalness: 0.12 }));
}

function accentMaterial(_team: BattleTeam): MeshStandardMaterial {
    // neutral accent — ownership is HP-bar / panel; mesh tint is by level
    return material('accent-neutral', () => {
        return new MeshStandardMaterial({
            color: THEME.hull,
            emissive: THEME.hull,
            emissiveIntensity: THEME.accentEmissive * 0.35,
            roughness: 0.4,
        });
    });
}

type PartKind = 'hull' | 'dark' | 'light' | 'accent' | 'wood' | 'iron';

/** Small helper handed to unit builders: adds primitives with shadows enabled. */
class PartFactory {
    constructor(
        private readonly group: Group,
        private readonly team: BattleTeam,
        /** icon/thumbnail renders skip oversized parts like the shield dome */
        readonly preview = false,
    ) {}

    private add(mesh: Mesh): Mesh {
        mesh.castShadow = true;
        this.group.add(mesh);
        return mesh;
    }

    box(w: number, h: number, d: number, x: number, y: number, z: number, kind: PartKind = 'hull'): Mesh {
        const mesh = new Mesh(new BoxGeometry(w, h, d), this.pick(kind));
        mesh.position.set(x, y, z);
        return this.add(mesh);
    }

    cylinder(rTop: number, rBottom: number, h: number, x: number, y: number, z: number, kind: PartKind = 'hull'): Mesh {
        const mesh = new Mesh(new CylinderGeometry(rTop, rBottom, h, 12), this.pick(kind));
        mesh.position.set(x, y, z);
        return this.add(mesh);
    }

    sphere(r: number, x: number, y: number, z: number, kind: PartKind = 'hull'): Mesh {
        const mesh = new Mesh(new SphereGeometry(r, 12, 10), this.pick(kind));
        mesh.position.set(x, y, z);
        return this.add(mesh);
    }

    /** translucent arcane ward dome (shield extra) — casts no shadow */
    dome(r: number, heightScale: number): Mesh {
        const mesh = createWardDomeMesh(r, heightScale, this.team);
        this.group.add(mesh);
        return mesh;
    }

    private pick(kind: PartKind): MeshStandardMaterial {
        if (kind === 'wood') return material('wood', () => new MeshStandardMaterial({ color: 0x7a5230, roughness: 0.9, metalness: 0 }));
        if (kind === 'iron') return material('iron', () => new MeshStandardMaterial({ color: 0x4b4d52, roughness: 0.55, metalness: 0.5 }));
        if (kind === 'accent') return accentMaterial(this.team);
        if (kind === 'light') return lightMaterial();
        return kind === 'dark' ? darkMaterial() : hullMaterial();
    }
}

function buildDwarf(parts: PartFactory): void {
    // one small fighter of the pack
    parts.sphere(0.42, 0, 0.35, 0, 'hull');
    parts.sphere(0.16, 0, 0.62, -0.25, 'accent');
    parts.box(1.0, 0.12, 0.5, 0, 0.12, 0, 'dark'); // leg plate
}

function buildGoblin(parts: PartFactory): void {
    // Fang-like ranged chaff — procedural fallback if GLB missing
    parts.sphere(0.38, 0, 0.32, 0, 'hull');
    parts.sphere(0.15, 0, 0.55, -0.22, 'accent');
    parts.box(0.7, 0.12, 0.35, 0, 0.55, -0.45, 'dark'); // crude bow
}

function buildHammerer(parts: PartFactory): void {
    // Arclight-like splash clearer — procedural fallback if GLB missing
    for (const side of [-1, 1]) {
        parts.cylinder(0.12, 0.16, 0.85, side * 0.28, 0.42, 0.05, 'dark');
    }
    parts.box(1.05, 0.85, 0.8, 0, 1.15, 0, 'hull'); // breastplate
    parts.sphere(0.28, 0, 1.75, -0.08, 'accent'); // kettle helm
    const gun = parts.cylinder(0.14, 0.18, 1.35, 0, 1.2, -0.75, 'dark');
    gun.rotation.x = Math.PI / 2;
    parts.box(0.35, 0.35, 0.28, 0, 1.2, -1.45, 'accent'); // muzzle
}

function buildOgre(parts: PartFactory): void {
    // Rhino-like breakthrough melee — procedural fallback if GLB missing
    for (const side of [-1, 1]) {
        parts.cylinder(0.14, 0.18, 0.95, side * 0.32, 0.48, 0.05, 'dark');
    }
    parts.box(1.2, 1.1, 0.9, 0, 1.35, 0, 'hull');
    parts.sphere(0.35, 0, 2.05, -0.05, 'accent');
    parts.box(0.35, 0.35, 1.4, 0.55, 1.4, -0.55, 'dark'); // cleaver
}

function buildArcher(parts: PartFactory): void {
    for (const side of [-1, 1]) {
        parts.cylinder(0.09, 0.13, 1.0, side * 0.5, 0.5, 0.15, 'dark'); // legs
    }
    parts.box(0.9, 0.7, 0.7, 0, 1.15, 0, 'hull'); // torso
    parts.sphere(0.24, 0, 1.6, -0.15, 'accent'); // hooded head
    const barrel = parts.cylinder(0.07, 0.07, 1.9, 0, 1.25, -1.0, 'dark');
    barrel.rotation.x = Math.PI / 2; // aim down -z
    parts.box(0.18, 0.18, 0.3, 0, 1.25, -1.95, 'accent'); // bow tip
}

function buildWizard(parts: PartFactory): void {
    for (const side of [-1, 1]) {
        parts.cylinder(0.1, 0.14, 1.05, side * 0.28, 0.52, 0.08, 'dark'); // legs
    }
    parts.box(0.85, 1.0, 0.7, 0, 1.35, 0, 'hull'); // robe torso
    parts.sphere(0.28, 0, 2.05, -0.05, 'accent'); // hooded head
    parts.cylinder(0.05, 0.05, 2.4, 0.55, 1.4, -0.15, 'dark'); // staff
    parts.sphere(0.2, 0.55, 2.7, -0.15, 'accent'); // staff orb
}

function buildBallista(parts: PartFactory): void {
    for (const side of [-1, 1]) {
        parts.box(0.6, 0.55, 2.6, side * 1.35, 0.35, 0, 'dark'); // wheels
    }
    parts.box(2.2, 0.7, 2.4, 0, 0.75, 0, 'hull'); // chassis
    parts.cylinder(0.85, 0.95, 0.45, 0, 1.3, 0.1, 'dark'); // turntable
    parts.cylinder(0.6, 0.7, 0.5, 0, 1.65, 0.1, 'hull'); // cradle
    const cannon = parts.cylinder(0.13, 0.13, 2.2, 0, 1.65, -1.1, 'dark');
    cannon.rotation.x = Math.PI / 2;
    parts.box(0.32, 0.32, 0.4, 0, 1.65, -2.15, 'accent'); // bolt tip
    parts.box(2.0, 0.18, 0.2, 0, 0.55, 1.25, 'accent'); // rear brace
}

/** a battering ram: four wheels, a pitched roof on posts, the iron-headed beam below it (no GLB yet) */
function buildRam(parts: PartFactory): void {
    for (const side of [-1, 1]) {
        for (const z of [-1.2, 1.2]) {
            const wheel = parts.cylinder(0.5, 0.5, 0.22, side * 1.05, 0.5, z, 'wood');
            wheel.rotation.z = Math.PI / 2;
            parts.box(0.14, 1.5, 0.14, side * 0.8, 1.3, z, 'wood');
        }
        parts.box(0.2, 0.22, 3.4, side * 0.8, 0.62, 0, 'wood'); // frame
        const roof = parts.box(1.35, 0.12, 3.7, side * 0.5, 2.3, 0, 'wood');
        roof.rotation.z = -side * 0.75;
    }
    parts.box(0.16, 0.16, 3.8, 0, 2.78, 0, 'iron'); // ridge
    const beam = parts.cylinder(0.28, 0.28, 4.2, 0, 1.25, -0.4, 'wood');
    beam.rotation.x = Math.PI / 2;
    const head = parts.cylinder(0.4, 0.34, 0.6, 0, 1.25, -2.6, 'iron');
    head.rotation.x = Math.PI / 2;
}

/**
 * A rowing boat with an archer aboard (the fallback; the GLB: models/boat.jsonc): a flat timber hull, pointed at the bow (−z),
 * a short mast with a sail in the team's colour. The keel is at y 0 — it floats with about half a
 * metre under the water (water.ts BOAT_KEEL_Y).
 */
function buildBoat(parts: PartFactory): void {
    parts.box(1.3, 0.3, 3.2, 0, 0.15, 0.1, 'wood'); // bottom
    for (const side of [-1, 1]) {
        const plank = parts.box(0.14, 0.62, 3.3, side * 0.72, 0.5, 0.1, 'wood'); // sides
        plank.rotation.z = side * 0.12;
        parts.box(0.18, 0.1, 3.3, side * 0.78, 0.84, 0.1, 'dark'); // gunwale
        // the bow's two sides, meeting in a point
        const bow = parts.box(0.14, 0.62, 1.25, side * 0.36, 0.55, -1.95, 'wood');
        bow.rotation.y = -side * 0.55;
    }
    parts.box(1.5, 0.66, 0.14, 0, 0.52, 1.78, 'wood'); // stern
    parts.box(0.16, 0.9, 0.16, 0, 0.75, -2.4, 'dark'); // stem post
    parts.box(1.3, 0.08, 0.35, 0, 0.62, 0.95, 'wood'); // thwart
    parts.cylinder(0.07, 0.08, 3.0, 0, 1.8, -0.55, 'wood'); // mast
    parts.box(0.06, 0.06, 1.7, 0, 2.85, -0.55, 'wood').rotation.y = Math.PI / 2; // yard
    parts.box(1.6, 1.5, 0.05, 0, 2.05, -0.5, 'accent'); // sail
    // the archer, standing aft
    parts.box(0.6, 0.65, 0.5, 0, 1.0, 0.95, 'hull'); // torso
    parts.sphere(0.2, 0, 1.5, 0.9, 'accent'); // hooded head
    const bow = parts.cylinder(0.05, 0.05, 1.3, 0.35, 1.15, 0.45, 'dark');
    bow.rotation.x = Math.PI / 2; // aim down −z
}

/** a rolling siege tower: wheels, a tall timber box, its top open toward the wall (no GLB yet) */
function buildSiegeTower(parts: PartFactory): void {
    for (const side of [-1, 1]) {
        for (const z of [-0.8, 0.8]) {
            const wheel = parts.cylinder(0.4, 0.4, 0.2, side * 1.1, 0.4, z, 'wood');
            wheel.rotation.z = Math.PI / 2;
        }
    }
    parts.box(2, 2.9, 2, 0, 1.85, 0, 'wood');
    for (const y of [0.6, 1.9, 3.2]) parts.box(2.15, 0.14, 2.15, 0, y, 0, 'iron');
    for (const side of [-1, 1]) parts.box(0.15, 0.8, 2, side * 0.95, 3.6, 0, 'wood'); // parapet, front and back open
}

function buildCrowRider(parts: PartFactory): void {
    parts.sphere(0.5, 0, 0, 0, 'light'); // body
    parts.box(0.3, 0.2, 0.9, 0, 0.05, -0.5, 'light'); // beak boom
    parts.sphere(0.16, 0, 0.1, -0.85, 'accent'); // beak tip
    const rotor = parts.cylinder(0.7, 0.7, 0.06, 0, 0.5, 0, 'light'); // wing disc
    rotor.scale.y = 0.6;
    parts.box(0.12, 0.35, 0.12, 0, 0.35, 0, 'light'); // rider mast
    parts.box(0.9, 0.1, 0.25, 0, -0.25, 0.15, 'accent'); // belly strip
}

function buildBat(parts: PartFactory): void {
    parts.sphere(0.35, 0, 0.05, 0, 'dark'); // body
    parts.sphere(0.18, 0, 0.12, -0.35, 'dark'); // head
    const wings = parts.box(1.6, 0.06, 0.55, 0, 0.15, 0.05, 'dark');
    wings.scale.y = 0.5;
    parts.box(0.08, 0.25, 0.35, 0, -0.05, 0.25, 'dark'); // legs
}

function buildMortar(parts: PartFactory): void {
    parts.box(1.4, 0.35, 1.6, 0, 0.25, 0, 'dark'); // base plate
    parts.cylinder(0.55, 0.7, 0.45, 0, 0.55, 0.1, 'hull'); // turntable
    const tube = parts.cylinder(0.28, 0.34, 2.1, 0, 1.35, -0.35, 'hull');
    tube.rotation.x = -0.55; // lofted barrel
    parts.sphere(0.22, 0, 0.95, 0.55, 'accent'); // breech
}

function buildShield(parts: PartFactory): void {
    parts.cylinder(1.0, 1.3, 0.5, 0, 0.25, 0, 'dark'); // emitter base
    parts.cylinder(0.35, 0.5, 1.6, 0, 1.3, 0, 'hull'); // pylon
    parts.sphere(0.55, 0, 2.4, 0, 'accent'); // projector orb
    if (!parts.preview) parts.dome(SHIELD_RADIUS, SHIELD_HEIGHT / SHIELD_RADIUS);
}

function buildRocket(parts: PartFactory): void {
    // a small missile hovering far above the air layer, lying level with its
    // nose toward -z — the facing rule points it straight at the enemy
    const lieFlat = (mesh: Mesh) => (mesh.rotation.x = -Math.PI / 2);
    lieFlat(parts.cylinder(0.28, 0.36, 2.4, 0, 0, 0.2, 'light')); // body
    lieFlat(parts.cylinder(0.02, 0.28, 0.9, 0, 0, -1.45, 'accent')); // warhead tip
    lieFlat(parts.cylinder(0.24, 0.16, 0.5, 0, 0, 1.65, 'accent')); // exhaust glow
    parts.box(1.5, 0.08, 0.7, 0, 0, 1.2, 'hull'); // horizontal tail fins
    parts.box(0.08, 1.5, 0.7, 0, 0, 1.2, 'hull'); // vertical tail fins
}

function buildTower(parts: PartFactory): void {
    parts.cylinder(1.5, 1.8, 0.8, 0, 0.4, 0, 'dark'); // base
    parts.box(1.6, 2.2, 1.6, 0, 1.9, 0, 'hull'); // core
    parts.cylinder(0.9, 1.1, 0.7, 0, 3.35, 0, 'dark'); // cap
    parts.sphere(0.55, 0, 4.0, 0, 'accent'); // beacon
    parts.cylinder(0.06, 0.06, 2.0, 0.9, 4.0, 0.9, 'dark'); // antenna
}

/**
 * Procedural mesh builders by name. Type definitions refer to these by
 * {@link UnitType.proceduralModel}, so the definitions themselves hold no code.
 */
const PROCEDURAL_MODELS: Record<ProceduralModelId, (parts: PartFactory) => void> = {
    dwarf: buildDwarf,
    goblin: buildGoblin,
    hammerer: buildHammerer,
    ogre: buildOgre,
    archer: buildArcher,
    wizard: buildWizard,
    ballista: buildBallista,
    ram: buildRam,
    boat: buildBoat,
    siegeTower: buildSiegeTower,
    crowRider: buildCrowRider,
    bat: buildBat,
    mortar: buildMortar,
    shield: buildShield,
    rocket: buildRocket,
    tower: buildTower,
};

/** Names of the procedural mesh builders ({@link PROCEDURAL_MODELS} must cover exactly these). */
export type ProceduralModelId =
    | 'dwarf'
    | 'goblin'
    | 'hammerer'
    | 'ogre'
    | 'archer'
    | 'wizard'
    | 'ballista'
    | 'ram'
    | 'boat'
    | 'siegeTower'
    | 'crowRider'
    | 'bat'
    | 'mortar'
    | 'shield'
    | 'rocket'
    | 'tower';

/** Is `id` a known procedural model? (for validating loaded definitions) */
export function isProceduralModelId(id: string): id is ProceduralModelId {
    return Object.prototype.hasOwnProperty.call(PROCEDURAL_MODELS, id);
}

/** Build ONE mech of `type` with its named procedural builder. */
function buildProcedural(type: UnitType, parts: PartFactory): void {
    PROCEDURAL_MODELS[type.proceduralModel](parts);
}

/**
 * The base game's unit and building definitions, from `assets/data/**.jsonc`
 * (see src/game/content/basePack.ts). Code that runs inside a match asks the
 * match's own registry (`Game.types`) instead, so a level's definitions can
 * differ; `BASE_TYPES` is for everything outside a match — menus, the
 * homepage, icons, model preload, the player's loadout profile.
 */
export const BASE_TYPES = new TypeRegistry(BASE_PACK);
// rune tooltips name the units that take an element from them
setElementCarriers(BASE_TYPES.roster.filter((t) => t.breath).map((t) => t.id));

{
    const bad = [...BASE_TYPES.all()].filter((t) => !isProceduralModelId(t.proceduralModel));
    if (bad.length > 0) {
        throw new Error(
            `[units] unknown proceduralModel: ${bad.map((t) => `${t.id} → "${t.proceduralModel}"`).join(', ')}`,
        );
    }
}


/**
 * World position of one of a keep's authored standing spots.
 *
 * Deliberately the BAKED path only — never the live `getObjectByName` lookup
 * the commander's decoration uses. This feeds where a Stronghold archer stands
 * and therefore what he can shoot, so it has to come out identical on every
 * peer from the action log alone, with no reference to view state.
 */
export function strongholdArcherSlotWorld(
    keep: Unit,
    slot: number,
    /** posts the unit takes (postSize): one taking a whole ring stands in its middle */
    size = 1,
): { x: number; y: number; z: number } | null {
    const ring = keep.type.garrison?.ring;
    // a bought tower wears another type's model (modelId): its pads are that model's
    const model = keep.type.modelId ?? keep.type.id;
    const pad = getUnitSlotLocal(model, ring ? ring.pad : slot);
    if (!pad) return null;
    let local = pad;
    // a big post (postAs) nudged on its pad where the model wants it (garrison.bigPostNudge)
    const nudge = size > 1 ? keep.type.garrison?.bigPostNudge?.[String(slot)] : undefined;
    if (nudge) local = { x: local.x + nudge[0], y: local.y, z: local.z + nudge[1] };
    if (ring && size < keep.type.garrison!.slots.length) {
        const posts = keep.type.garrison!.slots;
        const i = posts.indexOf(slot);
        const a = ((ring.startDeg ?? 45) * Math.PI) / 180 + ((i < 0 ? 0 : i) * 2 * Math.PI) / Math.max(1, posts.length);
        const r = ring.radius * getUnitVisualHeight(model);
        local = { x: pad.x + r * detCos(a), y: pad.y, z: pad.z + r * detSin(a) };
    }
    const footY = worldHeightAt(keep.world.x, keep.world.z) + GROUND_UNIT_Y;
    return attackNodeWorld(
        local,
        keep.world.x,
        footY,
        keep.world.z,
        keep.facing,
        keep.visualMeshScale(),
    );
}

/**
 * A wall's yaw on top of its board-keyed facing: a quarter turn per step of
 * (rotated, flipped) — 0, 90°, 180°, 270° for (no, no), (yes, no), (no, yes), (yes, yes).
 */
export function wallTurnYaw(rotated: boolean, flipped: boolean): number {
    return (rotated ? Math.PI / 2 : 0) + (flipped ? Math.PI : 0);
}

/** where a wall's middle stands from its tiles' centre line: `shift` toward its front (facing looks down −sin, −cos) */
export function wallShiftOffset(facing: number, shift: number): { x: number; z: number } {
    return { x: -detSin(facing) * shift, z: -detCos(facing) * shift };
}

/** whether `seat`'s units attack this unit: its mark for that seat, else its type's default */
export function targetedBy(unit: Unit, seat: number): boolean {
    return unit.targetBy[seat] ?? unit.type.target ?? true;
}

/** whether a seat may mark this type as a target (setTargetMark): the wall, the tower bought with it */
export function isMarkable(type: UnitType): boolean {
    return !!type.wall || (!!type.extra && !!type.garrison);
}

/** a mark: `seat` sees it otherwise than the type's default */
export function isTargetMarked(unit: Unit, seat: number): boolean {
    const v = unit.targetBy[seat];
    return v !== undefined && v !== (unit.type.target ?? true);
}

/** a wall's next quarter turn (the rotate button walks all four) */
export function nextWallTurn(rotated: boolean, flipped: boolean): { rotated: boolean; flipped: boolean } {
    const step = ((rotated ? 1 : 0) + (flipped ? 2 : 0) + 1) % 4;
    return { rotated: step % 2 === 1, flipped: step >= 2 };
}

/** see the wall type's `posts.cover` */
/**
 * What battlements do for a unit posted behind them: blasts reach him at `splash` × their damage;
 * a straight hit (arrow, bolt, beam) from the front — or from outside a building — at `shot` ×,
 * unless it comes in steeper than `steep` degrees from above, or from a flyer: over the crown.
 */
export interface WallCover {
    splash: number;
    shot: number;
    steep: number;
}

/**
 * Posted on a building or a wall ({@link Unit.hostUnitId}) — or a type that
 * always is: pinned there, not part of the field army, and gone with it.
 */
export function isFixture(unit: Unit): boolean {
    return !!unit.type.fixture || unit.hostUnitId !== null;
}

/**
 * Where archer post `slot` (0…count−1) on a wall's walkway stands, or null
 * without a walkway / posts. Deterministic: board-keyed facing through
 * detSin/detCos, the ground under the wall's centre line, fixed fractions.
 */
export function wallPostWorld(wall: Unit, slot: number): { x: number; y: number; z: number } | null {
    const posts = wall.type.wall?.posts;
    if (!posts || !wall.wallWalk || slot < 0 || slot >= posts.count) return null;
    // across the posts evenly: two posts stand at ±spacing
    const along = posts.count === 1 ? 0 : (slot / (posts.count - 1) * 2 - 1) * posts.spacing;
    // along its (shifted, see wallShiftOffset) centre line
    const off = wallShiftOffset(wall.facing, wall.type.wall?.shift ?? 0);
    const lineX = wall.world.x + off.x + (wall.rotated ? 0 : along);
    const lineZ = wall.world.z + off.z + (wall.rotated ? along : 0);
    // away from the enemy: the facing looks at it down (−sin, −cos)
    const backX = detSin(wall.facing);
    const backZ = detCos(wall.facing);
    // the walkway keeps its gap below the crown as the wall grows (see setWallWalkLevel)
    const height = wall.type.wall!.height * wall.type.meshScale;
    const top = posts.top + posts.crown * posts.rise * (wall.wallLevelScale() - 1);
    return {
        x: lineX + backX * posts.back,
        y: worldHeightAt(lineX, lineZ) + top * height,
        z: lineZ + backZ * posts.back,
    };
}

/**
 * Where rider `slot` of a carrier (UnitType.mount) stands, at `facing` (sim yaw, rest forward −Z)
 * with its feet at `feetY`. Deterministic (detSin/detCos). Null when it has no such seat.
 */
export function mountSeatAt(
    type: UnitType,
    slot: number,
    x: number,
    z: number,
    feetY: number,
    facing: number,
    /** seats the rider takes (postAs): one filling the basket sits in its middle */
    size = 1,
): { x: number; y: number; z: number } | null {
    const seats = type.mount?.seats;
    let seat = seats?.[slot];
    if (!seat || !seats) return null;
    if (size >= seats.length) {
        const n = seats.length;
        seat = type.mount!.bigSeat ?? {
            fwd: seats.reduce((s, q) => s + q.fwd, 0) / n,
            side: seats.reduce((s, q) => s + q.side, 0) / n,
            up: seats.reduce((s, q) => s + q.up, 0) / n,
        };
    }
    const fx = -detSin(facing);
    const fz = -detCos(facing);
    // its right: forward turned a quarter clockwise seen from above
    const rx = -fz;
    const rz = fx;
    return { x: x + fx * seat.fwd + rx * seat.side, y: feetY + seat.up, z: z + fz * seat.fwd + rz * seat.side };
}

/**
 * A Stronghold archer's field of fire, in degrees. He covers this much centred on
 * outward, and the rest — pointing back into his own keep — is dead. Written in
 * degrees because that is how it gets tuned; the half-angle below is what the
 * sim and the marker actually use.
 */
export const STRONGHOLD_ARCHER_FOV_DEGREES = 240;
export const STRONGHOLD_ARCHER_FOV_HALF = (STRONGHOLD_ARCHER_FOV_DEGREES * Math.PI) / 360;


/** Ward Stone dome size — read from its type so the definition is the only copy. */
const WARD_DOME = BASE_TYPES.roster.find((t) => t.shield)!.shield!;
export const SHIELD_RADIUS = WARD_DOME.radius;
export const SHIELD_HEIGHT = WARD_DOME.height;


/** Mechs in a pack — used for default hpWithdraw derivation. */
export function formationHeadcount(type: UnitType): number {
    return packHeadcount(type);
}

/**
 * Where a pack's members stand, around its centre (world units, unturned by facing): the
 * rectangle of `formation`, or the rows of `formationRows` with the first row toward the
 * enemy (`frontZ`: the z direction the pack faces). `key` seeds the member's scatter.
 */
export function formationSlots(
    type: UnitType,
    rotated: boolean,
    frontZ: 1 | -1,
): { x: number; z: number; key: number }[] {
    const slots: { x: number; z: number; key: number }[] = [];
    const rows = type.formationRows;
    if (!rows || rows.length === 0) {
        const footprint = rotated ? swapExtent(type.footprint) : type.footprint;
        const formation = rotated ? swapExtent(type.formation) : type.formation;
        const spacingX = (footprint.cols * CELL) / formation.cols;
        const spacingZ = (footprint.rows * CELL) / formation.rows;
        for (let i = 0; i < formation.cols; i++) {
            for (let j = 0; j < formation.rows; j++) {
                slots.push({
                    x: (i - (formation.cols - 1) / 2) * spacingX,
                    z: (j - (formation.rows - 1) / 2) * spacingZ,
                    key: i * 131 + j * 7919,
                });
            }
        }
        return slots;
    }
    // laid out unturned (rows across x, front toward frontZ), then turned by swapping the axes
    const spacingX = (type.footprint.cols * CELL) / type.formation.cols;
    const spacingZ = (type.footprint.rows * CELL) / rows.length;
    rows.forEach((count, r) => {
        const z = frontZ * ((rows.length - 1) / 2 - r) * spacingZ;
        for (let i = 0; i < count; i++) {
            const x = (i - (count - 1) / 2) * spacingX;
            slots.push(rotated ? { x: z, z: x, key: i * 131 + r * 7919 } : { x, z, key: i * 131 + r * 7919 });
        }
    });
    return slots;
}

/**
 * The one man of a pack type that stands on a post (a wall's walkway, a keep's battlement, a basket):
 * the same type — same id, stats and upgrades — with a formation of one. Its HP withdraw stays a
 * pack member's. Cached, so a type stays the same object across posts.
 */
const postSolos = new WeakMap<UnitType, UnitType>();
export function postSoloType(type: UnitType): UnitType {
    if (formationHeadcount(type) === 1) return type;
    let solo = postSolos.get(type);
    if (!solo) {
        solo = { ...type, formation: { cols: 1, rows: 1 }, hpWithdraw: hpWithdrawOf(type) };
        postSolos.set(type, solo);
    }
    return solo;
}

/**
 * Per-mech HP withdrawn at battle end. Explicit `hpWithdraw` on the type wins;
 * otherwise {@link UnitType.cost} / formation headcount — always the type's
 * base cost, never what was paid to buy or level the pack (a level-2 archer
 * still withdraws 100). Wave tier is derived from this ({@link hpDrawWaveTier}).
 */
export function hpWithdrawOf(type: UnitType): number {
    if (type.hpWithdraw !== undefined) return type.hpWithdraw;
    return type.cost / formationHeadcount(type);
}

export type HpDrawWaveTier = 'low' | 'medium' | 'high';

/** Particle wave from withdraw amount: low < 100, medium < 300, high otherwise. */
export function hpDrawWaveTier(withdraw: number): HpDrawWaveTier {
    if (withdraw < 100) return 'low';
    if (withdraw < 300) return 'medium';
    return 'high';
}

/**
 * The lean of a destroyed building's rubble (render-only). Tweak live:
 * - angle: the biggest lean (radians)
 * - minShare: the smallest lean, as a share of `angle` (each building rolls between)
 * - maxRise: world units an end may rise at most (keeps long walls flat)
 * - sinkShare: how much of the raised side's lift the pile sinks back
 */
export const RUBBLE_TILT = {
    angle: 0.045,
    minShare: 0.3,
    maxRise: 0.15,
    sinkShare: 0.85,
} as const;

/** how much of its rise per level a wooden gate's doors also gain in thickness (level 4: 2.1 × as high, 1.9 × as thick) */
const GATE_DOOR_THICKEN = 0.8;

/**
 * A placed unit: one or more real 3D mech meshes standing in formation
 * across the unit's footprint. `cell` is the top-left anchor tile and
 * `world` the center of the footprint rectangle.
 */
export class Unit {
    /** stable per-match id, assigned at spawn — actions reference units by this */
    id = 0;
    /** the commander (seat) this pack belongs to; 0-based index into the roster */
    seat = 0;
    readonly view = new Group();
    /**
     * false while the owner is still in a build phase: opponents can't see the
     * unit yet, and it is ignored when other units pick a facing target.
     */
    revealed = true;
    /**
     * Absolute world Y this pack is pinned to, instead of standing on the
     * terrain under it — a Stronghold archer up on his keep's battlement. Set
     * once when the pack is created and never animated: he does not bob, climb
     * or walk, so every consumer can treat it as a constant.
     */
    /**
     * Spawned straight into the world with no grid cell — {@link Unit.cell} is
     * a {0,0} placeholder and must never be used to position anything.
     */
    gridless = false;
    pinnedY: number | null = null;
    /**
     * Outward direction this pack may shoot along, as `detAtan2(dx, dz)` of the
     * vector from the building's middle to its slot. A Stronghold archer covers
     * {@link STRONGHOLD_ARCHER_FOV_HALF} to either side of it; the wedge behind him is
     * his own keep, and he does not fire arrows through it.
     */
    fovYaw: number | null = null;
    /**
     * Which authored `UnitN` spot on its side's keep this pack occupies. The
     * anchor is re-derived from that keep every frame rather than kept: a keep
     * GROWS 5% per level, so a position baked when the archer was bought
     * leaves him buried in the masonry the moment the keep is upgraded.
     */
    strongholdArcherSlot: number | null = null;
    /**
     * The unit this one is mounted on (a battlement archer's keep), by id.
     * Set when it is placed from the log, so every peer agrees; read by
     * {@link UnitType.diesWithHost} and by re-seating.
     */
    hostUnitId: number | null = null;
    /** towers: down for the rest of the CURRENT battle — no longer a target, debuffs its owner's side */
    destroyed = false;
    /**
     * Flattened by its own keep's collapse rather than destroyed by an enemy.
     * Down all the same, but it owes its side no debuff on any path.
     */
    razed = false;
    /** board extras: used up this battle (shield broken, rocket fired) — removed at the round reset */
    consumed = false;
    /** the pack's equipped items (up to that type's itemSlotLimit) — permanent once its deployment ended */
    readonly items: string[] = [];
    /**
     * Parallel to {@link items}: round each rune was applied. Removable only
     * while `itemAppliedRound[i] === current deploy round` (drag-off / removeItem).
     */
    readonly itemAppliedRound: number[] = [];
    /** flank spawn already happened once for this pack */
    flankSpawnDone = false;
    /** battle-only summon (spawn spell): removed when the battle ends */
    summoned = false;
    /** horde forest-ring spawn: outside the playable board, walking straight
     *  toward center — no combat AI, no hashing, not a target, no footprint.
     *  Cleared (one-way) the moment it crosses into the board's AABB, at
     *  which point it becomes a completely normal combat actor. See
     *  BattleSim's per-tick handling in sim.ts. */
    marchIn = false;
    /** seconds after the opening freeze until a summon materializes */
    summonDelay = 0;
    /**
     * Production-tech child ({@link TechDef.produce}): stays dormant in the
     * sim until the parent releases it. `productionParentId` is the parent's
     * unit id; `productionTechId` which produce tech lane spawned it.
     */
    productionHeld = false;
    productionParentId: number | null = null;
    productionTechId: string | null = null;
    /** lifetime EFFECTIVE damage dealt (capped at each victim's remaining hp) */
    damageDealt = 0;
    /** lifetime individual mechs killed (a wiped 24-dwarf pack counts 24) */
    kills = 0;
    /** lifetime HP lost (shields and overkill don't count) */
    damageTaken = 0;
    /**
     * lifetime damage taken as the hits came in, uncapped: a 1500 bolt on a
     * 50-HP dwarf counts 1500 — but each hit once for the pack, however many
     * of its models its splash reached
     */
    damageTakenRaw = 0;
    /** round this unit was deployed in — only units from the current round may be moved */
    deployedRound = 0;
    /**
     * One of the board's own base buildings, standing at its anchor (spawned by
     * the match, not bought): never repositioned — its spot is the board's, and
     * scenarios store only whether it stands. A bought one of the same type isn't.
     */
    baseAnchored = false;
    /** veterancy, persists across rounds: kills grant XP, levels multiply hp & damage */
    level = 1;
    /**
     * Shared building (see `buildingUpgradeFor`): upgrades bought per seat.
     * Its level is its starting level plus their sum.
     */
    readonly upgradesBySeat: number[] = [];
    /**
     * Supply spent on this pack's levels / this building's upgrades after its
     * price — level-ups, a recruit level's premium, building upgrades. Selling
     * refunds it along with the price. Kept by the actions (and their undo),
     * so a replayed log rebuilds it.
     */
    upgradePaid = 0;
    /**
     * A wall joined straight on at its first / last end tile: the height scale
     * the two meet at there (null = a free end). Its sections slope to it
     * near that end, so walls of different levels grow together. Set by WallJoins.
     */
    private wallEndHeights: [WallMeetHeight | null, WallMeetHeight | null] = [null, null];
    /** a preview still being drawn: shown shorter by `by` world units at that end (wallTip.ts) */
    wallCut: { end: 0 | 1; by: number } | null = null;
    /** experiment: this wall has the walkway behind it (bought; see wallWalk.ts) */
    wallWalk = false;
    /** this Stronghold has its moat (moat.ts): the round it was dug in; null = none */
    moatRound: number | null = null;
    /**
     * Per seat: whether that seat's units attack it — a mark (setTargetMark)
     * set against the type's default (`type.target`). Unset = the default.
     * See {@link targetedBy}.
     */
    targetBy: (boolean | undefined)[] = [];
    /** a siege engine's escort circle (UnitType.escort): 0 = off, else a step of ESCORT_RADII (setEscort) */
    escortStep = 0;
    /** how it chooses its target (UnitType.aimModes; setAimMode) */
    aimMode: AimMode = 'default';
    /**
     * A wall turned the other way round: its back — the walkway, its archer —
     * on the side it would face otherwise. With `rotated`, its four quarter
     * turns (see nextWallTurn).
     */
    flipped = false;
    /**
     * Base building growth per level above 1: 5% (a 2v2 Stronghold — both
     * seats' upgrades summed, up to level 9 — is set to the same at spawn, so
     * it stays on its hill). Feeds the archer pads, so it must be log-derived:
     * set at spawn only.
     */
    levelGrowth = 0.05;
    xp = 0;
    /** last level used for mesh tint (avoids re-applying every fog frame) */
    private lookDisplayLevel = -1;
    /** rotation around y the unit currently faces (0 = toward -z / the enemy edge) */
    facing: number;
    /** individual mechs; `home` is each one's formation slot (local offset from the unit center) */
    readonly members: { mesh: Group; phase: number; home: Vector3 }[] = [];
    /** 0 on the ground in deployment, animates to 1 at full combat altitude */
    flightLift = 0;
    /**
     * Flight altitude from Sky Lift (or other `flight` talents). `null` = use {@link UnitType.flying}.
     * Refresh via the match when those techs change.
     */
    techFlying: number | null = null;
    inDeployment = true;
    /** Pack origin xz — tracks movement for crow-rider wing flap during deployment. */
    private wingLastOx = 0;
    private wingLastOz = 0;

    constructor(
        readonly type: UnitType,
        /** top-left anchor tile of the footprint */
        public cell: Cell,
        readonly team: BattleTeam,
        readonly world: Vector3,
        /** placement rotated 90°: footprint and formation use swapped cols/rows */
        public rotated = false,
        /**
         * Member scatter multiplier (Loose Rank etc.). Omit = {@link UnitType.formationSpread}.
         */
        formationSpread?: number,
    ) {
        // Fire Bolt hovers at combat altitude from the moment it's placed —
        // unlike crow riders, it never hugs the ground during deployment
        if (type.rocket && type.flying) this.flightLift = 1;
        const footprint = rotated ? swapExtent(type.footprint) : type.footprint;
        const formation = rotated ? swapExtent(type.formation) : type.formation;
        const spacingX = (footprint.cols * CELL) / formation.cols;
        const spacingZ = (footprint.rows * CELL) / formation.rows;
        const spread = formationSpread ?? type.formationSpread ?? 0;
        // which model/instance-pool asset to use — defaults to the type's own
        // id, but a horde-only variant (e.g. HORDE_ZOMBIE) can point this at a
        // dedicated GLB via modelId (see UnitType.modelId)
        const modelKey = type.modelId ?? type.id;
        // (faces −z on the near half, +z on the far one — as the default facing below)
        for (const slot of formationSlots(type, rotated, world.z >= 0 ? -1 : 1)) {
            {
                const mesh = new Group();
                // rigged/animated FBX first, then static GLB (instanced when
                // possible), else procedural primitives. Models are
                // pre-normalized to the procedural LOCAL size, so meshScale
                // below (and wreck/reset scaling) is uniform.
                const animated = hasAnimatedModel(modelKey)
                    ? cloneAnimatedModel(modelKey, team, type.speed)
                    : null;
                if (animated) {
                    mesh.userData.animated = true;
                    mesh.add(animated);
                } else if (
                    !type.structure &&
                    UnitInstanceRenderer.canInstance(modelKey) &&
                    getUnitInstanceRenderer()
                ) {
                    // empty proxy — UnitInstanceRenderer draws the shared mesh
                    // (structures stay as clones: one each, often quantized/heavy)
                    getUnitInstanceRenderer()!.register(mesh, modelKey, team);
                } else {
                    const model = hasUnitModel(modelKey) ? cloneUnitModel(modelKey, team) : null;
                    if (model) {
                        mesh.add(model);
                        // GLB replaces the stone mesh, not the energy dome — attach
                        // it in local units so meshScale still yields world radius
                        if (type.shield) {
                            const inv = 1 / type.meshScale;
                            new PartFactory(mesh, team).dome(
                                type.shield.radius * inv,
                                type.shield.height / type.shield.radius,
                            );
                        }
                    } else {
                        buildProcedural(type, new PartFactory(mesh, team));
                    }
                }
                mesh.scale.setScalar(type.meshScale);
                let ox = slot.x;
                let oz = slot.z;
                if (spread > 0) {
                    const key = slot.key;
                    ox += (hash01(key + 1) - 0.5) * spacingX * spread;
                    oz += (hash01(key + 104729) - 0.5) * spacingZ * spread;
                }
                mesh.position.set(ox, 0, oz);
                this.view.add(mesh);
                this.members.push({ mesh, phase: Math.random() * Math.PI * 2, home: new Vector3(ox, 0, oz) });
            }
        }
        // Default facing until a target is known: straight at the opposing
        // edge — structures too (a castle's gate looks at the enemy), they
        // just never turn again afterwards.
        //
        // Keyed on the BOARD, never on `team`. 'player'/'enemy' are per-client
        // labels — every client calls its own side 'player' — so keying on
        // them gave one unit opposite yaws on two clients. Facing is in the
        // state hash, and structures never turn, so that mirrored value rode
        // into every battle-start comparison for the whole match: a desync a
        // resync could not repair, because both peers just rebuilt it. It also
        // drew the far side's castles facing backwards. Yaw 0 looks down −z.
        this.facing = (world.z >= 0 ? 0 : Math.PI) + (type.wall ? wallTurnYaw(rotated, this.flipped) : 0);
        for (const m of this.members) m.mesh.rotation.y = this.facing;
        this.shiftWallMembers();
        this.view.position.copy(this.world);
        this.seatMembers();
        this.applyLevelLook(this.level);
        // a wall that comes with its walkway (it shows which side is the back)
        if (type.wall?.autoWalk) this.setWallWalk(true);
        this.wingLastOx = this.view.position.x;
        this.wingLastOz = this.view.position.z;
    }

    /** Effective combat flight altitude (tech override or type default). */
    flightCeiling(): number {
        if (this.techFlying !== null) return this.techFlying;
        return this.type.flying ?? 0;
    }

    /** where a member standing at (x, z) has its feet in deployment: the ground + memberBaseY — a boat on the water */
    seatYAt(x: number, z: number): number {
        const y = worldHeightAt(x, z) + this.memberBaseY();
        return this.type.boat ? Math.max(y, BOAT_KEEL_Y) : y;
    }

    /** current hover base for idle bob (deployment keeps flyers near the ground) */
    memberBaseY(): number {
        const flying = this.flightCeiling();
        if (!flying) return GROUND_UNIT_Y;
        // rockets use absolute combat altitude (see seatMembers) — this is
        // only consulted for crow-rider-style flyers
        if (this.type.rocket) return flying;
        return DEPLOY_AIR_Y + (flying - DEPLOY_AIR_Y) * this.flightLift;
    }

    /**
     * Stick every member to the terrain at the pack origin:
     * `y = groundSupportAt + memberBaseY()` (flyers = ground + altitude).
     * Rockets sit at absolute combat altitude so they match battle sim / launch.
     * Defaults to the current view xz so drag previews follow the hills.
     */
    seatMembers(originX = this.view.position.x, originZ = this.view.position.z): void {
        const rocketAlt = this.type.rocket ? this.flightCeiling() : undefined;
        for (const m of this.members) {
            if (m.mesh.userData.dead) continue;
            if (this.pinnedY != null) {
                // absolute, like the rocket below — the battlement he stands on
                // is not the ground beneath him
                m.mesh.position.y = this.pinnedY;
                continue;
            }
            if (rocketAlt != null) {
                m.mesh.position.y = rocketAlt;
                continue;
            }
            // worldHeightAt (board + outer world) rather than the board-only
            // groundSupportAt — horde packs spawn/stand outside the board
            // during deployment and need to sit on the outer relief too
            m.mesh.position.y = this.seatYAt(originX + m.home.x, originZ + m.home.z);
        }
        if (this.type.wall) this.drapeWallMembers(originX, originZ);
    }

    /** a wall's towers onto the ground under each, its sections along it (see wallDrape) */
    private drapeWallMembers(originX = this.view.position.x, originZ = this.view.position.z): void {
        // the end tiles' centres: the first tile is the lowest column (−x) or,
        // turned, the lowest row (+z — rows count down the board)
        const half = ((this.type.footprint.cols - 1) / 2) * CELL;
        const own = this.visualHeightScale();
        const ownWalk = walkTopScale(this.wallLevelScale());
        const ends = [0, 1].flatMap((i): WallMeet[] => {
            if (this.wallCut) {
                // (the walkway stops at the towers)
                const out = (i === 0 ? -1 : 1) * (this.rotated ? -1 : 1);
                const at = out * (half - (this.wallCut.end === i ? this.wallCut.by : 0));
                return [{ x: originX + (this.rotated ? 0 : at), z: originZ + (this.rotated ? at : 0), k: 1, kWalk: 1, walkStop: 0.95, out: out as 1 | -1 }];
            }
            const h = this.wallEndHeights[i];
            if (h == null || own <= 0) return [];
            const sign = i === 0 ? -1 : 1;
            const k = h.wall / own;
            const kWalk = h.walk / ownWalk;
            return [
                this.rotated
                    ? { x: originX, z: originZ - sign * half, k, kWalk, corner: h.corner, walkStop: h.walkStop, thin: h.thin }
                    : { x: originX + sign * half, z: originZ, k, kWalk, corner: h.corner, walkStop: h.walkStop, thin: h.thin },
            ];
        });
        // a built wall runs straight between its ends and its archers' posts, which stand at the
        // ground's height there (wallPostWorld)
        const posts = this.type.wall?.posts;
        const knots = [-half, half];
        if (posts && posts.count > 1) {
            for (let i = 0; i < posts.count; i++) knots.push((i / (posts.count - 1) * 2 - 1) * posts.spacing);
        } else if (posts) knots.push(0);
        knots.sort((a, b) => a - b);
        for (const m of this.members) {
            if (m.mesh.userData.dead) continue;
            const lay = () => drapeWall(m.mesh, originX, originZ, this.rotated, m.mesh.position.y, ends, knots);
            if (this.stoneGateShown) withGateShut(m.mesh, lay);
            else lay();
            getWallBatches()?.track(m.mesh);
        }
    }

    /** build / tear down the walkway behind this wall (the buildWallWalk action and its undo) */
    setWallWalk(on: boolean): void {
        this.wallWalk = on;
        // away from the enemy: the facing looks at it down (−sin, −cos)
        const backX = Math.sin(this.facing);
        const backZ = Math.cos(this.facing);
        for (const m of this.members) {
            setWallWalkMeshes(m.mesh, on, backX, backZ);
            setWallWalkLevel(m.mesh, this.wallLevelScale());
        }
        this.drapeWallMembers();
    }

    /** a wall's height as a multiple of its level-1 height */
    wallLevelScale(level = this.level): number {
        return this.visualHeightScale(level) / this.type.meshScale;
    }

    /** where this wall meets its straight neighbours, and how high (see wallEndHeights) */
    setWallEndHeights(heights: [WallMeetHeight | null, WallMeetHeight | null]): void {
        const same = (a: WallMeetHeight | null, b: WallMeetHeight | null) =>
            a === b || (!!a && !!b && a.wall === b.wall && a.walk === b.walk && a.corner === b.corner && a.walkStop === b.walkStop && a.thin === b.thin);
        if (same(heights[0], this.wallEndHeights[0]) && same(heights[1], this.wallEndHeights[1])) return;
        this.wallEndHeights = heights;
        this.drapeWallMembers();
    }

    setDeployment(deploy: boolean): void {
        this.inDeployment = deploy;
        if (deploy) {
            // ladders and bridges of the battle before
            for (const c of this.view.children.filter((o) => o.name === CROSSING_MESH)) this.view.remove(c);
            showCarriedLadder(this.view, null);
            // rockets stay armed at altitude; other flyers drop to ground-hug
            this.flightLift = this.type.rocket ? 1 : 0;
        }
    }

    /** ramps flyers up (battle) or down (deployment) — ~0.6s full climb */
    tickFlight(dtSeconds: number): void {
        if (!this.flightCeiling()) return;
        // Fire Bolt never climbs/descends with the flock — always combat height
        if (this.type.rocket) {
            this.flightLift = 1;
            return;
        }
        const target = this.inDeployment ? 0 : 1;
        const rate = 1.6;
        if (this.flightLift < target) this.flightLift = Math.min(1, this.flightLift + dtSeconds * rate);
        else if (this.flightLift > target) this.flightLift = Math.max(0, this.flightLift - dtSeconds * rate);
    }

    /** Repositions the whole pack (build phase only — occupancy is the caller's job). */
    moveTo(cell: Cell, world: Vector3): void {
        this.cell = cell;
        this.world.copy(world);
        this.view.position.copy(world);
        // structures get no per-frame update, so this is their main chance;
        // everyone (including flyers) reseats on the new relief
        this.seatMembers(world.x, world.z);
    }

    /** Re-arranges the formation for the new orientation, in place. */
    setRotated(rotated: boolean): void {
        this.rotated = rotated;
        let k = 0;
        for (const slot of formationSlots(this.type, rotated, this.world.z >= 0 ? -1 : 1)) {
            const m = this.members[k++];
            if (!m) break;
            m.home.set(slot.x, 0, slot.z);
            m.mesh.position.copy(m.home);
        }
        // buildings never turn — but a wall lies along its footprint, so a
        // turned wall turns its model with it (board-keyed like the default facing)
        if (this.type.wall) {
            this.facing = (this.world.z >= 0 ? 0 : Math.PI) + wallTurnYaw(rotated, this.flipped);
            for (const m of this.members) m.mesh.rotation.y = this.facing;
            this.shiftWallMembers();
        }
        this.seatMembers();
    }

    /**
     * A wall stands `wall.shift` toward its front (see UnitType.wall.shift):
     * its member's home moves there, so the model and — through the member's
     * home — the sim's blocking box move together. Deterministic (detSin/detCos
     * of a board-keyed quarter-turn facing): the box is gameplay.
     */
    private shiftWallMembers(): void {
        const shift = this.type.wall?.shift ?? 0;
        if (!shift) return;
        const off = wallShiftOffset(this.facing, shift);
        for (const m of this.members) {
            m.home.set(off.x, 0, off.z);
            m.mesh.position.x = off.x;
            m.mesh.position.z = off.z;
        }
    }

    /** a wall's quarter turn: along x or z (`rotated`), and which side its back is on (`flipped`) */
    setWallTurn(rotated: boolean, flipped: boolean): void {
        this.flipped = flipped;
        this.setRotated(rotated);
    }

    /**
     * Collapses the meshes into rubble until the next round reset.
     * The settle leans a little in a random direction (RUBBLE_TILT, render-only).
     * `crush` = Hammer of the Gods pancake (super-flat).
     */
    markDestroyed(knock?: { x: number; z: number }, opts?: { crush?: boolean }): void {
        this.destroyed = true;
        const instances = getUnitInstanceRenderer();
        if (opts?.crush) {
            for (let i = 0; i < this.members.length; i++) {
                const m = this.members[i]!;
                m.mesh.userData.dead = true;
                setCrowWingRateOnProxy(m.mesh, 0);
                const wx = this.world.x + m.mesh.position.x;
                const wz = this.world.z + m.mesh.position.z;
                const tip = groundTipAt(wx, wz);
                beginHammerCrush(m.mesh, {
                    groundY: worldHeightAt(wx, wz) + HAMMER_CRUSH_SEAT_Y,
                    spin: hammerCrushSpin(this.id * 131 + i + 17),
                    endTipX: tip.tipX,
                    endTipZ: tip.tipZ,
                });
                instances?.setDead(m.mesh);
                m.mesh.visible = true;
            }
            return;
        }
        // a lean in a random direction (from the id: every peer sees the same),
        // small, and never lifting an end more than `maxRise` — a long wall is
        // a lever, a gentle tilt along it raises one end clear of the rubble
        const C = RUBBLE_TILT;
        const halfW = Math.max(1.2, this.type.collisionRadius * 0.55);
        const lever = this.type.wall ? Math.max(halfW, this.type.wall.halfLength) : halfW;
        const r1 = (Math.imul(this.id ^ 0x9e3779b9, 2654435761) >>> 0) / 4294967296;
        const r2 = (Math.imul(this.id ^ 0x85ebca6b, 2246822519) >>> 0) / 4294967296;
        const amp = Math.min(C.angle * (C.minShare + (1 - C.minShare) * r1), C.maxRise / lever);
        const dir = r2 * Math.PI * 2;
        const tipX = Math.cos(dir) * amp;
        const tipZ = Math.sin(dir) * amp;
        const sink = lever * Math.sin(amp) * C.sinkShare;
        for (const m of this.members) {
            m.mesh.userData.dead = true;
            setCrowWingRateOnProxy(m.mesh, 0);
            instances?.setDead(m.mesh);
            const collapse = beginBuildingCollapse(m.mesh, { tipX, tipZ, sink });
            collapse.breakup = BuildingBreakup.begin(m.mesh, this.id, knock) ?? undefined;
        }
    }

    /**
     * Updates level visuals (tint + tower scale). Pass displayLevel for stale intel fog.
     */
    refreshLevelBadge(displayLevel = this.level): void {
        this.applyLevelLook(displayLevel);
    }

    /** Visual scale: towers grow each level; packs only a little, capped at L3. */
    visualMeshScale(level = this.level): number {
        const base = this.type.meshScale;
        // a wall keeps its length and depth (it must match its footprint); see visualHeightScale
        if (this.type.wall) return base;
        // base buildings, and the tower bought at the walls (an extra with a garrison)
        if (this.type.structure && (!this.type.extra || this.type.garrison)) {
            // +5% per level above 1 → L5 ≈ 1.2× (tower upgrade max)
            return base * (1 + (level - 1) * this.levelGrowth);
        }
        if (this.type.structure) return base; // extras (shield / rocket)
        // packs: +5% per level, only through L3 → max +10%
        const steps = Math.min(2, Math.max(0, level - 1));
        return base * (1 + steps * 0.05);
    }

    /** Height scale: like {@link visualMeshScale}, but a wall grows only upward with its level. */
    visualHeightScale(level = this.level): number {
        if (!this.type.wall) return this.visualMeshScale(level);
        const grow = this.type.wall.heightPerLevel ?? this.levelGrowth;
        return this.type.meshScale * (1 + (level - 1) * grow);
    }

    /** the level's size on one member's mesh — uniform, or upward only for a wall */
    private setLevelScale(mesh: Group, level = this.level): void {
        const s = this.visualMeshScale(level);
        // a stone gate is built as high as level 5 walls, a bit over them, and grows on with them
        // (the sim's height, visualHeightScale, rises with the level as a wall's does)
        const high = this.visualHeightScale(level);
        mesh.scale.set(s, this.stoneGateShown ? s * Math.max(1, 0.346 * (high / s) + 0.135) : high, s);
        // a wooden gate's doors, iron and all, also get thicker (within the towers' depth)
        if (this.type.wall?.gate && !this.stoneGateShown) {
            for (const name of GATE_LEAVES) mesh.getObjectByName(name)?.scale.setZ(1 + (high / s - 1) * GATE_DOOR_THICKEN);
        }
    }

    /** a gate: its stone gatehouse stands, not the wooden doors (by the level shown, see applyLevelLook) */
    stoneGateShown = false;
    /** …each member's look that isn't shown, kept for when the level changes back (undo) */
    private readonly otherGate = new Map<Group, Object3D>();

    /** the model this pack is drawn with */
    get shownModelId(): string {
        return this.stoneGateShown ? this.type.wall!.stoneGate!.modelId : (this.type.modelId ?? this.type.id);
    }

    private showGate(stone: boolean): void {
        if (stone === this.stoneGateShown) return;
        const id = this.type.wall!.stoneGate!.modelId;
        // (not loaded: the wooden one stays)
        if (stone && !hasUnitModel(id)) return;
        for (const m of this.members) {
            const now = m.mesh.children.find((c) => !c.userData.pennant);
            const other = this.otherGate.get(m.mesh) ?? (stone ? cloneUnitModel(id, this.team) : null);
            if (!now || !other) return;
            m.mesh.remove(now);
            m.mesh.add(other);
            this.otherGate.set(m.mesh, now);
        }
        this.stoneGateShown = stone;
    }

    /** Mesh tint by level (packs only); base buildings scale up instead. */
    /**
     * A small pennant in its seat's colour on each member's back, so an
     * ally's otherwise identical Stronghold archers can be told apart. Pure
     * decoration, a child of the member (it follows his turn, level growth and
     * fall). Lambert, not Standard: the level and battle tints only dye
     * MeshStandardMaterial, so the colour stays true.
     */
    addSeatPennant(hex: number): void {
        const h = getUnitVisualHeight(this.type.modelId ?? this.type.id);
        const { pole, flag } = pennantGeometries();
        const mat = pennantMaterial(hex);
        for (const m of this.members) {
            if (m.mesh.userData.pennant) continue;
            const g = new Group();
            g.userData.pennant = true;
            // on his back (the model looks down −z), a little off-centre
            g.position.set(h * 0.14, h * 0.45, h * 0.16);
            g.scale.setScalar(h);
            const p = new Mesh(pole, POLE_MATERIAL);
            const f = new Mesh(flag, mat);
            g.add(p, f);
            m.mesh.add(g);
            m.mesh.userData.pennant = g;
        }
    }

    applyLevelLook(level = this.level): void {
        if (this.type.wall?.stoneGate) this.showGate(level >= this.type.wall.stoneGate.level);
        for (const m of this.members) {
            if (!m.mesh.userData.dead) this.setLevelScale(m.mesh, level);
        }
        // a taller wall: its walkway keeps its distance below the crown, and
        // the whole reaches the ground by other amounts — lay it again
        if (this.type.wall) {
            for (const m of this.members) setWallWalkLevel(m.mesh, this.wallLevelScale(level));
            this.drapeWallMembers();
        }
        // A building says its level by growing, and by the badge over it. The
        // veterancy hue is a pack's alone: dyeing masonry blue or gold buries
        // the model's own material under a flat wash.
        const tintLevel = this.type.structure ? 1 : level;
        if (tintLevel === this.lookDisplayLevel) return;
        this.lookDisplayLevel = tintLevel;
        for (const m of this.members) {
            if (m.mesh.userData.instanced) {
                getUnitInstanceRenderer()?.setLevelTint(m.mesh, tintLevel);
            } else {
                applyMeshLevelTint(m.mesh, tintLevel);
            }
        }
    }

    /**
     * Puts every mech back on its formation slot, alive and visible — the
     * battle phase is a simulation; deployments persist between rounds.
     * Destroyed towers are rebuilt too: rubble stands back up.
     */
    resetFormation(): void {
        const instances = getUnitInstanceRenderer();
        for (const m of this.members) {
            clearBattleTint(m.mesh);
            m.mesh.position.copy(m.home);
            m.mesh.visible = true;
            // Buildings never turn, but a Hammer of the Gods crush spins the rubble
            // to a random yaw — without this a hammered tower stood back up still
            // twisted. Only the rocket extra keeps its own aim.
            if (!this.type.rocket) m.mesh.rotation.y = this.facing;
            m.mesh.rotation.z = 0; // stand wrecks back up
            m.mesh.rotation.x = 0;
            this.setLevelScale(m.mesh); // un-squash tower rubble (+ level size)
            m.mesh.userData.dead = false;
            clearDeathFall(m.mesh);
            clearDeathTip(m.mesh);
            clearDeathClip(m.mesh);
            clearCorpsePose(m.mesh);
            clearHammerCrush(m.mesh);
            if (m.mesh.userData.animated) resetAnimatedUnit(m.mesh);
            resetInstancedSkin(m.mesh);
            if (usesWingFlapModel(this.type.modelId ?? this.type.id)) {
                setCrowWingRateOnProxy(m.mesh, 0);
                setCrowWingRestOnProxy(m.mesh, 0);
            }
            instances?.setAlive(m.mesh);
        }
        this.seatMembers();
        this.destroyed = false;
        this.razed = false;
        this.applyLevelLook(this.level);
    }

    /** ground positions of each individual mech (targeting works per mech, not per squad) */
    memberWorldPositions(): Vector3[] {
        return this.members.map(
            (m) => this.world.clone().setY(0).add(m.mesh.position).setY(0),
        );
    }

    /**
     * Each mech pivots in place toward whichever target point is closest to
     * that mech — the formation's area on the grid stays put (structures
     * never turn). `targets` are individual enemy mech positions.
     */
    faceClosestOf(targets: readonly Vector3[]): void {
        // structures never turn — except the hovering rocket, which aims
        if ((this.type.structure && !this.type.rocket) || targets.length === 0) return;
        let squadBest = targets[0]!;
        let squadBestD = Infinity;
        for (const m of this.members) {
            const mx = this.world.x + m.mesh.position.x;
            const mz = this.world.z + m.mesh.position.z;
            let best = targets[0]!;
            let bestD = Infinity;
            for (const t of targets) {
                const d = (t.x - mx) ** 2 + (t.z - mz) ** 2;
                if (d < bestD) {
                    bestD = d;
                    best = t;
                }
            }
            m.mesh.rotation.y = detAtan2(-(best.x - mx), -(best.z - mz));
            if (bestD < squadBestD) {
                squadBestD = bestD;
                squadBest = best;
            }
        }
        this.facing = detAtan2(-(squadBest.x - this.world.x), -(squadBest.z - this.world.z));
    }

    update(timeSeconds: number): void {
        // battle owns per-mech Y via BattleSim — don't overwrite walkers with
        // the pack's home-slot height or they sink into (or float over) hills
        if (this.type.structure || !this.inDeployment) return;
        // pinned packs never bob or re-seat — seatMembers already put them on
        // their spot, and the idle sway would float them off it
        if (this.pinnedY != null) return;
        const base = this.memberBaseY();
        const amplitude = 0.04;
        const ox = this.view.position.x;
        const oz = this.view.position.z;
        const modelId = this.type.modelId ?? this.type.id;
        const conform = groundConformOf(modelId);
        const skin = conform ? instancedSkinOf(modelId) : null;
        for (const m of this.members) {
            if (m.mesh.userData.dead) continue;
            const bob = Math.sin(timeSeconds * 2 + m.phase) * amplitude;
            // a wheeled body sits on the slope under it (no bob: wheels don't float)
            if (conform && skin) conformToGround(m.mesh, conform, skin, ox + m.home.x, oz + m.home.z, base);
            else m.mesh.position.y = this.seatYAt(ox + m.home.x, oz + m.home.z) + bob;
        }
        this.updateCrowWingRates(
            Math.min(1, Math.hypot(ox - this.wingLastOx, oz - this.wingLastOz) / 0.1),
        );
        this.wingLastOx = ox;
        this.wingLastOz = oz;
    }

    /** Instanced wing flap speed from deployment pose / movement. */
    private updateCrowWingRates(moving: number, altitude = 0): void {
        const skin = instancedSkinOf(this.type.modelId ?? this.type.id);
        if (skin) {
            for (const m of this.members) {
                const dead = !!m.mesh.userData.dead;
                if (this.type.flying) {
                    driveFlyerSkin(m.mesh, { dead, inDeployment: this.inDeployment, flightLift: this.flightLift, altitude, moving }, skin);
                } else {
                    driveGroundSkin(m.mesh, { dead, moving, rate: skinWalkRate(skin, this.type.speed, m.mesh.scale.x, walkRateAtFullSpeed(this.type)) }, skin);
                }
            }
            return;
        }
        if (!usesWingFlapModel(this.type.modelId ?? this.type.id)) return;
        for (const m of this.members) {
            if (!m.mesh.userData.instanced) continue;
            setCrowWingRateOnProxy(
                m.mesh,
                computeCrowWingRate({
                    dead: !!m.mesh.userData.dead,
                    inDeployment: this.inDeployment,
                    flightLift: this.flightLift,
                    altitude,
                    moving,
                }),
            );
            if (!m.mesh.userData.dead) setCrowWingRestOnProxy(m.mesh, 0);
        }
    }
}

function swapExtent(e: GridExtent): GridExtent {
    return { cols: e.rows, rows: e.cols };
}

// scratch colors for syncBattleTint — it runs per mech per frame, so it must not allocate
const TINT_GOLD = new Color(THEME.veteran);
const TINT_GREY = new Color(0x888890);
const tintScratch = new Color();

/** Apply veterancy color to a non-instanced mech (GLB clone or procedural). */
let pennantGeo: { pole: BufferGeometry; flag: BufferGeometry } | null = null;
const POLE_MATERIAL = new MeshLambertMaterial({ color: 0x5a4028 });
const pennantMats = new Map<number, MeshLambertMaterial>();

/** shared pennant parts in unit-height units (the group scales by the model's height) */
function pennantGeometries(): { pole: BufferGeometry; flag: BufferGeometry } {
    if (pennantGeo) return pennantGeo;
    const pole = new CylinderGeometry(0.012, 0.012, 0.9, 5);
    pole.translate(0, 0.45, 0);
    // a swallow-tailed pennant off the pole top, streaming sideways: two
    // tails (top, bottom) meeting at a notch short of the far edge
    const top = 0.9;
    const low = 0.68;
    const len = 0.32;
    const flag = new BufferGeometry();
    flag.setAttribute(
        'position',
        new Float32BufferAttribute(
            [0, top, 0, 0, low, 0, len, top, 0, len, low, 0, len * 0.68, (top + low) / 2, 0],
            3,
        ),
    );
    flag.setIndex([0, 1, 4, 0, 4, 2, 1, 3, 4]);
    flag.computeVertexNormals();
    pennantGeo = { pole, flag };
    return pennantGeo;
}

function pennantMaterial(hex: number): MeshLambertMaterial {
    let m = pennantMats.get(hex);
    if (!m) {
        m = new MeshLambertMaterial({ color: hex, side: DoubleSide, emissive: hex, emissiveIntensity: 0.25 });
        pennantMats.set(hex, m);
    }
    return m;
}

function applyMeshLevelTint(root: Group, level: number): void {
    const hex =
        level >= 2 && level < LEVEL_TINT_COLORS.length ? LEVEL_TINT_COLORS[level]! : null;

    root.traverse((child) => {
        if (!(child instanceof Mesh)) return;
        // Ward dome is a ShaderMaterial — no MeshStandard color/emissive to tint.
        if (child.userData.wardDome) return;
        if (!child.userData.levelTintReady) {
            const src = child.material;
            if (Array.isArray(src)) {
                child.material = src.map((m) => {
                    if (!(m instanceof MeshStandardMaterial)) return m;
                    const c = m.clone();
                    preserveBuildingSnow(m, c);
                    c.userData.levelBaseColor = c.color.clone();
                    c.userData.levelBaseEmissive = c.emissive.clone();
                    c.userData.levelBaseEmissiveIntensity = c.emissiveIntensity;
                    return c;
                });
            } else if (src instanceof MeshStandardMaterial) {
                const c = src.clone();
                preserveBuildingSnow(src, c);
                c.userData.levelBaseColor = c.color.clone();
                c.userData.levelBaseEmissive = c.emissive.clone();
                c.userData.levelBaseEmissiveIntensity = c.emissiveIntensity;
                child.material = c;
            }
            child.userData.levelTintReady = true;
        }

        const mats = Array.isArray(child.material) ? child.material : [child.material];
        for (const m of mats) {
            if (!(m instanceof MeshStandardMaterial)) continue;
            const base = (m.userData.levelBaseColor as Color | undefined) ?? m.color;
            if (!m.userData.levelBaseColor) m.userData.levelBaseColor = m.color.clone();
            const baseEmissive = (m.userData.levelBaseEmissive as Color | undefined) ?? m.emissive;
            if (!m.userData.levelBaseEmissive) {
                m.userData.levelBaseEmissive = m.emissive.clone();
                m.userData.levelBaseEmissiveIntensity = m.emissiveIntensity;
            }
            if (hex == null) {
                m.color.copy(base);
                m.emissive.copy(baseEmissive);
                m.emissiveIntensity = (m.userData.levelBaseEmissiveIntensity as number) ?? 0;
            } else {
                applyLevelTintColor(m, base, hex);
                m.emissive.setRGB(0, 0, 0);
                m.emissiveIntensity = 0;
            }
        }

        // keep battle "original" in sync so effects restore to the level tint
        const orig = child.userData.battleOrigMat as MeshStandardMaterial | undefined;
        if (orig && orig.userData.levelBaseColor) {
            const base = orig.userData.levelBaseColor as Color;
            if (hex == null) {
                orig.color.copy(base);
                orig.emissive.setRGB(0, 0, 0);
                orig.emissiveIntensity = 0;
            } else {
                applyLevelTintColor(orig, base, hex);
                orig.emissive.setRGB(0, 0, 0);
                orig.emissiveIntensity = 0;
            }
        }
    });
}

/** what a breathing flamethrower ({@link UnitType.breath}) pours with these runes: the entry of the last one that has one, else null (plain heat) */
export function breathOf(type: UnitType, items: readonly string[]): NonNullable<UnitType['breath']>[string] | null {
    const breath = type.breath;
    if (!breath) return null;
    for (let i = items.length - 1; i >= 0; i--) {
        // a fused rune (`fire:3`) carries its element as the plain one does
        const id = items[i]!;
        const b = breath[id] ?? breath[id.split(':')[0]!];
        if (b) return b;
    }
    return null;
}

/** the breath's element for the look (jet colour, body tint): null = no breath at all */
export function breathElement(type: UnitType, items: readonly string[]): 'heat' | 'fire' | 'frost' | 'acid' | 'hex' | null {
    if (!type.breath) return null;
    const b = breathOf(type, items);
    return b?.frost ? 'frost' : b?.acid ? 'acid' : b?.hex ? 'hex' : b?.fire ? 'fire' : 'heat';
}

/** how a unit chooses its target (UnitType.aimModes): as everyone, or walls and buildings first */
export type AimMode = 'default' | 'siege';
export const AIM_MODES: readonly AimMode[] = ['default', 'siege'];

/** tints a mech during battle — golden > hex > debuff > frozen > acid > burn > chill > spawning > normal */
export type BattleTint =
    | 'normal'
    | 'golden'
    | 'converting'
    | 'hex'
    | 'debuff'
    | 'frozen'
    | 'acid'
    | 'burn'
    | 'chill'
    | 'spawning'
    /** deployment: a pack that follows the selected siege engine (escort.ts), or that engine */
    | 'escort';

/** `spawnProgress`: 0..1 progress for `spawning`, and for `converting` (how close the ray is to flipping it) */
export function syncBattleTint(
    mesh: Group,
    tint: BattleTint,
    timeSeconds: number,
    debuffStacks = 1,
    spawnProgress = 0,
): void {
    if (mesh.userData.instanced) {
        getUnitInstanceRenderer()?.setTint(mesh, tint, timeSeconds, debuffStacks, spawnProgress);
        return;
    }

    const gold = TINT_GOLD;
    const grey = TINT_GREY;
    const goldPulse = 1.15 + Math.sin(timeSeconds * 4.5) * 0.4;
    const debuffT = timeSeconds * 7;
    const hexT = timeSeconds * 14;
    const acidT = timeSeconds * 5.5;
    const burnT = timeSeconds * 6.2;
    const spawnGlow = tintScratch;

    mesh.traverse((child) => {
        if (!(child instanceof Mesh)) return;
        const orig = child.material;
        if (!(orig instanceof MeshStandardMaterial)) return;

        if (!child.userData.battleOrigMat) child.userData.battleOrigMat = orig;

        if (tint === 'golden') {
            let tinted = child.userData.goldenMat as MeshStandardMaterial | undefined;
            if (!tinted) {
                tinted = (child.userData.battleOrigMat as MeshStandardMaterial).clone();
                preserveBuildingSnow(child.userData.battleOrigMat as MeshStandardMaterial, tinted);
                // solid gold: drop the diffuse texture so it fully overlaps the
                // skin, polished metal shine, strong emissive for the pulse glow
                tinted.map = null;
                tinted.color.copy(gold);
                tinted.emissive.copy(gold);
                tinted.metalness = 0.95;
                tinted.roughness = 0.1;
                tinted.needsUpdate = true; // removing the map changes the shader
                child.userData.goldenMat = tinted;
            }
            tinted.emissiveIntensity = goldPulse;
            child.material = tinted;
            return;
        }

        if (tint === 'converting') {
            // Held by a conversion ray: bolt-white cyan flicker at the beam's rhythm,
            // stronger as the conversion nears completion
            let tinted = child.userData.convertMat as MeshStandardMaterial | undefined;
            const base = child.userData.battleOrigMat as MeshStandardMaterial;
            if (!tinted) {
                tinted = base.clone();
                preserveBuildingSnow(base, tinted);
                child.userData.convertMat = tinted;
            }
            const flick = 0.5 + 0.5 * Math.sin(timeSeconds * 10);
            const k = 0.35 + 0.55 * Math.min(1, spawnProgress);
            tintScratch.setRGB(0.66, 0.97, 1);
            tinted.color.lerpColors(base.color, tintScratch, k * (0.6 + 0.4 * flick));
            tinted.emissive.setRGB(0.3, 0.8, 1);
            tinted.emissiveIntensity = (0.3 + 0.7 * flick) * (0.35 + 0.95 * Math.min(1, spawnProgress));
            child.material = tinted;
            return;
        }

        if (tint === 'hex') {
            // Cold electric cyan — hard binary on/off flicker
            let tinted = child.userData.hexMat as MeshStandardMaterial | undefined;
            const base = child.userData.battleOrigMat as MeshStandardMaterial;
            if (!tinted) {
                tinted = base.clone();
                preserveBuildingSnow(base, tinted);
                child.userData.hexMat = tinted;
            }
            const on = Math.sin(hexT) >= 0;
            const frost = new Color(0.25, 0.65, 1.0);
            const dim = new Color(0.12, 0.28, 0.45);
            if (on) {
                tinted.color.lerpColors(base.color, frost, 0.95);
                tinted.emissive.setRGB(0.15, 0.7, 1.0);
                tinted.emissiveIntensity = 1.6;
            } else {
                tinted.color.lerpColors(base.color, dim, 0.55);
                tinted.emissive.setRGB(0.05, 0.2, 0.4);
                tinted.emissiveIntensity = 0.15;
            }
            child.material = tinted;
            return;
        }

        if (tint === 'debuff') {
            let tinted = child.userData.debuffMat as MeshStandardMaterial | undefined;
            const base = child.userData.battleOrigMat as MeshStandardMaterial;
            if (!tinted) {
                tinted = base.clone();
                preserveBuildingSnow(base, tinted);
            }
            const mix = Math.min(0.85, 0.35 + debuffStacks * 0.25);
            const r = 0.55 + 0.45 * Math.sin(debuffT);
            const g = 0.2 + 0.35 * Math.sin(debuffT + 2.4);
            const b = 0.45 + 0.45 * Math.sin(debuffT + 4.8);
            const crazy = new Color(r * 0.9 + 0.1, g * 0.35, b * 0.7 + 0.15);
            tinted.color.lerpColors(base.color, crazy, mix);
            tinted.emissive.setRGB(r * 0.95, g * 0.25, b * 0.85);
            tinted.emissiveIntensity = 0.3 + debuffStacks * 0.18 + Math.sin(debuffT * 2.3) * 0.25;
            child.userData.debuffMat = tinted;
            child.material = tinted;
            return;
        }

        if (tint === 'acid') {
            let tinted = child.userData.acidMat as MeshStandardMaterial | undefined;
            const base = child.userData.battleOrigMat as MeshStandardMaterial;
            if (!tinted) {
                tinted = base.clone();
                preserveBuildingSnow(base, tinted);
                child.userData.acidMat = tinted;
            }
            const pulse = 0.5 + 0.5 * Math.sin(acidT);
            const g = 0.55 + 0.35 * Math.sin(acidT + 1.2);
            const y = 0.35 + 0.25 * pulse;
            const slime = new Color(0.25 + y * 0.35, 0.75 + g * 0.2, 0.12 + pulse * 0.1);
            tinted.color.lerpColors(base.color, slime, 0.55 + pulse * 0.2);
            tinted.emissive.setRGB(0.15 + pulse * 0.2, 0.65 + g * 0.25, 0.08);
            tinted.emissiveIntensity = 0.35 + pulse * 0.45;
            child.material = tinted;
            return;
        }

        if (tint === 'burn') {
            let tinted = child.userData.burnMat as MeshStandardMaterial | undefined;
            const base = child.userData.battleOrigMat as MeshStandardMaterial;
            if (!tinted) {
                tinted = base.clone();
                preserveBuildingSnow(base, tinted);
                child.userData.burnMat = tinted;
            }
            const pulse = 0.5 + 0.5 * Math.sin(burnT);
            const flicker = 0.5 + 0.5 * Math.sin(burnT * 2.1 + 0.7);
            const ember = new Color(0.85 + pulse * 0.15, 0.22 + flicker * 0.2, 0.04);
            const char = new Color(0.18, 0.1, 0.06);
            tinted.color.lerpColors(base.color, char, 0.45);
            tinted.color.lerp(ember, 0.35 + pulse * 0.25);
            tinted.emissive.setRGB(0.95, 0.28 + flicker * 0.35, 0.02);
            tinted.emissiveIntensity = 0.45 + pulse * 0.55 + flicker * 0.2;
            child.material = tinted;
            return;
        }

        if (tint === 'frozen' || tint === 'chill') {
            // frozen: rimed solid, pale ice-blue with a cold glow; chilled: a faint frost on it
            const key = tint === 'frozen' ? 'frozenMat' : 'chillMat';
            let tinted = child.userData[key] as MeshStandardMaterial | undefined;
            const base = child.userData.battleOrigMat as MeshStandardMaterial;
            if (!tinted) {
                tinted = base.clone();
                preserveBuildingSnow(base, tinted);
                child.userData[key] = tinted;
                tintScratch.setRGB(0.72, 0.9, 1);
                tinted.color.lerpColors(base.color, tintScratch, tint === 'frozen' ? 0.75 : 0.35);
                tinted.emissive.setRGB(0.35, 0.62, 0.95);
                tinted.emissiveIntensity = tint === 'frozen' ? 0.45 : 0.15;
                if (tint === 'frozen') tinted.roughness = Math.min(tinted.roughness, 0.35);
            }
            child.material = tinted;
            return;
        }

        if (tint === 'escort') {
            // deployment: it follows the selected siege engine (escort.ts) — a glow in the escort's colour
            let tinted = child.userData.escortMat as MeshStandardMaterial | undefined;
            const base = child.userData.battleOrigMat as MeshStandardMaterial;
            if (!tinted) {
                tinted = base.clone();
                preserveBuildingSnow(base, tinted);
                child.userData.escortMat = tinted;
            }
            const pulse = 0.5 + 0.5 * Math.sin(timeSeconds * ESCORT_PULSE_RATE);
            tinted.color.copy(base.color);
            tinted.emissive.setHex(ESCORT_COLOR);
            tinted.emissiveIntensity = 0.12 + 0.5 * pulse;
            child.material = tinted;
            return;
        }

        if (tint === 'spawning') {
            let tinted = child.userData.spawnMat as MeshStandardMaterial | undefined;
            const base = child.userData.battleOrigMat as MeshStandardMaterial;
            if (!tinted) {
                tinted = base.clone();
                preserveBuildingSnow(base, tinted);
                child.userData.spawnMat = tinted;
            }
            const pulse = 0.5 + 0.5 * Math.sin(timeSeconds * 6.5);
            const flicker = 0.5 + 0.5 * Math.sin(timeSeconds * 11 + spawnProgress * 4);
            // overlay fades as spawn completes; pulse keeps it visibly alive throughout
            const mix = (0.55 - spawnProgress * 0.35) * (0.55 + pulse * 0.45);
            spawnGlow.lerpColors(grey, base.color, spawnProgress * 0.45 + pulse * 0.15);
            tinted.color.lerpColors(base.color, spawnGlow, mix);
            tinted.emissive.copy(spawnGlow);
            tinted.emissiveIntensity = 0.18 + pulse * 0.55 + flicker * 0.12;
            child.material = tinted;
            return;
        }

        child.material = child.userData.battleOrigMat as MeshStandardMaterial;
    });
}

/** restores default hull materials after battle — call when a round ends */
export function clearBattleTint(mesh: Group): void {
    // a unit the battle ended on while frozen moves again (mixer and skin both)
    if (mesh.userData.iced) {
        mesh.userData.iced = false;
        iceInstancedSkin(mesh, false);
    }
    if (mesh.userData.instanced) {
        getUnitInstanceRenderer()?.setTint(mesh, 'normal', 0);
        return;
    }
    mesh.traverse((child) => {
        if (!(child instanceof Mesh)) return;
        const orig = child.userData.battleOrigMat as MeshStandardMaterial | undefined;
        if (orig) child.material = orig;
        const golden = child.userData.goldenMat as MeshStandardMaterial | undefined;
        const hex = child.userData.hexMat as MeshStandardMaterial | undefined;
        const debuff = child.userData.debuffMat as MeshStandardMaterial | undefined;
        const acid = child.userData.acidMat as MeshStandardMaterial | undefined;
        const burn = child.userData.burnMat as MeshStandardMaterial | undefined;
        const spawn = child.userData.spawnMat as MeshStandardMaterial | undefined;
        (child.userData.escortMat as MeshStandardMaterial | undefined)?.dispose();
        delete child.userData.escortMat;
        (child.userData.frozenMat as MeshStandardMaterial | undefined)?.dispose();
        (child.userData.chillMat as MeshStandardMaterial | undefined)?.dispose();
        golden?.dispose();
        hex?.dispose();
        debuff?.dispose();
        acid?.dispose();
        burn?.dispose();
        spawn?.dispose();
        delete child.userData.battleOrigMat;
        delete child.userData.goldenMat;
        delete child.userData.hexMat;
        delete child.userData.debuffMat;
        delete child.userData.acidMat;
        delete child.userData.burnMat;
        delete child.userData.spawnMat;
        delete child.userData.frozenMat;
        delete child.userData.chillMat;
    });
}

/**
 * Measure each modeled unit's procedural local height, then load its GLB
 * template at that size. Call once at startup before any Unit is built; units
 * without a model (or whose model fails to load) keep their procedural mesh.
 */
let visualsPromise: Promise<void> | null = null;
export function preloadUnitVisuals(
    onProgress?: (done: number, total: number) => void,
): Promise<void> {
    if (visualsPromise) return visualsPromise;
    visualsPromise = (async () => {
        try {
            // a level switched before the first load already set its types' heights
            const heights = { ...(proceduralModelHeights() ?? proceduralHeightsOf(BASE_TYPES)) };
            // provisional — GLB load overwrites with measured post-normalize height
            setProceduralModelHeights(heights);
            await Promise.all([loadUnitModels(heights, onProgress), loadAnimatedModels(heights)]);
        } catch (e) {
            console.error('[unitModels] preloadUnitVisuals failed', e);
        }
    })();
    return visualsPromise;
}
/**
 * Each type's procedural model height (type id → local height) — what a GLB
 * is sized to, and the visual height of a type without one.
 */
export function proceduralHeightsOf(types: TypeRegistry): Record<string, number> {
    const heights: Record<string, number> = {};
    for (const type of [...types.roster, ...types.buildings]) {
        const probe = new Group();
        buildProcedural(type, new PartFactory(probe, 'player'));
        heights[type.id] = new Box3().setFromObject(probe).getSize(new Vector3()).y || 1;
        // (a gate's stone look: sized like the wooden one)
        if (type.wall?.stoneGate) heights[type.wall.stoneGate.modelId] = heights[type.id]!;
    }
    return heights;
}

/** one mech mesh for UI thumbnails — same builders as in-game, preview-sized */
export function buildUnitPreviewMesh(type: UnitType, team: BattleTeam = 'player'): Group {
    const group = new Group();
    buildProcedural(type, new PartFactory(group, team, true));
    group.scale.setScalar(type.meshScale);
    return group;
}


/** Does this type offer the given panel action? */
export function hasAbility(type: UnitType, ability: BuildingAbilityId): boolean {
    return type.abilities?.includes(ability) === true;
}


/** what one level costs / how much XP it needs, in supply terms */
export function levelBasisOf(type: UnitType): number {
    return type.levelBasis ?? type.cost;
}

