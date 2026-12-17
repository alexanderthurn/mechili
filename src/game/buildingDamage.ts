/**
 * Holes in buildings: where something heavy struck a chunk is gone, where a flame held on the stone
 * has melted away. Render-only, for this battle — the sim's walls stay whole.
 *
 * This file holds the holes and the shader; buildingHazardFx.ts finds where a building is hit.
 * The models are hollow shells, so nothing is cut out: inside a hole the surface is drawn as what
 * lies behind it (the view ray's way into the hole's sphere) — the broken thickness of the wall, and
 * where the hole is deeper than that, the dark inside. Wood (doors, roofs, beams; told by its colour)
 * is thin and splinters, stone is thick: a small hit leaves a bowl in it. The mesh's own corners in a
 * hole are pressed in, so the outline loses its chunk too.
 * Merlons melt another way ({@link meltMerlons}): they sag to about half their height.
 * Hooked in by attachBuildingSnow for materials marked `breakable` (BREAKABLE_MODELS).
 * How much of it is shown is the player's `buildingDamage` setting: no holes, no shader cost.
 * (a leaf module: imports only three and the prefs)
 */
import { MeshDepthMaterial, Vector3, Vector4, type Material, type MeshStandardMaterial } from 'three';
import { onPrefsChange, prefs, type BuildingDamageQuality } from './prefs';

/** the buildings that take holes and fall apart (model ids; walls and gates only fall apart, see buildingBreakup.ts) */
export const BREAKABLE_MODELS: ReadonlySet<string> = new Set(['stronghold', 'command-tower', 'research-center', 'tent', 'tower']);
/** …of these, all canvas and poles: every hole goes through */
export const THIN_MODELS: ReadonlySet<string> = new Set(['tent']);

/** how many holes the shader draws at once, all buildings together */
const HOLES: Record<BuildingDamageQuality, number> = { off: 0, low: 0, high: 28, ultra: 44 };
const MAX_HOLES = HOLES.ultra;
/** 0: buildings take no holes */
export function holeSlots(): number {
    return HOLES[prefs().buildingDamage];
}
/** the largest one, world units */
export const MAX_R = 4.2;
/** a flame sways: what it melts within this far of a melted hole (× its building's largest / MAX_R) goes into that one */
const MELT_GATHER = 3.6;
/** melted merlons, and melted holes in walls and floors, take at most this share of the room each: the rest is for blows */
const MELT_SHARE = 0.22;
/** …and one building at most this much of that: the others melt too */
const MELT_OWN = 0.67;
/** no room for another: what melts within this many times MELT_GATHER goes into the nearest there is */
const MELT_FAR = 2.2;
/** cracks and soot reach this far past a hole's rim (× its radius) */
const REACH = 1.7;
/** a melted rim glows on this long after the last flame, then cools down (s) */
const HEAT_HOLD = 1.5;
const HEAT_FADE = 9;
/** how thick a stone wall and a door or roof are: deeper holes show the dark inside */
const STONE_THICK = 1.1;
const WOOD_THICK = 0.3;

export interface BuildingHole {
    /** melted by a flame (else knocked out) */
    melt: boolean;
    /** struck into wood: all of it broke open */
    wood: boolean;
    /** whose it is (the building's actor index) */
    owner: number;
    /** the sphere's centre, the way out of the surface */
    x: number;
    y: number;
    z: number;
    nx: number;
    ny: number;
    nz: number;
    /** on a floor: shallow, and the mesh stays as it is (someone may stand there) */
    flat: boolean;
    /** melted merlons: the building's middle, and how far out from it they begin */
    top?: { cx: number; cz: number; from: number };
    /** its building lies in rubble: it may go when room is needed */
    fallen: boolean;
    /** how far the centre stands off the wall's face */
    off: number;
    /** now, and what it is growing to */
    r: number;
    target: number;
    /** 0…1 how hot its rim is, and since when nothing heated it */
    heat: number;
    cooling: number;
}

const holes: BuildingHole[] = [];
let clock = 0;

const uCount = { value: 0 };
const uTime = { value: 0 };
const uMin = { value: new Vector3() };
const uMax = { value: new Vector3() };
const vec4s = () => ({ value: Array.from({ length: MAX_HOLES }, () => new Vector4()) });
/** centre, radius */
const uPos = vec4s();
/** the way out, 1 = the mesh gives way; 2 = merlons melt: the building's middle (x, z) and how far out they begin */
const uDir = vec4s();
/** melted, heat, in wood, how far the centre stands off the wall's face */
const uData = vec4s();

/** where another hole may go: the end of the list, or (full) the place of one nobody misses; null: no room */
function spareSlot(): number | null {
    if (holes.length < holeSlots()) return holes.length;
    // only one that lies wholly inside a bigger one, or on a heap of rubble, may go — no hole ever closes before one's eyes
    let i = holes.findIndex((h) =>
        !h.top && holes.some((g) => g !== h && !g.top && g.flat === h.flat && g.r > h.target && Math.hypot(g.x - h.x, g.y - h.y, g.z - h.z) + h.target < g.r * 0.9),
    );
    if (i < 0) i = holes.findIndex((h) => h.fallen);
    return i < 0 ? null : i;
}

/** whether a flame may open another hole in this building (`top`: in its merlons) */
function meltRoom(owner: number, top: boolean): boolean {
    const slots = holeSlots();
    const most = Math.floor(slots * MELT_SHARE);
    let all = 0;
    let own = 0;
    for (const h of holes) {
        if (!h.melt || h.fallen || !!h.top !== top) continue;
        all++;
        if (h.owner === owner) own++;
    }
    return spareSlot() !== null && all < most && own < Math.max(1, Math.round(most * MELT_OWN));
}

/**
 * A hole of radius `r` struck or melted into the surface at (x, y, z), (nx, ny, nz) = the way out.
 * On top of one already there it grows that one. `flat`: on a floor. `maxY`: its rim stays below this height, `maxR`: it grows no larger.
 * Returns true for a new or clearly larger hole.
 */
export function addBuildingHole(
    owner: number, melt: boolean, x: number, y: number, z: number, nx: number, ny: number, nz: number,
    r: number, heat: number, wood: boolean, flat: boolean, maxY = Infinity, maxR = MAX_R,
): boolean {
    let near: BuildingHole | null = null;
    let nearD = Infinity;
    for (const h of holes) {
        if (h.top || h.owner !== owner || h.nx * nx + h.ny * ny + h.nz * nz < 0.3) continue;
        const d = Math.hypot(h.x - x, h.y - y, h.z - z);
        if (d < Math.max(h.target, r) * 0.95 && d < nearD) {
            near = h;
            nearD = d;
        }
    }
    if (!near && melt) {
        nearD = ((MELT_GATHER * maxR) / MAX_R) * (meltRoom(owner, false) ? 1 : MELT_FAR);
        for (const h of holes) {
            if (h.top || h.owner !== owner || !h.melt || h.flat !== flat || h.nx * nx + h.ny * ny + h.nz * nz < 0.3) continue;
            const d = Math.hypot(h.x - x, h.y - y, h.z - z);
            if (d >= nearD) continue;
            near = h;
            nearD = d;
        }
    }
    if (near) {
        const before = near.target;
        near.target = Math.max(before, Math.min(maxR, Math.cbrt(before ** 3 + r ** 3 * 0.6)));
        if (near.y < maxY) near.y = Math.min(near.y, maxY - near.target * 0.9);
        near.heat = Math.max(near.heat, heat);
        near.cooling = 0;
        near.melt ||= melt && r > before * 0.5;
        return near.target > before + 0.15;
    }
    if (holeSlots() === 0 || (melt && !meltRoom(owner, false))) return false;
    const slot = spareSlot();
    if (slot === null) return false;
    holes.splice(slot, 1);
    // the centre a little off the surface: a bowl, not a ball; on a floor only a shallow dish
    const off = r * (flat ? 0.65 : 0.25);
    const cy = y + ny * off;
    holes.push({
        melt, wood, owner, x: x + nx * off, y: !flat && y < maxY ? Math.min(cy, maxY - r * 0.9) : cy, z: z + nz * off,
        nx, ny, nz, flat, fallen: false, off, r: melt ? r * 0.5 : r * 0.85, target: Math.min(maxR, r), heat, cooling: 0,
    });
    return true;
}

/** merlons are at most this high over their floor */
const MERLON_HIGH = 3.4;
/** …so much of their height stays (± a little from place to place): the archers still have their cover */
const MERLON_LEFT = 0.48;
/** …and they melt within this far of where the flame holds, at first and at most */
const TOP_START = 2.2;
const TOP_MAX = 4.6;

/**
 * Merlons and parapets round a building's fighting floor melt down at (x, z): `floorY` their foot,
 * `top` where they stand. `by` = how much this hit adds, `size` × the Stronghold's.
 */
export function meltMerlons(owner: number, x: number, floorY: number, z: number, top: NonNullable<BuildingHole['top']>, by: number, size: number): boolean {
    if (holeSlots() === 0) return false;
    const max = TOP_MAX * size;
    let near: BuildingHole | null = null;
    const room = meltRoom(owner, true);
    let nearD = MELT_GATHER * size * (room ? 1 : MELT_FAR);
    for (const h of holes) {
        if (!h.top || h.owner !== owner) continue;
        const d = Math.hypot(h.x - x, h.z - z);
        if (d >= nearD) continue;
        near = h;
        nearD = d;
    }
    if (near) {
        near.target = Math.min(max, Math.cbrt(near.target ** 3 + 3 * by ** 3));
        near.heat = 1;
        near.cooling = 0;
        return true;
    }
    const slot = spareSlot();
    if (!room || slot === null) return false;
    const r = TOP_START * size;
    holes.splice(slot, 1);
    holes.push({ melt: true, wood: false, owner, x, y: floorY, z, nx: 0, ny: 1, nz: 0, flat: true, top, fallen: false, off: 0, r: r * 0.3, target: r, heat: 1, cooling: 0 });
    return true;
}

/** Grow, cool and hand them to the shader (game time: stands still in a pause). */
export function updateBuildingHoles(dt: number): readonly BuildingHole[] {
    clock += dt;
    uTime.value = clock;
    const lo = uMin.value.setScalar(Infinity);
    const hi = uMax.value.setScalar(-Infinity);
    for (let i = 0; i < holes.length; i++) {
        const h = holes[i]!;
        h.r += (h.target - h.r) * Math.min(1, dt * (h.melt ? 2.5 : 18));
        h.cooling += dt;
        if (h.cooling > HEAT_HOLD) h.heat = Math.max(0, h.heat - dt / HEAT_FADE);
        uPos.value[i]!.set(h.x, h.y, h.z, h.r);
        if (h.top) uDir.value[i]!.set(h.top.cx, h.top.cz, h.top.from, 2);
        else uDir.value[i]!.set(h.nx, h.ny, h.nz, h.flat ? 0 : 1);
        uData.value[i]!.set(h.melt ? 1 : 0, h.heat, h.wood ? 1 : 0, h.off);
        const reach = h.r * REACH * 1.3;
        lo.set(Math.min(lo.x, h.x - reach), Math.min(lo.y, h.y - reach), Math.min(lo.z, h.z - reach));
        hi.set(Math.max(hi.x, h.x + reach), Math.max(hi.y, h.y + (h.top ? MERLON_HIGH + 0.5 : reach)), Math.max(hi.z, h.z + reach));
    }
    uCount.value = holes.length;
    return holes;
}

/** the side a building at (x, z) is worst hit on (a level unit vector), null without holes */
export function damageSide(x: number, z: number, reach: number): { x: number; z: number } | null {
    let sx = 0;
    let sz = 0;
    for (const h of holes) {
        if (Math.hypot(h.x - x, h.z - z) > reach) continue;
        sx += h.nx * h.target ** 2;
        sz += h.nz * h.target ** 2;
    }
    const d = Math.hypot(sx, sz);
    return d > 0.5 ? { x: sx / d, z: sz / d } : null;
}

/** the building came down: its holes stay on the pieces until others need the room */
export function holesFallen(owner: number): void {
    for (const h of holes) if (h.owner === owner) h.fallen = true;
}

export function clearBuildingHoles(): void {
    holes.length = 0;
    uCount.value = 0;
    clock = 0;
}

/** Mark a model's materials: kept by Material.clone(), read when the snow hook goes on. */
export function markBreakable(material: Material, thin: boolean): void {
    material.userData.breakable = thin ? 'thin' : 'stone';
}

const vertexHead = (slots: number) => `
varying vec3 vBDAt;
uniform int uBDCount;
uniform vec4 uBDPos[${slots}];
uniform vec4 uBDDir[${slots}];
uniform vec4 uBDData[${slots}];
`;

// (breakable buildings are meshes of their own, scaled evenly — never instanced)
const vertex = (slots: number) => `
  // where it is on the whole building: that decides what lies in a hole, wherever the mesh gives way to
  vBDAt = (modelMatrix * vec4(transformed, 1.0)).xyz;
  if (uBDCount > 0) {
    vec3 bdAt = vBDAt;
    vec3 bdPush = vec3(0.0);
    float bdSum = 0.0;
    for (int i = 0; i < ${slots}; i++) {
      if (i >= uBDCount) break;
      vec4 p = uBDPos[i];
      vec4 n = uBDDir[i];
      vec3 d = bdAt - p.xyz;
      vec3 push;
      if (n.w > 1.5) {
        // a merlon: down to a stump, here a little more, there less (long waves: it sinks as one)
        float g = length(d.xz) / p.w;
        if (g >= 1.0 || d.y <= 0.0) continue;
        float left = ${MERLON_LEFT.toFixed(2)} + 0.09 * sin(bdAt.x * 0.9 + bdAt.z * 0.5) + 0.07 * sin(bdAt.z * 1.1 - bdAt.x * 0.4);
        float on = (1.0 - smoothstep(0.45, 1.0, g)) * smoothstep(n.z - 0.6, n.z + 0.2, length(bdAt.xz - n.xy));
        on *= 1.0 - smoothstep(${MERLON_HIGH.toFixed(1)}, ${(MERLON_HIGH * 1.4).toFixed(1)}, d.y);
        push = vec3(0.0, -d.y * (1.0 - left) * on, 0.0);
      } else {
        float q = dot(d, d) / (p.w * p.w);
        if (n.w < 0.5 || q >= 1.0) continue;
        float h = dot(d, n.xyz);
        // in toward the bowl's floor, most of the way; what melts sags as well
        float bowl = -sqrt(max(0.0, p.w * p.w - dot(d, d) + h * h));
        push = -n.xyz * max(0.0, h - bowl) * 0.55;
        push.y -= p.w * 0.22 * (1.0 - q) * uBDData[i].x;
        // what stands out of the wall too eases into it at the rim, no jump from one corner to the next
        push *= 1.0 - smoothstep(0.75, 1.0, q) * step(0.0, h);
      }
      // holes side by side: nearly only the strongest, but passing over into each other without a jump
      float w = dot(push, push);
      w *= w;
      bdPush += push * w;
      bdSum += w;
    }
    bdPush /= max(bdSum, 1e-12);
    transformed += transpose(mat3(modelMatrix)) * bdPush / dot(modelMatrix[0].xyz, modelMatrix[0].xyz);
  }
`;

/** brown against the grey stone (and the green moss): wood */
const WOOD_FN = `
varying vec3 vBDAt;
float bdWoodOf(vec3 c) {
  return smoothstep(0.42, 0.6, (c.r - c.b) / (c.r + 0.002)) * step(c.g, c.r * 0.85);
}
`;

// the pieces of a razed building (BD_WRECK, buildingBreakup.ts): where they broke and on their inner
// side raw masonry in blocks, planks and canvas in their own colour
const WRECK_VERTEX_HEAD = `
#ifdef BD_WRECK
attribute float bdRaw;
varying float vBDRaw;
#endif
`;
const WRECK_VERTEX = `
#ifdef BD_WRECK
  vBDRaw = bdRaw;
#endif
`;
const WRECK_FRAGMENT_HEAD = `
#ifdef BD_WRECK
varying float vBDRaw;
#endif
`;
const FRAGMENT_BACK = `
#ifdef BD_WRECK
  bool bdBroken = vBDRaw > 0.5 || !gl_FrontFacing;
  vec3 bdTilt = vec3(0.0);
  if (bdBroken) {
    vec3 bdBend = vec3(bhNoise(vBDAt * 2.1), bhNoise(vBDAt * 2.1 + 11.3), bhNoise(vBDAt * 2.1 + 23.9)) - 0.5;
    vec3 bdCell = vBDAt * vec3(1.1, 1.7, 1.1) + bdBend * 0.7;
    vec3 bdBlock = floor(bdCell);
    vec3 bdGap = abs(fract(bdCell) - 0.5);
    vec3 bdRawColor = vec3(0.23, 0.225, 0.215) * (0.6 + 0.5 * bhHash(bdBlock + 5.0) + 0.5 * (bhNoise(vBDAt * 5.0) - 0.5));
    bdRawColor *= 1.0 - 0.55 * smoothstep(0.4, 0.49, max(bdGap.x, max(bdGap.y, bdGap.z)));
    float bdRawWood = 0.0;
#ifdef USE_MAP
    vec3 bdOwn = texture2D(map, vMapUv).rgb;
#ifdef BD_TIMBER
    bdOwn *= diffuse;
    bdRawWood = 1.0;
#else
    bdRawWood = bdWoodOf(bdOwn);
#endif
    bdRawColor = mix(bdRawColor, bdOwn * (0.4 + 0.5 * bhNoise(vBDAt * vec3(7.0, 1.2, 7.0))), bdRawWood);
#endif
    bdTilt = ((vec3(bhHash(bdBlock), bhHash(bdBlock + 17.0), bhHash(bdBlock + 31.0)) - 0.5) + bdBend) * mix(0.8, 0.2, bdRawWood);
    diffuseColor.rgb = bdRawColor;
    BD_COLD
  }
#endif
`;
// (the model's normal map means nothing there)
const WRECK_NORMAL = `
#ifdef BD_WRECK
  if (bdBroken) normal = normalize(nonPerturbedNormal + (viewMatrix * vec4(bdTilt, 0.0)).xyz);
#endif
`;

const fragmentHead = (slots: number) => `${WOOD_FN}
uniform int uBDCount;
uniform float uBDTime;
uniform vec3 uBDMin;
uniform vec3 uBDMax;
uniform vec4 uBDPos[${slots}];
uniform vec4 uBDDir[${slots}];
uniform vec4 uBDData[${slots}];
`;

// uses buildingHazard's vBHPos and bhNoise
const fragmentColor = (slots: number) => `
  float bdIn = 0.0;
  float bdMelt = 0.0;
  vec3 bdNormal = vec3(0.0, 1.0, 0.0);
  vec3 bdGlow = vec3(0.0);
  float bdHollowIn = 0.0;
  float bdRun = 0.0;
  if (uBDCount > 0 && all(greaterThan(vBDAt, uBDMin)) && all(lessThan(vBDAt, uBDMax))) {
    vec3 bdRay = normalize(vBHPos - cameraPosition);
    // is it wood here? its brown against the grey stone (and the green moss)
    float bdWood = 0.0;
#ifdef USE_MAP
    bdWood = bdWoodOf(texture2D(map, vMapUv, 1.0).rgb);
#endif
    // a ragged rim; in wood long splinters along the planks
    float bdRag = 1.0 + (bhNoise(vBDAt * 1.3) * 0.6 + bhNoise(vBDAt * 3.3) * 0.4 - 0.5) * 0.55;
    float bdSplit = 1.0 + (bhNoise(vec3(vBDAt.x * 4.5, vBDAt.y * 0.5, vBDAt.z * 4.5)) - 0.5) * 0.9;
    float bdHollow = 0.0;
    float bdDeep = 0.0, bdSize = 1.0, bdRing = 0.0, bdSoot = 0.0, bdRim = 0.0, bdHeat = 0.0, bdPlank = 0.0;
    vec3 bdFloor = vBHPos;
    float bdTop = 0.0, bdTopHeat = 0.0;
    for (int i = 0; i < ${slots}; i++) {
      if (i >= uBDCount) break;
      vec4 p = uBDPos[i];
      vec3 d = vBDAt - p.xyz;
      vec4 s = uBDData[i];
      if (uBDDir[i].w > 1.5) {
        // melted merlons: what is left of them is slag
        float g = length(d.xz) / (p.w * bdRag);
        // (runs out down the wall, and inward over the floor)
        float zone = smoothstep(-1.4, 0.3, d.y) * (1.0 - smoothstep(${MERLON_HIGH.toFixed(1)}, ${(MERLON_HIGH * 1.4).toFixed(1)}, d.y));
        zone *= smoothstep(uBDDir[i].z - 1.2, uBDDir[i].z + 0.4, length(vBDAt.xz - uBDDir[i].xy));
        float on = (1.0 - smoothstep(0.55, 1.0, g)) * zone;
        bdTop = max(bdTop, on);
        bdTopHeat = max(bdTopHeat, on * s.y);
        bdSoot = max(bdSoot, (1.0 - smoothstep(0.8, 1.4, g)) * zone * 0.7);
        continue;
      }
      float wood = max(bdWood, s.z);
      float r = p.w * mix(bdRag, bdSplit, bdWood);
      float dd = dot(d, d);
      if (dd > r * r * ${(REACH * REACH).toFixed(2)}) continue;
      float q = sqrt(dd) / r;
      float ring = 1.0 - smoothstep(1.0, ${REACH.toFixed(2)}, q);
      bdRing = max(bdRing, ring * (1.0 - s.x));
      bdSoot = max(bdSoot, ring * max(s.x, s.y));
      bdRim = max(bdRim, s.y * smoothstep(0.6, 0.98, q) * (1.0 - smoothstep(1.0, 1.0 + 0.3 * s.y, q)));
      if (q >= 1.0) continue;
      // what lies behind the surface: where the view ray leaves the sphere, or comes through the wall
      vec3 e = vBHPos - p.xyz;
      float b = dot(e, bdRay);
      float t = max(0.01, -b + sqrt(max(0.0, b * b + r * r - dot(e, e))));
      // broken through in any of them is broken through (the wall's face lies s.w in from the sphere's centre; no breach in a floor)
      float through = s.w + mix(${STONE_THICK.toFixed(2)}, ${WOOD_THICK.toFixed(2)}, wood);
      float depth = -dot(e + bdRay * t, uBDDir[i].xyz) - through;
      bdHollow = max(bdHollow, uBDDir[i].w * smoothstep(-0.12, 0.12, depth + (bdRag - 1.0) * 0.8));
      if (t > bdDeep) {
        bdDeep = t;
        bdSize = r;
        bdFloor = vBHPos + bdRay * t;
        bdNormal = (p.xyz - bdFloor) / r;
        bdPlank = wood;
        bdMelt = s.x;
        bdHeat = s.y;
        bdIn = 1.0;
      }
    }
    // the ray may come out of one hole into the next: no wall between them
    if (bdIn > 0.0) {
      for (int i = 0; i < ${slots}; i++) {
        if (i >= uBDCount) break;
        if (uBDDir[i].w > 1.5) continue;
        vec4 p = uBDPos[i];
        vec3 e = bdFloor - p.xyz;
        float r = p.w * bdRag;
        float ee = dot(e, e);
        if (ee >= r * r * 0.98) continue;
        float b = dot(e, bdRay);
        float t = -b + sqrt(max(0.0, b * b + r * r - ee));
        vec4 s = uBDData[i];
        bdDeep += t;
        bdFloor += bdRay * t;
        bdNormal = (p.xyz - bdFloor) / r;
        bdPlank = max(bdWood, s.z);
        float through = s.w + mix(${STONE_THICK.toFixed(2)}, ${WOOD_THICK.toFixed(2)}, bdPlank);
        float depth = -dot(bdFloor - p.xyz, uBDDir[i].xyz) - through;
        bdHollow = max(bdHollow, uBDDir[i].w * smoothstep(-0.12, 0.12, depth + (bdRag - 1.0) * 0.8));
      }
    }
    // round it: cracks in the stone, soot where it was hot
    float bdCrack = 1.0 - smoothstep(0.0, 0.07, abs(bhNoise(vBHPos * 1.9 + 3.7) - 0.5));
    diffuseColor.rgb *= 1.0 - max(bdCrack * 0.75, 0.2) * bdRing;
    diffuseColor.rgb *= 1.0 - 0.75 * bdSoot;
    if (bdIn > 0.0) {
      float coarse = bhNoise(bdFloor * 1.5);
      float fine = bhNoise(bdFloor * 5.0);
      vec3 rough = vec3(bhNoise(bdFloor * 2.1), bhNoise(bdFloor * 2.1 + 11.3), bhNoise(bdFloor * 2.1 + 23.9)) - 0.5;
      // broken masonry: blocks of the wall's grey, each at its own tilt and shade, dark gaps between
      vec3 cell = bdFloor * vec3(1.1, 1.7, 1.1) + rough * 0.7;
      vec3 block = floor(cell);
      vec3 edge = abs(fract(cell) - 0.5);
      vec3 tilt = vec3(bhHash(block), bhHash(block + 17.0), bhHash(block + 31.0)) - 0.5;
      bdNormal = normalize(bdNormal + tilt * mix(1.5, 0.3, bdMelt) + rough * 0.8);
      vec3 stone = vec3(0.2, 0.2, 0.195) * (0.55 + 0.6 * bhHash(block + 5.0) + 0.35 * (fine - 0.5) + 0.3 * (coarse - 0.5));
      stone *= 1.0 - 0.65 * smoothstep(0.4, 0.49, max(edge.x, max(edge.y, edge.z)));
      // raw broken wood, its grain along the planks
      float grain = bhNoise(vec3(bdFloor.x * 9.0, bdFloor.y * 0.8, bdFloor.z * 9.0));
      stone = mix(stone, mix(vec3(0.1, 0.05, 0.025), vec3(0.36, 0.21, 0.1), grain), bdPlank);
      vec3 slag = mix(vec3(0.03, 0.026, 0.024), vec3(0.11, 0.09, 0.08), fine);
      // deeper is darker: little light gets in
      float ao = mix(1.0, 0.35, clamp(bdDeep / (bdSize * 1.6), 0.0, 1.0));
      diffuseColor.rgb = mix(stone, slag, max(bdMelt, bdHeat * 0.6)) * ao;
      // broken through: the dark inside
      diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.008, 0.007, 0.006), bdHollow);
      // still hot: lava veins running down the bowl
      float vein = bhNoise(vec3(bdFloor.x * 1.8, bdFloor.y * 0.7 + uBDTime * 0.25, bdFloor.z * 1.8));
      float lava = smoothstep(0.75 - 0.5 * bdHeat, 1.0 - 0.3 * bdHeat, vein + 0.25 * bdHeat);
      bdGlow += mix(vec3(0.9, 0.1, 0.01), vec3(2.4, 0.95, 0.2), lava) * lava * bdHeat * (1.0 - bdHollow);
    }
    if (bdTop > 0.0 && bdIn < 0.5) {
      // scorched and run: the stones still show through the crust
      float fine = bhNoise(vBHPos * 5.0);
      float crust = smoothstep(0.35, 0.65, bhNoise(vBHPos * 1.7 + 4.1) * 0.7 + fine * 0.3);
      vec3 slag = mix(vec3(0.03, 0.026, 0.024), vec3(0.085, 0.075, 0.068), fine);
      diffuseColor.rgb = mix(diffuseColor.rgb, mix(diffuseColor.rgb * 0.55, slag, 0.35 + 0.5 * crust), bdTop);
      float lava = smoothstep(0.8 - 0.55 * bdTopHeat, 1.0 - 0.3 * bdTopHeat, bhNoise(vec3(vBHPos.x * 1.8, vBHPos.y * 1.2 + uBDTime * 0.25, vBHPos.z * 1.8)) + 0.25 * bdTopHeat);
      bdGlow += mix(vec3(0.9, 0.1, 0.01), vec3(2.4, 0.95, 0.2), lava) * lava * bdTopHeat;
      bdRun = bdTop * (0.4 + 0.6 * crust);
    }
    bdHollowIn = bdHollow;
    bdGlow += vec3(1.9, 0.5, 0.06) * bdRim * bdRim * (0.75 + 0.25 * sin(uBDTime * 5.0 + vBHPos.x * 2.0 + vBHPos.y));
  }
${FRAGMENT_BACK.replace('BD_COLD', 'bdGlow = vec3(0.0);')}`;

function setUniforms(shader: { uniforms: Record<string, unknown> }): void {
    shader.uniforms.uBDCount = uCount;
    shader.uniforms.uBDTime = uTime;
    shader.uniforms.uBDMin = uMin;
    shader.uniforms.uBDMax = uMax;
    shader.uniforms.uBDPos = uPos;
    shader.uniforms.uBDDir = uDir;
    shader.uniforms.uBDData = uData;
}

let depth: MeshDepthMaterial | null = null;
/** For a breakable building's `customDepthMaterial`: it casts its shadow as it is now, dents and all — else what gave way lies in its own old shadow. */
export function damageDepthMaterial(): MeshDepthMaterial {
    if (!depth) {
        depth = new MeshDepthMaterial();
        depth.onBeforeCompile = (shader) => {
            const slots = holeSlots();
            if (slots === 0) return;
            setUniforms(shader);
            shader.vertexShader = vertexHead(slots) + shader.vertexShader.replace('#include <begin_vertex>', `#include <begin_vertex>\n${vertex(slots)}`);
        };
        depth.customProgramCacheKey = () => `building-damage-depth-v1:${holeSlots()}`;
    }
    return depth;
}

/** the match is over: the shared material lets go of its renderer (it is built anew in the next one) */
export function endBuildingDamage(): void {
    clearBuildingHoles();
    depth?.dispose();
}

const attached = new WeakSet<MeshStandardMaterial>();
/** a wall's pieces take none (the standing walls don't either) */
const slotsOf = (m: Material) => (m.userData.noHoles ? 0 : holeSlots());
/** the same ones, to build their shaders anew when the setting changes */
const hooked: WeakRef<MeshStandardMaterial>[] = [];
let shownSlots = -1;
onPrefsChange(() => {
    const slots = holeSlots();
    if (slots === shownSlots) return;
    shownSlots = slots;
    if (holes.length > slots) clearBuildingHoles();
    if (depth) depth.needsUpdate = true;
    for (let i = hooked.length - 1; i >= 0; i--) {
        const m = hooked[i]!.deref();
        if (m) m.needsUpdate = true;
        else hooked.splice(i, 1);
    }
});

/** After attachBuildingHazard (its world position and noise are used here). */
export function attachBuildingDamage(material: MeshStandardMaterial): void {
    if (attached.has(material)) return;
    attached.add(material);
    hooked.push(new WeakRef(material));
    const prevCompile = material.onBeforeCompile;
    const prevKey = material.customProgramCacheKey;
    material.onBeforeCompile = (shader, renderer) => {
        prevCompile?.call(material, shader, renderer);
        const slots = slotsOf(material);
        if (slots === 0) {
            // no holes: only the pieces' broken sides
            shader.vertexShader =
                'varying vec3 vBDAt;\n' + WRECK_VERTEX_HEAD +
                shader.vertexShader.replace('#include <begin_vertex>', `#include <begin_vertex>\nvBDAt = (modelMatrix * vec4(transformed, 1.0)).xyz;\n${WRECK_VERTEX}`);
            shader.fragmentShader =
                WOOD_FN +
                WRECK_FRAGMENT_HEAD +
                shader.fragmentShader
                    .replace('#include <color_fragment>', `#include <color_fragment>\n${FRAGMENT_BACK.replace('BD_COLD', '')}`)
                    // (after the normal map; the walls' own shader has replaced that include)
                    .replace('#include <clearcoat_normal_fragment_begin>', `${WRECK_NORMAL}\n#include <clearcoat_normal_fragment_begin>`);
            return;
        }
        setUniforms(shader);
        shader.vertexShader = vertexHead(slots) + WRECK_VERTEX_HEAD + shader.vertexShader.replace('#include <begin_vertex>', `#include <begin_vertex>\n${vertex(slots)}\n${WRECK_VERTEX}`);
        shader.fragmentShader =
            fragmentHead(slots) +
            WRECK_FRAGMENT_HEAD +
            shader.fragmentShader
                .replace('#include <color_fragment>', `#include <color_fragment>\n${fragmentColor(slots)}`)
                .replace(
                    '#include <roughnessmap_fragment>',
                    '#include <roughnessmap_fragment>\nroughnessFactor = mix(roughnessFactor, mix(1.0, 0.45, bdMelt * (1.0 - bdHollowIn)), bdIn);\nroughnessFactor = mix(roughnessFactor, 0.6, bdRun);',
                )
                .replace('#include <metalnessmap_fragment>', '#include <metalnessmap_fragment>\nmetalnessFactor *= 1.0 - bdIn;')
                .replace(
                    '#include <normal_fragment_maps>',
                    `#include <normal_fragment_maps>\nif (bdIn > 0.0) normal = normalize((viewMatrix * vec4(bdNormal, 0.0)).xyz);\nelse if (bdRun > 0.0) normal = normalize(mix(normal, nonPerturbedNormal, bdRun * 0.6));\n${WRECK_NORMAL}`,
                )
                .replace('#include <emissivemap_fragment>', '#include <emissivemap_fragment>\ntotalEmissiveRadiance += bdGlow;');
    };
    material.customProgramCacheKey = function () {
        return (prevKey ? prevKey.call(this) : '') + `|building-damage-v10:${slotsOf(material)}`;
    };
    material.needsUpdate = true;
}
