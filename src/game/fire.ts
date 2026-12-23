/**
 * Shared oil / fire / acid hazard layer for the battlefield.
 *
 * Deterministic: no randomness, fixed neighbor order, integer cell indices.
 * Both peers must build the same field from the same actions + sim steps.
 *
 * - Oil AND acid persist across rounds (per-cell expiresRound). At battle
 *   start they pour left→right as drips (shield discs stay clear).
 * - Fire Spill pours the same way but is battle-only (cleared when the
 *   battle ends); weapon/meteor fire shares that channel.
 * - Igniting any oil cell flood-fills the whole connected oil component.
 */

import { unpackCells } from './battleCarry';
import { hypot } from './detMath';
import { CELL, STANDARD_MAP, type MapSize } from './map';
import type { SeatId } from './seats';
import { techsForUnit, type Loadout } from './techCatalog';
import type { TypeRegistry } from './content/typeRegistry';
import type { UnitType } from './units';

/** world units per hazard cell — finer than board tiles for splat connectivity */
export const HAZARD_CELL = 2;

/** default Oil Spill tactic stamp */
export const OIL_SPILL_RADIUS = 4 * CELL;
export const OIL_SPILL_DURATION_ROUNDS = 1;

/** default Acid Spill tactic stamp — same shape as oil, different per-step effect */
export const ACID_SPILL_RADIUS = 4 * CELL;
/** Directed oil (pitch bolts): splash extends backward / forward along flight. */
export const OIL_DIRECTED_BACK = 0.05;
export const OIL_DIRECTED_FWD = 0.95;
/** Stretch configured radius along flight (longer forward spray). */
export const OIL_DIRECTED_LENGTH_MUL = 1.75;
/** Quarter-width at the wide forward end (fraction of spill length). */
export const OIL_DIRECTED_CROSS = 0.28;
/** Narrow back end = wide end ÷ 4 (impact side). */
export const OIL_DIRECTED_TIP = OIL_DIRECTED_CROSS / 4;
/** Extra length after peak width — tapers to a point quickly. */
export const OIL_DIRECTED_TAIL_FRAC = 0.22;
/** a ground stamp splashed along a shot (forEachStampCells): its length per radius of the disc it replaces */
const SPLASH_LENGTH_PER_RADIUS = 1.5;
/** …and how wide it already is at the impact, of its full width (the pitch: 0.25) */
const SPLASH_START_FRAC = 0.7;
/** percent of MAX HP per second while standing in acid (a global rate, like OIL_SPEED_MULT) */
export const ACID_DPS_PERCENT = 3;

/** Fire Spill — same capsule as oil/acid; battle-seconds burn (not round expiry) */
export const FIRE_SPILL_RADIUS = 4 * CELL;
export const FROST_SPILL_RADIUS = 4 * CELL;
/**
 * A frost drop's hit (Frost Spill): who it lands on is frozen, then chilled (see
 * BattleSim.applyFrost). The frost left lying freezes nobody who walks through it; water
 * under it freezes over.
 */
export const GROUND_FROST = { freeze: 2.5, chill: 3, speedMult: 0.6 } as const;

/** after battle freeze, wait this long before the first drip starts falling */
export const HAZARD_POUR_DELAY_SEC = 0.55;
/** time to sweep drips from capsule start → end */
export const HAZARD_POUR_DURATION_SEC = 1.35;
/**
 * Frost Spill pours much faster than oil or fire: it is down within about a second of the
 * battle starting, before the armies get moving — a bridge you can count on.
 */
export const FROST_POUR_DELAY_SEC = 0.1;
export const FROST_POUR_DURATION_SEC = 0.5;
/** how long each drip falls through the air before hitting the ground */
export const HAZARD_DRIP_FALL_SEC = 0.4;

/** one oil/acid/fire capsule that pours left→right during battle */
export interface HazardPour {
    kind: 'oil' | 'acid' | 'fire' | 'frost';
    x: number;
    z: number;
    x2: number;
    z2: number;
    radius: number;
    /** seconds after battle freeze before the first drip starts falling */
    delaySeconds: number;
    /** seconds to sweep drips from start → end */
    durationSeconds: number;
    /** oil/acid: inclusive round expiry; unused for fire (0) */
    expiresRound: number;
    /** fire / frost: ground lifetime from impact */
    burnSeconds?: number;
    /** fire only: DPS intensity for the stamped disc */
    intensity?: number;
    /** fire only: {@link FIRE_TINT_NORMAL} or {@link FIRE_TINT_NOSCAR} */
    tint?: number;
    /**
     * Fire only: direct damage applied in the stamped disc when the drip lands
     * (dragon breath). Ward domes absorb like spell strikes.
     */
    damage?: number;
    /**
     * Air-fall before stamp (defaults to {@link HAZARD_DRIP_FALL_SEC}).
     * Use 0 for an instant ground paint (dragon breath ray).
     */
    fallSeconds?: number;
}

/** visual tint for ground fire (sim-stored; VFX + ground shader read it) */
export const FIRE_TINT_NORMAL = 0;
/**
 * Looks like normal orange fire, but does not bake a permanent wear scorch
 * (meteor shower). Same heat as {@link FIRE_TINT_NORMAL} — equal-DPS ordinary
 * fire clears this so scar suppression cannot stick after a real blaze joins.
 */
export const FIRE_TINT_NOSCAR = 2;

/**
 * How much an unlit oil slick slows what walks through it: ground units on an
 * oil cell move at this fraction of their normal speed. 0.5 = half speed.
 *
 * "Unlit" needs no check of its own — igniting a slick CONSUMES it
 * (`consumeOilUnderFire` zeroes the cell as `igniteConnectedOil` turns it to
 * fire), so a burning cell is fire, never oil, and this can only ever apply to
 * a slick nobody has lit. Flyers are exempt at the call site, which is the one
 * place this is read: `steerToward`'s speed term.
 */
export const OIL_SPEED_MULT = 0.5;

/** ground circle of an active ward stone (blocks oil stamps into its disc) */
export type ShieldDisk = { x: number; z: number; radius: number };

/** every living ward stone disc (oil cannot enter any dome) */
export function livingShieldDisks(
    units: readonly {
        consumed: boolean;
        destroyed: boolean;
        world: { x: number; z: number };
        type: { shield?: { radius: number } };
    }[],
): ShieldDisk[] {
    const out: ShieldDisk[] = [];
    for (const u of units) {
        if (u.consumed || u.destroyed) continue;
        const spec = u.type.shield;
        if (!spec) continue;
        out.push({ x: u.world.x, z: u.world.z, radius: spec.radius });
    }
    return out;
}

export function insideAnyShield(x: number, z: number, shields: readonly ShieldDisk[]): boolean {
    for (const s of shields) {
        const dx = x - s.x;
        const dz = z - s.z;
        if (dx * dx + dz * dz <= s.radius * s.radius) return true;
    }
    return false;
}

/** first ward disc covering a world XZ point (if any) */
export function shieldAtPoint(
    x: number,
    z: number,
    shields: readonly ShieldDisk[],
): ShieldDisk | null {
    for (const s of shields) {
        const dx = x - s.x;
        const dz = z - s.z;
        if (dx * dx + dz * dz <= s.radius * s.radius) return s;
    }
    return null;
}

export interface FireBurnSpec {
    /** damage per second while burning */
    dps: number;
    /** seconds; re-hit refreshes the timer */
    duration: number;
}

export interface FireGroundSpec {
    /** how much ground lights up around the impact */
    radius: number;
    /** active flame lifetime (battle seconds) */
    duration: number;
    /** DPS applied each step to ground units standing in the fire */
    intensity: number;
}

/** weapon / rocket profile — burn victims, ignite ground, and/or stamp oil */
export interface FireProfile {
    burn?: FireBurnSpec;
    ground?: FireGroundSpec;
    /** splash oil onto the shared hazard layer at impact (shield discs stay clear) */
    oil?: { radius: number };
}

/**
 * UnitType.fire plus any owned tech `fire` profiles. Tech fields overlay
 * (tech oil/ground/burn replace missing base fields; both present → tech wins).
 */
export function resolveFireProfile(
    type: UnitType,
    seat: SeatId,
    hasTech: (seat: SeatId, typeId: string, techId: string) => boolean,
    types: TypeRegistry,
    loadout?: Loadout,
): FireProfile | undefined {
    let profile: FireProfile | undefined = type.fire
        ? {
              burn: type.fire.burn ? { ...type.fire.burn } : undefined,
              ground: type.fire.ground ? { ...type.fire.ground } : undefined,
              oil: type.fire.oil ? { ...type.fire.oil } : undefined,
          }
        : undefined;
    for (const tech of techsForUnit(type, types, loadout)) {
        if (!tech.fire || !hasTech(seat, type.id, tech.id)) continue;
        if (!profile) profile = {};
        if (tech.fire.burn) profile.burn = { ...tech.fire.burn };
        if (tech.fire.ground) profile.ground = { ...tech.fire.ground };
        if (tech.fire.oil) profile.oil = { ...tech.fire.oil };
    }
    if (!profile?.burn && !profile?.ground && !profile?.oil) return undefined;
    return profile;
}

/** how strongly a unit type takes burn damage (1 = normal, 0 = immune) */
export interface BurnAffinity {
    takenMult: number;
    durationMult?: number;
}

export function mapHazardSize(size: MapSize = STANDARD_MAP): {
    cols: number;
    rows: number;
    width: number;
    height: number;
    halfW: number;
    halfH: number;
} {
    const cols = size.zoneCols + 2 * size.flankCols + 2 * size.rimCells;
    const rows = 2 * size.zoneRows + size.neutralRows + 2 * size.rimCells;
    const width = cols * CELL;
    const height = rows * CELL;
    return { cols, rows, width, height, halfW: width / 2, halfH: height / 2 };
}

/**
 * One shared oil+fire grid. Match state owns oil; BattleSim clones oil and
 * owns fire for the battle, then returns remaining oil at battle end.
 */
export class HazardField {
    readonly cellCols: number;
    readonly cellRows: number;
    readonly cellSize: number;
    readonly halfW: number;
    readonly halfH: number;
    /** last inclusive round the oil cell remains (0 = empty) */
    readonly oilExpires: Uint16Array;
    /** sim elapsed when fire in this cell ends (0 = empty) */
    readonly fireUntil: Float32Array;
    /** DPS while standing in this fire cell */
    readonly fireDps: Float32Array;
    /** visual tint per fire cell ({@link FIRE_TINT_NORMAL} / {@link FIRE_TINT_NOSCAR}) */
    readonly fireTint: Uint8Array;
    /** last inclusive round the acid cell remains (0 = empty) — same model as oilExpires */
    readonly acidExpires: Uint16Array;
    /** sim elapsed when timed acid in this cell dries up (0 = none: it lasts its rounds, acidExpires) — this battle only, like frost */
    readonly acidUntil: Float32Array;
    /** sim elapsed when the ground frost in this cell thaws (0 = none) — this battle only, like fire */
    readonly frostUntil: Float32Array;

    constructor(mapSize: MapSize = STANDARD_MAP, cellSize = HAZARD_CELL) {
        const m = mapHazardSize(mapSize);
        this.cellSize = cellSize;
        this.halfW = m.halfW;
        this.halfH = m.halfH;
        this.cellCols = Math.ceil(m.width / cellSize);
        this.cellRows = Math.ceil(m.height / cellSize);
        const n = this.cellCols * this.cellRows;
        this.oilExpires = new Uint16Array(n);
        this.fireUntil = new Float32Array(n);
        this.fireDps = new Float32Array(n);
        this.fireTint = new Uint8Array(n);
        this.acidExpires = new Uint16Array(n);
        this.acidUntil = new Float32Array(n);
        this.frostUntil = new Float32Array(n);
    }

    /** empty field with the same dimensions (used by clone helpers) */
    static blankLike(src: HazardField): HazardField {
        const f = Object.create(HazardField.prototype) as HazardField;
        (f as { cellCols: number }).cellCols = src.cellCols;
        (f as { cellRows: number }).cellRows = src.cellRows;
        (f as { cellSize: number }).cellSize = src.cellSize;
        (f as { halfW: number }).halfW = src.halfW;
        (f as { halfH: number }).halfH = src.halfH;
        const n = src.cellCols * src.cellRows;
        (f as { oilExpires: Uint16Array }).oilExpires = new Uint16Array(n);
        (f as { fireUntil: Float32Array }).fireUntil = new Float32Array(n);
        (f as { fireDps: Float32Array }).fireDps = new Float32Array(n);
        (f as { fireTint: Uint8Array }).fireTint = new Uint8Array(n);
        (f as unknown as { fireLatest: number }).fireLatest = 0;
        (f as { acidExpires: Uint16Array }).acidExpires = new Uint16Array(n);
        (f as { acidUntil: Float32Array }).acidUntil = new Float32Array(n);
        (f as { frostUntil: Float32Array }).frostUntil = new Float32Array(n);
        (f as unknown as { frostLatest: number }).frostLatest = 0;
        return f;
    }

    index(cx: number, cz: number): number {
        return cz * this.cellCols + cx;
    }

    inBounds(cx: number, cz: number): boolean {
        return cx >= 0 && cz >= 0 && cx < this.cellCols && cz < this.cellRows;
    }

    /** world → cell (deterministic floor toward -∞ via Math.floor) */
    worldToCell(x: number, z: number): { cx: number; cz: number } {
        const cx = Math.floor((x + this.halfW) / this.cellSize);
        const cz = Math.floor((z + this.halfH) / this.cellSize);
        return { cx, cz };
    }

    cellCenter(cx: number, cz: number): { x: number; z: number } {
        return {
            x: -this.halfW + (cx + 0.5) * this.cellSize,
            z: -this.halfH + (cz + 0.5) * this.cellSize,
        };
    }

    /** the burning cells at `fireListNow`, for the visuals' many passes per frame; null = changed since (never sim state) */
    private fireList: number[] | null = null;
    private fireListNow = -1;
    /**
     * The latest time any cell was set to burn until; 0 = every cell is out and swept (tickFire).
     * Lets the per-step passes over the whole grid stop while nothing burns.
     */
    private fireLatest = 0;

    /** something burns at `now` (false: no cell does — the grid need not be walked) */
    anyFire(now: number): boolean {
        return this.fireLatest > now;
    }

    clearFire(): void {
        this.fireList = null;
        this.fireLatest = 0;
        this.fireUntil.fill(0);
        this.fireDps.fill(0);
        this.fireTint.fill(0);
    }

    /** the latest time any cell holds frost until; 0 = none (the grid need not be walked) */
    private frostLatest = 0;

    /** ground frost lies anywhere at `now` */
    anyFrost(now: number): boolean {
        return this.frostLatest > now;
    }

    clearFrost(): void {
        this.frostLatest = 0;
        this.frostUntil.fill(0);
    }

    /**
     * Lay ground frost on a disc until `now + duration`. It puts out the fire it falls on
     * (and fire stamped later puts the frost out: {@link setFireCell}). Ward discs stay clear.
     */
    stampFrost(x: number, z: number, radius: number, now: number, duration: number, blockedBy: readonly ShieldDisk[] = [], splash?: { x: number; z: number }): void {
        if (radius <= 0 || duration <= 0) return;
        const until = now + duration;
        this.forEachStampCells(x, z, radius, splash, (wx, wz, cx, cz) => {
            if (blockedBy.length > 0 && insideAnyShield(wx, wz, blockedBy)) return;
            const i = this.index(cx, cz);
            if (this.frostUntil[i]! < until) this.frostUntil[i] = until;
            if (until > this.frostLatest) this.frostLatest = until;
            if (this.fireUntil[i]! !== 0) {
                this.fireList = null;
                this.fireUntil[i] = 0;
                this.fireDps[i] = 0;
                this.fireTint[i] = 0;
            }
        });
    }

    /** expire thawed frost cells (call each sim step) */
    tickFrost(now: number): void {
        if (this.frostLatest === 0) return;
        for (let i = 0; i < this.frostUntil.length; i++) {
            if (this.frostUntil[i]! !== 0 && this.frostUntil[i]! <= now) this.frostUntil[i] = 0;
        }
        if (this.frostLatest <= now) this.frostLatest = 0;
    }

    hasFrostAt(x: number, z: number, now: number): boolean {
        const { cx, cz } = this.worldToCell(x, z);
        if (!this.inBounds(cx, cz)) return false;
        return this.frostUntil[this.index(cx, cz)]! > now;
    }

    /** iterate frosted cell centers, row by row (deterministic) — for the sim and the VFX */
    forEachFrostCell(now: number, fn: (x: number, z: number, until: number) => void): void {
        if (!this.anyFrost(now)) return;
        for (let i = 0; i < this.frostUntil.length; i++) {
            const until = this.frostUntil[i]!;
            if (until <= now) continue;
            const cx = i % this.cellCols;
            const c = this.cellCenter(cx, (i - cx) / this.cellCols);
            fn(c.x, c.z, until);
        }
    }

    clearOil(): void {
        this.oilExpires.fill(0);
    }

    clearAcid(): void {
        this.acidExpires.fill(0);
        this.acidUntil.fill(0);
    }

    /** dry up timed acid whose time is over (call each sim step; see stampAcid's `timed`) */
    tickAcid(now: number): void {
        if (!this.acidTimed) return;
        let any = false;
        for (let i = 0; i < this.acidUntil.length; i++) {
            const u = this.acidUntil[i]!;
            if (u === 0) continue;
            if (u <= now) {
                this.acidUntil[i] = 0;
                this.acidExpires[i] = 0;
            } else any = true;
        }
        this.acidTimed = any;
    }

    /** some cell holds timed acid (tickAcid has work) */
    private acidTimed = false;

    /** wipe oil cells that sit inside any of the given ward discs */
    clearOilInsideShields(shields: readonly ShieldDisk[]): void {
        if (shields.length === 0) return;
        for (let cz = 0; cz < this.cellRows; cz++) {
            for (let cx = 0; cx < this.cellCols; cx++) {
                const i = this.index(cx, cz);
                if (this.oilExpires[i]! === 0) continue;
                const c = this.cellCenter(cx, cz);
                if (insideAnyShield(c.x, c.z, shields)) this.oilExpires[i] = 0;
            }
        }
    }

    /** wipe acid cells that sit inside any of the given ward discs */
    clearAcidInsideShields(shields: readonly ShieldDisk[]): void {
        if (shields.length === 0) return;
        for (let cz = 0; cz < this.cellRows; cz++) {
            for (let cx = 0; cx < this.cellCols; cx++) {
                const i = this.index(cx, cz);
                if (this.acidExpires[i]! === 0) continue;
                const c = this.cellCenter(cx, cz);
                if (insideAnyShield(c.x, c.z, shields)) this.acidExpires[i] = 0;
            }
        }
    }

    /** drop oil that has expired before `round` (inclusive last round already passed) */
    expireOilBefore(round: number): void {
        for (let i = 0; i < this.oilExpires.length; i++) {
            const exp = this.oilExpires[i]!;
            if (exp !== 0 && exp < round) this.oilExpires[i] = 0;
        }
    }

    /** drop acid that has expired before `round` — same rule as expireOilBefore */
    expireAcidBefore(round: number): void {
        for (let i = 0; i < this.acidExpires.length; i++) {
            const exp = this.acidExpires[i]!;
            if (exp !== 0 && exp < round) this.acidExpires[i] = 0;
        }
    }

    /** copy oil + acid (+ empty fire) for a new battle — fire never carries over */
    cloneForBattle(): HazardField {
        const copy = HazardField.blankLike(this);
        copy.oilExpires.set(this.oilExpires);
        copy.acidExpires.set(this.acidExpires);
        return copy;
    }

    /** replace match oil + acid with post-battle remainders (fire discarded) */
    adoptOilFrom(battle: HazardField): void {
        this.oilExpires.set(battle.oilExpires);
        this.acidExpires.set(battle.acidExpires);
        // timed acid is this battle's only, like frost: it does not outlast it
        for (let i = 0; i < this.acidExpires.length; i++) if (battle.acidUntil[i] !== 0) this.acidExpires[i] = 0;
        this.acidUntil.fill(0);
        this.clearFire();
        this.clearFrost();
    }

    /** what adoptOilFrom keeps, put back from a replay's battle carry (battleCarry.ts) */
    restoreLeftovers(oil?: readonly number[], acid?: readonly number[]): void {
        unpackCells(this.oilExpires, oil);
        unpackCells(this.acidExpires, acid);
        this.acidUntil.fill(0);
        this.clearFire();
        this.clearFrost();
    }

    /**
     * Visit cell centers covered by a disc stamp (same geometry as
     * {@link stampOil} / fire discs). No mutation — used for placement preview.
     */
    forEachDiscCells(
        x: number,
        z: number,
        radius: number,
        fn: (wx: number, wz: number, cx: number, cz: number) => void,
    ): void {
        if (radius <= 0) return;
        const r2 = radius * radius;
        const { cx: c0, cz: z0 } = this.worldToCell(x, z);
        const span = Math.ceil(radius / this.cellSize) + 1;
        for (let cz = z0 - span; cz <= z0 + span; cz++) {
            for (let cx = c0 - span; cx <= c0 + span; cx++) {
                if (!this.inBounds(cx, cz)) continue;
                const c = this.cellCenter(cx, cz);
                const dx = c.x - x;
                const dz = c.z - z;
                if (dx * dx + dz * dz > r2) continue;
                fn(c.x, c.z, cx, cz);
            }
        }
    }

    /**
     * Stadium / capsule: cells within `radius` of either endpoint or the
     * segment between them. Same silhouette as a two-circle oil spill.
     */
    forEachCapsuleCells(
        ax: number,
        az: number,
        bx: number,
        bz: number,
        radius: number,
        fn: (wx: number, wz: number, cx: number, cz: number) => void,
    ): void {
        if (radius <= 0) return;
        const r2 = radius * radius;
        const minX = Math.min(ax, bx) - radius;
        const maxX = Math.max(ax, bx) + radius;
        const minZ = Math.min(az, bz) - radius;
        const maxZ = Math.max(az, bz) + radius;
        const { cx: c0 } = this.worldToCell(minX, minZ);
        const { cx: c1 } = this.worldToCell(maxX, maxZ);
        const { cz: z0 } = this.worldToCell(minX, minZ);
        const { cz: z1 } = this.worldToCell(maxX, maxZ);
        const abx = bx - ax;
        const abz = bz - az;
        const ab2 = abx * abx + abz * abz;
        for (let cz = z0; cz <= z1; cz++) {
            for (let cx = c0; cx <= c1; cx++) {
                if (!this.inBounds(cx, cz)) continue;
                const c = this.cellCenter(cx, cz);
                let d2: number;
                if (ab2 < 1e-12) {
                    const dx = c.x - ax;
                    const dz = c.z - az;
                    d2 = dx * dx + dz * dz;
                } else {
                    let t = ((c.x - ax) * abx + (c.z - az) * abz) / ab2;
                    if (t < 0) t = 0;
                    else if (t > 1) t = 1;
                    const qx = ax + abx * t;
                    const qz = az + abz * t;
                    const dx = c.x - qx;
                    const dz = c.z - qz;
                    d2 = dx * dx + dz * dz;
                }
                if (d2 > r2) continue;
                fn(c.x, c.z, cx, cz);
            }
        }
    }

    /**
     * Splash wedge + tail: narrow → full width, then a short extension that
     * pinches to a point (quadratic taper on the tail = fast narrow).
     */
    forEachDirectedSplashCells(
        backX: number,
        backZ: number,
        dirX: number,
        dirZ: number,
        mainLength: number,
        tailLength: number,
        startQuarterW: number,
        peakQuarterW: number,
        tailTipQuarterW: number,
        fn: (wx: number, wz: number, cx: number, cz: number) => void,
    ): void {
        const totalLength = mainLength + tailLength;
        if (totalLength <= 0) return;
        const maxQuarter = Math.max(startQuarterW, peakQuarterW, tailTipQuarterW);
        if (maxQuarter <= 0) return;
        const len = hypot(dirX, dirZ);
        if (len < 1e-9) {
            this.forEachDiscCells(backX, backZ, maxQuarter, fn);
            return;
        }
        dirX /= len;
        dirZ /= len;
        const perpX = -dirZ;
        const perpZ = dirX;
        const gridSpan = Math.ceil((totalLength + maxQuarter * 2) / this.cellSize) + 1;
        const { cx: c0, cz: z0 } = this.worldToCell(backX, backZ);
        for (let cz = z0 - gridSpan; cz <= z0 + gridSpan; cz++) {
            for (let cx = c0 - gridSpan; cx <= c0 + gridSpan; cx++) {
                if (!this.inBounds(cx, cz)) continue;
                const c = this.cellCenter(cx, cz);
                const dx = c.x - backX;
                const dz = c.z - backZ;
                const along = dx * dirX + dz * dirZ;
                if (along < 0 || along > totalLength) continue;
                let quarterW: number;
                if (along <= mainLength || tailLength <= 0) {
                    const t = mainLength > 0 ? along / mainLength : 0;
                    quarterW = startQuarterW * (1 - t) + peakQuarterW * t;
                } else {
                    const u = (along - mainLength) / tailLength;
                    const pinch = 1 - u * u;
                    quarterW = peakQuarterW * pinch + tailTipQuarterW * (1 - pinch);
                }
                const perp = Math.abs(dx * perpX + dz * perpZ);
                if (perp > quarterW) continue;
                fn(c.x, c.z, cx, cz);
            }
        }
    }

    /**
     * The cells a splash covers where a shot comes down going (dirX, dirZ): the pitch splash's
     * shape ({@link stampOilDirected}) — narrow at the impact, full width further on, a short
     * tail pinching to a point. `length` sizes it like the oil's radius. No direction: a disc.
     */
    forEachSplashCells(
        impactX: number,
        impactZ: number,
        length: number,
        dirX: number,
        dirZ: number,
        fn: (wx: number, wz: number, cx: number, cz: number) => void,
        /** how wide it already is at the impact, of its full width (the pitch splash: 0.25) */
        startFrac = OIL_DIRECTED_TIP / OIL_DIRECTED_CROSS,
    ): void {
        const slen = hypot(dirX, dirZ);
        if (slen < 1e-6) {
            this.forEachDiscCells(impactX, impactZ, length * 0.5, fn);
            return;
        }
        dirX /= slen;
        dirZ /= slen;
        const span = length * OIL_DIRECTED_LENGTH_MUL;
        const mainLen = (OIL_DIRECTED_BACK + OIL_DIRECTED_FWD) * span;
        this.forEachDirectedSplashCells(
            impactX - dirX * OIL_DIRECTED_BACK * span,
            impactZ - dirZ * OIL_DIRECTED_BACK * span,
            dirX,
            dirZ,
            mainLen,
            mainLen * OIL_DIRECTED_TAIL_FRAC,
            span * OIL_DIRECTED_CROSS * startFrac,
            span * OIL_DIRECTED_CROSS,
            span * OIL_DIRECTED_TIP * 0.35,
            fn,
        );
    }

    /**
     * A disc, or with `splash` a shot's splash along its direction ({@link forEachSplashCells}):
     * shorter than the pitch's and already wide where it hits — the bulk of it at the impact.
     */
    private forEachStampCells(x: number, z: number, radius: number, splash: { x: number; z: number } | undefined, fn: (wx: number, wz: number, cx: number, cz: number) => void): void {
        if (splash) this.forEachSplashCells(x, z, radius * SPLASH_LENGTH_PER_RADIUS, splash.x, splash.z, fn, SPLASH_START_FRAC);
        else this.forEachDiscCells(x, z, radius, fn);
    }

    /**
     * Stamp a disc of oil. Overlapping cells keep the later expiry
     * (`Math.max`). Order of cell writes is row-major ix, iz — deterministic.
     * Pass battle `now` so oil cannot land under (or stay next to) live flame.
     */
    stampOil(
        x: number,
        z: number,
        radius: number,
        expiresRound: number,
        blockedBy: readonly ShieldDisk[] = [],
        now?: number,
    ): void {
        if (expiresRound <= 0) return;
        this.forEachDiscCells(x, z, radius, (wx, wz, cx, cz) => {
            if (blockedBy.length > 0 && insideAnyShield(wx, wz, blockedBy)) return;
            const i = this.index(cx, cz);
            // flame already owns this cell — oil would be burned instantly
            if (now !== undefined && this.fireUntil[i]! > now) return;
            const prev = this.oilExpires[i]!;
            this.oilExpires[i] = prev === 0 ? expiresRound : Math.max(prev, expiresRound);
        });
        if (now !== undefined) this.igniteOilTouchingFire(now);
    }

    /**
     * Splash: narrow at impact → full width → short tail pinching to a point.
     */
    stampOilDirected(
        impactX: number,
        impactZ: number,
        length: number,
        dirX: number,
        dirZ: number,
        expiresRound: number,
        blockedBy: readonly ShieldDisk[] = [],
        now?: number,
    ): void {
        if (expiresRound <= 0 || length <= 0) return;
        const slen = hypot(dirX, dirZ);
        if (slen < 1e-6) {
            this.stampOil(impactX, impactZ, length * 0.5, expiresRound, blockedBy, now);
            return;
        }
        dirX /= slen;
        dirZ /= slen;
        const span = length * OIL_DIRECTED_LENGTH_MUL;
        const backX = impactX - dirX * OIL_DIRECTED_BACK * span;
        const backZ = impactZ - dirZ * OIL_DIRECTED_BACK * span;
        const mainLen = (OIL_DIRECTED_BACK + OIL_DIRECTED_FWD) * span;
        const tailLen = mainLen * OIL_DIRECTED_TAIL_FRAC;
        const startQuarter = span * OIL_DIRECTED_TIP;
        const peakQuarter = span * OIL_DIRECTED_CROSS;
        const tailTipQuarter = startQuarter * 0.35;
        this.forEachDirectedSplashCells(
            backX,
            backZ,
            dirX,
            dirZ,
            mainLen,
            tailLen,
            startQuarter,
            peakQuarter,
            tailTipQuarter,
            (wx, wz, cx, cz) => {
                if (blockedBy.length > 0 && insideAnyShield(wx, wz, blockedBy)) return;
                const i = this.index(cx, cz);
                if (now !== undefined && this.fireUntil[i]! > now) return;
                const prev = this.oilExpires[i]!;
                this.oilExpires[i] = prev === 0 ? expiresRound : Math.max(prev, expiresRound);
            },
        );
        if (now !== undefined) this.igniteOilTouchingFire(now);
    }

    /** stamp oil into a two-circle capsule (strip + both discs) */
    stampOilCapsule(
        ax: number,
        az: number,
        bx: number,
        bz: number,
        radius: number,
        expiresRound: number,
        /** cells inside these discs are skipped (enemy ward stones) */
        blockedBy: readonly ShieldDisk[] = [],
    ): void {
        if (expiresRound <= 0) return;
        this.forEachCapsuleCells(ax, az, bx, bz, radius, (wx, wz, cx, cz) => {
            if (blockedBy.length > 0 && insideAnyShield(wx, wz, blockedBy)) return;
            const i = this.index(cx, cz);
            const prev = this.oilExpires[i]!;
            this.oilExpires[i] = prev === 0 ? expiresRound : Math.max(prev, expiresRound);
        });
    }

    /** stamp a disc of acid (ward discs skipped) — used by progressive pour drips */
    stampAcid(
        x: number,
        z: number,
        radius: number,
        expiresRound: number,
        blockedBy: readonly ShieldDisk[] = [],
        /** a shot's direction: splashed along it (forEachSplashCells) instead of a disc */
        splash?: { x: number; z: number },
        /** acid that dries up: at sim elapsed `until` (else it lasts its rounds). Acid already lying
         *  there for its rounds stays so; timed on timed keeps the later end */
        until?: number,
    ): void {
        if (expiresRound <= 0) return;
        this.forEachStampCells(x, z, radius, splash, (wx, wz, cx, cz) => {
            if (blockedBy.length > 0 && insideAnyShield(wx, wz, blockedBy)) return;
            const i = this.index(cx, cz);
            const prev = this.acidExpires[i]!;
            if (until !== undefined) {
                if (prev !== 0 && this.acidUntil[i] === 0) return; // lasting acid already: stays
                this.acidUntil[i] = Math.max(this.acidUntil[i]!, until);
                this.acidTimed = true;
            } else this.acidUntil[i] = 0;
            this.acidExpires[i] = prev === 0 ? expiresRound : Math.max(prev, expiresRound);
        });
    }

    /**
     * Stamp acid into a two-circle capsule — same geometry / expiry / ward
     * blocking as {@link stampOilCapsule}. Prefer progressive drips in battle;
     * this remains for any full-capsule commit helpers.
     */
    stampAcidCapsule(
        ax: number,
        az: number,
        bx: number,
        bz: number,
        radius: number,
        expiresRound: number,
        /** cells inside these discs are skipped (enemy ward stones) */
        blockedBy: readonly ShieldDisk[] = [],
    ): void {
        if (expiresRound <= 0) return;
        this.forEachCapsuleCells(ax, az, bx, bz, radius, (wx, wz, cx, cz) => {
            if (blockedBy.length > 0 && insideAnyShield(wx, wz, blockedBy)) return;
            const i = this.index(cx, cz);
            const prev = this.acidExpires[i]!;
            this.acidExpires[i] = prev === 0 ? expiresRound : Math.max(prev, expiresRound);
        });
    }

    hasAcidAt(x: number, z: number): boolean {
        const { cx, cz } = this.worldToCell(x, z);
        if (!this.inBounds(cx, cz)) return false;
        return this.acidExpires[this.index(cx, cz)]! !== 0;
    }

    /** iterate active acid cell centers (for VFX — order is deterministic) */
    forEachAcidCell(fn: (x: number, z: number, expiresRound: number) => void): void {
        for (let cz = 0; cz < this.cellRows; cz++) {
            for (let cx = 0; cx < this.cellCols; cx++) {
                const i = this.index(cx, cz);
                const exp = this.acidExpires[i]!;
                if (exp === 0) continue;
                const c = this.cellCenter(cx, cz);
                fn(c.x, c.z, exp);
            }
        }
    }

    /**
     * Light a disc of ground fire at battle time `now`, lasting until
     * `now + duration`. Then ignite every oil cell connected to those seeds.
     * Returns how many oil cells were consumed (for VFX events).
     * Cells inside `blockedBy` ward discs are skipped (Fire Spill / shields).
     */
    stampFire(
        x: number,
        z: number,
        radius: number,
        now: number,
        duration: number,
        intensity: number,
        blockedBy: readonly ShieldDisk[] = [],
        tint: number = FIRE_TINT_NORMAL,
        /** a shot's direction: splashed along it (forEachSplashCells) instead of a disc */
        splash?: { x: number; z: number },
    ): number {
        if (radius <= 0 || duration <= 0 || intensity <= 0) return 0;
        const until = now + duration;
        const seedOil: number[] = [];

        this.forEachStampCells(x, z, radius, splash, (wx, wz, cx, cz) => {
            if (blockedBy.length > 0 && insideAnyShield(wx, wz, blockedBy)) return;
            const i = this.index(cx, cz);
            this.setFireCell(i, until, intensity, tint);
            if (this.oilExpires[i]! !== 0) seedOil.push(i);
        });

        const consumed = this.igniteConnectedOil(seedOil, until, intensity, tint);
        // any oil that somehow still sits under the new blaze is gone
        this.consumeOilUnderFire(now);
        return consumed;
    }

    /** oil cannot remain under active flame — burned away immediately */
    consumeOilUnderFire(now: number): void {
        for (let i = 0; i < this.oilExpires.length; i++) {
            if (this.fireUntil[i]! > now && this.oilExpires[i]! !== 0) {
                this.oilExpires[i] = 0;
            }
        }
    }

    /**
     * Oil that touches a live fire cell ignites as one connected component
     * (e.g. pitch bolted next to an existing blaze).
     */
    igniteOilTouchingFire(now: number): number {
        const seeds: number[] = [];
        let until = now;
        let intensity = 0;
        let tint = FIRE_TINT_NORMAL;
        const neigh = [-1, 1, -this.cellCols, this.cellCols];
        for (let i = 0; i < this.fireUntil.length; i++) {
            const fireUntil = this.fireUntil[i]!;
            if (fireUntil <= now) continue;
            until = Math.max(until, fireUntil);
            if (this.fireDps[i]! > intensity) {
                intensity = this.fireDps[i]!;
                tint = this.fireTint[i]!;
            } else if (this.fireDps[i]! === intensity) {
                // Equal heat: prefer scar-capable over NOSCAR so oil spread does not inherit meteor suppression.
                if (tint === FIRE_TINT_NOSCAR) tint = this.fireTint[i]!;
            }
            if (this.oilExpires[i]! !== 0) seeds.push(i);
            const cx = i % this.cellCols;
            const cz = (i / this.cellCols) | 0;
            for (const d of neigh) {
                const j = i + d;
                if (j < 0 || j >= this.oilExpires.length) continue;
                if (d === -1 && cx === 0) continue;
                if (d === 1 && cx === this.cellCols - 1) continue;
                if (d === -this.cellCols && cz === 0) continue;
                if (d === this.cellCols && cz === this.cellRows - 1) continue;
                if (this.oilExpires[j]! !== 0) seeds.push(j);
            }
        }
        if (seeds.length === 0 || intensity <= 0) {
            this.consumeOilUnderFire(now);
            return 0;
        }
        const consumed = this.igniteConnectedOil(seeds, until, intensity, tint);
        this.consumeOilUnderFire(now);
        return consumed;
    }

    private setFireCell(i: number, until: number, intensity: number, tint: number = FIRE_TINT_NORMAL): void {
        this.fireList = null;
        // fire melts the ground frost it reaches
        this.frostUntil[i] = 0;
        const prev = this.fireUntil[i]!;
        if (prev === 0 || until > prev) this.fireUntil[i] = until;
        if (until > this.fireLatest) this.fireLatest = until;
        const prevDps = this.fireDps[i]!;
        if (intensity > prevDps) {
            this.fireDps[i] = intensity;
            this.fireTint[i] = tint;
        } else if (
            intensity === prevDps &&
            this.fireTint[i] === FIRE_TINT_NOSCAR &&
            tint !== FIRE_TINT_NOSCAR
        ) {
            // Same heat, but scar-capable fire joins — drop meteor
            // "no scar" so wear can bake. NOSCAR must not stick once ordinary
            // blaze of equal DPS occupies the cell.
            this.fireTint[i] = tint;
        }
    }

    /**
     * BFS over oil cells (4-neighbor, fixed order). Converts oil → fire.
     * Scratch visit uses fireUntil temporarily only for oil cells being processed
     * via a separate Uint8Array to stay clear.
     */
    igniteConnectedOil(
        seedIndices: number[],
        until: number,
        intensity: number,
        tint: number = FIRE_TINT_NORMAL,
    ): number {
        if (seedIndices.length === 0) return 0;
        const visited = new Uint8Array(this.oilExpires.length);
        const queue: number[] = [];
        for (const i of seedIndices) {
            if (this.oilExpires[i]! === 0 || visited[i]) continue;
            visited[i] = 1;
            queue.push(i);
        }
        // stable seed order already; BFS expands with fixed neighbor deltas
        const neigh = [-1, 1, -this.cellCols, this.cellCols];
        let consumed = 0;
        let head = 0;
        while (head < queue.length) {
            const i = queue[head++]!;
            this.oilExpires[i] = 0;
            this.setFireCell(i, until, intensity, tint);
            consumed++;
            const cx = i % this.cellCols;
            const cz = (i / this.cellCols) | 0;
            for (const d of neigh) {
                const j = i + d;
                if (j < 0 || j >= this.oilExpires.length) continue;
                // reject wrap on left/right edges
                if (d === -1 && cx === 0) continue;
                if (d === 1 && cx === this.cellCols - 1) continue;
                if (d === -this.cellCols && cz === 0) continue;
                if (d === this.cellCols && cz === this.cellRows - 1) continue;
                if (visited[j] || this.oilExpires[j]! === 0) continue;
                visited[j] = 1;
                queue.push(j);
            }
        }
        return consumed;
    }

    /** put out the burning cells whose centre `wet` says is on water (row by row: deterministic) */
    quench(now: number, wet: (x: number, z: number) => boolean): void {
        if (!this.anyFire(now)) return;
        for (let i = 0; i < this.fireUntil.length; i++) {
            if (this.fireUntil[i]! <= now) continue;
            const cx = i % this.cellCols;
            const c = this.cellCenter(cx, (i - cx) / this.cellCols);
            if (!wet(c.x, c.z)) continue;
            this.fireList = null;
            this.fireUntil[i] = 0;
            this.fireDps[i] = 0;
            this.fireTint[i] = 0;
        }
    }

    /** expire finished fire cells (call each sim step) */
    tickFire(now: number): void {
        // every cell out and swept already: nothing to do (fireLatest 0 ⇒ all cells 0)
        if (this.fireLatest === 0) return;
        this.fireList = null;
        for (let i = 0; i < this.fireUntil.length; i++) {
            if (this.fireUntil[i]! !== 0 && this.fireUntil[i]! <= now) {
                this.fireUntil[i] = 0;
                this.fireDps[i] = 0;
                this.fireTint[i] = 0;
            }
        }
        // all burnt out: this sweep zeroed the last of them
        if (this.fireLatest <= now) this.fireLatest = 0;
    }

    /** strongest active fire DPS under a world point (0 if none) */
    fireDpsAt(x: number, z: number, now: number): number {
        const { cx, cz } = this.worldToCell(x, z);
        if (!this.inBounds(cx, cz)) return 0;
        const i = this.index(cx, cz);
        if (this.fireUntil[i]! <= now) return 0;
        return this.fireDps[i]!;
    }

    hasOilAt(x: number, z: number): boolean {
        const { cx, cz } = this.worldToCell(x, z);
        if (!this.inBounds(cx, cz)) return false;
        return this.oilExpires[this.index(cx, cz)]! !== 0;
    }

    /** iterate active fire cell centers (for VFX — order is deterministic) */
    forEachFireCell(
        now: number,
        fn: (x: number, z: number, dps: number, until: number, tint: number) => void,
    ): void {
        let list = this.fireList;
        if (!list || this.fireListNow !== now) {
            list = [];
            // row by row, as the cells are stored
            for (let i = 0; i < this.fireUntil.length; i++) if (this.fireUntil[i]! > now) list.push(i);
            this.fireList = list;
            this.fireListNow = now;
        }
        for (const i of list) {
            const cx = i % this.cellCols;
            const c = this.cellCenter(cx, (i - cx) / this.cellCols);
            fn(c.x, c.z, this.fireDps[i]!, this.fireUntil[i]!, this.fireTint[i]!);
        }
    }

    forEachOilCell(fn: (x: number, z: number, expiresRound: number) => void): void {
        for (let cz = 0; cz < this.cellRows; cz++) {
            for (let cx = 0; cx < this.cellCols; cx++) {
                const i = this.index(cx, cz);
                const exp = this.oilExpires[i]!;
                if (exp === 0) continue;
                const c = this.cellCenter(cx, cz);
                fn(c.x, c.z, exp);
            }
        }
    }
}

/** refresh timer + keep strongest DPS (affinity already applied by caller) */
export function applyBurnStatus(
    state: { burnUntil: number; burnDps: number },
    now: number,
    dps: number,
    duration: number,
): void {
    if (dps <= 0 || duration <= 0) return;
    state.burnUntil = now + duration;
    state.burnDps = Math.max(state.burnDps, dps);
}
