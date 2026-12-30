/**
 * The marsh's shallow pools: flat water discs with a muddy rim, lying on the
 * level ground between the board and the lakes. Render-only (the ground under
 * them is unchanged, so units and the horde walk as everywhere else).
 */
import { BufferAttribute, CircleGeometry, Color, InstancedMesh, MeshStandardMaterial, Object3D } from 'three';
import { attachVegetationSnow } from './sceneryVegetation';

export interface Pool {
    x: number;
    z: number;
    y: number;
    radius: number;
    yaw: number;
}

/** how far past the board edge pools lie, and how level the ground under one has to be */
const NEAR = 5;
const FAR = 62;
const LEVEL = 0.45;
const SEGMENTS = 28;

export function placePools(
    rng: () => number,
    halfW: number,
    halfH: number,
    heightAt: (x: number, z: number) => number,
    count: number,
): Pool[] {
    const pools: Pool[] = [];
    for (let attempt = 0; attempt < count * 30 && pools.length < count; attempt++) {
        const radius = 5 + rng() * rng() * 17;
        const x = (rng() * 2 - 1) * (halfW + FAR);
        const z = (rng() * 2 - 1) * (halfH + FAR);
        const out = Math.max(Math.abs(x) - halfW, Math.abs(z) - halfH);
        if (out - radius < NEAR || out > FAR) continue;
        if (pools.some((p) => (p.x - x) ** 2 + (p.z - z) ** 2 < (p.radius + radius + 2) ** 2)) continue;
        const rim = [[0, 0], [radius, 0], [-radius, 0], [0, radius], [0, -radius]].map(([dx, dz]) => heightAt(x + dx!, z + dz!));
        const top = Math.max(...rim);
        if (top - Math.min(...rim) > LEVEL) continue;
        pools.push({ x, z, y: top + 0.05, radius, yaw: rng() * Math.PI * 2 });
    }
    return pools;
}

export function inPool(pools: readonly Pool[], x: number, z: number): boolean {
    return pools.some((p) => (p.x - x) ** 2 + (p.z - z) ** 2 < p.radius * p.radius);
}

/** a wobbled disc: open water in the middle, mud toward an irregular edge */
function poolGeometry(): CircleGeometry {
    const geometry = new CircleGeometry(1, SEGMENTS, 0, Math.PI * 2);
    const flat = geometry.toNonIndexed() as CircleGeometry;
    const pos = flat.attributes.position as BufferAttribute;
    const colors = new Float32Array(pos.count * 3);
    const water = new Color(0x0f2a2c);
    const mud = new Color(0x2c3319);
    for (let i = 0; i < pos.count; i++) {
        const x = pos.getX(i);
        const y = pos.getY(i);
        const centre = x === 0 && y === 0;
        const a = Math.atan2(y, x);
        const wobble = centre ? 1 : 1 + 0.2 * Math.sin(a * 3 + 1) + 0.13 * Math.sin(a * 5 + 4);
        pos.setXY(i, x * wobble, y * wobble);
        (centre ? water : mud).toArray(colors, i * 3);
    }
    flat.setAttribute('color', new BufferAttribute(colors, 3));
    flat.rotateX(-Math.PI / 2);
    return flat;
}

export function createPoolMesh(rng: () => number, pools: readonly Pool[]): InstancedMesh {
    const material = new MeshStandardMaterial({ vertexColors: true, roughness: 0.62, metalness: 0 });
    // white once the snow comes: the pools have frozen over
    attachVegetationSnow(material, { strength: 0.85 });
    const mesh = new InstancedMesh(poolGeometry(), material, Math.max(1, pools.length));
    const dummy = new Object3D();
    pools.forEach((pool, i) => {
        dummy.position.set(pool.x, pool.y, pool.z);
        dummy.scale.set(pool.radius * (0.85 + rng() * 0.5), 1, pool.radius * (0.6 + rng() * 0.4));
        dummy.rotation.set(0, pool.yaw, 0);
        dummy.updateMatrix();
        mesh.setMatrixAt(i, dummy.matrix);
    });
    mesh.count = pools.length;
    mesh.receiveShadow = true;
    mesh.name = 'marsh-pools';
    // the terrain brush and the forest clearings leave water alone (see forEachDecorationMesh)
    mesh.userData.boardWater = true;
    return mesh;
}
