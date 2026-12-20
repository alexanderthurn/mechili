import type { BattleMap, Cell } from './map';
import type { BattleTeam, Team } from './units';
import type { ScriptStep } from '../ui/tutorialGuideScript';

/**
 * The scripted lessons: each round a list of steps (tutorialGuideScript.ts), a shop roster,
 * a purse, and the enemy's army. Lessons 5 (Walls & Siege) and 6 (Tactics) are built this
 * way; 1–4 keep their hand-made guides.
 */

/** Walls & Siege */
export const TUTORIAL_WALLS_ID = 6;
/** Tactics: rock, paper, scissors */
export const TUTORIAL_TACTICS_ID = 7;

/** What a scripted step reads off the board. */
export interface ScriptBoard {
    round: number;
    /** own packs and pieces on the board by type id (walls, gates, towers included) */
    own: Record<string, number>;
    /** archers and ballistae posted on own walls and towers */
    posts: number;
    /** enemy walls/gates this seat has marked as a target */
    marks: number;
    /** the selected unit: its type, and whose */
    selectedType: string | null;
    selectedTeam: BattleTeam | null;
    /** the round's {@link ScriptRound.target} is selected / marked as a target */
    targetSelected: boolean;
    targetMarked: boolean;
}

/** a spot the lesson sets out for one of the player's packs or walls: a buy or move of that type snaps onto the nearest free one */
export interface ScriptPad {
    typeId: string;
    anchor: Cell;
    rotated?: boolean;
}

/** a type's footprint, unrotated */
export type ScriptFootprint = (typeId: string) => { cols: number; rows: number };

export type ScriptLessonStep = ScriptStep<ScriptBoard> & {
    /** unit / extra types the shop sells during this step (others are refused with a nudge) */
    buy?: readonly string[];
    /** the round's {@link ScriptRound.target} glows on the board during this step */
    showTarget?: boolean;
};

/** an enemy pack: a type, how many, and where in its zone */
export interface ScriptEnemyPack {
    typeId: string;
    count: number;
    /** 'center' near the front (default), or exact cells from {@link ScriptRound.enemyCells} */
    cells?: (map: BattleMap) => { cell: Cell; rotated?: boolean }[];
}

export interface ScriptRound {
    /** the shop's units this round */
    units: readonly string[];
    /** board extras the shop sells this round (walls, towers) */
    extras?: readonly string[];
    /** packs the player may buy this round */
    deployLimit: number;
    /** the player's purse is topped up to this */
    supply: number;
    enemy: readonly ScriptEnemyPack[];
    steps: readonly ScriptLessonStep[];
    /** where the player's packs and walls go (types without pads stand anywhere) */
    pads?: (map: BattleMap, fp: ScriptFootprint) => ScriptPad[];
    /** an enemy piece the lesson points at: its anchor (a wall to select and mark) */
    target?: (map: BattleMap) => Cell;
}

export interface ScriptLesson {
    id: number;
    rounds: readonly ScriptRound[];
}

const own = (b: ScriptBoard, typeId: string): number => b.own[typeId] ?? 0;
const endWith = (key: string): ScriptLessonStep => ({ id: 'end', key, highlight: { kind: 'end' } });

/** the row a pack of `rows` stands on at the front of `team`'s zone (`back` cells further in) */
export function frontRow(map: BattleMap, team: Team, rows: number, back = 0): number {
    const near = (team === 'enemy') === map.ownAtFar;
    return near
        ? map.size.rimCells + map.size.zoneRows - rows - 2 - back
        : map.rows - map.size.rimCells - map.size.zoneRows + 2 + back;
}

/** `n` walls joined into one line across the middle of `team`'s zone front, `back` rows in (joined walls share their end cell) */
export function wallRowCells(map: BattleMap, team: Team, n: number, back: number): { cell: Cell; rotated?: boolean }[] {
    const stride = WALL_COLS - 1;
    const row = frontRow(map, team, 1, back);
    const left = Math.floor((map.cols - (n * stride + 1)) / 2);
    return Array.from({ length: n }, (_, i) => ({ cell: { col: left + i * stride, row } }));
}

const WALL_COLS = 6;

/** `n` packs of footprint `fp` side by side, `gap` cells apart, centred on `centerCol` (default: the board's middle), `back` rows into `team`'s zone */
export function padRow(
    map: BattleMap,
    team: Team,
    typeId: string,
    fp: { cols: number; rows: number },
    n: number,
    gap: number,
    back: number,
    centerCol = map.cols / 2,
): ScriptPad[] {
    const row = frontRow(map, team, fp.rows, back);
    const left = Math.round(centerCol - (n * fp.cols + (n - 1) * gap) / 2);
    return Array.from({ length: n }, (_, i) => ({ typeId, anchor: { col: left + i * (fp.cols + gap), row } }));
}

/** Walls lesson R2: the enemy line, and the piece of it the ram and the Dwarves go for */
const enemyWalls = (map: BattleMap) => wallRowCells(map, 'enemy', 4, 0);
const breachWall = (map: BattleMap): Cell => enemyWalls(map)[1]!.cell;

// ------------------------------------------------------------------ lesson 6: tactics

const TACTICS: ScriptLesson = {
    id: TUTORIAL_TACTICS_ID,
    rounds: [
        {
            units: ['dwarf'],
            deployLimit: 2,
            supply: 200,
            enemy: [{ typeId: 'archer', count: 2 }],
            steps: [
                { id: 'intro', key: 'tutTactics1Intro' },
                {
                    id: 'look',
                    key: 'tutTactics1Look',
                    done: (b) => b.selectedTeam === 'enemy' && b.selectedType === 'archer',
                },
                {
                    id: 'buy',
                    key: 'tutTactics1Buy',
                    buy: ['dwarf'],
                    highlight: { kind: 'shop', typeId: 'dwarf' },
                    vars: (b) => ({ n: own(b, 'dwarf'), need: 2 }),
                    done: (b) => own(b, 'dwarf') >= 2,
                },
                endWith('tutTactics1End'),
            ],
        },
        {
            units: ['hammerer'],
            deployLimit: 3,
            supply: 300,
            // the swarm is the Dwarves: melee, so they have to come to the Hammerers
            // (goblins shoot — on the long approach they won against Hammerers)
            enemy: [{ typeId: 'dwarf', count: 3 }],
            steps: [
                { id: 'intro', key: 'tutTactics2Intro' },
                {
                    id: 'buy',
                    key: 'tutTactics2Buy',
                    buy: ['hammerer'],
                    highlight: { kind: 'shop', typeId: 'hammerer' },
                    vars: (b) => ({ n: own(b, 'hammerer'), need: 3 }),
                    done: (b) => own(b, 'hammerer') >= 3,
                },
                endWith('tutTactics2End'),
            ],
        },
        {
            units: ['archer'],
            deployLimit: 3,
            supply: 300,
            enemy: [{ typeId: 'hammerer', count: 3 }],
            steps: [
                { id: 'intro', key: 'tutTactics3Intro' },
                {
                    id: 'buy',
                    key: 'tutTactics3Buy',
                    buy: ['archer'],
                    highlight: { kind: 'shop', typeId: 'archer' },
                    vars: (b) => ({ n: own(b, 'archer'), need: 3 }),
                    done: (b) => own(b, 'archer') >= 3,
                },
                { id: 'circle', key: 'tutTactics3Circle' },
                endWith('tutTactics3End'),
            ],
        },
    ],
};

// ------------------------------------------------------------------ lesson 5: walls & siege

const WALLS: ScriptLesson = {
    id: TUTORIAL_WALLS_ID,
    rounds: [
        {
            units: ['archer'],
            extras: ['wall'],
            // three archer packs and two wall posts (a posted archer is one of the round's buys)
            deployLimit: 5,
            supply: 600,
            // slow melee giants: they have to find a way round the walls while the archers shoot
            // (not dwarves — a swarm beats archers, see the tactics lesson)
            enemy: [{ typeId: 'hammerer', count: 2 }],
            // the wall line in front, the archers behind it
            pads: (map, fp) => [
                ...wallRowCells(map, 'player', 4, 3).map((w) => ({ typeId: 'wall', anchor: w.cell })),
                ...padRow(map, 'player', 'archer', fp('archer'), 3, 4, 12),
            ],
            steps: [
                { id: 'intro', key: 'tutWalls1Intro' },
                {
                    id: 'archers',
                    key: 'tutWalls1Archers',
                    buy: ['archer'],
                    highlight: { kind: 'shop', typeId: 'archer' },
                    vars: (b) => ({ n: own(b, 'archer'), need: 3 }),
                    done: (b) => own(b, 'archer') >= 3,
                },
                {
                    id: 'walls',
                    key: 'tutWalls1Build',
                    buy: ['wall'],
                    highlight: { kind: 'shop', typeId: 'wall' },
                    vars: (b) => ({ n: own(b, 'wall') + own(b, 'gate'), need: 4 }),
                    done: (b) => own(b, 'wall') + own(b, 'gate') >= 4,
                },
                {
                    id: 'selectWall',
                    key: 'tutWalls1Select',
                    done: (b) => b.selectedTeam === 'player' && b.selectedType === 'wall',
                },
                {
                    id: 'gate',
                    key: 'tutWalls1Gate',
                    highlight: (b) =>
                        b.selectedTeam === 'player' && b.selectedType === 'wall' ? { kind: 'panel', selector: '[data-makegate]' } : null,
                    done: (b) => own(b, 'gate') >= 1,
                },
                {
                    id: 'selectWall2',
                    key: 'tutWalls1Select2',
                    done: (b) => b.selectedTeam === 'player' && b.selectedType === 'wall',
                },
                {
                    id: 'posts',
                    key: 'tutWalls1Posts',
                    highlight: (b) =>
                        b.selectedTeam === 'player' && b.selectedType === 'wall' ? { kind: 'panel', selector: '[data-wallpost]' } : null,
                    vars: (b) => ({ n: b.posts, need: 2 }),
                    done: (b) => b.posts >= 2,
                },
                endWith('tutWalls1End'),
            ],
        },
        {
            units: ['dwarf', 'ram'],
            deployLimit: 3,
            supply: 400,
            enemy: [
                { typeId: 'wall', count: 4, cells: enemyWalls },
                { typeId: 'archer', count: 2 },
            ],
            // the ram right at the front, straight before the wall to breach; a Dwarf pack on each side
            pads: (map, fp) => {
                const wall = breachWall(map);
                const center = wall.col + WALL_COLS / 2;
                const ram = fp('ram');
                const dwarf = fp('dwarf');
                return [
                    ...padRow(map, 'player', 'ram', ram, 1, 0, 0, center),
                    ...padRow(map, 'player', 'dwarf', dwarf, 2, ram.cols + 2, 0, center),
                ];
            },
            target: breachWall,
            steps: [
                { id: 'intro', key: 'tutWalls2Intro' },
                {
                    id: 'ram',
                    key: 'tutWalls2Ram',
                    buy: ['ram'],
                    highlight: { kind: 'shop', typeId: 'ram' },
                    done: (b) => own(b, 'ram') >= 1,
                },
                {
                    id: 'dwarves',
                    key: 'tutWalls2Dwarves',
                    buy: ['dwarf'],
                    highlight: { kind: 'shop', typeId: 'dwarf' },
                    vars: (b) => ({ n: own(b, 'dwarf'), need: 2 }),
                    done: (b) => own(b, 'dwarf') >= 2,
                },
                {
                    id: 'selectEnemyWall',
                    key: 'tutWalls2Select',
                    showTarget: true,
                    done: (b) => b.targetSelected,
                },
                {
                    id: 'mark',
                    key: 'tutWalls2Mark',
                    showTarget: true,
                    highlight: (b) => (b.targetSelected ? { kind: 'panel', selector: '[data-targetmark]' } : null),
                    done: (b) => b.targetMarked,
                },
                endWith('tutWalls2End'),
            ],
        },
    ],
};

export const SCRIPT_LESSONS: readonly ScriptLesson[] = [WALLS, TACTICS];

export function scriptLesson(id: number | null): ScriptLesson | null {
    return SCRIPT_LESSONS.find((l) => l.id === id) ?? null;
}

