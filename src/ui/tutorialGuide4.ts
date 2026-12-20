import { t } from '../i18n';
import { TutorialPanel } from './tutorialPanel';
import { TUTORIAL_4_ARCHERS, TUTORIAL_4_DRAGON_RUNES, TUTORIAL_4_RUNE_LESSON } from '../game/tutorial';

export type Tutorial4Highlight =
    | 'runes'
    | 'rune-fire'
    | 'rune-earth'
    | 'rune-water'
    | 'rune-wind'
    | 'stronghold'
    | 'tech-barrel'
    | 'end-deploy'
    /** the rune works' next slot to buy */
    | 'runeslot-buy'
    /** the rune works' second slot (click to change its element) */
    | 'runeslot-1'
    /** a Fire rune in the bag */
    | 'bag-fire'
    | null;

export type Tutorial4Step =
    | 'r1Intro'
    | 'r1Assign0'
    | 'r1Assign1'
    | 'r1Assign2'
    | 'r1Assign3'
    | 'r1End'
    | 'r2Intro'
    | 'r2Dragons'
    | 'r2End'
    | 'r3Intro'
    | 'r3SelectKeep'
    | 'r3BuySlot'
    | 'r3SetFire'
    | 'r3End'
    | 'r4Intro'
    | 'r4Fuse'
    | 'r4Apply'
    | 'r4End'
    | 'r5Intro'
    | 'r5SelectArcher'
    | 'r5BuyLongbow'
    | 'r5End'
    | 'done';

export interface Tutorial4BoardState {
    round: number;
    /** whether each guided-rune step's pack already holds that rune */
    runeAssigned: boolean[];
    /** dragons that carry a rune (round 2) */
    dragonsRuned: number;
    keepSelected: boolean;
    /** rune works slots owned / how many of them make Fire */
    runeSlots: number;
    fireSlots: number;
    /** the fused Fire II is in the bag or on the ogre */
    fused: boolean;
    /** the ogre carries Fire II */
    fusedApplied: boolean;
    archerSelected: boolean;
    longbowOwned: boolean;
}

const READ_STEPS: readonly Tutorial4Step[] = ['r1Intro', 'r2Intro', 'r3Intro', 'r4Intro', 'r5Intro'];

const RUNE_HIGHLIGHT: Record<string, Tutorial4Highlight> = {
    fire: 'rune-fire',
    earth: 'rune-earth',
    wind: 'rune-wind',
    water: 'rune-water',
};

/**
 * Soft-hint overlay for Tutorial 4 (Units): runes on packs, runes on breathing
 * shooters (four dragons), the Stronghold's rune works, fusing in the bag, a talent.
 */
export class TutorialGuide4 extends TutorialPanel {
    private step: Tutorial4Step = 'r1Intro';
    private lastState: Tutorial4BoardState | null = null;

    constructor(
        parent: HTMLElement,
        private readonly onHighlight: (target: Tutorial4Highlight) => void,
    ) {
        super(parent);
    }

    get currentStep(): Tutorial4Step {
        return this.step;
    }

    protected get isDone(): boolean {
        return this.step === 'done';
    }

    start(): void {
        if (this.destroyed) return;
        this.step = 'r1Intro';
        this.paint();
    }

    startRound(round: number): void {
        if (this.destroyed) return;
        if (round < 2 || round > 5) return;
        this.step = `r${round}Intro` as Tutorial4Step;
        this.paint();
    }

    syncFromBoard(state: Tutorial4BoardState): void {
        if (this.destroyed || this.step === 'done') return;
        this.lastState = state;
        const s = this.step;
        if (state.round === 1) {
            const m = /^r1Assign(\d)$/.exec(s);
            if (m) {
                let i = Number(m[1]);
                while (i < TUTORIAL_4_RUNE_LESSON.length && state.runeAssigned[i]) i++;
                this.step = i < TUTORIAL_4_RUNE_LESSON.length ? (`r1Assign${i}` as Tutorial4Step) : 'r1End';
            }
        } else if (state.round === 2) {
            if (s === 'r2Dragons' && state.dragonsRuned >= TUTORIAL_4_DRAGON_RUNES.length) this.step = 'r2End';
        } else if (state.round === 3) {
            if (s === 'r3SelectKeep' && state.keepSelected) this.step = 'r3BuySlot';
            if (this.step === 'r3BuySlot' && state.runeSlots >= 2) this.step = 'r3SetFire';
            if (this.step === 'r3SetFire' && state.fireSlots >= 2) this.step = 'r3End';
        } else if (state.round === 4) {
            if (s === 'r4Fuse' && state.fused) this.step = 'r4Apply';
            if (this.step === 'r4Apply' && state.fusedApplied) this.step = 'r4End';
        } else if (state.round === 5) {
            if (s === 'r5SelectArcher' && state.archerSelected) this.step = 'r5BuyLongbow';
            if (this.step === 'r5BuyLongbow' && state.longbowOwned) this.step = 'r5End';
        }
        this.paint();
    }

    canEndDeploy(state: Tutorial4BoardState): boolean {
        if (this.destroyed || this.step === 'done') return true;
        return this.step === (`r${state.round}End` as Tutorial4Step);
    }

    onPlayerEndedDeployment(): void {
        if (this.destroyed) return;
        this.step = 'done';
        this.onHighlight(null);
        this.setPanelVisible(false);
    }

    protected override onDestroy(): void {
        this.onHighlight(null);
    }

    protected override onNext(): void {
        const next: Partial<Record<Tutorial4Step, Tutorial4Step>> = {
            r1Intro: 'r1Assign0',
            r2Intro: 'r2Dragons',
            r3Intro: 'r3SelectKeep',
            r4Intro: 'r4Fuse',
            r5Intro: 'r5SelectArcher',
        };
        const to = next[this.step];
        if (!to) return;
        this.step = to;
        // the board may already be past it
        if (this.lastState) this.syncFromBoard(this.lastState);
        else this.paint();
    }

    private paint(): void {
        this.setNextVisible((READ_STEPS as readonly string[]).includes(this.step));
        const say = (key: string, vars?: Record<string, unknown>) => {
            this.titleEl.textContent = t(`tutorial:tut4${key}Title`);
            this.bodyEl.textContent = t(`tutorial:tut4${key}Body`, vars);
        };
        let highlight: Tutorial4Highlight = null;
        const st = this.lastState;
        switch (this.step) {
            case 'r1Intro':
                say('R1Intro');
                break;
            case 'r1Assign0':
            case 'r1Assign1':
            case 'r1Assign2':
            case 'r1Assign3': {
                const runeId = TUTORIAL_4_RUNE_LESSON[Number(this.step.slice(-1))]!.runeId;
                say(`R1Assign${runeId}`);
                highlight = RUNE_HIGHLIGHT[runeId] ?? 'runes';
                break;
            }
            case 'r1End':
                say('R1End');
                highlight = 'end-deploy';
                break;
            case 'r2Intro':
                say('R2Intro');
                break;
            case 'r2Dragons':
                say('R2Dragons', { n: st?.dragonsRuned ?? 0, need: TUTORIAL_4_DRAGON_RUNES.length });
                highlight = 'runes';
                break;
            case 'r2End':
                say('R2End');
                highlight = 'end-deploy';
                break;
            case 'r3Intro':
                say('R3Intro');
                break;
            case 'r3SelectKeep':
                say('R3Select');
                highlight = 'stronghold';
                break;
            case 'r3BuySlot':
                say('R3BuySlot');
                highlight = 'runeslot-buy';
                break;
            case 'r3SetFire':
                say('R3SetFire', { n: st?.fireSlots ?? 0, need: 2 });
                highlight = 'runeslot-1';
                break;
            case 'r3End':
                say('R3End');
                highlight = 'end-deploy';
                break;
            case 'r4Intro':
                say('R4Intro');
                break;
            case 'r4Fuse':
                say('R4Fuse');
                highlight = 'bag-fire';
                break;
            case 'r4Apply':
                say('R4Apply');
                break;
            case 'r4End':
                say('R4End');
                highlight = 'end-deploy';
                break;
            case 'r5Intro':
                say('R5Intro', { packs: TUTORIAL_4_ARCHERS });
                break;
            case 'r5SelectArcher':
                say('R5Select');
                break;
            case 'r5BuyLongbow':
                say('R5Longbow');
                highlight = 'tech-barrel';
                break;
            case 'r5End':
                say('R5End');
                highlight = 'end-deploy';
                break;
            case 'done':
                this.setPanelVisible(false);
                this.onHighlight(null);
                return;
        }
        this.onHighlight(highlight);
        this.setPanelVisible(true);
    }
}
