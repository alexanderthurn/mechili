import { glyphHtml, padFamily, refreshGlyphs, type PadButton, type PadFamily } from '../engine/gamepadGlyphs';
import { t } from '../i18n';

export type PadHintPhase = 'build' | 'battle' | 'none';

/**
 * The controller's prompt line along the bottom of the match: which button does what in this
 * phase. Shown only while the controller is in use (body.gp-mode, see inputCapabilities).
 */
export class GamepadHints {
    private readonly el: HTMLDivElement;
    private phase: PadHintPhase | null = null;
    private family: PadFamily | null = null;

    constructor(parent: HTMLElement) {
        this.el = document.createElement('div');
        this.el.className = 'mechili-gp-hints';
        parent.appendChild(this.el);
    }

    /** per frame: rebuilt only when the phase or the pad family changes */
    update(phase: PadHintPhase): void {
        const family = padFamily();
        if (phase === this.phase && family === this.family) return;
        this.phase = phase;
        this.family = family;
        const row = (b: PadButton | PadButton[], text: string) =>
            `<span class="gph">${(Array.isArray(b) ? b : [b]).map((x) => glyphHtml(x, family)).join('')}${text}</span>`;
        const common =
            row('dpad', t('hud:gpButtons', { defaultValue: 'Buttons' })) +
            row('l3', t('hud:gpBase', { defaultValue: 'Base' })) +
            row('r3', t('hud:gpFront', { defaultValue: 'Front' })) +
            row(['lt', 'rt'], t('hud:gpZoom', { defaultValue: 'Zoom' }));
        this.el.innerHTML =
            phase === 'build'
                ? row('a', t('hud:gpSelect', { defaultValue: 'Select / place' })) +
                  row('x', t('hud:gpRotate', { defaultValue: 'Rotate' })) +
                  row('b', t('hud:gpCancel', { defaultValue: 'Cancel' })) +
                  common +
                  row('y', t('hud:gpEndDeploy', { defaultValue: 'Hold: End deployment' }))
                : phase === 'battle'
                  ? row('a', t('hud:gpSelectOnly', { defaultValue: 'Select' })) + common + row('start', t('hud:gpMenu', { defaultValue: 'Menu' }))
                  : '';
        this.el.hidden = phase === 'none';
        refreshGlyphs();
    }

    dispose(): void {
        this.el.remove();
    }
}
