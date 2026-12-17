/**
 * What colour a building's rubble is: read once from its own model, so the small stones, splinters
 * and dust that fly off it look like it. Render-only (Math.random is fine).
 */
import { Color, Mesh, MeshStandardMaterial, SkinnedMesh, type BufferGeometry, type Object3D, type Texture } from 'three';
import { THIN_MODELS } from './buildingDamage';

export interface BuildingColors {
    /** bits of it, as many of each colour as there is of it; `wood`: they fly as splinters */
    bits: { color: Color; wood: boolean }[];
    /** its dust, light and dark (hex) */
    dust: number;
    dustDark: number;
}

export interface RubbleSource extends BuildingColors {
    /** it fell apart in pieces of its own: the small stones are only the crumbs between them */
    inPieces: boolean;
}

/** how many places on a model are looked at */
const LOOKS = 320;
/** the darkest and brightest of them don't count (joints, the inside of a window; a glint) */
const DARKEST = 0.15;
const BRIGHTEST = 0.05;
/** dust is paler than the stone */
const DUST_PALE = 0.28;
const N = 256;

/** a texture's texels, small and linear; null while it loads, or if it can't be read */
export function texelsOf(map: Texture): Uint8ClampedArray | null {
    const image = map.image as (CanvasImageSource & { width: number }) | undefined;
    if (!image?.width) return null;
    const canvas = document.createElement('canvas');
    canvas.width = canvas.height = N;
    const ctx = canvas.getContext('2d', { willReadFrequently: true });
    if (!ctx) return null;
    ctx.drawImage(image, 0, 0, N, N);
    return ctx.getImageData(0, 0, N, N).data;
}

/** where the texel at (u, v) starts in {@link texelsOf} */
export function texelAt(u: number, v: number): number {
    return (Math.min(N - 1, Math.floor((v - Math.floor(v)) * N)) * N + Math.min(N - 1, Math.floor((u - Math.floor(u)) * N))) * 4;
}

/** whether a picture's colour (0…255 each) is wood: brown rather than grey (stone) or green (moss), as buildingDamage's shader tells it */
export function isWoodTexel(r: number, g: number, b: number): boolean {
    const lin = (c: number) => (c / 255) ** 2.2;
    return lin(r) - lin(b) > 0.5 * lin(r) && lin(g) < 0.85 * lin(r);
}

/** `looks` places spread evenly over a mesh, each its colour (linear, unlit); null: not loaded yet */
function look(geometry: BufferGeometry, material: MeshStandardMaterial, looks: number): Color[] | null {
    const pos = geometry.getAttribute('position');
    const uv = geometry.getAttribute('uv');
    const tone = material.vertexColors ? geometry.getAttribute('color') : undefined;
    let texels: Uint8ClampedArray | null = null;
    if (material.map && uv) {
        texels = texelsOf(material.map);
        if (!texels) return null;
    }
    const index = geometry.index;
    const corner = (i: number) => (index ? index.getX(i) : i);
    const tris = Math.floor((index ? index.count : pos.count) / 3);
    // by area: the running sum, then evenly spaced along it
    const sum = new Float32Array(tris);
    let area = 0;
    for (let t = 0; t < tris; t++) {
        const a = corner(t * 3), b = corner(t * 3 + 1), c = corner(t * 3 + 2);
        const ux = pos.getX(b) - pos.getX(a), uy = pos.getY(b) - pos.getY(a), uz = pos.getZ(b) - pos.getZ(a);
        const vx = pos.getX(c) - pos.getX(a), vy = pos.getY(c) - pos.getY(a), vz = pos.getZ(c) - pos.getZ(a);
        area += Math.hypot(uy * vz - uz * vy, uz * vx - ux * vz, ux * vy - uy * vx);
        sum[t] = area;
    }
    const out: Color[] = [];
    let t = 0;
    for (let i = 0; i < looks && tris > 0; i++) {
        while (t < tris - 1 && sum[t]! < ((i + 0.5) / looks) * area) t++;
        const p = Math.random();
        const q = Math.random() * (1 - p);
        const a = corner(t * 3), b = corner(t * 3 + 1), c = corner(t * 3 + 2);
        const at = (f: (i: number) => number) => f(a) * p + f(b) * q + f(c) * (1 - p - q);
        const color = new Color(1, 1, 1);
        if (texels) {
            const u = at((k) => uv!.getX(k));
            const v = at((k) => uv!.getY(k));
            const j = texelAt(u, material.map!.flipY ? 1 - v : v);
            color.setRGB(texels[j]! / 255, texels[j + 1]! / 255, texels[j + 2]! / 255, 'srgb');
        }
        color.multiply(material.color);
        if (tone) color.multiply(new Color(at((k) => tone.getX(k)), at((k) => tone.getY(k)), at((k) => tone.getZ(k))));
        out.push(color);
    }
    return out;
}

const light = (c: Color) => c.r * 0.3 + c.g * 0.6 + c.b * 0.1;
/** clearly brown or red: timber and shingles (warm stone isn't) */
const isWood = (c: Color) => c.r - c.b > 0.6 * c.r && c.g < 0.65 * c.r;

function meanOf(colors: readonly Color[]): Color {
    const sum = new Color(0, 0, 0);
    for (const c of colors) sum.add(c);
    return sum.multiplyScalar(1 / Math.max(1, colors.length));
}

/** The one colour a mesh has on average (linear); null: its picture isn't there yet. */
export function meanColorOf(geometry: BufferGeometry, material: MeshStandardMaterial): Color | null {
    const seen = look(geometry, material, LOOKS);
    return seen && seen.length > 0 ? meanOf(seen) : null;
}

const known = new Map<string, BuildingColors>();

/** The colours of a building drawn with model `modelId`, read off its meshes under `root`; null while its pictures load. */
export function buildingColorsOf(modelId: string, root: Object3D): BuildingColors | null {
    const before = known.get(modelId);
    if (before) return before;
    const meshes: { mesh: Mesh; material: MeshStandardMaterial }[] = [];
    root.traverse((o) => {
        if (!(o instanceof Mesh) || o instanceof SkinnedMesh) return;
        const m = (o.userData.battleOrigMat ?? o.material) as unknown;
        // (not its ward domes, plates and bars)
        if (m instanceof MeshStandardMaterial && (m.userData.wantsBuildingSnow || m.userData.wallStone || m.userData.wallWood)) meshes.push({ mesh: o, material: m });
    });
    if (meshes.length === 0) return null;
    const seen: { color: Color; wood: boolean }[] = [];
    for (const { mesh, material } of meshes) {
        const colors = look(mesh.geometry as BufferGeometry, material, Math.ceil(LOOKS / meshes.length));
        if (!colors) return null;
        const wood = !!material.userData.wallWood || THIN_MODELS.has(modelId);
        for (const color of colors) seen.push({ color, wood: wood || (!material.userData.wallStone && isWood(color)) });
    }
    seen.sort((a, b) => light(a.color) - light(b.color));
    const bits = seen.slice(Math.floor(seen.length * DARKEST), Math.ceil(seen.length * (1 - BRIGHTEST)));
    if (bits.length === 0) return null;
    const stone = bits.filter((b) => !b.wood);
    const mean = meanOf((stone.length > bits.length * 0.3 ? stone : bits).map((b) => b.color));
    const colors: BuildingColors = {
        bits,
        dust: mean.clone().lerp(new Color(1, 1, 1), DUST_PALE).getHex(),
        dustDark: mean.clone().lerp(new Color(1, 1, 1), DUST_PALE * 0.3).getHex(),
    };
    known.set(modelId, colors);
    return colors;
}

let sourceAt: ((x: number, z: number) => RubbleSource | null) | null = null;
/** who knows which building stands where (the game) */
export function setRubbleSource(fn: typeof sourceAt): void {
    sourceAt = fn;
    // (another match may bring other models under the same names)
    known.clear();
}

/** the building at (x, z), or the nearest one to it */
export function rubbleSourceAt(x: number, z: number): RubbleSource | null {
    return sourceAt?.(x, z) ?? null;
}
