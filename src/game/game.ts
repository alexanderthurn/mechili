import { scriptLesson } from './tutorialScripts';
import { fitShadowToView } from '../engine/shadowFit';
import { luminance, SKY_LIGHT_SIZE, SkyLight } from '../engine/skyLight';
import { komturTalents } from './hordeRoster';
import { markTutorialLessonDone } from './tutorialProgress';
import type { Application } from 'pixi.js';
import {
    ACESFilmicToneMapping,
    Color,
    DirectionalLight,
    Fog,
    HemisphereLight,
    MeshBasicMaterial,
    MeshLambertMaterial,
    MeshNormalMaterial,
    PCFShadowMap,
    PMREMGenerator,
    Scene,
    SRGBColorSpace,
    Vector3,
    WebGLRenderer,
    type Mesh,
    type Group,
    type Object3D,
    type ShadowMapType,
    type Material,
    type Texture,
    type InstancedMesh,
} from 'three';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
import { setAerialHazeBoard, setDeployShade, setHeightFogStrength } from '../engine/heightFog'; // patches three's fog chunks on import
import { clearLook, setLookFrame } from '../engine/lookFx'; // patches three's light and tone chunks on import
import { uiFxLevel } from '../ui/uiFx';
import { EffectToggles } from './effectToggles';
import { t, techName, term, unitName } from '../i18n';
import { THEME } from '../theme';
import { CameraRig, type RigState } from '../engine/cameraRig';
import { FramePacer } from '../engine/framePacer';
import { updateMatricesCalm } from '../engine/calmMatrices';
import { skipEmptyDraws } from '../engine/emptyDraws';
import { trackGpuMemory } from '../engine/gpuMemory';
import { releaseWorldTextures } from './worldTextures';
import { tellPlugins } from './pluginEvents';
import { CAMERA_SMOOTHING_TUNING, CameraControls } from '../engine/cameraControls';
import { BattleCamera, CampCameras, CornerCameras } from './battleCamera';
import { newSense, type FilmSense } from './autoCut';
import { CameraPathRecorder, type CameraPathPlayer } from './cameraPath';
import { focusablesIn, GamepadCursor } from '../engine/gamepadCursor';
import { openPadKeyboard } from '../engine/padKeyboard';
import { GamepadHints } from '../ui/gamepadHints';
import { disposeScene } from '../engine/disposeScene';
import { ActionDispatcher, buildingUpgradeFor, nextTacticId, spawnGarrisonPost, type ActionContext, garrisonFovYaw, postSize, postedLoad, prepareHazardPours, resetOilFieldToBaseline, levelCost, quantizeWorld, quantizeYaw, xpThresholdFor, type Action, type LoggedAction, type RuneWorksState, type TacticIdSource } from './actions';
import { allyPublic, isPromise, openEnvelope, openShare, openSide, randomHex, roundKey, sealMessage, SealSecrets, sealSide, SealStore, shareSecret, sideDigest, sideMoves, type BuildMessage, type SealedEntry, type SealedEnvelope, type SidePromise } from './sealedDeploy';
import { byTime } from './replayOrder';
import { isBuildMessage, remoteActionFault } from './actionCheck';
import {
    emptyForgeSlots,
    forgeSeatCanInsert,
    forgeTeamCapacity,
    resolveForge,
    unionForgeSpellPools,
    type ForgeSlot,
} from './forgeRecipes';
import { AiOpponent, type Opponent } from './ai';
import { AI_WALL_ID, orderedWallPlan, planGateSlots } from './aiWalls';
import type { AiThinkHost, Board } from './aiThink';
import { AiThinkMatch } from './aiThinkMatch';
import { boardOf, boardToJson } from './battleRun';
import type { SimConfig } from './simConfig';
import { DEFAULT_AI_DIFFICULTY, DEFAULT_AI_PERSONALITY, resolvePersonality, type AiDifficulty, type AiStyle } from './aiProfile';
import { recordBattle, type BattleRecord } from './aiThreat';
import { applyFlags, changedFlags, orNone, packCells, snapshotFlags, type BattleCarry } from './battleCarry';
import type { BoostSettings, PackSizeSettings } from './settings';
import { TutorialAi } from './tutorialAi';
import {
    isTutorial,
    nextTutorialId,
    tutorialId,
    tutorial1HeightAt,
    tutorial5HeightAt,
    TUTORIAL_1_ID,
    TUTORIAL_5_ID,
} from './tutorial';
import { TutorialRuntime, type TutorialHost } from './tutorialRuntime';
import {
    clearSinglePlayer,
    clearStarResumeMarker,
    BASE_CONTENT_HASH,
    GAME_VERSION,
    formatGameVersion,
    isSameBuild,
    formatBuild,
    ourBuild,
    currentContentHash,
    isRevealable,
    NetworkOpponent,
    registerSpectateEndpoint,
    seatVisionPolicy,
    spectatorVisionPolicy,
    SpectatorHub,
    STAR_RECONNECT_GRACE_MS,
    type GuestSession,
    type NetMessage,
    type RoomRosterEntry,
    type RosterEntry,
    type SpectateRegistration,
    type SpectatorLink,
    type SpectatorTransport,
    type SpectatorVision,
    type StarRole,
    type VisionPolicy,
} from './net';
import {
    TELEMETRY_SCHEMA,
    accumulateBattleDamage,
    submitMatchTelemetry,
    summarizeDamage,
    summarizePacks,
    summarizeTechs,
    summarizeUnits,
    telemetryChannel,
    telemetryIncludeReplay,
    type MatchMode,
    type MatchResult,
} from './telemetry';
import { matchResultId, reportMatchResult, fetchPlayerPublic, getCachedProfile } from './account';
import { DEFAULT_MMR, mmrDelta } from './mmr';
import {
    SPECIALITY_TACTIC_ROUND,
    unlockCostFor,
    NO_COMMANDER_CARD_ID,
    type RoundCard,
    type SpecialityId,
    type StartCard,
} from './cards';
import { iconCursorCss } from '../ui/iconAtlas';
import { clearAllHoverTips } from '../ui/hoverTips';
import { roundCardAlgorithmById } from './roundCardAlgorithms';
import { skipReward } from './roundGifts';
import { assignTeamColors, colorForBattleTeam } from './colors';
import { CHAT_COOLDOWN_MS, CHAT_TEXT_LIMIT, type ChatItem } from './emotes';
import { HazardField, HAZARD_POUR_DELAY_SEC, livingShieldDisks, OIL_SPILL_DURATION_ROUNDS, OIL_SPILL_RADIUS, resolveFireProfile } from './fire';
import { OilDripFx } from './oilDripFx';
import { BlobShadows, type BlobShadowSource } from './blobShadows';
import { AcidFx } from './acidFx';
import { FireFx, fireGroundPatchesFine, fireUsesTongues } from './fireFx';
import { clearWardDomes, createWardDomeMesh, updateWardDomes, wardDomeSpawnFromEvents } from './wardDomeFx';
import { ForgeFx, forgeGlowMode } from './forgeFx';
import { GarrisonFx } from './garrisonFx';
import { StrongholdFlags } from './strongholdFlags';
import { StrongholdCommanders } from './strongholdCommander';
import { HordeMarkers, type HordeMarkerSpot } from './hordeMarkers';
import { compileFor, takePrewarmedRenderer } from './gpuWarmup';
import { audio, playMatchMusic, setUnitTypes as setAudioUnitTypes } from './audio';
import { saveScreenshot, videoRecorder } from './videoRecorder';
import { saveReloadCamera, takeCameraHandOff, takeReloadCamera } from './reloadCamera';
import { runBenchmark, type BenchmarkKnockout, type BenchmarkOptions } from './perfBenchmark';
import { CloudFx, type CloudCue } from './cloudFx';
import { ConversionFx } from './conversionFx';
import { IceBlocks } from './iceBlocks';
import { IceTrailFx } from './iceTrailFx';
import { DragonFx } from './dragonFx';
import { endBuildingBreakup, setBreakupDust, warmBuildingBreakup, wrecksToWarm } from './buildingBreakup';
import { endBuildingDamage } from './buildingDamage';
import { buildingColorsOf, rubbleSourceAt, setRubbleSource, type RubbleSource } from './buildingColors';
import { BuildingHazardFx } from './buildingHazardFx';
import { updateFrostSun } from './frostSun';
import { HammerFx, HAMMER_SWING_SEC } from './hammerFx';
import { MeteorFx, GREAT_METEOR_FALL_SEC } from './meteorFx';
import { StrongholdCollapseFx } from './strongholdCollapseFx';
import { TowerDebuffFx } from './towerDebuffFx';
import { itemSlotLimit } from './items';
import { fusedRuneId, nextLevelId, parseElementalId, RUNE_MAX_LEVEL } from './runeMix';
import { BASE_ANCHORS, BattleMap, CELL, fireLiveUniform, type GroundBenchFeature, groundHeightAt, mulberry32, registerOuterHeight, simGroundSupportAt, worldHeightAt } from './map';
import { bakeSlopeNoise } from './slopeNoiseTexture';
import { OilVisuals } from './oilVisuals';
import { inputMode, noteGamepadActivity, onInputModeChange, touchFirstDevice } from './inputCapabilities';
import {
    onPrefsChange,
    prefs,
    updatePrefs,
    debugEnabled,
    offerAllCommanders,
    effectiveDpr,
    sceneryCameraFar,
    sceneryHeightFog,
    sceneryWeatherFx,
    shadowMapSize,
    shadowSoftRadius,
    shadowUpdateStride,
    shadowUsesBlobs,
    shadowUsesMap,
    type FireVfxQuality,
    type GroundEffectsQuality,
    type SceneryQuality,
    type ShadowQuality,
    hardwareProbe,
    hordeFullTest,
} from './prefs';
import { PostFx } from './postFx';
import { Particles, ProjectileRenderer, StuckBoltRenderer, StoneChipRenderer, setParticleSnowCover } from './effects';
import {
    buildHpDrawSources,
    hpDrawShakeIntensity,
    scheduleHpDrawParticles,
    type HpDrawPlan,
} from './hpDraw';
import { HpDrawFx } from './hpDrawFx';
import {
    clearDeathClip,
    clearDeathFall,
    clearDeathTip,
    alignSettledCorpse,
    settleCorpseFlat,
    settleCorpsePose,
    tickDeathClip,
    tickDeathFall,
    tickDeathTip,
    type DeathClipState,
    type DeathFallState,
    type DeathTipState,
} from './deathFall';
import {
    clearBuildingCollapse,
    tickBuildingCollapse,
    type BuildingCollapseState,
} from './buildingCollapse';
import { freezeAllCrowWingRates, crowWingDeathSplay, setCrowWingDeathSplay } from './crowWingFlap';
import { GROUND_UNIT_Y, UNIT_FEET_Y } from './groundQuality';
import { reachToward } from './terrainCombat';
import { BattleOverlays, type BattleOverlaysHost } from './battleOverlays';
import { HudViews, type EnemyIntelSnapshot, type HudViewsHost } from './hudViews';
import { SelectionInfoBuilder, type BuildingIntelSeat, type BuildingIntelSnapshot, type SelectionInfoHost } from './selectionInfo';
import { getUnitAttackNodeLocal, getUnitVisualHeight, hoofprintsOf, instancedSkinOf, usesWingFlapModel } from './unitModels';
import { holdInstancedSkinBeam, instancedSkinAttackWorld, instancedSkinBoneAt, instancedSkinFoot, playInstancedSkinLoop, updateInstancedSkins } from './instancedSkin';
import { BirdFlocks } from './birdFlocks';
import { setWallBatches, WallBatches } from './wallBatch';
import { WallJoins } from './wallJoins';
import { GateDoors } from './gateDoors';
import { clearScreenShake, installScreenShake, screenShake, updateScreenShake } from './screenShake';
import { Scenery } from './scenery';
import { draftTerrain, packagedTerrain, terrainFileText } from './scenario/scenarioTerrain';
import { EditorSession, type EditorLinks } from './scenario/editorSession';
import { TERRAIN_HEAL_PER_ROUND } from './terrainGrid';
import { HealFx } from './healFx';
import {
    boardSamplerFromMesh,
    landscapeBoardSampler,
    landscapeFits,
    loadedLandscape,
    outerSamplerFromMesh,
    type LandscapeData,
} from './landscape';
import { atmosphereFrozen, fixedScene, sceneFrozen, sceneIndexForRound, type Weather } from './weather';
import { seasonsModeOption } from './seasons';
import { MOAT_COST } from './moat';
import type { WaterMap } from './water';
import {
    screenToTerrain,
    PlacementController,
} from './placement';
import { RallyVisuals, type RallyDraft } from './rallyVisuals';
import { SpellVisuals, type SpellChargeMarker, type SpellDraft } from './spellVisuals';
import {
    DEFAULT_SETTINGS,
    describeGameSettings,
    Economy,
    hordeIncome,
    climbAttackerTeam,
    yearBoardExtraAllowed,
    boardExtrasFor,
    wallsModeOption,
    postPrice,
    postedUnitsRules,
    yearWinner,
    isSiege,
    roundsVictory,
    yearOver,
    yearTotal,
    type YearRoundWinner,
    hordeEnabled,
    isHordeRoundActive,
    normalizeGameSettings,
    secondsForRound,
    shouldOfferRoundCards,
    type DeploySettings,
    type LevelingSettings,
    type GameSettings,
} from './settings';
import { detCos, detSin } from './detMath';
import { hordeWavePlan } from './hordeRoster';
import { HORDE_RING_NEAR, HORDE_RING_SPAN, findHordeSpotNear, hordeCampSpots, type HordeWave } from './hordeCamps';
import {
    BattleSim,
    BATTLE_START_FREEZE,
    ladderReach,
    type Actor,
    type SimEvent,
    SOFT_CROWD_LIMIT,
} from './sim';
import {
    DRAGON_APPROACH_SEC,
    DRAGON_POUR_DURATION_SEC,
    OIL_SPILL_ID,
    FIRE_SPILL_ID,
    ACID_ID,
    STORM_ID,
    POISON_CLOUD_ID,
    RALLY_ROUTE_ID,
    RALLY_ROUTE_RADIUS,
    MOVE_UNIT_ID,
    TUTOR_ID,
    SELL_UNIT_ID,
    clampTacticEnd,
    clampTacticPoint,
    pointInSafeZone,
    rallyStartTakes,
    safeZoneDisks,
    usesSpellPlacement,
    type OilStamp,
    type RallyRoute,
    type SpellStamp,
} from './tactics';
import { TechTree, effectiveFlying, levelScaleMult } from './tech';
import { activeLoadout, openLoadout, randomLoadout, scenarioLoadout } from './loadouts';
import { ownedCleaveTechs, ownedProduceTechs, selectedTechIds, techsForUnit, type Loadout } from './techCatalog';
import { forEachPickSphere, rayMeshT, raySphereT } from './pick';
import {
    hasAbility,
    mountSeatAt,
    wallPostWorld,
    strongholdArcherSlotWorld,
    formationHeadcount,
    isPlayerBuyable,
    SECRET_UNITS_CHEAT,
    isMarkable,
    isTargetMarked,
    techDescription,
    techIcon,
    type BattleTeam,
    type Team,
    type Unit,
    type UnitType,
    breathElement,
    breathOf,
} from './units';
import { DebugOverlay, DebugDumpButton, SendReportButton, CpuSampler } from '../ui/debug';
import { DebugLog } from './debugLog';
import {
    canonicalClassicSeats,
    localizeRoster,
    primarySeatOf,
    seatIdsOf,
    seatLane,
    sideCount,
    sideIdsOf,
    type CanonicalSeatDef,
    type SeatDef,
    type SeatId,
    type SideId,
} from './seats';
import { getAvatarDataUrl } from './avatar';
import { HpBars } from '../ui/hpBars';
import { SaleTags, type SaleTag } from '../ui/saleTags';
import { editorShopTypes, Hud, isCompactChrome, type GameOverDetails, type GroupSelectionInfo, type Phase, type SealSign, type SelectionInfo } from '../ui/hud';
import { groupSteps, type GroupActionId, type GroupStep } from './groupActions';
import type { YearProgress } from '../ui/yearTally';
import { renderAllUnitIcons } from '../ui/savedUnitIcons';
import { reportDiagnostic, setDiagnosticsMatch } from './diagnostics';
import { stuckBoltAttachOf, stuckBoltBoneAt, updateAnimatedUnits } from './unitAnimated';
import { setUnitInstanceRenderer, UnitInstanceRenderer } from './unitInstances';
import type { TypeRegistry } from './content/typeRegistry';
import { activeLevel, activeLevelRef, isLevelActive, levelFiles, loadLevel, type LevelRef } from './level';
import { captureScene, captureScenario } from './scenario/capture';
import { scenarioPackageFiles } from './scenario/package';
import type { OverlayFile } from './assets';
import { resolveMatchRules, stripOpen, type MatchRules } from './matchRules';
import { hasErrors, normalizeScenario } from './scenario/normalize';
import type { ScenarioDef, ScenePlacement, SceneUpgrades } from './scenario/scenarioDef';
import { applyScenario, type AppliedScene, type ScenarioHost } from './scenario/applyScenario';
import { testedSide, type TestBattleSummary } from '../ui/scenarioEditor';
import { getUnitInstanceRenderer } from './unitInstances';
import { simGeometryFingerprint, simGeometrySnapshot } from './simGeometry';
import { nextEscortStep } from './escort';
import { AIM_MODES, boughtPackSize, packSizeOf, packSizeType, spawnLevel } from './units';

/** scratch for hoofprint foot positions */
const _domeAt = new Vector3();
const _hoof = new Vector3();

/** base runes in the shop: hidden for now, the Stronghold's rune works makes them (the buying itself is all still there) */
const SHOP_SELLS_RUNES: boolean = false;
/** the old forge, fusing runes put into it: hidden for now, "Forge" is the rune works (its code and actions are all still there) */
const FUSING_FORGE: boolean = false;
/** Siege: the attacker's extra buys per round, on top of the room's buy limit */
const SIEGE_ATTACKER_EXTRA_BUYS = 1;
/** Siege: the share of the defender's prebuilt walls' worth the attacker gets as start money */
const SIEGE_ATTACKER_MONEY_SHARE = 1 / 3;

/** the match-start warm-up's steps, as the intro cover's loading bar names them */
export type MatchLoadStep = 'ground' | 'shaders' | 'textures' | 'waiting' | 'done';
/** while a multiplayer start waits: who is in, who isn't yet */
export type MatchLoadWait = { ready: number; total: number; waiting: string[]; readyNames: string[] };

/** a fresh multiplayer start waits this long for the slowest player, then starts anyway */
const START_BARRIER_HOST_TIMEOUT_MS = 30_000;
/** star host: a seat still disagreeing after this many resyncs in a row is left as it is —
 *  the match goes on (the players are told results may differ) */
const MAX_FAILED_RESYNCS = 3;
/** a guest stops waiting on its own after this (the host's go never came) */
const START_BARRIER_GUEST_TIMEOUT_MS = 45_000;
/** a guest repeats its "loaded" this often until the host has it (it may have been early) */
const START_BARRIER_RESEND_MS = 2_000;

/** menu→match camera fly-in (fresh starts only) */
const MATCH_INTRO_SEC = 1.0;
/** card overlays begin fading in during the tail of the fly-in (t = 0..1) */
const MATCH_INTRO_CARDS_START = 0.55;
const MATCH_INTRO_CARDS_END = 0.88;
/** match→menu fly-out — mirror of the intro camera */
const MATCH_OUTRO_SEC = 0.8;
const MATCH_INTRO_ZOOM = 200;
const MATCH_INTRO_PITCH = (48 * Math.PI) / 180;
const PLAY_START_ZOOM = 110;
/** post-battle HP damage VFX — hard cap even with huge survivor counts */
const HP_DRAW_MAX_SECONDS = 8;
/** Let the last death tip / air crash finish before souls launch. */
const HP_DRAW_BATTLE_SETTLE = 0.52;
/**
 * Beat after a lifeline collapse ended the round. Shorter than it used to be:
 * the front does its work DURING the battle now, so by the time the round ends
 * the last pack has already gone down — this only covers the dust settling.
 */
const HP_DRAW_COLLAPSE_SETTLE = 1.2;

/** SP cheat (Shift+U): tactic ids topped up for free testing (see cheatGrantAllTactics) */
const CHEAT_TACTIC_GRANTS = [
    RALLY_ROUTE_ID,
    OIL_SPILL_ID,
    MOVE_UNIT_ID,
    TUTOR_ID,
    SELL_UNIT_ID,
    'spawnDwarves',
    'bigMeteor',
    'spawnCrows',
    'hammerOfGods',
    'storm',
    'meteorShower',
    'poisonCloud',
    'acidSpill',
    'fireSpill',
    'frostSpill',
    'dragonAttack',
    // 'earthRise' — off with live terrain deformation (sim.ts LIVE_TERRAIN_DEFORMATION)
] as const;
/** max charges of each {@link CHEAT_TACTIC_GRANTS} id after a Shift+U press */
const CHEAT_TACTIC_COPIES = 1;
/** Shift+U: max free L9 elemental runes of each mix in the left bag strip */
const CHEAT_BASE_RUNE_COPIES = 1;
/** Shift+U: max free advanced runes of each id in the left bag strip */
const CHEAT_ADVANCED_RUNE_COPIES = 1;

/** derives an independent, label-specific seed for a named rng stream */
function seedFrom(seed: number, label: string): number {
    let h = seed >>> 0;
    for (let i = 0; i < label.length; i++) {
        h = Math.imul(h ^ label.charCodeAt(i), 0x9e3779b1);
    }
    return h >>> 0;
}

/**
 * The battlefield scene: a real three.js world (ground, lights, shadows,
 * unit meshes) rendered below the transparent Pixi UI overlay.
 */
/** how long a test battle shows its board before it locks in */
const TEST_BATTLE_LOOK_MS = 700;

/** seconds of the editor's side-switch camera swing */
const CAMERA_SWING_S = 0.7;

/** ms of each frame spent uploading textures during the match-start warm-up */
const TEXTURE_UPLOAD_BUDGET_MS = 6;

/** seconds for the deployment focus shade outside the board to fade in / out */
const DEPLOY_SHADE_FADE_S = 0.4;

/**
 * A pack set down in deployment (placed, moved, bought): a dust puff around its
 * footprint and a short squash-and-stretch. Tweak live:
 * - squash: 0..1 how much it flattens on touchdown (and widens by half that)
 * - seconds: how long the bounce runs; damping: how fast it settles; bounce: its speed (rad/s)
 * - dustSpacing: wu between puffs along the footprint edge; dustPerPuff: particles each
 * - dustSpeed / dustUp / dustLife: how far out, how high and how long the dust goes
 * - riseSeconds / riseFrom / riseOvershoot: a new building growing up out of the ground:
 *   how long, from what share of its height, how far past full height it eases (0 = none)
 */
/**
 * The battle's first melee clash between two units: a ring of dust thrown out
 * low along the ground and a short camera shake. Once per battle. Tweak live:
 * - dustPuffs / dustRadius / dustSpeed / dustUp / dustLife: the dust ring
 * - shake: peak camera offset (wu); shakeSeconds; shakeFrequency (rad/s)
 */
const CLASH = {
    dustPuffs: 22,
    dustRadius: 2.2,
    dustSpeed: 6,
    dustUp: 1.4,
    dustLife: 0.7,
    shake: 0.35,
    shakeSeconds: 0.4,
    shakeFrequency: 42,
} as const;

const LANDING = {
    squash: 0.16,
    seconds: 0.55,
    damping: 7,
    bounce: 22,
    dustSpacing: 1.1,
    dustPerPuff: 2,
    dustSpeed: 2.4,
    dustUp: 1.3,
    dustLife: 0.45,
    /** a newly bought building grows up out of the ground instead (easing out past full height) */
    riseSeconds: 0.5,
    riseFrom: 0.12,
    riseOvershoot: 1.8,
    /** its dust goes higher and lasts longer (× dustUp / dustLife) */
    riseDust: 1.8,
} as const;
/** ?hordeFull buys as if this far in: past where every preset has every cap and level (Low: round 51) */
const HORDE_FULL_TEST_ROUND = 60;

/**
 * Watch mode: replaces the entire match with someone else's (or your own)
 * finished one, played back at a natural pace — distinct from `resume`, which
 * continues a still-live match. Mutually exclusive with `net`/`star`/`resume`.
 */
export interface GameReplayOptions {
    actions: LoggedAction[];
    /** instantly fast-forwards (dispatch + headless battles) through everything
     *  before that round before paced playback takes over — used for both
     *  "jump to round N" and "skip to end" (an unreachably high target) */
    jumpToRound?: number;
    /** re-submits the recomputed result through the normal telemetry pipeline
     *  at match end (see finishMatch) — a fast, no-watching way to check a
     *  stored replay still reproduces its recorded outcome */
    verify?: boolean;
    /** the ORIGINAL match's mode (net/star are always null while watching, so
     *  reportMatchTelemetry can't otherwise tell a replayed 2v2 from solo —
     *  needed so a verify submission's fingerprint can match the original's) */
    mode?: MatchMode;
    /** the originally-recorded outcome, shown alongside the recomputed one on
     *  the game-over screen in verify mode */
    expected?: { result: MatchResult; rounds: number; playerHp: number; enemyHp: number };
    /** whose eyes: the seat played back as "you" (its shop, its money); unset = side a/b's first */
    seat?: number;
    /** "Try this round": `jumpToRound`'s round is played live by `seat` (see practiceRound) */
    practice?: boolean;
    /** what its battles left behind (battleCarry.ts): a jump skips the battles it has */
    battles?: BattleCarry[];
}

/**
 * Spectate mode: a read-only live view of someone else's running match, joined
 * via `joinAsSpectator` (see net.ts). Mutually exclusive with
 * `net`/`star`/`resume`/`replay`. `initial` is the same shape `resume`
 * consumes — catch-up reuses `hydrate()` verbatim, no perspective swap (there
 * is no "my side" to swap to). Ongoing play streams in over `session` exactly
 * like any other seat's build traffic (see `onSpectateMessage`/
 * `starRemoteQueue`); no build UI ever shows because `this.watching` is true,
 * the same guard replay playback already relies on throughout this class.
 */
export interface GameSpectateOptions {
    session: SpectatorLink;
    /** the watching user's own name — distinct from `playerNames`, which for
     *  spectate mode holds the two PLAYERS' names (for the roster display, not
     *  "who is chatting") */
    watcherName: string;
    initial: {
        actions: LoggedAction[];
        battleElapsed: number | null;
        phaseRemaining: number;
        speedMultiplier: number;
    };
}

/** the dragon's body by its breath: none for plain heat, warm red for fire, ice-blue, acid green */
const BREATH_BODY_TINT: Record<'heat' | 'fire' | 'frost' | 'acid' | 'hex', readonly [number, number, number] | null> = {
    heat: null,
    hex: [3.0, 3.1, 3.3], // pale, nearly white, a breath of blue
    fire: [1.3, 0.72, 0.55],
    frost: [0.72, 1.0, 1.45],
    acid: [0.75, 1.3, 0.55],
};

/** runeIdleFx: what a weapon carrying an element shows per second while it waits — ice crystals /
 * acid fumes, little flames, crackling bolts */
const RUNE_IDLE_PER_S = 6;
const RUNE_IDLE_FIRE_PER_S = 9;
const RUNE_IDLE_HEX_PER_S = 3;

/** LB pressed again within this: on to the next view (else back to the view from behind) */
const PAD_VIEW_AGAIN_MS = 1500;

/** the controller's camera views in a battle (heading from your own side, round the field, then from above) */
const PAD_VIEWS: readonly { key: string; label: string; heading: number; pitchDeg: number; zoom: number | 'max'; centre?: boolean }[] = [
    { key: 'gpViewBehind', label: 'From behind', heading: 0, pitchDeg: 38, zoom: 110 },
    { key: 'gpViewLeft', label: 'From the left', heading: -Math.PI / 2, pitchDeg: 28, zoom: 120 },
    { key: 'gpViewEnemy', label: 'From the enemy', heading: Math.PI, pitchDeg: 38, zoom: 110 },
    { key: 'gpViewRight', label: 'From the right', heading: Math.PI / 2, pitchDeg: 28, zoom: 120 },
    { key: 'gpViewTop', label: 'From above', heading: 0, pitchDeg: 85, zoom: 'max', centre: true },
];

/** real time a frame may spend stepping the battle (see BattleSim.update): a slow machine lags, it doesn't freeze */
const BATTLE_STEP_BUDGET_MS = 50;

/** how dark the sun's shadows are (three's own scale: 1 takes away exactly the sun's light) */
const SHADOW_INTENSITY = 1.85;
/** ambient light on flat ground, the same in every weather */
const AMBIENT = 0.83;
/** the share of it the sun may take over, and at most how much of its own light it gains */
const SUN_SHARE = 0.45;
const SUN_LIFT = 0.5;

/** a view turned round the board's middle by `by` (rad) */
function turnedView(v: RigState, by: number): RigState {
    const sin = Math.sin(by), cos = Math.cos(by);
    return { ...v, x: v.x * cos + v.z * sin, z: v.z * cos - v.x * sin, heading: v.heading + by };
}

/** a replay's camera keys: the automatic camera live, the followed corner camera, and the views the viewer kept on keys */
export interface ReplayCameras {
    auto: boolean;
    /** 0…3 (keys 6–9): the corner camera shown; null: none */
    corner: number | null;
    /** seen from the watched side, so they fit every replay ({@link turnedView}) */
    kept: Map<number, RigState>;
}

export class Game {
    private readonly map: BattleMap;
    private readonly economy: Economy;
    private readonly techTree: TechTree;
    private readonly scene = (() => {
        const scene = new Scene();
        // its world matrices are redone by renderFrame, only where something moved (calmMatrices.ts)
        scene.matrixWorldAutoUpdate = false;
        return scene;
    })();
    private readonly renderer: WebGLRenderer;
    private readonly postFx: PostFx;
    private readonly rig = new CameraRig();
    private readonly controls: CameraControls;
    private readonly gamepad: GamepadCursor;
    /** the controller's prompt line (shown only while the controller is in use) */
    private readonly padHints: GamepadHints;
    /**
     * The unit, building, talent, rune and commander definitions this match
     * plays with (plan §17.8): the active level's, which the constructor checks
     * is the one `settings.level` names. Every lookup inside the match goes
     * through this.
     */
    readonly types: TypeRegistry = activeLevel().types;
    private readonly placement: PlacementController;
    private readonly hud: Hud;
    /** the lesson driver (overlays, forced pads, round staging); null outside a tutorial */
    private readonly tutorial: TutorialRuntime | null;
    private readonly debug: DebugOverlay;
    private readonly cpuSampler = new CpuSampler();
    private readonly hpBars = new HpBars();
    private saleTags: SaleTags | null = null;
    private readonly hpDrawFx: HpDrawFx;
    private readonly projectileRenderer: ProjectileRenderer;
    private readonly stuckBolts: StuckBoltRenderer;
    private readonly stoneChips: StoneChipRenderer;
    private readonly particles: Particles;
    /** ice blocks round frozen units (render-only) */
    private readonly iceBlocks: IceBlocks;
    /** ice crystals breaking off a frost stone in flight */
    private readonly iceTrailFx: IceTrailFx;
    /** a dragon's acid breath: its spray of drops */
    private readonly acidSprayFx: IceTrailFx;
    /** a heal pulse's ground shimmer and the allies' green flicker (healFx.ts) */
    private readonly healFx: HealFx;
    /** birds startled out of the forest by a battle's first noise */
    private readonly birds: BirdFlocks;
    /** straight runs of walls drop the towers where they meet */
    private wallJoins!: WallJoins;
    private wallBatches!: WallBatches;
    /** seat → its AI strength, shown after its name (ownerName) — seats AI from the match's start */
    private readonly aiStrengthLabels = new Map<SeatId, string>();
    /** gate leaves swinging open for their own side's units (render-only) */
    private readonly gateDoors = new GateDoors();
    private birdsStartled = false;
    private readonly fireFx: FireFx;
    private readonly acidFx: AcidFx;
    private readonly forgeFx = new ForgeFx();
    private readonly garrisonFx = new GarrisonFx();
    private readonly strongholdFlags = new StrongholdFlags((...at) => this.fireFx.wallFlame(...at));
    private readonly strongholdCommanders: StrongholdCommanders;
    private readonly hordeMarkers: HordeMarkers;
    private readonly towerDebuffFx: TowerDebuffFx;
    private readonly collapseFx: StrongholdCollapseFx;
    private readonly hammerFx: HammerFx;
    private readonly meteorFx: MeteorFx;
    private readonly cloudFx: CloudFx;
    private readonly dragonFx: DragonFx;
    /** acid, fire and frost on buildings, where they were hit */
    private readonly buildingHazardFx: BuildingHazardFx;
    private readonly conversionFx: ConversionFx;
    private readonly oilDripFx: OilDripFx;
    private readonly oilVisuals: OilVisuals;
    private readonly oilField: HazardField;
    private readonly oilBaseline: HazardField;
    private readonly oilStamps: OilStamp[] = [];
    private readonly oilStampIds: TacticIdSource = { bySeat: [] };
    /** battle-spell stamps — NEVER cleared per round: old ones drive cooldowns */
    private readonly spellStamps: SpellStamp[] = [];
    private readonly spellStampIds: TacticIdSource = { bySeat: [] };
    private appliedFireVfx: FireVfxQuality = prefs().fireVfx;
    private readonly unitInstances: UnitInstanceRenderer;
    private scenery: Scenery;
    /**
     * The static map this match plays ({@link GameSettings.landscape}), or null
     * for the procedural terrain. Its board relief is the sim's ground.
     */
    private landscape: LandscapeData | null = null;
    private weather: Weather | null;
    /** last season the cinema hint flashed for — drives auto-flash on season change */
    private lastHintSeason: string | null = null;
    private groundMesh: Mesh;
    private readonly sun: DirectionalLight;
    private readonly hemi: HemisphereLight;
    /** currently APPLIED scenery / ground-effects prefs (may differ until rebuild) */
    private appliedScenery: SceneryQuality = prefs().scenery;
    private appliedGroundEffects: GroundEffectsQuality = prefs().groundEffects;
    private appliedShadows: ShadowQuality = prefs().shadows;
    /** dev hotkeys Shift+1…9 — per-layer weather / fog toggles */
    private readonly effectToggles = new EffectToggles();
    /** scenery-tier height-mist scale (see applyHeightMistStrength) */
    private heightMistBase = sceneryHeightFog();
    private readonly blobShadows: BlobShadows;
    private shadowMapFrame = 0;
    /** ground changed since the decorations were last moved onto it (see syncTerrainMeshes) */
    private pendingReseat: { minX: number; maxX: number; minZ: number; maxZ: number } | null = null;
    private lastReseatAt = 0;
    /** debug: scene.overrideMaterial — off | clay | wireframe | normals */
    private materialDebug: 'off' | 'clay' | 'wire' | 'normals' = 'off';
    private readonly clayOverride = new MeshLambertMaterial({ color: 0xc8c2b4 });
    private readonly wireOverride = new MeshBasicMaterial({ color: 0x1a1a1a, wireframe: true });
    private readonly normalsOverride = new MeshNormalMaterial();
    private readonly rallyVisuals: RallyVisuals;
    private readonly spellVisuals: SpellVisuals;
    /** hammer charge rings for the current battle (visual countdown) */
    private spellChargeMarkers: SpellChargeMarker[] = [];
    private gridOverlay;
    private time = 0;
    /** battle-phase selection: one individual mech (own or enemy) */
    private selectedActor: Actor | null = null;
    /** post-battle HP draw VFX (visual only; HP already applied in sim) */
    private pendingHpDrawPlan: HpDrawPlan | null = null;
    private pendingHpDrawPreHp: { player: number; enemy: number } | null = null;
    private hpDrawPlan: HpDrawPlan | null = null;
    private hpDrawElapsed = 0;
    private hpDrawDisplayPlayer = 0;
    private hpDrawDisplayEnemy = 0;
    private hpDrawAfterMatchOver = false;
    /** Seconds left before HP-draw souls launch (death settle beat). */
    private hpDrawSettleRemaining = 0;
    /** the dome meshes over engines carrying a Rolling Ward (syncCarriedDomes) */
    private readonly carriedDomes = new Map<object, import('three').Mesh>();
    /** rings, fire coverage, target arrows and debug lines for the selected unit (see BattleOverlays) */
    private readonly overlays: BattleOverlays;
    /** the unit details pane's contents (see SelectionInfoBuilder) */
    private readonly selectionInfo: SelectionInfoBuilder;
    /** the HUD's inventory, tactics, enemy intel and round-card views (see HudViews) */
    private readonly hudViews: HudViews;
    /** tech tile currently hovered/peeked in the detail panel (drives aura ring) */
    private hoveredTech: string | null = null;

    /** ascending — click: faster, right click: slower; clamps at each end */
    private static readonly SPEED_STEPS = [0, 0.25, 1, 2, 8];
    /** replay-only — much wider range since nothing live needs to stay near
     *  real-time; a separate array so the live-match button/range is
     *  untouched */
    static readonly REPLAY_SPEED_STEPS = [0, 0.125, 0.25, 1, 2, 8, 32];

    private phase: Phase = 'build';
    private round = 0;
    private phaseRemaining = 0;
    private speedIndex = Game.SPEED_STEPS.indexOf(1);
    // Real storage is per-SIDE (canonical index — see SideId's doc comment
    // in seats.ts), sized to however many sides this roster actually has
    // (today: always 2). `playerHp`/`enemyHp` below are a transparent 2-
    // bucket VIEW over it ("mine" vs "everyone else, combined") — every
    // existing consumer (HUD, telemetry, match-end, cheats, replay-verify)
    // keeps reading/writing them completely unchanged; only genuinely
    // N-side-aware code (stateHash) touches `hp` directly.
    private hp: number[] = [];
    /**
     * Per-side peak HP (commander grants). Survives damage and reconnect
     * hydrate — the HUD bar max must NOT collapse to current HP when a
     * new Hud is built mid-match (first setHp would otherwise lock max
     * to the damaged value).
     */
    private hpPeak: number[] = [];
    private matchOver = false;
    /**
     * The player ended this match themselves — the pause menu's "Quit to
     * menu", or "Give up" on a blocking notice. The result is still a
     * defeat, but offering "Retry last round" for a round nobody lost reads
     * as the game not having noticed you left, so the button is suppressed.
     */
    private endedByOwnChoice = false;
    /**
     * The Year: who took each finished round, in order. Decided from the
     * battles, so a resume, retry, reconnect or replay rebuilds it by replaying
     * the log.
     */
    private yearRounds: YearRoundWinner[] = [];
    /**
     * Campaign: decided in {@link finishOrContinueAfterBattle} from post-damage
     * HP (higher HP wins, even if both negative; a tie to the defender). Counted
     * after the HP-draw VFX. Cleared by cheat skip so Shift+I doesn't count it.
     */
    private pendingYearRound: YearRoundWinner | null = null;
    /** match-total combat damage by `${team}:${typeId}` — fed into telemetry */
    private readonly matchDamageByType = new Map<string, number>();
    private disposed = false;
    private sim: BattleSim | null = null;
    /** everything the player and the AI do goes through here — undo & replay source */
    private readonly dispatcher: ActionDispatcher;
    /** seeds all match randomness; part of the replay header */
    private readonly seed: number;
    /**
     * independent named rng streams — consumption of one can never desync
     * another, so peers can compute card offers regardless of code order
     */
    private readonly rngAi: () => number;
    /** per-side streams for the specialist pick (each fighter gets a different draw) */
    private readonly rngCards: Record<Team, () => number>;
    /** the other side's decision maker (built-in AI or the network peer) */
    private readonly opponent: Opponent;
    /** which sides locked in the current deployment — battle starts at both */
    private readonly deployReady: Record<Team, boolean> = { player: false, enemy: false };
    /** per-seat lock-in flags (aggregated into deployReady per side) */
    private readonly seatReady: boolean[] = [];
    /** per-seat one-time starter-card pick flags */
    private readonly starterPicked: boolean[];
    /** extra AI brains beyond the classic opponent (duo modes: ally + 2nd foe) */
    private readonly extraAis: { ai: AiOpponent; rng: () => number; team: Team; seat: SeatId }[] = [];
    /** how the towers did in the last battle — what the AIs read next round (a resumed match rebuilds it: battles replay) */
    private lastBattle: BattleRecord | null = null;
    /** which sides finished watching this round's battle — the next build
     *  phase starts once both have (fast-forward speed is per-client) */
    /** this side has finished watching the battle and moved on */
    private battleAnnounced = false;
    /** incoming build actions from other seats, held until our round catches up */
    private readonly starRemoteQueue: {
        round: number;
        seat: SeatId;
        action?: Action;
        undo?: boolean;
        seq: number;
        /** sealed moves: when they were made, they get here all at once */
        t?: number;
    }[] = [];
    /** spectator-only incoming queue — see drainSpectateQueue for why this
     *  can't reuse starRemoteQueue/drainStarRemoteQueue despite the
     *  identical shape */
    private readonly spectateQueue: { round: number; seat: SeatId; action?: Action; undo?: boolean }[] = [];
    /** temporary debug-log dedup key so drainSpectateQueue's BLOCKED log doesn't spam every frame */
    private lastSpectateBlockLog = '';
    /** star host only: which (human) seats have finished watching this round's battle */
    private readonly starBattleReadySeats = new Set<SeatId>();
    /** star host only: this round's battle-start hash per seat (sync-barrier check) */
    /**
     * A star guest's post-rebuild readiness signal, deferred until the fly-in
     * cinematic actually finishes rather than fired synchronously during
     * construction. Sending it immediately tells the host "go ahead, resume"
     * the moment hydrate() finishes, but this side still has a real,
     * multi-second matchIntro left to play through (gated by
     * `introActive`/`simTimingActive`, so it can't tick yet) — the rest of
     * the match, having no intro to wait through, would race ahead for
     * exactly that duration. At normal speed a second or two goes unnoticed;
     * at battle fast-forward (8x) it becomes a very real, reproducible gap
     * (confirmed live: reconnecting during an 8x battle left the two sides'
     * clocks about 20 in-game seconds apart).
     */
    private pendingReadyOnIntroFinish: (() => void) | null = null;

    private readonly starChecks = new Map<SeatId, number>();
    /** star host only: this round's battle-END hash per seat — a SEPARATE
     *  tally from `starChecks` (which is battle-start only), for the
     *  battle-end/pre-match-end sync-barrier checkpoint (see
     *  endBattlePhase/markStarBattleReady/verifyStarSyncBarrier). */
    private readonly starBattleEndChecks = new Map<SeatId, number>();
    /** star host only: has this round's battle-start / battle-end hash
     *  tally already been compared once? A recheck (e.g. triggered by a
     *  seat dropping mid-collection, shrinking the expected set) must only
     *  ever re-run resumeIfAllClear(), never redo the comparison/
     *  announcement/pendingSyncSeats.add — see verifyStarSyncBarrier. */
    private starChecksCompared = false;
    private starBattleEndChecksCompared = false;
    /** star host only: the seats a barrier is actually waiting on, FROZEN at
     *  the moment its collection started (`[0, ...connectedSeats()]` taken
     *  once, not recomputed live) — filtered against CURRENT connectedSeats()
     *  on every check so a seat dropping mid-collection still correctly
     *  shrinks it, but a DIFFERENT seat joining/reclaiming mid-collection
     *  can never grow it. Without this, a seat that reclaims while a barrier
     *  is already mid-flight would get pulled into `expected` immediately
     *  (its connection is live the instant the join is accepted, well before
     *  it's replayed/hydrated far enough to ever submit a hash for the round
     *  already in progress) and stall the barrier forever waiting for a hash
     *  that round can never receive. */
    private starChecksExpectedSeats: SeatId[] = [];
    private starBattleEndChecksExpectedSeats: SeatId[] = [];
    /** star host only: seats currently dropped (mid-grace-window) or reconnected-
     *  but-not-yet-confirmed-ready — the host stays `suspended` while this is
     *  non-empty, same as classic 1v1 stays suspended until the one peer is
     *  both back AND ready (see beginStarSeatSuspend/starSeatReady) */
    private readonly pendingStarSeats = new Set<SeatId>();
    /** star host only: seats being resynced because a sync-barrier hash
     *  comparison found them disagreeing (see verifyStarSyncBarrier) — kept
     *  SEPARATE from `pendingStarSeats` (real disconnects): different
     *  chat-announcement wording ("resyncing", never "reconnected"), and a
     *  seat can legitimately be in both sets at once (a real drop happening
     *  while a barrier-triggered resync for it is already in flight). */
    private readonly pendingSyncSeats = new Set<SeatId>();
    /** star host only: checkpoints in a row a seat disagreed at (each one resynced it) */
    private readonly syncMisses = new Map<SeatId, number>();
    /** star host only: seats past MAX_FAILED_RESYNCS — no longer resynced, the match goes on */
    private readonly syncGivenUp = new Set<SeatId>();
    /** star host only: continuation to run once every pending seat (both
     *  `pendingStarSeats` and `pendingSyncSeats`) has cleared — set by a
     *  sync-barrier checkpoint that has follow-up work gated on "everyone
     *  agrees" (currently only the battle-end checkpoint, which must defer
     *  finishMatch()/announceBattleEnd() until resolved); null for the
     *  battle-start checkpoint, which has nothing further to do once
     *  unsuspended — simulation just resumes ticking on its own. Run and
     *  cleared inside resumeIfAllClear(). */
    private afterSyncResolved: (() => void) | null = null;
    /** wall-clock deadline (performance.now()) the current star seat-drop
     *  suspend resolves by, one way or another: either the seat reconnects,
     *  or the grace window elapses and the host auto-resolves (forfeit-win
     *  for the last human on a side, or an AI takeover if a teammate
     *  remains). Drives the live countdown in the "Waiting…" notice, on
     *  every connected seat, not just the host. Null whenever not suspended
     *  for this reason (also unset — no countdown shown — for
     *  requestStarResync's own notice, which has no fixed grace deadline). */
    private suspendDeadline: number | null = null;
    /** last whole second rendered in the countdown notice — re-render only
     *  on change, not every frame */
    private lastSuspendNoticeSecond = -1;
    /** name(s) of the currently-pending (dropped) seat(s), for the "Waiting…"
     *  notice — the host derives this straight from `pendingStarSeats`; a
     *  non-host seat has no such set of its own, so it's told via
     *  `starSync`'s `names` field instead. */
    private pendingDropNames: string[] = [];
    /** per-seat "next seq I'll stamp when I originate a message for this
     *  seat" — only load-bearing for humanSeat, and for any host-driven AI
     *  seat via aiCtxFor. Seeded (never persisted) from the log's own
     *  per-seat action counts — see seedSeqTracking — then purely
     *  incremented per send, immune to undo removing entries from the log. */
    private seatSendSeq: number[] = [];
    /** per-seat "last seq I've seen originate from this seat" — checked on
     *  every incoming action/undo (onStarMessage) to detect a dropped or
     *  skipped message. Seeded the same way as seatSendSeq, so both sides
     *  agree on the resume point after any hydrate without needing to
     *  reconstruct or persist anything explicitly. */
    private lastSeqSeen: number[] = [];
    /** star guest only: aborts an in-flight redial loop if we give up first
     *  (quitToMenu) */
    private starRedialAbort: AbortController | null = null;
    /** star host only: seats that explicitly quit (see handleSeatQuit) — the
     *  connection dropping moments later (the quitting client's own
     *  quitToMenu tears it down) must NOT also run the ordinary reconnect-
     *  grace flow for a seat that is deliberately, permanently gone */
    private readonly quitSeats = new Set<SeatId>();
    /** host-only: dedicated broadcast connection point for spectators, opened
     *  once a multiplayer match starts (classic 1v1 host, or a star host —
     *  see startSpectatorHub) */
    private spectatorHub: SpectatorHub | null = null;
    /** dev-only (`?debug`) cross-client debug event bus — see debugLog.ts */
    private readonly debugLog: DebugLog;
    /** seconds accumulated since the last debug-event flush to the host (non-host clients only) */
    private debugFlushAccum = 0;
    /**
     * host-only: publish this running match to the transport's own discovery
     * channel (Steam lobby data, LAN announce). The web backend has its own
     * registration; this is what gives the other two the same "a match is
     * running here, watch it at this peer id" advertisement.
     */
    onLiveRoomAd: ((ad: { spectate: string; round: number; roster: RoomRosterEntry[] }) => void) | null = null;
    /**
     * host-only, set by main: build the spectator transport for THIS match's
     * network. Null (or a null result) means the web/PeerJS default. Exists so
     * game.ts never has to import a transport module directly — the same
     * inversion `onLiveRoomAd` uses for discovery.
     */
    onCreateSpectatorTransport: (() => Promise<SpectatorTransport | null>) | null = null;

    /** host-only: click/dblclick-to-copy button for debugLog's aggregated dump */
    private debugDumpButton: DebugDumpButton | null = null;
    private sendReportButton: SendReportButton | null = null;
    /** stops the spectate-endpoint discovery heartbeat (see startSpectatorHub) */
    private spectateRegistration: SpectateRegistration | null = null;
    /** our open SpectatorHub's peer id, kept so the transport-level room ad
     *  can be republished with fresh round/roster (see refreshRoomAd) */
    private spectatePeerId: string | null = null;
    /** set only for a spectating client — its one connection to the host's
     *  SpectatorHub (mutually exclusive with net/star) */
    private spectateSession: SpectatorLink | null = null;
    /** spectate mode only: the watcher's own name (see the `spectate` ctor param) */
    private readonly watcherName: string | null;
    /** per-team recruit level for the running round (the once-per-round level-2 switch) */
    private readonly recruitLevel: number[]; // per seat
    /** per seat: the level bought units arrive at for the rest of the match (1 = none bought; the Church's unit level) */
    private readonly unitLevel: number[];
    /** per seat: how many times as big its packs are bought for the rest of the match (1–4; the Church's pack size) */
    private readonly packSize: number[];
    /** per-SEAT sell ability: `owned` is a permanent unlock, `used` resets per round */
    private readonly sellState: { owned: boolean[]; used: number[] };
    /** per-SEAT: how many Rally Route charges bought this match (see rallyRouteBuyMax) */
    private readonly rallyRouteBought: number[];
    /** per seat: which of its commander's spells it has bought at the Stronghold */
    private readonly forgeSpellOwned: string[][];
    private readonly movePackOwned: boolean[];
    /** per-SEAT buy limits: `limit` + `runesBought` are permanent; rest resets per round */
    private readonly deployState: {
        limit: number[];
        extra: number[];
        used: number[];
        extrasSpent: number[];
        /** shop base-rune buys this match (escalating price) */
        runesBought: number[];
    };
    /** per-SEAT permanent army-wide boost tiers (0 = none) */
    private readonly boostState: Record<'attack' | 'hp', number[]>;
    /** the Stronghold's rune works, per seat */
    private readonly runeWorks: RuneWorksState;
    /** per-SEAT round-only stat boosts (reset each deployment) */
    private readonly roundBoosts: { range: boolean[]; speed: boolean[] };
    /** Command Tower Credit (per seat): used this round (reset each deployment) */
    private readonly creditUsed: boolean[];
    /** Command Tower Credit (per seat): debt owed at the next deployment start */
    private readonly creditDebt: boolean[];
    /** each SEAT's own chosen starting-card speciality (null until picked) */
    private readonly speciality: (SpecialityId | null)[];
    /** each seat's chosen commander card id — where its effects come from */
    private readonly commander: (string | null)[];
    /** per-SEAT multiplier on flank spawn duration (Flanky card/specialist → 0.5) */
    private readonly flankSpawnMult: number[];
    /** each SEAT's own unequipped pack items — per seat, never shared (sized in the constructor, once `seats` is known) */
    private readonly itemInventory: string[][];
    /** per-SEAT tactical order charges (rally routes, etc.) — separate from pack items, never shared */
    private readonly tacticInventory: string[][];
    /** per seat: what a scenario's bags put into its inventories (the editor takes it back on a rebuild) */
    private scenarioGranted: (string[] | undefined)[] = [];
    /** a lifeline collapse played this battle — hold the round-end beat for it */
    private collapseEndedRound = false;
    /** who paid to fire each oven — null = unlit, cleared when it resolves */
    private readonly forgeLitBy: Record<Team, SeatId | null> = { player: null, enemy: null };
    /** shared Stronghold forge oven per side (3 slots; burn at next deploy start) */
    private readonly forgeSlots: Record<Team, (ForgeSlot | null)[]> = {
        player: emptyForgeSlots(),
        enemy: emptyForgeSlots(),
    };
    /** rally routes placed this deployment round */
    private readonly rallyRoutes: RallyRoute[] = [];
    private readonly rallyRouteIds: TacticIdSource = { bySeat: [] };
    /** per-SEAT unit types buyable in the shop this match (own card + own unlocks) */
    private readonly unlockedUnits: string[][];
    /** per-SEAT: at most one shop unlock per deployment round */
    private readonly unlockUsedThisRound: boolean[];
    /** per-SEAT, local only: the cheat ({@link SECRET_UNITS_CHEAT}, Shift+P) shows the `secret` units in this player's unlock dialog */
    private readonly secretUnits: boolean[];
    /** the unlock dialog's pool for the human seat (see refreshShopHud), cached by its inputs */
    private unlockPool: { key: string; pool: readonly string[] } | null = null;
    /** frozen enemy inventory intel captured at deployment-phase start */
    private enemyIntelSnapshot: EnemyIntelSnapshot | null = null;
    /**
     * Owned techs at deployment-phase start (all seats). Fogged packs show
     * this view; live techTree applies once that pack's fog lifts.
     */
    private techIntelSnapshot: Map<string, Set<string>>[] | null = null;
    /**
     * Building action state at deployment-phase start (all seats) — temporary
     * round boosts + permanent tracks. Fogged buildings use this; live after
     * that building's fog lifts (same window as pack techs/items).
     */
    private buildingIntelSnapshot: BuildingIntelSnapshot | null = null;
    /** the inventory item currently armed for placement onto a pack */
    private armedItem: string | null = null;
    /** which inventory slot is armed — duplicates share an id, the highlight must not */
    private armedItemIndex: number | null = null;
    /** the running press is on the rune already in hand */
    private armedItemPressed = false;
    /** the tactic currently being placed on the map */
    private armedTactic: string | null = null;
    private armedTacticIndex: number | null = null;
    /** first click of an in-progress multi-point tactic (rally / oil / hammer) */
    private tacticDraftStart: { x: number; z: number } | null = null;
    /** second click of a three-point tactic (rally mid waypoint) */
    private tacticDraftMid: { x: number; z: number } | null = null;
    /** whether each SEAT already took/skipped this round's card */
    private readonly roundCardTaken: boolean[];
    /** the game idles behind the card overlay until the loadout is picked */
    private awaitingCards = true;
    /** rebuilding from a recorded log: no UI, no net sends, battles fast-forward */
    private hydrating = false;
    /** watching someone else's finished match play back at a natural pace —
     *  no input, no AI, no persistence/telemetry re-submission */
    private watching = false;
    private replayLog: LoggedAction[] | null = null;
    /**
     * "Try this round" from a replay: the round being tried, played live by
     * the replay's seat against the others' recorded moves — not a match
     * (no AI, nothing saved or reported); ends after that round's battle
     * (onPracticeDone). Null otherwise.
     */
    private practiceRound: number | null = null;
    /** the tried round is under way (set once the others' moves are in) */
    private practiceLive = false;
    /** the tried round is over, or the player left it */
    onPracticeDone: (() => void) | null = null;
    /** index into replayLog of the next not-yet-dispatched entry */
    private replayCursor = 0;
    /**
     * Filming a replay (replayFilm.ts): the loop is off the ticker and driven
     * by hand, one fixed step per video frame (filmFrame) — so the video is
     * smooth however long a frame takes to draw. Null: not filming (always,
     * outside that one feature).
     */
    private filmDt: number | null = null;
    /** a film frame that only runs on (before the chosen part starts): no drawing */
    private filmSkipDraw = false;
    /** a replay's round → when its deployment ended (its last move's time on the deploy clock) */
    private readonly replayDeployEnd = new Map<number, number>();
    /** a replay jump is running rounds headlessly: no soul drain, barks or splashes in between */
    private replayFastForward = false;
    /** what each battle of this match left behind (battleCarry.ts) — the replay keeps them */
    private battleCarries: BattleCarry[] = [];
    /** a replay's carries, by round: a fast-forward skips those battles (null: fight them all) */
    private carriesIn: Map<number, BattleCarry> | null = null;
    /** the state hash the current battle began with, and the packs' marks then */
    private battleStartHash = 0;
    private battleStartFlags: Map<number, [number, number]> | null = null;
    /** the carry the battle ending now is skipped with (fastForwardBattle) */
    private skipBattleWith: BattleCarry | null = null;
    /** battles a jump skipped with their carry (dev test) */
    carriesUsed = 0;
    /** verify mode: re-submits telemetry at match end despite watching
     *  (see finishMatch) — everything else about watching stays the same */
    private replayVerify = false;
    /** the ORIGINAL match's mode, threaded through so reportMatchTelemetry
     *  can tag a verify submission correctly — net/star are always null
     *  while watching, so they can't tell a replayed 2v2 from solo */
    private replayOriginalMode: MatchMode | null = null;
    /** verify mode only: the originally-recorded outcome, shown alongside
     *  the recomputed one on the game-over screen (see finishMatch) */
    private replayExpected: { result: MatchResult; rounds: number; playerHp: number; enemyHp: number } | null = null;
    /** the recomputed outcome once finishMatch runs — lets main.ts compare
     *  against `expected` itself (bulk verify: no per-item UI, just tallies) */
    private replayFinalResult: { result: MatchResult; rounds: number; playerHp: number; enemyHp: number } | null =
        null;
    /** connection lost: everything pauses until the peer is back */
    private suspended = false;
    /** the round-card offer drawn during hydration, shown once it finishes */
    private pendingOffer: RoundCard[] | null = null;
    /** the four specialist cards currently offered to the player (for auto-pick) */
    private playerStarterOffer: StartCard[] | null = null;
    /** chat rate limiting, both directions */
    private lastChatSent = -Infinity;
    private lastChatReceived = -Infinity;
    /** set by main: the connection dropped mid-match (reconnect orchestration) */
    onConnectionLost: (() => void) | null = null;
    /** set by main: tear down the match and restore the pre-game menu */
    onReturnToMenu: (() => void) | null = null;
    /**
     * Set by main: single-player defeat → destroy + reconstruct from a log that
     * keeps every prior round and the lost round's AI seats, wiping only the
     * local human's lost-round actions so they can redeploy against the same
     * AI plan. Payload is produced by {@link requestRetryLastRound}.
     */
    /**
     * Set by main: the player finished a lesson and asked for the next one —
     * tear this match down and boot that tutorial from scratch.
     */
    onStartTutorial: ((lesson: number) => void) | null = null;
    /** an editor match: what the menu does with the draft (save, play, test…) — main wires it */
    editorLinks: EditorLinks | null = null;
    /** The Year, not in a room: start the rematch with these settings (roles swapped, new seed) */
    onRematch: ((settings: GameSettings) => void) | null = null;
    /** The Year in a room, host: every player asked for the rematch — start it */
    onStarRematch: (() => void) | null = null;
    /** The Year in a room, guest: the host started the rematch */
    onStarRematchStart: ((msg: Extract<NetMessage, { type: 'starRematch' }>) => void) | null = null;
    /** seats that asked for the rematch (host: the authority; guest: as the host last said) */
    private readonly rematchSeats = new Set<SeatId>();
    /** the rematch was started (each client starts it once) */
    private rematchStarted = false;
    /** a scenario was won (played, not edited or tested) — its id in the package */
    onScenarioWon: ((scenarioId: string) => void) | null = null;
    /** watching a replay: a round's build phase began (the replay controls follow it) */
    onReplayRound: ((round: number) => void) | null = null;
    /** watching a replay: the phase and cinema mode, every frame (the replay controls hide in battle and in cinema) */
    onReplayPhase: ((phase: Phase, cinema: boolean) => void) | null = null;
    /**
     * watching a replay: which one (main.ts sets it) — the camera move of every battle
     * watched is kept for the films (cameraPath.ts); unset: nothing is kept
     */
    cameraPathReplay: string | null = null;
    /** watching a replay: a battle's camera move was stored (main.ts shows it in the replay controls) */
    onCameraPathStored: (() => void) | null = null;
    /** the editor's 🎥: this test battle goes straight into the replay view once it is on (main.ts sets it) */
    testAsReplay = false;
    /** a film's camera: the viewer's stored move of this round (main.ts sets it before the take) */
    filmCameraPath: CameraPathPlayer | null = null;
    /** a film from a preview: the preview's cameras, and which of them it is on ({@link filmShot}) */
    filmShots: readonly { poseAt(t: number): RigState }[] | null = null;
    filmShot = 0;
    /** this film is a preview from every replay camera: the automatic one runs whatever the setting ({@link drawFilmViews}) */
    filmMulti = false;
    /** the camera of the running (or last) film, frame by frame: t (battle clock), x, z, zoom, heading, pitch — a preview's is flown again by its film */
    filmCameraSamples: number[] = [];
    private cameraPathRec: CameraPathRecorder | null = null;
    private cameraPathSim: BattleSim | null = null;
    /** a won scenario: play the next one of its package (meta.jsonc order) */
    onNextScenario: ((scenarioId: string) => void) | null = null;
    onRetryLastRound:
        | ((payload: {
              seed: number;
              settings: GameSettings;
              actions: LoggedAction[];
              side: 'a' | 'b';
              names: { local: string; opponent: string };
          }) => void)
        | null = null;
    /**
     * Set by main: a star (2v2+) guest needs a full teardown-and-reconstruct
     * resync (Phase 7 — replaces the old in-place `applyStarResumeState`
     * patch) — either a real reconnect just succeeded (`session` is a
     * freshly-redialed `GuestSession`) or a battle-checkpoint hash mismatch
     * was detected on an otherwise still-healthy connection (`session` is
     * THIS `Game`'s own, unchanged `star.session`). Either way `msg` is the
     * full `matchCatchUp` to rebuild from. main.ts owns the actual
     * `destroy()`/`new Game(...)` swap — see `rebuildStarGuestGame`.
     */
    onNeedsFullResync:
        | ((session: GuestSession, msg: Extract<NetMessage, { type: 'matchCatchUp' }>) => void)
        | null = null;
    /** throttled hook for persisting single-player state to session storage */
    onStateCheckpoint: (() => void) | null = null;
    /** 0..1 while the 3D camera fly-in runs (main fades the brightness flash) */
    onMatchIntroProgress: ((t: number) => void) | null = null;
    /**
     * The match-start warm-up's progress (the loading bar on the intro cover):
     * `fraction` of the warm-up's own share, 0..1, and the step now running.
     * Set right after construction — the warm-up's first await comes before any report.
     */
    onLoadProgress: ((fraction: number, step: MatchLoadStep, wait?: MatchLoadWait) => void) | null = null;
    /**
     * A fresh multiplayer match: every human player's game loads, then all start
     * together (the card pick runs on each player's clock — a slow loader would
     * otherwise see it later than the rest). Each reports "loaded" to the host;
     * the host gives the go once everyone has, or after a timeout.
     */
    private startBarrier: {
        /** human seats this start waits for */
        expected: SeatId[];
        loaded: Set<SeatId>;
        /** this client's own game has finished loading */
        selfLoaded: boolean;
        released: boolean;
        release: () => void;
        promise: Promise<void>;
        timers: ReturnType<typeof setTimeout>[];
    } | null = null;
    /** the loop (and the camera fly-in) waits for this too — the cover's minimum time on screen */
    matchStartHold: Promise<void> | null = null;
    /** fired once when the fly-in finishes (main clears the flash overlay) */
    onMatchIntroDone: (() => void) | null = null;
    /** 0..1 while the match→menu fly-out runs (main fades the menu cover in) */
    onMatchOutroProgress: ((t: number) => void) | null = null;
    private introActive = false;
    private introElapsed = 0;
    private introFrom: ReturnType<CameraRig['getPose']> | null = null;
    private introTo: ReturnType<CameraRig['getPose']> | null = null;
    private outroActive = false;
    private outroElapsed = 0;
    private outroFrom: ReturnType<CameraRig['getPose']> | null = null;
    private outroTo: ReturnType<CameraRig['getPose']> | null = null;
    private outroDone: (() => void) | null = null;
    /** specialist offer held until the intro finishes */
    private deferredStarterOffer: StartCard[] | null = null;
    /** round-card offer held until the intro finishes (resume before pick) */
    private deferredRoundOffer = false;
    private introCardsRevealed = false;
    /** MMR at match start — prefetched on intro cover or loaded async. */
    private readonly rosterMmr = new Map<string, number>();
    private rosterProfilesLoaded = false;
    private persistTimer = 0;
    /** last stamped battle positions for wear trails (visual only) */
    private readonly sandLastPos = new WeakMap<object, { x: number; z: number }>();
    /** hoofprint feet per actor: is each foot down (stamped) right now */
    private readonly feetDown = new WeakMap<object, boolean[]>();
    /** wheel tracks per actor: where each wheel last printed */
    private readonly wheelLast = new WeakMap<object, { x: number; z: number }[]>();
    /** a biped's last print (UnitType.steps): where, and which foot comes next */
    private readonly stepLast = new WeakMap<object, { x: number; z: number; left: boolean }>();
    /** …with its model's feet: the body's last spot and each foot's (and whether it was swinging) */
    private readonly stepFeet = new WeakMap<object, { bx: number; bz: number; feet: { x: number; z: number; swing: boolean }[] }>();
    /** restamp once when the async sand mask finishes loading */
    private sandBootstrapped = false;
    /** wall-clock timestamp (performance.now()) of the last tick — used to
     *  compute the sim's own TRUE, unclamped elapsed time (see tick()'s
     *  trueGameDt); null until the first tick has a prior sample to diff
     *  against */
    private lastSimRealTimeMs: number | null = null;
    private readonly framePacer: FramePacer;
    private readonly boundTick = (ticker: { deltaMS: number }) => this.tick(ticker.deltaMS / 1000);
    private readonly onEscapeKey = (e: KeyboardEvent) => {
        const t = e.target as HTMLElement | null;
        if (t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA')) return;

        // a film runs on its own clock: no key pauses it, speeds it up or cheats in it
        if (this.filmDt !== null) return;
        if (this.replayKey(e)) return;

        // cheats / debug hotkeys (visual or single-player only) — all Shift+
        if (e.code === 'KeyN' && e.shiftKey) {
            // year-tour atmosphere scenes + supply/HP/time cheats
            this.weather?.nextScene();
            this.refreshCinemaHint();
            this.hud.quietNextSupply(); // the cheat's money just shows, no coins rain
            this.economy.credit(this.humanSeat, 1000);
            this.playerHp += 5000;
            this.enemyHp += 5000;
            this.settings.battleTimeSeconds = 500;
            if (this.phase === 'battle' && this.sim) {
                this.sim.setBattleSeconds(500);
                this.phaseRemaining = 500 - this.sim.elapsed;
            }
            return;
        }
        if (e.code === 'KeyX' && e.shiftKey) {
            // season only (weather + time unchanged) — left of C on DE
            this.weather?.nextSeason();
            return;
        }
        if (e.code === 'KeyV' && e.shiftKey) {
            // weather only — right of C on DE
            this.weather?.nextWeather();
            return;
        }
        if (e.code === 'KeyY' && e.shiftKey) {
            // time of day only — next to X on DE (was B)
            this.weather?.nextTime();
            return;
        }
        if (e.code === 'KeyU' && e.shiftKey && !this.star) {
            // Shift+U = SP deploy cheat (shop units only); Ctrl+Shift+U adds horde + level scramble
            this.cheatSpawnAllUnits({ scrambleLevels: e.ctrlKey, includeHorde: e.ctrlKey });
            return;
        }
        if (e.code === SECRET_UNITS_CHEAT && e.shiftKey && !e.ctrlKey && !e.metaKey && !e.altKey) {
            // Shift+P = SP and MP: the secret units (tank, rifleman) into the shop, for the rest of the match
            this.cheatSecretUnits();
            return;
        }
        if (e.code === 'KeyH' && e.shiftKey && !this.star) {
            // single-player: extra horde packs right now — stress-test
            // marchIn perf and eyeball the ring spawn/lake-avoidance logic
            // independent of the round's normal budget. Press repeatedly to
            // keep piling more on.
            this.cheatSpawnHordePacks();
            return;
        }
        if (e.code === 'KeyI' && e.shiftKey && !this.star) {
            // Shift+I = SP skip to next round (lock deploy → resolve battle)
            this.cheatSkipRound();
            return;
        }
        if (e.code === 'KeyK' && e.shiftKey && !this.star) {
            // Shift+K = SP: drop the enemy Stronghold where it stands, for
            // eyeballing the lifeline collapse without besieging it first
            this.cheatKillEnemyStronghold();
            return;
        }
        if (e.code === 'KeyT' && e.shiftKey) {
            // Shift+T cycles material debug: clay → wireframe → normals → off
            // (held down, the key repeats: once per press, or it flips through the views at random)
            if (!e.repeat) this.cycleMaterialDebug();
            return;
        }
        if (e.code === 'KeyE' && e.shiftKey && !e.ctrlKey && !e.metaKey && !e.altKey) {
            // Shift+E while recording: save last 6s, keep going
            void this.saveReplayWhileRecording();
            return;
        }
        if (e.code === 'KeyO' && e.shiftKey) {
            // Shift+O cycles ambient occlusion: off → high → ultra
            // (not Shift+A — A is camera strafe)
            this.cycleAoQuality();
            return;
        }
        if (e.code === 'KeyB' && e.shiftKey) {
            // Shift+B cycles bloom: off → high → ultra
            this.cycleBloomQuality();
            return;
        }
        if (e.code === 'KeyG' && e.shiftKey) {
            // Shift+G cycles vignette: off → high → ultra
            this.cycleVignetteQuality();
            return;
        }
        if (e.shiftKey && e.code.startsWith('Digit')) {
            const digit = parseInt(e.code.slice(5), 10);
            if (digit === 0) {
                this.effectToggles.resetAll();
                this.applyHeightMistStrength();
                this.scenery.setWaterMirror(true);
                this.scenery.setLakeBed(true);
                console.info('[fx] all effects on (Shift+0)');
                return;
            }
            const def = this.effectToggles.defForKey(digit);
            if (def) {
                const on = this.effectToggles.toggle(def.id);
                if (def.id === 'heightMist') this.applyHeightMistStrength();
                if (def.id === 'waterMirror') this.scenery.setWaterMirror(on);
                if (def.id === 'lakeBed') this.scenery.setLakeBed(on);
                console.info(`[fx] Shift+${digit} ${def.label}: ${on ? 'on' : 'off'}`);
                return;
            }
        }
        if (e.code === 'KeyC' && e.shiftKey) {
            if (this.matchOver) return;
            this.toggleUiHidden();
            return;
        }
        // Shift+Option+R / Shift+Cmd+R = screenshot of the view Shift+R records
        if (e.code === 'KeyR' && e.shiftKey && (e.altKey || e.metaKey) && !e.ctrlKey) {
            e.preventDefault();
            void this.takeScreenshot();
            return;
        }
        // Shift+R = start / stop full take (bare R still rotates packs)
        if (e.code === 'KeyR' && e.shiftKey && !e.ctrlKey && !e.metaKey && !e.altKey) {
            if (videoRecorder.recording) void this.stopVideoClip();
            else this.startVideoClip();
            return;
        }

        // battle / replay speed: 1 = Pause, then each step up; replay's top
        // speed (32×) is key 0 when it doesn't fit in 1–9
        if (
            !e.shiftKey &&
            !e.ctrlKey &&
            !e.metaKey &&
            !e.altKey &&
            e.code.startsWith('Digit')
        ) {
            const digit = parseInt(e.code.slice(5), 10);
            const index = this.speedShortcutIndex(digit);
            if (index !== null && this.speedShortcutsActive()) {
                this.replayHeldPaused = false;
                this.applySpeedIndex(index);
                return;
            }
        }

        // R: rotate selected pack (same as middle-click / touch Rotate)
        if (e.code === 'KeyR' && !e.metaKey && !e.ctrlKey && !e.altKey) {
            if (!this.armedTactic) this.placement.rotateSelected();
            return;
        }

        // Delete (a Mac's is Backspace): what was bought this round goes off the board again
        if ((e.code === 'Delete' || e.code === 'Backspace') && !e.metaKey && !e.ctrlKey && !e.altKey) {
            if (!this.armedTactic && !e.repeat) this.sellNewSelected();
            return;
        }

        if (e.code !== 'Escape') return;
        if (this.introActive || this.outroActive) return;
        // looking over the battlefield after the match: back to the results
        if (this.matchOver && this.hud.closeBattlefieldView()) return;
        if (this.hud.isUiHidden) {
            // Keep cinema under the fullscreen end dialog — Escape must not
            // flash the HUD back on behind VICTORY / DEFEAT.
            if (this.matchOver) return;
            this.toggleUiHidden();
            return;
        }
        // a line of walls being drawn: dropped first
        if (this.placement.cancelWallLine()) return;
        this.togglePauseMenu();
    };

    /** Shift+R — start a take (timer until second Shift+R). */
    private startVideoClip(): void {
        const result = videoRecorder.start(this.threeCanvas);
        if (!result.ok) {
            this.hud.flashCinemaHint('Recording not supported here', 2200);
            return;
        }
        this.hud.beginRecordingHint();
    }

    /** Shift+E while recording — save last 6s without stopping the take. */
    private async saveReplayWhileRecording(): Promise<void> {
        if (!videoRecorder.recording) return;
        const result = await videoRecorder.saveRecent(6);
        this.hud.pulseRecordingHint(result ? 'recording saved' : 'nothing to save');
    }

    /** Shift+Option+R / Shift+Cmd+R — save the current view as a PNG. */
    /**
     * Shift+Option+R: the 3D view as a PNG, in 4K — drawn once at 2160 lines
     * (the window's shape) and copied out in that same task, then straight
     * back to the window's size. A film running sets the size itself.
     */
    private async takeScreenshot(): Promise<void> {
        const filming = this.filmDt !== null;
        const aspect = Math.max(0.25, Math.min(4, this.wrapper.clientWidth / Math.max(1, this.wrapper.clientHeight)));
        const height = 2160;
        const width = Math.round((height * aspect) / 2) * 2;
        // toBlob copies the pixels before it returns, so the window size can come back right after
        const pending = saveScreenshot(this.threeCanvas, () => {
            if (!filming) this.setFilmSize({ width, height });
            this.renderFrame();
        });
        if (!filming) this.setFilmSize(null);
        const filename = await pending;
        this.hud.flashCinemaHint(filename ? `4K screenshot saved (${width}×${height})` : 'screenshot failed', 1500);
    }

    /** Shift+R (while recording) — stop and download the full take. */
    private async stopVideoClip(): Promise<void> {
        const result = await videoRecorder.stop();
        this.hud.endRecordingHint(!!result);
    }

    /** Hide all match UI (HUD, debug, HP bars) for clean viewing / screenshots.
     *  Also switches the world to battle presentation (no grid / deploy markers). */
    private toggleUiHidden(): void {
        const hide = !this.hud.isUiHidden;
        this.hud.setUiHidden(hide);
        this.editorSession?.setUiHidden(hide);
        this.hpBars.view.visible = !hide;
        this.hordeMarkers.edgeView.style.display = hide ? 'none' : '';
        this.debug.el.style.visibility = hide ? 'hidden' : '';
        this.syncDebugDumpButton();
        this.applyCinemaWorld(hide);
        if (hide) this.refreshCinemaHint(500);
    }

    /**
     * The dump button belongs to the debug overlay, so it has to follow every
     * input that hides it: the setting, the collapsed state and cinema mode.
     * Each of those used to be wired separately, and two of them forgot it.
     */
    private syncDebugDumpButton(): void {
        const show = debugEnabled() && !this.debug.isCollapsed && !this.hud.isUiHidden;
        this.debugDumpButton?.setVisible(show);
        this.sendReportButton?.setVisible(show);
    }

    /** Cinema footer: `Shift+C — 1/11 Spring morning` (same scene text as the debug overlay). */
    private refreshCinemaHint(durationMs?: number): void {
        if (!this.hud.isUiHidden) return;
        this.hud.flashCinemaHint(this.weather?.sceneStatus() ?? '—', durationMs);
    }

    /** the material every mesh is drawn with in the Shift+T debug view (null = their own) */
    private materialDebugOverride(): Material | null {
        const m = this.materialDebug;
        return m === 'clay' ? this.clayOverride : m === 'wire' ? this.wireOverride : m === 'normals' ? this.normalsOverride : null;
    }

    /** Shift+T debug: cycle clay → wireframe → normals → off for every mesh. */
    private cycleMaterialDebug(): void {
        const order = ['clay', 'wire', 'normals', 'off'] as const;
        const i = order.indexOf(this.materialDebug);
        const next = order[(i + 1) % order.length]!;
        this.materialDebug = next;
        this.scene.overrideMaterial = this.materialDebugOverride();
        const label = { clay: 'clay', wire: 'wireframe', normals: 'normals', off: 'off' }[next];
        console.info(`[fx] Shift+T material debug: ${label}`);
        this.hud.flashCinemaHint(`Materials · ${label}`, 1400);
    }

    /** the board ground shader, feature by feature (each row rebuilds it without that one) */
    private benchGroundKnockouts(): BenchmarkKnockout[] {
        const rows: [string, GroundBenchFeature[]][] = [
            ['board: no hex tiling (anywhere)', ['hex']],
            ['board: no hex on normal maps', ['hexNormals']],
            ['board: no grass variants', ['variants']],
            ['board: no close-up tile', ['closeTile']],
            ['board: no detail layer', ['detail']],
            ['board: no ground zones', ['zones']],
            ['board: no slope rock', ['rock']],
            ['board: no slope rock normals', ['rockNormal']],
            ['board: no slope earth', ['slopeEarth']],
            ['board: no wear (footprints, blood)', ['wear']],
            ['board: no anisotropic filtering', ['aniso']],
            ['board: no hex + no close-up tile', ['hex', 'closeTile']],
        ];
        return [
            this.benchKnockouts().find((k) => k.label === 'plain board ground shader')!,
            ...rows.map(([label, features]) => ({ label, apply: () => this.map.benchGroundWithout(this.groundMesh, features) })),
        ];
    }

    /**
     * mechiliBenchmark({ breakdown: true }): parts of the scenery to switch off one
     * at a time (each returns how to put itself back). Measuring only — nothing
     * here is a setting.
     */
    private benchKnockouts(): BenchmarkKnockout[] {
        const hide = (objects: Object3D[]) => {
            const was = objects.map((o) => o.visible);
            for (const o of objects) o.visible = false;
            return () => objects.forEach((o, i) => (o.visible = was[i]!));
        };
        const swapMaterial = (mesh: Mesh | null, plain: Material) => {
            if (!mesh) return () => plain.dispose();
            const was = mesh.material;
            mesh.material = plain;
            return () => {
                mesh.material = was;
                plain.dispose();
            };
        };
        return [
            {
                label: 'scenery casts no shadows',
                apply: () => {
                    const casters: Mesh[] = [];
                    this.scenery.group.traverse((o) => {
                        const m = o as Mesh;
                        if (m.isMesh && m.castShadow) casters.push(m);
                    });
                    for (const m of casters) m.castShadow = false;
                    this.shadowMapFrame = 0;
                    return () => {
                        for (const m of casters) m.castShadow = true;
                        this.shadowMapFrame = 0;
                    };
                },
            },
            {
                label: 'shadow map 1024',
                apply: () => {
                    const was = this.sun.shadow.mapSize.x;
                    const set = (res: number) => {
                        this.sun.shadow.mapSize.set(res, res);
                        this.sun.shadow.map?.dispose();
                        this.sun.shadow.map = null;
                        this.shadowMapFrame = 0;
                    };
                    set(1024);
                    return () => set(was);
                },
            },
            {
                label: 'plain board ground shader',
                apply: () => swapMaterial(this.groundMesh, new MeshLambertMaterial({ color: 0x5f7a3a })),
            },
            {
                label: 'plain meadow/mountain shader',
                apply: () => swapMaterial(this.scenery.benchOuterGround(), new MeshLambertMaterial({ color: 0x5f7a3a })),
            },
            {
                label: 'no decoration (trees, flowers, tufts…)',
                apply: () => {
                    const instanced: Object3D[] = [];
                    this.scenery.group.traverse((o) => {
                        if ((o as InstancedMesh).isInstancedMesh) instanced.push(o);
                    });
                    return hide(instanced);
                },
            },
            {
                label: 'view distance 1400',
                apply: () => {
                    this.rig.setWorldFar(1400);
                    return () => this.rig.setWorldFar(sceneryCameraFar(prefs().scenery));
                },
            },
            {
                label: 'no water, clouds, fog cards',
                apply: () => hide(this.scenery.benchWaterAndSky()),
            },
        ];
    }

    /**
     * The editor's side switch swaps the armies' ends (the side being built is
     * always drawn near). Start from the mirrored pose — half a turn round the
     * board centre, which shows exactly the picture before the swap — and orbit
     * back to the real one, so it reads as flying over to the other side.
     * A camera turned to look from the far side already is where the switch leads:
     * it keeps its picture, only the side being built changes.
     */
    private swingCameraHalfTurn(): void {
        // a switch mid-swing keeps the real pose as its goal, not the halfway one
        const to = this.cameraSwing?.to ?? this.rig.getPose();
        if (Math.cos(to.heading) < 0) {
            const heading = to.heading + Math.PI;
            this.cameraSwing = null;
            this.rig.setPose({ ...to, x: -to.x, z: -to.z, heading: heading - Math.round(heading / (Math.PI * 2)) * Math.PI * 2 });
            return;
        }
        this.cameraSwing = { to, t: 0 };
        this.applyCameraSwing(0);
    }

    /** the swing at `t` (0..1): target and heading turned together by π·(1 − ease(t)) */
    private applyCameraSwing(dtSeconds: number): void {
        const swing = this.cameraSwing;
        if (!swing) return;
        swing.t = Math.min(1, swing.t + dtSeconds / CAMERA_SWING_S);
        const e = swing.t * swing.t * (3 - 2 * swing.t);
        const a = Math.PI * (1 - e);
        const c = Math.cos(a);
        const s = Math.sin(a);
        const p = swing.to;
        // the rig's camera sits at target + (sin h, cos h)·r, so a turn by `a` about
        // the board centre rotates the target the same way and adds `a` to h
        this.rig.setPose({ ...p, x: p.x * c + p.z * s, z: p.z * c - p.x * s, heading: p.heading + a });
        if (swing.t >= 1) this.cameraSwing = null;
    }

    /** Shift+O: live A/B ambient occlusion tiers. */
    private cycleAoQuality(): void {
        const order = ['off', 'high', 'ultra'] as const;
        const i = Math.max(0, order.indexOf(prefs().ao));
        const next = order[(i + 1) % order.length]!;
        updatePrefs({ ao: next });
        console.info(`[fx] Shift+O ambient occlusion: ${next}`);
        this.hud.flashCinemaHint(`AO · ${next}`, 1400);
    }

    /** Shift+B: live A/B bloom tiers (battle only). */
    private cycleBloomQuality(): void {
        const order = ['off', 'high', 'ultra'] as const;
        const i = Math.max(0, order.indexOf(prefs().bloom));
        const next = order[(i + 1) % order.length]!;
        updatePrefs({ bloom: next });
        console.info(`[fx] Shift+B bloom: ${next}`);
        this.hud.flashCinemaHint(`Bloom · ${next}`, 1400);
    }

    /** Shift+G: live A/B vignette tiers (battle only). */
    private cycleVignetteQuality(): void {
        const order = ['off', 'high', 'ultra'] as const;
        const i = Math.max(0, order.indexOf(prefs().vignette));
        const next = order[(i + 1) % order.length]!;
        updatePrefs({ vignette: next });
        console.info(`[fx] Shift+G vignette: ${next}`);
        this.hud.flashCinemaHint(`Vignette · ${next}`, 1400);
    }

    /** Height-mist strength + board size for the fog chunk (live uniforms; Shift+3 toggles the mist). */
    private applyHeightMistStrength(): void {
        const strength = this.effectToggles.isEnabled('heightMist') ? this.heightMistBase : 0;
        setAerialHazeBoard(this.map.halfW, this.map.halfH);
        setHeightFogStrength(strength);
        this.scene.traverse((o) => {
            const m = (o as import('three').Mesh).material as
                | import('three').Material
                | import('three').Material[]
                | undefined;
            if (!m) return;
            for (const mat of Array.isArray(m) ? m : [m]) mat.needsUpdate = true;
        });
    }

    /**
     * World-side half of cinema mode: same look as attack phase — grid off,
     * placement chrome off, flyers at combat height, no deploy tactic outlines.
     * Call with `true` again after any phase transition that might re-show deploy chrome.
     */
    private applyCinemaWorld(hide: boolean): void {
        this.placement.forgeStatusVisible = !hide;
        if (hide) {
            this.placement.deselect();
            this.selectedActor = null;
            this.armedItem = null;
            this.cancelTacticPlacement();
            this.placement.enabled = false;
            this.gridOverlay.visible = false;
            // same flyer climb as startBattlePhase
            this.placement.beginBattle();
            this.oilVisuals.setDraft(null);
            this.oilVisuals.sync(this.oilField, 0, [], false);
            this.spellVisuals.clear();
            this.rallyVisuals.sync([], null);
            return;
        }
        // Exit cinema: restore deploy chrome only while freely placing
        if (this.phase === 'build' && !this.deployReady.player && !this.matchOver) {
            if (!this.editorSession?.terrainActive) this.placement.enabled = true;
            this.gridOverlay.visible = true;
            this.placement.beginDeployment();
            this.syncTacticVisuals();
        }
    }

    /** Keep cinema world look after phase code that re-enables the grid / placement. */
    private enforceCinemaWorld(): void {
        if (this.hud.isUiHidden) this.applyCinemaWorld(true);
    }

    /**
     * Fullscreen end dialogs sit over a clean battle view — same as Shift+C
     * cinema, without the keyboard hint (Escape must not restore the HUD).
     */
    private enterMatchEndCinema(): void {
        this.hud.setUiHidden(true, { hint: false });
        // the test battle's strip carries the result
        this.editorSession?.setUiHidden(false);
        this.hpBars.view.visible = false;
        this.hordeMarkers.edgeView.style.display = 'none';
        this.debug.el.style.visibility = 'hidden';
        this.syncDebugDumpButton();
        this.applyCinemaWorld(true);
    }

    /** Escape / the topbar ☰ button: open or close the pause menu */
    /** the camera view the controller's stick clicks stand at (index into PAD_VIEWS) */
    private padView = -1;
    /** whether the pause menu was open last frame (its opening focuses Continue for the pad) */
    private padPauseWasOpen = false;
    /** when LB was last pressed (a second press soon after steps on through the views) */
    private padViewAt = 0;

    /** the camera views (behind, left, enemy, right, top): step back / on, or 0 = back to "behind" */
    private padCameraView(step: 1 | -1 | 0): boolean {
        const n = PAD_VIEWS.length;
        this.padView = step === 0 ? 0 : this.padView < 0 ? (step > 0 ? 0 : n - 1) : (this.padView + step + n) % n;
        const view = PAD_VIEWS[this.padView]!;
        this.rig.glideToView({
            heading: view.heading,
            pitch: (view.pitchDeg * Math.PI) / 180,
            zoom: view.zoom === 'max' ? this.rig.maxZoom * 0.8 : view.zoom,
            at: view.centre ? { x: 0, z: 0 } : undefined,
        });
        this.hud.flashCinemaHint(t(`hud:${view.key}`, { defaultValue: view.label }), 1400);
        return true;
    }

    /** the next (or previous) movable pack from the selected one (round and round): selected, the camera on it */
    private padNextPack(step: 1 | -1): boolean {
        return this.padStepThrough(this.placement.ownPacks(), step);
    }

    /** the next (or previous) of your main buildings (the back grips), like padNextPack */
    private padNextBuilding(step: 1 | -1): boolean {
        return this.padStepThrough(this.placement.ownBaseBuildings(), step);
    }

    /**
     * Once the panel shows what the pad just stepped to: the focus onto its first talent not yet
     * bought, else its first other action not yet bought, else its Level / Upgrade button.
     * Tried each frame until the panel is there (a short while at most).
     */
    private padPanelFocusUntil = 0;
    /** the pack / building whose panel the pad last saw open */
    private padPanelUnit: Unit | null = null;
    private padFocusPanel(): void {
        if (this.padPanelFocusUntil === 0) return;
        if (performance.now() > this.padPanelFocusUntil || inputMode() !== 'gamepad') {
            this.padPanelFocusUntil = 0;
            return;
        }
        const done = this.gamepad.focusFirst([
            '.mechili-panel .tech-slots .action-tile:not(.owned):not(.empty)',
            '.mechili-panel .action-row:not(.tech-slots) .action-tile:not(.owned)',
            // (not onto Sell: the next A would take the pack off the board)
            '.mechili-panel .level-actions .action-tile:not(.sell-new)',
        ]);
        if (done) this.padPanelFocusUntil = 0;
    }

    private padStepThrough(packs: Unit[], step: 1 | -1): boolean {
        if (this.phase !== 'build' || this.watching) return false;
        if (packs.length === 0) return false;
        // left to right as the camera sees them (then near to far), so R3 steps right, L3 left
        const right = this.rig.groundRight;
        const fwd = this.rig.groundForward;
        const across = (u: Unit) => u.world.x * right.x + u.world.z * right.z;
        const ahead = (u: Unit) => u.world.x * fwd.x + u.world.z * fwd.z;
        const list = [...packs].sort((a, b) => across(a) - across(b) || ahead(a) - ahead(b) || a.id - b.id);
        const selected = this.placement.selectedUnit;
        let at = selected ? list.indexOf(selected) : -1;
        if (at < 0) {
            // nothing of yours selected: start from the middle of the view
            const mid = this.rig.target.x * right.x + this.rig.target.z * right.z;
            const firstRight = list.findIndex((u) => across(u) > mid);
            at = step > 0 ? (firstRight < 0 ? list.length : firstRight) - 1 : firstRight < 0 ? list.length : firstRight;
        }
        const unit = list[(((at + step) % list.length) + list.length) % list.length]!;
        this.placement.selectUnit(unit);
        this.rig.glideTo(unit.world.x, unit.world.z);
        // the crosshair waits where the camera brings the pack: A picks it up
        this.gamepad.centerCursor();
        // …and the panel's next buy is focused (the D-pad moves on from there, B drops it)
        this.padPanelFocusUntil = performance.now() + 600;
        return true;
    }

    private togglePauseMenu(): void {
        if (this.matchOver || this.suspended || this.outroActive) return;
        this.hud.togglePauseMenu();
        if (this.hud.isPauseMenuOpen()) {
            this.placement.deselect();
            this.selectedActor = null;
            this.armedItem = null;
            this.cancelTacticPlacement();
        }
    }

    /**
     * Solo Escape/☰ menu freezes match clocks (deploy timer, battle sim, FX).
     * Multiplayer and live spectate keep running — peers / host timers don't wait.
     */
    private get soloPaused(): boolean {
        return !this.star && !this.watching && (this.hud.isPauseMenuOpen() || this.benchmarkHold);
    }

    /** mechiliBenchmark() freezes a solo match like the pause menu, minus the
     *  menu, so every step draws the same frame. Ignored in multiplayer. */
    private benchmarkHold = false;

    /** the match-start warm-up has finished — the loop may run (see warmUpForMatchStart) */
    private warmedUp = false;
    /** the editor's side switch: the camera's half turn round the board (see swingCameraHalfTurn) */
    private cameraSwing: { to: RigState; t: number } | null = null;
    /** 0..1 deployment focus shade on the world outside the board (eased) */
    private deployShade = 0;
    /** dev: remember the camera across a reload (see reloadCamera.ts) */
    /** the burning stones still in their buckets, this frame (BattleSim.loadedFireSpots) */
    private readonly loadedFireScratch: Vector3[] = [];
    /** runeIdleFx: each weapon's emission carry-over, and a scratch point */
    private readonly runeIdleAcc = new WeakMap<object, number>();
    private readonly runeIdleAt = new Vector3();
    private readonly onPageHide = () => saveReloadCamera(this.rig.getPose());
    private readonly onWindowResize = () => {
        // the resolution cap depends on the window's size (a bigger window: a lower ratio) —
        // not while a film draws at its own size
        if (!this.filmSized) {
            const dpr = effectiveDpr();
            if (this.renderer.getPixelRatio() !== dpr) this.renderer.setPixelRatio(dpr);
        }
        this.resize(this.wrapper.clientWidth, this.wrapper.clientHeight);
    };
    /** a film draws at its own size (setFilmSize) */
    private filmSized = false;
    private readonly wrapper: HTMLElement;
    private readonly threeCanvas: HTMLCanvasElement;
    private readonly inputDisposers: (() => void)[] = [];
    private battleDown: { x: number; y: number } | null = null;

    private readonly settings: GameSettings;
    /** the board + rules this match starts from (plan §4), null for a normal match */
    private readonly scenario: ScenarioDef | null;
    /** the scenario editor's own matches: editing a draft, or its test battle */
    private readonly editorMode: 'author' | 'test' | null;
    /** an editor match's editing (window, Terrain tool, test strip) — null otherwise */
    private editorSession: EditorSession | null = null;
    /** 3D thumbnails by type id (the roster; the editor adds everything else it lists) */
    private unitIconUrls: Map<string, string> = new Map();
    /** the base buildings standing at their anchors (placed ones of the same types aren't) */
    private readonly baseBuildingUnits = new Set<Unit>();
    /** what this match does each round (plan §5) */
    private readonly rules: MatchRules;
    /** the match roster; localized so MY side always reads 'player' locally */
    private readonly seats: SeatDef[];
    /** the local human's seat id — 0 for every local/classic-net mode; a star
     *  guest's assigned canonical seat can be any index */
    private readonly humanSeat: SeatId;

    constructor(
        private readonly pixiApp: Application,
        threeCanvas: HTMLCanvasElement,
        wrapper: HTMLElement, // #match-ui-root — HUD mount + resize size source
        settingsInput: GameSettings = DEFAULT_SETTINGS,
        /** canonical side: the host is 'a', the guest 'b' — keys card streams & sim ordering */
        private readonly side: 'a' | 'b' = 'a',
        private readonly playerNames: { local: string; opponent: string } = {
            local: 'You',
            opponent: 'AI',
        },
        /** recorded state to rebuild from — reconnect/resync/reload */
        resume: {
            actions: LoggedAction[];
            battleElapsed: number | null;
            local?: boolean;
            /** the exporting side's live build-phase clock — replay always
             *  resets it to a fresh full timer, so it's restored separately */
            phaseRemaining?: number;
            /** battle playback multiplier; omitted on older saves → stay at 1× */
            speedMultiplier?: number;
            /** star guest: the host's seq counters (see the matchCatchUp message) */
            seqs?: number[];
            seal?: Extract<NetMessage, { type: 'matchCatchUp' }>['seal'];
            sealReveal?: { round: number; salt: string };
        } | null = null,
        /** 2v2+ star-topology connection — mutually exclusive with `net`.
         *  `settings.seats` must already be the LOCALIZED roster (via
         *  localizeRoster) by the time this reaches the constructor. */
        private readonly star: StarRole | null = null,
        /** watch mode — see {@link GameReplayOptions} */
        replay: GameReplayOptions | null = null,
        /** spectate mode — see {@link GameSpectateOptions} */
        spectate: GameSpectateOptions | null = null,
        /** fresh match only: hold specialist cards + HUD while the camera
         *  flies in from a wide overlook (menu logo covers the ctor hitch). */
        matchIntro = false,
        /** MMR prefetched on the menu-zoom cover — skips a second lookup. */
        preloadedRosterMmr?: ReadonlyMap<string, number>,
    ) {
        if (!isLevelActive(settingsInput.level)) {
            const wanted = settingsInput.level ? `scenario "${settingsInput.level.id}"` : 'the base game';
            throw new Error(`[game] this match plays ${wanted}, but another level is active — call prepareLevel first`);
        }
        this.watching = (replay !== null && !replay.practice) || spectate !== null;
        this.practiceRound = replay?.practice ? Math.max(1, replay.jumpToRound ?? 1) : null;
        this.watcherName = spectate?.watcherName ?? null;
        this.replayVerify = replay?.verify === true;
        this.replayOriginalMode = replay?.mode ?? null;
        this.replayExpected = replay?.expected ?? null;
        // the field initializer above hardcodes SPEED_STEPS's index of 1 —
        // REPLAY_SPEED_STEPS has 1 at a different position, so correct it
        // now that `watching` (and therefore `speedSteps`) is known
        if (this.watching) this.speedIndex = this.speedSteps.indexOf(1);
        // dev-only cross-client debug bus: "host" here means "where
        // SpectatorHub lives" — classic 1v1's side 'a', or a star host.
        // A spectator is never the host and never streams anywhere else.
        this.debugLog = new DebugLog(
            spectate ? 'spectator' : star ? (star.role === 'host' ? 'host' : 'star-guest') : side === 'a' ? 'host' : 'guest',
            spectate ? spectate.watcherName : playerNames.local,
            spectate ? false : star ? star.role === 'host' : side === 'a',
            debugEnabled(),
        );
        this.debugLog.onThresholdReached = () => this.sendDebugBatch();
        // console-callable dump of the aggregated cross-client timeline —
        // only meaningful wherever SpectatorHub/the aggregator actually
        // lives (this "host"); a guest/star-guest/spectator only ever holds
        // its OWN unaggregated events, so exposing this there would be
        // misleading (looks complete, isn't)
        if (this.debugLog.enabled && this.debugLog.isHost) {
            const debugWindow = window as unknown as {
                mechiliDebugDump?: (opts?: {
                    clientId?: string;
                    category?: string;
                    sinceMs?: number;
                    verbose?: boolean;
                }) => string;
                mechiliDebugClear?: () => void;
            };
            debugWindow.mechiliDebugDump = (opts) => this.debugLog.dump(opts);
            debugWindow.mechiliDebugClear = () => this.debugLog.clear();
        }
        // always available: read-only look at this round's horde camps
        (window as unknown as { mechiliHorde?: () => unknown }).mechiliHorde = () => this.hordeDebugInfo();
        // dev server (or ?mechiliTest): the running match, for scripted checks (the tutorial walkthrough test)
        if (scriptable()) (window as unknown as { mechiliGame?: Game }).mechiliGame = this;
        // console-callable graphics benchmark: mechiliBenchmark() or mechiliBenchmark({ stepMs: 3000 })
        (window as unknown as { mechiliBenchmark?: (opts?: BenchmarkOptions) => Promise<unknown> }).mechiliBenchmark =
            (opts) => {
                const benchBreakdown = (opts as { breakdown?: boolean | 'ground' } | undefined)?.breakdown;
                if (this.star) console.warn('mechiliBenchmark: multiplayer match keeps running — numbers drift with the battle');
                return runBenchmark({
                    ...opts,
                    hold: (on) => {
                        this.benchmarkHold = on;
                    },
                    // mechiliBenchmark({ breakdown: true }): the Medium scenery, part by part;
                    // { breakdown: 'ground' }: the board ground shader, feature by feature
                    breakdown: benchBreakdown === 'ground' ? this.benchGroundKnockouts() : benchBreakdown ? this.benchKnockouts() : undefined,
                });
            };
        this.settings = normalizeGameSettings(settingsInput);
        // combat SFX read unit sound sizes from the definitions this match plays
        setAudioUnitTypes(this.types);
        this.scenario = this.resolveScenario();
        this.rules = resolveMatchRules(this.settings, this.scenario);
        const scenarioMode = this.settings.scenario?.mode;
        this.editorMode = scenarioMode === 'author' || scenarioMode === 'test' ? scenarioMode : null;
        const settings = this.settings;
        // every diagnostics report of this match (errors too) is filed under it on the server
        setDiagnosticsMatch({
            seed: settings.seed,
            role: spectate ? 'spectator' : star ? (star.role === 'host' ? 'host' : 'guest') : 'local',
            name: spectate ? spectate.watcherName : playerNames.local,
        });
        this.wrapper = wrapper;
        this.threeCanvas = threeCanvas;
        // canonical colors first — units, overlays and HUD CSS all read them
        assignTeamColors(side);
        // the islands are no ground for the horde's forest camps or the Year's siege: standard there
        const terrainShape =
            settings.terrainShape === 'islands' && (hordeEnabled(settings) || isSiege(settings)) ? 'standard' : settings.terrainShape;
        this.map = new BattleMap(settings.map, terrainShape, isSiege(settings));
        // a static map replaces the procedural relief before anything reads it
        // (ground mesh, deploy grid, sim): a scenario's own terrain (packaged,
        // or the editor's draft), else a bundled map main loaded beforehand
        const scenarioTerrain = this.editorMode
            ? draftTerrain()
            : this.settings.scenario?.mode === 'play'
              ? packagedTerrain(this.playedScenarioId())
              : packagedTerrain(this.settings.terrainOf);
        if (scenarioTerrain || settings.landscape) {
            const data = scenarioTerrain ?? loadedLandscape(settings.landscape!);
            const label = scenarioTerrain ? 'the scenario terrain' : `"${settings.landscape}"`;
            if (data && landscapeFits(data, this.map)) {
                this.landscape = data;
                this.map.setReliefOverride(landscapeBoardSampler(data));
            } else {
                console.warn(
                    data
                        ? `[landscape] ${label} is made for a ${data.map.cols}×${data.map.rows} board — playing the procedural terrain`
                        : `[landscape] ${label} is not loaded — playing the procedural terrain`,
                );
            }
        } else if (tutorialId(settings) === TUTORIAL_1_ID) {
            // Small right-side knoll for the height lesson (visible whole match).
            this.map.setReliefOverride((x, z) => tutorial1HeightAt(this.map, x, z));
        } else if (tutorialId(settings) === TUTORIAL_5_ID) {
            // Asymmetric slope for the Terrain height lesson.
            this.map.setReliefOverride((x, z) => tutorial5HeightAt(this.map, x, z));
        }
        // sized to THIS match's board — a hardcoded default here silently
        // drops every oil/acid/fire effect placed outside the standard
        // map's extent on any non-standard map (horde's belt, duo's width)
        this.oilField = new HazardField(settings.map);
        this.oilBaseline = new HazardField(settings.map);
        // one SHARED board for both peers: the guest owns the far half and
        // only its camera differs — no coordinates are ever mirrored
        this.map.ownAtFar = side === 'b';
        // Canonical roster, same convention as a star room's
        // CanonicalSeatDef: host is always side 'a'/seat 0, guest is always
        // side 'b'/seat 1, on every client — both clients can reconstruct
        // the identical roster locally (each already knows `side` and both
        // names) without a wire handshake for it. `localizeRoster` then
        // relabels it to THIS client's own "player = mine" view, same as
        // star mode. Solo/AI play (`side` defaults to 'a') gets the exact
        // same seat 0/1 split as before, just also side-tagged.
        const humanSeat = star?.mySeat ?? replay?.seat ?? (side === 'a' ? 0 : 1);
        // a replay from another seat's eyes: its side becomes "player"
        const perspective = replay?.seat !== undefined && settings.seats ? settings.seats[replay.seat] : undefined;
        const baseSeats =
            (perspective && settings.seats!.map((s) => ({ ...s, team: s.side === perspective.side ? ('player' as const) : ('enemy' as const) }))) ??
            settings.seats ??
            localizeRoster(
                canonicalClassicSeats(
                    side === 'a' ? this.playerNames.local : this.playerNames.opponent,
                    side === 'a' ? this.playerNames.opponent : this.playerNames.local,
                ),
                side,
            );
        // Local custom face: fill in if the wire/roster didn't already carry one.
        const localAvatar = getAvatarDataUrl();
        // Same treatment for this player's talent picks (PROGRESSION_PLAN.md
        // §1d): a NETWORKED roster always carries every seat's loadout (the
        // host normalizes one onto each entry at join), so this fill-in only
        // ever fires for local play — where there is no wire to disagree
        // with. Never overwrite a loadout the roster already carried, or a
        // guest would silently play a different build than its peers think.
        const localLoadout = activeLoadout();
        this.seats = baseSeats.map((s, i) => {
            if (i === humanSeat) {
                let out = s;
                if (!out.avatar && localAvatar) out = { ...out, avatar: localAvatar };
                if (!out.loadout) out = { ...out, loadout: localLoadout };
                // the sandbox teaches any talent a unit has, not only the player's picks;
                // a scenario may open, fix or narrow the player's loadout
                if (this.editorMode === 'author') out = { ...out, loadout: openLoadout(this.types) };
                else if (this.scenario) out = { ...out, loadout: scenarioLoadout(this.rules.loadout, out.loadout, this.types) };
                return out;
            }
            // Every OTHER seat must already carry a loadout by now — a
            // networked roster always does (the host puts one on each entry,
            // AI seats included, before starSetup goes out). Only a purely
            // local roster can reach here without one: solo 1v1's opponent,
            // whose seat `canonicalClassicSeats` marks 'human' even though
            // AiOpponent drives it, and any local duo AI ally. Rolling it
            // here is safe precisely because there is no peer to disagree
            // with — and it lands in `this.seats`, so exportReplay captures
            // the actual values rather than leaving a replay to re-roll.
            if (!s.loadout) return { ...s, loadout: randomLoadout() };
            return s;
        });
        // a level's talents count whatever the seat's loadout says: the scene gives them to the side
        // (applyScenario), and a talent outside the loadout is owned but does nothing — the enemy's
        // loadout is rolled at random, so they used to come and go with every reload
        const sceneTechs = this.scenario?.scene.techs;
        if (this.editorMode === 'author') {
            // the editor swaps the sides without a reload: either side may be taught anything
            const open = openLoadout(this.types);
            this.seats = this.seats.map((s) => ({ ...s, loadout: open }));
        } else if (sceneTechs) {
            this.seats = this.seats.map((s) => {
                const given = s.team === 'player' || s.team === 'enemy' ? sceneTechs[s.team] : undefined;
                if (!given || Object.keys(given).length === 0) return s;
                const techs: Record<string, readonly string[]> = { ...(s.loadout?.techs ?? {}) };
                for (const [typeId, ids] of Object.entries(given)) {
                    const type = this.types.byId(typeId);
                    if (!type) continue;
                    const own = selectedTechIds(type, this.types, s.loadout);
                    techs[typeId] = [...own, ...ids.filter((id) => !own.includes(id))];
                }
                return { ...s, loadout: { ...s.loadout, techs } };
            });
        }
        // an AI opponent's name shows its strength ("Foe Hard") — at display (ownerName), never
        // baked into the seat's name, which goes out to rejoining seats and spectators. Seats AI
        // from the start only (not a tutorial's or an authored level's); solo play drives the
        // enemy seat by AI even though its roster entry says 'human'.
        if (!this.scenario && !isTutorial(settings)) {
            const soloEnemy = star ? -1 : primarySeatOf(this.seats, 'enemy');
            this.seats.forEach((s, i) => {
                if (i === humanSeat || (s.controller !== 'ai' && i !== soloEnemy)) return;
                const difficulty = s.aiDifficulty ?? this.rules.aiDifficulty ?? DEFAULT_AI_DIFFICULTY;
                this.aiStrengthLabels.set(i, t(`menu:aiDifficulty.${difficulty}`));
            });
        }
        if (preloadedRosterMmr) {
            for (const [name, mmr] of preloadedRosterMmr) this.rosterMmr.set(name, mmr);
            this.rosterProfilesLoaded = true;
        }
        this.humanSeat = humanSeat;
        this.economy = new Economy(
            settings.economy,
            this.seats.length,
            settings.moneyFactor,
            settings.startMoney,
        );
        this.recruitLevel = this.seats.map(() => 1);
        this.unitLevel = this.seats.map(() => 1);
        this.packSize = this.seats.map(() => settings.packSize.start);
        this.creditUsed = this.seats.map(() => false);
        this.creditDebt = this.seats.map(() => false);
        this.starterPicked = this.seats.map(() => false);
        this.itemInventory = this.seats.map(() => []);
        this.tacticInventory = this.seats.map(() => []);
        this.roundCardTaken = this.seats.map(() => false);
        this.speciality = this.seats.map(() => null);
        this.commander = this.seats.map(() => null);
        this.flankSpawnMult = this.seats.map(() => 1);
        this.techTree = new TechTree(this.seats.length, this.types);
        this.forgeSlots.player = emptyForgeSlots(
            forgeTeamCapacity(seatIdsOf(this.seats, 'player').length),
        );
        this.forgeSlots.enemy = emptyForgeSlots(
            forgeTeamCapacity(seatIdsOf(this.seats, 'enemy').length),
        );
        // starts at 0: each seat's own card ADDS its own startingHp in
        // chooseCard (additive, so it's safe regardless of which seat's
        // pick a client applies first). Explicitly sized to the roster's
        // real side count (not just "however far the playerHp/enemyHp
        // setters happen to have written") so the enemyHp getter's "sum
        // every other side" loop sees every side from the start, even
        // ones nothing has assigned to yet. Peak grows with grants (see
        // playerHp/enemyHp setters) so the HUD bar max survives reconnect.
        const sides = sideCount(this.seats);
        this.hp = new Array(sides).fill(0);
        this.hpPeak = new Array(sides).fill(0);
        // Prefer the boot-warmed GL context so flame/projectile programs survive;
        // fall back to a fresh renderer after return-to-menu (new canvas).
        this.renderer =
            takePrewarmedRenderer() ??
            new WebGLRenderer({
                canvas: threeCanvas,
                antialias: prefs().antialias,
                // mobile Safari kills tabs that push the GPU too hard — prefer the
                // efficient tier there; desktops ignore or barely notice this hint
                powerPreference: touchFirstDevice() ? 'low-power' : 'default',
            });
        // (the debug overlay's graphics memory estimate; a no-op for the prewarmed one, tracked already)
        trackGpuMemory(this.renderer.getContext() as WebGL2RenderingContext);
        this.renderer.outputColorSpace = SRGBColorSpace;
        // renderer.info adds up every pass of a frame; renderFrame resets it once per frame
        // (by default each render() call resets it, so the stats showed only the post quad)
        this.renderer.info.autoReset = false;
        this.renderer.toneMapping = ACESFilmicToneMapping;
        // Slightly above 1 so the denser grass normals/albedo still read under ACES
        this.renderer.toneMappingExposure = touchFirstDevice() ? 1.0 : 1.08;
        this.renderer.setPixelRatio(effectiveDpr());
        this.postFx = new PostFx(this.renderer, this.scene, this.rig.camera);

        this.scene.background = new Color(THEME.sky);
        // scenery 'off' plays without any fog or weather
        this.scene.fog = sceneryWeatherFx() ? new Fog(THEME.sky, THEME.fogNear, THEME.fogFar) : null;
        // ground-mist strength for the current scenery tier (baked into the
        // fog shader chunk before the first material compiles)
        this.heightMistBase = sceneryHeightFog();
        this.applyHeightMistStrength();

        // PBR environment: metallic (Tripo) models render near-black with nothing
        // to reflect, so give the scene a neutral image-based light. Kept subtle so
        // it lifts the metals without washing out the tuned direct-light look.
        const pmrem = new PMREMGenerator(this.renderer);
        this.scene.environment = pmrem.fromScene(new RoomEnvironment(), 0.04, 0.1, 100, { size: SKY_LIGHT_SIZE }).texture;
        this.scene.environmentIntensity = 0.55;
        pmrem.dispose();

        const hemi = new HemisphereLight(THEME.hemiSky, THEME.hemiGround, THEME.hemiIntensity);
        this.scene.add(hemi);
        const sun = new DirectionalLight(THEME.sun, THEME.sunIntensity);
        sun.position.set(120, 160, 80);
        // a bit stronger than the Three default (1) so packs/towers read clearly on the grass
        sun.shadow.intensity = 1.55;
        // Large square frustum past the near forest. A board-tight box (±half+40)
        // reads as a rotating "cube shadow" when the sun lerps during season/time.
        const shadowExtent = Math.max(this.map.halfW, this.map.halfH) + 280;
        sun.shadow.camera.left = -shadowExtent;
        sun.shadow.camera.right = shadowExtent;
        sun.shadow.camera.top = shadowExtent;
        sun.shadow.camera.bottom = -shadowExtent;
        sun.shadow.camera.near = 10;
        sun.shadow.camera.far = 720;
        sun.shadow.camera.updateProjectionMatrix();
        this.scene.add(sun);

        this.sun = sun;
        this.hemi = hemi;
        this.blobShadows = new BlobShadows(this.scene);
        skipEmptyDraws(this.renderer);
        bakeSlopeNoise(this.renderer);
        this.groundMesh = this.map.createMesh();
        this.scene.add(this.groundMesh);
        // the match seed shapes the mountains too (same on every peer, and in the replay)
        this.seed = settings.seed ?? (Math.random() * 0x7fffffff) | 0;
        this.scenery = new Scenery(this.map, this.seed, this.landscape);
        this.scene.add(this.scenery.group);
        this.inputDisposers.push(onPrefsChange(() => this.applyPrefs()));
        this.rallyVisuals = new RallyVisuals(this.scene, this.map);
        this.spellVisuals = new SpellVisuals(this.scene, this.types);
        this.gridOverlay = this.map.createOverlayMesh(seatLane(this.seats, this.humanSeat));
        this.scene.add(this.gridOverlay);
        this.projectileRenderer = new ProjectileRenderer(this.scene);
        this.stuckBolts = new StuckBoltRenderer(this.scene);
        this.stoneChips = new StoneChipRenderer(this.scene);
        this.particles = new Particles(this.scene);
        this.healFx = new HealFx(this.scene);
        this.birds = new BirdFlocks(this.scene);
        this.fireFx = new FireFx(this.particles, this.scene);
        this.acidFx = new AcidFx(this.scene);
        this.acidFx.setQuality(prefs().fireVfx);
        this.map.setFireCharcoalGround(fireUsesTongues(prefs().fireVfx));
        this.map.setFirePatches(true, fireGroundPatchesFine(prefs().fireVfx), prefs().fireVfx === 'ultra');
        this.towerDebuffFx = new TowerDebuffFx(this.scene, this.particles, this.map.halfW, this.map.halfH);
        this.collapseFx = new StrongholdCollapseFx(this.scene, this.particles);
        this.hammerFx = new HammerFx(this.scene);
        this.meteorFx = new MeteorFx(this.scene);
        this.cloudFx = new CloudFx(this.scene);
        this.dragonFx = new DragonFx(this.scene);
        // a hex breath crackles with the storm's lightning (the same little bolts as a hexing stone's trail)
        this.dragonFx.onHexArc = (ax, ay, az, bx, by, bz, size) => {
            if (this.sim) this.cloudFx.arc(ax, ay, az, bx, by, bz, size, this.sim.renderElapsed);
        };
        this.dragonFx.onSpray = (element, x, y, z, vx, vy, vz, size, life) => {
            (element === 'frost' ? this.iceTrailFx : this.acidSprayFx).emit(x, y, z, vx, vy, vz, size, life);
        };
        this.dragonFx.onHexBolt = (ax, ay, az, bx, by, bz) => {
            if (this.sim) this.cloudFx.streamBolt(ax, ay, az, bx, by, bz, this.sim.renderElapsed);
        };
        this.buildingHazardFx = new BuildingHazardFx(this.particles, this.fireFx, this.stoneChips);
        setRubbleSource((x, z) => this.rubbleSource(x, z));
        setBreakupDust((x, y, z, size) => {
            const own = rubbleSourceAt(x, z);
            this.particles.burst(x, y, z, { count: Math.round(3 + size * 2), color: own?.dust ?? 0x9a938a, speed: 3 + size, life: 1.4, up: 2.5, blood: true });
            this.particles.burst(x, y + 0.5, z, { count: Math.round(2 + size), color: own?.dustDark ?? 0x6a655c, speed: 2 + size * 0.6, life: 1.8, up: 3.5, blood: true });
        });
        this.conversionFx = new ConversionFx(this.scene);
        this.iceBlocks = new IceBlocks(this.scene);
        this.iceTrailFx = new IceTrailFx(this.scene);
        this.acidSprayFx = new IceTrailFx(this.scene, 'acid');
        // a thawing block bursts into ice splinters and a puff of frost
        this.iceBlocks.onShatter = (x, y, z, r, h) => {
            this.particles.burst(x, y + h * 0.5, z, { count: Math.round(8 + r * 6), color: 0xdff2ff, speed: 3 + r, life: 0.55, up: 2.2, spread: 1 });
            this.particles.burst(x, y + 0.3, z, { count: 6, color: 0xffffff, speed: 1.2 + r * 0.4, life: 0.8, up: 0.6, spread: 1 });
        };
        this.syncPostFx();
        this.oilDripFx = new OilDripFx(this.scene);
        this.hordeMarkers = new HordeMarkers(this.scene);
        this.strongholdCommanders = new StrongholdCommanders(this.scene);
        this.oilVisuals = new OilVisuals(this.scene, this.map);
        this.unitInstances = new UnitInstanceRenderer(this.scene);
        setUnitInstanceRenderer(this.unitInstances);
        this.wallBatches = new WallBatches(this.scene);
        setWallBatches(this.wallBatches);
        this.applyShadowQuality();
        this.overlays = new BattleOverlays(this.scene, this.overlaysHost());
        this.selectionInfo = new SelectionInfoBuilder(this.selectionInfoHost());
        this.hudViews = new HudViews(this.hudViewsHost());

        // input listens on the Pixi canvas — it's the top-most surface
        const surface = pixiApp.canvas;
        // keep the camera target well inside the field so the view never leaves the map —
        // horde mode widens this so the player can pan out far enough to see the wave
        // approaching through the forest ring (see spawnHordeWave)
        // the scenario editor places horde packs out there too
        // the scenario editor (its Terrain tool): free pan to the crest + 4× zoom-out
        const terrainEdit = this.editorMode === 'author';
        const hordeReach =
            !terrainEdit &&
            (hordeEnabled(this.settings) || this.editorMode || this.scenario?.scene.units.some((u) => u.team === 'horde'))
                ? HORDE_RING_NEAR + HORDE_RING_SPAN
                : 0;
        if (terrainEdit) {
            this.rig.setBounds(this.map.halfW + this.scenery.outerReach, this.map.halfH + this.scenery.outerReach);
            this.rig.fitMap(this.map.width, this.map.height, sceneryCameraFar(), 4);
        } else {
            this.rig.setBounds(this.map.halfW - 8 + hordeReach, this.map.halfH - 16 + hordeReach);
            this.rig.fitMap(this.map.width, this.map.height, sceneryCameraFar());
            // a replay may be seen from further out: its Field camera holds the whole board
            if (this.watching && replay) this.rig.maxZoom *= 1.6;
        }
        // open centered on the player's own zone (where the starting army
        // stands) — the far-side owner looks at the shared board rotated 180°
        // (a test battle: from behind the side that was being built)
        const nearSide = side === 'a' && !(this.editorMode === 'test' && testedSide() === 'enemy');
        this.rig.setBaseHeading(nearSide ? 0 : Math.PI);
        const ownZoneZ =
            (this.map.halfH - (this.map.size.rimCells + this.map.size.zoneRows / 2) * CELL) *
            (nearSide ? 1 : -1);
        this.rig.startAt(0, ownZoneZ, PLAY_START_ZOOM);
        // dev: a reload comes back to the camera it left (the intro flies there)
        const reloadPose = import.meta.env.DEV ? takeReloadCamera() : null;
        if (reloadPose) this.rig.setPose(reloadPose);
        // the editor's Test battle opens on the camera the editor had
        const handOff = takeCameraHandOff();
        // (the editor draws the side being built near: testing the enemy, its board is the real
        // one turned half round, so the pose turns with it — the same picture)
        if (handOff && this.editorMode === 'test') {
            const turn = nearSide ? null : handOff.heading + Math.PI;
            this.rig.setPose(
                turn === null
                    ? handOff
                    : { ...handOff, x: -handOff.x, z: -handOff.z, heading: turn - Math.round(turn / (Math.PI * 2)) * Math.PI * 2 },
            );
        }
        if (matchIntro) {
            const play = this.rig.getPose();
            this.introTo = play;
            this.introFrom = {
                ...play,
                zoom: Math.min(this.rig.maxZoom, MATCH_INTRO_ZOOM),
                pitch: MATCH_INTRO_PITCH,
            };
            this.rig.setPose(this.introFrom);
        }
        this.controls = new CameraControls(this.rig, surface);
        this.controls.smoothing = CAMERA_SMOOTHING_TUNING[prefs().cameraSmoothing];
        if (matchIntro) this.controls.enabled = false;
        // edge scrolling is hover-based and has no touch equivalent
        const syncEdgeScroll = () => {
            this.controls.edgeScroll = inputMode() !== 'touch';
        };
        syncEdgeScroll();
        this.inputDisposers.push(onInputModeChange(syncEdgeScroll));
        this.rig.floorAt = worldHeightAt; // camera never dives into terrain
        installScreenShake(this.rig.camera, () => this.rig.target);
        this.hpDrawFx = new HpDrawFx(this.scene);
        this.placement = new PlacementController(this.rig, this.map, this.economy, this.scene, surface, this.types);
        this.placement.rallyMarks = () => this.rallyMarks();
        this.wallJoins = new WallJoins(this.map);
        this.placement.hasTech = (seat, typeId, techId) => this.unitHasTech(seat, typeId, techId);
        // spectator watching a LIVE match (not a replay, which has no
        // "vision" concept — it's a neutral post-hoc view of everything):
        // neither side is "mine", so both are fogged symmetrically from the
        // start (empty = no live grants yet, battle-vision default). Kept in
        // sync with the host's actual grants via 'visionUpdate' messages —
        // see onSpectateMessage.
        if (spectate) this.placement.spectatorLiveSeats = new Set();
        this.bindLandscapeHeights();
        // one-finger drags aim the carried ghost/tactic instead of panning
        this.controls.suppressTouchPan = () => this.placement.pointerCarries;
        // gamepad: virtual cursor over the same click pipeline (Halo Wars style)
        this.gamepad = new GamepadCursor(surface, this.rig);
        if (matchIntro) this.gamepad.enabled = false;
        this.gamepad.onActivity = () => noteGamepadActivity();
        // one left click / A on a pack selects and picks it up (a right click only selects)
        // (Settings → Input: 'classic' keeps the two clicks, 'mixed' keeps them for buildings)
        // (the editor and its test battles have their own: Move a pack (Editor))
        const pickup = () => (this.editorMode ? prefs().packPickupEditor : prefs().packPickup);
        this.placement.selectPicksUp = (unit) => {
            const mode = pickup();
            return inputMode() !== 'touch' && (mode === 'fast' || (mode === 'mixed' && !unit.type.structure));
        };
        this.placement.pickUpNeedsTwoClicks = (unit) => inputMode() !== 'touch' && pickup() === 'mixed' && !!unit.type.structure;
        this.gamepad.onRotate = () => this.placement.rotateSelected();
        this.gamepad.onMenu = () => this.togglePauseMenu();
        // Y held: End deployment (the editor's Test battle) — as its button
        this.gamepad.onEndDeploy = () => this.hud.onEndDeployment?.();
        // the D-pad's first step with nothing focused: right into the shop (its unlock tile first),
        // left onto the detail page or the spells, up onto End deployment; down does nothing yet
        // — with a menu or dialog up (pause, defeat/victory, cards …) any arrow lands on its first
        // button, and from there they step over its buttons
        const hudEntries = {
            right: ['.shop-tile.unlock', focusablesIn('.mechili-shop-col')],
            left: [focusablesIn('.mechili-panel'), focusablesIn('.mechili-sidebar.left')],
            up: ['.end-deploy:not(.end-replay)'],
        };
        this.gamepad.focusStart = () => {
            const menu = this.padMenu();
            if (!menu) return hudEntries;
            const inMenu = [focusablesIn(menu)];
            return { up: inMenu, down: inMenu, left: inMenu, right: inMenu };
        };
        // stick clicks: the next of your packs to the left / right
        // (in the battle: previous / next camera view)
        // (in the battle: slower / faster)
        this.gamepad.onPrevPack = () => this.padNextPack(-1) || this.padSpeed(-1);
        this.gamepad.onNextPack = () => this.padNextPack(1) || this.padSpeed(1);
        // back grips (Steam Controller / Deck): the previous / next of your main buildings
        this.gamepad.onPrevBuilding = () => this.padNextBuilding(-1);
        this.gamepad.onNextBuilding = () => this.padNextBuilding(1);
        // LB: from behind again; pressed again within a moment, on through the views
        // LB / a tap on RB: the view turns a quarter left / right
        this.gamepad.onViewButton = (step) => this.rig.rotate((step * Math.PI) / 2);
        // (parked — the camera views will likely move to other buttons:
        // this.gamepad.onViewButton = (step) => {
        //     const now = performance.now();
        //     const again = now - this.padViewAt < PAD_VIEW_AGAIN_MS;
        //     this.padViewAt = now;
        //     if (again) this.padCameraView(step);
        //     else this.padCameraView(0);
        // };
        // keeps the parked views compiling until they get their buttons
        void [PAD_VIEW_AGAIN_MS, this.padViewAt, this.padCameraView];
        this.gamepad.onTextField = (el) => openPadKeyboard(el);
        this.padHints = new GamepadHints(surface.parentElement ?? document.body);
        this.gamepad.onCancelHold = () => this.placement.cancelWallLine();
        this.gamepad.onCancel = () => {
            if (this.cancelTacticPlacement() || this.placement.cancelWallLine()) return;
            // on a pack: select it without picking it up (the left click picks it up)
            if (this.phase === 'build' && !this.watching && this.placement.selectOnlyAtPointer()) return;
            this.placement.deselect();
            this.selectedActor = null;
            this.armedItem = null;
        };
        this.weather = sceneryWeatherFx()
            ? this.scenery.createWeather(
                  this.scene,
                  sun,
                  hemi,
                  this.renderer,
                  seedFrom(this.seed, 'weather'),
                  this.effectToggles,
              )
            : null;
        this.scenery.attachSun(sun);
        // the card pick (round 0) already in round 1's season, not the default spring
        this.applyRoundScene(1, true);
        this.rngAi = mulberry32(seedFrom(this.seed, 'ai'));
        // specialist streams are keyed by canonical side (different draws)
        this.rngCards = {
            player: mulberry32(seedFrom(this.seed, `cards-${side}`)),
            enemy: mulberry32(seedFrom(this.seed, `cards-${side === 'a' ? 'b' : 'a'}`)),
        };
        // Siege: the attacker buys one more pack a round (in place of most of the walls' worth in money)
        const siegeAttacker = isSiege(settings) ? this.yearAttackerTeam() : null;
        this.deployState = {
            limit: this.seats.map(
                (def) => settings.deploy.unitsPerRound + (def.team === siegeAttacker ? SIEGE_ATTACKER_EXTRA_BUYS : 0),
            ),
            extra: this.seats.map(() => 0),
            used: this.seats.map(() => 0),
            extrasSpent: this.seats.map(() => 0),
            runesBought: this.seats.map(() => 0),
        };
        this.sellState = { owned: this.seats.map(() => false), used: this.seats.map(() => 0) };
        this.rallyRouteBought = this.seats.map(() => 0);
        this.forgeSpellOwned = this.seats.map(() => []);
        this.movePackOwned = this.seats.map(() => false);
        this.boostState = { attack: this.seats.map(() => 0), hp: this.seats.map(() => 0) };
        this.runeWorks = {
            slots: this.seats.map(() => this.freshRuneWorks().slots),
            picks: this.seats.map(() => this.freshRuneWorks().picks),
            levels: this.seats.map(() => 1),
        };
        this.roundBoosts = { range: this.seats.map(() => false), speed: this.seats.map(() => false) };
        this.unlockedUnits = this.seats.map(() => []);
        this.secretUnits = this.seats.map(() => false);
        this.unlockUsedThisRound = this.seats.map(() => false);
        // Siege: attacker seats get two free Rally Route charges (same as
        // card-granted one-shots — Tent buy slots stay separate, up to 2 more).
        if (isSiege(settings)) {
            const attacker = this.yearAttackerTeam();
            for (let seat = 0; seat < this.seats.length; seat++) {
                if (this.seats[seat]!.team === attacker) {
                    this.tacticInventory[seat]!.push(RALLY_ROUTE_ID, RALLY_ROUTE_ID);
                }
            }
        }
        this.placement.roster = this.seats;
        this.placement.loadElement = (u) => {
            // runes (UnitType.breath, as the dragon's): the last socketed element rune
            if (u.type.breath) {
                const b = breathOf(u.type, u.items);
                return b?.frost ? 'frost' : b?.acid ? 'acid' : b?.hex ? 'hex' : b?.fire ? 'fire' : null;
            }
            const fire = resolveFireProfile(u.type, u.seat, (seat, typeId, techId) => this.unitHasTech(seat, typeId, techId), this.types, this.loadoutOf(u.seat));
            return fire?.burn || fire?.ground ? 'fire' : null;
        };
        this.placement.carriesLadder = (u) => ladderReach(u, (seat, typeId, techId) => this.unitHasTech(seat, typeId, techId), this.types) > 0;
        this.hpBars.roster = this.seats;
        this.conversionFx.roster = this.seats;
        // Before the dispatcher: its forgeSpellsOf closure narrows the shelf
        // per lesson round, so the runtime has to exist by the time it runs.
        this.tutorial = isTutorial(settings) ? new TutorialRuntime(this.tutorialHost()) : null;
        this.dispatcher = new ActionDispatcher(this.actionContext(settings));
        if (this.watching || this.practiceRound !== null) {
            // every seat's actions come from the replay log — no AI, no
            // human input, on any seat (same no-op used for a star guest,
            // which already never runs local AI or accepts local input)
            this.opponent = new NetworkOpponent();
        } else if (this.star) {
            // star mode: every AI-controlled seat runs uniformly via extraAis
            // (no "primary enemy" concept — could be 1 or 2 enemy seats).
            // Only the HOST ever runs AI locally; a guest's `this.opponent`
            // stays a no-op placeholder, and its extraAis stays empty —
            // every seat's actions (AI or human) arrive over the wire.
            // (a hostless match hands its AI seats to one player, see runsAi)
            this.opponent = new NetworkOpponent();
            // that player comes back every round: each time, other draws
            const visit = this.star.role === 'guest' ? `-${resume?.actions.length ?? 0}` : '';
            for (let seat = 0; seat < this.seats.length; seat++) {
                const def = this.seats[seat]!;
                if (def.controller !== 'ai' || !this.runsAi(seat)) continue;
                const rng = mulberry32(seedFrom(this.seed, `ai-${seat}${visit}`));
                this.extraAis.push({ ai: new AiOpponent(def.team, seat, this.aiCtxFor(rng, seat)), rng, team: def.team, seat });
            }
        } else {
            const enemySeat = primarySeatOf(this.seats, 'enemy');
            const lessonId = tutorialId(this.settings);
            this.opponent =
                lessonId != null
                    ? new TutorialAi('enemy', enemySeat, lessonId, this.aiCtxFor(this.rngAi, enemySeat))
                    : new AiOpponent('enemy', enemySeat, this.aiCtxFor(this.rngAi, enemySeat));
            // local duo modes: every further AI seat gets its own brain and rng stream
            for (let seat = 0; seat < this.seats.length; seat++) {
                const def = this.seats[seat]!;
                if (def.controller !== 'ai' || seat === primarySeatOf(this.seats, 'enemy')) continue;
                const rng = mulberry32(seedFrom(this.seed, `ai-${seat}`));
                this.extraAis.push({ ai: new AiOpponent(def.team, seat, this.aiCtxFor(rng, seat)), rng, team: def.team, seat });
            }
        }
        this.placement.localSeat = this.humanSeat;
        this.placement.dispatch = (action) => this.dispatchPlayer(action);
        this.placement.canBuyAnother = (type) => this.canStartExtra(type);
        this.placement.buyableCount = (type) => {
            if (!this.canStartExtra(type)) return 0;
            const left = this.settings.deploy.extrasBudgetPerRound - this.deployState.extrasSpent[this.humanSeat]!;
            const cost = this.economy.costOf(type);
            const paid = cost > 0 ? Math.floor(Math.min(left, this.economy.balance(this.humanSeat)) / cost) : Infinity;
            return Math.min(paid, this.dispatcher.buysLeft(this.humanSeat, type));
        };
        this.placement.roundLimit = (type) => {
            const left = this.dispatcher.buysLeft(this.humanSeat, type);
            return type.maxPerRound === undefined || left === Infinity ? null : { used: type.maxPerRound - left, max: type.maxPerRound };
        };
        this.placement.dispatchBatch = (actions) => {
            // unique among the log's entries: a batch still in it started at a shorter log
            const batch = this.dispatcher.length + 1;
            return actions.filter((action) => this.dispatchPlayer({ ...action, batch })).length;
        };
        // a carried wall snapping onto an open end of another; a drawn line growing or shrinking
        this.placement.onWallSnap = () => audio.playUi('ui_click');
        // gold pulse under packs whose next level is buyable right now.
        // canLevel gates on playerCanAct, which is unconditionally false
        // while watching (this.watching — replay OR spectate) OR once WE'VE
        // locked in (seatReady[humanSeat]) — neither case means the arrow
        // itself should disappear, since it's purely informational ("this
        // pack could level up"), not an action button; the actual level-up
        // purchase stays correctly blocked elsewhere via playerCanAct.
        // Route both cases through the gate-free packUpgradeReady directly
        // so arrows for both sides keep showing until battle actually
        // starts (placement.enabled=false there hides them like everything
        // else). Checked per-call (not once at assignment) since
        // seatReady flips mid-round, unlike `watching`.
        this.placement.levelReady = (unit) =>
            this.watching || this.seatReady[this.humanSeat]
                ? this.packUpgradeReady(unit, unit.level, unit.xp)
                : this.canLevel(unit);
        // freeze upgrade-arrow intel at phase start (survives enemy leveling mid-deploy)
        this.placement.upgradeReadyAtCapture = (unit) => this.packUpgradeReady(unit, unit.level, unit.xp);
        // world tech icons — phase-start intel while fogged, live after reveal
        this.placement.ownedTechIcons = (unit) => {
            if (unit.type.structure) return [];
            const selected = techsForUnit(unit.type, this.types, this.loadoutOf(unit.seat));
            if (selected.length === 0) return [];
            const owned = this.intelTechOwned(unit);
            return selected.filter((t) => owned.has(t.id)).map((t) => techIcon(t));
        };
        // Stronghold oven: rune badges + predicted spell (fog uses phase-start snapshot)
        this.placement.forgeStatusIcons = (unit) => this.forgeWorldBadges(unit);
        // an armed inventory item lands on the next own pack that gets clicked
        this.placement.onSelect = (unit, previous) => {
            if (this.armedItem) {
                const applied = this.canDropForgeOn(unit)
                    ? this.forgeInsertItem(this.armedItem)
                    : this.canDropArmedItemOn(unit)
                      ? this.applyItemTo(unit, this.armedItem)
                      : false;
                if (applied) {
                    this.armedItem = null;
                    this.armedItemIndex = null;
                    // keep details only when this pack's panel was already open;
                    // otherwise don't open the drop target (and close a wrong panel)
                    if (previous && previous !== unit) this.placement.deselect();
                }
                return;
            }
            // Generals-style select bark: only on a fresh pack select (not re-click / carry)
            if (previous !== unit) {
                if (unit.type.id === 'stronghold') {
                    this.playStrongholdSelectBark(unit);
                } else if (unit.type.structure && !audio.hasUnitVoice(unit.type.id)) {
                    // (a structure with a crew's voice — the watchtower's archers — barks like a unit)
                    audio.playBuildingSelect(unit.type.id);
                } else if (unit.team === 'player') {
                    audio.playUnitSelect(unit.type.id);
                } else {
                    audio.playUnitSelectRival(unit.type.id);
                }
            }
            // buildings act through their details — auto-open the sheet (phone-only visual)
            if (unit.type.structure) this.hud.openUnitDetails();
            this.tutorial?.onUnitSelected();
        };
        this.placement.itemDropValid = (unit) =>
            this.canDropArmedItemOn(unit) || this.canDropForgeOn(unit);
        this.placement.itemDropStripIcons = (unit) => this.armedItemWorldStrip(unit);
        this.placement.tacticTargetValid = (unit) => {
            const armed = this.armedTactic;
            if (!armed || this.types.tactic(armed)?.targeting !== 'own-unit') return false;
            return this.canTargetOwnUnit(armed, unit);
        };
        this.placement.groundClickInterceptor = (x, y) => this.handleTacticGroundClick(x, y);
        this.controls.onMiddleClick = () => {
            if (this.armedTactic) return;
            this.placement.rotateSelected();
        };
        this.placement.rangeOf = (unit, x, z) => {
            const base =
                this.resolvedStatsView(unit).range *
                this.levelScaleOf(unit, 'range');
            // ground shooters only: a flyer's altitude is not high ground (see BattleSim.elevationCounts)
            if (!unit.type.projectileSpeed || unit.flightCeiling() > 0) return base;
            // ranged: reach per direction, same elevation rule as the sim
            const feetY = unit.pinnedY ?? simGroundSupportAt(x, z) + GROUND_UNIT_Y;
            return (dx, dz) => reachToward(feetY, x, z, dx, dz, base, 0);
        };
        this.placement.minRangeOf = (unit) => this.resolvedStatsView(unit).minRange;
        this.placement.itemArmed = () => this.armedItem !== null;
        this.placement.auraRangeOf = (unit) => this.overlays.auraRadiusOf(unit);
        this.controls.onRightClick = () => {
            if (this.cancelTacticPlacement() || this.placement.cancelWallLine()) return;
            this.placement.deselect();
            this.selectedActor = null;
            this.armedItem = null;
        };
        this.hud = new Hud(
            pixiApp,
            wrapper,
            (type) => this.effectiveCost(type),
            (type) => this.buyUnit(type),
            {
                types: this.types,
                boardExtraIds: this.humanBoardExtraIds(),
                unlockable: this.rules.playerUnlockable,
                editorShop: this.settings.scenario?.mode === 'author',
                // (the rune lesson and the editor still need them)
                shopRunes: SHOP_SELLS_RUNES || isTutorial(this.settings) || this.settings.scenario?.mode === 'author',
            },
        );
        // Shop hover windows list this player's own talent picks. Fixed for
        // the whole match, so once here is enough.
        this.hud.setUnitTalents(
            new Map(
                this.types.roster.filter((t) => !t.extra && (isPlayerBuyable(t) || this.types.allShopUnitIds.includes(t.id))).map((t) => [
                    t.id,
                    techsForUnit(t, this.types, this.loadoutOf(this.humanSeat)).map((tech) => ({
                        icon: techIcon(tech),
                        label: techName(tech.id, tech.name),
                        cost: tech.cost,
                        desc: techDescription(tech),
                    })),
                ]),
            ),
        );
        if (matchIntro) {
            this.hud.setMatchChromeVisible(false);
            this.hpBars.view.visible = false;
            this.introActive = true;
        }
        this.unitIconUrls = renderAllUnitIcons(this.renderer, this.types.roster);
        this.hud.setUnitIcons(this.unitIconUrls);
        this.tutorial?.applyInitialChrome();
        // this match's real settings (including any ?hordeFactor= override) —
        // fixed for the match's lifetime, so a one-time snapshot is enough
        this.hud.setSettingsGroups(describeGameSettings(this.settings));
        // watching keeps this button for the battle (where the replay
        // controls step aside, see onReplayPhase), over the replay's wider range
        this.hud.setSpeedSteps(this.speedSteps, this.watching && !!replay);
        this.wireHudCallbacks(!!spectate);
        this.debug = new DebugOverlay(wrapper, debugEnabled());
        if (this.debugLog.enabled && this.debugLog.isHost) {
            this.debugDumpButton = new DebugDumpButton(wrapper, (opts) => this.debugLog.dump(opts));
        }
        if (debugEnabled()) this.sendReportButton = new SendReportButton(wrapper, () => this.sendManualReport());
        this.syncDebugDumpButton();
        this.debug.onCollapsedChange = () => this.syncDebugDumpButton();
        pixiApp.stage.addChild(this.hpBars.view);
        // the pips are HTML: they belong on the screen's rim, where the HUD
        // would cover a canvas sprite — their own layer sits over it
        wrapper.appendChild(this.hordeMarkers.edgeView);

        // battle phase: left click selects a single mech, own or enemy
        const listen = (type: string, handler: EventListener) => {
            surface.addEventListener(type, handler);
            this.inputDisposers.push(() => surface.removeEventListener(type, handler));
        };
        listen('pointerdown', ((e: PointerEvent) => {
            if (e.button === 0) this.battleDown = { x: e.clientX, y: e.clientY };
        }) as EventListener);
        listen('pointerup', ((e: PointerEvent) => {
            if (e.button !== 0 || this.phase !== 'battle' || !this.battleDown) return;
            const moved = Math.hypot(e.clientX - this.battleDown.x, e.clientY - this.battleDown.y);
            this.battleDown = null;
            if (moved > 6) return;
            const next = this.pickActor(e);
            this.selectedActor = next;
            if (next) {
                if (next.unit.type.id === 'stronghold') {
                    this.playStrongholdSelectBark(next.unit);
                } else if (next.unit.type.structure && !audio.hasUnitVoice(next.unit.type.id)) {
                    // (a structure with a crew's voice — the watchtower's archers — barks like a unit)
                    audio.playBuildingSelect(next.unit.type.id);
                } else if (next.unit.team === 'player') {
                    audio.playUnitSelect(next.unit.type.id);
                } else {
                    audio.playUnitSelectRival(next.unit.type.id);
                }
            }
        }) as EventListener);

        // round 0: towers stand, then the loadout cards decide the starting
        // armies — the first build phase begins once BOTH sides picked
        this.spawnTowers();
        this.placement.enabled = false;
        if (resume) {
            this.sealGoesOn = true;
            this.hydrate(resume.actions, resume.battleElapsed, !resume.local, resume.seal);
            // a battle of ours that began meanwhile: its commitment still has to hold
            if (resume.sealReveal) this.sealSalts.set(resume.sealReveal.round, resume.sealReveal.salt);
            this.checkSealCommitments();
            // replay always resets the round's clock to a fresh full timer
            // time from whoever exported, so a rebuild can't hand either
            // side extra deployment time
            if (resume.phaseRemaining !== undefined && this.phase === 'build') {
                this.phaseRemaining = resume.phaseRemaining;
            }
            // hydrate's intermediate startBuildPhase calls reset speed to 1× —
            // restore the exporter's live multiplier without rebroadcasting
            this.restoreSpeedMultiplier(resume.speedMultiplier);
            if (!this.watching) void this.ensureRosterMmrs();
        } else if (replay) {
            // `team` is the recording seat's own label: re-derived from the seat, for whoever's eyes these are
            // a verify fights every battle again: that is what it checks
            if (!replay.verify && replay.battles?.length) this.carriesIn = new Map(replay.battles.map((c) => [c.r, c]));
            this.replayLog = replay.actions.map((e) => {
                const team = this.seats[e.action.seat!]?.team;
                return team && team !== e.action.team ? { ...e, action: { ...e.action, team } } : e;
            });
            // round 0 (starter pick) dispatches immediately, same as
            // hydrate() does — a natural pace doesn't matter for a one-time
            // card pick, and this gets straight to round 1's build phase,
            // where the per-frame paced dispatch (see the main tick) takes
            // over for everything after
            while (
                this.replayCursor < this.replayLog.length &&
                this.replayLog[this.replayCursor]!.round === 0
            ) {
                this.dispatcher.dispatch(this.replayLog[this.replayCursor]!.action);
                this.replayCursor++;
            }
            this.maybeStartMatch();
            if (replay.jumpToRound !== undefined && replay.jumpToRound > 1) {
                this.fastForwardReplayThroughRound(replay.jumpToRound);
            }
            // land on Pause at the (jumped-to) round's deployment, controls up. Here, not from main.ts:
            // the Game boots a frame or two after the replay is opened, so a pause sent then is lost,
            // and the deployment ran on at 1× under the intro until its battle began
            if (this.watching) this.pauseReplay();
            if (this.practiceRound !== null) this.beginPractice();
        } else if (spectate) {
            // same catch-up machinery as a reconnecting player — no
            // perspective swap, we render the match exactly as recorded
            this.hydrate(spectate.initial.actions, spectate.initial.battleElapsed, false);
            if (this.phase === 'build') {
                this.phaseRemaining = spectate.initial.phaseRemaining;
            }
            this.restoreSpeedMultiplier(spectate.initial.speedMultiplier);
        } else if (matchIntro) {
            // hold the specialist overlay until the camera fly-in finishes
            // Tutorial: skip the offer — auto commander is applied after intro.
            this.deferredStarterOffer =
                isTutorial(this.settings) || this.rules.commander.mode !== 'pick'
                    ? null
                    : this.starterOfferFor('player', this.rngCards.player);
            if (!this.rosterProfilesLoaded) void this.ensureRosterMmrs();
        } else {
            if (this.tutorial) this.tutorial.applyStarters();
            else if (this.rules.commander.mode !== 'pick') this.applyRuleCommanders();
            else this.showStarterPick(this.starterOfferFor('player', this.rngCards.player));
            if (!this.rosterProfilesLoaded) void this.ensureRosterMmrs();
        }
        // a test battle watched as a replay (the editor's "Replay"): no editor around it
        if (this.editorMode && !this.watching) this.startScenarioEditing(wrapper, surface);
        if (this.star?.role === 'host') this.startSpectatorHub();
        if (this.star) this.wireStar(this.star);
        if (resume && this.star?.role === 'guest' && !resume.local) {
            // fires for BOTH a cold reconnect via the main menu (see the
            // guest session's 'matchCatchUp' handling) and a mid-match
            // Phase 7 full-rebuild resync (rebuildStarGuestGame, always
            // constructed with matchIntro=false so this sends immediately,
            // not deferred — see the branch below) — the host holds this
            // seat suspended until it hears OUR 'ready' either way.
            // hydrate() above already ran to completion synchronously, but
            // see pendingReadyOnIntroFinish's doc comment for why the SEND
            // itself still needs to wait for the fly-in when there IS one,
            // not just the data hydrate.
            const guestSession = this.star.session;
            const sendReady = () => guestSession.send({ type: 'ready' });
            if (matchIntro) this.pendingReadyOnIntroFinish = sendReady;
            else sendReady();
        }
        if (spectate) this.wireSpectateSession(spectate.session);
        // any of the hydrate/replay paths above may already have a non-
        // empty log (resume/spectate) — seed once construction's own
        // catch-up is fully done, not before
        this.seedSeqTracking(resume?.seqs);

        // Escape toggles the in-game menu (solo: freezes clocks; multiplayer: live)
        window.addEventListener('keydown', this.onEscapeKey);
        if (import.meta.env.DEV) window.addEventListener('pagehide', this.onPageHide);

        this.resize(wrapper.clientWidth, wrapper.clientHeight);
        window.addEventListener('resize', this.onWindowResize);
        // Compile remaining cold programs (ground + point-light variants, weather,
        // flame tongues) before the first tick — hides the hitch at match start
        // rather than mid-battle. Boot already warmed the shared context when possible.
        // Compile + upload everything (incl. the detailed ground / meadow, whose materials
        // swap in a few microtasks later) without blocking the GPU, then start the loop —
        // nothing draws until then, the intro cover stays up and keeps diving smoothly.
        if (this.star && !resume && !spectate && !replay) this.createStartBarrier();
        // loaded → told to the host at once; the cover's minimum time runs alongside the wait
        void this.warmUpForMatchStart()
            .then(() => Promise.all([this.passStartBarrier(), this.matchStartHold ?? undefined]))
            .then(() => {
                if (!this.disposed) this.warmedUp = true;
            });
        pixiApp.ticker.add(this.boundTick);
        this.framePacer = new FramePacer(
            pixiApp.ticker,
            () => this.boardMayRest(),
            () => `${this.rig.camera.position.toArray()} ${this.rig.camera.quaternion.toArray()}`,
            () => this.frameCap(),
            touchFirstDevice(),
        );
        tellPlugins('match', this);
    }

    /** A fixed frame rate whatever the input (FramePacer): 12 under the pause menu, 30 for a
     *  phone's battle; never while a film renders or a recording runs. The sim keeps to real
     *  time at any rate (it catches up on the true gap). */
    private frameCap(): number {
        if (this.filmDt !== null || videoRecorder.recording) return 0;
        if (this.hud.isPauseMenuOpen()) return 12;
        if (touchFirstDevice() && !this.boardMayRest()) return 30;
        return 0;
    }

    /** Deployment with nothing playing by itself: see {@link FramePacer}. A pad's sticks send no input event. */
    private boardMayRest(): boolean {
        return (
            this.phase === 'build' &&
            this.warmedUp &&
            !this.introActive &&
            !this.outroActive &&
            !this.watching &&
            this.filmDt === null &&
            !videoRecorder.recording &&
            inputMode() !== 'gamepad'
        );
    }

    /**
     * What the action system acts on: the board, economy and every seat's
     * ledgers, and the hooks back into the match (battle start, forfeits,
     * the HUD). Once, from the constructor.
     */
    private actionContext(settings: GameSettings): ActionContext {
        return {
            types: this.types,
            placement: this.placement,
            economy: this.economy,
            seats: this.seats,
            techTree: this.techTree,
            leveling: settings.leveling,
            towers: settings.towers,
            sellSettings: settings.sell,
            rallyRouteSettings: settings.rallyRoute,
            movePackSettings: settings.movePack,
            deploySettings: settings.deploy,
            boostSettings: settings.boosts,
            recruitLevel: this.recruitLevel,
            unitLevel: this.unitLevel,
            packSize: this.packSize,
            packSizeSettings: settings.packSize,
            sellState: this.sellState,
            rallyRouteBought: this.rallyRouteBought,
            forgeSpellOwned: this.forgeSpellOwned,
            forgeSpellsOf: (seat: SeatId) => this.forgeSpellsOf(seat),
            movePackOwned: this.movePackOwned,
            deployState: this.deployState,
            boostState: this.boostState,
            runeWorks: this.runeWorks,
            runeWorksSettings: settings.runeWorks,
            hasRuneWorks: (team: Team) => this.hasRuneWorks(team),
            hasSpellForge: (team: Team) => this.hasSpellForge(team),
            roundBoosts: this.roundBoosts,
            creditUsed: this.creditUsed,
            creditDebt: this.creditDebt,
            speciality: this.speciality,
            commander: this.commander,
            flankSpawnMult: this.flankSpawnMult,
            items: this.itemInventory,
            tactics: this.tacticInventory,
            forgeSlots: this.forgeSlots,
            forgeLitBy: this.forgeLitBy,
            forgePoolOf: (team: Team) => this.teamForgePool(team),
            rallyRoutes: this.rallyRoutes,
            rallyRouteIds: this.rallyRouteIds,
            oilField: this.oilField,
            oilBaseline: this.oilBaseline,
            oilStamps: this.oilStamps,
            oilStampIds: this.oilStampIds,
            spellStamps: this.spellStamps,
            spellStampIds: this.spellStampIds,
            roundCardTaken: this.roundCardTaken,
            deployReady: this.deployReady,
            seatReady: this.seatReady,
            starterPicked: this.starterPicked,
            unlockedUnits: this.unlockedUnits,
            // the scenario editor's own deployment buys anything, unlimited (see ActionContext)
            editorSandbox: this.settings.scenario?.mode === 'author',
            unlockUsedThisRound: this.unlockUsedThisRound,
            hp: {
                get: (team) => (team === 'player' ? this.playerHp : this.enemyHp),
                set: (team, hp) => {
                    if (team === 'player') this.playerHp = hp;
                    else this.enemyHp = hp;
                },
            },
            commanderHpFactor: settings.commanderHpFactor,
            fixedSideHp: this.rules.fixedSideHp,
            starterArmy: this.rules.commander.mode !== 'fixed' || this.rules.commander.starterArmy,
            playerUnlocks: this.rules.playerUnlocks,
            playerUnlockable: this.rules.playerUnlockable,
            climbAttacker: isSiege(settings) ? this.yearAttackerTeam() : null,
            wallsMode: wallsModeOption(settings.walls),
            // commander spells charge for a round after purchase — not in a lesson
            forgeSpellDelay: !isTutorial(settings),
            postedUnits: settings.postedUnits,
            clock: () => ({
                round: this.round,
                t: this.loggedTOverride ?? Math.max(0, this.phaseBudgetSeconds() - this.phaseRemaining),
            }),
            // the Learner's plan dry runs (aiThinkMatch) are undone at once — no log of them
            debugLog: (category, data) => (this.placement.dryRun ? undefined : this.debugLog.log(category, data)),
            onEndDeployment: (team) => {
                if (this.phase !== 'build' || this.matchOver) return;
                // watching: 'player' here just means "the host's endDeployment
                // was applied to this simulation" — none of the "freeze MY OWN
                // input, reveal MY OWN board early" side effects below make
                // sense for a spectator (there's no local input, and an early
                // reveal tied to one specific side locking in isn't the same
                // as both sides locking in or battle actually starting).
                if (team === 'player' && !this.watching) {
                    // Cancel any pending placement/tactic and drop selection —
                    // but do NOT disable placement entirely. `enabled = false`
                    // gates the ENTIRE render-update loop (applyIntelFog,
                    // level arrows, item badges — see PlacementController
                    // .update's per-function `if (!enabled) return` checks),
                    // which would freeze the whole board the instant we lock
                    // in — same "action received but doesn't show" symptom
                    // the spectator exemption above already avoids. Leaving
                    // it enabled lets us keep inspecting any pack (ours or,
                    // once visible, the enemy's — handleClick's own
                    // enemyIntelVisible check already allows that) and see
                    // the enemy's remaining moves render live as they arrive.
                    // Actually placing/moving/buying is still safely refused
                    // — dispatchPlayer rejects everything once
                    // seatReady[humanSeat] is set, regardless of `enabled`
                    // — and the shop stays disabled in the HUD (see
                    // waitingForPeer/shopColumn), so nothing can re-arm a
                    // pending buy after this point.
                    this.placement.deselect();
                    this.armedItem = null;
                    this.cancelTacticPlacement();
                    this.placement.hiddenPlacements = false;
                    this.placement.revealAll();
                    this.enemyIntelSnapshot = null;
                    this.techIntelSnapshot = null;
                    this.buildingIntelSnapshot = null;
                }
                // Star mode deliberately does NOT check maybeStartStarBattle
                // here — this callback fires DURING dispatch, before the
                // action that triggered it has been relayed onward. Every
                // dispatch path (dispatchPlayer, AI, drainStarRemoteQueue)
                // calls relayStarBuildMessage right after its own dispatch
                // completes, and THAT'S where the check correctly lives —
                // checking here too raced the battle-start broadcast ahead
                // of the very action that completed the last lock-in.
                if (!this.star) this.maybeStartBattleAfterDeploy();
            },
            // fires on the dispatching client AND on every other client
            // that later applies the same logged forfeitSide action
            // (live relay, or a resume/replay catch-up) — same "check HP,
            // end the match" logic endBattlePhase already runs after a
            // battle result, just triggered by a different cause
            onForfeit: (team) => this.finishAfterForfeit(team),
        };
    }

    /**
     * The HUD's buttons and panels, wired to the match: menus, buying,
     * levelling, tactics, items, the forge, the round's end. Once, from the
     * constructor (a spectator has no seat to grant vision from).
     */
    private wireHudCallbacks(spectating: boolean): void {
        this.hud.onMenuToggle = () => this.togglePauseMenu();
        // touch stand-in for middle-click (rotate)
        this.hud.onTouchRotate = () => this.placement.rotateSelected();
        this.hud.onTouchPickUp = () => this.placement.pickUpSelected();
        this.hud.onUnlockPick = (typeId) => this.unlockUnit(typeId);
        this.hud.buyLevelOf = () => this.recruitLevel[this.humanSeat]!;
        this.hud.packTypeOf = (type) => this.boughtPack(type);
        this.hud.baseCostOf = (type) => this.economy.costOf(type);
        this.hud.unlockCostOf = (typeId) =>
            unlockCostFor(typeId, this.starterCardOfSeat(this.humanSeat), this.types);
        this.hud.onBuyRune = (itemId) => this.buyRune(itemId);
        this.hud.onBuyRuneToForge = (itemId) => this.buyRuneIntoForge(itemId, true);
        this.hud.onQuitToMenu = () => this.voluntaryQuit();
        this.hud.onRetryLastRound = () => this.requestRetryLastRound();
        this.hud.onRematch = () => this.requestRematch();
        this.hud.onNextTutorial = () => {
            const next = nextTutorialId(tutorialId(this.settings));
            if (next !== null) {
                this.onStartTutorial?.(next);
                return;
            }
            const nextScenario = this.nextScenarioId();
            if (nextScenario !== null) this.onNextScenario?.(nextScenario);
        };
        // a spectator has no seat of its own to grant vision from
        if (!spectating) this.hud.onGrantSpectatorLive = (name, grant) => this.grantSpectatorLive(name, grant);
        this.hud.setCommanders(this.commanderEntries(), this.humanSeat);
        this.hud.onEndDeployment = () => {
            if (this.phase !== 'build') return;
            // editing: End Deployment runs the test battle
            if (this.editorSession?.startTest()) return;
            if (this.tutorial && !this.tutorial.tryEndDeploy()) return;
            this.dispatchPlayer({ kind: 'endDeployment', team: 'player' });
        };
        this.hud.onEditorReplay = () => {
            if (this.phase === 'build') this.editorSession?.startTest(true);
        };
        this.hud.onSpeedUp = () => this.cycleSpeed(1);
        this.hud.onSpeedDown = () => this.cycleSpeed(-1);
        this.hud.onUndo = () => {
            if (!this.editorSession?.undo()) this.undoLast();
        };
        this.hud.onSendChat = (item) => {
            const now = performance.now();
            if (now - this.lastChatSent < CHAT_COOLDOWN_MS) return;
            this.lastChatSent = now;
            const myName = this.watcherName ?? this.playerNames.local;
            this.hud.addChat(myName, item, 'local');
            const role: 'player' | 'spectator' = this.watcherName ? 'spectator' : 'player';
            this.broadcast({ type: 'chat', item, from: { name: myName, role } });
        };
        this.hud.onArmItem = (itemId, index) => {
            if (!this.playerCanAct || this.armedTactic) return;
            // press the armed slot again to disarm (once released: it may be dragged off instead);
            // one of the same kind fuses with it; any other slot re-arms there
            this.armedItemPressed = this.armedItem === itemId && this.armedItemIndex === index;
            if (this.armedItemPressed) return;
            if (this.armedItem && (!this.tutorial || this.tutorial.allowsFuse) && fusedRuneId(this.armedItem, itemId)) {
                const held = this.armedItem;
                this.armedItem = null;
                this.armedItemIndex = null;
                this.fuseRunes(held, itemId);
            } else {
                audio.playUi('ui_click');
                this.armedItem = itemId;
                this.armedItemIndex = index;
            }
        };
        this.hud.onCancelInventoryArm = () => {
            this.armedItem = null;
            this.armedItemIndex = null;
            this.armedTactic = null;
        };
        this.hud.onRemoveItem = (unitId, itemId, slot) => {
            this.removeItemFrom(unitId, itemId, slot);
        };
        this.hud.onRemoveForge = (slot, itemId) => {
            this.forgeRemoveItem(slot, itemId);
        };
        this.hud.onForgeFill = (itemIds) => {
            this.forgeFillItems(itemIds);
        };
        this.hud.onApplyArmedItem = () => {
            const unit = this.placement.selectedUnit;
            if (!unit || !this.armedItem) return;
            if (this.fusingForge && hasAbility(unit.type, 'forge')) {
                if (this.forgeInsertItem(this.armedItem)) {
                    this.armedItem = null;
                    this.armedItemIndex = null;
                }
                return;
            }
            if (this.applyItemTo(unit, this.armedItem)) {
                this.armedItem = null;
                this.armedItemIndex = null;
                // keep the pack selected so a second item can fill the other slot
            }
        };
        this.hud.onInventoryDragMove = (clientX, clientY) => {
            // strip coords must not project onto the terrain while a tactic is
            // armed. Use the sidebar's layout box — after pick-up the armed
            // button is removed, so elementFromPoint sees the canvas underneath.
            if (this.armedTactic && this.hud.clientOverPlayerInventory(clientX, clientY)) {
                return;
            }
            this.placement.setPointerFromClient(clientX, clientY);
        };
        this.hud.onInventoryDragEnd = ({ clientX, clientY, moved, target }) => {
            if (!this.armedItem) {
                // click-to-arm stays armed. Drag-to-place only when the release
                // leaves the left strip's box (not merely "over canvas" — the
                // armed entry vanishes and punches through to the board).
                if (
                    this.armedTactic &&
                    moved &&
                    !this.hud.clientOverPlayerInventory(clientX, clientY)
                ) {
                    this.tryPlaceArmedTacticAtClient(clientX, clientY);
                }
                return;
            }
            // press-drag release: drop on another rune, the details panel or a 3D pack
            if (moved) {
                // back over the bag: fuse with the rune there, or put it down — never through to the board behind
                const onRune = target?.closest?.<HTMLElement>('.mechili-sidebar.left .inv-item[data-item]');
                if (onRune || this.hud.clientOverPlayerInventory(clientX, clientY)) {
                    const from = this.armedItemIndex;
                    const itemId = this.armedItem;
                    this.armedItem = null;
                    this.armedItemIndex = null;
                    const onto = Number(onRune?.dataset.index ?? -1);
                    if (onRune && onto >= 0 && onto !== from) this.fuseRunes(itemId, onRune.dataset.item!);
                    return;
                }
                const overDetails =
                    target?.closest?.('.item-sq.empty') || target?.closest?.('.mechili-panel');
                if (overDetails) {
                    const unit = this.placement.selectedUnit;
                    if (unit && this.canDropForgeOn(unit) && this.forgeInsertItem(this.armedItem)) {
                        this.armedItem = null;
                        this.armedItemIndex = null;
                        return;
                    }
                    if (unit && this.canDropArmedItemOn(unit) && this.applyItemTo(unit, this.armedItem)) {
                        this.armedItem = null;
                        this.armedItemIndex = null;
                        return;
                    }
                }
                if (this.tryDropArmedItemAtClient(clientX, clientY)) {
                    this.armedItem = null;
                    this.armedItemIndex = null;
                    return;
                }
                // dragged onto nothing valid → cancel arm
                this.armedItem = null;
                this.armedItemIndex = null;
                return;
            }
            // short click: stay armed for the existing click-to-place flow — or put it down again
            if (this.armedItemPressed) {
                this.armedItem = null;
                this.armedItemIndex = null;
            }
        };
        this.hud.onArmTactic = (tacticId, index) => {
            if (!this.playerCanAct) return;
            if (this.armedTactic === tacticId && this.armedTacticIndex === index) {
                this.cancelTacticPlacement();
                return;
            }
            audio.playUi('ui_click');
            clearAllHoverTips(); // the tip of the spell you just picked up
            this.armedItem = null;
            this.armedItemIndex = null;
            this.placement.deselect();
            this.armedTactic = tacticId;
            this.armedTacticIndex = index;
            this.tacticDraftStart = null;
            this.tacticDraftMid = null;
            this.placement.inputLocked = true;
            // ignore last map hover / strip press — preview starts when the
            // pointer enters the board
            this.placement.clearPointer();
            this.syncTacticVisuals();
            this.tutorial?.sync2();
        };
        this.hud.onCancelTactic = () => {
            this.cancelTacticPlacement();
        };
        this.hud.onResetPlacedTactic = (tacticId, routeId) => {
            // ids come from per-tactic counters — the tactic id disambiguates
            const tactic = this.types.tactic(tacticId);
            if (tactic && usesSpellPlacement(tactic)) this.resetPlacedSpell(routeId);
            else if (tacticId === OIL_SPILL_ID) this.resetPlacedOilSpill(routeId);
            else this.resetPlacedRallyRoute(routeId);
        };
        this.hud.onRecruitLevel = () => {
            // offered in the Command Tower's menu
            const unit = this.placement.selectedUnit;
            if (this.phase !== 'build' || !unit || !hasAbility(unit.type, 'recruitLevel') || unit.team !== 'player') return;
            if (this.tutorial?.blocksGarrisonAction('recruit')) return;
            if (this.dispatchPlayer({ kind: 'recruitLevel', team: 'player' })) {
                this.hud.refreshCosts(); // unit buttons now show the level-2 price
            }
        };
        this.hud.onBuyWallPost = () => {
            const unit = this.placement.selectedUnit;
            if (!unit || this.phase !== 'build' || unit.team !== 'player' || (!unit.type.wall && !unit.type.mount)) return;
            this.dispatchPlayer({ kind: 'buyWallPost', team: 'player', unitId: unit.id });
        };
        this.hud.onGroupAction = (id, typeId) => this.runGroupAction(id, typeId);
        this.hud.onMakeGate = () => {
            const unit = this.placement.selectedUnit;
            if (!unit || this.phase !== 'build' || unit.team !== 'player' || !unit.type.wall?.makeGate) return;
            const { cell, rotated, seat } = unit;
            if (!this.dispatchPlayer({ kind: 'makeGate', team: 'player', unitId: unit.id })) return;
            // the wall is gone: the gate that took its spot stays selected
            const gate = this.placement
                .allUnits()
                .find((u) => u.type.wall?.gate && u.seat === seat && u.rotated === rotated && u.cell.col === cell.col && u.cell.row === cell.row);
            if (gate) this.placement.selectUnit(gate);
        };
        this.hud.onCycleEscort = () => {
            const unit = this.placement.selectedUnit;
            if (!unit || this.phase !== 'build' || unit.team !== 'player' || unit.seat !== this.humanSeat || !unit.type.escort) return;
            this.dispatchPlayer({ kind: 'setEscort', team: 'player', unitId: unit.id, step: nextEscortStep(unit.escortStep) });
        };
        this.hud.onCycleAimMode = () => {
            const unit = this.placement.selectedUnit;
            const modes = unit?.type.aimModes;
            if (!unit || !modes || modes.length < 2 || this.phase !== 'build' || unit.team !== 'player' || unit.seat !== this.humanSeat) return;
            const mode = modes[(modes.indexOf(unit.aimMode) + 1) % modes.length]!;
            this.dispatchPlayer({ kind: 'setAimMode', team: 'player', unitId: unit.id, mode });
        };
        this.hud.onToggleTargetMark = () => {
            const unit = this.placement.selectedUnit;
            if (!unit || this.phase !== 'build' || unit.team === 'player' || !isMarkable(unit.type)) return;
            const on = !isTargetMarked(unit, this.humanSeat);
            this.dispatchPlayer({ kind: 'setTargetMark', team: 'player', unitId: unit.id, on });
        };
        this.hud.onBuildWallWalk = () => {
            const unit = this.placement.selectedUnit;
            if (!unit || this.phase !== 'build' || unit.team !== 'player' || !unit.type.wall) return;
            this.dispatchPlayer({ kind: 'buildWallWalk', team: 'player', unitId: unit.id });
        };
        this.hud.onDigMoat = () => {
            const unit = this.placement.selectedUnit;
            if (!unit || this.phase !== 'build' || unit.team !== 'player') return;
            this.dispatchPlayer({ kind: 'digMoat', team: 'player', unitId: unit.id });
        };
        this.hud.onUpgradeTower = () => {
            const unit = this.placement.selectedUnit;
            if (!unit || this.phase !== 'build' || unit.team !== 'player' || !unit.type.structure) return;
            if (this.tutorial?.blocksGarrisonAction('upgrade')) return;
            this.dispatchPlayer({ kind: 'upgradeTower', team: 'player', unitId: unit.id });
        };
        this.hud.onBuyRuneSlot = () => {
            if (this.phase !== 'build' || !this.playerCanAct) return;
            this.dispatchPlayer({ kind: 'buyRuneSlot', team: 'player' });
        };
        this.hud.onUpgradeRuneWorks = () => {
            if (this.phase !== 'build' || !this.playerCanAct) return;
            this.dispatchPlayer({ kind: 'upgradeRuneWorks', team: 'player' });
        };
        this.hud.onSetRuneSlot = (slot, itemId) => {
            if (this.phase !== 'build' || !this.playerCanAct) return;
            if (this.runeWorks.picks[this.humanSeat]![slot] === itemId) return; // as it was
            this.dispatchPlayer({ kind: 'setRuneSlot', team: 'player', slot, itemId });
        };
        this.hud.onBuyBoost = (boost) => {
            const unit = this.placement.selectedUnit;
            if (this.phase !== 'build' || !unit || !hasAbility(unit.type, 'armyBoosts') || unit.team !== 'player') return;
            if (this.tutorial?.blocksBuyBoost(boost)) return;
            this.dispatchPlayer({ kind: 'buyBoost', team: 'player', boost });
        };
        this.hud.onBuyPackSize = () => {
            const unit = this.placement.selectedUnit;
            if (this.phase !== 'build' || !unit || !hasAbility(unit.type, 'packSize') || unit.team !== 'player') return;
            if (this.dispatchPlayer({ kind: 'buyPackSize', team: 'player' })) {
                this.hud.refreshCosts(); // unit buttons now show the bigger packs
            }
        };
        this.hud.onBuyUnitLevel = () => {
            const unit = this.placement.selectedUnit;
            if (this.phase !== 'build' || !unit || !hasAbility(unit.type, 'unitLevel') || unit.team !== 'player') return;
            if (this.dispatchPlayer({ kind: 'buyUnitLevel', team: 'player' })) {
                this.hud.refreshCosts(); // unit buttons now show the higher level's price
            }
        };
        this.hud.onBuySellAbility = () => {
            const unit = this.placement.selectedUnit;
            if (this.phase !== 'build' || !unit || !hasAbility(unit.type, 'selling') || unit.team !== 'player') return;
            this.dispatchPlayer({ kind: 'buySellAbility', team: 'player' });
        };
        this.hud.onBuyRallyRouteAbility = () => {
            const unit = this.placement.selectedUnit;
            if (this.phase !== 'build' || !unit || !hasAbility(unit.type, 'rallyRoute') || unit.team !== 'player') return;
            this.dispatchPlayer({ kind: 'buyRallyRouteAbility', team: 'player' });
        };
        this.hud.onBuyMovePackAbility = () => {
            const unit = this.placement.selectedUnit;
            if (this.phase !== 'build' || !unit || !hasAbility(unit.type, 'movePack') || unit.team !== 'player') return;
            this.dispatchPlayer({ kind: 'buyMovePackAbility', team: 'player' });
        };
        this.hud.onBuyDeploySlot = () => {
            const unit = this.placement.selectedUnit;
            if (this.phase !== 'build' || !unit || !hasAbility(unit.type, 'deploySlot') || unit.team !== 'player') return;
            if (this.tutorial?.blocksGarrisonAction('deploySlot')) return;
            this.dispatchPlayer({ kind: 'buyDeploySlot', team: 'player' });
        };
        this.hud.onBuyRoundRangeBoost = () => {
            const unit = this.placement.selectedUnit;
            if (this.phase !== 'build' || !unit || !hasAbility(unit.type, 'rangeBoost') || unit.team !== 'player') return;
            if (this.tutorial?.blocksGarrisonAction('rangeBoost')) return;
            this.dispatchPlayer({ kind: 'buyRoundRangeBoost', team: 'player' });
        };
        this.hud.onBuyRoundSpeedBoost = () => {
            const unit = this.placement.selectedUnit;
            if (this.phase !== 'build' || !unit || !hasAbility(unit.type, 'speedBoost') || unit.team !== 'player') return;
            if (this.tutorial?.blocksGarrisonAction('speedBoost')) return;
            this.dispatchPlayer({ kind: 'buyRoundSpeedBoost', team: 'player' });
        };
        this.hud.onBuyCredit = () => {
            const unit = this.placement.selectedUnit;
            if (this.phase !== 'build' || !unit || !hasAbility(unit.type, 'credit') || unit.team !== 'player') return;
            if (this.tutorial?.blocksGarrisonAction('credit')) return;
            this.dispatchPlayer({ kind: 'buyCredit', team: 'player' });
        };
        this.hud.onForgeLight = () => {
            const unit = this.placement.selectedUnit;
            if (this.phase !== 'build' || !unit || !hasAbility(unit.type, 'forge') || unit.team !== 'player') return;
            if (!this.playerCanAct) return;
            this.dispatchPlayer({ kind: 'forgeLight', team: 'player' });
        };
        this.hud.onForgeUnlight = () => {
            const unit = this.placement.selectedUnit;
            if (this.phase !== 'build' || !unit || !hasAbility(unit.type, 'forge') || unit.team !== 'player') return;
            if (!this.playerCanAct) return;
            this.dispatchPlayer({ kind: 'forgeUnlight', team: 'player' });
        };
        this.hud.onBuyPostAlt = (typeId) => {
            const unit = this.placement.selectedUnit;
            if (this.phase !== 'build' || !unit || unit.team !== 'player' || !this.playerCanAct) return;
            if (unit.type.garrison) this.dispatchPlayer({ kind: 'buyStrongholdArcher', team: 'player', unitId: unit.id, postTypeId: typeId });
            else if (unit.type.wall || unit.type.mount) this.dispatchPlayer({ kind: 'buyWallPost', team: 'player', unitId: unit.id, postTypeId: typeId });
        };
        this.hud.onBuyStrongholdArcher = () => {
            const unit = this.placement.selectedUnit;
            if (this.phase !== 'build' || !unit?.type.garrison || unit.team !== 'player') return;
            if (!this.playerCanAct) return;
            this.dispatchPlayer({ kind: 'buyStrongholdArcher', team: 'player', unitId: unit.id });
        };
        this.hud.onBuyForgeSpell = (tacticId) => {
            const unit = this.placement.selectedUnit;
            if (
                this.phase !== 'build' ||
                !unit ||
                !(hasAbility(unit.type, 'forgeSpells') || hasAbility(unit.type, 'vanguardSpells')) ||
                unit.team !== 'player'
            ) {
                return;
            }
            if (!this.playerCanAct) return;
            this.dispatchPlayer({ kind: 'buyForgeSpell', team: 'player', tacticId });
        };
        this.hud.onSendSupply = (amount) => {
            const unit = this.placement.selectedUnit;
            if (this.phase !== 'build' || !unit || !hasAbility(unit.type, 'sendSupply') || unit.team !== 'player') return;
            if (!this.playerCanAct) return;
            const ally = seatIdsOf(this.seats, 'player').find((s) => s !== this.humanSeat);
            if (ally === undefined) return; // no ally seat (1v1/solo) — tile never shows anyway
            this.dispatchPlayer({ kind: 'sendSupply', team: 'player', toSeat: ally, amount });
        };
        this.hud.onBuyLevel = () => {
            const unit = this.placement.selectedUnit;
            if (!unit || this.phase !== 'build' || unit.team !== 'player') return;
            this.buyLevelFor(unit);
        };
        this.hud.onLevelAll = () => {
            const unit = this.placement.selectedUnit;
            if (!unit || this.phase !== 'build' || unit.team !== 'player') return;
            // every ready pack of the same kind, oldest first — one undo peels all
            this.buyLevelsFor(this.levelablePacksOf(unit.type));
        };
        this.hud.onSellNew = () => this.sellNewSelected();
        this.hud.onLevelPosted = () => {
            const host = this.placement.selectedUnit;
            if (!host || this.phase !== 'build' || host.team !== 'player') return;
            this.buyLevelsFor(this.levelablePostedOn(host));
        };
        this.hud.onLevelAllGlobal = () => {
            if (!this.playerCanAct) return;
            this.buyLevelsFor(this.allLevelablePacks());
        };
        this.hud.onBuyTech = (techId) => {
            const unit = this.placement.selectedUnit;
            if (!unit || this.phase !== 'build' || unit.team !== 'player') return;
            if (this.tutorial?.blocksBuyTech(techId)) return;
            // the editor: a click on a talent already bought takes it back off (refunded)
            if (this.techTree.has(unit.seat, unit.type.id, techId)) {
                if (this.editorMode === 'author') this.dispatchPlayer({ kind: 'sellTech', team: 'player', typeId: unit.type.id, techId });
                return; // a match keeps it: an owned tile does nothing
            }
            this.dispatchPlayer({
                kind: 'buyTech',
                team: 'player',
                typeId: unit.type.id,
                techId,
            });
        };
        // hovering/peeking a tech tile drives its world range preview (Golden Aura ring)
        this.hud.onTechHover = (techId) => {
            this.hoveredTech = techId;
        };
    }

    /** compile + upload the detailed ground / meadow once their materials are in */
    private warmDetailedGround(): Promise<void> {
        return Promise.all([this.map.groundReady, this.scenery.meadowReady]).then(() => {
            if (this.disposed) return;
            void compileFor(this.renderer, this.postFx.sceneTarget, this.scene, this.rig.camera);
            this.renderFrame();
        });
    }

    /** Load MMR for every seat — game-over summary; skipped when intro cover prefetched. */
    private async ensureRosterMmrs(): Promise<void> {
        if (this.rosterProfilesLoaded) return;
        for (const seat of this.seats) {
            if (seat.controller === 'ai') this.rosterMmr.set(seat.name, DEFAULT_MMR);
        }
        const humanNames = [...new Set(this.seats.filter((s) => s.controller === 'human').map((s) => s.name))];
        const results = await Promise.all(humanNames.map((name) => fetchPlayerPublic(name)));
        for (let i = 0; i < humanNames.length; i++) {
            const name = humanNames[i]!;
            const fetched = results[i];
            const cached = getCachedProfile();
            this.rosterMmr.set(
                name,
                fetched?.mmr ?? (cached?.name === name ? cached.mmr : DEFAULT_MMR),
            );
        }
        this.rosterProfilesLoaded = true;
    }

    /**
     * Drive the menu→match camera fly-in. Accelerates into play framing while
     * main fades the menu backdrop; logo is already hidden before this runs.
     */
    private tickMatchIntro(dtSeconds: number): void {
        if (!this.introActive || !this.introFrom || !this.introTo) return;
        this.introElapsed += dtSeconds;
        const t = Math.min(1, this.introElapsed / MATCH_INTRO_SEC);
        // ease-in: slow start matching menu drift, then accelerate into the board
        const e = t * t;
        const a = this.introFrom;
        const b = this.introTo;
        this.rig.setPose({
            x: a.x + (b.x - a.x) * e,
            z: a.z + (b.z - a.z) * e,
            zoom: a.zoom + (b.zoom - a.zoom) * e,
            heading: a.heading + (b.heading - a.heading) * e,
            pitch: a.pitch + (b.pitch - a.pitch) * e,
        });
        this.onMatchIntroProgress?.(t);
        this.maybeRevealIntroCards(t);
        if (t >= 1) this.finishMatchIntro();
    }

    /** fade specialist / round-card pickers in during the fly-in tail */
    private maybeRevealIntroCards(t: number): void {
        if (t < MATCH_INTRO_CARDS_START) return;
        const linear = Math.min(1, (t - MATCH_INTRO_CARDS_START) / (MATCH_INTRO_CARDS_END - MATCH_INTRO_CARDS_START));
        const fade = 1 - (1 - linear) ** 2;
        if (!this.introCardsRevealed) {
            const offer = this.deferredStarterOffer;
            if (offer) {
                this.introCardsRevealed = true;
                this.deferredStarterOffer = null;
                this.showStarterPick(offer, { duringIntro: true });
            } else if (this.deferredRoundOffer && this.pendingOffer) {
                this.introCardsRevealed = true;
                this.deferredRoundOffer = false;
                const pending = this.pendingOffer;
                this.pendingOffer = null;
                this.showRoundOffer(pending, { duringIntro: true });
            }
        }
        this.hud.setCardOverlayIntroOpacity(fade);
    }

    private finishMatchIntro(): void {
        if (!this.introActive) return;
        this.introActive = false;
        // see pendingReadyOnIntroFinish's doc comment — a rebuilt star guest's
        // readiness signal was deferred until the fly-in this just finished
        const sendReady = this.pendingReadyOnIntroFinish;
        this.pendingReadyOnIntroFinish = null;
        sendReady?.();
        if (this.introTo) this.rig.setPose(this.introTo);
        this.introFrom = null;
        this.introTo = null;
        this.controls.enabled = true;
        this.gamepad.enabled = true;
        this.hpBars.view.visible = true;
        const offer = this.deferredStarterOffer;
        const roundOffer = this.deferredRoundOffer;
        this.deferredStarterOffer = null;
        this.deferredRoundOffer = false;
        const pendingRound = roundOffer ? this.pendingOffer : null;
        if (roundOffer) this.pendingOffer = null;
        this.onMatchIntroProgress?.(1);
        const done = this.onMatchIntroDone;
        this.onMatchIntroProgress = null;
        this.onMatchIntroDone = null;
        done?.();
        this.hud.setMatchChromeVisible(true);
        if (!this.introCardsRevealed) {
            if (this.tutorial) this.tutorial.applyStarters();
            else if (this.rules.commander.mode !== 'pick') this.applyRuleCommanders();
            else if (offer) this.showStarterPick(offer);
            else if (pendingRound) this.showRoundOffer(pendingRound);
        } else {
            this.hud.finishCardOverlayIntro();
        }
        this.tutorial?.maybeStartGuide();
    }

    /** reverse of the menu→match fly-in: pull back, then main restores the menu */
    playMenuOutro(onDone: () => void): void {
        if (this.disposed || this.outroActive || this.introActive || this.hydrating) {
            onDone();
            return;
        }
        this.outroActive = true;
        this.outroDone = onDone;
        this.outroElapsed = 0;
        this.controls.enabled = false;
        this.gamepad.enabled = false;
        this.hpBars.view.visible = false;
        this.hud.hideMatchOverlays();
        this.hud.setMatchChromeVisible(false);
        this.outroFrom = this.rig.getPose();
        this.outroTo = {
            ...this.outroFrom,
            zoom: Math.min(this.rig.maxZoom, MATCH_INTRO_ZOOM),
            pitch: MATCH_INTRO_PITCH,
        };
        this.onMatchOutroProgress?.(0);
    }

    private tickMatchOutro(dtSeconds: number): void {
        if (!this.outroActive || !this.outroFrom || !this.outroTo) return;
        this.outroElapsed += dtSeconds;
        const t = Math.min(1, this.outroElapsed / MATCH_OUTRO_SEC);
        // ease-in: accelerate away from the board as the menu cover takes over
        const e = t * t;
        const a = this.outroFrom;
        const b = this.outroTo;
        this.rig.setPose({
            x: a.x + (b.x - a.x) * e,
            z: a.z + (b.z - a.z) * e,
            zoom: a.zoom + (b.zoom - a.zoom) * e,
            heading: a.heading + (b.heading - a.heading) * e,
            pitch: a.pitch + (b.pitch - a.pitch) * e,
        });
        this.onMatchOutroProgress?.(t);
        if (t >= 1) this.finishMatchOutro();
    }

    private finishMatchOutro(): void {
        if (!this.outroActive) return;
        this.outroActive = false;
        if (this.outroTo) this.rig.setPose(this.outroTo);
        this.outroFrom = null;
        this.outroTo = null;
        this.onMatchOutroProgress?.(1);
        const done = this.outroDone;
        this.outroDone = null;
        this.onMatchOutroProgress = null;
        done?.();
    }

    /**
     * Force first-draw of VFX that stay count=0 / hidden until combat or weather,
     * then sync-compile so mid-match first use does not stall the frame.
     * Safe to call again after graphics pref changes (shadows / scenery / fire).
     */
    /**
     * Compile every program the match will need (ground + point-light variants,
     * weather, flame tongues…) and show one frame — synchronously. Used when the
     * graphics settings change mid-match; the match start uses
     * {@link warmUpForMatchStart} instead, which doesn't block the GPU.
     */
    private warmGpuPrograms(): void {
        this.primeForWarm();
        this.syncPostFx('battle');
        void compileFor(this.renderer, this.postFx.sceneTarget, this.scene, this.rig.camera);
        this.renderFrame();
        this.syncPostFx();
        this.restoreAfterWarm();
    }

    /** make the battle-only FX visible for one compile (rain, flames, projectiles…) */
    private primeForWarm(): void {
        this.fireFx.primeForCompile();
        this.acidFx.primeForCompile();
        this.projectileRenderer.primeForCompile();
        this.particles.burst(0, 2, 0, { count: 4, color: 0xff6a18, speed: 1, life: 0.2, up: 2 });
        this.particles.burst(0, 2, 0, {
            count: 4,
            color: 0x2c2824,
            speed: 1,
            life: 0.2,
            up: 1,
            blood: true,
        });
        this.particles.update(1 / 60);
        if (shadowUsesBlobs()) {
            this.blobShadows.sync([{ x: 0, z: 0, radius: 1 }]);
        }
        this.weather?.primeForCompile();
        this.birds.primeForCompile();
    }

    /** undo {@link primeForWarm} and draw the real frame */
    private restoreAfterWarm(): void {

        // restore live combat VFX — clear would blank an in-progress battle frame
        this.fireFx.clear();
        this.fireFx.setQuality(prefs().fireVfx);
        this.acidFx.clear();
        this.acidFx.setQuality(prefs().fireVfx);
        this.projectileRenderer.setQuality(prefs().fireVfx);
        this.map.setFireCharcoalGround(fireUsesTongues(prefs().fireVfx));
        this.map.setFirePatches(true, fireGroundPatchesFine(prefs().fireVfx), prefs().fireVfx === 'ultra');
        if (this.sim && this.phase === 'battle') {
            this.fireFx.update(0, this.sim.hazards, this.sim.elapsed);
            this.acidFx.update(0, this.sim.hazards);
            this.projectileRenderer.update(this.sim.projectiles, this.sim.alpha, 0);
        } else {
            this.projectileRenderer.clear();
            this.acidFx.update(0, this.oilField);
        }
        // snap weather back to the real atmosphere (prime left rain/stars visible)
        if (this.weather) {
            this.scenery.update(0, this.rig.camera.position, this.rig.camera.far);
        }
        this.updateBlobShadows();
        // replace the primed frame so the player never sees a flash of rain/flames
        this.renderFrame();
    }

    /**
     * Match-start warm-up that keeps the menu→match CSS dive smooth. The dive runs on
     * the compositor, but that shares the GPU process with WebGL: a synchronous compile
     * or a burst of 2K texture uploads stalls it, and the zoom stutters. So: wait for
     * the detailed ground / meadow materials, compile in parallel on the driver's
     * threads (KHR_parallel_shader_compile via compileAsync), upload the textures a
     * few per frame, and only then let the game loop (and its camera intro) start.
     */
    private async warmUpForMatchStart(): Promise<void> {
        // with a start barrier the own load fills 90% — the rest is everyone else
        const share = this.startBarrier ? 0.9 : 1;
        const report = (fraction: number, step: MatchLoadStep) =>
            this.onLoadProgress?.(fraction * share, step === 'done' && this.startBarrier ? 'waiting' : step);
        await Promise.resolve();
        report(0, 'ground');
        await Promise.all([this.map.groundReady, this.scenery.meadowReady]);
        if (this.disposed) return;
        report(0.35, 'shaders');
        this.primeForWarm();
        // what the first battle draws, drawn here once: its post passes and the wreckage of the buildings.
        // Compiled at "End deployment" instead, they froze the game for a second or more.
        this.syncPostFx('battle');
        const wrecks: { wreck: Object3D; free: () => void }[] = [];
        try {
            for (const root of this.buildingRoots()) {
                for (const one of wrecksToWarm(root, this.renderer)) {
                    wrecks.push(one);
                    this.scene.add(one.wreck);
                    await new Promise<void>((r) => requestAnimationFrame(() => r()));
                    if (this.disposed) return;
                }
            }
            await compileFor(this.renderer, this.postFx.sceneTarget, this.scene, this.rig.camera);
            if (this.disposed) return;
            report(0.75, 'textures');
            await this.uploadTexturesSpread((done) => report(0.75 + 0.25 * done, 'textures'));
            if (this.disposed) return;
            this.sun.shadow.needsUpdate = true;
            this.renderFrame();
        } finally {
            // (also when the match was left while it loaded)
            for (const { wreck, free } of wrecks) {
                wreck.removeFromParent();
                free();
            }
        }
        this.syncPostFx();
        this.restoreAfterWarm();
        report(1, 'done');
    }

    // ── the start barrier (fresh multiplayer matches) ───────────────────────

    /** the chat over the loading screen (the rest of the HUD waits for the fly-in) */
    showChatDuringIntro(): void {
        this.hud.setChatIntroVisible(true);
    }

    private createStartBarrier(): void {
        const star = this.star!;
        const humans = this.seats.flatMap((def, i) => (def.controller === 'human' ? [i as SeatId] : []));
        // the host knows who is connected; a guest learns the rest from the host
        const connected = star.role === 'host' ? new Set(star.hub.connectedSeats()) : null;
        const expected = connected ? humans.filter((seat) => seat === this.humanSeat || connected.has(seat)) : humans;
        if (expected.length <= 1) return;
        let release!: () => void;
        const promise = new Promise<void>((r) => (release = r));
        this.startBarrier = { expected, loaded: new Set(), selfLoaded: false, released: false, release, promise, timers: [] };
    }

    /** this client is loaded: report it, then wait for the go (no barrier: at once) */
    private passStartBarrier(): Promise<void> | undefined {
        const b = this.startBarrier;
        if (!b || this.disposed || !this.star) return undefined;
        b.selfLoaded = true;
        b.loaded.add(this.humanSeat);
        const star = this.star;
        if (star.role === 'host') {
            b.timers.push(setTimeout(() => this.releaseStartBarrier(true), START_BARRIER_HOST_TIMEOUT_MS));
            this.checkStartBarrier();
        } else {
            const send = () => {
                if (!b.released && !this.disposed) star.session.send({ type: 'starLoaded' });
            };
            send();
            const resend = setInterval(() => {
                if (b.released || this.disposed) clearInterval(resend);
                else send();
            }, START_BARRIER_RESEND_MS);
            b.timers.push(resend as unknown as ReturnType<typeof setTimeout>);
            b.timers.push(setTimeout(() => this.releaseStartBarrier(false), START_BARRIER_GUEST_TIMEOUT_MS));
            this.reportStartWait();
        }
        return b.promise;
    }

    /** host: everyone in (or gone)? then go — and tell the guests either way who is in */
    private checkStartBarrier(): void {
        const b = this.startBarrier;
        if (!b || b.released || !this.star || this.star.role !== 'host') return;
        const connected = new Set(this.star.hub.connectedSeats());
        // a player who dropped out while loading isn't waited for
        b.expected = b.expected.filter((seat) => seat === this.humanSeat || connected.has(seat));
        this.star.hub.broadcast({ type: 'starLoadState', loaded: [...b.loaded], expected: b.expected });
        if (b.selfLoaded && b.expected.every((seat) => b.loaded.has(seat))) this.releaseStartBarrier(true);
        else this.reportStartWait();
    }

    /** the go: host tells the guests; everyone starts */
    private releaseStartBarrier(broadcast: boolean): void {
        const b = this.startBarrier;
        if (!b || b.released) return;
        b.released = true;
        for (const timer of b.timers) clearTimeout(timer);
        if (broadcast && this.star?.role === 'host') this.star.hub.broadcast({ type: 'starAllLoaded' });
        this.onLoadProgress?.(1, 'done');
        b.release();
    }

    /** the loading bar: own load done, these players still loading */
    private reportStartWait(): void {
        const b = this.startBarrier;
        if (!b || b.released || !b.selfLoaded) return;
        const ready = b.expected.filter((seat) => b.loaded.has(seat));
        const waiting = b.expected.filter((seat) => !b.loaded.has(seat));
        const nameOf = (seat: SeatId) => this.seats[seat]?.name ?? '?';
        this.onLoadProgress?.(0.9, 'waiting', {
            ready: ready.length,
            total: b.expected.length,
            waiting: waiting.map(nameOf),
            readyNames: ready.map(nameOf),
        });
    }

    /** the barrier's messages (host and guest) — true when `msg` was one */
    private onStartBarrierMessage(msg: NetMessage, fromSeat: SeatId | undefined, isHost: boolean): boolean {
        if (msg.type === 'starLoaded') {
            const b = this.startBarrier;
            if (isHost && b && fromSeat !== undefined && !b.released) {
                b.loaded.add(fromSeat);
                this.checkStartBarrier();
            } else if (isHost && b?.released && fromSeat !== undefined) {
                // a late repeat after the go: tell that guest again
                if (this.star?.role === 'host') this.star.hub.broadcast({ type: 'starAllLoaded' });
            }
            return true;
        }
        if (msg.type === 'starLoadState') {
            const b = this.startBarrier;
            if (!isHost && b && !b.released) {
                b.expected = msg.expected;
                for (const seat of msg.loaded) b.loaded.add(seat);
                this.reportStartWait();
            }
            return true;
        }
        if (msg.type === 'starAllLoaded') {
            if (!isHost) this.releaseStartBarrier(false);
            return true;
        }
        return false;
    }

    /** upload every texture the scene uses, a slice of the frame at a time */
    private async uploadTexturesSpread(onProgress?: (done: number) => void): Promise<void> {
        const found = new Set<Texture>();
        const add = (v: unknown) => {
            const t = v as Texture | null;
            if (t?.isTexture && !(t as Texture & { isRenderTargetTexture?: boolean }).isRenderTargetTexture) {
                found.add(t);
            }
        };
        this.scene.traverse((o) => {
            const m = (o as Mesh).material as Material | Material[] | undefined;
            if (!m) return;
            for (const mat of Array.isArray(m) ? m : [m]) {
                for (const v of Object.values(mat)) add(v);
                // custom samplers live in the compiled material's uniforms
                const uniforms = (this.renderer.properties.get(mat) as { uniforms?: Record<string, { value: unknown }> })
                    .uniforms;
                if (uniforms) for (const k in uniforms) add(uniforms[k]!.value);
            }
        });
        const list = [...found];
        let i = 0;
        while (i < list.length) {
            const t0 = performance.now();
            while (i < list.length && performance.now() - t0 < TEXTURE_UPLOAD_BUDGET_MS) {
                this.renderer.initTexture(list[i++]!);
            }
            onProgress?.(i / list.length);
            await new Promise<void>((r) => requestAnimationFrame(() => r()));
            if (this.disposed) return;
        }
    }

    /**
     * Live-applies prefs from the settings menu: scenery rebuild, DPR cap,
     * and unit shadow casting. Re-warms GPU programs when graphics tiers change
     * so new shadow/fog/fire variants are compiled before the next combat frame.
     */
    private applyPrefs(): void | Promise<void> {
        if (this.disposed) return;
        const p = prefs();
        // the controls exist from the constructor on (this listener is registered a bit earlier)
        if (this.controls) this.controls.smoothing = CAMERA_SMOOTHING_TUNING[p.cameraSmoothing];
        const gpuDirty =
            p.fireVfx !== this.appliedFireVfx ||
            p.shadows !== this.appliedShadows ||
            p.scenery !== this.appliedScenery ||
            p.groundEffects !== this.appliedGroundEffects ||
            effectiveDpr() !== this.renderer.getPixelRatio();
        // The overlay can flip live; DebugLog.enabled is readonly, so the
        // recorded timeline still follows whatever was set when the match began.
        this.debug?.setEnabled(debugEnabled());
        this.syncDebugDumpButton();
        this.applyRenderPrefs();
        this.applySceneryQuality();
        audio.applyPrefs();
        audio.unlock();
        if (gpuDirty) {
            this.warmGpuPrograms();
            return this.warmDetailedGround();
        }
    }

    private applyRenderPrefs(): void {
        const dpr = effectiveDpr();
        if (this.renderer.getPixelRatio() !== dpr) {
            this.renderer.setPixelRatio(dpr);
            this.resize(this.wrapper.clientWidth, this.wrapper.clientHeight);
        }
        this.syncPostFx();
        this.unitInstances.applyShadowPref(prefs().shadows);
        this.meteorFx.applyShadowPref(prefs().shadows);
        this.unitInstances.applyDeadPref(prefs().renderDeadUnits);
        this.applyShadowQuality();
        const fireVfx = prefs().fireVfx;
        if (fireVfx !== this.appliedFireVfx) {
            this.appliedFireVfx = fireVfx;
            this.fireFx.setQuality(fireVfx);
            this.acidFx.setQuality(fireVfx);
            this.projectileRenderer.setQuality(fireVfx);
            this.map.setFireCharcoalGround(fireUsesTongues(fireVfx));
            this.map.setFirePatches(true, fireGroundPatchesFine(fireVfx), fireVfx === 'ultra');
        }
    }

    /** Live-applies sun shadow map type, resolution, blob discs, and unit casters. */
    private applyShadowQuality(): void {
        const tier = prefs().shadows;
        const scenery = prefs().scenery;
        const useMap = shadowUsesMap(tier);
        const useBlobs = tier !== 'off';
        const wasMap = this.renderer.shadowMap.enabled;
        const prevType = this.renderer.shadowMap.type;

        this.renderer.shadowMap.enabled = useMap;
        this.sun.castShadow = useMap;
        this.blobShadows.setEnabled(useBlobs);
        this.shadowMapFrame = 0;

        if (useMap) {
            // PCF at every tier (BasicShadowMap turned wall acne into crawling
            // zebra stripes as the sun lerped). High/ultra soften it through
            // shadow.radius below. Never PCFSoftShadowMap: three 0.185 only
            // swaps it for PCF inside its shadow pass, so any shader compiled
            // before that pass (the water mirror, a material recompile after a
            // prefs change) got the wrong shadow sampling and threw
            // GL_INVALID_OPERATION "texture format and sampler type mismatch".
            const type: ShadowMapType = PCFShadowMap;
            this.renderer.shadowMap.type = type;

            const res = shadowMapSize(tier, scenery);
            if (this.sun.shadow.mapSize.x !== res) {
                this.sun.shadow.mapSize.set(res, res);
                this.sun.shadow.map?.dispose();
                this.sun.shadow.map = null;
            }

            this.sun.shadow.radius =
                tier === 'high' || tier === 'ultra' ? shadowSoftRadius(tier) : 1;
            // stronger than the constructor default so unit shadows read
            // clearly on the bright grass (blob discs set the reference look)
            this.sun.shadow.intensity = SHADOW_INTENSITY;
            // Ortho frustum is huge (~texel 0.8wu on medium) so default bias 0
            // self-shadows building walls. Push along the normal by ~half a texel.
            const extent = Math.max(this.map.halfW, this.map.halfH) + 280;
            const texel = (2 * extent) / res;
            this.sun.shadow.bias = -0.0004;
            this.sun.shadow.normalBias = Math.max(0.1, texel * 0.5);
            this.sun.shadow.autoUpdate = shadowUpdateStride(tier) === 1;
            this.sun.shadow.needsUpdate = true;
        }

        // three bakes shadow receiving/filtering into compiled shaders — a
        // pass on/off toggle or filter change needs a material recompile
        if (wasMap !== useMap || (useMap && prevType !== this.renderer.shadowMap.type)) {
            this.scene.traverse((o) => {
                const m = (o as Mesh).material as
                    | import('three').Material
                    | import('three').Material[]
                    | undefined;
                if (!m) return;
                for (const mat of Array.isArray(m) ? m : [m]) mat.needsUpdate = true;
            });
        }

        // Ultra: the board's own hills throw shadows onto it, so slopes read on plain grass
        const groundCasts = useMap && tier === 'ultra';
        if (this.groundMesh.castShadow !== groundCasts) {
            this.groundMesh.castShadow = groundCasts;
            if (useMap) this.sun.shadow.needsUpdate = true;
        }

        this.unitInstances.applyShadowPref(tier);
        this.meteorFx.applyShadowPref(tier);
        this.appliedShadows = tier;
    }

    private updateBlobShadows(): void {
        const tier = prefs().shadows;
        if (tier === 'off') return;
        // beside a cast shadow: only the dark spot under the feet, none under a flyer
        const contact = !shadowUsesBlobs(tier);
        const size = contact ? 0.8 : 1.15;
        // the disc list is kept between frames (no object per unit per frame)
        const sources = this.blobSources;
        let n = 0;
        const add = (x: number, z: number, radius: number): void => {
            const s = (sources[n++] ??= { x: 0, z: 0, radius: 0 });
            s.x = x;
            s.z = z;
            s.radius = radius;
        };
        if (this.sim && this.phase === 'battle') {
            for (const a of this.sim.actors) {
                if (!a.alive) continue;
                const t = a.unit.type;
                if (t.structure || t.extra) continue;
                // flyers keep a (smaller) disc projected onto the ground below them
                const flying = a.altitude > 0;
                if (flying && contact) continue;
                const blobMul = t.blobShadowScale ?? 1;
                add(a.rx, a.rz, Math.max(0.35, a.radius * (flying ? 0.9 : size) * blobMul));
            }
        } else {
            for (const unit of this.placement.allUnits()) {
                if (unit.consumed || unit.destroyed) continue;
                if (!this.placement.enemyIntelVisible(unit)) continue;
                const t = unit.type;
                if (t.structure || t.extra) continue;
                if (contact && unit.flightCeiling() > 0) continue;
                // packs are several mechs — one disc per member, not per pack
                const blobMul = t.blobShadowScale ?? 1;
                for (const p of this.placement.visibleMemberWorldPositions(unit)) {
                    add(p.x, p.z, Math.max(0.35, t.collisionRadius * size * blobMul));
                }
            }
        }
        sources.length = n;
        this.blobShadows.sync(sources);
    }

    /** {@link updateBlobShadows}' disc list, reused frame to frame */
    private readonly blobSources: BlobShadowSource[] = [];

    /** Throttled shadow-map refresh for the Medium tier. */
    private tickShadowMapUpdate(): void {
        if (!shadowUsesMap()) return;
        const stride = shadowUpdateStride();
        if (stride === 1) {
            this.sun.shadow.autoUpdate = true;
            return;
        }
        this.sun.shadow.autoUpdate = false;
        this.shadowMapFrame = (this.shadowMapFrame + 1) % stride;
        if (this.shadowMapFrame === 0) {
            this.sun.shadow.needsUpdate = true;
        }
    }

    /**
     * Editor only: the meshes being sculpted are the truth — point the sim's
     * board relief and the outer height at them, re-drape the deploy grid and
     * move decorations and units onto the new ground. (A match on a static map
     * set its heights once, before the ground was built.)
     */
    private bindLandscapeHeights(): void {
        if (this.editorMode !== 'author') return;
        const board = boardSamplerFromMesh(this.groundMesh, this.map);
        if (board) this.map.setReliefOverride(board);
        const outerMesh = this.scenery.getOuterGroundMesh();
        const outer = outerMesh ? outerSamplerFromMesh(outerMesh, this.map) : null;
        registerOuterHeight(outer ?? ((x, z) => this.scenery.outerHeightAt(x, z)));
        this.map.applyReliefToMesh(this.gridOverlay);
        this.scenery.reseatGroundedDecorations();
        for (const u of this.placement.allUnits()) {
            u.seatMembers(u.view.position.x, u.view.position.z);
        }
    }

    /**
     * Live-applies the scenery / ground-effects prefs from the settings menu:
     * rebuilds the ground, the outer world (incl. weather hooks) and the shadow map.
     */
    private applySceneryQuality(): void {
        const scenery = prefs().scenery;
        const groundEffects = prefs().groundEffects;
        if (
            scenery === this.appliedScenery &&
            groundEffects === this.appliedGroundEffects
        ) {
            return;
        }
        if (this.disposed) return;
        this.appliedScenery = scenery;
        this.appliedGroundEffects = groundEffects;
        this.map.setGroundEffects(groundEffects);
        this.sandBootstrapped = false;

        // ownMaps: the tree's material maps are its own (the ground's painted board, the
        // overlay's five full-board canvases — ~32 MB of graphics memory each): free them too,
        // or every settings change left ~200 MB behind. (A shared one — the overlay's occupied
        // cells — is uploaded again on its next use.) Scenery shares model textures: not there.
        const disposeTree = (root: Object3D, ownMaps = false) =>
            root.traverse((o) => {
                const m = o as Mesh;
                if (!m.isMesh) return;
                m.geometry.dispose();
                for (const mat of Array.isArray(m.material) ? m.material : [m.material]) {
                    if (ownMaps) (mat as import('three').MeshBasicMaterial).map?.dispose();
                    mat.dispose();
                }
            });

        // the editor's unsaved work survives the rebuild: rebuild from it, as if it were the map
        const editing = this.editorSession?.shownTerrain() ?? null;
        if (editing) this.map.setReliefOverride(landscapeBoardSampler(editing));

        // battlefield ground + grid overlay (keep its current visibility)
        this.scene.remove(this.groundMesh);
        disposeTree(this.groundMesh, true);
        this.map.disposeGroundTextures();
        // the tiled ground / scenery photo textures of the old settings (other anisotropy → other GPU copies)
        releaseWorldTextures();
        this.groundMesh = this.map.createMesh();
        this.scene.add(this.groundMesh);
        const gridVisible = this.gridOverlay.visible;
        this.scene.remove(this.gridOverlay);
        disposeTree(this.gridOverlay, true);
        this.gridOverlay = this.map.createOverlayMesh(seatLane(this.seats, this.humanSeat));
        this.gridOverlay.visible = gridVisible;
        this.scene.add(this.gridOverlay);

        // outer world + weather (restore the current atmosphere)
        const weatherSnapshot = this.weather?.snapshot ?? null;
        this.scene.remove(this.scenery.group);
        disposeTree(this.scenery.group);
        this.scenery.disposeWaterReflection();
        this.scenery = new Scenery(this.map, this.seed, editing ?? this.landscape);
        this.scenery.setWaterMirror(this.effectToggles.isEnabled('waterMirror'));
        this.scenery.setLakeBed(this.effectToggles.isEnabled('lakeBed'));
        this.scene.add(this.scenery.group);
        if (sceneryWeatherFx(scenery)) {
            if (!this.scene.fog) this.scene.fog = new Fog(THEME.sky, THEME.fogNear, THEME.fogFar);
            this.weather = this.scenery.createWeather(
                this.scene,
                this.sun,
                this.hemi,
                this.renderer,
                seedFrom(this.seed, 'weather'),
                this.effectToggles,
            );
            if (weatherSnapshot) this.weather.restore(weatherSnapshot);
            // weather was off until now: the round's own scene, not the default spring
            else this.applyRoundScene(Math.max(1, this.round), true);
            this.scenery.attachSun(this.sun);
        } else {
            // weather off: no fog and the default calm daylight
            this.weather = null;
            this.scene.fog = null;
            (this.scene.background as Color).setHex(THEME.sky);
            this.sun.color.setHex(THEME.sun);
            this.sun.intensity = THEME.sunIntensity;
            this.sun.position.set(120, 160, 80);
            this.hemi.color.setHex(THEME.hemiSky);
            this.hemi.groundColor.setHex(THEME.hemiGround);
            this.scenery.attachSun(this.sun);
            this.hemi.intensity = THEME.hemiIntensity;
        }

        // (from the pause menu no frame updates it until the game goes on)
        this.scenery.update(0, this.rig.camera.position, this.rig.camera.far);

        const outer = this.scenery.getOuterGroundMesh();
        if (outer) this.editorSession?.reattach(outer, this.groundMesh);
        this.bindLandscapeHeights();

        // shadow resolution (force the render target to reallocate)
        this.applyShadowQuality();

        this.rig.setWorldFar(sceneryCameraFar(scenery));

        // ground-mist strength is baked into the fog shader chunk — re-bake
        // for the new tier and recompile every fogged material still alive
        // (the rebuilt ground/scenery materials compile fresh anyway)
        this.heightMistBase = sceneryHeightFog(scenery);
        this.applyHeightMistStrength();
        this.enforceCinemaWorld();
    }

    /**
     * `keepStarSession`: used by a full guest-side resync rebuild
     * (`onNeedsFullResync`) — skips touching `this.star.session` AT ALL
     * (neither `.close()` nor `.discard()`), for two different reasons
     * depending on which trigger is rebuilding:
     * - A real reconnect: `this.star.session` here is the OLD, already-dead
     *   pre-redial session — `StarGuestSession`'s own `fireClose()` already
     *   stopped ITS liveness/detached ITS peer-error listener before we
     *   ever got here, so there's nothing left to clean up except
     *   `.close()`'s `peer.destroy()` — which would kill the shared
     *   `Peer` object (see `StarGuestSession`'s own doc comment: `peer`
     *   is reused across every redial) that the brand-new, already-
     *   reconnected session the replacement `Game` is about to use needs.
     * - A hash-mismatch resync (connection never dropped): `this.star.session`
     *   here IS the exact SAME live object the replacement `Game` will keep
     *   using. Calling `.discard()` on it would stop its liveness watchdog
     *   for good — `StarGuestSession`'s watchdog is created once, in its
     *   constructor, never restarted — silently disabling drop detection
     *   on this connection for the rest of the match.
     * Either way the right move is the same: don't call anything on it.
     */
    destroy(opts?: { keepStarSession?: boolean }): void {
        if (this.disposed) return;
        // a battle left while watched (a round jump, a film's rebuild): what was moved so far is kept
        this.storeCameraPath();
        tellPlugins('match-end', this);
        this.disposed = true;
        setDiagnosticsMatch(null);
        // Drop an unfinished manual clip; always tear down the rolling buffer.
        if (videoRecorder.recording) this.hud.endRecordingHint(false);
        videoRecorder.stopAll();
        // Audio is a process-wide singleton — stop battle beds here or they
        // keep looping after quit-to-menu (pause freezes sync, destroy must cut).
        audio.stopBeamLoops();
        setAudioUnitTypes(null); // back to the base game's sound sizes
        this.introActive = false;
        this.outroActive = false;
        this.onMatchIntroProgress = null;
        this.onMatchIntroDone = null;
        this.onMatchOutroProgress = null;
        this.outroDone = null;
        this.deferredStarterOffer = null;
        this.deferredRoundOffer = false;
        this.introCardsRevealed = false;
        this.onStateCheckpoint = null;
        this.onReplayPhase = null;
        this.onReplayRound = null;
        this.onPracticeDone = null;
        this.onReturnToMenu = null;
        this.onRetryLastRound = null;
        this.onStartTutorial = null;
        this.editorLinks = null;
        this.onNextScenario = null;
        this.onScenarioWon = null;
        this.onRematch = null;
        this.onStarRematch = null;
        this.onStarRematchStart = null;
        (window as unknown as { mechiliHorde?: (() => unknown) | undefined }).mechiliHorde = undefined;
        (window as unknown as { mechiliBenchmark?: unknown }).mechiliBenchmark = undefined;
        if ((window as unknown as { mechiliGame?: Game }).mechiliGame === this) (window as unknown as { mechiliGame?: Game }).mechiliGame = undefined;
        this.editorSession?.dispose();
        this.editorSession = null;
        this.onConnectionLost = null;
        // network/backend teardown FIRST, before any rendering/HUD disposal
        // below — those touch three.js/pixi resources and a stray exception
        // partway through would abort the rest of this function, silently
        // skipping whatever hadn't run yet. Telling the backend "this room
        // is gone" (spectateRegistration.stop → lobbyLeave) is the one thing
        // here with an externally-visible consequence if it's skipped (a
        // room stays listed until its 15s TTL lapses, or indefinitely if the
        // heartbeat interval itself never gets cleared) — it goes first so
        // it always runs regardless of what happens to the rest of this
        // function.
        // keepStarSession skips this whole branch (see its own doc comment
        // on the destroy() signature).
        if (!opts?.keepStarSession) {
            if (this.star?.role === 'host') this.star.hub.close();
            else if (this.star?.role === 'guest') this.star.session.close();
        }
        // stop an in-flight redial from quietly retrying for the rest of its
        // grace window after we've already left — everything it would do on
        // success/failure is separately disposed-guarded either way, this
        // just avoids the pointless background work
        this.starRedialAbort?.abort();
        this.starRedialAbort = null;
        this.spectatorHub?.close();
        this.spectatorHub = null;
        this.spectateRegistration?.stop();
        this.spectateRegistration = null;
        this.spectateSession?.close();
        this.spectateSession = null;
        this.framePacer.dispose();
        clearLook();
        this.pixiApp.ticker.remove(this.boundTick);
        window.removeEventListener('keydown', this.onEscapeKey);
        window.removeEventListener('pagehide', this.onPageHide);
        // the deployment shade is shared by every fogged material — never leave it on
        setDeployShade(0);
        window.removeEventListener('resize', this.onWindowResize);
        for (const dispose of this.inputDisposers) dispose();
        this.inputDisposers.length = 0;
        this.placement.dispose();
        this.blobShadows.dispose();
        this.unitInstances.dispose();
        setUnitInstanceRenderer(null);
        this.wallBatches.dispose();
        setWallBatches(null);
        this.rallyVisuals.dispose();
        this.spellVisuals.dispose();
        this.hammerFx.dispose();
        this.meteorFx.dispose();
        this.cloudFx.dispose();
        this.dragonFx.dispose();
        this.buildingHazardFx.clear();
        endBuildingBreakup();
        endBuildingDamage();
        setBreakupDust(null);
        setRubbleSource(null);
        // quitting from the pause menu must not leave the menu's SFX frozen
        audio.setTimeScale(1);
        this.conversionFx.dispose();
        this.iceBlocks.dispose();
        this.iceTrailFx.dispose();
        this.acidSprayFx.dispose();
        this.oilDripFx.dispose();
        this.acidFx.dispose();
        this.hordeMarkers.dispose();
        this.strongholdFlags.dispose();
        this.strongholdCommanders.dispose();
        this.towerDebuffFx.dispose();
        this.collapseFx.dispose();
        this.stoneChips.dispose();
        clearWardDomes();
        this.controls.dispose();
        this.gamepad.dispose();
        this.padHints.dispose();
        this.tutorial?.dispose();
        this.hud.destroy();
        this.hpBars.destroy();
        this.saleTags?.destroy();
        this.hpDrawFx.destroy();
        clearScreenShake();
        this.debug.destroy();
        this.debugDumpButton?.destroy();
        this.sendReportButton?.destroy();
        this.scene.overrideMaterial = null;
        this.clayOverride.dispose();
        this.wireOverride.dispose();
        this.normalsOverride.dispose();
        for (const node of [...this.pixiApp.canvas.children]) {
            if (node instanceof HTMLElement) node.remove();
        }
        this.scenery.disposeWaterReflection();
        disposeScene(this.scene);
        this.postFx.dispose();
        this.skyLight?.dispose();
        this.renderer.dispose();
    }

    /** Scene draw — composer when bloom/vignette are on, otherwise direct. */
    private renderFrame(): void {
        // once for every draw of the scene below (mirror, shadows, frame, post passes)
        updateMatricesCalm(this.scene);
        this.syncLookFrame();
        this.syncSkyLight();
        if (shadowUsesMap() && !this.filmSharedLight) {
            this.rig.camera.updateMatrixWorld();
            const reach = Math.max(this.map.halfW, this.map.halfH) + 60;
            // the lower presets redraw the shadow map every few frames only: a moved box can't wait
            if (fitShadowToView(this.sun, this.rig.camera, reach, this.sun.shadow.mapSize.x)) this.sun.shadow.needsUpdate = true;
        }
        // the stats count the whole frame — reflection, shadows, scene, post passes — not only
        // its last pass (autoReset off, see the renderer setup)
        this.renderer.info.reset();
        // set again each frame: the AO pass (GTAOPass) leaves scene.overrideMaterial null after its own draw
        this.scene.overrideMaterial = this.materialDebugOverride();
        // ultra water: the mirrored view has to exist before the frame that shows it
        // (the world only: units and effects stay out of the mirror, see waterReflection.ts)
        if (!this.filmSharedLight) this.scenery.renderWaterReflection(
            this.renderer,
            this.scene,
            this.rig.camera,
            new Set<Object3D>([this.scenery.group, this.groundMesh]),
        );
        if (this.postFx.enabled) {
            // ultra fire: heat shimmer over burning ground
            const haze = prefs().fireVfx === 'ultra' && fireLiveUniform.value > 0.5 ? this.map.hazardTexture() : null;
            this.postFx.setHeatHaze(haze, this.map.halfW, this.map.halfH, this.time);
            this.postFx.render();
        } else this.renderer.render(this.scene, this.rig.camera);
    }

    private skyLight: SkyLight | null = null;
    private skyLightAt = 0;

    /** ambient light and reflections from the sky of the moment, not from a fixed indoor room */
    private syncSkyLight(): void {
        if (!this.weather) return;
        this.skyLight ??= new SkyLight(this.renderer);
        const s = this.weather.skyNow;
        const now = performance.now();
        const env = this.skyLight.update({ zenith: s.skyZenith, mid: s.skyMid, horizon: s.skyHorizon, ground: s.hemiGround, sun: s.sun, sunIntensity: s.sunIntensity, sunPos: s.sunPos }, (now - this.skyLightAt) / 1000);
        this.skyLightAt = now;
        if (env) this.scene.environment = env;
        // flat ground keeps the light it had: what the sun gains, the ambient gives up. Same brightness
        // in every weather, but the light has a direction and the shadows a depth
        const height = Math.max(0.05, s.sunPos.y / s.sunPos.length());
        const sunOnGround = (s.sunIntensity * luminance(s.sun) * height) / Math.PI;
        // a red dusk or a blue moon would dye the picture, and snow is bright enough
        const pale = Math.min(s.sun.r, s.sun.g, s.sun.b) / Math.max(s.sun.r, s.sun.g, s.sun.b, 1e-3);
        const wanted = SUN_SHARE * AMBIENT * Math.min(1, pale / 0.35) * (1 - this.scenery.groundSnowCover);
        const moved = Math.min(wanted, sunOnGround * SUN_LIFT);
        this.sun.intensity = s.sunIntensity * (1 + moved / Math.max(sunOnGround, 1e-4));
        this.scene.environmentIntensity = (AMBIENT - moved) / Math.max(0.005, this.skyLight.brightness);
        // the shadows were dug below zero light, which turns pale things in them navy: what the ambient
        // gives up already darkens them, only the rest is still dug
        const dug = Math.max(0, (SHADOW_INTENSITY - 1) * sunOnGround - moved);
        this.sun.shadow.intensity = 1 + dug / Math.max(sunOnGround + moved, 1e-4);
    }

    /** the picture's look for this frame (lookFx.ts): the low sun, the grade and the rim always —
     *  on a phone the grade and sun only; the grass's repeat hidden and the cloud shadows with the
     *  scenery (the plain grass is low/medium's, the clouds high/ultra's) */
    private syncLookFrame(): void {
        const touch = touchFirstDevice();
        const scenery = prefs().scenery;
        const sun = this.sun.position;
        const len = Math.hypot(sun.x, sun.y, sun.z) || 1;
        setLookFrame({
            time: this.time,
            sunHeight: sun.y / len,
            snowCover: this.scenery.groundSnowCover,
            sunLift: true,
            grade: true,
            untiled: !touch,
            rim: !touch,
            // drifting: not where the system asks for less motion
            clouds: !touch && (scenery === 'high' || scenery === 'ultra') && !reducedMotion(),
        });
    }

    /** Vignette / bloom in combat; AO also in build so placement stays readable. The sharpening
     *  (it rides on the post effects' level: high sharpens, ultra adds local contrast) both. */
    private syncPostFx(phase = this.phase): void {
        const p = prefs();
        const look = touchFirstDevice() ? 'off' : p.bloom;
        if (phase === 'battle') {
            this.postFx.setEffects(p.vignette, p.bloom, p.ao, look);
            this.fireFx.setBloomComp(p.bloom);
            this.conversionFx.setBloomComp(p.bloom);
        } else {
            this.postFx.setEffects('off', 'off', p.ao, look);
            this.fireFx.setBloomComp('off');
            this.conversionFx.setBloomComp('off');
        }
        // Winter snow sits above the default bloom floor — lift threshold with cover.
        this.postFx.setSnowCover(this.scenery.groundSnowCover);
    }

    /**
     * Each side's buildings (anchors shared with BattleMap so the ground
     * relief stays flat underneath). The Stronghold is the shared castle —
     * ONE per side, centered at the back, regardless of seat count: the
     * joint objective both seats on a side defend together. The Command
     * Tower and Research Center instead spawn once per SEAT, each pair
     * confined to that seat's own half-lane (mirrors {@link seatLane}'s
     * left/right split already used for deploy zones), so a 2-seat side
     * gets two independent tower pairs flanking the one shared Stronghold,
     * instead of a single pair both teammates used to share.
     * The Year: the attacker gets a Tent (lifeline + shops) at the stronghold
     * pad instead of the full base; the defender keeps Stronghold + towers.
     */
    private spawnTowers(): void {
        if (this.tutorial) {
            this.tutorial.spawnBaseTowers();
            return;
        }
        if (this.scenario) {
            applyScenario(this.scenarioHost(), this.scenario);
            return;
        }
        this.spawnBaseBuildings(() => true);
        const walls = wallsModeOption(this.settings.walls);
        if (walls === 'prebuilt' || walls === 'prebuiltArchers') this.spawnPrebuilt(walls === 'prebuiltArchers');
    }

    /**
     * Walls: Prebuilt — every seat whose side gets walls starts with the AI's
     * full fortress (aiWalls' plan, its fixed gates made), free and standing
     * from round 0, so it can't be moved like a pack bought this round.
     * Prebuilt + archers also mans every archer post its seat may take on the
     * side's Stronghold and Vanguard (garrisonSeatSlots). In a Siege only the
     * defender gets them.
     *
     * Whatever a seat got for free is added up, and every seat that got less
     * than the one with the most (a Siege's attacker: no walls, no Stronghold
     * to man; a lane where fewer pieces fit) gets the difference as start
     * money — so the prebuilt start is even, whichever buildings a mode hands
     * out. Same order on every client (seats, then the plan), so unit ids agree.
     */
    private spawnPrebuilt(withArchers: boolean): void {
        const wall = this.types.byId(AI_WALL_ID);
        const gateType = wall?.wall?.makeGate ? this.types.byId(wall.wall.makeGate.typeId) : null;
        if (!wall) return;
        const attacker = isSiege(this.settings) ? this.yearAttackerTeam() : null;
        /** what each seat got for free */
        const worthOf = new Map<SeatId, number>();
        for (const team of ['player', 'enemy'] as const) {
            for (const seat of seatIdsOf(this.seats, team)) worthOf.set(seat, 0);
            if (!yearBoardExtraAllowed(attacker, team, wall.id, 'prebuilt')) continue;
            for (const seat of seatIdsOf(this.seats, team)) {
                const plan = orderedWallPlan(this.placement, team, seat, wall);
                const gates = new Set(gateType?.wall ? planGateSlots(this.placement, team, plan) : []);
                let worth = 0;
                for (const slot of plan) {
                    if (!this.placement.canPlaceAt(team, seat, wall, slot.anchor, slot.rotated)) continue;
                    const gate = gates.has(slot) && gateType ? gateType : null;
                    const unit = this.placement.spawn(gate ?? wall, slot.anchor, team, slot.rotated, true, seat);
                    if (!unit) continue;
                    unit.setWallTurn(slot.rotated, slot.flipped);
                    worth += this.economy.costOf(wall) + (gate ? wall.wall!.makeGate!.cost : 0);
                    if (gate) {
                        unit.upgradePaid = wall.wall!.makeGate!.cost;
                        unit.refreshLevelBadge();
                    }
                }
                if (withArchers) worth += this.spawnPrebuiltGarrisons(team, seat);
                worthOf.set(seat, worth);
            }
        }
        // even it out: the difference to the best-off seat, as money — in a Siege only a
        // share of it, the attacker's extra buy each round is the rest (SIEGE_ATTACKER_EXTRA_BUYS)
        const share = attacker ? SIEGE_ATTACKER_MONEY_SHARE : 1;
        const most = Math.max(0, ...worthOf.values());
        for (const [seat, worth] of worthOf) {
            // a Siege share rounds down to a step of 25 (213 → 200, 228 → 225); the full difference stays exact
            if (worth < most) {
                const owed = share < 1 ? Math.floor(((most - worth) * share) / 25) * 25 : Math.round(most - worth);
                if (owed > 0) this.economy.credit(seat, owed);
            }
        }
    }

    /** mans every archer post `seat` may take on its side's garrisoned buildings; returns what they are worth */
    private spawnPrebuiltGarrisons(team: Team, seat: SeatId): number {
        let worth = 0;
        for (const keep of this.placement.allUnits().filter((u) => u.team === team && !u.destroyed && !!u.type.garrison)) {
            const posted = this.types.byId(keep.type.garrison!.unitTypeId);
            if (!posted) continue;
            // until the seat's own block of pads on it is full
            for (let guard = 0; guard < 32 && spawnGarrisonPost(this.placement, posted, keep, team, seat); guard++) {
                worth += postPrice(this.types, keep.type, this.settings.postedUnits);
            }
        }
        return worth;
    }

    /**
     * The scenario editor's matches (plan §8): author mode mounts the editor
     * over a board that never leaves the build phase; a test battle gets the
     * strip that leads back to it. The editing itself is the session's.
     */
    private startScenarioEditing(wrapper: HTMLElement, surface: HTMLElement): void {
        const draft = this.settings.scenario?.draft;
        if (!draft || !this.editorMode) return;
        if (this.editorMode === 'author') {
            // a sandbox deployment: every buyable unit, free purchases (the settings
            // already lift the deploy caps and fill the purse)
            this.economy.free = true;
            // and anything on the board may be moved, any time (no separate Move tool)
            this.placement.editorSandbox = true;
            // the editor's shop holds every type but the base buildings (see Hud editorShop)
            this.unlockedUnits[this.humanSeat] = editorShopTypes(this.types).map((t) => t.id);
            this.refreshShopHud();
            const missing = [...this.types.all()].filter((type) => !this.unitIconUrls.has(type.id));
            for (const [id, url] of renderAllUnitIcons(this.renderer, missing)) this.unitIconUrls.set(id, url);
            // the editor's shop has tiles for those too (buildings, off-roster types)
            this.hud.setUnitIcons(this.unitIconUrls);
        }
        const level = activeLevel().overlay;
        const game = this;
        this.editorSession = new EditorSession({
            mode: this.editorMode,
            draft,
            level: this.settings.level,
            board: {
                types: this.types,
                placement: this.placement,
                surface,
                wrapper,
                maxUnitLevel: this.settings.leveling.maxLevel,
                maxBuildingLevel: this.settings.towers.upgrade.maxLevel,
                prices: {
                    levelCostFactor: this.settings.leveling.levelCostFactor,
                    techCostEscalation: this.settings.economy.techCostEscalation,
                },
                gameVersion: formatGameVersion(GAME_VERSION),
                unitIcon: (typeId) => this.unitIconUrls.get(typeId) ?? null,
                sideSwitch: (view, onSwitch) => this.hud.setEditorSideSwitch(view, onSwitch),
                swingCamera: () => this.swingCameraHalfTurn(),
                terrainChrome: (on) => this.hud.setEditorTerrainMode(on),
                rebuild: (def) => this.rebuildScenarioBoard(def),
                capture: (baseBuildings) => {
                    const captured = captureScene(
                        { types: this.types, placement: this.placement, techTree: this.techTree, primarySeat: (team) => primarySeatOf(this.seats, team) },
                        baseBuildings,
                    );
                    const placements = this.captureScenePlacements();
                    if (placements.length > 0) captured.scene.placements = placements;
                    captured.scene.upgrades = {
                        player: this.boughtUpgrades(primarySeatOf(this.seats, 'player')),
                        enemy: this.boughtUpgrades(primarySeatOf(this.seats, 'enemy')),
                    };
                    captured.bagRunes = this.draftRunes(this.humanSeat);
                    return captured;
                },
                issues: (def) => normalizeScenario(def, this.types).issues,
                packageName: activeLevel().scenarios.size > 0 ? (activeLevel().meta?.def?.name ?? level?.id ?? null) : null,
            },
            links: () => this.editorLinks,
            quit: () => this.quitToMenu(),
            skipTest: () => this.skipTestBattle(),
            pauseExtras: (extras) => this.hud.setPauseExtras(extras),
            scene: this.scene,
            camera: this.rig.camera,
            map: this.map,
            meshes: () => ({ outer: this.scenery.getOuterGroundMesh(), ground: this.groundMesh }),
            plants: {
                getPlants: () => game.scenery.getAuthoredPlants(),
                getClears: () => game.scenery.getPlantClears(),
                paint: (kind, x, z, sc, yaw) => game.scenery.paintAuthoredPlant(kind, x, z, sc, yaw),
                erase: (x, z, r) => game.scenery.erasePlantsAt(x, z, r),
                setAll: (plants, clears) => game.scenery.setAuthoredPlants(plants, clears),
            },
            landscapeChanged: () => this.bindLandscapeHeights(),
            atmosphereChanged: (a) => {
                const fixed = a.rotate ? null : a;
                if (JSON.stringify(fixed) === JSON.stringify(this.rules.fixedAtmosphere)) return;
                this.rules.fixedAtmosphere = fixed && { ...fixed };
                this.applyRoundScene(Math.max(1, this.round), true);
            },
            heightAt: (x, z) => this.map.heightAt(x, z),
        });
    }

    /**
     * The test battle as a replay, to watch (and film) in the replay view — once it has
     * started (its deployment is in the log, so it plays out the same). False before.
     */
    private replayTestBattle(): boolean {
        if (this.editorMode !== 'test' || this.phase === 'build' || !this.editorLinks?.replay) return false;
        this.editorLinks.replay(this.exportReplay(), this.playerNames);
        return true;
    }

    /** a test battle straight to its result (the sim runs headless, then the board shows how it ended) */
    private skipTestBattle(): void {
        if (this.editorMode !== 'test' || this.phase !== 'battle' || !this.sim) return;
        while (!this.sim.finished) {
            this.sim.update(0.25);
            this.sim.consumeEvents();
        }
        this.sim.syncMeshes();
        this.endBattlePhase();
    }

    /** author mode: the board again from a draft — everything placed goes, the draft's scene comes back */
    private rebuildScenarioBoard(def: ScenarioDef): AppliedScene {
        const instances = getUnitInstanceRenderer();
        for (const unit of [...this.placement.allUnits()]) {
            instances?.unregisterUnit(unit);
            this.placement.removeUnit(unit);
        }
        this.techTree.clear();
        this.baseBuildingUnits.clear();
        this.hpBars.clear();
        this.selectedActor = null;
        this.takeBackScenarioGrants();
        // what was placed with spells and tactics comes from the draft again
        this.spellStamps.length = 0;
        this.oilStamps.length = 0;
        this.rallyRoutes.length = 0;
        const applied = applyScenario(this.scenarioHost(), def);
        resetOilFieldToBaseline({ oilField: this.oilField, oilBaseline: this.oilBaseline });
        this.cancelTacticPlacement();
        this.syncTacticVisuals();
        // the sandbox may move everything on the board, as if placed this round
        for (const unit of this.placement.allUnits()) unit.deployedRound = this.round;
        this.placement.refaceAll();
        // enemy intel panels read phase-start snapshots — the rebuilt board is the new start
        this.placement.captureIntelSnapshot();
        this.techIntelSnapshot = this.techTree.snapshotOwned();
        this.buildingIntelSnapshot = this.captureBuildingIntelSnapshot();
        this.refreshFlightAlts();
        return applied;
    }

    /** a finished test battle, counted from the sim before it is torn down */
    private testBattleSummary(sim: BattleSim): TestBattleSummary {
        const zero = () => ({ player: { standing: 0, total: 0 }, enemy: { standing: 0, total: 0 }, horde: { standing: 0, total: 0 } });
        const packs = zero();
        const members = { player: { alive: 0, total: 0 }, enemy: { alive: 0, total: 0 }, horde: { alive: 0, total: 0 } };
        for (const [unit, count] of sim.unitSurvivors()) {
            if (unit.summoned) continue;
            const team = unit.team;
            packs[team].total++;
            if (count.alive > 0) packs[team].standing++;
            members[team].total += count.total;
            members[team].alive += count.alive;
        }
        const playerLeft = packs.player.standing > 0;
        const enemyLeft = packs.enemy.standing > 0;
        const outcome = playerLeft && enemyLeft ? 'timeout' : playerLeft ? 'player' : enemyLeft ? 'enemy' : 'draw';
        const hp = buildHpDrawSources(sim, postedUnitsRules(this.settings.postedUnits).scores);
        return { outcome, seconds: sim.elapsed, packs, members, damage: { player: hp.damageToPlayer, enemy: hp.damageToEnemy } };
    }

    /** the narrow view of this match a scenario's board is applied through (plan §12.2) */
    private scenarioHost(): ScenarioHost {
        return {
            types: this.types,
            placement: this.placement,
            techTree: this.techTree,
            primarySeat: (team) => primarySeatOf(this.seats, team),
            spawnBaseBuildings: (want) => this.spawnBaseBuildings(want),
            grantInventory: (seat, spells, runes) => {
                this.tacticInventory[seat]!.push(...spells);
                this.itemInventory[seat]!.push(...runes);
                (this.scenarioGranted[seat] ??= []).push(...spells);
            },
            setUpgrades: (seat, bought) => {
                const { slots, picks } = this.freshRuneWorks();
                const forge = bought.forge ?? [];
                this.runeWorks.slots[seat] = Math.min(picks.length, Math.max(slots, forge.length));
                this.runeWorks.picks[seat] = picks.map((id, i) => forge[i] ?? id);
                this.runeWorks.levels[seat] = 1;
                this.boostState.attack[seat] = bought.attackBoost ?? 0;
                this.boostState.hp[seat] = bought.hpBoost ?? 0;
                this.unitLevel[seat] = bought.unitLevel ?? 1;
                this.packSize[seat] = bought.packSize ?? this.settings.packSize.start;
                this.recruitLevel[seat] = this.lastingUnitLevel(seat);
            },
            place: (seat, p) => this.placeFromScenario(seat, p),
        };
    }

    /** the forge as a match starts with it: the slots a seat owns, and a different element in each */
    private freshRuneWorks(): { slots: number; picks: string[] } {
        const costs = this.settings.runeWorks.slotCosts;
        const paidFrom = costs.findIndex((c) => c > 0);
        const runes = this.types.baseRuneIds;
        return { slots: paidFrom < 0 ? costs.length : paidFrom, picks: costs.map((_, i) => runes[i % runes.length]!) };
    }

    /** the editor: what a seat has bought in its base buildings, for the draft (an untouched forge is left out) */
    private boughtUpgrades(seat: SeatId): SceneUpgrades {
        const fresh = this.freshRuneWorks();
        const forge = this.runeWorks.picks[seat]!.slice(0, this.runeWorks.slots[seat]!);
        const attackBoost = this.boostState.attack[seat]!;
        const hpBoost = this.boostState.hp[seat]!;
        return {
            ...(forge.join() !== fresh.picks.slice(0, fresh.slots).join() ? { forge } : {}),
            ...(attackBoost > 0 ? { attackBoost } : {}),
            ...(hpBoost > 0 ? { hpBoost } : {}),
            ...(this.unitLevel[seat]! > 1 ? { unitLevel: this.unitLevel[seat]! } : {}),
            ...(this.packSize[seat]! > 1 ? { packSize: this.packSize[seat]! } : {}),
        };
    }

    /** the runes a seat's commander brought: the match gives them again, they are none of the draft's */
    private commanderRunes(seat: SeatId): string[] {
        const card = this.starterCardOfSeat(seat);
        return [...(card?.items ?? []), ...(card?.starterRunes ?? [])];
    }

    /** the editor: the runes in a seat's bag that belong to the draft */
    private draftRunes(seat: SeatId): string[] {
        const bag = [...this.itemInventory[seat]!];
        for (const id of this.commanderRunes(seat)) {
            const at = bag.indexOf(id);
            if (at >= 0) bag.splice(at, 1);
        }
        return bag;
    }

    /**
     * A spell / tactic placement from a scenario, put on the board as the placing UI would
     * (same stamps, ids from the same counters), for the first battle to come — not an
     * action in the log: the scenario puts it there again on every start, resume or replay.
     */
    private placeFromScenario(seat: SeatId, p: ScenePlacement): void {
        // fires in the next battle: round 1 at a match's start, the current round in the editor
        const round = Math.max(1, this.round);
        if (p.kind === 'spell') {
            const tactic = this.types.tactic(p.tacticId);
            if (!tactic) return;
            this.spellStamps.push({
                id: nextTacticId(this.spellStampIds, seat),
                tacticId: p.tacticId,
                team: p.team,
                seat,
                x: p.x,
                z: p.z,
                ...(p.endX !== undefined && p.endZ !== undefined ? { endX: p.endX, endZ: p.endZ } : {}),
                ...(p.yaw !== undefined ? { yaw: p.yaw } : {}),
                placedRound: round,
            });
        } else if (p.kind === 'oilSpill') {
            const tactic = this.types.tactic(OIL_SPILL_ID);
            this.oilStamps.push({
                id: nextTacticId(this.oilStampIds, seat),
                team: p.team,
                seat,
                startX: p.startX,
                startZ: p.startZ,
                endX: p.endX,
                endZ: p.endZ,
                radius: tactic?.oilRadius ?? OIL_SPILL_RADIUS,
                placedRound: round,
                expiresRound: round + (tactic?.oilDurationRounds ?? OIL_SPILL_DURATION_ROUNDS) - 1,
            });
        } else {
            this.rallyRoutes.push({
                id: nextTacticId(this.rallyRouteIds, seat),
                team: p.team,
                seat,
                startX: p.startX,
                startZ: p.startZ,
                midX: p.midX,
                midZ: p.midZ,
                endX: p.endX,
                endZ: p.endZ,
            });
        }
    }

    /** the editor's board as placed with spells and tactics now (in the order they were made) */
    private captureScenePlacements(): ScenePlacement[] {
        const teamOf = (team: Team): 'player' | 'enemy' | null => (team === 'player' || team === 'enemy' ? team : null);
        const out: ScenePlacement[] = [];
        for (const s of this.spellStamps) {
            const team = teamOf(s.team);
            if (!team || s.placedRound !== this.round) continue;
            out.push({
                kind: 'spell',
                team,
                tacticId: s.tacticId,
                x: s.x,
                z: s.z,
                ...(s.endX !== undefined && s.endZ !== undefined ? { endX: s.endX, endZ: s.endZ } : {}),
                ...(s.yaw !== undefined ? { yaw: s.yaw } : {}),
            });
        }
        for (const o of this.oilStamps) {
            const team = teamOf(o.team);
            if (!team || o.placedRound !== this.round) continue;
            out.push({ kind: 'oilSpill', team, startX: o.startX, startZ: o.startZ, endX: o.endX, endZ: o.endZ });
        }
        for (const r of this.rallyRoutes) {
            const team = teamOf(r.team);
            if (!team) continue;
            out.push({ kind: 'rallyRoute', team, startX: r.startX, startZ: r.startZ, midX: r.midX, midZ: r.midZ, endX: r.endX, endZ: r.endZ });
        }
        return out;
    }

    /**
     * The editor rebuilds the board: what the scenario's bags handed out last time goes out
     * of them again, so the new draft's bags are not added on top. Spells one copy each (what the
     * match added on its own stays); of the runes only the commander's stay — all others are the draft's.
     */
    private takeBackScenarioGrants(): void {
        const takeOut = (bag: string[], ids: readonly string[]) => {
            for (const id of ids) {
                const at = bag.lastIndexOf(id);
                if (at >= 0) bag.splice(at, 1);
            }
        };
        for (const [seat, given] of this.scenarioGranted.entries()) {
            if (!given) continue;
            takeOut(this.tacticInventory[seat]!, given);
        }
        this.scenarioGranted = [];
        this.itemInventory.forEach((bag, seat) => bag.splice(0, bag.length, ...this.commanderRunes(seat)));
    }

    /**
     * The base buildings at their anchors — every one `want` accepts — in the
     * fixed order unit ids depend on. Returns what was placed.
     */
    private spawnBaseBuildings(want: (team: Team, typeId: string) => boolean): Unit[] {
        const placed: Unit[] = [];
        const { rimCells, flankCols, zoneCols, zoneRows } = this.map.size;
        const ownFar = this.map.ownAtFar;
        // Siege: the attacker skips the full base and gets a Tent instead
        const skipTeam: Team | null = isSiege(this.settings) ? this.yearAttackerTeam() : null;
        const spawnBuilding = (
            xFrac: number,
            rowFrac: number,
            type: UnitType | null,
            team: Team,
            seat: SeatId,
        ) => {
            // a pack without a building for this anchor simply has none there
            if (!type) return;
            const fp = type.footprint;
            const centerRow = Math.round(rimCells + zoneRows * rowFrac - fp.rows / 2);
            const col = rimCells + flankCols + Math.round(zoneCols * xFrac) - Math.floor(fp.cols / 2);
            // the far side's base is the near layout rotated 180°, so each
            // player sees their own buildings laid out the same way locally
            const near = { col, row: centerRow };
            const far = {
                col: this.map.cols - col - fp.cols,
                row: this.map.rows - centerRow - fp.rows,
            };
            const useFar = (team === 'enemy') !== ownFar;
            if (!want(team, type.id)) return;
            const unit = this.placement.spawn(type, useFar ? far : near, team, false, false, seat);
            if (unit) {
                if (type.baseAnchor === 'stronghold' && seatIdsOf(this.seats, team).length > 1) unit.levelGrowth = 0.05;
                unit.baseAnchored = true;
                placed.push(unit);
                this.baseBuildingUnits.add(unit);
            }
        };

        const strongholdType = this.types.baseBuilding('stronghold');
        const researchType = this.types.baseBuilding('research');
        const commandType = this.types.baseBuilding('command');
        if (this.settings.strongholdMode !== 'none') {
            if (skipTeam !== 'player') {
                spawnBuilding(
                    BASE_ANCHORS.stronghold.xFrac,
                    BASE_ANCHORS.stronghold.rowFrac,
                    strongholdType,
                    'player',
                    primarySeatOf(this.seats, 'player'),
                );
            }
            if (skipTeam !== 'enemy') {
                spawnBuilding(
                    BASE_ANCHORS.stronghold.xFrac,
                    BASE_ANCHORS.stronghold.rowFrac,
                    strongholdType,
                    'enemy',
                    primarySeatOf(this.seats, 'enemy'),
                );
            }
        }

        // The Year attacker: Tent at mid-zone center
        if (skipTeam) {
            const tentType = this.types.byId('tent');
            spawnBuilding(
                BASE_ANCHORS.tent.xFrac,
                BASE_ANCHORS.tent.rowFrac,
                tentType,
                skipTeam,
                primarySeatOf(this.seats, skipTeam),
            );
        }

        for (const team of ['player', 'enemy'] as const) {
            if (team === skipTeam) continue;
            for (const seat of seatIdsOf(this.seats, team)) {
                const lane = seatLane(this.seats, seat);
                // remap classic full-zone xFrac into seat's lane; in 2v2 (duo), outer
                // towers use outerTowerXFrac (0.17 / 0.83) to pull horizontally closer
                // to the center stronghold while sitting back at outerTowerRowFrac (0.36)
                const resX =
                    lane === 'full'
                        ? BASE_ANCHORS.research.xFrac
                        : lane === 'left'
                          ? BASE_ANCHORS.outerTowerXFrac
                          : 1 - BASE_ANCHORS.outerTowerXFrac;

                const cmdX =
                    lane === 'full'
                        ? BASE_ANCHORS.command.xFrac
                        : lane === 'left'
                          ? BASE_ANCHORS.command.xFrac * 0.5
                          : 0.5 + BASE_ANCHORS.research.xFrac * 0.5;

                const isOuter = (xFrac: number) => lane !== 'full' && (xFrac < 0.25 || xFrac > 0.75);

                const resRow = isOuter(resX) ? BASE_ANCHORS.outerTowerRowFrac : BASE_ANCHORS.research.rowFrac;
                const cmdRow = isOuter(cmdX) ? BASE_ANCHORS.outerTowerRowFrac : BASE_ANCHORS.command.rowFrac;

                spawnBuilding(
                    resX,
                    resRow,
                    researchType,
                    team,
                    seat,
                );
                spawnBuilding(
                    cmdX,
                    cmdRow,
                    commandType,
                    team,
                    seat,
                );
            }
        }
        return placed;
    }

    /**
     * SP cheat (Shift+U): free-spawn every shop-buyable unit type on both sides
     * during deployment, bump HP sky-high, +10000 supply to both seats, +1 of
     * each item and 1 of each test spell for the human (resets uses so they
     * can be placed again), then let the AI re-spend. Ctrl+Shift+U also grants
     * up to 3 new techs per press, spawns horde types, and scrambles pack
     * levels. Enemy moves stay behind intel fog; newly granted enemy packs are
     * snapshotted at land pose.
     */
    private cheatSpawnAllUnits(opts: { scrambleLevels?: boolean; includeHorde?: boolean } = {}): void {
        if (this.phase !== 'build' || this.matchOver) return;

        const CHEAT_HP = 999_999;
        this.playerHp = CHEAT_HP;
        this.enemyHp = CHEAT_HP;
        this.paintHudHp();
        this.cheatGrantSupply(10_000);
        this.cheatGrantAllTactics();
        this.cheatGrantAllItems();
        if (opts.scrambleLevels) this.cheatGrantTechs(3);
        // sidebar intel: enemy bag unchanged by human-only item/tactic grants
        this.captureEnemyIntelSnapshot();
        this.techIntelSnapshot = this.techTree.snapshotOwned();
        this.buildingIntelSnapshot = this.captureBuildingIntelSnapshot();

        const knownEnemy = new Set(
            this.placement.allUnits().filter((u) => u.team === 'enemy').map((u) => u.id),
        );

        for (const team of ['player', 'enemy'] as const) {
            for (const type of this.types.roster) {
                if (type.id === 'shield' || type.id === 'rocket') continue; // extras clutter the test field
                if (type.wall) continue; // no walls or gates either
                if (!opts.includeHorde && !isPlayerBuyable(type)) continue; // horde roster only on Ctrl+Shift+U
                if (type.secret) continue; // special units only through their cheat (SECRET_UNITS_CHEAT)
                // the small infantry in numbers: a stress test for many units at once
                const copies =
                    type.id === 'dwarf' ? 15 : type.id === 'goblin' || type.id === 'swordsman' || type.id === 'hordeBrutSpawn' ? 5 : 1;
                for (let i = 0; i < copies; i++) {
                    const spot = this.placement.findStartSpot(team, type);
                    if (!spot) break;
                    this.placement.spawn(type, spot, team, false, true);
                }
            }
        }

        if (opts.scrambleLevels) {
            // Ctrl+Shift+U: scramble veterancy so level badges / panel LVL differ
            const unitMax = this.settings.leveling.maxLevel;
            const towerMax = this.settings.towers.upgrade.maxLevel;
            for (const unit of this.placement.allUnits()) {
                if (unit.type.structure && !unit.type.extra) {
                    unit.level = 1 + Math.floor(Math.random() * towerMax);
                } else if (!unit.type.structure) {
                    unit.level = 1 + Math.floor(Math.random() * unitMax);
                    if (unit.level < unitMax) {
                        const need = xpThresholdFor(
                            unit.type,
                            unit.level,
                            this.settings.leveling,
                        );
                        unit.xp = Math.random() < 0.45 ? need : Math.floor(Math.random() * need);
                    } else {
                        unit.xp = 0;
                    }
                }
                unit.refreshLevelBadge();
            }
        }

        // newly granted enemy packs: visible at land pose; later AI moves stay fogged
        for (const unit of this.placement.allUnits()) {
            if (unit.team !== 'enemy' || knownEnemy.has(unit.id)) continue;
            this.placement.rememberIntelPose(unit);
        }

        // AI already locked in at phase start — re-run buys/moves/items/spells/upgrades
        // behind fog (existing packs stay at phase-start pose)
        this.opponent.rerunBuildActions?.({ walls: false });
        for (const e of this.extraAis) e.ai.rerunBuildActions?.({ walls: false });
        console.info(
            `[cheat] Shift+U${opts.scrambleLevels ? ' (Ctrl: horde + levels + techs)' : ''}: supply/items/spawns`,
        );
    }

    /**
     * The scene (season, weather, time of day) of `round`: the Seasons setting —
     * random ones drawn from the match seed — or a scenario's fixed atmosphere,
     * which is set once. Also before round 1 (the card pick), so the match opens
     * in the season it plays in.
     */
    private applyRoundScene(round: number, immediate: boolean): void {
        const atmosphere = this.rules.fixedAtmosphere;
        if (atmosphere) {
            if (round > 1) return;
            this.weather?.setScene(fixedScene(atmosphere), undefined, true);
            return;
        }
        // The Year's final stand stays in its last round's winter
        const sceneRound = roundsVictory(this.settings) ? Math.min(round, this.settings.climb!.rounds) : round;
        const seasons = { mode: seasonsModeOption(this.settings.seasons), pick: seedFrom(this.seed, 'seasons') };
        this.weather?.onRound(sceneRound, immediate, seasons);
    }

    /** whether the moats are frozen over this round — from the match's seasons, never the live (cheatable) weather */
    private moatsFrozen(): boolean {
        const fixed = this.rules.fixedAtmosphere;
        if (fixed) return atmosphereFrozen(fixedScene(fixed));
        const round = roundsVictory(this.settings) ? Math.min(this.round, this.settings.climb!.rounds) : this.round;
        return sceneFrozen(sceneIndexForRound(round, { mode: seasonsModeOption(this.settings.seasons), pick: seedFrom(this.seed, 'seasons') }));
    }

    private moatKey = '';
    /** the ground as the moats have it (moat.ts); `shown`: without those the enemy digs behind the fog */
    private syncMoats(shown: boolean): void {
        const sites = this.placement.moats(shown);
        // (not while a board is edited: the next stroke would keep the lifted ground as the draft's)
        const water = this.editorMode !== 'author' && this.map.terrain.hasWater();
        const frozen = (sites.length > 0 || water) && this.moatsFrozen();
        const key = `${this.map.terrain.baseRevision}|${frozen}|${sites.map((m) => `${m.x},${m.z}`).join(';')}`;
        if (key === this.moatKey) return;
        const none = sites.length === 0 && !frozen && !this.moatKey.includes(',') && !this.moatKey.includes('|true|');
        this.moatKey = key;
        if (none) return;
        this.map.terrain.digMoats(sites, frozen);
        this.scenery.resampleLakes();
        // the plants on the ground that is water now go (and come back where it is filled in)
        this.scenery.reseatGroundedDecorations();
    }

    /** the ground dug as this battle has it, and its water (painted and the moats) — frozen over or not */
    private battleWater(): { water: WaterMap | undefined; frozen: boolean } {
        this.syncMoats(false);
        return { water: this.map.terrain.water() ?? undefined, frozen: this.moatsFrozen() };
    }

    /** the moat tile: only after Shift+P while it is being tried out, and where a moat can be at all */
    private moatOffer(u: Unit): SelectionInfo['moat'] {
        if (u.type.baseAnchor !== 'stronghold') return undefined;
        const built = u.moatRound !== null;
        if (!built && (!this.secretUnits[this.humanSeat] || seatIdsOf(this.seats, 'player').length !== 1)) return undefined;
        const refusal = built ? null : this.placement.moatRefusal(u);
        if (refusal === 'never') return undefined;
        return { cost: MOAT_COST, affordable: this.economy.balance(this.humanSeat) >= MOAT_COST, built, blocked: refusal === 'blocked', sinks: built ? 0 : this.placement.unitsInMoat(u).length };
    }

    /** A new round: place freely, hidden from the opponent, until timer or button. */
    private startBuildPhase(): void {
        // watching: keep whatever playback speed the viewer picked instead
        // of snapping back to 1x every round — nothing live to reset for
        // a replay too: every deployment starts at 1×, as in a match
        this.resetSpeed();
        this.round++;
        if (this.watching) this.onReplayRound?.(this.round);
        // a replay stops at every round's start — when it opens and after each battle — on Pause,
        // its controls up (build phase), until the viewer picks a speed. Not while a jump or a
        // resume runs rounds through, nor while a film is being taken.
        if (this.replayLog && !this.hydrating && !this.replayFastForward && this.filmDt === null) this.pauseReplay();
        // the match's first scene stands at once — a winter start already lies under its snow;
        // later rounds ease in (the snow falls and builds slowly)
        this.applyRoundScene(this.round, this.round === 1 || this.hydrating || this.replayFastForward);
        this.phase = 'build';
        clearAllHoverTips(); // a tip from the last phase must not carry over
        // Gong is attack-phase only — deploy / match reload stay silent
        if (!this.hydrating) this.syncMatchMusic('deploy');
        // Round-win celebrate is armed in {@link announceBattleEnd} (leads this by a short beat).
        // The Year: every round is sudden death from full side HP — whatever
        // the last battle left (a won round restores it already) never carries
        if (roundsVictory(this.settings)) this.restoreClimbHp();
        // editing has no clock
        this.phaseRemaining = this.editorMode === 'author' ? Infinity : this.deploySeconds();
        this.syncPostFx();
        // scars fade each round so the field heals over a few battles
        if (this.round > 1) this.map.fadeWear(0.68);
        this.stoneChips.clear(); // high-setting collapse rubble lives until here
        this.placement.beginDeployment();
        this.placement.enabled = !this.editorSession?.terrainActive;
        this.placement.hiddenPlacements = true;
        this.placement.currentRound = this.round; // earlier deployments are locked now
        this.refreshFlightAlts();
        this.selectedActor = null;
        this.hpBars.clear();
        this.rallyRoutes.length = 0;
        this.cancelTacticPlacement();
        // oil + acid: expire old cells, snapshot baseline for this deployment's
        // undo, clear oil stamps (outline-only until battle). Oil cooldown lives
        // on the action log, not on stamps. Acid spellStamps persist already —
        // only expiry + baseline snapshot need to run here.
        this.oilField.expireOilBefore(this.round);
        this.oilField.expireAcidBefore(this.round);
        this.oilBaseline.oilExpires.set(this.oilField.oilExpires);
        this.oilBaseline.acidExpires.set(this.oilField.acidExpires);
        this.oilStamps.length = 0;
        this.oilVisuals.setDraft(null);
        this.oilVisuals.sync(this.oilField, 0, [], true);
        this.syncTacticVisuals();
        // flanks and the middle strip open when the rules say (normally round 2);
        // the outer rim stays undeployable forever.
        const wantFlanks = stripOpen(this.rules.flanksOpenFromRound, this.round);
        const wantNeutral = stripOpen(this.rules.neutralOpenFromRound, this.round);
        if (
            wantFlanks !== this.map.flanksUnlocked ||
            wantNeutral !== this.map.neutralUnlocked
        ) {
            this.map.flanksUnlocked = wantFlanks;
            this.map.neutralUnlocked = wantNeutral;
            this.refreshOverlay();
        }
        this.gridOverlay.visible = true;
        // the round's first cell-grid reveal ripples again
        this.map.resetCellGridRipple();
        // the horde stands on the board from deployment start — both players
        // see the wave and place against it (not while editing the board)
        if (this.editorMode !== 'author') this.spawnHordeWave();
        // back to what lasts: the commander's recruit level (Elite Prince: 2), the Church's unit level
        for (let seat = 0; seat < this.seats.length; seat++) {
            this.recruitLevel[seat] = this.lastingUnitLevel(seat);
        }
        this.sellState.used.fill(0);
        this.deployState.extra.fill(0);
        this.roundBoosts.range.fill(false);
        this.roundBoosts.speed.fill(false);
        this.creditUsed.fill(false);
        this.deployState.used.fill(0);
        this.deployState.extrasSpent.fill(0);
        this.tutorial?.applyDeployCaps();
        this.deployReady.player = false;
        this.deployReady.enemy = false;
        this.seatReady.length = 0;
        for (const _ of this.seats) this.seatReady.push(false);
        this.battleAnnounced = false;
        this.starBattleReadySeats.clear();
        // reset here, not inside endBattlePhase's own host branch: a fast
        // guest can report its battleEnd (and hash) before the HOST's own
        // battle even finishes, so clearing starBattleEndChecks there would
        // race and wipe out an already-stashed hash that will never be
        // resent — this is the one point guaranteed to run before ANYONE
        // could possibly report for the round about to start.
        this.starBattleEndChecks.clear();
        this.starBattleEndChecksCompared = false;
        this.unlockUsedThisRound.fill(false);
        if (isTutorial(this.settings)) this.unlockUsedThisRound[this.humanSeat] = true;
        this.hud.refreshCosts();
        this.refreshShopHud();
        this.grantClimbAwareRoundIncome();
        this.tutorial?.topUpRoundIncome();
        // Command Tower Credit debt from last round — after income so it always covers
        // NOTE: must also run while hydrating (debt is never in the action log)
        const creditDebtAmount = this.settings.deploy.creditDebt;
        for (let seat = 0; seat < this.seats.length; seat++) {
            if (this.creditDebt[seat]) {
                this.economy.debit(seat, creditDebtAmount);
                this.creditDebt[seat] = false;
            }
        }
        // card speciality income and gifts — per SEAT now, own pick, own reward
        for (let seat = 0; seat < this.seats.length; seat++) {
            const team = this.seats[seat]!.team;
            const card = this.starterCardOfSeat(seat);
            const effects = card?.effects;
            if (effects?.incomePerRound) this.economy.credit(seat, effects.incomePerRound);
            // one-off round-1 purse (Elite Prince: two level-2 units at 150; Money Queen)
            if (effects?.roundOneSupply && this.round === 1) this.economy.credit(seat, effects.roundOneSupply);
            // Cursed Christine: one Komtur spider a round. Log-free, so it
            // must run while hydrating too (see the gift unit's NOTE below)
            // — a peer that skipped the spawn would rebuild a different board
            // with shifted unit ids.
            if (effects?.unitEachRound) {
                const brood = this.types.byId(effects.unitEachRound);
                const anchor = brood ? this.placement.findStartSpot(team, brood, seat) : null;
                if (brood && anchor) {
                    this.placement.spawn(brood, anchor, team, false, true, seat);
                }
            }
            // a commander's gifted spell charges (Lord Hitzkopf's meteors).
            // Same log-free reasoning as the gift unit below: it must run on
            // every peer, hydrating included, or the two sides disagree about
            // how many charges exist and one accepts a cast the other rejects
            if (card?.tactics && this.round === (card.tacticsRound ?? SPECIALITY_TACTIC_ROUND)) {
                this.tacticInventory[seat]!.push(...card.tactics);
            }
            // NOTE: must also run while hydrating — the gift is never in the
            // action log, so a rebuild that skipped it would produce a
            // different board (and shifted unit ids → guaranteed desync)
            const gift = effects?.giftUnit;
            if (gift && this.round === gift.round) {
                const type = this.types.byId(gift.typeId);
                const anchor = type ? this.placement.findStartSpot(team, type, seat) : null;
                const unit = type && anchor ? this.placement.spawn(type, anchor, team, false, true, seat) : null;
                if (unit) {
                    unit.level = gift.level;
                    unit.refreshLevelBadge();
                }
            }
        }
        // deliver last round's ally supply gifts — derived straight from the
        // log (no separate pending-transfer state needed): the sender's
        // spend already happened on commit, and by the time the NEXT round
        // starts every client has fully converged on last round's log, so
        // this credit lands identically everywhere regardless of network
        // timing. A gift undone before lock-in never enters the log at all,
        // so there's nothing extra to cancel here.
        if (this.round > 1) {
            for (const team of ['player', 'enemy'] as const) {
                for (const action of this.dispatcher.actionsFor(this.round - 1, team)) {
                    if (action.kind === 'sendSupply') this.economy.credit(action.toSeat, action.amount);
                }
            }
        }
        this.placement.captureIntelSnapshot();
        // Campaign / Tutorial: no fog of war — player sees live AI deploys this round
        this.placement.setIntelFog(this.rules.enemyIntel === 'fogged');
        this.captureEnemyIntelSnapshot();
        this.techIntelSnapshot = this.techTree.snapshotOwned();
        this.buildingIntelSnapshot = this.captureBuildingIntelSnapshot();
        // burn AFTER intel capture so the enemy fog still shows last round's oven
        const kept = this.itemInventory[this.humanSeat]!.length;
        this.burnForges();
        this.deliverRunes();
        // (a resume or a replay rebuilding itself has nothing to show)
        if (!this.hydrating && !this.watching) this.hud.announceRunes([], kept, this.itemInventory[this.humanSeat]!.length);
        this.tutorial?.onBuildPhase(this.round);

        // replay applies every action from the log — only run live AI when not rebuilding
        if (!this.hydrating && this.editorMode !== 'author') {
            this.opponent.onBuildPhase(this.round);
            for (const e of this.extraAis) e.ai.onBuildPhase(this.round);
            // Campaign: AI places oil/spells before the player acts — refresh
            // markers now (per-frame sync also covers this; this avoids a blink).
            if (isSiege(this.settings)) this.syncTacticVisuals();
            this.tutorial?.onAiBuildPhaseDone();
        }

        // between-round cards (schedule owned by roundCardPreset algorithm)
        if (!this.editorMode && shouldOfferRoundCards(this.settings, this.round)) this.offerRoundCards();
        // a replay's round is over: back from cinema mode to the deployment view and its controls
        if (this.watching && this.hud.isUiHidden && !this.matchOver) this.toggleUiHidden();
        // cinema mode: startBuildPhase re-shows grid / deploy chrome — put it back away
        this.enforceCinemaWorld();
        // a test battle fights the board as placed: the player locks in after a
        // short look at it (never from inside the constructor)
        if (this.editorMode === 'test' && !this.hydrating && !this.watching) {
            const round = this.round;
            setTimeout(() => {
                if (this.disposed || this.phase !== 'build' || this.round !== round) return;
                this.dispatchPlayer({ kind: 'endDeployment', team: 'player' });
            }, this.testAsReplay ? 0 : TEST_BATTLE_LOOK_MS);
        }
    }

    /**
     * Normal matches: escalating income for every seat.
     * Campaign: human uses the same starting supply but
     * {@link ClimbSettings.playerSupplyGrowthPerRound} (+200, like the normal
     * game); AI keeps standard growth.
     */
    private grantClimbAwareRoundIncome(): void {
        const climb = this.settings.climb;
        // every mode earns the normal income now; only a save from before keeps its own growth
        if (!climb || climb.playerSupplyGrowthPerRound === this.settings.economy.supplyGrowthPerRound) {
            this.economy.grantRoundIncome(this.round);
            return;
        }
        const eco = this.settings.economy;
        const aiIncome = eco.startingSupply + (this.round - 1) * eco.supplyGrowthPerRound;
        const playerIncome =
            eco.startingSupply + (this.round - 1) * climb.playerSupplyGrowthPerRound;
        for (let seat = 0; seat < this.seats.length; seat++) {
            const amount = this.seatIsBot(seat) ? aiIncome : playerIncome;
            // the campaign's own round income — same money dial as the normal
            // path, or the setting would silently do nothing in climb
            this.economy.creditRoundIncome(seat, amount);
        }
    }

    /**
     * SP cheat (Shift+U): set each test tactic to exactly {@link CHEAT_TACTIC_COPIES}
     * charges, and clear placements / sell uses / cooling so they can be
     * applied again. Extra presses do not stack beyond the cap. NOT logged —
     * does not survive reload/replay.
     */
    private cheatGrantAllTactics(): void {
        const seat = this.humanSeat;
        const grants = new Set<string>(CHEAT_TACTIC_GRANTS);
        this.cheatResetTacticUses(seat, grants);
        this.tacticInventory[seat] = this.tacticInventory[seat]!.filter((id) => !grants.has(id));
        for (const id of CHEAT_TACTIC_GRANTS) {
            for (let i = 0; i < CHEAT_TACTIC_COPIES; i++) {
                this.tacticInventory[seat]!.push(id);
            }
            // one-shot cooling is derived from the action log — pad so avail
            // still lands at CHEAT_TACTIC_COPIES without rewriting history
            const tactic = this.types.tactic(id);
            if (!tactic || tactic.kind !== 'oneShot') continue;
            const cooling = this.dispatcher.tacticUseRounds(
                seat,
                id,
                this.round - tactic.cooldownRounds,
            ).length;
            for (let i = 0; i < cooling; i++) this.tacticInventory[seat]!.push(id);
        }
        this.cancelTacticPlacement();
        this.syncTacticVisuals();
    }

    /**
     * Clear human placements / sell-round uses / spell cooldown windows for
     * cheat-granted tactics so Shift+U can hand out fresh usable charges.
     */
    private cheatResetTacticUses(seat: SeatId, grants: ReadonlySet<string>): void {
        this.sellState.used[seat] = 0;

        for (let i = this.rallyRoutes.length - 1; i >= 0; i--) {
            if (this.rallyRoutes[i]!.seat === seat) this.rallyRoutes.splice(i, 1);
        }

        let oilChanged = false;
        for (let i = this.oilStamps.length - 1; i >= 0; i--) {
            if (this.oilStamps[i]!.seat === seat) {
                this.oilStamps.splice(i, 1);
                oilChanged = true;
            }
        }
        if (oilChanged) {
            resetOilFieldToBaseline({
                oilField: this.oilField,
                oilBaseline: this.oilBaseline,
            });
        }
        if (grants.has(OIL_SPILL_ID)) {
            this.dispatcher.clearTacticChargeSpends(seat, OIL_SPILL_ID);
        }

        // this-round stamps block a charge; older ones only grey the strip —
        // drop both for granted ids so every charge is free again
        for (let i = this.spellStamps.length - 1; i >= 0; i--) {
            const s = this.spellStamps[i]!;
            if (s.seat === seat && grants.has(s.tacticId)) this.spellStamps.splice(i, 1);
        }
    }

    /** SP cheat (Shift+U): +supply to every seat (same amount each press). */
    /**
     * {@link SECRET_UNITS_CHEAT} (Shift+P), single player and multiplayer: the `secret`
     * units appear in the human seat's unlock dialog for the rest of the match (unlocked
     * the normal way, one per round). UI only — the sim never checks it, so nothing
     * goes over the wire. Not in a replay or as a spectator.
     */
    private cheatSecretUnits(): void {
        if (this.replayLog || this.spectateSession || this.secretUnits[this.humanSeat] || this.types.secretUnitIds.length === 0) return;
        this.secretUnits[this.humanSeat] = true;
        this.refreshShopHud();
        this.hud.flashCinemaHint('PANZER! The Order’s secret arsenal can now be unlocked.', 2600);
    }

    private cheatGrantSupply(amount = 10_000): void {
        for (let seat = 0; seat < this.seats.length; seat++) this.economy.credit(seat, amount);
    }

    /**
     * SP cheat (Shift+U): top up free bag runes (left strip) for the human seat.
     * Elemental: only max level ({@link RUNE_MAX_LEVEL}) of each mix — not L1–8.
     * Advanced runes: one of each. Caps {@link CHEAT_BASE_RUNE_COPIES} /
     * {@link CHEAT_ADVANCED_RUNE_COPIES}; extra presses do not stack past them.
     */
    private cheatGrantAllItems(): void {
        const bag = this.itemInventory[this.humanSeat]!;
        for (const id of this.types.runes.keys()) {
            const elemental = parseElementalId(id);
            if (elemental && (elemental.level !== RUNE_MAX_LEVEL || elemental.elements.length > 1)) continue; // (mixes: hidden for now)
            const max = elemental ? CHEAT_BASE_RUNE_COPIES : CHEAT_ADVANCED_RUNE_COPIES;
            const have = bag.filter((x) => x === id).length;
            for (let i = have; i < max; i++) bag.push(id);
        }
    }

    /**
     * SP cheat (Shift+U): unlock up to `maxPerPress` unowned selected techs for
     * the human seat (across unit types). Press again for the next batch.
     */
    private cheatGrantTechs(maxPerPress = 3): void {
        const seat = this.humanSeat;
        let granted = 0;
        for (const type of this.types.roster) {
            if (type.structure || type.extra) continue;
            for (const tech of techsForUnit(type, this.types, this.loadoutOf(seat))) {
                if (granted >= maxPerPress) return;
                if (this.techTree.has(seat, type.id, tech.id)) continue;
                this.techTree.add(seat, type.id, tech.id);
                granted++;
            }
        }
    }

    /**
     * SP cheat (Shift+H): spawn this round's horde army into the forest
     * as two camps (same split as a real wave). Build-phase only.
     */
    private cheatSpawnHordePacks(): void {
        if (this.phase !== 'build') {
            console.info('[cheat] Shift+H only works during build phase (battle actors are already fixed)');
            return;
        }
        // Reuse the real wave spawner path by temporarily ensuring the round
        // plan runs even if the preset would skip — spawnHordeWave gates on
        // isHordeRoundActive, so duplicate the camp logic here lightly.
        const plan = hordeWavePlan(this.hordeBuyRound(), hordeIncome(this.settings), this.types, this.settings.leveling);
        if (plan.length === 0) return;
        const rng = mulberry32(seedFrom(this.seed, `horde-cheat:${this.round}:${Date.now()}`));
        const standing = this.hordeStanding();
        const ahead = standing.player - standing.enemy;
        const leader: Team | null = ahead > 1e-6 ? 'player' : ahead < -1e-6 ? 'enemy' : null;
        const ownSign = this.map.ownAtFar ? -1 : 1;
        // which way the leader's half lies (a tie still needs a side to
        // measure the angle from — the camps end up left and right anyway)
        const leaderSign =
            leader === 'player' ? ownSign : leader === 'enemy' ? -ownSign : ownSign;
        const wave = hordeCampSpots(this.map, rng, leaderSign, ahead);
        // read back with mechiliHorde() in the console
        this.lastHordeWave = wave;
        const [bigCamp, smallCamp] = wave.camps;
        // the angle says who is being hunted, so both camps field the same
        // number of packs (an odd one over goes to the leader's camp)
        const nBig = Math.ceil(plan.length / 2);
        const nSmall = plan.length - nBig;
        let spawned = 0;
        for (let i = 0; i < plan.length; i++) {
            const entry = plan[i]!;
            const camp = (i < nBig ? bigCamp : smallCamp)!;
            const campN = i < nBig ? nBig : nSmall;
            const spot = findHordeSpotNear(this.map, rng, camp, campN) ?? camp;
            const unit = this.placement.spawnAtWorld(entry.type, spot.x, spot.z);
            unit.summoned = true;
            unit.deployedRound = this.round;
            unit.marchIn = true;
            unit.level = entry.level;
            unit.applyLevelLook(entry.level);
            spawned++;
        }
        console.info(
            `[cheat] Shift+H: spawned ${spawned}/${plan.length} packs in 2 camps (big ${nBig})`,
        );
    }

    /**
     * Single-player only: kill the enemy Stronghold outright.
     *
     * Battle phase only — the Stronghold is only an Actor while a sim exists,
     * and it is the sim's own `kill` that runs the lifeline wipe, the collapse
     * shockwave and every death that follows. Reaching in through damage rather
     * than a bespoke path is the point: the cheat sees exactly what a siege
     * would produce.
     */
    private cheatKillEnemyStronghold(): void {
        if (!this.sim || this.phase !== 'battle' || this.matchOver) return;
        const stronghold = this.types.require('stronghold');
        this.sim.cheatDestroy(
            (u) => u.type === stronghold && u.team === 'enemy',
        );
    }

    /**
     * SP cheat (Shift+I): end the current round and advance — auto-lock
     * deployment if needed, headless-resolve battle, skip HP-draw VFX.
     * Restores both sides to peak (starting) HP so the skip never chips the
     * bar. Solo only (no net / star / watch).
     */
    private cheatSkipRound(): void {
        if (this.star || this.watching || this.matchOver || this.hydrating) return;
        if (this.introActive || this.outroActive) return;
        const fromRound = this.round;
        const fromPhase = this.phase;
        // Snapshot peaks before any inflate — setters would raise hpPeak.
        const peaks = this.hpPeak.slice();
        const padHp = () => {
            for (let s = 0; s < this.hp.length; s++) {
                this.hp[s] = (peaks[s] ?? 0) + 1_000_000;
            }
        };
        const restoreHp = () => {
            for (let s = 0; s < this.hp.length; s++) {
                this.hp[s] = peaks[s] ?? 0;
            }
            this.hpDrawAfterMatchOver = false;
            this.pendingHpDrawPlan = null;
            this.pendingHpDrawPreHp = null;
            // Shift+I must not treat the padded/restored HP as a climb verdict
            this.pendingYearRound = null;
            // ... nor as a multi-round tutorial one (equal padded HP = a loss)
            this.tutorial?.clearPendingOutcome();
            this.paintHudHp();
        };

        if (this.phase === 'hpDraw') {
            restoreHp();
            this.flushHpDrawDisplay();
            this.proceedAfterHpDraw();
            restoreHp();
            console.info(`[cheat] Shift+I: skipped HP draw → round ${this.round}`);
            return;
        }

        if (this.phase === 'build') {
            if (this.round === 0 && !this.starterPicked[this.humanSeat]) {
                this.autoPickSpecialist();
            }
            if (this.awaitingCards) this.autoSkipRoundCard();
            if (this.phase === 'build' && !this.seatReady[this.humanSeat]) {
                this.dispatchPlayer({ kind: 'endDeployment', team: 'player' });
            }
            // Solo AI usually already locked in at build start; if not, force it.
            if (this.phase === 'build' && !this.deployReady.enemy) {
                for (const seat of seatIdsOf(this.seats, 'enemy')) {
                    if (this.seatReady[seat]) continue;
                    this.dispatcher.dispatch({ kind: 'endDeployment', team: 'enemy', seat });
                }
                this.maybeStartBattleAfterDeploy();
            }
        }

        if (this.phase === 'battle' && this.sim) {
            // Pad so applyBattleResult can't zero anyone / end the match.
            padHp();
            this.fastForwardBattle();
        }

        restoreHp();

        // Battle end may land on HP-draw VFX — skip straight to next build.
        if ((this.phase as Phase) === 'hpDraw') {
            this.flushHpDrawDisplay();
            this.proceedAfterHpDraw();
            restoreHp();
        }

        console.info(
            `[cheat] Shift+I: ${fromPhase} r${fromRound} → ${this.phase} r${this.round}`,
        );
    }

    /** this battle's first melee clash has had its moment (see CLASH) */
    private clashDone = false;

    /** the first melee hit of a battle between two units: a dust ring and a short shake */
    private clashFromEvents(events: readonly SimEvent[]): void {
        const hit = events.find((e) => e.kind === 'impact' && e.melee && !e.masonry);
        if (!hit || hit.kind !== 'impact') return;
        this.clashDone = true;
        // a catch-up after a reload replays the battle in one go — no moment for it then
        if (this.hydrating) return;
        const C = CLASH;
        const y = groundHeightAt(hit.x, hit.z) + 0.2;
        for (let i = 0; i < C.dustPuffs; i++) {
            const a = (i / C.dustPuffs) * Math.PI * 2 + Math.random() * 0.3;
            const r = C.dustRadius * (0.5 + Math.random() * 0.5);
            const dx = Math.cos(a);
            const dz = Math.sin(a);
            this.particles.burst(hit.x + dx * r, y, hit.z + dz * r, {
                count: 3,
                color: i % 3 === 0 ? 0xc2b493 : 0x8a7f69,
                speed: C.dustSpeed * (0.7 + Math.random() * 0.6),
                life: C.dustLife + Math.random() * 0.3,
                up: C.dustUp,
                dir: { x: dx, y: 0.18, z: dz },
            });
        }
        screenShake({ intensity: C.shake, duration: C.shakeSeconds, frequency: C.shakeFrequency });
    }

    /** packs just set down in deployment, squashing back to shape (see LANDING) */
    private readonly landings: { unit: Unit; start: number; rise: boolean }[] = [];

    /**
     * A pack set down in deployment: dust around its footprint and a short squash.
     * `bought`: just bought — a building then grows up out of the ground instead.
     */
    private landPacks(units: readonly (Unit | null | undefined)[], bought = false): void {
        const L = LANDING;
        const now = performance.now();
        for (const unit of units) {
            if (!unit) continue;
            const rise = bought && !!unit.type.structure;
            const dustK = rise ? L.riseDust : 1;
            const fp = unit.rotated ? { cols: unit.type.footprint.rows, rows: unit.type.footprint.cols } : unit.type.footprint;
            const c = this.map.areaCenter(unit.cell, fp.cols, fp.rows);
            const hx = (fp.cols * CELL) / 2;
            const hz = (fp.rows * CELL) / 2;
            // puffs along the footprint's edge, blown outward
            const perimeter = 4 * (hx + hz);
            const n = Math.max(6, Math.round(perimeter / L.dustSpacing));
            for (let i = 0; i < n; i++) {
                const t = (i + Math.random() * 0.6) / n;
                let d = t * perimeter;
                let px: number;
                let pz: number;
                if (d < 2 * hx) [px, pz] = [-hx + d, -hz];
                else if ((d -= 2 * hx) < 2 * hz) [px, pz] = [hx, -hz + d];
                else if ((d -= 2 * hz) < 2 * hx) [px, pz] = [hx - d, hz];
                else [px, pz] = [-hx, hz - (d - 2 * hx)];
                const len = Math.hypot(px / hx, pz / hz) || 1;
                const x = c.x + px;
                const z = c.z + pz;
                this.particles.burst(x, groundHeightAt(x, z) + 0.15, z, {
                    count: L.dustPerPuff,
                    color: i % 3 === 0 ? 0xb3a586 : 0x857a64,
                    speed: L.dustSpeed,
                    life: (L.dustLife + Math.random() * 0.2) * dustK,
                    up: L.dustUp * dustK,
                    dir: { x: px / hx / len, y: 0.3, z: pz / hz / len },
                });
            }
            const old = this.landings.findIndex((l) => l.unit === unit);
            if (old >= 0) this.landings.splice(old, 1);
            this.landings.push({ unit, start: now, rise });
        }
    }

    /** the landing squash: a damped bounce in height (and a little the other way in width) */
    private updateLandings(): void {
        const L = LANDING;
        const now = performance.now();
        for (let i = this.landings.length - 1; i >= 0; i--) {
            const { unit, start, rise } = this.landings[i]!;
            const t = (now - start) / 1000;
            if (t >= (rise ? L.riseSeconds : L.seconds) || !unit.view.parent) {
                unit.view.scale.set(1, 1, 1);
                this.landings.splice(i, 1);
                continue;
            }
            if (rise) {
                // ease-out-back: up fast, a little past full height, settle
                const u = t / L.riseSeconds - 1;
                const c = L.riseOvershoot;
                const e = 1 + (c + 1) * u * u * u + c * u * u;
                unit.view.scale.set(1, L.riseFrom + (1 - L.riseFrom) * e, 1);
                continue;
            }
            const k = Math.exp(-t * L.damping) * Math.cos(t * L.bounce);
            const w = 1 + L.squash * 0.5 * k;
            unit.view.scale.set(w, 1 - L.squash * k, w);
        }
    }

    /** local player input — refused once this deployment is locked in.
     *  Build actions are buffered until the peer locks in (wire fog). */
    private dispatchPlayer(action: Action): boolean {
        // watch mode: nothing here is "my" input — every action comes from
        // the replay log (see the per-frame paced dispatch). The real guard,
        // not just hidden/disabled UI.
        if (this.watching) return false;
        if (this.seatReady[this.humanSeat] || this.suspended) return false;
        // stamp explicitly: actorSeat's fallback (primarySeatOf(team)) only
        // equals humanSeat when the human is their side's FIRST seat — false
        // for a star guest assigned to seat 1/2/3
        let stamped: Action = action.seat === this.humanSeat ? action : { ...action, seat: this.humanSeat };
        // a lesson that sets out where things go snaps them there (or refuses)
        if (this.tutorial) {
            const adjusted = this.tutorial.adjustAction(stamped);
            if (!adjusted) {
                audio.playPlayerAction(stamped.kind, false);
                return false;
            }
            stamped = adjusted;
        }
        // a buy adds a pack: remember who was there to find it afterwards (landing effect)
        const before = stamped.kind === 'buy' ? new Set(this.placement.allUnits().map((u) => u.id)) : null;
        if (!this.dispatcher.dispatch(stamped)) {
            audio.playPlayerAction(stamped.kind, false);
            return false;
        }
        // chooseCard voice is fired from the card-click path before dispatch
        // so it isn't delayed by army spawn / board setup. A batch (the group
        // panel) sounds once, not once per wall.
        const firstOfBatch = stamped.batch === undefined || stamped.batch !== this.soundedBatch;
        if (stamped.batch !== undefined) this.soundedBatch = stamped.batch;
        if (stamped.kind !== 'chooseCard' && firstOfBatch) {
            audio.playPlayerAction(stamped.kind, true);
        }
        if (stamped.kind === 'buy') {
            const bought = this.types.byId(stamped.typeId);
            if (bought && !bought.structure) audio.playUnitSelect(stamped.typeId);
        }
        // own drops only — the enemy's placements stay hidden behind the deploy intel
        if (stamped.kind === 'move') this.landPacks([this.placement.unitById(stamped.unitId)]);
        else if (stamped.kind === 'moveGroup') this.landPacks(stamped.unitIds.map((id) => this.placement.unitById(id)));
        else if (before) {
            const added = this.placement.allUnits().filter((u) => !before.has(u.id));
            this.landPacks(added, true);
            // what was just bought comes selected (its panel open), not on the cursor —
            // walls excepted: a drawn line selects its pieces itself (Placement.finishWallLine)
            const bought = added.length === 1 ? added[0]! : null;
            if (bought && !bought.type.wall && stamped.batch === undefined) this.placement.selectUnit(bought);
        }
        // the sandbox deployment: whatever the game UI changed goes into the draft — a batch (a
        // group upgrade, a dragged wall line) once, after its last action: one read of the board,
        // one autosave and one Undo step for all of it, not one per wall
        if (this.editorSession && this.round >= 1) {
            if (stamped.batch === undefined) this.editorSession.syncFromBoard();
            else if (!this.editorSyncQueued) {
                this.editorSyncQueued = true;
                queueMicrotask(() => {
                    this.editorSyncQueued = false;
                    if (this.editorSession && this.round >= 1 && !this.disposed) this.editorSession.syncFromBoard();
                });
            }
        }
        if (stamped.kind === 'buyTech' || stamped.kind === 'sellTech' || stamped.kind === 'buy') this.refreshFlightAlts();
        // classic 1v1's starter pick (round 0) goes out via a dedicated
        // 'starter' message instead — this gate stays as-is for it. Star
        // mode never buffers locally (see sendStarBuildMessage), so its
        // own round-0 starter pick is always safe to send immediately.
        if (this.round >= 1 || (this.star && stamped.kind === 'chooseCard')) {
            this.sendPlayerBuildMessage({
                type: 'action',
                round: this.round,
                action: stamped,
                seq: this.nextSeatSeq(this.humanSeat),
            });
        }
        if (stamped.kind === 'move' || stamped.kind === 'rotate' || stamped.kind === 'buy') {
            this.tutorial?.syncFromBoard();
        }
        if (
            stamped.kind === 'buyStrongholdArcher' ||
            stamped.kind === 'upgradeTower' ||
            stamped.kind === 'buyForgeSpell' ||
            stamped.kind === 'placeOilSpill' ||
            stamped.kind === 'placeSpell'
        ) {
            this.tutorial?.sync2();
        }
        if (
            stamped.kind === 'buyBoost' ||
            stamped.kind === 'buyUnitLevel' ||
            stamped.kind === 'buyPackSize' ||
            stamped.kind === 'buyRune' ||
            stamped.kind === 'applyItem' ||
            stamped.kind === 'removeItem' ||
            stamped.kind === 'buyTech' ||
            stamped.kind === 'sellTech' ||
            stamped.kind === 'forgeInsert' ||
            stamped.kind === 'forgeRemove' ||
            stamped.kind === 'recruitLevel' ||
            stamped.kind === 'buyDeploySlot' ||
            stamped.kind === 'upgradeTower' ||
            stamped.kind === 'placeSpell' ||
            stamped.kind === 'buyRuneSlot' ||
            stamped.kind === 'setRuneSlot' ||
            stamped.kind === 'upgradeRuneWorks' ||
            stamped.kind === 'fuseRunes'
        ) {
            this.tutorial?.sync3();
            this.tutorial?.sync4();
        }
        if (stamped.kind === 'endDeployment') {
            this.tutorial?.onPlayerEndedDeployment();
        } else {
            // the scripted lessons read any change (wall posts, gates, marks …)
            this.tutorial?.syncX();
        }
        return true;
    }

    /**
     * Seat research plus {@link UnitType.innateTechs} (e.g. Spinne's
     * Mother of Spiders). Used everywhere combat/UI asks "does this pack
     * own tech X?".
     */
    private unitHasTech(seat: SeatId, typeId: string, techId: string): boolean {
        const type = this.types.byId(typeId);
        if (type?.innateTechs?.includes(techId)) return true;
        // the horde: what the Komtur has bought for it (hordeRoster.ts)
        if (seat < 0) return komturTalents(typeId).has(techId);
        return this.techTree.has(seat, typeId, techId);
    }

    /**
     * This seat's talent picks (PROGRESSION_PLAN.md §1). Undefined for AI
     * seats and horde packs (`seat < 0`), which resolve the catalog default
     * — the behavior every seat had before loadouts existed.
     */
    loadoutOf(seat: SeatId): Loadout | undefined {
        return seat >= 0 ? this.seats[seat]?.loadout : undefined;
    }

    /** Apply Sky Lift (flight talents) to pack hover altitude during deployment. */
    private refreshFlightAlts(): void {
        const has = (seat: SeatId, typeId: string, techId: string) =>
            this.unitHasTech(seat, typeId, techId);
        for (const u of this.placement.allUnits()) {
            if (u.team === 'horde') {
                u.techFlying = null;
                continue;
            }
            const alt = effectiveFlying(u.type, u.seat, has, this.types);
            u.techFlying = alt;
            if (alt <= 0) u.flightLift = 0;
            else if (u.type.rocket) u.flightLift = 1;
            u.seatMembers();
        }
    }

    /** our canonical seat on the wire for spectator vision (`'a'` host, `'b'` guest) */
    private localSeat(): 'a' | 'b' {
        return this.side === 'a' ? 'a' : 'b';
    }

    /** my own seat's canonical side */
    private mySide(): SideId {
        return this.seats[this.humanSeat]?.side ?? 0;
    }

    /**
     * Host broadcasts `Team` from its own local labels (`player` = side a).
     * Guests on side b have those labels flipped — remap before applying HP.
     */
    private hostTeamAsLocal(hostTeam: Team): Team {
        return this.side === 'a' ? hostTeam : hostTeam === 'player' ? 'enemy' : 'player';
    }

    /**
     * 2-bucket VIEW over the real per-side `hp` array: "mine" vs "everyone
     * else, combined". Exact for today's only shipped case (exactly 2
     * sides — "everyone else" is exactly one side, so summing changes
     * nothing); a deliberately simple placeholder for a hypothetical 3+-
     * side match later (every non-mine side reads as one merged pool, and
     * `enemyHp = v` sets every one of them to `v`) — no mode ships that
     * yet, and this is exactly the "left = mine+allies, right = everyone
     * else" grouping the HUD itself uses.
     */
    private get playerHp(): number {
        return this.hp[this.mySide()] ?? 0;
    }
    private set playerHp(v: number) {
        const side = this.mySide();
        this.hp[side] = v;
        this.hpPeak[side] = Math.max(this.hpPeak[side] ?? 0, v);
    }
    private get enemyHp(): number {
        let sum = 0;
        for (let side = 0; side < this.hp.length; side++) {
            if (side !== this.mySide()) sum += this.hp[side] ?? 0;
        }
        return sum;
    }
    private set enemyHp(v: number) {
        for (let side = 0; side < this.hp.length; side++) {
            if (side !== this.mySide()) {
                this.hp[side] = v;
                this.hpPeak[side] = Math.max(this.hpPeak[side] ?? 0, v);
            }
        }
    }

    /** HUD bar denominator — peak commander HP, not current (damaged) HP. */
    private get playerHpPeak(): number {
        return this.hpPeak[this.mySide()] ?? 0;
    }
    private get enemyHpPeak(): number {
        let sum = 0;
        for (let side = 0; side < this.hpPeak.length; side++) {
            if (side !== this.mySide()) sum += this.hpPeak[side] ?? 0;
        }
        return sum;
    }

    private paintHudHp(): void {
        this.hud.setHp(
            this.phase === 'hpDraw' ? this.hpDrawDisplayPlayer : this.playerHp,
            this.phase === 'hpDraw' ? this.hpDrawDisplayEnemy : this.enemyHp,
            this.playerHpPeak,
            this.enemyHpPeak,
        );
    }

    /**
     * Send a build-phase action/undo. Always sent immediately, on both
     * sides — classic 1v1 no longer withholds its own outgoing build
     * traffic waiting for the peer to lock in (trust-world tradeoff,
     * deferred encryption reintroduces fog here later; see
     * TEAM_MODES_PLAN.md). Durability follows directly: nothing ever sits
     * only in a sender's memory, so a disconnect can only ever lose an
     * action that never left this machine at all.
     */
    private sendPlayerBuildMessage(msg: Extract<NetMessage, { type: 'action' | 'undo' }>): void {
        if (this.star) {
            this.sendStarBuildMessage(msg);
            return;
        }
        this.mirrorBuildToSpectators(msg, this.localSeat());
    }

    /**
     * Stone Walls `seat` may still place this round: none where its side
     * doesn't get them (The Year's attacker), else what's left of its board
     * extras budget and of the walls a round (UnitType.maxPerRound).
     */
    private wallsLeftFor(seat: SeatId): number {
        const wall = this.types.byId('wall');
        const team = this.seats[seat]?.team;
        if (!wall || (team !== 'player' && team !== 'enemy')) return 0;
        if (!yearBoardExtraAllowed(isSiege(this.settings) ? this.yearAttackerTeam() : null, team, wall.id, wallsModeOption(this.settings.walls))) return 0;
        const left = this.settings.deploy.extrasBudgetPerRound - (this.deployState.extrasSpent[seat] ?? 0);
        return Math.max(0, Math.min(this.dispatcher.buysLeft(seat, wall), Math.floor(left / Math.max(1, this.economy.costOf(wall)))));
    }

    /** what every AI seat on this machine read at its last build (debug overlay) */
    private aiDebugLines(): string[] {
        const ais: { ai: Opponent; seat: SeatId }[] = [
            { ai: this.opponent, seat: primarySeatOf(this.seats, 'enemy') },
            ...this.extraAis.map(({ ai, seat }) => ({ ai, seat })),
        ];
        return ais.flatMap(({ ai, seat }) => ai.debugLines?.(this.seats[seat]?.name ?? `seat ${seat}`) ?? []);
    }

    /** the Learner's plan simulation (aiThinkMatch): made when a seat plays it, in a match whose AIs run here.
     *  On a level package too: its workers know the base game's unit types only (a level's own
     *  types are left out of the dry runs) — it may learn something wrong there, but it plays. */
    private aiThinkMatch: AiThinkMatch | null = null;

    /** star mode: does this client play that AI seat? The host all of them, a guest those a hostless match gives it */
    private runsAi(seat: SeatId): boolean {
        return this.star?.role === 'host' || (this.star?.session.aiSeats?.includes(seat) ?? false);
    }

    private aiThinkHost(seat: SeatId, difficulty: AiDifficulty): AiThinkHost | undefined {
        if (difficulty !== 'learner' || this.editorMode || this.watching || (this.star && !this.runsAi(seat))) return undefined;
        // it plans while its ally deploys: beside a sealed one it would plan on cells already taken
        if (this.sealedSeats().some((s) => this.seats[s]!.team === this.seats[seat]!.team)) return undefined;
        this.aiThinkMatch ??= new AiThinkMatch({
            placement: this.placement,
            dispatcher: this.dispatcher,
            types: this.types,
            techTree: this.techTree,
            economy: this.economy,
            map: this.map,
            settings: this.settings,
            seats: () => this.seats,
            seatReady: () => this.seatReady.map((ready, s) => ready || this.sealLockedIn(s)),
            flankSpawnMult: () => this.flankSpawnMult,
            tacticIds: [this.spellStampIds, this.rallyRouteIds, this.oilStampIds],
            round: () => this.round,
            building: () => this.phase === 'build' && !this.matchOver && !this.disposed,
            deployLeft: () => (this.awaitingCards || this.editorMode === 'author' ? Infinity : this.phaseRemaining),
            localAiSeats: () => {
                const seats = new Set<SeatId>(this.extraAis.map((e) => e.seat));
                if (this.opponent instanceof AiOpponent) seats.add(primarySeatOf(this.seats, 'enemy'));
                // hostless: the others play later, only the player here is waited for
                if (this.star?.role === 'guest') this.seats.forEach((_, other) => other !== this.humanSeat && seats.add(other));
                return seats;
            },
            refreshFlightAlts: () => this.refreshFlightAlts(),
            resolvedStats: (u) => this.resolvedStats(u),
            loadoutOf: (s) => this.loadoutOf(s),
            seatRank: (s) => this.seatRank(s),
            battleSeconds: () => this.battleSeconds(),
            battleWater: () => this.battleWater(),
            chat: (from, text) => {
                const name = this.seats[from]?.name ?? 'AI';
                const item = { kind: 'text' as const, text };
                this.hud.addChat(name, item, 'remote');
                if (this.star?.role !== 'guest') this.broadcast({ type: 'chat', item, from: { name, role: 'player' } });
            },
        });
        return this.aiThinkMatch.hostFor(seat);
    }

    /** one frame of every local AI's thinking (aiThink) */
    private tickAiThinking(dt: number): void {
        if (this.hydrating || !this.aiThinkMatch) return;
        const ais = [...(this.opponent instanceof AiOpponent ? [this.opponent] : []), ...this.extraAis.map((e) => e.ai)];
        // a different seat first each frame: the first to look takes a freed worker
        const first = this.aiThinkTurn++ % Math.max(1, ais.length);
        for (let i = 0; i < ais.length; i++) ais[(first + i) % ais.length]!.thinkTick(dt);
    }
    private aiThinkTurn = 0;

    /**
     * Shared AiOpponent context builder — used both at construction (every
     * seat that started AI-controlled) and by `takeOverSeatWithAi` (a seat
     * that quit mid-match). Only reads `this.*` fields, so it's safe to
     * call at any point in the match, not just during the constructor.
     */
    private aiCtxFor(
        rng: () => number,
        seat: SeatId,
    ): {
        types: TypeRegistry;
        dispatch: (action: Action) => boolean;
        placement: PlacementController;
        economy: Economy;
        techTree: TechTree;
        unlockedUnits: string[][];
        unlockUsedThisRound: boolean[];
        speciality: (SpecialityId | null)[];
        commander: (string | null)[];
        items: string[][];
        tactics: string[][];
        rng: () => number;
        loadoutOf: (seat: SeatId) => Loadout | undefined;
        // `(typeof this.settings)['deploy']` does not typecheck here — `this`
        // has no type in a method's own return annotation. The named type is
        // what it was reaching for anyway.
        deploySettings: DeploySettings;
        forgeSpellOwned: string[][];
        forgeSpellsOf: (seat: SeatId) => readonly string[] | undefined;
        opponents?: 'build' | 'lockInOnly';
        leveling: LevelingSettings;
        yearRole?: 'attacker' | 'defender';
        deployCap: () => number;
        wallsLeft: () => number;
        postCost: (host: UnitType) => number;
        postTakesBuy: boolean;
        lastBattle: () => BattleRecord | null;
        sideHp: () => number;
        hpCarriesOver: boolean;
        allySeat: SeatId | null;
        moatsOffered: () => boolean;
        armyBoosts: () => { settings: BoostSettings; attack: number; hp: number };
        roundRecruitLevel: () => number;
        packSizes: () => { size: number; settings: PackSizeSettings };
        lastingUnitLevel: () => number;
        upgradeCostOf: (building: Unit) => number | null;
        difficulty: AiDifficulty;
        style: AiStyle;
        rushSide: 0 | 1;
        think?: AiThinkHost;
    } {
        const difficulty = this.seats[seat]?.aiDifficulty ?? this.rules.aiDifficulty ?? DEFAULT_AI_DIFFICULTY;
        return {
            think: this.aiThinkHost(seat, difficulty),
            types: this.types,
            dispatch: (action: Action) => {
                const ok = this.dispatcher.dispatch(action);
                if (ok && (action.kind === 'buyTech' || action.kind === 'buy')) {
                    this.refreshFlightAlts();
                }
                // star: an AI seat's actions bypass dispatchPlayer
                // entirely, so send them here instead — same fog-filtered
                // path as any human seat's traffic
                if (ok && this.star && !this.hydrating) {
                    const actor = action.seat ?? this.humanSeat;
                    if (this.round >= 1 || action.kind === 'chooseCard') {
                        this.sendStarBuildMessage({ type: 'action', round: this.round, action, seq: this.nextSeatSeq(actor) });
                    }
                }
                return ok;
            },
            placement: this.placement,
            economy: this.economy,
            techTree: this.techTree,
            unlockedUnits: this.unlockedUnits,
            unlockUsedThisRound: this.unlockUsedThisRound,
            speciality: this.speciality,
            commander: this.commander,
            items: this.itemInventory,
            tactics: this.tacticInventory,
            rng,
            loadoutOf: (s: SeatId) => this.loadoutOf(s),
            deploySettings: this.settings.deploy,
            forgeSpellOwned: this.forgeSpellOwned,
            forgeSpellsOf: (s: SeatId) => this.forgeSpellsOf(s),
            opponents: this.rules.opponents,
            leveling: this.settings.leveling,
            ...(isSiege(this.settings)
                ? { yearRole: this.yearAttackerTeam() === this.seats[seat]?.team ? ('attacker' as const) : ('defender' as const) }
                : {}),
            deployCap: () => (this.deployState.limit[seat] ?? 0) + (this.deployState.extra[seat] ?? 0) - (this.deployState.used[seat] ?? 0),
            wallsLeft: () => this.wallsLeftFor(seat),
            postCost: (host) => postPrice(this.types, host, this.settings.postedUnits),
            postTakesBuy: postedUnitsRules(this.settings.postedUnits).takesBuy,
            // set on the seat in the lobby; a seat taken over (or a scenario's bot) plays the defaults
            lastBattle: () => this.lastBattle,
            sideHp: () => (this.seats[seat]?.team === 'player' ? this.playerHp : this.enemyHp),
            // a Rounds match fights every round from fixed HP: nothing to save there
            hpCarriesOver: !roundsVictory(this.settings),
            allySeat: this.seats[seat] ? (seatIdsOf(this.seats, this.seats[seat]!.team).find((s) => s !== seat) ?? null) : null,
            moatsOffered: () => this.secretUnits[this.humanSeat]!,
            armyBoosts: () => ({ settings: this.settings.boosts, attack: this.boostState.attack[seat] ?? 0, hp: this.boostState.hp[seat] ?? 0 }),
            roundRecruitLevel: () => this.recruitLevel[seat] ?? 1,
            packSizes: () => ({ size: this.packSize[seat] ?? 1, settings: this.settings.packSize }),
            lastingUnitLevel: () => this.lastingUnitLevel(seat),
            upgradeCostOf: (building: Unit) => {
                const up = buildingUpgradeFor(building, seat, this.settings.towers);
                return up && !up.maxed ? up.cost : null;
            },
            difficulty,
            // Random picks once, from the match seed: a resumed match (or a new host) plays the same
            ...resolvePersonality(
                this.seats[seat]?.aiPersonality ?? this.rules.aiPersonality ?? DEFAULT_AI_PERSONALITY,
                isSiege(this.settings) ? (this.yearAttackerTeam() === this.seats[seat]?.team ? 'attacker' : 'defender') : null,
                mulberry32(seedFrom(this.seed, `ai-personality-${seat}`)),
            ),
        };
    }

    /**
     * Star mode (2v2+): no local sender-side buffering — the HOST does all
     * fog buffering on the way OUT to each recipient (see `StarHub.relayBuild`),
     * so every client just sends immediately. A guest sends straight to the
     * host; the host relays (its own actions AND anything received from a
     * guest) to every other connected seat.
     */
    private sendStarBuildMessage(msg: Extract<NetMessage, { type: 'action' | 'undo' }>): void {
        if (!this.star) return;
        if (this.star.role === 'guest') {
            this.star.session.send(this.sealOutgoing(msg));
            return;
        }
        const fromSeat =
            msg.type === 'action' ? (msg.action.seat ?? this.humanSeat) : (msg.seat ?? this.humanSeat);
        this.relayStarBuildMessage(msg, fromSeat);
    }

    /** star host only: relay a just-applied action/undo to every OTHER connected seat */
    private relayStarBuildMessage(
        msg: Extract<NetMessage, { type: 'action' | 'undo' }>,
        fromSeat: SeatId,
    ): void {
        if (!this.star || this.star.role !== 'host') return;
        // without fog of war nothing is held back: every side counts as revealed at once
        this.star.hub.relayBuild(msg, fromSeat, (side) => !this.fogOfWar || this.starSideLocked(side));
        // single choke point for every star seat's build traffic, self- or
        // guest-originated alike — mirrors classic 1v1's two separate
        // mirrorBuildToSpectators call sites (own outgoing + peer incoming)
        // in one place
        this.mirrorBuildToSpectators(msg, this.star.hub.sideOf(fromSeat));
        this.syncSealLock();
        if (msg.type === 'action' && msg.action.kind === 'endDeployment') this.maybeStartStarBattle();
    }

    /** (star host only) canonical side → local team — seat 0 is always the host */
    private starTeamForCanonicalSide(side: 'a' | 'b'): Team {
        if (this.star?.role !== 'host') return 'player';
        return side === this.star.hub.sideOf(0) ? 'player' : 'enemy';
    }

    /** the other side's deployment stays hidden until the battle (a room may switch it off) */
    private get fogOfWar(): boolean {
        return this.rules.enemyIntel === 'fogged';
    }

    /** (star host only) has every seat on this canonical side locked in this round? */
    private starSideLocked(side: 'a' | 'b'): boolean {
        const team = this.starTeamForCanonicalSide(side);
        return seatIdsOf(this.seats, team).every((seat) => this.seatReady[seat]);
    }

    /**
     * Star host: the sole arbiter of when battle starts. Once both sides are
     * fully locked, flush every recipient's fog buffer and broadcast the go
     * signal BEFORE starting locally — PeerJS connections are ordered, so a
     * guest is guaranteed to receive/apply the flushed backlog before it
     * even sees `starBattleStart`, without needing a separate ack round-trip
     * (unlike 1v1's symmetric peers, there's one arbiter here to race against).
     */
    private maybeStartStarBattle(): void {
        if (!this.star || this.star.role !== 'host') return;
        if (this.phase !== 'build' || this.matchOver) return;
        if (!this.deployReady.player || !this.deployReady.enemy) return;
        if (!this.hydrating) {
            this.star.hub.flushAllBuffers();
            this.revealSealLock();
            for (const seat of this.star.hub.connectedSeats()) this.sendWhenCaughtUp(seat, { type: 'starBattleStart', round: this.round });
        }
        this.spectatorHub?.flushBuildBuffers();
        this.startBattlePhase();
    }

    /**
     * Host only: once every connected seat's battle-start hash has arrived
     * for this round, warn (console + debugLog) if any of them disagrees
     * with the host's own, AND treat each disagreeing seat exactly like it
     * needs a resync (see checkStarSeq/'starResyncRequest' — a hash
     * mismatch is really just a gap that per-seq tracking failed to catch,
     * e.g. a logic bug rather than a dropped message). A seat that never
     * reports (e.g. it dropped) just never completes the check — harmless,
     * since a drop already pauses the whole match via wireStar's
     * onSeatDropped.
     */
    /**
     * Star host only: the shared sync-barrier comparator, used by BOTH
     * checkpoints (battle-start via `starChecks`, battle-end via
     * `starBattleEndChecks`). Waits for every seat in `expectedSnapshot`
     * (frozen at collection start — see the field's own doc comment —
     * filtered against CURRENT `connectedSeats()` so a drop still correctly
     * shrinks it) to report into `hashes`, then either fast-paths via
     * `resumeIfAllClear()` if this round's comparison already ran once
     * (a recheck — e.g. triggered by a seat dropping mid-collection — must
     * never redo the comparison itself), or does the one-time compare:
     * all-match just calls `resumeIfAllClear()`; a mismatch batches every
     * disagreeing seat's name into ONE low-key `announceSystem` line (not
     * one per seat — stay low-key), adds each to `pendingSyncSeats`, and
     * unicasts each a fresh `matchCatchUp` via the existing
     * `starSeatReconnected` (already UI-agnostic — safe to reuse verbatim
     * for a reason other than a real disconnect). Returns the (possibly
     * now-true) "already compared" flag for the caller to persist.
     */
    private verifyStarSyncBarrier(
        hashes: ReadonlyMap<SeatId, number>,
        expectedSnapshot: readonly SeatId[],
        alreadyCompared: boolean,
    ): boolean {
        if (!this.star || this.star.role !== 'host') return alreadyCompared;
        const connected = new Set(this.star.hub.connectedSeats());
        const expected = expectedSnapshot.filter((s) => s === 0 || connected.has(s));
        if (!expected.every((s) => hashes.has(s))) return alreadyCompared; // still waiting on someone
        if (alreadyCompared) {
            this.resumeIfAllClear();
            return true;
        }
        const mine = hashes.get(0)!;
        const mismatched = expected.filter((s) => hashes.get(s) !== mine);
        if (mismatched.length > 0) {
            console.warn(
                `[mechili] star desync at round ${this.round}: seat(s) ${mismatched.join(', ')} ` +
                    `disagree with the host's own state hash`,
            );
            this.debugLog.log('star.desyncDetected', {
                round: this.round,
                mismatched,
                hashes: Object.fromEntries(hashes),
            });
            this.reportDesync('host', { mismatched, hashes: Object.fromEntries(hashes) });
            // A seat whose resyncs keep failing (its own machine computes the match differently —
            // a rebuild replays it the same wrong way) is left as it is after MAX_FAILED_RESYNCS:
            // the match goes on, a rebuild at every checkpoint helps nobody
            const resync: SeatId[] = [];
            for (const seat of mismatched) {
                if (this.syncGivenUp.has(seat)) continue;
                const misses = (this.syncMisses.get(seat) ?? 0) + 1;
                this.syncMisses.set(seat, misses);
                if (misses > MAX_FAILED_RESYNCS) {
                    this.syncGivenUp.add(seat);
                    const name = this.seats[seat]?.name;
                    if (name) this.announceSystem(t('hud:noticeOutOfSync', { name }), name);
                    this.debugLog.log('star.resyncGivenUp', { seat, round: this.round });
                } else {
                    resync.push(seat);
                }
            }
            const names = resync.map((s) => this.seats[s]?.name).filter((n): n is string => !!n);
            if (names.length > 0) {
                this.announceSystem(t('hud:noticeResyncing', { names: names.join(', ') }), names.join(', '));
            }
            for (const seat of resync) {
                this.pendingSyncSeats.add(seat);
                this.starSeatReconnected(seat);
            }
        }
        // agreeing again: its count starts over
        for (const seat of expected) if (hashes.get(seat) === mine) this.syncMisses.delete(seat);
        this.resumeIfAllClear();
        return true;
    }

    /**
     * Star host only: re-run whichever sync-barrier comparison(s) are
     * currently outstanding — needed because a seat dropping mid-collection
     * shrinks its frozen `expectedSnapshot` (via the current-connectedSeats
     * filter inside `verifyStarSyncBarrier`), and nothing else would notice
     * that the barrier is now waiting on a hash that will never arrive (see
     * `verifyStarSyncBarrier`'s own doc comment on this stall risk). Safe to
     * call unconditionally, even with no barrier active: a checkpoint that
     * isn't currently collecting has an empty snapshot/hash map, which fails
     * the "did every expected seat report" gate immediately (seat 0 stays in
     * `expected` even then, but is never in an empty hash map) and no-ops.
     * Also safe against a STALE already-resolved checkpoint from the
     * previous round (both `*Compared` flags and their snapshots only reset
     * at the start of the NEXT collection, not right after resolving) — that
     * just re-triggers `resumeIfAllClear()`'s own no-op guard
     * (`pendingStarSeats`/`pendingSyncSeats` empty and not `suspended`), it
     * can't spuriously resume anything.
     */
    private recheckStarSyncBarriers(): void {
        if (!this.star || this.star.role !== 'host') return;
        this.starChecksCompared = this.verifyStarSyncBarrier(
            this.starChecks,
            this.starChecksExpectedSeats,
            this.starChecksCompared,
        );
        this.starBattleEndChecksCompared = this.verifyStarSyncBarrier(
            this.starBattleEndChecks,
            this.starBattleEndChecksExpectedSeats,
            this.starBattleEndChecksCompared,
        );
    }

    /**
     * Battle starts only when both sides have locked in. Classic 1v1 no
     * longer has anything to "catch up" on first — every build action
     * (its own and the peer's) already sent and dispatched the instant it
     * happened, so whatever's arrived by the time both endDeployments land
     * is already everything there is; star mode never needed a wait here
     * either (see sendStarBuildMessage's doc comment).
     */
    private maybeStartBattleAfterDeploy(): void {
        if (this.phase !== 'build' || this.matchOver) return;
        if (!this.deployReady.player || !this.deployReady.enemy) return;
        this.spectatorHub?.flushBuildBuffers();
        this.startBattlePhase();
    }

    /**
     * The scenario this match plays: the editor draft for author / test, the
     * named scenario of the level package for play. Refuses one with errors.
     */
    private resolveScenario(): ScenarioDef | null {
        const request = this.settings.scenario;
        if (!request) return null;
        const scenarios = activeLevel().scenarios;
        // a package with exactly one scenario may be played without naming it
        const onlyOne = scenarios.size === 1 ? [...scenarios.values()][0] : undefined;
        const normalized = request.draft
            ? normalizeScenario(request.draft, this.types)
            : request.id !== undefined
              ? scenarios.get(request.id)
              : onlyOne;
        if (!normalized?.def) {
            throw new Error(
                `[game] scenario match without a scenario (${normalized?.issues[0]?.message ?? `the level has no scenario "${request.id ?? ''}"`})`,
            );
        }
        if (request.mode === 'play' && hasErrors(normalized.issues)) {
            throw new Error(`[game] scenario has errors: ${normalized.issues.filter((i) => i.level === 'error').map((i) => i.message).join('; ')}`);
        }
        return normalized.def;
    }

    /**
     * The scenario after this one in its package's `meta.jsonc` order, when
     * this match plays one of them and it isn't the last. Packages without a
     * meta order have no chain.
     */
    private nextScenarioId(): string | null {
        if (this.settings.scenario?.mode !== 'play') return null;
        const { scenarios, meta } = activeLevel();
        const order = meta?.def?.levels.map((l) => l.scenario).filter((id) => scenarios.get(id)?.def) ?? [];
        const current = this.playedScenarioId();
        const at = current !== undefined ? order.indexOf(current) : -1;
        return at >= 0 && at + 1 < order.length ? order[at + 1]! : null;
    }

    /** the scenario of its package this match plays (a lone scenario needs no id) */
    private playedScenarioId(): string | undefined {
        const request = this.settings.scenario;
        if (request?.mode !== 'play') return undefined;
        const { scenarios } = activeLevel();
        return request.id ?? (scenarios.size === 1 ? [...scenarios.keys()][0] : undefined);
    }

    /** a specific seat's own chosen commander card (null until picked) — tutorial cards included */
    private starterCardOfSeat(seat: SeatId): StartCard | null {
        const id = this.commander[seat];
        return id ? this.types.commander(id) : null;
    }

    /**
     * Stronghold click: if the oven will bake this deploy, play forge select
     * (own vs rival) instead of the commander bark; otherwise bark from the
     * first seat on that side with a real commander.
     */
    private playStrongholdSelectBark(unit: Unit): void {
        const team = unit.team;
        if (team !== 'player' && team !== 'enemy') return;
        if (this.strongholdForgeWillBake(unit)) {
            audio.playForgeSelect(team === 'enemy');
            return;
        }
        for (const seat of seatIdsOf(this.seats, team)) {
            const card = this.starterCardOfSeat(seat);
            if (
                card &&
                card.id !== NO_COMMANDER_CARD_ID &&
                card.speciality !== 'tutorial'
            ) {
                if (team === 'player') audio.playCommanderSelect(card.id);
                else audio.playCommanderSelectRival(card.id);
                return;
            }
        }
    }

    /**
     * Oven has a resolvable bake product (same intel rules as chimney FX —
     * fogged enemy keeps don't leak live oven state).
     */
    private strongholdForgeWillBake(unit: Unit): boolean {
        if (!hasAbility(unit.type, 'forge') || unit.destroyed) return false;
        const team: Team = unit.team === 'horde' ? 'player' : unit.team;
        const fogged = this.placement.isIntelFogged(unit);
        const snapIds =
            fogged && this.buildingIntelSnapshot
                ? this.buildingIntelSnapshot.forge[team]
                : null;
        const oven: (ForgeSlot | null)[] = snapIds
            ? snapIds.map((id) =>
                  id ? { itemId: id, seat: -1 as SeatId, round: -1 } : null,
              )
            : this.forgeSlots[team]!;
        return !!resolveForge(this.types, oven, this.teamForgePool(team)).product;
    }

    /** Forge spells buyable this round (a tutorial lesson narrows them per round). */
    private forgeSpellsOf(seat: SeatId): readonly string[] | undefined {
        return this.tutorial?.forgeSpellsOf(seat) ?? this.starterCardOfSeat(seat)?.forgeSpells;
    }

    /**
     * After souls / just before the next deploy: play a proud win bark from one
     * commander on the winning side (random seat in 2v2). Audible for everyone —
     * including the losing side. No-op on draws, test battles, hydrate, or before VO ships.
     * Armed from {@link announceBattleEnd} (solo leads deploy by a short beat)
     * and from the star path in {@link proceedAfterHpDraw} (overlay, no wait).
     * @param completedRound battle round that just finished (before {@link round} increments)
     * @returns true when a celebrate was started (solo caller may lead deploy by a beat)
     */
    private playRoundVictorBark(completedRound: number): boolean {
        // not while a replay is filmed either: the portrait flies over the film's loader (it is page-level DOM)
        if (this.hydrating || this.replayFastForward || this.filmDt !== null || this.editorMode === 'test' || completedRound < 1) return false;
        let winningTeam: Team | null = null;
        if (roundsVictory(this.settings)) {
            const last = this.yearRounds[this.yearRounds.length - 1];
            if (!last) return false;
            winningTeam =
                last === 'attacker'
                    ? this.yearAttackerTeam()
                    : this.yearAttackerTeam() === 'player'
                      ? 'enemy'
                      : 'player';
        } else if (this.playerHp > this.enemyHp) {
            winningTeam = 'player';
        } else if (this.enemyHp > this.playerHp) {
            winningTeam = 'enemy';
        }
        if (!winningTeam) return false;

        const seats = seatIdsOf(this.seats, winningTeam).filter((seat) => {
            const card = this.starterCardOfSeat(seat);
            return !!card && card.id !== 'none' && card.speciality !== 'tutorial';
        });
        if (seats.length === 0) return false;
        // Deterministic across clients (same HP + round) so 2v2 hears/sees the same bark.
        const seed =
            ((completedRound * 10007) ^ (this.playerHp * 31) ^ (this.enemyHp * 17) ^ 0x9e3779b9) >>>
            0;
        const seat = seats[seed % seats.length]!;
        const card = this.starterCardOfSeat(seat)!;
        this.hud.playVictorCelebrate(seat, () => audio.playCommanderWin(card.id));
        return true;
    }

    /** speciality names under each commander chip — enemy picks stay hidden
     *  until you have picked and every enemy seat has picked */
    private syncSpecialities(): void {
        const humanPicked = this.starterPicked[this.humanSeat];
        const allEnemiesPicked = seatIdsOf(this.seats, 'enemy').every((s) => this.starterPicked[s]);
        this.hud.setSeatSpecialists(
            this.seats.map((_, seat) => {
                const team = this.seats[seat]!.team;
                if (!this.starterPicked[seat]) return { seat, card: null };
                if (team === 'enemy' && !(humanPicked && allEnemiesPicked)) return { seat, card: null };
                const card = this.starterCardOfSeat(seat);
                // Hidden tutorial commander must never surface in HUD labels.
                return { seat, card: card?.speciality === 'tutorial' ? null : card };
            }),
        );
    }

    /** local specialist is locked in — start match once every seat has picked */
    /**
     * Commanders decided by the rules instead of an offer (scenario 'fixed' /
     * 'none'): the player gets the fixed commander or none, every computer seat
     * none. Logged like any pick, so resume and replay rebuild it.
     */
    private applyRuleCommanders(): void {
        if (this.starterPicked[this.humanSeat]) {
            this.afterStarterPick(); // resumed — the picks are already in the log
            return;
        }
        const rule = this.rules.commander;
        const playerCard = rule.mode === 'fixed' ? rule.id : NO_COMMANDER_CARD_ID;
        this.dispatchPlayer({ kind: 'chooseCard', team: 'player', cardId: playerCard });
        const none = this.types.commander(NO_COMMANDER_CARD_ID);
        this.opponent.chooseStarter(none ? [none] : []);
        for (const e of this.extraAis) e.ai.chooseStarter(none ? [none] : []);
        this.afterStarterPick();
    }

    private afterStarterPick(): void {
        this.refreshShopHud();
        this.syncSpecialities();
        this.maybeStartMatch();
    }

    /**
     * The narrow view of this match the tutorial lessons drive. Built with
     * getters so it can be handed to the runtime before the rest of the
     * constructor has wired up the HUD / opponent.
     */
    private tutorialHost(): TutorialHost {
        const game = this;
        return {
            get types() {
                return game.types;
            },
            get settings() {
                return game.settings;
            },
            get map() {
                return game.map;
            },
            get placement() {
                return game.placement;
            },
            get economy() {
                return game.economy;
            },
            get techTree() {
                return game.techTree;
            },
            get hud() {
                return game.hud;
            },
            get seats() {
                return game.seats;
            },
            get humanSeat() {
                return game.humanSeat;
            },
            get opponent() {
                return game.opponent;
            },
            get round() {
                return game.round;
            },
            get hydrating() {
                return game.hydrating;
            },
            get watching() {
                return game.watching;
            },
            get introActive() {
                return game.introActive;
            },
            get starterPicked() {
                return game.starterPicked;
            },
            get unlockUsedThisRound() {
                return game.unlockUsedThisRound;
            },
            get unlockedUnits() {
                return game.unlockedUnits;
            },
            get deployState() {
                return game.deployState;
            },
            get boostState() {
                return game.boostState;
            },
            get tacticInventory() {
                return game.tacticInventory;
            },
            get forgeSpellOwned() {
                return game.forgeSpellOwned;
            },
            get oilStamps() {
                return game.oilStamps;
            },
            get spellStamps() {
                return game.spellStamps;
            },
            get armedTactic() {
                return game.armedTactic;
            },
            get tacticDraftStart() {
                return game.tacticDraftStart;
            },
            get recruitLevel() {
                return game.recruitLevel;
            },
            get itemInventory() {
                return game.itemInventory;
            },
            get runeWorks() {
                return game.runeWorks;
            },
            get forgeSlots() {
                return game.forgeSlots;
            },
            get armedItem() {
                return game.armedItem;
            },
            cameraSnap: () => {
                const pose = this.rig.getPose();
                const right = this.rig.groundRight;
                const forward = this.rig.groundForward;
                return {
                    x: pose.x,
                    z: pose.z,
                    zoom: pose.zoom,
                    heading: pose.heading,
                    pitch: pose.pitch,
                    right: { x: right.x, z: right.z },
                    forward: { x: forward.x, z: forward.z },
                };
            },
            dispatchPlayer: (action) => this.dispatchPlayer(action),
            afterStarterPick: () => this.afterStarterPick(),
            refreshShopHud: () => this.refreshShopHud(),
            updateSelectionUi: () => this.updateSelectionUi(),
            unitInfo: (unit) => this.selectionInfo.unitInfo(unit),
            strongholdArcherCount: (team) => this.strongholdArcherCount(team),
            starterForgeSpellsOf: (seat) => this.starterCardOfSeat(seat)?.forgeSpells,
            cancelTacticPlacement: () => this.cancelTacticPlacement(),
            restoreSideHp: (hp) => this.restoreTutorialHp(hp),
        };
    }

    /** the specialist overlay (also re-shown after a resume that predates the pick) */
    private showStarterPick(offer: StartCard[], opts?: { duringIntro?: boolean }): void {
        if (this.introActive && !opts?.duringIntro) {
            this.deferredStarterOffer = [...offer];
            return;
        }
        this.playerStarterOffer = [...offer];
        // the pick has its own short clock — expiry auto-picks at random
        this.phaseRemaining = secondsForRound(this.settings.specialistTimeSeconds, this.round);
        this.hud.showStartCards(offer, undefined, (cardId) => {
            this.playerStarterOffer = null;
            this.dispatchPlayer({ kind: 'chooseCard', team: 'player', cardId });
            this.broadcast({ type: 'starter', cardId, side: this.localSeat() });
            this.opponent.chooseStarter(this.starterOfferFor('enemy', this.rngCards.enemy));
            this.triggerExtraStarters('player');
            this.triggerExtraStarters('enemy');
            this.afterStarterPick();
        });
    }

    /**
     * Duo modes: once a side's primary seat has picked (human above, or the
     * classic AI just above/below), every OTHER AI seat on that side also
     * picks its own starter card — own army, own lane. The `chooseCard`
     * guard (actions.ts) only lets the side's FIRST pick set shared
     * HP/speciality/items, so repeat picks are side-effect-free there.
     */
    private triggerExtraStarters(team: Team): void {
        for (const e of this.extraAis) {
            if (e.team !== team || this.starterPicked[e.seat]) continue;
            e.ai.chooseStarter(this.starterOfferFor(team, e.rng, e.seat));
        }
    }

    /**
     * The commander cards a side is offered at round 0: a mode may hand a side
     * its commander (The Year's Komtur attacker) — then it is the only card and
     * nothing is drawn from that side's stream; otherwise four at random
     * (every playable commander when `?allCommanders`).
     */
    /**
     * The commanders a seat is offered: those of the army it plays (see
     * StartCard.army) — every Standard commander's pool as before, an army
     * with fewer just offers what it has. `seat` omitted = the side's own
     * player (the local seat, or the enemy's first).
     */
    private starterOfferFor(team: Team, rng: () => number, seat?: SeatId): StartCard[] {
        const climb = this.settings.climb;
        const forced =
            climb?.attackerCommander && isSiege(this.settings) && this.yearAttackerTeam() === team
                ? this.types.commander(climb.attackerCommander)
                : null;
        if (forced) return [forced];
        const who = seat ?? (team === 'player' ? this.humanSeat : primarySeatOf(this.seats, team));
        const army = this.seats[who]?.army ?? 'standard';
        const pool = this.types.commanders.filter((c) => (c.army ?? 'standard') === army);
        const n = offerAllCommanders() ? pool.length : Math.min(4, pool.length);
        return this.draw(pool, n, rng);
    }

    /** timer ran out before the player picked a specialist — choose one at random.
     *  Plain Math.random is correct here: the pick is broadcast/logged as an
     *  action, and consuming the seeded card stream for a timing-dependent
     *  event would desync future offers from what a rebuild computes. */
    private autoPickSpecialist(): void {
        if (this.starterPicked[this.humanSeat] || !this.playerStarterOffer?.length) return;
        const pick =
            this.playerStarterOffer[
                Math.floor(Math.random() * this.playerStarterOffer.length)
            ]!;
        this.hud.hideCardOverlay();
        this.playerStarterOffer = null;
        this.dispatchPlayer({ kind: 'chooseCard', team: 'player', cardId: pick.id });
        this.broadcast({ type: 'starter', cardId: pick.id, side: this.localSeat() });
        this.opponent.chooseStarter(this.starterOfferFor('enemy', this.rngCards.enemy));
        this.triggerExtraStarters('player');
        this.triggerExtraStarters('enemy');
        this.afterStarterPick();
    }

    /** timer ran out during the card-pick clock — skip the offer */
    private autoSkipRoundCard(): void {
        if (this.round < 2 || this.roundCardTaken[this.humanSeat] || !this.awaitingCards) return;
        this.hud.hideCardOverlay();
        this.dispatchPlayer({ kind: 'roundCard', team: 'player', cardId: null });
        this.awaitingCards = false;
    }

    /** build-phase clock hit zero — finish card pick, or lock in deployment */
    private onDeployTimerExpired(): void {
        if (this.round === 0 && !this.starterPicked[this.humanSeat]) {
            this.autoPickSpecialist();
            return;
        }
        if (this.phase !== 'build' || this.seatReady[this.humanSeat]) return;
        // card pick has its own (shorter) clock; when IT expires, auto-skip
        // and start a fresh deploy clock instead of falling straight through
        // to ending deployment with whatever near-zero time is left
        if (this.awaitingCards) {
            this.autoSkipRoundCard();
            this.phaseRemaining = this.deploySeconds();
            return;
        }
        this.dispatchPlayer({ kind: 'endDeployment', team: 'player' });
    }

    // --- spectators (hub is host-only; roster is readable from either side) -

    /** the guest has no hub of its own — it just tracks whatever the host broadcasts */
    private receivedRoster: RosterEntry[] = [];

    /** everyone currently seated at the match, for future UI use — a host
     *  (classic or star) always has the live answer; a guest or spectator
     *  has whatever it was last told */
    roster(): RosterEntry[] {
        if (this.spectateSession) return this.receivedRoster;
        return this.side === 'a' ? this.buildRoster() : this.receivedRoster;
    }

    /** everyone currently seated at the match, for roster display. Classic
     *  1v1 keeps its original two hardcoded entries (no seat model there);
     *  star matches list every seat instead. */
    private buildRoster(): RosterEntry[] {
        const players: RosterEntry[] = this.star
            ? this.seats.map((def, seat) => ({
                  name: seat === this.humanSeat ? this.playerNames.local : def.name,
                  role: 'player' as const,
                  team: def.team,
                  controller: def.controller,
              }))
            : [
                  { name: this.ownerName('player'), role: 'player', team: 'player' },
                  { name: this.ownerName('enemy'), role: 'player', team: 'enemy' },
              ];
        return [
            ...players,
            ...(this.spectatorHub?.names().map((name) => ({ name, role: 'spectator' as const })) ?? []),
        ];
    }

    /**
     * {name, side, connected} for every human seat — fed to the backend's
     * room list (see registerSpectateEndpoint's snapshot callback) so a menu
     * can recognize the caller's own name among a running match's
     * DISCONNECTED seats and offer "resume" instead of "spectate", without
     * having to connect first. Star-mode-specific (StarHub.connectedSeats
     * is the only thing that actually tracks per-seat connectivity) — a
     * classic 1v1 host just reports every seat connected, since its own
     * reconnect story is the existing localStorage resume marker, not this.
     */
    private backendRosterSnapshot(): RoomRosterEntry[] {
        const hub = this.star?.role === 'host' ? this.star.hub : null;
        const connected = hub ? new Set(hub.connectedSeats()) : null;
        return this.seats
            .map((def, seat) => ({ def, seat }))
            .filter(
                ({ def, seat }) =>
                    def.controller === 'human' ||
                    // a seat AI took over after its original player dropped —
                    // still worth listing (as disconnected) so that player can
                    // find their way back via the room list's existing Resume
                    // UI, same as a seat mid-grace-window already does. A
                    // seat that started AI-controlled (2v2ai bot fill) is
                    // never reclaimable, so it's correctly excluded here.
                    !!hub?.isReclaimable(seat),
            )
            .map(({ def, seat }) => ({
                name: def.name,
                // canonical 'a'/'b' — hub.sideOf is the authoritative source
                // once one exists; classic 1v1 has exactly two seats, host
                // always seat 0/'a'
                side: hub ? hub.sideOf(seat) : seat === 0 ? 'a' : 'b',
                // seat 0 (the host) is never in StarHub's own bySeat map —
                // it's this client, always connected by definition
                connected: seat === 0 || !connected || connected.has(seat),
                aiControlled: !!hub?.isReclaimable(seat),
            }));
    }

    private broadcastRoster(): void {
        this.broadcast({ type: 'roster', entries: this.buildRoster() });
        this.pushSpectatorBadge();
    }

    /** current spectator names, pushed to the persistent topbar badge —
     *  called whenever the roster changes, from whichever side learns of it */
    private pushSpectatorBadge(): void {
        this.hud.setSpectators(
            this.roster()
                .filter((e) => e.role === 'spectator')
                .map((e) => e.name),
        );
    }

    /** sends to the opponent AND mirrors to any connected spectators */
    private broadcast(msg: NetMessage): void {
        if (this.star) {
            if (this.star.role === 'guest') this.star.session.send(msg);
            else this.star.hub.broadcast(msg);
        }
        this.spectateSession?.send(msg);
        this.mirrorToSpectators(msg);
    }

    /** a host-originated announcement (spectator joined/left, a seat
     *  reconnected) — shown locally AND broadcast, via the same 'chat'
     *  channel real chat rides, but rendered with Hud.addSystemMessage
     *  (no sender chip) instead of addChat. `subject` is the relevant
     *  person's name, kept for context/debugging even though a receiver
     *  never treats a `role:'system'` message as something they said. */
    private announceSystem(text: string, subject: string): void {
        this.hud.addSystemMessage(text);
        this.broadcast({ type: 'chat', item: { kind: 'text', text }, from: { name: subject, role: 'system' } });
    }

    /** relays something we already handled (sent OR just received from the
     *  opponent) out to spectators — never echoed back to the sender,
     *  that's the peer who either sent it to us or already has it */
    private mirrorToSpectators(msg: NetMessage): void {
        if (msg.type === 'action' || msg.type === 'undo') {
            // caller should use mirrorBuildToSpectators with an explicit seat
            return;
        }
        this.spectatorHub?.broadcast(msg);
    }

    /**
     * Vision-filtered relay of build action/undo to spectators. Stamps the
     * WIRE-LEVEL `side` onto the message so a spectator watching both real
     * players at once can tell whose action this is without needing to
     * decode a seat number (see onSpectateMessage) — `action.seat`/
     * `undo.seat` are canonical roster indices now (host=0, guest=1 on
     * every client), so this is purely a display-label convenience, not a
     * perspective fix.
     */
    private mirrorBuildToSpectators(
        msg: Extract<NetMessage, { type: 'action' | 'undo' }>,
        seat: 'a' | 'b',
    ): void {
        const bothLocked = this.deployReady.player && this.deployReady.enemy;
        // `action.seat` (and therefore unit ids derived from it) is
        // canonical on every client now — a guest's own seat is a fixed
        // roster index (host=0, guest=1), not "0 = mine" — so a spectator's
        // placement, which agrees with that same canonical numbering,
        // resolves it correctly with no translation. `action.team` is
        // whatever the sender's own local roster calls its side (still
        // "player" for a guest's own actions), but nothing downstream
        // trusts it — every consumer (drainStarRemoteQueue,
        // drainSpectateQueue) re-derives team fresh from its OWN local
        // `seats[seat].team` before dispatching, keyed by the canonical
        // seat, so a stale sender-perspective team string here is harmless.
        this.spectatorHub?.relayBuild({ ...msg, side: seat }, bothLocked);
    }

    /**
     * Host-only: opens the dedicated spectator broadcast Peer for this
     * match's lifetime — the classic 1v1 host, or (per TEAM_MODES_PLAN §5b)
     * a star host, since `SpectatorHub`/`SpectatorVision` are already
     * side-based, not seat-count-based. Best-effort — if it fails to open
     * (e.g. offline), spectating just isn't available this match; it never
     * blocks or disrupts play, which only ever depends on `this.star`.
     */
    /**
     * Republish "this match is live, watch it here" with the CURRENT round
     * and roster, on whichever discovery channel this match uses.
     *
     * The cloud backend re-reads its snapshot callback on every beat, so the
     * web path was already self-freshening; Steam and LAN publish a one-shot
     * record via `onLiveRoomAd`, so without an explicit republish their room
     * entries kept advertising the round the match STARTED at and a roster
     * from before anyone dropped. Both now update at the same moments —
     * that "resume vs. spectate" decision reads the same in the menu no
     * matter which transport the match is running on.
     */
    private refreshRoomAd(): void {
        this.spectateRegistration?.refreshNow();
        if (this.spectatePeerId === null) return;
        this.onLiveRoomAd?.({
            spectate: this.spectatePeerId,
            round: this.round,
            roster: this.backendRosterSnapshot(),
        });
    }

    private startSpectatorHub(): void {
        void (async () => {
            let hub: SpectatorHub;
            try {
                const log = (category: string, data?: unknown) => this.debugLog.log(category, data);
                // A Steam match spectates over Steam's own P2P, never PeerJS —
                // main.ts supplies that transport; the hub (and every bit of
                // vision/fog logic in it) is the same object either way.
                const transport = await this.onCreateSpectatorTransport?.();
                hub = transport ? SpectatorHub.openWith(transport, log) : await SpectatorHub.open(log);
            } catch {
                // No hub means nobody can watch, but the room must still stop
                // advertising itself as joinable: a transport's ad marks a
                // match as started by carrying a round, and without that a
                // stranger is still offered a seat the host would have to
                // refuse.
                this.onLiveRoomAd?.({
                    spectate: '',
                    round: this.round,
                    roster: this.backendRosterSnapshot(),
                });
                return;
            }
            if (this.disposed || this.matchOver) {
                hub.close();
                return;
            }
            this.spectatorHub = hub;
            this.spectatePeerId = hub.endpoint;
            // Every transport advertises through its OWN discovery channel
            // (Steam lobby data, LAN announce, the cloud backend below) — this
            // is the one that reaches all three.
            this.onLiveRoomAd?.({
                spectate: hub.endpoint,
                round: this.round,
                roster: this.backendRosterSnapshot(),
            });
            // The cloud backend belongs to the WEB transport alone. A LAN host
            // registered there would put their identity on the internet against
            // the whole point of playing on a LAN, and a Steam host would
            // publish a steamId64 under a field the web room list reads as a
            // peer id — an endpoint no web spectator could ever dial anyway.
            // (a classic, non-star 1v1 host is PeerJS by construction)
            const discovery = this.star?.role === 'host' ? this.star.discovery : undefined;
            const usesCloudDiscovery = !this.star || discovery === undefined || discovery === 'matchmaking';
            if (usesCloudDiscovery) {
                this.spectateRegistration = registerSpectateEndpoint(
                    hub.endpoint,
                    this.playerNames.local,
                    // seat COUNT, not `this.star` truthiness — 1v1 is a 2-seat
                    // star match now too, so `this.star` alone can no longer
                    // tell 1v1 and 2v2 apart (repro: room list showed
                    // "watch mangoo (2v2)" for a plain 1v1 room)
                    this.seats.length > 2 ? '2v2' : '1v1',
                    () => ({ roster: this.backendRosterSnapshot(), round: this.round }),
                );
            }
            hub.onRosterChange = () => this.broadcastRoster();
            hub.onSpectatorChat = (name, item) => {
                const relayed: NetMessage = { type: 'chat', item, from: { name, role: 'spectator' } };
                if (this.star?.role === 'host') this.star.hub.broadcast(relayed);
                hub.broadcast(relayed);
            };
            hub.onSpectatorDebugLog = (events) => this.debugLog.ingest(events);
            hub.onSpectatorJoined = (name) =>
                this.announceSystem(t('hud:noticeSpectatorJoined', { name }), name);
            hub.onSpectatorLeft = (name) =>
                this.announceSystem(t('hud:noticeSpectatorLeft', { name }), name);
            hub.listen((claimedName, build, conn) => {
                if (!isSameBuild(build)) {
                    conn.send({
                        type: 'spectateRejected',
                        reason: t('hud:noticeVersionMismatch', {
                            host: formatBuild(ourBuild(), build),
                            you: formatBuild(build, ourBuild()),
                        }),
                    });
                    conn.close();
                    return;
                }
                // disambiguate a duplicate display name among CURRENTLY
                // connected spectators — a player granting live vision
                // (net.ts's SpectatorHub.setSeatLive) can only identify a
                // spectator by this name, matching the FIRST viewer whose
                // name matches; two spectators sharing one name would let
                // either silently receive a grant meant for the other.
                const existingNames = new Set(hub.names());
                let name = claimedName;
                for (let suffix = 2; existingNames.has(name); suffix++) name = `${claimedName} (${suffix})`;
                const vision: SpectatorVision = { mode: 'battle' };
                const resume = this.exportResumeForSpectator(vision);
                this.debugLog.log('vision.admitSnapshot', {
                    name,
                    round: this.round,
                    phase: this.phase,
                    exportedCount: resume.actions.length,
                    exported: resume.actions.map((e) => ({
                        round: e.round,
                        kind: e.action.kind,
                        team: e.action.team,
                        seat: e.action.seat,
                        typeId: (e.action as { typeId?: string }).typeId,
                        unitId: (e.action as { unitId?: number }).unitId,
                    })),
                });
                conn.send({
                    type: 'matchCatchUp',
                    version: GAME_VERSION,
                    contentHash: currentContentHash(),
                    ...resume,
                    viewer: { kind: 'spectator', vision },
                });
                hub.admit(name, conn, vision);
                // backfill whatever the snapshot just excluded (already
                // happened before this connection existed, so relayBuild's
                // buffer never saw it) — flushes naturally at the next
                // reveal (see excludedActionsForSpectatorResume). team is
                // reliably canonical in OUR OWN log (host's own entries are
                // 'player', the guest's are 'enemy' — see swapTeams:false
                // in hydrate's doc comment), so it directly gives the side
                // tag onSpectateMessage now expects on every action.
                const excluded = this.excludedActionsForSpectatorResume(vision);
                this.debugLog.log('vision.admitSeed', {
                    name,
                    round: this.round,
                    phase: this.phase,
                    seededCount: excluded.length,
                    seeded: excluded.map((e) => ({
                        kind: e.action.kind,
                        team: e.action.team,
                        round: e.round,
                    })),
                });
                for (const e of excluded) {
                    hub.seedBuildBuffer(conn, {
                        type: 'action',
                        round: e.round,
                        action: e.action,
                        side: e.action.team === 'player' ? 'a' : 'b',
                        // spectators aren't seq-checked (see NetMessage's
                        // 'action' doc comment) — placeholder only
                        seq: 0,
                    });
                }
            });
        })();
    }

    /**
     * Grant or revoke live deploy vision for a spectator, for MY OWN side
     * only (never someone else's — that side's own players consent for
     * themselves). Works for every real player: the classic 1v1 host/guest,
     * a star host (covers its own seat AND any ally on the same side, since
     * vision is side-keyed, not per-seat), and any star guest (ally or
     * enemy) via its own connection to the host.
     */
    grantSpectatorLive(spectatorName: string, grant: boolean): void {
        const seat = this.localSeat();
        if (this.side === 'a' && this.spectatorHub) {
            this.spectatorHub.setSeatLive(spectatorName, seat, grant);
            return;
        }
        // guest asks the host to update vision, over its own star session
        const msg: NetMessage = { type: 'spectateGrant', spectatorName, seat, grant };
        if (this.star?.role === 'guest') this.star.session.send(msg);
    }

    /**
     * Wires the star (2v2+) transport, for either role and every network.
     *
     * A drop is not terminal: the host suspends the seat and pauses EVERY
     * client for `STAR_RECONNECT_GRACE_MS` (beginStarSeatSuspend), the
     * dropped guest redials underneath (beginStarGuestReconnect), and the
     * window ends in either a reclaim (starSeatReconnected) or AI takeover /
     * forfeit (resolveSeatGone). A player who comes back after that can
     * still take their seat off the AI by name (onSeatReclaimedFromAi).
     */
    private wireStar(star: StarRole): void {
        if (star.role === 'guest') {
            this.wireStarGuestSession(star.session);
        } else {
            star.hub.onDebugEvent = (category, data) => this.debugLog.log(category, data);
            star.hub.onMessage = (seat, msg) => this.onStarMessage(msg, seat);
            star.hub.onSeatSuspended = (seat) => {
                // a seat that just explicitly quit (handleSeatQuit already
                // ran) has its own connection close moments later as its
                // client tears down — that's expected, not a drop to wait
                // out
                if (this.matchOver) {
                    // after the end a closed link just means they left (tab closed, no farewell)
                    const name = this.seats[seat]?.name;
                    if (name) this.noteDeparted(name);
                    return;
                }
                if (this.quitSeats.has(seat)) return;
                // left after their match ended (farewell) — not a drop to wait out
                if (this.departedSeats.has(seat)) return;
                this.beginStarSeatSuspend(seat);
            };
            star.hub.onSeatReconnected = (seat) => this.starSeatReconnected(seat);
            star.hub.onSeatReclaimedFromAi = (seat) => this.reclaimSeatFromAi(seat);
            star.hub.onSeatDropped = (seat) => {
                // the grace window elapsed with nobody reclaiming this seat
                // — resolve it exactly like a voluntary quit (AI takeover,
                // or a forfeit if it was the last human on its side) rather
                // than leaving the other 3 players permanently frozen
                // because one of them never came back
                if (this.quitSeats.has(seat)) return;
                // the outcome is decided — no AI takeover / forfeit for a farewell
                if (this.departedSeats.has(seat)) return;
                this.resolveSeatGone(seat);
                // a start still waiting for this player goes on without them
                this.checkStartBarrier();
            };
        }
    }

    /** (re)wires a star guest's connection to the host — called at match
     *  start and again after every successful redial, so a second (or
     *  third...) drop is caught exactly the same way as the first */
    private wireStarGuestSession(session: GuestSession): void {
        session.attach((msg) => this.onStarMessage(msg));
        session.onClose = () => this.beginStarGuestReconnect(session);
    }

    /**
     * Star guest only: the connection to the host just dropped. Pauses
     * locally (same shape as classic 1v1's beginReconnectGrace) and redials
     * the SAME host peer id with our own still-alive Peer object for up to
     * STAR_RECONNECT_GRACE_MS (matching StarHub's own grace window on the
     * host — see dropSeat) instead of classic 1v1's page-reload-based
     * resume. Falls back to today's existing terminal suspend() on any
     * failure/timeout/rejection — the fail-safe design used everywhere else
     * in this feature, since there is zero live-testing coverage for it yet.
     */
    private beginStarGuestReconnect(session: GuestSession): void {
        if (this.matchOver) {
            const host = this.seats[0]?.name;
            if (host) this.noteDeparted(host);
            else this.hud.setRematchState('gone');
        }
        // the host said goodbye after its match ended: we just watch ours out
        // locally (the outcome is decided) — nothing to reconnect to
        if (this.hostDeparted) return;
        if (this.matchOver || !this.star || this.star.role !== 'guest' || this.star.session !== session) {
            return;
        }
        const star = this.star;
        this.suspended = true;
        this.hud.hidePauseMenu();
        this.placement.deselect();
        this.armedItem = null;
                this.hud.showNotice(
                    t('hud:noticeLostConnectionReconnecting'),
                    t('hud:giveUp'),
                    () => this.voluntaryQuit(),
                );
        const controller = new AbortController();
        this.starRedialAbort = controller;
        const timeout = setTimeout(() => controller.abort(), STAR_RECONNECT_GRACE_MS);
        void session
            .redial(star.mySeat, controller.signal)
            .then(async (fresh) => {
                if (this.matchOver || this.disposed) {
                    fresh.close();
                    return;
                }
                const reply = await fresh.once();
                if (this.matchOver || this.disposed) {
                    fresh.close();
                    return;
                }
                if (reply.type === 'matchCatchUp' && reply.viewer.kind === 'seat') {
                    // hand off to main.ts for a full teardown-and-reconstruct
                    // (Phase 7) — this (about to be destroyed) Game object
                    // does nothing further with `fresh`/`reply` itself; the
                    // "reconnecting…" notice stays up until the replacement
                    // Game takes over the screen, rather than flashing hidden
                    this.onNeedsFullResync?.(fresh, reply);
                } else {
                    fresh.close();
                    if (!this.matchOver) this.suspend(t('hud:noticeHostRejectedReconnect'));
                }
            })
            .catch(() => {
                if (!this.matchOver) this.suspend(t('hud:noticeLostConnection'));
            })
            .finally(() => {
                clearTimeout(timeout);
                if (this.starRedialAbort === controller) this.starRedialAbort = null;
            });
    }

    /**
     * After a hydrate/catch-up that skipped `onBuildPhase` (see startBuildPhase's
     * `!hydrating` guard), any local AI seat that still hasn't locked in for
     * the current build must act now. Otherwise a solo (or host-with-AI)
     * resume that lands on a brand-new deployment — log ended at the previous
     * round's endDeployment pair, battle was fast-forwarded, AI never ran —
     * lets the human lock in and then wait forever on an enemy that will
     * never end. Safe no-op when every AI seat is already seatReady (normal
     * mid-deploy resume where the bot's endDeployment is already in the log)
     * or when this client doesn't drive AI (net peer / star guest / watch).
     */
    private ensureLocalAiBuildActions(): void {
        if (this.watching || this.matchOver || this.phase !== 'build') return;
        if (this.star?.role === 'guest') {
            this.playHostlessAis();
            return;
        }

        if (this.opponent instanceof AiOpponent) {
            const seat = primarySeatOf(this.seats, 'enemy');
            if (!this.seatReady[seat]) this.opponent.onBuildPhase(this.round);
        }
        for (const e of this.extraAis) {
            if (!this.seatReady[e.seat]) e.ai.onBuildPhase(this.round);
        }
        this.maybeStartBattleAfterDeploy();
        if (this.star) this.maybeStartStarBattle();
    }

    /** a hostless match just opened: what its AI seats still have to do this round */
    private playHostlessAis(): void {
        if (this.round === 0) {
            if (this.extraAis.length === 0 || !this.starterPicked[this.humanSeat]) return;
            this.triggerExtraStarters('player');
            this.triggerExtraStarters('enemy');
            this.afterStarterPick();
            return;
        }
        for (const { ai, seat } of this.extraAis) {
            if (this.seatReady[seat]) continue;
            ai.onBuildPhase(this.round);
            if (this.pendingOffer && !this.roundCardTaken[seat]) ai.onRoundCards(this.drawRoundOffer());
        }
    }

    /** counts, per seat, how many `LoggedAction`s in `log` originated from
     *  that seat — the exact formula `nextSeatSeq`'s stamping agrees with,
     *  PROVIDED `log` is that seat's own complete, unfiltered history (see
     *  `seedSeqTracking`'s own doc comment on why a fog-filtered log breaks
     *  this assumption for a reconnecting seat). */
    private seatActionCounts(log: LoggedAction[]): number[] {
        const counts = new Array<number>(this.seats.length).fill(0);
        for (const entry of log) {
            const seat = entry.action.seat;
            if (seat !== undefined) counts[seat] = (counts[seat] ?? 0) + 1;
        }
        return counts;
    }

    /**
     * (Re)seeds `seatSendSeq`/`lastSeqSeen` from the current log — called
     * once at construction (fresh match: everything zero) and again after
     * any hydrate/replay completes (cold reconnect, live resync), since a
     * resumed log already reflects everything that happened and both
     * counters must resume from exactly that point.
     *
     * Deliberately ALWAYS counts locally, even for a star guest resuming
     * via `matchCatchUp` whose `actions` are fog-filtered (this-round enemy
     * actions withheld until this seat's own side locks — see
     * `actionsForSeatResume`). This is correct, not an approximation: a
     * withheld seat's excluded entries are always a clean, contiguous TAIL
     * of that seat's history (`revealableToViewer`'s round/lock check is
     * all-or-nothing per round — never excludes entry N while including
     * entry N+1 from the same seat), so the local count already lands
     * exactly on "how many I'll have once the withheld tail is later
     * delivered" — which is exactly the TRUE seq of the next entry to
     * arrive (see `excludedActionsForSeatResume`'s seq computation, the
     * same running-count formula). An earlier version of this function took
     * an `authoritative` override sourced from the host's TRUE unfiltered
     * count instead — that seeded `lastSeqSeen` for the withheld seat
     * HIGHER than what had actually been delivered, so the later real
     * delivery (once this seat locked in) looked like a DUPLICATE/stale seq
     * and got rejected via `requestStarResync` — confirmed live (the
     * backfilled content was silently dropped, not just delayed). Reverted;
     * `matchCatchUp` no longer carries `seatSeq`.
     */
    private seedSeqTracking(fromHost?: readonly number[]): void {
        // the host's own counters when it sent them (a star guest's catch-up — see the
        // matchCatchUp message's `seqs`); the log's count otherwise (a fresh match: all zero)
        const counts =
            fromHost && fromHost.length === this.seats.length && fromHost.every((n) => Number.isInteger(n) && n >= 0)
                ? [...fromHost]
                : this.seatActionCounts(this.dispatcher.serializable());
        this.seatSendSeq = counts.slice();
        this.lastSeqSeen = counts.slice();
    }

    /**
     * Star host: per seat, the seq of the last action/undo that has been applied here — what a
     * seat caught up from our log has seen once that log is applied. Our own seat and the AIs
     * we run count what we sent; a guest's seat what we accepted from it, less what still waits
     * in `starRemoteQueue` (accepted, not yet applied — relayed later with its own seq).
     */
    private appliedSeqs(): number[] {
        return this.seats.map((_, seat) => {
            const queued = this.starRemoteQueue.filter((q) => q.seat === seat).length;
            return Math.max(0, Math.max(this.lastSeqSeen[seat] ?? 0, this.seatSendSeq[seat] ?? 0) - queued);
        });
    }

    /** the next seq to stamp when originating an action/undo for `seat` —
     *  advances the counter as a side effect, so call exactly once per
     *  message actually sent. */
    private nextSeatSeq(seat: SeatId): number {
        this.seatSendSeq[seat] = (this.seatSendSeq[seat] ?? 0) + 1;
        return this.seatSendSeq[seat];
    }

    /** star host only: a seat's connection just dropped — pause the whole
     *  match (same shape as classic 1v1's beginReconnectGrace) but
     *  recoverable: StarHub itself keeps the seat reserved for
     *  STAR_RECONNECT_GRACE_MS, during which a redial reclaims it (see
     *  starSeatReconnected) instead of immediately falling to the terminal
     *  give-up state onSeatDropped uses once the window elapses. */
    private beginStarSeatSuspend(seat: SeatId): void {
        if (this.matchOver || !this.star || this.star.role !== 'host') return;
        // gate on pendingStarSeats itself, NOT this.suspended — a sync
        // barrier (see verifyStarSyncBarrier) can already have this.suspended
        // true with pendingStarSeats empty; a genuine drop happening then
        // must still broadcast the real "X disconnected" pause (with its
        // deadline/notice), since every other client is currently silently
        // barrier-paused and has no idea a real disconnect just happened.
        // Getting this backwards (keying on this.suspended) would silently
        // skip the broadcast and leave every other client frozen with zero
        // explanation for up to the full reconnect grace window.
        const wasPendingEmpty = this.pendingStarSeats.size === 0;
        // only once per drop, not on every liveness-watchdog re-trigger
        // while it's already pending
        if (!this.pendingStarSeats.has(seat)) {
            const name = this.seats[seat]?.name;
            if (name) {
                this.announceSystem(t('hud:noticeDisconnectedReconnect', { name }), name);
            }
        }
        this.pendingStarSeats.add(seat);
        this.pendingDropNames = this.computePendingDropNames();
        if (wasPendingEmpty) {
            this.suspended = true;
            this.suspendDeadline = performance.now() + STAR_RECONNECT_GRACE_MS;
            this.lastSuspendNoticeSecond = -1;
            this.hud.hidePauseMenu();
            this.placement.deselect();
            this.armedItem = null;
            // broadcast, not just host-local — every OTHER connected seat
            // needs to pause too (see NetMessage's 'starSync' doc comment
            // for the bug this closes: previously only the host paused,
            // other seats kept ticking through the whole outage)
            this.star.hub.broadcast({
                type: 'starSync',
                suspended: true,
                round: this.round,
                phase: this.phase,
                target: this.starSyncTarget(),
                names: this.pendingDropNames,
            });
        }
        // recompute every time, not just on the first drop — a second seat
        // dropping while already suspended for a different one must not
        // leave the notice naming only the FIRST seat forever
        this.refreshStarSuspendNotice();
        // let the room list reflect this seat as disconnected right away,
        // not up to HEARTBEAT_MS late — someone deciding "resume vs.
        // spectate" from the menu is trusting this to be current
        this.refreshRoomAd();
        // a seat dropping mid-collection shrinks connectedSeats(), which can
        // be exactly the seat a sync barrier is still waiting on — recheck
        // so the barrier doesn't stall forever waiting for a hash that will
        // never arrive (see recheckStarSyncBarriers' own doc comment)
        this.recheckStarSyncBarriers();
    }

    /**
     * Star host only: a guest asked for a resync (its seq tracking saw a gap) — still connected,
     * so not a disconnect (no "X disconnected", no countdown): everyone pauses silently, the
     * chat says who is being resynced, and the seat gets the full catch-up. Its 'ready'
     * resumes everyone (resumeIfAllClear), like a sync-barrier resync. A second request while
     * one is under way is the same resync.
     */
    private beginStarSeatResync(seat: SeatId): void {
        if (this.matchOver || !this.star || this.star.role !== 'host') return;
        if (this.pendingSyncSeats.has(seat) || this.pendingStarSeats.has(seat)) return;
        const name = this.seats[seat]?.name;
        if (name) this.announceSystem(t('hud:noticeResyncing', { names: name }), name);
        this.pendingSyncSeats.add(seat);
        if (!this.suspended) {
            this.suspended = true;
            this.hud.hidePauseMenu();
            this.placement.deselect();
            this.armedItem = null;
            this.star.hub.broadcast({
                type: 'starSync',
                suspended: true,
                silent: true,
                round: this.round,
                phase: this.phase,
                target: this.starSyncTarget(),
                names: [],
            });
        }
        this.starSeatReconnected(seat);
    }

    /**
     * Checks an incoming action/undo's per-seat seq against what's
     * expected (see NetMessage's 'action'/'undo' doc comment). Returns
     * true if the caller should proceed normally (queue + drain this
     * message); false means a guest-side gap triggered a resync request
     * instead, and this particular message must be dropped (the resync's
     * full state resend will bring the true picture).
     *
     * A host-side gap is a different, rarer case (see NetMessage's
     * 'starResyncRequest' doc comment on why it isn't auto-recovered): the
     * message is still legitimate content, just unexpectedly numbered, so
     * it's logged and accepted as-is rather than dropped.
     */
    private checkStarSeq(seat: SeatId, seq: number, isHost: boolean): boolean {
        const expected = (this.lastSeqSeen[seat] ?? 0) + 1;
        if (seq === expected) {
            this.lastSeqSeen[seat] = seq;
            return true;
        }
        if (isHost) {
            this.debugLog.log('star.seqGapHostSide', { seat, expected, got: seq });
            this.lastSeqSeen[seat] = seq;
            return true;
        }
        this.requestStarResync(seat, expected, seq);
        return false;
    }

    /**
     * Star guest only: our own seq tracking noticed a gap in what the
     * host relayed — pause locally (same shape as a real disconnect) and
     * ask the host to treat us exactly like a reconnecting seat (see
     * NetMessage's 'starResyncRequest' doc comment): full matchCatchUp
     * resend, resume once we confirm with 'ready'. The `suspended` guard
     * avoids piling up duplicate requests if more gaps are noticed while
     * one resync is already in flight.
     */
    /** star guest: a resync was asked for (see requestStarResync) */
    private resyncRequested = false;

    private requestStarResync(seat: SeatId, expected: number, got: number): void {
        // once per Game: the catch-up replaces this Game. Not keyed on `suspended` — a gap seen
        // during someone else's disconnect pause was dropped without asking, and so was every
        // later message of that seat (still a gap), until something else resynced us
        if (!this.star || this.star.role !== 'guest' || this.resyncRequested) return;
        this.resyncRequested = true;
        this.debugLog.log('star.seqGapDetected', { seat, expected, got });
        this.suspended = true;
        this.hud.hidePauseMenu();
        this.placement.deselect();
        this.armedItem = null;
        this.hud.showNotice(t('hud:noticeWaiting'), t('hud:giveUp'), () => this.voluntaryQuit());
        this.star.session.send({ type: 'starResyncRequest' });
    }

    /** the exact point every seat should sync to right now — phaseRemaining
     *  during build (no per-tick sim to replay), sim.elapsed during battle
     *  (fastForwardBattle can headless-simulate any seat to this exact
     *  point). See NetMessage's 'starSync' doc comment. */
    private starSyncTarget(): number {
        return this.phase === 'battle' ? (this.sim?.elapsed ?? 0) : this.phaseRemaining;
    }

    /** names every currently-pending seat — called on every pendingStarSeats
     *  change while still suspended, so a second seat dropping while
     *  already suspended for a different one doesn't leave the notice
     *  naming only the first. */
    private refreshStarSuspendNotice(): void {
        if (this.pendingStarSeats.size === 0) return;
        this.pendingDropNames = this.computePendingDropNames();
        this.showSuspendNotice();
    }

    /** host only — the names of every seat in `pendingStarSeats` right now,
     *  in wire order for `starSync`'s `names` field. */
    private computePendingDropNames(): string[] {
        return [...this.pendingStarSeats]
            .map((s) => this.seats[s]?.name)
            .filter((n): n is string => !!n);
    }

    /** the "Waiting…" notice, with a live countdown toward
     *  `suspendDeadline` when one is set (a real seat-drop, not a
     *  requestStarResync gap). Re-invoke whenever the displayed second
     *  should change (see the per-frame check in tick()) or the underlying
     *  pending-seat set changes. */
    private showSuspendNotice(): void {
        this.hud.showNotice(this.suspendNoticeText(), t('hud:giveUp'), () => this.voluntaryQuit());
    }

    private suspendNoticeText(): string {
        const who =
            this.pendingDropNames.length > 0
                ? this.pendingDropNames.join(', ')
                : t('hud:noticePlayer');
        if (this.suspendDeadline === null) {
            return t('hud:noticeDisconnectedWaiting', { name: who });
        }
        const remainingS = Math.max(0, Math.ceil((this.suspendDeadline - performance.now()) / 1000));
        const time = `${Math.floor(remainingS / 60)}:${String(remainingS % 60).padStart(2, '0')}`;
        return t('hud:noticeDisconnectedWaitingTime', { name: who, time });
    }

    /** star host only: the transport reclaimed the seat — send it
     *  everything it missed, but don't unsuspend yet: wait for its own
     *  'ready' (see onStarMessage's 'ready' case / starSeatReady) so a big
     *  catch-up has time to finish applying on their end before the match
     *  ticks again for everyone, same reasoning as classic 1v1's
     *  the star guest's own post-rebuild 'ready'. */
    private starSeatReconnected(seat: SeatId): void {
        if (!this.star || this.star.role !== 'host') return;
        const hub = this.star.hub;
        // everything after this snapshot waits in the seat's buffer until its
        // rebuilt Game answers 'ready' — sent in between, it reached the old,
        // discarded Game and was lost (a resync once swallowed two actions)
        hub.holdSeat(seat);
        // this round's actions it may not see yet come after the snapshot (backfill below),
        // numbered as the LAST seqs of their seat — so the catch-up starts that many below
        const backfill = this.excludedActionsForSeatResume(seat);
        const seqs = this.appliedSeqs();
        for (const { entry } of backfill) {
            const from = entry.action.seat;
            if (from !== undefined) seqs[from] = Math.max(0, (seqs[from] ?? 0) - 1);
        }
        const seal = this.sealCatchUp(seat);
        // sealed messages count as seen: only its own side gets them with the snapshot
        if (!seal.seal) for (const [from, store] of this.sealStores) seqs[from] = Math.max(0, (seqs[from] ?? 0) - store.size);
        this.heldForSeat.set(seat, []);
        const next = seqs.slice();
        hub.send(seat, {
            type: 'matchCatchUp',
            version: GAME_VERSION,
            contentHash: currentContentHash(),
            // seed/settings/roster: only load-bearing for a COLD reconnect
            // (see the message's own doc comment) — cheap to always
            // include, an in-session redial just ignores the repeats
            seed: this.seed,
            settings: this.settings,
            roster: this.canonicalRosterSnapshot(),
            actions: this.actionsForSeatResume(seat),
            battleElapsed: this.phase === 'battle' && this.sim ? this.sim.elapsed : null,
            // Only meaningful while WE are in the build phase. A rejoiner
            // replays the log and lands at the start of the next build phase,
            // then adopts this number — so sending our live clock during
            // 'hpDraw' handed them whatever was left of the finished BATTLE.
            // Reloading while the souls were still flying gave a five-second
            // deployment, observed live. Outside build, send the duration the
            // phase they are about to enter actually gets.
            phaseRemaining: this.phase === 'build' ? this.phaseRemaining : this.deploySeconds(),
            speedMultiplier: this.speedSteps[this.speedIndex]!,
            viewer: { kind: 'seat', seat },
            seqs,
            ...seal,
            ...(this.sealRevealed && this.sealedSeats().includes(seat) ? { sealReveal: this.sealRevealed } : {}),
        });
        // backfill whatever the snapshot just excluded (see
        // excludedActionsForSeatResume's own doc comment for why this is
        // required, not optional)
        for (const { entry } of backfill) {
            const from = entry.action.seat!;
            next[from] = (next[from] ?? 0) + 1;
            hub.seedBuildBuffer(seat, {
                type: 'action',
                round: entry.round,
                action: entry.action,
                side: entry.action.team === 'player' ? 'a' : 'b',
                seq: next[from]!,
            });
        }
        this.refreshRoomAd();
    }

    /** star host only: a reconnected seat confirmed it finished catching up
     *  — un-suspend once every pending seat has done the same */
    private starSeatReady(seat: SeatId): void {
        const name = this.seats[seat]?.name;
        if (name) this.announceSystem(t('hud:noticeReconnected', { name }), name);
        this.pendingStarSeats.delete(seat);
        this.resumeIfAllClear();
    }

    /**
     * Star host only: broadcasts + applies the "everyone may resume" edge
     * once BOTH `pendingStarSeats` (real disconnects) and `pendingSyncSeats`
     * (sync-barrier resyncs, see verifyStarSyncBarrier) are empty — shared
     * by `starSeatReady` (a seat reconnected), `resolveSeatGone` (the grace
     * window elapsed instead, resolved via AI takeover or forfeit), and
     * `verifyStarSyncBarrier`'s own resync path, so none of them can
     * silently skip telling every OTHER connected seat to resume too.
     * Found live: after `resolveSeatGone`'s AI-takeover, the host kept
     * going but other connected guests stayed stuck on the "Waiting…"
     * notice forever (countdown frozen at 0:00), since only
     * `starSeatReady` used to broadcast this — `resolveSeatGone` cleared
     * its OWN `suspended` flag but never told anyone else. This is also
     * the single place that runs `afterSyncResolved` (a sync-barrier
     * checkpoint's deferred follow-up, e.g. finishMatch()/
     * announceBattleEnd()), so the real-disconnect path and the
     * sync-barrier path can never race each other to decide "we may
     * proceed" independently.
     */
    private resumeIfAllClear(): void {
        if (this.matchOver) {
            // the match ended synchronously inside this same call chain
            // (resolveSeatGone -> starForfeit -> dispatch -> onForfeit ->
            // finishMatch, all before this trailing call runs) — nothing
            // left to wait for or resume, just make sure the "Waiting…"
            // notice can't outlive the match. Found live: a grace-window
            // forfeit left a frozen "X disconnected — waiting 0:00" notice
            // sitting on top of the main menu after the match ended.
            this.suspended = false;
            this.suspendDeadline = null;
            this.afterSyncResolved = null;
            this.hud.hideNotice();
            return;
        }
        if (this.pendingStarSeats.size !== 0 || this.pendingSyncSeats.size !== 0 || !this.suspended) {
            // still waiting on at least one more seat — drop the resolved
            // one's name out of the notice instead of leaving it listed
            // (the notice only ever reflects pendingStarSeats — a pure
            // sync-barrier resync never shows one, see verifyStarSyncBarrier)
            if (this.suspended) this.refreshStarSuspendNotice();
            return;
        }
        this.suspended = false;
        this.suspendDeadline = null;
        this.hud.hideNotice();
        // broadcast the resume too, same reasoning as the pause broadcast
        // in beginStarSeatSuspend — every other connected seat needs to
        // un-pause in lockstep, not just the host. Reuses starSyncTarget():
        // disconnect time is always free, so this is the same number the
        // pause broadcast already sent.
        if (this.star?.role === 'host') {
            this.star.hub.broadcast({
                type: 'starSync',
                suspended: false,
                round: this.round,
                phase: this.phase,
                target: this.starSyncTarget(),
                names: [],
            });
        }
        const cont = this.afterSyncResolved;
        this.afterSyncResolved = null;
        cont?.();
    }

    /**
     * Star host only: a connected seat explicitly quit (see onStarMessage's
     * 'quit' case, fired only for a guest — the host's own quit takes a
     * separate path in voluntaryQuit). Hands the seat to AI if its side
     * still has another human playing; otherwise that whole side forfeits,
     * since a side with zero humans left has nobody to keep playing for.
     */
    private handleSeatQuit(seat: SeatId): void {
        if (!this.star || this.star.role !== 'host' || this.matchOver) return;
        this.quitSeats.add(seat);
        this.resolveSeatGone(seat);
    }

    /**
     * Star host only: `seat` is never coming back — either because it
     * explicitly quit (handleSeatQuit) or its reconnect grace window
     * elapsed with nobody reclaiming it (onSeatDropped, once
     * STAR_RECONNECT_GRACE_MS has passed). Same resolution either way: AI
     * takes over if a teammate is still human, otherwise that whole side
     * forfeits — never just leave the match frozen for the other 3
     * players because one of them never came back.
     */
    private resolveSeatGone(seat: SeatId): void {
        if (!this.star || this.star.role !== 'host' || this.matchOver) return;
        this.pendingStarSeats.delete(seat); // in case this seat was mid-reconnect-grace
        // in case this seat was mid-sync-barrier-resync (verifyStarSyncBarrier's
        // pendingSyncSeats.add) — the only other place that clears this set is
        // onStarMessage's 'ready' handler, keyed on a live connection from this
        // seat that will never arrive now. Without this, recheckStarSyncBarriers()
        // below just keeps re-hitting resumeIfAllClear()'s early-return on a
        // pendingSyncSeats entry nothing can ever remove, freezing the whole
        // match for every other connected seat.
        this.pendingSyncSeats.delete(seat);
        const def = this.seats[seat];
        if (!def) return;
        const remainingHumans = seatIdsOf(this.seats, def.team).filter(
            (s) => s !== seat && this.seats[s]?.controller === 'human',
        );
        // NOTE for future refactors: takeOverSeatWithAi can synchronously
        // cascade into a full round transition (markStarBattleReady →
        // startBuildPhase) before this.suspended is cleared a few lines
        // below — currently safe only because nothing reads `suspended`
        // mid-chain (dispatchPlayer, the sole consumer, fires from user
        // input events, which can't interleave with already-running
        // synchronous code) and rendering doesn't happen until the next
        // animation frame, by which point `suspended` is already correctly
        // false. Don't assume that still holds if either function gains a
        // new `suspended` check.
        if (remainingHumans.length > 0) {
            this.takeOverSeatWithAi(seat);
        } else {
            this.starForfeit(def.team);
        }
        // backendRosterSnapshot only lists controller==='human' seats — this
        // seat just left that set (AI takeover) or the whole match ended
        // (forfeit), either of which the room-list "Resume" button depends
        // on knowing promptly: without this, a departed player can still see
        // a stale Resume entry for up to the next periodic heartbeat, which
        // then fails once they actually try to reclaim an AI-driven seat.
        this.refreshRoomAd();
        // this seat was possibly the one thing this.suspended was waiting
        // on — re-check same as starSeatReady does, AND broadcast the
        // resume to every other connected seat (see resumeIfAllClear's own
        // doc comment on the bug this closes)
        this.resumeIfAllClear();
        // same stall-avoidance recheck as beginStarSeatSuspend — this seat
        // leaving connectedSeats() (quit) or losing its grace window can
        // also be exactly what a sync barrier was still waiting on
        this.recheckStarSyncBarriers();
    }

    /**
     * Star host only: converts a quit seat to AI control for the rest of
     * the match — reuses the same AiOpponent already used for seats that
     * started AI-controlled (extraAis), just constructed mid-match instead
     * of at construction time (see aiCtxFor's doc comment).
     */
    private takeOverSeatWithAi(seat: SeatId): void {
        const def = this.seats[seat];
        if (!def || def.controller === 'ai') return;
        this.seats[seat] = { ...def, controller: 'ai' };
        // StarHub's OWN roster (not just this Game's local `this.seats`) has
        // to reflect the takeover too — nextOpenSeat() reads StarHub.roster,
        // not Game.seats, to decide whether a seat is available to hand to
        // a brand-new joiner. Without this, the lobby's join-acceptor
        // (wired once, before the match started, and never torn down —
        // see StarHub.listen()) would keep believing this seat is still
        // an unfilled human slot forever, and once this seat's own dropped
        // connection eventually ages out of bySeat (its reconnect grace
        // window elapsing), nextOpenSeat() would hand the seat to literally
        // any stranger who happens to send starJoin — who'd then receive
        // the full matchCatchUp (this match's entire seed/settings/
        // action log) as if they were the original player.
        if (this.star?.role === 'host') {
            this.star.hub.setRosterEntry(seat, {
                side: this.star.hub.sideOf(seat),
                controller: 'ai',
                name: def.name,
                // whose seat it was — on Steam, how the player gets it back
                steamId: this.star.hub.currentRoster()[seat]?.steamId,
                // The bot keeps playing the DEPARTED player's talents (see
                // `this.seats` above — the army on the board was built for
                // them). Carried here too so the hub roster never disagrees
                // with Game.seats: nothing rebuilds sim state from it today
                // (starRoster only feeds renderRosterTable), but a seat that
                // arrived anywhere with no loadout would be re-derived as a
                // random AI one by the constructor, silently replacing this
                // player's build mid-match.
                loadout: def.loadout,
            });
            // lets the ORIGINAL player find their way back later via the
            // room list's existing Resume UI + a name-matched rejoin — see
            // reclaimSeatFromAi/StarHub.markReclaimable's own doc comments.
            this.star.hub.markReclaimable(seat);
        }
        // the bot's actions go out under this seat's seqs from here on: continue where the
        // player's stopped (everyone has seen those), not from our own never-used send count —
        // starting over at 1 read as a gap to every guest, and each resync reseeded the same gap
        this.seatSendSeq[seat] = Math.max(this.seatSendSeq[seat] ?? 0, this.lastSeqSeen[seat] ?? 0);
        const rng = mulberry32(seedFrom(this.seed, `ai-quit-${seat}-${this.round}`));
        const ai = new AiOpponent(def.team, seat, this.aiCtxFor(rng, seat));
        this.extraAis.push({ ai, rng, team: def.team, seat });
        this.announceSystem(t('hud:noticeAiTakenOver', { name: def.name }), def.name);
        this.broadcastRoster();
        this.refreshCommanders();
        // this round's build may already be in progress with nobody left
        // to finish it for this seat — let the AI lock it in right away
        // instead of leaving the round stuck waiting on an endDeployment
        // that will never come
        if (this.round === 0 && !this.starterPicked[seat]) {
            // round 0's specialist pick is its own gate (starterPicked),
            // separate from the normal build-phase lock-in below — a seat
            // that quit before ever picking a card would otherwise leave
            // maybeStartMatch's `starterPicked.every(Boolean)` check false
            // forever, freezing every player at the specialist screen (same
            // follow-up triggerExtraStarters' own caller runs after a human
            // pick — see afterStarterPick).
            ai.chooseStarter(this.starterOfferFor(def.team, rng, seat));
            this.afterStarterPick();
        } else if (this.phase === 'build' && !this.seatReady[seat]) {
            if (!this.closeSealedSeat(seat)) ai.onBuildPhase(this.round);
        } else if (this.phase === 'battle' && !this.starBattleReadySeats.has(seat)) {
            // same reasoning, one phase later: markStarBattleReady's
            // allReady check treats AI seats as vacuously ready, but that
            // check only actually RUNS when a battleEnd message arrives —
            // if this seat was the one everyone else was waiting on and it
            // just went AI, nothing else is left to trigger the recheck.
            // Force it now instead of leaving the round frozen for the
            // remaining humans.
            this.markStarBattleReady(seat);
        }
    }

    /**
     * Star host only: undoes takeOverSeatWithAi — the seat's ORIGINAL
     * human player just reclaimed it (StarHub matched their rejoin by name
     * against `markReclaimable`, then wired their connection and flipped
     * its roster entry back to human before calling this). Stops the
     * AiOpponent acting for this seat and flips Game's own local seat
     * record back to human; the per-seat economy/army/tech state needs no
     * changes at all — it was never AI-vs-human-specific to begin with, so
     * the reclaiming player simply takes the wheel from wherever the AI
     * left off. No phase restriction: the full catch-up snapshot
     * (starSeatReconnected, reused verbatim below) already carries whatever
     * a reconnecting client needs regardless of build or battle phase.
     */
    private reclaimSeatFromAi(seat: SeatId): void {
        const def = this.seats[seat];
        if (!def || def.controller !== 'ai') return;
        this.seats[seat] = { ...def, controller: 'human' };
        const idx = this.extraAis.findIndex((e) => e.seat === seat);
        if (idx >= 0) this.extraAis.splice(idx, 1);
        // this seat is live again — clear the voluntary-quit marker so a
        // genuine future drop is treated as a real disconnect (grace
        // window + notice), not silently ignored as an already-handled quit
        this.quitSeats.delete(seat);
        // Send the reconnecting seat its resume snapshot FIRST, before any
        // broadcast reaches its (already-wired) connection — confirmed live
        // this order matters: the reclaiming client's join-handshake handler
        // only recognizes a small set of message types before it's fully
        // constructed a Game object, and misreads anything else (e.g. the
        // chat announcement below, sent to every connected seat including
        // this one) as a fatal protocol error, closing the connection
        // instants after accepting it.
        this.starSeatReconnected(seat);
        this.announceSystem(t('hud:noticeTakenBackSeat', { name: def.name }), def.name);
        this.broadcastRoster();
        this.refreshCommanders();
        this.refreshRoomAd();
    }

    /**
     * Star host only: `team`'s side has no humans left — declare its
     * forfeit. Dispatched+logged locally (through the normal action log,
     * so a later resume/catch-up correctly replays it — see
     * ActionContext.onForfeit), but delivered live via a direct, unfiltered
     * broadcast rather than the ordinary fog/round-gated action relay: a
     * match-ending signal must never sit fog-buffered behind the
     * forfeiting side's own lock-in state (relayBuild's ally/enemy vision
     * gate), or queued behind a recipient's currently-displayed round/phase
     * (drainStarRemoteQueue's gate) — both would delay "the match is over"
     * for however long those happen to hold, which is never acceptable for
     * this specific message.
     */
    private starForfeit(team: Team): void {
        if (!this.star || this.star.role !== 'host' || this.matchOver) return;
        this.dispatcher.dispatch({ kind: 'forfeitSide', team });
        this.star.hub.broadcast({ type: 'starForfeit', team });
        this.spectatorHub?.broadcast({ type: 'starForfeit', team });
    }

    /** Wires a spectator's read-only connection to the host. Applies
     *  incoming build actions via its own queue (`spectateQueue`/
     *  `drainSpectateQueue`) — shaped just like `drainStarRemoteQueue` but
     *  kept as a separate copy for its own debug logging. Round-advance
     *  (battle→build) falls out for free from the same organic
     *  `announceBattleEnd` cascade already used by replay-watch —
     *  no need to relay/handle `starBattleStart`/`starNextRound`.
     *  Build→battle just needs both `endDeployment` actions to have
     *  arrived (`maybeStartBattleAfterDeploy`) — every build action, real
     *  players' and this spectator's own copy alike, now sends/arrives
     *  immediately, so there's nothing else left to wait for. */
    /**
     * Replays chat from before this match existed (the lobby — see main.ts's
     * lobby chat) into the match's own chat panel, so a conversation that
     * started while waiting does not vanish the moment everyone is in.
     * Purely presentational: chat is never an action, so nothing here touches
     * game state, the log or determinism.
     */
    seedChatHistory(entries: { name: string; item: ChatItem; role: 'player' | 'system' }[]): void {
        for (const e of entries) {
            if (e.role === 'system') {
                if (e.item.kind === 'text') this.hud.addSystemMessage(e.item.text);
            } else {
                const mine = e.name === (this.watcherName ?? this.playerNames.local);
                this.hud.addChat(e.name, e.item, mine ? 'local' : 'remote');
            }
        }
    }

    private wireSpectateSession(session: SpectatorLink): void {
        this.spectateSession = session;
        session.attach((msg) => this.onSpectateMessage(msg));
        session.onClose = () => {
            if (this.matchOver) return;
            this.matchOver = true;
            this.enterMatchEndCinema();
            this.hud.showDisconnect();
        };
    }

    private onSpectateMessage(msg: NetMessage): void {
        if (this.disposed || this.matchOver) return;
        if (msg.type === 'starter') {
            this.debugLog.log('spectate.recvStarter', {
                side: msg.side,
                myRound: this.round,
                awaitingCards: this.awaitingCards,
            });
            // round 0 specialist pick: the two real players never need a
            // side tag (each just dispatches its OWN pick locally, then
            // hardcodes 'enemy' for whatever it receives — see
            // the star handler's 'starter' handling below) — a spectator
            // watching both sides needs msg.side to know which one this is.
            // Explicit canonical `seat`:
            // actorSeat's team-based fallback resolves the same seat for an
            // immediate dispatch, but that fallback is never persisted onto
            // the logged action — a future re-export of this spectator's
            // own log would silently mislabel this entry without it.
            const team: Team = msg.side === 'b' ? 'enemy' : 'player';
            const seat: SeatId = msg.side === 'a' ? 0 : 1;
            this.dispatcher.dispatch({ kind: 'chooseCard', team, cardId: msg.cardId, seat });
            this.refreshShopHud();
            this.syncSpecialities();
            this.maybeStartMatch();
        } else if (msg.type === 'action') {
            this.debugLog.log('spectate.recvAction', {
                round: msg.round,
                kind: msg.action.kind,
                side: msg.side,
                myRound: this.round,
                myPhase: this.phase,
            });
            // classic 1v1 ONLY: action.seat is perspective-relative ("0 =
            // mine" on EVERY client — see mirrorBuildToSpectators' doc
            // comment), so it can't tell the two real players apart on its
            // own; msg.side (wire-level 'a'/'b') is what actually does. Star
            // (2v2+) seats are already real/canonical (StarHub assigns
            // them), and `side` there is which SIDE (of up to 4 seats), not
            // which seat — using it here would collapse every seat on a
            // side onto just seat 0 or 1, so this stays classic-1v1-only.
            const seat: SeatId =
                this.seats.length === 2 && msg.side
                    ? msg.side === 'a'
                        ? 0
                        : 1
                    : (msg.action.seat ?? primarySeatOf(this.seats, msg.action.team));
            this.spectateQueue.push({ round: msg.round, seat, action: { ...msg.action, seat } });
            this.drainSpectateQueue();
        } else if (msg.type === 'undo') {
            const seat: SeatId =
                this.seats.length === 2 && msg.side ? (msg.side === 'a' ? 0 : 1) : (msg.seat ?? 0);
            this.spectateQueue.push({ round: msg.round, seat, undo: true });
            this.drainSpectateQueue();
        } else if (msg.type === 'roster') {
            this.receivedRoster = msg.entries;
            this.pushSpectatorBadge();
        } else if (msg.type === 'chat') {
            const now = performance.now();
            if (now - this.lastChatReceived < CHAT_COOLDOWN_MS * 0.5) return;
            this.lastChatReceived = now;
            const item: ChatItem =
                msg.item.kind === 'text'
                    ? { kind: 'text', text: String(msg.item.text).slice(0, CHAT_TEXT_LIMIT) }
                    : msg.item;
            if (msg.from.role === 'system') this.hud.addSystemMessage(item.kind === 'text' ? item.text : '');
            else this.hud.addChat(msg.from.name, item, 'remote');
        } else if (msg.type === 'speed') {
            // follow whichever real player's speed message arrives most
            // recently (last write wins) — otherwise a spectator stuck at 1x
            // while both players fast-forward drifts further behind every
            // round. Search `this.speedSteps` (REPLAY_SPEED_STEPS while
            // watching), NOT the
            // real players' own Game.SPEED_STEPS — same multiplier values,
            // different index positions in the two arrays.
            const index = this.speedSteps.indexOf(msg.multiplier);
            if (index >= 0) {
                this.speedIndex = index;
                this.hud.setSpeed(msg.multiplier);
            }
        } else if (msg.type === 'visionUpdate') {
            // this spectator's own vision grants changed — feed it straight
            // to the fog system so already-fogged units (both teams,
            // symmetric while watching — see PlacementController.isFogged)
            // stop being hidden the instant a grant lands, not just once
            // the round's normal both-locked reveal happens
            // side->seat expansion via sideIdsOf, not a hardcoded 'a'->0/
            // 'b'->1 pair — SpectatorVision.seats is side-granular, but a
            // 2v2+ side can have more than one seat (side 'a' = seats
            // {0,1}, side 'b' = seats {2,3} in a standard 2v2 roster). The
            // old hardcoded mapping only ever unfogged the FIRST seat of a
            // granted side, leaving its second seat still fogged despite
            // being granted, and (for a grant to 'b') incorrectly unfogged
            // seat 1 even though that seat is actually still on side 'a'.
            this.placement.spectatorLiveSeats =
                msg.vision.mode === 'live'
                    ? new Set(msg.vision.seats.flatMap((s) => sideIdsOf(this.seats, s === 'a' ? 0 : 1)))
                    : new Set();
        } else if (msg.type === 'quit') {
            // host quit without a side-forfeit (legacy): still show a result
            if (this.matchOver) return;
            this.presentMatchEnd('draw');
        } else if (msg.type === 'starForfeit') {
            // Host-local team labels ('player' = side a). Spectators join as
            // side 'a', so this matches the host's perspective.
            if (msg.team === 'player') this.playerHp = 0;
            else this.enemyHp = 0;
            this.finishAfterForfeit(msg.team);
        }
    }

    // --- reconnect / resync ------------------------------------------------

    /** pause everything (connection lost / desync) behind a blocking notice */
    suspend(message: string): void {
        if (this.disposed) return;
        this.suspended = true;
        this.hud.hidePauseMenu();
        this.placement.deselect();
        this.armedItem = null;
        this.hud.showNotice(message, t('hud:giveUpBackToMenu'), () => this.voluntaryQuit());
    }

    /**
     * The player explicitly clicked "Quit to menu" mid-match (pause menu) —
     * distinct from quitToMenu() itself, which is ALSO the generic post-
     * failure "give up" cleanup (dead connection, nothing left to tell).
     * Here the connection is still alive, so tell whoever's on the other
     * end this was deliberate before tearing it down: classic 1v1's peer
     * resolves an immediate forfeit win instead of running the reconnect-
     * grace flow for someone who is never coming back; a star guest tells
     * the host (which decides AI-takeover vs. forfeit — see
     * handleSeatQuit); a star host tells every guest and spectator the
     * whole match is ending (no host migration — nothing can continue
     * without it).
     */
    /**
     * The page is going away — a tab close, a discard, or a RELOAD.
     *
     * Deliberately not voluntaryQuit(): `pagehide` cannot tell a reload from a
     * close, and a reload is precisely the case the resume marker exists for.
     * Reporting it as a quit made the host hand the seat to AI — or, in 1v1
     * where that seat is the side's only human, forfeit it outright, so
     * pressing reload lost the match instantly.
     *
     * A guest therefore just drops its link. The host still sees it at once
     * (a closed connection suspends the seat immediately, rather than waiting
     * out the ~10s liveness watchdog, which was the point of saying goodbye at
     * all) and holds the seat for the grace window, which is long enough to
     * reload into and reclaim.
     *
     * A host instead forfeits its side: a host cannot be resumed after the page
     * goes away, so leaving the others hoping for a reconnect that can never
     * arrive would be worse than ending it cleanly.
     */
    leaveForPageHide(): void {
        if (this.disposed) return;
        if (this.matchOver) {
            this.sendFarewell();
            return;
        }
        if (this.star?.role === 'guest') {
            this.star.session.close();
            return;
        }
        if (this.star?.role === 'host') {
            this.starForfeit(this.seats[this.humanSeat]!.team);
            return;
        }
    }

    voluntaryQuit(): void {
        // a tried round is no match either: leaving goes back to the replay
        if (this.practiceRound !== null && !this.disposed) {
            this.onPracticeDone?.();
            return;
        }
        // the editor and its test battles are not matches anyone loses
        if (this.editorMode && !this.disposed) {
            this.quitToMenu();
            return;
        }
        if (!this.matchOver && !this.disposed) {
            // every branch below ends in a defeat the player asked for
            this.endedByOwnChoice = true;
            if (this.star?.role === 'host') {
                this.starForfeit(this.seats[this.humanSeat]!.team);
                if (!this.matchOver) this.presentMatchEnd('defeat');
                return;
            }
            if (this.star?.role === 'guest') {
                this.star.session.send({ type: 'quit' });
            }
            this.presentMatchEnd('defeat');
            return;
        }
        this.spectateRegistration?.stop();
        this.quitToMenu();
    }

    /** leave the match — fly out to the menu, then main tears down the session */
    quitToMenu(): void {
        this.sendFarewell();
        this.onStateCheckpoint = null;
        // a live "Waiting…" countdown must not survive the player choosing
        // to leave — otherwise tick()'s per-second re-render (see
        // showSuspendNotice's own doc comment) pops the notice right back
        // up on top of the menu-outro animation that's about to play,
        // making the first "Give up" click look like it did nothing (a
        // second click then short-circuits past the now-already-active
        // outro straight to onReturnToMenu, which is what actually worked)
        this.suspended = false;
        this.suspendDeadline = null;
        this.hud.hideNotice();
        if (!this.disposed && !this.outroActive) {
            this.playMenuOutro(() => this.onReturnToMenu?.());
            return;
        }
        this.onReturnToMenu?.();
    }

    /** seats that said goodbye after their match ended (host only, see 'farewell') */
    private readonly departedSeats = new Set<SeatId>();
    /** the host said goodbye after its match ended (guest only) */
    private hostDeparted = false;
    private farewellSent = false;
    /** names already announced as gone (a farewell and its link closing name it once) */
    private readonly departedNames = new Set<string>();

    /** leaving a match that is over for us: tell the others it's by choice (see 'farewell') */
    private sendFarewell(): void {
        if (this.farewellSent || !this.star || !this.matchOver || this.watching) return;
        this.farewellSent = true;
        if (this.star.role === 'guest') {
            this.star.session.send({ type: 'farewell' });
        } else {
            const msg: NetMessage = { type: 'farewell', name: this.seats[this.humanSeat]?.name, host: true };
            this.star.hub.broadcast(msg);
            this.mirrorToSpectators(msg);
        }
    }

    private onFarewell(msg: { type: 'farewell'; name?: string; host?: boolean }, fromSeat?: SeatId): void {
        const star = this.star!;
        if (star.role === 'host') {
            if (fromSeat === undefined) return;
            this.departedSeats.add(fromSeat);
            const name = this.seats[fromSeat]?.name;
            if (!name) return;
            this.noteDeparted(name);
            // the other guests (and spectators) learn it too — under the connection's name
            const relayed: NetMessage = { type: 'farewell', name };
            star.hub.broadcast(relayed, fromSeat);
            this.mirrorToSpectators(relayed);
            return;
        }
        if (msg.host) this.hostDeparted = true;
        const name = msg.name ?? (msg.host ? this.seats[0]?.name : undefined);
        if (name) this.noteDeparted(name);
    }

    /** "X left the battlefield" — in the chat and as a hint (the HUD is hidden at match end) */
    private noteDeparted(name: string): void {
        if (this.departedNames.has(name)) return;
        this.departedNames.add(name);
        const text = t('hud:playerLeftBattlefield', { name, defaultValue: '{{name}} left the battlefield' });
        this.hud.addSystemMessage(text);
        this.hud.flashCinemaHint(text, 3500);
        this.hud.setRematchState('gone');
    }

    /** everything a rejoining peer needs to rebuild the match (our perspective) */
    exportResume(): {
        seed: number;
        settings: GameSettings;
        actions: LoggedAction[];
        battleElapsed: number | null;
        phaseRemaining: number;
        speedMultiplier: number;
        /** The Year: round winners so far (the intro card shows them; the replay decides them again) */
        yearRounds: YearRoundWinner[];
    } {
        return {
            seed: this.seed,
            settings: this.settings,
            actions: this.actionsForPeerResume(),
            battleElapsed: this.phase === 'battle' && this.sim ? this.sim.elapsed : null,
            // only the build clock is restored (after the rebuild lands in a
            // build phase) — during the battle or the soul drain this was the
            // BATTLE's leftover, so a reload there gave a few-second deploy;
            // send the time the build phase they land in actually gets
            phaseRemaining: this.phase === 'build' ? this.phaseRemaining : this.deploySeconds(),
            speedMultiplier: this.speedSteps[this.speedIndex]!,
            yearRounds: [...this.yearRounds],
        };
    }

    /** catch-up payload for a spectator under a given vision policy */
    private exportResumeForSpectator(vision: SpectatorVision): {
        seed: number;
        settings: GameSettings;
        roster: CanonicalSeatDef[];
        actions: LoggedAction[];
        battleElapsed: number | null;
        phaseRemaining: number;
        speedMultiplier: number;
    } {
        return {
            seed: this.seed,
            settings: this.settings,
            roster: this.canonicalRosterSnapshot(),
            actions: this.actionsForSpectatorResume(vision),
            battleElapsed: this.phase === 'battle' && this.sim ? this.sim.elapsed : null,
            phaseRemaining: this.phaseRemaining,
            speedMultiplier: this.speedSteps[this.speedIndex]!,
        };
    }

    /**
     * Phase C (TEAM_MODES_PLAN.md §3c): the one mode-agnostic canonical
     * roster snapshot, replacing both `starResumeState`'s star-only
     * `this.star.hub.currentRoster()` and `spectateAccepted`'s
     * `buildRoster()` (which mixed in spectator entries this payload never
     * needed — the ongoing `'roster'` broadcast already covers that). Built
     * straight from `this.seats`, which every mode already keeps live-
     * accurate for exactly this data (name/controller/avatar — see
     * takeOverSeatWithAi/reclaimSeatFromAi, both of which update
     * `this.seats` and the hub's own roster together) — so this needs no
     * `this.star`/hub reach-in and works identically for a classic 1v1 host
     * or a star host of any seat count.
     */
    private canonicalRosterSnapshot(): CanonicalSeatDef[] {
        return this.seats.map((s, seat) => ({
            side: s.side === 0 ? 'a' : 'b',
            controller: s.controller,
            // our OWN seat's name always comes from the live playerNames.local,
            // not the possibly-stale `s.name` baked in at construction — same
            // idiom buildRoster()/opponentDisplayName() already use everywhere
            // else a seat's display name is read (a mid-match name edit
            // updates playerNames.local but nothing resyncs `this.seats`)
            name: seat === this.humanSeat ? this.playerNames.local : s.name,
            avatar: s.avatar,
            // combat-affecting, so it has to reach a reconnecting seat and a
            // spectator too — both catch up through this same snapshot
            loadout: s.loadout,
        }));
    }

    /**
     * Peer resume: the peer already sees our build actions live, immediately
     * (trust-world tradeoff — see sendPlayerBuildMessage), so there's
     * nothing left to withhold here either; a reconnecting peer just gets
     * everything it would already have seen had it stayed connected.
     */
    private actionsForPeerResume(): LoggedAction[] {
        return this.dispatcher.serializable();
    }

    /**
     * Phase C (TEAM_MODES_PLAN.md §3c): the one `isRevealable` reveal check
     * shared by every catch-up path below — a reconnecting/resyncing seat
     * (`actionsForSeatResume`) and a freshly-joined spectator
     * (`actionsForSpectatorResume`/`excludedActionsForSpectatorResume`)
     * used to each hand-roll their own filter (a seat-count-agnostic
     * `hub.sideOf`/`starSideLocked` version for seats, a hand-rolled
     * `livePlayer`/`liveEnemy`/"both locked" version for spectators) that
     * happened to compute the same thing two different ways. `e.action.team`
     * is reliable as the from-side tag in OUR OWN log regardless of mode
     * (host's own entries are always 'player', the guest's/other side's
     * always 'enemy' — see hydrate's `swapTeams:false` doc comment, and the
     * matching note at this function's `startSpectatorHub` call site), and
     * `deployReady.player`/`.enemy` is exactly the side-locked aggregate
     * `starSideLocked` also derives from (`seatReady`'s own doc comment:
     * "aggregated into deployReady per side") — so this single mode-
     * agnostic predicate is correct for a star OR classic 1v1 host, with no
     * `this.star`/`hub` reach-in needed at all. Verified equivalent to the
     * three prior implementations branch-by-branch before landing this,
     * including the seat viewer's "reveal enemy once MY side locked"
     * asymmetry `isRevealable` itself documents.
     */
    private revealableToViewer(policy: VisionPolicy): (e: LoggedAction) => boolean {
        return (e) => {
            if (e.round !== this.round || !this.fogOfWar) return true;
            const fromSide: 'a' | 'b' = e.action.team === 'player' ? 'a' : 'b';
            return isRevealable(policy, fromSide, (side) =>
                side === 'a' ? this.deployReady.player : this.deployReady.enemy,
            );
        };
    }

    /**
     * Star host only: the resume payload for a reconnecting seat — round 0
     * and any already-completed round are always included unconditionally
     * (see {@link revealableToViewer}), same shape as `actionsForPeerResume`.
     */
    private actionsForSeatResume(seat: SeatId): LoggedAction[] {
        if (!this.star || this.star.role !== 'host') return [];
        const all = this.dispatcher.serializable();
        if (this.phase !== 'build') return all;
        return all.filter(this.revealableToViewer(seatVisionPolicy(this.star.hub.sideOf(seat))));
    }

    /**
     * The exact complement of {@link actionsForSeatResume} — this-round
     * enemy actions excluded from that snapshot because they aren't
     * revealable to `seat` YET (its own side hasn't locked in). Without
     * backfilling these, they're lost forever the instant they DO become
     * revealable: found live (2v2 host+guest on opposing sides) — a guest
     * who disconnected before locking in, during which the host bought more
     * units, reconnected, finished deployment without ever seeing those
     * units, and desynced at battle start. Unlike a spectator, whose
     * `SpectatorHub.relayBuild` buffer never existed until admission,
     * `StarHub`'s per-seat buffer DID exist before the drop — but
     * `StarHub.dropSeat` deliberately clears it on disconnect (nothing
     * live to relay while the connection is down, and stale entries would
     * risk double-delivery once relay resumes), so it's just as empty by
     * reconnect time. Backfilled into that buffer via `StarHub.seedBuildBuffer`
     * (seat-keyed mirror of `SpectatorHub.seedBuildBuffer`), it flushes
     * naturally at the next reveal — this round's own-side lock-in
     * (`relayBuild`'s inline flush) or battle start (`flushAllBuffers`),
     * exactly like a spectator's seeded backlog.
     *
     * Same-side (ally, 2v2+) actions were never affected by this bug:
     * `isRevealable` always reveals a viewer's OWN side unconditionally, so
     * they were never excluded from the initial snapshot in the first
     * place — matching the live report that a same-side host/guest pair
     * saw no problem.
     *
     * Each entry's `seq` is its TRUE position in the seat's full,
     * unfiltered per-seat action count (`seatActionCounts`, same formula
     * `nextSeatSeq` uses to stamp it originally) — matches exactly what the
     * reconnecting seat's own `lastSeqSeen` will expect next, since
     * `seedSeqTracking`'s local count already lands on that same number
     * (see that function's own doc comment for why counting locally is
     * correct here, not an approximation).
     */
    private excludedActionsForSeatResume(seat: SeatId): { entry: LoggedAction; seq: number }[] {
        if (!this.star || this.star.role !== 'host' || this.phase !== 'build') return [];
        const revealable = this.revealableToViewer(seatVisionPolicy(this.star.hub.sideOf(seat)));
        const counts = new Array<number>(this.seats.length).fill(0);
        const excluded: { entry: LoggedAction; seq: number }[] = [];
        for (const entry of this.dispatcher.serializable()) {
            const fromSeat = entry.action.seat;
            if (fromSeat === undefined) continue;
            counts[fromSeat] = (counts[fromSeat] ?? 0) + 1;
            if (!revealable(entry)) excluded.push({ entry, seq: counts[fromSeat] });
        }
        return excluded;
    }

    /**
     * Spectator mid-join: battle vision omits the unfinished build round's
     * actions until both seats locked; live vision includes granted seats.
     */
    private actionsForSpectatorResume(vision: SpectatorVision): LoggedAction[] {
        const all = this.dispatcher.serializable();
        if (this.phase !== 'build') return all;
        return all.filter(this.revealableToViewer(spectatorVisionPolicy(vision)));
    }

    /**
     * The exact complement of {@link actionsForSpectatorResume} — whatever
     * that function excludes from the initial catch-up snapshot because it
     * isn't revealable to this vision policy YET. Without backfilling these,
     * they're lost forever the moment they DO become revealable: unlike a
     * real player (whose peer already has its own copy either way), a
     * spectator's per-connection relay buffer (`SpectatorHub.relayBuild`)
     * only starts accumulating messages relayed from the moment of
     * admission onward — anything that happened strictly before this
     * spectator connected was never buffered for them at all. Seeded into
     * that same buffer at admission time (see `seedBuildBuffer`), these
     * flush naturally the next time `flushBuildBuffers` runs — this
     * round's both-locked reveal, or round 0's specialists resolving.
     */
    private excludedActionsForSpectatorResume(vision: SpectatorVision): LoggedAction[] {
        const all = this.dispatcher.serializable();
        if (this.phase !== 'build') return [];
        const revealable = this.revealableToViewer(spectatorVisionPolicy(vision));
        return all.filter((e) => !revealable(e));
    }

    /**
     * `hydrate()`'s catch-up loop — always replays the FULL log from index 0
     * onto a brand-new `Game` object (safe: `dispatch()` has no idempotency
     * guard, so this must never run on an already-populated dispatcher).
     * Round/phase advance purely as a side effect of
     * `dispatch()`/`fastForwardBattle()` — same mechanics the live 60fps
     * tick uses. Previously also shared with an in-place, non-zero-index
     * "patch the already-live object" resync path (`applyStarResumeState`)
     * — replaced (Phase 7) by tearing down and reconstructing a fresh
     * `Game` through this same `hydrate()` path instead, so that need is
     * gone; kept as a plain full replay rather than a generalized
     * "resume from anywhere" helper, since nothing else needs the latter.
     */
    /**
     * Re-apply a logged action while rebuilding a match (resume / reconnect): it is logged again
     * with ITS OWN recorded time, not the clock's — the rebuild runs with the deployment clock at 0,
     * and every earlier round of a resumed match came out at t 0 in its replay (deployments that
     * ended the instant they began).
     */
    private redispatch(entry: LoggedAction): void {
        this.loggedTOverride = entry.t;
        try {
            this.dispatcher.dispatch(entry.action);
        } finally {
            this.loggedTOverride = null;
        }
    }
    /** see redispatch: the action log's t while an old entry is re-applied */
    private loggedTOverride: number | null = null;

    private replayLogFrom(log: LoggedAction[], liveBattleElapsed: number | null): void {
        let i = 0;
        while (i < log.length && !this.matchOver) {
            const entry = log[i]!;
            if (entry.round === 0) {
                this.redispatch(entry);
                i++;
                this.maybeStartMatch();
                continue;
            }
            if (this.awaitingCards || entry.round !== this.round || this.phase !== 'build') break;
            const dispatchedRound = entry.round;
            this.redispatch(entry);
            i++;
            // Star mode's live endDeployment dispatch deliberately does NOT
            // trigger the battle-phase transition itself (see onEndDeployment's
            // ctx callback doc comment — that's maybeStartStarBattle's job,
            // called from the live relay path after broadcasting, to avoid
            // racing starBattleStart ahead of the triggering action). Replay
            // never goes through that relay path at all, so without this call
            // a star-mode hydrate/resume that crosses a battle boundary just
            // silently gets stuck in 'build' at the round the log ran out —
            // confirmed live: a star (1v1-via-star) cold reconnect hydrated to
            // round 1/build despite the host already being in round 2's
            // deployment. Safe unconditionally (including for classic 1v1,
            // where the phase may already have flipped via the dispatch
            // callback): maybeStartBattleAfterDeploy no-ops unless phase is
            // still 'build' AND both sides are actually locked in.
            this.maybeStartBattleAfterDeploy();
            if ((this.phase as Phase) === 'battle') {
                // Older replays (recorded before classic 1v1 sent build
                // actions immediately) can still have a peer's late-
                // buffered buy/move sitting in the log AFTER that same
                // round's own endDeployment pair — the old buffer only
                // flushed once the recipient locked in, after the gate
                // signal itself had already gone out. Hydrate/replay has no
                // live wire signal to wait for (the whole log already
                // exists, frozen) — without this drain,
                // the entry that just flipped the phase would strand every
                // trailing SAME-round entry forever: they're still tagged
                // with the round that just ended, so the loop's own
                // `entry.round !== this.round` guard would refuse them (and
                // everything after) on the very next iteration. Confirmed
                // live: a spectator's hydrate applied only 6 of 12 available
                // log entries this way, running round 2's battle without
                // the enemy's 2 late-bought units and never advancing past
                // it. apply() itself doesn't gate on phase (only dispatchPlayer/
                // the live SEND-time decisions do), so
                // dispatching these now, with phase already 'battle', is
                // exactly as safe as the live host dispatching them earlier
                // while still gated at 'build'.
                while (i < log.length && log[i]!.round === dispatchedRound) {
                    this.redispatch(log[i]!);
                    i++;
                }
                // historical battles run to their exact end; the battle the
                // peer is WATCHING right now only catches up to their clock
                const isLiveBattle = i >= log.length && liveBattleElapsed !== null;
                this.fastForwardBattle(isLiveBattle ? liveBattleElapsed : undefined);
            }
        }
    }

    /**
     * Rebuilds the whole match from a recorded log: actions re-apply in
     * order, battles fast-forward headlessly to their exact deterministic
     * end. Used for reconnects, desync recovery — and replays later.
     */
    private hydrate(
        sourceLog: LoggedAction[],
        liveBattleElapsed: number | null = null,
        swapTeams = true,
        seal?: Extract<NetMessage, { type: 'matchCatchUp' }>['seal'],
    ): void {
        this.hydrating = true;
        // A foreign log (peer export) carries each action's canonical seat
        // (unaffected by whose machine logged it — seat ids are the same on
        // every client), but `team` is a LOCAL label ("player" always means
        // "the exporting peer's own side"). Re-derive team fresh from MY OWN
        // roster, keyed by that canonical seat — the same pattern every
        // other remote-action consumer uses (
        // drainStarRemoteQueue, drainSpectateQueue). Our own single-player
        // save never needs this: its actions are already in our own local
        // convention.
        const log = swapTeams
            ? sourceLog.map((e) => {
                  const team = this.seats[e.action.seat!]?.team;
                  return team ? { ...e, action: { ...e.action, team } } : e;
              })
            : sourceLog;
        this.debugLog.log('hp.hydrateStart', {
            watching: this.watching,
            swapTeams,
            liveBattleElapsed,
            logLength: log.length,
            log: log.map((e) => ({
                round: e.round,
                kind: e.action.kind,
                team: e.action.team,
                seat: e.action.seat,
                typeId: (e.action as { typeId?: string }).typeId,
                unitId: (e.action as { unitId?: number }).unitId,
            })),
        });
        const starterOffer = this.starterOfferFor('player', this.rngCards.player);
        this.starterOfferFor('enemy', this.rngCards.enemy);

        this.replayLogFrom(log, liveBattleElapsed);
        this.restoreSealed(seal);
        this.hydrating = false;
        // startBuildPhase skips AI while hydrating — if we landed on a fresh
        // build phase (log ended at the previous round's lock-ins), kick the
        // local bots now or a solo resume stays stuck after the player locks in
        this.ensureLocalAiBuildActions();
        this.debugLog.log('hp.hydrateDone', {
            watching: this.watching,
            processed: this.dispatcher.serializable().length,
            logLength: log.length,
            round: this.round,
            phase: this.phase,
            playerHp: this.playerHp,
            enemyHp: this.enemyHp,
        });

        // reopen whatever decision was pending when the state was captured —
        // never for a spectator, who has no seat of its own to decide with
        // (this.humanSeat is just an arbitrary display reference for it)
        if (!this.watching && !this.starterPicked[this.humanSeat]) {
            this.showStarterPick(starterOffer);
        } else if (
            !this.watching &&
            this.pendingOffer &&
            !this.roundCardTaken[this.humanSeat] &&
            this.phase === 'build'
        ) {
            this.awaitingCards = true;
            this.phaseRemaining = this.cardSeconds();
            if (this.introActive) {
                this.deferredRoundOffer = true;
            } else {
                this.showRoundOffer(this.pendingOffer);
                this.pendingOffer = null;
            }
        } else {
            this.pendingOffer = null;
        }
        this.hud.refreshCosts();
        this.refreshShopHud();
        this.syncSpecialities(); // restore the fighter-card labels after a rebuild
        // Tutorial: hydrate may finish during matchIntro — finishMatchIntro will
        // apply the starters. If intro already ended (or was skipped), restore
        // the guide here so a reload mid-build isn't silent.
        if (!this.introActive) this.tutorial?.onHydrateComplete();
    }

    /**
     * Watch mode's per-frame build-phase driver: dispatches `replayLog`
     * entries for the current round once their recorded `t` has been
     * reached, using the exact same elapsed-time formula the recorder used
     * (see `clock()`) — reproduces the original pacing, scaled by whatever
     * speed multiplier is active (see the `gameDt` computation in the main
     * tick). Battle phases need no equivalent method: once a dispatched
     * `endDeployment` flips the phase, the normal per-frame `sim.update()`
     * tick already replays it correctly with no special-casing at all.
     */
    private tickReplayPlayback(): void {
        if (!this.replayLog) return;
        const elapsed = Math.max(0, this.phaseBudgetSeconds() - this.phaseRemaining);
        while (this.replayCursor < this.replayLog.length) {
            const entry = this.replayLog[this.replayCursor]!;
            if (entry.round !== this.round || entry.t > elapsed) break;
            // held on Pause at a round's start: its moves go in (the viewer sees the deployment),
            // but not its end — that waits for Play or Skip Deployment. Recorded moves can carry
            // t 0, so the clock alone would end the deployment the instant it began.
            if (this.replayHeldPaused && entry.action.kind === 'endDeployment') break;
            const dispatchedRound = entry.round;
            this.dispatcher.dispatch(entry.action);
            this.replayCursor++;
            if ((this.phase as Phase) === 'battle') {
                // Same root cause as replayLogFrom/fastForwardReplayThroughRound:
                // a peer's late-buffered build action (classic 1v1 only) can
                // legitimately sit in the log after that round's own
                // endDeployment pair, timestamped LATER than `elapsed` has
                // reached yet. This function is only ever called while
                // phase==='build' (see tick()'s own caller), so once a
                // dispatch flips it to 'battle' mid-loop, nothing will call
                // this again for this round — any trailing same-round entry
                // still waiting on its own `t` would otherwise never get a
                // second chance and is permanently stranded. Drain them now,
                // ignoring their timestamp: the round is ending regardless.
                while (
                    this.replayCursor < this.replayLog.length &&
                    this.replayLog[this.replayCursor]!.round === dispatchedRound
                ) {
                    this.dispatcher.dispatch(this.replayLog[this.replayCursor]!.action);
                    this.replayCursor++;
                }
                break;
            }
        }
    }

    /**
     * Watch mode only: instantly fast-forwards through the replay log
     * (dispatch + headless battle via fastForwardBattle — no rendering, no
     * pacing) until reaching `target`'s build phase, or the match/log ends
     * first — the latter is exactly what "skip to end" is (call with an
     * unreachably high target: the loop just runs until matchOver or the
     * log is exhausted, headlessly resolving every remaining battle,
     * finishMatch() firing naturally off the same HP<=0 detection it
     * always has). Parallel to hydrate(), not a refactor of it — hydrate()
     * has its own resume-specific concerns (reopening a pending decision)
     * that don't apply to a fresh replay-mode Game instance.
     */
    /**
     * Watching a deployment: the seconds until it really ended (its last
     * recorded move), not the clock it had — null outside one (the clock
     * shows as usual; a round card's own clock too).
     */
    private replayDeployLeft(): number | null {
        if (!this.watching || !this.replayLog || this.phase !== 'build' || this.round < 1 || this.awaitingCards) return null;
        let end = this.replayDeployEnd.get(this.round);
        if (end === undefined) {
            end = 0;
            for (const entry of this.replayLog) if (entry.round === this.round) end = entry.t;
            this.replayDeployEnd.set(this.round, end);
        }
        return Math.max(0, end - (this.phaseBudgetSeconds() - this.phaseRemaining));
    }

    /**
     * "Try this round" begins: the replay stands at the tried round's
     * deployment. Every other seat's recorded moves of it go in at once,
     * and the player's own round-card pick (only the deployment is tried);
     * the rest is the player's, live.
     */
    private beginPractice(): void {
        const log = this.replayLog ?? [];
        this.replayLog = null;
        for (const e of log) {
            if (e.round !== this.round) continue;
            if (e.action.seat === this.humanSeat && e.action.kind !== 'roundCard') continue;
            this.dispatcher.dispatch(e.action);
        }
        this.practiceLive = true;
    }

    private fastForwardReplayThroughRound(target: number): void {
        if (!this.replayLog) return;
        this.replayFastForward = true;
        try {
            this.fastForwardReplayLoop(target);
        } finally {
            this.replayFastForward = false;
        }
    }

    private fastForwardReplayLoop(target: number): void {
        const log = this.replayLog!;
        while (this.replayCursor < log.length && !this.matchOver) {
            if (this.round === target && this.phase === 'build') return;
            const entry = log[this.replayCursor]!;
            if (entry.round !== this.round || this.phase !== 'build') break; // shouldn't happen — safety guard
            const dispatchedRound = entry.round;
            this.dispatcher.dispatch(entry.action);
            this.replayCursor++;
            if ((this.phase as Phase) === 'battle') {
                // see replayLogFrom's identical drain — a peer's late-
                // buffered build action (classic 1v1 only) can legitimately
                // sit in the log after that round's own endDeployment pair;
                // without draining it here first, it (and everything after)
                // gets permanently stranded by this loop's own round guard.
                while (
                    this.replayCursor < log.length &&
                    log[this.replayCursor]!.round === dispatchedRound
                ) {
                    this.dispatcher.dispatch(log[this.replayCursor]!.action);
                    this.replayCursor++;
                }
                this.fastForwardBattle();
            }
        }
    }

    /** runs the current battle headlessly — fully, or just up to `toElapsed`
     *  (rejoining a battle the peer is still watching) */
    private fastForwardBattle(toElapsed?: number): void {
        const carry = toElapsed === undefined ? this.carryFor(this.round) : null;
        if (carry && this.sim) {
            this.skipBattleWith = carry;
            this.carriesUsed++;
            this.endBattlePhase();
            return;
        }
        const target = toElapsed ?? Infinity;
        while (this.sim && !this.sim.finished && this.sim.elapsed < target) {
            this.sim.update(0.25);
            this.sim.consumeEvents(); // discard visuals
        }
        if (!this.sim) return;
        this.phaseRemaining = this.battleSeconds() - this.sim.elapsed;
        if (toElapsed === undefined) {
            this.endBattlePhase();
        } else {
            // stay in the battle: normal playback continues from here
            this.sim.syncMeshes();
        }
    }

    /**
     * Canonical (cross-client) rank for a seat id: which side it belongs to
     * canonically (host side always ranks first — both peers agree on this
     * regardless of who's asking), then its position among that side's own
     * seats. `SeatId` itself is canonical now (host=0, guest=1 on every
     * client — see the canonicalClassicSeats/localizeRoster construction in the
     * constructor), but this stays a distinct concept: it's a RANK for
     * ordering purposes (sim battle order, stateHash), not just the seat
     * number — needed because a canonical roster can interleave sides by
     * index (e.g. a future N-side mode), so "host side first" isn't
     * automatically true of the raw seat number alone.
     */
    private seatRank(seat: SeatId): number {
        const def = this.seats[seat];
        if (!def) return 0;
        // `def.side` is canonical now (0 = 'a'/host, on every client) — no
        // per-client reordering needed, and this generalizes to N sides
        // for free (side 2 ranks 2000+, etc.), not just today's pair.
        const within = sideIdsOf(this.seats, def.side).indexOf(seat);
        return def.side * 1000 + within;
    }

    /**
     * Diagnostics: send this client's view of a desync to the backend — the hash
     * sections now and every debug event of the match so far (battle starts with
     * their units and stats, hydrations, star sync events). Every side reports its
     * own, the server files them under the same match, so the first section that
     * differs between them names where the games drifted apart.
     */
    private reportDesync(side: 'host' | 'guest', extra: Record<string, unknown>): void {
        if (this.disposed) return;
        const parts = this.stateHashParts();
        reportDiagnostic(
            'desync',
            `${this.settings.seed}:${this.round}:${side}`,
            { seed: this.settings.seed, round: this.round, role: side, name: this.playerNames.local },
            {
                ...extra,
                phase: this.phase,
                hashParts: parts,
                // the model geometry the sim reads (the hash's `models` section), raw
                modelGeometry: simGeometrySnapshot(),
                // seed + settings + every action so far: the match can be replayed exactly
                replay: this.exportReplay(),
                events: this.debugLog.history(),
            },
        );
    }

    /**
     * Debug overlay "send report": everything this client knows, for a problem nobody can
     * reproduce on demand. Rare and deliberate, so big is fine — the whole match's actions
     * and debug events (plus every client's, on the host), the state hash sections, the
     * resolved stats, the settings, the render/perf readout, prefs and the machine.
     */
    private sendManualReport(): Promise<boolean> {
        const role = this.star ? (this.star.role === 'host' ? 'host' : 'guest') : this.watching ? 'spectator' : 'local';
        const safe = <T>(fn: () => T): T | string => {
            try {
                return fn();
            } catch (e) {
                return `unavailable: ${e instanceof Error ? e.message : String(e)}`;
            }
        };
        const perfMemory = (performance as Performance & { memory?: Record<string, number> }).memory;
        const data = {
            phase: this.phase,
            round: this.round,
            matchOver: this.matchOver,
            suspended: this.suspended,
            watching: this.watching,
            hashParts: safe(() => this.stateHashParts()),
            replay: safe(() => this.exportReplay()),
            events: this.debugLog.history(),
            // the host aggregates every client's events (empty unless the debug overlay is on there)
            hostDump: this.debugLog.isHost ? safe(() => this.debugLog.dump({ verbose: true })) : undefined,
            actors: safe(() =>
                (this.sim?.actors ?? []).map((a) => ({
                    id: a.unit.id,
                    type: a.unit.type.id,
                    seat: a.unit.seat,
                    level: a.unit.level,
                    hp: a.hp,
                    x: a.x,
                    z: a.z,
                    facing: a.facing,
                    shieldHp: a.shieldHp,
                })),
            ),
            perf: safe(() => this.debug.perfReport),
            render: safe(() => ({ ...this.renderer.info.memory, ...this.renderer.info.render, programs: this.renderer.info.programs?.length })),
            memory: perfMemory ? { used: perfMemory.usedJSHeapSize, total: perfMemory.totalJSHeapSize, limit: perfMemory.jsHeapSizeLimit } : undefined,
            screen: { w: innerWidth, h: innerHeight, dpr: devicePixelRatio },
            prefs: safe(() => prefs()),
            hardware: safe(() => hardwareProbe()),
            url: location.href,
            language: navigator.language,
        };
        return reportDiagnostic(
            'manual',
            `${Date.now()}`,
            { seed: this.settings.seed, round: this.round, role, name: this.playerNames.local },
            data,
        );
    }

    /**
     * Diagnostics (multiplayer): every unit as the battle ended — the mirror of
     * sim.battleStart's dump. A battle-end hash mismatch said only THAT a battle
     * played out differently; with both clients' dumps in their desync reports,
     * the first unit that differs (position, HP, XP, kills, alive) names where.
     */
    private logBattleEnd(): void {
        const sim = this.sim;
        if (!sim) return;
        const parts = this.stateHashParts();
        this.debugLog.log('sim.battleEnd', {
            hydrating: this.hydrating,
            round: this.round,
            elapsed: Math.round(sim.elapsed * 1000) / 1000,
            hash: parts.total,
            marks: { models: parts.models, hp: parts.hp, economy: parts.economy, actors: parts.actors, stats: parts.stats },
            unitCount: sim.actors.length,
            // one row per unit, columns as named — compact, since a report carries
            // every round's start AND end dump and the server takes at most 8 MiB
            cols: ['id', 'seat', 'type', 'alive', 'level', 'hp', 'x', 'z', 'facing', 'shieldHp', 'xp', 'kills', 'allegianceSeat'],
            actors: sim.actors
                .map((a) => [
                    a.unit.id,
                    a.unit.seat,
                    a.unit.type.id,
                    a.alive ? 1 : 0,
                    a.unit.level,
                    Math.round(a.hp * 1000) / 1000,
                    Math.round(a.x * 100) / 100,
                    Math.round(a.z * 100) / 100,
                    Math.round(a.facing * 1e6) / 1e6,
                    Math.round(a.shieldHp * 1000) / 1000,
                    a.unit.xp,
                    a.unit.kills,
                    a.allegiance === null ? null : a.allegianceSeat,
                ] as const)
                .sort((a, b) => a[0] - b[0]),
        });
    }

    /** canonical state fingerprint, exchanged at battle start to catch desyncs */
    private stateHash(): number {
        return this.stateHashParts().total;
    }

    /**
     * The same walk {@link stateHash} does, but snapshotting the running
     * accumulator after each section. Every value is a hash of EVERYTHING UP
     * TO AND INCLUDING that section, so on a two-console diff the first mark
     * that disagrees names the section the divergence entered in — a single
     * opaque integer cannot. Diagnostics only: `total` is bit-identical to
     * what stateHash always produced, so this changes no comparison.
     */
    private stateHashParts(): {
        total: number;
        models: number;
        hp: number;
        economy: number;
        actors: number;
        stats: number;
    } {
        const buffer = new DataView(new ArrayBuffer(8));
        let h = 0x811c9dc5;
        const marks = { models: 0, hp: 0, economy: 0, actors: 0, stats: 0 };
        const mix = (v: number) => {
            buffer.setFloat64(0, v);
            h = Math.imul(h ^ buffer.getUint32(0), 0x9e3779b1);
            h = Math.imul(h ^ buffer.getUint32(4), 0x9e3779b1);
        };
        mix(this.round);
        // the models' measures the sim reads (muzzle / aim heights): a level's own are
        // measured on each client, and one whose GLB failed to load would fly
        // projectiles differently from the same log — see simGeometryFingerprint
        mix(simGeometryFingerprint());
        // `hp`/`side` are canonical now (0 = 'a'/host, on every client) — no
        // per-client reordering needed (that's what the old hostFirst/
        // teamOrder tricks existed for), and this iterates however many
        // sides the roster actually has, not just today's pair.
        marks.models = h >>> 0;
        for (const v of this.hp) mix(v);
        // the board relief (a static map, a battle's deformation) — the sim walks on it
        mix(this.map.terrain.checksum());
        marks.hp = h >>> 0;
        for (let s = 0; s < sideCount(this.seats); s++) {
            for (const seat of sideIdsOf(this.seats, s)) mix(this.economy.balance(seat));
        }
        marks.economy = h >>> 0;
        for (const a of this.sim?.actors ?? []) {
            // canonicalize: the seat's own counter (client-independent —
            // both clients apply the same buy-action stream in the same
            // order) combined with the seat's canonical host/guest rank
            // (perspective-independent by construction, see seatRank)
            const counter = Math.floor(a.unit.id / this.seats.length);
            mix(counter * 2 + (this.seatRank(a.unit.seat) < 1000 ? 0 : 1));
            mix(a.x);
            mix(a.z);
            // facing drives movement now (cruise flies along it, pivot gates on
            // it) and sets the muzzle — freshly seeded at battle start, so a bad
            // seed shows up here rather than as drifted positions next round
            mix(a.facing);
            mix(a.hp);
            // catches a peer disagreeing about who owns the Aegis tech / Bulwark rune
            mix(a.shieldHp);
            mix(a.unit.level);
            // a siege engine's escort circle (setEscort): who follows it hangs on it
            mix(a.unit.escortStep);
            // how it chooses its target (setAimMode)
            mix(AIM_MODES.indexOf(a.unit.aimMode));
            // target marks (setTargetMark): which seats attack it — a bit per
            // canonical seat rank and value, so each peer's own seat numbering
            // doesn't matter and no two mark sets mix the same
            let marked = 0;
            a.unit.targetBy.forEach((v, seat) => {
                if (v === undefined) return;
                const rank = this.seatRank(seat);
                // side × 8 + seat within it (seatRank is side × 1000 + within), two bits each
                const slot = Math.min(25, Math.floor(rank / 1000) * 8 + (rank % 1000));
                marked += 2 ** (slot * 2 + (v ? 1 : 0));
            });
            mix(marked);
        }
        // Tech / boost / speciality / item divergence: without this the hash
        // passes at battle start (same units, same positions, same hp) and the
        // mismatch only surfaces a round later, through hp, once the two sides
        // have fought the battle with different numbers. These are exactly the
        // stats the sim is about to be handed (`statsOf`), one row per pack —
        // per pack rather than per (type, seat) so differing items on two packs
        // of the same type are covered too. Canonical actor order, deduped, so
        // both peers walk the same sequence.
        marks.actors = h >>> 0;
        const statsSeen = new Set<Unit>();
        for (const a of this.sim?.actors ?? []) {
            if (statsSeen.has(a.unit)) continue;
            statsSeen.add(a.unit);
            const st = this.resolvedStats(a.unit);
            mix(Math.floor(a.unit.id / this.seats.length) * 2 + (this.seatRank(a.unit.seat) < 1000 ? 0 : 1));
            // named explicitly: an object-key walk would tie the hash to
            // property order in resolvedStats' several return paths
            mix(st.hp);
            mix(st.damage);
            mix(st.range);
            mix(st.minRange);
            mix(st.speed);
            mix(st.attackInterval);
            mix(st.splashRadius);
            // Cleave is handed to the sim outside `statsOf` (cacheCleaveFor),
            // so a peer disagreeing about Whirlwind would pass every row above
            // and only show up a round later through hp. Same derivation as
            // the sim's own, so both sides compute the identical radius.
            const cleaveTechs = ownedCleaveTechs(
                a.unit.type,
                a.unit.seat,
                (seat, typeId, techId) => this.unitHasTech(seat, typeId, techId),
                this.types,
            );
            mix(
                Math.max(
                    a.unit.type.cleave?.radius ?? 0,
                    ...cleaveTechs.map(({ cleave }) => cleave.radius),
                ),
            );
        }
        marks.stats = h >>> 0;
        // Shared hazard layers — must match on both peers before battle. Acid
        // is oil's twin in fire.ts (same expiry model, same carry-over through
        // cloneForBattle/adoptOilFrom) and it deals percent-max-HP damage plus
        // the corroded multiplier, so leaving it out let a divergence in acid
        // coverage cross round boundaries unseen and surface later as an
        // unexplained hp difference. The layer tag is what keeps them apart:
        // without it an oil cell and an acid cell with the same index and
        // expiry mix identically, and swapping the layers would pass.
        for (const [layer, cells] of [
            [1, this.oilField.oilExpires],
            [2, this.oilField.acidExpires],
        ] as const) {
            mix(layer);
            for (let i = 0; i < cells.length; i++) {
                const v = cells[i]!;
                if (v !== 0) {
                    mix(i);
                    mix(v);
                }
            }
        }
        return { total: h >>> 0, ...marks };
    }

    /**
     * The player may act: build phase, not locked in, match running.
     * Gated on THIS SEAT's own lock-in (`seatReady`), not the whole side's
     * (`deployReady.player`) — those are the same thing for a single-seat
     * side (deployReady flips the instant that one seat locks in), but they
     * diverge the moment a side has >1 seat: your own lock-in happens
     * first, and deployReady stays false until your ally ALSO locks in.
     * Gating on the side-wide flag left every build action open the whole
     * time you were "waiting for ally" — buy, apply items, tactics, undo,
     * all still callable client-side even though you'd told the system
     * you were done. This is the actual server-side rule, not just what
     * the UI hides: relying on hidden buttons alone would leave a modified
     * client free to keep acting after lock-in.
     */
    private get playerCanAct(): boolean {
        return (
            this.phase === 'build' &&
            !this.seatReady[this.humanSeat] &&
            !this.matchOver &&
            !this.suspended &&
            !this.watching
        );
    }

    /** which speed range applies right now — replay gets a much wider one
     *  (see REPLAY_SPEED_STEPS), live matches keep the existing range */
    private get speedSteps(): number[] {
        return this.watching ? Game.REPLAY_SPEED_STEPS : Game.SPEED_STEPS;
    }

    private speedShortcutsActive(): boolean {
        return (
            (this.phase === 'battle' || this.watching) &&
            !this.matchOver &&
            !this.suspended &&
            !this.introActive &&
            !this.outroActive
        );
    }

    /** digit key → speedSteps index; null if unmapped for the current range */
    private speedShortcutIndex(digit: number): number | null {
        if (digit >= 1 && digit <= 9) {
            const index = digit - 1;
            return index < this.speedSteps.length ? index : null;
        }
        // reserved: if the ladder ever exceeds 9 steps again, 0 = fastest
        if (digit === 0 && this.watching && this.speedSteps.length > 9) {
            return this.speedSteps.length - 1;
        }
        return null;
    }

    private applySpeedIndex(index: number): void {
        if (this.filmDt !== null) return; // a film runs at 1×, whatever is pressed meanwhile
        const clamped = Math.max(0, Math.min(index, this.speedSteps.length - 1));
        if (clamped === this.speedIndex) return;
        this.speedIndex = clamped;
        const multiplier = this.speedSteps[clamped]!;
        this.hud.setSpeed(multiplier);
        // watching: no peer to tell
        if (!this.watching && !this.hydrating) this.broadcast({ type: 'speed', multiplier });
    }

    /**
     * Catch-up / local-save restore: set playback rate without broadcasting.
     * Unknown or omitted values leave the current index alone (defaults to 1×).
     */
    private restoreSpeedMultiplier(multiplier: number | undefined): void {
        if (multiplier === undefined) return;
        const index = this.speedSteps.indexOf(multiplier);
        if (index < 0 || index === this.speedIndex) return;
        this.speedIndex = index;
        this.hud.setSpeed(multiplier);
    }

    /**
     * Skip Deployment: instantly dispatches every remaining `replayLog`
     * entry for the CURRENT round (ignoring their recorded `t`) — finishes
     * this round's build phase immediately without jumping rounds, so no
     * Game reconstruction is needed (unlike jump-to-round/skip-to-end).
     * The round-card/log dispatch naturally stops once the round's own
     * entries run out (the next entry, if any, belongs to the next round —
     * battle phases carry no logged actions), so no explicit phase check
     * is needed inside the loop.
     */
    /** `atNormalSpeed`: the viewer's Skip Deployment — the battle then plays at 1× (not on a paused or fast replay) */
    skipReplayDeployment(atNormalSpeed = false): void {
        if (!this.watching || !this.replayLog || this.phase !== 'build') return;
        if (atNormalSpeed) {
            this.replayHeldPaused = false;
            const normal = this.speedSteps.indexOf(1);
            if (normal >= 0) this.applySpeedIndex(normal);
        }
        while (
            this.replayCursor < this.replayLog.length &&
            this.replayLog[this.replayCursor]!.round === this.round
        ) {
            this.dispatcher.dispatch(this.replayLog[this.replayCursor]!.action);
            this.replayCursor++;
        }
    }

    /** a replay just opened: it waits on Pause until the viewer starts it (the speed button) */
    pauseReplay(): void {
        if (!this.watching || !this.replayLog || this.filmDt !== null) return;
        const pause = this.speedSteps.indexOf(0);
        if (pause < 0) return;
        this.applySpeedIndex(pause);
        // a deployment starting next (resetSpeed's 1×) doesn't undo it — only the viewer does
        this.replayHeldPaused = true;
    }

    /** a replay put on Pause by opening it or a round jump: stays paused until the viewer picks a speed */
    private replayHeldPaused = false;

    // ---- filming a replay (replayFilm.ts) — nothing here runs unless a film does

    /** hands the loop to a film: off the ticker, at 1×. Watching a replay only; false otherwise. */
    beginFilm(): boolean {
        if (!this.watching || !this.replayLog || this.filmDt !== null || this.disposed) return false;
        this.pixiApp.ticker.remove(this.boundTick);
        this.replayHeldPaused = false;
        const normal = this.speedSteps.indexOf(1);
        if (normal >= 0) this.applySpeedIndex(normal);
        this.filmDt = 0;
        this.filmCameraSamples = [];
        this.filmCornerSamples = [];
        this.filmCampSamples = [];
        this.filmSense = newSense();
        this.filmLeftView = this.rig.getPose();
        return true;
    }

    /** one video frame: the game advanced exactly `dt` seconds and — unless `draw` is false — drawn (into the 3D canvas) */
    filmFrame(dt: number, draw = true): void {
        if (this.filmDt === null) return;
        this.filmDt = dt;
        this.filmSkipDraw = !draw;
        try {
            this.tick(dt);
        } finally {
            this.filmSkipDraw = false;
        }
    }

    /** the same moment drawn again, from the camera {@link filmShot} and the view set now: the other half of a dissolve */
    filmRedraw(): void {
        if (this.filmDt === null || this.disposed) return;
        const shot = this.filmShots?.[this.filmShot];
        if (shot && this.sim) this.rig.setPose(shot.poseAt(this.sim.renderElapsed));
        this.scenery.update(0, this.rig.camera.position, this.rig.camera.far);
        this.renderFrame();
    }

    /**
     * Draws the moment as it stands (a {@link filmFrame} without its draw) once per view, one after
     * the other into the 3D canvas; `drawn` takes each picture. Null: the film's own camera. The
     * sun's shadows are drawn once for all of them, over the whole board, and lakes don't mirror.
     */
    drawFilmViews(views: readonly (RigState | null)[], drawn: (index: number) => void): void {
        if (this.filmDt === null || this.disposed) return;
        const own = this.rig.getPose();
        const box = this.sun.shadow.camera;
        const reach = (Math.max(this.map.halfW, this.map.halfH) + 20) * Math.SQRT2;
        if (shadowUsesMap() && (box.right !== reach || box.left !== -reach)) {
            box.left = box.bottom = -reach;
            box.right = box.top = reach;
            box.updateProjectionMatrix();
            this.sun.shadow.normalBias = Math.max(0.03, ((2 * reach) / this.sun.shadow.mapSize.x) * 0.9);
        }
        const autoUpdate = this.sun.shadow.autoUpdate;
        this.sun.shadow.autoUpdate = false;
        this.sun.shadow.needsUpdate = true;
        this.filmSharedLight = true;
        const hot = this.sim && this.phase === 'battle' ? this.cornerCams.hotSpots(this.sim.actors) : [];
        this.filmSense.gain.push(this.phase === 'battle' ? this.cornerCams.gained : 0);
        try {
            views.forEach((view, i) => {
                this.rig.setPose(view ?? own);
                this.scenery.update(0, this.rig.camera.position, this.rig.camera.far);
                this.renderFrame();
                drawn(i);
                this.senseView(i, hot);
            });
        } finally {
            this.filmSharedLight = false;
            this.sun.shadow.autoUpdate = autoUpdate;
            this.rig.setPose(own);
        }
    }
    /** a multi preview's measurements for "Auto cut" */
    filmSense: FilmSense = newSense();

    /** what the camera just drawn sees of the fighting */
    private senseView(index: number, hot: readonly { actor: Actor; heat: number }[]): void {
        const { camera } = this.rig;
        let heat = 0, x = 0, y = 0;
        const p = new Vector3();
        for (const spot of hot) {
            const { rx, rz, altitude } = spot.actor;
            p.set(rx, groundHeightAt(rx, rz) + altitude + 1, rz);
            const distance = p.distanceTo(camera.position);
            p.project(camera);
            if (p.z > 1 || Math.abs(p.x) > 1 || Math.abs(p.y) > 1) continue;
            const h = spot.heat * Math.min(1, 40 / Math.max(1, distance));
            heat += h;
            x += h * (p.x + 1) * 0.5;
            y += h * (1 - p.y) * 0.5;
        }
        // the biggest unit in the picture: its height, as a share of the picture's
        let biggest = 0;
        const perMetre = 1 / (2 * Math.tan((camera.fov * Math.PI) / 360));
        for (const a of this.sim?.actors ?? []) {
            if (!a.alive || a.unit.type.structure) continue;
            const height = a.unit.type.height ?? a.radius * 2;
            p.set(a.rx, groundHeightAt(a.rx, a.rz) + a.altitude + height / 2, a.rz);
            const distance = p.distanceTo(camera.position);
            const share = (height * perMetre) / Math.max(1, distance);
            if (share <= biggest) continue;
            p.project(camera);
            if (p.z <= 1 && Math.abs(p.x) <= 1 && Math.abs(p.y) <= 1) biggest = share;
        }
        const view = (this.filmSense.views[index] ??= { heat: [], x: [], y: [], biggest: [], climb: [] });
        // a camera that came later (the Komtur's, with his army): nothing to see before
        while (view.heat.length < this.filmSense.gain.length - 1) {
            for (const list of [view.heat, view.biggest, view.climb]) list.push(0);
            for (const list of [view.x, view.y]) list.push(0.5);
        }
        view.biggest.push(biggest);
        view.climb.push(index > 11 ? this.campCams.climbing(index - 12) : 0);
        view.heat.push(heat);
        view.x.push(heat > 0 ? x / heat : 0.5);
        view.y.push(heat > 0 ? y / heat : 0.5);
    }
    /** drawFilmViews: the shadows are laid already */
    private filmSharedLight = false;

    /** draws at `size` pixels (the film's resolution), or back to the window's */
    setFilmSize(size: { width: number; height: number } | null): void {
        this.filmSized = size !== null;
        if (size) {
            this.renderer.setPixelRatio(1);
            this.resize(size.width, size.height);
        } else {
            this.renderer.setPixelRatio(effectiveDpr());
            this.onWindowResize();
        }
    }

    /**
     * Films only a part of the view (a Short's chosen area): the camera keeps
     * the window's shape (`aspect`) and draws just the rectangle x, y, w, h
     * of it (0…1, from the top left) — at the film's full size, so a small
     * area comes out sharp, not enlarged. Call after setFilmSize; null: the
     * whole view again.
     */
    setFilmView(view: { aspect: number; x: number; y: number; w: number; h: number } | null): void {
        const camera = this.rig.camera;
        if (!view) {
            this.filmFit = Math.min(1, camera.aspect);
            camera.clearViewOffset();
            return;
        }
        const fullH = 10_000;
        const fullW = fullH * view.aspect;
        camera.aspect = view.aspect;
        this.filmFit = Math.min(view.h, view.w * view.aspect);
        camera.setViewOffset(fullW, fullH, view.x * fullW, view.y * fullH, view.w * fullW, view.h * fullH);
    }

    // ---- the viewer's camera move in a replay's battle, for its films (cameraPath.ts)

    /** every frame of a watched battle (not a film, not a fast-forward): the camera against the battle's clock */
    private recordCameraPath(): void {
        const sim = this.sim;
        if (!sim || this.phase !== 'battle' || !this.watching || !this.replayLog || !this.cameraPathReplay) return;
        if (this.filmDt !== null || this.replayFastForward || this.hydrating) return;
        if (this.cameraPathSim !== sim) {
            this.storeCameraPath();
            this.cameraPathSim = sim;
            this.cameraPathRec = new CameraPathRecorder();
        }
        if (this.replayCameras.auto || this.replayCameras.corner !== null) this.dropCameraPath();
        this.cameraPathRec?.add(sim.renderElapsed, this.rig.getPose());
    }

    /** the watched battle is over (or left): its camera move stored, when the camera moved */
    private storeCameraPath(): void {
        const rec = this.cameraPathRec;
        this.cameraPathRec = null;
        this.cameraPathSim = null;
        if (!rec || !this.cameraPathReplay) return;
        if (rec.store({ replay: this.cameraPathReplay, seat: this.humanSeat, round: this.round })) this.onCameraPathStored?.();
    }

    // ---- a replay's cameras by key: 1–4 fixed views, 5 the automatic one live, 6–9 close from the corners (Shift keeps the shown view on a key, but 5)

    /** handed in by main.ts, kept over the replay's rebuilds */
    replayCameras: ReplayCameras = { auto: false, corner: null, kept: new Map() };
    /** a view was kept on a key, or its own view is back on it */
    onReplayCameraKept: ((key: number, kept: boolean) => void) | null = null;

    /** a replay's own keys; true: handled */
    private replayKey(e: KeyboardEvent): boolean {
        if (!this.watching || !this.replayLog || this.filmDt !== null || e.ctrlKey || e.metaKey || e.altKey) return false;
        if (this.matchOver || this.introActive || this.outroActive) return false;
        const digit = e.code.startsWith('Digit') ? parseInt(e.code.slice(5), 10) : 0;
        if (digit >= 1 && digit <= 9) {
            e.preventDefault();
            if (e.repeat) return true;
            if (digit === 5) {
                if (e.shiftKey) return true;
                this.replayCameras.auto = !this.replayCameras.auto;
                this.replayCameras.corner = null;
            } else if (e.shiftKey) {
                // the view shown is the one kept there already: the key's own view comes back
                const { kept } = this.replayCameras;
                const p = this.rig.getPose();
                const was = kept.has(digit) ? this.replayCameraPose(digit) : null;
                const same = was !== null && Math.abs(p.x - was.x) + Math.abs(p.z - was.z) + Math.abs(p.zoom - was.zoom) < 0.05 && Math.abs(p.heading - was.heading) + Math.abs(p.pitch - was.pitch) < 0.002;
                if (same) {
                    kept.delete(digit);
                    this.cutToReplayCamera(digit);
                } else kept.set(digit, turnedView(p, -this.rig.homeHeading));
                this.onReplayCameraKept?.(digit, !same);
            } else this.cutToReplayCamera(digit);
            return true;
        }
        if (e.shiftKey) return false;
        // the speed: the digits are the cameras' here
        if (e.code === 'Space' || e.code === 'Comma' || e.code === 'Period') {
            e.preventDefault();
            if (!this.speedShortcutsActive() || (e.repeat && e.code === 'Space')) return true;
            const pause = this.speedSteps.indexOf(0);
            let to = this.speedIndex + (e.code === 'Comma' ? -1 : 1);
            if (e.code === 'Space') {
                if (this.speedIndex !== pause) {
                    this.replaySpeedBeforePause = this.speedIndex;
                    to = pause;
                } else to = this.replaySpeedBeforePause ?? this.speedSteps.indexOf(1);
            }
            this.replayHeldPaused = false;
            this.applySpeedIndex(to);
            return true;
        }
        return false;
    }
    /** the speed Space goes back to */
    private replaySpeedBeforePause: number | null = null;

    /** cuts to the camera on a key: the view kept there, else its own */
    private cutToReplayCamera(key: number): void {
        this.replayCameras.auto = false;
        // a corner follows its fight, unless a view was kept on its key
        this.replayCameras.corner = key > 5 && !this.replayCameras.kept.has(key) ? key - 6 : null;
        this.dropCameraPath();
        this.rig.setPose(this.replayCameraPose(key));
        this.cornerShown = this.rig.getPose();
    }

    /** where the viewer had the camera when the film was started */
    private filmLeftView: RigState | null = null;

    /** a multi preview's views right now: the cameras in the order of their keys (null: the automatic one, which holds the rig), then the viewer's own, the field from the own side's two corners, then the Komtur's two while he has an army */
    get replayCameraViews(): (RigState | null)[] {
        return [...[1, 2, 3, 4, 5, 6, 7, 8, 9].map((key) => (key === 5 ? null : this.replayCameraPose(key))), this.filmLeftView, this.cornerView(-1), this.cornerView(1), ...(this.campCams.present ? [this.campCams.pose(0), this.campCams.pose(1)] : [])];
    }

    /** the cameras a multi preview was taken with: a view that stood, or its move */
    get replayCameraShots(): (RigState | readonly number[])[] {
        return this.replayCameraViews.map((view, i) => (i > 11 ? (this.filmCampSamples[i - 12] ?? view!) : i < 4 || i > 8 || this.replayCameras.kept.has(i + 1) ? view! : i === 4 ? this.filmCameraSamples : this.filmCornerSamples[i - 5]!));
    }

    /** the whole field from the own side's left corner (-1), or its right one (1) */
    private cornerView(side: -1 | 1): RigState {
        const { halfW, halfH } = this.map;
        return { x: 0, z: 0, heading: this.rig.homeHeading + (side * Math.PI) / 4, pitch: (35 * Math.PI) / 180, zoom: Math.hypot(halfW, halfH) * 1.2 };
    }

    private replayCameraPose(key: number): RigState {
        const kept = this.replayCameras.kept.get(key);
        if (kept) return turnedView(kept, this.rig.homeHeading);
        if (key > 5) {
            if (!this.cornerCamsSet) this.resetCornerCams();
            return this.cornerCams.pose(key - 6);
        }
        return this.fixedView(key);
    }

    /** the cameras 1–4 as they are, whatever was kept on their keys */
    private fixedView(key: number): RigState {
        const { halfW, halfH } = this.map;
        const deg = Math.PI / 180;
        // all stand outside the board, aimed at its middle
        const view = [
            // 1: behind the watched side's lines
            { heading: 0, pitch: 26 * deg, zoom: halfH * 2 },
            // 2, 3: across the front, the armies meeting from left and right — from the right, and from the left nearer the ground
            { heading: Math.PI / 2, pitch: 12 * deg, zoom: halfW * 1.43 },
            { heading: -Math.PI / 2, pitch: 8 * deg, zoom: halfW * 1.35 },
            // 4: the whole board from above
            { heading: 0, pitch: 75 * deg, zoom: Math.max(halfH, halfW * 0.6) * 2.25 },
        ][key - 1]!;
        return { ...view, heading: this.rig.homeHeading + view.heading, x: 0, z: 0 };
    }

    /** this battle's camera is not the viewer's own move any more: nothing kept of it (the stored one stays) */
    private dropCameraPath(): void {
        if (this.phase === 'battle') this.cameraPathRec = null;
    }

    // ---- the automatic battle camera (battleCamera.ts) — a replay's films (preview and take), when the viewer turned it on

    /** the corner cameras: kept going through a watched battle, so a cut to one finds it on its fight */
    private readonly cornerCams = new CornerCameras();
    private cornerCamsSet = false;
    private cornerCamsSim: BattleSim | null = null;
    /** the pose a corner camera left the rig in — anything else: the viewer took it */
    private cornerShown: RigState | null = null;
    /** a multi preview: each corner's move, as {@link filmCameraSamples} */
    private filmCornerSamples: number[][] = [];
    /** the Komtur's cameras, one per camp of his: a multi preview's only */
    private readonly campCams = new CampCameras();
    private filmCampSamples: number[][] = [];

    private resetCornerCams(): void {
        this.cornerCams.reset(this.rig.homeHeading, this.map.halfW, this.map.halfH);
        this.cornerCamsSet = true;
    }

    private updateCornerCameras(dtSeconds: number, gameDt: number): void {
        const cams = this.replayCameras;
        const live = this.filmDt === null;
        if (live && cams.corner !== null && this.cornerShown) {
            // panned, zoomed or turned: the view is the viewer's again
            const p = this.rig.getPose();
            const s = this.cornerShown;
            if (Math.abs(p.x - s.x) + Math.abs(p.z - s.z) + Math.abs(p.zoom - s.zoom) > 0.05 || Math.abs(p.heading - s.heading) + Math.abs(p.pitch - s.pitch) > 0.002) cams.corner = null;
        }
        const sim = this.sim;
        if (!sim || this.phase !== 'battle' || !this.watching || !this.replayLog || !(live || this.filmMulti)) return;
        if (this.cornerCamsSim !== sim) {
            this.cornerCamsSim = sim;
            this.resetCornerCams();
            this.campCams.reset();
        }
        this.cornerCams.update(dtSeconds, gameDt, sim.actors);
        if (this.filmMulti && !live) {
            this.campCams.update(dtSeconds, sim.actors, this.rig.homeHeading);
            for (let i = 0; this.campCams.present && i < CampCameras.count; i++) {
                const p = this.campCams.pose(i);
                (this.filmCampSamples[i] ??= []).push(sim.renderElapsed, p.x, p.z, p.zoom, p.heading, p.pitch);
            }
            for (let i = 0; i < CornerCameras.count; i++) {
                const p = this.cornerCams.pose(i);
                (this.filmCornerSamples[i] ??= []).push(sim.renderElapsed, p.x, p.z, p.zoom, p.heading, p.pitch);
            }
        } else if (cams.corner !== null) {
            this.rig.setPose(this.cornerCams.pose(cams.corner));
            this.cornerShown = this.rig.getPose();
        }
    }

    private readonly battleCam = new BattleCamera();
    private battleCamSim: BattleSim | null = null;
    /** how much of the window a film shows: min(h, w · aspect) of its view (1: all of it) */
    private filmFit = 1;

    private updateBattleCamera(dtSeconds: number, gameDt: number): void {
        const sim = this.sim;
        // a film flying its preview's cameras, or the viewer's own camera move (cameraPath.ts) — over the automatic camera
        const path = this.filmShots?.[this.filmShot] ?? this.filmCameraPath;
        if (sim && (this.phase === 'battle' || this.phase === 'hpDraw') && this.filmDt !== null && path) {
            this.rig.setPose(path.poseAt(sim.renderElapsed));
            this.battleCamSim = null;
            return;
        }
        // while a film is shot (preview or take) by the setting; watching a replay the viewer steers, unless its Auto key is on
        const auto = this.filmDt !== null ? prefs().autoBattleCamera || this.filmMulti : this.replayCameras.auto;
        if (!sim || this.phase !== 'battle' || !this.watching || !this.replayLog || !auto) {
            this.battleCamSim = null;
            return;
        }
        if (this.battleCamSim !== sim) {
            this.battleCamSim = sim;
            this.battleCam.reset(this.rig, sim.actors);
        }
        const fit = this.filmDt !== null ? this.filmFit : Math.min(1, this.rig.camera.aspect);
        this.battleCam.update(dtSeconds, gameDt, sim.actors, this.rig, fit);
    }

    /** the film is over: the window's size and the ticker again */
    endFilm(): void {
        if (this.filmDt === null) return;
        this.filmDt = null;
        this.setFilmView(null);
        this.lastSimRealTimeMs = null;
        if (this.disposed) return;
        this.setFilmSize(null);
        this.pixiApp.ticker.add(this.boundTick);
    }

    /** the camera's pose — a film's rebuild hands it on, so the shot stays the one the viewer set */
    get filmCamera(): ReturnType<CameraRig['getPose']> {
        return this.rig.getPose();
    }

    set filmCamera(pose: ReturnType<CameraRig['getPose']>) {
        this.rig.setPose(pose);
    }

    /** what a film watches for: the phase, whether the match is over, and whether the game draws yet (warm-up done) */
    get filmState(): { phase: Phase; matchOver: boolean; ready: boolean } {
        // a test battle's replay ends with its battle: it stays on the board as it ended, nothing follows
        const over = this.matchOver || (this.editorMode === 'test' && this.phase === 'hpDraw');
        return { phase: this.phase, matchOver: over, ready: this.warmedUp && !this.disposed };
    }

    /**
     * Jump-to-round forward, in place: what is left of this round runs
     * headlessly (its deployment, its battle, the soul drain skipped), then
     * every round up to `target`'s build phase. No rebuild, so it is
     * instant. False when it can't go there from here (a round already
     * started or behind: the caller rebuilds from the start instead).
     */
    jumpReplayForward(target: number): boolean {
        if (!this.watching || !this.replayLog || this.matchOver || target <= this.round) return false;
        if (this.phase !== 'build' && this.phase !== 'battle' && this.phase !== 'hpDraw') return false;
        this.replayFastForward = true;
        try {
            if (this.phase === 'hpDraw') {
                this.pendingHpDrawPlan = null;
                this.pendingHpDrawPreHp = null;
                this.proceedAfterHpDraw();
            }
            if (this.phase === 'build') this.skipReplayDeployment();
            if (this.phase === 'battle') this.fastForwardBattle();
            this.fastForwardReplayLoop(target);
        } finally {
            this.replayFastForward = false;
        }
        return true;
    }

    /**
     * Replay viewer: save the board as it stands as a scenario package (plan
     * §9.1) — kept in the scenario cache, together with the content of the
     * level the replay played. The watched side becomes `player`. Null outside
     * replay watching or before both commanders are picked.
     */
    async saveReplayAsScenario(name: string): Promise<{ ref: LevelRef; files: OverlayFile[] } | null> {
        if (!this.watching || this.replayLog === null || this.round < 1) return null;
        const game = this;
        const def = captureScenario(
            {
                types: this.types,
                settings: this.settings,
                rules: this.rules,
                placement: this.placement,
                techTree: this.techTree,
                round: this.round,
                hp: { player: this.playerHp, enemy: this.enemyHp },
                flanksOpen: this.map.flanksUnlocked,
                neutralOpen: this.map.neutralUnlocked,
                atmosphere: this.weather?.snapshot.atmosphere ?? null,
                playerCommanderId: this.commander[this.humanSeat] ?? null,
                playerUnlocks: this.unlockedUnits[this.humanSeat] ?? [],
                gameVersion: formatGameVersion(GAME_VERSION),
                // a scenario's player rules belong to side a — only then do they carry over
                baseRules: this.scenario && this.side === 'a' ? this.scenario.rules : null,
                baseBuildings: this.baseBuildingUnits,
                primarySeat(team) {
                    return primarySeatOf(game.seats, team);
                },
            },
            name,
        );
        const level = activeLevelRef();
        // the board keeps the terrain it was played on
        const terrain = this.landscape ? terrainFileText({ ...this.landscape, id: def.id, name: def.name }) : null;
        const files = scenarioPackageFiles(def, level ? (levelFiles(level.hash) ?? []) : [], terrain);
        const { ref } = await loadLevel(def.id, files);
        return { ref, files };
    }

    /** verify mode's recomputed outcome once the match has ended, for a
     *  caller (bulk verify in main.ts) to compare against the original
     *  without needing the visual game-over note. Null until finishMatch
     *  runs, or always for a non-verify Game. */
    getFinalResult(): { result: MatchResult; rounds: number; playerHp: number; enemyHp: number } | null {
        return this.replayFinalResult;
    }

    /** round 1 begins once EVERY seat has chosen a specialist (a teammate's may lag) */
    private maybeStartMatch(): void {
        if (!this.awaitingCards || this.round > 0) return;
        // every seat now sets its own speciality slot directly (no more
        // shared side-wide value to check) — starterPicked is the correct,
        // and only, per-seat gate. In star mode a non-primary seat is a
        // separate human on a separate machine who can lag behind; without
        // requiring EVERY seat here, round could advance before a
        // teammate's pick has even arrived. Once that happens their
        // chooseCard shows up tagged for the now-past round and
        // drainStarRemoteQueue's FIFO guard strands it — and everything
        // queued behind it — forever (no starter units, no further build
        // actions ever applied for them).
        if (!this.starterPicked.every(Boolean)) return;
        this.awaitingCards = false;
        this.syncSpecialities();
        this.spectatorHub?.flushBuildBuffers();
        // star host only: relayBuild's fog gate for a cross-side chooseCard
        // is starSideLocked (seatReady/endDeployment), which is what round 1
        // build actions correctly wait for — but round 0 has no lock-in
        // concept yet, so that gate never opens on its own here, and a
        // non-primary ally seat (this round's own real bug: the host's
        // teammate, on the SAME side as the host but relayed the ENEMY
        // side's picks cross-side) is stuck buffered behind a condition
        // that can only become true AFTER round 0 already finished for
        // everyone. Force the flush the same moment every seat's pick has
        // actually landed, exactly like the spectator flush just above.
        if (this.star?.role === 'host') this.star.hub.flushAllBuffers();
        this.startBuildPhase();
    }

    /**
     * The star transport's message handler
     * (which stays exactly as it was for classic 1v1). `fromSeat` is the
     * TRUSTED seat of the connection a message arrived on — only ever
     * present when we're the host (a guest has one pipe to the host and
     * reads the seat straight out of the already-sanitized payload).
     */
    private onStarMessage(msg: NetMessage, fromSeat?: SeatId): void {
        // the rematch is agreed on at the end — a request can arrive before this
        // client's own end screen (battle playback speed is per player), so it
        // is kept whatever the phase
        if (msg.type === 'rematch' || msg.type === 'starRematch') {
            if (!this.disposed && this.star) this.onRematchMessage(msg, fromSeat);
            return;
        }
        // a player leaving after THEIR match ended — may arrive while we still
        // watch the final battle, so it is handled whatever the phase
        if (msg.type === 'farewell') {
            if (!this.disposed && this.star) this.onFarewell(msg, fromSeat);
            return;
        }
        if (this.disposed || this.matchOver || !this.star) return;
        const star = this.star;
        const isHost = star.role === 'host';
        if (this.onStartBarrierMessage(msg, fromSeat, isHost)) return;
        // a NaN counter would poison this seat's numbering for the rest of the match
        if (isHost && (msg.type === 'action' || msg.type === 'undo') && !isBuildMessage(msg)) {
            this.refuseRemote(fromSeat!, 'malformed message');
            return;
        }
        if (this.onSealMessage(msg, fromSeat)) return;
        if (!isHost && (msg.type === 'action' || msg.type === 'undo') && this.knownFromEnvelope(msg)) return;
        if (msg.type === 'action') {
            // host: stamp the CONNECTION's seat, never the sender's claim.
            // Relay happens AFTER dispatch (inside drainStarRemoteQueue), not
            // here — relaying before applying would read stale seatReady
            // state and could let a battle-start broadcast race ahead of
            // the very action that completed the last lock-in (see there).
            const seat = isHost ? fromSeat! : msg.action.seat!;
            const action = msg.action.seat === seat ? msg.action : { ...msg.action, seat };
            if (this.checkStarSeq(seat, msg.seq, isHost)) {
                if (isHost && this.holdBehindSeal(seat, { ...msg, action })) return;
                this.starRemoteQueue.push({ round: msg.round, seat, action, seq: msg.seq });
                this.drainStarRemoteQueue();
            }
        } else if (msg.type === 'undo') {
            const seat = isHost ? fromSeat! : (msg.seat ?? this.humanSeat);
            if (this.checkStarSeq(seat, msg.seq, isHost)) {
                if (isHost && this.holdBehindSeal(seat, msg)) return;
                this.starRemoteQueue.push({ round: msg.round, seat, undo: true, seq: msg.seq });
                this.drainStarRemoteQueue();
            }
        } else if (msg.type === 'debugLog') {
            // only a star guest ever sends this (the host ingests its own
            // events directly, never over the wire)
            if (isHost) this.debugLog.ingest(msg.events);
        } else if (msg.type === 'chat') {
            const now = performance.now();
            if (now - this.lastChatReceived < CHAT_COOLDOWN_MS * 0.5) return;
            this.lastChatReceived = now;
            const item: ChatItem =
                msg.item.kind === 'text'
                    ? { kind: 'text', text: String(msg.item.text).slice(0, CHAT_TEXT_LIMIT) }
                    : msg.item;
            // trust the CONNECTION's seat for an incoming guest message,
            // never the sender's own claimed name/role — without this a
            // guest could impersonate a different player, or claim
            // role:'system' to make its message look like an authoritative
            // host announcement (announceSystem is host-local only, never
            // legitimately relayed FROM a guest). A message that's already
            // been relayed BY the host (isHost false / fromSeat undefined
            // here) was already sanitized once, at the point the host first
            // received it — see the relay below.
            const from =
                isHost && fromSeat !== undefined
                    ? { name: this.seats[fromSeat]?.name ?? msg.from.name, role: 'player' as const }
                    : msg.from;
            if (from.role === 'system') {
                if (item.kind === 'text') this.hud.addSystemMessage(item.text);
            } else {
                this.hud.addChat(from.name, item, 'remote');
            }
            if (isHost && fromSeat !== undefined) {
                const relayed: NetMessage = { type: 'chat', item, from };
                star.hub.broadcast(relayed, fromSeat);
                this.mirrorToSpectators(relayed);
            }
        } else if (msg.type === 'speed') {
            const index = Game.SPEED_STEPS.indexOf(msg.multiplier);
            if (index >= 0) {
                this.speedIndex = index;
                this.hud.setSpeed(msg.multiplier);
            }
            if (isHost && fromSeat !== undefined) {
                star.hub.broadcast(msg, fromSeat);
                this.mirrorToSpectators(msg);
            }
        } else if (msg.type === 'battleEnd') {
            if (isHost && fromSeat !== undefined && msg.round === this.round) {
                if (msg.hash !== undefined) this.starBattleEndChecks.set(fromSeat, msg.hash);
                this.markStarBattleReady(fromSeat);
            }
        } else if (msg.type === 'starNextRound') {
            // the host only ever sends this from finishOrContinueAfterBattle,
            // AFTER its own sync barrier confirmed everyone agrees — so this
            // guest's own HP is now guaranteed correct too. Run the SAME
            // decision locally (finishMatch() vs. proceed) rather than
            // jumping straight to startBuildPhase(): this message doubles as
            // both outcomes' "go" signal (see finishOrContinueAfterBattle's
            // own doc comment on why the host doesn't precompute a verdict).
            // Clears suspended/the notice itself: the generic starSync
            // resume broadcast deliberately no-ops for "sim already null"
            // (see its own doc comment) so THIS is what actually unsuspends
            // for the battle-end checkpoint.
            if (!isHost && msg.round === this.round) {
                this.suspended = false;
                this.suspendDeadline = null;
                this.hud.hideNotice();
                this.finishOrContinueAfterBattle();
            }
        } else if (msg.type === 'starBattleStart') {
            if (!isHost && msg.round === this.round && this.phase === 'build') {
                this.checkSealCommitments(true);
                this.startBattlePhase();
            }
        } else if (msg.type === 'starCheck') {
            // trust the CONNECTION's seat, never the sender's claim — same
            // reasoning as onStarMessage's 'action' handling above. A guest
            // could otherwise send an arbitrary msg.seat and overwrite a
            // DIFFERENT seat's recorded hash, corrupting the N-way
            // desync-detection tally for a seat that isn't even the sender.
            if (isHost && fromSeat !== undefined && msg.round === this.round) {
                this.starChecks.set(fromSeat, msg.hash);
                this.starChecksCompared = this.verifyStarSyncBarrier(
                    this.starChecks,
                    this.starChecksExpectedSeats,
                    this.starChecksCompared,
                );
            }
        } else if (msg.type === 'starSync') {
            // host already applied this locally at the point it broadcast
            // it; every OTHER connected seat (ally, opponent, or the
            // reconnecting seat itself once it's back) reconciles here.
            // Round/phase mismatch means our own catch-up (matchCatchUp
            // for a reconnecting seat) hasn't reached this point yet, or a
            // stale/out-of-order message — either way, nothing to do.
            if (!isHost && msg.round === this.round && msg.phase === this.phase) {
                if (msg.suspended) {
                    this.suspended = true;
                    // silent (sync-barrier checkpoint): every participant
                    // self-suspends symmetrically, nothing to explain — flip
                    // the flag only, no countdown/modal (see NetMessage's
                    // 'starSync' doc comment on `silent`)
                    if (!msg.silent) {
                        this.suspendDeadline = performance.now() + STAR_RECONNECT_GRACE_MS;
                        this.lastSuspendNoticeSecond = -1;
                        this.pendingDropNames = msg.names;
                        this.showSuspendNotice();
                    }
                } else if (msg.phase === 'battle' && !this.sim) {
                    // the battle-end sync-barrier checkpoint (see
                    // endBattlePhase) also resumes through this same
                    // message, but by then every participant's own battle
                    // has ALREADY ended locally (sim already torn down) —
                    // nothing to reconcile here. Deliberately leave
                    // suspended/the notice untouched rather than clearing
                    // them now: that would let a stray tick() run against a
                    // null sim if it happens to land before the real "go"
                    // signal for this checkpoint (the separate
                    // 'starNextRound' message, handled by
                    // finishOrContinueAfterBattle) arrives.
                } else {
                    // reconcile to the exact target rather than just
                    // resuming wherever we happen to be — a seat that was
                    // already correctly paused at this same point no-ops
                    // here (fastForwardBattle's loop/the direct assignment
                    // both do nothing new); this only does real work for a
                    // seat that's behind. A seat that raced slightly AHEAD
                    // of the target before the pause message reached it
                    // (bounded by one network round-trip, not the multi-
                    // second gaps this was built to fix) stays ahead —
                    // accepted, not worth a full sim-rollback mechanism for.
                    if (msg.phase === 'battle') this.fastForwardBattle(msg.target);
                    else this.phaseRemaining = msg.target;
                    this.suspended = false;
                    this.suspendDeadline = null;
                    this.hud.hideNotice();
                }
            }
        } else if (msg.type === 'starResyncRequest') {
            // a guest's own seq tracking noticed a gap in what we relayed —
            // treat it exactly like that seat needing to reconnect (see
            // NetMessage's doc comment): pause everyone, resend full state.
            if (isHost && fromSeat !== undefined) this.beginStarSeatResync(fromSeat);
        } else if (msg.type === 'matchCatchUp' && msg.viewer.kind === 'seat') {
            // only reached here for a LIVE resync (seq gap or hash
            // mismatch) with the connection never actually dropping — a
            // real cold/in-session reconnect instead consumes this via its
            // own one-time read (beginStarGuestReconnect's fresh.once(), or
            // the main-menu cold-reconnect flow) before onStarMessage is
            // ever wired up to receive it, so there's no double-handling.
            // Phase 7: hand off for a full teardown-and-reconstruct rather
            // than patching this object in place — `star.session` here is
            // this SAME still-connected session (nothing dropped), reused
            // as-is by the replacement Game; the 'ready' ack is sent by
            // that replacement's own constructor once it's built.
            if (star.role === 'guest') {
                this.reportDesync('guest', { reason: 'resync' });
                this.onNeedsFullResync?.(star.session, msg);
            }
        } else if (msg.type === 'roster' && !isHost) {
            // guest-side only: the host is the only one that ever sends this
            // for a star match — the roster
            // case. Without the !isHost guard, a guest could send a forged
            // 'roster' here and have the HOST overwrite its own
            // this.seats[].controller bookkeeping from it, corrupting
            // downstream host-authoritative logic (forfeit decisions,
            // battle-readiness tallies) that trusts it as ground truth.
            this.receivedRoster = msg.entries;
            this.pushSpectatorBadge();
            // player entries come first, one per seat (see buildRoster) —
            // sync any controller change (a seat quitting mid-match, handed
            // to AI) so our own commander display doesn't go stale (see
            // takeOverSeatWithAi's doc comment on the bug this closes)
            let controllerChanged = false;
            for (let seat = 0; seat < this.seats.length; seat++) {
                const controller = msg.entries[seat]?.controller;
                const current = this.seats[seat];
                if (controller && current && current.controller !== controller) {
                    this.seats[seat] = { ...current, controller };
                    controllerChanged = true;
                }
            }
            if (controllerChanged) this.refreshCommanders();
        } else if (msg.type === 'spectateGrant') {
            // host only: ANY seat may grant/revoke live vision for its own
            // side — trust the CONNECTION-derived side (fromSeat), never
            // msg.seat itself; a guest's own claimed side is not proof of
            // which side it's actually on, same reasoning as onStarMessage's
            // 'action' handling above.
            if (!isHost || fromSeat === undefined || !this.spectatorHub) return;
            const side = star.hub.sideOf(fromSeat);
            this.spectatorHub.setSeatLive(msg.spectatorName, side, msg.grant);
        } else if (msg.type === 'ready') {
            // host only: a seat finished applying its matchCatchUp
            // catch-up. Two INDEPENDENT checks, not else-if: a seat can be
            // in both pendingStarSeats (real reconnect) AND pendingSyncSeats
            // (a sync-barrier resync) at once — e.g. a genuine drop
            // happening while a barrier-triggered resync for it was already
            // in flight — and each needs its own resolution/announcement.
            if (isHost && fromSeat !== undefined) {
                // its new Game is listening now: release what was held since the snapshot
                if (this.catchUpAgain.delete(fromSeat)) {
                    this.starSeatReconnected(fromSeat);
                    return;
                }
                if (star.role === 'host') {
                    const battleStart = this.releaseHeld(fromSeat);
                    star.hub.releaseSeat(fromSeat, (side) => !this.fogOfWar || this.starSideLocked(side));
                    this.sealStores.get(fromSeat)?.restartWait();
                    this.resendSealLock(fromSeat);
                    // only now: what was held above still belongs to the round before the battle
                    for (const held of battleStart) star.hub.send(fromSeat, held);
                }
                if (this.pendingStarSeats.has(fromSeat)) this.starSeatReady(fromSeat);
                if (this.pendingSyncSeats.has(fromSeat)) {
                    this.pendingSyncSeats.delete(fromSeat);
                    this.resumeIfAllClear();
                }
            }
        } else if (msg.type === 'quit') {
            // host: a guest explicitly quit (see voluntaryQuit) — decide
            // AI-takeover vs. forfeit (handleSeatQuit). Guest: this can only
            // be the host itself (a guest never receives another guest's
            // traffic directly — see this function's fromSeat doc comment),
            // meaning the whole match is ending; there is no host migration
            // to fall back to.
            if (isHost && fromSeat !== undefined) {
                this.handleSeatQuit(fromSeat);
            } else if (!isHost) {
                // Legacy host-quit broadcast (current hosts forfeit their
                // own side via starForfeit instead). Still show a result.
                this.presentMatchEnd(
                    this.playerHp <= 0 ? 'defeat' : this.enemyHp <= 0 ? 'victory' : 'draw',
                );
            }
        } else if (msg.type === 'starForfeit' && !isHost) {
            // host-only signal (see starForfeit's doc comment) — only ever
            // legitimately sent host->guests via a direct broadcast, never
            // guest->host, so a HOST receiving this on an incoming
            // connection is a forged message, not a real forfeit; guests
            // apply the same hp-zeroing + match-over check the forfeiting
            // host already ran locally
            const team = this.hostTeamAsLocal(msg.team);
            if (team === 'player') this.playerHp = 0;
            else this.enemyHp = 0;
            this.finishAfterForfeit(team);
        }
    }

    /**
     * Drains build actions from other seats. The seat already tells us exactly
     * which physical commander this is, so we just look up OUR OWN local team
     * for it and dispatch.
     *
     * Relay (host only — `relayStarBuildMessage` no-ops for a guest) always
     * happens AFTER the local dispatch, never before: relaying first would
     * read stale seatReady state and, on the action that completes the
     * last lock-in, could let `starBattleStart` race ahead of the very
     * action guests need before that broadcast means anything.
     */
    private drainStarRemoteQueue(): void {
        while (this.starRemoteQueue.length > 0) {
            const head = this.starRemoteQueue[0]!;
            if (head.round !== this.round || this.phase !== 'build') return;
            this.starRemoteQueue.shift();
            // a seat that has already locked in this round has nothing
            // legitimate left to send. This is the actual authority check
            // (not just the sender's own UI/dispatchPlayer gate): this is
            // where another seat's message actually gets applied to OUR
            // copy of the match, including on the star host validating a
            // guest — a modified client that kept sending actions after
            // lock-in gets rejected here regardless of what it sent. Safe
            // to check unconditionally: a legitimate endDeployment is what
            // SETS seatReady, so at the moment it's processed here it's
            // still false; only a message sent AFTER that (or a malicious
            // duplicate) is caught.
            if (this.seatReady[head.seat]) continue;
            if (head.undo) {
                this.dispatcher.undoLast(head.round, head.seat);
                // relay preserves the ORIGINATING seat's seq unchanged —
                // this is a forward, not a new origination
                this.relayStarBuildMessage(
                    { type: 'undo', round: head.round, seat: head.seat, seq: head.seq },
                    head.seat,
                );
            } else if (head.action) {
                const team = this.seats[head.seat]?.team;
                if (team) {
                    let resolved = { ...head.action, team, seat: head.seat };
                    if (this.star?.role === 'host') {
                        const accepted = this.acceptRemoteAction(resolved);
                        if (!accepted) continue;
                        resolved = accepted;
                    }
                    const now = Math.max(0, this.phaseBudgetSeconds() - this.phaseRemaining);
                    this.loggedTOverride = head.t === undefined ? null : Math.min(Math.max(0, head.t), now);
                    this.dispatcher.dispatch(resolved);
                    this.loggedTOverride = null;
                    this.relayStarBuildMessage(
                        { type: 'action', round: head.round, action: resolved, seq: head.seq },
                        head.seat,
                    );
                    // classic 1v1's dedicated 'starter' message triggers this
                    // same follow-up; star mode's chooseCard rides the normal
                    // action path instead, so it must trigger it here. AFTER
                    // relay, not before: maybeStartMatch's round-0 completion
                    // force-flushes every OTHER buffered pick (see its own
                    // doc comment) — if THIS pick is the one that completes
                    // the set, its own relay/buffer decision needs to already
                    // be made before that flush runs, or this exact pick gets
                    // buffered a moment after the flush already emptied
                    // everything and is never sent (repro: the last seat to
                    // pick leaves the others stuck "waiting for opponent").
                    if (resolved.kind === 'chooseCard') {
                        this.refreshShopHud();
                        this.syncSpecialities();
                        this.maybeStartMatch();
                    }
                }
            }
            this.syncRallyVisuals();
        }
    }

    /** Spectator-only queue+drain — see the doc comment on
     *  `wireSpectateSession` for why this is a deliberate copy of
     *  `drainStarRemoteQueue` rather than a reuse. No "already locked in"
     *  skip guard (a spectator never generates its own actions to send
     *  back, so there's nothing to defend against here) and no relay call
     *  (a spectator never forwards anything onward). */
    private drainSpectateQueue(): void {
        while (this.spectateQueue.length > 0) {
            const head = this.spectateQueue[0]!;
            if (head.round !== this.round || this.phase !== 'build') {
                const key = `${head.round}:${this.round}:${this.phase}`;
                if (this.lastSpectateBlockLog !== key) {
                    this.lastSpectateBlockLog = key;
                    this.debugLog.log('spectate.blocked', {
                        headRound: head.round,
                        headSeat: head.seat,
                        headKind: head.action?.kind,
                        myRound: this.round,
                        myPhase: this.phase,
                        queueLen: this.spectateQueue.length,
                    });
                }
                return;
            }
            this.spectateQueue.shift();
            if (head.undo) {
                this.dispatcher.undoLast(head.round, head.seat);
            } else if (head.action) {
                const team = this.seats[head.seat]?.team;
                if (team) {
                    const resolved = { ...head.action, team, seat: head.seat };
                    const ok = this.dispatcher.dispatch(resolved);
                    this.debugLog.log('spectate.dispatched', {
                        kind: head.action.kind,
                        seat: head.seat,
                        team,
                        round: head.round,
                        ok,
                    });
                    if (head.action.kind === 'chooseCard') {
                        this.refreshShopHud();
                        this.syncSpecialities();
                        this.maybeStartMatch();
                    }
                } else {
                    this.debugLog.log('spectate.noTeam', { seat: head.seat, seats: this.seats });
                }
            }
            this.syncRallyVisuals();
        }
    }

    /** draws n distinct cards from a pool with the given seeded stream */
    private draw<T>(pool: readonly T[], n: number, rng: () => number): T[] {
        const deck = [...pool];
        for (let i = deck.length - 1; i > 0; i--) {
            const j = Math.floor(rng() * (i + 1));
            [deck[i], deck[j]] = [deck[j]!, deck[i]!];
        }
        return deck.slice(0, n);
    }

    /** star host: what was refused from each seat, for diagnostics */
    private readonly refusedRemote: number[] = [];

    /** refused = ignored and counted: never a kick, never a held-up match */
    private refuseRemote(seat: SeatId, reason: string, kind?: string): void {
        this.refusedRemote[seat] = (this.refusedRemote[seat] ?? 0) + 1;
        this.debugLog.log('star.actionRefused', { seat, kind, reason });
        console.warn(`[star] refused from seat ${seat}: ${kind ?? 'message'} (${reason})`);
    }

    /**
     * Star host: the last look at a remote seat's action before it is applied —
     * its shape (actionCheck.ts), and that a picked card was really offered.
     */
    private acceptRemoteAction<A extends Action & { seat: SeatId }>(action: A): A | null {
        const seat = action.seat;
        const fault = remoteActionFault(action);
        if (fault) {
            this.refuseRemote(seat, fault, action.kind);
            return null;
        }
        if (action.kind === 'roundCard' && action.cardId !== null) {
            if (this.drawRoundOffer().some((c) => c.id === action.cardId)) return action;
            this.refuseRemote(seat, 'card not offered', action.kind);
            return null;
        }
        if (action.kind === 'chooseCard') {
            const hub = (this.star as Extract<StarRole, { role: 'host' }>).hub;
            const rng = mulberry32(seedFrom(this.seed, `cards-${hub.sideOf(seat)}`));
            const offer = this.starterOfferFor(action.team, rng, seat);
            if (offer.some((c) => c.id === action.cardId)) return action;
            this.refuseRemote(seat, 'specialist not offered', action.kind);
            // the match waits for every pick: take the first offered one instead — the
            // sender then differs from us, which the round-1 hash check resyncs
            return offer[0] ? { ...action, cardId: offer[0].id } : null;
        }
        return action;
    }

    // ---- sealed deployment (see sealedDeploy.ts) ---------------------------

    /** star match with a live host and fog; off everywhere else */
    private get sealingOn(): boolean {
        return !!this.settings.sealedDeploy && !!this.star && this.fogOfWar && !this.watching;
    }

    /** host: the seats whose actions arrive sealed — the humans facing us */
    private sealedSeats(): SeatId[] {
        if (!this.sealingOn || this.star?.role !== 'host') return [];
        const hub = this.star.hub;
        const ours = hub.sideOf(this.humanSeat);
        return this.seats.flatMap((s, seat) => (s.controller === 'human' && hub.sideOf(seat) !== ours ? [seat] : []));
    }

    /** host: what each of them sent and we have not applied yet */
    private readonly sealStores = new Map<SeatId, SealStore>();
    private sealArrivals = 0;
    /** host: public keys the allies facing us exchange through us */
    private readonly sealPublics = new Map<SeatId, string>();
    /** host: messages for a seat whose rebuilt Game is not listening yet */
    private readonly heldForSeat = new Map<SeatId, NetMessage[]>();
    /** host: seats whose rebuilt Game needs another catch-up as soon as it listens */
    private readonly catchUpAgain = new Set<SeatId>();
    /** host: our side's commitment of this round */
    private sealLock: ({ round: number; salt: string; asked: boolean } & SidePromise) | null = null;
    /** host: what opens our last commitment, once its battle has begun */
    private sealRevealed: { round: number; salt: string } | null = null;
    /** guest: the same from the host, by round */
    private readonly sealSalts = new Map<number, string>();
    /** this Game continues a match that runs (a reload, a resync) */
    private sealGoesOn = false;
    /** guest: this match's secrets, its own and its ally's */
    private sealSecrets: SealSecrets | null = null;
    private sealGreeted = false;
    /** guest: an ally's envelopes, until its secret or the cleartext is here */
    private allySealed: { seat: SeatId; env: SealedEnvelope }[] = [];

    private get guestSeals(): boolean {
        return this.sealingOn && this.star?.role === 'guest' && !this.star.session.hostless && this.side === 'b';
    }

    private mySecrets(): SealSecrets {
        return (this.sealSecrets ??= new SealSecrets(this.seed, this.humanSeat, !this.sealGoesOn));
    }

    private isAlly(seat: SeatId | undefined): seat is SeatId {
        return seat !== undefined && seat !== this.humanSeat && this.seats[seat]?.team === 'player';
    }

    private sealOutgoing(msg: BuildMessage): NetMessage {
        if (!this.guestSeals || msg.round < 1) return msg;
        const t = msg.type === 'action' ? this.dispatcher.serializable().at(-1)?.t : undefined;
        return { type: 'sealed', envelope: sealMessage(this.mySecrets().own, this.humanSeat, msg, t) };
    }

    /** the sealed-deployment messages; true = handled */
    private onSealMessage(msg: NetMessage, fromSeat?: SeatId): boolean {
        switch (msg.type) {
            case 'sealed':
            case 'sealKey':
            case 'sealReset':
            case 'sealHello':
            case 'sealShare':
                if (this.star?.role === 'guest') this.onSealFromHost(msg);
                else if (fromSeat !== undefined && this.sealedSeats().includes(fromSeat)) this.onSealFromGuest(msg, fromSeat);
                return true;
            case 'sealLock':
            case 'sealAsk':
            case 'sealReveal':
                if (this.star?.role === 'guest') this.onSealFromHost(msg);
                return true;
            default:
                return false;
        }
    }

    private onSealFromHost(msg: NetMessage): void {
        if (!this.guestSeals || this.star?.role !== 'guest') return;
        const session = this.star.session;
        // the host may be one round ahead, while we still watch the battle
        if (msg.type === 'sealLock' && (msg.round === this.round || msg.round === this.round + 1)) {
            if (isPromise(msg)) this.mySecrets().keepPromise(msg.round, { digest: msg.digest, box: msg.box });
        } else if (msg.type === 'sealAsk') {
            this.handOverKeys(msg.round);
        } else if (msg.type === 'sealReveal' && !this.sealSalts.has(msg.round)) {
            this.sealSalts.set(msg.round, msg.salt);
        } else if (msg.type === 'sealHello' && this.isAlly(msg.seat)) {
            const secrets = this.mySecrets();
            const known = secrets.ally(msg.seat);
            // the first key counts: a later one could be the host's own
            if (known && known.pub !== msg.pub) {
                this.debugLog.log('seal.allyKeyChanged', { seat: msg.seat });
                return;
            }
            this.greetAlly();
            const box = shareSecret(secrets.own, msg.pub, this.humanSeat);
            if (!box) return;
            if (!known) secrets.setAlly(msg.seat, { pub: msg.pub });
            session.send({ type: 'sealShare', to: msg.seat, box });
        } else if (msg.type === 'sealShare' && this.isAlly(msg.seat)) {
            const secrets = this.mySecrets();
            const known = secrets.ally(msg.seat);
            const secret = known && !known.secret ? openShare(secrets.own, known.pub, msg.seat, msg.box) : null;
            if (!known || !secret) return;
            secrets.setAlly(msg.seat, { ...known, secret });
            this.openAllySealed();
        } else if (msg.type === 'sealed' && this.isAlly(msg.seat)) {
            const env = msg.envelope;
            if (env.seq <= (this.lastSeqSeen[msg.seat] ?? 0) || !this.checkStarSeq(msg.seat, env.seq, false)) return;
            this.allySealed.push({ seat: msg.seat, env });
            this.openAllySealed();
        }
    }

    /** guest: only for the round being played, with our own deployment locked in and the host's side committed to its own */
    private handOverKeys(round: number): void {
        if (this.star?.role !== 'guest' || round !== this.round || this.phase !== 'build' || !this.seatReady[this.humanSeat]) return;
        const secrets = this.mySecrets();
        if (!secrets.hasPromise(round)) return;
        for (const { seat, key } of secrets.keys(round, this.humanSeat)) this.star.session.send({ type: 'sealKey', round, key, seat });
    }

    private openAllySealed(): void {
        this.allySealed = this.allySealed.filter(({ seat, env }) => {
            if (env.round < this.round) return false;
            const secret = this.mySecrets().ally(seat)?.secret;
            const open = secret ? openEnvelope(roundKey(secret, env.round), seat, env) : null;
            if (open) this.queueRemote(seat, open.msg, open.t);
            return !open;
        });
        this.drainStarRemoteQueue();
    }

    /** guest: the host's cleartext of something the ally's envelope already brought */
    private knownFromEnvelope(msg: BuildMessage): boolean {
        const seat = msg.type === 'action' ? msg.action.seat : msg.seat;
        if (!this.guestSeals || !this.isAlly(seat) || msg.seq > (this.lastSeqSeen[seat] ?? 0)) return false;
        const waiting = this.allySealed.findIndex((e) => e.seat === seat && e.env.seq === msg.seq);
        if (waiting >= 0) {
            this.allySealed.splice(waiting, 1);
            this.queueRemote(seat, msg);
            this.drainStarRemoteQueue();
        }
        return true;
    }

    private queueRemote(seat: SeatId, m: BuildMessage, t?: number): void {
        this.starRemoteQueue.push(
            m.type === 'action'
                ? { round: m.round, seat, action: { ...m.action, seat }, seq: m.seq, t }
                : { round: m.round, seat, undo: true, seq: m.seq },
        );
    }

    private onSealFromGuest(msg: NetMessage, seat: SeatId): void {
        if (msg.type === 'sealHello') {
            if (typeof msg.pub !== 'string' || msg.pub.length !== 64) return;
            this.sealPublics.set(seat, msg.pub);
            for (const ally of this.sealedSeats()) if (ally !== seat) this.sendWhenCaughtUp(ally, { type: 'sealHello', pub: msg.pub, seat });
            return;
        }
        if (msg.type === 'sealShare') {
            if (typeof msg.box !== 'string' || msg.box.length > 400) return;
            if (msg.to !== seat && this.sealedSeats().includes(msg.to)) this.sendWhenCaughtUp(msg.to, { ...msg, seat });
            return;
        }
        // one round ahead at most: further would park the store where no timer looks
        const round = msg.type === 'sealed' ? msg.envelope?.round : msg.type === 'sealKey' || msg.type === 'sealReset' ? msg.round : undefined;
        if (round === undefined || !Number.isInteger(round) || round < this.round) return;
        if (round > this.round + 1) {
            this.refuseRemote(seat, 'round out of reach');
            return;
        }
        if (msg.type === 'sealed') {
            const env = msg.envelope;
            // a number already used is a replay
            if (!Number.isInteger(env.seq) || env.seq <= (this.lastSeqSeen[seat] ?? 0)) {
                this.refuseRemote(seat, 'bad or repeated envelope');
                return;
            }
            this.lastSeqSeen[seat] = env.seq;
            if (this.sealStoreOf(seat).add(env, ++this.sealArrivals)) {
                for (const ally of this.sealedSeats()) if (ally !== seat) this.sendWhenCaughtUp(ally, { type: 'sealed', envelope: env, seat });
            } else this.refuseRemote(seat, 'envelope out of place');
        } else if (msg.type === 'sealKey') {
            const owner = msg.seat ?? seat;
            const store = owner === seat ? this.sealStoreOf(seat) : this.sealStores.get(owner);
            // an ally may hold this key while the envelopes never came: nothing to refuse
            if (store && !store.setKey(msg.round, msg.key, owner !== seat) && owner === seat) this.refuseRemote(seat, 'wrong deploy key');
        } else if (msg.type === 'sealReset') {
            this.resetSealedSeat(seat, msg.round);
        }
        this.releaseSealed();
    }

    private sealStoreOf(seat: SeatId): SealStore {
        let store = this.sealStores.get(seat);
        if (!store) this.sealStores.set(seat, (store = new SealStore(seat)));
        return store;
    }

    private sealLockedIn(seat: SeatId): boolean {
        const store = this.sealStores.get(seat);
        return !!store && store.round === this.round && store.locked;
    }

    /** a guest that lost its secret deploys this round again */
    private resetSealedSeat(seat: SeatId, round: number): void {
        const store = this.sealStores.get(seat);
        // our side is only relayed once theirs is applied here: before that it has seen nothing.
        // Nothing left to clear: its ally's key opened them meanwhile, and they count.
        if (round === this.round && store?.round === round && store.pending && !this.seatReady[seat]) {
            store.clear(round);
            // its ally has the lost actions on its board
            for (const ally of this.sealedSeats()) if (ally !== seat) this.beginStarSeatResync(ally);
        }
        // it waits for this second catch-up before it plays
        this.catchUpAgain.add(seat);
    }

    private sendWhenCaughtUp(seat: SeatId, msg: NetMessage): void {
        if (this.star?.role !== 'host') return;
        const held = this.heldForSeat.get(seat);
        if (held) held.push(msg);
        else this.star.hub.send(seat, msg);
    }

    /** host: a seat's rebuilt Game is listening; returns what must wait for the hub's own backlog */
    private releaseHeld(seat: SeatId): NetMessage[] {
        const held = this.heldForSeat.get(seat) ?? [];
        this.heldForSeat.delete(seat);
        const afterBacklog = (m: NetMessage): boolean => m.type === 'sealReveal' || m.type === 'starBattleStart';
        for (const msg of held) if (!afterBacklog(msg)) this.sendWhenCaughtUp(seat, msg);
        if (this.sealedSeats().includes(seat)) {
            for (const [ally, pub] of this.sealPublics) if (ally !== seat) this.sendWhenCaughtUp(seat, { type: 'sealHello', pub, seat: ally });
        }
        return held.filter(afterBacklog);
    }

    /** host: a cleartext message of a sealed seat that must queue behind its envelopes */
    private holdBehindSeal(seat: SeatId, msg: BuildMessage): boolean {
        const store = this.sealStores.get(seat);
        if (!store || !this.sealedSeats().includes(seat) || store.round !== msg.round || (!store.pending && !store.locked)) return false;
        if (!store.addPlain(msg, ++this.sealArrivals)) this.refuseRemote(seat, 'sent after lock-in', msg.type);
        this.releaseSealed();
        return true;
    }

    /** host: a player facing us left mid-deployment: what it placed counts, and its AI plays from the next round on */
    private closeSealedSeat(seat: SeatId): boolean {
        if (this.star?.role !== 'host' || this.round < 1 || this.sealedSeats().length === 0) return false;
        if (this.star.hub.sideOf(seat) === this.star.hub.sideOf(this.humanSeat)) return false;
        const store = this.sealStoreOf(seat);
        if (store.round !== this.round) store.clear(this.round);
        if (store.locked) return true;
        const seq = (this.seatSendSeq[seat] = (this.seatSendSeq[seat] ?? 0) + 1);
        this.lastSeqSeen[seat] = seq;
        store.addPlain({ type: 'action', round: this.round, seq, action: { kind: 'endDeployment', team: 'enemy', seat } }, ++this.sealArrivals);
        this.releaseSealed();
        return true;
    }

    /** host: opened messages join the ordinary queue (same checks, same relay), allies in the order they played */
    private releaseSealed(): void {
        const stores = [...this.sealStores.values()];
        for (;;) {
            const [first, next] = stores.filter((s) => s.pending).sort((a, b) => a.head! - b.head!);
            if (!first) break;
            const head = first.head;
            for (const { msg, t } of first.take(next?.head ?? Infinity)) this.queueRemote(first.seat, msg, t);
            if (first.isBroken) this.debugLog.log('seal.unreadable', { seat: first.seat, round: first.round });
            if (first.head === head) break;
        }
        this.drainStarRemoteQueue();
        this.askForKeys();
    }

    /** host: once our whole side is locked in, commit to it and ask for the keys */
    private syncSealLock(): void {
        const facing = this.sealedSeats();
        if (facing.length === 0 || this.hydrating || this.phase !== 'build' || this.round < 1 || this.sealLock?.round === this.round) return;
        const ours = seatIdsOf(this.seats, 'player');
        if (!ours.every((seat) => this.seatReady[seat])) return;
        const salt = randomHex(16);
        const moves = sideMoves(this.dispatcher.serializable(), ours, this.round);
        this.sealLock = { round: this.round, salt, asked: false, digest: sideDigest(salt, moves), box: sealSide(salt, moves) };
        for (const seat of facing) this.resendSealLock(seat);
        this.askForKeys();
    }

    /** host: both sides have locked in — only now may anybody's key go out */
    private askForKeys(): void {
        const lock = this.sealLock;
        if (!lock || lock.asked || lock.round !== this.round || this.phase !== 'build') return;
        if (!seatIdsOf(this.seats, 'enemy').every((seat) => this.seatReady[seat] || this.sealLockedIn(seat))) return;
        lock.asked = true;
        for (const seat of this.sealedSeats()) this.sendWhenCaughtUp(seat, { type: 'sealAsk', round: lock.round });
    }

    private resendSealLock(seat: SeatId): void {
        if (this.sealLock?.round !== this.round || !this.sealedSeats().includes(seat)) return;
        const { round, digest, box, asked } = this.sealLock;
        this.sendWhenCaughtUp(seat, { type: 'sealLock', round, digest, box });
        if (asked) this.sendWhenCaughtUp(seat, { type: 'sealAsk', round });
    }

    private revealSealLock(): void {
        if (this.sealLock?.round !== this.round) return;
        this.sealRevealed = { round: this.round, salt: this.sealLock.salt };
        for (const seat of this.sealedSeats()) this.sendWhenCaughtUp(seat, { type: 'sealReveal', ...this.sealRevealed });
    }

    /** guest: our public key, before anything we box for the ally */
    private greetAlly(): void {
        if (this.sealGreeted || this.star?.role !== 'guest') return;
        this.sealGreeted = true;
        if (this.seats.some((_, seat) => this.isAlly(seat))) this.star.session.send({ type: 'sealHello', pub: allyPublic(this.mySecrets().own) });
    }

    /** each frame: greet the ally, and never let a missing key hold the match (stopped while reconnecting) */
    private tickSeal(dtSeconds: number): void {
        if (this.suspended || this.matchOver || !this.sealingOn) return;
        if (this.guestSeals) this.greetAlly();
        if (this.phase !== 'build' || this.star?.role !== 'host') return;
        this.syncSealLock();
        this.askForKeys();
        if (this.sealLock?.round !== this.round || !this.sealLock.asked) return;
        for (const [seat, store] of this.sealStores) {
            if (store.round !== this.round) continue;
            const due = store.wait(dtSeconds);
            if (due === 'remind') for (const facing of this.sealedSeats()) this.sendWhenCaughtUp(facing, { type: 'sealAsk', round: this.round });
            else if (due === 'give-up') {
                this.refuseRemote(seat, 'deploy key never came');
                for (const { msg } of store.abandon()) this.queueRemote(seat, msg);
                this.releaseSealed();
            }
        }
    }

    /** guest: did the host's side play what it had committed to before reading our deployment?
     *  Every round whose battle has begun (or is about to), each one once. */
    private checkSealCommitments(starting = false): void {
        if (!this.guestSeals) return;
        const begun = starting || this.phase !== 'build' ? this.round : this.round - 1;
        const theirs = seatIdsOf(this.seats, 'enemy');
        for (const { round, promise } of this.mySecrets().takeUnchecked(begun)) {
            const salt = this.sealSalts.get(round);
            const moves = salt ? openSide(salt, promise) : null;
            if (salt && moves && sideDigest(salt, sideMoves(this.dispatcher.serializable(), theirs, round)) === promise.digest) {
                // they reached us at the lock-in: the replay shows them when they were made
                theirs.forEach((seat, i) => this.dispatcher.retime(round, seat, moves[i]!.map(({ t }) => t)));
                continue;
            }
            this.debugLog.log('seal.commitmentBroken', { round });
            console.warn(`[seal] round ${round}: the host's deployment is not the one it committed to`);
            this.mySecrets().markBroken(round);
        }
    }

    /** the padlock of a guest facing the host; nobody else has anything to hide from it */
    private get sealSign(): SealSign | null {
        if (this.star?.role !== 'guest' || this.star.session.hostless || this.side !== 'b' || this.watching || !this.fogOfWar) return null;
        if (!this.sealingOn) return 'open';
        return this.mySecrets().brokenRound ? 'broken' : 'sealed';
    }

    private sealCatchUp(seat: SeatId): { seal?: { round: number; entries: SealedEntry[] } } {
        if (!this.sealedSeats().includes(seat) || this.phase !== 'build') return {};
        const waiting = [...this.sealStores.values()].flatMap((s) => s.entries(this.round));
        return { seal: { round: this.round, entries: waiting.sort((a, b) => a.at - b.at).map((w) => w.entry) } };
    }

    /** guest rebuilt after a reconnect: its side's actions the host still holds sealed */
    private restoreSealed(seal: Extract<NetMessage, { type: 'matchCatchUp' }>['seal']): void {
        if (!seal || !this.guestSeals || this.star?.role !== 'guest') return;
        if (seal.round !== this.round || this.phase !== 'build') return;
        const secrets = this.mySecrets();
        const opened = seal.entries.map(({ seat, item }) => {
            if (!('box' in item)) return { seat, msg: item, t: undefined };
            const secret = seat === this.humanSeat ? secrets.own : secrets.ally(seat)?.secret;
            const open = secret ? openEnvelope(roundKey(secret, item.round), seat, item) : null;
            return open ? { seat, ...open } : { seat, env: item };
        });
        // secret lost (other device, cleared storage): all of our own or nothing
        const lost = opened.some((o) => 'env' in o && o.seat === this.humanSeat);
        if (lost) {
            this.suspended = true;
            this.star.session.send({ type: 'sealReset', round: seal.round });
        }
        for (const o of opened) {
            if (lost && o.seat === this.humanSeat) continue;
            if ('env' in o && o.env) this.allySealed.push({ seat: o.seat, env: o.env });
            else if (!o.msg) continue;
            else if (o.msg.type === 'undo') this.dispatcher.undoLast(o.msg.round, o.seat);
            else {
                this.loggedTOverride = o.t ?? null;
                this.dispatcher.dispatch({ ...o.msg.action, team: 'player', seat: o.seat });
                this.loggedTOverride = null;
            }
        }
    }

    private deploySeconds(): number {
        return secondsForRound(this.settings.buildTimeSeconds, this.round);
    }

    private battleSeconds(): number {
        return secondsForRound(this.settings.battleTimeSeconds, this.round);
    }

    private cardSeconds(): number {
        return secondsForRound(this.settings.cardTimeSeconds, this.round);
    }

    /** active build-phase budget (specialist / card pick / deploy) for the action clock */
    private phaseBudgetSeconds(): number {
        if (this.round === 0) {
            return secondsForRound(this.settings.specialistTimeSeconds, this.round);
        }
        if (this.awaitingCards) return this.cardSeconds();
        return this.deploySeconds();
    }

    /**
     * The between-round card offer: every SEAT gets its own independent
     * draw and picks for itself (own economy, own units/items/tactics) —
     * same per-seat model as the starter pick's extraAis already use, no
     * shared side-wide resource left here to race over. Runs on its own
     * dedicated card-pick clock (separate from the deploy clock); skipping
     * pays a small consolation instead (see showRoundOffer).
     */
    private offerRoundCards(): void {
        this.roundCardTaken.fill(false);

        const myOffer = this.drawRoundOffer();
        if (this.hydrating || this.watching || this.practiceRound !== null) {
            // no UI, no opponent hook — hydrating: the recorded actions
            // carry the picks and this is re-shown once rebuilt (see
            // hydrate()); watching: the replay log drives the pick
            // directly (tickReplayPlayback) and never needs showing at all
            this.pendingOffer = myOffer;
            return;
        }
        this.triggerExtraRoundCards();
        this.opponent.onRoundCards(this.drawRoundOffer());
        this.awaitingCards = true;
        // the last round's winner flies in first, then the cards (see showRoundCards): that time is on top
        this.phaseRemaining = this.cardSeconds() + this.hud.victorCelebrateLeftMs() / 1000;
        this.showRoundOffer(myOffer);
    }

    /** this round's cards: exactly the same for every seat, and however often they are drawn */
    private drawRoundOffer(): RoundCard[] {
        return roundCardAlgorithmById(this.settings.roundCardPreset).drawOffer(this.round, {
            types: this.types,
            prices: this.settings,
            rng: mulberry32(seedFrom(this.seed, `round-cards-${this.round}`)),
        });
    }

    /** every AI-controlled seat beyond the classic opponent also gets the
     *  round-card offer and picks for itself — mirrors triggerExtraStarters */
    private triggerExtraRoundCards(): void {
        for (const e of this.extraAis) {
            e.ai.onRoundCards(this.drawRoundOffer());
        }
    }

    private showRoundOffer(offer: RoundCard[], opts?: { duringIntro?: boolean }): void {
        if (this.introActive && !opts?.duringIntro) {
            this.pendingOffer = offer;
            this.deferredRoundOffer = true;
            this.awaitingCards = true;
            return;
        }
        this.hud.showRoundCards(
            offer,
            skipReward(this.round),
            (cardId) => {
                this.dispatchPlayer({ kind: 'roundCard', team: 'player', cardId });
                this.refreshShopHud(); // a unit from a card is unlocked
                this.awaitingCards = false;
                this.phaseRemaining = this.deploySeconds();
            },
            {
                ownedItemIds: this.ownedRunesForCardPreview(),
                forgePool: this.teamForgePool('player'),
                canAfford: (c) => this.economy.balance(this.humanSeat) >= c.cost,
            },
        );
    }

    /** bag + forge oven runes the player can still use for forging */
    private ownedRunesForCardPreview(): string[] {
        const bag = this.itemInventory[this.humanSeat] ?? [];
        const oven = this.forgeSlots.player
            .filter((s): s is ForgeSlot => !!s)
            .map((s) => s.itemId);
        return [...bag, ...oven];
    }

    /** tech-resolved stats plus army boosts, card speciality, and the pack's items */
    private resolvedStats(unit: Unit) {
        return this.resolveUnitStats(unit, {
            level: unit.level,
            ownedTechs:
                unit.team === 'horde'
                    ? komturTalents(unit.type.id)
                    : this.techTree.ownedFor(unit.seat, unit.type.id),
            items: unit.items,
            carrierItems: this.carrierOf(unit)?.items ?? [],
            attackTiers: this.boostState.attack[unit.seat] ?? 0,
            hpTiers: this.boostState.hp[unit.seat] ?? 0,
            rangeBoost: this.roundBoosts.range[unit.seat] ?? false,
            speedBoost: this.roundBoosts.speed[unit.seat] ?? false,
            hasTech: (s, t, id) => this.techTree.has(s, t, id),
        });
    }

    /** the carrier (UnitType.mount: the oliphant) whose basket this unit rides in */
    private carrierOf(unit: Unit): Unit | null {
        const host = unit.hostUnitId === null ? null : this.placement.unitById(unit.hostUnitId);
        return host?.type.mount ? host : null;
    }

    /**
     * Stats as the local viewer may know them — phase-start techs / items /
     * range boosts while deploy intel fog applies (so enemy mid-deploy range
     * upgrades do not enlarge the selection ring).
     */
    private resolvedStatsView(unit: Unit) {
        if (!this.placement.isIntelFogged(unit)) return this.resolvedStats(unit);
        const intel = this.placement.intelOf(unit);
        const building = this.intelBuildingSeat(unit);
        const owned = this.intelTechOwned(unit);
        const carrier = this.carrierOf(unit);
        return this.resolveUnitStats(unit, {
            level: intel?.level ?? unit.level,
            ownedTechs: owned,
            items: intel?.items ?? [],
            carrierItems: (carrier && this.placement.intelOf(carrier)?.items) ?? [],
            attackTiers: building.boostAttack,
            hpTiers: building.boostHp,
            rangeBoost: building.rangeBoost,
            speedBoost: building.speedBoost,
            hasTech: (_s, typeId, techId) =>
                typeId === unit.type.id
                    ? owned.has(techId)
                    : this.techTree.has(_s, typeId, techId),
        });
    }

    private resolveUnitStats(
        unit: Unit,
        opts: {
            level: number;
            ownedTechs: ReadonlySet<string>;
            items: readonly string[];
            /** the runes of the carrier it rides on (see carrierOf) */
            carrierItems: readonly string[];
            attackTiers: number;
            hpTiers: number;
            rangeBoost: boolean;
            speedBoost: boolean;
            hasTech: (seat: SeatId, typeId: string, techId: string) => boolean;
        },
    ) {
        const { team, type } = unit;
        // the horde owns no techs/boosts/speciality/items — plain base stats
        if (team === 'horde') {
            return {
                hp: type.hp,
                damage: type.damage,
                range: type.range,
                minRange: type.minRange ?? 0,
                speed: type.speed,
                attackInterval: type.attackInterval,
                projectileCount: Math.max(1, Math.floor(type.projectileCount ?? 1)),
                splashRadius: type.splashRadius ?? 0,
                buildingDamageMult: type.buildingDamageMult ?? 1,
                aimSpread: type.aimSpread,
                projectileScale: type.projectileScale,
                groundSizeMult: 1,
            };
        }
        const stats = TechTree.statsWithOwned(type, opts.ownedTechs, this.types);
        // a gate grown to its stone gatehouse
        const stoneGate = type.wall?.stoneGate;
        if (stoneGate && opts.level >= stoneGate.level) stats.hp *= stoneGate.hpFactor;
        const b = this.settings.boosts;
        if (opts.attackTiers > 0) stats.damage *= 1 + b.attackTiers[opts.attackTiers - 1]!;
        if (opts.hpTiers > 0) stats.hp *= 1 + b.hpTiers[opts.hpTiers - 1]!;
        const effects = this.starterCardOfSeat(unit.seat)?.effects;
        if (effects?.flyingBonus && effects.flyingBonus !== 0 && effectiveFlying(type, unit.seat, opts.hasTech, this.types) > 0) {
            stats.damage *= 1 + effects.flyingBonus;
            stats.hp *= 1 + effects.flyingBonus;
        }
        if (effects?.unitStatsBonus && !type.structure) {
            stats.damage *= 1 + effects.unitStatsBonus;
            stats.hp *= 1 + effects.unitStatsBonus;
        }
        for (const id of opts.items) {
            const mods = this.types.rune(id)?.mods;
            if (!mods) continue;
            stats.hp *= mods.hp ?? 1;
            stats.damage *= mods.damage ?? 1;
            stats.range *= mods.range ?? 1;
            stats.minRange *= mods.range ?? 1;
            stats.speed *= mods.speed ?? 1;
            stats.attackInterval *= mods.attackInterval ?? 1;
        }
        // a carrier's runes work for its crew too: attack, HP and range (its speed carries them anyway;
        // the shield rune: hasShieldHp)
        for (const id of opts.carrierItems) {
            const mods = this.types.rune(id)?.mods;
            if (!mods) continue;
            stats.hp *= mods.hp ?? 1;
            stats.damage *= mods.damage ?? 1;
            stats.range *= mods.range ?? 1;
            stats.minRange *= mods.range ?? 1;
        }
        const rb = this.settings.deploy;
        // flat, and after the item loop on purpose — a speed rune multiplies
        // the unit's own speed, not the commander's gift (same rule as the
        // one-round Vanguard boost below)
        // Flat speed only reaches things that already move. A type with
        // speed 0 is immobile BY DESIGN — a Stronghold archer bolted to his
        // battlement — and handing it +3 does not make it faster, it makes it
        // leave: he walks off the wall toward the enemy, still pinned at
        // battlement height, which is a man strolling through the air.
        const mobile = type.speed > 0;
        if (effects?.speedBonus && !type.structure && mobile) {
            stats.speed += effects.speedBonus;
        }
        if (opts.speedBoost && mobile) stats.speed += rb.speedBoost;
        if (opts.rangeBoost && type.projectileSpeed) stats.range += rb.rangeBoost;
        return stats;
    }

    /** Records the enemy's unequipped items/tactics at deployment-phase start. */
    private captureEnemyIntelSnapshot(): void {
        this.enemyIntelSnapshot = {
            items: this.hudViews.itemsForTeam('enemy'),
            tactics: this.hudViews.tacticsForTeam('enemy'),
            sellAbilityOwned: this.hudViews.sellAbilityOwnedForTeam('enemy'),
            targetMarks: this.targetMarksBy(new Set(seatIdsOf(this.seats, 'enemy'))),
        };
    }

    /**
     * Campaign (and post-lock-in): show live enemy deploy markers / inventory.
     * Practice / MP keep fog until the local seat locks deployment.
     */
    private revealEnemyDeployIntel(): boolean {
        return this.deployReady.player || this.rules.enemyIntel === 'visible' || isTutorial(this.settings);
    }

    private resetPlacedRallyRoute(routeId: number): void {
        if (!this.playerCanAct) return;
        this.cancelTacticPlacement();
        if (
            this.dispatchPlayer({
                kind: 'removeRallyRoute',
                team: 'player',
                routeId,
            })
        ) {
            this.syncRallyVisuals();
        }
    }

    private resetPlacedOilSpill(stampId: number): void {
        if (!this.playerCanAct) return;
        this.cancelTacticPlacement();
        if (
            this.dispatchPlayer({
                kind: 'removeOilSpill',
                team: 'player',
                stampId,
            })
        ) {
            this.syncTacticVisuals();
        }
    }

    private resetPlacedSpell(stampId: number): void {
        if (!this.playerCanAct) return;
        this.cancelTacticPlacement();
        if (this.dispatchPlayer({ kind: 'removeSpell', team: 'player', stampId })) {
            this.syncTacticVisuals();
        }
    }

    private groundAtLocal(
        x: number,
        y: number,
        margin = RALLY_ROUTE_RADIUS,
    ): { x: number; z: number } | null {
        const rect = this.pixiApp.canvas.getBoundingClientRect();
        const ground = screenToTerrain(this.rig, x, y, rect.width, rect.height);
        if (!ground) return null;
        return clampTacticPoint(ground.x, ground.z, this.map.halfW, this.map.halfH, margin);
    }

    private syncTacticVisuals(): void {
        // an armed tactic is "picked up": the pointer becomes the spell's own
        // icon (and its strip entry hides — see tacticsView)
        this.pixiApp.canvas.style.cursor = this.armedTactic
            ? iconCursorCss(this.types.tactic(this.armedTactic)?.icon ?? 'ui-unknown')
            : '';
        this.syncRallyVisuals();
        this.syncSpellVisuals();
        const pointer = this.placement.lastPointer;
        if (this.armedTactic === OIL_SPILL_ID && pointer) {
            const pos = this.groundAtLocal(pointer.x, pointer.y, OIL_SPILL_RADIUS);
            if (pos) {
                const start = this.tacticDraftStart ?? pos;
                const end = this.tacticDraftStart
                    ? clampTacticEnd(start.x, start.z, pos.x, pos.z)
                    : pos;
                this.oilVisuals.setDraft({
                    startX: quantizeWorld(start.x),
                    startZ: quantizeWorld(start.z),
                    endX: quantizeWorld(end.x),
                    endZ: quantizeWorld(end.z),
                    radius: OIL_SPILL_RADIUS,
                });
            } else {
                this.oilVisuals.setDraft(null);
            }
        } else {
            this.oilVisuals.setDraft(null);
        }
        this.oilVisuals.sync(this.oilField, 0, this.visibleOilStamps(), true);
    }

    private syncRallyVisuals(): void {
        this.rallyVisuals.sync(this.visibleRallyRoutes(), this.rallyDraft());
    }

    /** the rally route being laid, as far as it is set (the rest at the pointer) */
    private rallyDraft(): RallyDraft | null {
        const pointer = this.placement.lastPointer;
        let draft: RallyDraft | null = null;
        if (this.armedTactic === RALLY_ROUTE_ID && pointer) {
            const pos = this.groundAtLocal(pointer.x, pointer.y, RALLY_ROUTE_RADIUS);
            if (pos) {
                const maxSpan = this.types.tactic(RALLY_ROUTE_ID)?.maxSpan;
                if (this.tacticDraftStart && this.tacticDraftMid) {
                    const end = clampTacticEnd(
                        this.tacticDraftMid.x,
                        this.tacticDraftMid.z,
                        pos.x,
                        pos.z,
                        maxSpan,
                    );
                    draft = {
                        startX: this.tacticDraftStart.x,
                        startZ: this.tacticDraftStart.z,
                        midX: this.tacticDraftMid.x,
                        midZ: this.tacticDraftMid.z,
                        endX: end.x,
                        endZ: end.z,
                        mode: 'full',
                    };
                } else if (this.tacticDraftStart) {
                    const mid = clampTacticEnd(
                        this.tacticDraftStart.x,
                        this.tacticDraftStart.z,
                        pos.x,
                        pos.z,
                        maxSpan,
                    );
                    draft = {
                        startX: this.tacticDraftStart.x,
                        startZ: this.tacticDraftStart.z,
                        midX: mid.x,
                        midZ: mid.z,
                        endX: mid.x,
                        endZ: mid.z,
                        mode: 'start-mid',
                    };
                } else {
                    draft = {
                        startX: pos.x,
                        startZ: pos.z,
                        endX: pos.x,
                        endZ: pos.z,
                        mode: 'start-only',
                    };
                }
            }
        }
        return draft;
    }

    /**
     * Whom a rally route takes along, for the deployment to blink: the one being laid, else the
     * one whose tile in the spell strip is pointed at. By the battle's own rules
     * (BattleSim.assignRallyRoutes): every walking body of the side touching the start circle —
     * none still arriving from a flank, none a later route starting there takes.
     */
    private rallyMarks(): { x: number; z: number; radius: number; bodies: Group[] } | null {
        if (this.phase !== 'build' || this.hud.isUiHidden || !this.playerCanAct) return null;
        const draft = this.rallyDraft();
        const hovered = draft ? null : this.hud.hoveredRallyRoute();
        const route = hovered === null ? null : this.rallyRoutes.find((r) => r.id === hovered);
        const start = draft ?? route;
        if (!start) return null;
        const later = route ? this.rallyRoutes.filter((r) => r.team === 'player' && r.id > route.id) : [];
        const bodies: Group[] = [];
        for (const u of this.placement.allUnits()) {
            if (u.team !== 'player' || u.type.structure || u.type.extra || u.consumed || u.destroyed || u.pinnedY != null) continue;
            if (this.flankSpawnDue(u)) continue;
            const radius = u.type.collisionRadius;
            for (const m of u.members) {
                const x = u.world.x + m.home.x;
                const z = u.world.z + m.home.z;
                if (!rallyStartTakes(x, z, radius, start.startX, start.startZ)) continue;
                if (later.some((r) => rallyStartTakes(x, z, radius, r.startX, r.startZ))) continue;
                bodies.push(m.mesh);
            }
        }
        return { x: start.startX, z: start.startZ, radius: RALLY_ROUTE_RADIUS, bodies };
    }

    /** a pack standing on a flank, not yet arrived: it spawns slowly in the coming battle (once ever) */
    private flankSpawnDue(unit: Unit): boolean {
        return (
            !unit.flankSpawnDone &&
            !unit.summoned &&
            !unit.type.structure &&
            !unit.type.extra &&
            this.placement.isOnFlank(unit)
        );
    }

    /** the aim preview while a spell is armed + this round's placed markers */
    private syncSpellVisuals(): void {
        const pointer = this.placement.lastPointer;
        const armed = this.armedTactic ? this.types.tactic(this.armedTactic) : null;
        let draft: SpellDraft | null = null;
        if (
            armed &&
            usesSpellPlacement(armed) &&
            (armed.targeting === 'point' ||
                armed.targeting === 'two-point' ||
                armed.targeting === 'point-yaw') &&
            pointer &&
            this.playerCanAct
        ) {
            const radius = armed.radius ?? 0;
            const pos = this.groundAtLocal(pointer.x, pointer.y, radius);
            if (pos) {
                if (armed.targeting === 'point-yaw' && this.tacticDraftStart) {
                    // position locked — mouse aims yaw
                    const yaw = yawToward(
                        this.tacticDraftStart.x,
                        this.tacticDraftStart.z,
                        pos.x,
                        pos.z,
                    );
                    draft = {
                        tacticId: armed.id,
                        x: this.tacticDraftStart.x,
                        z: this.tacticDraftStart.z,
                        radius,
                        yaw,
                        blocked:
                            !!armed.respectsSafeZone &&
                            this.inSafeZone(
                                this.tacticDraftStart.x,
                                this.tacticDraftStart.z,
                                radius,
                            ),
                    };
                } else if (armed.targeting === 'two-point') {
                    const start = this.tacticDraftStart ?? pos;
                    const end = this.tacticDraftStart
                        ? clampTacticEnd(
                              start.x,
                              start.z,
                              pos.x,
                              pos.z,
                              armed.maxSpan,
                          )
                        : pos;
                    draft = {
                        tacticId: armed.id,
                        x: end.x,
                        z: end.z,
                        radius,
                        yaw: 0,
                        startX: start.x,
                        startZ: start.z,
                        blocked:
                            !!armed.respectsSafeZone &&
                            this.inSafeZone(end.x, end.z, radius),
                    };
                } else {
                    const hover = pos;
                    draft = {
                        tacticId: armed.id,
                        x: hover.x,
                        z: hover.z,
                        radius,
                        yaw: 0,
                        blocked:
                            !!armed.respectsSafeZone &&
                            this.inSafeZone(hover.x, hover.z, radius),
                    };
                }
            }
        }
        this.spellVisuals.sync(this.visibleSpellStamps(), draft);
        if (armed?.respectsSafeZone && this.playerCanAct) {
            this.spellVisuals.syncSafeZones(
                safeZoneDisks(this.placement.allUnits(), 'player', armed.radius ?? 0),
            );
        } else {
            this.spellVisuals.syncSafeZones([]);
        }
    }

    /** this round's spell markers: own always; enemy after lock-in (or live in Campaign) */
    private visibleSpellStamps(): readonly SpellStamp[] {
        // Deployment markers belong to deployment. The battle has its own three
        // layers (charge fills, active zone rings, safe-zone disks), all in
        // groups clearDeployMarkers() leaves alone, and battle start throws
        // these away on purpose. Without this gate that discard does not stick:
        // the round only ticks over in startBuildPhase, so every stamp still
        // matches `placedRound` through the whole post-battle beat, and any
        // stray sync — a right-click, Escape, gamepad B, all of which reach
        // cancelTacticPlacement — paints them straight back onto the board.
        if (this.phase !== 'build') return [];
        const revealEnemy = this.revealEnemyDeployIntel();
        return this.spellStamps.filter(
            (s) => s.placedRound === this.round && (s.team === 'player' || revealEnemy),
        );
    }

    /** own oil stamps always; opponent stamps after lock-in / battle (or live in Campaign) */
    private visibleOilStamps(): readonly OilStamp[] {
        const revealEnemy =
            this.phase === 'battle' ||
            this.revealEnemyDeployIntel();
        return this.oilStamps.filter((s) => s.team === 'player' || revealEnemy);
    }

    /** own routes always; opponent routes after lock-in / battle (or live in Campaign) */
    private visibleRallyRoutes(): readonly RallyRoute[] {
        const revealEnemy =
            this.phase === 'battle' ||
            this.revealEnemyDeployIntel();
        return this.rallyRoutes.filter(
            (r) => r.team === 'player' || revealEnemy,
        );
    }

    /** aborts in-progress tactic placement; returns true when something was cancelled */
    private cancelTacticPlacement(): boolean {
        clearAllHoverTips(); // placing (or dropping) a spell leaves no tip hanging
        const had =
            this.armedTactic !== null ||
            this.tacticDraftStart !== null ||
            this.tacticDraftMid !== null;
        this.armedTactic = null;
        this.armedTacticIndex = null;
        this.tacticDraftStart = null;
        this.tacticDraftMid = null;
        this.placement.inputLocked = false;
        // a cancel that cancelled nothing has nothing to repaint
        if (had) {
            this.syncTacticVisuals();
            this.tutorial?.sync2();
        }
        return had;
    }

    /** true inside the safe zone: circles around the ENEMY's base buildings */
    private inSafeZone(x: number, z: number, margin = 0): boolean {
        return pointInSafeZone(this.placement.allUnits(), 'player', x, z, margin);
    }

    /**
     * Builds the tactic's action from a resolved target. THE only per-tactic
     * part of the click flow — targeting, safe zone, drafts and disarming are
     * generic in {@link handleTacticGroundClick}.
     */
    private dispatchTacticUse(
        tacticId: string,
        target: {
            unit?: Unit;
            point?: { x: number; z: number };
            start?: { x: number; z: number };
            mid?: { x: number; z: number };
            end?: { x: number; z: number };
            yaw?: number;
        },
    ): boolean {
        switch (tacticId) {
            case SELL_UNIT_ID:
                return this.dispatchPlayer({
                    kind: 'sellUnit',
                    team: 'player',
                    unitId: target.unit!.id,
                });
            case MOVE_UNIT_ID:
                return this.dispatchPlayer({
                    kind: 'mobilizeUnit',
                    team: 'player',
                    unitId: target.unit!.id,
                });
            case TUTOR_ID:
                return this.dispatchPlayer({
                    kind: 'tutorUnit',
                    team: 'player',
                    unitId: target.unit!.id,
                });
            case RALLY_ROUTE_ID:
                return this.dispatchPlayer({
                    kind: 'placeRallyRoute',
                    team: 'player',
                    startX: target.start!.x,
                    startZ: target.start!.z,
                    midX: target.mid!.x,
                    midZ: target.mid!.z,
                    endX: target.end!.x,
                    endZ: target.end!.z,
                });
            case OIL_SPILL_ID:
                return this.dispatchPlayer({
                    kind: 'placeOilSpill',
                    team: 'player',
                    startX: quantizeWorld(target.start!.x),
                    startZ: quantizeWorld(target.start!.z),
                    endX: quantizeWorld(target.end!.x),
                    endZ: quantizeWorld(target.end!.z),
                });
            default: {
                // every battle spell AND acid (ground-hazard commit) share
                // the placeSpell action for placement/aim/cooldown tracking
                const tactic = this.types.tactic(tacticId);
                if (!tactic || !usesSpellPlacement(tactic)) return false;
                if (target.point) {
                    return this.dispatchPlayer({
                        kind: 'placeSpell',
                        team: 'player',
                        tacticId,
                        x: quantizeWorld(target.point.x),
                        z: quantizeWorld(target.point.z),
                        ...(target.yaw !== undefined ? { yaw: quantizeYaw(target.yaw) } : {}),
                    });
                }
                if (target.start && target.end) {
                    return this.dispatchPlayer({
                        kind: 'placeSpell',
                        team: 'player',
                        tacticId,
                        x: quantizeWorld(target.start.x),
                        z: quantizeWorld(target.start.z),
                        endX: quantizeWorld(target.end.x),
                        endZ: quantizeWorld(target.end.z),
                    });
                }
                return false;
            }
        }
    }

    /**
     * Which of my own packs an 'own-unit' tactic accepts. Move Pack is the
     * mirror of the drag rule: only packs the player may NOT currently move
     * (already-movable ones would waste the charge). Everything else follows
     * sell's rule — any pack of mine, or a building I bought (never a base building).
     */
    private canTargetOwnUnit(tacticId: string, unit: Unit): boolean {
        if (unit.seat !== this.humanSeat) return false;
        if (tacticId === MOVE_UNIT_ID) {
            return (
                (!unit.type.structure || !!unit.type.extra) &&
                !this.placement.canReposition(unit)
            );
        }
        if (tacticId === TUTOR_ID) {
            // mirrors the action guard: a maxed pack has nothing left to learn
            // and a full bar would waste the charge
            if (unit.type.structure || unit.level >= this.settings.leveling.maxLevel) return false;
            return (
                unit.xp <
                xpThresholdFor(unit.type, unit.level, this.settings.leveling)
            );
        }
        if (tacticId === SELL_UNIT_ID) {
            return this.dispatcher.saleValue(this.humanSeat, unit) !== null;
        }
        return !unit.type.structure;
    }

    /** swallows map clicks while a tactic is armed; targeting is data-driven */
    private handleTacticGroundClick(x: number, y: number): boolean {
        if (!this.playerCanAct || !this.armedTactic) return false;
        const tactic = this.types.tactic(this.armedTactic);
        if (!tactic) return false;

        if (tactic.targeting === 'own-unit') {
            const unit = this.placement.unitAtPoint(x, y);
            if (unit && this.canTargetOwnUnit(tactic.id, unit)) {
                if (this.dispatchTacticUse(tactic.id, { unit })) this.cancelTacticPlacement();
            }
            // anything else (enemy, structure, ground): stay armed, swallow the click
            return true;
        }

        const radius = tactic.radius ?? 0;
        let ground = this.groundAtLocal(x, y, radius);
        if (!ground) return true;

        if (tactic.targeting === 'point') {
            if (tactic.respectsSafeZone && this.inSafeZone(ground.x, ground.z, radius)) {
                return true; // blocked spot — stay armed so the player can re-aim
            }
            const snapped = this.tutorial?.summonPointClick(tactic.id, ground);
            if (snapped === 'miss') return true;
            if (snapped) ground = snapped;
            if (this.dispatchTacticUse(tactic.id, { point: ground })) {
                this.cancelTacticPlacement();
                this.tutorial?.sync2();
            }
            return true;
        }

        if (tactic.targeting === 'point-yaw') {
            // first click locks position; second click commits with mouse yaw
            if (!this.tacticDraftStart) {
                if (tactic.respectsSafeZone && this.inSafeZone(ground.x, ground.z, radius)) {
                    return true;
                }
                const snapped = this.tutorial?.hammerPointClick(ground);
                if (snapped === 'miss') return true;
                if (snapped) ground = snapped;
                this.tacticDraftStart = ground;
                this.syncTacticVisuals();
                return true;
            }
            const yaw = yawToward(
                this.tacticDraftStart.x,
                this.tacticDraftStart.z,
                ground.x,
                ground.z,
            );
            if (
                this.dispatchTacticUse(tactic.id, {
                    point: this.tacticDraftStart,
                    yaw,
                })
            ) {
                this.cancelTacticPlacement();
                this.tutorial?.sync4();
            }
            return true;
        }

        if (tactic.targeting === 'three-point') {
            // start → mid → end; each leg clamps to maxSpan
            if (tactic.respectsSafeZone && this.inSafeZone(ground.x, ground.z, radius)) {
                return true;
            }
            if (!this.tacticDraftStart) {
                this.tacticDraftStart = ground;
                this.syncTacticVisuals();
                return true;
            }
            if (!this.tacticDraftMid) {
                this.tacticDraftMid = clampTacticEnd(
                    this.tacticDraftStart.x,
                    this.tacticDraftStart.z,
                    ground.x,
                    ground.z,
                    tactic.maxSpan,
                );
                this.syncTacticVisuals();
                return true;
            }
            const end = clampTacticEnd(
                this.tacticDraftMid.x,
                this.tacticDraftMid.z,
                ground.x,
                ground.z,
                tactic.maxSpan,
            );
            if (
                this.dispatchTacticUse(tactic.id, {
                    start: this.tacticDraftStart,
                    mid: this.tacticDraftMid,
                    end,
                })
            ) {
                this.cancelTacticPlacement();
            }
            return true;
        }

        // two-point: first click drafts the start, second commits the capsule
        if (tactic.respectsSafeZone && this.inSafeZone(ground.x, ground.z, radius)) {
            return true; // blocked spot — stay armed so the player can re-aim
        }
        const guided = this.tutorial?.corridorClick(tactic.id, ground);
        if (guided === 'miss') return true;
        if (guided) {
            ground = guided;
        }
        if (!this.tacticDraftStart) {
            this.tacticDraftStart = ground;
            this.syncTacticVisuals();
            this.tutorial?.sync2();
            return true;
        }
        const end = clampTacticEnd(
            this.tacticDraftStart.x,
            this.tacticDraftStart.z,
            ground.x,
            ground.z,
            tactic.maxSpan,
        );
        if (this.dispatchTacticUse(tactic.id, { start: this.tacticDraftStart, end })) {
            this.cancelTacticPlacement();
            this.tutorial?.sync2();
        }
        return true;
    }

    /** true while an inventory item is armed and this pack can still take it */
    private canDropArmedItemOn(unit: Unit): boolean {
        if (!this.armedItem || !this.playerCanAct) return false;
        if (unit.seat !== this.humanSeat || unit.type.structure) return false;
        if (unit.items.length >= itemSlotLimit(unit.type)) return false;
        if (!this.types.rune(this.armedItem)) return false;
        if (this.tutorial && !this.tutorial.allowsItemDrop(unit, this.armedItem)) return false;
        return true;
    }

    /**
     * Armed rune: full item/forge slot strip (filled icons + empty drop rings)
     * over every valid 3D target — mirrors the details-pane slot row.
     */
    private armedItemWorldStrip(unit: Unit): readonly (string | null)[] | null {
        if (!this.armedItem || !this.playerCanAct || this.phase !== 'build') return null;
        if (this.canDropArmedItemOn(unit)) {
            const limit = itemSlotLimit(unit.type);
            const out: (string | null)[] = [];
            for (let i = 0; i < limit; i++) {
                out.push(unit.items[i] ?? null);
            }
            return out;
        }
        if (this.canDropForgeOn(unit)) {
            return this.forgeSlots.player!.map((s) => s?.itemId ?? null);
        }
        return null;
    }

    /** the old forge is on offer (the tutorials teach it) */
    private get fusingForge(): boolean {
        return FUSING_FORGE;
    }

    /** armed rune → shared Stronghold forge (any seat on this side) */
    private canDropForgeOn(unit: Unit): boolean {
        if (!this.armedItem || !this.playerCanAct) return false;
        if (!this.fusingForge || !hasAbility(unit.type, 'forge') || unit.team !== 'player') return false;
        if (!this.types.rune(this.armedItem)) return false;
        return forgeSeatCanInsert(this.forgeSlots.player, this.humanSeat, seatIdsOf(this.seats, 'player'));
    }

    /** press-drag release over the board — equip if the pack under the cursor is valid */
    private tryDropArmedItemAtClient(clientX: number, clientY: number): boolean {
        if (!this.armedItem || !this.playerCanAct) return false;
        const local = this.placement.clientToLocal(clientX, clientY);
        this.placement.setPointerFromClient(clientX, clientY);
        const unit = this.placement.unitAtPoint(local.x, local.y);
        if (!unit) return false;
        const previouslySelected = this.placement.selectedUnit;
        let ok = false;
        if (this.canDropForgeOn(unit)) ok = this.forgeInsertItem(this.armedItem);
        else if (this.canDropArmedItemOn(unit)) ok = this.applyItemTo(unit, this.armedItem);
        if (!ok) return false;
        // drop on another pack while details show a different one → close the panel
        if (previouslySelected && previouslySelected !== unit) this.placement.deselect();
        return true;
    }

    /** press-drag release — place the armed spell at the pointer (same as a map click) */
    private tryPlaceArmedTacticAtClient(clientX: number, clientY: number): void {
        if (!this.armedTactic || !this.playerCanAct) return;
        const local = this.placement.clientToLocal(clientX, clientY);
        this.placement.setPointerFromClient(clientX, clientY);
        this.handleTacticGroundClick(local.x, local.y);
    }

    /** drops one rune of my bag on another: the same kind becomes one, levels added */
    private fuseRunes(itemId: string, ontoId: string): void {
        const fused = fusedRuneId(itemId, ontoId);
        if (!fused || !this.playerCanAct || (this.tutorial && !this.tutorial.allowsFuse)) return;
        const bag = this.itemInventory[this.humanSeat]!;
        if (!this.dispatchPlayer({ kind: 'fuseRunes', team: 'player', itemId, ontoId })) return;
        // the one it landed on (its place shifts when the other lay before it: any equal one looks the same)
        this.hud.announceRunes([bag.indexOf(fused)], bag.length, bag.length, parseElementalId(itemId)!.level);
    }

    /** equips an inventory item onto a pack (dispatch + feedback burst) */
    private applyItemTo(unit: Unit, itemId: string): boolean {
        if (!this.playerCanAct || unit.seat !== this.humanSeat || unit.type.structure) return false;
        if (unit.items.length >= itemSlotLimit(unit.type) || !this.types.rune(itemId)) return false;
        if (this.tutorial && !this.tutorial.allowsItemDrop(unit, itemId)) return false;
        if (!this.dispatchPlayer({ kind: 'applyItem', team: 'player', unitId: unit.id, itemId })) {
            return false;
        }
        const bursts: SimEvent[] = unit.members.map((m) => ({
            kind: 'levelup',
            x: unit.world.x + m.home.x,
            y: unit.type.meshScale * 1.5,
            z: unit.world.z + m.home.z,
        }));
        this.particles.spawnFromEvents(bursts);
        audio.spawnFromEvents(bursts);
        return true;
    }

    /** returns a this-deploy rune from a pack to the bag (drag-off) */
    private removeItemFrom(unitId: number, itemId: string, slot: number): boolean {
        if (!this.playerCanAct) return false;
        const unit = this.placement.unitById(unitId);
        if (!unit || unit.seat !== this.humanSeat || unit.type.structure) return false;
        return this.dispatchPlayer({
            kind: 'removeItem',
            team: 'player',
            unitId,
            itemId,
            slot,
        });
    }

    /** slot a rune into the shared Stronghold forge */
    private forgeInsertItem(itemId: string): boolean {
        if (!this.playerCanAct || !this.types.rune(itemId)) return false;
        if (!forgeSeatCanInsert(this.forgeSlots.player, this.humanSeat, seatIdsOf(this.seats, 'player'))) return false;
        return this.dispatchPlayer({ kind: 'forgeInsert', team: 'player', itemId });
    }

    /** place several bag runes into the forge at once (empty-forge spell suggestion) */
    private forgeFillItems(itemIds: readonly string[]): boolean {
        if (!this.playerCanAct || itemIds.length === 0) return false;
        return this.dispatchPlayer({
            kind: 'forgeFill',
            team: 'player',
            itemIds: [...itemIds],
        });
    }

    /** drag/click a this-deploy forge rune back to the inserter's bag */
    private forgeRemoveItem(slot: number, itemId: string): boolean {
        if (!this.playerCanAct) return false;
        return this.dispatchPlayer({ kind: 'forgeRemove', team: 'player', itemId, slot });
    }

    /**
     * Start of deploy (after intel snapshot): resolve each side's oven → grant
     * the product to every seat on that side; refund unused runes; clear tray.
     * Forging is free — a matching tray always bakes (no pay-to-light step).
     */
    private burnForges(): void {
        if (this.round <= 1) return;
        for (const team of ['player', 'enemy'] as const) {
            const oven = this.forgeSlots[team]!;
            const pool = this.teamForgePool(team);
            const result = resolveForge(this.types, oven, pool);
            if (result.product?.kind === 'tactic') {
                for (const seat of seatIdsOf(this.seats, team)) {
                    this.tacticInventory[seat]!.push(result.product.id);
                }
            } else if (result.product?.kind === 'item') {
                for (const seat of seatIdsOf(this.seats, team)) {
                    this.itemInventory[seat]!.push(result.product.id);
                }
            }
            for (const { itemId, seat } of result.refunds) {
                this.itemInventory[seat]!.push(itemId);
            }
            this.forgeLitBy[team] = null;
            this.forgeSlots[team] = emptyForgeSlots(
                forgeTeamCapacity(seatIdsOf(this.seats, team).length),
            );
        }
    }

    /** the side has a building with the rune works (not in the tutorials: their lessons deal the runes) */
    private hasRuneWorks(team: Team): boolean {
        if (this.tutorial && !this.tutorial.allowsRuneWorks) return false;
        return this.placement.allUnits().some((u) => u.team === team && hasAbility(u.type, 'runeWorks'));
    }

    /** the side has a building with the commander's spells (the Stronghold, a Siege's Tent); tutorials set their own */
    private hasSpellForge(team: Team): boolean {
        return !!this.tutorial || this.placement.allUnits().some((u) => u.team === team && hasAbility(u.type, 'forgeSpells'));
    }

    /**
     * Start of deploy: every slot's rune, as chosen last round, into its seat's
     * bag. Never in the action log, so it runs while hydrating too.
     */
    private deliverRunes(): void {
        if (this.round <= 1) return;
        for (const team of ['player', 'enemy'] as const) {
            if (!this.hasRuneWorks(team)) continue;
            for (const seat of seatIdsOf(this.seats, team)) {
                this.itemInventory[seat]!.push(...this.runeWorks.picks[seat]!.slice(0, this.runeWorks.slots[seat]!).map((id) => this.forgedRuneId(seat, id)));
            }
        }
    }

    /** what a slot set to this rune makes: the rune at the works' level, higher still by a commander's forgeLevelBonus */
    /** what the works make of rune `id`: at its level now, or at `level` (a foe's, as last seen) */
    private forgedRuneId(seat: SeatId, id: string, level?: number): string {
        let out = id;
        const up = (level ?? this.runeWorks.levels[seat] ?? 1) - 1 + (this.starterCardOfSeat(seat)?.effects?.forgeLevelBonus ?? 0);
        for (let n = up; n > 0; n--) out = nextLevelId(out) ?? out;
        return out;
    }

    /** union of forge spells unlocked by specialists on this side */
    private teamForgePool(team: Team): string[] {
        return unionForgeSpellPools(
            ...seatIdsOf(this.seats, team).map(
                (seat) => this.starterCardOfSeat(seat)?.forgeSpells,
            ),
        );
    }

    /**
     * The seats a building works for: a side's shared Stronghold / Tent serves every seat of the
     * side that has no such building of its own (team modes: one per side, the first seat's).
     */
    private seatsServedBy(unit: Unit, ability: 'forgeSpells' | 'runeWorks'): SeatId[] {
        if (unit.team === 'horde') return [unit.seat];
        const units = this.placement.allUnits();
        return seatIdsOf(this.seats, unit.team).filter(
            (seat) =>
                seat === unit.seat ||
                !units.some((o) => o.seat === seat && o.team === unit.team && !o.destroyed && hasAbility(o.type, ability)),
        );
    }

    /** the runes in the making at this Stronghold, delivered at the next deployment (see {@link deliverRunes}) */
    private runesInTheMaking(unit: Unit): string[] {
        if (this.tutorial || unit.destroyed || unit.team === 'horde' || !hasAbility(unit.type, 'runeWorks')) return [];
        return this.seatsServedBy(unit, 'runeWorks').flatMap((seat) =>
            (this.runeWorks.picks[seat] ?? []).slice(0, this.runeWorks.slots[seat] ?? 0).map((id) => this.forgedRuneId(seat, id)),
        );
    }

    /**
     * The commander spells charging at this Stronghold (bought this round, usable
     * next), as icons — only what the viewer may know: the other side's purchase
     * stays hidden through the deployment it was made in, like any purchase.
     */
    private spellForgingIcons(unit: Unit): readonly string[] {
        if (!hasAbility(unit.type, 'forgeSpells') || unit.destroyed) return [];
        if (this.phase === 'build' && this.placement.isIntelFogged(unit)) return [];
        const seats = this.seatsServedBy(unit, 'forgeSpells');
        // asked every frame, and each count walks the match's whole action log: kept until the log,
        // the round or the seats served change (idea from PR #4, Gadgetroch)
        const key = `${this.dispatcher.revision}|${this.round}|${seats.join(',')}`;
        const kept = this.forgingIconsCache.get(unit);
        if (kept && kept.key === key) return kept.icons;
        const icons: string[] = [];
        for (const tactic of this.types.tactics) {
            let n = 0;
            for (const seat of seats) n += this.dispatcher.chargingSpells(seat, tactic.id, this.round);
            for (let i = 0; i < n; i++) icons.push(tactic.icon);
        }
        this.forgingIconsCache.set(unit, { key, icons });
        return icons;
    }
    private readonly forgingIconsCache = new WeakMap<Unit, { key: string; icons: readonly string[] }>();

    /**
     * World strip over the Stronghold: the runes in the making and the commander spells
     * charging there (in the battle too, that is when the other side first sees them), then
     * the oven's predicted bake product (deploy only; battle = sparks).
     */
    private forgeWorldBadges(
        unit: Unit,
    ): {
        runes: string[];
        spellIcon: string | null;
        spellIcons?: string[];
        productItemId?: string | null;
    } | null {
        const charging = this.spellForgingIcons(unit);
        const product = this.forgeProductBadge(unit);
        // (the other side's choice stays hidden through the deployment, like its spells)
        const hidden = this.phase === 'build' && this.placement.isIntelFogged(unit);
        const runes = (hidden ? [] : this.runesInTheMaking(unit)).flatMap((id) => this.types.rune(id)?.icon ?? []);
        if (charging.length === 0 && runes.length === 0) return product;
        return {
            runes,
            spellIcon: null,
            // (a copy: the kept list must not be handed on to be changed)
            spellIcons: product?.spellIcon ? [...charging, product.spellIcon] : [...charging],
            productItemId: product?.productItemId ?? null,
        };
    }

    /** the oven's predicted bake product over a forge building (deploy only) */
    private forgeProductBadge(
        unit: Unit,
    ): { runes: string[]; spellIcon: string | null; productItemId?: string | null } | null {
        if (!this.fusingForge || !hasAbility(unit.type, 'forge')) return null;
        // battle: chimney sparks only — spell badge is deploy intel / loading UI
        if (this.phase !== 'build') return null;
        const team: Team = unit.team === 'horde' ? 'player' : unit.team;
        const fogged = this.placement.isIntelFogged(unit);
        const snapIds =
            fogged && this.buildingIntelSnapshot
                ? this.buildingIntelSnapshot.forge[team]
                : null;
        const slots: (ForgeSlot | null)[] = snapIds
            ? snapIds.map((id) => (id ? { itemId: id, seat: -1 as SeatId, round: -1 } : null))
            : this.forgeSlots[team]!;
        let filled = false;
        for (const s of slots) {
            if (s) {
                filled = true;
                break;
            }
        }
        if (!filled) return null;
        const result = resolveForge(this.types, slots, this.teamForgePool(team));
        const info = result.product
            ? (result.product.kind === 'tactic'
                  ? this.types.tactic(result.product.id)
                  : this.types.rune(result.product.id))
            : null;
        const spellIcon = info?.icon ?? null;
        if (!spellIcon) return null;
        return {
            runes: [],
            spellIcon,
            productItemId:
                result.product?.kind === 'item' ? result.product.id : null,
        };
    }

    /**
     * Units with their own chimneys this frame (ForgeFx.updateUnitStacks): in battle the
     * living actors, otherwise the placed units' members — not an enemy the intel fog hides.
     */
    private unitStacks(): { key: string; mesh: Object3D; typeId: string; firing: boolean }[] {
        const out: { key: string; mesh: Object3D; typeId: string; firing: boolean }[] = [];
        const chimneyed = (typeId: string): boolean => (instancedSkinOf(typeId)?.smokes?.length ?? 0) > 0;
        if (this.phase === 'battle' && this.sim) {
            for (const a of this.sim.actors) {
                const typeId = a.unit.type.modelId ?? a.unit.type.id;
                if (!a.alive || !chimneyed(typeId)) continue;
                out.push({ key: `a${a.index}`, mesh: a.mesh, typeId, firing: a.flameStart >= 0 });
            }
            return out;
        }
        for (const unit of this.placement.allUnits()) {
            const typeId = unit.type.modelId ?? unit.type.id;
            if (unit.destroyed || !chimneyed(typeId) || this.placement.isIntelFogged(unit)) continue;
            unit.members.forEach((m, i) => out.push({ key: `u${unit.id}.${i}`, mesh: m.mesh, typeId, firing: false }));
        }
        return out;
    }

    /**
     * A shooter carrying an element by its rune (UnitType.breath, not a flamethrower: those lick
     * at the mouth already) shows it on its weapon all the time — at its AttackNode (the bow, the
     * bolt, the stone in the bucket): little flames, ice crystals, acid fumes, crackling bolts.
     * Render-only; on the board as in battle.
     */
    private runeIdleFx(dt: number): void {
        if (dt <= 0) return;
        const now = this.sim?.renderElapsed ?? 0;
        // in a battle the living ones (a fallen one's weapon goes out); on the board every member
        const battle = this.phase === 'battle' && this.sim;
        const shooters: { unit: Unit; mesh: Object3D }[] = [];
        if (battle) {
            for (const a of this.sim!.actors) if (a.alive && a.unit.type.breath && !a.unit.type.flame) shooters.push({ unit: a.unit, mesh: a.mesh });
        } else {
            for (const unit of this.placement.allUnits()) {
                if (!unit.type.breath || unit.type.flame) continue;
                for (const m of unit.members) shooters.push({ unit, mesh: m.mesh });
            }
        }
        for (const { unit, mesh } of shooters) {
            const t = unit.type;
            const el = breathElement(t, unit.items);
            if (!el || el === 'heat') continue;
            const rate = el === 'fire' ? RUNE_IDLE_FIRE_PER_S : el === 'hex' ? RUNE_IDLE_HEX_PER_S : RUNE_IDLE_PER_S;
            const skin = instancedSkinOf(t.modelId ?? t.id);
            const local = getUnitAttackNodeLocal(t.modelId ?? t.id);
            {
                if (!mesh.visible) continue;
                let acc = (this.runeIdleAcc.get(mesh) ?? Math.random()) + rate * dt;
                if (acc < 1) {
                    this.runeIdleAcc.set(mesh, acc);
                    continue;
                }
                // where its weapon is: the skinned model's AttackNode as posed, else the authored one
                const at = this.runeIdleAt;
                if (!(skin && instancedSkinAttackWorld(mesh, skin, at))) {
                    mesh.updateWorldMatrix(true, false);
                    if (local) at.set(local.x, local.y, local.z);
                    else at.set(0, getUnitVisualHeight(t.modelId ?? t.id) * 0.6, 0);
                    mesh.localToWorld(at);
                }
                // a burning stone already has its flames in the bucket in battle (FireFx)
                const bucketFire = el === 'fire' && this.phase === 'battle' && !!skin && t.projectileStyle === 'stone';
                while (acc >= 1) {
                    acc -= 1;
                    if (bucketFire) continue;
                    const jx = (Math.random() - 0.5) * 0.5;
                    const jz = (Math.random() - 0.5) * 0.5;
                    if (el === 'fire') this.fireFx.idleFlame(at.x + jx, at.y - 0.2, at.z + jz, 0.9, 0.3);
                    else if (el === 'frost') this.iceTrailFx.emit(at.x + jx, at.y, at.z + jz, (Math.random() - 0.5) * 1.2, 0.6 + Math.random() * 1.2, (Math.random() - 0.5) * 1.2, 0.18 + Math.random() * 0.14, 0.55);
                    else if (el === 'acid') this.acidFx.puff(at.x + jx, at.y, at.z + jz, 0.4);
                    else {
                        const l = 0.8 + Math.random() * 1.2;
                        this.cloudFx.arc(at.x, at.y, at.z, at.x + (Math.random() - 0.5) * l * 1.4, at.y + (Math.random() - 0.3) * l, at.z + (Math.random() - 0.5) * l * 1.4, 0.4, now);
                    }
                }
                this.runeIdleAcc.set(mesh, acc);
            }
        }
    }

    /**
     * Chimney sparks while a Stronghold makes runes, or its oven holds a recipe that will bake.
     * Respects intel fog so enemy oven state isn't leaked (that it makes runes at all is no secret).
     */
    private updateForgeFx(dt: number): void {
        const targets: { unit: Unit; mode: ReturnType<typeof forgeGlowMode> }[] = [];
        for (const unit of this.placement.allUnits()) {
            if (!hasAbility(unit.type, 'forge') || unit.destroyed) continue;
            const team: Team = unit.team === 'horde' ? 'player' : unit.team;
            const fogged = this.placement.isIntelFogged(unit);
            const snapIds =
                fogged && this.buildingIntelSnapshot
                    ? this.buildingIntelSnapshot.forge[team]
                    : null;
            const oven: (ForgeSlot | null)[] = snapIds
                ? snapIds.map((id) =>
                      id ? { itemId: id, seat: -1 as SeatId, round: -1 } : null,
                  )
                : this.forgeSlots[team]!;
            const willBake = !!resolveForge(this.types, oven, this.teamForgePool(team)).product;
            targets.push({
                unit,
                mode: forgeGlowMode(willBake || this.runesInTheMaking(unit).length > 0),
            });
        }
        this.forgeFx.update(dt, this.time, targets, this.scene);
        // the Stronghold's magic plume while a commander spell charges there
        const forging = this.placement
            .allUnits()
            .filter((u) => hasAbility(u.type, 'forgeSpells') && this.spellForgingIcons(u).length > 0);
        this.garrisonFx.update(dt, forging, this.scene);
    }

    /** The players' flags on their buildings. */
    private updateStrongholdFlags(): void {
        // Rooftop commander decoration is off for now — all five pads are
        // archer slots. Re-enable later when the commander returns as a unit.
        this.strongholdCommanders.sync([], () => null, false);
        this.strongholdFlags.update(this.time, this.placement.allUnits(), this.seats, this.scene, this.sim?.actors);
    }

    /**
     * Pink octahedron beacons over forest-ring horde packs while they wait /
     * march in. Cleared once `marchIn` ends (on-board combat). During battle,
     * follow living actor centroids — `unit.world` stays at the spawn point.
     */
    private updateHordeMarkers(): void {
        if (this.hud.isUiHidden) {
            this.hordeMarkers.clear();
            return;
        }
        // One marker per approaching army, not per pack: the wave comes from
        // two camps (see hordeCampSpots), so the board shows two icons — the
        // side a pack walks in on is the sign of its x, which holds until it
        // reaches the middle.
        const sides = new Map<number, { x: number; z: number; n: number; top: number }>();
        // how far a pack's own mesh reaches over the ground it stands on —
        // the icon floats just above that (see HordeMarkers' MARKER_CLEARANCE)
        const packTop = (unit: Unit) =>
            getUnitVisualHeight(unit.type.modelId ?? unit.type.id) * unit.visualHeightScale();
        const add = (x: number, z: number, top: number) => {
            const key = x < 0 ? -1 : 1;
            let s = sides.get(key);
            if (!s) {
                s = { x: 0, z: 0, n: 0, top: 0 };
                sides.set(key, s);
            }
            s.x += x;
            s.z += z;
            s.top = Math.max(s.top, top);
            s.n++;
        };
        if (this.phase === 'battle' && this.sim) {
            for (const a of this.sim.actors) {
                if (!a.alive || a.unit.team !== 'horde' || !a.unit.marchIn) continue;
                add(a.rx, a.rz, a.altitude + packTop(a.unit));
            }
        } else {
            for (const unit of this.placement.allUnits()) {
                if (unit.team !== 'horde' || !unit.marchIn || unit.destroyed) continue;
                add(unit.world.x, unit.world.z, Math.max(0, unit.memberBaseY()) + packTop(unit));
            }
        }
        const spots: HordeMarkerSpot[] = [];
        for (const [key, s] of sides) {
            if (s.n <= 0) continue;
            // seed only sets the bob phase — the two sides shouldn't bob in lockstep
            spots.push({ x: s.x / s.n, z: s.z / s.n, seed: key > 0 ? 1 : 2, top: s.top });
        }
        this.hordeMarkers.update(
            this.time,
            spots,
            this.rig.camera,
            this.pixiApp.screen.width,
            this.pixiApp.screen.height,
            this.map.halfW,
            this.map.halfH,
        );
    }

    /** a pack whose next level can be bought (XP banked, below max, build phase) */
    private canLevel(unit: Unit): boolean {
        return this.playerCanAct && this.packUpgradeReady(unit, unit.level, unit.xp);
    }

    /** XP banked for the next level at a given veterancy (no phase / team gates) */
    private packUpgradeReady(unit: Unit, level: number, xp: number): boolean {
        return (
            !unit.type.structure &&
            level < this.settings.leveling.maxLevel &&
            xp >= xpThresholdFor(unit.type, level, this.settings.leveling)
        );
    }

    /** the player's ready-to-level packs of one kind, in deterministic id order */
    private levelablePacksOf(type: UnitType): Unit[] {
        return this.placement
            .allUnits()
            .filter((u) => u.seat === this.humanSeat && u.type.id === type.id && this.canLevel(u))
            .sort((a, b) => a.id - b.id);
    }

    /** every ready-to-level pack on the field, any unit type */
    private allLevelablePacks(): Unit[] {
        return this.placement
            .allUnits()
            .filter((u) => u.seat === this.humanSeat && this.canLevel(u))
            .sort((a, b) => a.id - b.id);
    }

    /** the bottom-right shortcut: total cost/count for all ready packs */
    private globalLevelUpInfo(): { count: number; cost: number; affordable: boolean } | null {
        return this.levelSumOf(this.allLevelablePacks());
    }

    /** my ready-to-level units posted on this one (tower, Stronghold, wall, oliphant) */
    private levelablePostedOn(host: Unit): Unit[] {
        return this.allLevelablePacks().filter((u) => u.hostUnitId === host.id);
    }

    /** one level for each of these packs: how many, the price together */
    private levelSumOf(packs: readonly Unit[]): { count: number; cost: number; affordable: boolean } | null {
        if (packs.length === 0) return null;
        const cost = packs.reduce(
            (sum, u) => sum + levelCost(u.type, this.settings.leveling),
            0,
        );
        return {
            count: packs.length,
            cost,
            affordable: this.economy.balance(this.humanSeat) >= cost,
        };
    }

    /** the panel's level-up offer, with a "level all" when several packs of the kind are ready */
    private levelUpInfo(
        u: Unit,
        lv: { xp: number; xpNext: number },
    ): SelectionInfo['levelUp'] {
        if (u.seat !== this.humanSeat || !this.playerCanAct || u.type.structure || lv.xpNext < 0) {
            return undefined;
        }
        const cost = levelCost(u.type, this.settings.leveling);
        const readyPacks = this.levelablePacksOf(u.type);
        return {
            cost,
            ready: lv.xp >= lv.xpNext,
            affordable: this.economy.balance(this.humanSeat) >= cost,
            all:
                readyPacks.length >= 2
                    ? (this.levelSumOf(readyPacks) ?? undefined) // (packs of several sizes: each at its own price)
                    : undefined,
        };
    }

    private buyLevelFor(unit: Unit): boolean {
        if (!this.dispatchPlayer({ kind: 'buyLevel', team: 'player', unitId: unit.id })) {
            return false;
        }
        const bursts: SimEvent[] = unit.members.map((m) => ({
            kind: 'levelup',
            x: unit.world.x + m.home.x,
            y: unit.type.meshScale * 1.5,
            z: unit.world.z + m.home.z,
        }));
        this.particles.spawnFromEvents(bursts);
        audio.spawnFromEvents(bursts);
        return true;
    }

    /** Level several packs in one action so Undo reverts the whole batch. */
    private buyLevelsFor(units: readonly Unit[]): boolean {
        if (units.length === 0) return false;
        if (units.length === 1) return this.buyLevelFor(units[0]!);
        const before = new Map(units.map((u) => [u.id, u.level] as const));
        if (
            !this.dispatchPlayer({
                kind: 'buyLevelBatch',
                team: 'player',
                unitIds: units.map((u) => u.id),
            })
        ) {
            return false;
        }
        const bursts: SimEvent[] = [];
        for (const unit of units) {
            if ((before.get(unit.id) ?? 0) >= unit.level) continue;
            for (const m of unit.members) {
                bursts.push({
                    kind: 'levelup',
                    x: unit.world.x + m.home.x,
                    y: unit.type.meshScale * 1.5,
                    z: unit.world.z + m.home.z,
                });
            }
        }
        if (bursts.length) {
            this.particles.spawnFromEvents(bursts);
            audio.spawnFromEvents(bursts);
        }
        return true;
    }

    /** the menu or dialog over the match, as a selector (the topmost: the last one in the page), or null */
    private padMenu(): string | null {
        const menus = '.mechili-controls-help, .mechili-cards, .mechili-pause, .mechili-gameover, [role="dialog"], dialog[open]';
        const open = [...document.querySelectorAll<HTMLElement>(menus)].filter((el) => el.offsetParent !== null || el.getClientRects().length > 0);
        const top = open[open.length - 1];
        if (!top) return null;
        // a selector for just that one
        top.dataset.gpMenu = '1';
        for (const el of open) if (el !== top) delete el.dataset.gpMenu;
        return '[data-gp-menu="1"]';
    }

    /** the controller's stick clicks in the battle: the speed a step down / up (as the HUD's buttons) */
    private padSpeed(direction: 1 | -1): boolean {
        if (this.phase === 'build' && !this.watching) return false;
        this.cycleSpeed(direction);
        return true;
    }

    private cycleSpeed(direction: number): void {
        const next = this.speedIndex + direction;
        if (next < 0 || next >= this.speedSteps.length) return;
        this.replayHeldPaused = false;
        this.applySpeedIndex(next);
    }

    /** battle speed returns to 1× at the start of every deployment phase (a replay's too) */
    private resetSpeed(): void {
        if (this.watching && this.replayHeldPaused) return;
        const index = this.speedSteps.indexOf(1);
        if (index < 0) return;
        this.speedIndex = index;
        this.hud.setSpeed(1);
        // during hydration this runs once per replayed round — don't spam the peer; watching has none
        if (!this.hydrating && !this.watching) this.broadcast({ type: 'speed', multiplier: 1 });
    }

    /** the level a seat's buys arrive at every round: its commander's, or what it bought in the Church */
    private lastingUnitLevel(seat: SeatId): number {
        return Math.max(this.starterCardOfSeat(seat)?.effects?.recruitLevel ?? 1, this.unitLevel[seat] ?? 1);
    }

    /**
     * The pack the player buys of a type: grown by its pack size, as far as it goes for it — and,
     * while it may still buy a pack, as far as its supply goes (none within reach: the full size).
     */
    private boughtPack(type: UnitType): UnitType {
        const seat = this.humanSeat;
        const most = boughtPackSize(type, this.packSize[seat]!, this.settings.packSize.maxPackCost);
        const { limit, extra, used } = this.deployState;
        if (limit[seat]! + extra[seat]! - used[seat]! > 0) {
            for (let size = most; size >= 1; size--) {
                const pack = packSizeType(type, size);
                if (this.packCost(pack) <= this.economy.balance(seat)) return pack;
            }
        }
        return packSizeType(type, most);
    }

    /** a pack's price with the premium of the level it is bought at */
    private packCost(pack: UnitType): number {
        return this.economy.costOf(pack) + (this.recruitLevel[this.humanSeat]! - 1) * levelCost(pack, this.settings.leveling);
    }

    /** what the player pays right now, including an active recruit-level premium */
    private effectiveCost(type: UnitType): number {
        if (type.extra) return this.economy.costOf(type); // extras never recruit levels
        return this.packCost(this.boughtPack(type));
    }

    /** The Year so far, for the HUD: round winners, length, the local side's role */
    private yearProgress(): YearProgress {
        const climb = roundsVictory(this.settings) ? this.settings.climb : undefined;
        return {
            rounds: [...this.yearRounds],
            total: climb ? yearTotal(climb.rounds, this.yearRounds) : 0,
            regular: climb?.rounds ?? 0,
            you: this.watching ? null : this.yearLocalRole(),
            // no attacker and defender in a Standard match: its two sides by number
            ...(isSiege(this.settings)
                ? {}
                : { names: { attacker: t('menu:rosterTeam', { n: 1 }), defender: t('menu:rosterTeam', { n: 2 }) } }),
        };
    }

    /** The Year: the attacking side as a local team label (the settings may name it by canonical side) */
    private yearAttackerTeam(): Team {
        return this.settings.climb ? climbAttackerTeam(this.settings.climb, this.seats[this.humanSeat]?.side ?? 0) : 'player';
    }

    /** the local seat's role in The Year */
    private yearLocalRole(): YearRoundWinner {
        return this.yearAttackerTeam() === 'player' ? 'attacker' : 'defender';
    }

    /**
     * A computer seat. Rosters that travel (rooms, lobby matches) say so; a
     * plain single-player match marks its opponent 'human' although the AI
     * drives it, so there it is every seat but the local one.
     */
    private seatIsBot(seat: SeatId): boolean {
        return this.settings.seats ? this.seats[seat]?.controller === 'ai' : seat !== this.humanSeat;
    }

    /**
     * Board extras the local player may buy: none in tutorials; The Year's
     * attacker Fire Bolt + Ward Stone, its defender the Wall, otherwise Wall + Ward Stone (boardExtrasFor).
     */
    private humanBoardExtraIds(): readonly string[] | null {
        if (this.settings.scenario?.mode === 'author') return null; // the editor places anything
        if (isTutorial(this.settings)) {
            // a scripted lesson sells the extras its rounds teach (walls); the others none
            const script = scriptLesson(this.settings.tutorial?.id ?? null);
            return [...new Set(script?.rounds.flatMap((r) => r.extras ?? []) ?? [])];
        }
        return boardExtrasFor(isSiege(this.settings) ? this.yearAttackerTeam() : null, 'player', wallsModeOption(this.settings.walls));
    }

    private humanMayBuyExtra(type: UnitType): boolean {
        if (!type.extra) return true;
        if (this.settings.scenario?.mode === 'author') return true; // the editor places anything
        if (isTutorial(this.settings)) return this.tutorial?.allowsExtra(type.id) ?? false;
        return yearBoardExtraAllowed(
            isSiege(this.settings) ? this.yearAttackerTeam() : null,
            'player',
            type.id,
            wallsModeOption(this.settings.walls),
        );
    }

    /** whether the player may put this extra on the cursor now: allowed, affordable, within the round's extras budget */
    private canStartExtra(type: UnitType): boolean {
        if (!this.playerCanAct || !this.humanMayBuyExtra(type)) return false;
        if (this.economy.balance(this.humanSeat) < this.effectiveCost(type)) return false;
        const left = this.settings.deploy.extrasBudgetPerRound - this.deployState.extrasSpent[this.humanSeat]!;
        if (this.dispatcher.buysLeft(this.humanSeat, type) <= 0) return false; // its own limit a round
        return this.economy.costOf(type) <= left; // extras budget exhausted otherwise
    }

    /** HUD buy button: resolve a spawn spot, then run it through the action system.
     *  Returns whether a buy / place-flow actually started (drives phone-sheet close). */
    private buyUnit(type: UnitType): boolean {
        if (!this.playerCanAct) return false;
        if (type.extra && !this.humanMayBuyExtra(type)) return false;
        if (this.tutorial?.blocksBuyEarly(type)) return false;
        if (!type.extra && !this.unlockedUnits[this.humanSeat]!.includes(type.id)) return false;
        if (this.economy.balance(this.humanSeat) < this.effectiveCost(type)) return false;
        if (this.tutorial?.blocksBuyLate()) return false;
        // extras are click-placed: nothing is bought until the placement click
        if (type.extra) {
            if (!this.canStartExtra(type)) return false;
            this.placement.beginPlacing(type);
            return true;
        }
        // Drop the pack under a visible screen point (not the orbit target —
        // that sits behind the compact shop sheet on phone/small desktop).
        const aim = this.buyAimWorld();
        const pack = this.boughtPack(type);
        const anchor = this.placement.findBuySpotNear(pack, aim.x, aim.z);
        if (!anchor) return false;
        const ok = this.dispatchPlayer({
            kind: 'buy',
            team: 'player',
            typeId: type.id,
            anchor,
            rotated: false,
            ...(packSizeOf(pack) > 1 ? { packSize: packSizeOf(pack) } : {}),
        });
        // buy already syncs the guide via dispatchPlayer
        return ok;
    }

    /** the next base rune's price, `ahead` purchases from now (the price may step per purchase) */
    private runeCost(ahead: number): number {
        const d = this.settings.deploy;
        return d.baseRuneCost + ((this.deployState.runesBought[this.humanSeat] ?? 0) + ahead) * d.runeCostStep;
    }

    /** what the next `n` base runes cost together */
    private runeCostFor(n: number): number {
        let sum = 0;
        for (let i = 0; i < n; i++) sum += this.runeCost(i);
        return sum;
    }

    /**
     * The selected packs of mine with a free rune slot — a group's, or the one
     * selected pack — a shop rune then goes onto each of them in one click.
     * Empty otherwise (and in tutorials), so the shop buys one into the bag
     * as ever.
     */
    private groupRuneTargets(): Unit[] {
        if (this.tutorial || this.phase !== 'build' || !this.playerCanAct) return [];
        const group = this.placement.selectionGroup;
        const sel = this.placement.selectedUnit;
        const picked = group.length > 0 ? group : sel ? [sel] : [];
        return picked.filter(
            (u) => !u.destroyed && u.seat === this.humanSeat && !u.type.structure && u.items.length < itemSlotLimit(u.type),
        );
    }

    /**
     * One rune for each pack of the selected group: bought and placed, pack by
     * pack, under one batch number (one Undo takes all back) — only when all
     * of them can be paid.
     */
    private buyRuneForGroup(itemId: string, packs: readonly Unit[]): boolean {
        if (this.economy.balance(this.humanSeat) < this.runeCostFor(packs.length)) return false;
        const batch = this.dispatcher.length + 1;
        let placed = 0;
        for (const unit of packs) {
            if (!this.dispatchPlayer({ kind: 'buyRune', team: 'player', itemId, batch })) break;
            if (this.dispatchPlayer({ kind: 'applyItem', team: 'player', unitId: unit.id, itemId, batch })) placed++;
        }
        this.tutorial?.sync4();
        return placed > 0;
    }

    /**
     * The Stronghold (with its forge) is the one selected unit: shop runes go
     * into the forge. Not while it can't take one (my slots full, or fired):
     * then the shop buys into the bag, as with a pack whose slots are full.
     */
    private forgeSelectedForRunes(): boolean {
        const sel = this.placement.selectedUnit;
        return (
            this.fusingForge &&
            !!sel &&
            this.placement.selectionGroup.length === 0 &&
            sel.team === 'player' &&
            hasAbility(sel.type, 'forge') &&
            this.forgeLitBy.player === null &&
            forgeSeatCanInsert(this.forgeSlots.player, this.humanSeat, seatIdsOf(this.seats, 'player'))
        );
    }

    /**
     * A shop rune bought straight into the forge (the Stronghold selected, or
     * a right click on the rune): buy and insert under one batch number, so
     * one Undo takes back both. Not when the forge has no free slot for me.
     */
    private buyRuneIntoForge(itemId: string, showForge = false): boolean {
        if (!this.playerCanAct || this.phase !== 'build') return false;
        if (this.tutorial?.blocksBuyRune(itemId)) return false;
        if (!this.fusingForge) return this.buyRune(itemId);
        const forge = this.placement.allUnits().find((u) => u.team === 'player' && !u.destroyed && hasAbility(u.type, 'forge'));
        if (!forge || !forgeSeatCanInsert(this.forgeSlots.player, this.humanSeat, seatIdsOf(this.seats, 'player'))) {
            audio.playPlayerAction('forgeInsert', false);
            return false;
        }
        if (this.economy.balance(this.humanSeat) < this.runeCost(0)) return false;
        const batch = this.dispatcher.length + 1;
        if (!this.dispatchPlayer({ kind: 'buyRune', team: 'player', itemId, batch })) return false;
        if (!this.dispatchPlayer({ kind: 'forgeInsert', team: 'player', itemId, batch })) {
            // no slot after all: the rune stays in the bag, ready to place
            this.armedItem = itemId;
            this.armedItemIndex = this.itemInventory[this.humanSeat]!.length - 1;
        }
        // the right click: the Stronghold's panel opens, to show the forge it went into
        if (showForge && !this.armedItem) this.placement.selectUnit(forge);
        this.tutorial?.sync4();
        return true;
    }

    /** HUD: buy a base rune into the bag — no per-round purchase-slot limit. */
    private buyRune(itemId: string): boolean {
        if (!this.playerCanAct) return false;
        if (this.tutorial?.blocksBuyRune(itemId)) return false;
        const packs = this.groupRuneTargets();
        if (packs.length > 0) return this.buyRuneForGroup(itemId, packs);
        // the Stronghold selected: the rune goes into its forge, not the bag
        if (this.forgeSelectedForRunes()) return this.buyRuneIntoForge(itemId);
        const ok = this.dispatchPlayer({
            kind: 'buyRune',
            team: 'player',
            itemId,
        });
        if (ok) {
            // Pick it up immediately so the player can drop onto a pack
            // without an extra click on the bag strip.
            this.cancelTacticPlacement();
            const bag = this.itemInventory[this.humanSeat]!;
            this.armedItem = itemId;
            this.armedItemIndex = bag.length - 1;
            this.tutorial?.sync4();
        }
        return ok;
    }

    /**
     * Ground point to seed shop auto-placement. Desktop: view center.
     * Compact chrome: center of the free band above the bottom sheet (~52vh).
     */
    private buyAimWorld(): { x: number; z: number } {
        const w = this.wrapper.clientWidth;
        const h = this.wrapper.clientHeight;
        // with the controller: as near the crosshair as there is room — unless it sits over the shop / HUD
        if (inputMode() === 'gamepad') {
            const p = this.gamepad.boardPoint();
            const hit = p ? this.rig.screenToGround(p.x, p.y, w, h) : null;
            if (hit) return { x: hit.x, z: hit.z };
        }
        const screenY = isCompactChrome() ? h * 0.28 : h * 0.5;
        const hit = this.rig.screenToGround(w * 0.5, screenY, w, h);
        if (hit) return { x: hit.x, z: hit.z };
        const t = this.rig.target;
        return { x: t.x, z: t.z };
    }

    /**
     * The undo button: reverts the player's most recent action of the
     * running build phase — click repeatedly to peel back further. Enemy
     * actions and earlier rounds are never touched.
     */
    /** a batch's editor sync is waiting for its last action (dispatchPlayer) */
    private editorSyncQueued = false;
    /** the batch whose sound already played (dispatchPlayer) */
    private soundedBatch: number | undefined;

    /** what the selected group can do now, step by step (groupActions.ts) */
    private groupStepsFor(units: readonly Unit[]): GroupStep[] {
        if (this.phase !== 'build' || !this.playerCanAct || this.tutorial) return [];
        return groupSteps(units, {
            seat: this.humanSeat,
            towers: this.settings.towers,
            allUnits: () => this.placement.allUnits(),
            packReady: (u) => this.canLevel(u),
            newSaleValue: (u) => this.newSaleValue(u),
            levelCost: (u) => levelCost(u.type, this.settings.leveling),
            postCost: (type, postedTypeId) => postPrice(this.types, type, this.settings.postedUnits, postedTypeId),
            postedLoad: (u) => postedLoad(this.placement, u),
            postAlternatives: (type) => this.types.postAlternatives(type),
            postTakesBuy: postedUnitsRules(this.settings.postedUnits).takesBuy,
        });
    }

    private groupSelectionInfo(units: readonly Unit[]): GroupSelectionInfo {
        const counts = new Map<string, { name: string; n: number }>();
        for (const u of units) {
            const c = counts.get(u.type.id) ?? { name: unitName(u.type.id, u.type.name), n: 0 };
            c.n++;
            counts.set(u.type.id, c);
        }
        const balance = this.economy.balance(this.humanSeat);
        const d = this.deployState;
        const buysLeft = (d.limit[this.humanSeat] ?? 0) + (d.extra[this.humanSeat] ?? 0) - (d.used[this.humanSeat] ?? 0);
        const gateWall = units.find((u) => u.type.wall?.makeGate);
        return {
            kinds: [...counts.values()].map((c) => ({ name: c.name, count: c.n })),
            count: units.length,
            tiles: this.groupStepsFor(units).map((step) => {
                const money = balance >= step.cost;
                const buys = buysLeft >= step.buys;
                return {
                    id: step.id,
                    ...(step.typeId ? { typeId: step.typeId } : {}),
                    count: step.count,
                    cost: step.cost,
                    affordable: money && buys,
                    ...(!money
                        ? { note: t('hud:groupNeedsSupply', { n: step.cost, defaultValue: 'Needs {{n}} supply' }) }
                        : !buys
                          ? { note: t('hud:groupNeedsBuys', { n: step.buys, defaultValue: 'Needs {{n}} buys this round' }) }
                          : {}),
                };
            }),
            ...(gateWall?.type.wall?.makeGate ? { gateTypeId: gateWall.type.wall.makeGate.typeId } : {}),
        };
    }

    /**
     * A group panel tile: the step's actions, one by one under one batch
     * number (one Undo takes all of them back) — only when all of it can be
     * paid. Walls that became gates stay selected as their gates.
     */
    private runGroupAction(id: GroupActionId, typeId?: string): void {
        if (id === 'sellNew') return this.sellNewSelected();
        const units = this.placement.selectionGroup;
        // 'postAlt' comes once per type that stands in for archers: the tile names its type
        const step = this.groupStepsFor(units).find((s) => s.id === id && (s.typeId ?? undefined) === typeId);
        if (!step) return;
        const d = this.deployState;
        const buysLeft = (d.limit[this.humanSeat] ?? 0) + (d.extra[this.humanSeat] ?? 0) - (d.used[this.humanSeat] ?? 0);
        if (this.economy.balance(this.humanSeat) < step.cost || buysLeft < step.buys) return;
        // unique among the log's entries: a batch still in it started at a shorter log
        const batch = this.dispatcher.length + 1;
        const spots = units.map((u) => ({ unit: u, col: u.cell.col, row: u.cell.row, rotated: u.rotated, seat: u.seat }));
        for (const action of step.actions) this.dispatchPlayer({ ...action, batch });
        if (id === 'gate') {
            const live = this.placement.allUnits();
            const kept = spots.map(
                (s) =>
                    (live.includes(s.unit) ? s.unit : null) ??
                    live.find((u) => u.type.wall?.gate && u.seat === s.seat && u.rotated === s.rotated && u.cell.col === s.col && u.cell.row === s.row) ??
                    null,
            );
            this.placement.setSelectionGroup(kept.filter((u): u is Unit => !!u));
        }
        this.hud.refreshCosts();
        this.refreshShopHud();
    }

    /** what selling this piece, bought this round, pays back; null when it can't go (a lesson keeps what it taught to buy) */
    private newSaleValue(unit: Unit): number | null {
        if (this.phase !== 'build' || !this.playerCanAct || this.tutorial || this.editorMode === 'author') return null;
        return this.dispatcher.newSaleValue(this.humanSeat, unit);
    }

    /** the touch bar's Sell: what the selection (one piece or a group) pays back */
    private sellNewOffer(info: SelectionInfo | null): number | null {
        const group = this.placement.selectionGroup;
        if (group.length < 2) return info?.sellNew ?? null;
        const values = group.map((u) => this.newSaleValue(u)).filter((v): v is number => v !== null);
        return values.length > 0 ? values.reduce((a, b) => a + b, 0) : null;
    }

    /** Delete / the Sell tile: what is selected and was bought this round goes off the board again, all paid back */
    private sellNewSelected(): void {
        const group = this.placement.selectionGroup;
        const picked = group.length > 0 ? [...group] : this.placement.selectedUnit ? [this.placement.selectedUnit] : [];
        const gone = picked.filter((u) => this.newSaleValue(u) !== null);
        if (gone.length === 0) return;
        // one riding the cursor goes back to its spot first
        this.placement.deselect();
        const batch = gone.length > 1 ? { batch: this.dispatcher.length + 1 } : {};
        for (const u of gone) this.dispatchPlayer({ kind: 'sellUnit', team: 'player', unitId: u.id, ...batch });
        // what is left of the selection stays selected; after an archer, the building it stood on
        const live = this.placement.allUnits();
        const rest = picked.filter((u) => live.includes(u));
        const host = picked.length === 1 ? live.find((u) => u.id === picked[0]!.hostUnitId) : undefined;
        if (rest.length > 0) this.placement.setSelectionGroup(rest);
        else if (host) this.placement.selectUnit(host);
        this.hud.refreshCosts();
        this.refreshShopHud();
        this.syncTacticVisuals();
    }

    private undoLast(): void {
        if (!this.canUndo()) return;
        // Deselect FIRST: the undo may be removing the very unit that is open,
        // and a stale selection would keep a panel pointed at a dead pack. But
        // most undos leave it standing (a forge burn, a tech, a boost), and
        // closing the Stronghold every time you take one step back is its own
        // small hostility — so remember it and put it back if it survived.
        const reopen = this.placement.selectedUnit;
        this.placement.deselect();
        const standing = new Set(this.placement.allUnits());
        if (this.dispatcher.undoLast(this.round, this.humanSeat)) {
            // an undone pack: its money flies back from where it stood on the board
            const gone = [...standing].find((u) => !this.placement.allUnits().includes(u));
            const from = gone ? this.screenPointOfPack(gone) : null;
            if (from) this.hud.setRefundSource(from);
            else this.hud.refundFromUndoButton(); // (a keyboard undo: the button's click didn't set one)
            this.sendPlayerBuildMessage({
                type: 'undo',
                round: this.round,
                seat: this.humanSeat,
                seq: this.nextSeatSeq(this.humanSeat),
            });
        }
        if (reopen && !reopen.destroyed && this.placement.allUnits().includes(reopen)) {
            this.placement.selectUnit(reopen);
        }
        this.hud.refreshCosts(); // the undone action may have been the recruit switch
        this.refreshShopHud();
        this.syncTacticVisuals();
        this.refreshFlightAlts();
        this.tutorial?.sync1();
    }

    /** a pack's middle in viewport px (its members' last drawn places), or null off screen */
    private screenPointOfPack(unit: Unit): { x: number; y: number } | null {
        if (unit.members.length === 0) return null;
        const p = new Vector3();
        const sum = new Vector3();
        for (const m of unit.members) sum.add(p.setFromMatrixPosition(m.mesh.matrixWorld));
        sum.divideScalar(unit.members.length);
        const rect = this.wrapper.getBoundingClientRect();
        const s = this.rig.worldToScreen(sum.x, sum.y + 1, sum.z, rect.width, rect.height);
        if (!s || s.x < 0 || s.y < 0 || s.x > rect.width || s.y > rect.height) return null;
        return { x: rect.left + s.x, y: rect.top + s.y };
    }

    private unlockUnit(typeId: string): void {
        if (!this.playerCanAct) return;
        if (this.dispatchPlayer({ kind: 'unlockUnit', team: 'player', typeId })) {
            this.refreshShopHud();
        }
    }

    private refreshShopHud(): void {
        // the pool is what the unlock dialog offers: the secret units only after the cheat
        const shop = this.types.shopFor(this.starterCardOfSeat(this.humanSeat));
        const cheat = this.secretUnits[this.humanSeat];
        // the same array while nothing changes: a new one each frame makes the HUD
        // re-lay the grid every frame, which swallows clicks on the tiles
        const key = `${cheat}|${shop.join(',')}`;
        if (this.unlockPool?.key !== key) {
            this.unlockPool = { key, pool: cheat ? shop : shop.filter((id) => !this.types.byId(id)?.secret) };
        }
        this.hud.setShopPool(this.unlockPool.pool);
        this.hud.updateShop(
            this.unlockedUnits[this.humanSeat]!,
            !this.unlockUsedThisRound[this.humanSeat],
            this.economy.balance(this.humanSeat),
            !!this.starterPicked[this.humanSeat],
        );
    }

    private canUndo(): boolean {
        if (this.editorMode === 'author') return this.editorSession?.canUndo ?? false;
        return (
            this.phase === 'build' &&
            !this.matchOver &&
            // THIS SEAT locked in, not the whole side — undoLast() below
            // calls the dispatcher directly (unlike buy/applyItem/etc,
            // which route through dispatchPlayer and already check
            // seatReady there), so this was the one real gap: checking the
            // side-wide flag left undo callable for the whole "waiting for
            // ally" window after you'd already locked in
            !this.seatReady[this.humanSeat] &&
            !this.watching &&
            // undoLast() also bypasses dispatchPlayer's own `!this.suspended`
            // gate — without this, undoing while suspended shrinks the local
            // log by one entry with no way to tell the host (the whole point
            // of `suspended` is that nothing can be sent right now). This
            // still matters even after Phase 7's move to full teardown-and-
            // reconstruct on reconnect/resync: `suspended` also covers being
            // paused because a DIFFERENT seat dropped (this Game object is
            // never rebuilt in that case), where a silent local-only undo
            // would permanently diverge from the host with nothing to catch
            // it.
            !this.suspended &&
            this.dispatcher.canUndo(this.round, this.humanSeat)
        );
    }

    /** the whole match as data: the same seed + actions reproduce it exactly */
    exportReplay(): { version: number; seed: number; settings: GameSettings; actions: LoggedAction[]; battles: BattleCarry[] } {
        return {
            version: 1,
            seed: this.seed,
            // The LIVE roster, not `this.settings.seats` — solo play leaves
            // that unset (the roster is derived in the constructor), so a
            // replay would otherwise resolve default talents and diverge
            // from the match it recorded. Loadouts are match INPUT, like the
            // seed (PROGRESSION_PLAN.md §1e). Avatars are dropped: they are
            // ~120KB data URLs, pure decoration, and this payload also goes
            // out as telemetry.
            settings: { ...this.settings, seats: this.seats.map(({ avatar: _a, ...s }) => s) },
            actions: byTime(this.dispatcher.serializable(), (seat) => this.seats[seat]?.team),
            battles: this.battleCarries,
        };
    }

    /** what this match's battles left behind so far (battleCarry.ts) */
    battleResults(): readonly BattleCarry[] {
        return this.battleCarries;
    }

    /** the replay's carry for this round's battle — only when it began exactly as the carry's did */
    private carryFor(round: number): BattleCarry | null {
        const carry = this.carriesIn?.get(round);
        if (!carry) return null;
        if (carry.h !== this.battleStartHash) {
            // another build, or a mark the carry misses: fight this battle and all after it
            console.warn(`[replay] round ${round} began otherwise than its carry — battles are fought again from here`);
            this.carriesIn = null;
            return null;
        }
        return carry;
    }

    /** the battle just over, as the rounds after it see it */
    private captureCarry(): BattleCarry {
        return {
            r: this.round,
            h: this.battleStartHash,
            hp: [...this.hp],
            ids: this.placement.allIdCounters(),
            m: orNone(this.battleStartFlags ? changedFlags(this.placement.allUnits(), this.battleStartFlags) : []),
            oil: orNone(packCells(this.oilField.oilExpires)),
            acid: orNone(packCells(this.oilField.acidExpires)),
        };
    }

    /** a skipped battle's outcome put in place (captureCarry's reverse) */
    private applyCarry(carry: BattleCarry): void {
        // a battle only takes HP: the peak stays (see the playerHp setter)
        this.hp.splice(0, this.hp.length, ...carry.hp);
        this.oilField.restoreLeftovers(carry.oil, carry.acid);
        this.placement.restoreAllIdCounters(carry.ids);
        applyFlags(this.placement.allUnits(), carry.m ?? []);
    }

    private keepCarry(carry: BattleCarry): void {
        this.battleCarries = this.battleCarries.filter((c) => c.r !== carry.r);
        this.battleCarries.push(carry);
    }

    /**
     * Seasonal match beds when available (Spring morning deploy/battle);
     * otherwise the default `music_battle` fallback.
     */
    private syncMatchMusic(phase: 'deploy' | 'battle'): void {
        playMatchMusic({
            atmosphereLabel: this.weather?.atmosphereLabel() ?? null,
            phase,
        });
    }

    private buildingRoots(): Group[] {
        return this.placement.allUnits().filter((u) => u.type.structure).flatMap((u) => u.members.map((m) => m.mesh));
    }

    private readonly warmedRoots = new WeakSet<Group>();
    private warmNextIn = 0;

    /** deployment: a building bought this round gets its wreckage ready now, one at a time, not all at the battle's start */
    private warmNextBuilding(): void {
        if (this.warmNextIn-- > 0) return;
        this.warmNextIn = 15;
        const root = this.buildingRoots().find((r) => !this.warmedRoots.has(r));
        if (!root) return;
        this.warmedRoots.add(root);
        warmBuildingBreakup([root], this.renderer, this.rig.camera, this.scene, this.postFx.sceneTarget);
    }

    /** Everything is revealed and the sim takes over; the player can only watch. */
    private startBattlePhase(): void {
        // last round's collapse rings are done being watched; a stale wave would
        // also gate this battle's debuff tint (see waveRevealsDebuffTint)
        this.towerDebuffFx.clear();
        this.collapseFx.clear();
        this.buildingHazardFx.mend();
        this.strongholdFlags.mend();
        if (!this.hydrating) {
            // (their colours too: read off the models once)
            for (const u of this.placement.allUnits()) if (u.type.structure && u.members[0]) buildingColorsOf(u.shownModelId, u.members[0].mesh);
            warmBuildingBreakup(this.buildingRoots(), this.renderer, this.rig.camera, this.scene, this.postFx.sceneTarget);
        }
        this.collapseEndedRound = false;
        this.clashDone = false;
        this.birdsStartled = false;
        this.placement.beginBattle();
        this.phase = 'battle';
        // the editor's 🎥: the test battle is on (its deployment in the log) — over to the replay view
        if (this.testAsReplay && this.editorMode === 'test' && !this.watching) {
            setTimeout(() => {
                if (!this.disposed) this.replayTestBattle();
            }, 0);
        }
        clearAllHoverTips(); // a tip from the last phase must not carry over
        // Skip during hydrate/reload catch-up — only the live attack start rings
        if (!this.hydrating) {
            audio.playPhase('battle');
            this.syncMatchMusic('battle');
            // its name flares, and the view pushes in a little (UI effects high, camera shake on)
            this.hud.showBattleTitle();
            if (uiFxLevel() === 'high' && prefs().cameraShake !== 'off') this.rig.pushIn(0.065, 0.9);
        }
        this.syncPostFx();
        this.phaseRemaining = this.battleSeconds();
        this.placement.enabled = false;
        this.placement.hiddenPlacements = false;
        this.placement.deselect();
        this.armedItem = null;
        this.cancelTacticPlacement();
        this.gridOverlay.visible = false;
        this.enemyIntelSnapshot = null;
        this.techIntelSnapshot = null;
        this.buildingIntelSnapshot = null;
        this.placement.revealAll();
        // before the sim reads their altitude and field of fire
        this.reseatStrongholdArchers();
        this.reseatWallPosts();
        // Riders wait on their carrier's middle while everyone is turned below: their seats hang on
        // its facing, which a peer still behind the fog may have had differently until now.
        for (const u of this.placement.allUnits()) {
            const host = u.hostUnitId === null ? null : this.placement.unitById(u.hostUnitId);
            if (host?.type.mount) u.world.set(host.world.x, 0, host.world.z);
        }
        // Re-seat every mobile pack's facing now that the board is whole. The
        // sim seeds actor facing from mesh.rotation.y, and until this point
        // that came from whatever faceClosestOf last computed during
        // deployment — against a target set filtered by intel fog, which is
        // NOT symmetric: a client that has locked in already revealed
        // everything while its opponent is still deploying blind. Same log,
        // different targets, different yaw, different hash. Here both peers
        // face the identical fully-revealed board, so they agree by
        // construction.
        this.placement.refaceAll();
        // riders onto their carriers' seats as those now face, before the sim reads them
        this.reseatRiders();
        // oil/acid pour later as drips — baseline only for now (wards carve carry-over)
        const hazardPours = prepareHazardPours(
            {
                oilStamps: this.oilStamps,
                spellStamps: this.spellStamps,
                types: this.types,
                oilField: this.oilField,
                oilBaseline: this.oilBaseline,
                placement: this.placement,
            },
            this.round,
        );
        this.oilVisuals.setDraft(null);
        this.oilVisuals.sync(this.oilField, 0, [], false);
        // drop deploy-phase stamps — battle uses charge/zone markers instead
        this.spellVisuals.clear();
        // battle spells: summons join the board BEFORE the sim snapshots units;
        // strikes go into the sim's schedule. Sorted by stamp id so both peers
        // spawn in the same order (unit ids must match exactly).
        const pendingSpells = this.spellStamps
            .filter((s) => s.placedRound === this.round)
            .sort((a, b) => a.id - b.id);
        for (const stamp of pendingSpells) {
            const spawn = this.types.tactic(stamp.tacticId)?.spell?.spawn;
            if (spawn) this.spawnSummons(stamp, spawn);
        }
        this.prepareProductionReserves();
        const spellStrikes = pendingSpells.flatMap((s) => {
            const spell = this.types.tactic(s.tacticId)?.spell;
            return spell?.strike
                ? [
                      {
                          tacticId: s.tacticId,
                          x: s.x,
                          z: s.z,
                          radius: spell.strike.radius,
                          damage: spell.strike.damage,
                          ...(spell.strike.buildingDamageMult ? { buildingDamageMult: spell.strike.buildingDamageMult } : {}),
                          delaySeconds: spell.delaySeconds,
                          yaw: s.yaw,
                          ...(spell.strike.rect ? { rect: { ...spell.strike.rect } } : {}),
                          ...(spell.fx === 'hammer' || spell.fx === 'meteor' ? { fx: spell.fx } : {}),
                      },
                  ]
                : [];
        });
        // visual-only: hammer drop anticipates the sim strike so impact coincides
        const spellOf = (s: SpellStamp) => this.types.tactic(s.tacticId)?.spell;
        const hammerCues = pendingSpells
            .filter((s) => spellOf(s)?.fx === 'hammer')
            .map((s) => {
                const at = BATTLE_START_FREEZE + spellOf(s)!.delaySeconds;
                return { x: s.x, z: s.z, at, yaw: s.yaw ?? 0 };
            });
        this.hammerFx.schedule(hammerCues);
        // Meteor drop
        this.meteorFx.scheduleGreat(
            pendingSpells
                .filter((s) => spellOf(s)?.fx === 'meteor')
                .map((s) => ({
                    x: s.x,
                    z: s.z,
                    at: BATTLE_START_FREEZE + spellOf(s)!.delaySeconds,
                })),
        );
        // Storm / poison hovering clouds for the zone lifetime
        this.cloudFx.schedule(
            pendingSpells.flatMap((s): CloudCue[] => {
                const spell = this.types.tactic(s.tacticId)?.spell;
                const zone = spell?.zone;
                if (!zone) return [];
                const startAt = BATTLE_START_FREEZE + spell.delaySeconds;
                const endAt = startAt + zone.duration;
                const zoneR = this.types.tactic(s.tacticId)?.radius ?? 28;
                if (zone.mode === 'storm') {
                    // storm clouds spawn per lightning flash (see CloudFx.spawnLightning)
                    return [];
                }
                if (zone.mode === 'acidRain') {
                    // Many small toxic puffs scattered over the meteor-sized circle
                    const rng = mulberry32(seedFrom(this.seed, `acid-clouds:${s.id}`));
                    const count = 7;
                    const cues: CloudCue[] = [];
                    for (let i = 0; i < count; i++) {
                        let ox = 0;
                        let oz = 0;
                        for (let tries = 0; tries < 16; tries++) {
                            const cx = (rng() * 2 - 1) * zoneR * 0.85;
                            const cz = (rng() * 2 - 1) * zoneR * 0.85;
                            if (cx * cx + cz * cz <= zoneR * zoneR) {
                                ox = cx;
                                oz = cz;
                                break;
                            }
                        }
                        cues.push({
                            kind: 'poison',
                            x: s.x + ox,
                            z: s.z + oz,
                            radius: zoneR,
                            startAt: startAt + i * 0.12,
                            endAt,
                            meshScale: 5.5 + rng() * 2.2,
                        });
                    }
                    return cues;
                }
                return [];
            }),
        );
        // Dragon flyover: breath starts at delay; pour paints start→end with the strafe
        this.dragonFx.schedule(
            pendingSpells.flatMap((s) => {
                const spell = spellOf(s);
                if (spell?.fx !== 'dragon' || s.endX === undefined || s.endZ === undefined) {
                    return [];
                }
                return [
                    {
                        x: s.x,
                        z: s.z,
                        x2: s.endX,
                        z2: s.endZ,
                        at: BATTLE_START_FREEZE + spell.delaySeconds,
                        pourDuration: DRAGON_POUR_DURATION_SEC,
                    },
                ];
            }),
        );
        for (const s of pendingSpells) {
            // Dragon approach/breath are timed in DragonFx (spit / pour), not battle start.
            if (spellOf(s)?.fx === 'dragon') continue;
            if (s.tacticId === ACID_ID) {
                audio.play('spell_acid_spill', s.x, s.z);
            } else if (s.tacticId === FIRE_SPILL_ID) {
                audio.play('spell_fire_spill', s.x, s.z);
            } else if (s.tacticId === STORM_ID) {
                audio.play('spell_storm', s.x, s.z);
            } else if (s.tacticId === POISON_CLOUD_ID) {
                audio.play('spell_poison_cloud', s.x, s.z);
            }
        }
        for (const s of this.oilStamps) {
            audio.play('spell_oil_spill', s.startX, s.startZ);
        }
        // charge markers: outer + growing inner until readyAt, then gone
        // (zones keep a pulsing ring via activeZoneMarkers after readyAt)
        const pourReadyAt = BATTLE_START_FREEZE + HAZARD_POUR_DELAY_SEC;
        this.spellChargeMarkers = [
            ...this.oilStamps.map((s) => ({
                tacticId: OIL_SPILL_ID,
                x: s.startX,
                z: s.startZ,
                radius: s.radius,
                at: pourReadyAt,
                readyAt: pourReadyAt,
                endX: s.endX,
                endZ: s.endZ,
            })),
            ...pendingSpells.flatMap((s) => {
                const tactic = this.types.tactic(s.tacticId);
                const spell = tactic?.spell;
                if (
                    (tactic?.acidCapsule || tactic?.fireCapsule || tactic?.frostCapsule) &&
                    s.endX !== undefined &&
                    s.endZ !== undefined
                ) {
                    return [
                        {
                            tacticId: s.tacticId,
                            x: s.x,
                            z: s.z,
                            radius: tactic.radius ?? 8,
                            at: pourReadyAt,
                            readyAt: pourReadyAt,
                            endX: s.endX,
                            endZ: s.endZ,
                        },
                    ];
                }
                if (!spell) return [];
                const at = BATTLE_START_FREEZE + spell.delaySeconds;
                const radius = tactic!.radius ?? 8;
                if (spell.fx === 'hammer') {
                    return [
                        {
                            tacticId: s.tacticId,
                            x: s.x,
                            z: s.z,
                            radius,
                            at,
                            readyAt: at - HAMMER_SWING_SEC,
                            yaw: s.yaw ?? 0,
                        },
                    ];
                }
                if (spell.fx === 'meteor') {
                    return [
                        {
                            tacticId: s.tacticId,
                            x: s.x,
                            z: s.z,
                            radius,
                            at,
                            readyAt: at - GREAT_METEOR_FALL_SEC,
                        },
                    ];
                }
                if (spell.fx === 'dragon' && s.endX !== undefined && s.endZ !== undefined) {
                    return [
                        {
                            tacticId: s.tacticId,
                            x: s.x,
                            z: s.z,
                            radius,
                            at,
                            readyAt: at - DRAGON_APPROACH_SEC,
                            endX: s.endX,
                            endZ: s.endZ,
                        },
                    ];
                }
                // igniteCapsule (dragon) uses progressive pour — charge handled above
                if (
                    (spell.igniteCapsule || spell.raise) &&
                    spell.fx !== 'dragon' &&
                    s.endX !== undefined &&
                    s.endZ !== undefined
                ) {
                    return [
                        {
                            tacticId: s.tacticId,
                            x: s.x,
                            z: s.z,
                            radius,
                            at,
                            readyAt: at,
                            endX: s.endX,
                            endZ: s.endZ,
                        },
                    ];
                }
                // strikes, spawns, and zones all charge until the effect begins
                if (spell.strike || spell.spawn || spell.zone) {
                    return [
                        {
                            tacticId: s.tacticId,
                            x: s.x,
                            z: s.z,
                            radius,
                            at,
                            readyAt: at,
                        },
                    ];
                }
                return [];
            }),
        ];
        const spellZones = pendingSpells.flatMap((s) => {
            const spell = this.types.tactic(s.tacticId)?.spell;
            const zone = spell?.zone;
            return zone
                ? [
                      {
                          tacticId: s.tacticId,
                          x: s.x,
                          z: s.z,
                          x2: s.endX,
                          z2: s.endZ,
                          radius: this.types.tactic(s.tacticId)?.radius ?? 4 * CELL,
                          delaySeconds: spell.delaySeconds,
                          duration: zone.duration,
                          interval: zone.interval,
                          damage: zone.damage,
                          mode: zone.mode,
                          impactRadius: zone.impactRadius,
                          igniteRadius: zone.igniteRadius,
                          dropsPerTick: zone.dropsPerTick,
                          acidExpiresRound:
                              zone.mode === 'acidRain'
                                  ? this.round + OIL_SPILL_DURATION_ROUNDS - 1
                                  : undefined,
                          seed: seedFrom(this.seed, `spell:${s.id}`),
                      },
                  ]
                : [];
        });
        // Earth Rise: a thin ridge grows along each drawn line
        const spellRises = pendingSpells.flatMap((s) => {
            const spell = this.types.tactic(s.tacticId)?.spell;
            const raise = spell?.raise;
            if (!spell || !raise || s.endX === undefined || s.endZ === undefined) return [];
            return [
                {
                    x: s.x,
                    z: s.z,
                    x2: s.endX,
                    z2: s.endZ,
                    delaySeconds: spell.delaySeconds,
                    halfWidth: raise.halfWidth,
                    height: raise.height,
                    riseSeconds: raise.riseSeconds,
                },
            ];
        });
        const spellIgnites: {
            x: number;
            z: number;
            x2: number;
            z2: number;
            radius: number;
            delaySeconds: number;
            burnSeconds: number;
            intensity: number;
        }[] = [];
        // dragon breath is a progressive fire pour (hazardPours), not a one-shot ignite
        this.refreshFlightAlts();
        // a horde pack standing out in the forest ring (a scenario placed it
        // there) walks in like a wave does — derived from positions, same everywhere
        for (const unit of this.placement.allUnits()) {
            if (unit.team !== 'horde' || unit.type.structure) continue;
            if (Math.abs(unit.world.x) > this.map.halfW || Math.abs(unit.world.z) > this.map.halfH) unit.marchIn = true;
        }
        // deformation carries over between battles, healing a share each round
        // (TERRAIN_HEAL_PER_ROUND); done here, at battle start, so a spectator
        // or reconnect replaying the match arrives at the same ground
        this.map.terrain.heal(TERRAIN_HEAL_PER_ROUND);
        const water = this.battleWater();
        // the ice as the season has it: no hole melted, no water frozen over by an earlier battle.
        // Here, not in the BattleSim: other sims (fire-coverage probe, AI) share this terrain and
        // must never touch a running battle's ice.
        this.map.terrain.resetBattleIce();
        const config: SimConfig = {
            terrain: this.map.terrain,
            water: water.water,
            waterFrozen: water.frozen,
            towers: this.settings.towers,
            leveling: this.settings.leveling,
            battleSeconds: this.battleSeconds(),
            seatRank: (seat) => this.seatRank(seat),
            costOf: (type) => this.economy.costOf(type),
            statsOf: (unit) => this.resolvedStats(unit),
            hasTech: (seat, typeId, techId) => this.unitHasTech(seat, typeId, techId),
            flankSpawnSeconds: this.settings.deploy.flankSpawnSeconds ?? 5,
            flankSpawnMult: (seat) => (seat < 0 ? 1 : this.flankSpawnMult[seat]!),
            // mechs on flank at battle start — not tied to a specific round, only to flank tiles
            needsFlankSpawn: (unit) => this.flankSpawnDue(unit),
            // by id, as the spells: the last one wins where start circles overlap, and
            // the list itself is in the order the actions arrived, which differs per client
            rallyRoutes: this.rallyRoutes
                .filter((r) => r.team === 'player' || r.team === 'enemy')
                .sort((a, b) => a.id - b.id),
            oilField: this.oilField,
            oilExpiresRound: this.round + OIL_SPILL_DURATION_ROUNDS - 1,
            spellStrikes,
            spellZones,
            spellIgnites,
            spellRises,
            hazardPours,
            summonDelayOf: (unit) => (unit.summoned ? unit.summonDelay : 0),
            spawnOnKill: (parent, typeId, x, z) => this.spawnOnKillChild(parent, typeId, x, z),
            boardHalfW: this.map.halfW,
            boardHalfZ: this.map.halfH,
            loadoutOf: (seat: SeatId) => this.loadoutOf(seat),
            types: this.types,
            strongholdLifeline: this.settings.strongholdMode === 'lifeline',
        };
        if (scriptable()) this.battleBoard = boardOf(this.placement.allUnits(), config, this.seats.length, postedUnitsRules(this.settings.postedUnits).scores);
        this.sim = new BattleSim(this.placement.allUnits(), config);
        const hashParts = this.stateHashParts();
        this.battleStartHash = hashParts.total;
        this.battleStartFlags = snapshotFlags(this.placement.allUnits());
        this.debugLog.log('sim.battleStart', {
            watching: this.watching,
            hydrating: this.hydrating,
            round: this.round,
            hash: hashParts.total,
            // running marks, one per section of the hash walk: on a two-client
            // diff the FIRST mark that disagrees names where it went wrong
            marks: {
                models: hashParts.models,
                hp: hashParts.hp,
                economy: hashParts.economy,
                actors: hashParts.actors,
                stats: hashParts.stats,
            },
            unitCount: this.sim.actors.length,
            actors: this.sim.actors
                .map((a) => ({
                    id: a.unit.id,
                    seat: a.unit.seat,
                    team: a.unit.team,
                    level: a.unit.level,
                    hp: a.hp,
                    x: Math.round(a.x * 100) / 100,
                    z: Math.round(a.z * 100) / 100,
                    // hashed, and until now never dumped — facing is seeded
                    // from mesh.rotation.y, which fog and lock-in timing can
                    // move independently on each client
                    facing: Math.round(a.facing * 1e6) / 1e6,
                    shieldHp: a.shieldHp,
                }))
                .sort((a, b) => a.id - b.id),
        });
        // per-(type, seat) resolved combat stats — one representative actor
        // per combination, not per actor (sim.battleStart already covers
        // composition; this is for comparing WHY two clients' otherwise
        // identical-looking rosters fight differently, e.g. a tech/boost
        // applied on one client but not yet reflected on another).
        const seenTypeSeat = new Set<string>();
        const statsRows: unknown[] = [];
        for (const a of this.sim.actors) {
            const key = `${a.unit.type.id}:${a.unit.seat}`;
            if (seenTypeSeat.has(key)) continue;
            seenTypeSeat.add(key);
            // the horde pseudo-faction owns no economy/tech/boost/speciality
            // state (see resolvedStats' own early return for it) — every
            // per-seat table below is indexed by real seats only
            if (a.unit.team === 'horde') {
                statsRows.push({
                    typeId: a.unit.type.id,
                    seat: a.unit.seat,
                    team: a.unit.team,
                    level: a.unit.level,
                    stats: this.resolvedStats(a.unit),
                });
                continue;
            }
            statsRows.push({
                typeId: a.unit.type.id,
                seat: a.unit.seat,
                team: a.unit.team,
                level: a.unit.level,
                stats: this.resolvedStats(a.unit),
                techs: [...this.techTree.ownedFor(a.unit.seat, a.unit.type.id)],
                attackBoostTier: this.boostState.attack[a.unit.seat],
                hpBoostTier: this.boostState.hp[a.unit.seat],
                speciality: this.speciality[a.unit.seat],
                roundBoostSpeed: this.roundBoosts.speed[a.unit.seat],
                roundBoostRange: this.roundBoosts.range[a.unit.seat],
                items: a.unit.items,
            });
        }
        this.debugLog.log('sim.battleStartStats', { round: this.round, rows: statsRows });
        // star mode: the deploy-end/battle-start sync-barrier checkpoint.
        // Every client just built this.sim from the identical replicated
        // deployment log, so this hash IS the pre-simulation state — the
        // exact thing that needs to agree before anyone's battle actually
        // starts ticking. Self-suspend FIRST, before the comparator call:
        // the host's own fast path (e.g. sole connected human) can resolve
        // synchronously inside verifyStarSyncBarrier, and setting suspended
        // after that call would clobber an unsuspend that already happened.
        // No pause broadcast needed here — every participant reaches this
        // point and self-suspends on its own initiative (triggered locally
        // by constructing this.sim), so there's nothing to tell anyone;
        // only the eventual resume (resumeIfAllClear's existing broadcast)
        // needs to travel.
        if (this.star && !this.hydrating) {
            const hash = this.stateHash();
            this.suspended = true;
            if (this.star.role === 'guest') {
                this.star.session.send({ type: 'starCheck', round: this.round, seat: this.humanSeat, hash });
            } else {
                this.starChecks.clear();
                this.starChecks.set(this.humanSeat, hash);
                this.starChecksCompared = false;
                // freeze who this collection is waiting on — see the field's
                // own doc comment on why a LATER join/reclaim must never
                // retroactively grow this
                this.starChecksExpectedSeats = [0, ...this.star.hub.connectedSeats()];
                this.starChecksCompared = this.verifyStarSyncBarrier(
                    this.starChecks,
                    this.starChecksExpectedSeats,
                    this.starChecksCompared,
                );
            }
        }
        this.enforceCinemaWorld();
    }

    /**
     * Materializes one spawn-spell stamp as battle-only packs. Members are
     * scattered uniformly in the stamp's circle (not a drilled formation) —
     * the pack footprint is larger than the mark, so grid placement used to
     * park both packs in orderly Chebyshev rings and look nothing like a
     * random burst. Seeded per stamp id — identical on both peers.
     */
    private spawnSummons(
        stamp: SpellStamp,
        spawn: { typeId: string; count: number },
    ): void {
        const type = this.types.byId(spawn.typeId);
        if (!type) return;
        const tactic = this.types.tactic(stamp.tacticId)!;
        const scatter = tactic.radius ?? 4 * CELL;
        const rng = mulberry32(seedFrom(this.seed, `spell:${stamp.id}`));
        const perPack = formationHeadcount(type);
        const points: { x: number; z: number }[] = [];
        for (let n = 0; n < spawn.count * perPack; n++) {
            points.push(this.randomPointInDisk(stamp.x, stamp.z, scatter, rng));
        }
        for (let i = 0; i < spawn.count; i++) {
            const slice = points.slice(i * perPack, (i + 1) * perPack);
            if (slice.length === 0) continue;
            let cx = 0;
            let cz = 0;
            for (const p of slice) {
                cx += p.x;
                cz += p.z;
            }
            cx /= slice.length;
            cz /= slice.length;
            // gridless — same path as on-kill summons; avoids footprint/ring snap
            const unit = this.placement.spawnAtWorld(type, cx, cz, stamp.team, stamp.seat);
            for (let m = 0; m < unit.members.length; m++) {
                const p = slice[m];
                if (!p) break;
                const member = unit.members[m]!;
                member.home.set(p.x - cx, 0, p.z - cz);
                member.mesh.position.set(member.home.x, 0, member.home.z);
            }
            unit.summoned = true;
            unit.summonDelay = tactic.spell?.delaySeconds ?? 0;
            unit.deployedRound = this.round;
            // summons arrive AFTER placement.beginBattle() ran — give them the
            // same battle prep, or they stay in deployment mode: flyers ramp
            // their lift toward the ground and Unit.update() re-seats member
            // meshes at the pack origin every frame, fighting the sim's Y
            unit.setDeployment(false);
            unit.seatMembers();
        }
    }

    /** Rejection sample in a disk — no trig, bit-identical across peers. */
    private randomPointInDisk(
        cx: number,
        cz: number,
        radius: number,
        rng: () => number,
    ): { x: number; z: number } {
        let ox = 0;
        let oz = 0;
        for (let tries = 0; tries < 32; tries++) {
            const tx = (rng() * 2 - 1) * radius;
            const tz = (rng() * 2 - 1) * radius;
            if (tx * tx + tz * tz <= radius * radius) {
                ox = tx;
                oz = tz;
                break;
            }
        }
        return { x: cx + ox, z: cz + oz };
    }

    /** the last battle as it began, to work out variations of (battleBatch); kept on the dev server only */
    battleBoard: Board | null = null;

    /** …as a file for `npm run batch -- … --board` (from the console: mechiliGame.saveBoard()) */
    saveBoard(): void {
        if (!this.battleBoard) throw new Error('no battle yet');
        const link = document.createElement('a');
        link.href = URL.createObjectURL(new Blob([boardToJson(this.battleBoard)], { type: 'application/json' }));
        link.download = `board-round-${this.round}.json`;
        link.click();
        setTimeout(() => URL.revokeObjectURL(link.href), 10_000);
    }

    /**
     * Mid-battle on-kill spawn: one summoned pack at xz, same team/seat/level
     * as the killer. Ids come from {@link PlacementController.spawnAtWorld}
     * so both peers agree.
     */
    private spawnOnKillChild(parent: Unit, typeId: string, x: number, z: number): Unit | null {
        const type = this.types.byId(typeId);
        if (!type) return null;
        const child = this.placement.spawnAtWorld(type, x, z, parent.team, parent.seat);
        child.summoned = true;
        child.deployedRound = this.round;
        child.level = parent.level;
        child.applyLevelLook(child.level);
        child.marchIn = false;
        child.setDeployment(false);
        return child;
    }

    /**
     * Pre-place dormant production children for every living pack that owns a
     * {@link TechDef.produce} tech. The sim releases them on that tech's timer
     * while the parent lives — packs are created here so ids/meshes stay
     * deterministic across peers (no mid-battle spawn injection). Offspring
     * come at the parent's level unless the tech sets one (SpawnSpec.level).
     */
    private prepareProductionReserves(): void {
        const parents = this.placement
            .allUnits()
            .filter((u) => !u.destroyed && !u.productionHeld)
            .sort((a, b) => a.id - b.id);
        for (const parent of parents) {
            const lanes = ownedProduceTechs(
                parent.type,
                parent.seat,
                (s, t, id) => this.unitHasTech(s, t, id),
                this.types,
            );
            for (const { tech, produce } of lanes) {
                const childType = this.types.byId(produce.typeId);
                if (!childType) continue;
                for (let i = 0; i < produce.max; i++) {
                    // park off to the side — sim relocates to the parent on release
                    const ang = ((i * 2654435761) >>> 0) * ((Math.PI * 2) / 4294967296);
                    const r = 2 + (i % 7) * 0.4;
                    const x = parent.world.x + detCos(ang) * r;
                    const z = parent.world.z + detSin(ang) * r;
                    const child = this.placement.spawnAtWorld(
                        childType,
                        x,
                        z,
                        parent.team,
                        parent.seat,
                    );
                    child.summoned = true;
                    child.productionHeld = true;
                    child.productionParentId = parent.id;
                    child.productionTechId = tech.id;
                    child.marchIn = parent.marchIn;
                    child.deployedRound = this.round;
                    child.level = spawnLevel(produce, parent.level);
                    child.applyLevelLook(child.level);
                    child.setDeployment(false);
                    for (const m of child.members) m.mesh.visible = false;
                }
            }
        }
    }

    /**
     * Horde mode (`hordePreset`): on active rounds (see `isHordeRoundActive`),
     * materializes the horde's army so far (see {@link hordeWavePlan}) as **two forest camps** of
     * equal size (see {@link hordeCampSpots} — the angle between them is what
     * hunts the side that stands better). Packs scatter around their camp and
     * march in (`Unit.marchIn`).
     */
    private spawnHordeWave(): void {
        // last round's clearings close again (no wave this round: the forest stands whole)
        this.scenery.setForestClearings([]);
        if (!isHordeRoundActive(this.settings, this.round)) return;
        const plan = hordeWavePlan(this.hordeBuyRound(), hordeIncome(this.settings), this.types, this.settings.leveling);
        if (plan.length === 0) return;
        const rng = mulberry32(seedFrom(this.seed, `horde:${this.round}`));
        const standing = this.hordeStanding();
        const ahead = standing.player - standing.enemy;
        const leader: Team | null = ahead > 1e-6 ? 'player' : ahead < -1e-6 ? 'enemy' : null;
        const ownSign = this.map.ownAtFar ? -1 : 1;
        // which way the leader's half lies (a tie still needs a side to
        // measure the angle from — the camps end up left and right anyway).
        // A tie measures from side 0's half: the same half on every client.
        // "My own half" (the old tie rule) is the opposite half on the other
        // client, so a round-1 wave stood mirrored there — a multiplayer desync.
        const side0Sign = this.mySide() === 0 ? ownSign : -ownSign;
        const leaderSign =
            leader === 'player' ? ownSign : leader === 'enemy' ? -ownSign : side0Sign;
        const wave = hordeCampSpots(this.map, rng, leaderSign, ahead);
        // read back with mechiliHorde() in the console
        this.lastHordeWave = wave;
        const [bigCamp, smallCamp] = wave.camps;
        // the angle says who is being hunted, so both camps field the same
        // number of packs (an odd one over goes to the leader's camp)
        const nBig = Math.ceil(plan.length / 2);
        const nSmall = plan.length - nBig;
        // clearings in the woods around both camps, as wide as the packs scatter
        // (hordeCamps findHordeSpotNear) and a little more, so they stand in the open
        const clearing = (n: number) => Math.min(48, 10 + Math.max(1, n) * 2.4) + 8;
        this.scenery.setForestClearings([
            { x: bigCamp!.x, z: bigCamp!.z, r: clearing(nBig) },
            ...(nSmall > 0 ? [{ x: smallCamp!.x, z: smallCamp!.z, r: clearing(nSmall) }] : []),
        ]);
        for (let i = 0; i < plan.length; i++) {
            const entry = plan[i]!;
            const camp = (i < nBig ? bigCamp : smallCamp)!;
            const campN = i < nBig ? nBig : nSmall;
            const spot = findHordeSpotNear(this.map, rng, camp, campN) ?? camp;
            const unit = this.placement.spawnAtWorld(entry.type, spot.x, spot.z);
            unit.summoned = true;
            unit.deployedRound = this.round;
            unit.marchIn = true;
            unit.level = entry.level;
            unit.applyLevelLook(entry.level);
        }
    }

    /** the round the horde shops up to — far past every cap and level with ?hordeFull (a local test) */
    private hordeBuyRound(): number {
        const round = Math.max(1, this.round);
        return hordeFullTest() ? Math.max(round, HORDE_FULL_TEST_ROUND) : round;
    }

    /**
     * How well each side stands, 0..1 — the horde hunts whoever is ahead.
     *
     * Relative, never absolute: two sides can hold very different HP numbers
     * (commander cards differ, a Custom Game fixes side HP) and still be
     * equally well off, so HP counts against that side's own peak. The Year
     * resets both sides to full every round, so HP says nothing there — it
     * scores by the share of rounds taken so far instead, and only falls back
     * to HP before the first round is decided.
     */
    private hordeStanding(): { player: number; enemy: number } {
        const played = this.yearRounds.length;
        if (roundsVictory(this.settings) && played > 0) {
            const attackerShare = this.yearRounds.filter((r) => r === 'attacker').length / played;
            return this.yearAttackerTeam() === 'player'
                ? { player: attackerShare, enemy: 1 - attackerShare }
                : { player: 1 - attackerShare, enemy: attackerShare };
        }
        const share = (hp: number, peak: number) => (peak > 0 ? Math.min(1, Math.max(0, hp / peak)) : 0);
        return {
            player: share(this.playerHp, this.playerHpPeak),
            enemy: share(this.enemyHp, this.enemyHpPeak),
        };
    }

    /** what the last wave's camp maths decided — console only (mechiliHorde) */
    private lastHordeWave: HordeWave | null = null;

    /**
     * Console helper: where this round's camps stand and why. Degrees are
     * measured from the leader's half, so ±90 is "left and right".
     */
    private hordeDebugInfo(): unknown {
        const deg = (rad: number) => Math.round((rad * 180) / Math.PI);
        const w = this.lastHordeWave;
        const standing = this.hordeStanding();
        const packs = this.placement
            .allUnits()
            .filter((u) => u.team === 'horde' && u.marchIn && !u.destroyed)
            .map((u) => ({
                type: u.type.id,
                x: Math.round(u.world.x),
                z: Math.round(u.world.z),
                pastEdge: Math.round(
                    Math.max(Math.abs(u.world.x) - this.map.halfW, Math.abs(u.world.z) - this.map.halfH, 0),
                ),
            }));
        return {
            round: this.round,
            standing: { player: +standing.player.toFixed(3), enemy: +standing.enemy.toFixed(3) },
            ahead: w ? +w.ahead.toFixed(3) : null,
            spreadDeg: w ? deg(w.spread) : null,
            baseDeg: w ? deg(w.base) : null,
            outAsked: w ? Math.round(w.out) : null,
            board: { halfW: Math.round(this.map.halfW), halfH: Math.round(this.map.halfH), ownAtFar: this.map.ownAtFar },
            camps: (w?.camps ?? []).map((c) => ({
                x: Math.round(c.x),
                z: Math.round(c.z),
                pastEdge: Math.round(Math.max(Math.abs(c.x) - this.map.halfW, Math.abs(c.z) - this.map.halfH, 0)),
                // where it actually ended up, as an angle from the leader's half
                deg: deg(Math.atan2(c.x, c.z)) - (w ? deg(w.base) : 0),
            })),
            packs,
        };
    }

    /** Battle is over: survivors bite into the opponent's HP, then the board resets. */
    private endBattlePhase(): void {
        let hash: number | undefined;
        this.pendingHpDrawPlan = null;
        this.pendingHpDrawPreHp = null;
        const testSummary = this.editorMode === 'test' && this.sim ? this.testBattleSummary(this.sim) : null;
        this.storeCameraPath();
        if (this.sim) {
            const preHp = { player: this.playerHp, enemy: this.enemyHp };
            // a jump skipping this battle (fastForwardBattle): its carry stands in for the sim
            const skip = this.skipBattleWith;
            this.skipBattleWith = null;
            const built = skip ? null : buildHpDrawSources(this.sim, postedUnitsRules(this.settings.postedUnits).scores);
            if (skip) {
                this.applyCarry(skip);
                this.keepCarry(skip);
            } else {
                // flames die with the battle; remaining oil (unburned) carries over
                this.oilField.adoptOilFrom(this.sim.hazards);
                this.applyBattleResult(this.sim);
                this.lastBattle = recordBattle(this.sim, this.round);
                // kill XP comes in fractions (a victim's cost split over its members): whole again
                // once the battle is over — thresholds are whole, and so stays the replay's carry
                for (const unit of this.placement.allUnits()) unit.xp = Math.round(unit.xp);
                this.keepCarry(this.captureCarry());
            }
            freezeAllCrowWingRates(this.placement.allUnits(), usesWingFlapModel);
            // the sim stops driving skinned packs here — settle the living into idle
            for (const unit of this.placement.allUnits()) {
                const skin = instancedSkinOf(unit.type.modelId ?? unit.type.id);
                if (!skin) continue;
                for (const m of unit.members) {
                    if (m.mesh.userData.dead) continue;
                    holdInstancedSkinBeam(m.mesh, skin, false); // a beam still on at the end
                    playInstancedSkinLoop(m.mesh, 'idle', 1, skin);
                }
            }
            if (
                built &&
                !this.hydrating &&
                !this.replayFastForward &&
                built.sources.length > 0 &&
                (built.damageToPlayer > 0 || built.damageToEnemy > 0)
            ) {
                this.pendingHpDrawPreHp = preHp;
                this.pendingHpDrawPlan = scheduleHpDrawParticles(built.sources, {
                    damageToPlayer: built.damageToPlayer,
                    damageToEnemy: built.damageToEnemy,
                    hordeLumpPlayer: built.hordeLumpPlayer,
                    hordeLumpEnemy: built.hordeLumpEnemy,
                });
            }
            // capture the battle-end sync-barrier fingerprint BEFORE the sim
            // (and its actors) are torn down below — stateHash() reads
            // this.sim.actors, so this MUST run before `this.sim = null`.
            if (this.star && !this.hydrating) hash = this.stateHash();
            if (this.star) this.logBattleEnd();
        }
        audio.stopBeamLoops();
        this.sim = null;
        // the ice closes again for the next round
        this.scenery.setIceTiles(undefined, undefined, false, -1);
        // and the ground under it: deployment stands on the water as the season has it
        this.map.terrain.resetBattleIce();
        this.selectedActor = null;
        this.projectileRenderer.clear();
        this.stuckBolts.clear();
        this.healFx.clear();
        // high collapse rubble persists into build; timed chips do not
        this.stoneChips.clearTimed();
        this.fireFx.clear(); // instanced flame tongues are battle-only
        // NOT cleared here: a Stronghold's lifeline collapse ends the round in
        // the same frame it spawns, so tearing its rings down with the sim meant
        // the round-deciding moment never drew. They finish on their own and are
        // cleared at the next battle start instead.
        this.hammerFx.clear();
        this.meteorFx.clear();
        this.cloudFx.clear();
        this.dragonFx.clear();
        this.buildingHazardFx.clear();
        this.conversionFx.clear();
        this.iceBlocks.clear();
        this.iceTrailFx.clear();
        this.acidSprayFx.clear();
        this.oilDripFx.clear();
        this.scenery.clearHammerCrush();
        this.spellChargeMarkers = [];
        this.oilVisuals.setDraft(null);
        this.oilVisuals.sync(this.oilField, 0, [], false);
        this.spellVisuals.clear(); // active zone markers are battle-only
        this.rallyVisuals.sync([], null); // battle-only follower markers
        if (testSummary) {
            // a test battle is one fight: the board stays as it ended, the strip shows the result
            this.phase = 'hpDraw';
            clearAllHoverTips(); // a tip from the last phase must not carry over
            this.syncPostFx();
            this.editorSession?.showTestResult(testSummary);
            return;
        }
        if (hash !== undefined && this.star) {
            // Star mode's battle-end / pre-match-end sync barrier: gates
            // BOTH of what used to run immediately below (finishMatch(), or
            // the round cleanup + announceBattleEnd()) behind every
            // connected seat's hash agreeing first — resyncing whoever
            // doesn't, so a divergence gets caught (and corrected) right
            // here instead of an entire extra build phase playing out on
            // top of it, or a winner being shown before everyone actually
            // agrees who won. No pause broadcast needed to get here: every
            // participant reaches this exact point on its own initiative
            // (its own battle just finished) and self-suspends the same
            // way — see startBattlePhase's matching checkpoint.
            this.battleAnnounced = true; // drives "waiting for opponent" HUD text for this whole gap — same flag announceBattleEnd already set here
            this.suspended = true;
            this.afterSyncResolved = () => this.finishOrContinueAfterBattle();
            if (this.star.role === 'guest') {
                this.star.session.send({ type: 'battleEnd', round: this.round, seat: this.humanSeat, hash });
            } else {
                this.starBattleEndChecks.set(this.humanSeat, hash);
                // freeze who this round's battle-end collection is waiting
                // on, taken exactly when the HOST's OWN battle ends (not any
                // earlier, e.g. round start — a seat that legitimately joins
                // mid-round, before this point, still correctly belongs in
                // this round's expected set; the field's own doc comment
                // covers why a join AFTER this point must not). Safe to
                // (re)assign unconditionally: this branch runs exactly once
                // per round, on the host, whenever its own battle ends.
                this.starBattleEndChecksExpectedSeats = [0, ...this.star.hub.connectedSeats()];
                this.markStarBattleReady(this.humanSeat);
            }
            return;
        }
        this.finishOrContinueAfterBattle();
    }

    private finishOrContinueAfterBattle(): void {
        if (this.star && this.star.role === 'host' && !this.hydrating) {
            // every OTHER connected seat is still waiting on this exact
            // decision — tell them to run it too, now that the barrier
            // confirms everyone agrees. Reused for BOTH outcomes (continue
            // or match-over): each client (host included) independently
            // decides finishMatch() vs. proceed from its own now-guaranteed-
            // correct HP, rather than the host trying to precompute and
            // announce a verdict of its own.
            this.star.hub.broadcast({ type: 'starNextRound', round: this.round });
        }
        if (roundsVictory(this.settings)) {
            // Higher remaining HP takes the round (even if both went negative
            // on a timeout). In a Siege a tie goes to the defender: an attacker
            // must outscore, a defender only has to hold; two equal sides toss
            // for it on the match seed. Every client (and a spectator) decides
            // it from the same HP — labels mapped by side.
            const attackerHp = this.yearAttackerTeam() === 'player' ? this.playerHp : this.enemyHp;
            const defenderHp = this.yearAttackerTeam() === 'player' ? this.enemyHp : this.playerHp;
            const tieToFirst = !isSiege(this.settings) && (seedFrom(this.seed, `round-tie-${this.round}`) & 1) === 0;
            this.pendingYearRound =
                attackerHp > defenderHp || (attackerHp === defenderHp && tieToFirst) ? 'attacker' : 'defender';
            this.hpDrawAfterMatchOver = false;
        } else if (
            this.tutorial?.armRoundOutcome(this.playerHp, this.enemyHp, !this.star && !this.watching)
        ) {
            this.hpDrawAfterMatchOver = false;
        } else {
            this.hpDrawAfterMatchOver = this.playerHp <= 0 || this.enemyHp <= 0;
        }
        if (this.pendingHpDrawPlan && this.pendingHpDrawPlan.sources.length > 0) {
            this.hpDrawSettleRemaining = this.collapseEndedRound
                ? HP_DRAW_COLLAPSE_SETTLE
                : HP_DRAW_BATTLE_SETTLE;
            // Show the pre-battle HP during the settle beat so the bar doesn't
            // flash down-then-up when beginHpDrawPhase sets its display values.
            const pre = this.pendingHpDrawPreHp!;
            this.phase = 'hpDraw';
            clearAllHoverTips(); // a tip from the last phase must not carry over
            this.syncPostFx();
            this.hpDrawDisplayPlayer = pre.player;
            this.hpDrawDisplayEnemy = pre.enemy;
            return;
        }
        this.proceedAfterHpDraw();
    }

    /** Keep render-only death falls / ground tips / building rubble moving after the sim is torn down. */
    private tickPlacementDeathVisuals(): void {
        for (const unit of this.placement.allUnits()) {
            for (const m of unit.members) {
                const mesh = m.mesh;
                const fall = mesh.userData.deathFall as DeathFallState | undefined;
                const tip = mesh.userData.deathTip as DeathTipState | undefined;
                const deathClip = mesh.userData.deathClip as DeathClipState | undefined;
                const collapse = mesh.userData.buildingCollapse as BuildingCollapseState | undefined;
                if (fall) {
                    if (
                        !tickDeathFall(mesh, fall, this.time, (wx, wz) =>
                            // a big body (UnitType.corpseSink) lies sunk in — as the sim's dead loop has it
                            worldHeightAt(wx, wz) + UNIT_FEET_Y - ((mesh.userData.corpseSink as number | undefined) ?? 0),
                        )
                    ) {
                        // bake here too: this ticker runs BEFORE the sim's own
                        // dead loop each frame, so it is usually the one that
                        // finishes the animation, and alignSettledCorpse reads
                        // whatever pose was baked
                        settleCorpsePose(mesh);
                        clearDeathFall(mesh);
                        // it came down sunk in already: no settling in after (the sim's dead loop)
                        mesh.userData.sinkFrom = -1e9;
                    }
                } else if (tip && !tickDeathTip(mesh, tip, this.time)) {
                    settleCorpsePose(mesh);
                    clearDeathTip(mesh);
                } else if (deathClip) {
                    const wx = unit.world.x + mesh.position.x;
                    const wz = unit.world.z + mesh.position.z;
                    deathClip.groundY = worldHeightAt(wx, wz) + UNIT_FEET_Y;
                    if (!tickDeathClip(mesh, deathClip, this.time)) {
                        // flat from the clip — see the sim's own dead loop
                        settleCorpseFlat(mesh);
                        clearDeathClip(mesh);
                    }
                } else if (collapse) {
                    if (!tickBuildingCollapse(mesh, collapse, this.time)) clearBuildingCollapse(mesh);
                } else if (mesh.userData.corpseSettled && !mesh.userData.hammerCrushed && !mesh.userData.corpseFitted) {
                    // settled out here (the sim's own dead loop is gone) — hug terrain + slope, once
                    const wx = unit.world.x + mesh.position.x;
                    const wz = unit.world.z + mesh.position.z;
                    alignSettledCorpse(mesh, wx, wz, worldHeightAt(wx, wz) + UNIT_FEET_Y - ((mesh.userData.corpseSink as number | undefined) ?? 0));
                    mesh.userData.corpseFitted = true;
                }
                if (usesWingFlapModel(unit.type.modelId ?? unit.type.id) && mesh.userData.instanced) {
                    setCrowWingDeathSplay(mesh, crowWingDeathSplay(this.time, fall, tip));
                }
            }
        }
    }

    /** the building standing (or lying) nearest to (x, z), for the colour of what flies off it */
    private rubbleSource(x: number, z: number): RubbleSource | null {
        let best: Unit | null = null;
        let bestD = Infinity;
        for (const u of this.placement.allUnits()) {
            if (!u.type.structure) continue;
            let dx = Math.abs(x - u.world.x);
            let dz = Math.abs(z - u.world.z);
            const wall = u.type.wall;
            if (wall) {
                // long, not round
                if (u.rotated) dz = Math.max(0, dz - wall.halfLength);
                else dx = Math.max(0, dx - wall.halfLength);
            }
            const d = Math.hypot(dx, dz) - (wall ? wall.halfDepth : u.type.collisionRadius);
            if (d >= bestD) continue;
            best = u;
            bestD = d;
        }
        const mesh = best?.members[0]?.mesh;
        const colors = best && mesh ? buildingColorsOf(best.shownModelId, mesh) : null;
        if (!colors) return null;
        return { ...colors, inPieces: !!mesh!.userData.breakup && prefs().buildingDamage !== 'low' };
    }

    private hasPendingDeathVisuals(): boolean {
        for (const unit of this.placement.allUnits()) {
            for (const m of unit.members) {
                if (
                    m.mesh.userData.deathFall ||
                    m.mesh.userData.deathTip ||
                    m.mesh.userData.deathClip ||
                    m.mesh.userData.buildingCollapse
                ) {
                    return true;
                }
            }
        }
        return false;
    }

    private beginHpDrawPhase(): void {
        const plan = this.pendingHpDrawPlan;
        const pre = this.pendingHpDrawPreHp;
        if (!plan || !pre) {
            this.proceedAfterHpDraw();
            return;
        }
        this.hpDrawPlan = plan;
        this.pendingHpDrawPlan = null;
        this.pendingHpDrawPreHp = null;
        this.phase = 'hpDraw';
        clearAllHoverTips(); // a tip from the last phase must not carry over
        this.syncPostFx();
        this.hpDrawElapsed = 0;
        this.hpDrawDisplayPlayer = pre.player;
        this.hpDrawDisplayEnemy = pre.enemy;
        this.phaseRemaining = Math.min(HP_DRAW_MAX_SECONDS, plan.timelineSeconds + 0.85);
        this.placement.enabled = false;
        this.gridOverlay.visible = false;
        this.selectedActor = null;
        this.hpBars.clear();

        this.hpDrawFx.start(plan.sources);
    }

    private tickHpDraw(dtSeconds: number): void {
        const plan = this.hpDrawPlan;
        if (!plan) return;
        this.hpDrawElapsed += dtSeconds;
        const w = this.pixiApp.screen.width;
        const h = this.pixiApp.screen.height;
        const hits = this.hpDrawFx.update(dtSeconds, this.rig.camera, w, h);
        for (const hit of hits) {
            const dmg = Math.round(hit.damage);
            audio.playHpDrawHit(hit.tier);
            screenShake({
                intensity: hpDrawShakeIntensity(hit.tier, dmg),
                duration: hit.tier === 'high' ? 0.7 : hit.tier === 'medium' ? 0.55 : 0.44,
                frequency: hit.tier === 'high' ? 72 : hit.tier === 'medium' ? 56 : 48,
            });
            if (hit.victim === 'player') this.hpDrawDisplayPlayer -= dmg;
            else this.hpDrawDisplayEnemy -= dmg;
        }
        this.hpDrawDisplayPlayer = Math.max(this.playerHp, this.hpDrawDisplayPlayer);
        this.hpDrawDisplayEnemy = Math.max(this.enemyHp, this.hpDrawDisplayEnemy);

        const done =
            this.hpDrawFx.allHit() ||
            this.hpDrawElapsed >= plan.timelineSeconds + 0.7 ||
            this.phaseRemaining <= 0;
        if (done) {
            this.flushHpDrawDisplay();
            this.proceedAfterHpDraw();
        }
    }

    private flushHpDrawDisplay(): void {
        this.hpDrawDisplayPlayer = this.playerHp;
        this.hpDrawDisplayEnemy = this.enemyHp;
        this.hpDrawFx.clear();
        this.hpDrawPlan = null;
    }

    /** Continues the round after HP-draw VFX (or when skipped). */
    private proceedAfterHpDraw(): void {
        this.flushHpDrawDisplay();
        this.hpDrawSettleRemaining = 0;
        // "Try this round": the tried round is over — no next round, no match end
        if (this.practiceLive) {
            this.practiceLive = false;
            this.placement.enabled = false;
            this.onPracticeDone?.();
            return;
        }
        let yearRoundDone = false;
        let tutorialRoundWon = false;
        if (roundsVictory(this.settings) && this.pendingYearRound) {
            // every round counts for whoever took it; the Year ends after its last round
            this.yearRounds.push(this.pendingYearRound);
            this.pendingYearRound = null;
            this.restoreClimbHp();
            if (yearOver(this.settings.climb!.rounds, this.yearRounds)) {
                this.presentMatchEnd(yearWinner(this.yearRounds) === this.yearLocalRole() ? 'victory' : 'defeat');
                return;
            }
            yearRoundDone = true;
        } else if (this.tutorial?.hasPendingOutcome) {
            const result = this.tutorial.consumeRoundOutcome();
            if (result === 'victory' || result === 'defeat') {
                this.presentMatchEnd(result);
                return;
            }
            tutorialRoundWon = result === 'roundWon';
        } else if (this.hpDrawAfterMatchOver) {
            this.finishMatch();
            return;
        }
        // spent extras (broken shields, fired rockets) and battle-only summons
        // leave the board for good
        // (their instance-pool slots too — they never come back)
        for (const unit of [...this.placement.allUnits()]) {
            if (unit.consumed || unit.summoned) this.placement.discardUnit(unit);
            else unit.resetFormation();
        }
        this.buildingHazardFx.mend();
        this.strongholdFlags.mend();
        this.placement.refaceAll();
        if (this.star && !this.hydrating) {
            // Rooms don't wait on splash / celebrate: overlay them and start
            // deploy immediately so peers aren't gated on local UI timing.
            if (yearRoundDone) this.hud.showYearRoundSplash(this.yearProgress(), () => undefined);
            this.playRoundVictorBark(this.round);
            this.startBuildPhase();
            return;
        }
        // The Year: who took the round, and the tally so far, before the next build phase
        if (yearRoundDone && !this.hydrating && !this.replayFastForward) {
            this.hud.showYearRoundSplash(this.yearProgress(), () => {
                if (this.disposed || this.matchOver) return;
                this.announceBattleEnd();
            });
            return;
        }
        if (tutorialRoundWon && !this.hydrating && !this.watching) {
            const splash = this.tutorial?.roundSplash();
            if (splash) {
                this.hud.showClimbRoundSplash(splash.round, splash.total, () => {
                    if (this.disposed || this.matchOver) return;
                    this.announceBattleEnd();
                });
                return;
            }
        }
        this.announceBattleEnd();
    }

    /** Multi-round tutorials (2 / 3): reset sudden-death HP between rounds. */
    private restoreTutorialHp(hp = this.settings.tutorial?.sideHp ?? 1): void {
        for (let s = 0; s < this.hp.length; s++) {
            this.hp[s] = hp;
            this.hpPeak[s] = hp;
        }
        this.flushHpDrawDisplay();
        this.paintHudHp();
    }

    /** Campaign: reset both sides to fixed climb HP after a round win. */
    private restoreClimbHp(): void {
        const hp = this.settings.climb?.sideHp ?? 1;
        for (let s = 0; s < this.hp.length; s++) {
            this.hp[s] = hp;
            this.hpPeak[s] = hp;
        }
        // the round-splash beat still runs in phase 'hpDraw', where paintHudHp
        // reads the DISPLAY values — re-flush them or the bars keep showing the
        // spent (post-battle) HP until the next build phase starts
        this.flushHpDrawDisplay();
        this.paintHudHp();
    }

    /** local battle sim finished — tell the peer, then wait for theirs too
     *  before starting the next build phase (fast-forward speed is per-client,
     *  so the two sides don't necessarily finish watching at the same time).
     *  Single-player / hydrating fallthrough only — star mode's own
     *  ready+hash reporting happens earlier, in endBattlePhase, since the
     *  sync-barrier check needs the hash before the sim is torn down. */
    private announceBattleEnd(): void {
        this.battleAnnounced = true;
        const completedRound = this.round;
        // Portrait + win bark lead the deploy UI by a short beat (tune here).
        const ROUND_VICTOR_LEAD_MS = 300;
        if (this.playRoundVictorBark(completedRound)) {
            window.setTimeout(() => {
                if (this.disposed || this.matchOver) return;
                this.startBuildPhase();
            }, ROUND_VICTOR_LEAD_MS);
            return;
        }
        this.startBuildPhase();
    }

    /**
     * Star host only: track a seat's "done watching" signal; once every
     * HUMAN seat (AI seats never watch, always vacuously ready) has checked
     * in AND its hash has landed in `starBattleEndChecks`, run the shared
     * sync-barrier comparison — which, once it resolves (immediately if
     * everyone already agrees, or after resyncing whoever doesn't), broadcasts
     * the go-ahead and starts the next round via `resumeIfAllClear`'s
     * `afterSyncResolved` continuation (see endBattlePhase/
     * finishOrContinueAfterBattle), not directly here.
     */
    private markStarBattleReady(seat: SeatId): void {
        if (!this.star || this.star.role !== 'host') return;
        this.starBattleReadySeats.add(seat);
        const allReady = this.seats.every(
            (def, i) => def.controller !== 'human' || this.starBattleReadySeats.has(i),
        );
        if (!allReady || this.hydrating) return;
        this.starBattleEndChecksCompared = this.verifyStarSyncBarrier(
            this.starBattleEndChecks,
            this.starBattleEndChecksExpectedSeats,
            this.starBattleEndChecksCompared,
        );
    }

    /** Build the game-over roster shown on the result screen. */
    private buildGameOverDetails(result: 'victory' | 'defeat' | 'draw'): GameOverDetails {
        const playerTeam = seatIdsOf(this.seats, 'player');
        const enemyTeam = seatIdsOf(this.seats, 'enemy');
        const ratedMp = this.seats.length <= 2 && !!this.star;

        const buildMember = (seat: number, team: 'player' | 'enemy'): GameOverDetails['playerTeam'][0] => {
            const def = this.seats[seat]!;
            const before = this.rosterMmr.get(def.name) ?? DEFAULT_MMR;
            let seatResult: 'victory' | 'defeat' | 'draw' = result;
            if (team === 'enemy') {
                seatResult = result === 'victory' ? 'defeat' : result === 'defeat' ? 'victory' : 'draw';
            }
            const oppSeat = primarySeatOf(this.seats, team === 'player' ? 'enemy' : 'player');
            const oppBefore = this.rosterMmr.get(this.seats[oppSeat]!.name) ?? DEFAULT_MMR;
            const rated = ratedMp && def.controller === 'human';
            const after = rated ? mmrDelta(before, oppBefore, seatResult).after : before;
            return {
                name: def.name,
                avatar: def.avatar,
                controller: def.controller,
                mmrBefore: before,
                mmrAfter: after,
                mmrRated: rated,
            };
        };

        return {
            playerTeam: playerTeam.map((s) => buildMember(s, 'player')),
            enemyTeam: enemyTeam.map((s) => buildMember(s, 'enemy')),
        };
    }

    /** someone hit 0 HP — freeze the game and show the result */
    /** a message that reached this match before the next one could take it (rematch hand-over) */
    deliverStarMessage(msg: NetMessage, fromSeat?: SeatId): void {
        this.onStarMessage(msg, fromSeat);
    }

    /** this match's connection (main reuses it for a rematch) */
    get starRole(): StarRole | null {
        return this.star;
    }

    /** The Year's rematch: the same match with the roles swapped and a new seed */
    yearRematchSettings(): GameSettings {
        const next = structuredClone(this.settings);
        next.seed = (Math.random() * 0x7fffffff) | 0;
        const climb = next.climb;
        if (climb) {
            if (climb.attackerSide !== undefined) climb.attackerSide = climb.attackerSide === 0 ? 1 : 0;
            else if (climb.humanRole === 'defender') delete climb.humanRole;
            else climb.humanRole = 'defender';
        }
        return next;
    }

    /** the end screen's "Rematch, roles swapped" */
    private requestRematch(): void {
        if (!this.matchOver || this.watching || !this.settings.climb) return;
        if (this.rematchStarted) return;
        if (!this.star) {
            this.rematchStarted = true;
            this.onRematch?.(this.yearRematchSettings());
            return;
        }
        this.rematchSeats.add(this.humanSeat);
        this.hud.setRematchState('waiting');
        if (this.star.role === 'host') {
            this.star.hub.broadcast({ type: 'rematch', seats: [...this.rematchSeats] });
            this.maybeStartRematch();
        } else {
            this.star.session.send({ type: 'rematch' });
        }
    }

    private onRematchMessage(msg: Extract<NetMessage, { type: 'rematch' | 'starRematch' }>, fromSeat?: SeatId): void {
        const star = this.star;
        if (!star || !this.settings.climb) return;
        if (msg.type === 'starRematch') {
            if (star.role === 'guest' && this.matchOver && !this.rematchStarted) {
                this.rematchStarted = true;
                this.onStarRematchStart?.(msg);
            }
            return;
        }
        if (star.role === 'host') {
            if (fromSeat === undefined) return;
            this.rematchSeats.add(fromSeat);
            star.hub.broadcast({ type: 'rematch', seats: [...this.rematchSeats] });
        } else {
            this.rematchSeats.clear();
            for (const seat of msg.seats ?? []) this.rematchSeats.add(seat);
        }
        if (!this.rematchSeats.has(this.humanSeat) && this.rematchSeats.size > 0) this.hud.setRematchState('asked');
        if (star.role === 'host') this.maybeStartRematch();
    }

    /** host: every player still here asked — start the rematch */
    private maybeStartRematch(): void {
        if (this.star?.role !== 'host' || !this.matchOver) return;
        const players = [this.humanSeat, ...this.star.hub.connectedSeats()];
        if (this.rematchStarted || players.length < 2 || !players.every((seat) => this.rematchSeats.has(seat))) return;
        this.rematchStarted = true;
        this.onStarRematch?.();
    }

    /** a side forfeited (its HP is 0 now): the match ends — in The Year too, whatever the round tally */
    private finishAfterForfeit(team: Team): void {
        if (roundsVictory(this.settings)) {
            this.presentMatchEnd(team === 'player' ? 'defeat' : 'victory');
            return;
        }
        if (this.playerHp <= 0 || this.enemyHp <= 0) this.finishMatch();
    }

    private finishMatch(): void {
        const result =
            this.playerHp <= 0 && this.enemyHp <= 0
                ? 'draw'
                : this.enemyHp <= 0
                  ? 'victory'
                  : 'defeat';
        this.presentMatchEnd(result);
    }

    /**
     * Shared end-of-match UI + reporting. Every sporting conclusion (HP,
     * side forfeit, voluntary quit, connection loss) goes through here so
     * players always see the two-side roster — even when MMR is unchanged.
     */
    private presentMatchEnd(result: 'victory' | 'defeat' | 'draw'): void {
        if (this.matchOver) return;
        this.matchOver = true;
        audio.playMatchEnd(result);
        if (result === 'victory') {
            // a lesson won: its tick on the Tutorial page
            if (this.settings.tutorial && !this.watching) markTutorialLessonDone(this.settings.tutorial.id);
            const card = this.starterCardOfSeat(this.humanSeat);
            if (card) audio.playCommanderVictory(card.id);
        } else if (result === 'defeat') {
            const card = this.starterCardOfSeat(this.humanSeat);
            if (card) audio.playCommanderDefeat(card.id);
        }
        // whatever ended the match, a "Waiting…"/reconnect notice must
        // never survive it — otherwise it can be left mounted (and, on
        // the next tick's countdown re-render, re-shown) after the game
        // is torn down. See resumeIfAllClear's own matchOver branch for
        // the specific sequencing bug this was found from.
        this.suspended = false;
        this.suspendDeadline = null;
        this.hud.hideNotice();
        // watching mode never touches these in the first place (see
        // constructor/main.ts) — clearing them here would wipe out the
        // player's real, unrelated saved game/resume marker. A tutorial is
        // never persisted either (see constructGame), so ending one must not
        // wipe the Campaign run waiting in that same slot.
        if (!this.watching && this.practiceRound === null && !isTutorial(this.settings)) {
            clearStarResumeMarker();
            clearSinglePlayer();
        }
        this.hud.hidePauseMenu();
        this.placement.enabled = false;
        this.placement.deselect();
        this.gridOverlay.visible = false;
        this.hpBars.clear();
        this.enterMatchEndCinema();
        // resuming a finished save replays to defeat/victory — go to menu, not game over
        if (this.hydrating) {
            queueMicrotask(() => this.quitToMenu());
            return;
        }
        if (result === 'victory' && !this.watching) {
            const won = this.playedScenarioId();
            if (won !== undefined) this.onScenarioWon?.(won);
        }
        // watching someone else's (or your own) already-recorded match end
        // again isn't a new result to report — it's the same match — EXCEPT
        // verify mode, which specifically re-submits through the normal
        // telemetry pipeline: stats.php's per-side dedupe means an exact
        // recomputed match stores nothing new (implicitly "verified, still
        // matches"), while any divergence creates a second file for that
        // side — exactly the mismatch signal worth flagging for review.
        // Rating never applies here either way — it's not a new result.
        // A scripted lesson is not a match result — it would land in the 'ai'
        // bucket next to real games and bump this player's AI record.
        if (!this.watching && this.practiceRound === null && !isTutorial(this.settings)) {
            this.reportMatchTelemetry(result);
            this.reportOpenRating(result);
        } else if (this.replayVerify) {
            this.reportMatchTelemetry(result);
        }
        if (this.replayVerify) {
            this.replayFinalResult = { result, rounds: this.round, playerHp: this.playerHp, enemyHp: this.enemyHp };
        }
        // a spectator/replay viewer has no side of their own — "VICTORY"/
        // "DEFEAT" is whatever this.humanSeat arbitrarily anchors to, not a
        // real result for them. Show who actually won instead.
        const title = this.watching ? this.winningSideTitle(result) : undefined;
        const details = this.buildGameOverDetails(result);
        if (this.replayVerify && this.replayExpected) {
            const exp = this.replayExpected;
            const matches =
                result === exp.result && this.round === exp.rounds &&
                this.playerHp === exp.playerHp && this.enemyHp === exp.enemyHp;
            const note = matches
                ? `✓ Matches recorded result (${exp.result}, ${exp.rounds} rounds, ${exp.playerHp}-${exp.enemyHp})`
                : `⚠ MISMATCH — recorded ${exp.result}/${exp.rounds} rounds/${exp.playerHp}-${exp.enemyHp}, this run: ${result}/${this.round} rounds/${this.playerHp}-${this.enemyHp}`;
            this.hud.showGameOver(result, { note, backLabel: t('hud:backToReplays'), title, details });
        } else {
            // A lesson's progress lives only in the runtime, so a rebuilt match
            // would restart it at zero wins while the board is staged for a
            // later round — a failed lesson is re-entered from the menu instead.
            const allowRetry =
                result === 'defeat' &&
                !this.endedByOwnChoice &&
                !this.star &&
                !this.watching &&
                !isTutorial(this.settings);
            // A finished lesson offers the one after it, so the set can be played
            // straight through; the last lesson only offers the menu.
            // a scenario package with an order (meta.jsonc) plays straight through the same way
            const allowNext =
                result === 'victory' &&
                !this.watching &&
                (nextTutorialId(tutorialId(this.settings)) !== null || this.nextScenarioId() !== null);
            const roundsClimb = roundsVictory(this.settings) ? this.settings.climb : undefined;
            const climbProgress = roundsClimb
                ? { n: Math.max(1, this.round), total: yearTotal(roundsClimb.rounds, this.yearRounds) }
                : undefined;
            // a Year that ran its course shows the tally (one ended by a forfeit doesn't claim a Year winner)
            const year = roundsClimb && yearOver(roundsClimb.rounds, this.yearRounds) ? this.yearProgress() : undefined;
            // The Year, played to its end: the same pairing again with the roles swapped
            const allowRematch = !!year && !this.watching;
            this.hud.showGameOver(result, { title, details, allowRetry, allowNext, climbProgress, allowRematch, ...(year ? { year } : {}) });
            // the other player may have asked before this screen came up
            if (allowRematch && [...this.rematchSeats].some((seat) => seat !== this.humanSeat)) this.hud.setRematchState('asked');
        }
    }

    /**
     * Single-player defeat → ask main to rebuild from a truncated log that
     * keeps every prior round and this round's non-human seats (same AI plan),
     * dropping only the local human's actions for the lost round.
     */
    private requestRetryLastRound(): void {
        if (this.star || this.watching || !this.matchOver) return;
        if (!this.onRetryLastRound) return;
        const full = this.exportReplay();
        const lostRound = this.round;
        const human = this.humanSeat;
        const actions = full.actions.filter(
            (e) =>
                e.round < lostRound ||
                (e.round === lostRound && e.action.seat !== undefined && e.action.seat !== human),
        );
        this.onRetryLastRound({
            seed: full.seed,
            settings: full.settings,
            actions,
            side: this.side,
            names: { ...this.playerNames },
        });
    }

    /** neutral "who actually won" label for a spectator/replay viewer —
     *  independent of this.humanSeat, which is just an arbitrary display
     *  reference for them, not a real side. */
    private winningSideTitle(result: 'victory' | 'defeat' | 'draw'): string {
        if (result === 'draw') return t('hud:draw');
        const alive: SideId[] = [];
        for (let side = 0; side < this.hp.length; side++) {
            if (this.hp[side]! > 0) alive.push(side);
        }
        if (alive.length !== 1) return t('hud:draw');
        const names = sideIdsOf(this.seats, alive[0]!)
            .map((seat) => this.seats[seat]!.name)
            .join(' & ');
        return `${names.toUpperCase()} WINS`;
    }

    /**
     * Soft open-ladder Elo (honor system). Host-only in rated 1v1; AI and
     * 2v2 count games without changing MMR.
     */
    private reportOpenRating(result: 'victory' | 'defeat' | 'draw'): void {
        const mode: 'ai' | 'mp' | '2v2' = !this.star
            ? 'ai'
            : this.seats.length > 2
              ? '2v2'
              : 'mp';
        // Rated 1v1: only ONE side reports (the star host) so Elo isn't
        // double-applied. 2v2 and AI bump each client's own counters.
        if (mode === 'mp' && this.star?.role !== 'host') return;
        try {
            reportMatchResult({
                matchId: matchResultId(
                    this.seed,
                    this.playerNames.local,
                    this.playerNames.opponent,
                    this.round,
                ),
                mode,
                result,
                names: { ...this.playerNames },
            });
        } catch {
            // rating must never affect the game-over flow
        }
    }

    /**
     * Best-effort upload for balance stats — and, in multiplayer, the raw
     * material for a future replay-divergence check: every real client
     * (both 1v1 sides, every connected star seat) submits its OWN
     * independently-derived record rather than just one side. `stats.php`'s
     * dedup is a content fingerprint that includes `result`, which is
     * perspective-flipped between sides by construction (my victory is your
     * defeat) — so two honest submissions of the same match never collide
     * and both get stored, which is exactly what's wanted here. They aren't
     * yet tied together by an explicit shared match id, though (unlike a
     * dedup fingerprint, that needs to be order-independent between "my
     * name, their name" on each side) — fine for just collecting data now,
     * but worth adding whenever an actual divergence-check tool gets built.
     * Never blocks or throws if the PHP backend is down.
     */
    private reportMatchTelemetry(result: 'victory' | 'defeat' | 'draw'): void {
        try {
            const full = this.exportReplay();
            // The whole action log by default; opted out (?telemetryReplay=0 or
            // localStorage mechili-telemetry-replay=0) a seed+settings stub only,
            // so matchKey still groups both sides.
            const replay = telemetryIncludeReplay()
                ? full
                : { version: full.version, seed: full.seed, settings: full.settings, actions: [] };
            submitMatchTelemetry({
                schema: TELEMETRY_SCHEMA,
                ts: Math.floor(Date.now() / 1000),
                gameVersion: GAME_VERSION,
                contentHash: BASE_CONTENT_HASH,
                channel: telemetryChannel(),
                // seat COUNT decides '2v2' vs 'mp' now, not `this.star`
                // truthiness — 1v1 is a 2-seat star match too, and should
                // still report as ordinary 'mp', same as it always has.
                mode: this.replayOriginalMode ?? (this.seats.length > 2 ? '2v2' : this.star ? 'mp' : 'ai'),
                side: this.side,
                source: this.replayVerify ? 'verify' : 'player',
                result,
                ...(this.endedByOwnChoice ? { quit: true } : {}),
                rounds: this.round,
                playerHp: this.playerHp,
                enemyHp: this.enemyHp,
                names: { ...this.playerNames },
                // telemetry schema is unchanged (one speciality per side) —
                // reports the primary seat's, same as the persistent UI label
                speciality: {
                    player: this.speciality[primarySeatOf(this.seats, 'player')]!,
                    enemy: this.speciality[primarySeatOf(this.seats, 'enemy')]!,
                },
                units: summarizeUnits(this.placement.allUnits()),
                techs: summarizeTechs(this.techTree, this.seats),
                damage: summarizeDamage(this.matchDamageByType),
                packs: summarizePacks(this.placement.allUnits()),
                // telemetry reporting only — merges every seat's own unlocks
                // per side (each seat's shop stays exclusively its own in play)
                unlocked: {
                    player: [...new Set(seatIdsOf(this.seats, 'player').flatMap((s) => this.unlockedUnits[s]!))],
                    enemy: [...new Set(seatIdsOf(this.seats, 'enemy').flatMap((s) => this.unlockedUnits[s]!))],
                },
                // full canonical roster — the only place a 2v2+ match's
                // complete participant list (including AI-filled seats)
                // gets recorded; names/speciality/units above stay a
                // 2-bucket "mine vs the other side" reduction for existing
                // consumers (replays.html)
                roster: this.seats.map((s, seat) => ({
                    seat,
                    side: s.side === 0 ? 'a' : ('b' as const),
                    controller: s.controller,
                    name: s.name,
                })),
                replay,
            });
        } catch {
            // telemetry must never affect the game-over flow
        }
    }

    /**
     * Every surviving PLAYER-owned unit deals its {@link hpWithdrawOf} value as
     * damage to the other side (fixed per type, not leveled). On a timeout both
     * sides usually still have some survivors and both take some damage. Horde
     * survivors deal no HP damage while EITHER player still has forces standing
     * — the horde thins out packs (and therefore score) without being a third
     * scoring party of its own. Only once a side is fully wiped (no survivors
     * of its own) does it also take the horde's surviving value on top of the
     * opposing player's: nothing of its own was left to stop either force.
     */
    private applyBattleResult(sim: BattleSim): void {
        accumulateBattleDamage(this.matchDamageByType, sim.damageByType);
        const built = buildHpDrawSources(sim, postedUnitsRules(this.settings.postedUnits).scores);
        const damageToPlayer = built.damageToPlayer;
        const damageToEnemy = built.damageToEnemy;
        this.playerHp = this.playerHp - damageToPlayer;
        this.enemyHp = this.enemyHp - damageToEnemy;
        this.debugLog.log('hp.applyBattleResult', {
            watching: this.watching,
            round: this.round,
            damageToPlayer,
            damageToEnemy,
            hordeValue: built.hordeValue,
            playerSurvived: built.playerSurvived,
            enemySurvived: built.enemySurvived,
            playerHp: this.playerHp,
            enemyHp: this.enemyHp,
            unitCount: sim.unitSurvivors().size,
        });
    }

    /** swaps the build-phase overlay for one matching the current zone rules */
    private refreshOverlay(): void {
        const wasVisible = this.gridOverlay.visible;
        this.scene.remove(this.gridOverlay);
        const material = this.gridOverlay.material as import('three').MeshBasicMaterial;
        material.map?.dispose();
        material.dispose();
        // the snow twin of the grid lines (shares the geometry, owns its texture)
        for (const child of this.gridOverlay.children) {
            const twin = (child as Mesh).material as import('three').MeshBasicMaterial | undefined;
            twin?.map?.dispose();
            twin?.dispose();
        }
        this.gridOverlay.geometry.dispose();
        this.gridOverlay = this.map.createOverlayMesh(seatLane(this.seats, this.humanSeat));
        this.gridOverlay.visible = wasVisible;
        this.scene.add(this.gridOverlay);
    }

    private resize(width: number, height: number): void {
        this.renderer.setSize(width, height, false);
        this.postFx.setSize(width, height);
        this.rig.resize(width, height);
    }

    /** dev-only (`?debug`): periodically ships pending debug events to the
     *  host over whichever channel this client has — real elapsed time, not
     *  `gameDt`, so the cadence doesn't stall when speed is 0 or watching a
     *  paused replay. No-op on the host itself (nothing ever queues there —
     *  see DebugLog.log's isHost branch). */
    private flushDebugLog(dtSeconds: number): void {
        if (!this.debugLog.enabled) return;
        this.debugFlushAccum += dtSeconds;
        if (this.debugFlushAccum < 0.3) return;
        this.debugFlushAccum = 0;
        this.sendDebugBatch();
    }

    private sendDebugBatch(): void {
        const events = this.debugLog.takePending();
        if (events.length === 0) return;
        if (this.spectateSession) {
            this.spectateSession.send({ type: 'debugLog', events });
        } else if (this.star && this.star.role === 'guest') {
            this.star.session.send({ type: 'debugLog', events });
        }
    }

    private tick(dtSeconds: number): void {
        this.tickSeal(dtSeconds);
        if (this.disposed) return;
        // not before the match-start warm-up is done (see warmUpForMatchStart)
        if (!this.warmedUp) return;
        if (this.phase === 'build') {
            this.syncMoats(true);
            this.warmNextBuilding();
        }
        {
            const keep = this.phase === 'build' && this.hud.moatHovered ? this.placement.selectedUnit : null;
            this.placement.showMoatPreview(keep && this.moatOffer(keep)?.built === false ? keep : null);
        }
        // the board relief may have changed since last frame (battle reset, editor)
        this.syncTerrainMeshes();
        // The sim's OWN elapsed time must be the TRUE, unclamped wall-clock
        // gap since the last tick, not dtSeconds — PixiJS's ticker clamps
        // its own deltaMS to at most 100ms by default (minFPS=10),
        // silently DISCARDING anything beyond that rather than deferring
        // it. That's harmless for the purely cosmetic consumers of
        // dtSeconds/gameDt below (camera, particles, ambient motion — a
        // one-time visual jump when a tab refocuses is fine), but the
        // deterministic battle sim can't tolerate it: a backgrounded/
        // throttled tab (a passive spectator tab left unfocused is the
        // common case, but any client's tab losing focus counts) would
        // otherwise permanently process FEWER total fixed steps than a
        // client that never dropped frames, producing a genuinely
        // different, wrong battle result instead of just a delayed one.
        // BattleSim.update() itself now retains and catches up on however
        // large this gets (capped per call, carrying over the rest) — see
        // its own doc comment.
        const nowMs = performance.now();
        // Same condition the sim-update guard below uses. When it's false,
        // sim.update() won't run this frame — and if it was ALSO false on
        // recent prior frames (a star reconnect's "suspended" pause can last
        // up to STAR_RECONNECT_GRACE_MS, and a backgrounded/sleeping tab can
        // let real time pile up across that whole window), a resuming
        // client's catch-up (fastForwardBattle/replayLogFrom — either a
        // still-connected seat just un-pausing, or a reconnected/resynced
        // seat's freshly-reconstructed Game hydrating fresh) already brings
        // sim.elapsed to the correct point on its own. Letting a stale
        // lastSimRealTimeMs leak that same
        // gap into trueDtSeconds on the first tick after resuming would feed
        // it AGAIN, double-advancing the sim past where it should be — reset
        // to null whenever we're not sim-active so the next active tick
        // starts fresh, exactly like the very first tick ever does.
        const soloPaused = this.soloPaused;
        const simTimingActive =
            !this.matchOver &&
            !this.suspended &&
            !soloPaused &&
            !this.introActive &&
            !this.outroActive;
        // a replay being filmed (replayFilm.ts) runs on the film's fixed step, not the clock
        const trueDtSeconds =
            this.filmDt !== null || this.lastSimRealTimeMs === null ? dtSeconds : (nowMs - this.lastSimRealTimeMs) / 1000;
        this.lastSimRealTimeMs = simTimingActive ? nowMs : null;
        if (this.introActive) this.tickMatchIntro(dtSeconds);
        if (this.outroActive) this.tickMatchOutro(dtSeconds);
        this.flushDebugLog(dtSeconds);
        const profile = this.debug.isEnabled;
        const cpu = this.cpuSampler;
        if (profile) cpu.reset();

        // battle can be fast-forwarded (or slowed); build always runs at 1x
        // — except when watching a replay, where the same speed control
        // scales build-phase pacing too (nothing live to keep at real time).
        // Solo pause zeros both so deploy timers, sim, and FX all freeze
        // (multiplayer reconnect `suspended` still only gates simTimingActive).
        const gameDt = soloPaused
            ? 0
            : this.phase === 'battle' || this.watching
              ? dtSeconds * this.speedSteps[this.speedIndex]!
              : dtSeconds;
        const trueGameDt = soloPaused
            ? 0
            : this.phase === 'battle' || this.watching
              ? trueDtSeconds * this.speedSteps[this.speedIndex]!
              : trueDtSeconds;
        // SFX follow effective sim rate (slo-mo stretch; fast stays natural pitch).
        // Build phase stays 1× unless watching a replay. Music/UI ignore this.
        audio.setTimeScale(
            soloPaused
                ? 0
                : this.phase === 'battle' || this.watching
                  ? this.speedSteps[this.speedIndex]!
                  : 1,
        );
        this.time += gameDt;

        if (this.hpDrawSettleRemaining > 0 || this.hasPendingDeathVisuals()) {
            this.tickPlacementDeathVisuals();
        }
        if (this.hpDrawSettleRemaining > 0 && !soloPaused) {
            this.hpDrawSettleRemaining -= dtSeconds;
            if (this.hpDrawSettleRemaining <= 0 && this.pendingHpDrawPlan) {
                this.beginHpDrawPhase();
            }
        }

        let simSteps = 0;
        let simCpu: Record<string, number> | undefined;

        if (simTimingActive) {
            // freeze MY clock once I've personally picked, until EVERYONE
            // has (teammate or enemy) — the per-seat analogue of "I've
            // picked, waiting on the opponent" now that there's no single
            // shared per-side speciality value to check anymore
            const waitingForStarterPeer =
                this.round === 0 &&
                this.starterPicked[this.humanSeat] &&
                !this.starterPicked.every(Boolean);
            // once I've locked in, the clock keeps running so I can see how
            // long the others still have — it stops at 0:00 and does not
            // re-fire onDeployTimerExpired (that is what used to leave a
            // stuck resume on 0:00 forever); their own clocks end them
            const waitingForDeployPeer =
                this.phase === 'build' && !!this.seatReady[this.humanSeat];
            if (!waitingForStarterPeer) {
                // multiplayer: the real time gone by, so every player's clock runs alike — gameDt
                // is cut at 100 ms a frame, a machine under 10 fps (or one that hitched) counted
                // slower and kept the others waiting at 0:00. A window back from the background
                // finds its time used up, as the others' was.
                this.phaseRemaining -= this.star && !this.watching ? trueGameDt : gameDt;
                if (waitingForDeployPeer) this.phaseRemaining = Math.max(0, this.phaseRemaining);
            }
            // Deployment last-5s beeps (visual is HUD `.timer.urgent`). Skip once
            // we've locked in — the clock may still run for peers.
            if (this.phase === 'build' && !waitingForDeployPeer) {
                audio.tickTimerWarn(this.phaseRemaining);
            }
            if (this.phase === 'build') {
                if (this.watching) this.tickReplayPlayback();
                // hostless: no deploy clock cuts the Learner short, so a slow computer must not stretch its time
                this.tickAiThinking(this.star?.role === 'guest' ? trueGameDt : gameDt);
                if (this.phase === 'build' && this.phaseRemaining <= 0 && !waitingForDeployPeer) this.onDeployTimerExpired();
            } else if (this.phase === 'hpDraw') {
                // solo pause freezes the drain too — otherwise the souls keep
                // flying behind the menu and proceedAfterHpDraw starts the next
                // round (or ends the match) while the player is paused
                this.tickHpDraw(soloPaused ? 0 : dtSeconds);
            } else if (this.sim) {
                if (profile) {
                    this.sim.profileEnabled = true;
                    cpu.begin();
                }
                // a film renders on its own fixed step: every step of it in its frame
                this.sim.update(trueGameDt, this.filmDt !== null ? Infinity : BATTLE_STEP_BUDGET_MS);
                if (profile) {
                    cpu.end('sim');
                    simSteps = this.sim.lastProfileSteps;
                    simCpu = this.sim.lastProfile;
                    this.sim.profileEnabled = false;
                }
                const battleEvents = this.sim.consumeEvents();
                this.scenery.setIceTiles(this.sim.waterSource, this.sim.waterNow, this.sim.waterWinter, this.sim.iceRevision);
                this.particles.spawnFromEvents(battleEvents);
                this.particles.digDirt(this.sim.takeDigDirt());
                this.healFx.spawnFromEvents(battleEvents);
                this.conversionFx.spawnFromEvents(battleEvents, this.sim.actors, this.sim.renderElapsed);
                audio.spawnFromEvents(battleEvents);
                audio.syncBeamLoops(this.sim.actors);
                this.stuckBolts.spawnFromEvents(battleEvents, (i) => {
                    const a = this.sim?.actors[i];
                    if (!a) return null;
                    return {
                        // Animated units: follow the foot-aligned inner model, not the empty proxy
                        mesh: stuckBoltAttachOf(a.mesh),
                        modelId: a.unit.type.modelId ?? a.unit.type.id,
                        structure: !!a.unit.type.structure,
                        exactSeat: !!a.unit.type.wall,
                        noStick: !!a.unit.type.wall?.gate,
                        // skinned units: ride the bone under the hit (death clips carry it)
                        // (a ballista bolt asks for the body only — GPU-skinned models know theirs)
                        boneAt: (world, coreSeat, coreOnly, shield, ray) => {
                            const skin = a.mesh.userData.instancedSkin ? instancedSkinOf(a.unit.type.modelId ?? a.unit.type.id) : null;
                            return skin
                                ? instancedSkinBoneAt(a.mesh, world, skin, coreSeat, coreOnly, shield ? skin.shieldBone : undefined, ray)
                                : stuckBoltBoneAt(stuckBoltAttachOf(a.mesh), world);
                        },
                    };
                });
                this.stoneChips.spawnFromEvents(battleEvents, (x, z) => groundHeightAt(x, z));
                this.fireFx.spawnFromEvents(battleEvents);
                for (const e of battleEvents) {
                    if (e.kind === 'muzzle' && e.blast) this.projectileRenderer.muzzleBlast(e.x, e.y, e.z, e.blast.dx, e.blast.dz);
                    if (e.kind === 'explosion' && e.shell) {
                        this.fireFx.impactFlames(e.x, e.y, e.z, e.radius);
                        this.projectileRenderer.smokeColumn(e.x, e.y, e.z, e.radius);
                    }
                    if (e.kind === 'muzzle' && e.flame) {
                        const f = e.flame;
                        this.fireFx.muzzleFlash(e.x, e.y, e.z, f.dx, f.dy, f.dz, f.scale);
                    }
                }
                this.towerDebuffFx.spawnFromEvents(battleEvents);
                this.collapseFx.spawnFromEvents(battleEvents);
                wardDomeSpawnFromEvents(battleEvents);
                if (battleEvents.some((e) => e.kind === 'strongholdCollapse')) {
                    this.collapseEndedRound = true;
                }
                this.stampWearFromEvents(battleEvents);
                if (!this.clashDone) this.clashFromEvents(battleEvents);
                if (!this.birdsStartled) {
                    // the battle's first noise — a shot or a swing — startles the forest
                    const noise = battleEvents.find((e) => e.kind === 'muzzle' || e.kind === 'meleeSwing');
                    if (noise && (noise.kind === 'muzzle' || noise.kind === 'meleeSwing')) {
                        this.birdsStartled = true;
                        if (!this.hydrating) this.birds.startle(noise.x, noise.z, this.scenery.birdPerches);
                    }
                }
                // this frame's craters / flattening, without a frame of lag
                this.syncTerrainMeshes();
                const sceneryShields = livingShieldDisks(this.placement.allUnits());
                this.buildingHazardFx.spawnFromEvents(battleEvents, this.sim.actors, sceneryShields);
                this.strongholdFlags.struck(battleEvents);
                for (const ev of battleEvents) {
                    if (ev.kind === 'spellMeteor') {
                        this.meteorFx.spawnShardImpact(ev.x, ev.z, ev.at);
                    } else if (ev.kind === 'spellLightning') {
                        // cloud gathers first; bolt drops from it a moment later
                        this.cloudFx.spawnLightning(ev.x, ev.z, this.sim.elapsed, ev.y);
                    } else if (ev.kind === 'hammerCrush') {
                        this.scenery.crushInRect(
                            ev.x,
                            ev.z,
                            ev.halfWidth,
                            ev.halfDepth,
                            ev.yaw,
                            sceneryShields,
                        );
                    } else if (ev.kind === 'hazardDrip') {
                        this.oilDripFx.spawnDrip(ev.hazard, ev.x, ev.z, ev.at, {
                            scale: ev.dripScale,
                            lean: ev.dripLean,
                        });
                    } else if (ev.kind === 'death' && ev.frozen) {
                        // shattered ice: shards tumbling off the frozen body before it falls
                        const r = ev.size ?? 1;
                        const n = Math.round(8 + r * 6);
                        for (let i = 0; i < n; i++) {
                            const a = Math.random() * Math.PI * 2;
                            const out = 2.5 + Math.random() * 3.5;
                            this.iceTrailFx.emit(
                                ev.x + Math.cos(a) * r * 0.4,
                                ev.y - 0.4 + Math.random() * 0.8,
                                ev.z + Math.sin(a) * r * 0.4,
                                Math.cos(a) * out,
                                2.5 + Math.random() * 3.5,
                                Math.sin(a) * out,
                                (0.22 + Math.random() * 0.3) * Math.min(1.6, 0.7 + r * 0.3),
                                0.7 + Math.random() * 0.35,
                            );
                        }
                    } else if (ev.kind === 'convert') {
                        // flash + move instanced mesh into the new team's pool
                        this.particles.burst(ev.x, ev.y, ev.z, {
                            count: 22,
                            color: colorForBattleTeam(ev.team).hex,
                            speed: 8,
                            life: 0.55,
                            up: 5,
                        });
                        const converted = this.sim.actors.find((a) => a.index === ev.index);
                        if (converted) this.unitInstances.ensureTeam(converted.mesh, ev.team);
                    }
                }
                this.oilVisuals.sync(this.sim.hazards, this.sim.elapsed, [], false);
                this.map.flushHazardMask();
                if (profile) cpu.begin();
                this.sim.syncMeshes(); // per-frame interpolated positions
                if (profile) cpu.end('syncMeshes');
                // advance wave before tint gate so rim coverage matches this frame
                this.towerDebuffFx.update(gameDt);
                if (profile) cpu.begin();
                const crashLands = this.sim.syncBattleVisuals(this.time, (seat, x, z) =>
                    this.towerDebuffFx.waveRevealsDebuffTint(seat, x, z),
                );
                for (const p of crashLands) {
                    // soil kick + pale grit when an air wreck hits the lawn
                    this.particles.burst(p.x, p.y, p.z, {
                        count: 14,
                        color: 0x8a6a42,
                        speed: 6,
                        life: 0.5,
                        up: 5,
                    });
                    this.particles.burst(p.x, p.y + 0.15, p.z, {
                        count: 8,
                        color: 0xc4b89a,
                        speed: 3.5,
                        life: 0.6,
                        up: 3,
                        blood: true,
                    });
                }
                if (profile) cpu.end('battleVisuals');
                // Pose / foot-align before bolt follow so shafts ride the inner model
                updateAnimatedUnits(gameDt);
                updateInstancedSkins(gameDt);
                this.stuckBolts.sync();
                this.projectileRenderer.update(this.sim.projectiles, this.sim.alpha, gameDt);
                this.dragonFx.update(this.sim.renderElapsed, this.sim.actors);
                this.fireFx.setBreathTongues(this.dragonFx.getBreathTongueSamples());
                this.fireFx.splashFlames(this.dragonFx.getLandings());
                const loaded = this.sim.loadedFireSpots(this.loadedFireScratch);
                this.fireFx.syncProjectileTips(this.sim.projectiles, this.sim.alpha, this.loadedFireScratch, loaded);
                this.fireFx.update(gameDt, this.sim.hazards, this.sim.elapsed);
                this.fireFx.updateBurningActors(gameDt, this.sim.actors, this.sim.elapsed);
                updateFrostSun(this.sun.intensity);
                const battleShields = livingShieldDisks(this.placement.allUnits());
                this.buildingHazardFx.update(gameDt, this.sim.elapsed, this.dragonFx.getStreams(), this.sim.actors, battleShields, this.sim.hazards);
                this.hammerFx.update(this.sim.renderElapsed, battleShields);
                this.meteorFx.update(this.sim.renderElapsed, battleShields);
                this.cloudFx.update(this.sim.renderElapsed);
                this.conversionFx.update(this.sim.actors, this.sim.renderElapsed);
                const sim = this.sim;
                this.iceBlocks.update(sim.actors, (a) => sim.isFrozen(a), sim.renderElapsed);
                this.oilDripFx.update(this.sim.renderElapsed);
                // acid/poison/storm/meteor-shower zones + hammer charge rings
                // (hidden in cinema — same clean battle look as deploy stamps)
                if (this.hud.isUiHidden) {
                    this.spellVisuals.syncBattleMarkers([], [], this.sim.elapsed);
                } else {
                    this.spellVisuals.syncBattleMarkers(
                        this.sim.activeZoneMarkers(),
                        this.spellChargeMarkers,
                        this.sim.elapsed,
                    );
                }
                // the battle clock is the sim's own fixed-step time; the sim
                // itself stops at the deciding step, identically on any peer
                this.phaseRemaining = this.battleSeconds() - this.sim.elapsed;
                if (this.sim.finished) this.endBattlePhase();
            }
        }
        if (profile) cpu.begin();
        // in battle this already ran before the tint gate; out of battle nothing
        // else advances it, and a collapse outlives the round that caused it
        if (!this.sim) this.towerDebuffFx.update(gameDt);
        // the collapse front outlives its battle, and its own clock drives it
        this.collapseFx.update(gameDt);
        this.particles.update(gameDt);
        this.healFx.update(gameDt);
        this.stoneChips.update(gameDt);
        {
            const wardRoots: import('three').Object3D[] = [];
            for (const u of this.placement.allUnits()) {
                if (u.type.shield) wardRoots.push(u.view);
            }
            if (this.sim) {
                for (const a of this.sim.actors) {
                    if (a.unit.type.shield) wardRoots.push(a.mesh);
                }
            }
            this.syncCarriedDomes(wardRoots);
            updateWardDomes(gameDt, wardRoots);
        }
        this.acidFx.update(
            gameDt,
            this.phase === 'battle' && this.sim ? this.sim.hazards : this.oilField,
        );
        // an acid stone (the catapult's Earth rune) trails the ground acid's fumes
        if (this.phase === 'battle' && this.sim) this.acidFx.syncProjectileTrails(this.sim.projectiles, this.sim.alpha, gameDt);
        this.runeIdleFx(gameDt);
        // …a hexing one (its Wind rune) crackles with the storm's lightning
        if (this.phase === 'battle' && this.sim) this.cloudFx.syncHexTrails(this.sim.projectiles, this.sim.alpha, this.sim.renderElapsed);
        // …a frost one (its Water rune) sheds ice crystals
        // (also on the board before a battle: a weapon's idle crystals, runeIdleFx)
        this.iceTrailFx.update(this.phase === 'battle' && this.sim ? this.sim.projectiles : [], this.sim?.alpha ?? 1, gameDt);
        this.cloudFx.tickArcs(gameDt);
        // …and a dragon's acid breath sprays drops (its frost: ice crystals, in iceTrailFx)
        if (this.phase === 'battle' && this.sim) this.acidSprayFx.update(this.sim.projectiles, this.sim.alpha, gameDt);
        // units' own chimneys (the Brazen Bull's pipes) share the Stronghold's smoke pools
        this.forgeFx.updateUnitStacks(gameDt, this.unitStacks(), this.scene);
        this.updateForgeFx(gameDt);
        this.reseatStrongholdArchers();
        // riders follow their carrier's spot and facing while it is deployed (the sim carries them in battle)
        if (this.phase !== 'battle') {
            this.reseatWallPosts();
            this.reseatRiders();
        }
        this.updateStrongholdFlags();
        this.updateHordeMarkers();

        // the editor's side-switch swing owns the camera while it runs
        if (this.cameraSwing) this.applyCameraSwing(dtSeconds);
        // the pause menu opening with the controller in hand: Continue is focused
        const pauseOpen = this.hud.isPauseMenuOpen();
        if (pauseOpen && !this.padPauseWasOpen && inputMode() === 'gamepad') this.gamepad.focusOn('.mechili-pause .pause-resume');
        this.padPauseWasOpen = pauseOpen;
        if (!this.introActive && !this.outroActive && !soloPaused && !this.cameraSwing) {
            this.controls.update(dtSeconds);
            this.gamepad.update(dtSeconds);
            this.padHints.update(
                !this.gamepad.enabled ? 'none' : this.phase === 'build' && !this.watching ? 'build' : this.phase === 'battle' || this.watching ? 'battle' : 'none',
            );
            this.rig.update(dtSeconds);
            this.tutorial?.tickCamera();
            this.updateCornerCameras(dtSeconds, gameDt);
            this.updateBattleCamera(dtSeconds, gameDt);
            if (this.filmDt !== null && this.sim && this.phase === 'battle') {
                const p = this.rig.getPose();
                this.filmCameraSamples.push(this.sim.renderElapsed, p.x, p.z, p.zoom, p.heading, p.pitch);
            }
            this.recordCameraPath();
        } else if (soloPaused && !this.introActive && !this.outroActive && !this.cameraSwing) {
            // the pause menu: the pad still works its buttons (the camera stays put)
            this.gamepad.cameraLocked = true;
            this.gamepad.update(dtSeconds);
            this.gamepad.cameraLocked = false;
        }
        // Audio listener: xz on look-at (stable under orbit), y rises with the
        // camera so max zoom ducks ground SFX instead of staying "in the fight".
        {
            const t = this.rig.target;
            const cam = this.rig.camera.position;
            const groundY = this.rig.floorAt?.(t.x, t.z) ?? 0;
            const camAlt = Math.max(0, cam.y - groundY);
            // 0 = pure look-at ear; 1 = full camera altitude. Mid blend.
            const listenY = 8 + camAlt * 0.55;
            audio.setListener(t.x, t.z, listenY, camAlt);
            const fx = t.x - cam.x;
            const fy = 0 - cam.y;
            const fz = t.z - cam.z;
            const len = Math.hypot(fx, fy, fz) || 1;
            audio.setListenerOrientation(fx / len, fy / len, fz / len);
            const hazards =
                this.phase === 'battle' && this.sim ? this.sim.hazards : this.oilField;
            audio.syncHazardLoops(hazards, this.sim?.elapsed ?? 0, cam.y);
            if (this.phase === 'battle' && this.sim) {
                audio.syncStoneWhistles(this.sim.projectiles);
                audio.syncCollapseThunder(this.collapseFx.audioFronts());
            } else {
                audio.syncStoneWhistles([]);
                audio.syncCollapseThunder([]);
            }
        }
        // ambient motion runs on real time, unaffected by battle fast-forward
        // (solo pause freezes it with the rest of the match)
        if (!soloPaused) {
            this.scenery.update(dtSeconds, this.rig.camera.position, this.rig.camera.far);
        }
        // Flash the cinema scene label whenever the season turns over (manual N/X
        // keys or the automatic per-round scene) — only while cinema mode is on.
        if (this.weather) {
            const season = this.weather.season;
            if (season !== this.lastHintSeason) {
                this.lastHintSeason = season;
                this.refreshCinemaHint();
            }
        }
        this.map.setSnowCover(this.scenery.groundSnowCover);
        // deployment focus: everything outside the board shaded while placing
        {
            // only while THIS seat is placing: not locked in (also after a reload — the
            // log restores seatReady), not spectating, not in the editor, not in
            // cinema mode (Shift+C — the world in battle presentation)
            const want =
                this.phase === 'build' &&
                !this.watching &&
                !this.seatReady[this.humanSeat] &&
                this.editorMode !== 'author' &&
                !this.matchOver &&
                !this.hud.isUiHidden
                    ? 1
                    : 0;
            const step = dtSeconds / DEPLOY_SHADE_FADE_S;
            if (want > this.deployShade) this.deployShade = Math.min(want, this.deployShade + step);
            else if (want < this.deployShade) this.deployShade = Math.max(want, this.deployShade - step);
            setDeployShade(this.deployShade);
            this.map.setDeployShade(this.deployShade);
        }
        // deployment grid: the single-cell lines only while a unit is being positioned,
        // and the tiles the other units stand on tinted with them
        if (this.phase === 'build' && this.placement.repositioning) this.map.setOccupiedCells(this.placement.occupiedCellsOfOthers());
        this.map.updateCellGrid(
            this.phase === 'build' && this.placement.repositioning,
            dtSeconds,
            this.placement.focusPoint,
        );
        this.postFx.setSnowCover(this.scenery.groundSnowCover);
        setParticleSnowCover(this.scenery.groundSnowCover);
        this.map.setHazardTime(this.time);
        // Battle already advanced mixers before stuckBolts.sync above.
        if (this.phase !== 'battle') {
            updateAnimatedUnits(gameDt); // rigged walk/fire — scales with battle speed
            updateInstancedSkins(gameDt); // GPU-skinned packs idle in deployment too
        }
        // Hide “you can move me” hints + disable visual repositioning once
        // End Deployment has locked this seat in.
        this.placement.repositioningEnabled = this.playerCanAct;
        this.placement.update(this.time, gameDt);
        // (the walls being drawn join like standing ones)
        const drawn = this.placement.wallLinePreviews();
        this.wallJoins.update(drawn.length > 0 ? [...this.placement.allUnits(), ...drawn] : this.placement.allUnits(), (u) =>
            this.placement.seenPose(u),
        );
        this.gateDoors.update(this.placement.allUnits(), this.phase === 'battle' ? (this.sim?.actors ?? null) : null, gameDt);
        this.updateLandings();
        this.birds.update(gameDt);
        // the grass lies down under the plates placed this frame (read by the next scenery update)
        this.scenery.setGrassClearRects(this.placement.takeGroundPlates());
        if (this.phase === 'build' && !this.hud.isUiHidden) this.syncTacticVisuals();
        if (profile) cpu.end('world/ui');
        if (profile) cpu.begin();
        // dyed by its rune (the last one socketed): the dragon, bull, catapult, archer, ballista
        for (const unit of this.placement.allUnits()) {
            if (!unit.type.breath) continue;
            const tint = BREATH_BODY_TINT[breathElement(unit.type, unit.items) ?? 'heat'];
            for (const m of unit.members) if (m.mesh.userData.instanced) this.unitInstances.setBodyTint(m.mesh, tint);
        }
        this.unitInstances.sync(gameDt, this.phase === 'battle');
        this.wallBatches.sync();
        if (profile) cpu.end('instances');
        if (profile) cpu.begin();
        this.updateBlobShadows();
        this.tickShadowMapUpdate();
        this.updateSandWear();
        this.updateFootDust();
        this.updateSelectionUi();
        this.drainStarRemoteQueue();
        this.drainSpectateQueue();
        const waitingForPeer =
            (this.star !== null &&
                !this.matchOver &&
                ((this.phase === 'build' && this.deployReady.player && !this.deployReady.enemy) ||
                    (this.awaitingCards && this.round === 0 && this.starterPicked[this.humanSeat]) ||
                    this.battleAnnounced)) ||
            // locked in (solo vs AI too): hide shop / End Deployment — without
            // this, solo showed a clickable End Deployment that no-op'd while
            // waiting on the bot (or after a resume that never re-ran the AI)
            (this.phase === 'build' && !this.matchOver && !!this.seatReady[this.humanSeat]) ||
            // spectating: nothing here is ever "mine" to act on — reuse the
            // same full-hide treatment for the whole build UI, not just the
            // few individual gates (playerCanAct, canUndo, round-card
            // offers) patched above. A replay shows its seat's shop and
            // money instead, read-only (Hud's replay view).
            (this.watching && !this.replayLog);
        // team modes: a teammate on my own side may have locked in deployment
        // already while I haven't clicked yet — deployReady.player only
        // flips once EVERY seat on my side has, so this needs its own check
        const allyLockedIn =
            this.phase === 'build' &&
            !this.deployReady.player &&
            seatIdsOf(this.seats, 'player').some(
                (seat) => seat !== this.humanSeat && this.seatReady[seat],
            );
        this.hud.setPhase(
            this.round,
            this.phase,
            this.replayDeployLeft() ?? this.phaseRemaining,
            waitingForPeer,
            allyLockedIn,
            this.watching,
            this.watching && !!this.replayLog,
        );
        this.hud.setSealSign(this.sealSign, this.sealSecrets?.brokenRound);
        if (this.watching) this.onReplayPhase?.(this.phase, this.hud.isUiHidden);
        // live countdown on the "Waiting…" seat-drop notice — re-render
        // only when the displayed second actually changes, not every frame.
        // matchOver-gated too: finishMatch/resumeIfAllClear already null
        // this out on every known match-end path, but this is the one
        // per-frame spot that would otherwise re-summon a stale notice on
        // the very next tick if some future path ever misses that.
        if (this.suspendDeadline !== null && !this.matchOver) {
            const remainingS = Math.max(0, Math.ceil((this.suspendDeadline - performance.now()) / 1000));
            if (remainingS !== this.lastSuspendNoticeSecond) {
                this.lastSuspendNoticeSecond = remainingS;
                this.showSuspendNotice();
            }
        }
        this.hud.setUndoVisible(this.canUndo());
        this.hud.setSoldOut(this.types.roster.filter((type) => type.extra && this.dispatcher.buysLeft(this.humanSeat, type) <= 0).map((type) => type.id));
        this.hud.setDeploys(
            this.deployState.used[this.humanSeat]!,
            this.deployState.limit[this.humanSeat]! + this.deployState.extra[this.humanSeat]!,
            this.settings.deploy.extrasBudgetPerRound - this.deployState.extrasSpent[this.humanSeat]!,
        );
        {
            const balance = this.economy.balance(this.humanSeat);
            const packs = this.groupRuneTargets();
            if (packs.length > 0) {
                const each = this.runeCost(0);
                const total = this.runeCostFor(packs.length);
                // a step per purchase would make the runes differ in price: then the sum
                // "1×50" too: the × says the rune goes straight onto the selection
                // (a price that steps per purchase: the sum instead)
                const label = total === each * packs.length ? `${packs.length}×${each}` : String(total);
                this.hud.setShopRuneCost(total, balance, label);
            } else if (this.forgeSelectedForRunes()) {
                // the Stronghold selected: the rune goes straight into its forge
                this.hud.setShopRuneCost(this.runeCost(0), balance, `1×${this.runeCost(0)}`);
            } else {
                this.hud.setShopRuneCost(this.runeCost(0), balance);
            }
        }
        {
            const oven = this.forgeSlots.player ?? [];
            const pool = this.fusingForge ? this.teamForgePool('player') : [];
            this.hud.setForgeRecipeContext(
                pool,
                oven.filter((s): s is ForgeSlot => !!s).map((s) => s.itemId),
                resolveForge(this.types, oven, pool).product !== null,
            );
        }
        this.hud.setInventory(this.hudViews.inventoryView(), this.hudViews.tacticsView());
        this.hud.setItemGhostDropReady(this.placement.itemDropHovering);
        const enemyInv = this.hudViews.enemyInventoryView();
        this.hud.setEnemyInventory(enemyInv.items, enemyInv.tactics, {
            sellAbility: enemyInv.sellAbility,
        });
        this.hud.setEnemyForgeOven(this.hudViews.enemyForgeOvenView());
        this.hud.setRoundCardPicks(
            this.hudViews.roundCardPicksView('player'),
            this.hudViews.enemyActionIntelVisible() ? this.hudViews.roundCardPicksView('enemy') : [],
        );
        // rally sync is folded into syncTacticVisuals during build; in battle
        // keep a route visible while any living mech is still marching on it
        // (cinema hides these with the other spell ground chrome)
        if (this.phase === 'battle') {
            this.rallyVisuals.sync(
                this.hud.isUiHidden ? [] : (this.sim?.activeRallyRoutes() ?? []),
                null,
            );
        }
        this.hud.setSupply(this.economy.balance(this.humanSeat));
        this.hud.setLevelAllGlobal(this.playerCanAct ? this.globalLevelUpInfo() : null);
        this.refreshShopHud();
        this.paintHudHp();
        this.hud.layout();
        if (profile) cpu.end('hud');
        if (profile) cpu.begin();
        updateScreenShake(dtSeconds);
        if (!this.filmSkipDraw) this.renderFrame();
        if (profile) cpu.end('render');
        // the overlay's numbers (sorting the instance pools, walking every unit) only when it shows
        if (this.debug.isEnabled) {
            let mechs = 0;
            let mobile: number | undefined;
            let softCrowd: boolean | undefined;
            if (this.sim) {
                mechs = this.sim.actors.length;
                mobile = this.sim.lastMobileCount;
                softCrowd = this.sim.lastSoftCrowd;
            } else {
                for (const u of this.placement.allUnits()) {
                    mechs += u.members.length;
                    if (!u.type.structure) {
                        for (const m of u.members) {
                            if (!m.mesh.userData.dead) mobile = (mobile ?? 0) + 1;
                        }
                    }
                }
                if (mobile === undefined) mobile = 0;
                softCrowd = mobile <= SOFT_CROWD_LIMIT;
            }
            const instSnap = this.unitInstances.debugSnapshot();
            const cam = this.rig.camera.position;
            const look = this.rig.target;
            const groundUnderCam = this.rig.floorAt?.(cam.x, cam.z) ?? 0;
            const dx = cam.x - look.x;
            const dy = cam.y - look.y;
            const dz = cam.z - look.z;
            this.debug.update(this.pixiApp, this.renderer, this.scene, {
                units: this.placement.unitCount,
                mechs,
                mobile,
                softCrowd,
                softCrowdLimit: SOFT_CROWD_LIMIT,
                phase: this.phase,
                round: this.round,
                instanceCount: instSnap.instances,
                instancePools: instSnap.pools,
                instanceLines: instSnap.lines,
                cpu: profile ? cpu.snapshot() : undefined,
                simCpu: simCpu,
                simSteps: simSteps || undefined,
                weatherLines: this.weather?.debugLines(),
                aiLines: this.aiDebugLines(),
                effectLines: this.effectToggles.debugLines(),
                camHeight: cam.y - groundUnderCam,
                camLookDist: Math.hypot(dx, dy, dz),
                camLookXZ: Math.hypot(dx, dz),
            }, dtSeconds);
        }

        if (this.onStateCheckpoint && !this.star && !this.matchOver && !this.hydrating) {
            this.persistTimer += dtSeconds;
            // real-world cadence (not gameDt) — 1s is enough; unload hooks
            // catch reloads, and a hard crash only loses ~1s / ~8s sim at 8×
            if (this.persistTimer >= 1) {
                this.persistTimer = 0;
                this.onStateCheckpoint();
            }
        }
    }

    /** where each running or heavy unit last kicked up dust (render-only) */
    private readonly dustLast = new WeakMap<Actor, { x: number; z: number }>();

    /** Dust behind what runs or weighs a lot, as long as the ground is bare. */
    private updateFootDust(): void {
        if (this.phase !== 'battle' || !this.sim || prefs().groundEffects !== 'high' || (this.weather?.groundSnow ?? 0) > 0.25) return;
        for (const a of this.sim.actors) {
            const t = a.unit.type;
            if (!a.alive || a.altitude > 0 || t.structure || t.extra || t.flying || t.boat || (t.speed < 5.5 && a.radius < 1.6)) continue;
            const last = this.dustLast.get(a);
            if (!last) {
                this.dustLast.set(a, { x: a.rx, z: a.rz });
                continue;
            }
            const far = Math.hypot(a.rx - last.x, a.rz - last.z);
            if (far < 1.6 + a.radius) continue;
            last.x = a.rx;
            last.z = a.rz;
            // (a jump — a swap, a throw — leaves no trail)
            if (far < 6) this.particles.kickDust(a.rx, worldHeightAt(a.rx, a.rz), a.rz, Math.min(2.2, 0.7 + a.radius * 0.5));
        }
    }

    /**
     * Visual-only: ground mechs stamp sandy wear as they walk. Throttled via
     * the map's mask flush; flyers/structures/extras leave no trail.
     * Sand (R) washes blood/scorch back when units walk over gore.
     */
    private updateSandWear(): void {
        if (prefs().groundEffects === 'off') {
            this.map.flushSandMask();
            return;
        }
        if (!this.sandBootstrapped && this.map.sandReady) {
            this.placement.restampGroundSand();
            this.sandBootstrapped = true;
        }
        if (this.phase === 'battle' && this.sim) {
            const stepMin = prefs().groundEffects === 'medium' ? 1.4 : 0.75;
            for (const a of this.sim.actors) {
                if (!a.alive || a.altitude > 0) continue;
                const t = a.unit.type;
                // big hoofed bodies print only where a hoof comes down — any side, a few prints
                if (this.stampHoofprints(a)) continue;
                // horde packs are numerous enough that even normal per-unit
                // wear stamping (same rate as a player's army) turns the
                // whole board sandy within a match, with a hard rectangular
                // edge at the board boundary (marching units outside never
                // stamp at all) — so horde never stamps ground wear, on or
                // off the board
                if (t.structure || t.extra || t.flying || a.unit.team === 'horde') continue;
                if (t.steps && prefs().groundEffects !== 'medium') {
                    this.stampSteps(a);
                    continue;
                }
                const prev = this.sandLastPos.get(a);
                if (!prev) {
                    this.sandLastPos.set(a, { x: a.x, z: a.z });
                    continue;
                }
                const dist = Math.hypot(a.x - prev.x, a.z - prev.z);
                if (dist < stepMin) continue;
                const w = this.map.sandStampWeight(t);
                // slightly stronger than pure wear so footsteps reclaim bloody/scorched ground
                this.map.stampSand(a.x, a.z, Math.max(a.radius * 1.35, 0.9) * Math.sqrt(w), 0.08 * w);
                prev.x = a.x;
                prev.z = a.z;
            }
        }
        this.map.flushSandMask();
    }

    /**
     * A biped's footprints (UnitType.steps), render-only. With its model's feet (ModelSpec
     * hoofprints bones): a print where a foot is set down — the moment it stops swinging
     * forward and starts sliding back under the walking body (its walk clips lift the feet
     * too little to read heights, and this holds even when the clip's pace doesn't match the
     * ground's). Without: every step's length walked, a print to the side, the feet taking turns.
     */
    private stampSteps(a: Actor): void {
        const t = a.unit.type;
        const spec = typeof t.steps === 'object' ? t.steps : {};
        const h = t.height ?? 2 * t.meshScale;
        const r = Math.max(0.2, h * (spec.size ?? 0.04));
        const strength = spec.strength ?? 0.45;
        const modelId = t.modelId ?? t.id;
        const skin = hoofprintsOf(modelId) ? instancedSkinOf(modelId) : null;
        if (skin?.feet?.length) {
            let s = this.stepFeet.get(a);
            if (!s) {
                s = { bx: a.x, bz: a.z, feet: skin.feet.map(() => ({ x: NaN, z: NaN, swing: false })) };
                this.stepFeet.set(a, s);
            }
            const dbx = a.x - s.bx;
            const dbz = a.z - s.bz;
            const db = Math.hypot(dbx, dbz);
            s.bx = a.x;
            s.bz = a.z;
            for (let i = 0; i < skin.feet.length; i++) {
                if (instancedSkinFoot(a.mesh, skin, i, _hoof) === null || !Number.isFinite(_hoof.x)) continue;
                const f = s.feet[i]!;
                const fx = f.x;
                const fz = f.z;
                f.x = _hoof.x;
                f.z = _hoof.z;
                // standing (or the first look): nothing to tell
                if (Number.isNaN(fx) || db < 1e-4) continue;
                // the foot's pace along the way walked, against the body's: + swings ahead, − slides back
                const rel = ((_hoof.x - fx - dbx) * dbx + (_hoof.z - fz - dbz) * dbz) / (db * db);
                if (rel > 0.3) f.swing = true;
                else if (f.swing && rel < -0.3) {
                    f.swing = false;
                    this.map.stampSand(_hoof.x, _hoof.z, r, strength);
                }
            }
            return;
        }
        const last = this.stepLast.get(a);
        if (!last) {
            this.stepLast.set(a, { x: a.x, z: a.z, left: true });
            return;
        }
        const dx = a.x - last.x;
        const dz = a.z - last.z;
        const d = Math.hypot(dx, dz);
        if (d < h * (spec.stride ?? 0.375)) return;
        // to the side of the way it went: left foot left of it, then the right
        const side = (last.left ? 1 : -1) * h * (spec.width ?? 0.06);
        this.map.stampSand(a.x + (-dz / d) * side, a.z + (dx / d) * side, r, strength);
        last.x = a.x;
        last.z = a.z;
        last.left = !last.left;
    }

    /**
     * A unit with hoofprints stamps a print where each of its model's feet touches down
     * after being lifted (render-only, from the live skinned pose). True when the actor
     * prints this way, so the caller skips the body-wide wear trail.
     */
    private stampHoofprints(a: Actor): boolean {
        if (!a.unit.type.hoofprints) return false;
        const modelId = a.unit.type.modelId ?? a.unit.type.id;
        const prints = hoofprintsOf(modelId);
        const skin = prints ? instancedSkinOf(modelId) : null;
        if (!prints || !skin?.feet?.length) return false;
        const r = prints.size * a.unit.type.meshScale;
        if (prints.track) {
            // wheels never lift: a print under each hub every `spacing` rolled — a line per wheel
            const step = r * (prints.spacing ?? 1.2);
            let last = this.wheelLast.get(a);
            if (!last) this.wheelLast.set(a, (last = skin.feet.map(() => ({ x: NaN, z: NaN }))));
            for (let i = 0; i < skin.feet.length; i++) {
                if (instancedSkinFoot(a.mesh, skin, i, _hoof) === null) continue;
                if (!Number.isFinite(_hoof.x) || !Number.isFinite(_hoof.z)) continue;
                const l = last[i]!;
                if (Number.isNaN(l.x)) {
                    l.x = _hoof.x;
                    l.z = _hoof.z;
                    continue;
                }
                if (Math.hypot(_hoof.x - l.x, _hoof.z - l.z) < step) continue;
                l.x = _hoof.x;
                l.z = _hoof.z;
                this.map.stampSand(_hoof.x, _hoof.z, r, prints.strength ?? 0.45);
            }
            return true;
        }
        let down = this.feetDown.get(a);
        if (!down) this.feetDown.set(a, (down = skin.feet.map(() => true)));
        for (let i = 0; i < skin.feet.length; i++) {
            const h = instancedSkinFoot(a.mesh, skin, i, _hoof);
            if (h === null) continue;
            if (down[i] && h > (prints.lift ?? 0)) down[i] = false;
            else if (!down[i] && h < (prints.down ?? 0)) {
                down[i] = true;
                // the wear mask is ~0.4 world units per texel: a print needs a few texels and a hard press
                this.map.stampSand(_hoof.x, _hoof.z, r, prints.strength ?? 0.45);
            }
        }
        return true;
    }

    /**
     * The ward domes engines carry (Rolling Ward, Actor.dome): one dome mesh over each while its
     * pool lasts, following it; gone when it breaks, the engine falls or the battle ends.
     */
    /**
     * Each body that carries a talent's dome (Rolling Ward): in battle the sim's actors (their
     * live pools), before it the deployed packs' members (owned talents; an
     * enemy's only when its intel shows).
     */
    private carriedOf<T>(pick: (tech: import('./units').TechDef) => T | undefined): { key: object; at: import('three').Object3D; spec: T; unit: Unit; actor?: Actor }[] {
        const out: { key: object; at: import('three').Object3D; spec: T; unit: Unit; actor?: Actor }[] = [];
        const specOf = (type: UnitType, seat: SeatId): T | undefined => {
            for (const tech of this.types.talentsOf(type)) {
                const spec = pick(tech);
                if (spec !== undefined && this.unitHasTech(seat, type.id, tech.id)) return spec;
            }
            return undefined;
        };
        if (this.sim) {
            for (const a of this.sim.actors) {
                const spec = specOf(a.unit.type, a.unit.seat);
                if (spec !== undefined) out.push({ key: a, at: a.mesh, spec, unit: a.unit, actor: a });
            }
            return out;
        }
        for (const unit of this.placement.allUnits()) {
            if (unit.consumed || unit.destroyed || !this.placement.enemyIntelVisible(unit)) continue;
            const spec = specOf(unit.type, unit.seat);
            if (spec === undefined) continue;
            for (const m of unit.members) out.push({ key: m.mesh, at: m.mesh, spec, unit });
        }
        return out;
    }

    private syncCarriedDomes(wardRoots: import('three').Object3D[]): void {
        const keep = new Set<object>();
        for (const c of this.carriedOf((t) => t.carriedShield)) {
            const a = c.actor;
            if (a && (!a.alive || !a.dome || a.dome.hp <= 0)) continue;
            keep.add(c.key);
            let mesh = this.carriedDomes.get(c.key);
            if (!mesh) {
                const team = c.unit.team === 'horde' ? 'horde' : c.unit.team === 'enemy' ? 'enemy' : 'player';
                mesh = createWardDomeMesh(c.spec.radius, c.spec.height / c.spec.radius, team);
                this.scene.add(mesh);
                this.carriedDomes.set(c.key, mesh);
            }
            c.at.getWorldPosition(_domeAt);
            mesh.position.set(_domeAt.x, worldHeightAt(_domeAt.x, _domeAt.z), _domeAt.z);
            wardRoots.push(mesh);
        }
        for (const [key, mesh] of this.carriedDomes) {
            if (keep.has(key)) continue;
            // (its geometry is the shared one of that radius: only the material is its own)
            this.scene.remove(mesh);
            (mesh.material as import('three').Material).dispose();
            this.carriedDomes.delete(key);
        }
    }

    /** Blood under hits/kills, scorch under blasts — same wear mask as sand. */
    private stampWearFromEvents(events: readonly SimEvent[]): void {
        if (prefs().groundEffects === 'off') return;
        for (const e of events) {
            if (e.kind === 'scorch') {
                this.map.stampScorch(e.x, e.z, e.radius, e.strength);
                continue;
            }
            if (e.kind === 'impact' && e.y > 0.25) {
                if (e.scar === false) {
                    // VFX-only hit (e.g. mortar stones) — no ground wear stamp
                } else if (e.flesh) {
                    const mul = e.bloodScale ?? 1;
                    this.map.stampBlood(e.x, e.z, 1.1 * Math.max(0.35, mul), 0.55 * Math.min(mul, 1), e.blood);
                } else {
                    // grit / soot under masonry and other non-flesh hits
                    this.map.stampScorch(e.x, e.z, e.masonry ? 1.6 : 1.1, e.masonry ? 0.28 : 0.14);
                }
            } else if (e.kind === 'death') {
                if (e.wear === 'ash') {
                    // Structures: brick debris only — no ground ash scar
                    if (e.structure) continue;
                    const r = e.ashScorch?.radius ?? (e.big ? 10 : 7);
                    const s = e.ashScorch?.strength ?? (e.big ? 0.7 : 0.55);
                    this.map.stampScorch(e.x, e.z, r, s);
                } else if (e.wear === 'blood') {
                    const mul = e.bloodScale ?? 1;
                    if (e.squash) {
                        // squashed under a vehicle: the blood that flew off lands to both sides of
                        // the track (where its jets go), so the spot itself keeps only a little
                        for (const side of [-1, 1]) {
                            const sx = -e.squash.dz * side;
                            const sz = e.squash.dx * side;
                            this.map.stampBlood(e.x + sx * 4.5, e.z + sz * 4.5, 1.1, 0.35, e.blood);
                            this.map.stampBlood(e.x + sx * 7, e.z + sz * 7, 0.7, 0.25, e.blood);
                        }
                    }
                    this.map.stampBlood(
                        e.x,
                        e.z,
                        (e.big ? 2.4 : 1.35) * mul,
                        Math.min(1, (e.big ? 0.75 : 0.65) * Math.min(mul, 1.5)),
                        e.blood,
                    );
                }
            } else if (e.kind === 'explosion') {
                if (e.scar === false) {
                    // VFX-only blast (e.g. ogre cleave) — no ground wear stamp
                } else if (e.rect) {
                    // rectangular scar = hit zone (the strike's rect + yaw)
                    this.map.stampWearOrientedRect(
                        e.x,
                        e.z,
                        e.rect.halfWidth,
                        e.rect.halfDepth,
                        e.rect.yaw,
                        { sand: e.heavy ? 0.28 : 0.14, scorch: e.heavy ? 0.55 : 0.2 },
                    );
                } else {
                    const scorchR = Math.max(e.radius * (e.heavy ? 1.15 : 0.9), 2);
                    this.map.stampScorch(e.x, e.z, scorchR, e.heavy ? 0.55 : 0.16);
                    if (e.heavy) {
                        this.map.stampScorch(e.x, e.z, scorchR * 1.35, 0.28);
                    }
                }
            } else if (e.kind === 'groundFire') {
                // Orange-tier only: permanent scar seed. Tongues tier uses live charcoal
                // from the hazard mask (clears when the blaze dies).
                if (e.scar !== false && prefs().fireVfx === 'low') {
                    this.map.stampScorch(e.x, e.z, Math.max(e.radius * 0.55, 1.4), 0.22);
                }
            } else if (e.kind === 'groundFrost') {
                // a frost drip lands: a puff of glittering ice mist off the ground
                this.particles.burst(e.x, e.y + 0.4, e.z, { count: 10, color: 0xe8f6ff, speed: Math.max(2, e.radius * 0.35), life: 0.7, up: 1.2, spread: 1 });
            } else if (e.kind === 'towerDebuff') {
                const seed = Math.imul(Math.floor(e.x * 1000) ^ Math.floor(e.z * 1000), 0x9e3779b1);
                this.map.stampScorchIrregular(e.x, e.z, 7, 0.6, seed);
                this.map.stampScorchIrregular(e.x, e.z, 11, 0.25, seed + 1);
            }
        }
    }

    /**
     * Once per frame: copy whatever part of the board relief changed (a battle
     * effect, a reset, an editor stroke) into the board and deploy-grid meshes,
     * and move the board's decorations onto it — just that rectangle.
     */
    private syncTerrainMeshes(): void {
        const rect = this.map.terrain.takeDirty();
        if (rect) {
            this.map.terrain.writeToGeometry(this.groundMesh.geometry, rect);
            this.map.terrain.writeToGeometry(this.gridOverlay.geometry, rect);
            // Moving the decorations onto the new ground walks every one in the world, so it
            // runs a few times a second on the union of what changed, not once per frame — melts,
            // craters and rising ridges change the ground on nearly every frame of a battle.
            const b = this.map.terrain.worldBounds(rect);
            const p = this.pendingReseat;
            this.pendingReseat = p
                ? {
                      minX: Math.min(p.minX, b.minX),
                      maxX: Math.max(p.maxX, b.maxX),
                      minZ: Math.min(p.minZ, b.minZ),
                      maxZ: Math.max(p.maxZ, b.maxZ),
                  }
                : b;
        }
        if (this.pendingReseat) {
            const now = performance.now();
            if (now - this.lastReseatAt >= 250) {
                this.lastReseatAt = now;
                this.scenery.reseatGroundedDecorations(this.pendingReseat);
                this.pendingReseat = null;
            }
        }
    }

    /**
     * Living mech under the click: 3D collider / structure-mesh ray first,
     * then a soft screen-distance fallback so tiny mechs stay easy to tap.
     */
    private pickActor(e: PointerEvent): Actor | null {
        if (!this.sim) return null;
        const rect = this.pixiApp.canvas.getBoundingClientRect();
        const sx = e.clientX - rect.left;
        const sy = e.clientY - rect.top;
        const w = rect.width;
        const h = rect.height;

        const raycaster = this.rig.setPickRay(sx, sy, w, h);
        const ray = raycaster.ray;
        let bestRay: Actor | null = null;
        let bestRayT = Infinity;
        let bestScreen: Actor | null = null;
        let bestScreenD = Infinity;

        // garrison posts (Stronghold archers) only once their keep or a fellow post is selected
        const sel = this.selectedActor?.unit ?? null;
        for (const a of this.sim.actors) {
            if (!a.alive) continue;
            const t = a.unit.type;
            const host = a.unit.hostUnitId;
            if (host != null && !(sel && (sel.id === host || sel.hostUnitId === host))) continue;

            forEachPickSphere(
                t,
                a.rx,
                a.footY,
                a.rz,
                (cx, cy, cz, r) => {
                    const hitT = raySphereT(ray, cx, cy, cz, r);
                    if (hitT !== null && hitT < bestRayT) {
                        bestRayT = hitT;
                        bestRay = a;
                    }
                },
                a.facing,
            );

            // towers keep real meshes — catch antenna / overhang the spheres miss
            if (t.structure && a.mesh && !a.mesh.userData.instanced) {
                const meshT = rayMeshT(raycaster, a.mesh);
                if (meshT !== null && meshT < bestRayT) {
                    bestRayT = meshT;
                    bestRay = a;
                }
            }

            const groundY = a.altitude > 0 ? 0 : groundHeightAt(a.rx, a.rz);
            const screen = this.rig.worldToScreen(
                a.rx,
                groundY + a.altitude + t.meshScale * 0.55,
                a.rz,
                w,
                h,
            );
            if (!screen) continue;
            const d = Math.hypot(screen.x - sx, screen.y - sy);
            const pickRadius = Math.max(28, t.meshScale * 22);
            if (d < pickRadius && d < bestScreenD) {
                bestScreenD = d;
                bestScreen = a;
            }
        }
        return bestRay ?? bestScreen;
    }

    /** the target marks these seats set, on any unit (see setTargetMark) */
    private targetMarksBy(seats: ReadonlySet<SeatId>): { unitId: number; seat: SeatId }[] {
        const out: { unitId: number; seat: SeatId }[] = [];
        for (const u of this.placement.allUnits()) {
            u.targetBy.forEach((_v, seat) => {
                if (seats.has(seat) && isTargetMarked(u, seat)) out.push({ unitId: u.id, seat });
            });
        }
        return out;
    }

    /** what the battle overlays read of the match — live, through getters */
    private overlaysHost(): BattleOverlaysHost {
        const game = this;
        return {
            get phase() { return game.phase; },
            get sim() { return game.sim; },
            get selectedActor() { return game.selectedActor; },
            get placement() { return game.placement; },
            get map() { return game.map; },
            get seats() { return game.seats; },
            get settings() { return game.settings; },
            get economy() { return game.economy; },
            get types() { return game.types; },
            get hoveredTech() { return game.hoveredTech; },
            get enemyIntelSnapshot() { return game.enemyIntelSnapshot; },
            get uiHidden() { return game.hud.isUiHidden; },
            revealEnemyDeployIntel: () => this.revealEnemyDeployIntel(),
            resolvedStats: (unit) => this.resolvedStats(unit),
            levelScaleOf: (unit, kind) => this.levelScaleOf(unit, kind),
            seatRank: (seat) => this.seatRank(seat),
            unitHasTech: (seat, typeId, techId) => this.unitHasTech(seat, typeId, techId),
            loadoutOf: (seat) => this.loadoutOf(seat),
        };
    }

    /** what the details pane reads of the match — live, through getters */
    private selectionInfoHost(): SelectionInfoHost {
        const game = this;
        return {
            moatOffer: (u) => game.moatOffer(u),
            get phase() { return game.phase; },
            get round() { return game.round; },
            get sim() { return game.sim; },
            get placement() { return game.placement; },
            get types() { return game.types; },
            get settings() { return game.settings; },
            get rules() { return game.rules; },
            get seats() { return game.seats; },
            get humanSeat() { return game.humanSeat; },
            get economy() { return game.economy; },
            get techTree() { return game.techTree; },
            get tutorial() { return game.tutorial; },
            get editorMode() { return game.editorMode; },
            get playerCanAct() { return game.playerCanAct; },
            get armedItem() { return game.armedItem; },
            get itemInventory() { return game.itemInventory; },
            get forgeSlots() { return game.forgeSlots; },
            get runeWorks() { return game.runeWorks; },
            forgedRuneId: (seat: SeatId, id: string, level?: number) => game.forgedRuneId(seat, id, level),
            get fusingForge() { return game.fusingForge; },
            get forgeSpellOwned() { return game.forgeSpellOwned; },
            get buildingIntelSnapshot() { return game.buildingIntelSnapshot; },
            deployLeft: () => {
                const d = this.deployState;
                const seat = this.humanSeat;
                return (d.limit[seat] ?? 0) + (d.extra[seat] ?? 0) - (d.used[seat] ?? 0);
            },
            resolvedStats: (unit) => this.resolvedStats(unit),
            resolvedStatsView: (unit) => this.resolvedStatsView(unit),
            levelInfo: (u) => this.levelInfo(u),
            levelScaleOf: (unit, kind, level, innateOnly) => this.levelScaleOf(unit, kind, level, innateOnly),
            levelUpInfo: (u, lv) => this.levelUpInfo(u, lv),
            levelPostedInfo: (host) => this.levelSumOf(this.levelablePostedOn(host)) ?? undefined,
            newSaleValue: (u) => this.newSaleValue(u),
            intelTechOwned: (u) => this.intelTechOwned(u),
            intelBuildingSeat: (u, seat) => this.intelBuildingSeat(u, seat),
            ownerName: (team, seat) => this.ownerName(team, seat),
            unitHasTech: (seat, typeId, techId) => this.unitHasTech(seat, typeId, techId),
            loadoutOf: (seat) => this.loadoutOf(seat),
            canDropArmedItemOn: (unit) => this.canDropArmedItemOn(unit),
            canDropForgeOn: (unit) => this.canDropForgeOn(unit),
            forgeSpellsOf: (seat) => this.forgeSpellsOf(seat),
            teamForgePool: (team) => this.teamForgePool(team),
            yearAttackerTeam: () => this.yearAttackerTeam(),
        };
    }

    /** what the HUD views read of the match — live, through getters */
    private hudViewsHost(): HudViewsHost {
        const game = this;
        return {
            get phase() { return game.phase; },
            get round() { return game.round; },
            get placement() { return game.placement; },
            get types() { return game.types; },
            get settings() { return game.settings; },
            get seats() { return game.seats; },
            get humanSeat() { return game.humanSeat; },
            get tutorial() { return game.tutorial; },
            get dispatcher() { return game.dispatcher; },
            get playerCanAct() { return game.playerCanAct; },
            get deployReady() { return game.deployReady; },
            get armedItem() { return game.armedItem; },
            get armedItemIndex() { return game.armedItemIndex; },
            get armedTactic() { return game.armedTactic; },
            get armedTacticIndex() { return game.armedTacticIndex; },
            get itemInventory() { return game.itemInventory; },
            get tacticInventory() { return game.tacticInventory; },
            get sellState() { return game.sellState; },
            get forgeSlots() { return game.forgeSlots; },
            get rallyRoutes() { return game.rallyRoutes; },
            get oilStamps() { return game.oilStamps; },
            get spellStamps() { return game.spellStamps; },
            get enemyIntelSnapshot() { return game.enemyIntelSnapshot; },
            get buildingIntelSnapshot() { return game.buildingIntelSnapshot; },
            revealEnemyDeployIntel: () => this.revealEnemyDeployIntel(),
        };
    }

    /** the sell spell in hand: what each piece brings, over every piece it can take */
    private syncSaleTags(): void {
        const tags: SaleTag[] = [];
        let hovered: number | null = null;
        if (this.armedTactic === SELL_UNIT_ID && this.phase === 'build' && this.playerCanAct && !this.hud.isUiHidden) {
            const { width, height } = this.wrapper.getBoundingClientRect();
            for (const u of this.placement.allUnits()) {
                // (a crew on its wall or tower can't be clicked on its own: no tag of its own either)
                if (!this.placement.garrisonPickable(u)) continue;
                const value = this.dispatcher.saleValue(this.humanSeat, u);
                if (value === null) continue;
                const { x, z } = u.view.position;
                const feet = u.pinnedY ?? groundHeightAt(x, z) + (u.flightCeiling() > 0 ? u.memberBaseY() : 0);
                const s = this.rig.worldToScreen(x, feet + getUnitVisualHeight(u.type.modelId ?? u.type.id) * u.visualHeightScale() + 1, z, width, height);
                if (s && s.x > 0 && s.y > 0 && s.x < width && s.y < height + 20) tags.push({ id: u.id, value, x: s.x, y: s.y });
            }
            const pointer = this.placement.lastPointer;
            hovered = (pointer && this.placement.unitAtPoint(pointer.x, pointer.y)?.id) ?? null;
        }
        if (tags.length > 0) this.saleTags ??= new SaleTags(this.wrapper);
        this.saleTags?.sync(tags, hovered);
    }

    private updateSelectionUi(): void {
        if (this.disposed) return;
        this.overlays.update();
        this.syncSaleTags();
        if (this.phase === 'battle' && this.sim) {
            if (this.selectedActor && !this.selectedActor.alive) this.selectedActor = null;
            this.hpBars.update(
                this.sim.actors,
                this.rig.camera,
                this.pixiApp.screen.width,
                this.pixiApp.screen.height,
                this.selectedActor,
                this.sim.elapsed,
            );
            this.hud.setSelection(this.selectedActor ? this.selectionInfo.actorInfo(this.selectedActor) : null);
        }
        let buildInfo: SelectionInfo | null = null;
        if (this.phase !== 'battle' || !this.sim) {
            // formations are move-only — no shared details across mixed packs
            // the group panel for two or more; a lone boxed pack shows its own
            const group = this.placement.selectionGroup;
            if (group.length > 1) {
                // nothing the group can do together: no panel at all
                const info = this.groupSelectionInfo(group);
                if (info.tiles.length > 0) this.hud.setGroupSelection(info);
                else this.hud.setSelection(null);
            } else {
                const unit = this.placement.selectedUnit;
                buildInfo = unit ? this.selectionInfo.unitInfo(unit) : null;
                this.hud.setSelection(buildInfo);
            }
            // a details panel opening with the pad in hand (a stick click, a grip, or a pack
            // picked with the crosshair): the focus onto its next buy — unless the focus is busy
            // elsewhere (the shop) or the pack rides the crosshair
            const shown = group.length > 1 ? null : this.placement.selectedUnit;
            if (shown !== this.padPanelUnit) {
                this.padPanelUnit = shown;
                if (shown && inputMode() === 'gamepad' && !this.gamepad.hasFocus && !this.placement.pointerCarries)
                    this.padPanelFocusUntil = performance.now() + 600;
            }
            this.padFocusPanel();
        }
        const build = this.phase !== 'battle';
        const lvl = build ? buildInfo?.levelUp : undefined;
        const repositionable =
            build && this.placement.selectedRepositionable && !this.armedTactic;
        this.hud.setTouchActions({
            carrying: this.placement.pointerCarries,
            // Move enters carry mode explicitly; Rotate only makes sense once
            // the pack actually rides the finger
            move: repositionable && !this.placement.pointerCarries,
            // …and a bought extra (a wall) still on the finger turns before it lands
            rotate:
                (repositionable && this.placement.pointerCarries) ||
                (build && (this.placement.pendingRotatable || this.placement.groupRotatable) && !this.armedTactic),
            levelUp: lvl?.ready ? { cost: lvl.cost, affordable: lvl.affordable } : null,
            levelAll: lvl?.ready && lvl.all ? lvl.all : null,
            levelPosted: (build && buildInfo?.levelPosted) || null,
            sellNew: build && !this.armedTactic ? this.sellNewOffer(buildInfo) : null,
            // Compact bar owns Level / Upgrade; the Unit sheet hides those tiles there
            upgrade:
                build && buildInfo?.towerUpgrade && !buildInfo.towerUpgrade.maxed
                    ? {
                          cost: buildInfo.towerUpgrade.cost,
                          affordable: buildInfo.towerUpgrade.affordable,
                      }
                    : null,
        });
    }

    /** display name for the side (or, in duo modes, the SEAT) that owns a pack */
    /**
     * A seat's display name: every other seat's from its roster entry (one
     * source, any seat count — an AI's carries its strength), my own from
     * the live playerNames.local (a mid-match rename updates only that).
     * Without a seat: me for my side, the primary seat for theirs. playerNames itself is only
     * what the menu handed in (the solo roster's names, retry, reporting).
     */
    private ownerName(team: BattleTeam, seat?: SeatId): string {
        if (team === 'horde') return term('hordeShort');
        if (seat === undefined || seat < 0) {
            if (team === 'player') return this.playerNames.local;
            seat = primarySeatOf(this.seats, team);
        }
        const s = seat;
        if (s === this.humanSeat) return this.playerNames.local;
        const name = this.seats[s]?.name ?? this.playerNames.opponent;
        const strength = this.aiStrengthLabels.get(s);
        return strength ? `${name} ${strength}` : name;
    }

    /** the HUD's topbar commander cards — shared by the constructor's
     *  one-time setup and refreshCommanders' live update. `(AI)` only ever
     *  applies to a real networked match (this.star) — single-player's own
     *  AI opponent is already presented as such, nothing new to flag there. */
    private commanderEntries(): {
        seat: SeatId;
        team: Team;
        name: string;
        primary: boolean;
        avatar?: string | null;
    }[] {
        return this.seats.map((def, seat) => ({
            seat,
            team: def.team,
            name:
                this.star && def.controller === 'ai'
                    ? `${this.ownerName(def.team, seat)} (AI)`
                    : this.ownerName(def.team, seat),
            primary: seat === primarySeatOf(this.seats, def.team),
            avatar: def.avatar || null,
        }));
    }

    /** re-renders the topbar commander cards from the current `this.seats` —
     *  called whenever a seat's controller changes mid-match (takeOverSeatWithAi,
     *  or a guest/spectator learning of one via the 'roster' broadcast), which
     *  the constructor's one-time setCommanders call never accounted for
     *  (repro: host saw no change at all when a quitting client's seat got
     *  handed to AI — same stale name, no visible cue anything happened). */
    private refreshCommanders(): void {
        this.hud.setCommanders(this.commanderEntries(), this.humanSeat);
        // new fill nodes — re-apply current HP against match peaks
        this.paintHudHp();
    }

    /** veterancy display values for a pack (enemy uses phase-start intel while fogged) */
    private levelInfo(u: Unit): { level: number; xp: number; xpNext: number; statMult: number } {
        const intel = this.placement.intelOf(u);
        const level = intel?.level ?? u.level;
        const xp = intel?.xp ?? u.xp;
        const { statBonusPerLevel, maxLevel } = this.settings.leveling;
        const xpNext =
            level >= maxLevel
                ? -1
                : xpThresholdFor(u.type, level, this.settings.leveling);
        return { level, xp, xpNext, statMult: 1 + (level - 1) * statBonusPerLevel };
    }

    /**
     * Veteran Aim etc. — same mult the sim applies on top of resolved stats.
     * `innateOnly` matches EMP hex (researched talents stripped).
     */
    private levelScaleOf(
        unit: Unit,
        kind: 'damage' | 'range',
        level?: number,
        innateOnly = false,
    ): number {
        const lv = level ?? this.levelInfo(unit).level;
        if (innateOnly || unit.team === 'horde') {
            return levelScaleMult(unit.type, TechTree.EMPTY, lv, kind, this.types);
        }
        const owned = this.placement.isIntelFogged(unit)
            ? this.intelTechOwned(unit)
            : this.techTree.ownedFor(unit.seat, unit.type.id);
        return levelScaleMult(unit.type, owned, lv, kind, this.types);
    }

    /**
     * Tech ownership as the local player may see it for this pack: live for
     * unfogged packs, phase-start snapshot while deploy intel fog applies —
     * same window as pack pose / equipped items.
     */
    private intelTechOwned(u: Unit): ReadonlySet<string> {
        if (this.placement.isIntelFogged(u) && this.techIntelSnapshot) {
            return TechTree.ownedIn(this.techIntelSnapshot, u.seat, u.type.id);
        }
        return this.techTree.ownedFor(u.seat, u.type.id);
    }

    private intelBuildingSeat(u: Unit, seat: SeatId = u.seat): BuildingIntelSeat {
        if (this.placement.isIntelFogged(u) && this.buildingIntelSnapshot) {
            const s = this.buildingIntelSnapshot;
            return {
                recruitLevel: s.recruitLevel[seat] ?? 1,
                deployExtra: s.deployExtra[seat] ?? 0,
                rangeBoost: s.rangeBoost[seat] ?? false,
                speedBoost: s.speedBoost[seat] ?? false,
                creditUsed: s.creditUsed[seat] ?? false,
                boostAttack: s.boostAttack[seat] ?? 0,
                boostHp: s.boostHp[seat] ?? 0,
                unitLevel: s.unitLevel[seat] ?? 1,
                packSize: s.packSize[seat] ?? 1,
                sellOwned: s.sellOwned[seat] ?? false,
                rallyBought: s.rallyBought[seat] ?? 0,
                movePackOwned: s.movePackOwned[seat] ?? false,
            };
        }
        return {
            recruitLevel: this.recruitLevel[seat]!,
            deployExtra: this.deployState.extra[seat]!,
            rangeBoost: this.roundBoosts.range[seat]!,
            speedBoost: this.roundBoosts.speed[seat]!,
            creditUsed: this.creditUsed[seat]!,
            boostAttack: this.boostState.attack[seat]!,
            boostHp: this.boostState.hp[seat]!,
            unitLevel: this.lastingUnitLevel(seat),
            packSize: this.packSize[seat]!,
            sellOwned: this.sellState.owned[seat]!,
            rallyBought: this.rallyRouteBought[seat]!,
            movePackOwned: this.movePackOwned[seat]!,
        };
    }

    private captureBuildingIntelSnapshot(): BuildingIntelSnapshot {
        return {
            recruitLevel: this.recruitLevel.slice(),
            deployExtra: this.deployState.extra.slice(),
            rangeBoost: this.roundBoosts.range.slice(),
            speedBoost: this.roundBoosts.speed.slice(),
            creditUsed: this.creditUsed.slice(),
            boostAttack: this.boostState.attack.slice(),
            boostHp: this.boostState.hp.slice(),
            unitLevel: this.seats.map((_, seat) => this.lastingUnitLevel(seat)),
            packSize: this.packSize.slice(),
            sellOwned: this.sellState.owned.slice(),
            rallyBought: this.rallyRouteBought.slice(),
            movePackOwned: this.movePackOwned.slice(),
            forgeSpellOwned: this.forgeSpellOwned.map((list) => list.slice()),
            runeWorks: {
                slots: this.runeWorks.slots.slice(),
                picks: this.runeWorks.picks.map((p) => p.slice()),
                levels: this.runeWorks.levels.slice(),
            },
            strongholdArchers: {
                player: this.strongholdArcherCount('player'),
                enemy: this.strongholdArcherCount('enemy'),
            },
            forge: {
                player: this.forgeSlots.player.map((s) => s?.itemId ?? null),
                enemy: this.forgeSlots.enemy.map((s) => s?.itemId ?? null),
            },
            forgeLit: {
                player: !!resolveForge(
                    this.types,
                    this.forgeSlots.player,
                    this.teamForgePool('player'),
                ).product,
                enemy: !!resolveForge(
                    this.types,
                    this.forgeSlots.enemy,
                    this.teamForgePool('enemy'),
                ).product,
            },
        };
    }

    /**
     * Stronghold tiles — always listed when that building is selected (deploy +
     * battle, own or enemy). Buyable only for your side while you can act.
     * Enemy forge-spell ownership uses deploy intel while fogged (same as
     * Research Center / Command Tower purchase flags).
     */
    /**
     * Re-seat every Stronghold archer on his keep's CURRENT geometry.
     *
     * A keep grows 5% per level, so the slot he was bought against moves — up
     * and outward — the moment it is upgraded, and an anchor baked at purchase
     * leaves him sunk into the new masonry. Everything read here is log-derived
     * (the keep's level, world and facing), so every peer lands on the same
     * numbers; `fovYaw` feeds the sim and this is what keeps it agreeing.
     */
    private reseatStrongholdArchers(): void {
        for (const u of this.placement.allUnits()) {
            if (u.hostUnitId === null || u.strongholdArcherSlot === null) continue;
            const keep = this.placement.unitById(u.hostUnitId);
            if (!keep) continue;
            const spot = strongholdArcherSlotWorld(keep, u.strongholdArcherSlot, postSize(u.type));
            if (!spot) continue;
            u.world.set(spot.x, 0, spot.z);
            u.view.position.copy(u.world);
            u.pinnedY = spot.y;
            u.fovYaw = garrisonFovYaw(keep, spot);
            u.seatMembers();
        }
    }

    /** Every archer posted on a wall onto its walkway, as the wall now lies and is turned (log-derived, like the above). */
    private reseatWallPosts(): void {
        for (const u of this.placement.allUnits()) {
            if (u.hostUnitId === null || u.strongholdArcherSlot === null) continue;
            const wall = this.placement.unitById(u.hostUnitId);
            const spot = wall?.type.wall ? wallPostWorld(wall, u.strongholdArcherSlot) : null;
            if (!spot || (u.world.x === spot.x && u.world.z === spot.z && u.pinnedY === spot.y)) continue;
            u.world.set(spot.x, 0, spot.z);
            u.view.position.copy(u.world);
            u.pinnedY = spot.y;
            u.seatMembers();
        }
    }

    /**
     * Every rider (a carrier's seat, UnitType.mount: archers in the oliphant's basket) onto its
     * seat as its carrier now stands and faces. Log-derived inputs (the carrier's world and facing),
     * so every peer agrees; the sim carries them on from there.
     */
    private reseatRiders(): void {
        for (const u of this.placement.allUnits()) {
            if (u.hostUnitId === null || u.strongholdArcherSlot === null) continue;
            const host = this.placement.unitById(u.hostUnitId);
            if (!host?.type.mount) continue;
            const spot = mountSeatAt(host.type, u.strongholdArcherSlot, host.world.x, host.world.z, worldHeightAt(host.world.x, host.world.z) + GROUND_UNIT_Y, host.facing, postSize(u.type));
            if (!spot) continue;
            if (u.world.x === spot.x && u.world.z === spot.z && u.pinnedY === spot.y) continue;
            u.world.set(spot.x, 0, spot.z);
            u.view.position.copy(u.world);
            u.pinnedY = spot.y;
            u.seatMembers();
        }
    }

    /** units this side has posted on its Stronghold — shared per side (not its walls' or Vanguards') */
    private strongholdArcherCount(team: Team): number {
        const keep = this.placement
            .allUnits()
            .find((u) => u.team === team && u.type.baseAnchor === 'stronghold' && u.type.garrison);
        if (!keep) return 0;
        return this.selectionInfo.postedOn(keep);
    }

}

/** the dev server (or ?mechiliTest): the match is there for scripts, as window.mechiliGame */
const scriptable = () => import.meta.env.DEV || location.search.includes('mechiliTest');

/** yaw so local +Z points from (ax,az) toward (bx,bz); 0 if the points coincide */
function yawToward(ax: number, az: number, bx: number, bz: number): number {
    const dx = bx - ax;
    const dz = bz - az;
    if (dx * dx + dz * dz < 1e-8) return 0;
    // matches drapeRectGeometry: local +Z → (-sin(yaw), cos(yaw))
    return Math.atan2(-dx, dz);
}

/** the system asks for less motion (asked every frame: one query, read live) */
const REDUCED_MOTION = typeof matchMedia === 'function' ? matchMedia('(prefers-reduced-motion: reduce)') : null;
function reducedMotion(): boolean {
    return REDUCED_MOTION?.matches ?? false;
}
