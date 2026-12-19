import {
    AdditiveBlending,
    BufferGeometry,
    CanvasTexture,
    Color,
    DoubleSide,
    DynamicDrawUsage,
    Group,
    InstancedMesh,
    Matrix4,
    MeshBasicMaterial,
    PlaneGeometry,
    Quaternion,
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
import { attackNodeWorld, getUnitAttackNodeLocal, instancedSkinOf } from './unitModels';
import { HolyFx } from './holyFx';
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
/** where the prism beam burns into its victim: a hot spot, rings of light, sparks spraying back */
const PRISM_SPARKS = 10;
/** seconds one spark flies before the next takes its place */
const PRISM_SPARK_LIFE = 0.45;
/** seconds one light ring takes to spread out and fade */
const PRISM_RING_LIFE = 1.1;
/** doublings of the beam's damage until it looks fully charged (≈ 10 → 2560 dps at 8) */
const PRISM_FULL_DOUBLINGS = 8;
const _prismWhite = new Color(0xfffbe0);
const _prismSpark = new Color(0xffe27a);

/** a thin soft ring on a transparent field (the prism's light ring) */
function makeRingTexture(): CanvasTexture {
    const size = 128;
    const canvas = document.createElement('canvas');
    canvas.width = canvas.height = size;
    const g = canvas.getContext('2d')!;
    const grad = g.createRadialGradient(size / 2, size / 2, 0, size / 2, size / 2, size / 2);
    grad.addColorStop(0, 'rgba(255,255,255,0)');
    grad.addColorStop(0.62, 'rgba(255,255,255,0)');
    grad.addColorStop(0.8, 'rgba(255,255,255,0.9)');
    grad.addColorStop(0.9, 'rgba(255,255,255,0.35)');
    grad.addColorStop(1, 'rgba(255,255,255,0)');
    g.fillStyle = grad;
    g.fillRect(0, 0, size, size);
    const tex = new CanvasTexture(canvas);
    tex.colorSpace = SRGBColorSpace;
    return tex;
}

/** 0 on lock → 1 once the prism's damage has doubled {@link PRISM_FULL_DOUBLINGS} times (eased in) */
function prismCharge(lockT: number, doubleEvery: number): number {
    const u = Math.min(1, lockT / Math.max(0.05, doubleEvery) / PRISM_FULL_DOUBLINGS);
    return u * u * (3 - 2 * u);
}

/** a fixed pseudo-random −1..1 per (seed, n) — sparks fly the same way every frame of their life */
function hash11(seed: number, n: number): number {
    const v = Math.sin(seed * 12.9898 + n * 78.233) * 43758.5453;
    return (v - Math.floor(v)) * 2 - 1;
}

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

/** soft glow at a monk's hands (world diameter) */
const HOLY_ORB_SIZE = 1.3;
const _holyGold = new Color(0xffd77a);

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
    /** prism impacts: hot spot + white core, light rings, sparks (one set per locked victim) */
    private readonly impactGlow: Sprite[] = [];
    private readonly impactCore: Sprite[] = [];
    private readonly impactRings: Sprite[] = [];
    private readonly impactSparks: Sprite[] = [];
    private readonly ringTexture: CanvasTexture;
    /** the monk's look (convertRay.look 'holy') */
    private readonly holy: HolyFx;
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

        this.holy = new HolyFx(this.group);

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

        this.ringTexture = makeRingTexture();
        const additive = (map: Texture, order: number, overlay: boolean): Sprite => {
            const sp = new Sprite(
                new SpriteMaterial({
                    map,
                    transparent: true,
                    depthWrite: false,
                    // the hot spot and its rings sit on the body's surface: hidden where the body is in front
                    depthTest: !overlay,
                    blending: AdditiveBlending,
                    fog: false,
                    toneMapped: false,
                }),
            );
            sp.visible = false;
            sp.renderOrder = order;
            this.group.add(sp);
            return sp;
        };
        for (let i = 0; i < MAX_PRISM; i++) {
            this.impactGlow.push(additive(this.orbTexture, 52, false));
            this.impactCore.push(additive(this.orbTexture, 53, false));
            this.impactRings.push(additive(this.ringTexture, 52, false), additive(this.ringTexture, 52, false));
            for (let k = 0; k < PRISM_SPARKS; k++) this.impactSparks.push(additive(this.orbTexture, 53, false));
        }

        scene.add(this.group);
    }

    /**
     * The prism beam burning into victim `slot`: a hot spot on its near surface that grows as the
     * damage ramps (`lockT` seconds held, doubling every `doubleEvery`), two light rings spreading
     * from it in turn, and sparks spraying back and out toward the prism.
     */
    private prismImpact(
        slot: number,
        to: { x: number; y: number; z: number },
        dir: Vector3,
        radius: number,
        lockT: number,
        doubleEvery: number,
        simTime: number,
        seed: number,
    ): void {
        // charging: from a faint pin-prick on lock to a blazing spot when the damage has ramped
        const charge = prismCharge(lockT, doubleEvery);
        const base = Math.max(1.1, Math.min(radius, 4) * 0.65) * (0.3 + 1.3 * charge);
        // where the beam meets the body (its circle), and a little more toward the prism, so the
        // camera-facing sprites stand in front of the surface instead of cutting into it
        const back = radius * 1.05 + base * 0.45;
        const px = to.x - dir.x * back;
        const py = to.y - dir.y * back;
        const pz = to.z - dir.z * back;
        const bright = this.orbGain * (0.25 + 1.0 * charge);
        // a calm shimmer, a little quicker as it heats
        const flicker = 0.94 + 0.06 * Math.sin(simTime * (8 + 14 * charge) + seed);
        const g = this.impactGlow[slot]!;
        g.position.set(px, py, pz);
        g.scale.setScalar(base * 1.6 * flicker);
        g.material.color.copy(_skyCore).multiplyScalar(bright * 1.1);
        g.visible = true;
        const c = this.impactCore[slot]!;
        c.position.set(px, py, pz);
        c.scale.setScalar(base * 0.55 * flicker);
        c.material.color.copy(_prismWhite).multiplyScalar(bright * 1.6);
        c.visible = true;
        // rings only once it is well charged, slow and faint: heat rippling off the spot
        for (let r = 0; r < 2; r++) {
            const ring = this.impactRings[slot * 2 + r]!;
            const ringOn = Math.max(0, (charge - 0.35) / 0.65);
            if (ringOn <= 0) {
                ring.visible = false;
                continue;
            }
            const age = ((simTime + seed * 0.13 + r * PRISM_RING_LIFE * 0.5) % PRISM_RING_LIFE) / PRISM_RING_LIFE;
            ring.position.set(px, py, pz);
            ring.scale.setScalar(base * (0.8 + 1.2 * age));
            ring.material.color.copy(_skyCore).multiplyScalar(this.orbGain * 0.45 * ringOn * (1 - age) * (1 - age));
            ring.visible = true;
        }
        // a frame across the beam: sparks go back toward the prism and out to the sides
        _side.set(-dir.z, 0, dir.x);
        if (_side.lengthSq() < 1e-6) _side.set(1, 0, 0);
        _side.normalize();
        _up2.crossVectors(_side, dir).normalize();
        const sparks = Math.round(PRISM_SPARKS * charge);
        for (let k = 0; k < PRISM_SPARKS; k++) {
            const sp = this.impactSparks[slot * PRISM_SPARKS + k]!;
            if (k >= sparks) {
                sp.visible = false;
                continue;
            }
            const phase = simTime / PRISM_SPARK_LIFE + k / PRISM_SPARKS;
            const gen = Math.floor(phase);
            const t = phase - gen;
            const n = seed * 31 + k * 7 + gen * 13;
            const out = 0.6 + 0.4 * Math.abs(hash11(n, 1));
            const sx = hash11(n, 2);
            const sy = hash11(n, 3);
            const dist = base * (0.4 + 1.6 * out) * t * (0.5 + 0.5 * charge);
            // back along the beam, fanned out, then falling
            const ox = -dir.x * dist * 0.7 + (_side.x * sx + _up2.x * sy) * dist;
            const oy = -dir.y * dist * 0.7 + (_side.y * sx + _up2.y * sy) * dist + dist * 0.5 - 6 * t * t;
            const oz = -dir.z * dist * 0.7 + (_side.z * sx + _up2.z * sy) * dist;
            sp.position.set(px + ox, py + oy, pz + oz);
            sp.scale.setScalar(base * 0.16 * (1 - t * 0.6));
            sp.material.color.copy(_prismSpark).multiplyScalar(this.orbGain * 1.4 * (1 - t));
            sp.visible = true;
        }
    }

    private hideImpacts(from: number): void {
        for (let i = from; i < MAX_PRISM; i++) {
            this.impactGlow[i]!.visible = false;
            this.impactCore[i]!.visible = false;
            this.impactRings[i * 2]!.visible = false;
            this.impactRings[i * 2 + 1]!.visible = false;
            for (let k = 0; k < PRISM_SPARKS; k++) this.impactSparks[i * PRISM_SPARKS + k]!.visible = false;
        }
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

    /** this frame's lightning bolts (UnitType.lightning) and a monk's conversions: drawn by {@link update} for a moment */
    spawnFromEvents(events: readonly SimEvent[], actors: readonly Actor[], simTime: number): void {
        this.holy.addTurned(events, actors, simTime);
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
            this.holy.setGain(1.2);
            this.matchBoltLayer();
            return;
        }
        this.holy.setGain(CONVERT_BLOOM_GAIN);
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
        this.holy.begin(simTime);

        const pulse = 0.92 + 0.08 * Math.sin(simTime * 12);
        this.convert.coreMat.opacity = pulse;
        this.convert.glowMat.opacity = 0.55 + 0.2 * pulse;
        this.bolt.coreMat.opacity = 1;
        this.bolt.glowMat.opacity = 0.75;

        let cn = 0;
        let pn = 0;
        let on = 0;
        let imp = 0;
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
                const atkPulse = 0.95 + 0.05 * Math.sin(simTime * 2.2 + caster.index);
                const atkW = PRISM_ATTACK_W * atkPulse;
                const atkHdr = PRISM_ATTACK_HDR;
                for (let vi = 0; vi < victims.length; vi++) {
                    const victim = victims[vi]!;
                    if (!victim.alive) continue;
                    // the beam itself charges too: thin and pale on lock, full and hot when ramped
                    const charge = prismCharge(caster.rampBeamLockTs?.[vi] ?? 0, caster.unit.type.rampBeam!.doubleEvery);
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
                            atkW * (0.35 + 0.65 * charge),
                            _skyCore,
                            atkHdr * (0.4 + 0.6 * charge),
                        );
                    }
                    if (imp < MAX_PRISM) {
                        this.prismImpact(
                            imp++,
                            to,
                            _dir,
                            victim.radius,
                            caster.rampBeamLockTs?.[vi] ?? 0,
                            caster.unit.type.rampBeam!.doubleEvery,
                            simTime,
                            caster.index * 3.7 + vi,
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
                // the monk: a soft golden glow at his hands, the rest is HolyFx'
                const orb = on < this.orbs.length ? this.orbs[on++] : null;
                if (orb) {
                    const size = HOLY_ORB_SIZE * (0.92 + 0.08 * Math.sin(simTime * 3 + caster.index));
                    orb.position.set(from.x, from.y, from.z);
                    orb.scale.set(size, size, 1);
                    orb.material.color.copy(_holyGold).multiplyScalar(this.orbGain * 0.8);
                    orb.visible = true;
                }
                this.holy.pray(caster);
                for (let vi = 0; vi < victims.length; vi++) {
                    const victim = victims[vi];
                    let to: { x: number; y: number; z: number };
                    if (victim?.alive && victim.convertBy === caster) to = beamAimWorld(victim);
                    else if (vi === 0) to = { x: caster.convertRayTipX, y: caster.convertRayTipY, z: caster.convertRayTipZ };
                    else if (victim?.alive) to = victimAimWorld(caster, victim, vi);
                    else continue;
                    this.holy.beam(caster, from, to, victim?.alive && victim.convertBy === caster ? victim : null);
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
        this.hideImpacts(imp);
        this.prismMesh.count = pn;
        this.prismMesh.instanceMatrix.needsUpdate = true;
        if (this.prismMesh.instanceColor) this.prismMesh.instanceColor.needsUpdate = true;
        this.holy.end();
    }

    clear(): void {
        this.bolts.length = 0;
        this.convert.core.count = 0;
        this.convert.glow.count = 0;
        this.bolt.core.count = 0;
        this.bolt.glow.count = 0;
        for (const orb of this.orbs) orb.visible = false;
        this.hideImpacts(0);
        this.prismMesh.count = 0;
        this.holy.clear();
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
        this.holy.dispose();
        this.texture.dispose();
        for (const orb of this.orbs) orb.material.dispose();
        for (const sp of [...this.impactGlow, ...this.impactCore, ...this.impactRings, ...this.impactSparks]) sp.material.dispose();
        this.ringTexture.dispose();
        this.orbTexture.dispose();
    }
}
