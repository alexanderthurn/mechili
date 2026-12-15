import {
    AmbientLight,
    AnimationMixer,
    Box3,
    DirectionalLight,
    Group,
    HemisphereLight,
    LoopOnce,
    MathUtils,
    PerspectiveCamera,
    Scene,
    SkinnedMesh,
    Spherical,
    Vector3,
    WebGLRenderer,
    type AnimationAction,
    type Object3D,
} from 'three';
import {
    cloneUnitModel,
    getUnitInstanceAsset,
    getUnitVisualHeight,
    hasUnitModel,
    instancedSkinOf,
    wingFlapOf,
} from '../game/unitModels';
import type { InstancedSkinData, SkinRole } from '../game/instancedSkin';
import {
    attachDragonWingFlap,
    attachShowcaseWingFlap,
    createShowcaseWingedModel,
    updateCrowWingFlap,
} from '../game/crowWingFlap';
import {
    cloneAnimatedModel,
    hasAnimatedModel,
    lockAnimatedWalk,
    updateAnimatedUnits,
} from '../game/unitAnimated';
import {
    ensureSpellTemplate,
    type SpellAssetId,
} from '../game/spellAssets';
import { cloneSpellInstance } from '../game/spellMeshes';
import { THEME } from '../theme';

export interface ShowcaseViewer {
    show(unitId: string, meshScale?: number): void;
    showSpell(spellId: SpellAssetId): Promise<void>;
    dispose(): void;
    /** Short canvas click (not a drag). Loadout uses this for pick VO. */
    onClick: (() => void) | null;
}

const DEFAULT_POLAR = 1.3; // ~74.5°, a touch above eye level — matches the old fixed camera look
const MIN_POLAR = 0.47; // ~27°, stops short of a flipped top-down view
const MAX_POLAR = 2.67; // ~153°, stops short of a flipped bottom-up view
const DRAG_YAW_SPEED = 0.012; // radians per pixel
const DRAG_PITCH_SPEED = 0.012; // radians per pixel
const AUTO_ROTATE_SPEED = 0.008; // radians per frame
const AUTO_RESUME_MS = 2400;
const MIN_ZOOM = 0.55; // closer
const MAX_ZOOM = 2.5; // further
const ZOOM_SPEED = 0.0015;
const FIT_PADDING = 1.2; // headroom so the model doesn't touch the canvas edge
/** Showcase of a GPU-skinned unit: what each click plays next (missing clips are skipped). */
const SHOWCASE_CLICK_ORDER: readonly Exclude<SkinRole, 'idle'>[] = ['fire', 'walk', 'fly', 'death'];
const SHOWCASE_FADE = 0.2;
/** seconds the walk loop runs before settling back to idle */
const SHOWCASE_WALK_SECONDS = 2.4;
/** seconds a finished death pose holds before the unit is idle again */
const SHOWCASE_DEATH_HOLD = 1.2;
/** Spell previews sit this much closer than units → read ~2× larger. */
const SPELL_SHOWCASE_SIZE_MULT = 2;
/**
 * Shared showcase "stage" — frame as if looking at a mid-army unit (Archer).
 * Smaller meshScales (Black Brood vs Webweaver vs Black Spider) read smaller
 * in the canvas; anything bigger than the stage still pulls the camera out to fit.
 */
const STAGE_REF_MODEL = 'archer';
const STAGE_REF_MESH_SCALE = 2.2;

/** Prefer torso bones so orbit isn't pulled behind by clubs / wingspans. */
const BODY_LOOK_BONES = [
    'Spine01',
    'Spine02',
    'Waist',
    'Pelvis',
    'Hip',
    'Hips',
    'mixamorigHips',
] as const;
/** a torso bone further off the middle than this share of the model's length is not its middle */
const BODY_LOOK_MAX_OFF = 0.2;

/**
 * World-space look-at for unit framing. Skinned mechs → torso bone (ogre club
 * must not own the orbit). Static buildings / baked birds → AABB center —
 * already normalize-seated; do not localToWorld a world-sized Y (meshScale
 * would apply twice and float the camera off tents/towers).
 */
function unitBodyLookAt(root: Object3D, box: Box3, out: Vector3): void {
    torsoLookAt(root, box, out);
    // a four-legged body's hips are at its rump (the oliphant): orbit its middle instead
    const reach = Math.max(box.max.x - box.min.x, box.max.z - box.min.z) * BODY_LOOK_MAX_OFF;
    const dx = out.x - (box.min.x + box.max.x) / 2;
    const dz = out.z - (box.min.z + box.max.z) / 2;
    if (Math.hypot(dx, dz) > reach) box.getCenter(out);
}

function torsoLookAt(root: Object3D, box: Box3, out: Vector3): void {
    let skinned = false;
    root.traverse((o) => {
        if ((o as SkinnedMesh).isSkinnedMesh) skinned = true;
    });
    if (skinned) {
        const boxSizeY = Math.max(box.max.y - box.min.y, 0.35);
        for (const name of BODY_LOOK_BONES) {
            const bone = root.getObjectByName(name);
            if (!bone) continue;
            bone.getWorldPosition(out);
            if (name === 'Pelvis' || name === 'Hip' || name === 'Hips' || name === 'mixamorigHips') {
                out.y += boxSizeY * 0.1;
            }
            return;
        }
        let found: Object3D | undefined;
        root.traverse((o) => {
            if (found) return;
            const n = o.name.toLowerCase();
            if (n.includes('spine01') || n.includes('pelvis') || n === 'hip') found = o;
        });
        if (found) {
            found.getWorldPosition(out);
            return;
        }
    }
    box.getCenter(out);
}

/** Spell GLBs use different rest forwards than army units (−Z). */
function spellShowcaseYaw(id: SpellAssetId): number {
    // Dragon is baked to −Z forward (see spellAssets) — same flip as units.
    if (id === 'dragon') return Math.PI;
    if (id === 'hammer') return 0;
    return -Math.PI / 2;
}

/**
 * One persistent WebGL canvas — swap models with show() / showSpell().
 * Uses cloneUnitModel + theme lights (same look as in-game).
 * The camera orbits a static model (drag to rotate, wheel to zoom); distance
 * is derived from the model's real bounding sphere so oversized meshes still
 * fit the frame instead of overflowing it.
 */
export function createShowcaseViewer(canvas: HTMLCanvasElement): ShowcaseViewer {
    const scene = new Scene();
    const camera = new PerspectiveCamera(35, 1, 0.1, 200);
    const hemi = new HemisphereLight(THEME.hemiSky, THEME.hemiGround, THEME.hemiIntensity);
    const sun = new DirectionalLight(THEME.sun, THEME.sunIntensity);
    sun.position.set(40, 80, 30);
    scene.add(hemi, sun, new AmbientLight(0xffffff, 0.22));

    const renderer = new WebGLRenderer({ canvas, antialias: true, alpha: true });
    renderer.setClearColor(0x000000, 0);
    renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));

    const boxSize = new Vector3();
    const target = new Vector3();
    const box = new Box3();
    const offset = new Vector3();
    const spherical = new Spherical(1, DEFAULT_POLAR, 0);

    let current: Group | null = null;
    let disposed = false;
    let raf = 0;
    let baseDistance = 4;
    let zoom = 1;
    let autoRotate = true;
    let dragging = false;
    let lastX = 0;
    let lastY = 0;
    /** Cumulative pointer travel while dragging — distinguishes click from orbit. */
    let dragTravel = 0;
    let resumeTimer = 0;
    let wingFlapActive = false;
    let animActive = false;
    let clickHandler: (() => void) | null = null;
    /** rigged instanced-skin unit: a plain mixer on the clone, idle until clicked */
    let skinMixer: AnimationMixer | null = null;
    let skinActions: Partial<Record<SkinRole, AnimationAction>> = {};
    let skinPlaying: AnimationAction | null = null;
    let skinStep = 0;
    let skinReturnTimer = 0;
    let lastTickMs = performance.now();
    /** Ignores stale spell loads if the user clicked another pick mid-fetch. */
    let spellLoadGen = 0;
    let framingIsSpell = false;

    /** Frame against a fixed mid-army stage so meshScale differences stay visible. */
    function fitToModel(): void {
        if (!current) return;
        current.updateMatrixWorld(true);
        box.setFromObject(current);
        box.getSize(boxSize);
        const sphereRadius = boxSize.length() * 0.5 || 1;
        const stageHeight = getUnitVisualHeight(STAGE_REF_MODEL) * STAGE_REF_MESH_SCALE;
        const stageSphere = Math.max(stageHeight * 0.75, 0.5);
        // Under the stage → leave empty space (small units). Over it → sit closer
        // than a perfect fit so bosses like Black Spider feel massive (mild crop OK).
        const framingRadius =
            sphereRadius <= stageSphere ? stageSphere : sphereRadius * 0.68;
        const vFov = MathUtils.degToRad(camera.fov * 0.5);
        const hFov = Math.atan(Math.tan(vFov) * Math.max(camera.aspect, 0.0001));
        const limitingHalfFov = Math.min(vFov, hFov);
        const sizeMult = framingIsSpell ? SPELL_SHOWCASE_SIZE_MULT : 1;
        baseDistance =
            ((framingRadius / Math.sin(limitingHalfFov)) * FIT_PADDING) / sizeMult;
        if (framingIsSpell) {
            box.getCenter(target);
            target.y += boxSize.y * 0.08;
        } else {
            unitBodyLookAt(current, box, target);
        }
    }

    function updateCamera(): void {
        spherical.radius = Math.max(baseDistance * zoom, 0.1);
        offset.setFromSpherical(spherical);
        camera.position.copy(target).add(offset);
        camera.lookAt(target);
    }

    function layout(): void {
        const rect = canvas.getBoundingClientRect();
        const w = Math.max(1, Math.round(rect.width));
        const h = Math.max(1, Math.round(rect.height));
        renderer.setSize(w, h, false);
        camera.aspect = w / h;
        camera.updateProjectionMatrix();
        fitToModel();
        updateCamera();
    }

    function clearCurrent(): void {
        stopSkinShowcase();
        if (!current) return;
        scene.remove(current);
        current = null;
    }

    function stopSkinShowcase(): void {
        window.clearTimeout(skinReturnTimer);
        skinMixer?.stopAllAction();
        skinMixer = null;
        skinActions = {};
        skinPlaying = null;
        skinStep = 0;
    }

    /** Loop idle on a freshly presented rigged unit; clicks then step through its other clips. */
    function startSkinShowcase(root: Group, skin: InstancedSkinData): void {
        const mixer = new AnimationMixer(root);
        for (const [role, baked] of Object.entries(skin.clips) as [SkinRole, NonNullable<InstancedSkinData['clips'][SkinRole]>][]) {
            const action = mixer.clipAction(baked.clip);
            action.timeScale = baked.speed;
            if (!baked.loop) {
                action.setLoop(LoopOnce, 1);
                action.clampWhenFinished = true;
            }
            skinActions[role] = action;
        }
        mixer.addEventListener('finished', (e) => {
            if (e.action !== skinPlaying) return;
            const hold = skinPlaying === skinActions.death ? SHOWCASE_DEATH_HOLD : 0;
            skinReturnTimer = window.setTimeout(() => fadeSkinTo('idle'), hold * 1000);
        });
        skinMixer = mixer;
        const rest = skinActions.idle ?? skinActions.walk;
        rest?.play();
        skinPlaying = rest ?? null;
        mixer.update(0);
    }

    function fadeSkinTo(role: SkinRole): void {
        const next = skinActions[role];
        if (!skinMixer || !next) return;
        window.clearTimeout(skinReturnTimer);
        next.reset();
        next.setEffectiveWeight(1);
        next.play();
        if (skinPlaying && skinPlaying !== next) skinPlaying.crossFadeTo(next, SHOWCASE_FADE, false);
        skinPlaying = next;
    }

    /** Next clip in {@link SHOWCASE_CLICK_ORDER}; a walk / fly loop settles back to idle on its own. */
    function playNextSkinClip(): void {
        const order = SHOWCASE_CLICK_ORDER.filter((r) => skinActions[r]);
        if (order.length === 0) return;
        const role = order[skinStep++ % order.length]!;
        fadeSkinTo(role);
        if (role === 'walk' || role === 'fly') {
            skinReturnTimer = window.setTimeout(() => fadeSkinTo('idle'), SHOWCASE_WALK_SECONDS * 1000);
        }
    }

    function present(
        next: Group,
        opts: { yaw: number; wingFlap: boolean; meshScale?: number; spell?: boolean; anim?: boolean },
    ): void {
        clearCurrent();
        next.scale.setScalar(opts.meshScale ?? 1);
        next.rotation.y = opts.yaw;
        spherical.theta = 0;
        spherical.phi = DEFAULT_POLAR;
        zoom = 1;
        autoRotate = true;
        wingFlapActive = opts.wingFlap;
        animActive = !!opts.anim;
        framingIsSpell = !!opts.spell;
        current = next;
        scene.add(current);
        // Pose + foot-align once before framing so Spine/Pelvis world pos is real.
        if (animActive) updateAnimatedUnits(1 / 60);
        layout();
    }

    function tick(): void {
        if (disposed) return;
        const now = performance.now();
        const dt = Math.min(0.05, Math.max(0, (now - lastTickMs) * 0.001));
        lastTickMs = now;
        if (wingFlapActive) updateCrowWingFlap(dt);
        if (animActive) updateAnimatedUnits(dt);
        skinMixer?.update(dt);
        if (current && autoRotate) {
            spherical.theta += AUTO_ROTATE_SPEED;
            updateCamera();
        }
        renderer.render(scene, camera);
        raf = requestAnimationFrame(tick);
    }

    function pauseAutoRotate(): void {
        autoRotate = false;
        window.clearTimeout(resumeTimer);
    }

    function scheduleAutoRotateResume(): void {
        window.clearTimeout(resumeTimer);
        resumeTimer = window.setTimeout(() => {
            autoRotate = true;
        }, AUTO_RESUME_MS);
    }

    function onPointerDown(e: PointerEvent): void {
        if (!current) return;
        dragging = true;
        dragTravel = 0;
        pauseAutoRotate();
        lastX = e.clientX;
        lastY = e.clientY;
        canvas.setPointerCapture(e.pointerId);
        canvas.classList.add('dragging');
    }

    function onPointerMove(e: PointerEvent): void {
        if (!dragging || !current) return;
        const dx = e.clientX - lastX;
        const dy = e.clientY - lastY;
        lastX = e.clientX;
        lastY = e.clientY;
        dragTravel += Math.hypot(dx, dy);
        spherical.theta -= dx * DRAG_YAW_SPEED;
        spherical.phi = MathUtils.clamp(spherical.phi - dy * DRAG_PITCH_SPEED, MIN_POLAR, MAX_POLAR);
        updateCamera();
    }

    function endDrag(e: PointerEvent): void {
        if (!dragging) return;
        dragging = false;
        canvas.classList.remove('dragging');
        if (canvas.hasPointerCapture(e.pointerId)) canvas.releasePointerCapture(e.pointerId);
        scheduleAutoRotateResume();
        // Click (not orbit) on the model — loadout pick bark, etc.
        if (dragTravel < 6 && current) {
            playNextSkinClip();
            clickHandler?.();
        }
    }

    function onWheel(e: WheelEvent): void {
        if (!current) return;
        e.preventDefault();
        zoom = MathUtils.clamp(zoom * (1 + e.deltaY * ZOOM_SPEED), MIN_ZOOM, MAX_ZOOM);
        updateCamera();
    }

    canvas.classList.add('mh-draggable');
    canvas.addEventListener('pointerdown', onPointerDown);
    canvas.addEventListener('pointermove', onPointerMove);
    canvas.addEventListener('pointerup', endDrag);
    canvas.addEventListener('pointercancel', endDrag);
    canvas.addEventListener('wheel', onWheel, { passive: false });

    const onResize = () => layout();
    window.addEventListener('resize', onResize);
    // The canvas can be laid out AFTER this runs — created inside a hidden
    // panel, revealed later — in which case the construction-time layout()
    // measured 0×0 and a window resize was the only thing that would ever
    // fix it. Observing the canvas itself covers reveal, container resize and
    // orientation change alike.
    const sizeObserver = new ResizeObserver(() => layout());
    sizeObserver.observe(canvas);
    layout();
    tick();

    return {
        get onClick() {
            return clickHandler;
        },
        set onClick(fn: (() => void) | null) {
            clickHandler = fn;
        },
        show(unitId: string, meshScale = 1) {
            if (disposed) return;
            spellLoadGen++;
            const wingFlap = wingFlapOf(unitId);
            const flap = wingFlap !== null;
            if (hasAnimatedModel(unitId)) {
                const next = cloneAnimatedModel(unitId, 'player');
                if (!next) return;
                lockAnimatedWalk(next, 1);
                present(next, { yaw: Math.PI, wingFlap: false, meshScale, anim: true });
                return;
            }
            if (!hasUnitModel(unitId)) return;
            // Winged units: same baked root-local parts as battle InstancedMesh so
            // flap measure/stroke matches in-game (multi-mesh GLB clones twist).
            const baked = flap ? getUnitInstanceAsset(unitId) : null;
            const next =
                wingFlap && baked
                    ? createShowcaseWingedModel(wingFlap, baked.parts)
                    : cloneUnitModel(unitId, 'player');
            if (!next) return;
            // Game models face −Z; default camera is on +Z — flip so the face shows first.
            if (wingFlap && !baked) attachShowcaseWingFlap(wingFlap, next);
            present(next, { yaw: Math.PI, wingFlap: flap, meshScale });
            const skin = instancedSkinOf(unitId);
            if (skin) startSkinShowcase(next, skin);
        },
        async showSpell(spellId: SpellAssetId) {
            if (disposed) return;
            const gen = ++spellLoadGen;
            const tpl = await ensureSpellTemplate(spellId);
            if (disposed || gen !== spellLoadGen || !tpl) return;
            const { root } = cloneSpellInstance(tpl);
            const flap = spellId === 'dragon';
            if (flap) attachDragonWingFlap(root);
            present(root, { yaw: spellShowcaseYaw(spellId), wingFlap: flap, spell: true });
        },
        dispose() {
            if (disposed) return;
            disposed = true;
            spellLoadGen++;
            cancelAnimationFrame(raf);
            window.clearTimeout(resumeTimer);
            window.removeEventListener('resize', onResize);
            sizeObserver.disconnect();
            canvas.removeEventListener('pointerdown', onPointerDown);
            canvas.removeEventListener('pointermove', onPointerMove);
            canvas.removeEventListener('pointerup', endDrag);
            canvas.removeEventListener('pointercancel', endDrag);
            canvas.removeEventListener('wheel', onWheel);
            clearCurrent();
            renderer.dispose();
            scene.clear();
        },
    };
}
