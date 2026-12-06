// Rig + animate the battering ram from its segmented Tripo export (many named parts, one material),
// like glb-rig-prism.mjs / glb-rig-tank.mjs: every part rides ONE rigid bone and all parts merge
// into one skinned primitive (the instanced-skin path draws one material). The parts are sorted by
// where they sit, no plan file:
//   Wheel_FL/FR/BL/BR — the four ground-touching discs (and whatever lies inside their disc + slab)
//   Beam              — the log, its iron bands and rivets, the ram's head
//   Chain_F / Chain_B — the two hanging chain sets, each turning about its top
//   Root              — the rest (frame, roof, posts)
// The log hangs on two parallel chain sets, so it swings like a parallel linkage: it moves on an
// arc without turning, while the chains turn about their tops.
//   walk  — the wheels roll one turn per loop, the log sways a little with the bumps
//   idle  — parked, the log hangs still but for a slow sway
//   fire  — pulled back, then swung forward into the wall (the blow at HIT_AT), bounces and settles
//   death — wheels buckle outward, the shed drops flat, the chains give and the log falls
//
// usage: node scripts/glb-rig-ram.mjs misc/model-viewer/raw/ram.glb out.glb
// Source: head toward +Z, ground y = 0. Rig space (as the prism cannon): head toward +X, left = −Z.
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

// 2. sort the parts onto bones
// wheels: the big discs touching the ground (axle along Z in rig space)
const rims = parts.filter((p) => p.min.y < 0.01 && p.size.y > 0.12 && p.tris > 60);
if (rims.length !== 4) throw new Error(`expected 4 wheels, found ${rims.length}: ${rims.map((p) => p.name)}`);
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
// the log: the longest part along X near the middle line; the head: the big part at its front end
const log = parts.filter((p) => Math.abs(p.mid.z) < 0.03 && p.size.x > 0.6).reduce((a, b) => (b.size.x > a.size.x ? b : a));
const head = parts.filter((p) => p !== log && p.mid.x > log.max.x - 0.2 && Math.abs(p.mid.z) < 0.05).reduce((a, b) => (b.tris > a.tris ? b : a));
const logR = Math.max(log.size.y, log.size.z) / 2;
const logAxisY = log.mid.y;
// bands and rivets: small parts hugging the log (inside its radius + a little)
const onLog = (p) => p !== head && p.max.y < log.max.y + 0.012 && p.min.y > log.min.y - 0.012
    && Math.abs(p.mid.z) < logR + 0.02 && p.min.x > log.min.x - 0.02 && p.max.x < head.max.x + 0.01;
// chains: thin parts over the log's middle line, between it and the roof
const isChain = (p) => !onLog(p) && p !== log && p !== head && Math.abs(p.mid.z) < 0.025 && p.size.z < 0.05
    && p.min.y > log.max.y - 0.03 && p.max.y < log.max.y + 0.16;
const boneOf = (p) => {
    const w = wheelOf(p);
    if (w) return w.name;
    if (p === log || p === head || onLog(p)) return 'Beam';
    if (isChain(p)) return p.mid.x > log.mid.x ? 'Chain_F' : 'Chain_B';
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
for (const c of ['Chain_F', 'Chain_B']) if (!byBone.get(c)?.length) throw new Error('no ' + c);
const chainF = boxOf(byBone.get('Chain_F')), chainB = boxOf(byBone.get('Chain_B'));
const chainTop = Math.max(chainF.max.y, chainB.max.y);
const SWING_R = chainTop - logAxisY; // the pendulum: chain tops to the log's axis

// 3. skeleton (rest rotations identity; joints at their pivots)
const all = boxOf(parts);
const bodyCentre = new Vector3(all.mid.x, all.min.y + 0.25 * (all.max.y - all.min.y), all.mid.z);
const beamAt = new Vector3(log.mid.x, logAxisY, 0);
const defs = [
    ['Root', null, bodyCentre],
    ['Beam', 'Root', beamAt],
    ['Chain_F', 'Root', new Vector3(chainF.mid.x, chainTop, 0)],
    ['Chain_B', 'Root', new Vector3(chainB.mid.x, chainTop, 0)],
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
for (const n of [...root.listNodes()]) if (n !== armature && !n.getSkin() && !names.includes(n.getName()) && n.listChildren().length === 0) n.dispose();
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
const meshNode = doc.createNode('Ram').setMesh(doc.createMesh('Ram').addPrimitive(prim));
scene.addChild(meshNode);
const skin = doc.createSkin('RamRig').setSkeleton(joints.get('Root'));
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
/** the log swung by `a` (rad, + = toward the head): it rides the arc, the chains turn about their tops */
const swing = (out, a, drop = 0) => {
    out.set('Beam', { r: new Quaternion(), t: local('Beam', new Vector3(SWING_R * Math.sin(a), SWING_R * (1 - Math.cos(a)) - drop, 0)) });
    out.set('Chain_F', { r: rot(Z, a) });
    out.set('Chain_B', { r: rot(Z, a) });
};

// walk: the wheels roll one full turn per loop (toward +X: −Z rotation), the shed rides the
// bumps and the log sways with them
clip('walk', 1, (t, out) => {
    for (const w of wheels) out.set(w.name, { r: rot(Z, -TAU * t) });
    out.set('Root', { r: rot(X, 0.01 * Math.sin(t * TAU * 2)).multiply(rot(Z, 0.008 * Math.sin(t * TAU * 2 + 1))), t: bodyCentre.clone().add(new Vector3(0, 0.003 * Math.sin(t * TAU * 4), 0)) });
    swing(out, 0.06 * Math.sin(t * TAU * 2 - 0.8));
});
// idle: parked, the log stirs on its chains
clip('idle', 4, (t, out) => swing(out, 0.025 * Math.sin((t / 4) * TAU)), 10);
// fire: drawn back, then flung forward into the wall — the blow at HIT_AT (the sim's meleeHitDelay
// 0.4 s: a hit sooner than that starts the clip partway), it bounces off and swings out
const HIT_AT = 0.4;
const BACK = -0.5, FORE = 0.32;
clip('fire', 1.8, (t, out) => {
    let a;
    if (t < 0.26) a = BACK * smooth(0, 0.26, t);
    else if (t < HIT_AT) { const u = (t - 0.26) / (HIT_AT - 0.26); a = BACK + (FORE - BACK) * u * u; } // accelerating
    else { const u = t - HIT_AT; a = FORE * Math.exp(-2.4 * u) * Math.cos(u * 7.5); } // knocked back, swinging out
    swing(out, a);
    // the shed kicks back a hair at the blow
    const kick = smooth(HIT_AT - 0.02, HIT_AT + 0.04, t) * (1 - smooth(HIT_AT + 0.04, HIT_AT + 0.5, t));
    out.set('Root', { r: rot(Z, 0.02 * kick), t: bodyCentre.clone().add(new Vector3(-0.012 * kick, 0, 0)) });
});
// death: a wreck where it stands — wheels buckle outward about their ground contact, the shed
// drops onto the ground, the chains give and the log falls onto the ground beside the wheels
const BODY_DROP = Math.min(...parts.filter((p) => p.bone === 'Root').map((p) => p.min.y)) + 0.005;
clip('death', 1.2, (t, out) => {
    const u = t / 1.2;
    const give = smooth(0.05, 0.5, u) ** 1.5;
    const settle = 1 - 0.15 * Math.sin(smooth(0.5, 0.8, u) * Math.PI);
    const drop = BODY_DROP * give * settle;
    out.set('Root', { r: rot(X, 0.05 * give), t: bodyCentre.clone().add(new Vector3(0, -drop, 0)) });
    for (const w of wheels) {
        const side = w.centre.z > 0 ? 1 : -1;
        const lean = 1.15 * give * (w.name.includes('F') ? 1 : 0.9);
        out.set(w.name, {
            r: rot(X, side * lean),
            t: local(w.name, new Vector3(0, -w.radius * (1 - Math.cos(lean)) + drop, side * w.radius * Math.sin(lean))),
        });
    }
    // the log falls to the ground (its underside on the lawn), the chains swing loose
    const fall = smooth(0.15, 0.55, u) ** 2;
    const logDrop = (logAxisY - logR - drop) * fall; // in Root space, which already dropped by `drop`
    swing(out, 0.35 * Math.sin(smooth(0.1, 0.9, u) * Math.PI) * (1 - fall * 0.5), logDrop);
    out.set('Beam', { r: rot(X, 0.08 * fall), t: out.get('Beam').t });
    out.set('Chain_F', { r: rot(Z, 0.5 * fall) });
    out.set('Chain_B', { r: rot(Z, -0.4 * fall) });
});

await io.write(outFile, doc);
const f3 = (p) => p.toArray().map((x) => x.toFixed(3)).join(' ');
for (const [b, list] of byBone) console.log(`  ${b}: ${list.length} parts, ${list.reduce((s, p) => s + p.tris, 0)} tris`);
console.log(`  log ${log.name} axis y ${logAxisY.toFixed(3)} r ${logR.toFixed(3)}, head ${head.name}, chain top ${chainTop.toFixed(3)} (swing r ${SWING_R.toFixed(3)})`);
for (const w of wheels) console.log(`  ${w.name}: centre (${f3(w.centre)}) radius ${w.radius.toFixed(3)} → stride ${(TAU * w.radius).toFixed(3)}`);
console.log(`  bounds ${f3(all.min)} .. ${f3(all.max)}, body drop ${BODY_DROP.toFixed(3)}`);
