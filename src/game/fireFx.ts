import { Color, NormalBlending, PointLight, type Scene } from 'three';
import { groundSupportAt } from './map';
import type { HazardField } from './fire';
import { prefs, type BloomQuality, type FireVfxQuality } from './prefs';
import type { Particles } from './effects';
import { boltTipWorldOffset, SoftParticlePool } from './effects';
import { FlameRenderer, type BreathTongueSample } from './flameRenderer';
import type { JetLanding } from './dragonFx';
import { GroundFlames } from './groundFlames';
import { fireHeatLeft } from './map';
import type { Actor, Projectile, SimEvent } from './sim';
import { getUnitVisualHeight } from './unitModels';

export type { BreathTongueSample };

function usesTongues(q: FireVfxQuality): boolean {
    return q === 'medium' || q === 'high' || q === 'ultra';
}

/** Tongue / fire-light HDR scale when bloom is active (1 = authored look). */
function bloomFireGain(bloom: BloomQuality): number {
    if (bloom === 'high') return 0.32;
    if (bloom === 'ultra') return 0.27;
    return 1;
}

/** True when flame tongues are drawn (medium/high fire VFX). */
export function fireUsesTongues(q: FireVfxQuality = prefs().fireVfx): boolean {
    return usesTongues(q);
}

/** medium and up read the full-resolution patch texture; low / off the half-resolution one */
export function fireGroundPatchesFine(q: FireVfxQuality = prefs().fireVfx): boolean {
    return q !== 'low' && q !== 'off';
}

/** How long a muzzle flame burns (s) — a flash, not a torch. */
const MUZZLE_FLAME_S = 0.09;
/** Flame size on a burning stone, per unit of the stone's own mesh scale. */
const STONE_FLAME_SIZE = 2.6;
/** …never smaller than this, or a small rock's flame reads as a spark. */
const STONE_FLAME_MIN = 1.2;
/** How far behind the rock (× its scale) the flame is anchored. */
const STONE_FLAME_LAG = 0.5;
/** new fire (groundFlames): flames a burning stone in its bucket starts per second, their height and life (× a ground flame's) */
const BUCKET_FLAMES_PER_S = 5;
const BUCKET_FLAME_H = 1.5;
const BUCKET_FLAME_LIFE = 0.35;
/** …and behind a flying one (a full-size ball; a pebble fewer, smaller) */
const STONE_TRAIL_FLAMES_PER_S = 24;
const STONE_TRAIL_FLAME_H = 2;
const STONE_TRAIL_FLAME_LIFE = 0.25;

const ORANGE_EMBER = 0xff6a18;
const ORANGE_CORE = 0xffd040;
const ORANGE_HOT = 0xff2200;
const ORANGE_SPARK = 0xff5510;
/** embers off a dying fire, most per puff (all of the board's fires together) */
const EMBER_BUDGET = 6;
const LIGHT_ORANGE = new Color(0xff7a28);

/**
 * Smoke over burning ground: the Stronghold chimney's smoke (a soft particle pool) — thin,
 * see-through wisps from random burning spots, rising super slowly and calmly, swelling as they
 * go, pitch black, gone after about 12 s. Per burning spot per second, no more
 * than `maxRate` for the whole blaze. High / ultra only.
 */
const SMOKE_TIER: Partial<Record<FireVfxQuality, { perCell: number; maxRate: number }>> = {
    high: { perCell: 0.08, maxRate: 18 },
    ultra: { perCell: 0.1, maxRate: 24 },
};
const SMOKE_MAX = 320;
/** ultra: extra fire lights on the fire's other big patches (see FireFx.placeUltraLights) */
const ULTRA_FIRE_LIGHTS = 4;
const ULTRA_LIGHT_COLOR = 0xff5c1c;
/** burning cells are gathered into squares this wide to find the big patches */
const ULTRA_LIGHT_CELL = 12;
/** no two fire lights closer than this */
const ULTRA_LIGHT_GAP = 16;
/**
 * High / ultra: the sparks over burning ground and the bursts where fire lands, drawn as
 * little flying flames (the flame tongues' look) instead of round dots. Per tier: rising
 * sparks every `period` s from up to `cells` burning spots, `per` each; `burst` per landing.
 */
const FLAME_SPARK_TIER: Partial<Record<FireVfxQuality, { period: number; cells: number; per: number; burst: number }>> = {
    high: { period: 0.14, cells: 32, per: 2, burst: 14 },
    ultra: { period: 0.14, cells: 48, per: 3, burst: 22 },
};
const FLAME_SPARK_MAX = 900;
/** x y z, vx vy vz, age, life, size, rnd */
const FS_STRIDE = 10;
/** flame sparks drift up like embers on the fire's heat (no falling back like drops), slowed by the air */
const FLAME_SPARK_LIFT = 0.6;
const FLAME_SPARK_DRAG = 1.8;

/**
 * Fire VFX — visual only (may use Math.random). The burning ground itself is the ground
 * shader's fire patches; on top: high / ultra flames, flame sparks and calm smoke, low a few round
 * sparks, and on every level but off one fire light and flames on burning units.
 */
export class FireFx {
    private quality: FireVfxQuality = prefs().fireVfx;
    private bloomGain = 1;
    private emitAcc = 0;
    /** a fire dying down: the clock of its last embers' puff */
    private emberAcc = 0;
    private burnAcc = 0;
    private readonly flames: FlameRenderer;
    /** high / ultra: flames licking up out of the burning ground */
    private readonly groundFlames: GroundFlames;

    /** a small flame licking up off a weapon carrying fire (a rune's idle look); only with the new fire (high / ultra) */
    idleFlame(x: number, y: number, z: number, height: number, life: number): void {
        if (this.groundFlames.active) this.groundFlames.airborne(x, y, z, height, life);
    }
    /** smoke over burning ground (SMOKE_TIER): the Stronghold chimney's soft smoke */
    private readonly smoke: SoftParticlePool;
    private smokeEmit = 0;
    /** flying flame sparks (FLAME_SPARK_TIER) and their per-frame draw list for the flame renderer */
    private readonly flameSparks = new Float32Array(FLAME_SPARK_MAX * FS_STRIDE);
    private flameSparkN = 0;
    private flameSparkAcc = 0;
    private readonly flameSparkDraw = new Float32Array(FLAME_SPARK_MAX * 5);
    /** ONE shared flickering light on the biggest blaze (medium/high tiers) */
    private readonly fireLight: PointLight;
    /**
     * Ultra: more lights low over the fire's other big patches, so it lights up everything
     * around it (units in and near it, trees, buildings, the ground) from below in a flickering
     * orange — not just one blaze. Made only on ultra (each light costs every lit pixel a little).
     */
    private ultraLights: PointLight[] = [];
    private readonly lightBuckets = new Map<number, { n: number; x: number; z: number }>();
    private readonly scene: Scene;
    private lightTime = 0;
    private readonly tipScratch: BreathTongueSample[] = [];
    /**
     * Short-lived flame tongues on the projectile-tip pool: muzzle flashes ({@link UnitType.muzzleFlame})
     * and shell detonations ({@link UnitType.impactBlast}). `d` = lean (omit = upright); the size
     * swells over the first `rise` of the life, then shrinks to nothing.
     */
    private readonly flashes: {
        x: number; y: number; z: number;
        d: { x: number; y: number; z: number } | null;
        scale: number; born: number; life: number; rise: number;
    }[] = [];

    /** the flashes' clock (s): game time, so they stand still in a pause and follow the battle speed */
    private flashClock = 0;

    constructor(
        private readonly particles: Particles,
        scene: Scene,
    ) {
        this.flames = new FlameRenderer(scene);
        this.flames.setQuality(this.quality);
        this.groundFlames = new GroundFlames(scene);
        this.groundFlames.setQuality(this.quality);
        this.smoke = new SoftParticlePool(scene, {
            blending: NormalBlending,
            size: 6,
            depthWrite: false,
            renderOrder: 1,
            opacity: 0.85,
            maxParticles: SMOKE_MAX,
            gravity: 0,
            drag: 0.28,
            lateralDrag: 4.5,
            maxLateralSpeed: 0.22,
            fadeStart: 0.07,
            // comes up faint and already wide: small and black at once read as ink dots on the grass
            fadeIn: 0.22,
            sizeBirthScale: 0.6,
            sizeBirthPhase: 0.15,
            sizeGrowth: 2.2,
            dissolveSpread: 0.75,
        });
        // castShadow stays off: a shadow-casting point light re-renders the
        // scene 6× (cube map) — not worth it for a top-down view.
        // Keep visible always (intensity 0 when idle): toggling visibility mid-
        // battle forces every MeshStandardMaterial to recompile for the new
        // point-light count — a multi-hundred-ms hitch on first blaze.
        this.scene = scene;
        this.fireLight = new PointLight(0xff7a28, 0, 46, 1.6);
        this.fireLight.visible = true;
        scene.add(this.fireLight);
        this.setUltraLights(this.quality === 'ultra');
    }

    setQuality(q: FireVfxQuality): void {
        this.quality = q;
        if (!FLAME_SPARK_TIER[q]) {
            this.flameSparkN = 0;
            this.flames.setSparks(this.flameSparkDraw, 0);
        }
        this.flames.setQuality(q);
        this.groundFlames.setQuality(q);
        if (!usesTongues(q)) this.fireLight.intensity = 0;
        this.setUltraLights(q === 'ultra');
    }

    /** add / drop the ultra fire lights (a settings change: lit materials recompile once) */
    private setUltraLights(on: boolean): void {
        if (on && this.ultraLights.length === 0) {
            for (let i = 0; i < ULTRA_FIRE_LIGHTS; i++) {
                const l = new PointLight(ULTRA_LIGHT_COLOR, 0, 26, 1.6);
                this.scene.add(l);
                this.ultraLights.push(l);
            }
        } else if (!on && this.ultraLights.length > 0) {
            for (const l of this.ultraLights) {
                l.removeFromParent();
                l.dispose();
            }
            this.ultraLights = [];
        }
    }

    /** Keep fire readable under selective bloom (tongues + shared point light). */
    setBloomComp(bloom: BloomQuality): void {
        this.bloomGain = bloomFireGain(bloom);
        this.flames.setBloomGain(this.bloomGain);
    }

    /**
     * A gun's muzzle flash: not the arrow's one trailing streak but a short star — a long tongue
     * along the shot and two shorter ones fanned out to the sides, all at full size at once and
     * gone within a blink. Big flashes (a tank's) burn a little longer.
     */
    muzzleFlash(x: number, y: number, z: number, dx: number, dy: number, dz: number, scale: number): void {
        if (!usesTongues(this.quality)) return;
        const born = this.flashClock;
        const life = MUZZLE_FLAME_S * (scale > 1.5 ? 1.8 : 1);
        const out = 0.3 * scale; // the flash's body sits just past the muzzle
        const fx = x + dx * out, fy = y + dy * out, fz = z + dz * out;
        this.flashes.push({ x: fx, y: fy, z: fz, d: { x: dx, y: dy, z: dz }, scale: scale * 1.15, born, life, rise: 0 });
        // the side tongues: the shot's direction turned ±60° about the vertical
        const flat = Math.hypot(dx, dz) || 1;
        for (const sgn of [-1, 1]) {
            const c = Math.cos(1.05), s = Math.sin(1.05) * sgn;
            const sx = (dx * c - dz * s) / flat, sz = (dx * s + dz * c) / flat;
            this.flashes.push({ x: fx, y: fy, z: fz, d: { x: sx, y: 0.2, z: sz }, scale: scale * 0.55, born, life: life * 0.8, rise: 0 });
        }
    }

    /**
     * A shell's detonation: a crown of big upright tongues around the blast and a tall one in the
     * middle, flaring up in the first moment and dying down over about half a second.
     */
    impactFlames(x: number, y: number, z: number, radius: number): void {
        if (!usesTongues(this.quality)) return;
        const born = this.flashClock;
        const s = Math.max(1, radius / 2);
        this.flashes.push({ x, y: y + 0.3 * s, z, d: null, scale: 4.2 * s, born, life: 0.55, rise: 0.12 });
        const ring = 6;
        for (let i = 0; i < ring; i++) {
            const a = (i / ring) * Math.PI * 2 + Math.random() * 0.4;
            const r = radius * (0.35 + Math.random() * 0.25);
            const ox = Math.cos(a), oz = Math.sin(a);
            // each leans outward, away from the blast
            this.flashes.push({
                x: x + ox * r, y: y + 0.2 * s, z: z + oz * r,
                d: { x: ox, y: 0.6, z: oz },
                scale: (2.2 + Math.random() * 1.2) * s, born: born + Math.random() * 0.06,
                life: 0.38 + Math.random() * 0.2, rise: 0.15,
            });
        }
    }

    /** a flame licking up a burning building's wall or roof (high / ultra, like the ground's); (nx, nz) = the way out from it */
    wallFlame(x: number, y: number, z: number, nx: number, nz: number, heat: number): void {
        this.groundFlames.wall(x, y, z, nx, nz, heat);
    }

    /** drop continuous fire VFX (call when the battle ends — flames are battle-only) */
    clear(): void {
        this.flashes.length = 0;
        this.flames.clear();
        this.groundFlames.clear();
        this.smoke.clear();
        this.smokeEmit = 0;
        this.flameSparkN = 0;
        this.flames.setSparks(this.flameSparkDraw, 0);
        this.emitAcc = 0;
        this.fireLight.intensity = 0;
        for (const l of this.ultraLights) l.intensity = 0;
    }

    /** ground flames thrown up where the dragon's and the bulls' streams came down this frame */
    splashFlames(landings: readonly JetLanding[]): void {
        for (const l of landings) this.groundFlames.splash(l.x, l.z, l.leanX, l.leanZ, l.dragon);
    }

    /** Dragon breath column samples for this frame (scenery high/ultra). */
    setBreathTongues(samples: readonly BreathTongueSample[]): void {
        this.flames.setBreathTongues(samples);
    }

    /** Tip flames on lit arrows / ballista bolts this frame. */
    setProjectileTips(samples: readonly BreathTongueSample[]): void {
        this.flames.setProjectileTips(samples);
    }

    /**
     * One flame per lit projectile: at the tip of a fire arrow / ballista bolt,
     * and wrapped around a burning stone (the mortar's pitch-soaked shot — a
     * rock shows nothing by itself, so the flame is what makes the fire it
     * leaves on the ground believable). Cleared when the projectile hits or
     * expires (TTL ≈ 3s).
     */
    /** flashClock at the last syncProjectileTips (paces the stones' new flames) */
    private tipSyncAt = 0;
    private readonly stoneSeeds = new WeakMap<Projectile, number>();
    /** a flying stone's own steady flicker phase (render-only) */
    private stoneSeed(p: Projectile): number {
        let s = this.stoneSeeds.get(p);
        if (s === undefined) this.stoneSeeds.set(p, (s = Math.random()));
        return s;
    }

    /** `loaded`: the first `loadedCount` are burning stones still in their buckets (BattleSim.loadedFireSpots) */
    syncProjectileTips(projectiles: readonly Projectile[], alpha: number, loaded: readonly { x: number; y: number; z: number }[] = [], loadedCount = 0): void {
        this.tipScratch.length = 0;
        if (!usesTongues(this.quality)) {
            this.flames.setProjectileTips(this.tipScratch);
            return;
        }
        const now = this.flashClock;
        for (let i = this.flashes.length - 1; i >= 0; i--) {
            const f = this.flashes[i]!;
            const t = (now - f.born) / f.life;
            if (t >= 1) {
                this.flashes.splice(i, 1);
                continue;
            }
            if (t < 0) continue; // a crown tongue that hasn't lit yet
            const k = f.rise > 0 && t < f.rise ? t / f.rise : Math.sqrt(1 - (t - f.rise) / (1 - f.rise));
            // a tip flame leans along the d it is given (an arrow passes −velocity, a trail); the
            // shot's own direction makes it lick forward, out of the barrel. No d: upright.
            const scale = f.scale * Math.max(0.05, k);
            this.tipScratch.push(f.d ? { x: f.x, y: f.y, z: f.z, scale, dx: f.d.x, dy: f.d.y, dz: f.d.z } : { x: f.x, y: f.y, z: f.z, scale });
        }
        // the new fire (high / ultra: the ground's flames) for stones: short flames that lick up and
        // go out, a few at a time in the bucket, a trail of them left behind a flying stone.
        // Below that, the old tongue on the tip.
        const dt = Math.max(0, now - this.tipSyncAt);
        this.tipSyncAt = now;
        const newFire = this.groundFlames.active;
        // a loaded stone burns in its bucket
        for (let i = 0; i < loadedCount; i++) {
            const l = loaded[i]!;
            if (newFire) {
                if (Math.random() < BUCKET_FLAMES_PER_S * dt) this.groundFlames.airborne(l.x + (Math.random() - 0.5) * 0.6, l.y - 0.3, l.z + (Math.random() - 0.5) * 0.6, BUCKET_FLAME_H, BUCKET_FLAME_LIFE);
            } else this.tipScratch.push({ x: l.x, y: l.y, z: l.z, scale: STONE_FLAME_MIN * 1.3, lean: 0, seed: (i * 0.618) % 1 });
        }
        for (const p of projectiles) {
            if (!p.lit) continue;
            if (newFire && p.style === 'stone' && p.scaleEnd == null && !p.stone?.landed) {
                const size = typeof p.scale === 'number' ? p.scale : 1;
                // more flames for a big ball than a grapeshot pebble (twenty of those fly at once)
                if (Math.random() < STONE_TRAIL_FLAMES_PER_S * Math.min(1, size) * dt) {
                    const x = p.px + (p.x - p.px) * alpha;
                    const y = p.py + (p.y - p.py) * alpha;
                    const z = p.pz + (p.z - p.pz) * alpha;
                    const h = Math.hypot(p.vx, p.vz) || 1;
                    // a lick that trails off backwards (the way it came), as it is left behind
                    this.groundFlames.airborne(x, y - 0.3 * size, z, STONE_TRAIL_FLAME_H * Math.max(0.45, size), STONE_TRAIL_FLAME_LIFE, (-p.vx / h) * 0.5, (-p.vz / h) * 0.5);
                }
                continue;
            }
            const bolt = p.style === 'arrow' || p.style === 'largeArrow';
            // a landed stone has spent its fire on the ground, and the
            // hammerer's swelling blast disc (scaleEnd) is flame already
            const stone =
                p.style === 'stone' && p.scaleEnd == null && !p.stone?.landed;
            if (!bolt && !stone) continue;
            const x = p.px + (p.x - p.px) * alpha;
            const y = p.py + (p.y - p.py) * alpha;
            const z = p.pz + (p.z - p.pz) * alpha;
            let vx = p.vx;
            let vy = p.vy;
            let vz = p.vz;
            const speed = Math.hypot(vx, vy, vz) || 1;
            vx /= speed;
            vy /= speed;
            vz /= speed;
            const size = typeof p.scale === 'number' ? p.scale : 1;
            // bolts: exact tip of the scaled bolt.glb (+Z local × instance
            // scale). Stones: a touch BEHIND the rock, so the rock stays
            // readable inside the flame instead of being swallowed by it.
            const tip = stone
                ? -size * STONE_FLAME_LAG
                : boltTipWorldOffset(p.style === 'largeArrow' ? 'largeArrow' : 'arrow');
            this.tipScratch.push({
                x: x + vx * tip,
                y: y + vy * tip,
                z: z + vz * tip,
                scale: stone
                    ? Math.max(STONE_FLAME_MIN, size * STONE_FLAME_SIZE)
                    : p.style === 'largeArrow'
                      ? 2
                      : 1,
                // −velocity → tip lean mixes this with world-up (~45° back), stones too: straight
                // back it hid in the stone's own trail
                dx: -vx,
                dy: -vy,
                dz: -vz,
                ...(stone ? { seed: this.stoneSeed(p) } : {}),
            });
        }
        this.flames.setProjectileTips(this.tipScratch);
    }

    /** Force flame tongues + lit point light into the compile set (boot / match start). */
    primeForCompile(): void {
        this.flames.primeForCompile();
        this.groundFlames.primeForCompile();
        this.fireLight.intensity = 80;
        this.fireLight.position.set(0, 3, 0);
    }

    /** Places the shared light on the blaze centroid (snapped to a real fire
     *  cell so two separate fires don't light their empty midpoint). */
    private updateFireLight(dt: number, field: HazardField, now: number): void {
        if (!usesTongues(this.quality)) return;
        let total = 0;
        let cx = 0;
        let cz = 0;
        field.forEachFireCell(now, (x, z) => {
            total++;
            cx += x;
            cz += z;
        });
        if (total === 0) {
            this.fireLight.intensity = 0;
            for (const l of this.ultraLights) l.intensity = 0;
            return;
        }
        cx /= total;
        cz /= total;
        let bestX = cx;
        let bestZ = cz;
        let bestD = Infinity;
        field.forEachFireCell(now, (x, z) => {
            const d = (x - cx) * (x - cx) + (z - cz) * (z - cz);
            if (d < bestD) {
                bestD = d;
                bestX = x;
                bestZ = z;
            }
        });
        this.lightTime += dt;
        const t = this.lightTime;
        // two incommensurate sine waves ≈ organic flicker without randomness
        const flicker = 0.82 + 0.12 * Math.sin(t * 11.3) + 0.06 * Math.sin(t * 27.7);
        const size = Math.min(1, total / 24); // small fires glow less
        this.fireLight.color.copy(LIGHT_ORANGE);
        this.fireLight.position.set(bestX, groundSupportAt(bestX, bestZ) + 2.4, bestZ);
        this.fireLight.intensity =
            ((this.quality === 'high' || this.quality === 'ultra') ? 260 : 170) * size * flicker * this.bloomGain;
        this.fireLight.distance = 30 + 26 * size;
        if (this.ultraLights.length > 0) this.placeUltraLights(field, now, bestX, bestZ);
    }

    /**
     * Ultra: the extra lights on the fire's biggest other patches — burning cells gathered into
     * squares of ULTRA_LIGHT_CELL, the fullest ones taken first, none too near one already lit
     * (or the main light). Low over the ground, so they light things from below.
     */
    private placeUltraLights(field: HazardField, now: number, mainX: number, mainZ: number): void {
        const buckets = this.lightBuckets;
        buckets.clear();
        field.forEachFireCell(now, (x, z) => {
            const key = Math.floor(x / ULTRA_LIGHT_CELL) * 4096 + Math.floor(z / ULTRA_LIGHT_CELL);
            let b = buckets.get(key);
            if (!b) {
                b = { n: 0, x: 0, z: 0 };
                buckets.set(key, b);
            }
            b.n++;
            b.x += x;
            b.z += z;
        });
        const list = [...buckets.values()].sort((a, b) => b.n - a.n);
        const taken: { x: number; z: number }[] = [{ x: mainX, z: mainZ }];
        const t = this.lightTime;
        let li = 0;
        for (const b of list) {
            if (li >= this.ultraLights.length) break;
            const x = b.x / b.n;
            const z = b.z / b.n;
            if (taken.some((p) => (p.x - x) ** 2 + (p.z - z) ** 2 < ULTRA_LIGHT_GAP * ULTRA_LIGHT_GAP)) continue;
            taken.push({ x, z });
            const l = this.ultraLights[li]!;
            const flicker = 0.78 + 0.14 * Math.sin(t * (9.1 + li * 1.7) + li * 2.3) + 0.08 * Math.sin(t * (23.3 + li * 3.1));
            const size = Math.min(1, b.n / 10);
            l.position.set(x, groundSupportAt(x, z) + 1.3, z);
            l.intensity = 190 * size * flicker * this.bloomGain;
            l.distance = 18 + 14 * size;
            li++;
        }
        for (; li < this.ultraLights.length; li++) this.ultraLights[li]!.intensity = 0;
    }

    spawnFromEvents(events: readonly SimEvent[]): void {
        if (this.quality === 'off') return;
        const rich = usesTongues(this.quality);
        for (const e of events) {
            if (e.kind !== 'groundFire') continue;
            // high / ultra: the burst is little flames, not round dots
            const sparkTier = FLAME_SPARK_TIER[this.quality];
            if (sparkTier) {
                this.groundFlames.burst(e.x, e.z, e.radius);
                const n = sparkTier.burst + (e.oilCells > 0 ? sparkTier.burst : 0);
                for (let k = 0; k < n; k++) this.emitFlameSpark(e.x, e.y + 0.2, e.z, 2, 2.6, 0.8, 0.55);
                continue;
            }
            // medium: no burst at all; only low throws round sparks
            if (rich) continue;
            const y = e.y + 0.2;
            this.particles.burst(e.x, y, e.z, {
                count: 10,
                color: ORANGE_EMBER,
                speed: 6,
                life: 0.7,
                up: 8,
            });
            this.particles.burst(e.x, y + 0.4, e.z, {
                count: 5,
                color: ORANGE_CORE,
                speed: 4,
                life: 0.45,
                up: 10,
            });
            if (e.oilCells > 0) {
                this.particles.burst(e.x, y + 0.2, e.z, {
                    count: 8,
                    color: ORANGE_HOT,
                    speed: 9,
                    life: 0.9,
                    up: 12,
                });
            }
        }
    }

    /**
     * Flame licks on mechs whose burn DoT is running — the sim already tracks
     * `burnUntil`/`burnDps`, this just makes it visible. Budgeted per tier.
     */
    updateBurningActors(dt: number, actors: readonly Actor[], now: number): void {
        if (this.quality === 'off') return;
        this.burnAcc += dt;
        const maxTier = (this.quality === 'high' || this.quality === 'ultra');
        const period = maxTier ? 0.12 : 0.2;
        if (this.burnAcc < period) return;
        this.burnAcc = 0;
        const burning: Actor[] = [];
        for (const a of actors) {
            if (a.alive && a.burnDps > 0 && a.burnUntil > now) burning.push(a);
        }
        if (burning.length === 0) return;
        const budget = maxTier ? 14 : 8;
        const stride = Math.max(1, Math.ceil(burning.length / budget));
        for (let i = 0; i < burning.length; i += stride) {
            const a = burning[i]!;
            if (a.unit.type.structure) {
                // a building: flames here and there over its walls and roof
                const r = a.unit.type.collisionRadius * 0.7;
                const h = getUnitVisualHeight(a.unit.type.modelId ?? a.unit.type.id) * a.unit.visualHeightScale();
                for (let k = 0; k < (maxTier ? 4 : 2); k++) {
                    const ang = Math.random() * Math.PI * 2;
                    const d = r * Math.sqrt(Math.random());
                    this.particles.burst(a.rx + Math.cos(ang) * d, a.footY + 0.5 + Math.random() * h * 0.6, a.rz + Math.sin(ang) * d, {
                        count: maxTier ? 4 : 3,
                        color: 0xff6a18,
                        speed: 2,
                        life: 0.55,
                        up: 6,
                    });
                }
                continue;
            }
            this.particles.burst(a.rx, a.footY + 0.9, a.rz, {
                count: maxTier ? 3 : 2,
                color: 0xff6a18,
                speed: 1.6,
                life: 0.45,
                up: 5,
            });
            if (maxTier) {
                this.particles.burst(a.rx, a.footY + 1.7, a.rz, {
                    count: 1,
                    color: 0x2c2824,
                    speed: 0.6,
                    life: 1.1,
                    up: 2.2,
                    blood: true,
                });
            }
        }
    }

    /** wisps of smoke off random burning spots, more from those dying down (they smoulder) */
    private updateSmoke(dt: number, field: HazardField | null, now: number): void {
        this.smoke.update(dt);
        const tier = SMOKE_TIER[this.quality];
        if (!tier || !field) {
            this.smokeEmit = 0;
            return;
        }
        let total = 0;
        field.forEachFireCell(now, () => total++);
        this.smokeEmit += dt * Math.min(total * tier.perCell, tier.maxRate);
        const due = Math.floor(this.smokeEmit);
        this.smokeEmit -= due;
        if (due <= 0 || total <= 0) return;
        // which spots: `due` random picks in one pass over the burning ones
        const picks: number[] = [];
        for (let k = 0; k < due; k++) picks.push(Math.floor(Math.random() * total));
        picks.sort((a, b) => a - b);
        let i = 0;
        let k = 0;
        field.forEachFireCell(now, (x, z, _dps, until) => {
            while (k < picks.length && picks[k] === i) {
                k++;
                const left = fireHeatLeft(until, now);
                if (Math.random() > 0.55 + 0.45 * (1 - left)) continue;
                const px = x + (Math.random() - 0.5) * 2;
                const pz = z + (Math.random() - 0.5) * 2;
                this.smoke.burst(px, groundSupportAt(px, pz) + 1.2, pz, {
                    count: 1,
                    // pitch black
                    color: 0x050404,
                    colorEnd: 0x030303,
                    speed: 0.12,
                    life: 11 + Math.random() * 3,
                    up: 0.8,
                    spread: 0.3,
                });
            }
            i++;
        });
    }

    /** one flying flame spark: thrown out at up to `speed`, up at about `up`, for about `life` s */
    private emitFlameSpark(x: number, y: number, z: number, speed: number, up: number, life: number, size: number): void {
        if (this.flameSparkN >= FLAME_SPARK_MAX) return;
        const f = this.flameSparks;
        const o = this.flameSparkN++ * FS_STRIDE;
        const a = Math.random() * Math.PI * 2;
        const v = speed * (0.3 + 0.7 * Math.random());
        f[o] = x;
        f[o + 1] = y;
        f[o + 2] = z;
        f[o + 3] = Math.cos(a) * v;
        f[o + 4] = up * (0.5 + 0.5 * Math.random());
        f[o + 5] = Math.sin(a) * v;
        f[o + 6] = 0;
        f[o + 7] = life * (0.7 + 0.6 * Math.random());
        f[o + 8] = size * (0.7 + 0.6 * Math.random());
        f[o + 9] = Math.random();
    }

    /** move the flame sparks, start new ones over burning spots, hand the flame renderer its list */
    private updateFlameSparks(dt: number, field: HazardField | null, now: number): void {
        const f = this.flameSparks;
        let w = 0;
        for (let r = 0; r < this.flameSparkN; r++) {
            const o = r * FS_STRIDE;
            const age = f[o + 6]! + dt;
            if (age >= f[o + 7]!) continue;
            f[o + 6] = age;
            const drag = Math.exp(-FLAME_SPARK_DRAG * dt);
            f[o + 3]! *= drag;
            f[o + 5]! *= drag;
            f[o + 4] = f[o + 4]! * drag + FLAME_SPARK_LIFT * dt;
            f[o]! += f[o + 3]! * dt;
            f[o + 1]! += f[o + 4]! * dt;
            f[o + 2]! += f[o + 5]! * dt;
            if (w !== r) f.copyWithin(w * FS_STRIDE, o, o + FS_STRIDE);
            w++;
        }
        this.flameSparkN = w;
        const tier = FLAME_SPARK_TIER[this.quality];
        this.flameSparkAcc += dt;
        if (tier && field && this.flameSparkAcc >= tier.period) {
            this.flameSparkAcc = 0;
            let total = 0;
            field.forEachFireCell(now, () => total++);
            const stride = Math.max(1, Math.ceil(total / tier.cells));
            let i = 0;
            let n = 0;
            field.forEachFireCell(now, (x, z) => {
                if (n >= tier.cells || i++ % stride !== 0) return;
                for (let k = 0; k < tier.per; k++) this.emitFlameSpark(x, groundSupportAt(x, z) + 0.15, z, 0.7, 1.8, 0.7, 0.45);
                n++;
            });
        }
        // the draw list: shrinking as they burn out
        const d = this.flameSparkDraw;
        for (let r = 0; r < this.flameSparkN; r++) {
            const o = r * FS_STRIDE;
            const u = f[o + 6]! / f[o + 7]!;
            const q = r * 5;
            d[q] = f[o]!;
            d[q + 1] = f[o + 1]!;
            d[q + 2] = f[o + 2]!;
            d[q + 3] = f[o + 8]! * (1 - u * 0.7);
            d[q + 4] = f[o + 9]!;
        }
        this.flames.setSparks(d, this.flameSparkN);
    }

    /**
     * Where a fire is dying down (its last seconds), a few embers drift up off the glowing
     * ground — slow, small, a handful for the whole board at a time.
     */
    private dyingEmbers(dt: number, field: HazardField, now: number): void {
        if (this.quality === 'low') return;
        this.emberAcc += dt;
        if (this.emberAcc < 0.3) return;
        this.emberAcc = 0;
        let n = 0;
        field.forEachFireCell(now, (x, z, _dps, until) => {
            if (n >= EMBER_BUDGET) return;
            const heat = fireHeatLeft(until, now);
            // only cells nearly out, and only some of them each time
            if (heat <= 0 || heat > 0.45 || Math.random() > 0.35) return;
            this.particles.ember(
                x + (Math.random() - 0.5) * 1.6,
                groundSupportAt(x, z) + 0.1,
                z + (Math.random() - 0.5) * 1.6,
                Math.random() < 0.5 ? 0xff7a2a : 0xffb050,
            );
            n++;
        });
    }

    /** continuous fire visuals on active cells (throttled; visual-only) */
    update(dt: number, field: HazardField | null, now: number): void {
        this.flashClock += dt;
        if (usesTongues(this.quality)) this.flames.update(dt);
        this.groundFlames.update(dt, field, now);
        if (!field || this.quality === 'off') {
            this.fireLight.intensity = 0;
            for (const l of this.ultraLights) l.intensity = 0;
            this.updateFlameSparks(dt, null, now);
            this.updateSmoke(dt, null, now);
            return;
        }
        this.updateFireLight(dt, field, now);
        this.dyingEmbers(dt, field, now);

        const maxTier = (this.quality === 'high' || this.quality === 'ultra');
        const rich = usesTongues(this.quality);

        this.updateSmoke(dt, field, now);
        // high / ultra: the rising sparks are little flames (not round dots)
        if (maxTier) {
            this.updateFlameSparks(dt, field, now);
            return;
        }
        // medium: no sparks; only low throws a few round ones
        if (rich) return;

        this.emitAcc += dt;
        if (this.emitAcc < 0.35) return;
        this.emitAcc = 0;

        const budget = 12;
        let total = 0;
        field.forEachFireCell(now, () => {
            total++;
        });
        if (total === 0) return;

        const stride = Math.max(1, Math.ceil(total / budget));
        // stable subset — rotating phase made sparks hop and felt laggy
        let i = 0;
        let n = 0;
        field.forEachFireCell(now, (x, z) => {
            if (n >= budget) return;
            if (i++ % stride !== 0) return;
            if (((Math.floor(x) + Math.floor(z)) & 1) === 0) return;
            const y = groundSupportAt(x, z) + 0.15;
            this.particles.burst(x, y, z, {
                count: 1,
                color: ORANGE_SPARK,
                speed: 2.5,
                life: 0.55,
                up: 6,
            });
            n++;
        });
    }
}
