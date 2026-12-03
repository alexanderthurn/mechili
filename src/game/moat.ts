/**
 * The Stronghold's moat: a rounded ring of water around the keep with a dam at
 * the front, dug during deployment for the rest of the match.
 *
 * It is dug into the board's height grid (TerrainGrid.digMoats) below the
 * world's water table (scenery WATER_LEVEL_Y, −1.1), so the lakes' own water
 * — and in winter their ice — shows in it. The sim reads the rectangles:
 * ground units walk round them (over the dam), shots pass. In deep winter it is
 * frozen: the ground lies just under the ice and nothing blocks.
 *
 * The ring runs along the board's 4 wu tiles (the keep is 5 tiles wide).
 */

import { detSin, hypot } from './detMath';

export const MOAT_COST = 500;
/**
 * What is blocked, from the keep's centre (wu): from the keep's own edge (half its 5 tiles) out to the
 * far bank, so nobody stands beside the keep — only the dam leads to it. The outer corner tiles are
 * free, as the water rounds them. Multiples of the 4 wu tiles.
 */
export const MOAT_INNER = 10;
export const MOAT_OUTER = 22;
const MOAT_NOTCH = 18;
/**
 * What is dug: rounded squares (half width, corner radius), their banks wavy. The inner one clears
 * the keep's rocky base, which is wider than its tiles and grows with the level (13.5 at level 5).
 */
const DUG_INNER = { half: 13.4, round: 4 };
const DUG_OUTER = { half: 22.6, round: 14 };
/** how far from a bank's top the bed is reached, and how far the banks wave */
const BANK_WIDTH = 3.5;
const BANK_WAVE = 0.6;
/** the dam's half width: 3 tiles */
export const MOAT_DAM_HALF = 6;
/** the bed (water), and the ground just under the ice */
export const MOAT_BED_Y = -4;
export const MOAT_ICE_Y = -1.25;
/** the keep itself may stand this high: else the water table is out of reach */
export const MOAT_MAX_KEEP = 1.5;
/** the ground where the ring runs: mounds up to this are dug through, below that it is under water already */
export const MOAT_MAX_GROUND = 4;
export const MOAT_MIN_GROUND = -0.6;

/** a moat's place: the keep's centre, and which way (along z) its dam looks */
export interface MoatSite {
    x: number;
    z: number;
    front: 1 | -1;
}

export function moatSite(x: number, z: number): MoatSite {
    return { x, z, front: z > 0 ? -1 : 1 };
}

/** whether (x, z) lies in the ring (not on the dam), banks included when `edge` */
export function inMoat(m: MoatSite, x: number, z: number, edge = false): boolean {
    const dx = Math.abs(x - m.x);
    const dz = z - m.z;
    const d = Math.max(dx, Math.abs(dz));
    if (edge ? d < MOAT_INNER || d > MOAT_OUTER : d <= MOAT_INNER || d >= MOAT_OUTER) return false;
    if (dx >= MOAT_NOTCH && Math.abs(dz) >= MOAT_NOTCH) return false;
    return !(dz * m.front > 0 && (edge ? dx < MOAT_DAM_HALF : dx <= MOAT_DAM_HALF));
}

/** how far (x, z) lies inside (+) or outside (−) a rounded square round the centre */
function insideRounded(dx: number, dz: number, q: { half: number; round: number }): number {
    const ax = Math.abs(dx) - (q.half - q.round);
    const az = Math.abs(dz) - (q.half - q.round);
    return q.round - (ax > 0 && az > 0 ? hypot(ax, az) : Math.max(ax, az));
}

/** how deep the ring is dug at (x, z): 0 = untouched ground, 1 = the bed. Deterministic (the sim walks on it). */
export function moatDepth(m: MoatSite, x: number, z: number): number {
    // turned with the side, so both sides' moats are the same
    const dx = (x - m.x) * m.front;
    const dz = (z - m.z) * m.front;
    const wave = BANK_WAVE * detSin(dx * 0.43 + dz * 0.29 + 1.3) * detSin(dz * 0.51 - dx * 0.23 + 0.7);
    let into = Math.min(insideRounded(dx, dz, DUG_OUTER) + wave, -insideRounded(dx, dz, DUG_INNER) - Math.abs(wave) * 0.5);
    if (dz > 0) into = Math.min(into, Math.abs(dx) - MOAT_DAM_HALF - Math.abs(wave));
    const t = into / BANK_WIDTH;
    return t <= 0 ? 0 : t >= 1 ? 1 : t * t * (3 - 2 * t);
}

/** what is blocked as rectangles: back, both sides, and the front left and right of the dam */
export function moatRects(m: MoatSite): { x0: number; x1: number; z0: number; z1: number }[] {
    const rect = (x0: number, x1: number, z0: number, z1: number) => ({
        x0: m.x + x0,
        x1: m.x + x1,
        z0: m.z + Math.min(z0 * m.front, z1 * m.front),
        z1: m.z + Math.max(z0 * m.front, z1 * m.front),
    });
    const I = MOAT_INNER;
    const O = MOAT_OUTER;
    const N = MOAT_NOTCH;
    const D = MOAT_DAM_HALF;
    return [
        rect(-N, N, -O, -N),
        rect(-O, O, -N, -I),
        rect(-O, -I, -I, I),
        rect(I, O, -I, I),
        rect(-O, -D, I, N),
        rect(D, O, I, N),
        rect(-N, -D, N, O),
        rect(D, N, N, O),
    ];
}

/** (p.x, p.z) with radius `r` out of the ring: onto the dam or out over the far bank, whichever is nearer */
export function pushOutOfMoat(m: MoatSite, p: { x: number; z: number }, r: number): void {
    const dx = p.x - m.x;
    const dz = p.z - m.z;
    const ax = Math.abs(dx);
    const az = Math.abs(dz);
    const out = MOAT_OUTER + r;
    const notch = MOAT_NOTCH + r;
    if (Math.max(ax, az) <= MOAT_INNER - r || ax >= out || az >= out || (ax >= notch && az >= notch)) return;
    const damHalf = Math.max(0, MOAT_DAM_HALF - r);
    const front = dz * m.front > 0 && az >= ax;
    if (front && ax <= damHalf) return; // on the dam
    const sx = dx >= 0 ? 1 : -1;
    const sz = dz >= 0 ? 1 : -1;
    const toX = out - ax;
    const toZ = out - az;
    // out over the rounded corner
    const toCorner = hypot(Math.max(0, notch - ax), Math.max(0, notch - az));
    const toDam = front ? ax - damHalf : Infinity;
    const least = Math.min(toX, toZ, toCorner, toDam);
    if (least === toDam) p.x = m.x + sx * damHalf;
    else if (least === toZ) p.z = m.z + sz * out;
    else if (least === toX) p.x = m.x + sx * out;
    else {
        p.x = m.x + sx * Math.max(ax, notch);
        p.z = m.z + sz * Math.max(az, notch);
    }
}
