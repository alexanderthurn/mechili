// Rig + animate the rolling siege tower from its segmented Tripo export (many named parts, one
// material), like glb-rig-ram.mjs: every part rides ONE rigid bone and all parts merge into one
// skinned primitive (the instanced-skin path draws one material). The parts are sorted by where
// they sit, no plan file:
//   Wheel_FL/FR/BL/BR — the four ground-touching discs (and the hub caps on their axle)
//   Hatch             — the drop-bridge standing up at the top of the front face (its planks, bands, brackets)
//   Root              — the rest (the tower, floors, parapet, ropes)
//   walk  — the wheels roll one turn per loop, the tall tower sways a little
//   idle  — parked, a slow sway
//   fire  — the hatch drops forward to level with a bounce and stays down: the game HOLDS this clip
//           while the tower's bridge lies on a wall (sim.ts animateActor, UnitType.bridge)
//   death — the wheels buckle, the tower topples backward (away from the wall), the hatch flops open
//
// usage: node scripts/glb-rig-siege-tower.mjs misc/model-viewer/raw/siege-tower.glb out.glb
// Source: hatch toward +Z, ground y = 0. Rig space (as the ram and the prism cannon): hatch toward +X, left = −Z.
import { Matrix4, Quaternion, Vector3 } from 'three';
import { load } from './glb-sample.mjs';

const [inFile, outFile] = process.argv.slice(2);
const { io, doc } = await load(inFile);
const root = doc.getRoot();
const buffer = root.listBuffers()[0];
const scene = root.listScenes()[0];
const turn = new Matrix4().makeRotationY(Math.PI / 2); // +Z → +X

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
        const part = { name: n.getName(), P: [], N: [], UV: [], min: new Vector3(Infinity, Infinity, Infinity), max: new Vector3(-Infinity, -Infinity, -Infinity) };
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
const boxOf = (list) => {
    const min = new Vector3(Infinity, Infinity, Infinity), max = new Vector3(-Infinity, -Infinity, -Infinity);
    for (const p of list) { min.min(p.min); max.max(p.max); }
    return { min, max, mid: min.clone().add(max).multiplyScalar(0.5) };
};
const all = boxOf(parts);
const H = all.max.y - all.min.y;

// 2. sort the parts onto bones
// wheels: the big discs touching the ground (axle along Z in rig space)
const rims = parts.filter((p) => p.min.y < 0.01 && p.size.y > 0.12 && p.tris > 60);
if (rims.length !== 4) throw new Error(`expected 4 wheels, found ${rims.length}: ${rims.map((p) => p.name)}`);
const midX = rims.reduce((s, p) => s + p.mid.x, 0) / 4;
const wheels = rims.map((p) => ({
    name: `Wheel_${p.mid.x > midX ? 'F' : 'B'}${p.mid.z < 0 ? 'L' : 'R'}`,
    centre: new Vector3(p.mid.x, p.min.y + p.size.y / 2, p.mid.z),
    radius: Math.max(p.size.x, p.size.y) / 2,
    part: p,
}));
// a hub cap: inside a wheel's disc, on its outer side (or within its slab)
const wheelOf = (p) => wheels.find((w) => {
    if (w.part === p) return true;
    const out = Math.sign(w.centre.z);
    const slabIn = out > 0 ? w.part.min.z - 0.005 : w.part.max.z + 0.005;
    if (out * (p.mid.z - slabIn) < 0 || Math.abs(p.mid.z - w.centre.z) > 0.06) return false;
    return Math.hypot(p.mid.x - w.centre.x, p.mid.y - w.centre.y) < w.radius * 0.6 && Math.max(p.size.x, p.size.y) < w.radius * 1.6;
});
// the hatch: the biggest part standing in front of the front face, high up; then whatever lies in its slab
const front = all.max.x;
const slab = parts.filter((p) => p.min.y > 0.6 * H && p.max.x > front - 0.03 && p.size.x < 0.08).reduce((a, b) => (b.tris > a.tris ? b : a));
const onHatch = (p) => p === slab || (p.min.x >= slab.min.x - 0.004 && p.min.y >= slab.min.y - 0.01 && p.max.y <= slab.max.y + 0.01
    && p.min.z >= slab.min.z - 0.01 && p.max.z <= slab.max.z + 0.01);
const boneOf = (p) => wheelOf(p)?.name ?? (onHatch(p) ? 'Hatch' : 'Root');
const byBone = new Map();
for (const p of parts) {
    p.bone = boneOf(p);
    if (!byBone.has(p.bone)) byBone.set(p.bone, []);
    byBone.get(p.bone).push(p);
}
const hatch = boxOf(byBone.get('Hatch'));
const hinge = new Vector3((hatch.min.x + hatch.max.x) / 2, hatch.min.y, 0); // its bottom edge
const hatchLen = hatch.max.y - hatch.min.y;

// 3. skeleton (rest rotations identity; joints at their pivots)
const bodyCentre = new Vector3(all.mid.x, all.min.y + 0.2 * H, all.mid.z);
const defs = [
    ['Root', null, bodyCentre],
    ['Hatch', 'Root', hinge],
    ...wheels.map((w) => [w.name, 'Root', w.centre]),
];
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
const meshNode = doc.createNode('SiegeTower').setMesh(doc.createMesh('SiegeTower').addPrimitive(prim));
scene.addChild(meshNode);
const skin = doc.createSkin('SiegeTowerRig').setSkeleton(joints.get('Root'));
const ibm = new Float32Array(defs.length * 16);
defs.forEach(([name, , p], k) => {
    skin.addJoint(joints.get(name));
    new Matrix4().makeTranslation(-p.x, -p.y, -p.z).toArray(ibm, k * 16);
});
skin.setInverseBindMatrices(doc.createAccessor().setType('MAT4').setArray(ibm).setBuffer(buffer));
meshNode.setSkin(skin);
for (const c of scene.listChildren()) if (c !== armature && c !== meshNode) scene.removeChild(c);

// 5. clips
const q = new Quaternion();
const rot = (ax, ang) => q.clone().setFromAxisAngle(ax, ang);
const X = new Vector3(1, 0, 0), Z = new Vector3(0, 0, 1);
const FPS = 30;
function clip(name, duration, sample, fps = FPS) {
    const frames = Math.max(24, Math.round(duration * fps) + 1);
    const times = new Float32Array(frames).map((_, f) => (f / (frames - 1)) * duration);
    const tracks = new Map();
    for (let f = 0; f < frames; f++) {
        const out = new Map();
        sample((f / (frames - 1)) * duration, out);
        for (const [b, { r, t }] of out) {
            if (!tracks.has(b)) tracks.set(b, { r: new Float32Array(frames * 4), t: t ? new Float32Array(frames * 3) : null });
            tracks.get(b).r.set((r ?? new Quaternion()).toArray(), f * 4);
            if (t) tracks.get(b).t.set(t.toArray(), f * 3);
        }
    }
    const anim = doc.createAnimation(name);
    const input = doc.createAccessor().setType('SCALAR').setArray(times).setBuffer(buffer);
    const channel = (b, path, type, arr) => {
        const output = doc.createAccessor().setType(type).setArray(arr).setBuffer(buffer);
        const sampler = doc.createAnimationSampler().setInput(input).setOutput(output).setInterpolation('LINEAR');
        anim.addSampler(sampler).addChannel(doc.createAnimationChannel().setTargetNode(joints.get(b)).setTargetPath(path).setSampler(sampler));
    };
    for (const [b, { r, t }] of tracks) {
        channel(b, 'rotation', 'VEC4', r);
        if (t) channel(b, 'translation', 'VEC3', t);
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
/** Root turned by `r` about the world point `pivot` (its rest at bodyCentre) */
const rootAbout = (r, pivot, lift = new Vector3()) => ({ r, t: bodyCentre.clone().sub(pivot).applyQuaternion(r).add(pivot).add(lift) });
// the hatch falls forward about its bottom edge: top toward +X = −Z rotation; down = −π/2
const DOWN = -Math.PI / 2;

// walk: the wheels roll one full turn per loop (toward +X: −Z rotation); the tall tower sways
// about its axles with the bumps
const axle = new Vector3(all.mid.x, wheels[0].centre.y, 0);
clip('walk', 1, (t, out) => {
    for (const w of wheels) out.set(w.name, { r: rot(Z, -TAU * t) });
    const r = rot(X, 0.012 * Math.sin(t * TAU * 2)).multiply(rot(Z, 0.008 * Math.sin(t * TAU * 2 + 1)));
    out.set('Root', rootAbout(r, axle, new Vector3(0, 0.003 * Math.sin(t * TAU * 4), 0)));
});
// idle: parked, a slow sway in the wind
clip('idle', 4, (t, out) => out.set('Root', rootAbout(rot(X, 0.004 * Math.sin((t / 4) * TAU)), axle)), 10);
// fire (held): the hatch is let down — slow at first, then it falls, slams level and bounces once;
// the tower rocks forward with the slam. Its last frame is the held pose.
const DROP = 0.8; // as the sim's own bridge (syncMeshes: 0.8 s)
clip('fire', 1.2, (t, out) => {
    const u = Math.min(1, t / DROP);
    let a = DOWN * u * u; // accelerating like a falling plank
    if (t > DROP) a = DOWN * (1 - 0.07 * Math.exp(-6 * (t - DROP)) * Math.sin(((t - DROP) / 0.4) * Math.PI));
    out.set('Hatch', { r: rot(Z, a) });
    const slam = smooth(DROP - 0.02, DROP + 0.05, t) * (1 - smooth(DROP + 0.05, 1.2, t));
    out.set('Root', rootAbout(rot(Z, -0.006 * slam), axle));
});
// death: the wheels buckle outward, the tower topples backward (away from the wall) about its
// back bottom edge, and the hatch flops open on the way down
const BACK_EDGE = new Vector3(all.min.x, 0, 0);
clip('death', 1.6, (t, out) => {
    const u = t / 1.6;
    const give = smooth(0.0, 0.3, u) ** 1.5;
    const fall = smooth(0.1, 0.85, u) ** 2.2; // slow tip, then down
    const bounce = 1 - 0.06 * Math.sin(smooth(0.85, 1, u) * Math.PI);
    const tip = 1.45 * fall * bounce;
    const drop = wheels[0].radius * 0.9 * give;
    out.set('Root', rootAbout(rot(Z, tip).multiply(rot(X, 0.08 * fall)), BACK_EDGE, new Vector3(0, -drop, 0)));
    for (const w of wheels) {
        const side = w.centre.z > 0 ? 1 : -1;
        const lean = 1.1 * give;
        out.set(w.name, { r: rot(X, side * lean), t: local(w.name, new Vector3(0, -w.radius * (1 - Math.cos(lean)), side * w.radius * Math.sin(lean))) });
    }
    out.set('Hatch', { r: rot(Z, DOWN * smooth(0.2, 0.7, u) * 0.8) });
});

await io.write(outFile, doc);
const f3 = (p) => p.toArray().map((x) => x.toFixed(3)).join(' ');
for (const [b, list] of byBone) console.log(`  ${b}: ${list.length} parts, ${list.reduce((s, p) => s + p.tris, 0)} tris${b === 'Hatch' || b.startsWith('Wheel') ? ' — ' + list.map((p) => p.name).join(' ') : ''}`);
console.log(`  hatch hinge (${f3(hinge)}) ${hatchLen.toFixed(3)} tall`);
for (const w of wheels) console.log(`  ${w.name}: centre (${f3(w.centre)}) radius ${w.radius.toFixed(3)} → stride ${(TAU * w.radius).toFixed(3)}`);
console.log(`  bounds ${f3(all.min)} .. ${f3(all.max)}`);
