import { Color, PointLight, type Scene } from 'three';
import { groundSupportAt } from './map';
import type { HazardField } from './fire';
import { prefs, type BloomQuality, type FireVfxQuality } from './prefs';
import type { Particles } from './effects';
import { boltTipWorldOffset } from './effects';
import { FlameRenderer, type BreathTongueSample } from './flameRenderer';
import { FlamePuffs } from './flamePuffs';
import { fireHeatLeft, fireHotspot } from './map';
import type { Actor, Projectile, SimEvent } from './sim';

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

/** high / ultra draw burning ground as flickering fire patches on the bare ground */
export function fireGroundPatches(q: FireVfxQuality = prefs().fireVfx): boolean {
    return q === 'high' || q === 'ultra';
}

/** How long a muzzle flame burns (s) — a flash, not a torch. */
const MUZZLE_FLAME_S = 0.09;
/** Flame size on a burning stone, per unit of the stone's own mesh scale. */
const STONE_FLAME_SIZE = 2.6;
/** …never smaller than this, or a small rock's flame reads as a spark. */
const STONE_FLAME_MIN = 1.2;
/** How far behind the rock (× its scale) the flame is anchored. */
const STONE_FLAME_LAG = 0.5;

const ORANGE_EMBER = 0xff6a18;
const ORANGE_CORE = 0xffd040;
const ORANGE_HOT = 0xff2200;
const ORANGE_SPARK = 0xff5510;
const LIGHT_ORANGE = new Color(0xff7a28);

/**
 * Smoke over burning ground (flame-puff smoke: dark, see-through, rolling up and drifting):
 * per burning cell per second, no more than `maxRate` for the whole blaze (a big fire smokes
 * more, not cell for cell), at most `max` clouds at once. Off: none.
 */
const SMOKE_TIER: Partial<Record<FireVfxQuality, { perCell: number; maxRate: number; max: number }>> = {
    low: { perCell: 0.06, maxRate: 8, max: 40 },
    medium: { perCell: 0.15, maxRate: 22, max: 100 },
    high: { perCell: 0.16, maxRate: 26, max: 150 },
    ultra: { perCell: 0.22, maxRate: 38, max: 220 },
};
const SMOKE_MAX = 260;
/**
 * Flame puffs over burning ground (high / ultra), the bull's fire puffs: short, rising,
 * yellow to orange — mixed with the flame tongues. Per burning cell per second, so the same
 * density in a small or big fire; `max` at once is only a safety cap for huge blazes.
 */
const GROUND_FLAME_TIER: Partial<Record<FireVfxQuality, { perCell: number; max: number }>> = {
    // off: the ground's fire patches carry it, with flame sparks (FLAME_SPARK_*)
    high: { perCell: 0, max: 120 },
    ultra: { perCell: 0, max: 240 },
};
const GROUND_FLAME_MAX = 240;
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
const GF_STRIDE = 8;
const GROUND_FLAME_LIFE = 0.75;
const GROUND_FLAME_RISE = 1.1;
const SMOKE_LIFE = 3;
const SMOKE_RISE = 2.4;
const SMOKE_SIZE_LOW = 3.5;
const SMOKE_SIZE_TOP = 11;
/** a slow wind it drifts on */
const SMOKE_WIND_X = 0.7;
const SMOKE_WIND_Z = 0.35;
/** x y z, velocity, age, life, scale, shade, random */
const SM_STRIDE = 11;

/**
 * Fire VFX — visual only (may use Math.random). Anchors flames at terrain height.
 * high/medium = instanced tongues + embers + smoke; low = particle bursts only.
 */
export class FireFx {
    private quality: FireVfxQuality = prefs().fireVfx;
    private bloomGain = 1;
    private emitAcc = 0;
    private burnAcc = 0;
    private readonly flames: FlameRenderer;
    /** smoke over burning ground (SMOKE_TIER) */
    private readonly smokePuffs: FlamePuffs;
    private readonly smoke = new Float32Array(SMOKE_MAX * SM_STRIDE);
    private smokeN = 0;
    private smokeEmit = 0;
    /** flame puffs over burning ground: x y z, rise, age, life, size, rnd */
    private readonly groundFlames = new Float32Array(GROUND_FLAME_MAX * GF_STRIDE);
    private groundFlameN = 0;
    private groundFlameEmit = 0;
    /** flying flame sparks (FLAME_SPARK_TIER) and their per-frame draw list for the flame renderer */
    private readonly flameSparks = new Float32Array(FLAME_SPARK_MAX * FS_STRIDE);
    private flameSparkN = 0;
    private flameSparkAcc = 0;
    private readonly flameSparkDraw = new Float32Array(FLAME_SPARK_MAX * 5);
    /** ONE shared flickering light on the biggest blaze (medium/high tiers) */
    private readonly fireLight: PointLight;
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

    constructor(
        private readonly particles: Particles,
        scene: Scene,
    ) {
        this.flames = new FlameRenderer(scene);
        this.flames.setQuality(this.quality);
        this.smokePuffs = new FlamePuffs(scene, GROUND_FLAME_MAX, 1, SMOKE_MAX);
        // castShadow stays off: a shadow-casting point light re-renders the
        // scene 6× (cube map) — not worth it for a top-down view.
        // Keep visible always (intensity 0 when idle): toggling visibility mid-
        // battle forces every MeshStandardMaterial to recompile for the new
        // point-light count — a multi-hundred-ms hitch on first blaze.
        this.fireLight = new PointLight(0xff7a28, 0, 46, 1.6);
        this.fireLight.visible = true;
        scene.add(this.fireLight);
    }

    setQuality(q: FireVfxQuality): void {
        this.quality = q;
        if (!FLAME_SPARK_TIER[q]) {
            this.flameSparkN = 0;
            this.flames.setSparks(this.flameSparkDraw, 0);
        }
        this.flames.setQuality(q);
        if (!usesTongues(q)) this.fireLight.intensity = 0;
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
        const born = performance.now();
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
        const born = performance.now();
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
                scale: (2.2 + Math.random() * 1.2) * s, born: born + Math.random() * 60,
                life: 0.38 + Math.random() * 0.2, rise: 0.15,
            });
        }
    }

    /** drop continuous fire VFX (call when the battle ends — flames are battle-only) */
    clear(): void {
        this.flashes.length = 0;
        this.flames.clear();
        this.smokeN = 0;
        this.smokeEmit = 0;
        this.groundFlameN = 0;
        this.groundFlameEmit = 0;
        this.flameSparkN = 0;
        this.flames.setSparks(this.flameSparkDraw, 0);
        this.smokePuffs.begin();
        this.smokePuffs.end();
        this.emitAcc = 0;
        this.fireLight.intensity = 0;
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
    syncProjectileTips(projectiles: readonly Projectile[], alpha: number): void {
        this.tipScratch.length = 0;
        if (!usesTongues(this.quality)) {
            this.flames.setProjectileTips(this.tipScratch);
            return;
        }
        const now = performance.now();
        for (let i = this.flashes.length - 1; i >= 0; i--) {
            const f = this.flashes[i]!;
            const t = (now - f.born) / (f.life * 1000);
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
        for (const p of projectiles) {
            if (!p.lit) continue;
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
                // −velocity → tip lean mixes this with world-up (~45° back)
                dx: -vx,
                dy: -vy,
                dz: -vz,
            });
        }
        this.flames.setProjectileTips(this.tipScratch);
    }

    /** Force flame tongues + lit point light into the compile set (boot / match start). */
    primeForCompile(): void {
        this.flames.primeForCompile();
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
    }

    spawnFromEvents(events: readonly SimEvent[]): void {
        if (this.quality === 'off') return;
        const maxTier = (this.quality === 'high' || this.quality === 'ultra');
        const rich = usesTongues(this.quality);
        for (const e of events) {
            if (e.kind !== 'groundFire') continue;
            // high / ultra: the burst is little flames, not round dots
            const sparkTier = FLAME_SPARK_TIER[this.quality];
            if (sparkTier) {
                const n = sparkTier.burst + (e.oilCells > 0 ? sparkTier.burst : 0);
                for (let k = 0; k < n; k++) this.emitFlameSpark(e.x, e.y + 0.2, e.z, 2, 2.6, 0.8, 0.55);
                continue;
            }
            if (maxTier) continue;
            const y = e.y + 0.2;
            const count = maxTier ? 40 : rich ? 28 : 10;
            this.particles.burst(e.x, y, e.z, {
                count,
                color: ORANGE_EMBER,
                speed: 6,
                life: 0.7,
                up: 8,
            });
            this.particles.burst(e.x, y + 0.4, e.z, {
                count: maxTier ? 22 : rich ? 14 : 5,
                color: ORANGE_CORE,
                speed: 4,
                life: 0.45,
                up: 10,
            });
            if (e.oilCells > 0) {
                this.particles.burst(e.x, y + 0.2, e.z, {
                    count: maxTier ? 32 : rich ? 20 : 8,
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

    /**
     * Smoke rolling up off burning ground: dark, see-through clouds from random burning cells —
     * more from those dying down (smouldering, a little greyer) — growing as they rise and drift.
     */
    private updateSmoke(dt: number, field: HazardField | null, now: number): void {
        const p = this.smoke;
        let w = 0;
        for (let r = 0; r < this.smokeN; r++) {
            const o = r * SM_STRIDE;
            const age = p[o + 6]! + dt;
            if (age >= p[o + 7]!) continue;
            p[o + 6] = age;
            p[o]! += p[o + 3]! * dt;
            p[o + 1]! += p[o + 4]! * dt;
            p[o + 2]! += p[o + 5]! * dt;
            if (w !== r) p.copyWithin(w * SM_STRIDE, o, o + SM_STRIDE);
            w++;
        }
        this.smokeN = w;
        const tier = SMOKE_TIER[this.quality];
        if (tier && field) {
            let total = 0;
            field.forEachFireCell(now, () => total++);
            const rate = Math.min(total * tier.perCell, tier.maxRate, tier.max / (SMOKE_LIFE * 1.2));
            this.smokeEmit += dt * rate;
            const due = Math.floor(this.smokeEmit);
            this.smokeEmit -= due;
            if (due > 0 && total > 0) {
                // which cells: `due` random picks in one pass over the burning ones
                const picks: number[] = [];
                for (let k = 0; k < due; k++) picks.push(Math.floor(Math.random() * total));
                picks.sort((x, y) => x - y);
                let i = 0;
                let k = 0;
                field.forEachFireCell(now, (x, z, _dps, until) => {
                    while (k < picks.length && picks[k] === i) {
                        k++;
                        const left = fireHeatLeft(until, now);
                        // a cell going out smoulders: it smokes more (skip some of the full-blaze picks)
                        if (Math.random() > 0.55 + 0.45 * (1 - left)) continue;
                        this.emitSmoke(x + (Math.random() - 0.5) * 2, z + (Math.random() - 0.5) * 2, left, tier.max);
                    }
                    i++;
                });
            }

        } else {
            this.smokeEmit = 0;
        }
        const puffs = this.smokePuffs;
        puffs.begin();
        for (let r = 0; r < this.smokeN; r++) {
            const o = r * SM_STRIDE;
            const u = p[o + 6]! / p[o + 7]!;
            const rnd = p[o + 10]!;
            const size = (SMOKE_SIZE_LOW + (SMOKE_SIZE_TOP - SMOKE_SIZE_LOW) * Math.sqrt(u)) * p[o + 8]!;
            const alpha = 0.24 * Math.min(1, u * 6) * (1 - u) * (1 - u) * 1.6;
            puffs.smoke(p[o]!, p[o + 1]!, p[o + 2]!, size, p[o + 9]!, alpha, rnd * 6.283 + u * 0.8);
        }
        const f = this.groundFlames;
        for (let r = 0; r < this.groundFlameN; r++) {
            const o = r * GF_STRIDE;
            const u = f[o + 4]! / f[o + 5]!;
            const rnd = f[o + 7]!;
            // swells quickly, then shrinks a little as it burns out; yellow → orange → dark tip
            const size = f[o + 6]! * (0.55 + 0.45 * Math.min(1, u * 4)) * (1 - 0.35 * u);
            const heat = 0.12 + 0.62 * u + ((rnd * 13.7) % 1 - 0.5) * 0.12;
            const alpha = Math.min(1, u * 8) * (1 - u * u) * 0.85;
            puffs.fire(f[o]!, f[o + 1]!, f[o + 2]!, size, heat, alpha, rnd * 6.283);
        }
        puffs.end();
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

    /** move the ground's flame puffs and start new ones over burning cells (high / ultra) */
    private updateGroundFlames(dt: number, field: HazardField | null, now: number): void {
        const f = this.groundFlames;
        let w = 0;
        for (let r = 0; r < this.groundFlameN; r++) {
            const o = r * GF_STRIDE;
            const age = f[o + 4]! + dt;
            if (age >= f[o + 5]!) continue;
            f[o + 4] = age;
            f[o + 1]! += f[o + 3]! * dt;
            if (w !== r) f.copyWithin(w * GF_STRIDE, o, o + GF_STRIDE);
            w++;
        }
        this.groundFlameN = w;
        const tier = GROUND_FLAME_TIER[this.quality];
        if (!tier || !field) {
            this.groundFlameEmit = 0;
            return;
        }
        let total = 0;
        field.forEachFireCell(now, () => total++);
        const rate = Math.min(total * tier.perCell, tier.max / GROUND_FLAME_LIFE);
        this.groundFlameEmit += dt * rate;
        const due = Math.floor(this.groundFlameEmit);
        this.groundFlameEmit -= due;
        if (due <= 0 || total <= 0) return;
        const picks: number[] = [];
        for (let k = 0; k < due; k++) picks.push(Math.floor(Math.random() * total));
        picks.sort((a, b) => a - b);
        let i = 0;
        let k = 0;
        field.forEachFireCell(now, (x, z, _dps, until) => {
            while (k < picks.length && picks[k] === i) {
                k++;
                const left = fireHeatLeft(until, now);
                if (left < 0.3) continue;
                // more of them in the hot spots, few where it cools
                const hot = fireHotspot(x, z, now);
                if (Math.random() > 0.35 + 0.65 * hot) continue;
                if (this.groundFlameN >= tier.max) continue;
                const o = this.groundFlameN++ * GF_STRIDE;
                const px = x + (Math.random() - 0.5) * 2;
                const pz = z + (Math.random() - 0.5) * 2;
                f[o] = px;
                f[o + 1] = groundSupportAt(px, pz) + 0.25;
                f[o + 2] = pz;
                f[o + 3] = GROUND_FLAME_RISE * (0.7 + Math.random() * 0.6);
                f[o + 4] = 0;
                f[o + 5] = GROUND_FLAME_LIFE * (0.7 + Math.random() * 0.6) * (0.6 + 0.4 * left);
                f[o + 6] = (1.5 + Math.random() * 1.1) * (0.7 + 0.3 * left);
                f[o + 7] = Math.random();
            }
            i++;
        });
    }

    private emitSmoke(x: number, z: number, left: number, cap: number): void {
        if (this.smokeN >= cap) {
            this.smoke.copyWithin(0, SM_STRIDE, this.smokeN * SM_STRIDE);
            this.smokeN--;
        }
        const o = this.smokeN++ * SM_STRIDE;
        const p = this.smoke;
        p[o] = x;
        p[o + 1] = groundSupportAt(x, z) + 1.6;
        p[o + 2] = z;
        p[o + 3] = SMOKE_WIND_X * (0.6 + Math.random() * 0.8) + (Math.random() - 0.5) * 0.6;
        p[o + 4] = SMOKE_RISE * (0.75 + Math.random() * 0.5);
        p[o + 5] = SMOKE_WIND_Z * (0.6 + Math.random() * 0.8) + (Math.random() - 0.5) * 0.6;
        p[o + 6] = 0;
        p[o + 7] = SMOKE_LIFE * (0.8 + Math.random() * 0.4);
        p[o + 8] = 0.8 + Math.random() * 0.4;
        // translucent wisps: a dark grey over a full blaze, lighter grey where it smoulders
        p[o + 9] = 0.2 + 0.35 * (1 - left);
        p[o + 10] = Math.random();
    }

    /** continuous fire visuals on active cells (throttled; visual-only) */
    update(dt: number, field: HazardField | null, now: number): void {
        if (usesTongues(this.quality)) this.flames.update(dt, field, now);
        if (!field || this.quality === 'off') {
            this.fireLight.intensity = 0;
            this.updateFlameSparks(dt, null, now);
            this.updateGroundFlames(dt, null, now);
            this.updateSmoke(dt, null, now);
            return;
        }
        this.updateFireLight(dt, field, now);

        const maxTier = (this.quality === 'high' || this.quality === 'ultra');
        const rich = usesTongues(this.quality);

        this.updateGroundFlames(dt, field, now);
        this.updateSmoke(dt, field, now);
        // high / ultra: the rising sparks are little flames (not round dots)
        if (maxTier) {
            this.updateFlameSparks(dt, field, now);
            return;
        }

        this.emitAcc += dt;
        const period = rich ? 0.22 : 0.35;
        if (this.emitAcc < period) return;
        this.emitAcc = 0;

        const budget = rich ? 20 : 12;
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
            if (this.quality === 'low' && ((Math.floor(x) + Math.floor(z)) & 1) === 0) return;
            const y = groundSupportAt(x, z) + 0.15;
            this.particles.burst(x, y, z, {
                count: rich ? 3 : 1,
                color: ORANGE_SPARK,
                speed: 2.5,
                life: 0.55,
                up: 6,
            });
            n++;
        });
    }
}
