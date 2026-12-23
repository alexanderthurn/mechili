import { InstancedMesh, Matrix4, MeshBasicMaterial, PlaneGeometry, type Scene } from 'three';
import { CELL, worldHeightAt, type BattleMap, type Cell } from './map';

/**
 * The wall tool: beside each wall a band of red tiles where no parallel wall may run along it
 * (placement.ts wallFits: more than PARALLEL_OVERLAP tiles side by side need PARALLEL_GAP empty
 * tiles between). Shown near the pointer only. Render only, fed each frame.
 */

/** a straight wall: along a row (`horizontal`) or a column, from tile `lo` to `hi` */
export interface WallRun {
    horizontal: boolean;
    line: number;
    lo: number;
    hi: number;
}

const MAX_TILES = 4096;
/** tiles from the pointer within which the bands show */
const SHOW_RADIUS = 22;
const ZONE_COLOR = 0xff4a3a;
const ZONE_OPACITY = 0.34;

const _m = new Matrix4();

export class WallGapZones {
    private readonly mesh: InstancedMesh;
    private key = '';

    constructor(
        private readonly scene: Scene,
        private readonly map: BattleMap,
    ) {
        const geo = new PlaneGeometry(CELL * 0.9, CELL * 0.9);
        geo.rotateX(-Math.PI / 2);
        const mat = new MeshBasicMaterial({ color: ZONE_COLOR, transparent: true, opacity: ZONE_OPACITY, depthWrite: false });
        this.mesh = new InstancedMesh(geo, mat, MAX_TILES);
        this.mesh.renderOrder = 5;
        this.mesh.frustumCulled = false;
        this.mesh.count = 0;
        this.mesh.visible = false;
        scene.add(this.mesh);
    }

    /**
     * `runs`: the walls standing; `only`: just those running this way (the line being drawn),
     * null = both ways, fainter (nothing drawn yet); `at`: the pointer tile
     */
    show(runs: readonly WallRun[], only: boolean | null, at: Cell, overlap: number, gap: number): void {
        const key = `${runs.map((r) => `${r.horizontal ? 'h' : 'v'}${r.line},${r.lo},${r.hi}`).join(';')}|${only}|${at.col},${at.row}`;
        if (key === this.key) return;
        this.key = key;
        const seen = new Set<string>();
        let n = 0;
        (this.mesh.material as MeshBasicMaterial).opacity = ZONE_OPACITY * (only === null ? 0.55 : 1);
        for (const r of runs) {
            if (only !== null && r.horizontal !== only) continue;
            // (a wall may overlap this one by `overlap` tiles at either end)
            const lo = r.lo + overlap;
            const hi = r.hi - overlap;
            for (let along = lo; along <= hi; along++) {
                for (let off = 1; off <= gap; off++) {
                    for (const side of [-1, 1]) {
                        const col = r.horizontal ? along : r.line + side * off;
                        const row = r.horizontal ? r.line + side * off : along;
                        if (col < 0 || row < 0 || col >= this.map.cols || row >= this.map.rows) continue;
                        const d = Math.hypot(col - at.col, row - at.row);
                        if (d > SHOW_RADIUS || n >= MAX_TILES) continue;
                        const k = `${col},${row}`;
                        if (seen.has(k)) continue;
                        seen.add(k);
                        const c = this.map.cellCenter(col, row);
                        // smaller toward the edge of the shown circle
                        const size = Math.max(0.15, Math.min(1, (SHOW_RADIUS - d) / 6));
                        _m.makeScale(size, 1, size).setPosition(c.x, worldHeightAt(c.x, c.z) + 0.06, c.z);
                        this.mesh.setMatrixAt(n++, _m);
                    }
                }
            }
        }
        this.mesh.count = n;
        this.mesh.visible = n > 0;
        this.mesh.instanceMatrix.needsUpdate = true;
    }

    hide(): void {
        if (!this.mesh.visible && this.key === '') return;
        this.key = '';
        this.mesh.count = 0;
        this.mesh.visible = false;
    }

    dispose(): void {
        this.scene.remove(this.mesh);
        (this.mesh.material as MeshBasicMaterial).dispose();
        this.mesh.geometry.dispose();
    }
}
