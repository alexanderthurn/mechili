import { BatchedMesh, BufferAttribute, BufferGeometry, Matrix4, type Group, type Material, type Mesh, type MeshStandardMaterial, type Object3D, type Scene, type SkinnedMesh } from 'three';
import { BATCHED_LAYER } from './batchedLayer';
import { attachBuildingSnow } from './buildingSnow';
import { gateIronMaterial } from './gateBuild';
import { wallStoneMaterial, wallWoodMaterial } from './wallBuild';

/**
 * All built walls and gates (wallBuild.ts) drawn together: one batch for the stone, one for the
 * timber, one for the gates' iron, each a single draw however many walls stand (and one more for the shadows). Every piece
 * keeps its own shape (wallDrape). The walls' own meshes stay where they are — picking, joins, gate
 * doors, the collapse all work on them — but are moved to {@link BATCHED_LAYER}, which no camera
 * draws; the batches copy their place, visibility and (when laid again) shape each frame.
 * A piece whose material was swapped (a battle tint) draws itself as long as it is.
 */

const ATTRIBUTES = { position: 3, normal: 3, uv: 2, color: 3 } as const;

type Kind = 'stone' | 'wood' | 'iron';

interface Piece {
    kind: Kind;
    /** the material it is batched in place of (its own, untinted) */
    home: Material;
    slot: Slot;
    instance: number;
    matrix: Matrix4;
    shown: boolean;
    /** its geometry and that one's position version when last copied */
    geometry: BufferGeometry;
    version: number;
    frame: number;
}

interface Slot {
    geometry: number;
    size: number;
}

class Batch {
    readonly mesh: BatchedMesh;
    private readonly free: Slot[] = [];

    constructor(
        private readonly scene: Scene,
        readonly kind: Kind,
        material: MeshStandardMaterial,
    ) {
        material.vertexColors = true;
        attachBuildingSnow(material);
        this.mesh = new BatchedMesh(128, 65536, 0, material);
        this.mesh.name = `walls-${kind}`;
        this.mesh.sortObjects = false;
        // each piece is culled on its own
        this.mesh.frustumCulled = false;
        this.mesh.receiveShadow = true;
        this.mesh.castShadow = true;
        this.mesh.raycast = () => {};
        this.mesh.visible = false;
        scene.add(this.mesh);
    }

    add(shape: BufferGeometry): { slot: Slot; instance: number } {
        const count = shape.getAttribute('position').count;
        // a removed piece's room, if it fits well
        const i = this.free.findIndex((s) => s.size >= count && s.size <= count * 1.5);
        let slot: Slot;
        if (i >= 0) {
            slot = this.free.splice(i, 1)[0]!;
            this.mesh.setGeometryAt(slot.geometry, shape);
        } else {
            if (this.mesh.unusedVertexCount < count) {
                const used = this.mesh.geometry.getAttribute('position')?.count ?? 65536;
                this.mesh.setGeometrySize(Math.max(used * 2, used + count), 0);
            }
            slot = { geometry: this.mesh.addGeometry(shape, count), size: count };
        }
        if (this.mesh.instanceCount >= this.mesh.maxInstanceCount) this.mesh.setInstanceCount(this.mesh.maxInstanceCount * 2);
        return { slot, instance: this.mesh.addInstance(slot.geometry) };
    }

    remove(slot: Slot, instance: number): void {
        this.mesh.deleteInstance(instance);
        this.free.push(slot);
    }

    dispose(): void {
        this.scene.remove(this.mesh);
        (this.mesh.material as Material).dispose();
        this.mesh.dispose();
    }
}

export class WallBatches {
    private readonly members = new Set<Group>();
    private readonly pieces = new Map<Mesh, Piece>();
    private readonly batches: Record<Kind, Batch>;
    private frame = 0;

    constructor(private readonly scene: Scene) {
        this.batches = {
            stone: new Batch(scene, 'stone', wallStoneMaterial()),
            wood: new Batch(scene, 'wood', wallWoodMaterial()),
            iron: new Batch(scene, 'iron', gateIronMaterial()),
        };
    }

    /** a wall member was laid (wallDrape): draw it in the batches while it is in the scene */
    track(member: Group): void {
        this.members.add(member);
    }

    /** call once a frame, after everything moved and before drawing */
    sync(): void {
        this.frame++;
        const casts = { stone: false, wood: false, iron: false };
        const any = { stone: false, wood: false, iron: false };
        for (const member of this.members) {
            const where = standing(member, this.scene);
            if (!where.attached) {
                // gone (or carried off): its meshes draw themselves again if it comes back unlaid
                this.members.delete(member);
                continue;
            }
            // its parents, itself and all its pieces in one pass (the pieces' world matrices are copied below)
            member.updateWorldMatrix(true, true);
            visit(member, where.visible, (mesh, visible) => {
                const piece = this.pieceOf(mesh);
                if (!piece) return;
                piece.frame = this.frame;
                const batch = this.batches[piece.kind].mesh;
                const own = mesh.material !== piece.home;
                mesh.layers.set(own ? 0 : BATCHED_LAYER);
                const shown = visible && !own;
                if (shown !== piece.shown) {
                    batch.setVisibleAt(piece.instance, shown);
                    piece.shown = shown;
                }
                if (!shown) return;
                any[piece.kind] = true;
                if (mesh.castShadow) casts[piece.kind] = true;
                if (!piece.matrix.equals(mesh.matrixWorld)) {
                    piece.matrix.copy(mesh.matrixWorld);
                    batch.setMatrixAt(piece.instance, piece.matrix);
                }
                const version = versionOf(mesh.geometry);
                if (piece.geometry !== mesh.geometry || piece.version !== version) {
                    const shape = shapeOf(mesh, piece.kind);
                    if (shape.getAttribute('position').count <= piece.slot.size) batch.setGeometryAt(piece.slot.geometry, shape);
                    else this.release(mesh, piece); // (added again next frame, with more room)
                    piece.geometry = mesh.geometry;
                    piece.version = version;
                }
            });
        }
        for (const [mesh, piece] of this.pieces) if (piece.frame !== this.frame) this.release(mesh, piece);
        for (const kind of ['stone', 'wood', 'iron'] as const) {
            this.batches[kind].mesh.visible = any[kind];
            this.batches[kind].mesh.castShadow = casts[kind];
        }
    }

    dispose(): void {
        for (const [mesh] of this.pieces) mesh.layers.set(0);
        this.pieces.clear();
        this.members.clear();
        this.batches.stone.dispose();
        this.batches.wood.dispose();
        this.batches.iron.dispose();
    }

    private pieceOf(mesh: Mesh): Piece | null {
        const known = this.pieces.get(mesh);
        if (known) return known;
        const home = (mesh.userData.battleOrigMat as Material | undefined) ?? mesh.material;
        if (Array.isArray(home)) return null;
        const kind: Kind | null = home.userData.wallStone ? 'stone' : home.userData.wallWood ? 'wood' : home.userData.wallIron ? 'iron' : null;
        // a fallen wall's pieces move by bones (buildingBreakup): they draw themselves
        if ((mesh as Partial<SkinnedMesh>).isSkinnedMesh) return null;
        // (a mirrored piece would turn inside out in the batch: it draws itself)
        if (!kind || mesh.matrixWorld.determinant() < 0) return null;
        const { slot, instance } = this.batches[kind].add(shapeOf(mesh, kind));
        const piece: Piece = {
            kind,
            home,
            slot,
            instance,
            matrix: mesh.matrixWorld.clone(),
            shown: true,
            geometry: mesh.geometry,
            version: versionOf(mesh.geometry),
            frame: this.frame,
        };
        this.batches[kind].mesh.setMatrixAt(instance, piece.matrix);
        this.pieces.set(mesh, piece);
        return piece;
    }

    private release(mesh: Mesh, piece: Piece): void {
        this.batches[piece.kind].remove(piece.slot, piece.instance);
        this.pieces.delete(mesh);
        mesh.layers.set(0);
    }
}

/** whether it hangs in this scene, and is visible all the way up */
function standing(o: Object3D, scene: Scene): { attached: boolean; visible: boolean } {
    let visible = true;
    for (let p: Object3D | null = o.parent; p; p = p.parent) {
        if (p === scene) return { attached: true, visible };
        visible &&= p.visible;
    }
    return { attached: false, visible: false };
}

function visit(o: Object3D, visible: boolean, fn: (mesh: Mesh, visible: boolean) => void): void {
    const v = visible && o.visible;
    if ((o as Mesh).isMesh) fn(o as Mesh, v);
    for (const c of o.children) visit(c, v, fn);
}

function versionOf(g: BufferGeometry): number {
    return (g.getAttribute('position') as BufferAttribute).version;
}

/** the mesh's shape as the batch takes it: the same plain float attributes for every piece, no index */
function shapeOf(mesh: Mesh, kind: Kind): BufferGeometry {
    const src = mesh.geometry.index ? mesh.geometry.toNonIndexed() : mesh.geometry;
    const out = new BufferGeometry();
    const count = src.getAttribute('position').count;
    const take = (name: string, size: number, fill: number) => {
        const a = src.getAttribute(name) as BufferAttribute | undefined;
        if (a && a.array instanceof Float32Array && a.itemSize === size && (a as BufferAttribute).isBufferAttribute) {
            out.setAttribute(name, a);
            return;
        }
        const array = new Float32Array(count * size).fill(fill);
        if (a) for (let i = 0; i < count; i++) for (let c = 0; c < Math.min(size, a.itemSize); c++) array[i * size + c] = a.getComponent(i, c);
        out.setAttribute(name, new BufferAttribute(array, size));
    };
    for (const [name, size] of Object.entries(ATTRIBUTES)) take(name, size, name === 'color' ? 1 : 0);
    if (kind === 'stone') take('snowTop', 1, 0);
    out.computeBoundingBox();
    out.computeBoundingSphere();
    return out;
}

// ── module singleton (walls are laid deep inside Unit; null where nothing is drawn) ──

let batches: WallBatches | null = null;

export function setWallBatches(b: WallBatches | null): void {
    batches = b;
}

export function getWallBatches(): WallBatches | null {
    return batches;
}
