import {
    AnimationMixer,
    Box3,
    Color,
    DirectionalLight,
    Group,
    HemisphereLight,
    MathUtils,
    Mesh,
    NoToneMapping,
    SRGBColorSpace,
    PMREMGenerator,
    PerspectiveCamera,
    Scene,
    Spherical,
    Vector3,
    WebGLRenderTarget,
    type Object3D,
    type Texture,
    type WebGLRenderer,
} from 'three';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
import { THEME } from '../theme';
import { buildUnitPreviewMesh, type UnitType } from '../game/units';
import { cloneUnitModel, modelPoseClip } from '../game/unitModels';
import { cloneAnimatedModel } from '../game/unitAnimated';

/** Final PNG edge length (shop tiles are ~80 CSS px; 256 covers 3× retina). */
const ICON_SIZE = 256;
/** Render larger, crop to the silhouette, then downscale (offscreen RTs have no MSAA blit). */
const BAKE_SIZE = ICON_SIZE * 3;
/**
 * The icons are transparent: the tile behind them is parchment (shop, unlock, building
 * panel), the round cards blend them onto theirs. A soft shadow under the feet grounds them.
 */
/**
 * Where the unit may stand in the tile, as fractions of its edge: below the title band (top
 * ~18 %), a little right of centre so the price tag (bottom left) hides less of it.
 */
const SAFE = { left: 0.05, right: 0.97, top: 0.2, bottom: 0.97, centerX: 0.62 };
type SafeArea = typeof SAFE;
const DEFAULT_SAFE = SAFE;
/** the loadout's roster: the figure alone, no name or price over it — centred, the whole tile */
export const ROSTER_SAFE: SafeArea = { left: 0.03, right: 0.97, top: 0.03, bottom: 0.97, centerX: 0.5 };
/**
 * The view: 3/4 from the front — the models face −Z, the enemy edge — turned 35° toward the
 * unit's right (its weapon hand), looking down a little; more for wide machines and spiders,
 * less for flyers (their wings).
 */
const VIEW_TURN = MathUtils.degToRad(35);
const TILT_FOOT = MathUtils.degToRad(15);
const TILT_WIDE = MathUtils.degToRad(28);
/** flyers from above and nearly head-on, so both spread wings read instead of a flat line */
const TILT_FLYER = MathUtils.degToRad(50); // their hover holds the wings level: 30° still read as a line
const VIEW_TURN_FLYER = MathUtils.degToRad(18);
/** wider than tall by this much: a machine / beast seen more from above */
const WIDE_RATIO = 1.2;

function disposePreview(root: Object3D): void {
    root.traverse((obj) => {
        if (obj instanceof Mesh) obj.geometry.dispose();
    });
}

/** frames of a flyer's loop tried for the widest wing spread */
const FLYER_SAMPLES = 8;

/**
 * The unit's idle (else walk) frame instead of the rig's T-pose — a flyer in the frame of its
 * loop where its wings stand widest, not mid-beat. stop() puts the bind pose back.
 */
function poseForIcon(mesh: Object3D, modelKey: string, flyer: boolean): (() => void) | null {
    // a flyer's hover first: its flight clip may bank or dive
    const clip = modelPoseClip(modelKey, 'idle') ?? modelPoseClip(modelKey, 'walk');
    if (!clip) return null;
    const mixer = new AnimationMixer(mesh);
    const action = mixer.clipAction(clip);
    action.play();
    action.paused = true;
    let best = 0;
    if (flyer && clip.duration > 0) {
        let spread = -1;
        const box = new Box3();
        const size = new Vector3();
        for (let i = 0; i < FLYER_SAMPLES; i++) {
            const t = (clip.duration * i) / FLYER_SAMPLES;
            action.time = t;
            mixer.update(0);
            mesh.updateMatrixWorld(true);
            box.setFromObject(mesh, true).getSize(size);
            // the span from wingtip to wingtip (across: x, the model faces −Z) — not their height,
            // which picks a wing flung up
            const s = size.x - size.y * 0.25;
            if (s > spread) {
                spread = s;
                best = t;
            }
        }
    }
    action.time = best;
    mixer.update(0);
    return () => {
        mixer.stopAllAction();
        mixer.uncacheRoot(mesh);
    };
}

/** The unit's rows/cols of opaque pixels in a GL readback (bottom-up rows), or null if empty. */
function silhouette(pixels: Uint8Array, size: number): { x0: number; y0: number; x1: number; y1: number } | null {
    let x0 = size,
        y0 = size,
        x1 = -1,
        y1 = -1;
    for (let gy = 0; gy < size; gy++) {
        const y = size - 1 - gy; // canvas row
        const row = gy * size * 4;
        for (let x = 0; x < size; x++) {
            if (pixels[row + x * 4 + 3]! < 10) continue;
            if (x < x0) x0 = x;
            if (x > x1) x1 = x;
            if (y < y0) y0 = y;
            if (y > y1) y1 = y;
        }
    }
    return x1 < 0 ? null : { x0, y0, x1: x1 + 1, y1: y1 + 1 };
}

/** Renders a single unit type's mesh into a PNG data URL (transparent, for a parchment tile). */
function renderUnitIcon(renderer: WebGLRenderer, type: UnitType, envMap: Texture, SAFE: SafeArea = DEFAULT_SAFE): string {
    const scene = new Scene();
    scene.background = null; // transparent, to find the silhouette; the plate goes in after
    scene.environment = envMap;
    scene.environmentIntensity = 0.6;
    scene.add(new HemisphereLight(THEME.hemiSky, THEME.hemiGround, THEME.hemiIntensity * 1.15));

    // the model the unit wears on the board — a type may borrow another's (modelId)
    const modelKey = type.modelId ?? type.id;
    const glb = cloneUnitModel(modelKey, 'player') ?? cloneAnimatedModel(modelKey, 'player');
    const lead = glb ?? buildUnitPreviewMesh(type, 'player');
    if (!glb) lead.scale.multiplyScalar(2);
    const mesh = new Group();
    mesh.add(lead);
    scene.add(mesh);
    const unposes: (() => void)[] = [];
    const leadPose = glb ? poseForIcon(lead, modelKey, !!type.flying) : null;
    if (leadPose) unposes.push(leadPose);
    // posed: measure the skinned vertices, not the bind-pose box (wings, raised weapons)
    const precise = !!leadPose;
    // a pack of two (the whelps) shows both — set back and to the side — so it reads apart from
    // its single big cousin
    if (glb && type.formation.cols * type.formation.rows === 2) {
        const second = cloneUnitModel(modelKey, 'player') ?? cloneAnimatedModel(modelKey, 'player');
        if (second) {
            mesh.updateMatrixWorld(true);
            const one = new Box3().setFromObject(lead, precise).getSize(new Vector3());
            // −X: the viewer's right, away from the price tag (bottom left)
            second.position.set(-one.x * 0.55, type.flying ? -one.y * 0.35 : 0, one.z * 0.7);
            mesh.add(second);
            const secondPose = poseForIcon(second, modelKey, !!type.flying);
            if (secondPose) unposes.push(secondPose);
        }
    }
    const unpose = unposes.length ? () => unposes.forEach((u) => u()) : null;

    mesh.updateMatrixWorld(true);
    const box = new Box3().setFromObject(mesh, precise);
    const center = box.getCenter(new Vector3());
    const size = box.getSize(new Vector3());
    mesh.position.sub(center);
    mesh.updateMatrixWorld(true);

    const wide = Math.max(size.x, size.z) > size.y * WIDE_RATIO;
    const tilt = type.flying ? TILT_FLYER : wide ? TILT_WIDE : TILT_FOOT;
    // the whole box in view — the crop to the silhouette sizes it afterwards
    const camera = new PerspectiveCamera(30, 1, 0.05, 500);
    const radius = Math.max(size.length() * 0.5, 0.01);
    const dist = (radius / Math.sin(MathUtils.degToRad(15))) * 1.15; // room for the pose leaving the bind box
    camera.position.setFromSpherical(new Spherical(dist, Math.PI / 2 - tilt, Math.PI - (type.flying ? VIEW_TURN_FLYER : VIEW_TURN)));
    camera.near = Math.max(dist / 100, 0.01);
    camera.far = dist * 4;
    camera.updateProjectionMatrix();
    camera.lookAt(0, 0, 0);
    camera.updateMatrixWorld(true);
    // lights that turn with the camera: key from the front, upper left; a soft fill from the
    // right; a rim from behind that lifts dark hulls off the plate
    const toWorld = (x: number, y: number, z: number) => new Vector3(x, y, z).applyMatrix4(camera.matrixWorld);
    const key = new DirectionalLight(THEME.sun, THEME.sunIntensity * 1.05);
    key.position.copy(toWorld(-dist * 0.6, dist * 0.8, 0));
    const fill = new DirectionalLight(THEME.hemiSky, 0.5);
    fill.position.copy(toWorld(dist * 0.8, dist * 0.1, 0));
    const rim = new DirectionalLight(0xffffff, 1.0);
    rim.position.copy(toWorld(dist * 0.3, dist * 0.6, -dist * 2));
    scene.add(key, fill, rim);

    const bake = new WebGLRenderTarget(BAKE_SIZE, BAKE_SIZE);
    // sRGB like the screen: a linear target reads back far too dark
    bake.texture.colorSpace = SRGBColorSpace;
    const oldTarget = renderer.getRenderTarget();
    const oldClear = renderer.getClearColor(new Color());
    const oldAlpha = renderer.getClearAlpha();
    const oldToneMapping = renderer.toneMapping;
    const oldExposure = renderer.toneMappingExposure;

    // Bake without the match ACES curve — shop tiles must look the same every
    // reconstruct (retry / resync), not inherit the live matcher's tone map.
    renderer.toneMapping = NoToneMapping;
    renderer.toneMappingExposure = 1;
    renderer.setClearColor(0x000000, 0);
    renderer.setRenderTarget(bake);
    renderer.render(scene, camera);

    const pixels = new Uint8Array(BAKE_SIZE * BAKE_SIZE * 4);
    renderer.readRenderTargetPixels(bake, 0, 0, BAKE_SIZE, BAKE_SIZE, pixels);

    renderer.setRenderTarget(oldTarget);
    renderer.setClearColor(oldClear, oldAlpha);
    renderer.toneMapping = oldToneMapping;
    renderer.toneMappingExposure = oldExposure;
    bake.dispose();
    unpose?.();
    disposePreview(mesh);

    // Flip Y (GL → canvas) into a hi-res canvas.
    const hi = document.createElement('canvas');
    hi.width = BAKE_SIZE;
    hi.height = BAKE_SIZE;
    const hiCtx = hi.getContext('2d')!;
    const imageData = hiCtx.createImageData(BAKE_SIZE, BAKE_SIZE);
    for (let y = 0; y < BAKE_SIZE; y++) {
        const src = (BAKE_SIZE - 1 - y) * BAKE_SIZE * 4;
        imageData.data.set(pixels.subarray(src, src + BAKE_SIZE * 4), y * BAKE_SIZE * 4);
    }
    hiCtx.putImageData(imageData, 0, 0);

    // the silhouette, scaled into the safe area: feet on its floor (flyers centred), a bit right
    const canvas = document.createElement('canvas');
    canvas.width = ICON_SIZE;
    canvas.height = ICON_SIZE;
    const ctx = canvas.getContext('2d')!;
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = 'high';
    const sil = silhouette(pixels, BAKE_SIZE);
    if (sil) {
        const sw = sil.x1 - sil.x0;
        const sh = sil.y1 - sil.y0;
        const areaW = (SAFE.right - SAFE.left) * ICON_SIZE;
        const areaH = (SAFE.bottom - SAFE.top) * ICON_SIZE;
        const scale = Math.min(areaW / sw, areaH / sh);
        const w = sw * scale;
        const h = sh * scale;
        const cx = Math.min(Math.max(SAFE.centerX * ICON_SIZE, SAFE.left * ICON_SIZE + w / 2), SAFE.right * ICON_SIZE - w / 2);
        const y = type.flying ? SAFE.top * ICON_SIZE + (areaH - h) / 2 : SAFE.bottom * ICON_SIZE - h;
        // a soft shadow on the parchment: under the feet, or below a flyer
        const shadowY = type.flying ? Math.min(SAFE.bottom * ICON_SIZE - 6, y + h + 10) : y + h - 3;
        const shadowW = Math.min(w * 0.42, ICON_SIZE * 0.36);
        ctx.save();
        ctx.translate(cx, shadowY);
        ctx.scale(1, 0.22);
        const shadow = ctx.createRadialGradient(0, 0, 0, 0, 0, shadowW);
        shadow.addColorStop(0, `rgba(60, 36, 14, ${type.flying ? 0.22 : 0.38})`);
        shadow.addColorStop(1, 'rgba(60, 36, 14, 0)');
        ctx.fillStyle = shadow;
        ctx.beginPath();
        ctx.arc(0, 0, shadowW, 0, Math.PI * 2);
        ctx.fill();
        ctx.restore();
        ctx.drawImage(hi, sil.x0, sil.y0, sw, sh, cx - w / 2, y, w, h);
    }
    return canvas.toDataURL('image/png');
}

/** One thumbnail per roster unit type (the match's — a level's units included), keyed by id. */
export function renderAllUnitIcons(renderer: WebGLRenderer, roster: readonly UnitType[]): Map<string, string> {
    // PBR environment: metallic models need something to reflect (mirrors game.ts).
    // Generated once and shared across all icon renders.
    const pmrem = new PMREMGenerator(renderer);
    const envMap = pmrem.fromScene(new RoomEnvironment(), 0.04).texture;
    pmrem.dispose();

    const icons = new Map<string, string>();
    for (const type of roster) icons.set(type.id, renderUnitIcon(renderer, type, envMap));

    envMap.dispose();
    return icons;
}

/**
 * Paints portraits one at a time on someone else's renderer (the loadout's stage) — the shared
 * environment made once; dispose() when done.
 */
export function createUnitIconPainter(renderer: WebGLRenderer, safe: SafeArea = SAFE): { paint(type: UnitType): string; dispose(): void } {
    const pmrem = new PMREMGenerator(renderer);
    const envMap = pmrem.fromScene(new RoomEnvironment(), 0.04).texture;
    pmrem.dispose();
    return {
        paint: (type) => renderUnitIcon(renderer, type, envMap, safe),
        dispose: () => envMap.dispose(),
    };
}
