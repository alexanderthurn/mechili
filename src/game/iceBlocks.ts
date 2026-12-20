/**
 * Ice blocks round frozen units (BattleSim.isFrozen): a faceted, glassy block with crystal
 * shards breaking out of it, the unit visible inside. One instanced mesh for all of them.
 * It grows in with a little overshoot when a unit freezes and bursts into ice splinters when
 * it thaws. Render-only: reads the sim, never writes it (Math.random is fine here).
 */
import {
    BufferGeometry,
    Color,
    ConeGeometry,
    CylinderGeometry,
    DynamicDrawUsage,
    InstancedBufferAttribute,
    InstancedMesh,
    MeshStandardMaterial,
    Object3D,
    type Scene,
} from 'three';
import { uploadFirst } from './instanceUpload';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import type { Actor } from './simActor';
import { getUnitVisualHeight } from './unitModels';

/** grow-in time when a unit freezes (s) */
const GROW_SECONDS = 0.18;
/** how far the block sticks out round the unit (× its collision radius) */
const RADIUS_PAD = 1.25;
const MIN_RADIUS = 0.55;
const MAX_RADIUS = 5;
/** above the head (× its drawn height) */
const HEIGHT_PAD = 1.12;
/** a frozen building: this many blocks crusted round its foot */
const BUILDING_CRYSTALS = 8;

/** deterministic-looking per-unit jitter (render only) */
function hash01(n: number): number {
    let x = Math.imul(n ^ 0x9e3779b9, 0x85ebca6b);
    x ^= x >>> 13;
    x = Math.imul(x, 0xc2b2ae35);
    x ^= x >>> 16;
    return (x >>> 0) / 4294967296;
}

/**
 * The block: radius 1, height 1, base at y = 0. An irregular seven-sided prism, narrower
 * at the top, its corners pushed about so the facets catch the light, and crystal shards
 * breaking out of it — two big ones on top, the rest leaning out of the sides.
 */
function makeIceGeometry(): BufferGeometry {
    const core = new CylinderGeometry(0.86, 1, 1, 7, 2, false);
    core.translate(0, 0.5, 0);
    const pos = core.attributes.position!;
    for (let i = 0; i < pos.count; i++) {
        const x = pos.getX(i);
        const y = pos.getY(i);
        const z = pos.getZ(i);
        // the same corner gets the same push on every face it belongs to (no cracks)
        const key = Math.round(x * 97) * 7919 + Math.round(y * 97) * 104729 + Math.round(z * 97);
        const j = 0.85 + hash01(key) * 0.3;
        pos.setXYZ(i, x * j, y < 0.01 ? y : y * (0.9 + hash01(key + 1) * 0.2), z * j);
    }
    const parts: BufferGeometry[] = [core.toNonIndexed()];
    const shard = (r: number, h: number, x: number, y: number, z: number, tiltX: number, tiltZ: number): void => {
        const c = new ConeGeometry(r, h, 5, 1);
        c.translate(0, h / 2, 0);
        c.rotateX(tiltX);
        c.rotateZ(tiltZ);
        c.translate(x, y, z);
        parts.push(c.toNonIndexed());
    };
    // on top
    shard(0.32, 0.75, 0.12, 0.85, -0.08, 0.15, -0.2);
    shard(0.22, 0.5, -0.3, 0.85, 0.2, -0.3, 0.45);
    // out of the sides
    shard(0.24, 0.7, 0.75, 0.25, 0.25, 0.3, -1.05);
    shard(0.2, 0.55, -0.8, 0.45, -0.15, -0.2, 1.1);
    shard(0.18, 0.5, 0.1, 0.55, 0.85, 1.05, 0.15);
    shard(0.22, 0.6, -0.25, 0.1, -0.85, -1.15, -0.2);
    // small ones round the foot
    shard(0.16, 0.4, 0.95, 0, -0.45, -0.4, -1.2);
    shard(0.14, 0.35, -0.6, 0, 0.8, 1.2, 0.6);
    const merged = mergeGeometries(parts)!;
    // flat facets: every triangle its own normal
    merged.computeVertexNormals();
    for (const p of parts) p.dispose();
    core.dispose();
    return merged;
}

const MAX_INSTANCES_START = 64;
const _o = new Object3D();

export class IceBlocks {
    private readonly scene: Scene;
    private readonly geometry: BufferGeometry;
    private readonly material: MeshStandardMaterial;
    private mesh: InstancedMesh;
    private fade: InstancedBufferAttribute;
    /** frozen actors by index → render time they froze */
    private readonly since = new Map<number, number>();
    /** where each block stood last frame (for the shatter when it goes) */
    private readonly lastAt = new Map<number, { x: number; y: number; z: number; r: number; h: number }>();
    /** a block shattered: the caller spawns the splinters */
    onShatter: ((x: number, y: number, z: number, radius: number, height: number) => void) | null = null;

    constructor(scene: Scene) {
        this.scene = scene;
        this.geometry = makeIceGeometry();
        this.material = new MeshStandardMaterial({
            color: new Color(0xbfe4ff),
            emissive: new Color(0x2d6a9a),
            emissiveIntensity: 0.12,
            roughness: 0.3,
            metalness: 0.05,
            flatShading: true,
            transparent: true,
            opacity: 0.42,
            depthWrite: false,
        });
        // glassy: the edges seen at a grazing angle light up pale (fresnel), the foot is
        // frostier (more opaque, whiter), and each block fades with its own aFade
        this.material.onBeforeCompile = (shader) => {
            shader.vertexShader =
                'attribute float aFade;\nvarying float vFade;\nvarying float vIceY;\n' +
                shader.vertexShader.replace(
                    '#include <begin_vertex>',
                    '#include <begin_vertex>\n\tvFade = aFade;\n\tvIceY = position.y;',
                );
            shader.fragmentShader =
                'varying float vFade;\nvarying float vIceY;\n' +
                shader.fragmentShader
                    .replace(
                        '#include <color_fragment>',
                        `#include <color_fragment>
	float iceFoot = 1.0 - smoothstep(0.0, 0.45, vIceY);
	diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.93, 0.97, 1.0), iceFoot * 0.6);
	diffuseColor.a = min(1.0, diffuseColor.a + iceFoot * 0.25);`,
                    )
                    .replace(
                        '#include <opaque_fragment>',
                        `float iceRim = pow(1.0 - clamp(abs(dot(normalize(normal), normalize(vViewPosition))), 0.0, 1.0), 2.2);
	outgoingLight += vec3(0.62, 0.86, 1.0) * iceRim * 0.45;
	diffuseColor.a = min(1.0, diffuseColor.a + iceRim * 0.45);
	diffuseColor.a *= vFade;
	#include <opaque_fragment>`,
                    );
        };
        this.material.customProgramCacheKey = () => 'ice-block';
        const made = this.makeMesh(MAX_INSTANCES_START);
        this.mesh = made.mesh;
        this.fade = made.fade;
    }

    private makeMesh(capacity: number): { mesh: InstancedMesh; fade: InstancedBufferAttribute } {
        const fade = new InstancedBufferAttribute(new Float32Array(capacity), 1);
        fade.setUsage(DynamicDrawUsage);
        this.geometry.setAttribute('aFade', fade);
        const mesh = new InstancedMesh(this.geometry, this.material, capacity);
        mesh.instanceMatrix.setUsage(DynamicDrawUsage);
        mesh.frustumCulled = false;
        mesh.count = 0;
        // after the units (they show through it)
        mesh.renderOrder = 3;
        this.scene.add(mesh);
        return { mesh, fade };
    }

    /** once per frame in a battle: a block round every frozen unit */
    update(actors: readonly Actor[], isFrozen: (a: Actor) => boolean, now: number): void {
        let frozen = 0;
        for (const a of actors) if (a.alive && isFrozen(a)) frozen += a.unit.type.structure ? BUILDING_CRYSTALS : 1;
        if (frozen > this.mesh.instanceMatrix.count) this.grow(frozen);
        let n = 0;
        const seen = new Set<number>();
        for (const a of actors) {
            if (!a.alive || !isFrozen(a)) continue;
            seen.add(a.index);
            let born = this.since.get(a.index);
            if (born === undefined) {
                born = now;
                this.since.set(a.index, born);
            }
            const t = a.unit.type;
            if (t.structure) {
                // a building: ice crusted round its foot — a ring of blocks against its walls
                const x0 = a.unit.world.x + a.mesh.position.x;
                const z0 = a.unit.world.z + a.mesh.position.z;
                const y0 = a.mesh.position.y;
                const g = Math.min(1, (now - born) / GROW_SECONDS);
                const pop = g < 1 ? 0.35 + 0.65 * g + Math.sin(g * Math.PI) * 0.12 : 1;
                const ring = t.collisionRadius * 0.85;
                const cr = Math.min(MAX_RADIUS, Math.max(1.2, t.collisionRadius * 0.28));
                for (let k = 0; k < BUILDING_CRYSTALS; k++) {
                    const j = hash01(a.index * 31 + k * 7);
                    const ang = ((k + j * 0.6) / BUILDING_CRYSTALS) * Math.PI * 2;
                    const ch = cr * (1.2 + j * 1.1);
                    _o.position.set(x0 + Math.cos(ang) * ring, y0 - 0.05 * ch, z0 + Math.sin(ang) * ring);
                    _o.rotation.set(0, j * Math.PI * 2, 0);
                    _o.scale.set(cr * (0.8 + j * 0.4) * pop, ch * pop, cr * (0.8 + hash01(a.index + k) * 0.4) * pop);
                    _o.updateMatrix();
                    this.mesh.setMatrixAt(n, _o.matrix);
                    this.fade.setX(n, g < 1 ? 0.4 + 0.6 * g : 1);
                    n++;
                }
                this.lastAt.set(a.index, { x: x0, y: y0, z: z0, r: ring + cr, h: cr * 2 });
                continue;
            }
            const r = Math.min(MAX_RADIUS, Math.max(MIN_RADIUS, t.collisionRadius * RADIUS_PAD));
            const h = Math.max(r * 1.1, getUnitVisualHeight(t.modelId ?? t.id) * a.unit.visualHeightScale() * HEIGHT_PAD);
            const x = a.unit.world.x + a.mesh.position.x;
            const y = a.mesh.position.y;
            const z = a.unit.world.z + a.mesh.position.z;
            // grows in fast with a little overshoot, settles
            const g = Math.min(1, (now - born) / GROW_SECONDS);
            const pop = g < 1 ? 0.35 + 0.65 * g + Math.sin(g * Math.PI) * 0.12 : 1;
            const j = hash01(a.index + 17);
            _o.position.set(x, y - 0.05 * h, z);
            _o.rotation.set(0, j * Math.PI * 2, 0);
            _o.scale.set(r * (0.92 + j * 0.16) * pop, h * pop, r * (0.92 + hash01(a.index + 3) * 0.16) * pop);
            _o.updateMatrix();
            this.mesh.setMatrixAt(n, _o.matrix);
            this.fade.setX(n, g < 1 ? 0.4 + 0.6 * g : 1);
            this.lastAt.set(a.index, { x, y, z, r, h });
            n++;
        }
        // thawed (or killed): the block bursts
        for (const [index] of this.since) {
            if (seen.has(index)) continue;
            this.since.delete(index);
            const at = this.lastAt.get(index);
            this.lastAt.delete(index);
            if (at) this.onShatter?.(at.x, at.y, at.z, at.r, at.h);
        }
        this.mesh.count = n;
        uploadFirst(n, this.mesh.instanceMatrix, this.fade);
    }

    private grow(atLeast: number): void {
        let capacity = this.mesh.instanceMatrix.count;
        while (capacity < atLeast) capacity *= 2;
        this.scene.remove(this.mesh);
        this.mesh.dispose();
        const made = this.makeMesh(capacity);
        this.mesh = made.mesh;
        this.fade = made.fade;
    }

    /** between battles: no block, no shatter */
    clear(): void {
        this.since.clear();
        this.lastAt.clear();
        this.mesh.count = 0;
    }

    dispose(): void {
        this.scene.remove(this.mesh);
        this.mesh.dispose();
        this.geometry.dispose();
        this.material.dispose();
    }
}
