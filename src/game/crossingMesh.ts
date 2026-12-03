import { BoxGeometry, Group, Mesh, MeshStandardMaterial, type Object3D } from 'three';

/** what a way over a wall looks like: a ladder on the attacker's side, or a rolling tower's bridge (render only) */

const unitBox = new BoxGeometry(1, 1, 1);
const wood = new MeshStandardMaterial({ color: 0x8a6238, roughness: 0.9, metalness: 0 });

export const CROSSING_MESH = 'wall-crossing';

function beam(parent: Group, w: number, h: number, d: number, x: number, y: number, z: number): void {
    const m = new Mesh(unitBox, wood);
    m.scale.set(w, h, d);
    m.position.set(x, y, z);
    m.castShadow = true;
    parent.add(m);
}

/** a ladder `length` long standing at the origin, its foot there */
function ladder(length: number): Group {
    const g = new Group();
    for (const side of [-1, 1]) beam(g, 0.14, length, 0.14, side * 0.5, length / 2, 0);
    for (let y = 0.5; y < length; y += 0.65) beam(g, 1, 0.1, 0.1, 0, y, 0);
    return g;
}

/** The ladder at a wall: its foot at the origin, its top `rise` up and `run` along local +z, where the wall is. */
export function buildLadder(run: number, rise: number): Group {
    const g = new Group();
    g.name = CROSSING_MESH;
    const l = ladder(Math.hypot(run, rise) + 0.5);
    l.rotation.x = Math.atan2(run, rise);
    g.add(l);
    g.userData.lean = l.rotation.x;
    return g;
}

/** the ladder's pose: `up` 1 = it leans on the wall, 0 = it lies on the ground away from it */
export function poseLadder(g: Group, up: number): void {
    const lean = g.userData.lean as number;
    g.children[0]!.rotation.x = lean + (-Math.PI / 2 - lean) * (1 - up);
    g.children[0]!.position.y = 0.15 * (1 - up);
}

/** a carried ladder's size for a unit this wide */
export const carriedLadderSize = (radius: number): number => Math.min(1.6, Math.max(1, radius / 0.6));

const CARRIED_MESH = 'carried-ladder';

/**
 * A pack's ladder on one member's back (`mech` is a child of `view`); `lying` = he died, it lies
 * where he fell; null = the pack carries none (any more).
 */
export function showCarriedLadder(view: Group, mech: Object3D | null, size = 1, lying = false): void {
    let g = view.userData.carriedLadder as Group | undefined;
    if (!mech) {
        if (g) g.visible = false;
        return;
    }
    if (!g) {
        g = new Group();
        g.name = CARRIED_MESH;
        const l = ladder(3);
        l.position.y = -1.5;
        g.add(l);
        g.rotation.order = 'YXZ';
        view.userData.carriedLadder = g;
        view.add(g);
    }
    g.visible = mech.visible || lying;
    g.scale.setScalar(0.75 * size);
    if (lying) {
        // (it stays where it was let go)
        g.rotation.x = Math.PI / 2;
        g.rotation.z = 0;
        g.position.y = mech.position.y + 0.15;
        return;
    }
    const yaw = mech.rotation.y;
    const back = 0.55 * size; // he faces -z
    g.position.set(mech.position.x + Math.sin(yaw) * back, mech.position.y + 1.15 * size, mech.position.z + Math.cos(yaw) * back);
    g.rotation.set(0, yaw, 0.45);
}

/** a bridge `length` long, hinged at the origin: rotation.x = 0 lies level toward +z, -π/2 stands up */
export function buildBridge(length: number): Group {
    const g = new Group();
    g.name = CROSSING_MESH;
    g.rotation.order = 'YXZ'; // tilts about its hinge, whichever way it faces
    beam(g, 3.9, 0.2, length, 0, 0, length / 2);
    for (const side of [-1, 1]) beam(g, 0.16, 0.5, length, side * 1.9, 0.25, length / 2);
    return g;
}
