/**
 * Acid, fire and frost ON buildings, walls and towers: the spots they were hit at, drawn by the
 * buildings' own material (world-space splats, like the puddles on the ground). Render-only.
 *
 * This file holds the spots and the shader; buildingHazardFx.ts finds where a building is hit.
 * Hooked in by attachBuildingSnow, so every building material that takes snow takes this too
 * (a leaf module: imports only other leaves).
 */
import { Vector3, Vector4, type MeshStandardMaterial } from 'three';
import { FIRE_PATCH_TEX_GLSL, firePatchesGlsl, firePatchTexUniform, firePatchUltraUniform } from './firePatchGlsl';
import { FROST_SUN_GLSL, frostSunUniform } from './frostSun';

/** heat: a flame that sets nothing alight (no fire rune) — the fire's look, gone again in a moment */
export type BuildingHazardKind = 'acid' | 'fire' | 'heat' | 'frost';

/** how many spots the shader draws at once (two vec4 each) */
const MAX_SPLATS = 40;
/** a spot spreads to its full size over this (s) */
const GROW_SEC = 0.45;
/** surface points remembered per spot (where flames and drops come out) */
const MAX_POINTS = 6;

/** per kind: how long a spot stays fully active after its last hit, how long it then dies down, what mark stays (0…1) */
const KINDS: Record<BuildingHazardKind, { id: number; hold: number; fade: number; mark: number }> = {
    acid: { id: 0, hold: 9, fade: 7, mark: 0.75 },
    fire: { id: 1, hold: 3.5, fade: 3.5, mark: 0.8 },
    heat: { id: 1, hold: 0.3, fade: 1.2, mark: 0 },
    frost: { id: 2, hold: 5, fade: 4, mark: 0 },
};

export interface BuildingSplat {
    kind: BuildingHazardKind;
    x: number;
    y: number;
    z: number;
    r: number;
    born: number;
    /** last hit: it holds, then dies down from here */
    last: number;
    /** 0…1 how active it is now */
    live: number;
    seed: number;
    /** places on the surface that were hit: x y z, and the way out from the wall */
    points: { x: number; y: number; z: number; nx: number; ny: number; nz: number }[];
}

const splats: BuildingSplat[] = [];
let clock = 0;

const uCount = { value: 0 };
const uTime = { value: 0 };
/** the box round all spots, as far as they can reach: walls outside it skip them */
const uMin = { value: new Vector3() };
const uMax = { value: new Vector3() };
/** a spot's ragged rim reaches this far past its radius, and this far up or down (running acid, licking flames) */
const REACH = 1.4;
const REACH_Y = REACH / 0.3;
const uPos = { value: Array.from({ length: MAX_SPLATS }, () => new Vector4()) };
/** kind, live, mark, seed */
const uData = { value: Array.from({ length: MAX_SPLATS }, () => new Vector4()) };

/** A hit on a building's surface at (x, y, z); (nx, ny, nz) = the way out from it. */
export function addBuildingSplat(kind: BuildingHazardKind, x: number, y: number, z: number, nx: number, ny: number, nz: number, radius: number): void {
    // a little off the surface, so the far side of a thin wall stays clean
    const cx = x + nx * radius * 0.3;
    const cy = y + ny * radius * 0.3;
    const cz = z + nz * radius * 0.3;
    const point = { x, y, z, nx, ny, nz };
    let near: BuildingSplat | null = null;
    let nearD = Infinity;
    for (const s of splats) {
        const d = Math.hypot(s.x - cx, s.y - cy, s.z - cz);
        if (s.kind === kind) {
            if (d < Math.max(s.r, radius) * 0.5 && d < nearD) {
                near = s;
                nearD = d;
            }
        } else if ((s.kind === 'frost' ? kind !== 'acid' : s.kind !== 'acid' && kind === 'frost') && d < (s.r + radius) * 0.6) {
            // fire melts the ice, frost puts the fire out
            s.last = Math.min(s.last, clock - KINDS[s.kind].hold - KINDS[s.kind].fade * 0.6);
        }
    }
    if (near) {
        near.last = clock;
        near.r = Math.max(near.r, radius);
        if (near.points.length < MAX_POINTS) near.points.push(point);
        else near.points[Math.floor(Math.random() * MAX_POINTS)] = point;
        return;
    }
    if (splats.length >= MAX_SPLATS) {
        // full: the deadest, oldest one makes room
        let worst = 0;
        for (let i = 1; i < splats.length; i++) {
            const a = splats[i]!;
            const b = splats[worst]!;
            if (a.live < b.live || (a.live === b.live && a.last < b.last)) worst = i;
        }
        splats.splice(worst, 1);
    }
    splats.push({ kind, x: cx, y: cy, z: cz, r: radius, born: clock, last: clock, live: 1, seed: Math.random(), points: [point] });
}

/** Age the spots and hand them to the shader (game time: stands still in a pause). */
export function updateBuildingSplats(dt: number): readonly BuildingSplat[] {
    clock += dt;
    uTime.value = clock;
    let n = 0;
    const lo = uMin.value.setScalar(Infinity);
    const hi = uMax.value.setScalar(-Infinity);
    for (const s of splats) {
        const k = KINDS[s.kind];
        s.live = Math.min(1, Math.max(0, 1 - (clock - s.last - k.hold) / k.fade));
        if (s.live <= 0 && k.mark <= 0) continue;
        const grown = Math.min(1, (clock - s.born) / GROW_SEC);
        uPos.value[n]!.set(s.x, s.y, s.z, s.r * (0.35 + 0.65 * grown * (2 - grown)));
        uData.value[n]!.set(k.id, s.live, s.kind === 'heat' ? s.live * 0.4 : k.mark, s.seed);
        splats[n++] = s;
        lo.set(Math.min(lo.x, s.x - s.r * REACH), Math.min(lo.y, s.y - s.r * REACH_Y), Math.min(lo.z, s.z - s.r * REACH));
        hi.set(Math.max(hi.x, s.x + s.r * REACH), Math.max(hi.y, s.y + s.r * REACH_Y), Math.max(hi.z, s.z + s.r * REACH));
    }
    splats.length = n;
    uCount.value = n;
    return splats;
}

export function clearBuildingSplats(): void {
    splats.length = 0;
    uCount.value = 0;
    clock = 0;
    uTime.value = 0;
}

const FRAGMENT_HEAD = `
uniform float uFirePatchUltra;
uniform float uFrostSun;
${FIRE_PATCH_TEX_GLSL}
uniform int uBHCount;
uniform float uBHTime;
uniform vec3 uBHMin;
uniform vec3 uBHMax;
uniform vec4 uBHPos[${MAX_SPLATS}];
uniform vec4 uBHData[${MAX_SPLATS}];
varying vec3 vBHPos;
float bhHash(vec3 p) { p = fract(p * 0.3183099 + 0.1); p *= 17.0; return fract(p.x * p.y * p.z * (p.x + p.y + p.z)); }
float bhNoise(vec3 p) {
  vec3 i = floor(p);
  vec3 f = fract(p);
  f = f * f * (3.0 - 2.0 * f);
  return mix(
    mix(mix(bhHash(i), bhHash(i + vec3(1.0, 0.0, 0.0)), f.x), mix(bhHash(i + vec3(0.0, 1.0, 0.0)), bhHash(i + vec3(1.0, 1.0, 0.0)), f.x), f.y),
    mix(mix(bhHash(i + vec3(0.0, 0.0, 1.0)), bhHash(i + vec3(1.0, 0.0, 1.0)), f.x), mix(bhHash(i + vec3(0.0, 1.0, 1.0)), bhHash(i + vec3(1.0, 1.0, 1.0)), f.x), f.y),
    f.z);
}
`;

const FRAGMENT_COLOR = `
  float bhWet = 0.0;
  float bhIce = 0.0;
  vec3 bhGlow = vec3(0.0);
  // the way this surface faces, for laying the flat fire pattern on it
  vec3 bhN = abs(cross(dFdx(vBHPos), dFdy(vBHPos)));
  if (uBHCount > 0 && all(greaterThan(vBHPos, uBHMin)) && all(lessThan(vBHPos, uBHMax))) {
    vec2 bhAt = bhN.y >= max(bhN.x, bhN.z) ? vBHPos.xz : bhN.x > bhN.z ? vBHPos.zy : vBHPos.xy;
    float bhEdge = bhNoise(vBHPos * 0.9) * 0.6 + bhNoise(vBHPos * 2.4) * 0.4 - 0.5;
    // the same from top to bottom: where acid runs down and flames lick up
    float bhRun = bhNoise(vec3(vBHPos.x * 1.9, vBHPos.y * 0.12, vBHPos.z * 1.9));
    bhRun *= bhRun;
    float acid = 0.0, stain = 0.0, fire = 0.0, soot = 0.0, ice = 0.0;
    for (int i = 0; i < ${MAX_SPLATS}; i++) {
      if (i >= uBHCount) break;
      vec4 p = uBHPos[i];
      vec3 d = vBHPos - p.xyz;
      if (dot(d.xz, d.xz) > p.w * p.w * ${(REACH * REACH).toFixed(2)}) continue;
      vec4 s = uBHData[i];
      if (s.x < 0.5) d.y *= d.y < 0.0 ? mix(1.0, 0.3, bhRun) : 1.15;
      else if (s.x < 1.5) d.y *= d.y > 0.0 ? mix(0.95, 0.4, bhRun) : 1.1;
      float m = 1.0 - smoothstep(0.55, 1.0, length(d) / p.w + bhEdge * 0.75);
      if (m <= 0.0) continue;
      if (s.x < 0.5) { acid = max(acid, m * s.y); stain = max(stain, m * s.z); }
      else if (s.x < 1.5) { fire = max(fire, m * s.y); soot = max(soot, m * s.z); }
      else ice = max(ice, smoothstep(0.0, 0.35, m - (1.0 - s.y)));
    }
    if (soot > 0.0) {
      diffuseColor.rgb = mix(diffuseColor.rgb, diffuseColor.rgb * 0.22, soot * 0.8);
      if (fire > 0.0) {
        // the burning ground's own fire
        float gw = fire * 0.6;
        float fireB = acid;
        float fireHeat = fire;
        float orangeM = 0.0;
        vec3 firePatchEmit = vec3(0.0);
${firePatchesGlsl('bhAt', 'uBHTime', 'vBHPos')}
        bhGlow += firePatchEmit;
      }
    }
    if (stain > 0.0) {
      diffuseColor.rgb = mix(diffuseColor.rgb, diffuseColor.rgb * vec3(0.5, 0.55, 0.2) + vec3(0.02, 0.03, 0.0), stain);
      if (acid > 0.0) {
        // the ground's acid, running down the wall
        vec3 q = vec3(vBHPos.x, vBHPos.y * 0.7 + uBHTime * 0.45, vBHPos.z);
        float c = bhNoise(q * 1.5) * 0.65 + bhNoise(q * 3.7) * 0.35;
        float bubble = 1.0 - smoothstep(0.0, 0.07, abs(c - 0.58));
        vec3 acidCol = mix(vec3(0.03, 0.12, 0.02), vec3(0.2, 0.82, 0.1), smoothstep(0.25, 0.7, c));
        acidCol = mix(acidCol, vec3(0.8, 1.0, 0.35), bubble * 0.7);
        diffuseColor.rgb = mix(diffuseColor.rgb, acidCol, acid * 0.88);
        bhGlow += acid * acidCol * 0.16;
        bhWet = acid;
      }
    }
    if (ice > 0.0) {
      float f = bhNoise(vBHPos * 3.1);
      float vein = 1.0 - smoothstep(0.0, 0.09, abs(bhNoise(vBHPos * 1.6 + 7.3) - 0.5));
      vec3 iceCol = mix(vec3(0.42, 0.66, 0.84), vec3(0.88, 0.95, 1.0), clamp(f * 0.8 + vein * 0.6, 0.0, 1.0));
      iceCol *= ${FROST_SUN_GLSL};
      diffuseColor.rgb = mix(diffuseColor.rgb, iceCol, ice * 0.86);
      bhGlow += ice * vec3(0.02, 0.05, 0.08);
      bhIce = ice;
    }
  }
`;

// Not userData as the guard: Material.clone() copies that but drops the hook (see buildingSnow.ts).
const attached = new WeakSet<MeshStandardMaterial>();

export function attachBuildingHazard(material: MeshStandardMaterial): void {
    if (attached.has(material)) return;
    attached.add(material);
    const prevCompile = material.onBeforeCompile;
    const prevKey = material.customProgramCacheKey;
    material.onBeforeCompile = (shader, renderer) => {
        prevCompile?.call(material, shader, renderer);
        shader.uniforms.uBHCount = uCount;
        shader.uniforms.uBHTime = uTime;
        shader.uniforms.uBHMin = uMin;
        shader.uniforms.uBHMax = uMax;
        shader.uniforms.uBHPos = uPos;
        shader.uniforms.uBHData = uData;
        shader.uniforms.uFrostSun = frostSunUniform;
        shader.uniforms.uFirePatchTex = firePatchTexUniform;
        shader.uniforms.uFirePatchUltra = firePatchUltraUniform;
        shader.vertexShader =
            'varying vec3 vBHPos;\n' +
            shader.vertexShader.replace(
                '#include <begin_vertex>',
                `#include <begin_vertex>
#ifdef USE_INSTANCING
vBHPos = (modelMatrix * instanceMatrix * vec4(transformed, 1.0)).xyz;
#elif defined( USE_BATCHING )
vBHPos = (modelMatrix * batchingMatrix * vec4(transformed, 1.0)).xyz;
#else
vBHPos = (modelMatrix * vec4(transformed, 1.0)).xyz;
#endif`,
            );
        shader.fragmentShader =
            FRAGMENT_HEAD +
            shader.fragmentShader
                .replace('#include <color_fragment>', `#include <color_fragment>\n${FRAGMENT_COLOR}`)
                .replace(
                    '#include <roughnessmap_fragment>',
                    '#include <roughnessmap_fragment>\nroughnessFactor = mix(roughnessFactor, 0.22, max(bhWet * 0.8, bhIce * 0.7));',
                )
                .replace('#include <emissivemap_fragment>', '#include <emissivemap_fragment>\ntotalEmissiveRadiance += bhGlow;');
    };
    material.customProgramCacheKey = function () {
        return (prevKey ? prevKey.call(this) : '') + '|building-hazard-v4';
    };
    material.needsUpdate = true;
}
