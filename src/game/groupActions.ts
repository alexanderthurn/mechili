/**
 * What a multi-selection can do in one click (the group panel): every selected
 * piece takes ONE step of an action, the pieces that can't take it are left
 * out — level up (packs with the XP banked, walls / gates / towers below their
 * top level), make gate (plain walls without archers), archers (one each on a
 * walkway or a carrier with a free post), what stands in for archers (the wall
 * ballista, on each with room for it), walkway (walls without one).
 *
 * Only the plan lives here: the actions themselves are the ordinary single
 * ones, sent one by one under one {@link Action.batch} number (one Undo takes
 * them all back). The group panel offers a step only when all of it can be
 * paid — supply, and for archers one of the round's buys each.
 */
import { buildingUpgradeFor, type Action } from './actions';
import type { TowerSettings } from './settings';
import type { SeatId } from './seats';
import type { Unit, UnitType } from './units';

export type GroupActionId = 'level' | 'gate' | 'archers' | 'postAlt' | 'walkway' | 'sellNew';
/** the panel's order */
export const GROUP_ACTION_IDS: readonly GroupActionId[] = ['sellNew', 'level', 'walkway', 'archers', 'postAlt', 'gate'];

export interface GroupStep {
    id: GroupActionId;
    /** in the order they are sent */
    actions: Action[];
    /** pieces it acts on */
    count: number;
    /** supply, all of it (negative: it comes back) */
    cost: number;
    /** buys of the round it takes (archers) */
    buys: number;
    /** 'postAlt': the type bought onto the posts instead of an archer (UnitType.postAs: the wall ballista) */
    typeId?: string;
}

export interface GroupContext {
    seat: SeatId;
    towers: TowerSettings;
    /** every unit on the board (archers posted on walls are counted from it) */
    allUnits(): readonly Unit[];
    /** a pack's level-up is ready: XP banked, below the top level */
    packReady(u: Unit): boolean;
    /** a pack's level-up price */
    levelCost(u: Unit): number;
    /** what one archer on this host costs — or, with `postedTypeId`, what stands in for one */
    postCost(type: UnitType, postedTypeId?: string): number;
    /** posts manned on a host, each posted unit counting its size (postedLoad) */
    postedLoad(host: Unit): number;
    /** the types that may stand on a host's posts instead of its own (UnitType.postAs) */
    postAlternatives(host: UnitType): readonly UnitType[];
    /** what selling it pays, null when it wasn't bought this round */
    newSaleValue(u: Unit): number | null;
    /** a posted archer is one of the round's buys (Posted units: Normal) */
    postTakesBuy: boolean;
}

/** each action the selection could take now, with what it touches and costs (none that touch nothing) */
export function groupSteps(units: readonly Unit[], ctx: GroupContext): GroupStep[] {
    const own = units.filter((u) => !u.destroyed && u.seat === ctx.seat);
    const posted = (wall: Unit) => ctx.allUnits().filter((p) => p.hostUnitId === wall.id).length;
    const steps: GroupStep[] = [];
    const add = (id: GroupActionId, items: { action: Action; cost: number; buys?: number }[], typeId?: string) => {
        if (items.length === 0) return;
        steps.push({
            id,
            ...(typeId ? { typeId } : {}),
            actions: items.map((i) => i.action),
            count: items.length,
            cost: items.reduce((sum, i) => sum + i.cost, 0),
            buys: items.reduce((sum, i) => sum + (i.buys ?? 0), 0),
        });
    };

    add(
        'sellNew',
        own.flatMap((u) => {
            const value = ctx.newSaleValue(u);
            return value === null ? [] : [{ action: { kind: 'sellUnit', team: 'player', unitId: u.id } as Action, cost: -value }];
        }),
    );

    // level up: the lowest first (the order only shows in the log — the whole step is paid or none)
    const level: { action: Action; cost: number }[] = [];
    for (const u of [...own].sort((a, b) => a.level - b.level || a.id - b.id)) {
        if (!u.type.structure) {
            if (ctx.packReady(u)) level.push({ action: { kind: 'buyLevel', team: 'player', unitId: u.id }, cost: ctx.levelCost(u) });
            continue;
        }
        // base buildings and walls level for supply; the other extras (Ward Stone, Fire Bolt) don't level
        if (u.type.extra && !u.type.wall) continue;
        const up = buildingUpgradeFor(u, ctx.seat, ctx.towers);
        if (up && !up.maxed) level.push({ action: { kind: 'upgradeTower', team: 'player', unitId: u.id }, cost: up.cost });
    }
    add('level', level);

    const walls = own.filter((u) => !!u.type.wall);
    // what posts can be bought onto: walls with a walkway, carriers (the oliphant's basket);
    // how many posts each has
    const room = (u: Unit): number =>
        u.type.mount ? u.type.mount.seats.length : u.type.wall?.posts && u.wallWalk ? u.type.wall.posts.count : 0;
    const hosts = own.filter((u) => room(u) > 0);
    // no 'walkway' step any more: every wall comes with its walkway (autoWalk), a gate never has one
    add(
        'archers',
        hosts
            .filter((h) => ctx.postedLoad(h) + 1 <= room(h))
            .map((h) => ({ action: { kind: 'buyWallPost', team: 'player', unitId: h.id } as Action, cost: ctx.postCost(h.type), buys: ctx.postTakesBuy ? 1 : 0 })),
    );
    // one of what may stand in for archers (the wall ballista) onto each host with room for it
    const alts = new Map<string, UnitType>();
    for (const h of hosts) for (const t of ctx.postAlternatives(h.type)) alts.set(t.id, t);
    for (const t of alts.values()) {
        const size = t.postAs?.slots ?? 1;
        add(
            'postAlt',
            hosts
                .filter((h) => ctx.postAlternatives(h.type).includes(t) && ctx.postedLoad(h) + size <= room(h))
                .map((h) => ({
                    action: { kind: 'buyWallPost', team: 'player', unitId: h.id, postTypeId: t.id } as Action,
                    cost: ctx.postCost(h.type, t.id),
                    buys: ctx.postTakesBuy ? 1 : 0,
                })),
            t.id,
        );
    }
    // a wall carrying archers stays a wall: the gate would cost them
    add(
        'gate',
        walls
            .filter((w) => !!w.type.wall!.makeGate && posted(w) === 0)
            .map((w) => ({ action: { kind: 'makeGate', team: 'player', unitId: w.id } as Action, cost: w.type.wall!.makeGate!.cost })),
    );
    return steps.sort((a, b) => GROUP_ACTION_IDS.indexOf(a.id) - GROUP_ACTION_IDS.indexOf(b.id));
}
