/**
 * The built walls' stone (wallBuild.ts): so the texture doesn't visibly repeat, each course of
 * stones (the texture's rows) reads it from its own place along it — the courses stay whole,
 * only which stones they show changes — and each stone takes its own shade (which stone is
 * where: stone-ids.webp, see misc/make-wall-stone.py). Two hashes and one read more than usual per pixel; the
 * weathering is baked into the vertex colours instead (wallBuild: stoneWeather). Done per pixel
 * (not cut into the geometry) because on a taller wall the courses slide over the geometry.
 */
import { NearestFilter, RepeatWrapping, ShaderChunk, TextureLoader, type MeshStandardMaterial, type Texture } from 'three';
import { assetUrl } from './assets';

/** where the texture's courses (rows of stones) begin, as fractions of its height from the
 *  bottom (v, the image flipped on load) — textures/wall/stone-albedo.webp */
export const COURSES = [0, 0.157, 0.48, 0.729] as const;

/** how much a stone's shade differs from the texture's: lighter / darker, and warmer / greener (± ×) */
export const STONE_SHADE = { light: 0.2, warm: 0.03, green: 0.015 } as const;

/** how far the courses wave up and down (long and short waves) and the stones shift sideways, × the texture's size */
export const STONE_WAVE = { long: 0.01, short: 0.006, across: 0.01 } as const;

let idTexture: Texture | null = null;

/** which stone is where (its number × 8, 0 = joint): read as it is, never blended */
function stoneIds(): Texture {
    if (!idTexture) {
        idTexture = new TextureLoader().load(assetUrl('textures/wall/stone-ids.webp'));
        idTexture.wrapS = RepeatWrapping;
        idTexture.wrapT = RepeatWrapping;
        idTexture.magFilter = NearestFilter;
        idTexture.minFilter = NearestFilter;
        idTexture.generateMipmaps = false;
    }
    return idTexture;
}

const attached = new WeakSet<MeshStandardMaterial>();

export function attachWallStone(material: MeshStandardMaterial): void {
    if (attached.has(material)) return;
    attached.add(material);
    material.userData.wallStone = true;
    const prevCompile = material.onBeforeCompile;
    const prevKey = material.customProgramCacheKey;
    material.onBeforeCompile = (shader, renderer) => {
        prevCompile?.call(material, shader, renderer);
        shader.uniforms.wallIds = { value: stoneIds() };
        const course = `(fv < ${COURSES[1]} ? 0.0 : fv < ${COURSES[2]} ? 1.0 : fv < ${COURSES[3]} ? 2.0 : 3.0)`;
        shader.fragmentShader = shader.fragmentShader
            .replace(
                '#include <common>',
                `#include <common>
// this course's own place along the texture, and the texture's slopes before it (so the jump
// between two courses doesn't pick a blurry mip level)
uniform sampler2D wallIds;
vec2 wallUv;
vec2 wallDx;
vec2 wallDy;
void wallTiles(vec2 uv) {
  // no course runs ruler-straight: long waves (other ones from row to row), short ones, and the stones a little wider or narrower
  uv += vec2(
    ${STONE_WAVE.across.toFixed(4)} * sin(uv.y * 9.0 + uv.x * 3.1),
    ${STONE_WAVE.long.toFixed(4)} * (sin(uv.x * 4.3 + uv.y * 5.5) + sin(uv.x * 2.7 - uv.y * 6.9 + 1.3)) + ${STONE_WAVE.short.toFixed(4)} * sin(uv.x * 15.7 + uv.y * 5.0));
  float fv = fract(uv.y);
  float band = floor(uv.y) * 4.0 + ${course};
  wallUv = uv + vec2(fract(sin(band * 12.9898 + 4.1) * 43758.5453), 0.0);
  wallDx = dFdx(uv);
  wallDy = dFdy(uv);
}
// this stone's own shade: another one each time the texture repeats; fades out far away, where
// the unblended read would flicker
vec3 wallShade() {
  float id = floor(textureLod(wallIds, wallUv, 0.0).r * 255.0 / 8.0 + 0.5);
  vec3 seed = vec3(id, floor(wallUv.x), floor(wallUv.y));
  vec3 h = fract(sin(vec3(dot(seed, vec3(12.99, 78.23, 37.72)), dot(seed, vec3(39.35, 11.14, 83.16)), dot(seed, vec3(73.16, 52.24, 9.15)))) * 43758.5453) * 2.0 - 1.0;
  float far = smoothstep(0.02, 0.08, max(length(wallDx), length(wallDy)));
  float on = id < 0.5 ? 0.0 : 1.0 - far;
  return 1.0 + on * (h.x * ${STONE_SHADE.light.toFixed(3)} + h.y * ${STONE_SHADE.warm.toFixed(3)} * vec3(1.0, 0.1, -1.0) + h.z * ${STONE_SHADE.green.toFixed(3)} * vec3(-0.6, 1.0, -0.6));
}`,
            )
            .replace(
                '#include <map_fragment>',
                `#ifdef USE_MAP
  wallTiles(vMapUv);
  diffuseColor *= textureGrad(map, wallUv, wallDx, wallDy);
  diffuseColor.rgb *= wallShade();
#endif`,
            )
            .replace(
                '#include <normal_fragment_maps>',
                ShaderChunk.normal_fragment_maps.split('texture2D( normalMap, vNormalMapUv )').join('textureGrad( normalMap, wallUv, wallDx, wallDy )'),
            );
    };
    material.customProgramCacheKey = function () {
        return (prevKey ? prevKey.call(this) : '') + '|wall-stone-v5';
    };
    material.needsUpdate = true;
}
