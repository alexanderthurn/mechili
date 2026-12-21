import { BufferAttribute, BufferGeometry, Mesh, MeshBasicMaterial, type Scene } from 'three';
import { worldHeightAt } from './map';

/**
 * Where the selected ranged unit can actually hit: the ground it covers is
 * tinted, one shape with a smooth border; what a hill, a building or a wall
 * hides from it stays clear. Each cell is asked of the sim's own shot test (BattleSim.shotCovers),
 * so it never promises a shot the battle won't fire. Render-only, rebuilt
 * only when the unit, its spot or the board's buildings change. Tweak live:
 * - cell: world units per grid step (smaller = finer and slower to work out)
 * - refine: see below
 * - lift: world units above the ground
 * - opacity: how strong the tint is
 */
export const FIRE_COVERAGE = {
    cell: 1.25,
    /** halvings of a border edge to place the outline (each one more probe per border edge) */
    refine: 4,
    lift: 0.06,
    opacity: 0.22,
} as const;

/**
 * how long a frame may spend working out a coverage shape (ms): the rest waits for the next frame —
 * more while the game runs fast ({@link FIRE_COVERAGE_FAST_FPS} and up)
 */
const FIRE_COVERAGE_FRAME_MS = 10;
const FIRE_COVERAGE_FAST_FRAME_MS = 20;
const FIRE_COVERAGE_FAST_FPS = 50;

export class FireCoverage {
    private readonly mesh: Mesh;
    private key = '';
    /** whether the last work-out had anything to show */
    private shown = false;

    constructor(scene: Scene) {
        this.mesh = new Mesh(
            new BufferGeometry(),
            new MeshBasicMaterial({
                transparent: true,
                opacity: FIRE_COVERAGE.opacity,
                depthWrite: false,
                polygonOffset: true,
                polygonOffsetFactor: -2,
                polygonOffsetUnits: -2,
            }),
        );
        this.mesh.renderOrder = 4;
        this.mesh.frustumCulled = false;
        this.mesh.visible = false;
        scene.add(this.mesh);
    }

    hide(): void {
        this.mesh.visible = false;
        this.key = '';
        this.shooter = '';
        this.job = null;
    }

    /** when the cells were last worked out (performance.now), and for which shooter */
    private builtAt = -Infinity;
    private shooter = '';
    /** the shape being worked out, a slice per frame; the one on screen stays up till it's done */
    private job: { key: string; steps: Generator<void, number[] | null> } | null = null;
    /** the frame rate, smoothed from the time between calls to show (once a frame) */
    private lastShowAt = -Infinity;
    private frameMs = 1000 / 60;

    /**
     * Show the coverage for `key` (who, where, what stands on the board). Only
     * when the key changes is `area` asked for the centre, the radius and the
     * per-cell test, and the cells worked out again — a few milliseconds a frame
     * ({@link FIRE_COVERAGE_FRAME_MS}, or {@link FIRE_COVERAGE_FAST_FRAME_MS}), so a big shape never stalls a frame; the
     * last shape stays up meanwhile (or none, for another shooter). With `follow`
     * (a shooter walking in battle) the same shooter is worked out no more often
     * than `everyMs`, and a work-out under way is finished before the next. Without `mayWork`
     * nothing is worked out this frame. Whether it is still working (or waiting to).
     */
    show(
        key: string,
        color: number,
        area: () => { x: number; z: number; radius: number; covers: (x: number, z: number) => boolean } | null,
        follow?: { shooter: string; everyMs: number },
        mayWork = true,
    ): boolean {
        (this.mesh.material as MeshBasicMaterial).color.setHex(color);
        const now = performance.now();
        const gap = now - this.lastShowAt;
        this.lastShowAt = now;
        // (a long gap — nothing selected for a while — says nothing about the frame rate)
        if (gap > 0 && gap < 250) this.frameMs += (gap - this.frameMs) * 0.1;
        const shooter = follow?.shooter ?? key.split(':').slice(0, 2).join(':');
        const sameShooter = shooter === this.shooter;
        // another coverage works first (a group's, one after the next): the shape on screen stays
        // up for the same shooter, none for another
        if (!mayWork) {
            this.mesh.visible = this.shown && sameShooter && (key === this.key || follow !== undefined);
            return key !== this.key;
        }
        const wait = follow !== undefined && sameShooter && now - this.builtAt < follow.everyMs;
        const keep = this.job !== null && follow !== undefined && sameShooter;
        // back where the shape on screen was made: what was being worked out is no longer wanted
        if (key === this.key && follow === undefined) this.job = null;
        if (key !== this.key && !wait && !keep && this.job?.key !== key) {
            // another shooter's shape is no use while this one is worked out
            if (!sameShooter) this.shown = false;
            this.shooter = shooter;
            this.builtAt = now;
            const got = area();
            this.job = got ? { key, steps: FireCoverage.build(got) } : null;
            if (!got) {
                this.key = key;
                this.shown = false;
            }
        }
        if (this.job) {
            const fast = 1000 / this.frameMs > FIRE_COVERAGE_FAST_FPS;
            const until = now + (fast ? FIRE_COVERAGE_FAST_FRAME_MS : FIRE_COVERAGE_FRAME_MS);
            for (;;) {
                const r = this.job.steps.next();
                if (r.done) {
                    this.key = this.job.key;
                    this.job = null;
                    this.shown = r.value !== null;
                    if (r.value) {
                        const geometry = new BufferGeometry();
                        geometry.setAttribute('position', new BufferAttribute(new Float32Array(r.value), 3));
                        this.mesh.geometry.dispose();
                        this.mesh.geometry = geometry;
                    }
                    break;
                }
                if (performance.now() >= until) break;
            }
        }
        // (the shape on screen is this.key's: a moved shooter's old one stays hidden till the new is
        // done — only one followed in battle keeps its last one up meanwhile)
        this.mesh.visible = this.shown && (key === this.key || follow !== undefined);
        return this.job !== null;
    }

    /** the shape's triangles, yielding every few probes so the caller can stop for the frame */
    private static *build(got: {
        x: number;
        z: number;
        radius: number;
        covers: (x: number, z: number) => boolean;
    }): Generator<void, number[] | null> {
        const { x, z, radius, covers } = got;
        const PER_SLICE = 48;
        let probes = 0;
        // marching squares: the coverage is asked at the grid's corners; each cell
        // is filled with the part of it that's inside, its outline cut where the
        // edge between an inside and an outside corner crosses over — found by
        // halving that edge a few times — so the shape follows the real border
        // (the round range limit, a wall's shadow) instead of stair-stepping
        const c = FIRE_COVERAGE.cell;
        const n = Math.ceil(radius / c) + 1;
        const size = 2 * n + 1;
        const inside = new Uint8Array(size * size);
        const at = (i: number, j: number) => inside[(i + n) * size + (j + n)] === 1;
        for (let i = -n; i <= n; i++) {
            for (let j = -n; j <= n; j++) {
                if ((i * i + j * j) * c * c > radius * radius) continue;
                if (covers(x + i * c, z + j * c)) inside[(i + n) * size + (j + n)] = 1;
                if (++probes % PER_SLICE === 0) yield;
            }
        }
        // where the border crosses the edge from corner (i0, j0) to (i1, j1), one inside
        const crossings = new Map<number, [number, number]>();
        const cross = (i0: number, j0: number, i1: number, j1: number): [number, number] => {
            const key = (Math.min(i0, i1) + n) * size * 2 + (Math.min(j0, j1) + n) * 2 + (i0 === i1 ? 1 : 0);
            const known = crossings.get(key);
            if (known) return known;
            // in → out along the edge
            let ax = x + i0 * c;
            let az = z + j0 * c;
            let bx = x + i1 * c;
            let bz = z + j1 * c;
            if (!at(i0, j0)) [ax, az, bx, bz] = [bx, bz, ax, az];
            for (let k = 0; k < FIRE_COVERAGE.refine; k++) {
                const mx = (ax + bx) / 2;
                const mz = (az + bz) / 2;
                if (covers(mx, mz)) [ax, az] = [mx, mz];
                else [bx, bz] = [mx, mz];
            }
            probes += FIRE_COVERAGE.refine;
            const p: [number, number] = [(ax + bx) / 2, (az + bz) / 2];
            crossings.set(key, p);
            return p;
        };
        const verts: number[] = [];
        const lift = (px: number, pz: number) => worldHeightAt(px, pz) + FIRE_COVERAGE.lift;
        const poly: [number, number][] = [];
        let any = false;
        for (let i = -n; i < n; i++) {
            for (let j = -n; j < n; j++) {
                // corners round the cell: (i,j) (i+1,j) (i+1,j+1) (i,j+1)
                const ring: [number, number][] = [
                    [i, j],
                    [i + 1, j],
                    [i + 1, j + 1],
                    [i, j + 1],
                ];
                let hit = false;
                for (const [ci, cj] of ring) if (at(ci, cj)) hit = true;
                if (!hit) continue;
                any = true;
                poly.length = 0;
                for (let k = 0; k < 4; k++) {
                    const [ci, cj] = ring[k]!;
                    const [ni, nj] = ring[(k + 1) % 4]!;
                    const here = at(ci, cj);
                    if (here) poly.push([x + ci * c, z + cj * c]);
                    if (here !== at(ni, nj)) poly.push(cross(ci, cj, ni, nj));
                }
                // a fan from the first point (the cell pieces are convex)
                for (let k = 1; k + 1 < poly.length; k++) {
                    const a = poly[0]!;
                    const b = poly[k]!;
                    const d = poly[k + 1]!;
                    // counter-clockwise seen from above (+y up): a, d, b
                    verts.push(a[0], lift(a[0], a[1]), a[1], d[0], lift(d[0], d[1]), d[1], b[0], lift(b[0], b[1]), b[1]);
                }
                if (probes >= PER_SLICE) {
                    probes = 0;
                    yield;
                }
            }
        }
        return any ? verts : [];
    }
}
