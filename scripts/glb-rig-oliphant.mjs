// Oliphant (war elephant with a basket on its back) on Tripo's own rig: bones get readable names,
// the parts Tripo hung on the wrong bones are rebound rigidly — the tusks (on the trunk), the head
// armour (on the ears) and the basket (on three loose bones off the root, so it slid over the back
// as the body moved) — and walk / idle / fire / death are authored as rotations on the rest pose.
//   node scripts/glb-rig-oliphant.mjs misc/model-viewer/raw/oliphant-rigged.glb out.glb
// Model space as exported: head toward +Z, +Y up, its left side +X. Offsets are degrees about the
// WORLD axes at a joint, in its parent's rest frame (as scripts/glb-pose-clip.mjs): "+X" swings a
// hanging leg's foot backward (−Z) and tips the head down.
import { load, qmul } from './glb-sample.mjs';

const [inFile, outFile] = process.argv.slice(2);
const { io, doc } = await load(inFile);
const root = doc.getRoot();
const buffer = root.listBuffers()[0];

// 1. readable bone names (L = the elephant's left, +X)
const NAMES = {
    'tripo::Root': 'Root',
    'tripo::Spine_0': 'Hips', 'tripo::Spine_1': 'Back', 'tripo::Spine_2': 'Chest',
    'tripo::Head_0': 'Neck', 'tripo::Head_1': 'Head',
    'tripo::Head_2': 'Trunk0', 'tripo::Head_3': 'Trunk1', 'tripo::Head_4': 'Trunk2', 'tripo::Head_5': 'Trunk3', 'tripo::Head_6': 'Trunk4',
    bone_11: 'EarL_Root', bone_12: 'EarL_Tip', bone_13: 'EarR', bone_14: 'EarR_Tip', bone_15: 'Brow', bone_16: 'EarL',
    bone_17: 'FL_Shoulder', 'tripo::0_Left_Limb_0': 'FL_Upper', 'tripo::0_Left_Limb_1': 'FL_Lower', 'tripo::0_Left_Limb_2': 'FL_Foot',
    bone_21: 'FR_Shoulder', 'tripo::0_Right_Limb_0': 'FR_Upper', 'tripo::0_Right_Limb_1': 'FR_Lower', 'tripo::0_Right_Limb_2': 'FR_Foot',
    bone_25: 'Belly',
    'tripo::1_Left_Limb_0': 'HL_Upper', 'tripo::1_Left_Limb_1': 'HL_Lower', 'tripo::1_Left_Limb_2': 'HL_Foot',
    'tripo::1_Right_Limb_0': 'HR_Upper', 'tripo::1_Right_Limb_1': 'HR_Lower', 'tripo::1_Right_Limb_2': 'HR_Foot',
    bone_32: 'Tail', bone_33: 'BasketA', bone_34: 'BasketB', bone_35: 'BasketC',
};
for (const n of root.listNodes()) if (NAMES[n.getName()]) n.setName(NAMES[n.getName()]);
const byName = new Map(root.listNodes().map((n) => [n.getName(), n]));
const joint = (name) => {
    const n = byName.get(name);
    if (!n) throw new Error(`no joint ${name}`);
    return n;
};

// 2. rebind: mesh islands (welded by position, joined along triangles) and the tusks
{
    const skin = root.listSkins()[0];
    const jointIdx = (name) => skin.listJoints().indexOf(joint(name));
    const prim = root.listMeshes()[0].listPrimitives()[0];
    const P = prim.getAttribute('POSITION');
    const J = prim.getAttribute('JOINTS_0');
    const W = prim.getAttribute('WEIGHTS_0');
    const idx = prim.getIndices().getArray();
    const n = P.getCount();
    const weld = new Map();
    const g = new Int32Array(n);
    const p = [];
    for (let i = 0; i < n; i++) {
        P.getElement(i, p);
        const k = p.map((v) => Math.round(v * 1e4)).join(',');
        if (!weld.has(k)) weld.set(k, weld.size);
        g[i] = weld.get(k);
    }
    const up = Array.from({ length: weld.size }, (_, i) => i);
    const find = (x) => {
        while (up[x] !== x) x = up[x] = up[up[x]];
        return x;
    };
    for (let t = 0; t < idx.length; t += 3) {
        const a = find(g[idx[t]]);
        up[find(g[idx[t + 1]])] = a;
        up[find(g[idx[t + 2]])] = a;
    }
    const islands = new Map();
    for (let i = 0; i < n; i++) {
        const r = find(g[i]);
        if (!islands.has(r)) islands.set(r, []);
        islands.get(r).push(i);
    }
    const bind = (list, name) => {
        const j = jointIdx(name);
        for (const i of list) {
            J.setElement(i, [j, 0, 0, 0]);
            W.setElement(i, [1, 0, 0, 0]);
        }
    };
    const body = [...islands.values()].sort((a, b) => b.length - a.length)[0];
    const counts = { head: 0, basket: 0, tusks: 0 };
    for (const list of islands.values()) {
        if (list === body) continue;
        let minY = 9;
        let minZ = 9;
        for (const i of list) {
            P.getElement(i, p);
            minY = Math.min(minY, p[1]);
            minZ = Math.min(minZ, p[2]);
        }
        // the head armour: the two plates on the brow, past the neck
        if (minZ > 0.1) {
            bind(list, 'Head');
            counts.head += list.length;
        } else if (minY > 0.59) {
            // the basket, its posts and frame, on top of the back
            bind(list, 'Back');
            counts.basket += list.length;
        }
    }
    // the tusks grow out of the body mesh: off the trunk's line (|x| > 0.065), low and forward
    const tusks = body.filter((i) => {
        P.getElement(i, p);
        return p[2] > 0.22 && p[1] < 0.33 && Math.abs(p[0]) > 0.065;
    });
    bind(tusks, 'Head');
    counts.tusks = tusks.length;
    console.log(`rebound: head armour ${counts.head}, basket ${counts.basket}, tusks ${counts.tusks} vertices`);
}

// 2b. the basket has no floor (looking in, one saw the elephant's back 6 cm below): a plank floor
// just above the frame's bottom rail, bound to the back, textured with the inner front wall's
// planks (that wall's UV chart: its x runs along v, its height along u — the floor's z takes u)
{
    const skin = root.listSkins()[0];
    const back = skin.listJoints().indexOf(joint('Back'));
    const prim = root.listMeshes()[0].listPrimitives()[0];
    const P = prim.getAttribute('POSITION');
    const UV = prim.getAttribute('TEXCOORD_0');
    const idx = prim.getIndices().getArray();
    // the inner front wall: the vertical plane at z ≈ −0.033 between the rails
    const wall = [];
    const p = [];
    const seen = new Set();
    for (let t = 0; t < idx.length; t += 3) {
        const tri = [idx[t], idx[t + 1], idx[t + 2]];
        const pts = tri.map((i) => P.getElement(i, []));
        if (pts.some((q) => Math.abs(q[2] + 0.033) > 0.002 || q[1] < 0.705 || q[1] > 0.8)) continue;
        for (const i of tri) if (!seen.has(i)) seen.add(i), wall.push(i);
    }
    if (wall.length < 3) throw new Error('basket wall not found');
    // linear fits: v from x, u from y over the wall's corners
    let x0 = 9, x1 = -9, v0 = 0, v1 = 0, uMin = 9, uMax = -9;
    for (const i of wall) {
        P.getElement(i, p);
        const [u, v] = UV.getElement(i, []);
        if (p[0] < x0) (x0 = p[0]), (v0 = v);
        if (p[0] > x1) (x1 = p[0]), (v1 = v);
        uMin = Math.min(uMin, u);
        uMax = Math.max(uMax, u);
    }
    const vAt = (x) => v0 + ((x - x0) / (x1 - x0)) * (v1 - v0);
    const FLOOR = { y: 0.706, x0: -0.115, x1: 0.105, z0: -0.3, z1: -0.032 };
    const corners = [
        [FLOOR.x0, FLOOR.z0],
        [FLOOR.x1, FLOOR.z0],
        [FLOOR.x1, FLOOR.z1],
        [FLOOR.x0, FLOOR.z1],
    ];
    const n = P.getCount();
    const grow = (acc, extra) => {
        const old = acc.getArray();
        const next = new old.constructor(old.length + extra.length);
        next.set(old);
        next.set(extra, old.length);
        acc.setArray(next);
    };
    grow(P, corners.flatMap(([x, z]) => [x, FLOOR.y, z]));
    grow(prim.getAttribute('NORMAL'), corners.flatMap(() => [0, 1, 0]));
    grow(UV, corners.flatMap(([x, z]) => [uMin + ((z - FLOOR.z0) / (FLOOR.z1 - FLOOR.z0)) * (uMax - uMin), vAt(x)]));
    grow(prim.getAttribute('JOINTS_0'), corners.flatMap(() => [back, 0, 0, 0]));
    grow(prim.getAttribute('WEIGHTS_0'), corners.flatMap(() => [1, 0, 0, 0]));
    // counter-clockwise from above (+Y); the material is double-sided
    grow(prim.getIndices(), [n, n + 2, n + 1, n, n + 3, n + 2]);
    console.log(`basket floor: 2 triangles at y ${FLOOR.y}, planks from the front wall (u ${uMin.toFixed(3)}–${uMax.toFixed(3)})`);
}

// 3. clips
const parentOf = new Map();
for (const n of root.listNodes()) for (const c of n.listChildren()) parentOf.set(c, n);
const qinv = (q) => [-q[0], -q[1], -q[2], q[3]];
const qaxis = (ax, deg) => {
    const h = (deg * Math.PI) / 360;
    return [ax[0] * Math.sin(h), ax[1] * Math.sin(h), ax[2] * Math.sin(h), Math.cos(h)];
};
const worldRot = (n) => {
    let q = [0, 0, 0, 1];
    for (let p = n; p; p = parentOf.get(p)) q = qmul(p.getRotation(), q);
    return q;
};
const FPS = 30;
const TAU = Math.PI * 2;
const ease = (u) => (u <= 0 ? 0 : u >= 1 ? 1 : u * u * (3 - 2 * u));
/** piecewise keys [[t, value], …] eased between — a number or [x, y, z] */
const keys = (list, t) => {
    if (t <= list[0][0]) return list[0][1];
    for (let i = 0; i < list.length - 1; i++) {
        const [t0, a] = list[i];
        const [t1, b] = list[i + 1];
        if (t <= t1) {
            const u = ease((t - t0) / (t1 - t0));
            return Array.isArray(a) ? a.map((v, k) => v + (b[k] - v) * u) : a + (b - a) * u;
        }
    }
    return list[list.length - 1][1];
};

/**
 * One clip: `rot(t)` → { joint: [degX, degY, degZ] }, `move(t)` → Root offset [x, y, z].
 * Every joint `rot` ever names gets a track (rest + offset); the Root a translation track.
 */
function clip(name, duration, rot, move) {
    const frames = Math.round(duration * FPS) + 1;
    const times = new Float32Array(frames).map((_, f) => (f / (frames - 1)) * duration);
    const samples = Array.from(times, (t) => rot(t));
    const names = new Set(samples.flatMap((s) => Object.keys(s)));
    const anim = doc.createAnimation(name);
    const input = doc.createAccessor().setType('SCALAR').setArray(times).setBuffer(buffer);
    const add = (node, path, type, arr) => {
        const output = doc.createAccessor().setType(type).setArray(arr).setBuffer(buffer);
        const sampler = doc.createAnimationSampler().setInput(input).setOutput(output).setInterpolation('LINEAR');
        anim.addSampler(sampler).addChannel(doc.createAnimationChannel().setTargetNode(node).setTargetPath(path).setSampler(sampler));
    };
    for (const jn of names) {
        const node = joint(jn);
        const parent = parentOf.get(node);
        const pw = parent ? worldRot(parent) : [0, 0, 0, 1];
        const rest = node.getRotation();
        const out = new Float32Array(frames * 4);
        for (let f = 0; f < frames; f++) {
            const [x, y, z] = samples[f][jn] ?? [0, 0, 0];
            const d = qmul(qmul(qaxis([0, 0, 1], z), qaxis([0, 1, 0], y)), qaxis([1, 0, 0], x));
            out.set(qmul(qmul(qmul(qinv(pw), d), pw), rest), f * 4);
        }
        add(node, 'rotation', 'VEC4', out);
    }
    if (move) {
        const r = joint('Root');
        const base = r.getTranslation();
        const out = new Float32Array(frames * 3);
        for (let f = 0; f < frames; f++) {
            const [x, y, z] = move(times[f]);
            out.set([base[0] + x, base[1] + y, base[2] + z], f * 3);
        }
        add(r, 'translation', 'VEC3', out);
    }
    console.log(`${name}: ${duration}s, ${names.size} joints${move ? ' + root' : ''}`);
}


// --- walk: a relaxed trot — diagonal pairs (FL + HR, then FR + HL): a planted foot glides from
// ahead to behind at an even pace, the lifted pair comes through on a smooth curve.
// Soles stay level. The body dips as the planted pair slants and rises as it stands upright.
const WALK = 1.2;
const FRONT_LEN = 0.381; // elbow → sole
const HIND_LEN = 0.408; // hip → sole
const AMP = 15;
const deg = Math.PI / 180;
// both pairs cover the same ground per step
const HIND_AMP = Math.asin((FRONT_LEN * Math.sin(AMP * deg)) / HIND_LEN) / deg;
// ground per loop: each pair is planted half the loop and sweeps 2 L sin(amp) meanwhile
const STRIDE = 2 * 2 * FRONT_LEN * Math.sin(AMP * deg);
const PHASE = { FL: 0, HR: 0, FR: 0.5, HL: 0.5 };
/**
 * A leg at loop phase u: planted for the first half of its own loop, the foot gliding back at an
 * even pace (the body walks on at an even pace, so a planted foot never slides); in the air for
 * the second half, brought forward on a smooth curve that leaves and meets the ground at that
 * same glide — it rises off behind still moving back and comes down still moving back, so no
 * joint ever starts or stops with a jerk. `x` −1 forward … +1 back; `w` 0..1 through the swing.
 */
const legPhase = (side, u) => {
    const q = (((u + PHASE[side] + 0.25) % 1) + 1) % 1;
    if (q < 0.5) return { x: -1 + 4 * q, w: -1 };
    const w = (q - 0.5) / 0.5;
    // Hermite from +1 to −1 with the stance's glide (+2 per swing) at both ends
    const w2 = w * w;
    const w3 = w2 * w;
    const x = (2 * w3 - 3 * w2 + 1) + 2 * (w3 - 2 * w2 + w) - (-2 * w3 + 3 * w2) + 2 * (w3 - w2);
    return { x, w };
};
const legs = (out, u) => {
    for (const side of ['FL', 'FR', 'HL', 'HR']) {
        const fore = side[0] === 'F';
        const { x, w } = legPhase(side, u);
        const air = w >= 0;
        const lift = air ? Math.sin(Math.PI * w) ** 1.5 : 0;
        // + X: the foot back (−Z)
        let lower;
        if (fore) {
            // a fore leg leaves the ground straight and only folds its knee as it comes through
            const f = air ? Math.min(1, Math.max(0, (w - 0.12) / 0.88)) : 0;
            lower = 52 * Math.sin(Math.PI * f ** 1.15) ** 1.3;
        } else lower = 24 * lift;
        // the upper leg leads the fold forward by about half of it, so the foot comes through on
        // an even path instead of hanging back while the knee bends
        const upper = (fore ? AMP : HIND_AMP) * x - (fore ? 4 : 3) * lift - 0.45 * lower;
        out[`${side}_Upper`] = [upper, 0, 0];
        out[`${side}_Lower`] = [lower, 0, 0];
        // the sole lies flat on the ground while planted; once off it the foot goes along with the
        // leg (straight, not bent back at the ankle), and flattens again as it comes down
        const flat = 1 - ease(lift / 0.35);
        out[`${side}_Foot`] = [-(upper + lower) * flat, 0, 0];
    }
};
/** the walk's legs, body roll, trunk, ears and tail at loop phase u — the attack walks on too */
const walkPose = (u) => {
    const o = {};
    legs(o, u);
    // roll toward the planted side (+ Z rolls its back toward −X, its right)
    o.Back = [0, 0, 1.2 * Math.sin(TAU * u + 0.6)];
    o.Neck = [1.5 * Math.sin(TAU * 2 * u), 2.5 * Math.sin(TAU * u), 0];
    o.Trunk0 = [2 * Math.sin(TAU * 2 * u + 0.5), 6 * Math.sin(TAU * u - 0.6), 0];
    o.Trunk1 = [3 * Math.sin(TAU * 2 * u + 1.0), 7 * Math.sin(TAU * u - 1.1), 0];
    o.Trunk2 = [4 * Math.sin(TAU * 2 * u + 1.5), 8 * Math.sin(TAU * u - 1.6), 0];
    o.Trunk3 = [5 * Math.sin(TAU * 2 * u + 2.0), 8 * Math.sin(TAU * u - 2.1), 0];
    o.EarL = [0, 7 * Math.sin(TAU * u), 0];
    o.EarR = [0, -7 * Math.sin(TAU * u + 0.4), 0];
    o.Tail = [0, 14 * Math.sin(TAU * u), 0];
    return o;
};
// the planted pair slants by the same angle: the body sits L (1 − cos a) lower, a soft bob twice a loop
// the planted pair slants as its feet glide: the body sits lowest (L (1 − cos amp)) as one pair
// hands over to the other, highest with a pair upright — eased, with no kink at the hand-over
const walkMove = (t) => [0, -FRONT_LEN * (1 - Math.cos(AMP * deg)) * 0.5 * (1 - Math.cos((2 * TAU * t) / WALK)), 0];
clip('walk', WALK, (t) => walkPose(t / WALK), walkMove);

// --- idle: ears fanning, the trunk swaying and curling, weight shifting, the tail swishing
const IDLE = 5;
clip('idle', IDLE, (t) => {
    const u = t / IDLE;
    const fan = Math.sin(TAU * 2 * u);
    return {
        Back: [0, 0, 1.2 * Math.sin(TAU * u)],
        Neck: [2 * Math.sin(TAU * u + 1), 3 * Math.sin(TAU * u), 0],
        EarL: [0, 18 * fan, 0],
        EarR: [0, -18 * Math.sin(TAU * 2 * u + 0.3), 0],
        Trunk0: [3 * Math.sin(TAU * u), 8 * Math.sin(TAU * u + 0.5), 0],
        Trunk1: [6 * Math.sin(TAU * u - 0.4), 8 * Math.sin(TAU * u), 0],
        Trunk2: [-10 * Math.max(0, Math.sin(TAU * u - 0.8)), 6 * Math.sin(TAU * u - 0.5), 0],
        Trunk3: [-16 * Math.max(0, Math.sin(TAU * u - 1.2)), 4 * Math.sin(TAU * u - 1), 0],
        Trunk4: [-18 * Math.max(0, Math.sin(TAU * u - 1.6)), 0, 0],
        Tail: [0, 18 * Math.sin(TAU * 3 * u), 0],
    };
});

// --- fire: standing, it rears its head (trunk curled up, ears spread, weight back), then swings
// it down and up through the foe: the tusk blow at 0.64 s. The fore legs brace into the blow.
const FIRE = WALK;
const FIRE_HIT = 0.64;
clip(
    'fire',
    FIRE,
    (t) => {
        const o = {};
        // the weight goes back on the hind legs, then forward into the blow (fore knees give a little)
        const brace = keys([[0, [0, 0, 0]], [0.44, [-5, 0, 0]], [0.64, [6, 0, 0]], [0.9, [3, 0, 0]], [1.2, [0, 0, 0]]], t)[0];
        for (const side of ['FL', 'FR']) {
            o[`${side}_Upper`] = [-brace, 0, 0];
            o[`${side}_Lower`] = [Math.max(0, brace) * 1.5, 0, 0];
            o[`${side}_Foot`] = [brace - Math.max(0, brace) * 1.5, 0, 0];
        }
        for (const side of ['HL', 'HR']) {
            o[`${side}_Upper`] = [-brace * 0.6, 0, 0];
            o[`${side}_Foot`] = [brace * 0.6, 0, 0];
        }
        o.Tail = [0, 10 * Math.sin((TAU * t) / FIRE), 0];
        const add = (name, list) => {
            const v = keys(list, t);
            const base = o[name] ?? [0, 0, 0];
            o[name] = base.map((x, k) => x + v[k]);
        };
        // − X lifts the head (its +Z front) up, + X tips it down
        add('Neck', [[0, [0, 0, 0]], [0.44, [-16, 0, 0]], [0.64, [14, 0, 0]], [0.76, [10, 0, 0]], [1.2, [0, 0, 0]]]);
        add('Head', [[0, [0, 0, 0]], [0.44, [-10, 0, 0]], [0.64, [12, 6, 0]], [0.76, [6, 8, 0]], [1.2, [0, 0, 0]]]);
        add('Trunk0', [[0, [0, 0, 0]], [0.44, [-25, 0, 0]], [0.64, [8, 0, 0]], [1.2, [0, 0, 0]]]);
        add('Trunk1', [[0, [0, 0, 0]], [0.44, [-35, 0, 0]], [0.64, [10, 0, 0]], [1.2, [0, 0, 0]]]);
        add('Trunk2', [[0, [0, 0, 0]], [0.44, [-40, 0, 0]], [0.64, [10, 0, 0]], [1.2, [0, 0, 0]]]);
        add('Trunk3', [[0, [0, 0, 0]], [0.44, [-40, 0, 0]], [0.64, [6, 0, 0]], [1.2, [0, 0, 0]]]);
        add('EarL', [[0, [0, 0, 0]], [0.44, [0, 35, 0]], [0.8, [0, 25, 0]], [1.2, [0, 0, 0]]]);
        add('EarR', [[0, [0, 0, 0]], [0.44, [0, -35, 0]], [0.8, [0, -25, 0]], [1.2, [0, 0, 0]]]);
        add('Chest', [[0, [0, 0, 0]], [0.44, [-4, 0, 0]], [0.64, [3, 0, 0]], [1.2, [0, 0, 0]]]);
        return o;
    },
);

// --- death: the fore legs fold, it sinks onto its chest, then rolls onto its left side (+X)
const DEATH = 2.2;
clip(
    'death',
    DEATH,
    (t) => ({
        // − Z on the root rolls its back toward +X (onto its left side); + X pitches it nose-down
        Root: keys([[0, [0, 0, 0]], [0.7, [8, 0, 0]], [1.8, [4, 0, -80]], [2.2, [3, 0, -84]]], t),
        FL_Upper: keys([[0, [0, 0, 0]], [0.7, [-20, 0, 0]], [1.8, [-10, 0, 0]]], t),
        FR_Upper: keys([[0, [0, 0, 0]], [0.7, [-24, 0, 0]], [1.8, [-12, 0, 0]]], t),
        FL_Lower: keys([[0, [0, 0, 0]], [0.7, [80, 0, 0]], [1.8, [40, 0, 0]]], t),
        FR_Lower: keys([[0, [0, 0, 0]], [0.7, [85, 0, 0]], [1.8, [45, 0, 0]]], t),
        HL_Lower: keys([[0.4, [0, 0, 0]], [1.1, [30, 0, 0]], [1.8, [15, 0, 0]]], t),
        HR_Lower: keys([[0.4, [0, 0, 0]], [1.1, [34, 0, 0]], [1.8, [18, 0, 0]]], t),
        Neck: keys([[0, [0, 0, 0]], [0.7, [10, 0, 0]], [1.8, [4, 0, 14]], [2.2, [6, 0, 18]]], t),
        Trunk0: keys([[0, [0, 0, 0]], [1.0, [-10, 0, 0]], [2.2, [6, 10, 0]]], t),
        Trunk1: keys([[0, [0, 0, 0]], [1.0, [-14, 0, 0]], [2.2, [8, 12, 0]]], t),
        Trunk2: keys([[0, [0, 0, 0]], [1.0, [-14, 0, 0]], [2.2, [10, 12, 0]]], t),
        EarL: keys([[0, [0, 0, 0]], [0.5, [0, 25, 0]], [2.2, [0, 5, 0]]], t),
        EarR: keys([[0, [0, 0, 0]], [0.5, [0, -25, 0]], [2.2, [0, -5, 0]]], t),
        Tail: keys([[0, [0, 0, 0]], [2.2, [0, 30, 0]]], t),
    }),
    // sink onto its knees, then lift so the body lies on its side, not in the ground
    (t) => keys([[0, [0, 0, 0]], [0.7, [0, -0.11, 0]], [1.8, [0, 0.16, 0]], [2.2, [0, 0.15, 0]]], t),
);

console.log(`walk stride ${STRIDE.toFixed(3)} GLB units per loop; hind amp ${HIND_AMP.toFixed(1)}°; fire hits at ${FIRE_HIT}s`);
await io.write(outFile, doc);
