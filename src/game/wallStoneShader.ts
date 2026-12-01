/**
 * The built walls' stone (wallBuild.ts), weathered in the shader so it doesn't read as one
 * texture tiled over a clean box:
 * - no visible repeat: each course of stones (the texture's rows) reads the texture from its own
 *   place along it, switching place every stretch with a short cross-fade — the courses stay
 *   whole, only which stones they show changes
 * - colour over areas larger than the texture: darker / lighter and greener patches (world space)
 * - grime and damp at the foot, rain streaks down the upper wall, moss gathering low and in patches
 * Everything is a few texture reads and cheap noise. `wallH` (vertex attribute): the height above
 * the model's foot as a fraction of the model's height.
 */
import { ShaderChunk, type MeshStandardMaterial } from 'three';

/** where the texture's courses (rows of stones) begin, as fractions of its height from the
 *  bottom (v, the image flipped on load) — textures/wall/stone-albedo.webp */
const COURSES = [0, 0.157, 0.48, 0.729] as const;

const attached = new WeakSet<MeshStandardMaterial>();

export function attachWallStone(material: MeshStandardMaterial): void {
    if (attached.has(material)) return;
    attached.add(material);
    material.userData.wallStone = true;
    const prevCompile = material.onBeforeCompile;
    const prevKey = material.customProgramCacheKey;
    material.onBeforeCompile = (shader, renderer) => {
        prevCompile?.call(material, shader, renderer);
        shader.vertexShader = shader.vertexShader
            .replace(
                '#include <common>',
                `#include <common>
attribute float wallH;
varying vec3 vWallWorld;
varying float vWallH;
varying float vWallNy;`,
            )
            .replace(
                '#include <begin_vertex>',
                `#include <begin_vertex>
{
#ifdef USE_INSTANCING
  mat4 wallM = modelMatrix * instanceMatrix;
#else
  mat4 wallM = modelMatrix;
#endif
  vWallWorld = (wallM * vec4(transformed, 1.0)).xyz;
  vWallNy = normalize(mat3(wallM) * objectNormal).y;
  vWallH = wallH;
}`,
            );
        const course = `(fv < ${COURSES[1]} ? 0.0 : fv < ${COURSES[2]} ? 1.0 : fv < ${COURSES[3]} ? 2.0 : 3.0)`;
        shader.fragmentShader = shader.fragmentShader
            .replace(
                '#include <common>',
                `#include <common>
varying vec3 vWallWorld;
varying float vWallH;
varying float vWallNy;
float wallHash(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
float wallNoise(vec2 p) {
  vec2 i = floor(p);
  vec2 f = fract(p);
  f = f * f * (3.0 - 2.0 * f);
  return mix(mix(wallHash(i), wallHash(i + vec2(1.0, 0.0)), f.x), mix(wallHash(i + vec2(0.0, 1.0)), wallHash(i + vec2(1.0, 1.0)), f.x), f.y);
}
// the two places along the texture this course reads here, and how far it has faded to the second
vec2 wallOffA;
vec2 wallOffB;
float wallFade;
void wallTiles(vec2 uv) {
  float fv = fract(uv.y);
  float band = floor(uv.y) * 4.0 + ${course};
  float x = uv.x * 0.7 + wallHash(vec2(band, 3.1)) * 5.0;
  float j = floor(x);
  wallOffA = vec2(wallHash(vec2(band, j)), 0.0);
  wallOffB = vec2(wallHash(vec2(band, j + 1.0)), 0.0);
  wallFade = smoothstep(0.78, 1.0, fract(x));
}
vec4 wallSample(sampler2D tex, vec2 uv) {
  vec2 dx = dFdx(uv);
  vec2 dy = dFdy(uv);
  vec4 a = textureGrad(tex, uv + wallOffA, dx, dy);
  if (wallFade <= 0.0) return a;
  return mix(a, textureGrad(tex, uv + wallOffB, dx, dy), wallFade);
}`,
            )
            .replace(
                '#include <map_fragment>',
                `#ifdef USE_MAP
  wallTiles(vMapUv);
  diffuseColor *= wallSample(map, vMapUv);
#endif
{
  // weathering, in world space (along the wall, up)
  vec2 wq = vec2(vWallWorld.x + vWallWorld.z, vWallWorld.y);
  float big = wallNoise(wq * 0.16) * 0.6 + wallNoise(wq * 0.06 + 13.1) * 0.4;
  diffuseColor.rgb *= mix(0.78, 1.14, big);
  float upright = 1.0 - smoothstep(0.35, 0.7, abs(vWallNy));
  // grime and damp at the foot
  float foot = 1.0 - smoothstep(0.0, 0.2, vWallH);
  diffuseColor.rgb *= 1.0 - 0.32 * foot;
  // moss: low on the wall, and in patches
  float moss = smoothstep(0.58, 0.85, wallNoise(wq * 0.35 + 7.0)) * (0.3 + 0.7 * foot);
  moss = max(moss, foot * 0.35 * smoothstep(0.4, 0.8, wallNoise(wq * 1.3 + 2.0)));
  diffuseColor.rgb = mix(diffuseColor.rgb, diffuseColor.rgb * vec3(0.72, 0.92, 0.55), moss * 0.6);
  // rain streaks down the upper wall
  float streak = smoothstep(0.6, 0.92, wallNoise(vec2(wq.x * 2.4, wq.y * 0.14)));
  streak *= smoothstep(0.2, 0.75, vWallH) * upright;
  diffuseColor.rgb *= 1.0 - 0.28 * streak;
}`,
            )
            .replace(
                '#include <normal_fragment_maps>',
                ShaderChunk.normal_fragment_maps.split('texture2D( normalMap, vNormalMapUv )').join('wallSample( normalMap, vNormalMapUv )'),
            );
    };
    material.customProgramCacheKey = function () {
        return (prevKey ? prevKey.call(this) : '') + '|wall-stone-v1';
    };
    material.needsUpdate = true;
}
