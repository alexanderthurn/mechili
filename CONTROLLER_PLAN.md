# Controller plan

Goal: Melodan plays well with a controller. The target is the new Steam Controller (Xbox layout plus
two trackpads), and an Xbox / PlayStation pad must work too. Melodan stays a desktop game first.
The Steam Deck gets whatever falls out of this work for free; we don't chase "Verified", we just
don't build anything that would shut it out.

## Where we stand

`src/engine/gamepadCursor.ts` is a console-RTS virtual cursor in the style of Halo Wars:

| Input | Does |
|---|---|
| Left stick | moves the crosshair |
| A | clicks a HUD button / on the field: tap = click, hold = drag-select |
| B | cancel |
| X | rotate |
| Start | menu |
| Back | reset the view |
| Right stick | orbit; with LB/RB held it pans |
| LT / RT | zoom at the crosshair |

It works, but everything goes through the crosshair: each shop tile, each upgrade button and each
rune has to be steered to with the stick.

The browser Gamepad API (Electron) sees sticks, buttons and triggers only, **not the trackpads**.
What the trackpads do is Steam Input's business.

## Decisions

- Which trackpad does what (cursor or camera) can be **swapped in the game's settings**. The default
  is a proposal until it has been tried out:
  - **right trackpad = cursor** (as a mouse; a click on the pad = left click)
  - **left trackpad = camera pan**
- The left stick keeps moving the crosshair, for pads without trackpads.
- Steam Deck: no goal of its own (see above).

## Steps

1. **Steam Input default configuration** (Steamworks, almost no code).
   - Right trackpad: mouse, pad click = left click.
   - Left trackpad: directional pad that outputs W A S D (camera pan, as on the keyboard).
   - Sticks, triggers and face buttons: as in the game (gamepad).
   - Also a mirrored config ("left-handed") as an official alternative.
   - Until step 7 the pads are swapped in Steam's controller settings, not in the game.
2. **Button glyphs in the HUD.** While the controller is in use (`inputMode() === 'gamepad'`),
   buttons show their button, e.g. "Ⓨ End deployment". Xbox glyphs first; PlayStation and the
   Steam Controller later, through the Steam Input API (step 7).
3. **A HUD that works without the crosshair.**
   - **D-pad focus:** the D-pad moves a focus ring over the HUD buttons that can be seen, picking
     the nearest one in the pressed direction. A presses it, B leaves the focus. A select cycles
     its options with A. Moving the crosshair ends the focus. This one mechanism covers the shop,
     spells, runes, the unit panel, the replay controls and the menus.
   - **Fixed buttons for the most frequent actions:**
     - hold Y = End deployment / ▶ Test battle (held so it doesn't go off by accident)
     - later: an upgrade button for the selected unit, the tactics on a radial menu (held LB,
       chosen with a stick or the left trackpad)
4. **Aim assist for the crosshair.**
   - Snaps to grid cells while placing.
   - Sticks a little to units and buttons.
   - Speed follows the zoom.
   - D-pad + LB steps through your own units.
5. **Camera jumps.** Click the right stick = your own base; click the left stick = the front. In a
   replay, a button for the auto camera.
6. **Menus, lobby, settings.** Driven by D-pad focus (step 3). Text entry (names, chat) through
   Steam's on-screen keyboard (`ShowGamepadTextInput` / floating keyboard).
7. **Steam Input API** (Electron side, steamworks). The game registers actions (cursor, camera,
   buy, end deployment, …) with action sets per phase (deployment, battle, menu) and action layers
   for the trackpad split. That gives the **in-game setting "Swap trackpads"**, the right glyphs
   for every pad, and players can remap in Steam.
8. **Deck look.** Text legible at 1280 × 800, a graphics preset that runs smoothly there. Only if
   it ever becomes a goal.

## Status (2026-12-10)

Done in code (untested with a real controller):
- D-pad focus over every visible control: A presses it, on a select A steps the option, on a text
  field A opens Steam's keyboard; B leaves the focus
- Hold Y = End deployment / Test battle, with a Y glyph on the button
- Glyphs follow the pad in hand (Xbox letters, PlayStation symbols); a prompt line along the
  bottom of a match shows what each button does in the phase
- Aim assist: the crosshair slows over buttons
- L3 / R3: the camera glides to your base / the front (halfway between the bases)
- Steam's on-screen keyboard for text fields (steam-electron-build: `showFloatingKeyboard`)
- Settings → Controls: "Controller layout (Steam)" opens Steam's configurator for Melodan
  (steam-electron-build: `openControllerConfig`) — the trackpad swap lives there

Not done, on purpose:
- **Step 7 (Steam Input API, in-game trackpad swap):** with the API every button has to be bound
  in a Steam binding config made by hand in Steam's configurator; until there is one the
  controller does nothing at all in the game, and the API takes the pad away from the Gamepad API
  the game reads now. The swap is reached from the settings instead (Steam's layout), and step 1's
  two official layouts (normal / mirrored) give the choice.
- Radial tactics menu, snapping to units, stepping through your own units: after the first test.

## Steam Input API (2026-12-10, in code, untested)

- Actions in `src/engine/steamInputManifest.ts` (one set "Play": sticks `cursor`/`camera`,
  trackpads `cursor_pad`/`camera_pad` as mouse, triggers `zoom_in`/`zoom_out`, buttons laid out as
  the standard pad's); `steamInput.ts` hands them to Steam (steam-electron-build `steam.input`)
  and reads them as one more pad for GamepadCursor, plus the trackpads' movement.
- Right pad = cursor, left pad = grab the camera; "Swap the trackpads" in Settings → Controls.
- Haptic ticks on D-pad steps and when the crosshair reaches a button.
- Off with `localStorage.mechiliSteamInput = '0'`.
- Needs: the official binding for these actions, made in Steam's configurator and set as the
  default in Steamworks — until then a Steam Controller does nothing in the game.

## Open

- The default trackpad split, after he has tried the controller.
- Which actions get fixed buttons beyond End deployment (upgrade, sell, rotate, posts, …).
- Whether the radial tactics menu or D-pad focus is enough for spells.
