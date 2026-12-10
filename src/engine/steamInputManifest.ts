/**
 * Melodan's Steam Input actions: what the game asks of a controller, not which button does it.
 * Steam binds them per controller (the official configuration made in Steam's configurator —
 * sticks, trackpads, gyro, back grips). Handed to Steam at start (steamInput.ts).
 */

/** the one action set (the game decides by phase what each action does) */
export const STEAM_ACTION_SET = 'Play';

/** stick-like actions: a value -1…1 per axis while held */
export const STEAM_STICKS = ['cursor', 'camera'] as const;
/** mouse-like actions (a trackpad as mouse): movement, in pixels */
export const STEAM_MOUSE = ['cursor_pad', 'camera_pad'] as const;
/** triggers: 0…1 */
export const STEAM_TRIGGERS = ['zoom_in', 'zoom_out'] as const;
/** buttons, in the standard pad's order of the buttons they stand for (GamepadCursor reads them so) */
export const STEAM_BUTTONS = [
    'select', // 0 A
    'cancel', // 1 B
    'rotate', // 2 X
    'end_deploy', // 3 Y (hold)
    'turn_left', // 4 LB
    'turn_right', // 5 RB (hold: the camera stick turns the view)
    '', // 6 LT (zoom_out)
    '', // 7 RT (zoom_in)
    'reset_view', // 8 Back
    'menu', // 9 Start
    'prev_pack', // 10 L3
    'next_pack', // 11 R3
    'nav_up', // 12
    'nav_down', // 13
    'nav_left', // 14
    'nav_right', // 15
] as const;

const TITLES: Record<string, { en: string; de: string }> = {
    Set_Play: { en: 'Play', de: 'Spielen' },
    cursor: { en: 'Move the cursor', de: 'Cursor bewegen' },
    camera: { en: 'Move the camera (with Turn held: turn it)', de: 'Kamera bewegen (mit „Drehen rechts“ gehalten: drehen)' },
    cursor_pad: { en: 'Cursor (trackpad, mouse-like)', de: 'Cursor (Trackpad, wie eine Maus)' },
    camera_pad: { en: 'Grab and move the camera (trackpad)', de: 'Kamera greifen und schieben (Trackpad)' },
    zoom_in: { en: 'Zoom in', de: 'Hineinzoomen' },
    zoom_out: { en: 'Zoom out', de: 'Herauszoomen' },
    select: { en: 'Select / place / press', de: 'Wählen / platzieren / drücken' },
    cancel: { en: 'Cancel / back', de: 'Abbrechen / zurück' },
    rotate: { en: 'Rotate the pack', de: 'Einheit drehen' },
    end_deploy: { en: 'End deployment (hold)', de: 'Aufstellung beenden (halten)' },
    turn_left: { en: 'Turn the view left', de: 'Ansicht links drehen' },
    turn_right: { en: 'Turn the view right (hold: turn with the camera stick)', de: 'Ansicht rechts drehen (halten: mit dem Kamera-Stick drehen)' },
    reset_view: { en: 'Reset the view', de: 'Ansicht zurücksetzen' },
    menu: { en: 'Menu', de: 'Menü' },
    prev_pack: { en: 'Pack to the left (battle: slower)', de: 'Einheit links (Kampf: langsamer)' },
    next_pack: { en: 'Pack to the right (battle: faster)', de: 'Einheit rechts (Kampf: schneller)' },
    nav_up: { en: 'Buttons: up', de: 'Knöpfe: hoch' },
    nav_down: { en: 'Buttons: down', de: 'Knöpfe: runter' },
    nav_left: { en: 'Buttons: left', de: 'Knöpfe: links' },
    nav_right: { en: 'Buttons: right', de: 'Knöpfe: rechts' },
};

const q = (s: string) => `"${s.replace(/"/g, '\\"')}"`;

/** the game_actions .vdf Steam reads */
export function steamInputManifest(): string {
    const stick = (name: string, mode: string) =>
        `\t\t\t\t${q(name)}\n\t\t\t\t{\n\t\t\t\t\t"title"\t${q(`#${name}`)}\n\t\t\t\t\t"input_mode"\t${q(mode)}\n\t\t\t\t}\n`;
    const plain = (name: string) => `\t\t\t\t${q(name)}\t${q(`#${name}`)}\n`;
    const loc = (lang: 'en' | 'de') =>
        Object.entries(TITLES)
            .map(([k, v]) => `\t\t\t${q(k)}\t${q(v[lang])}\n`)
            .join('');
    return (
        `"In Game Actions"\n{\n\t"actions"\n\t{\n\t\t${q(STEAM_ACTION_SET)}\n\t\t{\n` +
        `\t\t\t"title"\t"#Set_Play"\n` +
        `\t\t\t"StickPadGyro"\n\t\t\t{\n` +
        STEAM_STICKS.map((n) => stick(n, 'joystick_move')).join('') +
        STEAM_MOUSE.map((n) => stick(n, 'absolute_mouse')).join('') +
        `\t\t\t}\n` +
        `\t\t\t"AnalogTrigger"\n\t\t\t{\n` +
        STEAM_TRIGGERS.map(plain).join('') +
        `\t\t\t}\n` +
        `\t\t\t"Button"\n\t\t\t{\n` +
        STEAM_BUTTONS.filter(Boolean).map(plain).join('') +
        `\t\t\t}\n\t\t}\n\t}\n` +
        `\t"localization"\n\t{\n\t\t"english"\n\t\t{\n${loc('en')}\t\t}\n\t\t"german"\n\t\t{\n${loc('de')}\t\t}\n\t}\n}\n`
    );
}
