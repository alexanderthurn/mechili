/**
 * Watch-mode-only controls: whose eyes to watch through, jump to a round,
 * skip a deployment, try the round yourself. The speed
 * is the match's own speed button (shown for the whole replay, see Hud), not
 * a control of its own here.
 * A small, self-contained DOM overlay, not folded into the large Hud class —
 * it survives across the Game reconstructions a round-jump causes (main.ts's
 * rebuildReplayAt), so it can't be owned by the Game instance itself.
 */
import { prefs, updatePrefs } from '../game/prefs';
import { t } from '../i18n';
import { escapeHtml } from './escapeHtml';

export interface ReplayControlsCallbacks {
    /** the match's seats to watch through (their shop, their money) */
    seats: { seat: number; label: string }[];
    /** the one watched now */
    seat: number;
    onJump(round: number): void;
    onSeat(seat: number): void;
    onSkipDeployment(): void;
    /** the battle on: back to its round's deployment */
    onBackToDeployment(): void;
    /** play this round's deployment yourself, as the watched seat */
    onTryRound(): void;
    /** a quick film of this round's battle (replayFilm.ts), played on the spot: the real film (wide or a Short) is taken from there */
    onPreview(): void;
    /** films fly the camera move kept from watching this round's battle (on) or not */
    onCameraPath(use: boolean): void;
    /** save the board as it stands as a scenario; resolves to a short status line */
    onSaveScenario(): Promise<string>;
}

export class ReplayControls {
    private readonly root: HTMLDivElement;
    private readonly roundSelect: HTMLSelectElement;
    private readonly camera: HTMLSelectElement;
    /** the camera move kept for this round, if any */
    private path: { seconds: number; use: boolean } | null = null;

    constructor(wrapper: HTMLElement, maxRound: number, cb: ReplayControlsCallbacks) {
        this.root = document.createElement('div');
        this.root.className = 'mechili-replay-controls';
        const roundOptions = Array.from({ length: maxRound }, (_, i) => i + 1)
            .map((r) =>
                `<option value="${r}">${t('hud:replayRoundOpt', { n: r, defaultValue: `Round ${r}` })}</option>`,
            )
            .join('');
        const seatOptions = cb.seats
            .map((s) => `<option value="${s.seat}"${s.seat === cb.seat ? ' selected' : ''}>${escapeHtml(s.label)}</option>`)
            .join('');
        this.root.innerHTML =
            // in the battle the panel is just this: back to the round's deployment
            `<button type="button" class="rc-redeploy" title="Back to this round's deployment (the battle starts over from there)">⟲ Deployment</button>` +
            `<div class="rc-row">` +
            `<label>${t('hud:replaySeat', { defaultValue: 'Player' })} <select class="rc-seat">${seatOptions}</select></label>` +
            `</div>` +
            `<div class="rc-row">` +
            `<label>${t('hud:replayRound', { defaultValue: 'Round' })} <select class="rc-round">${roundOptions}</select></label>` +
            `<button type="button" class="rc-skip-deploy">${t('hud:replaySkipDeploy', { defaultValue: 'Skip Deployment' })}</button>` +
            `<button type="button" class="rc-try">${t('hud:replayTryRound', { defaultValue: 'Try this round' })}</button>` +
            `</div>` +
            // filming this round: which camera the film has, and its preview
            `<div class="rc-row rc-film">` +
            `<label title="The film's camera. As left: where you put it. Auto: it follows the fighting by itself (wide, mid and close shots). My move: how you moved it watching this battle, smoothed — watch it again to record a new one.">🎥 <select class="rc-camera"></select></label>` +
            `<button type="button" class="rc-preview" title="A quick film of this round's battle to look at — from there, the real one in 4K (wide or a Short)">🎬 Preview</button>` +
            `</div>` +
            // hidden for now: saving a replay's board as a scenario
            `<div class="rc-row" hidden>` +
            `<button type="button" class="rc-save-scenario">${t('hud:replaySaveScenario', { defaultValue: 'Save as scenario' })}</button>` +
            `<span class="rc-save-status"></span>` +
            `</div>`;

        this.roundSelect = this.root.querySelector<HTMLSelectElement>('.rc-round')!;

        // selecting a round jumps immediately — no separate confirm button
        this.roundSelect.addEventListener('change', () => {
            const round = Number(this.roundSelect.value);
            if (Number.isFinite(round) && round >= 1) cb.onJump(round);
        });
        this.root.querySelector('.rc-skip-deploy')!.addEventListener('click', () => cb.onSkipDeployment());
        this.root.querySelector('.rc-redeploy')!.addEventListener('click', () => cb.onBackToDeployment());
        this.root.querySelector('.rc-try')!.addEventListener('click', () => cb.onTryRound());
        this.root.querySelector('.rc-preview')!.addEventListener('click', () => cb.onPreview());
        // one choice: as left / auto / my move (only when one is kept for this round)
        this.camera = this.root.querySelector<HTMLSelectElement>('.rc-camera')!;
        this.camera.addEventListener('change', () => {
            const v = this.camera.value;
            if (this.path) this.path.use = v === 'mine';
            cb.onCameraPath(v === 'mine');
            if (v !== 'mine') updatePrefs({ autoBattleCamera: v === 'auto' });
        });
        this.fillCamera();
        const seatSelect = this.root.querySelector<HTMLSelectElement>('.rc-seat')!;
        seatSelect.addEventListener('change', () => cb.onSeat(Number(seatSelect.value)));
        // a replay without a roster (very old) has no one else to watch
        if (cb.seats.length < 2) (seatSelect.closest('.rc-row') as HTMLElement).hidden = true;
        const saveButton = this.root.querySelector<HTMLButtonElement>('.rc-save-scenario')!;
        const saveStatus = this.root.querySelector<HTMLSpanElement>('.rc-save-status')!;
        saveButton.addEventListener('click', () => {
            saveButton.disabled = true;
            void cb
                .onSaveScenario()
                .then((status) => (saveStatus.textContent = status))
                .catch((e: unknown) => (saveStatus.textContent = e instanceof Error ? e.message : String(e)))
                .finally(() => (saveButton.disabled = false));
        });

        wrapper.appendChild(this.root);
    }

    /** a battle is on or cinema mode (Shift+C): the panel steps aside (the speed button stays) */
    setHidden(on: boolean): void {
        this.root.classList.toggle('is-hidden', on);
    }

    /** the battle is on: only the way back to its deployment stays */
    setInBattle(on: boolean): void {
        this.root.classList.toggle('is-battle', on);
    }

    /** a round is being tried: no replay controls until it is back to watching */
    setPracticing(on: boolean): void {
        this.root.classList.toggle('is-practicing', on);
    }

    /** a line above the controls (the replay was recorded with another build) */
    setWarning(text: string): void {
        let el = this.root.querySelector<HTMLDivElement>('.rc-warning');
        if (!el) {
            el = document.createElement('div');
            el.className = 'rc-warning';
            this.root.prepend(el);
        }
        el.textContent = text;
    }

    /** re-synced after a jump and at every round's start, so the dropdown shows where you are */
    setCurrentRound(round: number): void {
        this.roundSelect.value = String(round);
    }

    /** the camera move kept for this round (its length, and whether films fly it), or none: the button hides */
    setCameraPath(path: { seconds: number; use: boolean } | null): void {
        this.path = path ? { ...path } : null;
        this.fillCamera();
    }

    private fillCamera(): void {
        const options: [string, string][] = [
            ['still', 'As left'],
            ['auto', 'Auto'],
        ];
        if (this.path) options.push(['mine', `My move (${Math.round(this.path.seconds)} s)`]);
        this.camera.innerHTML = options.map(([v, label]) => `<option value="${v}">${label}</option>`).join('');
        this.camera.value = this.path?.use ? 'mine' : prefs().autoBattleCamera ? 'auto' : 'still';
    }

    remove(): void {
        this.root.remove();
    }
}
