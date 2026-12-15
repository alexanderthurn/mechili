/**
 * Finds where acid, fire and frost hit a building and puts them there (buildingHazard.ts draws the
 * spots): a flamethrower's or a dragon's stream by a ray from its mouth, everything that falls or
 * lies on the ground by rays down onto the roofs. On the buildings' real meshes, render-only —
 * the sim knows nothing of it (so Math.random is fine).
 */
import { Box3, Mesh, MeshStandardMaterial, Raycaster, Vector3, type Intersection } from 'three';
import { BATCHED_LAYER } from './batchedLayer';
import { addBuildingSplat, clearBuildingSplats, updateBuildingSplats, type BuildingHazardKind } from './buildingHazard';
import type { BreathStream } from './dragonFx';
import type { Particles } from './effects';
import { insideAnyShield, type ShieldDisk } from './fire';
import type { FireFx } from './fireFx';
import { groundHeightAt } from './map';
import type { Actor, SimEvent } from './sim';

/** a pouring stream marks the building this often (s) */
const STREAM_EVERY = 0.08;
const SPLAT_MIN = 1.6;
const SPLAT_MAX = 4;
/** how often burning spots may throw up a flame, and acid ones a drop (s) */
const FLAME_EVERY = 0.13;
const DROP_EVERY = 0.5;
/** a burning spot's chance of a flame each time: about one a second, as thick as on the ground */
const FLAME_CHANCE = 0.15;
const COLOR: Record<BuildingHazardKind, number> = { acid: 0x8dff3a, fire: 0xff6a18, heat: 0xff6a18, frost: 0xe8f6ff };

interface Target {
    actor: Actor;
    meshes: Mesh[];
    box: Box3;
}

const ray = new Raycaster();
ray.layers.enable(BATCHED_LAYER);
const _from = new Vector3();
const _dir = new Vector3();
const _boxHit = new Vector3();
const _near = new Vector3();
const _box = new Box3();

export class BuildingHazardFx {
    /** this battle's buildings (they don't move in it) */
    private targets: Target[] | null = null;
    private streamAcc = 0;
    private flameAcc = 0;
    private dropAcc = 0;
    private acidDrips: { x: number; z: number; at: number; radius: number }[] = [];
    private readonly hits: Intersection[] = [];

    constructor(
        private readonly particles: Particles,
        private readonly fireFx: FireFx,
    ) {}

    clear(): void {
        this.targets = null;
        this.acidDrips.length = 0;
        this.streamAcc = this.flameAcc = this.dropAcc = 0;
        clearBuildingSplats();
    }

    /** what came down this frame: burning ground, frost, falling acid */
    spawnFromEvents(events: readonly SimEvent[], actors: readonly Actor[], shields: readonly ShieldDisk[]): void {
        for (const e of events) {
            if (e.kind === 'groundFire') this.area('fire', e.x, e.z, e.radius, actors, shields);
            else if (e.kind === 'groundFrost') this.area('frost', e.x, e.z, e.radius, actors, shields);
            else if (e.kind === 'hazardDrip' && e.hazard === 'acid') this.acidDrips.push({ x: e.x, z: e.z, at: e.at, radius: e.radius });
        }
    }

    update(dt: number, elapsed: number, streams: readonly BreathStream[], actors: readonly Actor[], shields: readonly ShieldDisk[]): void {
        if (this.acidDrips.length > 0) {
            this.acidDrips = this.acidDrips.filter((d) => {
                if (elapsed < d.at) return true;
                this.area('acid', d.x, d.z, d.radius, actors, shields);
                return false;
            });
        }
        this.streamAcc += dt;
        if (this.streamAcc >= STREAM_EVERY) {
            this.streamAcc %= STREAM_EVERY;
            for (const s of streams) this.stream(s, actors, shields);
        }

        const splats = updateBuildingSplats(dt);
        this.flameAcc += dt;
        this.dropAcc += dt;
        const flames = this.flameAcc >= FLAME_EVERY;
        const drops = this.dropAcc >= DROP_EVERY;
        if (flames) this.flameAcc %= FLAME_EVERY;
        if (drops) this.dropAcc %= DROP_EVERY;
        if (!flames && !drops) return;
        for (const s of splats) {
            if (s.live < 0.15) continue;
            const p = s.points[Math.floor(Math.random() * s.points.length)]!;
            if (s.kind === 'fire' && flames) {
                if (Math.random() > FLAME_CHANCE * s.live) continue;
                this.fireFx.wallFlame(p.x + p.nx * 0.15, p.y + p.ny * 0.1, p.z + p.nz * 0.15, p.nx, p.nz, s.live);
            } else if (s.kind === 'acid' && drops) {
                this.particles.burst(p.x + p.nx * 0.2, p.y, p.z + p.nz * 0.2, { count: 1, color: COLOR.acid, speed: 0.8, life: 0.6, up: 0.4, spread: 1 });
            }
        }
    }

    /** a stream from a mouth onto its landing spot: the first wall or roof in its way */
    private stream(s: BreathStream, actors: readonly Actor[], shields: readonly ShieldDisk[]): void {
        const jx = (Math.random() - Math.random()) * s.spread * 0.7;
        const jz = (Math.random() - Math.random()) * s.spread * 0.7;
        const lx = s.lx + jx;
        const lz = s.lz + jz;
        const radius = clampRadius(s.spread);
        _from.set(s.mx, s.my, s.mz);
        _dir.set(lx - s.mx, s.ly - s.my, lz - s.mz);
        const len = _dir.length();
        if (len < 1e-3) return;
        _dir.divideScalar(len);
        // on past the landing spot: that one may lie just in front of the wall
        if (this.cast(s.kind, _from, _dir, len + s.spread, radius, actors, shields)) return;
        // it came down before the wall: it splashes on along the ground against its foot
        const flat = Math.hypot(_dir.x, _dir.z);
        if (flat < 0.2) return;
        _from.set(lx, s.ly + 0.9, lz);
        _dir.set(_dir.x / flat, 0, _dir.z / flat);
        this.cast(s.kind, _from, _dir, s.spread + 1, radius, actors, shields);
    }

    /** a disc of it on the ground at (x, z): onto the roofs under it, else against a wall beside it */
    private area(kind: BuildingHazardKind, x: number, z: number, radius: number, actors: readonly Actor[], shields: readonly ShieldDisk[]): void {
        const r = clampRadius(radius);
        for (const t of this.buildings(actors)) {
            if (!t.actor.alive) continue;
            const b = t.box;
            const nx = Math.min(Math.max(x, b.min.x), b.max.x);
            const nz = Math.min(Math.max(z, b.min.z), b.max.z);
            const away = Math.hypot(nx - x, nz - z);
            if (away > radius) continue;
            let hit = false;
            const rays = Math.min(6, 1 + Math.floor((radius * radius) / 14));
            for (let i = 0; i < rays; i++) {
                const a = Math.random() * Math.PI * 2;
                const d = i === 0 ? 0 : radius * Math.sqrt(Math.random()) * 0.85;
                _from.set(x + Math.cos(a) * d, b.max.y + 1, z + Math.sin(a) * d);
                if (this.cast(kind, _from, _dir.set(0, -1, 0), b.max.y - b.min.y + 2, r, actors, shields, t)) hit = true;
            }
            if (hit || away < 1e-3) continue;
            _from.set(x, groundHeightAt(x, z) + 0.6, z);
            _dir.set((nx - x) / away, 0, (nz - z) / away);
            this.cast(kind, _from, _dir, radius + 1, r, actors, shields, t);
        }
    }

    /** the first building surface along a ray gets a spot (`only`: just that building) */
    private cast(
        kind: BuildingHazardKind,
        from: Vector3,
        dir: Vector3,
        far: number,
        radius: number,
        actors: readonly Actor[],
        shields: readonly ShieldDisk[],
        only?: Target,
    ): boolean {
        ray.set(from, dir);
        ray.near = 0;
        ray.far = far;
        this.hits.length = 0;
        for (const t of only ? [only] : this.buildings(actors)) {
            if (!t.actor.alive) continue;
            const at = ray.ray.intersectBox(t.box, _boxHit);
            if (!at || (!t.box.containsPoint(from) && at.distanceTo(from) > far)) continue;
            for (const m of t.meshes) if (m.visible) ray.intersectObject(m, false, this.hits);
        }
        let best: Intersection | null = null;
        for (const h of this.hits) if (!best || h.distance < best.distance) best = h;
        if (!best) return false;
        const p = best.point;
        // under the ground (a wall's foundation), or sheltered by a ward
        if (p.y < groundHeightAt(p.x, p.z) - 0.2) return false;
        if (shields.length > 0 && insideAnyShield(p.x, p.z, shields)) return false;
        // the way out from the surface
        if (best.face) _near.copy(best.face.normal).transformDirection(best.object.matrixWorld);
        else _near.copy(dir).negate();
        if (_near.dot(dir) > 0) _near.negate();
        addBuildingSplat(kind, p.x, p.y, p.z, _near.x, _near.y, _near.z, radius);
        if (kind === 'acid' || kind === 'frost') {
            this.particles.burst(p.x + _near.x * 0.3, p.y + _near.y * 0.3, p.z + _near.z * 0.3, {
                count: 2, color: COLOR[kind], speed: 3, life: 0.5, up: 1.2, dir: { x: _near.x, y: _near.y, z: _near.z }, spread: 0.8,
            });
        }
        return true;
    }

    /** the buildings with the meshes that can show a spot (not their ward domes, plates and bars) */
    private buildings(actors: readonly Actor[]): Target[] {
        if (this.targets) return this.targets;
        this.targets = [];
        for (const actor of actors) {
            if (!actor.unit.type.structure || !actor.mesh) continue;
            const meshes: Mesh[] = [];
            const box = new Box3();
            actor.mesh.updateWorldMatrix(true, true);
            actor.mesh.traverse((o) => {
                const m = o as Mesh;
                if (!m.isMesh) return;
                const mat = Array.isArray(m.material) ? m.material[0] : m.material;
                if (!(mat instanceof MeshStandardMaterial)) return;
                const d = mat.userData;
                if (!d.wantsBuildingSnow && !d.wallStone && !d.wallWood) return;
                m.geometry.boundingBox ?? m.geometry.computeBoundingBox();
                box.union(_box.copy(m.geometry.boundingBox!).applyMatrix4(m.matrixWorld));
                meshes.push(m);
            });
            if (meshes.length > 0) this.targets.push({ actor, meshes, box: box.expandByScalar(0.1) });
        }
        return this.targets;
    }
}

function clampRadius(r: number): number {
    return Math.min(SPLAT_MAX, Math.max(SPLAT_MIN, r));
}
