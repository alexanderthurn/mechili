import { BufferAttribute, Box3, Mesh, Vector3, type Group, type MeshStandardMaterial } from 'three';
import { attachBuildingSnow } from './buildingSnow';
import { FaceBuilder, WALL_CUTS, WOOD_BOARDS, stoneWeather, wallFaceAt, wallStoneMaterial, wallWoodMaterial, type LevelY, type WallProfile } from './wallBuild';

/**
 * Experiment: a walkway behind a wall, for archers to stand on and shoot over
 * the top. For now the wall's own section, made deeper and lower and set
 * against its back (the side away from the enemy). Render-only; the drape
 * lays it over the ground like the sections (its name starts with "center").
 * Tweak live:
 * - height: × the section's height (its top is the walk, below the crown)
 * - depth: × the section's depth
 */
export const WALL_WALK = {
    height: 0.6,
    depth: 2,
    /** × the touching distance: below 1 tucks the walkway a little into the wall (no gap shows) */
    flush: 0.9,
    /**
     * how much of the crown's rise per level the walkway follows: 1 = it keeps
     * the same gap below the crown, 0 = it stays at its level-1 height
     * (keep in step with the wall's `posts.rise`)
     */
    rise: 1,
} as const;

const SECTION_PREFIX = 'center';
const WALK_PREFIX = 'centerWalk';
/** the stone under a built wall's walkway (a section to the drape, which also makes it thicker: WALL_THICK) */
const BASE_PREFIX = 'centerBase';
/** the towers whose low, deep copies close the walkway's open ends */
const END_TOWERS = ['left', 'right'] as const;
/** the end caps: "<tower>Walk", hidden with their tower at a straight join (wallJoins) */
export const WALK_END_SUFFIX = 'Walk';

const _a = new Vector3();
const _b = new Vector3();
const _box = new Box3();

/**
 * Add (or remove) the walkway pieces in one wall member. `backX/Z` is the
 * world direction away from the enemy.
 */
export function setWallWalkMeshes(member: Group, on: boolean, backX: number, backZ: number): void {
    const existing: Mesh[] = [];
    const sections: Mesh[] = [];
    const towers: Mesh[] = [];
    member.traverse((o) => {
        const mesh = o as Mesh;
        if (!mesh.isMesh) return;
        if (mesh.name.startsWith(WALK_PREFIX) || mesh.name.startsWith(BASE_PREFIX) || mesh.name.endsWith(WALK_END_SUFFIX)) existing.push(mesh);
        // (not the battlements: they are a section to the drape, but no walkway is made of them)
        else if (mesh.name.startsWith(SECTION_PREFIX) && !mesh.name.endsWith('Battlements')) sections.push(mesh);
        else if ((END_TOWERS as readonly string[]).includes(mesh.name)) towers.push(mesh);
    });
    if (!on) {
        for (const w of existing) {
            w.removeFromParent();
            w.geometry.dispose();
        }
        return;
    }
    if (existing.length > 0) return;
    member.updateMatrixWorld(true);
    /** where the walkway runs (its middle, depth axis) and how deep it is, for the end caps */
    let walkZ: number | null = null;
    let walkHalf = 0;
    // a built wall (wallBuild.ts): a wooden walkway, no stone copies and no end caps
    if (sections.some((s) => s.userData.wallProfile)) {
        sections.forEach((section, i) => {
            const profile = section.userData.wallProfile as WallProfile | undefined;
            const parent = section.parent;
            if (!profile || !parent) return;
            // which way the section's depth (its parent's z, or x for a wall built along z) points, against "back"
            const dir = profile.alongX ? new Vector3(0, 0, 1) : new Vector3(1, 0, 0);
            parent.localToWorld(_a.set(0, 0, 0));
            parent.localToWorld(_b.copy(dir));
            const sign = (_b.x - _a.x) * backX + (_b.z - _a.z) * backZ >= 0 ? 1 : -1;
            const walk = woodWalk(profile, sign);
            walk.name = `${WALK_PREFIX}${i}`;
            walk.userData.walkFit = { sy: 1, bottom: profile.y0, minY: profile.y0 };
            fitHeight(walk, 1);
            walk.userData.levelY.sy1 = walk.scale.y;
            parent.add(walk);
            const base = stoneBase(profile, sign, section.userData.levelY as LevelY);
            if (!base) return;
            base.name = `${BASE_PREFIX}${i}`;
            base.userData.walkFit = { sy: 1, bottom: profile.y0, minY: profile.y0 };
            fitHeight(base, 1);
            parent.add(base);
        });
        return;
    }
    sections.forEach((section, i) => {
        const parent = section.parent;
        if (!parent) return;
        const geometry = undrapedGeometry(section);
        const walk = new Mesh(geometry, section.material);
        walk.name = `${WALK_PREFIX}${i}`;
        walk.castShadow = section.castShadow;
        walk.receiveShadow = section.receiveShadow;
        walk.position.copy(section.position);
        walk.quaternion.copy(section.quaternion);
        walk.scale.copy(section.scale);
        geometry.computeBoundingBox();
        _box.copy(geometry.boundingBox!);
        // lower, keeping its foot where the section's is
        const sy = section.scale.y;
        const bottom = section.position.y + _box.min.y * sy;
        walk.userData.walkFit = { sy, bottom, minY: _box.min.y };
        fitHeight(walk, 1);
        // deeper, and set back flush against the wall's far-from-enemy face —
        // measured on the flat face (the typical vertex depth), not the coping
        // stones that stick out at the top
        const halfDepth = faceDepth(geometry) * Math.abs(section.scale.z);
        walk.scale.z = section.scale.z * WALL_WALK.depth;
        // which way the parent's +z points in the world, against "back"
        parent.localToWorld(_a.copy(section.position));
        parent.localToWorld(_b.copy(section.position).add(new Vector3(0, 0, 1)));
        const sign = (_b.x - _a.x) * backX + (_b.z - _a.z) * backZ >= 0 ? 1 : -1;
        walk.position.z += sign * halfDepth * (1 + WALL_WALK.depth) * WALL_WALK.flush;
        parent.add(walk);
        walkZ ??= walk.position.z;
        walkHalf = Math.max(walkHalf, halfDepth * WALL_WALK.depth);
    });
    if (walkZ === null) return;
    // close its ends: each tower again, as low as the walkway and as deep
    for (const tower of towers) {
        const parent = tower.parent;
        if (!parent) continue;
        const geometry = undrapedGeometry(tower);
        const cap = new Mesh(geometry, tower.material);
        cap.name = `${tower.name}${WALK_END_SUFFIX}`;
        cap.castShadow = tower.castShadow;
        cap.receiveShadow = tower.receiveShadow;
        cap.position.copy(tower.position);
        cap.quaternion.copy(tower.quaternion);
        cap.scale.copy(tower.scale);
        geometry.computeBoundingBox();
        _box.copy(geometry.boundingBox!);
        const sy = tower.scale.y;
        const bottom = tower.position.y + _box.min.y * sy;
        cap.userData.walkFit = { sy, bottom, minY: _box.min.y };
        fitHeight(cap, 1);
        const towerHalf = ((_box.max.z - _box.min.z) / 2) * Math.abs(tower.scale.z) || 1e-3;
        // a touch deeper than the walkway, so no edge of it peeks out
        cap.scale.z = tower.scale.z * ((walkHalf * 1.08) / towerHalf);
        cap.position.z = walkZ - ((_box.min.z + _box.max.z) / 2) * cap.scale.z;
        parent.add(cap);
    }
}

/**
 * The walkway's height for a wall `levelScale` × its level-1 height: it rises
 * with the crown (`rise` of the crown's rise), so an archer on it still sees
 * over a taller wall — its share of the wall's height grows.
 */
export function setWallWalkLevel(member: Group, levelScale: number): void {
    member.traverse((o) => {
        if (o.userData.walkFit) fitHeight(o as Mesh, levelScale);
    });
}

/**
 * The walkway's top for a wall `levelScale` × its level-1 height, as a
 * multiple of the level-1 crown — what two joined walkways meet at the middle of.
 */
export function walkTopScale(levelScale: number): number {
    return WALL_WALK.height + WALL_WALK.rise * (levelScale - 1);
}

/** the walkway's share of the wall's height at this level (see setWallWalkLevel) */
function walkShare(levelScale: number): number {
    const s = Math.max(1e-3, levelScale);
    return walkTopScale(s) / s;
}

function fitHeight(mesh: Mesh, levelScale: number): void {
    const fit = mesh.userData.walkFit as { sy: number; bottom: number; minY: number };
    mesh.scale.y = fit.sy * walkShare(levelScale);
    // its foot stays where the wall's is
    mesh.position.y = fit.bottom - fit.minY * mesh.scale.y;
}

/** the section's flat face: the median distance of its vertices from its middle (depth) */
function faceDepth(geometry: Mesh['geometry']): number {
    const pos = geometry.getAttribute('position');
    const d: number[] = [];
    for (let i = 0; i < pos.count; i++) d.push(Math.abs(pos.getZ(i)));
    d.sort((x, y) => x - y);
    return d[Math.floor(d.length / 2)] ?? 0;
}

/** a copy of the section's geometry as authored (before the drape bent it) */
function undrapedGeometry(section: Mesh) {
    const geometry = section.geometry.clone();
    const base = section.userData.drapeBase as Float32Array | undefined;
    if (base) geometry.setAttribute('position', new BufferAttribute(base.slice(), 3));
    return geometry;
}

let woodMaterial: MeshStandardMaterial | null = null;

/**
 * The wooden walkway behind a built wall (on its `sign` side of the depth axis):
 * planks against the wall's back, nothing under them.
 * Built in the section's space as tall as the whole wall: fitHeight scales it down to the
 * walkway's height (like the stone copies), and on a taller wall the planks keep their
 * size at the deck's top (wallDrape: levelY).
 */
function woodWalk(p: WallProfile, sign: number): Mesh {
    const hgt = p.hgt;
    const share = walkShare(1);
    // a final height (level 1) as the geometry's (fitHeight scales it by `share` about the foot)
    const G = (y: number) => p.y0 + (y - p.y0) / share;
    const yTop = p.y0 + share * (p.y1 - p.y0);
    const t = p.walk.deck * hgt;
    const yDeck = yTop - t;
    const k = 1 / (p.walk.tile * hgt);
    // the deck: from a hair inside the wall's back face out to its outer edge
    const dIn = wallFaceAt(p, yTop, sign) - sign * hgt * 0.01;
    const dOut = wallFaceAt(p, yTop, sign) + sign * p.walk.depth * hgt;
    const P = (l: number, y: number, d: number): [number, number, number] => (p.alongX ? [l, G(y), d] : [d, G(y), l]);
    const dirL = p.alongX ? new Vector3(1, 0, 0) : new Vector3(0, 0, 1);
    const up = new Vector3(0, 1, 0);
    const down = new Vector3(0, -1, 0);
    const f = new FaceBuilder();
    let seed = 7;
    const rnd = () => {
        seed = (seed * 9301 + 49297) % 233280;
        return seed / 233280;
    };
    /** a box from (la, ya, da) to (lb, yb, db) (final heights) */
    const box = (la: number, lb: number, ya: number, yb: number, da: number, db: number, uOff: number) => {
        const [d0, d1] = da < db ? [da, db] : [db, da];
        // one board of the texture for all of it (no seam down its middle), from its own spot
        // along the grain, in its own shade
        const board = Math.min(WOOD_BOARDS.length - 2, Math.floor(rnd() * (WOOD_BOARDS.length - 1)));
        const across = (x: number) => WOOD_BOARDS[board]! + (WOOD_BOARDS[board + 1]! - WOOD_BOARDS[board]!) * (0.06 + 0.88 * x);
        const shade = 0.7 + 0.32 * rnd();
        f.color = [shade, shade * 0.97, shade * 0.93];
        /** a face c0 c1 c2 c3: the grain along its longer side */
        const face = (c: [number, number, number][], o: Vector3) => {
            const e1 = Math.hypot(c[1]![0] - c[0]![0], c[1]![1] - c[0]![1], c[1]![2] - c[0]![2]);
            const e2 = Math.hypot(c[3]![0] - c[0]![0], c[3]![1] - c[0]![1], c[3]![2] - c[0]![2]);
            const at = (sx: number, ry: number): [number, number] =>
                e1 >= e2 ? [across(ry), uOff + sx * e1 * k] : [across(sx), uOff + ry * e2 * k];
            f.quad(c as [[number, number, number], [number, number, number], [number, number, number], [number, number, number]], [at(0, 0), at(1, 0), at(1, 1), at(0, 1)], 0, o);
        };
        face([P(la, yb, d0), P(lb, yb, d0), P(lb, yb, d1), P(la, yb, d1)], up);
        face([P(la, ya, d0), P(lb, ya, d0), P(lb, ya, d1), P(la, ya, d1)], down);
        for (const [d, o] of [
            [d1, 1],
            [d0, -1],
        ] as const) {
            const n = (p.alongX ? new Vector3(0, 0, 1) : new Vector3(1, 0, 0)).multiplyScalar(o);
            face([P(la, ya, d), P(lb, ya, d), P(lb, yb, d), P(la, yb, d)], n);
        }
        for (const [l, o] of [
            [lb, 1],
            [la, -1],
        ] as const) {
            face([P(l, ya, d0), P(l, ya, d1), P(l, yb, d1), P(l, yb, d0)], dirL.clone().multiplyScalar(o));
        }
    };
    // planks across the deck, each its own board: a hair apart, a hair uneven, its own grain
    const plank = hgt * 0.11;
    const count = Math.max(1, Math.round((p.l1 - p.l0) / plank));
    const pw = (p.l1 - p.l0) / count;
    for (let i = 0; i < count; i++) {
        const la = p.l0 + i * pw + pw * 0.04;
        const lb = p.l0 + (i + 1) * pw - pw * 0.04;
        const lift = (rnd() - 0.5) * t * 0.3;
        const reach = (rnd() - 0.5) * hgt * 0.03;
        box(la, lb, yDeck, yTop + lift, dIn, dOut + sign * reach, rnd() * 4);
    }
    if (!woodMaterial) {
        woodMaterial = wallWoodMaterial();
        // (added after the model was cloned, so it gets the buildings' snow here)
        attachBuildingSnow(woodMaterial);
    }
    // (the geometry's own heights: G of the final ones)
    const mesh = f.mesh('walk', woodMaterial, { sy1: share, k, keep: { from: G(yDeck - t), anchor: G(yTop) } })!;
    return mesh;
}

let baseMaterial: MeshStandardMaterial | null = null;

/** how far the stone under the walkway stands out as built, × the wall's height (the drape sets the real one: WALL_THICK) */
const BASE_OUT = 0.05;

/**
 * The stone under the walkway, against the wall's back: on the same sloped foot as its front, up to
 * the planks. Its foot and top keep their size and place (LevelY: offsets in real size, as `sy1` is
 * 1 and fitHeight's scaling counts as the level's); only the stretch between them grows.
 */
function stoneBase(p: WallProfile, sign: number, wall: LevelY): Mesh | null {
    if (!wall.rough) return null;
    // (in the geometry's heights the walkway's top is the wall's: fitHeight scales it down)
    const yTop = p.y1;
    const t = p.walk.deck * p.hgt;
    // just under the planks (they are a hair uneven)
    const top = yTop - t * 1.1;
    const yF = p.y0 + p.foot.height;
    const face = wallFaceAt(p, p.y0, sign);
    const dIn = face - sign * p.hgt * 0.01;
    const dOut = face + sign * p.hgt * BASE_OUT;
    const toe = dOut + sign * p.foot.out;
    const k = wall.k;
    const P = (l: number, y: number, d: number): [number, number, number] => (p.alongX ? [l, y, d] : [d, y, l]);
    const dirL = p.alongX ? new Vector3(1, 0, 0) : new Vector3(0, 0, 1);
    const dirD = (p.alongX ? new Vector3(0, 0, 1) : new Vector3(1, 0, 0)).multiplyScalar(sign);
    const f = new FaceBuilder();
    f.weather = stoneWeather(wall.rough.y0, wall.rough.H);
    const up = new Vector3(0, 1, 0);
    for (let i = 0; i < WALL_CUTS; i++) {
        const la = p.l0 + ((p.l1 - p.l0) * i) / WALL_CUTS;
        const lb = p.l0 + ((p.l1 - p.l0) * (i + 1)) / WALL_CUTS;
        for (const [ya, da, yb, db] of [[p.y0, toe, yF, dOut], [yF, dOut, top, dOut]] as const) {
            f.quad([P(la, ya, da), P(lb, ya, da), P(lb, yb, db), P(la, yb, db)], [[la * k * 0.5, ya * k], [lb * k * 0.5, ya * k], [lb * k * 0.5, yb * k], [la * k * 0.5, yb * k]], 1, dirD);
        }
        f.quad([P(la, top, dIn), P(lb, top, dIn), P(lb, top, dOut), P(la, top, dOut)], [[la * k * 0.5, dIn * k], [lb * k * 0.5, dIn * k], [lb * k * 0.5, dOut * k], [la * k * 0.5, dOut * k]], 0, up);
    }
    for (const [l, s] of [[p.l0, -1], [p.l1, 1]] as const) {
        for (const q of [[[p.y0, dIn], [p.y0, toe], [yF, dOut], [yF, dIn]], [[yF, dIn], [yF, dOut], [top, dOut], [top, dIn]]] as const) {
            f.quad(
                q.map(([y, d]) => P(l, y, d)) as [[number, number, number], [number, number, number], [number, number, number], [number, number, number]],
                q.map(([y, d]) => [d * k * 0.5, y * k]) as [[number, number], [number, number], [number, number], [number, number]],
                1,
                dirL.clone().multiplyScalar(s),
            );
        }
    }
    if (!baseMaterial) {
        baseMaterial = wallStoneMaterial();
        attachBuildingSnow(baseMaterial);
    }
    return f.mesh('base', baseMaterial, {
        sy1: 1,
        k,
        keep: { from: top - 1e-5, anchor: yTop },
        rough: { ...wall.rough, from: 1e6 },
        foot: { to: yF + 1e-5, anchor: p.y0 },
        thick: { half: p.footHalf, base: p.hgt * BASE_OUT },
    });
}
