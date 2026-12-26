/**
 * The menu scene: the painting drawn live in WebGL on its own canvas (inside the backdrop's
 * zoom layer), with fog over it and effects to click — shaders in menuSceneShaders.ts.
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
 * - pointer (mouse): the camera turns a little toward it (look around), and it carries a
 *   lantern that lights the fog near it warm
 * - clicks (not on the menu's UI), by where they land: the sky and the mountains top right —
 *   lightning behind them; the treed ridge in front — it snows there and settles (and melts);
 *   the castle — three clicks light its windows, three more set fires on its towers (flames,
 *   sparks, smoke, their light; fire melts snow); top left — the air turns golden (a summer
 *   evening: warm light, sun rays, golden dust); the valley bottom left — it's poisoned (sickly
 *   green, veils, glowing spores); anywhere else on the land — fog rises there
 *
 * - parallax: the painting itself is drawn here too, through a depth map
 *   (menu-depth.png): a slowly drifting camera shifts near land more than far, fake 3D;
 *   each fog layer shifts at its own depth
 *
 * Two passes: the fog at half resolution into a texture, then the painting at full
 * resolution with the fog over it. Only on UI effects "high" (see createMenuBackdrop);
 * runs only while the menu shows.
 */

import { COMP_FRAG, FOG_FRAG, VERT } from './menuSceneShaders';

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

export interface MenuScene {
    el: HTMLCanvasElement;
    setLive(live: boolean): void;
}

/** the parallax camera's own slow drift, wider than high (image uv per unit of depth) */
function camAt(t: number): [number, number] {
    return [Math.sin(t * 0.11) * 0.0055 + Math.sin(t * 0.047 + 2) * 0.0018, Math.sin(t * 0.077 + 1.3) * 0.002];
}
/** how far the pointer turns the camera (at the screen's edge) */
const LOOK: [number, number] = [0.008, 0.004];

/** what a click may land on without being meant for the scene: the menu's own UI */
const UI_TARGET = '.mechili-menu-chrome, .mechili-version, .mechili-dialog-fade, button, a, input, select, textarea, label, [role="dialog"]';

/**
 * onReady: its first frame is drawn (the painted fallback may go); onLost: its WebGL context
 * is gone (a driver reset, a GPU switch) — it draws nothing more, the fallback must come back.
 */
export function createMenuScene(
    urls: { base: string; data: string; front: string; depth: string },
    onReady: () => void,
    onLost: () => void,
): MenuScene | null {
    const canvas = document.createElement('canvas');
    canvas.className = 'm-fog';
    const gl = canvas.getContext('webgl', { premultipliedAlpha: true, alpha: false, antialias: false, depth: false, stencil: false });
    if (!gl) return null;
    canvas.addEventListener('webglcontextlost', () => {
        live = false;
        if (raf) cancelAnimationFrame(raf);
        raf = 0;
        onLost();
    });
    // the shaders compile in the background where the browser can (KHR_parallel_shader_compile):
    // a big program compiled at once stalls the page for a moment; until both are done the
    // painted backdrop simply stays
    const parallel = gl.getExtension('KHR_parallel_shader_compile') as { COMPLETION_STATUS_KHR: number } | null;
    const build = (frag: string): { prog: WebGLProgram; vs: WebGLShader; fs: WebGLShader } => {
        const shader = (type: number, src: string) => {
            const sh = gl.createShader(type)!;
            gl.shaderSource(sh, src);
            gl.compileShader(sh);
            return sh;
        };
        const vs = shader(gl.VERTEX_SHADER, VERT);
        const fs = shader(gl.FRAGMENT_SHADER, frag);
        const prog = gl.createProgram()!;
        gl.attachShader(prog, vs);
        gl.attachShader(prog, fs);
        gl.linkProgram(prog);
        return { prog, vs, fs };
    };
    const fogBuilt = build(FOG_FRAG);
    const compBuilt = build(COMP_FRAG);
    const fogProg = fogBuilt.prog;
    const compProg = compBuilt.prog;
    const linked = (b: { prog: WebGLProgram; vs: WebGLShader; fs: WebGLShader }) => {
        if (gl.getProgramParameter(b.prog, gl.LINK_STATUS)) return true;
        console.warn('[menuScene]', gl.getShaderInfoLog(b.vs), gl.getShaderInfoLog(b.fs), gl.getProgramInfoLog(b.prog));
        return false;
    };
    const fogUniforms = (prog: WebGLProgram) => {
        const U = (name: string) => gl.getUniformLocation(prog, name);
        gl.useProgram(prog);
        gl.uniform1f(U('uImgAspect'), IMG_ASPECT);
        gl.uniform2f(U('uSun'), SUN[0], SUN[1]);
        gl.uniform1i(U('uBase'), 0);
        gl.uniform1i(U('uData'), 1);
        gl.uniform1i(U('uFront'), 2);
        gl.uniform1i(U('uDepth'), 3);
        return { res: U('uRes'), time: U('uTime'), acid: U('uAcid'), gold: U('uGold'), airOn: U('uAirOn'), fire: U('uFire'), puff: U('uPuff'), cam: U('uCam'), fade: U('uFade'), lamp: U('uLamp') };
    };
    const compUniforms = (prog: WebGLProgram) => {
        const U = (name: string) => gl.getUniformLocation(prog, name);
        gl.useProgram(prog);
        gl.uniform1f(U('uImgAspect'), IMG_ASPECT);
        gl.uniform1i(U('uBase'), 0);
        gl.uniform1i(U('uData'), 1);
        gl.uniform1i(U('uFront'), 2);
        gl.uniform1i(U('uDepth'), 3);
        gl.uniform1i(U('uFog'), 4);
        return { res: U('uRes'), cam: U('uCam'), flash: U('uFlash'), snow: U('uSnow'), time: U('uTime'), acid: U('uAcid'), gold: U('uGold'), airOn: U('uAirOn'), fire: U('uFire'), win: U('uWin') };
    };
    // texture units: 0 painting, 1 fog data, 2 front/mountains, 3 depth, 4 the fog pass
    let fogU = null as unknown as ReturnType<typeof fogUniforms>;
    let compU = null as unknown as ReturnType<typeof compUniforms>;
    const buf = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, buf);
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW);
    /** both programs done (polled each frame while the browser compiles them) */
    const whenCompiled = () => {
        if (gl.isContextLost()) return;
        if (parallel && !(gl.getProgramParameter(fogProg, parallel.COMPLETION_STATUS_KHR) && gl.getProgramParameter(compProg, parallel.COMPLETION_STATUS_KHR))) {
            requestAnimationFrame(whenCompiled);
            return;
        }
        if (!linked(fogBuilt) || !linked(compBuilt)) {
            onLost(); // (the painted backdrop stays)
            return;
        }
        for (const prog of [fogProg, compProg]) {
            const aPos = gl.getAttribLocation(prog, 'aPos');
            gl.enableVertexAttribArray(aPos);
            gl.vertexAttribPointer(aPos, 2, gl.FLOAT, false, 0, 0);
        }
        fogU = fogUniforms(fogProg);
        compU = compUniforms(compProg);
        oneReady();
    };
    // (never at once: a failure reported before this returns would find no scene to drop)
    requestAnimationFrame(whenCompiled);

    const params = (filter: number) => {
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, filter);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, filter);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    };
    /** the four images and the two programs: all there, the first frame is drawn */
    let ready = 0;
    const oneReady = () => {
        if (++ready === 5) {
            draw();
            onReady();
        }
    };
    /** a data image on the CPU too, to route clicks: its pixels and size (null: not loaded) */
    type Pixels = { px: Uint8ClampedArray; w: number; h: number } | null;
    const readPixels = (img: HTMLImageElement): Pixels => {
        const c = document.createElement('canvas');
        c.width = img.naturalWidth;
        c.height = img.naturalHeight;
        const g = c.getContext('2d', { willReadFrequently: true });
        if (!g) return null;
        g.drawImage(img, 0, 0);
        return { px: g.getImageData(0, 0, c.width, c.height).data, w: c.width, h: c.height };
    };
    /** a channel of it at painting uv (0 … 1; `none` while it isn't loaded) */
    const sample = (p: Pixels, x: number, y: number, channel: number, none: number) => {
        if (!p) return none;
        const ix = Math.min(p.w - 1, Math.max(0, Math.floor(x * p.w)));
        const iy = Math.min(p.h - 1, Math.max(0, Math.floor(y * p.h)));
        return p.px[(iy * p.w + ix) * 4 + channel]! / 255;
    };
    /** depth (sky far, the ridge in front near), the castle (fog data B), the mountains (front B) */
    let depthPx: Pixels = null;
    let castlePx: Pixels = null;
    let frontPx: Pixels = null;
    const texture = (unit: number, url: string) => {
        const tex = gl.createTexture();
        gl.activeTexture(gl.TEXTURE0 + unit);
        gl.bindTexture(gl.TEXTURE_2D, tex);
        gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, 1, 1, 0, gl.RGBA, gl.UNSIGNED_BYTE, new Uint8Array([0, 0, 0, 0]));
        params(gl.LINEAR);
        const img = new Image();
        img.src = url;
        // decoded off the main thread first (an upload would decode it right there, a stall)
        img.decode().then(
            () => {
                if (gl.isContextLost()) return;
                if (unit === 3) depthPx = readPixels(img);
                if (unit === 1) castlePx = readPixels(img);
                if (unit === 2) frontPx = readPixels(img);
                gl.activeTexture(gl.TEXTURE0 + unit);
                gl.bindTexture(gl.TEXTURE_2D, tex);
                gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, img);
                oneReady();
            },
            () => console.warn('[menuScene] image failed', url), // (the painted backdrop stays)
        );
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

    /** poisoned air from clicks bottom left: x, y (painting uv), start, last fed (s), strength (clicks added up) */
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
    /** golden air from clicks top left: the same */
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
    let flash: [number, number, number] | null = null;
    /** the snowfall on the ridge in front (it covers all of it): start, last fed (s), seed */
    let snow: { start: number; fed: number; seed: number } | null = null;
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
            if (!live || e.button !== 0) return;
            // (a click on the menu's own UI is meant for it, not for the scene)
            if (e.target instanceof Element && e.target.closest(UI_TARGET)) return;
            const c = toCanvas(e.clientX, e.clientY);
            if (!c) return;
            const [ix, iy] = toImage(c[0], c[1]);
            const t = now();
            const dpt = sample(depthPx, ix, iy, 0, 0.5);
            /** the painting point at depth d clicked here (back out of the camera's shift) */
            const at = (d: number): [number, number] => [ix - lastCam[0] * (d - 0.5), iy - lastCam[1] * (d - 0.5)];
            // the castle: three clicks light its windows, three more set its towers burning — each
            // click a group, coming on one after another; fire melts snow
            const [cx, cy] = at(0.36);
            if (cy < 0.5 && sample(castlePx, cx, cy, 2, 0) > 0.5) {
                castleClicked = t;
                // (one going out comes back on first)
                const going = lights.findIndex((l) => l.off !== null);
                if (going >= 0) lights.length = going;
                const inWindows = lights.length < WINDOWS.length;
                const group = Math.ceil((inWindows ? WINDOWS.length : TOWER_FIRES.length) / 3);
                const end = Math.min(inWindows ? WINDOWS.length : LIGHTS, lights.length + group);
                for (let j = 0; lights.length < end; j++) lights.push({ on: t + j * (inWindows ? 0.22 : 0.5), off: null });
                if (snow && lights.length > WINDOWS.length) snow.fed = Math.min(snow.fed, t - 8);
                return;
            }
            // the treed ridge in front: it snows on all of it; into lying snow it's fed (snows on,
            // the melting starts over), not begun again
            if (dpt > 0.8) {
                if (snow && t - snow.fed < 14) snow.fed = t;
                else snow = { start: t, fed: t, seed: Math.random() * 50 };
                return;
            }
            // the left half: golden summer air up top, poisoned air in the valley below
            if (c[0] < 0.5) {
                const [ax, ay] = at(dpt);
                feedAir(c[1] < 0.5 ? golds : acids, ax, ay, t);
                return;
            }
            // the sky, and the mountains top right: lightning there, vanishing behind them
            const sky = iy < 0.42 && dpt < 0.16;
            const mountains = iy < 0.5 && dpt < 0.5 && sample(frontPx, ix, iy, 2, 0) > 0.5;
            if (sky || mountains) {
                flash = [ix, t, Math.random() * 100];
                return;
            }
            // the land: fog rises there
            const [px, py] = at(dpt);
            puffs.push([px, py, t, dpt]);
            if (puffs.length > PUFFS) puffs.shift();
        },
        true,
    );
    window.addEventListener(
        'pointermove',
        (e) => {
            // (the mouse only: a finger lifted leaves no pointer to look at or carry a lantern)
            if (e.pointerType !== 'mouse') return;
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
        if (ready < 5 || gl!.isContextLost()) return;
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
        const airOn: [number, number] = [golds.length ? 1 : 0, acids.length ? 1 : 0];
        gl!.uniform2f(fogU.airOn, airOn[0], airOn[1]);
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
        if (snow && t - snow.fed > 22) snow = null;
        gl!.uniform3f(compU.snow, snow ? t - snow.start : -1, snow ? t - snow.fed : 99, snow ? snow.seed : 0);
        gl!.uniform1f(compU.time, t);
        gl!.uniform4fv(compU.acid, acidData);
        gl!.uniform4fv(compU.gold, goldData);
        gl!.uniform2f(compU.airOn, airOn[0], airOn[1]);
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
