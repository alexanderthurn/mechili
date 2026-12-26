/**
 * Loadout screen — the pregame talent picker (PROGRESSION_PLAN.md §1g).
 *
 * A full-screen 3D stage with the unit on it and the UI floating over the
 * top: unit switcher and stats on the left, talents and slots on the right.
 * Not a menu panel — the model IS the screen, so this is its own overlay
 * rather than a `.m-view` squeezed inside the menu frame.
 *
 * Nothing here is earned or gated — every talent is selectable from the
 * first match (PROGRESSION_PLAN.md §0.1). The only limit is the unit's own
 * slot count, which is balance, not progression.
 */

import {
    activeLoadout,
    defaultLoadout,
    loadoutUnitTypes,
    saveLoadout,
    toggleTech,
    type Loadout,
} from '../game/loadouts';
import { allowedTechIds, techSlotLimit } from '../game/techCatalog';
import { hasAnimatedModel } from '../game/unitAnimated';
import { hasUnitModel } from '../game/unitModels';
import { BASE_TYPES, techDescription, techIcon, type UnitType } from '../game/units';
import { t, techName, unitName as localizedUnitName } from '../i18n';
import { CardSpellTips } from './cardSpellTip';
import { cssUrl, iconHtml } from './iconAtlas';
import { assetUrl } from '../game/assets';
import { unitStatRows } from './unitStats';
import { createShowcaseViewer, type ShowcaseViewer } from './modelViewer';
import { createUnitIconPainter, ROSTER_SAFE } from './unitIcons';
import { audio } from '../game/audio';

export interface LoadoutPanel {
    readonly el: HTMLElement;
    open(): void;
    close(): void;
    /** true while the screen is showing — the menu's Escape handler asks, so
     *  that it yields to this overlay instead of acting underneath it */
    isOpen(): boolean;
}

/**
 * Build the screen. Edits save immediately (there is no OK/Cancel): a
 * loadout is a preference, and a half-applied one is more confusing than an
 * instantly-applied one.
 */
/**
 * How much smaller the model renders once the panels overlay it.
 *
 * On a phone the switcher, stats and talents all sit ON the stage, so a
 * full-size model fights them for the same pixels; shrinking it turns the
 * model into a backdrop, which is what it is at that size. `meshScale` is
 * the viewer's own size lever (see its STAGE_REF_MESH_SCALE note).
 */
/** a unit this big against a soldier (the viewer's stage reference) dwarfs the armory hall:
 *  it stands in the castle yard instead */
const BIG_FROM = 1.6;
const NARROW_MODEL_SCALE = 0.55;
const NARROW_QUERY = '(max-width: 860px)';
/** room enough for the roster as tiles under the stats (CSS: the same query shows .lo-roster) */
const ROSTER_QUERY = '(min-width: 1200px) and (min-height: 760px)';
/** unit portraits painted for the roster tiles (data URLs), kept across openings */
const portraits = new Map<string, string>();

export function createLoadoutPanel(onClose: () => void): LoadoutPanel {
    const el = document.createElement('div');
    el.className = 'mechili-loadout';
    el.style.display = 'none';
    // its room behind the stage: the armory hall — a big unit (a dragon, a war machine) would
    // dwarf it, so that one stands in the castle yard (fading over the hall)
    const hall = document.createElement('div');
    hall.className = 'lo-room';
    // (the paths spelled out in assetUrl: the asset manifest collects them from there)
    hall.style.backgroundImage = cssUrl(assetUrl('ui/loadout-bg.webp'));
    const yard = document.createElement('div');
    yard.className = 'lo-room lo-yard';
    yard.style.backgroundImage = cssUrl(assetUrl('ui/loadout-yard.webp'));
    /** how big the shown unit is (1 a soldier): the room follows */
    const stageRoom = (size: number) => {
        yard.classList.toggle('is-on', size >= BIG_FROM);
    };

    // The stage fills the whole overlay; everything else floats above it.
    const stage = document.createElement('canvas');
    stage.className = 'lo-stage';

    const unitName = document.createElement('div');
    unitName.className = 'lo-unitname';
    const prevBtn = document.createElement('button');
    prevBtn.type = 'button';
    prevBtn.className = 'lo-arrow';
    prevBtn.innerHTML = document.documentElement.dir === 'rtl' ? '&#9654;' : '&#9664;';
    prevBtn.setAttribute('aria-label', t('hud:previousUnit'));
    const nextBtn = document.createElement('button');
    nextBtn.type = 'button';
    nextBtn.className = 'lo-arrow';
    nextBtn.innerHTML = document.documentElement.dir === 'rtl' ? '&#9664;' : '&#9654;';
    nextBtn.setAttribute('aria-label', t('hud:nextUnit'));
    const switcher = document.createElement('div');
    switcher.className = 'lo-switcher';
    switcher.append(prevBtn, unitName, nextBtn);

    const stats = document.createElement('div');
    stats.className = 'lo-stats';

    // Mobile only (CSS hides it elsewhere): stats start collapsed there, so
    // the model and the talents get the screen. Desktop always shows them.
    const statsToggle = document.createElement('button');
    statsToggle.type = 'button';
    statsToggle.className = 'lo-statstoggle';
    let statsOpen = false;
    const syncStatsToggle = () => {
        el.classList.toggle('is-statsopen', statsOpen);
        statsToggle.textContent = statsOpen
            ? `${t('hud:stats')} \u25B4`
            : `${t('hud:stats')} \u25BE`;
        statsToggle.setAttribute('aria-expanded', String(statsOpen));
    };
    statsToggle.addEventListener('click', () => {
        statsOpen = !statsOpen;
        syncStatsToggle();
    });

    // the whole roster as tiles (desktop with room — CSS shows it), each with its portrait:
    // pick a unit at once instead of stepping through them
    const roster = document.createElement('div');
    roster.className = 'lo-roster';

    const left = document.createElement('div');
    left.className = 'lo-left';
    left.append(switcher, statsToggle, stats, roster);

    const techTitle = document.createElement('div');
    techTitle.className = 'lo-paneltitle';
    techTitle.textContent = t('hud:talents');
    const techList = document.createElement('div');
    techList.className = 'lo-techlist';
    const slots = document.createElement('div');
    slots.className = 'lo-slots';
    const right = document.createElement('div');
    right.className = 'lo-right';
    right.append(techTitle, techList, slots);

    const backBtn = document.createElement('button');
    backBtn.type = 'button';
    backBtn.className = 'lo-cornerbtn';
    backBtn.textContent = t('hud:close');
    const resetBtn = document.createElement('button');
    resetBtn.type = 'button';
    resetBtn.className = 'lo-cornerbtn';
    // "all", not "Reset": everything else on this screen is scoped to the
    // selected unit, so an unqualified label would read as "reset the dwarf"
    resetBtn.textContent = t('hud:resetAll');
    const corner = document.createElement('div');
    corner.className = 'lo-corner';
    corner.append(resetBtn, backBtn);

    el.append(hall, yard, stage, left, right, corner);

    const types = loadoutUnitTypes();
    let current: Loadout = defaultLoadout();
    let index = 0;
    /** created on first OPEN, disposed on close — never at construction, or
     *  every player pays for a second WebGL context at startup for a screen
     *  they may never visit */
    let viewer: ShowcaseViewer | null = null;
    /** what the viewer is actually showing, as `unitId:scale` — so toggling a
     *  talent (which re-renders) doesn't reload the same model, while a
     *  resize across the narrow breakpoint DOES re-show it at the new size */
    let shownUnitId = '';
    let isOpen = false;
    /** bound only while this screen is open — each instance adds its own
     *  document-level listeners, so two live at once would show two tips */
    const tips = new CardSpellTips();
    /** touch has no hover, so a tap does the hovering: the FIRST tap on a
     *  talent or slot opens its tip, the second performs the click. Holds
     *  whichever element is currently showing its tip. */
    let tipArmed: HTMLElement | null = null;
    let lastPointerTouch = false;
    tips.onHide = () => {
        tipArmed = null;
    };

    function disarmTip(): void {
        tipArmed = null;
        tips.hide();
    }

    function selected(): UnitType | undefined {
        return types[index];
    }

    function write(next: Loadout): void {
        current = next;
        saveLoadout(next);
    }

    function picksFor(typeId: string): readonly string[] {
        return current.techs[typeId] ?? [];
    }

    function step(delta: number): void {
        if (types.length === 0) return;
        disarmTip();
        index = (index + delta + types.length) % types.length;
        render();
    }

    // Capture phase on the root, so this runs BEFORE the button's own click
    // handler and can swallow the first tap. Delegated, so it keeps working
    // across the re-renders that rebuild both lists.
    el.addEventListener(
        'pointerdown',
        (e) => {
            lastPointerTouch = e.pointerType === 'touch';
        },
        true,
    );
    el.addEventListener(
        'click',
        (e) => {
            // mouse and pen keep hover + immediate click; only touch pays the
            // extra tap, and only for things that actually have a tip
            if (!lastPointerTouch) return;
            const target = e.target;
            if (!(target instanceof Element)) return;
            const hit = target.closest<HTMLElement>('[data-spell-tip]');
            if (!hit) {
                // tapped anything else (arrows, Back, the stage) — just clear
                disarmTip();
                return;
            }
            if (tipArmed === hit) {
                // second tap on the same one: let it through as a real click
                disarmTip();
                return;
            }
            e.preventDefault();
            e.stopPropagation();
            tips.show(hit);
            tipArmed = hit;
        },
        true,
    );

    function renderStats(type: UnitType): void {
        stats.innerHTML = unitStatRows(type)
            .map(
                (s) =>
                    `<div class="lo-stat"><span class="k">${s.label}</span>` +
                    `<span class="v">${s.value}</span></div>`,
            )
            .join('');
    }

    /**
     * Point the shared hover tip (the same one the in-match rune/spell hover
     * uses) at a talent. Attributes go on via `dataset` rather than being
     * interpolated into innerHTML, so quotes and newlines in a description
     * cannot break the markup.
     */
    function attachTechTip(btn: HTMLElement, techId: string): void {
        const tech = BASE_TYPES.talent(techId);
        if (!tech) return;
        btn.dataset.spellTip = '1';
        // both lists hug a screen edge, so the tip flips onto the cursor
        // unless it is pushed further out
        btn.dataset.tipWide = '1';
        btn.dataset.ttitle = techName(tech.id, tech.name);
        btn.dataset.tdesc = techDescription(tech);
        btn.dataset.ticon = techIcon(tech);
    }

    function renderTechs(type: UnitType): void {
        const picks = picksFor(type.id);
        techList.textContent = '';
        for (const id of allowedTechIds(type)) {
            const tech = BASE_TYPES.talent(id);
            if (!tech) continue;
            const on = picks.includes(id);
            const btn = document.createElement('button');
            btn.type = 'button';
            btn.className = `lo-tech${on ? ' is-on' : ''}`;
            attachTechTip(btn, id);
            btn.innerHTML =
                `${iconHtml(techIcon(tech), 'lo-tico mask-ico')}` +
                `<span class="lo-tname">${techName(tech.id, tech.name)}</span>` +
                `<span class="lo-tcost">${tech.cost}</span>`;
            btn.addEventListener('click', () => {
                write(toggleTech(current, type.id, id));
                render();
            });
            techList.appendChild(btn);
        }

        // Slot row: one box per allowed slot, so the limit is visible without
        // a label spelling it out. Filled boxes clear on click.
        const limit = techSlotLimit(type);
        slots.textContent = '';
        for (let i = 0; i < limit; i++) {
            const id = picks[i];
            const tech = id ? BASE_TYPES.talent(id) : null;
            if (!tech) {
                const empty = document.createElement('div');
                empty.className = 'lo-slot is-empty';
                slots.appendChild(empty);
                continue;
            }
            const btn = document.createElement('button');
            btn.type = 'button';
            btn.className = 'lo-slot';
            attachTechTip(btn, tech.id);
            btn.innerHTML = iconHtml(techIcon(tech), 'lo-sico mask-ico');
            btn.addEventListener('click', () => {
                write(toggleTech(current, type.id, tech.id));
                render();
            });
            slots.appendChild(btn);
        }
    }

    /**
     * Show the selected unit's model, creating the viewer on first need.
     *
     * Only marks a unit as shown once its model actually EXISTS: boot assets
     * may still be loading and `ShowcaseViewer.show` no-ops silently then, so
     * recording it as shown anyway would leave an empty stage forever.
     */
    function syncModel(): void {
        const type = selected();
        if (!isOpen || !type) return;
        // Short viewports hide the stage entirely (see the max-height rule in
        // styles/menuStyles.ts). A display:none canvas measures 0, so there is nothing to
        // render — and a renderer left running against it would burn a WebGL
        // context and a rAF loop for something nobody can see.
        if (stage.clientWidth < 1 || stage.clientHeight < 1) {
            stopPortraits();
            viewer?.dispose();
            viewer = null;
            shownUnitId = '';
            return;
        }
        const narrow = window.matchMedia(NARROW_QUERY).matches;
        // a width change across the breakpoint has to re-show at the new
        // scale, so the shown-key carries the scale as well as the unit
        const key = `${type.id}:${narrow ? 'n' : 'w'}`;
        if (shownUnitId === key) return;
        if (!hasUnitModel(type.id) && !hasAnimatedModel(type.id)) return;
        if (!viewer) {
            viewer = createShowcaseViewer(stage, { pedestal: true });
            viewer.onStaged = stageRoom;
            viewer.onClick = () => {
                const type = selected();
                if (type) audio.playUnitSelect(type.id);
            };
        }
        viewer.show(type.id, type.meshScale * (narrow ? NARROW_MODEL_SCALE : 1));
        shownUnitId = key;
    }

    /** the stage can appear or vanish as the window crosses the height
     *  breakpoint, so re-check whenever the viewport changes */
    const onViewportResize = () => {
        syncModel();
        renderRoster();
    };

    /** Escape closes the screen. Bound only while open, and deliberately on
     *  the BUBBLE phase: the menu's own Escape handler runs first, sees this
     *  overlay is open (isMenuBlockingOverlayOpen) and bows out, leaving this
     *  to act. Without that yield it would fall through to "root menu" and
     *  quit the app on Electron. */
    const onKeyDown = (e: KeyboardEvent) => {
        if (e.key !== 'Escape') return;
        e.preventDefault();
        e.stopPropagation();
        close();
    };

    const tiles: HTMLButtonElement[] = [];
    function buildRoster(): void {
        roster.textContent = '';
        tiles.length = 0;
        types.forEach((type, i) => {
            const tile = document.createElement('button');
            tile.type = 'button';
            tile.className = 'lo-tile';
            const name = localizedUnitName(type.id, type.name);
            tile.title = name;
            tile.setAttribute('aria-label', name);
            tile.innerHTML = '<span class="art"></span>';
            tile.addEventListener('click', () => {
                if (index === i) return;
                disarmTip();
                index = i;
                render();
            });
            roster.appendChild(tile);
            tiles.push(tile);
        });
    }

    function renderRoster(): void {
        tiles.forEach((tile, i) => {
            const type = types[i]!;
            tile.classList.toggle('is-on', i === index);
            const art = tile.querySelector<HTMLElement>('.art')!;
            const url = portraits.get(type.id);
            if (url && !art.style.backgroundImage) art.style.backgroundImage = cssUrl(url);
        });
        if (portraitRaf === 0 && viewer && window.matchMedia(ROSTER_QUERY).matches) {
            portraitRaf = requestAnimationFrame(paintNextPortrait);
        }
    }

    /** one missing portrait per frame on the stage's renderer (no stall when the screen opens) */
    let portraitRaf = 0;
    let painter: ReturnType<typeof createUnitIconPainter> | null = null;
    function paintNextPortrait(): void {
        portraitRaf = 0;
        if (!isOpen || !viewer) return;
        const i = types.findIndex((t) => !portraits.has(t.id) && (hasUnitModel(t.id) || hasAnimatedModel(t.id)));
        if (i < 0) {
            painter?.dispose();
            painter = null;
            return;
        }
        painter ??= createUnitIconPainter(viewer.renderer, ROSTER_SAFE);
        const type = types[i]!;
        portraits.set(type.id, painter.paint(type));
        tiles[i]?.querySelector<HTMLElement>('.art')!.style.setProperty('background-image', cssUrl(portraits.get(type.id)!));
        portraitRaf = requestAnimationFrame(paintNextPortrait);
    }

    function stopPortraits(): void {
        cancelAnimationFrame(portraitRaf);
        portraitRaf = 0;
        painter?.dispose();
        painter = null;
    }

    function render(): void {
        const type = selected();
        if (!type) return;
        unitName.textContent = localizedUnitName(type.id, type.name);
        renderStats(type);
        renderTechs(type);
        syncModel();
        renderRoster();
    }

    function open(): void {
        isOpen = true;
        tipArmed = null;
        tips.bind();
        window.addEventListener('resize', onViewportResize);
        window.addEventListener('keydown', onKeyDown);
        syncStatsToggle();
        el.style.display = '';
        current = activeLoadout();
        if (index >= types.length) index = 0;
        if (tiles.length === 0) buildRoster();
        render();
    }

    function close(): void {
        isOpen = false;
        tipArmed = null;
        tips.destroy();
        window.removeEventListener('resize', onViewportResize);
        window.removeEventListener('keydown', onKeyDown);
        el.style.display = 'none';
        stopPortraits();
        // don't leave a second WebGL context alive behind the menu
        viewer?.dispose();
        viewer = null;
        shownUnitId = '';
        onClose();
    }

    prevBtn.addEventListener('click', () => step(-1));
    nextBtn.addEventListener('click', () => step(1));
    // the name itself is a big "next" too
    unitName.addEventListener('click', () => step(1));
    resetBtn.addEventListener('click', () => {
        write(defaultLoadout());
        render();
    });
    backBtn.addEventListener('click', () => close());

    return { el, open, close, isOpen: () => isOpen };
}
