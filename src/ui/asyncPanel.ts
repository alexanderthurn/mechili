/** Correspondence match windows (src/game/asyncMatch.ts): match list, invitation, other device, leaving, status banner. */
import { AsyncError, call, createAsyncMatch, listAsyncMatches, matchLink, playAnyone, type MatchKey, type MatchSummary } from '../game/asyncMatch';
import { t } from '../i18n';

const STYLE = `
.async-back { position: fixed; inset: 0; z-index: 10000; display: grid; place-items: center; background: rgb(8 10 14 / .72); font: 16px/1.4 system-ui, sans-serif; color: #f1e9d8; }
.async-box { box-sizing: border-box; width: min(92vw, 460px); max-height: 86vh; overflow: auto; padding: 20px; border: 1px solid #8a744a; border-radius: 10px; background: #1d2027; }
.async-box h2 { margin: 0 0 12px; font-size: 20px; }
.async-box p { margin: 0 0 12px; }
.async-box button, .async-box input { box-sizing: border-box; width: 100%; min-height: 48px; margin: 0 0 10px; padding: 8px 12px; border: 1px solid #8a744a; border-radius: 8px; background: #2a2f3a; color: inherit; font: inherit; text-align: left; }
.async-box button { cursor: pointer; }
.async-box button:hover, .async-box button:focus-visible { background: #3a4252; }
.async-box button:disabled { opacity: .55; cursor: default; }
.async-box button.main { background: #7a5a1e; text-align: center; }
.async-links { display: flex; gap: 8px; margin: -4px 0 14px; }
.async-links button { margin: 0; min-height: 44px; font-size: 14px; text-align: center; }
.async-box button small { display: block; opacity: .8; }
.async-badge { position: fixed; left: 50%; top: 96px; width: max-content; transform: translateX(-50%); z-index: 9000; box-sizing: border-box; max-width: 92vw; text-align: center; padding: 6px 14px; border: 1px solid #8a744a; border-radius: 8px; background: rgb(29 32 39 / .92); color: #f1e9d8; font: 14px/1.3 system-ui, sans-serif; pointer-events: none; }
@media (max-width: 600px) { .async-badge { top: 156px; } }
.async-badge.good { border-color: #6fbf73; animation: async-badge-leaves .6s 6s forwards; }
@keyframes async-badge-leaves { to { opacity: 0; visibility: hidden; } }
.async-badge.bad { border-color: #e06c5a; }
`;

function addStyle(): void {
    if (document.getElementById('async-style')) return;
    const style = document.createElement('style');
    style.id = 'async-style';
    style.textContent = STYLE;
    document.head.append(style);
}

function openBox(title: string): { box: HTMLElement; close: () => void } {
    addStyle();
    document.querySelector('.async-back')?.remove();
    const back = document.createElement('div');
    back.className = 'async-back';
    const box = document.createElement('div');
    box.className = 'async-box';
    box.setAttribute('role', 'dialog');
    box.setAttribute('aria-label', title);
    box.append(Object.assign(document.createElement('h2'), { textContent: title }));
    back.append(box);
    for (const kind of ['keydown', 'pointerdown', 'wheel']) back.addEventListener(kind, (e) => e.stopPropagation());
    document.body.append(back);
    return { box, close: () => back.remove() };
}

function addText(box: HTMLElement, text: string): HTMLElement {
    const line = Object.assign(document.createElement('p'), { textContent: text });
    box.append(line);
    return line;
}

function addButton(box: HTMLElement, label: string, run: () => void, note = '', main = false): HTMLButtonElement {
    const button = document.createElement('button');
    button.type = 'button';
    button.textContent = label;
    if (main) button.className = 'main';
    if (note) button.append(Object.assign(document.createElement('small'), { textContent: note }));
    button.addEventListener('click', run);
    box.append(button);
    return button;
}

/** The address in a field, and a button that copies it. */
function addShare(box: HTMLElement, link: string): void {
    const field = document.createElement('input');
    field.readOnly = true;
    field.value = link;
    field.setAttribute('aria-label', t('menu:correspondence.friendLink'));
    field.addEventListener('focus', () => field.select());
    box.append(field);
    const copy = addButton(box, t('menu:correspondence.copy'), () => {
        field.select();
        void navigator.clipboard?.writeText(link).then(() => (copy.textContent = t('menu:correspondence.copied')));
    });
}

const go = (key: MatchKey): void => location.assign(matchLink(key));

function reasonOf(e: unknown): string {
    console.warn('correspondence', e);
    const known = e instanceof AsyncError && ['too-many', 'wait', 'full', 'bad-code'].includes(e.message) ? e.message : 'unreachable';
    return t(`menu:correspondence.error.${known}`);
}

/** Runs what a button asks for; what goes wrong is said in the match list. */
async function attempt(action: () => Promise<void>): Promise<void> {
    await action().catch((e: unknown) => openAsyncPanel(reasonOf(e)));
}

function stateText(m: MatchSummary): string {
    if (m.over) return t('menu:correspondence.playAgain');
    if (m.myTurn) return t('menu:correspondence.yourTurn');
    if (!m.joined) return t(m.open ? 'menu:correspondence.waitingAnyone' : 'menu:correspondence.waitingFriend');
    return t('menu:correspondence.theirTurn', { name: m.opponent });
}

function addMatch(list: HTMLElement, m: MatchSummary & MatchKey): void {
    const who = m.opponent ?? t(m.open ? 'menu:correspondence.anyone' : 'menu:correspondence.friend');
    const where = m.over ? t('menu:correspondence.finished') : m.round < 1 ? t('menu:correspondence.commander') : t('menu:correspondence.round', { round: m.round });
    const open = m.over ? () => void attempt(async () => go(await createAsyncMatch({ rematch: m.id }))) : () => go(m);
    addButton(list, `${who} · ${where}`, open, stateText(m)).disabled = m.over && !m.joined;
    if (m.invite && !m.open && !m.over) addButton(list, t('menu:correspondence.inviteAgain'), () => showInvite(m, m.invite!));
}

export async function openAsyncPanel(notice = ''): Promise<void> {
    const { box, close } = openBox(t('menu:correspondence.title'));
    if (notice) addText(box, notice).setAttribute('role', 'status');
    const list = document.createElement('div');
    list.textContent = t('menu:correspondence.loading');
    box.append(list);
    addButton(box, t('menu:correspondence.playAnyone'), () => void attempt(async () => go(await playAnyone())), t('menu:correspondence.playAnyoneHint'), true);
    addButton(box, t('menu:correspondence.playFriend'), () => void attempt(async () => {
        const made = await createAsyncMatch();
        showInvite(made, made.invite!);
    }), t('menu:correspondence.playFriendHint'));
    addButton(box, t('menu:correspondence.device'), openDevicePanel, t('menu:correspondence.deviceHint'));
    addButton(box, t('common:close'), close);
    try {
        const matches = await listAsyncMatches();
        list.textContent = '';
        // running ones first, then the last few that ended
        for (const m of [...matches.filter((one) => !one.over), ...matches.filter((one) => one.over).slice(0, 5)]) addMatch(list, m);
        if (matches.length === 0) addText(list, t('menu:correspondence.empty'));
    } catch (e) {
        list.textContent = reasonOf(e);
    }
}

function showInvite(own: MatchKey, invite: string): void {
    const { box } = openBox(t('menu:correspondence.friendLink'));
    addText(box, t('menu:correspondence.friendLinkHint'));
    addShare(box, matchLink({ id: own.id, token: invite }, true));
    addButton(box, t('menu:correspondence.start'), () => go(own), '', true);
}

/** The same player on another device: a code read there, typed here, or the other way round. */
function openDevicePanel(): void {
    const { box } = openBox(t('menu:correspondence.device'));
    const told = addText(box, t('menu:correspondence.deviceSteps'));
    addButton(box, t('menu:correspondence.showCode'), () => void attempt(async () => {
        told.textContent = t('menu:correspondence.codeIs', { code: (await call<{ code: string }>('linkCode')).code });
    }));
    const field = document.createElement('input');
    field.placeholder = 'ABCD-EFGH-JKLM';
    field.autocomplete = 'off';
    field.setAttribute('aria-label', t('menu:correspondence.enterCode'));
    box.append(field);
    addButton(box, t('menu:correspondence.enterCode'), () => {
        if (field.value.trim()) void attempt(async () => {
            await call('linkDevice', { code: field.value });
            await openAsyncPanel(t('menu:correspondence.linked'));
        });
    });
    addButton(box, t('menu:correspondence.back'), () => void openAsyncPanel());
}

export function askLeave(forfeit: () => void, leave: () => void): void {
    const { box, close } = openBox(t('menu:correspondence.leave'));
    addButton(box, t('menu:correspondence.leaveKept'), leave, '', true);
    addButton(box, t('menu:correspondence.stay'), close);
    addButton(box, t('menu:correspondence.forfeit'), () => {
        close();
        forfeit();
    }, t('menu:correspondence.forfeitHint'));
}

export function setBadge(text: string | null, kind: 'good' | 'bad' | 'wait' = 'wait'): void {
    let badge = document.querySelector<HTMLElement>('.async-badge');
    if (text === null) {
        badge?.remove();
        return;
    }
    addStyle();
    if (!badge) {
        badge = document.createElement('div');
        document.body.append(badge);
    }
    badge.className = `async-badge ${kind}`;
    badge.textContent = text;
}
