// Rig + animate the static Brazen Bull (bronze bull with a fuel tank and two pipes on its
// back, 10 Tripo parts, one material): the parts are merged into one skinned mesh (turned
// so the head points along +X, like the komtur), a skeleton is placed from the geometry
// and walk, idle, fire and death are keyframed — built on glb-rig-horse.mjs.
//   node scripts/glb-rig-bull.mjs misc/model-viewer/raw/brazen-bull.glb out.glb
// Source parts (tripo_part_N): 1 body, 4 head, 3 tank, 5 / 9 pipes (right / left), 6 tail,
// legs 7 front left, 0 front right, 8 hind left, 2 hind right. The source faces +Z with its
// left side on +X; after the turn: head +X, feet at y = 0, left side on −Z.
// Bones: Root (body), Neck, Head (with an AttackNode at the mouth, for the flames), Tail1–3,
// Tank, Pipe_L, Pipe_R, and Upper / Lower / Hoof per leg (FL, FR, HL, HR).
import { Matrix3, Matrix4, Quaternion, Vector3 } from 'three';
import { load } from './glb-sample.mjs';

const [inFile, outFile] = process.argv.slice(2);
if (!inFile || !outFile) throw new Error('usage: node scripts/glb-rig-bull.mjs in.glb out.glb');
const { io, doc } = await load(inFile);
const root = doc.getRoot();
const buffer = root.listBuffers()[0];

// 1. merge every part (world transform baked, then turned head → +X) into one primitive
const TURN = new Matrix4().set(0, 0, 1, 0, 0, 1, 0, 0, -1, 0, 0, 0, 0, 0, 0, 1); // (x, y, z) → (z, y, −x)
const P = [], Nm = [], UV = [], idx = [], partOf = [];
let material = null;
for (const node of root.listNodes()) {
    const mesh = node.getMesh();
    if (!mesh) continue;
    const M = TURN.clone().multiply(new Matrix4().fromArray(node.getWorldMatrix()));
    const Nx = new Matrix3().getNormalMatrix(M);
    const part = node.getName().replace('tripo_part_', '');
    for (const prim of mesh.listPrimitives()) {
        material ??= prim.getMaterial();
        const base = P.length / 3;
        const pos = prim.getAttribute('POSITION').getArray();
        const nrm = prim.getAttribute('NORMAL').getArray();
        const uv = prim.getAttribute('TEXCOORD_0').getArray();
        const v = new Vector3();
        for (let i = 0; i < pos.length; i += 3) {
            P.push(...v.fromArray(pos, i).applyMatrix4(M).toArray());
            Nm.push(...v.fromArray(nrm, i).applyMatrix3(Nx).normalize().toArray());
            partOf.push(part);
        }
        UV.push(...uv);
        for (const k of prim.getIndices().getArray()) idx.push(base + k);
    }
}
// like every shipped unit: one base colour texture, matte (the bronze is painted in)
material.setNormalTexture(null).setMetallicRoughnessTexture(null).setMetallicFactor(0).setRoughnessFactor(0.5);
for (const t of root.listTextures()) if (t !== material.getBaseColorTexture()) t.dispose();
for (const n of root.listNodes()) n.dispose();
for (const m of root.listMeshes()) m.dispose();
const count = P.length / 3;
const at = (i) => new Vector3(P[i * 3], P[i * 3 + 1], P[i * 3 + 2]);
const acc = (type, arr) => doc.createAccessor().setType(type).setArray(arr).setBuffer(buffer);

const LEG_PARTS = { FL: '7', FR: '0', HL: '8', HR: '2' };
const BODY = '1', HEAD = '4', TANK = '3', TAIL = '6', PIPES = { Pipe_L: '9', Pipe_R: '5' };

const prim = doc.createPrimitive().setMaterial(material)
    .setAttribute('POSITION', acc('VEC3', new Float32Array(P)))
    .setAttribute('NORMAL', acc('VEC3', new Float32Array(Nm)))
    .setAttribute('TEXCOORD_0', acc('VEC2', new Float32Array(UV)))
    .setIndices(acc('SCALAR', count > 65535 ? new Uint32Array(idx) : new Uint16Array(idx)));
const meshNode = doc.createNode('BrazenBull').setMesh(doc.createMesh('BrazenBull').addPrimitive(prim));
const scene = root.listScenes()[0];
scene.addChild(meshNode);
const smooth = (a, b, x) => { const t = Math.min(1, Math.max(0, (x - a) / (b - a))); return t * t * (3 - 2 * t); };
const centroid = (pred) => {
    const c = new Vector3();
    let n = 0;
    for (let i = 0; i < count; i++) if (pred(i)) { c.add(at(i)); n++; }
    if (!n) throw new Error('empty centroid');
    return c.divideScalar(n);
};
const extent = (part, axis, fn) => {
    let r = fn === Math.min ? Infinity : -Infinity;
    for (let i = 0; i < count; i++) if (partOf[i] === part) r = fn(r, P[i * 3 + axis]);
    return r;
};

// geodesic distance over one part's surface from the vertices `src` picks
const weldKey = (i) => [0, 1, 2].map((j) => Math.round(P[i * 3 + j] * 1e4)).join(',');
function geodesic(part, src) {
    const verts = [];
    for (let i = 0; i < count; i++) if (partOf[i] === part) verts.push(i);
    const key = new Map(), weld = new Map();
    for (const i of verts) { const k = weldKey(i); if (!key.has(k)) key.set(k, i); weld.set(i, key.get(k)); }
    const adj = new Map(verts.map((i) => [i, new Set()]));
    for (let t = 0; t < idx.length; t += 3) {
        if (partOf[idx[t]] !== part) continue;
        const tri = [0, 1, 2].map((k) => weld.get(idx[t + k]));
        for (let k = 0; k < 3; k++) { adj.get(tri[k]).add(tri[(k + 1) % 3]); adj.get(tri[(k + 1) % 3]).add(tri[k]); }
    }
    const dist = new Map();
    const queue = [];
    for (const i of verts) if (src(at(i))) { dist.set(weld.get(i), 0); queue.push([0, weld.get(i)]); }
    while (queue.length) {
        const [d, u] = queue.shift();
        if (d > dist.get(u)) continue;
        for (const w of adj.get(u)) {
            const nd = d + at(u).distanceTo(at(w));
            if (nd < (dist.get(w) ?? Infinity)) {
                dist.set(w, nd);
                let k = queue.findIndex((q) => q[0] > nd);
                if (k < 0) k = queue.length;
                queue.splice(k, 0, [nd, w]);
            }
        }
    }
    // a vertex the surface walk never reached (a loose shell) takes the largest distance
    let far = 0;
    for (const d of dist.values()) far = Math.max(far, d);
    return (i) => (partOf[i] === part ? dist.get(weld.get(i)) ?? far : Infinity);
}

// 2. legs: geodesic from the hoof; hoof < FETLOCK_G < cannon < KNEE_G < upper
// (the legs are ~0.4 tall and stand near plumb, so these are close to heights)
const FETLOCK_G = 0.07, KNEE_G = 0.2;
const legs = ['HL', 'HR', 'FL', 'FR'].map((name) => {
    const part = LEG_PARTS[name];
    const ymin = extent(part, 1, Math.min);
    const g = geodesic(part, (p) => p.y < ymin + 0.02);
    const band = (lo, hi) => centroid((i) => g(i) >= lo && g(i) < hi);
    // the hip / shoulder pivot: the top of the leg, where it sits into the body
    let gmax = 0;
    for (let i = 0; i < count; i++) if (partOf[i] === part && Number.isFinite(g(i))) gmax = Math.max(gmax, g(i));
    const top = band(gmax - 0.06, Infinity);
    return {
        name, part, g, front: name[0] === 'F', side: name[1] === 'L' ? -1 : 1,
        tip: band(0, 0.03), fetlock: band(FETLOCK_G - 0.02, FETLOCK_G + 0.02), knee: band(KNEE_G - 0.03, KNEE_G + 0.03), top,
    };
});

// body landmarks (x: tail −0.5 … snout +0.5)
const NECK_X = 0.2, HEAD_X = 0.3;
const torso = centroid((i) => partOf[i] === BODY && P[i * 3] > -0.15 && P[i * 3] < 0.15);
torso.z = 0;
const neckBase = new Vector3(NECK_X, centroid((i) => partOf[i] === BODY && Math.abs(P[i * 3] - NECK_X) < 0.02).y, 0);
const headBase = new Vector3(HEAD_X, centroid((i) => (partOf[i] === BODY || partOf[i] === HEAD) && Math.abs(P[i * 3] - HEAD_X) < 0.02).y, 0);
// the mouth: just above the chin (the lowest point of the muzzle, along the middle) — below
// the nose, which is the front-most part of the head
const headFront = extent(HEAD, 0, Math.max);
let chin = null;
for (let i = 0; i < count; i++) {
    if (partOf[i] !== HEAD || Math.abs(P[i * 3 + 2]) > 0.04 || P[i * 3] < headFront - 0.07) continue;
    if (!chin || P[i * 3 + 1] < chin.y) chin = at(i);
}
const muzzle = new Vector3(chin.x + 0.01, chin.y + 0.025, 0);
// tail: hangs from the rump; three bones along its surface
const tailG = geodesic(TAIL, (p) => p.x > extent(TAIL, 0, Math.max) - 0.02);
let tailLen = 0;
for (let i = 0; i < count; i++) if (partOf[i] === TAIL && Number.isFinite(tailG(i))) tailLen = Math.max(tailLen, tailG(i));
const TAIL_G = [0, tailLen * 0.33, tailLen * 0.66];
const tailJoint = TAIL_G.map((g0) => centroid((i) => partOf[i] === TAIL && Math.abs(tailG(i) - g0) < 0.03));
const baseOf = (part) => { const y0 = extent(part, 1, Math.min); return centroid((i) => partOf[i] === part && P[i * 3 + 1] < y0 + 0.03); };
const tankBase = baseOf(TANK);
const pipeBase = Object.fromEntries(Object.entries(PIPES).map(([b, part]) => [b, baseOf(part)]));

// 3. skeleton
const defs = [
    ['Root', null, torso],
    ['Neck', 'Root', neckBase], ['Head', 'Neck', headBase],
    ['Tail1', 'Root', tailJoint[0]], ['Tail2', 'Tail1', tailJoint[1]], ['Tail3', 'Tail2', tailJoint[2]],
    ['Tank', 'Root', tankBase],
    ['Pipe_L', 'Tank', pipeBase.Pipe_L], ['Pipe_R', 'Tank', pipeBase.Pipe_R],
    ...legs.flatMap((l) => [
        [`${l.name}_Upper`, 'Root', l.top], [`${l.name}_Lower`, `${l.name}_Upper`, l.knee], [`${l.name}_Hoof`, `${l.name}_Lower`, l.fetlock],
    ]),
];
const joints = new Map();
const armature = doc.createNode('Armature');
scene.addChild(armature);
for (const [name, parent, p] of defs) {
    const pp = parent ? defs.find((d) => d[0] === parent)[2] : new Vector3();
    const node = doc.createNode(name).setTranslation(p.clone().sub(pp).toArray());
    (parent ? joints.get(parent) : armature).addChild(node);
    joints.set(name, node);
}
// the mouth: an AttackNode riding the head (not a joint) — the flames start here, and the
// engine follows it through every clip (instancedSkinAttackWorld) and measures the sim's muzzle
joints.get('Head').addChild(doc.createNode('AttackNode').setTranslation(muzzle.clone().sub(headBase).toArray()));
// the pipes' mouths: `Smoke…` nodes riding the pipe bones — the game puffs chimney smoke there (ForgeFx)
for (const [bone, part] of Object.entries(PIPES)) {
    const top = extent(part, 1, Math.max);
    const mouth = centroid((i) => partOf[i] === part && P[i * 3 + 1] > top - 0.015);
    joints.get(bone).addChild(doc.createNode(`Smoke_${bone.slice(5)}`).setTranslation(mouth.clone().sub(pipeBase[bone]).toArray()));
    console.log(`smoke ${bone}: (${mouth.toArray().map((v) => v.toFixed(3)).join(' ')})`);
}
const names = defs.map((d) => d[0]);
const J = new Uint16Array(count * 4);
const Wt = new Float32Array(count * 4);
for (let i = 0; i < count; i++) {
    const w = new Map();
    const add = (b, x) => { if (x > 1e-4) w.set(names.indexOf(b), (w.get(names.indexOf(b)) ?? 0) + x); };
    const part = partOf[i];
    const x = P[i * 3];
    const leg = legs.find((l) => l.part === part);
    if (leg) {
        const g = leg.g(i);
        const hoof = 1 - smooth(FETLOCK_G - 0.02, FETLOCK_G + 0.02, g);
        const lower = (1 - smooth(KNEE_G - 0.03, KNEE_G + 0.03, g)) - hoof;
        add(`${leg.name}_Hoof`, hoof);
        add(`${leg.name}_Lower`, lower);
        add(`${leg.name}_Upper`, 1 - hoof - lower);
    } else if (part === TAIL) {
        const g = tailG(i);
        const t3 = smooth(TAIL_G[2] - 0.03, TAIL_G[2] + 0.03, g);
        const t2 = smooth(TAIL_G[1] - 0.03, TAIL_G[1] + 0.03, g) - t3;
        add('Tail3', t3);
        add('Tail2', t2);
        add('Tail1', 1 - t2 - t3);
    } else if (part === TANK) add('Tank', 1);
    else if (part === PIPES.Pipe_L) add('Pipe_L', 1);
    else if (part === PIPES.Pipe_R) add('Pipe_R', 1);
    else if (part === HEAD) add('Head', 1);
    else {
        // body: the neck takes over toward the front. The head is its own part and nothing
        // else rides on it — the game swivels it as a turret (whole vertices, no blending),
        // so it turns on the end of the neck without tearing the body
        const neck = smooth(NECK_X - 0.06, NECK_X + 0.03, x);
        add('Neck', neck);
        add('Root', 1 - neck);
    }
    const top4 = [...w].sort((a, b) => b[1] - a[1]).slice(0, 4);
    const sum = top4.reduce((s, e) => s + e[1], 0);
    top4.forEach(([b, e], k) => { J[i * 4 + k] = b; Wt[i * 4 + k] = e / sum; });
}
prim.setAttribute('JOINTS_0', acc('VEC4', J));
prim.setAttribute('WEIGHTS_0', acc('VEC4', Wt));
const skin = doc.createSkin('BrazenBullRig').setSkeleton(joints.get('Root'));
const ibm = new Float32Array(defs.length * 16);
defs.forEach(([name, , p], k) => {
    skin.addJoint(joints.get(name));
    new Matrix4().makeTranslation(-p.x, -p.y, -p.z).toArray(ibm, k * 16);
});
skin.setInverseBindMatrices(acc('MAT4', ibm));
meshNode.setSkin(skin);

// 4. clips — rest rotations are identity, so a world-axis rotation IS the local rotation
const q = new Quaternion();
const rot = (ax, ang) => q.clone().setFromAxisAngle(ax, ang);
const X = new Vector3(1, 0, 0), Y = new Vector3(0, 1, 0), Z = new Vector3(0, 0, 1);
// side-view angle of a segment, from straight down, + = toward the head (+X)
const angleOf = (a, b) => Math.atan2(b.x - a.x, a.y - b.y);
// a leg by segment angles RELATIVE to the modelled pose (upper, lower, hoof), in the body frame
// `abd` swings the whole leg sideways about the hip (+ = foot toward −Z)
const legPose = (out, leg, d, abd = 0) => {
    out.set(`${leg.name}_Upper`, { r: rot(X, abd).multiply(rot(Z, d[0])) });
    out.set(`${leg.name}_Lower`, { r: rot(Z, d[1] - d[0]) });
    out.set(`${leg.name}_Hoof`, { r: rot(Z, d[2] - d[1]) });
};
// Root about a pivot; returns the pose so the legs can solve against it
const rootPose = (out, R, pivot, offset = new Vector3()) => {
    const t = torso.clone().sub(pivot).applyQuaternion(R).add(pivot).add(offset);
    out.set('Root', { r: R, t });
    return { R, t };
};
// Two-bone IK in the side view: put the hoof sole at `foot` (model space, i.e. on the ground
// plane the unit stands on) for a body at `body`. The fetlock is aimed at the hoof's rest
// offset above the sole, so a flat hoof lands exactly where asked. The knee bends the way
// the model's own leg bends (cannon swung forward of the upper). `hoofTilt` = extra hoof
// angle in model space (+ = toe toward the head).
const toBody = (body, p) => p.clone().sub(body.t).applyQuaternion(body.R.clone().invert()).add(torso);
const bodyPitch = (body) => { const f = new Vector3(1, 0, 0).applyQuaternion(body.R); return Math.atan2(f.y, Math.hypot(f.x, f.z)); };
// `kneel` takes the other bend (knee forward, cannon folded back under it)
const legIK = (out, leg, body, foot, hoofTilt = 0, kneel = false) => {
    const tilt = hoofTilt - bodyPitch(body);
    // fetlock above the sole: the rest offset, turned with the hoof
    const off = leg.fetlock.clone().sub(leg.tip).applyAxisAngle(Z, hoofTilt);
    const target = toBody(body, foot.clone().add(off));
    const dx = target.x - leg.top.x, dy = target.y - leg.top.y;
    const d = Math.min(leg.L1 + leg.L2 - 1e-4, Math.max(Math.abs(leg.L1 - leg.L2) + 1e-4, Math.hypot(dx, dy)));
    const phi = Math.atan2(dx, -dy);
    const alpha = Math.acos(Math.min(1, Math.max(-1, (leg.L1 ** 2 + d ** 2 - leg.L2 ** 2) / (2 * leg.L1 * d))));
    const th1 = kneel ? phi + alpha : phi - alpha;
    const kx = leg.top.x + leg.L1 * Math.sin(th1), ky = leg.top.y - leg.L1 * Math.cos(th1);
    const th2 = Math.atan2(target.x - kx, ky - target.y);
    legPose(out, leg, [th1 - leg.th1, th2 - leg.th2, tilt]);
};
for (const l of legs) {
    l.L1 = l.knee.distanceTo(l.top);
    l.L2 = l.fetlock.distanceTo(l.knee);
    l.th1 = angleOf(l.top, l.knee);
    l.th2 = angleOf(l.knee, l.fetlock);
}
const home = (leg, dx = 0, lift = 0) => leg.tip.clone().add(new Vector3(dx, lift, 0));
const FPS = 30; // the instance pools bake at 30 fps
// CPU skinning of a vertex sample, for the ground clamp: lowest skinned y of a pose
const restLocal = new Map(defs.map(([name, parent, p]) => [name, p.clone().sub(parent ? defs.find((d) => d[0] === parent)[2] : new Vector3())]));
const probe = [];
for (let i = 0; i < count; i += 2) probe.push(i);
function lowestY(out) {
    const world = new Map();
    for (const [name, parent, p] of defs) {
        const l = out.get(name);
        const r = l?.r ?? new Quaternion(), t = l?.t ?? restLocal.get(name);
        const pw = parent ? world.get(parent) : { r: new Quaternion(), t: new Vector3() };
        world.set(name, { r: pw.r.clone().multiply(r), t: t.clone().applyQuaternion(pw.r).add(pw.t), bind: p });
    }
    const bones = names.map((n) => world.get(n));
    let low = Infinity;
    const v = new Vector3();
    for (const i of probe) {
        let y = 0;
        for (let k = 0; k < 4; k++) {
            const w = Wt[i * 4 + k];
            if (!w) continue;
            const b = bones[J[i * 4 + k]];
            y += w * (v.set(P[i * 3], P[i * 3 + 1], P[i * 3 + 2]).sub(b.bind).applyQuaternion(b.r).y + b.t.y);
        }
        low = Math.min(low, y);
    }
    return low;
}
function clip(name, duration, sample, { fps = FPS, ground = false } = {}) {
    const frames = Math.max(24, Math.round(duration * fps) + 1);
    const times = new Float32Array(frames).map((_, f) => (f / (frames - 1)) * duration);
    const tracks = new Map();
    let lifted = 0;
    for (let f = 0; f < frames; f++) {
        const out = new Map();
        sample(f / (frames - 1), out);
        if (ground) {
            const low = lowestY(out);
            if (low < 0) { out.get('Root').t.y -= low; lifted = Math.max(lifted, -low); }
        }
        for (const [b, { r, t }] of out) {
            if (!tracks.has(b)) tracks.set(b, { r: new Float32Array(frames * 4), t: t ? new Float32Array(frames * 3) : null });
            tracks.get(b).r.set(r.toArray(), f * 4);
            if (t) tracks.get(b).t.set(t.toArray(), f * 3);
        }
    }
    const anim = doc.createAnimation(name);
    const input = acc('SCALAR', times);
    const channel = (b, path, type, arr) => {
        const sampler = doc.createAnimationSampler().setInput(input).setOutput(acc(type, arr)).setInterpolation('LINEAR');
        anim.addSampler(sampler).addChannel(doc.createAnimationChannel().setTargetNode(joints.get(b)).setTargetPath(path).setSampler(sampler));
    };
    for (const [b, { r, t }] of tracks) {
        channel(b, 'rotation', 'VEC4', r);
        if (t) channel(b, 'translation', 'VEC3', t);
    }
    console.log(`${name}: ${duration}s, ${frames} keys, ${tracks.size} bones${ground ? `, ground clamp lifted up to ${lifted.toFixed(3)}` : ''}`);
}
const TAU = Math.PI * 2;
const wrap = (p) => ((p % 1) + 1) % 1;
const pulse = (u, a, b) => Math.max(0, Math.sin(Math.min(1, Math.max(0, (u - a) / (b - a))) * Math.PI));
// the tail as a whip: each bone follows the one before it a little later
const tailWave = (out, amp, phase, lift = 0, lag = 0.12) => {
    for (let k = 0; k < 3; k++) {
        const s = Math.sin((phase - k * lag) * TAU);
        out.set(`Tail${k + 1}`, { r: rot(Y, amp * (0.6 + 0.4 * k) * s).multiply(rot(Z, lift * (k === 0 ? 1 : 0.3))) });
    }
};

// walk: a heavy four-beat walk (hind L, fore L, hind R, fore R). A planted hoof slides back
// in a straight line on the ground while the others lift, swing and plant; every footfall
// jolts the body, the head nods with the forehand, the tank sloshes behind the motion and
// the pipes wobble. `stride` (ground per loop, GLB units) lets the engine play it exactly
// with the ground at any speed and size.
const BEAT = { HL: 0, FL: 0.25, HR: 0.5, FR: 0.75 };
const STANCE = 0.7;
const REACH = 0.08; // hoof travel either side of its rest spot during the stance, GLB units
const STRIDE = (2 * REACH) / STANCE;
const HIND_FORWARD = 0.03; // the hind legs stand almost straight: step a little ahead of their rest spot
const WALK_SINK = 0.018; // and the body rides a little lower, so no leg runs out of length
const landing = (p) => (p < 0.12 ? Math.sin((p / 0.12) * Math.PI) : 0);
clip('walk', 1.3, (u, out) => {
    let jolt = 0, pitch = 0;
    const feet = [];
    for (const leg of legs) {
        const p = wrap(u - BEAT[leg.name]);
        let d, lift = 0, tilt = 0;
        if (p < STANCE) d = REACH * (1 - (2 * p) / STANCE);
        else {
            const s = (p - STANCE) / (1 - STANCE);
            d = -REACH + 2 * REACH * smooth(0.05, 0.9, s);
            lift = (leg.front ? 0.06 : 0.05) * Math.sin(Math.min(1, s / 0.95) * Math.PI) ** 0.8;
            tilt = -0.7 * Math.sin(Math.min(1, s / 0.7) * Math.PI) * (1 - smooth(0.6, 0.95, s)); // toe trails, then reaches
        }
        feet.push([leg, home(leg, d + (leg.front ? 0 : HIND_FORWARD), lift), tilt]);
        const hit = landing(p);
        jolt += hit;
        pitch += (leg.front ? -1 : 1) * hit;
    }
    const sway = Math.sin(u * TAU); // weight shifts toward the planted side
    const body = rootPose(out, rot(Z, 0.02 * pitch).multiply(rot(X, 0.03 * sway)), torso, new Vector3(0, -WALK_SINK - 0.006 * jolt + 0.003 * Math.sin(u * TAU * 2), 0));
    for (const [leg, foot, tilt] of feet) legIK(out, leg, body, foot, tilt);
    const nod = Math.sin((u - BEAT.FL - 0.05) * TAU * 2);
    out.set('Neck', { r: rot(Z, -0.07 * nod).multiply(rot(Y, 0.05 * sway)) });
    out.set('Head', { r: rot(Z, -0.05 * nod).multiply(rot(Y, 0.04 * Math.sin((u - 0.1) * TAU))) });
    tailWave(out, 0.18, u, 0.05);
    // the tank lags the body (rolls the other way a moment later), the pipes whip on top of it
    out.set('Tank', { r: rot(X, -0.025 * Math.sin((u - 0.12) * TAU)).multiply(rot(Z, 0.015 * Math.sin((u - 0.05) * TAU * 2))) });
    for (const [b, s] of [['Pipe_L', 1], ['Pipe_R', -1]]) {
        out.set(b, { r: rot(X, -0.05 * Math.sin((u - 0.2) * TAU)).multiply(rot(Z, 0.04 * Math.sin((u - 0.15 + 0.1 * s) * TAU * 2))) });
    }
});
// idle: stands square and breathes; looks left, then right; snorts (head tosses, the pipes
// shudder); lowers its head and paws the ground twice with the right forehoof; the tail
// swishes all along
clip('idle', 6, (u, out) => {
    const breathe = Math.sin(u * TAU * 3);
    const body = rootPose(out, rot(X, 0.006 * breathe), torso, new Vector3(0, 0.0025 * breathe, 0));
    for (const leg of legs) {
        if (leg.name === 'FR' && u > 0.72 && u < 0.96) {
            // each scrape: lift and reach forward, then drag back along the ground
            const s = ((u - 0.72) / 0.12) % 1;
            const reach = s < 0.4 ? smooth(0, 0.4, s) : 1 - smooth(0.4, 1, s);
            const lift = s < 0.4 ? 0.04 * Math.sin((s / 0.4) * Math.PI) : 0.002;
            legIK(out, leg, body, home(leg, 0.07 * reach - 0.02 * smooth(0.6, 1, s), lift), s < 0.4 ? -0.3 * Math.sin((s / 0.4) * Math.PI) : 0);
        } else legIK(out, leg, body, home(leg));
    }
    const look = 0.35 * (smooth(0.05, 0.15, u) - smooth(0.25, 0.4, u)) - 0.3 * (smooth(0.4, 0.5, u) - smooth(0.6, 0.7, u));
    const snort = pulse(u, 0.5, 0.56);
    const down = 0.12 * (smooth(0.7, 0.74, u) - smooth(0.94, 0.99, u)); // head low while it paws
    out.set('Neck', { r: rot(Y, 0.6 * look).multiply(rot(Z, -down + 0.04 * snort)) });
    out.set('Head', { r: rot(Y, 0.4 * look).multiply(rot(Z, 0.12 * snort - 0.5 * down + 0.015 * breathe)) });
    tailWave(out, 0.35 * (0.5 + 0.5 * Math.sin(u * TAU)), u * 4, 0.03, 0.08);
    const shake = snort * Math.sin(u * 6 * 60);
    out.set('Tank', { r: rot(Z, 0.004 * breathe + 0.01 * shake) });
    for (const [b, s] of [['Pipe_L', 1], ['Pipe_R', -1]]) out.set(b, { r: rot(X, 0.06 * s * shake).multiply(rot(Z, 0.02 * breathe)) });
});
// fire: braces (sinks a little onto the forehand, head down at the ground ahead), then
// pours fire straight ahead while the whole body rumbles and the pipes shudder; the tail
// stands up stiff. The flame starts at FIRE.hit. The game holds the LAST frame for as long as
// the stream lasts (a held beam), so the rumble settles into a clean pouring pose by the end.
// No sweep: the game turns the head onto its target as a turret (ModelSpec.turret).
const FIRE = { duration: 4, hit: 0.3 };
clip('fire', FIRE.duration, (u, out) => {
    const t = u * FIRE.duration;
    const brace = smooth(0, FIRE.hit, t);
    const flame = smooth(FIRE.hit - 0.05, FIRE.hit + 0.05, t) * (1 - smooth(3.2, 4, t));
    const rumble = flame * (Math.sin(t * 57) + 0.6 * Math.sin(t * 91 + 1));
    const body = rootPose(out, rot(Z, -0.04 * brace), torso, new Vector3(0, -0.015 * brace + 0.0015 * rumble, 0));
    for (const leg of legs) legIK(out, leg, body, home(leg));
    out.set('Neck', { r: rot(Z, -0.1 * brace) });
    // the head aims down at the ground ahead and jerks with every gout
    const gout = flame * 0.03 * Math.sin(t * TAU * 5);
    out.set('Head', { r: rot(Z, -0.1 * brace + gout) });
    tailWave(out, 0.06 * flame, t * 3, -0.6 * brace, 0.05);
    out.set('Tank', { r: rot(Z, 0.008 * rumble).multiply(rot(X, 0.006 * rumble)) });
    for (const [b, sgn] of [['Pipe_L', 1], ['Pipe_R', -1]]) {
        out.set(b, { r: rot(X, sgn * 0.04 * flame * Math.sin(t * 73 + sgn)).multiply(rot(Z, 0.05 * flame * Math.sin(t * 61 + 2 * sgn))) });
    }
});
// death: the forelegs buckle and it drops onto its knees (pitched over the hind hooves),
// then rolls onto its left side (−Z, fallLocal 0,−1), rocks back once and lies still with
// the legs stiff out; the head flops to the ground, the tank jars, the pipe that lands
// underneath bends up. Ground-clamped: the body is lifted wherever a vertex would sink.
clip('death', 1.8, (u, out) => {
    const buckle = smooth(0, 0.3, u);
    const roll = smooth(0.32, 0.78, u);
    const rebound = pulse(u, 0.76, 0.92);
    const settle = smooth(0.78, 1, u);
    const kneel = buckle * (1 - smooth(0.6, 0.85, u)); // knees down; the forelegs stay folded until it lies on its side
    // it tips over the outside edge of its left hooves
    const hinds = legs.filter((l) => !l.front);
    let side = 0;
    for (const l of legs) if (l.side < 0) side = Math.max(side, -extent(l.part, 2, Math.min));
    const pivot = new Vector3((hinds[0].tip.x + hinds[1].tip.x) / 2, 0, -side);
    const R = rot(X, -(Math.PI / 2) * (roll - 0.05 * rebound)).multiply(rot(Z, -0.3 * kneel));
    const body = rootPose(out, R, pivot, new Vector3(0, -0.03 * kneel, 0));
    // upright (planted by IK) → going over (free pose), blended so nothing pops
    const over = smooth(0.34, 0.5, u);
    for (const leg of legs) {
        // upright: the forelegs fold onto their knees (the hooves slide back along the ground
        // as the chest comes down, resting on their fronts), the hinds stay planted
        const ik = new Map();
        if (leg.front) legIK(ik, leg, body, home(leg, -0.06 * kneel, 0.045 * kneel), -1.3 * kneel, kneel > 0.05);
        else legIK(ik, leg, body, home(leg));
        // going over: legs stiff and spread; the underside (left) pair tucks in, the top pair droops
        const fk = new Map();
        const fold = leg.front ? kneel : 0;
        const kick = roll * (leg.front ? 0.35 : -0.3) * (1 - 0.25 * settle) + 0.1 * rebound * (leg.side < 0 ? 0 : 1);
        const abd = leg.side < 0 ? -0.25 * roll : 0.18 * settle;
        legPose(fk, leg, [0.3 * fold + kick, -1.6 * fold + kick, -1.8 * fold + kick], abd);
        for (const [b, { r }] of ik) out.set(b, { r: r.clone().slerp(fk.get(b).r, over) });
    }
    // in the rolled body frame +Y about X turns toward world up, a turn about Y (+) toward the ground
    out.set('Neck', { r: rot(Z, -0.25 * kneel).multiply(rot(Y, 0.18 * roll + 0.08 * settle)) });
    out.set('Head', { r: rot(Z, -0.12 * kneel + 0.15 * settle).multiply(rot(Y, 0.12 * settle)) });
    for (let k = 0; k < 3; k++) out.set(`Tail${k + 1}`, { r: rot(Y, 0.25 * roll * (k + 1) * 0.4).multiply(rot(Z, 0.15 * Math.sin(u * 9 + k) * (1 - settle))) });
    const jar = pulse(u, 0.72, 0.86);
    out.set('Tank', { r: rot(X, 0.05 * jar).multiply(rot(Z, 0.03 * jar)) });
    out.set('Pipe_L', { r: rot(X, 0.35 * roll + 0.1 * jar) }); // underneath: bends up off the ground
    out.set('Pipe_R', { r: rot(X, 0.15 * roll - 0.08 * jar).multiply(rot(Z, 0.08 * roll)) });
}, { ground: true });
await io.write(outFile, doc);
const f3 = (v) => v.toArray().map((x) => x.toFixed(3)).join(' ');
console.log(`rig: torso (${f3(torso)}) neck (${f3(neckBase)}) head (${f3(headBase)}) muzzle (${f3(muzzle)}) tank (${f3(tankBase)})`);
console.log(`  tail ${tailJoint.map(f3).join(' | ')} (length ${tailLen.toFixed(3)}), pipes L (${f3(pipeBase.Pipe_L)}) R (${f3(pipeBase.Pipe_R)})`);
for (const l of legs) console.log(`  ${l.name}: top (${f3(l.top)}) knee (${f3(l.knee)}) fetlock (${f3(l.fetlock)}) tip (${f3(l.tip)}) upper ${l.L1.toFixed(3)} lower ${l.L2.toFixed(3)}`);
console.log(`walk stride ${STRIDE.toFixed(4)} GLB units per loop; fire hitAt ${FIRE.hit}`);
