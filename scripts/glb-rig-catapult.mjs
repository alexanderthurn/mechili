// Rig + animate the catapult from its segmented Tripo export (many named parts, one material),
// like glb-rig-ram.mjs: every part rides ONE rigid bone and all parts merge into one skinned
// primitive (the instanced-skin path draws one material). The parts are sorted by where they sit:
//   Wheel_FL/FR/BL/BR — the four ground-touching discs (and whatever lies inside their disc + slab)
//   Arm               — the throwing arm: its shaft, bands, rivets and the bucket; it turns about
//                       the axle at its low front end
//   Root              — the rest (cart, posts, braces, crossbar, winch)
// The model shows the arm at the release; at rest (walk, idle) it lies back, loaded. An
// AttackNode rides the arm in the bucket: the stone leaves from there.
//   walk  — the wheels roll one turn per loop, the cart rides the bumps, the arm rattles
//   idle  — parked, all but still
//   fire  — from loaded (lying back) the arm whips up to the model's pose (the throw at HIT_AT),
//           bounces, then is winched back down to loaded; the cart bucks. The stone in the
//           bucket (its own bone) vanishes at the throw and is laid in again on the way down
//   death — it falls apart: the wheels come off and lie flat beside it, the cart drops onto the
//           ground, the frame's two sides (FrameL / FrameR) fall out flat, the crossbar (Bar)
//           drops behind it and the arm falls off to the side — each piece the flattest way it
//           can lie (measured), on the ground
//
// usage: node scripts/glb-rig-catapult.mjs misc/model-viewer/raw/catapult.glb out.glb
// Source: bucket toward −Z, ground y = 0. Rig space (as the ram): bucket toward +X, left = −Z.
import { IcosahedronGeometry, Matrix4, Quaternion, Vector3 } from 'three';
import { load } from './glb-sample.mjs';

const [inFile, outFile] = process.argv.slice(2);
const { io, doc } = await load(inFile);
const root = doc.getRoot();
const buffer = root.listBuffers()[0];
const scene = root.listScenes()[0];
// 0. stand it up: Tripo's textured export comes back turned AND tilted at an odd angle, so the
// rig frame is found from the model itself — the four wheels (the four biggest discs) span the
// ground plane, the long side of their rectangle runs front to back, the bucket (the highest
// point) is the front
const rawVerts = (n) => {
    const M = new Matrix4().fromArray(n.getWorldMatrix());
    const out = [];
    for (const prim of n.getMesh().listPrimitives()) {
        const a = prim.getAttribute('POSITION').getArray();
        for (let i = 0; i < a.length; i += 3) out.push(new Vector3(a[i], a[i + 1], a[i + 2]).applyMatrix4(M));
    }
    return out;
};
const discs = [];
const cloud = [];
for (const n of root.listNodes()) {
    if (!n.getMesh()) continue;
    const vs = rawVerts(n);
    cloud.push(...vs);
    if (vs.length < 12) continue;
    // extents along the three principal directions (power iteration on the covariance)
    const c = vs.reduce((s, v) => s.add(v), new Vector3()).multiplyScalar(1 / vs.length);
    const cov = [[0, 0, 0], [0, 0, 0], [0, 0, 0]];
    for (const v of vs) { const d = v.clone().sub(c).toArray(); for (let i = 0; i < 3; i++) for (let j = 0; j < 3; j++) cov[i][j] += d[i] * d[j]; }
    let e = new Vector3(0.3, 0.5, 0.8);
    for (let k = 0; k < 50; k++) e = new Vector3(...[0, 1, 2].map((i) => cov[i][0] * e.x + cov[i][1] * e.y + cov[i][2] * e.z)).normalize();
    // the smallest axis of a disc is its axle: try each direction ⟂ to the largest for the thinnest
    const ext = (d) => { let lo = Infinity, hi = -Infinity; for (const v of vs) { const p = v.dot(d); lo = Math.min(lo, p); hi = Math.max(hi, p); } return hi - lo; };
    const a1 = e;
    const u = new Vector3(1, 0, 0).cross(a1).lengthSq() > 0.1 ? new Vector3(1, 0, 0).cross(a1).normalize() : new Vector3(0, 1, 0).cross(a1).normalize();
    const w = a1.clone().cross(u);
    let best = null;
    for (let k = 0; k < 36; k++) {
        const ang = (k / 36) * Math.PI;
        const d = u.clone().multiplyScalar(Math.cos(ang)).add(w.clone().multiplyScalar(Math.sin(ang)));
        const t = ext(d);
        if (!best || t < best.t) best = { t, d };
    }
    const axle = best.d;
    const r1 = ext(a1), r2 = ext(axle.clone().cross(a1).normalize());
    if (Math.min(r1, r2) / Math.max(r1, r2) > 0.85 && best.t < 0.5 * Math.min(r1, r2)) discs.push({ c, axle, diam: (r1 + r2) / 2 });
}
discs.sort((a, b) => b.diam - a.diam);
// the biggest four of a kind (a gear or a ring may be a bigger disc)
const at = discs.findIndex((d, i) => i + 3 < discs.length && discs[i + 3].diam > 0.9 * d.diam);
const wheelDiscs = at < 0 ? [] : discs.slice(at, at + 4);
if (wheelDiscs.length < 4) throw new Error(`no four wheels: ${discs.slice(0, 6).map((d) => d.diam.toFixed(3))}`);
// the rectangle: pair each wheel with its nearest neighbour (across the axle) and its farther one (along the side)
const wc = wheelDiscs.map((d) => d.c);
const centre = wc.reduce((s, v) => s.clone().add(v), new Vector3()).multiplyScalar(0.25);
const dists = [1, 2, 3].map((k) => ({ k, d: wc[0].distanceTo(wc[k]) })).sort((a, b) => a.d - b.d);
const across = wc[dists[0].k].clone().sub(wc[0]);
const along = wc[dists[1].k].clone().sub(wc[0]);
let up = along.clone().cross(across).normalize();
if (cloud.reduce((s, v) => s + v.clone().sub(centre).dot(up), 0) < 0) up.negate();
let fwd = along.clone().sub(up.clone().multiplyScalar(along.dot(up))).normalize();
const top = cloud.reduce((a, b) => (b.dot(up) > a.dot(up) ? b : a));
// the bucket sits at the rear when loaded: forward points away from the highest point
if (top.clone().sub(centre).dot(fwd) > 0) fwd.negate();
const right = fwd.clone().cross(up).normalize(); // rig +Z
// world → rig: rows fwd / up / right, then the wheels' bottoms down to y = 0, centred in x and z
const turn = new Matrix4().makeBasis(fwd, up, right).transpose();
const wheelR = wheelDiscs.reduce((s, d) => s + d.diam, 0) / 8;
const c0 = centre.clone().applyMatrix4(turn);
turn.premultiply(new Matrix4().makeTranslation(-c0.x, -(c0.y - wheelR), -c0.z));
console.log(`  stood up: up (${up.toArray().map((x) => x.toFixed(3))}), forward (${fwd.toArray().map((x) => x.toFixed(3))}), wheel r ${wheelR.toFixed(3)}`);

// 1. every part, baked to rig space, with its box
const parts = [];
let material = null;
for (const n of root.listNodes()) {
    const mesh = n.getMesh();
    if (!mesh) continue;
    const M = new Matrix4().fromArray(n.getWorldMatrix()).premultiply(turn);
    const Nm = new Matrix4().extractRotation(M);
    for (const prim of mesh.listPrimitives()) {
        if (material && prim.getMaterial() !== material) throw new Error('expects one material');
        material = prim.getMaterial();
        const pos = prim.getAttribute('POSITION').getArray();
        const nrm = prim.getAttribute('NORMAL')?.getArray();
        const uv = prim.getAttribute('TEXCOORD_0')?.getArray();
        const cnt = pos.length / 3;
        const part = { name: n.getName(), P: [], N: [], UV: [], idx: [], min: new Vector3(Infinity, Infinity, Infinity), max: new Vector3(-Infinity, -Infinity, -Infinity) };
        for (let i = 0; i < cnt; i++) {
            const v = new Vector3(pos[i * 3], pos[i * 3 + 1], pos[i * 3 + 2]).applyMatrix4(M);
            part.P.push(v.x, v.y, v.z);
            part.min.min(v);
            part.max.max(v);
            const w = nrm ? new Vector3(nrm[i * 3], nrm[i * 3 + 1], nrm[i * 3 + 2]).applyMatrix4(Nm).normalize() : new Vector3(0, 1, 0);
            part.N.push(w.x, w.y, w.z);
            part.UV.push(uv ? uv[i * 2] : 0, uv ? uv[i * 2 + 1] : 0);
        }
        part.idx = Array.from(prim.getIndices()?.getArray() ?? Uint32Array.from({ length: cnt }, (_, i) => i));
        part.tris = part.idx.length / 3;
        part.mid = part.min.clone().add(part.max).multiplyScalar(0.5);
        part.size = part.max.clone().sub(part.min);
        parts.push(part);
    }
}
const vertsOf = (p) => Array.from({ length: p.P.length / 3 }, (_, i) => new Vector3(p.P[i * 3], p.P[i * 3 + 1], p.P[i * 3 + 2]));

// 2. sort the parts onto bones
// wheels: the big discs touching the ground (axle along Z in rig space)
const rims = parts.filter((p) => p.min.y < 0.01 && p.size.y > 0.12 && p.size.z < 0.08 && p.tris > 40);
if (rims.length !== 4) throw new Error(`expected 4 wheels, found ${rims.length}: ${rims.map((p) => `${p.name} ${p.size.toArray().map((x) => x.toFixed(3))}`)}`);
const midX = rims.reduce((s, p) => s + p.mid.x, 0) / 4;
const wheels = rims.map((p) => ({
    name: `Wheel_${p.mid.x > midX ? 'F' : 'B'}${p.mid.z < 0 ? 'L' : 'R'}`,
    centre: new Vector3(p.mid.x, p.size.y / 2 + p.min.y, p.mid.z),
    radius: Math.max(p.size.x, p.size.y) / 2,
    zMin: p.min.z,
    zMax: p.max.z,
    part: p,
}));
const wheelOf = (p) => wheels.find((w) => {
    if (w.part === p) return true;
    if (p.min.z < w.zMin - 0.01 || p.max.z > w.zMax + 0.01) return false;
    return Math.hypot(p.mid.x - w.centre.x, p.mid.y - w.centre.y) < w.radius * 0.9 && Math.max(p.size.x, p.size.y) < w.radius * 2.05;
});
// the shaft: the long diagonal on the middle line; its low end is the pivot
const shaft = parts.filter((p) => Math.abs(p.mid.z) < 0.03 && p.size.x > 0.4 && p.size.y > 0.4).reduce((a, b) => (b.size.x > a.size.x ? b : a));
const sv = vertsOf(shaft);
const lowEnd = sv.filter((v) => v.y < shaft.min.y + 0.06);
const highEnd = sv.filter((v) => v.y > shaft.max.y - 0.06);
const avg = (list) => list.reduce((s, v) => s.add(v), new Vector3()).multiplyScalar(1 / list.length);
const shaftLo = avg(lowEnd), shaftHi = avg(highEnd);
const armDir = shaftHi.clone().sub(shaftLo).normalize();
const pivot = shaftLo.clone().add(armDir.clone().multiplyScalar(0.02));
pivot.z = 0;
// the bucket: the biggest part up high
const bucket = parts.filter((p) => p.mid.y > 0.55).reduce((a, b) => (b.tris > a.tris ? b : a));
const segDist = (v) => {
    const t = Math.max(0, Math.min(1, v.clone().sub(shaftLo).dot(armDir) / shaftHi.distanceTo(shaftLo)));
    return v.distanceTo(shaftLo.clone().add(armDir.clone().multiplyScalar(t * shaftHi.distanceTo(shaftLo))));
};
const inBucket = (p) => p.min.x > bucket.min.x - 0.02 && p.max.x < bucket.max.x + 0.02 && p.min.y > bucket.min.y - 0.03
    && p.max.y < bucket.max.y + 0.02 && p.min.z > bucket.min.z - 0.02 && p.max.z < bucket.max.z + 0.02;
// bands and rivets: every vertex hugging the shaft
const onShaft = (p) => vertsOf(p).every((v) => segDist(v) < 0.055);
// the frame standing on the cart (posts, braces, the crossbar on top): its own pieces, so it can
// fall apart when the catapult is destroyed — each side's posts and braces, and the crossbar
const UPPER_Y = 0.3;
const boneOf = (p) => {
    const w = wheelOf(p);
    if (w) return w.name;
    if (p === shaft || p === bucket || inBucket(p) || onShaft(p)) return 'Arm';
    if (p.max.y > UPPER_Y) return Math.abs(p.mid.z) < 0.12 ? 'Bar' : p.mid.z < 0 ? 'FrameL' : 'FrameR';
    return 'Root';
};
const byBone = new Map();
for (const p of parts) {
    p.bone = boneOf(p);
    if (!byBone.has(p.bone)) byBone.set(p.bone, []);
    byBone.get(p.bone).push(p);
}
const boxOf = (list) => {
    const min = new Vector3(Infinity, Infinity, Infinity), max = new Vector3(-Infinity, -Infinity, -Infinity);
    for (const p of list) { min.min(p.min); max.max(p.max); }
    return { min, max, mid: min.clone().add(max).multiplyScalar(0.5) };
};

// 3. skeleton (rest rotations identity; joints at their pivots)
const all = boxOf(parts);
const bodyCentre = new Vector3(all.mid.x, all.min.y + 0.25 * (all.max.y - all.min.y), all.mid.z);
const defs = [
    ['Root', null, bodyCentre],
    ['Arm', 'Root', pivot],
    ['Stone', 'Arm', null], // placed below, in the bowl
    ['Shot', 'Arm', null], // the grapeshot heap instead (placed below)
    ...wheels.map((w) => [w.name, 'Root', w.centre]),
    // the frame's pieces turn about the middle of their foot
    ...['FrameL', 'FrameR', 'Bar'].map((b) => {
        const box = boxOf(byBone.get(b));
        return [b, 'Root', new Vector3(box.mid.x, box.min.y, box.mid.z)];
    }),
];
// the loaded stone, lying in the bowl. Its size matches the flying ball: the sim's stone radius
// 0.84 × the unit's projectileScale 1.008 = 0.85 m, over the model's ≈ 9.4 m per GLB unit
// (0.84 tall here, ≈ 7.9 in game) — keep it in step with assets/data/units/mortar.jsonc
const STONE_R = 0.09;
// The cup's axis stands square to the arm (tilted forward in the model's pose); the stone sits on
// that axis through the cup's centroid, its bottom a little above the cup's base
const cupVerts = vertsOf(bucket);
const cupMid = cupVerts.reduce((a, v) => a.add(v), new Vector3()).multiplyScalar(1 / cupVerts.length);
const armAway = cupMid.clone().sub(pivot).setZ(0).normalize();
const cupAxis = new Vector3(-armAway.y, armAway.x, 0); // the arm turned 90° forward: up out of the cup
if (cupAxis.y < 0) cupAxis.negate();
const cupBase = Math.min(...cupVerts.map((v) => v.clone().sub(cupMid).dot(cupAxis)));
const cupTop = Math.max(...cupVerts.map((v) => v.clone().sub(cupMid).dot(cupAxis)));
// sideways: the middle of the rim (the vertices in the top 15 % along the axis), not the centroid,
// which the arm's bracket pulls over
const rimRing = cupVerts.filter((v) => v.clone().sub(cupMid).dot(cupAxis) > cupTop - 0.15 * (cupTop - cupBase));
const rimMid = rimRing.reduce((a, v) => a.add(v), new Vector3()).multiplyScalar(1 / rimRing.length);
const rimOff = rimMid.clone().sub(cupMid);
rimOff.addScaledVector(cupAxis, -rimOff.dot(cupAxis)); // its sideways part only
const stoneAt = cupMid.clone().add(rimOff).addScaledVector(cupAxis, cupBase + 0.03 + STONE_R);
console.log(`  rim off the centroid ${rimOff.toArray().map((x) => x.toFixed(3))} (along the arm ${rimOff.dot(armAway).toFixed(3)})`);
console.log(`  cup axis (${cupAxis.toArray().map((x) => x.toFixed(2))}), depth ${(cupTop - cupBase).toFixed(3)}`);
defs.find((d) => d[0] === 'Stone')[2] = stoneAt;
console.log(`  bucket ${bucket.size.toArray().map((x) => x.toFixed(3)).join(' × ')}, stone r ${STONE_R} at (${stoneAt.toArray().map((x) => x.toFixed(3))})`);
// a lumpy icosphere on `bone`, grey-stone texels of the atlas (a flat blue-grey patch at
// u 0.344–0.355, v 0.195–0.226: mean rgb 106/102/97)
let seed = 7;
const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
function rock(name, bone, at, r, detail) {
    const g = new IcosahedronGeometry(r, detail);
    const gp = g.getAttribute('position');
    const P0 = [], N0 = [], UV0 = [];
    const bump = new Map();
    for (let i = 0; i < gp.count; i++) {
        const v = new Vector3(gp.getX(i), gp.getY(i), gp.getZ(i));
        const key = v.toArray().map((x) => x.toFixed(4)).join();
        if (!bump.has(key)) bump.set(key, 0.88 + 0.2 * rnd()); // shared corners move together
        v.multiplyScalar(bump.get(key));
        P0.push(v.x + at.x, v.y + at.y, v.z + at.z);
        N0.push(0, 1, 0);
        UV0.push(0.344 + 0.011 * (0.5 + v.x / (2 * r)), 0.195 + 0.031 * (0.5 + v.y / (2 * r)));
    }
    // flat faces on the lumps: one normal per triangle
    for (let t = 0; t < P0.length; t += 9) {
        const [a, b, c] = [0, 3, 6].map((o) => new Vector3(P0[t + o], P0[t + o + 1], P0[t + o + 2]));
        const n = b.clone().sub(a).cross(c.clone().sub(a)).normalize();
        for (const o of [0, 3, 6]) { N0[t + o] = n.x; N0[t + o + 1] = n.y; N0[t + o + 2] = n.z; }
    }
    const sp = { name, P: P0, N: N0, UV: UV0, idx: Array.from({ length: gp.count }, (_, i) => i), bone };
    sp.tris = sp.idx.length / 3;
    parts.push(sp);
}
rock('stone', 'Stone', stoneAt, STONE_R, 1);
// Grapeshot (the Shot bone, shown instead of the ball once the talent is owned — models/mortar.jsonc
// altLoad): a heap of small stones the size of the flying ones (0.84 × 0.5 = 0.42 m ≈ 0.045 here):
// a ring of five and one in the middle on the cup's floor, three on top
const SHOT_R = 0.045;
const cupSide = new Vector3(0, 0, 1); // across the cup: the arm's axle
const lengthwise = cupAxis.clone().cross(cupSide).normalize(); // across the cup: along the arm
const floor = cupMid.clone().add(rimOff).addScaledVector(cupAxis, cupBase + 0.03 + SHOT_R);
const heap = [[0, 0, 0]];
for (let k = 0; k < 5; k++) heap.push([0.058 * Math.cos((k / 5) * Math.PI * 2), 0.058 * Math.sin((k / 5) * Math.PI * 2), 0]);
for (let k = 0; k < 3; k++) heap.push([0.032 * Math.cos((k / 3) * Math.PI * 2 + 0.5), 0.032 * Math.sin((k / 3) * Math.PI * 2 + 0.5), 0.062]);
heap.forEach(([a, b, h], k) => rock(`shot${k}`, 'Shot', floor.clone().addScaledVector(lengthwise, a).addScaledVector(cupSide, b).addScaledVector(cupAxis, h), SHOT_R * (0.85 + 0.3 * rnd()), 0));
defs.find((d) => d[0] === 'Shot')[2] = floor.clone().addScaledVector(cupAxis, 0.03);
const names = defs.map((d) => d[0]);
const joints = new Map();
const armature = doc.createNode('Armature');
scene.addChild(armature);
for (const [name, par, p] of defs) {
    const pp = par ? defs.find((d) => d[0] === par)[2] : new Vector3();
    const node = doc.createNode(name).setTranslation(p.clone().sub(pp).toArray());
    (par ? joints.get(par) : armature).addChild(node);
    joints.set(name, node);
}
// the stone: an AttackNode riding the arm, in the bowl of the bucket
const bowl = new Vector3(bucket.mid.x, bucket.min.y + 0.6 * bucket.size.y, bucket.mid.z);
joints.get('Arm').addChild(doc.createNode('AttackNode').setTranslation(stoneAt.clone().sub(pivot).toArray()));

// 4. one merged primitive
const P = [], N = [], UV = [], IDX = [], J = [];
for (const p of parts) {
    const base = P.length / 3;
    P.push(...p.P); N.push(...p.N); UV.push(...p.UV);
    for (const i of p.idx) IDX.push(i + base);
    const j = names.indexOf(p.bone);
    for (let i = 0; i < p.P.length / 3; i++) J.push(j);
}
for (const n of root.listNodes()) if (n.getMesh()) { const m = n.getMesh(); n.setMesh(null); m.dispose(); }
for (const n of [...root.listNodes()]) if (n !== armature && !n.getSkin() && !names.includes(n.getName()) && n.getName() !== 'AttackNode' && n.listChildren().length === 0) n.dispose();
const count = P.length / 3;
const prim = doc.createPrimitive()
    .setMaterial(material)
    .setAttribute('POSITION', doc.createAccessor().setType('VEC3').setArray(new Float32Array(P)).setBuffer(buffer))
    .setAttribute('NORMAL', doc.createAccessor().setType('VEC3').setArray(new Float32Array(N)).setBuffer(buffer))
    .setAttribute('TEXCOORD_0', doc.createAccessor().setType('VEC2').setArray(new Float32Array(UV)).setBuffer(buffer))
    .setIndices(doc.createAccessor().setType('SCALAR').setArray(count > 65535 ? new Uint32Array(IDX) : new Uint16Array(IDX)).setBuffer(buffer));
const Jarr = new Uint16Array(count * 4), Warr = new Float32Array(count * 4);
for (let i = 0; i < count; i++) { Jarr[i * 4] = J[i]; Warr[i * 4] = 1; }
prim.setAttribute('JOINTS_0', doc.createAccessor().setType('VEC4').setArray(Jarr).setBuffer(buffer));
prim.setAttribute('WEIGHTS_0', doc.createAccessor().setType('VEC4').setArray(Warr).setBuffer(buffer));
const meshNode = doc.createNode('Catapult').setMesh(doc.createMesh('Catapult').addPrimitive(prim));
scene.addChild(meshNode);
const skin = doc.createSkin('CatapultRig').setSkeleton(joints.get('Root'));
const ibm = new Float32Array(defs.length * 16);
defs.forEach(([name, , p], k) => {
    skin.addJoint(joints.get(name));
    new Matrix4().makeTranslation(-p.x, -p.y, -p.z).toArray(ibm, k * 16);
});
skin.setInverseBindMatrices(doc.createAccessor().setType('MAT4').setArray(ibm).setBuffer(buffer));
meshNode.setSkin(skin);
// the old part nodes are gone: the scene holds the armature and the mesh only
for (const c of scene.listChildren()) if (c !== armature && c !== meshNode) scene.removeChild(c);

// 5. clips
const q = new Quaternion();
const rot = (ax, ang) => q.clone().setFromAxisAngle(ax, ang);
const X = new Vector3(1, 0, 0), Y = new Vector3(0, 1, 0), Z = new Vector3(0, 0, 1);
const FPS = 30;
function clip(name, duration, sample, fps = FPS) {
    const frames = Math.max(24, Math.round(duration * fps) + 1);
    const times = new Float32Array(frames).map((_, f) => (f / (frames - 1)) * duration);
    const tracks = new Map();
    for (let f = 0; f < frames; f++) {
        const out = new Map();
        sample((f / (frames - 1)) * duration, out);
        for (const [b, { r, t, s }] of out) {
            if (!tracks.has(b)) tracks.set(b, { r: new Float32Array(frames * 4), t: t ? new Float32Array(frames * 3) : null, s: s != null ? new Float32Array(frames * 3) : null });
            tracks.get(b).r.set((r ?? new Quaternion()).toArray(), f * 4);
            if (t) tracks.get(b).t.set(t.toArray(), f * 3);
            if (s != null) tracks.get(b).s.set([s, s, s], f * 3);
        }
    }
    const anim = doc.createAnimation(name);
    const input = doc.createAccessor().setType('SCALAR').setArray(times).setBuffer(buffer);
    const channel = (b, path, type, arr) => {
        const output = doc.createAccessor().setType(type).setArray(arr).setBuffer(buffer);
        const sampler = doc.createAnimationSampler().setInput(input).setOutput(output).setInterpolation('LINEAR');
        anim.addSampler(sampler).addChannel(doc.createAnimationChannel().setTargetNode(joints.get(b)).setTargetPath(path).setSampler(sampler));
    };
    for (const [b, { r, t, s }] of tracks) {
        channel(b, 'rotation', 'VEC4', r);
        if (t) channel(b, 'translation', 'VEC3', t);
        if (s) channel(b, 'scale', 'VEC3', s);
    }
    console.log(`${name}: ${duration}s, ${frames} keys, ${tracks.size} bones`);
}
const TAU = Math.PI * 2;
const smooth = (a, b, x) => { const t = Math.min(1, Math.max(0, (x - a) / (b - a))); return t * t * (3 - 2 * t); };
const local = (bone, offset = new Vector3()) => {
    const d = defs.find((x) => x[0] === bone);
    const pp = d[1] ? defs.find((x) => x[0] === d[1])[2] : new Vector3();
    return d[2].clone().sub(pp).add(offset);
};
/** the arm turned by `a` (rad about +Z; the bucket is at the rear, + = down toward the rear, − = up and over toward the front) */
const arm = (out, a) => out.set('Arm', { r: rot(Z, a) });
// Arm angles (rad about +Z, from the arm's direction in the model). Loaded it lies all but flat
// toward the rear (5° up, down through the bed's wood); at the throw it stands up steeply
// (45° up, past the crossbar the model rests it on).
const restAng0 = Math.atan2(stoneAt.y - pivot.y, stoneAt.x - pivot.x); // the model's arm, ≈ 139°
const LOAD = (175 * Math.PI) / 180 - restAng0;
const THROW = (135 * Math.PI) / 180 - restAng0;
console.log(`  arm: loaded ${(LOAD * 180 / Math.PI).toFixed(1)}°, thrown ${(THROW * 180 / Math.PI).toFixed(1)}° from the model's pose`);

// walk: the wheels roll one full turn per loop (toward +X: −Z rotation), the cart rides the
// bumps and the arm rattles against its crossbar
clip('walk', 1, (t, out) => {
    for (const w of wheels) out.set(w.name, { r: rot(Z, -TAU * t) });
    out.set('Root', { r: rot(X, 0.01 * Math.sin(t * TAU * 2)).multiply(rot(Z, 0.008 * Math.sin(t * TAU * 2 + 1))), t: bodyCentre.clone().add(new Vector3(0, 0.003 * Math.sin(t * TAU * 4), 0)) });
    arm(out, LOAD - 0.015 * Math.max(0, Math.sin(t * TAU * 2 - 0.8)));
});
// idle: parked, the arm all but still
clip('idle', 4, (t, out) => arm(out, LOAD - 0.004 * (1 + Math.sin((t / 4) * TAU))), 10);
// fire: loaded, the arm lies back over the cart. It whips up and forward to the pose the model
// shows — the throw at HIT_AT, when the stone leaves the bucket — bounces off the stop, then is
// winched slowly back down to loaded; the cart bucks at the blow
const HIT_AT = 0.45;
clip('fire', 2.4, (t, out) => {
    let a;
    if (t < 0.1) a = LOAD; // the beat before the release
    else if (t < HIT_AT) { const u = (t - 0.1) / (HIT_AT - 0.1); a = LOAD + (THROW - LOAD) * u * u; } // accelerating
    else if (t < 0.9) { const u = t - HIT_AT; a = THROW + 0.1 * Math.abs(Math.sin(u * 14)) * Math.exp(-6 * u); } // off the stop
    else a = THROW + (LOAD - THROW) * smooth(0.9, 2.3, t); // winched back down, loaded
    arm(out, a);
    // the stone in the bucket: gone with the throw (the sim's ball flies from here), a new one
    // laid in as the arm comes back down — the reload
    const reload = t < HIT_AT ? 1 : smooth(1.05, 1.25, t);
    out.set('Stone', { s: Math.max(1e-3, reload) });
    out.set('Shot', { s: Math.max(1e-3, reload) });
    const kick = smooth(HIT_AT - 0.02, HIT_AT + 0.05, t) * (1 - smooth(HIT_AT + 0.05, HIT_AT + 0.6, t));
    out.set('Root', { r: rot(Z, -0.03 * kick), t: bodyCentre.clone().add(new Vector3(0.01 * kick, 0.006 * kick, 0)) });
});
// death: it falls apart. Every piece ends turned the flattest way it can lie (searched on its own
// vertices) and set down on the ground (its lowest vertex at 0), pushed out from the cart
const vertsByBone = new Map();
for (const p of parts) {
    if (!vertsByBone.has(p.bone)) vertsByBone.set(p.bone, []);
    vertsByBone.get(p.bone).push(...vertsOf(p));
}
const jointOf = (bone) => defs.find((d) => d[0] === bone)[2];
const spanY = (bone, q) => {
    const j = jointOf(bone);
    let lo = Infinity, hi = -Infinity;
    for (const v of vertsByBone.get(bone)) {
        const y = v.clone().sub(j).applyQuaternion(q).y;
        lo = Math.min(lo, y);
        hi = Math.max(hi, y);
    }
    return { lo, hi };
};
// the flattest turn (about X, then Z, at most a quarter each way; yaw first), ties to the hint
function flattest(bone, lean) {
    let best = null;
    for (let ax = -1.6; ax <= 1.6; ax += 0.1) {
        for (let az = -1.6; az <= 1.6; az += 0.1) {
            const qq = rot(Y, lean.yaw ?? 0).multiply(rot(X, ax)).multiply(rot(Z, az));
            const { lo, hi } = spanY(bone, qq);
            const score = hi - lo + 0.01 * (Math.abs(ax - (lean.x ?? 0)) + Math.abs(az - (lean.z ?? 0)));
            if (!best || score < best.score) best = { q: qq, score };
        }
    }
    return best.q;
}
// its joint's shift so that, turned by qq and pushed by `push`, it rests on the ground
const restOn = (bone, qq, push) => push.clone().setY(-(jointOf(bone).y + spanY(bone, qq).lo) + 0.004);
// …and shifted sideways, if need be, until it lies clear of the cart (past |z| = CLEAR on its side)
const CLEAR = 0.4;
// (along `axis` 'z' — the sides — or 'x', in front)
const clearSide = (bone, qq, side, axis, clear) => {
    const j = jointOf(bone);
    let near = side > 0 ? Infinity : -Infinity;
    for (const v of vertsByBone.get(bone)) {
        const c = v.clone().sub(j).applyQuaternion(qq)[axis] + j[axis];
        near = side > 0 ? Math.min(near, c) : Math.max(near, c);
    }
    return side > 0 ? Math.max(0, clear - near) : Math.min(0, -clear - near);
};
const deathEnd = new Map();
const end = (bone, qq, push, side = 0, axis = 'z', clear = CLEAR) => {
    const d = restOn(bone, qq, push);
    if (side) d[axis] = clearSide(bone, qq, side, axis, clear);
    deathEnd.set(bone, { q: qq, d });
};
end('Root', rot(X, 0.06).multiply(rot(Z, -0.05)), new Vector3(0, 0, 0));
for (const w of wheels) {
    // flat on its side, out from its corner
    const sx = w.name.includes('F') ? 1 : -1, sz = w.centre.z > 0 ? 1 : -1;
    end(w.name, rot(Y, 0.4 * sx * sz).multiply(rot(X, sz * Math.PI / 2)), new Vector3(0, 0, 0.2 * sz), sx, 'x', 0.56);
}
end('FrameL', flattest('FrameL', { x: -1.5 }), new Vector3(), -1);
end('FrameR', flattest('FrameR', { x: 1.5 }), new Vector3(), 1);
end('Bar', flattest('Bar', { yaw: 0.25 }), new Vector3(0, 0, 0.04), -1, 'x', 0.5);
// the arm: off over the front, lying along it a little askew
end('Arm', flattest('Arm', { yaw: 0.2, x: 1.2 }), new Vector3(0, 0, 0.06), 1, 'x', 0.5);
// a world pose per bone ({q, d}: turned about its joint, the joint shifted) → each bone's local one
function toLocal(world, out) {
    for (const [bone, w] of world) {
        const par = defs.find((d) => d[0] === bone)[1];
        const pw = (par && world.get(par)) || { q: new Quaternion(), d: new Vector3() };
        const pp = par ? jointOf(par) : new Vector3();
        const inv = pw.q.clone().invert();
        out.set(bone, { r: inv.clone().multiply(w.q), t: jointOf(bone).clone().add(w.d).sub(pp).sub(pw.d).applyQuaternion(inv) });
    }
}
clip('death', 1.4, (t, out) => {
    // a piece falling from `a` to `b` (slow, then fast), with a little bounce where it lands
    const piece = (bone, a, b, from = new Quaternion()) => {
        const u = Math.min(1, Math.max(0, (t - a) / (b - a))) ** 2;
        const e = deathEnd.get(bone);
        const bounce = t > b ? 0.02 * Math.exp(-(t - b) * 10) * Math.abs(Math.sin((t - b) * 18)) : 0;
        return { q: from.clone().slerp(e.q, u), d: e.d.clone().multiplyScalar(u).add(new Vector3(0, bounce, 0)) };
    };
    const world = new Map([['Root', piece('Root', 0.08, 0.45)]]);
    wheels.forEach((w, k) => world.set(w.name, piece(w.name, 0.02 + 0.03 * k, 0.45 + 0.04 * k)));
    world.set('Arm', piece('Arm', 0.12, 0.62, rot(Z, LOAD)));
    world.set('FrameL', piece('FrameL', 0.22, 0.8));
    world.set('FrameR', piece('FrameR', 0.26, 0.84));
    world.set('Bar', piece('Bar', 0.18, 0.7));
    toLocal(world, out);
});

await io.write(outFile, doc);
const f3 = (p) => p.toArray().map((x) => x.toFixed(3)).join(' ');
for (const [b, list] of byBone) console.log(`  ${b}: ${list.length} parts, ${list.reduce((s, p) => s + p.tris, 0)} tris`);
console.log(`  shaft ${shaft.name}, bucket ${bucket.name}, pivot (${f3(pivot)}), bowl (${f3(bowl)})`);
for (const w of wheels) console.log(`  ${w.name}: centre (${f3(w.centre)}) radius ${w.radius.toFixed(3)} → stride ${(TAU * w.radius).toFixed(3)}`);
console.log(`  bounds ${f3(all.min)} .. ${f3(all.max)}`);
