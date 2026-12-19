/**
 * The scenario editor's draft (plan §8.4): a new board, map presets, the edits
 * the tools make, undo/redo and the autosave. Pure data over
 * {@link ScenarioDef} — the editor UI calls these, the Game rebuilds its board
 * from the result.
 */
import type { TypeRegistry } from '../content/typeRegistry';
import type { LevelRef } from '../level';
import { STANDARD_MAP, type MapSize } from '../map';
import { DEFAULT_SETTINGS } from '../settings';
import { boardCells, HORDE_MARGIN_CELLS } from './normalize';
import { SCENARIO_VERSION, type ScenarioDef, type ScenePlacement, type SceneTeam, type SceneUnit } from './scenarioDef';

export type MapPresetId = 'tiny' | 'compact' | 'standard' | 'wide' | 'deep';

/** plan §7.1 — small boards leave no room for the base buildings */
export const MAP_PRESETS: Record<MapPresetId, MapSize> = {
    tiny: { zoneCols: 16, zoneRows: 10, neutralRows: 2, flankCols: 0, rimCells: 4 },
    compact: { zoneCols: 32, zoneRows: 18, neutralRows: 4, flankCols: 4, rimCells: 4 },
    standard: { ...STANDARD_MAP },
    wide: { zoneCols: 80, zoneRows: 30, neutralRows: 10, flankCols: 10, rimCells: 4 },
    deep: { zoneCols: 60, zoneRows: 44, neutralRows: 20, flankCols: 10, rimCells: 4 },
};

export function mapPresetOf(map: MapSize): MapPresetId | null {
    for (const [id, preset] of Object.entries(MAP_PRESETS) as [MapPresetId, MapSize][]) {
        if ((Object.keys(preset) as (keyof MapSize)[]).every((k) => preset[k] === map[k])) return id;
    }
    return null;
}

/**
 * A fresh board: standard map, base buildings, no units, no commanders, every
 * buyable unit in the player's shop (without a commander nothing else would
 * fill it), nothing that opens later.
 */
export function newDraft(gameVersion: string, types: TypeRegistry): ScenarioDef {
    const stamp = new Date().toISOString();
    return {
        version: SCENARIO_VERSION,
        gameVersion,
        id: `draft-${stamp.slice(0, 19).replace(/[^0-9]/g, '')}`,
        name: 'New scenario',
        createdAt: stamp,
        seed: 1,
        map: { ...STANDARD_MAP },
        rules: {
            income: { round1: DEFAULT_SETTINGS.economy.startingSupply, growth: DEFAULT_SETTINGS.economy.supplyGrowthPerRound },
            deploy: {
                unitsPerRound: DEFAULT_SETTINGS.deploy.unitsPerRound,
                extrasBudgetPerRound: DEFAULT_SETTINGS.deploy.extrasBudgetPerRound,
            },
            sideHp: { player: 6000, enemy: 6000 },
            commander: { mode: 'none' },
            roundCards: 'off',
            hordeWaves: 'off',
            flanksOpenFromRound: 1,
            neutralOpenFromRound: 1,
            atmosphere: { season: 'summer', time: 'day', rotate: false },
            strongholdMode: DEFAULT_SETTINGS.strongholdMode,
            opponents: 'lockInOnly',
            enemyIntel: 'visible',
            unlockedUnits: types.shopUnitIds.filter((id) => !types.byId(id)?.secret), // secret units: only by the author's own pick
        },
        scene: {
            units: [],
            techs: { player: {}, enemy: {} },
            buildings: { player: {}, enemy: {} },
        },
    };
}

/** footprint extent of a placed entry (rotation swaps it) */
export function extentOf(types: TypeRegistry, unit: SceneUnit): { cols: number; rows: number } | null {
    const type = types.byId(unit.typeId);
    if (!type) return null;
    return unit.at.rotated ? { cols: type.footprint.rows, rows: type.footprint.cols } : type.footprint;
}

/** Is every tile of the entry on the board? (horde packs: or in the forest ring around it) */
export function onBoard(types: TypeRegistry, map: MapSize, unit: SceneUnit): boolean {
    const fp = extentOf(types, unit);
    if (!fp) return true; // unknown types are reported by normalize, not dropped here
    const { cols, rows } = boardCells(map);
    const m = unit.team === 'horde' ? HORDE_MARGIN_CELLS : 0;
    return unit.at.col >= -m && unit.at.row >= -m && unit.at.col + fp.cols <= cols + m && unit.at.row + fp.rows <= rows + m;
}

/**
 * The draft on another board size: entries that no longer fit are removed
 * (returned, for the toast). Base buildings stay as they are — the Game only
 * places the ones that fit.
 */
export function withMap(types: TypeRegistry, def: ScenarioDef, map: MapSize): { def: ScenarioDef; removed: SceneUnit[] } {
    const next = structuredClone(def);
    next.map = { ...map };
    const removed = next.scene.units.filter((u) => !onBoard(types, map, u));
    next.scene.units = next.scene.units.filter((u) => onBoard(types, map, u));
    return { def: next, removed };
}

/** every base building of a side on or off */
export function withBaseBuildings(types: TypeRegistry, def: ScenarioDef, side: 'player' | 'enemy', on: boolean): ScenarioDef {
    const next = structuredClone(def);
    const buildings = next.scene.buildings[side];
    for (const b of types.baseBuildings) {
        if (on) delete buildings[b.id];
        else buildings[b.id] = false;
    }
    return next;
}

/** does any base building of the side stand? */
export function hasBaseBuildings(types: TypeRegistry, def: ScenarioDef, side: 'player' | 'enemy'): boolean {
    return types.baseBuildings.some((b) => def.scene.buildings[side][b.id] !== false);
}

export function withoutTeam(def: ScenarioDef, team: SceneTeam): ScenarioDef {
    const next = structuredClone(def);
    next.scene.units = next.scene.units.filter((u) => u.team !== team);
    if (next.scene.placements) next.scene.placements = next.scene.placements.filter((p) => p.team !== team);
    return next;
}

const TEAM_ORDER: Record<SceneTeam, number> = { player: 0, enemy: 1, horde: 2 };

/**
 * One spelling per board, so a board read back from the match compares equal
 * to the draft it was built from: entries in team order, talents sorted and
 * without empty lists, base buildings at level 1 without posts omitted.
 */
export function tidyDraft(def: ScenarioDef): ScenarioDef {
    const next = structuredClone(def);
    next.scene.units = next.scene.units
        .map((u, i) => ({ u, i }))
        .sort((a, b) => TEAM_ORDER[a.u.team] - TEAM_ORDER[b.u.team] || a.i - b.i)
        .map(({ u }) => u);
    for (const side of ['player', 'enemy'] as const) {
        const techs = next.scene.techs[side];
        for (const [typeId, ids] of Object.entries(techs)) {
            if (ids.length === 0) delete techs[typeId];
            else techs[typeId] = [...ids].sort();
        }
        const buildings = next.scene.buildings[side];
        for (const [id, state] of Object.entries(buildings)) {
            if (state && state.level === 1 && !state.garrison && !state.postAlts && !state.destroyed) delete buildings[id];
        }
        const stock = next.scene.inventory?.[side];
        if (stock) {
            stock.spells = [...stock.spells].sort();
            stock.runes = [...stock.runes].sort();
        }
    }
    const inv = next.scene.inventory;
    if (inv && [inv.player, inv.enemy].every((s) => s.spells.length === 0 && s.runes.length === 0)) delete next.scene.inventory;
    const bought = next.scene.upgrades;
    if (bought && [bought.player, bought.enemy].every((s) => !s.forge && !s.attackBoost && !s.hpBoost)) delete next.scene.upgrades;
    if (next.scene.placements) {
        next.scene.placements = next.scene.placements
            .map((p, i) => ({ p, i }))
            .sort((a, b) => TEAM_ORDER[a.p.team] - TEAM_ORDER[b.p.team] || a.i - b.i)
            .map(({ p }) => p);
        if (next.scene.placements.length === 0) delete next.scene.placements;
    }
    // one order of the parts too: drafts are compared as text
    const { units, techs, buildings, inventory, upgrades, placements, ...rest } = next.scene;
    next.scene = {
        units,
        techs,
        buildings,
        ...(inventory ? { inventory } : {}),
        ...(upgrades ? { upgrades } : {}),
        ...(placements ? { placements } : {}),
        ...rest,
    };
    return next;
}

/** a placement turned 180° around the board's center (world origin) and handed to the other side */
function rotatedPlacement(p: ScenePlacement, team: 'player' | 'enemy'): ScenePlacement {
    switch (p.kind) {
        case 'spell':
            return {
                ...p,
                team,
                x: -p.x,
                z: -p.z,
                ...(p.endX !== undefined ? { endX: -p.endX } : {}),
                ...(p.endZ !== undefined ? { endZ: -p.endZ } : {}),
                ...(p.yaw !== undefined ? { yaw: p.yaw + Math.PI } : {}),
            };
        case 'oilSpill':
            return { ...p, team, startX: -p.startX, startZ: -p.startZ, endX: -p.endX, endZ: -p.endZ };
        case 'rallyRoute':
            return { ...p, team, startX: -p.startX, startZ: -p.startZ, midX: -p.midX, midZ: -p.midZ, endX: -p.endX, endZ: -p.endZ };
    }
}

const otherTeam = (team: SceneTeam): SceneTeam => (team === 'player' ? 'enemy' : team === 'enemy' ? 'player' : 'horde');

/** an entry turned 180° around the board's center (the far side's view of it) */
function rotatedEntry(types: TypeRegistry, map: MapSize, unit: SceneUnit): SceneUnit {
    const fp = extentOf(types, unit) ?? { cols: 1, rows: 1 };
    const { cols, rows } = boardCells(map);
    return { ...unit, at: { ...unit.at, col: cols - unit.at.col - fp.cols, row: rows - unit.at.row - fp.rows } };
}

/**
 * The board seen from the other side: every entry turned 180°, player and
 * enemy swapped (placements, talents, base buildings, side HP). Applying it
 * twice gives the same draft back (for a tidy draft). The editor plays the
 * enemy side on this view — the match itself always runs as the player.
 */
export function swapSides(types: TypeRegistry, def: ScenarioDef): ScenarioDef {
    const next = structuredClone(def);
    next.scene.units = def.scene.units.map((u) => ({ ...rotatedEntry(types, def.map, u), team: otherTeam(u.team) }));
    next.scene.techs = { player: structuredClone(def.scene.techs.enemy), enemy: structuredClone(def.scene.techs.player) };
    next.scene.buildings = {
        player: structuredClone(def.scene.buildings.enemy),
        enemy: structuredClone(def.scene.buildings.player),
    };
    if (def.scene.inventory) {
        next.scene.inventory = { player: structuredClone(def.scene.inventory.enemy), enemy: structuredClone(def.scene.inventory.player) };
    }
    if (def.scene.upgrades) {
        next.scene.upgrades = { player: structuredClone(def.scene.upgrades.enemy), enemy: structuredClone(def.scene.upgrades.player) };
    }
    if (def.scene.placements) {
        next.scene.placements = def.scene.placements.map((p) => rotatedPlacement(p, p.team === 'player' ? 'enemy' : 'player'));
    }
    if (def.rules.sideHp !== 'commander') next.rules.sideHp = { player: def.rules.sideHp.enemy, enemy: def.rules.sideHp.player };
    return tidyDraft(next);
}

/**
 * One side's army copied onto the other, turned 180° so both face each other
 * the same way: the other side's placements are replaced, talents and base
 * buildings copied. A fair mirror match in one step.
 */
export function mirrorSide(types: TypeRegistry, def: ScenarioDef, from: 'player' | 'enemy'): ScenarioDef {
    const to = otherTeam(from) as 'player' | 'enemy';
    const next = structuredClone(def);
    const copies = def.scene.units.filter((u) => u.team === from).map((u) => ({ ...rotatedEntry(types, def.map, u), team: to }));
    next.scene.units = [...def.scene.units.filter((u) => u.team !== to), ...copies];
    next.scene.techs[to] = structuredClone(def.scene.techs[from]);
    next.scene.buildings[to] = structuredClone(def.scene.buildings[from]);
    if (def.scene.inventory) next.scene.inventory![to] = structuredClone(def.scene.inventory[from]);
    if (def.scene.upgrades) next.scene.upgrades![to] = structuredClone(def.scene.upgrades[from]);
    if (def.scene.placements) {
        next.scene.placements = [
            ...def.scene.placements.filter((p) => p.team !== to),
            ...def.scene.placements.filter((p) => p.team === from).map((p) => rotatedPlacement(p, to)),
        ];
    }
    return tidyDraft(next);
}

/**
 * What each side's army costs in supply, as a player would pay for it: packs
 * (with their levels and runes) plus talents at their escalating prices. Base
 * buildings and their upgrades are not counted. A quick balance readout.
 */
export function armyValue(
    types: TypeRegistry,
    def: ScenarioDef,
    prices: { levelCostFactor: number; techCostEscalation: number },
): Record<SceneTeam, number> {
    const value: Record<SceneTeam, number> = { player: 0, enemy: 0, horde: 0 };
    for (const u of def.scene.units) {
        const type = types.byId(u.typeId);
        if (!type) continue;
        const levels = Math.max(0, u.level - 1) * Math.round((type.levelBasis ?? type.cost) * prices.levelCostFactor);
        const runes = (u.items ?? []).reduce((sum, id) => sum + (types.rune(id)?.cardCost ?? 0), 0);
        // posted archers at their own price, like packs (TypeRegistry.postCost)
        const posts =
            (u.posts ?? 0) * (type.wall?.posts || type.mount || type.garrison ? types.postCost(type) : 0) +
            Object.entries(u.postAlts ?? {}).reduce((sum, [id, n]) => sum + n * types.postCost(type, id), 0);
        value[u.team] += type.cost + levels + runes + posts;
    }
    for (const side of ['player', 'enemy'] as const) {
        for (const ids of Object.values(def.scene.techs[side])) {
            const costs = ids.map((id) => types.talent(id)?.cost ?? 0);
            // the n-th talent of a type costs n × escalation more — the total doesn't depend on order
            value[side] += costs.reduce((a, b) => a + b, 0) + (prices.techCostEscalation * costs.length * (costs.length - 1)) / 2;
        }
    }
    return value;
}

/** Undo/redo over whole draft snapshots — editor-local, separate from match undo. */
export class DraftHistory {
    private readonly past: string[] = [];
    private readonly future: string[] = [];
    private static readonly LIMIT = 200;

    constructor(private current: ScenarioDef) {}

    get draft(): ScenarioDef {
        return this.current;
    }

    get canUndo(): boolean {
        return this.past.length > 0;
    }

    get canRedo(): boolean {
        return this.future.length > 0;
    }

    /** record `next` as the new state; a no-op edit records nothing */
    push(next: ScenarioDef): boolean {
        const before = JSON.stringify(this.current);
        if (JSON.stringify(next) === before) return false;
        this.past.push(before);
        if (this.past.length > DraftHistory.LIMIT) this.past.shift();
        this.future.length = 0;
        this.current = next;
        return true;
    }

    undo(): ScenarioDef | null {
        const prev = this.past.pop();
        if (prev === undefined) return null;
        this.future.push(JSON.stringify(this.current));
        this.current = JSON.parse(prev) as ScenarioDef;
        return this.current;
    }

    redo(): ScenarioDef | null {
        const next = this.future.pop();
        if (next === undefined) return null;
        this.past.push(JSON.stringify(this.current));
        this.current = JSON.parse(next) as ScenarioDef;
        return this.current;
    }
}

// ---- autosave (IndexedDB; best effort)
//
// The draft carries its terrain (a landscape file, up to a megabyte or two)
// — too big for localStorage's few megabytes, so it lives in IndexedDB. The
// menu reads it synchronously: {@link initDraftStore} loads it once at boot,
// every save updates that copy at once and writes it behind.

const DB_NAME = 'melodan-editor';
const STORE = 'draft';
const KEY = 'current';
/** where the draft lived before (localStorage) — moved over once, then removed */
const LEGACY_DRAFT_KEY = 'melodan-scenario-draft';

export interface StoredDraft {
    def: ScenarioDef;
    /** the level the draft was made on; absent = base game */
    level?: LevelRef;
    /** the draft's terrain as landscape-file text; absent = the generated terrain */
    terrain?: string;
}

let stored: StoredDraft | null = null;
/** the terrain of {@link stored}, made into text only when it is written or read */
let terrainOf: (() => string | null) | null = null;
let dbPromise: Promise<IDBDatabase | null> | null = null;
let writeTimer: ReturnType<typeof setTimeout> | null = null;

function openDb(): Promise<IDBDatabase | null> {
    if (dbPromise) return dbPromise;
    dbPromise = new Promise((resolve) => {
        try {
            if (typeof indexedDB === 'undefined') return resolve(null);
            const req = indexedDB.open(DB_NAME, 1);
            req.onupgradeneeded = () => req.result.createObjectStore(STORE);
            req.onsuccess = () => resolve(req.result);
            req.onerror = () => resolve(null);
            req.onblocked = () => resolve(null);
        } catch {
            resolve(null);
        }
    });
    return dbPromise;
}

function valid(raw: unknown): StoredDraft | null {
    const d = raw as StoredDraft | null;
    return d && typeof d === 'object' && d.def?.version === SCENARIO_VERSION ? d : null;
}

/** load the autosaved draft (once, at boot) — {@link loadStoredDraft} answers from it */
export async function initDraftStore(): Promise<void> {
    if (typeof window !== 'undefined') {
        window.addEventListener('pagehide', () => {
            if (writeTimer) flushDraft();
        });
    }
    const db = await openDb();
    if (db) {
        try {
            const raw = await new Promise<unknown>((resolve, reject) => {
                const req = db.transaction(STORE, 'readonly').objectStore(STORE).get(KEY);
                req.onsuccess = () => resolve(req.result);
                req.onerror = () => reject(req.error);
            });
            stored = valid(raw);
        } catch {
            stored = null;
        }
    }
    // a draft from before the move: take it over and clear the old key
    try {
        const legacy = localStorage.getItem(LEGACY_DRAFT_KEY);
        if (legacy !== null) {
            if (!stored) {
                stored = valid(JSON.parse(legacy));
                if (stored) writeBehind(0);
            }
            localStorage.removeItem(LEGACY_DRAFT_KEY);
        }
    } catch {
        /* no storage */
    }
}

export function loadStoredDraft(): StoredDraft | null {
    resolveTerrain();
    return stored;
}

/**
 * Keep the draft. The terrain is asked for when it is written — a burst of
 * strokes encodes it once.
 */
export function storeDraft(def: ScenarioDef, level: LevelRef | undefined, terrain: () => string | null): void {
    stored = { def, ...(level ? { level } : {}) };
    terrainOf = terrain;
    writeBehind(400);
}

function resolveTerrain(): void {
    if (!stored || !terrainOf) return;
    const text = terrainOf();
    terrainOf = null;
    stored = { def: stored.def, ...(stored.level ? { level: stored.level } : {}), ...(text !== null ? { terrain: text } : {}) };
}

/** write the current draft soon — a burst of edits is written once */
function writeBehind(delayMs: number): void {
    if (writeTimer) clearTimeout(writeTimer);
    writeTimer = setTimeout(flushDraft, delayMs);
}

/** write the draft now (a reload right after an edit must not lose it) */
function flushDraft(): void {
    if (writeTimer) clearTimeout(writeTimer);
    writeTimer = null;
    resolveTerrain();
    const value = stored;
    void openDb().then((db) => {
        if (!db || !value) return;
        try {
            db.transaction(STORE, 'readwrite').objectStore(STORE).put(value, KEY);
        } catch {
            /* quota / closed: the draft just isn't kept */
        }
    });
}
