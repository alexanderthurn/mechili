import { steam } from 'steam-electron-build/native';
import { prefs } from '../game/prefs';
import {
    STEAM_ACTION_SET,
    STEAM_BUTTONS,
    STEAM_EXTRA_BUTTONS,
    STEAM_MOUSE,
    STEAM_STICKS,
    STEAM_TRIGGERS,
    steamInputManifest,
} from './steamInputManifest';

/** a pad as GamepadCursor reads it (the browser's Gamepad, or Steam Input's actions laid out like one) */
export interface PadLike {
    readonly id: string;
    readonly axes: readonly number[];
    readonly buttons: readonly { pressed: boolean; value: number }[];
}

type Poll = {
    controllers: number;
    digital: Record<string, boolean>;
    analog: Record<string, { x: number; y: number }>;
    deltas: Record<string, { x: number; y: number }>;
};

/**
 * Steam Input API (Electron under Steam): the Steam Controller, the Deck and opted-in pads read
 * through Melodan's actions. Laid out as a standard pad (so all the controller logic stays one),
 * plus the trackpads' mouse-like movement. Off outside Steam, or with
 * `localStorage.mechiliSteamInput = '0'`.
 */
class SteamInputSource {
    private started = false;
    private ready = false;
    private polling = false;
    private last: Poll | null = null;
    private deltas = { cursorX: 0, cursorY: 0, cameraX: 0, cameraY: 0 };

    private start(): void {
        if (this.started) return;
        this.started = true;
        if (!steam.isAvailable()) return;
        try {
            if (localStorage.getItem('mechiliSteamInput') === '0') return;
        } catch {
            /* no storage: on */
        }
        void steam.input
            .init({
                manifest: steamInputManifest(),
                actionSet: STEAM_ACTION_SET,
                digital: [...STEAM_BUTTONS.filter(Boolean), ...STEAM_EXTRA_BUTTONS],
                analog: [...STEAM_STICKS, ...STEAM_MOUSE, ...STEAM_TRIGGERS],
            })
            .then((ok) => {
                this.ready = ok;
            })
            .catch(() => {});
    }

    /** per frame: ask for the next state (the answer lands a frame later) */
    tick(): void {
        this.start();
        if (!this.ready || this.polling) return;
        this.polling = true;
        void steam.input
            .poll()
            .then((p: Poll | null) => {
                // the controller coming and going (main.log)
                const had = (this.last?.controllers ?? 0) > 0;
                const has = (p?.controllers ?? 0) > 0;
                if (had !== has) console.warn(`[pad] steam input: ${has ? 'controller back' : p ? 'no controller' : 'no answer'}`);
                this.last = p;
                // (the trackpads swapped in the settings: each does the other's job)
                const swap = prefs().swapTrackpads;
                const c = p?.deltas[swap ? 'camera_pad' : 'cursor_pad'];
                const m = p?.deltas[swap ? 'cursor_pad' : 'camera_pad'];
                if (c) {
                    this.deltas.cursorX += c.x;
                    this.deltas.cursorY += c.y;
                }
                if (m) {
                    this.deltas.cameraX += m.x;
                    this.deltas.cameraY += m.y;
                }
            })
            .catch(() => {})
            .finally(() => {
                this.polling = false;
            });
    }

    /** the Steam controllers' state as one standard pad, or null with none in hand */
    pad(): PadLike | null {
        const p = this.last;
        if (!p || p.controllers === 0) return null;
        const stick = (name: string) => p.analog[name] ?? { x: 0, y: 0 };
        const cursor = stick('cursor');
        const camera = stick('camera');
        const zoomOut = stick('zoom_out').x;
        const zoomIn = stick('zoom_in').x;
        // Steam's sticks are y-up; the standard pad is y-down
        const axes = [cursor.x, -cursor.y, camera.x, -camera.y];
        const buttons = STEAM_BUTTONS.map((name, i) => {
            const value = i === 6 ? zoomOut : i === 7 ? zoomIn : name && p.digital[name] ? 1 : 0;
            return { pressed: value > 0.5, value };
        });
        return { id: 'Steam Input', axes, buttons };
    }

    /** the buttons a standard pad lacks (the back grips), pressed or not */
    extraButtons(): Record<string, boolean> {
        const p = this.last;
        const out: Record<string, boolean> = {};
        if (!p || p.controllers === 0) return out;
        for (const name of STEAM_EXTRA_BUTTONS) out[name] = p.digital[name] === true;
        return out;
    }

    /** the trackpads' movement since the last call (pixels) */
    takeDeltas(): { cursorX: number; cursorY: number; cameraX: number; cameraY: number } {
        const d = this.deltas;
        this.deltas = { cursorX: 0, cursorY: 0, cameraX: 0, cameraY: 0 };
        return d;
    }

    /** a short haptic tick (Steam Controller / Deck trackpads) */
    haptic(side: 'left' | 'right' | 'both', intensity: number): void {
        if (!this.ready || !this.last?.controllers) return;
        void steam.input.haptic(side, intensity).catch(() => {});
    }

    /** Steam's binding overlay for the controller in hand; false when there is none */
    bindingPanel(): Promise<boolean> {
        return this.ready ? steam.input.bindingPanel() : Promise.resolve(false);
    }
}

export const steamInput = new SteamInputSource();
