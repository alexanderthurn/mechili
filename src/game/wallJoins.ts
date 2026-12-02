import { Vector3, type Mesh, type Object3D } from 'three';
import { wallShiftOffset, type Unit, type WallMeetHeight } from './units';
import { wallEnds } from './wallSnap';
import { cellKey, type BattleMap, type Cell } from './map';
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
} as const;

/** the model's parts at each end (see the wall model's node names) */
const END_PARTS = [
    ['left', 'leftbottom'],
    ['right', 'rightbottom', 'rightbottom2'],
] as const;
const SECTION_PREFIX = 'center';

const _p = new Vector3();

/** where a wall stands, as far as joining goes */
export interface WallPose {
    cell: Cell;
    rotated: boolean;
    flipped: boolean;
}

/** how far a wall's towers are moved at a corner (world units), by end */
type TowerShift = { [end: number]: { x: number; z: number } };

function livePose(u: Unit): WallPose {
    return { cell: u.cell, rotated: u.rotated, flipped: u.flipped };
}

export class WallJoins {
    private key = '';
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
        const walls = [...this.poses.keys()];
        const key = walls
            .map((u) => {
                const p = this.poses.get(u)!;
                return `${u.id}:${p.cell.col},${p.cell.row},${p.rotated ? 1 : 0},${p.flipped ? 1 : 0},${u.level},${u.stoneGateShown ? 1 : 0},${u.wallWalk ? 1 : 0}`;
            })
            .join('|');
        if (key === this.key) return;
        this.key = key;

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
        this.corners(walls, hidden, setMeet, moved);
        for (const w of walls) {
            const shifted = this.apply(w, hidden.get(w) ?? new Set(), openWalks.get(w) ?? new Set(), nudged.has(w), moved.get(w) ?? {});
            w.setWallEndHeights(meet.get(w) ?? [null, null]);
            // its tower stands elsewhere: onto the ground there
            if (shifted) w.seatMembers();
        }
    }

    /** walls of one side meeting on a tile, turned to each other: one tower, one height (not at gates) */
    private corners(
        walls: readonly Unit[],
        hidden: Map<Unit, Set<number>>,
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
            if (!at.some(turned) || at.every(turned) || at.some((e) => e.u.type.wall?.gate)) continue;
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
            shifts[keep.end] = { x: off.x, z: off.z };
            moved.set(keep.u, shifts);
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
                tower.updateMatrixWorld(true);
                standsAt(tower, _p);
                const end = _p.distanceToSquared(ends[0]!) <= _p.distanceToSquared(ends[1]!) ? 0 : 1;
                const by = shifts[end];
                if (by && tower.parent) {
                    tower.getWorldPosition(_p);
                    _p.x += by.x;
                    _p.z += by.z;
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

/** where a tower stands in the world: its shape's middle (a built one's own position is the wall's, see wallBuild) */
function standsAt(tower: Object3D, out: Vector3): void {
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
