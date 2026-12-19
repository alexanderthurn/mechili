// Rig + animate the ballista from its segmented model (Tripo parts: misc/model-viewer/raw/
// ballista-fantasy-segments.glb): every part rides one rigid bone, all merge into one skinned
// mesh (one primitive, the instanced-skin path draws it), and the clips are written here.
// Bones: Root (the trestle), Cradle (all above it — the sim pitches it at its target, ModelSpec
// turret), ArmL / ArmR (the bow arms, swung at their inner ends), Nock (the string's middle: the
// strings run from the arm tips to it), Bolt (shown while loaded).
//   idle / walk — loaded and drawn, still
//   death — the string snaps, the left arm breaks off and hangs, the cradle falls off its pivot
//           tail first onto the ground and rolls on its side, the trestle sags
//   fire  — the string slips at HIT: the nock snaps forward, the arms whip forward and shiver, the
//           bolt is gone (the projectile flies); then the nock is winched back, the arms bend with
//           it, and a new bolt lies in the groove
// Faces +Z (the bolt's head) as exported — yawDeg 90 in the model spec.
//
// usage: node scripts/glb-rig-ballista.mjs parts.glb out.glb
import { Matrix4, Quaternion, Vector3 } from 'three';
import { load } from './glb-sample.mjs';

const [inFile, outFile] = process.argv.slice(2);
const { io, doc } = await load(inFile);
const root = doc.getRoot();
const buffer = root.listBuffers()[0];

// the parts by role (tripo_part_<n>); the rest: the trestle (low, at the front) or the cradle
const PART = (ns) => new Set(ns.map((n) => `tripo_part_${n}`));
const BOLT = PART([3, 14, 64, 77, 108, 109, 11]);
const ARM_L = PART([19, 1]);
const ARM_R = PART([26, 4, 50]);
const STRING_L = PART([24]);
const STRING_R = PART([31]);

// 1. every part's triangles in model space
const P = [], N = [], UV = [], IDX = [], ROLE = [];
let material = null;
const boxOf = new Map();
for (const node of root.listNodes()) {
    const mesh = node.getMesh();
    if (!mesh) continue;
    const name = node.getName();
    const wm = new Matrix4().fromArray(node.getWorldMatrix());
    const nm = new Matrix4().extractRotation(wm);
    for (const prim of mesh.listPrimitives()) {
        material ??= prim.getMaterial();
        const pos = prim.getAttribute('POSITION');
        const nor = prim.getAttribute('NORMAL');
        const uv = prim.getAttribute('TEXCOORD_0');
        const base = P.length / 3;
        const v = [];
        const box = boxOf.get(name) ?? { min: new Vector3(Infinity, Infinity, Infinity), max: new Vector3(-Infinity, -Infinity, -Infinity) };
        for (let i = 0; i < pos.getCount(); i++) {
            const p = new Vector3(...pos.getElement(i, v)).applyMatrix4(wm);
            P.push(p.x, p.y, p.z);
            box.min.min(p);
            box.max.max(p);
            const n = nor ? new Vector3(...nor.getElement(i, v)).applyMatrix4(nm).normalize() : new Vector3(0, 1, 0);
            N.push(n.x, n.y, n.z);
            const t = uv ? uv.getElement(i, v) : [0, 0];
            UV.push(t[0], t[1]);
            ROLE.push(name);
        }
        boxOf.set(name, box);
        const ind = prim.getIndices().getArray();
        for (const k of ind) IDX.push(k + base);
    }
}
const count = P.length / 3;
const at = (i) => new Vector3(P[i * 3], P[i * 3 + 1], P[i * 3 + 2]);

// the trestle: parts that stay below the cradle's swivel and ahead of the rail's tail
const isBase = (name) => {
    const b = boxOf.get(name);
    return b.max.y <= 0.29 && b.min.z > -0.1;
};
const boneOfPart = (name) =>
    BOLT.has(name) ? 'Bolt' : ARM_L.has(name) || STRING_L.has(name) ? 'ArmL' : ARM_R.has(name) || STRING_R.has(name) ? 'ArmR' : isBase(name) ? 'Root' : 'Cradle';

// 2. pivots
let baseTop = -Infinity;
const postC = new Vector3();
let postN = 0;
for (const [name, b] of boxOf) {
    if (boneOfPart(name) !== 'Root') continue;
    baseTop = Math.max(baseTop, b.max.y);
}
for (const [name, b] of boxOf) {
    if (boneOfPart(name) !== 'Root' || b.max.y < baseTop - 0.04) continue;
    postC.add(b.min.clone().add(b.max).multiplyScalar(0.5));
    postN++;
}
postC.divideScalar(postN);
const cradleAt = new Vector3(postC.x, baseTop, postC.z);
// an arm turns about its inner end (the vertex of its long piece nearest the middle)
const innerEnd = (part, sign) => {
    let best = null;
    for (let i = 0; i < count; i++) {
        if (ROLE[i] !== part) continue;
        const p = at(i);
        if (!best || sign * p.x < sign * best.x) best = p;
    }
    return best;
};
const midX = 0.5 * (boxOf.get('tripo_part_2').min.x + boxOf.get('tripo_part_2').max.x);
// …at the frame's side (the housing's edge), where the arm goes into its skein
const housing = boxOf.get('tripo_part_2');
const armRoot = (part, x) => {
    const c = new Vector3();
    let n = 0;
    for (let i = 0; i < count; i++) {
        if (ROLE[i] !== part || Math.abs(P[i * 3] - x) > 0.03) continue;
        c.add(at(i));
        n++;
    }
    return n ? c.divideScalar(n).setX(x) : innerEnd(part, x < midX ? -1 : 1);
};
const armLAt = armRoot('tripo_part_19', housing.min.x);
const armRAt = armRoot('tripo_part_26', housing.max.x);
// a string: its end off the arm (the tip) and its end at the nock
const stringEnds = (part) => {
    let tip = null, nock = null;
    for (let i = 0; i < count; i++) {
        if (ROLE[i] !== part) continue;
        const p = at(i);
        const d = Math.abs(p.x - midX);
        if (!tip || d > Math.abs(tip.x - midX)) tip = p;
        if (!nock || d < Math.abs(nock.x - midX)) nock = p;
    }
    return { tip, nock };
};
const sL = stringEnds('tripo_part_24');
const sR = stringEnds('tripo_part_31');
const nockAt = sL.nock.clone().add(sR.nock).multiplyScalar(0.5);
const tipsMid = sL.tip.clone().add(sR.tip).multiplyScalar(0.5);
const boltBox = { min: new Vector3(Infinity, Infinity, Infinity), max: new Vector3(-Infinity, -Infinity, -Infinity) };
for (const n of BOLT) {
    boltBox.min.min(boxOf.get(n).min);
    boltBox.max.max(boxOf.get(n).max);
}
const boltAt = boltBox.min.clone().add(boltBox.max).multiplyScalar(0.5);

// 3. skeleton (rest rotations identity: a world-axis turn IS the local one)
const defs = [
    ['Root', null, new Vector3(cradleAt.x, 0, cradleAt.z)],
    ['Cradle', 'Root', cradleAt],
    ['ArmL', 'Cradle', armLAt],
    ['ArmR', 'Cradle', armRAt],
    ['Nock', 'Cradle', nockAt],
    ['Bolt', 'Cradle', boltAt],
];
const def = (b) => defs.find((d) => d[0] === b);
const joints = new Map();
const armature = doc.createNode('Armature');
for (const [name, par, p] of defs) {
    const pp = par ? def(par)[2] : new Vector3();
    const node = doc.createNode(name).setTranslation(p.clone().sub(pp).toArray());
    (par ? joints.get(par) : armature).addChild(node);
    joints.set(name, node);
}
const names = defs.map((d) => d[0]);
const J = names.reduce((m, n, i) => ((m[n] = i), m), {});

// 4. weights: rigid, but a string runs from its arm's tip (the arm) to the nock (Nock)
const joints4 = new Uint8Array(count * 4);
const weights4 = new Float32Array(count * 4);
const perBone = {};
for (let i = 0; i < count; i++) {
    const part = ROLE[i];
    const bone = boneOfPart(part);
    if (STRING_L.has(part) || STRING_R.has(part)) {
        const e = STRING_L.has(part) ? sL : sR;
        const along = e.nock.clone().sub(e.tip);
        const t = Math.min(1, Math.max(0, at(i).sub(e.tip).dot(along) / along.lengthSq()));
        joints4.set([J[bone], J.Nock, 0, 0], i * 4);
        weights4.set([1 - t, t, 0, 0], i * 4);
        perBone.string = (perBone.string ?? 0) + 1;
        continue;
    }
    joints4.set([J[bone], 0, 0, 0], i * 4);
    weights4.set([1, 0, 0, 0], i * 4);
    perBone[bone] = (perBone[bone] ?? 0) + 1;
}

// 5. one skinned mesh in place of the parts
const acc = (type, arr) => doc.createAccessor().setType(type).setArray(arr).setBuffer(buffer);
const prim = doc
    .createPrimitive()
    .setMaterial(material)
    .setAttribute('POSITION', acc('VEC3', new Float32Array(P)))
    .setAttribute('NORMAL', acc('VEC3', new Float32Array(N)))
    .setAttribute('TEXCOORD_0', acc('VEC2', new Float32Array(UV)))
    .setAttribute('JOINTS_0', acc('VEC4', joints4))
    .setAttribute('WEIGHTS_0', acc('VEC4', weights4))
    .setIndices(acc('SCALAR', count > 65535 ? new Uint32Array(IDX) : new Uint16Array(IDX)));
const skin = doc.createSkin('BallistaRig').setSkeleton(joints.get('Root'));
const ibm = new Float32Array(names.length * 16);
names.forEach((n, k) => {
    skin.addJoint(joints.get(n));
    ibm.set(new Matrix4().makeTranslation(...def(n)[2].clone().negate().toArray()).toArray(), k * 16);
});
skin.setInverseBindMatrices(acc('MAT4', ibm));
const meshNode = doc.createNode('Ballista').setMesh(doc.createMesh('Ballista').addPrimitive(prim)).setSkin(skin);
const scene = root.listScenes()[0];
for (const n of scene.listChildren()) n.dispose();
for (const m of root.listMeshes()) if (m !== meshNode.getMesh()) m.dispose();
scene.addChild(armature).addChild(meshNode);
// unused accessors of the old parts
for (const a of root.listAccessors()) if (a.listParents().length <= 1) a.dispose();

// 6. clips
const FPS = 30;
const X = new Vector3(1, 0, 0), Y = new Vector3(0, 1, 0), Z = new Vector3(0, 0, 1);
const rot = (axis, a) => new Quaternion().setFromAxisAngle(axis, a);
const smooth = (a, b, u) => {
    const x = Math.min(1, Math.max(0, (u - a) / (b - a)));
    return x * x * (3 - 2 * x);
};
const local = (name, world) => (def(name)[1] ? world.clone().sub(def(def(name)[1])[2]) : world).toArray();
// fully loaded the arms are bent back this far; the slip throws them forward by it
const ARM_SWING = 0.32;
// the nock's travel: back at the winch → forward on the line between the arm tips
const NOCK_FWD = new Vector3(0, tipsMid.y - nockAt.y, tipsMid.z - nockAt.z);
function clip(name, dur, frame) {
    const frames = Math.round(dur * FPS) + 1;
    const times = new Float32Array(frames).map((_, f) => (f / (frames - 1)) * dur);
    const tracks = new Map();
    for (let f = 0; f < frames; f++) {
        for (const [bone, v] of frame(times[f])) {
            if (!tracks.has(bone)) tracks.set(bone, { r: [], t: [], s: [] });
            const tr = tracks.get(bone);
            tr.r.push(...(v.r ?? new Quaternion()).toArray());
            tr.t.push(...(v.t ?? local(bone, def(bone)[2])));
            tr.s.push(...[v.s ?? 1, v.s ?? 1, v.s ?? 1]);
        }
    }
    const anim = doc.createAnimation(name);
    const input = acc('SCALAR', times);
    for (const [bone, tr] of tracks) {
        for (const [path, type, arr] of [['rotation', 'VEC4', tr.r], ['translation', 'VEC3', tr.t], ['scale', 'VEC3', tr.s]]) {
            const s = doc.createAnimationSampler().setInput(input).setOutput(acc(type, new Float32Array(arr))).setInterpolation(path === 'scale' ? 'STEP' : 'LINEAR');
            anim.addSampler(s).addChannel(doc.createAnimationChannel().setTargetNode(joints.get(bone)).setTargetPath(path).setSampler(s));
        }
    }
}
// drawn: 1 loaded (arms bent back, the nock at the winch), 0 slipped
const pose = (drawn, shiver = 0, bolt = 1, kick = 0) =>
    new Map([
        ['ArmL', { r: rot(Y, ARM_SWING * (1 - drawn) + shiver) }],
        ['ArmR', { r: rot(Y, -ARM_SWING * (1 - drawn) - shiver) }],
        ['Nock', { t: local('Nock', nockAt.clone().addScaledVector(NOCK_FWD, 1 - drawn)) }],
        ['Bolt', { s: bolt }],
        ['Cradle', { r: rot(X, -kick) }],
    ]);
clip('idle', 1, () => pose(1));
clip('walk', 1, () => pose(1));
const FIRE = 1.6;
const HIT = 0.1;
clip('fire', FIRE, (t) => {
    // the slip: forward in 0.06 s
    const slipped = smooth(HIT, HIT + 0.06, t);
    // winched back from 0.45 to 1.4 s
    const wound = smooth(0.45, 1.4, t);
    const drawn = 1 - slipped + wound * slipped;
    // the arms shiver as the string strikes the stops, dying away
    const after = Math.max(0, t - HIT - 0.06);
    const shiver = t > HIT + 0.06 ? 0.06 * Math.exp(-after * 9) * Math.sin(after * 55) : 0;
    // the whole cradle jumps a touch, nose up
    const kick = 0.05 * Math.exp(-after * 7) * Math.sin(Math.min(Math.PI, after * 14));
    // the bolt is gone with the slip; the next is laid in once the string is back
    const bolt = t < HIT || t >= 1.42 ? 1 : 0;
    return pose(drawn, shiver, bolt, t > HIT ? kick : 0);
});

// broken: the string snaps (the arms whip forward, the bolt is gone), the left arm breaks off at
// its housing and swings down, the cradle comes off its pivot — the tail down on the ground, the
// nose up, rolled onto its side — with a small bounce, and the trestle sags crooked under it
const DEATH = 1.4;
clip('death', DEATH, (t) => {
    const snap = smooth(0, 0.08, t);
    const after = Math.max(0, t - 0.08);
    const shiver = 0.08 * Math.exp(-after * 8) * Math.sin(after * 50);
    // a fall: slow, then fast, a short bounce where it lands (0.75 s)
    const fall = (a, b) => {
        const u = Math.min(1, Math.max(0, (t - a) / (b - a)));
        return u * u;
    };
    const land = fall(0.25, 0.75);
    const bounce = t > 0.75 ? 0.12 * Math.exp(-(t - 0.75) * 9) * Math.sin((t - 0.75) * 22) : 0;
    const drop = land - bounce;
    // the left arm breaks a moment after the snap and hangs down, swinging out
    const armDown = fall(0.12, 0.55);
    const armSwing = t > 0.55 ? 0.15 * Math.exp(-(t - 0.55) * 6) * Math.sin((t - 0.55) * 16) : 0;
    const cradleR = rot(X, -0.22 * drop).multiply(rot(Z, -0.35 * drop));
    return new Map([
        ['Root', { r: rot(Z, 0.07 * land).multiply(rot(X, -0.04 * land)) }],
        ['Cradle', { r: cradleR, t: local('Cradle', cradleAt.clone().add(new Vector3(0.05 * drop, -0.03 * drop, 0))) }],
        ['ArmL', { r: rot(Y, ARM_SWING * snap + shiver).premultiply(rot(Z, 1.15 * armDown + armSwing)) }],
        ['ArmR', { r: rot(Y, -ARM_SWING * snap - shiver) }],
        ['Nock', { t: local('Nock', nockAt.clone().addScaledVector(NOCK_FWD, snap)) }],
        ['Bolt', { s: t < 0.05 ? 1 : 0 }],
    ]);
});

await io.write(outFile, doc);
const f3 = (p) => p.toArray().map((x) => x.toFixed(3)).join(' ');
console.log(`rig: ${count} verts, ${IDX.length / 3} tris; cradle (${f3(cradleAt)}) armL (${f3(armLAt)}) armR (${f3(armRAt)}) nock (${f3(nockAt)}) → tips (${f3(tipsMid)})`);
console.log('  verts per bone', perBone);
