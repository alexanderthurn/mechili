/**
 * The marsh's puddles on the board: drawn by the ground shader, so they lie on
 * whatever relief (or crater) is there. Render-only — no effect on the game.
 * Everything sits behind `BIOME_POOLS`; other ground compiles without it.
 */
export const BOARD_POOL_FNS_GLSL = `
#ifdef BIOME_POOLS
float poolHash( vec2 p ) { return fract( sin( dot( p, vec2( 127.1, 311.7 ) ) ) * 43758.5453 ); }
float poolNoise( vec2 p ) {
    vec2 i = floor( p );
    vec2 f = fract( p );
    f = f * f * ( 3.0 - 2.0 * f );
    return mix( mix( poolHash( i ), poolHash( i + vec2( 1.0, 0.0 ) ), f.x ), mix( poolHash( i + vec2( 0.0, 1.0 ) ), poolHash( i + vec2( 1.0 ) ), f.x ), f.y );
}
#endif
`;

/** right after the ground's colour is read, so wear, snow, fire and oil still lie on top */
export const BOARD_POOL_GLSL = `
#ifdef BIOME_POOLS
    float poolField = poolNoise( vBoardXZ / 13.0 ) * 0.62 + poolNoise( vBoardXZ / 4.5 + 7.3 ) * 0.38;
    float poolWet = smoothstep( 0.66, 0.69, poolField );
    diffuseColor.rgb *= 1.0 - 0.45 * smoothstep( 0.55, 0.68, poolField );
    diffuseColor.rgb = mix( diffuseColor.rgb, vec3( 0.012, 0.026, 0.028 ), poolWet * 0.92 );
#endif
`;

/** still water: smooth, flat, and showing the sky's rim at a grazing view (not under snow) */
export function withBoardPoolSurface(fragment: string): string {
    return fragment
        .replace('#include <roughnessmap_fragment>', '#include <roughnessmap_fragment>\n#ifdef BIOME_POOLS\n\troughnessFactor = mix( roughnessFactor, 0.3, poolWet );\n#endif')
        .replace('#include <normal_fragment_maps>', '#include <normal_fragment_maps>\n#ifdef BIOME_POOLS\n\tnormal = normalize( mix( normal, nonPerturbedNormal, poolWet ) );\n#endif')
        .replace(
            '#include <opaque_fragment>',
            `#if defined( BIOME_POOLS ) && defined( USE_FOG )
    float poolGraze = 1.0 - abs( dot( normal, normalize( vViewPosition ) ) );
    outgoingLight = mix( outgoingLight, fogColor * vec3( 0.4, 0.62, 0.8 ), poolWet * ( 0.06 + 0.4 * poolGraze * poolGraze * poolGraze ) * ( 1.0 - uSnowCover ) );
#endif
#include <opaque_fragment>`,
        );
}
