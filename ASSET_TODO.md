# Asset TODO — what other AIs still have to make

What we can't build in code: sounds and voices (ElevenLabs), icons (Gemini, white-glyph style,
see `misc/icons/STYLE.md`; **look in `misc/icons/bank/` first**), models (Tripo).
Checked against the repo on 2026-12-07. Tick off here when it ships.

## Sounds (ElevenLabs SFX)

### Ice (new, nothing yet — today the generic drip / lightning plays)
- [ ] `freeze` — a unit freezes solid: short crackle-snap of ice forming (positional, pack-scale quiet)
- [ ] `shatter` / `thaw` — the ice breaks off when it wears off or fire thaws it
- [ ] `spell_frost_spill` — the cast (like `spell_fire_spill`)
- [ ] `spell_frost_drop` — frost drops landing (now `hazard_drip`)
- [ ] `ground_frost` — frost settles on the ground (`groundFrost` event, silent)
- [ ] `water_freeze` — water freezing over (deep creak/crack)
- [ ] `ice_melt` — fire melts ice (hiss + crack)
- [ ] `frost_bolt` — the wizard's Frost Bolt (now the lightning crack)

### Missing for existing features
- [ ] `heal` / `heal_pulse` — Healing Prayer (events `heal`, `healPulse` are silent)
- [ ] Siege: ladder raised / pushed off, ram hitting the gate, siege tower rolling
- [ ] Gate opening / closing
- [ ] Moat / water: splash into water, drowning gurgle
- [ ] Knight gallop, trample hit; oliphant trumpet + stomp
- [ ] Boat: oars / hull on water

### Borrowed from other sounds (works, own take would be nicer)
- [ ] `flame_jet_start` (uses the dragon breath)
- [ ] `meteor_crush` (uses the great-meteor impact)
- [ ] `goblin_shot` (archer bank, quieter) — fine as is unless goblins get their own

## Voices (ElevenLabs; lines go in the unit's `voice.lines` first — short, 1–4 words)
Every voiced unit has all its files. Units with no voice at all:
- [x] `oliphant` — speaks with the War Mammoth draft's handler (audio.ts alias); its own take would be nicer
- [x] `ram`, `siegeTower`, `boat` (crew) — the living Farmer draft's voice (alias); own takes would be nicer
- [ ] `rocket`
- [x] `teutonic`, `teutonicRifleman`, `teutonicTank` — the Order Knight draft's voice (alias)
- (`wallArcher` uses the old archer voice via alias, the big `archer` the removed crossbowman's;
  walls / gate / shield need none)

## Icons (Gemini or the bank)
- [ ] Walkway (wall) — shares the plus icon with the extra deploy slot; nothing fitting in the bank
- [ ] Wall posts / stronghold archers — share `spec-archer` with the archer commander (bank: `tech-volley`?)
- [ ] Dragons (stage 3+): bank has `tactic-breath-frost`, `-fire`, `-acid`
- (tower upgrade and level-up share `ability-level` on purpose)

## Models (Tripo)
- [ ] Dragon (one mesh + rig, texture variants fire / ice / acid) and whelps — waiting on the prompts
  in the ice session
