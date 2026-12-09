// Rig + animate the static Tripo dragon (segmented parts, one material, modelled standing with
// its wings raised): the parts are merged into one skinned mesh turned head → +X, the flight
// pose is baked into the geometry (wings lowered to a flat spread, legs folded back under
// the belly, the tail lifted level), then a skeleton is placed from the geometry and walk
// (flight beat), idle (slow glide beat), fire (a bite — the young dragons' melee) and death
// (wings crumple, it rolls) are keyframed. Built on glb-rig-bull.mjs / glb-rig-bat.mjs.
//   node scripts/glb-rig-dragon.mjs misc/model-viewer/raw/dragon-more.glb assets/models/units/dragon.glb
//   python3 scripts/glb-textures-webp.py --quality 80 assets/models/units/dragon.glb
// (A texture with streaked wing membranes can be repainted first: glb-dragon-wing-repaint.py.)
// The parts are told apart by their shape, not their Tripo numbers: the four that reach the
// ground are legs, the two that reach highest are wings, of the other big ones the highest is
// the head, the lowest the tail, the one between the body; small bits (teeth, eyes, claws) go
// with the big part nearest them. The model is then turned so the tail → head line runs along
// +X and moved so the body's middle sits on z = 0; left side on −Z.
// Bones: Root (body), Head (an AttackNode at the mouth, for the breath; the game swivels it as
// a turret), Tail1–3, three per wing (L/R_Wing1 shoulder … Wing3 tip), one per leg.
import { Matrix3, Matrix4, Quaternion, Vector3 } from 'three';
import { load } from './glb-sample.mjs';

const [inFile, outFile] = process.argv.slice(2);
if (!inFile || !outFile) throw new Error('usage: node scripts/glb-rig-dragon.mjs in.glb out.glb');
const { io, doc } = await load(inFile);
const root = doc.getRoot();
const buffer = root.listBuffers()[0];

const BODY = 'body', HEAD = 'head', TAIL = 'tail';
const WING_PARTS = { L: 'wingL', R: 'wingR' };
const LEG_PARTS = { FL: 'FL', FR: 'FR', HL: 'HL', HR: 'HR' };
/** a part with fewer triangles than this is a bit (tooth, eye, claw) riding its nearest big part */
const BIT_TRIS = 100;

// 1. merge every part (world transform baked, then turned head → +X) into one primitive
const TURN = new Matrix4().set(0, 0, 1, 0, 0, 1, 0, 0, -1, 0, 0, 0, 0, 0, 0, 1); // (x, y, z) → (z, y, −x)
const P = [], Nm = [], UV = [], idx = [], partOf = [];
const partTris = new Map();
let material = null;
for (const node of root.listNodes()) {
    const mesh = node.getMesh();
    if (!mesh) continue;
    const M = TURN.clone().multiply(new Matrix4().fromArray(node.getWorldMatrix()));
    const Nx = new Matrix3().getNormalMatrix(M);
    const part = node.getName();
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
        const ind = prim.getIndices().getArray();
        for (const k of ind) idx.push(base + k);
        partTris.set(part, (partTris.get(part) ?? 0) + ind.length / 3);
    }
}
material.setNormalTexture(null).setMetallicRoughnessTexture(null).setMetallicFactor(0).setRoughnessFactor(0.6);
for (const t of root.listTextures()) if (t !== material.getBaseColorTexture()) t.dispose();
for (const n of root.listNodes()) n.dispose();
for (const m of root.listMeshes()) m.dispose();
{
    // tell the parts apart by shape
    const n = partOf.length;
    const stats = new Map();
    for (let i = 0; i < n; i++) {
        const s = stats.get(partOf[i]) ?? { c: [0, 0, 0], k: 0, yMin: Infinity, yMax: -Infinity };
        for (let a = 0; a < 3; a++) s.c[a] += P[i * 3 + a];
        s.k++;
        s.yMin = Math.min(s.yMin, P[i * 3 + 1]);
        s.yMax = Math.max(s.yMax, P[i * 3 + 1]);
        stats.set(partOf[i], s);
    }
    for (const s of stats.values()) s.c = s.c.map((x) => x / s.k);
    const big = [...stats.keys()].filter((p) => partTris.get(p) >= BIT_TRIS);
    let groundY = Math.min(...big.map((p) => stats.get(p).yMin));
    const legs = big.filter((p) => stats.get(p).yMin < groundY + 0.01);
    const wings = big.filter((p) => !legs.includes(p)).sort((a, b) => stats.get(b).yMax - stats.get(a).yMax).slice(0, 2);
    const rest = big.filter((p) => !legs.includes(p) && !wings.includes(p)).sort((a, b) => stats.get(b).c[1] - stats.get(a).c[1]);
    if (legs.length !== 4 || wings.length !== 2 || rest.length !== 3) {
        throw new Error(`parts not recognised: ${legs.length} legs, ${wings.length} wings, ${rest.length} others (want 4, 2, 3)`);
    }
    const label = new Map([[rest[0], HEAD], [rest[1], BODY], [rest[2], TAIL]]);
    // bits: the big part with the nearest vertex to the bit's middle
    for (const bit of stats.keys()) {
        if (big.includes(bit)) continue;
        const c = stats.get(bit).c;
        let best = null, bd = Infinity;
        for (let i = 0; i < n; i++) {
            if (!big.includes(partOf[i])) continue;
            const d = (P[i * 3] - c[0]) ** 2 + (P[i * 3 + 1] - c[1]) ** 2 + (P[i * 3 + 2] - c[2]) ** 2;
            if (d < bd) { bd = d; best = partOf[i]; }
        }
        label.set(bit, best);
    }
    // turn about Y so tail → head runs along +X, and centre the body on z = 0
    const hc = stats.get(rest[0]).c, tc = stats.get(rest[2]).c;
    const yaw = Math.atan2(hc[2] - tc[2], hc[0] - tc[0]);
    const Q = new Quaternion().setFromAxisAngle(new Vector3(0, 1, 0), yaw);
    const v = new Vector3();
    for (let i = 0; i < n; i++) {
        v.fromArray(P, i * 3).applyQuaternion(Q).toArray(P, i * 3);
        v.fromArray(Nm, i * 3).applyQuaternion(Q).toArray(Nm, i * 3);
    }
    const bodyZ = new Vector3(...stats.get(rest[1]).c).applyQuaternion(Q).z;
    for (let i = 0; i < n; i++) P[i * 3 + 2] -= bodyZ;
    const after = (p) => new Vector3(...stats.get(p).c).applyQuaternion(Q).sub(new Vector3(0, 0, bodyZ));
    for (const w of wings) label.set(w, after(w).z < 0 ? WING_PARTS.L : WING_PARTS.R);
    const legX = legs.map((p) => after(p).x).sort((a, b) => a - b);
    const midX = (legX[1] + legX[2]) / 2;
    for (const p of legs) { const c = after(p); label.set(p, `${c.x > midX ? 'F' : 'H'}${c.z < 0 ? 'L' : 'R'}`); }
    // a bit was given its big part's Tripo name: follow it to that part's label
    for (let i = 0; i < n; i++) { const l = label.get(partOf[i]); partOf[i] = stats.has(l) ? label.get(l) : l; }
    const parts = new Map();
    for (const [raw, l] of label) { const k = stats.has(l) ? label.get(l) : l; parts.set(k, (parts.get(k) ?? 0) + 1); }
    console.log(`turned ${((yaw * 180) / Math.PI).toFixed(1)}° about Y; Tripo parts per label: ${[...parts].map(([l, k]) => `${l} ${k}`).join(', ')}`);
}
const count = P.length / 3;
const at = (i) => new Vector3(P[i * 3], P[i * 3 + 1], P[i * 3 + 2]);
const acc = (type, arr) => doc.createAccessor().setType(type).setArray(arr).setBuffer(buffer);
const X = new Vector3(1, 0, 0), Y = new Vector3(0, 1, 0), Z = new Vector3(0, 0, 1);
const f3 = (v) => v.toArray().map((x) => x.toFixed(3)).join(' ');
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
// turn one part rigidly about `pivot` (positions and normals)
const turnPart = (part, pivot, quat) => {
    const v = new Vector3();
    for (let i = 0; i < count; i++) {
        if (partOf[i] !== part) continue;
        v.fromArray(P, i * 3).sub(pivot).applyQuaternion(quat).add(pivot).toArray(P, i * 3);
        v.fromArray(Nm, i * 3).applyQuaternion(quat).toArray(Nm, i * 3);
    }
};
const quat = (ax, ang) => new Quaternion().setFromAxisAngle(ax, ang);

// 2. the flight pose, baked
// wings: about the forward axis at the shoulder, from the raised V down to a shallow dihedral
const WING_DIHEDRAL = 0.12; // rad above level, at the tips
const shoulder = {};
for (const [s, part] of Object.entries(WING_PARTS)) {
    const zMin = Math.min(...[...Array(count).keys()].filter((i) => partOf[i] === part).map((i) => Math.abs(P[i * 3 + 2])));
    const sh = centroid((i) => partOf[i] === part && Math.abs(P[i * 3 + 2]) < zMin + 0.05);
    const zMax = Math.max(...[...Array(count).keys()].filter((i) => partOf[i] === part).map((i) => Math.abs(P[i * 3 + 2])));
    const tip = centroid((i) => partOf[i] === part && Math.abs(P[i * 3 + 2]) > zMax - 0.08);
    const side = Math.sign(tip.z);
    const elev = Math.atan2(tip.y - sh.y, Math.abs(tip.z - sh.z));
    turnPart(part, sh, quat(X, side * (elev - WING_DIHEDRAL)));
    shoulder[s] = sh;
    console.log(`wing ${s}: shoulder (${f3(sh)}), raised ${((elev * 180) / Math.PI).toFixed(0)}° → ${((WING_DIHEDRAL * 180) / Math.PI).toFixed(0)}°`);
}
// legs: folded back under the belly about the hip (− about Z swings the foot toward the tail)
const LEG_FOLD = { FL: -1.2, FR: -1.2, HL: -1.35, HR: -1.35 };
const hip = {};
for (const [name, part] of Object.entries(LEG_PARTS)) {
    const top = extent(part, 1, Math.max);
    hip[name] = centroid((i) => partOf[i] === part && P[i * 3 + 1] > top - 0.03);
    console.log(`leg ${name}: hip (${f3(hip[name])})`);
    turnPart(part, hip[name], quat(Z, LEG_FOLD[name]));
}
// tail: lifted about its root so the sagging middle comes up level with the rump
const tailRoot = centroid((i) => partOf[i] === TAIL && P[i * 3] > extent(TAIL, 0, Math.max) - 0.03);
{
    const c = centroid((i) => partOf[i] === TAIL);
    const droop = Math.atan2(tailRoot.y - c.y, tailRoot.x - c.x);
    turnPart(TAIL, tailRoot, quat(Z, -droop * 0.8));
    console.log(`tail: root (${f3(tailRoot)}), lifted ${((droop * 0.8 * 180) / Math.PI).toFixed(0)}°`);
}

const prim = doc.createPrimitive().setMaterial(material)
    .setAttribute('POSITION', acc('VEC3', new Float32Array(P)))
    .setAttribute('NORMAL', acc('VEC3', new Float32Array(Nm)))
    .setAttribute('TEXCOORD_0', acc('VEC2', new Float32Array(UV)))
    .setIndices(acc('SCALAR', count > 65535 ? new Uint32Array(idx) : new Uint16Array(idx)));
const meshNode = doc.createNode('Dragon').setMesh(doc.createMesh('Dragon').addPrimitive(prim));
const scene = root.listScenes()[0];
scene.addChild(meshNode);

// 3. skeleton
const torso = centroid((i) => partOf[i] === BODY);
torso.z = 0;
// the head turns where it sits on the neck: its vertices closest to the body (not its back end —
// horns sweep back past the neck)
const headFront = extent(HEAD, 0, Math.max);
const headBase = (() => {
    const bodyV = [];
    for (let i = 0; i < count; i++) if (partOf[i] === BODY) bodyV.push(i);
    const near = [];
    for (let i = 0; i < count; i++) {
        if (partOf[i] !== HEAD) continue;
        let d = Infinity;
        for (const k of bodyV) d = Math.min(d, (P[i * 3] - P[k * 3]) ** 2 + (P[i * 3 + 1] - P[k * 3 + 1]) ** 2 + (P[i * 3 + 2] - P[k * 3 + 2]) ** 2);
        near.push([d, i]);
    }
    near.sort((a, b) => a[0] - b[0]);
    const c = new Vector3();
    const take = near.slice(0, Math.max(8, Math.round(near.length * 0.05)));
    for (const [, i] of take) c.add(at(i));
    return c.divideScalar(take.length);
})();
headBase.z = 0;
// the mouth: just above the chin, a little behind the snout
let chin = null;
for (let i = 0; i < count; i++) {
    if (partOf[i] !== HEAD || Math.abs(P[i * 3 + 2]) > 0.03 || P[i * 3] < headFront - 0.05) continue;
    if (!chin || P[i * 3 + 1] < chin.y) chin = at(i);
}
const muzzle = new Vector3(headFront, chin.y + 0.02, 0);
// tail: three bones along x from the root to the tip
const tailTip = extent(TAIL, 0, Math.min);
const TAIL_X = [0, 1 / 3, 2 / 3].map((t) => tailRoot.x + (tailTip - tailRoot.x) * t);
const tailJoint = TAIL_X.map((x0) => centroid((i) => partOf[i] === TAIL && Math.abs(P[i * 3] - x0) < 0.03));
// wings: shoulder, elbow, wrist along the span (|z| after lowering)
const span = {};
const wingJoint = {};
for (const [s, part] of Object.entries(WING_PARTS)) {
    const zs = [...Array(count).keys()].filter((i) => partOf[i] === part).map((i) => Math.abs(P[i * 3 + 2]));
    const z0 = Math.min(...zs), z1 = Math.max(...zs);
    span[s] = [z0, z1];
    const side = s === 'L' ? -1 : 1;
    wingJoint[s] = [0, 0.38, 0.7].map((t, k) => {
        if (k === 0) return shoulder[s].clone();
        const z = z0 + (z1 - z0) * t;
        // the leading edge carries the bones: the front-most band of the slice
        const band = (i) => partOf[i] === part && Math.abs(Math.abs(P[i * 3 + 2]) - z) < 0.03;
        let front = -Infinity;
        for (let i = 0; i < count; i++) if (band(i)) front = Math.max(front, P[i * 3]);
        const c = centroid((i) => band(i) && P[i * 3] > front - 0.08);
        return new Vector3(c.x, c.y, side * z);
    });
}
const defs = [
    ['Root', null, torso],
    ['Head', 'Root', headBase],
    ['Tail1', 'Root', tailJoint[0]], ['Tail2', 'Tail1', tailJoint[1]], ['Tail3', 'Tail2', tailJoint[2]],
    ...['L', 'R'].flatMap((s) => [
        [`${s}_Wing1`, 'Root', wingJoint[s][0]], [`${s}_Wing2`, `${s}_Wing1`, wingJoint[s][1]], [`${s}_Wing3`, `${s}_Wing2`, wingJoint[s][2]],
    ]),
    ...Object.keys(LEG_PARTS).map((n) => [`${n}_Leg`, 'Root', hip[n]]),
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
// the mouth: an AttackNode riding the head — the breath starts here and follows the head's swivel
joints.get('Head').addChild(doc.createNode('AttackNode').setTranslation(muzzle.clone().sub(headBase).toArray()));
const names = defs.map((d) => d[0]);
const J = new Uint16Array(count * 4);
const Wt = new Float32Array(count * 4);
for (let i = 0; i < count; i++) {
    const w = new Map();
    const add = (b, x) => { if (x > 1e-4) w.set(names.indexOf(b), (w.get(names.indexOf(b)) ?? 0) + x); };
    const part = partOf[i];
    const legName = Object.keys(LEG_PARTS).find((n) => LEG_PARTS[n] === part);
    const wingSide = Object.keys(WING_PARTS).find((s) => WING_PARTS[s] === part);
    if (legName) add(`${legName}_Leg`, 1);
    else if (part === HEAD) add('Head', 1); // whole vertices: the game swivels it as a turret
    else if (wingSide) {
        const [z0, z1] = span[wingSide];
        const t = (Math.abs(P[i * 3 + 2]) - z0) / (z1 - z0);
        const w3 = smooth(0.62, 0.78, t);
        const w2 = smooth(0.28, 0.46, t) - w3;
        add(`${wingSide}_Wing3`, w3);
        add(`${wingSide}_Wing2`, w2);
        add(`${wingSide}_Wing1`, 1 - w2 - w3);
    } else if (part === TAIL) {
        const t = (P[i * 3] - tailRoot.x) / (tailTip - tailRoot.x);
        const t3 = smooth(0.6, 0.74, t);
        const t2 = smooth(0.26, 0.4, t) - t3;
        add('Tail3', t3);
        add('Tail2', t2);
        add('Tail1', 1 - t2 - t3);
    } else add('Root', 1);
    const top4 = [...w].sort((a, b) => b[1] - a[1]).slice(0, 4);
    const sum = top4.reduce((s, e) => s + e[1], 0);
    top4.forEach(([b, e], k) => { J[i * 4 + k] = b; Wt[i * 4 + k] = e / sum; });
}
prim.setAttribute('JOINTS_0', acc('VEC4', J));
prim.setAttribute('WEIGHTS_0', acc('VEC4', Wt));
const skin = doc.createSkin('DragonRig').setSkeleton(joints.get('Root'));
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
const FPS = 30; // the instance pools bake at 30 fps
function clip(name, duration, sample) {
    const frames = Math.max(24, Math.round(duration * FPS) + 1);
    const times = new Float32Array(frames).map((_, f) => (f / (frames - 1)) * duration);
    const tracks = new Map();
    for (let f = 0; f < frames; f++) {
        const out = new Map();
        sample(f / (frames - 1), out);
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
    console.log(`${name}: ${duration}s, ${frames} keys, ${tracks.size} bones`);
}
const TAU = Math.PI * 2;
const warp = (p) => p - 0.28 * Math.sin(p); // quick downstroke, slower recovery
// both wings: + = tip up. The shoulder leads, the outer bones lag behind it (the wing whips);
// `fold` sweeps the outer wing back toward the tail
const wings = (out, phi, amp, bias = 0, fold = 0) => {
    for (const s of ['L', 'R']) {
        const side = s === 'L' ? -1 : 1;
        [[1, 0.55, 0], [2, 0.3, 0.45], [3, 0.22, 0.9]].forEach(([k, a, lag]) => {
            const ang = amp * a * Math.sin(warp(phi - lag)) + bias * (k === 1 ? 1 : 0.4);
            // tip up for the right (+Z) wing is − about X
            out.set(`${s}_Wing${k}`, { r: rot(X, -side * ang).multiply(rot(Y, -side * fold * (k === 1 ? 0.3 : 0.6))) });
        });
    }
};
// the body rides the beat: lifted on the downstroke, sinking on the recovery
const bodyBob = (out, phi, amp, pitch = 0, roll = 0) => {
    out.set('Root', { r: rot(Z, pitch).multiply(rot(X, roll)), t: torso.clone().add(new Vector3(0, -amp * Math.cos(phi - 0.6), 0)) });
};
const tailWave = (out, amp, phase, lift = 0) => {
    for (let k = 0; k < 3; k++) {
        const s = Math.sin(phase - k * 0.9);
        out.set(`Tail${k + 1}`, { r: rot(Y, amp * (0.5 + 0.4 * k) * s).multiply(rot(Z, lift * (0.6 + 0.3 * k) * Math.sin(phase - 0.5 - k * 0.9))) });
    }
};
// walk: cruising flight — deep, heavy beats (~±50° at the tips)
clip('walk', 1.0, (u, out) => {
    const phi = u * TAU;
    wings(out, phi, 1.0, 0.05);
    bodyBob(out, phi, 0.02, 0.03 * Math.sin(phi - 1.2));
    out.set('Head', { r: rot(Z, 0.05 * Math.sin(phi - 2.2)) });
    tailWave(out, 0.12, phi, 0.08);
});
// idle: hovering in place — slower, shallower, a lazy tail
clip('idle', 1.6, (u, out) => {
    const phi = u * TAU;
    wings(out, phi, 0.7, 0.1);
    bodyBob(out, phi, 0.015);
    out.set('Head', { r: rot(Z, 0.04 * Math.sin(phi - 2)).multiply(rot(Y, 0.08 * Math.sin(phi * 0.5 * 2))) });
    tailWave(out, 0.18, phi, 0.05);
});
// fire: the bite — wings snap up, the head pulls back, strikes down-forward (hitAt ≈ 0.27 s),
// recovers on a hard beat
clip('fire', 0.6, (u, out) => {
    const phi = u * TAU;
    wings(out, phi + 1.2, 1.15, 0.05);
    const coil = smooth(0, 0.3, u) * (1 - smooth(0.3, 0.42, u));
    const strike = smooth(0.32, 0.45, u) * (1 - smooth(0.6, 1, u));
    out.set('Head', { r: rot(Z, 0.35 * coil - 0.6 * strike) });
    bodyBob(out, phi, 0.015, 0.12 * coil - 0.18 * strike);
    tailWave(out, 0.1, phi, 0.12);
});
// death: a spasm, the wings crumple up and back, it rolls onto its left side (−Z), head and
// tail hang
clip('death', 1.2, (u, out) => {
    const twitch = Math.sin(u * TAU * 3) * 0.25 * (1 - smooth(0.05, 0.4, u));
    const limp = smooth(0.1, 0.75, u);
    for (const s of ['L', 'R']) {
        const side = s === 'L' ? -1 : 1;
        [[1, 0.9, 0.5], [2, 1.1, 0.6], [3, 0.9, 0.4]].forEach(([k, up, back]) => {
            out.set(`${s}_Wing${k}`, { r: rot(X, -side * (twitch + up * limp)).multiply(rot(Y, -side * back * limp)) });
        });
    }
    out.set('Root', { r: rot(X, -1.1 * smooth(0.2, 1, u)).multiply(rot(Z, -0.35 * limp)), t: torso.clone() });
    out.set('Head', { r: rot(Z, -0.6 * limp) });
    for (let k = 0; k < 3; k++) out.set(`Tail${k + 1}`, { r: rot(Z, -0.35 * limp) });
});

await io.write(outFile, doc);
let yMin = Infinity, yMax = -Infinity, zMax = 0, xMin = Infinity, xMax = -Infinity;
for (let i = 0; i < count; i++) {
    yMin = Math.min(yMin, P[i * 3 + 1]); yMax = Math.max(yMax, P[i * 3 + 1]);
    xMin = Math.min(xMin, P[i * 3]); xMax = Math.max(xMax, P[i * 3]);
    zMax = Math.max(zMax, Math.abs(P[i * 3 + 2]));
}
console.log(`rest pose: height ${(yMax - yMin).toFixed(3)}, span ${(2 * zMax).toFixed(3)}, length ${(xMax - xMin).toFixed(3)}`);
console.log(`mouth (${f3(muzzle)}), head base (${f3(headBase)}), torso (${f3(torso)})`);
