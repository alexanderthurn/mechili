/**
 * Shared between-round card face for in-match offers and the homepage catalog.
 */
import { roundCardIcon, roundCardKind, type RoundCard } from '../game/cards';
import { levelTintCss } from '../game/colors';
import {
    forgeRecipesForRuneCard,
    type ForgeSpellPool,
    type RuneCardForgeRow,
} from '../game/forgeRecipes';
import { roundCardText } from '../game/roundCardText';
import { BASE_TYPES } from '../game/units';
import {
    itemName,
    roundCardUnitsLabel,
    t,
    tacticName,
    term,
    unitName,
} from '../i18n';
import { cssUrl, iconHtml, moneyHtml } from './iconAtlas';
import { escapeAttr, escapeHtml } from './escapeHtml';

export type RoundCardFaceOpts = {
    /**
     * Item ids the player already has (bag + oven). Ownership marks assume
     * this card's rune is also held. Homepage / catalog: omit or [].
     */
    ownedItemIds?: readonly string[];
    /** Team forge unlocks; catalog defaults to `'all'`. */
    forgePool?: ForgeSpellPool;
    /**
     * When true, show a subtitle of catalog extras (item/tactic names).
     * In-match offers use `unitsLabel` only when present.
     */
    catalog?: boolean;
    /** picture of a unit type (the shop's thumbnails) */
    unitArt?: (typeId: string) => string | undefined;
};

function catalogExtras(c: RoundCard): string[] {
    const extras: string[] = [];
    const unitsLabel = roundCardUnitsLabel(c.id, c.unitsLabel);
    if (unitsLabel) extras.push(unitsLabel);
    if (c.items?.length) {
        extras.push(c.items.map((id) => itemName(id, BASE_TYPES.rune(id)?.name ?? id)).join(', '));
    }
    if (c.tactics?.length) {
        extras.push(c.tactics.map((id) => tacticName(id, BASE_TYPES.tactic(id)?.name ?? id)).join(', '));
    }
    if (c.flankSpawnHalf) {
        extras.push(t('hud:flankHalf', { defaultValue: 'Flank spawn half-time' }));
    }
    return extras;
}

function forgeRowsHtml(rows: readonly RuneCardForgeRow[], cardRuneId: string | null): string {
    if (rows.length === 0) return '';
    return `<div class="c-forge">${rows
        .map((row) => {
            // omit this card's own rune — assume it's already "in hand"; show
            // only the extras, but keep the old trio layout: empty left slot,
            // first extra under spell center, second on the right (outer up)
            let skippedSelf = false;
            const extras = row.ingredients.filter((ing) => {
                if (!skippedSelf && cardRuneId && ing.itemId === cardRuneId) {
                    skippedSelf = true;
                    return false;
                }
                return true;
            });
            const miss = (ing: (typeof extras)[number] | null) =>
                ing
                    ? iconHtml(ing.icon, `c-forge-miss${ing.owned ? ' owned' : ' need'}`)
                    : `<span class="c-forge-miss ghost" aria-hidden="true"></span>`;
            const under =
                extras.length > 0
                    ? `<div class="c-forge-missing trio">${miss(null)}${miss(extras[0] ?? null)}${miss(extras[1] ?? null)}</div>`
                    : '';
            const kind = row.ready ? 'bake' : 'path';
            // tip still lists every ingredient for the full recipe
            const ingIcons = row.ingredients.map((ing) => ing.icon).join(',');
            return (
                `<div class="c-forge-spell ${kind}" data-spell-tip="1" ` +
                `data-ttitle="${escapeAttr(row.spellName)}" ` +
                `data-tdesc="${escapeAttr(row.spellDesc)}" ` +
                `data-ticon="${escapeAttr(row.spellIcon)}" ` +
                `data-forge-ings="${escapeAttr(ingIcons)}">` +
                `${iconHtml(row.spellIcon, 'c-forge-spell-ico')}` +
                under +
                `</div>`
            );
        })
        .join('')}</div>`;
}

/**
 * Inner face HTML for a between-round card (no outer button/wrapper).
 * Same markup in-game and on the homepage.
 */
export function roundCardFaceHtml(c: RoundCard, opts: RoundCardFaceOpts = {}): string {
    if (c.value !== undefined) return giftFaceHtml(c, opts);
    const icon = roundCardIcon(c, BASE_TYPES);
    const runeId = c.items?.length === 1 ? c.items[0]! : null;
    const forgeRows = runeId
        ? forgeRecipesForRuneCard(BASE_TYPES, runeId, opts.ownedItemIds ?? [], opts.forgePool ?? 'all')
        : [];
    const text = roundCardText(c, BASE_TYPES);
    const subtitle = opts.catalog ? catalogExtras(c).join(' · ') : text.subtitle;
    return (
        (icon ? `<div class="c-portrait">${iconHtml(icon, 'c-portrait-ico')}</div>` : '') +
        `<div class="c-title">${escapeHtml(text.title)}</div>` +
        (subtitle ? `<div class="c-units">${escapeHtml(subtitle)}</div>` : '') +
        `<div class="c-desc">${escapeHtml(text.description)}</div>` +
        forgeRowsHtml(forgeRows, runeId) +
        `<div class="c-cost${c.cost > 0 ? '' : ' free'}">${c.cost > 0 ? moneyHtml(c.cost) : t('hud:free', { defaultValue: 'Free' })}</div>`
    );
}

/**
 * A round gift: its kind on a strip of cloth, a picture on the parchment (the unit
 * or the runes / spells large, each with its level as the bag and the details pane show it), its name, and
 * what is left to pay (0 when the gift covers it). What it does is in the tooltips.
 */
function giftFaceHtml(c: RoundCard, opts: RoundCardFaceOpts): string {
    const kind = roundCardKind(c);
    const plural = (c.items ?? c.tactics ?? []).length > 1;
    const kindName =
        kind === 'unit' ? t('hud:unit') : kind === 'rune' ? term(plural ? 'runes' : 'rune') : term(plural ? 'spells' : 'spell');
    return (
        `<div class="g-kind g-${kind}">${escapeHtml(kindName)}</div>` +
        (kind === 'unit' ? unitGiftHtml(c, opts) : partsGiftHtml(c, kind)) +
        `<div class="g-price">${moneyHtml(c.cost)}</div>`
    );
}

function unitGiftHtml(c: RoundCard, opts: RoundCardFaceOpts): string {
    const typeId = c.units![0]!;
    const type = BASE_TYPES.byId(typeId);
    const art = opts.unitArt?.(typeId);
    const count = c.units!.length;
    const level = c.unitLevel ?? 1;
    const tint = levelTintCss(level);
    return (
        `<div class="g-art g-unit">` +
        (art ? `<div class="g-pic" style="background-image:${cssUrl(art)}"></div>` : '') +
        // the level stamp of the details pane
        (tint
            ? `<div class="lvl-big" style="--lvl:${tint}"><span class="lvl-cap">${escapeHtml(t('hud:lvlCap'))}</span><span class="lvl-num">${level}</span></div>`
            : '') +
        `</div>` +
        `<div class="c-title">${count}× ${escapeHtml(unitName(typeId, type?.name))}</div>`
    );
}

function partsGiftHtml(c: RoundCard, kind: string): string {
    const text = roundCardText(c, BASE_TYPES);
    const parts = text.parts;
    const medals = parts.map((p) => {
        const tint = levelTintCss(p.level);
        return (
            `<span class="g-medal" data-spell-tip="1" data-ttitle="${escapeAttr(p.name)}" data-tdesc="${escapeAttr(p.text)}" data-ticon="${escapeAttr(p.icon ?? '')}"${tint ? ` style="--rune-lvl:${tint}"` : ''}>${p.icon ? iconHtml(p.icon, 'g-medal-ico') : ''}` +
            // the level mark runes have in the bag
            (tint ? `<span class="rune-lvl">${p.level}</span>` : '') +
            `</span>`
        );
    });
    // an offer never holds the same rune twice; a spell is kept, not used up, so it has no count
    const count = kind === 'rune' ? '1× ' : '';
    return (
        `<div class="g-art g-${kind} n${parts.length}">${medals.join('')}</div>` +
        `<div class="c-title">${parts.map((p) => `<div>${count}${escapeHtml(p.name)}</div>`).join('')}</div>`
    );
}
