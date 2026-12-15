import { Box3, BufferAttribute, Matrix4, Mesh, Vector3, type Group } from 'three';
import { groundRevision, worldHeightAt } from './map';
import { weatherAt, type LevelY } from './wallBuild';

/**
 * A wall laid over uneven ground (render-only; the sim's wall is a flat
 * rectangle). Its towers stand upright, each on the ground under its own
 * centre; the plain sections between them follow the ground vertex by vertex
 * along the wall's line, so a wall climbs a hill and sags into a hollow. The
 * bottom edge reaches a little into the ground everywhere, so no light shows
 * under it where the ground falls away across the wall's depth. Tweak live:
 * - skirt: world units the bottom edge sinks below the ground
 * - bottom: a vertex this close above the wall's foot counts as its bottom edge
 */
export const WALL_DRAPE = {
    skirt: 0.8,
    bottom: 0.25,
    /** world units from a joined end over which the sections slope to the meeting height */
    blend: 4,
    /** …and how far it runs level before that at a corner (the walkways meet on it); with `blend`
     *  it ends at the archers' posts. Both on the wall's cuts (wallBuild: WALL_CUTS) */
    corner: 2,
    /** how deep a built wall's foot reaches into the ground: it runs straight over hollows */
    deep: 2.5,
    /** how far the stone courses follow the ground's slope: 0 = always level, 1 = all the way (they lean on steep ground) */
    courses: 0.5,
} as const;

/**
 * The built walls' worn tops (world units), by their place in the world: no two walls look alike.
 * Merlons and tower tops stand on the same foot everywhere; only their top edge is drawn inwards,
 * here more, there less, and up or down a little. The faces below are flat. Tweak live:
 * - inLow / inHigh: how far a point of a merlon's top edge is drawn in
 * - outside / inside: × that on the merlons' side to the enemy, and to the walkway
 * - towerIn: the same for the towers' tops, × the merlons'
 * - upDown: how far such a point stands higher or lower
 * - merlon…: each merlon's height (lowest, highest ×), its width (± ×) and shift along the wall;
 *   `broken` of them are knocked down to `brokenHeight`
 */
export const WALL_ROUGH = {
    inLow: 0.02,
    inHigh: 0.3,
    outside: 1.2,
    inside: 0.35,
    towerIn: 0.45,
    upDown: 0.09,
    merlonLow: 0.82,
    merlonHigh: 1.15,
    merlonWidth: 0.16,
    merlonShift: 0.12,
    broken: 0.1,
    brokenHeight: 0.5,
};

/**
 * Higher walls are thicker, up to nearly their towers' depth (world units, render-only). The front
 * moves out as a whole, upright, its foot with it; behind, only the stone under the walkway
 * (wallWalk: stoneBase) does, above it the back stays. Tweak live:
 * - front: how much further out its front stands at the full height
 * - back / backFull: how thick the stone under the walkway is at level 1, and at the full height
 * - full: the height (× level 1's) it is reached at: 2.5 = level 5
 */
export const WALL_THICK = { front: 0.44, back: 0.15, backFull: 0.44, full: 2.5 };

/** how much of its full thickness a wall `tallness` × as high as at level 1 has, 0…1 */
export function wallGrown(tallness: number): number {
    return Math.min(1, Math.max(0, (tallness - 1) / (WALL_THICK.full - 1)));
}

/** a whole-number place's hash (32 bits) */
function latticeHash(x: number, y: number, z: number): number {
    let h = Math.imul(x, 0x27d4eb2d) ^ Math.imul(y, 0x165667b1) ^ Math.imul(z, 0x1b873593);
    h = Math.imul(h ^ (h >>> 15), 0x2c1b3c6d);
    h = Math.imul(h ^ (h >>> 12), 0x297a2d39);
    return (h ^ (h >>> 15)) >>> 0;
}

/** a point `off` from the middle, drawn toward it by `by` (never near or past it) */
function drawnIn(off: number, by: number): number {
    return off - Math.sign(off) * Math.min(by, Math.abs(off) * 0.45);
}

/** 0…1 for a place (to a quarter unit) and a use of it */
function placeRandom(x: number, z: number, use: number): number {
    return latticeHash(Math.round(x * 4), use, Math.round(z * 4)) / 2 ** 32;
}

/** a joined end: its tile centre, and the height there as a multiple of this wall's own (its walkway's: kWalk) */
export interface WallMeet {
    x: number;
    z: number;
    k: number;
    kWalk: number;
    /** at a corner: where this wall's walkway ends, inward from the tile's centre (below 0: beyond it) */
    corner?: number;
    /** the walkway stops this far inward from the tile's centre, against the tower there */
    walkStop?: number;
    /** which way along the wall is out at this end (default: away from its middle) */
    out?: 1 | -1;
    /** its front thins to level 1's there (WALL_THICK): a tower that can't get wider stands there */
    thin?: boolean;
}

/** a walkway that has to reach round a corner: its last planks over this length share the way */
const WALK_STRETCH = 6;

/** the model's parts that bend with the ground (the rest stand rigid: towers, rubble) */
const SECTION_PREFIX = 'center';
/** walkway pieces (see wallWalk.ts) — also sections, but meet at the walkways' height */
const WALKWAY_PREFIX = 'centerWalk';
/** the stone under it: ends like the wall, as high as the walkway */
const BASE_PREFIX = 'centerBase';

const _member = new Matrix4();
const _rel = new Matrix4();
const _inv = new Matrix4();
const _m = new Matrix4();
const _mInv = new Matrix4();
const _w = new Vector3();
const _v = new Vector3();
const _c = new Vector3();
const _e1 = new Vector3();
const _e2 = new Vector3();
const _s = new Vector3();
const _box = new Box3();

/** all that decides how a mesh was last laid — laid again only when one of these changed (a
 *  selected or carried wall is re-seated every frame, mostly where it already stands) */
const laid = new WeakMap<Mesh, number[]>();
const _key: number[] = [];

/** whether this mesh already lies so (else remembers that it now will) */
function alreadyLaid(mesh: Mesh, key: readonly number[]): boolean {
    const last = laid.get(mesh);
    if (last && last.length === key.length && last.every((v, i) => v === key[i])) return true;
    laid.set(mesh, key.slice());
    return false;
}

/**
 * Re-lay one wall member on the ground. `originX/Z` is the pack origin (as
 * in Unit.seatMembers), `alongZ` whether the wall runs along z (turned on its
 * footprint), `footY` the member's own world height (the ground at its centre).
 * A built wall (wallBuild.ts) runs straight between its `knots` — places along it from its
 * middle, ascending: its ends and its archers' posts (they stand at the ground's height there).
 */
export function drapeWall(
    member: Group,
    originX: number,
    originZ: number,
    alongZ: boolean,
    footY: number,
    meets: readonly WallMeet[] = [],
    knots: readonly number[] = [-10, 10],
): void {
    member.updateMatrix();
    member.updateMatrixWorld(true);
    // the member's world matrix from the origin it is being seated at (a drag
    // preview seats it before the view has moved there)
    _member.makeTranslation(originX, 0, originZ).multiply(member.matrix);
    _inv.copy(member.matrixWorld).invert();
    // the wall's own centre line (a wall may stand off its tiles' middle, see UnitType.wall.shift)
    const lineX = originX + member.position.x;
    const lineZ = originZ + member.position.z;
    const ground = groundRevision();
    let knotY: number[] | null = null;
    // at a corner both walls run level, at the ground's height in the tile's middle
    const corners = meets.filter((m) => m.corner !== undefined);
    if (corners.length > 0) {
        const at = knots.map((k) => ({ k, y: alongZ ? worldHeightAt(lineX, lineZ + k) : worldHeightAt(lineX + k, lineZ) }));
        for (const m of corners) {
            const along = alongZ ? m.z - lineZ : m.x - lineX;
            const y = worldHeightAt(m.x, m.z);
            const end = along > 0 ? at[at.length - 1]! : at[0]!;
            end.y = y;
            at.push({ k: along - Math.sign(along) * WALL_DRAPE.corner, y });
            at.sort((a, b) => a.k - b.k);
        }
        knots = at.map((p) => p.k);
        knotY = at.map((p) => p.y);
    }
    /** the built wall's line at a place along it (from its middle): straight from knot to knot */
    const lineAt = (along: number): number => {
        knotY ??= knots.map((k) => (alongZ ? worldHeightAt(lineX, lineZ + k) : worldHeightAt(lineX + k, lineZ)));
        for (let i = 1; i < knots.length; i++) {
            if (along > knots[i]! && i < knots.length - 1) continue;
            const t = Math.min(1, Math.max(0, (along - knots[i - 1]!) / (knots[i]! - knots[i - 1]!)));
            return knotY[i - 1]! + (knotY[i]! - knotY[i - 1]!) * t;
        }
        return knotY[0] ?? footY;
    };
    let highest: number | null = null;
    const gateGround = (): number => {
        if (highest === null) {
            highest = -Infinity;
            for (let a = -8; a <= 8; a += 4) highest = Math.max(highest, alongZ ? worldHeightAt(lineX, lineZ + a) : worldHeightAt(lineX + a, lineZ));
        }
        return highest;
    };
    member.traverse((o) => {
        const mesh = o as Mesh;
        if (!mesh.isMesh) return;
        _rel.multiplyMatrices(_inv, mesh.matrixWorld);
        _key.length = 0;
        _key.push(ground, originX, originZ, alongZ ? 1 : 0, footY, mesh.scale.y, member.scale.x, member.scale.y);
        for (const m of meets) _key.push(m.x, m.z, m.k, m.kWalk, m.corner ?? 1e6, m.walkStop ?? 1e6, m.thin ? 1 : 0);
        _key.push(..._rel.elements, ...member.matrix.elements);
        if (alreadyLaid(mesh, _key)) return;
        const base = drapeBase(mesh);
        const pos = mesh.geometry.getAttribute('position') as BufferAttribute;
        _m.multiplyMatrices(_member, _rel);
        // world units per geometry unit upward (yaw-only model: local y is world y)
        const scaleY = _s.setFromMatrixScale(_m).y || 1;
        _mInv.copy(_m).invert();
        const section = mesh.name.startsWith(SECTION_PREFIX);
        // the walkway meets its neighbour's walkway, not its wall
        const walkway = mesh.name.startsWith(WALKWAY_PREFIX);
        const under = mesh.name.startsWith(BASE_PREFIX);
        let rigidDy = 0;
        // which half of the wall this section is (its middle's side of the wall's centre):
        // the model's two halves are one mesh twice, mirrored, overlapping a hair in the
        // middle — each stops at the centre instead, or the overlap flickers
        let half = 0;
        // a gate's parts (gateBuild.ts) all stand level, on the highest ground under it
        const gatePart = mesh.userData.gatePart as 'stone' | 'frame' | 'grille' | undefined;
        // (a built piece (wallBuild.ts) runs over the whole wall: neither half)
        if (section && !mesh.userData.levelY) {
            _box.makeEmpty();
            for (let i = 0; i < base.length; i += 3) _box.expandByPoint(_v.set(base[i]!, base[i + 1]!, base[i + 2]!));
            _box.getCenter(_v).applyMatrix4(_m);
            half = Math.sign(alongZ ? _v.z - lineZ : _v.x - lineX);
        }
        if (!section) {
            // a tower: lifted as one piece to the ground under its own centre
            _box.makeEmpty();
            for (let i = 0; i < base.length; i += 3) _box.expandByPoint(_v.set(base[i]!, base[i + 1]!, base[i + 2]!));
            _box.getCenter(_v).applyMatrix4(_m);
            rigidDy = (gatePart ? gateGround() : worldHeightAt(_v.x, _v.z)) - footY;
            _c.copy(_v);
        }
        // a built piece (wallBuild.ts: LevelY) on a taller wall — the level stretches the whole
        // member upward: its upright faces' texture repeats instead of stretching, and a part it
        // keeps (the merlons, the walkway's deck) holds its own size at its anchor
        const ly = mesh.userData.levelY as LevelY | undefined;
        const R = ly ? Math.max(1e-3, (member.scale.y / (member.scale.x || 1)) * (mesh.scale.y / (ly.sy1 || 1))) : 1;
        // a tower: how much of the stretch it takes (LevelY.rise)
        const tall = ly?.rise && ly.keep && ly.rough ? (1 + (ly.rise / (ly.keep.anchor - ly.rough.y0)) * (R - 1)) / R : 1;
        const uvAttr = ly ? (mesh.geometry.getAttribute('uv') as BufferAttribute | undefined) : undefined;
        const uvBase = uvAttr ? drapeUvBase(mesh, uvAttr) : null;
        // texture height per world unit up an upright face
        const vPerY = ly ? (ly.k * R) / scaleY : 0;
        const rough = ly?.rough;
        const colAttr = rough ? (mesh.geometry.getAttribute('color') as BufferAttribute | undefined) : undefined;
        const colBase = colAttr ? drapeColorBase(mesh, colAttr) : null;
        // world units per unit of the model
        const unit = rough ? Math.abs(_s.x) || 1 : 1;
        // which way along the wall's depth the enemy is
        let enemy = 1;
        if (rough) {
            _w.set(rough.front[0], 0, rough.front[1]).applyMatrix4(_m).sub(_e1.set(0, 0, 0).applyMatrix4(_m));
            enemy = (alongZ ? _w.x : _w.z) >= 0 ? 1 : -1;
        }
        // the stones run on along a line of joined walls: the texture by the place in the world,
        // each line from its own start (u is laid along the model: wallBuild, `along`)
        let stonesAt = 0;
        if (rough) {
            _w.set(Math.abs(rough.front[1]), 0, Math.abs(rough.front[0])).applyMatrix4(_m).sub(_e1.set(0, 0, 0).applyMatrix4(_m));
            const perUnit = (alongZ ? _w.z : _w.x) || 1;
            stonesAt = placeRandom(alongZ ? lineX : lineZ, alongZ ? 1 : 0, 9) * 16 + ((alongZ ? lineZ : lineX) * ly!.k * 0.5) / perUnit;
        }
        // the wall's top faces (and its merlons'): textured by their real length, see capstones
        const tops: TopPoint[] | null = rough && section && !under && uvAttr ? [] : null;
        const firstMerlon = ly?.merlons?.[0]?.from ?? Infinity;
        let mi = 0;
        for (let i = 0; i < base.length; i += 3) {
            const y = base[i + 1]!;
            const kept = !!ly?.keep && y >= ly.keep.from;
            // the sloped foot: as high at every level
            const low = !kept && !!ly?.foot && y <= ly.foot.to;
            const foot0 = ly?.rough?.y0 ?? 0;
            const anchor = kept ? foot0 + (ly!.keep!.anchor - foot0) * tall : low ? ly!.foot!.anchor : 0;
            const by = kept ? anchor + (y - ly!.keep!.anchor) / R : low ? anchor + (y - anchor) / R : tall === 1 ? y : foot0 + (y - foot0) * tall;
            _v.set(base[i]!, by, base[i + 2]!).applyMatrix4(_m);
            // a kept part rises with the wall at a joined end, but doesn't grow there
            const yRef = kept ? _v.y - (by - anchor) * scaleY : _v.y;
            /** how much higher it ends up than its level puts it, with the texture running on */
            let grown = 0;
            let dy = rigidDy;
            /** the ground's height the wall (or tower) stands on here */
            let line = footY + rigidDy;
            let clamped = false;
            let moved = 0;
            /** how much of its front's growth it has here (WallMeet.thin) */
            let front = 1;
            /** the wall's height here, × level 1's */
            let tallness = member.scale.y / (member.scale.x || 1);
            if (section) {
                // a joined end: the sections stop at the shared tile's centre, so the two
                // walls butt together there instead of overlapping (no flicker, no open end)
                for (const m of meets) {
                    const out = m.out ?? (alongZ ? Math.sign(m.z - originZ) : Math.sign(m.x - originX));
                    const past = alongZ ? (_v.z - m.z) * out : (_v.x - m.x) * out;
                    // a walkway at a corner: on to the other's edge (its last planks a little
                    // wider), or only up to it
                    if (walkway && m.corner !== undefined) {
                        const inward = Math.max(0, -past);
                        const to =
                            m.corner >= 0
                                ? Math.max(inward, m.corner)
                                : inward < WALK_STRETCH
                                  ? m.corner + (inward * (WALK_STRETCH - m.corner)) / WALK_STRETCH
                                  : inward;
                        if (to === -past) continue;
                        if (alongZ) _v.z = m.z - to * out;
                        else _v.x = m.x - to * out;
                        clamped = true;
                        continue;
                    }
                    if (walkway && m.walkStop !== undefined) {
                        if (-past >= m.walkStop) continue;
                        if (alongZ) _v.z = m.z - m.walkStop * out;
                        else _v.x = m.x - m.walkStop * out;
                        clamped = true;
                        continue;
                    }
                    if (past <= 0) continue;
                    if (alongZ) _v.z = m.z;
                    else _v.x = m.x;
                    clamped = true;
                }
                // …and each half stops at the wall's own middle
                if (half !== 0 && (alongZ ? _v.z - lineZ : _v.x - lineX) * half < 0) {
                    if (alongZ) _v.z = lineZ;
                    else _v.x = lineX;
                    clamped = true;
                }
                // the ground on the wall's centre line, level with this vertex
                dy = ly
                    ? lineAt(alongZ ? _v.z - lineZ : _v.x - lineX) - footY
                    : alongZ
                      ? worldHeightAt(lineX, _v.z) - footY
                      : worldHeightAt(_v.x, lineZ) - footY;
                line = footY + dy;
                // near a joined end: taller or lower toward the height the two walls meet at
                let k = 1;
                let kWall = 1;
                let thin = 0;
                for (const m of meets) {
                    // inward from the joined tile's centre; past it (where the two walls
                    // overlap) both stand at the meeting height, so they meet exactly there
                    const out = alongZ ? Math.sign(m.z - originZ) : Math.sign(m.x - originX);
                    const along = Math.max(0, alongZ ? (m.z - _v.z) * out : (m.x - _v.x) * out);
                    const level = m.corner !== undefined ? WALL_DRAPE.corner : 0;
                    const w = Math.max(0, 1 - Math.max(0, along - level) / WALL_DRAPE.blend);
                    // (a built wall's faces have no vertices in between: a straight slope)
                    k += ((walkway || under ? m.kWalk : m.k) - 1) * (ly ? w : w * w * (3 - 2 * w));
                    kWall += (m.k - 1) * w;
                    if (m.thin) thin = Math.max(thin, w);
                }
                tallness *= kWall;
                front = 1 - thin;
                if (k !== 1 && !low) dy += (yRef - footY) * (k - 1);
            }
            if (_v.y - footY < WALL_DRAPE.bottom) {
                let sink: number = ly ? WALL_DRAPE.deep : WALL_DRAPE.skirt;
                // (a gate's feet reach as deep as the ground falls away, its portcullis just down to it)
                if (gatePart) sink = Math.max(0, gateGround() - worldHeightAt(_v.x, _v.z)) + (gatePart === 'stone' ? 1 : 0);
                dy -= sink;
                grown -= sink;
            }
            if (rough) {
                const n = i / 3;
                // its merlon's own height, width, place and lean (merlons come last, in order)
                while (ly!.merlons && mi < ly!.merlons.length && n >= ly!.merlons[mi]!.to) mi++;
                const merlon = ly!.merlons?.[mi];
                const own = merlon && n >= merlon.from;
                let size = WALL_ROUGH.towerIn;
                /** its merlon stands beyond where the wall is cut off (a preview still being drawn): flat, unseen */
                let gone = false;
                if (own) {
                    _c.set(merlon.x, 0, merlon.z).applyMatrix4(_m);
                    for (const m of meets) if (m.out && (alongZ ? _c.z - m.z : _c.x - m.x) * m.out > 0) gone = true;
                }
                if (own && gone) dy -= Math.max(0, (by - anchor) * scaleY);
                else if (own) {
                    const rnd = (use: number) => placeRandom(_c.x, _c.z, use);
                    const up = Math.max(0, (by - anchor) * scaleY);
                    const high =
                        rnd(3) < WALL_ROUGH.broken
                            ? WALL_ROUGH.brokenHeight
                            : WALL_ROUGH.merlonLow + (WALL_ROUGH.merlonHigh - WALL_ROUGH.merlonLow) * rnd(4);
                    size = Math.min(1, high);
                    dy += up * (high - 1);
                    grown += up * (high - 1);
                    const wide = (rnd(5) * 2 - 1) * WALL_ROUGH.merlonWidth;
                    const shift = (rnd(6) * 2 - 1) * WALL_ROUGH.merlonShift;
                    if (alongZ) {
                        _v.z += (_v.z - _c.z) * wide + shift;
                        _c.z += shift;
                    } else {
                        _v.x += (_v.x - _c.x) * wide + shift;
                        _c.x += shift;
                    }
                    clamped = true;
                }
                // the top of a merlon or tower: each point (the same for all faces meeting there) its own way in
                if (y > rough.from && !gone && (own || !section)) {
                    const h = latticeHash(
                        Math.round(_c.x * 4) * 4099 + Math.round((base[i]! / rough.H) * 300),
                        Math.round((y / rough.H) * 300),
                        Math.round(_c.z * 4) * 4099 + Math.round((base[i + 2]! / rough.H) * 300),
                    );
                    const inward = (bits: number) => (WALL_ROUGH.inLow + (WALL_ROUGH.inHigh - WALL_ROUGH.inLow) * (bits / 1023)) * size;
                    const dx = _v.x - _c.x;
                    const dz = _v.z - _c.z;
                    const side = own ? ((alongZ ? dx : dz) * enemy > 0 ? WALL_ROUGH.outside : WALL_ROUGH.inside) : 1;
                    _v.x = _c.x + drawnIn(dx, inward(h & 1023) * (alongZ ? side : 1));
                    _v.z = _c.z + drawnIn(dz, inward((h >>> 10) & 1023) * (alongZ ? 1 : side));
                    dy += (((h >>> 20) & 1023) / 511.5 - 1) * WALL_ROUGH.upDown * size;
                    clamped = true;
                }
                if (section && ly!.thick) {
                    // thicker (WALL_THICK): out from the wall's middle line, the faces' other side stays
                    const t = wallGrown(tallness);
                    const d = (alongZ ? _v.x - lineX : _v.z - lineZ) * enemy;
                    const b = ly!.thick.half * unit;
                    let move: number;
                    if (ly!.thick.base) {
                        const built = ly!.thick.base * unit;
                        move = -(WALL_THICK.back + (WALL_THICK.backFull - WALL_THICK.back) * t - built) * Math.min(1, Math.max(0, (-d - b) / built));
                    } else move = WALL_THICK.front * t * front * Math.min(1, Math.max(0, (d + b) / (2 * b)));
                    if (alongZ) _v.x += move * enemy;
                    else _v.z += move * enemy;
                    moved = move;
                    clamped = true;
                }
                if (colAttr && colBase) {
                    // the weathering baked for the model's own place, swapped for this one's
                    const was = weatherAt((base[i]! + base[i + 2]!) / rough.H, y / rough.H, (y - rough.y0) / rough.H);
                    const wy = _v.y + dy;
                    const tall = rough.H * unit;
                    const above = Math.max(0, wy - worldHeightAt(_v.x, _v.z));
                    const now = weatherAt((_v.x + _v.z) / tall, wy / tall, above / tall);
                    colAttr.setXYZ(n, (colBase[i]! * now[0]) / was[0], (colBase[i + 1]! * now[1]) / was[1], (colBase[i + 2]! * now[2]) / was[2]);
                }
            }
            if (rough && uvAttr && uvBase) uvAttr.setX(i / 3, uvBase[(i / 3) * 2]! + stonesAt);
            // stone: the texture by the true height, less part of the ground's: its courses lean only a
            // little on a slope (and run on from wall to wall); other pieces keep their own, running on where they grew
            if (uvAttr && uvBase && ly!.vy[i / 3])
                uvAttr.setY(i / 3, rough ? vPerY * (_v.y + dy - WALL_DRAPE.courses * line) : uvBase[(i / 3) * 2 + 1]! + ly!.k * (by * R - y) + vPerY * grown);
            if (tops && !ly!.vy[i / 3]) tops.push({ n: i / 3, out: moved * (rough!.front[0] + rough!.front[1]), a: alongZ ? _v.z - lineZ : _v.x - lineX, y: _v.y + dy, wall: i / 3 < firstMerlon });
            pos.setY(i / 3, by + dy / scaleY);
            if (clamped) {
                _w.copy(_v).applyMatrix4(_mInv);
                pos.setX(i / 3, _w.x);
                pos.setZ(i / 3, _w.z);
            } else {
                pos.setX(i / 3, base[i]!);
                pos.setZ(i / 3, base[i + 2]!);
            }
        }
        if (tops) capstones(tops, uvAttr!, uvBase!, alongZ ? lineZ : lineX, vPerY);
        if (rough) flatNormals(mesh, pos);
        if (colAttr) colAttr.needsUpdate = true;
        pos.needsUpdate = true;
        if (uvAttr) uvAttr.needsUpdate = true;
        mesh.geometry.computeBoundingBox();
        mesh.geometry.computeBoundingSphere();
    });
}

/**
 * The mesh's untouched positions. The first drape gives the mesh its own
 * geometry (the template's is shared by every wall) and keeps the original.
 */
function drapeBase(mesh: Mesh): Float32Array {
    const kept = mesh.userData.drapeBase as Float32Array | undefined;
    if (kept) return kept;
    mesh.geometry = mesh.geometry.clone();
    const pos = mesh.geometry.getAttribute('position') as BufferAttribute;
    const base = new Float32Array(pos.count * 3);
    for (let i = 0; i < pos.count; i++) {
        base[i * 3] = pos.getX(i);
        base[i * 3 + 1] = pos.getY(i);
        base[i * 3 + 2] = pos.getZ(i);
    }
    // a quantized GLB stores i16 positions: the draped heights need floats
    mesh.geometry.setAttribute('position', new BufferAttribute(base.slice(), 3));
    mesh.userData.drapeBase = base;
    return base;
}

/** a point of a wall's top: its vertex, its place along the wall (from the middle), its height, whether on the wall itself (not a merlon) */
interface TopPoint {
    n: number;
    /** how far it was moved outward (WALL_THICK), along the model's depth */
    out: number;
    a: number;
    y: number;
    wall: boolean;
}

/**
 * The stones on a wall's top: the courses lie across the wall, and run along it by the top's real
 * length — on a steep slope they'd be stretched otherwise. `middle`: the wall's place along its
 * line (a line of level walls runs on), `perUnit`: texture height per world unit.
 */
function capstones(tops: readonly TopPoint[], uv: BufferAttribute, uvBase: Float32Array, middle: number, perUnit: number): void {
    // the top's height at its cuts
    const line = tops.filter((t) => t.wall).sort((p, q) => p.a - q.a);
    const cuts: { a: number; y: number; s: number }[] = [];
    for (const t of line) {
        const last = cuts[cuts.length - 1];
        if (!last) cuts.push({ a: t.a, y: t.y, s: 0 });
        else if (t.a - last.a > 0.05) cuts.push({ a: t.a, y: t.y, s: last.s + Math.hypot(t.a - last.a, t.y - last.y) });
    }
    if (cuts.length < 2) return;
    const lengthAt = (a: number) => {
        let i = 1;
        while (i < cuts.length - 1 && a > cuts[i]!.a) i++;
        const p = cuts[i - 1]!;
        const q = cuts[i]!;
        return p.s + ((q.s - p.s) * (a - p.a)) / (q.a - p.a);
    };
    const zero = lengthAt(0);
    for (const t of tops) uv.setXY(t.n, (uvBase[t.n * 2 + 1]! + t.out * perUnit) * 0.5, (middle + lengthAt(t.a) - zero) * perUnit);
}

/** each triangle's own normal from where its corners are now (built pieces: three vertices each) */
function flatNormals(mesh: Mesh, pos: BufferAttribute): void {
    const nrm = mesh.geometry.getAttribute('normal') as BufferAttribute;
    for (let i = 0; i + 2 < pos.count; i += 3) {
        _w.fromBufferAttribute(pos, i);
        _e1.fromBufferAttribute(pos, i + 1).sub(_w);
        _e2.fromBufferAttribute(pos, i + 2).sub(_w);
        _e1.cross(_e2);
        if (_e1.lengthSq() < 1e-16) continue;
        _e1.normalize();
        for (let j = 0; j < 3; j++) nrm.setXYZ(i + j, _e1.x, _e1.y, _e1.z);
    }
    nrm.needsUpdate = true;
}

/** the mesh's vertex colours as built (kept at its first drape, like its positions) */
function drapeColorBase(mesh: Mesh, col: BufferAttribute): Float32Array {
    const kept = mesh.userData.drapeColor as Float32Array | undefined;
    if (kept) return kept;
    const base = new Float32Array(col.count * 3);
    for (let i = 0; i < col.count; i++) {
        base[i * 3] = col.getX(i);
        base[i * 3 + 1] = col.getY(i);
        base[i * 3 + 2] = col.getZ(i);
    }
    mesh.userData.drapeColor = base;
    return base;
}

/** the mesh's texture coordinates as built (kept at its first drape, like its positions) */
function drapeUvBase(mesh: Mesh, uv: BufferAttribute): Float32Array {
    const kept = mesh.userData.drapeUv as Float32Array | undefined;
    if (kept) return kept;
    const base = new Float32Array(uv.count * 2);
    for (let i = 0; i < uv.count; i++) {
        base[i * 2] = uv.getX(i);
        base[i * 2 + 1] = uv.getY(i);
    }
    mesh.userData.drapeUv = base;
    return base;
}
