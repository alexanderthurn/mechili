/**
 * Scenario editor, author mode (plan §8): a sandbox deployment. The normal
 * game UI builds the board — shop, placing, moving, talents, runes, tower
 * upgrades, all free — and this window adds what a player can't do: place any
 * type for any team (horde included, out in the forest ring too), move or
 * erase anything, set levels, switch to the enemy side, copy an army across,
 * board size and base buildings, undo, test, save.
 *
 * The draft is the state. Normal-UI actions are read back from the board into
 * the draft; the window's own edits change the draft and the Game rebuilds its
 * board from it. The draft is kept canonical (player = the real player); while
 * the enemy side is edited the board shows it turned around ({@link swapSides}),
 * so the match always runs as the player. Test battles and board-size changes
 * restart the match — the history, tool and side survive that (module carry).
 */
import { DISPLAY } from '../game/displayNames';
import type { TypeRegistry } from '../game/content/typeRegistry';
import { colorForBattleTeam } from '../game/colors';
import { t } from '../i18n';
import type { PlacementController } from '../game/placement';
import type { AppliedScene } from '../game/scenario/applyScenario';
import type { CapturedScene } from '../game/scenario/capture';
import {
    armyValue,
    DraftHistory,
    hasBaseBuildings,
    MAP_PRESETS,
    mapPresetOf,
    onBoard,
    swapSides,
    tidyDraft,
    withBaseBuildings,
    withMap,
    withoutTeam,
    type MapPresetId,
} from '../game/scenario/editorDraft';
import type { ScenarioIssue } from '../game/scenario/normalize';
import type { ScenarioDef, SceneTeam, SceneUnit } from '../game/scenario/scenarioDef';
import { nextWallTurn, type Unit, type UnitType } from '../game/units';
import { rulesHtml, wireRules } from './scenarioRulesPanel';
import { escapeHtml as esc } from './escapeHtml';
import { iconHtml } from './iconAtlas';
import { itemName, tacticName } from '../i18n/format';

export interface ScenarioEditorHost {
    readonly types: TypeRegistry;
    readonly placement: PlacementController;
    /** the pointer surface the board listens on */
    readonly surface: HTMLElement;
    /** the match UI root the window mounts into */
    readonly wrapper: HTMLElement;
    readonly maxUnitLevel: number;
    readonly maxBuildingLevel: number;
    readonly prices: { levelCostFactor: number; techCostEscalation: number };
    readonly gameVersion: string;
    /** a type's thumbnail (data URL), if rendered */
    unitIcon(typeId: string): string | null;
    /**
     * The side switch, shown in the game HUD under End Deployment (out of the
     * editor window); null removes it.
     */
    sideSwitch(view: { building: string; other: string; color: string } | null, onSwitch: () => void): void;
    /**
     * The armies just swapped ends (the side being built is always drawn near):
     * swing the camera half way round the board so the switch reads as flying
     * over to the other side, not as the armies jumping. A camera that already
     * looks from the other side stays there.
     */
    swingCamera(): void;
    /** the Terrain tool is on: the game HUD's shop column steps aside */
    terrainChrome(on: boolean): void;
    /** put a board on the running match */
    rebuild(def: ScenarioDef): AppliedScene;
    /** read the running match's board back */
    capture(baseBuildings: ReadonlySet<Unit>): CapturedScene;
    issues(def: ScenarioDef): ScenarioIssue[];
    autosave(def: ScenarioDef): void;
    /** a new match from the draft (board size changed) */
    restart(def: ScenarioDef): void;
    /** `asReplay`: straight into the replay view once it is on (the 🎥 by Test battle) */
    test(def: ScenarioDef, asReplay?: boolean): void;
    /** the package this board is made on holds scenarios — saving into it is offered */
    readonly packageName: string | null;
    /**
     * Put the draft into that package (replacing the scenario of its id, or
     * adding it at the end of the order). `id` is the scenario's id in the
     * package; `reopen` restarts the editor on the updated package.
     */
    saveInto(def: ScenarioDef, packageName?: string): Promise<{ status: string; id: string; reopen: ((def: ScenarioDef) => void) | null }>;
    /** the Terrain tool (sculpt, plants) — its panel goes into this window */
    readonly terrain: EditorTerrain | null;
}

/**
 * The window's handle on the Terrain tool (the editor session implements it):
 * the panel to show, editing on or off, its own undo steps, and the view —
 * the ground turns with the armies when the enemy side is built.
 */
export interface EditorTerrain {
    readonly panel: HTMLElement;
    setEditing(on: boolean): void;
    /** a stroke is being painted — undo waits */
    readonly busy: boolean;
    readonly canUndo: boolean;
    undo(): boolean;
    redo(): boolean;
    /** carried across a restart (opaque here) */
    exportHistory(): unknown;
    importHistory(history: unknown): void;
    /** show the ground with this side at the near edge (its history restarts) */
    setView(side: 'player' | 'enemy'): void;
    /** the draft has a sculpted terrain (a board-size change throws it away) */
    readonly sculpted: boolean;
    /** throw the sculpted terrain away (the board size changes) */
    drop(): void;
}

/** 'play': the normal game UI; the others are the editor's own board tools */
type Tool = 'play' | 'erase' | 'terrain';
/** which history an undo step belongs to: the draft (army, rules) or the terrain */
type Step = 'draft' | 'terrain';
type Side = 'player' | 'enemy';

type Selection =
    | { kind: 'unit'; index: number }
    | { kind: 'building'; team: Side; typeId: string };

interface Carried {
    history: DraftHistory;
    tool: Tool;
    side: Side;
    collapsed: boolean;
    rulesOpen: boolean;
    grantsOpen: boolean;
    /** the order of edits across both histories, so Ctrl+Z always takes back the last one */
    steps: Step[];
    redoSteps: Step[];
    terrainHistory: unknown;
}

/** the editor's state across the restarts it causes (test battle, board size) */
let carried: Carried | null = null;

/** the side being built when the test battle started: it is watched from behind that one, as it was edited */
export function testedSide(): Side {
    return carried?.side ?? 'player';
}

const DRAG_SLOP_PX = 6;
const WINDOW_POS_KEY = 'melodan-editor-window';

function storedWindowPos(): { x: number; y: number } | null {
    try {
        const raw = JSON.parse(localStorage.getItem(WINDOW_POS_KEY) ?? 'null') as { x?: unknown; y?: unknown } | null;
        return raw && typeof raw.x === 'number' && typeof raw.y === 'number' ? { x: raw.x, y: raw.y } : null;
    } catch {
        return null;
    }
}

export class ScenarioEditor {
    private readonly history: DraftHistory;
    /** the board as built — `units[i]` is `view.scene.units[i]` */
    private applied: AppliedScene = { units: [], buildings: [] };
    private tool: Tool = 'play';
    /** which side the normal game UI builds */
    private side: Side = 'player';
    private collapsed = false;
    private rulesOpen = false;
    /** the Spells & runes section (closed until opened) */
    private grantsOpen = false;
    private steps: Step[] = [];
    private redoSteps: Step[] = [];
    /** the package name as typed (applied on Save into package) */
    private packageNameDraft: string | null = null;
    /** where an Erase click went down (a drag in between is the camera's) */
    private press: { x: number; y: number } | null = null;
    private readonly root: HTMLDivElement;
    private readonly selectionEl: HTMLDivElement;
    private readonly bodyEl: HTMLDivElement;
    private readonly disposers: (() => void)[] = [];
    private statusTimer: ReturnType<typeof setTimeout> | null = null;
    private shownSelection: Unit | null = null;
    /** a button in the window is being pressed: redraws wait, or the press would lose its button */
    private pressingWindow = false;
    private renderPending = false;

    constructor(
        private readonly host: ScenarioEditorHost,
        /** canonical draft */
        draft: ScenarioDef,
    ) {
        const tidy = tidyDraft(draft);
        // the same draft coming back from a test battle keeps its history, tool and side
        if (carried && JSON.stringify(tidyDraft(carried.history.draft)) === JSON.stringify(tidy)) {
            this.history = carried.history;
            // (a session from before the Place tool was folded into the shop carries 'place')
            // a session from before Place / Move were folded into the game UI carries those
            const tool = carried.tool as string;
            this.tool = tool === 'place' || tool === 'move' ? 'play' : carried.tool;
            this.side = carried.side;
            this.collapsed = carried.collapsed;
            this.rulesOpen = carried.rulesOpen;
            this.grantsOpen = carried.grantsOpen ?? false;
            this.steps = carried.steps;
            this.redoSteps = carried.redoSteps;
            // the ground turned as the armies are first, then the strokes recorded that way
            host.terrain?.setView(this.side);
            if (carried.terrainHistory) host.terrain?.importHistory(carried.terrainHistory);
            if (!host.terrain?.canUndo) {
                this.steps = this.steps.filter((s) => s !== 'terrain');
                this.redoSteps = this.redoSteps.filter((s) => s !== 'terrain');
            }
            if (this.tool === 'terrain' && !host.terrain) this.tool = 'play';
        } else {
            this.history = new DraftHistory(tidy);
        }
        carried = null;

        this.root = document.createElement('div');
        this.root.className = 'mechili-scenario-editor';
        this.root.addEventListener('pointerdown', (e) => {
            e.stopPropagation();
            this.pressingWindow = true;
        });
        this.root.addEventListener('wheel', (e) => e.stopPropagation(), { passive: true });
        this.bodyEl = document.createElement('div');
        this.bodyEl.className = 'se-body';
        this.selectionEl = document.createElement('div');
        this.selectionEl.className = 'se-section se-selection';
        host.wrapper.appendChild(this.root);
        const pos = storedWindowPos();
        if (pos) this.moveWindowTo(pos.x, pos.y);

        this.listen(host.surface, 'pointerdown', (e) => this.onPointerDown(e as PointerEvent));
        // window: a drag released over the editor window or the HUD still lands
        this.listen(window, 'pointerup', (e) => {
            this.onPointerUp(e as PointerEvent);
            if (!this.pressingWindow) return;
            this.pressingWindow = false;
            // after the click that follows
            if (this.renderPending) setTimeout(() => this.renderSoon(), 0);
        });
        this.listen(host.surface, 'pointercancel', () => this.cancelPress());
        // capture: ahead of the game's own shortcuts (R would rotate twice)
        this.listen(window, 'keydown', (e) => this.onKey(e as KeyboardEvent), true);
        // the normal UI selects through the placement controller — follow it
        const poll = setInterval(() => {
            if (host.placement.selectedUnit !== this.shownSelection) this.renderSelection();
        }, 200);
        this.disposers.push(() => clearInterval(poll));

        this.applyTool();
        this.apply();
        // the host finishes wiring (download) right after it constructs us
        queueMicrotask(() => this.render());
    }

    /** place the window, kept on screen */
    private moveWindowTo(x: number, y: number): void {
        const bounds = this.host.wrapper.getBoundingClientRect();
        const w = this.root.offsetWidth || 270;
        const clampedX = Math.max(0, Math.min(x, bounds.width - Math.min(w, 120)));
        const clampedY = Math.max(0, Math.min(y, bounds.height - 40));
        this.root.style.left = `${clampedX}px`;
        this.root.style.top = `${clampedY}px`;
    }

    /** the head drags the window; where it ends up is remembered */
    private wireWindowDrag(head: HTMLElement): void {
        head.addEventListener('pointerdown', (e) => {
            if (e.button !== 0 || (e.target as HTMLElement).closest('button')) return;
            const start = { x: e.clientX, y: e.clientY, left: this.root.offsetLeft, top: this.root.offsetTop };
            head.setPointerCapture(e.pointerId);
            const move = (ev: PointerEvent) => this.moveWindowTo(start.left + ev.clientX - start.x, start.top + ev.clientY - start.y);
            const up = () => {
                head.removeEventListener('pointermove', move);
                head.removeEventListener('pointerup', up);
                head.removeEventListener('pointercancel', up);
                try {
                    localStorage.setItem(WINDOW_POS_KEY, JSON.stringify({ x: this.root.offsetLeft, y: this.root.offsetTop }));
                } catch {
                    /* not kept */
                }
            };
            head.addEventListener('pointermove', move);
            head.addEventListener('pointerup', up);
            head.addEventListener('pointercancel', up);
        });
    }

    destroy(): void {
        for (const dispose of this.disposers) dispose();
        this.disposers.length = 0;
        if (this.statusTimer) clearTimeout(this.statusTimer);
        this.root.remove();
        this.host.sideSwitch(null, () => {});
        this.host.terrainChrome(false);
        this.host.surface.classList.remove('mechili-erase-cursor');
        this.host.placement.externalInput = false;
        this.host.placement.editorPlate = null;
    }

    setUiHidden(hidden: boolean): void {
        this.root.classList.toggle('mechili-cinema-hide', hidden);
    }

    get canUndo(): boolean {
        return this.history.canUndo || !!this.host.terrain?.canUndo;
    }

    /** the scenario's name as edited now */
    get draftName(): string {
        return this.draft.name;
    }

    /** a draft edit, recorded in the history (false = nothing changed) */
    private push(next: ScenarioDef): boolean {
        if (!this.history.push(next)) return false;
        this.steps.push('draft');
        this.redoSteps = [];
        return true;
    }

    /**
     * The Terrain tool changed the ground: the host has made it the draft's
     * terrain — keep it. A new edit is one undo step.
     */
    terrainEdited(kind: 'edit' | 'history'): void {
        if (kind === 'edit') {
            this.steps.push('terrain');
            this.redoSteps = [];
        }
        this.host.autosave(this.draft);
        this.renderSoon();
    }

    /** the terrain tool lost its history (meshes rebuilt): its steps are gone from the undo order */
    terrainHistoryCleared(): void {
        this.dropTerrainSteps();
        this.render();
    }

    private dropTerrainSteps(): void {
        this.steps = this.steps.filter((s) => s !== 'terrain');
        this.redoSteps = this.redoSteps.filter((s) => s !== 'terrain');
    }

    /** canonical draft */
    private get draft(): ScenarioDef {
        return this.history.draft;
    }

    private viewCache: { draft: ScenarioDef; side: Side; view: ScenarioDef } | null = null;

    /** the draft as the board shows it (turned around while editing the enemy) — treat as read-only */
    private get view(): ScenarioDef {
        const draft = this.draft;
        if (this.viewCache?.draft !== draft || this.viewCache.side !== this.side) {
            this.viewCache = { draft, side: this.side, view: this.side === 'enemy' ? swapSides(this.host.types, draft) : draft };
        }
        return this.viewCache.view;
    }

    private toCanonical(view: ScenarioDef): ScenarioDef {
        return this.side === 'enemy' ? swapSides(this.host.types, view) : tidyDraft(view);
    }

    private listen(target: EventTarget, type: string, handler: EventListener, capture = false): void {
        target.addEventListener(type, handler, capture);
        this.disposers.push(() => target.removeEventListener(type, handler, capture));
    }

    private carry(): void {
        carried = {
            history: this.history,
            tool: this.tool,
            side: this.side,
            collapsed: this.collapsed,
            rulesOpen: this.rulesOpen,
            grantsOpen: this.grantsOpen,
            steps: this.steps,
            redoSteps: this.redoSteps,
            terrainHistory: this.host.terrain?.exportHistory() ?? null,
        };
    }

    // ---- draft ⇄ board

    /** record an edit made on the view; the board follows */
    private commitView(nextView: ScenarioDef): void {
        const next = this.toCanonical(nextView);
        if (JSON.stringify(next.map) !== JSON.stringify(this.draft.map)) {
            this.push(next);
            this.changeBoardSize(next);
            return;
        }
        if (this.push(next)) this.apply();
    }

    /** another board size: a sculpted terrain is made for the old one and goes */
    private changeBoardSize(def: ScenarioDef): void {
        if (this.host.terrain?.sculpted) this.host.terrain.drop();
        this.dropTerrainSteps();
        this.restartWith(def);
    }

    private restartWith(def: ScenarioDef): void {
        this.carry();
        this.host.autosave(def);
        this.host.restart(def);
    }

    /** rebuild the board from the draft, autosave, redraw */
    private apply(reselect: Selection | null = this.selectionOf(this.host.placement.selectedUnit)): void {
        this.host.placement.deselect();
        this.applied = this.host.rebuild(this.view);
        this.host.autosave(this.draft);
        const unit = reselect ? this.unitOf(reselect) : null;
        if (unit) this.host.placement.selectUnit(unit);
        this.render();
    }

    /**
     * The normal game UI changed the board (bought, moved, upgraded, taught a
     * talent, socketed a rune): read it back into the draft.
     */
    syncFromBoard(): void {
        const captured = this.host.capture(new Set(this.applied.buildings));
        this.applied = { units: captured.units, buildings: captured.buildings };
        const nextView = structuredClone(this.view);
        // the spells are the draft's own (the bag can't tell what a scenario put into it); the runes
        // are what is left in the bag: bought, fused, socketed or taken off a pack again
        const inventory = nextView.scene.inventory ?? { player: { spells: [], runes: [] }, enemy: { spells: [], runes: [] } };
        if (captured.bagRunes) inventory.player.runes = captured.bagRunes;
        nextView.scene = { ...captured.scene, inventory };
        if (this.push(this.toCanonical(nextView))) {
            this.host.autosave(this.draft);
            this.render();
        }
    }

    /** take back the last edit — of the draft or of the terrain, whichever came last */
    undo(): void {
        // mid-stroke: the stroke ends first
        if (this.host.terrain?.busy) return;
        const step = this.steps.pop() ?? (this.history.canUndo ? 'draft' : null);
        if (!step) return;
        if (step === 'terrain') {
            this.redoSteps.push(step);
            if (!this.host.terrain?.undo()) this.dropTerrainSteps();
            this.render();
        } else if (this.stepHistory(() => this.history.undo(), () => this.history.redo())) this.redoSteps.push(step);
        else this.steps.push(step);
    }

    private redo(): void {
        if (this.host.terrain?.busy) return;
        const step = this.redoSteps.pop();
        if (!step) return;
        if (step === 'terrain') {
            this.steps.push(step);
            if (!this.host.terrain?.redo()) this.dropTerrainSteps();
            this.render();
        } else if (this.stepHistory(() => this.history.redo(), () => this.history.undo())) this.steps.push(step);
        else this.redoSteps.push(step);
    }

    /**
     * Step the draft history (`back` reverses the step). A step that changes
     * the board size would throw a sculpted terrain away: asked first, and
     * refused it is stepped back. False = nothing happened.
     */
    private stepHistory(step: () => ScenarioDef | null, back: () => ScenarioDef | null): boolean {
        const before = this.draft.map;
        const def = step();
        if (!def) return false;
        if (JSON.stringify(def.map) === JSON.stringify(before)) {
            this.apply(null);
            return true;
        }
        if (this.host.terrain?.sculpted && !window.confirm(
            t('editor:mapDropsTerrain', {
                defaultValue: 'The sculpted terrain is made for this board size and will be thrown away. Continue?',
            }),
        )) {
            back();
            return false;
        }
        this.changeBoardSize(def);
        return true;
    }

    /** End Deployment in the editor: the test battle — unless the draft has errors */
    startTest(asReplay = false): void {
        const error = this.host.issues(this.draft).find((i) => i.level === 'error');
        if (error) {
            this.flash(error.message);
            return;
        }
        this.carry();
        this.host.autosave(this.draft);
        this.host.test(this.draft, asReplay);
    }

    private switchSide(): void {
        // a stroke in progress ends where it is first
        if (this.host.terrain?.busy) return;
        this.side = this.side === 'player' ? 'enemy' : 'player';
        // the ground turns with the armies; the terrain strokes so far can't be undone across that
        this.host.terrain?.setView(this.side);
        this.dropTerrainSteps();
        this.apply(null);
        this.host.swingCamera();
        this.flash(
            this.side === 'enemy'
                ? t('editor:nowEnemy', { defaultValue: 'You are building the enemy side now' })
                : t('editor:nowPlayer', { defaultValue: 'You are building the player side now' }),
        );
    }

    // ---- selection

    private selectionOf(unit: Unit | null): Selection | null {
        if (!unit) return null;
        let target = unit;
        if (target.hostUnitId !== null) {
            const hostId = target.hostUnitId;
            target = this.host.placement.allUnits().find((u) => u.id === hostId) ?? target;
        }
        const index = this.applied.units.indexOf(target);
        if (index >= 0) return { kind: 'unit', index };
        if (this.applied.buildings.includes(target) && target.team !== 'horde') {
            return { kind: 'building', team: target.team, typeId: target.type.id };
        }
        return null;
    }

    private unitOf(sel: Selection): Unit | null {
        if (sel.kind === 'unit') return this.applied.units[sel.index] ?? null;
        return this.applied.buildings.find((b) => b.team === sel.team && b.type.id === sel.typeId) ?? null;
    }

    // ---- board input (the editor's own tools; 'play' leaves the board to the game)

    private applyTool(): void {
        this.host.placement.externalInput = this.tool !== 'play';
        this.host.placement.editorPlate = null;
        this.host.terrain?.setEditing(this.tool === 'terrain');
        this.host.terrainChrome(this.tool === 'terrain');
        // Erase: a delete cursor over the board (a class — the game sets the inline cursor for armed spells)
        this.host.surface.classList.toggle('mechili-erase-cursor', this.tool === 'erase');
    }

    private local(e: PointerEvent): { x: number; y: number } {
        return this.host.placement.clientToLocal(e.clientX, e.clientY);
    }

    private hit(x: number, y: number): { unit: Unit; selection: Selection } | null {
        const unit = this.host.placement.unitAtPoint(x, y) ?? null;
        const selection = this.selectionOf(unit);
        const target = selection ? this.unitOf(selection) : null;
        return selection && target ? { unit: target, selection } : null;
    }

    private onPointerDown(e: PointerEvent): void {
        if (e.button !== 0 || this.tool !== 'erase') return;
        this.press = this.local(e);
    }

    /** Erase: a click on a pack removes it (a drag is the camera's) */
    private onPointerUp(e: PointerEvent): void {
        if (e.button !== 0 || this.tool !== 'erase') return;
        const press = this.press;
        this.press = null;
        if (!press) return;
        const { x, y } = this.local(e);
        if (Math.hypot(x - press.x, y - press.y) > DRAG_SLOP_PX) return;
        const hit = this.hit(x, y);
        if (hit) this.erase([hit.selection]);
    }

    private cancelPress(): void {
        this.press = null;
    }

    /** can the entry stand where it says? (`moving` may already stand there) */
    private fits(type: UnitType, entry: SceneUnit, moving: Unit | null): boolean {
        if (!onBoard(this.host.types, this.draft.map, entry)) return false;
        // horde packs stand by world position and take no tiles
        if (entry.team === 'horde') return true;
        return this.host.placement.footprintFree(type, entry.at, entry.at.rotated ?? false, moving);
    }

    /** everything selected on the board: one piece or a whole group */
    private selections(): Selection[] {
        const { selectedUnit, selectionGroup } = this.host.placement;
        const out = new Map<string, Selection>();
        for (const unit of selectionGroup.length > 0 ? selectionGroup : [selectedUnit]) {
            const sel = this.selectionOf(unit);
            if (sel) out.set(JSON.stringify(sel), sel);
        }
        return [...out.values()];
    }

    private erase(selections: readonly Selection[]): void {
        if (selections.length === 0) return;
        const next = structuredClone(this.view);
        const gone = new Set<number>();
        for (const selection of selections) {
            if (selection.kind === 'unit') gone.add(selection.index);
            else next.scene.buildings[selection.team][selection.typeId] = false;
        }
        next.scene.units = next.scene.units.filter((_, i) => !gone.has(i));
        this.host.placement.deselect();
        this.commitView(next);
    }

    private changeLevel(delta: number): void {
        const selected = this.selections();
        if (selected.length === 0) return;
        const next = structuredClone(this.view);
        for (const sel of selected) this.changeLevelOf(next, sel, delta);
        if (!this.push(this.toCanonical(next))) return;
        this.apply(selected[0]);
        // (the board was built anew: its units are other ones now)
        if (selected.length > 1) this.host.placement.setSelectionGroup(selected.map((sel) => this.unitOf(sel)).filter((u) => u !== null));
    }

    private changeLevelOf(next: ScenarioDef, sel: Selection, delta: number): void {
        if (sel.kind === 'unit') {
            const entry = next.scene.units[sel.index];
            if (!entry) return;
            const type = this.host.types.byId(entry.typeId);
            const max = type?.structure ? this.host.maxBuildingLevel : this.host.maxUnitLevel;
            entry.level = Math.max(1, Math.min(max, entry.level + delta));
        } else {
            const state = next.scene.buildings[sel.team][sel.typeId];
            const level = state === undefined || state === false ? 1 : state.level;
            const wanted = Math.max(1, Math.min(this.host.maxBuildingLevel, level + delta));
            next.scene.buildings[sel.team][sel.typeId] = { ...(state || {}), level: wanted };
        }
    }

    private rotateSelected(): void {
        const sel = this.selectionOf(this.host.placement.selectedUnit);
        if (sel?.kind !== 'unit') return;
        const entry = this.view.scene.units[sel.index];
        const type = entry ? this.host.types.byId(entry.typeId) : null;
        if (!entry || !type || (type.footprint.cols === type.footprint.rows && !type.wall)) return;
        // a wall walks its four quarter turns (which side its back is on matters)
        const turn = type.wall
            ? nextWallTurn(!!entry.at.rotated, !!entry.at.flipped)
            : { rotated: !entry.at.rotated, flipped: false };
        const rotated: SceneUnit = { ...entry, at: { ...entry.at, rotated: turn.rotated, flipped: turn.flipped } };
        if (!rotated.at.rotated) delete rotated.at.rotated;
        if (!rotated.at.flipped) delete rotated.at.flipped;
        if (!this.fits(type, rotated, this.applied.units[sel.index] ?? null)) {
            this.flash(t('editor:noRoom', { defaultValue: 'No room there' }));
            return;
        }
        const next = structuredClone(this.view);
        next.scene.units[sel.index] = rotated;
        if (this.push(this.toCanonical(next))) this.apply(sel);
    }

    private onKey(e: KeyboardEvent): void {
        const target = e.target as HTMLElement | null;
        if (target && (target.tagName === 'INPUT' || target.tagName === 'SELECT' || target.tagName === 'TEXTAREA')) return;
        const mod = e.metaKey || e.ctrlKey;
        const key = e.key.toLowerCase();
        let handled = true;
        if (mod && key === 'z' && !e.shiftKey) this.undo();
        else if ((mod && key === 'z' && e.shiftKey) || (mod && key === 'y')) this.redo();
        else if (mod) handled = false;
        else if (key === 'delete' || key === 'backspace') {
            this.erase(this.selections());
        } else if (key === '[') this.changeLevel(-1);
        else if (key === ']') this.changeLevel(1);
        else if (key === 'r' && this.tool !== 'play' && this.tool !== 'terrain') this.rotateSelected();
        else if (key === 'tab') this.switchSide();
        else handled = false;
        if (handled) {
            e.preventDefault();
            e.stopImmediatePropagation();
        }
    }

    private setTool(tool: Tool): void {
        this.tool = tool;
        this.applyTool();
        if (tool === 'erase' || tool === 'terrain') this.host.placement.deselect();
        this.render();
    }

    private flash(text: string): void {
        const el = this.root.querySelector<HTMLElement>('.se-status');
        if (!el) return;
        el.textContent = text;
        if (this.statusTimer) clearTimeout(this.statusTimer);
        this.statusTimer = setTimeout(() => (el.textContent = ''), 2800);
    }

    // ---- window

    private teamName(team: SceneTeam): string {
        return team === 'player'
            ? t('editor:teamPlayer', { defaultValue: 'Player' })
            : team === 'enemy'
              ? t('editor:teamEnemy', { defaultValue: 'Enemy' })
              : t('editor:teamHorde', { defaultValue: DISPLAY.hordeShort });
    }

    /** teams as the board shows them, named as the scenario means them */
    private canonicalTeam(viewTeam: SceneTeam): SceneTeam {
        if (this.side === 'player' || viewTeam === 'horde') return viewTeam;
        return viewTeam === 'player' ? 'enemy' : 'player';
    }

    private renderSelection(): void {
        const unit = this.host.placement.selectedUnit;
        this.shownSelection = unit;
        const sel = this.selectionOf(unit);
        const types = this.host.types;
        const view = this.view;
        if (!sel) {
            this.selectionEl.innerHTML = `<div class="se-muted">${t('editor:nothingSelected', { defaultValue: 'Nothing selected' })}</div>`;
            return;
        }
        let label: string;
        let level: number;
        let canRotate = false;
        if (sel.kind === 'unit') {
            const entry = view.scene.units[sel.index];
            const type = entry ? types.byId(entry.typeId) : null;
            label = `${esc(type?.name ?? entry?.typeId ?? '?')} · ${this.teamName(this.canonicalTeam(entry?.team ?? 'player'))}`;
            level = entry?.level ?? 1;
            canRotate = !!type && type.footprint.cols !== type.footprint.rows;
        } else {
            const type = types.byId(sel.typeId);
            const state = view.scene.buildings[sel.team][sel.typeId];
            label = `${esc(type?.name ?? sel.typeId)} · ${this.teamName(this.canonicalTeam(sel.team))}`;
            level = state ? state.level : 1;
        }
        this.selectionEl.innerHTML =
            `<div class="se-sel-name">${label}</div>` +
            `<div class="se-row">${t('editor:level', { defaultValue: 'Level' })} ` +
            `<button type="button" class="se-level-down" title="[">−</button>` +
            `<span class="se-level">${level}</span>` +
            `<button type="button" class="se-level-up" title="]">+</button>` +
            (canRotate ? `<button type="button" class="se-rotate" title="R">${t('editor:rotate', { defaultValue: 'Rotate' })}</button>` : '') +
            `<button type="button" class="se-delete" title="Del">${t('editor:delete', { defaultValue: 'Delete' })}</button>` +
            `</div>`;
        this.selectionEl.querySelector('.se-level-down')?.addEventListener('click', () => this.changeLevel(-1));
        this.selectionEl.querySelector('.se-level-up')?.addEventListener('click', () => this.changeLevel(1));
        this.selectionEl.querySelector('.se-rotate')?.addEventListener('click', () => this.rotateSelected());
        this.selectionEl.querySelector('.se-delete')?.addEventListener('click', () => {
            this.erase(this.selections());
        });
    }

    /**
     * Redraw after an input's change: it fires on blur, which a press on a
     * button of this window causes — a redraw right then would swap that
     * button out before its click.
     */
    private renderSoon(): void {
        if (!this.root.isConnected) return;
        this.renderPending = true;
        if (this.pressingWindow) return;
        this.renderPending = false;
        this.render();
    }

    private render(): void {
        this.renderPending = false;
        const types = this.host.types;
        const draft = this.draft;
        const issues = this.host.issues(draft);
        const errors = issues.filter((i) => i.level === 'error');
        const warnings = issues.filter((i) => i.level === 'warning');
        const preset = mapPresetOf(draft.map);
        const btn = (
            cls: string,
            label: string,
            opts: { active?: boolean; disabled?: boolean; data?: string; title?: string; style?: string } = {},
        ) =>
            `<button type="button" class="${cls}${opts.active ? ' active' : ''}"${opts.disabled ? ' disabled' : ''}${opts.data ? ` ${opts.data}` : ''}${opts.title ? ` title="${esc(opts.title)}"` : ''}${opts.style ? ` style="${opts.style}"` : ''}>${label}</button>`;
        // counts as the scenario means them (player = the real player)
        const counts = { player: 0, enemy: 0, horde: 0 };
        for (const u of draft.scene.units) counts[u.team]++;
        const sideColor = colorForBattleTeam(this.side).css;
        const value = armyValue(types, draft, this.host.prices);

        this.host.sideSwitch(
            {
                building: this.teamName(this.side),
                other: this.teamName(this.side === 'player' ? 'enemy' : 'player'),
                color: sideColor,
            },
            () => this.switchSide(),
        );
        this.root.classList.toggle('collapsed', this.collapsed);
        this.root.innerHTML =
            `<div class="se-head">` +
            `<span class="se-title">${t('editor:title', { defaultValue: 'Scenario editor' })}</span>` +
            `<button type="button" class="se-collapse" title="${esc(t('editor:collapse', { defaultValue: 'Fold the window' }))}">${this.collapsed ? '▸' : '▾'}</button>` +
            `</div>`;
        const head = this.root.querySelector<HTMLElement>('.se-head')!;
        this.wireWindowDrag(head);
        head.querySelector('.se-collapse')!.addEventListener('click', () => {
            this.collapsed = !this.collapsed;
            this.render();
        });
        this.root.appendChild(this.bodyEl);
        const armyLine = (['player', 'enemy', 'horde'] as const)
            .filter((team) => team !== 'horde' || counts.horde > 0)
            .map((team) => `${this.teamName(team)} ${counts[team]} · ${Math.round(value[team])}`)
            .join(' — ');
        this.bodyEl.innerHTML =
            // the scenario: its package (if any) and name
            `<div class="se-section">` +
            (this.host.packageName
                ? `<label class="se-rule"><span>${t('editor:packageName', { defaultValue: 'Package (saved with Save into package)' })}</span>` +
                  `<input class="se-package-name" type="text" maxlength="60" value="${esc(this.packageNameDraft ?? this.host.packageName)}"></label>`
                : '') +
            `<input class="se-name" type="text" maxlength="60" value="${esc(draft.name)}"` +
            ` placeholder="${esc(t('editor:scenarioNamePlaceholder', { defaultValue: 'Scenario name' }))}"` +
            ` title="${esc(t('editor:scenarioName', { defaultValue: 'Scenario name (level title)' }))}">` +
            `</div>` +
            // what both sides hold (which one is being built: the switch under End Deployment)
            `<div class="se-section">` +
            `<div class="se-muted" title="${esc(t('editor:armyValueTip', { defaultValue: 'Packs · army value in supply (units, levels, runes, talents)' }))}">${armyLine}</div>` +
            (lastTestResult()
                ? `<div class="se-muted se-last-test">${t('editor:lastTest', { defaultValue: 'Last test' })}: ${esc(lastTestResult()!)}</div>`
                : '') +
            `</div>` +
            // tools, and what the active one needs
            `<div class="se-section">` +
            `<div class="se-row se-tools">` +
            btn('se-tool', t('editor:toolPlay', { defaultValue: 'Game UI' }), {
                active: this.tool === 'play',
                data: 'data-tool="play"',
                title: t('editor:toolPlayTip', { defaultValue: 'Build with the normal game UI: shop, move, talents, runes — all free' }),
            }) +
            btn('se-tool', t('editor:toolErase', { defaultValue: 'Erase' }), { active: this.tool === 'erase', data: 'data-tool="erase"' }) +
            (this.host.terrain
                ? btn('se-tool', t('editor:toolTerrain', { defaultValue: 'Terrain' }), {
                      active: this.tool === 'terrain',
                      data: 'data-tool="terrain"',
                      title: t('editor:toolTerrainTip', { defaultValue: 'Sculpt the ground, paint it, plant trees — saved with the scenario' }),
                  })
                : '') +
            `</div>` +
            (this.tool === 'terrain' ? `<div class="se-terrain-slot"></div>` : '') +
            `</div>`;
        // the terrain panel is the terrain editor's own (built once, kept across redraws)
        const terrainSlot = this.bodyEl.querySelector('.se-terrain-slot');
        if (terrainSlot && this.host.terrain) terrainSlot.replaceWith(this.host.terrain.panel);
        if (this.tool !== 'terrain') this.bodyEl.appendChild(this.selectionEl);
        this.renderSelection();
        const rest = document.createElement('div');
        rest.innerHTML =
            // the board itself
            `<div class="se-section">` +
            `<div class="se-row"><label>${t('editor:map', { defaultValue: 'Board' })} <select class="se-map">` +
            (Object.keys(MAP_PRESETS) as MapPresetId[])
                .map((id) => {
                    const m = MAP_PRESETS[id];
                    return `<option value="${id}"${preset === id ? ' selected' : ''}>${id} · ${m.zoneCols}×${m.zoneRows}</option>`;
                })
                .join('') +
            (preset === null ? `<option value="" selected>custom · ${draft.map.zoneCols}×${draft.map.zoneRows}</option>` : '') +
            `</select></label></div>` +
            `<div class="se-row">${t('editor:baseBuildings', { defaultValue: 'Base buildings' })} ` +
            (['player', 'enemy'] as const)
                .map(
                    (side) =>
                        `<label><input type="checkbox" class="se-base" data-side="${side}"${hasBaseBuildings(types, draft, side) ? ' checked' : ''}> ${this.teamName(side)}</label>`,
                )
                .join('') +
            `</div>` +
            `<div class="se-row">` +
            btn('se-clear', t('editor:clearSide', { defaultValue: 'Clear this side' }), { disabled: counts[this.side] === 0 }) +
            (counts.horde > 0 ? btn('se-clear-horde', t('editor:clearHorde', { name: DISPLAY.hordeShort, defaultValue: 'Clear: {{name}}' })) : '') +
            `</div>` +
            `</div>` +
            this.grantsHtml(btn) +
            `<details class="se-section se-rules"${this.rulesOpen ? ' open' : ''}>` +
            `<summary>${t('editor:rules', { defaultValue: 'Rules' })}</summary>` +
            rulesHtml(draft, types) +
            `</details>` +
            // saved as you go (see EditorSession.persistSoon) — only a package's scenario has a button
            `<div class="se-footer">` +
            (this.host.packageName
                ? `<div class="se-row">` +
                  btn('se-save-into', t('editor:saveInto', { defaultValue: 'Save into package' }), {
                      disabled: errors.length > 0,
                      title: t('editor:saveIntoTip', {
                          defaultValue: 'Into “{{name}}”: replaces this scenario, or adds it as the next level',
                          name: this.host.packageName,
                      }),
                  }) +
                  `</div>`
                : '') +
            (errors.length + warnings.length > 0
                ? `<div class="se-issues${errors.length ? ' error' : ''}" title="${esc(issues.map((i) => `${i.level}: ${i.message}`).join('\n'))}">` +
                  (errors.length
                      ? `${errors.length} error${errors.length === 1 ? '' : 's'} — ${t('editor:notSavedUntilFixed', { defaultValue: 'not saved until fixed' })}`
                      : '') +
                  (errors.length && warnings.length ? ' · ' : '') +
                  (warnings.length ? `${warnings.length} warning${warnings.length === 1 ? '' : 's'}` : '') +
                  `</div>`
                : '') +
            `<div class="se-status"></div>` +
            `</div>`;
        while (rest.firstChild) this.bodyEl.appendChild(rest.firstChild);
        this.wireWindow();
    }

    /**
     * Spells & runes: everything a side can hold in its bag — a click puts one into the bag
     * of the side being built (it starts the scenario with it), a click on one it holds
     * takes it out again.
     */
    private grantsHtml(btn: (cls: string, label: string, opts?: { data?: string; title?: string }) => string): string {
        const types = this.host.types;
        // the side being built is the view's player side
        const stock = this.view.scene.inventory?.player ?? { spells: [], runes: [] };
        const counted = (ids: readonly string[]) => {
            const n = new Map<string, number>();
            for (const id of ids) n.set(id, (n.get(id) ?? 0) + 1);
            return [...n];
        };
        const spellLabel = (id: string) => {
            const def = types.tactic(id);
            return `${def ? iconHtml(def.icon) : ''}${esc(tacticName(id, def?.name))}`;
        };
        const runeLabel = (id: string) => {
            const def = types.rune(id);
            return `${def ? iconHtml(def.icon) : ''}${esc(itemName(id, def?.name))}`;
        };
        const held = [
            ...counted(stock.spells).map(([id, n]) =>
                btn('se-grant active', `${spellLabel(id)}${n > 1 ? ` ×${n}` : ''}`, {
                    data: `data-grant="spells" data-id="${esc(id)}" data-take="1"`,
                    title: t('editor:grantTake', { defaultValue: 'Click: take one out again' }),
                }),
            ),
            ...counted(stock.runes).map(([id, n]) =>
                btn('se-grant active', `${runeLabel(id)}${n > 1 ? ` ×${n}` : ''}`, {
                    data: `data-grant="runes" data-id="${esc(id)}" data-take="1"`,
                    title: t('editor:grantTake', { defaultValue: 'Click: take one out again' }),
                }),
            ),
        ];
        const give = t('editor:grantGive', { defaultValue: 'Click: into the bag of the side being built' });
        const runeIds = [...types.baseRuneIds, ...types.advancedRuneIds];
        return (
            `<details class="se-section se-grants"${this.grantsOpen ? ' open' : ''}>` +
            `<summary>${t('editor:grants', { defaultValue: 'Spells & runes' })}` +
            (held.length ? ` · ${stock.spells.length + stock.runes.length}` : '') +
            `</summary>` +
            `<div class="se-grant-head">${t('editor:grantHeld', { defaultValue: '{{side}} starts with', side: this.teamName(this.side) })}</div>` +
            `<div class="se-grant-list">${held.length ? held.join('') : `<span class="se-muted">${t('editor:grantNone', { defaultValue: 'nothing yet' })}</span>`}</div>` +
            `<div class="se-grant-head">${t('editor:grantSpells', { defaultValue: 'Spells' })}</div>` +
            `<div class="se-grant-list">` +
            types.tactics.map((def) => btn('se-grant', spellLabel(def.id), { data: `data-grant="spells" data-id="${esc(def.id)}"`, title: give })).join('') +
            `</div>` +
            `<div class="se-grant-head">${t('editor:grantRunes', { defaultValue: 'Runes' })}</div>` +
            `<div class="se-grant-list">` +
            runeIds.map((id) => btn('se-grant', runeLabel(id), { data: `data-grant="runes" data-id="${esc(id)}"`, title: give })).join('') +
            `</div>` +
            `</details>`
        );
    }

    /** one spell or rune into (or, `take`, out of) the bag of the side being built */
    private grant(kind: 'spells' | 'runes', id: string, take: boolean): void {
        const nextView = structuredClone(this.view);
        const inv = (nextView.scene.inventory ??= { player: { spells: [], runes: [] }, enemy: { spells: [], runes: [] } });
        const bag = inv.player[kind];
        if (take) {
            const at = bag.lastIndexOf(id);
            if (at < 0) return;
            bag.splice(at, 1);
        } else {
            bag.push(id);
        }
        this.commitView(nextView);
    }

    private wireWindow(): void {
        const on = (selector: string, handler: (el: HTMLElement) => void) => {
            for (const el of this.bodyEl.querySelectorAll<HTMLElement>(selector)) el.addEventListener('click', () => handler(el));
        };
        on('.se-tool', (el) => this.setTool(el.dataset.tool as Tool));
        on('.se-clear', () => {
            const next = withoutTeam(this.draft, this.side);
            if (this.push(next)) this.apply(null);
        });
        on('.se-clear-horde', () => {
            if (this.push(withoutTeam(this.draft, 'horde'))) this.apply(null);
        });
        const busy = (el: HTMLElement, run: () => Promise<string>) => {
            (el as HTMLButtonElement).disabled = true;
            void run()
                .then((status) => this.flash(status))
                .catch((e: unknown) => this.flash(e instanceof Error ? e.message : String(e)))
                .finally(() => ((el as HTMLButtonElement).disabled = false));
        };
        on('.se-save-into', (el) =>
            busy(el, async () => {
                const packageName = this.packageNameDraft?.trim();
                const result = await this.host.saveInto(this.draft, packageName && packageName !== this.host.packageName ? packageName : undefined);
                if (result.id !== this.draft.id) {
                    const next = structuredClone(this.draft);
                    next.id = result.id;
                    this.push(next);
                }
                this.host.autosave(this.draft);
                if (result.reopen) {
                    this.carry();
                    result.reopen(this.draft);
                }
                return result.status;
            }),
        );
        const grants = this.bodyEl.querySelector<HTMLDetailsElement>('.se-grants');
        if (grants) {
            grants.addEventListener('toggle', () => (this.grantsOpen = grants.open));
            for (const el of grants.querySelectorAll<HTMLElement>('[data-grant]')) {
                el.addEventListener('click', () => this.grant(el.dataset.grant as 'spells' | 'runes', el.dataset.id!, el.dataset.take === '1'));
            }
        }
        const rules = this.bodyEl.querySelector<HTMLDetailsElement>('.se-rules');
        if (rules) {
            rules.addEventListener('toggle', () => (this.rulesOpen = rules.open));
            wireRules(rules, () => this.draft, this.host.types, (next) => {
                // rules don't touch the board: record, keep, redraw
                if (this.push(next)) {
                    this.host.autosave(this.draft);
                    this.renderSoon();
                }
            });
        }

        const packageName = this.bodyEl.querySelector<HTMLInputElement>('.se-package-name');
        packageName?.addEventListener('input', () => (this.packageNameDraft = packageName.value));
        const name = this.bodyEl.querySelector<HTMLInputElement>('.se-name');
        name?.addEventListener('change', () => {
            const value = name.value.trim();
            if (!value || value === this.draft.name) return;
            const next = structuredClone(this.draft);
            next.name = value;
            if (this.push(next)) {
                this.host.autosave(this.draft);
                this.renderSoon();
            }
        });
        const map = this.bodyEl.querySelector<HTMLSelectElement>('.se-map');
        map?.addEventListener('change', () => {
            const preset = MAP_PRESETS[map.value as MapPresetId];
            if (!preset) return;
            const { def, removed } = withMap(this.host.types, this.draft, preset);
            if (removed.length > 0) {
                const ok = window.confirm(
                    t('editor:mapRemoves', {
                        defaultValue: '{{n}} placed units do not fit the new board and will be removed (Undo brings them back). Continue?',
                        n: removed.length,
                    }),
                );
                if (!ok) {
                    this.render();
                    return;
                }
            }
            if (this.host.terrain?.sculpted) {
                const ok = window.confirm(
                    t('editor:mapDropsTerrain', {
                        defaultValue: 'The sculpted terrain is made for this board size and will be thrown away. Continue?',
                    }),
                );
                if (!ok) {
                    this.render();
                    return;
                }
            }
            this.push(def);
            this.changeBoardSize(def);
        });
        for (const box of this.bodyEl.querySelectorAll<HTMLInputElement>('.se-base')) {
            box.addEventListener('change', () => {
                const side = box.dataset.side as Side;
                if (this.push(tidyDraft(withBaseBuildings(this.host.types, this.draft, side, box.checked)))) this.apply(null);
            });
        }
    }
}

// ---- test battle

export interface TestBattleSummary {
    /** who has field units left: player, enemy, both (time ran out) or neither */
    outcome: 'player' | 'enemy' | 'draw' | 'timeout';
    seconds: number;
    packs: Record<'player' | 'enemy' | 'horde', { standing: number; total: number }>;
    members: Record<'player' | 'enemy' | 'horde', { alive: number; total: number }>;
    /** damage each side's HP would take */
    damage: { player: number; enemy: number };
}

/** the last test battle's result line (the editor window shows it after the automatic return) */
export function lastTestResult(): string | null {
    return testResults[0]?.line ?? null;
}

/** earlier test results this tab, newest first — to compare tweaks of a board */
const testResults: { line: string; board: string }[] = [];
const TEST_RESULTS_KEPT = 6;

/** The strip over a test battle: back to the editor any time, the result at the end. */
export class TestBattleBar {
    private readonly root: HTMLDivElement;

    constructor(
        wrapper: HTMLElement,
        cb: { onBack(): void; onSkip(): void; onRestart(): void },
        /** the board being tested (to mark results of other boards) */
        private readonly board: string = '',
    ) {
        this.root = document.createElement('div');
        this.root.className = 'mechili-test-battle';
        this.root.addEventListener('pointerdown', (e) => e.stopPropagation());
        this.root.innerHTML =
            `<div class="tb-row"><span class="tb-title">${t('editor:testBattle', { defaultValue: 'Test battle' })}</span>` +
            `<button type="button" class="tb-restart">${t('editor:restartTest', { defaultValue: 'Restart' })}</button>` +
            `<button type="button" class="tb-skip">${t('editor:skipToResult', { defaultValue: 'Skip to result' })}</button>` +
            `<button type="button" class="tb-back">${t('editor:backToEditor', { defaultValue: 'Back to editor' })}</button></div>` +
            `<div class="tb-result"></div>`;
        this.root.querySelector('.tb-back')!.addEventListener('click', () => cb.onBack());
        this.root.querySelector('.tb-restart')!.addEventListener('click', () => cb.onRestart());
        this.root.querySelector('.tb-skip')!.addEventListener('click', () => cb.onSkip());
        wrapper.appendChild(this.root);
    }

    showResult(summary: TestBattleSummary): void {
        const el = this.root.querySelector<HTMLElement>('.tb-result')!;
        const headline =
            summary.outcome === 'player'
                ? t('editor:resultPlayer', { defaultValue: 'Player wins' })
                : summary.outcome === 'enemy'
                  ? t('editor:resultEnemy', { defaultValue: 'Enemy wins' })
                  : summary.outcome === 'timeout'
                    ? t('editor:resultTimeout', { defaultValue: 'Time ran out' })
                    : t('editor:resultDraw', { defaultValue: 'Nobody left standing' });
        const line = (team: 'player' | 'enemy' | 'horde', label: string) => {
            const p = summary.packs[team];
            const m = summary.members[team];
            if (p.total === 0) return '';
            const damage = team === 'horde' ? '' : ` · ${t('editor:damageTaken', { defaultValue: 'takes' })} ${Math.round(summary.damage[team])}`;
            return `<div class="tb-side" style="--se-team:${colorForBattleTeam(team).css}"><b>${label}</b> ${p.standing}/${p.total} packs · ${m.alive}/${m.total} units${damage}</div>`;
        };
        const earlier = testResults
            .map((r) => `<div class="tb-earlier${r.board === this.board ? '' : ' other'}" title="${r.board === this.board ? 'same board' : 'a different board'}">${esc(r.line)}</div>`)
            .join('');
        const short = `${headline} · ${summary.seconds.toFixed(1)}s · ${summary.packs.player.standing}/${summary.packs.player.total} vs ${summary.packs.enemy.standing}/${summary.packs.enemy.total}`;
        testResults.unshift({ line: short, board: this.board });
        testResults.length = Math.min(testResults.length, TEST_RESULTS_KEPT);
        el.innerHTML =
            `<div class="tb-headline">${headline} · ${summary.seconds.toFixed(1)}s</div>` +
            line('player', t('editor:teamPlayer', { defaultValue: 'Player' })) +
            line('enemy', t('editor:teamEnemy', { defaultValue: 'Enemy' })) +
            line('horde', t('editor:teamHorde', { defaultValue: DISPLAY.hordeShort })) +
            (earlier ? `<div class="tb-earlier-head">${t('editor:earlierTests', { defaultValue: 'Earlier tests' })}</div>${earlier}` : '');
        this.root.classList.add('done');
    }

    setUiHidden(hidden: boolean): void {
        this.root.classList.toggle('mechili-cinema-hide', hidden);
    }

    remove(): void {
        this.root.remove();
    }
}
