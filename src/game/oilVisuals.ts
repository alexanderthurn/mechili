import {
    Group,
    Mesh,
    MeshBasicMaterial,
    type Scene,
} from 'three';
import type { HazardField } from './fire';
import { addDrapedCapsule, addDrapedIconDecal, drapeYawToward } from './groundMarkers';
import type { BattleMap } from './map';
import {
    getOilBarrelMarkerTexture,
    ownsOilBarrelMarkerTexture,
} from './spellMarkerIcons';
import type { OilStamp } from './tactics';

/** in battle the mask is redrawn at most this often (real ms, whatever the battle speed) … */
const BATTLE_REDRAW_MS = 80;
/** … and with nothing burning and no puddle gained or lost, only this often (battle s) */
const IDLE_REDRAW_S = 0.5;

/** dark oil fill / rim during deployment (intent, not yet on the hazard field) */
const OIL_FILL = 0x2a1c0a;
const OIL_LINE = 0x8a6a28;

export type OilDraft = {
    startX: number;
    startZ: number;
    endX: number;
    endZ: number;
    radius: number;
};

/**
 * Oil/fire ground look: hazard mask for committed oil/fire, plus deploy-phase
 * capsule outlines (rally-style) for pending stamps.
 */
export class OilVisuals {
    private draft: OilDraft | null = null;
    private lastKey = '';
    private lastNow = -1;
    /** real time (ms) of the last mask redraw */
    private lastDrawMs = 0;
    /** real time (ms) of the last ground-frost redraw */
    private lastFrostMs = 0;
    private readonly outline = new Group();

    constructor(
        private readonly scene: Scene,
        private readonly map: BattleMap,
    ) {
        scene.add(this.outline);
    }

    setDraft(draft: OilDraft | null): void {
        if (!draft) {
            if (this.draft) {
                this.draft = null;
                this.lastKey = '';
            }
            return;
        }
        if (
            this.draft &&
            this.draft.startX === draft.startX &&
            this.draft.startZ === draft.startZ &&
            this.draft.endX === draft.endX &&
            this.draft.endZ === draft.endZ &&
            this.draft.radius === draft.radius
        ) {
            return;
        }
        this.draft = { ...draft };
        this.lastKey = '';
    }

    /**
     * Sync committed oil/fire mask + deploy outlines for stamps/draft.
     * Pass `stamps` during build; empty during battle (oil is on the field).
     */
    sync(
        field: HazardField,
        now = 0,
        stamps: readonly OilStamp[] = [],
        showOutlines = true,
    ): void {
        // a running battle calls every frame, so a skipped redraw is caught up a moment later
        const live = now > 0 && !showOutlines;
        const ms = performance.now();
        if (live && ms - this.lastDrawMs < BATTLE_REDRAW_MS) return;
        const key = hazardKey(field, now, this.draft, stamps, showOutlines);
        // build phase: always rebuild while dragging a draft (matches spellVisuals)
        const dragging = showOutlines && now === 0 && this.draft !== null;
        // ground frost: its own layer and its own pace (it fades as it thaws), apart from the puddles
        if (!live || ms - this.lastFrostMs >= BATTLE_REDRAW_MS) {
            this.lastFrostMs = ms;
            this.map.syncFrostFromField(field, now);
        }
        let burning = false;
        field.forEachFireCell(now, () => {
            burning = true;
        });
        const every = live && !burning ? IDLE_REDRAW_S : 0.05;
        if (!dragging && key === this.lastKey && Math.abs(now - this.lastNow) < every) return;
        this.lastDrawMs = ms;
        this.lastKey = key;
        this.lastNow = now;
        // committed puddles only — no draft soft-stamp (outlines carry intent)
        this.map.syncHazardFromField(field, now, null);
        // ember tint under flame (once per cell) — remains after fire burns out on low VFX only
        this.map.stampScorchUnderFire(field, now);
        // acid leaves a yellow-green stain where it lands (once per puddle cell)
        this.map.stampAcidStain(field);
        this.clearOutlines();
        if (!showOutlines) return;
        for (const s of stamps) {
            this.addCapsule(s.startX, s.startZ, s.endX, s.endZ, s.radius, false);
        }
        if (this.draft) {
            this.addCapsule(
                this.draft.startX,
                this.draft.startZ,
                this.draft.endX,
                this.draft.endZ,
                this.draft.radius,
                true,
            );
        }
    }

    dispose(): void {
        this.clearOutlines();
        this.scene.remove(this.outline);
        this.draft = null;
    }

    private clearOutlines(): void {
        for (const child of [...this.outline.children]) {
            child.traverse((o) => {
                const mesh = o as Mesh;
                mesh.geometry?.dispose();
                const mat = mesh.material;
                if (mat && !Array.isArray(mat)) {
                    const map = (mat as MeshBasicMaterial).map;
                    if (ownsOilBarrelMarkerTexture(map)) {
                        (mat as MeshBasicMaterial).map = null;
                    }
                    mat.dispose();
                }
            });
            this.outline.remove(child);
        }
    }

    private addCapsule(
        startX: number,
        startZ: number,
        endX: number,
        endZ: number,
        radius: number,
        draft: boolean,
    ): void {
        addCapsuleOutline(this.outline, startX, startZ, endX, endZ, radius, draft, OIL_FILL, OIL_LINE);
        this.addCapsuleBarrel(startX, startZ, endX, endZ, radius);
    }

    /** Same barrel decal as battle charge markers — centered on the pour path. */
    private addCapsuleBarrel(
        startX: number,
        startZ: number,
        endX: number,
        endZ: number,
        radius: number,
    ): void {
        const tex = getOilBarrelMarkerTexture();
        const dx = endX - startX;
        const dz = endZ - startZ;
        if (dx * dx + dz * dz < 0.25) {
            addDrapedIconDecal(this.outline, tex, startX, startZ, radius * 0.72);
            return;
        }
        const mx = (startX + endX) * 0.5;
        const mz = (startZ + endZ) * 0.5;
        const yaw = drapeYawToward(startX, startZ, endX, endZ);
        addDrapedIconDecal(this.outline, tex, mx, mz, radius * 0.85, yaw);
    }
}

/**
 * The oil-style deploy capsule (fill + rim circles + side lines), reusable by
 * other tactics with their own tint (acid, dragon path). Render-only.
 * Draped over board relief so hills don't clip flat markers.
 */
export function addCapsuleOutline(
    group: Group,
    startX: number,
    startZ: number,
    endX: number,
    endZ: number,
    radius: number,
    draft: boolean,
    fillColor: number,
    lineColor: number,
): void {
    const fillOpacity = draft ? 0.18 : 0.26;
    const lineOpacity = draft ? 0.55 : 0.85;
    addDrapedCapsule(
        group,
        startX,
        startZ,
        endX,
        endZ,
        radius,
        fillColor,
        lineColor,
        fillOpacity,
        lineOpacity,
    );
}

function hazardKey(
    field: HazardField,
    now: number,
    draft: OilDraft | null,
    stamps: readonly OilStamp[],
    showOutlines: boolean,
): string {
    let oil = 0;
    let fire = 0;
    // acid too: without it the key did not change when acid expired between rounds, so in the
    // deployment phase (where the battle clock does not tick) the old acid stayed on the ground
    let acid = 0;
    field.forEachOilCell(() => {
        oil++;
    });
    field.forEachAcidCell((_x, _z, exp) => {
        acid += 1 + exp * 1e-3;
    });
    field.forEachFireCell(now, () => {
        fire++;
    });
    const d = draft
        ? `${draft.startX.toFixed(2)},${draft.startZ.toFixed(2)},${draft.endX.toFixed(2)},${draft.endZ.toFixed(2)},${draft.radius.toFixed(2)}`
        : '';
    const s = showOutlines
        ? stamps
              .map(
                  (t) =>
                      `${t.id}:${t.startX.toFixed(1)},${t.startZ.toFixed(1)},${t.endX.toFixed(1)},${t.endZ.toFixed(1)}`,
              )
              .join('|')
        : '';
    return `${oil}:${fire}:${acid.toFixed(3)}:${d}:${s}`;
}
