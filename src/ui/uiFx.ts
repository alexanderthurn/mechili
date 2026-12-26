/**
 * UI particles: one transparent canvas over the whole interface (sparks, embers, gold coins,
 * ash, glints, rings), started at a DOM element's place. It only runs while something flies
 * and stops when the tab is hidden. Purely cosmetic — nothing here touches the game.
 *
 * How much of it plays follows the "UI effects" setting (prefs.uiEffects; the system's
 * "reduce motion" counts as off): off — no particles; low — a third of them and no lasting
 * weather (menu embers, rays, end-screen leaves / ash); high — all. The CSS side reads the
 * same level from `<html data-ui-fx>` (see {@link syncUiFxLevel}).
 */
import { onPrefsChange, prefs, type UiEffectsQuality } from '../game/prefs';

/** the effects level in force now */
export function uiFxLevel(): UiEffectsQuality {
    if (typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches) return 'off';
    const v = prefs().uiEffects;
    return v === 'off' || v === 'low' ? v : 'high';
}

/** mirror the level onto `<html data-ui-fx>` so the CSS animations can follow it */
export function syncUiFxLevel(): void {
    if (typeof document === 'undefined') return;
    const level = uiFxLevel();
    document.documentElement.dataset.uiFx = level;
    if (level === 'off') particles = [];
    if (level !== 'high') for (const id of [...emitters.keys()]) if (LASTING.has(id)) stopEmitter(id);
}
if (typeof window !== 'undefined') {
    queueMicrotask(syncUiFxLevel);
    onPrefsChange(syncUiFxLevel);
    if (typeof matchMedia === 'function') matchMedia('(prefers-reduced-motion: reduce)').addEventListener?.('change', syncUiFxLevel);
}

/** emitters that are weather, not a response to a click: high only */
const LASTING = new Set(['menu', 'victory', 'defeat']);

type Kind = 'spark' | 'ember' | 'coin' | 'ash' | 'glint' | 'ring' | 'dust' | 'rune' | 'wisp' | 'leaf' | 'ray';

interface Particle {
    kind: Kind;
    x: number;
    y: number;
    vx: number;
    vy: number;
    /** downward pull, px/s² (negative: rises) */
    gravity: number;
    /** fraction of speed kept per second */
    drag: number;
    age: number;
    life: number;
    size: number;
    /** r,g,b */
    color: [number, number, number];
    rot: number;
    spin: number;
    /** a coin on its way: quadratic bezier from p0 over p1 to p2 */
    path?: { x0: number; y0: number; x1: number; y1: number; x2: number; y2: number; delay: number; onArrive?: () => void };
    /** previous position, for a spark's streak */
    px: number;
    py: number;
    /** a rune's glyph */
    glyph?: string;
    /** overall opacity (default 1) */
    alpha?: number;
    /** which emitter it came from — stopping that emitter clears it at once */
    tag?: string;
}

const GOLD: [number, number, number] = [255, 200, 90];
const FIRE: [number, number, number] = [255, 140, 40];
const EMBER: [number, number, number] = [255, 96, 24];
const ASH: [number, number, number] = [70, 58, 48];
const WHITE: [number, number, number] = [255, 246, 220];
const ARCANE: [number, number, number] = [170, 120, 255];
/** the glyphs a level-up raises (Elder Futhark) */
const RUNES = 'ᚠᚢᚦᚨᚱᚲᚷᚹᚺᚾᛁᛃᛇᛈᛉᛊᛏᛒᛖᛗᛚᛜᛞᛟ';

/** hard cap, so a replay jump or a flood of events can't stall a frame */
const MAX_PARTICLES = 1400;

let canvas: HTMLCanvasElement | null = null;
let ctx: CanvasRenderingContext2D | null = null;
let particles: Particle[] = [];
let running = false;
let lastT = 0;
let dpr = 1;

function ensureCanvas(): CanvasRenderingContext2D | null {
    if (ctx && canvas?.isConnected) return ctx;
    if (typeof document === 'undefined') return null;
    canvas = document.createElement('canvas');
    canvas.className = 'mechili-ui-fx';
    Object.assign(canvas.style, {
        position: 'fixed',
        inset: '0',
        width: '100vw',
        height: '100vh',
        pointerEvents: 'none',
        zIndex: '2147483000',
    } satisfies Partial<CSSStyleDeclaration>);
    document.body.appendChild(canvas);
    ctx = canvas.getContext('2d');
    resize();
    window.addEventListener('resize', resize);
    document.addEventListener('visibilitychange', () => {
        // a hidden tab: drop everything rather than burst it all out on return
        if (document.hidden) particles = [];
    });
    return ctx;
}

function resize(): void {
    if (!canvas) return;
    dpr = Math.min(2, window.devicePixelRatio || 1);
    canvas.width = Math.round(window.innerWidth * dpr);
    canvas.height = Math.round(window.innerHeight * dpr);
}

function rand(a: number, b: number): number {
    return a + Math.random() * (b - a);
}

function add(p: Omit<Particle, 'px' | 'py' | 'age' | 'rot' | 'spin'> & Partial<Pick<Particle, 'rot' | 'spin' | 'age'>>): void {
    if (particles.length >= MAX_PARTICLES) return;
    const level = uiFxLevel();
    if (level === 'off') {
        // a coin still has to "land" (a counter ticks along with it)
        p.path?.onArrive?.();
        return;
    }
    // low: a third of the particles (coins always — they carry the count), no light rays
    if (level === 'low' && !p.path && (p.kind === 'ray' || Math.random() > 0.34)) return;
    particles.push({ rot: 0, spin: 0, age: 0, ...p, px: p.x, py: p.y });
    start();
}

function start(): void {
    if (running || !ensureCanvas()) return;
    running = true;
    lastT = performance.now();
    requestAnimationFrame(frame);
}

function frame(now: number): void {
    const c = ctx;
    if (!c || !canvas) {
        running = false;
        return;
    }
    const dt = Math.min(0.05, (now - lastT) / 1000);
    lastT = now;
    c.setTransform(1, 0, 0, 1, 0, 0);
    c.clearRect(0, 0, canvas.width, canvas.height);
    c.setTransform(dpr, 0, 0, dpr, 0, 0);
    const keep: Particle[] = [];
    for (const p of particles) {
        p.age += dt;
        if (p.path) {
            if (!stepPath(p)) continue;
        } else {
            if (p.age >= p.life) continue;
            if (p.age < 0) {
                // not born yet (a staggered start): wait, unseen, unmoved
                keep.push(p);
                continue;
            }
            p.px = p.x;
            p.py = p.y;
            const k = Math.pow(p.drag, dt);
            p.vx *= k;
            p.vy = p.vy * k + p.gravity * dt;
            p.x += p.vx * dt;
            p.y += p.vy * dt;
        }
        p.rot += p.spin * dt;
        try {
            draw(c, p);
        } catch {
            continue; // one bad particle must not stop the loop (it would never restart)
        }
        keep.push(p);
    }
    particles = keep;
    if (particles.length === 0) {
        c.setTransform(1, 0, 0, 1, 0, 0);
        c.clearRect(0, 0, canvas.width, canvas.height);
        running = false;
        return;
    }
    requestAnimationFrame(frame);
}

/** a coin along its arc: eased, a little overshoot of scale at the start; false once landed */
function stepPath(p: Particle): boolean {
    const path = p.path!;
    const t = (p.age - path.delay) / p.life;
    if (t < 0) {
        p.x = path.x0;
        p.y = path.y0;
        p.size = 0;
        return true;
    }
    if (t >= 1) {
        path.onArrive?.();
        return false;
    }
    const e = t < 0.5 ? 2 * t * t : 1 - Math.pow(-2 * t + 2, 2) / 2;
    const u = 1 - e;
    p.px = p.x;
    p.py = p.y;
    p.x = u * u * path.x0 + 2 * u * e * path.x1 + e * e * path.x2;
    p.y = u * u * path.y0 + 2 * u * e * path.y1 + e * e * path.y2;
    p.size = p.vx * (t < 0.15 ? t / 0.15 : 1 - Math.max(0, t - 0.8) * 1.5); // vx holds the coin's full size
    return true;
}

function draw(c: CanvasRenderingContext2D, p: Particle): void {
    c.globalAlpha = p.alpha ?? 1;
    const t = p.path ? 0 : Math.min(1, Math.max(0, p.age / p.life));
    const [r, g, b] = p.color;
    switch (p.kind) {
        case 'spark': {
            const a = 1 - t;
            c.globalCompositeOperation = 'lighter';
            c.strokeStyle = `rgba(${r},${g},${b},${a})`;
            c.lineWidth = p.size * (1 - t * 0.6);
            c.lineCap = 'round';
            c.beginPath();
            c.moveTo(p.px - (p.x - p.px) * 2, p.py - (p.y - p.py) * 2);
            c.lineTo(p.x, p.y);
            c.stroke();
            break;
        }
        case 'ember': {
            // flickers, cools from yellow-orange to red, fades
            const flick = 0.75 + 0.25 * Math.sin(p.age * 30 + p.rot * 10);
            const a = (t < 0.1 ? t / 0.1 : 1 - t) * flick;
            const cool = 1 - t * 0.6;
            c.globalCompositeOperation = 'lighter';
            const rad = p.size * (1.8 - t);
            const grad = c.createRadialGradient(p.x, p.y, 0, p.x, p.y, Math.max(0.01, rad * 2.2));
            grad.addColorStop(0, `rgba(255,${Math.round(g * cool + 60)},${Math.round(b * cool)},${a})`);
            grad.addColorStop(0.35, `rgba(${r},${Math.round(g * cool)},${Math.round(b * cool * 0.5)},${a * 0.6})`);
            grad.addColorStop(1, `rgba(${r},40,0,0)`);
            c.fillStyle = grad;
            c.beginPath();
            c.arc(p.x, p.y, Math.max(0, rad * 2.2), 0, Math.PI * 2);
            c.fill();
            break;
        }
        case 'dust': {
            const a = Math.sin(Math.PI * t) * 0.55;
            c.globalCompositeOperation = 'lighter';
            c.fillStyle = `rgba(${r},${g},${b},${a})`;
            c.beginPath();
            c.arc(p.x, p.y, Math.max(0, p.size), 0, Math.PI * 2);
            c.fill();
            break;
        }
        case 'ash': {
            const a = (t < 0.15 ? t / 0.15 : 1 - t) * 0.85;
            c.globalCompositeOperation = 'source-over';
            c.save();
            c.translate(p.x, p.y);
            c.rotate(p.rot);
            c.scale(1, 0.35 + 0.65 * Math.abs(Math.sin(p.rot * 1.7)));
            c.fillStyle = `rgba(${r},${g},${b},${a})`;
            c.fillRect(-p.size, -p.size * 0.6, p.size * 2, p.size * 1.2);
            c.restore();
            break;
        }
        case 'glint': {
            // a four-pointed star that flares and dies
            const s = p.size * Math.sin(Math.PI * Math.min(1, t * 1.2));
            if (s <= 0) break;
            c.globalCompositeOperation = 'lighter';
            c.save();
            c.translate(p.x, p.y);
            c.rotate(p.rot);
            c.fillStyle = `rgba(${r},${g},${b},${1 - t * 0.5})`;
            c.beginPath();
            for (let i = 0; i < 8; i++) {
                const rr = i % 2 === 0 ? s : s * 0.16;
                const ang = (i * Math.PI) / 4;
                c.lineTo(Math.cos(ang) * rr, Math.sin(ang) * rr);
            }
            c.closePath();
            c.fill();
            const halo = c.createRadialGradient(0, 0, 0, 0, 0, Math.max(0.01, s * 0.7));
            halo.addColorStop(0, `rgba(255,255,240,${0.8 * (1 - t)})`);
            halo.addColorStop(1, 'rgba(255,230,160,0)');
            c.fillStyle = halo;
            c.beginPath();
            c.arc(0, 0, Math.max(0, s * 0.7), 0, Math.PI * 2);
            c.fill();
            c.restore();
            break;
        }
        case 'ring': {
            const e = 1 - Math.pow(1 - t, 3);
            c.globalCompositeOperation = 'lighter';
            c.strokeStyle = `rgba(${r},${g},${b},${(1 - t) * 0.9})`;
            c.lineWidth = Math.max(0.5, p.size * 0.12 * (1 - t));
            c.beginPath();
            c.arc(p.x, p.y, Math.max(0, p.size * e), 0, Math.PI * 2);
            c.stroke();
            break;
        }
        case 'rune': {
            // a golden glyph rising, glowing, fading out at the top
            const a = t < 0.15 ? t / 0.15 : 1 - Math.pow(t, 2);
            c.globalCompositeOperation = 'lighter';
            c.save();
            c.translate(p.x, p.y);
            c.rotate(Math.sin(p.rot) * 0.25);
            c.font = `bold ${Math.round(p.size)}px serif`;
            c.textAlign = 'center';
            c.textBaseline = 'middle';
            c.shadowColor = `rgba(255, 190, 70, ${a})`;
            c.shadowBlur = p.size * 0.8;
            c.fillStyle = `rgba(${r},${g},${b},${a})`;
            c.fillText(p.glyph ?? 'ᚠ', 0, 0);
            c.restore();
            break;
        }
        case 'wisp': {
            // a soft arcane smoke curl: grows, swirls, thins out
            const a = Math.sin(Math.PI * t) * 0.42;
            const rad = p.size * (0.6 + t * 1.4);
            c.globalCompositeOperation = 'lighter';
            const grad = c.createRadialGradient(p.x, p.y, 0, p.x, p.y, Math.max(0.01, rad));
            grad.addColorStop(0, `rgba(${r},${g},${b},${a})`);
            grad.addColorStop(0.5, `rgba(${Math.round(r * 0.7)},${Math.round(g * 0.6)},${b},${a * 0.45})`);
            grad.addColorStop(1, `rgba(${r},${g},${b},0)`);
            c.fillStyle = grad;
            c.beginPath();
            c.arc(p.x, p.y, Math.max(0, rad), 0, Math.PI * 2);
            c.fill();
            break;
        }
        case 'leaf': {
            // a gold leaf falling, swaying and turning in the air
            const a = (t < 0.1 ? t / 0.1 : t > 0.85 ? (1 - t) / 0.15 : 1) * 0.95;
            c.globalCompositeOperation = 'source-over';
            c.save();
            c.translate(p.x + Math.sin(p.age * 2.2 + p.rot) * 18, p.y);
            c.rotate(p.rot + Math.sin(p.age * 3) * 0.8);
            c.scale(1, Math.abs(Math.cos(p.age * 2.6 + p.rot)) * 0.8 + 0.2);
            const grad = c.createLinearGradient(-p.size, 0, p.size, 0);
            grad.addColorStop(0, `rgba(255, 236, 150, ${a})`);
            grad.addColorStop(0.5, `rgba(${r},${g},${b},${a})`);
            grad.addColorStop(1, `rgba(150, 96, 20, ${a})`);
            c.fillStyle = grad;
            c.beginPath();
            c.moveTo(-p.size, 0);
            c.quadraticCurveTo(0, -p.size * 0.55, p.size, 0);
            c.quadraticCurveTo(0, p.size * 0.55, -p.size, 0);
            c.fill();
            c.restore();
            break;
        }
        case 'ray': {
            // a slow god ray from above, fanning from a point (victory)
            const a = Math.sin(Math.PI * t) * 0.16;
            c.globalCompositeOperation = 'lighter';
            c.save();
            c.translate(p.x, p.y);
            c.rotate(p.rot + Math.sin(p.age * 0.6) * 0.05);
            const len = p.size;
            const grad = c.createLinearGradient(0, 0, 0, len);
            grad.addColorStop(0, `rgba(${r},${g},${b},${a})`);
            grad.addColorStop(1, `rgba(${r},${g},${b},0)`);
            c.fillStyle = grad;
            c.beginPath();
            c.moveTo(-len * 0.02, 0);
            c.lineTo(len * 0.02, 0);
            c.lineTo(len * 0.16, len);
            c.lineTo(-len * 0.16, len);
            c.closePath();
            c.fill();
            c.restore();
            break;
        }
        case 'coin': {
            if (p.size <= 0.2) break;
            // a gold piece turning: its width follows the spin
            const w = p.size * Math.max(0.12, Math.abs(Math.cos(p.rot)));
            const h = p.size;
            c.globalCompositeOperation = 'source-over';
            c.save();
            c.translate(p.x, p.y);
            c.fillStyle = 'rgba(60, 32, 6, 0.35)';
            c.beginPath();
            c.ellipse(1, 2, Math.max(0, w + 0.8), Math.max(0, h + 0.8), 0, 0, Math.PI * 2);
            c.fill();
            const grad = c.createLinearGradient(-w, -h, w, h);
            grad.addColorStop(0, '#fff2b0');
            grad.addColorStop(0.45, '#f2c14e');
            grad.addColorStop(1, '#9a6416');
            c.fillStyle = grad;
            c.beginPath();
            c.ellipse(0, 0, Math.max(0, w), Math.max(0, h), 0, 0, Math.PI * 2);
            c.fill();
            c.strokeStyle = 'rgba(110, 66, 10, 0.9)';
            c.lineWidth = Math.max(0.6, h * 0.14);
            c.stroke();
            if (w > h * 0.4) {
                c.strokeStyle = 'rgba(255, 245, 200, 0.7)';
                c.lineWidth = Math.max(0.5, h * 0.08);
                c.beginPath();
                c.ellipse(0, 0, w * 0.62, h * 0.62, 0, 0, Math.PI * 2);
                c.stroke();
            }
            c.restore();
            // a trail of gold dust behind it
            if (Math.random() < 0.5) {
                add({ kind: 'dust', x: p.x, y: p.y, vx: rand(-15, 15), vy: rand(-10, 20), gravity: 30, drag: 0.4, life: rand(0.3, 0.6), size: rand(0.8, 1.8), color: GOLD });
            }
            break;
        }
    }
}

// ── public effects ───────────────────────────────────────────────────────────

export interface Point {
    x: number;
    y: number;
}

/** the middle of an element (or a point) in viewport px */
export function centerOf(target: Element | DOMRect | Point): Point {
    if ('x' in target && 'y' in target && !('width' in target)) return target;
    const r = target instanceof Element ? target.getBoundingClientRect() : target;
    return { x: r.left + r.width / 2, y: r.top + r.height / 2 };
}

/** sparks flung out of a point — a hammer blow, a stamp */
export function sparks(at: Point, count = 24, color: [number, number, number] = FIRE, speed = 260): void {
    for (let i = 0; i < count; i++) {
        const a = rand(0, Math.PI * 2);
        const v = rand(speed * 0.35, speed);
        add({ kind: 'spark', x: at.x, y: at.y, vx: Math.cos(a) * v, vy: Math.sin(a) * v - speed * 0.25, gravity: 520, drag: 0.25, life: rand(0.35, 0.75), size: rand(1.2, 2.4), color });
    }
}

/** glowing embers rising from a point or over an area */
export function embers(at: Point, count = 16, spread = 20): void {
    for (let i = 0; i < count; i++) {
        add({ kind: 'ember', x: at.x + rand(-spread, spread), y: at.y + rand(-spread * 0.5, spread * 0.5), vx: rand(-30, 30), vy: rand(-90, -30), gravity: -40, drag: 0.5, life: rand(0.8, 1.6), size: rand(1.4, 2.8), color: EMBER, rot: rand(0, 10) });
    }
}

/** a few star glints scattered over a rect */
export function glints(rect: DOMRect, count = 4, size = 14): void {
    for (let i = 0; i < count; i++) {
        add({ kind: 'glint', x: rect.left + rand(0.1, 0.9) * rect.width, y: rect.top + rand(0.1, 0.9) * rect.height, vx: 0, vy: 0, gravity: 0, drag: 1, life: rand(0.45, 0.8), size: rand(size * 0.6, size), color: WHITE, rot: rand(0, 0.6), age: -rand(0, 0.35) });
    }
}

/** a golden shock ring */
export function ring(at: Point, radius = 60, color: [number, number, number] = GOLD): void {
    add({ kind: 'ring', x: at.x, y: at.y, vx: 0, vy: 0, gravity: 0, drag: 1, life: 0.55, size: radius, color });
}

/**
 * Gold coins flying in arcs from `from` to `to`, one after another; `onCoin` fires as each lands
 * (for a counter that ticks along), `onDone` after the last.
 */
export function coinFlight(from: Point, to: Point, count: number, opts: { spreadFrom?: number; size?: number; duration?: number; onCoin?: (i: number) => void; onDone?: () => void } = {}): void {
    const n = Math.max(1, Math.round(count));
    const size = opts.size ?? 7;
    const dur = opts.duration ?? 0.6;
    const spread = opts.spreadFrom ?? 10;
    for (let i = 0; i < n; i++) {
        const x0 = from.x + rand(-spread, spread);
        const y0 = from.y + rand(-spread, spread);
        // the arc bows up and to a side
        const mx = (x0 + to.x) / 2 + rand(-80, 80);
        const my = Math.min(y0, to.y) - rand(40, 140);
        add({
            kind: 'coin',
            x: x0,
            y: y0,
            vx: size * rand(0.8, 1.15),
            vy: 0,
            gravity: 0,
            drag: 1,
            life: dur * rand(0.85, 1.15),
            size: 0,
            color: GOLD,
            rot: rand(0, Math.PI),
            spin: rand(8, 16),
            path: {
                x0,
                y0,
                x1: mx,
                y1: my,
                x2: to.x + rand(-4, 4),
                y2: to.y + rand(-4, 4),
                delay: i * Math.min(0.06, 0.5 / n),
                onArrive: () => {
                    // each landing: a tiny flash
                    add({ kind: 'glint', x: to.x + rand(-6, 6), y: to.y + rand(-6, 6), vx: 0, vy: 0, gravity: 0, drag: 1, life: 0.3, size: rand(6, 10), color: WHITE, rot: rand(0, 0.6) });
                    opts.onCoin?.(i);
                    if (i === n - 1) opts.onDone?.();
                },
            },
        });
    }
}

/**
 * A card (or any rect) burning away from its edges inward over `seconds`: embers along the
 * shrinking front, ash flakes drifting off. The element's own look (mask, scorch) is CSS:
 * `.fx-burn` in hudStyles.
 */
export function burnRect(rect: DOMRect, seconds = 0.8): void {
    const cx = rect.left + rect.width / 2;
    const cy = rect.top + rect.height / 2;
    const steps = 14;
    for (let s = 0; s < steps; s++) {
        const k = s / steps; // how far the front has eaten in
        const delay = k * seconds;
        window.setTimeout(() => {
            const rx = (rect.width / 2) * (1.15 - k);
            const ry = (rect.height / 2) * (1.15 - k);
            for (let i = 0; i < 9; i++) {
                const a = rand(0, Math.PI * 2);
                const x = cx + Math.cos(a) * rx;
                const y = cy + Math.sin(a) * ry;
                add({ kind: 'ember', x, y, vx: rand(-25, 25), vy: rand(-110, -40), gravity: -60, drag: 0.5, life: rand(0.5, 1.2), size: rand(1.2, 2.6), color: EMBER, rot: rand(0, 10) });
                if (i % 3 === 0) {
                    add({ kind: 'ash', x, y, vx: rand(-30, 30), vy: rand(-70, -20), gravity: -15, drag: 0.6, life: rand(1, 1.8), size: rand(1.5, 3.2), color: ASH, rot: rand(0, 6), spin: rand(-6, 6) });
                }
            }
        }, delay * 1000);
    }
}

/**
 * Fly a copy of `source` (as it looks now, at its place now) to wherever `to()` says once
 * it's there, then call `onLand`. The copy is a fixed DOM clone moved by transform.
 */
export function flyClone(source: HTMLElement, to: () => DOMRect | null, opts: { duration?: number; onLand?: (rect: DOMRect | null) => void } = {}): void {
    if (uiFxLevel() === 'off') {
        opts.onLand?.(null);
        return;
    }
    const from = source.getBoundingClientRect();
    const ghost = source.cloneNode(true) as HTMLElement;
    // out of its dialog the selectors that styled it no longer match: take its looks along
    copyComputedStyles(source, ghost);
    Object.assign(ghost.style, {
        position: 'fixed',
        left: `${from.left}px`,
        top: `${from.top}px`,
        right: 'auto',
        bottom: 'auto',
        opacity: '1',
        filter: 'none',
        transform: 'none',
        width: `${from.width}px`,
        height: `${from.height}px`,
        margin: '0',
        zIndex: '2147482999',
        pointerEvents: 'none',
        transformOrigin: '0 0',
        willChange: 'transform',
        boxShadow: '0 0 0 2px rgba(255, 210, 110, 0.9), 0 0 24px rgba(255, 170, 60, 0.75)',
    } satisfies Partial<CSSStyleDeclaration>);
    document.body.appendChild(ghost);
    const dur = (opts.duration ?? 0.7) * 1000;
    // it hovers, glowing, until its target exists (the shop may update a few frames later)
    const hover = ghost.animate([{ transform: 'translateY(0) scale(1)' }, { transform: 'translateY(-10px) scale(1.06)' }], {
        duration: 175,
        easing: 'ease-out',
        fill: 'forwards',
    });
    const t0 = performance.now();
    const tryStart = () => {
        const target = to();
        if (!target && performance.now() - t0 < 800) {
            requestAnimationFrame(tryStart);
            return;
        }
        hover.cancel();
        if (!target) {
            ghost.animate([{ opacity: 1 }, { opacity: 0, transform: 'scale(0.6)' }], { duration: 300, easing: 'ease-in' }).onfinish = () => ghost.remove();
            opts.onLand?.(null);
            return;
        }
        const dx = target.left - from.left;
        const dy = target.top - from.top;
        const sx = target.width / from.width;
        const sy = target.height / from.height;
        const lift = -Math.min(160, Math.abs(dy) * 0.4 + 60);
        const anim = ghost.animate(
            [
                { transform: 'translate(0, -10px) scale(1.06) rotate(0deg)' },
                { transform: `translate(${dx * 0.35}px, ${dy * 0.35 + lift}px) scale(${1 + (sx - 1) * 0.3 + 0.08}, ${1 + (sy - 1) * 0.3 + 0.08}) rotate(-6deg)`, offset: 0.4 },
                { transform: `translate(${dx}px, ${dy}px) scale(${sx}, ${sy}) rotate(0deg)` },
            ],
            { duration: dur, easing: 'cubic-bezier(0.45, 0, 0.25, 1)', fill: 'forwards' },
        );
        // a comet tail of sparks and dust along the way
        const trail = window.setInterval(() => {
            const r = ghost.getBoundingClientRect();
            const c = centerOf(r);
            add({ kind: 'dust', x: c.x + rand(-r.width / 3, r.width / 3), y: c.y + rand(-r.height / 3, r.height / 3), vx: rand(-20, 20), vy: rand(-20, 30), gravity: 40, drag: 0.4, life: rand(0.4, 0.8), size: rand(1, 2.2), color: GOLD });
            if (Math.random() < 0.5) add({ kind: 'ember', x: c.x, y: c.y, vx: rand(-40, 40), vy: rand(-60, 0), gravity: -30, drag: 0.5, life: rand(0.4, 0.8), size: rand(1, 2), color: FIRE, rot: rand(0, 10) });
        }, 16);
        anim.onfinish = () => {
            window.clearInterval(trail);
            ghost.remove();
            opts.onLand?.(target);
        };
    };
    requestAnimationFrame(tryStart);
}

/** inline every computed style of `src` (and its descendants, pairwise) onto the clone `dst` */
function copyComputedStyles(src: Element, dst: Element): void {
    const cs = getComputedStyle(src);
    const style = (dst as HTMLElement).style;
    for (let i = 0; i < cs.length; i++) {
        const prop = cs[i]!;
        style.setProperty(prop, cs.getPropertyValue(prop));
    }
    // no running animations / transitions on the copy
    style.setProperty('animation', 'none');
    style.setProperty('transition', 'none');
    const a = src.children;
    const b = dst.children;
    for (let i = 0; i < a.length && i < b.length; i++) copyComputedStyles(a[i]!, b[i]!);
}

/** the landing of something precious on `rect`: ring, glints, a puff of gold dust */
export function landing(rect: DOMRect): void {
    const c = centerOf(rect);
    glints(rect, 5, Math.max(10, rect.width * 0.22));
    for (let i = 0; i < 26; i++) {
        const a = rand(0, Math.PI * 2);
        const v = rand(40, 160);
        add({ kind: 'dust', x: c.x, y: c.y, vx: Math.cos(a) * v, vy: Math.sin(a) * v, gravity: 60, drag: 0.15, life: rand(0.4, 0.9), size: rand(1, 2.4), color: GOLD });
    }
}

/** restart a CSS animation class on an element (stamp, pulse) */
export function replayClass(el: Element, cls: string): void {
    el.classList.remove(cls);
    void (el as HTMLElement).offsetWidth;
    el.classList.add(cls);
    el.addEventListener('animationend', () => el.classList.remove(cls), { once: true });
}

// ── more effects ─────────────────────────────────────────────────────────────

/** a level gained: golden runes rising out of `rect`, a ring and a flash of glints */
export function levelUp(rect: DOMRect): void {
    const c = centerOf(rect);
    glints(rect, 4, Math.max(12, rect.width * 0.3));
    for (let i = 0; i < 9; i++) {
        add({
            kind: 'rune',
            x: rect.left + rand(0.1, 0.9) * rect.width,
            y: rect.top + rect.height * rand(0.4, 0.9),
            vx: rand(-12, 12),
            vy: rand(-80, -45),
            gravity: -10,
            drag: 0.7,
            life: rand(0.9, 1.4),
            size: rand(13, 20),
            color: GOLD,
            rot: rand(0, 6),
            spin: rand(1, 3),
            age: -i * 0.05,
            glyph: RUNES[Math.floor(Math.random() * RUNES.length)],
        });
    }
    for (let i = 0; i < 20; i++) {
        add({ kind: 'dust', x: c.x + rand(-rect.width / 2, rect.width / 2), y: rect.bottom, vx: rand(-15, 15), vy: rand(-140, -60), gravity: -20, drag: 0.5, life: rand(0.6, 1.1), size: rand(1, 2.2), color: GOLD });
    }
}

/** arcane smoke curling up from `rect` (a spell) */
export function wisps(rect: DOMRect, count = 3): void {
    for (let i = 0; i < count; i++) {
        add({
            kind: 'wisp',
            x: rect.left + rand(0.2, 0.8) * rect.width,
            y: rect.top + rand(0.45, 0.85) * rect.height,
            vx: rand(-18, 18),
            vy: rand(-45, -20),
            gravity: -12,
            drag: 0.6,
            life: rand(0.8, 1.4),
            size: rand(rect.width * 0.12, rect.width * 0.22),
            color: ARCANE,
        });
    }
    if (Math.random() < 0.6) {
        add({ kind: 'dust', x: rect.left + rand(0.2, 0.8) * rect.width, y: rect.top + rand(0.3, 0.8) * rect.height, vx: rand(-10, 10), vy: rand(-50, -20), gravity: -10, drag: 0.6, life: rand(0.6, 1), size: rand(1, 1.8), color: [215, 190, 255] });
    }
}

/** a spell bought: a violet burst with sparks, wisps and a ring */
export function arcaneBurst(rect: DOMRect): void {
    const c = centerOf(rect);
    sparks(c, 26, [200, 160, 255], 240);
    wisps(rect, 6);
    glints(rect, 3, Math.max(10, rect.width * 0.25));
}

/** the forge: a hammer blow on the anvil — a fan of hot sparks and a few embers */
export function forgeStrike(rect: DOMRect): void {
    const c = centerOf(rect);
    for (let i = 0; i < 34; i++) {
        const a = rand(-Math.PI * 0.95, -Math.PI * 0.05); // upward fan
        const v = rand(140, 380);
        add({ kind: 'spark', x: c.x, y: c.y, vx: Math.cos(a) * v, vy: Math.sin(a) * v, gravity: 700, drag: 0.3, life: rand(0.4, 0.9), size: rand(1.2, 2.4), color: [255, rand(150, 210), 70] });
    }
    embers(c, 10, rect.width * 0.25);
}

/** a few sparks off the clock in its last seconds */
export function timerTick(rect: DOMRect): void {
    const c = centerOf(rect);
    sparks({ x: c.x, y: rect.bottom - rect.height * 0.3 }, 12, [255, 120, 50], 180);
    embers(c, 4, rect.width * 0.3);
}

// ── emitters (continuous effects) ────────────────────────────────────────────

const emitters = new Map<string, number>();

/** run `emit` every `everyMs` until {@link stopEmitter} (a second start of `id` replaces it) */
export function startEmitter(id: string, emit: () => void, everyMs: number): void {
    stopEmitter(id);
    if (uiFxLevel() === 'off' || (LASTING.has(id) && uiFxLevel() !== 'high')) return;
    emit();
    emitters.set(id, window.setInterval(() => {
        if (!document.hidden) emit();
    }, everyMs));
}

export function stopEmitter(id: string): void {
    const h = emitters.get(id);
    if (h !== undefined) window.clearInterval(h);
    emitters.delete(id);
}

/** victory: gold leaves drifting down over the screen, god rays fanning from above */
export function victory(seconds = 7): void {
    const W = window.innerWidth;
    for (let i = 0; i < 7; i++) {
        add({ kind: 'ray', x: W * rand(0.3, 0.7), y: -20, vx: 0, vy: 0, gravity: 0, drag: 1, life: rand(4, 6.5), size: window.innerHeight * rand(0.9, 1.3), color: [255, 225, 150], rot: rand(-0.5, 0.5), age: -rand(0, 0.8) });
    }
    const end = performance.now() + seconds * 1000;
    startEmitter('victory', () => {
        if (performance.now() > end) return stopEmitter('victory');
        for (let i = 0; i < 3; i++) {
            add({ kind: 'leaf', x: rand(0, W), y: -20, vx: rand(-20, 20), vy: rand(40, 90), gravity: 6, drag: 0.9, life: rand(5, 8), size: rand(5, 10), color: GOLD, rot: rand(0, 6) });
        }
        if (Math.random() < 0.5) glints(new DOMRect(0, 0, W, window.innerHeight * 0.6), 1, 16);
    }, 90);
}

/** defeat: ash and dying embers drifting up over a darkened screen */
export function defeat(seconds = 7): void {
    const W = window.innerWidth;
    const H = window.innerHeight;
    const end = performance.now() + seconds * 1000;
    startEmitter('defeat', () => {
        if (performance.now() > end) return stopEmitter('defeat');
        for (let i = 0; i < 3; i++) {
            add({ kind: 'ash', x: rand(0, W), y: H + 10, vx: rand(-25, 25), vy: rand(-70, -30), gravity: -4, drag: 0.85, life: rand(5, 8), size: rand(1.5, 3.5), color: ASH, rot: rand(0, 6), spin: rand(-3, 3) });
        }
        if (Math.random() < 0.6) add({ kind: 'ember', x: rand(0, W), y: H + 5, vx: rand(-20, 20), vy: rand(-80, -40), gravity: -8, drag: 0.8, life: rand(2.5, 4.5), size: rand(1.2, 2.4), color: EMBER, rot: rand(0, 10) });
    }, 80);
}

/** stop the end-screen weather (back to the menu, a rematch) */
export function stopEndWeather(): void {
    stopEmitter('victory');
    stopEmitter('defeat');
}

/** the main menu: a few embers drifting up from the bottom, as from a fire out of sight */
export function menuAmbient(on: boolean): void {
    if (!on) {
        stopEmitter('menu');
        // and the ones still in the air: none may drift on into a match
        particles = particles.filter((p) => p.tag !== 'menu');
        return;
    }
    // sparse, small and faint: a hint of a fire, not a spectacle
    startEmitter('menu', () => {
        const W = window.innerWidth;
        const H = window.innerHeight;
        add({ kind: 'ember', x: rand(0, W), y: H + 8, vx: rand(-15, 25), vy: rand(-70, -35), gravity: -6, drag: 0.85, life: rand(4, 7), size: rand(0.7, 1.4), color: EMBER, rot: rand(0, 10), alpha: 0.55, tag: 'menu' });
        if (Math.random() < 0.2) add({ kind: 'dust', x: rand(0, W), y: rand(H * 0.3, H), vx: rand(-6, 6), vy: rand(-10, -3), gravity: 0, drag: 0.9, life: rand(3, 5), size: rand(0.6, 1.2), color: [255, 230, 180], alpha: 0.5, tag: 'menu' });
    }, 380);
}

/**
 * A banner losing health: sparks and torn red cloth flung off its end at `at`, more the bigger
 * the loss (`lost`: a share of the full bar); `dir` the way the bar empties (+1 right, −1 left).
 */
export function bannerHit(at: Point, lost: number, dir: 1 | -1): void {
    const n = Math.max(6, Math.min(40, Math.round(lost * 220)));
    for (let i = 0; i < n; i++) {
        add({ kind: 'ash', x: at.x, y: at.y + rand(-6, 6), vx: dir * rand(20, 160), vy: rand(-120, 20), gravity: 260, drag: 0.4, life: rand(0.6, 1.3), size: rand(1.6, 3.6), color: [rand(140, 190), 30, 24], rot: rand(0, 6), spin: rand(-10, 10) });
    }
    sparks(at, Math.round(n * 0.7), [255, 170, 80], 200);
}

/** the call to battle (End deployment): a blast of sparks and embers, a fiery ring */
export function warCry(rect: DOMRect): void {
    const c = centerOf(rect);
    sparks(c, 40, [255, 180, 80], 340);
    embers(c, 18, rect.width * 0.35);
    glints(rect, 3, 16);
}

/** a rune's element colour, by its id (fire, water, earth, wind; others gold) */
function runeColor(id: string): [number, number, number] {
    if (id.includes('fire') || id.includes('wrath')) return [255, 120, 40];
    if (id.includes('water')) return [90, 170, 255];
    if (id.includes('earth')) return [110, 220, 90];
    if (id.includes('wind')) return [190, 240, 255];
    return GOLD;
}

/** a rune raised (`fresh`: new in the bag): a flare in its element's colour */
export function runeFlare(rect: DOMRect, runeId: string, fresh: boolean): void {
    const col = runeColor(runeId);
    const c = centerOf(rect);
    sparks(c, fresh ? 26 : 16, col, fresh ? 240 : 170);
    glints(rect, fresh ? 3 : 2, rect.width * 0.35);
    for (let i = 0; i < (fresh ? 14 : 8); i++) {
        const a = rand(0, Math.PI * 2);
        add({ kind: 'dust', x: c.x + Math.cos(a) * rect.width * 0.5, y: c.y + Math.sin(a) * rect.height * 0.5, vx: Math.cos(a) * -30, vy: Math.sin(a) * -30 - 20, gravity: -10, drag: 0.5, life: rand(0.5, 0.9), size: rand(1, 2), color: col });
    }
}

/**
 * A round's winner in the middle of the screen: a burst of light rays around the portrait
 * (radius `r`), rings, glints and drifting gold — reddish for the foe.
 */
export function victorFlare(at: Point, r: number, foe: boolean): void {
    const col: [number, number, number] = foe ? [255, 150, 110] : [255, 225, 150];
    for (let i = 0; i < 14; i++) {
        const rot = (i / 14) * Math.PI * 2 + rand(-0.1, 0.1);
        add({ kind: 'ray', x: at.x, y: at.y, vx: 0, vy: 0, gravity: 0, drag: 1, life: rand(1.6, 2.2), size: r * rand(2.6, 3.6), color: col, rot, spin: 0.12 });
    }
    glints(new DOMRect(at.x - r * 1.3, at.y - r * 1.3, r * 2.6, r * 2.6), 6, 20);
    for (let i = 0; i < 40; i++) {
        const a = rand(0, Math.PI * 2);
        const v = rand(60, 220);
        add({ kind: 'dust', x: at.x + Math.cos(a) * r, y: at.y + Math.sin(a) * r, vx: Math.cos(a) * v, vy: Math.sin(a) * v, gravity: 30, drag: 0.3, life: rand(0.8, 1.6), size: rand(1, 2.6), color: foe ? [255, 170, 120] : GOLD });
    }
}
