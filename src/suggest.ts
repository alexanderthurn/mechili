/**
 * Community Suggest — posts to backend/suggest.php (file store + daily mail ping).
 */
import { suggestUrl } from './game/net';
import { prefs } from './game/prefs';
import { t } from './i18n';
import { removeWithDialogFade, withDialogFade } from './ui/dialogFade';

export const SUGGEST_CATEGORIES = [
    'Bug',
    'Balance',
    'Feature',
    'Models / art',
    'Community',
    'Other',
] as const;

export type SuggestCategory = (typeof SUGGEST_CATEGORIES)[number];

export type SuggestSource = 'homepage' | 'game menu';

const DISCORD_URL = 'https://discord.melodan.com';

const SUGGEST_CATEGORY_LABEL_KEYS: Record<SuggestCategory, string> = {
    Bug: 'catBug',
    Balance: 'catBalance',
    Feature: 'catFeature',
    'Models / art': 'catArt',
    Community: 'catCommunity',
    Other: 'catOther',
};

function suggestCategoryLabel(category: SuggestCategory): string {
    return t(`suggest:${SUGGEST_CATEGORY_LABEL_KEYS[category]}`);
}

function suggestEndpoint(): string {
    return suggestUrl();
}

export interface ClientSpecsOptions {
    /** homepage can skip prefs / WebGL probe */
    light?: boolean;
    phase?: string;
    round?: number | string;
    webglRenderer?: string;
}

/** Gather a short diagnostics block for bug reports. */
export function collectClientSpecs(opts: ClientSpecsOptions = {}): string {
    const lines = [
        `MELODAN v${__APP_VERSION__}`,
        `ua ${navigator.userAgent}`,
        `lang ${navigator.language}`,
        `platform ${navigator.platform}`,
        `viewport ${window.innerWidth}x${window.innerHeight}` +
            ` dpr ${window.devicePixelRatio || 1}`,
    ];
    if (!opts.light) {
        try {
            const p = prefs();
            lines.push(
                `prefs scenery=${p.scenery} ground=${p.groundEffects}` +
                    ` fire=${p.fireVfx} renderScale=${p.renderScale} shadows=${p.shadows}`,
            );
        } catch {
            /* prefs unavailable */
        }
        const gl = opts.webglRenderer ?? probeWebGlRenderer();
        if (gl) lines.push(`webgl ${gl}`);
    }
    if (opts.phase !== undefined || opts.round !== undefined) {
        lines.push(`match phase=${opts.phase ?? '?'} round=${opts.round ?? '?'}`);
    }
    return lines.join('\n');
}

function probeWebGlRenderer(): string | null {
    try {
        const canvas = document.createElement('canvas');
        const gl =
            canvas.getContext('webgl') ||
            canvas.getContext('experimental-webgl');
        if (!gl || !(gl instanceof WebGLRenderingContext)) return null;
        const ext = gl.getExtension('WEBGL_debug_renderer_info');
        if (!ext) return null;
        const vendor = gl.getParameter(ext.UNMASKED_VENDOR_WEBGL);
        const renderer = gl.getParameter(ext.UNMASKED_RENDERER_WEBGL);
        return `${vendor} / ${renderer}`;
    } catch {
        return null;
    }
}

export interface SubmitSuggestInput {
    category: SuggestCategory;
    message: string;
    source: SuggestSource;
    specs?: string;
}

export async function submitSuggest(input: SubmitSuggestInput): Promise<{ ok: true } | { ok: false; error: string }> {
    const message = input.message.trim();
    if (!message) return { ok: false, error: t('suggest:writeFirst') };

    try {
        const res = await fetch(`${suggestEndpoint()}?action=submit`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
                category: input.category,
                message,
                source: input.source,
                specs: input.specs ?? '',
                website: '', // honeypot
            }),
        });
        const data = (await res.json().catch(() => ({}))) as { error?: string; retryAfter?: number };
        if (res.status === 429) {
            const wait = data.retryAfter ?? 45;
            return { ok: false, error: t('suggest:rateLimited', { n: wait }) };
        }
        if (!res.ok) {
            return {
                ok: false,
                error:
                    data.error === 'empty message'
                        ? t('suggest:writeFirst')
                        : t('suggest:sendFailed'),
            };
        }
        return { ok: true };
    } catch {
        return { ok: false, error: t('suggest:networkError') };
    }
}

export interface OpenSuggestOptions {
    parent: HTMLElement;
    source: SuggestSource;
    /** Extra specs lines (phase/round etc.). Defaults to collectClientSpecs. */
    specs?: string;
    lightSpecs?: boolean;
}

/**
 * Shared Suggest modal — category + message, then Submit to PHP store.
 */
export function openSuggest(opts: OpenSuggestOptions): void {
    if (document.querySelector('.mechili-suggest')) return;

    const specs =
        opts.specs ??
        collectClientSpecs({ light: opts.lightSpecs === true });

    const discordHtml = t('suggest:discord').replace(
        'Discord',
        `<a href="${DISCORD_URL}" rel="noopener noreferrer" target="_blank">Discord</a>`,
    );

    const overlay = withDialogFade(document.createElement('div'));
    overlay.classList.add('mechili-suggest');
    overlay.innerHTML =
        `<div class="box" role="dialog" aria-labelledby="mh-suggest-title">` +
        `<div class="s-title" id="mh-suggest-title">${t('suggest:title')}</div>` +
        `<p class="s-lead">${t('suggest:lead')}</p>` +
        `<p class="s-discord">${discordHtml}</p>` +
        `<label class="s-field">${t('suggest:category')}` +
        `<select class="s-cat">` +
        SUGGEST_CATEGORIES.map(
            (c) => `<option value="${c}">${suggestCategoryLabel(c)}</option>`,
        ).join('') +
        `</select></label>` +
        `<label class="s-field">${t('suggest:message')}` +
        `<textarea class="s-msg" rows="6" placeholder="${t('suggest:placeholder')}"></textarea></label>` +
        `<input class="s-hp" type="text" name="website" tabindex="-1" autocomplete="off" aria-hidden="true" />` +
        `<p class="s-status" aria-live="polite"></p>` +
        `<div class="actions">` +
        `<button type="button" data-act="cancel">${t('suggest:cancel')}</button>` +
        `<button type="button" class="primary" data-act="submit">${t('suggest:submit')}</button>` +
        `</div></div>`;

    const cat = overlay.querySelector<HTMLSelectElement>('.s-cat')!;
    const msg = overlay.querySelector<HTMLTextAreaElement>('.s-msg')!;
    const hp = overlay.querySelector<HTMLInputElement>('.s-hp')!;
    const status = overlay.querySelector<HTMLElement>('.s-status')!;
    const submitBtn = overlay.querySelector<HTMLButtonElement>('[data-act="submit"]')!;

    const close = () => {
        removeWithDialogFade(overlay, () => overlay.remove());
        window.removeEventListener('keydown', onKey);
    };
    const onKey = (e: KeyboardEvent) => {
        if (e.key === 'Escape') close();
    };
    window.addEventListener('keydown', onKey);

    overlay.addEventListener('click', (e) => {
        if (e.target === overlay) close();
    });
    overlay.querySelector('[data-act="cancel"]')!.addEventListener('click', close);
    submitBtn.addEventListener('click', () => {
        if (hp.value.trim() !== '') {
            status.textContent = t('suggest:thanksSent');
            setTimeout(close, 600);
            return;
        }
        submitBtn.disabled = true;
        status.textContent = t('suggest:sending');
        void submitSuggest({
            category: cat.value as SuggestCategory,
            message: msg.value,
            source: opts.source,
            specs,
        }).then((result) => {
            if (result.ok) {
                status.textContent = t('suggest:thanksSaved');
                setTimeout(close, 900);
            } else {
                status.textContent = result.error;
                submitBtn.disabled = false;
            }
        });
    });

    opts.parent.appendChild(overlay);
    msg.focus();
}

/**
 * The same feedback, docked open on the main menu's left (desktop-sized windows only — CSS
 * hides it on smaller ones, where the corner button opens the dialog instead): title, lead,
 * message, Submit. No category: it goes in as "Other".
 */
export function mountFeedbackDock(parent: HTMLElement, source: SuggestSource): HTMLElement {
    const dock = document.createElement('div');
    dock.className = 'mechili-feedback-dock';
    const paint = (): void => {
        const draft = dock.querySelector<HTMLTextAreaElement>('.s-msg')?.value ?? '';
        dock.innerHTML =
            `<div class="box">` +
            `<div class="s-title">${t('suggest:title')}</div>` +
            `<p class="s-lead">${t('suggest:lead')}</p>` +
            `<textarea class="s-msg" rows="5"></textarea>` +
            `<p class="s-status" aria-live="polite"></p>` +
            `<div class="s-foot">` +
            `<a class="s-discord" href="${DISCORD_URL}" rel="noopener noreferrer" target="_blank">Discord</a>` +
            `<button type="button" class="primary" data-act="submit">${t('suggest:send')}</button>` +
            `</div>` +
            `</div>`;
        dock.querySelector<HTMLTextAreaElement>('.s-msg')!.value = draft;
    };
    paint();
    dock.addEventListener('click', (e) => {
        const btn = (e.target as HTMLElement).closest<HTMLButtonElement>('[data-act="submit"]');
        if (!btn) return;
        const msg = dock.querySelector<HTMLTextAreaElement>('.s-msg')!;
        const status = dock.querySelector<HTMLElement>('.s-status')!;
        btn.disabled = true;
        status.textContent = t('suggest:sending');
        void submitSuggest({
            category: 'Other',
            message: msg.value,
            source,
            specs: collectClientSpecs(),
        }).then((result) => {
            btn.disabled = false;
            if (result.ok) {
                msg.value = '';
                status.textContent = t('suggest:thanksSaved');
            } else {
                status.textContent = result.error;
            }
        });
    });
    parent.appendChild(dock);
    return Object.assign(dock, { repaint: paint });
}
