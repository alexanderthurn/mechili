// Cavalry (horse + knight) on Tripo's own rig: Tripo rigged the mesh but has no clips for a
// skeleton that is half quadruped, half biped — so the bones get readable names, the sword
// (whose blade tip Tripo weighted to the knight's head) is moved onto his right hand, and
// walk / idle / fire / fireWalk / death are authored here as rotations on top of the rest pose.
//   node scripts/glb-rig-cavalry.mjs misc/model-viewer/raw/cavalry-rigged.glb out.glb
// Model space as exported: head toward −X, +Y up; the horse's right side is −Z (the sword arm).
// Offsets are degrees about the WORLD axes, applied at a joint in its parent's rest frame
// (as scripts/glb-pose-clip.mjs) — so "+20 about Z" swings a hanging leg's hoof backward (+X).
import { load, qmul } from './glb-sample.mjs';

const [inFile, outFile] = process.argv.slice(2);
const { io, doc } = await load(inFile);
const root = doc.getRoot();
const buffer = root.listBuffers()[0];

// 1. readable bone names (FR = front right = −Z side)
const NAMES = {
    'tripo::Root': 'Root',
    'tripo::Spine_0': 'Hips', 'tripo::Spine_1': 'Back', 'tripo::Spine_2': 'Chest',
    'tripo::Head_0': 'Neck', 'tripo::Head_1': 'Head', 'tripo::Head_2': 'Muzzle',
    'tripo::Spine_3': 'FR_Shoulder', 'tripo::Spine_4': 'FR_Arm', bone_9: 'FR_Knee', bone_10: 'FR_Fetlock', bone_11: 'FR_Hoof',
    bone_12: 'FL_Shoulder', bone_13: 'FL_Arm', bone_14: 'FL_Knee', bone_15: 'FL_Fetlock', bone_16: 'FL_Hoof',
    bone_17: 'RiderFootR', bone_18: 'RiderLegR', bone_19: 'RiderLegL',
    bone_20: 'TailRoot', bone_21: 'TailBase', 'tripo::Tail_0': 'Tail0', 'tripo::Tail_1': 'Tail1', 'tripo::Tail_2': 'Tail2',
    bone_25: 'HR_Hip', bone_26: 'HR_Hock', bone_27: 'HR_Fetlock', bone_28: 'HR_Hoof',
    bone_29: 'HL_Hip', bone_30: 'HL_Hock', bone_31: 'HL_Fetlock', bone_32: 'HL_Hoof',
    bone_33: 'RiderHips', bone_34: 'RiderSpine', bone_35: 'RiderChest', bone_36: 'RiderHead',
    bone_37: 'L_Clavicle', bone_38: 'L_UpperArm', bone_39: 'L_Forearm', bone_40: 'L_Hand', bone_41: 'L_HandEnd',
    bone_42: 'R_Clavicle', bone_43: 'R_UpperArm', bone_44: 'R_Forearm', bone_45: 'R_Hand', bone_46: 'R_HandEnd',
};
for (const n of root.listNodes()) if (NAMES[n.getName()]) n.setName(NAMES[n.getName()]);
const byName = new Map(root.listNodes().map((n) => [n.getName(), n]));
const joint = (name) => {
    const n = byName.get(name);
    if (!n) throw new Error(`no joint ${name}`);
    return n;
};

// 2. the sword is its own island in the mesh (blade, cross-guard, grip, pommel) — Tripo spread it
// over the knight's head, his forearm and the horse's neck, so it stretched as he swung. The whole
// island (found from the blade's tip, the highest vertex) goes rigidly onto his right hand.
{
    const skin = root.listSkins()[0];
    const handIdx = skin.listJoints().indexOf(joint('R_Hand'));
    const prim = root.listMeshes()[0].listPrimitives()[0];
    const P = prim.getAttribute('POSITION');
    const J = prim.getAttribute('JOINTS_0');
    const W = prim.getAttribute('WEIGHTS_0');
    const idx = prim.getIndices().getArray();
    const n = P.getCount();
    // weld by position (UV seams split vertices), then join along triangles
    const weld = new Map();
    const g = new Int32Array(n);
    const p = [];
    let tip = 0;
    for (let i = 0; i < n; i++) {
        P.getElement(i, p);
        if (p[1] > P.getElement(tip, [])[1]) tip = i;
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
    const sword = find(g[tip]);
    let moved = 0;
    for (let i = 0; i < n; i++) {
        if (find(g[i]) !== sword) continue;
        J.setElement(i, [handIdx, 0, 0, 0]);
        W.setElement(i, [1, 0, 0, 0]);
        moved++;
    }
    console.log(`sword: ${moved} vertices (its whole island) onto R_Hand`);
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

// --- walk: a gallop. Each hoof is planted for STANCE of the loop, sweeping from forward (−amp)
// to back (+amp) at an even pace, then swings forward folded (knee / hock + fetlock). The hind
// pair lands first, a beat apart, then the fore pair; between them the horse is in the air.
// The body rocks (hips up as the fore hooves strike, chest up as the hind ones push off).
const WALK = 0.5;
const FRONT_LEN = 0.352; // shoulder → hoof
const HIND_LEN = 0.326; // hip → hoof
const FRONT_AMP = 25;
/** knee → hoof (fore), hock → hoof (hind): the planted leg gives there to keep the hoof on the ground */
const FRONT_LOWER = 0.183;
const HIND_LOWER = 0.172;
// the modelled hind hoof stands 0.048 behind the hip: the sweep is centred under the hip instead,
// or the hoof would rise off the ground at the back of it
const HIND_REST = -(Math.atan2(0.048, HIND_LEN) * 180) / Math.PI;
// the hind sweep matches the front's ground per step
const HIND_AMP = (Math.asin((FRONT_LEN * Math.sin((FRONT_AMP * Math.PI) / 180)) / HIND_LEN) * 180) / Math.PI;
/** how far past their landing angle the fore legs reach out (deg) */
const FORE_REACH = 28;
/** share of the loop a hoof is on the ground */
const STANCE = 0.4;
// ground per loop: a planted hoof sweeps 2 L sin(amp) in STANCE of the loop, at the body's pace
const STRIDE = (2 * FRONT_LEN * Math.sin((FRONT_AMP * Math.PI) / 180)) / STANCE;
/** where in the loop each hoof comes down */
const LAND = { HL: 0, HR: 0.1, FL: 0.42, FR: 0.52 };
const legPhase = (side, u) => (((u - LAND[side]) % 1) + 1) % 1;
const leg = (out, side, u) => {
    const v = legPhase(side, u);
    let swing; // −1 forward … +1 back
    let lift = 0;
    let give = 0; // the planted leg's knee / hock bend that keeps its hoof down mid-sweep (deg)
    let reach = 0; // a fore leg's reach out ahead late in its swing, before it comes down (0..1)
    if (v < STANCE) {
        swing = -1 + (2 * v) / STANCE;
        const len = side[0] === 'F' ? FRONT_LEN : HIND_LEN;
        const amp = ((side[0] === 'F' ? FRONT_AMP : HIND_AMP) * Math.PI) / 180;
        const short = len * (Math.cos(amp * swing) - Math.cos(amp)); // how much shorter it must be
        const lower = side[0] === 'F' ? FRONT_LOWER : HIND_LOWER;
        give = (Math.acos(Math.max(-1, 1 - short / lower)) * 180) / Math.PI;
    } else {
        const w = (v - STANCE) / (1 - STANCE);
        swing = Math.cos(Math.PI * w); // back → forward, easing at both ends
        lift = Math.sin(Math.PI * w) ** 1.2;
        // out from mid-swing, held, then pawed back onto the landing spot
        reach = ease((w - 0.3) / 0.45) * (1 - ease((w - 0.82) / 0.18));
    }
    if (side[0] === 'F') {
        // the fore legs fling out ahead: the shoulder swings past the landing angle and the knee
        // opens again before the hoof comes down
        out[`${side}_Shoulder`] = [0, 0, FRONT_AMP * swing - 10 * lift - FORE_REACH * reach - 0.5 * give];
        out[`${side}_Knee`] = [0, 0, 95 * lift * (1 - 0.7 * reach) + give];
        out[`${side}_Fetlock`] = [0, 0, 40 * lift];
    } else {
        out[`${side}_Hip`] = [0, 0, HIND_REST + HIND_AMP * swing - 14 * lift + 0.5 * give];
        out[`${side}_Hock`] = [0, 0, -70 * lift - give];
        out[`${side}_Fetlock`] = [0, 0, 60 * lift];
    }
};
const gallopPose = (t) => {
    const u = t / WALK;
    const o = {};
    for (const side of ['FR', 'FL', 'HR', 'HL']) leg(o, side, u);
    // rocking: + Z on the root tips the nose down (fore hooves striking), − Z up (pushing off)
    const rock = Math.sin(TAU * (u - 0.25));
    o.Root = [0, 0, 3 * rock];
    o.Neck = [0, 0, -9 * rock];
    o.Head = [0, 0, -4 * Math.sin(TAU * (u - 0.2))];
    o.Tail0 = [0, 6 * Math.sin(TAU * u), -14 + 6 * rock];
    o.Tail1 = [0, 8 * Math.sin(TAU * u - 0.8), -6];
    // the knight leans into the gallop and rides the rocking
    o.RiderHips = [0, 0, 12 - 4 * rock];
    o.RiderSpine = [0, 0, 6 + 3 * Math.sin(TAU * u + 0.6)];
    o.R_UpperArm = [0, 0, 6 * Math.sin(TAU * u + 1.2)];
    return o;
};
// legs straight at the ends of a sweep reach the ground only this much lower; and up off it
// in the airborne beat (fore hooves gone at 0.92, the hind one lands at 1)
const gallopMove = (t) => {
    const u = (t % WALK) / WALK;
    const air = Math.min(Math.abs(u - 0.96), 1 - Math.abs(u - 0.96));
    const drop = FRONT_LEN * (1 - Math.cos((FRONT_AMP * Math.PI) / 180));
    return [0, -drop + 0.03 * Math.exp(-((air / 0.05) ** 2)), 0];
};
clip('walk', WALK, gallopPose, gallopMove);

// --- idle: breathing, a slow head dip, tail swishes, the knight shifts his sword
const IDLE = 4;
clip('idle', IDLE, (t) => {
    const u = t / IDLE;
    const breathe = Math.sin(TAU * 2 * u);
    return {
        Back: [0, 0, 0.8 * breathe],
        Chest: [0, 0, -0.8 * breathe],
        Neck: [0, 2 * Math.sin(TAU * u), 5 * Math.max(0, Math.sin(TAU * u)) ** 2],
        Head: [0, 0, 3 * Math.sin(TAU * u + 0.5)],
        Tail0: [0, 12 * Math.sin(TAU * 2 * u) * Math.max(0, Math.sin(TAU * u)), 0],
        Tail1: [0, 10 * Math.sin(TAU * 2 * u - 0.9), 0],
        RiderSpine: [0, 3 * Math.sin(TAU * u + 1), 0],
        RiderHead: [0, 8 * Math.sin(TAU * u + 2), 0],
        R_UpperArm: [0, 0, 4 * Math.sin(TAU * u)],
    };
});

// --- fire: the knight raises the sword behind his shoulder, then hews forward and down past
// the horse's shoulder; the horse tosses its head and stamps a fore hoof. Blow at 0.5 s.
const FIRE = 1.0;
// + X on the upper arm, − X on the hand: the blade comes down out past the horse's right
// shoulder (its tip ~0.3 off the centre line at the blow), not into the neck
const UX = 30;
const HX = -60;
export const FIRE_HIT = 0.5;
const firePose = (t) => ({
    // − Z lifts the forward-hanging arm up and lays the upright blade back over the shoulder;
    // + Z brings the arm forward-down and tips the blade forward and down (−X, −Y)
    R_UpperArm: keys([[0, [0, 0, 0]], [0.34, [-20, 0, -100]], [0.5, [UX, 0, 35]], [0.62, [UX, 0, 40]], [1, [0, 0, 0]]], t),
    R_Forearm: keys([[0, [0, 0, 0]], [0.34, [0, 0, -20]], [0.5, [0, 0, 45]], [0.62, [0, 0, 50]], [1, [0, 0, 0]]], t),
    R_Hand: keys([[0, [0, 0, 0]], [0.34, [0, 0, -10]], [0.5, [HX, 0, 40]], [1, [0, 0, 0]]], t),
    // − Y turns his right (−Z) shoulder back for the swing, + Y forward into the blow
    // − X leans him out over his right side, after the blow
    RiderSpine: keys([[0, [0, 0, 0]], [0.34, [0, -18, -6]], [0.5, [-10, 14, 12]], [0.62, [-12, 16, 14]], [1, [0, 0, 0]]], t),
    RiderChest: keys([[0, [0, 0, 0]], [0.34, [0, -10, 0]], [0.5, [0, 8, 6]], [1, [0, 0, 0]]], t),
    Neck: keys([[0, [0, 0, 0]], [0.3, [0, 0, -9]], [0.5, [0, 0, 6]], [1, [0, 0, 0]]], t),
    FR_Shoulder: keys([[0, [0, 0, 0]], [0.3, [0, 0, -22]], [0.48, [0, 0, 2]], [1, [0, 0, 0]]], t),
    FR_Knee: keys([[0, [0, 0, 0]], [0.3, [0, 0, 60]], [0.48, [0, 0, 0]], [1, [0, 0, 0]]], t),
    Tail0: keys([[0, [0, 0, 0]], [0.5, [0, 14, 0]], [1, [0, 0, 0]]], t),
});
clip('fire', FIRE, firePose);

// --- fireWalk: the same blow at the gallop (played instead of fire when he attacks on the
// move): the horse gallops on — two strides, so FIRE must stay a whole number of WALKs — and
// the knight's swing rides on top of the gallop's seat; the stamp and the head toss are left out
// (the neck keeps the gallop's nod with half the toss on it)
if (Math.abs(FIRE / WALK - Math.round(FIRE / WALK)) > 1e-6) throw new Error('FIRE must be a whole number of gallop strides');
const RIDER_BLOW = ['R_UpperArm', 'R_Forearm', 'R_Hand', 'RiderChest'];
const addDeg = (a = [0, 0, 0], b = [0, 0, 0], w = 1) => a.map((v, i) => v + w * b[i]);
clip(
    'fireWalk',
    FIRE,
    (t) => {
        const g = gallopPose(t % WALK);
        const f = firePose(t);
        const o = { ...g };
        for (const b of RIDER_BLOW) o[b] = f[b];
        o.RiderSpine = addDeg(g.RiderSpine, f.RiderSpine);
        o.Neck = addDeg(g.Neck, f.Neck, 0.5);
        return o;
    },
    gallopMove,
);

// --- death: the forelegs buckle, it pitches onto its knees, then rolls onto its +Z side
const DEATH = 1.6;
clip(
    'death',
    DEATH,
    (t) => ({
        Root: keys([[0, [0, 0, 0]], [0.45, [0, 0, 12]], [1.25, [82, 0, 4]], [1.6, [86, 0, 2]]], t),
        FR_Shoulder: keys([[0, [0, 0, 0]], [0.45, [0, 0, -25]], [1.25, [0, 0, -10]]], t),
        FL_Shoulder: keys([[0, [0, 0, 0]], [0.45, [0, 0, -28]], [1.25, [0, 0, -14]]], t),
        FR_Knee: keys([[0, [0, 0, 0]], [0.45, [0, 0, 95]], [1.25, [0, 0, 50]]], t),
        FL_Knee: keys([[0, [0, 0, 0]], [0.45, [0, 0, 100]], [1.25, [0, 0, 55]]], t),
        HR_Hock: keys([[0.3, [0, 0, 0]], [0.8, [0, 0, -30]], [1.4, [0, 0, -10]]], t),
        HL_Hock: keys([[0.3, [0, 0, 0]], [0.8, [0, 0, -34]], [1.4, [0, 0, -14]]], t),
        Neck: keys([[0, [0, 0, 0]], [0.45, [0, 0, -14]], [1.25, [-20, 0, 10]], [1.6, [-26, 0, 14]]], t),
        Tail0: keys([[0, [0, 0, 0]], [1.6, [0, 0, 30]]], t),
        RiderSpine: keys([[0, [0, 0, 0]], [0.45, [0, 0, 25]], [1.25, [-15, 0, 35]]], t),
        R_UpperArm: keys([[0, [0, 0, 0]], [0.6, [0, 0, 60]], [1.3, [25, 0, 85]]], t),
    }),
    // sink onto the knees, then lift a little so the body lies on its side, not in the ground
    (t) => keys([[0, [0, 0, 0]], [0.45, [0, -0.09, 0]], [1.25, [0, 0.11, 0]], [1.6, [0, 0.1, 0]]], t),
);

console.log(`walk stride ${STRIDE.toFixed(3)} GLB units per loop; hind amp ${HIND_AMP.toFixed(1)}°; fire hits at ${FIRE_HIT}s`);
await io.write(outFile, doc);
