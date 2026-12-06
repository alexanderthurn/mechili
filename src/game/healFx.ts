/**
 * A heal pulse made visible (TechDef.healPulse, the monk's Healing Prayer): the ground under its
 * radius glows green at once — draped over the relief like a spell's marker — and fades softly,
 * and each ally it reached flickers green for a moment. The rising motes are Particles' (effects.ts). Render only.
 */
import {
    AdditiveBlending,
    CanvasTexture,
    DoubleSide,
    Mesh,
    ShaderMaterial,
    Sprite,
    SpriteMaterial,
    SRGBColorSpace,
    type Scene,
} from 'three';
import { drapeDiskGeometry, GROUND_DECAL_OFFSET, setDrapedMeshPosition, DRAPE_RENDER_ORDER } from './groundMarkers';
import type { SimEvent } from './sim';

/** seconds the ground glow lasts, and an ally's flicker */
const DISC_SECONDS = 1.3;
const FLASH_SECONDS = 0.55;
const MAX_DISCS = 12;
const MAX_FLASHES = 96;
const HEAL_GREEN = 0x7dff8a;

/** the glow's peak opacity, and how fast it comes up (s) */
const DISC_PEAK = 0.42;
const DISC_RISE = 0.1;

const DISC_VERT = /* glsl */ `
    uniform float uRadius;
    varying float vR;
    void main() {
        vR = length(position.xz) / uRadius;
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
    }
`;
/** one even green glow, a little stronger toward the middle, soft at the rim; uAlpha fades it */
const DISC_FRAG = /* glsl */ `
    uniform float uAlpha;
    varying float vR;
    void main() {
        float a = uAlpha * smoothstep(1.0, 0.86, vR) * (0.8 + 0.2 * (1.0 - vR));
        if (a < 0.003) discard;
        gl_FragColor = vec4(vec3(0.38, 1.0, 0.45), a);
    }
`;

function glowTexture(): CanvasTexture {
    const size = 64;
    const canvas = document.createElement('canvas');
    canvas.width = canvas.height = size;
    const g = canvas.getContext('2d')!;
    const grad = g.createRadialGradient(size / 2, size / 2, 0, size / 2, size / 2, size / 2);
    grad.addColorStop(0, 'rgba(255,255,255,0.9)');
    grad.addColorStop(0.4, 'rgba(255,255,255,0.35)');
    grad.addColorStop(1, 'rgba(255,255,255,0)');
    g.fillStyle = grad;
    g.fillRect(0, 0, size, size);
    const tex = new CanvasTexture(canvas);
    tex.colorSpace = SRGBColorSpace;
    return tex;
}

type Disc = { mesh: Mesh; mat: ShaderMaterial; born: number };
type Flash = { sprite: Sprite; born: number; size: number };

export class HealFx {
    private readonly discs: Disc[] = [];
    private readonly flashes: Flash[] = [];
    private readonly texture = glowTexture();
    private time = 0;

    constructor(private readonly scene: Scene) {}

    spawnFromEvents(events: readonly SimEvent[]): void {
        for (const e of events) {
            if (e.kind === 'healPulse') this.disc(e.x, e.z, e.radius);
            else if (e.kind === 'heal') this.flash(e.x, e.y, e.z, e.size);
        }
    }

    private disc(x: number, z: number, radius: number): void {
        let d = this.discs.find((o) => !o.mesh.visible);
        if (!d) {
            if (this.discs.length >= MAX_DISCS) return;
            const mat = new ShaderMaterial({
                uniforms: { uAlpha: { value: 0 }, uRadius: { value: 1 } },
                vertexShader: DISC_VERT,
                fragmentShader: DISC_FRAG,
                transparent: true,
                depthWrite: false,
                side: DoubleSide,
                blending: AdditiveBlending,
                fog: false,
                ...GROUND_DECAL_OFFSET,
            });
            const mesh = new Mesh(undefined, mat);
            mesh.renderOrder = DRAPE_RENDER_ORDER;
            mesh.frustumCulled = false;
            this.scene.add(mesh);
            d = { mesh, mat, born: 0 };
            this.discs.push(d);
        }
        // a fresh disc over the ground here (it follows the hills like a spell's marker)
        d.mesh.geometry.dispose();
        d.mesh.geometry = drapeDiskGeometry(x, z, radius);
        setDrapedMeshPosition(d.mesh, x, z, 0.04);
        d.mat.uniforms.uRadius!.value = radius;
        d.born = this.time;
        d.mesh.visible = true;
    }

    private flash(x: number, y: number, z: number, size: number): void {
        let f = this.flashes.find((o) => !o.sprite.visible);
        if (!f) {
            if (this.flashes.length >= MAX_FLASHES) return;
            const sprite = new Sprite(
                new SpriteMaterial({ map: this.texture, color: HEAL_GREEN, transparent: true, depthWrite: false, blending: AdditiveBlending, fog: false }),
            );
            sprite.renderOrder = 52;
            this.scene.add(sprite);
            f = { sprite, born: 0, size: 1 };
            this.flashes.push(f);
        }
        f.born = this.time;
        f.size = size;
        f.sprite.position.set(x, y, z);
        f.sprite.visible = true;
    }

    update(dt: number): void {
        this.time += dt;
        for (const d of this.discs) {
            if (!d.mesh.visible) continue;
            const t = this.time - d.born;
            if (t >= DISC_SECONDS) {
                d.mesh.visible = false;
                continue;
            }
            // up at once, then a soft ease out
            const up = Math.min(1, t / DISC_RISE);
            const down = 1 - Math.max(0, (t - DISC_RISE) / (DISC_SECONDS - DISC_RISE));
            d.mat.uniforms.uAlpha!.value = DISC_PEAK * up * down * down;
        }
        for (const f of this.flashes) {
            if (!f.sprite.visible) continue;
            const age = (this.time - f.born) / FLASH_SECONDS;
            if (age >= 1) {
                f.sprite.visible = false;
                continue;
            }
            // two quick flickers, the second softer
            const flicker = Math.max(0, Math.sin(age * Math.PI * 4)) * (1 - age * 0.6);
            f.sprite.material.opacity = 0.85 * flicker;
            const s = f.size * (1 + 0.15 * age);
            f.sprite.scale.set(s, s, 1);
        }
    }

    clear(): void {
        for (const d of this.discs) d.mesh.visible = false;
        for (const f of this.flashes) f.sprite.visible = false;
    }

    dispose(): void {
        for (const d of this.discs) {
            d.mesh.removeFromParent();
            d.mesh.geometry.dispose();
            d.mat.dispose();
        }
        for (const f of this.flashes) {
            f.sprite.removeFromParent();
            f.sprite.material.dispose();
        }
        this.texture.dispose();
    }
}
