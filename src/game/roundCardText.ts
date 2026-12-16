/** A between-round card in words, in the current language: the offer and the list of past picks. */
import { itemDescription, itemName, roundCardDescription, roundCardTitle, roundCardUnitsLabel, t, tacticDescription, tacticName, unitName } from '../i18n';
import type { RoundCard } from './cards';
import type { TypeRegistry } from './content/typeRegistry';
import { elementalLevel } from './runeMix';

export interface RoundCardText {
    title: string;
    /** what is in it, under the title ('' = the title says it) */
    subtitle: string;
    description: string;
    /** the runes / spells in it, one by one (a unit card has none) */
    parts: { name: string; text: string; icon: string | undefined; level: number }[];
}

export function roundCardText(card: RoundCard, types: TypeRegistry): RoundCardText {
    // a catalog card has texts of its own; one made for a round (it has a value) is named by its contents
    if (card.value === undefined) {
        return {
            title: roundCardTitle(card.id, card.title),
            subtitle: roundCardUnitsLabel(card.id, card.unitsLabel),
            description: roundCardDescription(card.id, card.description),
            parts: [],
        };
    }
    const unitId = card.units?.[0];
    if (unitId) {
        const name = unitName(unitId, types.byId(unitId)?.name);
        const count = card.units!.length;
        const level = card.unitLevel ?? 1;
        return {
            title: count > 1 ? `${count}× ${name}` : name,
            subtitle: t('hud:cardUnitLevel', { n: level, defaultValue: `Level ${level}` }),
            description: '',
            parts: [],
        };
    }
    const parts = card.items
        ? card.items.map((id) => {
              const rune = types.rune(id);
              return { name: itemName(id, rune?.name), text: itemDescription(id, rune?.description, rune?.mods), icon: rune?.icon, level: elementalLevel(id) };
          })
        : (card.tactics ?? []).map((id) => {
              const spell = types.tactic(id);
              return { name: tacticName(id, spell?.name), text: tacticDescription(id, spell?.description), icon: spell?.icon, level: 0 };
          });
    return {
        title: parts.map((p) => p.name).join(' + '),
        subtitle: '',
        // two or three spells at once: their names say enough on one card
        description: card.tactics && parts.length > 1 ? '' : parts.map((p) => p.text).join(' '),
        parts,
    };
}
