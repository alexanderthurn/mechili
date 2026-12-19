/**
 * A frost stone's trail (Projectile.element 'frost', the catapult's Water rune): little ice
 * crystals breaking off it as it flies — glassy, faceted like the ice blocks round frozen units
 * (iceBlocks.ts), glinting as they tumble, falling away under it and shrinking to nothing.
 * One instanced mesh for all of them. Render-only (Math.random is fine here).
 */
import {
    Color,
    DynamicDrawUsage,
    InstancedMesh,
    MeshStandardMaterial,
    Object3D,
    OctahedronGeometry,
    Quaternion,
    Vector3,
    type Scene,
} from 'three';

/** crystals a full-size frost ball sheds per second (a grapeshot pebble: by its size) */
const PER_S = 26;
/** how long one lives (s) — as long as the burning stone's flames (≈ 0.6 s) */
const LIFE = 0.6;
/** most alive at once */
const POOL = 384;
/** no crystals out of the bucket: they start this far from where the stone was first seen */
const CLEAR = 6;
/** they fall (m/s²) — a little lighter than a stone, they flutter */
const GRAVITY = 9;
/** a crystal's length (m) for a full-size ball */
const SIZE = 0.55;

type Crystal = {
    x: number;
    y: number;
    z: number;
    vx: number;
    vy: number;
    vz: number;
    /** tumbling: its axis and speed (rad/s) */
    ax: Vector3;
    spin: number;
    rot: Quaternion;
    size: number;
    age: number;
};

export class IceTrailFx {
    private readonly mesh: InstancedMesh;
    private readonly material: MeshStandardMaterial;
    private readonly crystals: Crystal[] = [];
    private readonly from = new WeakMap<object, { x: number; y: number; z: number; acc: number }>();
    private readonly dummy = new Object3D();
    private readonly dq = new Quaternion();

    constructor(scene: Scene) {
        // an elongated diamond: a shard of ice
        const geometry = new OctahedronGeometry(0.5, 0);
        geometry.scale(0.42, 1, 0.42);
        this.material = new MeshStandardMaterial({
            color: new Color(0xd8f0ff),
            emissive: new Color(0x3f86c4),
            emissiveIntensity: 0.55,
            roughness: 0.15,
            metalness: 0.1,
            flatShading: true,
            transparent: true,
            opacity: 0.85,
            depthWrite: false,
        });
        // glassy: the edges at a grazing angle light up pale (the ice blocks' fresnel)
        this.material.onBeforeCompile = (shader) => {
            shader.fragmentShader = shader.fragmentShader.replace(
                '#include <opaque_fragment>',
                `float iceRim = pow(1.0 - clamp(abs(dot(normalize(normal), normalize(vViewPosition))), 0.0, 1.0), 2.0);
	outgoingLight += vec3(0.7, 0.9, 1.0) * iceRim * 0.8;
	#include <opaque_fragment>`,
            );
        };
        this.material.customProgramCacheKey = () => 'ice-trail';
        this.mesh = new InstancedMesh(geometry, this.material, POOL);
        this.mesh.instanceMatrix.setUsage(DynamicDrawUsage);
        this.mesh.frustumCulled = false;
        this.mesh.count = 0;
        this.mesh.renderOrder = 3;
        this.mesh.castShadow = false;
        this.mesh.receiveShadow = false;
        this.mesh.userData.gtaoSkip = true;
        scene.add(this.mesh);
    }

    /** once per frame in a battle: shed crystals off every frost stone, move and draw them all */
    update(
        projectiles: readonly { element?: string; scale?: number | object; stone?: { landed: boolean }; px: number; py: number; pz: number; x: number; y: number; z: number; vx: number; vy: number; vz: number }[],
        alpha: number,
        dt: number,
    ): void {
        if (dt > 0) {
            for (const p of projectiles) {
                if (p.element !== 'frost' || p.stone?.landed) continue;
                const x = p.px + (p.x - p.px) * alpha;
                const y = p.py + (p.y - p.py) * alpha;
                const z = p.pz + (p.z - p.pz) * alpha;
                let f = this.from.get(p);
                if (!f) this.from.set(p, (f = { x, y, z, acc: Math.random() }));
                if (Math.hypot(x - f.x, y - f.y, z - f.z) < CLEAR) continue;
                const size = typeof p.scale === 'number' ? Math.min(1, p.scale) : 1;
                f.acc += PER_S * size * dt;
                while (f.acc >= 1) {
                    f.acc -= 1;
                    if (this.crystals.length >= POOL) break;
                    const ax = new Vector3(Math.random() - 0.5, Math.random() - 0.5, Math.random() - 0.5).normalize();
                    const rot = new Quaternion().setFromAxisAngle(new Vector3(Math.random() - 0.5, Math.random() - 0.5, Math.random() - 0.5).normalize(), Math.random() * Math.PI);
                    const s = SIZE * (0.5 + 0.5 * size) * (0.55 + Math.random() * 0.7);
                    const off = 0.5 * (0.5 + 0.5 * size);
                    this.crystals.push({
                        x: x + (Math.random() - 0.5) * off,
                        y: y + (Math.random() - 0.5) * off,
                        z: z + (Math.random() - 0.5) * off,
                        // left behind: a fraction of the stone's speed, knocked off to the sides
                        vx: p.vx * 0.12 + (Math.random() - 0.5) * 2.4,
                        vy: p.vy * 0.12 + Math.random() * 1.2,
                        vz: p.vz * 0.12 + (Math.random() - 0.5) * 2.4,
                        ax,
                        spin: 6 + Math.random() * 10,
                        rot,
                        size: s,
                        age: Math.random() * dt,
                    });
                }
            }
        }
        let n = 0;
        for (let i = 0; i < this.crystals.length; i++) {
            const c = this.crystals[i]!;
            c.age += dt;
            if (c.age >= LIFE) continue;
            c.vy -= GRAVITY * dt;
            c.x += c.vx * dt;
            c.y += c.vy * dt;
            c.z += c.vz * dt;
            this.dq.setFromAxisAngle(c.ax, c.spin * dt);
            c.rot.premultiply(this.dq);
            // full size, then shrinking away over its last half
            const t = c.age / LIFE;
            const k = t < 0.5 ? 1 : 1 - (t - 0.5) / 0.5;
            this.dummy.position.set(c.x, c.y, c.z);
            this.dummy.quaternion.copy(c.rot);
            this.dummy.scale.setScalar(Math.max(0.001, c.size * k));
            this.dummy.updateMatrix();
            this.mesh.setMatrixAt(n, this.dummy.matrix);
            this.crystals[n++] = c;
        }
        this.crystals.length = n;
        this.mesh.count = n;
        if (n > 0) this.mesh.instanceMatrix.needsUpdate = true;
    }

    clear(): void {
        this.crystals.length = 0;
        this.mesh.count = 0;
    }

    dispose(): void {
        this.mesh.removeFromParent();
        this.mesh.geometry.dispose();
        this.material.dispose();
    }
}
