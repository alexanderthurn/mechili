import type { UnitType } from './units';

/** members in a pack: the riders per row when the type lists them (`formationRows`), else cols × rows */
export function packHeadcount(type: Pick<UnitType, 'formation' | 'formationRows'>): number {
    const rows = type.formationRows;
    if (rows && rows.length > 0) return Math.max(1, rows.reduce((n, r) => n + r, 0));
    return Math.max(1, type.formation.cols * type.formation.rows);
}
