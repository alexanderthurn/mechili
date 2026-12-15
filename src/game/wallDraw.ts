import type { Cell } from './map';
import { wallTurnYaw } from './units';

/**
 * Drawing walls like a road: with a wall in hand, press and drag. The press
 * is the first tower; from there the line follows the pointer in whole wall
 * pieces (neighbours share their tower tile), round corners too, and walking
 * back along it takes pieces off again. (A click instead of a press draws
 * on without the button, the next click builds.) Input only: what comes out are
 * ordinary single wall buys. All in tiles. Tweak:
 * - turnSlack: beyond half a piece, how much further before the next one comes
 *   (keeps a piece from flickering, and a shaky line straight)
 * - joinReach: a press this near the end of one of my walls starts on that end
 * - growSpeed: tiles a second the shown wall grows after the pointer (faster when it is far behind)
 * - forwardBias: a wall standing up to this far behind the Stronghold still faces the enemy
 */
export const WALL_DRAW = {
    turnSlack: 0.4,
    joinReach: 1,
    growSpeed: 22,
    forwardBias: 6,
} as const;

/** a point in tiles; whole numbers are tile centres */
export interface TilePoint {
    col: number;
    row: number;
}

/** one wall of the line */
export interface WallLinePiece {
    anchor: Cell;
    rotated: boolean;
    /** the way it was drawn, in tiles */
    dir: TilePoint;
}

export const sameTile = (a: Cell, b: Cell) => a.col === b.col && a.row === b.row;

/** one piece from `from` toward the pointer, along the longer way */
export function stepToward(from: Cell, p: TilePoint, step: number): { cell: Cell; off: number } {
    const dc = p.col - from.col;
    const dr = p.row - from.row;
    return Math.abs(dc) >= Math.abs(dr)
        ? { cell: { col: from.col + Math.sign(dc) * step, row: from.row }, off: Math.abs(dc) }
        : { cell: { col: from.col, row: from.row + Math.sign(dr) * step }, off: Math.abs(dr) };
}

/**
 * Carries the line (its tower tiles, the first one fixed) on to the pointer:
 * new pieces, pieces taken off where it walks back, or the ring closed when it
 * reaches its start again. True when it changed.
 */
export function extendWallLine(nodes: Cell[], p: TilePoint, step: number): boolean {
    const before = nodes.map((n) => `${n.col}:${n.row}`).join();
    // every step brings the end nearer to the pointer, so this ends (the cap is a guard)
    for (let i = 0; i < 200; i++) {
        const last = nodes[nodes.length - 1]!;
        const { cell, off } = stepToward(last, p, step);
        if (off <= step / 2 + WALL_DRAW.turnSlack) break;
        if (nodes.length > 1 && sameTile(cell, nodes[nodes.length - 2]!)) {
            nodes.pop();
            continue;
        }
        // a closed ring stays closed until it is walked back
        if (nodes.length > 1 && sameTile(last, nodes[0]!)) break;
        const at = nodes.findIndex((n) => sameTile(n, cell));
        if (at < 0 || (at === 0 && nodes.length >= 4)) nodes.push(cell);
        else nodes.length = at + 1; // across its own line: the loop drops off
    }
    return nodes.map((n) => `${n.col}:${n.row}`).join() !== before;
}

/** the walls between the line's tower tiles */
export function wallLinePieces(nodes: readonly Cell[]): WallLinePiece[] {
    return nodes.slice(1).map((b, i) => {
        const a = nodes[i]!;
        return {
            anchor: { col: Math.min(a.col, b.col), row: Math.min(a.row, b.row) },
            rotated: a.col === b.col,
            dir: { col: Math.sign(b.col - a.col), row: Math.sign(b.row - a.row) },
        };
    });
}

/** a wall's yaw (Unit.facing): its front looks down (−sin, −cos). `z`: where it stands; walls are keyed to their board half */
export function wallYaw(rotated: boolean, flipped: boolean, z: number): number {
    return (z >= 0 ? 0 : Math.PI) + wallTurnYaw(rotated, flipped);
}

function frontOf(rotated: boolean, flipped: boolean, z: number): { x: number; z: number } {
    const yaw = wallYaw(rotated, flipped, z);
    return { x: -Math.sin(yaw), z: -Math.cos(yaw) };
}

/** the side of a piece drawn along `dir`, in world x / z (rows count toward −z) */
function sideOf(dir: TilePoint, side: 1 | -1): { x: number; z: number } {
    return { x: -dir.row * side, z: -dir.col * side };
}

/** the turn that makes a piece's front look to `side` of the way it was drawn */
export function flippedFor(piece: WallLinePiece, side: 1 | -1, z: number): boolean {
    const want = sideOf(piece.dir, side);
    const front = frontOf(piece.rotated, false, z);
    return want.x * front.x + want.z * front.z < 0;
}

/** which side of `dir` a standing wall's front looks to */
export function sideOfWall(dir: TilePoint, rotated: boolean, flipped: boolean, z: number): 1 | -1 {
    const s = sideOf(dir, 1);
    const front = frontOf(rotated, flipped, z);
    return s.x * front.x + s.z * front.z >= 0 ? 1 : -1;
}

/**
 * The side all of a line's fronts look to, so its walkways run on round the
 * corners: away from `base` (the Stronghold), in doubt toward the enemy; a
 * closed ring looks outward. `mids` are the pieces' middles in world units.
 */
export function wallLineSide(
    pieces: readonly WallLinePiece[],
    mids: readonly { x: number; z: number }[],
    base: { x: number; z: number },
    closed: boolean,
    cell: number,
): 1 | -1 {
    const n = Math.max(1, mids.length);
    const centre = closed
        ? { x: mids.reduce((s, m) => s + m.x, 0) / n, z: mids.reduce((s, m) => s + m.z, 0) / n }
        : // the near half's enemy is toward −z
          { x: base.x, z: base.z + (base.z >= 0 ? 1 : -1) * WALL_DRAW.forwardBias * cell };
    let score = 0;
    pieces.forEach((p, i) => {
        const s = sideOf(p.dir, 1);
        score += s.x * (mids[i]!.x - centre.x) + s.z * (mids[i]!.z - centre.z);
    });
    return score >= 0 ? 1 : -1;
}
