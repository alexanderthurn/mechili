import {
    Group,
    Mesh,
    MeshBasicMaterial,
    SphereGeometry,
    type Scene,
} from 'three';
import { groundHeightAt } from './map';
import { HAZARD_DRIP_FALL_SEC } from './fire';
import { FlamePuffs } from './flamePuffs';

const DROP_HEIGHT = 28;
const DROP_SCALE = 1.35;
const SPLASH_SEC = 0.18;
/** default left→right lean for capsule pours */
const POUR_LEAN = 4;

const OIL_COLOR = 0x5a3a12;
const ACID_COLOR = 0x9ccc3a;
/** frost drops: pale ice-blue, a little brighter than the ice they leave */
const FROST_COLOR = 0xcfeaff;
/** fire drops: a burning core of this size (flame-puff units) with this many puffs of tail behind it */
const FIRE_CORE = 6;
const FIRE_TAIL = 5;
/** how far back along its fall each tail puff sits (seconds of the fall) */
const FIRE_TAIL_STEP = 0.035;
/** its flash on landing: a flat burst on the ground this wide at most */
const FIRE_SPLASH = 12;
const FIRE_SPLASH_SEC = 0.3;
/** at most this many fire drops drawn at once */
const FIRE_DROP_MAX = 160;

export type DripSpawnOpts = {
    /** multiplies DROP_SCALE (acid rain uses smaller drops) */
    scale?: number;
    /** horizontal lean during fall (0 = straight down from clouds) */
    lean?: number;
};

type DripActive = {
    hazard: 'oil' | 'acid' | 'fire' | 'frost';
    x: number;
    z: number;
    at: number;
    /** oil / acid: the drop's mesh; fire is drawn as flame puffs instead */
    root: Mesh | null;
    groundY: number;
    phase: 'fall' | 'splash';
    splashUntil: number;
    scale: number;
    lean: number;
};

/**
 * Render-only oil/acid/fire drips: blobs fall from the air onto each pour
 * landing spot, then briefly splat. Timing matches sim `hazardDrip` events.
 */
export class OilDripFx {
    private readonly group = new Group();
    private readonly geo = new SphereGeometry(1, 8, 6);
    private readonly oilMat = new MeshBasicMaterial({
        color: OIL_COLOR,
        transparent: true,
        opacity: 0.92,
        depthWrite: false,
    });
    private readonly acidMat = new MeshBasicMaterial({
        color: ACID_COLOR,
        transparent: true,
        opacity: 0.88,
        depthWrite: false,
    });
    private readonly frostMat = new MeshBasicMaterial({
        color: FROST_COLOR,
        transparent: true,
        opacity: 0.9,
        depthWrite: false,
    });
    private readonly active: DripActive[] = [];
    private readonly pool: Mesh[] = [];

    /** fire drops: the bull's / dragon's flame puffs (a burning core with a tail, a flat flash on landing) */
    private readonly firePuffs: FlamePuffs;

    constructor(scene: Scene) {
        scene.add(this.group);
        this.firePuffs = new FlamePuffs(scene, FIRE_DROP_MAX * (FIRE_TAIL + 2), FIRE_DROP_MAX, 1);
    }

    spawnDrip(
        hazard: 'oil' | 'acid' | 'fire' | 'frost',
        x: number,
        z: number,
        at: number,
        opts?: DripSpawnOpts,
    ): void {
        const groundY = groundHeightAt(x, z);
        const scale = opts?.scale ?? 1;
        const lean = opts?.lean ?? POUR_LEAN;
        let root: Mesh | null = null;
        if (hazard !== 'fire') {
            root = this.pool.pop() ?? new Mesh(this.geo, this.oilMat);
            root.material = hazard === 'oil' ? this.oilMat : hazard === 'frost' ? this.frostMat : this.acidMat;
            const s = DROP_SCALE * scale;
            root.position.set(x - lean, groundY + DROP_HEIGHT, z);
            root.scale.set(s * 0.55, s * 1.15, s * 0.55);
            root.visible = true;
            this.group.add(root);
        }
        this.active.push({
            hazard,
            x,
            z,
            at,
            root,
            groundY,
            phase: 'fall',
            splashUntil: 0,
            scale,
            lean,
        });
    }

    clear(): void {
        for (const d of this.active) {
            if (!d.root) continue;
            this.group.remove(d.root);
            d.root.visible = false;
            this.pool.push(d.root);
        }
        this.active.length = 0;
        this.firePuffs.begin();
        this.firePuffs.end();
    }

    dispose(): void {
        this.clear();
        this.geo.dispose();
        this.oilMat.dispose();
        this.acidMat.dispose();
        this.frostMat.dispose();
        this.firePuffs.dispose();
        this.group.parent?.remove(this.group);
    }

    /** where a falling drop is at `t` (0 = top … 1 = ground) */
    private fallAt(d: DripActive, t: number): { x: number; y: number } {
        const ease = t * t; // accelerate into the ground
        return { x: d.x - d.lean * (1 - ease), y: d.groundY + DROP_HEIGHT * (1 - ease) };
    }

    /** a fire drop this frame: a burning core with a tail falling, then a flat flash on the ground */
    private drawFire(d: DripActive, elapsed: number): boolean {
        const puffs = this.firePuffs;
        const k = d.scale;
        const start = d.at - HAZARD_DRIP_FALL_SEC;
        const spin = (d.x * 12.9898 + d.z * 78.233) % 6.283;
        if (elapsed < d.at) {
            const t = Math.min(1, Math.max(0, (elapsed - start) / HAZARD_DRIP_FALL_SEC));
            // the tail: earlier spots of its fall, smaller, cooler and fading
            for (let i = FIRE_TAIL; i >= 1; i--) {
                const tt = t - (i * FIRE_TAIL_STEP) / HAZARD_DRIP_FALL_SEC;
                if (tt <= 0) continue;
                const p = this.fallAt(d, tt);
                const f = i / FIRE_TAIL;
                puffs.fire(p.x, p.y, d.z, FIRE_CORE * k * (1 - 0.6 * f), 0.3 + 0.4 * f, 0.85 * (1 - f * 0.8), spin + i * 1.7);
            }
            const p = this.fallAt(d, t);
            puffs.fire(p.x, p.y, d.z, FIRE_CORE * k, 0.18, 1, spin);
            puffs.glow(p.x, p.y, d.z, FIRE_CORE * k * 0.6, 1, 0.6, 0.2, 0.6, spin);
            return true;
        }
        // landed: a flat flash on the ground in the ground fire's red-orange, spreading and fading
        const u = (elapsed - d.at) / FIRE_SPLASH_SEC;
        if (u >= 1) return false;
        puffs.fire(d.x, d.groundY + 0.4, d.z, FIRE_SPLASH * k * (0.4 + 0.6 * Math.sqrt(u)), 0.5 + 0.12 * u, 0.9 * (1 - u), spin, 1);
        return true;
    }

    update(elapsed: number): void {
        this.firePuffs.begin();
        for (let i = this.active.length - 1; i >= 0; i--) {
            const d = this.active[i]!;
            if (!d.root) {
                if (!this.drawFire(d, elapsed)) this.active.splice(i, 1);
                continue;
            }
            const s = DROP_SCALE * d.scale;
            if (d.phase === 'fall') {
                const start = d.at - HAZARD_DRIP_FALL_SEC;
                const t = Math.min(1, Math.max(0, (elapsed - start) / HAZARD_DRIP_FALL_SEC));
                const ease = t * t; // accelerate into the ground
                const lean = d.lean * (1 - ease);
                d.root.position.set(
                    d.x - lean,
                    d.groundY + DROP_HEIGHT * (1 - ease),
                    d.z,
                );
                const squash = 1 - ease * 0.25;
                d.root.scale.set(s * (0.55 + ease * 0.2), s * 1.15 * squash, s * (0.55 + ease * 0.2));
                if (elapsed >= d.at) {
                    d.phase = 'splash';
                    d.splashUntil = d.at + SPLASH_SEC;
                    d.root.position.set(d.x, d.groundY + 0.35, d.z);
                    d.root.scale.set(s * 1.6, s * 0.35, s * 1.6);
                }
                continue;
            }
            // splash: flatten then disappear (shared materials — no per-drip opacity)
            const u = Math.min(1, Math.max(0, (elapsed - d.at) / SPLASH_SEC));
            d.root.scale.set(s * (1.6 + u * 1.2), s * (0.35 * (1 - u)), s * (1.6 + u * 1.2));
            if (elapsed >= d.splashUntil) {
                this.group.remove(d.root);
                d.root.visible = false;
                this.pool.push(d.root);
                this.active.splice(i, 1);
            }
        }
        this.firePuffs.end();
    }
}
