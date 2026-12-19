// Validates assets/data with the same loader the game runs — JSONC syntax, the
// generated JSON Schemas (fields and value types at every depth), ids vs file
// names, pack.jsonc listings — checks the schemas aren't stale against the
// TypeScript types, and that units.ts / unitModels.ts accept the result.
//
//   npm run check:content
//
// Runs the game modules through Vite's SSR loader, so TypeScript and
// import.meta.glob work exactly as in the build. A few browser globals are
// stubbed because some modules read them at import time.
const store = new Map();
globalThis.window = globalThis;
globalThis.localStorage = {
    getItem: (k) => store.get(k) ?? null,
    setItem: (k, v) => store.set(k, String(v)),
    removeItem: (k) => store.delete(k),
    key: () => null,
    length: 0,
};
globalThis.sessionStorage = globalThis.localStorage;
if (!globalThis.navigator) globalThis.navigator = { userAgent: 'node', language: 'en', languages: ['en'] };
globalThis.matchMedia = () => ({ matches: false, addEventListener() {}, removeEventListener() {} });
// a 2D context that accepts every call — procedural unit meshes paint canvas textures
const canvas2d = new Proxy(function () {}, { get: () => canvas2d, apply: () => canvas2d, set: () => true });
globalThis.document = {
    createElement: () => ({ getContext: () => canvas2d, style: {}, width: 0, height: 0 }),
    documentElement: { style: {} },
    addEventListener() {},
};
globalThis.addEventListener = () => {};

const { createServer } = await import('vite');
const server = await createServer({
    server: { middlewareMode: true },
    appType: 'custom',
    logLevel: 'silent',
});

let failed = false;
try {
    const { readFileSync } = await import('node:fs');
    const { collectAssetPaths, renderManifest } = await import('./gen-asset-manifest.mjs');
    const assets = collectAssetPaths();
    for (const p of assets.problems) {
        failed = true;
        console.error(`FAIL ${p}`);
    }
    if (readFileSync('src/game/assetManifest.ts', 'utf8') !== renderManifest(assets.paths)) {
        failed = true;
        console.error('FAIL src/game/assetManifest.ts is stale — run: npm run assets:manifest');
    } else if (!assets.problems.length) {
        console.log(`ok   asset manifest is current (${assets.paths.length} files, no hard-coded asset URLs)`);
    }
    const { generateContentSchemas } = await import('./gen-content-schema.mjs');
    const stale = generateContentSchemas().filter(({ file, text }) => {
        try {
            return readFileSync(file, 'utf8') !== text;
        } catch {
            return true;
        }
    });
    if (stale.length) {
        failed = true;
        console.error(`FAIL stale schema(s): ${stale.map((s) => s.file).join(', ')} — run: npm run content:schema`);
    } else {
        console.log('ok   content schemas match the TypeScript types');
    }

    const { BASE_PACK } = await server.ssrLoadModule('/src/game/content/basePack.ts');
    console.log(
        `ok   assets/data loads: ${BASE_PACK.roster.length} roster, ${BASE_PACK.offRoster.length} off-roster, ` +
            `${BASE_PACK.buildings.length} buildings, ${Object.keys(BASE_PACK.models).length} models`,
    );

    // the game's own consumers accept it: lookups resolve, procedural models exist
    const units = await server.ssrLoadModule('/src/game/units.ts');
    const models = await server.ssrLoadModule('/src/game/unitModels.ts');
    const anim = await server.ssrLoadModule('/src/game/unitAnimated.ts');
    console.log(
        `ok   units.ts resolves ${units.BASE_TYPES.roster.length} roster types; ` +
            `unitModels.ts resolves ${Object.keys(models.MODEL_SPECS).length} model specs; ` +
            `mixer rigs: ${Object.keys(anim.ANIM_SPECS).sort().join(', ') || 'none'}; ` +
            `GPU-skinned: ${Object.keys(models.MODEL_SPECS).filter(models.usesInstancedSkinModel).sort().join(', ')}; ` +
            `wings flap on ${Object.keys(models.MODEL_SPECS).filter(models.usesWingFlapModel).sort().join(', ')}`,
    );

    // ---- talents: behaviour comes from attributes, lookups go through the registry
    {
        const tech = await server.ssrLoadModule('/src/game/tech.ts');
        const sim = await server.ssrLoadModule('/src/game/sim.ts');
        const T = units.BASE_TYPES;
        const owns = (...ids) => (seat, typeId, techId) => ids.includes(techId);
        const wizard = T.require('wizard');
        const crow = T.require('crowRider');
        let ok = true;
        const expect = (cond, what) => {
            if (!cond) {
                ok = false;
                failed = true;
                console.error(`FAIL talents: ${what}`);
            }
        };
        const wizardTargets = tech.effectiveTargets(wizard, 0, owns('skyBind'), T);
        expect(wizardTargets.ground && wizardTargets.air, 'Sky Bind does not add both attack layers');
        expect(tech.effectiveTargets(wizard, 0, owns(), T) === wizard.targets, 'no talent changed the attack layers');
        expect(tech.effectiveFlying(wizard, 0, owns('skyLift'), T) === tech.SKY_LIFT_ALTITUDE, 'Sky Lift does not lift');
        expect(tech.effectiveFlying(wizard, -1, owns('skyLift'), T) === (wizard.flying ?? 0), 'a seatless pack got lifted');
        const unit = { summoned: false, items: [], seat: 0, type: crow };
        expect(sim.hasShieldHp(unit, owns('aegis'), T), 'Aegis grants no shield');
        expect(!sim.hasShieldHp(unit, owns('engines'), T), 'a shield without Aegis');
        expect(T.talent('nope') === null && T.talentsOf(T.require('hordeSpinne')).some((t) => t.id === 'spiderMother'), 'talent lookups');
        if (ok) console.log(`ok   talents: ${T.talents.size} from data; Sky Bind / Sky Lift / Aegis act through attributes`);
    }

    // ---- commanders & round cards: spell ids name real tactics (tactics are still code)
    {
        const cards = await server.ssrLoadModule('/src/game/cards.ts');
        const T = units.BASE_TYPES;
        let ok = true;
        const hidden = ['tutorial', 'tutorial2', 'tutorial3'].map((id) => T.commander(id));
        for (const card of [...T.commanders, ...hidden, ...T.roundCards]) {
            if (!card) {
                ok = false;
                continue;
            }
            for (const id of [...(card.forgeSpells ?? []), ...(card.tactics ?? [])]) {
                if (!T.tactic(id)) {
                    ok = false;
                    console.error(`FAIL ${card.id}: spell "${id}" is not a tactic`);
                }
            }
        }
        if (hidden.includes(null)) console.error('FAIL a tutorial commander is missing (tutorial, tutorial2, tutorial3)');
        const air = T.commander('air');
        if (!air || !cards.starterUnlockedUnits(air, T).includes('crowRider') || cards.starterUnlockedUnits(hidden[0], T).length !== 0) {
            ok = false;
            console.error('FAIL commander unlocks: signature unit missing or a tutorial commander unlocks units');
        }
        const giant = T.commander('giant');
        // any unit the discount reaches (prices move — don't name one here)
        const discount = giant?.effects?.unlockDiscount;
        const dear = discount ? T.roster.find((u) => T.unlockCost(u.id) >= discount.from) : undefined;
        if (!discount || !dear) {
            ok = false;
            console.error(`FAIL the Giant has no unlock discount, or no unit costs its ${discount?.from ?? '?'} to unlock`);
        } else {
            const full = T.unlockCost(dear.id);
            const cut = cards.unlockCostFor(dear.id, giant, T);
            if (cut !== Math.max(0, full - discount.amount) || cards.unlockCostFor(dear.id, air, T) !== full) {
                ok = false;
                console.error(`FAIL commander unlock discount does not follow effects.unlockDiscount (${dear.id}: ${full} → ${cut})`);
            }
        }
        if (T.commander('archer')?.effects?.giftUnit?.typeId !== 'archer' || T.commander('cost')?.effects?.unitStatsBonus !== -0.12) {
            ok = false;
            console.error('FAIL commander effects missing from data');
        }
        // a commander's own shop (The Komtur): its side buys and unlocks only from it
        {
            const komtur = T.commander('cursed');
            const shop = T.shopFor(komtur);
            const normal = T.shopFor(air);
            if (
                !komtur ||
                // offered only to the Komtur's army, never in the Standard pool
                !T.commanders.some((c) => c.id === 'cursed' && c.army === 'komtur') ||
                !shop.includes('hordeKomtur') ||
                shop.some((id) => T.shopUnitIds.includes(id)) ||
                normal.includes('hordeKomtur') ||
                !T.allShopUnitIds.includes('hordeSpinne') ||
                cards.starterUnlockedUnits(komtur, T).join() !== 'hordeZombie,bat' ||
                !Number.isFinite(cards.unlockCostFor('hordeKomtur', komtur, T))
            ) {
                ok = false;
                console.error(`FAIL komtur shop: ${JSON.stringify({ shop, starter: komtur && cards.starterUnlockedUnits(komtur, T) })}`);
            }
            // the ways of playing The Year survive the settings a match is built from
            const { normalizeGameSettings, DEFAULT_SETTINGS, climbAttackerTeam } = await server.ssrLoadModule('/src/game/settings.ts');
            const climb = normalizeGameSettings({
                ...DEFAULT_SETTINGS,
                climb: { rounds: 9, sideHp: 1, playerSupplyGrowthPerRound: 100, humanRole: 'defender', attackerCommander: 'cursed' },
            }).climb;
            const setMod = await server.ssrLoadModule('/src/game/settings.ts');
            const wishes = [
                [['attacker', undefined, 7], 0], [[undefined, 'attacker', 7], 1], [['defender', undefined, 7], 1],
                [['attacker', 'defender', 8], 0], [['attacker', 'attacker', 8], 0], [['attacker', 'attacker', 9], 1], [[undefined, undefined, 9], 1],
            ];
            for (const [[a, b, seed], want] of wishes) {
                if (setMod.yearAttackerFromWishes(a, b, seed) !== want) {
                    ok = false;
                    console.error(`FAIL Year roles: ${a}/${b} seed ${seed} → ${setMod.yearAttackerFromWishes(a, b, seed)}, expected ${want}`);
                }
            }
            if (setMod.yearWinner(['attacker', 'defender', 'attacker']) !== 'attacker' || setMod.yearWinner(['attacker', 'defender']) !== 'defender') {
                ok = false;
                console.error('FAIL yearWinner');
            }
            if (setMod.climbAttackerTeam({ rounds: 9, sideHp: 1, playerSupplyGrowthPerRound: 100, attackerSide: 1 }, 1) !== 'player') {
                ok = false;
                console.error('FAIL climbAttackerTeam by side');
            }
            if (climb?.attackerCommander !== 'cursed' || climbAttackerTeam(climb) !== 'enemy') {
                ok = false;
                console.error(`FAIL The Year variant lost in normalizeGameSettings: ${JSON.stringify(climb)}`);
            }
        }
        if (!ok) failed = true;
        else console.log(`ok   commanders: ${T.commanders.length} offered + ${hidden.length} hidden; ${T.roundCards.length} round cards; spell ids exist; commander shops (Komtur)`);
    }

    // ---- round gifts: every offer has four cards, one of them free, and the id alone gives the same card again
    {
        const gifts = await server.ssrLoadModule('/src/game/roundGifts.ts');
        const { mulberry32 } = await server.ssrLoadModule('/src/game/map.ts');
        const { DEFAULT_SETTINGS: prices } = await server.ssrLoadModule('/src/game/settings.ts');
        const T = units.BASE_TYPES;
        const problems = new Set();
        for (let round = 2; round <= 30; round++) {
            for (let seed = 0; seed < 600; seed++) {
                const theme = ['units', 'runes', 'spells'][seed % 3];
                const ctx = { types: T, prices, rng: mulberry32(round * 977 + seed * 13) };
                const offer = gifts.drawGiftOffer(round, theme, ctx);
                const at = `round ${round}, ${theme}: ${offer.map((c) => c.id).join(' | ')}`;
                if (offer.length !== 4) problems.add(`${offer.length} cards — ${at}`);
                if (!offer.some((c) => c.cost === 0)) problems.add(`none is free — ${at}`);
                if (new Set(offer.map((c) => c.id)).size !== offer.length) problems.add(`the same card twice — ${at}`);
                for (const c of offer) {
                    if (JSON.stringify(gifts.giftCard(c.id, round, T, prices)) !== JSON.stringify(c)) problems.add(`${c.id} reads differently — ${at}`);
                }
            }
        }
        if (problems.size > 0) {
            failed = true;
            for (const p of [...problems].slice(0, 10)) console.error(`FAIL round gifts: ${p}`);
        } else console.log('ok   round gifts: four cards an offer, one free, every theme, rounds 2–30');
        if (process.env.SHOW_GIFTS) {
            const text = await server.ssrLoadModule('/src/game/roundCardText.ts');
            for (let round = 2; round <= 16; round++) {
                console.log(`round ${round}, gift ${gifts.roundGift(round)}, ${gifts.giftTheme(round - 1)}`);
                for (let seed = 0; seed < 2; seed++) {
                    const offer = gifts.drawGiftOffer(round, gifts.giftTheme(round - 1), { types: T, prices, rng: mulberry32(round * 77 + seed) });
                    console.log('   ' + offer.map((c) => `${text.roundCardText(c, T).title}${c.unitLevel > 1 ? ` L${c.unitLevel}` : ''} (${c.value} → ${c.cost})`).join(' | '));
                }
            }
        }
    }

    // ---- tutorials: the units, footprints, talent and commanders the lessons are scripted around
    {
        const tutorial = await server.ssrLoadModule('/src/game/tutorial.ts');
        const basePackModule = await server.ssrLoadModule('/src/game/content/basePack.ts');
        const registry = await server.ssrLoadModule('/src/game/content/typeRegistry.ts');
        const problems = tutorial.tutorialContentProblems(units.BASE_TYPES);
        const dwarfText = readFileSync('assets/data/units/dwarf.jsonc', 'utf8').replace('"cols": 5, "rows": 2', '"cols": 4, "rows": 2');
        const wider = new registry.TypeRegistry(basePackModule.loadPackWithOverlay(new Map([['data/units/dwarf.jsonc', dwarfText]]), 'tutorial-check'));
        const caught = tutorial.tutorialContentProblems(wider).some((p) => p.includes('"dwarf" to be 5×2'));
        if (problems.length > 0 || !caught) {
            failed = true;
            for (const p of problems) console.error(`FAIL ${p}`);
            if (!caught) console.error('FAIL tutorial guard missed a changed dwarf footprint');
        } else {
            console.log('ok   tutorials: lesson units, footprints, talent and commanders present');
        }
    }

    // ---- level overlays: replacement by path, report, hash, data validation
    const resolver = await server.ssrLoadModule('/src/game/assets.ts');
    const pack = await server.ssrLoadModule('/src/game/content/basePack.ts');
    const enc = (text) => new TextEncoder().encode(text);
    const readBase = (rel) => readFileSync(`assets/${rel}`, 'utf8');
    // the base keep's HP, whatever it is tuned to — the level replaces it with another value
    const baseStronghold = readBase('data/buildings/stronghold.jsonc');
    const baseStrongholdHp = Number(/"hp": (\d+)/.exec(baseStronghold)[1]);
    const levelStrongholdHp = baseStrongholdHp + 2000;
    const stronghold = baseStronghold.replace(`"hp": ${baseStrongholdHp}`, `"hp": ${levelStrongholdHp}`);
    const iceWall = readBase('data/buildings/command-tower.jsonc')
        .replace('"id": "command-tower"', '"id": "ice-wall"')
        .replace('"name": "Vanguard"', '"name": "Ice Wall"')
        // a wall stands where a scenario puts it — no base anchor
        .replace('\n    "baseAnchor": "command",', '');
    const packWithWall = readBase('data/pack.jsonc').replace('"buildings": [', '"buildings": ["ice-wall", ');
    const levelFiles = (strongholdText) => [
        { path: 'textures/moon.webp', bytes: enc('a different moon') },
        { path: 'data/models/ice-wall.jsonc', bytes: enc('{ "file": "models/units/ice-wall.glb" }') },
        { path: 'models/units/ice-wall.glb', bytes: enc('glb bytes') },
        { path: 'textures/tpyo.webp', bytes: enc('nobody references me') },
        { path: '../escape.txt', bytes: enc('no') },
        { path: 'data/buildings/stronghold.jsonc', bytes: enc(strongholdText) },
    ];
    const expect = (cond, what) => {
        if (!cond) {
            failed = true;
            console.error(`FAIL overlay: ${what}`);
        }
        return cond;
    };
    const baseMoon = resolver.assetUrl('textures/moon.webp');
    const level = await resolver.buildAssetOverlay('frost-keep', levelFiles(stronghold));
    const again = await resolver.buildAssetOverlay('frost-keep', levelFiles(stronghold));
    const crlf = await resolver.buildAssetOverlay('frost-keep', levelFiles(stronghold.replace(/\n/g, '\r\n')));
    const changed = await resolver.buildAssetOverlay('frost-keep', levelFiles(stronghold.replace(`"hp": ${levelStrongholdHp}`, `"hp": ${levelStrongholdHp + 1}`)));
    let ok = true;
    ok = expect(JSON.stringify(level.report.replaced) === JSON.stringify(['data/buildings/stronghold.jsonc', 'textures/moon.webp']), `replaced = ${level.report.replaced}`) && ok;
    ok = expect(level.report.unreferenced.join() === 'textures/tpyo.webp', `unreferenced = ${level.report.unreferenced}`) && ok;
    ok = expect(level.report.invalid.join() === '../escape.txt', `invalid = ${level.report.invalid}`) && ok;
    ok = expect(level.hash === again.hash, 'hash is not stable') && ok;
    ok = expect(level.hash === crlf.hash, 'hash depends on line endings') && ok;
    ok = expect(level.hash !== changed.hash, 'hash ignores a changed value') && ok;
    resolver.installAssetOverlay(level);
    const net = await server.ssrLoadModule('/src/game/net.ts');
    ok = expect(resolver.assetUrl('textures/moon.webp') !== baseMoon, 'installed overlay does not replace the file') && ok;
    ok = expect(resolver.assetUrl('models/units/ogre.glb').length > 0, 'base files stop resolving under an overlay') && ok;
    ok = expect(net.currentContentHash() === `${net.BASE_CONTENT_HASH}+${level.hash}`, 'multiplayer hash ignores the overlay') && ok;
    resolver.clearAssetOverlay();
    ok = expect(resolver.assetUrl('textures/moon.webp') === baseMoon, 'clearing the overlay does not restore the base file') && ok;
    ok = expect(net.currentContentHash() === net.BASE_CONTENT_HASH, 'multiplayer hash keeps the cleared overlay') && ok;
    // data: an unlisted new building is an error; listing it in the level's pack.jsonc makes it valid
    let unlistedError = '';
    try {
        pack.loadPackWithOverlay(new Map([...level.dataFiles, ['data/buildings/ice-wall.jsonc', iceWall]]), 'frost-keep');
    } catch (e) {
        unlistedError = String(e.message);
    }
    ok = expect(unlistedError.includes('ice-wall.jsonc: not listed in pack.jsonc'), `unlisted building not reported (${unlistedError.split('\n')[0]})`) && ok;
    const levelPack = pack.loadPackWithOverlay(
        new Map([...level.dataFiles, ['data/buildings/ice-wall.jsonc', iceWall], ['data/pack.jsonc', packWithWall]]),
        'frost-keep',
    );
    ok = expect(levelPack.buildings.find((b) => b.id === 'stronghold')?.hp === levelStrongholdHp, "level's stronghold replacement not applied") && ok;
    ok = expect(levelPack.buildings.some((b) => b.id === 'ice-wall'), 'added building missing') && ok;
    {
        const { TypeRegistry } = await server.ssrLoadModule('/src/game/content/typeRegistry.ts');
        const levelTypes = new TypeRegistry(levelPack);
        ok = expect(levelTypes.baseBuildings.map((b) => b.id).join() === BASE_PACK.buildings.filter((b) => b.baseAnchor).map((b) => b.id).join() && levelTypes.baseBuilding('command')?.id === 'command-tower', 'an added building counts as a base building') && ok;
        let anchorError = '';
        try {
            pack.loadPackWithOverlay(
                new Map([...level.dataFiles, ['data/buildings/ice-wall.jsonc', iceWall.replace('"structure": true,', '"structure": true,\n    "baseAnchor": "command",')], ['data/pack.jsonc', packWithWall]]),
                'frost-keep',
            );
        } catch (e) {
            anchorError = String(e.message);
        }
        ok = expect(anchorError.includes('both stand at baseAnchor "command"'), `two buildings at one anchor not reported (${anchorError.split('\n')[0]})`) && ok;
    }
    ok = expect(BASE_PACK.buildings.find((b) => b.id === 'stronghold')?.hp === baseStrongholdHp, 'overlay validation changed the base game') && ok;
    let talentError = '';
    try {
        pack.loadPackWithOverlay(new Map([['data/units/dwarf.jsonc', readBase('data/units/dwarf.jsonc').replace('"legs"', '"legz"')]]), 'typo');
    } catch (e) {
        talentError = String(e.message);
    }
    ok = expect(talentError.includes('"talents" names "legz"'), `unknown talent id not reported (${talentError.split('\n')[0]})`) && ok;
    const runeErrorOf = (files) => {
        try {
            pack.loadPackWithOverlay(new Map(files), 'runes');
        } catch (e) {
            return String(e.message);
        }
        return '';
    };
    const addi = readBase('data/runes/addi.jsonc');
    // authored recipes are optional overrides now (the oven merges elementals by default),
    // so the overlay adds the recipes these two checks are about
    const withForge = (text, ingredients) =>
        text.replace('"tier": "advanced",', `"tier": "advanced", "forge": { "ingredients": ${ingredients} },`);
    const vigor = readBase('data/runes/vigor.jsonc');
    const dupRecipe = runeErrorOf([
        ['data/runes/addi.jsonc', withForge(addi, '["earth", "earth"]')],
        ['data/runes/vigor.jsonc', withForge(vigor, '["earth", "earth"]')],
    ]);
    ok = expect(dupRecipe.includes('already make "'), `duplicate forge recipe not reported (${dupRecipe.split('\n')[0]})`) && ok;
    const badIngredient = runeErrorOf([['data/runes/addi.jsonc', withForge(addi, '["earth", "eart"]')]]);
    ok = expect(badIngredient.includes('forge ingredient "eart" is no rune'), `unknown forge ingredient not reported (${badIngredient.split('\n')[0]})`) && ok;
    const badArmy = runeErrorOf([['data/commanders/air.jsonc', readBase('data/commanders/air.jsonc').replace('"goblin", "goblin", "goblin"', '"goblin", "gobiln", "goblin"')]]);
    ok = expect(badArmy.includes('names unit "gobiln"'), `unknown commander unit not reported (${badArmy.split('\n')[0]})`) && ok;
    const badGift = runeErrorOf([['data/commanders/archer.jsonc', readBase('data/commanders/archer.jsonc').replace('"typeId": "archer"', '"typeId": "archr"')]]);
    ok = expect(badGift.includes('names unit "archr"'), `unknown gift unit not reported (${badGift.split('\n')[0]})`) && ok;
    const badSpell = runeErrorOf([['data/commanders/air.jsonc', readBase('data/commanders/air.jsonc').replace('"fireSpill"', '"fireSpil"')]]);
    ok = expect(badSpell.includes('names spell "fireSpil"'), `unknown commander spell not reported (${badSpell.split('\n')[0]})`) && ok;
    const badSummon = runeErrorOf([['data/spells/spawnDwarves.jsonc', readBase('data/spells/spawnDwarves.jsonc').replace('"typeId": "dwarf"', '"typeId": "dwraf"')]]);
    ok = expect(badSummon.includes('spawns "dwraf"'), `unknown summon type not reported (${badSummon.split('\n')[0]})`) && ok;
    const badCore = runeErrorOf([['data/spells/oilSpill.jsonc', readBase('data/spells/oilSpill.jsonc').replace('"two-point"', '"point"')]]);
    ok = expect(badCore.includes('"targeting" must be "two-point"'), `core spell targeting change not reported (${badCore.split('\n')[0]})`) && ok;
    const unlistedRune = runeErrorOf([['data/runes/ice.jsonc', addi.replace('"id": "addi"', '"id": "ice"').replace(/"forge": \{[^}]*\},/, '')]]);
    ok = expect(unlistedRune.includes('ice.jsonc: not listed in pack.jsonc "runes"'), `unlisted rune not reported (${unlistedRune.split('\n')[0]})`) && ok;
    if (ok) console.log('ok   level overlays: replace/add by path, report, hash, data validation (talents, runes, recipes, commanders, spells), multiplayer hash');

    // ---- switching levels: caches told after the files switch, model data follows, bad data changes nothing
    const levels = await server.ssrLoadModule('/src/game/level.ts');
    // the hammerer: a rigged model ("instancedSkin" + "animation") — its clip data must follow the level
    const rigText = readFileSync('assets/data/models/hammerer.jsonc', 'utf8');
    const baseRigUrl = models.MODEL_SPECS.hammerer.url;
    let hookSaw = '';
    resolver.onAssetOverlaySwitch('check', () => {
        hookSaw = models.MODEL_SPECS.hammerer.url;
    });
    const rigMod = await resolver.buildAssetOverlay('rig-mod', [
        { path: 'models/units/hammerer.glb', bytes: enc('glb bytes') },
        { path: 'data/models/hammerer.jsonc', bytes: enc(rigText.replace('"speed": 1.35', '"speed": 0.75')) },
        { path: 'data/models/ice-wall.jsonc', bytes: enc('{ "file": "models/units/ogre.glb" }') },
        { path: 'data/buildings/ice-wall.jsonc', bytes: enc(iceWall) },
        { path: 'data/pack.jsonc', bytes: enc(packWithWall) },
    ]);
    let sw = true;
    sw = expect(models.isStructureModel('stronghold') && models.isStructureModel('shield') && !models.isStructureModel('archer'), 'structure models not taken from the structure flag') && sw;
    const on = await levels.switchLevel(rigMod);
    sw = expect(on === levels.activeLevel() && on.overlay === rigMod, 'switchLevel does not report the active level') && sw;
    sw = expect(hookSaw !== '' && hookSaw !== baseRigUrl, 'reload hooks did not run with the level installed') && sw;
    sw = expect(models.MODEL_SPECS.hammerer?.animation?.walk.speed === 0.75, "rigged model data does not follow the level") && sw;
    sw = expect('ice-wall' in models.MODEL_SPECS, "level's added model missing from MODEL_SPECS") && sw;
    sw = expect(models.isStructureModel('ice-wall') && on.types.byId('ice-wall')?.structure === true, "level's building is not a structure model") && sw;
    const off = await levels.switchLevel(null);
    sw = expect(off.overlay === null && off.types === units.BASE_TYPES, 'switching back does not restore the base registry') && sw;
    sw = expect(models.MODEL_SPECS.hammerer.url === baseRigUrl && hookSaw === baseRigUrl, 'switching back does not restore base files') && sw;
    sw = expect(models.MODEL_SPECS.hammerer?.animation?.walk.speed === 1.35, 'switching back does not restore rigged model data') && sw;
    sw = expect(!('ice-wall' in models.MODEL_SPECS), "level's model stays after switching back") && sw;
    sw = expect(!models.isStructureModel('ice-wall'), "level's building stays a structure model after switching back") && sw;
    const broken = await resolver.buildAssetOverlay('broken', [
        { path: 'data/models/hammerer.jsonc', bytes: enc(rigText.replace('"instancedSkin": true,', '')) },
    ]);
    let brokenError = '';
    await levels.switchLevel(broken).catch((e) => (brokenError = String(e.message)));
    sw = expect(brokenError.includes('"animation" needs "skinned": true'), `invalid level not rejected (${brokenError.split('\n')[0]})`) && sw;
    sw = expect(levels.activeLevel().overlay === null && resolver.activeAssetOverlay() === null, 'a rejected level changed the active files') && sw;
    sw = expect(models.MODEL_SPECS.hammerer.instancedSkin === true, 'a rejected level changed model data') && sw;
    if (sw) console.log('ok   level switch: reload hooks after install, model + animation data and structure flags follow, base restored, invalid level rejected');

    // ---- scenario packages: zip → files → known level → the one a match names
    {
        const zipMod = await server.ssrLoadModule('/src/game/content/zip.ts');
        // a tiny zip writer: stored and deflated entries (the reader ignores CRCs)
        const makeZip = async (entries) => {
            const parts = [];
            const central = [];
            let offset = 0;
            for (const { path, text, deflate } of entries) {
                const name = enc(path);
                const raw = enc(text);
                const data = deflate
                    ? new Uint8Array(await new Response(new Blob([raw]).stream().pipeThrough(new CompressionStream('deflate-raw'))).arrayBuffer())
                    : raw;
                const local = new DataView(new ArrayBuffer(30));
                local.setUint32(0, 0x04034b50, true);
                local.setUint16(8, deflate ? 8 : 0, true);
                local.setUint32(18, data.length, true);
                local.setUint32(22, raw.length, true);
                local.setUint16(26, name.length, true);
                parts.push(new Uint8Array(local.buffer), name, data);
                const cd = new DataView(new ArrayBuffer(46));
                cd.setUint32(0, 0x02014b50, true);
                cd.setUint16(10, deflate ? 8 : 0, true);
                cd.setUint32(20, data.length, true);
                cd.setUint32(24, raw.length, true);
                cd.setUint16(28, name.length, true);
                cd.setUint32(42, offset, true);
                central.push(new Uint8Array(cd.buffer), name);
                offset += 30 + name.length + data.length;
            }
            const cdSize = central.reduce((n, p) => n + p.length, 0);
            const eocd = new DataView(new ArrayBuffer(22));
            eocd.setUint32(0, 0x06054b50, true);
            eocd.setUint16(10, entries.length, true);
            eocd.setUint32(12, cdSize, true);
            eocd.setUint32(16, offset, true);
            return new Uint8Array(await new Blob([...parts, ...central, new Uint8Array(eocd.buffer)]).arrayBuffer());
        };
        const archerText = readBase('data/units/archer.jsonc').replace('"hp": 130', '"hp": 999');
        let zk = true;
        const zexpect = (cond, what) => {
            if (!cond) {
                zk = false;
                failed = true;
                console.error(`FAIL scenario: ${what}`);
            }
        };
        const zipped = await makeZip([
            { path: 'frost-keep/data/units/archer.jsonc', text: archerText, deflate: true },
            { path: 'frost-keep/textures/moon.webp', text: 'moon', deflate: false },
            { path: 'frost-keep/.DS_Store', text: 'junk', deflate: false },
            { path: '__MACOSX/frost-keep/._moon.webp', text: 'junk', deflate: false },
        ]);
        const files = levels.levelFilesFromArchive(await zipMod.readZip(zipped));
        // a flat archive whose only folder is data/ keeps its paths (the wrapper rule must not eat it)
        const flatDataOnly = levels.levelFilesFromArchive(
            await zipMod.readZip(await makeZip([{ path: 'data/units/archer.jsonc', text: archerText, deflate: true }])),
        );
        zexpect(flatDataOnly.map((f) => f.path).join() === 'data/units/archer.jsonc', `flat data-only zip lost its data folder: ${flatDataOnly.map((f) => f.path)}`);
        let nothingError = '';
        await levels
            .loadLevel('misplaced', [{ path: 'units/archer.jsonc', bytes: enc(archerText) }])
            .catch((e) => (nothingError = String(e.message)));
        zexpect(nothingError.includes('changes nothing'), 'a level that changes nothing was accepted');
        zexpect(files.map((f) => f.path).sort().join() === 'data/units/archer.jsonc,textures/moon.webp', `zip paths ${files.map((f) => f.path)}`);
        zexpect(new TextDecoder().decode(files.find((f) => f.path.endsWith('archer.jsonc'))?.bytes) === archerText, 'deflated entry does not round-trip');
        const { ref } = await levels.loadLevel('frost-keep', files);
        const again = await levels.loadLevel('other-name', files);
        zexpect(again.ref.hash === ref.hash && levels.knownLevels().filter((l) => l.hash === ref.hash).length === 1, 'same content loaded twice is not one level');
        zexpect(levels.isLevelAvailable(ref) && levels.isLevelAvailable(undefined), 'loaded level not available');
        zexpect(levels.isLevelActive(undefined) && !levels.isLevelActive(ref), 'base game should be active before prepareLevel');
        const prepared = await levels.prepareLevel(ref);
        zexpect(levels.isLevelActive(ref) && prepared.types.require('archer').hp === 999, "prepareLevel does not play the level's archer");
        zexpect(levels.activeLevelRef()?.hash === ref.hash, 'activeLevelRef does not name the active level');
        await levels.prepareLevel(undefined);
        zexpect(levels.isLevelActive(undefined) && units.BASE_TYPES.require('archer').hp === 130, 'back to base game failed');
        let unknownError = '';
        await levels.prepareLevel({ id: 'ghost', hash: 'f'.repeat(64) }).catch((e) => (unknownError = String(e.message)));
        zexpect(unknownError.includes('is not loaded'), 'unknown scenario did not fail');
        let badError = '';
        await levels
            .loadLevel('bad', [{ path: 'data/units/archer.jsonc', bytes: enc(archerText.replace('"hp": 999', '"hp": "lots"')) }])
            .catch((e) => (badError = String(e.message)));
        zexpect(badError.includes('hp') && !levels.knownLevels().some((l) => l.id === 'bad'), 'invalid scenario was accepted');
        // ---- transfer: host packs + chunks, guest requests batches, reassembles, same hash
        {
            const transfer = await server.ssrLoadModule('/src/game/levelTransfer.ts');
            const big = new Uint8Array(3 * 1024 * 1024 + 123);
            for (let i = 0; i < big.length; i++) big[i] = (i * 2654435761) >>> 24;
            const hostFiles = [...files, { path: 'textures/moon.webp', bytes: big }];
            const { ref: hostRef } = await levels.loadLevel('frost-keep-big', hostFiles);
            const sender = new transfer.LevelSender(levels.levelFiles(hostRef.hash));
            const receiver = new transfer.LevelReceiver(hostRef, sender.count);
            let requests = 0;
            let from = 0;
            while (from !== null && !receiver.complete()) {
                requests++;
                let next = null;
                for (const index of sender.batch(from)) next = receiver.add(index, sender.chunk(index)) ?? next;
                from = next;
                if (requests > sender.count + 2) break;
            }
            zexpect(receiver.complete(), `transfer incomplete after ${requests} requests (${sender.count} chunks)`);
            zexpect(requests === Math.ceil(sender.count / transfer.LEVEL_CHUNK_BATCH), `expected one request per batch, got ${requests}`);
            const received = receiver.complete() ? receiver.files() : [];
            const rebuilt = await server.ssrLoadModule('/src/game/assets.ts').then((a) => a.buildAssetOverlay('guest', received));
            zexpect(rebuilt.hash === hostRef.hash, 'received scenario hashes differently than the offer');
            let tamperError = '';
            try {
                const tiny = new transfer.LevelReceiver(hostRef, 1);
                tiny.add(0, btoa('x'.repeat(10)));
                tiny.files();
            } catch (e) {
                tamperError = String(e.message);
            }
            zexpect(tamperError.includes('truncated'), `a garbage package was not rejected (${tamperError})`);
            let hugeError = '';
            try {
                new transfer.LevelReceiver(hostRef, 100000);
            } catch (e) {
                hugeError = String(e.message);
            }
            zexpect(hugeError.includes('refusing'), 'an oversized scenario offer was accepted');
            const net = await server.ssrLoadModule('/src/game/net.ts');
            zexpect(
                net.isSameBaseBuild({ version: net.ourBuild().version, contentHash: `${net.BASE_CONTENT_HASH}+${hostRef.hash}` }) &&
                    !net.isSameBaseBuild({ version: net.ourBuild().version, contentHash: 'other+x' }),
                'base-build check for joining scenario rooms',
            );
            zexpect(net.contentHashFor(hostRef) === `${net.BASE_CONTENT_HASH}+${hostRef.hash}` && net.contentHashFor(undefined) === net.BASE_CONTENT_HASH, 'contentHashFor');
            // ---- a spectator of a scenario match: gated offer → chunks → resent handshake → admitted
            {
                await levels.prepareLevel(hostRef);
                const sync = await server.ssrLoadModule('/src/game/levelSync.ts');
                let handlers = null;
                const hub = net.SpectatorHub.openWith({ managesLiveness: true, listen: (h) => (handlers = h) }, () => {});
                const joins = [];
                hub.listen((name, build, link) => joins.push({ name, build, link }));
                const outbox = [];
                const link = { send: (m) => outbox.push(m), close: () => {} };
                handlers.onSpectate('watcher', { version: net.ourBuild().version, contentHash: net.BASE_CONTENT_HASH }, link);
                const offer = outbox.find((m) => m.type === 'levelOffer');
                zexpect(joins.length === 0 && offer?.gate === true && offer.level?.hash === hostRef.hash, 'a spectator without the scenario was not gated');
                handlers.onData(link, { type: 'levelRequest', hash: hostRef.hash, from: 0 });
                const chunks = outbox.filter((m) => m.type === 'levelChunk');
                zexpect(chunks.length === Math.min(transfer.LEVEL_CHUNK_BATCH, offer.chunks), `gated spectator got ${chunks.length} chunks`);
                // the joining side (same process here, so it already has the level): LevelDownload resolves at once
                const download = new sync.LevelDownload(offer.level, offer.chunks, () => {});
                const got = await download.done;
                zexpect(got?.hash === hostRef.hash, 'LevelDownload did not activate the offered level');
                handlers.onData(link, { type: 'spectate', name: 'watcher', version: net.ourBuild().version, contentHash: net.currentContentHash() });
                zexpect(joins.length === 1 && joins[0].name === 'watcher', 'the resent spectate handshake was not admitted');
                const otherBase = { version: net.ourBuild().version, contentHash: 'deadbeef' };
                handlers.onSpectate('stranger', otherBase, { send: (m) => outbox.push({ stranger: m }), close: () => {} });
                zexpect(joins.length === 2, 'a different base build must go to the version check, not the scenario gate');
                await levels.prepareLevel(undefined);
            }
            if (zk) console.log(`ok   scenario transfer: ${sender.count} chunks in ${requests} batched requests, same hash on arrival, garbage/oversized refused; spectators gated, served, admitted on resend`);
        }
        // ---- scenario format: fixture normalizes cleanly; errors and warnings are reported
        {
            const scen = await server.ssrLoadModule('/src/game/scenario/normalize.ts');
            const fixture = readFileSync('scripts/fixtures/scenarios/archer-vs-ogre/scenario.jsonc', 'utf8');
            const T = units.BASE_TYPES;
            const clean = scen.parseScenario(fixture, T);
            zexpect(clean.def !== null && clean.issues.length === 0, `fixture scenario has issues: ${clean.issues.map((i) => i.message).join('; ')}`);
            const variant = (edit) => {
                const raw = JSON.parse(JSON.stringify(clean.def));
                edit(raw);
                return scen.normalizeScenario(raw, T);
            };
            const messages = (r) => r.issues.map((i) => `${i.level}:${i.message}`).join(' | ');
            const unknownUnit = variant((d) => (d.scene.units[0].typeId = 'archr'));
            zexpect(scen.hasErrors(unknownUnit.issues) && messages(unknownUnit).includes('no unit or building type "archr"'), `unknown unit: ${messages(unknownUnit)}`);
            const offBoard = variant((d) => (d.scene.units[2].at.row = 999));
            zexpect(messages(offBoard).includes('outside the'), `off board: ${messages(offBoard)}`);
            const garrison = variant((d) => (d.scene.buildings.enemy.stronghold = { level: 1, garrison: 99 }));
            zexpect(messages(garrison).includes('garrison 99 but it has '), `garrison: ${messages(garrison)}`);
            const dropped = variant((d) => {
                d.scene.units[1].items = ['wind', 'nope'];
                d.scene.techs.player.archer = ['barrel', 'aegis'];
            });
            zexpect(!scen.hasErrors(dropped.issues) && dropped.def.scene.units[1].items.join() === 'wind' && dropped.def.scene.techs.player.archer.join() === 'barrel', `dropped warnings: ${messages(dropped)}`);
            const upgrades = variant((d) => (d.scene.upgrades = { player: { forge: ['fire', 'fire'], attackBoost: 2 }, enemy: {} }));
            zexpect(!scen.hasErrors(upgrades.issues), `upgrades: ${messages(upgrades)}`);
            const { swapSides, tidyDraft } = await server.ssrLoadModule('/src/game/scenario/editorDraft.ts');
            const tidy = tidyDraft(upgrades.def);
            const swapped = swapSides(T, tidy);
            zexpect(swapped.scene.upgrades.enemy.forge.join() === 'fire,fire' && JSON.stringify(swapSides(T, swapped)) === JSON.stringify(tidy), 'swapping the sides twice must give the same draft, its upgrades too');
            const badForge = variant((d) => (d.scene.upgrades = { player: { forge: ['nope'], hpBoost: 99 }, enemy: {} }));
            zexpect(messages(badForge).includes('not a base rune') && messages(badForge).includes('99 is not a tier'), `bad upgrades: ${messages(badForge)}`);
            const badShape = variant((d) => (d.rules.opponents = 'sleep'));
            zexpect(badShape.def === null && scen.hasErrors(badShape.issues), 'a schema violation must leave no def');
            const badVersion = variant((d) => (d.version = 2));
            zexpect(badVersion.def === null && messages(badVersion).includes('unsupported scenario version'), `version: ${messages(badVersion)}`);
            // a package holding only scenario.jsonc is a valid level, and the active level exposes the scenario
            const { ref: scenRef } = await levels.loadLevel('archer-vs-ogre', [{ path: 'scenario.jsonc', bytes: enc(fixture) }]);
            const act = await levels.prepareLevel(scenRef);
            const root = act.scenarios.get('scenario');
            zexpect(act.scenarios.size === 1 && root?.def?.name === 'Archer vs Ogre' && root.issues.length === 0, 'a lone root scenario.jsonc is not exposed as scenario "scenario"');
            await levels.prepareLevel(undefined);
            zexpect(levels.activeLevel().scenarios.size === 0 && levels.activeLevel().meta === null, 'the base game has scenarios');
            // several levels under scenarios/ + meta.jsonc naming them in order
            const second = fixture.replace('"id": "archer-vs-ogre"', '"id": "rematch"').replace('"name": "Archer vs Ogre"', '"name": "Rematch"');
            const metaText = JSON.stringify({
                version: 1, id: 'duel-series', name: 'Duel Series',
                levels: [{ scenario: 'first', title: 'First Duel', briefing: 'Hold the line.' }, { scenario: 'rematch', carryOver: 'army', unlocks: ['dwarf'] }],
            });
            // a list names a package's scenarios in meta.jsonc's order
            const reversedMeta = JSON.stringify({ ...JSON.parse(metaText), levels: [{ scenario: 'rematch' }, { scenario: 'first' }] });
            const summary = levels.summarizeLevel({ id: 'duel-series', hash: 'x' }, [
                { path: 'scenarios/first.jsonc', bytes: enc(fixture) },
                { path: 'scenarios/rematch.jsonc', bytes: enc(second) },
                { path: 'meta.jsonc', bytes: enc(reversedMeta) },
            ]);
            zexpect(summary.name === 'Duel Series' && summary.scenarios.map((sc) => `${sc.id}:${sc.name}`).join() === 'rematch:Rematch,first:Archer vs Ogre', `summarizeLevel: ${JSON.stringify(summary)}`);
            const { ref: seriesRef } = await levels.loadLevel('duel-series', [
                { path: 'scenarios/first.jsonc', bytes: enc(fixture) },
                { path: 'scenarios/rematch.jsonc', bytes: enc(second) },
                { path: 'meta.jsonc', bytes: enc(metaText) },
            ]);
            const series = await levels.prepareLevel(seriesRef);
            zexpect(series.scenarios.size === 2 && series.scenarios.get('rematch')?.def?.name === 'Rematch', 'package scenarios not read from scenarios/');
            zexpect(series.meta?.def?.levels.length === 2 && series.meta.issues.length === 0, `meta.jsonc not read: ${JSON.stringify(series.meta?.issues)}`);
            await levels.prepareLevel(undefined);
            const badMeta = scen.parseMeta(metaText.replace('"rematch"', '"remtach"'), new Set(['first', 'rematch']), T);
            zexpect(scen.hasErrors(badMeta.issues) && badMeta.issues[0].message.includes('no scenarios/remtach.jsonc'), 'a meta.jsonc level naming a missing scenario is not an error');
            // zip writer → reader round trip
            const zipped = zipMod.writeZip([{ path: 'scenarios/first.jsonc', bytes: enc(fixture) }, { path: 'models/x.bin', bytes: new Uint8Array([0, 1, 2, 255]) }]);
            const unzipped = await zipMod.readZip(zipped);
            zexpect(unzipped.length === 2 && new TextDecoder().decode(unzipped[0].bytes) === fixture && unzipped[1].bytes[3] === 255, 'writeZip output does not read back');
            // share code: text files through a chat line and back, media left out
            const shareMod = await server.ssrLoadModule('/src/game/scenario/shareCode.ts');
            const shared = await shareMod.encodeShareCode('duel series!', [
                { path: 'scenarios/first.jsonc', bytes: enc(fixture) },
                { path: 'meta.jsonc', bytes: enc(metaText) },
                { path: 'models/x.bin', bytes: new Uint8Array([0, 1, 2]) },
            ]);
            const back = await shareMod.decodeShareCode(`  ${shared.code}\n`);
            zexpect(shareMod.isShareCode(shared.code) && shared.skipped.join() === 'models/x.bin' && back.id === 'duel-series-' && back.files.length === 2 && new TextDecoder().decode(back.files[0].bytes) === fixture, `share code round trip: ${JSON.stringify({ skipped: shared.skipped, id: back.id, n: back.files.length })}`);
            let damaged = false;
            await shareMod.decodeShareCode(shared.code.slice(0, 30) + 'xx' + shared.code.slice(32)).catch(() => (damaged = true));
            zexpect(damaged, 'a damaged share code decodes');
            // match rules: normal matches keep today's behaviour; a scenario supplies its own
            const mr = await server.ssrLoadModule('/src/game/matchRules.ts');
            const setMod = await server.ssrLoadModule('/src/game/settings.ts');
            const ss = await server.ssrLoadModule('/src/game/scenario/scenarioSettings.ts');
            const normal = mr.resolveMatchRules(structuredClone(setMod.DEFAULT_SETTINGS), null);
            zexpect(normal.flanksOpenFromRound === 2 && normal.neutralOpenFromRound === 2 && normal.fixedSideHp === null && normal.enemyIntel === 'fogged' && normal.opponents === 'build' && normal.commander.mode === 'pick' && normal.fixedAtmosphere === null, `normal rules changed: ${JSON.stringify(normal)}`);
            const climb = mr.resolveMatchRules({ ...structuredClone(setMod.DEFAULT_SETTINGS), climb: { sideHp: 1 } }, null);
            zexpect(climb.fixedSideHp?.player === 1 && climb.fixedSideHp?.enemy === 1 && climb.enemyIntel === 'visible' && climb.flanksOpenFromRound === 2, `climb rules changed: ${JSON.stringify(climb)}`);
            const scenRules = mr.resolveMatchRules(structuredClone(setMod.DEFAULT_SETTINGS), clean.def);
            zexpect(scenRules.flanksOpenFromRound === null && scenRules.fixedSideHp?.enemy === 1000 && scenRules.opponents === 'lockInOnly' && scenRules.fixedAtmosphere?.season === 'autumn' && scenRules.playerUnlocks?.join() === 'archer' && scenRules.playerUnlockable?.length === 0 && normal.playerUnlockable === null, `scenario rules: ${JSON.stringify(scenRules)}`);
            const scenSettings = ss.applyScenarioToSettings(structuredClone(setMod.DEFAULT_SETTINGS), clean.def, scenRef, 'play');
            zexpect(scenSettings.map.zoneCols === 24 && scenSettings.seed === 1234 && scenSettings.economy.startingSupply === 300 && scenSettings.deploy.unitsPerRound === 2 && scenSettings.strongholdMode === 'none' && scenSettings.hordePreset === 'off' && scenSettings.level?.hash === scenRef.hash && scenSettings.scenario?.mode === 'play' && !scenSettings.scenario.draft, `scenario settings: ${JSON.stringify({ map: scenSettings.map, scenario: scenSettings.scenario })}`);
        }
        // ---- capture: a replay board → scenario → package → the same board back
        {
            const cap = await server.ssrLoadModule('/src/game/scenario/capture.ts');
            const pkgMod = await server.ssrLoadModule('/src/game/scenario/package.ts');
            const scen = await server.ssrLoadModule('/src/game/scenario/normalize.ts');
            const techMod = await server.ssrLoadModule('/src/game/tech.ts');
            const mr = await server.ssrLoadModule('/src/game/matchRules.ts');
            const setMod = await server.ssrLoadModule('/src/game/settings.ts');
            const T = units.BASE_TYPES;
            const settings = structuredClone(setMod.DEFAULT_SETTINGS);
            settings.seed = 77;
            const tree = new techMod.TechTree(2, T);
            tree.add(1, 'ogre', 'armor');
            const fake = (id, typeId, team, col, row, extra = {}) => ({
                id, type: T.require(typeId), team, cell: { col, row }, rotated: false, level: 1, items: [],
                consumed: false, summoned: false, hostUnitId: null, gridless: false, world: { x: 0, z: 0 }, ...extra,
            });
            const board = [
                fake(1, 'stronghold', 'enemy', 40, 60, { level: 2 }),
                fake(2, 'archer', 'enemy', 0, 0, { hostUnitId: 1, gridless: true }),
                fake(3, 'archer', 'player', 10, 20, { level: 3, items: ['fire'] }),
                fake(4, 'ogre', 'enemy', 30, 70, { rotated: true }),
                fake(5, 'hordeZombie', 'horde', 0, 0, { summoned: true }),
            ];
            const host = {
                    types: T, settings, rules: mr.resolveMatchRules(settings, null),
                    placement: { allUnits: () => board, map: { halfW: 160, halfH: 170 } },
                    techTree: tree, round: 3, hp: { player: 2500, enemy: 0 },
                    flanksOpen: true, neutralOpen: true,
                    atmosphere: { season: 'winter', weatherKind: 'snow', weatherIntensity: 0.9, timeOfDay: 'day' },
                    playerCommanderId: 'air', playerUnlocks: ['goblin', 'crowRider'], gameVersion: '0.9.0',
                    primarySeat: (team) => (team === 'player' ? 0 : 1),
                    baseRules: null,
            };
            const def = cap.captureScenario(host, 'Weird fight');
            const checked = scen.normalizeScenario(def, T);
            zexpect(checked.def !== null && !scen.hasErrors(checked.issues), `captured scenario has errors: ${checked.issues.map((i) => i.message).join('; ')}`);
            zexpect(def.scene.units.length === 2 && def.scene.units[0].team === 'player' && def.scene.units[0].items?.join() === 'fire' && def.scene.units[1].at.rotated === true, `captured units: ${JSON.stringify(def.scene.units)}`);
            zexpect(def.scene.buildings.enemy.stronghold?.level === 2 && def.scene.buildings.enemy.stronghold.garrison === 1 && def.scene.buildings.player.stronghold === false, `captured buildings: ${JSON.stringify(def.scene.buildings)}`);
            zexpect(def.scene.techs.enemy.ogre?.join() === 'armor' && def.rules.sideHp.enemy === 1 && def.rules.commander.mode === 'fixed' && def.rules.flanksOpenFromRound === 1 && def.rules.atmosphere.weather === 'snow' && def.rules.income.round1 === settings.economy.startingSupply + 2 * settings.economy.supplyGrowthPerRound, `captured rules: ${JSON.stringify(def.rules)}`);
            const files = pkgMod.scenarioPackageFiles(def);
            const { ref: capRef } = await levels.loadLevel(def.id, files);
            const act = await levels.prepareLevel(capRef);
            const back = act.scenarios.get(def.id);
            zexpect(files.some((f) => f.path === `scenarios/${def.id}.jsonc`) && back?.def?.scene.units.length === 2 && back.issues.every((i) => i.level !== 'error'), 'a captured package does not load back as the same scenario');
            // saving into a package: replace by id, add under a free id at the end of the order
            {
                const intoA = pkgMod.withScenarioInPackage(files, { ...def, name: 'Rematch', id: 'draft-1' }, def.id);
                const intoB = pkgMod.withScenarioInPackage(intoA.files, { ...def, name: 'Rematch', id: 'draft-2' }, def.id);
                const replaced = pkgMod.withScenarioInPackage(intoB.files, { ...def, seed: 77 }, def.id);
                const metaOf = (fs) => JSON.parse(new TextDecoder().decode(fs.find((f) => f.path === 'meta.jsonc').bytes));
                zexpect(intoA.id === 'rematch' && intoB.id === 'rematch-2' && replaced.id === def.id, `package ids: ${intoA.id} ${intoB.id} ${replaced.id}`);
                zexpect(metaOf(replaced.files).levels.map((l) => l.scenario).join() === `${def.id},rematch,rematch-2` && pkgMod.packageScenarioIds(replaced.files).length === 3, `package order: ${JSON.stringify(metaOf(replaced.files))}`);
                const renamed = pkgMod.withScenarioInPackage(replaced.files, { ...def, seed: 77 }, def.id, 'The Long March');
                zexpect(metaOf(renamed.files).name === 'The Long March' && metaOf(renamed.files).levels.length === 3, 'package rename lost');
                const { ref: chainRef } = await levels.loadLevel('chain', replaced.files);
                const chain = await levels.prepareLevel(chainRef);
                zexpect(chain.scenarios.size === 3 && chain.scenarios.get(def.id)?.def?.seed === 77 && chain.meta?.issues.length === 0, `saved-into package loads: ${JSON.stringify(chain.meta?.issues)}`);
                await levels.prepareLevel(undefined);
            }
            const withBase = cap.captureScenario({ ...host, baseRules: { ...def.rules, unlockable: ['dwarf'], loadout: { mode: 'open' } } }, 'Inherited');
            zexpect(withBase.rules.unlockable?.join() === 'dwarf' && withBase.rules.loadout?.mode === 'open' && def.rules.unlockable === undefined, 'capture does not inherit the original scenario rules');
            await levels.prepareLevel(undefined);
        }
        // ---- editor draft: a new board is valid, edits undo/redo, map change drops what no longer fits
        {
            const ed = await server.ssrLoadModule('/src/game/scenario/editorDraft.ts');
            const scen = await server.ssrLoadModule('/src/game/scenario/normalize.ts');
            const mr = await server.ssrLoadModule('/src/game/matchRules.ts');
            const setMod = await server.ssrLoadModule('/src/game/settings.ts');
            const ss = await server.ssrLoadModule('/src/game/scenario/scenarioSettings.ts');
            const T = units.BASE_TYPES;
            const blank = ed.newDraft('v0.0.0', T);
            const blankCheck = scen.normalizeScenario(blank, T);
            zexpect(blankCheck.def !== null && !scen.hasErrors(blankCheck.issues), `a new draft has errors: ${blankCheck.issues.map((i) => i.message).join('; ')}`);
            zexpect(ed.mapPresetOf(blank.map) === 'standard' && ed.hasBaseBuildings(T, blank, 'enemy'), 'a new draft is not the standard board with base buildings');
            zexpect(blank.rules.unlockedUnits?.length === T.shopUnitIds.filter((id) => !T.byId(id)?.secret).length && blankCheck.issues.every((i) => !i.message.includes('empty shop')), 'a new draft has no shop units');
            const emptyShop = structuredClone(blank);
            delete emptyShop.rules.unlockedUnits;
            zexpect(scen.normalizeScenario(emptyShop, T).issues.some((i) => i.message.includes('empty shop')), 'no commander + no shop units is not warned');
            const history = new ed.DraftHistory(blank);
            const withOgre = structuredClone(blank);
            withOgre.scene.units.push({ typeId: 'ogre', team: 'enemy', at: { col: 60, row: 60 }, level: 1 });
            zexpect(history.push(withOgre) && !history.push(structuredClone(withOgre)) && history.canUndo, 'draft history records no-ops or misses edits');
            zexpect(history.undo()?.scene.units.length === 0 && history.redo()?.scene.units.length === 1 && !history.canRedo, 'draft undo/redo broken');
            const tiny = ed.withMap(T, withOgre, ed.MAP_PRESETS.tiny);
            zexpect(tiny.removed.length === 1 && tiny.def.scene.units.length === 0 && ed.mapPresetOf(tiny.def.map) === 'tiny', 'a smaller board keeps units that no longer fit');
            const bare = ed.withBaseBuildings(T, blank, 'player', false);
            zexpect(!ed.hasBaseBuildings(T, bare, 'player') && ed.hasBaseBuildings(T, ed.withBaseBuildings(T, bare, 'player', true), 'player'), 'base building toggle broken');
            // editing / testing: no commander offer, the computer only locks in, nothing fogged
            const picky = structuredClone(blank);
            picky.rules.commander = { mode: 'pick' };
            picky.rules.opponents = 'build';
            picky.rules.enemyIntel = 'fogged';
            const authorRules = mr.resolveMatchRules(ss.applyScenarioToSettings(structuredClone(setMod.DEFAULT_SETTINGS), picky, undefined, 'author'), picky);
            const playRules = mr.resolveMatchRules(ss.applyScenarioToSettings(structuredClone(setMod.DEFAULT_SETTINGS), picky, undefined, 'play'), picky);
            zexpect(authorRules.commander.mode === 'none' && authorRules.opponents === 'lockInOnly' && authorRules.enemyIntel === 'visible', `editor rules: ${JSON.stringify(authorRules)}`);
            zexpect(playRules.commander.mode === 'pick' && playRules.opponents === 'build' && playRules.enemyIntel === 'fogged', 'play mode takes the editor overrides');
            zexpect(authorRules.flanksOpenFromRound === 1 && authorRules.neutralOpenFromRound === 1, 'the editor does not open the whole side');
            const authorSettings = ss.applyScenarioToSettings(structuredClone(setMod.DEFAULT_SETTINGS), picky, undefined, 'author');
            const testSettings = ss.applyScenarioToSettings(structuredClone(setMod.DEFAULT_SETTINGS), picky, undefined, 'test');
            zexpect(authorSettings.deploy.unitsPerRound >= 999 && authorSettings.economy.startingSupply >= 99_999 && testSettings.deploy.unitsPerRound === picky.rules.deploy.unitsPerRound, 'the editor purse / caps leak into test battles or are missing');
            // horde packs may stand in the forest ring; the other teams stay on the board
            const ring = structuredClone(blank);
            ring.scene.units.push({ typeId: 'ogre', team: 'enemy', at: { col: 30, row: 50 }, level: 1 });
            ring.scene.units.push({ typeId: 'ogre', team: 'horde', at: { col: -20, row: 10 }, level: 1 });
            zexpect(!scen.hasErrors(scen.normalizeScenario(ring, T).issues), 'a horde pack in the forest ring is refused');
            const farOut = structuredClone(ring);
            farOut.scene.units[1].at.col = -scen.HORDE_MARGIN_CELLS - 5;
            const offBoardEnemy = structuredClone(ring);
            offBoardEnemy.scene.units[0].at.col = -2;
            zexpect(scen.hasErrors(scen.normalizeScenario(farOut, T).issues) && scen.hasErrors(scen.normalizeScenario(offBoardEnemy, T).issues), 'packs too far out (or an enemy off the board) are accepted');
            // the enemy's view: turned around and swapped, twice = the same board
            const busy = structuredClone(ring);
            busy.scene.units.push({ typeId: 'archer', team: 'player', at: { col: 20, row: 8, rotated: true }, level: 3, items: ['wind'] });
            busy.scene.techs.player.archer = ['barrel'];
            busy.scene.buildings.enemy.stronghold = { level: 2 };
            busy.rules.sideHp = { player: 100, enemy: 200 };
            const tidyBusy = ed.tidyDraft(busy);
            const swapped = ed.swapSides(T, tidyBusy);
            zexpect(JSON.stringify(ed.swapSides(T, swapped)) === JSON.stringify(tidyBusy), 'swapping sides twice changes the board');
            const swappedArcher = swapped.scene.units.find((u) => u.typeId === 'archer');
            const cells = scen.boardCells(busy.map);
            zexpect(swappedArcher?.team === 'enemy' && swappedArcher.at.col === cells.cols - 20 - 2 && swapped.scene.techs.enemy.archer?.join() === 'barrel' && swapped.scene.buildings.player.stronghold?.level === 2 && swapped.rules.sideHp.player === 200, `swapSides: ${JSON.stringify(swappedArcher)} ${JSON.stringify(swapped.scene.buildings)}`);
            const mirrored = ed.mirrorSide(T, tidyBusy, 'player');
            const enemies = mirrored.scene.units.filter((u) => u.team === 'enemy');
            zexpect(enemies.length === 1 && enemies[0].typeId === 'archer' && mirrored.scene.techs.enemy.archer?.join() === 'barrel' && mirrored.scene.units.some((u) => u.team === 'horde'), `mirrorSide: ${JSON.stringify(mirrored.scene.units)}`);
            zexpect(!scen.hasErrors(scen.normalizeScenario(mirrored, T).issues), 'a mirrored board has errors');
            // army value: packs + levels + runes + talents with escalation
            {
                const prices = { levelCostFactor: 0.5, techCostEscalation: 200 };
                const v = ed.armyValue(T, tidyBusy, prices);
                const archer = T.byId('archer');
                const expectPlayer = archer.cost + 2 * Math.round((archer.levelBasis ?? archer.cost) * 0.5) + (T.rune('wind')?.cardCost ?? 0) + T.talent('barrel').cost;
                zexpect(v.player === expectPlayer && v.enemy === T.byId('ogre').cost && v.horde === T.byId('ogre').cost, `army value: ${JSON.stringify(v)} expected player ${expectPlayer}`);
                const two = structuredClone(tidyBusy);
                two.scene.techs.player.archer = ['barrel', 'ap'];
                zexpect(ed.armyValue(T, two, prices).player === expectPlayer + T.talent('ap').cost + 200, 'talent escalation not counted');
            }
            // the player's loadout under a scenario's rule
            const lo = await server.ssrLoadModule('/src/game/loadouts.ts');
            const own = { techs: { ogre: ['whirlwind', 'bloodRage'], mortar: ['barrel', 'autoloader'] } };
            const opened = lo.scenarioLoadout({ mode: 'open' }, own, T);
            const fixed = lo.scenarioLoadout({ mode: 'fixed', techs: { ogre: ['armor', 'nope'] } }, own, T);
            const narrowed = lo.scenarioLoadout({ mode: 'restrict', allow: { ogre: ['bloodRage', 'armor'], mortar: ['ap'] } }, own, T);
            zexpect(lo.scenarioLoadout({ mode: 'player' }, own, T) === own && opened.techs.ogre.length === T.byId('ogre').talents.length && opened.techs.mortar.length === T.byId('mortar').talents.length, `open loadout: ${JSON.stringify(opened.techs.ogre)}`);
            zexpect(fixed.techs.ogre.join() === 'armor' && fixed.techs.mortar.join() === 'barrel,autoloader', `fixed loadout: ${JSON.stringify(fixed.techs)}`);
            zexpect(narrowed.techs.ogre.join() === 'bloodRage' && narrowed.techs.mortar.join() === 'ap', `restricted loadout: ${JSON.stringify(narrowed.techs)}`);
            const fixedRule = structuredClone(blank);
            fixedRule.rules.loadout = { mode: 'fixed', techs: { ogre: ['armor', 'legs'], nobody: ['x'] } };
            const fixedCheck = scen.normalizeScenario(fixedRule, T);
            zexpect(!scen.hasErrors(fixedCheck.issues) && fixedCheck.def.rules.loadout.techs.ogre.join() === 'armor' && !('nobody' in fixedCheck.def.rules.loadout.techs), `loadout rule normalize: ${JSON.stringify(fixedCheck.def?.rules.loadout)}`);
        }
        if (zk) console.log('ok   scenarios: zip (stored, deflated, wrapper folder vs flat data/, junk skipped, no-op level rejected) → known level → prepareLevel plays it, base restored, invalid/unknown rejected; scenario format validated; match rules resolve (normal, climb, scenario); scenarios/ + meta.jsonc; zip write/read; share codes; replay capture round-trips and inherits rules; editor draft (new board valid, undo/redo, map change, editor rules and purse, horde ring, side swap, mirror, loadout rules)');
    }

    // ---- deformable board relief (terrainGrid.ts): exact, local, reversible, cheap
    {
        const three = await import('three');
        const { BattleMap, STANDARD_MAP } = await server.ssrLoadModule('/src/game/map.ts');
        let tk = true;
        const texpect = (cond, msg) => {
            if (!cond) {
                tk = false;
                console.error(`FAIL terrain: ${msg}`);
            }
        };
        const map = new BattleMap({ ...STANDARD_MAP });
        const grid = map.terrain;
        // nodes carry the procedural relief exactly; the sim reads the grid
        let worstNode = 0;
        for (let iz = 0; iz < grid.nz; iz += 5) {
            for (let ix = 0; ix < grid.nx; ix += 5) {
                const x = -map.halfW + ix * grid.cellX;
                const z = -map.halfH + iz * grid.cellZ;
                worstNode = Math.max(worstNode, Math.abs(map.heightAt(x, z) - map.proceduralHeightAt(x, z)));
            }
        }
        texpect(worstNode < 1e-5, `grid nodes differ from the relief by ${worstNode}`);
        grid.takeDirty();
        const before = Float32Array.from(grid.heights);
        const sumBefore = grid.checksum();
        // a hammer: flat inside, untouched outside its reach
        grid.flattenRect(20, -30, 10, 6, 0.4, 5);
        texpect(Math.abs(map.heightAt(20, -30) - 5) < 1e-4, `flatten center at ${map.heightAt(20, -30)}`);
        let outsideChanged = 0;
        for (let i = 0; i < before.length; i++) {
            const x = -map.halfW + (i % grid.nx) * grid.cellX;
            const z = -map.halfH + Math.floor(i / grid.nx) * grid.cellZ;
            if (Math.hypot(x - 20, z + 30) > Math.hypot(10, 6) + 0.01 && grid.heights[i] !== before[i]) outsideChanged++;
        }
        texpect(outsideChanged === 0, `${outsideChanged} nodes changed outside the hammer`);
        const dirty = grid.takeDirty();
        texpect(!!dirty && dirty.x1 - dirty.x0 < 14 && dirty.z1 - dirty.z0 < 14, `dirty rect too large: ${JSON.stringify(dirty)}`);
        grid.crater(-40, 50, 6, 2);
        const craterBase = map.proceduralHeightAt(-40, 50);
        const craterWant = Math.max(craterBase - 2, Math.min(craterBase, 0));
        texpect(Math.abs(map.heightAt(-40, 50) - craterWant) < 0.05, `crater depth ${map.heightAt(-40, 50)}, want ${craterWant}`);
        texpect(grid.checksum() !== sumBefore, 'checksum ignores deformation');
        // the same effects in the same order give the same ground (determinism)
        const twin = new BattleMap({ ...STANDARD_MAP });
        twin.terrain.flattenRect(20, -30, 10, 6, 0.4, 5);
        twin.terrain.crater(-40, 50, 6, 2);
        texpect(twin.terrain.checksum() === grid.checksum(), 'same effects, different ground');
        // mesh copy: vertices = grid, only the changed rows uploaded
        const geo = new three.PlaneGeometry(map.width, map.height, map.cols * 2, map.rows * 2);
        geo.rotateX(-Math.PI / 2);
        const rect = { x0: 0, z0: 0, x1: grid.nx - 1, z1: grid.nz - 1 };
        grid.writeToGeometry(geo, rect);
        const gp = geo.attributes.position;
        let worstMesh = 0;
        for (let i = 0; i < gp.count; i += 97) worstMesh = Math.max(worstMesh, Math.abs(gp.getY(i) - map.heightAt(gp.getX(i), gp.getZ(i))));
        texpect(worstMesh < 1e-4, `mesh vertices off the grid by ${worstMesh}`);
        texpect(Math.abs(geo.attributes.normal.getY(0) - 1) < 0.2, 'normals not pointing up');
        // height band: no crater or hammer digs the board below y 0 or piles it above y 21
        {
            const deep = new BattleMap({ ...STANDARD_MAP });
            deep.terrain.crater(10, 10, 12, 50);
            deep.terrain.flattenRect(-30, -20, 10, 6, 0.3, -20);
            let lowest = Infinity;
            let lowestBase = Infinity;
            for (let i = 0; i < deep.terrain.heights.length; i++) {
                const x = -deep.halfW + (i % deep.terrain.nx) * deep.terrain.cellX;
                const z = -deep.halfH + Math.floor(i / deep.terrain.nx) * deep.terrain.cellZ;
                lowest = Math.min(lowest, deep.terrain.heights[i]);
                lowestBase = Math.min(lowestBase, deep.proceduralHeightAt(x, z));
            }
            texpect(lowest >= Math.min(0, lowestBase) - 1e-5, `ground dug below sea level: ${lowest}`);
            deep.terrain.crater(40, -10, 12, -80);
            deep.terrain.flattenRect(-60, 20, 10, 6, 0.3, 60);
            let highest = -Infinity;
            for (let i = 0; i < deep.terrain.heights.length; i++) highest = Math.max(highest, deep.terrain.heights[i]);
            texpect(highest <= 21 + 1e-5, `ground piled above the ceiling: ${highest}`);
        }
        // generated terrain shapes: fair (point symmetric), meet the meadow at y 0, stay inside the board's height band
        {
            const { TERRAIN_SHAPES } = await server.ssrLoadModule('/src/game/terrainShapes.ts');
            for (const shape of TERRAIN_SHAPES) {
                const sm = new BattleMap({ ...STANDARD_MAP }, shape);
                let asym = 0;
                let edge = 0;
                let lo = Infinity;
                let hi = -Infinity;
                for (let z = -sm.halfH; z <= sm.halfH; z += 4) {
                    for (let x = -sm.halfW; x <= sm.halfW; x += 4) {
                        const h = sm.proceduralHeightAt(x, z);
                        if (shape !== 'standard') asym = Math.max(asym, Math.abs(h - sm.proceduralHeightAt(-x, -z)));
                        if (Math.abs(x) === sm.halfW || Math.abs(z) === sm.halfH) edge = Math.max(edge, Math.abs(h));
                        lo = Math.min(lo, h);
                        hi = Math.max(hi, h);
                    }
                }
                texpect(asym < 1e-9, `terrain ${shape}: sides differ by ${asym}`);
                if (shape === 'islands') continue; // open sea round it, below the meadow on purpose
                texpect(edge < 1e-6, `terrain ${shape}: board edge at ${edge}, the meadow is at 0`);
                texpect(lo >= -1e-9 && hi <= 21, `terrain ${shape}: heights ${lo}…${hi} outside 0…21`);
            }
        }
        // healing between rounds: 0 keeps it, 0.5 halfway back, 1 back to normal
        const deformed = Float32Array.from(grid.heights);
        grid.heal(0);
        texpect(grid.heights.every((v, i) => v === deformed[i]), 'heal(0) changed the ground');
        grid.heal(0.5);
        const iCenter = Math.round((-30 + map.halfH) / grid.cellZ) * grid.nx + Math.round((20 + map.halfW) / grid.cellX);
        const halfway = before[iCenter] + (deformed[iCenter] - before[iCenter]) * 0.5;
        texpect(Math.abs(grid.heights[iCenter] - halfway) < 1e-4, `heal(0.5) at ${grid.heights[iCenter]}, expected ${halfway}`);
        grid.heal(1);
        texpect(grid.checksum() === sumBefore, 'heal(1) does not restore the relief');
        grid.flattenRect(20, -30, 10, 6, 0.4, 5);
        // reset: exactly the undeformed relief again
        grid.reset();
        texpect(grid.checksum() === sumBefore && grid.heights.every((v, i) => v === before[i]), 'reset does not restore the relief');
        // cost: lookups and many craters
        const lookups = 2_000_000;
        let t0 = performance.now();
        let acc = 0;
        for (let i = 0; i < lookups; i++) acc += map.heightAt(((i * 37) % 300) - 150, ((i * 53) % 270) - 135);
        const lookupNs = ((performance.now() - t0) * 1e6) / lookups;
        t0 = performance.now();
        let proc = 0;
        for (let i = 0; i < lookups / 4; i++) proc += map.proceduralHeightAt(((i * 37) % 300) - 150, ((i * 53) % 270) - 135);
        const procNs = ((performance.now() - t0) * 1e6) / (lookups / 4);
        t0 = performance.now();
        for (let i = 0; i < 1000; i++) grid.crater(((i * 31) % 280) - 140, ((i * 17) % 250) - 125, 3 + (i % 4), 0.6);
        const cratersMs = performance.now() - t0;
        t0 = performance.now();
        const full = grid.takeDirty();
        if (full) grid.writeToGeometry(geo, full);
        const uploadMs = performance.now() - t0;
        grid.reset();
        texpect(Number.isFinite(acc + proc), 'lookup produced NaN');
        if (!tk) failed = true;
        else
            console.log(
                `ok   terrain grid: nodes exact, hammer flat inside / untouched outside, crater, deterministic, mesh copy, healing 0 / 0.5 / 1, reset exact · lookup ${lookupNs.toFixed(0)} ns (procedural ${procNs.toFixed(0)} ns) · 1000 craters ${cratersMs.toFixed(1)} ms · full-board mesh write ${uploadMs.toFixed(1)} ms`,
            );
    }

    // ---- static maps (assets/data/landscapes/): capture → file → apply keeps every height in place
    {
        const three = await import('three');
        const land = await server.ssrLoadModule('/src/game/landscape.ts');
        const grid = await server.ssrLoadModule('/src/game/outerGroundGrid.ts');
        const { BattleMap, STANDARD_MAP } = await server.ssrLoadModule('/src/game/map.ts');
        let lk = true;
        const lexpect = (cond, msg) => {
            if (!cond) {
                lk = false;
                console.error(`FAIL landscape: ${msg}`);
            }
        };
        const map = new BattleMap({ ...STANDARD_MAP });
        // a smooth test surface — a hill that isn't symmetric, so a shift would show
        // (0 at the board edge like the real terrain; the hill sits where the ultra mesh is fine)
        const past = (x, z) => Math.hypot(Math.max(0, Math.abs(x) - map.halfW), Math.max(0, Math.abs(z) - map.halfH));
        const f = (x, z) => Math.min(1, past(x, z) / 40) * (30 * Math.exp(-(((x - 380) / 60) ** 2) - (((z + 90) / 45) ** 2)) + 0.02 * past(x, z));
        const g = (x, z) => 2 * Math.sin(x / 20) * Math.cos(z / 17);
        const boardGeo = new three.PlaneGeometry(map.width, map.height, map.cols * 2, map.rows * 2);
        boardGeo.rotateX(-Math.PI / 2);
        const bp = boardGeo.attributes.position;
        for (let i = 0; i < bp.count; i++) bp.setY(i, g(bp.getX(i), bp.getZ(i)));
        const boardMesh = new three.Mesh(boardGeo);
        const size = 2 * (Math.max(map.halfW, map.halfH) + 500);
        const outerOf = (dense, sparse) => {
            const geo = grid.createOuterGroundGeometry(size, 170, { dense, mountainSparse: sparse, halfW: map.halfW, halfH: map.halfH });
            const pos = geo.attributes.position;
            for (let i = 0; i < pos.count; i++) {
                const x = pos.getX(i);
                const z = pos.getZ(i);
                pos.setY(i, Math.abs(x) <= map.halfW && Math.abs(z) <= map.halfH ? 0 : f(x, z));
            }
            const grass = new Float32Array(pos.count);
            for (let i = 0; i < pos.count; i++) grass[i] = pos.getX(i) > 300 ? 1 : 0;
            geo.setAttribute('aGrass', new three.BufferAttribute(grass, 1));
            return new three.Mesh(geo);
        };
        const ultra = outerOf(true, false);
        const plants = [{ kind: 'oak', x: 250, z: -80, sc: 1, yaw: 0.5 }];
        const data = land.captureLandscape({ id: 'test', name: 'Test', map, boardMesh, outerMesh: ultra, plants, plantClears: [{ x: 1, z: 2, r: 3 }] });
        lexpect(!!data, 'capture failed');
        if (data) {
            const file = JSON.parse(JSON.stringify(land.encodeLandscape(data)));
            const back = land.decodeLandscape(file);
            lexpect(land.landscapeFits(back, map), 'decoded landscape does not fit its board');
            lexpect(back.plants.length === 1 && back.plantClears.length === 1, 'plants lost');
            // board: exact at its vertices (up to the 0.02 storage step)
            const board = land.landscapeBoardSampler(back);
            let worstBoard = 0;
            for (let i = 0; i < bp.count; i += 7) worstBoard = Math.max(worstBoard, Math.abs(board(bp.getX(i), bp.getZ(i)) - bp.getY(i)));
            lexpect(worstBoard < 0.011, `board heights off by ${worstBoard.toFixed(3)}`);
            // outer: no shift, no inflation — the hilltop stays where and how high it was
            const outer = land.landscapeOuterSampler(back);
            let worstOuter = 0;
            let bias = 0;
            let n = 0;
            for (let x = map.halfW + 20; x < map.halfW + 480; x += 13) {
                for (let z = -map.halfH - 400; z < map.halfH + 400; z += 11) {
                    const err = outer(x, z) - f(x, z);
                    worstOuter = Math.max(worstOuter, Math.abs(err));
                    bias += err;
                    n++;
                }
            }
            lexpect(worstOuter < 0.6 && Math.abs(bias / n) < 0.05, `outer heights off by up to ${worstOuter.toFixed(3)} (mean ${(bias / n).toFixed(3)})`);
            lexpect(Math.abs(outer(380, -90) - f(380, -90)) < 0.3, 'hilltop moved');
            lexpect(outer(0, 0) === 0 && outer(map.halfW - 1, 0) === 0, 'outer height under the board');
            // another tier's mesh (high: coarser mountains) stands exactly on the map at its vertices
            const high = outerOf(false, true);
            land.applyLandscapeToOuterGeometry(high.geometry, back, { heights: true });
            const hp = high.geometry.attributes.position;
            let worstHigh = 0;
            for (let i = 0; i < hp.count; i += 5) {
                const x = hp.getX(i);
                const z = hp.getZ(i);
                worstHigh = Math.max(worstHigh, Math.abs(hp.getY(i) - outer(x, z)));
            }
            lexpect(worstHigh < 1e-4, `high-tier drape off by ${worstHigh.toFixed(4)}`);
            const paint = high.geometry.getAttribute('aGrass');
            lexpect(paint.getX(hp.count - 1) > 0.9, 'paint lost on the other tier');
            // load → save → load on the same tier: nothing drifts or grows
            const reload = outerOf(true, false);
            land.applyLandscapeToOuterGeometry(reload.geometry, back, { heights: true });
            const again = land.captureLandscape({ id: 'test', name: 'Test', map, boardMesh, outerMesh: reload, plants, plantClears: [] });
            let drift = 0;
            let growth = 0;
            for (let i = 0; i < back.outerHeights.length; i++) {
                const d = again.outerHeights[i] - back.outerHeights[i];
                drift = Math.max(drift, Math.abs(d));
                growth += d;
            }
            growth /= back.outerHeights.length;
            lexpect(drift < 0.35 && Math.abs(growth) < 0.01, `heights drift by up to ${drift.toFixed(3)} (mean ${growth.toFixed(4)}) on a second save`);
        }
        // the maps that ship: every file decodes
        for (const id of land.landscapeIds()) {
            try {
                const loadedMap = await land.loadLandscape(id);
                lexpect(loadedMap.board.length > 0, `${id}: empty board`);
            } catch (e) {
                lexpect(false, `${id}: ${e instanceof Error ? e.message : e}`);
            }
        }
        if (!lk) failed = true;
        else console.log(`ok   landscapes: capture → file → decode keeps board heights exact and outer hills in place (no shift, no inflation, no drift), drapes any tier; ${land.landscapeIds().length} bundled map(s) decode`);
    }

    // ---- shared 2v2 forge: each seat owns its own block of oven slots, so the
    // two seats' actions give the same oven in any arrival order
    {
        const { ActionDispatcher } = await server.ssrLoadModule('/src/game/actions.ts');
        const RUNES = ['earth', 'fire', 'wind', 'water'];
        let seed = 7;
        const rnd = () => (seed = (seed * 1103515245 + 12345) >>> 0) / 4294967296;
        const pick = () => RUNES[(rnd() * 4) | 0];
        const script = (seat) =>
            Array.from({ length: 10 }, () => {
                const r = rnd();
                if (r < 0.45) return { kind: 'forgeInsert', team: 'player', seat, itemId: pick(), ...(rnd() < 0.5 ? { slot: (rnd() * 7) | 0 } : {}) };
                if (r < 0.6) return { kind: 'forgeFill', team: 'player', seat, itemIds: [pick(), pick()].slice(0, 1 + ((rnd() * 2) | 0)) };
                if (r < 0.85) return { kind: 'forgeRemove', team: 'player', seat, slot: (rnd() * 6) | 0, itemId: pick() };
                return { undo: true, seat };
            });
        const run = (seats, bags, order) => {
            const ctx = {
                types: { rune: (id) => (RUNES.includes(id) ? { id } : undefined) },
                seats,
                clock: () => ({ round: 3, phase: 'deploy' }),
                forgeLitBy: { player: null, enemy: null },
                forgeSlots: { player: Array(6).fill(null), enemy: [] },
                items: bags.map((b) => b.slice()),
            };
            const d = new ActionDispatcher(ctx);
            const res = {};
            for (const a of order) (res[a.seat] ??= []).push(a.undo ? d.undoLast(3, a.seat) : d.dispatch(a));
            return JSON.stringify([ctx.forgeSlots.player, ctx.items.map((b) => b.slice().sort()), res]);
        };
        let bad = '';
        for (const seats of [
            [{ team: 'player' }, { team: 'player' }, { team: 'enemy' }, { team: 'enemy' }],
            [{ team: 'enemy' }, { team: 'player' }, { team: 'enemy' }, { team: 'player' }],
        ]) {
            const ids = seats.flatMap((s, i) => (s.team === 'player' ? [i] : []));
            for (let trial = 0; trial < 500 && !bad; trial++) {
                const bags = seats.map(() => Array.from({ length: 5 }, pick));
                const a = script(ids[0]);
                const b = script(ids[1]);
                const base = run(seats, bags, [...a, ...b]);
                const oven = JSON.parse(base)[0];
                oven.forEach((s, i) => {
                    if (s && ids.indexOf(s.seat) !== Math.floor(i / 3)) bad ||= `seat ${s.seat} rune in slot ${i}`;
                });
                for (let k = 0; k < 4 && !bad; k++) {
                    const order = [];
                    let i = 0, j = 0;
                    while (i < a.length || j < b.length) order.push(j >= b.length || (i < a.length && rnd() < 0.5) ? a[i++] : b[j++]);
                    if (run(seats, bags, order) !== base) bad = `interleaving changed the oven (${JSON.stringify(order)})`;
                }
            }
        }
        if (bad) {
            failed = true;
            console.error(`FAIL forge order: ${bad}`);
        } else console.log('ok   forge: 2v2 oven identical in every arrival order, each seat stays in its own slots');
    }

    // ---- bundled campaigns (assets/campaign/<id>/): every level parses, meta names them in order
    {
        const camp = await server.ssrLoadModule('/src/game/campaign.ts');
        const scen = await server.ssrLoadModule('/src/game/scenario/normalize.ts');
        const { BASE_TYPES: T } = await server.ssrLoadModule('/src/game/units.ts');
        let ck = true;
        const list = camp.builtInCampaigns();
        for (const c of list) {
            const text = (path) => new TextDecoder().decode(c.files.find((f) => f.path === path)?.bytes);
            const ids = c.files.filter((f) => f.path.startsWith('scenarios/')).map((f) => f.path.slice('scenarios/'.length, -'.jsonc'.length));
            for (const id of ids) {
                const r = scen.parseScenario(text(`scenarios/${id}.jsonc`), T, `${c.id}/scenarios/${id}.jsonc`);
                if (!r.def || scen.hasErrors(r.issues) || r.def.id !== id) {
                    ck = false;
                    console.error(`FAIL campaign ${c.id}/${id}: ${JSON.stringify(r.issues)}${r.def && r.def.id !== id ? ` (id "${r.def.id}" ≠ file name)` : ''}`);
                }
            }
            const meta = scen.parseMeta(text('meta.jsonc') ?? '', new Set(ids), T);
            if (!meta.def || scen.hasErrors(meta.issues) || meta.def.id !== c.id) {
                ck = false;
                console.error(`FAIL campaign ${c.id}/meta.jsonc: ${JSON.stringify(meta.issues)}${meta.def && meta.def.id !== c.id ? ` (id "${meta.def.id}" ≠ folder name)` : ''}`);
            }
        }
        // none bundled is fine for now (the shipped levels were taken out until campaigns get their own chapter)
        if (!ck) failed = true;
        else if (list.length === 0) console.log('ok   campaigns: none bundled');
        else console.log(`ok   campaigns: ${list.map((c) => `${c.id} (${camp.campaignSummary(c).scenarios.length} levels)`).join(', ')}`);
    }
    // the AI's counter table, worked out from the unit data: printed so the rules can be judged
    {
        const counters = await server.ssrLoadModule('/src/game/aiCounters.ts');
        const table = counters.counterTable(units.BASE_TYPES);
        console.log(`ok   ai counters: ${table.size} unit(s), by rules (units listed → the units good against them)`);
        for (const [id, list] of table) console.log(`       ${id.padEnd(17)} ${list.length > 0 ? list.join(', ') : '–'}`);
    }
} catch (e) {
    failed = true;
    console.error(`FAIL ${e instanceof Error ? e.message : e}`);
}
await server.close();
process.exit(failed ? 1 : 0);
