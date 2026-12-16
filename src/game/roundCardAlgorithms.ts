/**
 * Between-round card modes: match config stores only an id; a mode says in
 * which rounds cards are dealt. What is dealt, and how it grows with the
 * rounds, is the same for all of them (roundGifts.ts).
 */

import { t } from '../i18n';
import type { RoundCard } from './cards';
import { drawGiftOffer, type GiftOfferContext } from './roundGifts';

export abstract class RoundCardAlgorithm {
    abstract readonly id: string;
    /** Full select-option text (name + what the player gets). */
    abstract describe(): string;
    abstract shouldOffer(round: number): boolean;

    drawOffer(round: number, ctx: GiftOfferContext): RoundCard[] {
        return this.shouldOffer(round) ? drawGiftOffer(round, ctx) : [];
    }
}

/** No between-round offers. */
class OffRoundCards extends RoundCardAlgorithm {
    readonly id = 'off';
    describe(): string {
        return t('settings:cardsOff', { defaultValue: 'Off — no between-round cards' });
    }
    shouldOffer(): boolean {
        return false;
    }
}

/** A present every round from round 2. */
class GiftsEveryRound extends RoundCardAlgorithm {
    readonly id = 'gifts';
    describe(): string {
        return t('settings:cardsGifts', {
            defaultValue: 'Every round — a present from round 2 on: units, runes or spells, growing each round',
        });
    }
    shouldOffer(round: number): boolean {
        return round >= 2;
    }
}

/** The same presents, on even rounds only. */
class GiftsEveryOtherRound extends RoundCardAlgorithm {
    readonly id = 'gifts-spare';
    describe(): string {
        return t('settings:cardsGiftsSpare', {
            defaultValue: 'Every other round — the same presents in rounds 2, 4, 6, …',
        });
    }
    shouldOffer(round: number): boolean {
        return round >= 2 && round % 2 === 0;
    }
}

export const DEFAULT_ROUND_CARD_PRESET_ID = 'off';

export const ROUND_CARD_ALGORITHMS: readonly RoundCardAlgorithm[] = [
    new OffRoundCards(),
    new GiftsEveryRound(),
    new GiftsEveryOtherRound(),
];

/** modes of before (saved rooms, scenarios), as what they are now */
const FORMER_IDS: Readonly<Record<string, string>> = {
    full: 'gifts',
    'runes-every': 'gifts',
    'runes-spare': 'gifts-spare',
};

export function roundCardAlgorithmById(id: string | undefined | null): RoundCardAlgorithm {
    const now = FORMER_IDS[id ?? ''] ?? id;
    const found = ROUND_CARD_ALGORITHMS.find((a) => a.id === now);
    return found ?? ROUND_CARD_ALGORITHMS.find((a) => a.id === DEFAULT_ROUND_CARD_PRESET_ID)!;
}
