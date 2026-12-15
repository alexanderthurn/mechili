import { Quaternion, Vector3, type Mesh, type Object3D } from 'three';
import { wallShiftOffset, type Unit, type WallMeetHeight } from './units';
import { wallEnds } from './wallSnap';
import { cellKey, type BattleMap, type Cell } from './map';
import { wallGrown } from './wallDrape';
import { WALK_END_SUFFIX, walkTopScale } from './wallWalk';

/**
 * Two walls in a straight line that share an end tile read as one long wall:
 * neither stands its tower there (towers, rubble at their feet), and the
 * sections run through. At a corner (the walls turned to each other) one tower
 * stands, the tallest wall's, where the walls' middle lines cross; the lower walls
 * rise to the tallest there, their walkways meeting on a level corner. A wooden gate (no sections) hides its tower
 * in a line and the wall keeps its own; a stone gate keeps its high one, the wall hides its.
 * Render-only, from the placed walls; re-checked only when one moves,
 * turns, comes or goes. Tweak live:
 * - nudge: model units one of two meeting walls' sections step forward, so
 *   the slivers where they overlap on the shared tile don't flicker
 */
export const WALL_JOINS = {
    nudge: 0.01,
    /** how far a walkway's outer edge lies behind its tiles' middle line (its inner edge: on it) */
    walkEdge: 1.35,
    /** how far a stone gate's tower reaches from its tile's middle toward the next wall: its walkway stops there */
    gateTower: 1.45,
    /** …and a wall's own tower */
    wallTower: 0.95,
    /** half a tower's depth, a hair less: how far it reaches along a wall turned to its own (a wall's or wooden gate's, a stone gate's) */
    towerDepth: 1.2,
    gateTowerDepth: 1.4,
} as const;

/** the model's parts at each end (see the wall model's node names) */
const END_PARTS = [
    ['left', 'leftbottom'],
    ['right', 'rightbottom', 'rightbottom2'],
] as const;
const SECTION_PREFIX = 'center';

const _p = new Vector3();
const _a = new Vector3();
const _q = new Quaternion();

/** where a wall stands, as far as joining goes */
export interface WallPose {
    cell: Cell;
    rotated: boolean;
    flipped: boolean;
}

/** how far a wall's towers are moved at a corner (world units), by end; `widen`: × as wide along that world axis */
type TowerShift = { [end: number]: { x: number; z: number; widen?: { alongX: boolean; k: number } } };

function livePose(u: Unit): WallPose {
    return { cell: u.cell, rotated: u.rotated, flipped: u.flipped };
}

export class WallJoins {
    /** what the joins were worked out for: per wall id, col, row, flags, level (numbers: no string each frame) */
    private readonly key: number[] = [];
    private keyed = false;
    /** this update's walls and where they are seen */
    private readonly poses = new Map<Unit, WallPose>();

    constructor(private readonly map: BattleMap) {}

    /**
     * Call every frame with the placed units; does work only when walls changed.
     * `seenPose` is where this player sees a wall (null: not seen) — enemy walls
     * under deploy intel fog stand at their snapshot pose, and ones placed since
     * must not join the walls beside them.
     */
    update(units: readonly Unit[], seenPose: (u: Unit) => WallPose | null = livePose): void {
        this.poses.clear();
        for (const u of units) {
            if (!u.type.wall || u.destroyed) continue;
            const pose = seenPose(u);
            if (pose) this.poses.set(u, pose);
        }
        const key = this.key;
        let unchanged = this.keyed && key.length === this.poses.size * 5;
        let k = 0;
        const put = (v: number) => {
            if (unchanged && key[k] !== v) unchanged = false;
            key[k++] = v;
        };
        for (const [u, p] of this.poses) {
            put(u.id);
            put(p.cell.col);
            put(p.cell.row);
            put((p.rotated ? 1 : 0) | (p.flipped ? 2 : 0) | (u.stoneGateShown ? 4 : 0) | (u.wallWalk ? 8 : 0));
            put(u.level);
        }
        key.length = k;
        if (unchanged) return;
        this.keyed = true;
        const walls = [...this.poses.keys()];

        // which end tiles of which walls meet another wall straight on
        const hidden = new Map<Unit, Set<number>>();
        // a walkway's end cap goes only where the next wall's walkway carries on
        const openWalks = new Map<Unit, Set<number>>();
        const nudged = new Set<Unit>();
        // the height two joined walls meet at — the middle of theirs (see Unit.wallEndHeights)
        // …and their walkways at the middle of theirs (which rise by other amounts)
        const meet = new Map<Unit, [WallMeetHeight | null, WallMeetHeight | null]>();
        const setMeet = (u: Unit, end: 0 | 1, h: WallMeetHeight) => {
            const m = meet.get(u) ?? [null, null];
            m[end] = h;
            meet.set(u, m);
        };
        for (let i = 0; i < walls.length; i++) {
            for (let k = i + 1; k < walls.length; k++) {
                const a = walls[i]!;
                const b = walls[k]!;
                // one wall only when they lie the same way and their backs are on the same side
                const pa = this.poses.get(a)!;
                const pb = this.poses.get(b)!;
                if (pa.rotated !== pb.rotated || pa.flipped !== pb.flipped || a.team !== b.team) continue;
                const ea = this.endsOf(a);
                const eb = this.endsOf(b);
                // straight on: a's far end on b's near end, or the other way round
                // (sharing the same end would lay them on top of each other)
                const join = same(ea[1], eb[0]) ? ([1, 0] as const) : same(ea[0], eb[1]) ? ([0, 1] as const) : null;
                if (!join) continue;
                // a gate has no stone sections to run through, the wall's walkway ends against the
                // one tower that stays: a wooden gate's or the wall's — the wall's; a stone gate's
                // (its leaf hangs on it); of two gates the higher one's
                if (a.type.wall?.gate || b.type.wall?.gate) {
                    const rank = (u: Unit) => (u.stoneGateShown ? 2 : u.type.wall?.gate ? 0 : 1);
                    const hideA = rank(a) !== rank(b) ? rank(a) < rank(b) : a.level <= b.level;
                    add(hidden, hideA ? a : b, hideA ? join[0] : join[1]);
                    // (its own heights: it doesn't rise to the gate)
                    for (const [w, gate, end] of [[a, b, join[0]], [b, a, join[1]]] as const) {
                        if (w.type.wall?.gate || !gate.stoneGateShown) continue;
                        setMeet(w, end, { wall: w.visualHeightScale(), walk: walkTopScale(w.wallLevelScale()), walkStop: WALL_JOINS.gateTower });
                    }
                    continue;
                }
                add(hidden, a, join[0]);
                add(hidden, b, join[1]);
                if (a.wallWalk && b.wallWalk) {
                    add(openWalks, a, join[0]);
                    add(openWalks, b, join[1]);
                }
                nudged.add(b);
                const h = {
                    wall: (a.visualHeightScale() + b.visualHeightScale()) / 2,
                    walk: (walkTopScale(a.wallLevelScale()) + walkTopScale(b.wallLevelScale())) / 2,
                };
                setMeet(a, join[0], h);
                setMeet(b, join[1], h);
            }
        }
        const moved = new Map<Unit, TowerShift>();
        this.corners(walls, hidden, meet, setMeet, moved);
        // the other ends of walkways run into towers: they stop at the one reaching furthest along them
        for (const w of walls) {
            if (w.type.wall?.gate) continue;
            for (const end of [0, 1] as const) {
                if (meet.get(w)?.[end]) continue;
                const walkStop = this.towerReach(w, end, walls, !!hidden.get(w)?.has(end), moved.get(w)?.[end]?.widen?.k ?? 0);
                setMeet(w, end, { wall: w.visualHeightScale(), walk: walkTopScale(w.wallLevelScale()), walkStop });
            }
        }
        for (const w of walls) {
            const shifted = this.apply(w, hidden.get(w) ?? new Set(), openWalks.get(w) ?? new Set(), nudged.has(w), moved.get(w) ?? {});
            w.setWallEndHeights(meet.get(w) ?? [null, null]);
            // its tower stands elsewhere: onto the ground there
            if (shifted) w.seatMembers();
        }
    }

    /**
     * How far the towers at this end of `w` reach inward along it from the tile's middle: its own
     * (unless hidden, or moved to a corner: `moved`, × as wide), and those of walls and gates turned to it there. They
     * stand off the middle toward their own front, which is along `w`.
     */
    private towerReach(w: Unit, end: 0 | 1, walls: readonly Unit[], hidden: boolean, moved: number): number {
        const cells = this.endsOf(w);
        const from = this.map.areaCenter(cells[end], 1, 1);
        const to = this.map.areaCenter(cells[1 - end]!, 1, 1);
        const len = Math.hypot(to.x - from.x, to.z - from.z) || 1;
        let reach = hidden || moved ? -Infinity : WALL_JOINS.wallTower;
        for (const o of walls) {
            if (o === w || o.team !== w.team || this.poses.get(o)!.rotated === this.poses.get(w)!.rotated) continue;
            if (!this.endsOf(o).some((c) => same(c, cells[end]))) continue;
            const off = wallShiftOffset(o.facing, o.type.wall?.shift ?? 0);
            const toward = (off.x * (to.x - from.x) + off.z * (to.z - from.z)) / len;
            // a corner's one tower stands on both walls' lines, w's or the other's
            const half = moved ? WALL_JOINS.wallTower * moved : o.stoneGateShown ? WALL_JOINS.gateTowerDepth : WALL_JOINS.towerDepth;
            reach = Math.max(reach, half + toward);
        }
        return reach === -Infinity ? 0 : reach;
    }

    /** walls of one side meeting on a tile, turned to each other: one tower, one height (at a gate: see gateCorner) */
    private corners(
        walls: readonly Unit[],
        hidden: Map<Unit, Set<number>>,
        meet: ReadonlyMap<Unit, readonly (WallMeetHeight | null)[]>,
        setMeet: (u: Unit, end: 0 | 1, h: WallMeetHeight) => void,
        moved: Map<Unit, TowerShift>,
    ): void {
        const tiles = new Map<string, { u: Unit; end: 0 | 1 }[]>();
        for (const u of walls) {
            this.endsOf(u).forEach((cell, end) => {
                const key = `${u.team}:${cellKey(cell)}`;
                const at = tiles.get(key) ?? [];
                at.push({ u, end: end as 0 | 1 });
                tiles.set(key, at);
            });
        }
        for (const at of tiles.values()) {
            const turned = (e: { u: Unit }) => this.poses.get(e.u)!.rotated;
            if (!at.some(turned) || at.every(turned)) continue;
            if (at.some((e) => e.u.type.wall?.gate)) {
                this.gateCorner(at, turned, hidden, meet, setMeet, moved);
                continue;
            }
            this.meetAtCorner(at, turned, setMeet);
            // (two of them in a straight line have hidden theirs already)
            const towers = at.filter((e) => !hidden.get(e.u)?.has(e.end));
            if (towers.length === 0) continue;
            const keep = towers.reduce((a, b) => (b.u.visualHeightScale() > a.u.visualHeightScale() ? b : a));
            for (const e of towers) if (e !== keep) add(hidden, e.u, e.end);
            // a wall stands off its tiles' middle toward its front: move the tower that way too for
            // the wall across, so it stands on both their lines
            const across = at.find((e) => turned(e) !== turned(keep))!.u;
            const off = wallShiftOffset(across.facing, across.type.wall?.shift ?? 0);
            const shifts = moved.get(keep.u) ?? {};
            // (wider with the wall across, whose end it covers: WALL_THICK)
            shifts[keep.end] = { x: off.x, z: off.z, widen: { alongX: !turned(keep), k: cornerWiden(keep.u) } };
            moved.set(keep.u, shifts);
        }
    }

    /**
     * A corner with a gate: one tower too, on the gate's line — its leaf hangs there. A stone gate's
     * own is wide enough for the wall's end; at a wooden gate the tallest stays, wider, so that it
     * covers the hinge and the wall's line. Walkways stop at it. (Two gates turned to each other
     * keep a tower each, and each wall there its own.)
     */
    private gateCorner(
        at: readonly { u: Unit; end: 0 | 1 }[],
        turned: (e: { u: Unit }) => boolean,
        hidden: Map<Unit, Set<number>>,
        meet: ReadonlyMap<Unit, readonly (WallMeetHeight | null)[]>,
        setMeet: (u: Unit, end: 0 | 1, h: WallMeetHeight) => void,
        moved: Map<Unit, TowerShift>,
    ): void {
        const gates = at.filter((e) => e.u.type.wall?.gate);
        const gateTurn = turned(gates[0]!);
        if (gates.some((g) => turned(g) !== gateTurn)) return;
        const wall = at.find((e) => turned(e) !== gateTurn)!.u;
        const towers = at.filter((e) => !hidden.get(e.u)?.has(e.end));
        if (towers.length === 0) return;
        const stone = towers.find((e) => e.u.stoneGateShown);
        // (of two as high the gate's: it needs no moving)
        const rank = (e: { u: Unit }) => e.u.visualHeightScale() + (turned(e) === gateTurn ? 1e-3 : 0);
        const keep = stone ?? towers.reduce((a, b) => (rank(b) > rank(a) ? b : a));
        for (const e of towers) if (e !== keep) add(hidden, e.u, e.end);
        // the gate's line lies off the tile's middle across the gate, the wall's along it
        const gateOff = wallShiftOffset(gates[0]!.u.facing, gates[0]!.u.type.wall?.shift ?? 0);
        const wallOff = wallShiftOffset(wall.facing, wall.type.wall?.shift ?? 0);
        const keptIsGates = turned(keep) === gateTurn;
        if (!stone) {
            const half = Math.hypot(wallOff.x, wallOff.z) / 2;
            const own = keptIsGates ? WALL_JOINS.wallTower : WALL_JOINS.towerDepth;
            const shifts = moved.get(keep.u) ?? {};
            shifts[keep.end] = {
                x: wallOff.x / 2 + (keptIsGates ? 0 : gateOff.x - wallOff.x),
                z: wallOff.z / 2 + (keptIsGates ? 0 : gateOff.z - wallOff.z),
                widen: { alongX: !gateTurn, k: Math.max(1, (WALL_JOINS.wallTower * cornerWiden(wall) + half) / own) },
            };
            moved.set(keep.u, shifts);
        }
        for (const e of at) {
            if (e.u.type.wall?.gate || meet.get(e.u)?.[e.end]) continue;
            const cells = this.endsOf(e.u);
            const from = this.map.areaCenter(cells[e.end], 1, 1);
            const to = this.map.areaCenter(cells[1 - e.end]!, 1, 1);
            const len = Math.hypot(to.x - from.x, to.z - from.z) || 1;
            const toward = (o: { x: number; z: number }) => (o.x * (to.x - from.x) + o.z * (to.z - from.z)) / len;
            const walkStop =
                turned(e) === gateTurn
                    ? stone ? WALL_JOINS.gateTower : WALL_JOINS.wallTower * cornerWiden(wall) + Math.max(0, toward(wallOff))
                    : (stone ? WALL_JOINS.gateTowerDepth : keptIsGates ? WALL_JOINS.towerDepth : WALL_JOINS.wallTower) + toward(gateOff);
            setMeet(e.u, e.end, { wall: e.u.visualHeightScale(), walk: walkTopScale(e.u.wallLevelScale()), walkStop, thin: !!stone && turned(e) !== gateTurn });
        }
    }

    /**
     * The walkways at a corner: one runs through (two walls in a line, else the tallest), the
     * others stop at its edge, all at the tallest's height. Walls whose walkways lie on different
     * sides of the corner don't meet: they keep their heights, the tower stands between.
     */
    private meetAtCorner(
        at: readonly { u: Unit; end: 0 | 1 }[],
        turned: (e: { u: Unit }) => boolean,
        setMeet: (u: Unit, end: 0 | 1, h: WallMeetHeight) => void,
    ): void {
        const tallest = at.reduce((a, b) => (b.u.visualHeightScale() > a.u.visualHeightScale() ? b : a));
        const line = (t: boolean) => at.filter((e) => turned(e) === t);
        const t = turned(tallest);
        const lead = line(t).length < 2 && line(!t).length > 1 ? !t : t;
        const through = line(lead);
        const runner = through[0]!;
        /** whether `a`'s walkway lies on the side `b` runs off to */
        const toward = (a: Unit, b: { u: Unit; end: 0 | 1 }) => {
            const ends = this.endsOf(b.u).map((c) => this.map.areaCenter(c, 1, 1));
            const from = ends[b.end]!;
            const to = ends[1 - b.end]!;
            return Math.sin(a.facing) * (to.x - from.x) + Math.cos(a.facing) * (to.z - from.z) > 0;
        };
        let own = 0;
        const joined: { e: { u: Unit; end: 0 | 1 }; corner: number }[] = [];
        for (const e of line(!lead)) {
            const inside = toward(runner.u, e);
            if (through.length > 1) {
                if (inside) joined.push({ e, corner: WALL_JOINS.walkEdge });
            } else if (inside === toward(e.u, runner)) {
                // round the outside the one that runs through reaches on to the other's far edge
                joined.push({ e, corner: inside ? WALL_JOINS.walkEdge : 0 });
                if (!inside) own = -WALL_JOINS.walkEdge;
            }
        }
        if (joined.length === 0) return;
        for (const e of through) joined.push({ e, corner: own });
        const wall = Math.max(...joined.map((j) => j.e.u.visualHeightScale()));
        const walk = Math.max(...joined.map((j) => walkTopScale(j.e.u.wallLevelScale())));
        for (const j of joined) setMeet(j.e.u, j.e.end, { wall, walk, corner: j.corner });
    }

    private endsOf(u: Unit): [Cell, Cell] {
        const pose = this.poses.get(u) ?? livePose(u);
        const fp = pose.rotated ? { cols: u.type.footprint.rows, rows: u.type.footprint.cols } : u.type.footprint;
        return wallEnds(pose.cell, fp);
    }

    /** show / hide each end's tower: the end parts nearest the hidden end tile go */
    private apply(u: Unit, hiddenEnds: Set<number>, openWalkEnds: Set<number>, nudge: boolean, shifts: TowerShift): boolean {
        let changed = false;
        const ends = this.endsOf(u).map((c) => this.map.areaCenter(c, 1, 1));
        for (const m of u.members) {
            m.mesh.updateMatrixWorld(true);
            for (const parts of END_PARTS) {
                const tower = m.mesh.getObjectByName(parts[0]);
                if (!tower) continue;
                // (at its own place: a corner may have moved it)
                const was = tower.position.clone();
                const base = (tower.userData.joinBase as number[] | undefined) ?? tower.position.toArray();
                tower.userData.joinBase = base;
                tower.position.fromArray(base);
                tower.scale.setScalar(1);
                tower.updateMatrixWorld(true);
                standsAt(tower, _p);
                const end = _p.distanceToSquared(ends[0]!) <= _p.distanceToSquared(ends[1]!) ? 0 : 1;
                const by = shifts[end];
                if (by && tower.parent) {
                    // (its middle goes there, also when it is made wider: its own origin is the wall's)
                    const middle = _p.clone();
                    if (by.widen) {
                        const q = _q.copy(tower.parent.getWorldQuaternion(_q)).invert();
                        const axis = _a.set(by.widen.alongX ? 1 : 0, 0, by.widen.alongX ? 0 : 1).applyQuaternion(q);
                        if (Math.abs(axis.x) > Math.abs(axis.z)) tower.scale.x = by.widen.k;
                        else tower.scale.z = by.widen.k;
                        tower.updateMatrixWorld(true);
                    }
                    standsAt(tower, _a);
                    middle.sub(_a);
                    tower.getWorldPosition(_p);
                    _p.x += by.x + middle.x;
                    _p.z += by.z + middle.z;
                    tower.position.copy(tower.parent.worldToLocal(_p));
                }
                if (tower.position.distanceToSquared(was) > 1e-8) changed = true;
                tower.updateMatrixWorld(true);
                const show = !hiddenEnds.has(end);
                for (const name of parts) {
                    const part = m.mesh.getObjectByName(name);
                    if (part) part.visible = show;
                }
                const cap = m.mesh.getObjectByName(`${parts[0]}${WALK_END_SUFFIX}`);
                if (cap) cap.visible = !openWalkEnds.has(end);
            }
            m.mesh.traverse((o) => {
                if (o.name.startsWith(SECTION_PREFIX)) nudgeSection(o, nudge);
            });
        }
        return changed;
    }
}

/** × as wide a corner's tower is along its own wall for one across as high as `wall`: up to as wide as it is deep */
function cornerWiden(wall: Unit): number {
    return 1 + (WALL_JOINS.towerDepth / WALL_JOINS.wallTower - 1) * wallGrown(wall.visualHeightScale());
}

/** where a tower stands in the world: its shape's middle (a built one's own position is the wall's, see wallBuild) */
export function standsAt(tower: Object3D, out: Vector3): void {
    const mesh = tower as Mesh;
    if (!mesh.isMesh) {
        tower.getWorldPosition(out);
        return;
    }
    if (!mesh.geometry.boundingBox) mesh.geometry.computeBoundingBox();
    mesh.geometry.boundingBox!.getCenter(out);
    mesh.localToWorld(out);
}

function same(a: Cell, b: Cell): boolean {
    return a.col === b.col && a.row === b.row;
}

function add(map: Map<Unit, Set<number>>, u: Unit, end: number): void {
    const set = map.get(u) ?? new Set<number>();
    set.add(end);
    map.set(u, set);
}

/** a section's depth position, stepped forward a hair or back to where it was */
function nudgeSection(o: Object3D, on: boolean): void {
    const base = (o.userData.joinBaseZ as number | undefined) ?? o.position.z;
    o.userData.joinBaseZ = base;
    o.position.z = base + (on ? WALL_JOINS.nudge : 0);
}
