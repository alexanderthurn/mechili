import { detCos, detSin } from './detMath';

/**
 * The shape a flamethrower's flame burns ({@link UnitType.flame}) — shared by the sim (what
 * takes damage) and the render (dragonFx's jet), so the hit units are exactly the ones the
 * flames touch: a strip from the snout to where the flame comes down, widening from
 * {@link FLAME_MOUTH_R} to the landing radius, and a round splash around the landing spot
 * (the unit's splashRadius, at least the landing radius). Deterministic.
 */
export const FLAME_MOUTH_R = 0.3;

/**
 * How fast the flame runs out from the mouth (world units/s along the ground): the render's
 * puffs fly at it, and the sim burns each spot with what left the mouth that long ago.
 */
export const FLAME_JET_SPEED = 32;

/** how wide (half-width) the flame is where it comes down, `dist` out from the unit's centre */
export function flameLandRadius(halfAngleDeg: number, dist: number): number {
    const a = (halfAngleDeg * Math.PI) / 180;
    return (detSin(a) / detCos(a)) * dist;
}

/** the splash around the landing spot: the unit's splashRadius, never smaller than the flame there */
export function flameSplashRadius(splashRadius: number, landR: number): number {
    return Math.max(splashRadius, landR);
}

/**
 * Whether a target `along` the jet's line from the unit's centre and `across` it (its
 * distance from that line), of radius `r`, is in the flame: snout at `snout`, landing spot at
 * `land` (both from the centre), landing half-width `landR`. `splash`: 'strip' = in the jet
 * itself, 'splash' = only in the round splash (`splashR`, see flameSplashRadius), null = neither.
 */
export function inFlame(
    along: number,
    across: number,
    r: number,
    snout: number,
    land: number,
    landR: number,
    splashR: number,
): 'strip' | 'splash' | null {
    if (along >= snout - r && along <= land) {
        const k = Math.max(0, (along - snout) / Math.max(land - snout, 1e-6));
        if (across <= FLAME_MOUTH_R + (landR - FLAME_MOUTH_R) * k + r) return 'strip';
    }
    const da = along - land;
    return da * da + across * across <= (splashR + r) * (splashR + r) ? 'splash' : null;
}

/** a flamethrower on a static model (no AttackNode — the dragon on the spell's mesh): its mouth this far ahead of its centre, × meshScale (sim and render) */
export const STATIC_MOUTH_AHEAD = 0.55;
