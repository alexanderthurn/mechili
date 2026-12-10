import type { CameraRig } from './cameraRig';

const DEADZONE = 0.18;
const CURSOR_SPEED = 950; // px/s at full stick deflection (quadratic response)
const ORBIT_SPEED = 2.4; // rad/s at full right-stick deflection
const PITCH_SPEED = 1.7;
const ZOOM_SPEED = 1.6; // exp factor/s at full trigger
const HIDE_AFTER_MS = 3500;
/** Y held this long ends the deployment (a tap must not) */
const END_DEPLOY_HOLD_MS = 500;
/** what D-pad focus can land on: the HUD's and the menus' controls */
const FOCUSABLE =
    'button, select, a[href], input[type="checkbox"], input[type="range"], input[type="text"], input:not([type]), textarea, [data-act], .shop-tile';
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
    onRotate: (() => void) | null = null;
    onMenu: (() => void) | null = null;
    /** real stick/button activity (drives the live input-mode switch) */
    onActivity: (() => void) | null = null;
    /** Y held: End deployment (the editor's Test battle) */
    onEndDeploy: (() => void) | null = null;
    /** left stick click: the camera to your own base */
    onJumpBase: (() => void) | null = null;
    /** right stick click: the camera to the front */
    onJumpFront: (() => void) | null = null;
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
        (surface.parentElement ?? document.body).appendChild(this.el);
    }

    update(dtSeconds: number): void {
        if (!this.enabled) {
            if (this.pointerDown) this.releasePointer();
            if (this.visible) this.hide();
            this.setFocus(null);
            return;
        }
        const pads = navigator.getGamepads?.() ?? [];
        let pad: Gamepad | null = null;
        for (const p of pads) {
            if (p?.connected) {
                pad = p;
                break;
            }
        }
        if (!pad) {
            if (this.pointerDown) this.releasePointer();
            if (this.visible) this.hide();
            this.setFocus(null);
            return;
        }

        const dz = (v: number | undefined) => {
            const n = v ?? 0;
            return Math.abs(n) < DEADZONE ? 0 : n;
        };
        const lx = dz(pad.axes[0]);
        const ly = dz(pad.axes[1]);
        const rx = dz(pad.axes[2]);
        const ry = dz(pad.axes[3]);
        const lt = pad.buttons[6]?.value ?? 0;
        const rt = pad.buttons[7]?.value ?? 0;
        const pressed = pad.buttons.map((b) => b.pressed);

        const active =
            lx !== 0 ||
            ly !== 0 ||
            rx !== 0 ||
            ry !== 0 ||
            lt > 0.05 ||
            rt > 0.05 ||
            pressed.some(Boolean);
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
            return;
        }

        const rect = this.surface.getBoundingClientRect();
        // aim assist: over a button the crosshair slows down, so it stops on it
        let speed = CURSOR_SPEED;
        if (lx !== 0 || ly !== 0) {
            const under = document.elementFromPoint(rect.left + this.x, rect.top + this.y);
            if (under && under !== this.surface && !(under instanceof HTMLCanvasElement) && under.closest(CLICKABLE)) {
                speed *= BUTTON_FRICTION;
            }
        }
        // quadratic response: precise when nudged, fast when slammed
        const nx = this.x + lx * Math.abs(lx) * speed * dtSeconds;
        const ny = this.y + ly * Math.abs(ly) * speed * dtSeconds;
        const cx = Math.min(Math.max(nx, 0), rect.width);
        const cy = Math.min(Math.max(ny, 0), rect.height);
        if (cx !== this.x || cy !== this.y) {
            // the crosshair moves on: the D-pad's focus is left
            this.setFocus(null);
            this.x = cx;
            this.y = cy;
            this.el.style.left = `${cx}px`;
            this.el.style.top = `${cy}px`;
            // ghost/tactic previews and drag-select track held A like mouse drag
            this.surface.dispatchEvent(
                this.pointerEvent('pointermove', rect, this.pointerDown ? 1 : 0),
            );
        }

        const lb = pressed[4] === true;
        const rb = pressed[5] === true;
        this.el.classList.toggle('pan-mode', lb || rb);
        // Gamepad stick "up" is usually -Y, but we want intuitive camera control:
        // stick up should move the view in the opposite direction of stick down.
        const invRy = -ry;
        if (rx !== 0 || ry !== 0) {
            if (lb || rb) {
                // pan is heading-relative (like keyboard WASD/edge scroll)
                const dx = rx;
                const dz = invRy;
                const len = Math.hypot(dx, dz);
                if (len > 0) {
                    const speed = this.rig.zoom * 0.9 * dtSeconds;
                    const invLen = 1 / len;
                    const fwd = this.rig.groundForward;
                    const right = this.rig.groundRight;
                    this.rig.pan(
                        (right.x * dx + fwd.x * dz) * speed * invLen,
                        (right.z * dx + fwd.z * dz) * speed * invLen,
                    );
                }
            } else {
                // orbit: heading left/right, pitch forward/backward
                this.rig.orbit(-rx * ORBIT_SPEED * dtSeconds, invRy * PITCH_SPEED * dtSeconds);
            }
        }
        if (lt > 0.02 || rt > 0.02) {
            this.rig.zoomAt(Math.exp((lt - rt) * ZOOM_SPEED * dtSeconds), this.x, this.y);
        }

        const edge = (i: number) => pressed[i] === true && this.prev[i] !== true;
        // D-pad: step the focus over the controls on screen
        for (const [button, dx, dy] of DPAD) if (edge(button)) this.stepFocus(dx, dy, rect);
        if (this.focused && !this.usable(this.focused)) this.setFocus(null);
        const aDown = pressed[0] === true;
        if (aDown && !this.prev[0]) {
            if (this.focused) this.pressFocused();
            else this.pressDown(rect); // A: hold for drag-select
        } else if (!aDown && this.prev[0]) this.releasePointer(rect);
        if (edge(1)) {
            if (this.pointerDown) this.releasePointer(rect);
            // B leaves the focus first; with none, it cancels
            if (this.focused) this.setFocus(null);
            else this.onCancel?.();
        }
        // Y held: end the deployment, once per hold
        if (pressed[3] === true) {
            if (!this.prev[3]) {
                this.yDownAt = now;
                this.yFired = false;
            } else if (!this.yFired && now - this.yDownAt >= END_DEPLOY_HOLD_MS) {
                this.yFired = true;
                this.onEndDeploy?.();
            }
        }
        if (edge(2)) this.onRotate?.(); // X
        if (edge(9)) this.onMenu?.(); // Start
        if (edge(8)) this.rig.resetView(); // Select/Back
        if (edge(10)) this.onJumpBase?.(); // left stick click
        if (edge(11)) this.onJumpFront?.(); // right stick click
        this.prev = pressed;
    }

    /** the D-pad's focus moves to `el` (null: none) */
    private setFocus(el: HTMLElement | null): void {
        if (this.focused === el) return;
        this.focused?.classList.remove('gp-focus');
        this.focused = el;
        if (!el) return;
        el.classList.add('gp-focus');
        el.focus({ preventScroll: true });
        el.scrollIntoView({ block: 'nearest', inline: 'nearest' });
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
    private stepFocus(dx: number, dy: number, rect: DOMRect): void {
        let ox = rect.left + this.x;
        let oy = rect.top + this.y;
        if (this.focused) {
            const f = this.focused.getBoundingClientRect();
            ox = f.left + f.width / 2;
            oy = f.top + f.height / 2;
        }
        let best: HTMLElement | null = null;
        let bestScore = Infinity;
        for (const el of document.querySelectorAll<HTMLElement>(FOCUSABLE)) {
            if (el === this.focused || el.closest('.mechili-gpcursor')) continue;
            const r = el.getBoundingClientRect();
            const vx = r.left + r.width / 2 - ox;
            const vy = r.top + r.height / 2 - oy;
            const along = vx * dx + vy * dy;
            if (along <= 4) continue;
            const score = along + Math.abs(vx * dy - vy * dx) * 2;
            if (score < bestScore && this.usable(el)) {
                bestScore = score;
                best = el;
            }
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
        el.click();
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
            field.click();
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
            this.el.style.left = `${this.x}px`;
            this.el.style.top = `${this.y}px`;
        }
        this.el.classList.add('visible');
    }

    private hide(): void {
        // (the D-pad's focus stays: the crosshair fading while a menu is read must not drop it)
        if (this.pointerDown) this.releasePointer();
        this.visible = false;
        this.el.classList.remove('visible', 'pan-mode');
    }

    dispose(): void {
        if (this.pointerDown) this.releasePointer();
        this.setFocus(null);
        this.el.remove();
    }
}
