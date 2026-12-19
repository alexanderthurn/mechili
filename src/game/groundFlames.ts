/**
 * Flames over burning ground (high / ultra): single flames that lick up out of the ground's
 * hot spots here and there, burn for about a second, tear off and go out.
 *
 * One instanced draw. A flame is written once, when it starts (where, when, how long, how big);
 * the shader does the rest from the clock. Colours are the ground's fire patches' (map.ts
 * FIRE_PATCHES_GLSL): crimson at the rim, glowing red, red-orange only in the heart. They cover
 * what is behind them in part instead of only adding light: red light added onto green grass
 * reads yellow. Visual only (may use Math.random).
 */
import {
    CustomBlending,
    InstancedBufferAttribute,
    InstancedBufferGeometry,
    Mesh,
    OneFactor,
    OneMinusSrcAlphaFactor,
    PlaneGeometry,
    ShaderMaterial,
    type Scene,
} from 'three';
import type { HazardField } from './fire';
import { fireHeatLeft, fireHotspot, groundSupportAt } from './map';
import type { FireVfxQuality } from './prefs';
import { WIND_GLSL, windStrengthUniform } from './wind';

/**
 * - perCell: flame clusters a burning cell (2 × 2 units) starts per second in a hot spot of a
 *   full blaze (less elsewhere)
 * - max: flames alight at once; a huge blaze thins out evenly instead of going past it
 * - size: × every flame's size
 * - burst: flames thrown up where fire lands
 */
const TIER: Partial<Record<FireVfxQuality, { perCell: number; max: number; size: number; burst: number }>> = {
    high: { perCell: 0.14, max: 420, size: 1, burst: 5 },
    ultra: { perCell: 0.3, max: 900, size: 1.12, burst: 9 },
};
const POOL = 900;
/** a flame's life (s): LIFE_MIN … LIFE_MIN + LIFE_VAR */
const LIFE_MIN = 1.7;
const LIFE_VAR = 1.4;
/** a flame's height (world units): mostly near the low end, a few tall ones */
const HEIGHT_MIN = 1.3;
const HEIGHT_VAR = 3;
/** a stream's splash flame lives this much of a normal life, so the crown stays at the impact */
const SPLASH_LIFE = 0.35;
/** flames per cluster: one leader, and up to this many smaller ones round its foot */
const FOLLOWERS = 2;
/** flames per cluster on average (for the cap) */
const CLUSTER_AVG = 1 + FOLLOWERS / 2;

const VERT = /* glsl */ `
    attribute vec4 aFlame; // foot x, y, z, born
    attribute vec4 aShape; // life, width, height, random
    attribute vec2 aLean; // how far its tip leans over (x, z), × its height
    uniform float uTime;
    varying vec2 vUv;
    varying float vAge;
    varying float vRnd;
    ${WIND_GLSL}
    void main() {
        vUv = uv;
        vRnd = aShape.w;
        vAge = (uTime - aFlame.w) / max(aShape.x, 0.001);
        if (vAge < 0.0 || vAge >= 1.0) {
            gl_Position = vec4(2.0, 2.0, 2.0, 1.0); // out: off the screen
            return;
        }
        // shoots up, then tears off the ground and narrows as it goes out
        float up = 0.3 + 0.7 * smoothstep(0.0, 0.4, vAge);
        float off = smoothstep(0.5, 1.0, vAge);
        float w = aShape.y * (0.6 + 0.4 * smoothstep(0.0, 0.25, vAge)) * (1.0 - 0.35 * off);
        float h = aShape.z * up;
        // upright, tipped part of the way toward the camera so it isn't squashed from above
        vec3 camRight = vec3(viewMatrix[0][0], viewMatrix[1][0], viewMatrix[2][0]);
        vec3 camUp = vec3(viewMatrix[0][1], viewMatrix[1][1], viewMatrix[2][1]);
        vec3 axis = normalize(mix(vec3(0.0, 1.0, 0.0), camUp, 0.45));
        vec3 world = aFlame.xyz + camRight * position.x * w + axis * (position.y + 0.22 * off) * h;
        // the tip leans with the wind (on the flames' own clock: the grass's runs on real time,
        // and kept them moving in a paused battle)
        world.xz += windDir() * min(windLean(aFlame.xz, uTime), 0.6) * position.y * position.y * h;
        world.xz += aLean * position.y * h;
        // a little toward the camera along the view ray, so the ground doesn't cut its foot
        vec4 mv = viewMatrix * vec4(world, 1.0);
        mv.xyz += normalize(-mv.xyz) * 0.7;
        gl_Position = projectionMatrix * mv;
    }
`;

const FRAG = /* glsl */ `
    uniform float uTime;
    varying vec2 vUv;
    varying float vAge;
    varying float vRnd;
    float gfHash(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
    float gfNoise(vec2 p) {
        vec2 i = floor(p);
        vec2 f = fract(p);
        f = f * f * (3.0 - 2.0 * f);
        return mix(mix(gfHash(i), gfHash(i + vec2(1.0, 0.0)), f.x),
                   mix(gfHash(i + vec2(0.0, 1.0)), gfHash(i + vec2(1.0, 1.0)), f.x), f.y);
    }
    void main() {
        float y = vUv.y;
        float x = (vUv.x - 0.5) * 2.0;
        float t = uTime * (0.85 + 0.4 * vRnd) + vRnd * 37.0;
        // it snakes as it climbs: still at the foot, whipping at the tip
        x += (gfNoise(vec2(y * 1.7 - t * 1.6, vRnd * 91.0)) - 0.5) * 1.1 * y;
        // rising noise, coarse to fine, each layer bent by the one before (curling, not a grid),
        // tears the outline into licks
        float n1 = gfNoise(vec2(x * 2.0 + vRnd * 53.0, y * 2.3 - t * 2.4));
        float n2 = gfNoise(vec2(x * 4.6 - vRnd * 29.0 + n1 * 1.6, y * 4.4 - t * 3.9));
        float n3 = gfNoise(vec2(x * 10.0 + vRnd * 71.0 + n2 * 2.0, y * 8.0 - t * 6.2 + n1 * 1.5));
        float n = n1 * 0.5 + n2 * 0.31 + n3 * 0.19;
        // fine strands drawn out along the flame: the inside is torn too, not one smooth body
        float strand = gfNoise(vec2(x * 7.5 + n1 * 3.0 + vRnd * 17.0, y * 2.2 - t * 3.2)) * 0.6 + n3 * 0.4;
        // a drop: wide at the foot, where it sits on the ground, drawn out to a point
        float w = (0.7 + 0.2 * exp(-y * 6.0)) * sqrt(smoothstep(0.0, 0.14, y)) * pow(max(1.0 - y, 0.0), 0.85);
        float f = max(1.0 - abs(x) / max(w, 0.02), -1.0);
        f += (n - 0.5) * (0.9 + 1.5 * y);
        // going out: eaten away from the foot up, the last of it a loose lick
        f -= smoothstep(0.4, 1.0, vAge) * (1.45 - 0.55 * y);
        float a = smoothstep(0.0, 0.6, f) * smoothstep(0.0, 0.1, vAge);
        // see-through gaps between the strands, more of them toward the tip
        a *= mix(1.0, smoothstep(0.2, 0.68, strand), 0.6 + 0.3 * y);
        // never a straight cut at the card's edge
        a *= smoothstep(1.0, 0.84, abs(vUv.x - 0.5) * 2.0) * smoothstep(0.0, 0.06, y) * smoothstep(1.0, 0.9, y);
        if (a < 0.01) discard;
        // the ground fire's colours: crimson rim, glowing red, red-orange heart low in the flame
        float heat = clamp(f * 1.15 * (1.15 - 0.7 * y) + (strand - 0.5) * 0.7, 0.0, 1.0) * (1.0 - 0.45 * vAge);
        vec3 col = mix(vec3(0.36, 0.012, 0.0), vec3(0.92, 0.055, 0.0), smoothstep(0.0, 0.4, heat));
        col = mix(col, vec3(1.0, 0.11, 0.002), smoothstep(0.35, 0.65, heat));
        col = mix(col, vec3(1.0, 0.15, 0.006), smoothstep(0.65, 0.95, heat));
        // the heart is a little brighter; much more and tone mapping washes it out to cream
        col *= 1.0 + 0.6 * smoothstep(0.45, 0.95, heat);
        gl_FragColor = vec4(col, 1.0);
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
        // covers part of what is behind it, adds the rest as light (1 = solid, 0 = light only,
        // which reads yellow over green grass)
        gl_FragColor = vec4(gl_FragColor.rgb * a, a * 0.45);
    }
`;

export class GroundFlames {
    private readonly mesh: Mesh<InstancedBufferGeometry, ShaderMaterial>;
    private readonly flame = new InstancedBufferAttribute(new Float32Array(POOL * 4), 4);
    private readonly shape = new InstancedBufferAttribute(new Float32Array(POOL * 4), 4);
    private readonly lean = new InstancedBufferAttribute(new Float32Array(POOL * 2), 2);
    private readonly time = { value: 0 };
    /** next slot to write; the ring is `max` long, so the oldest flame makes room */
    private next = 0;
    /** when the last flame alight goes out (0 = none) */
    private lastOut = 0;
    private emit = 0;
    private tier = TIER.high;

    constructor(scene: Scene) {
        const quad = new PlaneGeometry(1, 1).translate(0, 0.5, 0);
        const geo = new InstancedBufferGeometry();
        geo.index = quad.index;
        geo.setAttribute('position', quad.getAttribute('position'));
        geo.setAttribute('uv', quad.getAttribute('uv'));
        geo.setAttribute('aFlame', this.flame);
        geo.setAttribute('aShape', this.shape);
        geo.setAttribute('aLean', this.lean);
        geo.instanceCount = POOL;
        const material = new ShaderMaterial({
            uniforms: { uTime: this.time, uWindStrength: windStrengthUniform },
            vertexShader: VERT,
            fragmentShader: FRAG,
            transparent: true,
            depthWrite: false,
            fog: false,
            // premultiplied: see the end of FRAG
            blending: CustomBlending,
            blendSrc: OneFactor,
            blendDst: OneMinusSrcAlphaFactor,
        });
        this.mesh = new Mesh(geo, material);
        this.mesh.frustumCulled = false;
        this.mesh.renderOrder = 2; // over the black smoke (1)
        this.mesh.visible = false;
        scene.add(this.mesh);
    }

    setQuality(q: FireVfxQuality): void {
        const tier = TIER[q];
        if (tier === this.tier) return;
        this.tier = tier;
        this.clear();
    }

    clear(): void {
        this.shape.array.fill(0); // life 0 = out
        this.shape.needsUpdate = true;
        this.next = 0;
        this.lastOut = 0;
        this.emit = 0;
        this.time.value = 0;
        this.mesh.visible = false;
    }

    /** visible for one compile (the match-start warm-up; clear() hides it again) */
    primeForCompile(): void {
        this.mesh.visible = true;
    }

    private add(x: number, z: number, height: number, delay: number, lifeScale = 1, leanX = 0, leanZ = 0, y = groundSupportAt(x, z)): void {
        const tier = this.tier;
        if (!tier) return;
        const i = this.next;
        this.next = (i + 1) % tier.max;
        const born = this.time.value + delay;
        // taller flames burn a little longer
        const life = (LIFE_MIN + LIFE_VAR * Math.random()) * (0.85 + 0.08 * height) * lifeScale;
        const h = height * tier.size;
        this.flame.setXYZW(i, x, y - 0.05, z, born);
        this.shape.setXYZW(i, life, h * (0.58 + 0.22 * Math.random()) + 0.45, h, Math.random());
        this.lean.setXY(i, leanX, leanZ);
        this.lean.needsUpdate = true;
        this.flame.needsUpdate = true;
        this.shape.needsUpdate = true;
        this.lastOut = Math.max(this.lastOut, born + life);
    }

    /** a leader and a few smaller flames round its foot, not all at the same moment */
    private cluster(x: number, z: number, heat: number): void {
        const r = Math.random();
        const height = (HEIGHT_MIN + HEIGHT_VAR * r * r * r) * (0.6 + 0.5 * heat);
        this.add(x, z, height, 0);
        const n = Math.floor(Math.random() * (FOLLOWERS + 1));
        for (let k = 0; k < n; k++) {
            const a = Math.random() * Math.PI * 2;
            const d = 0.35 + Math.random() * 0.6;
            this.add(x + Math.cos(a) * d, z + Math.sin(a) * d, height * (0.4 + 0.3 * Math.random()), Math.random() * 0.25);
        }
    }

    /** fire lands: a crown of flames shoots up there */
    burst(x: number, z: number, radius: number): void {
        const n = this.tier?.burst ?? 0;
        for (let k = 0; k < n; k++) {
            const a = Math.random() * Math.PI * 2;
            const d = Math.sqrt(Math.random()) * Math.min(radius, 4) * 0.7;
            this.add(x + Math.cos(a) * d, z + Math.sin(a) * d, HEIGHT_MIN + HEIGHT_VAR * Math.random() * 0.8, Math.random() * 0.2);
        }
    }

    /** a flame stream comes down here: a short flame shoots up, leaning on along the stream */
    splash(x: number, z: number, leanX: number, leanZ: number, big: boolean): void {
        const height = (HEIGHT_MIN + HEIGHT_VAR * Math.random() * 0.7) * (big ? 1.25 : 0.9);
        this.add(x, z, height, 0, SPLASH_LIFE, leanX, leanZ);
    }

    /** drawn at this quality at all (high / ultra) */
    get active(): boolean {
        return !!this.tier;
    }

    /**
     * A flame in the air, its foot at this height: a short one (`lifeScale` of a ground flame's
     * life), its tip leaning by (leanX, leanZ) × its height — a burning stone in its bucket, or
     * one left behind a flying stone (a trail of fire).
     */
    airborne(x: number, y: number, z: number, height: number, lifeScale: number, leanX = 0, leanZ = 0): void {
        this.add(x, z, height * (0.75 + 0.5 * Math.random()), 0, lifeScale, leanX, leanZ, y);
    }

    /** a flame on a burning building, its foot at this height, leaning out from the wall */
    wall(x: number, y: number, z: number, nx: number, nz: number, heat: number): void {
        const r = Math.random();
        this.add(x, z, (HEIGHT_MIN + HEIGHT_VAR * r * r * r) * (0.5 + 0.4 * heat), 0, 0.7, nx * 0.25, nz * 0.25, y);
    }

    update(dt: number, field: HazardField | null, now: number): void {
        this.time.value += dt;
        const tier = this.tier;
        if (tier && field) {
            let total = 0;
            field.forEachFireCell(now, () => total++);
            // (a fast battle's long step starts no flood)
            const rate = Math.min(total * tier.perCell, tier.max / ((LIFE_MIN + LIFE_VAR / 2) * CLUSTER_AVG));
            this.emit = total > 0 ? this.emit + Math.min(dt, 0.25) * rate : 0;
            const due = Math.floor(this.emit);
            this.emit -= due;
            if (due > 0) {
                const picks = Array.from({ length: due }, () => Math.floor(Math.random() * total)).sort((a, b) => a - b);
                let i = 0;
                let k = 0;
                field.forEachFireCell(now, (x, z, _dps, until) => {
                    for (; k < picks.length && picks[k] === i; k++) {
                        // where the ground glows hottest, and hardly where it is dying down
                        const heat = fireHeatLeft(until, now) * (0.25 + 0.75 * fireHotspot(x, z, now));
                        if (Math.random() > heat) continue;
                        this.cluster(x + (Math.random() - 0.5) * 2, z + (Math.random() - 0.5) * 2, heat);
                    }
                    i++;
                });
            }
        }
        this.mesh.visible = this.time.value < this.lastOut;
        // all out: start the clock over, so it stays small (the shader's floats stay exact)
        if (!this.mesh.visible && this.lastOut > 0) this.clear();
    }
}
