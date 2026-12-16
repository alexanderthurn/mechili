/**
 * The between-round gifts: every round brings a present, and the presents grow.
 *
 * A round has a gift ({@link roundGift}, supply). Every card has a value — what
 * it would cost to buy — and the player pays only what the value is above the
 * round's gift. So one card of every offer is free (the runes), and a price is only
 * there to even out cards of different worth.
 *
 * Cards are made from the match's own units, runes and spells, not from a list:
 * the id says what is in one (`u:ogre:2:3` two Ogres at level 3,
 * `r:wrath+fire:4`, `s:storm+oilSpill`), so every client and every replay reads
 * the same card — and the same price — from the id and the round alone.
 */
import type { RoundCard, StartCard } from './cards';
import type { TypeRegistry } from './content/typeRegistry';
import { encodeElementalId, parseElementalId, RUNE_ELEMENTS, RUNE_MAX_LEVEL } from './runeMix';

/** the gift grows by this much supply each round: round 2 = 100, round 10 = 500 */
const GIFT_PER_ROUND = 50;
/** an elemental rune's value per level */
const RUNE_LEVEL_VALUE = 50;
/** an advanced rune without a `giftValue` of its own */
const ADVANCED_RUNE_VALUE = 100;
/** a level on a unit is worth this share of its price (as a bought level costs) */
const UNIT_LEVEL_VALUE = 0.5;
/** packs on one card: no more than this, nor more than this much supply at level 1 */
const MAX_PACKS = 3;
const MAX_PACKS_COST = 800;
/** how far above the gift a card may be: the dearer units and the spells (the runes are always free) */
const DEAR_UNITS_ABOVE = 300;
const SPELLS_ABOVE = 200;
/** useless without enemy walls or water: never a present */
const NOT_A_GIFT: ReadonlySet<string> = new Set(['ram', 'siegeTower', 'boat']);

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

function unitsValue(cost: number, count: number, level: number): number {
    return Math.round(cost * count * (1 + (level - 1) * UNIT_LEVEL_VALUE));
}

function runeValue(types: TypeRegistry, id: string): number | null {
    const elemental = parseElementalId(id);
    if (elemental) return elemental.elements.length * elemental.level * RUNE_LEVEL_VALUE;
    const rune = types.rune(id);
    return rune ? (rune.giftValue ?? ADVANCED_RUNE_VALUE) : null;
}

/** the gift card `id` as it is priced in `round`; null for anything that is none */
export function giftCard(id: string, round: number, types: TypeRegistry): RoundCard | null {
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
        return card(unitsValue(type.cost, count, level), {
            pool: 'units',
            units: new Array<string>(count).fill(typeId),
            unitLevel: level,
        });
    }
    const parts = body.split('+');
    if (kind === 'r:') {
        let value = 0;
        for (const part of parts) {
            const v = types.rune(part) ? runeValue(types, part) : null;
            if (v === null) return null;
            value += v;
        }
        return card(value, { pool: 'runes', items: parts });
    }
    if (kind === 's:') {
        let value = 0;
        for (const part of parts) {
            const cost = types.tactic(part)?.strongholdCost;
            if (cost === undefined) return null;
            value += cost;
        }
        return card(value, { pool: 'spells', tactics: parts });
    }
    return null;
}

export interface GiftOfferContext {
    types: TypeRegistry;
    rng: () => number;
    /** the seat's commander: its own shop, if it has one, is what units come from */
    commander: StartCard | null;
    /** spells the seat has — not offered again */
    ownedSpells: readonly string[];
}

/** units of the seat's shop, one type drawn first (so many variants don't make a unit likelier) */
function drawUnits(round: number, from: number, to: number, skip: ReadonlySet<string>, ctx: GiftOfferContext): string | null {
    const byType: string[][] = [];
    for (const typeId of ctx.types.shopFor(ctx.commander)) {
        const type = ctx.types.byId(typeId);
        if (!type || type.secret || type.cost <= 0 || skip.has(typeId) || NOT_A_GIFT.has(typeId)) continue;
        const packs = Math.max(1, Math.min(MAX_PACKS, Math.floor(MAX_PACKS_COST / type.cost)));
        const ids: string[] = [];
        // a full card of packs only for a worth that fewer, higher ones can't make (two at level 2, not three at level 1)
        const fewer = new Set<number>();
        for (let count = 1; count <= packs; count++) {
            for (let level = 1; level <= maxUnitLevel(round); level++) {
                const value = unitsValue(type.cost, count, level);
                if (value < from || value > to || (count === MAX_PACKS && fewer.has(value))) continue;
                if (count < MAX_PACKS) fewer.add(value);
                ids.push(`u:${typeId}:${count}:${level}`);
            }
        }
        if (ids.length > 0) byType.push(ids);
    }
    return byType.length > 0 ? pick(pick(byType, ctx.rng), ctx.rng) : null;
}

/** for exactly the gift, so one card of every offer is free: one strong rune, two of different elements, or an advanced one (filled up with a base rune) */
function drawRunes(gift: number, ctx: GiftOfferContext): string {
    const { types, rng } = ctx;
    const levels = Math.max(1, Math.floor(gift / RUNE_LEVEL_VALUE));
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
            .filter((id) => runeValue(types, id)! <= gift);
        if (ids.length === 0) return single();
        const id = pick(ids, rng);
        const left = Math.floor((gift - runeValue(types, id)!) / RUNE_LEVEL_VALUE);
        return left > 0 ? `r:${id}+${base(Math.min(RUNE_MAX_LEVEL, left))}` : `r:${id}`;
    };
    return pick([single, pair, advanced], rng)();
}

/** as few spells as reach the gift: one at first, two from round 7, three from round 13 */
function drawSpells(gift: number, ctx: GiftOfferContext): string | null {
    const pool = ctx.types.tactics
        .filter((s) => s.strongholdCost !== undefined && !ctx.ownedSpells.includes(s.id))
        .map((s) => ({ id: s.id, value: s.strongholdCost! }));
    for (let count = 1; count <= 3; count++) {
        const sets: string[][] = [];
        const walk = (start: number, ids: string[], value: number): void => {
            if (ids.length === count) {
                if (value >= gift && value <= gift + SPELLS_ABOVE) sets.push(ids);
                return;
            }
            for (let i = start; i < pool.length; i++) walk(i + 1, [...ids, pool[i]!.id], value + pool[i]!.value);
        };
        walk(0, [], 0);
        if (sets.length > 0) return `s:${pick(sets, ctx.rng).join('+')}`;
    }
    // nothing reaches the gift any more: the best three that are left
    const best = [...pool].sort((a, b) => b.value - a.value).slice(0, 3);
    return best.length > 0 ? `s:${best.map((s) => s.id).join('+')}` : null;
}

/** a round's offer: units for the gift, dearer units, runes, spells */
export function drawGiftOffer(round: number, ctx: GiftOfferContext): RoundCard[] {
    const gift = roundGift(round);
    const ids: string[] = [];
    const typeOf = (id: string) => id.split(':')[1]!;
    // late on no unit may reach the gift any more: the strongest there are
    const cheap = drawUnits(round, gift, gift, new Set(), ctx) ?? drawUnits(round, gift, gift + 100, new Set(), ctx) ?? drawUnits(round, 800, gift, new Set(), ctx);
    if (cheap) ids.push(cheap);
    const taken = new Set(ids.map(typeOf));
    const dear =
        drawUnits(round, gift + 50, Math.min(gift * 2, gift + DEAR_UNITS_ABOVE), taken, ctx) ?? drawUnits(round, 800, gift, taken, ctx);
    if (dear) ids.push(dear);
    ids.push(drawRunes(gift, ctx));
    const spells = drawSpells(gift, ctx);
    if (spells) ids.push(spells);
    return ids.map((id) => giftCard(id, round, ctx.types)).filter((c): c is RoundCard => c !== null);
}

function pick<T>(list: readonly T[], rng: () => number): T {
    return list[Math.floor(rng() * list.length)]!;
}
