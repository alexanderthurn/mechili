import { Color, InstancedMesh, Matrix4, MeshBasicMaterial, SphereGeometry, type Scene } from 'three';

/**
 * Deployment: what a selected shooter fires at when the battle starts (BattleSim.previewAims) —
 * a stream of dots arcing from it to its target. Render only, fed each frame.
 */
export interface AimPreviewShot {
    from: { x: number; y: number; z: number };
    to: { x: number; y: number; z: number };
}

const MAX_DOTS = 256;
/** world units between two dots on the arc */
const DOT_GAP = 2.2;
/** dots drift toward the target this fast (world units / s) */
const DOT_SPEED = 9;
const DOT_COLOR = 0xff5a2e;
const DOT_SIZE = 0.42;

const _m = new Matrix4();

export class AimPreview {
    private readonly mesh: InstancedMesh;

    constructor(private readonly scene: Scene) {
        const mat = new MeshBasicMaterial({ color: new Color(DOT_COLOR), transparent: true, opacity: 0.95, depthTest: false, depthWrite: false });
        this.mesh = new InstancedMesh(new SphereGeometry(1, 8, 6), mat, MAX_DOTS);
        this.mesh.renderOrder = 998;
        this.mesh.frustumCulled = false;
        this.mesh.count = 0;
        this.mesh.visible = false;
        scene.add(this.mesh);
    }

    sync(shots: readonly AimPreviewShot[], timeSeconds: number): void {
        let count = 0;
        const phase = ((timeSeconds * DOT_SPEED) / DOT_GAP) % 1;
        for (const s of shots) {
            const dx = s.to.x - s.from.x;
            const dz = s.to.z - s.from.z;
            const flat = Math.hypot(dx, dz);
            if (flat < 0.5) continue;
            // a lob: higher the farther it goes
            const apex = 2 + flat * 0.22;
            const n = Math.max(2, Math.floor(flat / DOT_GAP));
            for (let i = 0; i < n && count < MAX_DOTS; i++) {
                const t = (i + phase) / n;
                const y = s.from.y + (s.to.y - s.from.y) * t + 4 * apex * t * (1 - t);
                // (they shrink in at both ends: it reads as a shot, not a rope)
                const k = DOT_SIZE * Math.min(1, 4 * t, 4 * (1 - t) + 0.35);
                _m.makeScale(k, k, k).setPosition(s.from.x + dx * t, y, s.from.z + dz * t);
                this.mesh.setMatrixAt(count++, _m);
            }
        }
        this.mesh.count = count;
        this.mesh.visible = count > 0;
        this.mesh.instanceMatrix.needsUpdate = true;
    }

    clear(): void {
        this.mesh.count = 0;
        this.mesh.visible = false;
    }

    dispose(): void {
        this.scene.remove(this.mesh);
        (this.mesh.material as MeshBasicMaterial).dispose();
        this.mesh.geometry.dispose();
    }
}
