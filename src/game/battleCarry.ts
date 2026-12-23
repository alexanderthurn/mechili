/**
 * What one battle leaves behind for the rounds after it — so a replay can jump
 * to a later round without fighting every battle before it again.
 *
 * A battle is deterministic, but it is by far the costliest part of a replay
 * (fast-forwarding to round 15 of a big match ran its 15 battles for a minute).
 * The rounds after it see only a little of it, and only that is kept — as
 * little as possible, it travels in every replay (MatchReplayPayload.battles):
 * the HP it took, the ids its summons used up, a few marks on the packs (a
 * fired rocket or broken shield, a flank spawn done, a horde pack that marched
 * in, the kill XP it banked toward its next level) and the oil and acid left
 * on the ground. Everything else is reset when
 * the next deployment begins. Not kept: the packs' combat records, the match's
 * damage tally and the AI's view of the battle — a jump shows those from the
 * jumped-to round on only.
 *
 * Each carry also keeps the state hash its battle began with: a jump only
 * skips a battle when it began exactly the same (another build, or a mark
 * this file misses, and the replay fights its battles again from there on).
 */
import type { Unit } from './units';

export interface BattleCarry {
    /** the round */
    r: number;
    /** Game.stateHash when the battle began */
    h: number;
    /** every side's HP after it */
    hp: number[];
    /** the placement's id counters after it, per seat and the horde's last (summons draw ids) */
    ids: number[];
    /** the packs whose marks it changed: [id, flags, xp] triples, flat (see unitFlags) */
    m?: number[];
    /** the oil and acid left on the ground: [cell, expiresRound] pairs, flat */
    oil?: number[];
    acid?: number[];
}

const CONSUMED = 1;
const FLANK_DONE = 2;
const MARCH_IN = 4;

/** the marks a battle leaves on a pack and the next one reads */
export function unitFlags(u: Unit): number {
    return (u.consumed ? CONSUMED : 0) | (u.flankSpawnDone ? FLANK_DONE : 0) | (u.marchIn ? MARCH_IN : 0);
}

/** every pack's marks before a battle ([flags, xp]), to keep only what the battle changed */
export function snapshotFlags(units: readonly Unit[]): Map<number, [number, number]> {
    const out = new Map<number, [number, number]>();
    for (const u of units) out.set(u.id, [unitFlags(u), u.xp]);
    return out;
}

/** the packs whose marks the battle changed (summons it made are left out: they leave with it) */
export function changedFlags(units: readonly Unit[], before: ReadonlyMap<number, [number, number]>): number[] {
    const out: number[] = [];
    for (const u of units) {
        const was = before.get(u.id);
        if (was === undefined) continue;
        const flags = unitFlags(u);
        if (flags !== was[0] || u.xp !== was[1]) out.push(u.id, flags, u.xp);
    }
    return out;
}

/** puts carried marks back on the packs */
export function applyFlags(units: readonly Unit[], triples: readonly number[]): void {
    const byId = new Map<number, Unit>();
    for (const u of units) byId.set(u.id, u);
    for (let i = 0; i + 2 < triples.length; i += 3) {
        const u = byId.get(triples[i]!);
        if (!u) continue;
        const flags = triples[i + 1]!;
        u.consumed = (flags & CONSUMED) !== 0;
        u.flankSpawnDone = (flags & FLANK_DONE) !== 0;
        u.marchIn = (flags & MARCH_IN) !== 0;
        u.xp = triples[i + 2]!;
    }
}

/** a cell array's non-zero cells as flat [cell, value] pairs */
export function packCells(cells: ArrayLike<number>): number[] {
    const out: number[] = [];
    for (let i = 0; i < cells.length; i++) if (cells[i] !== 0) out.push(i, cells[i]!);
    return out;
}

export function unpackCells(into: { fill(v: number): unknown; [i: number]: number; length: number }, pairs: readonly number[] = []): void {
    into.fill(0);
    for (let i = 0; i + 1 < pairs.length; i += 2) {
        const cell = pairs[i]!;
        if (cell < into.length) into[cell] = pairs[i + 1]!;
    }
}

/** an empty list is left out of the carry */
export function orNone(list: number[]): number[] | undefined {
    return list.length > 0 ? list : undefined;
}

/** the carries by round; later ones win (a battle watched again replaces its jump) */
export function mergeCarries(into: readonly BattleCarry[] | undefined, more: readonly BattleCarry[]): BattleCarry[] {
    const byRound = new Map<number, BattleCarry>();
    for (const c of into ?? []) byRound.set(c.r, c);
    for (const c of more) byRound.set(c.r, c);
    return [...byRound.values()].sort((a, b) => a.r - b.r);
}
