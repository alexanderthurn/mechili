/**
 * Optional post stack for the match 3D canvas.
 * Off → no composer (direct renderer.render).
 * On → RenderPass → [AO] → [bloom] → [vignette] → OutputPass
 * so ACES / sRGB stay correct (tone map only on the final blit).
 */
import { Matrix4, Vector2, Vector3, type Camera, type Material, type Mesh, type Object3D, type Scene, type Texture, type WebGLRenderer } from 'three';
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js';
import { GTAOPass } from 'three/addons/postprocessing/GTAOPass.js';
import { OutputPass } from 'three/addons/postprocessing/OutputPass.js';
import { RenderPass } from 'three/addons/postprocessing/RenderPass.js';
import { ShaderPass } from 'three/addons/postprocessing/ShaderPass.js';
import { UnrealBloomPass } from 'three/addons/postprocessing/UnrealBloomPass.js';
import { VignetteShader } from 'three/addons/shaders/VignetteShader.js';
import type { AoQuality, BloomQuality, VignetteQuality } from './prefs';

/**
 * Objects that look wrong in GTAO's opaque G-buffer (cutout/sprite quads →
 * dark slabs). Points/Lines are already stripped by GTAOPass itself.
 */
function shouldSkipGtaoObject(object: Object3D): boolean {
    const o = object as Object3D & {
        isSprite?: boolean;
        material?: Material | Material[];
        userData?: { wardDome?: boolean; gtaoSkip?: boolean };
    };
    if (o.userData?.wardDome || o.userData?.gtaoSkip) return true;
    if (o.isSprite) return true;
    const mat = o.material;
    if (!mat) return false;
    const mats = Array.isArray(mat) ? mat : [mat];
    // alpha-tested billboards / foliage cards (trees, bushes, grass tufts, …), and every
    // see-through effect: GTAO draws its G-buffer opaque, so a flame or smoke card became a
    // solid quad there and the AO shaded a dark rim around its outline (fire, acid smoke, …)
    return mats.some((m) => (m.alphaTest ?? 0) > 0 || (m.transparent && !m.depthWrite));
}

/**
 * Eskil vignette: higher offset → stronger corner falloff. The darkening goes
 * with offset² (it mixes by dot(uv, uv) of the offset-scaled UV), so high is
 * ultra's offset × √(2/3): two thirds of its strength.
 */
const VIGNETTE: Record<Exclude<VignetteQuality, 'off'>, { offset: number; darkness: number }> = {
    high: { offset: 0.96, darkness: 1.05 },
    ultra: { offset: 1.18, darkness: 1.05 },
};

/**
 * Selective bloom — high threshold so grass/sky stay clean; strength/radius
 * lift magic beams / sun / (compensated) fire.
 *
 * Winter snow albedo (~0.92–1.0) sits on top of these floors once lit, so
 * {@link PostFx.setSnowCover} raises threshold / eases strength with cover.
 */
const BLOOM: Record<Exclude<BloomQuality, 'off'>, { threshold: number; strength: number; radius: number }> =
    {
        high: { threshold: 0.9, strength: 0.4, radius: 0.42 },
        ultra: { threshold: 0.85, strength: 0.55, radius: 0.52 },
    };

/** At full snow cover: add to threshold / multiply strength (keeps fire/magic above). */
const BLOOM_SNOW_THRESHOLD_LIFT = 0.38;
const BLOOM_SNOW_STRENGTH_SCALE = 0.7;

/**
 * Mild GTAO — small radius so grass stays clean; scale/blend lift unit contact.
 *
 * `resScale` sizes the AO buffers as a fraction of the frame. AO is
 * low-frequency, so reduced resolution is close to invisible while cutting the
 * AO fill cost dramatically. GTAOPass.setSize also shrinks its normal/depth
 * target, so the pre-pass gets cheaper per pixel too — but it still re-renders
 * the whole scene every frame (draw calls + vertices); removing that needs a
 * shared depth/normal prepass.
 *
 * Tier ladder (each step roughly doubles cost):
 *   low   → 0.25× res,  4 GTAO / 4 denoise samples (high preset default)
 *   medium → 0.5× res,  8 / 8
 *   high   → 1× res,   12 / 10
 *   ultra  → 1× res,   16 / 12, wider radius + stronger blend
 */
const AO: Record<
    Exclude<AoQuality, 'off'>,
    {
        radius: number;
        scale: number;
        samples: number;
        blendIntensity: number;
        thickness: number;
        /** AO buffer size as a fraction of the effective frame (1 = full) */
        resScale: number;
        /** poisson-denoise radius / sample count */
        pdRadius: number;
        pdSamples: number;
    }
> = {
    low: {
        radius: 0.2,
        scale: 0.65,
        samples: 4,
        blendIntensity: 0.5,
        thickness: 1.0,
        resScale: 0.25,
        pdRadius: 4,
        pdSamples: 4,
    },
    medium: {
        radius: 0.2,
        scale: 0.75,
        samples: 8,
        blendIntensity: 0.7,
        thickness: 1.0,
        resScale: 0.5,
        pdRadius: 6,
        pdSamples: 8,
    },
    high: {
        radius: 0.2,
        scale: 0.75,
        samples: 12,
        blendIntensity: 0.7,
        thickness: 1.0,
        resScale: 1,
        pdRadius: 6,
        pdSamples: 10,
    },
    ultra: {
        radius: 0.26,
        scale: 0.95,
        samples: 16,
        blendIntensity: 0.85,
        thickness: 1.1,
        resScale: 1,
        pdRadius: 8,
        pdSamples: 12,
    },
};

export class PostFx {
    private composer: EffectComposer | null = null;
    private aoPass: GTAOPass | null = null;
    private bloomPass: UnrealBloomPass | null = null;
    private vignettePass: ShaderPass | null = null;
    /** ultra fire: heat shimmer over burning ground (see HEAT_HAZE_SHADER) — off unless something burns */
    private hazePass: ShaderPass | null = null;
    private vignette: VignetteQuality = 'off';
    private bloom: BloomQuality = 'off';
    private ao: AoQuality = 'off';
    /** 0..1 visual ground snow (same source as the board / outer meadow). */
    private snowCover = 0;
    private readonly resolution = new Vector2(4, 4);

    constructor(
        private readonly renderer: WebGLRenderer,
        private readonly scene: Scene,
        private readonly camera: Camera,
    ) {}

    get enabled(): boolean {
        return this.composer !== null;
    }

    setEffects(vignette: VignetteQuality, bloom: BloomQuality, ao: AoQuality): void {
        if (vignette === this.vignette && bloom === this.bloom && ao === this.ao) {
            this.applyParams();
            return;
        }
        const wasOn = this.composer !== null;
        const wantOn = vignette !== 'off' || bloom !== 'off' || ao !== 'off';
        const passSetChanged =
            (this.vignette === 'off') !== (vignette === 'off') ||
            (this.bloom === 'off') !== (bloom === 'off') ||
            (this.ao === 'off') !== (ao === 'off');

        this.vignette = vignette;
        this.bloom = bloom;
        this.ao = ao;

        if (!wantOn) {
            this.teardown();
            return;
        }
        if (!wasOn || passSetChanged) {
            this.teardown();
            this.build();
        }
        this.applyParams();
    }

    /**
     * Bias bloom away from lit snow. Same 0..1 cover the board uses; cheap to
     * call every frame while cover eases in/out.
     */
    setSnowCover(cover: number): void {
        const next = Math.min(1, Math.max(0, cover));
        if (Math.abs(next - this.snowCover) < 1e-4) return;
        this.snowCover = next;
        // bloom only: this runs every frame while cover eases, and the full
        // applyParams() would re-flag the GTAO material (needsUpdate) and
        // resize the AO pass each time for nothing
        this.applyBloomParams();
    }

    setSize(width: number, height: number): void {
        if (!this.composer) return;
        this.resolution.set(Math.max(4, width), Math.max(4, height));
        this.composer.setPixelRatio(this.renderer.getPixelRatio());
        this.composer.setSize(this.resolution.x, this.resolution.y);
        // composer.setSize resizes EVERY pass to the full effective frame, so a
        // fractional AO buffer has to be re-applied after it, never before.
        this.applyAoResolution();
    }

    /** Size the AO pass to its tier's fraction of the effective frame. */
    private applyAoResolution(): void {
        if (!this.aoPass || this.ao === 'off') return;
        const s = AO[this.ao].resScale;
        const pr = this.renderer.getPixelRatio();
        this.aoPass.setSize(
            Math.max(4, Math.floor(this.resolution.x * pr * s)),
            Math.max(4, Math.floor(this.resolution.y * pr * s)),
        );
    }

    render(): void {
        this.composer?.render();
    }

    /**
     * Heat shimmer over burning ground (ultra fire): `mask` is the board's hazard mask (G =
     * fire), laid over the board (`halfW` × `halfH`). Off: `mask` null. Call every frame before
     * {@link render} (it follows the camera).
     */
    setHeatHaze(mask: Texture | null, halfW: number, halfH: number, time: number): void {
        const pass = this.hazePass;
        if (!pass) return;
        pass.enabled = mask !== null;
        if (!mask) return;
        const u = pass.uniforms;
        u.uMask!.value = mask;
        (u.uHalf!.value as Vector2).set(halfW, halfH);
        u.uTime!.value = time;
        this.camera.updateMatrixWorld();
        (u.uInvProj!.value as Matrix4).copy((this.camera as Camera & { projectionMatrixInverse: Matrix4 }).projectionMatrixInverse);
        (u.uCamWorld!.value as Matrix4).copy(this.camera.matrixWorld);
        (u.uCamPos!.value as Vector3).setFromMatrixPosition(this.camera.matrixWorld);
    }

    dispose(): void {
        this.teardown();
    }

    private applyParams(): void {
        if (this.ao !== 'off' && this.aoPass) {
            const a = AO[this.ao];
            this.aoPass.blendIntensity = a.blendIntensity;
            this.aoPass.updateGtaoMaterial({
                radius: a.radius,
                scale: a.scale,
                samples: a.samples,
                thickness: a.thickness,
                distanceExponent: 1,
                distanceFallOff: 1,
                screenSpaceRadius: false,
            });
            this.aoPass.updatePdMaterial({
                lumaPhi: 10,
                depthPhi: 2,
                normalPhi: 3,
                radius: a.pdRadius,
                radiusExponent: 1,
                rings: 2,
                samples: a.pdSamples,
            });
            // tier switch without a pass rebuild (Shift+O) changes resScale too
            this.applyAoResolution();
        }
        this.applyBloomParams();
        if (this.vignette !== 'off' && this.vignettePass) {
            const v = VIGNETTE[this.vignette];
            const offset = this.vignettePass.uniforms['offset'];
            const darkness = this.vignettePass.uniforms['darkness'];
            if (offset) offset.value = v.offset;
            if (darkness) darkness.value = v.darkness;
        }
    }

    /** Bloom threshold / strength / radius, including the snow-cover bias. */
    private applyBloomParams(): void {
        if (this.bloom === 'off' || !this.bloomPass) return;
        const b = BLOOM[this.bloom];
        const snow = this.snowCover;
        this.bloomPass.threshold = b.threshold + snow * BLOOM_SNOW_THRESHOLD_LIFT;
        this.bloomPass.strength = b.strength * (1 - snow * (1 - BLOOM_SNOW_STRENGTH_SCALE));
        this.bloomPass.radius = b.radius;
    }

    private build(): void {
        // the size the renderer draws at, not the canvas's size on screen: the same in play,
        // but a replay film draws at 4K behind a smaller window (its frames came out upscaled)
        const size = this.renderer.getSize(new Vector2());
        this.resolution.set(Math.max(4, size.x), Math.max(4, size.y));
        const pr = this.renderer.getPixelRatio();
        const bw = Math.max(4, Math.floor(this.resolution.x * pr));
        const bh = Math.max(4, Math.floor(this.resolution.y * pr));

        const composer = new EffectComposer(this.renderer);
        composer.addPass(new RenderPass(this.scene, this.camera));

        if (this.ao !== 'off') {
            const s = AO[this.ao].resScale;
            const ao = new GTAOPass(
                this.scene,
                this.camera,
                Math.max(4, Math.floor(bw * s)),
                Math.max(4, Math.floor(bh * s)),
            );
            ao.output = GTAOPass.OUTPUT.Default;
            // GTAO's normal/depth pass uses an opaque override — alpha cutouts
            // and sprites become solid quads (dark slabs on trees, HUD badges,
            // sun glow, …). Hide those for the G-buffer only; Points/Lines are
            // already stripped by GTAOPass._overrideVisibility.
            // Runtime fields are underscored; @types/three names differ.
            type GtaoVis = {
                _overrideVisibility: () => void;
                _restoreVisibility: () => void;
                _visibilityCache: { visible: boolean }[];
            };
            const gtao = ao as unknown as GtaoVis;
            const hideDefault = gtao._overrideVisibility.bind(ao);
            const restoreDefault = gtao._restoreVisibility.bind(ao);
            // GPU-skinned units bring their own material for this pass (instancedSkin.ts)
            const swapped: { mesh: Mesh; material: Material | Material[] }[] = [];
            gtao._restoreVisibility = () => {
                restoreDefault();
                for (const s of swapped) s.mesh.material = s.material;
                swapped.length = 0;
            };
            gtao._overrideVisibility = () => {
                hideDefault();
                const cache = gtao._visibilityCache;
                this.scene.traverse((object) => {
                    if (!object.visible) return;
                    if (shouldSkipGtaoObject(object)) {
                        object.visible = false;
                        cache.push(object as { visible: boolean });
                        return;
                    }
                    const own = object.userData.aoMaterial as Material | undefined;
                    if (own) {
                        const mesh = object as Mesh;
                        swapped.push({ mesh, material: mesh.material });
                        mesh.material = own;
                    }
                });
            };
            composer.addPass(ao);
            this.aoPass = ao;
        } else {
            this.aoPass = null;
        }

        // heat shimmer (ultra fire), before the bloom so the glow shimmers too; off until a fire burns
        const haze = new ShaderPass(HEAT_HAZE_SHADER);
        haze.enabled = false;
        composer.addPass(haze);
        this.hazePass = haze;

        if (this.bloom !== 'off') {
            const bloom = new UnrealBloomPass(this.resolution.clone(), 0.5, 0.4, 0.85);
            composer.addPass(bloom);
            this.bloomPass = bloom;
        } else {
            this.bloomPass = null;
        }

        if (this.vignette !== 'off') {
            const vignette = new ShaderPass(VignetteShader);
            composer.addPass(vignette);
            this.vignettePass = vignette;
        } else {
            this.vignettePass = null;
        }

        composer.addPass(new OutputPass());
        this.composer = composer;
        this.setSize(this.resolution.x, this.resolution.y);
    }

    private teardown(): void {
        this.composer?.dispose();
        this.composer = null;
        this.aoPass = null;
        this.bloomPass = null;
        this.vignettePass = null;
        this.hazePass = null;
    }
}

/**
 * Heat shimmer: each pixel's view ray is followed down to the ground plane, the fire mask read
 * there; over burning ground the picture is pushed about by a small, rising, wavering offset
 * (the hot air above it bending the light). Nothing else is touched.
 */
const HEAT_HAZE_SHADER = {
    uniforms: {
        tDiffuse: { value: null },
        uMask: { value: null },
        uHalf: { value: new Vector2(1, 1) },
        uTime: { value: 0 },
        uInvProj: { value: new Matrix4() },
        uCamWorld: { value: new Matrix4() },
        uCamPos: { value: new Vector3() },
        uStrength: { value: 0.0011 },
    },
    vertexShader: /* glsl */ `
        varying vec2 vUv;
        void main() {
            vUv = uv;
            gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
        }
    `,
    fragmentShader: /* glsl */ `
        uniform sampler2D tDiffuse;
        uniform sampler2D uMask;
        uniform vec2 uHalf;
        uniform float uTime;
        uniform mat4 uInvProj;
        uniform mat4 uCamWorld;
        uniform vec3 uCamPos;
        uniform float uStrength;
        varying vec2 vUv;
        void main() {
            vec4 v = uInvProj * vec4(vUv * 2.0 - 1.0, 1.0, 1.0);
            vec3 dir = normalize((uCamWorld * vec4(v.xyz / v.w, 0.0)).xyz);
            float m = 0.0;
            vec3 hit = vec3(0.0);
            if (dir.y < -1e-3) {
                hit = uCamPos + dir * (-uCamPos.y / dir.y);
                vec2 muv = vec2((hit.x + uHalf.x) / (2.0 * uHalf.x), (uHalf.y - hit.z) / (2.0 * uHalf.y));
                if (muv.x > 0.0 && muv.x < 1.0 && muv.y > 0.0 && muv.y < 1.0) {
                    m = smoothstep(0.12, 0.45, texture2D(uMask, muv).g);
                }
            }
            vec2 off = vec2(0.0);
            if (m > 0.001) {
                // wavering, and drifting upward on screen like rising air
                float a = sin(hit.x * 1.7 + uTime * 3.1 + sin(hit.z * 2.3 + uTime * 1.9) * 1.5);
                float b = sin(hit.z * 1.9 - uTime * 3.7 + sin(hit.x * 1.3 - uTime * 2.3) * 1.5);
                off = vec2(a * 0.6, b) * uStrength * m;
            }
            gl_FragColor = texture2D(tDiffuse, vUv + off);
        }
    `,
};
