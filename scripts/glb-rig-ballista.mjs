// Rig + animate the ballista from its segmented model (Tripo parts: misc/model-viewer/raw/
// ballista-fantasy-segments.glb): every part rides one rigid bone, all merge into one skinned
// mesh (one primitive, the instanced-skin path draws it), and the clips are written here.
// Bones: Root (the trestle), Cradle (all above it — the sim pitches it at its target, ModelSpec
// turret), ArmL / ArmR (the bow arms, swung at their inner ends), NockL / NockR (each string's end at
// the nock: they run from the arm tips to it), StrMidL / StrMidR (each string's middle: it follows the
// line from tip to nock, and twangs off it after a shot), Bolt (shown while loaded).
//   idle / walk — loaded and drawn, still
//   death — the strings snap, then it falls apart: the arms break off and drop beside it, the
//           cradle crashes down onto its side, the legs (LegL / LegR) and the post (Root) fall flat
//           — each piece the flattest way it can lie, measured, on the ground
//   fire  — the string slips at HIT: the nock snaps forward, the arms whip forward and shiver, the
//           strings twang (flick past their line and quiver, dying away), the bolt is gone (the
//           projectile flies); then the nock is winched back, the arms bend with it, and a new bolt
//           lies in the groove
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
// two little blocks floating beside the rail's tail (Tripo leftovers): left out
const DROP = PART([54, 55]);

// 1. every part's triangles in model space
const P = [], N = [], UV = [], IDX = [], ROLE = [];
let material = null;
const boxOf = new Map();
for (const node of root.listNodes()) {
    const mesh = node.getMesh();
    if (!mesh) continue;
    const name = node.getName();
    if (DROP.has(name)) continue;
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
// the trestle in three, so it can fall apart when the ballista is destroyed: its post (Root) and
// its two legs (LegL / LegR) — each little part with the big one it sits on
const LEG_L = PART([18, 37]);
const LEG_R = PART([17, 38]);
const baseBone = (name) => (LEG_L.has(name) ? 'LegL' : LEG_R.has(name) ? 'LegR' : 'Root');
const boneOfPart = (name) =>
    BOLT.has(name) ? 'Bolt' : ARM_L.has(name) || STRING_L.has(name) ? 'ArmL' : ARM_R.has(name) || STRING_R.has(name) ? 'ArmR' : isBase(name) ? baseBone(name) : 'Cradle';

// 2. pivots
let baseTop = -Infinity;
const postC = new Vector3();
let postN = 0;
for (const [name, b] of boxOf) {
    if (!isBase(name)) continue;
    baseTop = Math.max(baseTop, b.max.y);
}
for (const [name, b] of boxOf) {
    if (!isBase(name) || b.max.y < baseTop - 0.04) continue;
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

// a leg's joint: the middle of its foot (its box's bottom)
function legFoot(parts) {
    const min = new Vector3(Infinity, Infinity, Infinity), max = new Vector3(-Infinity, -Infinity, -Infinity);
    for (const n of parts) {
        min.min(boxOf.get(n).min);
        max.max(boxOf.get(n).max);
    }
    return new Vector3((min.x + max.x) / 2, min.y, (min.z + max.z) / 2);
}

// 3. skeleton (rest rotations identity: a world-axis turn IS the local one)
const defs = [
    ['Root', null, new Vector3(cradleAt.x, 0, cradleAt.z)],
    ['Cradle', 'Root', cradleAt],
    ['ArmL', 'Cradle', armLAt],
    ['ArmR', 'Cradle', armRAt],
    ['LegL', 'Root', legFoot(LEG_L)],
    ['LegR', 'Root', legFoot(LEG_R)],
    ['NockL', 'Cradle', nockAt],
    ['NockR', 'Cradle', nockAt],
    ['Bolt', 'Cradle', boltAt],
    ['StrMidL', 'Cradle', sL.tip.clone().add(sL.nock).multiplyScalar(0.5)],
    ['StrMidR', 'Cradle', sR.tip.clone().add(sR.nock).multiplyScalar(0.5)],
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

// 4. weights: rigid, but a string runs from its arm's tip (the arm) to the nock (Nock), its middle
// on its own bone (StrMid: most at the middle, none at the ends) so it can twang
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
        const m = Math.sin(Math.PI * t);
        const left = STRING_L.has(part);
        joints4.set([J[bone], J[left ? 'NockL' : 'NockR'], J[left ? 'StrMidL' : 'StrMidR'], 0], i * 4);
        weights4.set([(1 - t) * (1 - m), t * (1 - m), m, 0], i * 4);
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
// the slip throws the arms forward by this from the model's pose; fully loaded they are bent back
// further than the model has them (ARM_DRAW): the string is drawn to the bolt's end, not the
// model's half way
const ARM_SWING = 0.32;
const ARM_DRAW = 0.3;
// the nock's travel: drawn back at the bolt's end (the model has it half way along the bolt) →
// forward on the line between the arm tips
// (on the bolt's tail: the middle of its rearmost vertices — the stock slopes, so not the nock's height)
const boltTail = (() => {
    const c = new Vector3();
    let n = 0;
    for (let i = 0; i < count; i++) {
        if (!BOLT.has(ROLE[i]) || P[i * 3 + 2] > boltBox.min.z + 0.04) continue;
        c.add(at(i));
        n++;
    }
    return c.divideScalar(n);
})();
const NOCK_DRAWN = new Vector3(boltTail.x, boltTail.y, boltTail.z + 0.02);
const NOCK_SLIPPED = new Vector3(nockAt.x, tipsMid.y, tipsMid.z);
const nockLocal = (drawn) => local('NockL', NOCK_SLIPPED.clone().lerp(NOCK_DRAWN, drawn));
// a string's middle: halfway along its line from the arm's tip (the arm turned) to the nock, and
// `twang` (× its length) off it — forward / back, the way it was let go
const restLocal = (name) => new Vector3(...local(name, def(name)[2]));
function strMid(e, armBone, armR, nockT, twang) {
    const pivot = def(armBone)[2];
    const tip = e.tip.clone().sub(pivot).applyQuaternion(armR ?? new Quaternion()).add(pivot);
    const nock = e.nock.clone().add(new Vector3(...nockT).sub(restLocal('NockL')));
    const mid = tip.add(nock).multiplyScalar(0.5);
    mid.z += twang * e.tip.distanceTo(e.nock);
    return mid;
}
function withStrings(pose, twang) {
    // (the death clip sets the strings itself: they snap)
    if (pose.has('StrMidL')) return pose;
    const nockT = pose.get('NockL')?.t ?? restLocal('NockL').toArray();
    pose.set('StrMidL', { t: local('StrMidL', strMid(sL, 'ArmL', pose.get('ArmL')?.r, nockT, twang)) });
    pose.set('StrMidR', { t: local('StrMidR', strMid(sR, 'ArmR', pose.get('ArmR')?.r, nockT, twang)) });
    return pose;
}
// a twang: kicked forward past the line and quivering back and forth, dying away (× string length)
const TWANG = 0.22;
const twangAt = (after) => (after <= 0 ? 0 : TWANG * Math.exp(-after * 6) * Math.sin(after * 42));
function clip(name, dur, frame) {
    const frames = Math.round(dur * FPS) + 1;
    const times = new Float32Array(frames).map((_, f) => (f / (frames - 1)) * dur);
    const tracks = new Map();
    for (let f = 0; f < frames; f++) {
        const fr = frame(times[f]);
        withStrings(fr, fr.get('twang') ?? 0);
        fr.delete('twang');
        for (const [bone, v] of fr) {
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
        ['ArmL', { r: rot(Y, ARM_SWING * (1 - drawn) - ARM_DRAW * drawn + shiver) }],
        ['ArmR', { r: rot(Y, -ARM_SWING * (1 - drawn) + ARM_DRAW * drawn - shiver) }],
        ['NockL', { t: nockLocal(drawn) }],
        ['NockR', { t: nockLocal(drawn) }],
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
    return pose(drawn, shiver, bolt, t > HIT ? kick : 0).set('twang', twangAt(t - HIT - 0.03));
});

// destroyed: the strings snap (the arms whip forward, the bolt is gone), then it falls apart — the
// arms break off and drop beside it, the cradle crashes down onto its side, the two legs fall out
// to the sides and the post over backwards; every piece comes to rest ON the ground (each one's
// lowest vertex at 0, measured), with a little bounce
const DEATH = 1.4;
// each piece's world pose (its turn about its own joint, then shifted), made local to its parent
const boneVerts = new Map();
for (let i = 0; i < count; i++) {
    const b = boneOfPart(ROLE[i]);
    if (STRING_L.has(ROLE[i]) || STRING_R.has(ROLE[i])) continue;
    if (!boneVerts.has(b)) boneVerts.set(b, []);
    boneVerts.get(b).push(i);
}
// lift `d` so the bone's lowest vertex, turned by q, is on the ground
function grounded(bone, q, d) {
    const p = def(bone)[2];
    let low = Infinity;
    for (const i of boneVerts.get(bone) ?? []) low = Math.min(low, at(i).sub(p).applyQuaternion(q).add(p).add(d).y);
    return d.clone().setY(d.y - low + 0.004);
}
function toLocal(world) {
    const out = new Map();
    for (const [bone, w] of world) {
        if (bone === 'twang') continue;
        const par = def(bone)[1];
        const pw = par ? world.get(par) ?? { q: new Quaternion(), d: new Vector3() } : { q: new Quaternion(), d: new Vector3() };
        const pp = par ? def(par)[2] : new Vector3();
        const inv = pw.q.clone().invert();
        const r = inv.clone().multiply(w.q);
        const t = def(bone)[2].clone().add(w.d).sub(pp).sub(pw.d).applyQuaternion(inv);
        out.set(bone, { r, t: t.toArray(), ...(w.s !== undefined ? { s: w.s } : {}) });
    }
    return out;
}
// where each piece ends: turned (world), set down on the ground, pushed out a little
// how far a piece, turned by q, still stands up (its vertices' height span)
function heightOf(bone, q) {
    const p = def(bone)[2];
    let lo = Infinity, hi = -Infinity;
    for (const i of boneVerts.get(bone) ?? []) {
        const y = at(i).sub(p).applyQuaternion(q).y;
        lo = Math.min(lo, y);
        hi = Math.max(hi, y);
    }
    return hi - lo;
}
// a piece's flattest way to lie: the turn (about X, then Z, at most a quarter each way, tipping the
// way `lean` says first) that leaves it lowest — measured on its own vertices
function flattest(bone, lean) {
    let best = null;
    for (let ax = -1.6; ax <= 1.6; ax += 0.1) {
        for (let az = -1.6; az <= 1.6; az += 0.1) {
            const q = rot(Y, lean.yaw ?? 0).multiply(rot(X, ax)).multiply(rot(Z, az));
            // ties go to the way it was meant to fall, and to the smaller turn
            const score = heightOf(bone, q) + 0.01 * (Math.abs(ax - (lean.x ?? 0)) + Math.abs(az - (lean.z ?? 0)));
            if (!best || score < best.score) best = { q, score };
        }
    }
    return best.q;
}
const deathEnd = (() => {
    const end = (bone, q, push) => ({ q, d: grounded(bone, q, push) });
    return {
        Root: end('Root', flattest('Root', { z: 0.3 }), new Vector3(0, 0, -0.04)),
        LegL: end('LegL', flattest('LegL', { x: 1.2, z: 0.6 }), new Vector3(-0.08, 0, 0)),
        LegR: end('LegR', flattest('LegR', { x: -1.2, z: -0.6 }), new Vector3(0.08, 0, 0)),
        Cradle: end('Cradle', flattest('Cradle', { yaw: 0.35, z: 1.45 }), new Vector3(-0.08, 0, -0.1)),
        ArmL: end('ArmL', rot(Y, 0.9).multiply(rot(X, 1.4)), new Vector3(-0.2, 0, 0.12)),
        ArmR: end('ArmR', rot(Y, -0.7).multiply(rot(X, -1.5)), new Vector3(0.22, 0, 0.05)),
    };
})();
clip('death', DEATH, (t) => {
    // a piece falling from `a` to `b` (gravity: slow, then fast), with a little bounce where it lands
    const fall = (a, b) => {
        const u = Math.min(1, Math.max(0, (t - a) / (b - a)));
        return u * u;
    };
    const bounce = (b) => (t > b ? 0.025 * Math.exp(-(t - b) * 10) * Math.abs(Math.sin((t - b) * 18)) : 0);
    const piece = (bone, a, b, from = new Quaternion()) => {
        const u = fall(a, b);
        const e = deathEnd[bone];
        return { q: from.clone().slerp(e.q, u), d: e.d.clone().multiplyScalar(u).add(new Vector3(0, bounce(b), 0)) };
    };
    // the arms: drawn → whipped forward by the slip (0.06 s) → broken off, falling
    const snap = smooth(0, 0.06, t);
    const armFrom = (sign) => rot(Y, sign * (ARM_SWING * snap - ARM_DRAW * (1 - snap)));
    const world = new Map([
        ['Root', piece('Root', 0.3, 0.85)],
        ['LegL', piece('LegL', 0.25, 0.8)],
        ['LegR', piece('LegR', 0.28, 0.82)],
        ['Cradle', piece('Cradle', 0.12, 0.62)],
        ['ArmL', piece('ArmL', 0.1, 0.55, armFrom(1))],
        ['ArmR', piece('ArmR', 0.14, 0.6, armFrom(-1))],
        ['Bolt', { q: new Quaternion(), d: new Vector3(), s: t < 0.05 ? 1 : 0 }],
    ]);
    // the strings: snapped at once — what is left of each curls onto its arm's tip
    for (const [side, e, arm] of [['L', sL, 'ArmL'], ['R', sR, 'ArmR']]) {
        const aw = world.get(arm);
        const pivot = def(arm)[2];
        const tip = e.tip.clone().sub(pivot).applyQuaternion(aw.q).add(pivot).add(aw.d);
        const nockAtTip = (bone) => ({ q: new Quaternion(), d: tip.clone().sub(def(bone)[2]), s: t < 0.03 ? 1 : 0 });
        const drawnNock = { q: new Quaternion(), d: NOCK_DRAWN.clone().sub(nockAt), s: 1 };
        world.set(`Nock${side}`, t < 0.03 ? drawnNock : nockAtTip(`Nock${side}`));
        world.set(`StrMid${side}`, t < 0.03 ? { q: new Quaternion(), d: strMid(e, arm, aw.q, local('NockL', NOCK_DRAWN), 0).sub(def(`StrMid${side}`)[2]) } : nockAtTip(`StrMid${side}`));
    }
    return toLocal(world);
});

await io.write(outFile, doc);
const f3 = (p) => p.toArray().map((x) => x.toFixed(3)).join(' ');
console.log(`rig: ${count} verts, ${IDX.length / 3} tris; cradle (${f3(cradleAt)}) armL (${f3(armLAt)}) armR (${f3(armRAt)}) nock (${f3(nockAt)}) → tips (${f3(tipsMid)})`);
console.log('  verts per bone', perBone);
console.log(`  drawn nock (${f3(NOCK_DRAWN)}), the model's (${f3(nockAt)})`);
