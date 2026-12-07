import {
    AdditiveBlending,
    BufferGeometry,
    CanvasTexture,
    Color,
    DoubleSide,
    DynamicDrawUsage,
    Group,
    InstancedBufferAttribute,
    InstancedMesh,
    Matrix4,
    MeshBasicMaterial,
    PlaneGeometry,
    Quaternion,
    RingGeometry,
    RepeatWrapping,
    SRGBColorSpace,
    ShaderMaterial,
    Sprite,
    SpriteMaterial,
    TextureLoader,
    Vector3,
    type Scene,
    type Texture,
} from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { colorForUnit } from './colors';
import type { BloomQuality } from './prefs';
import { isSecondarySeat, type SeatDef } from './seats';
import { actorSeat, actorTeam, type Actor, type SimEvent } from './sim';
import { attackNodeWorld, getUnitAttackNodeLocal, getUnitVisualHeight, instancedSkinOf } from './unitModels';
import { instancedSkinAttackWorld } from './instancedSkin';
import { projectileAimY } from './units';
import { THEME } from '../theme';
import { assetUrl } from './assets';

const MAX_CONVERT = 64;
const MAX_PRISM = 48;
/** half-width of each lightning card (world units before instance scale) */
const CORE_HALF_W = 0.28;
const GLOW_HALF_W = 0.55;
const TEX_URL = (): string => assetUrl('textures/fx/convert-ray-lightning.png');
/** a convert bolt's cards start this narrow and reach full width by {@link BEAM_TAPER_LEN} of the beam */
const BEAM_TAPER_START = 0.35;
const BEAM_TAPER_LEN = 0.1;
/** soft orb at each convert bolt's muzzle (world diameter at bolt width 1) — hides the cards' cut start */
const MUZZLE_ORB_SIZE = 2.1;

const _pos = new Vector3();
const _dir = new Vector3();
const _quat = new Quaternion();
const _scale = new Vector3();
const _mat = new Matrix4();
const _up = new Vector3(0, 1, 0);
const _axis = new Vector3();
const _color = new Color();
const _color2 = new Color();
const _white = new Color(0xffffff);
const _orb = new Color(THEME.projectileOrb);
const _frostBolt = new Color(0x9fd8ff);

const _sunCore = new Color(0xffff66);
const _skyCore = new Color(0xfff25a);

/** Soft god-ray from above into the prism (world units). */
const PRISM_SKY_H = 440;
/** Attack beam matches the previous sky look (soft sunlight pipe). */
const PRISM_ATTACK_W = 3.2;
const PRISM_ATTACK_HDR = 1.85;
    /** prism pipe gain with bloom on (bloom off uses 1.25): lower, since bloom adds the glow */
const PRISM_BLOOM_GAIN = 0.9;
/** convert bolt gain with bloom on (bloom off uses 1): lower, since bloom adds the glow */
const CONVERT_BLOOM_GAIN = 0.9;
/** brightest one card of a prism pipe gets per channel (soft cap) with bloom on; the pipe's 6 cards add up, to about 1.3 in the middle (the bloom threshold is 0.9). Effectively none without bloom */
const PRISM_BLOOM_CAP = 0.27;
const PRISM_CAP_OFF = 1000;
/** Sky shaft: much wider / much fainter than the attack pipe. */
const PRISM_SKY_W = PRISM_ATTACK_W * 27;
/** faint next to the attack beam: /50 read too opaque, /500 nearly vanished */
const PRISM_SKY_HDR = PRISM_ATTACK_HDR / 150;

/**
 * Crossed cards along +Y (beam length). More planes ≈ rounder pipe from the
 * side; 2 is enough for the wizard bolt, prism uses more so the sky shaft
 * doesn't go paper-thin when the camera catches a card edge-on.
 */
function makeBeamCardGeo(halfWidth: number, vRepeat: number, planes = 2, taper = false): BufferGeometry {
    const mk = (): PlaneGeometry => {
        const g = new PlaneGeometry(halfWidth * 2, 1, 1, taper ? 10 : 4);
        g.translate(0, 0.5, 0);
        if (taper) {
            // narrow at the muzzle, full width a short way along: no flat cut-off start
            const pos = g.attributes.position!;
            for (let i = 0; i < pos.count; i++) {
                const t = Math.min(1, pos.getY(i) / BEAM_TAPER_LEN);
                pos.setX(i, pos.getX(i) * (BEAM_TAPER_START + (1 - BEAM_TAPER_START) * t));
            }
            pos.needsUpdate = true;
        }
        const uv = g.attributes.uv;
        if (uv) {
            for (let i = 0; i < uv.count; i++) uv.setY(i, uv.getY(i)! * vRepeat);
            uv.needsUpdate = true;
        }
        return g;
    };
    const count = Math.max(2, Math.floor(planes));
    const parts: PlaneGeometry[] = [];
    for (let i = 0; i < count; i++) {
        const g = mk();
        g.rotateY((i * Math.PI) / count);
        parts.push(g);
    }
    const merged = mergeGeometries(parts, false);
    for (const g of parts) g.dispose();
    if (!merged) throw new Error('[conversionFx] failed to merge beam cards');
    return merged;
}

/** Radial falloff (bright core → transparent rim) for the muzzle orbs. */
function makeOrbTexture(): CanvasTexture {
    const size = 64;
    const canvas = document.createElement('canvas');
    canvas.width = canvas.height = size;
    const g = canvas.getContext('2d')!;
    const grad = g.createRadialGradient(size / 2, size / 2, 0, size / 2, size / 2, size / 2);
    grad.addColorStop(0, 'rgba(255,255,255,1)');
    grad.addColorStop(0.25, 'rgba(255,255,255,0.75)');
    grad.addColorStop(0.6, 'rgba(255,255,255,0.18)');
    grad.addColorStop(1, 'rgba(255,255,255,0)');
    g.fillStyle = grad;
    g.fillRect(0, 0, size, size);
    const tex = new CanvasTexture(canvas);
    tex.colorSpace = SRGBColorSpace;
    return tex;
}

/** Stable +Y → dir rotation (setFromUnitVectors alone blows up when nearly parallel). */
function quatFromUpTo(dir: Vector3, out: Quaternion): void {
    const d = dir.dot(_up);
    if (d > 0.999) {
        out.identity();
        return;
    }
    if (d < -0.999) {
        out.setFromAxisAngle(_axis.set(1, 0, 0), Math.PI);
        return;
    }
    out.setFromUnitVectors(_up, dir);
}

const _liveMuzzle = new Vector3();

/** Beam muzzle for FX / audio — matches sim {@link beamRayOrigin} policy. */
export function beamMuzzleWorld(caster: Actor): { x: number; y: number; z: number } {
    const ut = caster.unit.type;
    // GPU-skinned caster with an AttackNode on a bone: draw the beam from where that bone
    // is now (the wizard's staff tip mid-twirl), not the sim's fixed cast-pose point
    if (caster.mesh.userData.instancedSkin) {
        const skin = instancedSkinOf(ut.modelId ?? ut.id);
        const live = skin ? instancedSkinAttackWorld(caster.mesh, skin, _liveMuzzle) : null;
        if (live) return { x: live.x, y: live.y, z: live.z };
    }
    const authored = ut.rampBeam?.muzzleLocal;
    if (authored) {
        return attackNodeWorld(
            authored,
            caster.rx,
            caster.footY,
            caster.rz,
            caster.mesh.rotation.y,
            ut.meshScale,
        );
    }
    const modelKey = ut.modelId ?? ut.id;
    const local = getUnitAttackNodeLocal(modelKey);
    if (local) {
        return attackNodeWorld(
            local,
            caster.rx,
            caster.footY,
            caster.rz,
            caster.mesh.rotation.y,
            ut.meshScale,
        );
    }
    return {
        x: caster.rx,
        y: caster.footY + Math.max(1.6, ut.meshScale * 1.15),
        z: caster.rz,
    };
}

/**
 * Beam tip on a living victim — mesh pose so flyer stomps / hover bob / air-ram
 * lunges follow the 3D body. Sim {@link Actor.footY} stays at cruise during a
 * stamp (render-only dive).
 */
function beamAimWorld(victim: Actor): { x: number; y: number; z: number } {
    const vt = victim.unit.type;
    const mesh = victim.mesh;
    return {
        x: victim.unit.world.x + mesh.position.x,
        y: mesh.position.y + projectileAimY(vt) * vt.meshScale,
        z: victim.unit.world.z + mesh.position.z,
    };
}

/** where a beam meets victim `vi`: a wall at the sim's aim (its nearest stretch), anyone else {@link beamAimWorld} */
function victimAimWorld(caster: Actor, victim: Actor, vi: number): { x: number; y: number; z: number } {
    const aims = caster.beamAims;
    if (victim.unit.type.wall && aims.length >= vi * 3 + 3) {
        return { x: aims[vi * 3]!, y: aims[vi * 3 + 1]!, z: aims[vi * 3 + 2]! };
    }
    return beamAimWorld(victim);
}

type RayLayer = {
    core: InstancedMesh;
    glow: InstancedMesh;
    coreMat: MeshBasicMaterial;
    glowMat: MeshBasicMaterial;
    glowWidthMul: number;
};

/**
 * Procedural sunlight pipe — same noise family as ground fire tongues, but
 * shaped as a continuous yellow beam (no lightning PNG).
 */
const PRISM_VERT = /* glsl */ `
    varying vec2 vUv;
    varying vec3 vColor;
    void main() {
        vUv = uv;
        // InstancedMesh.setColorAt — Three already declares instanceColor.
        #ifdef USE_INSTANCING_COLOR
            vColor = instanceColor;
        #else
            vColor = vec3(1.0);
        #endif
        vec4 world = instanceMatrix * vec4(position, 1.0);
        gl_Position = projectionMatrix * modelViewMatrix * world;
    }
`;

const PRISM_FRAG = /* glsl */ `
    uniform float uTime;
    uniform float uGain;
    uniform float uCap;
    varying vec2 vUv;
    varying vec3 vColor;

    float fHash(vec2 p) {
        return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453);
    }
    float fNoise(vec2 p) {
        vec2 i = floor(p);
        vec2 f = fract(p);
        f = f * f * (3.0 - 2.0 * f);
        return mix(
            mix(fHash(i), fHash(i + vec2(1.0, 0.0)), f.x),
            mix(fHash(i + vec2(0.0, 1.0)), fHash(i + vec2(1.0, 1.0)), f.x),
            f.y
        );
    }

    void main() {
        // Dense along-beam fire churn flowing away from each pipe's origin (uv.y = 0):
        // the sky pillar pours down onto the cannon, the attack beam out onto the enemy.
        float t = uTime * 1.55;
        vec2 nUv = vec2(vUv.x * 2.6, vUv.y * 14.0 - t);
        float n = fNoise(nUv) * 0.6 + fNoise(nUv * 2.4 + 9.3) * 0.4;

        float r = abs(vUv.x - 0.5) * 2.0;
        // Soft pipe: bright core, thin luminous rim, hard cut at the edge.
        float core = smoothstep(0.68, 0.0, r);
        float sheath = smoothstep(1.0, 0.22, r);
        float body = sheath * (0.4 + 0.6 * core);
        body *= 0.78 + 0.28 * n;
        if (body < 0.03) discard;

        // White-hot center → bright yellow → warm fringe.
        vec3 hot = vec3(1.35, 1.28, 0.95);
        vec3 mid = vec3(1.15, 1.05, 0.12);
        vec3 edge = vec3(1.05, 0.55, 0.04);
        vec3 col = mix(edge, mid, core);
        col = mix(col, hot, core * core * (0.55 + 0.45 * n));
        col *= vColor * (1.35 + 0.4 * n) * uGain;
        // soft ceiling: the core stays hot, but with bloom on it never climbs far
        // past the bloom threshold, so the halo can't flood the screen
        col = col * uCap / (uCap + col);

        gl_FragColor = vec4(col, body);
    }
`;

function placeOnLayer(
    layer: RayLayer,
    n: number,
    ox: number,
    oy: number,
    oz: number,
    dirX: number,
    dirY: number,
    dirZ: number,
    len: number,
    width: number,
    core: Color,
    glow: Color,
    coreHdr: number,
    glowHdr: number,
): void {
    _pos.set(ox, oy, oz);
    _dir.set(dirX, dirY, dirZ);
    quatFromUpTo(_dir, _quat);
    _scale.set(width, len, width);
    _mat.compose(_pos, _quat, _scale);
    layer.core.setMatrixAt(n, _mat);
    _scale.set(width * layer.glowWidthMul, len, width * layer.glowWidthMul);
    _mat.compose(_pos, _quat, _scale);
    layer.glow.setMatrixAt(n, _mat);
    _color.copy(core).multiplyScalar(coreHdr);
    layer.core.setColorAt(n, _color);
    _color2.copy(glow).multiplyScalar(glowHdr);
    layer.glow.setColorAt(n, _color2);
}

function placePrismPipe(
    mesh: InstancedMesh,
    n: number,
    ox: number,
    oy: number,
    oz: number,
    dirX: number,
    dirY: number,
    dirZ: number,
    len: number,
    width: number,
    tint: Color,
    hdr: number,
): void {
    _pos.set(ox, oy, oz);
    _dir.set(dirX, dirY, dirZ);
    quatFromUpTo(_dir, _quat);
    _scale.set(width, len, width);
    _mat.compose(_pos, _quat, _scale);
    mesh.setMatrixAt(n, _mat);
    _color.copy(tint).multiplyScalar(hdr);
    mesh.setColorAt(n, _color);
}

function finishLayer(layer: RayLayer, n: number): void {
    layer.core.count = n;
    layer.glow.count = n;
    layer.core.instanceMatrix.needsUpdate = true;
    layer.glow.instanceMatrix.needsUpdate = true;
    if (layer.core.instanceColor) layer.core.instanceColor.needsUpdate = true;
    if (layer.glow.instanceColor) layer.glow.instanceColor.needsUpdate = true;
}

/** a lightning bolt (UnitType.lightning) shows this long (s), and this wide */
const BOLT_SECONDS = 0.28;
const BOLT_WIDTH = 1.15;
/** a bolt zigzags: this many pieces, its kinks out sideways up to this share of its length (capped, m) */
const BOLT_PIECES = 7;
const BOLT_JAG = 0.08;
const BOLT_JAG_MAX = 2.5;
/** the kinks jump to new places this often (s) — it writhes while it shows */
const BOLT_FLICKER = 0.045;
/** most bolt pieces drawn at once (every bolt's pieces and side forks) */
const MAX_BOLT_PIECES = 1024;
const _side = new Vector3();
const _up2 = new Vector3();
const _knot = new Vector3();
const _prev = new Vector3();

/** a fixed pseudo-random −1..1 from two numbers (a bolt's own kinks, render only) */
function jitter(a: number, b: number): number {
    const v = Math.sin(a * 12.9898 + b * 78.233) * 43758.5453;
    return (v - Math.floor(v)) * 2 - 1;
}

/** a holy thread's width (world units) and the most threads / halos drawn */
const HOLY_THREAD_W = 0.55;
const MAX_HOLY = 64;
/** soft glow at a monk's hands (world diameter) */
const HOLY_ORB_SIZE = 1.3;
const _holyGold = new Color(0xffd77a);

/**
 * The monk's convert thread (convertRay.look 'holy'): a calm, thin golden line, brighter in
 * the middle, with motes of light drifting along it from the victim back to the caster (uv.y 0): drawn in.
 */
const HOLY_THREAD_FRAG = /* glsl */ `
    uniform float uTime;
    uniform float uGain;
    varying vec2 vUv;
    varying vec3 vColor;
    void main() {
        float r = abs(vUv.x - 0.5) * 2.0;
        float line = smoothstep(1.0, 0.0, r);
        line *= line;
        // a slow shimmer running along it toward the monk, never a flicker
        float shimmer = 0.8 + 0.2 * sin(vUv.y * 11.0 + uTime * 2.2);
        // motes: soft beads of light flowing in from the victim to the monk
        float d = abs(fract(vUv.y * 7.0 + uTime * 0.8) - 0.5);
        float mote = smoothstep(0.07, 0.0, d - 0.01) * smoothstep(0.9, 0.2, r);
        // fade in off the hands, and out into the victim
        float ends = smoothstep(0.0, 0.06, vUv.y) * smoothstep(1.0, 0.94, vUv.y);
        float a = (line * 0.5 * shimmer + mote * 0.85) * ends;
        if (a < 0.01) discard;
        vec3 gold = vec3(1.0, 0.78, 0.35);
        vec3 white = vec3(1.25, 1.18, 1.0);
        vec3 col = mix(gold, white, clamp(line * line + mote, 0.0, 1.0)) * vColor * uGain;
        gl_FragColor = vec4(col, a);
    }
`;

/** a flat halo ring: `aProgress` 0..1 of it lit (from the front, clockwise from above), the rest faint */
const HALO_VERT = /* glsl */ `
    attribute float aProgress;
    varying float vProgress;
    varying float vAngle;
    varying float vRadial;
    void main() {
        vProgress = aProgress;
        vAngle = atan(position.x, -position.z);
        vRadial = (length(position.xz) - 0.78) / 0.22;
        vec4 world = instanceMatrix * vec4(position, 1.0);
        gl_Position = projectionMatrix * modelViewMatrix * world;
    }
`;
const HALO_FRAG = /* glsl */ `
    uniform float uTime;
    uniform float uGain;
    varying float vProgress;
    varying float vAngle;
    varying float vRadial;
    void main() {
        float at = (vAngle + 3.14159265) / 6.2831853;
        float lit = step(at, vProgress);
        // soft at both rims, brightest along the middle of the band
        float band = smoothstep(0.0, 0.35, vRadial) * smoothstep(1.0, 0.65, vRadial);
        // the filling edge glows a little brighter
        float edge = smoothstep(0.06, 0.0, abs(at - vProgress)) * step(0.001, vProgress);
        float a = band * mix(0.16, 0.9 + 0.1 * sin(uTime * 3.0), lit) + band * edge * 0.6;
        if (a < 0.01) discard;
        vec3 col = mix(vec3(1.0, 0.8, 0.4), vec3(1.25, 1.15, 0.95), lit) * uGain;
        gl_FragColor = vec4(col, a);
    }
`;

/**
 * Sustained conversion beams — textured lightning cards + soft glow.
 * Prism ramp beams use a procedural yellow fire-pipe shader (no lightning PNG).
 */
export class ConversionFx {
    private readonly group = new Group();
    private readonly convert: RayLayer;
    /** lightning bolts' zigzag pieces (own pool: a volley of many wizards is hundreds) */
    private readonly bolt: RayLayer;
    private readonly prismMesh: InstancedMesh;
    private readonly prismMat: ShaderMaterial;
    private readonly texture: Texture;
    /** muzzle orbs, one per casting convert unit (camera-facing soft glow) */
    private readonly orbs: Sprite[] = [];
    private readonly orbTexture: CanvasTexture;
    private orbGain = 1;
    /** the monk's look (convertRay.look 'holy'): golden threads, and halos over the victims */
    private readonly holyMesh: InstancedMesh;
    private readonly holyMat: ShaderMaterial;
    private readonly haloMesh: InstancedMesh;
    private readonly haloMat: ShaderMaterial;
    private readonly haloProgress: InstancedBufferAttribute;
    private readonly haloSeen = new Set<Actor>();
    /** lightning bolts still on screen (born at sim time `born`) */
    private bolts: { caster: number; leap: boolean; frost: boolean; x0: number; y0: number; z0: number; x1: number; y1: number; z1: number; born: number }[] = [];
    roster: SeatDef[] = [];

    constructor(scene: Scene) {
        this.texture = new TextureLoader().load(TEX_URL());
        this.texture.colorSpace = SRGBColorSpace;
        this.texture.wrapS = RepeatWrapping;
        this.texture.wrapT = RepeatWrapping;
        this.texture.repeat.set(1, 1);

        this.convert = this.makeLayer(this.texture, 0xa8f7ff, MAX_CONVERT);
        this.bolt = this.makeLayer(this.texture, 0xa8f7ff, MAX_BOLT_PIECES);

        this.prismMat = new ShaderMaterial({
            uniforms: {
                uTime: { value: 0 },
                uGain: { value: 1 },
                uCap: { value: PRISM_CAP_OFF },
            },
            vertexShader: PRISM_VERT,
            fragmentShader: PRISM_FRAG,
            transparent: true,
            depthWrite: false,
            depthTest: true,
            side: DoubleSide,
            blending: AdditiveBlending,
            fog: false,
            toneMapped: false,
        });
        // 6 radial cards ≈ pipe from every yaw (2 cards go paper-thin edge-on).
        this.prismMesh = new InstancedMesh(makeBeamCardGeo(CORE_HALF_W, 1, 6), this.prismMat, MAX_PRISM);
        this.prismMesh.instanceMatrix.setUsage(DynamicDrawUsage);
        this.prismMesh.frustumCulled = false;
        this.prismMesh.count = 0;
        this.prismMesh.renderOrder = 50;
        for (let i = 0; i < MAX_PRISM; i++) this.prismMesh.setColorAt(i, _sunCore);
        this.group.add(this.prismMesh);

        this.holyMat = new ShaderMaterial({
            uniforms: { uTime: { value: 0 }, uGain: { value: 1 } },
            vertexShader: PRISM_VERT,
            fragmentShader: HOLY_THREAD_FRAG,
            transparent: true,
            depthWrite: false,
            depthTest: true,
            side: DoubleSide,
            blending: AdditiveBlending,
            fog: false,
            toneMapped: false,
        });
        this.holyMesh = new InstancedMesh(makeBeamCardGeo(0.5, 1, 4), this.holyMat, MAX_HOLY);
        this.holyMesh.instanceMatrix.setUsage(DynamicDrawUsage);
        this.holyMesh.frustumCulled = false;
        this.holyMesh.count = 0;
        this.holyMesh.renderOrder = 50;
        for (let i = 0; i < MAX_HOLY; i++) this.holyMesh.setColorAt(i, _white);
        this.group.add(this.holyMesh);

        const ring = new RingGeometry(0.78, 1, 48, 1);
        ring.rotateX(-Math.PI / 2);
        this.haloProgress = new InstancedBufferAttribute(new Float32Array(MAX_HOLY), 1);
        this.haloProgress.setUsage(DynamicDrawUsage);
        ring.setAttribute('aProgress', this.haloProgress);
        this.haloMat = new ShaderMaterial({
            uniforms: { uTime: { value: 0 }, uGain: { value: 1 } },
            vertexShader: HALO_VERT,
            fragmentShader: HALO_FRAG,
            transparent: true,
            depthWrite: false,
            depthTest: true,
            side: DoubleSide,
            blending: AdditiveBlending,
            fog: false,
            toneMapped: false,
        });
        this.haloMesh = new InstancedMesh(ring, this.haloMat, MAX_HOLY);
        this.haloMesh.instanceMatrix.setUsage(DynamicDrawUsage);
        this.haloMesh.frustumCulled = false;
        this.haloMesh.count = 0;
        this.haloMesh.renderOrder = 51;
        this.group.add(this.haloMesh);

        this.orbTexture = makeOrbTexture();
        for (let i = 0; i < MAX_CONVERT; i++) {
            const orb = new Sprite(
                new SpriteMaterial({
                    map: this.orbTexture,
                    transparent: true,
                    depthWrite: false,
                    blending: AdditiveBlending,
                    fog: false,
                    toneMapped: false,
                }),
            );
            orb.visible = false;
            orb.renderOrder = 51;
            this.orbs.push(orb);
            this.group.add(orb);
        }

        scene.add(this.group);
    }

    private makeLayer(map: Texture, glowHex: number, max: number): RayLayer {
        const coreMat = new MeshBasicMaterial({
            map,
            color: 0xffffff,
            transparent: true,
            opacity: 1,
            depthWrite: false,
            depthTest: true,
            side: DoubleSide,
            blending: AdditiveBlending,
            fog: false,
            toneMapped: false,
        });
        const glowMat = new MeshBasicMaterial({
            map,
            color: glowHex,
            transparent: true,
            opacity: 0.7,
            depthWrite: false,
            depthTest: true,
            side: DoubleSide,
            blending: AdditiveBlending,
            fog: false,
            toneMapped: false,
        });
        const core = new InstancedMesh(makeBeamCardGeo(CORE_HALF_W, 2.5, 2, true), coreMat, max);
        const glow = new InstancedMesh(makeBeamCardGeo(GLOW_HALF_W, 1.8, 2, true), glowMat, max);
        for (const mesh of [core, glow]) {
            mesh.instanceMatrix.setUsage(DynamicDrawUsage);
            mesh.frustumCulled = false;
            mesh.count = 0;
            mesh.renderOrder = 50;
            this.group.add(mesh);
        }
        for (let i = 0; i < max; i++) {
            core.setColorAt(i, _white);
            glow.setColorAt(i, _orb);
        }
        return { core, glow, coreMat, glowMat, glowWidthMul: 1.85 };
    }

    /** this frame's lightning bolts (UnitType.lightning): drawn by {@link update} for a moment */
    addBolts(events: readonly SimEvent[], simTime: number): void {
        for (const e of events) {
            if (e.kind !== 'lightningBolt') continue;
            this.bolts.push({ caster: e.caster, leap: e.leap, frost: !!e.frost, x0: e.x0, y0: e.y0, z0: e.z0, x1: e.x1, y1: e.y1, z1: e.z1, born: simTime });
        }
    }

    /**
     * Bloom owns the screen-space halo. With bloom on, keep convert/prism pipes
     * cooler and at bloom-off widths — hotter cards / wider glow just blow out.
     * Soft look with bloom off is just additive cards.
     */
    setBloomComp(bloom: BloomQuality): void {
        if (bloom === 'off') {
            this.convert.glowWidthMul = 1.85;
            this.convert.coreMat.color.setRGB(1, 1, 1);
            this.convert.glowMat.color.setRGB(0.66, 0.97, 1);
            this.prismMat.uniforms.uGain!.value = 1.25;
            this.prismMat.uniforms.uCap!.value = PRISM_CAP_OFF;
            this.orbGain = 1;
            this.holyMat.uniforms.uGain!.value = 1.2;
            this.haloMat.uniforms.uGain!.value = 1.2;
            this.matchBoltLayer();
            return;
        }
        this.holyMat.uniforms.uGain!.value = CONVERT_BLOOM_GAIN;
        this.haloMat.uniforms.uGain!.value = CONVERT_BLOOM_GAIN;
        this.orbGain = CONVERT_BLOOM_GAIN;
        // same recipe as prism: lower gain, no widen — bloom supplies the glow
        this.convert.glowWidthMul = 1.85;
        this.convert.coreMat.color.setRGB(CONVERT_BLOOM_GAIN, CONVERT_BLOOM_GAIN, CONVERT_BLOOM_GAIN);
        this.convert.glowMat.color.setRGB(
            0.66 * CONVERT_BLOOM_GAIN,
            0.97 * CONVERT_BLOOM_GAIN,
            CONVERT_BLOOM_GAIN,
        );
        this.prismMat.uniforms.uGain!.value = PRISM_BLOOM_GAIN;
        this.prismMat.uniforms.uCap!.value = PRISM_BLOOM_CAP;
        this.matchBoltLayer();
    }

    /** the bolts look like the convert ray did (same gains) */
    private matchBoltLayer(): void {
        this.bolt.glowWidthMul = this.convert.glowWidthMul;
        this.bolt.coreMat.color.copy(this.convert.coreMat.color);
        this.bolt.glowMat.color.copy(this.convert.glowMat.color);
    }

    /**
     * Draw convert + prism beams. Prism uses the fire-pipe shader.
     * `simTime` is battle elapsed seconds so scroll/pulse freeze when the sim pauses.
     */
    update(actors: readonly Actor[], simTime = 0): void {
        this.texture.offset.y = (simTime * 1.8) % 1;
        this.prismMat.uniforms.uTime!.value = simTime;
        this.holyMat.uniforms.uTime!.value = simTime;
        this.haloMat.uniforms.uTime!.value = simTime;
        let hn = 0;
        let halos = 0;
        this.haloSeen.clear();

        const pulse = 0.92 + 0.08 * Math.sin(simTime * 12);
        this.convert.coreMat.opacity = pulse;
        this.convert.glowMat.opacity = 0.55 + 0.2 * pulse;
        this.bolt.coreMat.opacity = 1;
        this.bolt.glowMat.opacity = 0.75;

        let cn = 0;
        let pn = 0;
        let on = 0;
        for (const caster of actors) {
            if (!caster.alive || !caster.convertRayActive) continue;
            const isRamp = !!caster.unit.type.rampBeam;
            const isConvert = !!caster.unit.type.convertRay;
            if (!isRamp && !isConvert) continue;

            const from = beamMuzzleWorld(caster);

            if (isRamp) {
                // Visual charge curve off for now — beam always at full width/HDR on lock
                // (damage still ramps in sim). Reintroduce rampOf when tuning shine-with-charge.
                if (pn < MAX_PRISM) {
                    const skyPulse = 0.88 + 0.12 * Math.sin(simTime * 2.2 + caster.index);
                    placePrismPipe(
                        this.prismMesh,
                        pn++,
                        from.x,
                        from.y + PRISM_SKY_H,
                        from.z,
                        0,
                        -1,
                        0,
                        PRISM_SKY_H,
                        PRISM_SKY_W * skyPulse,
                        _skyCore,
                        PRISM_SKY_HDR,
                    );
                }

                const victims =
                    caster.rampBeamTargets?.length > 0
                        ? caster.rampBeamTargets
                        : caster.rampBeamTarget
                          ? [caster.rampBeamTarget]
                          : [];
                const atkPulse = 0.88 + 0.12 * Math.sin(simTime * 2.2 + caster.index);
                const atkW = PRISM_ATTACK_W * atkPulse;
                const atkHdr = PRISM_ATTACK_HDR;
                for (let vi = 0; vi < victims.length; vi++) {
                    const victim = victims[vi]!;
                    if (!victim.alive) continue;
                    const to = victimAimWorld(caster, victim, vi);
                    _dir.set(to.x - from.x, to.y - from.y, to.z - from.z);
                    const len = Math.max(_dir.length(), 0.35);
                    _dir.multiplyScalar(1 / len);
                    if (pn < MAX_PRISM) {
                        placePrismPipe(
                            this.prismMesh,
                            pn++,
                            from.x,
                            from.y,
                            from.z,
                            _dir.x,
                            _dir.y,
                            _dir.z,
                            len,
                            atkW,
                            _skyCore,
                            atkHdr,
                        );
                    }
                }
                continue;
            }

            const victims =
                caster.convertTargets?.length > 0
                    ? caster.convertTargets
                    : caster.convertTarget
                      ? [caster.convertTarget]
                      : [null];

            if (caster.unit.type.convertRay?.look === 'holy') {
                // the monk: a soft golden glow at his hands, a calm thread to each victim, a halo over it
                const orb = on < this.orbs.length ? this.orbs[on++] : null;
                if (orb) {
                    const size = HOLY_ORB_SIZE * (0.92 + 0.08 * Math.sin(simTime * 3 + caster.index));
                    orb.position.set(from.x, from.y, from.z);
                    orb.scale.set(size, size, 1);
                    orb.material.color.copy(_holyGold).multiplyScalar(this.orbGain * 0.8);
                    orb.visible = true;
                }
                for (let vi = 0; vi < victims.length; vi++) {
                    const victim = victims[vi];
                    let to: { x: number; y: number; z: number };
                    if (victim?.alive && victim.convertBy === caster) to = beamAimWorld(victim);
                    else if (vi === 0) to = { x: caster.convertRayTipX, y: caster.convertRayTipY, z: caster.convertRayTipZ };
                    else if (victim?.alive) to = victimAimWorld(caster, victim, vi);
                    else continue;
                    _dir.set(to.x - from.x, to.y - from.y, to.z - from.z);
                    const len = Math.max(_dir.length(), 0.35);
                    _dir.multiplyScalar(1 / len);
                    if (hn < MAX_HOLY) placePrismPipe(this.holyMesh, hn++, from.x, from.y, from.z, _dir.x, _dir.y, _dir.z, len, HOLY_THREAD_W, _white, 1);
                    // the halo: once per victim being turned, filled as far as it has come
                    if (victim?.alive && victim.convertBy === caster && !this.haloSeen.has(victim) && halos < MAX_HOLY) {
                        this.haloSeen.add(victim);
                        const vt = victim.unit.type;
                        const top = getUnitVisualHeight(vt.modelId ?? vt.id) * victim.unit.visualHeightScale();
                        const r = Math.min(2.6, Math.max(0.55, vt.collisionRadius * 0.75));
                        _pos.set(
                            victim.unit.world.x + victim.mesh.position.x,
                            victim.mesh.position.y + top + 0.45 + 0.08 * Math.sin(simTime * 2 + victim.index),
                            victim.unit.world.z + victim.mesh.position.z,
                        );
                        _quat.identity();
                        _scale.set(r, 1, r);
                        _mat.compose(_pos, _quat, _scale);
                        this.haloMesh.setMatrixAt(halos, _mat);
                        this.haloProgress.setX(halos, victim.hp > 0 ? Math.min(1, victim.convertProgress / victim.hp) : 1);
                        halos++;
                    }
                }
                continue;
            }

            const team = actorTeam(caster);
            const seat = actorSeat(caster);
            const teamHex = colorForUnit(team, isSecondarySeat(this.roster, seat)).hex;

            // the bolt leaves a small ball of light, not a cut card edge
            const orb = on < this.orbs.length ? this.orbs[on++] : null;
            if (orb) {
                const size = MUZZLE_ORB_SIZE * (0.9 + 0.12 * Math.sin(simTime * 10 + caster.index));
                orb.position.set(from.x, from.y, from.z);
                orb.scale.set(size, size, 1);
                orb.material.color.setHex(teamHex).lerp(_orb, 0.5).multiplyScalar(this.orbGain * (0.75 + 0.25 * pulse));
                orb.visible = true;
            }

            for (let vi = 0; vi < victims.length; vi++) {
                if (cn >= MAX_CONVERT) break;
                const victim = victims[vi];
                if (victim?.alive && victim.convertBy === caster) {
                    const to = beamAimWorld(victim);
                    _dir.set(to.x - from.x, to.y - from.y, to.z - from.z);
                } else if (vi === 0) {
                    // Sim tip (ward clip or pre-lock torso). Locked channels use
                    // mesh aim above so flyer stomps follow the body.
                    _dir.set(
                        caster.convertRayTipX - from.x,
                        caster.convertRayTipY - from.y,
                        caster.convertRayTipZ - from.z,
                    );
                } else if (victim?.alive) {
                    const to = victimAimWorld(caster, victim, vi);
                    _dir.set(to.x - from.x, to.y - from.y, to.z - from.z);
                } else {
                    continue;
                }
                const len = Math.max(_dir.length(), 0.35);
                _dir.multiplyScalar(1 / len);
                const width = 1.05 + 0.12 * Math.sin(simTime * 10 + caster.index + vi);
                _color.setHex(teamHex).lerp(_orb, 0.5);
                placeOnLayer(
                    this.convert,
                    cn++,
                    from.x,
                    from.y,
                    from.z,
                    _dir.x,
                    _dir.y,
                    _dir.z,
                    len,
                    width,
                    _white,
                    _color,
                    1,
                    1,
                );
            }
        }
        // lightning bolts: a short, bright crack each, fading out — zigzag, writhing; one straight from
        // the hands (the caster's live muzzle), one that leaped on from where the last struck
        let bn = 0;
        if (this.bolts.length > 0) {
            this.bolts = this.bolts.filter((b) => simTime - b.born < BOLT_SECONDS && simTime >= b.born - 1);
            const flick = Math.floor(simTime / BOLT_FLICKER);
            for (let bi = 0; bi < this.bolts.length; bi++) {
                const b = this.bolts[bi]!;
                if (bn + BOLT_PIECES + 1 > MAX_BOLT_PIECES) break;
                const caster = actors[b.caster];
                let fx = b.x0;
                let fy = b.y0;
                let fz = b.z0;
                if (!b.leap && caster?.alive) {
                    const m = beamMuzzleWorld(caster);
                    fx = m.x;
                    fy = m.y;
                    fz = m.z;
                }
                _dir.set(b.x1 - fx, b.y1 - fy, b.z1 - fz);
                const len = Math.max(_dir.length(), 0.35);
                _dir.multiplyScalar(1 / len);
                // sideways and the other sideways, across the bolt
                _side.set(-_dir.z, 0, _dir.x);
                if (_side.lengthSq() < 1e-6) _side.set(1, 0, 0);
                _side.normalize();
                _up2.crossVectors(_side, _dir).normalize();
                const jag = Math.min(BOLT_JAG_MAX, len * BOLT_JAG);
                const fade = 1 - (simTime - b.born) / BOLT_SECONDS;
                const width = BOLT_WIDTH * (0.7 + 0.3 * fade);
                const teamHex = caster
                    ? colorForUnit(actorTeam(caster), isSecondarySeat(this.roster, actorSeat(caster))).hex
                    : 0xa8f7ff;
                // a Frost Bolt is ice: pale blue-white, the team's colour only a hint
                if (b.frost) _color.setHex(teamHex).lerp(_frostBolt, 0.8);
                else _color.setHex(teamHex).lerp(_orb, 0.5);
                const seed = b.born * 7.31 + bi * 1.618 + b.caster * 0.37;
                _prev.set(fx, fy, fz);
                // a fork: off one kink in the middle, now and then
                const forkAt = jitter(seed, flick + 0.5) > 0 ? 2 + Math.floor((jitter(seed, flick + 0.9) * 0.5 + 0.5) * (BOLT_PIECES - 3)) : -1;
                for (let k = 1; k <= BOLT_PIECES; k++) {
                    const t = k / BOLT_PIECES;
                    // out the most mid-bolt, none at the hands or on the foe
                    const env = k === BOLT_PIECES ? 0 : Math.sin(Math.PI * t);
                    const ox = jitter(seed + k, flick) * jag * env;
                    const oy = jitter(seed - k, flick) * jag * 0.6 * env;
                    _knot.set(fx + (b.x1 - fx) * t, fy + (b.y1 - fy) * t, fz + (b.z1 - fz) * t)
                        .addScaledVector(_side, ox)
                        .addScaledVector(_up2, oy);
                    _dir.subVectors(_knot, _prev);
                    const pl = Math.max(_dir.length(), 0.05);
                    _dir.multiplyScalar(1 / pl);
                    placeOnLayer(this.bolt, bn++, _prev.x, _prev.y, _prev.z, _dir.x, _dir.y, _dir.z, pl, width, _white, _color, 1.4 * fade, 1.2 * fade);
                    if (k === forkAt) {
                        // a thin side branch running off into nothing
                        const fl = len * 0.22;
                        const sgn = jitter(seed, flick + 0.3) > 0 ? 1 : -1;
                        _dir.set(b.x1 - fx, b.y1 - fy, b.z1 - fz).normalize().addScaledVector(_side, 0.9 * sgn).addScaledVector(_up2, -0.3).normalize();
                        placeOnLayer(this.bolt, bn++, _knot.x, _knot.y, _knot.z, _dir.x, _dir.y, _dir.z, fl, width * 0.5, _white, _color, 0.9 * fade, 0.7 * fade);
                    }
                    _prev.copy(_knot);
                }
            }
        }
        finishLayer(this.bolt, bn);
        finishLayer(this.convert, cn);
        for (let i = on; i < this.orbs.length; i++) this.orbs[i]!.visible = false;
        this.prismMesh.count = pn;
        this.prismMesh.instanceMatrix.needsUpdate = true;
        if (this.prismMesh.instanceColor) this.prismMesh.instanceColor.needsUpdate = true;
        this.holyMesh.count = hn;
        this.holyMesh.instanceMatrix.needsUpdate = true;
        if (this.holyMesh.instanceColor) this.holyMesh.instanceColor.needsUpdate = true;
        this.haloMesh.count = halos;
        this.haloMesh.instanceMatrix.needsUpdate = true;
        this.haloProgress.needsUpdate = true;
    }

    clear(): void {
        this.bolts.length = 0;
        this.convert.core.count = 0;
        this.convert.glow.count = 0;
        this.bolt.core.count = 0;
        this.bolt.glow.count = 0;
        for (const orb of this.orbs) orb.visible = false;
        this.prismMesh.count = 0;
        this.holyMesh.count = 0;
        this.haloMesh.count = 0;
    }

    dispose(): void {
        this.group.removeFromParent();
        this.convert.core.geometry.dispose();
        this.convert.glow.geometry.dispose();
        this.convert.coreMat.dispose();
        this.convert.glowMat.dispose();
        this.bolt.core.geometry.dispose();
        this.bolt.glow.geometry.dispose();
        this.bolt.coreMat.dispose();
        this.bolt.glowMat.dispose();
        this.prismMesh.geometry.dispose();
        this.prismMat.dispose();
        this.holyMesh.geometry.dispose();
        this.holyMat.dispose();
        this.haloMesh.geometry.dispose();
        this.haloMat.dispose();
        this.texture.dispose();
        for (const orb of this.orbs) orb.material.dispose();
        this.orbTexture.dispose();
    }
}
