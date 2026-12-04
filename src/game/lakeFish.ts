/**
 * Fish in the water (high and ultra scenery): small dark shapes just under the surface,
 * as fish look from above, in loose shoals. Each one wanders on, turns away where the
 * water ahead grows shallow, now and then darts, and wags its tail as it swims. Gone
 * when the water freezes. Purely for the eye: none of it is in the sim.
 */
import {
    BufferAttribute,
    BufferGeometry,
    Color,
    DoubleSide,
    InstancedMesh,
    MeshStandardMaterial,
    Object3D,
    SphereGeometry,
} from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';

/** how deep the water must be for a fish to swim in it (m) */
const FISH_MIN_DEPTH = 0.9;
/** how far ahead a fish looks for shallow water (m) */
const FISH_LOOK = 2.2;

/** a fish from above: a slim body along +z, the tail fanning out behind (length 1) */
function makeFishGeometry(): BufferGeometry {
    const body = new SphereGeometry(0.5, 10, 6).toNonIndexed();
    body.deleteAttribute('uv');
    body.scale(0.3, 0.18, 1);
    const tail = new BufferGeometry();
    tail.setAttribute(
        'position',
        new BufferAttribute(new Float32Array([0, 0, -0.42, -0.2, 0.02, -0.78, 0.2, 0.02, -0.78]), 3),
    );
    tail.setAttribute('normal', new BufferAttribute(new Float32Array([0, 1, 0, 0, 1, 0, 0, 1, 0]), 3));
    return mergeGeometries([body, tail])!;
}

const FISH_DARK = new Color(0x26332a);
const FISH_OLIVE = new Color(0x4a5440);
const FISH_GOLD = new Color(0xb27a38);

export class LakeFish {
    readonly mesh: InstancedMesh;
    private x: Float32Array;
    private z: Float32Array;
    private heading: Float32Array;
    private speed: Float32Array;
    private phase: Float32Array;
    private turn: Float32Array;
    private dartUntil: Float32Array;
    private size: Float32Array;
    private count = 0;
    private readonly dummy = new Object3D();

    constructor(private readonly capacity: number) {
        this.mesh = new InstancedMesh(
            makeFishGeometry(),
            new MeshStandardMaterial({ color: 0xffffff, roughness: 0.55, side: DoubleSide }),
            capacity,
        );
        this.mesh.count = 0;
        this.mesh.frustumCulled = false;
        this.mesh.name = 'lake-fish';
        this.x = new Float32Array(capacity);
        this.z = new Float32Array(capacity);
        this.heading = new Float32Array(capacity);
        this.speed = new Float32Array(capacity);
        this.phase = new Float32Array(capacity);
        this.turn = new Float32Array(capacity);
        this.dartUntil = new Float32Array(capacity);
        this.size = new Float32Array(capacity);
    }

    /**
     * Put the shoals into the water again (it changed): `spots` are candidate points,
     * `depthAt` how deep the water is anywhere (negative on land). The fish whose water is
     * still deep enough swim on where they are; only the rest are placed anew.
     */
    respawn(spots: readonly { x: number; z: number }[], depthAt: (x: number, z: number) => number): void {
        const color = new Color();
        let kept = 0;
        for (let i = 0; i < this.count; i++) {
            if (depthAt(this.x[i]!, this.z[i]!) < FISH_MIN_DEPTH) continue;
            if (kept !== i) {
                this.x[kept] = this.x[i]!;
                this.z[kept] = this.z[i]!;
                this.heading[kept] = this.heading[i]!;
                this.speed[kept] = this.speed[i]!;
                this.phase[kept] = this.phase[i]!;
                this.turn[kept] = this.turn[i]!;
                this.dartUntil[kept] = this.dartUntil[i]!;
                this.size[kept] = this.size[i]!;
                this.mesh.getColorAt(i, color);
                this.mesh.setColorAt(kept, color);
            }
            kept++;
        }
        this.count = kept;
        const wet = spots.filter((p) => depthAt(p.x, p.z) >= FISH_MIN_DEPTH + 0.3);
        for (let tries = 0; tries < 200 && this.count < this.capacity && wet.length > 0; tries++) {
            const at = wet[Math.floor(Math.random() * wet.length)]!;
            const heading = Math.random() * Math.PI * 2;
            const shoal = 3 + Math.floor(Math.random() * 5);
            const gold = Math.random() < 0.12;
            for (let k = 0; k < shoal && this.count < this.capacity; k++) {
                const x = at.x + (Math.random() - 0.5) * 3;
                const z = at.z + (Math.random() - 0.5) * 3;
                if (depthAt(x, z) < FISH_MIN_DEPTH) continue;
                const i = this.count++;
                this.x[i] = x;
                this.z[i] = z;
                // a shoal swims roughly one way
                this.heading[i] = heading + (Math.random() - 0.5) * 0.6;
                this.speed[i] = 0.7 + Math.random() * 0.6;
                this.phase[i] = Math.random() * 100;
                this.turn[i] = Math.random() < 0.5 ? -1 : 1;
                this.dartUntil[i] = 0;
                this.size[i] = 0.55 + Math.random() * 0.6;
                if (gold && k === 0) color.copy(FISH_GOLD);
                else color.copy(FISH_DARK).lerp(FISH_OLIVE, Math.random());
                this.mesh.setColorAt(i, color);
            }
        }
        this.mesh.count = this.count;
        if (this.mesh.instanceColor) this.mesh.instanceColor.needsUpdate = true;
    }

    /** swim on: `frozen` 0..1 (the ice hides them), `waterY` the water table */
    update(dt: number, time: number, frozen: number, waterY: number, depthAt: (x: number, z: number) => number): void {
        this.mesh.visible = this.count > 0 && frozen < 0.3;
        if (!this.mesh.visible) return;
        const step = Math.min(dt, 0.1);
        const d = this.dummy;
        for (let i = 0; i < this.count; i++) {
            let h = this.heading[i]!;
            // a slow meander of its own
            h += Math.sin(time * 0.35 + this.phase[i]!) * 0.55 * step;
            // shallow ahead: turn away (each its own way round), slowing down
            const ax = this.x[i]! + Math.cos(h) * FISH_LOOK;
            const az = this.z[i]! + Math.sin(h) * FISH_LOOK;
            const blocked = depthAt(ax, az) < FISH_MIN_DEPTH;
            if (blocked) h += this.turn[i]! * 2.6 * step;
            // now and then a dart
            if (time > this.dartUntil[i]! + 2 && Math.random() < 0.06 * step) this.dartUntil[i] = time + 0.5 + Math.random() * 0.4;
            const darting = time < this.dartUntil[i]!;
            const v = this.speed[i]! * (blocked ? 0.35 : 1) * (darting ? 3.2 : 1);
            const nx = this.x[i]! + Math.cos(h) * v * step;
            const nz = this.z[i]! + Math.sin(h) * v * step;
            const depth = depthAt(nx, nz);
            if (depth >= FISH_MIN_DEPTH * 0.7) {
                this.x[i] = nx;
                this.z[i] = nz;
            } else {
                h += this.turn[i]! * Math.PI * 0.5;
            }
            this.heading[i] = h;
            const here = Math.max(0, depthAt(this.x[i]!, this.z[i]!));
            // stranded (the water changed under it): hidden until the next respawn
            const shown = here >= FISH_MIN_DEPTH * 0.5 ? this.size[i]! : 1e-4;
            // tail wag, faster as it hurries
            const wag = Math.sin(time * (darting ? 22 : 9) + this.phase[i]!) * 0.2;
            d.position.set(this.x[i]!, waterY - Math.min(0.85, Math.max(0.3, here * 0.3)), this.z[i]!);
            d.rotation.set(0, Math.atan2(Math.cos(h), Math.sin(h)) + wag, 0);
            d.scale.setScalar(shown);
            d.updateMatrix();
            this.mesh.setMatrixAt(i, d.matrix);
        }
        this.mesh.instanceMatrix.needsUpdate = true;
    }

    dispose(): void {
        this.mesh.geometry.dispose();
        (this.mesh.material as MeshStandardMaterial).dispose();
    }
}
