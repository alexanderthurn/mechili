/**
 * A unit type's base stats as label/value rows (before any talent applies) — read straight
 * from its unit JSON. Shared by the loadout screen and the shop's / unlock picker's hover tip,
 * so both show the same thing.
 */
import { breathElement, type UnitType } from '../game/units';
import { packHeadcount } from '../game/formationCount';
import { t } from '../i18n';
import { escapeHtml } from './escapeHtml';

/** a factor in the traits line: worse for it (> 1) a strong red, better (< 1) dark green */
const TRAIT_WEAK = '#c62828';
const TRAIT_STRONG = '#2e7d32';
/** each element's rune colour: its rune's attack and the immunity it gives (dark enough for the parchment) */
const ELEMENT_COLOR = { fire: '#bf360c', frost: '#0d47a1', acid: '#2e5e0a', hex: '#006064' } as const;

function traitMult(text: string, mult: number): string {
    const color = mult > 1 ? TRAIT_WEAK : mult < 1 ? TRAIT_STRONG : '';
    return color ? `<span style="color:${color}">${escapeHtml(text)}</span>` : escapeHtml(text);
}

/** the four elements' names in the traits line */
const ELEMENT_NAMES = {
    fire: ['hud:elFire', 'Fire'],
    acid: ['hud:elAcid', 'Acid'],
    frost: ['hud:elFrost', 'Ice'],
    hex: ['hud:elHex', 'Hex'],
} as const;
type Element = keyof typeof ELEMENT_NAMES;
const elName = (el: Element) => t(ELEMENT_NAMES[el][0], { defaultValue: ELEMENT_NAMES[el][1] });

/** the elemental rune that wards from each element (sim: runeWard) */
const WARD_RUNE: Record<Element, string> = { fire: 'fire', acid: 'earth', frost: 'water', hex: 'wind' };

function hasRune(items: readonly string[], rune: string): boolean {
    return items.some((id) => id === rune || id.startsWith(rune + ':'));
}

/**
 * The details' closing words (HTML), kept short: a line for what it attacks (its wall bonus, its
 * rune's element), a second for what it takes and what its runes make it immune to —
 * "Attacks ground only, 5x vs walls, fire attack." / "Takes Fire 3.2x. Immune to Ice." Factors
 * coloured (traitMult), the immunities green. `items`: its runes ([]: none, the shop's tips).
 */
export function traitsHtml(hits: string, strengths: string | undefined, type: UnitType, level = 1, items: readonly string[] = []): string {
    let s = escapeHtml(strengths ? `${hits}, ${strengths}` : hits);
    s += '.';
    // its rune's element: a line of its own
    // its rune's element: a line of its own — "Deals Ice damage", the element in its rune's colour
    const atk = runeAttack(type, items);
    if (atk) {
        const EL = '\u0000';
        const text = escapeHtml(t('hud:dealsElement', { el: EL, defaultValue: 'Deals {{el}} damage' }));
        s += `<br>${text.replace(EL, `<span style="color:${ELEMENT_COLOR[atk]}">${escapeHtml(elName(atk))}</span>`)}.`;
    }
    // the second line: what it takes, and what its runes make it immune to
    const second: string[] = [];
    const takes = elementTakenLabel(type, level, items);
    if (takes) second.push(`${escapeHtml(t('hud:takes', { defaultValue: 'Takes' }))} ${takes}.`);
    const immune = (Object.keys(WARD_RUNE) as Element[]).filter((el) => hasRune(items, WARD_RUNE[el]));
    if (immune.length > 0) {
        // only the elements coloured (their rune's colour), the words round them as the rest
        const list = immune.map((el) => `<span style="color:${ELEMENT_COLOR[el]}">${escapeHtml(elName(el))}</span>`).join(', ');
        const LIST = '\u0000';
        const text = escapeHtml(t('hud:immuneTo', { list: LIST, defaultValue: 'Immune to {{list}}' }));
        second.push(`${text.replace(LIST, list)}.`);
    }
    return second.length > 0 ? `${s}<br>${second.join(' ')}` : s;
}

/** its rune's element on its attacks (a unit with UnitType.breath: dragon, bull, catapult, archer, ballista): null = none */
function runeAttack(type: UnitType, items: readonly string[]): Element | null {
    if (!type.breath) return null;
    const el = breathElement(type, items);
    return !el || el === 'heat' ? null : el;
}

/**
 * What it takes (HTML, for traitsHtml): its weaknesses and resistances against the elements
 * (UnitType.elementTaken), each factor coloured. Fire is one factor: how hard it burns
 * (UnitType.burn) where that is far from 1 and it can burn (flyers don't), else its hits' factor.
 * An element its runes make it immune to is left out (traitsHtml says so). '' when none.
 */
export function elementTakenLabel(type: UnitType, level = 1, items: readonly string[] = []): string {
    const r = (v: number) => Math.round(v * 100) / 100;
    const el: Partial<Record<Element, number>> = { ...type.elementTaken };
    // a gate grown to stone no longer burns like its wooden doors (as the sim has it)
    const stone = type.wall?.stoneGate;
    if (stone && level >= stone.level) delete el.fire;
    const burn = type.burn?.takenMult;
    if (!type.flying && burn !== undefined && burn > 0 && Math.abs(burn - 1) >= 0.25 && !(stone && level >= stone.level)) el.fire = burn;
    const parts: string[] = [];
    for (const k of Object.keys(ELEMENT_NAMES) as Element[]) {
        const v = el[k];
        if (v === undefined || v === 1 || hasRune(items, WARD_RUNE[k])) continue;
        parts.push(traitMult(`${elName(k)} ${r(v)}x`, v));
    }
    return parts.join(', ');
}

/** a hover tip's title with how many you get for the price: "24× Dwarf" */
export function packTitle(type: UnitType, name: string): string {
    return `${packHeadcount(type)}× ${name}`;
}

/** Trims the trailing `.0` that whole numbers pick up from toFixed. */
function num(n: number): string {
    return Number.isInteger(n) ? String(n) : n.toFixed(1);
}

function targetsLabel(type: UnitType): string {
    const { ground, air } = type.targets;
    if (ground && air) return t('hud:groundAir');
    if (air) return t('hud:airOnly');
    if (ground) return t('hud:groundOnly');
    return t('hud:none');
}

/**
 * Base combat stats, labelled and ordered like the unit details panel (HP, Damage, Reload,
 * Splash, Range, Speed, then what it hits). `cost`: lead with the supply cost (the shop tile
 * prints it already).
 */
export function unitStatRows(type: UnitType, opts: { cost?: boolean } = {}): { label: string; value: string }[] {
    const rows = [
        ...(opts.cost === false ? [] : [{ label: t('hud:supply'), value: String(type.cost) }]),
        { label: t('hud:hp'), value: num(type.hp) },
        { label: t('hud:damage'), value: num(type.damage) },
        { label: t('hud:reload'), value: `${Math.round(type.attackInterval * 10) / 10}s` },
        ...(type.splashRadius ? [{ label: t('hud:splash'), value: num(type.splashRadius) }] : []),
        { label: t('hud:range'), value: type.minRange ? `${num(type.minRange)} - ${num(type.range)}` : num(type.range) },
        { label: t('hud:speed'), value: num(type.speed) },
    ];
    if (type.flying) rows.push({ label: t('hud:flying'), value: t('hud:yes') });
    // the details panel's closing line: what it hits, and its wall bonus
    const walls = type.buildingDamageMult ?? 1;
    const strengths = walls !== 1 ? t('hud:vsWalls', { mult: Math.round(walls * 10) / 10, defaultValue: '{{mult}}x vs walls' }) : '';
    // (a wide row is HTML: traitsHtml — cardSpellTip and the loadout panel print it as is)
    rows.push({ label: '', value: traitsHtml(targetsLabel(type), strengths || undefined, type) });
    return rows;
}

/** rows for a `data-tstats` attribute (see CardSpellTips): `label|value`, one per line */
export function encodeStatRows(rows: readonly { label: string; value: string }[]): string {
    return rows.map((r) => `${r.label}|${r.value}`).join('\n');
}

export function decodeStatRows(raw: string): { label: string; value: string }[] {
    if (!raw) return [];
    return raw.split('\n').map((line) => {
        const i = line.indexOf('|');
        return i < 0 ? { label: '', value: line } : { label: line.slice(0, i), value: line.slice(i + 1) };
    });
}
