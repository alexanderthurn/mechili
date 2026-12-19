import { elementTrailClear, elementTrailSize } from './simActor';
import {
    ClampToEdgeWrapping,
    DataTexture,
    InstancedBufferAttribute,
    InstancedMesh,
    LinearFilter,
    LinearMipmapLinearFilter,
    Object3D,
    PlaneGeometry,
    RGBAFormat,
    ShaderMaterial,
    Texture,
    TextureLoader,
    UnsignedByteType,
    type Scene,
} from 'three';
import type { HazardField } from './fire';
import { groundSupportAt } from './map';
import type { FireVfxQuality } from './prefs';
import { assetUrl } from './assets';

/** allocate once at the high-tier ceiling so tier switches don't rebuild the mesh */
const POOL_MAX = 2048;

type VaporTier = {
    maxPuffs: number;
    rimPerCell: number;
    interiorPerCell: number;
    sizeScale: number;
};

const TIER: Record<'high' | 'medium', VaporTier> = {
    medium: {
        maxPuffs: 512,
        rimPerCell: 3,
        interiorPerCell: 1,
        sizeScale: 1.0,
    },
    high: {
        maxPuffs: 1024,
        rimPerCell: 3,
        interiorPerCell: 1,
        sizeScale: 1.15,
    },
};

const VAPOR_VERT = /* glsl */ `
    attribute float aPhase;
    attribute float aVariant;
    attribute float aSpeed;
    uniform float uTime;
    varying vec2 vUv;
    varying float vLife;
    varying float vVariant;
    void main() {
        vUv = uv;
        vVariant = aVariant;
        float life = fract(uTime * aSpeed * 0.18 + aPhase);
        vLife = life;
        vec4 origin = instanceMatrix * vec4(0.0, 0.0, 0.0, 1.0);
        float sx = length(vec3(instanceMatrix[0]));
        float sy = length(vec3(instanceMatrix[1]));
        vec3 camRight = vec3(viewMatrix[0][0], viewMatrix[1][0], viewMatrix[2][0]);
        vec3 camUp = vec3(viewMatrix[0][1], viewMatrix[1][1], viewMatrix[2][1]);
        float rise = life * 5.2;
        float sway = sin(uTime * 0.65 + aPhase * 6.2832) * life * 0.55;
        float grow = mix(0.88, 1.32, life);
        vec3 world = origin.xyz
            + camRight * (position.x * sx * grow + sway)
            + camUp * (position.y * sy * grow)
            + vec3(0.0, rise, 0.0);
        gl_Position = projectionMatrix * viewMatrix * vec4(world, 1.0);
    }
`;

const VAPOR_FRAG = /* glsl */ `
    uniform sampler2D uAtlas;
    varying vec2 vUv;
    varying float vLife;
    varying float vVariant;
    void main() {
        float col = floor(vVariant + 0.5);
        vec2 cell = vec2(mod(col, 2.0), 1.0 - floor(col * 0.5)) * 0.5;
        vec2 atlasUv = vUv * 0.5 + cell;
        vec4 tex = texture2D(uAtlas, atlasUv);
        float lum = max(tex.a, max(tex.r, max(tex.g, tex.b)));
        float fade = smoothstep(0.0, 0.1, vLife) * (1.0 - smoothstep(0.58, 1.0, vLife));
        float a = lum * fade * 0.78;
        if (a < 0.02) discard;
        vec3 colRgb = tex.rgb * vec3(0.82, 1.08, 0.28);
        gl_FragColor = vec4(colRgb, a);
    }
`;

/** an acid stone's trail (AcidFx.syncProjectileTrails): the same fume sprites, one-shot instead of looping */
const TRAIL_POOL = 512;
/** puffs a full-size acid ball leaves per second (a grapeshot pebble: by its size) */
const TRAIL_PER_S = 22;
/** a trail puff's life (s) */
const TRAIL_LIFE = 0.6; // as long as the burning stone's flames last (fireFx STONE_TRAIL_FLAME_LIFE × groundFlames life ≈ 0.4–0.8 s)
/** how far above the stone's path a trail puff starts (m) */
const TRAIL_LIFT = 1.5;

const TRAIL_VERT = /* glsl */ `
    attribute float aBorn;
    attribute float aVariant;
    attribute float aSpeed;
    uniform float uTime;
    varying vec2 vUv;
    varying float vLife;
    varying float vVariant;
    void main() {
        vUv = uv;
        vVariant = aVariant;
        float life = (uTime - aBorn) / ${TRAIL_LIFE.toFixed(2)};
        vLife = life;
        if (life < 0.0 || life >= 1.0) {
            gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
            return;
        }
        vec4 origin = instanceMatrix * vec4(0.0, 0.0, 0.0, 1.0);
        float sx = length(vec3(instanceMatrix[0]));
        float sy = length(vec3(instanceMatrix[1]));
        vec3 camRight = vec3(viewMatrix[0][0], viewMatrix[1][0], viewMatrix[2][0]);
        vec3 camUp = vec3(viewMatrix[0][1], viewMatrix[1][1], viewMatrix[2][1]);
        // the ground fumes' motion: drifting up, swaying, growing as they thin out
        float rise = life * 2.6 * aSpeed;
        float sway = sin(uTime * 0.65 + aBorn * 6.2832) * life * 0.55;
        float grow = mix(0.7, 1.5, life);
        vec3 world = origin.xyz
            + camRight * (position.x * sx * grow + sway)
            + camUp * ((position.y - 0.5) * sy * grow)
            + vec3(0.0, rise + ${TRAIL_LIFT.toFixed(2)}, 0.0);
        gl_Position = projectionMatrix * viewMatrix * vec4(world, 1.0);
    }
`;

function acidRim(field: HazardField, x: number, z: number): { rim: boolean; nx: number; nz: number } {
    const s = field.cellSize;
    let nx = 0;
    let nz = 0;
    if (!field.hasAcidAt(x - s, z)) nx -= 1;
    if (!field.hasAcidAt(x + s, z)) nx += 1;
    if (!field.hasAcidAt(x, z - s)) nz -= 1;
    if (!field.hasAcidAt(x, z + s)) nz += 1;
    if (!field.hasAcidAt(x - s, z - s)) {
        nx -= 0.7;
        nz -= 0.7;
    }
    if (!field.hasAcidAt(x + s, z - s)) {
        nx += 0.7;
        nz -= 0.7;
    }
    if (!field.hasAcidAt(x - s, z + s)) {
        nx -= 0.7;
        nz += 0.7;
    }
    if (!field.hasAcidAt(x + s, z + s)) {
        nx += 0.7;
        nz += 0.7;
    }
    const len = Math.hypot(nx, nz);
    if (len < 0.2) return { rim: false, nx: 0, nz: 0 };
    return { rim: true, nx: nx / len, nz: nz / len };
}

/**
 * Rising smell / fume billboards over acid cells — analog of flame tongues.
 * Texture atlas of flat smell sprites; loops fade out as they drift up.
 */
export class AcidFx {
    private readonly mesh: InstancedMesh;
    private readonly material: ShaderMaterial;
    private readonly phases: InstancedBufferAttribute;
    private readonly variants: InstancedBufferAttribute;
    private readonly speeds: InstancedBufferAttribute;
    private readonly dummy = new Object3D();
    private time = 0;
    private tier: VaporTier = TIER.medium;
    private lastKey = '';
    private atlas: Texture | null = null;
    /** an acid stone's trail: one-shot fume puffs (syncProjectileTrails) */
    private readonly trailMesh: InstancedMesh;
    private readonly trailMaterial: ShaderMaterial;
    private readonly trailBorn: InstancedBufferAttribute;
    private readonly trailVariant: InstancedBufferAttribute;
    private readonly trailSpeed: InstancedBufferAttribute;
    private trailNext = 0;
    private trailUsed = 0;
    private readonly trailFrom = new WeakMap<object, { x: number; y: number; z: number; acc: number }>();

    constructor(scene: Scene) {
        const geometry = new PlaneGeometry(1, 1, 1, 1).translate(0, 0.5, 0);
        this.phases = new InstancedBufferAttribute(new Float32Array(POOL_MAX), 1);
        this.variants = new InstancedBufferAttribute(new Float32Array(POOL_MAX), 1);
        this.speeds = new InstancedBufferAttribute(new Float32Array(POOL_MAX), 1);
        geometry.setAttribute('aPhase', this.phases);
        geometry.setAttribute('aVariant', this.variants);
        geometry.setAttribute('aSpeed', this.speeds);

        const placeholder = new DataTexture(new Uint8Array([0, 0, 0, 0]), 1, 1, RGBAFormat, UnsignedByteType);
        placeholder.needsUpdate = true;

        this.material = new ShaderMaterial({
            uniforms: {
                uTime: { value: 0 },
                uAtlas: { value: placeholder },
            },
            transparent: true,
            depthWrite: false,
            depthTest: true,
            fog: false,
            toneMapped: false,
            vertexShader: VAPOR_VERT,
            fragmentShader: VAPOR_FRAG,
        });

        this.mesh = new InstancedMesh(geometry, this.material, POOL_MAX);
        this.mesh.frustumCulled = false;
        this.mesh.count = 0;
        this.mesh.renderOrder = 2;
        this.mesh.castShadow = false;
        this.mesh.receiveShadow = false;
        // The ambient-occlusion pass (high / ultra) draws the scene once more for depth and
        // normals and would draw these transparent billboards as solid squares — dark, shadowy
        // rectangles round every puff. Keep it out of that pass (see shouldSkipGtaoObject).
        this.mesh.userData.gtaoSkip = true;
        scene.add(this.mesh);

        {
            const g = new PlaneGeometry(1, 1, 1, 1).translate(0, 0.5, 0);
            this.trailBorn = new InstancedBufferAttribute(new Float32Array(TRAIL_POOL).fill(-1e6), 1);
            this.trailVariant = new InstancedBufferAttribute(new Float32Array(TRAIL_POOL), 1);
            this.trailSpeed = new InstancedBufferAttribute(new Float32Array(TRAIL_POOL), 1);
            g.setAttribute('aBorn', this.trailBorn);
            g.setAttribute('aVariant', this.trailVariant);
            g.setAttribute('aSpeed', this.trailSpeed);
            this.trailMaterial = new ShaderMaterial({
                uniforms: { uTime: this.material.uniforms.uTime!, uAtlas: this.material.uniforms.uAtlas! },
                transparent: true,
                depthWrite: false,
                depthTest: true,
                fog: false,
                toneMapped: false,
                vertexShader: TRAIL_VERT,
                fragmentShader: VAPOR_FRAG,
            });
            this.trailMesh = new InstancedMesh(g, this.trailMaterial, TRAIL_POOL);
            this.trailMesh.frustumCulled = false;
            this.trailMesh.count = 0;
            this.trailMesh.renderOrder = 2;
            this.trailMesh.userData.gtaoSkip = true;
            scene.add(this.trailMesh);
        }

        const url = assetUrl('textures/vfx/acid-smell-atlas.png');
        new TextureLoader().load(url, (tex) => {
            tex.wrapS = ClampToEdgeWrapping;
            tex.wrapT = ClampToEdgeWrapping;
            tex.magFilter = LinearFilter;
            tex.minFilter = LinearMipmapLinearFilter;
            tex.generateMipmaps = true;
            tex.needsUpdate = true;
            this.atlas = tex;
            this.material.uniforms.uAtlas!.value = tex;
        });
    }

    setQuality(quality: FireVfxQuality): void {
        const q = quality === 'ultra' ? 'high' : quality;
        if (q === 'high' || q === 'medium') {
            this.tier = TIER[q];
            this.mesh.visible = true;
        } else {
            this.mesh.visible = false;
            this.mesh.count = 0;
            this.lastKey = '';
        }
        this.trailMesh.visible = this.mesh.visible;
    }

    clear(): void {
        this.mesh.count = 0;
        this.lastKey = '';
        this.trailBorn.array.fill(-1e6);
        this.trailBorn.needsUpdate = true;
        this.trailMesh.count = 0;
        this.trailNext = 0;
        this.trailUsed = 0;
    }

    /** one fume puff rising off a weapon carrying acid (a rune's idle look): `size` × a trail puff */
    puff(x: number, y: number, z: number, size: number): void {
        if (!this.mesh.visible) return;
        const i = this.trailNext;
        this.trailNext = (i + 1) % TRAIL_POOL;
        this.trailUsed = Math.max(this.trailUsed, this.trailNext === 0 ? TRAIL_POOL : this.trailNext);
        const h = Math.random();
        const s = (1.1 + h * 0.8) * this.tier.sizeScale * size;
        this.dummy.position.set(x, y - TRAIL_LIFT, z);
        this.dummy.scale.set(s, s * 1.6, 1);
        this.dummy.updateMatrix();
        this.trailMesh.setMatrixAt(i, this.dummy.matrix);
        this.trailBorn.setX(i, this.time);
        this.trailVariant.setX(i, Math.floor(h * 3) % 3);
        this.trailSpeed.setX(i, 0.5 + 0.4 * Math.random());
        this.trailMesh.count = this.trailUsed;
        this.trailMesh.instanceMatrix.needsUpdate = true;
        this.trailBorn.needsUpdate = true;
        this.trailVariant.needsUpdate = true;
        this.trailSpeed.needsUpdate = true;
    }

    /**
     * A stone carrying acid (Projectile.element, the catapult's Earth rune) leaves the ground's
     * fumes behind it in the air: one-shot puffs where it passed, drifting up and thinning out.
     * Call each frame after update() (its clock). Render-only.
     */
    syncProjectileTrails(projectiles: readonly { style?: string; element?: 'frost' | 'acid' | 'hex'; scale?: number | object; stone?: { landed: boolean }; px: number; py: number; pz: number; x: number; y: number; z: number }[], alpha: number, dt: number): void {
        if (!this.mesh.visible || dt <= 0) return;
        let wrote = false;
        for (const p of projectiles) {
            if (p.element !== 'acid' || p.stone?.landed) continue;
            const x = p.px + (p.x - p.px) * alpha;
            const y = p.py + (p.y - p.py) * alpha;
            const z = p.pz + (p.z - p.pz) * alpha;
            let from = this.trailFrom.get(p);
            if (!from) this.trailFrom.set(p, (from = { x, y, z, acc: 0 }));
            if (Math.hypot(x - from.x, y - from.y, z - from.z) < elementTrailClear(p)) continue;
            const size = elementTrailSize(p);
            from.acc += TRAIL_PER_S * Math.min(1, size) * dt;
            while (from.acc >= 1) {
                from.acc -= 1;
                const i = this.trailNext;
                this.trailNext = (i + 1) % TRAIL_POOL;
                this.trailUsed = Math.max(this.trailUsed, this.trailNext === 0 ? TRAIL_POOL : this.trailNext);
                const h = Math.random();
                const s = (1.1 + h * 0.8) * this.tier.sizeScale * Math.max(0.5, size);
                this.dummy.position.set(x + (Math.random() - 0.5) * 0.6, y, z + (Math.random() - 0.5) * 0.6);
                this.dummy.scale.set(s, s * 1.6, 1);
                this.dummy.updateMatrix();
                this.trailMesh.setMatrixAt(i, this.dummy.matrix);
                this.trailBorn.setX(i, this.time - Math.random() * dt);
                this.trailVariant.setX(i, Math.floor(h * 3) % 3);
                this.trailSpeed.setX(i, 0.7 + 0.6 * Math.random());
                wrote = true;
            }
        }
        if (wrote) {
            this.trailMesh.count = this.trailUsed;
            this.trailMesh.instanceMatrix.needsUpdate = true;
            this.trailBorn.needsUpdate = true;
            this.trailVariant.needsUpdate = true;
            this.trailSpeed.needsUpdate = true;
        }
    }

    /** One dummy puff so WebGL compiles this shader at boot / match start. */
    primeForCompile(): void {
        this.mesh.visible = true;
        this.dummy.position.set(0, 1, 0);
        this.dummy.scale.set(1.4, 2.4, 1);
        this.dummy.updateMatrix();
        this.mesh.setMatrixAt(0, this.dummy.matrix);
        this.phases.setX(0, 0);
        this.variants.setX(0, 0);
        this.speeds.setX(0, 1);
        this.mesh.count = 1;
        this.mesh.instanceMatrix.needsUpdate = true;
        this.phases.needsUpdate = true;
        this.variants.needsUpdate = true;
        this.speeds.needsUpdate = true;
    }

    update(dt: number, field: HazardField | null): void {
        this.time += dt;
        this.material.uniforms.uTime!.value = this.time;
        if (!this.mesh.visible) {
            this.mesh.count = 0;
            return;
        }
        if (!field) {
            this.mesh.count = 0;
            this.lastKey = '';
            return;
        }

        const { maxPuffs, rimPerCell, interiorPerCell, sizeScale } = this.tier;
        let total = 0;
        let rimN = 0;
        let hash = 0;
        field.forEachAcidCell((x, z, exp) => {
            total++;
            if (acidRim(field, x, z).rim) rimN++;
            hash = (hash + Math.imul(Math.floor(x * 8), 73856093) + Math.imul(Math.floor(z * 8), 19349663) + exp) | 0;
        });
        const key = `${total}:${hash}:${maxPuffs}:${sizeScale}`;
        if (key === this.lastKey) return;
        this.lastKey = key;

        if (total === 0) {
            this.mesh.count = 0;
            return;
        }

        const cellSize = field.cellSize;
        let rimPer = rimPerCell;
        let rimStride = 1;
        if (rimN > 0 && rimN * rimPer > maxPuffs) {
            rimPer = Math.max(2, Math.floor(maxPuffs / rimN));
            if (rimN * rimPer > maxPuffs) rimStride = Math.ceil(rimN / Math.max(1, Math.floor(maxPuffs / rimPer)));
        }

        let n = 0;
        let ri = 0;
        field.forEachAcidCell((x, z) => {
            if (n >= maxPuffs) return;
            const rim = acidRim(field, x, z);
            if (!rim.rim) return;
            if (ri++ % rimStride !== 0) return;
            for (let t = 0; t < rimPer && n < maxPuffs; t++) {
                n = this.placePuff(n, x, z, t, sizeScale, true, rim.nx, rim.nz, cellSize);
            }
        });

        const left = maxPuffs - n;
        const interiorN = total - rimN;
        let inPer = interiorPerCell;
        let inStride = 1;
        if (left <= 0 || interiorN === 0) {
            this.commitCount(n);
            return;
        }
        if (interiorN * inPer > left) {
            inPer = Math.max(1, Math.floor(left / interiorN));
            if (interiorN * inPer > left) inStride = Math.ceil(interiorN / Math.max(1, left));
        }

        let ii = 0;
        field.forEachAcidCell((x, z) => {
            if (n >= maxPuffs) return;
            if (acidRim(field, x, z).rim) return;
            if (ii++ % inStride !== 0) return;
            for (let t = 0; t < inPer && n < maxPuffs; t++) {
                n = this.placePuff(n, x, z, t, sizeScale, false, 0, 0, cellSize);
            }
        });
        this.commitCount(n);
    }

    private commitCount(n: number): void {
        this.mesh.count = n;
        this.mesh.instanceMatrix.needsUpdate = true;
        this.phases.needsUpdate = true;
        this.variants.needsUpdate = true;
        this.speeds.needsUpdate = true;
    }

    private placePuff(
        n: number,
        x: number,
        z: number,
        t: number,
        sizeScale: number,
        rim: boolean,
        nx: number,
        nz: number,
        cellSize: number,
    ): number {
        const h =
            Math.abs(Math.sin(x * 12.9898 + z * 78.233 + t * 19.19) * 43758.5453) % 1;
        const boost = rim ? 1.22 : 0.78;
        const width = (1.2 + h * 0.55) * sizeScale * boost;
        const height = (2.45 + h * 1.05) * sizeScale * boost;
        const out = rim ? cellSize * (0.62 + (t % 3) * 0.28) : (h - 0.5) * 0.55;
        const side = ((h * 2 - 1) * (rim ? 0.7 : 0.45)) * cellSize;
        this.dummy.position.set(
            x + nx * out + -nz * side * 0.35 + (h - 0.5) * 0.35,
            groundSupportAt(x, z) + 0.05,
            z + nz * out + nx * side * 0.35 + ((((h * 7 + t * 3) % 1) - 0.5) * 0.35),
        );
        this.dummy.scale.set(width, height, 1);
        this.dummy.updateMatrix();
        this.mesh.setMatrixAt(n, this.dummy.matrix);
        this.phases.setX(n, h * 3.1 + t * 0.41);
        this.variants.setX(n, Math.floor(h * 2.9 + t) % 3);
        this.speeds.setX(n, 0.72 + h * 0.5);
        return n + 1;
    }

    dispose(): void {
        this.trailMesh.removeFromParent();
        this.trailMesh.geometry.dispose();
        this.trailMaterial.dispose();
        this.mesh.removeFromParent();
        this.mesh.geometry.dispose();
        this.material.dispose();
        this.atlas?.dispose();
    }
}
