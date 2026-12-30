import { Cache, SRGBColorSpace, Texture } from 'three';
import { loadTextureDecoded } from '../engine/bitmapTextures';

import { groundMaterialProfile } from './groundQuality';
import { assetUrl } from './assets';
import type { BiomeSoil, SoilTexture } from './biome';

/** fetched only by a match on that biome: none of these is warmed at boot */
const SOIL_URLS: Record<SoilTexture, () => string> = {
    steppe: () => assetUrl('textures/steppe-ground.webp'),
    sand: () => assetUrl('textures/sand-albedo.webp'),
    sandNormal: () => assetUrl('textures/sand-normal.webp'),
    dirt: () => assetUrl('textures/dirt-albedo-hq.webp'),
    straw: () => assetUrl('textures/steppe-straw.webp'),
    mud: () => assetUrl('textures/marsh-mud.webp'),
    moss: () => assetUrl('textures/marsh-moss.webp'),
};
const loadSoil = (name: SoilTexture) => loadWorldTexture(SOIL_URLS[name]());

/** Enable Three's URL cache so map/scenery/weather reloads are free after boot. */
Cache.enabled = true;

// Vite only rewrites `new URL('literal', import.meta.url)` — a helper hides the
// path from static analysis, so production would request /assets/textures/... and 404.
const grassAlbedoUrl = (): string => assetUrl('textures/grass-albedo.webp');
const grassNormalUrl = (): string => assetUrl('textures/grass-normal.webp');
const grassAlbedoHqUrl = (): string => assetUrl('textures/grass-albedo-hq.webp');
const grassNormalHqUrl = (): string => assetUrl('textures/grass-normal-hq.webp');
const sandAlbedoUrl = (): string => assetUrl('textures/sand-albedo.webp');
const sandNormalUrl = (): string => assetUrl('textures/sand-normal.webp');
/** Lake-shore gravel (from misc/photos/water/wsc_s.png) — outer meadow beaches. */
const shoreAlbedoUrl = (): string => assetUrl('textures/shore-albedo.webp');
const shoreNormalUrl = (): string => assetUrl('textures/shore-normal.webp');
/** Board wear / footprints (from misc/photos/grass/IMG_4881.JPG). */
const wearAlbedoUrl = (): string => assetUrl('textures/wear-albedo.webp');
const wearNormalUrl = (): string => assetUrl('textures/wear-normal.webp');
const dirtAlbedoHqUrl = (): string => assetUrl('textures/dirt-albedo-hq.webp');
const dirtNormalHqUrl = (): string => assetUrl('textures/dirt-normal-hq.webp');
const barkUrl = (): string => assetUrl('textures/bark.webp');
const foliageUrl = (): string => assetUrl('textures/foliage.webp');
const rockUrl = (): string => assetUrl('textures/rock.webp');
/** derived from rock.webp's luminance (stones up, cracks down; OpenGL +Y) */
const rockNormalUrl = (): string => assetUrl('textures/rock-normal.webp');
const moonUrl = (): string => assetUrl('textures/moon.webp');
const iceAlbedoUrl = (): string => assetUrl('textures/ice-albedo.webp');
/** ultra meadow grass: a 2×2 atlas of painted grass clumps (alpha) */
const grassClumpsUrl = (): string => assetUrl('textures/grass-clumps.webp');
/** board grass variants, generated in the lawn's style (seamless) */
const grassLushUrl = (): string => assetUrl('textures/grass-lush.webp');
const grassDryUrl = (): string => assetUrl('textures/grass-dry.webp');
const grassSparseUrl = (): string => assetUrl('textures/grass-sparse.webp');

/** Field-photo tiles (processed from misc/photos/ via process-ground-photos.py). */
const GRASS_PHOTO = [
    {
        get albedo() {
            return assetUrl('textures/grass-photo-0.webp');
        },
        get normal() {
            return assetUrl('textures/grass-photo-0-normal.webp');
        },
    },
    {
        get albedo() {
            return assetUrl('textures/grass-photo-1.webp');
        },
        get normal() {
            return assetUrl('textures/grass-photo-1-normal.webp');
        },
    },
    {
        get albedo() {
            return assetUrl('textures/grass-photo-2.webp');
        },
        get normal() {
            return assetUrl('textures/grass-photo-2-normal.webp');
        },
    },
] as const;

const DIRT_PHOTO = [
    {
        get albedo() {
            return assetUrl('textures/dirt-photo-0.webp');
        },
        get normal() {
            return assetUrl('textures/dirt-photo-0-normal.webp');
        },
    },
    {
        get albedo() {
            return assetUrl('textures/dirt-photo-1.webp');
        },
        get normal() {
            return assetUrl('textures/dirt-photo-1-normal.webp');
        },
    },
    {
        get albedo() {
            return assetUrl('textures/dirt-photo-2.webp');
        },
        get normal() {
            return assetUrl('textures/dirt-photo-2-normal.webp');
        },
    },
] as const;

const ROCK_PHOTO = [
    {
        get albedo() {
            return assetUrl('textures/rock-photo-0.webp');
        },
        get normal() {
            return assetUrl('textures/rock-photo-0-normal.webp');
        },
    },
    {
        get albedo() {
            return assetUrl('textures/rock-photo-1.webp');
        },
        get normal() {
            return assetUrl('textures/rock-photo-1-normal.webp');
        },
    },
] as const;

export {
    grassAlbedoUrl,
    grassNormalUrl,
    grassAlbedoHqUrl,
    grassNormalHqUrl,
    sandAlbedoUrl,
    sandNormalUrl,
    shoreAlbedoUrl,
    shoreNormalUrl,
    wearAlbedoUrl,
    wearNormalUrl,
    dirtAlbedoHqUrl,
    dirtNormalHqUrl,
    barkUrl,
    foliageUrl,
    rockUrl,
    moonUrl,
    iceAlbedoUrl,
    grassClumpsUrl,
};

export interface PhotoTextureSet {
    albedo: Texture;
    normal: Texture | null;
    /** Extra albedo tiles blended stochastically to break repetition. */
    variants: Texture[];
}

/** Color (sRGB) maps — normals stay linear. */
const SRGB_URLS = new Set<string>([
    grassAlbedoUrl(),
    grassAlbedoHqUrl(),
    sandAlbedoUrl(),
    shoreAlbedoUrl(),
    wearAlbedoUrl(),
    dirtAlbedoHqUrl(),
    barkUrl(),
    foliageUrl(),
    rockUrl(),
    moonUrl(),
    iceAlbedoUrl(),
    grassClumpsUrl(),
    grassLushUrl(),
    grassDryUrl(),
    grassSparseUrl(),
    ...GRASS_PHOTO.map((p) => p.albedo),
    ...DIRT_PHOTO.map((p) => p.albedo),
    ...ROCK_PHOTO.map((p) => p.albedo),
]);

/** Every world texture the single map needs — warm at boot. */
export const WORLD_TEXTURE_URLS: readonly string[] = [
    grassAlbedoUrl(),
    grassNormalUrl(),
    sandAlbedoUrl(),
    shoreAlbedoUrl(),
    wearAlbedoUrl(),
    barkUrl(),
    foliageUrl(),
    rockUrl(),
    // the mountain / board-cliff rock bumps (every tier with rock, medium up)
    rockNormalUrl(),
    moonUrl(),
    iceAlbedoUrl(),
];

/** HQ + field-photo set — only preloaded when the active tier wants it. */
export function hqGrassUrlsForBoot(): readonly string[] {
    if (!groundMaterialProfile().useHqTextures) return [];
    return [
        grassAlbedoHqUrl(),
        grassNormalHqUrl(),
        dirtAlbedoHqUrl(),
        dirtNormalHqUrl(),
        // board + meadow grass variants (loadGrassVariantTextures)
        grassLushUrl(),
        grassDryUrl(),
        grassSparseUrl(),
        // Grass photos only as sparse accents (dirt photos kept on disk, unused for now)
        ...GRASS_PHOTO.map((p) => p.albedo),
        ...ROCK_PHOTO.flatMap((p) => [p.albedo, p.normal]),
        sandNormalUrl(),
    ];
}

const textures = new Map<string, Texture>();
let preloadPromise: Promise<void> | null = null;

export type TextureProgress = (done: number, total: number, label: string) => void;

/**
 * One fetch per picture, shared by everyone asking while it is on its way: three's ImageBitmapLoader
 * (with its cache on) hands a second caller `undefined` instead of the picture, and the texture
 * then crashes the renderer at upload.
 */
const fetching = new Map<string, Promise<Texture | null>>();

function fetchBaseTexture(texUrl: string): Promise<Texture | null> {
    let pending = fetching.get(texUrl);
    if (!pending) {
        pending = loadTextureDecoded(texUrl).then(
            (texture) => {
                if (SRGB_URLS.has(texUrl)) texture.colorSpace = SRGBColorSpace;
                textures.set(texUrl, texture);
                return texture;
            },
            () => null,
        );
        fetching.set(texUrl, pending);
        void pending.then(() => fetching.delete(texUrl));
    }
    return pending;
}

/** Load a texture (warmed at boot). Returns a clone so wrap/repeat stay independent. */
export async function loadWorldTexture(texUrl: string): Promise<Texture | null> {
    const base = textures.get(texUrl) ?? (await fetchBaseTexture(texUrl));
    if (!base) return null;
    const copy = base.clone();
    issued.add(copy);
    return copy;
}

/**
 * Every copy handed out so far. The copies share their picture, and three.js keeps one GPU
 * texture per picture AND per sampling setting (wrap, filter, anisotropy, …) for as long as
 * any copy of it lives. The ground and the scenery set the anisotropy from the graphics
 * profile (4 / 8 / 16), so every preset tried left its own full set of ground textures on the
 * GPU — and no copy was ever disposed.
 */
const issued = new Set<Texture>();

/**
 * Before the ground and scenery are rebuilt (a graphics change): dispose every copy handed out,
 * so the GPU textures no longer used go. The decoded pictures stay cached here; a copy still in
 * use elsewhere is simply uploaded again on its next draw.
 */
export function releaseWorldTextures(): void {
    for (const t of issued) t.dispose();
    issued.clear();
}

/**
 * Grass base is the authored HQ lawn. Field grass photos are soft, sparse
 * accents to break tiling — not a full replacement (they're too close-up).
 */
export async function loadGrassTextures(soil?: BiomeSoil | null): Promise<PhotoTextureSet | null> {
    if (soil) {
        const [albedo, normal] = await Promise.all([loadSoil(soil.albedo), loadSoil(soil.normal)]);
        return albedo ? { albedo, normal, variants: [] } : null;
    }
    if (groundMaterialProfile().useHqTextures) {
        const [albedo, normal, grassVars] = await Promise.all([
            loadWorldTexture(grassAlbedoHqUrl()),
            loadWorldTexture(grassNormalHqUrl()),
            Promise.all(GRASS_PHOTO.map((p) => loadWorldTexture(p.albedo))),
        ]);
        if (albedo) {
            const variants = grassVars.filter((t): t is Texture => t !== null);
            return { albedo, normal, variants };
        }
    }
    const [albedo, normal] = await Promise.all([
        loadWorldTexture(grassAlbedoUrl()),
        loadWorldTexture(grassNormalUrl()),
    ]);
    if (!albedo) return null;
    return { albedo, normal, variants: [] };
}

/**
 * Wear / footprint surface:
 * - high/ultra: packed HQ dirt (original HQ wear)
 * - low/medium: sand
 */
export async function loadWearGroundTextures(): Promise<PhotoTextureSet | null> {
    if (groundMaterialProfile().useHqTextures) {
        const [albedo, normal] = await Promise.all([
            loadWorldTexture(dirtAlbedoHqUrl()),
            loadWorldTexture(dirtNormalHqUrl()),
        ]);
        if (albedo) return { albedo, normal, variants: [] };
    }
    const [albedo, normal] = await Promise.all([
        loadWorldTexture(sandAlbedoUrl()),
        loadWorldTexture(sandNormalUrl()),
    ]);
    if (!albedo) return null;
    return { albedo, normal, variants: [] };
}

export interface GrassVariantTextures {
    lush: Texture;
    dry: Texture;
    sparse: Texture;
}

/** Board grass variants (high/ultra — the HQ tiers); null when the tier skips them or one fails. */
export async function loadGrassVariantTextures(soil?: BiomeSoil | null): Promise<GrassVariantTextures | null> {
    const profile = groundMaterialProfile();
    if (!profile.useHqTextures || !profile.hexTile) return null;
    if (soil) {
        const [lush, dry, sparse] = await Promise.all([loadSoil(soil.patch), loadSoil(soil.albedo), loadSoil(soil.other)]);
        return lush && dry && sparse ? { lush, dry, sparse } : null;
    }
    const [lush, dry, sparse] = await Promise.all([
        loadWorldTexture(grassLushUrl()),
        loadWorldTexture(grassDryUrl()),
        loadWorldTexture(grassSparseUrl()),
    ]);
    return lush && dry && sparse ? { lush, dry, sparse } : null;
}

/** Mountain rock: legacy albedo + its normal as base; field photos soft-multiply as accents. */
export async function loadRockTextures(): Promise<PhotoTextureSet | null> {
    const [albedo, normal] = await Promise.all([loadWorldTexture(rockUrl()), loadWorldTexture(rockNormalUrl())]);
    if (!albedo) return null;
    if (groundMaterialProfile().useHqTextures) {
        const photos = await Promise.all(ROCK_PHOTO.map((p) => loadWorldTexture(p.albedo)));
        const variants = photos.filter((t): t is Texture => t !== null);
        return { albedo, normal, variants };
    }
    return { albedo, normal, variants: [] };
}

/** Preload every shared world texture once. Safe to call repeatedly. */
export function preloadWorldTextures(onProgress?: TextureProgress): Promise<void> {
    if (preloadPromise) return preloadPromise;
    const urls = [...WORLD_TEXTURE_URLS, ...hqGrassUrlsForBoot()];
    const total = urls.length;
    let done = 0;
    preloadPromise = (async () => {
        await Promise.all(
            urls.map(async (u) => {
                await loadWorldTexture(u);
                done += 1;
                onProgress?.(done, total, 'World textures');
            }),
        );
    })();
    return preloadPromise;
}
