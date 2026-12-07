/**
 * The board's relief as a grid — the one height source for the sim, ballistics
 * and the visuals, and the thing battle effects deform.
 *
 * Nodes sit exactly on the board mesh's vertices (cols·2 × rows·2 segments,
 * 2 wu), so the mesh shows precisely what the sim walks on. A lookup is a
 * bilinear read of four values — its cost doesn't grow with the number of
 * craters. A deformation writes only the cells it covers, once, inside the
 * sim step it happens in, so every client (and a replay, a reconnect, a
 * spectator catching up) derives the same grid. The renderer copies the
 * changed rectangle into the meshes once per frame.
 *
 * Determinism: integer loops, plain float arithmetic, detCos/detSin for
 * rotations, polynomial falloffs (no Math.pow / Math.sin).
 */
import type { BufferAttribute, BufferGeometry } from 'three';
import { detCos, detSin } from './detMath';
import { inMoat, moatDepth, moatRects, ICE_TOP_Y, MOAT_BED_Y, MOAT_ICE_Y, MOAT_MAX_GROUND, MOAT_MAX_KEEP, MOAT_MIN_GROUND, MOAT_OUTER, type MoatSite } from './moat';
import { WATER_TILE, waterOf, type WaterMap } from './water';

/**
 * How much of a deformation heals at the start of each later battle: 1 = the
 * ground is back to normal, 0.5 = halfway back each round, 0 = it stays for
 * the rest of the match.
 */
export const TERRAIN_HEAL_PER_ROUND = 0;

/**
 * The board's height band: nothing digs it below sea level or piles it above
 * the ceiling. Ground already outside the band stays where it is, it just
 * can't be pushed further out.
 */
export const BOARD_MIN_Y = 0;
export const BOARD_MAX_Y = 21;

/** a deformation's new height, kept inside [{@link BOARD_MIN_Y}, {@link BOARD_MAX_Y}] */
export function clampBoardY(before: number, after: number): number {
    const floor = before < BOARD_MIN_Y ? before : BOARD_MIN_Y;
    const ceiling = before > BOARD_MAX_Y ? before : BOARD_MAX_Y;
    return after < floor ? floor : after > ceiling ? ceiling : after;
}

/** how far past a keep-out disc's edge a pit eases back in (world units) */
const KEEP_OUT_EASE = 2.5;

/** hammer footprint: rounded corners as a share of the short half-extent (matches the painted scar) */
const FLATTEN_CORNER = 0.28;
/** hammer footprint: the easing rim as a share of the short half-extent (the rest is pressed fully flat) */
const FLATTEN_RIM = 0.08;

/** inclusive node rectangle */
export interface TerrainRect {
    x0: number;
    z0: number;
    x1: number;
    z1: number;
}

export class TerrainGrid {
    /** nodes per axis */
    readonly nx: number;
    readonly nz: number;
    readonly halfW: number;
    readonly halfH: number;
    readonly cellX: number;
    readonly cellZ: number;
    /** the undeformed relief (procedural or a static map) */
    private readonly base: Float32Array;
    /** the relief the battle plays on */
    readonly heights: Float32Array;
    /** nodes changed since the renderer last looked */
    private dirty: TerrainRect | null = null;
    /** nodes deformed since the last reset (a reset only rewrites these) */
    private deformed: TerrainRect | null = null;

    constructor(board: { cols: number; rows: number; halfW: number; halfH: number }) {
        this.nx = board.cols * 2 + 1;
        this.nz = board.rows * 2 + 1;
        this.halfW = board.halfW;
        this.halfH = board.halfH;
        this.cellX = (board.halfW * 2) / (this.nx - 1);
        this.cellZ = (board.halfH * 2) / (this.nz - 1);
        this.base = new Float32Array(this.nx * this.nz);
        this.heights = new Float32Array(this.nx * this.nz);
    }

    /** (re)fill the undeformed relief from a height function; clears any deformation */
    setBase(height: (x: number, z: number) => number): void {
        for (let iz = 0; iz < this.nz; iz++) {
            const z = -this.halfH + iz * this.cellZ;
            for (let ix = 0; ix < this.nx; ix++) {
                this.base[iz * this.nx + ix] = height(-this.halfW + ix * this.cellX, z);
            }
        }
        this.heights.set(this.base);
        this.baseRevision++;
        this.deformed = null;
        this.markDirty({ x0: 0, z0: 0, x1: this.nx - 1, z1: this.nz - 1 });
    }

    /**
     * Move every deformed node back toward the undeformed relief by `amount`
     * (0 = nothing, 1 = fully): height += (base − height) · amount.
     */
    heal(amount: number): void {
        if (amount >= 1) {
            this.reset();
            return;
        }
        const r = this.deformed;
        if (!r || amount <= 0) return;
        for (let iz = r.z0; iz <= r.z1; iz++) {
            const row = iz * this.nx;
            for (let ix = r.x0; ix <= r.x1; ix++) {
                const i = row + ix;
                this.heights[i] = this.heights[i]! + (this.base[i]! - this.heights[i]!) * amount;
            }
        }
        this.markDirty(r);
    }

    /** bumps when the undeformed relief is filled anew (the moats have to be dug again) */
    baseRevision = 0;

    /**
     * The ground as it is with exactly these moats (see moat.ts): everything else dug is undone —
     * nothing else deforms the board while sim.ts LIVE_TERRAIN_DEFORMATION is off.
     */
    digMoats(sites: readonly MoatSite[], frozen: boolean): void {
        this.reset();
        // frozen: what stands on it stands on the ice's top (sample); the ground keeps its depth under it
        this.iceTop = frozen ? ICE_TOP_Y : null;
        this.openIce = null;
        this.frostIce = null;
        for (const m of sites) {
            const rect = this.nodeRect(m.x - MOAT_OUTER - 2, m.z - MOAT_OUTER - 2, m.x + MOAT_OUTER + 2, m.z + MOAT_OUTER + 2);
            if (!rect) continue;
            for (let iz = rect.z0; iz <= rect.z1; iz++) {
                for (let ix = rect.x0; ix <= rect.x1; ix++) {
                    const w = moatDepth(m, -this.halfW + ix * this.cellX, -this.halfH + iz * this.cellZ);
                    if (w <= 0) continue;
                    const i = iz * this.nx + ix;
                    this.heights[i] = this.base[i]! + (MOAT_BED_Y - this.base[i]!) * w;
                }
            }
            this.noteDeformed(rect);
        }
        // the water as it lies under the ice too (where it melts)
        this.wetGround = { revision: this.baseRevision, heights: this.heights.slice(), moats: sites.flatMap((m) => moatRects(m)) };
        this.waterKept.revision = -1;
    }

    /** the tiles (water.ts) whose ice has melted this battle: there one stands on the bed again; null = none */
    private openIce: Uint8Array | null = null;

    /** the ice on tile `i` (water.ts tiles, rows along +z) melted (sim meltIce): until the moats are dug again */
    openIceTile(i: number): void {
        const cols = (this.nx - 1) / 2;
        this.openIce ??= new Uint8Array(cols * ((this.nz - 1) / 2));
        this.openIce[i] = 1;
        if (this.frostIce) this.frostIce[i] = 0;
    }

    /**
     * The battle's changes to the ice undone — the holes fire melted, the water frost froze over:
     * every battle begins (and every deployment lies) on the water as the season has it.
     */
    resetBattleIce(): void {
        this.openIce = null;
        this.frostIce = null;
    }

    /** tiles (water.ts) frost froze over this battle, in any season (sim freezeWaterUnderFrost); null = none */
    private frostIce: Uint8Array | null = null;

    /** frost froze the water on tile `i` (sim): one stands on the ice there, until it melts or the moats are dug again */
    freezeIceTile(i: number): void {
        const cols = (this.nx - 1) / 2;
        this.frostIce ??= new Uint8Array(cols * ((this.nz - 1) / 2));
        this.frostIce[i] = 1;
        if (this.openIce) this.openIce[i] = 0;
    }

    /** the ice's top where there is any — the winter's, or frost's on single tiles — null = none */
    private get iceLevel(): number | null {
        return this.iceTop ?? (this.frostIce ? ICE_TOP_Y : null);
    }

    /** whether ice lies at a world point: frozen and not melted there, or frozen over by frost */
    private iceAt(x: number, z: number): boolean {
        const cols = (this.nx - 1) / 2;
        const c = Math.floor((x + this.halfW) / WATER_TILE);
        const r = Math.floor((z + this.halfH) / WATER_TILE);
        const off = c < 0 || r < 0 || c >= cols || r >= (this.nz - 1) / 2;
        if (!off && this.frostIce?.[r * cols + c] === 1) return true;
        if (this.iceTop === null) return false;
        if (!this.openIce || off) return true;
        return this.openIce[r * cols + c] !== 1;
    }

    /** the ground with its moats dug, not frozen (digMoats); stale once the relief is filled anew */
    private wetGround: { revision: number; heights: Float32Array; moats: { x0: number; x1: number; z0: number; z1: number }[] } | null = null;

    private waterKept: { revision: number; water: WaterMap | null } = { revision: -1, water: null };
    /** the board's water (water.ts): painted, and the moats last dug — frozen or not; null = none */
    water(): WaterMap | null {
        if (this.waterKept.revision !== this.baseRevision) {
            const dug = this.wetGround?.revision === this.baseRevision ? this.wetGround : null;
            this.waterKept = { revision: this.baseRevision, water: waterOf(dug?.heights ?? this.base, this.nx, this.nz, this.halfW, this.halfH, { depth: ICE_TOP_Y - MOAT_BED_Y, rects: dug?.moats ?? [] }) };
        }
        return this.waterKept.water;
    }

    private waterSeen = { revision: -1, water: false };
    /** whether the undeformed ground goes under the water table anywhere (the editor's water brush) */
    hasWater(): boolean {
        if (this.waterSeen.revision !== this.baseRevision) {
            this.waterSeen = { revision: this.baseRevision, water: this.base.some((h) => h < MOAT_ICE_Y) };
        }
        return this.waterSeen.water;
    }

    /** whether the undeformed ground there lies near enough to the water table (mounds in the ring are dug through), all of it on the board */
    moatFits(m: MoatSite): boolean {
        if (Math.abs(m.x) + MOAT_OUTER > this.halfW || Math.abs(m.z) + MOAT_OUTER > this.halfH) return false;
        const rect = this.nodeRect(m.x - MOAT_OUTER, m.z - MOAT_OUTER, m.x + MOAT_OUTER, m.z + MOAT_OUTER);
        if (!rect) return false;
        const keep = this.nodeRect(m.x - 1, m.z - 1, m.x + 1, m.z + 1);
        if (!keep || this.base[keep.z0 * this.nx + keep.x0]! > MOAT_MAX_KEEP) return false;
        for (let iz = rect.z0; iz <= rect.z1; iz++) {
            for (let ix = rect.x0; ix <= rect.x1; ix++) {
                if (!inMoat(m, -this.halfW + ix * this.cellX, -this.halfH + iz * this.cellZ, true)) continue;
                const h = this.base[iz * this.nx + ix]!;
                if (h > MOAT_MAX_GROUND || h < MOAT_MIN_GROUND) return false;
            }
        }
        return true;
    }

    /** undo every deformation */
    reset(): void {
        const r = this.deformed;
        if (!r) return;
        for (let iz = r.z0; iz <= r.z1; iz++) {
            const row = iz * this.nx;
            for (let ix = r.x0; ix <= r.x1; ix++) this.heights[row + ix] = this.base[row + ix]!;
        }
        this.deformed = null;
        this.markDirty(r);
    }

    /** height at a world point — bilinear between nodes, clamped to the board edge outside it */
    sample(x: number, z: number): number {
        const y = this.blend(this.heights, x, z);
        const ice = this.iceLevel;
        return ice !== null && y < ice && this.iceAt(x, z) ? ice : y;
    }

    /**
     * The ground as the board mesh draws it (writeToGeometry): the deformed relief, never the
     * ice's top — a mesh draped at the ice's top lies in the water plane and fights it.
     */
    sampleDrawn(x: number, z: number): number {
        return this.blend(this.heights, x, z);
    }

    /** the bilinear blend of `h` (a lattice like heights) at a world point */
    private blend(h: Float32Array, x: number, z: number): number {
        const fx = (x + this.halfW) / this.cellX;
        const fz = (z + this.halfH) / this.cellZ;
        const maxX = this.nx - 2;
        const maxZ = this.nz - 2;
        const x0 = fx < 0 ? 0 : fx >= maxX ? maxX : Math.floor(fx);
        const z0 = fz < 0 ? 0 : fz >= maxZ ? maxZ : Math.floor(fz);
        const tx = fx - x0 < 0 ? 0 : fx - x0 > 1 ? 1 : fx - x0;
        const tz = fz - z0 < 0 ? 0 : fz - z0 > 1 ? 1 : fz - z0;
        const i = z0 * this.nx + x0;
        const y0 = h[i]! + (h[i + 1]! - h[i]!) * tx;
        const y1 = h[i + this.nx]! + (h[i + this.nx + 1]! - h[i + this.nx]!) * tx;
        return y0 + (y1 - y0) * tz;
    }

    /** {@link sample} without the ice: the bed as dug, frozen or not (where water lies and how deep, for the scenery) */
    sampleGround(x: number, z: number): number {
        const dug = this.wetGround?.revision === this.baseRevision ? this.wetGround.heights : this.heights;
        return this.blend(dug, x, z);
    }

    /**
     * Frozen water's top (moat.ts ICE_TOP_Y), null = none: lower ground is sampled at it — what
     * stands there stands on the ice, the drawn ground lies just under it (digMoats)
     */
    iceTop: number | null = null;

    /**
     * Height of the RENDERED board surface: the flat triangle of the ground mesh the point lies
     * in (PlaneGeometry splits each cell along the diagonal from (x0, z0+1) to (x0+1, z0)), not
     * the bilinear blend {@link sample} gives — on a twisted cell the two differ. Render-only:
     * for things that must lie exactly on the drawn ground (spell markers); the sim uses sample.
     */
    sampleSurface(x: number, z: number): number {
        const fx = (x + this.halfW) / this.cellX;
        const fz = (z + this.halfH) / this.cellZ;
        const maxX = this.nx - 2;
        const maxZ = this.nz - 2;
        const x0 = fx < 0 ? 0 : fx >= maxX ? maxX : Math.floor(fx);
        const z0 = fz < 0 ? 0 : fz >= maxZ ? maxZ : Math.floor(fz);
        const tx = fx - x0 < 0 ? 0 : fx - x0 > 1 ? 1 : fx - x0;
        const tz = fz - z0 < 0 ? 0 : fz - z0 > 1 ? 1 : fz - z0;
        const h = this.heights;
        const i = z0 * this.nx + x0;
        const h00 = h[i]!;
        const h10 = h[i + 1]!;
        const h01 = h[i + this.nx]!;
        const h11 = h[i + this.nx + 1]!;
        const y = tx + tz <= 1 ? h00 + (h10 - h00) * tx + (h01 - h00) * tz : h11 + (h01 - h11) * (1 - tx) + (h10 - h11) * (1 - tz);
        const ice = this.iceLevel;
        return ice !== null && y < ice && this.iceAt(x, z) ? ice : y;
    }

    /**
     * Press an oriented rectangle toward `targetY` (Hammer of the Gods): the
     * same rounded footprint the ground scar is painted with (corners ¼ of the
     * short side), fully pressed up to a thin rim that eases back to the
     * untouched ground at the footprint's edge.
     */
    flattenRect(cx: number, cz: number, halfWidth: number, halfDepth: number, yaw: number, targetY: number): void {
        const hw = Math.max(1e-3, halfWidth);
        const hd = Math.max(1e-3, halfDepth);
        const short = hw < hd ? hw : hd;
        const corner = short * FLATTEN_CORNER;
        const rim = Math.max(1e-3, short * FLATTEN_RIM);
        const c = detCos(yaw);
        const s = detSin(yaw);
        const reach = Math.sqrt(hw * hw + hd * hd);
        const rect = this.nodeRect(cx - reach, cz - reach, cx + reach, cz + reach);
        if (!rect) return;
        for (let iz = rect.z0; iz <= rect.z1; iz++) {
            const dz = -this.halfH + iz * this.cellZ - cz;
            const row = iz * this.nx;
            for (let ix = rect.x0; ix <= rect.x1; ix++) {
                const dx = -this.halfW + ix * this.cellX - cx;
                // signed distance to the rounded rectangle (negative inside)
                const qx = Math.abs(dx * c + dz * s) - (hw - corner);
                const qz = Math.abs(-dx * s + dz * c) - (hd - corner);
                const ox = qx > 0 ? qx : 0;
                const oz = qz > 0 ? qz : 0;
                const inner = qx > qz ? qx : qz;
                const dist = Math.sqrt(ox * ox + oz * oz) + (inner < 0 ? inner : 0) - corner;
                if (dist >= 0) continue;
                const w = dist <= -rim ? 1 : -dist / rim;
                const i = row + ix;
                this.heights[i] = clampBoardY(this.heights[i]!, this.heights[i]! + (targetY - this.heights[i]!) * w);
            }
        }
        this.noteDeformed(rect);
    }

    /**
     * A bowl: lowers the ground by `depth` at the center, fading to nothing at
     * `radius` ((1 − d²/r²)² falloff). Negative depth raises a mound. `floor` is
     * the lowest it may dig (the board's own floor by default): ground already
     * below it stays where it is, it just can't be dug further.
     */
    crater(cx: number, cz: number, radius: number, depth: number, floor: number = BOARD_MIN_Y): void {
        const r = Math.max(1e-3, radius);
        const r2 = r * r;
        const rect = this.nodeRect(cx - r, cz - r, cx + r, cz + r);
        if (!rect) return;
        for (let iz = rect.z0; iz <= rect.z1; iz++) {
            const dz = -this.halfH + iz * this.cellZ - cz;
            const row = iz * this.nx;
            for (let ix = rect.x0; ix <= rect.x1; ix++) {
                const dx = -this.halfW + ix * this.cellX - cx;
                const d2 = dx * dx + dz * dz;
                if (d2 >= r2) continue;
                const t = 1 - d2 / r2;
                const i = row + ix;
                const before = this.heights[i]!;
                const lo = before < floor ? before : floor;
                const hi = before > BOARD_MAX_Y ? before : BOARD_MAX_Y;
                const next = before - depth * t * t;
                this.heights[i] = next < lo ? lo : next > hi ? hi : next;
            }
        }
        this.noteDeformed(rect);
    }

    /**
     * A flat-bottomed pit: lowers every node inside `radius` by the same `depth`,
     * with only a narrow rim (the outer `rimShare` of the radius) easing back to the
     * untouched ground. Unlike {@link crater} there is no peak in the middle, so a
     * whole area drops evenly and its border is as low as its centre. `floor` is the
     * lowest it may dig; ground already below it stays where it is.
     *
     * Deterministic like the rest: sqrt is correctly rounded, the ease is a cubic.
     */
    melt(
        cx: number,
        cz: number,
        radius: number,
        depth: number,
        floor: number = BOARD_MIN_Y,
        rimShare = 0.2,
        /** discs the pit leaves alone (a building), each easing in over `KEEP_OUT_EASE` past its edge */
        keepOut: readonly { x: number; z: number; r: number }[] = [],
    ): void {
        const r = Math.max(1e-3, radius);
        const inner = r * (1 - rimShare);
        const span = Math.max(1e-3, r - inner);
        const rect = this.nodeRect(cx - r, cz - r, cx + r, cz + r);
        if (!rect) return;
        for (let iz = rect.z0; iz <= rect.z1; iz++) {
            const dz = -this.halfH + iz * this.cellZ - cz;
            const row = iz * this.nx;
            for (let ix = rect.x0; ix <= rect.x1; ix++) {
                const dx = -this.halfW + ix * this.cellX - cx;
                const d = Math.sqrt(dx * dx + dz * dz);
                if (d >= r) continue;
                let w = 1;
                if (d > inner) {
                    const t = (r - d) / span;
                    w = t * t * (3 - 2 * t);
                }
                for (const k of keepOut) {
                    const kx = -this.halfW + ix * this.cellX - k.x;
                    const kz = -this.halfH + iz * this.cellZ - k.z;
                    const kd = Math.sqrt(kx * kx + kz * kz);
                    if (kd >= k.r + KEEP_OUT_EASE) continue;
                    if (kd <= k.r) {
                        w = 0;
                        break;
                    }
                    const t = (kd - k.r) / KEEP_OUT_EASE;
                    w *= t * t * (3 - 2 * t);
                }
                if (w <= 0) continue;
                const i = row + ix;
                const before = this.heights[i]!;
                const lo = before < floor ? before : floor;
                const next = before - depth * w;
                this.heights[i] = next < lo ? lo : next;
            }
        }
        this.noteDeformed(rect);
    }

    /**
     * A thin raised ridge along the segment a→b, `halfWidth` to each side (and rounded at the
     * ends): raises every node by `add` × its profile — full across the middle 45% of the width,
     * then a steep cubic wall down to the untouched ground. Called in slices while a ridge grows,
     * so the total is `add` × slices. Nothing rises past the board's ceiling; `keepOut` discs
     * (buildings) are left alone. There is no operation to take it down again.
     *
     * Deterministic like the rest: sqrt is correctly rounded, the ease is a cubic.
     */
    ridge(
        ax: number,
        az: number,
        bx: number,
        bz: number,
        halfWidth: number,
        add: number,
        keepOut: readonly { x: number; z: number; r: number }[] = [],
    ): void {
        const hw = Math.max(1e-3, halfWidth);
        const flat = hw * 0.45;
        const wall = Math.max(1e-3, hw - flat);
        const rect = this.nodeRect(
            Math.min(ax, bx) - hw,
            Math.min(az, bz) - hw,
            Math.max(ax, bx) + hw,
            Math.max(az, bz) + hw,
        );
        if (!rect) return;
        const sx = bx - ax;
        const sz = bz - az;
        const len2 = sx * sx + sz * sz;
        for (let iz = rect.z0; iz <= rect.z1; iz++) {
            const wz = -this.halfH + iz * this.cellZ;
            const row = iz * this.nx;
            for (let ix = rect.x0; ix <= rect.x1; ix++) {
                const wx = -this.halfW + ix * this.cellX;
                // distance to the segment
                let t = len2 > 1e-9 ? ((wx - ax) * sx + (wz - az) * sz) / len2 : 0;
                t = t < 0 ? 0 : t > 1 ? 1 : t;
                const dx = wx - (ax + sx * t);
                const dz = wz - (az + sz * t);
                const d = Math.sqrt(dx * dx + dz * dz);
                if (d >= hw) continue;
                let w = 1;
                if (d > flat) {
                    const u = (hw - d) / wall;
                    w = u * u * (3 - 2 * u);
                }
                let keep = 1;
                for (const k of keepOut) {
                    const kx = wx - k.x;
                    const kz = wz - k.z;
                    const kd = Math.sqrt(kx * kx + kz * kz);
                    if (kd >= k.r + KEEP_OUT_EASE) continue;
                    if (kd <= k.r) {
                        keep = 0;
                        break;
                    }
                    const e = (kd - k.r) / KEEP_OUT_EASE;
                    keep *= e * e * (3 - 2 * e);
                }
                if (keep <= 0) continue;
                const i = row + ix;
                const before = this.heights[i]!;
                const hi = before > BOARD_MAX_Y ? before : BOARD_MAX_Y;
                const next = before + add * w * keep;
                this.heights[i] = next > hi ? hi : next;
            }
        }
        this.noteDeformed(rect);
    }

    /**
     * An impact crater: a bowl with a flat-ish floor (full `depth` inside half the radius, then
     * easing up to the untouched ground at `radius`) and, if `rim` is set, a ring of thrown-up
     * earth just outside it (`rim` high, centred 1.15 × radius out). `floor` is the lowest the
     * bowl may dig and the board's ceiling caps the rim; ground already past either stays put.
     * `keepOut` discs (buildings) are left alone, easing in over `KEEP_OUT_EASE`.
     *
     * Deterministic like the rest: sqrt is correctly rounded, the eases are cubics.
     */
    impact(
        cx: number,
        cz: number,
        radius: number,
        depth: number,
        rim = 0,
        floor: number = BOARD_MIN_Y,
        keepOut: readonly { x: number; z: number; r: number }[] = [],
    ): void {
        const r = Math.max(1e-3, radius);
        const reach = rim > 0 ? r * 1.5 : r;
        const rect = this.nodeRect(cx - reach, cz - reach, cx + reach, cz + reach);
        if (!rect) return;
        const flatTo = r * 0.5;
        const wall = Math.max(1e-3, r - flatTo);
        const ringAt = r * 1.15;
        const ringHalf = r * 0.35;
        for (let iz = rect.z0; iz <= rect.z1; iz++) {
            const dz = -this.halfH + iz * this.cellZ - cz;
            const row = iz * this.nx;
            for (let ix = rect.x0; ix <= rect.x1; ix++) {
                const dx = -this.halfW + ix * this.cellX - cx;
                const d = Math.sqrt(dx * dx + dz * dz);
                // bowl 1 -> 0 across the wall; ring 0 -> 1 -> 0 around ringAt
                let bowl = 0;
                if (d < r) {
                    if (d <= flatTo) bowl = 1;
                    else {
                        const t = (r - d) / wall;
                        bowl = t * t * (3 - 2 * t);
                    }
                }
                let ring = 0;
                if (rim > 0) {
                    const off = d > ringAt ? d - ringAt : ringAt - d;
                    if (off < ringHalf) {
                        const t = 1 - off / ringHalf;
                        ring = t * t * (3 - 2 * t);
                    }
                }
                if (bowl <= 0 && ring <= 0) continue;
                let keep = 1;
                for (const k of keepOut) {
                    const kx = -this.halfW + ix * this.cellX - k.x;
                    const kz = -this.halfH + iz * this.cellZ - k.z;
                    const kd = Math.sqrt(kx * kx + kz * kz);
                    if (kd >= k.r + KEEP_OUT_EASE) continue;
                    if (kd <= k.r) {
                        keep = 0;
                        break;
                    }
                    const t = (kd - k.r) / KEEP_OUT_EASE;
                    keep *= t * t * (3 - 2 * t);
                }
                if (keep <= 0) continue;
                const i = row + ix;
                const before = this.heights[i]!;
                const lo = before < floor ? before : floor;
                const hi = before > BOARD_MAX_Y ? before : BOARD_MAX_Y;
                let next = before - depth * bowl * keep;
                next = next < lo ? lo : next;
                next += rim * ring * keep;
                this.heights[i] = next > hi ? hi : next;
            }
        }
        this.noteDeformed(rect);
    }

    /** the changed node rectangle since the last call (null: nothing changed) */
    takeDirty(): TerrainRect | null {
        const r = this.dirty;
        this.dirty = null;
        return r;
    }

    /** a fingerprint of the current relief (state hash) */
    checksum(): number {
        let h = 0x811c9dc5;
        for (let i = 0; i < this.heights.length; i++) {
            h = Math.imul(h ^ Math.round(this.heights[i]! * 1024), 16777619);
        }
        return h >>> 0;
    }

    /**
     * Copy a node rectangle into a mesh laid out like the board (PlaneGeometry
     * cols·2 × rows·2, rotated flat): Y from the grid, normals from its slopes
     * (when the geometry has them), and upload just those rows.
     */
    writeToGeometry(geometry: BufferGeometry, rect: TerrainRect): void {
        const pos = geometry.attributes.position as BufferAttribute | undefined;
        if (!pos || pos.count !== this.nx * this.nz) return;
        const normal = geometry.attributes.normal as BufferAttribute | undefined;
        // normals of the ring around the rect see the change too
        const x0 = Math.max(0, rect.x0 - 1);
        const z0 = Math.max(0, rect.z0 - 1);
        const x1 = Math.min(this.nx - 1, rect.x1 + 1);
        const z1 = Math.min(this.nz - 1, rect.z1 + 1);
        const h = this.heights;
        for (let iz = z0; iz <= z1; iz++) {
            for (let ix = x0; ix <= x1; ix++) {
                const i = iz * this.nx + ix;
                pos.setY(i, h[i]!);
                if (!normal) continue;
                const l = h[iz * this.nx + Math.max(0, ix - 1)]!;
                const r = h[iz * this.nx + Math.min(this.nx - 1, ix + 1)]!;
                const u = h[Math.max(0, iz - 1) * this.nx + ix]!;
                const d = h[Math.min(this.nz - 1, iz + 1) * this.nx + ix]!;
                const gx = (r - l) / ((Math.min(this.nx - 1, ix + 1) - Math.max(0, ix - 1)) * this.cellX);
                const gz = (d - u) / ((Math.min(this.nz - 1, iz + 1) - Math.max(0, iz - 1)) * this.cellZ);
                const len = Math.sqrt(gx * gx + 1 + gz * gz);
                normal.setXYZ(i, -gx / len, 1 / len, -gz / len);
            }
        }
        const start = z0 * this.nx;
        const count = (z1 - z0 + 1) * this.nx;
        pos.clearUpdateRanges();
        pos.addUpdateRange(start * 3, count * 3);
        pos.needsUpdate = true;
        if (normal) {
            normal.clearUpdateRanges();
            normal.addUpdateRange(start * 3, count * 3);
            normal.needsUpdate = true;
        }
    }

    /** world-space bounds of a node rectangle */
    worldBounds(rect: TerrainRect): { minX: number; maxX: number; minZ: number; maxZ: number } {
        return {
            minX: -this.halfW + rect.x0 * this.cellX,
            maxX: -this.halfW + rect.x1 * this.cellX,
            minZ: -this.halfH + rect.z0 * this.cellZ,
            maxZ: -this.halfH + rect.z1 * this.cellZ,
        };
    }

    private nodeRect(minX: number, minZ: number, maxX: number, maxZ: number): TerrainRect | null {
        const x0 = Math.max(0, Math.ceil((minX + this.halfW) / this.cellX));
        const z0 = Math.max(0, Math.ceil((minZ + this.halfH) / this.cellZ));
        const x1 = Math.min(this.nx - 1, Math.floor((maxX + this.halfW) / this.cellX));
        const z1 = Math.min(this.nz - 1, Math.floor((maxZ + this.halfH) / this.cellZ));
        return x0 > x1 || z0 > z1 ? null : { x0, z0, x1, z1 };
    }

    private noteDeformed(rect: TerrainRect): void {
        this.deformed = union(this.deformed, rect);
        this.markDirty(rect);
    }

    private markDirty(rect: TerrainRect): void {
        this.dirty = union(this.dirty, rect);
        this.revision++;
    }

    /** bumps on every change to the heights — for readers that poll instead of taking the dirty rect */
    revision = 0;
}

function union(a: TerrainRect | null, b: TerrainRect): TerrainRect {
    if (!a) return { ...b };
    return { x0: Math.min(a.x0, b.x0), z0: Math.min(a.z0, b.z0), x1: Math.max(a.x1, b.x1), z1: Math.max(a.z1, b.z1) };
}
