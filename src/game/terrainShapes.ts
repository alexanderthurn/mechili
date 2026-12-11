/**
 * The generated board relief a match plays on (Match settings → Terrain).
 * 'standard' sparse low mounds · 'hills' many taller, steeper hills ·
 * 'highlands' each Stronghold on a small high plateau with one ramp up ·
 * 'wall' a hilly wall with gaps between the two sides, the rest nearly flat ·
 * 'islands' each side on its own round-cornered island, a deep channel between
 * them with one land bridge in the middle, bays in the zones' corners (boats
 * deploy there), the sea all round out to the horizon (scenery).
 * Every shape is point symmetric (neither side gets the better ground) and
 * meets the meadow at y 0 along the board's edge — except 'islands', whose
 * edge is sea floor all round ({@link ISLANDS}.bed).
 */
export type TerrainShape = 'standard' | 'hills' | 'highlands' | 'wall' | 'islands';
export const TERRAIN_SHAPES: readonly TerrainShape[] = ['standard', 'hills', 'highlands', 'wall', 'islands'];

/**
 * The 'islands' shape, world units from the board's middle (|x| across, |z| toward each side).
 * Experimental: tweak and start a new match. The standard board: zones |x| ≤ 120, 20 ≤ |z| ≤ 140,
 * board edge |x| 160, |z| 156.
 */
export const ISLANDS = {
    /**
     * the island's water line toward the middle: the channel is twice this wide. The front row
     * of base buildings (towers, research, command) stands at |z| ≈ 66 with a radius of 9: 46
     * leaves two tiles before them (a wall all round with room to walk), then the water.
     */
    front: 46,
    /**
     * its water line at the sides and at the back. The outer towers stand at |x| ≈ 79 with a
     * radius of 9: 98 leaves two tiles beside them, then the water.
     */
    side: 98,
    back: 146,
    /** how round the island's corners are (radius): the zones' corners lie in the bays this leaves */
    round: 44,
    /** half the land bridge's width (12 = six tiles wide) */
    bridgeHalf: 12,
    /** how softly the bridge meets the islands (radius of the fillet) */
    bridgeFillet: 16,
    /** the sea floor at the coast (water table −1.1; deeper than 5.1 nobody wades) */
    bed: -6,
    /** the shelf: the floor sinks this much more over this far from the coast… */
    shelfDrop: 6,
    shelfWidth: 60,
    /** …then the open sea's slope down to the deep, starting this far out */
    deepDrop: 40,
    deepFrom: 40,
    deepWidth: 420,
    /** how far the coast wobbles either way */
    wobble: 3,
};

/** the shapes whose edge is not the meadow at y 0 (the scenery's outer world goes under water) */
export function isSeaShape(shape: TerrainShape): boolean {
    // (the shape's relief is defined past the board too: the scenery's outer ground follows it)
    return shape === 'islands';
}
export const DEFAULT_TERRAIN_SHAPE: TerrainShape = 'standard';
export function terrainShapeOption(raw: unknown): TerrainShape {
    return TERRAIN_SHAPES.includes(raw as TerrainShape) ? (raw as TerrainShape) : DEFAULT_TERRAIN_SHAPE;
}
