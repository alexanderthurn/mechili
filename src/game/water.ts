/**
 * Water on the board: ground dug clearly under the world's water table (scenery WATER_LEVEL_Y, −1.1),
 * by the editor's water brush. Ground units can't enter it — they go round, or over a ford (shallow
 * ground is no water here) — except where it is no deeper than half their height (UnitType.height); one in
 * deeper water drowns (sim). The Stronghold's moats (moat.ts) are water like any other. Frozen over,
 * anyone crosses — until ground fire melts a hole in it (sim).
 */
import { hypot } from './detMath';

/** the board's tiles (map.ts CELL) */
export const WATER_TILE = 4;
const TILE = WATER_TILE;
/** the world's water table (scenery WATER_LEVEL_Y) */
const WATER_TABLE_Y = -1.1;
/**
 * Water depths (wu under the water table) in steps, so a battle plans few ways round. A tile's
 * step: 0 = dry or a ford (to 0.5, everyone walks it), i = deeper than WADE_STEPS[i-1], up to
 * WADE_STEPS[i]; past the last, deeper still. One walks what is no deeper than half its height.
 */
export const WADE_STEPS = [0.5, 1, 1.5, 2, 3, 4] as const;

/** the step (see WADE_STEPS) of water `depth` deep */
export function depthStep(depth: number): number {
    let step = 0;
    while (step < WADE_STEPS.length && depth > WADE_STEPS[step]!) step++;
    return step;
}
/** a tile whose ground lies this low on average is water; above it a ford */
export const WATER_GROUND_Y = WATER_TABLE_Y - WADE_STEPS[0];
/** water at the board's edge goes on this far outside: nobody walks round its end there */
const BEYOND = 400;

export interface WaterRect {
    x0: number;
    x1: number;
    z0: number;
    z1: number;
    /** the step of all its tiles (≥ 1) */
    deep: number;
}

/** the deepest step one walks that stands in water up to `depth` (half its height): 0 = fords only */
export function wadeStep(depth: number): number {
    let s = 0;
    for (let i = 1; i < WADE_STEPS.length; i++) if (depth >= WADE_STEPS[i]!) s = i;
    return s;
}

/** plain data: it goes to the AI's worker as it is */
export interface WaterMap {
    cols: number;
    rows: number;
    halfW: number;
    halfH: number;
    /** per tile, rows along +z: its step (WADE_STEPS) — 0 = no water */
    deep: Uint8Array;
    /** the same tiles as few rectangles of one step each, for planning ways round */
    rects: WaterRect[];
}

/** the water of a ground given as heights on a lattice of half tiles; null = none */
export function waterOf(
    heights: Float32Array,
    nx: number,
    nz: number,
    halfW: number,
    halfH: number,
    /** besides: whole tiles of this depth (a moat's ring, from the keep's edge out — moat.ts moatRects) */
    ring: { depth: number; rects: readonly { x0: number; x1: number; z0: number; z1: number }[] } = { depth: 0, rects: [] },
): WaterMap | null {
    const cols = (nx - 1) / 2;
    const rows = (nz - 1) / 2;
    const deep = new Uint8Array(cols * rows);
    let any = false;
    const ringStep = depthStep(ring.depth);
    for (const b of ring.rects) {
        for (let r = Math.max(0, Math.floor((b.z0 + halfH) / TILE)); r < Math.min(rows, Math.ceil((b.z1 + halfH) / TILE)); r++) {
            for (let c = Math.max(0, Math.floor((b.x0 + halfW) / TILE)); c < Math.min(cols, Math.ceil((b.x1 + halfW) / TILE)); c++) {
                // whole tiles: its centre inside
                const x = c * TILE - halfW + TILE / 2;
                const z = r * TILE - halfH + TILE / 2;
                if (x < b.x0 || x > b.x1 || z < b.z0 || z > b.z1) continue;
                deep[r * cols + c] = ringStep;
                any = ringStep > 0 || any;
            }
        }
    }
    for (let r = 0; r < rows; r++) {
        for (let c = 0; c < cols; c++) {
            // its deepest point: what is water reaches to the shore, a ford is shallow all the way
            let low = Infinity;
            for (let j = 0; j <= 2; j++) for (let i = 0; i <= 2; i++) low = Math.min(low, heights[(r * 2 + j) * nx + c * 2 + i]!);
            const step = depthStep(WATER_TABLE_Y - low);
            if (step <= deep[r * cols + c]!) continue;
            deep[r * cols + c] = step;
            any = true;
        }
    }
    if (!any) return null;
    const w: WaterMap = { cols, rows, halfW, halfH, deep, rects: [] };
    w.rects = waterRects(w);
    return w;
}

/** the same board without water: what is frozen over, until it melts (the sim fills it in) */
export function dryLike(w: WaterMap): WaterMap {
    return { cols: w.cols, rows: w.rows, halfW: w.halfW, halfH: w.halfH, deep: new Uint8Array(w.deep.length), rects: [] };
}

/** the tile index under a world point; -1 = off the board */
export function waterTileAt(w: WaterMap, x: number, z: number): number {
    const c = Math.floor((x + w.halfW) / TILE);
    const r = Math.floor((z + w.halfH) / TILE);
    return c < 0 || r < 0 || c >= w.cols || r >= w.rows ? -1 : r * w.cols + c;
}

/** `w.deep` as few rectangles of one step each */
export function waterRects(w: WaterMap): WaterRect[] {
    const { cols, rows, halfW, halfH, deep } = w;
    const rects: WaterRect[] = [];
    const used = new Uint8Array(cols * rows);
    let k = 0;
    const open = (c: number, r: number) => deep[r * cols + c] === k && used[r * cols + c] === 0;
    for (let r = 0; r < rows; r++) {
        for (let c = 0; c < cols; c++) {
            k = deep[r * cols + c]!;
            if (k === 0 || !open(c, r)) continue;
            // along the row first, or down the column first: whichever covers more
            let w = 1;
            while (c + w < cols && open(c + w, r)) w++;
            let h = 1;
            const rowFree = (y: number, n: number) => {
                for (let i = 0; i < n; i++) if (!open(c + i, y)) return false;
                return true;
            };
            while (r + h < rows && rowFree(r + h, w)) h++;
            let h2 = 1;
            while (r + h2 < rows && open(c, r + h2)) h2++;
            let w2 = 1;
            const colFree = (x: number, n: number) => {
                for (let j = 0; j < n; j++) if (!open(x, r + j)) return false;
                return true;
            };
            while (c + w2 < cols && colFree(c + w2, h2)) w2++;
            if (w2 * h2 > w * h) {
                w = w2;
                h = h2;
            }
            for (let j = 0; j < h; j++) for (let i = 0; i < w; i++) used[(r + j) * cols + c + i] = 1;
            rects.push({
                x0: c === 0 ? -halfW - BEYOND : c * TILE - halfW,
                x1: c + w === cols ? halfW + BEYOND : (c + w) * TILE - halfW,
                z0: r === 0 ? -halfH - BEYOND : r * TILE - halfH,
                z1: r + h === rows ? halfH + BEYOND : (r + h) * TILE - halfH,
                deep: k,
            });
        }
    }
    return rects;
}

function tileStep(w: WaterMap, c: number, r: number): number {
    // beyond the board's edge it goes on as it is there
    const cc = Math.max(0, Math.min(w.cols - 1, c));
    const rr = Math.max(0, Math.min(w.rows - 1, r));
    return w.deep[rr * w.cols + cc]!;
}

/** the water's step there (WADE_STEPS): 0 = none, or a ford */
export function waterStepAt(w: WaterMap, x: number, z: number): number {
    return tileStep(w, Math.floor((x + w.halfW) / TILE), Math.floor((z + w.halfH) / TILE));
}

export function inWater(w: WaterMap, x: number, z: number): boolean {
    return waterStepAt(w, x, z) > 0;
}

/**
 * (p.x, p.z) with radius `r` off water deeper than step `wades` — and one standing in it a step toward
 * the nearest ground it may stand on
 */
export function pushOutOfWater(w: WaterMap, p: { x: number; z: number }, r: number, wades = 0): void {
    const c0 = Math.floor((p.x + w.halfW) / TILE);
    const r0 = Math.floor((p.z + w.halfH) / TILE);
    const wet = (c: number, rr: number) => tileStep(w, c, rr) > wades;
    if (wet(c0, r0)) {
        let best = Infinity;
        let bx = 0;
        let bz = 0;
        const most = w.cols + w.rows;
        // rings of tiles outward, until no nearer shore can come
        for (let k = 1; k <= most && (k - 1) * TILE < best; k++) {
            for (let rr = r0 - k; rr <= r0 + k; rr++) {
                const edge = rr === r0 - k || rr === r0 + k;
                for (let cc = c0 - k; cc <= c0 + k; cc += edge ? 1 : 2 * k) {
                    if (cc < 0 || rr < 0 || cc >= w.cols || rr >= w.rows || w.deep[rr * w.cols + cc]! > wades) continue;
                    const x0 = cc * TILE - w.halfW;
                    const z0 = rr * TILE - w.halfH;
                    const nx = Math.max(x0, Math.min(x0 + TILE, p.x));
                    const nz = Math.max(z0, Math.min(z0 + TILE, p.z));
                    const d = hypot(nx - p.x, nz - p.z);
                    if (d < best) {
                        best = d;
                        bx = nx;
                        bz = nz;
                    }
                }
            }
        }
        if (best === Infinity) return; // nothing but water
        if (best < 1e-6) {
            // on the shore line itself: the tile's own edge, a little further by its neighbour
            p.x += c0 * TILE - w.halfW + TILE / 2 > p.x ? -0.01 : 0.01;
            p.z += r0 * TILE - w.halfH + TILE / 2 > p.z ? -0.01 : 0.01;
            return;
        }
        // just over the shore (pressed in by a crowd, or walked in): back on land at once, all of it clear
        // of the water — one further out falls in (sim drownFrom) and stays
        if (best > r) return;
        p.x += ((bx - p.x) / best) * (best + 0.02);
        p.z += ((bz - p.z) / best) * (best + 0.02);
        pushOutOfWater(w, p, r, wades);
        return;
    }
    // the tiles straight beside it first: along a shore no corner catches
    for (let pass = 0; pass < 2; pass++) {
        const reach = Math.ceil(r / TILE);
        for (let rr = r0 - reach; rr <= r0 + reach; rr++) {
            for (let cc = c0 - reach; cc <= c0 + reach; cc++) {
                if ((rr === r0 || cc === c0) !== (pass === 0) || !wet(cc, rr)) continue;
                const x0 = cc * TILE - w.halfW;
                const z0 = rr * TILE - w.halfH;
                const dx = p.x - Math.max(x0, Math.min(x0 + TILE, p.x));
                const dz = p.z - Math.max(z0, Math.min(z0 + TILE, p.z));
                const d = hypot(dx, dz);
                if (d >= r || d < 1e-6) continue;
                p.x += (dx / d) * (r - d);
                p.z += (dz / d) * (r - d);
            }
        }
    }
}

/** whether dry ground leads from one end of the board to the other (tile by tile, not over corners) */
export function waterCrossable(w: WaterMap): boolean {
    const seen = new Uint8Array(w.deep.length);
    const queue: number[] = [];
    for (let c = 0; c < w.cols; c++) {
        if (w.deep[c]) continue;
        seen[c] = 1;
        queue.push(c);
    }
    for (let q = 0; q < queue.length; q++) {
        const i = queue[q]!;
        const c = i % w.cols;
        const r = (i - c) / w.cols;
        if (r === w.rows - 1) return true;
        const next = [r > 0 ? i - w.cols : -1, i + w.cols, c > 0 ? i - 1 : -1, c < w.cols - 1 ? i + 1 : -1];
        for (const n of next) {
            if (n < 0 || n >= w.deep.length || seen[n] || w.deep[n]) continue;
            seen[n] = 1;
            queue.push(n);
        }
    }
    return false;
}

/**
 * a boat's keel: this far under the water table its hull floats (render and aim — see UnitType.boat).
 * Shallow: the boat model's floor dips to 0.14 over its keel between the ribs, and must stay above
 * the water even at the bottom of its bob (else the water's surface shows inside the hull)
 */
export const BOAT_KEEL_Y = WATER_TABLE_Y - 0.06;

/**
 * A boat (UnitType.boat) keeps to the water: (p.x, p.z) on dry ground — or a ford — goes back onto
 * the nearest open water, a hair inside it. That is all that stops it at the shore: it steers for
 * its foe as anyone does, and the land turns it back. With no open water left (frozen over) it
 * stays where it is.
 */
export function pushOntoWater(w: WaterMap, p: { x: number; z: number }, r = 0): void {
    const c0 = Math.floor((p.x + w.halfW) / TILE);
    const r0 = Math.floor((p.z + w.halfH) / TILE);
    if (tileStep(w, c0, r0) > 0) {
        keepOffShore(w, p, c0, r0, Math.min(r, TILE / 2 - 0.05));
        return;
    }
    let best = Infinity;
    let bx = 0;
    let bz = 0;
    const most = w.cols + w.rows;
    // rings of tiles outward, until no nearer water can come (none further than the reach below)
    for (let k = 1; k <= Math.min(most, 3) && (k - 1) * TILE < best; k++) {
        for (let rr = r0 - k; rr <= r0 + k; rr++) {
            const edge = rr === r0 - k || rr === r0 + k;
            for (let cc = c0 - k; cc <= c0 + k; cc += edge ? 1 : 2 * k) {
                if (cc < 0 || rr < 0 || cc >= w.cols || rr >= w.rows || w.deep[rr * w.cols + cc]! === 0) continue;
                const x0 = cc * TILE - w.halfW;
                const z0 = rr * TILE - w.halfH;
                // its nearest point, a little inside the tile
                const nx = Math.max(x0 + 0.05, Math.min(x0 + TILE - 0.05, p.x));
                const nz = Math.max(z0 + 0.05, Math.min(z0 + TILE - 0.05, p.z));
                const d = hypot(nx - p.x, nz - p.z);
                if (d < best) {
                    best = d;
                    bx = nx;
                    bz = nz;
                }
            }
        }
    }
    // no open water near (frozen in, a hole melted far off): it stays — it never leaps across land
    if (best > 2 * TILE) return;
    p.x = bx;
    p.z = bz;
    pushOntoWater(w, p, r);
}

/** a boat whose centre is on water in tile (c0, r0): its hull `inset` off the land beside it, along x and z */
function keepOffShore(w: WaterMap, p: { x: number; z: number }, c0: number, r0: number, inset: number): void {
    if (inset <= 0) return;
    const x0 = c0 * TILE - w.halfW;
    const z0 = r0 * TILE - w.halfH;
    if (p.x - x0 < inset && tileStep(w, c0 - 1, r0) === 0) p.x = x0 + inset;
    else if (x0 + TILE - p.x < inset && tileStep(w, c0 + 1, r0) === 0) p.x = x0 + TILE - inset;
    if (p.z - z0 < inset && tileStep(w, c0, r0 - 1) === 0) p.z = z0 + inset;
    else if (z0 + TILE - p.z < inset && tileStep(w, c0, r0 + 1) === 0) p.z = z0 + TILE - inset;
}
