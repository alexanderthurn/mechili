/**
 * Visual-only Stronghold forge chimney — layered white heat, yellow embers,
 * and charcoal smoke from the GLB `Flag` socket ({@link strongholdFlagAnchorWorld}).
 */
import { AdditiveBlending, NormalBlending, Vector3, type Object3D, type Scene } from 'three';
import { SoftParticlePool } from './effects';
import { instancedSkinSmokeWorld } from './instancedSkin';
import { instancedSkinOf } from './unitModels';
import { strongholdFlagAnchorWorld } from './strongholdFlags';
import { hasAbility, type Unit } from './units';

export type ForgeGlowMode = 'off' | 'ready';

const CHIMNEY_LIFT = 0.5;
const SPAWN_JITTER = 0.28;

/** Derive spark intensity from oven contents + unlocked spell pool. */
/**
 * Runes in a complete oven → chimney glows; incomplete trays stay quiet.
 */
export function forgeGlowMode(willBake: boolean): ForgeGlowMode {
    return willBake ? 'ready' : 'off';
}

type ChimneyPreset = {
    up: number;
    heatCount: number;
    emberCount: number;
    waitMin: number;
    waitMax: number;
};

const READY: ChimneyPreset = {
    up: 2.5,
    heatCount: 3,
    emberCount: 4,
    waitMin: 0.28,
    waitMax: 0.48,
};

/**
 * How a puff looks. The Stronghold's forge: white-hot core, embers, smoke from black to pale.
 * A unit's own chimneys pass their own (no hot core, darker smoke — see the STACK looks).
 */
type PuffLook = {
    /** white-hot air at the mouth */
    heat: boolean;
    /** ember flecks per puff (plus a brighter pair when > 0) */
    embers: number;
    /** smoke billows per puff, and their colour at birth → aloft */
    smoke: number;
    smokeFrom: number;
    smokeTo: number;
};
const FORGE_LOOK: PuffLook = { heat: true, embers: READY.emberCount, smoke: 5, smokeFrom: 0x080604, smokeTo: 0xd4d0c8 };
/** a unit's chimney while it idles: a wisp of dark grey now and then (a tenth of the firing plume's smoke) */
const STACK_IDLE_LOOK: PuffLook = { heat: false, embers: 0, smoke: 1, smokeFrom: 0x3a3632, smokeTo: 0x2a2623 };
/** while it pours fire: thick, nearly black all the way up */
const STACK_FIRING_LOOK: PuffLook = { heat: false, embers: 0, smoke: 5, smokeFrom: 0x0c0a08, smokeTo: 0x16130f };

/** Three-layer chimney plume — no gravity, soft sprites only. */
class ForgeChimney {
    /** pale hot air at the mouth */
    private readonly heat: SoftParticlePool;
    /** gold ember flecks */
    private readonly embers: SoftParticlePool;
    /** charcoal + gray smoke billows */
    private readonly smoke: SoftParticlePool;

    constructor(scene: Scene) {
        this.heat = new SoftParticlePool(scene, {
            blending: AdditiveBlending,
            size: 2.6,
            depthWrite: false,
            renderOrder: 2,
            opacity: 0.72,
            maxParticles: 64,
            gravity: 0,
            drag: 0.75,
            fadeStart: 0.22,
            sizeGrowth: 0.12,
            dissolveSpread: 0.35,
        });
        this.embers = new SoftParticlePool(scene, {
            blending: AdditiveBlending,
            size: 1.5,
            depthWrite: false,
            renderOrder: 3,
            maxParticles: 96,
            gravity: 0,
            drag: 0.9,
            fadeStart: 0.18,
            sizeGrowth: 0.06,
            dissolveSpread: 0.55,
        });
        this.smoke = new SoftParticlePool(scene, {
            blending: NormalBlending,
            size: 2.4,
            depthWrite: false,
            renderOrder: 1,
            opacity: 0.48,
            maxParticles: 128,
            gravity: 0,
            drag: 0.28,
            lateralDrag: 4.5,
            maxLateralSpeed: 0.22,
            fadeStart: 0.07,
            sizeBirthScale: 0.12,
            sizeBirthPhase: 0.1,
            sizeGrowth: 2.2,
            dissolveSpread: 0.75,
        });
    }

    puff(x: number, y: number, z: number, look: PuffLook = FORGE_LOOK): void {
        const p = READY;
        const up = p.up;

        // white / cream heat column — tight, short-lived
        if (look.heat) this.heat.burst(x, y, z, {
            count: p.heatCount,
            color: 0xfff6ea,
            speed: 0.28,
            life: 1.6,
            up: up * 1.05,
            spread: 0.2,
        });
        if (look.heat) this.heat.burst(x, y, z, {
            count: 1,
            color: 0xffffff,
            speed: 0.18,
            life: 1.1,
            up: up * 0.95,
            spread: 0.12,
        });

        // yellow-orange embers, with a brighter second burst on top
        if (look.embers > 0) this.embers.burst(x, y, z, {
            count: look.embers,
            color: 0xffd040,
            speed: 0.55,
            life: 2.4,
            up: up * 1.15,
            spread: 0.38,
        });
        if (look.embers > 0) this.embers.burst(x, y, z, {
            count: 2,
            color: 0xffee88,
            speed: 0.35,
            life: 1.8,
            up: up * 1.25,
            spread: 0.28,
        });

        // smoke — pinhole at mouth → full column → wide gray billow → dissolve aloft
        this.smoke.burst(x, y, z, {
            count: look.smoke,
            color: look.smokeFrom,
            colorEnd: look.smokeTo,
            speed: 0.14,
            life: 8.5,
            up,
            spread: 0.04,
        });
        if (look.heat) this.smoke.burst(x, y, z, {
            count: 2,
            color: 0x141210,
            colorEnd: 0xe8e4dc,
            speed: 0.1,
            life: 7.0,
            up: up * 0.92,
            spread: 0.03,
        });
    }

    update(dt: number): void {
        this.smoke.update(dt);
        this.heat.update(dt);
        this.embers.update(dt);
    }
}

/** a unit's own chimneys (InstancedSkinData.smokes): seconds between puffs, idle and while it pours fire */
const STACK_WAIT_IDLE: readonly [number, number] = [1.75, 2.75];
const STACK_WAIT_FIRING: readonly [number, number] = [0.16, 0.26];
const _stack = new Vector3();

export class ForgeFx {
    private readonly puffWait = new Map<number, number>();
    /** per unit chimney: seconds to its next puff */
    private readonly stackWait = new Map<string, number>();
    private chimney: ForgeChimney | null = null;

    ensure(scene: Scene): void {
        if (!this.chimney) this.chimney = new ForgeChimney(scene);
    }

    update(
        dt: number,
        _timeSeconds: number,
        targets: readonly { unit: Unit; mode: ForgeGlowMode }[],
        scene: Scene,
    ): void {
        this.ensure(scene);
        const chimney = this.chimney!;

        const seen = new Set<number>();
        for (const { unit, mode } of targets) {
            if (!hasAbility(unit.type, 'forge') || unit.destroyed) continue;
            seen.add(unit.id);

            if (mode === 'off') {
                this.puffWait.delete(unit.id);
                continue;
            }

            const preset = READY;
            let wait = this.puffWait.get(unit.id) ?? 0;
            wait -= dt;
            if (wait <= 0) {
                const anchor = strongholdFlagAnchorWorld(unit);
                chimney.puff(
                    anchor.x + (Math.random() - 0.5) * SPAWN_JITTER,
                    anchor.y + CHIMNEY_LIFT,
                    anchor.z + (Math.random() - 0.5) * SPAWN_JITTER,
                );
                wait = preset.waitMin + Math.random() * (preset.waitMax - preset.waitMin);
            }
            this.puffWait.set(unit.id, wait);
        }

        for (const id of [...this.puffWait.keys()]) {
            if (!seen.has(id)) this.puffWait.delete(id);
        }

        chimney.update(dt);
    }

    /**
     * Units with chimneys on their model (`Smoke…` nodes — the Brazen Bull's pipes) puff the
     * Stronghold's chimney smoke from the same pools: a lazy plume all the time (it is "on"),
     * thick and fast while it pours fire. `stacks`: the live ones this frame (battle: the sim's
     * actors; deployment: the visible units' members), each with a stable key. Call before
     * {@link update} (which ages the particles) each frame.
     */
    updateUnitStacks(
        dt: number,
        stacks: readonly { key: string; mesh: Object3D; typeId: string; firing: boolean }[],
        scene: Scene,
    ): void {
        this.ensure(scene);
        const chimney = this.chimney!;
        const seen = new Set<string>();
        for (const u of stacks) {
            if (!u.mesh.visible) continue;
            const skin = instancedSkinOf(u.typeId);
            const n = skin?.smokes?.length ?? 0;
            if (!skin || n === 0) continue;
            const [lo, hi] = u.firing ? STACK_WAIT_FIRING : STACK_WAIT_IDLE;
            for (let i = 0; i < n; i++) {
                const key = `${u.key}:${i}`;
                seen.add(key);
                let wait = (this.stackWait.get(key) ?? Math.random() * hi) - dt;
                // firing starts: don't sit out a long idle wait
                if (wait > hi) wait = Math.random() * hi;
                if (wait <= 0 && instancedSkinSmokeWorld(u.mesh, skin, i, _stack)) {
                    chimney.puff(_stack.x, _stack.y, _stack.z, u.firing ? STACK_FIRING_LOOK : STACK_IDLE_LOOK);
                    wait = lo + Math.random() * (hi - lo);
                }
                this.stackWait.set(key, wait);
            }
        }
        for (const key of [...this.stackWait.keys()]) if (!seen.has(key)) this.stackWait.delete(key);
    }
}
