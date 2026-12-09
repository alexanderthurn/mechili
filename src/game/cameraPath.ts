/**
 * The viewer's own camera move, for a replay's films: while a round's battle is
 * watched in a replay, the camera's pose is kept against the BATTLE's clock
 * (sim.renderElapsed — pausing, slow motion or fast-forward don't bend it), and
 * when the battle is over it is stored in localStorage (one path, overwritten
 * by the next). A film of that round (preview or take, replayFilm.ts) can then
 * fly it again: resampled onto an even grid and smoothed both ways in time, so
 * the hand's jitter goes and nothing lags behind.
 *
 * Purely visual — it only reads and sets the camera rig, never the sim.
 */
import type { RigState } from '../engine/cameraRig';

const STORAGE_KEY = 'melodan.cameraPath';
/** samples kept per second of battle (the film smooths onto its own grid anyway) */
const RECORD_HZ = 30;
/** a path the camera hardly moved in is not kept (it would replace a real one): world units / radians */
const MIN_MOVE = 3;
const MIN_TURN = 0.1;
/** the smoothing grid and how soft it is (Gaussian sigma, seconds of battle) */
const GRID_HZ = 30;
export const CAMERA_PATH_SMOOTH_SEC = 0.45;

/** what a stored path is for, and whether films fly it */
export interface CameraPathMeta {
    /** which replay (a server replay's id and side, or a local one's) */
    replay: string;
    /** the seat it was watched from, and the round */
    seat: number;
    round: number;
}

interface StoredCameraPath extends CameraPathMeta {
    /** flat: t, x, z, zoom, heading, pitch per sample */
    samples: number[];
    use: boolean;
}

const FIELDS = 6;

/** keeps the poses while a battle is watched */
export class CameraPathRecorder {
    private readonly samples: number[] = [];
    private lastT = -Infinity;

    add(t: number, pose: RigState): void {
        // paused (same time) or a step back: nothing new to keep
        if (t < this.lastT + 1 / RECORD_HZ) return;
        this.lastT = t;
        this.samples.push(t, pose.x, pose.z, pose.zoom, pose.heading, pose.pitch);
    }

    /** whether the viewer really moved the camera (a still one is no path) */
    private moved(): boolean {
        const s = this.samples;
        if (s.length < FIELDS * 2) return false;
        for (let i = FIELDS; i < s.length; i += FIELDS) {
            if (Math.hypot(s[i + 1]! - s[1]!, s[i + 2]! - s[2]!) > MIN_MOVE || Math.abs(s[i + 3]! - s[3]!) > MIN_MOVE) return true;
            if (Math.abs(s[i + 4]! - s[4]!) > MIN_TURN || Math.abs(s[i + 5]! - s[5]!) > MIN_TURN) return true;
        }
        return false;
    }

    /** the battle is over (or left): stored, replacing the last path, if the camera moved. True when stored. */
    store(meta: CameraPathMeta): boolean {
        if (!this.moved()) return false;
        const data: StoredCameraPath = { ...meta, samples: this.samples.map((v) => Math.round(v * 1000) / 1000), use: true };
        try {
            localStorage.setItem(STORAGE_KEY, JSON.stringify(data));
            return true;
        } catch {
            return false; // storage full or off: no path, the films fall back to their camera
        }
    }
}

function load(): StoredCameraPath | null {
    try {
        const raw = localStorage.getItem(STORAGE_KEY);
        if (!raw) return null;
        const d = JSON.parse(raw) as StoredCameraPath;
        if (!Array.isArray(d.samples) || d.samples.length < FIELDS * 2 || typeof d.replay !== 'string') return null;
        return d;
    } catch {
        return null;
    }
}

/** the stored path, if it is this replay's round from this seat: its length and whether films fly it */
export function cameraPathFor(meta: CameraPathMeta): { seconds: number; use: boolean } | null {
    const d = load();
    if (!d || d.replay !== meta.replay || d.seat !== meta.seat || d.round !== meta.round) return null;
    return { seconds: d.samples[d.samples.length - FIELDS]! - d.samples[0]!, use: d.use };
}

/** films fly the stored path (on) or not (off) */
export function setCameraPathUse(use: boolean): void {
    const d = load();
    if (!d) return;
    d.use = use;
    try {
        localStorage.setItem(STORAGE_KEY, JSON.stringify(d));
    } catch {
        // as store()
    }
}

/** the smoothed path of this round to fly, when there is one and it is switched on */
export function cameraPathPlayer(meta: CameraPathMeta): CameraPathPlayer | null {
    const d = load();
    if (!d || !d.use || d.replay !== meta.replay || d.seat !== meta.seat || d.round !== meta.round) return null;
    return new CameraPathPlayer(d.samples, CAMERA_PATH_SMOOTH_SEC);
}

/** a stored path, evened out and smoothed: the pose at any moment of the battle */
export class CameraPathPlayer {
    private readonly t0: number;
    private readonly n: number;
    /** per grid point: x, z, zoom, heading (unwrapped), pitch */
    private readonly grid: Float64Array;

    constructor(samples: readonly number[], sigma: number) {
        const count = samples.length / FIELDS;
        // heading unwrapped, so a turn through ±π doesn't swing the long way round
        const heading = new Float64Array(count);
        for (let i = 0; i < count; i++) {
            const h = samples[i * FIELDS + 4]!;
            if (i === 0) heading[i] = h;
            else {
                let d = h - samples[(i - 1) * FIELDS + 4]!;
                d -= Math.round(d / (Math.PI * 2)) * Math.PI * 2;
                heading[i] = heading[i - 1]! + d;
            }
        }
        const value = (i: number, k: number): number => (k === 3 ? heading[i]! : samples[i * FIELDS + 1 + (k < 3 ? k : 4)]!);
        this.t0 = samples[0]!;
        const t1 = samples[(count - 1) * FIELDS]!;
        this.n = Math.max(2, Math.round((t1 - this.t0) * GRID_HZ) + 1);
        // 1. even grid (linear between the kept samples)
        const raw = new Float64Array(this.n * 5);
        let j = 0;
        for (let g = 0; g < this.n; g++) {
            const t = this.t0 + g / GRID_HZ;
            while (j < count - 2 && samples[(j + 1) * FIELDS]! < t) j++;
            const ta = samples[j * FIELDS]!, tb = samples[(j + 1) * FIELDS]!;
            const u = tb > ta ? Math.min(1, Math.max(0, (t - ta) / (tb - ta))) : 0;
            for (let k = 0; k < 5; k++) raw[g * 5 + k] = value(j, k) + (value(j + 1, k) - value(j, k)) * u;
        }
        // 2. Gaussian both ways in time (no lag); near the ends the weights that fall off are left out
        this.grid = new Float64Array(this.n * 5);
        const r = Math.ceil(sigma * 3 * GRID_HZ);
        const w = Array.from({ length: r + 1 }, (_, d) => Math.exp(-0.5 * (d / (sigma * GRID_HZ)) ** 2));
        for (let g = 0; g < this.n; g++) {
            for (let k = 0; k < 5; k++) {
                let sum = 0, wsum = 0;
                for (let d = -r; d <= r; d++) {
                    const h = g + d;
                    if (h < 0 || h >= this.n) continue;
                    const wd = w[Math.abs(d)]!;
                    sum += raw[h * 5 + k]! * wd;
                    wsum += wd;
                }
                this.grid[g * 5 + k] = sum / wsum;
            }
        }
    }

    /** the pose at battle time `t` (held at the path's ends) */
    poseAt(t: number): RigState {
        const f = Math.min(this.n - 1, Math.max(0, (t - this.t0) * GRID_HZ));
        const a = Math.min(this.n - 2, Math.floor(f));
        const u = f - a;
        const v = (k: number) => this.grid[a * 5 + k]! + (this.grid[(a + 1) * 5 + k]! - this.grid[a * 5 + k]!) * u;
        return { x: v(0), z: v(1), zoom: v(2), heading: v(3), pitch: v(4) };
    }
}
