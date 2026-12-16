/**
 * Finds where acid, fire and frost hit a building and puts them there (buildingHazard.ts draws the
 * spots): a flamethrower's or a dragon's stream by a ray from its mouth, everything that falls or
 * lies on the ground by rays down onto the roofs. Blasts and flames also leave holes (buildingDamage.ts). On the buildings' real meshes, render-only —
 * the sim knows nothing of it (so Math.random is fine).
 */
import { Box3, Mesh, MeshStandardMaterial, Raycaster, Vector3, type Intersection } from 'three';
import { BATCHED_LAYER } from './batchedLayer';
import { buildingColorsOf } from './buildingColors';
import { addBuildingSplat, clearBuildingSplats, updateBuildingSplats, type BuildingHazardKind } from './buildingHazard';
import type { BreathStream } from './dragonFx';
import { addBuildingHole, BREAKABLE_MODELS, clearBuildingHoles, holesFallen, holeSlots, MAX_R, meltMerlons, THIN_MODELS, updateBuildingHoles } from './buildingDamage';
import type { Particles, StoneChipRenderer } from './effects';
import { insideAnyShield, type ShieldDisk } from './fire';
import type { FireFx } from './fireFx';
import { groundHeightAt } from './map';
import type { Actor, SimEvent } from './sim';
import { strongholdArcherSlotWorld } from './units';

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
    /** takes holes */
    breakable: boolean;
    /** where its archers stand: holes in the walls stay below (Infinity: nobody up there) */
    floorY: number;
    /** and how far from the middle: what rises inside that ring is the keep's tower, which breaks like any wall */
    ring: number;
    /** its holes grow no larger: small buildings take smaller ones */
    maxR: number;
    /** canvas and poles */
    thin: boolean;
    /** it is razed and its holes know */
    fallen: boolean;
}

/** holes: a held flame melts this much per hit (every STREAM_EVERY), one with a fire rune more; burning ground this much at once */
const MELT_HEAT = 1.1;
const MELT_FIRE = 1.3;
const MELT_GROUND = 1.3;
/** a flame on the wall this close under the fighting floor licks up over its edge */
const EDGE = 2.5;
/** the merlons archers stand behind lose no more than a bite to a blow */
const MERLON_R = 1.1;
/** a nearly destroyed building breaks this much more than a whole one */
const HOLE_WEAK = 0.7;
/** the biggest blast near a wall reaches it from at most this share of its radius away */
const BLAST_REACH = 0.6;
/** a hole's largest radius as a share of its building's narrower side */
const HOLE_SHARE = 0.2;

const ray = new Raycaster();
ray.layers.enable(BATCHED_LAYER);
const _from = new Vector3();
const _dir = new Vector3();
const _boxHit = new Vector3();
const _near = new Vector3();
const _hit = new Vector3();
const _box = new Box3();

export class BuildingHazardFx {
    /** this battle's buildings (they don't move in it) */
    private targets: Target[] | null = null;
    private streamAcc = 0;
    private flameAcc = 0;
    private dropAcc = 0;
    private acidDrips: { x: number; z: number; at: number; radius: number }[] = [];
    private readonly hits: Intersection[] = [];
    private hitTarget: Target | null = null;
    private hitWood = false;

    constructor(
        private readonly particles: Particles,
        private readonly fireFx: FireFx,
        private readonly stoneChips: StoneChipRenderer,
    ) {}

    clear(): void {
        this.targets = null;
        this.acidDrips.length = 0;
        this.streamAcc = this.flameAcc = this.dropAcc = 0;
        clearBuildingSplats();
    }

    /** the buildings are whole again (not at the battle's end: the fallen ones' pieces still show theirs) */
    mend(): void {
        clearBuildingHoles();
    }

    /** what came down this frame: burning ground, frost, falling acid */
    spawnFromEvents(events: readonly SimEvent[], actors: readonly Actor[], shields: readonly ShieldDisk[]): void {
        for (const e of events) {
            if (e.kind === 'explosion') this.blast(e, actors, shields);
            else if (e.kind === 'groundFire') this.area('fire', e.x, e.z, e.radius, actors, shields);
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

        for (const t of this.targets ?? []) {
            if (t.fallen || t.actor.alive) continue;
            t.fallen = true;
            holesFallen(t.actor.index);
        }
        const holes = updateBuildingHoles(dt);
        const splats = updateBuildingSplats(dt);
        this.flameAcc += dt;
        this.dropAcc += dt;
        const flames = this.flameAcc >= FLAME_EVERY;
        const drops = this.dropAcc >= DROP_EVERY;
        if (flames) this.flameAcc %= FLAME_EVERY;
        if (drops) this.dropAcc %= DROP_EVERY;
        if (!flames && !drops) return;
        if (flames) {
            // molten stone drips out of what is still glowing
            for (const h of holes) {
                if (!h.melt || h.fallen || h.heat < 0.4 || Math.random() > 0.3 * h.heat) continue;
                const a = (Math.random() * 2 - 1) * h.r * 0.5;
                if (h.top) this.particles.burst(h.x + a, h.y + 0.5, h.z + (Math.random() * 2 - 1) * h.r * 0.5, { count: 1, color: 0xff8a30, speed: 1.2, life: 0.7, up: 1, spread: 0.8 });
                else this.particles.burst(h.x - h.nz * a, h.y - h.r * 0.5, h.z + h.nx * a, { count: 1, color: 0xff8a30, speed: 0.8, life: 0.7, up: 0, spread: 0.6 });
            }
        }
        for (const s of splats) {
            if (s.live < 0.15) continue;
            const p = s.points[Math.floor(Math.random() * s.points.length)]!;
            // the wall it was on lies in rubble: nothing burns up there any more
            if (this.targets?.some((t) => t.fallen && t.box.containsPoint(_hit.set(p.x, p.y, p.z)))) continue;
            if (s.kind === 'fire' && flames) {
                if (Math.random() > FLAME_CHANCE * s.live) continue;
                this.fireFx.wallFlame(p.x + p.nx * 0.15, p.y + p.ny * 0.1, p.z + p.nz * 0.15, p.nx, p.nz, s.live);
            } else if (s.kind === 'acid' && drops) {
                this.particles.burst(p.x + p.nx * 0.2, p.y, p.z + p.nz * 0.2, { count: 1, color: COLOR.acid, speed: 0.8, life: 0.6, up: 0.4, spread: 1 });
            }
        }
    }

    /** something heavy went off: a chunk out of every breakable building it struck */
    private blast(e: Extract<SimEvent, { kind: 'explosion' }>, actors: readonly Actor[], shields: readonly ShieldDisk[]): void {
        if (holeSlots() === 0) return;
        for (const t of this.buildings(actors)) {
            if (!t.breakable || !t.actor.alive) continue;
            const b = t.box;
            const nx = Math.min(Math.max(e.x, b.min.x), b.max.x);
            const nz = Math.min(Math.max(e.z, b.min.z), b.max.z);
            if (Math.hypot(nx - e.x, nz - e.z) > e.radius * BLAST_REACH) continue;
            const weak = 1 + HOLE_WEAK * (1 - Math.max(0, Math.min(1, t.actor.hp / Math.max(1, t.actor.maxHp))));
            // a shell bites deeper than a stone; the great meteor and the hammer most
            const bite = e.meteor === 'great' || e.rect ? 3.2 : e.rocket ? 3 : e.meteor ? 1.5 : e.shell ? 1.7 : e.heavy ? 1.2 : 0.35 + e.radius * 0.18;
            const r = Math.min(t.maxR * 0.85, bite * weak * (0.85 + Math.random() * 0.3));
            const cx = (b.min.x + b.max.x) / 2;
            const cz = (b.min.z + b.max.z) / 2;
            if (e.meteor || e.rect) {
                // from the sky, onto what is under it
                _from.set(nx + (cx - nx) * 0.1, b.max.y + 1, nz + (cz - nz) * 0.1);
                _dir.set(0, -1, 0);
            } else {
                // from outside, at its height, toward the middle
                const dx = cx - e.x;
                const dz = cz - e.z;
                const d = Math.hypot(dx, dz) || 1;
                const back = Math.hypot(b.max.x - b.min.x, b.max.z - b.min.z) / 2 + 2;
                _dir.set(dx / d, 0, dz / d);
                const y = Math.max(e.y, groundHeightAt(nx, nz) + r * 0.8);
                _from.set(cx - _dir.x * back, Math.min(y, b.max.y - 0.5), cz - _dir.z * back);
            }
            const hit = this.surface(_from, _dir, 200, actors, shields, t);
            if (!hit) continue;
            if (!this.hole(t, false, r, e.meteor || e.fire || e.rocket ? 0.8 : 0)) continue;
            const { x, y, z } = hit;
            const own = buildingColorsOf(t.actor.unit.shownModelId, t.actor.mesh);
            this.stoneChips.spawnChunks(x, y, z, _near.x, _near.y, _near.z, r, own);
            this.particles.burst(x + _near.x * 0.4, y + _near.y * 0.4, z + _near.z * 0.4, {
                count: Math.round(10 + r * 8), color: this.hitWood ? 0x8a5a30 : (own?.dust ?? 0x9a938a), speed: 6 + r * 2, life: 0.9, up: 2, dir: { x: _near.x, y: _near.y, z: _near.z }, blood: true,
            });
        }
    }

    /** a hole at the last surface found ({@link surface}: _hit, _near, hitWood) */
    private hole(t: Target, melt: boolean, r: number, heat: number): boolean {
        // the merlons the archers stand behind: only a bite, the floor under them stays
        const b = t.box;
        const out = Math.hypot(_hit.x - (b.min.x + b.max.x) / 2, _hit.z - (b.min.z + b.max.z) / 2);
        const above = _hit.y > t.floorY + 0.2;
        const merlon = above && out > t.ring * 0.95 && _hit.y < t.floorY + (b.max.y - b.min.y) * 0.15;
        if (melt && Number.isFinite(t.floorY) && out > t.ring * 0.8 && _hit.y > t.floorY - EDGE * Math.max(0.6, t.maxR / MAX_R) && (merlon || !above)) {
            // the flame licks over the edge: the merlons there melt down
            const cx = (b.min.x + b.max.x) / 2;
            const cz = (b.min.z + b.max.z) / 2;
            return meltMerlons(t.actor.index, _hit.x, t.floorY, _hit.z, { cx, cz, from: t.ring * 0.95 }, r, Math.max(0.6, t.maxR / MAX_R));
        }
        // where someone may stand: the floor, not the tower's roof
        const flat = Number.isFinite(t.floorY) && _near.y > 0.6 && _hit.y < t.floorY + 1.5;
        return addBuildingHole(
            t.actor.index, melt, _hit.x, _hit.y, _hit.z, _near.x, _near.y, _near.z,
            merlon ? Math.min(r, MERLON_R) : r, heat, this.hitWood, flat, above ? Infinity : t.floorY - 0.2, merlon ? Math.min(t.maxR, MERLON_R) : t.maxR,
        );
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
        const p = this.surface(from, dir, far, actors, shields, only);
        if (!p) return false;
        addBuildingSplat(kind, p.x, p.y, p.z, _near.x, _near.y, _near.z, radius);
        if (this.hitTarget?.breakable && holeSlots() > 0 && (kind === 'fire' || kind === 'heat')) {
            this.hole(this.hitTarget, true, only ? MELT_GROUND : kind === 'fire' ? MELT_FIRE : MELT_HEAT, 1);
        }
        if (kind === 'acid' || kind === 'frost') {
            this.particles.burst(p.x + _near.x * 0.3, p.y + _near.y * 0.3, p.z + _near.z * 0.3, {
                count: 2, color: COLOR[kind], speed: 3, life: 0.5, up: 1.2, dir: { x: _near.x, y: _near.y, z: _near.z }, spread: 0.8,
            });
        }
        return true;
    }

    /** the first building surface along a ray (in _hit; the way out of it in _near, whose it is in hitTarget) */
    private surface(
        from: Vector3,
        dir: Vector3,
        far: number,
        actors: readonly Actor[],
        shields: readonly ShieldDisk[],
        only?: Target,
    ): Vector3 | null {
        ray.set(from, dir);
        ray.near = 0;
        ray.far = far;
        let best: Intersection | null = null;
        this.hitTarget = null;
        for (const t of only ? [only] : this.buildings(actors)) {
            if (!t.actor.alive) continue;
            const at = ray.ray.intersectBox(t.box, _boxHit);
            if (!at || (!t.box.containsPoint(from) && at.distanceTo(from) > far)) continue;
            this.hits.length = 0;
            for (const m of t.meshes) if (m.visible) ray.intersectObject(m, false, this.hits);
            for (const h of this.hits) {
                if (best && h.distance >= best.distance) continue;
                best = h;
                this.hitTarget = t;
            }
        }
        if (!best) return null;
        const p = _hit.copy(best.point);
        // under the ground (a wall's foundation), or sheltered by a ward
        if (p.y < groundHeightAt(p.x, p.z) - 0.2) return null;
        if (shields.length > 0 && insideAnyShield(p.x, p.z, shields)) return null;
        this.hitWood = !!this.hitTarget?.breakable && holeSlots() > 0 && (this.hitTarget.thin || woodAt(best));
        // the way out from the surface
        if (best.face) _near.copy(best.face.normal).transformDirection(best.object.matrixWorld);
        else _near.copy(dir).negate();
        if (_near.dot(dir) > 0) _near.negate();
        return p;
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
            if (meshes.length === 0) continue;
            const type = actor.unit.type;
            const breakable = BREAKABLE_MODELS.has(type.modelId ?? type.id);
            let floorY = Infinity;
            let ring = Infinity;
            for (const slot of breakable ? (type.garrison?.slots ?? []) : []) {
                const post = strongholdArcherSlotWorld(actor.unit, slot);
                if (!post) continue;
                floorY = Math.min(floorY, post.y);
                ring = Math.min(ring, Math.hypot(post.x - (box.min.x + box.max.x) / 2, post.z - (box.min.z + box.max.z) / 2));
            }
            const maxR = Math.min(MAX_R, HOLE_SHARE * Math.min(box.max.x - box.min.x, box.max.z - box.min.z));
            const thin = THIN_MODELS.has(type.modelId ?? type.id);
            this.targets.push({ actor, meshes, box: box.expandByScalar(0.1), breakable, floorY, ring, maxR, thin, fallen: false });
        }
        return this.targets;
    }
}

function clampRadius(r: number): number {
    return Math.min(SPLAT_MAX, Math.max(SPLAT_MIN, r));
}

let pixel: CanvasRenderingContext2D | null = null;

/** whether a ray hit wood: the model's colour there, brown rather than grey (stone) or green (moss) — as buildingDamage's shader tells it */
function woodAt(h: Intersection): boolean {
    const mat = (h.object as Mesh).material;
    const map = ((Array.isArray(mat) ? mat[h.face?.materialIndex ?? 0] : mat) as MeshStandardMaterial | undefined)?.map;
    const image = map?.image as (CanvasImageSource & { width: number; height: number }) | undefined;
    if (!h.uv || !image?.width) return false;
    if (!pixel) {
        const c = document.createElement('canvas');
        c.width = c.height = 1;
        pixel = c.getContext('2d', { willReadFrequently: true });
    }
    if (!pixel) return false;
    const at = (v: number, n: number) => Math.min(n - 1, Math.floor((v - Math.floor(v)) * n));
    pixel.drawImage(image, at(h.uv.x, image.width), at(h.uv.y, image.height), 1, 1, 0, 0, 1, 1);
    const [r, g, b] = pixel.getImageData(0, 0, 1, 1).data as unknown as [number, number, number];
    const lin = (c: number) => (c / 255) ** 2.2;
    return lin(r) - lin(b) > 0.5 * lin(r) && lin(g) < 0.85 * lin(r);
}
