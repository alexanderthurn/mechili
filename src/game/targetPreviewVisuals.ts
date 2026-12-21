import {
    DoubleSide,
    Group,
    Mesh,
    MeshBasicMaterial,
    type Scene,
} from 'three';
import { DRAPE_LIFT, drapeChevronGeometry, setDrapedObjectPosition, DRAPE_RENDER_ORDER } from './groundMarkers';

const CHEVRON_SPACING = 14;
const CHEVRON_SPEED = 22;
const CHEVRON_W = 5.2;
const CHEVRON_D = 3.6;
/** on snow (winter) the yellow chevrons are drawn stronger — they wash out otherwise */
let winter = false;
export function setRoutePreviewWinter(on: boolean): void {
    winter = on;
}

/** chevrons made up front (the pool grows past it when many ways show) */
const POOL = 48;

/** a way: from the pack, corner by corner, to the foe it opens on */
export type TargetPreviewRoute = {
    points: readonly { x: number; z: number }[];
};

/**
 * Deployment selection: big marching chevrons from a pack to the packs /
 * buildings its mechs would open on when battle starts.
 */
export class TargetPreviewVisuals {
    readonly group = new Group();
    private readonly pool: Mesh[] = [];
    private readonly poolMats: MeshBasicMaterial[] = [];
    private used = 0;

    constructor(scene: Scene) {
        scene.add(this.group);
        for (let i = 0; i < POOL; i++) {
            const mat = new MeshBasicMaterial({
                color: 0xffd040,
                transparent: true,
                opacity: 0.7,
                side: DoubleSide,
                depthWrite: false,
            });
            const mesh = new Mesh(drapeChevronGeometry(0, 0, CHEVRON_W, CHEVRON_D, 0), mat);
            mesh.frustumCulled = false;
            mesh.visible = false;
            this.group.add(mesh);
            this.pool.push(mesh);
            this.poolMats.push(mat);
        }
    }

    /** one more chevron for the pool */
    private grow(): void {
        const mat = new MeshBasicMaterial({ color: 0xffd040, transparent: true, opacity: 0.7, side: DoubleSide, depthWrite: false });
        const mesh = new Mesh(drapeChevronGeometry(0, 0, CHEVRON_W, CHEVRON_D, 0), mat);
        mesh.frustumCulled = false;
        mesh.visible = false;
        this.group.add(mesh);
        this.pool.push(mesh);
        this.poolMats.push(mat);
    }

    dispose(): void {
        this.clear();
        for (let i = 0; i < this.pool.length; i++) {
            this.pool[i]!.geometry.dispose();
            this.poolMats[i]!.dispose();
            this.group.remove(this.pool[i]!);
        }
        this.pool.length = 0;
        this.poolMats.length = 0;
        this.group.removeFromParent();
    }

    clear(): void {
        for (let i = 0; i < this.used; i++) this.pool[i]!.visible = false;
        this.used = 0;
    }

    sync(routes: readonly TargetPreviewRoute[], timeSeconds: number, color: number): void {
        this.clear();
        for (const route of routes) this.addRoute(route, timeSeconds, color);
    }

    private addRoute(route: TargetPreviewRoute, timeSeconds: number, color: number): void {
        const pts = route.points;
        if (pts.length < 2) return;
        const seg: number[] = [];
        let len = 0;
        for (let i = 1; i < pts.length; i++) {
            const d = Math.hypot(pts[i]!.x - pts[i - 1]!.x, pts[i]!.z - pts[i - 1]!.z);
            seg.push(d);
            len += d;
        }
        if (len < 4) return;

        const margin = 6;
        const travel = Math.max(0, len - margin * 2);
        if (travel < 2) return;

        const phase =
            ((timeSeconds * CHEVRON_SPEED) % CHEVRON_SPACING + CHEVRON_SPACING) % CHEVRON_SPACING;
        let i = 0;
        let start = 0; // how far along the way segment i starts
        for (let d = phase; d < travel; d += CHEVRON_SPACING) {
            const along = margin + d;
            while (i < seg.length - 1 && start + seg[i]! < along) start += seg[i++]!;
            const a = pts[i]!;
            const b = pts[i + 1]!;
            const sl = seg[i]! || 1e-6;
            const ux = (b.x - a.x) / sl;
            const uz = (b.z - a.z) / sl;
            const t = Math.min(sl, along - start);
            // drapeChevronGeometry: local +Z → world (-sin(yaw), cos(yaw))
            const tip = along / len;
            this.placeChevron(a.x + ux * t, a.z + uz * t, Math.atan2(-ux, uz), color, winter ? 0.75 + 0.25 * tip : 0.35 + 0.5 * tip, 1);
        }
    }

    private placeChevron(
        x: number,
        z: number,
        heading: number,
        color: number,
        opacity: number,
        scale: number,
    ): void {
        if (this.used >= this.pool.length) this.grow();
        const mesh = this.pool[this.used]!;
        const mat = this.poolMats[this.used]!;
        this.used++;
        mat.color.setHex(color);
        mat.opacity = opacity;
        mesh.geometry.dispose();
        mesh.geometry = drapeChevronGeometry(
            x,
            z,
            CHEVRON_W * scale,
            CHEVRON_D * scale,
            heading,
        );
        setDrapedObjectPosition(mesh, x, z, DRAPE_LIFT);
        mesh.frustumCulled = false;
        mesh.renderOrder = DRAPE_RENDER_ORDER;
        mesh.visible = true;
    }
}
