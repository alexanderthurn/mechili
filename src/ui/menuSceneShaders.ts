/**
 * The menu scene's GLSL (menuScene.ts): pass 1 the fog at half resolution (FOG_FRAG), pass 2
 * the painting through the depth parallax with the fog and the click effects over it
 * (COMP_FRAG). Painting uv runs y down, like the image.
 */

export const VERT = `
attribute vec2 aPos;
varying vec2 vUv;
void main() {
    vUv = vec2(aPos.x * 0.5 + 0.5, 0.5 - aPos.y * 0.5); // y down, like the image
    gl_Position = vec4(aPos, 0.0, 1.0);
}`;

/** shared: golden and poisoned air from clicks on the left — where it lies; the poison's
 *  palette (the game's: dragonFx BREATH_MIST.acid); the fires' flicker */
const AIR_SRC = `
const vec3 ACID_MIST = vec3(0.38, 0.72, 0.12);
const vec3 ACID_HOT = vec3(0.75, 1.0, 0.35);
const vec3 ACID_GLOW = vec3(0.35, 0.95, 0.1);
const vec2 SUN_AT = vec2(0.1, 0.35);      // the sun in the painting (as SUN)
const float ACID_EACH = 0.3;              // one click's share of the full poison
const float ACID_UP = 0.35;               // the poison hugs the valley: less far upward
// how much of it is in the air at uv (a: xy painting uv where clicked, z age s, w its strength
// now — clicks added up, fading as it clears): spreading out with a ragged edge;
// up: how far it reaches upward compared to sideways (1: round)
float airAt(vec2 uv, vec4 a, float n, float up) {
    if (a.z < 0.0 || a.w <= 0.0) return 0.0;
    vec2 dv = (uv - a.xy) * vec2(uImgAspect, 1.0);
    if (dv.y < 0.0) dv.y /= up;
    float d = length(dv);
    float reach = 0.5 * (1.0 - exp(-a.z * 0.7)) * (0.55 + 0.45 * min(a.w, 1.0));
    float edge = d / max(reach, 0.001) + (n - 0.5) * 0.7;
    return smoothstep(1.0, 0.45, edge) * smoothstep(0.0, 0.8, a.z) * a.w;
}
// a fire's flicker
float fireFlicker(float t) { return 0.82 + 0.1 * sin(t * 13.0) * sin(t * 7.3 + 1.0) + 0.08 * sin(t * 23.0 + 2.0); }`;

/** shared: canvas uv → painting uv (as CSS cover), and the depth parallax */
const PARALLAX_SRC = `
vec2 parallax(vec2 uv) {
    // the painting point s whose depth-shifted place is uv: s + cam·(depth(s) − ½) = uv
    // (fixed-point steps; the depth map is soft, so it settles in a few)
    vec2 s = uv;
    for (int i = 0; i < 4; i++) s = uv - uCam * (texture2D(uDepth, s).r - 0.5);
    return s;
}`;

/** pass 2, full resolution: the painting through the parallax, the fog over it */
export const COMP_FRAG = `
precision highp float;
varying vec2 vUv;
uniform sampler2D uBase;
uniform sampler2D uDepth;
uniform sampler2D uFog;    // pass 1 (premultiplied; GL rows run bottom-up)
uniform vec2 uRes;
uniform float uImgAspect;
uniform vec2 uCam;
uniform vec4 uFlash;       // lightning: x (painting uv), age s, on (0/1), seed
uniform sampler2D uFront;  // R: the treed ridge in front (where snow can lie)
uniform vec3 uSnow;        // the snowfall on the ridge: x age s (< 0: none), y since last fed s (it melts on this), z seed
uniform float uTime;
uniform sampler2D uData;   // B: the castle (lit by the fires)
uniform vec4 uAcid[6];     // as the fog pass: poisoned air
uniform vec4 uGold[6];     // …and golden air (the same spreading, its own look)
uniform vec2 uAirOn;       // is there any: x golden, y poisoned (skips the work when not)
uniform vec4 uFire[6];     // fires on the towers: xy painting uv, z strength (0 … 1), w size
uniform vec3 uWin[14];     // the castle's windows: xy painting uv, z how lit (0 … 1)
float hash1(vec2 p) {
    p = fract(p * vec2(123.34, 456.21));
    p += dot(p, p + 45.32);
    return fract(p.x * p.y);
}
float vnoise(vec2 p) {
    vec2 i = floor(p);
    vec2 f = fract(p);
    vec2 u = f * f * (3.0 - 2.0 * f);
    return mix(mix(hash1(i), hash1(i + vec2(1.0, 0.0)), u.x), mix(hash1(i + vec2(0.0, 1.0)), hash1(i + vec2(1.0, 1.0)), u.x), u.y);
}
float fbm4(vec2 p) {
    float s = 0.0;
    float a = 0.5;
    for (int i = 0; i < 4; i++) {
        s += a * vnoise(p);
        p = p * 2.03 + vec2(1.7, 9.2);
        a *= 0.5;
    }
    return s;
}
float lumOf(vec3 c) { return dot(c, vec3(0.3, 0.59, 0.11)); }
vec2 toImage(vec2 c) {
    float ca = uRes.x / uRes.y;
    if (ca > uImgAspect) c.y = 0.5 + (c.y - 0.5) * (uImgAspect / ca);
    else c.x = 0.5 + (c.x - 0.5) * (ca / uImgAspect);
    return 0.5 + (c - 0.5) * 0.975; // a little in: the parallax never reaches past the edge
}
${PARALLAX_SRC}
${AIR_SRC}
// a strike's light over time: the flash, a second flicker, a faint third
float flashLight(float a) {
    if (a < 0.0 || a > 1.4) return 0.0;
    float k1 = (a - 0.19) / 0.04;
    float k2 = (a - 0.45) / 0.07;
    return exp(-a * 12.0) + 0.75 * exp(-k1 * k1) + 0.35 * exp(-k2 * k2);
}
void main() {
    vec2 s = parallax(toImage(vUv));
    vec3 col = texture2D(uBase, s).rgb;
    vec4 fog = texture2D(uFog, vec2(vUv.x, 1.0 - vUv.y));
    if (uFlash.z > 0.5) {
        float f = flashLight(uFlash.y);
        float dep = texture2D(uDepth, s).r;
        float near = exp(-abs(s.x - uFlash.x) * uImgAspect * 2.5);
        // the sky lights up behind the mountains (they stand dark against it), most near the strike
        float sky = (1.0 - smoothstep(0.13, 0.24, dep)) * (1.0 - smoothstep(0.2, 0.5, s.y));
        col += vec3(0.72, 0.78, 1.0) * f * sky * (0.2 + 0.8 * near) * 0.85;
        // the bolt: jagged, down from the top to behind the ridges, flickering with the light
        float a = uFlash.y;
        if (a < 0.26 && (a < 0.07 || a > 0.16)) {
            float y = s.y;
            float w = uFlash.w;
            float bx = uFlash.x + 0.02 * sin(y * 31.0 + w) + 0.01 * sin(y * 87.0 + w * 2.3) + 0.004 * sin(y * 211.0 + w * 5.1);
            float d = abs(s.x - bx) * uImgAspect;
            float behind = 1.0 - smoothstep(0.15, 0.2, dep);
            float reach = smoothstep(0.432, 0.41, y);
            float bolt = (exp(-d * d / 0.0000045) + 0.3 * exp(-d / 0.007)) * behind * reach;
            col += vec3(0.92, 0.94, 1.0) * bolt * 1.4;
        }
        // the fog catches it from within
        fog.rgb += vec3(0.7, 0.76, 0.98) * f * fog.a * (0.3 + 0.7 * near) * 0.55;
    }
    // snow on the ridge in front. A click starts a snowfall over the whole ridge; it settles as
    // a dusting first, then grows into caps and pads on what faces up — the ridge's crest first —
    // leaving dark undersides and gaps; tinted by the evening (warm toward the sun, blue in
    // shade); it melts away 10–20 s after the last click on it.
    float onRidge = texture2D(uFront, s).r;
    float level = 0.0;     // how much snow has settled here (0 … 1)
    float flakes = 0.0;
    vec2 asp2 = vec2(uImgAspect, 1.0);
    if (uSnow.x >= 0.0) {
        float ma = uSnow.y;
        if (onRidge > 0.002) {
            float settled = 1.0 - exp(-uSnow.x * 0.28);                 // builds up over some seconds
            float melt = 1.0 - smoothstep(10.0, 20.0, ma + (fbm4(s * 14.0 + uSnow.z) - 0.5) * 5.0);
            level = settled * melt;
        }
        // flakes falling while it snows (the first seconds after a click or a feed; fading in
        // only when it begins: a feed keeps it going without a gap) — over the ridge and just above
        float fall = (1.0 - smoothstep(3.5, 7.0, ma)) * smoothstep(0.0, 0.4, uSnow.x);
        float zone = fall > 0.0 ? max(max(onRidge, texture2D(uFront, s + vec2(0.0, 0.035)).r * 0.8), texture2D(uFront, s + vec2(0.0, 0.08)).r * 0.45) : 0.0;
        if (zone > 0.0) {
            vec2 sp = vUv * vec2(uRes.x / uRes.y, 1.0);
            for (int k = 0; k < 3; k++) {
                float fk = float(k);
                float sc = 26.0 + fk * 20.0;
                vec2 p = sp * sc;
                p.y -= uTime * (1.6 + fk * 0.9);
                p.x += sin(uTime * 0.7 + p.y * 0.3 + fk * 2.0) * 0.4;
                vec2 cell = floor(p);
                vec2 fp = fract(p) - 0.5 - (vec2(hash1(cell), hash1(cell + 7.1)) - 0.5) * 0.7;
                float on = step(hash1(cell + 3.3 + fk), 0.28);
                flakes += smoothstep(0.12 - fk * 0.03, 0.0, length(fp)) * on * fall * zone * (1.0 - fk * 0.25);
            }
        }
    }
    if (level * onRidge > 0.002) {
        float lum = lumOf(col);
        // the painting's light as height: what faces up is lighter than what lies just below it
        // (measured on a softened look — in painting uv, so it doesn't follow single pixels)
        float e1 = 0.004;
        float e2 = 0.009;
        float hx = 0.003;
        float here = (lum + lumOf(texture2D(uBase, s + vec2(hx, 0.0)).rgb) + lumOf(texture2D(uBase, s - vec2(hx, 0.0)).rgb)) / 3.0;
        float b1 = lumOf(texture2D(uBase, s + vec2(0.0, e1)).rgb);
        float b2 = lumOf(texture2D(uBase, s + vec2(0.0, e2)).rgb);
        float a2 = lumOf(texture2D(uBase, s - vec2(0.0, e2)).rgb);
        float up = clamp(0.45 + (here - b1) * 6.0 + (here - b2) * 4.0 + (here - 0.16) * 2.5 - max(a2 - here, 0.0) * 2.5, 0.0, 1.0);
        // the crest: near the ridge's top edge (little ridge just above)
        float crest = 1.0 - texture2D(uFront, s - vec2(0.0, 0.025)).r;
        // patchy: fine grains and coarser pads; more of them stay as the level rises
        vec2 np = s * asp2;
        float grain = fbm4(np * 90.0);
        float pads = fbm4(np * 26.0 + 4.0);
        float want = up * 0.62 + pads * 0.45 + grain * 0.28 + crest * 0.3;
        float bar = 1.25 - level * 1.05;
        float amount = smoothstep(bar - 0.06, bar + 0.2, want) * onRidge;
        // the colour: the painting's own strokes, lifted and cooled — warm toward the sun
        float light = clamp(lum * 2.4 + up * 0.45, 0.0, 1.0);
        float sunward = 1.0 - smoothstep(0.1, 0.9, s.x);
        vec3 lit = mix(vec3(1.0, 0.95, 0.9), vec3(1.0, 0.86, 0.74), sunward * 0.7);
        vec3 shade = vec3(0.6, 0.67, 0.82);
        vec3 snow = mix(shade, lit, light) * (0.74 + 1.1 * lum);
        col = mix(col, snow, amount * 0.94);
        // glitter: a few grains catch the sun, twinkling
        vec2 gp = floor(s * asp2 * 700.0);
        float g = step(0.996, hash1(gp + floor(uTime * 2.0 + hash1(gp) * 10.0)));
        col += vec3(1.0, 0.95, 0.88) * g * smoothstep(0.6, 1.0, amount) * up * 0.35;
    }
    col += vec3(0.95, 0.97, 1.0) * clamp(flakes, 0.0, 1.0) * 0.8;

    // golden air: a summer evening — warm golden light in the air, the sun stronger, rays
    // fanning from it through the air, golden dust drifting and glinting
    if (uAirOn.x > 0.0) {
        vec2 asp3 = vec2(uImgAspect, 1.0);
        float n = fbm4(s * asp3 * 5.0 + vec2(uTime * 0.025, 0.0));
        float gold = 0.0;
        for (int i = 0; i < 6; i++) gold += airAt(s, uGold[i], n, 1.0) * ACID_EACH;
        gold = min(gold, 1.0);
        if (gold > 0.002) {
            float dep = texture2D(uDepth, s).r;
            float air = 1.0 - 0.6 * smoothstep(0.2, 0.9, dep);
            col = mix(col, col * vec3(1.2, 1.03, 0.72) + vec3(0.07, 0.04, 0.0), gold * 0.75);
            vec2 sd = (s - SUN_AT) * asp3;
            float dist = length(sd);
            col += vec3(1.0, 0.78, 0.4) * exp(-dist * 4.0) * gold * air * 0.35;
            // rays from the sun, slowly shifting
            float ang = atan(sd.y, sd.x);
            // (soft: broad, blurred shafts, gently fading)
            float r = vnoise(vec2(ang * 11.0, uTime * 0.08)) * (0.6 + 0.4 * vnoise(vec2(ang * 23.0 + 3.0, uTime * 0.05 + 7.0)));
            float rays = smoothstep(0.05, 0.75, r) * exp(-dist * 1.8) * smoothstep(0.02, 0.15, dist);
            col += vec3(1.0, 0.84, 0.52) * rays * gold * air * 0.22;
            // golden dust
            vec2 gp = s * asp3 * 70.0 + vec2(-uTime * 0.25, uTime * 0.12);
            vec2 cell = floor(gp);
            vec2 fp = fract(gp) - 0.5 - (vec2(hash1(cell), hash1(cell + 4.2)) - 0.5) * 0.6;
            float on = step(0.92, hash1(cell + 8.1));
            float tw = pow(0.5 + 0.5 * sin(uTime * 2.2 + hash1(cell) * 30.0), 3.0);
            col += vec3(1.0, 0.86, 0.5) * smoothstep(0.09, 0.0, length(fp)) * on * tw * gold * air * 0.9;
        }
    }

    // poisoned air: the sky and the distance turn a sickly green (less toward us: less air
    // between; none over the ridge in front), thin veils wavering in it, a few glowing spores
    if (uAirOn.y > 0.0) {
        vec2 asp3 = vec2(uImgAspect, 1.0);
        float n = fbm4(s * asp3 * 6.0 + vec2(uTime * 0.03, 0.0));
        float poison = 0.0;
        // (each click adds a little: it takes several to turn it fully green)
        for (int i = 0; i < 6; i++) poison += airAt(s, uAcid[i], n, ACID_UP) * ACID_EACH;
        poison = min(poison, 1.0);
        if (poison > 0.002) {
            float dep = texture2D(uDepth, s).r;
            // (behind the treed ridge in front: none over it)
            float air = poison * (1.0 - 0.6 * smoothstep(0.2, 0.9, dep)) * (1.0 - onRidge);
            float lumP = lumOf(col);
            vec3 sick = lumP * vec3(0.8, 1.14, 0.42) + ACID_MIST * 0.07;
            col = mix(col, sick, air * 0.7);
            // veils: thin ridged streaks, slowly turning
            vec2 vp = s * asp3 * vec2(3.0, 9.0) + vec2(uTime * 0.04, sin(uTime * 0.2 + s.x * 4.0) * 0.3);
            float v = 1.0 - abs(fbm4(vp) * 2.0 - 1.0);
            col += ACID_GLOW * pow(v, 6.0) * air * 0.22;
            // spores
            vec2 gp = s * asp3 * 90.0 + vec2(0.0, uTime * 0.6);
            vec2 cell = floor(gp);
            vec2 fp = fract(gp) - 0.5 - (vec2(hash1(cell), hash1(cell + 4.2)) - 0.5) * 0.6;
            float on = step(0.93, hash1(cell + 8.1));
            float tw = 0.6 + 0.4 * sin(uTime * 3.0 + hash1(cell) * 30.0);
            col += ACID_HOT * smoothstep(0.1, 0.0, length(fp)) * on * tw * air * 0.8;
        }
    }

    // the castle's windows: a warm flickering light behind each that's lit
    for (int i = 0; i < 14; i++) {
        vec3 w = uWin[i];
        if (w.z <= 0.0) continue;
        vec2 wp = (s - w.xy) * vec2(1920.0, 1072.0);            // in the painting's px
        if (abs(wp.x) > 9.0 || abs(wp.y) > 9.0) continue;
        float fl = 0.85 + 0.15 * sin(uTime * (5.0 + float(i)) + float(i) * 1.7) * sin(uTime * 2.3 + float(i));
        vec2 r = abs(wp) - vec2(0.9, 1.7);                     // a small upright pane
        float pane = 1.0 - smoothstep(-0.3, 0.6, max(r.x, r.y));
        float halo = exp(-dot(wp, wp) / 22.0);
        col = mix(col, vec3(1.0, 0.78, 0.4) * fl * 1.1, pane * w.z * 0.92);
        col += vec3(1.0, 0.55, 0.2) * halo * w.z * fl * 0.22;
    }
    // fires on the towers: flames (growing up from embers when lit), rising sparks, their light
    for (int f = 0; f < 6; f++) {
        vec4 F = uFire[f];
        if (F.z <= 0.0) continue;
        float I = F.z;
        float sz = F.w;
        float fl = fireFlicker(uTime + float(f) * 3.1);
        vec2 q = (s - F.xy) * vec2(uImgAspect, 1.0);
        if (dot(q, q) > 0.03 * sz) continue;
        float castleHere = texture2D(uData, s).b;
        float glow = exp(-dot(q, q) / (0.0022 * sz));
        col += vec3(1.0, 0.52, 0.18) * I * fl * (glow * 0.35 + castleHere * exp(-dot(q, q) / (0.006 * sz)) * 0.45);
        // the flame: full colour from the start, growing in height (not fading in)
        float hgt = 0.022 * sz * (0.12 + 0.88 * I);
        vec2 fq = vec2(q.x / (0.022 * sz * (0.6 + 0.4 * I)), -q.y / hgt);
        if (fq.y > -0.3 && fq.y < 2.2 && abs(fq.x) < 1.2) {
            float tt = uTime + float(f) * 5.3;
            float n = vnoise(vec2(fq.x * 3.0 + float(f) * 9.0, fq.y * 2.4 - tt * 6.0)) + 0.5 * vnoise(vec2(fq.x * 6.0, fq.y * 5.0 - tt * 9.0));
            // (a rounded foot, not a flat bowl on the tower)
            float w = 0.55 * (1.0 - fq.y / 1.8) * (0.35 + 0.65 * smoothstep(-0.3, 0.3, fq.y));
            float inside = (w - abs(fq.x + sin(fq.y * 3.0 + tt * 4.0) * 0.08 * fq.y)) / max(w, 0.05);
            float flame = clamp(inside * 1.4 + (n - 0.75) * 0.9, 0.0, 1.0) * smoothstep(-0.3, 0.1, fq.y) * smoothstep(1.9, 0.8, fq.y + n * 0.4);
            flame *= smoothstep(0.0, 0.15, I);
            // (its fringe orange and see-through, not a dark red rim)
            vec3 fc = mix(vec3(1.0, 0.42, 0.08), vec3(1.0, 0.6, 0.14), smoothstep(0.2, 0.5, flame));
            fc = mix(fc, vec3(1.0, 0.93, 0.62), smoothstep(0.62, 0.95, flame));
            col = mix(col, fc * 1.15, smoothstep(0.05, 0.45, flame));
        }
        // sparks rising and drifting off
        for (int k = 0; k < 10; k++) {
            float fk = float(k) + float(f) * 17.0;
            float ph = fract(uTime * (0.45 + hash1(vec2(fk, 2.0)) * 0.3) + hash1(vec2(fk, 1.0)));
            vec2 sp = F.xy + vec2((hash1(vec2(fk, 3.0)) - 0.5) * 0.012 * sz + ph * 0.02 * sz + sin(ph * 7.0 + fk) * 0.004, (-ph * 0.085 - 0.01) * sz);
            vec2 sd = (s - sp) * vec2(uImgAspect, 1.0);
            col += vec3(1.0, 0.62, 0.22) * exp(-dot(sd, sd) / 0.0000025) * (1.0 - ph) * I * 1.4;
        }
    }
    gl_FragColor = vec4(col * (1.0 - fog.a) + fog.rgb, 1.0);
}`;

/** pass 1, half resolution: the fog alone */
export const FOG_FRAG = `
precision highp float;
varying vec2 vUv;
uniform sampler2D uBase;   // the painting
uniform sampler2D uData;   // R far source, G valley source, B castle
uniform sampler2D uFront;  // R the treed ridge in front (hides all the fog), G mist behind the mountains, B those mountains
uniform vec2 uRes;         // canvas px
uniform float uImgAspect;
uniform float uTime;
uniform vec2 uSun;         // the sun, in image uv (y down)
uniform vec4 uAcid[6];     // poisoned air: xy painting uv, z age s (< 0: none), w its strength now
uniform vec4 uGold[6];     // golden air, the same
uniform vec2 uAirOn;       // is there any: x golden, y poisoned
uniform vec4 uPuff[12];    // fog made by a click: xy painting uv, z age s (< 0: none), w the depth there
uniform vec4 uFire[6];     // fires on the towers: xy painting uv, z strength (0 … 1), w size
uniform vec3 uLamp;        // the pointer's lantern: xy canvas uv, z strength
uniform sampler2D uDepth;  // 0 far … 1 near
uniform vec2 uCam;         // the parallax camera's offset (image uv per unit of depth)
uniform float uFade;       // 0 → 1: the fog gathering after the menu appears

float hash(vec2 p) {
    p = fract(p * vec2(123.34, 456.21));
    p += dot(p, p + 45.32);
    return fract(p.x * p.y);
}
float noise(vec2 p) {
    vec2 i = floor(p);
    vec2 f = fract(p);
    vec2 u = f * f * f * (f * (f * 6.0 - 15.0) + 10.0);
    float a = hash(i);
    float b = hash(i + vec2(1.0, 0.0));
    float c = hash(i + vec2(0.0, 1.0));
    float d = hash(i + vec2(1.0, 1.0));
    return mix(mix(a, b, u.x), mix(c, d, u.x), u.y);
}
const mat2 ROT = mat2(1.6, 1.2, -1.2, 1.6);
float fbm(vec2 p) {
    float s = 0.0;
    float a = 0.5;
    for (int i = 0; i < 5; i++) {
        s += a * noise(p);
        p = ROT * p + vec2(1.7, 9.2);
        a *= 0.5;
    }
    return s;
}
float fbm3(vec2 p) {
    float s = 0.0;
    float a = 0.5;
    for (int i = 0; i < 3; i++) {
        s += a * noise(p);
        p = ROT * p + vec2(3.1, 4.7);
        a *= 0.5;
    }
    return s;
}

// one fog layer's density at image uv; also its density a step toward the sun (for light)
vec2 layer(vec2 uv, float scale, float rise, float seed, vec2 toSun) {
    vec2 p = uv * vec2(uImgAspect, 1.0) * scale + seed;
    float t = uTime;
    p.y += t * rise;                         // the field drifts up
    vec2 q = vec2(fbm3(p + vec2(0.0, t * 0.012)), fbm3(p + vec2(5.2, 1.3) - t * 0.01));
    vec2 r = vec2(fbm3(p + 1.1 * q + vec2(1.7, 9.2) + t * 0.02), fbm3(p + 1.1 * q + vec2(8.3, 2.8) - t * 0.015));
    vec2 w = p + 1.3 * r;
    return vec2(fbm(w), fbm(w + toSun * 0.35));
}

vec3 basePaint(vec2 uv) {
    // a soft look at what's under the fog
    vec2 o = vec2(0.012, 0.02);
    return (texture2D(uBase, uv).rgb * 2.0
        + texture2D(uBase, uv + o).rgb + texture2D(uBase, uv - o).rgb
        + texture2D(uBase, uv + vec2(o.x, -o.y)).rgb + texture2D(uBase, uv + vec2(-o.x, o.y)).rgb) / 6.0;
}

// density, lit colour → premultiplied rgba
vec4 shade(float n, float nSun, float env, float thr, float sigma, vec2 uv, vec3 under, float sunGlow) {
    // the stronger the source, the lower the bar: solid banks in the core, wisps at the rim
    float d = smoothstep(thr - 0.3 * env, thr + 0.38, n) * env;
    float a = 1.0 - exp(-d * sigma);
    float edge = clamp((n - nSun) * 3.0, -1.0, 1.0);       // > 0: thinning toward the sun = lit rim
    vec3 lit = vec3(1.04, 0.95, 0.84);
    vec3 lee = vec3(0.78, 0.79, 0.88);
    vec3 body = mix(under * 1.1 + 0.2, vec3(0.93, 0.92, 0.94), 0.7);
    vec3 col = body * mix(lee, lit, 0.5 + 0.35 * edge) * 1.08;
    col += vec3(1.0, 0.8, 0.6) * sunGlow * 0.25 * max(edge, 0.0);
    return vec4(col * a, a);
}

vec4 over(vec4 top, vec4 under) { return top + under * (1.0 - top.a); }

// a source's strength → the layer's envelope: lifted mid-tones, but from exactly 0 (no seam
// where a layer starts being drawn)
float envOf(float x) { return pow(x, 0.6) * smoothstep(0.0, 0.15, x); }

// the canvas covers the painting as its CSS does (background-size: cover, centred)
vec2 toImage(vec2 c) {
    float ca = uRes.x / uRes.y;
    if (ca > uImgAspect) c.y = 0.5 + (c.y - 0.5) * (uImgAspect / ca);
    else c.x = 0.5 + (c.x - 0.5) * (ca / uImgAspect);
    return 0.5 + (c - 0.5) * 0.975; // a little in: the parallax never reaches past the edge
}

${PARALLAX_SRC}
${AIR_SRC}

void main() {
    vec2 uv = toImage(vUv);
    vec2 asp = vec2(uImgAspect, 1.0);
    vec2 pic = parallax(uv);           // the painting point seen here

    // fog made by clicks: a puff swells where it was made, rises, drifts and thins away; it
    // sits at the depth of the spot clicked, so it moves with the land there
    float puffs = 0.0;
    for (int i = 0; i < 12; i++) {
        vec4 p = uPuff[i];
        if (p.z < 0.0 || p.z > 11.0) continue;
        vec2 c = p.xy + vec2(sin(p.x * 91.0 + p.z * 0.4) * 0.004 * p.z, -0.009 * p.z);
        c += uCam * (p.w - 0.5);
        float seed = fract(p.x * 13.17 + p.y * 7.73) * 6.2832;
        float r = 0.025 + 0.045 * (1.0 - exp(-p.z * 0.45));
        float wide = 2.1 + p.z * 0.12;                 // a bank, not a ball: wide, and widening
        float life = smoothstep(0.0, 1.2, p.z) * (1.0 - smoothstep(4.0, 11.0, p.z));
        // a ragged outline: the distance bent by noise
        vec2 bend = (vec2(noise(uv * 19.0 + seed), noise(uv * 19.0 + seed + 7.3)) - 0.5) * r * 1.6;
        float m = 0.0;
        for (int k = 0; k < 3; k++) {
            float fk = float(k);
            // three lumps, off the centre each its own way (the first in the middle)
            vec2 off = fk < 0.5 ? vec2(0.0) : vec2(cos(seed + fk * 2.4) * wide, sin(seed * 1.3 + fk * 1.9) * 0.45) * r * 0.85;
            vec2 d = (uv - c - off) * asp + bend;
            d.x /= wide;
            float rk = r * (1.0 - 0.22 * fk);
            m = max(m, exp(-dot(d, d) / (rk * rk)));
        }
        puffs += m * life;
    }
    vec2 wuv = uv;
    // each fog layer sits at its own depth: it shifts with the camera like the land there
    vec2 uvBeyond = wuv - uCam * (0.16 - 0.5);
    vec2 uvFar = wuv - uCam * (0.3 - 0.5);
    vec2 uvVale = wuv - uCam * (0.55 - 0.5);

    float far = texture2D(uData, uvFar).r;
    float vale = texture2D(uData, uvVale).g;
    float castle = texture2D(uData, pic).b;
    vec3 fr = texture2D(uFront, pic).rgb;
    float front = fr.r;
    float mountains = fr.b;
    float beyond = texture2D(uFront, uvBeyond).g;
    vec3 under = basePaint(pic);
    vec2 toSunV = (uSun - uv) * vec2(uImgAspect, 1.0);
    vec2 toSun = normalize(toSunV);
    float sunGlow = exp(-length(toSunV) * 1.7);

    vec4 acc = vec4(0.0);
    // beyond: rising from behind the mountains top right, into the sky
    if (beyond > 0.003) {
        vec2 l = layer(uvBeyond, 2.2, 0.03, 63.0, toSun);
        vec4 c = shade(l.x, l.y, envOf(beyond), 0.4, 1.8, uv, under, sunGlow);
        acc = over(c * (1.0 - max(mountains, front)), acc);
    }
    // far: behind the castle, slow, large
    if (far > 0.003) {
        vec2 l = layer(uvFar, 2.6, 0.028, 0.0, toSun);
        vec4 c = shade(l.x, l.y, envOf(far), 0.4, 2.8, uv, under, sunGlow);
        // behind the castle, and behind the big mountain on the right (not in front of it)
        // (only up high: lower down, at the castle's height, a bank lies before its slopes as painted)
        float rightPeak = mountains * smoothstep(0.79, 0.86, pic.x) * (1.0 - smoothstep(0.3, 0.38, pic.y));
        acc = over(c * (1.0 - max(max(castle, front), rightPeak)), acc);
    }
    // valley: in front, a little quicker
    if (vale > 0.003) {
        vec2 l = layer(uvVale, 3.2, 0.036, 17.0, toSun);
        acc = over(shade(l.x, l.y, envOf(vale), 0.38, 2.8, uv, under, sunGlow) * (1.0 - front), acc);
    }
    // golden air warms and brightens the fog in it
    if (uAirOn.x > 0.0) {
        float gn = noise(uv * 6.0 + uTime * 0.04);
        float gold = 0.0;
        for (int i = 0; i < 6; i++) gold += airAt(uv, uGold[i], gn, 1.0) * ACID_EACH;
        gold = min(gold, 1.0);
        acc.rgb = mix(acc.rgb, acc.rgb * vec3(1.25, 1.03, 0.7) + vec3(0.07, 0.04, 0.0) * acc.a, gold * 0.8);
    }
    // poisoned air stains the fog in it
    if (uAirOn.y > 0.0) {
        float pn = noise(uv * 7.0 + uTime * 0.05);
        float poison = 0.0;
        for (int i = 0; i < 6; i++) poison += airAt(uv, uAcid[i], pn, ACID_UP) * ACID_EACH;
        poison = min(poison, 1.0);
        float fl = dot(acc.rgb, vec3(0.3, 0.59, 0.11));
        acc.rgb = mix(acc.rgb, fl * vec3(0.78, 1.12, 0.42) + ACID_MIST * 0.08 * acc.a, poison * 0.75);
    }
    // the fires' smoke: plumes leaning off with the wind, lit orange at their foot
    for (int f = 0; f < 6; f++) {
        vec4 F = uFire[f];
        if (F.z <= 0.0) continue;
        float sz = F.w;
        vec2 b = F.xy + uCam * (0.36 - 0.5);
        vec2 q = (uv - b) * asp;
        float h = -q.y / sz;                              // height above the fire
        float fl = fireFlicker(uTime + float(f) * 3.1);
        if (h > -0.01 && h < 0.45 && abs(q.x) < 0.3 * sz) {
            float lean = h * 0.5 + sin(h * 12.0 - uTime * 0.7 + float(f)) * 0.02 * h * 4.0;
            float w = 0.006 + h * 0.16;
            float dx = q.x / sz - lean;
            float column = exp(-dx * dx / (w * w)) * smoothstep(-0.006, 0.012, h) * (1.0 - smoothstep(0.14, 0.42, h));
            if (column > 0.002) {
                vec2 l = layer(uv - uCam * (0.36 - 0.5) + float(f) * 0.37, 7.5, 0.32, 7.0, toSun);
                float d = smoothstep(0.28, 0.7, l.x) * column * F.z;
                float a = 1.0 - exp(-d * 3.2);
                vec3 sm = mix(vec3(0.15, 0.13, 0.12), vec3(0.42, 0.38, 0.35), l.x);
                sm += vec3(0.9, 0.42, 0.12) * exp(-h * 28.0) * fl;
                acc = over(vec4(sm * a, a) * (1.0 - front), acc);
            }
        }
        // its light on the fog around
        acc.rgb += vec3(1.0, 0.5, 0.16) * acc.a * F.z * fl * exp(-dot(q, q) / (0.012 * sz)) * 0.9;
    }
    // the clicked-in puffs
    if (puffs > 0.003) {
        vec2 l = layer(uv - uCam * (0.55 - 0.5), 4.4, 0.05, 91.0, toSun);
        // (never before the treed ridge in front)
        acc = over(shade(l.x, l.y, envOf(min(puffs, 1.0)), 0.36, 2.6, uv, under, sunGlow) * (1.0 - front), acc);
    }
    // fine wisps over both, quickest
    float fine = max(far * (1.0 - castle * 0.7), vale);
    if (fine > 0.003) {
        vec2 l = layer(uvVale, 6.5, 0.06, 41.0, toSun);
        acc = over(shade(l.x, l.y, fine * 0.6, 0.44, 1.8, uv, under, sunGlow) * (1.0 - front), acc);
    }
    // the pointer's lantern: fog near it lit warm from within
    vec2 ld = (uv - toImage(uLamp.xy)) * asp;
    float lamp = uLamp.z * exp(-dot(ld, ld) / 0.0065);
    acc.rgb += vec3(1.0, 0.72, 0.42) * lamp * acc.a * 0.75;
    gl_FragColor = acc * uFade;
}`;
