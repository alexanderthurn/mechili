/**
 * The burning ground's fire patches (high / ultra fire), baked once into a tiling texture so
 * the ground shader only samples it instead of computing cells and noise per pixel — the
 * cost no longer depends on how dense the patches are.
 *
 * One tile covers {@link FIRE_PATCH_TILE} board units, at 1024 pixels (medium and up) or 512
 * (low / off: a quarter of the memory, the finest capillaries softer):
 *   R  the veins — a lace-like network of thin glowing lines, like a leaf's veins: bright main
 *      veins, finer veins between them, and hair-thin capillaries (1 main … ~0.6 capillary, 0 off),
 *      and ember clusters: some of the small cells between the veins filled (up to ~0.7)
 *   G  a smooth, large noise (the lava swell, sampled moving)
 *   B  the patch shape — 1 at a patch's centre, falling to 0 at its rim (warped, not round)
 *   A  that patch's own random number (its timing, pulse and size beat in the shader)
 * Everything wraps seamlessly at the tile edge.
 */
import { DataTexture, LinearFilter, LinearMipmapLinearFilter, RepeatWrapping, RGBAFormat, UnsignedByteType } from 'three';

/** board units one tile covers */
export const FIRE_PATCH_TILE = 32;
/** patch cells per tile edge, per layer (the shader reads two layers, turned against each other) */
const PATCH_CELLS = 28;
/** the biggest patch's radius, board units (smaller patches down to about half of it) */
const PATCH_RADIUS = 2.2;
/** how far the patch field is warped, board units (so patches aren't round) */
const PATCH_WARP = 1.6;

function hash2(i: number, j: number, seed: number): number {
    let h = Math.imul(i, 0x27d4eb2d) ^ Math.imul(j, 0x165667b1) ^ Math.imul(seed, 0x9e3779b9);
    h = Math.imul(h ^ (h >>> 15), 0x85ebca6b);
    h = Math.imul(h ^ (h >>> 13), 0xc2b2ae35);
    return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
}

/** value noise on a lattice that repeats every px × py cells (x, y in lattice units) */
function noiseP(x: number, y: number, px: number, py: number, seed: number): number {
    const ix = Math.floor(x);
    const iy = Math.floor(y);
    let fx = x - ix;
    let fy = y - iy;
    fx = fx * fx * (3 - 2 * fx);
    fy = fy * fy * (3 - 2 * fy);
    const x0 = ((ix % px) + px) % px;
    const y0 = ((iy % py) + py) % py;
    const x1 = (x0 + 1) % px;
    const y1 = (y0 + 1) % py;
    const a = hash2(x0, y0, seed);
    const b = hash2(x1, y0, seed);
    const c = hash2(x0, y1, seed);
    const d = hash2(x1, y1, seed);
    return a + (b - a) * fx + (c - a) * fy + (a - b - c + d) * fx * fy;
}

/** periodic noise at `freq` per board unit (freq × tile must be a whole number) */
function noiseAt(x: number, y: number, fx: number, fy: number, seed: number): number {
    const px = Math.round(fx * FIRE_PATCH_TILE);
    const py = Math.round(fy * FIRE_PATCH_TILE);
    return noiseP(x * fx, y * fy, px, py, seed);
}

/**
 * Distance from (x, y) to the nearest border between random cells (board units), on a cell
 * grid of `cells` per tile edge that wraps with the tile — those borders form a network of
 * lines, a vein layer.
 */
/** the random number of the cell (x, y) lies in, from the last {@link cellBorder} call */
let cellRnd = 0;

function cellBorder(x: number, y: number, cells: number, seed: number): number {
    const size = FIRE_PATCH_TILE / cells;
    const gx = x / size;
    const gy = y / size;
    const ix = Math.floor(gx);
    const iy = Math.floor(gy);
    let f1 = 1e9;
    let f2 = 1e9;
    let r1 = 0;
    for (let dj = -1; dj <= 1; dj++) {
        for (let di = -1; di <= 1; di++) {
            const i = ix + di;
            const j = iy + dj;
            const wi = ((i % cells) + cells) % cells;
            const wj = ((j % cells) + cells) % cells;
            const dx = i + 0.1 + 0.8 * hash2(wi, wj, seed) - gx;
            const dy = j + 0.1 + 0.8 * hash2(wi, wj, seed + 1) - gy;
            const dd = dx * dx + dy * dy;
            if (dd < f1) {
                f2 = f1;
                f1 = dd;
                r1 = hash2(wi, wj, seed + 2);
            } else if (dd < f2) f2 = dd;
        }
    }
    cellRnd = r1;
    // half the gap between the two nearest points: about the distance to their border
    return ((Math.sqrt(f2) - Math.sqrt(f1)) * 0.5) * size;
}

/** a vein of `width` board units, soft over about one `texel` (board units) */
function vein(border: number, width: number, texel: number): number {
    const t = Math.min(1, Math.max(0, (border - width * 0.5) / texel));
    return 1 - t * t * (3 - 2 * t);
}

let baked: DataTexture | null = null;

/** the baked texture at `px` pixels per tile edge (1024 or 512); a bake at another size replaces it */
export function firePatchTexture(px: 1024 | 512): DataTexture {
    if (baked && baked.image.width === px) return baked;
    baked?.dispose();
    baked = null;
    const n = px;
    const texel = FIRE_PATCH_TILE / n;
    const data = new Uint8Array(n * n * 4);
    const cells = PATCH_CELLS;
    const cellSize = FIRE_PATCH_TILE / cells;
    // per cell: its patch's centre (within the cell), size and random
    const cx = new Float32Array(cells * cells);
    const cz = new Float32Array(cells * cells);
    const reach = new Float32Array(cells * cells);
    const rnd = new Float32Array(cells * cells);
    for (let j = 0; j < cells; j++) {
        for (let i = 0; i < cells; i++) {
            const k = j * cells + i;
            cx[k] = 0.1 + 0.8 * hash2(i, j, 1);
            cz[k] = 0.1 + 0.8 * hash2(i, j, 2);
            reach[k] = PATCH_RADIUS * ((0.38 + 0.4 * hash2(i, j, 3)) / 0.78);
            rnd[k] = hash2(i, j, 4);
        }
    }
    // a patch reaches at most PATCH_RADIUS from its centre, which sits at least 0.1 cell inside its cell
    const span = Math.ceil(PATCH_RADIUS / cellSize);
    for (let y = 0; y < n; y++) {
        const pz = ((y + 0.5) / n) * FIRE_PATCH_TILE;
        for (let x = 0; x < n; x++) {
            const px = ((x + 0.5) / n) * FIRE_PATCH_TILE;
            // the patch shape: nearest patch (by its own size) in the warped field
            const wx = px + (noiseAt(px, pz, 0.5, 0.5, 11) - 0.5) * PATCH_WARP;
            const wz = pz + (noiseAt(px, pz, 0.5, 0.5, 12) - 0.5) * PATCH_WARP;
            const ci = Math.floor(wx / cellSize);
            const cj = Math.floor(wz / cellSize);
            let best = 0;
            let bestRnd = 0;
            for (let dj = -span; dj <= span; dj++) {
                for (let di = -span; di <= span; di++) {
                    const i = ci + di;
                    const j = cj + dj;
                    const k = (((j % cells) + cells) % cells) * cells + (((i % cells) + cells) % cells);
                    const ddx = (i + cx[k]!) * cellSize - wx;
                    const ddz = (j + cz[k]!) * cellSize - wz;
                    const v = 1 - Math.sqrt(ddx * ddx + ddz * ddz) / reach[k]!;
                    if (v > best) {
                        best = v;
                        bestRnd = rnd[k]!;
                    }
                }
            }
            // the veins: three sizes of cell borders over a curling (warped) field — main veins
            // about 1 unit apart, finer ones about 0.4, capillaries about 0.21
            const gx = px + (noiseAt(px, pz, 1.25, 1.25, 21) - 0.5) * 0.5 + (noiseAt(px, pz, 3.75, 3.75, 23) - 0.5) * 0.12;
            const gz = pz + (noiseAt(px, pz, 1.25, 1.25, 22) - 0.5) * 0.5 + (noiseAt(px, pz, 3.75, 3.75, 24) - 0.5) * 0.12;
            const main = vein(cellBorder(gx, gz, 32, 31), 0.03, texel);
            const midBorder = cellBorder(gx + 0.37, gz + 0.11, 80, 33);
            const mid = vein(midBorder, 0.015, texel);
            // ember clusters: some of the small cells between the veins are filled with embers
            // (embers trapped in cracked ground), gathered where a coarse noise is high, a little
            // darker toward the cell's rim — mottled, cellular
            const clump = noiseAt(px, pz, 0.625, 0.625, 39);
            const filled = Math.min(1, Math.max(0, (cellRnd * (0.45 + 0.9 * clump) - 0.45) / 0.2));
            const ember = filled * Math.min(1, midBorder / 0.09) * 0.72;
            const fine = vein(cellBorder(gx + 0.71, gz + 0.53, 150, 35), 0.004, texel);
            // a little unevenness along them, so no vein glows the same all the way
            const along = 0.82 + 0.18 * noiseAt(px, pz, 2.5, 2.5, 37);
            const grain = Math.max(main, mid * 0.8, fine * 0.6, ember) * along;
            const lava = noiseAt(px, pz, 0.375, 0.375, 41);
            const o = (y * n + x) * 4;
            data[o] = Math.round(Math.min(1, Math.max(0, grain)) * 255);
            data[o + 1] = Math.round(lava * 255);
            data[o + 2] = Math.round(best * 255);
            data[o + 3] = Math.round(bestRnd * 255);
        }
    }
    const tex = new DataTexture(data, n, n, RGBAFormat, UnsignedByteType);
    tex.wrapS = RepeatWrapping;
    tex.wrapT = RepeatWrapping;
    tex.magFilter = LinearFilter;
    tex.minFilter = LinearMipmapLinearFilter;
    tex.generateMipmaps = true;
    tex.anisotropy = 4;
    tex.needsUpdate = true;
    baked = tex;
    return tex;
}

/** a placeholder until the patches are first needed (baking takes a moment) */
export function firePatchPlaceholder(): DataTexture {
    const tex = new DataTexture(new Uint8Array([0, 0, 0, 0]), 1, 1, RGBAFormat, UnsignedByteType);
    tex.needsUpdate = true;
    return tex;
}
