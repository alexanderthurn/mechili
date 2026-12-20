/**
 * The Komtur's story as a comic — the About window's Story page (src/ui/storyComic.ts).
 *
 * Layout only: which picture each page shows and where its text sits. The words are
 * translatable and live apart from the code, in locales/<lang>/story.json (English
 * first; a language without the file, or without a key, falls back to English). The
 * module, the words and the pictures load only when the page is opened.
 *
 * Pictures: assets/lore/komtur/<image>.webp — square, about 1024 px, cropped to the
 * painted area.
 *
 * Positions are percent of the square picture: a caption (narration box) sits in a
 * corner or across the top / bottom, `w` wide; a bubble's box starts at x, y, `w`
 * wide, its tail points at `to` (the speaker's mouth).
 *
 * Source: Jeremias Gotthelf, "Die schwarze Spinne" (1842). Melodan's changes: oaks
 * instead of beeches, and the end: the spider freed for good with the valley's lesser
 * nobles (the game's commanders) at the table, and the Komtur back from the dead — he
 * spares whoever gives him oaks, the oaks are few, so the lords fight each other.
 */

export type CaptionAt = 'top' | 'bottom' | 'top-left' | 'top-right' | 'bottom-left' | 'bottom-right';

export interface ComicCaption {
    /** key in story.json */
    key: string;
    at: CaptionAt;
    /** width, percent of the picture (default: 'top' / 'bottom' run across, a corner 46) */
    w?: number;
}

export interface ComicBubble {
    key: string;
    x: number;
    y: number;
    w: number;
    /** where the tail points */
    to: readonly [number, number];
}

export interface ComicPage {
    /** file under assets/lore/komtur/, no extension — none: a text page */
    image?: string;
    captions: readonly ComicCaption[];
    bubbles?: readonly ComicBubble[];
}

export const KOMTUR_COMIC: readonly ComicPage[] = [
    {
        image: '01-christening',
        captions: [{ key: 'p1', at: 'bottom' }],
        bubbles: [{ key: 'p1say', x: 20, y: 3, w: 38, to: [61, 40] }],
    },
    { image: '02-commandery', captions: [{ key: 'p2', at: 'top-left', w: 38 }] },
    {
        image: '03-komtur',
        captions: [{ key: 'p3', at: 'top-left', w: 40 }],
        bubbles: [{ key: 'p3say', x: 60, y: 4, w: 37, to: [53, 22] }],
    },
    { image: '04-hundred-oaks', captions: [{ key: 'p4', at: 'bottom-left', w: 48 }] },
    {
        image: '05-green-hunter',
        captions: [{ key: 'p5', at: 'top-right', w: 50 }],
        bubbles: [{ key: 'p5say', x: 50, y: 44, w: 40, to: [37, 28] }],
    },
    { image: '06-christine', captions: [{ key: 'p6', at: 'bottom' }] },
    // the devil cheated: the newborn baptised inside, the green hunter raging at the door
    {
        image: '06b-cheated',
        captions: [{ key: 'p7', at: 'top-left', w: 44 }],
        bubbles: [{ key: 'p7say', x: 67, y: 24, w: 31, to: [57, 29] }],
    },
    { image: '07-the-spot', captions: [{ key: 'p7b', at: 'bottom-right', w: 46 }] },
    { image: '08-black-spider', captions: [{ key: 'p8', at: 'top-right', w: 46 }] },
    { image: '09-castle-falls', captions: [{ key: 'p9', at: 'bottom' }] },
    { image: '10-window-post', captions: [{ key: 'p10', at: 'bottom-right', w: 66 }] },
    {
        image: '11-released',
        captions: [
            { key: 'p11', at: 'top-left', w: 46 },
            { key: 'p11b', at: 'bottom-right', w: 42 },
        ],
    },
    // the ending: the Komtur back from the dead, watching the lords fight over his oaks —
    // why they fight each other (the 1v1 / 2v2), and why he comes (the Komtur mode)
    {
        image: '12-war',
        captions: [
            { key: 'end', at: 'top-right', w: 56 },
            { key: 'end2', at: 'bottom' },
        ],
    },
];

/** under the last panel: where the story comes from */
export const COMIC_SOURCE_KEY = 'source';

/** the pictures that exist, by name — URLs only: a picture loads when its page is shown */
const PICTURES: ReadonlyMap<string, string> = new Map(
    Object.entries(
        import.meta.glob('../../assets/lore/komtur/*.{webp,jpg,jpeg,png}', { query: '?url', import: 'default', eager: true }) as Record<
            string,
            string
        >,
    ).map(([path, url]) => [path.slice(path.lastIndexOf('/') + 1).replace(/\.[^.]+$/, ''), url]),
);

/** a page's picture URL, or null (a text page, or the picture isn't there) */
export function pictureUrl(page: ComicPage): string | null {
    return page.image ? (PICTURES.get(page.image) ?? null) : null;
}


const WORDS = import.meta.glob('../../locales/*/story.json', { import: 'default' }) as Record<
    string,
    () => Promise<Record<string, string>>
>;

/** the comic's words in `lang`, English under every key it lacks */
export async function loadComicWords(lang: string): Promise<Record<string, string>> {
    const load = async (l: string): Promise<Record<string, string>> => (await WORDS[`../../locales/${l}/story.json`]?.()) ?? {};
    const en = await load('en');
    return lang === 'en' ? en : { ...en, ...(await load(lang)) };
}
