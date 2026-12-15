/**
 * The fire patches' shader, shared by the burning ground (map.ts) and burning buildings
 * (buildingHazard.ts). A leaf module: imports only the baked texture.
 */
import type { Texture } from 'three';
import { FIRE_PATCH_TILE, firePatchPlaceholder } from './firePatchTexture';

/** 1 = ultra fire: the patches glow up from under a crust (depth) and cool into thinning cracks */
export const firePatchUltraUniform = { value: 0 };
/** the baked fire patch texture (firePatchTexture.ts); a placeholder until patches are on */
export const firePatchTexUniform: { value: Texture } = { value: firePatchPlaceholder() };

/**
 * Helpers for {@link firePatchesGlsl} (outside main): the baked patch texture
 * (firePatchTexture.ts — R grain, G lava swell, B patch shape, A the patch's random) and one
 * layer's read of it: how strongly its patch burns here right now, and its grain.
 */
export const FIRE_PATCH_TEX_GLSL =
    'uniform sampler2D uFirePatchTex;\n' +
    'void firePatchLayer( vec4 t, float heat, float time, inout float patchV, inout float grain, inout float core ) {\n' +
    '\tfloat pr1 = t.a;\n' +
    '\tfloat pr2 = fract( pr1 * 7.13 + 0.31 );\n' +
    '\tfloat pr3 = fract( pr1 * 13.7 + 0.57 );\n' +
    // its own slow timeline, like a coal on a barbecue: glows up over a few seconds, smoulders,
    // sinks down to a faint glow and stays low a while before it comes up again
    '\tfloat pph = fract( time / ( 7.0 + 6.0 * pr3 ) + pr1 * 7.0 );\n' +
    '\tfloat plife = smoothstep( 0.0, 0.3, pph ) * ( 1.0 - smoothstep( 0.45, 0.85, pph ) );\n' +
    // how far out from its centre it burns now (1 = its full size), smaller as it dies down
    '\tfloat r = min( 1.0, ( 0.55 + 0.45 * plife ) * ( 0.65 + 0.5 * heat ) );\n' +
    // and on top of that it pulses like lava, each patch at its own beat
    '\tfloat ppulse = 0.6 + 0.4 * sin( time * ( 0.35 + 0.28 * pr2 ) + pr1 * 31.0 );\n' +
    '\tfloat pv = ( 1.0 - smoothstep( r * 0.25, r, 1.0 - t.b ) ) * ( 0.25 + 0.75 * plife ) * ppulse;\n' +
    '\tif ( pv > patchV ) {\n' +
    '\t\tpatchV = pv;\n' +
    '\t\tgrain = t.r;\n' +
    // how near its centre: hot there, crimson toward its rim
    '\t\tcore = smoothstep( 1.0 - r, 1.0 - r * 0.3, t.b );\n' +
    '\t}\n' +
    '}\n';

/**
 * Burning ground (every ground tier and fire level): no sheet under the fire — the ground
 * stays as it is, and the fire is many small flat patches lying on it, each flaring up and
 * dying down on its own timeline (some burn while others are out), made of a glowing vein
 * network and ember cells, crimson at a patch's rim to orange in its hot centre. Expects the
 * fire locals (gw, fireB, fireHeat, orangeM, firePatchEmit) in scope.
 * `at`: the surface's place in the pattern (vec2, board units); `time`: the clock; `world`: the world position.
 */
export function firePatchesGlsl(at: string, time: string, world: string): string {
    return (
    '\t{\n' +
    '\t\torangeM = 0.0;\n' +
    '\t\tfloat patchArea = smoothstep( 0.1, 0.36, gw ) * ( 1.0 - fireB * 0.85 );\n' +
    '\t\tif ( patchArea > 0.001 ) {\n' +
    // two layers of the baked patches, turned and scaled against each other: twice the
    // patches, and the tile's repeat doesn't show
    `\t\t\tvec4 ft1 = texture2D( uFirePatchTex, ${at} * ${(1 / FIRE_PATCH_TILE).toFixed(6)} );\n` +
    `\t\t\tvec4 ft2 = texture2D( uFirePatchTex, mat2( 0.825, -0.565, 0.565, 0.825 ) * ${at} * ${(1 / (FIRE_PATCH_TILE * 0.885)).toFixed(6)} + vec2( 0.37, 0.71 ) );\n` +
    '\t\t\tfloat patchV = 0.0;\n' +
    '\t\t\tfloat detail = 0.0;\n' +
    '\t\t\tfloat core = 0.0;\n' +
    `\t\t\tfirePatchLayer( ft1, fireHeat, ${time}, patchV, detail, core );\n` +
    `\t\t\tfirePatchLayer( ft2, fireHeat, ${time} + 37.0, patchV, detail, core );\n` +
    // Grain, not lines: a patch is a clump of many tiny glowing specks and short streaks (the
    // texture's R). The patch sets how much of the grain glows: in its middle the clusters are
    // full of specks, toward its rim only single specks are left.
    '\t\t\tfloat density = smoothstep( 0.0, 1.0, patchV ) * patchArea;\n' +
    '\t\t\tfloat cut = 0.86 - 0.5 * density;\n' +
    // ultra: dying down, the glow draws back into fewer, thinner cracks in a cooling crust
    '\t\t\tcut += uFirePatchUltra * ( 1.0 - fireHeat ) * 0.16;\n' +
    '\t\t\tfloat inPatch = smoothstep( cut, cut + 0.07, detail ) * ( 0.4 + 0.6 * density );\n' +
    // the hottest specks: where the grain peaks high above the cut
    '\t\t\tfloat hotSpeck = smoothstep( cut + 0.1, cut + 0.2, detail );\n' +
    // lava flow: the brightness swells and sinks slowly through the patch
    `\t\t\tfloat lava = 0.7 + 0.3 * texture2D( uFirePatchTex, ${at} * 0.0244 + vec2( ${time} * 0.011, -${time} * 0.008 ) ).g;\n` +
    // scattered embers glowing between the patches, blinking
    `\t\t\tfloat emberDot = smoothstep( 0.8, 0.9, texture2D( uFirePatchTex, ${at} * 0.083 + floor( ${time} * 0.8 ) * vec2( 0.37, 0.61 ) ).r ) * 0.5 * patchArea;\n` +
    '\t\t\tfloat burnV = clamp( inPatch * lava + emberDot, 0.0, 1.0 );\n' +
    // colour: a very dark red-orange is the fire's base tone; the veins run from deep crimson
    // at a patch's rim to glowing red in its hot centre, red-orange only on the very hottest.
    // Little green on purpose: the bloom boost and tone mapping push it toward yellow. The whole fire breathes a
    // little hotter and cooler together.
    `\t\t\tfloat patchHue = 0.5 + 0.5 * sin( ${time} * 1.6 );\n` +
    '\t\t\tfloat heatC = clamp( core * 0.7 + hotSpeck * 0.3 + ( patchHue - 0.5 ) * 0.3, 0.0, 1.0 );\n' +
    '\t\t\tvec3 patchCol = mix( vec3( 0.36, 0.012, 0.0 ), vec3( 0.92, 0.055, 0.0 ), smoothstep( 0.0, 0.55, heatC ) );\n' +
    '\t\t\tpatchCol = mix( patchCol, vec3( 1.0, 0.11, 0.002 ), smoothstep( 0.55, 0.95, heatC ) );\n' +
    '\t\t\tpatchCol = mix( patchCol, vec3( 1.0, 0.19, 0.01 ), smoothstep( 0.92, 1.0, heatC ) * hotSpeck );\n' +
    // the ground all through the fire is singed: darker and greyer, in soft uneven stretches
    // (no fresh green lawn between the veins), darkest inside a burning patch, easing off where
    // the fire dies down. Not tinted brown: that read as dry clay.
    '\t\t\tfloat singe = patchArea * ( 0.29 + 0.21 * smoothstep( 0.3, 0.7, ft1.g ) ) * ( 0.55 + 0.45 * smoothstep( 0.0, 0.4, fireHeat ) );\n' +
    '\t\t\tsinge = clamp( singe + density * 0.2, 0.0, 0.9 );\n' +
    '\t\t\tdiffuseColor.rgb = mix( diffuseColor.rgb, vec3( dot( diffuseColor.rgb, vec3( 0.299, 0.587, 0.114 ) ) ), singe * 0.7 ) * ( 1.0 - singe );\n' +
    // and between the veins it glows a very dark red-orange of its own
    '\t\t\tdiffuseColor.rgb = mix( diffuseColor.rgb, vec3( 0.06, 0.01, 0.0 ), smoothstep( 0.0, 0.5, burnV ) * 0.9 );\n' +
    // the hottest veins of a hot centre glow well past the bloom threshold (~0.9), so they shine
    // out on screen; the rest stays below it, so the fire doesn't bloom into a sheet
    '\t\t\tfloat bloomBoost = 1.0 + 1.4 * smoothstep( 0.5, 0.95, heatC ) * hotSpeck;\n' +
    // overall the fire glows at 80% of that, so it never goes too bright (the hottest veins still reach bloom)
    '\t\t\tfirePatchEmit = ( patchCol * burnV * 1.2 * bloomBoost + vec3( 0.26, 0.012, 0.0 ) * density * lava * ( 0.4 + 0.6 * core ) * 0.55 ) * 0.8;\n' +
    // ultra: depth — a soft deeper glow under the crust, read a little along the view ray, so
    // the embers seem to lie down in the cracks (it shifts against the veins as the camera moves)
    '\t\t\tif ( uFirePatchUltra > 0.5 ) {\n' +
    `\t\t\t\tvec3 fireVd = normalize( cameraPosition - ${world} );\n` +
    '\t\t\t\tvec2 firePar = -fireVd.xz / max( fireVd.y, 0.35 ) * 0.4;\n' +
    `\t\t\t\tfloat fireDeep = texture2D( uFirePatchTex, ( ${at} + firePar ) * ${(1 / FIRE_PATCH_TILE).toFixed(6)}, 2.5 ).r;\n` +
    '\t\t\t\tfloat fireUnder = smoothstep( 0.35, 0.75, fireDeep ) * density * ( 1.0 - burnV ) * ( 0.4 + 0.6 * fireHeat );\n' +
    '\t\t\t\tfirePatchEmit += vec3( 0.42, 0.022, 0.0 ) * fireUnder * lava * 0.5;\n' +
    '\t\t\t}\n' +
    '\t\t\torangeM = burnV;\n' +
    '\t\t}\n' +
    '\t}\n'
    );
}
