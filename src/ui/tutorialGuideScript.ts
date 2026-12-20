import { t } from '../i18n';
import { TutorialPanel } from './tutorialPanel';
import type { TutorialHighlightSpec } from './hud';

/**
 * One step of a scripted lesson (see tutorialScripts.ts): what the panel says, what it
 * frames, and when it is done. A step without `done` waits for Next.
 */
export interface ScriptStep<B> {
    id: string;
    /** i18n key of the title; the body is `${key}Body`, the title `${key}Title` */
    key: string;
    /** the panel's values ({{n}}, {{need}} …), read from the board */
    vars?: (board: B) => Record<string, string | number>;
    highlight?: TutorialHighlightSpec | ((board: B) => TutorialHighlightSpec | null);
    /** advances on its own once true; omitted = a read step with Next */
    done?: (board: B) => boolean;
}

/**
 * Soft-hint overlay for the scripted lessons: walks one round's step list, advancing a
 * step when its `done` holds (or on Next for a read step). The last step of a round is
 * its "End Deployment" step.
 */
export class TutorialGuideScript<B> extends TutorialPanel {
    private steps: readonly ScriptStep<B>[] = [];
    private index = 0;
    private finished = false;
    private last: B | null = null;

    constructor(
        parent: HTMLElement,
        private readonly onHighlight: (spec: TutorialHighlightSpec | null) => void,
    ) {
        super(parent);
    }

    get currentStep(): string {
        return this.finished ? 'done' : (this.steps[this.index]?.id ?? 'done');
    }

    /** on the round's last step (End Deployment may be pressed) */
    get atLastStep(): boolean {
        return !this.finished && this.index >= this.steps.length - 1;
    }

    protected get isDone(): boolean {
        return this.finished;
    }

    startRound(steps: readonly ScriptStep<B>[], board: B): void {
        if (this.destroyed) return;
        this.steps = steps;
        this.index = 0;
        this.finished = false;
        this.sync(board);
    }

    sync(board: B): void {
        if (this.destroyed || this.finished) return;
        this.last = board;
        // a step already satisfied (e.g. bought before its turn) is passed straight away
        while (this.index < this.steps.length - 1) {
            const done = this.steps[this.index]!.done;
            if (!done || !done(board)) break;
            this.index++;
        }
        this.paint();
    }

    onPlayerEndedDeployment(): void {
        if (this.destroyed) return;
        this.finished = true;
        this.onHighlight(null);
        this.setPanelVisible(false);
    }

    protected override onDestroy(): void {
        this.onHighlight(null);
    }

    protected override onNext(): void {
        const step = this.steps[this.index];
        if (!step || step.done || this.index >= this.steps.length - 1) return;
        this.index++;
        if (this.last) this.sync(this.last);
        else this.paint();
    }

    private paint(): void {
        const step = this.steps[this.index];
        if (!step || this.finished) {
            this.setPanelVisible(false);
            this.onHighlight(null);
            return;
        }
        const vars = step.vars && this.last ? step.vars(this.last) : {};
        this.titleEl.textContent = t(`tutorial:${step.key}Title`, vars);
        this.bodyEl.textContent = t(`tutorial:${step.key}Body`, vars);
        this.setNextVisible(!step.done && this.index < this.steps.length - 1);
        const hl = typeof step.highlight === 'function' ? (this.last ? step.highlight(this.last) : null) : (step.highlight ?? null);
        this.onHighlight(hl);
        this.setPanelVisible(true);
    }
}
