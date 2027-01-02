/**
 * Line icons for the correspondence windows, drawn here on a 24 × 24 grid: one colour (the
 * button's own text colour) and the same on every machine, unlike emoji characters.
 */
const PATHS = {
    ally: '<path d="M8.5 4 14 6v5c0 4-2.4 6.6-5.5 8C5.4 17.6 3 15 3 11V6z"/><path d="M14.5 4.6 21 6v5c0 4-2.4 6.6-5.5 8l-1.7-.9"/>',
    again: '<path d="M19.5 12a7.5 7.5 0 1 1-2.3-5.4"/><path d="M19.8 3.5v4.3h-4.3"/>',
    ai: '<path d="M5 12.5V10a7 7 0 0 1 14 0v2.5"/><path d="M5 12.5h14V17l-4.5 3.5h-5L5 17z"/><path d="M8 15.5h2.5M13.5 15.5H16M12 3v9.5"/>',
    bell: '<path d="M6 16.5V11a6 6 0 0 1 12 0v5.5l1.5 1.5h-15z"/><path d="M10 20.5h4M12 5V3"/>',
    bellOff: '<path d="M6 16.5V11a6 6 0 0 1 9.3-5M18 10.5v6l1.5 1.5H8"/><path d="M10 20.5h4M12 5V3M4 20 20 4"/>',
    copy: '<path d="M8.5 8.5h11v12h-11z"/><path d="M15.5 8.5v-5h-11v12h4"/>',
    ended: '<path d="M6 21V3"/><path d="M6 4h13v9H6M12.5 4v9M6 8.5h13"/>',
    flag: '<path d="M6 21V3"/><path d="M6 4.5c4-2 7 2 12.5 0v8.5c-5.5 2-8.5-2-12.5 0"/>',
    forward: '<path d="m4.5 6 7 6-7 6zM12.5 6l7 6-7 6z"/>',
    friends: '<circle cx="9" cy="8" r="3.5"/><path d="M2.5 19.5c0-4 2.8-6 6.5-6s6.5 2 6.5 6z"/><path d="M15.5 4.8a3.5 3.5 0 0 1 0 6.4M18 14.2c2.2.9 3.5 2.7 3.5 5.3h-3"/>',
    globe: '<circle cx="12" cy="12" r="8.5"/><path d="M3.5 12h17M12 3.5c5 5 5 12 0 17M12 3.5c-5 5-5 12 0 17"/>',
    hourglass: '<path d="M6 3.5h12M6 20.5h12"/><path d="M7.5 3.5c0 5 3.5 6 3.5 8.5s-3.5 3.5-3.5 8.5M16.5 3.5c0 5-3.5 6-3.5 8.5s3.5 3.5 3.5 8.5M9.5 18h5"/>',
    keep: '<path d="M4 4h13l3 3v13H4z"/><path d="M8 4v5h7V4M7.5 20v-6.5h9V20"/>',
    link: '<path d="M10 14a4 4 0 0 0 5.7 0l3.3-3.3A4 4 0 0 0 13.3 5L12 6.3"/><path d="M14 10a4 4 0 0 0-5.7 0L5 13.3A4 4 0 0 0 10.7 19l1.3-1.3"/>',
    lock: '<path d="M5.5 11h13v9.5h-13z"/><path d="M8 11V7.5a4 4 0 0 1 8 0V11M12 14.5v2.5"/>',
    lockBroken: '<path d="M5.5 11h13v9.5h-13z"/><path d="M8 11V7.5a4 4 0 0 1 8 0V11M9.5 13.5l5 4.5M14.5 13.5l-5 4.5"/>',
    lockOpen: '<path d="M5.5 11h13v9.5h-13z"/><path d="M8 11V6.5a4 4 0 0 1 7.6-1.7M12 14.5v2.5"/>',
    person: '<circle cx="12" cy="8" r="4"/><path d="M4.5 20.5c0-4.5 3.2-7 7.5-7s7.5 2.5 7.5 7z"/>',
    phone: '<path d="M7 3h10v18H7z"/><path d="M10.5 18h3M7 6h10"/>',
    seat: '<path d="M6 21V4.5C8 2.5 16 2.5 18 4.5V21"/><path d="M3.5 21h17M14.5 12v1.5"/>',
    settings: '<path d="M4 7h9M17 7h3M4 17h3M11 17h9"/><circle cx="15" cy="7" r="2"/><circle cx="9" cy="17" r="2"/>',
    swords: '<path d="M4 4l12 12M20 4 8 16M4 4v3l9.5 9.5M20 4v3l-9.5 9.5"/><path d="m13 19 6-6M11 19l-6-6M16.5 16.5 20 20M7.5 16.5 4 20"/>',
} as const;

export type LineIcon = keyof typeof PATHS;

/** the icon as an element, silent for screen readers: the button's text says it all */
export function lineIcon(name: LineIcon): HTMLElement {
    const icon = document.createElement('span');
    icon.className = 'line-icon';
    icon.setAttribute('aria-hidden', 'true');
    icon.innerHTML = `<svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" focusable="false">${PATHS[name]}</svg>`;
    return icon;
}
