import { steamInput, type PadLike } from './steamInput';
import { setPadHover } from './padHover';
import { notePadInHand } from './gamepadGlyphs';
import type { CameraRig } from './cameraRig';

const DEADZONE = 0.18;
const CURSOR_SPEED = 950; // px/s at full stick deflection (quadratic response)
const ORBIT_SPEED = 2.2; // rad/s, right stick fully over while RB is held
const PITCH_SPEED = 1.4;
/** crosshair pixels per trackpad pixel (Steam Input's cursor pad) */
const TRACKPAD_CURSOR = 1;
/** world units per trackpad pixel, per unit of zoom (the camera pad's grab) */
const TRACKPAD_CAMERA = 0.0025;
/** RB released within this without turning: a tap */
const RB_TAP_MS = 350;
const ZOOM_SPEED = 1.6; // exp factor/s at full trigger
const HIDE_AFTER_MS = 3500;
/** Y held this long ends the deployment (a tap must not) */
const END_DEPLOY_HOLD_MS = 500;
/** a mouse move this far (screen px) takes the crosshair along — less is jitter or a fake move */
const MOUSE_TAKEOVER_PX = 3;
/** how long after the last pad input a mouse move can't take the crosshair over */
const PAD_KEEPS_CURSOR_MS = 1500;
/** what D-pad focus can land on: the HUD's and the menus' controls */
const FOCUSABLE =
    'button, select, a[href], input[type="checkbox"], input[type="range"], input[type="text"], input:not([type]), textarea, [data-act], .shop-tile';
/** a control's kind: tag and data (classes change with its state) — the same after a re-render */
function focusKey(el: HTMLElement): string {
    const data = Object.entries(el.dataset)
        .filter(([k]) => !/^t(title|desc|rows)$/.test(k))
        .map(([k, v]) => `${k}=${v}`)
        .sort()
        .join('&');
    return `${el.tagName}|${data}`;
}

/** a selector for every control the D-pad can focus inside `scope` */
export function focusablesIn(scope: string): string {
    return FOCUSABLE.split(',')
        .map((s) => `${scope} ${s.trim()}`)
        .join(', ');
}
/** over a button the crosshair slows to this share of its speed, so it stops on it (aim assist) */
const BUTTON_FRICTION = 0.45;
/** what counts as a button under the crosshair for the friction */
const CLICKABLE = 'button, a[href], select, input, [data-act], .shop-tile';
/** standard-mapping D-pad buttons and the direction each one steps */
const DPAD: readonly [number, number, number][] = [
    [12, 0, -1],
    [13, 0, 1],
    [14, -1, 0],
    [15, 1, 0],
];
/** synthetic events carry this id — never a real pointer, cannot be captured */
const FAKE_POINTER_ID = 0x7fff;

/**
 * Console-RTS style virtual cursor for gamepads (Halo Wars pattern).
 *
 * The left stick moves a crosshair. Over HUD elements A is a plain DOM click;
 * on the battlefield hold A and drag to rubber-band select, or tap to click.
 * Synthetic PointerEvents (pointerType 'gamepad') feed the same placement
 * pipeline as mouse — ghost previews follow the pointermove stream. Right
 * stick orbits, triggers zoom toward the cursor,
 * LB/RB turn the right stick into camera pan, B cancels, X rotates,
 * Start opens the menu.
 */
export class GamepadCursor {
    /** set to false to ignore stick/button input (match intro) */
    enabled = true;
    onCancel: (() => void) | null = null;
    /** B while A is held: drops what the hold is doing (a line of walls); true when there was something */
    onCancelHold: (() => boolean) | null = null;
    onRotate: (() => void) | null = null;
    onMenu: (() => void) | null = null;
    /** real stick/button activity (drives the live input-mode switch) */
    onActivity: (() => void) | null = null;
    /**
     * Where the D-pad's first step lands when nothing is focused, per direction: the first usable
     * control of the first selector that has one — none, and that arrow does nothing. Null: the
     * step goes from the crosshair (the menus).
     */
    focusStart:
        | Partial<Record<'up' | 'down' | 'left' | 'right', readonly string[]>>
        | (() => Partial<Record<'up' | 'down' | 'left' | 'right', readonly string[]>> | null)
        | null = null;
    /** the camera must stay put (a paused match): sticks, triggers and shoulders leave it alone */
    cameraLocked = false;
    /** no camera to turn (the menus): the right stick moves the crosshair too */
    stickCursorOnly = false;
    /** Y held: End deployment (the editor's Test battle) */
    onEndDeploy: (() => void) | null = null;
    /** LB (1) / a tap on RB (-1): the camera back to its view from behind; again soon after, on / back through the views */
    onViewButton: ((step: 1 | -1) => void) | null = null;
    /** left stick click: the previous of your movable packs */
    onPrevPack: (() => void) | null = null;
    /** right stick click: the next of your movable packs */
    onNextPack: (() => void) | null = null;
    /** left / right back grip (Steam Input only): the previous / next of your main buildings */
    onPrevBuilding: (() => void) | null = null;
    onNextBuilding: (() => void) | null = null;
    /** A on a text field: a keyboard to type with (Steam's on-screen one) */
    onTextField: ((el: HTMLInputElement | HTMLTextAreaElement) => void) | null = null;

    private readonly el: HTMLDivElement;
    private x = 0;
    private y = 0;
    private visible = false;
    private lastActivity = 0;
    private prev: boolean[] = [];
    /** battlefield A held — pointerdown stays up until release for drag-select */
    private pointerDown = false;
    /** the control the D-pad stepped to (A presses it, B or the crosshair moving leave it) */
    private focused: HTMLElement | null = null;
    /** when Y went down, and whether that hold already fired */
    private yDownAt = 0;
    private yFired = false;
    /** where the real mouse last stood (screen px) */
    private lastMouse: { x: number; y: number } | null = null;
    /** the button under the crosshair last frame (a new one ticks) */
    private lastButton: Element | null = null;
    /** the focused control's kind and where it stood (to find it again after a re-render) */
    private focusAt: { key: string; x: number; y: number } | null = null;
    /** the back grips last frame (Steam Input's extra buttons) */
    private prevGrips: Record<string, boolean> = {};
    /** RB: when it went down, and whether the right stick turned the view meanwhile (then it's no tap) */
    private rbDownAt = 0;
    private rbTurned = false;

    constructor(
        private readonly surface: HTMLElement,
        private readonly rig: CameraRig,
    ) {
        this.el = document.createElement('div');
        this.el.className = 'mechili-gpcursor';
        for (const dir of ['n', 'e', 's', 'w'] as const) {
            const arrow = document.createElement('span');
            arrow.className = `gp-arrow gp-arrow-${dir}`;
            arrow.setAttribute('aria-hidden', 'true');
            this.el.appendChild(arrow);
        }
        // on the page itself, above every menu and dialog (they open on top of the game's wrapper)
        document.body.appendChild(this.el);
        window.addEventListener('pointermove', this.onMouseMove, { capture: true, passive: true });
    }

    /**
     * One pointer, not two: the real mouse (or a Steam trackpad set to mouse) carries the
     * crosshair along, so the stick goes on from where you last pointed and A clicks there.
     */
    private readonly onMouseMove = (e: PointerEvent): void => {
        if (!e.isTrusted || e.pointerType !== 'mouse') return;
        // the browser also sends moves for a mouse standing still (the page changing under it):
        // only a real move of a few pixels takes the crosshair along
        // (measured from where it last took over, so a slow real move adds up)
        const last = this.lastMouse;
        if (!last || Math.hypot(e.screenX - last.x, e.screenY - last.y) < MOUSE_TAKEOVER_PX) {
            this.lastMouse ??= { x: e.screenX, y: e.screenY };
            return;
        }
        this.lastMouse = { x: e.screenX, y: e.screenY };
        // the pad in use just now: a stray mouse move (a bumped mouse, a Steam layout that also
        // moves the pointer) doesn't take the crosshair and the focus away from it
        if (performance.now() - this.lastActivity < PAD_KEEPS_CURSOR_MS) return;
        const rect = this.surface.getBoundingClientRect();
        this.x = Math.min(Math.max(e.clientX - rect.left, 0), rect.width);
        this.y = Math.min(Math.max(e.clientY - rect.top, 0), rect.height);
        this.placeEl();
        // the mouse took over: the crosshair yields to the mouse pointer until the stick moves again
        if (this.visible) this.hide();
        this.setFocus(null);
        setPadHover(null, 0, 0);
    };

    update(dtSeconds: number): void {
        if (!this.enabled) {
            if (this.pointerDown) this.releasePointer();
            if (this.visible) this.hide();
            this.setFocus(null);
            setPadHover(null, 0, 0);
            return;
        }
        // every pad connected counts (a Steam Controller and a PlayStation pad side by side):
        // buttons from any of them, each stick axis from whichever pushes it furthest
        // (and the Steam Controller / Deck through Steam Input, laid out as one more pad)
        steamInput.tick();
        const pads: PadLike[] = [...(navigator.getGamepads?.() ?? [])].filter((p): p is Gamepad => !!p?.connected);
        const steamPad = steamInput.pad();
        if (steamPad) pads.push(steamPad);
        // the trackpads (Steam Input): the cursor pad moves the crosshair, the camera pad grabs the board
        const trackpads = steamInput.takeDeltas();
        if (pads.length === 0) {
            if (this.pointerDown) this.releasePointer();
            if (this.visible) this.hide();
            this.setFocus(null);
            setPadHover(null, 0, 0);
            return;
        }

        const dz = (v: number | undefined) => {
            const n = v ?? 0;
            return Math.abs(n) < DEADZONE ? 0 : n;
        };
        const axis = (i: number) => {
            let best = 0;
            for (const p of pads) {
                const v = dz(p.axes[i]);
                if (Math.abs(v) > Math.abs(best)) best = v;
            }
            return best;
        };
        const buttonValue = (i: number) => Math.max(0, ...pads.map((p) => p.buttons[i]?.value ?? 0));
        // the pad in hand: the last one that did anything (its glyphs are shown)
        for (const p of pads) {
            if (p.buttons.some((b) => b.pressed) || p.axes.some((v) => Math.abs(v) >= DEADZONE)) {
                notePadInHand(p.id);
                break;
            }
        }
        // in a match: the left stick is the cursor, the right stick moves over the map;
        // in the menus (no camera) either stick moves the cursor
        const lx = axis(0);
        const ly = axis(1);
        const rx = axis(2);
        const ry = axis(3);
        const leftWins = Math.hypot(lx, ly) > Math.hypot(rx, ry);
        const curX = !this.stickCursorOnly || leftWins ? lx : rx;
        const curY = !this.stickCursorOnly || leftWins ? ly : ry;
        const panX = this.stickCursorOnly ? 0 : rx;
        const panY = this.stickCursorOnly ? 0 : ry;
        const lt = buttonValue(6);
        const rt = buttonValue(7);
        const buttons = Math.max(...pads.map((p) => p.buttons.length));
        const pressed = Array.from({ length: buttons }, (_, i) => pads.some((p) => p.buttons[i]?.pressed === true));

        // the back grips (Steam Input actions only — a standard pad has no such buttons)
        const grips = steamInput.extraButtons();
        const active =
            Object.values(grips).some(Boolean) ||
            lx !== 0 ||
            ly !== 0 ||
            rx !== 0 ||
            ry !== 0 ||
            lt > 0.05 ||
            rt > 0.05 ||
            pressed.some(Boolean) ||
            trackpads.cursorX !== 0 ||
            trackpads.cursorY !== 0 ||
            trackpads.cameraX !== 0 ||
            trackpads.cameraY !== 0;
        const now = performance.now();
        if (active) {
            this.lastActivity = now;
            this.onActivity?.();
            if (!this.visible) this.show();
        } else if (this.visible && now - this.lastActivity > HIDE_AFTER_MS) {
            this.hide();
        }
        if (!this.visible) {
            this.prev = pressed;
            this.prevGrips = grips;
            return;
        }

        const rect = this.surface.getBoundingClientRect();
        // aim assist: over a button the crosshair slows down, so it stops on it
        let speed = CURSOR_SPEED;
        if (curX !== 0 || curY !== 0) {
            const under = document.elementFromPoint(rect.left + this.x, rect.top + this.y);
            if (under && under !== this.surface && !(under instanceof HTMLCanvasElement) && under.closest(CLICKABLE)) {
                speed *= BUTTON_FRICTION;
            }
        }
        // quadratic response: precise when nudged, fast when slammed
        // (a trackpad moves it like a mouse; in the menus the camera pad does too)
        const padX = trackpads.cursorX + (this.stickCursorOnly ? trackpads.cameraX : 0);
        const padY = trackpads.cursorY + (this.stickCursorOnly ? trackpads.cameraY : 0);
        const nx = this.x + curX * Math.abs(curX) * speed * dtSeconds + padX * TRACKPAD_CURSOR;
        const ny = this.y + curY * Math.abs(curY) * speed * dtSeconds + padY * TRACKPAD_CURSOR;
        const cx = Math.min(Math.max(nx, 0), rect.width);
        const cy = Math.min(Math.max(ny, 0), rect.height);
        if (cx !== this.x || cy !== this.y) {
            // the crosshair moves on: the D-pad's focus is left
            this.setFocus(null);
            this.x = cx;
            this.y = cy;
            this.placeEl();
            // ghost/tactic previews and drag-select track held A like mouse drag
            this.surface.dispatchEvent(
                this.pointerEvent('pointermove', rect, this.pointerDown ? 1 : 0),
            );
        }

        // the camera trackpad: grab the board and drag it (with Steam's trackball, it glides on)
        if (!this.cameraLocked && !this.stickCursorOnly && (trackpads.cameraX !== 0 || trackpads.cameraY !== 0)) {
            const k = this.rig.zoom * TRACKPAD_CAMERA;
            const fwd = this.rig.groundForward;
            const right = this.rig.groundRight;
            const dx = trackpads.cameraX;
            // up/down reversed against a grab: finger up moves the view forward (like the stick)
            const dy = -trackpads.cameraY;
            this.rig.pan((-right.x * dx + fwd.x * dy) * k, (-right.z * dx + fwd.z * dy) * k);
        }

        // RB held: the right stick turns the view (left/right) and tilts it (up/down)
        const rbHeld = !this.stickCursorOnly && pressed[5] === true;
        if (this.cameraLocked) {
            // (nothing moves the view)
        } else if (rbHeld && (panX !== 0 || panY !== 0)) {
            this.rbTurned = true;
            this.rig.orbit(panX * ORBIT_SPEED * dtSeconds, -panY * PITCH_SPEED * dtSeconds);
        } else if (panX !== 0 || panY !== 0) {
            // right stick: over the map, heading-relative (like WASD); stick up = forward
            const step = this.rig.zoom * 0.9 * dtSeconds;
            const fwd = this.rig.groundForward;
            const right = this.rig.groundRight;
            this.rig.pan((right.x * panX - fwd.x * panY) * step, (right.z * panX - fwd.z * panY) * step);
        }
        if (!this.cameraLocked && (lt > 0.02 || rt > 0.02)) {
            // toward the middle of the view, not the crosshair (the mouse wheel zooms to the pointer)
            this.rig.zoomAt(Math.exp((lt - rt) * ZOOM_SPEED * dtSeconds), rect.width / 2, rect.height / 2);
        }

        const edge = (i: number) => pressed[i] === true && this.prev[i] !== true;
        // D-pad: step the focus over the controls on screen
        for (const [button, dx, dy] of DPAD) if (edge(button)) this.stepFocus(dx, dy, rect);
        this.keepFocus();
        const aDown = pressed[0] === true;
        if (aDown && !this.prev[0]) {
            if (this.focused) this.pressFocused();
            else this.pressDown(rect); // A: hold for drag-select
        } else if (!aDown && this.prev[0]) this.releasePointer(rect);
        if (edge(1)) {
            const dropped = this.pointerDown && (this.onCancelHold?.() ?? false);
            if (this.pointerDown) this.releasePointer(rect);
            // B leaves the focus first; with none, it cancels
            if (this.focused) this.setFocus(null);
            else if (!dropped) this.onCancel?.();
        }
        // Y held: end the deployment, once per hold (its glyph fills up meanwhile)
        if (pressed[3] === true) {
            if (!this.prev[3]) {
                this.yDownAt = now;
                this.yFired = false;
            } else if (!this.yFired && now - this.yDownAt >= END_DEPLOY_HOLD_MS) {
                this.yFired = true;
                this.onEndDeploy?.();
            }
        }
        this.showHold(pressed[3] === true && !this.yFired ? Math.min(1, (now - this.yDownAt) / END_DEPLOY_HOLD_MS) : null);
        if (edge(2)) this.onRotate?.(); // X
        if (edge(9)) this.onMenu?.(); // Start
        if (edge(8) && !this.cameraLocked) this.rig.resetView(); // Select/Back
        if (edge(4) && !this.stickCursorOnly && !this.cameraLocked) this.onViewButton?.(1); // LB
        // RB: a tap (no turning while it was held) steps the views backwards
        if (edge(5)) {
            this.rbDownAt = now;
            this.rbTurned = false;
        } else if (pressed[5] !== true && this.prev[5] === true && !this.stickCursorOnly) {
            if (!this.rbTurned && now - this.rbDownAt < RB_TAP_MS && !this.cameraLocked) this.onViewButton?.(-1);
        }
        if (edge(10) && !this.cameraLocked) this.onPrevPack?.(); // left stick click
        if (edge(11) && !this.cameraLocked) this.onNextPack?.(); // right stick click
        if (grips.prev_building && !this.prevGrips.prev_building && !this.cameraLocked) this.onPrevBuilding?.();
        if (grips.next_building && !this.prevGrips.next_building && !this.cameraLocked) this.onNextBuilding?.();
        this.prevGrips = grips;
        this.prev = pressed;
        this.updateHover(rect);
    }

    /** what the pad points at gets the hover (tooltips, :hover looks): the focus, else the HUD under the crosshair */
    private updateHover(rect: DOMRect): void {
        if (this.focused) {
            const r = this.focused.getBoundingClientRect();
            setPadHover(this.focused, r.left + r.width / 2, r.top + r.height / 2);
            return;
        }
        if (!this.visible) {
            setPadHover(null, 0, 0);
            return;
        }
        const x = rect.left + this.x;
        const y = rect.top + this.y;
        const under = document.elementFromPoint(x, y);
        // the crosshair reaching a button: a haptic tick
        const button = under?.closest(CLICKABLE) ?? null;
        if (button && button !== this.lastButton) steamInput.haptic('right', 0.15);
        this.lastButton = button;
        // the board itself hovers through the surface's pointermove (3D picking)
        setPadHover(under && under !== this.surface && !(under instanceof HTMLCanvasElement) ? under : null, x, y);
    }

    /** the Y glyphs' fill while Y is held (null: not held) */
    private showHold(progress: number | null): void {
        const body = document.body;
        body.classList.toggle('gp-holding-y', progress !== null);
        if (progress !== null) body.style.setProperty('--gp-hold', progress.toFixed(2));
    }

    /** the D-pad's focus moves to `el` (null: none) */
    private setFocus(el: HTMLElement | null): void {
        if (this.focused === el) return;
        this.focused?.classList.remove('gp-focus');
        this.focused = el;
        if (!el) return;
        steamInput.haptic('left', 0.2); // a tick per step (Steam Controller / Deck)
        el.classList.add('gp-focus');
        el.focus({ preventScroll: true });
        el.scrollIntoView({ block: 'nearest', inline: 'nearest' });
    }

    /**
     * The focus stays put through a press: a control the HUD re-renders (a talent bought, a
     * panel refreshed) is found again in the new markup — the same kind and data, nearest to
     * where it stood. A control merely covered (its own info frame) or turned disabled keeps it.
     */
    private keepFocus(): void {
        const el = this.focused;
        if (!el) return;
        if (el.isConnected) {
            const r = el.getBoundingClientRect();
            if (r.width >= 4 && r.height >= 4 && !el.closest('[hidden], [aria-hidden="true"]')) {
                this.focusAt = { key: focusKey(el), x: r.left + r.width / 2, y: r.top + r.height / 2 };
                return;
            }
        }
        const was = this.focusAt;
        let next: HTMLElement | null = null;
        if (was) {
            let best = Infinity;
            for (const c of document.querySelectorAll<HTMLElement>(FOCUSABLE)) {
                if (c === el || focusKey(c) !== was.key) continue;
                const r = c.getBoundingClientRect();
                if (r.width < 4 || r.height < 4) continue;
                const d = Math.hypot(r.left + r.width / 2 - was.x, r.top + r.height / 2 - was.y);
                if (d < best) {
                    best = d;
                    next = c;
                }
            }
            // nothing of that kind: whatever control now stands on the spot
            if (!next) {
                for (const hit of document.elementsFromPoint(was.x, was.y)) {
                    const at = hit.closest<HTMLElement>(FOCUSABLE);
                    if (at && at !== el && !at.closest('.mechili-gpcursor')) {
                        next = at;
                        break;
                    }
                }
            }
        }
        // (setFocus(null) first: the old element may be gone, its class with it)
        this.focused = null;
        this.setFocus(next);
    }

    /** on screen, enabled and not under anything (a dialog over the HUD hides the HUD's buttons) */
    private usable(el: HTMLElement): boolean {
        if (!el.isConnected || (el as HTMLButtonElement).disabled || el.closest('[hidden], [aria-hidden="true"]')) return false;
        const r = el.getBoundingClientRect();
        if (r.width < 4 || r.height < 4 || r.right < 0 || r.bottom < 0 || r.left > innerWidth || r.top > innerHeight) return false;
        const cx = Math.min(innerWidth - 1, Math.max(0, r.left + r.width / 2));
        const cy = Math.min(innerHeight - 1, Math.max(0, r.top + r.height / 2));
        const top = document.elementFromPoint(cx, cy);
        return !!top && (el === top || el.contains(top) || top.contains(el));
    }

    /**
     * The D-pad steps (dx, dy): to the nearest control that way from the focused one (from the
     * crosshair when none is) — nearer in line counts more than off to the side.
     */
    /**
     * Where the crosshair points on the board (surface px), or null when it sits over the HUD
     * (the shop, a panel …) or has never been placed.
     */
    boardPoint(): { x: number; y: number } | null {
        if (this.x === 0 && this.y === 0) return null;
        const rect = this.surface.getBoundingClientRect();
        const under = document.elementFromPoint(rect.left + this.x, rect.top + this.y);
        // the crosshair itself takes no hits (pointer-events: none); anything but the board is HUD
        if (!under || !(under === this.surface || under instanceof HTMLCanvasElement)) return null;
        return { x: this.x, y: this.y };
    }

    /** whether the D-pad's focus is on a control right now */
    get hasFocus(): boolean {
        return this.focused !== null;
    }

    /** the focus onto the first usable control of the first selector that has one; false: none yet */
    focusFirst(selectors: readonly string[]): boolean {
        for (const selector of selectors) {
            const el = [...document.querySelectorAll<HTMLElement>(selector)].find((c) => this.usable(c));
            if (el) {
                this.setFocus(el);
                return true;
            }
        }
        return false;
    }

    /** the D-pad's focus onto the first control matching `selector` (a menu just opened) */
    focusOn(selector: string): void {
        const el = document.querySelector<HTMLElement>(selector);
        if (el) this.setFocus(el);
    }

    /** the crosshair element where the crosshair is (page coordinates: it lives on the body) */
    private placeEl(): void {
        const rect = this.surface.getBoundingClientRect();
        this.el.style.left = `${rect.left + this.x}px`;
        this.el.style.top = `${rect.top + this.y}px`;
    }

    /** the crosshair to the middle of the view (where a camera glide puts its target) */
    centerCursor(): void {
        const rect = this.surface.getBoundingClientRect();
        this.x = rect.width / 2;
        this.y = rect.height / 2;
        this.placeEl();
        this.setFocus(null);
        this.show();
    }

    /**
     * The D-pad's step: to the nearest control that way. Controls in the same row (or column)
     * come first — a step right stays on its row as long as there is something to the right —
     * then the nearest in a 45° cone, measured edge to edge, so large panels and small chips mix.
     */
    private stepFocus(dx: number, dy: number, rect: DOMRect): void {
        // nothing focused yet: each arrow has its entry controls (or does nothing)
        const entries = typeof this.focusStart === 'function' ? this.focusStart() : this.focusStart;
        if (!this.focused && entries) {
            const dir = dy < 0 ? 'up' : dy > 0 ? 'down' : dx < 0 ? 'left' : 'right';
            for (const selector of entries[dir] ?? []) {
                const start = [...document.querySelectorAll<HTMLElement>(selector)].find((el) => this.usable(el));
                if (start) {
                    this.setFocus(start);
                    return;
                }
            }
            return;
        }
        const from = this.focused
            ? this.focused.getBoundingClientRect()
            : new DOMRect(rect.left + this.x, rect.top + this.y, 0, 0);
        const horizontal = dx !== 0;
        let best: HTMLElement | null = null;
        let bestScore = Infinity;
        // nothing in the cone: the nearest control anywhere that way (side buttons back to the middle)
        let wide: HTMLElement | null = null;
        let wideScore = Infinity;
        for (const el of document.querySelectorAll<HTMLElement>(FOCUSABLE)) {
            if (el === this.focused || el.closest('.mechili-gpcursor')) continue;
            const r = el.getBoundingClientRect();
            // the gap ahead, edge to edge (negative: behind or overlapping)
            const gap = horizontal
                ? dx > 0 ? r.left - from.right : from.left - r.right
                : dy > 0 ? r.top - from.bottom : from.top - r.bottom;
            const centreAhead = horizontal
                ? (r.left + r.width / 2 - (from.left + from.width / 2)) * dx
                : (r.top + r.height / 2 - (from.top + from.height / 2)) * dy;
            if (gap < -2 || centreAhead <= 2) continue;
            // sideways: 0 when the two overlap across the step (same row / column)
            const side = horizontal
                ? Math.max(0, r.top - from.bottom, from.top - r.bottom)
                : Math.max(0, r.left - from.right, from.left - r.right);
            const ahead = Math.max(0, gap);
            if (side > 0 && side > ahead + 40) {
                // outside the cone: only a fallback, the nearer the better (straight ahead counts more)
                const far = Math.hypot(ahead * 2, side);
                if (far < wideScore && this.usable(el)) {
                    wideScore = far;
                    wide = el;
                }
                continue;
            }
            const score = (side === 0 ? 0 : 100_000) + ahead + side * 2;
            if (score < bestScore && this.usable(el)) {
                bestScore = score;
                best = el;
            }
        }
        if (!best) best = wide;
        // nothing focused and nothing that way from the crosshair: the page's first control
        if (!best && !this.focused) {
            best = [...document.querySelectorAll<HTMLElement>(FOCUSABLE)].find(
                (el) => !el.closest('.mechili-gpcursor') && this.usable(el),
            ) ?? null;
        }
        // nothing that way: the focus stays where it is
        if (best) this.setFocus(best);
    }

    /** A on the focused control: a click, a select steps to its next option */
    private pressFocused(): void {
        const el = this.focused!;
        if (el instanceof HTMLSelectElement) {
            if (el.options.length === 0) return;
            el.selectedIndex = (el.selectedIndex + 1) % el.options.length;
            el.dispatchEvent(new Event('change', { bubbles: true }));
            return;
        }
        if (el instanceof HTMLInputElement && el.type === 'range') {
            const step = Number(el.step) || 1;
            const next = Number(el.value) + step > Number(el.max) ? Number(el.min) : Number(el.value) + step;
            el.value = String(next);
            el.dispatchEvent(new Event('input', { bubbles: true }));
            el.dispatchEvent(new Event('change', { bubbles: true }));
            return;
        }
        if (el instanceof HTMLTextAreaElement || (el instanceof HTMLInputElement && (el.type === 'text' || el.type === ''))) {
            el.focus();
            this.onTextField?.(el);
            return;
        }
        const r = el.getBoundingClientRect();
        this.pressElement(el, r.left + r.width / 2, r.top + r.height / 2);
    }

    /**
     * A on a HUD control, as a mouse press: pointerdown, pointerup, click. Some controls act on
     * pointerdown (the runes and spells on the left arm there); one that took the pointerdown
     * (preventDefault) gets no click on top, so nothing fires twice.
     */
    private pressElement(el: HTMLElement, clientX: number, clientY: number): void {
        const init = (buttons: number): PointerEventInit => ({
            bubbles: true,
            cancelable: true,
            clientX,
            clientY,
            button: 0,
            buttons,
            pointerId: FAKE_POINTER_ID,
            pointerType: 'gamepad',
            isPrimary: true,
        });
        const taken = !el.dispatchEvent(new PointerEvent('pointerdown', init(1)));
        el.dispatchEvent(new PointerEvent('pointerup', init(0)));
        if (!taken) el.click();
    }

    private pressDown(rect: DOMRect): void {
        const target = document.elementFromPoint(rect.left + this.x, rect.top + this.y);
        // HUD chrome: an ordinary DOM click on the button under the crosshair
        if (target && target !== this.surface && !(target instanceof HTMLCanvasElement)) {
            const clickable = target.closest<HTMLElement>(
                'button, a, input, select, textarea, [data-act]',
            );
            const field = clickable ?? (target as HTMLElement);
            // a text field: focused, and a keyboard to type with
            if (field instanceof HTMLTextAreaElement || (field instanceof HTMLInputElement && field.type === 'text')) {
                field.focus();
                this.onTextField?.(field);
                return;
            }
            this.pressElement(field, rect.left + this.x, rect.top + this.y);
            return;
        }
        this.pointerDown = true;
        this.surface.dispatchEvent(this.pointerEvent('pointerdown', rect, 1));
    }

    private releasePointer(rect?: DOMRect): void {
        if (!this.pointerDown) return;
        this.pointerDown = false;
        const r = rect ?? this.surface.getBoundingClientRect();
        this.surface.dispatchEvent(this.pointerEvent('pointerup', r, 0));
    }

    private pointerEvent(type: string, rect: DOMRect, buttons: number): PointerEvent {
        return new PointerEvent(type, {
            bubbles: true,
            clientX: rect.left + this.x,
            clientY: rect.top + this.y,
            button: 0,
            buttons,
            pointerId: FAKE_POINTER_ID,
            pointerType: 'gamepad',
            isPrimary: true,
        });
    }

    private show(): void {
        this.visible = true;
        const rect = this.surface.getBoundingClientRect();
        if (this.x === 0 && this.y === 0) {
            this.x = rect.width / 2;
            this.y = rect.height / 2;
            this.placeEl();
        }
        this.el.classList.add('visible');
    }

    private hide(): void {
        // (the D-pad's focus stays: the crosshair fading while a menu is read must not drop it)
        if (this.pointerDown) this.releasePointer();
        if (!this.focused) setPadHover(null, 0, 0);
        this.showHold(null);
        this.visible = false;
        this.el.classList.remove('visible', 'pan-mode');
    }

    dispose(): void {
        setPadHover(null, 0, 0);
        window.removeEventListener('pointermove', this.onMouseMove, true);
        if (this.pointerDown) this.releasePointer();
        this.setFocus(null);
        this.el.remove();
    }
}
