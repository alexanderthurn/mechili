/**
 * The website's story page (story.html): the Komtur's comic, apart from the game —
 * this bundle holds the comic and nothing of the game's own. Language: ?lang=…, else
 * the language the player chose in the game / on the homepage (the shared prefs key),
 * else the device's. The music plays only when asked for (a browser won't start sound
 * unasked anyway), and only then loads.
 */
import './story.css';
import { detectDeviceLanguage } from '../i18n/detect';
import { isLanguageId, LANGUAGE_IDS, LANGUAGE_NATIVE_NAMES, type LanguageId } from '../i18n/languages';
import { languageFlag } from '../i18n/flags';
import { mountStoryComic } from '../ui/storyComic';
import { loadComicWords } from '../lore/komturStory';
import musicOgg from '../../assets/audio/music_story_1.ogg?url';
import musicM4a from '../../assets/lore/komtur/music.m4a?url';
import steamLogoUrl from '../../assets/marketing/steam-logo-small.png?url';

/** the shared prefs key of the game and the homepage (src/game/prefs.ts) */
const PREFS_KEY = 'mechili-prefs';

function pageLanguage(): LanguageId {
    const asked = new URLSearchParams(location.search).get('lang');
    if (isLanguageId(asked)) return asked;
    try {
        const stored = (JSON.parse(localStorage.getItem(PREFS_KEY) ?? 'null') as { language?: unknown } | null)?.language;
        if (isLanguageId(stored)) return stored;
    } catch {
        /* no prefs */
    }
    return detectDeviceLanguage();
}

function wireMusic(): void {
    const btn = document.querySelector<HTMLButtonElement>('.st-music');
    if (!btn) return;
    let audio: HTMLAudioElement | null = null;
    btn.addEventListener('click', () => {
        if (!audio) {
            // Ogg Opus where the browser plays it, AAC (Safari) otherwise — the file loads now
            audio = new Audio();
            audio.loop = true;
            audio.volume = 0.6;
            audio.src = audio.canPlayType('audio/ogg; codecs=opus') ? musicOgg : musicM4a;
        }
        const on = audio.paused;
        if (on) void audio.play().catch(() => undefined);
        else audio.pause();
        btn.setAttribute('aria-pressed', String(on));
        btn.classList.toggle('on', on);
    });
}

/** the header's language picker: flag + name (a phone shows the flag alone, see story.css);
 *  a pick reloads with ?lang=… */
function wireLanguage(lang: LanguageId): void {
    const sel = document.querySelector<HTMLSelectElement>('.st-lang');
    if (!sel) return;
    for (const id of LANGUAGE_IDS) sel.add(new Option(`${languageFlag(id)} ${LANGUAGE_NATIVE_NAMES[id]}`, id, false, id === lang));
    const flag = document.querySelector<HTMLElement>('.st-lang-flag');
    if (flag) flag.textContent = languageFlag(lang);
    sel.addEventListener('change', () => {
        const url = new URL(location.href);
        url.searchParams.set('lang', sel.value);
        location.href = url.href;
    });
}

const lang = pageLanguage();
document.documentElement.lang = lang;
document.documentElement.dir = lang === 'ar' ? 'rtl' : 'ltr';
wireLanguage(lang);
// the heading and the tab in the page's language ("Der Komtur"); the HTML's English stays for link previews
void loadComicWords(lang).then((words) => {
    const title = words.title;
    if (!title) return;
    const h1 = document.querySelector<HTMLElement>('.st-title');
    if (h1) h1.textContent = title;
    document.title = `Melodan – ${title}`;
});
wireMusic();
// after the last panel: on to the game, on Steam
void mountStoryComic(document.getElementById('st-comic')!, lang, [{ key: 'wishlist', href: 'https://steam.melodan.com', icon: steamLogoUrl }]);
