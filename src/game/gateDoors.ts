import { Box3, Vector3, type Object3D } from 'three';
import { GATE_GRILLE, GATE_LEAVES } from './gateBuild';
import type { Actor } from './sim';
import type { Unit } from './units';

/**
 * A gate's moving parts (render-only), in battle. A wooden gate's two leaves swing outward while the
 * sim has it open (below), as the stone ones do. A stone gate's portcullis goes up out of the top, fast, while the sim has
 * the gate open (Actor.gateOpen: one of its side's walkers at it, a moment after the last, or
 * someone in the doorway; then the enemy passes too). For huge units its two stone leaves (the
 * model's `doorLeft` / `doorRight`, hung at the towers) swing outward — toward the enemy — as far
 * as the sim has them (Actor.gateLift), and shut again with a small rebound. All shut outside
 * battle. Tweak live:
 * - openS / closeS: seconds the wooden leaves take to swing open / shut
 * - grilleUpS / grilleDownS: seconds the portcullis takes up / down
 * - angleDeg: how far a leaf opens (how long a stone one takes is the sim's: GATE_STONE_OPEN_S, _CLOSE_S)
 * - bounce: the rebound when the leaves meet, × angleDeg; bounceS its length
 */
export const GATE_DOORS = {
    openS: 0.6,
    closeS: 1.2,
    grilleUpS: 0.6,
    grilleDownS: 0.5,
    angleDeg: 80,
    bounce: 0.02,
    bounceS: 0.3,
};

/** the leaves follow the sim's steps at most this fast (share of the way per second), so they move smoothly */
const FOLLOW = 0.6;

interface GateState {
    /** the portcullis, 0 down … 1 up */
    grille: number;
    /** the leaves, 0 shut … 1 open (before easing) */
    open: number;
    /** seconds since the leaves met, while it rebounds */
    since: number;
}

const _box = new Box3();
const _a = new Vector3();
const _b = new Vector3();

export class GateDoors {
    private readonly state = new Map<Unit, GateState>();

    /** call every frame; `actors` null outside battle (all shut at once) */
    update(units: readonly Unit[], actors: readonly Actor[] | null, dt: number): void {
        for (const u of units) {
            if (!u.type.wall?.gate) continue;
            let s = this.state.get(u);
            if (!s) {
                s = { grille: 0, open: 0, since: Infinity };
                this.state.set(u, s);
            }
            const gate = actors && !u.destroyed ? actors.find((a) => a.unit === u) : undefined;
            if (!gate) {
                s.grille = 0;
                s.open = 0;
                s.since = Infinity;
            } else {
                const was = s.open;
                if (u.stoneGateShown) {
                    const lift = gate.gateLift ?? 0;
                    s.open += Math.min(dt * FOLLOW, Math.max(-dt * FOLLOW, lift - s.open));
                } else if (gate.gateOpen) s.open = Math.min(1, s.open + dt / GATE_DOORS.openS);
                else s.open = Math.max(0, s.open - dt / GATE_DOORS.closeS);
                if (was > 0 && s.open <= 0) s.since = 0;
                else s.since += dt;
                // (up as long as the leaves aren't quite shut)
                if (gate.gateOpen || s.open > 0) s.grille = Math.min(1, s.grille + dt / GATE_DOORS.grilleUpS);
                else s.grille = Math.max(0, s.grille - dt / GATE_DOORS.grilleDownS);
            }
            this.pose(u, this.angle(s), s.grille);
        }
        for (const u of this.state.keys()) if (!units.includes(u)) this.state.delete(u);
    }

    /** the leaves' angle (radians): eased open, eased shut, then the rebound */
    private angle(s: GateState): number {
        const max = (GATE_DOORS.angleDeg * Math.PI) / 180;
        if (s.open > 0) {
            const t = s.open;
            // in-out: a heavy leaf gets going, then settles
            return max * t * t * (3 - 2 * t);
        }
        if (s.since < GATE_DOORS.bounceS) return max * GATE_DOORS.bounce * Math.sin((Math.PI * s.since) / GATE_DOORS.bounceS);
        return 0;
    }

    /** turn each member's leaves to `angle`, outward (away from the gate's back), its portcullis at `grille` */
    private pose(u: Unit, angle: number, grille: number): void {
        // the enemy's side: against its back (see the wall posts)
        const frontX = -Math.sin(u.facing);
        const frontZ = -Math.cos(u.facing);
        // up it starts fast and settles; down it falls
        const up = 1 - (1 - grille) * (1 - grille);
        for (const m of u.members) {
            for (const name of GATE_LEAVES) {
                const leaf = m.mesh.getObjectByName(name);
                if (!leaf) continue;
                // which way is out: worked out again whenever the gate was turned since
                if (leaf.userData.gateSignFacing !== u.facing) {
                    leaf.userData.gateSign = outwardSign(leaf, frontX, frontZ);
                    leaf.userData.gateSignFacing = u.facing;
                }
                const y = (leaf.userData.gateSign as number) * angle;
                if (leaf.rotation.y !== y) leaf.rotation.y = y;
                for (const part of leaf.children) {
                    if (part.name === GATE_GRILLE) part.position.y = up * (part.userData.lift as number);
                }
            }
        }
    }
}

/** which way a leaf turns toward (frontX, frontZ): try a small turn and see where its middle goes */
function outwardSign(leaf: Object3D, frontX: number, frontZ: number): number {
    const was = leaf.rotation.y;
    leaf.rotation.y = 0;
    leaf.updateMatrixWorld(true);
    _box.setFromObject(leaf).getCenter(_a);
    leaf.rotation.y = 0.1;
    leaf.updateMatrixWorld(true);
    _box.setFromObject(leaf).getCenter(_b);
    leaf.rotation.y = was;
    leaf.updateMatrixWorld(true);
    return (_b.x - _a.x) * frontX + (_b.z - _a.z) * frontZ >= 0 ? 1 : -1;
}
