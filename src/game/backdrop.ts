import { BufferGeometry, Color, Float32BufferAttribute, Mesh, ShaderMaterial, Vector3 } from 'three';
import type { Biome } from './biome';

/**
 * What stands on the horizon of a landscape, beyond its ground: snowy peaks, table mountains, or
 * misty hills with a forest edge and ruins. Render-only: one draw, no texture. It follows the
 * camera like the sky, and takes its light from the sky's own colours.
 */
interface Layer {
    /** where its foot stands (wu from the camera), and how deep the slope goes back */
    radius: number;
    depth: number;
    columns: number;
    rows: number;
    /** 0..1: how much of the horizon's haze lies on it, everywhere; and how high the ground haze reaches (wu) */
    haze: number;
    mist: number;
    /** 0..1: how strongly beds of rock show in it, drawn per pixel */
    beds?: number;
    /** skyline height at `a` (0..1 round the horizon) */
    skyline: (a: number) => number;
    /** share of the skyline height reached at `t` (0 foot .. 1 crest), and the relief pushed back or forth (wu) */
    profile: (t: number) => number;
    relief: (a: number, t: number) => number;
    colour: (out: Color, a: number, y: number, top: number, steep: number) => void;
}

function hash(x: number, y: number): number {
    const s = Math.sin(x * 127.1 + y * 311.7) * 43758.5453;
    return s - Math.floor(s);
}

/** value noise that closes round the horizon: `a` 0..1, `cells` of it all round */
function ring(a: number, cells: number, row = 0): number {
    const x = (((a % 1) + 1) % 1) * cells;
    const i = Math.floor(x), j = Math.floor(row);
    const fx = x - i, fy = row - j;
    const u = fx * fx * (3 - 2 * fx), v = fy * fy * (3 - 2 * fy);
    const at = (p: number, q: number) => hash((p % cells) + cells * 0.37, q);
    return (at(i, j) * (1 - u) + at(i + 1, j) * u) * (1 - v) + (at(i, j + 1) * (1 - u) + at(i + 1, j + 1) * u) * v;
}

/** 0..1, sharp along its crests */
function ridged(a: number, cells: number, row = 0): number {
    const n = 1 - Math.abs(2 * ring(a, cells, row) - 1);
    return n * n;
}

const smooth = (from: number, to: number, x: number): number => {
    const t = Math.min(1, Math.max(0, (x - from) / (to - from)));
    return t * t * (3 - 2 * t);
};

const SNOW = new Color(0xeef3fb);
const COLD_ROCK = new Color(0x6d7c93);

function peaks(radius: number, height: number, haze: number, turn: number): Layer {
    const skyline = (a: number) => {
        const b = a + turn;
        return height * (0.3 + 0.42 * ring(b, 9) + 0.38 * ridged(b, 23) + 0.16 * ridged(b, 61) + 0.05 * ring(b, 140));
    };
    return {
        radius, depth: 190, columns: 360, rows: 11, haze, mist: 46, skyline,
        profile: (t) => 0.75 * t + 0.25 * t * t,
        // ribs and gullies run down from the crest
        relief: (a, t) => (70 * ridged(a + turn, 47, t * 1.6) + 34 * ridged(a + turn, 117, t * 3)) * Math.sin(Math.PI * Math.min(1, t * 1.05)),
        colour: (out, a, y, top, steep) => {
            const line = 30 + 46 * ring(a, 80);
            out.copy(COLD_ROCK).lerp(SNOW, smooth(line - 26, line + 34, y) * (1 - 0.8 * smooth(0.5, 0.95, steep)) + 0.12 * (y / top));
        },
    };
}

const RED_ROCK = [new Color(0xa3552f), new Color(0xb9713f)];
const DRY_SLOPE = new Color(0xa88250);

function mesas(radius: number, height: number, haze: number, turn: number): Layer {
    const cells = 19;
    return {
        radius, depth: 90, columns: 800, rows: 12, haze, mist: 20, beds: 1,
        skyline: (a) => {
            const b = a + turn;
            const table = smooth(0.52, 0.56, ring(b, cells) + 0.16 * (ring(b, 90) - 0.5));
            const butte = smooth(0.8, 0.84, ring(b, 41, 7.5));
            // the tops are worn into steps
            const tall = height * (0.5 + 0.16 * Math.round(3 * ring(b, 31, 2.5)) + 0.06 * ring(b, 170, 4.5));
            return 14 + 14 * ring(b, 17, 3.5) + Math.max(table * tall, butte * height * 0.7) + 2.5 * ring(b, 200, 1.5);
        },
        // scree below, then the wall, then the flat top
        profile: (t) => (t < 0.45 ? 0.42 * (t / 0.45) ** 1.4 : t < 0.9 ? 0.42 + (0.56 * (t - 0.45)) / 0.45 : 0.98 + 0.2 * (t - 0.9)),
        relief: (a, t) => 34 * ridged(a + turn, 150, t * 0.8) + (t > 0.45 && t < 0.9 ? -30 * (t - 0.45) : 0),
        colour: (out, a, y, top, steep) => {
            out.copy(RED_ROCK[0]!).lerp(RED_ROCK[1]!, ring(a, 60));
            // dark clefts down the wall
            out.multiplyScalar(1 - 0.45 * ridged(a, 190, y / 90) ** 3);
            out.lerp(DRY_SLOPE, 0.85 * (1 - smooth(0.3, 0.46, y / Math.max(top, 30))) + 0.25 * (1 - steep));
        },
    };
}

const FAR_HILL = new Color(0x4f6a5c);
const FIR = new Color(0x1f3a30);
const OLD_STONE = new Color(0x6a7068);

function hills(radius: number, height: number, haze: number, turn: number): Layer {
    return {
        radius, depth: 160, columns: 180, rows: 6, haze, mist: 34,
        skyline: (a) => height * (0.35 + 0.5 * ring(a + turn, 11) + 0.2 * ring(a + turn, 29)),
        profile: (t) => Math.sin((t * Math.PI) / 2),
        relief: (a, t) => 40 * ring(a + turn, 37, t * 2),
        colour: (out, a) => void out.copy(FAR_HILL).multiplyScalar(0.8 + 0.4 * ring(a, 50)),
    };
}

const FIRS = 760;
/** broken towers over the trees: where (0..1), half width, height */
const RUINS = [[0.07, 0.0052, 78], [0.081, 0.0028, 60], [0.36, 0.0042, 70], [0.63, 0.0055, 74], [0.641, 0.0026, 92], [0.86, 0.0038, 66]] as const;

function forestEdge(radius: number): Layer {
    const ruin = (a: number) => RUINS.find(([at, half]) => Math.abs((a % 1) - at) < half);
    return {
        radius, depth: 6, columns: FIRS * 4, rows: 2, haze: 0.2, mist: 40,
        skyline: (a) => {
            const wood = smooth(0.3, 0.55, ring(a, 14));
            // two rows of firs of all sizes, one standing in the gaps of the other
            const row = (shift: number) => {
                const x = (a % 1) * FIRS + shift, i = Math.floor(x), across = Math.abs(x - i - 0.5) * 2;
                return (12 + 16 * hash(i % FIRS, 5 + shift)) * (1 - 0.75 * across);
            };
            const fir = Math.max(row(0), row(0.5)) * (0.2 + 0.8 * wood);
            const tower = ruin(a);
            // the top is broken off, course by course
            return Math.max(8 + 26 * wood * ring(a, 90) + 8 * wood + fir, tower ? tower[2] * (0.8 + 0.2 * hash(Math.floor(a * FIRS * 3), 9)) : 0);
        },
        profile: (t) => t,
        relief: () => 0,
        colour: (out, a, y) => void (ruin(a) && y > 42 ? out.copy(OLD_STONE) : out.copy(FIR)).multiplyScalar(0.75 + 0.5 * hash(Math.floor((a % 1) * FIRS), 2)),
    };
}

const LAYERS: Record<Biome, readonly Layer[]> = {
    snowPass: [peaks(960, 400, 0.36, 0.31), peaks(780, 250, 0.1, 0)],
    steppe: [mesas(980, 235, 0.42, 0.4), mesas(800, 150, 0.12, 0)],
    marsh: [hills(960, 290, 0.6, 0), hills(860, 165, 0.36, 0.5), forestEdge(790)],
};

/** the tint of the haze, on top of the sky's brightness */
const AIR: Record<Biome, Color> = { snowPass: new Color(1.18, 1.28, 1.42), steppe: new Color(1.3, 1.12, 0.9), marsh: new Color(1.0, 1.18, 1.14) };

/** the farthest layer first: they are painted over one another, without depth */
function backdropGeometry(layers: readonly Layer[], turn: number, detail: number): BufferGeometry {
    const position: number[] = [], normal: number[] = [], colour: number[] = [], air: number[] = [], beds: number[] = [], index: number[] = [];
    const paint = new Color();
    for (const layer of layers) {
        const columns = layer.rows > 2 ? Math.round(layer.columns * detail) : layer.columns, { rows } = layer;
        const first = position.length / 3;
        const points: Vector3[] = [];
        for (let c = 0; c <= columns; c++) {
            const a = (c % columns) / columns, angle = (a + turn) * Math.PI * 2, top = layer.skyline(a);
            for (let r = 0; r <= rows; r++) {
                const t = r / rows, away = layer.radius + layer.depth * t + layer.relief(a, t);
                points.push(new Vector3(Math.cos(angle) * away, top * layer.profile(t), Math.sin(angle) * away));
            }
        }
        const at = (c: number, r: number) => points[((c + columns) % columns) * (rows + 1) + Math.min(rows, Math.max(0, r))]!;
        for (let c = 0; c <= columns; c++) {
            const a = (c % columns) / columns, top = layer.skyline(a);
            for (let r = 0; r <= rows; r++) {
                const p = points[c * (rows + 1) + r]!;
                const n = at(c + 1, r).clone().sub(at(c - 1, r)).cross(at(c, r + 1).clone().sub(at(c, r - 1))).normalize();
                // towards the middle of the map
                if (n.x * p.x + n.z * p.z > 0) n.negate();
                layer.colour(paint, a, p.y, top, 1 - Math.abs(n.y));
                // the foot goes on down: the camera looks from above
                position.push(p.x, r === 0 ? -260 : p.y, p.z);
                normal.push(n.x, n.y, n.z);
                colour.push(paint.r, paint.g, paint.b);
                air.push(layer.haze, layer.mist);
                // the beds rise and fall a little along the wall
                beds.push(layer.beds ?? 0, 2.2 * ring(a, 60));
            }
        }
        for (let c = 0; c < columns; c++) {
            for (let r = 0; r < rows; r++) {
                const i = first + c * (rows + 1) + r, j = i + rows + 1;
                index.push(i, j, i + 1, j, j + 1, i + 1);
            }
        }
    }
    const geometry = new BufferGeometry();
    geometry.setAttribute('position', new Float32BufferAttribute(position, 3));
    geometry.setAttribute('normal', new Float32BufferAttribute(normal, 3));
    geometry.setAttribute('color', new Float32BufferAttribute(colour, 3));
    geometry.setAttribute('air', new Float32BufferAttribute(air, 2));
    geometry.setAttribute('beds', new Float32BufferAttribute(beds, 2));
    geometry.setIndex(index);
    return geometry;
}

/** `horizon`: the sky's own colour there; `sun`: where the light comes from (kept up to date by the caller) */
export function createBackdrop(biome: Biome, turn: number, light: boolean, horizon: { value: Color }, sun: { value: Vector3 }): Mesh {
    const material = new ShaderMaterial({
        vertexColors: true,
        depthWrite: false,
        side: 2,
        uniforms: { uHorizon: horizon, uSun: sun, uAir: { value: AIR[biome] } },
        vertexShader: /* glsl */ `
attribute vec2 air;
attribute vec2 beds;
uniform vec3 uHorizon;
uniform vec3 uSun;
varying vec3 vLit;
varying vec3 vAir;
varying vec2 vBeds;
void main() {
    vBeds = beds;
    // as bright as the sky behind it: dark at night, golden in the evening
    float day = dot( uHorizon, vec3( 0.2126, 0.7152, 0.0722 ) );
    vec3 sky = uHorizon / max( day, 1e-3 );
    float sunny = max( dot( normal, normalize( uSun + vec3( 0.0, 1e-3, 0.0 ) ) ), 0.0 );
    vLit = color * mix( vec3( 1.0 ), sky, 0.35 ) * ( 0.42 + 0.95 * sunny ) * min( day * 1.5, 1.1 );
    // a little moonlight, or the far land is a black cut-out at night
    vLit += color * vec3( 0.035, 0.05, 0.085 ) * ( 0.35 + sunny ) * ( 1.0 - smoothstep( 0.02, 0.2, day ) );
    vAir = vec3( air, position.y );
    gl_Position = projectionMatrix * modelViewMatrix * vec4( position, 1.0 );
    // at the back of the depth range, just in front of the sky
    gl_Position.z = gl_Position.w * 0.999998;
}`,
        fragmentShader: /* glsl */ `
uniform vec3 uHorizon;
uniform vec3 uAir;
varying vec3 vLit;
varying vec3 vAir;
varying vec2 vBeds;
void main() {
    float bed = vAir.z / 8.0 + vBeds.y, edge = smoothstep( 0.78, 1.0, fract( bed ) );
    float tone = mix( fract( sin( floor( bed ) * 12.9898 ) * 437.58 ), fract( sin( ( floor( bed ) + 1.0 ) * 12.9898 ) * 437.58 ), edge );
    vec3 land = vLit * mix( 1.0, 0.7 + 0.5 * tone, vBeds.x );
    // the haze over the land is paler than the sky
    vec3 haze = mix( uHorizon, uAir * dot( uHorizon, vec3( 0.2126, 0.7152, 0.0722 ) ), 0.6 );
    float mist = exp( -max( vAir.z, 0.0 ) / vAir.y );
    gl_FragColor = vec4( mix( land, haze, clamp( vAir.x + ( 1.0 - vAir.x ) * mist, 0.0, 1.0 ) ), 1.0 );
    #include <tonemapping_fragment>
    #include <colorspace_fragment>
}`,
    });
    const mesh = new Mesh(backdropGeometry(LAYERS[biome], turn, light ? 0.5 : 1), material);
    mesh.name = 'backdrop';
    mesh.frustumCulled = false;
    mesh.userData.gtaoSkip = true;
    return mesh;
}
