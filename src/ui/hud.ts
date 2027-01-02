import type { Application } from 'pixi.js';
import type { RoundCard, StartCard } from '../game/cards';
import type { TypeRegistry } from '../game/content/typeRegistry';
import { formatMmrDelta } from '../game/mmr';
import { CELL } from '../game/map';
import { DISPLAY } from '../game/displayNames';
import {
    forgeHelpRows,
    forgeRecipeMatch,
    type ForgeSpellPool,
} from '../game/forgeRecipes';
import { elementalLevel } from '../game/runeMix';
import { levelTintCss } from '../game/colors';
import { buildingAbilities } from '../game/buildingAbilities';
import { emoteById, type ChatItem } from '../game/emotes';
import { inputMode } from '../game/inputCapabilities';
import { onPrefsChange, prefs } from '../game/prefs';
import type { SettingGroup } from '../game/settings';
import { isPlayerBuyable, packSizeOf, type UnitType } from '../game/units';
import {
    getLanguage,
    t,
    unitName,
    itemName,
    itemDescription,
    tacticName,
    tacticDescription,
    commanderTitle,
} from '../i18n';
import { glyph } from '../engine/gamepadGlyphs';
import { closeSettings, openSettings } from './settings';
import { removeWithDialogFade, withDialogFade } from './dialogFade';
import { ChatBar } from './chatBar';
import { ChatFloat, ChatLog } from './chatFloat';
import { iconHtml, applyIcon, cssUrl, iconCss, iconMaskCss, moneyHtml, moneyIconHtml } from './iconAtlas';
import { CardSpellTips, encodeTipRows, spellInfoFrameHtml, startCardFaceHtml } from './cardSpellTip';
import { encodeStatRows, packTitle, unitStatRows } from './unitStats';
import { RALLY_ROUTE_ID, withCooldown } from '../game/tactics';
import { registerHoverTipClearer, clearAllHoverTips } from './hoverTips';
import { roundCardFaceHtml } from './roundCardFace';
import { speedKeyHint } from './speedKeys';
import { hudStyles } from '../styles/hudStyles';
import { yearMarksHtml, yearProgressHtml, yearRoleName, type YearProgress } from './yearTally';
import { isUnlimitedBuys, yearWinner } from '../game/settings';
import { audio } from '../game/audio';
import { escapeAttr, escapeHtml } from './escapeHtml';
import * as uiFx from './uiFx';
import { lineIcon } from './lineIcons';

/** what a guest is told about the host reading its deployment (sealedDeploy.ts) */
export type SealSign = 'sealed' | 'open' | 'broken';

export type Phase = 'build' | 'battle' | 'hpDraw';

export type GameOverMember = {
    name: string;
    avatar?: string | null;
    controller: 'human' | 'ai';
    mmrBefore: number;
    mmrAfter: number;
    mmrRated: boolean;
};

export type GameOverDetails = {
    playerTeam: GameOverMember[];
    enemyTeam: GameOverMember[];
};

type CommanderChip = {
    seat: number;
    team: 'player' | 'enemy';
    cardEl: HTMLDivElement;
    portraitEl: HTMLDivElement;
    name: string;
    card: StartCard | null;
    /** custom player face — preferred over specialist atlas icon when set */
    avatar: string | null;
};

/** the battle title's time on screen (hudStyles .mechili-battle-title) */
const BATTLE_TITLE_MS = 1700;
/** the red edge's time on screen, and the least time between two (a drain ticks many times) */
const HURT_MS = 900;
const HURT_EVERY_MS = 2500;

/** Compact / phone chrome — MUST match the size media query in styles/hudStyles.ts */
const PHONE_MQ =
    typeof matchMedia === 'function'
        ? matchMedia('(max-width: 599px), (max-height: 540px)')
        : null;

export function isCompactChrome(): boolean {
    return PHONE_MQ?.matches ?? false;
}

/** Shared permanent HUD stylesheet — refreshed per match for team colors, never removed. */
let sharedHudStyle: HTMLStyleElement | null = null;

/** (the menu's player plate wears the match's chip styling too: main.ts injects it up front) */
export function ensureHudStyleSheet(): void {
    if (!sharedHudStyle) {
        sharedHudStyle = document.createElement('style');
        document.head.appendChild(sharedHudStyle);
    }
    sharedHudStyle.textContent = hudStyles();
}

/** For texts set every frame: writing the same one again still costs a style and layout pass. */
function setText(el: Element, text: string): void {
    if (el.textContent !== text) el.textContent = text;
}

function picksEqual(
    a: { round: number; title: string; body: string }[],
    b: { round: number; title: string; body: string }[],
): boolean {
    if (a.length !== b.length) return false;
    for (let i = 0; i < a.length; i++) {
        const x = a[i]!;
        const y = b[i]!;
        if (x.round !== y.round || x.title !== y.title || x.body !== y.body) return false;
    }
    return true;
}

/** one buyable/owned action in the detail panel, rendered as a square tile */
interface ActionTile {
    /** the data-* attribute string the click handler dispatches on, e.g. `data-tech="ap"` */
    data: string;
    icon: string;
    /** a picture shown instead of the icon (a unit's rendered portrait, see setUnitIcons) */
    art?: string;
    title: string;
    desc: string;
    /** supply price; negative = a refund. Omitted when there's nothing to pay. */
    cost?: number;
    /** buy = affordable, locked = can't act (unaffordable / needs XP), owned = already have it */
    state: 'buy' | 'locked' | 'owned';
    /** small extra line in the hover frame (e.g. why it's locked) */
    note?: string;
    /** a switch that is on (shows ✓ but stays clickable, to switch it off) */
    on?: boolean;
}

/** how long the bag shows its raised and new runes at a round's start (hudStyles' rune-raised / rune-new) */
const RUNE_NEWS_MS = 2400;

/** one step the group panel offers (see groupActions.ts): count pieces, the whole price */
export interface GroupTileInfo {
    id: 'level' | 'gate' | 'archers' | 'postAlt' | 'walkway' | 'sellNew';
    /** 'postAlt': the type bought onto the posts instead of an archer (the wall ballista) */
    typeId?: string;
    count: number;
    cost: number;
    /** all of it can be paid now (supply, and buys for archers) */
    affordable: boolean;
    /** why not, when not */
    note?: string;
}

/** the panel for several selected units */
export interface GroupSelectionInfo {
    /** what is selected, by type, e.g. 6× Stone Wall, 2× Gate */
    kinds: { name: string; count: number }[];
    count: number;
    tiles: GroupTileInfo[];
    /** the gate's portrait for the gate tile */
    gateTypeId?: string;
}

/** what the stats panel shows for a selected pack or single mech */
/** a type that can be bought onto a building's posts instead of an archer (UnitType.postAs) */
export interface PostAltInfo {
    typeId: string;
    cost: number;
    /** posts it takes */
    slots: number;
    /** enough free posts for it */
    room: boolean;
    affordable: boolean;
}

export interface SelectionInfo {
    name: string;
    /** local perspective: drives team-color CSS */
    team: 'player' | 'enemy' | 'horde';
    /** display name of the owning player (e.g. "mangoo", "AI") */
    owner: string;
    /** what layers this unit can attack — shown as the first stat row */
    hits: string;
    /** what it is especially strong against ("5x Walls"), after {@link hits} on its line; empty = none */
    strengths?: string;
    /** the closing traits line (traitsHtml, HTML: attacks, takes, immune); omitted = hits + strengths only */
    traits?: string;
    hp: number;
    maxHp: number;
    damage: number;
    range: number;
    /** minimum engagement range (dead zone); shown as "min - max". Absent = none. */
    minRange?: number;
    speed: number;
    /** seconds between shots (tech-resolved) */
    attackInterval: number;
    /** area-damage radius; absent = single target */
    splash?: number;
    /** living/total mechs of the pack (1/1 for single mechs and towers) */
    alive: number;
    total: number;
    /** equipped pack items, as squares in the panel */
    items?: {
        icon: string;
        name: string;
        desc: string;
        id?: string;
        /** this-deploy only — drag off to return to bag */
        removable?: boolean;
    }[];
    /** live pack id — needed to unequip a rune from the details panel */
    unitId?: number;
    /** empty item slots accept an armed inventory item (own pack, build phase) */
    itemDropReady?: boolean;
    /** how many item circles to show (per unit type; empty pads unused) */
    itemSlotCount?: number;
    /**
     * Shared Stronghold forge oven. Present only when a Stronghold is selected —
     * runes forge into a spell or advanced rune next deploy.
     */
    forge?: {
        slotCount: number;
        dropReady: boolean;
        /** predicted burn outcome for the current tray */
        hint: string;
        /**
         * When the oven is empty: spells craftable from the player's bag,
         * shown in the empty slot circles — click fills all needed runes.
         */
        suggestions?: {
            tacticId: string;
            icon: string;
            name: string;
            desc: string;
            itemIds: string[];
        }[];
        /** spell/rune that would bake from the current tray (if any) */
        bake?: {
            /** product item id when kind is item — drives level digit */
            id?: string;
            icon: string;
            name: string;
            desc: string;
            ingredientIcons?: string[];
            /** supply to fire the oven for it */
            forgeCost?: number;
        };
        /** tactic ids this side's specialists unlock */
        spellPool?: string[];
        /** the oven has been paid for — it bakes at the next deployment */
        lit?: boolean;
        /** this seat paid for the burn, so it may also take it back */
        canUnlight?: boolean;
        /** affordable only matters while unlit; the tile is the buy button */
        bakeAffordable?: boolean;
        /** parallel to slotCount; null = empty */
        slots: ({
            icon: string;
            name: string;
            desc: string;
            id: string;
            removable?: boolean;
        } | null)[];
    };
    /** what this building's fall costs its owner — shown instead of the
     *  combat stats a structure that cannot shoot has no use for */
    onDestroyed?: string;
    /** lifetime combat record (absent for structures/extras) */
    record?: { damageDealt: number; kills: number; damageTaken: number; damageTakenRaw: number };
    /** veterancy of the pack; xpNext < 0 means max level */
    level: number;
    xp: number;
    xpNext: number;
    /** the buyable next level (own packs, build phase, below max level);
     *  `all` appears when several packs of the kind are ready at once */
    levelUp?: {
        cost: number;
        ready: boolean;
        affordable: boolean;
        all?: { count: number; cost: number; affordable: boolean };
    };
    /** bought this round: it can go again, for this much back */
    sellNew?: number;
    /** the units posted on this one (tower, Stronghold, wall, oliphant) that are ready to level: one level each */
    levelPosted?: { count: number; cost: number; affordable: boolean };
    /** buyable / inspectable tech slots (length = that unit's slot limit; empty = unused) */
    techs?: (
        | { empty: true }
        | {
              empty?: false;
              id: string;
              name: string;
              desc: string;
              icon: string;
              cost: number;
              owned: boolean;
              affordable: boolean;
              /**
               * Live produce-tech cycle (battle). `progress` is 0..1 toward the
               * next spawn; shown as a circular ring on the tech icon.
               */
              produce?: {
                  progress: number;
                  released: number;
                  max: number;
                  done: boolean;
              };
              /**
               * Battle hex / EMP: researched talent is owned but currently
               * inactive on this body (innate talents never set this).
               */
              disabled?: boolean;
          }
    )[];
    /** base buildings render their level as N / maxLevel and hide XP */
    structure?: boolean;
    /** a base building's supply-only level upgrade (own, build phase) */
    towerUpgrade?: { cost: number; affordable: boolean; maxed: boolean; maxLevel: number };
    /** experiment: a wall's walkway — buyable, or already built */
    wallWalk?: { cost: number; affordable: boolean; built: boolean };
    /** the Stronghold's moat (moat.ts); `blocked`: something not mine stands in the ring; `sinks`: how many of mine stand in its water (they may drown) */
    moat?: { cost: number; affordable: boolean; built: boolean; blocked: boolean; sinks: number };
    /** experiment: archers posted on that walkway */
    wallPosts?: { cost: number; owned: number; max: number; affordable: boolean; basket?: boolean; alts?: PostAltInfo[] };
    /** a wall of mine: turn it into a gate (`typeId`, one way); `archers`: posted archers would go */
    makeGate?: { typeId: string; cost: number; affordable: boolean; archers: boolean };
    /** an enemy wall: whether my units go for it (my target mark) — offered while I deploy */
    targetMark?: { on: boolean };
    /** a siege engine of mine: its escort circle's step (0 = off), its radius and how many packs follow (escort.ts) */
    escort?: { step: number; radius: number; following: number };
    /** one of mine that picks how it aims (UnitType.aimModes): its mode, switched by a free button */
    aimMode?: 'default' | 'siege';
    /** the once-per-round level-2 recruit switch (Research Center only) */
    recruit?: { cost: number; active: boolean; affordable: boolean };
    /** +1 deployment for the running round (Command Tower only) */
    deploySlot?: { cost: number; active: boolean; affordable: boolean };
    /** +range for all ranged units this round (Command Tower only) */
    rangeBoost?: { cost: number; bonus: number; active: boolean; affordable: boolean };
    /** +speed for all units this round (Command Tower only) */
    speedBoost?: { cost: number; bonus: number; active: boolean; affordable: boolean };
    /** Credit: +gain now, −debt next deployment (Command Tower only) */
    credit?: { gain: number; debt: number; active: boolean; affordable: boolean };
    /** the permanent sell-ability unlock (Research Center only) */
    sellAbility?: { cost: number; owned: boolean; affordable: boolean };
    /** one-time rally-route charge purchase (Research Center only) */
    rallyRouteAbility?: { cost: number; owned: number; max: number; affordable: boolean };
    /** Stronghold: your own commander's spells, buyable once each */
    forgeSpells?: {
        tacticId: string;
        icon: string;
        name: string;
        desc: string;
        cost: number;
        owned: boolean;
        affordable: boolean;
    }[];
    /** Stronghold: archers on the battlements — one at a time, price climbs */
    /** posted archers on a garrisoned building; `tower`: a Vanguard's single top post */
    strongholdArchers?: { cost: number; owned: number; max: number; affordable: boolean; tower?: boolean; alts?: PostAltInfo[] };
    movePackAbility?: { cost: number; owned: boolean; affordable: boolean };
    /** permanent army-wide boost tracks (Research Center only); label shows the NEXT tier */
    boosts?: { id: 'attack' | 'hp'; label: string; cost: number; affordable: boolean; maxed: boolean }[];
    /** the level units are bought at for the rest of the match (Church): the NEXT one to buy, `pct` dearer than level 1 */
    unitLevel?: { level: number; pct: number; cost: number; affordable: boolean; maxed: boolean };
    /** how many times as big packs are bought for the rest of the match (Church): the NEXT step; no pack grows past the price `max` */
    packSize?: { size: number; max: number; cost: number; affordable: boolean; maxed: boolean };
    /** gift supply to your ally (Stronghold only, team modes) */
    /** ally supply gift (Stronghold, duo+); shown whenever the building is selected */
    sendSupply?: { amount: number; affordable: boolean };
    /** the Stronghold's rune works (my own): what each of my slots makes, and the ones still to buy, in order */
    runeWorks?: {
        slots: RuneWorksRune[];
        /** by rune id: the one a click turns it to */
        nextRune: Record<string, string>;
        toBuy: { cost: number; affordable: boolean }[];
        editable: boolean;
        /** the level of rune all the slots make (1 = base runes), and the next one's price (null: at the top) */
        level: number;
        up: { cost: number; affordable: boolean } | null;
    };
}

export interface RuneWorksRune {
    /** what comes out: the same rune at the works' level, raised further by some commanders */
    makes: string;
    id: string;
    icon: string;
    name: string;
    desc: string;
}

/**
 * HUD built from real HTML: deployment shop (bottom-right), unit inspector
 * (bottom-left), item sidebars, and the round/phase top bar — mounted as a
 * DOM overlay above the three.js / Pixi canvases.
 */
/**
 * The scenario editor's shop: every unit and building type — horde units,
 * off-roster ones and the base building types included (a bought one is an
 * extra building, the board's own stay on the editor's checkboxes) — except
 * board extras, which have their own row. Roster order, then the rest.
 */
/** a shop tile's side (px) */
const SHOP_TILE_PX = 78;
/** more tiles showing than this: they shrink to SHOP_COMPACT_SCALE */
const SHOP_COMPACT_ABOVE = 10;
const SHOP_COMPACT_SCALE = 2 / 3;

/** the editor shop's tabs: everything, then buildings (structures), the horde's units, the rest */
type ShopGroup = 'all' | 'units' | 'horde' | 'buildings';

function shopGroupOf(type: UnitType): Exclude<ShopGroup, 'all'> {
    if (type.structure) return 'buildings';
    if (type.horde) return 'horde';
    return 'units';
}

export function editorShopTypes(types: TypeRegistry): UnitType[] {
    return [...types.all()].filter((t) => !t.extra);
}

/** the menu's addition to a match's chat panel (main.ts: the hall's "open for matches" switch) */
let matchChatExtra: (() => HTMLElement | null) | null = null;
/** …and beside the chat bar (the hall's "someone wants a match" icon) */
let matchChatSide: (() => HTMLElement | null) | null = null;
export function setMatchChatExtra(fn: (() => HTMLElement | null) | null, side: (() => HTMLElement | null) | null = null): void {
    matchChatExtra = fn;
    matchChatSide = side;
}

/** a button the Escape menu shows besides its own (Hud.setPauseExtras) */
export interface PauseExtra {
    label: string;
    onClick(): void;
}

export class Hud {
    onEndDeployment: (() => void) | null = null;
    /** the scenario editor's 🎥: its test battle as a replay */
    onEditorReplay: (() => void) | null = null;
    onSpeedUp: (() => void) | null = null;
    onSpeedDown: (() => void) | null = null;
    onBuyTech: ((techId: string) => void) | null = null;
    /** a tech tile gained/lost hover (or touch-peek) focus — id, or null on leave */
    onTechHover: ((techId: string | null) => void) | null = null;
    onBuyLevel: (() => void) | null = null;
    onLevelAll: (() => void) | null = null;
    onLevelAllGlobal: (() => void) | null = null;
    onLevelPosted: (() => void) | null = null;
    onSellNew: (() => void) | null = null;
    onRecruitLevel: (() => void) | null = null;
    onUpgradeTower: (() => void) | null = null;
    onBuildWallWalk: (() => void) | null = null;
    onDigMoat: (() => void) | null = null;
    /** the mouse is on the moat tile (asked each frame: the panel rebuilds its tiles under the mouse) */
    get moatHovered(): boolean {
        return this.panel.querySelector('[data-moat]:hover') !== null;
    }
    onBuyWallPost: (() => void) | null = null;
    onMakeGate: (() => void) | null = null;
    /** a group panel tile (groupActions.ts) */
    /** typeId: which 'postAlt' step (one per type that stands in for archers) */
    onGroupAction: ((id: GroupTileInfo['id'], typeId?: string) => void) | null = null;
    /** the selected enemy wall's Target switch */
    onToggleTargetMark: (() => void) | null = null;
    /** the escort switch with the talents: its next step */
    onCycleEscort: (() => void) | null = null;
    onCycleAimMode: (() => void) | null = null;
    onBuySellAbility: (() => void) | null = null;
    onBuyRallyRouteAbility: (() => void) | null = null;
    onBuyForgeSpell: ((tacticId: string) => void) | null = null;
    onBuyStrongholdArcher: (() => void) | null = null;
    /** buy a stand-in for an archer (the wall ballista) onto the selected building's posts */
    onBuyPostAlt: ((typeId: string) => void) | null = null;
    onForgeLight: (() => void) | null = null;
    onForgeUnlight: (() => void) | null = null;
    onBuyMovePackAbility: (() => void) | null = null;
    /**
     * Shop unlock fee as THIS seat pays it (Countess Chonk discounts giants).
     * Game overwrites it with a seat-aware pricer; the raw fee is the fallback
     * so the picker never shows a price the dispatcher would reject.
     */
    unlockCostOf: (typeId: string) => number = (typeId) => this.types.unlockCost(typeId);
    /** a unit's plain level 1 price, whatever level this seat buys at — what the unlock picker shows (set by Game) */
    baseCostOf: (type: UnitType) => number = (type) => type.cost;
    /** the pack this seat buys of a type: the type itself, or grown by its pack size (set by Game) */
    packTypeOf: (type: UnitType) => UnitType = (type) => type;
    /** the level this seat's units are bought at right now (set by Game) */
    buyLevelOf: () => number = () => 1;
    onBuyDeploySlot: (() => void) | null = null;
    onBuyRoundRangeBoost: (() => void) | null = null;
    onBuyRoundSpeedBoost: (() => void) | null = null;
    onBuyCredit: (() => void) | null = null;
    onBuyUnitLevel: (() => void) | null = null;
    onBuyPackSize: (() => void) | null = null;
    onBuyBoost: ((boost: 'attack' | 'hp') => void) | null = null;
    /** team modes only: gift supply to your ally, delivered at the start of next round */
    onSendSupply: ((amount: number) => void) | null = null;
    onBuyRuneSlot: (() => void) | null = null;
    onSetRuneSlot: ((slot: number, itemId: string) => void) | null = null;
    onUpgradeRuneWorks: (() => void) | null = null;
    /** pick up a pack item for placement onto a unit (press / drag) */
    onArmItem: ((itemId: string, index: number) => void) | null = null;
    /** drop the armed inventory item onto the selected pack (panel empty slots) */
    onApplyArmedItem: (() => void) | null = null;
    /** clear armed rune/spell (e.g. when starting a pack unequip drag) */
    onCancelInventoryArm: (() => void) | null = null;
    /** drag a this-deploy rune off the pack details slot back into the bag */
    onRemoveItem: ((unitId: number, itemId: string, slot: number) => void) | null = null;
    /** drag/click a this-deploy forge rune back to the inserter's bag */
    onRemoveForge: ((slot: number, itemId: string) => void) | null = null;
    /** empty-forge spell suggestion: place all recipe runes at once */
    onForgeFill: ((itemIds: string[]) => void) | null = null;
    /** while dragging a rune/spell from the strip — keep world hover in sync */
    onInventoryDragMove: ((clientX: number, clientY: number) => void) | null = null;
    /**
     * End of a strip press-drag. `moved` is true when the pointer left the
     * click-slop — then a miss cancels the arm; a short click stays armed.
     */
    onInventoryDragEnd:
        | ((info: {
              clientX: number;
              clientY: number;
              moved: boolean;
              target: Element | null;
          }) => void)
        | null = null;
    onArmTactic: ((tacticId: string, index: number) => void) | null = null;
    onCancelTactic: (() => void) | null = null;
    onResetPlacedTactic: ((tacticId: string, routeId: number) => void) | null = null;
    onUndo: (() => void) | null = null;
    /** opens/closes the pause menu (the ☰ button — Escape has no touch equivalent) */
    onMenuToggle: (() => void) | null = null;
    /** touch stand-in for middle-click: rotate the selected pack */
    onTouchRotate: (() => void) | null = null;
    /** the Move button: pick the selected pack up without moving it yet */
    onTouchPickUp: (() => void) | null = null;
    /** the player sent a chat item (emote or text) */
    onSendChat: ((item: ChatItem) => void) | null = null;
    onUnlockPick: ((typeId: string) => void) | null = null;
    /** shop: buy an always-available base rune (no per-round buy-slot limit) */
    onBuyRune: ((itemId: string) => boolean) | null = null;
    /** shop rune, right click: bought straight into the forge */
    onBuyRuneToForge: ((itemId: string) => boolean) | null = null;
    onQuitToMenu: (() => void) | null = null;
    /** SP defeat only — rebuild the lost round (see Game.requestRetryLastRound) */
    onRetryLastRound: (() => void) | null = null;
    /** Tutorial victory with a lesson still to come — start the next one */
    onNextTutorial: (() => void) | null = null;
    /** grant/revoke live deploy vision for a spectator (own seat). Left null
     *  by a spectating client itself — it has no seat to grant from, so the
     *  badge list below renders plain names with no checkboxes. */
    onGrantSpectatorLive: ((name: string, grant: boolean) => void) | null = null;
    private readonly spectatorBadgeEl: HTMLButtonElement;
    private readonly sealSignEl: HTMLButtonElement;
    private readonly sealNoteEl: HTMLDivElement;
    private lastSealKey = '';
    private spectatorListEl: HTMLDivElement | null = null;
    private lastSpectatorNames: string[] = [];
    private pauseMenu: HTMLDivElement | null = null;
    /** extra buttons in the Escape menu, under Continue (a test battle's: back to the editor, …) */
    private pauseExtras: readonly PauseExtra[] = [];
    private cardOverlay: HTMLDivElement | null = null;
    private cardIntroFading = false;
    private introChromeHidden = false;
    private lastPanelKey = '';
    private report: HTMLDivElement | null = null;

    private readonly supplyFrame: HTMLDivElement;
    private readonly shopColumn: HTMLDivElement;
    private readonly extrasRow: HTMLDivElement;
    private readonly shopPanel: HTMLDivElement;
    private readonly shopGrid: HTMLDivElement;
    private readonly unlockTile: HTMLButtonElement;
    private readonly shopUnitTiles = new Map<string, HTMLButtonElement>();
    /** a scripted lesson's panel highlight waiting for its tile to be drawn */
    private tutSpecRetry: number | null = null;
    /** the scripted lesson's highlight on screen (re-framed when its element is redrawn) */
    private tutSpec: TutorialHighlightSpec | null = null;
    private shopUnlocked: string[] = [];
    private shopUnlockAvailable = false;
    /** the local commander pick has happened (the unlock slot may show) */
    private shopCommanderChosen = false;
    /** the local seat's shop (its commander's own, else null = the normal shop) — what the unlock picker offers */
    private shopPool: readonly string[] | null = null;

    /** the editor shop's open tab (null: no tabs — a match shop shows everything it holds) */
    private shopGroup: ShopGroup | null = null;
    private shopTabsEl: HTMLDivElement | null = null;

    private inShopGroup(tile: HTMLElement): boolean {
        return this.shopGroup === null || this.shopGroup === 'all' || tile.dataset.shopGroup === this.shopGroup;
    }

    private setShopGroup(group: ShopGroup, relayout = true): void {
        this.shopGroup = group;
        for (const tab of this.shopTabsEl?.querySelectorAll<HTMLElement>('.shop-tab') ?? []) {
            tab.classList.toggle('active', tab.dataset.group === group);
        }
        for (const [id, tile] of this.shopUnitTiles) {
            tile.style.display = this.shopUnlocked.includes(id) && this.inShopGroup(tile) ? '' : 'none';
        }
        if (relayout) this.fitShopRows();
    }

    /**
     * Shop tiles pop in, one after another when there are several (a tab switch, a
     * newly unlocked pack). The class comes off when the pop ends: the grid re-appends
     * its tiles on every unlock, and a tile still carrying it would pop again.
     */
    private popShopTiles(tiles: readonly HTMLElement[]): void {
        tiles.forEach((tile, i) => {
            tile.style.animationDelay = `${Math.min(i * 22, 320)}ms`;
            this.replayAnimation(tile, 'is-popping');
            tile.addEventListener('animationend', () => tile.classList.remove('is-popping'), { once: true });
        });
    }

    /** every shop tile showing (a tab switch pops them all) */
    private staggerShopTiles(): void {
        this.popShopTiles(
            [...this.extrasRow.querySelectorAll<HTMLElement>('.shop-tile'), ...this.shopUnitTiles.values()].filter(
                (tile) => tile.style.display !== 'none',
            ),
        );
    }

    setShopPool(pool: readonly string[]): void {
        if (this.shopPool === pool) return;
        this.shopPool = pool;
        this.lastShopKey = '';
        this.lastSupplyKey = '';
    }
    private shopBalance = 0;
    private unitIcons = new Map<string, string>();
    /** talent rows per unit type, pre-encoded for `data-trows` — kept because
     *  the unlock picker builds its tiles as HTML long after setUnitTalents */
    private readonly unitTalentRows = new Map<string, string>();
    private lastShopKey = '';
    /** what setSupply last laid the shop out for (see there) */
    private lastSupplyKey = '';
    /** setShopRuneCost's / setPhase's last arguments: per frame, only a change does work */
    private lastRuneCostKey = '';
    private lastPhaseKey = '';
    private lastShopOrderKey = '';
    private lastLevelAllKey = '';
    private readonly fightBar: HTMLDivElement;
    private readonly playerStackEl: HTMLDivElement;
    private readonly enemyStackEl: HTMLDivElement;
    private commanderChips: CommanderChip[] = [];
    private victorCelebrateEl: HTMLDivElement | null = null;
    private readonly victorCelebrateTimers: number[] = [];
    /** when the winner's portrait starts to fade (performance.now) */
    private victorLeavesAt = 0;
    private playerSpecEl: HTMLSpanElement | null = null;
    private enemySpecEl: HTMLSpanElement | null = null;
    private humanSeat = 0;
    private readonly topBar: HTMLDivElement;
    private readonly panel: HTMLDivElement;
    private readonly roundEl: HTMLSpanElement;
    private readonly timerEl: HTMLSpanElement;
    private readonly endButton: HTMLButtonElement;
    /** End Deployment's tooltip when nothing else claims it (the editor's test hint) */
    private endButtonIdleTitle = '';
    /** the scenario editor's side switch (see setEditorSideSwitch) */
    private readonly editorSideEl: HTMLButtonElement;
    private onEditorSideSwitch: (() => void) | null = null;
    private readonly supplyEl: HTMLSpanElement;
    private readonly supplyAmtEl: HTMLSpanElement;
    private phoneSupplyAmtEl!: HTMLSpanElement;
    /** last painted balance — setSupply runs every frame; avoid rewriting the chip DOM */
    private supplyAmountShown: number | null = null;
    /** the number the supply counter shows right now (it rolls toward supplyAmountShown) */
    private supplyDisplayed: number | null = null;
    private supplyTween = 0;
    /** when the counter last changed — a flood (replay jump) skips the coins */
    private supplyChangedAt = 0;
    /** a buy's own coins are flying: the drop needs no second effect */
    private supplySpendFx = false;
    /** where refunded money flies back from (an undone pack on the board, the undo button) */
    private refundFrom: { point: uiFx.Point; at: number } | null = null;
    /** between-round picks known for each side (enemy empty until intel reveals) */
    private playerRoundPicks: { round: number; title: string; body: string }[] = [];
    private enemyRoundPicks: { round: number; title: string; body: string }[] = [];
    private specDetailOverlay: HTMLDivElement | null = null;
    /** which commander's detail is open (so live pick updates can refresh it) */
    private specDetailSeat: number | null = null;
    private specDetailViaHover = false;
    /** this match's settings, described for the click-to-open panel — set once via setSettingsGroups */
    private settingsGroups: SettingGroup[] = [];
    private settingsDetailOverlay: HTMLDivElement | null = null;
    /** hover tip for forge spells on specialist / round cards */
    private readonly cardSpellTips = new CardSpellTips();
    private unregisterHoverClear: (() => void) | null = null;
    /** the chat's listeners outside this HUD: left there, they keep the whole match in memory */
    private detachChat: (() => void) | null = null;
    /** item ids currently in the selected Stronghold forge (for slot hover preview) */
    private lastForgeOvenIds: string[] = [];
    /** the oven holds a complete recipe — see syncForgeSlotHoverPreview */
    private forgeHasBake = false;
    private lastForgeSpellPool: string[] = [];
    /** bag rune/item ids (human) — with oven, drives owned-ingredient marks */
    private lastBagItemIds: string[] = [];
    private lastForgeOvenKey = '';
    private lastEnemyForgeKey = '';
    private playerHpFill!: HTMLDivElement;
    private enemyHpFill!: HTMLDivElement;
    private playerHpVal!: HTMLSpanElement;
    private enemyHpVal!: HTMLSpanElement;
    private playerMaxHp = 0;
    private enemyMaxHp = 0;
    /** last painted fill ratios / labels — setHp runs every tick */
    private lastHpFillP = Number.NaN;
    private lastHpFillE = Number.NaN;
    private lastHpValP = Number.NaN;
    /** when the red edge last showed for the player's lost health (one per drain, not one per tick) */
    private hurtAt = -Infinity;
    private lastHpValE = Number.NaN;
    /** skip remounting specialist peek when content is unchanged */
    private lastSpecDetailKey = '';
    private readonly speedEl: HTMLButtonElement;
    private readonly undoEl: HTMLButtonElement;
    /** phone: always-visible undo + supply strip (top right, below the enemy card) */
    private phoneStatusEl!: HTMLDivElement;
    private phoneUndoEl!: HTMLButtonElement;
    private phoneSupplyEl!: HTMLSpanElement;
    private phoneMenuEl!: HTMLButtonElement;
    private phoneLevelAllEl!: HTMLButtonElement;
    private readonly levelAllGlobalBtn: HTMLButtonElement;
    private readonly deploysEl: HTMLSpanElement;
    private readonly shopRuneRow: HTMLDivElement;
    private readonly shopRuneButtons: { el: HTMLButtonElement; itemId: string }[] = [];
    private shopRunesSold = true;
    private shopRuneCost = 50;
    private shopRuneBalance = 0;
    private readonly inventoryEl: HTMLDivElement;
    private readonly enemyInventoryEl: HTMLDivElement;
    /** phone-size bottom tab bar; CSS hides it on larger screens */
    private readonly phoneBar: HTMLDivElement;
    private phoneTab: 'shop' | 'unit' | 'tactics' | 'chat' | null = null;
    /** contextual action buttons living inside the bottom bar (touch only) */
    private readonly touchRotateBtn: HTMLButtonElement;
    private readonly touchMoveBtn: HTMLButtonElement;
    private readonly touchLevelBtn: HTMLButtonElement;
    private readonly touchLevelAllBtn: HTMLButtonElement;
    private readonly touchLevelPostedBtn: HTMLButtonElement;
    private readonly touchUpgradeBtn: HTMLButtonElement;
    /** takes a piece bought this round off the board again */
    private readonly touchSellNewBtn: HTMLButtonElement;
    private lastTouchActKey = '';
    /**
     * Selection key we already auto-opened (or the user dismissed) for the
     * unit sheet — prevents reopening every frame / after a manual close.
     */
    private unitSheetAutoKey: string | null = null;
    /** the tile whose info frame is open — touch taps that tile again to act */
    private actionInfoFor: HTMLElement | null = null;
    private itemGhost: HTMLDivElement | null = null;
    /** press-drag from the left inventory strip (runes / spells) */
    private invDrag: {
        pointerId: number;
        startX: number;
        startY: number;
        moved: boolean;
        /** a rune (not a spell) */
        rune: boolean;
    } | null = null;
    /** press-drag a this-deploy rune off a pack details slot */
    private unequipDrag: {
        pointerId: number;
        startX: number;
        startY: number;
        moved: boolean;
        unitId: number;
        itemId: string;
        slot: number;
        icon: string;
        /** pack rune vs Stronghold forge oven */
        kind: 'pack' | 'forge';
    } | null = null;

    private readonly onInvDragMove = (e: PointerEvent) => {
        if (!this.invDrag || e.pointerId !== this.invDrag.pointerId) return;
        if (
            !this.invDrag.moved &&
            Math.hypot(e.clientX - this.invDrag.startX, e.clientY - this.invDrag.startY) > 6
        ) {
            this.invDrag.moved = true;
        }
        this.onInventoryDragMove?.(e.clientX, e.clientY);
        // panel empty slots light up while hovering during a press-drag
        // (the tip of the rune picked up would cover its neighbours)
        if (this.invDrag.moved) clearAllHoverTips();
        const under = this.bagRuneAt(e.clientX, e.clientY) ?? this.elementUnderDrag(e.clientX, e.clientY);
        this.setPanelItemDropReady(!!under?.closest?.('.item-sq.empty, .inv-item.fuses'));
        // the runes it can fuse with light up while it is dragged
        this.inventoryEl.classList.toggle('rune-dragging', this.invDrag.moved);
        // phone: the bag's sheet makes way once the rune leaves it
        if (this.phoneTab === 'tactics' && !this.clientOverPlayerInventory(e.clientX, e.clientY)) this.setPhoneTab(null);
    };

    private readonly onInvDragEnd = (e: PointerEvent) => {
        if (!this.invDrag || e.pointerId !== this.invDrag.pointerId) return;
        if (e.type === 'pointerup' && e.button !== 0) return;
        const drag = this.invDrag;
        this.clearInvDragListeners();
        this.invDrag = null;
        const target = this.bagRuneAt(e.clientX, e.clientY) ?? this.elementUnderDrag(e.clientX, e.clientY);
        this.setPanelItemDropReady(false);
        this.inventoryEl.classList.remove('rune-dragging');
        // the system took the touch away (a call, a gesture): the rune goes back, dropped nowhere
        if (e.type === 'pointercancel' && drag.rune) {
            this.onCancelInventoryArm?.();
            return;
        }
        // a tap picked it up: the board is next
        if (!drag.moved && this.phoneTab === 'tactics') this.setPhoneTab(null);
        this.onInventoryDragEnd?.({
            clientX: e.clientX,
            clientY: e.clientY,
            moved: drag.moved,
            target,
        });
    };

    private readonly onUnequipDragMove = (e: PointerEvent) => {
        if (!this.unequipDrag || e.pointerId !== this.unequipDrag.pointerId) return;
        if (
            !this.unequipDrag.moved &&
            Math.hypot(e.clientX - this.unequipDrag.startX, e.clientY - this.unequipDrag.startY) > 6
        ) {
            this.unequipDrag.moved = true;
            this.ensureUnequipGhost(this.unequipDrag.icon, e.clientX, e.clientY);
        }
        if (this.itemGhost && this.unequipDrag.moved) {
            this.itemGhost.style.left = `${e.clientX - 20}px`;
            this.itemGhost.style.top = `${e.clientY - 20}px`;
        }
    };

    private readonly onUnequipDragEnd = (e: PointerEvent) => {
        if (!this.unequipDrag || e.pointerId !== this.unequipDrag.pointerId) return;
        if (e.type === 'pointerup' && e.button !== 0) return;
        const drag = this.unequipDrag;
        this.clearUnequipDragListeners();
        this.unequipDrag = null;
        this.clearUnequipGhost();
        // touch: short tap only peeks the tooltip — remove via drag-off
        // desktop: click or drag-off removes (release on same slot after a drag cancels)
        if (!drag.moved) {
            if (e.pointerType === 'touch' || inputMode() === 'touch') return;
        } else {
            const under = this.elementUnderDrag(e.clientX, e.clientY);
            const backOnSame =
                under?.closest?.<HTMLElement>('.item-sq.removable')?.dataset.itemSlot ===
                String(drag.slot);
            if (backOnSame) return;
        }
        if (drag.kind === 'forge') this.onRemoveForge?.(drag.slot, drag.itemId);
        else this.onRemoveItem?.(drag.unitId, drag.itemId, drag.slot);
    };

    /** the rune of my bag at this point (a few pixels of slack), whatever floats above it */
    private bagRuneAt(clientX: number, clientY: number): HTMLElement | null {
        const slack = 5;
        for (const el of this.inventoryEl.querySelectorAll<HTMLElement>('.inv-item[data-item]')) {
            const r = el.getBoundingClientRect();
            if (r.width === 0) continue;
            if (clientX >= r.left - slack && clientX <= r.right + slack && clientY >= r.top - slack && clientY <= r.bottom + slack) return el;
        }
        return null;
    }

    /** hit-test under the cursor, ignoring the floating rune/spell ghost */
    private elementUnderDrag(clientX: number, clientY: number): Element | null {
        const ghost = this.itemGhost;
        const prev = ghost?.style.pointerEvents;
        if (ghost) ghost.style.pointerEvents = 'none';
        const el = document.elementFromPoint(clientX, clientY);
        if (ghost) ghost.style.pointerEvents = prev || '';
        return el;
    }

    private clearInvDragListeners(): void {
        window.removeEventListener('pointermove', this.onInvDragMove, true);
        window.removeEventListener('pointerup', this.onInvDragEnd, true);
        window.removeEventListener('pointercancel', this.onInvDragEnd, true);
    }

    private clearUnequipDragListeners(): void {
        window.removeEventListener('pointermove', this.onUnequipDragMove, true);
        window.removeEventListener('pointerup', this.onUnequipDragEnd, true);
        window.removeEventListener('pointercancel', this.onUnequipDragEnd, true);
    }

    private ensureUnequipGhost(icon: string, clientX: number, clientY: number): void {
        if (!this.itemGhost) {
            this.itemGhost = document.createElement('div');
            this.itemGhost.className = 'inv-drag m-icon';
            document.body.appendChild(this.itemGhost);
        }
        this.itemGhost.className = 'inv-drag m-icon unequipping';
        applyIcon(this.itemGhost, icon);
        this.itemGhost.style.left = `${clientX - 20}px`;
        this.itemGhost.style.top = `${clientY - 20}px`;
    }

    private clearUnequipGhost(): void {
        if (!this.itemGhost?.classList.contains('unequipping')) return;
        this.itemGhost.remove();
        this.itemGhost = null;
    }
    private lastInventoryKey = '';
    private lastEnemyInventoryKey = '';
    /** player inventory strip folded flat (titles only) when it wraps past one column */
    private inventoryCollapsed = false;
    /** enemy strip mirrors the left: open until it wraps and the player folds it */
    private enemyInventoryCollapsed = false;
    private deploysLeft = Infinity;
    private extrasBudgetLeft = Infinity;
    /** extras bought up to their own limit this round (UnitType.maxPerRound) */
    private soldOut: readonly string[] = [];
    /** null = every buyable board extra; else whitelist of type ids */
    private boardExtraIdSet: Set<string> | null = null;
    private readonly unlockable: readonly string[] | null;
    private readonly costOf: (type: UnitType) => number;
    private readonly buttons: { el: HTMLButtonElement; type: UnitType }[] = [];
    private readonly boardExtraButtons: HTMLButtonElement[] = [];
    /** every HUD root passed through mount() — needed for teardown */
    private readonly mountedRoots: HTMLElement[] = [];
    /** cinema / screenshot mode — all chrome hidden except the exit hint */
    private uiHidden = false;
    private cinemaHint: HTMLDivElement | null = null;
    private cinemaHintTimer: number | null = null;
    /** Live Shift+R clip timer — interval id while recording. */
    private recordingHintInterval: number | null = null;
    private recordingHintStartedAt = 0;
    /** While set, the live timer chip shows this text instead of the clock. */
    private recordingHintHoldUntil = 0;
    private recordingHintHoldText = '';
    /** Floating pulsating frames that point at tutorial UI targets. */
    private readonly tutCallouts: HTMLDivElement[] = [];
    private tutCalloutTargets: HTMLElement[] = [];
    private tutCalloutRaf: number | null = null;
    private readonly overlayParent: HTMLElement;
    private readonly onItemGhostMove = (e: PointerEvent) => {
        if (!this.itemGhost) return;
        this.itemGhost.style.left = `${e.clientX - 20}px`;
        this.itemGhost.style.top = `${e.clientY - 20}px`;
        if (this.forgeSlotPreviewAnchor === this.itemGhost) {
            this.positionForgeSlotHoverPreview();
        }
    };

    private beginInvDrag(btn: HTMLElement, e: PointerEvent): void {
        this.clearUnequipDragListeners();
        this.unequipDrag = null;
        this.clearUnequipGhost();
        this.clearInvDragListeners();
        this.invDrag = {
            pointerId: e.pointerId,
            startX: e.clientX,
            startY: e.clientY,
            moved: false,
            rune: btn.dataset.item !== undefined,
        };
        // window capture — survives inventory strip re-render when the item arms
        window.addEventListener('pointermove', this.onInvDragMove, true);
        window.addEventListener('pointerup', this.onInvDragEnd, true);
        window.addEventListener('pointercancel', this.onInvDragEnd, true);
        this.onInventoryDragMove?.(e.clientX, e.clientY);
    }

    private beginUnequipDrag(
        e: PointerEvent,
        info: {
            unitId: number;
            itemId: string;
            slot: number;
            icon: string;
            kind: 'pack' | 'forge';
        },
    ): void {
        this.clearInvDragListeners();
        this.invDrag = null;
        this.onCancelInventoryArm?.();
        this.clearUnequipDragListeners();
        this.unequipDrag = {
            pointerId: e.pointerId,
            startX: e.clientX,
            startY: e.clientY,
            moved: false,
            ...info,
        };
        window.addEventListener('pointermove', this.onUnequipDragMove, true);
        window.addEventListener('pointerup', this.onUnequipDragEnd, true);
        window.addEventListener('pointercancel', this.onUnequipDragEnd, true);
    }

    /** the unit and building definitions this match plays with (shop, unlocks) */
    private readonly types: TypeRegistry;

    constructor(
        _app: Application,
        overlayParent: HTMLElement,
        costOf: (type: UnitType) => number,
        onBuy: (type: UnitType) => boolean,
        opts: {
            types: TypeRegistry;
            /**
             * Board extras in the shop: omit/`null` = all buyable extras;
             * `[]` = none; otherwise only these type ids (e.g. Year roles).
             */
            boardExtraIds?: readonly string[] | null;
            /**
             * The scenario editor: the shop holds every type (see editorShopTypes),
             * horde units and buildings included — the editor has no other palette.
             */
            editorShop?: boolean;
            /** false: the shop sells no base runes (their row stays hidden) */
            shopRunes?: boolean;
            /** what the round unlock may add (match rules); null / omitted = any buyable unit */
            unlockable?: readonly string[] | null;
        },
    ) {
        this.types = opts.types;
        this.unlockable = opts.unlockable ?? null;
        this.overlayParent = overlayParent;
        this.costOf = costOf;
        if (opts.boardExtraIds !== undefined && opts.boardExtraIds !== null) {
            this.boardExtraIdSet = new Set(opts.boardExtraIds);
        } else {
            this.boardExtraIdSet = null;
        }

        // Permanent shared sheet (also seeded from menu boot) — refresh team
        // colors for this match, never tear down so orphans stay laid out.
        ensureHudStyleSheet();

        // a tile for every unit any shop can hold — the seat's own shop decides which show
        // (the editor's shop: every type there is)
        const shopUnits = opts.editorShop
            ? editorShopTypes(this.types)
            : this.types.roster.filter((t) => !t.extra && this.types.allShopUnitIds.includes(t.id));
        const allExtras = this.types.roster.filter((t) => t.extra && isPlayerBuyable(t));
        const extraTypes =
            this.boardExtraIdSet === null
                ? allExtras
                : allExtras.filter((t) => this.boardExtraIdSet!.has(t.id));

        const makeShopTile = (type: UnitType): HTMLButtonElement => {
            const button = document.createElement('button');
            button.className = 'shop-tile';
            const name = unitName(type.id, type.name);
            button.innerHTML =
                // (dir: the grid fills from the right, its tiles' names still read their own way)
                `<span class="title" dir="auto">${name}</span>` +
                `<span class="art"></span>` +
                `<span class="cost">${costOf(type)}</span>` +
                `<span class="rune-lvl"></span>`;
            // Framed hover window, same one the shop runes use — the native
            // title could not show the player's chosen talents. The unit name,
            // its base stats (so nobody buys blind: does it hit air?), then
            // the talent list (rows arrive via setUnitTalents); the tile itself
            // already shows the cost. Board extras have no talents — fill the
            // tip from their ability copy so Fire Bolt / Ward Stone aren't title-only.
            button.dataset.spellTip = '1';
            button.dataset.ttitle = type.extra ? name : packTitle(type, name);
            button.dataset.typeId = type.id;
            if (!type.extra) button.dataset.tstats = encodeStatRows(unitStatRows(type, { cost: false }));
            if (type.extra) {
                const abs = buildingAbilities(type);
                if (abs.length > 0) {
                    button.dataset.tdesc = abs.map((a) => a.description).join('\n\n');
                    button.dataset.ticon = abs[0]!.icon;
                }
            }
            button.addEventListener('click', () => {
                // hoverable while unaffordable (see the .unaffordable CSS), so
                // the refusal has to happen here rather than via pointer-events
                if (button.classList.contains('unaffordable')) return;
                const bought = type;
                if (bought.extra && !this.extraTypeAllowed(bought)) return;
                // extras need the field for the place-ghost; regular packs only
                // dismiss the sheet when this buy fills the last deploy slot
                const lastSlot = !bought.extra && this.deploysLeft <= 1;
                const cost = this.costOf(bought);
                const ok = onBuy(bought);
                if (ok) this.fxBuy(button, cost);
                if (ok && (bought.extra || lastSlot)) this.setPhoneTab(null);
            });
            this.buttons.push({ el: button, type });
            return button;
        };

        // deployment shop column (bottom-right): undo on top, extras+level row, unit shop
        this.shopColumn = document.createElement('div');
        this.shopColumn.className = 'mechili-shop-col';

        this.undoEl = document.createElement('button');
        this.undoEl.className = 'undo';
        this.undoEl.innerHTML = `${iconHtml('ui-undo', 'btn-ico mask-ico')} <span class="undo-label">${t('hud:undo')}</span>`;
        this.undoEl.title = t('hud:undoTip');
        this.undoEl.setAttribute('aria-label', t('hud:undo'));
        this.undoEl.addEventListener('click', () => {
            this.setRefundSource(uiFx.centerOf(this.undoEl));
            this.onUndo?.();
        });

        this.supplyFrame = document.createElement('div');
        this.supplyFrame.className = 'mechili-supply clickable';
        this.supplyFrame.title = t('hud:matchSettings');
        this.supplyEl = document.createElement('span');
        this.supplyEl.className = 'supply';
        this.supplyEl.insertAdjacentHTML('afterbegin', moneyIconHtml('supply-ico'));
        this.supplyAmtEl = document.createElement('span');
        this.supplyAmtEl.className = 'supply-amt';
        this.supplyEl.append(this.supplyAmtEl);
        this.supplyFrame.append(this.supplyEl);
        this.supplyFrame.addEventListener('click', () => this.showSettingsDetail());

        const shopToolbar = document.createElement('div');
        shopToolbar.className = 'shop-toolbar';
        shopToolbar.append(this.undoEl, this.supplyFrame);

        this.levelAllGlobalBtn = document.createElement('button');
        this.levelAllGlobalBtn.className = 'level-all-global';
        this.levelAllGlobalBtn.style.display = 'none';
        this.levelAllGlobalBtn.title = t('hud:levelAllDesc');
        this.levelAllGlobalBtn.addEventListener('click', () => this.onLevelAllGlobal?.());

        this.extrasRow = document.createElement('div');
        this.extrasRow.className = 'mechili-extras';
        // Level-all stays in this row even when Campaign hides Ward Stone / Fire Bolt.
        this.extrasRow.append(this.levelAllGlobalBtn);
        for (const type of extraTypes) {
            const tile = makeShopTile(type);
            this.boardExtraButtons.push(tile);
            this.extrasRow.appendChild(tile);
        }

        this.shopPanel = document.createElement('div');
        this.shopPanel.className = 'mechili-shop';

        const shopHeader = document.createElement('div');
        shopHeader.className = 'shop-header';
        this.deploysEl = document.createElement('span');
        this.deploysEl.className = 'unit-cap';
        this.deploysEl.title = t('hud:deploysTitle');
        this.deploysEl.innerHTML =
            `${iconHtml('ui-settings', 'btn-ico mask-ico')}<span class="unit-cap-label"></span>`;
        this.shopRuneRow = document.createElement('div');
        this.shopRuneRow.className = 'shop-runes';
        for (const itemId of this.types.baseRuneIds) {
            const def = this.types.rune(itemId)!;
            const btn = document.createElement('button');
            btn.type = 'button';
            btn.className = 'shop-rune';
            btn.dataset.itemId = itemId;
            btn.innerHTML =
                `${iconHtml(def.icon, 'shop-rune-ico')}` +
                `<span class="cost">${this.shopRuneCost}</span>`;
            this.writeRuneTip(btn, itemId);
            btn.addEventListener('click', () => {
                if (btn.classList.contains('unaffordable')) return;
                if (this.onBuyRune?.(itemId)) this.setPhoneTab(null);
            });
            // right click: straight into the Stronghold's forge, selected or not
            btn.addEventListener('contextmenu', (e) => {
                e.preventDefault();
                this.onBuyRuneToForge?.(itemId);
            });
            this.shopRuneButtons.push({ el: btn, itemId });
            this.shopRuneRow.appendChild(btn);
        }
        this.bindCardSpellTips(this.shopRuneRow);
        this.shopRunesSold = opts.shopRunes !== false;
        if (!this.shopRunesSold) this.shopRuneRow.style.display = 'none';
        shopHeader.append(this.deploysEl, this.shopRuneRow);

        const shopGrid = document.createElement('div');
        shopGrid.className = 'shop-grid';
        this.shopGrid = shopGrid;
        window.addEventListener('resize', this.onShopResize);
        for (const type of shopUnits) {
            const tile = makeShopTile(type);
            tile.style.display = 'none';
            this.shopUnitTiles.set(type.id, tile);
            shopGrid.appendChild(tile);
        }
        this.unlockTile = document.createElement('button');
        this.unlockTile.className = 'shop-tile unlock';
        this.unlockTile.title = t('hud:unlockTileTitle');
        this.unlockTile.innerHTML =
            `<span class="title">${t('hud:unlock')}</span>` +
            '<span class="unlock-icon">+</span>' +
            `<span class="unlock-label">${t('hud:unit')}</span>`;
        this.unlockTile.style.display = 'none';
        this.unlockTile.addEventListener('click', () => this.openUnlockPicker());
        shopGrid.appendChild(this.unlockTile);

        // the editor's shop holds every type: grouped behind tabs
        if (opts.editorShop) {
            for (const type of shopUnits) {
                const tile = this.shopUnitTiles.get(type.id);
                if (tile) tile.dataset.shopGroup = shopGroupOf(type);
            }
            this.shopTabsEl = document.createElement('div');
            this.shopTabsEl.className = 'shop-tabs';
            for (const [group, label] of [
                ['all', t('editor:shopAll', { defaultValue: 'All' })],
                ['units', t('editor:shopUnits', { defaultValue: 'Units' })],
                ['horde', t('editor:shopHorde', { defaultValue: DISPLAY.hordeShort })],
                ['buildings', t('editor:shopBuildings', { defaultValue: 'Buildings' })],
            ] as const) {
                const tab = document.createElement('button');
                tab.type = 'button';
                tab.className = 'shop-tab';
                tab.dataset.group = group;
                tab.textContent = label;
                tab.addEventListener('click', () => {
                    this.setShopGroup(group);
                    this.staggerShopTiles();
                });
                this.shopTabsEl.appendChild(tab);
            }
            this.shopPanel.append(shopHeader, this.shopTabsEl, shopGrid);
            // (not laid out yet — updateShop fits the rows once the shop is filled)
            this.setShopGroup('units', false);
        } else {
            this.shopPanel.append(shopHeader, shopGrid);
        }
        this.shopColumn.append(shopToolbar, this.extrasRow, this.shopPanel);

        // selection stats panel (bottom left); tech buys via delegation so
        // the per-frame innerHTML refresh can't eat clicks
        this.panel = document.createElement('div');
        this.panel.className = 'mechili-panel';
        this.panel.style.display = 'none';
        const infoSel = '.action-tile, .item-sq, .escort-btn, .panel-record .rec';
        this.panel.addEventListener('pointerdown', (e) => {
            if (e.button !== 0) return;
            const rem = (e.target as HTMLElement).closest<HTMLElement>('.item-sq.removable');
            if (!rem?.dataset.itemId || rem.dataset.itemSlot === undefined) {
                return;
            }
            const kind = rem.dataset.forge !== undefined ? 'forge' : 'pack';
            if (kind === 'pack' && !rem.dataset.unitId) return;
            e.preventDefault();
            this.beginUnequipDrag(e, {
                unitId: Number(rem.dataset.unitId ?? 0),
                itemId: rem.dataset.itemId,
                slot: Number(rem.dataset.itemSlot),
                icon: rem.dataset.ticon ?? '',
                kind,
            });
        });
        this.panel.addEventListener('click', (e) => {
            // leftover / tap-to-dismiss: the info frame itself (not Buy)
            const infoFrame = (e.target as HTMLElement).closest('.action-info');
            if (infoFrame && this.panel.contains(infoFrame)) {
                if (!(e.target as HTMLElement).closest('.ai-buy')) {
                    this.hideActionInfo();
                }
                return;
            }
            // touch has no hover: first tap peeks at the info, second tap acts
            if (inputMode() === 'touch') {
                const peek = (e.target as HTMLElement).closest<HTMLElement>(infoSel);
                // (a rune works slot turns on the first tap: nothing is spent)
                if (peek && !peek.dataset.runeslot) {
                    if (peek.dataset.spellTip) {
                        this.hideActionInfo();
                        this.cardSpellTips.show(peek);
                        return;
                    }
                    if (this.actionInfoFor !== peek) {
                        this.showActionInfo(peek);
                        if (this.isForgePreviewSlot(peek) && peek.classList.contains('empty')) {
                            this.pinForgeRecipes(peek);
                        }
                        return;
                    }
                    // second tap on the same tile — drop sticky recipe peek
                    this.hideForgeSlotHoverPreview();
                } else {
                    this.hideActionInfo();
                }
            }
            if ((e.target as HTMLElement).closest('[data-escort]')) {
                this.onCycleEscort?.();
                return;
            }
            if ((e.target as HTMLElement).closest('[data-aimmode]')) {
                this.onCycleAimMode?.();
                return;
            }
            const button = (e.target as HTMLElement).closest<HTMLButtonElement>('.action-tile');
            if (!button) {
                const emptySlot = (e.target as HTMLElement).closest<HTMLElement>(
                    '.item-sq.empty.drop-target',
                );
                if (emptySlot) this.onApplyArmedItem?.();
                const cancel = (e.target as HTMLElement).closest<HTMLElement>('[data-forge-unlight]');
                if (cancel) {
                    this.onForgeUnlight?.();
                    return;
                }
                const fill = (e.target as HTMLElement).closest<HTMLElement>('.forge-suggest');
                if (fill?.dataset.forgeFill) {
                    const itemIds = fill.dataset.forgeFill.split(',').filter(Boolean);
                    if (itemIds.length > 0) this.onForgeFill?.(itemIds);
                }
                const emptyForge = (e.target as HTMLElement).closest<HTMLElement>(
                    '.forge-row .item-sq.empty',
                );
                if (
                    emptyForge &&
                    !emptyForge.classList.contains('drop-target') &&
                    !emptyForge.classList.contains('forge-suggest')
                ) {
                    this.pinForgeRecipes(emptyForge);
                }
                return;
            }
            // locked (unaffordable / not ready) and owned tiles stay hoverable
            // for their info frame, but do nothing on click
            // (an owned talent still reaches the game: the scenario editor takes it back off)
            if (button.classList.contains('owned') && button.dataset.tech) {
                this.onBuyTech?.(button.dataset.tech);
                return;
            }
            if (button.classList.contains('locked') || button.classList.contains('owned')) return;
            this.fxPanelAction(button);
            if (button.dataset.levelall) this.onLevelAll?.();
            else if (button.dataset.sellnew) this.onSellNew?.();
            else if (button.dataset.levelposted) this.onLevelPosted?.();
            else if (button.dataset.levelup) this.onBuyLevel?.();
            else if (button.dataset.recruit) this.onRecruitLevel?.();
            else if (button.dataset.towerupgrade) this.onUpgradeTower?.();
            else if (button.dataset.wallwalk) this.onBuildWallWalk?.();
            else if (button.dataset.moat) this.onDigMoat?.();
            else if (button.dataset.wallpost) this.onBuyWallPost?.();
            else if (button.dataset.makegate) this.onMakeGate?.();
            else if (button.dataset.group) this.onGroupAction?.(button.dataset.group as GroupTileInfo['id'], button.dataset.grouptype);
            else if (button.dataset.targetmark) this.onToggleTargetMark?.();
            else if (button.dataset.sellability) this.onBuySellAbility?.();
            else if (button.dataset.rallyroute) this.onBuyRallyRouteAbility?.();
            else if (button.dataset.forgespell) this.onBuyForgeSpell?.(button.dataset.forgespell);
            else if (button.dataset.strongholdArcher) this.onBuyStrongholdArcher?.();
            else if (button.dataset.postAlt) this.onBuyPostAlt?.(button.dataset.postAlt);
            else if (button.dataset.forgeLight) this.onForgeLight?.();
            else if (button.dataset.movepack) this.onBuyMovePackAbility?.();
            else if (button.dataset.deployslot) this.onBuyDeploySlot?.();
            else if (button.dataset.rangeboost) this.onBuyRoundRangeBoost?.();
            else if (button.dataset.speedboost) this.onBuyRoundSpeedBoost?.();
            else if (button.dataset.credit) this.onBuyCredit?.();
            else if (button.dataset.sendsupply) this.onSendSupply?.(100);
            else if (button.dataset.buyruneslot) this.onBuyRuneSlot?.();
            else if (button.dataset.runeworksup) this.onUpgradeRuneWorks?.();
            else if (button.dataset.runeslot) {
                this.onSetRuneSlot?.(Number(button.dataset.runeslot), button.dataset.runenext ?? '');
            }
            else if (button.dataset.packsize) this.onBuyPackSize?.();
            else if (button.dataset.unitlevel) this.onBuyUnitLevel?.();
            else if (button.dataset.boost) this.onBuyBoost?.(button.dataset.boost as 'attack' | 'hp');
            else if (button.dataset.tech) this.onBuyTech?.(button.dataset.tech);
        });
        // right click on a forge slot: back to the rune before (a left click goes to the next)
        this.panel.addEventListener('contextmenu', (e) => {
            e.preventDefault();
            if (inputMode() === 'touch') return; // a long press asks for the tip
            const slot = (e.target as HTMLElement).closest<HTMLElement>('[data-runeslot]');
            // (a foe's works are only to see: locked)
            if (slot && !slot.classList.contains('locked')) this.onSetRuneSlot?.(Number(slot.dataset.runeslot), slot.dataset.runeprev ?? '');
        });
        // hovering a tile or equipped item pops the big info frame (mouse only —
        // touch would open it mid-tap and turn the first tap into a blind buy)
        this.panel.addEventListener('pointerover', (e) => {
            if ((e as PointerEvent).pointerType === 'touch') return;
            const tile = (e.target as HTMLElement).closest<HTMLElement>(infoSel);
            if (tile) {
                // Runes / forge-bake use the floating spell tip; other tiles use
                // the in-panel action-info frame.
                if (tile.dataset.spellTip) {
                    this.hideActionInfo();
                    this.cardSpellTips.show(tile);
                } else {
                    this.showActionInfo(tile);
                }
                if (tile.classList.contains('drop-target')) this.setPanelItemDropReady(true);
            }
        });
        // a spell's hexagon smokes while the pointer is on it
        this.panel.addEventListener('pointerover', (e) => {
            const hex = (e.target as HTMLElement).closest<HTMLElement>('.action-tile[data-forgespell]');
            if (!hex || hex === this.fxHoverSpell) return;
            this.fxHoverSpell = hex;
            uiFx.startEmitter('spell-hover', () => {
                const r = hex.getBoundingClientRect();
                if (r.width <= 0 || !hex.isConnected) return this.stopSpellHoverFx();
                uiFx.wisps(r, 1);
            }, 110);
        });
        this.panel.addEventListener('pointerout', (e) => {
            if (!this.fxHoverSpell) return;
            const to = e.relatedTarget as Node | null;
            if (to && this.fxHoverSpell.contains(to)) return;
            this.stopSpellHoverFx();
        });
        this.panel.addEventListener('pointerout', (e) => {
            if ((e as PointerEvent).pointerType === 'touch') return;
            const relatedNode = e.relatedTarget as Node | null;
            // moving onto the info frame must not dismiss it (it's now hittable
            // so leftovers can be clicked closed)
            if (
                relatedNode instanceof Element &&
                relatedNode.closest('.action-info') &&
                this.panel.contains(relatedNode.closest('.action-info'))
            ) {
                return;
            }
            const infoFrom = (e.target as HTMLElement).closest('.action-info');
            if (infoFrom && this.panel.contains(infoFrom)) {
                if (relatedNode && infoFrom.contains(relatedNode)) return;
                const toTile = (relatedNode as HTMLElement | null)?.closest?.(infoSel);
                if (toTile) return;
                this.hideActionInfo();
                return;
            }
            const from = (e.target as HTMLElement).closest<HTMLElement>(infoSel);
            const to = (e.relatedTarget as HTMLElement | null)?.closest?.(infoSel);
            if (from && from !== to) {
                if (!from.dataset.spellTip) {
                    const related = e.relatedTarget as Node | null;
                    const keepRecipes =
                        this.forgeRecipesPinned ||
                        (!!related && !!this.forgeSlotPreviewEl?.contains(related));
                    this.hideActionInfo({ keepRecipes });
                }
                if (from.classList.contains('drop-target') && !to?.classList.contains('drop-target')) {
                    this.setPanelItemDropReady(false);
                }
            }
        });
        this.bindCardSpellTips(this.panel);

        // unequipped pack items / spells (left edge): press to attach, release to drop
        this.inventoryEl = document.createElement('div');
        this.inventoryEl.className = 'mechili-sidebar left';
        this.inventoryEl.style.display = 'none';
        this.bindCardSpellTips(this.inventoryEl);
        this.inventoryEl.addEventListener('pointerdown', (e) => {
            if (e.button !== 0) return;
            if (this.toggleSidebarCollapse(this.inventoryEl, 'player', e)) return;
            const itemBtn = (e.target as HTMLElement).closest<HTMLButtonElement>(
                '.inv-item[data-item]',
            );
            if (itemBtn?.dataset.item) {
                e.preventDefault();
                this.beginInvDrag(itemBtn, e);
                this.onArmItem?.(itemBtn.dataset.item, Number(itemBtn.dataset.index ?? -1));
                // (the phone's sheet stays until the drag leaves it: the rune may go onto another one)
                return;
            }
            // placed / cancel badge: left-click clears (same as right-click)
            const cancelBtn = (e.target as HTMLElement).closest<HTMLButtonElement>(
                '.inv-item[data-tactic].cancelable, .inv-item[data-tactic].placed',
            );
            if (cancelBtn?.dataset.tactic) {
                e.preventDefault();
                const routeId = cancelBtn.dataset.routeId;
                if (routeId) {
                    this.onResetPlacedTactic?.(cancelBtn.dataset.tactic, Number(routeId));
                } else {
                    this.onCancelTactic?.();
                }
                this.setPhoneTab(null);
                return;
            }
            const tacticBtn = (e.target as HTMLElement).closest<HTMLButtonElement>(
                '.inv-item[data-tactic]:not(.placed)',
            );
            if (tacticBtn?.dataset.tactic) {
                e.preventDefault();
                this.beginInvDrag(tacticBtn, e);
                this.onArmTactic?.(
                    tacticBtn.dataset.tactic,
                    Number(tacticBtn.dataset.index ?? -1),
                );
                this.setPhoneTab(null);
            }
        });
        this.inventoryEl.addEventListener('click', (e) => {
            // arming / cancel is pointerdown — only handle collapse here
            this.toggleSidebarCollapse(this.inventoryEl, 'player', e);
        });
        this.inventoryEl.addEventListener('contextmenu', (e) => {
            const tacticBtn = (e.target as HTMLElement).closest<HTMLButtonElement>('.inv-item[data-tactic]');
            if (!tacticBtn) return;
            e.preventDefault();
            const routeId = tacticBtn.dataset.routeId;
            if (routeId && tacticBtn.dataset.tactic) {
                this.onResetPlacedTactic?.(tacticBtn.dataset.tactic, Number(routeId));
            } else this.onCancelTactic?.();
        });

        // opponent items/spells (right edge; fogged to phase-start until lock-in)
        this.enemyInventoryEl = document.createElement('div');
        this.enemyInventoryEl.className = 'mechili-sidebar right';
        this.enemyInventoryEl.style.display = 'none';
        this.bindCardSpellTips(this.enemyInventoryEl);
        this.enemyInventoryEl.addEventListener('click', (e) => {
            this.toggleSidebarCollapse(this.enemyInventoryEl, 'enemy', e);
        });
        this.attachLongPress(this.enemyInventoryEl, '.inv-item[data-spell-tip]', (btn) =>
            this.showRuneHoverTip(btn),
        );
        // touch tooltip stand-ins: long-press a shop tile for its stats, a
        // tactic/item for its hint — and a PLACED tactic long-press resets it
        // (the touch version of the contextmenu handler above)
        this.attachLongPress(this.shopColumn, '.shop-tile', (tile) =>
            tile.dataset.spellTip
                ? this.showRuneHoverTip(tile)
                : this.showTouchTooltip((tile as HTMLButtonElement).title),
        );
        this.attachLongPress(this.shopColumn, '.shop-rune', (btn) =>
            this.showRuneHoverTip(btn),
        );
        this.attachLongPress(this.panel, '.item-sq[data-spell-tip]', (tile) =>
            this.showRuneHoverTip(tile),
        );
        this.attachLongPress(this.inventoryEl, '.inv-item', (pressed) => {
            if (this.invDrag?.moved) return; // being dragged, not asked about
            // picking a rune up redraws the strip: its tile as it stands now
            const { item, index } = pressed.dataset;
            const btn =
                !pressed.isConnected && item
                    ? (this.inventoryEl.querySelector<HTMLElement>(`.inv-item[data-item="${item}"][data-index="${index}"]`) ?? pressed)
                    : pressed;
            const routeId = btn.dataset.routeId;
            if (routeId && btn.dataset.tactic) {
                this.onResetPlacedTactic?.(btn.dataset.tactic, Number(routeId));
            } else if (btn.dataset.spellTip) {
                this.showRuneHoverTip(btn);
            } else {
                this.showTouchTooltip((btn as HTMLButtonElement).title);
            }
        });

        // the picked-up item rides the cursor (capture phase: HUD elements
        // stop pointer events from bubbling to window)
        window.addEventListener('pointermove', this.onItemGhostMove, true);
        this.mount(this.inventoryEl);
        this.mount(this.enemyInventoryEl);

        // fighting-game style top bar: one commander chip per seat, stacked per side
        this.fightBar = document.createElement('div');
        this.fightBar.className = 'mechili-fightbar';
        this.playerStackEl = document.createElement('div');
        this.playerStackEl.className = 'fighter-stack player';
        this.enemyStackEl = document.createElement('div');
        this.enemyStackEl.className = 'fighter-stack enemy';

        this.topBar = document.createElement('div');
        this.topBar.className = 'mechili-topbar';
        const topMeta = document.createElement('div');
        topMeta.className = 'top-meta';
        this.roundEl = document.createElement('span');
        this.roundEl.className = 'round';
        this.spectatorBadgeEl = document.createElement('button');
        this.spectatorBadgeEl.type = 'button';
        this.spectatorBadgeEl.className = 'spectator-badge';
        this.spectatorBadgeEl.style.display = 'none';
        this.spectatorBadgeEl.title = t('hud:spectatorsTitle');
        this.spectatorBadgeEl.addEventListener('click', () => this.toggleSpectatorList());
        this.sealSignEl = document.createElement('button');
        this.sealSignEl.type = 'button';
        this.sealSignEl.style.display = 'none';
        this.sealNoteEl = document.createElement('div');
        this.sealNoteEl.className = 'seal-note';
        this.sealSignEl.addEventListener('click', () => this.openSealNote(!this.sealNoteEl.classList.contains('open')));
        this.sealNoteEl.addEventListener('click', () => this.openSealNote(false));
        topMeta.append(this.roundEl, this.sealSignEl, this.spectatorBadgeEl);
        this.timerEl = document.createElement('span');
        this.timerEl.className = 'timer';
        const endButton = document.createElement('button');
        endButton.className = 'end-deploy';
        // the scenario editor: ending the deployment runs its test battle
        endButton.textContent = opts.editorShop
            ? `▶ ${t('editor:testBattle', { defaultValue: 'Test battle' })}`
            : t('hud:endDeployment');
        if (opts.editorShop) {
            this.endButtonIdleTitle = t('editor:testTip', { defaultValue: 'Both sides fight as placed' });
            endButton.title = this.endButtonIdleTitle;
        }
        endButton.addEventListener('click', () => {
            // the bar drops the button at once: a copy of it fades out in its place
            uiFx.fadeOutCopy(endButton);
            this.onEndDeployment?.();
        });
        // on a controller: hold Y (shown only while the controller is in use)
        const yGlyph = document.createElement('span');
        yGlyph.className = 'gp-glyph';
        yGlyph.dataset.gp = 'y';
        yGlyph.textContent = glyph('y');
        endButton.prepend(yGlyph);
        this.endButton = endButton;
        // the scenario editor: its test battle straight into the replay view (to watch and film it)
        const endRow = document.createElement('div');
        endRow.className = 'end-row';
        endRow.append(endButton);
        if (opts.editorShop) {
            const replayButton = document.createElement('button');
            replayButton.type = 'button';
            replayButton.className = 'end-deploy end-replay';
            replayButton.textContent = '🎥';
            replayButton.title = 'Test battle as a replay: watch it, steer the camera, film it';
            replayButton.addEventListener('click', () => this.onEditorReplay?.());
            endRow.append(replayButton);
        }
        this.speedEl = document.createElement('button');
        this.speedEl.className = 'speed';
        this.speedEl.textContent = '1×';
        // filled in by setSpeedSteps once Game hands over its step list
        this.speedEl.title = t('hud:speedTitle');
        this.speedEl.addEventListener('click', () => this.onSpeedUp?.());
        this.speedEl.addEventListener('contextmenu', (e) => {
            e.preventDefault();
            this.onSpeedDown?.();
        });
        // the scenario editor's side switch, right under End Deployment (hidden otherwise)
        this.editorSideEl = document.createElement('button');
        this.editorSideEl.type = 'button';
        this.editorSideEl.className = 'editor-side';
        this.editorSideEl.style.display = 'none';
        this.editorSideEl.addEventListener('click', () => this.onEditorSideSwitch?.());
        const controlsRow = document.createElement('div');
        controlsRow.className = 'top-controls';
        controlsRow.append(endRow, this.editorSideEl, this.speedEl);
        this.topBar.append(topMeta, this.timerEl, controlsRow, this.sealNoteEl);

        this.fightBar.append(this.playerStackEl, this.topBar, this.enemyStackEl);

        // one contextual bottom bar: sheet tabs (Shop/Spells — phone only)
        // while nothing is selected, unit actions once something is
        this.phoneBar = document.createElement('div');
        this.phoneBar.className = 'mechili-phonebar';
        const phoneTabs: ['shop' | 'unit' | 'tactics' | 'chat', string, string][] = [
            ['shop', 'ui-shop', t('hud:shop')],
            ['unit', 'ui-unit', t('hud:unit')],
            ['tactics', 'ui-tactics', DISPLAY.tactics],
            ['chat', 'ui-chat', t('hud:chat')],
        ];
        for (const [tab, icon, label] of phoneTabs) {
            const button = document.createElement('button');
            button.className = `pb-tab pb-${tab}`;
            button.innerHTML = `${iconHtml(icon, 'pb-ico')}<span class="pb-label">${label}</span>`;
            button.addEventListener('click', () =>
                this.setPhoneTab(this.phoneTab === tab ? null : tab),
            );
            this.phoneBar.append(button);
        }
        // contextual field actions, shown only when they would work — same
        // icon-over-label structure as the tabs
        this.touchLevelBtn = document.createElement('button');
        this.touchLevelBtn.className = 'ta-btn ta-level';
        this.touchLevelBtn.addEventListener('click', () => this.onBuyLevel?.());
        this.touchLevelAllBtn = document.createElement('button');
        this.touchLevelAllBtn.className = 'ta-btn ta-levelall';
        this.touchLevelAllBtn.addEventListener('click', () => this.onLevelAll?.());
        this.touchLevelPostedBtn = document.createElement('button');
        this.touchLevelPostedBtn.className = 'ta-btn ta-levelall';
        this.touchLevelPostedBtn.addEventListener('click', () => this.onLevelPosted?.());
        this.touchSellNewBtn = document.createElement('button');
        this.touchSellNewBtn.className = 'ta-btn ta-sellnew';
        this.touchSellNewBtn.addEventListener('click', () => this.onSellNew?.());
        this.touchUpgradeBtn = document.createElement('button');
        this.touchUpgradeBtn.className = 'ta-btn ta-upgrade';
        this.touchUpgradeBtn.addEventListener('click', () => this.onUpgradeTower?.());
        this.touchMoveBtn = document.createElement('button');
        this.touchMoveBtn.className = 'ta-btn ta-move';
        this.touchMoveBtn.innerHTML = `${iconHtml('ui-move', 'pb-ico')}<span class="pb-label">${t('hud:move')}</span>`;
        this.touchMoveBtn.addEventListener('click', () => this.onTouchPickUp?.());
        this.touchRotateBtn = document.createElement('button');
        this.touchRotateBtn.className = 'ta-btn ta-rotate';
        this.touchRotateBtn.innerHTML = `${iconHtml('ui-rotate', 'pb-ico')}<span class="pb-label">${t('hud:rotate')}</span>`;
        this.touchRotateBtn.addEventListener('click', () => this.onTouchRotate?.());
        for (const btn of [
            this.touchLevelBtn,
            this.touchLevelAllBtn,
            this.touchUpgradeBtn,
            this.touchLevelPostedBtn,
            this.touchMoveBtn,
            this.touchRotateBtn,
            this.touchSellNewBtn,
        ]) {
            btn.style.display = 'none';
            this.phoneBar.append(btn);
        }

        // top-right stack under the enemy card: the ☰ menu on every device,
        // plus money/undo/level-all on phone (their shop toolbar is in a sheet)
        this.phoneStatusEl = document.createElement('div');
        this.phoneStatusEl.className = 'mechili-phone-status';
        this.phoneUndoEl = document.createElement('button');
        this.phoneUndoEl.className = 'undo';
        this.phoneUndoEl.innerHTML = iconHtml('ui-undo', 'btn-ico mask-ico');
        this.phoneUndoEl.title = t('hud:undoTip');
        this.phoneUndoEl.setAttribute('aria-label', t('hud:undo'));
        this.phoneUndoEl.addEventListener('click', () => {
            this.setRefundSource(uiFx.centerOf(this.phoneUndoEl));
            this.onUndo?.();
        });
        const phoneSupplyFrame = document.createElement('div');
        phoneSupplyFrame.className = 'mechili-supply clickable';
        phoneSupplyFrame.title = t('hud:matchSettings');
        this.phoneSupplyEl = document.createElement('span');
        this.phoneSupplyEl.className = 'supply';
        this.phoneSupplyEl.insertAdjacentHTML('afterbegin', moneyIconHtml('supply-ico'));
        this.phoneSupplyAmtEl = document.createElement('span');
        this.phoneSupplyAmtEl.className = 'supply-amt';
        this.phoneSupplyEl.append(this.phoneSupplyAmtEl);
        phoneSupplyFrame.append(this.phoneSupplyEl);
        phoneSupplyFrame.addEventListener('click', () => this.showSettingsDetail());
        this.phoneLevelAllEl = document.createElement('button');
        this.phoneLevelAllEl.className = 'level-all-global';
        this.phoneLevelAllEl.style.display = 'none';
        this.phoneLevelAllEl.title = t('hud:levelAllDesc');
        this.phoneLevelAllEl.addEventListener('click', () => this.onLevelAllGlobal?.());
        // menu sits at the top of the strip, directly under the enemy card —
        // far away from End Deployment (the topbar twin hides on phone)
        this.phoneMenuEl = document.createElement('button');
        this.phoneMenuEl.className = 'mechili-phone-menu';
        this.phoneMenuEl.innerHTML = iconHtml('ui-menu', 'btn-ico');
        this.phoneMenuEl.title = t('hud:menuEsc');
        this.phoneMenuEl.addEventListener('click', () => this.onMenuToggle?.());
        this.phoneStatusEl.append(
            this.phoneMenuEl,
            phoneSupplyFrame,
            this.phoneUndoEl,
            this.phoneLevelAllEl,
        );

        this.mount(this.shopColumn);
        this.mount(this.fightBar);
        this.mount(this.panel);
        this.mount(this.phoneBar);
        this.mount(this.phoneStatusEl);
        this.buildChatBar();
        this.unregisterHoverClear = registerHoverTipClearer(() => this.clearHoverTips());
    }

    /** Shop action-info, forge cookbook peek, touch tip, specialist hover peek. */
    private clearHoverTips(): void {
        this.hideActionInfo();
        this.hideForgeSlotHoverPreview();
        document.querySelector('.mechili-touchtip')?.remove();
        if (this.specDetailViaHover) this.hideSpecialistDetail(true);
    }

    /**
     * Delegated long-press for touch (≈450ms still press). Fires `cb` with the
     * matched descendant and swallows the click that would follow, so a
     * long-press never also buys/arms.
     */
    private attachLongPress(
        root: HTMLElement,
        selector: string,
        cb: (target: HTMLElement) => void,
    ): void {
        let timer = 0;
        let fired = false;
        let sx = 0;
        let sy = 0;
        root.addEventListener('pointerdown', (e) => {
            if (e.pointerType !== 'touch') return;
            const target = (e.target as HTMLElement).closest<HTMLElement>(selector);
            if (!target) return;
            fired = false;
            sx = e.clientX;
            sy = e.clientY;
            timer = window.setTimeout(() => {
                fired = true;
                cb(target);
            }, 450);
        });
        const cancel = () => window.clearTimeout(timer);
        root.addEventListener('pointermove', (e) => {
            if (Math.hypot(e.clientX - sx, e.clientY - sy) > 10) cancel();
        });
        root.addEventListener('pointerup', cancel);
        root.addEventListener('pointercancel', cancel);
        root.addEventListener(
            'click',
            (e) => {
                if (!fired) return;
                fired = false;
                e.stopPropagation();
                e.preventDefault();
            },
            true, // capture: swallow before the tile's own click handler
        );
    }

    /** floating text card for touch (tooltip stand-in); tap anywhere dismisses */
    private showTouchTooltip(text: string): void {
        document.querySelector('.mechili-touchtip')?.remove();
        if (!text) return;
        const el = document.createElement('div');
        el.className = 'mechili-touchtip';
        el.textContent = text;
        document.body.appendChild(el);
        const dismiss = () => {
            el.remove();
            window.removeEventListener('pointerdown', dismiss, true);
        };
        // defer: the long-press finger lift must not instantly dismiss it
        setTimeout(() => window.addEventListener('pointerdown', dismiss, true), 50);
    }

    /** framed rune/spell tip (same window as commander spell hover) */
    private writeRuneTip(el: HTMLElement, itemId: string, extra?: string): void {
        const def = this.types.rune(itemId);
        if (!def) return;
        el.dataset.spellTip = '1';
        el.dataset.runeId = itemId;
        el.dataset.ttitle = itemName(itemId, def.name);
        const desc = itemDescription(itemId, def.description, def.mods);
        const forgeHint = t('hud:runeRightClickForge', { defaultValue: 'Right click: straight into the forge.' });
        el.dataset.tdesc = [desc, extra, el.classList.contains('shop-rune') ? forgeHint : ''].filter(Boolean).join('\n');
        el.dataset.ticon = def.icon;
        el.removeAttribute('title');
    }

    /** Level digit + tinted border for elemental L2+ (unit veterancy colors). */
    private runeLevelMark(itemId: string | undefined | null): {
        badge: string;
        borderStyle: string;
        color: string;
    } {
        if (!itemId) return { badge: '', borderStyle: '', color: '' };
        const lv = elementalLevel(itemId);
        const color = levelTintCss(lv);
        if (!color) return { badge: '', borderStyle: '', color: '' };
        return {
            badge: `<span class="rune-lvl" style="--rune-lvl:${color}" aria-hidden="true">${lv}</span>`,
            borderStyle: `border-color:${color};--rune-lvl:${color}`,
            color,
        };
    }

    /** Join iconCss + optional extras without gluing the last property. */
    private runeIconStyle(icon: string, extra = ''): string {
        const base = iconCss(icon);
        const more = extra.trim();
        if (!base) return more;
        if (!more) return base;
        return `${base};${more.startsWith(';') ? more.slice(1) : more}`;
    }

    private showRuneHoverTip(el: HTMLElement): void {
        this.cardSpellTips.show(el);
        const dismiss = () => {
            this.cardSpellTips.hide();
            window.removeEventListener('pointerdown', dismiss, true);
        };
        setTimeout(() => window.addEventListener('pointerdown', dismiss, true), 50);
    }

    /** contextual touch field-action buttons in the bottom bar (coarse pointers only, via CSS) */
    setTouchActions(opts: {
        rotate: boolean;
        /** shows the Move button (enter carry mode without moving yet) */
        move?: boolean;
        /** something rides the finger — the Unit-details tab makes way */
        carrying?: boolean;
        levelUp?: { cost: number; affordable: boolean } | null;
        levelAll?: { count: number; cost: number; affordable: boolean } | null;
        levelPosted?: { count: number; cost: number; affordable: boolean } | null;
        /** remove what was bought this round, for this much back */
        sellNew?: number | null;
        /** base-building upgrade (compact bar; sheet hides the duplicate tile) */
        upgrade?: { cost: number; affordable: boolean } | null;
    }): void {
        const { rotate, move, carrying } = opts;
        // compact: Level / Upgrade on the bar; sheet skips those same tiles.
        // Wider windows keep them on the panel; tablets only get move/rotate.
        const phone = PHONE_MQ?.matches ?? false;
        const levelUp = phone ? opts.levelUp : null;
        const levelAll = phone ? opts.levelAll : null;
        const levelPosted = phone ? opts.levelPosted : null;
        const upgrade = phone ? opts.upgrade : null;
        const hasFieldActions = rotate || !!move || !!levelUp || !!levelAll || !!levelPosted || !!upgrade || opts.sellNew != null;
        const key = `${phone}|${JSON.stringify(opts)}`;
        if (key !== this.lastTouchActKey) {
            this.lastTouchActKey = key;
            // 'acting' lets tablets (no tab UI) show the bar just for these buttons
            this.phoneBar.classList.toggle('acting', hasFieldActions);
            const wasCarrying = this.phoneBar.classList.contains('carrying');
            this.phoneBar.classList.toggle('carrying', !!carrying);
            // details make way while something rides the finger
            if (carrying && !wasCarrying && this.phoneTab === 'unit') this.setPhoneTab(null);
            this.touchRotateBtn.style.display = rotate ? 'flex' : 'none';
            this.touchMoveBtn.style.display = move ? 'flex' : 'none';
            this.touchLevelBtn.style.display = levelUp ? 'flex' : 'none';
            if (levelUp) {
                this.touchLevelBtn.innerHTML =
                    `${iconHtml('ability-level', 'pb-ico mask-ico')}` +
                    `<span class="pb-label">Level ${moneyHtml(levelUp.cost)}</span>`;
                this.touchLevelBtn.classList.toggle('disabled', !levelUp.affordable);
            }
            this.touchLevelAllBtn.style.display = levelAll ? 'flex' : 'none';
            if (levelAll) {
                this.touchLevelAllBtn.innerHTML =
                    `${iconHtml('ability-level-type', 'pb-ico mask-ico')}` +
                    `<span class="pb-label">×${levelAll.count} ${moneyHtml(levelAll.cost)}</span>`;
                this.touchLevelAllBtn.classList.toggle('disabled', !levelAll.affordable);
            }
            this.touchSellNewBtn.style.display = opts.sellNew != null ? 'flex' : 'none';
            if (opts.sellNew != null) {
                this.touchSellNewBtn.innerHTML =
                    `${iconHtml('tactic-sell', 'pb-ico')}` +
                    `<span class="pb-label">${escapeHtml(t('hud:sellNew', { defaultValue: 'Sell' }))} ${moneyHtml(`+${opts.sellNew}`)}</span>`;
            }
            this.touchLevelPostedBtn.style.display = levelPosted ? 'flex' : 'none';
            if (levelPosted) {
                this.touchLevelPostedBtn.innerHTML =
                    `${iconHtml('ability-level-posted', 'pb-ico mask-ico')}` +
                    `<span class="pb-label">×${levelPosted.count} ${moneyHtml(levelPosted.cost)}</span>`;
                this.touchLevelPostedBtn.classList.toggle('disabled', !levelPosted.affordable);
            }
            this.touchUpgradeBtn.style.display = upgrade ? 'flex' : 'none';
            if (upgrade) {
                this.touchUpgradeBtn.innerHTML =
                    `${iconHtml('ability-level', 'pb-ico mask-ico')}` +
                    `<span class="pb-label">Upgrade ${moneyHtml(upgrade.cost)}</span>`;
                this.touchUpgradeBtn.classList.toggle('disabled', !upgrade.affordable);
            }
        }
        this.maybeAutoOpenUnitSheet(hasFieldActions);
    }

    /**
     * Compact chrome: if a selection only exposes the Unit tab (no Move /
     * Level / Upgrade), open the details sheet immediately.
     * Skip while carrying — formations and pickups are aim-only.
     */
    private maybeAutoOpenUnitSheet(hasFieldActions: boolean): void {
        if (!isCompactChrome() || !this.phoneBar.classList.contains('has-unit')) {
            this.unitSheetAutoKey = null;
            return;
        }
        if (hasFieldActions || this.phoneBar.classList.contains('carrying')) return;
        const key = this.lastPanelKey;
        if (!key || this.unitSheetAutoKey === key) return;
        this.unitSheetAutoKey = key;
        this.setPhoneTab('unit');
    }

    /**
     * Several units selected: what they are, and one tile per step they can
     * take together (each piece one step; the tile shows the count and the
     * whole price, and stays locked unless all of it can be paid).
     */
    setGroupSelection(info: GroupSelectionInfo): void {
        this.phoneBar.classList.add('has-unit');
        this.showPanelAnimated();
        const key = JSON.stringify({ group: info });
        if (key === this.lastPanelKey) return;
        this.lastPanelKey = key;
        this.actionInfoFor = null;
        this.onTechHover?.(null);
        this.hidePanelForgeHoverPreview();
        this.setPanelItemDropReady(false);
        const tiles: ActionTile[] = info.tiles.map((g) => {
            const base = {
                data: `data-group="${g.id}"${g.typeId ? ` data-grouptype="${g.typeId}"` : ''}`,
                cost: g.cost,
                state: g.affordable ? ('buy' as const) : ('locked' as const),
                ...(g.note ? { note: g.note } : {}),
            };
            switch (g.id) {
                case 'sellNew':
                    return {
                        ...base,
                        icon: 'tactic-sell',
                        title: t('hud:groupSellNew', { n: g.count, defaultValue: 'Sell ({{n}})' }),
                        desc: t('hud:sellNewDesc'),
                    };
                case 'level':
                    return {
                        ...base,
                        icon: 'ability-level',
                        title: t('hud:groupLevel', { n: g.count, defaultValue: 'Level up ({{n}})' }),
                        desc: t('hud:groupLevelDesc', {
                            defaultValue: 'One level for each selected piece that can take one: packs with their XP banked, walls and buildings below their top level.',
                        }),
                    };
                case 'walkway':
                    return {
                        ...base,
                        icon: 'ability-plus-deploy',
                        title: t('hud:groupWalkway', { n: g.count, defaultValue: 'Walkway ({{n}})' }),
                        desc: t('hud:groupWalkwayDesc', { defaultValue: 'A walkway behind each selected wall that has none yet.' }),
                    };
                case 'archers':
                    return {
                        ...base,
                        icon: 'spec-archer',
                        title: t('hud:groupArchers', { n: g.count, defaultValue: 'Wall archers ({{n}})' }),
                        desc: t('hud:groupArchersDesc', {
                            defaultValue: 'One archer onto each selected walkway, tower or oliphant with a free post.',
                        }),
                    };
                case 'postAlt': {
                    const type = g.typeId ? this.types.byId(g.typeId) : undefined;
                    const name = type ? unitName(type.id, type.name) : '';
                    return {
                        ...base,
                        icon: 'spec-archer',
                        ...(g.typeId && this.unitIcons.get(g.typeId) ? { art: this.unitIcons.get(g.typeId) } : {}),
                        title: `${name} (${g.count})`,
                        desc: t('hud:groupPostAltDesc', {
                            name,
                            defaultValue: 'One {{name}} onto each selected walkway, tower or oliphant with room for it.',
                        }),
                    };
                }
                case 'gate':
                    return {
                        ...base,
                        icon: 'ability-plus-deploy',
                        ...(info.gateTypeId && this.unitIcons.get(info.gateTypeId) ? { art: this.unitIcons.get(info.gateTypeId) } : {}),
                        title: t('hud:groupGate', { n: g.count, defaultValue: 'Make gates ({{n}})' }),
                        desc: t('hud:groupGateDesc', {
                            defaultValue: 'Turn each selected wall without archers into a gate your own units walk through. It can\'t be turned back into a wall.',
                        }),
                    };
            }
        });
        // level up sits top right, next to the name — where a single unit has it
        const inHead = (tile: ActionTile) => tile.data === 'data-group="level"' || tile.data === 'data-group="sellNew"';
        const levelTiles = tiles.filter(inHead);
        const otherTiles = tiles.filter((tile) => !inHead(tile));
        this.panel.innerHTML =
            `<div class="panel-head">` +
            `<div class="lvl-big"><span class="lvl-cap">${escapeHtml(t('hud:groupCap', { defaultValue: 'Sel' }))}</span><span class="lvl-num">${info.count}</span></div>` +
            // one type: it is the title; several: no title, a line each below
            `<div class="head-main"><div class="head-names"><span class="title">${
                info.kinds.length === 1 ? escapeHtml(`${info.kinds[0]!.count}× ${info.kinds[0]!.name}`) : ''
            }</span></div></div>` +
            this.renderActionTiles(levelTiles, 'level-actions') +
            `</div>` +
            (info.kinds.length > 1
                ? info.kinds.map((k) => `<div class="row"><span class="v">${escapeHtml(`${k.count}× ${k.name}`)}</span></div>`).join('')
                : '') +
            this.renderActionTiles(otherTiles) +
            `<div class="action-info" style="display:none"></div>`;
    }

    /** opens the Unit details sheet (auto-shown for buildings); phone-only visual */
    openUnitDetails(): void {
        this.setPhoneTab('unit');
    }

    /** opens one phone bottom sheet (or none); a no-op visually on desktop */
    private setPhoneTab(tab: 'shop' | 'unit' | 'tactics' | 'chat' | null): void {
        // user closed the unit sheet while still selected — don't auto-reopen
        if (
            tab === null &&
            this.phoneTab === 'unit' &&
            this.phoneBar.classList.contains('has-unit') &&
            this.lastPanelKey
        ) {
            this.unitSheetAutoKey = this.lastPanelKey;
        }
        // the chat's expanded state is shared with desktop hover — only touch
        // the 'open' flag on actual chat-tab transitions (phone-only states)
        if (tab === 'chat') this.chatBarWidget.open(false);
        else if (this.phoneTab === 'chat') this.chatBarWidget.close();
        this.phoneTab = tab;
        this.shopColumn.classList.toggle('phone-open', tab === 'shop');
        this.panel.classList.toggle('phone-open', tab === 'unit');
        this.inventoryEl.classList.toggle('phone-open', tab === 'tactics');
        this.chatBarWidget.el.classList.toggle('phone-open', tab === 'chat');
        this.phoneBar.querySelector('.pb-shop')?.classList.toggle('active', tab === 'shop');
        this.phoneBar.querySelector('.pb-unit')?.classList.toggle('active', tab === 'unit');
        this.phoneBar.querySelector('.pb-tactics')?.classList.toggle('active', tab === 'tactics');
        this.phoneBar.querySelector('.pb-chat')?.classList.toggle('active', tab === 'chat');
    }

    // --- in-match chat -----------------------------------------------------

    private readonly chatFloat = new ChatFloat();
    /** the match's scrollback, at the top of the open chat panel */
    private readonly chatLog = new ChatLog();
    private chatBarWidget!: ChatBar;

    private buildChatBar(): void {
        this.mount(this.chatFloat.el);

        // the composer itself is shared with the lobby's chat — see ChatBar
        // something of the menu's to show over the scrollback (the hall's "open for matches")
        const extra = matchChatExtra?.() ?? null;
        let leading: HTMLElement = this.chatLog.el;
        if (extra) {
            leading = document.createElement('div');
            leading.className = 'c-leading';
            leading.append(extra, this.chatLog.el);
        }
        const bar = new ChatBar({ onSend: (item) => this.onSendChat?.(item), leading, onOpen: () => this.chatLog.scrollToEnd() });
        this.chatBarWidget = bar;
        const side = matchChatSide?.() ?? null;
        if (side) bar.el.append(side);
        this.mount(bar.el);

        // phone: closing the chat by tapping away also releases its bar tab.
        // ChatBar's own outside-click listener is registered first (in its
        // constructor), so the bar has already closed by the time this runs.
        // Self-detaches once this HUD is torn down, like the pref listener.
        const onDocPointer = (): void => {
            if (!bar.el.isConnected) {
                document.removeEventListener('pointerdown', onDocPointer);
                return;
            }
            if (!bar.isOpen && this.phoneTab === 'chat') this.setPhoneTab(null);
        };
        document.addEventListener('pointerdown', onDocPointer);

        // "show combat chat" hides the whole thing, live
        const applyVisibility = () => {
            const show = prefs().combatChat;
            bar.el.style.display = show ? '' : 'none';
            this.chatFloat.el.style.display = show ? '' : 'none';
            // the phone bar's Chat tab mirrors the pref
            this.phoneBar.classList.toggle('has-chat', show);
        };
        applyVisibility();
        const offPrefs = onPrefsChange(applyVisibility);
        this.detachChat = () => {
            offPrefs();
            bar.dispose();
            document.removeEventListener('pointerdown', onDocPointer);
        };
    }

    /** shows a chat item: bubble at the sender's fighter card + floating line */
    addChat(name: string, item: ChatItem, from: 'local' | 'remote'): void {
        if (!prefs().combatChat) return; // combat chat fully hidden
        const iconId = item.kind === 'emote' ? (emoteById(item.id)?.icon ?? null) : null;
        const text = item.kind === 'text' ? item.text : (emoteById(item.id)?.label ?? '');

        // bubble under the sender's commander chip (one at a time per side)
        const chip =
            this.commanderChips.find((c) => c.name === name) ??
            this.commanderChips.find((c) => c.team === (from === 'local' ? 'player' : 'enemy'));
        // the scrollback keeps every line, chip or not
        this.chatLog.addMessage(name, item, chip?.team ?? 'neutral');
        if (!chip) return;
        const fighter = chip.cardEl;
        fighter.querySelector('.chat-bubble')?.remove();
        const bubble = document.createElement('div');
        bubble.className = `chat-bubble ${item.kind}`;
        if (iconId) bubble.innerHTML = iconHtml(iconId, 'chat-emote-ico');
        else bubble.textContent = text;
        fighter.appendChild(bubble);
        setTimeout(() => bubble.remove(), 4500);

        // Colored by the sender's actual TEAM (chip.team), not just
        // local/remote: a teammate's message is still "player" green, only
        // a genuine opponent's should read as "enemy" red (previously any
        // non-self sender, ally included, rendered in the enemy color).
        this.chatFloat.addMessage(name, item, chip.team);
    }

    /** a system-level line in the same floating chat list — a spectator
     *  joining/leaving, etc. Deliberately NOT addChat: those events have no
     *  commander chip to attach a portrait bubble to (a spectator isn't a
     *  seat), so this skips the bubble/chip lookup entirely and just shows
     *  plain, neutral-colored text. */
    addSystemMessage(text: string): void {
        if (!prefs().combatChat) return;
        this.chatFloat.addSystem(text);
        this.chatLog.addSystem(text);
    }

    /** one combined team card per side — built once at match start.
     *  HP bar max is not seeded here: setHp grows each side to its own
     *  peak (first pick → full; 2v2 second pick raises peak to the sum).
     *  Peaks are preserved across rebuilds (refreshCommanders). */
    setCommanders(
        entries: {
            seat: number;
            team: 'player' | 'enemy';
            name: string;
            primary: boolean;
            avatar?: string | null;
        }[],
        humanSeat: number,
    ): void {
        this.humanSeat = humanSeat;
        this.commanderChips = [];
        this.playerStackEl.replaceChildren();
        this.enemyStackEl.replaceChildren();
        // new fill nodes — force setHp to repaint
        this.lastHpFillP = Number.NaN;
        this.lastHpFillE = Number.NaN;
        this.lastHpValP = Number.NaN;
        this.lastHpValE = Number.NaN;

        const playerEntries = entries.filter((e) => e.team === 'player');
        const enemyEntries = entries.filter((e) => e.team === 'enemy');

        // Determine local player's index in team
        const playerFeaturedIndex = Math.max(
            0,
            playerEntries.findIndex((e) => e.seat === humanSeat),
        );
        const featuredPlayerEntry = playerEntries[playerFeaturedIndex] ?? playerEntries[0];
        const secondaryPlayerEntries = playerEntries.filter((_, idx) => idx !== playerFeaturedIndex);

        // Determine enemy on same side of board (matching index relative to team line)
        const enemyFeaturedIndex = Math.min(playerFeaturedIndex, Math.max(0, enemyEntries.length - 1));
        const featuredEnemyEntry = enemyEntries[enemyFeaturedIndex] ?? enemyEntries[0];
        const secondaryEnemyEntries = enemyEntries.filter((_, idx) => idx !== enemyFeaturedIndex);

        if (playerEntries.length > 0 && featuredPlayerEntry) {
            const res = this.buildTeamCard('player', featuredPlayerEntry, secondaryPlayerEntries, playerEntries);
            this.playerStackEl.append(res.cardEl);
            this.playerHpFill = res.hpFill;
            this.playerHpVal = res.hpVal;
            this.playerSpecEl = res.specEl;
        }

        if (enemyEntries.length > 0 && featuredEnemyEntry) {
            const res = this.buildTeamCard('enemy', featuredEnemyEntry, secondaryEnemyEntries, enemyEntries);
            this.enemyStackEl.append(res.cardEl);
            this.enemyHpFill = res.hpFill;
            this.enemyHpVal = res.hpVal;
            this.enemySpecEl = res.specEl;
        }

        this.playerStackEl.classList.toggle('multi', playerEntries.length > 1);
        this.enemyStackEl.classList.toggle('multi', enemyEntries.length > 1);
    }

    private attachPortraitEvents(el: HTMLElement, seat: number): void {
        el.addEventListener('click', () => {
            this.playCommanderChipBark(seat);
            this.showSpecialistDetail(seat);
        });
        el.addEventListener('mouseenter', () => {
            if (inputMode() === 'touch') return;
            this.playCommanderChipBark(seat);
            this.showSpecialistDetail(seat, true);
        });
        el.addEventListener('mouseleave', () => {
            if (inputMode() === 'touch') return;
            if (this.specDetailSeat === seat && this.specDetailViaHover) this.hideSpecialistDetail();
        });
    }

    /** Own pick bark / enemy rival bark for a fight-bar seat (no-op until card is set). */
    private playCommanderChipBark(seat: number): void {
        const chip = this.commanderChips.find((c) => c.seat === seat);
        if (!chip?.card) return;
        if (chip.team === 'enemy') audio.playCommanderRivalPick(chip.card.id);
        else audio.playCommanderPick(chip.card.id);
    }

    private buildTeamCard(
        team: 'player' | 'enemy',
        featuredEntry: { seat: number; name: string; avatar?: string | null },
        secondaryEntries: { seat: number; name: string; avatar?: string | null }[],
        allEntries: { seat: number; name: string; avatar?: string | null }[],
    ): { cardEl: HTMLDivElement; hpFill: HTMLDivElement; hpVal: HTMLSpanElement; specEl: HTMLSpanElement } {
        const cardEl = document.createElement('div');
        cardEl.className = `fighter ${team}`;

        const combinedName = allEntries.map((e) => e.name).join(' & ');

        const portraitGroup = document.createElement('div');
        portraitGroup.className = 'portrait-group';

        // Featured main portrait sits against the HP tube (bar grows out of it).
        // Secondary teammates stack outward, away from the bar.
        const mainPortrait = document.createElement('div');
        mainPortrait.className = 'portrait main';
        mainPortrait.dataset.seat = String(featuredEntry.seat);
        const mainAvatar = featuredEntry.avatar || null;
        this.commanderChips.push({
            seat: featuredEntry.seat,
            team,
            cardEl,
            portraitEl: mainPortrait,
            name: featuredEntry.name,
            card: null,
            avatar: mainAvatar,
        });
        this.applyPortrait(mainPortrait, mainAvatar, null);
        this.attachPortraitEvents(mainPortrait, featuredEntry.seat);

        if (secondaryEntries.length > 0) {
            const subStack = document.createElement('div');
            subStack.className = 'portrait-sub-stack';
            for (const sec of secondaryEntries) {
                const subPortrait = document.createElement('div');
                subPortrait.className = 'portrait sub';
                subPortrait.dataset.seat = String(sec.seat);
                const secAvatar = sec.avatar || null;

                this.commanderChips.push({
                    seat: sec.seat,
                    team,
                    cardEl,
                    portraitEl: subPortrait,
                    name: sec.name,
                    card: null,
                    avatar: secAvatar,
                });
                this.applyPortrait(subPortrait, secAvatar, null);
                this.attachPortraitEvents(subPortrait, sec.seat);

                // the teammate's portrait in the same old frame, a size smaller
                subStack.appendChild(this.portraitMount(subPortrait));
            }
            // DOM: subs first, main last → main is adjacent to the HP bar
            // (enemy portrait-group is row-reversed, so the same DOM keeps main inward)
            portraitGroup.append(subStack, this.portraitMount(mainPortrait));
        } else {
            portraitGroup.appendChild(this.portraitMount(mainPortrait));
        }

        const nameEl = document.createElement('span');
        nameEl.className = 'fname';
        nameEl.textContent = combinedName;
        // Caps / tall glyphs need a bit more air under the tube; short
        // lowercase names can sit tighter without overlapping the bar.
        if (/\p{Lu}/u.test(combinedName)) nameEl.classList.add('tall');

        const specEl = document.createElement('span');
        specEl.className = 'fspec';

        const hpFill = document.createElement('div');
        hpFill.className = 'hp-fill';
        const hpVal = document.createElement('span');
        hpVal.className = 'hp-val';
        const hpTrack = document.createElement('div');
        hpTrack.className = 'hp-track';
        // the banner's lost cloth: trails the fill down after a hit, so the loss shows
        const hpLag = document.createElement('div');
        hpLag.className = 'hp-lag';
        hpTrack.append(hpLag, hpFill, hpVal);

        const info = document.createElement('div');
        info.className = 'fighter-info';
        info.append(hpTrack, nameEl, specEl);

        cardEl.append(portraitGroup, info);
        return { cardEl, hpFill, hpVal, specEl };
    }

    /** the featured portrait in its old wooden frame (theme: .portrait-mount) */
    private portraitMount(portrait: HTMLElement): HTMLElement {
        const mount = document.createElement('div');
        mount.className = 'portrait-mount';
        mount.append(portrait);
        return mount;
    }

    /** a side lost health: sparks and torn cloth fly off its banner's new end */
    private fxBannerHit(fill: HTMLElement, side: 'player' | 'enemy', ratio: number, lost: number): void {
        const track = fill.closest('.fighter')?.querySelector<HTMLElement>('.hp-track');
        const r = track?.getBoundingClientRect();
        if (!r || r.width <= 0) return;
        const x = side === 'player' ? r.left + r.width * ratio : r.right - r.width * ratio;
        uiFx.bannerHit({ x, y: r.top + r.height / 2 }, lost, side === 'player' ? 1 : -1);
    }

    /** The battle starts: its name flares in the middle of the screen (UI effects low and up). */
    showBattleTitle(): void {
        if (uiFx.uiFxLevel() === 'off') return;
        document.querySelector('.mechili-battle-title')?.remove();
        const title = document.createElement('div');
        title.className = 'mechili-battle-title';
        title.setAttribute('aria-hidden', 'true');
        const word = document.createElement('span');
        word.textContent = t('hud:toBattle');
        title.append(word);
        document.body.append(title);
        setTimeout(() => title.remove(), BATTLE_TITLE_MS);
    }

    /** The player lost health: a red edge round the screen, once per drain (UI effects low and up). */
    private flashHurt(): void {
        if (uiFx.uiFxLevel() === 'off') return;
        const now = performance.now();
        if (now - this.hurtAt < HURT_EVERY_MS) return;
        this.hurtAt = now;
        const veil = document.createElement('div');
        veil.className = 'mechili-hurt-veil';
        veil.setAttribute('aria-hidden', 'true');
        document.body.append(veil);
        setTimeout(() => veil.remove(), HURT_MS);
    }

    /** a side lost health: a jolt runs through its banner */
    private joltBanner(fill: HTMLElement): void {
        const track = fill.closest('.fighter')?.querySelector<HTMLElement>('.hp-track');
        if (track) this.replayAnimation(track, 'is-hit');
    }

    /** Player avatar wins over specialist atlas icon when both exist. */
    private applyPortrait(
        el: HTMLElement,
        avatar: string | null | undefined,
        card: StartCard | null,
    ): void {
        el.replaceChildren();
        el.classList.remove('empty');
        if (avatar) {
            const img = document.createElement('img');
            img.className = 'fighter-portrait-img';
            img.alt = '';
            img.draggable = false;
            img.src = avatar;
            el.appendChild(img);
            return;
        }
        if (card?.portrait) {
            el.innerHTML = iconHtml(card.portrait, 'fighter-portrait-ico');
            return;
        }
        el.classList.add('empty');
        const mark = document.createElement('span');
        mark.className = 'portrait-placeholder';
        mark.setAttribute('aria-hidden', 'true');
        el.appendChild(mark);
    }

    /** the undo buttons only show while there is something to undo */
    setUndoVisible(visible: boolean): void {
        // '' lets the battle-phase CSS rule keep hiding it during battles
        this.undoEl.style.display = visible ? '' : 'none';
        // same for the phone twin: '' falls back to the phone-only CSS rules
        this.phoneUndoEl.style.display = visible ? '' : 'none';
    }

    /**
     * A round began: my runes at these places in the bag rose a level, and those from `newFrom`
     * on (of `total`) just arrived. Shown once, as soon as the bag is in sight (a card pick may
     * cover it, on a phone it sits in a closed tab). Also after two were fused: "+" the levels it got.
     */
    announceRunes(raised: readonly number[], newFrom: number, total: number, plus = 1): void {
        this.runeNews = raised.length > 0 || total > newFrom ? { raised: new Set(raised), newFrom, total, plus, startedAt: null } : null;
        this.lastInventoryKey = '';
    }

    private runeNews: { raised: ReadonlySet<number>; newFrom: number; total: number; plus: number; startedAt: number | null } | null = null;

    /** starts and ends the {@link announceRunes} show; true while it plays */
    private stepRuneNews(count: number): boolean {
        const news = this.runeNews;
        if (!news || count === 0) return false;
        const now = performance.now();
        // one of them was used, or it is over: the plain bag again
        if (count < news.total || (news.startedAt !== null && now - news.startedAt > RUNE_NEWS_MS)) {
            this.runeNews = null;
            this.lastInventoryKey = '';
            return false;
        }
        if (news.startedAt === null) {
            // (not there yet: the bag was empty until now — it shows with this very draw)
            const hidden = this.inventoryEl.style.display !== 'none' && this.inventoryEl.getClientRects().length === 0;
            if (this.cardOverlay !== null || this.inventoryCollapsed || hidden) return false;
            if (getComputedStyle(this.inventoryEl).visibility === 'hidden') return false;
            news.startedAt = now;
            this.lastInventoryKey = '';
            if (news.raised.size > 0) audio.playUi('levelup');
        }
        return true;
    }

    /** a real spell, drawn as a hexagon (as in the Stronghold) — not selling, moving, tutoring or the rally route */
    private isSpell(tacticId: string): boolean {
        return tacticId !== RALLY_ROUTE_ID && this.types.tactic(tacticId)?.kind === 'placement';
    }

    /** the left-edge strip of unequipped items (one square each); empty list hides it */
    setInventory(
        items: readonly { id: string; icon: string; name: string; armed: boolean; index: number; risesTo?: string; fuses?: boolean }[],
        tactics: readonly {
            id: string;
            icon: string;
            name: string;
            armed: boolean;
            placed?: boolean;
            routeId?: number;
            /**
             * Corner badge: omit when ready; `'cancel'` (only ever honoured
             * together with a `routeId` — see the render rule) while placed this
             * deploy; a positive number = rounds until ready again.
             */
            badge?: 'cancel' | number;
            /** overrides the default click/right-click tooltip line */
            hint?: string;
            index: number;
        }[] = [],
    ): void {
        const showNews = this.stepRuneNews(items.length);
        const key = JSON.stringify({ items, tactics });
        if (key === this.lastInventoryKey) return;
        this.lastInventoryKey = key;
        const news = showNews ? this.runeNews : null;
        // (a redraw half way through goes on where it was)
        const newsStyle = news ? `--news-at:${Math.round(news.startedAt! - performance.now())}ms;` : '';
        this.lastBagItemIds = items.map((i) => i.id);
        this.refreshForgeRecipesHover();
        const visible = items.length > 0 || tactics.length > 0;
        this.inventoryEl.style.display = visible ? '' : 'none';
        this.phoneBar.classList.toggle('has-tactics', visible);
        if (!visible && this.phoneTab === 'tactics') this.setPhoneTab(null);
        const total = items.length + tactics.length;
        const itemHtml = items.length
            ? this.invSectionTitle(DISPLAY.items, items.length, total) +
              items
                  .map((i) => {
                      const def = this.types.rune(i.id);
                      const next = i.risesTo ? this.types.rune(i.risesTo) : null;
                      const raised = !!news?.raised.has(i.index);
                      const arrived = !!news && i.index >= news.newFrom;
                      const extra = t('hud:invItemUse', {
                          item: DISPLAY.item,
                          defaultValue:
                              `Press and drag onto a pack (or click to pick up, then click a pack). ` +
                              `Free ${DISPLAY.item} slot required.`,
                      }) + (next ? `\n${t('hud:invRuneFuse', { defaultValue: 'Drag it onto a rune of the same kind, or pick one and then the other, to fuse them: their levels add up.' })}` : '');
                      const tip =
                          def
                              ? ` data-spell-tip="1" data-rune-id="${escapeAttr(i.id)}" data-ttitle="${escapeAttr(itemName(i.id, def.name))}" ` +
                                `data-tdesc="${escapeAttr(`${itemDescription(i.id, def.description, def.mods)}\n${extra}`)}" ` +
                                `data-ticon="${escapeAttr(def.icon)}"`
                              : ` title="${escapeAttr(`${itemName(i.id, i.name)}\n${extra}`)}"`;
                      const lvl = this.runeLevelMark(i.id);
                      return (
                          `<button class="inv-item${i.armed ? ' armed' : ''}${lvl.badge ? ' rune-leveled' : ''}${raised ? ' rune-raised' : ''}${i.fuses ? ' fuses' : ''}${arrived ? ' rune-new' : ''}" ` +
                          (lvl.borderStyle || news ? `style="${newsStyle}${lvl.borderStyle}" ` : '') +
                          `data-item="${i.id}" data-index="${i.index}"${tip}>` +
                          `${iconHtml(i.icon)}${lvl.badge}` +
                          (raised ? `<span class="rune-plus" aria-hidden="true">+${news!.plus}</span>` : '') +
                          `</button>`
                      );
                  })
                  .join('')
            : '';
        const tacticHtml = tactics.length
            ? this.invSectionTitle(DISPLAY.tactics, tactics.length, total) +
              tactics
                  .map((tac) => {
                      const routeAttr = tac.routeId !== undefined ? ` data-route-id="${tac.routeId}"` : '';
                      // Generic rule: the cancel affordance requires something
                      // this strip can actually clear, i.e. a routeId. A spent
                      // one-shot has no per-entry revert (only the global undo),
                      // so it must never advertise a button that does nothing.
                      const cancel = tac.badge === 'cancel' && tac.routeId !== undefined;
                      const waitRounds = typeof tac.badge === 'number' ? tac.badge : null;
                      const cls =
                          `inv-item tactic${this.isSpell(tac.id) ? ' spell' : ''}` +
                          (tac.placed ? ' placed' : '') +
                          (tac.armed ? ' armed' : '') +
                          (cancel ? ' cancelable' : '') +
                          (waitRounds !== null ? ' cooling' : '');
                      const def = this.types.tactic(tac.id);
                      const usage =
                          tac.placed || cancel
                              ? t('hud:clearAndPlaceAgain')
                              : t('hud:placeOnMap');
                      const tip =
                          def
                              ? ` data-spell-tip="1" data-ttitle="${escapeAttr(tacticName(tac.id, def.name))}" ` +
                                `data-tdesc="${escapeAttr(tac.hint ?? withCooldown(`${tacticDescription(tac.id, def.description)}\n${usage}`, def))}" ` +
                                `data-ticon="${escapeAttr(tac.icon)}"` +
                                (def.strongholdCost === undefined
                                    ? ''
                                    : ` data-tcost="${def.strongholdCost}" data-tcostlabel="${escapeAttr(t('menu:stronghold'))}"`)
                              : ` title="${escapeAttr(
                                    tac.hint ??
                                        (tac.placed
                                            ? `${tacticName(tac.id, tac.name)}\n${t('hud:clearAndPlaceAgain')}`
                                            : `${tacticName(tac.id, tac.name)}\n${t('hud:placeOnMap')}`),
                                )}"`;
                      const badge =
                          cancel
                              ? `<span class="inv-cd cancel" title="${escapeAttr(t('hud:clickToCancel'))}">${escapeHtml(t('hud:cancelBadge'))}</span>`
                              : waitRounds !== null
                                ? `<span class="inv-cd wait" title="${escapeAttr(t('hud:readyAgainIn', { n: waitRounds }))}">${waitRounds}</span>`
                                : '';
                      return (
                          `<button class="${cls}" data-tactic="${tac.id}" data-index="${tac.index}"${routeAttr}${tip}>` +
                          `${iconHtml(tac.icon)}${badge}</button>`
                      );
                  })
                  .join('')
            : '';
        this.inventoryEl.innerHTML = itemHtml + tacticHtml;
        if (news?.startedAt != null && news.startedAt !== this.fxRuneNewsAt) this.fxRuneNews(news.startedAt);
        this.inventoryEl.classList.toggle('folded', this.inventoryCollapsed);
        this.scheduleSidebarCollapseUi(this.inventoryEl, 'player');
        // the picked-up item's ghost rides the cursor until placed or cancelled
        const picked = items.find((i) => i.armed);
        if (picked && !this.itemGhost) {
            this.itemGhost = document.createElement('div');
            this.itemGhost.className = 'inv-drag';
            this.itemGhost.style.left = '-100px';
            this.itemGhost.innerHTML = `<span class="inv-drag-rune m-icon"></span>`;
            document.body.appendChild(this.itemGhost);
        }
        if (this.itemGhost) {
            if (!picked) {
                this.itemGhost.remove();
                this.itemGhost = null;
                this.worldItemDropReady = false;
                this.panelItemDropReady = false;
                if (this.forgeSlotPreviewAnchor === this.itemGhost) {
                    this.hideForgeSlotHoverPreview();
                }
            } else {
                this.itemGhost.classList.add('inv-drag');
                this.itemGhost.classList.remove('unequipping');
                const rune = this.itemGhost.querySelector<HTMLElement>('.inv-drag-rune');
                if (rune) applyIcon(rune, picked.icon);
                else {
                    this.itemGhost.innerHTML = `<span class="inv-drag-rune m-icon"></span>`;
                    applyIcon(this.itemGhost.querySelector<HTMLElement>('.inv-drag-rune')!, picked.icon);
                }
                this.syncItemGhostDropReady();
            }
        }
    }

    /** ring the carried item ghost when the cursor is over a pack that can take it */
    setItemGhostDropReady(ready: boolean): void {
        this.worldItemDropReady = ready;
        this.syncItemGhostDropReady();
    }

    /** true when an empty forge/pack slot in the details panel is lit as a drop target */
    isPanelItemDropReady(): boolean {
        return this.panelItemDropReady;
    }

    private forgeSlotPreviewEl: HTMLDivElement | null = null;
    private forgeSlotPreviewAnchor: HTMLElement | null = null;
    /** rune id used while recipes hover is open (forge slot / drag-over-forge) */
    private forgeRecipesHoverRuneId: string | null = null;
    /** recipe HTML currently written into the popup — skip rewrites when unchanged */
    private forgeRecipesShownHtml: string | null = null;
    private forgeRecipesDismissArmed = false;
    /** click-open cookbook — stays until click outside, even if the pointer leaves */
    private forgeRecipesPinned = false;

    /** click outside dismisses sticky recipe peeks; clicks inside the cookbook
     *  stay (tiles open a nested spell tip). Nested tip clicks must not count
     *  as "outside" or the cookbook would close under the leftover. */
    private readonly onForgeRecipesPointerDown = (e: PointerEvent) => {
        const el = this.forgeSlotPreviewEl;
        if (!el || el.hidden || !el.classList.contains('recipes')) return;
        const t = e.target;
        if (!(t instanceof Node)) return;
        if (t instanceof Element && t.closest('.mechili-card-spell-tip')) return;
        if (this.forgeSlotPreviewAnchor?.contains(t)) return;
        if (el.contains(t)) return;
        this.dismissForgeRecipesPreview();
    };

    private isForgePreviewSlot(el: HTMLElement): boolean {
        return (
            el.classList.contains('item-sq') &&
            !el.classList.contains('forge-suggest') &&
            !el.classList.contains('forge-bake') &&
            !!el.closest('.forge-row')
        );
    }

    /**
     * Recipe grid beside empty / filled forge runes (not forge-bake — that uses
     * spell tip). World-drag onto the Stronghold does not open this.
     */
    private syncForgeSlotHoverPreview(anchor: HTMLElement | null): void {
        if (!anchor || !this.isForgePreviewSlot(anchor)) {
            this.hideForgeSlotHoverPreview();
            return;
        }

        if (anchor.classList.contains('empty') || anchor.dataset.itemId) {
            // Once the oven holds a complete recipe the cookbook stops being
            // help and starts being in the way — it covers the very buttons you
            // came to press. Clicking an empty slot still pins it open
            // (pinForgeRecipes); only the hover backs off.
            if (this.forgeHasBake && !this.forgeRecipesPinned) {
                this.hideForgeSlotHoverPreview();
                return;
            }
            this.showForgeRecipesHover(anchor);
            return;
        }

        this.hideForgeSlotHoverPreview();
    }

    /**
     * Full unlocked-spell recipe grid.
     * @param highlightRuneId when set (drag-over-forge), spells that use
     *   that rune get ready pulse; otherwise tiles use oven ready/partial.
     */
    private showForgeRecipesHover(
        anchor: HTMLElement,
        highlightRuneId: string | null = null,
    ): void {
        const recipes = this.forgeRecipesBlockHtml(
            this.lastForgeSpellPool,
            this.lastBagItemIds,
            this.lastForgeOvenIds,
            highlightRuneId,
        );
        if (!recipes) {
            this.hideForgeSlotHoverPreview();
            return;
        }
        const el = this.ensureForgeSlotPreviewEl();
        // Already showing this exact popup for this anchor? Skip the innerHTML
        // rewrite + tip rebind + reposition (a forced reflow). This kills the
        // duplicate rebuild when a buy fires setInventory AND setForgeRecipeContext
        // in the same frame, and makes no-op refreshes free.
        const unchanged =
            !el.hidden &&
            el.classList.contains('recipes') &&
            this.forgeSlotPreviewAnchor === anchor &&
            this.forgeRecipesHoverRuneId === highlightRuneId &&
            this.forgeRecipesShownHtml === recipes;
        if (unchanged) return;
        this.forgeSlotPreviewAnchor = anchor;
        this.forgeRecipesHoverRuneId = highlightRuneId;
        this.forgeRecipesShownHtml = recipes;
        el.classList.add('recipes');
        el.innerHTML =
            `<div class="forge-recipes-hint">${
                this.forgeRecipesPinned
                    ? t('hud:forgeHoverDetails')
                    : t('hud:forgeDragHint')
            }</div>` + recipes;
        el.hidden = false;
        this.positionForgeSlotHoverPreview();
        this.armForgeRecipesDismiss();
    }

    /** click an empty forge slot: cookbook stays until click outside */
    private pinForgeRecipes(anchor: HTMLElement): void {
        this.forgeRecipesPinned = true;
        this.forgeRecipesShownHtml = null;
        this.showForgeRecipesHover(anchor);
    }

    /** outside / popup click dismiss — deferred so the opening tap doesn't close it */
    private armForgeRecipesDismiss(): void {
        if (this.forgeRecipesDismissArmed) return;
        this.forgeRecipesDismissArmed = true;
        setTimeout(() => {
            if (!this.forgeRecipesDismissArmed) return;
            window.addEventListener('pointerdown', this.onForgeRecipesPointerDown, true);
        }, 0);
    }

    private disarmForgeRecipesDismiss(): void {
        if (!this.forgeRecipesDismissArmed) return;
        this.forgeRecipesDismissArmed = false;
        window.removeEventListener('pointerdown', this.onForgeRecipesPointerDown, true);
    }

    /** hide recipes (+ action-info peek when it opened them via touch/click) */
    private dismissForgeRecipesPreview(): void {
        this.forgeRecipesPinned = false;
        this.hideActionInfo();
    }

    /** rebuild open recipe hover after bag / oven changes (e.g. shop buy while hovering) */
    private refreshForgeRecipesHover(): void {
        const anchor = this.forgeSlotPreviewAnchor;
        const el = this.forgeSlotPreviewEl;
        if (!anchor || !el || el.hidden || !el.classList.contains('recipes')) return;
        if (!anchor.isConnected) {
            this.hideForgeSlotHoverPreview();
            return;
        }
        this.showForgeRecipesHover(anchor, this.forgeRecipesHoverRuneId);
    }

    private ensureForgeSlotPreviewEl(): HTMLDivElement {
        if (!this.forgeSlotPreviewEl) {
            this.forgeSlotPreviewEl = document.createElement('div');
            this.forgeSlotPreviewEl.className = 'forge-slot-preview';
            this.forgeSlotPreviewEl.setAttribute('aria-hidden', 'true');
            this.forgeSlotPreviewEl.addEventListener('pointerleave', (e) => {
                if (this.forgeRecipesPinned) return;
                if (e.pointerType === 'touch') return;
                const to = e.relatedTarget as Node | null;
                if (this.forgeSlotPreviewAnchor?.contains(to)) return;
                this.hideForgeSlotHoverPreview();
            });
            this.forgeSlotPreviewEl.addEventListener('click', (e) => {
                if (!this.forgeSlotPreviewEl?.classList.contains('recipes')) return;
                const hit = (e.target as HTMLElement).closest<HTMLElement>('[data-spell-tip]');
                if (hit) {
                    e.stopPropagation();
                    this.cardSpellTips.show(hit);
                    return;
                }
            });
            this.bindCardSpellTips(this.forgeSlotPreviewEl);
            document.body.appendChild(this.forgeSlotPreviewEl);
        }
        return this.forgeSlotPreviewEl;
    }

    private positionForgeSlotHoverPreview(): void {
        const el = this.forgeSlotPreviewEl;
        const anchor = this.forgeSlotPreviewAnchor;
        if (!el || !anchor || el.hidden) return;
        const rect = anchor.getBoundingClientRect();
        const pad = 8;
        const gap = 6;

        if (!el.classList.contains('recipes')) {
            el.style.left = `${Math.round(rect.right + gap)}px`;
            el.style.top = `${Math.round(rect.top + rect.height / 2)}px`;
            return;
        }

        el.style.maxHeight = `${Math.round(window.innerHeight - pad * 2)}px`;
        const w = el.offsetWidth;
        const h = el.offsetHeight;

        let left = rect.right + gap;
        if (left + w > window.innerWidth - pad) left = rect.left - gap - w;
        left = Math.max(pad, Math.min(left, window.innerWidth - w - pad));

        // shift up so the full recipe list stays on screen
        let top = rect.top;
        if (top + h > window.innerHeight - pad) top = window.innerHeight - pad - h;
        top = Math.max(pad, top);

        el.style.left = `${Math.round(left)}px`;
        el.style.top = `${Math.round(top)}px`;
    }

    private hideForgeSlotHoverPreview(): void {
        this.disarmForgeRecipesDismiss();
        this.forgeRecipesPinned = false;
        this.forgeSlotPreviewAnchor = null;
        this.forgeRecipesHoverRuneId = null;
        this.forgeRecipesShownHtml = null; // popup emptied: next show must rebuild
        this.hideCardSpellTip();
        if (this.forgeSlotPreviewEl) {
            this.forgeSlotPreviewEl.hidden = true;
            this.forgeSlotPreviewEl.classList.remove('recipes');
            this.forgeSlotPreviewEl.replaceChildren();
        }
    }

    /** drop forge hover only when its anchor lived in the selection panel */
    private hidePanelForgeHoverPreview(): void {
        const anchor = this.forgeSlotPreviewAnchor;
        if (anchor && this.panel.contains(anchor)) this.hideForgeSlotHoverPreview();
    }

    private worldItemDropReady = false;
    private panelItemDropReady = false;

    private setPanelItemDropReady(ready: boolean): void {
        this.panelItemDropReady = ready;
        this.syncItemGhostDropReady();
    }

    private syncItemGhostDropReady(): void {
        this.itemGhost?.classList.toggle(
            'drop-ready',
            this.worldItemDropReady || this.panelItemDropReady,
        );
    }

    /** opponent items/tactics at phase-start intel (right sidebar, read-only) */
    setEnemyInventory(
        items: readonly { id?: string; icon: string; name: string }[],
        tactics: readonly {
            id: string;
            icon: string;
            name: string;
            badge?: number;
            hint?: string;
        }[] = [],
        options: { sellAbility?: boolean } = {},
    ): void {
        const key = JSON.stringify({ items, tactics, options });
        if (key === this.lastEnemyInventoryKey) return;
        this.lastEnemyInventoryKey = key;
        const visible = items.length > 0 || tactics.length > 0 || !!options.sellAbility;
        this.enemyInventoryEl.style.display = visible ? '' : 'none';
        const total = items.length + tactics.length + (options.sellAbility ? 1 : 0);
        this.enemyInventoryEl.classList.toggle('compact', total > 5);
        const itemHtml = items.length
            ? this.invSectionTitle(
                  t('hud:enemyItems', { items: DISPLAY.items.toLowerCase() }),
                  items.length,
                  total,
              ) +
              items
                  .map((i) => {
                      const def = i.id ? this.types.rune(i.id) : undefined;
                      const tip = def
                          ? ` data-spell-tip="1" data-rune-id="${escapeAttr(i.id!)}" data-ttitle="${escapeAttr(itemName(i.id!, def.name))}" ` +
                            `data-tdesc="${escapeAttr(itemDescription(i.id!, def.description, def.mods))}" ` +
                            `data-ticon="${escapeAttr(def.icon)}"`
                          : ` title="${escapeAttr(i.name)}"`;
                      const lvl = this.runeLevelMark(i.id);
                      return (
                          `<span class="inv-item readonly${lvl.badge ? ' rune-leveled' : ''}" ` +
                          (lvl.borderStyle ? `style="${lvl.borderStyle}" ` : '') +
                          `${tip}>` +
                          `${iconHtml(i.icon)}${lvl.badge}</span>`
                      );
                  })
                  .join('')
            : '';
        const tacticHtml = tactics.length
            ? this.invSectionTitle(
                  t('hud:enemyTactics', { tactics: DISPLAY.tactics.toLowerCase() }),
                  tactics.length,
                  total,
              ) +
              tactics
                  .map((tac) => {
                      const def = this.types.tactic(tac.id);
                      const waitRounds = typeof tac.badge === 'number' ? tac.badge : null;
                      const tip = def
                          ? ` data-spell-tip="1" data-ttitle="${escapeAttr(tacticName(tac.id, def.name))}" ` +
                            `data-tdesc="${escapeAttr(tac.hint ?? withCooldown(tacticDescription(tac.id, def.description), def))}" ` +
                            `data-ticon="${escapeAttr(def.icon)}"` +
                            (def.strongholdCost === undefined
                                ? ''
                                : ` data-tcost="${def.strongholdCost}" data-tcostlabel="${escapeAttr(t('menu:stronghold'))}"`)
                          : ` title="${escapeAttr(tac.hint ?? tac.name)}"`;
                      const badge =
                          waitRounds !== null
                              ? `<span class="inv-cd wait">${waitRounds}</span>`
                              : '';
                      return (
                          `<span class="inv-item readonly tactic${this.isSpell(tac.id) ? ' spell' : ''}${waitRounds !== null ? ' cooling' : ''}"${tip}>` +
                          `${iconHtml(tac.icon)}${badge}</span>`
                      );
                  })
                  .join('')
            : '';
        const abilityHtml = options.sellAbility
            ? this.invSectionTitle(t('hud:enemyAbilities'), 1, total) +
              `<span class="inv-item readonly" data-spell-tip="1" ` +
              `data-ttitle="${escapeAttr(t('hud:sellPacksUnlocked'))}" ` +
              `data-tdesc="${escapeAttr(t('hud:sellPacksUnlocked'))}" ` +
              `data-ticon="ability-selling">` +
              `${iconHtml('ability-selling')}</span>`
            : '';
        this.enemyInventoryEl.innerHTML = itemHtml + tacticHtml + abilityHtml;
        this.enemyInventoryEl.classList.toggle('folded', this.enemyInventoryCollapsed);
        this.scheduleSidebarCollapseUi(this.enemyInventoryEl, 'enemy');
        this.refreshEnemySpecialistDetail();
    }

    /** enemy forge oven ids (live or intel snapshot) for opponent recipe panel */
    setEnemyForgeOven(ovenItemIds: readonly string[]): void {
        const key = ovenItemIds.join('\0');
        if (key === this.lastEnemyForgeKey) return;
        this.lastEnemyForgeKey = key;
        this.refreshEnemySpecialistDetail();
    }

    private refreshEnemySpecialistDetail(): void {
        if (this.specDetailSeat === null) return;
        const chip = this.commanderChips.find((c) => c.seat === this.specDetailSeat);
        if (chip?.team === 'enemy') {
            this.showSpecialistDetail(this.specDetailSeat, this.specDetailViaHover);
        }
    }

    private invSectionTitle(label: string, count: number, total: number): string {
        return (
            `<button type="button" class="inv-title" data-inv-toggle="1"` +
            ` title="${escapeAttr(t('hud:collapseInventoryCount', { n: total }))}">` +
            `<span class="inv-title-label">${escapeHtml(label)}</span>` +
            `<span class="inv-title-meta"><span class="inv-count">${count}</span>` +
            `<span class="inv-chevron" aria-hidden="true"></span></span></button>`
        );
    }

    /** click any section header to fold or expand that sidebar strip */
    private toggleSidebarCollapse(
        el: HTMLElement,
        side: 'player' | 'enemy',
        e: MouseEvent,
    ): boolean {
        const title = (e.target as HTMLElement).closest<HTMLElement>('.inv-title[data-inv-toggle]');
        if (!title || !el.contains(title)) return false;
        const collapsed =
            side === 'player' ? this.inventoryCollapsed : this.enemyInventoryCollapsed;
        if (!el.classList.contains('can-collapse') && !collapsed) return false;
        e.preventDefault();
        if (side === 'player') {
            this.inventoryCollapsed = !this.inventoryCollapsed;
            el.classList.toggle('folded', this.inventoryCollapsed);
        } else {
            this.enemyInventoryCollapsed = !this.enemyInventoryCollapsed;
            el.classList.toggle('folded', this.enemyInventoryCollapsed);
        }
        this.refreshSidebarCollapseUi(el, side);
        return true;
    }

    private scheduleSidebarCollapseUi(el: HTMLElement, side: 'player' | 'enemy'): void {
        requestAnimationFrame(() => this.refreshSidebarCollapseUi(el, side));
    }

    /**
     * Collapse affordance when tiles wrap past one column/row — or when already
     * folded so it can reopen.
     */
    private refreshSidebarCollapseUi(el: HTMLElement, side: 'player' | 'enemy'): void {
        if (el.style.display === 'none') {
            el.classList.remove('can-collapse');
            return;
        }
        const collapsed =
            side === 'player' ? this.inventoryCollapsed : this.enemyInventoryCollapsed;
        const can = collapsed || this.inventoryStripWrapped(el);
        el.classList.toggle('can-collapse', can);
        const tip = collapsed ? t('hud:expandInventory') : t('hud:collapseInventory');
        for (const title of el.querySelectorAll<HTMLButtonElement>('.inv-title[data-inv-toggle]')) {
            title.tabIndex = can ? 0 : -1;
            title.title = tip;
        }
    }

    private inventoryStripWrapped(el: HTMLElement): boolean {
        const tiles = [...el.querySelectorAll<HTMLElement>('.inv-item')];
        if (tiles.length < 2) return false;
        // while folded, tiles are hidden — treat as still wrappable so expand stays available
        if (el.classList.contains('folded')) return true;
        const rowDir = getComputedStyle(el).flexDirection.startsWith('row');
        const first = tiles[0]!;
        return tiles.some((t) =>
            rowDir
                ? Math.abs(t.offsetTop - first.offsetTop) > 2
                : Math.abs(t.offsetLeft - first.offsetLeft) > 2,
        );
    }

    /** purchases used / allowed this round; unit buy buttons grey out at the limit.
     *  `extrasBudgetLeft` is the separate supply cap for shields/rockets.
     *  Base-rune buys are unlimited (supply only). */
    setDeploys(used: number, limit: number, extrasBudgetLeft: number): void {
        this.deploysLeft = limit - used;
        this.extrasBudgetLeft = extrasBudgetLeft;
        const label = isUnlimitedBuys(limit) ? `${used}/∞` : `${used}/${limit}`;
        const labelEl = this.deploysEl.querySelector<HTMLSpanElement>('.unit-cap-label');
        if (labelEl && labelEl.textContent !== label) labelEl.textContent = label;
        this.deploysEl.title = t('hud:deploysTitleExtras', { n: extrasBudgetLeft });
    }

    /** extras at their own limit this round: their tiles grey out */
    setSoldOut(ids: readonly string[]): void {
        this.soldOut = ids;
    }

    /** Campaign / The Year: which board-extra shop tiles stay available. */
    setBoardExtraIds(ids: readonly string[] | null): void {
        this.boardExtraIdSet = ids === null ? null : new Set(ids);
        this.lastSupplyKey = '';
        for (const el of this.boardExtraButtons) {
            const typeId = el.dataset.typeId ?? '';
            const show = this.boardExtraIdSet === null || this.boardExtraIdSet.has(typeId);
            el.style.display = show ? '' : 'none';
            el.hidden = !show;
            el.classList.toggle('unaffordable', !show);
            el.setAttribute('aria-hidden', show ? 'false' : 'true');
        }
    }

    private extraTypeAllowed(type: UnitType): boolean {
        if (!type.extra) return true;
        return this.boardExtraIdSet === null || this.boardExtraIdSet.has(type.id);
    }

    /** supply price of each always-available base rune in the shop header */
    /**
     * The talents this player picked for each unit type (PROGRESSION_PLAN.md
     * §1), listed vertically in the shop tile's hover window. Fixed for the
     * whole match, so one call at setup is enough.
     */
    setUnitTalents(
        byType: ReadonlyMap<
            string,
            readonly { icon: string; label: string; cost?: number; desc?: string }[]
        >,
    ): void {
        this.unitTalentRows.clear();
        for (const [typeId, rows] of byType) {
            if (rows.length > 0) this.unitTalentRows.set(typeId, encodeTipRows(rows));
        }
        for (const [typeId, tile] of this.shopUnitTiles) {
            const enc = this.unitTalentRows.get(typeId);
            if (enc) tile.dataset.trows = enc;
            else delete tile.dataset.trows;
        }
    }

    /**
     * Two rows of unit tiles, a new column per two units growing left — until
     * that would pass the panel's max width (half the screen): then as many rows
     * as it takes to stay inside, so no tile ends up outside the frame.
     */
    /** a narrower window may need the grid's third row (and a wider one lets it go) */
    private readonly onShopResize = (): void => this.fitShopRows();

    private fitShopRows(): void {
        let tiles = 0;
        for (const el of Array.from(this.shopGrid.children) as HTMLElement[]) {
            if (el.style.display !== 'none') tiles++;
        }
        // a crowded shop (the editor's All tab) shrinks its tiles
        const compact = tiles > SHOP_COMPACT_ABOVE;
        const TILE = compact ? Math.round(SHOP_TILE_PX * SHOP_COMPACT_SCALE) : SHOP_TILE_PX;
        const GAP = 6;
        const PAD = 26; // panel side padding
        const maxWidth = window.innerWidth * 0.5 - PAD;
        const maxCols = Math.max(1, Math.floor((maxWidth + GAP) / (TILE + GAP)));
        const rows = Math.max(2, Math.ceil(Math.ceil(tiles / 2) > maxCols ? tiles / maxCols : 2));
        this.shopGrid.style.setProperty('--shop-rows', String(rows));
        this.shopGrid.style.setProperty('--shop-tile', `${TILE}px`);
        this.shopGrid.classList.toggle('compact', compact);
    }

    /**
     * The shop rune's price: `cost` is what one click pays (affordability);
     * `label` what the tile shows — "4×50" while a group of packs is selected
     * (one rune for each, see Game.buyRuneForGroup).
     */
    setShopRuneCost(cost: number, balance: number, label = String(cost)): void {
        const key = `${cost}|${balance}|${label}|${getLanguage()}`;
        if (key === this.lastRuneCostKey) return;
        this.lastRuneCostKey = key;
        this.shopRuneCost = cost;
        this.shopRuneBalance = balance;
        for (const { el, itemId } of this.shopRuneButtons) {
            const costEl = el.querySelector('.cost');
            if (costEl) setText(costEl, label);
            // "4×50": a square tile, so the price fits (the round one cuts it off)
            el.classList.toggle('is-group', label !== String(cost));
            this.writeRuneTip(el, itemId);
        }
        this.refreshShopRuneAffordability();
    }

    /** Tutorial / stripped modes: hide the shop's base-rune row. */
    setShopRunesVisible(visible: boolean): void {
        this.shopRuneRow.style.display = visible && this.shopRunesSold ? '' : 'none';
    }

    /**
     * Stripped lessons: hide the pack shop (tiles + board extras) but KEEP the
     * toolbar — supply and Undo live there, and a lesson that asks the player
     * to spend must still show them what they have.
     */
    setShopColumnVisible(visible: boolean): void {
        this.shopPanel.style.display = visible ? '' : 'none';
        this.extrasRow.style.display = visible ? '' : 'none';
    }

    /**
     * Soft tutorial highlight: pulsating rectangles drawn over the real UI
     * targets (life bars, shop tile, End Deployment, …).
     * `shop-dwarf` also opens the shop phone tab so the tile is visible.
     */
    setTutorialHighlight(
        target:
            | 'hp'
            | 'shop-dwarf'
            | 'shop-archer'
            | 'shop-hammerer'
            | 'end-deploy'
            | 'rotate'
            | null,
    ): void {
        this.clearTutorialHighlight();
        if (!target) return;

        const elements: HTMLElement[] = [];
        if (target === 'hp') {
            const playerBar = this.playerStackEl.querySelector<HTMLElement>('.hp-track');
            const enemyBar = this.enemyStackEl.querySelector<HTMLElement>('.hp-track');
            if (playerBar) elements.push(playerBar);
            if (enemyBar) elements.push(enemyBar);
            // Fall back to whole stacks if bars aren't mounted yet.
            if (elements.length === 0) {
                elements.push(this.playerStackEl, this.enemyStackEl);
            }
        } else if (target === 'end-deploy') {
            elements.push(this.endButton);
        } else if (target === 'rotate') {
            elements.push(this.touchRotateBtn);
        } else if (
            target === 'shop-dwarf' ||
            target === 'shop-archer' ||
            target === 'shop-hammerer'
        ) {
            this.setPhoneTab('shop');
            const unitId =
                target === 'shop-dwarf' ? 'dwarf' : target === 'shop-archer' ? 'archer' : 'hammerer';
            const tile = this.shopUnitTiles.get(unitId);
            if (tile) elements.push(tile);
            else elements.push(this.shopPanel);
        }

        this.mountTutorialCallouts(elements);
    }

    /** Tutorial 2: Stronghold panel tiles, tactics strip, End Deployment. */
    setTutorial2Highlight(
        target:
            | 'stronghold'
            | 'stronghold-archers'
            | 'upgrade'
            | 'forge-spell'
            | 'tactics'
            | 'end-deploy'
            | null,
        spellId?: string,
    ): void {
        this.clearTutorialHighlight();
        if (!target) return;

        const elements: HTMLElement[] = [];
        if (target === 'end-deploy') {
            elements.push(this.endButton);
        } else if (target === 'tactics' && spellId) {
            this.setPhoneTab('tactics');
            const btn = this.inventoryEl.querySelector<HTMLElement>(
                `.inv-item[data-tactic="${spellId}"]`,
            );
            if (btn) elements.push(btn);
            else elements.push(this.inventoryEl);
        } else {
            this.openUnitDetails();
            if (target === 'stronghold-archers') {
                const tile = this.panel.querySelector<HTMLElement>('[data-stronghold-archer]');
                if (tile) elements.push(tile);
            } else if (target === 'upgrade') {
                // Desktop: panel tile. Phone compact chrome: bottom-bar Upgrade.
                const tile = this.panel.querySelector<HTMLElement>('[data-towerupgrade]');
                if (tile) {
                    elements.push(tile);
                } else if (
                    this.touchUpgradeBtn.style.display !== 'none' &&
                    this.touchUpgradeBtn.isConnected
                ) {
                    elements.push(this.touchUpgradeBtn);
                }
            } else if (target === 'forge-spell' && spellId) {
                const tile = this.panel.querySelector<HTMLElement>(
                    `[data-forgespell="${spellId}"]`,
                );
                if (tile) elements.push(tile);
            } else if (target === 'stronghold') {
                elements.push(this.panel);
            }
            // Prefer the specific control — only fall back to the whole sheet
            // for the generic "open the Stronghold" step.
            if (elements.length === 0 && target === 'stronghold') {
                elements.push(this.panel);
            }
        }

        if (elements.length === 0) return;
        this.mountTutorialCallouts(elements);
    }

    /** Tutorial 3/4: shop tiles, building panels, rune row, End Deployment. */
    setTutorial3Highlight(
        target:
            | 'shop-dwarf'
            | 'shop-ballista'
            | 'shop-mortar'
            | 'vanguard'
            | 'garrison'
            | 'boost-attack'
            | 'boost-hp'
            | 'deploy-slot'
            | 'recruit-l2'
            | 'tower-upgrade'
            | 'runes'
            | 'rune-fire'
            | 'rune-earth'
            | 'rune-water'
            | 'rune-wind'
            | 'tech-barrel'
            | 'stronghold'
            | 'tactics-hammer'
            | 'end-deploy'
            | null,
    ): void {
        this.clearTutorialHighlight();
        if (!target || target === 'vanguard' || target === 'garrison' || target === 'stronghold') {
            return;
        }

        const elements: HTMLElement[] = [];
        if (target === 'end-deploy') {
            elements.push(this.endButton);
        } else if (target === 'tactics-hammer') {
            this.setPhoneTab('tactics');
            const btn = this.inventoryEl.querySelector<HTMLElement>(
                `.inv-item[data-tactic="hammerOfGods"]`,
            );
            elements.push(btn ?? this.inventoryEl);
        } else if (
            target === 'shop-dwarf' ||
            target === 'shop-ballista' ||
            target === 'shop-mortar'
        ) {
            this.setPhoneTab('shop');
            const id =
                target === 'shop-dwarf' ? 'dwarf' : target === 'shop-ballista' ? 'ballista' : 'mortar';
            const tile = this.shopUnitTiles.get(id);
            elements.push(tile ?? this.shopPanel);
        } else if (target === 'runes') {
            this.setPhoneTab('shop');
            elements.push(this.shopRuneRow);
        } else if (
            target === 'rune-fire' ||
            target === 'rune-earth' ||
            target === 'rune-water' ||
            target === 'rune-wind'
        ) {
            this.setPhoneTab('shop');
            const id = target.slice('rune-'.length);
            const btn = this.shopRuneButtons.find((b) => b.itemId === id)?.el;
            elements.push(btn ?? this.shopRuneRow);
        } else if (target === 'tech-barrel') {
            this.openUnitDetails();
            const tile = this.panel.querySelector<HTMLElement>('[data-tech="barrel"]');
            elements.push(tile ?? this.panel);
        } else if (target === 'tower-upgrade') {
            this.openUnitDetails();
            const tile = this.panel.querySelector<HTMLElement>('[data-towerupgrade]');
            if (tile) elements.push(tile);
            else if (
                this.touchUpgradeBtn.style.display !== 'none' &&
                this.touchUpgradeBtn.isConnected
            ) {
                elements.push(this.touchUpgradeBtn);
            } else {
                elements.push(this.panel);
            }
        } else if (target === 'deploy-slot') {
            this.openUnitDetails();
            const tile = this.panel.querySelector<HTMLElement>('[data-deployslot]');
            elements.push(tile ?? this.panel);
        } else if (target === 'recruit-l2') {
            this.openUnitDetails();
            const tile = this.panel.querySelector<HTMLElement>('[data-recruit]');
            elements.push(tile ?? this.panel);
        } else {
            this.openUnitDetails();
            const id = target === 'boost-attack' ? 'attack' : 'hp';
            const tile = this.panel.querySelector<HTMLElement>(`[data-boost="${id}"]`);
            elements.push(tile ?? this.panel);
        }

        this.mountTutorialCallouts(elements);
    }

    /**
     * The scripted lessons' highlight: a shop or board-extra tile by unit type, a control of
     * the open details panel by CSS selector, a spell of the tactics strip, End Deployment.
     */
    setTutorialHighlightSpec(spec: TutorialHighlightSpec | null, tries = 0): void {
        this.clearTutorialHighlight();
        if (this.tutSpecRetry !== null) {
            window.cancelAnimationFrame(this.tutSpecRetry);
            this.tutSpecRetry = null;
        }
        if (!spec) return;
        const elements: HTMLElement[] = [];
        if (spec.kind === 'end') {
            elements.push(this.endButton);
        } else if (spec.kind === 'shop') {
            this.setPhoneTab('shop');
            const tile =
                this.shopUnitTiles.get(spec.typeId) ??
                this.boardExtraButtons.find((el) => el.dataset.typeId === spec.typeId && !el.hidden);
            elements.push(tile ?? this.shopPanel);
        } else if (spec.kind === 'panel') {
            this.openUnitDetails();
            const tile = this.panel.querySelector<HTMLElement>(spec.selector);
            if (!tile) {
                // the panel of a pack just selected is drawn a frame later: look again (for a second)
                if (tries < 60) this.tutSpecRetry = window.requestAnimationFrame(() => this.setTutorialHighlightSpec(spec, tries + 1));
                return;
            }
            elements.push(tile);
        } else if (spec.kind === 'spell') {
            this.setPhoneTab('tactics');
            const btn = this.inventoryEl.querySelector<HTMLElement>(`.inv-item[data-tactic="${spec.tacticId}"]`);
            elements.push(btn ?? this.inventoryEl);
        } else if (spec.kind === 'bag') {
            // a rune in the bag (the first of its kind), or the whole bag
            this.setPhoneTab('tactics');
            const btn = spec.itemId ? this.inventoryEl.querySelector<HTMLElement>(`.inv-item[data-item="${spec.itemId}"]`) : null;
            elements.push(btn ?? this.inventoryEl);
        }
        this.mountTutorialCallouts(elements);
        this.tutSpec = spec;
    }

    /** Frame each target with a pulsating callout and keep them tracking layout. */
    private mountTutorialCallouts(elements: readonly HTMLElement[]): void {
        this.tutCalloutTargets = elements.filter((el) => el.isConnected);
        for (const _ of this.tutCalloutTargets) {
            const frame = document.createElement('div');
            frame.className = 'mechili-tut-callout';
            frame.setAttribute('aria-hidden', 'true');
            this.overlayParent.appendChild(frame);
            this.tutCallouts.push(frame);
        }
        this.syncTutorialCallouts();
        const tick = () => {
            // a scripted lesson's target redrawn (the panel re-renders after a buy): frame the new one
            const spec = this.tutSpec;
            if (spec && this.tutCalloutTargets.some((el) => !el.isConnected)) {
                this.setTutorialHighlightSpec(spec);
                return;
            }
            this.syncTutorialCallouts();
            this.tutCalloutRaf = window.requestAnimationFrame(tick);
        };
        this.tutCalloutRaf = window.requestAnimationFrame(tick);
    }

    private clearTutorialHighlight(): void {
        this.tutSpec = null;
        if (this.tutCalloutRaf !== null) {
            window.cancelAnimationFrame(this.tutCalloutRaf);
            this.tutCalloutRaf = null;
        }
        for (const frame of this.tutCallouts) frame.remove();
        this.tutCallouts.length = 0;
        this.tutCalloutTargets = [];
    }

    /** Keep callout frames locked to their targets as layout / resize shifts. */
    private syncTutorialCallouts(): void {
        const parentRect = this.overlayParent.getBoundingClientRect();
        const pad = 6;
        for (let i = 0; i < this.tutCallouts.length; i++) {
            const frame = this.tutCallouts[i]!;
            const target = this.tutCalloutTargets[i];
            if (!target?.isConnected) {
                frame.style.display = 'none';
                continue;
            }
            // Hidden phone twin (display:none) — skip until visible.
            const style = window.getComputedStyle(target);
            if (style.display === 'none' || style.visibility === 'hidden') {
                frame.style.display = 'none';
                continue;
            }
            const r = target.getBoundingClientRect();
            if (r.width < 2 || r.height < 2) {
                frame.style.display = 'none';
                continue;
            }
            frame.style.display = '';
            frame.style.left = `${r.left - parentRect.left - pad}px`;
            frame.style.top = `${r.top - parentRect.top - pad}px`;
            frame.style.width = `${r.width + pad * 2}px`;
            frame.style.height = `${r.height + pad * 2}px`;
        }
    }

    private refreshShopRuneAffordability(): void {
        for (const { el } of this.shopRuneButtons) {
            el.classList.toggle('unaffordable', this.shopRuneCost > this.shopRuneBalance);
        }
    }

    /** re-reads unit prices (they change while the recruit switch is active) */
    refreshCosts(): void {
        for (const { el, type } of this.buttons) {
            setText(el.querySelector('.cost')!, String(this.costOf(type)));
            if (type.extra) continue;
            const pack = this.packTypeOf(type);
            const size = packSizeOf(pack);
            const name = unitName(type.id, type.name);
            setText(el.querySelector('.title')!, size > 1 ? `${size}× ${name}` : name);
            el.dataset.ttitle = packTitle(pack, name);
            // the level it arrives at, as the runes show theirs (level 1 shows none)
            const level = this.buyLevelOf();
            const badge = el.querySelector<HTMLElement>('.rune-lvl')!;
            setText(badge, level > 1 ? String(level) : '');
            badge.style.setProperty('--rune-lvl', levelTintCss(level) || null);
            const cost = this.costOf(type);
            const blocked = this.deploysLeft <= 0;
            const locked = !this.shopUnlocked.includes(type.id);
            el.classList.toggle(
                'unaffordable',
                cost > this.shopBalance || blocked || locked,
            );
        }
    }

    /** global level-up shortcut beside the extras row; hidden when nothing is ready */
    setLevelAllGlobal(info: { count: number; cost: number; affordable: boolean } | null): void {
        const key = info ? `${info.count}|${info.cost}|${info.affordable}` : '';
        if (key === this.lastLevelAllKey) return;
        this.lastLevelAllKey = key;
        if (!info) {
            this.levelAllGlobalBtn.style.display = 'none';
            this.phoneLevelAllEl.style.display = 'none';
            return;
        }
        const label =
            info.count >= 2 ? t('hud:levelAll', { n: info.count }) : t('hud:levelUpAll');
        const html =
            `${iconHtml('ability-level-all', 'lag-ico mask-ico')}` +
            `<span class="lag-copy"><span class="title">${label}</span><span class="cost">${info.cost}</span></span>`;
        // the shop-toolbar button and its phone twin (top-right strip) mirror each other.
        // '' (not 'flex'): each row's own CSS owns the layout, and the phone twin is
        // hidden on desktop by a plain (non-!important) rule an inline style would beat.
        for (const btn of [this.levelAllGlobalBtn, this.phoneLevelAllEl]) {
            btn.style.display = '';
            btn.innerHTML = html;
            btn.disabled = !info.affordable;
            btn.classList.toggle('unaffordable', !info.affordable);
        }
    }

    /** 3D-rendered thumbnails for shop tiles (generated once at match start). */
    /** the scenario editor's Terrain tool: the shop column (right) steps aside while sculpting */
    setEditorTerrainMode(on: boolean): void {
        this.shopColumn.classList.toggle('editor-terrain', on);
    }

    /**
     * The scenario editor's side switch under End Deployment: the side being
     * built (in its colour) and the one a click (or Tab) switches to; null hides it.
     */
    setEditorSideSwitch(view: { building: string; other: string; color: string } | null, onSwitch: () => void): void {
        const el = this.editorSideEl;
        if (!view) {
            el.style.display = 'none';
            this.onEditorSideSwitch = null;
            return;
        }
        this.onEditorSideSwitch = onSwitch;
        el.style.display = '';
        el.style.setProperty('--es-team', view.color);
        el.title = 'Tab';
        el.innerHTML =
            `<span class="es-now">${escapeHtml(view.building)}</span>` +
            `<span class="es-arrow">⇄</span>` +
            `<span class="es-other">${escapeHtml(view.other)}</span>`;
    }

    setUnitIcons(icons: ReadonlyMap<string, string>): void {
        this.unitIcons = new Map(icons);
        for (const { el, type } of this.buttons) {
            const url = icons.get(type.id);
            const art = el.querySelector<HTMLElement>('.art');
            if (!url || !art) continue;
            art.style.backgroundImage = cssUrl(url);
        }
    }

    /**
     * Shows only unlocked units; the unlock slot appears once the commander is
     * chosen and a pick is still available — also with an empty starting shop
     * (a scenario without a commander or shop units).
     */
    updateShop(unlocked: readonly string[], unlockAvailable: boolean, balance: number, commanderChosen = unlocked.length > 0): void {
        const key = `${unlocked.join(',')}|${unlockAvailable}|${balance}|${commanderChosen}`;
        if (key === this.lastShopKey) return;
        this.lastShopKey = key;
        this.shopUnlocked = [...unlocked];
        this.shopCommanderChosen = commanderChosen;
        this.shopUnlockAvailable = unlockAvailable;
        this.shopBalance = balance;

        // only reshuffle the grid when unlock order changes — appending every
        // frame (setSupply clears the cache) cancels in-flight unlock clicks
        const orderKey = unlocked.join(',');
        if (orderKey !== this.lastShopOrderKey) {
            // a pack unlocked during the match pops in (not the first fill of the shop)
            const before = this.lastShopOrderKey ? new Set(this.lastShopOrderKey.split(',')) : null;
            this.lastShopOrderKey = orderKey;
            if (before) {
                const fresh = unlocked
                    .filter((id) => !before.has(id))
                    .map((id) => this.shopUnitTiles.get(id))
                    .filter((tile): tile is HTMLButtonElement => !!tile && this.inShopGroup(tile));
                // after the re-append below, so the move doesn't cut the pop short
                if (fresh.length > 0) queueMicrotask(() => this.popShopTiles(fresh));
            }
            for (const id of unlocked) {
                const tile = this.shopUnitTiles.get(id);
                if (!tile) continue;
                tile.style.display = this.inShopGroup(tile) ? '' : 'none';
                this.shopGrid.appendChild(tile);
            }
            for (const [id, tile] of this.shopUnitTiles) {
                if (!unlocked.includes(id)) tile.style.display = 'none';
            }
            this.shopGrid.appendChild(this.unlockTile);
        } else {
            for (const [id, tile] of this.shopUnitTiles) {
                tile.style.display = unlocked.includes(id) && this.inShopGroup(tile) ? '' : 'none';
            }
        }
        const hasLocked = this.unlockableIds().length > 0;
        const showUnlock = commanderChosen && unlockAvailable && hasLocked;
        this.unlockTile.style.display = showUnlock ? '' : 'none';
        this.unlockTile.classList.toggle('available', showUnlock);
        this.fitShopRows();
        this.refreshCosts();
        for (const { el, type } of this.buttons) {
            if (type.extra) continue;
            const cost = this.costOf(type);
            const blocked = this.deploysLeft <= 0;
            const locked = !unlocked.includes(type.id);
            el.classList.toggle('unaffordable', cost > balance || blocked || locked);
        }
    }

    private openUnlockPicker(): void {
        if (!this.shopUnlockAvailable || this.shopUnlocked.length === 0) return;
        const locked = this.unlockableIds().map((id) => {
            const type = this.types.roster.find((t) => t.id === id)!;
            const unlockCost = this.unlockCostOf(id);
            return {
                id,
                name: unitName(type.id, type.name),
                unlockCost,
                baseUnlockCost: this.types.unlockCost(id),
                deployCost: this.baseCostOf(type),
                affordable: unlockCost <= this.shopBalance,
            };
        });
        if (locked.length === 0) return;
        this.showUnlockPicker(locked);
    }

    /** units the round unlock may still add: not yet unlocked, and allowed by the match rules */
    private unlockableIds(): string[] {
        return (this.shopPool ?? this.types.shopUnitIds).filter(
            (id) => !this.shopUnlocked.includes(id) && (this.unlockable === null || this.unlockable.includes(id)),
        );
    }

    private unlockTierLabel(unlockCost: number): string {
        return moneyHtml(unlockCost);
    }

    private renderUnlockPickTile(
        o: { id: string; name: string; deployCost: number; affordable: boolean; unlockCost: number; baseUnlockCost?: number },
    ): string {
        // a commander's discount: the tile keeps its tier, the fee shows struck through
        const base = o.baseUnlockCost ?? o.unlockCost;
        const deal =
            base > o.unlockCost
                ? `<span class="unlock-deal"><s>${moneyHtml(base)}</s>${moneyHtml(o.unlockCost)}</span>`
                : '';
        const art = this.unitIcons.get(o.id);
        const artStyle = art ? ` style="background-image:${cssUrl(art)}"` : '';
        // same hover window as the shop tiles — the player wants to see what
        // a unit is and which talents it would bring before paying to unlock it
        const rows = this.unitTalentRows.get(o.id);
        const type = this.types.roster.find((t) => t.id === o.id);
        const tipAttrs =
            ` data-spell-tip="1" data-ttitle="${escapeAttr(type ? packTitle(type, o.name) : o.name)}"` +
            (type ? ` data-tstats="${escapeAttr(encodeStatRows(unitStatRows(type, { cost: false })))}"` : '') +
            (rows ? ` data-trows="${escapeAttr(rows)}"` : '');
        return (
            `<button type="button" class="shop-tile${o.affordable ? '' : ' unaffordable'}" data-unit="${o.id}"${tipAttrs}>` +
            `<span class="title">${escapeAttr(o.name)}</span>` +
            `<span class="art"${artStyle}></span>` +
            `<span class="cost">${o.deployCost}</span>` +
            deal +
            `</button>`
        );
    }

    /**
     * The picked unit tears out of the sheet in sparks and flies to its new place in the shop;
     * the real tile shows once it has landed.
     */
    private fxUnlock(button: HTMLElement, id: string): void {
        const r = button.getBoundingClientRect();
        uiFx.sparks(uiFx.centerOf(r), 28, [255, 190, 90], 280);
        uiFx.embers(uiFx.centerOf(r), 14, r.width * 0.4);
        let hidden: HTMLElement | null = null;
        uiFx.flyClone(
            button,
            () => {
                const tile = this.shopUnitTiles.get(id);
                if (!tile || tile.style.display === 'none') return null;
                const rect = tile.getBoundingClientRect();
                if (rect.width <= 0) return null;
                tile.style.visibility = 'hidden';
                hidden = tile;
                return rect;
            },
            {
                duration: 0.6,
                onLand: (rect) => {
                    if (hidden) hidden.style.visibility = '';
                    if (!rect) return;
                    uiFx.landing(rect);
                    if (hidden) uiFx.replayClass(hidden, 'fx-stamp');
                },
            },
        );
    }

    /** pick which locked unit type to add to the shop this round */
    showUnlockPicker(
        options: readonly {
            id: string;
            name: string;
            unlockCost: number;
            /** the fee before the commander's discount — the tier the unit stands in */
            baseUnlockCost?: number;
            deployCost: number;
            affordable: boolean;
        }[],
    ): void {
        const tiers = new Map<number, typeof options[number][]>();
        for (const option of options) {
            const tier = option.baseUnlockCost ?? option.unlockCost;
            const group = tiers.get(tier) ?? [];
            group.push(option);
            tiers.set(tier, group);
        }
        const tierCosts = [...tiers.keys()].sort((a, b) => a - b);
        const tierHtml = tierCosts
            .map((unlockCost) => {
                const units = tiers.get(unlockCost)!;
                return (
                    `<section class="unlock-tier">` +
                    `<div class="unlock-tier-head">${this.unlockTierLabel(unlockCost)}</div>` +
                    `<div class="shop-grid">` +
                    units.map((o) => this.renderUnlockPickTile(o)).join('') +
                    `</div></section>`
                );
            })
            .join('');

        const overlay = document.createElement('div');
        overlay.className = 'mechili-cards unlock-dialog';
        overlay.innerHTML =
            `<div class="cards-title">${escapeHtml(t('hud:unlockUnit'))}</div>` +
            `<div class="unlock-picker">` +
            tierHtml +
            `</div>` +
            `<button class="cards-skip">Cancel</button>`;
        overlay.addEventListener('click', (e) => {
            const target = e.target as HTMLElement;
            if (target.closest('.cards-skip')) {
                this.hideCardOverlay();
                return;
            }
            const button = target.closest<HTMLButtonElement>('.unlock-picker .shop-tile');
            if (!button?.dataset.unit || button.classList.contains('unaffordable')) return;
            this.fxUnlock(button, button.dataset.unit);
            this.hideCardOverlay();
            this.onUnlockPick?.(button.dataset.unit);
        });
        this.showCardOverlay(overlay);
    }

    /**
     * Unlocked forge spells + current oven contents — keeps shop-rune / empty-slot
     * recipe hover correct even when Stronghold is not selected.
     */
    setForgeRecipeContext(
        pool: readonly string[],
        ovenItemIds: readonly string[],
        hasBake = false,
    ): void {
        this.lastForgeSpellPool = [...pool];
        this.lastForgeOvenIds = [...ovenItemIds];
        this.forgeHasBake = hasBake;
        const ovenKey = ovenItemIds.join('\0');
        if (ovenKey !== this.lastForgeOvenKey) {
            this.lastForgeOvenKey = ovenKey;
            this.refreshForgeRecipesHover();
        }
    }

    /** the details pane is up (or on its way up); see showPanelAnimated */
    private panelShown = false;
    private panelHideTimer: number | null = null;

    /** restart a one-shot CSS animation class on an element */
    private replayAnimation(el: HTMLElement, cls: string): void {
        el.classList.remove(cls);
        void el.offsetWidth; // reflow, so the animation runs again
        el.classList.add(cls);
    }

    /**
     * The details pane in: slides up and fades in when it appears (picking another
     * pack while it is up just swaps the content). Idempotent (called every frame).
     */
    private showPanelAnimated(): void {
        if (this.panelHideTimer !== null) {
            window.clearTimeout(this.panelHideTimer);
            this.panelHideTimer = null;
        }
        this.panel.classList.remove('is-leaving');
        if (!this.panelShown) {
            this.panelShown = true;
            this.panel.style.display = 'block';
            this.replayAnimation(this.panel, 'is-entering');
        }
    }

    /** the details pane out: a quick fade and slide down, then gone */
    private hidePanelAnimated(): void {
        if (!this.panelShown) return;
        this.panelShown = false;
        this.panel.classList.remove('is-entering');
        this.panel.classList.add('is-leaving');
        this.panelHideTimer = window.setTimeout(() => {
            this.panelHideTimer = null;
            if (this.panelShown) return;
            this.panel.style.display = 'none';
            this.panel.classList.remove('is-leaving');
        }, 240);
    }

    setSelection(info: SelectionInfo | null): void {
        this.phoneBar.classList.toggle('has-unit', !!info);
        if (!info) {
            this.hidePanelAnimated();
            this.lastPanelKey = '';
            this.unitSheetAutoKey = null;
            this.onTechHover?.(null);
            if (this.phoneTab === 'unit') this.setPhoneTab(null);
            // only clear forge hover tied to the details panel — shop / bag
            // recipe hover must survive Stronghold being deselected every frame
            this.hidePanelForgeHoverPreview();
            return;
        }
        // oven/pool come from setForgeRecipeContext each tick — do not clear
        // them when a non-Stronghold unit is selected
        this.showPanelAnimated();
        // HP / total-damage / kills tick every frame while a mech is selected in
        // battle. Keep them OUT of the rebuild key so the whole panel DOM isn't
        // torn down each frame — patch those few values in place instead. Without
        // this, a battle selection reflowed the entire details panel per frame
        // (the "HUD at 95%" spike).
        const key = JSON.stringify({
            ...info,
            hp: 0,
            record: info.record ? { damageDealt: 0, kills: 0, damageTaken: 0, damageTakenRaw: 0 } : undefined,
        });
        if (key === this.lastPanelKey) {
            this.patchLiveStats(info); // structure unchanged: just refresh live numbers
            return;
        }
        this.lastPanelKey = key;
        this.actionInfoFor = null; // rebuilt DOM: stale peek references would misfire
        this.onTechHover?.(null); // rebuilt tiles: drop any lingering tech-hover preview
        this.hidePanelForgeHoverPreview();
        this.setPanelItemDropReady(false);
        const row = (k: string, v: string) => `<div class="row"><span>${k}</span><span class="v">${v}</span></div>`;
        // like row(), but tags the value so patchLiveStats can refresh it in place
        const liveRow = (k: string, v: string, id: string) =>
            `<div class="row"><span>${k}</span><span class="v" data-live="${id}">${v}</span></div>`;
        /** one stat of the record line: icon + live number, its name on hover (the talent tiles' info frame) */
        const recordStat = (icon: string, name: string, v: string, id: string) =>
            `<span class="rec" data-ttitle="${escapeAttr(name)}">${iconHtml(icon, 'rec-ico mask-ico')}<span class="v" data-live="${id}">${v}</span></span>`;

        // leveling sits at the top-right of the frame (next to the name);
        // everything else is a square tile in the bottom action row.
        // Compact: Level / Upgrade live on the phone bar — skip those tiles here.
        const levelTiles: ActionTile[] = [];
        const tiles: ActionTile[] = [];
        const levelOnBar = isCompactChrome();
        if (!levelOnBar && info.sellNew !== undefined) {
            levelTiles.push({
                data: 'data-sellnew="1"',
                icon: 'tactic-sell',
                title: t('hud:sellNew', { defaultValue: 'Sell' }),
                desc: t('hud:sellNewDesc', {
                    defaultValue:
                        'Bought this round: sell it for everything you paid, without using a sell charge. Its runes and its buy come back too. Key: Delete.',
                }),
                cost: -info.sellNew,
                state: 'buy',
            });
        }
        // a unit's Level Up shows only when a level is actually available
        // (XP banked); the level itself is always shown big in the header
        if (!levelOnBar && info.levelUp?.ready) {
            levelTiles.push({
                data: 'data-levelup="1"',
                icon: 'ability-level',
                title: t('hud:levelUp'),
                desc: t('hud:levelUpDesc', {
                    defaultValue:
                        'Raise this pack one level — it gains its base HP and damage again. Costs banked XP plus supply.',
                }),
                cost: info.levelUp.cost,
                state: info.levelUp.affordable ? 'buy' : 'locked',
            });
            if (info.levelUp.all) {
                levelTiles.push({
                    data: 'data-levelall="1"',
                    icon: 'ability-level-type',
                    title: t('hud:levelAll', { n: info.levelUp.all.count }),
                    desc: t('hud:levelAllDesc', {
                        defaultValue: 'Level every ready pack of this type at once.',
                    }),
                    cost: info.levelUp.all.cost,
                    state: info.levelUp.all.affordable ? 'buy' : 'locked',
                });
            }
        }
        // a tower's upgrade is its leveling — same spot, same icon as a unit's
        if (!levelOnBar && info.towerUpgrade) {
            const tu = info.towerUpgrade;
            levelTiles.push({
                data: 'data-towerupgrade="1"',
                icon: 'ability-level',
                title: tu.maxed
                    ? t('hud:maxLevel', { n: info.level })
                    : t('hud:upgradeLevel', { n: info.level + 1 }),
                desc: t('hud:towerUpgradeDesc'),
                cost: tu.maxed ? undefined : tu.cost,
                state: tu.maxed ? 'owned' : tu.affordable ? 'buy' : 'locked',
            });
        }
        // the units on top of it, next to its own level
        if (!levelOnBar && info.levelPosted) {
            const lp = info.levelPosted;
            levelTiles.push({
                data: 'data-levelposted="1"',
                icon: 'ability-level-posted',
                title: t('hud:levelPosted', { n: lp.count, defaultValue: 'Level units on top ({{n}})' }),
                desc: t('hud:levelPostedDesc', {
                    defaultValue: 'One level for every unit posted up here that has the XP for it.',
                }),
                cost: lp.cost,
                state: lp.affordable ? 'buy' : 'locked',
            });
        }
        if (info.wallWalk) {
            const ww = info.wallWalk;
            tiles.push({
                data: 'data-wallwalk="1"',
                icon: 'ability-plus-deploy',
                title: t('hud:wallWalk', { defaultValue: 'Walkway' }),
                desc: t('hud:wallWalkDesc', {
                    defaultValue: 'Build a walkway behind this wall, high enough to shoot over it.',
                }),
                cost: ww.built ? undefined : ww.cost,
                state: ww.built ? 'owned' : ww.affordable ? 'buy' : 'locked',
            });
        }
        if (info.moat) {
            const m = info.moat;
            tiles.push({
                data: 'data-moat="1"',
                icon: 'tactic-tidal-surge',
                title: t('hud:moat', { defaultValue: 'Moat' }),
                desc: m.blocked
                    ? t('hud:moatBlocked', { defaultValue: 'Something that isn’t yours stands where the moat would run.' })
                    : t('hud:moatDesc', {
                          defaultValue:
                              'Digs a moat around the Stronghold for the rest of the match. Ground units only get in over the dam at the front. In deep winter it freezes over and anyone can cross.',
                      }) + (m.sinks > 0 ? ' ' + t('hud:moatSinks', { n: m.sinks, defaultValue: 'What of yours stands in the ring (marked red, {{n}}) may sink in the water.' }) : ''),
                cost: m.built ? undefined : m.cost,
                state: m.built ? 'owned' : m.affordable && !m.blocked ? 'buy' : 'locked',
            });
        }
        if (info.wallPosts) {
            const wp = info.wallPosts;
            const full = wp.owned >= wp.max;
            tiles.push({
                data: 'data-wallpost="1"',
                icon: 'spec-archer',
                title: wp.basket
                    ? t('hud:basketPosts', { n: wp.owned, m: wp.max, defaultValue: 'Basket archers {{n}}/{{m}}' })
                    : t('hud:wallPosts', { n: wp.owned, m: wp.max, defaultValue: 'Wall archers {{n}}/{{m}}' }),
                desc: wp.basket
                    ? full
                        ? t('hud:basketPostsFull', { defaultValue: 'The basket is full.' })
                        : t('hud:basketPostsDesc', {
                              defaultValue: 'Put an archer in the basket: he rides along, shoots from up there and falls with the oliphant.',
                          })
                    : full
                      ? t('hud:wallPostsFull', { defaultValue: 'Every post on this walkway is manned.' })
                      : t('hud:wallPostsDesc', {
                            defaultValue: 'Post an archer on the walkway: he shoots over the wall and falls with it.',
                        }),
                cost: full ? 0 : wp.cost,
                state: full ? 'owned' : wp.affordable ? 'buy' : 'locked',
            });
        for (const alt of wp.alts ?? []) {
            tiles.push({
                data: `data-post-alt="${escapeHtml(alt.typeId)}"`,
                icon: 'spec-archer',
                art: this.unitIcons.get(alt.typeId),
                title: unitName(alt.typeId),
                desc: alt.room
                    ? t('hud:postAltDesc', {
                          n: alt.slots,
                          defaultValue: 'Takes the room of {{n}} archers. Shoots ground and air, hits flyers hard.',
                      })
                    : t('hud:postAltFull', { n: alt.slots, defaultValue: 'Needs {{n}} free posts.' }),
                cost: alt.cost,
                state: alt.affordable ? 'buy' : 'locked',
            });
        }
        }
        if (info.makeGate) {
            const mg = info.makeGate;
            tiles.push({
                data: 'data-makegate="1"',
                // the gate's own portrait (as in the shop); the icon only if none was rendered
                icon: 'ability-plus-deploy',
                art: this.unitIcons.get(mg.typeId),
                title: t('hud:makeGate', { defaultValue: 'Make gate' }),
                desc: mg.archers
                    ? t('hud:makeGateArchersDesc', {
                          defaultValue: 'Turn this wall into a gate your own units walk through. Its archers are lost. It can\'t be turned back into a wall.',
                      })
                    : t('hud:makeGateDesc', {
                          defaultValue: 'Turn this wall into a gate your own units walk through. It can\'t be turned back into a wall.',
                      }),
                cost: mg.cost,
                state: mg.affordable ? 'buy' : 'locked',
            });
        }
        if (info.targetMark) {
            const on = info.targetMark.on;
            tiles.push({
                data: 'data-targetmark="1"',
                // placeholder icon until the right one is picked
                icon: 'ability-atk-boost',
                title: t('hud:targetMark', { defaultValue: 'Target' }),
                desc: on
                    ? t('hud:targetMarkOn', {
                          defaultValue: 'Marked: your units attack this wall, nearest target first. Click to lift the mark.',
                      })
                    : t('hud:targetMarkDesc', {
                          defaultValue: 'Mark this wall as a target: your units attack it, nearest target first. Free.',
                      }),
                state: 'buy',
                on,
            });
        }
        // the rune works' level, one tile for all the slots (like the church's army boosts)
        const works = info.runeWorks;
        if (works) {
            const up = works.up;
            tiles.push({
                data: 'data-runeworksup="1"',
                icon: 'ability-forge',
                title: up
                    ? t('hud:runeWorksUp', { level: works.level + 1, defaultValue: 'Rune level {{level}}' })
                    : t('hud:runeWorksMax', { level: works.level, defaultValue: 'Rune level {{level}} (max)' }),
                desc: t('hud:runeWorksUpDesc', {
                    level: works.level,
                    defaultValue: 'Every slot makes its rune one level higher, every round, for the rest of the match. Now: level {{level}}.',
                }),
                ...(up ? { cost: up.cost } : {}),
                state: !up ? 'owned' : up.affordable && works.editable ? 'buy' : 'locked',
            });
        }
        for (const b of info.boosts ?? []) {
            tiles.push({
                data: `data-boost="${b.id}"`,
                icon: b.id === 'attack' ? 'ability-atk-boost' : 'ability-hp-boost',
                title: b.label,
                desc:
                    b.id === 'attack'
                        ? t('hud:boostAttackDesc')
                        : t('hud:boostHpDesc'),
                cost: b.cost,
                state: b.maxed ? 'owned' : b.affordable ? 'buy' : 'locked',
            });
        }
        if (info.unitLevel) {
            const ul = info.unitLevel;
            tiles.push({
                data: 'data-unitlevel="1"',
                icon: 'ability-unit-level',
                title: t('hud:unitLevel', { level: ul.level }),
                desc: t('hud:unitLevelDesc', { level: ul.level, pct: `${ul.pct}%` }),
                cost: ul.maxed ? undefined : ul.cost,
                state: ul.maxed ? 'owned' : ul.affordable ? 'buy' : 'locked',
            });
        }
        if (info.packSize) {
            const ps = info.packSize;
            tiles.push({
                data: 'data-packsize="1"',
                icon: 'ability-pack-size',
                title: t('hud:packSize', { n: ps.size }),
                desc: t('hud:packSizeDesc', { n: ps.size, max: ps.max }),
                cost: ps.maxed ? undefined : ps.cost,
                state: ps.maxed ? 'owned' : ps.affordable ? 'buy' : 'locked',
            });
        }
        if (info.deploySlot) {
            tiles.push({
                data: 'data-deployslot="1"',
                icon: 'ability-plus-deploy',
                title: t('hud:plusDeploy'),
                desc: t('hud:plusDeployDesc'),
                cost: info.deploySlot.cost,
                state: info.deploySlot.active ? 'owned' : info.deploySlot.affordable ? 'buy' : 'locked',
            });
        }
        if (info.recruit) {
            tiles.push({
                data: 'data-recruit="1"',
                icon: 'ability-plus-l2',
                title: t('hud:recruitL2'),
                desc: t('hud:recruitL2Desc', {
                    defaultValue:
                        'For the rest of this round, units you buy arrive at level 2 (they still pay the level premium).',
                }),
                cost: info.recruit.cost,
                state: info.recruit.active ? 'owned' : info.recruit.affordable ? 'buy' : 'locked',
            });
        }
        if (info.rangeBoost) {
            tiles.push({
                data: 'data-rangeboost="1"',
                icon: 'ability-range',
                title: t('hud:rangeBoost'),
                desc: t('hud:rangeBoostDesc', {
                    defaultValue: `+${info.rangeBoost.bonus} range for all ranged units, this round only.`,
                }),
                cost: info.rangeBoost.cost,
                state: info.rangeBoost.active ? 'owned' : info.rangeBoost.affordable ? 'buy' : 'locked',
            });
        }
        if (info.speedBoost) {
            tiles.push({
                data: 'data-speedboost="1"',
                icon: 'ability-speed',
                title: t('hud:speedBoost'),
                desc: t('hud:speedBoostDesc', {
                    defaultValue: `+${info.speedBoost.bonus} speed for all units, this round only.`,
                }),
                cost: info.speedBoost.cost,
                state: info.speedBoost.active ? 'owned' : info.speedBoost.affordable ? 'buy' : 'locked',
            });
        }
        if (info.credit) {
            tiles.push({
                data: 'data-credit="1"',
                icon: 'ability-credit',
                title: t('hud:credit'),
                desc: t('hud:creditDesc', {
                    defaultValue: `+${info.credit.gain} supply now. Next deployment: −${info.credit.debt}. Once per round.`,
                }),
                cost: info.credit.active ? undefined : -info.credit.gain,
                state: info.credit.active ? 'owned' : info.credit.affordable ? 'buy' : 'locked',
            });
        }
        if (info.sellAbility) {
            tiles.push({
                data: 'data-sellability="1"',
                icon: 'ability-selling',
                title: t('hud:unlockSelling'),
                desc: t('hud:unlockSellingDesc', {
                    defaultValue:
                        'Permanently unlock selling packs (up to one per deployment phase).',
                }),
                cost: info.sellAbility.cost,
                state: info.sellAbility.owned ? 'owned' : info.sellAbility.affordable ? 'buy' : 'locked',
            });
        }
        if (info.sendSupply) {
            tiles.push({
                data: 'data-sendsupply="1"',
                icon: 'ability-gift-supply',
                title: t('hud:sendToAlly', { n: info.sendSupply.amount }),
                desc: t('hud:sendToAllyDesc', {
                    defaultValue: `Gift ${info.sendSupply.amount} supply to your ally — arrives at the start of next round.`,
                }),
                state: info.sendSupply.affordable ? 'buy' : 'locked',
            });
        }
        if (info.rallyRouteAbility) {
            const rally = info.rallyRouteAbility;
            // one tile for all of them, as the army boosts: how many are bought stands in its title
            const all = rally.owned >= rally.max;
            tiles.push({
                data: 'data-rallyroute="1"',
                icon: 'tactic-rally',
                title: `${t('hud:buyRally')} (${rally.owned}/${rally.max})`,
                desc: t('hud:buyRallyDesc', { tactics: DISPLAY.tactics }),
                cost: all ? undefined : rally.cost,
                state: all ? 'owned' : rally.affordable ? 'buy' : 'locked',
            });
        }
        if (info.movePackAbility) {
            tiles.push({
                data: 'data-movepack="1"',
                icon: 'ui-move',
                title: t('hud:buyMovePack'),
                desc: t('hud:buyMovePackDesc', { tactics: DISPLAY.tactics }),
                cost: info.movePackAbility.cost,
                state: info.movePackAbility.owned
                    ? 'owned'
                    : info.movePackAbility.affordable
                      ? 'buy'
                      : 'locked',
            });
        }
        if (info.strongholdArchers) {
            const g = info.strongholdArchers;
            const full = g.owned >= g.max;
            tiles.push({
                data: 'data-stronghold-archer="1"',
                icon: 'spec-archer',
                title: t(g.tower ? 'hud:towerArcher' : 'hud:strongholdArchers', { n: g.owned, m: g.max }),
                desc: full
                    ? t(g.tower ? 'hud:towerArcherFull' : 'hud:strongholdArchersFull')
                    : t(g.tower ? 'hud:towerArcherDesc' : 'hud:strongholdArchersDesc'),
                cost: full ? 0 : g.cost,
                state: full ? 'owned' : g.affordable ? 'buy' : 'locked',
            });
        for (const alt of g.alts ?? []) {
            tiles.push({
                data: `data-post-alt="${escapeHtml(alt.typeId)}"`,
                icon: 'spec-archer',
                art: this.unitIcons.get(alt.typeId),
                title: unitName(alt.typeId),
                desc: alt.room
                    ? t('hud:postAltDesc', {
                          n: alt.slots,
                          defaultValue: 'Takes the room of {{n}} archers. Shoots ground and air, hits flyers hard.',
                      })
                    : t('hud:postAltFull', { n: alt.slots, defaultValue: 'Needs {{n}} free posts.' }),
                cost: alt.cost,
                state: alt.affordable ? 'buy' : 'locked',
            });
        }
        }
        // the building's spells have their own labelled row of hexagons under the forge
        const spellTiles: ActionTile[] = [];
        for (const spell of info.forgeSpells ?? []) {
            spellTiles.push({
                data: `data-forgespell="${escapeHtml(spell.tacticId)}"`,
                icon: spell.icon,
                title: spell.name,
                desc: withCooldown(
                    `${spell.desc} ${t('hud:forgeChargeSuffix', { tactics: DISPLAY.tactics })}`,
                    this.types.tactic(spell.tacticId),
                ),
                cost: spell.cost,
                state: spell.owned ? 'owned' : spell.affordable ? 'buy' : 'locked',
            });
        }
        const spellBlock =
            spellTiles.length === 0
                ? ''
                : `<div class="forge-block"><div class="forge-label">${escapeHtml(DISPLAY.tactics)}</div>` +
                  `${this.renderActionTiles(spellTiles, 'spell-row')}</div>`;
        // a unit's talents and its other buys (the oliphant's basket archers) share one row
        const tileRow = info.techs?.length
            ? this.renderTechSlots(info.techs, tiles)
            : this.renderActionTiles(tiles);
        const levelActions = this.renderActionTiles(levelTiles, 'level-actions');
        // packs show that type's item slots (empty = dark circle); structures hide them
        const itemSlotCount = info.itemSlotCount ?? 0;
        // a siege engine's escort switch (escort.ts): free, at the runes' height, on the right —
        // a plain button with its circle's size, nothing like a rune or a talent to buy
        const esc = info.escort;
        const escortButton = esc
            ? (() => {
                  const tiles = Math.round(esc.radius / CELL);
                  const value = esc.step > 0 ? t('hud:escortTiles', { n: tiles, defaultValue: '{{n}} tiles' }) : t('hud:escortNone', { defaultValue: 'Off' });
                  const desc =
                      esc.step > 0
                          ? t('hud:escortOn', {
                                radius: tiles,
                                count: esc.following,
                                defaultValue: 'Packs of yours within {{radius}} tiles follow it: {{count}}. They keep their place around it, at its pace, and cross the wall by it. Click for a bigger circle (after the biggest: off).',
                            })
                          : t('hud:escortOff', {
                                defaultValue: 'Off. Click to have the packs of yours around it follow it: they keep their place around it, at its pace, and cross the wall by it.',
                            });
                  return (
                      `<button type="button" class="escort-btn${esc.step > 0 ? ' on' : ''}" data-escort="1"` +
                      ` data-ttitle="${escapeAttr(t('hud:escort', { defaultValue: 'Escort' }))}" data-tdesc="${escapeAttr(desc)}" data-ticon="tech-throng-banner">` +
                      `<span class="escort-ico m-icon" style="${escapeAttr(iconCss('tech-throng-banner'))}"></span>` +
                      `<span class="escort-txt"><span class="escort-name">${escapeHtml(t('hud:escort', { defaultValue: 'Escort' }))}</span>` +
                      `<span class="escort-val">${escapeHtml(value)}</span></span></button>`
                  );
              })()
            : '';
        // how it picks its target (UnitType.aimModes): the same kind of free button
        const aim = info.aimMode;
        const aimButton = aim
            ? (() => {
                  const name = t('hud:aimMode', { defaultValue: 'Aim' });
                  const value = aim === 'siege' ? t('hud:aimSiege', { defaultValue: 'Siege' }) : t('hud:aimDefault', { defaultValue: 'Normal' });
                  const desc =
                      aim === 'siege'
                          ? t('hud:aimSiegeDesc', { defaultValue: 'Siege: walls and buildings in its reach first — marked ones first, then manned ones, then the rest; else as normal. Click: Normal.' })
                          : t('hud:aimDefaultDesc', { defaultValue: 'Normal: it picks its targets as everyone does. Click: Siege (walls and buildings in its reach first).' });
                  return (
                      `<button type="button" class="escort-btn${aim !== 'default' ? ' on' : ''}" data-aimmode="1"` +
                      ` data-ttitle="${escapeAttr(name)}" data-tdesc="${escapeAttr(desc)}" data-ticon="tech-ground-targeting">` +
                      `<span class="escort-ico m-icon" style="${escapeAttr(iconCss('tech-ground-targeting'))}"></span>` +
                      `<span class="escort-txt"><span class="escort-name">${escapeHtml(name)}</span>` +
                      `<span class="escort-val">${escapeHtml(value)}</span></span></button>`
                  );
              })()
            : '';
        const switches = aimButton || escortButton ? `<span class="hud-switches">${aimButton}${escortButton}</span>` : '';
        const itemSquares =
            info.structure || itemSlotCount <= 0
                ? switches
                    ? `<div class="item-row">${switches}</div>`
                    : ''
                : `<div class="item-row">${Array.from({ length: itemSlotCount }, (_, i) => {
                      const item = info.items?.[i];
                      if (!item) {
                          const slot = i + 1;
                          const drop = info.itemDropReady ? ' drop-target' : '';
                          return (
                              `<span class="item-sq empty${drop}" data-ttitle="${DISPLAY.item} slot ${slot}" data-tdesc="${
                                  info.itemDropReady
                                      ? `Drop your armed ${DISPLAY.item.toLowerCase()} here to equip it on this pack.`
                                      : `Empty — equip a ${DISPLAY.item.toLowerCase()} from your inventory onto this pack.`
                              }"></span>`
                          );
                      }
                          const removeHint =
                              inputMode() === 'touch'
                                  ? t('hud:returnToBagTouch', { item: DISPLAY.item.toLowerCase() })
                                  : t('hud:returnToBag', { item: DISPLAY.item.toLowerCase() });
                          const lvl = this.runeLevelMark(item.id);
                          return (
                          `<span class="item-sq m-icon${item.removable ? ' removable' : ''}${lvl.badge ? ' rune-leveled' : ''}" style="${this.runeIconStyle(item.icon, lvl.borderStyle)}" data-spell-tip="1" data-tip-wide="1" data-rune-id="${escapeAttr(item.id ?? '')}" data-ttitle="${escapeAttr(item.name)}" data-tdesc="${escapeAttr(
                              item.removable
                                  ? `${item.desc ?? item.name}\n${removeHint}`
                                  : (item.desc ?? item.name),
                          )}" data-ticon="${escapeAttr(item.icon)}"${
                              item.removable && info.unitId !== undefined && item.id
                                  ? ` data-item-id="${escapeAttr(item.id)}" data-item-slot="${i}" data-unit-id="${info.unitId}"`
                                  : ''
                          }>${lvl.badge}</span>`
                      );
                  }).join('')}${switches}</div>`;
        const forge = info.forge;
        const forgeSquares = !forge
            ? ''
            : `<div class="forge-block${forge.bake ? ' ready' : ''}">` +
              `<div class="forge-label">${
                  forge.bake
                      ? t('hud:forgeLabelFiring')
                      : t('hud:forgeLabel')
              }</div>` +
              `<div class="item-row forge-row"><span class="forge-slots">${Array.from({ length: forge.slotCount }, (_, i) => {
                  const item = forge.slots[i];
                  if (!item) {
                      const suggest = forge.suggestions?.[i];
                      if (suggest) {
                          const ingIcons = suggest.itemIds
                              .map((id) => this.types.rune(id)?.icon)
                              .filter((id): id is string => !!id);
                          return (
                              `<span class="item-sq m-icon forge-suggest" style="${iconCss(suggest.icon)}" ` +
                              `data-forge-fill="${escapeAttr(suggest.itemIds.join(','))}" ` +
                              `data-forge-ings="${escapeAttr(ingIcons.join(','))}" ` +
                              `data-spell-tip="1" data-tip-wide="1" ` +
                              `data-ttitle="${escapeAttr(suggest.name)}" ` +
                              `data-tdesc="${escapeAttr(`${suggest.desc}\n${t('hud:forgePlaceSuggest', { items: DISPLAY.items.toLowerCase() })}`)}" ` +
                              `data-ticon="${escapeAttr(suggest.icon)}"></span>`
                          );
                      }
                      const slot = i + 1;
                      const drop = forge.dropReady ? ' drop-target' : '';
                      return (
                          `<span class="item-sq empty${drop}" data-ttitle="${escapeAttr(t('hud:forgeSlotTitle', { n: slot }))}" data-tdesc="${escapeAttr(
                              forge.dropReady
                                  ? t('hud:forgeSlotDrop', { item: DISPLAY.item.toLowerCase() })
                                  : t('hud:forgeSlotEmpty', { item: DISPLAY.item.toLowerCase() }),
                          )}"></span>`
                      );
                  }
                  const removeHint =
                      inputMode() === 'touch'
                          ? t('hud:returnToBagTouch', { item: DISPLAY.item.toLowerCase() })
                          : t('hud:returnToBag', { item: DISPLAY.item.toLowerCase() });
                  const lvl = this.runeLevelMark(item.id);
                  return (
                      `<span class="item-sq m-icon${item.removable ? ' removable' : ''}${lvl.badge ? ' rune-leveled' : ''}" style="${this.runeIconStyle(item.icon, lvl.borderStyle)}" data-spell-tip="1" data-tip-wide="1" data-rune-id="${escapeAttr(item.id ?? '')}" data-ttitle="${escapeAttr(item.name)}" data-tdesc="${escapeAttr(
                          item.removable
                              ? `${item.desc}\n${removeHint}`
                              : item.desc,
                      )}" data-ticon="${escapeAttr(item.icon)}" data-item-id="${escapeAttr(item.id)}"${
                          item.removable
                              ? ` data-forge="1" data-item-slot="${i}"`
                              : ''
                      }>${lvl.badge}</span>`
                  );
              }).join('')}</span>` +
              (forge.bake
                  ? (() => {
                        const lvl = this.runeLevelMark(forge.bake.id);
                        return (
                            `<span class="forge-bake-arrow" aria-hidden="true">→</span>` +
                            `<span class="item-sq m-icon forge-bake${lvl.badge ? ' rune-leveled' : ''}" ` +
                            `style="${this.runeIconStyle(forge.bake.icon, lvl.borderStyle)}" ` +
                            `data-spell-tip="1" data-tip-wide="1" ` +
                            `data-rune-id="${escapeAttr(forge.bake.id ?? '')}" ` +
                            `data-ttitle="${escapeAttr(forge.bake.name)}" ` +
                            `data-tdesc="${escapeAttr(
                                `${forge.bake.desc}\n${t('hud:forgeFiringNext')}`,
                            )}" ` +
                            `data-ticon="${escapeAttr(forge.bake.icon)}" ` +
                            `data-forge-ings="${escapeAttr((forge.bake.ingredientIcons ?? []).join(','))}">` +
                            `${lvl.badge}` +
                            `</span>`
                        );
                    })()
                  : '') +
              `</div>` +
              (forge.hint
                  ? `<div class="forge-hint">${escapeHtml(forge.hint)}</div>`
                  : '') +
              `</div>`;
        // XP (or tower level) progress toward the next rank
        const xpBarPct = info.structure
            ? info.towerUpgrade
                ? (info.level / info.towerUpgrade.maxLevel) * 100
                : 100
            : info.xpNext < 0
              ? 100
              : Math.max(0, Math.min(100, (info.xp / info.xpNext) * 100));
        // structures that shoot (the rocket pad) keep their combat rows; the
        // towers report 0 damage / 0 range / 0 speed and only clutter with them
        const combatless = info.structure && info.damage <= 0 && info.range <= 0;
        // the same pack again (a level, a talent): its changed numbers roll to their new values
        const rollWho = `${info.name}|${info.owner}|${info.team}`;
        const rollFrom = rollWho === this.panelRollWho ? this.panelNumbers() : null;
        this.panelRollWho = rollWho;
        this.panel.innerHTML =
            `<div class="panel-head">` +
            // the stamp takes the level's colour (the unit's veterancy tint in the world)
            `<div class="lvl-big"${levelTintCss(info.level) ? ` style="--lvl:${levelTintCss(info.level)}"` : ''}><span class="lvl-cap">${escapeHtml(t('hud:lvlCap'))}</span><span class="lvl-num">${info.level}</span></div>` +
            `<div class="head-main">` +
            `<div class="xpbar ${info.team}"><div style="width:${xpBarPct}%"></div></div>` +
            `<div class="head-names"><span class="title">${escapeHtml(info.name)}</span><span class="team ${info.team}">${escapeHtml(info.owner)}</span></div>` +
            `</div>` +
            levelActions +
            `</div>` +
            itemSquares +
            liveRow(t('hud:hp'), `${Math.max(0, Math.round(info.hp))} / ${Math.round(info.maxHp)}`, 'hp') +
            // A building that cannot shoot has no damage, reload, range or
            // speed worth four rows of zeroes — what its owner actually needs
            // to know is what breaking it costs them.
            (combatless
                ? info.onDestroyed
                    ? row(t('hud:ifDestroyed'), escapeHtml(info.onDestroyed))
                    : ''
                : row(t('hud:damage'), String(Math.round(info.damage))) +
                  row(t('hud:reload'), `${Math.round(info.attackInterval * 10) / 10}s`) +
                  (info.splash ? row(t('hud:splash'), String(info.splash)) : '') +
                  row(
                      t('hud:range'),
                      info.minRange ? `${info.minRange} - ${info.range}` : String(info.range),
                  ) +
                  row(t('hud:speed'), String(info.speed))) +
            (!combatless
                ? `<div class="row"><span class="v">${info.traits ?? escapeHtml(info.strengths ? `${info.hits}, ${info.strengths}` : info.hits)}</span></div>`
                : '') +
            // the Stronghold's works under its stats
            this.renderRuneWorks(info.runeWorks) +
            forgeSquares +
            spellBlock +
            tileRow +
            `<div class="action-info" style="display:none"></div>` +
            // its record so far, one compact line along the bottom: icon + number, named on hover
            (info.record
                ? `<div class="panel-record">` +
                  recordStat('ui-dmg-dealt', t('hud:totalDmg'), String(Math.round(info.record.damageDealt)), 'dmg') +
                  recordStat('ui-kills', t('hud:kills'), String(info.record.kills), 'kills') +
                  `</div>`
                : '');
        if (rollFrom) this.rollPanelNumbers(rollFrom);
    }

    private panelRollWho = '';

    /** the details panel's stat rows now: label → value text (and the level stamp's number) */
    private panelNumbers(): Map<string, string> {
        const out = new Map<string, string>();
        for (const row of this.panel.querySelectorAll<HTMLElement>('.row')) {
            const k = row.firstElementChild?.textContent ?? '';
            const v = row.querySelector('.v:not([data-live])')?.textContent;
            if (k && v) out.set(k, v);
        }
        const lvl = this.panel.querySelector('.lvl-big .lvl-num')?.textContent;
        if (lvl) out.set('\u0000lvl', lvl);
        return out;
    }

    /**
     * Numbers that changed since `before` count from their old to their new value (each number
     * in a value — "40 / 40", "0.7s" — on its own, keeping the new one's decimals); a value
     * whose wording changed just shows.
     */
    private rollPanelNumbers(before: Map<string, string>): void {
        if (uiFx.uiFxLevel() === 'off') return;
        const NUM = /-?\d+(?:\.\d+)?/g;
        const jobs: { el: Element; from: number[]; to: number[]; parts: string[]; decimals: number[] }[] = [];
        const consider = (el: Element | null | undefined, key: string) => {
            if (!el) return;
            const old = before.get(key);
            const now = el.textContent ?? '';
            if (old === undefined || old === now) return;
            const parts = now.split(NUM);
            if (old.split(NUM).join('|') !== parts.join('|')) return; // wording changed
            const from = (old.match(NUM) ?? []).map(Number);
            const toS = now.match(NUM) ?? [];
            const to = toS.map(Number);
            if (from.length !== to.length || from.length === 0) return;
            jobs.push({ el, from, to, parts, decimals: toS.map((x) => (x.split('.')[1] ?? '').length) });
            el.classList.add('fx-rolling');
        };
        for (const row of this.panel.querySelectorAll<HTMLElement>('.row')) {
            consider(row.querySelector('.v:not([data-live])'), row.firstElementChild?.textContent ?? '');
        }
        consider(this.panel.querySelector('.lvl-big .lvl-num'), '\u0000lvl');
        if (jobs.length === 0) return;
        const t0 = performance.now();
        const ms = 520;
        const step = () => {
            const k = Math.min(1, (performance.now() - t0) / ms);
            const e = 1 - Math.pow(1 - k, 3);
            for (const j of jobs) {
                if (!j.el.isConnected) continue;
                let text = j.parts[0]!;
                for (let i = 0; i < j.to.length; i++) {
                    const v = j.from[i]! + (j.to[i]! - j.from[i]!) * e;
                    text += (k >= 1 ? j.to[i]! : v).toFixed(j.decimals[i]!) + (j.parts[i + 1] ?? '');
                }
                j.el.textContent = text;
                if (k >= 1) j.el.classList.remove('fx-rolling');
            }
            if (k < 1) requestAnimationFrame(step);
        };
        requestAnimationFrame(step);
    }

    /**
     * Refresh only the live-ticking stat values (HP, total damage, kills) in the
     * already-built details panel, without rebuilding its DOM. Called every frame
     * a mech stays selected in battle so the panel stays cheap.
     */
    private patchLiveStats(info: SelectionInfo): void {
        const set = (id: string, text: string) => {
            const el = this.panel.querySelector<HTMLElement>(`.v[data-live="${id}"]`);
            if (el && el.textContent !== text) el.textContent = text;
        };
        set('hp', `${Math.max(0, Math.round(info.hp))} / ${Math.round(info.maxHp)}`);
        if (info.record) {
            set('dmg', String(Math.round(info.record.damageDealt)));
            set('kills', String(info.record.kills));
        }
    }

    /**
     * One tile per tech slot for this pack — filled slots are buyable action
     * tiles; unused slots are dark empty plates. Produce techs show a circular
     * progress ring toward the next spawn.
     */
    private renderTechSlots(
        techs: NonNullable<SelectionInfo['techs']>,
        /** other buys, left of the talents in the same row */
        more: readonly ActionTile[],
    ): string {
        const cells = techs
            .map((slot, i) => {
                if (slot.empty) {
                    const n = i + 1;
                    return (
                        `<span class="action-tile empty" data-ttitle="${DISPLAY.tech} slot ${n}" data-tdesc="Empty — no ${DISPLAY.tech.toLowerCase()} selected for this slot."></span>`
                    );
                }
                const produce = slot.produce;
                const disabled = !!slot.disabled;
                const produceNote = produce
                    ? produce.done
                        ? `Production complete (${produce.released}/${produce.max}).`
                        : `Producing… ${produce.released}/${produce.max} · ${Math.round(produce.progress * 100)}% to next.`
                    : '';
                const disableNote = disabled
                    ? t('hud:techHexed', {
                          defaultValue: 'Hexed — this talent is off until the hex ends.',
                      })
                    : '';
                const note = [produceNote, disableNote].filter(Boolean).join(' ');
                const badge = disabled
                    ? ''
                    : produce
                      ? `<span class="at-badge produce-count">${produce.released}/${produce.max}</span>`
                      : slot.owned
                        ? `<span class="at-badge">✓</span>`
                        : slot.cost !== undefined
                          ? `<span class="at-cost">${slot.cost}</span>`
                          : '';
                const state = slot.owned ? 'owned' : slot.affordable ? 'buy' : 'locked';
                const ring = produce
                    ? `<span class="at-produce${produce.done ? ' done' : ''}" style="--p:${produce.progress}">` +
                      `<span class="at-produce-ring" aria-hidden="true"></span>` +
                      `<span class="at-icon m-icon" style="${iconCss(slot.icon)}"></span></span>`
                    : `<span class="at-icon m-icon" style="${iconCss(slot.icon)}"></span>`;
                const slash = disabled ? `<span class="at-hex-slash" aria-hidden="true"></span>` : '';
                return (
                    `<button class="action-tile ${state}${produce ? ' producing' : ''}${disabled ? ' hexed' : ''}" data-tech="${slot.id}"` +
                    ` data-ttitle="${escapeAttr(slot.name)}" data-tdesc="${escapeAttr(slot.desc)}"` +
                    ` data-ticon="${escapeAttr(slot.icon)}" data-tcost="${slot.cost}"` +
                    ` data-tstate="${disabled ? 'hexed' : state}" data-tnote="${escapeAttr(note)}">` +
                    `${ring}${slash}${badge}</button>`
                );
            })
            .join('');
        return `<div class="action-row tech-slots">${this.actionTilesHtml(more)}${cells}</div>`;
    }

    /** the rune works: a round slot each (a click turns it to the next rune), then the empty ones still to buy, with their price */
    private renderRuneWorks(works: SelectionInfo['runeWorks']): string {
        if (!works) return '';
        // what the rune does (+X % …), before how the slot works
        const effect = (id: string) => {
            const def = this.types.rune(id);
            return def ? `${itemDescription(id, def.description, def.mods)}\n` : '';
        };
        const tiles: (ActionTile & { runeId?: string })[] = works.slots.map((rune, i) => ({
            data: `data-runeslot="${i}" data-runenext="${escapeAttr(works.nextRune[rune.id] ?? rune.id)}"` +
                ` data-runeprev="${escapeAttr(Object.keys(works.nextRune).find((id) => works.nextRune[id] === rune.id) ?? rune.id)}"`,
            icon: rune.icon,
            runeId: rune.makes,
            title: t('hud:runeSlot', { n: i + 1, rune: rune.name, defaultValue: 'Slot {{n}}: {{rune}}' }),
            desc: effect(rune.makes) + t('hud:runeSlotDesc', {
                defaultValue: 'Makes this rune every round; it is in your bag at the next deployment, for free. Click for the next rune, right click for the one before.',
            }),
            state: works.editable ? 'buy' : 'locked',
        }));
        works.toBuy.forEach((slot, i) =>
            tiles.push({
                data: 'data-buyruneslot="1"',
                icon: '',
                title: t('hud:runeSlotBuy', { n: works.slots.length + i + 1, defaultValue: 'Rune slot {{n}}' }),
                desc: t('hud:runeSlotBuyDesc', { defaultValue: 'One more free rune every round, for the rest of the match.' }),
                cost: slot.cost,
                state: slot.affordable ? 'buy' : 'locked',
                ...(i > 0 ? { note: t('hud:runeSlotOrder', { defaultValue: 'Buy the slot before it first.' }) } : {}),
            }),
        );
        return (
            `<div class="forge-block rune-works">` +
            `<div class="forge-label">${escapeHtml(t('hud:runeWorksLabel', { defaultValue: 'Forge · Production' }))}</div>` +
            `<div class="rune-row">${tiles
                .map(
                    (tile) =>
                        `<button class="action-tile rune-slot ${tile.icon ? 'filled' : 'to-buy'} ${tile.state}" ${tile.data}` +
                        ` data-ttitle="${escapeAttr(tile.title)}" data-tdesc="${escapeAttr(tile.desc)}"` +
                        ` data-ticon="${escapeAttr(tile.icon)}" data-tcost="${tile.cost ?? ''}"` +
                        ` data-tstate="${tile.state}" data-tnote="${escapeAttr(tile.note ?? '')}">` +
                        (tile.icon
                            ? `<span class="at-icon m-icon" style="${escapeAttr(iconCss(tile.icon))}"></span>${this.runeLevelMark(tile.runeId).badge}`
                            : `<span class="rs-plus" aria-hidden="true">+</span><span class="rs-price">${tile.cost}</span>`) +
                        `</button>`,
                )
                .join('')}</div>` +
            `</div>`
        );
    }

    /** one horizontal row of square action tiles (icons); hover shows details */
    private renderActionTiles(tiles: ActionTile[], containerClass = 'action-row'): string {
        if (tiles.length === 0) return '';
        // Sell keeps its place, left of where level up sits, even with no level up to show (maxed,
        // nothing to level in a group): an empty slot holds that place — a quick second click
        // on level up must never land on Sell
        const sellAlone =
            containerClass === 'level-actions' &&
            tiles.length === 1 &&
            (tiles[0]!.data.endsWith('sellNew"') || tiles[0]!.data.startsWith('data-sellnew'));
        const slot = sellAlone ? `<span class="level-slot" aria-hidden="true"></span>` : '';
        return `<div class="${containerClass}">${this.actionTilesHtml(tiles)}${slot}</div>`;
    }

    private actionTilesHtml(tiles: readonly ActionTile[]): string {
        return (
            tiles
                .map((t) => {
                    const badge =
                        t.state === 'owned' || t.on
                            ? `<span class="at-badge">✓</span>`
                            : t.cost !== undefined
                              ? `<span class="at-cost${t.cost < 0 ? ' refund' : ''}">${t.cost < 0 ? `+${-t.cost}` : t.cost}</span>`
                              : '';
                    const levelIcon = t.icon.startsWith('ability-level');
                    const icoClass = t.art ? 'at-icon at-art' : levelIcon ? 'at-icon m-icon mask-ico' : 'at-icon m-icon';
                    const icoStyle = t.art ? `background-image:${cssUrl(t.art)}` : levelIcon ? iconMaskCss(t.icon) : iconCss(t.icon);
                    return (
                        `<button class="action-tile ${t.state}${t.on ? ' on' : ''}${t.data.endsWith('sellNew"') || t.data.startsWith('data-sellnew') ? ' sell-new' : ''}" ${t.data}` +
                        ` data-ttitle="${escapeAttr(t.title)}" data-tdesc="${escapeAttr(t.desc)}"` +
                        ` data-ticon="${t.art ? '' : escapeAttr(t.icon)}" data-tcost="${t.cost ?? ''}"` +
                        ` data-tstate="${t.state}" data-tnote="${escapeAttr(t.note ?? '')}">` +
                        `<span class="${icoClass}" style="${escapeAttr(icoStyle)}"></span>${badge}</button>`
                    );
                })
                .join('')
        );
    }

    /** fills and positions the big hover frame from a focused tile's data */
    private showActionInfo(tile: HTMLElement): void {
        const frame = this.panel.querySelector<HTMLDivElement>('.action-info');
        if (!frame) return;
        const d = tile.dataset;
        const state = d.tstate;
        const cost = d.tcost;
        const costLine =
            state === 'owned'
                ? `<span class="ai-cost owned">✓ Owned</span>`
                : state === 'hexed'
                  ? `<span class="ai-cost hexed">${t('hud:techHexedShort', { defaultValue: '✕ Hexed — inactive' })}</span>`
                  : cost
                    ? `<span class="ai-cost${Number(cost) < 0 ? ' refund' : ''}">${Number(cost) < 0 ? moneyHtml(`+${-Number(cost)}`) : moneyHtml(cost)}</span>`
                    : '';
        const note = d.tnote ? `<div class="ai-note">${d.tnote}</div>` : '';
        const touchBuy =
            inputMode() === 'touch' && state === 'buy'
                ? `<button type="button" class="ai-buy">Buy${cost ? ` · ${moneyHtml(cost)}` : ''}</button>`
                : '';
        const levelIcon = !!d.ticon?.startsWith('ability-level');
        frame.innerHTML =
            spellInfoFrameHtml({
                title: d.ttitle ?? '',
                desc: d.tdesc ?? '',
                icon: d.ticon,
                ingredientIcons: (d.forgeIngs ?? '').split(',').filter(Boolean),
                levelIcon,
            }) +
            note +
            costLine +
            touchBuy;
        frame.style.display = 'block';
        this.actionInfoFor = tile;
        // let the world react to a focused tech tile (e.g. Golden Aura ring)
        this.onTechHover?.(d.tech ?? null);
        this.syncForgeSlotHoverPreview(tile);
        frame.querySelector<HTMLButtonElement>('.ai-buy')?.addEventListener('click', (e) => {
            e.stopPropagation();
            // while actionInfoFor === tile, the delegated handler treats this
            // as the confirming second tap and performs the buy
            tile.click();
            this.hideActionInfo();
        });
    }

    private hideActionInfo(opts?: { keepRecipes?: boolean }): void {
        const frame = this.panel.querySelector<HTMLDivElement>('.action-info');
        if (frame) frame.style.display = 'none';
        this.actionInfoFor = null;
        this.onTechHover?.(null);
        if (!opts?.keepRecipes && !this.forgeRecipesPinned) this.hideForgeSlotHoverPreview();
    }

    setPhase(
        round: number,
        phase: Phase,
        remainingSeconds: number,
        waitingForPeer = false,
        allyLockedIn = false,
        // a spectator is ALWAYS `waitingForPeer` (nothing here is ever
        // theirs to act on, so the whole build UI hides the same way a
        // locked-in player's does) but that's not an actual "waiting on
        // someone" state worth announcing — they should just see the real
        // round/phase like anyone else watching. Only suppress the round
        // label for a genuine player-side wait.
        watching = false,
        /** a replay: the seat's shop, money and items show, but nothing takes a click */
        replayView = false,
    ): void {
        const battle = phase === 'battle' || phase === 'hpDraw';
        // a battle closes the phone's shop / chat tab (also one opened during it)
        if (battle && (this.phoneTab === 'shop' || this.phoneTab === 'chat')) this.setPhoneTab(null);
        // called every frame: the clock's text moves once a second, so the rest only runs on a
        // change (idea from PR #4, Gadgetroch)
        const key = `${round}|${phase}|${Math.ceil(remainingSeconds)}|${waitingForPeer}|${allyLockedIn}|${watching}|${replayView}|${this.endButtonIdleTitle}|${getLanguage()}`;
        if (key === this.lastPhaseKey) return;
        this.lastPhaseKey = key;
        const roundText =
            waitingForPeer && !watching
                ? t('hud:waitingOpponent')
                : round === 0
                  ? DISPLAY.commanders
                  : t('hud:round', { n: round });
        setText(this.roundEl, roundText);
        // a new round: its name flares
        if (round > 0 && round !== this.fxRound && this.fxRound >= 0) {
            const r = this.roundEl.getBoundingClientRect();
            if (r.width > 0) {
                uiFx.replayClass(this.roundEl, 'fx-round');
                uiFx.glints(r, 3, 14);
            }
        }
        this.fxRound = round;
        const s = Math.max(0, Math.ceil(remainingSeconds));
        // the scenario editor's deployment has no clock
        const timerText = Number.isFinite(s) ? `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}` : '∞';
        setText(this.timerEl, timerText);
        this.topBar.classList.toggle('battle', phase === 'battle' || phase === 'hpDraw');
        // a replay: the speed button stays for the deployments too
        this.topBar.classList.toggle('watching', watching);
        this.topBar.classList.toggle('replay-view', replayView);
        this.shopColumn.classList.toggle('replay-view', replayView);
        this.inventoryEl.classList.toggle('replay-view', replayView);
        // last 5s of deployment — pulse so the player knows to hurry
        const urgent = phase === 'build' && !waitingForPeer && s > 0 && s <= 5;
        this.timerEl.classList.toggle('urgent', urgent);
        // the last seconds throw sparks off the clock, one burst a second
        if (urgent && s !== this.fxTimerSecond) uiFx.timerTick(this.timerEl.getBoundingClientRect());
        this.fxTimerSecond = urgent ? s : -1;
        // locked in: only spectating remains — no buying, no ending twice
        this.topBar.classList.toggle('waiting', waitingForPeer);
        // teammate (same side, team modes) has already locked in but I
        // haven't yet — a visible cue on the button itself, since I still
        // see the normal button (my side isn't "waiting" until I click too).
        // Once I click myself, waitingForPeer covers it — full hide, same
        // as classic 1v1's "locked in" treatment (see game.ts's waitingForPeer).
        this.endButton.classList.toggle('ally-ready', allyLockedIn && !waitingForPeer);
        this.endButton.title =
            allyLockedIn && !waitingForPeer ? t('hud:allyReadyTitle') : this.endButtonIdleTitle;
        this.fightBar.classList.toggle('battle', phase === 'battle' || phase === 'hpDraw');
        this.fightBar.classList.toggle('waiting', waitingForPeer);
        this.shopColumn.classList.toggle('disabled', phase !== 'build' || waitingForPeer);
        this.shopColumn.classList.toggle('battle', phase === 'battle' || phase === 'hpDraw');
        // locked in: nothing left to buy/use/undo — hide our own action UI
        // entirely (not just dim it). The enemy's sidebar stays up (its
        // items are already `readonly` display, not action buttons) since
        // we can still watch what they're doing.
        this.inventoryEl.classList.toggle('waiting', waitingForPeer);
        this.inventoryEl.classList.toggle('battle', phase === 'battle' || phase === 'hpDraw');
        this.enemyInventoryEl.classList.toggle('battle', phase === 'battle' || phase === 'hpDraw');
        this.phoneBar.classList.toggle('battle', phase === 'battle' || phase === 'hpDraw');
        this.phoneStatusEl.classList.toggle('battle', phase === 'battle' || phase === 'hpDraw');
        // battle: the chat leaves the bar and becomes the normal floating bar
        this.chatBarWidget.el.classList.toggle('battle', battle);
    }

    /** Game's live speed steps — drives the button tooltip's key hint. */
    setSpeedSteps(steps: readonly number[], replay = false): void {
        if (replay) {
            // a replay's digits are its cameras
            this.speedEl.title = t('hud:speedTitleKeys', { keys: `${t('hud:pause')}: space, − / +: , .` });
            return;
        }
        const keys = speedKeyHint(steps).toLowerCase();
        this.speedEl.title =
            steps[0] === 0
                ? t('hud:speedTitleKeysPause', { keys, pause: t('hud:pause') })
                : t('hud:speedTitleKeys', { keys });
    }

    setSpeed(multiplier: number): void {
        this.speedEl.textContent = multiplier === 0 ? t('hud:pause') : `${multiplier}×`;
    }


    setHp(player: number, enemy: number, playerMax?: number, enemyMax?: number): void {
        // Prefer authoritative match peaks (reconnect/hydrate). Fall back to
        // grow-from-current only when the caller didn't pass a max yet.
        if (playerMax !== undefined && playerMax > this.playerMaxHp) this.playerMaxHp = playerMax;
        else if (playerMax === undefined && player > this.playerMaxHp) this.playerMaxHp = player;
        if (enemyMax !== undefined && enemyMax > this.enemyMaxHp) this.enemyMaxHp = enemyMax;
        else if (enemyMax === undefined && enemy > this.enemyMaxHp) this.enemyMaxHp = enemy;
        // 0/0 before any pick: empty fill (not NaN). After a grant, peak equals
        // current so the bar reads full — including mid-pick in 2v2 when only
        // one teammate has chosen yet.
        const p = this.playerMaxHp > 0 ? Math.max(0, Math.min(1, player / this.playerMaxHp)) : 0;
        const e = this.enemyMaxHp > 0 ? Math.max(0, Math.min(1, enemy / this.enemyMaxHp)) : 0;
        // Allow negative labels on the killing blow — overkill is interesting
        const pRound = Math.round(player);
        const eRound = Math.round(enemy);
        // Avoid rewriting transform every frame — CSS transition + per-tick
        // style assignment makes the fightbar HP look like it flickers on hover.
        if (
            p === this.lastHpFillP &&
            e === this.lastHpFillE &&
            pRound === this.lastHpValP &&
            eRound === this.lastHpValE
        ) {
            return;
        }
        // a side that lost health jolts its banner (the first fill compares to NaN: no jolt)
        if (pRound < this.lastHpValP) {
            this.flashHurt();
            this.joltBanner(this.playerHpFill);
            this.fxBannerHit(this.playerHpFill, 'player', p, (this.lastHpValP - pRound) / Math.max(1, this.playerMaxHp));
        }
        if (eRound < this.lastHpValE) {
            this.joltBanner(this.enemyHpFill);
            this.fxBannerHit(this.enemyHpFill, 'enemy', e, (this.lastHpValE - eRound) / Math.max(1, this.enemyMaxHp));
        }
        this.lastHpFillP = p;
        this.lastHpFillE = e;
        this.lastHpValP = pRound;
        this.lastHpValE = eRound;
        this.playerHpFill.style.transform = `scaleX(${p})`;
        this.enemyHpFill.style.transform = `scaleX(${e})`;
        // the banner reads the level as a length (its swallowtail must not stretch)
        this.playerHpFill.parentElement?.style.setProperty('--hp', String(p));
        this.enemyHpFill.parentElement?.style.setProperty('--hp', String(e));
        this.playerHpVal.style.setProperty('--hp', String(p));
        this.enemyHpVal.style.setProperty('--hp', String(e));
        // Full / nearly-full: keep the label inside the fill. Once there's a
        // clear empty stretch, park it just past the tip in the empty track.
        const labelOutside = (ratio: number) => ratio < 0.9;
        this.playerHpVal.classList.toggle('outside', labelOutside(p));
        this.enemyHpVal.classList.toggle('outside', labelOutside(e));
        this.rollHpVal(this.playerHpVal, pRound);
        this.rollHpVal(this.enemyHpVal, eRound);
    }

    private readonly hpRolls = new WeakMap<HTMLElement, number>();

    /** a banner's number counts to its new value (a first value, or effects off: it just shows) */
    private rollHpVal(el: HTMLElement, to: number): void {
        const from = Number(el.textContent);
        const prev = this.hpRolls.get(el);
        if (prev !== undefined) cancelAnimationFrame(prev);
        if (!el.textContent || !Number.isFinite(from) || from === to || uiFx.uiFxLevel() === 'off') {
            el.textContent = String(to);
            return;
        }
        const t0 = performance.now();
        const ms = Math.min(900, 300 + Math.abs(to - from) * 2);
        const step = () => {
            const k = Math.min(1, (performance.now() - t0) / ms);
            const e = 1 - Math.pow(1 - k, 3);
            el.textContent = String(Math.round(from + (to - from) * e));
            if (k < 1) this.hpRolls.set(el, requestAnimationFrame(step));
            else this.hpRolls.delete(el);
        };
        this.hpRolls.set(el, requestAnimationFrame(step));
    }

    /** Screen center of a team's HP bar track (for post-battle damage particles). */
    getHpBarScreenCenter(team: 'player' | 'enemy'): { x: number; y: number } | null {
        const fill = team === 'player' ? this.playerHpFill : this.enemyHpFill;
        if (!fill?.isConnected) return null;
        const r = fill.getBoundingClientRect();
        if (r.width <= 0 && r.height <= 0) return null;
        return { x: r.left + r.width * 0.5, y: r.top + r.height * 0.5 };
    }

    /** post-battle damage report; replaces the previous one, dismissible */
    showBattleReport(round: number, rows: { name: string; team: string; damage: number }[]): void {
        this.hideBattleReport(true);
        const el = withDialogFade(document.createElement('div'));
        el.classList.add('mechili-report');
        el.innerHTML =
            `<div class="r-title"><span>Round ${round} — damage</span><button class="r-close">✕</button></div>` +
            rows
                .map(
                    (r) =>
                        `<div class="r-row"><span class="n ${r.team}">${r.name}</span><span class="d">${Math.round(r.damage)}</span></div>`,
                )
                .join('');
        el.querySelector('.r-close')!.addEventListener('click', () => {
            if (this.report === el) this.report = null;
            this.detachOverlay(el);
        });
        this.report = el;
        this.mount(el);
    }

    hideBattleReport(immediate = false): void {
        if (!this.report) return;
        const el = this.report;
        this.report = null;
        this.detachOverlay(el, immediate);
    }

    isPauseMenuOpen(): boolean {
        return this.pauseMenu !== null;
    }

    /** the Escape menu's extra buttons (empty: none); an open menu shows them at once */
    setPauseExtras(extras: readonly PauseExtra[]): void {
        this.pauseExtras = extras;
        if (this.pauseMenu) this.showPauseMenu();
    }

    togglePauseMenu(): void {
        if (this.pauseMenu) this.hidePauseMenu();
        else this.showPauseMenu();
    }

    /**
     * Full-screen overlays (card picks, pause, match settings) own the
     * screen: the phone tab bar and field-action buttons step aside. The
     * topbar keeps its original cards-only rule (a card pick or the
     * settings panel blocks End Deployment and speed controls; pause does
     * not — in solo, Game freezes clocks while this menu is open). Commander HP strips
     * hide for the same overlays — they sit above `.mechili-cards` so
     * specialist peek still works, but during an actual pick they only
     * steal taps / clutter the screen. Specialist-detail peek does NOT
     * set `cardOverlay`, so the strips stay for that.
     */
    private syncOverlayOpen(): void {
        const blocksTopBar =
            this.cardOverlay !== null || this.settingsDetailOverlay !== null;
        const open = blocksTopBar || this.pauseMenu !== null;
        this.topBar.classList.toggle('overlay-open', blocksTopBar);
        this.phoneBar.classList.toggle('overlay-open', open);
        this.phoneStatusEl.classList.toggle('overlay-open', open);
        this.fightBar.classList.toggle('overlay-open', open);
    }

    hidePauseMenu(immediate = false): void {
        if (!this.pauseMenu) return;
        const el = this.pauseMenu;
        this.pauseMenu = null;
        this.syncOverlayOpen();
        this.detachOverlay(el, immediate);
    }

    /** dismisses the round-card / unlock / specialist-pick overlay if still open */
    hideCardOverlay(immediate = false): void {
        if (!this.cardOverlay) return;
        this.hideCardSpellTip();
        const el = this.cardOverlay;
        this.cardOverlay = null;
        this.cardIntroFading = false;
        this.syncOverlayOpen();
        this.detachOverlay(el, immediate);
    }

    private removeCardOverlayElement(el: HTMLElement): void {
        this.unmount(el);
    }

    /** Fade out (or instantly remove) a mounted overlay, then drop from roots. */
    private detachOverlay(el: HTMLElement, immediate = false): void {
        if (immediate) {
            this.unmount(el);
            return;
        }
        removeWithDialogFade(el, () => this.unmount(el));
    }

    /** specialist pick — collapse to own card, wobble, fly to commander frame */
    confirmSpecialistPick(chosen: HTMLElement, onDone: () => void): void {
        const overlay = this.cardOverlay;
        if (!overlay) {
            onDone();
            return;
        }
        overlay.style.pointerEvents = 'none';
        overlay.classList.add('picking');
        chosen.classList.add('chosen');
        // the chosen one flares
        const pickRect = chosen.getBoundingClientRect();
        if (pickRect.width > 0) {
            uiFx.landing(pickRect);
            uiFx.sparks(uiFx.centerOf(pickRect), 30, [255, 210, 120], 320);
        }

        window.setTimeout(() => {
            overlay.classList.remove('picking');
            overlay.classList.add('locked');
            overlay.querySelector('.cards-title')?.remove();
            overlay.querySelector('.cards-note')?.remove();
            const row = overlay.querySelector<HTMLElement>('.cards-row');
            if (!row) {
                onDone();
                return;
            }
            let cardEl: HTMLElement = chosen;
            for (const el of [...row.querySelectorAll<HTMLElement>('.card')]) {
                if (el !== chosen) el.classList.add('faded');
            }
            if (chosen instanceof HTMLButtonElement) {
                chosen.disabled = true;
                chosen.classList.remove('chosen');
                chosen.classList.add('static', 'locked-card');
                cardEl = chosen;
            } else {
                chosen.classList.remove('chosen');
                chosen.classList.add('static', 'locked-card');
            }

            window.setTimeout(() => {
                cardEl.classList.add('wobble');
                window.setTimeout(() => {
                    cardEl.classList.remove('wobble');
                    this.flyCardToCommander(cardEl, overlay, () => {
                        this.cardOverlay = null;
                        this.cardIntroFading = false;
                        this.syncOverlayOpen();
                        this.removeCardOverlayElement(overlay);
                        onDone();
                    });
                }, 480);
            }, 60);
        }, 280);
    }

    private flyCardToCommander(
        card: HTMLElement,
        overlay: HTMLElement,
        onDone: () => void,
    ): void {
        // stacks were hidden for the pick (overlay-open); bring them back so
        // the fly target / land pulse have a real rect to aim at
        this.fightBar.classList.remove('overlay-open');
        overlay.classList.add('flying');
        const from = card.getBoundingClientRect();
        const chip = this.commanderChips.find((c) => c.seat === this.humanSeat);
        if (!chip) {
            onDone();
            return;
        }
        const to = chip.cardEl.getBoundingClientRect();
        const tx = to.left + to.width * 0.5 - (from.left + from.width * 0.5);
        const ty = to.top + to.height * 0.5 - (from.top + from.height * 0.5);
        const scale = Math.min(0.18, (to.width * 0.92) / from.width);
        card.style.transition =
            'transform 0.55s cubic-bezier(0.5, 0, 0.75, 0.4), opacity 0.5s ease-in';
        requestAnimationFrame(() => {
            card.style.transform = `translate(${tx}px, ${ty}px) scale(${scale})`;
            card.style.opacity = '0';
        });
        window.setTimeout(() => {
            this.pulseCommanderFrame(this.humanSeat);
            // the card lands in the commander's frame
            const r = chip.cardEl.getBoundingClientRect();
            if (r.width > 0) uiFx.landing(r);
        }, 420);
        window.setTimeout(onDone, 580);
    }

    /** pick confirmed — dim others, lift chosen in place, then fade before callback */
    private dismissPickOverlay(
        chosen: HTMLElement | null,
        style: 'lift' | 'fade',
        onDone: () => void,
    ): void {
        const overlay = this.cardOverlay;
        if (!overlay) {
            onDone();
            return;
        }
        overlay.style.pointerEvents = 'none';
        this.cardOverlay = null;
        this.cardIntroFading = false;
        this.syncOverlayOpen();

        if (style === 'lift' && chosen) {
            overlay.classList.add('picking');
            chosen.classList.add('chosen');
            // the pick flares up in gold
            const cr = chosen.getBoundingClientRect();
            if (cr.width > 0) {
                chosen.classList.add('fx-chosen');
                uiFx.landing(cr);
                uiFx.sparks(uiFx.centerOf(cr), 30, [255, 210, 120], 320);
            }
            window.setTimeout(() => {
                overlay.classList.add('dismissing');
                window.setTimeout(() => {
                    this.removeCardOverlayElement(overlay);
                    onDone();
                }, 280);
            }, 380);
            return;
        }

        overlay.classList.add('dismissing');
        window.setTimeout(() => {
            this.removeCardOverlayElement(overlay);
            onDone();
        }, 280);
    }

    /** fade out a picker overlay */
    fadeOutCardOverlay(onDone?: () => void): void {
        this.dismissPickOverlay(null, 'fade', () => onDone?.());
    }

    private pulseCommanderFrame(seat: number): void {
        const chip = this.commanderChips.find((c) => c.seat === seat);
        if (!chip) return;
        const el = chip.cardEl;
        el.classList.remove('landed-pulse');
        void el.offsetWidth;
        el.classList.add('landed-pulse');
        el.addEventListener(
            'animationend',
            () => el.classList.remove('landed-pulse'),
            { once: true },
        );
    }

    /**
     * Round-win: fly the seat's portrait to screen center, scale up, speak-shake,
     * then hard-end. `onSpeak` fires after a short lead-in (animation first).
     */
    playVictorCelebrate(seat: number, onSpeak?: () => void): void {
        this.clearVictorCelebrate();
        const chip = this.commanderChips.find((c) => c.seat === seat);
        if (!chip) {
            onSpeak?.();
            return;
        }

        const from = chip.portraitEl.getBoundingClientRect();
        if (from.width < 2 || from.height < 2) {
            onSpeak?.();
            return;
        }

        const root = document.createElement('div');
        root.className = `mechili-victor-celebrate ${chip.team}`;
        root.setAttribute('aria-hidden', 'true');
        root.style.left = `${from.left}px`;
        root.style.top = `${from.top}px`;
        root.style.width = `${from.width}px`;
        root.style.height = `${from.height}px`;

        const face = document.createElement('div');
        face.className = 'mechili-victor-face';
        face.innerHTML = chip.portraitEl.innerHTML;
        root.appendChild(face);
        document.body.appendChild(root);
        this.victorCelebrateEl = root;

        const cx = window.innerWidth * 0.5;
        const cy = window.innerHeight * 0.5;
        const scale = Math.min(3.4, (Math.min(window.innerWidth, window.innerHeight) * 0.28) / from.width);
        const tx = cx - (from.left + from.width * 0.5);
        const ty = cy - (from.top + from.height * 0.5);

        // Force layout at source, then fly on next frame so the transition runs.
        void root.offsetWidth;
        const flyTransform = `translate(${tx}px, ${ty}px) scale(${scale})`;
        requestAnimationFrame(() => {
            if (this.victorCelebrateEl !== root) return;
            root.style.transform = flyTransform;
            root.classList.add('flying');
        });

        // (with the CSS fly / fade in .mechili-victor-celebrate — halved together)
        const SPEAK_MS = 150;
        const TOTAL_MS = 1200;
        const FADE_MS = 190;

        this.victorCelebrateTimers.push(
            window.setTimeout(() => {
                root.classList.add('speaking');
                // a sunburst behind the winner as the portrait lands in the middle
                uiFx.victorFlare({ x: cx, y: cy }, from.width * scale * 0.5, chip.team === 'enemy');
                onSpeak?.();
            }, SPEAK_MS),
        );
        const leaveMs = Math.max(SPEAK_MS + 100, TOTAL_MS - FADE_MS);
        this.victorLeavesAt = performance.now() + leaveMs;
        this.victorCelebrateTimers.push(
            window.setTimeout(() => {
                root.classList.remove('speaking');
                root.classList.add('leaving');
                root.style.transform = `translate(${tx}px, ${ty}px) scale(${scale * 0.82})`;
            }, leaveMs),
        );
        this.victorCelebrateTimers.push(
            window.setTimeout(() => this.clearVictorCelebrate(), TOTAL_MS),
        );
    }

    /** how long the winner's portrait still fills the middle of the screen, ms (0: not there) */
    victorCelebrateLeftMs(): number {
        return this.victorCelebrateEl ? Math.max(0, this.victorLeavesAt - performance.now()) : 0;
    }

    private clearVictorCelebrate(): void {
        for (const id of this.victorCelebrateTimers) window.clearTimeout(id);
        this.victorCelebrateTimers.length = 0;
        this.victorCelebrateEl?.remove();
        this.victorCelebrateEl = null;
    }

    /** dismiss game-over, pause, notices, reconnect, and card pickers before the menu outro */
    hideMatchOverlays(): void {
        this.clearBlockingOverlays();
        for (let i = this.mountedRoots.length - 1; i >= 0; i--) {
            const el = this.mountedRoots[i]!;
            if (!el.classList.contains('mechili-gameover')) continue;
            this.unmount(el);
        }
        this.syncOverlayOpen();
    }

    /**
     * Tear down every full-screen / high-z overlay that can sit above the
     * board — shared by match-end UI and menu outro. Leaves game-over
     * panels alone (callers that need those gone remove them separately).
     */
    private clearBlockingOverlays(): void {
        this.hidePauseMenu(true);
        this.hideCardOverlay(true);
        this.hideNotice(true);
        this.hideBattleReport(true);
        this.hideSpecialistDetail(true);
        this.hideSettingsDetail(true);
        this.hideForgeSlotHoverPreview();
        document.querySelector('.mechili-touchtip')?.remove();
        document.querySelector('.mechili-controls-help')?.remove();
        document.querySelector('.mechili-suggest')?.remove();
        closeSettings(true);
    }

    private showCardOverlay(overlay: HTMLDivElement): void {
        this.hideCardOverlay(true);
        // phone: an open sheet (e.g. the shop behind the unlock picker) would
        // show through the overlay's dim layer — close it first
        this.setPhoneTab(null);
        this.bindCardSpellTips(overlay);
        // intro drive owns opacity — don't fight it with the dialog enter anim
        if (!this.introChromeHidden) withDialogFade(overlay);
        this.cardOverlay = overlay;
        this.syncOverlayOpen();
        this.mount(overlay);
        if (this.introChromeHidden) {
            // mount() hides everything during the fly-in — card picks fade in
            // on their own schedule instead of popping after the camera lands
            overlay.classList.remove('mechili-intro-hide');
            overlay.style.opacity = '0';
            overlay.style.pointerEvents = 'none';
            this.cardIntroFading = true;
        }
    }

    /** driven each intro tick while a card overlay is fading in */
    setCardOverlayIntroOpacity(opacity: number): void {
        if (!this.cardOverlay || !this.cardIntroFading) return;
        this.cardOverlay.style.opacity = String(opacity);
    }

    /** intro finished — card overlay is fully visible and clickable */
    finishCardOverlayIntro(): void {
        if (!this.cardOverlay) return;
        this.cardIntroFading = false;
        this.cardOverlay.style.opacity = '';
        // keep auto — match-ui-root is pointer-events:none, so '' alone is not enough
        // on some engines once an inline none was set during the fade-in
        this.cardOverlay.style.pointerEvents = 'auto';
    }

    private showPauseMenu(): void {
        this.hidePauseMenu(true);
        const el = withDialogFade(document.createElement('div'));
        el.classList.add('mechili-pause');
        el.innerHTML =
            `<div class="pause-box">` +
            `<div class="pause-title">${t('hud:menu')}</div>` +
            `<button type="button" class="pause-resume">${t('hud:continue')}</button>` +
            this.pauseExtras.map((_, i) => `<button type="button" class="pause-extra" data-extra="${i}"></button>`).join('') +
            `<button type="button" class="pause-settings">${t('hud:settings')}</button>` +
            `<button type="button" class="pause-quit">${t('hud:quitToMenu')}</button>` +
            `</div>`;
        el.querySelector('.pause-resume')!.addEventListener('click', () => this.hidePauseMenu());
        el.querySelectorAll<HTMLButtonElement>('.pause-extra').forEach((b) => {
            const extra = this.pauseExtras[Number(b.dataset.extra)]!;
            b.textContent = extra.label;
            b.addEventListener('click', () => {
                this.hidePauseMenu(true);
                extra.onClick();
            });
        });
        el.querySelector('.pause-settings')!.addEventListener('click', () => openSettings(this.overlayParent));
        el.querySelector('.pause-quit')!.addEventListener('click', () => {
            this.hidePauseMenu(true);
            this.onQuitToMenu?.();
        });
        this.pauseMenu = el;
        this.syncOverlayOpen();
        this.mount(el);
    }

    /** persistent topbar indicator: eye + count, hidden while nobody's
     *  watching. Click expands the full name list (with live-grant
     *  checkboxes, when `onGrantSpectatorLive` is wired — a spectating
     *  client itself never wires that, so its own badge lists plain names). */
    setSpectators(names: string[]): void {
        this.lastSpectatorNames = names;
        this.spectatorBadgeEl.style.display = names.length === 0 ? 'none' : '';
        this.spectatorBadgeEl.textContent = `\u{1F441} ${names.length}`;
        if (names.length === 0) {
            this.spectatorListEl?.remove();
            this.spectatorListEl = null;
            return;
        }
        if (this.spectatorListEl) this.renderSpectatorList();
    }

    /** a guest's padlock beside the round; called every frame, `round` = where the host broke its word */
    setSealSign(sign: SealSign | null, round = 0): void {
        const key = sign ? `${sign}|${round}|${getLanguage()}` : '';
        if (key === this.lastSealKey) return;
        const broke = sign === 'broken' && !this.lastSealKey.startsWith('broken');
        this.lastSealKey = key;
        this.sealSignEl.style.display = sign ? '' : 'none';
        if (!sign) {
            this.openSealNote(false);
            return;
        }
        const text = sign === 'sealed' ? t('hud:sealOn') : sign === 'open' ? t('hud:sealOff') : t('hud:sealBroken', { n: round });
        this.sealSignEl.className = `seal-sign ${sign}`;
        this.sealSignEl.replaceChildren(lineIcon(sign === 'sealed' ? 'lock' : sign === 'open' ? 'lockOpen' : 'lockBroken'));
        this.sealSignEl.setAttribute('aria-label', text);
        this.sealNoteEl.textContent = text;
        // the warning opens by itself, and stays until it is clicked
        if (broke) this.openSealNote(true);
    }

    private openSealNote(open: boolean): void {
        this.sealNoteEl.classList.toggle('open', open);
        this.sealSignEl.setAttribute('aria-expanded', String(open));
    }

    private toggleSpectatorList(): void {
        if (this.spectatorListEl) {
            this.spectatorListEl.remove();
            this.spectatorListEl = null;
            return;
        }
        this.renderSpectatorList();
    }

    private renderSpectatorList(): void {
        this.spectatorListEl?.remove();
        const el = document.createElement('div');
        el.className = 'spectator-list';
        const canGrant = this.onGrantSpectatorLive !== null;
        el.innerHTML = this.lastSpectatorNames
            .map((name) =>
                canGrant
                    ? `<label class="spectator-row">` +
                      `<input type="checkbox" data-spectate-name="${escapeAttr(name)}" />` +
                      `<span>${escapeHtml(name)}</span>` +
                      `</label>`
                    : `<div class="spectator-row"><span>${escapeHtml(name)}</span></div>`,
            )
            .join('');
        for (const input of el.querySelectorAll<HTMLInputElement>('input[data-spectate-name]')) {
            input.addEventListener('change', () => {
                const name = input.dataset.spectateName;
                if (name) this.onGrantSpectatorLive?.(name, input.checked);
            });
        }
        this.spectatorListEl = el;
        this.topBar.append(el);
    }

    /** the face of a specialist card (static data only — safe for innerHTML) */
    private startCardFace(c: StartCard): string {
        return startCardFaceHtml(c);
    }

    /** the pre-round-1 loadout pick: four cards, click one, the game begins.
     *  `note` (team modes only) clarifies who decides the shared speciality —
     *  set via textContent, never innerHTML, since it can embed a player name. */
    showStartCards(
        cards: readonly StartCard[],
        note: string | undefined,
        onPick: (cardId: string) => void,
    ): void {
        const overlay = document.createElement('div');
        overlay.className = 'mechili-cards';
        overlay.innerHTML =
            `<div class="cards-title">${escapeHtml(t('hud:chooseCommander'))}</div>` +
            (note ? `<div class="cards-note"></div>` : '') +
            `<div class="cards-row">` +
            cards
                .map((c) => `<button class="card" data-card="${c.id}">${this.startCardFace(c)}</button>`)
                .join('') +
            `</div>`;
        if (note) overlay.querySelector('.cards-note')!.textContent = note;
        // Preview bark on hover; if the player never hovered that card (touch /
        // click-only), play on the confirming click instead.
        const previewed = new Set<string>();
        overlay.querySelectorAll<HTMLButtonElement>('.card[data-card]').forEach((button) => {
            button.addEventListener('pointerenter', (e) => {
                if (e.pointerType === 'touch') return;
                const cardId = button.dataset.card;
                if (!cardId) return;
                previewed.add(cardId);
                audio.playCommanderPick(cardId);
            });
        });
        overlay.addEventListener('click', (e) => {
            const button = (e.target as HTMLElement).closest<HTMLButtonElement>('.card');
            if (!button?.dataset.card) return;
            const cardId = button.dataset.card;
            if (!previewed.has(cardId)) audio.playCommanderPick(cardId);
            this.confirmSpecialistPick(button, () => onPick(cardId));
        });
        this.showCardOverlay(overlay);
    }

    /** per-seat specialist labels — null card hides that commander's pick */
    setSeatSpecialists(entries: { seat: number; card: StartCard | null }[]): void {
        for (const { seat, card } of entries) {
            const chip = this.commanderChips.find((c) => c.seat === seat);
            if (!chip) continue;
            const same = chip.card === card;
            chip.card = card;
            chip.cardEl.classList.toggle('has-spec', card !== null);
            // replaceChildren flashes the portrait — skip when nothing changed
            if (!same) this.applyPortrait(chip.portraitEl, chip.avatar, card);
        }
        this.updateTeamSpecTitles();
        if (this.specDetailSeat !== null) {
            this.showSpecialistDetail(this.specDetailSeat, this.specDetailViaHover);
        }
    }

    private updateTeamSpecTitles(): void {
        if (this.playerSpecEl) {
            const playerSeats = this.commanderChips.filter((c) => c.team === 'player');
            const titles = playerSeats
                .map((c) => (c.card ? commanderTitle(c.card.id, c.card.title) : null))
                .filter((title): title is string => Boolean(title));
            this.playerSpecEl.textContent = titles.join(' & ');
        }
        if (this.enemySpecEl) {
            const enemySeats = this.commanderChips.filter((c) => c.team === 'enemy');
            const titles = enemySeats
                .map((c) => (c.card ? commanderTitle(c.card.id, c.card.title) : null))
                .filter((title): title is string => Boolean(title));
            this.enemySpecEl.textContent = titles.join(' & ');
        }
    }

    /**
     * Between-round card history for the commander detail popup.
     * Pass an empty enemy list while deploy fog still hides their picks.
     */
    setRoundCardPicks(
        own: { round: number; title: string; body: string }[],
        enemy: { round: number; title: string; body: string }[],
    ): void {
        const same =
            picksEqual(this.playerRoundPicks, own) && picksEqual(this.enemyRoundPicks, enemy);
        if (same) return;
        this.playerRoundPicks = own;
        this.enemyRoundPicks = enemy;
        if (this.specDetailSeat !== null) {
            this.showSpecialistDetail(this.specDetailSeat, this.specDetailViaHover);
        }
    }

    /** a dismissible popup showing all team members' specialist cards on one screen (frame click or hover) */
    private showSpecialistDetail(seat: number, viaHover = false): void {
        const targetChip = this.commanderChips.find((c) => c.seat === seat);
        if (!targetChip) return;
        const team = targetChip.team;
        const teamChips = this.commanderChips.filter((c) => c.team === team);

        const picks = team === 'player' ? this.playerRoundPicks : this.enemyRoundPicks;
        const hasContent = teamChips.some((c) => c.card !== null) || picks.length > 0;
        if (!hasContent) return;

        const contentKey =
            `${seat}|${viaHover ? 1 : 0}|` +
            teamChips.map((c) => `${c.seat}:${c.card?.id ?? ''}:${c.name}`).join(',') +
            `|${picks.map((p) => `${p.round}:${p.title}:${p.body}`).join(';')}`;
        // Remounting every refresh flashes the full-screen dim over the HP bars.
        if (this.specDetailOverlay && this.lastSpecDetailKey === contentKey) return;
        this.lastSpecDetailKey = contentKey;

        // avoid stacking duplicate overlays
        const fresh = !this.specDetailOverlay;
        if (this.specDetailOverlay) this.unmount(this.specDetailOverlay);

        const overlay = document.createElement('div');
        overlay.className = `mechili-cards detail${viaHover ? ' peek' : ''}`;
        // click-open fades; hover peek stays instant so HP-bar peeks stay snappy
        if (fresh && !viaHover) withDialogFade(overlay);

        const colsHtml = teamChips
            .map((chip) => {
                const card = chip.card;
                const specHtml = card
                    ? `<div class="spec-card-row">` +
                      `<div class="card static" data-card="${card.id}" data-team="${chip.team}">` +
                      `${this.startCardFace(card)}</div>` +
                      `</div>`
                    : '';
                const picksHtml =
                    picks.length === 0
                        ? ''
                        : `<div class="round-picks">` +
                          `<div class="round-picks-title">${escapeHtml(t('menu:roundCards'))}</div>` +
                          picks
                              .map(
                                  (p) =>
                                      `<div class="round-pick">` +
                                      `<span class="rp-round">R${p.round}</span>` +
                                      `<span class="rp-title">${escapeHtml(p.title)}</span>` +
                                      (p.body
                                          ? `<span class="rp-body">${escapeHtml(p.body)}</span>`
                                          : '') +
                                      `</div>`,
                              )
                              .join('') +
                          `</div>`;
                return (
                    `<div class="card-col ${chip.team}">` +
                    `<div class="c-owner ${chip.team}">${escapeHtml(chip.name)}</div>` +
                    specHtml +
                    picksHtml +
                    `</div>`
                );
            })
            .join('');

        overlay.innerHTML = `<div class="cards-row">${colsHtml}</div>`;
        overlay.addEventListener('click', () => this.hideSpecialistDetail());
        // Hover the commander card face → same bark as fight-bar / pick preview.
        overlay.querySelectorAll<HTMLElement>('.card[data-card]').forEach((cardEl) => {
            cardEl.addEventListener('pointerenter', (e) => {
                if (e.pointerType === 'touch') return;
                const cardId = cardEl.dataset.card;
                if (!cardId) return;
                if (cardEl.dataset.team === 'enemy') audio.playCommanderRivalPick(cardId);
                else audio.playCommanderPick(cardId);
            });
        });
        this.bindCardSpellTips(overlay);
        this.specDetailOverlay = overlay;
        this.specDetailSeat = seat;
        this.specDetailViaHover = viaHover;
        this.mount(overlay);
    }

    /** forge recipe list — bagIds/forgeIds are that side's runes for ownership marks */
    /**
     * Memoized wrapper: the recipe grid HTML is pure over its inputs, so cache
     * the last result. Buying a rune re-fires the panel refresh (sometimes twice
     * in one frame, via setInventory + setForgeRecipeContext) — this makes the
     * repeat builds free instead of recomputing/sorting every recipe each time.
     */
    private forgeRecipesMemoKey = '';
    private forgeRecipesMemoHtml = '';

    private forgeRecipesBlockHtml(
        pool: readonly string[],
        bagIds: readonly string[],
        forgeIds: readonly string[],
        highlightRuneId: string | null = null,
    ): string {
        const memoKey =
            `${pool.join(',')}${bagIds.join(',')}` +
            `${forgeIds.join(',')}${highlightRuneId ?? ''}`;
        if (memoKey === this.forgeRecipesMemoKey) return this.forgeRecipesMemoHtml;
        const html = this.buildForgeRecipesBlockHtml(pool, bagIds, forgeIds, highlightRuneId);
        this.forgeRecipesMemoKey = memoKey;
        this.forgeRecipesMemoHtml = html;
        return html;
    }

    private buildForgeRecipesBlockHtml(
        pool: readonly string[],
        bagIds: readonly string[],
        forgeIds: readonly string[],
        highlightRuneId: string | null = null,
    ): string {
        const rows = forgeHelpRows(this.types, pool);
        if (rows.length === 0) return '';
        const bagCounts = this.countIds(bagIds);
        const forgeCounts = this.countIds(forgeIds);
        // green wobble = every ingredient in bag + forge
        const availableIds = [...bagIds, ...forgeIds];
        const rankRow = (r: (typeof rows)[number]) => {
            const m = forgeRecipeMatch(r.ingredients, availableIds);
            return m === 'ready' ? 0 : m === 'partial' ? 1 : 2;
        };
        const sortGroup = (list: typeof rows) =>
            [...list].sort((a, b) => {
                if (highlightRuneId) {
                    const aHit = a.ingredients.includes(highlightRuneId) ? 0 : 1;
                    const bHit = b.ingredients.includes(highlightRuneId) ? 0 : 1;
                    if (aHit !== bHit) return aHit - bHit;
                }
                const byMatch = rankRow(a) - rankRow(b);
                if (byMatch !== 0) return byMatch;
                if (a.productKind !== b.productKind) {
                    return a.productKind === 'item' ? -1 : 1;
                }
                return a.spellName.localeCompare(b.spellName);
            });
        const tileHtml = (r: (typeof rows)[number]) => {
            const match = forgeRecipeMatch(r.ingredients, availableIds);
            const matchClass = match === 'ready' ? ' forge-tile-ready' : '';
            const markOwned = match === 'ready' || match === 'partial';
            const bagLeft = markOwned ? new Map(bagCounts) : null;
            const forgeLeft = markOwned ? new Map(forgeCounts) : null;
            const ings = r.ingredients
                .map((id, i) => {
                    const ico = r.ingredientIcons[i] ?? this.types.rune(id)?.icon ?? '?';
                    let cls = 'forge-ing';
                    if (forgeLeft && (forgeLeft.get(id) ?? 0) > 0) {
                        cls += ' in-forge';
                        forgeLeft.set(id, (forgeLeft.get(id) ?? 0) - 1);
                    } else if (bagLeft && (bagLeft.get(id) ?? 0) > 0) {
                        cls += ' owned';
                        bagLeft.set(id, (bagLeft.get(id) ?? 0) - 1);
                    }
                    return iconHtml(ico, cls);
                })
                .join('');
            return (
                `<div class="forge-tile${matchClass}" data-spell-tip="1" ` +
                `data-ttitle="${escapeAttr(r.spellName)}" ` +
                `data-tdesc="${escapeAttr(r.spellDesc)}" ` +
                `data-ticon="${escapeAttr(r.spellIcon)}" ` +
                `data-forge-ings="${escapeAttr(r.ingredientIcons.join(','))}">` +
                `<div class="forge-tile-ings">${ings}</div>` +
                `<span class="forge-arrow">→</span>` +
                `${iconHtml(r.spellIcon, 'forge-spell')}` +
                `<div class="forge-tile-name">${escapeHtml(r.spellName)}</div>` +
                `</div>`
            );
        };
        const groups = [
            { n: 1, title: `1 ${DISPLAY.item}` },
            { n: 2, title: `2 ${DISPLAY.items}` },
            { n: 3, title: `3 ${DISPLAY.items}` },
        ]
            .map(({ n, title }) => {
                const list = sortGroup(rows.filter((r) => r.ingredients.length === n));
                if (list.length === 0) return '';
                return (
                    `<div class="forge-recipe-group">` +
                    `<div class="forge-recipe-group-title">${escapeHtml(title)}</div>` +
                    `<div class="forge-tile-grid">${list.map(tileHtml).join('')}</div>` +
                    `</div>`
                );
            })
            .filter(Boolean)
            .join('');
        return `<div class="forge-recipes-block"><div class="forge-recipe-groups">${groups}</div></div>`;
    }

    /** multiset counts for bag / forge ingredient marks */
    private countIds(ids: readonly string[]): Map<string, number> {
        const m = new Map<string, number>();
        for (const id of ids) m.set(id, (m.get(id) ?? 0) + 1);
        return m;
    }

    /** dismiss the specialist detail popup (hover-out or click) */
    private hideSpecialistDetail(immediate = false): void {
        if (!this.specDetailOverlay) {
            this.specDetailSeat = null;
            this.specDetailViaHover = false;
            this.lastSpecDetailKey = '';
            return;
        }
        const el = this.specDetailOverlay;
        const viaHover = this.specDetailViaHover;
        this.specDetailOverlay = null;
        this.specDetailSeat = null;
        this.specDetailViaHover = false;
        this.lastSpecDetailKey = '';
        this.hideCardSpellTip();
        this.detachOverlay(el, immediate || viaHover);
    }

    /** mouse hover details for forge spells on specialist cards / recipe tiles */
    private bindCardSpellTips(root: HTMLElement): void {
        this.cardSpellTips.bind(root);
    }

    private hideCardSpellTip(): void {
        this.cardSpellTips.hide();
    }

    /** this match's settings, described once at match start (see game/settings.ts's
     *  describeGameSettings) — reflects the REAL settings for this match, including
     *  any ?hordeFactor= override, not just the defaults */
    setSettingsGroups(groups: SettingGroup[]): void {
        this.settingsGroups = groups;
    }

    /** a dismissible popup listing this match's settings (click the supply counter) */
    private showSettingsDetail(): void {
        if (this.settingsDetailOverlay) this.unmount(this.settingsDetailOverlay);
        const overlay = withDialogFade(document.createElement('div'));
        overlay.classList.add('mechili-cards', 'detail', 'settings-detail');
        overlay.innerHTML =
            `<div class="settings-panel">` +
            `<button type="button" class="settings-close" aria-label="${escapeAttr(t('hud:close'))}">&times;</button>` +
            `<div class="settings-panel-title">${escapeHtml(t('hud:matchSettings'))}</div>` +
            `<div class="settings-grid">` +
            this.settingsGroups
                .map(
                    (g) =>
                        `<div class="settings-card"><h3>${escapeHtml(g.title)}</h3><table class="settings-table"><tbody>` +
                        g.rows
                            .map(
                                (r) =>
                                    `<tr><th>${escapeHtml(r.label)}</th><td>${escapeHtml(r.value)}${
                                        r.note ? `<span class="settings-desc">${escapeHtml(r.note)}</span>` : ''
                                    }</td></tr>`,
                            )
                            .join('') +
                        `</tbody></table></div>`,
                )
                .join('') +
            `</div></div>`;
        overlay.addEventListener('click', (e) => {
            if (e.target === overlay || (e.target as HTMLElement).closest('.settings-close')) {
                this.hideSettingsDetail();
            }
        });
        this.settingsDetailOverlay = overlay;
        this.mount(overlay);
        this.syncOverlayOpen();
    }

    /** dismiss the match-settings popup */
    private hideSettingsDetail(immediate = false): void {
        if (!this.settingsDetailOverlay) {
            this.syncOverlayOpen();
            return;
        }
        const el = this.settingsDetailOverlay;
        this.settingsDetailOverlay = null;
        this.syncOverlayOpen();
        this.detachOverlay(el, immediate);
    }

    /** the between-round card offer: pick one (paying its cost) or skip for supply */
    showRoundCards(
        cards: readonly RoundCard[],
        skipReward: number,
        onPick: (cardId: string | null) => void,
        opts?: {
            ownedItemIds?: readonly string[];
            forgePool?: ForgeSpellPool;
            canAfford?: (card: RoundCard) => boolean;
        },
    ): void {
        const canAfford = opts?.canAfford ?? (() => true);
        const faceOpts = {
            ownedItemIds: opts?.ownedItemIds,
            forgePool: opts?.forgePool,
            unitArt: (id: string) => this.unitIcons.get(id),
        };
        const overlay = document.createElement('div');
        overlay.className = 'mechili-cards';
        overlay.innerHTML =
            `<div class="cards-title">${escapeHtml(t('hud:chooseCard'))}</div>` +
            `<div class="cards-row">` +
            cards
                .map((c) => {
                    const affordable = canAfford(c);
                    return (
                        `<button class="card${c.value !== undefined ? ' gift' : ''}" data-card="${escapeAttr(c.id)}" ${affordable ? '' : 'disabled'}>` +
                        roundCardFaceHtml(c, faceOpts) +
                        `</button>`
                    );
                })
                .join('') +
            `</div>` +
            `<button class="cards-skip">${escapeHtml(t('hud:cardSkip', { defaultValue: 'Skip' }))} ${moneyHtml(skipReward)}</button>`;
        overlay.addEventListener('click', (e) => {
            const target = e.target as HTMLElement;
            if (target.closest('.cards-skip')) {
                this.dismissPickOverlay(null, 'fade', () => onPick(null));
                return;
            }
            const button = target.closest<HTMLButtonElement>('.card');
            if (!button?.dataset.card || button.disabled) return;
            const cardId = button.dataset.card;
            this.dismissPickOverlay(button, 'lift', () => onPick(cardId));
        });
        // the winner's portrait has the middle of the screen: the cards come in as it leaves
        const wait = this.victorCelebrateLeftMs();
        if (wait > 0) {
            overlay.classList.add('behind-victor');
            window.setTimeout(() => overlay.classList.replace('behind-victor', 'after-victor'), wait);
        }
        this.showCardOverlay(overlay);
    }

    private notice: HTMLDivElement | null = null;

    /** full-screen blocking notice (reconnect wait, resync); replaces any previous one */
    showNotice(text: string, buttonLabel?: string, onButton?: () => void): void {
        // the same notice again (a countdown's next second, another name): only its words
        // change — rebuilding it faded the whole overlay in anew every second (a flashing screen)
        const shown = this.notice;
        if (shown && shown.dataset.button === (buttonLabel ?? '')) {
            const title = shown.querySelector<HTMLElement>('.cards-title');
            if (title && title.innerHTML !== text) title.innerHTML = text;
            this.noticeAction = onButton ?? null;
            return;
        }
        this.hideNotice(true);
        const el = withDialogFade(document.createElement('div'));
        el.classList.add('mechili-cards'); // reuses the dimmed overlay styling
        el.dataset.button = buttonLabel ?? '';
        el.innerHTML =
            `<div class="cards-title" style="font-size:20px; letter-spacing:2px;">${text}</div>` +
            (buttonLabel ? `<button class="cards-skip">${buttonLabel}</button>` : '');
        this.noticeAction = onButton ?? null;
        if (buttonLabel) {
            el.querySelector('.cards-skip')!.addEventListener('click', () => this.noticeAction?.());
        }
        this.notice = el;
        this.mount(el);
    }
    /** what the notice's button does now (a re-shown notice may bring a new one) */
    private noticeAction: (() => void) | null = null;

    hideNotice(immediate = false): void {
        if (!this.notice) return;
        const el = this.notice;
        this.notice = null;
        this.detachOverlay(el, immediate);
    }

    private gameOverTeamHtml(
        team: 'player' | 'enemy',
        members: GameOverMember[],
        hideMmr = false,
    ): string {
        const rows = members
            .map((m) => {
                const portrait = m.avatar
                    ? `<img class="go-portrait-img" src="${escapeAttr(m.avatar)}" alt="" draggable="false" />`
                    : `<span class="go-portrait-ph" aria-hidden="true"></span>`;
                const mmrBlock = hideMmr
                    ? ''
                    : (() => {
                          const delta = m.mmrAfter - m.mmrBefore;
                          const deltaClass =
                              delta > 0 ? 'up' : delta < 0 ? 'down' : 'flat';
                          return (
                              `<div class="go-mmr ${deltaClass}">` +
                              `<span class="go-mmr-final">${m.mmrAfter}</span>` +
                              `<span class="go-mmr-delta">${formatMmrDelta(delta)}</span>` +
                              `</div>`
                          );
                      })();
                return (
                    `<div class="go-player">` +
                    `<div class="go-portrait ${team}">${portrait}</div>` +
                    `<div class="go-player-info">` +
                    `<div class="go-player-name">${escapeHtml(m.name)}${m.controller === 'ai' ? `<span class="go-ai">${escapeHtml(t('hud:ai'))}</span>` : ''}</div>` +
                    mmrBlock +
                    `</div></div>`
                );
            })
            .join('');
        return `<div class="go-team go-team-${team}">${rows}</div>`;
    }

    /** the grace window elapsed with no reconnect — we win by forfeit */
    showForfeitWin(details?: GameOverDetails): void {
        this.prepareMatchEndUi();
        const el = withDialogFade(document.createElement('div'));
        el.classList.add('mechili-gameover', 'victory');
        el.innerHTML = this.gameOverInnerHtml(t('hud:victory'), details);
        el.querySelector('.go-restart')!.addEventListener('click', () => this.leaveGameOver(el));
        this.mount(el);
    }

    /** the peer connection died — nothing to do but return to the menu */
    showDisconnect(): void {
        this.prepareMatchEndUi();
        const el = withDialogFade(document.createElement('div'));
        el.classList.add('mechili-gameover', 'draw');
        el.innerHTML =
            `<div class="go-bg" aria-hidden="true">` +
            `<span class="go-bg-glow go-bg-glow-player"></span>` +
            `<span class="go-bg-glow go-bg-glow-enemy"></span>` +
            `<span class="go-bg-core"></span>` +
            `</div>` +
            `<div class="go-title">${escapeHtml(t('hud:disconnected'))}</div>` +
            `<button class="go-restart">${escapeHtml(t('hud:backToMainMenu'))}</button>`;
        el.querySelector('.go-restart')!.addEventListener('click', () => this.leaveGameOver(el));
        this.mount(el);
    }

    showGameOver(
        result: 'victory' | 'defeat' | 'draw',
        options?: {
            note?: string;
            backLabel?: string;
            title?: string;
            details?: GameOverDetails;
            /** when set, shows a Retry button (single-player defeat only) */
            allowRetry?: boolean;
            /** when set, shows a Next button (a tutorial with a lesson to follow) */
            allowNext?: boolean;
            /**
             * Campaign: hide MMR (looks like HP) and show Round n/total instead.
             */
            climbProgress?: { n: number; total: number };
            /** The Year: every round's winner — the end screen shows the tally and who took the Year */
            year?: YearProgress;
            /** offer "Rematch, roles swapped" (see {@link onRematch}, {@link setRematchState}) */
            allowRematch?: boolean;
        },
    ): void {
        this.prepareMatchEndUi();
        uiFx.stopEndWeather();
        if (result === 'victory') uiFx.victory();
        else if (result === 'defeat') uiFx.defeat();
        const el = withDialogFade(document.createElement('div'));
        el.classList.add('mechili-gameover', result);
        const title =
            options?.title ??
            (result === 'victory'
                ? t('hud:victory')
                : result === 'defeat'
                  ? t('hud:defeat')
                  : t('hud:draw'));
        const allowRetry = options?.allowRetry === true;
        el.innerHTML = this.gameOverInnerHtml(title, options?.details, options?.note, {
            allowRetry,
            allowNext: options?.allowNext === true,
            hideMmr: !!options?.climbProgress,
            ...(options?.year ? { year: options.year } : {}),
            allowRematch: options?.allowRematch === true,
        });
        this.rematchButton = el.querySelector<HTMLButtonElement>('.go-rematch');
        this.rematchButton?.addEventListener('click', () => this.onRematch?.());
        if (options?.year) el.classList.add('is-year');
        const backLabel = options?.backLabel ?? t('hud:backToMainMenu');
        const btn = el.querySelector('.go-restart')!;
        btn.textContent = backLabel;
        btn.addEventListener('click', () => this.leaveGameOver(el));
        el.querySelector('.go-view')?.addEventListener('click', () => this.viewBattlefield(el, backLabel));
        const retryBtn = el.querySelector('.go-retry');
        if (retryBtn) {
            retryBtn.addEventListener('click', () => {
                this.leaveGameOver(el, () => this.onRetryLastRound?.());
            });
        }
        const nextBtn = el.querySelector('.go-next');
        if (nextBtn) {
            nextBtn.addEventListener('click', () => {
                this.leaveGameOver(el, () => this.onNextTutorial?.());
            });
        }
        this.mount(el);
    }

    /**
     * Campaign between-level beat: brief "Round n/total" overlay, then `onDone`.
     */
    showClimbRoundSplash(round: number, total: number, onDone: () => void): void {
        this.clearBlockingOverlays();
        const el = withDialogFade(document.createElement('div'));
        el.classList.add('mechili-climb-splash');
        el.innerHTML =
            `<div class="cs-title">${escapeHtml(t('hud:climbRoundShort', { n: round, total }))}</div>`;
        this.mount(el);
        window.setTimeout(() => {
            removeWithDialogFade(el, () => {
                this.unmount(el);
                onDone();
            });
        }, 1600);
    }

    /** the end screen asked for "Rematch, roles swapped" */
    onRematch: (() => void) | null = null;
    private rematchButton: HTMLButtonElement | null = null;

    /**
     * The rematch button follows the room: 'waiting' — you asked, the other
     * player hasn't yet; 'asked' — the other player wants it; 'gone' — the
     * other player left.
     */
    setRematchState(state: 'waiting' | 'asked' | 'gone'): void {
        const button = this.rematchButton;
        if (!button?.isConnected) return;
        if (state === 'gone') {
            button.disabled = true;
            button.classList.remove('is-asked');
            button.textContent = t('hud:rematchGone', { defaultValue: 'Opponent left' });
        } else if (state === 'waiting') {
            if (button.disabled && button.classList.contains('is-gone')) return;
            button.disabled = true;
            button.classList.remove('is-asked');
            button.textContent = t('hud:rematchWaiting', { defaultValue: 'Waiting for opponent…' });
        } else if (!button.disabled) {
            button.classList.add('is-asked');
            button.textContent = t('hud:rematchAccept', { defaultValue: 'Accept rematch, roles swapped' });
        }
        if (state === 'gone') button.classList.add('is-gone');
    }

    /** The Year's result block: who took the Year, the tally, every round in order */
    private yearResultHtml(p: YearProgress): string {
        const winner = yearWinner(p.rounds);
        const loser = winner === 'attacker' ? 'defender' : 'attacker';
        const count = (role: 'attacker' | 'defender') => p.rounds.filter((r) => r === role).length;
        return (
            `<div class="go-year">` +
            `<div class="go-year-winner is-${winner}">${escapeHtml(t('hud:yearSideWins', { defaultValue: '{{side}} wins', side: yearRoleName(winner, p.names) }))}</div>` +
            `<div class="go-year-score">` +
            `<span class="is-${winner}">${count(winner)} × ${escapeHtml(yearRoleName(winner, p.names))}</span>` +
            `<span class="year-dash">·</span>` +
            `<span class="is-${loser}">${count(loser)} × ${escapeHtml(yearRoleName(loser, p.names))}</span>` +
            `</div>` +
            yearMarksHtml(p) +
            `</div>`
        );
    }

    /**
     * The Year between rounds: who took the round and the tally so far, then `onDone`.
     */
    showYearRoundSplash(p: YearProgress, onDone: () => void): void {
        this.clearBlockingOverlays();
        const el = withDialogFade(document.createElement('div'));
        el.classList.add('mechili-climb-splash', 'is-year');
        const last = p.rounds[p.rounds.length - 1];
        const title = last
            ? t('hud:yearRoundWon', { defaultValue: '{{side}} won', side: yearRoleName(last, p.names) })
            : t('hud:yearBegins', { defaultValue: 'The Year begins' });
        el.innerHTML = yearProgressHtml(p, { title, fresh: true });
        this.mount(el);
        window.setTimeout(() => {
            removeWithDialogFade(el, () => {
                this.unmount(el);
                onDone();
            });
        }, 2400);
    }

    /** Fade the result panel out, then run `after` (default: quit to menu). */
    /**
     * Hide the result panel to look over the battlefield (the camera is free again
     * once the panel stops covering it); a small bar brings the results back or leaves.
     */
    private viewBattlefield(el: HTMLElement, backLabel: string): void {
        if (el.dataset.leaving === '1') return;
        el.style.display = 'none';
        const bar = document.createElement('div');
        bar.className = 'mechili-battlefield-bar';
        bar.innerHTML =
            `<button type="button" class="bf-results">${escapeHtml(t('hud:showResults', { defaultValue: 'Results' }))}</button>` +
            `<button type="button" class="bf-leave">${escapeHtml(backLabel)}</button>`;
        this.battlefieldBack = () => {
            this.unmount(bar);
            this.battlefieldBack = null;
            el.style.display = '';
        };
        bar.querySelector('.bf-results')!.addEventListener('click', () => this.battlefieldBack?.());
        bar.querySelector('.bf-leave')!.addEventListener('click', () => {
            this.unmount(bar);
            this.battlefieldBack = null;
            this.leaveGameOver(el);
        });
        this.mount(bar);
    }

    /** viewing the battlefield after the match: brings the results back (null: not viewing) */
    private battlefieldBack: (() => void) | null = null;

    /** Escape while viewing the battlefield: the results come back. True when it did. */
    closeBattlefieldView(): boolean {
        if (!this.battlefieldBack) return false;
        this.battlefieldBack();
        return true;
    }

    private leaveGameOver(el: HTMLElement, after?: () => void): void {
        if (el.dataset.leaving === '1') return;
        el.dataset.leaving = '1';
        removeWithDialogFade(el, () => {
            this.unmount(el);
            (after ?? (() => this.onQuitToMenu?.()))();
        });
    }

    /** Clear overlays that can sit above / steal clicks from the result panel. */
    private prepareMatchEndUi(): void {
        this.clearBlockingOverlays();
        this.syncOverlayOpen();
    }

    private gameOverInnerHtml(
        title: string,
        details?: GameOverDetails,
        note?: string,
        opts?: { allowRetry?: boolean; allowNext?: boolean; hideMmr?: boolean; year?: YearProgress; allowRematch?: boolean },
    ): string {
        const hideMmr = opts?.hideMmr === true;
        const year = opts?.year ? this.yearResultHtml(opts.year) : '';
        const teams = details
            ? `<div class="go-teams">` +
              this.gameOverTeamHtml('player', details.playerTeam, hideMmr) +
              `<div class="go-vs">${escapeHtml(t('hud:vs'))}</div>` +
              this.gameOverTeamHtml('enemy', details.enemyTeam, hideMmr) +
              `</div>`
            : '';
        const noteEl = note ? `<div class="go-note">${escapeHtml(note)}</div>` : '';
        const retryBtn = opts?.allowRetry
            ? `<button type="button" class="go-retry">${escapeHtml(t('hud:retryLastRound'))}</button>`
            : '';
        // `hud:continue` rather than a tutorial-specific label: it is already
        // translated in every locale, and it reads right for "on to the next one".
        const rematchBtn = opts?.allowRematch
            ? `<button type="button" class="go-rematch">${escapeHtml(t('hud:rematchSwapped', { defaultValue: 'Rematch, roles swapped' }))}</button>`
            : '';
        const nextBtn = opts?.allowNext
            ? `<button type="button" class="go-next">${escapeHtml(t('hud:continue'))}</button>`
            : '';
        // The Year end block already names the winner ("Attacker wins") — skip the
        // generic VICTORY/DEFEAT headline so it isn't said twice.
        const titleEl = opts?.year ? '' : `<div class="go-title">${escapeHtml(title)}</div>`;
        return (
            `<div class="go-bg" aria-hidden="true">` +
            `<span class="go-bg-glow go-bg-glow-player"></span>` +
            `<span class="go-bg-glow go-bg-glow-enemy"></span>` +
            `<span class="go-bg-core"></span>` +
            `</div>` +
            `${titleEl}${year}${teams}${noteEl}` +
            `<div class="go-actions">${rematchBtn}${nextBtn}${retryBtn}` +
            `<button type="button" class="go-view">${escapeHtml(t('hud:viewBattlefield', { defaultValue: 'View battlefield' }))}</button>` +
            `<button type="button" class="go-restart">${escapeHtml(t('hud:backToMainMenu'))}</button>` +
            `</div>`
        );
    }

    setSupply(amount: number): void {
        if (this.supplyAmountShown !== amount) {
            const before = this.supplyAmountShown;
            this.supplyAmountShown = amount;
            this.animateSupply(before, amount);
        }
        this.shopBalance = amount;
        // called every frame: the shop is rebuilt only when something it shows has changed —
        // the money, the buys left, the sold-out extras or a price (idea from PR #4, Gadgetroch)
        let prices = '';
        for (const { type } of this.buttons) prices += `${this.costOf(type)},`;
        const key = `${amount}|${this.deploysLeft}|${this.extrasBudgetLeft}|${this.soldOut.join(',')}|${prices}`;
        if (key === this.lastSupplyKey) return;
        this.lastSupplyKey = key;
        this.lastShopKey = '';
        this.refreshCosts(); // (a bigger pack shrinks to what the supply buys)
        for (const { el, type } of this.buttons) {
            const cost = this.costOf(type);
            const blocked = type.extra
                ? !this.extraTypeAllowed(type) || cost > this.extrasBudgetLeft || this.soldOut.includes(type.id)
                : this.deploysLeft <= 0;
            const locked = !type.extra && !this.shopUnlocked.includes(type.id);
            el.classList.toggle('unaffordable', cost > amount || blocked || locked);
        }
        if (this.shopUnlocked.length > 0 || this.shopUnlockAvailable) this.updateShop(
            this.shopUnlocked,
            this.shopUnlockAvailable,
            amount,
            this.shopCommanderChosen,
        );
    }

    /**
     * The next rise of the supply is a refund from here (screen px), not income: the coins fly
     * back from the undone pack. Only for a moment — a later rise is income again.
     */
    setRefundSource(point: uiFx.Point): void {
        this.refundFrom = { point, at: performance.now() };
    }

    /** The next change of the supply just shows its number — no coins, no roll (Shift+N's cheat). */
    quietNextSupply(): void {
        this.supplyQuietAt = performance.now();
    }
    private supplyQuietAt = -Infinity;

    /** a refund with nothing on the board to come from (a talent, a rune): from the undo button */
    refundFromUndoButton(): void {
        const btn = [this.undoEl, this.phoneUndoEl].find((b) => b.getBoundingClientRect().width > 0);
        if (btn) this.setRefundSource(uiFx.centerOf(btn));
    }

    private showSupplyNumber(n: number): void {
        this.supplyDisplayed = n;
        const label = String(Math.round(n));
        this.supplyAmtEl.textContent = label;
        this.phoneSupplyAmtEl.textContent = label;
    }

    /** the counter rolls to its new value; income rains in as gold coins, ticking it up */
    private animateSupply(before: number | null, amount: number): void {
        const now = performance.now();
        const flood = now - this.supplyChangedAt < 200;
        this.supplyChangedAt = now;
        window.clearInterval(this.supplyTween);
        const from = this.supplyDisplayed ?? before;
        const target = this.supplyEl.getBoundingClientRect();
        const visible = target.width > 0 && !document.hidden;
        const quiet = now - this.supplyQuietAt < 1000;
        if (quiet) this.supplyQuietAt = -Infinity;
        if (from === null || flood || !visible || quiet) {
            this.showSupplyNumber(amount);
            return;
        }
        const delta = amount - from;
        if (delta > 0 && !this.supplySpendFx) {
            // a refund flies back from what was undone; income rains from the top of the screen —
            // each coin counting the number up as it lands
            const refund = this.refundFrom && now - this.refundFrom.at < 800 ? this.refundFrom.point : null;
            this.refundFrom = null;
            const n = refund ? Math.max(3, Math.min(14, Math.round(delta / 20))) : Math.max(5, Math.min(26, Math.round(delta / 15)));
            const icon = this.supplyEl.querySelector('.supply-ico') ?? this.supplyEl;
            uiFx.coinFlight(refund ?? { x: window.innerWidth / 2, y: 70 }, uiFx.centerOf(icon), n, {
                spreadFrom: refund ? 14 : 60,
                size: refund ? 7 : 8,
                duration: refund ? 0.55 : 0.75,
                onCoin: (i) => {
                    if (this.supplyAmountShown !== amount) return; // overtaken by a newer value
                    this.showSupplyNumber(from + (delta * (i + 1)) / n);
                    if (i % 3 === 0) uiFx.replayClass(this.supplyEl, 'fx-tick');
                },
                onDone: () => {
                    if (this.supplyAmountShown !== amount) return;
                    this.showSupplyNumber(amount);
                    uiFx.replayClass(this.supplyEl, 'fx-pulse');
                    uiFx.glints(icon.getBoundingClientRect(), 3, 16);
                },
            });
            return;
        }
        // spending (or a refund while coins fly): a quick roll
        const t0 = now;
        const ms = 380;
        this.supplyTween = window.setInterval(() => {
            const k = Math.min(1, (performance.now() - t0) / ms);
            const e = 1 - Math.pow(1 - k, 3);
            this.showSupplyNumber(from + delta * e);
            if (k >= 1) window.clearInterval(this.supplyTween);
        }, 16);
    }

    /** the placed rally route whose tile in the spell strip is under the pointer (asked, not tracked: the strip is redrawn under it) */
    hoveredRallyRoute(): number | null {
        const tile = this.inventoryEl.querySelector<HTMLElement>(`.inv-item[data-tactic="${RALLY_ROUTE_ID}"][data-route-id]:hover`);
        return tile ? Number(tile.dataset.routeId) : null;
    }

    private fxHoverSpell: HTMLElement | null = null;
    private fxRuneNewsAt: number | null = null;
    /** the round the top bar showed last (-1: none yet — the first one shows without a flare) */
    private fxRound = -1;

    /**
     * The bag's news at a round's start: a raised rune flares in its element's colour as its
     * level goes up, a new one bursts into its slot as it pops in (hudStyles' rune-raised /
     * rune-new timings).
     */
    private fxRuneNews(startedAt: number): void {
        this.fxRuneNewsAt = startedAt;
        const at = (ms: number, sel: string) =>
            window.setTimeout(() => {
                for (const el of this.inventoryEl.querySelectorAll<HTMLElement>(sel)) {
                    const r = el.getBoundingClientRect();
                    if (r.width > 0) uiFx.runeFlare(r, el.dataset.item ?? '', sel.includes('new'));
                }
            }, Math.max(0, startedAt + ms - performance.now()));
        at(250, '.inv-item.rune-raised');
        at(1150, '.inv-item.rune-new');
    }
    private fxTimerSecond = -1;

    private stopSpellHoverFx(): void {
        this.fxHoverSpell = null;
        uiFx.stopEmitter('spell-hover');
    }

    /**
     * A panel tile clicked to buy something: a stamp, plus its own flourish — golden runes for a
     * level, arcane smoke for a spell, a hammer blow for the forge. No coins (shop only).
     */
    private fxPanelAction(tile: HTMLElement): void {
        const r = tile.getBoundingClientRect();
        if (r.width <= 0) return;
        const d = tile.dataset;
        if (d.forgeLight) {
            uiFx.forgeStrike(r);
            return;
        }
        // (no coins here: they're for the shop and its extras row only — a stamp is enough)
        uiFx.replayClass(tile, 'fx-stamp');
        if (d.forgespell) {
            uiFx.arcaneBurst(r);
            this.stopSpellHoverFx();
        } else if (d.levelup || d.levelall || d.levelposted || d.towerupgrade || d.runeworksup || d.recruit || d.unitlevel || d.packsize) {
            // the runes rise out of the level box the moment it shows the new level (the game
            // answers a few frames later); a level that doesn't come (refused) has none
            const levelNow = () => this.panel.querySelector('.lvl-big .lvl-num')?.textContent ?? '';
            const before = levelNow();
            const t0 = performance.now();
            const watch = () => {
                const box = this.panel.querySelector<HTMLElement>('.lvl-big');
                if (box && levelNow() !== before) {
                    const br = box.getBoundingClientRect();
                    uiFx.levelUp(br.width > 0 ? br : r);
                    uiFx.replayClass(box, 'fx-level');
                    return;
                }
                // a level for others (all packs, posted archers): no box of ours changes
                if (performance.now() - t0 > 900) {
                    if (d.levelall || d.levelposted) uiFx.levelUp(r);
                    return;
                }
                requestAnimationFrame(watch);
            };
            requestAnimationFrame(watch);
        }
    }

    /** a buy: the price flies as coins from the counter into the tile, which takes a stamp */
    private fxBuy(tile: HTMLElement, cost: number): void {
        const to = tile.getBoundingClientRect();
        if (to.width <= 0) return;
        const from = this.supplyEl.querySelector('.supply-ico') ?? this.supplyEl;
        this.supplySpendFx = true;
        window.setTimeout(() => (this.supplySpendFx = false), 400);
        const n = Math.max(3, Math.min(14, Math.round(cost / 20)));
        uiFx.coinFlight(uiFx.centerOf(from), uiFx.centerOf(to), n, {
            size: 7,
            duration: 0.5,
            onDone: () => {
                const r = tile.getBoundingClientRect();
                if (r.width <= 0) return;
                uiFx.replayClass(tile, 'fx-stamp');
                uiFx.sparks(uiFx.centerOf(r), 18, [255, 205, 110], 200);
            },
        });
    }

    /** No-op — kept so the match tick can call it unconditionally. */
    layout(): void {}

    /**
     * Lesson overlays mount themselves (they outlive individual HUD panels and
     * must not ride `mountedRoots`' teardown), so cinema / intro chrome hiding
     * has to reach them by selector instead.
     */
    private tutorialOverlays(): HTMLElement[] {
        return [
            ...this.overlayParent.querySelectorAll<HTMLElement>(
                '.mechili-tutorial, .mechili-tutorial-nudge',
            ),
        ];
    }

    private mount(el: HTMLElement): void {
        // the browser's own menu has no place over the HUD (text fields keep it: copy, paste)
        el.addEventListener('contextmenu', (e) => {
            if (!(e.target as HTMLElement).closest('input, textarea')) e.preventDefault();
        });
        // don't let HUD interactions fall through to camera/placement handlers
        for (const type of ['pointerdown', 'pointerup', 'pointermove', 'click', 'wheel']) {
            el.addEventListener(type, (e) => e.stopPropagation());
        }
        // match-ui-root uses pointer-events:none so an empty root never blocks the menu
        el.style.pointerEvents = 'auto';
        this.mountedRoots.push(el);
        if (
            this.uiHidden &&
            !el.classList.contains('mechili-gameover') &&
            !el.classList.contains('mechili-battlefield-bar')
        ) {
            el.classList.add('mechili-cinema-hide');
        }
        if (this.introChromeHidden) el.classList.add('mechili-intro-hide');
        this.overlayParent.appendChild(el);
    }

    /** remove from DOM and drop from mountedRoots (idempotent) */
    private unmount(el: HTMLElement): void {
        const idx = this.mountedRoots.indexOf(el);
        if (idx >= 0) this.mountedRoots.splice(idx, 1);
        el.remove();
    }

    get isUiHidden(): boolean {
        return this.uiHidden;
    }


    /**
     * True when client coords sit in the left inventory strip's layout box.
     * Prefer this over elementFromPoint while a tactic is armed — pick-up
     * removes that strip entry, so the board canvas shows through the hole.
     */
    clientOverPlayerInventory(clientX: number, clientY: number): boolean {
        if (this.inventoryEl.style.display === 'none') return false;
        const r = this.inventoryEl.getBoundingClientRect();
        return clientX >= r.left && clientX <= r.right && clientY >= r.top && clientY <= r.bottom;
    }

    /**
     * Soft-hide match chrome for the menu→match cinematic (opacity fade).
     * Unlike {@link setUiHidden}, this does not show the cinema keyboard hint.
     */
    /** the chat alone over the intro cover (multiplayer loading screen) — the fly-in's end shows the rest */
    setChatIntroVisible(visible: boolean): void {
        for (const el of [this.chatBarWidget?.el, this.chatFloat.el]) {
            if (!el) continue;
            el.classList.toggle('mechili-intro-hide', !visible && this.introChromeHidden);
        }
    }

    setMatchChromeVisible(visible: boolean): void {
        this.introChromeHidden = !visible;
        for (const el of [...this.mountedRoots, ...this.tutorialOverlays()]) {
            el.style.transition = 'opacity 0.35s ease';
            el.classList.toggle('mechili-intro-hide', !visible);
        }
        if (this.cardOverlay) {
            if (!this.cardIntroFading) {
                this.cardOverlay.style.transition = 'opacity 0.35s ease';
                this.cardOverlay.classList.toggle('mechili-intro-hide', !visible);
            }
        }
        if (this.itemGhost) this.itemGhost.classList.toggle('mechili-intro-hide', !visible);
    }

    /**
     * Hide every HUD chrome element (shop, topbar, panels, overlays) for
     * clean screenshots / atmosphere viewing. Leaves a tiny keyboard hint
     * unless `hint: false` (match-end cinema under the fullscreen dialog).
     * Game-over panels stay visible so the end roster can sit on cinema.
     */
    setUiHidden(hidden: boolean, opts?: { hint?: boolean }): void {
        const showHint = hidden && opts?.hint !== false;
        if (this.uiHidden !== hidden) {
            this.uiHidden = hidden;
            for (const el of [...this.mountedRoots, ...this.tutorialOverlays()]) {
                if (el.classList.contains('mechili-gameover')) continue;
                el.classList.toggle('mechili-cinema-hide', hidden);
            }
            if (this.itemGhost) this.itemGhost.classList.toggle('mechili-cinema-hide', hidden);
        }
        if (hidden && showHint) {
            this.ensureCinemaHint().style.display = '';
        } else if (this.cinemaHint && this.recordingHintInterval === null) {
            if (this.cinemaHintTimer !== null) {
                window.clearTimeout(this.cinemaHintTimer);
                this.cinemaHintTimer = null;
            }
            this.cinemaHint.classList.remove('is-visible');
            this.cinemaHint.style.display = 'none';
        }
    }

    /** The little mono chip in the bottom-left corner, created on first use. */
    private ensureCinemaHint(): HTMLDivElement {
        if (!this.cinemaHint) {
            const hint = document.createElement('div');
            hint.className = 'mechili-cinema-hint';
            this.overlayParent.appendChild(hint);
            this.cinemaHint = hint;
        }
        return this.cinemaHint;
    }

    /**
     * Briefly show the cinema footer (e.g. `Shift+C — 1/11 Spring morning`),
     * then fade it back out. Called on cinema enter and on each season change,
     * so the scene label doesn't linger over the clean view.
     *
     * Also used by the render-tier hotkeys (Shift+O/B/G) with the HUD up, so it
     * creates the chip on demand and unhides it: it used to exist only after a
     * trip through cinema mode, and `setUiHidden(false)` leaves it display:none,
     * which silently swallowed those messages.
     */
    flashCinemaHint(text: string, durationMs = 2600): void {
        // Live recording timer owns the chip — don't steal / auto-hide it.
        if (this.recordingHintInterval !== null) return;
        const hint = this.ensureCinemaHint();
        hint.style.display = '';
        hint.textContent = text;
        hint.classList.add('is-visible');
        if (this.cinemaHintTimer !== null) window.clearTimeout(this.cinemaHintTimer);
        this.cinemaHintTimer = window.setTimeout(() => {
            this.cinemaHint?.classList.remove('is-visible');
            this.cinemaHintTimer = null;
        }, durationMs);
    }

    /** Sticky chip: "recording started", then a live `m:ss` timer until {@link endRecordingHint}. */
    beginRecordingHint(): void {
        this.clearRecordingHintInterval();
        if (this.cinemaHintTimer !== null) {
            window.clearTimeout(this.cinemaHintTimer);
            this.cinemaHintTimer = null;
        }
        this.recordingHintHoldUntil = 0;
        this.recordingHintHoldText = '';
        this.recordingHintStartedAt = performance.now();
        const hint = this.ensureCinemaHint();
        hint.style.display = '';
        hint.classList.add('is-visible');
        hint.textContent = 'recording started';
        this.recordingHintInterval = window.setInterval(() => this.tickRecordingHint(), 250);
    }

    /**
     * Brief message on the live timer chip (e.g. Shift+E mid-take "recording saved")
     * without stopping the take or clearing the timer.
     */
    pulseRecordingHint(text: string, durationMs = 1800): void {
        if (this.recordingHintInterval === null) {
            this.flashCinemaHint(text, durationMs);
            return;
        }
        this.recordingHintHoldText = text;
        this.recordingHintHoldUntil = performance.now() + durationMs;
        const hint = this.cinemaHint;
        if (hint) hint.textContent = text;
    }

    /** Stop the live timer and optionally flash "recording saved". */
    endRecordingHint(saved: boolean): void {
        this.clearRecordingHintInterval();
        this.recordingHintHoldUntil = 0;
        this.recordingHintHoldText = '';
        if (saved) this.flashCinemaHint('recording saved', 2800);
        else if (this.cinemaHint) {
            this.cinemaHint.classList.remove('is-visible');
        }
    }

    private tickRecordingHint(): void {
        const hint = this.cinemaHint;
        if (!hint) return;
        const now = performance.now();
        if (now < this.recordingHintHoldUntil) {
            hint.textContent = this.recordingHintHoldText;
            return;
        }
        const elapsedMs = now - this.recordingHintStartedAt;
        const sec = Math.floor(elapsedMs / 1000);
        const t = `${Math.floor(sec / 60)}:${String(sec % 60).padStart(2, '0')}`;
        // Keep the start label briefly, then just the timer.
        hint.textContent = elapsedMs < 1400 ? `recording started  ${t}` : t;
    }

    private clearRecordingHintInterval(): void {
        if (this.recordingHintInterval !== null) {
            window.clearInterval(this.recordingHintInterval);
            this.recordingHintInterval = null;
        }
    }

    /** removes every HUD element from the page */
    destroy(): void {
        window.removeEventListener('resize', this.onShopResize);
        this.unregisterHoverClear?.();
        this.unregisterHoverClear = null;
        this.detachChat?.();
        this.detachChat = null;
        this.clearTutorialHighlight();
        this.hideMatchOverlays();
        this.clearInvDragListeners();
        this.invDrag = null;
        this.clearUnequipDragListeners();
        this.unequipDrag = null;
        this.itemGhost?.remove();
        this.itemGhost = null;
        this.clearRecordingHintInterval();
        if (this.cinemaHintTimer !== null) {
            window.clearTimeout(this.cinemaHintTimer);
            this.cinemaHintTimer = null;
        }
        this.cinemaHint?.remove();
        this.cinemaHint = null;
        this.forgeSlotPreviewEl?.remove();
        this.forgeSlotPreviewEl = null;
        this.forgeSlotPreviewAnchor = null;
        this.cardSpellTips.destroy();
        this.clearVictorCelebrate();
        for (const el of this.mountedRoots) {
            el.remove();
        }
        this.mountedRoots.length = 0;
        window.removeEventListener('pointermove', this.onItemGhostMove, true);
        // HUD stylesheet stays permanent (see ensureHudStyleSheet)
    }
}

/** what a scripted lesson step frames on screen (see Hud.setTutorialHighlightSpec) */
export type TutorialHighlightSpec =
    | { kind: 'end' }
    | { kind: 'shop'; typeId: string }
    | { kind: 'panel'; selector: string }
    | { kind: 'spell'; tacticId: string }
    | { kind: 'bag'; itemId: string | null };
