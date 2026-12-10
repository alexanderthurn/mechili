/**
 * The 'islands' terrain's sea world — everything the scenery adds for it, in one place:
 * the open sea out to the horizon (its floor, depth fade, swell), the islands out past the
 * board (part of the outer ground's relief), and the far mainland on the horizon.
 *
 * Purely visual: the board's own relief (BattleMap.islandsHeightAt) is what the sim walks.
 * Scenery holds one {@link SeaWorld} when the shape is a sea shape and calls into it at a
 * handful of hooks; with any other shape none of this runs.
 */
import { BufferAttribute, BufferGeometry, Color, DoubleSide, Group, Mesh, MeshBasicMaterial, PlaneGeometry } from 'three';
import { makeValueNoise, mulberry32 } from './map';

function smooth01(t: number): number {
    const x = t < 0 ? 0 : t > 1 ? 1 : t;
    return x * x * (3 - 2 * x);
}

/** how far past the board the outer ground reaches at sea (before OUTER_SCALE): the far island lies out there */
export const SEA_REACH = 1900;
/** the open sea's floor past the outer ground (as deep as the outer ground ends, ~−52) */
const SEA_FLOOR_Y = -54;
const SEA_FLOOR_COLOR = new Color(0x123447);
/** the mainland band's radius on the sky group (inside the sky dome's 850) */
const MAINLAND_R = 800;
/** what the far mainland's haze leans to (blended into the horizon colour) */
const MAINLAND_TINT = new Color(0x5d6b78);
/** what the sky below the horizon leans to */
const SEA_HORIZON_TINT = new Color(0x2f6f96);

/**
 * Water fragment shader: the open water closes over its floor with depth — the bed shows
 * through the shallows by the coasts, the deep is the water's own colour whatever lies under
 * it — and fades out far off before the far plane cuts it (into the sky's sea colour).
 */
export const SEA_DEPTH_SNIPPET = `
	{
		float sDepth = texture2D(uLakeDepthTex, (vWaterWorld.xz + uLakeDepthSpan) / (2.0 * uLakeDepthSpan)).r * 8.0;
		// shut by ~4 m: every board edge lies deeper (the back coast is close to it), so no bed
		// shows through on either side of it (the board's and the outer ground's are not alike)
		diffuseColor.a = max(diffuseColor.a, smoothstep(1.2, 4.0, sDepth) * (1.0 - smoothstep(0.0, 0.6, uFreeze)));
		diffuseColor.a *= 1.0 - smoothstep(uSeaFar * 0.6, uSeaFar * 0.92, length(vWaterWorld - cameraPosition));
	}`;
export const SEA_FRAGMENT_DECLS = 'uniform float uSeaFar;\n';

/**
 * Water normals: a long swell under the ripples — the same wave pattern four times as big
 * and slower (regular wave trains read as bands and arcs), faint by the islands and growing
 * toward the horizon.
 */
export const SEA_SWELL_SNIPPET = `
	{
		float sFar = smoothstep(150.0, 1300.0, length(vWaterWorld.xz));
		wGrad += waterWaveGrad(vWaterWorld.xz * 0.25 + vec2(41.7, 13.3), uWaterTime * 0.35) * mix(0.15, 0.6, sFar);
	}`;

/**
 * Water vertex shader (high, ultra): the real swell — three long wave trains, their phase bent
 * by a slow wobble, flat out to ~800 wu (islands, beaches and surf stay where they are) and up
 * to about ±2 × SEA_SWELL_HEIGHT toward the horizon. Object space is world space here.
 */
const SEA_SWELL_HEIGHT = 3.2;
const SEA_SWELL_VERTEX_DECLS = `
uniform float uWaterTime;
float seaSwell(vec2 p, float t, out vec2 grad) {
	float amp = ${SEA_SWELL_HEIGHT.toFixed(2)} * smoothstep(800.0, 1900.0, length(p));
	float wob = sin(p.x * 0.0031 + p.y * 0.0019) * 2.0 + sin(p.y * 0.0043 - p.x * 0.0013) * 1.5;
	vec2 d1 = vec2(0.89, 0.45);
	vec2 d2 = vec2(0.55, 0.83);
	vec2 d3 = vec2(0.98, -0.18);
	float k1 = 6.2831 / 140.0;
	float k2 = 6.2831 / 95.0;
	float k3 = 6.2831 / 60.0;
	float a1 = dot(d1, p) * k1 + wob - t * 0.62;
	float a2 = dot(d2, p) * k2 + wob * 0.6 - t * 0.78;
	float a3 = dot(d3, p) * k3 + wob * 1.4 - t * 1.0;
	float h = sin(a1) + 0.6 * sin(a2) + 0.35 * sin(a3);
	grad = amp * (d1 * k1 * cos(a1) + d2 * k2 * 0.6 * cos(a2) + d3 * k3 * 0.35 * cos(a3));
	return amp * h;
}
`;

/** bend the water's vertex shader (with vWaterWorld already declared) into the swell */
export function injectSeaSwell(vertexShader: string): string {
    return (SEA_SWELL_VERTEX_DECLS + vertexShader)
        .replace(
            '#include <beginnormal_vertex>',
            `#include <beginnormal_vertex>
	vec2 swellGrad;
	float swellH = seaSwell(position.xz, uWaterTime, swellGrad);
	objectNormal = normalize(vec3(-swellGrad.x, 1.0, -swellGrad.y));`,
        )
        .replace(
            '#include <begin_vertex>',
            `#include <begin_vertex>
	transformed.y += swellH;`,
        );
}

/**
 * The swelling water's mesh: a disc of rings round the board's middle, close together near the
 * islands and further apart out to `radius`. Lies flat in xz, facing up; uv as a plane
 * `2 × radius` wide.
 */
export function seaWaterGeometry(radius: number): BufferGeometry {
    const SEGS = 192;
    const rings: number[] = [0];
    // even 25 wu out to 450 (flat there anyway), then growing steps to the rim
    for (let r = 25; r < 450; r += 25) rings.push(r);
    for (let r = 450; r < radius; r *= 1.045) rings.push(r);
    rings.push(radius);
    const pos: number[] = [];
    const uv: number[] = [];
    for (const r of rings) {
        for (let j = 0; j <= SEGS; j++) {
            const a = (j / SEGS) * Math.PI * 2;
            const x = Math.cos(a) * r;
            const z = Math.sin(a) * r;
            pos.push(x, 0, z);
            uv.push(x / (2 * radius) + 0.5, 0.5 - z / (2 * radius));
        }
    }
    const index: number[] = [];
    const row = SEGS + 1;
    for (let i = 0; i < rings.length - 1; i++) {
        for (let j = 0; j < SEGS; j++) {
            const a = i * row + j;
            const b = a + 1;
            const c = a + row;
            const d = c + 1;
            index.push(a, b, c, b, d, c);
        }
    }
    const normal = new Float32Array(pos.length);
    for (let k = 1; k < normal.length; k += 3) normal[k] = 1;
    const geo = new BufferGeometry();
    geo.setAttribute('position', new BufferAttribute(new Float32Array(pos), 3));
    geo.setAttribute('normal', new BufferAttribute(normal, 3));
    geo.setAttribute('uv', new BufferAttribute(new Float32Array(uv), 2));
    geo.setIndex(index);
    return geo;
}

type Island = { x: number; z: number; r: number; peak: number; ph: number };

export class SeaWorld {
    /** the camera's far plane — the water fades out before it (a shader uniform) */
    readonly farUniform = { value: 1100 };
    private readonly islands: Island[] = [];
    private readonly noise: (x: number, z: number) => number;
    private mainlandMaterials: MeshBasicMaterial[] = [];

    /**
     * @param relief the board's relief sampler (it runs on past the board: the sea floor)
     * @param waterY the water table's height
     */
    constructor(
        private readonly seed: number,
        noise: (x: number, z: number) => number,
        private readonly relief: (x: number, z: number) => number,
        private readonly waterY: number,
    ) {
        this.noise = noise;
        // a small island nearer by, and one twice its size further out on another side
        const rng = mulberry32((seed ^ 0x51a7d) >>> 0);
        let angle = rng() * Math.PI * 2;
        for (let i = 0; i < 2; i++) {
            angle += Math.PI * (0.6 + rng() * 0.8);
            const big = i === 1;
            const dist = big ? 760 + rng() * 120 : 450 + rng() * 120;
            this.islands.push({
                x: Math.cos(angle) * dist,
                z: Math.sin(angle) * dist,
                r: (55 + rng() * 45) * (big ? 2 : 1),
                peak: (12 + rng() * 18) * (big ? 1.6 : 1),
                ph: rng() * 100,
            });
        }
    }

    /** the outer ground at sea: the board's relief running on (the sea floor), with the islands on it */
    groundAt(x: number, z: number): number {
        const a = this.relief(x, z);
        const b = this.islandY(x, z);
        // smooth max (a soft foot where an island meets the sea floor)
        const k = 4;
        const h = Math.min(1, Math.max(0, 0.5 + (0.5 * (b - a)) / k));
        return a + (b - a) * h + k * h * (1 - h);
    }

    /** an island's ground (very low far from any) */
    private islandY(x: number, z: number): number {
        let best = -1e9;
        for (const isl of this.islands) {
            const dx = x - isl.x;
            const dz = z - isl.z;
            const r = Math.sqrt(dx * dx + dz * dz);
            if (r > isl.r * 2.2) continue;
            const ux = r > 1e-6 ? dx / r : 1;
            const uz = r > 1e-6 ? dz / r : 0;
            const edge = isl.r * (0.75 + 0.5 * this.noise(ux * 1.4 + isl.ph, uz * 1.4 + isl.ph));
            const t = 1 - r / edge;
            const hills = 0.55 + 0.9 * this.noise(x / 26 + isl.ph, z / 26 - isl.ph);
            const s = t > 0 ? 1.0 + isl.peak * smooth01(t / 0.85) * smooth01(t / 0.85) * hills : 1.0 - 30 * smooth01(-t / 0.5);
            if (s > best) best = s;
        }
        return best + this.waterY;
    }

    /** the lakes' sand and gravel round the islands' water line (0..1), for the outer ground at height `h` */
    shoreAt(h: number): number {
        return 1 - smooth01(Math.abs(h - this.waterY - 0.2) / 1.6);
    }

    /**
     * Where a forest tree goes at sea: on an island's grass, about one in four (the counts are
     * made for a whole forest belt) — the rest under the open water, out of sight.
     */
    forestSpot(rng: () => number, ok: (x: number, z: number) => boolean, ground: (x: number, z: number) => number, outOfSight: { x: number; z: number }): { x: number; z: number } {
        const isl = this.islands[Math.floor(rng() * this.islands.length)];
        if (isl && rng() < 0.28) {
            for (let attempt = 0; attempt < 40; attempt++) {
                const a = rng() * Math.PI * 2;
                const r = Math.sqrt(rng()) * isl.r;
                const x = isl.x + Math.cos(a) * r;
                const z = isl.z + Math.sin(a) * r;
                if (!ok(x, z)) continue;
                if (ground(x, z) > this.waterY + isl.peak * 0.85) continue;
                return { x, z };
            }
        }
        return outOfSight;
    }

    /** a dark floor under the open water past the outer ground, so nothing shows through it */
    createFloor(size: number): Mesh {
        const geometry = new PlaneGeometry(size, size);
        geometry.rotateX(-Math.PI / 2);
        const mesh = new Mesh(geometry, new MeshBasicMaterial({ color: SEA_FLOOR_COLOR }));
        mesh.position.y = SEA_FLOOR_Y;
        return mesh;
    }

    /** the sky dome's gradient below the horizon: the haze at the line, the sea's colour lower down */
    paintSkyBelowHorizon(grad: CanvasGradient, horizon: string): void {
        grad.addColorStop(0.505, new Color(horizon).lerp(SEA_HORIZON_TINT, 0.1).getStyle());
        const sea = new Color(horizon).lerp(SEA_HORIZON_TINT, 0.35).getStyle();
        grad.addColorStop(0.6, sea);
        grad.addColorStop(1, sea);
    }

    /**
     * The mainland hundreds of kilometres off — rings on the sky group (centred on the eye,
     * see Scenery.update) standing on the horizon, their tops a hazy silhouette in two layers:
     * long mountain ranges far behind (paler, up to a degree and a half), and low coastland
     * before them (darker, a fraction of a degree), open sea in the gaps. Pushed to the back of
     * the depth range: whatever is nearer covers them.
     */
    createMainland(horizon: string | number): Group {
        const group = new Group();
        const noise = makeValueNoise((this.seed ^ 0x77d1) >>> 0);
        const SEGS = 2048;
        const deg = (MAINLAND_R * Math.PI) / 180; // world units for one degree up at the band
        /** fractal noise round the horizon: `scale` features per turn at the first octave */
        const fbm = (a: number, scale: number, octaves: number, off: number, ridged: boolean): number => {
            let sum = 0;
            let amp = 0.5;
            let norm = 0;
            let f = scale;
            for (let o = 0; o < octaves; o++) {
                const v = noise(Math.cos(a) * f + off + o * 17.3, Math.sin(a) * f + off * 0.7 + o * 31.1);
                sum += (ridged ? 1 - Math.abs(v * 2 - 1) : v) * amp;
                norm += amp;
                amp *= 0.5;
                f *= 2.1;
            }
            return sum / norm;
        };
        const band = (heightAt: (a: number) => number, order: number): MeshBasicMaterial => {
            const pos: number[] = [];
            for (let j = 0; j <= SEGS; j++) {
                const a = (j / SEGS) * Math.PI * 2;
                const cx = Math.cos(a) * MAINLAND_R;
                const cz = Math.sin(a) * MAINLAND_R;
                // from just under the horizon (no hairline of sky under the coast) up to its top;
                // no land, no strip (or it draws a dark hairline along the horizon)
                const top = Math.max(0, heightAt(a)) * deg;
                pos.push(cx, top, cz, cx, top > 0 ? -0.04 * deg : 0, cz);
            }
            const index: number[] = [];
            for (let j = 0; j < SEGS; j++) {
                const t0 = j * 2;
                index.push(t0, t0 + 1, t0 + 2, t0 + 1, t0 + 3, t0 + 2);
            }
            const geo = new BufferGeometry();
            geo.setAttribute('position', new BufferAttribute(new Float32Array(pos), 3));
            geo.setIndex(index);
            const material = new MeshBasicMaterial({ side: DoubleSide, fog: false, depthWrite: false });
            // at the very back of the depth range: an island in front covers it, whatever the draw order
            material.onBeforeCompile = (shader) => {
                shader.vertexShader = shader.vertexShader.replace(
                    '#include <project_vertex>',
                    '#include <project_vertex>\n\tgl_Position.z = gl_Position.w * 0.99999;',
                );
            };
            material.customProgramCacheKey = () => 'mainland-far';
            const mesh = new Mesh(geo, material);
            mesh.renderOrder = order; // after the sky (−2) and its stars (−1)
            mesh.frustumCulled = false;
            group.add(mesh);
            return material;
        };
        const landAt = (a: number, from: number, width: number) => smooth01((fbm(a, 1.3, 2, 5.5, false) - from) / width);
        // far: long ranges — ridged noise, crests running on for many degrees
        const far = band((a) => landAt(a, 0.42, 0.12) * (0.25 + 1.3 * fbm(a, 2.2, 5, 41.7, true) ** 3), -0.6);
        // near: low coastland in front of the ranges, a little wider than them
        const near = band((a) => landAt(a, 0.38, 0.1) * (0.1 + 0.35 * fbm(a, 6.0, 4, 88.2, false)) - 0.05, -0.5);
        this.mainlandMaterials = [far, near];
        this.tintMainland(horizon);
        return group;
    }

    /** the far land is the horizon's haze: the ranges paler (further), the coast darker */
    tintMainland(horizon: string | number): void {
        const [far, near] = this.mainlandMaterials;
        far?.color.set(horizon).lerp(MAINLAND_TINT, 0.24);
        near?.color.set(horizon).lerp(MAINLAND_TINT, 0.42);
    }
}
