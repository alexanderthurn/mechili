/** Render-only props of the generated biomes: the steppe's boulders and the marsh's dead trunks. */
import { BufferAttribute, type BufferGeometry, Color, CylinderGeometry, IcosahedronGeometry, InstancedMesh, MeshStandardMaterial, Object3D } from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { attachVegetationSnow } from './sceneryVegetation';

export type PropKind = 'boulders' | 'snags';

/** a lumpy rock: an icosahedron with its corners pushed in and out */
function boulderGeometry(): BufferGeometry {
    const geometry = new IcosahedronGeometry(1, 1);
    const pos = geometry.attributes.position as BufferAttribute;
    for (let i = 0; i < pos.count; i++) {
        const x = pos.getX(i);
        const y = pos.getY(i);
        const z = pos.getZ(i);
        const bump = 1 + 0.28 * Math.sin(x * 7.1 + y * 3.3) * Math.cos(z * 5.7 - y * 2.1);
        pos.setXYZ(i, x * bump, y * bump * 0.65 + 0.3, z * bump);
    }
    geometry.computeVertexNormals();
    return geometry;
}

/** a bare trunk with three broken branches */
function snagGeometry(): BufferGeometry {
    const trunk = new CylinderGeometry(0.16, 0.5, 6, 6).translate(0, 3, 0);
    const branches = [
        [2.4, 0.9, 0.4],
        [3.6, -0.8, 2.5],
        [4.5, 0.7, 4.4],
    ].map(([y, lean, yaw]) =>
        new CylinderGeometry(0.05, 0.16, 2.4, 5).translate(0, 1.2, 0).rotateZ(lean!).rotateY(yaw!).translate(0, y!, 0),
    );
    return mergeGeometries([trunk, ...branches])!;
}

const PROPS: Record<PropKind, { geometry: () => BufferGeometry; color: number; size: [number, number]; flat: boolean }> = {
    boulders: { geometry: boulderGeometry, color: 0xa8825a, size: [0.6, 2.8], flat: true },
    snags: { geometry: snagGeometry, color: 0x4a4036, size: [0.6, 1.3], flat: false },
};

/** `spot` gives a place on the outer ground, or null when it found none */
export function createBiomeProps(
    kind: PropKind,
    count: number,
    rng: () => number,
    spot: () => { x: number; z: number; h: number } | null,
): InstancedMesh {
    const prop = PROPS[kind];
    const material = new MeshStandardMaterial({ color: 0xffffff, roughness: 0.95, flatShading: prop.flat });
    attachVegetationSnow(material, { strength: 0.6 });
    const mesh = new InstancedMesh(prop.geometry(), material, count);
    const dummy = new Object3D();
    const color = new Color();
    let placed = 0;
    for (let i = 0; i < count; i++) {
        const at = spot();
        if (!at) continue;
        const [small, large] = prop.size;
        dummy.position.set(at.x, at.h - 0.15, at.z);
        // mostly small ones, now and then a big one
        dummy.scale.setScalar(small + rng() * rng() * (large - small));
        dummy.rotation.set((rng() - 0.5) * 0.2, rng() * Math.PI * 2, (rng() - 0.5) * 0.2);
        dummy.updateMatrix();
        mesh.setMatrixAt(placed, dummy.matrix);
        mesh.setColorAt(placed++, color.set(prop.color).multiplyScalar(0.8 + rng() * 0.4));
    }
    mesh.count = placed;
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    return mesh;
}
