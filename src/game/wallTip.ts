import { BufferGeometry, DoubleSide, Float32BufferAttribute, Mesh, MeshBasicMaterial, MeshLambertMaterial, Vector3, type Material, type Scene } from 'three';
import { CELL, worldHeightAt, type BattleMap, type Cell } from './map';
import type { Unit } from './units';
import { standsAt } from './wallJoins';
import { wallEnds } from './wallSnap';

/**
 * The wall in hand, not yet whole: one tower on a tile, and from it as much
 * wall as was drawn so far, its other tower at the growing end. One ordinary
 * preview Unit, cut to length (Unit.wallCut). See-through while it would not be
 * built, in stone once it is a whole piece. Render-only.
 */

const END_TOWERS = ['left', 'right'] as const;
const SECTION_PREFIX = 'center';
/** shorter than this (tiles) only the tower(s) show */
const MIN_WALL = 0.45;

/** how a piece looks that is too short to be built yet. Tweak live */
export const WALL_SKETCH = { color: 0xdfe8f2, opacity: 0.34 } as const;
let sketch: Material | null = null;

const _p = new Vector3();

/** see-through (not built), or its own stone and timber again */
function setSketched(root: Mesh['parent'], on: boolean): void {
    root?.traverse((o) => {
        const mesh = o as Mesh;
        if (!mesh.isMesh) return;
        const home = mesh.userData.sketchHome as Material | undefined;
        if (on === !!home) return;
        if (on) {
            sketch ??= new MeshLambertMaterial({ color: WALL_SKETCH.color, transparent: true, opacity: WALL_SKETCH.opacity });
            mesh.userData.sketchHome = mesh.material;
            // (another material than its own: it draws itself, not in the walls' batches)
            mesh.material = sketch;
        } else {
            mesh.material = home!;
            delete mesh.userData.sketchHome;
        }
        mesh.castShadow = !on;
    });
}

export interface WallTipPose {
    /** the whole piece it is part of */
    anchor: Cell;
    rotated: boolean;
    flipped: boolean;
    /** the tile it grows from */
    from: Cell;
    /** tiles of it there are (0: just the tower) */
    length: number;
    /** its first tower too (not where a wall before it has one) */
    startTower: boolean;
    /** too short yet, it would not be built: see-through */
    sketched: boolean;
}

export function poseWallTip(unit: Unit, map: BattleMap, pose: WallTipPose): void {
    const fp = pose.rotated ? { cols: unit.type.footprint.rows, rows: unit.type.footprint.cols } : unit.type.footprint;
    const step = Math.max(fp.cols, fp.rows) - 1;
    const cells = wallEnds(pose.anchor, fp);
    const start = cells[0].col === pose.from.col && cells[0].row === pose.from.row ? 0 : 1;
    const length = Math.min(step, Math.max(0, pose.length));
    unit.wallCut = { end: start === 0 ? 1 : 0, by: (step - length) * CELL };
    const center = map.areaCenter(pose.anchor, fp.cols, fp.rows);
    if (
        unit.cell.col !== pose.anchor.col ||
        unit.cell.row !== pose.anchor.row ||
        unit.rotated !== pose.rotated ||
        unit.flipped !== pose.flipped ||
        unit.world.distanceToSquared(center) > 1e-6
    ) {
        unit.moveTo(pose.anchor, center);
        unit.setWallTurn(pose.rotated, pose.flipped);
    }
    unit.view.visible = true;
    unit.view.position.copy(unit.world);
    unit.view.updateMatrixWorld(true);
    const ends = cells.map((c) => map.areaCenter(c, 1, 1));
    const inward = ends[start]!.clone().sub(ends[1 - start]!).normalize().multiplyScalar(unit.wallCut.by);
    for (const m of unit.members) {
        setSketched(m.mesh, pose.sketched);
        for (const name of END_TOWERS) {
            const tower = m.mesh.getObjectByName(name);
            if (!tower?.parent) continue;
            // (its own place: wallJoins keeps it under the same name)
            const base = (tower.userData.joinBase as number[] | undefined) ?? tower.position.toArray();
            tower.userData.joinBase = base;
            tower.position.fromArray(base);
            tower.scale.setScalar(1);
            tower.updateMatrixWorld(true);
            standsAt(tower, _p);
            const end = _p.distanceToSquared(ends[0]!) <= _p.distanceToSquared(ends[1]!) ? 0 : 1;
            if (end === start) {
                tower.visible = pose.startTower;
                continue;
            }
            tower.visible = length > MIN_WALL;
            tower.getWorldPosition(_p).add(inward);
            tower.position.copy(tower.parent.worldToLocal(_p));
            tower.updateMatrixWorld(true);
        }
        m.mesh.traverse((o) => {
            if (o.name.startsWith(SECTION_PREFIX)) o.visible = length > MIN_WALL;
        });
    }
    unit.seatMembers(unit.world.x, unit.world.z);
}

/** the arrows on the ground before a drawn wall's front. Tweak live: size, `out` (from the tiles' middle line), `travel` */
export const WALL_ARROW = { size: 1.25, out: 3.5, travel: 0.5, hz: 0.9, color: 0xffd04a, opacity: 0.9 } as const;

export class WallArrows {
    private readonly arrows: Mesh[] = [];
    private readonly geometry = new BufferGeometry();
    private readonly material = new MeshBasicMaterial({
        color: WALL_ARROW.color,
        transparent: true,
        opacity: WALL_ARROW.opacity,
        side: DoubleSide,
        // seen through the wall too, from behind it
        depthTest: false,
        depthWrite: false,
    });
    private used = 0;

    constructor(private readonly scene: Scene) {
        // a chevron looking down −z, as a wall at yaw 0
        this.geometry.setAttribute('position', new Float32BufferAttribute([0, 0, -1, -1, 0, 0.6, 0, 0, 0.1, 0, 0, -1, 0, 0, 0.1, 1, 0, 0.6], 3));
    }

    begin(): void {
        this.used = 0;
    }

    /** one at a wall's middle (x, z), its front looking down (−sin yaw, −cos yaw) */
    add(x: number, z: number, yaw: number, timeSeconds: number): void {
        let arrow = this.arrows[this.used];
        if (!arrow) {
            arrow = new Mesh(this.geometry, this.material);
            arrow.renderOrder = 11;
            arrow.scale.setScalar(WALL_ARROW.size);
            this.scene.add(arrow);
            this.arrows.push(arrow);
        }
        this.used++;
        const out = WALL_ARROW.out + WALL_ARROW.travel * (0.5 + 0.5 * Math.sin(timeSeconds * Math.PI * 2 * WALL_ARROW.hz));
        const ax = x - Math.sin(yaw) * out;
        const az = z - Math.cos(yaw) * out;
        arrow.position.set(ax, worldHeightAt(ax, az) + 0.4, az);
        arrow.rotation.y = yaw;
        arrow.visible = true;
    }

    /** hides the ones not set since {@link begin} */
    end(): void {
        for (let i = this.used; i < this.arrows.length; i++) this.arrows[i]!.visible = false;
    }

    hide(): void {
        this.begin();
        this.end();
    }

    dispose(): void {
        for (const a of this.arrows) this.scene.remove(a);
        this.arrows.length = 0;
        this.geometry.dispose();
        this.material.dispose();
    }
}
