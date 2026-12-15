/**
 * Frost under a strong sun: nearly white, it glares on a clear day. The stronger the sun, the darker
 * and bluer the frost on the ground (map.ts) and on buildings (buildingHazard.ts); under snow clouds
 * and at night it stays as it is. Render-only leaf module (one uniform for both).
 */

/** sun intensity where the dimming starts, and where it is full (a clear day is ~2, snowfall ~0.75) */
const SUN_FROM = 0.95;
const SUN_FULL = 2.0;

/** 0 = frost as painted … 1 = full summer sun */
export const frostSunUniform = { value: 0 };

/** once per frame, with the sun as it shines now */
export function updateFrostSun(sunIntensity: number): void {
    frostSunUniform.value = Math.min(1, Math.max(0, (sunIntensity - SUN_FROM) / (SUN_FULL - SUN_FROM)));
}

/** what the frost's colour is multiplied by (needs `uniform float uFrostSun`) */
export const FROST_SUN_GLSL = 'mix(vec3(1.0), vec3(0.5, 0.64, 0.8), uFrostSun)';
