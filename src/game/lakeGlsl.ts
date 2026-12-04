/**
 * GLSL shared by the two ground shaders that draw lake beds: the outer meadow's
 * (scenery.ts) and the board's (map.ts), so painted water on the board has the
 * same foam and caustics as the lakes around it.
 */

/** the water table (scenery WATER_LEVEL_Y): ground below it lies under water */
export const LAKE_WATER_Y = -1.1;

/**
 * The lake effects' clock and how frozen the water is — set by the scenery each
 * frame, read by the board's ground shader too.
 */
export const lakeShared = {
    time: { value: 0 },
    freeze: { value: 0 },
};

/**
 * Shore foam for the ultra lake beds (meadow ground shader). Value noise gives
 * each stretch of coast its own rhythm; the foam line sits where the ground
 * meets the water table, moves up and down the bank with a slow surge, and
 * breaks up into flecks that drift. `depth` is water-table height minus ground
 * height (positive = under water).
 */
export const LAKE_FOAM_FNS_GLSL = `
float lfHash(vec2 p) {
	p = fract(p * vec2(233.34, 851.73));
	p += dot(p, p + 23.45);
	return fract(p.x * p.y);
}
float lfNoise(vec2 p) {
	vec2 i = floor(p);
	vec2 f = fract(p);
	vec2 u = f * f * (3.0 - 2.0 * f);
	return mix(mix(lfHash(i), lfHash(i + vec2(1.0, 0.0)), u.x),
		mix(lfHash(i + vec2(0.0, 1.0)), lfHash(i + vec2(1.0, 1.0)), u.x), u.y);
}
// how far ABOVE the static waterline the swash reaches right now (metres of
// height): about -0.09 (drawn back into the water) .. +0.25 (up the bank)
float lakeShoreSurge(vec2 p, float t) {
	float phase = lfNoise(p * 0.09) * 6.2831;
	return 0.08 + 0.17 * sin(t * 0.85 + phase);
}
// Caustics on the shallow bed: bright lines where two drifting noise fields
// cross (their difference is zero), at two scales — a moving net of light with
// no axis to line up on.
float lakeCaustics(vec2 p, float t) {
	float a = lfNoise(p * 0.85 + vec2(t * 0.16, t * 0.11));
	float b = lfNoise(p * 0.85 + vec2(17.3, 5.1) + vec2(-t * 0.13, t * 0.17));
	float r1 = 1.0 - smoothstep(0.0, 0.07, abs(a - b));
	float c = lfNoise(p * 1.7 + vec2(9.1, 9.1) + vec2(-t * 0.22, t * 0.15));
	float d = lfNoise(p * 1.7 + vec2(3.7, 21.9) + vec2(t * 0.19, t * 0.21));
	float r2 = 1.0 - smoothstep(0.0, 0.06, abs(c - d));
	return max(r1, r2 * 0.7);
}
float lakeFoam(vec2 p, float t, float depth, float surge) {
	// distance below the swash tip: 0 at the tip, positive on the water side
	float d = depth + surge;
	// the foam sits from the tip down a little way into the water
	float line = smoothstep(-0.02, 0.05, d) * (1.0 - smoothstep(0.10, 0.36, d));
	// flecks: two drifting noise layers, thresholded so the line reads as broken foam
	float n = 0.6 * lfNoise(p * 2.6 + vec2(t * 0.20, -t * 0.13)) + 0.4 * lfNoise(p * 6.4 + vec2(-t * 0.35, t * 0.22));
	float flecks = smoothstep(0.34, 0.62, n);
	// a thin bright edge right at the swash tip, unbroken
	float edge = (1.0 - smoothstep(0.0, 0.05, abs(d))) * 0.6;
	return clamp(line * flecks + edge, 0.0, 1.0);
}
`;
