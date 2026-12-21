/**
 * Put a scenario's board onto a fresh match (plan §6.1): base buildings (which
 * stand, their level, manned garrison posts), side talents, then the placed
 * units in canonical order — player, enemy, horde, each in list order — so unit
 * ids come out the same on every client and on every resume or replay. Runs in
 * the Game constructor before any logged action is applied.
 */
import { ESCORT_RADII } from '../escort';
import { spawnGarrisonPost, spawnMountPost, spawnWallPost } from '../actions';
import type { TypeRegistry } from '../content/typeRegistry';
import type { PlacementController } from '../placement';
import type { SeatId } from '../seats';
import type { TechTree } from '../tech';
import type { Team, Unit, UnitType } from '../units';
import type { ScenarioDef, ScenePlacement, SceneTeam, SceneUpgrades } from './scenarioDef';

/** the only surface of the match a scenario touches */
export interface ScenarioHost {
    readonly types: TypeRegistry;
    readonly placement: PlacementController;
    readonly techTree: TechTree;
    primarySeat(team: Team): SeatId;
    /** base buildings at their anchors, for those `want` accepts; returns what was placed */
    spawnBaseBuildings(want: (team: Team, typeId: string) => boolean): Unit[];
    /** put spells and runes into a seat's bag */
    grantInventory(seat: SeatId, spells: readonly string[], runes: readonly string[]): void;
    /** set what a seat has bought in its base buildings (nothing: as a match starts) */
    setUpgrades(seat: SeatId, upgrades: SceneUpgrades): void;
    /** put a spell / tactic placement on the board for a seat (a charge of its own is used) */
    place(seat: SeatId, placement: ScenePlacement): void;
}

function setLevel(unit: Unit, level: number): void {
    unit.level = level;
    unit.applyLevelLook(level);
    unit.refreshLevelBadge();
}

/** what a scenario put on the board — `units[i]` is `scene.units[i]` (null when it didn't fit) */
export interface AppliedScene {
    units: (Unit | null)[];
    buildings: Unit[];
}

export function applyScenario(host: ScenarioHost, def: ScenarioDef): AppliedScene {
    const { scene } = def;
    const applied: AppliedScene = { units: scene.units.map(() => null), buildings: [] };

    // 1. base buildings: omitted = normal, false = not on the board
    const buildings = host.spawnBaseBuildings((team, typeId) => scene.buildings[team][typeId] !== false);
    applied.buildings = buildings;
    for (const building of buildings) {
        if (building.team === 'horde') continue;
        const state = scene.buildings[building.team][building.type.id];
        if (!state) continue;
        if (state.level > 1) setLevel(building, state.level);
        // the stand-ins first (they need room for several posts), then the archers
        for (const [altId, n] of Object.entries(state.postAlts ?? {})) {
            const alt = host.types.postedTypeOn(building.type, altId);
            for (let i = 0; alt && i < n; i++) if (!spawnGarrisonPost(host.placement, alt, building, building.team, building.seat)) break;
        }
        const posted = building.type.garrison ? host.types.byId(building.type.garrison.unitTypeId) : null;
        for (let i = 0; posted && i < (state.garrison ?? 0); i++) {
            if (!spawnGarrisonPost(host.placement, posted, building, building.team, building.seat)) break;
        }
    }

    // 2. talents: side-wide per unit type, owned by the side's primary seat
    for (const team of ['player', 'enemy'] as const) {
        const seat = host.primarySeat(team);
        for (const [typeId, techIds] of Object.entries(scene.techs[team])) {
            for (const techId of techIds) host.techTree.add(seat, typeId, techId);
        }
    }

    // 3. units, canonical order
    const order: SceneTeam[] = ['player', 'enemy', 'horde'];
    for (const team of order) {
        for (const [index, placed] of scene.units.entries()) {
            if (placed.team !== team) continue;
            const type = host.types.byId(placed.typeId);
            if (!type) continue;
            let unit: Unit | null;
            if (team === 'horde') {
                const fp = placed.at.rotated
                    ? { cols: type.footprint.rows, rows: type.footprint.cols }
                    : type.footprint;
                // the pack's center, from its grid anchor (gridless horde packs stand by world position)
                const center = host.placement.map.areaCenter({ col: placed.at.col, row: placed.at.row }, fp.cols, fp.rows);
                unit = host.placement.spawnAtWorld(type, center.x, center.z, 'horde');
            } else {
                unit = host.placement.spawn(
                    type,
                    { col: placed.at.col, row: placed.at.row },
                    team,
                    placed.at.rotated ?? false,
                    true,
                    host.primarySeat(team),
                );
            }
            if (!unit) continue;
            if (type.wall && placed.at.flipped) unit.setWallTurn(unit.rotated, true);
            applied.units[index] = unit;
            // authored packs count as deployed before round 1 — placed, not this round's buys
            unit.deployedRound = 0;
            if (placed.level > 1) setLevel(unit, placed.level);
            // after the level: the posts stand on its walkway's (level) height
            const posts = type.wall?.posts;
            const postedId = posts?.unitTypeId ?? type.mount?.unitTypeId ?? type.garrison?.unitTypeId;
            if (team !== 'horde') {
                const side: Team = team;
                const postOne = (postedType: UnitType): boolean =>
                    !!(type.mount
                        ? spawnMountPost(host.placement, postedType, unit, side, host.primarySeat(side))
                        : type.garrison
                          ? spawnGarrisonPost(host.placement, postedType, unit, side, host.primarySeat(side))
                          : spawnWallPost(host.placement, postedType, unit, side, host.primarySeat(side)));
                // the stand-ins first (they need room for several posts), then the archers
                for (const [altId, n] of Object.entries(placed.postAlts ?? {})) {
                    const alt = host.types.postedTypeOn(type, altId);
                    for (let i = 0; alt && i < n; i++) if (!postOne(alt)) break;
                }
                const postedType = postedId ? host.types.byId(postedId) : null;
                for (let i = 0; postedType && i < (placed.posts ?? 0); i++) if (!postOne(postedType)) break;
            }
            if (placed.aimMode && type.aimModes?.includes(placed.aimMode)) unit.aimMode = placed.aimMode;
            if (type.escort && placed.escort) {
                unit.escortStep = Math.max(0, Math.min(ESCORT_RADII.length - 1, Math.floor(placed.escort)));
            }
            if (placed.marked && team !== 'horde') {
                unit.targetBy[host.primarySeat(team === 'player' ? 'enemy' : 'player')] = !(type.target ?? true);
            }
            if (!type.structure) {
                for (const itemId of placed.items ?? []) {
                    unit.items.push(itemId);
                    unit.itemAppliedRound.push(0);
                }
            }
        }
    }
    // 4. what each side starts with: bought in its base buildings, and in its bag
    for (const team of ['player', 'enemy'] as const) {
        host.setUpgrades(host.primarySeat(team), scene.upgrades?.[team] ?? {});
        const stock = scene.inventory?.[team];
        if (stock && (stock.spells.length > 0 || stock.runes.length > 0)) {
            host.grantInventory(host.primarySeat(team), stock.spells, stock.runes);
        }
    }
    // 5. spells and tactics placed at the start, in list order
    for (const placement of scene.placements ?? []) host.place(host.primarySeat(placement.team), placement);
    return applied;
}
