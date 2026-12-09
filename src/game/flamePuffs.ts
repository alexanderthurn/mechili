/**
 * The game's new fire look (meant to draw every flame in time). Three layers, one draw call each:
 *   fire  — billowing puffs with a procedural flame texture, coloured per pixel by heat: the
 *           middle of a puff hotter than its edge, and the whole puff cooling with its age —
 *           white-yellow, yellow, orange, red-orange, dark red, black. Premultiplied: a puff
 *           adds light and covers what is behind it (hot = mostly glow, burnt out = mostly soot).
 *   glow  — additive: a jet's bright core and sparks.
 *   smoke — normal-blended dark smoke, under the fire.
 * Immediate mode: whoever owns a fire (the Brazen Bull's jet today) simulates it and hands its
 * puffs in every frame between {@link FlamePuffs.begin} and {@link FlamePuffs.end}. Render-only.
 */
import {
    AddEquation,
    AdditiveBlending,
    BufferAttribute,
    BufferGeometry,
    CanvasTexture,
    CustomBlending,
    DynamicDrawUsage,
    NormalBlending,
    OneFactor,
    OneMinusSrcAlphaFactor,
    Points,
    ShaderMaterial,
    Vector2,
    type Scene,
    type Texture,
} from 'three';
import { prefs } from './prefs';

/**
 * How hot the edge of a puff is drawn compared with its middle (added to its heat at the rim):
 * the inside→outside fade that gives each puff a bright core and a dark red rim.
 */
const EDGE_COOL = 0.2;
/** a fire puff's light (× its colour) and how much it covers, from hot to burnt out */
const FIRE_LIGHT_HOT = 1.05;
const FIRE_LIGHT_COOL = 0.3;
const FIRE_COVER_HOT = 0.1;
const FIRE_COVER_COOL = 0.88;

/** under bloom the fire blooms on its own: its light drawn this much dimmer, so it doesn't glare */
function bloomFireDim(): number {
    const b = prefs().bloom;
    return b === 'ultra' ? 0.72 : b === 'high' ? 0.8 : 1;
}

/** the heat ramp in GLSL (0 = just born … 1 = burnt out): warm yellow → yellow → orange → red-orange → crimson → black (no white: the core's glow adds on top) */
const RAMP_GLSL = /* glsl */ `
    vec3 fireRamp(float h) {
        vec3 c0 = vec3(1.0, 0.9, 0.5);
        vec3 c1 = vec3(1.0, 0.84, 0.3);
        vec3 c2 = vec3(1.0, 0.68, 0.12);
        // from here on the ground fire's reds (map.ts FIRE_PATCHES_GLSL), so a stream turns into it
        vec3 c3 = vec3(1.0, 0.32, 0.025);
        vec3 c4 = vec3(0.94, 0.13, 0.005);
        vec3 c5 = vec3(0.42, 0.03, 0.002);
        vec3 c6 = vec3(0.07, 0.05, 0.04);
        if (h < 0.15) return mix(c0, c1, h / 0.15);
        if (h < 0.33) return mix(c1, c2, (h - 0.15) / 0.18);
        if (h < 0.5) return mix(c2, c3, (h - 0.33) / 0.17);
        if (h < 0.68) return mix(c3, c4, (h - 0.5) / 0.18);
        if (h < 0.85) return mix(c4, c5, (h - 0.68) / 0.17);
        return mix(c5, c6, clamp((h - 0.85) / 0.15, 0.0, 1.0));
    }
`;

let flameSprite: Texture | null = null;

/**
 * Four flame puffs in a 2×2 atlas, drawn once in code (no image files): a soft body broken up
 * by layered value noise, so its edge is ragged and wispy and its inside lumpy — overlapping,
 * they read as billowing fire, not discs. Deterministic (a fixed seed).
 */
function flameTexture(): Texture {
    if (flameSprite) return flameSprite;
    const cell = 128;
    const s = cell * 2;
    const canvas = document.createElement('canvas');
    canvas.width = canvas.height = s;
    const ctx = canvas.getContext('2d')!;
    const img = ctx.createImageData(s, s);
    // value noise on a lattice, smooth-interpolated; several octaves
    let seed = 1337;
    const rnd = () => ((seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) / 4294967296);
    const N = 32;
    const lattice = new Float32Array(N * N);
    for (let i = 0; i < lattice.length; i++) lattice[i] = rnd();
    const at = (x: number, y: number) => lattice[(((y % N) + N) % N) * N + (((x % N) + N) % N)]!;
    const noise = (x: number, y: number) => {
        const x0 = Math.floor(x), y0 = Math.floor(y);
        const fx = x - x0, fy = y - y0;
        const sx = fx * fx * (3 - 2 * fx), sy = fy * fy * (3 - 2 * fy);
        const a = at(x0, y0) + (at(x0 + 1, y0) - at(x0, y0)) * sx;
        const b = at(x0, y0 + 1) + (at(x0 + 1, y0 + 1) - at(x0, y0 + 1)) * sx;
        return a + (b - a) * sy;
    };
    const fbm = (x: number, y: number) => 0.5 * noise(x, y) + 0.27 * noise(x * 2.1, y * 2.1) + 0.15 * noise(x * 4.3, y * 4.3) + 0.08 * noise(x * 8.7, y * 8.7);
    for (let v = 0; v < 4; v++) {
        const ox = (v % 2) * cell, oy = Math.floor(v / 2) * cell;
        const nx = v * 7.3, ny = v * 3.1;
        for (let y = 0; y < cell; y++) {
            for (let x = 0; x < cell; x++) {
                const dx = (x + 0.5) / cell - 0.5, dy = (y + 0.5) / cell - 0.5;
                const r = Math.hypot(dx, dy) * 2;
                const n = fbm(nx + x / 18, ny + y / 18);
                // the body: a soft disc whose rim the noise eats into
                const body = 1 - r - (n - 0.5) * 0.9;
                let a = Math.max(0, Math.min(1, body * 1.6));
                // lumpy inside: brighter and darker clouds
                a *= 0.6 + 0.55 * n;
                // fade hard at the cell edge (no seams in the atlas)
                a *= Math.max(0, Math.min(1, (1 - r) * 4));
                const i = ((oy + y) * s + ox + x) * 4;
                img.data[i] = img.data[i + 1] = img.data[i + 2] = 255;
                img.data[i + 3] = Math.round(Math.min(1, a) * 255);
            }
        }
    }
    ctx.putImageData(img, 0, 0);
    flameSprite = new CanvasTexture(canvas);
    return flameSprite;
}

/** the shared point-sprite vertex: size by screen height, a spin and a variant per puff */
const VERTEX = /* glsl */ `
    attribute vec3 aColor;
    attribute float aSize;
    attribute float aAlpha;
    attribute float aSpin;
    uniform float uScale;
    varying vec3 vColor;
    varying float vAlpha;
    varying vec2 vSpin;
    varying vec2 vCell;
    varying float vLie;
    void main() {
        vColor = aColor;
        vAlpha = aAlpha;
        vSpin = vec2(cos(aSpin), sin(aSpin));
        // which of the 4 atlas cells (from the spin's fraction)
        float v = floor(fract(aSpin * 0.6180339) * 4.0);
        vCell = vec2(mod(v, 2.0), floor(v / 2.0)) * 0.5;
        vec4 mv = modelViewMatrix * vec4(position, 1.0);
        gl_PointSize = aSize * (uScale / -mv.z);
        // how tall a disc lying on the ground looks from here: round from above, a line from the side
        vLie = clamp(abs(dot(normalize(mv.xyz), normalize(viewMatrix[1].xyz))) * 0.85, 0.15, 1.0);
        // a sprite has one depth, its centre's: the ground nearer the camera than that cuts its lower
        // half off in a hard line. Test it at its front instead — slid toward the camera along its own
        // view ray by half its size, so it stays exactly where (and as big as) it is on screen
        float len = length(mv.xyz);
        mv.xyz *= max(len - aSize * 0.5, len * 0.2) / len;
        gl_Position = projectionMatrix * mv;
    }
`;

/** the sprite's coverage at this pixel: turned by the puff's spin, from its atlas cell */
const SAMPLE = /* glsl */ `
    uniform sampler2D uMap;
    varying vec3 vColor;
    varying float vAlpha;
    varying vec2 vSpin;
    varying vec2 vCell;
    varying float vLie;
    // squash: 0 round … 1 a disc lying flat on the ground, as the camera sees it
    float sprite(float squash) {
        vec2 c = gl_PointCoord - 0.5;
        c.y /= mix(1.0, vLie, squash);
        vec2 uv = vec2(c.x * vSpin.x - c.y * vSpin.y, c.x * vSpin.y + c.y * vSpin.x) + 0.5;
        return texture2D(uMap, vCell + clamp(uv, 0.0, 1.0) * 0.5).a;
    }
`;

type LayerKind = 'fire' | 'glow' | 'smoke';

/** one layer: points with a colour (fire: x = heat, y = flicker), size, opacity and spin each */
class PuffLayer {
    readonly max: number;
    count = 0;
    readonly pos: Float32Array;
    readonly color: Float32Array;
    readonly size: Float32Array;
    readonly alpha: Float32Array;
    readonly spin: Float32Array;
    readonly material: ShaderMaterial;
    private readonly geometry = new BufferGeometry();
    private readonly points: Points;

    constructor(scene: Scene, max: number, kind: LayerKind, renderOrder: number) {
        this.max = max;
        this.pos = new Float32Array(max * 3);
        this.color = new Float32Array(max * 3);
        this.size = new Float32Array(max);
        this.alpha = new Float32Array(max);
        this.spin = new Float32Array(max);
        const attr = (name: string, arr: Float32Array, n: number) =>
            this.geometry.setAttribute(name, new BufferAttribute(arr, n).setUsage(DynamicDrawUsage));
        attr('position', this.pos, 3);
        attr('aColor', this.color, 3);
        attr('aSize', this.size, 1);
        attr('aAlpha', this.alpha, 1);
        attr('aSpin', this.spin, 1);
        this.geometry.setDrawRange(0, 0);
        const fragment =
            kind === 'fire'
                ? /* glsl */ `
                    ${SAMPLE}
                    ${RAMP_GLSL}
                    uniform float uLight;
                    void main() {
                        float t = sprite(vColor.z);
                        if (t < 0.01) discard;
                        // hotter in the middle of the puff, cooler at its rim
                        float h = clamp(vColor.x + (1.0 - t) * ${EDGE_COOL.toFixed(3)}, 0.0, 1.0);
                        float light = mix(${FIRE_LIGHT_HOT.toFixed(3)}, ${FIRE_LIGHT_COOL.toFixed(3)}, h) * uLight * vColor.y;
                        float cover = mix(${FIRE_COVER_HOT.toFixed(3)}, ${FIRE_COVER_COOL.toFixed(3)}, h);
                        gl_FragColor = vec4(fireRamp(h) * light * t * vAlpha, cover * t * vAlpha);
                    }`
                : /* glsl */ `
                    ${SAMPLE}
                    void main() {
                        float t = sprite(0.0);
                        if (t < 0.01) discard;
                        gl_FragColor = vec4(vColor, t * vAlpha);
                    }`;
        this.material = new ShaderMaterial({
            uniforms: { uMap: { value: flameTexture() }, uScale: { value: 400 }, uLight: { value: 1 } },
            transparent: true,
            depthWrite: false,
            ...(kind === 'fire'
                ? { blending: CustomBlending, blendEquation: AddEquation, blendSrc: OneFactor, blendDst: OneMinusSrcAlphaFactor }
                : { blending: kind === 'glow' ? AdditiveBlending : NormalBlending }),
            fog: false,
            vertexShader: VERTEX,
            fragmentShader: fragment,
        });
        this.points = new Points(this.geometry, this.material);
        this.points.frustumCulled = false;
        this.points.renderOrder = renderOrder;
        const buf = new Vector2();
        const material = this.material;
        this.points.onBeforeRender = (renderer, _scene, camera) => {
            renderer.getDrawingBufferSize(buf);
            const view = (camera as { view?: { enabled: boolean; fullHeight: number; height: number } | null }).view;
            const zoom = view?.enabled && view.height > 0 ? view.fullHeight / view.height : 1;
            material.uniforms.uScale!.value = buf.y * 0.5 * zoom;
        };
        scene.add(this.points);
    }

    push(x: number, y: number, z: number, r: number, g: number, b: number, size: number, alpha: number, spin: number): void {
        if (this.count >= this.max) return;
        const i = this.count++;
        this.pos[i * 3] = x;
        this.pos[i * 3 + 1] = y;
        this.pos[i * 3 + 2] = z;
        this.color[i * 3] = r;
        this.color[i * 3 + 1] = g;
        this.color[i * 3 + 2] = b;
        this.size[i] = size;
        this.alpha[i] = alpha;
        this.spin[i] = spin;
    }

    upload(): void {
        this.geometry.setDrawRange(0, this.count);
        for (const name of ['position', 'aColor', 'aSize', 'aAlpha', 'aSpin']) {
            const a = this.geometry.getAttribute(name) as BufferAttribute;
            a.clearUpdateRanges();
            a.addUpdateRange(0, this.count * a.itemSize);
            a.needsUpdate = true;
        }
    }

    dispose(): void {
        this.points.removeFromParent();
        this.geometry.dispose();
        this.material.dispose();
    }
}

export class FlamePuffs {
    private readonly fireLayer: PuffLayer;
    private readonly glowLayer: PuffLayer;
    private readonly smokeLayer: PuffLayer;
    private glowGain = 1;

    constructor(scene: Scene, maxFire = 3200, maxGlow = 3200, maxSmoke = 1200) {
        this.smokeLayer = new PuffLayer(scene, maxSmoke, 'smoke', 2);
        this.fireLayer = new PuffLayer(scene, maxFire, 'fire', 3);
        this.glowLayer = new PuffLayer(scene, maxGlow, 'glow', 4);
    }

    /** start a frame: everything handed in until {@link end} is what shows */
    begin(): void {
        this.fireLayer.count = 0;
        this.glowLayer.count = 0;
        this.smokeLayer.count = 0;
        const dim = bloomFireDim();
        this.fireLayer.material.uniforms.uLight!.value = dim;
        this.glowGain = dim;
    }

    /**
     * A fire puff. `heat`: its age on the hot → cool ramp (0 white-yellow … 1 black; its rim is
     * drawn cooler than its middle); `size` in point-sprite units; `alpha` 0…1; `spin` turns
     * the sprite and picks its texture variant (any value, fixed per puff); `flat` 0 round … 1
     * a disc lying on the ground (its height on screen follows the camera's angle).
     */
    fire(x: number, y: number, z: number, size: number, heat: number, alpha: number, spin: number, flat = 0): void {
        // a little flicker per puff, so the stream isn't flat
        const flick = 0.85 + 0.3 * (Math.abs(Math.sin(spin * 12.9898)) % 1);
        this.fireLayer.push(x, y, z, Math.min(1, Math.max(0, heat)), flick, Math.min(1, Math.max(0, flat)), size, alpha, spin);
    }

    /** A glowing puff (additive): a jet's core, a spark. `r g b` 0…1 at full strength. */
    glow(x: number, y: number, z: number, size: number, r: number, g: number, b: number, alpha: number, spin: number): void {
        const k = this.glowGain * alpha;
        this.glowLayer.push(x, y, z, r * k, g * k, b * k, size, 1, spin);
    }

    /** A coloured mist puff (the smoke layer, any colour): frost's or acid's breath. `r g b` 0…1. */
    mist(x: number, y: number, z: number, size: number, r: number, g: number, b: number, alpha: number, spin: number): void {
        this.smokeLayer.push(x, y, z, r, g, b, size, alpha, spin);
    }

    /** A smoke puff: `shade` 0 black … 1 mid grey; `alpha` 0…1. */
    smoke(x: number, y: number, z: number, size: number, shade: number, alpha: number, spin: number): void {
        const v = 0.02 + 0.28 * Math.min(1, Math.max(0, shade));
        this.smokeLayer.push(x, y, z, v, v * 0.92, v * 0.85, size, alpha, spin);
    }

    end(): void {
        this.fireLayer.upload();
        this.glowLayer.upload();
        this.smokeLayer.upload();
    }

    dispose(): void {
        this.fireLayer.dispose();
        this.glowLayer.dispose();
        this.smokeLayer.dispose();
    }
}
