import {
    AdditiveBlending,
    InstancedBufferAttribute,
    InstancedMesh,
    Object3D,
    PlaneGeometry,
    ShaderMaterial,
    type Scene,
} from 'three';
import type { HazardField } from './fire';
import { fireHeatLeft, fireHotspot, groundSupportAt } from './map';
import type { FireVfxQuality } from './prefs';

/** allocate once at the high-tier ceiling so tier switches don't rebuild the mesh */
const POOL_MAX = 2048;
/** max world anchors from dragon breath (× tongues-per-anchor below) */
const BREATH_ANCHOR_MAX = 360;
/** billboards per breath anchor */
const BREATH_TONGUES_PER = 3;
const BREATH_POOL = BREATH_ANCHOR_MAX * BREATH_TONGUES_PER;
/** Fire-arrow / lit-ballista tip flames (one tongue each). */
const TIP_MAX = 96;
/** Breath tongue billboard size vs ground tongues */
const BREATH_SIZE_MUL = 2.1;
/** Tip flame size vs ground tongues */
const TIP_SIZE_MUL = 1.1;
/**
 * Lean from camera-up toward −velocity in the billboard plane.
 * 0 = upright (old look), 1 = fully trail-aligned; ~0.55 ≈ 45° lean.
 */
const TIP_LEAN = 0.55;
/** Breath flicker / noise clock vs ground (1 = same) */
const BREATH_ANIM_SPEED = 0.025;

/**
 * World-space flame anchors (dragon breath / projectile tips).
 * Tip samples may include `dx/dy/dz` = unit −velocity for the lean axis.
 */
export type BreathTongueSample = {
    x: number;
    y: number;
    z: number;
    /** tongue size vs base (ballista tips larger, a unit's breath smaller) */
    scale?: number;
    /** unit −velocity; omitted for upright breath anchors */
    dx?: number;
    dy?: number;
    dz?: number;
};

type FlameTier = {
    /** hard cap on active tongue instances this frame */
    maxTongues: number;
    /** flames per burning cell on average (per area: the same density in a small or big fire) */
    perCell: number;
    /** world-scale multiplier for tongue width/height (visual only) */
    sizeScale: number;
    /** brightness of the ground's tongues (high / ultra stand out of glowing patches: dimmer, so they stay orange) */
    gain: number;
};

const TIER: Record<'ultra' | 'high' | 'medium', FlameTier> = {
    medium: { maxTongues: 1024, perCell: 0.3, sizeScale: 1.35, gain: 1 },
    high: { maxTongues: 2048, perCell: 0, sizeScale: 1.55, gain: 0.5 },
    ultra: { maxTongues: 2048, perCell: 0, sizeScale: 1.55, gain: 0.5 },
};

const FLAME_VERT = /* glsl */ `
    attribute float aPhase;
    attribute float aSpeed;
    varying vec2 vUv;
    varying float vPhase;
    varying float vSpeed;
    void main() {
        vUv = uv;
        vPhase = aPhase;
        vSpeed = aSpeed;
        vec4 origin = instanceMatrix * vec4(0.0, 0.0, 0.0, 1.0);
        float sx = length(vec3(instanceMatrix[0]));
        float sy = length(vec3(instanceMatrix[1]));
        // Spherical billboard: always face the camera.
        vec3 camRight = vec3(viewMatrix[0][0], viewMatrix[1][0], viewMatrix[2][0]);
        vec3 camUp = vec3(viewMatrix[0][1], viewMatrix[1][1], viewMatrix[2][1]);
        vec3 world = origin.xyz + camRight * position.x * sx + camUp * position.y * sy;
        // The quad faces the camera, so on a tilted view its lower half reaches into the ground
        // and the depth test cut it off in a hard line. Slide each vertex along its own view
        // ray toward the camera (same spot on screen, only nearer) by about the flame's size,
        // so the ground no longer cuts it.
        vec4 mv = viewMatrix * vec4(world, 1.0);
        float pull = min(max(sx, sy) * 0.6, 2.5);
        mv.xyz += normalize(-mv.xyz) * pull;
        gl_Position = projectionMatrix * mv;
    }
`;

/** Tip streaks: same camera-facing billboard as ground fire, but lean `up`
 *  toward −velocity projected into the camera plane (keeps tips visible in
 *  top-down view — world-Y stretch was edge-on and vanished). */
const TIP_FLAME_VERT = /* glsl */ `
    attribute float aPhase;
    attribute float aSpeed;
    attribute vec3 aAxis;
    uniform float uLean;
    varying vec2 vUv;
    varying float vPhase;
    varying float vSpeed;
    void main() {
        vUv = uv;
        vPhase = aPhase;
        vSpeed = aSpeed;
        vec4 origin = instanceMatrix * vec4(0.0, 0.0, 0.0, 1.0);
        float sx = length(vec3(instanceMatrix[0]));
        float sy = length(vec3(instanceMatrix[1]));
        vec3 camRight = vec3(viewMatrix[0][0], viewMatrix[1][0], viewMatrix[2][0]);
        vec3 camUp = vec3(viewMatrix[0][1], viewMatrix[1][1], viewMatrix[2][1]);
        vec3 face = cross(camRight, camUp);
        float faceLen2 = dot(face, face);
        face = faceLen2 > 1e-8 ? face * inversesqrt(faceLen2) : vec3(0.0, 0.0, 1.0);
        // Project trail into the billboard plane so we never go edge-on to the camera.
        vec3 trail = aAxis - face * dot(aAxis, face);
        float t2 = dot(trail, trail);
        vec3 leanUp = t2 > 1e-8 ? trail * inversesqrt(t2) : camUp;
        vec3 up = normalize(mix(camUp, leanUp, clamp(uLean, 0.0, 1.0)));
        vec3 world = origin.xyz + camRight * position.x * sx + up * position.y * sy;
        gl_Position = projectionMatrix * viewMatrix * vec4(world, 1.0);
    }
`;

const FLAME_FRAG_ADDITIVE = /* glsl */ `
    uniform float uTime;
    uniform float uGain;
    varying vec2 vUv;
    varying float vPhase;
    varying float vSpeed;
    float fHash(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
    float fNoise(vec2 p) {
        vec2 i = floor(p);
        vec2 f = fract(p);
        f = f * f * (3.0 - 2.0 * f);
        return mix(mix(fHash(i), fHash(i + vec2(1.0, 0.0)), f.x),
                   mix(fHash(i + vec2(0.0, 1.0)), fHash(i + vec2(1.0, 1.0)), f.x), f.y);
    }
    void main() {
        float t = uTime * 2.4 * vSpeed + vPhase * 19.0;
        vec2 nUv = vec2(vUv.x * 2.2 + vPhase * 3.1, vUv.y * 2.8 - t);
        float n = fNoise(nUv) * 0.65 + fNoise(nUv * 2.7 + 13.7) * 0.35;
        float cx = vUv.x - 0.5 + (n - 0.5) * 0.45 * vUv.y;
        float halfW = mix(0.36, 0.06, vUv.y);
        float body = smoothstep(halfW, halfW * 0.25, abs(cx));
        body *= smoothstep(1.1, 0.62, vUv.y + (n - 0.5) * 0.34);
        body *= smoothstep(0.0, 0.18, vUv.y);
        float flick = 0.88 + 0.12 * sin(uTime * 9.0 * vSpeed + vPhase * 41.0);
        float a = body * flick;
        if (a < 0.025) discard;
        float core = smoothstep(halfW * 0.9, 0.0, abs(cx)) * (1.0 - vUv.y * 0.5);
        vec3 orange = mix(vec3(0.75, 0.12, 0.02), vec3(1.0, 0.5, 0.07), body);
        orange = mix(orange, vec3(1.0, 0.9, 0.55), core * core);
        vec3 col = orange;
        // uGain < 1 when selective bloom is on — tongues are authored hot/additive;
        // without this, bloom turns big blazes into white sheets.
        gl_FragColor = vec4(col * 1.65 * uGain, a);
    }
`;

/**
 * AAA ground fire + dragon-breath tongue pools (additive billboards).
 * Lit projectile tips use a separate lean pool (depth-test off).
 */
export class FlameRenderer {
    private readonly mesh: InstancedMesh;
    private readonly material: ShaderMaterial;
    private readonly phases: InstancedBufferAttribute;
    private readonly speeds: InstancedBufferAttribute;

    private readonly tipMesh: InstancedMesh;
    private readonly tipMaterial: ShaderMaterial;
    private readonly tipPhases: InstancedBufferAttribute;
    private readonly tipSpeeds: InstancedBufferAttribute;
    private readonly tipAxes: InstancedBufferAttribute;

    private readonly breathMesh: InstancedMesh;
    private readonly breathMaterial: ShaderMaterial;
    private readonly breathPhases: InstancedBufferAttribute;
    private readonly breathSpeeds: InstancedBufferAttribute;

    private readonly dummy = new Object3D();
    private time = 0;
    private tier: FlameTier = TIER.medium;
    private sparkData: Float32Array | null = null;
    private sparkN = 0;
    private bloomGain = 1;
    private breathCount = 0;
    private readonly breathX = new Float32Array(BREATH_ANCHOR_MAX);
    private readonly breathY = new Float32Array(BREATH_ANCHOR_MAX);
    private readonly breathZ = new Float32Array(BREATH_ANCHOR_MAX);
    /** tongue size per anchor (a unit's jet runs smaller than the dragon's) */
    private readonly breathScale = new Float32Array(BREATH_ANCHOR_MAX);
    private tipCount = 0;
    private readonly tipX = new Float32Array(TIP_MAX);
    private readonly tipY = new Float32Array(TIP_MAX);
    private readonly tipZ = new Float32Array(TIP_MAX);
    private readonly tipScale = new Float32Array(TIP_MAX);
    private readonly tipDx = new Float32Array(TIP_MAX);
    private readonly tipDy = new Float32Array(TIP_MAX);
    private readonly tipDz = new Float32Array(TIP_MAX);

    constructor(scene: Scene) {
        // slightly larger base quad → softer silhouette when scaled up
        const geometry = new PlaneGeometry(1.25, 1.25, 1, 1).translate(0, 0.55, 0);
        this.phases = new InstancedBufferAttribute(new Float32Array(POOL_MAX), 1);
        this.speeds = new InstancedBufferAttribute(new Float32Array(POOL_MAX), 1);
        geometry.setAttribute('aPhase', this.phases);
        geometry.setAttribute('aSpeed', this.speeds);

        this.material = new ShaderMaterial({
            uniforms: { uTime: { value: 0 }, uGain: { value: 1 } },
            transparent: true,
            depthWrite: false,
            blending: AdditiveBlending,
            fog: false,
            vertexShader: FLAME_VERT,
            fragmentShader: FLAME_FRAG_ADDITIVE,
        });

        this.mesh = new InstancedMesh(geometry, this.material, POOL_MAX);
        this.mesh.frustumCulled = false;
        this.mesh.count = 0;
        scene.add(this.mesh);

        const tipGeo = new PlaneGeometry(1.25, 1.25, 1, 1).translate(0, 0.55, 0);
        this.tipPhases = new InstancedBufferAttribute(new Float32Array(TIP_MAX), 1);
        this.tipSpeeds = new InstancedBufferAttribute(new Float32Array(TIP_MAX), 1);
        this.tipAxes = new InstancedBufferAttribute(new Float32Array(TIP_MAX * 3), 3);
        tipGeo.setAttribute('aPhase', this.tipPhases);
        tipGeo.setAttribute('aSpeed', this.tipSpeeds);
        tipGeo.setAttribute('aAxis', this.tipAxes);

        this.tipMaterial = new ShaderMaterial({
            uniforms: { uTime: { value: 0 }, uGain: { value: 1 }, uLean: { value: TIP_LEAN } },
            transparent: true,
            depthWrite: false,
            // Same depth test as breath — tips must not punch through terrain /
            // buildings. Lean in the vertex shader keeps them readable vs the
            // bolt without disabling depth entirely.
            depthTest: true,
            blending: AdditiveBlending,
            fog: false,
            vertexShader: TIP_FLAME_VERT,
            fragmentShader: FLAME_FRAG_ADDITIVE,
        });

        this.tipMesh = new InstancedMesh(tipGeo, this.tipMaterial, TIP_MAX);
        this.tipMesh.frustumCulled = false;
        this.tipMesh.count = 0;
        this.tipMesh.renderOrder = 4;
        scene.add(this.tipMesh);

        const breathGeo = new PlaneGeometry(1.25, 1.25, 1, 1).translate(0, 0.55, 0);
        this.breathPhases = new InstancedBufferAttribute(new Float32Array(BREATH_POOL), 1);
        this.breathSpeeds = new InstancedBufferAttribute(new Float32Array(BREATH_POOL), 1);
        breathGeo.setAttribute('aPhase', this.breathPhases);
        breathGeo.setAttribute('aSpeed', this.breathSpeeds);

        this.breathMaterial = new ShaderMaterial({
            uniforms: { uTime: { value: 0 }, uGain: { value: 1 } },
            transparent: true,
            depthWrite: false,
            depthTest: true,
            blending: AdditiveBlending,
            fog: false,
            vertexShader: FLAME_VERT,
            fragmentShader: FLAME_FRAG_ADDITIVE,
        });

        this.breathMesh = new InstancedMesh(breathGeo, this.breathMaterial, BREATH_POOL);
        this.breathMesh.frustumCulled = false;
        this.breathMesh.count = 0;
        this.breathMesh.renderOrder = 3;
        scene.add(this.breathMesh);
    }

    setQuality(quality: FireVfxQuality): void {
        const q = quality;
        if (q === 'ultra' || q === 'high' || q === 'medium') {
            this.tier = TIER[q];
            this.material.uniforms.uGain!.value = this.bloomGain * this.tier.gain;
            this.mesh.visible = true;
            this.tipMesh.visible = true;
            this.breathMesh.visible = true;
        } else {
            this.mesh.visible = false;
            this.mesh.count = 0;
            this.tipMesh.visible = false;
            this.tipMesh.count = 0;
            this.breathMesh.visible = false;
            this.breathMesh.count = 0;
        }
    }

    /**
     * When selective bloom is on, pull tongue HDR gain down so stacked additives
     * don't nuke the frame; bloom restores the soft halo.
     */
    setBloomGain(gain: number): void {
        const g = Math.max(0.05, gain);
        this.bloomGain = g;
        this.material.uniforms.uGain!.value = g * this.tier.gain;
        this.tipMaterial.uniforms.uGain!.value = g;
        this.breathMaterial.uniforms.uGain!.value = g;
    }

    /** Dragon breath column anchors for this frame (cleared when empty). */
    /**
     * Small flying flame sparks to draw with the ground's tongues (same flame look): `n`
     * entries of x, y, z, size, rnd in `data`. Read on the next {@link update}.
     */
    setSparks(data: Float32Array, n: number): void {
        this.sparkData = data;
        this.sparkN = n;
    }

    setBreathTongues(samples: readonly BreathTongueSample[]): void {
        const n = Math.min(samples.length, BREATH_ANCHOR_MAX);
        this.breathCount = n;
        for (let i = 0; i < n; i++) {
            const s = samples[i]!;
            this.breathX[i] = s.x;
            this.breathY[i] = s.y;
            this.breathZ[i] = s.z;
            this.breathScale[i] = s.scale ?? 1;
        }
    }

    clearBreathTongues(): void {
        this.breathCount = 0;
    }

    /** One flame tip per lit arrow / ballista bolt this frame. */
    setProjectileTips(samples: readonly BreathTongueSample[]): void {
        const n = Math.min(samples.length, TIP_MAX);
        this.tipCount = n;
        for (let i = 0; i < n; i++) {
            const s = samples[i]!;
            this.tipX[i] = s.x;
            this.tipY[i] = s.y;
            this.tipZ[i] = s.z;
            this.tipScale[i] = s.scale ?? 1;
            this.tipDx[i] = s.dx ?? 0;
            this.tipDy[i] = s.dy ?? 0;
            this.tipDz[i] = s.dz ?? 0;
        }
    }

    clearProjectileTips(): void {
        this.tipCount = 0;
    }

    update(dt: number, field: HazardField | null, now: number): void {
        this.time += dt;
        this.material.uniforms.uTime!.value = this.time;
        this.tipMaterial.uniforms.uTime!.value = this.time;
        this.breathMaterial.uniforms.uTime!.value = this.time;
        if (!this.mesh.visible) {
            this.mesh.count = 0;
            this.tipMesh.count = 0;
            this.breathMesh.count = 0;
            return;
        }

        const { maxTongues, perCell, sizeScale } = this.tier;
        let n = 0;

        if (field && maxTongues > 0 && perCell > 0) {
            let total = 0;
            field.forEachFireCell(now, () => total++);
            if (total > 0) {
                // Flames per area, not per fire: every burning cell carries `perCell` flames on
                // average (more in its hot spots, none where it is dying down), however big the
                // blaze. Only past the hard cap does a huge blaze thin out evenly.
                const thin = Math.min(1, maxTongues / (total * perCell));
                field.forEachFireCell(now, (x, z, dps, until) => {
                    if (n >= maxTongues) return;
                    const left = fireHeatLeft(until, now);
                    if (left < 0.3) return;
                    const hot = fireHotspot(x, z, now);
                    const heat = left * (0.35 + 0.65 * hot);
                    const pick = Math.abs(Math.sin(x * 4.898 + z * 7.233) * 24634.6345) % 1;
                    const want = perCell * (0.3 + 1.4 * hot) * thin;
                    const count = Math.floor(want) + (pick < want - Math.floor(want) ? 1 : 0);
                    for (let t = 0; t < count && n < maxTongues; t++) {
                        const h =
                            Math.abs(Math.sin(x * 12.9898 + z * 78.233 + t * 19.19) * 43758.5453) %
                            1;
                        const size =
                            (1.6 + h * 1.35 + Math.min(1, dps / 20) * 0.85) *
                            (0.35 + 0.8 * heat) *
                            1.75 *
                            sizeScale;
                        // each flame its own width, so a blaze is no grid of equal cones
                        const width = size * (0.6 + 0.45 * ((h * 31.7) % 1));
                        // burning ground keeps its flames low; a little taller the hotter
                        const height = size * (0.09 + 0.1 * heat);
                        const jx = (((h * 13.7) % 1) - 0.5) * 2.6;
                        const jz = ((((h * 7 + t * 3) % 1) - 0.5)) * 2.6;
                        this.dummy.position.set(x + jx, groundSupportAt(x + jx, z + jz) + 0.05, z + jz);
                        this.dummy.scale.set(width, height, 1);
                        this.dummy.updateMatrix();
                        this.mesh.setMatrixAt(n, this.dummy.matrix);
                        this.phases.setX(n, h * 10 + t);
                        this.speeds.setX(n, 1);
                        n++;
                    }
                });
            }
        }

        // flying flame sparks: little tongues, a narrow flame each
        const sp = this.sparkData;
        for (let i = 0; sp && i < this.sparkN && n < POOL_MAX; i++) {
            const o = i * 5;
            const size = sp[o + 3]!;
            this.dummy.position.set(sp[o]!, sp[o + 1]!, sp[o + 2]!);
            this.dummy.scale.set(size * 0.5, size, 1);
            this.dummy.updateMatrix();
            this.mesh.setMatrixAt(n, this.dummy.matrix);
            this.phases.setX(n, sp[o + 4]! * 10);
            this.speeds.setX(n, 1.6);
            n++;
        }

        this.mesh.count = n;
        this.mesh.instanceMatrix.needsUpdate = true;
        this.phases.needsUpdate = true;
        this.speeds.needsUpdate = true;

        this.updateProjectileTips(sizeScale);
        this.updateBreathTongues(sizeScale);
    }

    private updateProjectileTips(sizeScale: number): void {
        let n = 0;
        for (let i = 0; i < this.tipCount && n < TIP_MAX; i++) {
            const x = this.tipX[i]!;
            const y = this.tipY[i]!;
            const z = this.tipZ[i]!;
            const tipMul = this.tipScale[i] ?? 1;
            // Trail lean amount is applied in the tip vertex shader (camera-plane mix).
            let ax = this.tipDx[i]!;
            let ay = this.tipDy[i]!;
            let az = this.tipDz[i]!;
            const alen = Math.hypot(ax, ay, az);
            if (alen > 1e-6) {
                ax /= alen;
                ay /= alen;
                az /= alen;
            } else {
                // No velocity — upright in world space; shader falls back to camUp.
                ax = 0;
                ay = 1;
                az = 0;
            }

            const h =
                Math.abs(Math.sin(x * 12.9898 + z * 78.233 + y * 3.1) * 43758.5453) % 1;
            const size = (1.15 + h * 0.55) * sizeScale * TIP_SIZE_MUL * tipMul;
            this.dummy.position.set(x, y, z);
            this.dummy.scale.set(size * 0.7, size * 0.42, 1);
            this.dummy.updateMatrix();
            this.tipMesh.setMatrixAt(n, this.dummy.matrix);
            this.tipPhases.setX(n, h * 10 + 2);
            this.tipSpeeds.setX(n, 1.15);
            this.tipAxes.setXYZ(n, ax, ay, az);
            n++;
        }
        this.tipMesh.count = n;
        this.tipMesh.instanceMatrix.needsUpdate = true;
        this.tipPhases.needsUpdate = true;
        this.tipSpeeds.needsUpdate = true;
        this.tipAxes.needsUpdate = true;
    }

    private updateBreathTongues(sizeScale: number): void {
        let n = 0;
        for (let i = 0; i < this.breathCount && n < BREATH_POOL; i++) {
            const x = this.breathX[i]!;
            const y = this.breathY[i]!;
            const z = this.breathZ[i]!;
            for (let t = 0; t < BREATH_TONGUES_PER && n < BREATH_POOL; t++) {
                const h =
                    Math.abs(Math.sin(x * 12.9898 + z * 78.233 + y * 3.1 + t * 19.19) * 43758.5453) %
                    1;
                const size = (1.7 + h * 1.2) * sizeScale * BREATH_SIZE_MUL * this.breathScale[i]!;
                const width = size * 0.72;
                const height = size * 0.38;
                // Tiny local scatter so stacked billboards don’t form a hard sheet.
                this.dummy.position.set(
                    x + (h - 0.5) * 0.55,
                    y + (h - 0.4) * 0.25,
                    z + ((((h * 7 + t * 3) % 1) - 0.5) * 0.55),
                );
                this.dummy.scale.set(width, height, 1);
                this.dummy.updateMatrix();
                this.breathMesh.setMatrixAt(n, this.dummy.matrix);
                this.breathPhases.setX(n, h * 10 + t + 4);
                this.breathSpeeds.setX(n, BREATH_ANIM_SPEED);
                n++;
            }
        }
        this.breathMesh.count = n;
        this.breathMesh.instanceMatrix.needsUpdate = true;
        this.breathPhases.needsUpdate = true;
        this.breathSpeeds.needsUpdate = true;
    }

    clear(): void {
        this.mesh.count = 0;
        this.tipMesh.count = 0;
        this.breathMesh.count = 0;
        this.breathCount = 0;
        this.tipCount = 0;
    }

    /**
     * Force one visible tongue so WebGL compiles this ShaderMaterial during
     * boot / match start — otherwise the first mid-battle blaze pays the hitch.
     */
    primeForCompile(): void {
        this.mesh.visible = true;
        this.dummy.position.set(0, 1, 0);
        this.dummy.scale.set(1.2, 0.8, 1);
        this.dummy.updateMatrix();
        this.mesh.setMatrixAt(0, this.dummy.matrix);
        this.phases.setX(0, 0);
        this.speeds.setX(0, 1);
        this.mesh.count = 1;
        this.mesh.instanceMatrix.needsUpdate = true;
        this.phases.needsUpdate = true;
        this.speeds.needsUpdate = true;

        this.tipMesh.visible = true;
        this.tipMesh.setMatrixAt(0, this.dummy.matrix);
        this.tipPhases.setX(0, 0);
        this.tipSpeeds.setX(0, 1.15);
        // 45° lean sample for compile
        this.tipAxes.setXYZ(0, 0, Math.SQRT1_2, -Math.SQRT1_2);
        this.tipMesh.count = 1;
        this.tipMesh.instanceMatrix.needsUpdate = true;
        this.tipPhases.needsUpdate = true;
        this.tipSpeeds.needsUpdate = true;
        this.tipAxes.needsUpdate = true;

        this.breathMesh.visible = true;
        this.breathMesh.setMatrixAt(0, this.dummy.matrix);
        this.breathPhases.setX(0, 0);
        this.breathSpeeds.setX(0, BREATH_ANIM_SPEED);
        this.breathMesh.count = 1;
        this.breathMesh.instanceMatrix.needsUpdate = true;
        this.breathPhases.needsUpdate = true;
        this.breathSpeeds.needsUpdate = true;
    }

    dispose(): void {
        this.mesh.removeFromParent();
        this.mesh.geometry.dispose();
        this.material.dispose();
        this.tipMesh.removeFromParent();
        this.tipMesh.geometry.dispose();
        this.tipMaterial.dispose();
        this.breathMesh.removeFromParent();
        this.breathMesh.geometry.dispose();
        this.breathMaterial.dispose();
    }
}
