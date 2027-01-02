# MECHILI architecture

Read this before adding features. The game is a deterministic lockstep
simulation wrapped in an action log — most bugs that matter here are not
crashes but *silent divergence between two peers*, and the rules below exist
to prevent exactly that.

## Module map

| Module | Role |
| --- | --- |
| `src/main.ts` | boot, menu, matchmaking/lobby UI, global chat, reconnect orchestration |
| `src/game/game.ts` | the match: phases, rounds, ticking, HUD wiring, net message handling, hydration |
| `src/game/actions.ts` | every game mutation as data; `ActionDispatcher` validates, applies, reverts, logs |
| `src/game/sim.ts` | the battle: fixed-step (30 Hz), deterministic, renders via interpolation |
| `src/game/placement.ts` | deployment-phase input + the board (units, occupancy grid, spawn/move/rotate) |
| `src/game/units.ts` | unit type definitions, the `Unit` (pack) class, mesh builders, battle tints |
| `src/game/map.ts` | grid math, zones/flanks, ground + overlay textures |
| `src/game/settings.ts` | one JSON-serializable object defines a match; `Economy` |
| `src/game/cards.ts` / `items.ts` / `tech.ts` | specialist cards, round cards, pack runes (`items.ts`), per-type talents (`tech.ts`) |
| `src/game/ai.ts` | the built-in opponent — dispatches actions like any player |
| `src/game/net.ts` | PeerJS sessions, matchmaking endpoints, wire protocol, resume markers |
| `src/game/asyncMatch.ts` | correspondence matches: a `GuestSession` that answers in the host's place (see below) |
| `src/game/playerKey.ts` / `builds.ts` / `battleMemory.ts` / `turnLog.ts` | for those matches: device secret, older builds still online, kept battle outcomes, a turn in words |
| `src/ui/asyncPanel.ts` / `turnWindow.ts` / `turnCount.ts` / `turnAlerts.ts` | their windows, the count in the tab's title, notifications |
| `src/game/colors.ts` | canonical side colors (host blue, guest red, on both screens) |
| `src/ui/hud.ts` | the whole in-match UI (DOM overlay), incl. combat chat |
| `src/theme.ts` | every color and all CSS |
| `backend/*.php` | matchmaking, chat, match telemetry, open player/MMR, community suggestions (JSON files) |
| `src/game/telemetry.ts` | fire-and-forget match upload; analysis stays in clients |
| `src/game/account.ts` / `channel.ts` | open-track soft Elo; `BUILD_CHANNEL` seam for future Steam |

## The action system

**Every** game mutation flows through `ActionDispatcher.dispatch` — player
UI, the AI, and the network peer are just different action producers. No
other mutation channel exists. Consequences:

- `seed` + applied-action log = the complete save. Replays, single-player
  resume, and multiplayer reconnect all rebuild by re-dispatching the log
  (`Game.hydrate`), fast-forwarding battles headlessly.
- Undo = reverting a round's own actions newest-first. Every `apply` has an
  exact inverse in `revert`; log entries carry whatever the revert needs
  (`paid`, `from`, `unit`, …).
- `chooseCard`, `roundCard` and `endDeployment` are **not undoable**
  (`isUndoable`) — the card offers are gone and lock-ins are already with
  the peer.

**Adding a new action kind — checklist:**

1. Interface + union member in `actions.ts`, `apply` case (validate first,
   mutate second — return `false` rejects with zero side effects), `revert`
   case (or add it to the excluded list in `isUndoable`).
2. If it references units by id: add the case to `Game.swapPerspective`.
   **A missed case desyncs peers silently** — this is the one list that must
   stay in sync with the union.
3. Decide undoability; store revert data on the `LogEntry`.
4. Bump `GAME_VERSION` in `net.ts` (it changes game logic).

## Determinism rules (lockstep multiplayer)

Both peers hold the IDENTICAL board — the guest owns the far half and its
camera is rotated 180° (`map.ownAtFar`, `rig.setBaseHeading(π)`). Wire
translation is only: flip team + flip unit-id parity. No coordinates are
ever mirrored. The sim must then produce bit-identical results on both
clients:

- **No `Math.random()` anywhere the sim can see.** Match randomness comes
  from named, independent `mulberry32` streams: `seedFrom(seed, 'ai')`,
  `'cards-a'`, `'cards-b'`. Consuming one stream can never shift another.
  Purely visual randomness (particles, bob phases) is fine and encouraged
  to stay OUT of the streams. Local decisions that get *broadcast as
  actions* (e.g. the specialist auto-pick) may use `Math.random` — the
  result travels, the roll doesn't need to be reproducible.
- **No `Math.hypot`** — it is not IEEE-exact across engines. Use the local
  `hypot()` in `sim.ts` (plain sqrt is correctly rounded everywhere).
  Same reason: no `**` on floats in sim code.
- **Canonical ordering.** Unit ids are per-team counters with parity
  (`id = ++counter*2 + (player ? 0 : 1)`; the HOST's units are even *on the
  host's screen*). The sim sorts actors host-side-first by spawn order and
  keeps every neighborhood query (`nearby`) sorted — float accumulation
  order is part of the contract.
- **Fixed step, exact stop.** 30 Hz steps; rendering interpolates
  (`prevX/prevZ` → `rx/rz` with `alpha`). The update loop breaks *exactly*
  at the deciding step (`sim.finished`) — overshooting by one step is a
  desync.
- **Verification.** At every battle start both peers exchange a state hash
  (`Game.stateHash`, canonical host-first ordering). On mismatch the guest
  reloads and rebuilds from the host's log; a sessionStorage guard stops
  reload loops.
- Anything spawned OUTSIDE the action log (tower spawns, the archer
  specialist's free unit) must run identically during live play **and**
  hydration — it consumes unit ids, so skipping it in one path shifts every
  later id.

## Multiplayer flow

1. Matchmaking (`backend/matchmaking.php`) or direct room (`mechili-room-
   <name>`); host sends `setup` {version, seed, settings, names}.
2. Build-phase `action`/`undo` are **buffered on the sender** until the
   receiving peer locks in (`endDeployment`); then the backlog flushes and
   a `deployCaughtUp` ack follows. Battle starts only when both have locked
   **and** each has received the other's catch-up (avoids racing into battle
   before sells/buys arrive). Spectators default to battle-only vision;
   a player may grant live deploy vision for their own seat via the pause
   menu. Presentation intel fog remains for single-player. Undos mirror via
   an `undo` message (buffered the same way). Received events queue
   (`remoteQueue`) and apply once our game reaches their round.
3. Battle starts when BOTH sides sent `endDeployment`; battle speed is
   synced (`speed` message).
   **Sealed deployment** (`GameSettings.sealedDeploy`, on by default, `?sealed=0`
   on the host turns it off; 1v1 and 2v2, `src/game/sealedDeploy.ts`): points 2 and 3
   above describe an older protocol — today every action is sent at once. With
   the setting on, nobody can read the other side before both have locked in:
   the players facing the host send each action encrypted and the host stores
   it; the host's side goes out as one sealed box with its fingerprint when it
   locks in (`sealLock`). Once every seat has locked in, the host asks for the
   round's keys (`sealAsk`, `sealKey`) and hands over its own at battle start
   (`sealReveal`); each guest checks it against the first fingerprint of that
   round, also after a resync. Two allies exchange their
   secrets through the host, which cannot open them (`sealHello`,
   `sealShare`), and read each other's envelopes live. What cannot be opened is played without — a
   round never stalls.
4. Reconnect: both sides keep a sessionStorage `ResumeMarker`. The reloader
   re-opens its peer, sends `resume`; the survivor answers `state`
   {seed, settings, actions, battleElapsed} and the reloader hydrates —
   a live battle only up to the peer's clock.

`GAME_VERSION` gates all of this: bump it on ANY change to game logic,
hydration behavior, or the wire format.

## Correspondence matches

Two to four seats, for players never online at the same time (`?async=<id>.<token>`). There is no
host: `AsyncSession` in `asyncMatch.ts` looks like a guest's link to the game and
plays the referee locally. The game itself does not know the difference, except
for `GuestSession.hostless`: no resume marker, since nobody can be called back.

- `backend/correspondence.php` only stores moves, one log per seat, and hides a
  round from the other side until every seat has finished it; allies see each
  other's moves at once, as in a live match. A seat only ever plays the round after
  the last one all finished (`isInTurn`), so nobody can get ahead to look. It never
  runs the simulation: each browser replays the same logs, so every determinism
  rule above applies unchanged.
- An AI seat is played by one browser, an ally's if there is one
  (`runnerOf`; `writes` in the answer, `GuestSession.aiSeats` for the game). It
  sends their moves like its own; the others receive them like anybody's, so an AI
  need not be deterministic. Whoever runs an AI on the other side could read its
  moves, as a live host can.
- A player who gives up is replaced by the AI while their side still has a player,
  else the side has lost (`lostSide`). Who has kept the others waiting for a week
  can be counted as giving up (`goOn`). When the seats change, the game is rebuilt
  from the logs like after a reconnect (`takeRoster`, `takeOver`).
- Matches are set up in the Practice lobby (`openPracticeLobby(mode, true)`): free
  seats go to friends (one link each), to anyone, or to the AI. Saved maps are left
  out, they exist on one device only.
- A seat belongs to a device secret (`playerKey.ts`), never to a name. The server
  keeps only its SHA-256.
- A match keeps the build it was started with: `BUILD_ID` covers the content and
  the code in `src/`, so it changes even when `GAME_VERSION` does not. After an
  update the match is finished in its own build, `play-<version>-<build>.html`,
  which the deploy leaves online with its assets (`builds.ts`).
- `npm run check:correspondence` tests the backend on a local PHP server.

## Match telemetry

On `finishMatch` every real client POSTs a MatchRecord to `backend/stats.php`
— one JSON file per side under `stats/matches/`, atomic write, content-hash
dedupe (scoped by side). Failures are ignored. Bulk download
(`?action=bulk&fields=summary`) feeds client-side analysis
(`backend/stats.html`). Bump `BALANCE_PATCH_ID` in `telemetry.ts` when
tuning costs/stats for patches. The FTP deploy excludes `backend/stats/` so
collected matches survive releases.

**Schema 2** (current submits) adds:

- `channel`: `'open' | 'steam'` — balance collection is shared; ranked identity
  (`player.php`) stays open-only.
- `techs`: final talent loadout per unit type (union across seats on a side).
- `damage`: match-total combat damage dealt per unit type (summed from each
  battle's `sim.damageByType`).
- Full replay: by default the client sends the whole action log (a few KB
  to ~50 KB a match). Opt out with `?telemetryReplay=0` or
  `localStorage.mechili-telemetry-replay=0` — then `actions` is empty (seed +
  settings only, `matchKey` grouping still works). Watch/verify only work when
  `actions` is non-empty (`hasReplay` in `?action=grouped`).
- `quit: true`: the player gave up or left mid-match (Give up, quit to menu,
  closing the window) — the result is their defeat.

Admin can reclaim disk later:
`stats.php?action=stripReplay&key=<ADMIN_KEY>&before=<unix>&dryRun=1`
(clears `replay.actions`, keeps seed+settings; same key injection as chat).

`stats.html` dedupes dual submissions by `matchKey`, shows unit pick/win/
damage, and a unit×tech win-rate table. Schema-1 files still load; tech/
damage columns stay empty for those.

## Community suggestions

`backend/suggest.php` appends JSON items under `suggestions/data.json`
(honeypot + per-IP rate limit). The first suggestion each UTC day emails
`alex@feuerware.com` with a link to `backend/suggest.html` (admin key =
chat sticky `ADMIN_KEY`). List/delete require that key. FTP deploy excludes
`backend/suggestions/`.

## Open player profiles & soft MMR

`BUILD_CHANNEL = 'open'` (see `channel.ts`). Username is identity. Optional
password (bcrypt via PHP `password_hash`); no email reset — forget it and
the name is gone. Session token in localStorage (90 days). `player.php`
stores sharded profiles under `players/open/`, sessions under
`players/sessions/`, Elo on multiplayer results (host submit, protected
names need a valid token). AI games update W/L only. Steam builds will use
a separate stack and must not call this API. Menu shows `Name · MMR` (or just the name when
no session). Password APIs remain on the backend but are unused by the UI.
Ladder via `?action=ladder` / `stats.html`.
FTP deploy excludes `backend/players/`.

## Adding a unit type — checklist

1. Entry in `UNIT_TYPES` (`units.ts`): stats, footprint/formation,
   `targets` (can-attack matrix), `collisionRadius` + `colliders` (bullet
   hit spheres), talents, and a `build(parts)` mesh function. Flags:
   `flying` (altitude), `structure`, `extra` (+`shield`/`rocket`),
   `projectileSpeed`/`homing`/`splashRadius`. Price lives on the type
   (`cost`) next to hp/damage — not in GameSettings.
2. If shop-buyable: add to `SHOP_UNIT_IDS` in `cards.ts` and set
   `unlockCost` on the type in `units.ts`; consider starter cards /
   `SPECIALITY_UNLOCK`.
3. Nothing else — sim, placement, HUD, icons (`unitIcons.ts` renders
   thumbnails from the same builders) all read the type definition.
4. Bump `GAME_VERSION`.

Runes (`items.ts`), talents (`techCatalog.ts` / `tech.ts`), and cards (`cards.ts`) are pure
data — multipliers resolve in `TechTree.statsFor` → `Game.resolvedStats` →
sim `statsOf`; level scaling stays inside the sim (`levelMult`).

## Known quirks (deliberate or accepted)

- The AI doesn't use runes, selling, board extras, boosts, or flank
  deploys (it avoids flanks on purpose — it doesn't understand the spawn
  tax).
- A homing projectile whose victim dies mid-flight continues as a dumb
  bullet and may hit someone else.
- `damageByType` (post-battle report) records raw damage; `unit.damageDealt`
  is capped at the victim's remaining hp. Both on purpose.
- `roundCard` dispatch does not verify the card was in the drawn offer —
  the log stays valid even if offer computation ever changes.
- Shared material cache (`units.ts`) survives `disposeScene`; three.js
  re-uploads disposed materials on next use, so match restarts are fine.
