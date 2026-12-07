// The big archer (Tripo mesh on a Mixamo skeleton, exported without clips): the quiver and its
// arrows — weighted to the left thigh by the auto-rig — are rebound rigidly to the upper chest, and
// walk / idle / fire / death are authored on the rest pose. With a bow (a separate Tripo object, its
// string a loose part), the bow joins the archer's mesh — one mesh, one material, as the GPU-skinned
// pools draw it: the two textures share one atlas — rigid in the left hand, and the string's middle
// rides a joint of its own that the draw hand pulls back.
//   node scripts/glb-rig-archer-big.mjs misc/model-viewer/raw/archer-big.glb out.glb [misc/model-viewer/raw/bow.glb]
// Model space as exported: facing +Z, +Y up, his left side +X. A clip's rotation at a joint is a
// WORLD-frame turn d applied on top of everything above it: a bone's world rotation becomes
// (its ancestors' turns) · d · (its rest world rotation). Euler offsets are degrees about the world
// axes (d = Rz·Ry·Rx): "+X" swings a hanging leg's foot back (−Z) and tips the head down.
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { load, qmul, qrot } from './glb-sample.mjs';

const [inFile, outFile, bowFile] = process.argv.slice(2);
const { io, doc } = await load(inFile);
const root = doc.getRoot();
const buffer = root.listBuffers()[0];

// 1. bone names without the mixamorig: prefix
for (const n of root.listNodes()) if (n.getName().startsWith('mixamorig:')) n.setName(n.getName().slice('mixamorig:'.length));
const byName = new Map(root.listNodes().map((n) => [n.getName(), n]));
const joint = (name) => {
    const n = byName.get(name);
    if (!n) throw new Error(`no joint ${name}`);
    return n;
};
const parentOf = new Map();
for (const n of root.listNodes()) for (const c of n.listChildren()) parentOf.set(c, n);

// 2. the quiver and arrows: every mesh island (welded by position, joined along triangles) that
// reaches up behind the right shoulder, rigid on the upper chest
{
    const skin = root.listSkins()[0];
    const chest = skin.listJoints().indexOf(joint('Spine2'));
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
    const body = [...islands.values()].sort((a, b) => b.length - a.length)[0];
    let moved = 0;
    let parts = 0;
    // behind the shoulders, on his right (−X), above the collar
    const quiverish = (q) => q[1] > 0.76 && q[2] < -0.07 && q[0] < -0.03;
    // every loose part on his back: the arrows, and the quiver itself (it runs diagonally down to
    // the left hip, so it is not all up there)
    for (const list of islands.values()) {
        if (list === body) continue;
        let back = 0;
        for (const i of list) if (P.getElement(i, p)[2] < -0.05) back++;
        if (back === list.length) {
            for (const i of list) {
                J.setElement(i, [chest, 0, 0, 0]);
                W.setElement(i, [1, 0, 0, 0]);
            }
            moved += list.length;
            parts++;
        }
    }
    // a quiver grown into the body mesh: its vertices there too
    if (moved === 0) {
        for (const i of body) {
            if (!quiverish(P.getElement(i, p))) continue;
            J.setElement(i, [chest, 0, 0, 0]);
            W.setElement(i, [1, 0, 0, 0]);
            moved++;
        }
    }
    console.log(`quiver: ${moved} vertices${parts ? ` in ${parts} parts` : ' (from the body mesh)'} rigid on the chest`);
}

// 2b. the beard and face: the auto-rig let the shoulders pull them (a drawing arm dragged the beard
// sideways). In front of the neck, between the shoulders, their weight goes to the neck — fading to
// the chest down the beard
{
    const skin = root.listSkins()[0];
    const js = skin.listJoints();
    const neckJ = js.indexOf(joint('Neck'));
    const chestJ = js.indexOf(joint('Spine2'));
    const neckY = joint('Neck').getWorldTranslation()[1];
    const prim = root.listMeshes()[0].listPrimitives()[0];
    const P = prim.getAttribute('POSITION');
    const J = prim.getAttribute('JOINTS_0');
    const W = prim.getAttribute('WEIGHTS_0');
    const pulls = new Set(js.map((j, i) => (/(Shoulder|Arm|Hand)/.test(j.getName()) ? i : -1)).filter((i) => i >= 0));
    const p = [];
    const j = [];
    const w = [];
    let moved = 0;
    for (let i = 0; i < P.getCount(); i++) {
        P.getElement(i, p);
        if (p[1] < neckY - 0.15 || Math.abs(p[0]) > 0.12 || p[2] < 0) continue;
        J.getElement(i, j);
        W.getElement(i, w);
        let lost = 0;
        for (let k = 0; k < 4; k++) if (w[k] > 0 && pulls.has(j[k])) (lost += w[k]), (w[k] = 0);
        if (lost === 0) continue;
        const toNeck = Math.min(1, Math.max(0, (p[1] - (neckY - 0.15)) / 0.12));
        for (const [jt, amt] of [[neckJ, lost * toNeck], [chestJ, lost * (1 - toNeck)]]) {
            if (amt <= 0) continue;
            let k = j.indexOf(jt);
            if (k < 0 || (w[k] === 0 && j[k] !== jt)) k = w.findIndex((x, kk) => j[kk] === jt);
            if (k < 0) k = w.indexOf(Math.min(...w));
            if (j[k] !== jt) (w[k] = 0), (j[k] = jt);
            w[k] += amt;
        }
        const sum = w.reduce((a, b) => a + b, 0);
        J.setElement(i, j);
        W.setElement(i, w.map((x) => x / sum));
        moved++;
    }
    console.log(`beard: ${moved} vertices freed from the shoulders`);
}

// 3. clip machinery
const qinv = (q) => [-q[0], -q[1], -q[2], q[3]];
const qaxis = (ax, deg) => {
    const h = (deg * Math.PI) / 360;
    return [ax[0] * Math.sin(h), ax[1] * Math.sin(h), ax[2] * Math.sin(h), Math.cos(h)];
};
const ID = [0, 0, 0, 1];
const euler = ([x, y, z]) => qmul(qmul(qaxis([0, 0, 1], z), qaxis([0, 1, 0], y)), qaxis([1, 0, 0], x));
const qslerp = (a, b, u) => {
    let d = a[0] * b[0] + a[1] * b[1] + a[2] * b[2] + a[3] * b[3];
    const s = d < 0 ? -1 : 1;
    d = Math.abs(d);
    if (d > 0.9995) {
        const o = a.map((v, k) => v + (s * b[k] - v) * u);
        const l = Math.hypot(...o);
        return o.map((v) => v / l);
    }
    const th = Math.acos(d);
    const wa = Math.sin((1 - u) * th) / Math.sin(th);
    const wb = (s * Math.sin(u * th)) / Math.sin(th);
    return a.map((v, k) => v * wa + b[k] * wb);
};
/** shortest turn taking direction a onto direction b */
const qbetween = (a, b) => {
    const na = Math.hypot(...a);
    const nb = Math.hypot(...b);
    const u = a.map((v) => v / na);
    const v = b.map((x) => x / nb);
    const c = [u[1] * v[2] - u[2] * v[1], u[2] * v[0] - u[0] * v[2], u[0] * v[1] - u[1] * v[0]];
    const w = 1 + u[0] * v[0] + u[1] * v[1] + u[2] * v[2];
    const q = [c[0], c[1], c[2], w];
    const l = Math.hypot(...q);
    return q.map((x) => x / l);
};
const worldRot = (n) => {
    let q = ID;
    for (let p = n; p; p = parentOf.get(p)) q = qmul(p.getRotation(), q);
    return q;
};
const restPos = new Map();
for (const n of root.listNodes()) {
    const m = n.getWorldMatrix();
    restPos.set(n.getName(), [m[12], m[13], m[14]]);
}
const sub = (a, b) => a.map((v, k) => v - b[k]);
const add3 = (a, b) => a.map((v, k) => v + b[k]);
const scale3 = (a, s) => a.map((v) => v * s);
const len3 = (a) => Math.hypot(...a);
const lerp3 = (a, b, u) => a.map((v, k) => v + (b[k] - v) * u);
const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const norm = (a) => scale3(a, 1 / len3(a));

/**
 * A pose under construction: turns (world-frame d per joint) set parent before child, so each
 * joint knows its accumulated world turn and where it now stands.
 */
class Pose {
    constructor() {
        this.d = new Map();
    }
    acc(name) {
        let q = ID;
        const chain = [];
        for (let n = joint(name); n && n.getName() !== 'Armature'; n = parentOf.get(n)) chain.unshift(n.getName());
        for (const c of chain) q = qmul(q, this.d.get(c) ?? ID);
        return q;
    }
    /** where joint `name` stands in this pose (the root translation left out) */
    pos(name) {
        const n = joint(name);
        const p = parentOf.get(n);
        if (!p || p.getName() === 'Armature') return restPos.get(name);
        return add3(this.pos(p.getName()), qrot(this.acc(p.getName()), sub(restPos.get(name), restPos.get(p.getName()))));
    }
    set(name, q) {
        this.d.set(name, q);
    }
    turn(name, e) {
        this.d.set(name, euler(e));
    }
    /** as turn, then tipped about the world's X axis (positive: the bone's top toward +Z, forward) */
    turnTipped(name, e, tipDeg) {
        this.d.set(name, qmul(euler([tipDeg, 0, 0]), euler(e)));
    }
    /**
     * turn joint `name` so its bone (toward `child`) points along world `dir`, blended by w — from
     * the rest, or with `fromTurn` from the turn the joint already has
     */
    aim(name, child, dir, w = 1, fromTurn = false) {
        const parent = parentOf.get(joint(name)).getName();
        const pacc = parent === 'Armature' ? ID : this.acc(parent);
        const now = qrot(pacc, sub(restPos.get(child), restPos.get(name)));
        // the whole world turn wanted, then what is left for this joint after its ancestors
        const want = qmul(qbetween(now, dir), pacc);
        const d = qmul(qinv(pacc), want);
        this.d.set(name, qslerp(fromTurn ? (this.d.get(name) ?? ID) : ID, d, w));
    }
    /**
     * Two-bone reach: upper (→ mid) and mid (→ end) so `end` lands on `target`, the elbow bending
     * toward `pole`.
     */
    reach(upper, mid, end, target, pole, w = 1, fromTurn = false) {
        const a = len3(sub(restPos.get(mid), restPos.get(upper)));
        const b = len3(sub(restPos.get(end), restPos.get(mid)));
        const s = this.pos(upper);
        let to = sub(target, s);
        const d = Math.min(len3(to), (a + b) * 0.999);
        to = norm(to);
        // elbow: off the shoulder→target line toward the pole
        const cosA = (a * a + d * d - b * b) / (2 * a * d);
        const sinA = Math.sqrt(Math.max(0, 1 - cosA * cosA));
        const side = norm(sub(pole, scale3(to, pole[0] * to[0] + pole[1] * to[1] + pole[2] * to[2])));
        const elbow = add3(s, add3(scale3(to, a * cosA), scale3(side, a * sinA)));
        this.aim(upper, mid, sub(elbow, s), w, fromTurn);
        const tip = add3(s, scale3(to, d));
        const e = this.pos(mid);
        this.aim(mid, end, sub(lerp3(e, tip, 1), e), w, fromTurn);
    }
}

const FPS = 30;
const TAU = Math.PI * 2;
const deg = Math.PI / 180;
const ease = (u) => (u <= 0 ? 0 : u >= 1 ? 1 : u * u * (3 - 2 * u));
/** piecewise keys [[t, value], …] eased between — a number or an array */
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

/** One clip: `build(t)` → a Pose, `move(t)` → Hips offset [x, y, z] (world = Armature space) */
function clip(name, duration, build, move) {
    const frames = Math.round(duration * FPS) + 1;
    const times = new Float32Array(frames).map((_, f) => (f / (frames - 1)) * duration);
    const poses = Array.from(times, (t) => build(t));
    const names = new Set(poses.flatMap((p) => [...p.d.keys()]));
    const anim = doc.createAnimation(name);
    const input = doc.createAccessor().setType('SCALAR').setArray(times).setBuffer(buffer);
    const track = (node, path, type, arr) => {
        const output = doc.createAccessor().setType(type).setArray(arr).setBuffer(buffer);
        const sampler = doc.createAnimationSampler().setInput(input).setOutput(output).setInterpolation('LINEAR');
        anim.addSampler(sampler).addChannel(doc.createAnimationChannel().setTargetNode(node).setTargetPath(path).setSampler(sampler));
    };
    for (const jn of names) {
        const node = joint(jn);
        const pw = worldRot(parentOf.get(node));
        const rest = node.getRotation();
        const out = new Float32Array(frames * 4);
        let prev = null;
        for (let f = 0; f < frames; f++) {
            let q = qmul(qmul(qmul(qinv(pw), poses[f].d.get(jn) ?? ID), pw), rest);
            // keep neighbouring keys on the same hemisphere (no flips in the LINEAR blend)
            if (prev && q[0] * prev[0] + q[1] * prev[1] + q[2] * prev[2] + q[3] * prev[3] < 0) q = q.map((v) => -v);
            out.set(q, f * 4);
            prev = q;
        }
        track(node, 'rotation', 'VEC4', out);
    }
    if (move) {
        const h = joint('Hips');
        const base = h.getTranslation();
        const out = new Float32Array(frames * 3);
        for (let f = 0; f < frames; f++) out.set(add3(base, move(times[f])), f * 3);
        track(h, 'translation', 'VEC3', out);
    }
    console.log(`${name}: ${duration}s, ${names.size} joints${move ? ' + hips' : ''}`);
}

// --- the legs of a walk: a planted foot glides back at an even pace (as the body walks on, so it
// never slides), the lifted one comes through on a smooth curve that leaves and meets the ground at
// that same glide. x −1 forward … +1 back; w 0..1 through the swing (−1 planted).
const LEG = restPos.get('Hips')[1] - restPos.get('LeftFoot')[1]; // hip → ankle
const legPhase = (u) => {
    const q = ((u % 1) + 1) % 1;
    if (q < 0.5) return { x: -1 + 4 * q, w: -1 };
    const w = (q - 0.5) / 0.5;
    const w2 = w * w;
    const w3 = w2 * w;
    // Hermite from +1 to −1 with the stance's glide (+2 per swing) at both ends
    return { x: 2 * w3 - 3 * w2 + 1 + 2 * (w3 - 2 * w2 + w) - (-2 * w3 + 3 * w2) + 2 * (w3 - w2), w };
};

// --- walk: a steady march, one loop = two steps
const WALK = 1.0;
const AMP = 24; // thigh sweep each way (deg)
const CARRY = [0, -90, 0]; // the bow hand's turn while walking and standing (the bow fore and aft)
const CARRY_TIP = 30; // … and the bow tipped forward, not upright: its top leads, its bottom trails
const IN_DEG = 7; // feet in toward the middle from the wide rest stance (deg)
const STRIDE = 2 * 2 * LEG * Math.sin(AMP * deg);
const walkPose = (u) => {
    const P = new Pose();
    // the pelvis turns a little with the stepping leg, the chest against it
    P.turn('Hips', [0, 4 * Math.sin(TAU * u), 0]);
    P.turn('Spine', [3, 0, 0]);
    // the chest (and the quiver on it) stays nearly still: it takes back the pelvis' turn
    P.turn('Spine1', [0, -3 * Math.sin(TAU * u), 0]);
    P.turn('Spine2', [0, -1 * Math.sin(TAU * u), 0.6 * Math.sin(TAU * u)]);
    P.turn('Neck', [0, 4 * Math.sin(TAU * u), 0]);
    P.turn('Head', [-2 + 1.5 * Math.sin(TAU * 2 * u), 2 * Math.sin(TAU * u), 0]);
    const swings = {};
    for (const [side, off] of [['Left', 0], ['Right', 0.5]]) {
        const { x, w } = legPhase(u + off);
        const air = w >= 0;
        const lift = air ? Math.sin(Math.PI * w) : 0;
        // the knee folds as the leg comes through, most just after mid-swing; a little give on landing
        const knee = air ? 55 * Math.sin(Math.PI * Math.min(1, w * 1.15)) : 8 * Math.max(0, Math.sin(Math.PI * ((x + 1) / 2)));
        const thigh = AMP * x - 0.45 * knee;
        // the rest pose stands with the feet wide apart (legs splayed ~9° out): walking, the feet
        // come in under the body (+Z swings a hanging leg's foot toward +X: the left leg turns −Z)
        const s = side === 'Left' ? 1 : -1;
        P.turn(`${side}UpLeg`, [thigh, 0, -s * IN_DEG]);
        P.turn(`${side}Leg`, [knee, 0, 0]);
        // the sole flat on the ground; in the air the toes hang a little, then come up to land
        const flat = air ? 1 - ease(lift / 0.4) : 1;
        P.turn(`${side}Foot`, [-(thigh + knee) * flat + (air ? -10 * lift : 0), 0, s * IN_DEG]);
        swings[side] = x;
    }
    // arms down from the A-pose and swinging against the legs (the left arm with the right leg)
    for (const [side, s] of [['Left', 1], ['Right', -1]]) {
        const legX = swings[side];
        P.turn(`${side}Shoulder`, [0, 0, 0]);
        // the bow arm a little wider, so the bow clears his leg
        P.turn(`${side}Arm`, [-18 * legX, 0, -s * (side === 'Left' ? 22 : 30)]);
        P.turn(`${side}ForeArm`, [-14 - 10 * Math.max(0, -legX), 0, 0]);
    }
    // the bow carried alongside, pointing fore and aft (not across his legs)
    P.turnTipped('LeftHand', CARRY, CARRY_TIP);
    return P;
};
// the hips ride lowest as one foot hands over to the other, highest over the planted foot
const walkMove = (t) => [0, -LEG * (1 - Math.cos(AMP * deg)) * 0.25 * (1 + Math.cos((2 * TAU * t) / WALK)), 0];
clip('walk', WALK, (t) => walkPose(t / WALK), walkMove);

// --- idle: standing at ease, breathing, now and then a look round
const IDLE = 4;
clip('idle', IDLE, (t) => {
    const u = t / IDLE;
    const P = new Pose();
    const breathe = Math.sin(TAU * 2 * u);
    P.turn('Spine1', [-1.2 * breathe, 0, 0]);
    P.turn('Spine2', [-1.5 * breathe, 0, 0]);
    P.turn('Neck', [0.8 * breathe, 0, 0]);
    P.turn('Head', [1, keys([[0, 0], [1.2, 0], [1.8, 18], [2.6, 18], [3.2, 0], [4, 0]], t), 0]);
    for (const [side, s] of [['Left', 1], ['Right', -1]]) {
        P.turn(`${side}Arm`, [2 * breathe, 0, -s * ((side === 'Left' ? 24 : 32) + 1.5 * breathe)]);
        P.turn(`${side}ForeArm`, [-16, 0, 0]);
    }
    P.turnTipped('LeftHand', CARRY, CARRY_TIP);
    // weight a touch onto the right leg
    P.turn('Hips', [0, 0, -1.5]);
    P.turn('LeftUpLeg', [0, 0, 1.5]);
    P.turn('RightUpLeg', [0, 0, 1.5]);
    return P;
}, (t) => [0.006 * Math.sin((TAU * t) / IDLE), -0.003 * (1 + Math.sin((TAU * 2 * t) / IDLE)), 0]);

// --- fire: side-on to the target, bow arm up, the string hand nocks at the grip, draws to the
// jaw, holds, looses at FIRE_HIT (the hand flicks back past the ear), then both come down
const FIRE = 1.3;
const FIRE_HIT = 0.8;
const firePose = (t) => {
    const P = new Pose();
    // turn side-on: the left shoulder toward the target (+Z), the hips half as much
    const side = keys([[0, 0], [0.25, 1], [1.05, 1], [1.3, 0]], t);
    P.turn('Hips', [0, -28 * side, 0]);
    P.turn('Spine', [0, -10 * side, 0]);
    P.turn('Spine1', [-3 * side, -10 * side, 0]);
    P.turn('Spine2', [-3 * side, -12 * side, 2 * side]);
    // the head looks down the arrow
    P.turn('Neck', [0, 30 * side, 0]);
    P.turn('Head', [3 * side, 22 * side, 4 * side]);
    // the feet stay as they were: the legs turn back against the hips
    P.turn('LeftUpLeg', [0, 28 * side, 0]);
    P.turn('RightUpLeg', [0, 28 * side, 0]);
    // Turned side-on, his chest faces his right (−X) and his back his left (+X): the string arm
    // must stay on the chest's outside and its elbow go back along the arrow, a little toward his
    // back — never across the chest.
    // bow arm: raised half-bent in front of the chest to nock, then pushed out straight at the
    // target as the string comes back, a touch above level
    const up = keys([[0, 0], [0.25, 1], [1.0, 1], [1.3, 0]], t);
    const push = keys([[0, 0], [0.25, 0], [0.6, 1], [1.0, 1], [1.3, 0]], t);
    const aimDir = norm([0.02, 0.06, 1]);
    const lShoulder = P.pos('LeftArm');
    const armLen = len3(sub(restPos.get('LeftForeArm'), restPos.get('LeftArm'))) + len3(sub(restPos.get('LeftHand'), restPos.get('LeftForeArm')));
    const nockAt = add3(lShoulder, [-0.24, -0.08, 0.1]); // bent, in front of the chest (which faces −X)
    const outAt = add3(lShoulder, scale3(aimDir, armLen * 0.995));
    // its elbow down and out to the left
    P.reach('LeftArm', 'LeftForeArm', 'LeftHand', lerp3(nockAt, outAt, push), [0.6, -1, 0], up);
    // from the carrying grip (as in walk and idle) into the shooting one
    P.turnTipped('LeftHand', [CARRY[0] * (1 - up), CARRY[1] * (1 - up), CARRY[2] * (1 - up) - 20 * up], CARRY_TIP * (1 - up));
    // string hand: rest (by the hip) → up the right side, in front of the chest → at the grip →
    // anchored at the jaw → flicked back past the ear → down again round the outside
    const grip = add3(P.pos('LeftHand'), [-0.02, 0.0, -0.03]);
    const head = P.pos('Head');
    const jaw = add3(head, [-0.045, -0.01, 0.03]);
    const loose = add3(head, [-0.07, 0.0, -0.08]);
    const rest = P.pos('RightHand');
    const rShoulder = P.pos('RightArm');
    const outside = add3(rShoulder, [-0.12, -0.1, 0.14]); // ahead of the chest, on its right
    const nockT = 0.25;
    const target =
        t < nockT * 0.55
            ? lerp3(rest, outside, ease(t / (nockT * 0.55)))
            : t < nockT
              ? lerp3(outside, grip, ease((t - nockT * 0.55) / (nockT * 0.45)))
              : t < 0.65
                ? // drawn back on an arc bowing out over the chest's side (−X), not straight through it
                  add3(lerp3(add3(P.pos('LeftHand'), [-0.02, 0, -0.03]), jaw, ease((t - nockT) / 0.4)), [-0.09 * Math.sin((Math.PI * (t - nockT)) / 0.4), 0, 0])
                : t < FIRE_HIT
                  ? jaw
                  : t < 0.92
                    ? lerp3(jaw, loose, ease((t - FIRE_HIT) / 0.12))
                    : t < 1.08
                      ? lerp3(loose, outside, ease((t - 0.92) / 0.16))
                      : lerp3(outside, rest, ease((t - 1.08) / 0.22));
    const pull = keys([[0, 0], [0.12, 1], [1.05, 1], [1.3, 0]], t);
    // the elbow: down and out while it reaches forward, then up and back along the arrow,
    // a little toward his back (+X), never toward the chest (−X)
    const drawn = keys([[0, 0], [nockT, 0], [0.55, 1], [1.0, 1], [1.2, 0]], t);
    const pole = lerp3([-1, -0.6, 0], [-1, -0.2, -0.6], drawn);
    P.reach('RightArm', 'RightForeArm', 'RightHand', target, pole, pull);
    // fingers hooked on the string while drawing, open after the loose
    const hook = keys([[0, 0], [0.25, 1], [FIRE_HIT, 1], [FIRE_HIT + 0.05, 0], [1.3, 0]], t);
    for (const f of ['Index', 'Middle', 'Ring']) {
        for (const k of [1, 2, 3]) P.turn(`RightHand${f}${k}`, [0, 0, 35 * hook]);
    }
    // the bow hand closes round the grip
    const grab = keys([[0, 0], [0.2, 1], [1.05, 1], [1.3, 0]], t);
    for (const f of ['Index', 'Middle', 'Ring', 'Pinky']) {
        for (const k of [1, 2, 3]) P.turn(`LeftHand${f}${k}`, [0, 0, -60 * grab]);
    }
    return P;
};
clip('fire', FIRE, firePose);

// --- death: struck, the knees go, he falls on his back, rolls a little onto his left, and both
// arms settle to that side: the bow arm out on the ground, the right arm over his chest after it
const DEATH = 1.4;
const DEATH_DROP = [0, -0.35, -0.12]; // the hips' last move (lying, about a hand above the ground)
const DEATH_ROLL = 14; // degrees onto his left side
clip(
    'death',
    DEATH,
    (t) => {
        const P = new Pose();
        // − X tips the body back (its head toward −Z)
        P.turn('Hips', keys([[0, [0, 0, 0]], [0.35, [8, 0, 0]], [1.1, [-82, 0, -DEATH_ROLL * 0.7]], [1.4, [-86, 0, -DEATH_ROLL]]], t));
        P.turn('Spine1', keys([[0, [0, 0, 0]], [0.35, [14, 0, 0]], [1.1, [-4, 0, 0]]], t));
        // the head lolls to his left, after the arms
        P.turn('Neck', keys([[0, [0, 0, 0]], [0.35, [10, 0, 0]], [1.0, [-20, 0, 0]], [1.4, [-12, 35, -10]]], t));
        for (const [side, s] of [['Left', 1], ['Right', -1]]) {
            P.turn(`${side}UpLeg`, keys([[0, [0, 0, 0]], [0.35, [-35, 0, 0]], [1.1, [-10, 0, -s * 8]]], t));
            P.turn(`${side}Leg`, keys([[0, [0, 0, 0]], [0.35, [60, 0, 0]], [1.1, [20, 0, 0]]], t));
            // the bow arm flung up as he goes over; the right one only jolts (it goes over his chest later)
            const flung = side === 'Left' ? [[1.1, [-60, 0, s * 20]], [1.4, [-70, 0, s * 30]]] : [];
            P.turn(`${side}Arm`, keys([[0, [0, 0, -s * 30]], [0.4, [-30, 0, -s * 20]], ...flung], t));
            P.turn(`${side}ForeArm`, keys([[0, [0, 0, 0]], [0.4, [-40, 0, 0]], [1.4, [-10, 0, 0]]], t));
        }
        // the arms settle: where they lie, in the pose before the clip's sinking (DEATH_DROP)
        const settle = keys([[0, 0], [0.85, 0], [1.3, 1]], t);
        // the right arm on its way over from early on, in one long sweep (no swing out and back)
        const settleR = keys([[0, 0], [0.4, 0], [1.3, 1]], t);
        if (settleR > 0) {
            const groundY = -DEATH_DROP[1];
            const lShoulder = P.pos('LeftArm');
            const hips = P.pos('Hips');
            // the bow arm out to his left, on the ground, a little bent
            if (settle > 0) P.reach('LeftArm', 'LeftForeArm', 'LeftHand', [lShoulder[0] + 0.3, groundY + 0.03, lShoulder[2] + 0.1], [0, 1, -0.4], settle, true);
            // the right arm over his belly, its hand fallen to the left of it
            P.reach('RightArm', 'RightForeArm', 'RightHand', [hips[0] + 0.1, hips[1] + 0.09, hips[2] - 0.06], [-0.6, 1, 0], settleR, true);
            // the bow flat on the ground beside him
            P.turn('LeftHand', [-40 * settle, 0, 0]);
        }
        return P;
    },
    // sinks with the knees, then lies on the ground (the hips about a hand above it)
    (t) => keys([[0, [0, 0, 0]], [0.35, [0, -0.12, 0.01]], [1.1, [0, -0.34, -0.1]], [1.4, DEATH_DROP]], t),
);

// 4. the bow
if (bowFile) {
    const { doc: bowDoc } = await load(bowFile);
    const bowPrim = bowDoc.getRoot().listMeshes()[0].listPrimitives()[0];
    const BP = bowPrim.getAttribute('POSITION');
    const BN = bowPrim.getAttribute('NORMAL');
    const BUV = bowPrim.getAttribute('TEXCOORD_0');
    const bidx = Array.from(bowPrim.getIndices().getArray());
    const bn = BP.getCount();
    const q = [];
    // the bow as exported: standing along +Y (0 … 1), its string the loose part on the +X side;
    // the grip in the middle of the wood
    let gx0 = 9;
    let gx1 = -9;
    let sx = 0;
    let sy0 = 9;
    let sy1 = -9;
    const stringIdx = new Set();
    {
        // the string: the part off the wood (welded by position, joined along triangles)
        const weld = new Map();
        const g = new Int32Array(bn);
        for (let i = 0; i < bn; i++) {
            BP.getElement(i, q);
            const k = q.map((v) => Math.round(v * 1e4)).join(',');
            if (!weld.has(k)) weld.set(k, weld.size);
            g[i] = weld.get(k);
        }
        const up = Array.from({ length: weld.size }, (_, i) => i);
        const find = (x) => {
            while (up[x] !== x) x = up[x] = up[up[x]];
            return x;
        };
        for (let t = 0; t < bidx.length; t += 3) {
            const a = find(g[bidx[t]]);
            up[find(g[bidx[t + 1]])] = a;
            up[find(g[bidx[t + 2]])] = a;
        }
        const parts = new Map();
        for (let i = 0; i < bn; i++) {
            const r = find(g[i]);
            if (!parts.has(r)) parts.set(r, []);
            parts.get(r).push(i);
        }
        // the string: the part that is thinnest across (x) for its height
        let best = null;
        let bestRatio = 9;
        for (const list of parts.values()) {
            let x0 = 9, x1 = -9, y0 = 9, y1 = -9;
            for (const i of list) {
                BP.getElement(i, q);
                x0 = Math.min(x0, q[0]);
                x1 = Math.max(x1, q[0]);
                y0 = Math.min(y0, q[1]);
                y1 = Math.max(y1, q[1]);
            }
            const ratio = (x1 - x0) / Math.max(1e-6, y1 - y0);
            if (ratio < bestRatio && y1 - y0 > 0.5) (bestRatio = ratio), (best = { list, x: (x0 + x1) / 2, y0, y1 });
        }
        if (!best || parts.size < 2) throw new Error('bow: no separate string found');
        for (const i of best.list) stringIdx.add(i);
        sx = best.x;
        sy0 = best.y0;
        sy1 = best.y1;
        for (let i = 0; i < bn; i++) {
            if (stringIdx.has(i)) continue;
            BP.getElement(i, q);
            if (Math.abs(q[1] - 0.5 * (sy0 + sy1)) < 0.03) (gx0 = Math.min(gx0, q[0])), (gx1 = Math.max(gx1, q[0]));
        }
    }
    // Tripo's string is one long straight piece with vertices only at its ends — it can't bend.
    // In its place a thin tube in segments (its colour: the old string's average UV)
    {
        let su = 0;
        let sv = 0;
        let sr = 0;
        for (const i of stringIdx) {
            BUV.getElement(i, q);
            su += q[0];
            sv += q[1];
            BP.getElement(i, q);
            sr = Math.max(sr, Math.abs(q[0] - sx), Math.abs(q[2]));
        }
        su /= stringIdx.size;
        sv /= stringIdx.size;
        const SIDES = 6;
        const RINGS = 13;
        const keep = [];
        for (let t = 0; t < bidx.length; t += 3) if (!stringIdx.has(bidx[t])) keep.push(bidx[t], bidx[t + 1], bidx[t + 2]);
        const extra = { p: [], n: [], uv: [] };
        const base = BP.getCount();
        for (let r = 0; r < RINGS; r++) {
            const y = sy0 + ((sy1 - sy0) * r) / (RINGS - 1);
            for (let k = 0; k < SIDES; k++) {
                const a = (TAU * k) / SIDES;
                extra.p.push(sx + sr * Math.cos(a), y, sr * Math.sin(a));
                extra.n.push(Math.cos(a), 0, Math.sin(a));
                extra.uv.push(su, sv);
            }
        }
        for (let r = 0; r < RINGS - 1; r++) {
            for (let k = 0; k < SIDES; k++) {
                const a = base + r * SIDES + k;
                const b = base + r * SIDES + ((k + 1) % SIDES);
                keep.push(a, a + SIDES, b, b, a + SIDES, b + SIDES);
            }
        }
        const growB = (acc, more) => {
            const old = acc.getArray();
            const next = new old.constructor(old.length + more.length);
            next.set(old);
            next.set(more, old.length);
            acc.setArray(next);
        };
        growB(BP, extra.p);
        growB(BN, extra.n);
        growB(BUV, extra.uv);
        bidx.length = 0;
        bidx.push(...keep);
        stringIdx.clear();
        for (let i = base; i < BP.getCount(); i++) stringIdx.add(i);
    }
    const bnAll = BP.getCount();
    const BOW_LEN = 0.8; // as long as he is tall to the chin
    const ymid = 0.5 * (sy0 + sy1);
    const grip = [0.5 * (gx0 + gx1), ymid, 0];
    // where the bow stands at full draw: in the fist, upright, its string toward him (back along
    // the arrow), its belly toward the target
    const P = firePose(FIRE_HIT - 0.01);
    const handRot = (pose, name) => qmul(pose.acc(name), worldRot(joint(name)));
    const hFire = { r: handRot(P, 'LeftHand'), p: P.pos('LeftHand') };
    const hRest = { r: worldRot(joint('LeftHand')), p: restPos.get('LeftHand') };
    const palm = lerp3(P.pos('LeftHand'), P.pos('LeftHandMiddle1'), 0.75);
    const aim = norm([0.02, 0, 1]);
    // bow axes in the world: +X (its string side) back along the arrow, +Y up
    const bx = scale3(aim, -1);
    const by = [0, 1, 0];
    const bz = cross(bx, by);
    const bowToWorld = (v) => {
        const l = scale3(sub(v, grip), BOW_LEN);
        return add3(palm, add3(add3(scale3(bx, l[0]), scale3(by, l[1])), scale3(bz, l[2])));
    };
    const bowDirToWorld = (v) => norm(add3(add3(scale3(bx, v[0]), scale3(by, v[1])), scale3(bz, v[2])));
    // full-draw world → the bind pose (rigid on the left hand)
    const toRest = (w) => add3(hRest.p, qrot(hRest.r, qrot(qinv(hFire.r), sub(w, hFire.p))));
    const dirToRest = (w) => qrot(hRest.r, qrot(qinv(hFire.r), w));

    // the string's own joint, at its middle, a child of the left hand
    const skin = root.listSkins()[0];
    const hand = joint('LeftHand');
    const midWorld = bowToWorld([sx, ymid, 0]);
    const stringLocal = qrot(qinv(hFire.r), sub(midWorld, hFire.p));
    const stringNode = doc.createNode('BowString').setTranslation(stringLocal);
    hand.addChild(stringNode);
    parentOf.set(stringNode, hand);
    byName.set('BowString', stringNode);
    skin.addJoint(stringNode);
    const handJ = skin.listJoints().indexOf(hand);
    const stringJ = skin.listJoints().indexOf(stringNode);
    {
        // its inverse bind: rigid, column-major
        const m = stringNode.getWorldMatrix();
        const r = [m[0], m[1], m[2], m[4], m[5], m[6], m[8], m[9], m[10]];
        const t = [m[12], m[13], m[14]];
        const inv = [
            r[0], r[3], r[6], 0,
            r[1], r[4], r[7], 0,
            r[2], r[5], r[8], 0,
            -(r[0] * t[0] + r[1] * t[1] + r[2] * t[2]),
            -(r[3] * t[0] + r[4] * t[1] + r[5] * t[2]),
            -(r[6] * t[0] + r[7] * t[1] + r[8] * t[2]),
            1,
        ];
        const ibm = skin.getInverseBindMatrices();
        const old = ibm.getArray();
        const next = new Float32Array(old.length + 16);
        next.set(old);
        next.set(inv, old.length);
        ibm.setArray(next);
    }

    // the textures into one atlas: the archer's on top (as it was), the bow's below it, unscaled
    const prim = root.listMeshes()[0].listPrimitives()[0];
    const mat = prim.getMaterial();
    const archerTex = mat.getBaseColorTexture();
    const bowTex = bowPrim.getMaterial().getBaseColorTexture();
    const [aw, ah] = archerTex.getSize();
    const [bw, bh] = bowTex.getSize();
    const atlasH = ah + bh;
    {
        const dir = mkdtempSync(join(tmpdir(), 'bow-atlas-'));
        writeFileSync(join(dir, 'a'), archerTex.getImage());
        writeFileSync(join(dir, 'b'), bowTex.getImage());
        execFileSync('python3', [
            '-c',
            'import sys\nfrom PIL import Image\na=Image.open(sys.argv[1]).convert("RGB");b=Image.open(sys.argv[2]).convert("RGB")\nc=Image.new("RGB",(a.width,a.height+b.height),(40,30,20))\nc.paste(a,(0,0));c.paste(b,(0,a.height));c.save(sys.argv[3],quality=92)',
            join(dir, 'a'),
            join(dir, 'b'),
            join(dir, 'c.jpg'),
        ]);
        archerTex.setImage(readFileSync(join(dir, 'c.jpg'))).setMimeType('image/jpeg');
    }
    const AP = prim.getAttribute('POSITION');
    const AN = prim.getAttribute('NORMAL');
    const AUV = prim.getAttribute('TEXCOORD_0');
    const AJ = prim.getAttribute('JOINTS_0');
    const AW = prim.getAttribute('WEIGHTS_0');
    // the archer's UVs into the atlas' top
    {
        const uv = AUV.getArray();
        for (let i = 1; i < uv.length; i += 2) uv[i] *= ah / atlasH;
        AUV.setArray(uv);
    }
    const n0 = AP.getCount();
    const grow = (acc, extra) => {
        const old = acc.getArray();
        const next = new old.constructor(old.length + extra.length);
        next.set(old);
        next.set(extra, old.length);
        acc.setArray(next);
    };
    const pos = [];
    const nor = [];
    const uvs = [];
    const js = [];
    const ws = [];
    for (let i = 0; i < bnAll; i++) {
        BP.getElement(i, q);
        const b = [...q];
        pos.push(...toRest(bowToWorld(b)));
        BN.getElement(i, q);
        nor.push(...dirToRest(bowDirToWorld(q)));
        BUV.getElement(i, q);
        uvs.push((q[0] * bw) / aw, (ah + q[1] * bh) / atlasH);
        // the string: pulled at its middle, held at its tips (a V when drawn)
        const w = stringIdx.has(i) ? Math.max(0, 1 - Math.abs(b[1] - ymid) / (0.5 * (sy1 - sy0))) : 0;
        js.push(handJ, stringJ, 0, 0);
        ws.push(1 - w, w, 0, 0);
    }
    grow(AP, pos);
    grow(AN, nor);
    grow(AUV, uvs);
    grow(AJ, js);
    grow(AW, ws);
    const ind = prim.getIndices();
    if (n0 + bnAll > 65535 && ind.getArray() instanceof Uint16Array) ind.setArray(Uint32Array.from(ind.getArray()));
    grow(ind, bidx.map((i) => i + n0));

    // the draw: the string's middle follows the draw hand's fingers from the nock to the loose,
    // then snaps straight again
    const anim = root.listAnimations().find((a) => a.getName() === 'fire');
    const frames = Math.round(FIRE * FPS) + 1;
    const times = new Float32Array(frames).map((_, f) => (f / (frames - 1)) * FIRE);
    const out = new Float32Array(frames * 3);
    for (let f = 0; f < frames; f++) {
        const t = times[f];
        const pose = firePose(t);
        const hr = handRot(pose, 'LeftHand');
        const hp = pose.pos('LeftHand');
        const fingers = lerp3(pose.pos('RightHandIndex1'), pose.pos('RightHandMiddle2'), 0.5);
        const want = qrot(qinv(hr), sub(fingers, hp));
        const pull = t < FIRE_HIT ? keys([[0, 0], [0.32, 0], [0.42, 1], [FIRE_HIT, 1]], t) : Math.max(0, 1 - (t - FIRE_HIT) / 0.04);
        out.set(lerp3(stringLocal, want, pull), f * 3);
    }
    const input = doc.createAccessor().setType('SCALAR').setArray(times).setBuffer(buffer);
    const output = doc.createAccessor().setType('VEC3').setArray(out).setBuffer(buffer);
    const sampler = doc.createAnimationSampler().setInput(input).setOutput(output).setInterpolation('LINEAR');
    anim.addSampler(sampler).addChannel(doc.createAnimationChannel().setTargetNode(stringNode).setTargetPath('translation').setSampler(sampler));
    console.log(`bow: ${bnAll} vertices (string ${stringIdx.size}, rebuilt in segments) in the left hand, ${BOW_LEN} long; atlas ${aw}×${atlasH}`);
}

console.log(`walk stride ${STRIDE.toFixed(3)} GLB units per loop; fire looses at ${FIRE_HIT}s`);
await io.write(outFile, doc);
