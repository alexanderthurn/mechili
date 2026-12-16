/**
 * The between-round gifts: every round brings a present, and the presents grow.
 *
 * A round has a gift ({@link roundGift}, supply). Every card has a value — what
 * it would cost to buy — and the player pays only what the value is above the
 * round's gift. At least one card of every offer is free, and a price is only
 * there to even out cards of different worth.
 *
 * An offer is of one kind: units, then runes, then spells, in turn ({@link giftTheme}).
 *
 * Cards are made from the match's own units, runes and spells, not from a list:
 * the id says what is in one (`u:ogre:2:3` two Ogres at level 3,
 * `r:wrath+fire:4`, `s:storm+oilSpill`), so every client and every replay reads
 * the same card — and the same price — from the id and the round alone.
 */
import type { RoundCard } from './cards';
import type { TypeRegistry } from './content/typeRegistry';
import type { GameSettings } from './settings';
import { MOVE_UNIT_ID, RALLY_ROUTE_ID, SELL_UNIT_ID } from './tactics';
import { levelBasisOf, type UnitType } from './units';
import { encodeElementalId, parseElementalId, RUNE_ELEMENTS, RUNE_MAX_LEVEL } from './runeMix';

/** the gift grows by this much supply each round: round 2 = 100, round 10 = 500 */
const GIFT_PER_ROUND = 50;
/** packs on one card: no more than this, nor more than this much supply at level 1 */
const MAX_PACKS = 3;
const MAX_PACKS_COST = 800;
/** how far above the gift a card may be: the dearer units and the spells */
const DEAR_UNITS_ABOVE = 300;
const SPELLS_ABOVE = 200;
/** the one stronger card of an offer of runes only */
const RUNES_ABOVE = 100;
/** useless without enemy walls or water: never a present */
const NOT_A_GIFT: ReadonlySet<string> = new Set(['ram', 'siegeTower', 'boat']);

/** the match's prices a card's value is made of */
export type GiftPrices = Pick<GameSettings, 'leveling' | 'sell' | 'rallyRoute' | 'movePack' | 'deploy'>;

/** supply a round's present is worth */
export function roundGift(round: number): number {
    return GIFT_PER_ROUND * Math.max(0, round);
}

/** taking no card pays half the round's gift */
export function skipReward(round: number): number {
    return Math.round(roundGift(round) / 2);
}

/** top level of a unit on a card: 2 at first, 3 from round 5, 4 from round 9 */
function maxUnitLevel(round: number): number {
    return round >= 9 ? 4 : round >= 5 ? 3 : 2;
}

/** packs at the shop's price, their levels at what a level costs */
function unitsValue(type: UnitType, count: number, level: number, prices: GiftPrices): number {
    return count * (type.cost + (level - 1) * Math.round(levelBasisOf(type) * prices.leveling.levelCostFactor));
}

/** an elemental rune: the shop's rune price per level; an advanced one: its own price */
function runeValue(types: TypeRegistry, id: string, prices: GiftPrices): number | null {
    const elemental = parseElementalId(id);
    if (elemental) return elemental.elements.length * elemental.level * prices.deploy.baseRuneCost;
    return types.roundCardsInPool('runes').find((c) => c.id === id)?.cost ?? null;
}

/** a spell's price, wherever it is sold; null = sold nowhere, never on a card */
function spellValue(types: TypeRegistry, id: string, prices: GiftPrices): number | null {
    const spell = types.tactic(id);
    if (!spell) return null;
    if (id === SELL_UNIT_ID) return prices.sell.abilityCost;
    if (id === RALLY_ROUTE_ID) return prices.rallyRoute.abilityCost;
    if (id === MOVE_UNIT_ID) return prices.movePack.abilityCost;
    return spell.strongholdCost ?? spell.cardCost ?? null;
}

/** the gift card `id` as it is priced in `round`; null for anything that is none */
export function giftCard(id: string, round: number, types: TypeRegistry, prices: GiftPrices): RoundCard | null {
    const kind = id.slice(0, 2);
    const body = id.slice(2);
    const card = (value: number, rest: Partial<RoundCard> & Pick<RoundCard, 'pool'>): RoundCard => ({
        id,
        title: id,
        description: '',
        value,
        cost: Math.max(0, value - roundGift(round)),
        ...rest,
    });
    if (kind === 'u:') {
        const [typeId = '', countText, levelText] = body.split(':');
        const type = types.byId(typeId);
        const count = Number(countText);
        const level = Number(levelText);
        if (!type || type.structure || !Number.isInteger(count) || !Number.isInteger(level)) return null;
        if (count < 1 || count > MAX_PACKS || level < 1 || level > maxUnitLevel(round)) return null;
        return card(unitsValue(type, count, level, prices), {
            pool: 'units',
            units: new Array<string>(count).fill(typeId),
            unitLevel: level,
        });
    }
    const parts = body.split('+');
    if (kind === 'r:') {
        let value = 0;
        for (const part of parts) {
            const v = types.rune(part) ? runeValue(types, part, prices) : null;
            if (v === null) return null;
            value += v;
        }
        return card(value, { pool: 'runes', items: parts });
    }
    if (kind === 's:') {
        let value = 0;
        for (const part of parts) {
            const v = spellValue(types, part, prices);
            if (v === null) return null;
            value += v;
        }
        return card(value, { pool: 'spells', tactics: parts });
    }
    return null;
}

/** nothing of a seat's own (commander, spells it has): every seat is offered exactly the same cards */
export interface GiftOfferContext {
    types: TypeRegistry;
    prices: GiftPrices;
    rng: () => number;
}

/** units of the normal shop, one type drawn first (so many variants don't make a unit likelier) */
function drawUnits(round: number, from: number, to: number, skip: ReadonlySet<string>, ctx: GiftOfferContext): string | null {
    const byType: string[][] = [];
    for (const typeId of ctx.types.shopFor(null)) {
        const type = ctx.types.byId(typeId);
        if (!type || type.secret || type.cost <= 0 || skip.has(typeId) || NOT_A_GIFT.has(typeId)) continue;
        const packs = Math.max(1, Math.min(MAX_PACKS, Math.floor(MAX_PACKS_COST / type.cost)));
        const ids: string[] = [];
        // a full card of packs only for a worth that fewer, higher ones can't make (two at level 2, not three at level 1)
        const fewer = new Set<number>();
        for (let count = 1; count <= packs; count++) {
            for (let level = 1; level <= maxUnitLevel(round); level++) {
                const value = unitsValue(type, count, level, ctx.prices);
                if (value < from || value > to || (count === MAX_PACKS && fewer.has(value))) continue;
                if (count < MAX_PACKS) fewer.add(value);
                ids.push(`u:${typeId}:${count}:${level}`);
            }
        }
        if (ids.length > 0) byType.push(ids);
    }
    return byType.length > 0 ? pick(pick(byType, ctx.rng), ctx.rng) : null;
}

/** worth exactly `gift`, or just under it where no runes add up to it: one strong rune, two of different elements, or an advanced one (filled up with a base rune) */
function drawRunes(gift: number, ctx: GiftOfferContext): string {
    const { types, rng, prices } = ctx;
    const perLevel = prices.deploy.baseRuneCost;
    const levels = Math.max(1, Math.floor(gift / perLevel));
    const base = (level: number, not?: string) =>
        encodeElementalId([pick(RUNE_ELEMENTS.filter((e) => e !== not), rng)], level)!;
    const pair = () => {
        const high = Math.min(RUNE_MAX_LEVEL, Math.ceil(levels / 2));
        const first = base(high);
        const second = base(Math.max(1, Math.min(RUNE_MAX_LEVEL, levels - high)), first.split(':')[0]);
        return `r:${first}+${second}`;
    };
    const single = () => (levels <= RUNE_MAX_LEVEL ? `r:${base(levels)}` : pair());
    const advanced = () => {
        const ids = types
            .roundCardsInPool('runes')
            .map((c) => c.id)
            .filter((id) => runeValue(types, id, prices)! <= gift);
        if (ids.length === 0) return single();
        const id = pick(ids, rng);
        const left = Math.floor((gift - runeValue(types, id, prices)!) / perLevel);
        return left > 0 ? `r:${id}+${base(Math.min(RUNE_MAX_LEVEL, left))}` : `r:${id}`;
    };
    return pick([single, pair, advanced], rng)();
}

/** a set of as few spells (three at most) as are worth `from` to `to`, out of those `ok` lets through */
function drawSpells(from: number, to: number, ctx: GiftOfferContext, ok: (ids: readonly string[]) => boolean = () => true): string | null {
    const pool = spellPool(ctx);
    for (let count = 1; count <= 3; count++) {
        const sets: string[][] = [];
        const walk = (start: number, ids: string[], value: number): void => {
            if (ids.length === count) {
                if (value >= from && value <= to && ok(ids)) sets.push(ids);
                return;
            }
            for (let i = start; i < pool.length; i++) walk(i + 1, [...ids, pool[i]!.id], value + pool[i]!.value);
        };
        walk(0, [], 0);
        if (sets.length > 0) return `s:${pick(sets, ctx.rng).join('+')}`;
    }
    return null;
}

/** spells a card may hold (one a seat already has is one more charge of it) */
function spellPool(ctx: GiftOfferContext): { id: string; value: number }[] {
    return ctx.types.tactics.flatMap((s) => {
        const value = spellValue(ctx.types, s.id, ctx.prices);
        return value === null ? [] : [{ id: s.id, value }];
    });
}

/** what an offer is made of */
export type GiftTheme = 'units' | 'runes' | 'spells';
const THEMES: readonly GiftTheme[] = ['units', 'runes', 'spells'];

/** the theme of a match's `n`th offer (from 1): the same for every seat, so nobody gets runes while the other gets units */
export function giftTheme(n: number): GiftTheme {
    return THEMES[(n - 1) % THEMES.length]!;
}

/** a round's offer of four */
export function drawGiftOffer(round: number, theme: GiftTheme, ctx: GiftOfferContext): RoundCard[] {
    const gift = roundGift(round);
    const ids =
        theme === 'units' ? unitOffer(round, gift, ctx)
        : theme === 'runes' ? runeOffer(gift, ctx)
        : spellOffer(gift, ctx);
    return ids.map((id) => giftCard(id, round, ctx.types, ctx.prices)).filter((c): c is RoundCard => c !== null);
}

const unitTypeOf = (id: string) => id.split(':')[1]!;

/** four different units: one free, one about the gift, two dearer */
function unitOffer(round: number, gift: number, ctx: GiftOfferContext): string[] {
    const ids: string[] = [];
    const dearTo = Math.min(gift * 2, gift + DEAR_UNITS_ABOVE);
    for (const [from, to] of [[gift - 50, gift], [gift, gift + 100], [gift + 50, dearTo], [gift + 50, dearTo]] as const) {
        const taken = new Set(ids.map(unitTypeOf));
        // no type left for that: a strong one for free, or whatever there is
        const id = drawUnits(round, from, to, taken, ctx) ?? drawUnits(round, gift / 2, gift, taken, ctx) ?? drawUnits(round, 0, dearTo, taken, ctx);
        if (id) ids.push(id);
    }
    return ids;
}

/** four different rune cards: three for the gift, one stronger */
function runeOffer(gift: number, ctx: GiftOfferContext): string[] {
    const ids = new Set<string>();
    for (const worth of [gift, gift, gift, gift + RUNES_ABOVE]) {
        const before = ids.size;
        for (let tries = 0; tries < 30 && ids.size === before; tries++) ids.add(drawRunes(worth, ctx));
    }
    return [...ids];
}

/** four different spell cards: one free, two of them with a basic spell (selling, moving, …), no spell on two cards while others are left */
function spellOffer(gift: number, ctx: GiftOfferContext): string[] {
    const ids: string[] = [];
    const isBasic = (id: string) => ctx.types.tactic(id)?.strongholdCost === undefined;
    const used = new Set<string>();
    const slots = [
        { from: gift - 50, to: gift, basic: true },
        { from: gift, to: gift + SPELLS_ABOVE, basic: false },
        { from: gift, to: gift + SPELLS_ABOVE, basic: true },
        { from: gift, to: gift + SPELLS_ABOVE, basic: false },
    ];
    for (const { from, to, basic } of slots) {
        const isNew = (set: readonly string[]) => !ids.includes(`s:${set.join('+')}`);
        const fresh = (set: readonly string[]) => set.every((id) => !used.has(id));
        const id =
            drawSpells(from, to, ctx, (set) => fresh(set) && set.some(isBasic) === basic) ??
            drawSpells(from, to, ctx, (set) => isNew(set) && set.some(isBasic) === basic) ??
            drawSpells(from, to, ctx, isNew) ??
            drawSpells(0, to, ctx, isNew);
        if (!id) continue;
        ids.push(id);
        for (const part of id.slice(2).split('+')) used.add(part);
    }
    return ids;
}

function pick<T>(list: readonly T[], rng: () => number): T {
    return list[Math.floor(rng() * list.length)]!;
}
