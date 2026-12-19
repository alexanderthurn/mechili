/**
 * The monk's conversion (convertRay.look 'holy'), drawn by {@link ConversionFx}:
 * - bands of light winding round each other from his hands to the victim, tighter as it turns,
 *   with crosses and old letters drifting along them, all of it flowing in to the monk
 * - light falling on the victim from above and a halo over it, both growing with its progress
 * - a wreath of rays behind his head
 * - the moment it turns: the halo sinks over it, a burst of light, feathers and sparks rising
 *
 * Everything is instanced and posed in the shaders; a frame only writes a few numbers per beam.
 */
import {
    AdditiveBlending,
    BufferAttribute,
    CanvasTexture,
    DoubleSide,
    DynamicDrawUsage,
    InstancedBufferAttribute,
    InstancedBufferGeometry,
    Mesh,
    ShaderMaterial,
    type Group,
    type IUniform,
} from 'three';
import type { Actor, SimEvent } from './sim';
import { getUnitVisualHeight } from './unitModels';

type Point = { x: number; y: number; z: number };

const MAX_BEAMS = 64;
/** letters, light from above and the turning moment: only this many at once, the rest goes without */
const MAX_GLYPH_BEAMS = 24;
const MAX_SHAFTS = 24;
const MAX_TURNED = 24;
const MAX_HALOS = MAX_BEAMS + MAX_TURNED;
const MAX_WREATHS = MAX_BEAMS + MAX_TURNED;

const BAND_STEPS = 80;
const GLYPHS_PER_BEAM = 7;
const RISERS = 16;
/** the moment a victim turns lasts this long (s) */
const TURN_SECONDS = 1.5;
/** the monk's wreath and bands fade in / the wreath out over this (s) */
const FADE_SECONDS = 0.35;
/** the wreath behind a monk's head: its radius, and how far behind him it stands (m) */
const WREATH_RADIUS = 2.2;
const WREATH_BEHIND = 1.2;
const SHAFT_HEIGHT = 26;

// ── shaders ───────────────────────────────────────────────────────────────────

/** shared by bands and letters: the beam's gently arched middle line */
const BEAM_PATH = /* glsl */ `
    attribute vec3 iFrom;
    attribute vec3 iTo;
    /** progress 0..1, strength 0..1, seed */
    attribute vec3 iState;
    uniform float uTime;
    vec3 beamMiddle(float t, float len) {
        return mix(iFrom, iTo, t) + vec3(0.0, sin(3.14159265 * t) * min(len * 0.035, 1.2), 0.0);
    }
`;

const BAND_VERT = /* glsl */ `
    ${BEAM_PATH}
    /** x: which edge (-1 / 1), y: along the beam 0..1, z: band 0..2, 3 = the soft glow in the middle */
    attribute vec3 aBand;
    varying float vSide;
    varying float vAlong;
    varying float vLen;
    varying float vGlow;
    varying vec3 vState;
    vec3 bandAt(float t, float len, vec3 side, vec3 up) {
        vec3 p = beamMiddle(t, len);
        if (aBand.z > 2.5) return p;
        // wide around the victim, drawn together into the monk's hands — and tighter as it turns
        float r = mix(0.15, 1.1, t * t * (3.0 - 2.0 * t)) * mix(1.0, 0.5, iState.x) * smoothstep(0.0, 1.8, t * len);
        // the winding runs back to the monk: he draws the victim in
        float a = t * len * mix(0.5, 0.8, iState.x) + uTime * 2.6 + aBand.z * 2.0943951 + iState.z;
        return p + (side * cos(a) + up * sin(a)) * r;
    }
    void main() {
        vec3 d = iTo - iFrom;
        float len = max(length(d), 0.35);
        vec3 dir = d / len;
        vec3 side = normalize(cross(dir, vec3(0.0, 1.0, 0.0)) + vec3(1e-4, 0.0, 0.0));
        vec3 up = cross(side, dir);
        vec3 p = bandAt(aBand.y, len, side, up);
        vec3 along = bandAt(aBand.y + 0.004, len, side, up) - bandAt(aBand.y - 0.004, len, side, up);
        vec3 toEye = cameraPosition - p;
        vGlow = step(2.5, aBand.z);
        // never thinner than a pixel or two from far up
        float halfW = max(mix(0.15, 0.5, vGlow), length(toEye) * mix(0.0014, 0.003, vGlow));
        p += normalize(cross(along, toEye) + vec3(0.0, 1e-5, 0.0)) * aBand.x * halfW;
        vSide = aBand.x;
        vAlong = aBand.y;
        vLen = len;
        vState = iState;
        gl_Position = projectionMatrix * viewMatrix * vec4(p, 1.0);
    }
`;
const BAND_FRAG = /* glsl */ `
    uniform float uTime;
    uniform float uGain;
    varying float vSide;
    varying float vAlong;
    varying float vLen;
    varying float vGlow;
    varying vec3 vState;
    void main() {
        float line = 1.0 - abs(vSide);
        line *= line;
        float m = vAlong * vLen;
        // a slow shimmer running in to the monk, never a flicker
        float shimmer = 0.78 + 0.22 * sin(m * 1.3 + uTime * 5.0 + vState.z);
        float ends = smoothstep(0.0, 0.5, m) * smoothstep(0.0, 0.5, vLen - m);
        float a = line * ends * vState.y * mix(0.85 * shimmer, 0.2 + 0.14 * vState.x, vGlow);
        if (a < 0.008) discard;
        vec3 col = mix(vec3(1.0, 0.72, 0.28), vec3(1.25, 1.16, 0.95), line * line * (1.0 - vGlow));
        gl_FragColor = vec4(col * uGain * (1.0 + 0.35 * vState.x), a);
    }
`;

const GLYPH_VERT = /* glsl */ `
    ${BEAM_PATH}
    /** corner -1..1, and which of the beam's letters */
    attribute vec3 aCorner;
    varying vec2 vUv;
    varying float vAlpha;
    void main() {
        float len = length(iTo - iFrom);
        // from the victim in to the monk's hands, over and over, another letter each time
        float run = fract(aCorner.z * 0.618 + iState.z) + uTime * 0.2;
        float t = 1.0 - fract(run);
        float pick = floor(fract(sin((floor(run) * 7.0 + aCorner.z + iState.z) * 12.9898) * 43758.5453) * 8.0);
        vec3 c = beamMiddle(t, len);
        c.y += 0.22 * sin(uTime * 1.7 + aCorner.z * 2.1);
        // a short beam carries fewer
        float shown = step(aCorner.z * 2.5, len) * smoothstep(0.0, 0.14, t) * smoothstep(1.0, 0.86, t);
        float size = 0.5 * max(1.0, length(cameraPosition - c) * 0.0085) * shown;
        vec4 mv = viewMatrix * vec4(c, 1.0);
        mv.xy += aCorner.xy * size;
        vUv = (vec2(mod(pick, 4.0), 2.0 - floor(pick / 4.0)) + aCorner.xy * 0.5 + 0.5) / vec2(4.0, 3.0);
        vAlpha = shown * iState.y;
        gl_Position = projectionMatrix * mv;
    }
`;

/** letters and risers: the atlas' shape in gold */
const SHAPE_FRAG = /* glsl */ `
    uniform sampler2D uShapes;
    uniform float uGain;
    varying vec2 vUv;
    varying float vAlpha;
    void main() {
        float a = texture2D(uShapes, vUv).r * vAlpha;
        if (a < 0.01) discard;
        gl_FragColor = vec4(vec3(1.25, 1.08, 0.7) * uGain, a);
    }
`;

const SHAFT_VERT = /* glsl */ `
    /** x: across -1..1, y: up 0..1 */
    attribute vec2 aCard;
    /** at the feet, w: radius */
    attribute vec4 iBase;
    attribute float iStrength;
    varying vec2 vCard;
    varying float vStrength;
    varying float vSeed;
    void main() {
        vec3 toEye = cameraPosition - iBase.xyz;
        vec3 side = normalize(vec3(toEye.z, 0.0, -toEye.x) + vec3(1e-4, 0.0, 0.0));
        vec3 p = iBase.xyz + side * aCard.x * iBase.w * mix(1.0, 0.6, aCard.y);
        p.y += aCard.y * ${SHAFT_HEIGHT.toFixed(1)};
        vCard = aCard;
        vStrength = iStrength;
        vSeed = iBase.w * 7.0;
        gl_Position = projectionMatrix * viewMatrix * vec4(p, 1.0);
    }
`;
const SHAFT_FRAG = /* glsl */ `
    uniform float uTime;
    uniform float uGain;
    varying vec2 vCard;
    varying float vStrength;
    varying float vSeed;
    void main() {
        float across = 1.0 - vCard.x * vCard.x;
        float streaks = 0.72 + 0.16 * sin(vCard.x * 9.0 + uTime * 0.7 + vSeed) + 0.12 * sin(vCard.x * 21.0 - uTime * 1.1);
        float a = across * across * streaks * smoothstep(0.0, 0.06, vCard.y) * pow(1.0 - vCard.y, 1.4) * vStrength;
        if (a < 0.006) discard;
        gl_FragColor = vec4(vec3(1.15, 0.95, 0.6) * uGain, a);
    }
`;

/** the halo, flat over the head: iRing = progress 0..1 lit (from the front, clockwise from above), strength */
const HALO_VERT = /* glsl */ `
    attribute vec2 aRing;
    attribute vec4 iBase;
    attribute vec2 iRing;
    varying float vProgress;
    varying float vStrength;
    varying float vAt;
    varying float vRadial;
    void main() {
        vProgress = iRing.x;
        vStrength = iRing.y;
        vAt = aRing.x;
        vRadial = aRing.y;
        float a = (aRing.x * 2.0 - 1.0) * 3.14159265;
        float r = mix(0.78, 1.0, aRing.y) * iBase.w;
        gl_Position = projectionMatrix * viewMatrix * vec4(iBase.xyz + vec3(sin(a), 0.0, -cos(a)) * r, 1.0);
    }
`;
const HALO_FRAG = /* glsl */ `
    uniform float uTime;
    uniform float uGain;
    varying float vProgress;
    varying float vStrength;
    varying float vAt;
    varying float vRadial;
    void main() {
        float lit = step(vAt, vProgress);
        // soft at both rims, brightest along the middle of the band
        float band = smoothstep(0.0, 0.35, vRadial) * smoothstep(1.0, 0.65, vRadial);
        // the filling edge glows a little brighter
        float edge = smoothstep(0.06, 0.0, abs(vAt - vProgress)) * step(0.001, vProgress) * step(vProgress, 0.999);
        float a = (band * mix(0.16, 0.9 + 0.1 * sin(uTime * 3.0), lit) + band * edge * 0.6) * vStrength;
        if (a < 0.01) discard;
        gl_FragColor = vec4(mix(vec3(1.0, 0.8, 0.4), vec3(1.25, 1.15, 0.95), lit) * uGain, a);
    }
`;

/** a disc of rays facing the camera: behind a monk's head, and the burst when a victim turns */
const WREATH_VERT = /* glsl */ `
    attribute vec2 aCard;
    attribute vec4 iBase;
    /** strength, pushed toward the camera (m; negative = behind), seed */
    attribute vec3 iLook;
    varying vec2 vCard;
    varying vec2 vLook;
    void main() {
        vec3 c = iBase.xyz + normalize(cameraPosition - iBase.xyz) * iLook.y;
        vec4 mv = viewMatrix * vec4(c, 1.0);
        mv.xy += aCard * iBase.w;
        vCard = aCard;
        vLook = iLook.xz;
        gl_Position = projectionMatrix * mv;
    }
`;
const WREATH_FRAG = /* glsl */ `
    uniform float uTime;
    uniform float uGain;
    varying vec2 vCard;
    varying vec2 vLook;
    void main() {
        float r = length(vCard);
        if (r > 1.0 || vLook.x < 0.01) discard;
        float a = atan(vCard.y, vCard.x) + uTime * 0.12 + vLook.y;
        // long and short rays in turn, as on old altar pieces
        float longRay = pow(abs(cos(a * 8.0)), 7.0) * smoothstep(1.0, 0.35, r);
        float shortRay = pow(abs(sin(a * 8.0)), 9.0) * smoothstep(0.74, 0.35, r);
        float rays = (longRay + shortRay * 0.8) * smoothstep(0.3, 0.42, r);
        float ring = smoothstep(0.055, 0.0, abs(r - 0.38));
        float glow = (1.0 - r) * (1.0 - r) * 0.5;
        float alpha = (rays * 0.6 + ring * 0.8 + glow) * vLook.x;
        if (alpha < 0.008) discard;
        gl_FragColor = vec4(mix(vec3(1.0, 0.76, 0.32), vec3(1.25, 1.15, 0.9), ring + glow * 0.5) * uGain, alpha);
    }
`;

const RISER_VERT = /* glsl */ `
    attribute vec3 aCorner;
    attribute vec4 iBase;
    /** age 0..1, height of the unit, seed */
    attribute vec3 iRise;
    varying vec2 vUv;
    varying float vAlpha;
    float hash(float n) { return fract(sin(n * 12.9898 + iRise.z) * 43758.5453); }
    void main() {
        float k = aCorner.z;
        // every third one a feather, the others sparks
        float feather = step(mod(k, 3.0), 0.5);
        float age = clamp(iRise.x * 1.25 - hash(k) * 0.25, 0.0, 1.0);
        float up = 1.0 - (1.0 - age) * (1.0 - age);
        float a = k * 2.39996 + iRise.z + age * mix(2.6, 1.2, feather);
        float r = iBase.w * (0.5 + 0.8 * hash(k + 31.0)) * (1.0 + 0.5 * age);
        vec3 c = iBase.xyz + vec3(cos(a) * r, 0.3 + up * (iRise.y + 1.0 + 2.0 * hash(k + 57.0)), sin(a) * r);
        vAlpha = smoothstep(0.0, 0.12, age) * smoothstep(1.0, 0.55, age);
        float size = mix(0.2, 0.42, feather) * max(1.0, length(cameraPosition - c) * 0.011);
        // feathers rock as they float
        float turn = feather * (sin(age * 7.0 + k) * 0.7 + (hash(k + 11.0) - 0.5) * 2.0);
        vec2 q = mat2(cos(turn), sin(turn), -sin(turn), cos(turn)) * aCorner.xy;
        vec4 mv = viewMatrix * vec4(c, 1.0);
        mv.xy += q * size;
        vUv = (vec2(1.0 - feather, 0.0) + aCorner.xy * 0.5 + 0.5) / vec2(4.0, 3.0);
        gl_Position = projectionMatrix * mv;
    }
`;

// ── shapes ────────────────────────────────────────────────────────────────────

/** 4×3 cells: eight signs (crosses, Christ's monogram, the fish, Greek letters), a feather, a spark */
function makeShapeAtlas(): CanvasTexture {
    const cell = 64;
    const canvas = document.createElement('canvas');
    canvas.width = cell * 4;
    canvas.height = cell * 3;
    const g = canvas.getContext('2d')!;
    g.fillStyle = '#000';
    g.fillRect(0, 0, canvas.width, canvas.height);
    g.strokeStyle = g.fillStyle = '#fff';
    g.lineCap = 'round';
    g.textAlign = 'center';
    g.textBaseline = 'middle';
    const line = (w: number, ...pts: number[]): void => {
        g.lineWidth = w;
        g.beginPath();
        g.moveTo(pts[0]!, pts[1]!);
        for (let i = 2; i < pts.length; i += 2) g.lineTo(pts[i]!, pts[i + 1]!);
        g.stroke();
    };
    const letter = (s: string): void => {
        g.font = `bold 46px Georgia, 'Times New Roman', serif`;
        g.fillText(s, 0, 2);
    };
    const signs: (() => void)[] = [
        () => {
            line(7, 0, -24, 0, 24);
            line(7, -14, -9, 14, -9);
        },
        () => letter('Α'),
        () => {
            // a cross with flared arms
            for (let i = 0; i < 4; i++) {
                g.rotate(Math.PI / 2);
                g.beginPath();
                g.moveTo(-2, 0);
                g.lineTo(-10, -23);
                g.lineTo(10, -23);
                g.lineTo(2, 0);
                g.fill();
            }
        },
        () => letter('Ω'),
        () => {
            // chi-rho
            line(5, -15, -6, 15, 22);
            line(5, 15, -6, -15, 22);
            line(5, 0, -24, 0, 26);
            g.beginPath();
            g.arc(0, -16, 8, -Math.PI / 2, Math.PI / 2);
            g.stroke();
        },
        () => letter('Φ'),
        () => {
            // the fish
            g.lineWidth = 5;
            g.beginPath();
            g.moveTo(24, -12);
            g.quadraticCurveTo(-8, 28, -25, 0);
            g.quadraticCurveTo(-8, -28, 24, 12);
            g.stroke();
        },
        () => letter('Ψ'),
        () => {
            // a feather
            g.rotate(0.5);
            g.beginPath();
            g.moveTo(0, 24);
            g.quadraticCurveTo(-13, 2, 0, -25);
            g.quadraticCurveTo(13, 2, 0, 24);
            g.fill();
            g.strokeStyle = '#555';
            line(2, 0, 26, 0, -18);
            g.strokeStyle = '#fff';
        },
        () => {
            const soft = g.createRadialGradient(0, 0, 0, 0, 0, 28);
            soft.addColorStop(0, '#fff');
            soft.addColorStop(0.3, '#999');
            soft.addColorStop(1, '#000');
            g.fillStyle = soft;
            g.fillRect(-28, -28, 56, 56);
            g.fillStyle = '#fff';
        },
    ];
    signs.forEach((draw, i) => {
        g.save();
        g.translate((i % 4) * cell + cell / 2, Math.floor(i / 4) * cell + cell / 2);
        draw();
        g.restore();
    });
    return new CanvasTexture(canvas);
}

/** `count` separate quads: corner x, y in -1..1, z = which one */
function quads(count: number): InstancedBufferGeometry {
    const corners = new Float32Array(count * 12);
    const index: number[] = [];
    for (let k = 0; k < count; k++) {
        corners.set([-1, -1, k, 1, -1, k, 1, 1, k, -1, 1, k], k * 12);
        const v = k * 4;
        index.push(v, v + 1, v + 2, v, v + 2, v + 3);
    }
    const geo = new InstancedBufferGeometry();
    geo.setAttribute('aCorner', new BufferAttribute(corners, 3));
    geo.setIndex(index);
    return geo;
}

/** `strips` ribbons of `steps` pieces; `at` gives a vertex' numbers from its edge (0 / 1), step share and strip */
function ribbons(name: string, size: number, strips: number, steps: number, at: (edge: number, t: number, strip: number) => number[]): InstancedBufferGeometry {
    const data: number[] = [];
    const index: number[] = [];
    for (let s = 0; s < strips; s++) {
        for (let i = 0; i <= steps; i++) {
            const v = data.length / size;
            data.push(...at(0, i / steps, s), ...at(1, i / steps, s));
            if (i < steps) index.push(v, v + 1, v + 2, v + 2, v + 1, v + 3);
        }
    }
    const geo = new InstancedBufferGeometry();
    geo.setAttribute(name, new BufferAttribute(new Float32Array(data), size));
    geo.setIndex(index);
    return geo;
}

function perInstance(size: number, max: number): InstancedBufferAttribute {
    const attr = new InstancedBufferAttribute(new Float32Array(size * max), size);
    attr.setUsage(DynamicDrawUsage);
    return attr;
}

const clamp01 = (v: number): number => Math.min(1, Math.max(0, v));

/** a victim that has just turned: where it stood last (it walks on), and since when */
interface Turned extends Point {
    actor: Actor;
    born: number;
    top: number;
    r: number;
}

export class HolyFx {
    private readonly time: IUniform<number> = { value: 0 };
    private readonly gain: IUniform<number> = { value: 1 };
    private readonly shapes = makeShapeAtlas();
    private readonly meshes: Mesh<InstancedBufferGeometry, ShaderMaterial>[] = [];

    private readonly from = perInstance(3, MAX_BEAMS);
    private readonly to = perInstance(3, MAX_BEAMS);
    private readonly state = perInstance(3, MAX_BEAMS);
    private readonly shaftBase = perInstance(4, MAX_SHAFTS);
    private readonly shaftStrength = perInstance(1, MAX_SHAFTS);
    private readonly haloBase = perInstance(4, MAX_HALOS);
    private readonly haloRing = perInstance(2, MAX_HALOS);
    private readonly wreathBase = perInstance(4, MAX_WREATHS);
    private readonly wreathLook = perInstance(3, MAX_WREATHS);
    private readonly riseBase = perInstance(4, MAX_TURNED);
    private readonly riseLook = perInstance(3, MAX_TURNED);

    private readonly bands: InstancedBufferGeometry;
    private readonly glyphs: InstancedBufferGeometry;
    private readonly shafts: InstancedBufferGeometry;
    private readonly halos: InstancedBufferGeometry;
    private readonly wreaths: InstancedBufferGeometry;
    private readonly risers: InstancedBufferGeometry;

    private beamCount = 0;
    private shaftCount = 0;
    private haloCount = 0;
    private wreathCount = 0;

    /** how far each praying monk's wreath has come up (0..1), and whether he prays this frame */
    private readonly praying = new Map<Actor, { k: number; on: boolean }>();
    private readonly seen = new Set<Actor>();
    private turned: Turned[] = [];
    private dt = 0;

    constructor(group: Group) {
        const card = (): InstancedBufferGeometry => ribbons('aCard', 2, 1, 1, (edge, t) => [edge * 2 - 1, t * 2 - 1]);
        this.bands = ribbons('aBand', 3, 4, BAND_STEPS, (edge, t, strip) => [edge * 2 - 1, t, strip]);
        this.glyphs = quads(GLYPHS_PER_BEAM);
        for (const geo of [this.bands, this.glyphs]) {
            geo.setAttribute('iFrom', this.from);
            geo.setAttribute('iTo', this.to);
            geo.setAttribute('iState', this.state);
        }
        this.shafts = ribbons('aCard', 2, 1, 8, (edge, t) => [edge * 2 - 1, t]);
        this.shafts.setAttribute('iBase', this.shaftBase);
        this.shafts.setAttribute('iStrength', this.shaftStrength);
        this.halos = ribbons('aRing', 2, 1, 48, (edge, t) => [t, edge]);
        this.halos.setAttribute('iBase', this.haloBase);
        this.halos.setAttribute('iRing', this.haloRing);
        this.wreaths = card();
        this.wreaths.setAttribute('iBase', this.wreathBase);
        this.wreaths.setAttribute('iLook', this.wreathLook);
        this.risers = quads(RISERS);
        this.risers.setAttribute('iBase', this.riseBase);
        this.risers.setAttribute('iRise', this.riseLook);

        this.add(group, this.shafts, SHAFT_VERT, SHAFT_FRAG, 49);
        this.add(group, this.wreaths, WREATH_VERT, WREATH_FRAG, 49);
        this.add(group, this.bands, BAND_VERT, BAND_FRAG, 50);
        this.add(group, this.glyphs, GLYPH_VERT, SHAPE_FRAG, 51);
        this.add(group, this.halos, HALO_VERT, HALO_FRAG, 51);
        this.add(group, this.risers, RISER_VERT, SHAPE_FRAG, 51);
    }

    private add(group: Group, geo: InstancedBufferGeometry, vertexShader: string, fragmentShader: string, renderOrder: number): void {
        geo.instanceCount = 0;
        const mat = new ShaderMaterial({
            uniforms: { uTime: this.time, uGain: this.gain, uShapes: { value: this.shapes } },
            vertexShader,
            fragmentShader,
            transparent: true,
            depthWrite: false,
            side: DoubleSide,
            blending: AdditiveBlending,
            fog: false,
            toneMapped: false,
        });
        const mesh = new Mesh(geo, mat);
        mesh.frustumCulled = false;
        mesh.renderOrder = renderOrder;
        this.meshes.push(mesh);
        group.add(mesh);
    }

    setGain(gain: number): void {
        this.gain.value = gain;
    }

    /** this frame's conversions: a monk's get their moment */
    addTurned(events: readonly SimEvent[], actors: readonly Actor[], simTime: number): void {
        for (const e of events) {
            if (e.kind !== 'convert' || !e.holy || this.turned.length >= MAX_TURNED) continue;
            const actor = actors.find((a) => a.index === e.index);
            if (actor) this.turned.push({ actor, born: simTime, ...this.sizeOf(actor), ...this.feetOf(actor) });
        }
    }

    begin(simTime: number): void {
        const dt = simTime - this.time.value;
        // a new battle starts over
        if (dt < -0.5) this.clear();
        this.dt = Math.min(0.1, Math.max(0, dt));
        this.time.value = simTime;
        this.beamCount = this.shaftCount = this.haloCount = this.wreathCount = 0;
        this.seen.clear();
        for (const p of this.praying.values()) p.on = false;
    }

    /** a monk holds his prayer this frame */
    pray(monk: Actor): void {
        const p = this.praying.get(monk);
        if (p) p.on = true;
        else this.praying.set(monk, { k: 0, on: true });
    }

    /** his bands to one victim, or to where the ray ends (`victim` null) */
    beam(monk: Actor, from: Point, to: Point, victim: Actor | null): void {
        const progress = victim ? this.progressOf(victim) : 0;
        if (this.beamCount < MAX_BEAMS) {
            const i = this.beamCount++;
            this.from.setXYZ(i, from.x, from.y, from.z);
            this.to.setXYZ(i, to.x, to.y, to.z);
            this.state.setXYZ(i, progress, 0.35 + 0.65 * (this.praying.get(monk)?.k ?? 1), (monk.index * 1.7) % 6.28);
        }
        if (!victim || this.seen.has(victim)) return;
        // once per victim, however many pray for it
        this.seen.add(victim);
        const feet = this.feetOf(victim);
        const { top, r } = this.sizeOf(victim);
        this.halo(feet.x, feet.y + top + 0.45 + 0.08 * Math.sin(this.time.value * 2 + victim.index), feet.z, r, progress, 1);
        this.shaft(feet, r, 0.1 + 0.4 * progress);
    }

    end(): void {
        const now = this.time.value;
        for (const [monk, p] of this.praying) {
            p.k = clamp01(p.k + ((p.on ? 1 : -1) * this.dt) / FADE_SECONDS);
            if (!monk.alive || (!p.on && p.k <= 0)) {
                this.praying.delete(monk);
                continue;
            }
            const feet = this.feetOf(monk);
            const ease = p.k * p.k * (3 - 2 * p.k);
            this.wreath(feet.x, feet.y + this.sizeOf(monk).top * 0.88, feet.z, WREATH_RADIUS * (0.6 + 0.4 * ease), 0.8 * ease, -WREATH_BEHIND, monk.index);
        }

        this.turned = this.turned.filter((t) => now - t.born < TURN_SECONDS);
        let rising = 0;
        for (const t of this.turned) {
            const age = clamp01((now - t.born) / TURN_SECONDS);
            if (t.actor.alive) Object.assign(t, this.feetOf(t.actor));
            // the halo sinks over it and opens at its feet
            const sink = clamp01(age / 0.6);
            const s = sink * sink * (3 - 2 * sink);
            this.halo(t.x, t.y + (t.top + 0.45) * (1 - s) + 0.15 * s, t.z, t.r * (1 + 0.6 * s), 1, 1 - clamp01((age - 0.5) / 0.35));
            // light: the shaft flares, a burst of rays in front of it
            this.shaft(t, t.r * 1.15, 0.95 * (1 - age) * (1 - age));
            const burst = clamp01(age / 0.4);
            if (burst < 1) {
                const out = 1 - (1 - burst) * (1 - burst);
                this.wreath(t.x, t.y + t.top * 0.55, t.z, (t.r + 0.8) * (0.8 + 2 * out), 1 - burst, t.r + 0.5, t.actor.index);
            }
            this.riseBase.setXYZW(rising, t.x, t.y, t.z, t.r);
            this.riseLook.setXYZ(rising, age, t.top, (t.actor.index * 2.3) % 6.28);
            rising++;
        }

        this.bands.instanceCount = this.beamCount;
        this.glyphs.instanceCount = Math.min(this.beamCount, MAX_GLYPH_BEAMS);
        this.shafts.instanceCount = this.shaftCount;
        this.halos.instanceCount = this.haloCount;
        this.wreaths.instanceCount = this.wreathCount;
        this.risers.instanceCount = rising;
        if (this.beamCount) this.from.needsUpdate = this.to.needsUpdate = this.state.needsUpdate = true;
        if (this.shaftCount) this.shaftBase.needsUpdate = this.shaftStrength.needsUpdate = true;
        if (this.haloCount) this.haloBase.needsUpdate = this.haloRing.needsUpdate = true;
        if (this.wreathCount) this.wreathBase.needsUpdate = this.wreathLook.needsUpdate = true;
        if (rising) this.riseBase.needsUpdate = this.riseLook.needsUpdate = true;
    }

    private halo(x: number, y: number, z: number, r: number, progress: number, strength: number): void {
        if (this.haloCount >= MAX_HALOS) return;
        this.haloBase.setXYZW(this.haloCount, x, y, z, r);
        this.haloRing.setXY(this.haloCount++, progress, strength);
    }

    private shaft(feet: Point, r: number, strength: number): void {
        if (this.shaftCount >= MAX_SHAFTS) return;
        this.shaftBase.setXYZW(this.shaftCount, feet.x, feet.y, feet.z, r * 1.7 + 0.4);
        this.shaftStrength.setX(this.shaftCount++, strength);
    }

    private wreath(x: number, y: number, z: number, r: number, strength: number, push: number, seed: number): void {
        if (this.wreathCount >= MAX_WREATHS) return;
        this.wreathBase.setXYZW(this.wreathCount, x, y, z, r);
        this.wreathLook.setXYZ(this.wreathCount++, strength, push, seed % 6.28);
    }

    private progressOf(victim: Actor): number {
        return victim.hp > 0 ? clamp01(victim.convertProgress / victim.hp) : 1;
    }

    private feetOf(a: Actor): Point {
        return { x: a.unit.world.x + a.mesh.position.x, y: a.mesh.position.y, z: a.unit.world.z + a.mesh.position.z };
    }

    private sizeOf(a: Actor): { top: number; r: number } {
        const type = a.unit.type;
        return {
            top: getUnitVisualHeight(type.modelId ?? type.id) * a.unit.visualHeightScale(),
            r: Math.min(2.6, Math.max(0.55, type.collisionRadius * 0.75)),
        };
    }

    clear(): void {
        this.turned.length = 0;
        this.praying.clear();
        this.seen.clear();
        for (const mesh of this.meshes) mesh.geometry.instanceCount = 0;
    }

    dispose(): void {
        for (const mesh of this.meshes) {
            mesh.geometry.dispose();
            mesh.material.dispose();
        }
        this.shapes.dispose();
    }
}
