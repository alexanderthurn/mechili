/**
 * Live fog over the menu painting: a small WebGL fragment shader on its own canvas,
 * laid over the painting inside its zoom layer (so it zooms along).
 *
 * - shape: fBm value noise, domain-warped twice (q, r — Inigo Quilez's "warp"): curling
 *   wisps instead of blobs
 * - motion: the noise field drifts upward; where it may be comes from the fog data
 *   texture (misc/make-menu-fog.py): R = the mist behind the castle, G = the valley's,
 *   both smeared upward with decay — so wisps rise off their source and thin out
 * - light: Beer–Lambert opacity (1 − e^(−σ·density)); sun-facing edges lit warm and the
 *   lee side cool (density toward the sun vs here); forward scatter glowing near the sun;
 *   the base colour taken from the painting under it
 * - depth: the far layer goes behind the castle (B = castle + rocks), the valley layer
 *   and a fine wisp layer before it — and all of it behind the treed ridge in front
 *   (menu-fog-front.png), which the valley mist rises from behind; and furthest, mist
 *   rising from behind the mountains top right into the sky
 *
 * - pointer: the camera turns a little toward it (look around), and it carries a lantern
 *   that lights the fog near it warm; a click on the land makes fog rise there, on the
 *   treed ridge in front it snows there and the snow settles on it (and melts), on the sky lightning
 *   strikes behind the mountains, on the castle three clicks light all its windows, three more
 *   set fires on all its towers (flames, sparks, smoke, their light; fire melts snow), in the top-left quarter the air
 *   turns golden (a summer evening: warm light, sun rays, golden dust), in the valley below
 *   it's poisoned (the sky and distance turn sickly green, veils, glowing spores)
 *
 * - parallax: the painting itself is drawn here too, through a depth map
 *   (menu-depth.png): a slowly drifting camera shifts near land more than far, fake 3D;
 *   each fog layer shifts at its own depth
 *
 * Two passes: the fog at half resolution into a texture, then the painting at full
 * resolution with the fog over it. Only on UI effects "high" (see createMenuBackdrop);
 * runs only while the menu shows.
 */

const VERT = `
attribute vec2 aPos;
varying vec2 vUv;
void main() {
    vUv = vec2(aPos.x * 0.5 + 0.5, 0.5 - aPos.y * 0.5); // y down, like the image
    gl_Position = vec4(aPos, 0.0, 1.0);
}`;

/** shared: poisoned air from a click in the top-left quarter — where it lies, the palette
 *  (the game's: dragonFx BREATH_MIST.acid) */
const ACID_SRC = `
const vec3 ACID_MIST = vec3(0.38, 0.72, 0.12);
const vec3 ACID_HOT = vec3(0.75, 1.0, 0.35);
const vec3 ACID_GLOW = vec3(0.35, 0.95, 0.1);
const vec2 SUN_AT = vec2(0.1, 0.35);      // the sun in the painting (as SUN)
const float ACID_EACH = 0.3;              // one click's share of the full poison
const float ACID_UP = 0.35;               // the poison hugs the valley: less far upward
// how poisoned the air is at uv (a: xy painting uv where clicked, z age s, w its strength
// now — clicks added up, fading as it clears): spreading out with a ragged edge
// up: how far it reaches upward compared to sideways (1: round)
float acidAir(vec2 uv, vec4 a, float n, float up) {
    if (a.z < 0.0 || a.w <= 0.0) return 0.0;
    vec2 dv = (uv - a.xy) * vec2(uImgAspect, 1.0);
    if (dv.y < 0.0) dv.y /= up;
    float d = length(dv);
    float reach = 0.5 * (1.0 - exp(-a.z * 0.7)) * (0.55 + 0.45 * min(a.w, 1.0));
    float edge = d / max(reach, 0.001) + (n - 0.5) * 0.7;
    return smoothstep(1.0, 0.45, edge) * smoothstep(0.0, 0.8, a.z) * a.w;
}
// the beacon's flicker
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
const COMP_FRAG = `
precision highp float;
varying vec2 vUv;
uniform sampler2D uBase;
uniform sampler2D uDepth;
uniform sampler2D uFog;    // pass 1 (premultiplied; GL rows run bottom-up)
uniform vec2 uRes;
uniform float uImgAspect;
uniform vec2 uCam;
uniform vec4 uFlash;       // lightning: x (painting uv), age s, on (0/1), seed
uniform vec2 uFlashTo;     // …where it strikes: y (painting uv), the depth there
uniform sampler2D uFront;  // R: the treed ridge in front (where snow can lie)
uniform vec4 uSnow[8];     // snow from clicks on the ridge: xy painting uv, z age s (< 0: none), w seed
uniform float uSnowMelt[8]; // …and the time since it was last fed (melting runs on this)
uniform float uTime;
uniform sampler2D uData;   // B: the castle (lit by the beacon)
uniform vec4 uAcid[6];     // as the fog pass: poisoned air
uniform vec4 uGold[6];     // …and golden air (the same spreading, its own look)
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
${ACID_SRC}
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
            // down to where it strikes (into the mountains, or behind the ridges)
            float behind = 1.0 - smoothstep(uFlashTo.y + 0.02, uFlashTo.y + 0.07, dep);
            float reach = smoothstep(uFlashTo.x + 0.012, uFlashTo.x - 0.01, y);
            float bolt = (exp(-d * d / 0.0000045) + 0.3 * exp(-d / 0.007)) * behind * reach;
            col += vec3(0.92, 0.94, 1.0) * bolt * 1.4;
        }
        // the fog catches it from within
        fog.rgb += vec3(0.7, 0.76, 0.98) * f * fog.a * (0.3 + 0.7 * near) * 0.55;
    }
    // snow on the ridge in front. A click starts a snowfall over the whole ridge (thickest
    // around the click); it settles as a dusting first, then grows into caps and pads on what
    // faces up — the ridge's crest first — leaving dark undersides and gaps; tinted by the
    // evening (warm toward the sun, blue in shade); it melts away after a while.
    float level = 0.0;     // how much snow has settled here (0 … 1)
    float flakes = 0.0;
    vec2 asp2 = vec2(uImgAspect, 1.0);
    for (int i = 0; i < 8; i++) {
        vec4 sn = uSnow[i];
        float ma = uSnowMelt[i];
        if (sn.z < 0.0 || ma > 22.0) continue;
        float dx = (s.x - sn.x) * uImgAspect;
        float where = 1.0;                                          // (evenly over the whole ridge — try)
        float settled = 1.0 - exp(-sn.z * 0.28);                    // builds up over some seconds
        float melt = 1.0 - smoothstep(10.0, 20.0, ma + (fbm4(s * 14.0 + sn.w) - 0.5) * 5.0);
        level = max(level, where * settled * melt);
        // flakes falling while it snows (the first seconds after a click or a feed)
        // (fading in only when it begins: a feed keeps it going without a gap)
        float fall = (1.0 - smoothstep(3.5, 7.0, ma)) * smoothstep(0.0, 0.4, sn.z);
        if (fall > 0.0) {
            vec2 sp = vUv * vec2(uRes.x / uRes.y, 1.0);
            // (only over the ridge where it settles, and just above it)
            float zone = max(max(texture2D(uFront, s).r, texture2D(uFront, s + vec2(0.0, 0.035)).r * 0.8), texture2D(uFront, s + vec2(0.0, 0.08)).r * 0.45);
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
    float onRidge = texture2D(uFront, s).r;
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
    {
        vec2 asp3 = vec2(uImgAspect, 1.0);
        float n = fbm4(s * asp3 * 5.0 + vec2(uTime * 0.025, 0.0));
        float gold = 0.0;
        for (int i = 0; i < 6; i++) gold += acidAir(s, uGold[i], n, 1.0) * ACID_EACH;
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
    // between), thin veils wavering in it, a few glowing spores drifting
    {
        vec2 asp3 = vec2(uImgAspect, 1.0);
        float n = fbm4(s * asp3 * 6.0 + vec2(uTime * 0.03, 0.0));
        float poison = 0.0;
        // (each click adds a little: it takes several to turn it fully green)
        for (int i = 0; i < 6; i++) poison += acidAir(s, uAcid[i], n, ACID_UP) * ACID_EACH;
        poison = min(poison, 1.0);
        if (poison > 0.002) {
            float dep = texture2D(uDepth, s).r;
            // (behind the treed ridge in front: none over it)
            float air = poison * (1.0 - 0.6 * smoothstep(0.2, 0.9, dep)) * (1.0 - texture2D(uFront, s).r);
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

    // the castle's windows: lit one by one, a warm flickering light behind each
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
const FOG_FRAG = `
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
${ACID_SRC}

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
    // poisoned air stains the fog in it
    float poison = 0.0;
    for (int i = 0; i < 6; i++) poison += acidAir(uv, uAcid[i], noise(uv * 7.0 + uTime * 0.05), ACID_UP) * ACID_EACH;
    poison = min(poison, 1.0);
    // golden air warms and brightens the fog in it
    float goldF = 0.0;
    for (int i = 0; i < 6; i++) goldF += acidAir(uv, uGold[i], noise(uv * 6.0 + uTime * 0.04), 1.0) * ACID_EACH;
    goldF = min(goldF, 1.0);
    if (goldF > 0.002) acc.rgb = mix(acc.rgb, acc.rgb * vec3(1.25, 1.03, 0.7) + vec3(0.07, 0.04, 0.0) * acc.a, goldF * 0.8);
    if (poison > 0.002) {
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

const IMG_ASPECT = 1920 / 1072;
/** the castle's windows (painting px of 1920×1072), in the order clicks light them (a fixed
 *  shuffle — the painted ones: tall tower, hall, spired tower, round tower; and slits) */
const WINDOWS: [number, number][] = [
    [1300, 443], [1396, 456], [1432, 482], [1325, 441], [1215, 453], [1249, 423.7], [1372, 486],
    [1325, 457], [1282.5, 443.7], [1345.7, 409.5], [1166, 478], [1332, 492], [1292, 443], [1255, 423.2],
];
/** …then fires on the towers' tops: x, y (painting px), size — the tall tower's first */
const TOWER_FIRES: [number, number, number][] = [
    [1353, 386, 1], [1219, 444, 0.65], [1340, 467, 0.7], [1169, 462, 0.6], [1322, 419, 0.6], [1506, 466, 0.6],
];
/** how long the castle stays lit after the last click on it (s) before it goes out, light by light */
const CASTLE_LIT_S = 25;
/** where the sun sits in the painting (image uv, y down) */
const SUN: [number, number] = [0.1, 0.35];

export interface MenuFog {
    el: HTMLCanvasElement;
    setLive(live: boolean): void;
}

/** the parallax camera's own slow drift, wider than high (image uv per unit of depth) */
function camAt(t: number): [number, number] {
    return [Math.sin(t * 0.11) * 0.0055 + Math.sin(t * 0.047 + 2) * 0.0018, Math.sin(t * 0.077 + 1.3) * 0.002];
}
/** how far the pointer turns the camera (at the screen's edge) */
const LOOK: [number, number] = [0.008, 0.004];

export function createMenuFog(
    urls: { base: string; data: string; front: string; depth: string },
    onReady: () => void,
): MenuFog | null {
    const canvas = document.createElement('canvas');
    canvas.className = 'm-fog';
    const gl = canvas.getContext('webgl', { premultipliedAlpha: true, alpha: false, antialias: false, depth: false, stencil: false });
    if (!gl) return null;
    const compile = (type: number, src: string): WebGLShader | null => {
        const sh = gl.createShader(type)!;
        gl.shaderSource(sh, src);
        gl.compileShader(sh);
        if (!gl.getShaderParameter(sh, gl.COMPILE_STATUS)) {
            console.warn('[menuFog]', gl.getShaderInfoLog(sh));
            return null;
        }
        return sh;
    };
    const link = (frag: string): WebGLProgram | null => {
        const vs = compile(gl.VERTEX_SHADER, VERT);
        const fs = compile(gl.FRAGMENT_SHADER, frag);
        if (!vs || !fs) return null;
        const prog = gl.createProgram()!;
        gl.attachShader(prog, vs);
        gl.attachShader(prog, fs);
        gl.linkProgram(prog);
        if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) {
            console.warn('[menuFog]', gl.getProgramInfoLog(prog));
            return null;
        }
        return prog;
    };
    const fogProg = link(FOG_FRAG);
    const compProg = link(COMP_FRAG);
    if (!fogProg || !compProg) return null;

    const buf = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, buf);
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW);
    for (const prog of [fogProg, compProg]) {
        const aPos = gl.getAttribLocation(prog, 'aPos');
        gl.enableVertexAttribArray(aPos);
        gl.vertexAttribPointer(aPos, 2, gl.FLOAT, false, 0, 0);
    }
    const U = (prog: WebGLProgram, name: string) => gl.getUniformLocation(prog, name);
    // texture units: 0 painting, 1 fog data, 2 front/mountains, 3 depth, 4 the fog pass
    gl.useProgram(fogProg);
    gl.uniform1f(U(fogProg, 'uImgAspect'), IMG_ASPECT);
    gl.uniform2f(U(fogProg, 'uSun'), SUN[0], SUN[1]);
    gl.uniform1i(U(fogProg, 'uBase'), 0);
    gl.uniform1i(U(fogProg, 'uData'), 1);
    gl.uniform1i(U(fogProg, 'uFront'), 2);
    gl.uniform1i(U(fogProg, 'uDepth'), 3);
    const fogU = { res: U(fogProg, 'uRes'), time: U(fogProg, 'uTime'), acid: U(fogProg, 'uAcid'), gold: U(fogProg, 'uGold'), fire: U(fogProg, 'uFire'), puff: U(fogProg, 'uPuff'), cam: U(fogProg, 'uCam'), fade: U(fogProg, 'uFade'), lamp: U(fogProg, 'uLamp') };
    gl.useProgram(compProg);
    gl.uniform1f(U(compProg, 'uImgAspect'), IMG_ASPECT);
    gl.uniform1i(U(compProg, 'uBase'), 0);
    gl.uniform1i(U(compProg, 'uDepth'), 3);
    gl.uniform1i(U(compProg, 'uFog'), 4);
    gl.uniform1i(U(compProg, 'uFront'), 2);
    gl.uniform1i(U(compProg, 'uData'), 1);
    const compU = { res: U(compProg, 'uRes'), cam: U(compProg, 'uCam'), flash: U(compProg, 'uFlash'), flashTo: U(compProg, 'uFlashTo'), snow: U(compProg, 'uSnow'), snowMelt: U(compProg, 'uSnowMelt'), time: U(compProg, 'uTime'), acid: U(compProg, 'uAcid'), gold: U(compProg, 'uGold'), fire: U(compProg, 'uFire'), win: U(compProg, 'uWin') };

    const params = (filter: number) => {
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, filter);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, filter);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    };
    let ready = 0;
    /** the depth map on the CPU too: a click on the sky (far) strikes lightning there */
    let depthPx: Uint8ClampedArray | null = null;
    let depthW = 0;
    let depthH = 0;
    const readDepth = (img: HTMLImageElement) => {
        const c = document.createElement('canvas');
        c.width = depthW = img.naturalWidth;
        c.height = depthH = img.naturalHeight;
        const g = c.getContext('2d', { willReadFrequently: true });
        if (!g) return;
        g.drawImage(img, 0, 0);
        depthPx = g.getImageData(0, 0, depthW, depthH).data;
    };
    /** …and the castle (B of the fog data): a click on it lights the beacon */
    let castlePx: Uint8ClampedArray | null = null;
    let castleW = 0;
    let castleH = 0;
    const readCastle = (img: HTMLImageElement) => {
        const c = document.createElement('canvas');
        c.width = castleW = img.naturalWidth;
        c.height = castleH = img.naturalHeight;
        const g = c.getContext('2d', { willReadFrequently: true });
        if (!g) return;
        g.drawImage(img, 0, 0);
        castlePx = g.getImageData(0, 0, castleW, castleH).data;
    };
    /** …and the mountains (B of the front image): lightning strikes into them */
    let frontPx: Uint8ClampedArray | null = null;
    let frontW = 0;
    let frontH = 0;
    const readFront = (img: HTMLImageElement) => {
        const c = document.createElement('canvas');
        c.width = frontW = img.naturalWidth;
        c.height = frontH = img.naturalHeight;
        const g = c.getContext('2d', { willReadFrequently: true });
        if (!g) return;
        g.drawImage(img, 0, 0);
        frontPx = g.getImageData(0, 0, frontW, frontH).data;
    };
    const frontAt = (x: number, y: number) =>
        frontPx ? frontPx[(Math.min(frontH - 1, Math.max(0, Math.floor(y * frontH))) * frontW + Math.min(frontW - 1, Math.max(0, Math.floor(x * frontW)))) * 4 + 2]! : 0;
    const texture = (unit: number, url: string) => {
        const tex = gl.createTexture();
        gl.activeTexture(gl.TEXTURE0 + unit);
        gl.bindTexture(gl.TEXTURE_2D, tex);
        gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, 1, 1, 0, gl.RGBA, gl.UNSIGNED_BYTE, new Uint8Array([0, 0, 0, 0]));
        params(gl.LINEAR);
        const img = new Image();
        img.onload = () => {
            if (unit === 3) readDepth(img);
            if (unit === 1) readCastle(img);
            if (unit === 2) readFront(img);
            gl.activeTexture(gl.TEXTURE0 + unit);
            gl.bindTexture(gl.TEXTURE_2D, tex);
            gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, img);
            if (++ready === 4) {
                draw();
                onReady();
            }
        };
        img.src = url;
    };
    texture(0, urls.base);
    texture(1, urls.data);
    texture(2, urls.front);
    texture(3, urls.depth);

    // the fog pass renders into this (half the canvas, capped)
    const fogTex = gl.createTexture();
    gl.activeTexture(gl.TEXTURE4);
    gl.bindTexture(gl.TEXTURE_2D, fogTex);
    params(gl.LINEAR);
    const fbo = gl.createFramebuffer();
    let fogW = 0;
    let fogH = 0;

    /** poisoned air from clicks in the top-left quarter: x, y (painting uv), start (s), depth there */
    /** …x, y, start, last fed (s), strength (clicks added up) */
    const acids: [number, number, number, number, number][] = [];
    const ACIDS = 6;
    /** most clicks that add up (× ACID_EACH in the shader: past full green it only lasts) */
    const ACID_MAX = 4;
    /** how much of it is left: whole for 5 s after the last click, then clearing by 11 s */
    const acidLeft = (a: [number, number, number, number, number], t: number) => {
        const k = Math.min(1, Math.max(0, (t - a[3] - 5) / 6));
        return 1 - k * k * (3 - 2 * k);
    };
    const acidData = new Float32Array(ACIDS * 4);
    /** golden air from clicks in the top-left quarter: the same as the poison */
    const golds: [number, number, number, number, number][] = [];
    const goldData = new Float32Array(ACIDS * 4);
    /** a click spreads air of a kind there — or thickens it, if into it (and makes it last) */
    const feedAir = (list: [number, number, number, number, number][], ax: number, ay: number, t: number) => {
        const near = list.find((a) => Math.hypot((ax - a[0]) * IMG_ASPECT, ay - a[1]) < 0.3 && acidLeft(a, t) > 0.1);
        if (near) {
            near[4] = Math.min(ACID_MAX, near[4] * acidLeft(near, t) + 1);
            near[3] = t;
            return;
        }
        if (list.length >= ACIDS) list.shift();
        list.push([ax, ay, t, t, 1]);
    };
    /** (speed: how fast it spreads — its age runs that much faster for the shader) */
    const airData = (list: [number, number, number, number, number][], out: Float32Array, t: number, speed = 1) => {
        for (let i = list.length - 1; i >= 0; i--) if (acidLeft(list[i]!, t) <= 0) list.splice(i, 1);
        for (let i = 0; i < ACIDS; i++) {
            const a = list[i];
            out.set(a ? [a[0], a[1], (t - a[2]) * speed, a[4] * acidLeft(a, t)] : [0, 0, -1, 0], i * 4);
        }
    };
    /** fog made by clicks: x, y (painting uv), start (s), depth there */
    const puffs: [number, number, number, number][] = [];
    const PUFFS = 12;
    const puffData = new Float32Array(PUFFS * 4);
    /** the castle's lights — its windows, then its tower fires: when each was lit and put out
     *  (null: not), and when the castle was last clicked */
    const lights: { on: number; off: number | null }[] = [];
    const LIGHTS = WINDOWS.length + TOWER_FIRES.length;
    let castleClicked = -1e9;
    let lastOut = 0;
    const winData = new Float32Array(WINDOWS.length * 3);
    const fireData = new Float32Array(TOWER_FIRES.length * 4);
    /** the last lightning: x (painting uv), start (s), seed */
    /** a strike: x, start, seed, y and depth where it hits */
    let flash: [number, number, number, number, number] | null = null;
    /** snow from clicks on the ridge in front: x, y (painting uv), start (s), seed, last fed (s) */
    const snows: [number, number, number, number, number][] = [];
    const SNOWS = 8;
    const snowData = new Float32Array(SNOWS * 4);
    const snowMelt = new Float32Array(SNOWS);
    /** the pointer (canvas uv), the camera's turn toward it and the lantern, both eased */
    const pointer = { x: 0.5, y: 0.5, inside: false };
    const look = { x: 0, y: 0, lamp: 0, at: 0 };
    let lastCam: [number, number] = [0, 0];
    /** canvas uv → painting uv (as the shaders' toImage) */
    const toImage = (cx: number, cy: number): [number, number] => {
        const ca = canvas.width / Math.max(1, canvas.height);
        let x = cx;
        let y = cy;
        if (ca > IMG_ASPECT) y = 0.5 + (y - 0.5) * (IMG_ASPECT / ca);
        else x = 0.5 + (x - 0.5) * (ca / IMG_ASPECT);
        return [0.5 + (x - 0.5) * 0.975, 0.5 + (y - 0.5) * 0.975];
    };
    const t0 = performance.now();
    let live = false;
    let raf = 0;
    /** when the menu last came up: the fog gathers from there (FADE_S) */
    let shownAt = 0;
    const FADE_S = 8;
    const now = () => (performance.now() - t0) / 1000;
    /** client px → canvas uv (the canvas sits in the backdrop layer: its rect is where it shows) */
    const toCanvas = (cx: number, cy: number): [number, number] | null => {
        const r = canvas.getBoundingClientRect();
        if (r.width <= 0) return null;
        return [(cx - r.left) / r.width, (cy - r.top) / r.height];
    };
    window.addEventListener(
        'pointerdown',
        (e) => {
            if (!live) return;
            const c = toCanvas(e.clientX, e.clientY);
            if (!c) return;
            const [ix, iy0] = toImage(c[0], c[1]);
            const depthAt = (x: number, y: number) =>
                depthPx
                    ? depthPx[(Math.min(depthH - 1, Math.max(0, Math.floor(y * depthH))) * depthW + Math.min(depthW - 1, Math.max(0, Math.floor(x * depthW)))) * 4]! / 255
                    : 0.5;
            const iy = iy0;
            const dpt = depthAt(ix, iy);
            // the castle: each click lights one more window, then a fire on a tower (fire melts snow)
            const cx = ix - lastCam[0] * (0.36 - 0.5);
            const cy = iy - lastCam[1] * (0.36 - 0.5);
            const onCastle = castlePx
                ? castlePx[(Math.min(castleH - 1, Math.max(0, Math.floor(cy * castleH))) * castleW + Math.min(castleW - 1, Math.max(0, Math.floor(cx * castleW)))) * 4 + 2]! > 128
                : false;
            if (onCastle && cy < 0.5) {
                const t = now();
                castleClicked = t;
                // (one going out comes back on first)
                const going = lights.findIndex((l) => l.off !== null);
                if (going >= 0) lights.length = going;
                // three clicks light all the windows, three more set all the towers burning — each
                // click a group, coming on one after another
                const inWindows = lights.length < WINDOWS.length;
                const group = inWindows ? Math.ceil(WINDOWS.length / 3) : Math.ceil(TOWER_FIRES.length / 3);
                const end = Math.min(inWindows ? WINDOWS.length : LIGHTS, lights.length + group);
                for (let j = 0; lights.length < end; j++) lights.push({ on: t + j * (inWindows ? 0.22 : 0.5), off: null });
                if (lights.length > WINDOWS.length) for (const sn of snows) sn[4] = Math.min(sn[4], t - 8);
                return;
            }
            // a click on the treed ridge in front: snow falls there and spreads over it
            if (dpt > 0.8) {
                const t = now();
                const sx = ix - lastCam[0] * (dpt - 0.5);
                const sy = iy - lastCam[1] * (dpt - 0.5);
                // into snow already lying: it's fed (melting starts over), not begun again
                // (a snowfall covers the whole ridge: one near enough is the same one)
                const inside = snows.find((sn) => t - sn[4] < 14); // (it snows evenly everywhere: any is the one)
                if (inside) {
                    inside[4] = t;
                    return;
                }
                if (snows.length >= SNOWS) {
                    // full: the one furthest gone makes room
                    let worst = 0;
                    for (let i = 1; i < snows.length; i++) if (snows[i]![4] < snows[worst]![4]) worst = i;
                    snows.splice(worst, 1);
                }
                snows.push([sx, sy, t, Math.random() * 50, t]);
                return;
            }
            // the left half: golden summer air up top, poisoned air in the valley below
            // (where the camera has the land now: back out of its shift)
            if (c[0] < 0.5) {
                feedAir(c[1] < 0.5 ? golds : acids, ix - lastCam[0] * (dpt - 0.5), iy - lastCam[1] * (dpt - 0.5), now());
                return;
            }
            if (iy < 0.42 && dpt < 0.16) {
                // the sky (elsewhere): lightning there, behind the mountains
                flash = [ix, now(), Math.random() * 100, 0.42, 0.13];
                return;
            }
            // the mountains top right: it strikes into them where clicked
            const fr = frontAt(ix, iy);
            if (c[0] >= 0.5 && iy < 0.5 && fr > 128 && dpt < 0.5) {
                // (like the sky: it comes down there and vanishes behind them)
                flash = [ix, now(), Math.random() * 100, 0.42, 0.13];
                return;
            }
            // the land: fog rises there (where the camera has the land now: back out of its shift)
            puffs.push([ix - lastCam[0] * (dpt - 0.5), iy - lastCam[1] * (dpt - 0.5), now(), dpt]);
            if (puffs.length > PUFFS) puffs.shift();
        },
        true,
    );
    window.addEventListener(
        'pointermove',
        (e) => {
            const c = toCanvas(e.clientX, e.clientY);
            if (!c) return;
            pointer.x = c[0];
            pointer.y = c[1];
            pointer.inside = true;
        },
        { passive: true },
    );
    document.documentElement.addEventListener('pointerleave', () => (pointer.inside = false));
    window.addEventListener('blur', () => (pointer.inside = false));
    const size = () => {
        const dpr = Math.min(window.devicePixelRatio || 1, 2);
        let w = canvas.clientWidth * dpr;
        let h = canvas.clientHeight * dpr;
        // the painting at up to ~4 MP; the fog at half that size, up to ~0.9 MP
        const k = Math.min(1, Math.sqrt(4e6 / Math.max(1, w * h)));
        w = Math.max(1, Math.round(w * k));
        h = Math.max(1, Math.round(h * k));
        if (canvas.width !== w || canvas.height !== h) {
            canvas.width = w;
            canvas.height = h;
        }
        const f = Math.min(0.5, Math.sqrt(0.9e6 / (w * h)));
        const fw = Math.max(1, Math.round(w * f));
        const fh = Math.max(1, Math.round(h * f));
        if (fw !== fogW || fh !== fogH) {
            fogW = fw;
            fogH = fh;
            gl!.activeTexture(gl!.TEXTURE4);
            gl!.bindTexture(gl!.TEXTURE_2D, fogTex);
            gl!.texImage2D(gl!.TEXTURE_2D, 0, gl!.RGBA, fw, fh, 0, gl!.RGBA, gl!.UNSIGNED_BYTE, null);
            gl!.bindFramebuffer(gl!.FRAMEBUFFER, fbo);
            gl!.framebufferTexture2D(gl!.FRAMEBUFFER, gl!.COLOR_ATTACHMENT0, gl!.TEXTURE_2D, fogTex, 0);
            gl!.bindFramebuffer(gl!.FRAMEBUFFER, null);
        }
    };
    function draw(): void {
        if (ready < 4 || gl!.isContextLost()) return;
        size();
        const t = now();
        // ease the camera's turn toward the pointer and the lantern
        const dt = Math.min(0.1, Math.max(0, t - look.at));
        look.at = t;
        const tx = pointer.inside ? (pointer.x - 0.5) * 2 : 0;
        const ty = pointer.inside ? (pointer.y - 0.5) * 2 : 0;
        const ease = 1 - Math.exp(-dt * 2.2);
        look.x += (tx - look.x) * ease;
        look.y += (ty - look.y) * ease;
        look.lamp += ((pointer.inside ? 1 : 0) - look.lamp) * (1 - Math.exp(-dt * 3));
        const drift = camAt(t);
        // looking right shows a little more of what's right: the near land slides left
        const cam: [number, number] = [drift[0] - look.x * LOOK[0], drift[1] - look.y * LOOK[1]];
        // pass 1: the fog, into its texture
        gl!.bindFramebuffer(gl!.FRAMEBUFFER, fbo);
        gl!.viewport(0, 0, fogW, fogH);
        gl!.useProgram(fogProg);
        gl!.uniform2f(fogU.res, canvas.width, canvas.height); // (the shape of the view, not the pass)
        gl!.uniform1f(fogU.time, t + 40);
        gl!.uniform2f(fogU.cam, cam[0], cam[1]);
        // starts at a fifth and thickens over FADE_S (eased)
        const k = Math.min(1, Math.max(0, (t - shownAt) / FADE_S));
        gl!.uniform1f(fogU.fade, 0.2 + 0.8 * k * k * (3 - 2 * k));
        lastCam = cam;
        airData(acids, acidData, t);
        airData(golds, goldData, t, 2.5); // (light spreads quicker)
        gl!.uniform4fv(fogU.acid, acidData);
        gl!.uniform4fv(fogU.gold, goldData);
        while (puffs.length && t - puffs[0]![2] > 11) puffs.shift();
        for (let i = 0; i < PUFFS; i++) {
            const p = puffs[i];
            puffData.set(p ? [p[0], p[1], t - p[2], p[3]] : [0, 0, -1, 0], i * 4);
        }
        gl!.uniform4fv(fogU.puff, puffData);
        // left alone, the castle goes dark again: the last lit first, one every 0.8 s
        if (t - castleClicked > CASTLE_LIT_S && t - lastOut > 0.8) {
            for (let i = lights.length - 1; i >= 0; i--) {
                if (lights[i]!.off === null) {
                    lights[i]!.off = t;
                    lastOut = t;
                    break;
                }
            }
        }
        while (lights.length && lights[lights.length - 1]!.off !== null && t - lights[lights.length - 1]!.off! > 3) lights.pop();
        /** how lit light i is: windows come on in 0.4 s, fires catch over 1.5 s; out over 0.6 / 3 s */
        const lit = (i: number, inS: number, outS: number) => {
            const l = lights[i];
            if (!l) return 0;
            const up = Math.min(1, Math.max(0, (t - l.on) / inS));
            return l.off === null ? up : up * Math.max(0, 1 - (t - l.off) / outS);
        };
        for (let i = 0; i < WINDOWS.length; i++) winData.set([WINDOWS[i]![0] / 1920, WINDOWS[i]![1] / 1072, lit(i, 0.4, 0.6)], i * 3);
        for (let i = 0; i < TOWER_FIRES.length; i++) {
            const f = TOWER_FIRES[i]!;
            fireData.set([f[0] / 1920, f[1] / 1072, lit(WINDOWS.length + i, 1.5, 3), f[2]], i * 4);
        }
        gl!.uniform4fv(fogU.fire, fireData);
        gl!.uniform3f(fogU.lamp, pointer.x, pointer.y, look.lamp);
        gl!.clearColor(0, 0, 0, 0);
        gl!.clear(gl!.COLOR_BUFFER_BIT);
        gl!.drawArrays(gl!.TRIANGLES, 0, 3);
        // pass 2: the painting through the parallax, the fog over it
        gl!.bindFramebuffer(gl!.FRAMEBUFFER, null);
        gl!.viewport(0, 0, canvas.width, canvas.height);
        gl!.useProgram(compProg);
        gl!.uniform2f(compU.res, canvas.width, canvas.height);
        gl!.uniform2f(compU.cam, cam[0], cam[1]);
        if (flash && t - flash[1] > 1.5) flash = null;
        gl!.uniform4f(compU.flash, flash ? flash[0] : 0, flash ? t - flash[1] : 0, flash ? 1 : 0, flash ? flash[2] : 0);
        gl!.uniform2f(compU.flashTo, flash ? flash[3] : 0.42, flash ? flash[4] : 0.13);
        for (let i = snows.length - 1; i >= 0; i--) if (t - snows[i]![4] > 22) snows.splice(i, 1);
        for (let i = 0; i < SNOWS; i++) {
            const sn = snows[i];
            snowData.set(sn ? [sn[0], sn[1], t - sn[2], sn[3]] : [0, 0, -1, 0], i * 4);
            snowMelt[i] = sn ? t - sn[4] : 99;
        }
        gl!.uniform4fv(compU.snow, snowData);
        gl!.uniform1fv(compU.snowMelt, snowMelt);
        gl!.uniform1f(compU.time, t);
        gl!.uniform4fv(compU.acid, acidData);
        gl!.uniform4fv(compU.gold, goldData);
        gl!.uniform4fv(compU.fire, fireData);
        gl!.uniform3fv(compU.win, winData);
        gl!.drawArrays(gl!.TRIANGLES, 0, 3);
    }
    const loop = () => {
        raf = 0;
        if (!live || document.hidden) return;
        draw();
        raf = requestAnimationFrame(loop);
    };
    const start = () => {
        if (live && !raf) raf = requestAnimationFrame(loop);
    };
    document.addEventListener('visibilitychange', start);
    new ResizeObserver(() => draw()).observe(canvas);

    return {
        el: canvas,
        setLive(on: boolean) {
            if (on && !live) shownAt = now();
            live = on;
            if (on) start();
            else if (raf) {
                cancelAnimationFrame(raf);
                raf = 0;
            }
        },
    };
}
