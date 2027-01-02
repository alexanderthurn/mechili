/**
 * What the star host accepts from another machine, checked before it reaches
 * the dispatcher. The game rules (price, zone, ownership) stay in actions.ts:
 * this is only the shape, so that a modified client cannot send what our own
 * UI never produces. Not applied to logs and replays.
 */
import type { Action } from './actions';
import { AIM_MODES } from './units';

type Check = (v: unknown) => boolean;

const MAX_TEXT = 128;
/** far above any board: a bound, not a rule */
const MAX_LIST = 4096;

const num: Check = (v) => typeof v === 'number' && Number.isFinite(v);
const bool: Check = (v) => typeof v === 'boolean';
const text: Check = (v) => typeof v === 'string' && v.length > 0 && v.length <= MAX_TEXT;
const oneOf = (...values: readonly unknown[]): Check => (v) => values.includes(v);
/** null as well as absent: the wire may turn one into the other */
const optional = (check: Check): Check => (v) => v === undefined || v === null || check(v);
const list = (check: Check): Check => (v) => Array.isArray(v) && v.length <= MAX_LIST && v.every(check);
const shape = (fields: Record<string, Check>): Check => (v) =>
    typeof v === 'object' && v !== null && Object.entries(fields).every(([k, check]) => check((v as Record<string, unknown>)[k]));

const cell = shape({ col: num, row: num });
const onUnit = { unitId: num };
const onTech = { typeId: text, techId: text };
const segment = { startX: num, startZ: num, endX: num, endZ: num };

/** every kind a player may send; `forfeitSide` is the host's alone */
const SHAPES: Record<Exclude<Action['kind'], 'forfeitSide'>, Record<string, Check>> = {
    buy: { typeId: text, anchor: cell, rotated: bool, flipped: optional(bool) },
    buyRune: { itemId: text },
    move: { ...onUnit, anchor: cell },
    moveGroup: { unitIds: list(num), dc: num, dr: num },
    rotateGroup: { turns: list(shape({ unitId: num, anchor: cell, rotated: bool, flipped: bool })) },
    rotate: { ...onUnit, anchor: optional(cell), turn: optional(shape({ rotated: bool, flipped: bool })) },
    buyTech: onTech,
    sellTech: onTech,
    buyLevel: onUnit,
    buyLevelBatch: { unitIds: list(num) },
    buyStrongholdArcher: { unitId: optional(num), postTypeId: optional(text) },
    recruitLevel: {},
    upgradeTower: onUnit,
    buildWallWalk: onUnit,
    digMoat: onUnit,
    makeGate: onUnit,
    setTargetMark: { ...onUnit, on: bool },
    setEscort: { ...onUnit, step: num },
    setAimMode: { ...onUnit, mode: oneOf(...AIM_MODES) },
    buyWallPost: { ...onUnit, postTypeId: optional(text) },
    buySellAbility: {},
    buyRallyRouteAbility: {},
    buyMovePackAbility: {},
    buyForgeSpell: { tacticId: text },
    forgeLight: {},
    forgeUnlight: {},
    sellUnit: onUnit,
    mobilizeUnit: onUnit,
    tutorUnit: onUnit,
    buyDeploySlot: {},
    buyRoundRangeBoost: {},
    buyRoundSpeedBoost: {},
    buyCredit: {},
    buyBoost: { boost: oneOf('attack', 'hp') },
    buyUnitLevel: {},
    buyPackSize: {},
    buyRuneSlot: {},
    setRuneSlot: { slot: num, itemId: text },
    upgradeRuneWorks: {},
    fuseRunes: { itemId: text, ontoId: text },
    sendSupply: { toSeat: num, amount: num },
    chooseCard: { cardId: text },
    applyItem: { ...onUnit, itemId: text },
    removeItem: { ...onUnit, itemId: text, slot: num },
    forgeInsert: { itemId: text, slot: optional(num) },
    forgeFill: { itemIds: list(text) },
    forgeRemove: { itemId: text, slot: num },
    roundCard: { cardId: (v) => v === null || text(v) },
    endDeployment: {},
    unlockUnit: { typeId: text },
    placeRallyRoute: { ...segment, midX: num, midZ: num },
    removeRallyRoute: { routeId: num },
    placeOilSpill: segment,
    removeOilSpill: { stampId: num },
    placeSpell: { tacticId: text, x: num, z: num, endX: optional(num), endZ: optional(num), yaw: optional(num) },
    removeSpell: { stampId: num },
};

/** why a remote action is refused, or null when it may be dispatched */
export function remoteActionFault(action: unknown): string | null {
    if (typeof action !== 'object' || action === null) return 'not an action';
    const fields = action as Record<string, unknown>;
    const kind = fields.kind;
    if (typeof kind !== 'string' || !Object.hasOwn(SHAPES, kind)) return 'kind not allowed';
    if (!optional(num)(fields.batch)) return 'bad batch';
    for (const [name, check] of Object.entries(SHAPES[kind as keyof typeof SHAPES])) {
        if (!check(fields[name])) return `bad ${name}`;
    }
    return null;
}

/** an `action` / `undo` message whose counters and payload can be read at all */
export function isBuildMessage(msg: { type: string; round?: unknown; seq?: unknown; action?: unknown }): boolean {
    if (!Number.isInteger(msg.round) || !Number.isInteger(msg.seq)) return false;
    return msg.type !== 'action' || (typeof msg.action === 'object' && msg.action !== null);
}
