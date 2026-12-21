import { BASE_TYPES, breathElement } from './units';
import { IceTrailFx } from './iceTrailFx';
import {
    AdditiveBlending,
    AnimationMixer,
    CanvasTexture,
    CylinderGeometry,
    DoubleSide,
    Group,
    MathUtils,
    Mesh,
    MeshBasicMaterial,
    Object3D,
    PointLight,
    RepeatWrapping,
    SRGBColorSpace,
    Vector3,
    type MeshStandardMaterial,
    type Scene,
    type SkinnedMesh,
    type Texture,
} from 'three';
import { groundHeightAt, CELL } from './map';
import { setSpellOpacity } from './spellMeshes';
import { prefs, type FireVfxQuality, type SceneryQuality } from './prefs';
import type { BreathTongueSample } from './flameRenderer';
import { FlamePuffs } from './flamePuffs';
import { FLAME_JET_SPEED, flameLandRadius, flameSplashRadius, STATIC_MOUTH_AHEAD } from './flameShape';
import { instancedSkinAttackWorld, instancedSkinTurretYaw } from './instancedSkin';
import { cloneUnitModel, getUnitVisualHalfWidth, instancedSkinOf } from './unitModels';
import type { Actor } from './sim';
import { DRAGON_APPROACH_SEC, DRAGON_POUR_DURATION_SEC, DRAGON_ID } from './tactics';
import { audio } from './audio';

/** the spell flies the Dragon unit's model (assets/data/models/dragon.jsonc) */
const DRAGON_MODEL_ID = 'dragon';
/** authored empty on its head — the fire leaves from here */
const MOUTH_NODE_NAME = 'AttackNode';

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

/** wing tip to wing tip, world units — the father of the dragons: about twice the unit's */
const DRAGON_SPAN = 72;
/** its mouth is this share of the span ahead of its middle … */
const MOUTH_AHEAD_FRAC = 0.31;
/** … and flies this far ahead of the flight point whatever the span (the body hangs back), so the fire keeps its angle */
const MOUTH_AHEAD = 6;
/** wing beats per second against the model's flying clip */
const DRAGON_BEAT_RATE = 0.8;
/** the nose follows this share of the climb / dive, eased over this many seconds of flight either way */
const PITCH_SHARE = 0.7;
const PITCH_EASE_SEC = 0.3;
/** and dips this much more (rad) while it flies low, toward the fire */
const PITCH_BREATH = 0.2;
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

/** the breath starts this far in front of the mouth, along the way to the ground (clear of the head) */
const DRAGON_MOUTH_AHEAD = 5;
/** how fast its puffs fly from the mouth (they fall from high up, so a bit faster than a unit's) */
const DRAGON_PUFF_SPEED = 160;
/** the stream fans out on its way down: this far to either side where it lands (from there it races on out, see the spread) */
const DRAGON_STREAM_R = 9;
/** how far a landed one splashes out at once (small: the spread comes from sliding, below) */
const DRAGON_PUFF_SPLASH = 3;
/** on the ground they roll out left and right across the path up to about this far (a bit past the spell's radius) */
const DRAGON_SPREAD = DRAGON_FIRE_R * 1.15;
/** how fast that roll dies down (1/s); a puff starts at distance × this: high, so the splash races outward and then slows */
const DRAGON_SPREAD_DRAG = 5;
/** and on along the path a little, as the flame's own push */
const DRAGON_SPREAD_FORWARD = 0.25;
/** how long one burns on the ground (× 0.7…1.3) */
const DRAGON_GROUND_SEC = 0.6;
/** its puffs vs the bull's: bigger, so fewer make a full stream */
const DRAGON_PUFF_SCALE = 2;
/** their size where they come down (and on the ground, growing a little) */
const DRAGON_PUFF_END = 16;
/** and right where it hits: hardly wider than in flight, or the round sprites stack into a ball over the grass */
const DRAGON_PUFF_WIDE = 16.5;
/** what a landed one opens out to as it rolls out: a disc of flame lying on the ground (see the flat puffs below) */
const DRAGON_PUFF_GROUND = 17;
/** unit flamethrowers (UnitType.flame): the tongues burn this high above the ground where they come down */
const UNIT_FLAME_LIFT = 0.4;
/** a unit jet's flame tongues: at most this many each (its share of the shared pool), this size vs the dragon's */
const UNIT_FLAME_TONGUES = 100;
/**
 * The new fire look (flamePuffs) by fire-effects setting: tongues per jet at most, how many
 * leave the mouth per second at most, whether its landing lights the ground, sparks, and the
 * orange core glow. Every level uses the puffs, so what is drawn keeps pace with the damage
 * (the old tongues / tube remain only as a fallback for a setting not listed here).
 */
type JetTier = {
    budget: number;
    rate: number;
    light: boolean;
    sparks: number;
    landSparks: number;
    glow: boolean;
    /** the dragon's breath: puffs per second, at most this many alive (it spreads over a far wider patch) */
    dragonRate: number;
    dragonBudget: number;
};
/** a tongue that just came down: where, and how its ground flame leans (on along the stream) */
export type JetLanding = { x: number; z: number; leanX: number; leanZ: number; dragon: boolean };
/** this frame's landings that throw up a ground flame, and the share of tongues that do */
const landings: JetLanding[] = [];
/** a unit's stream pouring this frame, once it has reached its landing spot: mouth, spot, how wide it splashes */
export type BreathStream = {
    /** heat: it sets nothing on fire */
    kind: 'acid' | 'fire' | 'heat' | 'frost';
    mx: number; my: number; mz: number;
    lx: number; ly: number; lz: number;
    spread: number;
};
const streams: BreathStream[] = [];
const LANDING_SHARE_DRAGON = 0.22;
/** a hex breath's lightning bolts along its stream, per second (onHexArc) */
const HEX_ARCS_PER_S = 14;
/** a hex breath's bolts strike anywhere in this × its splash round where it comes down, each with this many arcs crackling over the ground */
const HEX_STRIKE_SPREAD = 1.1;
const HEX_GROUND_ARCS = 3;
/** a frost / acid breath's mist: × the fire tongues' size and opacity — a veil, not a cloud
 * (its look is the spray: onSpray) */
const MIST_JET_SIZE = 0.55;
const MIST_JET_ALPHA = 0.45;
/** …its spray of ice crystals / acid drops along the stream, per second */
const SPRAY_PER_S = 80;
/** the small licks curling out of the mouth between attacks (idle): their size (fire, frost,
 * acid — a hex crackles there instead) */
const IDLE_LICK_SIZE = 1.15;
/** …× this with an element rune (fire, frost, acid; plain heat keeps IDLE_LICK_SIZE) */
const IDLE_LICK_ELEMENT = 5;
/** …and bolts down its whole stream, per second (each lasts CloudFx STREAM_BOLT_LIFE) */
const HEX_BOLTS_PER_S = 22;
const LANDING_SHARE_UNIT = 0.15;
const LANDING_LEAN = 0.7;
type JetLightSpot = { x: number; y: number; z: number };
const JET_TIER: Partial<Record<FireVfxQuality, JetTier>> = {
    off: { budget: 5, rate: 1, light: false, sparks: 0, landSparks: 0, glow: false, dragonRate: 2.5, dragonBudget: 6 },
    low: { budget: 25, rate: 10, light: false, sparks: 0, landSparks: 0, glow: false, dragonRate: 20, dragonBudget: 32 },
    medium: { budget: 70, rate: 30, light: false, sparks: 0, landSparks: 0, glow: true, dragonRate: 60, dragonBudget: 90 },
    high: { budget: 175, rate: 80, light: false, sparks: 12, landSparks: 0.06, glow: true, dragonRate: 130, dragonBudget: 190 },
    ultra: { budget: 260, rate: 120, light: true, sparks: 30, landSparks: 0.12, glow: true, dragonRate: 200, dragonBudget: 280 },
};
/** sparks: at most this many per jet; their pull down; how far they scatter off the jet (world / s) */
const SPARK_MAX = 90;
const SPARK_GRAVITY = 14;
const SPARK_SCATTER = 4;
/** the most tongues any tier keeps per jet — the buffer size */
const JET_MAX = 800;
/**
 * puff sizes: out of the mouth, at the end of the flight (+ the landing width), on the ground.
 * Point-sprite units (flamePuffs scales by screen height): about twice what shows in world units.
 */
const PUFF_MOUTH = 2.5;
const PUFF_FLIGHT_END = 7.2;
const PUFF_GROUND = 1;
/** each puff sits this far off the jet's line (× its size), on its own side — so they merge, not bead */
const PUFF_WOBBLE = 0.2;
/** how much of its opacity a tongue has lost by the time it comes down (it fades from 70% of the way) */
const PUFF_LAND_FADE = 0.5;
/** a pour that starts within this many seconds of the last one is the same attack: no new start sound */
const JET_START_SOUND_GAP = 1.5;
/** how far from the jet's line a puff aims, × the landing width — tight, so the flight reads as one stream */
const JET_AIM_SPREAD = 0.45;
const UNIT_FLAME_TONGUE_SCALE = 0.4;
/** tongues out of the mouth per second while it pours (straight onto the spot); their speed (world / s); how long they burn on the ground */
const UNIT_FLAME_RATE = 75;
const UNIT_FLAME_SPEED = FLAME_JET_SPEED;
/** a tongue that stays on the ground (1 in PUFF_LINGER_SHARE's share): this long, rising and fading */
const UNIT_FLAME_BURN_SEC = 1.2;
/** the others go out this fast where they come down, so they never pile up into one solid patch */
const UNIT_FLAME_QUICK_SEC = 0.15;
/** the share of tongues that stay a while on the ground */
const PUFF_LINGER_SHARE = 0.25;
/** whether this tongue (its fixed random) is one that stays on the ground */
const lingers = (rnd: number): boolean => (rnd * 31.7) % 1 < PUFF_LINGER_SHARE;
/** how long a tongue lives after it comes down, on average and at most — for the budget */
const UNIT_FLAME_GROUND_AVG = PUFF_LINGER_SHARE * UNIT_FLAME_BURN_SEC * 1.4 + (1 - PUFF_LINGER_SHARE) * UNIT_FLAME_QUICK_SEC;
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
    /** its flying clip, set to the battle clock each frame (null: no model) */
    wings: AnimationMixer | null;
    /** where in the wing beat it starts, s */
    wingPhase: number;
    /** the mouth marker, or null if the model has none */
    mouthSpawn: Object3D | null;
    /** Single bright breath tube (former “core” look) */
    tube: Mesh;
    len: number;
    ux: number;
    uz: number;
    done: boolean;
    /** its breath as flame puffs (every fire level — see JET_TIER), like a unit flamethrower's */
    jet: Jet | null;
    /** the mouth last frame (−∞ x: none yet) — new puffs leave from along the way it moved since */
    prevMouth: Vector3;
};

type TubeMode = 'hidden' | 'spit' | 'full' | 'shrink';

const _mouth = new Vector3();
const _hit = new Vector3();
const _dir = new Vector3();
const _up = new Vector3(0, 1, 0);
const _fallbackMouth = new Vector3();
const _side = new Vector3();
const _base = new Vector3();
const _land = new Vector3();
const _from = new Vector3();
const _ahead = new Vector3();
const _spark = new Vector3();

/**
 * Constant-speed flight along the capsule axis. Fire tube aims from
 * the mouth marker (or a forward fallback) to the ground hit ahead.
 */
export class DragonFx {
    private readonly group = new Group();
    private readonly tubeGeo = makeUnitPipe(TUBE_RADIUS_GROUND, TUBE_RADIUS_SKY, 14);
    private readonly flameTex = makeFlameTexture();
    private readonly tubeMat = makeBreathMaterial(this.flameTex, 0.95);
    private readonly active: Active[] = [];
    /** Flame-tongue anchors for FireFx / FlameRenderer this frame. */
    private readonly breathSamples: BreathTongueSample[] = [];
    /** breath tubes for unit flamethrowers — same geometry, material and tongue budget as the dragon's */
    private readonly unitTubes: Mesh[] = [];
    /** unit flamethrowers' own flame tongues, by actor index: each flies on its own once out of the mouth */
    private readonly jets = new Map<number, Jet>();
    /** a hex breath (the dragon's Wind rune) crackles with lightning: one little bolt, from → to (set by the game: CloudFx.arc) */
    /** …and its stream itself: one jagged bolt from the mouth to where it comes down (CloudFx.streamBolt) */
    onHexBolt: ((ax: number, ay: number, az: number, bx: number, by: number, bz: number) => void) | null = null;
    /** a frost / acid breath's spray: one crystal / drop from the mouth, flying like this (set by the game: IceTrailFx.emit) */
    onSpray: ((element: 'frost' | 'acid', x: number, y: number, z: number, vx: number, vy: number, vz: number, size: number, life: number) => void) | null = null;
    onHexArc: ((ax: number, ay: number, az: number, bx: number, by: number, bz: number, size: number) => void) | null = null;
    /** battle time of the last unit-flame update (−1 = none yet) */
    private jetClock = -1;
    /** x, z pairs along every pouring jet this frame — where the crackle bed is heard from */
    private readonly jetSoundPoints: number[] = [];
    /** the new fire look's puffs (all unit jets share them) */
    private readonly puffs: FlamePuffs;
    /** ultra: one flickering light where a jet comes down (made up front on ultra — a new light recompiles) */
    private jetLight: PointLight | null = null;
    private readonly scene: Scene;

    constructor(scene: Scene) {
        this.scene = scene;
        this.puffs = new FlamePuffs(scene);
        // a light added to a running scene recompiles every lit material: made up front on ultra
        if (JET_TIER[prefs().fireVfx]?.light) this.ensureJetLight();
        scene.add(this.group);
    }

    /** World samples along active breath tubes (empty when none / not HQ). */
    getBreathTongueSamples(): readonly BreathTongueSample[] {
        return this.breathSamples;
    }

    /** where the streams came down this frame (for the ground flames they throw up) */
    getLandings(): readonly JetLanding[] {
        return landings;
    }

    /** the units' streams pouring this frame (for what they leave on buildings) */
    getStreams(): readonly BreathStream[] {
        return streams;
    }

    schedule(cues: readonly DragonCue[]): void {
        this.clear();
        for (const cue of cues) this.spawn(cue);
    }

    clear(): void {
        for (const a of this.active) {
            this.group.remove(a.root);
            this.group.remove(a.tube);
            disposeDragon(a.root);
        }
        this.active.length = 0;
        this.breathSamples.length = 0;
        streams.length = 0;
        landings.length = 0;
        for (const tube of this.unitTubes) tube.visible = false;
        this.jets.clear();
        this.jetClock = -1;
        this.puffs.begin();
        this.puffs.end();
        if (this.jetLight) this.jetLight.intensity = 0;
        audio.syncDragonLoops(null, null);
        audio.syncFlameJetLoop([]);
    }

    /** `actors`: the battle's units — flamethrowers among them breathe the dragon's fire */
    update(simElapsed: number, actors: readonly Actor[] = []): void {
        // on the battle clock, so it stands still in a pause
        this.flameTex.offset.y = (simElapsed * 2.6) % 1;
        this.breathSamples.length = 0;
        landings.length = 0;
        const tonguesOn = breathTonguesEnabled();
        // real frame time on the battle clock (stops with a pause, never jumps)
        const dt = this.jetClock < 0 ? 0 : MathUtils.clamp(simElapsed - this.jetClock, 0, 0.1);
        this.jetClock = simElapsed;
        const tier = JET_TIER[prefs().fireVfx] ?? null;
        this.puffs.begin();
        let light: JetLightSpot | null = null;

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

            // the tail of its breath still in the air when it has gone: let it come down first
            if (simElapsed >= tDone && a.jet && a.jet.n > 0) {
                a.root.visible = false;
                a.tube.visible = false;
                a.jet.mouthOn = false;
                stepJet(a.jet, dt);
                drawDragonPuffs(this.puffs, a.jet, this.jetClock);
                continue;
            }
            if (simElapsed >= tDone) {
                this.group.remove(a.root);
                this.group.remove(a.tube);
                disposeDragon(a.root);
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
            const back = DRAGON_SPAN * MOUTH_AHEAD_FRAC - MOUTH_AHEAD;
            a.root.position.set(dx - a.ux * back, skyY, dz - a.uz * back);
            const low = MathUtils.clamp(
                1 - (height - HEIGHT_BREATH) / Math.max(HEIGHT_FAR - HEIGHT_BREATH, 1),
                0,
                1,
            );
            const ease = Math.max(speed * PITCH_EASE_SEC, 1e-3);
            const slope =
                (heightForDist(dragonDist + ease, a.len, speed, tPath0) - heightForDist(dragonDist - ease, a.len, speed, tPath0)) / (2 * ease);
            // head along −Z: nose up is a positive turn about X
            a.root.rotation.order = 'YXZ';
            a.root.rotation.set(Math.atan(slope) * PITCH_SHARE - low * PITCH_BREATH, Math.atan2(-a.ux, -a.uz), 0);
            a.wings?.setTime(Math.max(0, simElapsed) * DRAGON_BEAT_RATE + a.wingPhase);
            a.root.updateMatrixWorld(true);

            if (a.mouthSpawn) {
                a.mouthSpawn.getWorldPosition(_mouth);
            } else {
                _fallbackMouth.set(
                    dx + a.ux * MOUTH_AHEAD,
                    skyY - height * 0.06,
                    dz + a.uz * MOUTH_AHEAD,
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
            if (tier) {
                // the bull's flame, bigger: puffs out of the mouth that fly onto the path and burn there
                a.tube.visible = false;
                if (fade <= 0.02) a.root.visible = false;
                light = this.updateDragonPuffs(a, tier, mode, dt, speed, hitDist, light);
            } else if (fade <= 0.02) {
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

        light = this.updateUnitFlames(actors, simElapsed, tonguesOn, dt, tier, light);
        this.puffs.end();
        this.updateJetLight(tier?.light ? light : null, simElapsed);
        audio.syncDragonLoops(approachBed, breathBed);
        audio.syncFlameJetLoop(this.jetSoundPoints);
    }

    /**
     * The dragon's breath as flame puffs: while it spits and pours, puffs leave the mouth (high up)
     * and fly straight onto the path — aimed where the path's fire will be when they get there, so
     * they come down on it as it sweeps on. Shrinking: no new ones, the last of them come down.
     */
    private updateDragonPuffs(
        a: Active,
        tier: JetTier,
        mode: TubeMode,
        dt: number,
        pathSpeed: number,
        hitDist: number,
        light: JetLightSpot | null,
    ): JetLightSpot | null {
        const cap = Math.min(JET_MAX, tier.dragonBudget);
        const jet = (a.jet ??= newJet(cap));
        jet.cap = cap;
        jet.landSparks = tier.landSparks;
        jet.dragon = true;
        jet.dirX = a.ux;
        jet.dirZ = a.uz;
        stepJet(jet, dt);
        // the stream starts a little out in front of the mouth, along the way the fire goes, so it
        // isn't hidden behind the head
        _ahead.subVectors(_hit, _mouth);
        const aheadLen = _ahead.length();
        if (aheadLen > 1e-3) _mouth.addScaledVector(_ahead, Math.min(DRAGON_MOUTH_AHEAD, aheadLen * 0.5) / aheadLen);
        // the mouth moves fast with the dragon: no jump from last frame's spot (a first frame, a long gap)
        if (!Number.isFinite(a.prevMouth.x) || a.prevMouth.distanceToSquared(_mouth) > 400) a.prevMouth.copy(_mouth);
        if (mode === 'spit' || mode === 'full') {
            const flight = Math.max(0.15, _mouth.distanceTo(_hit) / DRAGON_PUFF_SPEED);
            // a fanning stream onto where the path's fire will be when they land (not past its end);
            // it spreads over the fire's width on the ground (stepJet)
            // the fire's patch runs a radius past both ends of the path: the stream sweeps all of it,
            // from its near edge (the first flames hit where the patch begins) to its far one
            const at = hitDist + pathSpeed * flight;
            const lead = at <= 0 ? -DRAGON_FIRE_R : -DRAGON_FIRE_R + Math.min(1, at / Math.max(a.len, 1e-3)) * (a.len + 2 * DRAGON_FIRE_R);
            const cx = a.cue.x + a.ux * lead;
            const cz = a.cue.z + a.uz * lead;
            _land.set(cx, groundHeightAt(cx, cz) + UNIT_FLAME_LIFT, cz);
            const rate = Math.min(tier.dragonRate, (cap * 0.9) / (flight + DRAGON_GROUND_SEC * 1.3));
            jet.emit += dt * rate;
            const due = Math.floor(jet.emit);
            for (let k = 0; k < due; k++) {
                // left the mouth `ago` back within this frame — from where the mouth was then
                const f = (k + 0.5) / due;
                _from.copy(_mouth).lerp(a.prevMouth, f);
                emitJetTongue(jet, _from, _land, a.ux, a.uz, DRAGON_STREAM_R, DRAGON_PUFF_SPLASH, dt * f, DRAGON_PUFF_SPEED);
            }
            jet.emit -= due;
            jet.sparkEmit += dt * tier.sparks;
            while (jet.sparkEmit >= 1) {
                jet.sparkEmit -= 1;
                const k = 0.75 + Math.random() * 0.35;
                emitSpark(jet, _mouth, ((_land.x - _mouth.x) / flight) * k, ((_land.y - _mouth.y) / flight) * k + 3, ((_land.z - _mouth.z) / flight) * k);
            }
        } else {
            jet.emit = 0;
        }
        a.prevMouth.copy(_mouth);
        jet.mouthOn = mode === 'spit' || mode === 'full';
        jet.mouthX = _mouth.x;
        jet.mouthY = _mouth.y;
        jet.mouthZ = _mouth.z;
        // no ground light for the dragon: over its wide patch it only blows the bloom out
        drawDragonPuffs(this.puffs, jet, this.jetClock);
        return light;
    }

    /** ultra: a flickering orange light over where a jet comes down (the first pouring one) */
    private updateJetLight(at: { x: number; y: number; z: number } | null, time: number): void {
        if (!at) {
            if (this.jetLight) this.jetLight.intensity = 0;
            return;
        }
        const lamp = this.ensureJetLight();
        const flicker = 0.75 + 0.25 * Math.sin(time * 23) * Math.sin(time * 7.3 + 1.1);
        lamp.position.set(at.x, at.y, at.z);
        lamp.intensity = 90 * flicker;
    }

    private ensureJetLight(): PointLight {
        if (!this.jetLight) {
            this.jetLight = new PointLight(0xff7a2a, 0, 26, 1.6);
            this.scene.add(this.jetLight);
        }
        return this.jetLight;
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
     * same pool. Sound: the dragon's breath once when a fresh pour starts, then the ground-fire
     * crackle while it pours ({@link jetSoundPoints}).
     */
    private updateUnitFlames(
        actors: readonly Actor[],
        renderElapsed: number,
        tonguesOn: boolean,
        dt: number,
        tier: JetTier | null,
        light: JetLightSpot | null,
    ): JetLightSpot | null {
        let used = 0;
        streams.length = 0;
        this.jetSoundPoints.length = 0;
        const seen = new Set<number>();
        const budget = tier?.budget ?? UNIT_FLAME_TONGUES;
        for (const a of actors) {
            const fl = a.unit.type.flame;
            if (!fl) continue;
            let jet = this.jets.get(a.index);
            const skin = a.alive && a.mesh.visible ? instancedSkinOf(a.unit.type.modelId ?? a.unit.type.id) : null;
            let lit = !!skin && !!instancedSkinAttackWorld(a.mesh, skin, _mouth);
            if (!lit && !skin && a.alive && a.mesh.visible && a.unit.type.strafe) {
                // a static model (the dragon on the spell's mesh): the mouth out ahead of its centre
                a.mesh.getWorldPosition(_mouth);
                const out = a.unit.type.meshScale * STATIC_MOUTH_AHEAD;
                _mouth.x += -Math.sin(a.mesh.rotation.y) * out;
                _mouth.z += -Math.cos(a.mesh.rotation.y) * out;
                lit = true;
            }
            if (!lit && !jet) continue;
            if (!jet) {
                jet = newJet(budget);
                this.jets.set(a.index, jet);
            }
            seen.add(a.index);
            jet.element = breathElement(a.unit.type, a.unit.items) ?? 'fire';
            jet.steady = !!a.unit.type.strafe;
            jet.cap = budget;
            jet.landSparks = tier?.landSparks ?? 0;
            // move what is already out first: this frame's new tongues carry their own share of the
            // frame (`ago`) — stepped after, they'd get the frame twice and clump wherever it varies
            stepJet(jet, dt);

            const pouring = lit && a.flameStart >= 0 && renderElapsed >= a.flameStart;
            if (!pouring) jet.pouring = false;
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
                    const rate = Math.min(tier?.rate ?? UNIT_FLAME_RATE, (budget * 0.9) / (flight + UNIT_FLAME_GROUND_AVG));
                    // spread over the frame: each tongue left the mouth at its own moment within it, so
                    // they sit evenly along the jet instead of in one clump per frame (beads)
                    jet.emit += dt * rate;
                    const due = Math.floor(jet.emit);
                    for (let k = 0; k < due; k++) emitJetTongue(jet, _mouth, _hit, sx, sz, landR, splashR, (dt * (k + 0.5)) / due);
                    jet.emit -= due;
                    if (renderElapsed - a.flameStart >= flight) {
                        streams.push({
                            // the Bull's own flame leaves no fire either; with its ground-fire
                            // talent the burning ground marks the buildings (groundFire)
                            // (a hex marks nothing on the buildings)
                            kind: a.unit.type.breath && jet.element !== 'hex' ? jet.element : 'heat',
                            mx: _mouth.x, my: _mouth.y, mz: _mouth.z,
                            lx: _hit.x, ly: _hit.y, lz: _hit.z,
                            spread: splashR,
                        });
                    }
                    // sparks thrown along the jet
                    jet.sparkEmit += dt * (tier?.sparks ?? 0);
                    while (jet.sparkEmit >= 1) {
                        jet.sparkEmit -= 1;
                        const k = 0.75 + Math.random() * 0.35;
                        emitSpark(jet, _mouth, ((_hit.x - _mouth.x) / flight) * k, ((_hit.y - _mouth.y) / flight) * k + 3, ((_hit.z - _mouth.z) / flight) * k);
                    }
                    // a hex breath is lightning: jagged bolts from the mouth to where it comes down,
                    // flickering anew all the time, and little ones snapping off to the sides
                    if (jet.element === 'hex' && this.onHexBolt) {
                        jet.boltEmit += dt * HEX_BOLTS_PER_S;
                        while (jet.boltEmit >= 1) {
                            jet.boltEmit -= 1;
                            // each bolt strikes somewhere in the whole patch it hits (its splash), not
                            // one point — and crackles out over the ground from there
                            const ang = Math.random() * Math.PI * 2;
                            const rr = Math.sqrt(Math.random()) * splashR * HEX_STRIKE_SPREAD;
                            const tx = _hit.x + Math.cos(ang) * rr;
                            const tz = _hit.z + Math.sin(ang) * rr;
                            this.onHexBolt(_mouth.x, _mouth.y, _mouth.z, tx, _hit.y, tz);
                            if (this.onHexArc) {
                                for (let k = 0; k < HEX_GROUND_ARCS; k++) {
                                    const ga = Math.random() * Math.PI * 2;
                                    const gl = (0.35 + Math.random() * 0.65) * splashR * 0.8;
                                    this.onHexArc(tx, _hit.y + 0.2, tz, tx + Math.cos(ga) * gl, _hit.y + 0.15 + Math.random() * 0.6, tz + Math.sin(ga) * gl, 0.9);
                                }
                            }
                        }
                    }
                    // a frost / acid breath: a spray of ice crystals / drops along the stream, aimed so
                    // they come down round where it lands (they fall: lobbed up for it), spread a little
                    if ((jet.element === 'frost' || jet.element === 'acid') && this.onSpray) {
                        jet.arcEmit += dt * SPRAY_PER_S;
                        const g = IceTrailFx.GRAVITY;
                        while (jet.arcEmit >= 1) {
                            jet.arcEmit -= 1;
                            const fl = flight * (0.85 + Math.random() * 0.3);
                            const tx = _hit.x + (Math.random() - 0.5) * splashR * 1.2;
                            const tz = _hit.z + (Math.random() - 0.5) * splashR * 1.2;
                            const ox = (Math.random() - 0.5) * 0.6;
                            const oy = (Math.random() - 0.5) * 0.6;
                            const oz = (Math.random() - 0.5) * 0.6;
                            const size = (jet.element === 'acid' ? 0.35 : 0.5) * (0.6 + Math.random() * 0.8);
                            this.onSpray(
                                jet.element,
                                _mouth.x + ox, _mouth.y + oy, _mouth.z + oz,
                                (tx - _mouth.x - ox) / fl,
                                (_hit.y - _mouth.y - oy) / fl + 0.5 * g * fl,
                                (tz - _mouth.z - oz) / fl,
                                size,
                                fl + 0.25,
                            );
                        }
                    }
                    if (jet.element === 'hex' && this.onHexArc) {
                        jet.arcEmit += dt * HEX_ARCS_PER_S;
                        while (jet.arcEmit >= 1) {
                            jet.arcEmit -= 1;
                            const t = 0.15 + Math.random() * 0.85;
                            const px = _mouth.x + (_hit.x - _mouth.x) * t;
                            const py = _mouth.y + (_hit.y - _mouth.y) * t;
                            const pz = _mouth.z + (_hit.z - _mouth.z) * t;
                            const len = 3 + Math.random() * 4;
                            const side = (Math.random() - 0.5) * len;
                            this.onHexArc(px, py, pz, px + sx * len * 0.6 - sz * side, py + (Math.random() - 0.5) * len * 0.6, pz + sz * len * 0.6 + sx * side, 1);
                        }
                    }
                    if (!tier && !tonguesOn) used = this.placeUnitTube(used, _mouth, _hit, landR, 0, 1);

                    // a fresh attack (not a moment's pause between targets): the breath, once
                    if (!jet.pouring && renderElapsed - jet.pourEnd > JET_START_SOUND_GAP) {
                        audio.play('flame_jet_start', _mouth.x, _mouth.z);
                    }
                    jet.pouring = true;
                    jet.pourEnd = renderElapsed;
                    // the crackle bed: mouth, middle and where it comes down count like burning cells
                    if (!BREATH_MIST[jet.element]) this.jetSoundPoints.push(_mouth.x, _mouth.z, (_mouth.x + _hit.x) * 0.5, (_mouth.z + _hit.z) * 0.5, _hit.x, _hit.z);
                } else {
                    // not pouring: it is still "on" — small tongues curl out of the mouth and rise
                    jet.emit += dt * UNIT_FLAME_IDLE_RATE;
                    while (jet.emit >= 1) {
                        jet.emit -= 1;
                        // a hex breath: sparks of lightning crackle round the mouth instead
                        if (jet.element === 'hex') {
                            const l = 1.2 + Math.random() * 1.6;
                            this.onHexArc?.(_mouth.x, _mouth.y, _mouth.z, _mouth.x + sx * l * 0.5 + (Math.random() - 0.5) * l, _mouth.y + (Math.random() - 0.3) * l, _mouth.z + sz * l * 0.5 + (Math.random() - 0.5) * l, 0.6);
                        } else emitIdleTongue(jet, _mouth, sx, sz);
                    }
                }
            } else {
                jet.emit = 0;
            }
            // the glow on the ground where the flames are coming down right now
            if (jet.landAge < 0.25 && !BREATH_MIST[jet.element]) light ??= { x: jet.landX, y: jet.landY + 2.5, z: jet.landZ };
            // (a hex breath draws no tongues: it is all lightning, above)
            if (a.mesh.visible && jet.element !== 'hex') {
                if (tier) drawJetPuffs(this.puffs, jet, tier.glow);
                else if (tonguesOn) appendJet(this.breathSamples, jet);
            }
        }
        // gone, or dead with its last tongues out
        for (const [key, jet] of this.jets) if (!seen.has(key) || (jet.n === 0 && jet.emit === 0)) this.jets.delete(key);
        for (let i = used; i < this.unitTubes.length; i++) this.unitTubes[i]!.visible = false;
        return light;
    }

    dispose(): void {
        this.clear();
        this.puffs.dispose();
        this.jetLight?.removeFromParent();
        this.tubeGeo.dispose();
        this.tubeMat.dispose();
        this.flameTex.dispose();
        this.group.removeFromParent();
    }

    private spawn(cue: DragonCue): void {
        const dx = cue.x2 - cue.x;
        const dz = cue.z2 - cue.z;
        const len = Math.hypot(dx, dz) || 1;
        const ux = dx / len;
        const uz = dz / len;

        // no model (still loading, or it failed): the fire comes without a dragon
        const root = cloneUnitModel(DRAGON_MODEL_ID) ?? new Group();
        const halfWidth = getUnitVisualHalfWidth(DRAGON_MODEL_ID);
        if (halfWidth > 0) root.scale.setScalar(DRAGON_SPAN / (2 * halfWidth));
        root.visible = false;
        const materials: MeshStandardMaterial[] = [];
        root.traverse((o) => {
            const mesh = o as Mesh;
            if (!mesh.isMesh) return;
            materials.push(...((Array.isArray(mesh.material) ? mesh.material : [mesh.material]) as MeshStandardMaterial[]));
            mesh.frustumCulled = false; // its bounds are the resting pose's
        });
        const fly = instancedSkinOf(DRAGON_MODEL_ID)?.clips.walk;
        const wings = fly ? new AnimationMixer(root) : null;
        if (fly) wings!.clipAction(fly.clip).play();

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
            wings,
            wingPhase: fly ? Math.random() * fly.clip.duration : 0,
            mouthSpawn: root.getObjectByName(MOUTH_NODE_NAME) ?? null,
            tube,
            len,
            ux,
            uz,
            done: false,
            jet: null,
            prevMouth: new Vector3(-Infinity, 0, 0),
        });
    }
}

/** Frees what each dragon has of its own; geometry and textures belong to the unit model. */
function disposeDragon(root: Group): void {
    root.traverse((o) => {
        const mesh = o as SkinnedMesh;
        if (!mesh.isMesh) return;
        for (const m of Array.isArray(mesh.material) ? mesh.material : [mesh.material]) m.dispose();
        if (mesh.isSkinnedMesh) mesh.skeleton.dispose();
    });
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
type Jet = {
    p: Float32Array;
    n: number;
    emit: number;
    cap: number;
    /** sparks: x y z, velocity, age, life (SPARK_STRIDE each), their count, and emission carry */
    s: Float32Array;
    sn: number;
    sparkEmit: number;
    /** a hex breath's lightning along the jet (onHexArc): emission carry-over */
    arcEmit: number;
    /** …its bolts down the whole stream (onHexBolt) */
    boltEmit: number;
    /** chance a tongue that comes down throws up a spark (this frame's tier) */
    landSparks: number;
    /** pouring last frame, and the battle time it last poured (for the start sound) */
    pouring: boolean;
    pourEnd: number;
    /** where its tongues have been coming down (smoothed), and seconds since the last one did — the Ultra glow sits there */
    landX: number;
    landY: number;
    landZ: number;
    landAge: number;
    /** the dragon's breath: its tongues spread out left and right across the path (dirX, dirZ) where they come down */
    dragon: boolean;
    dirX: number;
    dirZ: number;
    /** what it pours (UnitType.breath by its runes): fire and heat look like fire, frost and acid are mist */
    element: 'heat' | 'fire' | 'frost' | 'acid' | 'hex';
    /**
     * a strafing flyer's (the dragon's): one even stream — no puff off the line, none hotter or
     * cooler than its neighbours. The Bull's licking, flickering jet strings into beads when
     * the mouth sweeps past this fast.
     */
    steady: boolean;
    /** the dragon's mouth while it pours: a flame burns there, so the stream visibly starts at it */
    mouthOn: boolean;
    mouthX: number;
    mouthY: number;
    mouthZ: number;
};
const SPARK_STRIDE = 8;

function newJet(cap: number): Jet {
    return {
        p: new Float32Array(JET_MAX * JET_STRIDE),
        n: 0,
        emit: 0,
        cap,
        s: new Float32Array(SPARK_MAX * SPARK_STRIDE),
        sn: 0,
        sparkEmit: 0,
        arcEmit: 0,
        boltEmit: 0,
        landSparks: 0,
        pouring: false,
        pourEnd: -Infinity,
        landX: 0,
        landY: 0,
        landZ: 0,
        landAge: Infinity,
        dragon: false,
        dirX: 0,
        dirZ: 1,
        element: 'fire',
        steady: false,
        mouthOn: false,
        mouthX: 0,
        mouthY: 0,
        mouthZ: 0,
    };
}
const JET_STRIDE = 13;
const J_X = 0, J_Y = 1, J_Z = 2, J_VX = 3, J_VY = 4, J_VZ = 5, J_AGE = 6, J_LIFE = 7, J_SIZE = 8, J_KIND = 9;
/** its flight time, the age it came down at, and a fixed random 0…1 (sprite spin, size jitter) */
const J_FLIGHT = 10, J_GROUNDED = 11, J_RAND = 12;

function jetSlot(jet: Jet): number {
    // full: the oldest makes room
    if (jet.n >= jet.cap || jet.n * JET_STRIDE >= jet.p.length) {
        jet.p.copyWithin(0, JET_STRIDE, jet.n * JET_STRIDE);
        jet.n--;
    }
    return jet.n++ * JET_STRIDE;
}

/** a tongue out of the mouth, arcing down onto a random point of the landing spot */
function emitJetTongue(jet: Jet, mouth: Vector3, land: Vector3, sx: number, sz: number, landR: number, splashR: number, ago = 0, speed3d = 0): void {
    const o = jetSlot(jet);
    // around the jet's line (a triangle distribution: most close to it)
    // — the dragon's (speed3d) evenly over its whole fan
    const side = speed3d > 0 ? (Math.random() * 2 - 1) * landR : (Math.random() - Math.random()) * landR * JET_AIM_SPREAD;
    const along = (Math.random() - Math.random()) * landR * (speed3d > 0 ? 0.1 : 0.3);
    const tx = land.x + sx * along - sz * side;
    const tz = land.z + sz * along + sx * side;
    // a unit's: by the ground it covers; the dragon's (speed3d): by the whole way down from the sky
    const flight = speed3d > 0
        ? Math.max(0.15, Math.hypot(tx - mouth.x, land.y - mouth.y, tz - mouth.z) / speed3d)
        : Math.max(0.15, Math.hypot(tx - mouth.x, tz - mouth.z) / UNIT_FLAME_SPEED);
    const p = jet.p;
    p[o + J_X] = mouth.x;
    p[o + J_Y] = mouth.y;
    p[o + J_Z] = mouth.z;
    p[o + J_VX] = (tx - mouth.x) / flight;
    p[o + J_VZ] = (tz - mouth.z) / flight;
    // straight from the mouth onto the spot, like the strip the sim burns
    p[o + J_VY] = (land.y - mouth.y) / flight;
    p[o + J_AGE] = 0;
    p[o + J_LIFE] = flight + UNIT_FLAME_QUICK_SEC;
    // where it lands it spreads over the splash a little (kept for the landing)
    p[o + J_SIZE] = splashR;
    p[o + J_KIND] = 0;
    p[o + J_FLIGHT] = flight;
    p[o + J_GROUNDED] = -1;
    p[o + J_RAND] = Math.random();
    // left the mouth `ago` seconds back: already that far along
    if (ago > 0) {
        p[o + J_X]! += p[o + J_VX]! * ago;
        p[o + J_Y]! += p[o + J_VY]! * ago;
        p[o + J_Z]! += p[o + J_VZ]! * ago;
        p[o + J_AGE] = ago;
    }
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
    p[o + J_FLIGHT] = 0;
    p[o + J_GROUNDED] = -1;
    p[o + J_RAND] = Math.random();
}

/** move every tongue on: flying ones fall onto the ground and burn there a moment, then go out */
function stepJet(jet: Jet, dt: number): void {
    const p = jet.p;
    let w = 0;
    jet.landAge += dt;
    for (let r = 0; r < jet.n; r++) {
        const o = r * JET_STRIDE;
        const age = p[o + J_AGE]! + dt;
        if (age >= p[o + J_LIFE]!) continue;
        p[o + J_AGE] = age;
        const kind = p[o + J_KIND]!;
        if (kind === 3) {
            // a dragon puff sliding out over the ground, slowing down
            const drag = Math.exp(-DRAGON_SPREAD_DRAG * dt);
            p[o + J_VX]! *= drag;
            p[o + J_VZ]! *= drag;
            p[o + J_X]! += p[o + J_VX]! * dt;
            p[o + J_Z]! += p[o + J_VZ]! * dt;
            p[o + J_Y] = groundHeightAt(p[o + J_X]!, p[o + J_Z]!) + UNIT_FLAME_LIFT;
        } else if (kind !== 1) {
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
                    p[o + J_KIND] = jet.dragon ? 3 : 1;
                    p[o + J_GROUNDED] = age;
                    if (!BREATH_MIST[jet.element] && Math.random() < (jet.dragon ? LANDING_SHARE_DRAGON : LANDING_SHARE_UNIT)) {
                        const vx = p[o + J_VX]!, vz = p[o + J_VZ]!;
                        const k = LANDING_LEAN / Math.max(Math.hypot(vx, p[o + J_VY]!, vz), 1e-3);
                        landings.push({ x: p[o + J_X]!, z: p[o + J_Z]!, leanX: vx * k, leanZ: vz * k, dragon: jet.dragon });
                    }
                    if (jet.dragon) {
                        // on out to the side it came down on (the fan, evenly, becomes the path's whole width), a little on along it
                        const off = (p[o + J_VZ]! * jet.dirX - p[o + J_VX]! * jet.dirZ) * p[o + J_FLIGHT]!;
                        const side = off * (DRAGON_SPREAD / DRAGON_STREAM_R - 1) * DRAGON_SPREAD_DRAG;
                        const fwd = Math.random() * DRAGON_SPREAD * DRAGON_SPREAD_FORWARD * DRAGON_SPREAD_DRAG;
                        p[o + J_VX] = -jet.dirZ * side + jet.dirX * fwd;
                        p[o + J_VZ] = jet.dirX * side + jet.dirZ * fwd;
                    }
                    // the glow follows where the flames really come down (a fresh landing spot: straight there)
                    const k = jet.landAge > 0.3 ? 1 : 0.12;
                    jet.landX += (p[o + J_X]! - jet.landX) * k;
                    jet.landY += (p[o + J_Y]! - jet.landY) * k;
                    jet.landZ += (p[o + J_Z]! - jet.landZ) * k;
                    jet.landAge = 0;
                    if (Math.random() < jet.landSparks) {
                        _spark.set(p[o + J_X]!, p[o + J_Y]!, p[o + J_Z]!);
                        emitSpark(jet, _spark, 0, 6 + Math.random() * 5, 0);
                    }
                    // its time on the ground starts now
                    p[o + J_LIFE] = age + (jet.dragon
                        ? DRAGON_GROUND_SEC * (0.7 + Math.random() * 0.6)
                        : lingers(p[o + J_RAND]!) ? UNIT_FLAME_BURN_SEC * (0.6 + Math.random() * 0.8) : UNIT_FLAME_QUICK_SEC);
                }
            }
        }
        if (w !== r) p.copyWithin(w * JET_STRIDE, o, o + JET_STRIDE);
        w++;
    }
    jet.n = w;
    // sparks: fly, fall, go out on the ground
    const q = jet.s;
    let ws = 0;
    for (let r = 0; r < jet.sn; r++) {
        const o = r * SPARK_STRIDE;
        const age = q[o + 6]! + dt;
        if (age >= q[o + 7]!) continue;
        q[o + 6] = age;
        q[o + 4]! -= SPARK_GRAVITY * dt;
        q[o]! += q[o + 3]! * dt;
        q[o + 1]! += q[o + 4]! * dt;
        q[o + 2]! += q[o + 5]! * dt;
        if (q[o + 1]! < groundHeightAt(q[o]!, q[o + 2]!)) continue;
        if (ws !== r) q.copyWithin(ws * SPARK_STRIDE, o, o + SPARK_STRIDE);
        ws++;
    }
    jet.sn = ws;
}

/** a spark from `at` with a velocity, scattered a little (full: the oldest makes room) */
function emitSpark(jet: Jet, at: Vector3, vx: number, vy: number, vz: number): void {
    const q = jet.s;
    if (jet.sn * SPARK_STRIDE >= q.length) {
        q.copyWithin(0, SPARK_STRIDE, jet.sn * SPARK_STRIDE);
        jet.sn--;
    }
    const o = jet.sn++ * SPARK_STRIDE;
    q[o] = at.x;
    q[o + 1] = at.y;
    q[o + 2] = at.z;
    q[o + 3] = vx + (Math.random() * 2 - 1) * SPARK_SCATTER;
    q[o + 4] = vy + (Math.random() * 2 - 1) * SPARK_SCATTER * 0.5;
    q[o + 5] = vz + (Math.random() * 2 - 1) * SPARK_SCATTER;
    q[o + 6] = 0;
    q[o + 7] = 0.45 + Math.random() * 0.5;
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

/**
 * The new fire look for a jet (flamePuffs): in flight a tongue swells from a small white-yellow
 * puff at the mouth to a big orange one, cooling as it goes; down on the ground it billows on
 * as deep orange-red fire and turns into dark smoke that rises and fades.
 */
/**
 * The dragon's breath: bigger puffs than a unit jet's, hot all the way — yellow most of the way,
 * orange near and on the ground, never dark — that flatten where they hit, race out over the
 * ground and fade to nothing there (`t`: the battle clock, for the flicker). No core glow (hundreds of them over its patch blow the bloom out).
 */
function drawDragonPuffs(puffs: FlamePuffs, jet: Jet, t: number): void {
    if (jet.mouthOn) {
        // the flame in its mouth: where the stream leaves, a bright core and its glow
        const fl = 0.85 + 0.15 * Math.sin(t * 23);
        puffs.fire(jet.mouthX, jet.mouthY, jet.mouthZ, 9 * fl, 0.18, 0.95, t * 3.1);
        puffs.glow(jet.mouthX, jet.mouthY, jet.mouthZ, 10 * fl, 1, 0.62, 0.22, 0.7, t * 2.3);
    }
    const q = jet.s;
    for (let r = 0; r < jet.sn; r++) {
        const o = r * SPARK_STRIDE;
        const u = q[o + 6]! / Math.max(q[o + 7]!, 1e-3);
        puffs.glow(q[o]!, q[o + 1]!, q[o + 2]!, 0.5 * (1 - 0.5 * u), 1, 0.7, 0.28, 1 - u, r * 1.7);
    }
    const p = jet.p;
    for (let r = 0; r < jet.n; r++) {
        const o = r * JET_STRIDE;
        const age = p[o + J_AGE]!;
        const rnd = p[o + J_RAND]!;
        const spin = rnd * 6.283;
        const jitter = 0.85 + rnd * 0.3;
        const x = p[o + J_X]!, y = p[o + J_Y]!, z = p[o + J_Z]!;
        const flick = ((rnd * 13.7) % 1 - 0.5) * 0.2 + Math.sin(age * 17 + rnd * 40) * 0.07;
        if (p[o + J_KIND]! === 0) {
            const u = Math.min(1, age / Math.max(p[o + J_FLIGHT]!, 1e-3));
            // mouth size, twice by a fifth of the way, on to full size by three quarters — then a
            // little wider over the last stretch (the spread happens on the ground)
            // bigger at the mouth than a unit's, so the stream is seen leaving it (not appearing mid-air)
            const m = PUFF_MOUTH * DRAGON_PUFF_SCALE * 1.6;
            const w = u < 0.75 ? 0 : (u - 0.75) / 0.25;
            const size =
                (u < 0.2
                    ? m + m * (u / 0.2)
                    : u < 0.75
                      ? 2 * m + (DRAGON_PUFF_END - 2 * m) * ((u - 0.2) / 0.55)
                      : DRAGON_PUFF_END + (DRAGON_PUFF_WIDE - DRAGON_PUFF_END) * w * w) * jitter;
            // bright: yellow for the first half, then through orange to the ground fire's red-orange
            const heat = Math.min(0.56, Math.max(0.2, (u < 0.5 ? 0.2 + u * 0.1 : 0.25 + (u - 0.5) * 0.6) + flick * Math.min(1, u * 5)));
            // the last stretch is thinner, so it doesn't paint a solid sheet
            // and it flattens over the last stretch, so it meets the ground as a disc, not a ball
            puffs.fire(x, y, z, size, heat, 1 - 0.4 * w, spin, 0.7 * w * w);
            continue;
        }
        // on the ground: the splash rolling out low over it, red-orange like the ground fire, fading away (no soot)
        const g = p[o + J_GROUNDED]!;
        const b = Math.min(1, (age - g) / Math.max(p[o + J_LIFE]! - g, 1e-3));
        // from the size it landed with it opens out as it rolls over the patch
        const size = (DRAGON_PUFF_WIDE + (DRAGON_PUFF_GROUND - DRAGON_PUFF_WIDE) * Math.min(1, b * 3)) * jitter;
        // the ground fire's red-orange (the bull's flame near its end, before it darkens): with
        // its rim drawn cooler (EDGE_COOL) it reaches dark red at most, never the black
        const heat = Math.min(0.66, Math.max(0.52, 0.58 + 0.08 * b + flick));
        // lying on the ground, fading out as it rolls
        // flat on the ground at once (it was already flattening on the way down)
        puffs.fire(x, y, z, size, heat, 0.6 * (1 - b) * (1 - b * 0.5), spin, Math.min(1, 0.7 + b * 4));
    }
}

/** frost's, acid's and a hex's breath: a coloured mist with a glowing core instead of fire (null: fire) */
type BreathMist = { mist: readonly [number, number, number]; hot: readonly [number, number, number]; glow: readonly [number, number, number] };
const BREATH_MIST: Record<Jet['element'], BreathMist | null> = {
    heat: null,
    fire: null,
    frost: { mist: [0.72, 0.86, 1.0], hot: [0.95, 0.98, 1.0], glow: [0.3, 0.6, 1.0] },
    acid: { mist: [0.38, 0.72, 0.12], hot: [0.75, 1.0, 0.35], glow: [0.35, 0.95, 0.1] },
    // a hex: the hexed units' electric cyan (and lightning crackling along it: onHexArc)
    hex: { mist: [0.35, 0.7, 1.0], hot: [0.85, 0.97, 1.0], glow: [0.25, 0.65, 1.0] },
};

/**
 * A frost or acid jet: the same tongues as fire, drawn as mist — bright near the mouth, its own
 * colour on the way, settling as a cloud that spreads and thins on the ground.
 */
function drawMistJet(puffs: FlamePuffs, jet: Jet, m: BreathMist, glow: boolean): void {
    const p = jet.p;
    for (let r = 0; r < jet.n; r++) {
        const o = r * JET_STRIDE;
        const kind = p[o + J_KIND]!;
        const age = p[o + J_AGE]!;
        const rnd = p[o + J_RAND]!;
        const spin = rnd * 6.283;
        const jitter = 0.85 + rnd * 0.3;
        const x = p[o + J_X]!, y = p[o + J_Y]!, z = p[o + J_Z]!;
        if (kind === 2) {
            const u = age / Math.max(p[o + J_LIFE]!, 1e-3);
            puffs.mist(x, y, z, IDLE_LICK_SIZE * IDLE_LICK_ELEMENT * (1 - 0.5 * u) * jitter, m.mist[0], m.mist[1], m.mist[2], 0.7 * (1 - u), spin);
            continue;
        }
        const landWidth = p[o + J_SIZE]!;
        const flightEnd = PUFF_FLIGHT_END + landWidth * 0.6;
        if (kind === 0) {
            const u = Math.min(1, age / Math.max(p[o + J_FLIGHT]!, 1e-3));
            // a thin veil round the spray (IceTrailFx crystals / drops carry the look): narrow, faint
            const size = (PUFF_MOUTH + (flightEnd - PUFF_MOUTH) * u) * jitter * MIST_JET_SIZE;
            // white-hot at the mouth, its own colour by a third of the way
            const h = Math.min(1, u * 3);
            puffs.mist(
                x, y, z, size,
                m.hot[0] + (m.mist[0] - m.hot[0]) * h,
                m.hot[1] + (m.mist[1] - m.hot[1]) * h,
                m.hot[2] + (m.mist[2] - m.hot[2]) * h,
                (0.75 - 0.25 * u) * MIST_JET_ALPHA, spin,
            );
            if (glow && u < 0.7) puffs.glow(x, y, z, size * 0.7, m.glow[0], m.glow[1], m.glow[2], 0.22 * (1 - u / 0.7), spin + 2.1);
            continue;
        }
        // on the ground: a cloud that spreads, rises a little and thins away
        const g = p[o + J_GROUNDED]!;
        const b = Math.min(1, (age - g) / Math.max(p[o + J_LIFE]! - g, 1e-3));
        const size = flightEnd * PUFF_GROUND * (1 + 0.8 * b) * jitter * MIST_JET_SIZE;
        puffs.mist(x, y + b * 1.2, z, size, m.mist[0], m.mist[1], m.mist[2], 0.55 * (1 - b) * (1 - b) * MIST_JET_ALPHA, spin);
    }
}

function drawJetPuffs(puffs: FlamePuffs, jet: Jet, glow: boolean): void {
    const mist = BREATH_MIST[jet.element];
    const q = jet.s;
    for (let r = 0; r < jet.sn; r++) {
        const o = r * SPARK_STRIDE;
        const u = q[o + 6]! / Math.max(q[o + 7]!, 1e-3);
        if (mist) puffs.glow(q[o]!, q[o + 1]!, q[o + 2]!, 0.5 * (1 - 0.5 * u), mist.glow[0], mist.glow[1], mist.glow[2], 1 - u, r * 1.7);
        else puffs.glow(q[o]!, q[o + 1]!, q[o + 2]!, 0.5 * (1 - 0.5 * u), 1, 0.7, 0.28, 1 - u, r * 1.7);
    }
    if (mist) {
        drawMistJet(puffs, jet, mist, glow);
        return;
    }
    const p = jet.p;
    for (let r = 0; r < jet.n; r++) {
        const o = r * JET_STRIDE;
        const kind = p[o + J_KIND]!;
        const age = p[o + J_AGE]!;
        const rnd = p[o + J_RAND]!;
        const spin = rnd * 6.283;
        const jitter = 0.85 + rnd * 0.3;
        const x = p[o + J_X]!, y = p[o + J_Y]!, z = p[o + J_Z]!;
        if (kind === 2) {
            // an idle lick: small, rising, fading
            const u = age / Math.max(p[o + J_LIFE]!, 1e-3);
            puffs.fire(x, y, z, IDLE_LICK_SIZE * (jet.element === 'fire' ? IDLE_LICK_ELEMENT : 1) * (1 - 0.5 * u) * jitter, 0.15 + 0.6 * u, 1 - u, spin);
            continue;
        }
        const landWidth = p[o + J_SIZE]!;
        const flightEnd = PUFF_FLIGHT_END + landWidth * 0.6;
        if (kind === 0) {
            const u = Math.min(1, age / Math.max(p[o + J_FLIGHT]!, 1e-3));
            // mouth size, twice as big by a fifth of the way, held to halfway, swells to full size by 80% and holds it to the ground
            const mid = PUFF_MOUTH * 2;
            const base = u < 0.2 ? PUFF_MOUTH + (mid - PUFF_MOUTH) * (u / 0.2) : mid;
            const f = u < 0.5 ? 0 : Math.min(1, (u - 0.5) / 0.3);
            const flare = f * f * (3 - 2 * f);
            const size = (base + Math.max(0, flightEnd - mid) * flare) * jitter;
            // off the line on its own side (fixed per puff), more as it swells
            const wobble = jet.steady ? 0 : PUFF_WOBBLE;
            const off = (rnd - 0.5) * 2 * size * wobble;
            const vx = p[o + J_VX]!, vz = p[o + J_VZ]!;
            const vl = Math.hypot(vx, vz) || 1;
            const lift = ((rnd * 7.13) % 1 - 0.5) * size * wobble;
            // a fifth bright yellow, orange most of the way, dark only in the last stretch
            const baseHeat = u < 0.2 ? u * 1.25 : u < 0.85 ? 0.25 + (u - 0.2) * 0.6 : 0.64 + (u - 0.85) * 1.6;
            // the orange stretch flickers: each puff hotter or cooler than its neighbours (fixed), and
            // pulsing as it flies — yellow flares and deep-orange licks mixed in, none at the mouth or the end
            const zone = u < 0.2 ? u / 0.2 : u < 0.8 ? 1 : Math.max(0, (0.95 - u) / 0.15);
            const flick = jet.steady ? 0 : ((rnd * 13.7) % 1 - 0.5) * 0.24 + Math.sin(age * 17 + rnd * 40) * 0.08;
            const heat = Math.min(1, Math.max(0, baseHeat + flick * zone));
            // the last 30% of the way it starts to thin out, arriving half see-through (then fades on the ground)
            const fu = u < 0.7 ? 0 : (u - 0.7) / 0.3;
            const alpha = 1 - PUFF_LAND_FADE * fu * fu * (3 - 2 * fu);
            puffs.fire(x - (vz / vl) * off, y + lift, z + (vx / vl) * off, size, heat, alpha, spin);
            // the orange core along the jet's line: glowing while it is orange, gone where it turns dark
            if (glow && u < 0.8) puffs.glow(x, y, z, size * 0.75, 1, 0.55, 0.15, 0.2 * (1 - u / 0.8), spin + 2.1);
            continue;
        }
        // on the ground: fire that cools to dark red and black, smoke taking over
        const g = p[o + J_GROUNDED]!;
        const b = Math.min(1, (age - g) / Math.max(p[o + J_LIFE]! - g, 1e-3));
        const groundSize = flightEnd * PUFF_GROUND * (1 + 0.4 * b) * jitter;
        const fade = (1 - PUFF_LAND_FADE) * (1 - b) * (1 - b) * (1 - b);
        if (!lingers(rnd)) {
            // most go out where they come down
            puffs.fire(x, y, z, groundSize, 0.82 + 0.16 * b, fade, spin);
            continue;
        }
        // the few that stay rise and drift off as they fade, thinning out instead of piling up
        const drift = b * 2.5;
        const dx = Math.cos(rnd * 40) * drift;
        const dz = Math.sin(rnd * 40) * drift;
        puffs.fire(x + dx, y + b * 4, z + dz, groundSize, 0.82 + 0.16 * b, fade, spin);
        if (b > 0.35) {
            const s = (b - 0.35) / 0.65;
            puffs.smoke(x + dx, y + 1 + s * 5, z + dz, groundSize * (1 + 0.8 * s), 0, 0.3 * Math.sin(s * Math.PI), spin + 1.7);
        }
    }
}
