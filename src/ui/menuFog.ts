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
 *   strikes behind the mountains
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
uniform sampler2D uFront;  // R: the treed ridge in front (where snow can lie)
uniform vec4 uSnow[8];     // snow from clicks on the ridge: xy painting uv, z age s (< 0: none), w seed
uniform float uSnowMelt[8]; // …and the time since it was last fed (melting runs on this)
uniform float uTime;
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
            float behind = 1.0 - smoothstep(0.13, 0.2, dep);
            float reach = smoothstep(0.46, 0.34, y);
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
            float zone = smoothstep(0.3, 0.5, s.y);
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
uniform vec4 uPuff[12];    // fog made by a click: xy painting uv, z age s (< 0: none), w the depth there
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
/** where the sun sits in the painting (image uv, y down) */
const SUN: [number, number] = [0.1, 0.35];

export interface MenuFog {
    el: HTMLCanvasElement;
    setLive(live: boolean): void;
}

/** the parallax camera's own slow drift, wider than high (image uv per unit of depth) */
function camAt(t: number): [number, number] {
    return [Math.sin(t * 0.11) * 0.009 + Math.sin(t * 0.047 + 2) * 0.003, Math.sin(t * 0.077 + 1.3) * 0.0035];
}
/** how far the pointer turns the camera (at the screen's edge) */
const LOOK: [number, number] = [0.014, 0.007];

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
    const fogU = { res: U(fogProg, 'uRes'), time: U(fogProg, 'uTime'), puff: U(fogProg, 'uPuff'), cam: U(fogProg, 'uCam'), fade: U(fogProg, 'uFade'), lamp: U(fogProg, 'uLamp') };
    gl.useProgram(compProg);
    gl.uniform1f(U(compProg, 'uImgAspect'), IMG_ASPECT);
    gl.uniform1i(U(compProg, 'uBase'), 0);
    gl.uniform1i(U(compProg, 'uDepth'), 3);
    gl.uniform1i(U(compProg, 'uFog'), 4);
    gl.uniform1i(U(compProg, 'uFront'), 2);
    const compU = { res: U(compProg, 'uRes'), cam: U(compProg, 'uCam'), flash: U(compProg, 'uFlash'), snow: U(compProg, 'uSnow'), snowMelt: U(compProg, 'uSnowMelt'), time: U(compProg, 'uTime') };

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
    const texture = (unit: number, url: string) => {
        const tex = gl.createTexture();
        gl.activeTexture(gl.TEXTURE0 + unit);
        gl.bindTexture(gl.TEXTURE_2D, tex);
        gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, 1, 1, 0, gl.RGBA, gl.UNSIGNED_BYTE, new Uint8Array([0, 0, 0, 0]));
        params(gl.LINEAR);
        const img = new Image();
        img.onload = () => {
            if (unit === 3) readDepth(img);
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

    /** fog made by clicks: x, y (painting uv), start (s), depth there */
    const puffs: [number, number, number, number][] = [];
    const PUFFS = 12;
    const puffData = new Float32Array(PUFFS * 4);
    /** the last lightning: x (painting uv), start (s), seed */
    let flash: [number, number, number] | null = null;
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
            if (iy < 0.42 && dpt < 0.16) {
                // the sky: lightning there, behind the mountains
                flash = [ix, now(), Math.random() * 100];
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
        while (puffs.length && t - puffs[0]![2] > 11) puffs.shift();
        for (let i = 0; i < PUFFS; i++) {
            const p = puffs[i];
            puffData.set(p ? [p[0], p[1], t - p[2], p[3]] : [0, 0, -1, 0], i * 4);
        }
        gl!.uniform4fv(fogU.puff, puffData);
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
        for (let i = snows.length - 1; i >= 0; i--) if (t - snows[i]![4] > 22) snows.splice(i, 1);
        for (let i = 0; i < SNOWS; i++) {
            const sn = snows[i];
            snowData.set(sn ? [sn[0], sn[1], t - sn[2], sn[3]] : [0, 0, -1, 0], i * 4);
            snowMelt[i] = sn ? t - sn[4] : 99;
        }
        gl!.uniform4fv(compU.snow, snowData);
        gl!.uniform1fv(compU.snowMelt, snowMelt);
        gl!.uniform1f(compU.time, t);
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
