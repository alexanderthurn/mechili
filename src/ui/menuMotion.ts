import { cssUrl } from './iconAtlas';
import { onPrefsChange } from '../game/prefs';
import { createMenuScene, type MenuScene } from './menuScene';
import { stopEndWeather, uiFxLevel } from './uiFx';

/**
 * Main-menu motion: the panel and its buttons arriving, the parchment
 * growing / shrinking between screens, and the painting's slow zoom.
 * Styles in styles/menuStyles.ts (`m-arrive`, `is-arriving`, `m-backdrop-zoom`). Tweak live:
 * - stagger: ms between two buttons arriving; staggerMax caps a long list
 * - resizeMs: the panel's height change between two screens
 */
export const MENU_MOTION = {
    stagger: 40,
    staggerMax: 360,
    resizeMs: 280,
} as const;

const EASE_OUT = 'cubic-bezier(0.2, 0.8, 0.2, 1)';

export function prefersReducedMotion(): boolean {
    return typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches;
}

/** the screen's rows rise in one after another */
export function staggerMenuView(view: HTMLElement, delayMs = 0): void {
    if (prefersReducedMotion()) return;
    const rows = [...view.children].filter(
        (el): el is HTMLElement => el instanceof HTMLElement && el.offsetParent !== null,
    );
    rows.forEach((row, i) => {
        row.style.animationDelay = `${delayMs + Math.min(i * MENU_MOTION.stagger, MENU_MOTION.staggerMax)}ms`;
        row.classList.remove('m-arrive');
        void row.offsetWidth;
        row.classList.add('m-arrive');
        row.addEventListener(
            'animationend',
            (e) => {
                if (e.target !== row) return;
                row.classList.remove('m-arrive');
                row.style.animationDelay = '';
            },
            { once: true },
        );
    });
}

let resizeAnim: Animation | null = null;
let resizeWatch: ResizeObserver | null = null;

function stopResize(menu: HTMLElement): void {
    resizeWatch?.disconnect();
    resizeWatch = null;
    resizeAnim?.cancel();
    resizeAnim = null;
    menu.classList.remove('is-resizing');
}

/** grow / shrink the panel from `fromHeight` to whatever its content needs now */
function resizeTo(menu: HTMLElement, fromHeight: number, ms: number): void {
    const toHeight = menu.getBoundingClientRect().height;
    if (!(fromHeight > 0 && toHeight > 0 && Math.abs(toHeight - fromHeight) > 2)) return;
    menu.classList.add('is-resizing');
    const anim = menu.animate([{ height: `${fromHeight}px` }, { height: `${toHeight}px` }], {
        duration: ms,
        easing: EASE_OUT,
    });
    resizeAnim = anim;
    anim.onfinish = () => {
        if (resizeAnim === anim) stopResize(menu);
    };
}

/**
 * Another screen in the panel: the parchment grows or shrinks from its old
 * height to the new one, and the new screen's rows rise in. Content that
 * changes size meanwhile (a lobby filling in, settings opening) re-aims the
 * growth from where it is instead of being squeezed until the end.
 */
export function animateMenuSwap(menu: HTMLElement, view: HTMLElement, fromHeight: number): void {
    if (prefersReducedMotion()) return;
    // an earlier swap still running: start from where it is now
    const from = resizeAnim ? menu.getBoundingClientRect().height : fromHeight;
    stopResize(menu);
    resizeTo(menu, from, MENU_MOTION.resizeMs);
    if (resizeAnim) {
        let lastH = view.getBoundingClientRect().height;
        resizeWatch = new ResizeObserver(() => {
            const h = view.getBoundingClientRect().height;
            if (Math.abs(h - lastH) < 1) return;
            lastH = h;
            const current = menu.getBoundingClientRect().height;
            const watch = resizeWatch;
            resizeAnim?.cancel();
            resizeAnim = null;
            resizeTo(menu, current, MENU_MOTION.resizeMs * 0.7);
            if (!resizeAnim) stopResize(menu);
            else resizeWatch = watch;
        });
        resizeWatch.observe(view);
    }
    staggerMenuView(view, 60);
}

/** the whole menu arriving: chips fade in, the panel settles, then its buttons */
export function playMenuArrival(chrome: HTMLElement, view: HTMLElement): void {
    if (prefersReducedMotion()) return;
    chrome.classList.remove('is-arriving');
    void chrome.offsetWidth;
    chrome.classList.add('is-arriving');
    window.setTimeout(() => chrome.classList.remove('is-arriving'), 1400);
    staggerMenuView(view, 220);
}

/**
 * The menu painting on its own layer: a slow zoom into one spot of the
 * painting and back out (theme `m-backdrop-zoom`). On UI effects "high" the
 * painting swaps for its mist-free version, drawn live with fog over it (menuScene.ts);
 * anywhere else — or without WebGL — the painting keeps its painted mist. Runs
 * only while the menu shows (`setLive`), so a match never pays for it.
 */
export function createMenuBackdrop(
    url: string,
    fogAssets?: { clearUrl: string; dataUrl: string; frontUrl: string; depthUrl: string },
): { el: HTMLElement; setLive(live: boolean): void } {
    const el = document.createElement('div');
    el.className = 'mechili-menu-backdrop';
    const img = document.createElement('div');
    img.className = 'm-backdrop-img';
    img.style.backgroundImage = cssUrl(url);
    el.append(img);
    let live = false;
    // the live fog: built the first time it's wanted (a machine on low never loads it)
    let fog: MenuScene | null = null;
    let fogFailed = false;
    let fogShown = false;
    let painted: HTMLElement | null = null;
    const syncFog = () => {
        const want = !!fogAssets && !fogFailed && uiFxLevel() === 'high';
        if (want && !fog) {
            fog = createMenuScene(
                { base: fogAssets!.clearUrl, data: fogAssets!.dataUrl, front: fogAssets!.frontUrl, depth: fogAssets!.depthUrl },
                // its first frame is drawn: the painted version may go
                () => {
                    fogShown = true;
                    syncFog();
                },
                // its WebGL context is gone: back to the painted version for good
                () => {
                    fogFailed = true;
                    fog?.el.remove();
                    fog = null;
                    fogShown = false;
                    syncFog();
                },
            );
            if (!fog) {
                fogFailed = true;
                return;
            }
            img.append(fog.el);
            // the painting with its painted mist on top: fades away as the live fog comes on
            painted = document.createElement('div');
            painted.className = 'm-backdrop-painted';
            painted.style.backgroundImage = cssUrl(url);
            img.append(painted);
        }
        const on = want && fogShown;
        painted?.classList.toggle('is-off', on);
        // the parallax camera moves it now: the slow zoom rests
        el.classList.toggle('has-fog', on);
        fog?.setLive(on && live);
    };
    onPrefsChange(syncFog);
    if (typeof matchMedia === 'function') {
        matchMedia('(prefers-reduced-motion: reduce)').addEventListener?.('change', syncFog);
    }
    return {
        el,
        setLive(on: boolean) {
            live = on;
            el.classList.toggle('is-live', on);
            if (on) stopEndWeather();
            syncFog();
        },
    };
}
