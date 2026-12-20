/**
 * The Komtur's legend as a comic page (the About window's Story page, and story.html) — every
 * panel side by side in a grid, read left to right, top to bottom, scrolled down. Each
 * panel is a square picture with its narration boxes and speech bubbles laid over it
 * as HTML (translatable).
 *
 * Layout from src/lore/komturStory.ts, words from locales/<lang>/story.json. Loaded
 * with its module only when the Story page is opened; the pictures load lazily as
 * their panels scroll near.
 */
import './storyComic.css';
import logoUrl from '../../assets/ui/logo.webp?url';
import { escapeHtml as esc } from './escapeHtml';
import { COMIC_SOURCE_KEY, KOMTUR_COMIC, loadComicWords, pictureUrl, type ComicPage } from '../lore/komturStory';

const SVG_NS = 'http://www.w3.org/2000/svg';

/** a way out after the last panel: a key in story.json, and where it goes */
export interface ComicExit {
    key: string;
    href?: string;
    onClick?: () => void;
    /** the quieter second button */
    alt?: boolean;
    /** a small icon before the words (the Steam logo) */
    icon?: string;
}

/**
 * the comic into `into` (the game's Story pane, the website's story page), in `lang`
 * (English where it has no words); returns a disposer. Nothing of the game's own runs here
 * — the website loads it without the game.
 */
export async function mountStoryComic(into: HTMLElement, lang: string, exits: readonly ComicExit[] = []): Promise<() => void> {
    const words = await loadComicWords(lang);
    // **name** in story.json bolds a name (the Komtur, the Melodan)
    const say = (key: string): string => esc(words[key] ?? '').replace(/\*\*(.+?)\*\*/g, '<b>$1</b>').replace(/\n/g, '<br>');

    const panelHtml = (p: ComicPage, n: number): string => {
        const url = pictureUrl(p);
        // a panel with no picture at all: the words alone on black
        const bare = !p.image;
        return (
            `<div class="cm-panel${bare ? ' cm-bare' : ''}" data-n="${n}">` +
            (url ? `<img class="cm-img" src="${esc(url)}" alt="" loading="lazy" decoding="async" draggable="false">` : `<div class="cm-blank"></div>`) +
            `<svg class="cm-tails" viewBox="0 0 100 100"></svg>` +
            p.captions
                .map((c) => {
                    const w = c.w ?? (c.at === 'top' || c.at === 'bottom' ? undefined : 46);
                    return `<div class="cm-cap cm-${c.at}${bare ? ' cm-text' : ''}"${w ? ` style="width:${w}%"` : ''}>${say(c.key)}</div>`;
                })
                .join('') +
            (p.bubbles ?? [])
                .map((b, i) => `<div class="cm-bubble" data-b="${i}" style="left:${b.x}%;top:${b.y}%;width:${b.w}%">${say(b.key)}</div>`)
                .join('') +
            `</div>`
        );
    };

    // the last cell: the logo and the way out
    const outroHtml = (): string =>
        exits.length === 0
            ? ''
            : `<div class="cm-outro">` +
              `<img class="cm-outro-logo" src="${esc(logoUrl)}" alt="Melodan" loading="lazy" decoding="async" draggable="false">` +
              `<div class="cm-outro-btns">` +
              exits
                  .map((x, i) =>
                      x.href
                          ? `<a class="cm-outro-btn${x.alt ? ' alt' : ''}" href="${esc(x.href)}" data-exit="${i}"${/^https?:/.test(x.href) ? ' target="_blank" rel="noopener noreferrer"' : ''}>${x.icon ? `<img class="cm-outro-icon" src="${esc(x.icon)}" alt="" draggable="false">` : ''}${say(x.key)}</a>`
                          : `<button type="button" class="cm-outro-btn${x.alt ? ' alt' : ''}" data-exit="${i}">${say(x.key)}</button>`,
                  )
                  .join('') +
              `</div></div>`;

    into.classList.add('cm-root');
    into.innerHTML =
        `<div class="cm-sheet">${KOMTUR_COMIC.map(panelHtml).join('')}${outroHtml()}</div>` +
        `<p class="cm-source">${say(COMIC_SOURCE_KEY)}</p>`;

    /** a panel's bubble tails: a wedge from the bubble's edge nearest the speaker to the speaker's mouth */
    // Worked in pixels: the bubble's rounded corners and its border are px, so a tail placed in
    // percent can land in a corner (beside the bubble, its base showing) on a small panel.
    const drawTails = (panel: HTMLElement): void => {
        const p = KOMTUR_COMIC[Number(panel.dataset.n)]!;
        const svg = panel.querySelector<SVGSVGElement>('.cm-tails')!;
        svg.replaceChildren();
        const box = panel.getBoundingClientRect();
        if (box.width === 0) return;
        svg.setAttribute('viewBox', `0 0 ${box.width} ${box.height}`);
        for (const [i, b] of (p.bubbles ?? []).entries()) {
            const el = panel.querySelector<HTMLElement>(`.cm-bubble[data-b="${i}"]`);
            if (!el) continue;
            const r = el.getBoundingClientRect();
            const x0 = r.left - box.left;
            const x1 = r.right - box.left;
            const y0 = r.top - box.top;
            const y1 = r.bottom - box.top;
            const tx = (b.to[0] / 100) * box.width;
            const ty = (b.to[1] / 100) * box.height;
            const style = getComputedStyle(el);
            const radius = parseFloat(style.borderTopLeftRadius) || 0;
            // the base sits a little inside the bubble, under its border, so no seam shows
            const inset = (parseFloat(style.borderTopWidth) || 0) + 1;
            const half = Math.min(box.width * 0.03, (x1 - x0) / 6, (y1 - y0) / 4);
            // keep the base on the straight part of an edge, clear of the rounded corners
            const along = (v: number, lo: number, hi: number): number => {
                const a = lo + radius + half;
                const z = hi - radius - half;
                return a > z ? (lo + hi) / 2 : Math.min(Math.max(v, a), z);
            };
            let pts: string;
            if (ty > y1) {
                // from the bottom edge, as near above the mouth as the bubble reaches
                const cx = along(tx, x0, x1);
                pts = `${cx - half},${y1 - inset} ${cx + half},${y1 - inset} ${tx},${ty}`;
            } else if (ty < y0) {
                const cx = along(tx, x0, x1);
                pts = `${cx - half},${y0 + inset} ${cx + half},${y0 + inset} ${tx},${ty}`;
            } else {
                // level with the bubble: from its side
                const cy = along(ty, y0, y1);
                const ex = tx < x0 ? x0 + inset : x1 - inset;
                pts = `${ex},${cy - half} ${ex},${cy + half} ${tx},${ty}`;
            }
            const poly = document.createElementNS(SVG_NS, 'polygon');
            poly.setAttribute('points', pts);
            svg.appendChild(poly);
        }
    };

    into.addEventListener('click', (e) => {
        const btn = (e.target as HTMLElement).closest<HTMLElement>('[data-exit]');
        const exit = btn ? exits[Number(btn.dataset.exit)] : undefined;
        if (!exit?.onClick) return;
        e.preventDefault();
        exit.onClick();
    });

    // tails follow each panel's size (the grid reflows with the window) and each bubble's (its
    // words rewrap when the web font arrives, which leaves the panel as it was)
    const resize = new ResizeObserver((entries) => {
        const panels = new Set<HTMLElement>();
        for (const e of entries) {
            const panel = (e.target as HTMLElement).closest<HTMLElement>('.cm-panel');
            if (panel) panels.add(panel);
        }
        for (const panel of panels) drawTails(panel);
    });
    for (const panel of into.querySelectorAll<HTMLElement>('.cm-panel')) {
        if (!KOMTUR_COMIC[Number(panel.dataset.n)]!.bubbles?.length) continue;
        resize.observe(panel);
        for (const bubble of panel.querySelectorAll<HTMLElement>('.cm-bubble')) resize.observe(bubble);
    }
    return () => resize.disconnect();
}
