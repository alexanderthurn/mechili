import { Group, MeshStandardMaterial, Vector3, type Object3D } from 'three';
import { FaceBuilder, WOOD_BOARDS, stoneWeather, wallStoneMaterial, wallWoodMaterial, type LevelY } from './wallBuild';

/**
 * The gate between two built towers (ModelSpec.wallBuild.gate): two stone leaves hung at the towers,
 * each a jamb and half of the span over the way, with half of a dark iron portcullis. That is one
 * piece as high as the way and the span: it hangs in a slot through the span, rimmed with iron, and
 * rises out of its top. (Halved in the middle, as the leaves swing apart with it.) gateDoors.ts moves
 * both: the portcullis for everyone, the leaves for huge units.
 * Sizes × the model's height (its towers' in the file, 4.35 world units).
 */
export interface GateSpec {
    /** the span's underside over the ground: what passes under it (the rest is gateHuge) */
    clear: number;
    /** the span: its height, half its depth, its merlons' height */
    span: number;
    half: number;
    merlon: number;
    /** the jamb's width */
    jamb: number;
    /** the slot for the portcullis: half its width; its iron rim, high and wide */
    slot: number;
    rim: number;
    /** the portcullis: a bar's thickness, the space from bar to bar */
    bar: number;
    gap: number;
}

export const GATE_LEAVES = ['doorLeft', 'doorRight'] as const;
/** a leaf's half of the portcullis; `userData.lift`: how far up it goes */
export const GATE_GRILLE = 'grille';

/** dark forged iron (wallBatch draws all of it together) */
export function gateIronMaterial(): MeshStandardMaterial {
    const m = new MeshStandardMaterial({ color: 0x35332f, roughness: 0.72, metalness: 0.45, envMapIntensity: 0.9 });
    m.userData.wallIron = true;
    return m;
}

type P3 = [number, number, number];
type UV = [number, number];

/** `towers`: each tower's middle along the gate, its inner face and which way the gate runs from it */
export function buildGate(
    scene: Object3D,
    spec: GateSpec,
    o: {
        towers: readonly { face: number; inward: number }[];
        depth: number;
        alongX: boolean;
        y0: number;
        H: number;
        tile: number;
        front: [number, number];
    },
): void {
    const { H, y0, alongX } = o;
    const P = (l: number, y: number, d: number): P3 => (alongX ? [l, y, d] : [d, y, l]);
    const axis = (l: number, y: number, d: number) => new Vector3(...P(l, y, d));
    const k = 1 / (o.tile * H);
    const middle = o.towers.reduce((s, t) => s + t.face, 0) / Math.max(1, o.towers.length);
    const yC = y0 + spec.clear * H;
    const yT = yC + spec.span * H;
    const half = spec.half * H;

    /** a box; `uv`: how a face reads the texture (a, b: its two in-plane axes, 0 along, 1 up, 2 depth) */
    const box = (f: FaceBuilder, l0: number, l1: number, ya: number, yb: number, d0: number, d1: number, uv: (p: P3, a: number, b: number) => UV, caps = true) => {
        const [la, lb] = l0 < l1 ? [l0, l1] : [l1, l0];
        const face = (c: [P3, P3, P3, P3], a: number, b: number, out: Vector3) =>
            // (c: along, up, depth)
            f.quad(c.map((p) => P(...p)) as [P3, P3, P3, P3], c.map((p) => uv(p, a, b)) as [UV, UV, UV, UV], b === 1 ? 1 : 0, out);
        for (const [d, s] of [[d1, 1], [d0, -1]] as const) face([[la, ya, d], [lb, ya, d], [lb, yb, d], [la, yb, d]], 0, 1, axis(0, 0, s));
        for (const [l, s] of [[lb, 1], [la, -1]] as const) face([[l, ya, d0], [l, ya, d1], [l, yb, d1], [l, yb, d0]], 2, 1, axis(s, 0, 0));
        if (caps) for (const [y, s] of [[yb, 1], [ya, -1]] as const) face([[la, y, d0], [lb, y, d0], [lb, y, d1], [la, y, d1]], 0, 2, axis(0, s, 0));
    };
    const stoneUv = (p: P3, a: number, b: number): UV => [p[a]! * k * 0.5, p[b]! * k];
    const iron = gateIronMaterial();
    const stone = wallStoneMaterial();
    const wood = wallWoodMaterial();

    o.towers.forEach((t, i) => {
        // the leaf's own space starts at its hinge, at the tower's face; it runs `dir` from there
        const name = t.inward > 0 === alongX ? GATE_LEAVES[0] : GATE_LEAVES[1];
        scene.getObjectByName(GATE_LEAVES[i]!)?.removeFromParent();
        const leaf = new Group();
        leaf.name = name;
        leaf.position.set(...P(t.face, 0, o.depth));
        const dir = t.inward;
        const len = Math.abs(middle - t.face);
        const L = (v: number) => dir * v;

        // stone: the jamb and the span, merlons on top
        const f = new FaceBuilder();
        f.weather = stoneWeather(y0, H);
        f.rows = { k, segLen: H * 0.6, ys: [y0 + H * 0.2, y0 + H * 0.5, y0 + H * 1.2] };
        const jamb = spec.jamb * H;
        // (the jamb a hair thinner than the span: no flicker where they meet)
        box(f, L(0), L(jamb), y0, yC, -half * 0.94, half * 0.94, stoneUv);
        const slot = spec.slot * H;
        // the span: a slab on either side of the slot, closed over the jamb
        for (const sd of [1, -1]) box(f, L(-0.02 * H), L(len), yC, yT, sd > 0 ? slot : -half, sd > 0 ? half : -slot, stoneUv);
        box(f, L(-0.02 * H), L(jamb * 0.97), yC, yT - 0.004 * H, -slot, slot, stoneUv);
        const rim = spec.rim * H;
        const n = 3;
        const period = len / n;
        const mh = spec.merlon * H;
        for (let m = 0; m < n; m++) {
            // not all alike
            const w = period * (0.52 + 0.06 * ((m * 2 + i) % 3));
            const at = (m + 0.5) * period;
            const top = yT + mh * (0.92 + 0.08 * ((m + i) % 3));
            for (const sd of [1, -1]) {
                const inner = slot + rim;
                box(f, L(at - w / 2), L(at + w / 2), yT, top, sd > 0 ? inner : -half * 1.02, sd > 0 ? half * 1.02 : -inner, stoneUv);
            }
        }
        const level: Omit<LevelY, 'vy'> = { sy1: 1, k };
        // (worn above `from`: never — the leaves meet, and must fit)
        const body = f.mesh(`${name}Stone`, stone, { ...level, rough: { y0, H, from: 1e6, front: o.front } });
        if (body) {
            body.userData.gatePart = 'stone';
            leaf.add(body);
        }

        // timber: a beam under the span's edge on either side, and a brace up from the jamb
        const w = new FaceBuilder();
        const beamH = 0.1 * H;
        const th = 0.07 * H;
        /** one board of the texture over the beam's height (or depth), its grain along the beam */
        const board = (j: number, ya: number, d0: number) => (p: P3, a: number, b: number): UV => {
            const bi = j % (WOOD_BOARDS.length - 1);
            const b0 = WOOD_BOARDS[bi]!;
            const bw = WOOD_BOARDS[bi + 1]! - b0;
            const cross = a === 0 && b === 1 ? (p[1] - ya) / beamH : (p[2] - d0) / th;
            return [b0 + bw * (0.08 + 0.84 * cross), (a === 0 ? p[0] : p[1]) / (5 * beamH)];
        };
        for (const [j, s] of [1, -1].entries()) {
            const d0 = s > 0 ? half : -half - th;
            w.color = j ? [0.82, 0.8, 0.76] : [0.95, 0.92, 0.88];
            const ya = yC + 0.02 * H;
            box(w, L(0.01 * H), L(len), ya, ya + beamH, d0, d0 + th, board(i * 2 + j, ya, d0));
        }
        {
            // the brace: from the jamb's inner face up to the span's underside
            const run = 0.34 * H;
            const t2 = 0.075 * H;
            const bd = 0.09 * H;
            w.color = [0.85, 0.82, 0.78];
            const a0: [number, number] = [jamb, yC - run];
            const a1: [number, number] = [jamb + run, yC];
            const q: [number, number][] = [a0, [a0[0], a0[1] - t2 * 1.4], [a1[0] + t2 * 1.4, a1[1]], a1];
            // (one on either side of the portcullis)
            const bi = slot + 0.02 * H;
            const bo = bi + bd;
            for (const sd of [1, -1]) {
                for (const d of [bi, bo]) {
                    w.quad(q.map(([l, y]) => P(L(l), y, sd * d)) as [P3, P3, P3, P3], [[0.01, 0], [0.19, 0], [0.19, 1], [0.01, 1]], 1, axis(0, 0, d === bo ? sd : -sd));
                }
                for (const [p0, p1, out] of [[q[1]!, q[2]!, axis(dir, -1, 0)], [q[0]!, q[3]!, axis(-dir, 1, 0)]] as const) {
                    w.quad([P(L(p0[0]), p0[1], sd * bi), P(L(p0[0]), p0[1], sd * bo), P(L(p1[0]), p1[1], sd * bo), P(L(p1[0]), p1[1], sd * bi)], [[0.01, 0], [0.19, 0], [0.19, 1], [0.01, 1]], 1, out);
                }
            }
        }
        const beams = w.mesh(`${name}Wood`, wood, { sy1: 1, k: 0 });
        if (beams) {
            beams.userData.gatePart = 'frame';
            leaf.add(beams);
        }

        // the slot's iron rim: round it on top, and along its edges below
        const none = (): UV => [0, 0];
        const e = new FaceBuilder();
        for (const sd of [1, -1]) {
            const d0 = sd > 0 ? slot * 0.94 : -slot - rim;
            const d1 = sd > 0 ? slot + rim : -slot * 0.94;
            box(e, L(jamb * 0.8), L(len), yT - rim, yT + rim * 0.8, d0, d1, none);
            box(e, L(jamb), L(len), yC - rim * 0.5, yC + rim, d0, d1, none);
        }
        box(e, L(jamb * 0.8), L(jamb * 0.97), yT - rim, yT + rim * 0.8, -slot * 0.94, slot * 0.94, none);
        const edge = e.mesh(`${name}Rim`, iron, { sy1: 1, k: 0 });
        if (edge) {
            edge.userData.gatePart = 'frame';
            leaf.add(edge);
        }

        // the portcullis
        const b = (spec.bar * H) / 2;
        const gap = spec.gap * H;
        const from = jamb + b;
        const bars = Math.max(2, Math.round((len - from) / gap));
        const g = new FaceBuilder();
        const top = yT - 0.03 * H;
        // (kept under WALL_DRAPE.bottom: both reach down to the ground where it falls away)
        const foot = y0 + 0.045 * H;
        for (let j = 0; j < bars; j++) {
            const c = L(from + ((len - from) * (j + 0.5)) / bars);
            box(g, c - b, c + b, foot, top, -b, b, none, false);
            // its spike
            const ring: P3[] = [P(c - b, foot, -b), P(c + b, foot, -b), P(c + b, foot, b), P(c - b, foot, b)];
            const outs = [axis(0, 0, -1), axis(1, 0, 0), axis(0, 0, 1), axis(-1, 0, 0)];
            ring.forEach((p, r) => g.tri(p, ring[(r + 1) % 4]!, P(c, y0, 0), [0, 0], [0, 0], [0, 0], 1, outs[r]!));
        }
        // its cross bars, a little thicker: the lowest over the spikes, the top one closing the bars' ends
        const low = y0 + 0.13 * H;
        const high = top - b;
        const rows = Math.max(2, Math.round((high - low) / (gap * 1.27)));
        for (let j = 0; j <= rows; j++) {
            const y = low + ((high - low) * j) / rows;
            box(g, L(jamb), L(len), y - b * 1.1, y + b * 1.1, -b * 1.15, b * 1.15, none);
        }
        const grille = g.mesh(GATE_GRILLE, iron, { sy1: 1, k: 0 });
        if (grille) {
            grille.userData.gatePart = 'grille';
            grille.userData.lift = yC - y0;
            leaf.add(grille);
        }
        scene.add(leaf);
    });
}

/** run `fn` with a gate member's leaves shut and its portcullis down (wallDrape lays it so), then put them back */
export function withGateShut(member: Object3D, fn: () => void): void {
    const was: { o: Object3D; ry: number; y: number }[] = [];
    for (const name of GATE_LEAVES) {
        const leaf = member.getObjectByName(name);
        if (!leaf) continue;
        for (const o of [leaf, ...leaf.children]) {
            was.push({ o, ry: o.rotation.y, y: o.position.y });
            o.rotation.y = 0;
            o.position.y = 0;
        }
    }
    fn();
    for (const w of was) {
        w.o.rotation.y = w.ry;
        w.o.position.y = w.y;
    }
    member.updateMatrixWorld(true);
}
