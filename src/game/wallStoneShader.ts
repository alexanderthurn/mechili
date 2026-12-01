/**
 * The built walls' stone (wallBuild.ts): so the texture doesn't visibly repeat, each course of
 * stones (the texture's rows) reads it from its own place along it — the courses stay whole,
 * only which stones they show changes. One hash and the usual texture reads per pixel; the
 * weathering is baked into the vertex colours instead (wallBuild: stoneWeather). Done per pixel
 * (not cut into the geometry) because on a taller wall the courses slide over the geometry.
 */
import { ShaderChunk, type MeshStandardMaterial } from 'three';

/** where the texture's courses (rows of stones) begin, as fractions of its height from the
 *  bottom (v, the image flipped on load) — textures/wall/stone-albedo.webp */
export const COURSES = [0, 0.157, 0.48, 0.729] as const;

const attached = new WeakSet<MeshStandardMaterial>();

export function attachWallStone(material: MeshStandardMaterial): void {
    if (attached.has(material)) return;
    attached.add(material);
    material.userData.wallStone = true;
    const prevCompile = material.onBeforeCompile;
    const prevKey = material.customProgramCacheKey;
    material.onBeforeCompile = (shader, renderer) => {
        prevCompile?.call(material, shader, renderer);
        const course = `(fv < ${COURSES[1]} ? 0.0 : fv < ${COURSES[2]} ? 1.0 : fv < ${COURSES[3]} ? 2.0 : 3.0)`;
        shader.fragmentShader = shader.fragmentShader
            .replace(
                '#include <common>',
                `#include <common>
// this course's own place along the texture, and the texture's slopes before it (so the jump
// between two courses doesn't pick a blurry mip level)
vec2 wallUv;
vec2 wallDx;
vec2 wallDy;
void wallTiles(vec2 uv) {
  float fv = fract(uv.y);
  float band = floor(uv.y) * 4.0 + ${course};
  wallUv = uv + vec2(fract(sin(band * 12.9898 + 4.1) * 43758.5453), 0.0);
  wallDx = dFdx(uv);
  wallDy = dFdy(uv);
}`,
            )
            .replace(
                '#include <map_fragment>',
                `#ifdef USE_MAP
  wallTiles(vMapUv);
  diffuseColor *= textureGrad(map, wallUv, wallDx, wallDy);
#endif`,
            )
            .replace(
                '#include <normal_fragment_maps>',
                ShaderChunk.normal_fragment_maps.split('texture2D( normalMap, vNormalMapUv )').join('textureGrad( normalMap, wallUv, wallDx, wallDy )'),
            );
    };
    material.customProgramCacheKey = function () {
        return (prevKey ? prevKey.call(this) : '') + '|wall-stone-v2';
    };
    material.needsUpdate = true;
}
