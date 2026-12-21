import {
    Color,
    DynamicDrawUsage,
    InstancedBufferAttribute,
    InstancedMesh,
    Matrix4,
    type BufferAttribute,
    type Group,
    type MeshStandardMaterial,
    type Object3D,
    type Scene,
} from 'three';
import { HORDE_COLOR, LEVEL_TINT_COLORS, applyLevelTintColor, levelTintMultiplier } from './colors';
import {
    attachInstancedWingFlap,
    preserveCrowWingFlap,
    randomWingPhase,
    setCrowWingPhase,
    setCrowWingRate,
    setCrowWingRest,
    setCrowWingBodyRoll,
    setupCrowWingInstanceAttributes,
    swapCrowWingPhase,
    swapCrowWingRate,
    swapCrowWingRest,
    swapCrowWingBodyRoll,
    updateCrowWingFlap,
} from './crowWingFlap';
import {
    getUnitInstanceAsset,
    hasUnitInstanceAsset,
    isStructureModel,
    usesWingFlapModel,
    wingFlapOf,
    type InstancePart,
} from './unitModels';
import { attachBuildingSnow } from './buildingSnow';
import {
    attachInstancedSkin,
    flagInstancedSkinUpload,
    freezeInstancedSkin,
    registerInstancedSkinProxy,
    setupInstancedSkinAttributes,
    writeInstancedSkin,
    type InstancedSkinData,
} from './instancedSkin';
import { prefs, type Prefs } from './prefs';
import { ESCORT_COLOR, ESCORT_PULSE_RATE } from './escort';
import type { BattleTeam, BattleTint } from './units';

/** Max mechs per (type × team × alive|dead) pool — cheat spam still fits. */
const POOL_CAPACITY = 4096;

const HIDE = new Matrix4().makeScale(0, 0, 0);
const _matrix = new Matrix4();
const _color = new Color();
const _base = new Color();
const _levelMul = new Color();

type PoolKey = string; // `${typeId}:${team}:alive|dead`

interface Pool {
    parts: InstancedMesh[];
    /** dense list of proxy groups currently in this pool */
    owners: Group[];
    /** GPU-skinned model: baked clips, clip state written per instance in {@link UnitInstanceRenderer.sync} */
    skin?: InstancedSkinData;
}

interface PoolMeta {
    key: PoolKey;
    index: number;
    typeId: string;
    team: BattleTeam;
    life: 'alive' | 'dead';
}

/**
 * Alive / dead InstancedMesh pools for static GLB units. Proxies stay as empty
 * Groups so the sim can keep writing transforms; this layer mirrors them into
 * shared draw calls each frame.
 *
 * Level tint rides `instanceColor` per mech, NOT a material per level: one
 * pool serves every veterancy, so pools stay at (type × team × alive|dead)
 * instead of multiplying by nine levels. Battle FX tints multiply on top of
 * the level hue in the same channel — see {@link UnitInstanceRenderer.setTint}.
 */
/** how dark a unit burned to death is drawn (× its colour) */
const CHARRED_SHADE = 0.12;
/** drowned (BattleSim.kill): a cold, bluish body */
const DROWNED_TINT = new Color(0.55, 0.75, 1.15);
/** killed frozen solid (BattleSim.kill): rimed over, pale ice-blue */
const FROZEN_CORPSE_TINT = new Color(0.95, 1.3, 1.85);
/** eaten by acid (BattleSim.kill): a dark, sickly green husk */
const ACID_CORPSE_TINT = new Color(0.3, 0.48, 0.16);

/** a unit's own body colour (UnitInstanceRenderer.setBodyTint), folded into its instance colour */
function mulBodyTint(c: Color, proxy: Group): void {
    const t = proxy.userData.bodyTint as readonly [number, number, number] | undefined;
    if (!t) return;
    c.r *= t[0];
    c.g *= t[1];
    c.b *= t[2];
}

export class UnitInstanceRenderer {
    private readonly pools = new Map<PoolKey, Pool>();
    private readonly ownerPool = new WeakMap<Group, PoolMeta>();
    private readonly scene: Scene;
    private needsColor = false;

    constructor(scene: Scene) {
        this.scene = scene;
    }

    /** True when this mech should render via instances (static GLB, not FBX). */
    static canInstance(typeId: string): boolean {
        return hasUnitInstanceAsset(typeId);
    }

    register(proxy: Group, typeId: string, team: BattleTeam): void {
        if (this.ownerPool.has(proxy)) return;
        proxy.userData.instanced = true;
        proxy.userData.levelTintLevel = 1;
        this.moveTo(proxy, typeId, team, 'alive');
    }

    /** Tip / rubble: leave the alive pool and park the current pose in dead. */
    setDead(proxy: Group): void {
        const meta = this.ownerPool.get(proxy);
        if (!meta || meta.life === 'dead') return;
        // every death path lands here — one without a death clip (a crush) must not keep running
        freezeInstancedSkin(proxy);
        this.removeFromPool(meta);
        this.moveTo(proxy, meta.typeId, meta.team, 'dead');
        // Hammer pancakes stay drawn even when the "render dead units" pref is off
        proxy.visible = prefs().renderDeadUnits || !!proxy.userData.hammerCrushed;
        const next = this.ownerPool.get(proxy);
        if (next) this.writeMatrix(proxy, this.pools.get(next.key)!, next.index);
    }

    /** Round reset: wreck → living formation again. */
    setAlive(proxy: Group): void {
        delete proxy.userData.charred;
        delete proxy.userData.drowned;
        delete proxy.userData.frozenCorpse;
        delete proxy.userData.acidCorpse;
        const meta = this.ownerPool.get(proxy);
        if (!meta || meta.life === 'alive') return;
        this.removeFromPool(meta);
        proxy.visible = true;
        this.moveTo(proxy, meta.typeId, meta.team, 'alive');
    }

    unregister(proxy: Group): void {
        const meta = this.ownerPool.get(proxy);
        if (!meta) return;
        this.removeFromPool(meta);
        this.ownerPool.delete(proxy);
        delete proxy.userData.instanced;
    }

    unregisterUnit(unit: { members: { mesh: Group }[] }): void {
        for (const m of unit.members) this.unregister(m.mesh);
    }

/**
     * Move an instanced mech into another team's pool (battle convert).
     * No-op when already on that team or not instanced.
     */
    ensureTeam(proxy: Group, team: BattleTeam): void {
        const meta = this.ownerPool.get(proxy);
        if (!meta || meta.team === team) return;
        this.removeFromPool(meta);
        this.moveTo(proxy, meta.typeId, team, meta.life);
        const next = this.ownerPool.get(proxy);
        if (next) this.writeMatrix(proxy, this.pools.get(next.key)!, next.index);
    }

    /**
     * Battle tint via per-instance color (multiplies the level-tinted material).
     * Golden / debuff / acid / burn / spawning override; `normal` restores white multiply.
     */
    setTint(
        proxy: Group,
        tint: BattleTint,
        timeSeconds: number,
        debuffStacks = 1,
        spawnProgress = 0,
    ): void {
        const meta = this.ownerPool.get(proxy);
        if (!meta) return;
        const pool = this.pools.get(meta.key);
        if (!pool) return;

        proxy.userData.battleTintKind = tint;

        if (tint === 'golden') {
            // solid gold: multiply hard enough to wash the skin out to bright,
            // saturated gold; the pulse swings the whole body's glow
            const pulse = 1.0 + Math.sin(timeSeconds * 4.5) * 0.45;
            _color.setRGB(pulse * 2.6, pulse * 1.75, 0.0);
        } else if (tint === 'converting') {
            // Held by a conversion ray: a cool wash here, the real read is the added glow below
            const k = 0.3 + 0.4 * Math.min(1, spawnProgress);
            _color.setRGB(1 - 0.35 * k, 1 + 0.25 * k, 1 + 0.45 * k);
        } else if (tint === 'hex') {
            // Hard binary on/off cyan flicker
            const on = Math.sin(timeSeconds * 14) >= 0;
            if (on) _color.setRGB(0.45, 1.6, 3.0);
            else _color.setRGB(0.2, 0.45, 0.7);
        } else if (tint === 'debuff') {
            const t = timeSeconds * 7;
            const amp = Math.min(1, 0.55 + debuffStacks * 0.2);
            _color.setRGB(
                (0.55 + 0.45 * Math.sin(t)) * amp,
                (0.15 + 0.25 * Math.sin(t + 2.4)) * amp,
                (0.45 + 0.4 * Math.sin(t + 4.8)) * amp,
            );
        } else if (tint === 'frozen') {
            // rimed solid: pale ice-blue, washed bright
            _color.setRGB(1.05, 1.55, 2.3);
        } else if (tint === 'chill') {
            _color.setRGB(0.85, 1.1, 1.45);
        } else if (tint === 'acid') {
            const t = timeSeconds * 5.5;
            const pulse = 0.5 + 0.5 * Math.sin(t);
            const g = 0.55 + 0.35 * Math.sin(t + 1.2);
            _color.setRGB(0.35 + pulse * 0.25, 1.1 + g * 0.5, 0.2 + pulse * 0.15);
        } else if (tint === 'burn') {
            const t = timeSeconds * 6.2;
            const pulse = 0.5 + 0.5 * Math.sin(t);
            const flicker = 0.5 + 0.5 * Math.sin(t * 2.1 + 0.7);
            _color.setRGB(1.6 + pulse * 0.6, 0.35 + flicker * 0.45, 0.05);
        } else if (tint === 'escort') {
            // brightened a little; the glow below carries it (dark skins stay dark under a multiply)
            const pulse = 0.5 + 0.5 * Math.sin(timeSeconds * ESCORT_PULSE_RATE);
            _color.setRGB(1 + 0.25 * pulse, 1 + 0.45 * pulse, 1 + 0.2 * pulse);
        } else if (tint === 'spawning') {
            const pulse = 0.5 + 0.5 * Math.sin(timeSeconds * 6.5);
            const g = 0.45 + spawnProgress * 0.35 + pulse * 0.1;
            _color.setRGB(g, g, g * 1.05);
        } else {
            _color.setRGB(1, 1, 1);
        }

        // Level hue and battle FX share one per-instance colour, so the FX
        // multiplies the veterancy tint rather than erasing it.
        levelTintMultiplier(_levelMul, levelOf(proxy));
        _color.r *= _levelMul.r;
        _color.g *= _levelMul.g;
        _color.b *= _levelMul.b;
        mulBodyTint(_color, proxy);

        // (runs for every unit every battle frame: most hold their colour — no upload then)
        let recolored = false;
        for (const mesh of pool.parts) if (writeColor(mesh, meta.index, _color)) recolored = true;
        if (recolored) this.needsColor = true;

        // Added light, so it shows on dark skins too (multiplying a dark texture stays dark).
        // Conversion: cyan-white at the beam's rhythm, from a glimmer to a blaze as it nears flipping.
        if (tint === 'converting') {
            const flick = 0.5 + 0.5 * Math.sin(timeSeconds * 10);
            const k = (0.3 + 0.7 * flick) * (0.35 + 0.95 * Math.min(1, spawnProgress));
            _glow.setRGB(0.3 * k, 0.8 * k, 1.0 * k);
        } else if (tint === 'escort') {
            // the escort's colour (escort.ts ESCORT_COLOR), pulsing from a glimmer to a glow
            const k = 0.12 + 0.5 * (0.5 + 0.5 * Math.sin(timeSeconds * ESCORT_PULSE_RATE));
            _glow.setHex(ESCORT_COLOR).multiplyScalar(k);
        } else {
            _glow.setRGB(0, 0, 0);
        }
        for (const mesh of pool.parts) writeGlow(mesh, meta.index, _glow);
    }

    /**
     * A body colour of its own on top of the level hue and the battle tints — the dragon dyed by
     * its breath's rune. `rgb` null = none. A colour write only when it changes.
     */
    setBodyTint(proxy: Group, rgb: readonly [number, number, number] | null): void {
        const was = proxy.userData.bodyTint as readonly [number, number, number] | undefined;
        if ((was ?? null) === rgb) return;
        proxy.userData.bodyTint = rgb ?? undefined;
        const meta = this.ownerPool.get(proxy);
        if (!meta) return;
        const pool = this.pools.get(meta.key);
        if (!pool) return;
        // in battle the tint is rewritten every frame with it folded in; between battles here
        if (typeof proxy.userData.battleTintKind === 'string' && proxy.userData.battleTintKind !== 'normal') return;
        this.writeLevelColor(proxy, pool, meta.index);
    }

    /** Veterancy hue for one mech — a colour write, no pool move. */
    setLevelTint(proxy: Group, level: number): void {
        const clamped = Math.max(1, Math.min(LEVEL_TINT_COLORS.length - 1, level | 0));
        if (proxy.userData.levelTintLevel === clamped) return;
        proxy.userData.levelTintLevel = clamped;
        const meta = this.ownerPool.get(proxy);
        if (!meta) return;
        const pool = this.pools.get(meta.key);
        if (pool) this.writeLevelColor(proxy, pool, meta.index);
    }

    /**
     * Write the level hue into this instance's colour. Battle FX overwrite it
     * within the frame (setTint runs every frame in combat) and fold it back in.
     */
    private writeLevelColor(proxy: Group, pool: Pool, index: number): void {
        levelTintMultiplier(_color, levelOf(proxy));
        mulBodyTint(_color, proxy);
        // burned to death (BattleSim.kill): a black husk
        if (proxy.userData.charred) _color.multiplyScalar(CHARRED_SHADE);
        else if (proxy.userData.drowned) _color.multiply(DROWNED_TINT);
        else if (proxy.userData.frozenCorpse) _color.multiply(FROZEN_CORPSE_TINT);
        else if (proxy.userData.acidCorpse) _color.multiply(ACID_CORPSE_TINT);
        for (const mesh of pool.parts) {
            mesh.setColorAt(index, _color);
            if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
        }
        this.needsColor = true;
    }

    /** Push proxy world matrices into every alive/dead InstancedMesh. */
    sync(dtSeconds = 0, wingFlapActive = true): void {
        if (dtSeconds > 0 && wingFlapActive) updateCrowWingFlap(dtSeconds);
        // (wrecks hidden by the pref: their proxies are invisible, writeMatrix hides them;
        // hammer pancakes stay visible via proxy.visible)
        for (const pool of this.pools.values()) {
            if (pool.skin) this.syncSkin(pool, pool.skin);
            const n = pool.owners.length;
            // a slot whose matrix is unchanged is not written: a pool standing still (wrecks,
            // a deployed army) is not uploaded again
            for (let i = 0; i < n; i++) {
                const proxy = pool.owners[i]!;
                const meta = this.ownerPool.get(proxy);
                this.writeMatrix(proxy, pool, i, meta?.typeId);
            }
            for (const mesh of pool.parts) {
                mesh.count = n;
                if (this.needsColor && mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
                limitUploads(mesh, n);
            }
        }
        this.needsColor = false;
    }

    /** Mirror each mech's clip state into its slot; upload only when something changed. */
    private syncSkin(pool: Pool, skin: InstancedSkinData): void {
        for (const mesh of pool.parts) {
            let changed = false;
            for (let i = 0; i < pool.owners.length; i++) {
                if (writeInstancedSkin(mesh, i, pool.owners[i]!, skin)) changed = true;
            }
            if (changed) flagInstancedSkinUpload(mesh, pool.owners.length);
        }
    }

    dispose(): void {
        for (const pool of this.pools.values()) {
            for (const mesh of pool.parts) {
                this.scene.remove(mesh);
                mesh.dispose();
            }
        }
        this.pools.clear();
    }

    /** Compact pool breakdown for the debug overlay / clipboard dump. */
    debugSnapshot(): { pools: number; instances: number; lines: string[] } {
        const showDead = prefs().renderDeadUnits;
        const lines: string[] = [];
        let instances = 0;
        for (const [key, pool] of [...this.pools.entries()].sort(([a], [b]) => a.localeCompare(b))) {
            const n = pool.owners.length;
            if (n === 0) continue;
            const drawn = key.endsWith(':dead') && !showDead ? 0 : n;
            instances += drawn;
            lines.push(
                `  ${key}  n=${n}` +
                    (drawn !== n ? `  drawn=0` : '') +
                    `  parts=${pool.parts.length}`,
            );
        }
        return { pools: lines.length, instances, lines };
    }

    /** Live-apply the shadows pref to every pool (and new pools pick it up). */
    applyShadowPref(tier: Prefs['shadows'] = prefs().shadows): void {
        for (const [key, pool] of this.pools) {
            const typeId = key.split(':')[0]!;
            const cast = unitShadowCast(typeId, tier);
            for (const mesh of pool.parts) mesh.castShadow = cast;
        }
    }

    /** Show/hide wreck proxies when the render-dead pref flips mid-match. */
    applyDeadPref(show: boolean = prefs().renderDeadUnits): void {
        for (const [key, pool] of this.pools) {
            if (!key.endsWith(':dead')) continue;
            for (const owner of pool.owners) {
                owner.visible = show || !!owner.userData.hammerCrushed;
            }
            for (const mesh of pool.parts) {
                // Always keep pool capacity; writeMatrix HIDEs non-visible wrecks.
                // Zeroing count here used to wipe hammer pancakes entirely.
                mesh.count = pool.owners.length;
                mesh.instanceMatrix.needsUpdate = true;
            }
            for (let i = 0; i < pool.owners.length; i++) {
                const proxy = pool.owners[i]!;
                const meta = this.ownerPool.get(proxy);
                this.writeMatrix(proxy, pool, i, meta?.typeId);
            }
        }
    }

    private moveTo(
        proxy: Group,
        typeId: string,
        team: BattleTeam,
        life: 'alive' | 'dead',
    ): void {
        const pool = this.pool(typeId, team, life);
        if (pool.owners.length >= POOL_CAPACITY) {
            console.warn(`[unitInstances] pool full for ${typeId}/${team}/${life}`);
            return;
        }
        const index = pool.owners.length;
        pool.owners.push(proxy);
        for (const mesh of pool.parts) writeGlow(mesh, index, _glow.setRGB(0, 0, 0));
        if (pool.skin) registerInstancedSkinProxy(proxy);
        if (usesWingFlapModel(typeId)) {
            const phase =
                typeof proxy.userData.wingPhase === 'number'
                    ? proxy.userData.wingPhase
                    : randomWingPhase();
            proxy.userData.wingPhase = phase;
            proxy.userData.wingFlapRate = 0;
            proxy.userData.wingRest = 0;
            for (const mesh of pool.parts) {
                setCrowWingPhase(mesh, index, phase);
                setCrowWingRate(mesh, index, 0);
                setCrowWingRest(mesh, index, 0);
                setCrowWingBodyRoll(mesh, index, 0);
            }
        }
        this.ownerPool.set(proxy, {
            key: poolKey(typeId, team, life),
            index,
            typeId,
            team,
            life,
        });
        for (const mesh of pool.parts) {
            mesh.count = pool.owners.length;
            // a new slot past the last sync's upload range (a kill or a buy between sync and
            // the draw): this frame's uploads go whole again
            fullUploads(mesh);
        }
        this.writeLevelColor(proxy, pool, index);
    }

    private removeFromPool(meta: PoolMeta): void {
        const pool = this.pools.get(meta.key);
        if (!pool) return;
        const last = pool.owners.length - 1;
        const lastOwner = pool.owners[last]!;
        if (meta.index !== last) {
            pool.owners[meta.index] = lastOwner;
            const lastMeta = this.ownerPool.get(lastOwner);
            if (lastMeta) {
                lastMeta.index = meta.index;
                this.ownerPool.set(lastOwner, lastMeta);
            }
            for (const mesh of pool.parts) {
                mesh.getMatrixAt(last, _matrix);
                mesh.setMatrixAt(meta.index, _matrix);
                copyGlow(mesh, last, meta.index);
                if (mesh.instanceColor) {
                    mesh.getColorAt(last, _color);
                    mesh.setColorAt(meta.index, _color);
                }
                if (usesWingFlapModel(meta.typeId)) {
                    swapCrowWingPhase(mesh, last, meta.index);
                    swapCrowWingRate(mesh, last, meta.index);
                    swapCrowWingRest(mesh, last, meta.index);
                    swapCrowWingBodyRoll(mesh, last, meta.index);
                }
            }
        }
        pool.owners.pop();
        for (const mesh of pool.parts) {
            mesh.count = pool.owners.length;
            mesh.instanceMatrix.needsUpdate = true;
            if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
        }
    }

    /** writes the slot's matrix; false: it held that matrix already (nothing to upload) */
    private writeMatrix(proxy: Group, pool: Pool, index: number, typeId?: string): boolean {
        let m = HIDE;
        if (isRenderable(proxy)) {
            proxy.updateWorldMatrix(true, false);
            m = proxy.matrixWorld;
        }
        // every part holds the same matrix: the first one tells whether it changed
        const have = pool.parts[0]?.instanceMatrix.array;
        const e = m.elements;
        let changed = !have;
        for (let k = 0, o = index * 16; !changed && k < 16; k++) {
            if (have![o + k] !== Math.fround(e[k]!)) changed = true;
        }
        if (changed) {
            for (const mesh of pool.parts) {
                mesh.setMatrixAt(index, m);
                // (whoever writes — sync, setDead, applyDeadPref — the slot goes up)
                mesh.instanceMatrix.needsUpdate = true;
            }
        }
        if (typeId && usesWingFlapModel(typeId)) {
            const rate = typeof proxy.userData.wingFlapRate === 'number' ? proxy.userData.wingFlapRate : 0;
            const rest = typeof proxy.userData.wingRest === 'number' ? proxy.userData.wingRest : 0;
            const roll = proxy.rotation.z;
            for (const mesh of pool.parts) {
                setCrowWingRate(mesh, index, rate);
                setCrowWingRest(mesh, index, rest);
                setCrowWingBodyRoll(mesh, index, roll);
            }
        }
        return changed;
    }

    private pool(typeId: string, team: BattleTeam, life: 'alive' | 'dead'): Pool {
        const key = poolKey(typeId, team, life);
        let pool = this.pools.get(key);
        if (pool) return pool;

        const asset = getUnitInstanceAsset(typeId);
        if (!asset) throw new Error(`[unitInstances] no asset for ${typeId}`);

        const parts = asset.parts.map((part) => makeInstanced(part, typeId, team));
        for (const mesh of parts) this.scene.add(mesh);
        pool = { parts, owners: [], skin: asset.parts[0]?.skin };
        this.pools.set(key, pool);
        return pool;
    }
}

function poolKey(typeId: string, team: BattleTeam, life: 'alive' | 'dead'): PoolKey {
    return `${typeId}:${team}:${life}`;
}

/** Veterancy this proxy draws at (1 = untinted). */
function levelOf(proxy: Group): number {
    const v = proxy.userData.levelTintLevel;
    return typeof v === 'number' ? v : 1;
}

function unitShadowCast(typeId: string, tier: Prefs['shadows']): boolean {
    if (tier === 'off' || tier === 'low') return false;
    if (tier === 'medium') return isStructureModel(typeId);
    return true;
}

function makeInstanced(part: InstancePart, typeId: string, team: BattleTeam): InstancedMesh {
    const mat = part.material.clone();
    if (part.material.userData.wantsBuildingSnow) attachBuildingSnow(mat);
    const wingFlap = part.material.userData.wantsCrowWingFlap ? wingFlapOf(typeId) : null;
    if (wingFlap) {
        preserveCrowWingFlap(part.material, mat);
        attachInstancedWingFlap(wingFlap, mat, part.geometry);
    }
    // Level hue is per-instance now (see levelTintMultiplier) — nothing here.
    // the neutral horde reads as its own faction: dye its pools pink
    if (team === 'horde') {
        _base.copy(mat.color);
        applyLevelTintColor(mat, _base, HORDE_COLOR.hex, 0.55);
    }
    const mesh = new InstancedMesh(part.geometry.clone(), mat, POOL_CAPACITY);
    if (usesWingFlapModel(typeId)) setupCrowWingInstanceAttributes(mesh, POOL_CAPACITY);
    if (part.skin) {
        setupInstancedSkinAttributes(mesh, POOL_CAPACITY);
        attachInstancedSkin(mesh, mat, part.skin);
    }
    attachInstanceGlow(mesh, mat, POOL_CAPACITY);
    mesh.instanceMatrix.setUsage(DynamicDrawUsage);
    mesh.frustumCulled = false;
    mesh.castShadow = unitShadowCast(typeId, prefs().shadows);
    mesh.receiveShadow = true;
    mesh.count = 0;
    mesh.setColorAt(0, _color.setRGB(1, 1, 1));
    return mesh;
}

const GLOW_ATTR = 'aInstanceGlow';
const _glow = new Color();

/**
 * Per-instance added light (emissive) for battle FX — a tint can only multiply the
 * texture, which leaves dark units dark. Chained after the other shader hooks.
 */
function attachInstanceGlow(mesh: InstancedMesh, material: MeshStandardMaterial, capacity: number): void {
    const attr = new InstancedBufferAttribute(new Float32Array(capacity * 3), 3);
    attr.setUsage(DynamicDrawUsage);
    mesh.geometry.setAttribute(GLOW_ATTR, attr);
    const prevCompile = material.onBeforeCompile;
    const prevKey = material.customProgramCacheKey;
    material.onBeforeCompile = (shader, renderer) => {
        prevCompile?.call(material, shader, renderer);
        shader.vertexShader =
            `attribute vec3 ${GLOW_ATTR};\nvarying vec3 vInstanceGlow;\n` +
            shader.vertexShader.replace('#include <begin_vertex>', `#include <begin_vertex>\nvInstanceGlow = ${GLOW_ATTR};`);
        shader.fragmentShader =
            'varying vec3 vInstanceGlow;\n' +
            shader.fragmentShader.replace(
                '#include <emissivemap_fragment>',
                '#include <emissivemap_fragment>\ntotalEmissiveRadiance += vInstanceGlow;',
            );
    };
    material.customProgramCacheKey = function () {
        return (prevKey ? prevKey.call(this) : '') + '|iglow';
    };
    material.needsUpdate = true;
}

/** each per-instance buffer's version at its last upload (see limitUploads) */
const uploadedVersion = new WeakMap<BufferAttribute, number>();

/**
 * A pool holds POOL_CAPACITY slots; whatever per-instance buffer is due for upload this frame
 * (matrices, colours, glow, clip state, wing flaps) sends its first `n` slots only — the
 * ones drawn — instead of all of them.
 */
function limitUploads(mesh: InstancedMesh, n: number): void {
    forInstanceBuffers(mesh, (attr) => {
        if (uploadedVersion.get(attr) === attr.version) return;
        uploadedVersion.set(attr, attr.version);
        attr.clearUpdateRanges();
        attr.addUpdateRange(0, n * attr.itemSize);
    });
}

/** drops the upload ranges: whatever is flagged goes up whole (see moveTo) */
function fullUploads(mesh: InstancedMesh): void {
    forInstanceBuffers(mesh, (attr) => {
        attr.clearUpdateRanges();
        uploadedVersion.delete(attr);
    });
}

function forInstanceBuffers(mesh: InstancedMesh, fn: (attr: BufferAttribute) => void): void {
    fn(mesh.instanceMatrix);
    if (mesh.instanceColor) fn(mesh.instanceColor);
    for (const attr of Object.values(mesh.geometry.attributes)) {
        if ((attr as InstancedBufferAttribute).isInstancedBufferAttribute) fn(attr as BufferAttribute);
    }
}

/** an instance's colour, set only when it differs (as stored: float32); true = written */
function writeColor(mesh: InstancedMesh, index: number, c: Color): boolean {
    const have = mesh.instanceColor?.array;
    const o = index * 3;
    if (have && have[o] === Math.fround(c.r) && have[o + 1] === Math.fround(c.g) && have[o + 2] === Math.fround(c.b)) return false;
    mesh.setColorAt(index, c);
    if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
    return true;
}

function writeGlow(mesh: InstancedMesh, index: number, c: Color): void {
    const attr = mesh.geometry.getAttribute(GLOW_ATTR) as InstancedBufferAttribute | undefined;
    if (!attr) return;
    if (attr.getX(index) === c.r && attr.getY(index) === c.g && attr.getZ(index) === c.b) return;
    attr.setXYZ(index, c.r, c.g, c.b);
    attr.needsUpdate = true;
}

function copyGlow(mesh: InstancedMesh, from: number, to: number): void {
    const attr = mesh.geometry.getAttribute(GLOW_ATTR) as InstancedBufferAttribute | undefined;
    if (!attr) return;
    attr.setXYZ(to, attr.getX(from), attr.getY(from), attr.getZ(from));
    attr.needsUpdate = true;
}

/** Attached to a Scene and visible all the way up. */
function isRenderable(obj: Object3D): boolean {
    let o: Object3D | null = obj;
    while (o) {
        if (!o.visible) return false;
        if ((o as { isScene?: boolean }).isScene) return true;
        o = o.parent;
    }
    return false;
}

// ── module singleton (Units construct before Game finishes wiring) ──────────

let renderer: UnitInstanceRenderer | null = null;

export function setUnitInstanceRenderer(r: UnitInstanceRenderer | null): void {
    renderer = r;
}

export function getUnitInstanceRenderer(): UnitInstanceRenderer | null {
    return renderer;
}
