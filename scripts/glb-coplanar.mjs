// Find (and drop) triangles that lie flat on another triangle — two layers in one place,
// which z-fight (the walls flicker as the camera moves). Typical after closing holes:
// a cap laid over an opening that already had a pane behind it, or a flat sheet's own
// rim capped on top of the sheet.
//   node scripts/glb-coplanar.mjs ref.glb in.glb            # report: in's triangles lying on ref's
//   node scripts/glb-coplanar.mjs ref.glb in.glb out.glb    # write in without them
//   NUDGE=0.004 node scripts/glb-coplanar.mjs in.glb in.glb out.glb
//       # nothing dropped: of two layers the smaller triangle (the detail: a door, a pane)
//       # is lifted off the other along its own normal, NUDGE × the model's height — no holes
// ref = in checks a model against itself (a triangle never counts against its own copy) and
// drops one of each two layers, the later one first.
// Only triangles of `in` missing from `ref` are dropped (the caps a fill added), unless ref = in.
import { load } from './glb-sample.mjs';

const [refFile, inFile, outFile] = process.argv.slice(2);
const same = refFile === inFile;
const tris = (prim) => {
    const P = prim.getAttribute('POSITION').getArray();
    const I = prim.getIndices()?.getArray() ?? Uint32Array.from({ length: P.length / 3 }, (_, i) => i);
    const out = [];
    for (let t = 0; t < I.length; t += 3) out.push([0, 1, 2].map((k) => [P[I[t + k] * 3], P[I[t + k] * 3 + 1], P[I[t + k] * 3 + 2]]));
    return { P, I, out };
};
const sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const key = (t) => t.map((v) => v.map((c) => Math.round(c * 1e5)).join(',')).sort().join('|');

const ref = tris((await load(refFile)).doc.getRoot().listMeshes()[0].listPrimitives()[0]).out;
const { io, doc } = await load(inFile);
const prim = doc.getRoot().listMeshes()[0].listPrimitives()[0];
const { I, out } = tris(prim);
let mn = [1e9, 1e9, 1e9], mx = [-1e9, -1e9, -1e9];
for (const t of ref) for (const v of t) for (let k = 0; k < 3; k++) { mn[k] = Math.min(mn[k], v[k]); mx[k] = Math.max(mx[k], v[k]); }
const diag = Math.hypot(mx[0] - mn[0], mx[1] - mn[1], mx[2] - mn[2]);
const EPS = diag * 0.002; // closer than this to a plane = on it
// grid of ref triangles by their bounding boxes
const G = diag / 40, cell = (c) => Math.floor(c / G), grid = new Map();
ref.forEach((t, i) => {
    const lo = [0, 1, 2].map((k) => cell(Math.min(t[0][k], t[1][k], t[2][k]) - EPS));
    const hi = [0, 1, 2].map((k) => cell(Math.max(t[0][k], t[1][k], t[2][k]) + EPS));
    for (let x = lo[0]; x <= hi[0]; x++) for (let y = lo[1]; y <= hi[1]; y++) for (let z = lo[2]; z <= hi[2]; z++) {
        const k = `${x},${y},${z}`;
        (grid.get(k) ?? grid.set(k, []).get(k)).push(i);
    }
});
const refKeys = new Set(ref.map(key));
/** does point p lie on triangle t (within EPS of its plane, inside its edges)? */
const onTri = (p, t) => {
    const n = cross(sub(t[1], t[0]), sub(t[2], t[0]));
    const len = Math.hypot(...n);
    if (len < 1e-12) return false;
    if (Math.abs(dot(sub(p, t[0]), n)) / len > EPS) return false;
    for (let e = 0; e < 3; e++) if (dot(cross(sub(t[(e + 1) % 3], t[e]), sub(p, t[e])), n) < -1e-12) return false;
    return true;
};
const drop = new Set();
const NUDGE = Number(process.env.NUDGE ?? 0);
/** nudge mode: triangle → lifted, chosen per overlapping pair */
const lift = new Set();
const area = (t) => Math.hypot(...cross(sub(t[1], t[0]), sub(t[2], t[0])));
// from the last triangle back: a fill's caps (appended) go before the model's own faces,
// and of two layers only one goes (a triangle already dropped hides nothing)
[...out.keys()].reverse().forEach((i) => {
    const t = out[i];
    const k = key(t);
    if (!same && refKeys.has(k)) return; // one of ref's own
    // its middle and points toward each corner: most of it has to lie on ref's surface
    const c = [0, 1, 2].map((a) => (t[0][a] + t[1][a] + t[2][a]) / 3);
    const pts = [c, ...t.map((v) => [0, 1, 2].map((a) => c[a] * 0.4 + v[a] * 0.6))];
    const nT = cross(sub(t[1], t[0]), sub(t[2], t[0]));
    const nl = Math.hypot(...nT);
    if (nl < 1e-12) return;
    const near = grid.get(`${cell(c[0])},${cell(c[1])},${cell(c[2])}`) ?? [];
    let on = 0;
    let partner = -1;
    for (const p of pts) {
        if (near.some((j) => {
            const r = ref[j];
            if (same && (j === i || drop.has(j))) return false;
            if (same && key(r) === k) return false;
            // parallel planes only (either facing)
            const nr = cross(sub(r[1], r[0]), sub(r[2], r[0]));
            const rl = Math.hypot(...nr);
            const hit = rl > 1e-12 && Math.abs(dot(nr, nT)) / (rl * nl) > 0.98 && onTri(p, r);
            if (hit) partner = j;
            return hit;
        })) on++;
    }
    if (NUDGE > 0) {
        // any overlap flickers: lift the smaller of the two, once per pair
        if (on >= 1 && same && !lift.has(i) && !lift.has(partner)) lift.add(area(t) <= area(ref[partner]) ? i : partner);
        return;
    }
    if (on >= 3) drop.add(i);
});
console.log(`${inFile}: ${out.length} tris, ${drop.size} lie on ${same ? 'another' : refFile + "'s"} surface`);
// where they are: grouped into patches of touching triangles (by shared corners)
{
    const vk = (v) => v.map((c) => Math.round(c * 1e4)).join(',');
    const parent = new Map();
    const find = (a) => { while (parent.get(a) !== a) a = parent.get(a); return a; };
    const owner = new Map();
    for (const i of drop) {
        parent.set(i, i);
        for (const v of out[i]) {
            const k = vk(v);
            const o = owner.get(k);
            if (o === undefined) owner.set(k, i);
            else parent.set(find(i), find(o));
        }
    }
    const patches = new Map();
    for (const i of drop) (patches.get(find(i)) ?? patches.set(find(i), []).get(find(i))).push(i);
    const list = [...patches.values()].sort((a, b) => b.length - a.length);
    for (const p of list.slice(0, Number(process.env.SHOW ?? 30))) {
        const lo = [1e9, 1e9, 1e9], hi = [-1e9, -1e9, -1e9];
        for (const i of p) for (const v of out[i]) for (let k = 0; k < 3; k++) { lo[k] = Math.min(lo[k], v[k]); hi[k] = Math.max(hi[k], v[k]); }
        const n = cross(sub(out[p[0]][1], out[p[0]][0]), sub(out[p[0]][2], out[p[0]][0]));
        const nl = Math.hypot(...n) || 1;
        console.log(`  ${String(p.length).padStart(4)} tris  x ${lo[0].toFixed(2)}…${hi[0].toFixed(2)}  y ${lo[1].toFixed(2)}…${hi[1].toFixed(2)}  z ${lo[2].toFixed(2)}…${hi[2].toFixed(2)}  facing (${n.map((c) => (c / nl).toFixed(1)).join(', ')})`);
    }
}
if (NUDGE > 0) {
    const H = mx[1] - mn[1];
    console.log(`lifting ${lift.size} triangles by ${(NUDGE * H).toFixed(4)} off the layer under them`);
    if (outFile) {
        // each lifted triangle gets corners of its own (copies of every attribute), moved along its normal
        const attrs = prim.listSemantics().map((sem) => [sem, prim.getAttribute(sem)]);
        const arrays = new Map(attrs.map(([sem, a]) => [sem, Array.from(a.getArray())]));
        const sizes = new Map(attrs.map(([sem, a]) => [sem, a.getElementSize()]));
        let count = prim.getAttribute('POSITION').getCount();
        const idx = Array.from(I);
        for (const i of lift) {
            const t = out[i];
            const n = cross(sub(t[1], t[0]), sub(t[2], t[0]));
            const l = Math.hypot(...n);
            for (let k = 0; k < 3; k++) {
                const src = idx[i * 3 + k];
                for (const [sem] of attrs) {
                    const a = arrays.get(sem), sz = sizes.get(sem);
                    for (let c = 0; c < sz; c++) a.push(a[src * sz + c]);
                }
                const pa = arrays.get('POSITION');
                for (let c = 0; c < 3; c++) pa[count * 3 + c] += (n[c] / l) * NUDGE * H;
                idx[i * 3 + k] = count++;
            }
        }
        for (const [sem, a] of attrs) a.setArray(new (a.getArray().constructor)(arrays.get(sem)));
        prim.getIndices().setArray(new Uint32Array(idx));
        await io.write(outFile, doc);
        console.log(`wrote ${outFile}`);
    }
    process.exit(0);
}
if (outFile) {
    const keep = [];
    for (let t = 0; t < I.length / 3; t++) if (!drop.has(t)) keep.push(I[t * 3], I[t * 3 + 1], I[t * 3 + 2]);
    const acc = prim.getIndices();
    acc.setArray(new Uint32Array(keep));
    await io.write(outFile, doc);
    console.log(`wrote ${outFile}: ${keep.length / 3} tris`);
}
