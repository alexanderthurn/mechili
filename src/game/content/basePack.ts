/**
 * The base game's definitions: units, buildings, model specs and talents loaded from
 * `assets/data/**.jsonc` (plan §17). Bundled by Vite — read once, synchronously,
 * when this module loads.
 *
 * Every file is validated against a JSON Schema generated from the TypeScript
 * type it becomes (`assets/data/schema/`): unknown fields at any depth, wrong value
 * types, bad enum values and missing required fields are errors — a typo in a
 * data file must never silently do nothing. All problems are reported together.
 *
 * Only type imports from the game here: `units.ts` builds its tables from this
 * module, so a runtime import back into it would be a cycle.
 */
import type { RoundCard, StartCard } from '../cards';
import type { ItemDef } from '../items';
import type { TacticDef } from '../tactics';
import type { TechDef, UnitType } from '../units';
import type { ModelSpecData } from '../unitModels';
import { CORE_SPELL_TARGETING } from './coreIds';
import { parseJsonc } from './jsonc';
import { validateSchema, type JsonSchema } from './schema';

// ------------------------------------------------------------------ schemas

// Generated from the TypeScript types by `npm run content:schema`
// (npm run check:content fails when they are stale).
import unitSchemaJson from '../../../assets/data/schema/unit.schema.json';
import modelSchemaJson from '../../../assets/data/schema/model.schema.json';
import packSchemaJson from '../../../assets/data/schema/pack.schema.json';
import talentSchemaJson from '../../../assets/data/schema/talent.schema.json';
import runeSchemaJson from '../../../assets/data/schema/rune.schema.json';
import commanderSchemaJson from '../../../assets/data/schema/commander.schema.json';
import roundCardSchemaJson from '../../../assets/data/schema/roundCard.schema.json';
import spellSchemaJson from '../../../assets/data/schema/spell.schema.json';

const UNIT_SCHEMA = unitSchemaJson as unknown as JsonSchema;
const MODEL_SCHEMA = modelSchemaJson as unknown as JsonSchema;
const PACK_SCHEMA = packSchemaJson as unknown as JsonSchema;
const TALENT_SCHEMA = talentSchemaJson as unknown as JsonSchema;
const RUNE_SCHEMA = runeSchemaJson as unknown as JsonSchema;
const COMMANDER_SCHEMA = commanderSchemaJson as unknown as JsonSchema;
const ROUND_CARD_SCHEMA = roundCardSchemaJson as unknown as JsonSchema;
const SPELL_SCHEMA = spellSchemaJson as unknown as JsonSchema;

// ------------------------------------------------------------------ files

const RAW_FILES = import.meta.glob('../../../assets/data/**/*.jsonc', {
    query: '?raw',
    import: 'default',
    eager: true,
}) as Record<string, string>;

export interface PackManifest {
    id: string;
    version: number;
    roster: string[];
    offRoster: string[];
    /**
     * Unit files that are already in place under data/units but not loaded yet (no model or art).
     * Skipped entirely: not parsed, not validated, not addressable. Their voice files can sit in
     * assets/audio unregistered, so nothing of them is bundled until they move to a real list.
     */
    drafts?: string[];
    buildings: string[];
    /** every rune in data/runes, in catalog order (inventories and card lists sort by it) */
    runes: string[];
    /** commanders offered to players, in draw order */
    commanders: string[];
    /** commanders loaded but never offered (tutorial lessons) */
    hiddenCommanders: string[];
    /** between-round unit / spell cards, in draw order */
    roundCards: string[];
    /** every spell in data/spells, in catalog order */
    spells: string[];
}

export interface BasePack {
    /** shop / AI roster, in pack.jsonc order */
    roster: UnitType[];
    /** addressable by id, never part of the roster */
    offRoster: UnitType[];
    buildings: UnitType[];
    /** keyed by model id (the file name) */
    models: Record<string, ModelSpecData>;
    /** talent catalog, keyed by id (the file name) */
    talents: Record<string, TechDef>;
    /** rune catalog, in pack.jsonc order */
    runes: ItemDef[];
    /** offered commanders, in draw order */
    commanders: StartCard[];
    /** tutorial-only commanders */
    hiddenCommanders: StartCard[];
    /** between-round unit / spell cards, in draw order */
    roundCards: RoundCard[];
    /** spells (tactics), in catalog order */
    spells: TacticDef[];
}

function isRecord(v: unknown): v is Record<string, unknown> {
    return typeof v === 'object' && v !== null && !Array.isArray(v);
}

/** Parse and validate a whole pack from `path → raw text`. Throws one error listing every problem. */
export function loadPack(files: Record<string, string>, label: string): BasePack {
    const errors: string[] = [];
    const byFolder = {
        units: new Map<string, unknown>(),
        buildings: new Map<string, unknown>(),
        models: new Map<string, unknown>(),
        talents: new Map<string, unknown>(),
        runes: new Map<string, unknown>(),
        commanders: new Map<string, unknown>(),
        roundCards: new Map<string, unknown>(),
        spells: new Map<string, unknown>(),
    };
    let manifest: PackManifest | null = null;
    // the draft list is needed while sorting the files, before the loop below reaches pack.jsonc
    const draftIds = new Set<string>();
    for (const [path, text] of Object.entries(files)) {
        if (!path.endsWith('/data/pack.jsonc')) continue;
        try {
            const pack = parseJsonc(text, 'pack.jsonc') as Partial<PackManifest>;
            for (const id of Array.isArray(pack.drafts) ? pack.drafts : []) if (typeof id === 'string') draftIds.add(id);
        } catch {
            /* reported by the main loop */
        }
    }

    for (const [path, text] of Object.entries(files)) {
        // `…/<root>/data/<folder>/<file>`: root is `assets` for the base game
        const dataAt = path.lastIndexOf('/data/');
        const root = path.slice(0, dataAt).split('/').pop() ?? '';
        const rel = `${root}${path.slice(dataAt)}`;
        const parts = rel.split('/'); // <root>, data, <folder>, <file>
        let data: unknown;
        try {
            data = parseJsonc(text, rel);
        } catch (e) {
            errors.push(e instanceof Error ? e.message : String(e));
            continue;
        }
        if (parts.length === 3 && parts[2] === 'pack.jsonc') {
            manifest = data as PackManifest;
            continue;
        }
        const folder = parts[2] as keyof typeof byFolder;
        const name = parts[3]?.replace(/\.jsonc$/, '');
        // a draft unit stays out of the game until it is listed for real (see PackManifest.drafts)
        if (folder === 'units' && name && draftIds.has(name)) continue;
        if (parts.length !== 4 || !(folder in byFolder) || !name) {
            errors.push(`${rel}: unexpected file (expected data/<units|buildings|models|talents|runes|commanders|roundCards|spells>/<id>.jsonc)`);
            continue;
        }
        byFolder[folder].set(name, data);
    }

    if (!manifest) throw new Error(`[content:${label}] data/pack.jsonc is missing`);
    for (const e of validateSchema(PACK_SCHEMA, manifest)) errors.push(`${label}/data/pack.jsonc: ${e}`);

    const checkType = (folder: string, id: string, data: unknown): UnitType | null => {
        const where = `${label}/data/${folder}/${id}.jsonc`;
        if (!isRecord(data)) {
            errors.push(`${where}: must be an object`);
            return null;
        }
        for (const e of validateSchema(UNIT_SCHEMA, data)) errors.push(`${where}: ${e}`);
        if (data.id !== id) errors.push(`${where}: "id" is ${JSON.stringify(data.id)} but the file is named "${id}"`);
        return data as unknown as UnitType;
    };

    const take = (folder: 'units' | 'buildings', ids: string[], listName: string): UnitType[] => {
        const out: UnitType[] = [];
        for (const id of ids) {
            const data = byFolder[folder].get(id);
            if (data === undefined) {
                errors.push(`${label}/data/pack.jsonc: "${listName}" lists "${id}" but data/${folder}/${id}.jsonc does not exist`);
                continue;
            }
            const type = checkType(folder, id, data);
            if (type) out.push(type);
        }
        return out;
    };

    const listed = (xs: unknown): string[] => (Array.isArray(xs) ? xs.filter((x): x is string => typeof x === 'string') : []);
    const rosterIds = listed(manifest.roster);
    const offRosterIds = listed(manifest.offRoster);
    const buildingIds = listed(manifest.buildings);
    const runeIds = listed(manifest.runes);

    const seen = new Set<string>();
    for (const id of [...rosterIds, ...offRosterIds, ...buildingIds, ...draftIds]) {
        if (seen.has(id)) errors.push(`${label}/data/pack.jsonc: "${id}" is listed more than once`);
        seen.add(id);
    }
    for (const id of byFolder.units.keys()) {
        if (!rosterIds.includes(id) && !offRosterIds.includes(id)) {
            errors.push(`${label}/data/units/${id}.jsonc: not listed in pack.jsonc "roster" or "offRoster"`);
        }
    }
    for (const id of byFolder.buildings.keys()) {
        if (!buildingIds.includes(id)) {
            errors.push(`${label}/data/buildings/${id}.jsonc: not listed in pack.jsonc "buildings"`);
        }
    }

    const roster = take('units', rosterIds, 'roster');
    const offRoster = take('units', offRosterIds, 'offRoster');
    const buildings = take('buildings', buildingIds, 'buildings');
    // one base building per anchor, and only buildings stand at one
    const anchors = new Map<string, string>();
    for (const b of [...roster, ...offRoster, ...buildings]) {
        if (b.baseAnchor === undefined) continue;
        if (!buildings.includes(b)) errors.push(`${label}: "${b.id}" has a baseAnchor but is not a building`);
        const other = anchors.get(b.baseAnchor);
        if (other) errors.push(`${label}: "${b.id}" and "${other}" both stand at baseAnchor "${b.baseAnchor}"`);
        anchors.set(b.baseAnchor, b.id);
    }

    const models: Record<string, ModelSpecData> = {};
    for (const [id, data] of byFolder.models) {
        const where = `${label}/data/models/${id}.jsonc`;
        if (!isRecord(data)) {
            errors.push(`${where}: must be an object`);
            continue;
        }
        for (const e of validateSchema(MODEL_SCHEMA, data)) errors.push(`${where}: ${e}`);
        if (data.animation !== undefined && data.skinned !== true && data.instancedSkin !== true) {
            errors.push(`${where}: "animation" needs "skinned": true or "instancedSkin": true (a rigged model)`);
        }
        if (data.skinned === true && data.instancedSkin === true) {
            errors.push(`${where}: "skinned" and "instancedSkin" are two different paths — pick one`);
        }
        models[id] = data as unknown as ModelSpecData;
    }

    // catalogs: every file in the folder is an entry, its id is the file name
    const catalog = <T>(
        folder: 'talents' | 'runes' | 'commanders' | 'roundCards' | 'spells',
        schema: JsonSchema,
    ): Record<string, T> => {
        const out: Record<string, T> = {};
        for (const [id, data] of [...byFolder[folder]].sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))) {
            const where = `${label}/data/${folder}/${id}.jsonc`;
            if (!isRecord(data)) {
                errors.push(`${where}: must be an object`);
                continue;
            }
            for (const e of validateSchema(schema, data)) errors.push(`${where}: ${e}`);
            if (data.id !== id) errors.push(`${where}: "id" is ${JSON.stringify(data.id)} but the file is named "${id}"`);
            out[id] = data as unknown as T;
        }
        return out;
    };
    const talents = catalog<TechDef>('talents', TALENT_SCHEMA);
    // ordered catalogs: pack.jsonc lists (draw / display order) must cover every file exactly
    const ordered = <T>(folder: 'runes' | 'commanders' | 'roundCards' | 'spells', entries: Record<string, T>, lists: [string, string[]][]): T[][] => {
        const all = lists.flatMap(([, ids]) => ids);
        for (const id of Object.keys(entries)) {
            if (!all.includes(id)) {
                errors.push(`${label}/data/${folder}/${id}.jsonc: not listed in pack.jsonc ${lists.map(([n]) => `"${n}"`).join(' or ')}`);
            }
        }
        return lists.map(([name, ids]) =>
            ids.flatMap((id) => {
                const entry = entries[id];
                if (entry) return [entry];
                errors.push(`${label}/data/pack.jsonc: "${name}" lists "${id}" but data/${folder}/${id}.jsonc does not exist`);
                return [];
            }),
        );
    };
    const runeCatalog = catalog<ItemDef>('runes', RUNE_SCHEMA);
    const [runes] = ordered('runes', runeCatalog, [['runes', runeIds]]) as [ItemDef[]];
    const [commanders, hiddenCommanders] = ordered('commanders', catalog<StartCard>('commanders', COMMANDER_SCHEMA), [
        ['commanders', listed(manifest.commanders)],
        ['hiddenCommanders', listed(manifest.hiddenCommanders)],
    ]) as [StartCard[], StartCard[]];
    const [roundCards] = ordered('roundCards', catalog<RoundCard>('roundCards', ROUND_CARD_SCHEMA), [
        ['roundCards', listed(manifest.roundCards)],
    ]) as [RoundCard[]];
    const spellCatalog = catalog<TacticDef>('spells', SPELL_SCHEMA);
    const [spells] = ordered('spells', spellCatalog, [['spells', listed(manifest.spells)]]) as [TacticDef[]];
    for (const [id, targeting] of Object.entries(CORE_SPELL_TARGETING)) {
        const spell = spellCatalog[id];
        if (!spell) errors.push(`${label}/data/spells/${id}.jsonc: missing — the game's own "${id}" action needs it`);
        else if (spell.targeting !== targeting) {
            errors.push(`${label}/data/spells/${id}.jsonc: "targeting" must be "${targeting}" for the game's own "${id}" action`);
        }
    }
    for (const spell of spells) {
        const spawn = spell.spell?.spawn?.typeId;
        if (spawn !== undefined && ![...roster, ...offRoster, ...buildings].some((t) => t.id === spawn)) {
            errors.push(`${label}/data/spells/${spell.id}.jsonc: spawns "${spawn}", which is no unit or building`);
        }
    }
    for (const [folder, cards] of [
        ['commanders', [...commanders, ...hiddenCommanders]],
        ['roundCards', roundCards],
    ] as const) {
        for (const card of cards) {
            const where = `${label}/data/${folder}/${card.id}.jsonc`;
            const unlock = 'unlock' in card ? card.unlock : undefined;
            const effects = 'effects' in card ? card.effects : undefined;
            const effectUnits = [effects?.giftUnit?.typeId, effects?.unitEachRound].filter((id): id is string => id !== undefined);
            for (const id of [...(card.units ?? []), ...(unlock !== undefined ? [unlock] : []), ...effectUnits]) {
                if (!roster.some((t) => t.id === id) && !offRoster.some((t) => t.id === id)) {
                    errors.push(`${where}: names unit "${id}", which is not in the roster`);
                }
            }
            for (const id of [...(card.items ?? []), ...('starterRunes' in card ? (card.starterRunes ?? []) : [])]) {
                if (!(id in runeCatalog)) errors.push(`${where}: names rune "${id}", which does not exist`);
            }
            for (const id of 'shop' in card ? (card.shop ?? []) : []) {
                const type = roster.find((t) => t.id === id);
                if (!type) errors.push(`${where}: shop names unit "${id}", which is not in the roster`);
                else if (type.structure || type.extra) errors.push(`${where}: shop names "${id}", which is not an army unit`);
                else if (type.unlockCost === undefined) errors.push(`${where}: shop unit "${id}" has no unlockCost`);
            }
            const spellIds = [...(card.tactics ?? []), ...('forgeSpells' in card ? card.forgeSpells : [])];
            for (const id of spellIds) {
                if (!(id in spellCatalog)) errors.push(`${where}: names spell "${id}", which does not exist`);
            }
        }
    }
    for (const card of roundCards) {
        if (card.pool === 'runes') {
            errors.push(`${label}/data/roundCards/${card.id}.jsonc: rune cards come from data/runes — use pool "units" or "spells"`);
        }
    }
    const recipeOwner = new Map<string, string>();
    for (const rune of runes) {
        if (!rune.forge) continue;
        const where = `${label}/data/runes/${rune.id}.jsonc`;
        for (const id of rune.forge.ingredients) {
            if (!(id in runeCatalog)) errors.push(`${where}: forge ingredient "${id}" is no rune`);
        }
        const key = [...rune.forge.ingredients].sort().join('+');
        const other = recipeOwner.get(key);
        if (other) errors.push(`${where}: forge ingredients ${key} already make "${other}" — the oven can't choose`);
        recipeOwner.set(key, rune.id);
    }

    // references between files: a typo in an id must fail here, not in a match
    const typeIds = new Set([...roster, ...offRoster, ...buildings].map((t) => t.id));
    for (const type of [...roster, ...offRoster, ...buildings]) {
        const folder = buildings.includes(type) ? 'buildings' : 'units';
        const where = `${label}/data/${folder}/${type.id}.jsonc`;
        for (const [field, ids] of [
            ['talents', type.talents],
            ['innateTechs', type.innateTechs],
        ] as const) {
            for (const id of ids ?? []) {
                if (!(id in talents)) errors.push(`${where}: "${field}" names "${id}" but data/talents/${id}.jsonc does not exist`);
            }
        }
        const auraTalent = type.aura?.requiresTech;
        if (auraTalent !== undefined && !(auraTalent in talents)) {
            errors.push(`${where}: "aura.requiresTech" names "${auraTalent}" but data/talents/${auraTalent}.jsonc does not exist`);
        }
    }
    for (const [id, talent] of Object.entries(talents)) {
        for (const spawn of [talent.produce?.typeId, talent.onKill?.typeId]) {
            if (spawn !== undefined && !typeIds.has(spawn)) {
                errors.push(`${label}/data/talents/${id}.jsonc: spawns "${spawn}", which is no unit or building`);
            }
        }
    }

    if (errors.length > 0) {
        throw new Error(`[content:${label}] ${errors.length} problem(s):\n  ${errors.join('\n  ')}`);
    }
    return { roster, offRoster, buildings, models, talents, runes, commanders, hiddenCommanders, roundCards, spells };
}

/** The bundled base game. */
export const BASE_PACK: BasePack = loadPack(RAW_FILES, 'assets');

/** Base data files by path under assets/ (`data/units/archer.jsonc`, …). */
export const BASE_DATA_PATHS: ReadonlySet<string> = new Set(
    Object.keys(RAW_FILES).map((key) => key.slice(key.lastIndexOf('/data/') + 1)),
);

/**
 * The definitions a level would play with: base data files, with the overlay's
 * `data/…` files replacing or adding by path (plan §17.5), validated exactly
 * like the base game. Throws one error listing every problem.
 *
 * Validation only for now: the game's type tables are loaded once at startup,
 * so applying a level's definitions in a match needs a per-match type registry
 * (arrives with scenarios).
 */
export function loadPackWithOverlay(overlayData: ReadonlyMap<string, string>, levelId: string): BasePack {
    const merged = new Map<string, string>();
    for (const [key, text] of Object.entries(RAW_FILES)) merged.set(key.slice(key.lastIndexOf('/data/') + 1), text);
    for (const [path, text] of overlayData) merged.set(path, text);
    const files: Record<string, string> = {};
    for (const [path, text] of merged) files[`${levelId}/${path}`] = text;
    return loadPack(files, levelId);
}
