import { BASE_TYPES } from './units';
import {
    AdditiveBlending,
    CanvasTexture,
    CylinderGeometry,
    DoubleSide,
    Group,
    MathUtils,
    Mesh,
    MeshBasicMaterial,
    Object3D,
    RepeatWrapping,
    SRGBColorSpace,
    Vector3,
    type MeshStandardMaterial,
    type Scene,
    type Texture,
} from 'three';
import { groundHeightAt, CELL } from './map';
import { ensureSpellTemplate } from './spellAssets';
import {
    cloneSpellInstance,
    disposeObject,
    setSpellOpacity,
} from './spellMeshes';
import {
    attachDragonWingFlap,
} from './crowWingFlap';
import { prefs, type SceneryQuality } from './prefs';
import type { BreathTongueSample } from './flameRenderer';
import { flameLandRadius, flameSplashRadius } from './flameShape';
import { instancedSkinAttackWorld, instancedSkinTurretYaw } from './instancedSkin';
import { instancedSkinOf } from './unitModels';
import type { Actor } from './sim';
import { DRAGON_APPROACH_SEC, DRAGON_POUR_DURATION_SEC, DRAGON_ID } from './tactics';
import { audio } from './audio';

/** authored empty in dragon.glb — fire tube origin in the mouth */
const MOUTH_SPAWN_NAME = 'MouthFireSpawn';

/** re-export — also the spit wind-up (charge clears when spit begins) */
export { DRAGON_APPROACH_SEC };

/** spit duration (= charge lead); ray grows from tip → ground */
const SPIT_SEC = DRAGON_APPROACH_SEC;
/** ray collapses at path end while the dragon keeps flying */
const SHRINK_SEC = 0.42;
/** after path end: keep flying at the same speed */
const EXIT_SEC = 2.6;
/** Lead so approach SFX covers dive + spit wind-up into breath start (~clip length). */
const APPROACH_AUDIO_LEAD_SEC = 0.7;

/** high when far away (battle start) */
const HEIGHT_FAR = 155;
/** close while spitting / pouring fire */
const HEIGHT_BREATH = 32;
/** climb-out peak */
const HEIGHT_EXIT = 175;
/**
 * Breath aim: ground hit stays on the fire cursor; dragon flies this far
 * behind so the tube shoots forward/down (not straight down).
 * Scaled with altitude so the angle stays readable.
 */
const AIM_AHEAD_MIN = 14;
const AIM_AHEAD_MAX = 36;
const AIM_AHEAD_HEIGHT_FRAC = 0.72;

const MESH_SCALE = 36;
/** Match dragon ground-fire disc (~tactic radius), visually ~75%. */
/** size of the dragon effect preset — tuned to the base game's Dragon Attack path radius */
const DRAGON_FIRE_R = BASE_TYPES.tactic(DRAGON_ID)?.radius ?? 5 * CELL;
/** Former outer sheath radius — kept as reference for the inner-core fraction. */
const OUTER_RADIUS_GROUND = DRAGON_FIRE_R * 0.75;
/** Single tube = former bright core (~38% of the outer sheath). */
const TUBE_RADIUS_GROUND = OUTER_RADIUS_GROUND * 0.38;
const TUBE_RADIUS_SKY = Math.max(0.22, TUBE_RADIUS_GROUND * 0.045);
/** Push tube origin along mouth→hit so it reads ahead of the mouth empty. */
const TUBE_MOUTH_BIAS = 5.4;
/** Stretch past the ground hit so the beam sinks into the terrain. */
const TUBE_LENGTH_SCALE = 1.35;
/** Spacing along the beam for flame-tongue anchors (scenery high/ultra). */
const BREATH_TONGUE_STEP = 0.4;
const BREATH_TONGUE_MAX = 360;

/** unit flamethrowers (UnitType.flame): the tongues burn this high above the ground where they come down */
const UNIT_FLAME_LIFT = 0.4;
/** a unit jet's flame tongues: at most this many each (its share of the shared pool), this size vs the dragon's */
const UNIT_FLAME_TONGUES = 100;
const UNIT_FLAME_TONGUE_SCALE = 0.4;
/** tongues out of the mouth per second while it pours (straight onto the spot); their speed (world / s); how long they burn on the ground */
const UNIT_FLAME_RATE = 75;
const UNIT_FLAME_SPEED = 32;
const UNIT_FLAME_BURN_SEC = 0.45;
/** a lit flamethrower not pouring: small licks out of the mouth per second, this size vs the dragon's */
const UNIT_FLAME_IDLE_RATE = 7;
const UNIT_FLAME_IDLE_SCALE = 0.16;

function breathTonguesEnabled(quality: SceneryQuality = prefs().scenery): boolean {
    return quality === 'high' || quality === 'ultra';
}

export type DragonCue = {
    x: number;
    z: number;
    x2: number;
    z2: number;
    /** sim.elapsed when ground hit reaches path start (breath / pour begins) */
    at: number;
    /** start→end pour duration (matches sim hazard pour) */
    pourDuration: number;
};

type Active = {
    cue: DragonCue;
    root: Group;
    materials: MeshStandardMaterial[];
    /** MouthFireSpawn marker, or null if the model has none */
    mouthSpawn: Object3D | null;
    /** Single bright breath tube (former “core” look) */
    tube: Mesh;
    len: number;
    ux: number;
    uz: number;
    done: boolean;
};

type TubeMode = 'hidden' | 'spit' | 'full' | 'shrink';

const _mouth = new Vector3();
const _hit = new Vector3();
const _dir = new Vector3();
const _up = new Vector3(0, 1, 0);
const _fallbackMouth = new Vector3();
const _side = new Vector3();
const _base = new Vector3();

/**
 * Constant-speed flight along the capsule axis. Fire tube aims from
 * MouthFireSpawn (or a forward fallback) to the ground hit ahead.
 */
export class DragonFx {
    private readonly group = new Group();
    private template: Group | null = null;
    private readonly tubeGeo = makeUnitPipe(TUBE_RADIUS_GROUND, TUBE_RADIUS_SKY, 14);
    private readonly flameTex = makeFlameTexture();
    private readonly tubeMat = makeBreathMaterial(this.flameTex, 0.95);
    private readonly active: Active[] = [];
    private readonly loadPromise: Promise<void>;
    /** Flame-tongue anchors for FireFx / FlameRenderer this frame. */
    private readonly breathSamples: BreathTongueSample[] = [];
    /** breath tubes for unit flamethrowers — same geometry, material and tongue budget as the dragon's */
    private readonly unitTubes: Mesh[] = [];
    /** unit flamethrowers' own flame tongues, by actor index: each flies on its own once out of the mouth */
    private readonly jets = new Map<number, Jet>();
    /** battle time of the last unit-flame update (−1 = none yet) */
    private jetClock = -1;

    constructor(scene: Scene) {
        scene.add(this.group);
        this.loadPromise = this.load();
    }

    /** World samples along active breath tubes (empty when none / not HQ). */
    getBreathTongueSamples(): readonly BreathTongueSample[] {
        return this.breathSamples;
    }

    schedule(cues: readonly DragonCue[]): void {
        this.clear();
        for (const cue of cues) this.spawn(cue);
        void this.loadPromise;
    }

    clear(): void {
        for (const a of this.active) {
            this.group.remove(a.root);
            this.group.remove(a.tube);
            disposeObject(a.root);
        }
        this.active.length = 0;
        this.breathSamples.length = 0;
        for (const tube of this.unitTubes) tube.visible = false;
        this.jets.clear();
        this.jetClock = -1;
        audio.syncDragonLoops(null, null);
    }

    /** `actors`: the battle's units — flamethrowers among them breathe the dragon's fire */
    update(simElapsed: number, actors: readonly Actor[] = []): void {
        const t = performance.now() * 0.001;
        this.flameTex.offset.y = (t * 2.6) % 1;
        this.breathSamples.length = 0;
        const tonguesOn = breathTonguesEnabled();

        let approachBed: { x: number; z: number; y: number; volume: number } | null = null;
        let breathBed: { x: number; z: number; y: number; volume: number } | null = null;

        for (let i = this.active.length - 1; i >= 0; i--) {
            const a = this.active[i]!;
            if (a.done) continue;

            const pourDur = Math.max(a.cue.pourDuration || DRAGON_POUR_DURATION_SEC, 1e-3);
            const tPath0 = a.cue.at;
            const tPath1 = a.cue.at + pourDur;
            const speed = a.len / pourDur;
            const hitDist = speed * (simElapsed - tPath0);
            const tDone = tPath1 + SHRINK_SEC + EXIT_SEC;

            if (simElapsed >= tDone) {
                this.group.remove(a.root);
                this.group.remove(a.tube);
                disposeObject(a.root);
                a.done = true;
                this.active.splice(i, 1);
                continue;
            }

            const hitH = heightForDist(hitDist, a.len, speed, tPath0);
            const aimAhead = MathUtils.clamp(
                hitH * AIM_AHEAD_HEIGHT_FRAC,
                AIM_AHEAD_MIN,
                AIM_AHEAD_MAX,
            );
            const dragonDist = hitDist - aimAhead;
            const height = heightForDist(dragonDist, a.len, speed, tPath0);

            const hx = a.cue.x + a.ux * hitDist;
            const hz = a.cue.z + a.uz * hitDist;
            const dx = a.cue.x + a.ux * dragonDist;
            const dz = a.cue.z + a.uz * dragonDist;
            const hitGy = groundHeightAt(hx, hz);
            const dragGy = groundHeightAt(dx, dz);
            const skyY = dragGy + height;

            let mode: TubeMode = 'hidden';
            let spitU = 0;
            let shrinkU = 0;
            const spitDist = speed * SPIT_SEC;

            if (hitDist >= -spitDist && hitDist < 0) {
                mode = 'spit';
                spitU = MathUtils.clamp((hitDist + spitDist) / Math.max(spitDist, 1e-3), 0, 1);
            } else if (hitDist >= 0 && hitDist <= a.len) {
                mode = 'full';
            } else if (hitDist > a.len && hitDist < a.len + speed * SHRINK_SEC) {
                mode = 'shrink';
                shrinkU = MathUtils.clamp(
                    (hitDist - a.len) / Math.max(speed * SHRINK_SEC, 1e-3),
                    0,
                    1,
                );
            }

            a.root.visible = true;
            a.root.position.set(dx, skyY, dz);
            a.root.rotation.order = 'YZX';
            a.root.rotation.y = Math.atan2(-a.ux, -a.uz);
            a.root.rotation.x = 0;
            const low = MathUtils.clamp(
                1 - (height - HEIGHT_BREATH) / Math.max(HEIGHT_FAR - HEIGHT_BREATH, 1),
                0,
                1,
            );
            a.root.rotation.z = -0.12 - low * 0.2;
            a.root.scale.setScalar(MESH_SCALE);
            a.root.updateMatrixWorld(true);

            if (a.mouthSpawn) {
                a.mouthSpawn.getWorldPosition(_mouth);
            } else {
                _fallbackMouth.set(
                    dx + a.ux * MESH_SCALE * 0.28,
                    skyY - height * 0.06,
                    dz + a.uz * MESH_SCALE * 0.28,
                );
                _mouth.copy(_fallbackMouth);
            }

            if (mode === 'shrink') {
                _hit.set(a.cue.x2, groundHeightAt(a.cue.x2, a.cue.z2) + 0.25, a.cue.z2);
            } else {
                _hit.set(hx, hitGy + 0.25, hz);
            }

            placeBreathTube(a.tube, mode, _mouth, _hit, spitU, shrinkU);

            let fade = 1;
            if (hitDist > a.len) {
                const exitU = MathUtils.clamp(
                    (hitDist - a.len) / Math.max(speed * (SHRINK_SEC + EXIT_SEC), 1e-3),
                    0,
                    1,
                );
                fade = 1 - exitU * exitU;
            }
            setSpellOpacity(a.materials, fade);
            if (fade <= 0.02) {
                a.root.visible = false;
                a.tube.visible = false;
            } else if (tonguesOn) {
                // High/ultra: flame tongues only — keep tube geom for sampling, hide the sheet.
                a.tube.visible = false;
                if (mode !== 'hidden') appendBreathTongueSamples(this.breathSamples, a.tube);
            } else {
                (a.tube.material as MeshBasicMaterial).opacity = 0.95 * fade;
            }

            // Wing bed from dive-in through exit; breath bed while the tube is live.
            if (fade > 0.02 && simElapsed >= tPath0 - APPROACH_AUDIO_LEAD_SEC) {
                approachBed = { x: dx, z: dz, y: skyY, volume: fade };
            }
            if (fade > 0.02 && mode !== 'hidden') {
                breathBed = { x: dx, z: dz, y: skyY, volume: fade };
            }
        }

        const unitBed = this.updateUnitFlames(actors, simElapsed, tonguesOn);
        audio.syncDragonLoops(approachBed, breathBed ?? unitBed);
    }

    /** one piece of a unit jet as the dragon's tube (lower settings), `from`…`to` of it shown */
    private placeUnitTube(used: number, p0: Vector3, p1: Vector3, endR: number, from: number, to: number): number {
        _dir.copy(p1).sub(p0);
        const full = _dir.length();
        if (full < 0.2) return used;
        _dir.multiplyScalar(1 / full);
        let tube = this.unitTubes[used];
        if (!tube) {
            tube = new Mesh(this.tubeGeo, this.tubeMat);
            tube.renderOrder = 2;
            tube.frustumCulled = false;
            this.group.add(tube);
            this.unitTubes.push(tube);
        }
        tube.position.copy(p0).addScaledVector(_dir, full * from);
        const width = Math.max(endR, 0.3) / TUBE_RADIUS_GROUND;
        tube.scale.set(width, Math.max(full * (to - from), 0.05), width);
        tube.quaternion.setFromUnitVectors(_up, _dir);
        tube.visible = true;
        (tube.material as MeshBasicMaterial).opacity = 0.95;
        return used + 1;
    }

    /**
     * Unit flamethrowers ({@link UnitType.flame}, the Brazen Bull): the dragon's breath, cut
     * to size — one tube from the model's AttackNode (the mouth, following the head through
     * the fire clip and the head’s swivel) to the ground along the sim’s cone, its flame tongues in the
     * same pool, its sound the same breath loop. Returns where that loop should sit.
     */
    private updateUnitFlames(
        actors: readonly Actor[],
        renderElapsed: number,
        tonguesOn: boolean,
    ): { x: number; z: number; y: number; volume: number } | null {
        // real frame time on the battle clock (stops with a pause, never jumps)
        const dt = this.jetClock < 0 ? 0 : MathUtils.clamp(renderElapsed - this.jetClock, 0, 0.1);
        this.jetClock = renderElapsed;
        let used = 0;
        let bed: { x: number; z: number; y: number; volume: number } | null = null;
        const seen = new Set<number>();
        for (const a of actors) {
            const fl = a.unit.type.flame;
            if (!fl) continue;
            let jet = this.jets.get(a.index);
            const skin = a.alive && a.mesh.visible ? instancedSkinOf(a.unit.type.modelId ?? a.unit.type.id) : null;
            const lit = !!skin && !!instancedSkinAttackWorld(a.mesh, skin, _mouth);
            if (!lit && !jet) continue;
            if (!jet) {
                jet = { p: new Float32Array(UNIT_FLAME_TONGUES * JET_STRIDE), n: 0, emit: 0 };
                this.jets.set(a.index, jet);
            }
            seen.add(a.index);

            const pouring = lit && a.flameStart >= 0 && renderElapsed >= a.flameStart;
            if (lit) {
                // where the head looks: the body's turn plus the head's own (a turret, see stepFlames)
                const yaw = a.mesh.rotation.y + instancedSkinTurretYaw(a.mesh);
                const sx = -Math.sin(yaw);
                const sz = -Math.cos(yaw);
                if (pouring) {
                    // the proxy sits under its unit's own group: its world spot, not mesh.position
                    a.mesh.getWorldPosition(_base);
                    // onto its target's spot (the sim's; none yet: part way out)
                    const landD = a.flameDist > 0 ? a.flameDist : Math.max(a.flameRange, 1) * 0.6;
                    const lx = _base.x + sx * landD;
                    const lz = _base.z + sz * landD;
                    _hit.set(lx, groundHeightAt(lx, lz) + UNIT_FLAME_LIFT, lz);
                    // as wide as the sim burns (flameShape)
                    const landR = flameLandRadius(fl.halfAngleDeg, landD);
                    const splashR = a.flameSplash > 0 ? a.flameSplash : flameSplashRadius(a.unit.type.splashRadius ?? 0, landR);
                    // new tongues leave the mouth toward the spot as it is now; those already out fly on.
                    // No more per second than its budget holds over a tongue's whole life (flight +
                    // burn) — a full jet drops its oldest, the ones about to land, and stops short
                    const flight = Math.hypot(_hit.x - _mouth.x, _hit.z - _mouth.z) / UNIT_FLAME_SPEED;
                    const rate = Math.min(UNIT_FLAME_RATE, (UNIT_FLAME_TONGUES * 0.9) / (flight + UNIT_FLAME_BURN_SEC * 1.4));
                    jet.emit += dt * rate;
                    while (jet.emit >= 1) {
                        jet.emit -= 1;
                        emitJetTongue(jet, _mouth, _hit, sx, sz, landR, splashR);
                    }
                    if (!tonguesOn) used = this.placeUnitTube(used, _mouth, _hit, landR, 0, 1);
                    bed ??= { x: _mouth.x, z: _mouth.z, y: _mouth.y, volume: 1 };
                } else {
                    // not pouring: it is still "on" — small tongues curl out of the mouth and rise
                    jet.emit += dt * UNIT_FLAME_IDLE_RATE;
                    while (jet.emit >= 1) {
                        jet.emit -= 1;
                        emitIdleTongue(jet, _mouth, sx, sz);
                    }
                }
            } else {
                jet.emit = 0;
            }
            stepJet(jet, dt);
            if (tonguesOn && a.mesh.visible) appendJet(this.breathSamples, jet);
        }
        // gone, or dead with its last tongues out
        for (const [key, jet] of this.jets) if (!seen.has(key) || (jet.n === 0 && jet.emit === 0)) this.jets.delete(key);
        for (let i = used; i < this.unitTubes.length; i++) this.unitTubes[i]!.visible = false;
        return bed;
    }

    dispose(): void {
        this.clear();
        this.tubeGeo.dispose();
        this.tubeMat.dispose();
        this.flameTex.dispose();
        this.group.removeFromParent();
        this.template = null;
    }

    private spawn(cue: DragonCue): void {
        const dx = cue.x2 - cue.x;
        const dz = cue.z2 - cue.z;
        const len = Math.hypot(dx, dz) || 1;
        const ux = dx / len;
        const uz = dz / len;

        let root: Group;
        let materials: MeshStandardMaterial[];
        if (this.template) {
            const inst = cloneSpellInstance(this.template);
            root = inst.root;
            materials = inst.materials;
            attachDragonWingFlap(root);
        } else {
            root = new Group();
            materials = [];
        }
        root.visible = false;
        const mouthSpawn = root.getObjectByName(MOUTH_SPAWN_NAME) ?? null;

        const tube = new Mesh(this.tubeGeo, this.tubeMat);
        tube.visible = false;
        tube.renderOrder = 2;
        tube.frustumCulled = false;

        this.group.add(root);
        this.group.add(tube);
        this.active.push({
            cue,
            root,
            materials,
            mouthSpawn,
            tube,
            len,
            ux,
            uz,
            done: false,
        });
    }

    private async load(): Promise<void> {
        this.template = await ensureSpellTemplate('dragon');
        if (!this.template) return;
        console.info('[dragonFx] template ready');
        for (const a of this.active) {
            if (a.materials.length > 0) continue;
            const { root, materials } = cloneSpellInstance(this.template);
            attachDragonWingFlap(root);
            root.visible = false;
            this.group.remove(a.root);
            this.group.add(root);
            a.root = root;
            a.materials = materials;
            a.mouthSpawn = root.getObjectByName(MOUTH_SPAWN_NAME) ?? null;
        }
    }
}

function makeBreathMaterial(map: Texture, opacity: number): MeshBasicMaterial {
    return new MeshBasicMaterial({
        map,
        transparent: true,
        opacity,
        depthWrite: false,
        side: DoubleSide,
        blending: AdditiveBlending,
    });
}

/**
 * Unit pipe [0→1] on +Y, oriented mouth → ground hit.
 * Spit grows from the mouth; shrink collapses onto the ground hit.
 */
function placeBreathTube(
    tube: Mesh,
    mode: TubeMode,
    mouth: Vector3,
    hit: Vector3,
    spitU: number,
    shrinkU: number,
): void {
    if (mode === 'hidden') {
        tube.visible = false;
        return;
    }
    tube.visible = true;

    _dir.copy(hit).sub(mouth);
    const mouthToHit = Math.max(_dir.length(), 0.05);
    _dir.multiplyScalar(1 / mouthToHit);
    const bias = Math.min(TUBE_MOUTH_BIAS, mouthToHit * 0.35);
    const origin = _fallbackMouth.copy(mouth).addScaledVector(_dir, bias);
    const fullLen = Math.max((mouthToHit - bias) * TUBE_LENGTH_SCALE, 0.05);

    if (mode === 'spit') {
        const u = 1 - (1 - spitU) * (1 - spitU);
        const len = Math.max(fullLen * u, 0.05);
        tube.position.copy(origin);
        tube.scale.set(1, len, 1);
        tube.quaternion.setFromUnitVectors(_up, _dir);
        return;
    }

    if (mode === 'full') {
        tube.position.copy(origin);
        tube.scale.set(1, fullLen, 1);
        tube.quaternion.setFromUnitVectors(_up, _dir);
        return;
    }

    const u = shrinkU * shrinkU;
    const remain = Math.max(1 - u, 0);
    const len = fullLen * remain;
    const width = Math.max(0.15, remain);
    if (len < 0.08) {
        tube.visible = false;
        return;
    }
    tube.position.copy(hit).addScaledVector(_dir, -len);
    tube.scale.set(width, len, width);
    tube.quaternion.setFromUnitVectors(_up, _dir);
}

/** Plant flame-tongue anchors along the beam; random left↔right wash near the ground. */
function appendBreathTongueSamples(out: BreathTongueSample[], tube: Mesh): void {
    if (out.length >= BREATH_TONGUE_MAX) return;
    const len = tube.scale.y;
    if (len < 0.2) return;

    _dir.set(0, 1, 0).applyQuaternion(tube.quaternion).normalize();
    // Horizontal left/right across the flight path (XZ only).
    _side.set(-_dir.z, 0, _dir.x);
    if (_side.lengthSq() < 1e-8) _side.set(1, 0, 0);
    _side.normalize();

    const steps = Math.max(2, Math.ceil(len / BREATH_TONGUE_STEP));
    const maxSpread = OUTER_RADIUS_GROUND * 1.75;
    for (let s = 0; s <= steps && out.length < BREATH_TONGUE_MAX; s++) {
        const u = s / steps;
        const along = len * u;
        const cx = tube.position.x + _dir.x * along;
        const cy = tube.position.y + _dir.y * along;
        const cz = tube.position.z + _dir.z * along;
        const spread = Math.pow(u, 1.55) * maxSpread;
        // Density grows with width, but never so fast that we run out of slots mid-beam.
        // Mouth end stays multi-sample so the column doesn’t look hollow near the source.
        const remainingSteps = steps - s + 1;
        const remainingBudget = BREATH_TONGUE_MAX - out.length;
        const want =
            spread < 0.5 ? 3 : Math.min(6, 2 + Math.floor(spread * 0.22));
        const count = Math.min(want, Math.max(1, Math.floor(remainingBudget / remainingSteps)));
        for (let k = 0; k < count && out.length < BREATH_TONGUE_MAX; k++) {
            const h1 =
                Math.abs(Math.sin(cx * 12.9898 + cz * 78.233 + along * 5.1 + k * 19.19) * 43758.5453) %
                1;
            const h2 =
                Math.abs(Math.sin(cx * 39.346 + cz * 11.135 + along * 9.7 + k * 47.3) * 24634.6345) %
                1;
            // Near the mouth: small random cluster; farther: full left↔right wash.
            const mouthCluster = Math.max(spread, TUBE_RADIUS_SKY * 2.8);
            const lateral = (h1 * 2 - 1) * mouthCluster;
            const alongJit = (h2 - 0.5) * BREATH_TONGUE_STEP * 0.85;
            out.push({
                x: cx + _side.x * lateral + _dir.x * alongJit,
                y: cy + _dir.y * alongJit,
                z: cz + _side.z * lateral + _dir.z * alongJit,
            });
        }
    }
}

function heightForDist(dist: number, pathLen: number, speed: number, tPath0: number): number {
    const leadIn = speed * tPath0;
    const exitDist = speed * (SHRINK_SEC + EXIT_SEC);

    if (dist < 0) {
        const u = MathUtils.clamp((dist + leadIn) / Math.max(leadIn, 1e-3), 0, 1);
        return MathUtils.lerp(HEIGHT_FAR, HEIGHT_BREATH, u);
    }
    if (dist <= pathLen) {
        const u = pathLen > 1e-3 ? dist / pathLen : 1;
        return MathUtils.lerp(HEIGHT_BREATH, HEIGHT_BREATH * 1.05, u);
    }
    const u = MathUtils.clamp((dist - pathLen) / Math.max(exitDist, 1e-3), 0, 1);
    return MathUtils.lerp(HEIGHT_BREATH * 1.05, HEIGHT_EXIT, u);
}

/** Open tapered pipe; V=0 at mouth (y=0), V increases toward ground. */
function makeUnitPipe(radiusGround: number, radiusMouth: number, segments: number): CylinderGeometry {
    const geo = new CylinderGeometry(radiusGround, radiusMouth, 1, segments, 10, true);
    geo.translate(0, 0.5, 0);
    const uv = geo.attributes.uv;
    if (uv) {
        for (let i = 0; i < uv.count; i++) {
            uv.setY(i, (1 - uv.getY(i)) * 3.2);
        }
        uv.needsUpdate = true;
    }
    return geo;
}

/** Hot orange / yellow additive sheet — former inner-core look. */
function makeFlameTexture(): CanvasTexture {
    const w = 64;
    const h = 256;
    const c = document.createElement('canvas');
    c.width = w;
    c.height = h;
    const ctx = c.getContext('2d')!;

    const g = ctx.createLinearGradient(0, 0, 0, h);
    g.addColorStop(0, 'rgba(255, 252, 230, 0.95)');
    g.addColorStop(0.2, 'rgba(255, 230, 120, 0.9)');
    g.addColorStop(0.5, 'rgba(255, 160, 40, 0.85)');
    g.addColorStop(0.8, 'rgba(255, 90, 20, 0.55)');
    g.addColorStop(1, 'rgba(180, 40, 10, 0.15)');
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, w, h);

    for (let i = 0; i < 32; i++) {
        const x = Math.random() * w;
        const y = Math.random() * h;
        const ww = 1.5 + Math.random() * 5;
        const hh = 10 + Math.random() * 48;
        const alpha = 0.1 + Math.random() * 0.35;
        const hot = Math.random() > 0.45;
        ctx.fillStyle = hot
            ? `rgba(255, ${(200 + Math.random() * 55) | 0}, ${(80 + Math.random() * 100) | 0}, ${alpha})`
            : `rgba(255, ${(90 + Math.random() * 80) | 0}, ${(10 + Math.random() * 40) | 0}, ${alpha})`;
        ctx.fillRect(x, y, ww, hh);
    }

    const tex = new CanvasTexture(c);
    tex.colorSpace = SRGBColorSpace;
    tex.wrapS = RepeatWrapping;
    tex.wrapT = RepeatWrapping;
    tex.repeat.set(2.2, 1);
    tex.needsUpdate = true;
    return tex;
}

/**
 * A unit flamethrower's flame tongues (UNIT_FLAME_TONGUES at most): x y z, velocity, age,
 * life, size and a phase (0 = flying, 1 = burning on the ground, 2 = an idle lick). Each moves
 * on its own once it leaves the mouth — a turning head bends the stream, it doesn't swing it.
 */
type Jet = { p: Float32Array; n: number; emit: number };
const JET_STRIDE = 10;
const J_X = 0, J_Y = 1, J_Z = 2, J_VX = 3, J_VY = 4, J_VZ = 5, J_AGE = 6, J_LIFE = 7, J_SIZE = 8, J_KIND = 9;

function jetSlot(jet: Jet): number {
    // full: the oldest makes room
    if (jet.n * JET_STRIDE >= jet.p.length) {
        jet.p.copyWithin(0, JET_STRIDE, jet.n * JET_STRIDE);
        jet.n--;
    }
    return jet.n++ * JET_STRIDE;
}

/** a tongue out of the mouth, arcing down onto a random point of the landing spot */
function emitJetTongue(jet: Jet, mouth: Vector3, land: Vector3, sx: number, sz: number, landR: number, splashR: number): void {
    const o = jetSlot(jet);
    const side = (Math.random() * 2 - 1) * landR;
    const along = (Math.random() * 2 - 1) * landR * 0.4;
    const tx = land.x + sx * along - sz * side;
    const tz = land.z + sz * along + sx * side;
    const flight = Math.max(0.15, Math.hypot(tx - mouth.x, tz - mouth.z) / UNIT_FLAME_SPEED);
    const p = jet.p;
    p[o + J_X] = mouth.x;
    p[o + J_Y] = mouth.y;
    p[o + J_Z] = mouth.z;
    p[o + J_VX] = (tx - mouth.x) / flight;
    p[o + J_VZ] = (tz - mouth.z) / flight;
    // straight from the mouth onto the spot, like the strip the sim burns
    p[o + J_VY] = (land.y - mouth.y) / flight;
    p[o + J_AGE] = 0;
    p[o + J_LIFE] = flight + UNIT_FLAME_BURN_SEC * (0.6 + Math.random() * 0.8);
    // where it lands it spreads over the splash a little (kept for the landing)
    p[o + J_SIZE] = splashR;
    p[o + J_KIND] = 0;
}

/** a small lick out of the mouth that rises and fades (lit, not pouring) */
function emitIdleTongue(jet: Jet, mouth: Vector3, sx: number, sz: number): void {
    const o = jetSlot(jet);
    const p = jet.p;
    const side = (Math.random() - 0.5) * 0.6;
    p[o + J_X] = mouth.x - sz * side;
    p[o + J_Y] = mouth.y - 0.1;
    p[o + J_Z] = mouth.z + sx * side;
    p[o + J_VX] = sx * (0.8 + Math.random() * 0.8);
    p[o + J_VZ] = sz * (0.8 + Math.random() * 0.8);
    p[o + J_VY] = 0.8 + Math.random() * 0.7;
    p[o + J_AGE] = 0;
    p[o + J_LIFE] = 0.45 + Math.random() * 0.35;
    p[o + J_SIZE] = 0;
    p[o + J_KIND] = 2;
}

/** move every tongue on: flying ones fall onto the ground and burn there a moment, then go out */
function stepJet(jet: Jet, dt: number): void {
    const p = jet.p;
    let w = 0;
    for (let r = 0; r < jet.n; r++) {
        const o = r * JET_STRIDE;
        const age = p[o + J_AGE]! + dt;
        if (age >= p[o + J_LIFE]!) continue;
        p[o + J_AGE] = age;
        const kind = p[o + J_KIND]!;
        if (kind !== 1) {
            p[o + J_X]! += p[o + J_VX]! * dt;
            p[o + J_Y]! += p[o + J_VY]! * dt;
            p[o + J_Z]! += p[o + J_VZ]! * dt;
            if (kind === 0) {
                const ground = groundHeightAt(p[o + J_X]!, p[o + J_Z]!) + UNIT_FLAME_LIFT;
                if (p[o + J_Y]! <= ground) {
                    // down: it splashes out a bit over the spot and burns there
                    const splash = p[o + J_SIZE]! * 0.5 * Math.sqrt(Math.random());
                    const ang = Math.random() * Math.PI * 2;
                    p[o + J_X]! += Math.cos(ang) * splash;
                    p[o + J_Z]! += Math.sin(ang) * splash;
                    p[o + J_Y] = groundHeightAt(p[o + J_X]!, p[o + J_Z]!) + UNIT_FLAME_LIFT;
                    p[o + J_KIND] = 1;
                    // its time on the ground starts now
                    p[o + J_LIFE] = age + UNIT_FLAME_BURN_SEC * (0.6 + Math.random() * 0.8);
                }
            }
        }
        if (w !== r) p.copyWithin(w * JET_STRIDE, o, o + JET_STRIDE);
        w++;
    }
    jet.n = w;
}

/** the tongues as flame anchors: growing as they fly, dying down on the ground */
function appendJet(out: BreathTongueSample[], jet: Jet): void {
    const p = jet.p;
    for (let r = 0; r < jet.n && out.length < BREATH_TONGUE_MAX; r++) {
        const o = r * JET_STRIDE;
        const kind = p[o + J_KIND]!;
        const u = p[o + J_AGE]! / Math.max(p[o + J_LIFE]!, 1e-3);
        const scale =
            kind === 2
                ? UNIT_FLAME_IDLE_SCALE * (1 - 0.6 * u)
                : kind === 0
                  ? UNIT_FLAME_TONGUE_SCALE * (0.45 + 0.55 * Math.min(1, p[o + J_AGE]! * 2.5))
                  : UNIT_FLAME_TONGUE_SCALE * (1 - 0.7 * u);
        out.push({ x: p[o + J_X]!, y: p[o + J_Y]!, z: p[o + J_Z]!, scale });
    }
}
