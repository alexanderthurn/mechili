// The hammerer's rig fixes and its spin attack (Tripo dwarf, Mixamo skeleton; hammer welded
// to mixamorig:RightHand by glb-attach). Two steps, run around glb-prep-clips:
//
//   node scripts/glb-hammerer.mjs weights in.glb out.glb
//     Tripo hung most of the beard on the RIGHT SHOULDER (and some on the left), so it
//     stretched whenever an arm moved. The front of the chin/chest region is re-weighted to
//     Spine2 → Neck → Head by height (no shoulder or arm weight left there).
//
//   node scripts/glb-hammerer.mjs clips in.glb out.glb
//     (after glb-prep-clips made walk / idle) — spreads both upper arms away from the body in
//     every clip (the thick arms sank into the torso), then builds "fire": a hammer spin —
//     wind-up, a full turn with both arms out and the hammer straight out of the right fist,
//     back to the idle stance. The blow lands at SPIN_HIT_AT (clip seconds).
import { load, pose, qmul, qrot } from './glb-sample.mjs';

const [mode, inFile, outFile] = process.argv.slice(2);
const { io, doc } = await load(inFile);
const root = doc.getRoot();
const buffer = root.listBuffers()[0];
const P = 'mixamorig:';
const node = (n) => {
    const x = root.listNodes().find((m) => m.getName() === P + n);
    if (!x) throw new Error('no joint ' + n);
    return x;
};
const qinv = (q) => [-q[0], -q[1], -q[2], q[3]];
const qaxis = (ax, ang) => {
    const l = Math.hypot(...ax);
    const s = Math.sin(ang / 2) / l;
    return [ax[0] * s, ax[1] * s, ax[2] * s, Math.cos(ang / 2)];
};
const qnorm = (q) => {
    const l = Math.hypot(...q);
    return q.map((v) => v / l);
};
const qslerp = (a, b, t) => {
    let d = a[0] * b[0] + a[1] * b[1] + a[2] * b[2] + a[3] * b[3];
    const s = d < 0 ? -1 : 1;
    d *= s;
    if (d > 0.9995) return qnorm(a.map((v, k) => v * (1 - t) + s * b[k] * t));
    const th = Math.acos(d);
    const wa = Math.sin((1 - t) * th) / Math.sin(th);
    const wb = (s * Math.sin(t * th)) / Math.sin(th);
    return a.map((v, k) => v * wa + b[k] * wb);
};
const smooth = (u) => {
    const c = Math.min(1, Math.max(0, u));
    return c * c * (3 - 2 * c);
};
/** a world-space turn `w` re-expressed in a frame whose world rotation is `frame` */
const inFrame = (frame, w) => qmul(qmul(qinv(frame), w), frame);

if (mode === 'weights') {
    const skin = root.listSkins()[0];
    const names = skin.listJoints().map((j) => j.getName().replace(P, ''));
    const idx = (n) => names.indexOf(n);
    const [SP2, NECK, HEAD] = [idx('Spine2'), idx('Neck'), idx('Head')];
    const strip = new Set(['LeftShoulder', 'RightShoulder', 'LeftArm', 'RightArm'].map(idx));
    const prim = root.listMeshes()[0].listPrimitives()[0];
    const pos = prim.getAttribute('POSITION').getArray();
    const J = prim.getAttribute('JOINTS_0').getArray();
    const W = prim.getAttribute('WEIGHTS_0').getArray();
    let changed = 0;
    for (let v = 0; v < pos.length / 3; v++) {
        const x = pos[v * 3];
        const y = pos[v * 3 + 1];
        const z = pos[v * 3 + 2];
        // the beard hangs in front of the chest, chin to mid-chest, about a fist wide
        if (y < 0.6 || y > 0.8 || z < 0.1) continue;
        const ax = Math.abs(x);
        if (ax > 0.1) continue;
        let shoulder = 0;
        for (let k = 0; k < 4; k++) if (strip.has(J[v * 4 + k])) shoulder += W[v * 4 + k];
        if (shoulder < 1e-4) continue;
        // full re-weight in the middle, fading out to the edges (x 0.075 → 0.10, y ends)
        const fade = (1 - smooth((ax - 0.075) / 0.025)) * smooth((y - 0.6) / 0.03);
        // what the beard should follow at this height: Spine2 low, Neck, Head at the chin
        const want = new Map();
        if (y >= 0.78) want.set(HEAD, 1);
        else if (y >= 0.7) {
            const u = (y - 0.7) / 0.08;
            want.set(NECK, 1 - u).set(HEAD, u);
        } else {
            const u = smooth((y - 0.62) / 0.08);
            want.set(SP2, 1 - u).set(NECK, u);
        }
        const acc = new Map();
        for (let k = 0; k < 4; k++) {
            const w = W[v * 4 + k];
            if (w <= 0) continue;
            const j = J[v * 4 + k];
            if (strip.has(j)) continue; // moved below
            acc.set(j, (acc.get(j) ?? 0) + w * (1 - fade));
        }
        for (let k = 0; k < 4; k++) {
            const w = W[v * 4 + k];
            if (w > 0 && strip.has(J[v * 4 + k])) acc.set(J[v * 4 + k], (acc.get(J[v * 4 + k]) ?? 0) + w * (1 - fade));
        }
        for (const [j, w] of want) acc.set(j, (acc.get(j) ?? 0) + w * fade);
        const top = [...acc.entries()].sort((a, b) => b[1] - a[1]).slice(0, 4);
        const sum = top.reduce((s, e) => s + e[1], 0);
        for (let k = 0; k < 4; k++) {
            J[v * 4 + k] = top[k]?.[0] ?? 0;
            W[v * 4 + k] = top[k] ? top[k][1] / sum : 0;
        }
        changed++;
    }
    prim.getAttribute('JOINTS_0').setArray(J);
    prim.getAttribute('WEIGHTS_0').setArray(W);
    console.log(`beard: ${changed} vertices re-weighted off the shoulders`);
} else if (mode === 'clips') {
    const anims = root.listAnimations();
    const byName = (n) => anims.find((a) => a.getName() === n);
    const idle = byName('idle');
    if (!idle) throw new Error('run glb-prep-clips first (no idle clip)');
    const bind = pose(doc, null, 0);
    const parentOf = new Map();
    for (const n of root.listNodes()) for (const c of n.listChildren()) parentOf.set(c, n);
    const worldRot = (p, n) => p.rot.get(n.getName());
    const hips = node('Hips');

    // ---- 1. spread the upper arms in every clip: a turn about the body's forward axis
    const SPREAD = (17 * Math.PI) / 180;
    const arms = [
        [node('LeftArm'), +1],
        [node('RightArm'), -1],
    ];
    for (const anim of anims) {
        for (const [arm, side] of arms) {
            let ch = anim.listChannels().find((c) => c.getTargetNode() === arm && c.getTargetPath() === 'rotation');
            if (!ch) {
                // a clip that left the arm at rest gets a track of its own
                const t = new Float32Array([0, Math.max(...anim.listSamplers().map((s) => s.getInput().getMax([])[0]))]);
                const r = arm.getRotation();
                const s = doc
                    .createAnimationSampler()
                    .setInput(doc.createAccessor().setType('SCALAR').setArray(t).setBuffer(buffer))
                    .setOutput(doc.createAccessor().setType('VEC4').setArray(new Float32Array([...r, ...r])).setBuffer(buffer))
                    .setInterpolation('LINEAR');
                anim.addSampler(s);
                ch = doc.createAnimationChannel().setTargetNode(arm).setTargetPath('rotation').setSampler(s);
                anim.addChannel(ch);
            }
            const s = ch.getSampler();
            const times = s.getInput().getArray();
            const out = s.getOutput().getArray().slice();
            for (let f = 0; f < times.length; f++) {
                const p = pose(doc, anim, times[f]);
                const parentW = worldRot(p, parentOf.get(arm));
                const fwd = qrot(worldRot(p, hips), qrot(qinv(worldRot(bind, hips)), [0, 0, 1]));
                const turn = inFrame(parentW, qaxis(fwd, side * SPREAD));
                out.set(qnorm(qmul(turn, Array.from(out.slice(f * 4, f * 4 + 4)))), f * 4);
            }
            s.setOutput(doc.createAccessor().setType('VEC4').setArray(out).setBuffer(buffer));
        }
    }
    console.log(`arms spread ${((SPREAD * 180) / Math.PI).toFixed(0)}° in ${anims.length} clips`);

    // ---- 2. the spin ("fire")
    const old = byName('fire');
    if (old) old.dispose();
    const FPS = 30;
    const DUR = 1.2;
    const frames = Math.round(DUR * FPS) + 1;
    const times = new Float32Array(frames).map((_, f) => (f / (frames - 1)) * DUR);
    // stance: the idle's first frame
    const idleLocal = new Map();
    for (const ch of idle.listChannels()) {
        if (ch.getTargetPath() !== 'rotation' && ch.getTargetPath() !== 'translation') continue;
        const o = ch.getSampler().getOutput().getArray();
        const n = ch.getTargetPath() === 'rotation' ? 4 : 3;
        idleLocal.set(ch.getTargetNode().getName() + '|' + ch.getTargetPath(), Array.from(o.slice(0, n)));
    }
    const restRot = (n) => idleLocal.get(n.getName() + '|rotation') ?? n.getRotation();
    const up = [0, 1, 0];
    const hipsParentW = worldRot(bind, parentOf.get(hips));
    // arms out: the bind (T) pose, lowered a little and swung a little forward
    const armOut = (arm, side) => {
        const parentW = worldRot(bind, parentOf.get(arm));
        const down = inFrame(parentW, qaxis([0, 0, 1], side * (-22 * Math.PI) / 180));
        const fwd = inFrame(parentW, qaxis([0, 1, 0], side * (-14 * Math.PI) / 180));
        return qnorm(qmul(fwd, qmul(down, arm.getRotation())));
    };
    // hammer straight out of the right fist: the handle (bind +Z) turned onto the arm (bind −X)
    const hand = node('RightHand');
    const handOut = qnorm(qmul(inFrame(worldRot(bind, hand), qaxis([0, 1, 0], -Math.PI / 2)), hand.getRotation()));
    // timing (fractions of the clip): wind-up, spin, settle
    const W0 = 0.22;
    const S1 = 0.72;
    const SPIN_HIT_AT = ((W0 + S1) / 2) * DUR;
    const WIND = (45 * Math.PI) / 180;
    const yawAt = (u) => {
        if (u < W0) return WIND * smooth(u / W0);
        if (u < S1) {
            const k = (u - W0) / (S1 - W0);
            // fast through the middle (the blow), easing in and out
            return WIND - (WIND + 2 * Math.PI) * smooth(k);
        }
        return -2 * Math.PI;
    };
    const armW = (u) => (u < W0 ? smooth(u / W0) : u < S1 ? 1 : 1 - smooth((u - S1) / (1 - S1)));
    const tracks = [];
    const track = (n, path, fn) => tracks.push({ n, path, fn });
    const hipsT = idleLocal.get(hips.getName() + '|translation') ?? hips.getTranslation();
    track(hips, 'rotation', (u) => qnorm(qmul(inFrame(hipsParentW, qaxis(up, yawAt(u))), restRot(hips))));
    // a little crouch in the wind-up, a hop through the spin (rig units: ~0.9 tall)
    track(hips, 'translation', (u) => {
        const crouch = -0.025 * Math.sin(Math.PI * Math.min(1, u / (W0 + 0.08)));
        const hop = u > W0 && u < S1 ? 0.03 * Math.sin((Math.PI * (u - W0)) / (S1 - W0)) : 0;
        const d = qrot(qinv(hipsParentW), [0, crouch + hop, 0]);
        return [hipsT[0] + d[0], hipsT[1] + d[1], hipsT[2] + d[2]];
    });
    // the chest leads the wind-up and lags into the spin
    for (const sp of ['Spine', 'Spine1', 'Spine2']) {
        const sn = node(sp);
        const parentW = worldRot(bind, parentOf.get(sn));
        track(sn, 'rotation', (u) => {
            const tw = u < W0 ? 0.12 * smooth(u / W0) : u < S1 ? 0.12 - 0.3 * Math.sin((Math.PI * (u - W0)) / (S1 - W0)) * 0.6 - 0.12 * smooth((u - W0) / (S1 - W0)) : 0;
            return qnorm(qmul(inFrame(parentW, qaxis(up, tw)), restRot(sn)));
        });
    }
    for (const [arm, side] of arms) {
        const out = armOut(arm, side);
        // idle arm, already spread (from the idle clip itself)
        const ch = idle.listChannels().find((c) => c.getTargetNode() === arm && c.getTargetPath() === 'rotation');
        const idleArm = Array.from(ch.getSampler().getOutput().getArray().slice(0, 4));
        track(arm, 'rotation', (u) => qslerp(idleArm, out, armW(u)));
        const fore = node(side > 0 ? 'LeftForeArm' : 'RightForeArm');
        track(fore, 'rotation', (u) => qslerp(restRot(fore), fore.getRotation(), armW(u)));
    }
    track(hand, 'rotation', (u) => qslerp(restRot(hand), handOut, armW(u)));
    const fire = doc.createAnimation('fire');
    const input = doc.createAccessor().setType('SCALAR').setArray(times).setBuffer(buffer);
    const animated = new Set(tracks.map((t) => t.n.getName() + '|' + t.path));
    // every other joint holds the idle stance
    for (const [key, v] of idleLocal) {
        if (animated.has(key)) continue;
        const [name, path] = key.split('|');
        const n = root.listNodes().find((m) => m.getName() === name);
        track(n, path, () => v);
    }
    for (const { n, path, fn } of tracks) {
        const w = path === 'rotation' ? 4 : 3;
        const out = new Float32Array(frames * w);
        let prev = null;
        for (let f = 0; f < frames; f++) {
            let v = fn(f / (frames - 1));
            // keep neighbouring keys on the same hemisphere (a full turn flips the sign)
            if (w === 4 && prev && v[0] * prev[0] + v[1] * prev[1] + v[2] * prev[2] + v[3] * prev[3] < 0) v = v.map((x) => -x);
            out.set(v, f * w);
            prev = v;
        }
        const s = doc
            .createAnimationSampler()
            .setInput(input)
            .setOutput(doc.createAccessor().setType(w === 4 ? 'VEC4' : 'VEC3').setArray(out).setBuffer(buffer))
            .setInterpolation('LINEAR');
        fire.addSampler(s).addChannel(doc.createAnimationChannel().setTargetNode(n).setTargetPath(path).setSampler(s));
    }
    console.log(`fire: spin ${DUR}s, ${frames} frames, ${tracks.length} tracks, blow at ${SPIN_HIT_AT.toFixed(2)}s`);
} else throw new Error('mode: weights | clips');
await io.write(outFile, doc);
console.log('wrote', outFile);
