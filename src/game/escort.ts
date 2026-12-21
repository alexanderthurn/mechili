/**
 * Escort: a siege tower or ram (UnitType.escort) takes the packs of its seat standing within a
 * circle round it along — they keep their place round it, at its pace, instead of running ahead to the stone,
 * and go over (the tower's bridge) or through (the ram's breach) once it is there. The circle's
 * size is the owner's switch on the engine (Unit.escortStep, the setEscort action): off, then
 * three sizes. The deployment shows it (placement); the battle (sim) takes the packs along.
 * Pure: the sim and the deployment ask the same question with the same answer.
 */
import type { Unit } from './units';

/** the escort's colour: its circle on the ground and the glow its packs pulse with (deployment) */
export const ESCORT_COLOR = 0x6bff5a;
/** the pale peak of that pulse (the circle blinks between the two, in step with the packs) */
export const ESCORT_COLOR_BRIGHT = 0xd2ffc0;
/** the pulse's beat (rad/s) — the packs' glow and the circle's blink share it */
export const ESCORT_PULSE_RATE = 6;

/** the circle's radius per step (Unit.escortStep), world units: off, then 3, 5 and 7 cells */
export const ESCORT_RADII = [0, 12, 20, 28] as const;

/** the next step of the switch (back to off after the biggest) */
export function nextEscortStep(step: number): number {
    return (step + 1) % ESCORT_RADII.length;
}

/** the circle round this engine (0 = it takes nobody along) */
export function escortRadius(u: Unit): number {
    return u.type.escort ? (ESCORT_RADII[u.escortStep] ?? 0) : 0;
}

/**
 * Can `u` follow the engine `host`: a ground pack of the same seat that walks (no flyer, engine,
 * building or post) — any size: what can't cross by a tower goes its own way once it docks.
 */
export function mayEscort(host: Unit, u: Unit): boolean {
    if (u === host || u.seat !== host.seat || u.team !== host.team) return false;
    const t = u.type;
    if (t.escort || t.structure || t.extra || t.vehicle || t.flying || t.freeFlight || t.strafe || t.boat || t.wallCrawler) return false;
    if (u.pinnedY != null || u.summoned || u.consumed || u.destroyed) return false;
    return true;
}

/**
 * Each following pack's engine: the nearest one whose circle holds the pack's centre. `posOf`:
 * where a pack stands (the deployment: where a carried one would land), else its world spot.
 */
export function escortHosts(units: readonly Unit[], posOf: (u: Unit) => { x: number; z: number } = (u) => u.world): Map<Unit, Unit> {
    const out = new Map<Unit, Unit>();
    const hosts = units.filter((h) => escortRadius(h) > 0 && !h.consumed && !h.destroyed);
    if (hosts.length === 0) return out;
    for (const u of units) {
        let best: Unit | null = null;
        let bestD = Infinity;
        const at = posOf(u);
        for (const h of hosts) {
            if (!mayEscort(h, u)) continue;
            const r = escortRadius(h);
            const hat = posOf(h);
            const dx = at.x - hat.x;
            const dz = at.z - hat.z;
            const d2 = dx * dx + dz * dz;
            // (a tie: the lower id — the same on every peer, whatever order the units came in)
            if (d2 <= r * r && (d2 < bestD || (d2 === bestD && best !== null && h.id < best.id))) {
                best = h;
                bestD = d2;
            }
        }
        if (best) out.set(u, best);
    }
    return out;
}
