/**
 * The generated landscapes besides the default valley ({@link GameSettings.biome}).
 * A biome dresses the world around the board: outer relief, lakes, plants,
 * ground colour, haze. The board itself (relief, zones, rules) is the same on
 * all of them. Unset = the valley, whose look is every value neutral.
 *
 * The outer heights and the lakes are gameplay-visible (horde spawn checks), so
 * the relief helpers here use only correctly rounded arithmetic.
 */
export const BIOMES = ['snowPass', 'steppe', 'marsh'] as const;
export type Biome = (typeof BIOMES)[number];

export function biomeOption(value: unknown): Biome | undefined {
    return BIOMES.includes(value as Biome) ? (value as Biome) : undefined;
}

export type SoilTexture = 'steppe' | 'sand' | 'sandNormal' | 'dirt' | 'straw' | 'mud' | 'moss';

/** a biome's own ground, in place of the lawn's textures */
export interface BiomeSoil {
    albedo: SoilTexture;
    normal: SoilTexture;
    /** the two patch textures mixed into it on high and ultra */
    patch: SoilTexture;
    other: SoilTexture;
    /** multiplied onto it (linear RGB) */
    tint: readonly [number, number, number];
    /** its mean colour, for the untextured ground of 'low' */
    bare: number;
}

export interface BiomeLook {
    soil: BiomeSoil | null;
    /** multiplied onto the grass blades */
    bladeTint: readonly [number, number, number];
    /** shallow pools painted on the board itself (render-only) */
    boardPools: boolean;
    /** render-only props on the outer ground */
    props: { kind: 'boulders' | 'snags'; count: number } | null;
    /** the least snow cover / straw dryness the ground has, whatever the season (0..1) */
    snowFloor: number;
    dryFloor: number;
    /** multiplied onto the ground (linear RGB, may exceed 1), and onto the rock of the range */
    groundTint: readonly [number, number, number];
    rockTint: number;
    /** outer relief: range and foothill heights, flat-topped mesas, a pass between two walls, the one great peak and the alms */
    relief: { mountain: number; rolling: number; terrace: number; pass: boolean; peaks: boolean };
    lakes: 'valley' | 'none' | 'ponds';
    /** how sandy the lake shores are */
    shore: number;
    /** multipliers on the valley's plant counts */
    plants: { oak: number; pine: number; bush: number; reeds: number; grass: number; stones: number; flowers: number; patches: number };
    /** distance fog and light, against the weather's own */
    haze: { near: number; far: number; tint: readonly [number, number, number]; light?: number };
}

const VALLEY: BiomeLook = {
    soil: null,
    bladeTint: [1, 1, 1],
    boardPools: false,
    props: null,
    snowFloor: 0,
    dryFloor: 0,
    groundTint: [1, 1, 1],
    rockTint: 0xffffff,
    relief: { mountain: 1, rolling: 1, terrace: 0, pass: false, peaks: true },
    lakes: 'valley',
    shore: 1,
    plants: { oak: 1, pine: 1, bush: 1, reeds: 1, grass: 1, stones: 1, flowers: 1, patches: 1 },
    haze: { near: 1, far: 1, tint: [1, 1, 1] },
};

const LOOKS: Record<Biome, BiomeLook> = {
    snowPass: {
        soil: null,
        bladeTint: [0.8, 0.86, 0.95],
        boardPools: false,
        props: null,
        snowFloor: 0.84,
        dryFloor: 0,
        groundTint: [0.8, 0.86, 0.95],
        rockTint: 0xaab4c4,
        relief: { mountain: 1.12, rolling: 1, terrace: 0, pass: true, peaks: true },
        lakes: 'none',
        shore: 1,
        plants: { oak: 0, pine: 1.3, bush: 0.25, reeds: 0, grass: 0.5, stones: 1.5, flowers: 0, patches: 0.3 },
        // (snow everywhere: less light, or it dazzles)
        haze: { near: 0.95, far: 0.9, tint: [1, 1, 1], light: 0.76 },
    },
    steppe: {
        soil: { albedo: 'steppe', normal: 'sandNormal', patch: 'straw', other: 'sand', tint: [0.62, 0.66, 0.61], bare: 0xa58a56 },
        bladeTint: [1.6, 1.18, 0.57],
        boardPools: false,
        props: { kind: 'boulders', count: 260 },
        snowFloor: 0,
        dryFloor: 1,
        groundTint: [1.05, 0.78, 0.4],
        rockTint: 0xe0a070,
        relief: { mountain: 0.34, rolling: 0.55, terrace: 26, pass: false, peaks: false },
        lakes: 'none',
        shore: 1,
        plants: { oak: 0.02, pine: 0, bush: 0.45, reeds: 0, grass: 0.24, stones: 3, flowers: 0, patches: 2.6 },
        haze: { near: 1.1, far: 1.15, tint: [1, 0.94, 0.84] },
    },
    marsh: {
        soil: { albedo: 'mud', normal: 'sandNormal', patch: 'moss', other: 'moss', tint: [1.05, 1.15, 1.12], bare: 0x4c5238 },
        bladeTint: [0.6, 0.85, 0.65],
        boardPools: true,
        props: { kind: 'snags', count: 90 },
        snowFloor: 0,
        dryFloor: 0,
        groundTint: [0.34, 0.52, 0.46],
        rockTint: 0x9aa890,
        relief: { mountain: 0.1, rolling: 0.1, terrace: 0, pass: false, peaks: false },
        lakes: 'ponds',
        shore: 0.12,
        plants: { oak: 0.02, pine: 0.02, bush: 0.3, reeds: 2.2, grass: 0.3, stones: 0.4, flowers: 0, patches: 0.15 },
        haze: { near: 0.6, far: 0.46, tint: [0.68, 0.86, 1] },
    },
};

export function biomeLook(biome: Biome | undefined): BiomeLook {
    return biome ? LOOKS[biome] : VALLEY;
}

/** what the board's own ground takes from the biome */
export function biomeGround(biome: Biome | undefined): { tint: BiomeLook['groundTint']; soil: BiomeSoil | null; pools: boolean } {
    const look = biomeLook(biome);
    return { tint: look.groundTint, soil: look.soil, pools: look.boardPools };
}

/**
 * The distance past the board the outer profile is read at: in a pass the walls
 * rise sooner on the two long sides and much later beyond both ends.
 */
export function biomeDistance(look: BiomeLook, d: number, ox: number, oz: number): number {
    if (!look.relief.pass) return d;
    const side = (ox * ox) / (ox * ox + oz * oz || 1);
    return d * (0.42 + 1.4 * side);
}

/** the range's height under this biome: scaled, and cut into flat-topped steps for mesas */
export function biomeMountain(look: BiomeLook, height: number): number {
    const { mountain, terrace } = look.relief;
    const scaled = height * mountain;
    if (terrace <= 0) return scaled;
    const steps = scaled / terrace;
    const floor = Math.floor(steps);
    const wall = Math.min(1, Math.max(0, (steps - floor - 0.72) / 0.28));
    return (floor + wall * wall * (3 - 2 * wall)) * terrace;
}

/** many shallow pools round the board: the radii, before the outer scale */
export function pondRadii(rng: () => number): number[] {
    return Array.from({ length: 16 }, () => 24 + rng() * 38);
}
