import type { SealedEntry, SealedEnvelope } from './sealedDeploy';
import Peer, { type DataConnection } from 'peerjs';
import { lan } from 'steam-electron-build/native';
import type { Action, LoggedAction } from './actions';
import type { Opponent } from './ai';
import type { DebugEvent } from './debugLog';
import type { ChatItem } from './emotes';
import { getPlayerName, peerRoomId, roomCodeFromName } from './player';
import { getAvatarDataUrl } from './avatar';
import { activeLoadout } from './loadouts';
import type { Loadout } from './techCatalog';
import type { CanonicalSeatDef, SeatId } from './seats';
import type { LevelRef } from './level';
import { answerLevelMessage, LevelDownload, matchLevelOffer } from './levelSync';
import type { GameSettings, PostedUnitsMode, StrongholdMode, WallsMode } from './settings';
import type { SeasonsMode } from './seasons';
import type { MapSize } from './map';
import type { TerrainShape } from './terrainShapes';

/** the board sizes a generated-terrain room can pick (MAP_PRESETS in scenario/editorDraft.ts) */
export type GeneratedBoardSize = 'compact' | 'standard' | 'wide' | 'deep';
import type { Team } from './units';
import { t } from '../i18n';
import { activeAssetOverlay } from './assets';

/** PeerJS signaling target — null means the public PeerJS cloud. */
export interface PeerServerConfig {
    host: string;
    port: number;
    path: string;
    secure?: boolean;
}

let peerServerConfig: PeerServerConfig | null = null;

/** Point PeerJS at a LAN PeerServer (or null to use the cloud). */
export function setPeerServerConfig(cfg: PeerServerConfig | null): void {
    peerServerConfig = cfg;
}

export function getPeerServerConfig(): PeerServerConfig | null {
    return peerServerConfig;
}

function delay(ms: number, signal?: AbortSignal): Promise<void> {
    return new Promise((resolve, reject) => {
        if (signal?.aborted) {
            reject(new DOMException('Aborted', 'AbortError'));
            return;
        }
        const timer = setTimeout(resolve, ms);
        signal?.addEventListener(
            'abort',
            () => {
                clearTimeout(timer);
                reject(new DOMException('Aborted', 'AbortError'));
            },
            { once: true },
        );
    });
}

/**
 * Which build this is, as one number — peers refuse to play across a
 * mismatch. Derived from `package.json`'s version, never hand-maintained.
 *
 * It used to be a counter bumped by hand "on any change that affects game
 * logic", which asked the wrong question. This is a deterministic lockstep
 * simulation: clients exchange actions, replay them locally and compare
 * per-round state hashes. A unit buff shipped to one side and not the other
 * does not fail at the handshake — the shapes still match — it desyncs
 * mid-match, twenty minutes in. The criterion that actually matters is
 * "same simulation", and the honest proxy for that is "same build", which
 * the release version already tracks and a hand-bumped counter reliably
 * did not (it sat at 27 across releases that changed balance).
 *
 * Numeric rather than the semver string so telemetry's `gameVersion` keeps
 * its type and its history stays comparable: the old hand-counted values
 * topped out at 28 and the smallest value this can produce is 1000
 * (v0.1.0), so the series stays monotonic straight through the changeover
 * with no schema bump and no mixed types.
 */
export function encodeGameVersion(semver: string): number {
    // release suffixes ('0.7.1-beta.2') identify the same simulation
    const [major = 0, minor = 0, patch = 0] = semver.split('-')[0]!.split('.').map(Number);
    if (minor > 999 || patch > 999) {
        // 0.7.1000 would encode identically to 0.8.0 and silently let two
        // different builds play together — the one failure this must not have
        throw new Error(`Version ${semver} overflows the wire encoding (minor/patch must be < 1000)`);
    }
    return major * 1_000_000 + minor * 1_000 + patch;
}

/** back to '0.7.1', for telling a player which build the other side is on */
export function formatGameVersion(encoded: number): string {
    return `${Math.floor(encoded / 1_000_000)}.${Math.floor(encoded / 1_000) % 1_000}.${encoded % 1_000}`;
}

export const GAME_VERSION = encodeGameVersion(__APP_VERSION__);

/** SHA-256 of every file the base game loads (plan §17.6), computed at build time. */
export const BASE_CONTENT_HASH: string = __CONTENT_HASH__;

/**
 * What peers must match right now: the base content, plus the installed level
 * overlay's hash when one is active. Nothing is hashed during a match — the
 * overlay hash is computed once when the overlay is built.
 */
export function currentContentHash(): string {
    const level = activeAssetOverlay();
    return level ? `${BASE_CONTENT_HASH}+${level.hash}` : BASE_CONTENT_HASH;
}

/** The content hash of a match playing `level` (undefined = base game), whatever is active right now. */
export function contentHashFor(level: LevelRef | null | undefined): string {
    return level ? `${BASE_CONTENT_HASH}+${level.hash}` : BASE_CONTENT_HASH;
}

/** how long a joiner may take to fetch the match's scenario before its connection is dropped */
export const LEVEL_GATE_TIMEOUT_MS = 5 * 60_000;

/** What a peer must share with us to play: the simulation version AND the content. */
export interface BuildStamp {
    version: number;
    /** absent from peers that predate content hashing — never a match */
    contentHash?: string;
}

export function isSameBuild(peer: BuildStamp): boolean {
    return peer.version === GAME_VERSION && peer.contentHash === currentContentHash();
}

/**
 * Same simulation version and base content, whatever level either side has
 * active — enough to join a lobby, which then hands the guest the room's
 * scenario (`levelOffer`). A match itself still requires {@link isSameBuild}.
 */
export function isSameBaseBuild(peer: BuildStamp): boolean {
    return peer.version === GAME_VERSION && peer.contentHash?.split('+')[0] === BASE_CONTENT_HASH;
}

/**
 * A build for a mismatch message. Adds the content hash only when the versions
 * agree, so the player sees WHY two identical-looking versions were refused.
 */
export function formatBuild(build: BuildStamp, other: BuildStamp): string {
    const version = formatGameVersion(build.version);
    if (build.version !== other.version || build.contentHash === other.contentHash) return version;
    return `${version} · content ${(build.contentHash ?? 'unknown').slice(0, 8)}`;
}

/** our own stamp, for the side of a comparison that is us */
export function ourBuild(): BuildStamp {
    return { version: GAME_VERSION, contentHash: currentContentHash() };
}

export const CONNECT_TIMEOUT_MS = 20_000;
const HEARTBEAT_MS = 5000;
/** how long a star seat's connection may stay dropped before the host gives
 *  up and frees it — matches classic 1v1's RECONNECT_GRACE_SECONDS (main.ts) */
export const STAR_RECONNECT_GRACE_MS = 60_000;

/**
 * The quick-match endpoint (backend/matchmaking.php, bundled in dist).
 * On localhost / Electron (`file://`), `?branch=` or the Vite-baked git branch
 * picks that branch's deploy on dev.melodan.com; main/master use play.melodan.com.
 * Packaged web hosts use a relative `./backend/` next to the page.
 */
export function isLocalhost(): boolean {
    const h = location.hostname;
    if (h === 'localhost' || h === '127.0.0.1' || h === '[::1]') return true;
    // LAN dev: a phone/tablet reaches the vite server via the machine's
    // private address or mDNS name — same rules as localhost apply
    if (h.endsWith('.local')) return true;
    if (/^10\.\d+\.\d+\.\d+$/.test(h)) return true;
    if (/^192\.168\.\d+\.\d+$/.test(h)) return true;
    if (/^172\.(1[6-9]|2\d|3[01])\.\d+\.\d+$/.test(h)) return true;
    return false;
}

/** True when PHP cannot run next to the page (Vite/Electron file://). */
function useRemotePhpBackend(): boolean {
    if (isLocalhost()) return true;
    if (typeof location !== 'undefined' && location.protocol === 'file:') return true;
    // steam-electron-build preload sets this; avoid importing the native bridge here
    if (typeof window !== 'undefined' && !!(window as Window & { electronWin?: unknown }).electronWin) {
        return true;
    }
    return false;
}

/**
 * Branches that use production play.melodan.com when developing on localhost.
 * Everything else (including `melodan`) hits dev.melodan.com/<branch>/.
 */
const PLAY_HOST_DEV_BRANCHES = new Set(['main', 'master']);

/** where every branch is deployed, one folder each (.github/workflows/deploy.yml) */
const BRANCH_DEPLOY_ROOT = 'https://dev.melodan.com/';

/**
 * Dev backend branch: `?branch=` wins, else the git branch baked in by Vite.
 * Returns null when we should use play.melodan.com.
 */
export function resolvedDevBranch(): string | null {
    const params = new URLSearchParams(location.search);
    const fromUrl = params.get('branch')?.trim();
    if (fromUrl) return fromUrl;
    const fromGit = typeof __GIT_BRANCH__ === 'string' ? __GIT_BRANCH__.trim() : '';
    if (!fromGit || PLAY_HOST_DEV_BRANCHES.has(fromGit)) return null;
    return fromGit;
}

/** Base URL for PHP endpoints under /backend/ (trailing slash). */
function localhostBackendDir(): string {
    const branch = resolvedDevBranch();
    if (!branch) return 'https://play.melodan.com/backend/';
    return `${BRANCH_DEPLOY_ROOT}${encodeURIComponent(branch)}/backend/`;
}

export function matchUrl(): string {
    if (useRemotePhpBackend()) {
        return new URL('matchmaking.php', localhostBackendDir()).href;
    }

    return new URL('./backend/matchmaking.php', location.href).href;
}

/** one seat, as shown in the menu's room list — enough for a client to
 *  recognize its own name and offer "resume" instead of "spectate" without
 *  connecting first. Deliberately NOT `CanonicalSeatDef`: that's the wire's
 *  own roster shape, seen only after connecting; this is the smaller,
 *  public-facing subset the backend actually needs to store/return. */
export interface RoomRosterEntry {
    name: string;
    side: 'a' | 'b';
    connected: boolean;
    /** this seat was handed to AI control after its original player
     *  dropped (see Game.takeOverSeatWithAi/markReclaimable) — still shown
     *  with `connected: false` so a name-matched client can offer "resume"
     *  the same way it already does for a seat mid-grace-window, distinct
     *  from a seat that's simply between connections right now. Omitted
     *  (or false) for a normal seat, INCLUDING a genuinely bot-filled
     *  2v2ai seat that was never human — only a real takeover sets this. */
    aiControlled?: boolean;
}

/**
 * One advertised room, however it was discovered. Every field past name/mode
 * is optional on purpose: a transport publishes what its discovery channel can
 * carry — the LAN announce is a single UDP datagram, so nothing heavy (avatars)
 * belongs here — and the UI renders what is present rather than branching on
 * which transport produced it. Anything richer is exchanged after connecting.
 */
export interface RoomAd {
    /** stable identity for list rendering */
    key: string;
    /** host's display name */
    name: string;
    mode: '1v1' | '2v2';
    /** present once a match is running */
    round?: number;
    /** seat names + connected flags; never avatars (size) */
    seats?: RoomRosterEntry[];
    /** peer id to watch a running match — absent means not watchable */
    spectate?: string;
    /** true while a human seat is still open */
    hasOpenSeat?: boolean;
    /** how to reach it; opaque to the renderer */
    join:
        | { transport: 'matchmaking'; name: string }
        | { transport: 'lan'; name: string; peerServer: PeerServerConfig }
        | { transport: 'steam'; lobbyId: string };
}

export interface LobbyRoom {
    name: string;
    peer: string;
    mode: '1v1' | '2v2';
    /** `lobby` = waiting for a player, join normally; `spectate` = a match
     *  already running — connect to `peer` as a spectator instead */
    kind: 'lobby' | 'spectate';
    /** only ever present on `kind: 'spectate'` rows — see spectate-register.
     *  A client can match its OWN name against this to offer "resume" for a
     *  seat currently shown `connected: false`, instead of "spectate". */
    roster?: RoomRosterEntry[];
    /** current round number — display-only for now */
    round?: number;
    /** opaque passthrough for whatever a future menu wants to show (map,
     *  etc.) — the backend stores and returns it verbatim, never reads it */
    data?: unknown;
}

/** match telemetry endpoint — stats.php next to matchmaking.php */
export function statsUrl(): string {
    return new URL('stats.php', matchUrl()).href;
}

/** matches played without being online together — correspondence.php next to matchmaking.php */
export function correspondenceUrl(): string {
    return new URL('correspondence.php', matchUrl()).href;
}

/** open-track profiles / soft MMR — player.php next to matchmaking.php */
export function playerUrl(): string {
    return new URL('player.php', matchUrl()).href;
}

/** community suggestions — suggest.php next to matchmaking.php */
export function suggestUrl(): string {
    return new URL('suggest.php', matchUrl()).href;
}

/** Custom Game lobby config — pure data, shared between the host's
 *  editable form and every guest's read-only preview (see the
 *  'lobbySettings' NetMessage below). Lives here rather than in main.ts
 *  since it now travels over the wire. */
/** Custom Game layouts. '1v1ai' was removed — hosting '1v1' and pressing
 *  "Start with AI" is the same match, so it was a second door to one room
 *  (main.ts's normalizeCustomGameMode migrates any stored one). */
export type CustomGameMode = '1v1' | '2v2' | '2v2ai' | 'year';
export interface CustomGameConfig {
    /**
     * The players: '1v1' or '2v2'. ('2v2ai' and 'year' are rooms of before —
     * 2v2, and 1v1 Siege won on Rounds — and are read as those.)
     */
    mode: CustomGameMode;
    /** Siege: an attacker against a defender (see ClimbSettings.siege); omit = Standard, both sides equal */
    siege?: boolean;
    /** Siege: the canonical side that attacks (0 = Team 1, the host's) — the host swaps it on the team headers; omit = 0 */
    siegeAttackerSide?: 0 | 1;
    /** how the match is won: side HP worn down, or a Year of rounds; omit = 'hp' */
    victory?: 'hp' | 'rounds';
    /** false = no fog of war; omit = fog */
    fog?: boolean;
    /** the preset the room was set up from (roomPresets.ts) — kept while its settings are tuned; only the lobby reads it */
    preset?: string;
    /** id into CUSTOM_GAME_PACE_PRESETS */
    pace: string;
    /** id into HORDE_ALGORITHMS */
    hordePreset: string;
    /** id into ROUND_CARD_ALGORITHMS */
    roundCardPreset: string;
    /** multiplies each commander card’s starting HP (both teams); see GameSettings.commanderHpFactor.
     *  Ignored when {@link fixedSideHp} is set. */
    commanderHpFactor: number;
    /** absolute HP for both sides after commander pick; see GameSettings.fixedSideHp */
    fixedSideHp?: number | null;
    /** multiplies each round’s supply income (both teams); see GameSettings.moneyFactor */
    moneyFactor: number;
    /** one-time supply at match start (both teams); see GameSettings.startMoney */
    startMoney: number;
    /** unit packs each player may buy per round, 0 = no limit (BUYS_PER_ROUND_OPTIONS); omit = 2 */
    buysPerRound?: number;
    /** how big the cheap packs are from the first round on, 1–4 (PackSizeSettings.start); omit = 1 */
    startPackSize?: number;
    /** Stone Walls: off / normal / prebuilt (see GameSettings.walls); omit = normal */
    walls?: WallsMode;
    /** units posted on walls and buildings: normal / passive / passiveCheap (GameSettings.postedUnits); omit = normal */
    postedUnits?: PostedUnitsMode;
    /** which seasons the rounds run through (seasons.ts); omit = random season */
    seasons?: SeasonsMode;
    /** what the Stronghold is worth this match; see GameSettings.strongholdMode */
    strongholdMode: StrongholdMode;
    /**
     * The map: a saved scenario's terrain (its package goes to every seat).
     * Unset = the generated terrain. `board` is the size the terrain was made for.
     */
    map?: { id: string; hash: string; scenario: string; name: string; board: MapSize };
    /** the generated terrain's board size (the editor's presets); unset = standard. A `map` brings its own. */
    boardSize?: GeneratedBoardSize;
    /** the generated board relief; see GameSettings.terrainShape */
    terrainShape?: TerrainShape;
}

/**
 * Everything that crosses the wire. Build-phase `action`/`undo` now send
 * immediately in every mode (trust-world tradeoff, deferred encryption
 * reintroduces fog here later — see TEAM_MODES_PLAN.md). Spectators get a
 * per-connection vision policy (default: battle-only), unaffected by that
 * change.
 */
export type NetMessage =
    | { type: 'hello'; name: string; avatar?: string | null }
    | {
          type: 'setup';
          version: number;
          contentHash?: string;
          seed: number;
          settings: GameSettings;
          hostName: string;
          guestName: string;
          hostAvatar?: string | null;
          guestAvatar?: string | null;
      }
    /** `side` (wire-level 'a'/'b') is who picked — the two real players never
     *  need it (each just knows "mine" vs "the peer's"), but a spectator
     *  watching both sides can't tell the two picks apart without it; see
     *  onSpectateMessage's 'starter' handling. */
    | { type: 'starter'; cardId: string; side?: 'a' | 'b' }
    /**
     * `side` is the WIRE-LEVEL, canonical host/guest tag ('a'/'b') this
     * message was relayed for — set only when mirroring to spectators, who
     * otherwise have no way to tell the two real players apart. `action.seat`
     * is perspective-relative ("0 = mine", identical on both real clients —
     * see Game.seatRank's doc comment), so a spectator resolving team from
     * `action.seat` alone collapses both players onto the same seat. The
     * two real players never read this field; they already know who they are.
     *
     * `seq` is the ORIGINATING seat's own monotonic counter (one shared
     * sequence per seat across both action and undo), stamped once at
     * origination and never touched by any relay hop — lets any recipient
     * (another seat, the host relaying onward) notice a skipped number and
     * know immediately something's missing, instead of only ever
     * discovering it indirectly later (a stuck phase, a battle-start hash
     * mismatch). See Game.seedSeqTracking's doc comment for how both sides
     * agree on the starting count after any hydrate/resync.
     */
    | { type: 'action'; round: number; action: Action; side?: 'a' | 'b'; seq: number }
    /** `seat` is unused by classic 1v1 (implicitly "the opponent"); star mode
     *  needs it since more than one remote seat can send an undo. `side` is
     *  the same spectator-only wire tag as on `action` above. `seq` is the
     *  same per-seat monotonic counter `action` uses (see its doc comment). */
    | { type: 'undo'; round: number; seat?: SeatId; side?: 'a' | 'b'; seq: number }
    /** battle playback speed — kept in sync so both players finish together */
    | { type: 'speed'; multiplier: number }
    /** chat: emote or short text — never part of game state. `from` is
     *  required (not just implied by "whoever's on the other end of this
     *  connection") because spectators mean more than one possible sender —
     *  the host relays a spectator's chat to the player link too.
     *  `role: 'system'` is a host-originated announcement (a spectator
     *  joined/left, a seat reconnected) rather than something a person
     *  typed — `name` is the relevant person's name for context, but a
     *  receiver renders it via Hud.addSystemMessage (no sender chip, no
     *  commander-card bubble), not addChat. */
    | { type: 'chat'; item: ChatItem; from: { name: string; role: 'player' | 'spectator' | 'system' } }
    /** dev-only (`?debug`): batched debug events, streamed to whichever
     *  client is the host so `DebugLog.dump()` can print one aggregated,
     *  cross-client timeline — never part of game state, never rendered */
    | { type: 'debugLog'; events: DebugEvent[] }
    /** local battle sim finished — the peer may still be watching theirs
     *  (fast-forward speed is per-client); the next build phase waits for both */
    /** `seat` unused by classic 1v1 (implicitly "the opponent"); star mode's
     *  host needs it to attribute + aggregate across N watchers. `hash` (star
     *  mode only) is this seat's own post-battle stateHash(), riding along
     *  with the existing ack — this is the battle-end sync-barrier
     *  checkpoint's fingerprint, captured before the sim is torn down; see
     *  Game.endBattlePhase/verifyStarSyncBarrier. */
    | { type: 'battleEnd'; round: number; seat?: SeatId; hash?: number }
    /** post-reconnect: "I've finished rebuilding and am about to resume my
     *  clock" — a reloading peer's asset load takes real seconds, so a
     *  survivor that resumed instantly would otherwise burn that time for
     *  nothing; both sides hold until they've traded this */
    | { type: 'ready' }
    /**
     * A player explicitly chose "Quit to menu" mid-match (as opposed to a
     * dropped connection) — sent right before closing, so the recipient(s)
     * can resolve immediately (forfeit win / AI takeover) instead of running
     * the reconnect-grace flow for a connection that's never coming back.
     * Classic 1v1: peer→peer, either direction. Star: guest→host (that
     * seat quit) or host→every guest (the host itself quit, whole match
     * ends — no host migration).
     */
    | { type: 'quit' }
    /**
     * Leaving a match that is over FOR THE SENDER: battle playback speed is per
     * player, so the others may still be watching the final battle. They mark
     * the sender as gone by choice — its link closing is then no drop to wait
     * out (no reconnect pause, no AI takeover), the outcome is already decided —
     * and show "X left the battlefield". Guest → host (relayed with the guest's
     * name to the others); host → every guest with `host: true`.
     */
    | { type: 'farewell'; name?: string; host?: boolean }
    /** spectator's opening handshake, sent immediately on connecting to the
     *  host's dedicated broadcast Peer (never the player link) */
    | { type: 'spectate'; name: string; version: number; contentHash?: string }
    /** host's reply admitting a spectator: everything needed to catch up to
     *  the CURRENT visible state for this spectator's vision policy — see
     *  the unified `matchCatchUp` message below (Phase C,
     *  TEAM_MODES_PLAN.md §3c), which this is now just one `viewer` case of. */
    | { type: 'spectateRejected'; reason: string }
    /** full roster snapshot, broadcast to players + spectators whenever a
     *  spectator joins or leaves */
    | { type: 'roster'; entries: RosterEntry[] }
    /** host pushes an updated vision policy to one spectator */
    | { type: 'visionUpdate'; vision: SpectatorVision }
    /** guest asks host to grant/revoke live deploy vision for a spectator
     *  (guest may only grant its own seat `'b'`) */
    | { type: 'spectateGrant'; spectatorName: string; seat: 'a' | 'b'; grant: boolean }
    // ---- star topology (2v2+, N seats): host-relayed, own message family so
    // the classic 2-seat path above stays completely untouched ------------
    /** guest's opening handshake on connecting to a star (2v2+) room */
    /** `loadout` is the joiner's own talent picks — combat-affecting, so the
     *  host normalizes it and puts it on the roster, which is what actually
     *  distributes it to every client (see CanonicalSeatDef.loadout). */
    | {
          type: 'starJoin';
          name: string;
          version: number;
          contentHash?: string;
          avatar?: string | null;
          loadout?: Loadout;
      }
    /** host's per-recipient match setup: canonical roster + which seat is theirs.
     *  `settings.seats` is unset here — the LOCAL roster is derived per client
     *  via `localizeRoster(roster, yourSide)`, never sent pre-relabeled. */
    | {
          type: 'starSetup';
          version: number;
          contentHash?: string;
          seed: number;
          settings: GameSettings;
          roster: CanonicalSeatDef[];
          yourSeat: SeatId;
          yourSide: 'a' | 'b';
      }
    /** lobby membership, broadcast whenever a seat's controller/name/ready
     *  state changes (a friend joins, an empty seat gets AI-filled at
     *  start, someone (un)readies). `waitForJoined` rides along so a
     *  guest's own roster table can render the same "AI" vs "Waiting…"
     *  prediction the host's does (see renderRosterTable's
     *  guaranteedAiFrom) — it's otherwise host-local UI state. */
    | { type: 'starRoster'; roster: CanonicalSeatDef[]; waitForJoined: number }
    /** Custom Game lobby only: host → every guest whenever the pace/horde/
     *  round-card config changes, so the waiting room can show a live,
     *  read-only preview before the match actually starts (the config
     *  itself is only ever APPLIED host-side, at Start — this is display
     *  only). Never sent for a plain matchmaking room (no config to show). */
    | { type: 'lobbySettings'; config: CustomGameConfig }
    /** Custom Game lobby only: guest → host, toggled by the guest's own
     *  "I'm ready" checkbox. The host is the sole source of truth for
     *  readiness (stored on the guest's own roster entry, see
     *  CanonicalSeatDef.ready) — re-broadcasts as part of the next
     *  starRoster, same as any other roster change. */
    | { type: 'lobbyReady'; ready: boolean }
    /** guest → host: the role this guest asks for in a Year room (null = any) */
    | { type: 'lobbyRole'; role: 'attacker' | 'defender' | null }
    /** guest → host: the army this guest plays (see CanonicalSeatDef.army) */
    | { type: 'lobbyArmy'; army: string }
    /** Custom Game, guest → host: everyone may set the room up, the host only starts it and
     *  kicks. The room's settings as this guest changed them (the host takes them over and
     *  re-broadcasts them; the player count goes by lobbyResize). */
    | { type: 'lobbyEdit'; config: CustomGameConfig }
    /** guest → host: put an AI on an open seat, or open an AI's seat again */
    | { type: 'lobbySeatAi'; seat: SeatId; ai: boolean }
    /** guest → host: an AI seat's strength */
    | { type: 'lobbyAiChips'; seat: SeatId; aiDifficulty?: string }
    /** guest → host: the room grows or shrinks (1v1 ↔ 2v2) */
    | { type: 'lobbyResize'; mode: '1v1' | '2v2' }
    /**
     * The Year's "Rematch, roles swapped": a player → host asks for it; host →
     * everyone: the seats that asked so far. When every connected player has,
     * the host starts the rematch with `starRematch`.
     */
    | { type: 'rematch'; seats?: SeatId[] }
    /** host → guest: the rematch starts — a new match on the same connection */
    | { type: 'starRematch'; seed: number; settings: GameSettings; roster: CanonicalSeatDef[] }
    /**
     * host → guest: the scenario this room plays (null = base game). Sent on
     * join and whenever the host changes it; the guest answers `levelReady`
     * once it is active, fetching the files with `levelRequest` if it doesn't
     * have that content yet (see levelTransfer.ts).
     */
    | {
          type: 'levelOffer';
          level: LevelRef | null;
          chunks: number;
          /** load it, then send your handshake (starJoin / spectate) again — see levelSync.ts */
          gate?: boolean;
      }
    /** guest → host: send chunks `from`… of the offered scenario (a batch at a time) */
    | { type: 'levelRequest'; hash: string; from: number }
    /** host → guest: one piece of the scenario package (base64) */
    | { type: 'levelChunk'; hash: string; index: number; data: string }
    /** guest → host: this scenario is active here (`hash` null = base game), or it could not be loaded */
    | { type: 'levelReady'; hash: string | null; error?: string }
    /** host declines a join (room full, version mismatch) */
    | { type: 'starRejected'; reason: string }
    /** host → each guest once every seat has locked in for the round and the
     *  fog buffers are flushed (guaranteed delivered-before on an ordered
     *  connection, so no separate per-client ack round-trip is needed) */
    | { type: 'starBattleStart'; round: number }
    /** host → every guest: everyone (all human seats) finished watching the
     *  battle — start the next build phase now (fast-forward speed is
     *  per-client, so this needs the same host-arbitrated go-signal as
     *  starBattleStart rather than each client deciding independently) */
    | { type: 'starNextRound'; round: number }
    /** guest → host at a fresh match start: this player's game has loaded (repeated until the go) */
    | { type: 'starLoaded' }
    /** host → every guest: who has loaded so far, of whom the start waits for (the loading bar) */
    | { type: 'starLoadState'; loaded: SeatId[]; expected: SeatId[] }
    /** host → every guest: everyone has loaded (or the wait timed out) — start now, together */
    | { type: 'starAllLoaded' }
    /** every client's battle-start state fingerprint, sent to the host for
     *  N-way comparison. A mismatch is logged AND treated as a resync
     *  trigger for the disagreeing seat(s) — see Game.verifyStarChecks. */
    | { type: 'starCheck'; round: number; seat: SeatId; hash: number }
    /**
     * Host → every connected seat: a seat dropped (`suspended:true`) or
     * every dropped seat has caught up and confirmed ready
     * (`suspended:false`) — broadcast, not just host-local bookkeeping, so
     * every OTHER connected seat (not just the host) pauses/resumes in
     * lockstep too (previously only the host paused; other seats kept
     * ticking through the whole outage, unaware, ending up ahead of the
     * host and the reconnecting seat once it returned — a real 2v2+ gap,
     * never caught by 1v1-only reconnect testing). `target` is the exact
     * point every seat should be at: `phaseRemaining` for `phase:'build'`,
     * `sim.elapsed` for `phase:'battle'` — explicit on both messages (not
     * an implicit "just freeze/unfreeze wherever you are") so a recipient
     * always reconciles to a precise number rather than assuming zero
     * relay latency. Disconnect time is always free: the resume target
     * always equals the pause target, since nothing advances while
     * everyone is correctly paused — this is never used to skip time
     * forward as a fairness penalty. `names`: every currently-pending
     * (dropped, not yet reconnected) seat's name, so a non-host recipient
     * can show the same "<name> disconnected — waiting <time>" notice the
     * host shows, instead of a generic message with no idea who dropped —
     * always sent (empty array on `suspended:false`, unused there).
     * `silent`: true for the sync-barrier checkpoints (see
     * Game.verifyStarSyncBarrier) — every participant self-suspends
     * symmetrically there, so there is nothing to explain; the receiver
     * must NOT call showSuspendNotice()/touch pendingDropNames/
     * suspendDeadline for a silent message, only flip `suspended` itself.
     * Absent or false means today's real-disconnect behavior (the modal
     * "X disconnected" notice). */
    | {
          type: 'starSync';
          suspended: boolean;
          round: number;
          phase: 'build' | 'battle' | 'hpDraw';
          target: number;
          names: string[];
          silent?: boolean;
      }
    /**
     * Guest → host only: this guest's own per-seat `seq` tracking
     * (Game.lastSeqSeen) noticed a gap in relayed action/undo traffic —
     * a message from some seat was skipped or dropped in transit despite
     * the connection staying up. Treated exactly like that guest needing
     * to reconnect (see Game.beginStarSeatSuspend/starSeatReconnected):
     * pause the whole match, resend the full state via `matchCatchUp`,
     * resume once the guest confirms with `ready` — the same recovery
     * path already used for a real drop, not a second mechanism. The
     * host is always the source of truth here: this only fires for a
     * gap in what the HOST relayed, which the host's own log can always
     * answer fully (see Game.onStarMessage's doc comment on the rarer,
     * not-auto-recovered reverse direction). */
    | { type: 'starResyncRequest' }
    /**
     * A guest whose connection to the host dropped, redialing the SAME
     * host peer id with its OWN still-alive Peer object (no page reload —
     * that's a separate, still-unbuilt story for star mode, same as
     * before). `seat` is what it remembers being assigned; the host accepts
     * this only if that seat is currently marked "awaiting reconnect" (see
     * StarHub.dropSeat/reclaimSeat) AND `name` matches that seat's own
     * roster name — `seat` alone is never proof, it's a small guessable
     * integer; `name` is the same identity check `starJoin`'s name-matched
     * reclaim path (findDroppedSeatByName) already requires, closing what
     * was otherwise a strictly weaker, unauthenticated path to the exact
     * same seat hijack.
     */
    | { type: 'starRejoin'; seat: SeatId; name: string; version: number; contentHash?: string }
    /**
     * Phase C (TEAM_MODES_PLAN.md §3c): the ONE catch-up payload for any
     * viewer of this match — a reconnecting/resyncing seat OR a freshly-
     * admitted spectator. Previously two near-identical messages
     * (`starResumeState` for a seat, `spectateAccepted` for a spectator)
     * that happened to carry the exact same envelope (seed/settings/
     * roster/actions/battleElapsed/phaseRemaining/speedMultiplier) with only the
     * viewer-identifying field differing; `viewer` now carries that one
     * real difference explicitly instead of via the message's own type tag.
     * `actions` is vision-filtered by `isRevealable` for the viewer's own
     * policy (same predicate `StarHub.relayBuild`/`SpectatorHub.relayBuild`
     * already use) — shaped like classic 1v1's old 'state' message.
     *
     * `roster` uses `Game.canonicalRosterSnapshot()` — derived directly
     * from `this.seats` (mode-agnostic: works for a classic 1v1 host OR a
     * star host, unlike the old `spectateAccepted`'s `buildRoster()` and
     * `starResumeState`'s star-only `hub.currentRoster()`, which this
     * replaces both of). A spectator's OWN "who else is spectating" view
     * still comes from the separate, ongoing `'roster'` broadcast — this
     * field is only ever the match's actual seat/side assignments.
     *
     * `seed`/`settings`/`roster` are only load-bearing for a COLD
     * reconnect or a fresh spectator join (no local Game object yet to
     * construct from); an in-session redial/resync's Game object already
     * has all of these from its own construction and simply ignores the
     * repeats.
     */
    | {
          type: 'matchCatchUp';
          version: number;
          contentHash?: string;
          seed: number;
          settings: GameSettings;
          roster: CanonicalSeatDef[];
          actions: LoggedAction[];
          battleElapsed: number | null;
          phaseRemaining: number;
          /** battle playback multiplier (same values as `{ type: 'speed' }`) —
           *  rebuilds default to 1× otherwise, so a mid-8× reconnect would
           *  drift from peers that kept the live rate */
          speedMultiplier: number;
          viewer: { kind: 'seat'; seat: SeatId } | { kind: 'spectator'; vision: SpectatorVision };
          /** seat viewers: per seat, the last action/undo seq this seat has (or, for its own
           *  seat, has sent) once `actions` and the backfill behind it are applied — the host's
           *  own counters. Counting the log instead goes wrong after any undo: an undo takes a
           *  seq but removes its action from the log, so every later message looked like a gap
           *  and asked for a resync that reseeded the same wrong count — an endless loop. */
          seqs?: number[];
          /** its side's sealed actions the host could not open yet, in order of arrival */
          seal?: { round: number; entries: SealedEntry[] };
          /** what opens the host side's last commitment, once its battle has begun */
          sealReveal?: { round: number; salt: string };
      }
    /** host declines a starRejoin (seat not actually pending, version
     *  mismatch, or the seat was already reclaimed by a race winner) */
    | { type: 'starRejoinRejected'; reason: string }
    /**
     * Star host → every guest and spectator: `team`'s side has no humans
     * left (its last seat quit — see Game.starForfeit) and forfeits.
     * Deliberately NOT relayed through the ordinary fog/round-gated action
     * relay — a match-ending signal must never sit buffered behind the
     * forfeiting side's own lock-in state or a recipient's currently-
     * displayed round/phase, both of which the normal 'action' relay does.
     */
    | { type: 'starForfeit'; team: Team }
    // ---- sealed deployment (sealedDeploy.ts; GameSettings.sealedDeploy) -----
    /** guest to host: a build message the host stores but cannot read yet; passed on to its ally with its `seat` */
    | { type: 'sealed'; envelope: SealedEnvelope; seat?: SeatId }
    /** host to guest: our side of `round` is locked in: its moves, sealed, and their fingerprint */
    | { type: 'sealLock'; round: number; digest: string; box: string }
    /** host to guest: every seat has locked in, the keys may go out */
    | { type: 'sealAsk'; round: number }
    /** guest to host: the key of its envelopes of `round`, or of its ally's (`seat`) */
    | { type: 'sealKey'; round: number; key: string; seat?: SeatId }
    /** between allies, through the host: a public key, then a secret only the other can open */
    | { type: 'sealHello'; pub: string; seat?: SeatId }
    | { type: 'sealShare'; to: SeatId; box: string; seat?: SeatId }
    /** guest to host, after a reload that lost its secret */
    | { type: 'sealReset'; round: number }
    /** host to guest, at battle start: what opens its box */
    | { type: 'sealReveal'; round: number; salt: string }
    /**
     * App-level liveness check — see {@link watchLiveness}. WebRTC's own
     * 'close'/'error' events fire promptly for an ORDERLY teardown (a
     * reload actively closes the RTCPeerConnection as part of unloading the
     * page) but are NOT a reliable or prompt signal for a hard browser
     * close/crash/cable-pull: nothing tells the other side anything
     * happened, so it can sit indefinitely in whatever state it was
     * already in until the underlying ICE connection eventually times out
     * on its own (inconsistent across browsers, sometimes very slow).
     * `ping`/`pong` is deliberately swallowed at the transport layer
     * (NetSession/StarGuestSession/StarHub, never reaches Game) — it only
     * exists to keep `lastSeenAt` fresh so a real gap can be detected fast
     * and consistently regardless of HOW the peer vanished.
     */
    | { type: 'ping' }
    | { type: 'pong' };

const LIVENESS_PING_MS = 2_000;
// Declaring a connection "dead" here is cheap to get wrong: it only marks
// the seat's conn null and starts the ordinary STAR_RECONNECT_GRACE_MS
// (60s) reconnect window (see StarHub.dropSeat) — the exact same,
// fully-recoverable path a real close/error takes. A false positive (a
// merely-throttled or briefly-hiccuping peer that's still actually there)
// just self-heals once its next ping gets through and it reclaims the
// seat; nothing is lost or destroyed by guessing wrong. That's what makes
// a short timeout safe to use here, unlike a true "give up" deadline.
// Chrome's (and similar browsers') "intensive timer throttling" only
// clamps a hidden tab's timers to once/minute after 5+ continuously
// backgrounded minutes — well past this timeout, so a spectator or
// player briefly alt-tabbing mid-match won't trip it.
const LIVENESS_TIMEOUT_MS = 10_000;

/**
 * Shared app-level connection-liveness watchdog — ping every
 * `LIVENESS_PING_MS`, and if NO traffic (ping, pong, or any real game
 * message — anything counts as "still alive") has arrived for
 * `LIVENESS_TIMEOUT_MS`, fire `onDead` exactly once. Callers still keep
 * their own 'close'/'error' listeners too (an orderly drop should still be
 * as instant as it already is) — this only covers the gap those miss.
 *
 * Exported for net-steam.ts too: this is pure application-layer message
 * traffic, no WebRTC-specific dependency at all, so it's the SAME
 * mechanism for both transports rather than a parallel reimplementation.
 * For Steam specifically it's the PRIMARY disconnect signal, not a
 * fallback — Steam has no per-connection close/error event to fall back
 * from (a drop there only shows up as the lobby losing a member, a
 * coarser and slower signal — see SteamChannel's own doc comment).
 */
export function watchLiveness(
    send: () => void,
    onDead: () => void,
): { markSeen: () => void; stop: () => void } {
    let lastSeenAt = Date.now();
    let lastCheckAt = lastSeenAt;
    let dead = false;
    const pingTimer = setInterval(() => {
        try {
            send();
        } catch {
            // a send failure on an already-broken connection is exactly
            // what this watchdog exists to catch — let the timeout below
            // fire rather than throwing out of a timer callback
        }
    }, LIVENESS_PING_MS);
    const checkTimer = setInterval(() => {
        if (dead) return;
        const now = Date.now();
        // our own timers ran late (this tab froze or was throttled): the messages that came in
        // meanwhile may still wait behind this callback, so the silence says nothing about the peer
        if (now - lastCheckAt > LIVENESS_PING_MS * 3) lastSeenAt = Math.max(lastSeenAt, now);
        lastCheckAt = now;
        if (now - lastSeenAt > LIVENESS_TIMEOUT_MS) {
            dead = true;
            clearInterval(pingTimer);
            clearInterval(checkTimer);
            onDead();
        }
    }, LIVENESS_PING_MS);
    return {
        markSeen: () => {
            lastSeenAt = Date.now();
        },
        stop: () => {
            dead = true;
            clearInterval(pingTimer);
            clearInterval(checkTimer);
        },
    };
}

/**
 * What a spectator may see during the build phase.
 * - `battle`: withhold build actions until both players have locked in
 * - `live`: stream build actions for the listed seats immediately
 *   (`'a'` = host seat, `'b'` = guest seat)
 */
export type SpectatorVision =
    | { mode: 'battle' }
    | { mode: 'live'; seats: Array<'a' | 'b'> };

/**
 * Which of the two host-relay "who sees this build action and when" gates
 * a viewer uses — a real seat (StarHub) or a spectator (SpectatorHub).
 * Both hubs independently implement the same "per-viewer buffer, flush
 * whatever just became revealable, then send-or-buffer this message"
 * shape; `isRevealable` below is the one gate predicate shared between
 * them, so there's a single place that decides visibility instead of two
 * slightly different reimplementations of the same idea.
 *
 * One shape for every viewer, not "seat vs spectator": `ownSides` is the
 * viewer's own side(s) (empty for a spectator — no side of their own),
 * always visible with no lock/grant needed. `granted` is an explicit
 * early-access grant, keyed the same way regardless of viewer kind — today
 * only ever populated for spectators (see SpectatorHub.setSeatLive), but
 * nothing here assumes that; a future grant from one player to another
 * (ally or opponent) is the same shape, same predicate, no new code path.
 */
export interface VisionPolicy {
    ownSides: ReadonlySet<'a' | 'b'>;
    granted: ReadonlySet<'a' | 'b'>;
}

/**
 * Is a build action/undo FROM `fromSide` visible to a viewer with `policy`
 * right now? `sideLocked` is supplied by the caller (Game owns lock-in
 * state; this module only knows connections).
 *
 * Invariant: information only flows to players who can no longer act on
 * it. A seat viewer always sees its own side live; enemy-side builds
 * become visible once the VIEWER's whole side has locked in (2v2: both
 * teammates must End Deployment — `deployReady` / `starSideLocked` — not
 * merely this seat). That is what unlocks the intentional "I locked in
 * first, now watch them decide live" window. Gating on `fromSide` instead
 * would only dump the enemy's finished deploy right before battle.
 *
 * A NEUTRAL viewer (no own side — a true spectator) instead waits for
 * EVERY side to lock before seeing anything ungranted: without that
 * stricter bar, a spectator could relay one side's reveal to the other
 * side while it's still building, a real leak a seat viewer's own gate
 * can't cause. This asymmetry is deliberate and must survive any future
 * refactor of this function.
 */
export function isRevealable(
    policy: VisionPolicy,
    fromSide: 'a' | 'b',
    sideLocked: (side: 'a' | 'b') => boolean,
): boolean {
    if (policy.ownSides.has(fromSide)) return true;
    if (policy.granted.has(fromSide)) return true;
    if (policy.ownSides.size > 0) {
        for (const side of policy.ownSides) {
            if (!sideLocked(side)) return false;
        }
        return true;
    }
    return sideLocked('a') && sideLocked('b');
}

/** VisionPolicy for a real seat viewer — always sees its own side; no
 *  explicit grants exist for seats yet (see isRevealable's doc comment on
 *  why the model allows for it regardless). */
export function seatVisionPolicy(side: 'a' | 'b'): VisionPolicy {
    return { ownSides: new Set([side]), granted: new Set() };
}

/** VisionPolicy for a spectator viewer — no own side; granted sides come
 *  from its own live-vision grant state (SpectatorHub.setSeatLive). */
export function spectatorVisionPolicy(vision: SpectatorVision): VisionPolicy {
    return { ownSides: new Set(), granted: new Set(vision.mode === 'live' ? vision.seats : []) };
}

/**
 * One seat at the match, for roster display. `team` is a plain string (not
 * the current 2-value `Team` union) and `role`/team are already separated —
 * neither should need to change shape when a future multi-player mode adds
 * more than two player seats.
 */
export interface RosterEntry {
    name: string;
    role: 'player' | 'spectator';
    team?: string;
    /** star mode only — lets a receiving client notice a seat got taken
     *  over by AI mid-match (see Game.takeOverSeatWithAi/refreshCommanders)
     *  and update its own commander display accordingly. Classic 1v1 has
     *  no AI-takeover concept (a quit forfeits immediately instead), so its
     *  entries never set this. */
    controller?: 'human' | 'ai';
}

/** the remote player as an Opponent: it acts via received messages, so the
 *  local hooks are all no-ops */
export class NetworkOpponent implements Opponent {
    chooseStarter(): void {}
    onBuildPhase(): void {}
    onRoundCards(): void {}
}

/**
 * What `Game` needs from the star (2v2+) host relay during actual play —
 * lobby-formation concerns (`listen`/`setRosterEntry`/`currentRoster`/
 * `nextOpenSeat`/`peerId`/`onRosterChange`) stay main.ts's concern,
 * operating on the concrete `StarHub` directly before the match starts.
 */
export interface HostHub {
    onMessage: ((seat: SeatId, msg: NetMessage) => void) | null;
    /** grace window elapsed with no reconnect — final, seat is freed */
    onSeatDropped: ((seat: SeatId) => void) | null;
    /** connection just dropped — seat stays reserved, awaiting a
     *  starRejoin within the grace window (see StarHub.dropSeat) */
    onSeatSuspended: ((seat: SeatId) => void) | null;
    /** a previously-suspended seat successfully reclaimed its connection */
    onSeatReconnected: ((seat: SeatId) => void) | null;
    /** a seat that had been permanently handed to AI control (its grace
     *  window fully elapsed, or it explicitly quit) was just reclaimed by
     *  its ORIGINAL human player rejoining under the same name — see
     *  markReclaimable/StarHub's own doc comment on why this is a
     *  separate, later path than onSeatReconnected's in-grace-window case. */
    onSeatReclaimedFromAi: ((seat: SeatId) => void) | null;
    /** dev-only (`?debug`): reclaim/drop/rejoin decisions, routed to the
     *  owning Game's DebugLog — see StarHub's own doc comment */
    onDebugEvent: ((category: string, data?: unknown) => void) | null;
    broadcast(msg: NetMessage, exclude?: SeatId): void;
    send(seat: SeatId, msg: NetMessage): void;
    relayBuild(
        msg: Extract<NetMessage, { type: 'action' | 'undo' }>,
        fromSeat: SeatId,
        sideLocked: (side: 'a' | 'b') => boolean,
    ): void;
    flushAllBuffers(): void;
    /** seeds a reconnecting seat's build backlog directly (bypasses the
     *  live/sideLocked check `relayBuild` applies) — see the concrete
     *  implementations' own doc comments. */
    seedBuildBuffer(seat: SeatId, msg: Extract<NetMessage, { type: 'action' | 'undo' }>): void;
    /**
     * A seat is being sent a matchCatchUp: from now until it answers 'ready',
     * everything relayed to it goes into its buffer. The guest tears down its
     * Game and builds a new one from the snapshot — an action sent in between
     * reached the old, discarded Game and was lost for good (found live: a
     * resync swallowed the host's next two actions, a level-up batch and a
     * spell, and the next battle desynced).
     */
    holdSeat(seat: SeatId): void;
    /** the seat answered 'ready': release its held backlog under the usual fog rule */
    releaseSeat(seat: SeatId, sideLocked: (side: 'a' | 'b') => boolean): void;
    connectedSeats(): SeatId[];
    sideOf(seat: SeatId): 'a' | 'b';
    currentRoster(): CanonicalSeatDef[];
    /** corrects this hub's own roster entry for a seat — needed whenever a
     *  seat's controller changes after the initial join (AI takeover,
     *  AI-fill at match start): nextOpenSeat() reads this hub's roster, not
     *  Game's local seat state, to decide what's available to a new joiner. */
    setRosterEntry(seat: SeatId, entry: CanonicalSeatDef): void;
    /** Lobby only: the room grows or shrinks (1v1 ↔ 2v2) without closing — `next` is the new
     *  roster, `from[i]` the old seat whose connection now holds seat i (null: none). Every
     *  connected seat must have a place in it. */
    reseat(next: CanonicalSeatDef[], from: readonly (SeatId | null)[]): void;
    /** marks a seat as eligible for its ORIGINAL human player (name-matched)
     *  to reclaim from AI control later in the match — call once, right
     *  after handing a seat to AI (see Game.takeOverSeatWithAi). Never set
     *  for a seat that started AI-controlled (2v2ai bot fills): only a real
     *  takeover from a departed human makes a seat reclaimable, so a
     *  stranger's name can never coincidentally "reclaim" a bot. */
    markReclaimable(seat: SeatId): void;
    /** is this seat currently marked reclaimable (see markReclaimable)? —
     *  used by Game.backendRosterSnapshot() to surface it in the room list
     *  as resumable, the same way a mid-grace-window drop already is. */
    isReclaimable(seat: SeatId): boolean;
    close(): void;
    /** lobby roster changed (join, leave, kick, ready) — re-render */
    onRosterChange: (() => void) | null;
    /** accept joiners; see StarHub.listen for the onJoin contract */
    listen(onJoin: (
            name: string,
            build: BuildStamp,
            avatar?: string | null,
            loadout?: Loadout,
            /** Steam: the joiner's account, from the connection itself (never claimed) */
            steamId64?: string,
        ) => SeatId | { reject: string }): void;
    /** first seat still free for a human, or null when the room is full */
    nextOpenSeat(): SeatId | null;
    kickSeat(seat: SeatId): void;
    /** stop advertising the room; the hub itself stays alive for the match */
    leaveLobby(): void;
}

/**
 * Host-side only, for 2v2+ "star" rooms (settings.seats.length > 2): one
 * Peer accepting a connection per REMOTE seat-holding guest (never between
 * guests — that's the whole point of the star: guests keep the exact same
 * single-connection shape they already have for 1v1, only the HOST's side
 * fans out). Deliberately parallel to `SpectatorHub`'s proven pattern
 * (per-viewer buffer, vision-filtered relay) rather than a new design —
 * lower risk than inventing a mesh from scratch. Pure relay: it knows
 * connections, seats and sides, but NOT game rules — gating/AI/dispatch
 * all stay in `Game`, exactly like `NetSession` today.
 *
 * Trust note: the host sees every guest's traffic in cleartext (listen-
 * server model) — a deliberate, documented v1 tradeoff over a full mesh,
 * acceptable for friend games. See TEAM_MODES_PLAN.md §3.
 */
export class StarHub implements HostHub {
    // conn: null means the seat is reserved but currently disconnected —
    // awaiting a starRejoin within its grace window (see dropSeat). Kept in
    // the map (not deleted) so nextOpenSeat still treats it as occupied,
    // not up for grabs by a brand new joiner.
    private readonly bySeat = new Map<
        SeatId,
        {
            conn: DataConnection | null;
            buffer: NetMessage[];
            liveness: { markSeen: () => void; stop: () => void } | null;
        }
    >();
    private readonly reconnectTimers = new Map<SeatId, ReturnType<typeof setTimeout>>();
    /** seats handed to AI control (see Game.takeOverSeatWithAi) whose
     *  ORIGINAL human player may still reclaim them later, by rejoining
     *  under the same name — see markReclaimable/findReclaimableSeatByName.
     *  Deliberately separate from `bySeat`'s conn:null grace-window
     *  reservation: this has no deadline and survives long after that
     *  window (and the seat's `bySeat` entry) is gone. */
    private readonly reclaimableSeats = new Set<SeatId>();
    private roster: CanonicalSeatDef[];
    /** true until leaveLobby() is called — see dropSeat's own doc comment
     *  on why a lobby-phase drop skips the reconnect grace window. */
    private inLobby = true;

    /** call once ownership of this hub passes to the running Game (see
     *  main.ts's startStarMatch/startSteamStarMatch) — from here on, a
     *  drop gets the normal reconnect-grace-window treatment instead of
     *  an immediate reset. */
    leaveLobby(): void {
        this.inLobby = false;
    }

    /** fired whenever a guest joins/leaves before match start (lobby display) */
    onRosterChange: (() => void) | null = null;
    /** fired once a connected guest sends a message post-setup (actions, chat, etc.) */
    onMessage: ((seat: SeatId, msg: NetMessage) => void) | null = null;
    /** grace window elapsed with no reconnect — final, seat is freed */
    onSeatDropped: ((seat: SeatId) => void) | null = null;
    /** connection just dropped — seat stays reserved, awaiting a
     *  starRejoin within the grace window */
    onSeatSuspended: ((seat: SeatId) => void) | null = null;
    /** a previously-suspended seat successfully reclaimed its connection */
    onSeatReconnected: ((seat: SeatId) => void) | null = null;
    /** a seat that had been fully handed to AI control was just reclaimed
     *  by its original human player rejoining under the same name */
    onSeatReclaimedFromAi: ((seat: SeatId) => void) | null = null;
    /** dev-only (`?debug`): routes reclaim/drop/rejoin decisions through the
     *  owning Game's DebugLog, same pattern as SpectatorHub's constructor-
     *  injected one — set post-construction here since Game doesn't exist
     *  yet when StarHub.open() runs (see wireStar) */
    onDebugEvent: ((category: string, data?: unknown) => void) | null = null;

    private constructor(
        private readonly peer: Peer,
        initialRoster: CanonicalSeatDef[],
    ) {
        this.roster = initialRoster;
    }

    static async open(initialRoster: CanonicalSeatDef[], id?: string): Promise<StarHub> {
        const peer = await openPeer(id);
        return new StarHub(peer, initialRoster);
    }

    get peerId(): string {
        return this.peer.id;
    }

    currentRoster(): CanonicalSeatDef[] {
        return this.roster;
    }

    sideOf(seat: SeatId): 'a' | 'b' {
        return this.roster[seat]?.side ?? 'a';
    }

    /** the next open (human, unfilled) seat in canonical order, or null if full */
    nextOpenSeat(): SeatId | null {
        for (let i = 1; i < this.roster.length; i++) {
            // seat 0 is always the host itself
            if (this.roster[i]!.controller === 'human' && !this.bySeat.has(i)) return i;
        }
        return null;
    }

    /**
     * Accepts connections until every human seat is filled or the host
     * starts early (remaining open seats get AI-filled by the caller).
     * `onJoin` may reject (room full, version mismatch) before `admit`.
     * Also accepts `starRejoin` from a previously-connected seat trying to
     * reclaim its (still-reserved, see dropSeat) slot after a drop — that
     * path never calls `onJoin` at all, since it isn't a new join.
     */
    /**
     * `onJoin` decides only *whether* and *where* a joiner sits: it returns a
     * seat, or `{ reject }` and the hub sends starRejected and closes. The
     * connection handle is deliberately not passed — that is what kept this
     * signature transport-specific, and forced the menu to carry a second copy
     * of the whole lobby wiring for Steam.
     */
    listen(onJoin: (
            name: string,
            build: BuildStamp,
            avatar?: string | null,
            loadout?: Loadout,
        ) => SeatId | { reject: string }): void {
        this.peer.on('connection', (conn) => {
            conn.on('open', () => {
                // A connection that opens but never sends its handshake
                // ('starJoin'/'starRejoin') — a hung/stale client, or one
                // that simply never bothers — used to sit here forever:
                // never added to bySeat (doesn't count against capacity)
                // but the underlying RTCPeerConnection/listeners never got
                // cleaned up either, since nothing ever timed it out.
                const handshakeTimeout = setTimeout(() => {
                    conn.off('data', onData);
                    conn.close();
                }, CONNECT_TIMEOUT_MS);
                conn.on('close', () => clearTimeout(handshakeTimeout));
                conn.on('error', () => clearTimeout(handshakeTimeout));
                let gateTimeout: ReturnType<typeof setTimeout> | null = null;
                conn.on('close', () => gateTimeout !== null && clearTimeout(gateTimeout));
                const onData = (data: unknown) => {
                    clearTimeout(handshakeTimeout);
                    const msg = data as NetMessage;
                    // A player coming back into the running match with our base
                    // content but not its scenario (a reload): hand the scenario
                    // over and wait for the handshake to arrive again.
                    if (answerLevelMessage(msg, (m) => conn.send(m))) return;
                    if (this.needsMatchLevel(msg)) {
                        conn.send(matchLevelOffer());
                        gateTimeout ??= setTimeout(() => {
                            conn.off('data', onData);
                            conn.close();
                        }, LEVEL_GATE_TIMEOUT_MS);
                        return;
                    }
                    if (gateTimeout !== null) clearTimeout(gateTimeout);
                    if (msg.type === 'starRejoin') {
                        conn.off('data', onData);
                        // `seat` alone is never proof of identity — a small
                        // guessable integer anyone could send during another
                        // player's reconnect grace window — so this also
                        // requires `name` to match that seat's own roster
                        // entry, the same identity check the name-matched
                        // starJoin reclaim path below already requires.
                        const accepted =
                            isSameBuild(msg) &&
                            this.roster[msg.seat]?.name === msg.name &&
                            this.reclaimSeat(msg.seat, conn);
                        this.onDebugEvent?.('star.rejoinAttempt', {
                            seat: msg.seat,
                            name: msg.name,
                            theirVersion: msg.version,
                            theirContent: msg.contentHash,
                            ourVersion: GAME_VERSION,
                            accepted,
                        });
                        if (!accepted) {
                            conn.send({
                                type: 'starRejoinRejected',
                                reason: t('menu:versionMismatchRejoin'),
                            });
                            conn.close();
                        }
                        return;
                    }
                    if (msg.type !== 'starJoin') {
                        conn.close();
                        return;
                    }
                    conn.off('data', onData);
                    // A returning player whose OWN Game object is gone
                    // (thrown back to the main menu, not an in-session
                    // redial — that uses 'starRejoin' with a remembered
                    // seat number instead) looks exactly like a fresh join
                    // on the wire. Match by name against any currently-
                    // dropped seat before treating it as one, reusing the
                    // same reclaim path (and grace window) as an explicit
                    // starRejoin.
                    const droppedSeat = this.findDroppedSeatByName(msg.name);
                    if (droppedSeat !== null) {
                        const accepted = isSameBuild(msg) && this.reclaimSeat(droppedSeat, conn);
                        this.onDebugEvent?.('star.nameMatchedRejoinAttempt', {
                            name: msg.name,
                            seat: droppedSeat,
                            theirVersion: msg.version,
                            theirContent: msg.contentHash,
                            ourVersion: GAME_VERSION,
                            accepted,
                        });
                        if (!accepted) {
                            conn.send({
                                type: 'starRejoinRejected',
                                reason: t('menu:versionMismatchRejoin'),
                            });
                            conn.close();
                        }
                        return;
                    }
                    // checked AFTER the grace-window case above — genuinely
                    // mutually exclusive, not just in the common case: a
                    // seat leaves `bySeat` entirely once it's handed to AI
                    // (see dropSeat's own reclaimableSeats check, which
                    // proactively clears a stale bySeat entry instead of
                    // starting a pointless second grace window for a seat
                    // that's already been resolved — found via the voluntary
                    // -quit path, where takeOverSeatWithAi/markReclaimable
                    // run WHILE the seat's connection is still technically
                    // open for a moment). Name-matched only, same integrity
                    // guarantee as the grace-window path above — never falls
                    // through to nextOpenSeat()/onJoin, so a stranger can
                    // never claim an AI-controlled seat.
                    const reclaimableSeat = this.findReclaimableSeatByName(msg.name);
                    if (reclaimableSeat !== null) {
                        if (!isSameBuild(msg)) {
                            this.onDebugEvent?.('star.aiReclaimAttempt', {
                                name: msg.name,
                                seat: reclaimableSeat,
                                theirVersion: msg.version,
                            theirContent: msg.contentHash,
                                ourVersion: GAME_VERSION,
                                accepted: false,
                            });
                            conn.send({ type: 'starRejoinRejected', reason: t('menu:versionMismatchShort') });
                            conn.close();
                            return;
                        }
                        this.reclaimableSeats.delete(reclaimableSeat);
                        this.bySeat.set(reclaimableSeat, { conn, buffer: [], liveness: null });
                        this.wireSeatConn(reclaimableSeat, conn);
                        const entry = this.roster[reclaimableSeat];
                        if (entry) this.setRosterEntry(reclaimableSeat, { ...entry, controller: 'human' });
                        this.onDebugEvent?.('star.aiReclaimAttempt', {
                            name: msg.name,
                            seat: reclaimableSeat,
                            theirVersion: msg.version,
                            theirContent: msg.contentHash,
                            ourVersion: GAME_VERSION,
                            accepted: true,
                        });
                        this.onSeatReclaimedFromAi?.(reclaimableSeat);
                        this.onRosterChange?.();
                        return;
                    }
                    const decision = onJoin(msg.name, msg, msg.avatar, msg.loadout);
                    if (typeof decision !== 'number') {
                        conn.send({ type: 'starRejected', reason: decision.reject });
                        conn.close();
                        return;
                    }
                    const seat = decision;
                    this.bySeat.set(seat, { conn, buffer: [], liveness: null });
                    this.wireSeatConn(seat, conn);
                    this.onRosterChange?.();
                };
                conn.on('data', onData);
            });
        });
    }

    /**
     * A seat reclaim (rejoin, dropped or AI-held seat by name) from a peer
     * with our base content but not the running match's scenario — it gets
     * the scenario first. A fresh lobby join is never gated here: the lobby
     * hands the room's scenario over after seating (`levelOffer`).
     */
    private needsMatchLevel(msg: NetMessage): boolean {
        if (msg.type !== 'starRejoin' && msg.type !== 'starJoin') return false;
        if (isSameBuild(msg) || !isSameBaseBuild(msg)) return false;
        return (
            msg.type === 'starRejoin' ||
            this.findDroppedSeatByName(msg.name) !== null ||
            this.findReclaimableSeatByName(msg.name) !== null
        );
    }

    /**
     * A previously-connected seat's connection just came back — swap the
     * dead connection out for the new one and cancel its grace timer.
     * Returns false if this seat isn't actually pending (already gone,
     * never existed, or a race already reclaimed it), in which case the
     * caller must reject the attempt rather than silently no-op.
     */
    private reclaimSeat(seat: SeatId, conn: DataConnection): boolean {
        const viewer = this.bySeat.get(seat);
        if (!viewer || viewer.conn !== null) return false;
        const timer = this.reconnectTimers.get(seat);
        if (timer !== undefined) {
            clearTimeout(timer);
            this.reconnectTimers.delete(seat);
        }
        viewer.conn = conn;
        this.wireSeatConn(seat, conn);
        this.onSeatReconnected?.(seat);
        this.onRosterChange?.();
        return true;
    }

    /**
     * Host explicitly removes a still-joined seat before the match has
     * started — a lobby-only concept, distinct from a genuine disconnect:
     * no grace window, no reconnect offer, the seat's roster entry resets
     * straight back to an open "Waiting…" slot so nextOpenSeat() can
     * offer it to the next comer immediately. Only meaningful pre-match
     * (before Game exists to take over onSeatSuspended/onSeatDropped) —
     * the lobby UI is the only caller and never exposes this once a match
     * is running.
     */
    kickSeat(seat: SeatId): void {
        if (seat === 0) return; // the host can't kick themselves
        this.resetSeatToOpen(seat, t('menu:kickedByHost'));
    }

    /** shared by kickSeat and dropSeat's lobby-phase branch: closes
     *  whatever connection this seat still has (if `rejectReason` is set,
     *  tells it why first — omitted for a drop that's already gone, there's
     *  nothing left to tell), forgets the seat entirely (no grace-window
     *  reservation), and resets its roster entry back to an open
     *  "Waiting…" slot so nextOpenSeat() offers it to the next comer. */
    private resetSeatToOpen(seat: SeatId, rejectReason?: string): void {
        const viewer = this.bySeat.get(seat);
        if (!viewer) return;
        const timer = this.reconnectTimers.get(seat);
        if (timer !== undefined) {
            clearTimeout(timer);
            this.reconnectTimers.delete(seat);
        }
        viewer.liveness?.stop();
        if (viewer.conn && rejectReason) {
            viewer.conn.send({ type: 'starRejected', reason: rejectReason });
            viewer.conn.close();
        } else {
            viewer.conn?.close();
        }
        this.bySeat.delete(seat);
        const entry = this.roster[seat];
        if (entry) this.setRosterEntry(seat, { side: entry.side, controller: 'human', name: 'Waiting…' });
        this.onRosterChange?.();
    }

    /** shared per-seat connection wiring — used for both a fresh join and a
     *  successful reclaim. Intercepts ping/pong (see watchLiveness) before
     *  anything reaches `onMessage`, and starts this seat's own liveness
     *  watchdog so a hard client-side close/crash is detected as fast and
     *  reliably as an orderly one, instead of depending on however promptly
     *  the browser/OS happens to tear down the underlying connection. */
    private wireSeatConn(seat: SeatId, conn: DataConnection): void {
        // the seat this connection holds NOW — a lobby that grows or shrinks (reseat) moves it
        const at = (): SeatId => {
            for (const [s, v] of this.bySeat) if (v.conn === conn) return s;
            return seat;
        };
        const viewer = this.bySeat.get(seat);
        viewer?.liveness?.stop(); // replacing a reclaimed connection's own prior watchdog
        const connTag = `${conn.peer}/${conn.connectionId ?? '?'}`;
        this.onDebugEvent?.('star.seatConnWired', { seat: at(), connTag });
        conn.on('data', (d) => {
            const msg = d as NetMessage;
            this.bySeat.get(at())?.liveness?.markSeen();
            if (msg.type === 'ping') {
                conn.send({ type: 'pong' });
                return;
            }
            if (msg.type === 'pong') return;
            this.onMessage?.(at(), msg);
        });
        // Guard against a STALE event from a superseded connection: the
        // previous connection for this seat (e.g. an abruptly-closed tab)
        // can fire its own late 'close'/'error' well after the app already
        // gave up on it via the liveness watchdog — WebRTC's own ICE
        // teardown has no fixed deadline and can take far longer than our
        // 10s ping timeout. Without this check, that delayed event would
        // tear down a BRAND NEW connection wired in the meantime for the
        // same seat (confirmed live: a successful reclaim's fresh
        // connection dropped 5ms after being accepted, from exactly this).
        conn.on('close', () => {
            const isCurrent = this.bySeat.get(at())?.conn === conn;
            this.onDebugEvent?.('star.seatConnClose', { seat: at(), connTag, isCurrent });
            if (isCurrent) this.dropSeat(at());
        });
        conn.on('error', (err) => {
            const isCurrent = this.bySeat.get(at())?.conn === conn;
            this.onDebugEvent?.('star.seatConnError', {
                seat: at(),
                connTag,
                isCurrent,
                type: (err as { type?: string }).type,
                message: err instanceof Error ? err.message : String(err),
            });
            if (isCurrent) this.dropSeat(at());
        });
        if (viewer) {
            viewer.liveness = watchLiveness(
                () => conn.send({ type: 'ping' }),
                () => this.dropSeat(at()),
            );
        }
    }

    /** call once a joining connection is accepted, before/with `starSetup` */
    setRosterEntry(seat: SeatId, entry: CanonicalSeatDef): void {
        this.roster = this.roster.map((s, i) => (i === seat ? entry : s));
    }

    reseat(next: CanonicalSeatDef[], from: readonly (SeatId | null)[]): void {
        if (!this.inLobby) return;
        const held = new Map(this.bySeat);
        this.bySeat.clear();
        from.forEach((old, seat) => {
            const viewer = old === null ? undefined : held.get(old);
            if (viewer) this.bySeat.set(seat, viewer);
        });
        this.roster = next;
    }

    /** a currently-dropped (conn: null, still within its grace window) seat
     *  whose roster name matches — lets a returning player reclaim purely
     *  by identity, with no memory of their own seat number (see the
     *  'starJoin' branch of listen() for why that matters). */
    private findDroppedSeatByName(name: string): SeatId | null {
        for (const [seat, viewer] of this.bySeat) {
            if (viewer.conn !== null) continue;
            if (this.roster[seat]?.name === name) return seat;
        }
        return null;
    }

    markReclaimable(seat: SeatId): void {
        this.reclaimableSeats.add(seat);
    }

    isReclaimable(seat: SeatId): boolean {
        return this.reclaimableSeats.has(seat);
    }

    /** a seat handed to AI control (see markReclaimable) whose roster name
     *  matches — the AI-takeover counterpart of findDroppedSeatByName,
     *  checked separately (and AFTER) since it has no grace-window deadline
     *  and the seat is no longer in `bySeat` at all by the time this can
     *  match. */
    private findReclaimableSeatByName(name: string): SeatId | null {
        for (const seat of this.reclaimableSeats) {
            if (this.roster[seat]?.name === name) return seat;
        }
        return null;
    }

    /**
     * A seat's connection just closed/errored. Doesn't free the seat
     * immediately — keeps it reserved (conn: null) for STAR_RECONNECT_GRACE_MS,
     * awaiting a starRejoin, before giving up for good. A stale event for
     * an already-handled drop (e.g. both 'close' and 'error' firing for
     * the same connection) or a seat that already reclaimed itself is a
     * safe no-op (viewer.conn !== null check below).
     *
     * That grace window only applies once a real match is running,
     * though (see `inLobby`/`leaveLobby`) — during the lobby, a drop
     * (whether a deliberate Cancel or a genuine connection loss) resets
     * the seat immediately instead. There's no match progress to protect
     * yet, and critically, nothing would ever RESOLVE a lobby-phase grace
     * window on its own: onSeatSuspended/onSeatDropped aren't wired up
     * until Game's own wireStar() runs at match start, so without this
     * branch a cancelled lobby guest's seat stayed "filled" with their
     * stale name forever (found live: host still showed a guest in the
     * roster table after that guest clicked Cancel).
     */
    private dropSeat(seat: SeatId): void {
        const viewer = this.bySeat.get(seat);
        if (!viewer || viewer.conn === null) return;
        this.onDebugEvent?.('star.dropSeat', {
            seat,
            alreadyReclaimable: this.reclaimableSeats.has(seat),
            inLobby: this.inLobby,
        });
        if (this.reclaimableSeats.has(seat)) {
            // this seat was already fully resolved to AI control BEFORE this
            // connection's close/error event fired — a voluntary quit
            // (handleSeatQuit) runs takeOverSeatWithAi/markReclaimable
            // synchronously, while the connection is still technically open
            // for a moment. Starting a fresh grace-window reservation here
            // would leave a stale bySeat entry that findDroppedSeatByName
            // could match AHEAD of the (correct) AI-reclaim path on a later
            // rejoin — silently reconnecting the old connection without
            // ever reversing the takeover. Just clear it and let
            // reclaimableSeats stay the sole source of truth for this seat.
            viewer.liveness?.stop();
            this.bySeat.delete(seat);
            this.onRosterChange?.();
            return;
        }
        if (this.inLobby) {
            this.resetSeatToOpen(seat);
            return;
        }
        viewer.conn = null;
        viewer.liveness?.stop();
        viewer.liveness = null;
        // the live-relay buffer is moot now — a successful reclaim gets a
        // fresh, authoritative matchCatchUp instead (see Game's
        // onSeatReconnected), so stale buffered entries would only risk
        // double-delivery once StarHub.relayBuild resumes flushing to them
        viewer.buffer.length = 0;
        // a reclaim sends a fresh matchCatchUp and holds the seat again
        this.heldSeats.delete(seat);
        this.onSeatSuspended?.(seat);
        this.onRosterChange?.();
        const timer = setTimeout(() => {
            this.reconnectTimers.delete(seat);
            if (this.bySeat.get(seat)?.conn !== null) {
                this.onDebugEvent?.('star.graceWindowElapsed', { seat, reclaimedInMeantime: true });
                return;
            }
            this.onDebugEvent?.('star.graceWindowElapsed', { seat, reclaimedInMeantime: false });
            this.bySeat.delete(seat);
            this.onSeatDropped?.(seat);
            this.onRosterChange?.();
        }, STAR_RECONNECT_GRACE_MS);
        this.reconnectTimers.set(seat, timer);
    }

    send(seat: SeatId, msg: NetMessage): void {
        this.bySeat.get(seat)?.conn?.send(msg);
    }

    /** every connected guest (not the host's own seat(s)); `exclude` skips
     *  one seat — used when relaying a message THAT seat just sent, so it
     *  doesn't get echoed back to its own sender */
    broadcast(msg: NetMessage, exclude?: SeatId): void {
        for (const [seat, { conn }] of this.bySeat) {
            if (seat === exclude || !conn) continue;
            conn.send(msg);
        }
    }

    /**
     * Vision-filtered relay of one build-phase action/undo: live to every
     * ally (same side) recipient immediately; buffered per-recipient for
     * enemy-side recipients until that recipient's own side has locked in
     * (`isRevealable` — see its doc comment), at which point that
     * recipient's WHOLE buffer flushes and further enemy traffic streams
     * live. Only one enemy side exists per recipient (Tier 1, sides stay
     * binary).
     *
     * The locking seat itself is excluded from receiving its own
     * `endDeployment` echo, but MUST still get its enemy backlog flushed
     * the moment its side locks — otherwise a guest who locked in would
     * never see the buffered enemy deploy (host applies those locally
     * without buffering; only remote seats hold a per-recipient buffer).
     */
    relayBuild(
        msg: Extract<NetMessage, { type: 'action' | 'undo' }>,
        fromSeat: SeatId,
        sideLocked: (side: 'a' | 'b') => boolean,
    ): void {
        const fromSide = this.sideOf(fromSeat);
        for (const [seat, viewer] of this.bySeat) {
            // a currently-disconnected recipient gets fully caught up via
            // matchCatchUp on reconnect instead — nothing useful to buffer
            if (!viewer.conn) continue;
            // mid catch-up: hold everything until its new Game says 'ready' (see holdSeat)
            if (this.heldSeats.has(seat)) {
                if (seat !== fromSeat) viewer.buffer.push(msg);
                continue;
            }
            const policy = seatVisionPolicy(this.sideOf(seat));
            // flush anything this viewer just became entitled to (typically:
            // their side locked in and the enemy backlog can stream now),
            // even when they are the sender of `msg` and must not be echoed
            if (
                viewer.buffer.length > 0 &&
                [...policy.ownSides].every((side) => sideLocked(side))
            ) {
                for (const buffered of viewer.buffer) viewer.conn.send(buffered);
                viewer.buffer.length = 0;
            }
            if (seat === fromSeat) continue;
            if (isRevealable(policy, fromSide, sideLocked)) {
                viewer.conn.send(msg);
            } else {
                viewer.buffer.push(msg);
            }
        }
    }

    /**
     * Seeds a reconnecting seat's build backlog directly, bypassing
     * {@link relayBuild}'s live/sideLocked check — the seat-side mirror of
     * `SpectatorHub.seedBuildBuffer`. Used to backfill this-round enemy
     * actions that were excluded from the seat's initial `matchCatchUp`
     * snapshot because they weren't revealable YET (this seat's own side
     * hadn't locked in when it reconnected — see
     * `Game.excludedActionsForSeatResume`'s own doc comment for why this is
     * needed: `dropSeat` clears this seat's buffer on disconnect, and
     * nothing lived to relay these while the connection was down, so
     * without an explicit backfill they're lost forever the moment they DO
     * become revealable). Flushes naturally at the next reveal, exactly
     * like a spectator's seeded backlog: this round's own-side lock-in
     * (`relayBuild`'s inline flush) or battle start (`flushAllBuffers`).
     */
    seedBuildBuffer(seat: SeatId, msg: Extract<NetMessage, { type: 'action' | 'undo' }>): void {
        this.bySeat.get(seat)?.buffer.push(msg);
    }

    /** seats mid catch-up — see {@link HostHub.holdSeat} */
    private readonly heldSeats = new Set<SeatId>();

    holdSeat(seat: SeatId): void {
        this.heldSeats.add(seat);
        // the catch-up about to go out covers everything until now — in its snapshot, or in the
        // backfill seeded behind it (seedBuildBuffer). A fogged backlog still waiting here would
        // reach the rebuilt Game a second time (a resync without a drop keeps it otherwise).
        const viewer = this.bySeat.get(seat);
        if (viewer) viewer.buffer.length = 0;
    }

    releaseSeat(seat: SeatId, sideLocked: (side: 'a' | 'b') => boolean): void {
        if (!this.heldSeats.delete(seat)) return;
        const viewer = this.bySeat.get(seat);
        if (!viewer?.conn || viewer.buffer.length === 0) return;
        // what is revealable now goes out at once; a fogged tail waits for the
        // usual reveal (this side's lock-in, or battle start) — same rule as relayBuild
        const policy = seatVisionPolicy(this.sideOf(seat));
        if ([...policy.ownSides].every((side) => sideLocked(side))) {
            for (const buffered of viewer.buffer) viewer.conn.send(buffered);
            viewer.buffer.length = 0;
        }
    }

    /** force-flush every recipient's buffer (all sides now locked) */
    flushAllBuffers(): void {
        for (const [seat, viewer] of this.bySeat) {
            if (!viewer.conn) continue;
            if (this.heldSeats.has(seat)) continue; // released on its 'ready'
            for (const buffered of viewer.buffer) viewer.conn.send(buffered);
            viewer.buffer.length = 0;
        }
    }

    /** connected AND currently reachable — excludes a seat mid-reconnect-gap */
    connectedSeats(): SeatId[] {
        return [...this.bySeat.entries()].filter(([, v]) => v.conn !== null).map(([seat]) => seat);
    }

    close(): void {
        for (const timer of this.reconnectTimers.values()) clearTimeout(timer);
        this.reconnectTimers.clear();
        // resetSeatToOpen/dropSeat (the per-seat teardown paths) already
        // correctly stop each seat's liveness watchdog before discarding it
        // — this bulk teardown skipped that, same gap as SpectatorHub.close().
        for (const { conn, liveness } of this.bySeat.values()) {
            liveness?.stop();
            conn?.close();
        }
        this.bySeat.clear();
        this.peer.destroy();
    }
}

/** What `Game` needs from a star guest connection during actual play. */
export interface GuestSession {
    /** a correspondence match: there is no live host to call back after a reload */
    readonly hostless?: boolean;
    /** the AI seats this client plays, there being no live host to do it */
    readonly aiSeats?: readonly SeatId[];
    onClose: (() => void) | null;
    attach(handler: (msg: NetMessage) => void): void;
    send(msg: NetMessage): void;
    once(): Promise<NetMessage>;
    close(): void;
    redial(mySeat: SeatId, signal: AbortSignal, delayMs?: number): Promise<GuestSession>;
}

/**
 * Guest side of a star (2v2+) room: a single connection to the host,
 * shaped like `NetSession` (attach/send/once) but without the host/guest
 * role split — a star guest never accepts inbound connections itself.
 */
export class StarGuestSession implements GuestSession {
    onClose: (() => void) | null = null;
    private handler: ((msg: NetMessage) => void) | null = null;
    private readonly backlog: NetMessage[] = [];
    private closed = false;
    // `peer` is shared and reused across every redial (see redial() below) —
    // a per-session peer.on('error', ...) that's never removed stacks one
    // more listener onto that same long-lived Peer every reconnect cycle.
    // Bound once so both fireClose() and discard()/close() can remove this
    // EXACT listener instance.
    private readonly onPeerError = (e: unknown) => {
        if (!isSignalingError(e)) this.fireClose();
    };
    private readonly liveness: { markSeen: () => void; stop: () => void };

    constructor(
        private readonly peer: Peer,
        private readonly conn: DataConnection,
    ) {
        conn.on('data', (data) => {
            const msg = data as NetMessage;
            this.liveness.markSeen();
            if (msg.type === 'ping') {
                conn.send({ type: 'pong' });
                return;
            }
            if (msg.type === 'pong') return;
            if (this.handler) this.handler(msg);
            else this.backlog.push(msg);
        });
        conn.on('close', () => this.fireClose());
        conn.on('error', () => this.fireClose());
        peer.on('error', this.onPeerError);
        this.liveness = watchLiveness(() => conn.send({ type: 'ping' }), () => this.fireClose());
    }

    private fireClose(): void {
        if (this.closed) return;
        this.closed = true;
        this.liveness.stop();
        this.peer.off('error', this.onPeerError);
        this.onClose?.();
    }

    attach(handler: (msg: NetMessage) => void): void {
        this.handler = handler;
        while (this.backlog.length > 0) handler(this.backlog.shift()!);
    }

    send(msg: NetMessage): void {
        this.conn.send(msg);
    }

    once(): Promise<NetMessage> {
        return new Promise((resolve) => {
            if (this.backlog.length > 0) {
                resolve(this.backlog.shift()!);
                return;
            }
            this.handler = (msg) => {
                this.handler = null;
                resolve(msg);
            };
        });
    }

    close(): void {
        this.onClose = null;
        this.closed = true;
        this.liveness.stop();
        this.peer.off('error', this.onPeerError);
        this.conn.close();
        this.peer.destroy();
    }

    /**
     * Redials the SAME host peer id with our OWN still-alive Peer object —
     * an in-session reconnect after a dropped connection, never a full page
     * reload (that's a separate, still-unbuilt story for star mode, same
     * as before this). Retries until `signal` aborts (caller's grace
     * window owns that). Sends `starRejoin` as soon as the raw connection
     * opens and returns a fresh `StarGuestSession` wrapping it — whether
     * the host actually ACCEPTS the rejoin (vs. `starRejoinRejected`, e.g.
     * the grace window already elapsed on their end) is the caller's own
     * `.once()` to interpret, same as `joinStarRoom`'s initial `starJoin`.
     */
    async redial(mySeat: SeatId, signal: AbortSignal, delayMs = 3000): Promise<StarGuestSession> {
        const hostId = this.conn.peer;
        for (;;) {
            if (signal.aborted) throw new DOMException('Aborted', 'AbortError');
            try {
                const conn = await connectRawTo(this.peer, hostId, signal);
                conn.send({ type: 'starRejoin', seat: mySeat, name: getPlayerName(), version: GAME_VERSION, contentHash: currentContentHash() });
                return new StarGuestSession(this.peer, conn);
            } catch (e) {
                if (e instanceof DOMException && e.name === 'AbortError') throw e;
                await delay(delayMs, signal);
            }
        }
    }
}

/** Like `connectTo`, but returns the raw connection instead of a `NetSession`
 *  — used by star mode's own handshake shapes (starJoin/starRejoin), which
 *  aren't NetSession's hello/setup protocol. */
function connectRawTo(peer: Peer, remoteId: string, signal?: AbortSignal): Promise<DataConnection> {
    return new Promise((resolve, reject) => {
        if (signal?.aborted) {
            reject(new DOMException('Aborted', 'AbortError'));
            return;
        }
        // a timed-out/aborted/errored attempt still holds a live
        // RTCPeerConnection underneath — must be explicitly closed or it
        // leaks for the rest of the tab's life. A retry loop (redial())
        // calling this repeatedly without this leaked one dangling
        // RTCPeerConnection per failed attempt, eventually hitting the
        // browser's hard cap on concurrent/cumulative peer connections.
        // `peer` itself is shared and long-lived across every retry, so its
        // own 'error' listener must be torn down on every settle path too —
        // otherwise each retry stacks another one for the rest of the tab's
        // life (a leaked listener, not a connection, but the same species
        // of bug).
        let settled = false;
        const cleanup = () => {
            clearTimeout(timer);
            signal?.removeEventListener('abort', onAbort);
            peer.off('error', onPeerError);
        };
        const timer = setTimeout(() => {
            if (settled) return;
            settled = true;
            cleanup();
            conn.close();
            reject(new Error('Room not found or host offline'));
        }, CONNECT_TIMEOUT_MS);
        const onAbort = () => {
            if (settled) return;
            settled = true;
            cleanup();
            conn.close();
            reject(new DOMException('Aborted', 'AbortError'));
        };
        const onPeerError = (e: Error) => {
            if (settled) return;
            settled = true;
            cleanup();
            conn.close();
            reject(e);
        };
        signal?.addEventListener('abort', onAbort, { once: true });
        peer.on('error', onPeerError);
        const conn = peer.connect(remoteId, { reliable: true });
        conn.on('open', () => {
            if (settled) return;
            settled = true;
            cleanup();
            resolve(conn);
        });
        conn.on('error', (e) => {
            if (settled) return;
            settled = true;
            cleanup();
            conn.close();
            reject(e);
        });
    });
}

/**
 * What `Game` needs to know about its star-mode connection: whether it's
 * the relay (host) or a spoke (guest), and which canonical seat this
 * client occupies. `mySeat` is NOT necessarily 0 for a guest — only the
 * host is guaranteed seat 0 by the join-order convention. Typed against the
 * `HostHub`/`GuestSession` interfaces (not the concrete `StarHub`/
 * `StarGuestSession` classes) so a future transport (e.g. Steam P2P) can
 * hand `Game` a same-shaped object without `Game` itself changing at all;
 * `StarHub`/`StarGuestSession` (PeerJS) already satisfy them.
 */
export type StarRole =
    | {
          role: 'host';
          hub: HostHub;
          mySeat: SeatId;
          /**
           * How this match was matched up. Spectating is transport-independent
           * — a spectator reaches any match over PeerJS through the
           * SpectatorHub's peer id — so a Steam match is advertised for
           * spectators like any other. Only 'lan' is excluded: publishing a
           * LAN-only host's identity to the public cloud backend contradicts
           * the player's LAN-only intent, and LAN spectators find the match
           * through LAN discovery instead. Undefined is treated as matchmaking.
           */
          discovery?: 'matchmaking' | 'lan' | 'steam';
      }
    | { role: 'guest'; session: GuestSession; mySeat: SeatId };

/**
 * Host a 2v2+ star room: opens a peer, registers it in the public/room-code
 * lobby exactly like `hostLobby`, and returns the `StarHub` for the caller
 * to drive the join/seat-assignment/start flow (kept in main.ts, alongside
 * the seat-picker UI — connection plumbing only lives here).
 *
 * `discovery: 'lan'` uses Electron's local PeerServer + UDP announce (no PHP).
 * `discovery: 'matchmaking'` (default) uses the PeerJS cloud + matchmaking.php.
 */
/**
 * Turns a raw StarHub.open() failure into an accurate message instead of
 * blindly assuming every failure is a name collision — it can also be a
 * generic network/permission error, and blaming the username then is
 * actively misleading. For the one case that IS a real id collision
 * ('unavailable-id'), the honest framing is "still marked open," not "pick
 * another username": overwhelmingly this is the player's OWN previous
 * hosting attempt (e.g. clicking Cancel) whose peer id the broker hasn't
 * released yet, not a coincidental second person with the same name — and
 * "pick another username" is not even an option the room-code-based join
 * flow supports changing later.
 */
function describeHostOpenFailure(name: string, e: unknown): Error {
    const type = (e as { type?: string } | undefined)?.type;
    if (type === 'unavailable-id') {
        return new Error(`A room for "${name}" is still marked open from a previous session.`);
    }
    const detail = e instanceof Error ? e.message : String(e);
    return new Error(`Could not open a room for "${name}": ${detail}`);
}

export async function hostStarRoom(
    initialRoster: CanonicalSeatDef[],
    onStatus: (status: string) => void,
    mode: '1v1' | '2v2' = '2v2',
    discovery: 'matchmaking' | 'lan' = 'matchmaking',
): Promise<{ hub: StarHub; roomId: string; cleanup: () => void; stopDiscovery: () => void; setMode?: (mode: '1v1' | '2v2') => void }> {
    const name = getPlayerName();
    const roomId = peerRoomId(name);

    if (discovery === 'lan') {
        onStatus(t('menu:openingLan'));
        if (!(await lan.isAvailable())) {
            throw new Error('LAN is not available in this build');
        }
        const room = await lan.startHost({ name, peerId: roomId });
        if (!room) throw new Error('Could not start LAN host');
        // Host talks to the local PeerServer; guests use the advertised LAN IP.
        setPeerServerConfig({
            host: '127.0.0.1',
            port: room.port,
            path: room.path,
            secure: false,
        });
        let hub: StarHub;
        try {
            hub = await StarHub.open(initialRoster, roomId);
        } catch (e) {
            await lan.stopHost();
            setPeerServerConfig(null);
            throw describeHostOpenFailure(name, e);
        }
        return {
            hub,
            roomId,
            // Deliberately NOT lan.stopHost() here — cleanup() is reused by
            // startStarMatch() at the exact point ownership of `hub` (and
            // every guest's ability to redial through the local PeerServer
            // this LAN room depends on) passes to the running Game. Tearing
            // down the LAN signaling server there — as the old single
            // cleanup() used to — meant any WiFi hiccup for the rest of a
            // LAN match had nothing left to redial into and could never
            // recover, unlike matchmaking/Steam. Real, final teardown (the
            // "nobody is using this room anymore" case) is stopDiscovery(),
            // called only from cancelStarHost() below.
            cleanup: () => {},
            stopDiscovery: () => {
                void lan.stopHost();
                setPeerServerConfig(null);
            },
        };
    }

    setPeerServerConfig(null);
    onStatus(t('menu:openingRoom'));
    let hub: StarHub;
    try {
        hub = await StarHub.open(initialRoster, roomId);
    } catch (e) {
        throw describeHostOpenFailure(name, e);
    }
    // reuses the SAME room-code registration as 1v1 custom rooms — `mode`
    // is purely a display label for the room list now (every room is
    // star-hosted; joining always goes through the star join flow
    // regardless of `mode`, see joinStarRoom's callers in main.ts).
    // `token` proves this same client owns this peer id on every later
    // call (see lobbyRegister's own doc comment) — reassigned from each
    // call's response so a server-side token refresh is always picked up.
    let token = (await lobbyRegister(hub.peerId, name, mode)) ?? undefined;
    /** the room grew or shrank (1v1 ↔ 2v2): the list shows it at once */
    const setMode = (next: '1v1' | '2v2'): void => {
        if (next === mode) return;
        mode = next;
        void lobbyRegister(hub.peerId, name, mode, token).then((t) => {
            if (t) token = t;
        });
    };
    const heartbeat = setInterval(() => {
        void lobbyRegister(hub.peerId, name, mode, token).then((t) => {
            if (t) token = t;
        });
    }, HEARTBEAT_MS);
    // Without this, closing the tab/browser (rather than clicking Cancel,
    // which runs cleanup() below) never calls lobbyLeave at all — the
    // heartbeat just stops, and the room only disappears from the list
    // once the backend's own 15s TTL lapses (confirmed live: a host
    // closing mid-lobby left the room listed for a while afterward). A
    // plain fetch() isn't reliable once the page is actually unloading;
    // sendBeacon is built for exactly this. No body needed — the backend
    // reads action/peer from the URL's own query string regardless of
    // sendBeacon always using POST.
    const onPageHide = () => {
        const tokenParam = token ? `&token=${encodeURIComponent(token)}` : '';
        navigator.sendBeacon(`${matchUrl()}?action=leave&peer=${encodeURIComponent(hub.peerId)}${tokenParam}`);
    };
    window.addEventListener('pagehide', onPageHide);
    return {
        hub,
        roomId,
        cleanup: () => {
            clearInterval(heartbeat);
            window.removeEventListener('pagehide', onPageHide);
            void lobbyLeave(hub.peerId, token);
        },
        // matchmaking's cleanup() above already fully tears down (or is a
        // safe no-op for) both the cancel and match-start-handoff cases —
        // no separate final-teardown step needed, unlike LAN's stopHost().
        stopDiscovery: () => {},
        setMode,
    };
}

/** The join handshake — rebuilt at send time, so a resend carries the scenario loaded since. */
export function starJoinMessage(): Extract<NetMessage, { type: 'starJoin' }> {
    return {
        type: 'starJoin',
        name: getPlayerName(),
        version: GAME_VERSION,
        contentHash: currentContentHash(),
        avatar: getAvatarDataUrl(),
        loadout: activeLoadout(),
    };
}

/** Join a 2v2+ star room by the host's username (room code) — same lookup as `joinLobby`. */
export function joinStarRoom(
    hostName: string,
    onStatus: (status: string) => void,
    /** When set, dial this PeerServer instead of the cloud (LAN join). */
    peerServer?: PeerServerConfig | null,
): SessionPending<StarGuestSession> {
    let peer: Peer | null = null;
    const code = roomCodeFromName(hostName);
    if (!code) {
        return { session: Promise.reject(new Error('Invalid room name')), cancel: () => undefined };
    }
    const session = (async () => {
        if (peerServer) setPeerServerConfig(peerServer);
        else if (peerServer === null) setPeerServerConfig(null);
        onStatus(t('menu:joining', { name: hostName.trim() }));
        peer = await openPeer();
        const conn = await new Promise<DataConnection>((resolve, reject) => {
            const timer = setTimeout(
                () => reject(new Error('Room not found or host offline')),
                CONNECT_TIMEOUT_MS,
            );
            const c = peer!.connect(peerRoomId(hostName), { reliable: true });
            c.on('open', () => {
                clearTimeout(timer);
                resolve(c);
            });
            c.on('error', (e) => {
                clearTimeout(timer);
                reject(e);
            });
        });
        conn.send(starJoinMessage());
        return new StarGuestSession(peer, conn);
    })();
    return { session, cancel: () => peer?.destroy() };
}

/** identical shape to {@link Pending}, generalized (kept separate — `Pending` stays untouched for the existing 1v1 flow) */
export interface SessionPending<T> {
    session: Promise<T>;
    cancel: () => void;
}

/**
 * Host-side only: a dedicated PeerJS connection point, entirely separate
 * from the player-link `NetSession`/`Peer`, that accepts any number of
 * spectator connections for the life of the match. Kept independent on
 * purpose — the player link already has its own reconnect machinery (grace
 * timers, the redial/listen race); folding spectator traffic into that same
 * Peer object would mean teaching all of it to tell a spectator apart from
 * a returning opponent. A stranger dialing the WRONG endpoint (this one)
 * can only ever become a spectator, never accidentally get treated as the
 * live opponent.
 *
 * Known limitation (acceptable for now): if the host reloads, this Peer
 * object dies with everything else and spectators are dropped — there is no
 * spectator-side reconnect yet.
 */
/**
 * The host's end of ONE spectator's connection — the entire surface
 * `SpectatorHub` needs from a transport. A PeerJS `DataConnection` already
 * satisfies it structurally; `SteamChannel` implements it explicitly.
 */
export interface SpectatorViewerLink {
    send(msg: NetMessage): void;
    close(): void;
}

/**
 * Where spectators reach a host, and how their connections arrive. Lets the
 * ONE `SpectatorHub` (all the vision/fog-of-war and buffering logic lives
 * there, and must not be duplicated per transport) sit on top of either
 * PeerJS or Steam's own P2P — the same "swap the bottom layer, keep the
 * behavior" split `HostHub`/`GuestSession` already use for players.
 */
export interface SpectatorTransport {
    /** what a spectator dials: a PeerJS peer id, or the host's steamId64 */
    readonly endpoint: string;
    /**
     * True when the transport runs its own keepalive and reports a dead
     * spectator through `onDrop` itself, so the hub must NOT add a second
     * watchdog on top.
     *
     * This is not just tidiness. A transport that answers ping/pong at its
     * own layer (Steam does — see `SteamChannel`) never forwards those to
     * `onData`, so a hub-level watchdog would see total silence from a
     * spectator who is merely watching quietly and evict them after the
     * timeout while their connection is perfectly healthy.
     */
    readonly managesLiveness?: boolean;
    listen(handlers: {
        /** a connection that has sent a valid `spectate` handshake */
        onSpectate: (name: string, build: BuildStamp, link: SpectatorViewerLink) => void;
        onData: (link: SpectatorViewerLink, msg: NetMessage) => void;
        onDrop: (link: SpectatorViewerLink) => void;
    }): void;
    close(): void;
}

/** PeerJS-backed spectator acceptor — the original behavior, lifted out of
 *  `SpectatorHub.listen` unchanged so the hub itself is transport-free. */
export class PeerSpectatorTransport implements SpectatorTransport {
    constructor(private readonly peer: Peer) {}

    get endpoint(): string {
        return this.peer.id;
    }

    listen(handlers: {
        onSpectate: (name: string, build: BuildStamp, link: SpectatorViewerLink) => void;
        onData: (link: SpectatorViewerLink, msg: NetMessage) => void;
        onDrop: (link: SpectatorViewerLink) => void;
    }): void {
        this.peer.on('connection', (conn) => {
            conn.on('open', () => {
                // same host-side handshake timeout as StarHub.listen() — a
                // connection that opens but never sends 'spectate' used to
                // sit here forever with nothing to time it out.
                const handshakeTimeout = setTimeout(() => {
                    conn.off('data', onData);
                    conn.close();
                }, CONNECT_TIMEOUT_MS);
                conn.on('close', () => clearTimeout(handshakeTimeout));
                conn.on('error', () => clearTimeout(handshakeTimeout));
                const onData = (data: unknown) => {
                    clearTimeout(handshakeTimeout);
                    const msg = data as NetMessage;
                    if (msg.type !== 'spectate') {
                        conn.close();
                        return;
                    }
                    conn.off('data', onData);
                    conn.on('data', (d) => handlers.onData(conn, d as NetMessage));
                    handlers.onSpectate(msg.name, msg, conn);
                };
                conn.on('data', onData);
                conn.on('close', () => handlers.onDrop(conn));
                conn.on('error', () => handlers.onDrop(conn));
            });
        });
    }

    close(): void {
        this.peer.destroy();
    }
}

export class SpectatorHub {
    private readonly viewers = new Map<
        SpectatorViewerLink,
        {
            name: string;
            vision: SpectatorVision;
            buildBuffer: NetMessage[];
            liveness: { markSeen: () => void; stop: () => void };
        }
    >();

    /** fired whenever a spectator connects or disconnects */
    onRosterChange: (() => void) | null = null;
    /** fired once a spectator is fully admitted (after onRosterChange, so a
     *  caller announcing this can rely on the roster already reflecting it) */
    onSpectatorJoined: ((name: string) => void) | null = null;
    /** fired once a spectator's connection drops, named — onRosterChange
     *  alone can't tell a caller WHO left, just that the roster changed */
    onSpectatorLeft: ((name: string) => void) | null = null;
    /** fired for chat relayed FROM a spectator (needs mirroring to the
     *  player link and every other spectator) */
    onSpectatorChat: ((name: string, item: ChatItem) => void) | null = null;
    /** fired for a batch of debug events from a spectator (dev-only, `?debug`) */
    onSpectatorDebugLog: ((events: DebugEvent[]) => void) | null = null;

    private constructor(
        private readonly transport: SpectatorTransport,
        /** dev-only (`?debug`): routes through the owning Game's DebugLog
         *  instead of a bare console.info, so these events join the
         *  aggregated cross-client timeline too — see debugLog.ts */
        private readonly debugLog: (category: string, data?: unknown) => void,
    ) {}

    /** PeerJS-backed hub (the web transport's own spectating). */
    static async open(debugLog: (category: string, data?: unknown) => void = () => {}): Promise<SpectatorHub> {
        const peer = await openPeer();
        return new SpectatorHub(new PeerSpectatorTransport(peer), debugLog);
    }

    /** Hub on any other transport — see `SteamSpectatorTransport`. */
    static openWith(
        transport: SpectatorTransport,
        debugLog: (category: string, data?: unknown) => void = () => {},
    ): SpectatorHub {
        return new SpectatorHub(transport, debugLog);
    }

    /** What a spectator dials to reach this hub — a peer id on the web
     *  transport, the host's steamId64 on Steam. */
    get endpoint(): string {
        return this.transport.endpoint;
    }

    get count(): number {
        return this.viewers.size;
    }

    names(): string[] {
        return [...this.viewers.values()].map((v) => v.name);
    }

    /** current vision per spectator name (for pause-menu grant toggles) */
    visionByName(): { name: string; vision: SpectatorVision }[] {
        return [...this.viewers.values()].map((v) => ({ name: v.name, vision: v.vision }));
    }

    /**
     * Wires the persistent connection acceptor — unlike `awaitConnection`,
     * this never detaches, since any number of spectators may join over the
     * match's lifetime. `onJoin` decides whether to accept (e.g. version
     * check) and, if so, is responsible for replying with `matchCatchUp`
     * (viewer `{kind:'spectator'}`) (or `spectateRejected` + closing the
     * connection).
     */
    listen(onJoin: (name: string, build: BuildStamp, link: SpectatorViewerLink) => void): void {
        // A spectator with our base content but not the match's scenario gets
        // it first, then sends 'spectate' again (arriving here as data, since
        // the transport already took the first one as the handshake).
        const gateOrJoin = (name: string, build: BuildStamp, link: SpectatorViewerLink) => {
            if (!isSameBuild(build) && isSameBaseBuild(build)) link.send(matchLevelOffer());
            else onJoin(name, build, link);
        };
        this.transport.listen({
            onSpectate: gateOrJoin,
            onData: (link, msg) => {
                if (!this.viewers.has(link)) {
                    if (msg.type === 'spectate') return gateOrJoin(msg.name, msg, link);
                    if (answerLevelMessage(msg, (m) => link.send(m))) return;
                }
                this.onData(link, msg);
            },
            onDrop: (link) => this.drop(link),
        });
    }

    /** call once `onJoin` has accepted a spectator (sent `matchCatchUp`) */
    admit(name: string, link: SpectatorViewerLink, vision: SpectatorVision = { mode: 'battle' }): void {
        // same app-level liveness watchdog as player connections (see
        // watchLiveness's doc comment) — a spectator's hard browser-close
        // deserves the same fast, consistent detection as a player's,
        // rather than depending on however promptly WebRTC's own
        // 'close'/'error' happens to fire for a non-orderly drop.
        // Skipped when the transport already does this itself (see
        // SpectatorTransport.managesLiveness) — doubling it there would
        // evict healthy, quiet spectators.
        const liveness = this.transport.managesLiveness
            ? { markSeen: () => {}, stop: () => {} }
            : watchLiveness(
                  () => link.send({ type: 'ping' }),
                  () => this.drop(link),
              );
        this.viewers.set(link, { name, vision, buildBuffer: [], liveness });
        this.onRosterChange?.();
        this.onSpectatorJoined?.(name);
    }

    /** grant or revoke live build vision for a seat on a named spectator */
    setSeatLive(spectatorName: string, seat: 'a' | 'b', grant: boolean): SpectatorVision | null {
        this.debugLog('vision.setSeatLive', {
            spectatorName,
            seat,
            grant,
            knownNames: [...this.viewers.values()].map((v) => v.name),
        });
        for (const [link, viewer] of this.viewers) {
            if (viewer.name !== spectatorName) continue;
            const seats =
                viewer.vision.mode === 'live' ? new Set(viewer.vision.seats) : new Set<'a' | 'b'>();
            if (grant) seats.add(seat);
            else seats.delete(seat);
            viewer.vision = seats.size === 0 ? { mode: 'battle' } : { mode: 'live', seats: [...seats] };
            link.send({ type: 'visionUpdate', vision: viewer.vision });
            this.debugLog('vision.setSeatLiveMatched', {
                vision: viewer.vision,
                bufferLenBeforeFlush: viewer.buildBuffer.length,
            });
            // Grant takes effect immediately — anything of this seat's
            // already sitting in the backlog (bought/leveled before the
            // checkbox was clicked) would otherwise sit invisible until
            // this seat's next action happens to trigger a flush, which
            // reads as "vision granted but nothing changed" to a spectator.
            if (grant) this.flushRevealable(link, viewer, false);
            this.debugLog('vision.setSeatLiveFlushed', { bufferLenAfterFlush: viewer.buildBuffer.length });
            return viewer.vision;
        }
        this.debugLog('vision.setSeatLiveNoMatch', { spectatorName });
        return null;
    }

    /**
     * Is this build message revealable to `viewer` right now? Delegates to
     * the shared `isRevealable` (see its doc comment) — `bothLocked`
     * already collapses "both sides locked" into one boolean here (a
     * spectator never needs to ask about one side alone), so the shared
     * predicate's `sideLocked` callback just returns that same value
     * regardless of which side it's asked about. `msg.side` is only
     * absent for message shapes this hub never actually relays through
     * here in practice (see mirrorBuildToSpectators/relayStarBuildMessage,
     * which always stamp it) — falls back to the bothLocked-only gate.
     */
    private isRevealable(
        viewer: { vision: SpectatorVision },
        msg: Extract<NetMessage, { type: 'action' | 'undo' }>,
        bothLocked: boolean,
    ): boolean {
        if (!msg.side) return bothLocked;
        return isRevealable(spectatorVisionPolicy(viewer.vision), msg.side, () => bothLocked);
    }

    /**
     * Sends every currently-revealable entry out of `viewer`'s backlog,
     * keeping still-fogged entries buffered in order. Per-message, not
     * all-or-nothing: the backlog can hold both seats' withheld actions at
     * once (e.g. one seat live, the other not), so a flush triggered by one
     * seat becoming revealable must not leak the other seat's still-fogged
     * actions along with it.
     */
    private flushRevealable(
        link: SpectatorViewerLink,
        viewer: { vision: SpectatorVision; buildBuffer: NetMessage[] },
        bothLocked: boolean,
    ): void {
        if (viewer.buildBuffer.length === 0) return;
        const remaining: NetMessage[] = [];
        for (const buffered of viewer.buildBuffer) {
            const m = buffered as Extract<NetMessage, { type: 'action' | 'undo' }>;
            if (this.isRevealable(viewer, m, bothLocked)) link.send(buffered);
            else remaining.push(buffered);
        }
        viewer.buildBuffer = remaining;
    }

    /** does at least one connected spectator currently have live vision on `seat`? */
    anyLiveFor(seat: 'a' | 'b'): boolean {
        for (const viewer of this.viewers.values()) {
            if (viewer.vision.mode === 'live' && viewer.vision.seats.includes(seat)) return true;
        }
        return false;
    }

    private onData(link: SpectatorViewerLink, msg: NetMessage): void {
        this.viewers.get(link)?.liveness.markSeen();
        if (msg.type === 'ping') {
            link.send({ type: 'pong' });
            return;
        }
        if (msg.type === 'pong') return;
        // spectators may only ever chat, or (dev-only) stream debug events
        if (msg.type === 'debugLog') {
            this.onSpectatorDebugLog?.(msg.events);
            return;
        }
        if (msg.type !== 'chat') return;
        const viewer = this.viewers.get(link);
        if (!viewer) return;
        this.onSpectatorChat?.(viewer.name, msg.item);
    }

    private drop(link: SpectatorViewerLink): void {
        const viewer = this.viewers.get(link);
        if (!viewer) return;
        viewer.liveness.stop();
        this.viewers.delete(link);
        this.onRosterChange?.();
        this.onSpectatorLeft?.(viewer.name);
    }

    /**
     * Fan a non-build message to every spectator immediately.
     * Build `action`/`undo` use {@link relayBuild} instead.
     */
    broadcast(msg: NetMessage): void {
        for (const link of this.viewers.keys()) link.send(msg);
    }

    /**
     * Seeds a just-admitted spectator's build backlog directly, bypassing
     * {@link relayBuild}'s live/bothLocked check. Used to backfill actions
     * that were excluded from their initial catch-up snapshot (they already
     * happened before this spectator connected, per the same vision policy
     * `relayBuild` enforces going forward) — without this, that content is
     * lost forever: `relayBuild`'s per-connection buffer only starts
     * accumulating messages relayed from admission onward, so an action
     * from before this exact connection was never buffered at all. Seeding
     * it here means it flushes naturally the next time
     * {@link flushBuildBuffers} runs (both sides lock in, round resolves).
     */
    seedBuildBuffer(link: SpectatorViewerLink, msg: Extract<NetMessage, { type: 'action' | 'undo' }>): void {
        this.viewers.get(link)?.buildBuffer.push(msg);
    }

    /**
     * Relay a build-phase action/undo with vision filtering.
     * `msg.side` is which player originated it (`'a'` host, `'b'` guest).
     * When `bothLocked`, battle-vision spectators receive their backlog + this msg.
     */
    relayBuild(
        msg: Extract<NetMessage, { type: 'action' | 'undo' }>,
        bothLocked: boolean,
    ): void {
        for (const [link, viewer] of this.viewers) {
            // flush whatever's newly revealable first (e.g. a seat granted
            // live vision since its last action) — per-message, so a
            // still-fogged OTHER seat's backlog entries never leak along
            // with it (see flushRevealable's doc comment)
            this.flushRevealable(link, viewer, bothLocked);
            const revealNow = this.isRevealable(viewer, msg, bothLocked);
            this.debugLog('vision.relayBuild', {
                viewerName: viewer.name,
                msgKind: msg.type === 'action' ? msg.action.kind : 'undo',
                msgSide: msg.side,
                vision: viewer.vision,
                bothLocked,
                revealNow,
                bufferLenAfter: revealNow ? viewer.buildBuffer.length : viewer.buildBuffer.length + 1,
            });
            if (revealNow) link.send(msg);
            else viewer.buildBuffer.push(msg);
        }
    }

    /** flush every spectator's build backlog (both players locked / battle start) */
    flushBuildBuffers(): void {
        for (const [link, viewer] of this.viewers) {
            for (const buffered of viewer.buildBuffer) link.send(buffered);
            viewer.buildBuffer.length = 0;
        }
    }

    close(): void {
        // drop() (the per-spectator disconnect path) already correctly
        // stops each viewer's liveness watchdog before discarding it — this
        // bulk teardown skipped that, leaving every still-connected
        // spectator's two watchLiveness() timers running (harmlessly
        // self-terminating after ~10s of silence, but still a needless
        // leak/ping-churn window on a hub that's already gone).
        for (const viewer of this.viewers.values()) viewer.liveness.stop();
        for (const link of this.viewers.keys()) link.close();
        this.viewers.clear();
        this.transport.close();
    }
}

// --- star resume marker: enough to rejoin a star room after a reload ---
// Simpler than classic 1v1's ResumeMarker: joinStarRoom always dials the
// host's room code fresh (no peer ids to remember), and the host's own
// name-matched implicit reclaim (StarHub.findDroppedSeatByName) does the
// rest — so all that needs to survive a reload is which room to rejoin.
// Host-only concept in reverse: only a GUEST ever saves one — if the
// HOST's own tab reloads, its StarHub (and the whole match) is gone with
// it, nothing to resume into.

const STAR_RESUME_KEY = 'mechili-star-resume';

export interface StarResumeMarker {
    hostName: string;
    names: { local: string; opponent: string };
    /** epoch ms — a marker outlives the app now, so it needs a freshness bound */
    savedAt?: number;
    /**
     * How to get back in. The host name alone is only enough on cloud
     * matchmaking, where a room code is dialled through the public broker:
     * Steam needs the lobby to rejoin, and LAN needs its own signaling server,
     * which is not the one a fresh process defaults to. Absent = matchmaking,
     * for markers written before this existed.
     */
    transport?: 'matchmaking' | 'lan' | 'steam';
    /** steam only: the lobby to rejoin */
    lobbyId?: string;
    /** lan only: the local PeerServer the room lives on */
    peerServer?: PeerServerConfig | null;
}

/** Beyond this a marker is treated as stale: a crash the player never came
 *  back from should not label some later room "Resume your match". */
const STAR_RESUME_MAX_AGE_MS = 12 * 60 * 60 * 1000;

/**
 * How long after leaving a rejoin is attempted AUTOMATICALLY on startup.
 *
 * The host holds a dropped seat for STAR_RECONNECT_GRACE_MS (60s); past that
 * it goes to AI and the match carries on without you. Dialling straight back
 * in is only worth doing silently inside that window plus enough slack to
 * cover a browser restart — reopening the tab minutes later and watching it
 * announce "Reconnecting…" before failing is worse than saying nothing.
 *
 * The marker itself is NOT cleared at this point: a seat handed to AI can
 * still be taken back by name for as long as the match runs, so the room list
 * keeps offering the room as resumable. This governs only whether we do it
 * without being asked.
 */
export const STAR_RESUME_AUTO_MS = STAR_RECONNECT_GRACE_MS + 30_000;

/** How often a running match refreshes its marker, so `savedAt` means "last
 *  seen alive" rather than "match started" — the difference between knowing a
 *  tab died ten seconds ago and knowing the match began twenty minutes ago. */
export const STAR_RESUME_HEARTBEAT_MS = 15_000;

export function saveStarResumeMarker(marker: StarResumeMarker): void {
    try {
        marker = { ...marker, savedAt: Date.now() };
        localStorage.setItem(STAR_RESUME_KEY, JSON.stringify(marker));
    } catch {
        /* private browsing */
    }
}

export function loadStarResumeMarker(): StarResumeMarker | null {
    try {
        const raw = localStorage.getItem(STAR_RESUME_KEY);
        if (!raw) return null;
        const marker = JSON.parse(raw) as StarResumeMarker;
        // localStorage, not sessionStorage: the whole point is to survive the
        // app being killed, which is exactly when sessionStorage is discarded.
        if (marker.savedAt && Date.now() - marker.savedAt > STAR_RESUME_MAX_AGE_MS) {
            localStorage.removeItem(STAR_RESUME_KEY);
            return null;
        }
        return marker;
    } catch {
        return null;
    }
}

export function clearStarResumeMarker(): void {
    try {
        localStorage.removeItem(STAR_RESUME_KEY);
    } catch {
        /* ignore */
    }
}

// --- single-player resume: full match state in session storage ---

const SINGLE_KEY = 'mechili-single';

export interface SinglePlayerSave {
    version: number;
    /** content the save was made with — a different build can't replay its log */
    contentHash?: string;
    seed: number;
    settings: GameSettings;
    actions: LoggedAction[];
    battleElapsed: number | null;
    /** optional: older saves predate this field, hydrate falls back to a full timer */
    phaseRemaining?: number;
    /** battle playback multiplier; older saves omit this (treated as 1×) */
    speedMultiplier?: number;
    /** The Year: who took each round so far — the loading card shows it (the replay decides it again) */
    yearRounds?: ('attacker' | 'defender')[];
    localName: string;
}

export function saveSinglePlayer(state: Omit<SinglePlayerSave, 'version'>): void {
    try {
        sessionStorage.setItem(SINGLE_KEY, JSON.stringify({ version: GAME_VERSION, contentHash: currentContentHash(), ...state }));
    } catch {
        /* private browsing / quota */
    }
}

export function loadSinglePlayer(): SinglePlayerSave | null {
    try {
        const raw = sessionStorage.getItem(SINGLE_KEY);
        return raw ? (JSON.parse(raw) as SinglePlayerSave) : null;
    } catch {
        return null;
    }
}

export function clearSinglePlayer(): void {
    try {
        sessionStorage.removeItem(SINGLE_KEY);
    } catch {
        /* ignore */
    }
}

function openPeer(id?: string, signal?: AbortSignal): Promise<Peer> {
    return new Promise((resolve, reject) => {
        if (signal?.aborted) {
            reject(new DOMException('Aborted', 'AbortError'));
            return;
        }
        const cfg = peerServerConfig;
        // LAN PeerServer: no cloud STUN/TURN — PeerJS defaults hit
        // *.turn.peerjs.com and spam errors (and fail) when offline.
        const opts = cfg
            ? {
                  host: cfg.host,
                  port: cfg.port,
                  path: cfg.path,
                  secure: cfg.secure ?? false,
                  config: { iceServers: [] as RTCIceServer[] },
              }
            : undefined;
        const peer = id ? (opts ? new Peer(id, opts) : new Peer(id)) : opts ? new Peer(opts) : new Peer();
        const onAbort = () => {
            peer.destroy();
            reject(new DOMException('Aborted', 'AbortError'));
        };
        signal?.addEventListener('abort', onAbort, { once: true });
        peer.on('open', () => {
            signal?.removeEventListener('abort', onAbort);
            keepSignaling(peer);
            resolve(peer);
        });
        peer.on('error', (e) => {
            signal?.removeEventListener('abort', onAbort);
            reject(e);
        });
    });
}

/**
 * The peer's errors that are about the signalling server only (lost, refused, our id taken
 * meanwhile): a connection already made runs on without it — keepSignaling gets the server
 * back, and a connection that really died is caught by its own close/error and the liveness
 * pings. Not a reason to end a session.
 */
const SIGNALING_ERRORS: ReadonlySet<string> = new Set(['network', 'server-error', 'socket-error', 'socket-closed', 'disconnected', 'unavailable-id']);
function isSignalingError(e: unknown): boolean {
    const type = (e as { type?: unknown } | null)?.type;
    return typeof type === 'string' && SIGNALING_ERRORS.has(type);
}

/**
 * A peer that loses the signalling server (a phone's screen goes off, the app is left for a
 * moment, the network drops) stays reachable for no one new — a hosted room would sit in the
 * list without anyone getting in. It reconnects with the same id: at once, then with a growing
 * pause while it keeps failing (no busy loop offline), and at once again when the page comes
 * back to the front. Connections already made don't go through the server and are not touched.
 */
function keepSignaling(peer: Peer): void {
    let pause = 1000;
    let timer: number | null = null;
    const attempt = (): void => {
        timer = null;
        if (peer.destroyed || !peer.disconnected) return;
        try {
            peer.reconnect();
        } catch {
            /* tried again on the next 'disconnected' or below */
        }
    };
    const later = (): void => {
        if (timer !== null || peer.destroyed) return;
        timer = window.setTimeout(attempt, pause);
        pause = Math.min(pause * 2, 15_000);
    };
    const onVisible = (): void => {
        if (document.visibilityState !== 'visible' || peer.destroyed || !peer.disconnected) return;
        if (timer !== null) window.clearTimeout(timer);
        attempt();
    };
    peer.on('disconnected', later);
    // back on the server: the next loss starts with a short pause again
    peer.on('open', () => (pause = 1000));
    document.addEventListener('visibilitychange', onVisible);
    peer.on('close', () => {
        if (timer !== null) window.clearTimeout(timer);
        document.removeEventListener('visibilitychange', onVisible);
    });
}


async function lobbyLeave(peerId: string, token?: string): Promise<void> {
    const tokenParam = token ? `&token=${encodeURIComponent(token)}` : '';
    await fetch(`${matchUrl()}?action=leave&peer=${encodeURIComponent(peerId)}${tokenParam}`).catch(
        () => undefined,
    );
}

/**
 * Registers/heartbeats a room. `token` proves ownership of a peer id already
 * registered under the caller's own name — a room's peer id is derived
 * deterministically from its public display name (see peerRoomId), so
 * without this any client that can COMPUTE another room's peer id could
 * silently overwrite or evict it (see matchmaking.php's own doc comment).
 * Pass `undefined` on the very first call for a peer id; the backend mints
 * a fresh token then and returns it — echo that back on every later call
 * for the SAME peer (heartbeats included). Returns the (possibly refreshed)
 * token to keep threading through, or null if the request itself failed.
 */
async function lobbyRegister(
    peerId: string,
    name: string,
    mode: '1v1' | '2v2' = '1v1',
    token?: string,
): Promise<string | null> {
    const tokenParam = token ? `&token=${encodeURIComponent(token)}` : '';
    try {
        const res = await fetch(
            `${matchUrl()}?action=host&peer=${encodeURIComponent(peerId)}&name=${encodeURIComponent(name)}&mode=${mode}${tokenParam}`,
        );
        const data = (await res.json()) as { token?: string };
        return data.token ?? token ?? null;
    } catch {
        return token ?? null;
    }
}

/**
 * Discovery for `SpectatorHub`/`joinAsSpectator`: register (and heartbeat)
 * a live match's spectate endpoint under its room name, so a spectator can
 * find it later. `roomName` is whatever the host is already discoverable
 * as — reuses the room-name-lookup convention `joinLobby`/`peerRoomId`
 * already establish, just tagged separately so it never shows up in the
 * normal "join as a player" room list.
 */
export interface SpectateRegistration {
    /** push the current snapshot to the backend right now, instead of
     *  waiting for the next periodic heartbeat (up to HEARTBEAT_MS late
     *  otherwise) — call this whenever the roster actually changes (a
     *  drop, a reconnect, an AI takeover), so the room list reflects it
     *  promptly enough for another player to trust "resume" vs "spectate". */
    refreshNow: () => void;
    stop: () => void;
}

export function registerSpectateEndpoint(
    peerId: string,
    roomName: string,
    mode: '1v1' | '2v2' = '1v1',
    /** queried fresh on every beat (periodic or forced) — never cached, so
     *  round/roster always reflect the CURRENT match state, not whatever
     *  it was at registration time */
    snapshot: () => { roster?: RoomRosterEntry[]; round?: number; data?: unknown } = () => ({}),
): SpectateRegistration {
    let stopped = false;
    // see lobbyRegister's own doc comment on why this is needed — same
    // deterministic-peer-id ownership proof, just threaded through this
    // endpoint's own raw fetch() heartbeat instead of lobbyRegister itself.
    let token: string | undefined;
    const beat = () => {
        if (stopped) return;
        const snap = snapshot();
        const params = new URLSearchParams({
            action: 'spectate-register',
            peer: peerId,
            name: roomName,
            mode,
        });
        if (token) params.set('token', token);
        if (snap.roster) params.set('roster', JSON.stringify(snap.roster));
        if (snap.round !== undefined) params.set('round', String(snap.round));
        if (snap.data !== undefined) params.set('data', JSON.stringify(snap.data));
        void fetch(`${matchUrl()}?${params.toString()}`)
            .then((res) => res.json())
            .then((data: { token?: string }) => {
                if (data.token) token = data.token;
            })
            .catch(() => undefined);
    };
    beat();
    const heartbeat = setInterval(beat, HEARTBEAT_MS);
    return {
        refreshNow: beat,
        stop: () => {
            if (stopped) return;
            stopped = true;
            clearInterval(heartbeat);
            void lobbyLeave(peerId, token);
        },
    };
}

/** Look up a live match's spectate endpoint by room name, if one is open. */
export async function lookupSpectateEndpoint(roomName: string): Promise<string | null> {
    const res = await fetch(`${matchUrl()}?action=spectate-lookup&name=${encodeURIComponent(roomName)}`);
    const data = (await res.json()) as { peer?: string | null };
    return data.peer ?? null;
}

/** Public lobby rooms (refreshed by the menu every few seconds). */
export async function fetchLobbyRooms(): Promise<LobbyRoom[]> {
    const res = await fetch(`${matchUrl()}?action=list`);
    const data = (await res.json()) as { rooms?: LobbyRoom[] };
    return data.rooms ?? [];
}

/**
 * A spectator's own connection to a host's `SpectatorHub`. Deliberately NOT
 * a `NetSession` — there's no host/guest role, no redial/reconnect, no
 * `setup`/`hello` handshake; it's a plain receive-and-occasionally-chat link
 * to whatever the host is mirroring.
 */
export interface SpectatorLink {
    onClose: (() => void) | null;
    attach(handler: (msg: NetMessage) => void): void;
    send(msg: NetMessage): void;
    close(): void;
}

export class SpectatorSession implements SpectatorLink {
    private handler: ((msg: NetMessage) => void) | null = null;
    private readonly backlog: NetMessage[] = [];
    onClose: (() => void) | null = null;
    private readonly liveness: { markSeen: () => void; stop: () => void };

    constructor(
        private readonly peer: Peer,
        private readonly conn: DataConnection,
    ) {
        let closed = false;
        const fireClose = () => {
            if (closed) return;
            closed = true;
            this.liveness.stop();
            this.onClose?.();
        };
        conn.on('data', (data) => {
            const msg = data as NetMessage;
            this.liveness.markSeen();
            if (msg.type === 'ping') {
                conn.send({ type: 'pong' });
                return;
            }
            if (msg.type === 'pong') return;
            if (this.handler) this.handler(msg);
            else this.backlog.push(msg);
        });
        conn.on('close', fireClose);
        conn.on('error', fireClose);
        peer.on('error', (e: unknown) => {
            if (!isSignalingError(e)) fireClose();
        });
        this.liveness = watchLiveness(() => conn.send({ type: 'ping' }), fireClose);
    }

    attach(handler: (msg: NetMessage) => void): void {
        this.handler = handler;
        while (this.backlog.length > 0) handler(this.backlog.shift()!);
    }

    send(msg: NetMessage): void {
        this.conn.send(msg);
    }

    close(): void {
        this.onClose = null;
        this.liveness.stop();
        this.conn.close();
        this.peer.destroy();
    }
}

export interface SpectateResult {
    session: SpectatorLink;
    seed: number;
    settings: GameSettings;
    actions: LoggedAction[];
    battleElapsed: number | null;
    phaseRemaining: number;
    speedMultiplier: number;
    /** the match's actual seat/side roster (see `matchCatchUp`'s doc
     *  comment) — NOT the social "who's watching" list, which is the
     *  separate, ongoing `'roster'` broadcast (`RosterEntry[]`). */
    roster: CanonicalSeatDef[];
    vision: SpectatorVision;
}

/**
 * Join an in-progress match as a spectator, given the host's dedicated
 * broadcast peer id (looked up via matchmaking, see `lookupSpectateEndpoint`).
 * Returns everything needed to reconstruct current state locally (same
 * shape of need as a reconnect) plus the live session for the ongoing
 * stream. This is connection-level only — feeding the result into an actual
 * on-screen (read-only) match view is separate, later work.
 */
export async function joinAsSpectator(
    hostPeerId: string,
    name: string,
    signal?: AbortSignal,
): Promise<SpectateResult> {
    const peer = await openPeer(undefined, signal);
    try {
        const conn = await new Promise<DataConnection>((resolve, reject) => {
            if (signal?.aborted) {
                reject(new DOMException('Aborted', 'AbortError'));
                return;
            }
            const timer = setTimeout(
                () => reject(new Error('Host not found or offline')),
                CONNECT_TIMEOUT_MS,
            );
            const onAbort = () => {
                clearTimeout(timer);
                reject(new DOMException('Aborted', 'AbortError'));
            };
            signal?.addEventListener('abort', onAbort, { once: true });
            const c = peer.connect(hostPeerId, { reliable: true });
            c.on('open', () => {
                clearTimeout(timer);
                signal?.removeEventListener('abort', onAbort);
                resolve(c);
            });
            c.on('error', (e) => {
                clearTimeout(timer);
                signal?.removeEventListener('abort', onAbort);
                reject(e);
            });
        });
        // rebuilt per send: after fetching the match's scenario the hash includes it
        const hello = () =>
            conn.send({ type: 'spectate', name, version: GAME_VERSION, contentHash: currentContentHash() });
        hello();
        const msg = await new Promise<NetMessage>((resolve, reject) => {
            let timer = setTimeout(() => reject(new Error('Host did not respond')), CONNECT_TIMEOUT_MS);
            let download: LevelDownload | null = null;
            const fail = (e: unknown) => {
                clearTimeout(timer);
                conn.off('data', onData);
                reject(e);
            };
            const onData = (data: unknown) => {
                const m = data as NetMessage;
                // the match plays a scenario we don't have active: fetch it, then ask again
                if (m.type === 'levelOffer' && m.gate) {
                    clearTimeout(timer);
                    timer = setTimeout(() => fail(new Error('Loading the scenario took too long')), LEVEL_GATE_TIMEOUT_MS);
                    download?.cancel();
                    download = new LevelDownload(m.level, m.chunks, (x) => conn.send(x));
                    download.done.then(hello, fail);
                    return;
                }
                if (download?.handle(m)) return;
                clearTimeout(timer);
                conn.off('data', onData);
                resolve(m);
            };
            conn.on('data', onData);
        });
        if (msg.type === 'spectateRejected') throw new Error(msg.reason);
        if (msg.type !== 'matchCatchUp' || msg.viewer.kind !== 'spectator') {
            throw new Error('Unexpected reply from host');
        }
        if (!isSameBuild(msg)) throw new Error(t('menu:versionMismatchShort'));
        return {
            session: new SpectatorSession(peer, conn),
            seed: msg.seed,
            settings: msg.settings,
            actions: msg.actions,
            battleElapsed: msg.battleElapsed,
            phaseRemaining: msg.phaseRemaining,
            speedMultiplier: msg.speedMultiplier,
            roster: msg.roster,
            vision: msg.viewer.vision,
        };
    } catch (e) {
        peer.destroy();
        throw e;
    }
}

