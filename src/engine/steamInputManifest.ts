import manifestText from '../../steam_input/action_manifest.txt?raw';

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

/** buttons beyond the standard pad's (read by name, see SteamInputSource.extraButtons) */
export const STEAM_EXTRA_BUTTONS = [
    'prev_building', // upper right back grip (original Steam Controller: left grip)
    'next_building', // lower right back grip
] as const;

/**
 * the action manifest Steam reads (steam_input/action_manifest.txt — also shipped in the depot).
 * .txt, not .vdf: game-ci's Steam upload (CLI ≤ v0.1.77) drops every *.vdf from the depots.
 */
export function steamInputManifest(): string {
    return manifestText;
}
