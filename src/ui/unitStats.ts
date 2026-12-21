/**
 * A unit type's base stats as label/value rows (before any talent applies) — read straight
 * from its unit JSON. Shared by the loadout screen and the shop's / unlock picker's hover tip,
 * so both show the same thing.
 */
import type { UnitType } from '../game/units';
import { packHeadcount } from '../game/formationCount';
import { t } from '../i18n';

/**
 * The details' "Takes" line: its weaknesses and resistances against the elements
 * (UnitType.elementTaken), e.g. "Fire 1.5x, Hex 0.5x" — and how hard it burns (UnitType.burn)
 * where that is far from 1 and it can burn at all (flyers don't). '' when it has none.
 */
export function elementTakenLabel(type: UnitType, level = 1): string {
    const r = (v: number) => Math.round(v * 100) / 100;
    const el = { ...type.elementTaken };
    // a gate grown to stone no longer burns like its wooden doors (as the sim has it)
    const stone = type.wall?.stoneGate;
    if (stone && level >= stone.level) delete el.fire;
    const parts: string[] = [];
    const names: [keyof NonNullable<UnitType['elementTaken']>, string, string][] = [
        ['fire', 'hud:elFire', 'Fire'],
        ['acid', 'hud:elAcid', 'Acid'],
        ['frost', 'hud:elFrost', 'Ice'],
        ['hex', 'hud:elHex', 'Hex'],
    ];
    for (const [k, key, def] of names) {
        const v = el[k];
        if (v !== undefined && v !== 1) parts.push(`${t(key, { defaultValue: def })} ${r(v)}x`);
    }
    const burn = type.burn?.takenMult;
    if (!type.flying && burn !== undefined && burn > 0 && Math.abs(burn - 1) >= 0.25) {
        parts.push(t('hud:elBurns', { mult: r(burn), defaultValue: 'burns {{mult}}x' }));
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
    rows.push({ label: '', value: strengths ? `${targetsLabel(type)}, ${strengths}` : targetsLabel(type) });
    const takes = elementTakenLabel(type);
    if (takes) rows.push({ label: t('hud:takes', { defaultValue: 'Takes' }), value: takes });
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
