/**
 * One flag per language, for pickers short on room (the story page's header on a phone).
 * Flags name countries, not languages, so a pick is a convention, not a claim: English the
 * UK, Spanish Spain and Latin America Mexico, Portuguese Portugal and Brazil, Arabic Saudi
 * Arabia, Traditional Chinese Taiwan. Emoji: phones draw them; Windows shows the two
 * letters (DE, FR …) instead, which still reads.
 */
import type { LanguageId } from './languages';

const REGION: Record<LanguageId, string> = {
    en: 'GB',
    de: 'DE',
    fr: 'FR',
    it: 'IT',
    ko: 'KR',
    es: 'ES',
    'es-419': 'MX',
    zh: 'CN',
    'zh-Hant': 'TW',
    ru: 'RU',
    th: 'TH',
    ja: 'JP',
    pt: 'PT',
    pl: 'PL',
    da: 'DK',
    nl: 'NL',
    fi: 'FI',
    nb: 'NO',
    sv: 'SE',
    hu: 'HU',
    cs: 'CZ',
    ro: 'RO',
    tr: 'TR',
    ar: 'SA',
    'pt-BR': 'BR',
    bg: 'BG',
    el: 'GR',
    uk: 'UA',
    vi: 'VN',
    id: 'ID',
    ms: 'MY',
};

/** the language's flag as an emoji (two regional-indicator letters) */
export function languageFlag(id: LanguageId): string {
    return [...REGION[id]].map((c) => String.fromCodePoint(0x1f1e6 + c.charCodeAt(0) - 65)).join('');
}
