/**
 * Elemental runes: one of the four bases at a level 1–9. Runes of different elements are not
 * mixed (any more); a rune fused with its own kind adds the levels. Shown as the base's atlas
 * icon; the level is a HUD digit (not art).
 *
 * Catalog ids: L1 keeps `earth` / `fire` / …; higher levels use `fire:3`. 4 elements × 9
 * levels = 36 defs, generated at registry load from the four base ItemDefs.
 *
 * Atlas ids: `item-earth`, `item-fire`, `item-water`, `item-wind`.
 */
import type { ItemDef } from './items';

export const RUNE_ELEMENTS = ['earth', 'fire', 'water', 'wind'] as const;
export type RuneElement = (typeof RUNE_ELEMENTS)[number];

/** Shared level cap for elemental runes. */
export const RUNE_MAX_LEVEL = 9;

const ELEMENT_SET = new Set<string>(RUNE_ELEMENTS);

/** what the player reads (the ids stay earth / water / wind for saves and scenarios) */
const ELEMENT_LABEL: Record<RuneElement, string> = {
    earth: 'Acid',
    fire: 'Fire',
    water: 'Ice',
    wind: 'Storm',
};

const MOD_KEYS = ['hp', 'damage', 'range', 'speed', 'attackInterval'] as const;

export function isRuneElement(id: string): id is RuneElement {
    return ELEMENT_SET.has(id);
}

/** Canonical sorted unique elements for a mix (empty if none valid). */
export function normalizeMix(elements: readonly string[]): RuneElement[] {
    const set = new Set<RuneElement>();
    for (const e of elements) {
        if (isRuneElement(e)) set.add(e);
    }
    return RUNE_ELEMENTS.filter((e) => set.has(e));
}

/** Catalog-style id for an element (`earth`, `fire`, …). */
export function mixId(elements: readonly string[]): string | null {
    const mix = normalizeMix(elements);
    if (mix.length === 0) return null;
    return mix.join('-');
}

/** Atlas icon id for an element — no level in the art. */
export function mixIconId(elements: readonly string[]): string | null {
    const id = mixId(elements);
    return id ? `item-${id}` : null;
}

/**
 * The elements a rune can be (4): one each — runes of different elements are not mixed (only
 * a rune fused with its own kind, which adds the levels: {@link fusedRuneId}).
 */
export function allElementMixes(): RuneElement[][] {
    return RUNE_ELEMENTS.map((e) => [e]);
}

export function mixDisplayName(elements: readonly string[]): string {
    const mix = normalizeMix(elements);
    return mix.map((e) => ELEMENT_LABEL[e]).join(' ');
}

export interface ElementalRuneRef {
    elements: RuneElement[];
    level: number;
}

/**
 * Parse an elemental catalog id (`earth`, `earth:3`). Returns null for advanced / unknown ids
 * (and an old mix such as `earth-fire`).
 */
export function parseElementalId(id: string): ElementalRuneRef | null {
    const m = /^([a-z]+(?:-[a-z]+)*)(?::([1-9]))?$/.exec(id);
    if (!m) return null;
    const raw = m[1]!;
    const elements = normalizeMix(raw.split('-'));
    // one element only: mixes of different runes are gone (an old saved one reads as unknown)
    if (elements.length !== 1 || elements.join('-') !== raw) return null;
    const level = m[2] ? Number(m[2]) : 1;
    if (level < 1 || level > RUNE_MAX_LEVEL) return null;
    return { elements, level };
}

/** Encode mix + level; level 1 omits the `:n` suffix (keeps shop ids `earth`…). */
export function encodeElementalId(elements: readonly string[], level: number): string | null {
    const mix = normalizeMix(elements);
    if (mix.length === 0) return null;
    const lv = Math.max(1, Math.min(RUNE_MAX_LEVEL, Math.floor(level)));
    const base = mix.join('-');
    return lv === 1 ? base : `${base}:${lv}`;
}

/** True when `id` is one of the 36 elemental catalog entries. */
export function isElementalRuneId(id: string): boolean {
    return parseElementalId(id) !== null;
}

/** Shared level for HUD digit; 0 if not elemental. */
export function elementalLevel(id: string): number {
    return parseElementalId(id)?.level ?? 0;
}

/** The same elements one level up; null when it can't rise (top level, or no elemental rune). */
export function nextLevelId(id: string): string | null {
    const rune = parseElementalId(id);
    return rune && rune.level < RUNE_MAX_LEVEL ? encodeElementalId(rune.elements, rune.level + 1) : null;
}

/**
 * Two runes of the same elements fused into one, their levels added. Null when they differ, have
 * no level, or would pass {@link RUNE_MAX_LEVEL} (no level is ever lost).
 */
export function fusedRuneId(a: string, b: string): string | null {
    const x = parseElementalId(a);
    const y = parseElementalId(b);
    if (!x || !y || x.elements.join('-') !== y.elements.join('-') || x.level + y.level > RUNE_MAX_LEVEL) return null;
    return encodeElementalId(x.elements, x.level + y.level);
}

/**
 * Merge 2+ elemental oven runes of the same element: their levels add (cap
 * {@link RUNE_MAX_LEVEL}), e.g. fire:3 + fire:2 → fire:5. Different elements don't mix: null.
 */
export function mergeElementalIds(ids: readonly string[]): string | null {
    if (ids.length < 2) return null;
    const parts: ElementalRuneRef[] = [];
    for (const id of ids) {
        const p = parseElementalId(id);
        if (!p) return null;
        parts.push(p);
    }

    // Collapse each mix identity to one summed level before union/min.
    const groupLevels = new Map<string, number>();
    const groupMix = new Map<string, readonly RuneElement[]>();
    for (const p of parts) {
        const key = p.elements.join('-');
        groupMix.set(key, p.elements);
        groupLevels.set(
            key,
            Math.min(RUNE_MAX_LEVEL, (groupLevels.get(key) ?? 0) + p.level),
        );
    }

    if (groupLevels.size !== 1) return null;
    const [key, level] = [...groupLevels.entries()][0]!;
    return encodeElementalId(groupMix.get(key)!, level);
}

function scaleMods(
    mix: readonly RuneElement[],
    level: number,
    bases: ReadonlyMap<RuneElement, ItemDef>,
): ItemDef['mods'] {
    const out: ItemDef['mods'] = {};
    for (const key of MOD_KEYS) {
        let bonus = 0;
        for (const el of mix) {
            const m = bases.get(el)?.mods[key];
            if (m !== undefined) bonus += (m - 1) * level;
        }
        if (Math.abs(bonus) > 1e-9) out[key] = 1 + bonus;
    }
    return out;
}

function formatModDescription(mods: ItemDef['mods']): string {
    const bits: string[] = [];
    const pct = (n: number) => {
        const v = Math.round((n - 1) * 100);
        return `${v >= 0 ? '+' : ''}${v}%`;
    };
    if (mods.damage !== undefined && mods.hp !== undefined && mods.damage === mods.hp) {
        bits.push(`${pct(mods.damage)} attack and HP`);
    } else {
        if (mods.damage !== undefined) bits.push(`${pct(mods.damage)} attack`);
        if (mods.hp !== undefined) bits.push(`${pct(mods.hp)} HP`);
    }
    if (mods.range !== undefined) bits.push(`${pct(mods.range)} range`);
    if (mods.speed !== undefined) bits.push(`${pct(mods.speed)} speed`);
    if (mods.attackInterval !== undefined) {
        bits.push(`${pct(mods.attackInterval)} attack interval`);
    }
    return bits.length === 0 ? '' : `${bits.join('. ')}.`;
}

/**
 * Build all 36 elemental ItemDefs from the four pure L1 bases in `bases`.
 * Pure L1 entries keep their authored id/name/description; everything else
 * is synthesized. Caller should keep shop buyable ids as the original four.
 */
export function generateElementalRunes(bases: readonly ItemDef[]): ItemDef[] {
    const byElement = new Map<RuneElement, ItemDef>();
    for (const b of bases) {
        if (isRuneElement(b.id)) byElement.set(b.id, b);
    }
    for (const el of RUNE_ELEMENTS) {
        if (!byElement.has(el)) {
            throw new Error(`[runeMix] missing base rune "${el}" for elemental catalog`);
        }
    }

    const out: ItemDef[] = [];
    for (const mix of allElementMixes()) {
        for (let level = 1; level <= RUNE_MAX_LEVEL; level++) {
            const id = encodeElementalId(mix, level)!;
            if (mix.length === 1 && level === 1) {
                const base = byElement.get(mix[0]!)!;
                out.push({
                    ...base,
                });
                continue;
            }
            const mods = scaleMods(mix, level, byElement);
            const name =
                level > 1 ? `${mixDisplayName(mix)} ${level}` : mixDisplayName(mix);
            const descParts: string[] = [];
            const modDesc = formatModDescription(mods);
            if (modDesc) descParts.push(modDesc);
            out.push({
                id,
                name,
                tier: 'base',
                icon: mixIconId(mix)!,
                mods,
                cardCost: 0,
                description: descParts.join(' ') || name,
            });
        }
    }
    return out;
}
