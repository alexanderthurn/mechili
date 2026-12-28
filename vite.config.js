import { execSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { cpSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { relative, resolve } from 'node:path';
import { defineConfig } from 'vite';

const backendDir = resolve('backend');
const { version: appVersion, steamElectronBuild } = JSON.parse(readFileSync(resolve('package.json'), 'utf8'));
/** The app id this build is *made for* — Steam launches a playtest/demo under a different one. */
const steamAppId = Number(steamElectronBuild?.steamAppId) || 0;

/** Current git branch at `vite` / `vite build` time — empty if unknown. */
function gitBranch() {
    try {
        const name = execSync('git rev-parse --abbrev-ref HEAD', { encoding: 'utf8' }).trim();
        return name === 'HEAD' ? '' : name;
    } catch {
        return '';
    }
}

/**
 * SHA-256 over every file the game loads (plan §17.6): the asset manifest's
 * files plus all of assets/data. Compared in the multiplayer handshakes next to
 * the version, so two builds with the same version but different content —
 * a replaced texture, an edited unit — cannot play together. Computed once when
 * Vite starts (≈0.1 s); a dev server needs a restart to pick up asset edits.
 */
function contentHash() {
    const walk = (dir) =>
        readdirSync(dir).flatMap((name) => {
            const p = resolve(dir, name);
            // hidden files (.DS_Store, …) are not part of the game and differ per machine
            if (name.startsWith('.')) return [];
            return statSync(p).isDirectory() ? walk(p) : [p];
        });
    const manifest = readFileSync(resolve('src/game/assetManifest.ts'), 'utf8');
    const listed = [...manifest.matchAll(/'\.\.\/\.\.\/assets\/([^']+)'/g)].map((m) => m[1]);
    const data = walk(resolve('assets/data')).map((p) => relative(resolve('assets'), p).split('\\').join('/'));
    const hash = createHash('sha256');
    for (const file of [...new Set([...listed, ...data])].sort()) {
        let bytes = readFileSync(resolve('assets', file));
        // text files: CRLF → LF, so a Windows checkout (git autocrlf) and a
        // macOS/Linux checkout of the same commit produce the same hash
        if (/\.(jsonc?|txt|csv|svg|md)$/i.test(file)) bytes = Buffer.from(bytes.toString('utf8').replace(/\r\n/g, '\n'));
        hash.update(file).update('\0').update(bytes).update('\0');
    }
    return hash.digest('hex');
}

const buildContentHash = contentHash();

/** Copy backend/ (PHP matchmaking, etc.) into dist alongside the game bundle. */
function copyBackend() {
    return {
        name: 'copy-backend',
        closeBundle() {
            cpSync(backendDir, resolve('dist/backend'), { recursive: true });
            // which build the game next to it is — replays.html flags replays of other builds
            const [major = 0, minor = 0, patch = 0] = appVersion.split('-')[0].split('.').map(Number);
            const gameVersion = major * 1_000_000 + minor * 1_000 + patch;
            writeFileSync(
                resolve('dist/backend/build.json'),
                JSON.stringify({ version: appVersion, gameVersion, contentHash: buildContentHash }),
            );
            // this build's own page: the deploy keeps it, so a match started with it can be finished with it (src/game/builds.ts)
            cpSync(resolve('dist/index.html'), resolve(`dist/play-${gameVersion}-${buildContentHash.slice(0, 8)}.html`));
        },
    };
}

/**
 * EXPERIMENTAL until the release (March 2027) — add-on scripts for quick trials
 * (plugins/README.md). A dev server loads the ones plugins/plugins.json enables; a build only
 * those named in MELODAN_PLUGINS (a comma separated list, or "all"), so the official builds
 * (Steam, melodan.com: their workflows set nothing) never contain any. Loaded before the game,
 * their names written to window.melodanPlugins (the game shows them: chat, reports).
 * Idea and first version: Gadgetroch (PR #4).
 */
function addPlugins(command) {
    /** read again for every page load on a dev server: plugins.json edits need no restart */
    const choose = () => {
        const { enabled = [] } = JSON.parse(readFileSync(resolve('plugins/plugins.json'), 'utf8'));
        const asked = process.env.MELODAN_PLUGINS;
        const present = readdirSync(resolve('plugins')).filter((name) => name.endsWith('.js'));
        const list =
            asked !== undefined ? (asked === 'all' ? present : asked.split(',').map((s) => s.trim()).filter(Boolean))
            : command === 'serve' ? enabled
            : [];
        const missing = list.filter((name) => !present.includes(name));
        if (missing.length) throw new Error(`plugins: not in plugins/: ${missing.join(', ')}`);
        if (list.length) console.warn(`[plugins] EXPERIMENTAL, loading: ${list.join(', ')}`);
        return list;
    };
    let chosen = command === 'build' ? choose() : [];
    return {
        name: 'melodan-plugins',
        transformIndexHtml: {
            order: 'post',
            handler: (_html, { path }) => {
                if (command === 'serve') chosen = choose();
                return path === '/index.html' && chosen.length
                    ? [
                          { tag: 'script', children: `window.melodanPlugins=${JSON.stringify(chosen)};`, injectTo: 'head-prepend' },
                          ...chosen.map((name) => ({ tag: 'script', attrs: { src: `./plugins/${name}` }, injectTo: 'head' })),
                      ]
                    : [];
            },
        },
        closeBundle() {
            for (const name of chosen) cpSync(resolve('plugins', name), resolve('dist/plugins', name));
        },
    };
}

export default defineConfig(({ command }) => ({
    // Relative paths so the build works from file:// inside Electron.
    base: './',
    build: {
        target: 'esnext',
        rollupOptions: {
            input: {
                main: resolve('index.html'),
                web: resolve('web.html'),
                press: resolve('press.html'),
                story: resolve('story.html'),
            },
        },
    },
    define: {
        __APP_VERSION__: JSON.stringify(appVersion),
        __GIT_BRANCH__: JSON.stringify(gitBranch()),
        __STEAM_APP_ID__: JSON.stringify(steamAppId),
        __CONTENT_HASH__: JSON.stringify(buildContentHash),
    },
    plugins: [copyBackend(), addPlugins(command)],
}));
