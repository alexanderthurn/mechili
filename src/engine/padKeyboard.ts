import { steam } from 'steam-electron-build/native';

/**
 * A text field chosen with the controller: Steam's on-screen keyboard over it (Steam shows one in
 * Big Picture, on the Deck, or with a controller in use). Outside Steam nothing happens — the
 * field is focused for a real keyboard.
 */
export function openPadKeyboard(el: HTMLInputElement | HTMLTextAreaElement): void {
    if (!steam.isAvailable()) return;
    const r = el.getBoundingClientRect();
    void steam
        .showFloatingKeyboard({ x: r.left, y: r.top, width: r.width, height: r.height }, el instanceof HTMLTextAreaElement)
        .catch(() => false);
}
