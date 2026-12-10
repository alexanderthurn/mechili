/**
 * Controller button glyphs: the letters / symbols a button carries on the pad in hand, for the
 * prompts in the HUD (`.gp-glyph[data-gp]` spans). Xbox-style for everything but a PlayStation
 * pad (a Steam Controller reaches the game through Steam Input as an Xbox pad, and has the
 * same face letters anyway).
 */

export type PadButton = 'a' | 'b' | 'x' | 'y' | 'l3' | 'r3' | 'dpad' | 'dup' | 'ddown' | 'dleft' | 'dright' | 'start' | 'back' | 'lb' | 'rb' | 'lt' | 'rt';
export type PadFamily = 'xbox' | 'playstation';

const GLYPHS: Record<PadFamily, Record<PadButton, string>> = {
    xbox: { a: 'A', b: 'B', x: 'X', y: 'Y', l3: 'L3', r3: 'R3', dpad: '✚', dup: '▲', ddown: '▼', dleft: '◀', dright: '▶', start: '☰', back: '⧉', lb: 'LB', rb: 'RB', lt: 'LT', rt: 'RT' },
    playstation: { a: '✕', b: '○', x: '□', y: '△', l3: 'L3', r3: 'R3', dpad: '✚', dup: '▲', ddown: '▼', dleft: '◀', dright: '▶', start: '☰', back: '⧉', lb: 'L1', rb: 'R1', lt: 'L2', rt: 'R2' },
};

let inHand: string | null = null;

/** the pad last used (several can be connected at once) — its glyphs are the ones shown */
export function notePadInHand(id: string): void {
    inHand = id;
}

const isPlayStation = (id: string) => /054c|playstation|dualsense|dualshock|wireless controller/i.test(id);

/** the family of the pad in hand, else of the first one connected (Xbox when none or unknown) */
export function padFamily(): PadFamily {
    // Steam Input (Steam Controller, Deck): A/B/X/Y
    if (inHand === 'Steam Input') return 'xbox';
    const pads = [...(navigator.getGamepads?.() ?? [])].filter((p): p is Gamepad => !!p?.connected);
    const pad = pads.find((p) => p.id === inHand) ?? pads[0];
    return pad && isPlayStation(pad.id) ? 'playstation' : 'xbox';
}

export function glyph(button: PadButton, family: PadFamily = padFamily()): string {
    return GLYPHS[family][button];
}

/** a glyph chip's markup (styled by .gp-glyph; shown only while the controller is in use) */
export function glyphHtml(button: PadButton, family: PadFamily = padFamily()): string {
    return `<span class="gp-glyph" data-gp="${button}">${glyph(button, family)}</span>`;
}

/** every glyph chip on the page to the pad in hand (a PlayStation pad plugged in after an Xbox one) */
export function refreshGlyphs(root: ParentNode = document): void {
    const family = padFamily();
    for (const el of root.querySelectorAll<HTMLElement>('.gp-glyph[data-gp]')) {
        const text = glyph(el.dataset.gp as PadButton, family);
        if (el.textContent !== text) el.textContent = text;
    }
}
